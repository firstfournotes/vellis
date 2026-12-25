//! 要件111(Sessions のパネル)ステージ2 の受け入れテスト — Rust の側
//! (docs/requirements/req-111.md 契約19・AC-111-15「ssh の root の窓にも契約1〜16 を当てる。セッションは接続先の tmux〔要件108 の
//! 道〕。Open in Terminal と New Session… ▸ Terminal も接続先の tmux。接続先に tmux が無ければ何も作らずに知らせる。Show All は効かない
//! まま。リモートで動かすのは決まった形のコマンドだけ」・判断の記録 ステージ1 の 21 の申し送り (i))。
//!
//! - 契約19 の Open in Terminal: ツリーのフォルダ(`ssh://<ホスト>/<パス>`)を作業のフォルダにしたセッションを接続先の tmux に作る。
//!   今は `tmux_new_session` が ssh の root で `folder` を受けると "A session in a folder of an SSH machine is not available yet." で断る。
//!   Web から来る `folder` の文字はそのままシェルに渡さない: Rust が root の配下か(同じホスト・`..` なし・`~` は接続先のホーム)を確かめ、
//!   制御文字は断り、`'`・`;`・`$()`・空白などは `remote_new_session_command` が単引用符で包む(要件108 契約16・要件111 契約17)
//! - 申し送り (i): 既定の名前の作成が、一覧を読んだあとにほかの窓が同じ名前を作ったために落ちたら、手元(`retry_default_name_on_duplicate`
//!   =ステージ1 の Q2)と同じ決まりで次の既定の名前でやり直す。リモートの tmux は同名で断っても ID を出さないだけ(`Done { session: None }`)
//!   なので、そのときは一覧を読み直して名前が今あれば `duplicate session` として扱う
//! - 契約19 の Show All: ssh の root の窓では効かない(見張り。今も効かない)
//!
//! ## implementer への契約(test-writer 2026-12-20)
//! ```rust
//! // src-tauri/src/sessions.rs
//! /// 要件111 契約8・19: ssh の root の窓で作るセッションの作業のフォルダ(接続先のパス。`~` は `home` で絶対のパスにする)。
//! /// `folder` が無ければ root(`ssh_root_target` → `remote_root_path`)。あれば、root と同じホスト(書いたままの文字。ユーザー・
//! /// ポートの有無も同じ)の `ssh://` の URI で、パスがパーセントを解いて root か root の配下(部品ごと。`..` は断る・末尾の `/` と
//! /// パーセントの書き方は違いにしない= `validate_terminal_cwd` と同じ)のときだけそのパス。パスに制御文字(`char::is_control`。
//! /// パーセントを解いた後も)があれば断る。`~` から書いた root で `home` が分からなければ断る。ほか(別のホスト・root の外・
//! /// `file://`・URI でない・空)は Err。
//! pub fn new_remote_session_cwd(root_uri: &str, folder: Option<&str>, home: Option<&str>) -> Result<String, String>;
//!
//! /// 要件111 申し送り (i): `retry_default_name_on_duplicate` の async 版(決まりは同じ: `requested` が空か空白だけで、失敗が
//! /// `duplicate session` のときだけ、一覧の読み直しから 1〜2 回やり直す。名前を指定した・ほかの失敗・成功は 1 回の答え)。
//! pub async fn retry_default_name_on_duplicate_async<T, F, Fut>(requested: &str, attempt: F) -> Result<T, String>
//! where F: FnMut() -> Fut, Fut: std::future::Future<Output = Result<T, String>>;
//!
//! /// 要件111 申し送り (i): リモートの tmux が `name` のセッションを作らなかった(ID が出なかった)ときの失敗の 1 行。作った後に読み直した
//! /// 一覧 `listed` に `name` があれば(ほかの窓が先に作った)`duplicate session: <name>`(やり直しの合図)、無ければ今の
//! /// "Could not make the session <name> on <host>."。
//! pub fn remote_no_session_failure(name: &str, host: &str, listed: &[&str]) -> String;
//! ```
//! - `commands/tmux.rs` `tmux_new_session`: ssh の root の分岐は `folder` を断らず `new_remote_session(…, folder…)` に渡す
//!   (文 "…not available yet." を消す)。`new_remote_session` は `new_remote_session_cwd(` で作業のフォルダを決め(名前を決める
//!   `new_session_name(` より前。既定の名前はそのフォルダの名前=手元の `last_folder_name(&cwd)` と同じ)、
//!   `retry_default_name_on_duplicate_async(` の 1 回の試みの中で `read_remote_with_tmux(`(一覧の読み直し)・`new_session_name(`・
//!   `run_remote_tmux(` を呼び、ID が出なければ `remote_no_session_failure(` で失敗の 1 行を作る(一覧を読み直して渡す)。
//!   `new_session_name(` は本文で 1 回(acceptance_req111.rs ac111_7)。`agent_panel_new_session`(呼び元が無い。消すのは見送り)も
//!   `new_remote_session` の新しい形で呼ぶ(`folder` は None)
//!
//! ## 赤の源
//! `vellis_lib::sessions::{new_remote_session_cwd, retry_default_name_on_duplicate_async, remote_no_session_failure}` が無い
//! (このファイルはコンパイルできない)。実装の後も、`tmux_new_session` が ssh の root で `folder` を断る・`new_remote_session` が
//! やり直さないなら `s2_scan_*` が赤。
//! 最初から緑の見張り(コンパイルが通れば): `s2_show_all_*` の 2 本(Show All は ssh の root の窓で今も効かない)・
//! `s2_retry_async_a_first_success_is_returned_after_one_attempt`・`s2_retry_async_a_given_name_that_is_taken_is_not_retried`・
//! `s2_retry_async_another_failure_is_not_retried`
//!
//! ## 判断の記録(test-writer 2026-12-20)
//! - 「クォートが要る文字/制御文字は断る」の読み: `'`・`;`・`$()`・空白・日本語は断らずに単引用符で包む(要件108 の作るコマンドは
//!   これらを 1 語として tmux に渡せる= acceptance_req108.rs ac108_3 の sh の試し)。改行・タブ・NUL・ESC などの制御文字はフォルダの
//!   名前として断る(ログインシェルの画面・tmux の `-c` の受け方が読めなくなるため)
//! - 同じマシンかは書いたままの文字(`validate_terminal_cwd` と同じ。`alice@nas:2222` と `nas` は別)
//! - リモートの同名の判定は、ID が出なかったときに一覧を読み直して名前があるかで決める(リモートの作るコマンドは tmux の stderr を
//!   返さない。ほかの理由で作れなかったときにやり直さないため)
//! - async 版は別の名前の関数にした(手元の blocking の中の `retry_default_name_on_duplicate` は変えない= acceptance_req111d.rs)

