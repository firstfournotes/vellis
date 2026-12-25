//! 要件113 ステージ2(docs/requirements/req-113.md 契約8・AC-113-7。契約3・5 と判断 16・17・19・30、要件116 契約4、Issue #1071 を
//! ssh の root の窓に当てる)の受け入れテスト(3/3): **ssh の root の窓で改名したあと、接続先の Claude Code に `/rename` を 1 回**。
//! test-writer 2026-12-23。
//!
//! ## 契約(実装はこの形で)
//! ```ignore
//! // src-tauri/src/tmux/claude_rename.rs(手元の判定 `hold_by_status`・`hold_by_input`・`rename_line` と同じ所)
//! /// 接続先のセッション `session_id`(`$N`)が `from` から `to` に変わった後に 1 回呼ぶ。`/rename <to>` を打ったペインの id を返す。
//! /// `run`= 接続先で決まった形のコマンドを 1 回動かした標準出力。何が失敗しても打たないだけ(エラーにしない・やり直さない)。
//! pub async fn follow_remote_claude_rename<F, Fut>(host: &str, session_id: &str, from: &str, to: &str, run: F) -> Vec<String>
//! where
//!     F: Fn(String) -> Fut,
//!     Fut: Future<Output = Result<String, RemoteFailure>>;
//! ```
//! - 条件は今の手元と同じ。**どれか 1 つでも欠けるか、分からなければ、`send-keys` を含むコマンドを動かさない**:
//!   ① 接続先の `claude agents --json` の pid(か、その親)がそのセッションのペインに結び付く ② idle かつ waitingFor なし
//!   ③ 入力の欄が空(薄い例文 #1071 は空) ⑤ copy-mode でない ⑥ Claude Code のプロセスグループがペインの端末の前面
//!   (接続先は macOS と Linux のどちらもあるので `ps` で見る。`ps` は PATH から) ⑦ synchronize-panes でない
//! - 判定は手元(Rust)でする。打つコマンドは決まった形で、値は頭の `vl_…='…'` の行だけ。**打つ直前に接続先で見直す**: 画面が判定に
//!   使ったものから変わった・copy-mode に入った・synchronize-panes が on になった・ペインが無い → 打たない(そのペインは答えに入れない)
//! - `from == to` なら何も動かさない。1 回きりで、あとから追いかけない。下書きを消さない(`C-u` などを送らない)。Codex には打たない
//! - tmux の名前には触らない(`rename-session` を呼ばない)。ホストはコマンドに入れない
//!
//! ## 判断の記録(test-writer)
//! - 送らなかった理由(held)は返さない: 送らなかったときの知らせはリモートに含めない(依頼の決定 C)ため、使う所が無い
//! - `run` を引数にしたのは、sshd なしで本物の sh と tmux に当てるため
//!
//! ## 赤の見込み
//! `follow_remote_claude_rename` が無いので、コンパイルで赤。

mod req113s2_support;

use std::collections::BTreeSet;
use std::process::Command;

use req113s2_support::*;
use vellis_lib::agents::remote::RemoteFailure;
use vellis_lib::tmux::claude_rename::{follow_remote_claude_rename, prompt_input_is_empty};
use vellis_lib::tmux::remote::{rename_remote_session, RemoteRenamed};

/// 追従を 1 回。答え= 打ったペイン。どの回でも、ホスト・ほかの操作がコマンドに入らないことを見る。
fn follow(connection: &Connection<'_>, session_id: &str, from: &str, to: &str) -> Vec<String> {
    let typed = block_on(follow_remote_claude_rename(HOST, session_id, from, to, |command| connection.run(command)));
    connection.assert_no_host();
    for command in connection.commands.borrow().iter() {
        for word in ["rename-session", "C-u", "kill-session", "kill-pane", "kill-server", "attach-session", "new-session"] {
            assert!(!command.contains(word), "the follow types a line and nothing else ({word})");
        }
    }
    typed
}

/// 接続先のセッションの名前を変えてから、追従を 1 回。
fn rename_and_follow<'a>(remote: &'a Remote, session_id: &str, to: &str) -> (Vec<String>, Connection<'a>) {
    let connection = Connection::new(remote);
    let typed = rename_and_follow_over(&connection, session_id, to);
    (typed, connection)
}

fn rename_and_follow_over(connection: &Connection<'_>, session_id: &str, to: &str) -> Vec<String> {
    let remote = connection.remote;
    let from = remote.show(session_id, "#{session_name}");
    // tmux は引数の最後の `;` を区切りとして読む(#1050)ので、用意のときは `\;` にする。
    let arg = to.strip_suffix(';').map(|head| format!("{head}\\;")).unwrap_or_else(|| to.to_string());
    remote.tmux(&["rename-session", "-t", session_id, &arg]);
    follow(connection, session_id, &from, to)
}

