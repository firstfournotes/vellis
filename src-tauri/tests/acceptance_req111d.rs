//! 要件111(Sessions のパネル)ステージ1 2 回目の見直し(コミット d49e6aef への指摘)Q2 の受け入れテスト — Rust の側
//! (docs/requirements/req-111.md 契約7・8・(f)「名前を聞かずに既定の名前〔root のフォルダ名・あれば -2、-3…〕で作る」)。
//!
//! - Q2(既定の名前の競合): `tmux_new_session`(commands/tmux.rs)は blocking の中で `list_sessions` → `new_session_name` →
//!   `create_session` を順に呼び、排他が無い。同じフォルダで 2 つが同時に動く(同じ root の窓 2 つで New Session…・Open in
//!   Terminal の素早い連打)と両方が同じ `notes` を選び、2 本目の作成が tmux の `duplicate session: notes` で落ちる。利用者は
//!   名前を入れていないのに 1 行の知らせが出てタブが開かない。
//!   仕様: 名前を指定していない(`name` が空か空白だけ=`new_session_name` が既定の名前にするとき)作成が `duplicate session`
//!   (同名)で落ちたら、一覧を読み直して次の既定の名前(`-2`・`-3`…)で 1〜2 回やり直す。名前を指定したときは今のまま失敗を返す
//!   (やり直さない)。ほかの失敗(tmux が動かない・読めないなど)もやり直さない。
//!
//! ## implementer への契約(test-writer 2026-12-19)
//! ```rust
//! // src-tauri/src/sessions.rs(new_session_name の近く)
//! /// 要件111 Q2: `attempt`(一覧を読む → 名前を決める → 作る、の 1 回)を呼ぶ。`requested` が空か空白だけ(既定の名前)で、
//! /// `attempt` の失敗が tmux の `duplicate session`(同名)なら、`attempt` をもう一度呼ぶ(一覧の読み直しから。合わせて
//! /// 1〜2 回まで)。それ以外(名前を指定した・ほかの失敗・成功)は 1 回の答えをそのまま返す。やり直しても落ちたら最後の失敗。
//! pub fn retry_default_name_on_duplicate<T>(requested: &str, attempt: impl FnMut() -> Result<T, String>) -> Result<T, String>;
//! ```
//! - `commands/tmux.rs` `tmux_new_session`: blocking の中で `retry_default_name_on_duplicate(` を呼び、渡す `attempt` の中で
//!   `.list_sessions(`・`new_session_name(`・`.create_session(` を呼ぶ(やり直しのたびに一覧を読み直して次の既定の名前を選ぶ)。
//!   `new_session_name(` を本文で 1 回だけ呼ぶこと(acceptance_req111.rs ac111_7)・`create_session(` が `wake_agents_poller(` より
//!   前にあること(ac111_6)・名前を指定したときの `session_exists_message(` の確かめは今のまま
//! - 「duplicate か」の判定の名前と置き場は任せる(tmux の答えは `duplicate session: <名前>`。`stderr_text` がそのまま返す)
//! - ssh の root(`new_remote_session`)は変えなくてよい(このテストは見ない)
//!
//! ## 赤の源
//! `vellis_lib::sessions::retry_default_name_on_duplicate` が無い(このファイルはコンパイルできない)。実装の後も、
//! `tmux_new_session` が `retry_default_name_on_duplicate(` を呼ばなければ `q2_scan_*` が赤。
//! 最初から緑の見張り(コンパイルが通れば): `q2_a_first_success_is_returned_after_one_attempt`・
//! `q2_a_given_name_that_is_taken_is_still_refused_without_a_retry`・`q2_another_failure_is_not_retried`
//!
//! ## 判断の記録(test-writer 2026-12-19)
//! - 純関数の形: やり直しの回数と「duplicate か」の判定だけを持つ関数に、1 回の試み(一覧 → 名前 → 作る)を閉包で渡す形にした。
//!   名前を決める `new_session_name(` を `tmux_new_session` の本文に残せる(既存の ac111_7 の期待「本文で 1 回」を変えずに済む)ため。
//!   テストの閉包は、偽の tmux サーバー(名前の一覧)で「一覧を読んだ直後にほかの窓が同じ名前を作る」競合を再現する
//! - やり直しの回数: 「1〜2 回」なので、いつも落ちるときの試みの数は 2〜3 回のどれでもよい(1 回=やり直さない・4 回以上は不可)
//! - 「名前を指定していない」は `new_session_name` と同じく空か空白だけ(`"   "` も既定の名前になる)
//! - 名前を指定したときに落ちた答えの文は縛らない(tmux の文のままでも `session_exists_message` でもよい)。失敗であることと 1 回だけで
//!   あることを固定する

