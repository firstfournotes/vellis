//! Issue #1154(不具合)の受け入れテスト — ssh のマシンで、一覧に出ない長さの名前の tmux のセッションを New で作れてしまう。
//! 正本= Issue #1154 の本文と判断の記録。一覧の側の上限(256 バイト)は Issue #1146 のまま(`acceptance_issue1146.rs`)。
//!
//! ## 判定するもの(TMUX のパネル= `tmux_new_session`、Agents のパネル= `agent_panel_new_session` の 2 つの command を本当に呼ぶ)
//! - `refused_`: ssh の root の窓で、掃除したあと(`sanitize_tmux_session_name`)の名前が上限を超える New は、次の 1 行で断られ、
//!   ssh の接続もリモートの tmux も 1 度も動かない(一覧の読み取りも含めて): `Session name is too long (max 256 bytes).`
//! - `refused_a_default_name_`: 名前を空で New したとき(要件111 の既定の名前= root のフォルダ名)も、その名前が上限を超えれば同じ 1 行で断られ、
//!   セッションは作られない(既定の名前は一覧とホームを読んでから決まるので、読み取りの接続は動く)
//! - `accepted_`: ちょうど 256 バイトまでの名前は今までどおり、切り詰めずに作れて、`tmux_list` の一覧に出る
//! - `local_`: 手元の root の窓の New / Rename は、長い名前でも今までどおり(新しい制限を足さない)
//!
//! 長さの数え方は一覧と同じ: 掃除したあとの名前を tmux が出す形(`\` は `\\` の 2 つ)にした UTF-8 のバイト数。
//! 文字の数でも、打ったままの長さでも、tmux に渡す引数(最後の `;` が `\;` になる)の長さでもない。
//!
//! ## 赤の源(実装の前)
//! 作る側に長さの確かめが無い。`refused_` の 2 つが「断られずに作れてしまう」で赤(コンパイルは通る)。`accepted_` と `local_` は
//! 直す前から緑で、直したあとも緑のままであること(境界を狭くしない・手元に制限を足さない)を見る。
//!
//! ## 作り(外のネットワーク・本物の ~/.ssh・利用者の tmux のサーバーに触らない)
//! - リモート= `scripts/e2e-sshd.sh` の使い捨ての sshd(127.0.0.1・偽の HOME)。接続と、動かしたコマンドの数は sshd のログで数える
//! - tmux= 偽の HOME の `.local/bin/tmux`。受けた引数を控えてから本物の tmux を動かす。サーバーは `TMUX_TMPDIR` で、リモート用と
//!   手元用の一時のフォルダに分ける(`TMUX_TMPDIR` が無ければ何も動かさずに終わる)。ペインで動くのは `cat` だけで、打ち込まれる
//!   `claude`・`codex` は起動しない。`claude` も偽物を PATH の先頭に置く
//! - 窓= 見えない `tauri::Window`(Wry)。command が Wry の窓を受けるので MockRuntime では呼べず、macOS の窓は main スレッドでしか
//!   作れない。だからこのファイルは `harness = false`(`acceptance_req130_menu.rs` と同じ。`Cargo.toml` に登録)で、イベントの輪は回さない
//! - 環境変数(HOME・PATH・SSH_AUTH_SOCK・TMUX_TMPDIR)は、ほかのスレッドを作る前に、このプロセスだけのものとして 1 度だけ書く

#[cfg(not(target_os = "macos"))]
fn main() {
    println!("acceptance_issue1154: macOS only");
}

#[cfg(target_os = "macos")]
fn main() {
    mac::run();
}

#[cfg(target_os = "macos")]
mod mac {
    use std::collections::{BTreeMap, HashMap};
    use std::os::unix::fs::PermissionsExt;
    use std::panic::{catch_unwind, AssertUnwindSafe};
    use std::path::{Path, PathBuf};
    use std::process::Command;
    use std::sync::Arc;

    use tauri::{App, Manager, Window};