fn assert_never_typed(connection: &Connection<'_>, typed: &[String], label: &str) {
    assert_eq!(typed, Vec::<String>::new(), "{label}: no pane is reported as typed into");
    assert_eq!(connection.commands_with("send-keys").len(), 0, "{label}: the command that types is not even run");
}

fn assert_nothing_arrived(agents: &[(&str, &Agent)]) {
    std::thread::sleep(QUIET);
    for (label, agent) in agents {
        assert_eq!(agent.got(), Vec::<String>::new(), "{label}: nothing was typed into it");
    }
}

fn assert_arrived_once(agent: &Agent, name: &str, label: &str) {
    assert!(wait_until(WAIT, || !agent.got().is_empty()), "{label}: something was typed into Claude Code");
    std::thread::sleep(QUIET);
    assert_eq!(agent.got(), vec![format!("/rename {name}")], "{label}: `/rename <the new tmux name>` once, nothing else");
}

/// (プロセスグループ, その端末の前面のプロセスグループ)。本物の ps で。
fn pgid_and_tpgid(pid: i32) -> Option<(i32, i32)> {
    let out = Command::new("/bin/ps").args(["-o", "pgid=,tpgid=", "-p", &pid.to_string()]).output().ok()?;
    let text = String::from_utf8_lossy(&out.stdout);
    let mut it = text.split_whitespace().map(|v| v.parse::<i32>().ok());
    Some((it.next()??, it.next()??))
}

/// Control + Z で止め、シェルが端末の前面に戻るまで待つ。
fn suspend(remote: &Remote, pane: &str, agent: &Agent) {
    remote.tmux(&["send-keys", "-t", pane, "C-z"]);
    assert!(
        wait_until(WAIT, || pgid_and_tpgid(agent.pid).is_some_and(|(pg, tpg)| pg != tpg) && remote.screen(pane).contains("Stopped")),
        "test setup: claude is stopped: {}",
        remote.screen(pane)
    );
}

/// 止めた偽の claude(このテストが起動したもの)を残さない。
fn end_suspended(agent: &Agent) {
    unsafe {
        libc::kill(agent.pid, libc::SIGKILL);
    }
}

// ---------------------------------------------------------------------------
// 届くとき
// ---------------------------------------------------------------------------

#[test]
fn ac113_7_an_idle_claude_code_with_an_empty_input_gets_slash_rename_once() {
    for shell in ["/bin/sh", "/bin/bash", "/bin/zsh"] {
        let remote = Remote::with(shell, SH_PANES);
        let (session, pane) = remote.session("work");
        let claude = remote.start_agent(&pane, "claude --name work");
        remote.list_agents(vec![idle(&claude, "work")]);
        let (typed, connection) = rename_and_follow(&remote, &session, "work-2");
        assert_eq!(typed, vec![pane.clone()], "{shell}: the pane typed into");
        assert_arrived_once(&claude, "work-2", shell);
        assert_eq!(connection.commands_with("send-keys").len(), 1, "{shell}: typed by one command");
        assert_eq!(remote.last_prompt_line(&pane).as_deref(), Some("\u{276f}"), "{shell}: the input is left empty");
        assert_eq!(remote.show(&session, "#{session_name}"), "work-2", "{shell}: the tmux name is not touched");
        // send-keys はそのペインにだけ。
        let sent = remote.calls_of("send-keys");
        assert!(!sent.is_empty() && sent.iter().all(|c| arg_after(c, "-t") == Some(pane.as_str())), "{shell}: {sent:?}");
    }
}