use std::cell::RefCell;
use std::future::Future;
use std::path::PathBuf;
use std::rc::Rc;

use vellis_lib::sessions::{
    new_remote_session_cwd, new_session_name, remote_no_session_failure, retry_default_name_on_duplicate_async,
};
use vellis_lib::tmux::remote::remote_new_session_command;
use vellis_lib::tmux::TmuxLaunch;

const TMUX_FILE: &str = "src/commands/tmux.rs";
const AGENT_PANEL_FILE: &str = "src/commands/agent_panel.rs";

const HOST: &str = "alice@nas:2222";

fn root() -> String {
    format!("ssh://{HOST}/srv/notes")
}

fn under(rest: &str) -> String {
    format!("ssh://{HOST}/srv/notes{rest}")
}

// ---------------------------------------------------------------------------
// ソースを読む道具(acceptance_req111d.rs と同じ形)
// ---------------------------------------------------------------------------

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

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

/// 無いファイルは空文字(=その上のアサートが赤になる)。
fn code_of(rel: &str) -> String {
    strip_line_comments(&std::fs::read_to_string(manifest_dir().join(rel)).unwrap_or_default())
}

fn matching_close(code: &str, open: usize) -> usize {
    let mut depth = 0usize;
    for (i, c) in code[open..].char_indices() {
        match c {
            '(' | '[' | '{' => depth += 1,
            ')' | ']' | '}' => {
                depth -= 1;
                if depth == 0 {
                    return open + i;
                }
            }
            _ => {}
        }
    }
    panic!("unbalanced bracket starting at byte {open}");
}

