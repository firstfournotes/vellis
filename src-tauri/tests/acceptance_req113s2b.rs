//! 要件113 ステージ2(docs/requirements/req-113.md 契約8・AC-113-7、req-116.md (g)、req-111.md 契約19)の受け入れテスト(2/3):
//! **ssh の root の窓の Rename Session…**(接続先の tmux のセッションの名前を変える)。test-writer 2026-12-23。
//!
//! ## 契約(実装はこの形で)
//! ```ignore
//! // src-tauri/src/tmux/remote.rs
//! /// 接続先のセッション `session_id`(`$N` だけ。ほかは Err)の名前を変える決まった形のコマンド。頭の値の行は
//! /// `vl_target='$N'` と `vl_name='<直した名前>'` だけ(名前は new-session と同じ直し方。空なら Err(TMUX_EMPTY_NAME_MESSAGE))、
//! /// 本体は固定(`rename-session -t "$vl_target" "$vl_name"` を見張りつきで)。tmux が断ったことが答えから分かること。
//! pub fn remote_rename_session_command(session_id: &str, name: &str) -> Result<String, String>;
//!
//! #[derive(Debug, Clone, PartialEq, Eq)]
//! pub struct RemoteRenamed {
//!     /// 今の名前(直したもの)。
//!     pub name: String,
//!     /// 名前を変えたセッションの id。直すと今の名前と同じなら None(接続先では何もしていない)。
//!     pub session_id: Option<String>,
//! }
//!
//! /// `run`= 接続先で決まった形のコマンドを 1 回動かした標準出力(製品では `run_remote(host, &command)`)。
//! pub async fn rename_remote_session<F, Fut>(host: &str, session: &str, requested: &str, run: F) -> Result<RemoteRenamed, String>
//! where
//!     F: Fn(String) -> Fut,
//!     Fut: Future<Output = Result<String, RemoteFailure>>;
//! ```
//! - 順と文言は手元の `TmuxClient::rename_session_by_name` と同じ: 名前を直す(空= `TMUX_EMPTY_NAME_MESSAGE`・接続しない)→ 今の名前と
//!   同じなら接続せずに Ok → 接続先の一覧(`REMOTE_TMUX_COMMAND`)を読む(失敗= `remote_tmux_failure_message`・tmux なし=
//!   `REMOTE_TMUX_NOT_INSTALLED_MESSAGE`)→ 無い= `session_gone_message`・ほかのセッションが使っている= `session_exists_message` →
//!   改名のコマンド。一覧を読んだ後に取られた・無くなった(tmux が断る)・答えないときも 1 行の Err(変わったことにしない)
//! - `commands/tmux.rs` の `tmux_rename_session`: ページから受けるのは今の `session`・`name` のまま(host・remote を足さない)。
//!   `rename_caller` のあと、窓の root が ssh なら断らずに別の補助関数へ。ホストは `ssh_root_target(`(窓の root)から。変わったら
//!   そのセッション 1 件を `refresh_remote_names(` に渡し、開いているタブの名前を `TMUX_REMOTE_SESSION_RENAMED_EVENT`
//!   (`{ host, from, to }`)で全窓に知らせる。**`TMUX_SESSION_RENAMED_EVENT` は出さない**(host が無いので、手元の同じ名前の
//!   セッションのタブまで変わる)。`TMUX_CLAUDE_RENAME_HELD_EVENT` も出さない(送らなかったときの知らせはリモートに含めない)
//! - Claude Code の追従(3/3 の `follow_remote_claude_rename(`)は `spawn(` の中で呼び、改名の答えは待たない
//!
//! ## 判断の記録(test-writer)
//! - `rename_remote_session` という並びにしたのは、契約6 の見張り(acceptance_req113b.rs の
//!   `ac113_4_a_tmux_session_is_renamed_only_through_rename_session`。`rename_session(` のあるファイルを数える)を変えずに済ませるため。
//!   リモートの改名の口が 1 つだけなことは、このファイルの `ac113_7_only_rename_session_renames_a_remote_session` で見る
//! - 最後が `;` の名前の改名は 3/3(acceptance_req113s2c.rs)の `ac113_7_a_name_ending_in_a_semicolon_…` で見る(見直しの指摘 1)。
//!   `\` を含む名前(tmux が一覧に `\\` と書く)は手元と同じ既存の振る舞いなので、ここでは固定しない
//!
//! ## 赤の見込み
//! `remote_rename_session_command`・`rename_remote_session`・`RemoteRenamed` が無いので、コンパイルで赤。