/// 要件116 契約4: 手で起動した・名前の無い・利用者が付け直した Claude Code にも届く。ペインのプロセスそのもの・シェルの孫でも結び付く。
#[test]
fn ac113_7_one_started_by_hand_or_not_right_under_the_shell_gets_it_too() {
    let remote = Remote::new();
    let folder = remote.folder("proj");
    let mut items = Vec::new();
    let mut started = Vec::new();
    for (session_name, line, listed) in [
        ("by-hand", "claude", Some("前回のループコマンド")),
        ("unnamed", "claude", None),
        ("own-name", "claude --name own-name", Some("my own name")),
        ("grandchild", "/bin/sh -c 'claude; true'", Some("grandchild")),
    ] {
        let (session, pane) = remote.session(session_name);
        let claude = remote.start_agent(&pane, line);
        items.push(interactive(Some(claude.pid), listed, Some("idle"), None));
        started.push((session_name, session, pane, claude));
    }
    let ids = remote.tmux(&["new-session", "-d", "-P", "-F", "#{session_id} #{pane_id}", "-s", "itself", "-c", &folder, "exec claude"]);
    let (session, pane) = ids.split_once(' ').unwrap();
    remote.wait_for_input(pane);
    let pid: i32 = remote.show(pane, "#{pane_pid}").parse().unwrap();
    let claude = remote.runs_of("claude").into_iter().find(|r| r.pid == pid).expect("test setup: claude is the pane's own process");
    items.push(idle(&claude, "itself"));
    started.push(("itself", session.to_string(), pane.to_string(), claude));
    remote.list_agents(items);

    for (name, session, pane, claude) in &started {
        let to = format!("{name}-2");
        let (typed, _) = rename_and_follow(&remote, session, &to);
        assert_eq!(typed, vec![pane.clone()], "{name}");
        assert_arrived_once(claude, &to, name);
    }
    // ほかのセッションの改名で、もう届いたものにまた届いていない。
    for (name, _, _, claude) in &started {
        assert_eq!(claude.got().len(), 1, "{name}: once in all");
    }
}

/// Issue #1071: 起動したばかりの Claude Code の薄い例文は、空の入力とみなす。
#[test]
fn ac113_7_the_faint_example_of_a_fresh_claude_code_is_an_empty_input() {
    let remote = Remote::new();
    remote.mark("faint", "");
    let (session, pane) = remote.session("fresh");
    let claude = remote.start_agent(&pane, "claude");
    assert!(remote.screen(&pane).contains("Try \"fix lint errors\""), "test setup: the example is shown: {}", remote.screen(&pane));
    remote.list_agents(vec![idle(&claude, "fresh")]);
    let (typed, _) = rename_and_follow(&remote, &session, "fresh-2");
    assert_eq!(typed, vec![pane]);
    assert_arrived_once(&claude, "fresh-2", "the faint example");
}

/// 名前はシェルにも tmux にも読まれず、そのまま 1 行で届く(最後の `;` も落ちない)。
#[test]
fn ac113_7_the_name_arrives_whole_whatever_its_characters() {
    let remote = Remote::new();
    let (session, pane) = remote.session("start");
    let claude = remote.start_agent(&pane, "claude");
    remote.list_agents(vec![idle(&claude, "start")]);
    let mut expected = Vec::new();
    for name in SHELL_NAMES.iter().copied().chain(["semi;", "two;;", "back\\", "%1"]) {
        let (typed, _) = rename_and_follow(&remote, &session, name);
        assert_eq!(typed, vec![pane.clone()], "{name:?}");
        expected.push(format!("/rename {name}"));
        assert!(wait_until(WAIT, || claude.got().len() >= expected.len()), "{name:?}: typed: {:?}", claude.got());
        remote.wait_for_input(&pane);
        assert_eq!(claude.got(), expected, "{name:?}: whole, on one line");
    }
    std::thread::sleep(QUIET);
    assert_eq!(claude.got(), expected);
    assert_eq!(remote.pwned(), Vec::<String>::new(), "nothing in a name was run");
}

/// 見直しの指摘 1(#1050 と同じこと): tmux は引数の最後の `;` を区切りとして落とす。接続先の改名(製品のコマンド)でも `;` まで
/// 名前になり、答えの名前= 接続先の実際の名前= `/rename` で届く名前。
#[test]
fn ac113_7_a_name_ending_in_a_semicolon_is_the_answer_the_tmux_name_and_the_slash_rename() {
    let remote = Remote::new();
    let (session, pane) = remote.session("work");
    // `two;;` の最後の `;` が落ちた名前のセッション。重なりではない(用意でも、最後の `;` は `\;` にして渡す)。
    remote.session("two\\;");
    let claude = remote.start_agent(&pane, "claude --name work");
    remote.list_agents(vec![idle(&claude, "work")]);
    let mut current = "work".to_string();
    let mut expected = Vec::new();
    for name in ["foo;", "two;;", "it's;"] {
        let connection = Connection::new(&remote);
        let renamed = block_on(rename_remote_session(HOST, &current, name, |command| connection.run(command)));
        assert_eq!(remote.show(&session, "#{session_name}"), name, "the tmux name on the machine, whole (the answer: {renamed:?})");
        assert_eq!(renamed, Ok(RemoteRenamed { name: name.to_string(), session_id: Some(session.clone()) }), "{name:?}: the answer");
        assert_eq!(follow(&Connection::new(&remote), &session, &current, name), vec![pane.clone()], "{name:?}: the pane typed into");
        expected.push(format!("/rename {name}"));
        assert!(wait_until(WAIT, || claude.got().len() >= expected.len()), "{name:?}: typed: {:?}", claude.got());
        remote.wait_for_input(&pane);
        assert_eq!(claude.got(), expected, "{name:?}: the same name, once");
        current = name.to_string();
    }
    assert_eq!(remote.session_names(), s(&["it's;", "two;"]), "the other session keeps its name");
}

