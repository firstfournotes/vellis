//! 要件120 の受け入れテスト — 契約1 ③ の続き(2026-12-20 周回5): ページが「どのタブから行き先を取ったか」を Rust に渡し、
//! 分からない ssh の断りを、そのタブの種類で決める(純関数とソースの走査)。フロントの側は
//! src/lib/terminal-remote-drop.route.acceptance.test.ts・src/lib/ipc.options.acceptance.test.ts・
//! src/components/TerminalView.remote-drop-route.wiring.test.ts。
//!
//! 持ち場(契約1 ③「前面のプロセスが ssh で **行き先の分かる** タブ」):
//! - 手元の窓のふつうのターミナルのタブ(tmux のタブでない)で、前面が `ssh -p 2222 dev`、かつ `dev` が登録のホスト
//!   (agents.remoteHosts)でもある → 送らず `Cannot tell which host to send to.`。登録にあるからと dev の既定のポートへ送らない
//! - 同じ窓の別のタブに `ssh -p 2222 dev` があっても、② の tmux のタブ(host=dev)と ① の ssh の root の窓のタブは今のまま送る
//!   (acceptance_req120_review2.rs の 5)
//!
//! Rust には行き先の文字(`dev`)しか届かないので、② の tmux のタブの `dev` と ③ の前面の ssh の `dev` を分けられない。
//! ページが行き先を ①②③ のどれから取ったか(remoteDropHost の決め方)を IPC のヘッダーで渡し、①② として数えてよい範囲をそれで絞る。
//!
//! ## 実装への契約(test-writer 2026-12-20 周回5。implementer はこれに従う)
//! `vellis_lib::terminal::remote_drop`:
//! ```ignore
//! /// ページが行き先を取ったタブの種類を書く IPC のヘッダーの名前(ページの DROP_ROUTE_HEADER と同じ。小文字)。
//! pub const DROP_ROUTE_HEADER: &str = "vellis-drop-route";
//! /// 契約1 の ①(ssh の root の窓のふつうのタブ)・②(host のある tmux のタブ)・③(前面の ssh)。
//! #[derive(Debug, Clone, Copy, PartialEq, Eq)]
//! pub enum DropRoute { Root, Tmux, Foreground }
//! /// ヘッダーの値から: `"root"` → Root、`"tmux"` → Tmux。ほか(`"ssh"`・無い・空・大文字・知らない語)は Foreground(厳しい側)。
//! pub fn drop_route_of(value: Option<&str>) -> DropRoute;
//! /// checked_host が ①② として数えてよい範囲(drop_host_of_root_or_registered に渡す root_uri と registered):
//! ///   Root → (root_uri, &[])   … 窓の root だけ(登録のホストは数えない)
//! ///   Tmux → (None, registered) … 登録のホストだけ(窓の root は数えない)
//! ///   Foreground → (None, &[]) … 何も数えない(分からない ssh と同じ行き先なら、root・登録に同じ名前があっても断る)
//! pub fn drop_route_scope<'a>(route: DropRoute, root_uri: Option<&'a str>, registered: &'a [String]) -> (Option<&'a str>, &'a [String]);
//! ```
//! `commands/terminal_remote_drop.rs`:
//! - `terminal_send_drop`・`terminal_send_local_drop` は、呼び出しの `tauri::ipc::Request` のヘッダー `DROP_ROUTE_HEADER` を読み、
//!   `drop_route_of(…)` で DropRoute にして checked_host に渡す(terminal_send_local_drop にも `request: Request<'_>` を足す。
//!   引数 `{ host, paths }` は今のまま)
//! - `checked_host(host, route: DropRoute, root, label, terminals)`: `drop_route_scope(route, root, &registered)` の答えを
//!   `drop_host_of_root_or_registered` に渡し、`drop_host_unclear(…) && !drop_host_of_root_or_registered(host, <scope の root>, <scope の registered>)`
//!   なら `Err(UNCLEAR_HOST_MESSAGE)`。そのあとは今のまま `drop_host_allowed(host, root, &registered, &foreground)`
//!   (送ってよい行き先の決まり=①②③ のどれかに見えていること、は変えない。ヘッダーが絞るのは「分からない ssh の断りを外してよいか」だけ)
//!
//! ## 赤の源
//! `DROP_ROUTE_HEADER`・`DropRoute`・`drop_route_of`・`drop_route_scope` が無いので、このバイナリはコンパイルで赤。
//! 今の checked_host は ①② を窓の root と登録のすべてで数える(③ のタブの `dev` も登録にあれば通す)。
//!
//! ## 判断の記録(test-writer 2026-12-20 周回5)
//! - ページは「分からない ssh」を知らない(要件107 の `terminal_ssh_status` の答えの形 `{ <id>: { host, user } }` は要件107 のテストが固定。
//!   新しい command は登録の数のテスト 19 ファイルを変える)。なので、ページは今のまま terminal_send_drop を呼び、Rust が送る前に
//!   断る(何も読まず・つながない・書かない)。ページがその 1 行を出す(acceptance_req120_review.rs の判断の記録と同じ)。
//!   依頼の「terminal_send_drop を呼ばない」は「Rust が何も送らない」で満たす形にした
//! - どのタブかの印は、本文のヘッダー(JSON)や `{ host, paths }` に足さず、IPC のヘッダーにした。本文・引数の形は
//!   既存のテスト(terminal-remote-drop.acceptance.test.ts の encodeDropRequest の形・TerminalView.remote-drop.wiring.test.ts の
//!   本文のバイトと `{ host, paths }` の一致)が固定していて、足すとそれらの期待が変わるため
//! - 印が無い・知らない値は ③ と同じ厳しい側(断りを外さない)。ページが印を偽っても、送れるのはその窓に見えている行き先
//!   (drop_host_allowed)だけで、広がらない
//! - session の番号で「落としたタブの前面の ssh」を Rust が見る案は採らない: ① の ssh の root のタブの PTY も ssh で動き、
//!   ① ② ③ の決め方(ページの remoteDropHost)と 2 つの決め方ができて食い違うため。ページが使った決め方をそのまま渡す
//! - checked_host は private で設定のファイルと本物のプロセスを読むので、振る舞いは純関数(drop_route_of・drop_route_scope と
//!   既存の drop_host_unclear・drop_host_of_root_or_registered の組み合わせ)で確かめ、checked_host の中の並びはソースの走査で固定する