    use vellis_lib::agent_panel::remote::RemotePanelReads;
    use vellis_lib::agent_panel::AgentLaunchKind;
    use vellis_lib::agents::AgentsState;
    use vellis_lib::commands::agent_panel::agent_panel_new_session;
    use vellis_lib::commands::tmux::{tmux_list, tmux_new_session, tmux_rename_session};
    use vellis_lib::commands::AppState;
    use vellis_lib::fs::registry::FileProviderRegistry;
    use vellis_lib::watch::hub::DocumentCoordinator;
    use vellis_lib::terminal::session::TerminalManager;
    use vellis_lib::tmux::{sanitize_tmux_session_name, TmuxLaunch, TmuxState, TMUX_FALLBACK_PATHS};
    use vellis_lib::window::manager::{WindowArgs, WindowManager};

    /// 断りの 1 行(Issue #1154)。
    const TOO_LONG: &str = "Session name is too long (max 256 bytes).";
    /// 一覧の上限(Issue #1146 で変えない)。
    const NAME_MAX: usize = 256;
    /// リモートに初めからあるセッション。これが無いと、長い名前だけになった一覧が Unreadable になり(#1146)、赤の理由が混ざる。
    const SEED: &str = "seed";

    // -----------------------------------------------------------------------
    // 材料(名前)
    // -----------------------------------------------------------------------

    /// tmux が一覧に出す形の長さ(`\` は 2 つ)。
    fn listed_bytes(clean: &str) -> usize {
        clean.len() + clean.matches('\\').count()
    }

    fn clean(raw: &str) -> String {
        sanitize_tmux_session_name(raw).expect("fixture: the name keeps something")
    }

    /// (何を見るか, 打った名前)。どれも一覧の形で 256 バイトを超える。
    fn names_over_the_limit() -> Vec<(&'static str, String)> {
        let names = vec![
            ("257 ASCII letters", "a".repeat(257)),
            ("1000 ASCII letters", "b".repeat(1000)),
            ("86 Japanese letters (258 bytes, 86 characters)", "あ".repeat(86)),
            ("85 Japanese letters and 2 ASCII (257 bytes)", format!("{}ab", "い".repeat(85))),
            ("256 bytes as typed, 257 as listed (one backslash)", format!("\\{}", "c".repeat(255))),
            ("129 bytes as typed, 257 as listed (backslashes)", format!("{}d", "\\".repeat(128))),
            ("257 bytes once the ends are cleaned", format!(" .{}: ", "e".repeat(257))),
        ];
        for (what, raw) in &names {
            assert!(listed_bytes(&clean(raw)) > NAME_MAX, "fixture: {what} is over the limit");
        }
        names
    }

    /// (何を見るか, 打った名前)。どれも一覧の形でちょうど 256 バイト。
    fn names_at_the_limit() -> Vec<(&'static str, String)> {
        let names = vec![
            ("256 ASCII letters", "f".repeat(256)),
            ("85 Japanese letters and 1 ASCII", format!("{}g", "う".repeat(85))),
            ("1 ASCII and 85 Japanese letters", format!("h{}", "え".repeat(85))),
            ("255 bytes as typed, 256 as listed (one backslash)", format!("\\{}", "i".repeat(254))),
            ("128 backslashes, 256 as listed", "\\".repeat(128)),
            ("a last `;` (tmux is given `\\;`, one byte more)", format!("{};", "j".repeat(255))),
            ("259 bytes as typed, 256 once the ends are cleaned", format!(" .{}:", "k".repeat(256))),
            ("258 bytes as typed, 256 once the wide space is cleaned", format!("{}\u{3000}{}", "l".repeat(200), "m".repeat(55))),
        ];
        for (what, raw) in &names {
            assert_eq!(listed_bytes(&clean(raw)), NAME_MAX, "fixture: {what} is exactly at the limit");
        }
        names
    }

    /// ssh の root のフォルダの名前(要件111 の既定の名前の元)。そのままなら 256 バイト、一覧の形で 257 バイト。
    fn long_folder_name() -> String {
        let name = format!("{}\\", "け".repeat(85));
        assert_eq!((clean(&name).as_str(), name.len(), listed_bytes(&name)), (name.as_str(), NAME_MAX, NAME_MAX + 1), "fixture");
        name
    }

    fn short(name: &str) -> String {
        let head: String = name.chars().take(6).collect();
        format!("{head}… ({} bytes)", name.len())
    }