/// 接続先が Linux: 端末は `/dev/pts/N`(tmux)と `pts/N`(ps)。
#[test]
fn ac113_7_a_machine_whose_terminals_are_named_as_on_linux_is_followed_too() {
    let remote = Remote::new();
    remote.like_linux();
    let (session, pane) = remote.session("lin");
    let claude = remote.start_agent(&pane, "claude");
    remote.list_agents(vec![idle(&claude, "lin")]);
    let (typed, _) = rename_and_follow(&remote, &session, "lin-2");
    assert_eq!(typed, vec![pane]);
    assert_arrived_once(&claude, "lin-2", "pts/N");
}

/// 1 つのセッションの中のペインは 1 つずつ判定する。ほかのセッション・Codex・ただのシェルには届かない。
#[test]
fn ac113_7_each_pane_is_judged_on_its_own_and_others_are_left_alone() {
    let remote = Remote::new();
    let (session, first) = remote.session("many");
    let busy_pane = remote.split(&first);
    let second = remote.split(&first);
    let codex_pane = remote.split(&first);
    let shell_pane = remote.split(&first);
    remote.tmux(&["select-layout", "-t", &first, "even-vertical"]);
    let one = remote.start_agent(&first, "claude --name many");
    let busy = remote.start_agent(&busy_pane, "claude");
    let two = remote.start_agent(&second, "claude");
    let codex = remote.start_agent(&codex_pane, "codex");
    let (_, other_pane) = remote.session("elsewhere");
    // 改名の前の名前と同じ名前の、別のセッションの Claude Code。
    let other = remote.start_agent(&other_pane, "claude --name many");
    remote.list_agents(vec![
        idle(&one, "many"),
        interactive(Some(busy.pid), Some("many"), Some("busy"), None),
        idle(&two, "another"),
        idle(&other, "many"),
    ]);
    let (typed, _) = rename_and_follow(&remote, &session, "many-2");
    assert_eq!(typed.iter().cloned().collect::<BTreeSet<_>>(), BTreeSet::from([first.clone(), second.clone()]), "the two that wait idle");
    assert_eq!(typed.len(), 2, "each once: {typed:?}");
    assert_arrived_once(&one, "many-2", "the first pane");
    assert_arrived_once(&two, "many-2", "the second pane");
    assert_nothing_arrived(&[("a busy one in the same session", &busy), ("Codex", &codex), ("one in another session", &other)]);
    assert!(!remote.screen(&shell_pane).contains("/rename"), "nor into a plain shell");
}

// ---------------------------------------------------------------------------
// 届かないとき(1 つでも欠けたら、打つコマンドを動かさない・1 回きり)
// ---------------------------------------------------------------------------

#[test]
fn ac113_7_nothing_is_typed_unless_claude_code_is_tied_to_the_pane_and_waits_idle() {
    let remote = Remote::new();
    type Item = fn(&Agent) -> serde_json::Value;
    let cases: [(&str, &str, Item); 8] = [
        ("busy", "s-busy", |a| interactive(Some(a.pid), None, Some("busy"), None)),
        ("waiting for a permission", "s-perm", |a| interactive(Some(a.pid), None, Some("waiting"), Some("permission prompt"))),
        ("waiting for an answer", "s-ask", |a| interactive(Some(a.pid), None, Some("waiting"), Some("input needed"))),
        ("idle but waitingFor", "s-odd", |a| interactive(Some(a.pid), None, Some("idle"), Some("dialog open"))),
        ("an unknown status", "s-unk", |a| interactive(Some(a.pid), None, Some("starting"), None)),
        ("no status", "s-none", |a| interactive(Some(a.pid), None, None, None)),
        ("the listed pid is not this pane's", "s-far", |_| interactive(Some(std::process::id() as i32), None, Some("idle"), None)),
        ("no pid in the list", "s-nopid", |_| interactive(None, None, Some("idle"), None)),
    ];
    let mut started = Vec::new();
    let mut items = Vec::new();
    for (label, name, item) in &cases {
        let (session, pane) = remote.session(name);
        let agent = remote.start_agent(&pane, "claude");
        items.push(item(&agent));
        started.push((*label, *name, session, agent));
    }
    remote.list_agents(items);
    for (label, name, session, _) in &started {
        let (typed, connection) = rename_and_follow(&remote, session, &format!("{name}-2"));
        assert_never_typed(&connection, &typed, label);
    }
    // そのあと空いても、追いかけない(1 回きり)。
    remote.list_agents(started.iter().map(|(_, name, _, agent)| idle(agent, name)).collect());
    let all: Vec<(&str, &Agent)> = started.iter().map(|(label, _, _, agent)| (*label, agent)).collect();
    assert_nothing_arrived(&all);
}