use std::path::PathBuf;

use vellis_lib::terminal::remote_drop::{
    drop_host_allowed, drop_host_of_root_or_registered, drop_host_unclear, drop_route_of, drop_route_scope, DropRoute,
    DROP_ROUTE_HEADER,
};
use vellis_lib::terminal::ssh_host::SshHost;

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn registered(names: &[&str]) -> Vec<String> {
    names.iter().map(|s| s.to_string()).collect()
}

fn host(name: &str, user: Option<&str>) -> SshHost {
    SshHost { host: name.to_string(), user: user.map(str::to_string) }
}

/// checked_host の断り(契約どおりに組み合わせたもの): 分からない ssh と同じ行き先で、route の範囲の ①② に入らないなら断る。
fn refused_as_unclear(target: &str, route: DropRoute, root_uri: Option<&str>, reg: &[String], unclear: &[SshHost]) -> bool {
    let (scope_root, scope_registered) = drop_route_scope(route, root_uri, reg);
    drop_host_unclear(target, unclear) && !drop_host_of_root_or_registered(target, scope_root, scope_registered)
}

const LOCAL_ROOT: Option<&str> = Some("file:///Users/a/proj");

// ---------------------------------------------------------------------------
// 1. ヘッダーの名前と値
// ---------------------------------------------------------------------------

/// 1. DROP_ROUTE_HEADER = "vellis-drop-route"(ページと同じ・小文字)。値は "root" → Root、"tmux" → Tmux、ほかは Foreground。
#[test]
fn ac120_1_the_route_header_reads_root_and_tmux_and_anything_else_as_the_foreground_ssh() {
    assert_eq!(DROP_ROUTE_HEADER, "vellis-drop-route");
    assert_eq!(drop_route_of(Some("root")), DropRoute::Root);
    assert_eq!(drop_route_of(Some("tmux")), DropRoute::Tmux);
    for value in [Some("ssh"), None, Some(""), Some("ROOT"), Some("Tmux"), Some(" root"), Some("root "), Some("registered"), Some("root,tmux")] {
        assert_eq!(drop_route_of(value), DropRoute::Foreground, "{value:?} is the strict one (③)");
    }
}

// ---------------------------------------------------------------------------
// 2. route ごとに ①② として数えてよい範囲
// ---------------------------------------------------------------------------