mod req113s2_support;

use std::path::PathBuf;

use req113s2_support::*;
use vellis_lib::agents::remote::RemoteFailure;
use vellis_lib::tmux::remote::{
    parse_remote_tmux_output, remote_rename_session_command, remote_tmux_failure_message, rename_remote_session, RemoteRenamed,
    REMOTE_TMUX_COMMAND, REMOTE_TMUX_NOT_INSTALLED_MESSAGE,
};
use vellis_lib::tmux::{sanitize_tmux_session_name, session_exists_message, session_gone_message, TmuxSessionInfo, TmuxState, TMUX_EMPTY_NAME_MESSAGE};

fn rename(connection: &Connection<'_>, session: &str, requested: &str) -> Result<RemoteRenamed, String> {
    let answer = block_on(rename_remote_session(HOST, session, requested, |command| connection.run(command)));
    connection.assert_no_host();
    answer
}

fn assert_one_line(message: &str, label: &str) {
    assert!(!message.trim().is_empty() && !message.contains('\n'), "{label}: one line to show: {message:?}");
    assert!(!message.contains("__VELLIS"), "{label}: no mark of the command in it: {message:?}");
}

// ---------------------------------------------------------------------------
// 決まった形のコマンド
// ---------------------------------------------------------------------------

#[test]
fn ac113_7_the_rename_command_is_fixed_but_for_the_id_and_the_name() {
    let command = remote_rename_session_command("$4", "my work").expect("a command");
    let (head, body) = head_and_body(&command);
    let mut sorted = head.clone();
    sorted.sort();
    assert_eq!(sorted, vec!["vl_name='my-work'".to_string(), "vl_target='$4'".to_string()], "the cleaned name and the id, single-quoted");
    assert!(body.contains("rename-session"), "{body}");
    let (head, other) = head_and_body(&remote_rename_session_command("$17", "it's;$(touch${IFS}x)").expect("a command"));
    assert!(head.contains(&r"vl_name='it'\''s;$(touch${IFS}x)'".to_string()), "{head:?}");
    assert_eq!(other, body, "the body is one fixed text");
    for word in ["kill-", "send-keys", "attach", "new-session"] {
        assert!(!body.contains(word), "renames and nothing else ({word}): {body}");
    }
}

#[test]
fn ac113_7_the_rename_command_takes_an_id_and_a_usable_name_only() {
    for id in ["", "$", "4", "$4x", "$4; rm -rf ~", "'$4'", "main", "$(touch x)", "-t", "$4\n"] {
        assert!(remote_rename_session_command(id, "work").is_err(), "{id:?} must be refused (an id only)");
    }
    for name in ["", "   ", "...", ":.:", "-\n-"] {
        assert_eq!(remote_rename_session_command("$4", name), Err(TMUX_EMPTY_NAME_MESSAGE.to_string()), "{name:?}");
    }
}

// ---------------------------------------------------------------------------
// 改名
// ---------------------------------------------------------------------------

#[test]
fn ac113_7_the_session_of_the_machine_takes_the_cleaned_name() {
    for shell in ["/bin/sh", "/bin/bash", "/bin/zsh"] {
        let remote = Remote::with(shell, SH_PANES);
        let (id, _) = remote.session("work");
        let (other, _) = remote.session("work-2");
        let connection = Connection::new(&remote);
        let renamed = rename(&connection, "work", " my work:3 ").expect("renamed");
        assert_eq!(renamed, RemoteRenamed { name: "my-work-3".to_string(), session_id: Some(id.clone()) }, "{shell}");
        assert_eq!(remote.show(&id, "#{session_name}"), "my-work-3", "{shell}: cleaned as this Mac's");
        assert_eq!(remote.show(&other, "#{session_name}"), "work-2", "{shell}: the other session keeps its name");
        assert_eq!(connection.commands_with("rename-session").len(), 1, "{shell}: one rename");
        assert!(connection.commands.borrow().len() <= 2, "{shell}: the list and the rename: {}", connection.commands.borrow().len());
        // 何も終わらせない・付けない・打たない。
        for sub in ["kill-session", "attach-session", "send-keys", "new-session"] {
            assert_eq!(remote.calls_of(sub), Vec::<Vec<String>>::new(), "{shell}: {sub}");
        }
    }
}