#[test]
fn ac113_7_a_draft_is_neither_sent_nor_cleared() {
    let remote = Remote::new();
    let (session, pane) = remote.session("d");
    let claude = remote.start_agent(&pane, "claude");
    remote.draft(&pane, "draft text");
    remote.list_agents(vec![idle(&claude, "d")]);
    let (typed, connection) = rename_and_follow(&remote, &session, "d-2");
    assert_never_typed(&connection, &typed, "a draft");
    assert_nothing_arrived(&[("a draft", &claude)]);
    assert_eq!(remote.last_prompt_line(&pane).as_deref(), Some("\u{276f} draft text"), "the draft is left as it was");
    remote.tmux(&["send-keys", "-t", &pane, "Enter"]);
    assert!(wait_until(WAIT, || !claude.got().is_empty()), "test setup: the user's Enter");
    assert_eq!(claude.got(), s(&["draft text"]), "the draft alone");
}

#[test]
fn ac113_7_nothing_is_typed_in_copy_mode() {
    let remote = Remote::new();
    let (session, pane) = remote.session("copy");
    let claude = remote.start_agent(&pane, "claude");
    remote.list_agents(vec![idle(&claude, "copy")]);
    remote.tmux(&["copy-mode", "-t", &pane]);
    let (typed, connection) = rename_and_follow(&remote, &session, "copy-2");
    assert_never_typed(&connection, &typed, "copy-mode");
    assert_eq!(remote.show(&pane, "#{pane_in_mode}"), "1", "the pane is still in copy-mode");
    remote.tmux(&["send-keys", "-t", &pane, "-X", "cancel"]);
    assert_nothing_arrived(&[("behind copy-mode", &claude)]);
    // 守り: copy-mode でなければ、同じペインに届く(ほかの理由で打たないのではないこと)。
    let (typed, _) = rename_and_follow(&remote, &session, "copy-3");
    assert_eq!(typed, vec![pane]);
    assert_arrived_once(&claude, "copy-3", "out of copy-mode");
}

#[test]
fn ac113_7_nothing_is_typed_into_a_window_with_synchronize_panes_on() {
    let remote = Remote::new();
    let (session, pane) = remote.session("sync");
    let neighbour = remote.split(&pane);
    let claude = remote.start_agent(&pane, "claude");
    remote.list_agents(vec![idle(&claude, "sync")]);
    remote.tmux(&["set-option", "-w", "-t", &pane, "synchronize-panes", "on"]);
    let (typed, connection) = rename_and_follow(&remote, &session, "sync-2");
    assert_never_typed(&connection, &typed, "synchronize-panes");
    assert_nothing_arrived(&[("synchronize-panes", &claude)]);
    assert!(!remote.screen(&neighbour).contains("/rename"), "nor into the pane beside it");
    // 守り: off なら Claude Code のペインにだけ届く。
    remote.tmux(&["set-option", "-w", "-t", &pane, "synchronize-panes", "off"]);
    let (typed, _) = rename_and_follow(&remote, &session, "sync-3");
    assert_eq!(typed, vec![pane]);
    assert_arrived_once(&claude, "sync-3", "synchronize-panes off");
    assert!(!remote.screen(&neighbour).contains("/rename"), "nor into the pane beside it");
}