/// 2. drop_route_scope: Root → (root, 登録なし)・Tmux → (root なし, 登録)・Foreground → (root なし, 登録なし)。
#[test]
fn ac120_1_the_route_scopes_what_counts_as_the_root_or_a_registered_host() {
    let root = Some("ssh://alice@devbox:2222/home/alice/proj");
    let reg = registered(&["dev", "bob@mini"]);
    assert_eq!(drop_route_scope(DropRoute::Root, root, &reg), (root, &[][..]));
    assert_eq!(drop_route_scope(DropRoute::Tmux, root, &reg), (None, &reg[..]));
    assert_eq!(drop_route_scope(DropRoute::Foreground, root, &reg), (None, &[][..]));
    assert_eq!(drop_route_scope(DropRoute::Root, None, &reg), (None, &[][..]), "no root: nothing for ①");
}

// ---------------------------------------------------------------------------
// 3. 依頼の場面: 手元の窓のふつうのタブで `ssh -p 2222 dev`、dev は登録にもある
// ---------------------------------------------------------------------------

/// 3. ③ のタブ(印=ssh か無し)の `dev` は、登録に `dev` があっても断る(dev の既定のポートへ送らない)。
///    同じ窓の tmux のタブ(印=tmux)の `dev` は、同じ分からない ssh があっても断らない(review2 の 5 のまま)。
#[test]
fn ac120_1_a_foreground_ssh_with_a_port_is_refused_although_the_name_is_registered() {
    let reg = registered(&["dev"]);
    let unclear = [host("dev", None)]; // `ssh -p 2222 dev` in a plain tab of this window
    for route in [drop_route_of(Some("ssh")), drop_route_of(None)] {
        assert!(
            refused_as_unclear("dev", route, LOCAL_ROOT, &reg, &unclear),
            "the plain tab's `ssh -p 2222 dev` ({route:?}): refused, not sent to dev's default port"
        );
    }
    assert!(!refused_as_unclear("dev", DropRoute::Tmux, LOCAL_ROOT, &reg, &unclear), "a tmux tab of the registered `dev`: sent");
    // Test setup: the target itself is one the window shows (② and ③), so only the unclear refusal stops it.
    assert!(drop_host_allowed("dev", LOCAL_ROOT, &reg, &[host("dev", None)]).is_ok(), "test setup: dev is shown (② / ③)");
}

/// 4. 登録の名前に user が付いた形でも同じ: `ssh -p 2222 bob@mini` のタブの `bob@mini` は、登録に `bob@mini` があっても断る。
#[test]
fn ac120_1_the_same_with_a_user() {
    let reg = registered(&["bob@mini"]);
    let unclear = [host("mini", Some("bob"))];
    assert!(refused_as_unclear("bob@mini", DropRoute::Foreground, LOCAL_ROOT, &reg, &unclear));
    assert!(!refused_as_unclear("bob@mini", DropRoute::Tmux, LOCAL_ROOT, &reg, &unclear));
}

/// 5. ① の印(root)で数えるのは窓の root だけ、② の印(tmux)で数えるのは登録だけ。
#[test]
fn ac120_1_each_route_counts_only_its_own_source() {
    let reg = registered(&["dev"]);
    let ssh_root = Some("ssh://dev/home/a/proj");
    let unclear = [host("dev", None)];
    assert!(!refused_as_unclear("dev", DropRoute::Root, ssh_root, &[], &unclear), "① the window's ssh root `dev`: sent");
    assert!(refused_as_unclear("dev", DropRoute::Root, LOCAL_ROOT, &reg, &unclear), "the root route does not count a registered host");
    assert!(refused_as_unclear("dev", DropRoute::Tmux, ssh_root, &[], &unclear), "the tmux route does not count the window's root");
    assert!(refused_as_unclear("dev", DropRoute::Foreground, ssh_root, &reg, &unclear), "③ counts neither");
}

/// 6. 分からない ssh と違う行き先は、どの印でも断らない(今のまま)。
#[test]
fn ac120_1_a_clear_target_is_not_refused_on_any_route() {
    let reg = registered(&["dev"]);
    let unclear = [host("dev", None)];
    for route in [DropRoute::Root, DropRoute::Tmux, DropRoute::Foreground] {
        assert!(!refused_as_unclear("mybox", route, LOCAL_ROOT, &reg, &unclear), "mybox on {route:?}");
        assert!(!refused_as_unclear("dev:2222", route, LOCAL_ROOT, &reg, &unclear), "the port written: not the unclear one ({route:?})");
        assert!(!refused_as_unclear("dev", route, LOCAL_ROOT, &reg, &[]), "no unclear ssh in the window ({route:?})");
    }
}