use std::cell::RefCell;
use std::path::PathBuf;

use vellis_lib::sessions::{new_session_name, retry_default_name_on_duplicate};

const TMUX_FILE: &str = "src/commands/tmux.rs";

// ---------------------------------------------------------------------------
// ソースを読む道具(acceptance_req111c.rs と同じ形)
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
fn calls(body: &str, name: &str) -> usize {
    let needle = format!("{name}(");
    body.match_indices(&needle)
        .filter(|(at, _)| {
            let before = body[..*at].chars().next_back();
            !before.is_some_and(|c| c.is_alphanumeric() || c == '_')
        })
        .count()
}

/// `body` の中の最初の `name(` の引数(かっこの中身)。
fn call_args(body: &str, name: &str) -> Option<String> {
    let needle = format!("{name}(");
    let at = body
        .match_indices(&needle)
        .find(|(at, _)| !body[..*at].chars().next_back().is_some_and(|c| c.is_alphanumeric() || c == '_'))?
        .0;
    let open = at + name.len();
    let close = matching_close(body, open);
    Some(body[open + 1..close].to_string())
}

// ---------------------------------------------------------------------------
// 偽の tmux サーバー(名前の一覧だけ)と、tmux_new_session の 1 回の試みの写し
// ---------------------------------------------------------------------------

const FOLDER: &str = "notes";

/// tmux が同名のセッションを断るときの答え(`new-session -s notes` → stderr。`stderr_text` がそのまま返す)。
fn duplicate(name: &str) -> String {
    format!("duplicate session: {name}")
}

struct FakeServer {
    names: Vec<String>,
    /// 試みの数(一覧を読んだ数=作ろうとした数)。
    attempts: usize,
    /// 作ろうとした名前(順に)。
    tried: Vec<String>,
    /// 一覧を読んだ直後に、ほかの窓が同じ名前で先に作る回数(競合の再現)。
    races_left: usize,
}

impl FakeServer {
    fn new(names: &[&str], races: usize) -> RefCell<Self> {
        RefCell::new(Self { names: names.iter().map(|s| s.to_string()).collect(), attempts: 0, tried: Vec::new(), races_left: races })
    }
}

/// `tmux_new_session` の blocking の中の 1 回(一覧を読む → 名前を決める → 名前を指定したなら取られていないか → 作る)の写し。
fn attempt_on(server: &RefCell<FakeServer>, requested: &str) -> Result<String, String> {
    let mut s = server.borrow_mut();
    s.attempts += 1;
    let listed = s.names.clone();
    let names: Vec<&str> = listed.iter().map(String::as_str).collect();
    let clean = new_session_name(requested, FOLDER, &names)?;
    if names.contains(&clean.as_str()) {
        return Err(format!("A session named {clean} already exists."));
    }
    // 一覧を読んだあと、作る前に、ほかの窓が同じ名前で作った。
    if s.races_left > 0 {
        s.races_left -= 1;
        s.names.push(clean.clone());
    }
    s.tried.push(clean.clone());
    if s.names.contains(&clean) {
        return Err(duplicate(&clean));
    }
    s.names.push(clean.clone());
    Ok(clean)
}

// ---------------------------------------------------------------------------
// Q2: 純関数(偽の tmux サーバーで競合を再現)
// ---------------------------------------------------------------------------

#[test]
fn q2_an_empty_name_that_lost_the_race_is_made_again_with_the_next_default_name() {
    let server = FakeServer::new(&[], 1);
    let made = retry_default_name_on_duplicate("", || attempt_on(&server, ""));
    let s = server.borrow();
    assert_eq!(made, Ok("notes-2".to_string()), "the other window took `notes`: the list is read again and `notes-2` is made ({:?})", s.tried);
    assert_eq!(s.tried, ["notes", "notes-2"], "the first try lost the race, the second used the next default name");
    assert_eq!(s.attempts, 2, "read the list again once");
    assert!(s.names.contains(&"notes".to_string()) && s.names.contains(&"notes-2".to_string()));
}

#[test]
fn q2_white_space_only_is_an_empty_name_too() {
    let server = FakeServer::new(&[], 1);
    let made = retry_default_name_on_duplicate("   ", || attempt_on(&server, "   "));
    assert_eq!(made, Ok("notes-2".to_string()), "white space only is the default name (as new_session_name)");
    assert_eq!(server.borrow().attempts, 2);
}