fn fn_params_opt(code: &str, name: &str) -> Option<String> {
    let paren = format!("fn {name}(");
    let generic = format!("fn {name}<");
    let start = code.find(&paren).or_else(|| code.find(&generic))?;
    let params_open = code[start..].find('(')? + start;
    let params_close = matching_close(code, params_open);
    Some(code[params_open + 1..params_close].to_string())
}

fn fn_body_opt(code: &str, name: &str) -> Option<String> {
    let paren = format!("fn {name}(");
    let generic = format!("fn {name}<");
    let start = code.find(&paren).or_else(|| code.find(&generic))?;
    let params_open = code[start..].find('(')? + start;
    let params_close = matching_close(code, params_open);
    let open = code[params_close..].find('{')? + params_close;
    let close = matching_close(code, open);
    Some(code[open + 1..close].to_string())
}

fn fn_body(code: &str, name: &str) -> String {
    fn_body_opt(code, name).unwrap_or_else(|| panic!("source must define `fn {name}`"))
}

/// `name(` の呼び出し(`foo_name(` のような長い名前の一部は数えない)。
fn call_positions(body: &str, name: &str) -> Vec<usize> {
    let needle = format!("{name}(");
    body.match_indices(&needle)
        .filter(|(at, _)| {
            let before = body[..*at].chars().next_back();
            !before.is_some_and(|c| c.is_alphanumeric() || c == '_')
        })
        .map(|(at, _)| at)
        .collect()
}

fn calls(body: &str, name: &str) -> usize {
    call_positions(body, name).len()
}

/// `body` の中の最初の `name(` の引数(かっこの中身)。
fn call_args(body: &str, name: &str) -> Option<String> {
    let at = *call_positions(body, name).first()?;
    let open = at + name.len();
    let close = matching_close(body, open);
    Some(body[open + 1..close].to_string())
}

fn squash(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace()).collect()
}

/// 小さな future を回す(tokio の current_thread)。
fn run<F: Future>(f: F) -> F::Output {
    tokio::runtime::Builder::new_current_thread().enable_all().build().expect("a runtime").block_on(f)
}

// ===========================================================================
// 契約19・AC-111-15(Open in Terminal): ssh の root の作業のフォルダは Rust が確かめる
// ===========================================================================

#[test]
fn s2_cwd_without_a_folder_is_the_root_on_its_machine() {
    assert_eq!(new_remote_session_cwd(&root(), None, Some("/home/alice")).as_deref(), Ok("/srv/notes"));
    assert_eq!(new_remote_session_cwd(&root(), None, None).as_deref(), Ok("/srv/notes"), "an absolute root needs no home");
}

#[test]
fn s2_cwd_of_a_folder_under_the_root_is_that_path_on_its_machine() {
    let cases: [(String, &str); 6] = [
        (under("/src"), "/srv/notes/src"),
        (under("/src/"), "/srv/notes/src"),
        (under("/docs/2026/12"), "/srv/notes/docs/2026/12"),
        (under("/my%20notes"), "/srv/notes/my notes"),
        (under("/%E3%83%A1%E3%83%A2"), "/srv/notes/メモ"),
        (root(), "/srv/notes"),
    ];
    for (folder, want) in cases {
        let got = new_remote_session_cwd(&root(), Some(&folder), Some("/home/alice"));
        assert_eq!(got.as_deref().map(|p| p.trim_end_matches('/')), Ok(want), "{folder}");
    }
    let slash = format!("{}/", root());
    assert_eq!(
        new_remote_session_cwd(&root(), Some(&slash), None).as_deref().map(|p| p.trim_end_matches('/')),
        Ok("/srv/notes"),
        "the root with a trailing slash is the root"
    );
}

#[test]
fn s2_cwd_of_a_root_from_home_is_made_absolute_with_the_machines_home() {
    let root = format!("ssh://{HOST}/~/notes");
    let home = Some("/home/alice");
    assert_eq!(new_remote_session_cwd(&root, None, home).as_deref(), Ok("/home/alice/notes"));
    let src = format!("ssh://{HOST}/~/notes/src");
    assert_eq!(new_remote_session_cwd(&root, Some(&src), home).as_deref(), Ok("/home/alice/notes/src"));
    assert!(new_remote_session_cwd(&root, None, None).is_err(), "`~` with no home known is refused");
    assert!(new_remote_session_cwd(&root, Some(&src), None).is_err(), "`~` with no home known is refused");
    let other = format!("ssh://{HOST}/~/notes-other");
    assert!(new_remote_session_cwd(&root, Some(&other), home).is_err(), "{other} is not under {root}");
}