    // -----------------------------------------------------------------------
    // 使い捨ての sshd・tmux・窓
    // -----------------------------------------------------------------------

    fn script() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/e2e-sshd.sh")
    }

    fn write_executable(path: &Path, text: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
    }

    /// `export KEY='VALUE'` の行(e2e-sshd.sh の出力)。
    fn parse_exports(text: &str) -> HashMap<String, String> {
        text.lines()
            .filter_map(|l| l.strip_prefix("export "))
            .filter_map(|l| l.split_once('='))
            .map(|(k, v)| (k.to_string(), v.trim_matches('\'').to_string()))
            .collect()
    }

    /// 1 つの tmux のサーバー(`TMUX_TMPDIR` で分ける)。
    struct TmuxServer {
        tmpdir: PathBuf,
        wrapper: PathBuf,
    }

    impl TmuxServer {
        fn run(&self, args: &[&str]) -> std::process::Output {
            Command::new(&self.wrapper).args(args).env("TMUX_TMPDIR", &self.tmpdir).output().expect("run tmux")
        }

        /// ここまでに tmux が動いた回数と、その引数(1 回が 1 行)。
        fn calls(&self) -> Vec<String> {
            let text = std::fs::read_to_string(self.tmpdir.join("calls")).unwrap_or_default();
            text.lines().map(str::to_string).collect()
        }

        /// サーバーにあるセッションの名前(tmux の出す形のまま)。
        fn session_names(&self) -> Vec<String> {
            let out = self.run(&["-u", "list-sessions", "-F", "#{session_name}"]);
            String::from_utf8_lossy(&out.stdout).lines().map(str::to_string).collect()
        }
    }

    struct Fixture {
        app: App,
        ssh_window: Window,
        /// The window whose ssh root is the folder [`long_folder_name`].
        long_root_window: Window,
        local_window: Window,
        remote: TmuxServer,
        local: TmuxServer,
        sshd_dir: PathBuf,
        sshd_log: PathBuf,
        _dirs: Vec<tempfile::TempDir>,
    }

    /// `start` が途中で panic しても sshd を残さない。
    struct StopSshd(PathBuf);

    impl Drop for StopSshd {
        fn drop(&mut self) {
            let _ = Command::new(script()).arg("stop").arg(&self.0).output();
        }
    }

    impl Fixture {
        fn start() -> (Fixture, StopSshd) {
            assert!(Path::new("/usr/sbin/sshd").exists(), "/usr/sbin/sshd is on this Mac and the CI runner");
            let real_tmux = TMUX_FALLBACK_PATHS.iter().find(|p| Path::new(p).exists()).expect("tmux is on this Mac and the CI runner");

            // The sockets' folders are short ones under $TMPDIR (a socket's path has a length limit).
            let short_dir = || tempfile::Builder::new().prefix("i1154-").tempdir().unwrap();
            let (remote_tmp, local_tmp) = (short_dir(), short_dir());
            let remote_dir = remote_tmp.path().canonicalize().unwrap();
            let local_dir = local_tmp.path().canonicalize().unwrap();

            let base = Path::new(env!("CARGO_TARGET_TMPDIR"));
            std::fs::create_dir_all(base).unwrap();
            let sshd_tmp = tempfile::Builder::new().prefix("issue1154-").tempdir_in(base).unwrap();
            let mut start = Command::new(script());
            start.arg("start").arg(sshd_tmp.path()).env("VELLIS_E2E_SSHD_TMUX_TMPDIR", &remote_dir);
            for k in ["VELLIS_E2E_SSHD_DIR", "VELLIS_E2E_SSHD_PORT", "VELLIS_E2E_SSHD_TOFU", "VELLIS_E2E_SSHD_NO_AGENT", "VELLIS_E2E_SSHD_SFTP_HOME"] {
                start.env_remove(k);
            }
            let stop = StopSshd(sshd_tmp.path().canonicalize().unwrap());
            let out = start.output().expect("run scripts/e2e-sshd.sh start");
            assert!(out.status.success(), "e2e-sshd.sh start failed:\n{}", String::from_utf8_lossy(&out.stderr));
            let exports = parse_exports(&String::from_utf8_lossy(&out.stdout));
            let sshd_dir = PathBuf::from(&exports["VELLIS_E2E_SSHD_DIR"]);
            let home = sshd_dir.join("home");

            let env_out = Command::new(script()).arg("exec").arg(&sshd_dir).args(["--", "/usr/bin/env"]).output().unwrap();
            assert!(env_out.status.success(), "e2e-sshd.sh exec env failed:\n{}", String::from_utf8_lossy(&env_out.stderr));
            let app_env: BTreeMap<String, String> = String::from_utf8_lossy(&env_out.stdout)
                .lines()
                .filter_map(|l| l.split_once('=').map(|(k, v)| (k.to_string(), v.to_string())))
                .collect();
            for k in ["HOME", "CFFIXED_USER_HOME", "XDG_CONFIG_HOME", "PATH", "SSH_AUTH_SOCK"] {
                std::env::set_var(k, app_env.get(k).unwrap_or_else(|| panic!("the app env has {k}")));
            }
            std::env::set_var("TMUX_TMPDIR", &local_dir);
            std::env::remove_var("TMUX");
            assert_eq!(std::env::var_os("HOME").unwrap(), home.as_os_str(), "the fake home");

            let bin = home.join(".local/bin");
            let conf = home.join("tmux.conf");
            std::fs::write(&conf, "set -g default-shell /bin/sh\nset -g default-command 'echo ready; exec /bin/cat'\n").unwrap();
            let wrapper = bin.join("tmux");
            write_executable(
                &wrapper,
                &format!(
                    "#!/bin/sh\n[ -n \"$TMUX_TMPDIR\" ] || exit 97\nunset TMUX\n{{ printf '%s ' \"$@\"; echo; }} >> \"$TMUX_TMPDIR/calls\"\nexec '{real_tmux}' -f '{}' \"$@\"\n",
                    conf.display()
                ),
            );
            write_executable(&bin.join("claude"), "#!/bin/sh\necho '[]'\n");
            write_executable(&bin.join("codex"), "#!/bin/sh\nexit 0\n");
            for rc in [".profile", ".bash_profile", ".zprofile", ".zshrc"] {
                std::fs::write(home.join(rc), "PATH=\"$HOME/.local/bin:$PATH\"\nexport PATH\n").unwrap();
            }

            let remote = TmuxServer { tmpdir: remote_dir, wrapper: wrapper.clone() };
            let local = TmuxServer { tmpdir: local_dir, wrapper };
            let remote_root = exports["VELLIS_E2E_SSH_ROOT"].clone();
            let seeded = remote.run(&["new-session", "-d", "-s", SEED, "-c", &remote_root]);
            assert!(seeded.status.success(), "the seed session: {}", String::from_utf8_lossy(&seeded.stderr));

            let registry = Arc::new(FileProviderRegistry::new());
            let state = AppState {
                fs_registry: registry.clone(),
                coordinator: Arc::new(DocumentCoordinator::new(registry)),
                window_manager: Arc::new(tokio::sync::Mutex::new(WindowManager::new())),
                annotation_stores: Arc::default(),
            };
            let local_root = home.join("local-root");
            std::fs::create_dir_all(&local_root).unwrap();
            std::fs::create_dir(Path::new(&remote_root).join(long_folder_name())).unwrap();
            let long_root_uri = format!("{}/{}", exports["VELLIS_E2E_SSH_URI"], long_folder_name().replace('\\', "%5C"));
            {
                let mut windows = state.window_manager.blocking_lock();
                let root = |root: String| WindowArgs { root: Some(root), ..WindowArgs::default() };
                windows.register_window("vellis-1".into(), root(exports["VELLIS_E2E_SSH_URI"].clone()));
                windows.register_window("vellis-2".into(), root(local_root.to_str().unwrap().to_string()));
                windows.register_window("vellis-3".into(), root(long_root_uri));
            }
            let mut app = tauri::Builder::default()
                .manage(state)
                .manage(TerminalManager::new())
                .manage(TmuxState::default())
                .manage(AgentsState::default())
                .manage(RemotePanelReads::default())
                .build(tauri::test::mock_context(tauri::test::noop_assets()))
                .expect("build the app");
            app.set_activation_policy(tauri::ActivationPolicy::Prohibited);
            let window = |label: &str| {
                tauri::window::WindowBuilder::new(&app, label).visible(false).focused(false).build().expect("a hidden window")
            };
            let (ssh_window, local_window, long_root_window) = (window("vellis-1"), window("vellis-2"), window("vellis-3"));

            let sshd_log = sshd_dir.join("sshd/sshd.log");
            let fixture = Fixture {
                app,
                ssh_window,
                long_root_window,
                local_window,
                remote,
                local,
                sshd_dir,
                sshd_log,
                _dirs: vec![remote_tmp, local_tmp, sshd_tmp],
            };
            (fixture, stop)
        }

        /// sshd が受けた接続と、動かしたコマンドの数。
        fn ssh_activity(&self) -> usize {
            let log = std::fs::read_to_string(&self.sshd_log).expect("the sshd log");
            log.lines().filter(|l| l.contains("Connection from ") || l.contains("Starting session: ")).count()
        }

        /// TMUX のパネルの New。答えはセッションの名前。
        fn tmux_panel_new(&self, window: &Window, name: &str, launch: TmuxLaunch) -> Result<String, String> {
            let made = tmux_new_session(name.to_string(), launch, None, window.clone(), self.app.state(), self.app.state());
            tauri::async_runtime::block_on(made).map(|created| created.name)
        }

        /// Agents のパネルの New。答えはセッションの名前。
        fn agents_panel_new(&self, window: &Window, name: &str, kind: AgentLaunchKind) -> Result<String, String> {
            let made =
                agent_panel_new_session(kind, name.to_string(), window.clone(), self.app.state(), self.app.state(), self.app.state());
            tauri::async_runtime::block_on(made).map(|answer| answer.created.name)
        }

        /// 窓の TMUX のパネルの一覧に出る名前(Show All なし)。
        fn listed(&self, window: &Window) -> Vec<String> {
            let app = &self.app;
            let listing = tmux_list(false, window.clone(), app.state(), app.state(), app.state(), app.state(), app.state());
            let answer = tauri::async_runtime::block_on(listing).expect("tmux_list");
            answer.listing.rows.into_iter().map(|row| row.name).collect()
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            self.remote.run(&["kill-server"]);
            self.local.run(&["kill-server"]);
            let _ = Command::new(script()).arg("stop").arg(&self.sshd_dir).output();
        }
    }

    // -----------------------------------------------------------------------
    // ssh の root の窓: 上限を超える名前は断る
    // -----------------------------------------------------------------------

    /// `new` が `raw` を断りの 1 行で断り、ssh の接続もリモートの tmux も動かさないこと。違いを `problems` に足す。
    fn check_refused(f: &Fixture, what: &str, raw: &str, new: impl FnOnce(&str) -> Result<String, String>, problems: &mut Vec<String>) {
        let (ssh_before, tmux_before) = (f.ssh_activity(), f.remote.calls().len());
        match new(raw) {
            Err(reason) if reason == TOO_LONG => {}
            Err(reason) => problems.push(format!("{what}: refused with another reason: {reason:?}")),
            Ok(name) => problems.push(format!("{what}: not refused, made {}", short(&name))),
        }
        let ssh = f.ssh_activity() - ssh_before;
        if ssh != 0 {
            problems.push(format!("{what}: {ssh} ssh connections or commands (none expected)"));
        }
        let calls = f.remote.calls()[tmux_before..].iter().map(|c| c.split(' ').take(2).collect::<Vec<_>>().join(" ")).collect::<Vec<_>>();
        if !calls.is_empty() {
            problems.push(format!("{what}: tmux ran on the machine: {calls:?}"));
        }
    }

    fn refused_by_the_tmux_panel_before_anything_runs_on_the_machine(f: &Fixture) {
        let mut problems = Vec::new();
        for (what, raw) in names_over_the_limit() {
            check_refused(f, what, &raw, |name| f.tmux_panel_new(&f.ssh_window, name, TmuxLaunch::Shell), &mut problems);
        }
        for launch in [TmuxLaunch::Claude, TmuxLaunch::Codex] {
            let what = format!("257 bytes, starting {launch:?}");
            let name = format!("{launch:?}{}", "n".repeat(257 - format!("{launch:?}").len()));
            check_refused(f, &what, &name, |name| f.tmux_panel_new(&f.ssh_window, name, launch), &mut problems);
        }
        assert!(problems.is_empty(), "{}", problems.join("\n"));
    }

    fn refused_by_the_agents_panel_before_anything_runs_on_the_machine(f: &Fixture) {
        let mut problems = Vec::new();
        for (i, (what, raw)) in names_over_the_limit().into_iter().enumerate() {
            // A letter of its own (one more byte): no name of the other panel's test.
            let raw = format!("{}p", raw.trim_end_matches([' ', ':']));
            let kind = if i % 2 == 0 { AgentLaunchKind::Claude } else { AgentLaunchKind::Codex };
            let what = format!("{what}, and one more letter");
            check_refused(f, &what, &raw, |name| f.agents_panel_new(&f.ssh_window, name, kind), &mut problems);
        }
        // Exactly one byte over, typed and listed.
        for (what, raw) in [("257 bytes", "q".repeat(257)), ("257 as listed", format!("r\\{}", "r".repeat(254)))] {
            assert_eq!(listed_bytes(&clean(&raw)), NAME_MAX + 1, "fixture");
            check_refused(f, what, &raw, |name| f.agents_panel_new(&f.ssh_window, name, AgentLaunchKind::Claude), &mut problems);
        }
        assert!(problems.is_empty(), "{}", problems.join("\n"));
    }

    /// 要件111 の既定の名前(名前を空で New)。一覧は読むが、セッションは作らない。
    fn refused_a_default_name_over_the_limit_and_makes_no_session(f: &Fixture) {
        let (sessions_before, tmux_before) = (f.remote.session_names(), f.remote.calls().len());
        let answer = f.tmux_panel_new(&f.long_root_window, "", TmuxLaunch::Shell);
        assert_eq!(answer, Err(TOO_LONG.to_string()));
        let calls = f.remote.calls()[tmux_before..].to_vec();
        assert!(!calls.iter().any(|c| c.contains("new-session")), "no session is made on the machine: {calls:?}");
        assert_eq!(f.remote.session_names(), sessions_before, "the machine's sessions are as before");
    }

    // -----------------------------------------------------------------------
    // ssh の root の窓: 上限ちょうどは今までどおり
    // -----------------------------------------------------------------------

    /// `raw` が `new` で作れて、答えの名前が掃除したままで、サーバーと一覧に出ること。
    fn check_accepted(f: &Fixture, what: &str, raw: &str, new: impl FnOnce(&str) -> Result<String, String>, problems: &mut Vec<String>) {
        let name = clean(raw);
        match new(raw) {
            Ok(made) if made == name => {}
            Ok(made) => problems.push(format!("{what}: made {} instead of {}", short(&made), short(&name))),
            Err(reason) => {
                problems.push(format!("{what}: refused: {reason}"));
                return;
            }
        }
        if !f.remote.session_names().contains(&name.replace('\\', "\\\\")) {
            problems.push(format!("{what}: the machine's tmux has no session of the whole name"));
        }
        if !f.listed(&f.ssh_window).contains(&name) {
            problems.push(format!("{what}: not in the panel's list"));
        }
    }

    fn accepted_by_the_tmux_panel_at_exactly_256_bytes_and_listed(f: &Fixture) {
        let mut problems = Vec::new();
        for (what, raw) in names_at_the_limit() {
            check_accepted(f, what, &raw, |name| f.tmux_panel_new(&f.ssh_window, name, TmuxLaunch::Shell), &mut problems);
        }
        assert!(problems.is_empty(), "{}", problems.join("\n"));
    }

    fn accepted_by_the_agents_panel_at_exactly_256_bytes_and_listed(f: &Fixture) {
        let mut problems = Vec::new();
        for (what, raw, kind) in [
            ("85 Japanese letters and 1 ASCII", format!("{}s", "お".repeat(85)), AgentLaunchKind::Claude),
            ("255 bytes as typed, 256 as listed", format!("t\\{}", "t".repeat(253)), AgentLaunchKind::Codex),
        ] {
            assert_eq!(listed_bytes(&clean(&raw)), NAME_MAX, "fixture");
            check_accepted(f, what, &raw, |name| f.agents_panel_new(&f.ssh_window, name, kind), &mut problems);
        }
        // The counters the refusals rely on do count: the calls above went over ssh and ran tmux.
        let made = f.remote.calls().iter().filter(|c| c.contains("new-session") && c.contains("おおお")).count();
        assert_eq!(made, 1, "the wrapper records the machine's new-session");
        let before = f.ssh_activity();
        f.listed(&f.ssh_window);
        assert!(f.ssh_activity() > before, "the sshd log records a run");
        assert!(problems.is_empty(), "{}", problems.join("\n"));
    }

    // -----------------------------------------------------------------------
    // 手元の root の窓: 長い名前でも今までどおり
    // -----------------------------------------------------------------------

    fn local_new_takes_long_names_as_before(f: &Fixture) {
        let mut wanted = Vec::new();
        for raw in ["u".repeat(257), "か".repeat(86), format!("\\{}", "v".repeat(255)), "w".repeat(1000)] {
            assert_eq!(f.tmux_panel_new(&f.local_window, &raw, TmuxLaunch::Shell), Ok(raw.clone()), "TMUX panel, {}", short(&raw));
            wanted.push(raw);
        }
        for (raw, kind) in [("x".repeat(257), AgentLaunchKind::Claude), ("き".repeat(86), AgentLaunchKind::Codex)] {
            assert_eq!(f.agents_panel_new(&f.local_window, &raw, kind), Ok(raw.clone()), "Agents panel, {}", short(&raw));
            wanted.push(raw);
        }
        let listed = f.listed(&f.local_window);
        for name in &wanted {
            assert!(listed.contains(name), "{} is in the list of this Mac", short(name));
            assert!(f.local.session_names().contains(&name.replace('\\', "\\\\")), "{} is on the private server", short(name));
        }
    }

    fn local_rename_takes_long_names_as_before(f: &Fixture) {
        let mut current = f.tmux_panel_new(&f.local_window, "rename-me", TmuxLaunch::Shell).expect("a short name");
        for to in ["y".repeat(257), "く".repeat(86), format!("\\{}", "z".repeat(255))] {
            let renamed =
                tmux_rename_session(current.clone(), to.clone(), f.local_window.clone(), f.app.state(), f.app.state());
            assert_eq!(tauri::async_runtime::block_on(renamed), Ok(to.clone()), "to {}", short(&to));
            let listed = f.listed(&f.local_window);
            assert!(listed.contains(&to), "{} is in the list of this Mac", short(&to));
            assert!(!listed.contains(&current), "{} is gone", short(&current));
            current = to;
        }
    }

    // -----------------------------------------------------------------------

    type Case = (&'static str, fn(&Fixture));

    macro_rules! cases {
        ($($name:ident),+ $(,)?) => { [$((stringify!($name), $name as fn(&Fixture))),+] };
    }

    /// 1 つずつ順に動かし、落ちたものがあれば 101 で終わる(引数は見ない: 絞り込みで何も動かずに緑になるのを避ける)。
    pub fn run() {
        let cases: [Case; 7] = cases![
            refused_by_the_tmux_panel_before_anything_runs_on_the_machine,
            refused_by_the_agents_panel_before_anything_runs_on_the_machine,
            refused_a_default_name_over_the_limit_and_makes_no_session,
            accepted_by_the_tmux_panel_at_exactly_256_bytes_and_listed,
            accepted_by_the_agents_panel_at_exactly_256_bytes_and_listed,
            local_new_takes_long_names_as_before,
            local_rename_takes_long_names_as_before,
        ];
        let (fixture, stop) = Fixture::start();
        println!("\nrunning {} tests", cases.len());
        let mut failed = Vec::new();
        for (name, case) in cases {
            let ok = catch_unwind(AssertUnwindSafe(|| case(&fixture))).is_ok();
            println!("test {name} ... {}", if ok { "ok" } else { "FAILED" });
            if !ok {
                failed.push(name);
            }
        }
        drop(fixture);
        drop(stop);
        println!("\ntest result: {}. {} passed; {} failed", if failed.is_empty() { "ok" } else { "FAILED" }, cases.len() - failed.len(), failed.len());
        if !failed.is_empty() {
            println!("failures: {failed:?}");
            std::process::exit(101);
        }
    }
}