#[test]
fn ac113_7_a_name_with_shell_characters_becomes_the_tmux_name_whole_and_runs_nothing() {
    let remote = Remote::new();
    let (id, _) = remote.session("start");
    let mut current = "start".to_string();
    // `\` を含むものは、tmux が一覧に `\\` と書くので外す(手元も同じ)。
    for name in SHELL_NAMES.iter().filter(|n| !n.contains('\\')) {
        assert_eq!(sanitize_tmux_session_name(name).as_deref(), Some(*name), "test setup: {name:?} is kept as it is");
        let renamed = rename(&Connection::new(&remote), &current, name).unwrap_or_else(|e| panic!("{current:?} -> {name:?}: {e}"));
        assert_eq!(renamed, RemoteRenamed { name: name.to_string(), session_id: Some(id.clone()) });
        assert_eq!(remote.show(&id, "#{session_name}"), *name, "the tmux name, whole");
        current = name.to_string();
    }
    assert_eq!(remote.pwned(), Vec::<String>::new(), "nothing in a name was run");
}

#[test]
fn ac113_7_the_same_name_or_no_name_does_not_connect_at_all() {
    let remote = Remote::new();
    for (session, requested) in [("work", "work"), ("work", " work "), ("my-work", "my work")] {
        let connection = Connection::new(&remote);
        assert_eq!(rename(&connection, session, requested), Ok(RemoteRenamed { name: session.to_string(), session_id: None }), "{requested:?}");
        assert_eq!(connection.commands.borrow().len(), 0, "{requested:?}: nothing is run on the machine");
    }
    for requested in ["", "   ", ":.:", "-\n-"] {
        let connection = Connection::new(&remote);
        assert_eq!(rename(&connection, "work", requested), Err(TMUX_EMPTY_NAME_MESSAGE.to_string()), "{requested:?}");
        assert_eq!(connection.commands.borrow().len(), 0, "{requested:?}: nothing is run on the machine");
    }
}

#[test]
fn ac113_7_a_session_that_is_gone_or_a_name_that_is_taken_reads_as_on_this_mac() {
    let remote = Remote::new();
    remote.session("work");
    remote.session("taken");
    for (session, requested, message) in [
        ("ghost", "new", session_gone_message("ghost")),
        // 名前はちょうど同じものだけ(tmux の前方一致で別のセッションを変えない)。
        ("wor", "new", session_gone_message("wor")),
        ("work", "taken", session_exists_message("taken")),
        ("work", " taken ", session_exists_message("taken")),
    ] {
        let connection = Connection::new(&remote);
        assert_eq!(rename(&connection, session, requested), Err(message), "{session:?} -> {requested:?}");
        assert_eq!(connection.commands_with("rename-session").len(), 0, "{session:?} -> {requested:?}: no rename is sent");
    }
    assert_eq!(remote.session_names(), s(&["taken", "work"]), "both keep their names");
}

/// 一覧を読んだ後、改名のコマンドの直前に名前を取られた・セッションが終わったとき。変わったことにしない。
#[test]
fn ac113_7_what_changes_between_the_list_and_the_rename_is_an_error_not_a_rename() {
    let remote = Remote::new();
    let (id, _) = remote.session("work");
    let connection = Connection::new(&remote).before("rename-session", |r| {
        r.session("late");
    });
    let message = rename(&connection, "work", "late").expect_err("tmux refuses a name another session holds");
    assert!(!connection.hook_left(), "test setup: the other session took the name first");
    assert_one_line(&message, "the name was taken in between");
    assert_eq!(remote.show(&id, "#{session_name}"), "work", "the session keeps its name");

    let ended = id.clone();
    let connection = Connection::new(&remote).before("rename-session", move |r| {
        r.tmux(&["kill-session", "-t", &ended]);
    });
    let message = rename(&connection, "work", "fresh").expect_err("the session is gone");
    assert!(!connection.hook_left(), "test setup: the session ended first");
    assert_one_line(&message, "the session ended in between");
    assert_eq!(remote.session_names(), s(&["late"]), "no other session took the name");
}