#[test]
fn s2_cwd_outside_the_root_or_on_another_machine_is_refused() {
    let refused: Vec<String> = vec![
        // root の外
        under("-other"),
        under("-other/src"),
        format!("ssh://{HOST}/srv"),
        format!("ssh://{HOST}/"),
        format!("ssh://{HOST}/etc"),
        // `..`
        under("/../secret"),
        under("/src/../../secret"),
        under("/%2E%2E/secret"),
        under("/src/.."),
        // 別のマシン(書いたままの文字で比べる)
        "ssh://nas/srv/notes/src".to_string(),
        "ssh://alice@nas/srv/notes/src".to_string(),
        "ssh://alice@nas:22/srv/notes/src".to_string(),
        "ssh://bob@nas:2222/srv/notes/src".to_string(),
        "ssh://mini.local/srv/notes/src".to_string(),
        // ssh の URI でない
        "file:///srv/notes/src".to_string(),
        "/srv/notes/src".to_string(),
        "src".to_string(),
        String::new(),
        format!("ssh://{HOST}"),
    ];
    for folder in refused {
        assert!(
            new_remote_session_cwd(&root(), Some(&folder), Some("/home/alice")).is_err(),
            "{folder:?} is not the root of this window or under it"
        );
    }
}

#[test]
fn s2_cwd_with_a_control_character_is_refused() {
    for rest in ["/a%0Ab", "/a%0Db", "/a%09b", "/a%00b", "/a%1B%5B31mb", "/a%7Fb", "/a\nb", "/a\tb"] {
        let folder = under(rest);
        assert!(
            new_remote_session_cwd(&root(), Some(&folder), Some("/home/alice")).is_err(),
            "{folder:?} has a control character: refused"
        );
    }
}

/// 契約17・要件108 契約16: Web から来た文字はそのままシェルに渡らない。`'`・`;`・`$()`・空白は断らず、作るコマンドの中では
/// 単引用符で包まれて 1 語になる(sh で 1 語になることは acceptance_req108.rs ac108_3 が試している)。
#[test]
fn s2_cwd_with_characters_the_shell_reads_is_kept_and_quoted_in_the_command() {
    let cases: [(&str, &str); 5] = [
        ("/it%27s", "/srv/notes/it's"),
        ("/a;touch%20pwned", "/srv/notes/a;touch pwned"),
        ("/$(touch%20pwned)", "/srv/notes/$(touch pwned)"),
        ("/%60touch%20pwned%60", "/srv/notes/`touch pwned`"),
        ("/x%22y", "/srv/notes/x\"y"),
    ];
    for (rest, want) in cases {
        let folder = under(rest);
        let cwd = new_remote_session_cwd(&root(), Some(&folder), None)
            .unwrap_or_else(|e| panic!("{folder:?} is under the root and has no control character: {e}"));
        assert_eq!(cwd, want, "{folder:?}");
        let cmd = remote_new_session_command("work", &cwd, TmuxLaunch::Shell).expect("a name and a path");
        let quoted = format!("'{}'", want.replace('\'', r"'\''"));
        assert!(cmd.contains(&quoted), "the path goes into the fixed command single-quoted ({quoted}): {cmd}");
    }
}

// ===========================================================================
// 申し送り (i): 既定の名前の競合のやり直し(リモート)
// ===========================================================================

const FOLDER: &str = "notes";

/// 偽の接続先の tmux(名前の一覧だけ)。同名で断っても ID を出さないだけ(`Done { session: None }`)の振る舞いを写す。
struct FakeRemote {
    names: Vec<String>,
    attempts: usize,
    tried: Vec<String>,
    /// 一覧を読んだ直後に、ほかの窓が同じ名前で先に作る回数。
    races_left: usize,
}