/// 判断 19: Control + Z でシェルに戻っていると、打てばシェルが `/rename …` を実行してしまう。画面(シェルのプロンプト)は空の入力の欄に見える。
#[test]
fn ac113_7_nothing_is_typed_while_the_shell_holds_the_terminal() {
    let remote = Remote::new();
    let arrow = remote.home.join("arrow-shell");
    write_script(
        &arrow,
        "#!/bin/sh\nPS1='\u{2500}\u{2500}\u{2500}\\n\u{276f} \\n\u{2500}\u{2500}\u{2500}\\n' exec /bin/sh -i\n",
    );
    let ids = remote.tmux(&["new-session", "-d", "-P", "-F", "#{session_id} #{pane_id}", "-s", "fg", "-c", &remote.folder("proj"), &arrow.to_string_lossy()]);
    let (session, pane) = ids.split_once(' ').unwrap();
    assert!(wait_until(WAIT, || remote.last_prompt_line(pane).as_deref() == Some("\u{276f}")), "test setup: the shell's `❯` prompt");
    let claude = remote.start_agent(pane, "claude");
    let (pgid, tpgid) = pgid_and_tpgid(claude.pid).expect("ps");
    assert_eq!(pgid, tpgid, "test setup: claude is in the foreground at first");
    suspend(&remote, pane, &claude);
    assert!(
        wait_until(WAIT, || prompt_input_is_empty(&remote.tmux(&["capture-pane", "-e", "-p", "-t", pane]))),
        "test setup: the shell's prompt looks like an empty input box: {}",
        remote.screen(pane)
    );
    remote.list_agents(vec![idle(&claude, "fg")]);
    let (typed, connection) = rename_and_follow(&remote, session, "fg-2");
    std::thread::sleep(QUIET);
    let screen = remote.screen(pane);
    end_suspended(&claude);
    assert_never_typed(&connection, &typed, "the shell in the foreground");
    assert!(!screen.contains("/rename"), "nothing was typed into the shell: {screen}");
    assert_eq!(claude.got(), Vec::<String>::new());
}

/// 契約4: Codex は一覧(`claude agents --json`)に無い。打つものも、置いておくものも無い。
#[test]
fn ac113_7_a_session_with_codex_only_is_left_alone() {
    let remote = Remote::new();
    let (session, pane) = remote.session("cdx");
    let codex = remote.start_agent(&pane, "codex");
    remote.list_agents(vec![]);
    let (typed, connection) = rename_and_follow(&remote, &session, "cdx-2");
    assert_never_typed(&connection, &typed, "Codex");
    assert_nothing_arrived(&[("Codex", &codex)]);
}

#[test]
fn ac113_7_the_same_name_runs_nothing_on_the_machine() {
    let remote = Remote::new();
    let (session, pane) = remote.session("same");
    let claude = remote.start_agent(&pane, "claude");
    remote.list_agents(vec![idle(&claude, "same")]);
    let connection = Connection::new(&remote);
    assert_eq!(follow(&connection, &session, "same", "same"), Vec::<String>::new());
    assert_eq!(connection.commands.borrow().len(), 0, "no connection is made for it");
    assert_nothing_arrived(&[("the same name", &claude)]);
}

#[test]
fn ac113_7_what_cannot_be_read_types_nothing_and_is_not_an_error() {
    let mut remote = Remote::new();
    remote.watchdog_secs = "3";
    let (session, pane) = remote.session("r-0");
    let claude = remote.start_agent(&pane, "claude");
    let mut n = 0;
    let mut check = |remote: &Remote, label: &str| {
        n += 1;
        let (typed, connection) = rename_and_follow(remote, &session, &format!("r-{n}"));
        assert_never_typed(&connection, &typed, label);
    };
    remote.mark("agents.json", "not json");
    check(&remote, "an answer of `claude agents --json` that is not JSON");
    remote.mark("agents.json", "{\"error\":\"x\"}");
    check(&remote, "an answer that is not the list");
    remote.list_agents(vec![idle(&claude, "r")]);
    remote.mark("agents-fails", "");
    check(&remote, "`claude agents --json` fails");
    remote.unmark("agents-fails");
    remote.mark("tmux-hangs", "capture-pane");
    check(&remote, "the screen cannot be read");
    remote.unmark("tmux-hangs");
    let bin = remote.home.join(".local/bin");
    std::fs::rename(bin.join("claude"), remote.home.join("claude-moved")).unwrap();
    check(&remote, "no claude on the machine's PATH");
    std::fs::rename(remote.home.join("claude-moved"), bin.join("claude")).unwrap();
    std::fs::rename(bin.join("tmux"), remote.home.join("tmux-moved")).unwrap();
    check(&remote, "no tmux on the machine's PATH");
    std::fs::rename(remote.home.join("tmux-moved"), bin.join("tmux")).unwrap();
    assert_nothing_arrived(&[("what cannot be read", &claude)]);

    // 接続できない: 判定のコマンドでも、打つコマンドでも、やり直さない。
    for at in ["", "send-keys"] {
        let connection = Connection::new(&remote).failing(|command| command.contains(at).then_some(RemoteFailure::TimedOut));
        assert_eq!(rename_and_follow_over(&connection, &session, &format!("c-{}", at.len())), Vec::<String>::new(), "no connection at {at:?}");
        assert_eq!(connection.commands_with(at).len(), 1, "not tried again at {at:?}");
    }
    assert_nothing_arrived(&[("no connection", &claude)]);

    // 守り: 読めれば届く。
    let (typed, _) = rename_and_follow(&remote, &session, "ok");
    assert_eq!(typed, vec![pane]);
    assert_arrived_once(&claude, "ok", "when all can be read");
}

