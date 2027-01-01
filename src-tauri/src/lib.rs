pub mod agent_panel;
pub mod agent_root;
pub mod agent_windows;
pub mod agents;
pub mod annotation;
pub mod audio_extract;
pub mod background_tabs;
pub mod bookmarks;
pub mod branches;
pub mod channel;
pub mod cli;
pub mod features;
pub mod cli_fix;
pub mod cli_install;
pub mod commands;
pub mod dashboard;
pub mod errors;
pub mod exclude;
pub mod fs;
pub mod git_root;
pub mod history;
pub mod ipc;
pub mod menu;
pub mod menu_accelerators;
pub mod print;
pub mod recent_files;
pub mod remote_folders;
pub mod search;
pub mod self_check;
pub mod session;
pub mod sessions;
pub mod settings;
pub mod spacemouse;
pub mod terminal;
pub mod theme;
pub mod tmux;
pub mod update_check;
pub mod video_frames;
pub mod video_sync;
pub mod wav_spectrum;
pub mod wav_waveform;
pub mod watch;
pub mod web_tab;
pub mod window;

/// Window title derivation, also reachable as `vellis_lib::window_title`
/// (requirements.md #17).
pub use window::title as window_title;

use std::sync::Arc;

use tauri::{Listener, Manager};
use tokio::sync::Mutex;
use tracing;

use commands::agents::{
    agents_focus_session, agents_mark_read, agents_report_records, agents_set_always_on_top,
    agents_set_remote_hosts, agents_show_window, agents_snapshot, agents_ssh_hosts,
    agents_terminal_shown,
};
use commands::annotation::{
    add_mark, diff_against_snapshot, generate_inbox, list_marks, list_snapshots,
    rebind_marks_for_file, remove_mark, revert_to_snapshot, update_mark,
};
use commands::app::init_window;
use commands::asset::handle_asset_for_window;
use commands::asset_load::{answer_asset_load, asset_load_id, listen_asset_load_stop, waveform_load_id};
use commands::build_info::get_build_info;
use commands::dir_watch::{subscribe_dir, unsubscribe_dir};
use commands::document::{
    open_binary_document, open_document, retain_documents, save_document, save_document_as,
};
use commands::bookmarks::{add_bookmark, list_bookmarks, move_bookmark, remove_bookmark};
use commands::dashboard::{list_missing_paths, scan_recently_modified};
use commands::history::{list_history, remove_history_entry};
use commands::list::list_dir;
use commands::remote_folders::list_remote_folders;
use commands::print::{print_current_window, print_html, print_pdf, set_print_available};
use commands::recent_files::{clear_recent_files, list_recent_files, record_displayed_file};
use commands::root::{set_root, switch_root_confirmed};
use commands::search::{search_in_folder, search_in_folder_page, search_in_folder_reset, SearchResults};
use commands::shortcuts::keyboard_shortcuts;
use commands::terminal::{
    terminal_ack, terminal_busy, terminal_kill, terminal_resize, terminal_spawn, terminal_write,
};
use commands::terminal_drop::terminal_dropped_paths;
use commands::theme::get_theme;
use commands::video::get_video_frame_index;
use commands::wav_waveform::analyze_wav_waveform;
use commands::waveform::extract_waveform_audio;
use commands::window::new_window;
use commands::AppState;
use fs::registry::FileProviderRegistry;
use ipc::handler::spawn_command_handler;
use ipc::lock::FileLock;
use ipc::server::{default_lock_path, default_socket_path, IpcServer};
use print::{handle_print_protocol, PrintAvailability, PrintDocumentStore, PRINT_SCHEME};
use self_check::{SelfCheckSession, StartupPlan};
use watch::hub::DocumentCoordinator;
use window::lifecycle::should_exit_after_destroy;
use window::manager::{WindowArgs, WindowManager};
use window::open_with::PendingOpens;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    run_with_args(WindowArgs::default())
}

/// Start the Tauri app with initial arguments for the first window.
pub fn run_with_args(initial_args: WindowArgs) {
    run_app(initial_args, StartupPlan::normal(), None, None)
}

/// Start the Tauri app as the Main Process, keeping `lock` — the
/// single-instance lock the CLI took before starting Tauri
/// ([`ipc::launch::launch`]) — for the app's whole life (要件#3 追補b 契約1).
/// `setup` does not take the lock again.
pub fn run_as_main(initial_args: WindowArgs, lock: FileLock) {
    run_app(initial_args, StartupPlan::normal(), None, Some(lock))
}