#[test]
fn q2_a_race_on_a_numbered_default_name_goes_on_to_the_next_number() {
    let server = FakeServer::new(&["notes"], 1);
    let made = retry_default_name_on_duplicate("", || attempt_on(&server, ""));
    let s = server.borrow();
    assert_eq!(made, Ok("notes-3".to_string()), "`notes-2` was taken meanwhile: `notes-3` ({:?})", s.tried);
    assert_eq!(s.tried, ["notes-2", "notes-3"]);
}

#[test]
fn q2_two_lost_races_in_a_row_still_end_with_a_session_when_two_retries_are_made() {
    // 1〜2 回やり直す: 2 回やり直す作りなら 2 回の競合でも作れる。1 回だけの作りなら失敗(下の上限のテストで縛る)。
    let server = FakeServer::new(&[], 2);
    let made = retry_default_name_on_duplicate("", || attempt_on(&server, ""));
    let s = server.borrow();
    match s.attempts {
        2 => assert_eq!(made, Err(duplicate("notes-2")), "one retry only: the last failure is returned ({:?})", s.tried),
        3 => assert_eq!(made, Ok("notes-3".to_string()), "two retries: `notes-3` ({:?})", s.tried),
        n => panic!("1 or 2 retries (2 or 3 attempts), not {n}: {:?}", s.tried),
    }
}

#[test]
fn q2_the_retries_are_bounded_and_the_last_failure_is_returned() {
    let mut attempts = 0usize;
    let made: Result<String, String> = retry_default_name_on_duplicate("", || {
        attempts += 1;
        Err(duplicate(&format!("notes-{attempts}")))
    });
    assert!((2..=3).contains(&attempts), "1 or 2 retries after a duplicate (2 or 3 attempts), not {attempts}");
    assert_eq!(made, Err(duplicate(&format!("notes-{attempts}"))), "the last failure is returned");
}

#[test]
fn q2_a_given_name_that_is_taken_is_still_refused_without_a_retry() {
    // 一覧を読んだあとにほかの窓が `work` を作った(tmux が断る)。
    let server = FakeServer::new(&[], 1);
    let made = retry_default_name_on_duplicate("work", || attempt_on(&server, "work"));
    assert!(made.is_err(), "a name the user gave is not changed: the failure is returned ({made:?})");
    assert_eq!(server.borrow().attempts, 1, "no retry for a given name");

    // 一覧ですでに取られている(今の確かめ)。
    let server = FakeServer::new(&["work"], 0);
    let made = retry_default_name_on_duplicate("work", || attempt_on(&server, "work"));
    assert_eq!(made, Err("A session named work already exists.".to_string()));
    assert_eq!(server.borrow().attempts, 1);
}

#[test]
fn q2_another_failure_is_not_retried() {
    for failure in [
        "no server running on /private/tmp/tmux-501/default",
        "tmux exited with 1",
        "cannot run tmux: No such file or directory (os error 2)",
    ] {
        let mut attempts = 0usize;
        let made: Result<String, String> = retry_default_name_on_duplicate("", || {
            attempts += 1;
            Err(failure.to_string())
        });
        assert_eq!(made, Err(failure.to_string()), "{failure}: returned as it is");
        assert_eq!(attempts, 1, "{failure}: not a duplicate session, no retry");
    }
}

#[test]
fn q2_a_first_success_is_returned_after_one_attempt() {
    let server = FakeServer::new(&["notes"], 0);
    let made = retry_default_name_on_duplicate("", || attempt_on(&server, ""));
    assert_eq!(made, Ok("notes-2".to_string()));
    assert_eq!(server.borrow().attempts, 1);
}

// ---------------------------------------------------------------------------
// Q2: tmux_new_session がこれで作る(ソースを読む)
// ---------------------------------------------------------------------------

#[test]
fn q2_scan_tmux_new_session_makes_the_session_through_the_retry_and_reads_the_list_again_each_time() {
    let code = code_of(TMUX_FILE);
    let body = fn_body(&code, "tmux_new_session");
    assert_eq!(calls(&body, "retry_default_name_on_duplicate"), 1, "tmux_new_session makes the session through the retry: {body}");
    let args = call_args(&body, "retry_default_name_on_duplicate").expect("its arguments");
    for needle in [".list_sessions(", "new_session_name(", ".create_session("] {
        assert!(args.contains(needle), "each attempt reads the list again, decides the name and makes it (`{needle}` in the attempt): {args}");
    }
    // 既存の決まり(acceptance_req111.rs ac111_6・ac111_7)はそのまま。
    assert_eq!(calls(&body, "new_session_name"), 1, "the name is decided by new_session_name, once in the body");
    let made = body.find("create_session(").expect("create_session");
    let wake = body.find("wake_agents_poller(").expect("wake_agents_poller");
    assert!(made < wake, "the agents list is read again after the session is made");
}