fn fake(names: &[&str], races: usize) -> Rc<RefCell<FakeRemote>> {
    Rc::new(RefCell::new(FakeRemote {
        names: names.iter().map(|s| s.to_string()).collect(),
        attempts: 0,
        tried: Vec::new(),
        races_left: races,
    }))
}

/// `new_remote_session` の 1 回の試み(一覧を読む → 名前 → 取られていないか → 作る → ID が無ければ読み直して失敗の 1 行)の写し。
async fn remote_attempt(remote: Rc<RefCell<FakeRemote>>, requested: String) -> Result<String, String> {
    let made = {
        let mut r = remote.borrow_mut();
        r.attempts += 1;
        let listed = r.names.clone();
        let names: Vec<&str> = listed.iter().map(String::as_str).collect();
        let clean = new_session_name(&requested, FOLDER, &names)?;
        if names.contains(&clean.as_str()) {
            return Err(format!("A session named {clean} already exists."));
        }
        if r.races_left > 0 {
            r.races_left -= 1;
            r.names.push(clean.clone());
        }
        r.tried.push(clean.clone());
        if r.names.contains(&clean) {
            Err(clean)
        } else {
            r.names.push(clean.clone());
            Ok(clean)
        }
    };
    tokio::task::yield_now().await;
    match made {
        Ok(name) => Ok(name),
        Err(name) => {
            let r = remote.borrow();
            let listed: Vec<&str> = r.names.iter().map(String::as_str).collect();
            Err(remote_no_session_failure(&name, HOST, &listed))
        }
    }
}

fn make_on(remote: &Rc<RefCell<FakeRemote>>, requested: &str) -> Result<String, String> {
    let requested_owned = requested.to_string();
    run(retry_default_name_on_duplicate_async(requested, || remote_attempt(remote.clone(), requested_owned.clone())))
}

#[test]
fn s2_no_session_failure_is_a_duplicate_only_when_the_name_is_now_listed() {
    let taken = remote_no_session_failure("notes", HOST, &["work", "notes"]);
    assert!(taken.contains("duplicate session"), "another window made it meanwhile: the retry's sign: {taken}");
    assert!(taken.contains("notes"), "{taken}");
    assert_eq!(
        remote_no_session_failure("notes", HOST, &["work", "notes-2"]),
        format!("Could not make the session notes on {HOST}."),
        "not made for another reason: the line as before (no retry)"
    );
    assert!(!remote_no_session_failure("notes", HOST, &[]).contains("duplicate session"));
}

#[test]
fn s2_retry_async_an_empty_name_that_lost_the_race_is_made_again_with_the_next_default_name() {
    let remote = fake(&[], 1);
    assert_eq!(make_on(&remote, ""), Ok("notes-2".to_string()));
    assert_eq!(remote.borrow().tried, ["notes", "notes-2"]);
    let remote = fake(&["notes"], 1);
    assert_eq!(make_on(&remote, "   "), Ok("notes-3".to_string()), "white space only is an empty name too");
}

#[test]
fn s2_retry_async_two_lost_races_in_a_row_end_with_a_session() {
    let remote = fake(&[], 2);
    assert_eq!(make_on(&remote, ""), Ok("notes-3".to_string()));
    assert_eq!(remote.borrow().attempts, 3);
}

#[test]
fn s2_retry_async_is_bounded_and_returns_the_last_failure() {
    let remote = fake(&[], 100);
    let got = make_on(&remote, "");
    assert!(got.as_ref().is_err_and(|e| e.contains("duplicate session")), "{got:?}");
    let attempts = remote.borrow().attempts;
    assert!((2..=3).contains(&attempts), "1 or 2 retries (2 or 3 attempts), got {attempts}");
}

#[test]
fn s2_retry_async_a_given_name_that_is_taken_is_not_retried() {
    let remote = fake(&[], 1);
    assert!(make_on(&remote, "work").is_err());
    assert_eq!(remote.borrow().attempts, 1, "a given name is not changed");
}

#[test]
fn s2_retry_async_another_failure_is_not_retried() {
    let attempts = Rc::new(RefCell::new(0usize));
    let counted = attempts.clone();
    let got: Result<String, String> = run(retry_default_name_on_duplicate_async("", move || {
        let counted = counted.clone();
        async move {
            *counted.borrow_mut() += 1;
            Err(format!("Could not make the session notes on {HOST}."))
        }
    }));
    assert!(got.is_err());
    assert_eq!(*attempts.borrow(), 1);
}