// ---------------------------------------------------------------------------
// 判定してから打つまでの間に変わったとき(打つ直前に接続先で見直す)
// ---------------------------------------------------------------------------

#[test]
fn ac113_7_what_changes_after_the_judgement_is_seen_before_typing() {
    let remote = Remote::new();
    type Change = fn(&Remote, &str);
    let changes: [(&str, &str, Change); 4] = [
        ("a draft was typed in between", "t-draft", |r, pane| r.draft(pane, "my draft")),
        ("the pane went into copy-mode", "t-copy", |r, pane| {
            r.tmux(&["copy-mode", "-t", pane]);
        }),
        ("synchronize-panes was turned on", "t-sync", |r, pane| {
            r.tmux(&["set-option", "-w", "-t", pane, "synchronize-panes", "on"]);
        }),
        ("the pane was closed", "t-gone", |r, pane| {
            r.tmux(&["kill-pane", "-t", pane]);
        }),
    ];
    for (label, name, change) in changes {
        let (session, pane) = remote.session(name);
        let neighbour = remote.split(&pane);
        let claude = remote.start_agent(&pane, "claude");
        remote.list_agents(vec![idle(&claude, name)]);
        let changed = pane.clone();
        let connection = Connection::new(&remote).before("send-keys", move |r| change(r, &changed));
        let typed = rename_and_follow_over(&connection, &session, &format!("{name}-2"));
        assert!(!connection.hook_left(), "{label}: test setup: the conditions held, so the command that types was run");
        assert_eq!(typed, Vec::<String>::new(), "{label}: not reported as typed into");
        assert_eq!(connection.commands_with("send-keys").len(), 1, "{label}: not tried again");
        assert_nothing_arrived(&[(label, &claude)]);
        assert!(!remote.screen(&neighbour).contains("/rename"), "{label}: nor into the pane beside it");
        if name == "t-draft" {
            assert_eq!(remote.last_prompt_line(&pane).as_deref(), Some("\u{276f} my draft"), "the draft is left as it was");
        }
        if name == "t-copy" {
            assert_eq!(remote.show(&pane, "#{pane_in_mode}"), "1", "still in copy-mode");
        }
    }
}

#[test]
fn ac113_7_claude_code_suspended_after_the_judgement_gets_nothing_in_its_shell() {
    let remote = Remote::new();
    let (session, pane) = remote.session("tstp");
    let claude = remote.start_agent(&pane, "claude");
    remote.list_agents(vec![idle(&claude, "tstp")]);
    let (p, agent) = (pane.clone(), claude.clone());
    let connection = Connection::new(&remote).before("send-keys", move |r| suspend(r, &p, &agent));
    let typed = rename_and_follow_over(&connection, &session, "tstp-2");
    std::thread::sleep(QUIET);
    let screen = remote.screen(&pane);
    end_suspended(&claude);
    assert!(!connection.hook_left(), "test setup: the command that types was run");
    assert_eq!(typed, Vec::<String>::new());
    assert!(!screen.contains("/rename"), "nothing was typed into the shell: {screen}");
}