#[test]
fn ac113_7_no_tmux_and_a_tmux_that_does_not_answer_read_their_line() {
    let mut remote = Remote::new();
    remote.watchdog_secs = "3";
    let (id, _) = remote.session("work");
    remote.mark("tmux-hangs", "rename-session");
    let message = rename(&Connection::new(&remote), "work", "new").expect_err("tmux does not answer");
    remote.unmark("tmux-hangs");
    assert_one_line(&message, "a tmux that does not answer");
    assert!(message.contains("did not answer"), "as the other fixed commands say: {message:?}");
    assert_eq!(remote.show(&id, "#{session_name}"), "work");

    // tmux が無い(PATH のどこにも)。
    let wrapper = remote.home.join(".local/bin/tmux");
    std::fs::rename(&wrapper, remote.home.join("tmux-moved")).unwrap();
    assert_eq!(rename(&Connection::new(&remote), "work", "new"), Err(REMOTE_TMUX_NOT_INSTALLED_MESSAGE.to_string()));
    assert_eq!(remote.show(&id, "#{session_name}"), "work");
}

#[test]
fn ac113_7_a_failed_connection_reads_the_line_of_the_other_remote_commands() {
    let remote = Remote::new();
    let (id, _) = remote.session("work");
    for failure in [RemoteFailure::AuthFailed, RemoteFailure::TimedOut, RemoteFailure::Unreachable("no route".to_string())] {
        for at in ["list-sessions", "rename-session"] {
            let connection = Connection::new(&remote).failing(|command| command.contains(at).then(|| failure.clone()));
            assert_eq!(
                rename(&connection, "work", "new"),
                Err(remote_tmux_failure_message(HOST, &failure)),
                "{failure:?} while running the command with {at}"
            );
            assert_eq!(connection.commands_with(at).len(), 1, "{failure:?} at {at}: not tried again");
        }
    }
    assert_eq!(remote.show(&id, "#{session_name}"), "work");
}

// ---------------------------------------------------------------------------
// 開いているタブの名前
// ---------------------------------------------------------------------------

/// 変えたセッションの 1 件だけを `refresh_remote_names` に渡せば、そのホストのそのセッションのタブだけが新しい名前になり、一覧の行の
/// opened(この Vellis の付けている数)も新しい名前で数えられる。ほかのセッション・ほかのホストのタブは触らない。
#[test]
fn ac113_7_the_open_tabs_of_the_renamed_session_take_the_new_name() {
    let remote = Remote::new();
    let (id, _) = remote.session("work");
    let (other, _) = remote.session("side");
    let tmux = TmuxState::default();
    tmux.register_remote("main", 1, HOST, &id, "work");
    tmux.register_remote("vellis-1", 2, HOST, &id, "work");
    tmux.register_remote("main", 3, HOST, &other, "side");
    tmux.register_remote("main", 4, "bob@elsewhere", &id, "work");
    let renamed = rename(&Connection::new(&remote), "work", "new").expect("renamed");
    let one = TmuxSessionInfo { id: renamed.session_id.expect("the id"), name: renamed.name, path: PathBuf::new(), attached: 0, activity: 0 };
    assert_eq!(tmux.refresh_remote_names(HOST, &[one]), vec![("work".to_string(), "new".to_string())], "told once");
    let counts = tmux.remote_clients_by_name(HOST);
    assert_eq!((counts.get("new"), counts.get("work"), counts.get("side")), (Some(&2), None, Some(&1)));
    assert_eq!(tmux.remote_clients_by_name("bob@elsewhere").get("work"), Some(&1), "another machine's tab keeps its name");
    // 次の一覧の読みも同じ名前(もう一度は知らせない)。
    let read = parse_remote_tmux_output(&remote.sh(REMOTE_TMUX_COMMAND)).expect("the list");
    assert_eq!(tmux.refresh_remote_names(HOST, &read.sessions), Vec::<(String, String)>::new());
}

// ---------------------------------------------------------------------------
// 配線(ソース走査)
// ---------------------------------------------------------------------------