#[test]
fn s2_retry_async_a_first_success_is_returned_after_one_attempt() {
    let remote = fake(&["work"], 0);
    assert_eq!(make_on(&remote, ""), Ok("notes".to_string()));
    assert_eq!(remote.borrow().attempts, 1);
}

// ===========================================================================
// ソース: tmux_new_session / new_remote_session がこれらで作る
// ===========================================================================

#[test]
fn s2_scan_tmux_new_session_passes_the_folder_of_an_ssh_root_to_its_machine() {
    let code = code_of(TMUX_FILE);
    let body = fn_body(&code, "tmux_new_session");
    assert!(!body.contains("not available yet"), "an ssh root's folder is no longer refused (契約19): {body}");
    let args = call_args(&body, "new_remote_session").unwrap_or_else(|| panic!("the ssh root's arm makes the session on its machine: {body}"));
    assert!(args.contains("folder"), "the tree's folder goes to the machine's session (Open in Terminal): new_remote_session({args})");
    let params = squash(&fn_params_opt(&code, "new_remote_session").expect("tmux.rs defines new_remote_session"));
    assert!(params.contains("folder:Option<"), "new_remote_session takes the folder: {params}");
}

#[test]
fn s2_scan_new_remote_session_checks_the_folder_before_naming_the_session() {
    let body = fn_body(&code_of(TMUX_FILE), "new_remote_session");
    let cwd = *call_positions(&body, "new_remote_session_cwd")
        .first()
        .unwrap_or_else(|| panic!("the folder is checked against the window's root in Rust: {body}"));
    let named = *call_positions(&body, "new_session_name").first().expect("new_session_name");
    assert!(cwd < named, "the working folder is decided first; the default name is that folder's name");
    assert_eq!(calls(&body, "new_session_name"), 1, "acceptance_req111.rs ac111_7: once in the body");
}

#[test]
fn s2_scan_new_remote_session_makes_the_session_through_the_async_retry() {
    let body = fn_body(&code_of(TMUX_FILE), "new_remote_session");
    assert_eq!(calls(&body, "retry_default_name_on_duplicate_async"), 1, "{body}");
    let args = call_args(&body, "retry_default_name_on_duplicate_async").expect("its arguments");
    for needle in ["read_remote_with_tmux(", "new_session_name(", "run_remote_tmux(", "remote_no_session_failure("] {
        assert!(args.contains(needle), "each attempt reads the list again, names, makes and reads a missing id (`{needle}`): {args}");
    }
}

// ===========================================================================
// 契約9・19 ※(リンクはそのまま使う): 接続先のセッションのタブの相対のリンクは、そのペインの今のフォルダから
// ===========================================================================
//
// 今まで ssh の root の Open in Terminal は `ssh -t` のターミナルで、相対のパスのリンクはそのフォルダから開いた(要件76 ステージ2・
// AC-76-32/35。req76-stage2-gate の ssh の S2)。契約19 でそれが接続先の tmux のセッションのタブに替わる。契約9「ターミナルの中身の
// 部品・リンク…はそのまま使う」により、tmux のタブ(要件76 (s2-b): `tmux_pane_path` でペインの今のフォルダを聞く)と同じく、
// 接続先のセッションのタブもそのペインの今のフォルダから開く。今の `tmux_pane_path` は手元のタブしか答えず(`session_of` で
// "is not attached to tmux" の Err)、ページは root から開く(`<root>/guide.md`。ほしいのは `<root>/docs/guide.md`)。
//
// 契約(test-writer 決定 2026-12-20):
// ```rust
// // src-tauri/src/tmux/remote.rs
// /// 接続先の読み(`read_remote_tmux` の答え)から、セッション `session_id`(`$N`)の表のペイン(active)の今のフォルダ。無ければ None。
// pub fn remote_pane_path(read: &RemoteTmuxRead, session_id: &str) -> Option<String>;
// ```
// `commands/tmux.rs` `tmux_pane_path`: 手元のタブでなければ、この窓の接続先のセッションのタブ(`register_remote` で控えたもの。
// TmuxState に (owner, id) → (host, session_id) を引く口を足す)を引き、その host を決まった形のコマンドで読んで(`read_remote_tmux(`)
// `remote_pane_path(` で答える。読めなければ Ok(None)(ページは root から=今のまま)。