/// 続けた改名 A→B→C: 遅れた B の追従は、打つ直前にセッションの名前がもう B でないので、古い名前を打たない(C は C の追従が打つ)。
/// 名前が変わっても画面は変わらないので、画面の見直しでは分からない。
#[test]
fn ac113_7_a_late_follow_does_not_type_a_name_the_session_no_longer_has() {
    let remote = Remote::new();
    let (session, pane) = remote.session("name-a");
    let claude = remote.start_agent(&pane, "claude --name name-a");
    remote.list_agents(vec![idle(&claude, "name-a")]);

    // B の追従が判定を終え、打つコマンドが動く直前に C になった。
    let renamed_again = session.clone();
    let connection = Connection::new(&remote).before("send-keys", move |r| {
        r.tmux(&["rename-session", "-t", &renamed_again, "name-c"]);
    });
    let typed = rename_and_follow_over(&connection, &session, "name-b");
    assert!(!connection.hook_left(), "test setup: the conditions held, so the command that types was run");
    assert_eq!(remote.show(&session, "#{session_name}"), "name-c", "test setup: renamed again in between");
    assert_eq!(typed, Vec::<String>::new(), "renamed in between: not reported as typed into");
    assert_eq!(connection.commands_with("send-keys").len(), 1, "renamed in between: not tried again");
    assert_nothing_arrived(&[("renamed in between", &claude)]);

    // B の追従が始まる前に、もう C になっていた。
    assert_eq!(follow(&Connection::new(&remote), &session, "name-a", "name-b"), Vec::<String>::new(), "already renamed again");
    assert_nothing_arrived(&[("already renamed again", &claude)]);

    // C の追従は届く(ほかの理由で打たなかったのではないこと)。
    assert_eq!(follow(&Connection::new(&remote), &session, "name-b", "name-c"), vec![pane], "the name it has now");
    assert_arrived_once(&claude, "name-c", "the name it has now");
}

// ---------------------------------------------------------------------------
// 決まった形・画面の中の印
// ---------------------------------------------------------------------------

/// 値は頭の `vl_…='…'` の行だけ。名前・ペイン・セッションが違っても、本体は同じ。
#[test]
fn ac113_7_the_commands_are_fixed_but_for_their_head_lines() {
    let remote = Remote::new();
    let mut bodies: Vec<Vec<String>> = Vec::new();
    for (name, to) in [("one", "plain-zz113"), ("two", "it's;$(>pwned)zz113")] {
        let (session, pane) = remote.session(name);
        let claude = remote.start_agent(&pane, "claude");
        remote.list_agents(vec![idle(&claude, name)]);
        let (typed, connection) = rename_and_follow(&remote, &session, to);
        assert_eq!(typed, vec![pane], "{to}");
        assert_arrived_once(&claude, to, to);
        bodies.push(connection.commands.borrow().iter().map(|c| head_and_body(c).1).collect());
    }
    assert_eq!(bodies[0], bodies[1], "one fixed text each, whatever the name, the pane and the session");
    assert!(bodies[0].iter().all(|b| !b.contains("zz113")), "no name in a body");
}

/// コマンドの印(`__VELLIS_…__`)と同じ文字がペインの画面にあっても、読み違えない。画面: 空の入力の欄に見せた 3 行 → 印の全部 → 下書きのある
/// 本物の入力の欄。印で画面を切ってしまうと、上の偽の欄を読んで打ってしまう。
#[test]
fn ac113_7_marks_shown_on_a_screen_are_not_taken_for_the_commands_own() {
    let remote = Remote::new();
    let (session, pane) = remote.session("probe");
    let probe = remote.start_agent(&pane, "claude");
    remote.list_agents(vec![idle(&probe, "probe")]);
    let (typed, connection) = rename_and_follow(&remote, &session, "probe-2");
    assert_eq!(typed, vec![pane], "test setup: the commands run");
    let mut marks = BTreeSet::new();
    for command in connection.commands.borrow().iter() {
        for (at, _) in command.match_indices("__V") {
            let mark: String = command[at..].chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '_').collect();
            if mark.len() > 6 && mark.ends_with("__") {
                marks.insert(mark);
            }
        }
    }
    assert!(!marks.is_empty(), "test setup: the commands print marks");

    let (session, pane) = remote.session("forged");
    let rule = "\u{2500}".repeat(6);
    let lines: Vec<&str> = marks.iter().map(String::as_str).collect();
    remote.mark("forged", &format!("{rule}\n\u{276f} \n{rule}\n{}\n", lines.join("\n")));
    remote.tmux(&["send-keys", "-t", &pane, "-l", "clear; cat \"$HOME/forged\""]);
    remote.tmux(&["send-keys", "-t", &pane, "Enter"]);
    assert!(wait_until(WAIT, || remote.screen(&pane).contains(lines[lines.len() - 1])), "test setup: the marks are on the screen");
    let claude = remote.start_agent(&pane, "claude");
    remote.draft(&pane, "secret draft");
    assert!(lines.iter().all(|m| remote.screen(&pane).contains(m)), "test setup: still on the screen: {}", remote.screen(&pane));
    remote.list_agents(vec![idle(&claude, "forged")]);
    let (typed, connection) = rename_and_follow(&remote, &session, "forged-2");
    assert_never_typed(&connection, &typed, "the real input holds a draft");
    assert_nothing_arrived(&[("forged marks", &claude)]);
}