// ---------------------------------------------------------------------------
// 7. command の配線(ソースの走査)
// ---------------------------------------------------------------------------

fn strip_line_comments(src: &str) -> String {
    src.lines()
        .map(|line| {
            let bytes = line.as_bytes();
            let mut i = 0;
            while i + 1 < bytes.len() {
                if bytes[i] == b'/' && bytes[i + 1] == b'/' && (i == 0 || bytes[i - 1] != b':') {
                    return &line[..i];
                }
                i += 1;
            }
            line
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// `fn <name>(` から次の一番外の `fn` / `async fn` / `#[` の行まで。
fn fn_text<'a>(code: &'a str, name: &str) -> &'a str {
    let start = code.find(&format!("fn {name}(")).unwrap_or_else(|| panic!("fn {name} is in the file"));
    let rest = &code[start..];
    let end = ["\nfn ", "\nasync fn ", "\npub fn ", "\npub async fn ", "\n#["]
        .iter()
        .filter_map(|m| rest[1..].find(m).map(|i| i + 1))
        .min()
        .unwrap_or(rest.len());
    &rest[..end]
}

/// The parameters of `fn <name>(…)` (up to the body's `{`).
fn fn_params<'a>(code: &'a str, name: &str) -> &'a str {
    let text = fn_text(code, name);
    &text[..text.find('{').unwrap_or(text.len())]
}

fn command_code() -> String {
    strip_line_comments(&std::fs::read_to_string(manifest_dir().join("src/commands/terminal_remote_drop.rs")).unwrap())
}

/// 7. 2 つの command は呼び出しのヘッダー DROP_ROUTE_HEADER を読み、drop_route_of で checked_host に渡す。
#[test]
fn ac120_1_both_commands_read_the_route_header() {
    let code = command_code();
    for name in ["terminal_send_drop", "terminal_send_local_drop"] {
        let params = fn_params(&code, name);
        assert!(params.contains("Request<"), "{name} takes the call's tauri::ipc::Request (its headers):\n{params}");
        let body = fn_text(&code, name);
        for needle in ["DROP_ROUTE_HEADER", "drop_route_of(", ".headers()", "checked_host_blocking("] {
            assert!(body.contains(needle), "{name} uses {needle}:\n{body}");
        }
        let route = body.find("drop_route_of(").unwrap();
        let checked = body.find("checked_host_blocking(").unwrap();
        assert!(route < checked, "{name} reads the route before checking the host:\n{body}");
    }
    let local = fn_params(&code, "terminal_send_local_drop");
    for arg in ["host: String", "paths: Vec<String>"] {
        assert!(local.contains(arg), "terminal_send_local_drop keeps its argument {arg}:\n{local}");
    }
}

/// 8. checked_host は route を受け、drop_route_scope の範囲だけを ①② として数える(UNCLEAR_HOST_MESSAGE の前)。
#[test]
fn ac120_1_checked_host_counts_the_root_or_registered_only_within_the_route() {
    let code = command_code();
    let params = fn_params(&code, "checked_host");
    assert!(params.contains("DropRoute"), "checked_host takes the route:\n{params}");
    let blocking = fn_params(&code, "checked_host_blocking");
    assert!(blocking.contains("DropRoute"), "checked_host_blocking passes the route on:\n{blocking}");
    let body = fn_text(&code, "checked_host");
    for needle in ["drop_route_scope(", "drop_host_of_root_or_registered(", "drop_host_unclear(", "UNCLEAR_HOST_MESSAGE", "drop_host_allowed("] {
        assert!(body.contains(needle), "checked_host uses {needle}:\n{body}");
    }
    let scope = body.find("drop_route_scope(").unwrap();
    let of_root = body.find("drop_host_of_root_or_registered(").unwrap();
    let refused = body.find("UNCLEAR_HOST_MESSAGE").unwrap();
    assert!(scope < of_root && of_root < refused, "drop_route_scope → drop_host_of_root_or_registered → UNCLEAR_HOST_MESSAGE:\n{body}");
    assert_eq!(
        body.matches("drop_host_of_root_or_registered(").count(),
        1,
        "①② are looked at once, with the route's scope (not also with the window's whole root and registered list):\n{body}"
    );
}