use vellis_lib::tmux::remote::{remote_pane_path, RemoteTmuxRead};
use vellis_lib::tmux::{TmuxPaneInfo, TmuxSessionInfo};

fn pane(session: &str, path: &str, active: bool) -> TmuxPaneInfo {
    TmuxPaneInfo { session_id: session.to_string(), current_path: path.into(), title: String::new(), active }
}

fn session(id: &str, name: &str, path: &str) -> TmuxSessionInfo {
    TmuxSessionInfo { id: id.to_string(), name: name.to_string(), path: path.into(), attached: 1, activity: 0 }
}

#[test]
fn s2_link_base_remote_pane_path_is_the_active_pane_of_that_session() {
    let read = RemoteTmuxRead {
        tmux_path: Some("/usr/bin/tmux".to_string()),
        home: Some("/home/alice".to_string()),
        sessions: vec![session("$1", "notes", "/srv/notes"), session("$2", "docs", "/srv/notes/docs")],
        panes: vec![
            pane("$1", "/srv/notes", false),
            pane("$1", "/srv/notes/src", true),
            pane("$2", "/srv/notes/docs/a b", true),
            pane("$2", "/tmp", false),
        ],
    };
    assert_eq!(remote_pane_path(&read, "$1").as_deref(), Some("/srv/notes/src"));
    assert_eq!(remote_pane_path(&read, "$2").as_deref(), Some("/srv/notes/docs/a b"));
    assert_eq!(remote_pane_path(&read, "$3"), None, "a session that is not listed");
    let no_active = RemoteTmuxRead { panes: vec![pane("$1", "/srv/notes", false)], ..read.clone() };
    assert_eq!(remote_pane_path(&no_active, "$1"), None, "no active pane: unknown (the page uses the root)");
}

#[test]
fn s2_link_base_tmux_pane_path_answers_a_tab_of_the_windows_machine() {
    let code = code_of(TMUX_FILE);
    let body = fn_body(&code, "tmux_pane_path");
    assert!(
        calls(&body, "remote_pane_path") >= 1,
        "a tab attached to a session of the ssh root's machine answers its pane's folder (契約9・19 ※): {body}"
    );
    assert!(
        calls(&body, "read_remote_tmux") + calls(&body, "read_remote_with_tmux") >= 1,
        "the machine is read with the fixed command: {body}"
    );
    let params = squash(&fn_params_opt(&code, "tmux_pane_path").expect("tmux_pane_path"));
    for forbidden in ["host:", "session:", "path:"] {
        assert!(!params.contains(forbidden), "the page sends the terminal's id only (契約17): {params}");
    }
}

// ===========================================================================
// 契約19: Show All は ssh の root の窓で効かない(見張り)
// ===========================================================================

#[test]
fn s2_show_all_agent_panel_list_answers_an_ssh_root_before_reading_show_all() {
    let code = code_of(AGENT_PANEL_FILE);
    let body = fn_body(&code, "agent_panel_list");
    let remote = body.find("Root::Remote").unwrap_or_else(|| panic!("agent_panel_list answers an ssh root's window: {body}"));
    let ret = body[remote..].find("return").map(|at| remote + at).expect("and returns");
    let first_show_all = body.find("show_all").unwrap_or(usize::MAX);
    assert!(ret < first_show_all, "the ssh root's answer is made before Show All is read");
    let list = fn_params_opt(&code, "list_ssh_root").expect("agent_panel.rs list_ssh_root");
    assert!(!list.contains("show_all"), "{list}");
}

#[test]
fn s2_show_all_tmux_list_of_an_ssh_root_does_not_take_show_all() {
    let code = code_of(TMUX_FILE);
    let list = fn_params_opt(&code, "list_ssh_root").expect("tmux.rs list_ssh_root");
    assert!(!list.contains("show_all"), "{list}");
    let body = fn_body(&code, "tmux_list");
    let args = call_args(&body, "list_ssh_root").expect("tmux_list lists an ssh root's machine");
    assert!(!args.contains("show_all"), "{args}");
}