/// Start the Tauri app following `plan` (requirements.md #72 契約8).
///
/// The ordinary launch passes [`StartupPlan::normal`] and no self-check
/// session; `vellis --self-check` ([`self_check::run`]) passes
/// [`StartupPlan::self_check`] and its session, and then the window the
/// config would create is replaced by one nobody sees, carrying the
/// recorder as its first initialization script.
///
/// `main_lock` is the single-instance lock already taken by the CLI
/// ([`run_as_main`]); with `None`, `setup` tries to take it itself.
pub(crate) fn run_app(
    initial_args: WindowArgs,
    plan: StartupPlan,
    self_check_session: Option<SelfCheckSession>,
    main_lock: Option<FileLock>,
) {
    // The writers deep inside the commands (root history, Recent Files,
    // `.vellis/`) read the plan from here.
    self_check::install_plan(plan);
    // A held key repeats in a terminal (Issue #905): press-and-hold is read
    // once, at the first key, so it is turned off here, before any window.
    terminal::disable_press_and_hold();

    // Initialise the tracing subscriber so `tracing::warn!` / `info!` /
    // `error!` calls actually surface on stderr. Default filter level is
    // `warn` so users only see security-relevant events (known_hosts
    // mismatch, TOFU first-time persistence, etc.) without info/debug
    // noise; set `RUST_LOG=info` (or finer) for diagnostics. `try_init`
    // is used so re-entrant calls (tests, embedded scenarios) do not
    // panic on a duplicate init.
    let _ = tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("warn")),
        )
        .with_writer(std::io::stderr)
        .try_init();

    let registry = Arc::new(FileProviderRegistry::new());
    let coordinator = Arc::new(DocumentCoordinator::new(Arc::clone(&registry)));
    let window_manager = Arc::new(Mutex::new(WindowManager::new()));

    let app_state = AppState {
        fs_registry: registry,
        coordinator,
        window_manager: window_manager.clone(),
        annotation_stores: Arc::new(std::sync::Mutex::new(
            std::collections::HashMap::new(),
        )),
    };

    // Base builder. The `webdriver` feature pulls in
    // `tauri-plugin-webdriver`, which embeds a W3C WebDriver server in
    // the running app so external clients can drive the Webview during
    // E2E tests. The `debug_assertions` gate is a defence-in-depth: even
    // if someone passes `--release --features webdriver` the plugin is
    // not registered.  See `docs/implementation.md` §10 (E2E).
    let builder = tauri::Builder::default()
        .manage(app_state)
        // フォルダ横断検索の結果の保持(要件#55 追補a・窓ラベル×世代)。
        .manage(SearchResults::default())
        // 印刷文書のストア(要件#38)は AppState とは別に管理する。protocol
        // ハンドラとコマンドの2箇所からしか触らないうえ、窓・監視・注釈と違って
        // アプリの状態ではなく「いま印刷しようとしている1文書」の置き場なので。
        .manage(PrintDocumentStore::new())
        // 窓ごとの「印刷できる文書を開いているか」(要件#38 追補f)。
        // set_print_available が書き、窓の前面化と破棄が読む・捨てる。
        .manage(PrintAvailability::new())
        // Finder の Open With で渡されたファイル(要件#68)。起動の途中では
        // `setup` より前に届くので、Builder の段階で置き場を用意しておく。
        .manage(PendingOpens::default())
        // 解決済みのテーマ(要件#56 契約 3)。アプリに 1 つ。最初の窓の `get_theme` が
        // `setup` と競っても答えられるよう、Builder の段階で読んで置いておく。
        .manage(theme::ThemeState::load())
        // The built-in terminal's PTY sessions, owned by window label (要件76).
        .manage(terminal::session::TerminalManager::new())
        // The Agents window's table: the terminals' OSC 7501 records, the last
        // `claude agents --json` and the relayed usage, in memory only (要件94).
        .manage(agents::AgentsState::default())
        // requirements.md #104: `/cost` and the records' numbers, in memory.
        .manage(commands::usage::UsageCommandState::default())
        .manage(web_tab::WebTabs::default())
        // tmux's path and the terminals attached to tmux sessions (要件95).
        .manage(tmux::TmuxState::default())
        // The terminals attached to background sessions of Claude Code (要件102 契約8).
        .manage(agent_panel::ClaudeAttachState::default())
        .manage(agent_panel::BackgroundTmuxAttaches::default())
        // The sessions being ended now, one at a time per target across the windows (要件110 契約4・7).
        .manage(agent_panel::end::EndingTargets::default())
        // What the Agents panels of ssh root windows last read of each machine (要件108 契約15).
        .manage(agent_panel::remote::RemotePanelReads::default())
        // The sessions made on a machine's tmux to attach its background sessions (要件109 ステージ2).
        .manage(agent_panel::remote::RemoteBackgroundAttaches::default())
        // The branch tree's startup hand-off per window and the install's quit gate (要件96).
        .manage(commands::branches::BranchesPending::default())
        .manage(commands::branches::InstallGateState::default())
        // The row a new window was opened for from the Agents window (要件103).
        .manage(agent_root::AgentRootPending::default())
        // The upload each window has open from its Explorer (要件121).
        .manage(commands::explorer_upload::ExplorerUploads::default())
        // The remote files being read for a page that watches them (要件133).
        .manage(commands::asset_load::AssetLoads::default())
        // The list of ssh hosts each window's Machines sheet last read (Issue #1041).
        .manage(settings::RemoteHostsBases::default())
        // A reloaded page has lost its terminals' state, so its sessions end
        // (要件76 契約7).
        .on_page_load(|webview, payload| {
            // The app's webview gets Command + keys before the menu, as before
            // 要件93 (Issue #958). Once per run; the first page load of `main`.
            #[cfg(target_os = "macos")]
            web_tab::ensure_key_routing(webview);
            if payload.event() == tauri::webview::PageLoadEvent::Started {
                if let Some(terminals) =
                    webview.app_handle().try_state::<terminal::session::TerminalManager>()
                {
                    terminals.forget(webview.label());
                }
                if let Some(tmux) = webview.app_handle().try_state::<tmux::TmuxState>() {
                    tmux.forget_owner(webview.label());
                }
                if let Some(attached) = webview.app_handle().try_state::<agent_panel::ClaudeAttachState>() {
                    attached.forget_owner(webview.label());
                }
                // ...and so does its Explorer's upload (要件121).
                if let Some(uploads) = webview.app_handle().try_state::<commands::explorer_upload::ExplorerUploads>() {
                    uploads.forget(webview.label());
                }
                // ...and so do the remote files it was reading (要件133 契約5).
                if let Some(loads) = webview.app_handle().try_state::<commands::asset_load::AssetLoads>() {
                    loads.stop_window(webview.label());
                }
            }
        });

    #[cfg(all(feature = "webdriver", debug_assertions))]
    let builder = builder.plugin(tauri_plugin_webdriver::init());

    // Only the first window of a launch (`main`) is restored and saved
    // (requirements.md #12 追補b 契約1): labels are handed out afresh every
    // launch, so for any later window "where the window with this label sat
    // last time" was some other window (#569). Entries an earlier launch left
    // on disk under other labels are never restored, so the plugin's exit-time
    // save overwriting them is harmless (#570). The self-check
    // launch does without the plugin altogether: it neither restores nor saves
    // (要件#72 契約8).
    let builder = if plan.window_state {
        builder.plugin(
            tauri_plugin_window_state::Builder::default()
                .with_filter(window::placement::tracks_window_state)
                .build(),
        )
    } else {
        builder
    };

    let builder = builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        // A click on a link in the HTML viewer is reported to its window
        // (要件#88). Registered ahead of the net: Tauri asks the plugins in
        // this order and stops at the first refusal, so behind the net the
        // click would be refused before it is reported.
        .plugin(window::html_link::plugin())
        // Every window stays on the app's own URLs: a file dropped onto a
        // frame must not replace the window's content (要件#74 第3段 3-5).
        .plugin(window::navigation::plugin())
        // --- SpaceMouse focus tracking (要件#25) ---
        // The 3Dconnexion driver deactivates our client as soon as another
        // application comes to the front, so coming back needs an explicit
        // re-activation — without this the device goes dead after the first
        // focus round trip. Deactivating on blur is also what lets other 3D
        // apps keep using the device while Vellis is running (backlog #58).
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Focused(focused) = event {
                if let Some(spacemouse) = window
                    .app_handle()
                    .try_state::<spacemouse::SpaceMouseHandle>()
                {
                    spacemouse.set_window_focus(window.label(), *focused);
                }
                // File > Print… follows the frontmost window: greyed out on the
                // history picker and the empty state (要件#38 追補f).
                if *focused {
                    menu::sync_print_item(window.app_handle(), window.label());
                    // The frontmost document window is where a later CLI call
                    // goes (要件#12 追補a 契約4). A print window is never
                    // recorded.
                    if !print::is_print_window(window.label()) {
                        if let Some(state) = window.app_handle().try_state::<AppState>() {
                            let wm = state.window_manager.clone();
                            let label = window.label().to_string();
                            tauri::async_runtime::spawn(async move {
                                wm.lock().await.set_active(&label);
                            });
                        }
                    }
                }
            }
            // A closed window's folder-search results are dropped (要件#55 追補a).
            if let tauri::WindowEvent::Destroyed = event {
                if let Some(results) = window.app_handle().try_state::<SearchResults>() {
                    results.0.lock().map(|mut store| store.forget(window.label())).ok();
                }
                // ...and so is what it reported about printing (要件#38 追補f).
                if let Some(print) = window.app_handle().try_state::<PrintAvailability>() {
                    print.forget(window.label());
                }
                // ...and so are its terminals (要件76 契約7).
                if let Some(terminals) =
                    window.app_handle().try_state::<terminal::session::TerminalManager>()
                {
                    terminals.forget(window.label());
                }
                // ...and so is what it attached to tmux (要件95).
                if let Some(tmux) = window.app_handle().try_state::<tmux::TmuxState>() {
                    tmux.forget_owner(window.label());
                }
                // ...and so is what it attached to background sessions (要件102).
                if let Some(attached) = window.app_handle().try_state::<agent_panel::ClaudeAttachState>() {
                    attached.forget_owner(window.label());
                }
                // ...and so is the row it was opened for and never took (要件103).
                if let Some(pending) = window.app_handle().try_state::<agent_root::AgentRootPending>() {
                    pending.forget(window.label());
                }
                // ...and so is its Explorer's upload, with no temporary file left (要件121).
                if let Some(uploads) = window.app_handle().try_state::<commands::explorer_upload::ExplorerUploads>() {
                    uploads.forget(window.label());
                }
                // ...and so are the remote files it was reading (要件133 契約5).
                if let Some(loads) = window.app_handle().try_state::<commands::asset_load::AssetLoads>() {
                    loads.stop_window(window.label());
                }
                // ...and so are its Web tabs (要件93 契約9 の 2: the child webviews go with the window).
                if let Some(web_tabs) = window.app_handle().try_state::<web_tab::WebTabs>() {
                    web_tabs.forget_window(window.label());
                }
                // ...and so is the list of ssh hosts its Machines sheet read (Issue #1041).
                if let Some(bases) = window.app_handle().try_state::<settings::RemoteHostsBases>() {
                    bases.forget(window.label());
                }
                // ...and an install waiting for its answer goes on without it (要件96 契約6 の 3).
                if let Some(gate) = window.app_handle().try_state::<commands::branches::InstallGateState>() {
                    gate.window_gone(window.label());
                }
                // ...and so is its WindowManager entry (要件#12 追補a 契約1): this
                // per-window event is where the unregister lives, since
                // `tauri://destroyed` only reaches the window's own listeners.
                // With no window left at all — document or print — the app
                // exits (契約2・要件#38 追補m 契約2).
                if let Some(state) = window.app_handle().try_state::<AppState>() {
                    let wm = state.window_manager.clone();
                    let app_handle = window.app_handle().clone();
                    let label = window.label().to_string();
                    tauri::async_runtime::spawn(async move {
                        let document_windows = {
                            let mut manager = wm.lock().await;
                            if print::is_print_window(&label) {
                                // A print window was never registered; what it
                                // borrowed is the owner record that let it load
                                // its document's ssh images (要件#27 追補b 契約2).
                                manager.remove_print_owner(&label);
                            } else {
                                manager.unregister_window(&label);
                            }
                            manager.window_count()
                        };
                        // requirements.md #124 契約1 の 7: the closed window's root
                        // leaves the Agents window now.
                        agents::windows_changed(&app_handle);
                        // The destroyed window may still be listed while it goes
                        // away, so it is left out of the count.
                        let print_windows = app_handle
                            .windows()
                            .keys()
                            .filter(|other| {
                                other.as_str() != label.as_str() && print::is_print_window(other)
                            })
                            .count();
                        tracing::debug!(
                            "Window '{}' destroyed, {} document / {} print window(s) remaining",
                            label,
                            document_windows,
                            print_windows
                        );
                        if should_exit_after_destroy(document_windows, print_windows) {
                            tracing::info!("All windows closed — exiting");
                            app_handle.exit(0);
                        }
                    });
                }
            }
            // The Agents window's close button and Command + W hide it: it is
            // never destroyed while the app runs (要件94 契約1).
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if agents::is_agents_window(window.label()) {
                    api.prevent_close();
                    agents::window::hide_agents_window(window.app_handle());
                }
            }
        })
        .register_asynchronous_uri_scheme_protocol(
            "vellis-asset",
            move |ctx, req, responder| {
                // 要件93 契約11 の 4: a Web tab (`web-*`) gets a 403 before anything is looked up.
                if let Some(denied) = web_tab::protocol_gate(ctx.webview_label()) {
                    responder.respond(denied);
                    return;
                }
                let state = ctx.app_handle().state::<AppState>();
                let state_ref = state.inner().clone();
                // The webview that asked — for a frame inside it too (the HTML
                // viewer's srcdoc frame): an ssh asset is served only from a
                // host this window has open (要件#27 追補b 契約1・2).
                let label = ctx.webview_label().to_string();
                let app = ctx.app_handle().clone();
                tauri::async_runtime::spawn(async move {
                    // A request with an id is one the page watches or can stop (要件133 契約5・7・14).
                    let url = req.uri().to_string();
                    let response = if asset_load_id(&url).is_some() || waveform_load_id(&url).is_some() {
                        answer_asset_load(&app, &label, req).await
                    } else {
                        handle_asset_for_window(&state_ref, &label, req).await
                    };
                    responder.respond(response);
                });
            },
        )
        // 印刷窓が読む one-shot 文書(要件#38)。読み出しはメモリ上の
        // HashMap から1件取り出すだけなので同期ハンドラで足りる。
        .register_uri_scheme_protocol(PRINT_SCHEME, |ctx, req| {
            // 要件93 契約11 の 4: a Web tab (`web-*`) gets a 403 before anything is looked up.
            if let Some(denied) = web_tab::protocol_gate(ctx.webview_label()) {
                return denied;
            }
            let store = ctx.app_handle().state::<PrintDocumentStore>();
            handle_print_protocol(&store, &req.uri().to_string())
        });

    // `invoke_handler` can only be called once per Builder — so the
    // `webdriver`-only test helpers (issue #22) need to be inlined into
    // the same list. The `cfg`-gated branches duplicate the production
    // command list to keep the test surface out of release builds. If
    // you add a new production command, update **both** branches.
    //
    // Both lists go through `commands::gate::gated`, which decides by the
    // calling window's label which of the app's commands it may call: the
    // Agents window only its own (requirements.md #94 契約1).
    #[cfg(feature = "webdriver")]
    let handler = web_tab::typed_handler(commands::gate::gated(tauri::generate_handler![
        init_window,
        open_document,
        open_binary_document,
        save_document,
        save_document_as,
        set_root,
        switch_root_confirmed,
        new_window,
        retain_documents,
        commands::terminal_ssh::terminal_ssh_status,
        commands::terminal_remote_drop::terminal_send_drop,
        commands::terminal_remote_drop::terminal_send_local_drop,
        commands::explorer_upload::explorer_upload_conflicts,
        commands::explorer_upload::explorer_upload_begin,
        commands::explorer_upload::explorer_upload_make_dir,
        commands::explorer_upload::explorer_upload_file_start,
        commands::explorer_upload::explorer_upload_chunk,
        commands::explorer_upload::explorer_upload_file_end,
        commands::explorer_upload::explorer_upload_abort,
        commands::explorer_upload::explorer_upload_finish,
        search_in_folder,
        search_in_folder_page,
        search_in_folder_reset,
        list_dir,
        list_remote_folders,
        subscribe_dir,
        unsubscribe_dir,
        add_mark,
        list_marks,
        update_mark,
        remove_mark,
        generate_inbox,
        rebind_marks_for_file,
        list_snapshots,
        diff_against_snapshot,
        revert_to_snapshot,
        get_build_info,
        get_theme,
        keyboard_shortcuts,
        list_history,
        list_recent_files,
        record_displayed_file,
        clear_recent_files,
        list_bookmarks,
        add_bookmark,
        remove_bookmark,
        move_bookmark,
        remove_history_entry,
        list_missing_paths,
        scan_recently_modified,
        get_video_frame_index,
        extract_waveform_audio,
        analyze_wav_waveform,
        print_current_window,
        print_html,
        set_print_available,
        print_pdf,
        terminal_spawn,
        terminal_write,
        terminal_resize,
        terminal_ack,
        terminal_busy,
        terminal_kill,
        terminal_dropped_paths,
        web_tab::web_tab_create,
        web_tab::web_tab_set_bounds,
        web_tab::web_tab_set_visible,
        web_tab::web_tab_navigate,
        web_tab::web_tab_go,
        web_tab::web_tab_zoom,
        web_tab::web_tab_find,
        web_tab::web_tab_focus,
        web_tab::web_tab_close,
        web_tab::web_tab_reset_window,
        web_tab::web_tab_repository,
        web_tab::web_tab_page_url,
        web_tab::web_tab_local_file,
        commands::tmux::tmux_list,
        commands::tmux::tmux_new_session,
        commands::tmux::tmux_open,
        commands::tmux::tmux_kill_session,
        commands::tmux::tmux_scroll,
        commands::tmux::tmux_reveal,
        commands::tmux::tmux_rename_session,
        commands::branches::branches_list,
        commands::branches::branches_fetch,
        commands::branches::branches_install,
        commands::branches::branches_install_answer,
        commands::branches::branches_startup,
        agents_snapshot,
        agents_focus_session,
        agents_set_always_on_top,
        agents_mark_read,
        agents_show_window,
        agents_report_records,
        agents_terminal_shown,
        agents_ssh_hosts,
        agents_set_remote_hosts,
        commands::tmux::tmux_pane_path,
        commands::terminal_clipboard::terminal_set_clipboard,
        commands::agent_panel::agent_panel_list,
        commands::agent_panel::agent_panel_set_shown,
        commands::agent_panel::agent_panel_open,
        commands::agent_panel::agent_panel_new_session,
        commands::agent_panel::claude_attach_open,
        commands::agent_root::agents_open_root,
        commands::agent_root::agents_root_windows,
        commands::agent_root::agent_root_pending,
        commands::usage::agents_open_usage,
        commands::usage::usage_limits,
        commands::usage::usage_report,
        commands::agent_end::agents_end_session,
        commands::agent_windows::agents_show_root_window,
        commands::agent_windows::agents_new_window,
        commands::test_helpers::__test_list_windows,
    ]));
    // 要件93 契約11 の 1: Web のタブ(web-*)からの呼び出しは、どの command にも届く前に断る。
    #[cfg(feature = "webdriver")]
    let builder = builder.invoke_handler(move |invoke: tauri::ipc::Invoke<tauri::Wry>| match web_tab::admit(invoke) {
        Some(invoke) => handler(invoke),
        None => true,
    });
    #[cfg(not(feature = "webdriver"))]
    let handler = web_tab::typed_handler(commands::gate::gated(tauri::generate_handler![
        init_window,
        open_document,
        open_binary_document,
        save_document,
        save_document_as,
        set_root,
        switch_root_confirmed,
        new_window,
        retain_documents,
        commands::terminal_ssh::terminal_ssh_status,
        commands::terminal_remote_drop::terminal_send_drop,
        commands::terminal_remote_drop::terminal_send_local_drop,
        commands::explorer_upload::explorer_upload_conflicts,
        commands::explorer_upload::explorer_upload_begin,
        commands::explorer_upload::explorer_upload_make_dir,
        commands::explorer_upload::explorer_upload_file_start,
        commands::explorer_upload::explorer_upload_chunk,
        commands::explorer_upload::explorer_upload_file_end,
        commands::explorer_upload::explorer_upload_abort,
        commands::explorer_upload::explorer_upload_finish,
        search_in_folder,
        search_in_folder_page,
        search_in_folder_reset,
        list_dir,
        list_remote_folders,
        subscribe_dir,
        unsubscribe_dir,
        add_mark,
        list_marks,
        update_mark,
        remove_mark,
        generate_inbox,
        rebind_marks_for_file,
        list_snapshots,
        diff_against_snapshot,
        revert_to_snapshot,
        get_build_info,
        get_theme,
        keyboard_shortcuts,
        list_history,
        list_recent_files,
        record_displayed_file,
        clear_recent_files,
        list_bookmarks,
        add_bookmark,
        remove_bookmark,
        move_bookmark,
        remove_history_entry,
        list_missing_paths,
        scan_recently_modified,
        get_video_frame_index,
        extract_waveform_audio,
        analyze_wav_waveform,
        print_current_window,
        print_html,
        set_print_available,
        print_pdf,
        terminal_spawn,
        terminal_write,
        terminal_resize,
        terminal_ack,
        terminal_busy,
        terminal_kill,
        terminal_dropped_paths,
        web_tab::web_tab_create,
        web_tab::web_tab_set_bounds,
        web_tab::web_tab_set_visible,
        web_tab::web_tab_navigate,
        web_tab::web_tab_go,
        web_tab::web_tab_zoom,
        web_tab::web_tab_find,
        web_tab::web_tab_focus,
        web_tab::web_tab_close,
        web_tab::web_tab_reset_window,
        web_tab::web_tab_repository,
        web_tab::web_tab_page_url,
        web_tab::web_tab_local_file,
        commands::tmux::tmux_list,
        commands::tmux::tmux_new_session,
        commands::tmux::tmux_open,
        commands::tmux::tmux_kill_session,
        commands::tmux::tmux_scroll,
        commands::tmux::tmux_reveal,
        commands::tmux::tmux_rename_session,
        commands::branches::branches_list,
        commands::branches::branches_fetch,
        commands::branches::branches_install,
        commands::branches::branches_install_answer,
        commands::branches::branches_startup,
        agents_snapshot,
        agents_focus_session,
        agents_set_always_on_top,
        agents_mark_read,
        agents_show_window,
        agents_report_records,
        agents_terminal_shown,
        agents_ssh_hosts,
        agents_set_remote_hosts,
        commands::tmux::tmux_pane_path,
        commands::terminal_clipboard::terminal_set_clipboard,
        commands::agent_panel::agent_panel_list,
        commands::agent_panel::agent_panel_set_shown,
        commands::agent_panel::agent_panel_open,
        commands::agent_panel::agent_panel_new_session,
        commands::agent_panel::claude_attach_open,
        commands::agent_root::agents_open_root,
        commands::agent_root::agents_root_windows,
        commands::agent_root::agent_root_pending,
        commands::usage::agents_open_usage,
        commands::usage::usage_limits,
        commands::usage::usage_report,
        commands::agent_end::agents_end_session,
        commands::agent_windows::agents_show_root_window,
        commands::agent_windows::agents_new_window,
    ]));
    // 要件93 契約11 の 1: Web のタブ(web-*)からの呼び出しは、どの command にも届く前に断る。
    #[cfg(not(feature = "webdriver"))]
    let builder = builder.invoke_handler(move |invoke: tauri::ipc::Invoke<tauri::Wry>| match web_tab::admit(invoke) {
        Some(invoke) => handler(invoke),
        None => true,
    });

    // `vellis --self-check` builds its own window in `setup` (below), so the
    // one the config describes is not created; its settings are the
    // starting point of the self-check window.
    let mut context = tauri::generate_context!();
    // Tauri's drag-drop handler is on by default: wry then takes every drag
    // and WKWebView never sees it, so drops onto (and drags inside) the
    // editing surfaces do nothing (requirements.md #74 第3段 3-5). Turn it
    // off for every window the config describes, here at run time so that
    // `tauri.conf.json` stays as it is. The page keeps a dropped file from
    // replacing the window's content (`src/lib/file-drop-guard.ts`).
    // The Web inspector (Command + Option + I, Inspect Element) exists only
    // where devtools_menu is on — a local dev build (Issue #810): the
    // `devtools` feature of the tauri crate would otherwise make every
    // webview inspectable, a shipped release too.
    for window in context.config_mut().app.windows.iter_mut() {
        window.drag_drop_enabled = false;
        window.devtools = Some(crate::features::is_enabled(crate::features::DEVTOOLS_MENU));
    }
    let self_check_window = if self_check_session.is_some() {
        let windows = &mut context.config_mut().app.windows;
        let first = windows.first().cloned();
        for window in windows.iter_mut() {
            window.create = false;
        }
        first
    } else {
        None
    };
    let is_self_check = self_check_session.is_some();

    let built = builder
        .setup(move |app| {
            // 要件93 契約10 の 8(段階1b・決定 (p)): the Web tabs' data store of 段階1 kept the
            // login on disk; it is removed once, here. A failure is logged and the app goes on.
            if let Some(home) = dirs::home_dir() {
                let base = home.join("Library/WebKit").join(&app.config().identifier).join("WebsiteDataStore");
                match web_tab::vault::remove_legacy_store(&base) {
                    Ok(true) => tracing::info!("web_tab: removed the data store of the previous version"),
                    Ok(false) => {}
                    Err(e) => tracing::warn!("web_tab: could not remove the data store of the previous version: {}", e),
                }
            }
            // --- Native menu bar ---
            let menu = menu::build(app.handle())?;
            // View ▸ Raw Source のチェック印は前面の窓の raw に合わせる(要件#74 契約23・判断 9)
            menu::listen_raw_source_state(app.handle());
            // View ▸ Show Formatting Toolbar のチェック印も前面の窓の値に合わせる(要件#74 第4段 4-2)
            menu::listen_format_toolbar_state(app.handle());
            // View ▸ Alerts のチェック印と Show All / Hide All の有効はアプリ全体の設定に合わせる(要件#90 契約1・7)
            menu::listen_alerts_state(app.handle());
            // View ▸ Show Audio Spectrum: the check follows the app-wide setting, the enabled state the front window (requirement #91)
            menu::listen_spectrum_state(app.handle());
            // Window ▸ Move Tab to New Window follows the front window's tab (要件76 読み替え 4).
            menu::listen_tab_state(app.handle());
            // View ▸ Show Left / Right Sidebar と View ▸ Panels のチェック印はアプリ全体の配置に合わせる(要件92 契約21)
            menu::listen_side_layout_state(app.handle());
            // 要件134: the machines of each window's tmux tabs, for the watch started below
            background_tabs::listen_tab_machines(app.handle());
            // File の Web の項目と Find and Replace / Find in Folder の灰色は前面の窓の報告に合わせる(要件93 契約2・7 の 3)
            menu::listen_web_menu_state(app.handle());
            // The page ends a remote read it no longer shows (要件133 契約5).
            listen_asset_load_stop(app.handle());
            #[cfg(target_os = "macos")]
            let window_menu_owner = menu.clone();
            app.set_menu(menu)?;
            // Ordering matters: only after `set_menu` has run muda's
            // `init_for_nsapp` may the Window submenu be handed to NSApp
            // (requirements.md #17).
            #[cfg(target_os = "macos")]
            menu::attach_windows_menu_to_nsapp(&window_menu_owner);
            // Help も同じ順の決まり(要件130 契約1。項目の検索の欄は macOS が付ける)
            #[cfg(target_os = "macos")]
            menu::attach_help_menu_to_nsapp(&window_menu_owner);
            app.on_menu_event(|app_handle, event| match event.id().as_ref() {
                id if id == menu::CHECK_FOR_UPDATES_ITEM_ID => {
                    menu::handle_check_for_updates_click(app_handle);
                }
                id if id == menu::INSTALL_CLI_ITEM_ID => {
                    menu::handle_install_cli_click(app_handle);
                }
                id if id == menu::TOGGLE_DEVTOOLS_ITEM_ID => {
                    menu::handle_toggle_devtools_click(app_handle);
                }
                id if id == menu::PRINT_ITEM_ID => {
                    menu::handle_print_click(app_handle);
                }
                id if id == menu::NEW_WINDOW_ITEM_ID => {
                    menu::handle_new_window_click(app_handle);
                }
                id if id == menu::NEW_TAB_ITEM_ID => {
                    // タブは窓の中の部品なので、フォーカス中の窓へ投げて任せる
                    // (空のタブを作って Go to Path を開く=要件92 契約17 の 2)。
                    menu::handle_menu_open_click(app_handle, menu::MENU_NEW_TAB_EVENT);
                }
                id if id == menu::QUIT_ITEM_ID => {
                    // Command + Q: 実行中のターミナルがあれば 1 回聞いてから終わる(要件76 契約7)。
                    menu::handle_quit_click(app_handle);
                }
                // Web のタブの入口も窓の中の部品なので、フォーカス中の窓へ投げて任せる(要件93 契約2)。
                id if id == menu::OPEN_REPOSITORY_ON_WEB_ITEM_ID => {
                    menu::handle_menu_open_click(app_handle, menu::MENU_OPEN_REPOSITORY_ON_WEB_EVENT);
                }
                id if id == menu::OPEN_REPOSITORY_IN_BROWSER_ITEM_ID => {
                    menu::handle_menu_open_click(app_handle, menu::MENU_OPEN_REPOSITORY_IN_BROWSER_EVENT);
                }
                id if id == menu::OPEN_FILE_ON_WEB_ITEM_ID => {
                    menu::handle_menu_open_click(app_handle, menu::MENU_OPEN_FILE_ON_WEB_EVENT);
                }
                id if id == menu::OPEN_FILE_IN_BROWSER_ITEM_ID => {
                    menu::handle_menu_open_click(app_handle, menu::MENU_OPEN_FILE_IN_BROWSER_EVENT);
                }
                id if id == menu::OPEN_URL_ITEM_ID => {
                    menu::handle_menu_open_click(app_handle, menu::MENU_OPEN_URL_EVENT);
                }
                id if id == menu::NEW_SESSION_ITEM_ID => {
                    // Sessions のパネルも窓の中の部品なので、フォーカス中の窓へ投げて任せる(要件111 契約7)。
                    menu::handle_menu_open_click(app_handle, menu::MENU_NEW_SESSION_EVENT);
                }
                id if id == menu::SSH_MACHINES_ITEM_ID => {
                    // SSH のマシンのシートも窓の中の部品なので、フォーカス中の窓へ投げて任せる(要件98 契約11)。
                    menu::handle_menu_open_click(app_handle, menu::MENU_SSH_MACHINES_EVENT);
                }
                id if id == menu::CLOSE_TAB_ITEM_ID => {
                    // どのタブが今のタブか・未保存の確認は窓の側にしかないので、フォーカス中の
                    // 文書の窓へ投げて任せる(要件92 契約10 の 1)。フォーカス中が印刷窓ならその窓を、
                    // どの窓もフォーカスしていなければ(About など)keyWindow を閉じる(close_target)。
                    menu::handle_close_tab_click(app_handle);
                }
                id if id == menu::CLOSE_WINDOW_ITEM_ID => {
                    // 前面の窓に close() を送る。CloseRequested を通るので未保存の確認が効く(要件92 契約10 の 2・契約20)。
                    menu::handle_close_window_click(app_handle);
                }
                id if id == menu::PREVIOUS_TAB_ITEM_ID => {
                    // タブは窓の中の部品なので、隣のタブは窓が知っている(要件92 契約7 の 4)。
                    menu::handle_menu_open_click(app_handle, menu::MENU_PREVIOUS_TAB_EVENT);
                }
                id if id == menu::NEXT_TAB_ITEM_ID => {
                    menu::handle_menu_open_click(app_handle, menu::MENU_NEXT_TAB_EVENT);
                }
                id if id == menu::SPLIT_RIGHT_ITEM_ID => {
                    // 中央領域のグループを割るのは窓の側(要件92 契約11 の 1)。
                    menu::handle_menu_open_click(app_handle, menu::MENU_SPLIT_RIGHT_EVENT);
                }
                id if id == menu::SPLIT_DOWN_ITEM_ID => {
                    menu::handle_menu_open_click(app_handle, menu::MENU_SPLIT_DOWN_EVENT);
                }
                id if id == menu::MAXIMIZE_GROUP_ITEM_ID => {
                    // フォーカス中のグループの最大化 ⇄ 戻すのは窓の側(要件92 第4段 (af)(ag))。
                    menu::handle_menu_open_click(app_handle, menu::MENU_MAXIMIZE_GROUP_EVENT);
                }
                id if id == menu::BRANCHES_ITEM_ID => {
                    // View ▸ Branches は前面の窓にブランチのツリーのタブを開かせる(要件96 契約1)。
                    menu::handle_menu_open_click(app_handle, menu::MENU_BRANCHES_EVENT);
                }
                id if id == menu::KEYBOARD_SHORTCUTS_ITEM_ID => {
                    // Help ▸ Keyboard Shortcuts は文書の窓 1 つに一覧のタブを開かせる(要件130 契約1・2)。
                    menu::handle_keyboard_shortcuts_click(app_handle);
                }
                id if let Some(n) = menu::focus_group_of_item_id(id) => {
                    // Window ▸ Focus Group N は N を payload に前面の窓へ(要件92 契約11 の 6)。
                    menu::emit_to_focused(app_handle, menu::MENU_FOCUS_GROUP_EVENT, n);
                }
                id if let Some(direction) = menu::focus_group_direction_of_item_id(id) => {
                    menu::emit_to_focused(app_handle, menu::MENU_FOCUS_GROUP_DIRECTION_EVENT, direction);
                }
                id if id == menu::MOVE_TAB_TO_NEW_WINDOW_ITEM_ID => {
                    // 新しい窓(new_window)を開き、元のタブを閉じるのは窓の側(要件92 契約17 の 3)。
                    menu::handle_menu_open_click(app_handle, menu::MENU_MOVE_TAB_TO_NEW_WINDOW_EVENT);
                }
                id if id == menu::AGENTS_ITEM_ID => {
                    // Window > Agents shows or hides the one Agents window (requirement 94).
                    // The check follows the window, not muda's flip on the click.
                    menu::revert_check_toggle(app_handle, menu::AGENTS_ITEM_ID);
                    agents::window::toggle_agents_window(app_handle);
                }
                id if id == menu::DUPLICATE_WINDOW_ITEM_ID => {
                    // 複製の中身(root・文書・展開)は窓しか知らないので、
                    // Open 系と同じくフォーカス中の窓へ投げて任せる(要件#34)。
                    menu::handle_menu_open_click(app_handle, menu::MENU_DUPLICATE_WINDOW_EVENT);
                }
                id if id == menu::ZOOM_IN_ITEM_ID => {
                    // 倍率も対象ビューアの判定もフロント側にしかないので、
                    // Open 系と同じくフォーカス中の窓へ投げて任せる(要件#36)。
                    menu::handle_menu_open_click(app_handle, menu::MENU_ZOOM_IN_EVENT);
                }
                id if id == menu::ZOOM_OUT_ITEM_ID => {
                    menu::handle_menu_open_click(app_handle, menu::MENU_ZOOM_OUT_EVENT);
                }
                id if id == menu::ACTUAL_SIZE_ITEM_ID => {
                    menu::handle_menu_open_click(app_handle, menu::MENU_ZOOM_RESET_EVENT);
                }
                id if id == menu::RELOAD_FILE_ITEM_ID => {
                    // 開いている文書も、未保存の確認も、開いた command もツリーも窓の側に
                    // しかないので、Zoom と同じくフォーカス中の窓へ投げて任せる(要件#80 契約2)。
                    menu::handle_menu_open_click(app_handle, menu::MENU_RELOAD_FILE_EVENT);
                }
                id if id == menu::OPEN_FILE_ITEM_ID => {
                    menu::handle_menu_open_click(app_handle, menu::MENU_OPEN_FILE_EVENT);
                }
                id if id == menu::OPEN_FOLDER_ITEM_ID => {
                    menu::handle_menu_open_click(app_handle, menu::MENU_OPEN_FOLDER_EVENT);
                }
                id if id == menu::GO_TO_ITEM_ID => {
                    // 今の root も展開も、打たれたパスの解決も窓の側にしかないので、
                    // Open 系と同じくフォーカス中の窓へ投げて任せる(要件#60 契約①)。
                    menu::handle_menu_open_click(app_handle, menu::MENU_GO_TO_EVENT);
                }
                id if id == menu::RECENT_FILES_ITEM_ID => {
                    // 区画は窓の Explorer の下にあり、出せるか(root・履歴選択画面)も
                    // どの行へフォーカスするかも窓の側にしかないので、Go to Path… と
                    // 同じくフォーカス中の窓へ投げて任せる(要件#64 契約5)。
                    menu::handle_menu_open_click(app_handle, menu::MENU_RECENT_FILES_EVENT);
                }
                id if id == menu::DASHBOARD_ITEM_ID => {
                    // Dashboard に入れ替えるか・後ろの画面に戻るか・何もしないか(戻る先の
                    // 無い Dashboard)は窓の側にしかないので、Go to Path… と同じくフォーカス
                    // 中の窓へ投げて任せる(要件#83 契約3・4)。
                    menu::handle_menu_open_click(app_handle, menu::MENU_DASHBOARD_EVENT);
                }
                id if id == menu::FIND_ITEM_ID => {
                    // 何が表示されていて探せる文字があるかは窓の側にしかないので、
                    // Open 系と同じくフォーカス中の窓へ投げて任せる(要件#54 契約①)。
                    menu::handle_menu_open_click(app_handle, menu::MENU_FIND_EVENT);
                }
                id if id == menu::FIND_REPLACE_ITEM_ID => {
                    // 置換の行を出せる面かは窓の側にしかないので、Find… と同じくフォーカス中の窓へ
                    // 投げて任せる(要件#74 第3段 3-3・3-12)。
                    menu::handle_menu_open_click(app_handle, menu::MENU_FIND_REPLACE_EVENT);
                }
                id if id == menu::FIND_IN_FOLDER_ITEM_ID => {
                    // 開いている root も検索パネルも窓の側にしかないので、Find… と
                    // 同じくフォーカス中の窓へ投げて任せる(要件#55 契約①)。
                    menu::handle_menu_open_click(app_handle, menu::MENU_FIND_IN_FOLDER_EVENT);
                }
                id if id == menu::SAVE_ITEM_ID => {
                    // 編集中かどうかも保存する中身も窓の側にしかないので、
                    // Open 系と同じくフォーカス中の窓へ投げて任せる(要件#48)。
                    menu::handle_menu_open_click(app_handle, menu::MENU_SAVE_EVENT);
                }
                id if id == menu::SAVE_AS_ITEM_ID => {
                    // 保存のダイアログも書く中身も窓の側にしかないので、Save と同じく
                    // フォーカス中の窓へ投げて任せる(要件#89 契約1)。
                    menu::handle_menu_open_click(app_handle, menu::MENU_SAVE_AS_EVENT);
                }
                id if id == menu::SETTINGS_ITEM_ID => {
                    // 設定ファイルの置き場も既定値も Rust が知っているので、窓へは投げず
                    // Rust の中で「無ければ書き出して新しい窓で開く」まで済ませる(要件#65 契約6)。
                    menu::handle_settings_click(app_handle);
                }
                id if id == menu::APPEARANCE_LIGHT_ITEM_ID => {
                    // モードは窓の見た目の好み(localStorage・<html data-theme>)なので、
                    // ズームと同じくフォーカス中の窓へ投げて任せる(要件#56 契約 3)。
                    menu::handle_menu_open_click(app_handle, menu::MENU_APPEARANCE_LIGHT_EVENT);
                }
                id if id == menu::APPEARANCE_DARK_ITEM_ID => {
                    menu::handle_menu_open_click(app_handle, menu::MENU_APPEARANCE_DARK_EVENT);
                }
                id if id == menu::APPEARANCE_SYSTEM_ITEM_ID => {
                    menu::handle_menu_open_click(app_handle, menu::MENU_APPEARANCE_SYSTEM_EVENT);
                }
                id if id == menu::TOGGLE_FULL_WIDTH_ITEM_ID => {
                    // 本文の幅(72ch / 幅いっぱい)も窓の側の好み(要件#56 契約 4)。
                    menu::handle_menu_open_click(app_handle, menu::MENU_TOGGLE_FULL_WIDTH_EVENT);
                }
                id if id == menu::EXPORT_DEFAULT_THEME_ITEM_ID => {
                    // Default のテーマを themes/ に書き出して新しい窓で開く。Settings… と
                    // 同じく Rust の中で完結し、窓へは投げない(要件#56 AC-56-23)。
                    menu::handle_export_default_theme_click(app_handle);
                }
                id if id == menu::SHOW_FORMAT_TOOLBAR_ITEM_ID => {
                    // 書式のツールバーを出せる面か(Markdown の面)は窓の側にしかないので前面の窓へ。muda がクリックで
                    // 反転したチェックは先に戻し、チェック印は窓が format_toolbar_state で知らせる値だけで動かす
                    // (要件#74 第4段 4-2・/code-review B)。受け手のない面ではチェックは変わらない。
                    menu::revert_check_toggle(app_handle, menu::SHOW_FORMAT_TOOLBAR_ITEM_ID);
                    menu::handle_menu_open_click(app_handle, menu::MENU_SHOW_FORMAT_TOOLBAR_EVENT);
                }
                id if id == menu::RAW_SOURCE_ITEM_ID => {
                    // rendered ⇄ raw は前面の窓の面の仕事(要件#74 契約23)。muda がクリックで反転したチェックは先に
                    // 戻し、チェック印は窓が raw_source_state で知らせる値だけで動かす(listen_raw_source_state・
                    // /code-review B)。受け手のない面ではチェックは変わらない。
                    menu::revert_check_toggle(app_handle, menu::RAW_SOURCE_ITEM_ID);
                    menu::handle_menu_open_click(app_handle, menu::MENU_RAW_SOURCE_EVENT);
                }
                id if id == menu::SHOW_ALL_ALERTS_ITEM_ID => {
                    // 表示の設定は窓の側(localStorage)にあるので前面の窓へ。設定が変わると窓が
                    // alerts_state で知らせ、全部の窓には storage イベントで広がる(要件#90 契約1・7)。
                    menu::handle_menu_open_click(app_handle, menu::MENU_ALERTS_SHOW_ALL_EVENT);
                }
                id if id == menu::HIDE_ALL_ALERTS_ITEM_ID => {
                    menu::handle_menu_open_click(app_handle, menu::MENU_ALERTS_HIDE_ALL_EVENT);
                }
                id if id == menu::SHOW_SPECTRUM_ITEM_ID => {
                    // The setting lives in the window (localStorage): the focused window toggles it and answers with
                    // spectrum_state, which sets the check again (no revert of muda's flip; requirement #91 contract 11).
                    menu::handle_menu_open_click(app_handle, menu::MENU_SHOW_SPECTRUM_EVENT);
                    // 要件104 見直し 6 回目: 送る窓が無い(Usage の窓が前など)ときだけ、muda の反転を戻す。
                    menu::revert_unsent_check(app_handle, id);
                }
                id if id == menu::SHOW_LEFT_SIDEBAR_ITEM_ID => {
                    // サイド領域の配置は窓の側(localStorage)にあるので前面の窓へ。muda が反転したチェックは、窓が
                    // side_layout_state で知らせる値で合わせ直す(revert_check_toggle は呼ばない=要件92 契約21)。
                    menu::handle_menu_open_click(app_handle, menu::MENU_SHOW_LEFT_SIDEBAR_EVENT);
                    menu::revert_unsent_check(app_handle, id);
                }
                id if id == menu::SHOW_RIGHT_SIDEBAR_ITEM_ID => {
                    menu::handle_menu_open_click(app_handle, menu::MENU_SHOW_RIGHT_SIDEBAR_EVENT);
                    menu::revert_unsent_check(app_handle, id);
                }
                id if id == menu::RESET_PANEL_LAYOUT_ITEM_ID => {
                    menu::handle_menu_open_click(app_handle, menu::MENU_RESET_PANEL_LAYOUT_EVENT);
                }
                id if let Some(panel) = menu::panel_of_item_id(id) => {
                    // View ▸ Panels の各項目はパネルの識別子を payload に前面の窓へ(要件92 契約4 の 2)。
                    menu::emit_to_focused(app_handle, menu::MENU_TOGGLE_PANEL_EVENT, panel.to_string());
                    menu::revert_unsent_check(app_handle, id);
                }
                id if let Some(kind) = menu::alert_kind_of_item_id(id) => {
                    // 種類のチェックは muda の自動反転のまま。窓が alerts_state で set_checked し直す
                    // (revert_check_toggle は呼ばない=要件#90 判断 5)。
                    menu::emit_to_focused(app_handle, menu::MENU_ALERTS_TOGGLE_KIND_EVENT, kind.to_string());
                    menu::revert_unsent_check(app_handle, id);
                }
                id if id.starts_with(menu::FORMAT_ITEM_ID_PREFIX) => {
                    // Format ▸ の項目はすべて ID を payload に前面の窓へ(要件#74 契約8)。
                    menu::emit_to_focused(app_handle, menu::MENU_FORMAT_EVENT, id.to_string());
                }
                id if let Some(mode) = menu::terminal_theme_of_item_id(id) => {
                    // The terminal's colours rewrite appearance.terminalTheme in settings.json only;
                    // the theme watcher broadcasts to every window (one route, Issue #970).
                    menu::handle_terminal_theme_click(app_handle, mode);
                }
                id if id.starts_with(menu::APPEARANCE_THEME_ITEM_PREFIX) => {
                    // テーマは settings.json の appearance.theme だけを書き換える。全窓へ
                    // 配るのは theme.rs の watcher(経路を 1 本にする=要件#56 契約 3)。
                    let name = &id[menu::APPEARANCE_THEME_ITEM_PREFIX.len()..];
                    menu::handle_appearance_theme_click(app_handle, name);
                }
                _ => {}
            });

            // --- IPC Server: single-instance lock + socket server ---
            // Not for `--self-check` (要件#72 契約2・8): it must leave a running
            // Vellis — and the next one to start — exactly as they are.
            let lock_path = default_lock_path();
            // The lock and the server go together: the lock is what makes this
            // process the one that answers on the socket.
            let single_instance = plan.single_instance_lock && plan.ipc_server;
            // `vellis` from the CLI took the lock before starting Tauri
            // (要件#3 追補b 契約1) and it is kept as is — never taken again.
            let lock = match (single_instance, main_lock) {
                (true, Some(lock)) => Ok(Some(lock)),
                (true, None) => FileLock::try_acquire(&lock_path),
                (false, _) => Ok(None),
            };
            match lock {
                Ok(Some(lock)) => {
                    // We are the Main Process. Start the IPC server.
                    let socket_path = default_socket_path();
                    let app_handle_for_ipc = app.handle().clone();
                    let ipc_result = tauri::async_runtime::block_on(async move {
                        let (server, cmd_rx) = IpcServer::start(&socket_path)?;
                        spawn_command_handler(app_handle_for_ipc, cmd_rx);
                        Ok::<_, std::io::Error>((server, socket_path))
                    });
                    match ipc_result {
                        Ok((server, socket_path)) => {
                            // Keep the lock and server alive for the app lifetime
                            // by storing them in a managed state.
                            app.manage(IpcResources {
                                _lock: lock,
                                _server: server,
                            });

                            tracing::info!(
                                "IPC server started on {}",
                                socket_path.display()
                            );
                        }
                        Err(e) => {
                            tracing::error!("Failed to start IPC server: {}", e);
                            // Continue without IPC — the app still works as a
                            // standalone window.
                        }
                    }
                }
                Ok(None) if !single_instance => {}
                Ok(None) => {
                    // Another instance holds the lock. Only reachable when the
                    // app was started through `run` / `run_with_args` directly:
                    // the `vellis` binary (main.rs) takes the lock before Tauri
                    // starts (`ipc::launch`, 要件#3 追補b) and hands it in via
                    // `run_as_main`. Here we just log and continue.
                    tracing::warn!(
                        "Another Vellis instance holds the lock at {}",
                        lock_path.display()
                    );
                }
                Err(e) => {
                    // The lock file cannot be opened. The `vellis` binary has
                    // already warned on stderr and started us alone through
                    // `run_with_args` (要件#3 追補b 契約7): continue without the
                    // lock and without the IPC server.
                    tracing::warn!(
                        "Cannot take the single-instance lock at {}: {}; running without it (no IPC server)",
                        lock_path.display(),
                        e
                    );
                }
            }

            // --- Theme (要件#56 契約 3) ---
            // The startup warnings (if the theme is broken) and the watcher of
            // ~/.config/vellis/ and its themes/. Not for `--self-check`
            // (要件#72 契約2・8): no dialog, nothing kept running.
            if self_check_session.is_none() {
                theme::start(app.handle());
            }

            // --- Branch tree (要件96 契約6 の 4・5) ---
            // Old install attempts and shadow repositories go; after an
            // install the windows come back from the restore file.
            if self_check_session.is_none() {
                commands::branches::on_startup(app.handle());
            }

            // --- Update notification (要件#14) ---
            // One task for the whole process (single instance = one Rust
            // process behind every window). It is a no-op on the dev
            // channel, and every failure inside it is a log line only.
            if plan.update_check {
                update_check::spawn_poller(app.handle().clone());
                // A window opened after the check missed its broadcast; it asks
                // once its listener is in place and gets the remembered
                // release (要件#14 追補b).
                update_check::listen_banner_ready(app.handle());
            }

            // --- SpaceMouse (要件#24 / #25) ---
            // One input source for the process; it emits `spacemouse_input`
            // to every window and the 3D viewer picks it up while it is on
            // screen. The source is decided once here: the 3DconnexionClient
            // framework when 3DxWare is installed (it seizes the device, so
            // raw HID reads nothing), otherwise the raw HID reader. No device
            // (the common case) is not an error. The handle is kept in
            // managed state, but nothing drops it at quit: the process ends in
            // `std::process::exit` (closing the last window, `app.exit`) or in
            // Cocoa's own `exit()` (Command + Q), so managed state is never
            // released.
            // The `.run` callback below stops it explicitly on
            // `RunEvent::Exit` (要件#25 追補c).
            //
            // A `webdriver` build never starts an input source (backlog 190 /
            // 要件#25 追補b): the app under test would register with 3DxWare as
            // "Vellis" in take-over mode (or read the raw HID device), and a
            // force-quit leaves that registration behind, so the user's own
            // Vellis stops receiving the device. The verification app must not
            // seize the user's real hardware. It still manages the disabled
            // handle, so the focus handler above finds the state and does
            // nothing. Gated on the feature alone (no `debug_assertions`).
            //
            // `--self-check` never registers either (要件#72 契約8).
            if plan.spacemouse {
                #[cfg(not(feature = "webdriver"))]
                app.manage(spacemouse::start(app.handle().clone()));
                #[cfg(feature = "webdriver")]
                app.manage(spacemouse::SpaceMouseHandle::Disabled);
            } else {
                app.manage(spacemouse::SpaceMouseHandle::Disabled);
            }

            if let Some(session) = self_check_session.as_ref() {
                // `--self-check` (要件#72): register the window first, then
                // build it — hidden, with the recorder — and wire the report.
                tauri::async_runtime::block_on(async {
                    let mut wm = window_manager.lock().await;
                    wm.register_window(
                        self_check::SELF_CHECK_WINDOW_LABEL.into(),
                        initial_args.clone(),
                    );
                });
                let Some(config) = self_check_window.as_ref() else {
                    self_check::not_runnable("tauri.conf.json describes no window");
                };
                if let Err(e) = self_check::build_window(app.handle(), config, &plan) {
                    self_check::not_runnable(&format!(
                        "cannot create the window for {}: {e}",
                        session.file().display()
                    ));
                }
                session.start(app.handle());
            } else {
                // Register the default window created by tauri.conf.json with the
                // CLI-derived initial arguments. Files Finder's Open With handed
                // over before this point (要件#68) go to it when it has nothing
                // to show, and to new windows otherwise.
                let opened = app.state::<PendingOpens>().take_at_setup();
                let (initial_args_clone, to_new_windows) =
                    window::open_with::plan_initial_open(initial_args.clone(), opened);
                let wm_clone = window_manager.clone();
                tauri::async_runtime::spawn(async move {
                    let mut wm = wm_clone.lock().await;
                    wm.register_window("main".into(), initial_args_clone);
                });
                open_in_new_windows(app.handle(), to_new_windows);
            }

            // --- Agents window (要件94) ---
            // One thread runs `claude agents --json` for every window, and the
            // window comes back when it was shown at the last quit. Not for
            // `--self-check` (要件#72 契約8): nothing kept running, no window.
            if self_check_session.is_none() {
                agents::start_poller(app.handle().clone());
                // 要件134: which tmux tabs show a Background session, told to
                // the window in front.
                background_tabs::start_watch(app.handle().clone());
                // 段階2: one task per ssh host of `agents.remoteHosts`, apart
                // from the poller above (契約15 (s3)).
                agents::remote::start_remote_pollers(app.handle().clone());
                agents::window::restore_agents_window_at_launch(app.handle());
            }

            // Hook into window creation events for tracking.
            let wm_for_events = app.state::<AppState>().window_manager.clone();
            app.listen("tauri://window-created", move |_event| {
                // New windows created via `new_window` command are already
                // registered in WindowManager before the window is built,
                // so this hook is a no-op for now.
                let _ = &wm_for_events;
            });

            Ok(())
        })
        .build(context);

    if is_self_check {
        let mut app = match built {
            Ok(app) => app,
            Err(e) => self_check::not_runnable(&format!("cannot start the app: {e}")),
        };
        // No Dock icon and no focus taken (要件#72 契約3・(g)). The event loop
        // activates the app as it finishes launching, which would pull the
        // keyboard focus away from whatever the user is typing into — so the
        // launch happens as Prohibited (cannot be activated, no Dock icon) and
        // `setup` turns it into Accessory (no Dock icon) once that is past.
        #[cfg(target_os = "macos")]
        if !plan.dock_icon {
            app.set_activation_policy(tauri::ActivationPolicy::Prohibited);
        }
        app.run(|_, _| {});
    } else {
        built
            .expect("error while running tauri application")
            .run(|app_handle, event| {
                // Every ordinary quit (Command + Q, the menu, closing the last
                // window, the Dock, logging out) ends here, and the process
                // then exits (`std::process::exit`, or Cocoa's `exit()` after
                // Command + Q) without dropping managed state —
                // so the SpaceMouse source is stopped explicitly, or the
                // 3DxWare registration outlives the process (要件#25 追補c).
                // This runs on the main thread, the one that registered.
                if let tauri::RunEvent::Exit = event {
                    if let Some(spacemouse) = app_handle.try_state::<spacemouse::SpaceMouseHandle>()
                    {
                        spacemouse.shutdown();
                    }
                    // Managed state is not dropped either, so the terminals'
                    // shells are ended here (要件76 契約7).
                    if let Some(terminals) =
                        app_handle.try_state::<terminal::session::TerminalManager>()
                    {
                        terminals.close_all(true);
                    }
                    // ...and the Web tabs' login waiting to be written goes to the
                    // keychain now (要件93 契約10 の 6).
                    if let Some(web_tabs) = app_handle.try_state::<web_tab::WebTabs>() {
                        web_tabs.flush_login();
                    }
                }
                // Finder's Open With, a drop on the Dock icon, `open -a`
                // (要件#68). Before `setup` the files are kept for the initial
                // window; after it each one opens in a new window.
                #[cfg(target_os = "macos")]
                if let tauri::RunEvent::Opened { urls } = event {
                    let uris = window::open_with::opened_file_uris(&urls);
                    let to_open = app_handle.state::<PendingOpens>().receive(uris);
                    open_in_new_windows(app_handle, to_open);
                }
                #[cfg(not(target_os = "macos"))]
                let _ = (app_handle, event);
            });
    }
}

/// Open each URI in a new window, in order, the way `vellis <path>` does
/// against a running Vellis (要件#68 契約4・5): one task awaits the CLI's
/// `OpenPath` for each, so the windows appear in the order the files came.
fn open_in_new_windows(app: &tauri::AppHandle, uris: Vec<String>) {
    if uris.is_empty() {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        for uri in uris {
            let request = ipc::protocol::Request::OpenPath {
                uri,
                new_window: true,
            };
            ipc::handler::dispatch_command(&app, request).await;
        }
    });
}

/// Resources kept alive for the lifetime of the application.
///
/// Dropping `IpcResources` releases the file lock and stops the IPC server.
struct IpcResources {
    _lock: FileLock,
    _server: IpcServer,
}
