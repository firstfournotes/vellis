//! 要件134 レビューの指摘1(契約1・7・8 / AC-134-1・7・8): 見張るマシンは、窓の tmux の**タブ**で決める(付いているターミナルではない)。
//!
//! tmux のタブは初めて表になったときに attach する。付いているターミナルから決めると、再起動・reload の後に一度も表にしていないタブの
//! マシンが読まれず、付いていたターミナルが終わってもタブが残ったとき(ssh が切れたなど)に読み取りが止まって紫のまま直らない。
//!
//! ## 作り(test-writer の推奨)
//! 新しい Tauri command は足さない(総数を固定するテストがある)。`tab_state` などと同じく、画面がイベントで Rust に知らせる
//! (`core:default` の `core:event:allow-emit` で通る)。画面の側= src/lib/layout/tmux-tab-machines.req134.acceptance.test.ts。
//!
//! ```text
//! // background_tabs.rs
//! pub const TMUX_TAB_MACHINES_EVENT: &str = "tmux_tab_machines";
//! pub struct TmuxTabMachines { pub label: String, pub local: bool, pub hosts: Vec<String> }   // Deserialize・Debug・PartialEq
//! pub fn read_tab_machines(payload: &str) -> Option<TmuxTabMachines>;   // 壊れている・文書の窓でない → None
//! pub fn listen_tab_machines<R: Runtime>(app: &AppHandle<R>);           // app.listen → TmuxState::set_tab_machines
//! // tmux/mod.rs
//! impl TmuxState { pub fn set_tab_machines(&self, owner: &str, local: bool, hosts: Vec<String>); }   // その窓の分を置き換える
//! // tab_machines_of(owner) -> (bool, Vec<String>) は知らされた分だけを答える(host は名前順・重なりなし)。forget_owner で忘れる
//! ```
//! 配線と、ssh の前の host の確認(`check_remote_host`)= acceptance_req134_wiring.rs。
//!
//! レビュー 2 回目の指摘A: `TmuxState::has_terminal_on(&self, owner: &str, host: &str) -> bool` = その窓に、その host のセッションへ
//! 付いているターミナルがある(attach の時点で `check_remote_host` を通っている)。窓の root を替えた後も、あるあいだは読んでよい。
//!
//! ## 実装の前に赤になる理由
//! 上の名前が無い(このファイルはコンパイルできない)。

use serde_json::{json, Value};
use tauri::{Emitter, Manager};
use vellis_lib::background_tabs::{
    listen_tab_machines, read_tab_machines, tabs_reads, TabsRead, TabsWindow, TmuxTabMachines, TMUX_TAB_MACHINES_EVENT,
};
use vellis_lib::tmux::TmuxState;

fn names(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| s.to_string()).collect()
}

fn told(label: &str, local: bool, hosts: &[&str]) -> Value {
    json!({ "label": label, "local": local, "hosts": hosts })
}

/// 知らせを聞いているアプリ(窓は無い)。
fn listening_app() -> tauri::App<tauri::test::MockRuntime> {
    let app = tauri::test::mock_app();
    app.manage(TmuxState::default());
    listen_tab_machines(app.handle());
    app
}

fn machines(app: &tauri::App<tauri::test::MockRuntime>, label: &str) -> (bool, Vec<String>) {
    app.state::<TmuxState>().tab_machines_of(label)
}

// ===========================================================================
// 窓のタブのマシン(TmuxState)
// ===========================================================================

#[test]
fn ac134_1_a_tab_that_was_never_attached_has_its_machine_read() {
    let tmux = TmuxState::default();
    tmux.set_tab_machines("main", true, names(&["mini"]));
    let (local_tabs, remote_hosts) = tmux.tab_machines_of("main");
    assert_eq!((local_tabs, remote_hosts.clone()), (true, names(&["mini"])), "no terminal is attached");
    let window =
        TabsWindow { label: "main".into(), focused: true, panel_shown: false, root_host: None, local_tabs, remote_hosts };
    let read = |host: Option<&str>| TabsRead { host: host.map(str::to_string), windows: names(&["main"]), by_panel: false };
    assert_eq!(tabs_reads(&[window]), vec![read(None), read(Some("mini"))]);
}