#[test]
fn ac113_7_an_ssh_roots_window_renames_on_its_machine() {
    let code = code_of("commands/tmux.rs");
    let command = function(&code, "tmux_rename_session");
    assert!(!command.body.contains("TMUX_REMOTE_ROOT_MESSAGE"), "an ssh root's window is no longer refused: {}", command.body);
    let params: String = command.params.split_whitespace().collect();
    assert!(params.contains("session:String,name:String,"), "the page sends the two names as before: {params}");
    for forbidden in ["host", "remote:", "root", "id:", "path", "Option<"] {
        assert!(!params.contains(forbidden), "nothing more comes from the page ({forbidden}): {params}");
    }
    let text = expanded(&code, "tmux_rename_session", 3);
    for needle in ["ssh_root_target(", "rename_remote_session(", "run_remote(", "refresh_remote_names(", "TMUX_REMOTE_SESSION_RENAMED_EVENT", "follow_remote_claude_rename("] {
        assert!(text.contains(needle), "tmux_rename_session on an ssh root reaches `{needle}`");
    }
    assert!(!text.contains("check_registered_host("), "the window's own host needs no registration");
}

#[test]
fn ac113_7_the_remote_way_does_not_tell_the_events_of_this_macs_sessions() {
    let code = code_of("commands/tmux.rs");
    let remote_way: Vec<Func> = functions(&code).into_iter().filter(|f| calls(&f.body, "rename_remote_session")).collect();
    assert_eq!(remote_way.len(), 1, "one function takes the remote way: {:?}", remote_way.iter().map(|f| &f.name).collect::<Vec<_>>());
    assert_ne!(remote_way[0].name, "tmux_rename_session", "a helper of its own (the command's body keeps this Mac's way)");
    let text = expanded(&code, &remote_way[0].name, 3);
    for event in ["TMUX_SESSION_RENAMED_EVENT", "TMUX_CLAUDE_RENAME_HELD_EVENT"] {
        assert!(!text.contains(event), "{event} has no host: a session of the same name on this Mac would be taken for it");
    }
    assert!(!text.contains("emit_to("), "a broadcast, not emit_to (要件95c)");
}

#[test]
fn ac113_7_the_remote_rename_answers_without_waiting_for_claude_code() {
    let code = code_of("commands/tmux.rs");
    let following: Vec<Func> = functions(&code).into_iter().filter(|f| calls(&f.body, "follow_remote_claude_rename")).collect();
    assert_eq!(following.len(), 1, "followed in one place");
    let body = &following[0].body;
    let follow = body.find("follow_remote_claude_rename(").unwrap();
    let spawn = body[..follow].rfind("spawn(").unwrap_or_else(|| panic!("the follow runs on a task of its own: {body}"));
    let mut depth = 0i32;
    for c in body[spawn + "spawn".len()..follow].chars() {
        depth += match c {
            '(' | '{' | '[' => 1,
            ')' | '}' | ']' => -1,
            _ => 0,
        };
        assert!(depth > 0, "the follow is inside the spawn(…): {body}");
    }
    let remote_way = functions(&code).into_iter().find(|f| calls(&f.body, "rename_remote_session")).expect("the remote way");
    for body in [body, &remote_way.body] {
        assert!(!body.contains(".join("), "the answer does not wait for the follow: {body}");
    }
}

/// 契約6 のリモート: 接続先の tmux の名前を変えるのは Rename Session… だけ(エージェントの名前が変わっても tmux の名前は変えない)。
#[test]
fn ac113_7_only_rename_session_renames_a_remote_session() {
    let mut callers = Vec::new();
    let mut builders = Vec::new();
    for path in rust_files(&src_dir()) {
        let rel = path.strip_prefix(src_dir()).unwrap().to_string_lossy().into_owned();
        let code = code_of(&rel);
        if calls(&code, "rename_remote_session") {
            callers.push(rel.clone());
        }
        if code.contains("remote_rename_session_command(") {
            builders.push(rel);
        }
    }
    assert_eq!(callers, vec!["commands/tmux.rs".to_string()], "who renames a remote session");
    assert!(builders.iter().all(|f| f.starts_with("tmux/")) && !builders.is_empty(), "who builds the command: {builders:?}");
}