#[test]
fn ac134_7_a_tab_left_after_its_terminal_ended_keeps_its_machine() {
    let tmux = TmuxState::default();
    tmux.set_tab_machines("main", true, names(&["mini"]));
    tmux.register("main", 1, "$1");
    tmux.register_remote("main", 2, "mini", "$4", "dev");
    // 終わった(ssh が切れた)ターミナルを忘れても、閉じたタブを掃除しても、タブがあるあいだは変わらない。
    tmux.forget_terminal("main", 1);
    tmux.forget_terminal("main", 2);
    tmux.retain_terminals(|_, _| false);
    assert_eq!(tmux.tab_machines_of("main"), (true, names(&["mini"])));
}

#[test]
fn ac134_7_a_terminal_that_outlives_its_tab_asks_for_no_read() {
    let tmux = TmuxState::default();
    tmux.register("main", 1, "$1");
    tmux.register_remote("main", 2, "mini", "$4", "dev");
    tmux.set_tab_machines("main", false, vec![]);
    assert_eq!(tmux.tab_machines_of("main"), (false, vec![]), "契約8: no tmux tab, no read");
}

#[test]
fn ac134_7_each_window_has_its_own_machines_and_the_last_report_replaces_them() {
    let tmux = TmuxState::default();
    assert_eq!(tmux.tab_machines_of("main"), (false, vec![]), "nothing before the first report");
    tmux.set_tab_machines("main", true, names(&["studio", "mini", "studio"]));
    tmux.set_tab_machines("vellis-2", false, names(&["mini"]));
    assert_eq!(tmux.tab_machines_of("main"), (true, names(&["mini", "studio"])), "by name, each once");
    tmux.set_tab_machines("main", false, names(&["studio"]));
    assert_eq!(tmux.tab_machines_of("main"), (false, names(&["studio"])));
    assert_eq!(tmux.tab_machines_of("vellis-2"), (false, names(&["mini"])));
}

/// 窓を閉じた・reload した(lib.rs はどちらでも `TmuxState::forget_owner` を呼ぶ)。
#[test]
fn ac134_7_a_closed_or_reloaded_window_leaves_no_machine_behind() {
    let tmux = TmuxState::default();
    tmux.set_tab_machines("main", true, names(&["mini"]));
    tmux.set_tab_machines("vellis-2", true, names(&["mini"]));
    tmux.forget_owner("main");
    assert_eq!(tmux.tab_machines_of("main"), (false, vec![]));
    assert_eq!(tmux.tab_machines_of("vellis-2"), (true, names(&["mini"])), "the other window keeps its own");
}

/// レビュー 2 回目の指摘A。登録していないマシンの root で付けたタブは、root を替えた後もターミナルが付いているあいだ読む。
#[test]
fn ac134_7_a_window_with_a_terminal_attached_to_a_machine_may_read_it() {
    let tmux = TmuxState::default();
    tmux.register_remote("main", 1, "me@mini", "$4", "dev");
    tmux.register_remote("main", 2, "me@mini", "$5", "side");
    assert!(tmux.has_terminal_on("main", "me@mini"));
    for other in ["mini", "me@mini:22", "ME@mini", "studio", ""] {
        assert!(!tmux.has_terminal_on("main", other), "the host as it was opened: {other:?}");
    }
    assert!(!tmux.has_terminal_on("vellis-2", "me@mini"), "another window's terminal does not count");
    tmux.forget_terminal("main", 1);
    assert!(tmux.has_terminal_on("main", "me@mini"), "one is left");
    tmux.forget_terminal("main", 2);
    assert!(!tmux.has_terminal_on("main", "me@mini"), "the last one ended");
    tmux.register_remote("main", 3, "me@mini", "$4", "dev");
    tmux.forget_owner("main");
    assert!(!tmux.has_terminal_on("main", "me@mini"), "closed or reloaded");
}

#[test]
fn ac134_8_what_the_page_tells_is_not_a_terminal() {
    let tmux = TmuxState::default();
    tmux.set_tab_machines("main", true, names(&["mini"]));
    tmux.register("main", 1, "$4");
    assert!(!tmux.has_terminal_on("main", "mini"), "a tab that never attached, and a terminal of this Mac");
}

// ===========================================================================
// 画面からの知らせ
// ===========================================================================

#[test]
fn ac134_8_the_report_of_a_document_window_is_read() {
    assert_eq!(TMUX_TAB_MACHINES_EVENT, "tmux_tab_machines");
    for label in ["main", "vellis-1", "vellis-42"] {
        let expected = TmuxTabMachines { label: label.to_string(), local: true, hosts: names(&["me@mini:2222", "studio"]) };
        assert_eq!(read_tab_machines(&told(label, true, &["me@mini:2222", "studio"]).to_string()), Some(expected));
    }
    let none = TmuxTabMachines { label: "main".into(), local: false, hosts: vec![] };
    assert_eq!(read_tab_machines(&told("main", false, &[]).to_string()), Some(none), "a window without tmux tabs says so");
}

#[test]
fn ac134_8_a_window_that_is_not_a_document_window_is_ignored() {
    for label in ["agents", "print-1", "web-1", "vellis-", "vellis-x", "Main", ""] {
        assert_eq!(read_tab_machines(&told(label, true, &["mini"]).to_string()), None, "{label:?}");
    }
}

fn broken() -> Vec<Value> {
    vec![
        Value::Null,
        json!("main"),
        json!([]),
        json!({}),
        json!({ "local": true, "hosts": [] }),
        json!({ "label": "main", "hosts": [] }),
        json!({ "label": "main", "local": true }),
        json!({ "label": 1, "local": true, "hosts": [] }),
        json!({ "label": "main", "local": "yes", "hosts": [] }),
        json!({ "label": "main", "local": true, "hosts": "mini" }),
        json!({ "label": "main", "local": true, "hosts": ["mini", 3] }),
        json!({ "label": "main", "local": true, "hosts": [null] }),
    ]
}

#[test]
fn ac134_8_a_broken_report_is_ignored() {
    for text in ["", "{", "main"] {
        assert_eq!(read_tab_machines(text), None, "{text:?}");
    }
    for payload in broken() {
        assert_eq!(read_tab_machines(&payload.to_string()), None, "{payload}");
    }
}

#[test]
fn ac134_7_the_app_follows_the_reports_of_its_windows() {
    let app = listening_app();
    app.emit(TMUX_TAB_MACHINES_EVENT, told("main", true, &["mini"])).unwrap();
    app.emit(TMUX_TAB_MACHINES_EVENT, told("vellis-2", false, &["studio"])).unwrap();
    assert_eq!(machines(&app, "main"), (true, names(&["mini"])));
    assert_eq!(machines(&app, "vellis-2"), (false, names(&["studio"])));
    app.emit(TMUX_TAB_MACHINES_EVENT, told("main", false, &[])).unwrap();
    assert_eq!(machines(&app, "main"), (false, vec![]), "the last tmux tab was closed");
    assert_eq!(machines(&app, "vellis-2"), (false, names(&["studio"])));
}

#[test]
fn ac134_8_a_report_that_is_ignored_changes_nothing() {
    let app = listening_app();
    app.emit(TMUX_TAB_MACHINES_EVENT, told("main", true, &["mini"])).unwrap();
    for payload in broken() {
        app.emit(TMUX_TAB_MACHINES_EVENT, payload).unwrap();
    }
    app.emit(TMUX_TAB_MACHINES_EVENT, told("agents", true, &["studio"])).unwrap();
    assert_eq!(machines(&app, "main"), (true, names(&["mini"])));
    assert_eq!(machines(&app, "agents"), (false, vec![]));
}
