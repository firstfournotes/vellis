//! 要件113 ステージ2(docs/requirements/req-113.md 契約8・AC-113-7。契約1・2・4 を ssh の root の窓に当てる)の受け入れテスト(1/3):
//! **ssh の root の New Session…・「+」で作る Claude Code に、作るときの名前を付ける**。test-writer 2026-12-23。
//!
//! ## 契約(実装は次の形で)
//! - `tmux::remote::remote_new_session_command(name, path, launch) -> Result<String, String>` の形はそのまま。頭の値の行もそのまま
//!   (Claude Code は `vl_launch='claude'`)。名前付きの起動にするのは**固定の本体**: `vl_launch` がちょうど `claude` のとき、接続先の
//!   `"$vl_tmux" -V` を見張りつきで読み、3.2 以上(手元の `tmux_takes_client_features` と同じ境目)なら
//!   `new-session` に `-e "VELLIS_CLAUDE_NAME=$vl_name"` を足して、打つ行を固定の `claude --name "$VELLIS_CLAUDE_NAME"` にする。
//!   3.2 より前・読めない(失敗・空・答えない・`master`・`openbsd-7.4`)なら `-e` なしで素の `claude`。
//!   こうすると、Background に付くコマンドと違うのは今までどおり `vl_launch=` の 1 行だけになる(acceptance_req109b.rs の
//!   `ac109_6_the_attach_command_is_the_fixed_new_session_command_typing_claude_attach` は変えずに通る)
//! - 接続は増やさない: 版を読むのも同じ 1 回のコマンドの中
//! - 名前は打つ行にも固定の本体にも入らない。Shell(何も打たない)・Codex(`codex`)・`claude attach <id>` には `-e` も `--name` も付けない
//! - Background に tmux で付くときのセッションの名前(契約2)は `remote_background_attach_name`(要件109 ステージ2 で入っている)
//!
//! ## 判断の記録(test-writer)
//! - `3.2-rc2` のような版は固定しない(手元の `tmux_takes_client_features` に合わせれば足りる)
//! - 最後が `;` の名前は使わない(tmux が区切りとして読む不具合 #1050。手元と同じ)
//!
//! ## 赤の見込み
//! 今の本体は版を読まず、素の `claude` を打つので、名前付きを確かめるテストが赤(コンパイルは通る)。`…stay_as_they_are`・`…older_tmux…`・
//! Background の通しは今の振る舞いの見張りで、はじめから緑。

mod req113s2_support;

use std::time::Duration;

use req113s2_support::*;
use vellis_lib::agent_panel::remote::{remote_background_attach_command, remote_background_attach_name};
use vellis_lib::agents::claude_cli::{parse_agents_json, ClaudeSession};
use vellis_lib::tmux::remote::{parse_remote_tmux_run, remote_new_session_command, RemoteTmuxRun};
use vellis_lib::tmux::{sanitize_tmux_session_name, tmux_takes_client_features, TmuxLaunch, CLAUDE_NAME_ENV};

const BACKGROUND_ID: &str = "7c1d22aa";

/// コマンドを 1 回動かして、できたセッションの id。
fn made(remote: &Remote, command: &str) -> String {
    let stdout = remote.sh(command);
    match parse_remote_tmux_run(&stdout) {
        Ok(RemoteTmuxRun::Done { session: Some(id) }) => id,
        other => panic!("a session was made and its line typed: {other:?}\n{stdout}"),
    }
}

/// 打った行(`send-keys … -l <行>`)。
fn typed_lines(remote: &Remote) -> Vec<String> {
    remote.calls_of("send-keys").iter().filter_map(|c| arg_after(c, "-l").map(str::to_string)).collect()
}

/// `new-session` の `-e` の値。
fn env_args(call: &[String]) -> Vec<String> {
    call.iter().enumerate().filter(|(_, w)| *w == "-e").filter_map(|(i, _)| call.get(i + 1).cloned()).collect()
}

fn background(name: &str) -> Vec<ClaudeSession> {
    let json = format!(
        r#"[{{"kind":"background","id":"{BACKGROUND_ID}","sessionId":"{BACKGROUND_ID}-0000-4000-8000-000000000000","pid":4242,"cwd":"/srv/alice/proj","name":{},"state":"working"}}]"#,
        serde_json::to_string(name).unwrap()
    );
    parse_agents_json(&json).expect("a listed background")
}

// ---------------------------------------------------------------------------
// 名前付きの起動
// ---------------------------------------------------------------------------

#[test]
fn ac113_7_a_claude_code_made_on_the_machine_is_named_after_its_tmux_session() {
    for shell in ["/bin/sh", "/bin/bash", "/bin/zsh"] {
        let remote = Remote::with(shell, SH_PANES);
        let folder = remote.folder("notes");
        // ページから届く名前は Rust が直す(要件95 契約5)。Claude Code の名前は、直した後の tmux の名前。
        let command = remote_new_session_command("my proj:2", &folder, TmuxLaunch::Claude).expect("a command");
        let id = made(&remote, &command);
        assert_eq!(remote.show(&id, "#{session_name}"), "my-proj-2", "{shell}");
        assert!(wait_until(WAIT, || !remote.runs_of("claude").is_empty()), "{shell}: claude was started");
        let run = remote.runs_of("claude").remove(0);
        assert_eq!(run.args, s(&["--name", "my-proj-2"]), "{shell}: named after the tmux session");
        assert_eq!(run.cwd, folder, "{shell}: in the folder");
        assert_eq!(typed_lines(&remote), vec![CLAUDE_LINE.to_string()], "{shell}: the fixed line is typed, once");
        let news = remote.calls_of("new-session");
        assert_eq!(news.len(), 1, "{shell}: one new session");
        assert_eq!(env_args(&news[0]), vec![format!("{CLAUDE_NAME_ENV}=my-proj-2")], "{shell}: the name goes in the session's environment");
        assert_eq!(arg_after(&news[0], "-s"), Some("my-proj-2"), "{shell}");
        assert_eq!(arg_after(&news[0], "-c"), Some(folder.as_str()), "{shell}");
        // その環境は、このセッションだけのもの。
        assert!(remote.tmux(&["show-environment", "-t", &id]).lines().any(|l| l == "VELLIS_CLAUDE_NAME=my-proj-2"), "{shell}");
        let global = remote.tmux(&["show-environment", "-g"]);
        assert!(!global.contains(CLAUDE_NAME_ENV), "{shell}: not in the server's own environment: {global}");
    }
}

/// 名前が、シェルに読まれず、claude の引数に 1 語で届く。打つ行に名前は出ない。
fn assert_names_reach_claude_whole(panes: &str) {
    let remote = Remote::with("/bin/sh", panes);
    let folder = remote.folder("proj");
    for (i, name) in SHELL_NAMES.iter().enumerate() {
        assert_eq!(sanitize_tmux_session_name(name).as_deref(), Some(*name), "test setup: {name:?} is kept as it is");
        let before = remote.runs_of("claude").len();
        let id = made(&remote, &remote_new_session_command(name, &folder, TmuxLaunch::Claude).expect("a command"));
        assert!(wait_until(WAIT, || remote.runs_of("claude").len() > before), "{panes} {i} {name:?}: claude ran");
        let screen = remote.tmux(&["capture-pane", "-p", "-J", "-S", "-", "-t", &id]);
        assert!(screen.contains(CLAUDE_LINE), "{panes} {name:?}: the fixed line is what is typed: {screen}");
    }
    let mut got: Vec<Vec<String>> = remote.runs_of("claude").into_iter().map(|r| r.args).collect();
    let mut expected: Vec<Vec<String>> = SHELL_NAMES.iter().map(|name| s(&["--name", name])).collect();
    got.sort();
    expected.sort();
    assert_eq!(got, expected, "{panes}: each name arrives whole, as the single word after --name");
    assert_eq!(typed_lines(&remote), vec![CLAUDE_LINE.to_string(); SHELL_NAMES.len()], "{panes}: never a name in what is typed");
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(remote.pwned(), Vec::<String>::new(), "{panes}: nothing in a name was run");
}


#[test]
fn ac113_7_names_with_shell_characters_reach_claude_as_one_word_in_sh() {
    assert_names_reach_claude_whole(SH_PANES);
}

#[test]
fn ac113_7_names_with_shell_characters_reach_claude_as_one_word_in_bash() {
    assert_names_reach_claude_whole(BASH_PANES);
}

#[test]
fn ac113_7_names_with_shell_characters_reach_claude_as_one_word_in_zsh() {
    assert_names_reach_claude_whole(ZSH_PANES);
}

/// 名前は頭の `vl_name=` の行だけ。固定の本体は名前・フォルダ・起動の語によらず同じ(コマンドは 1 本のまま= 接続を増やさない)。
#[test]
fn ac113_7_the_name_is_only_in_the_head_and_the_body_is_fixed() {
    let command = |name: &str, path: &str, launch| remote_new_session_command(name, path, launch).expect("a command");
    let (head, body) = head_and_body(&command("work", "/srv/alice/notes", TmuxLaunch::Claude));
    assert!(head.contains(&"vl_name='work'".to_string()), "{head:?}");
    assert!(head.contains(&"vl_launch='claude'".to_string()), "the head still says which of the three words: {head:?}");
    assert!(body.contains("VELLIS_CLAUDE_NAME"), "the fixed body carries the environment's name");
    for other in [
        command("q'113\"$(x)", "/srv/alice/other", TmuxLaunch::Claude),
        command("work", "/srv/alice/notes", TmuxLaunch::Codex),
        command("work", "/srv/alice/notes", TmuxLaunch::Shell),
    ] {
        assert_eq!(head_and_body(&other).1, body, "the body is one fixed text");
    }
}

// ---------------------------------------------------------------------------
// 接続先の tmux の版
// ---------------------------------------------------------------------------

#[test]
fn ac113_7_the_name_is_given_only_to_a_tmux_that_takes_it() {
    let remote = Remote::new();
    remote.mark("tmux-stub", "");
    let folder = remote.folder("notes");
    let command = remote_new_session_command("vellis-2", &folder, TmuxLaunch::Claude).expect("a command");
    let named = ["tmux 3.2", "tmux 3.2a", "tmux 3.3a", "tmux 3.8", "tmux 3.8a", "tmux 3.10", "tmux next-3.6", "tmux 4.0", "tmux 10.1"];
    let bare = ["tmux 3.1c", "tmux 3.1", "tmux 3.0a", "tmux 2.9a", "tmux 2.10", "tmux 1.8", "tmux master", "tmux openbsd-7.4", "tmux", ""];
    let mut problems = Vec::new();
    for (version, with_name) in named.iter().map(|v| (*v, true)).chain(bare.iter().map(|v| (*v, false))) {
        assert_eq!(tmux_takes_client_features(version), with_name, "test setup: {version:?}: the border is this Mac's");
        remote.mark("tmux-version", &format!("{version}\n"));
        remote.forget_calls();
        remote.sh(&command);
        let news = remote.calls_of("new-session");
        assert_eq!(news.len(), 1, "{version:?}: one new session: {news:?}");
        let expected_env = if with_name { vec!["VELLIS_CLAUDE_NAME=vellis-2".to_string()] } else { Vec::new() };
        let expected_line = if with_name { CLAUDE_LINE } else { "claude" };
        if env_args(&news[0]) != expected_env || typed_lines(&remote) != vec![expected_line.to_string()] {
            problems.push(format!("{version:?}: {:?} / typed {:?}", news[0], typed_lines(&remote)));
        }
        if arg_after(&news[0], "-s") != Some("vellis-2") || arg_after(&news[0], "-c") != Some(folder.as_str()) {
            problems.push(format!("{version:?}: the name and the folder are given as before: {:?}", news[0]));
        }
    }
    assert!(problems.is_empty(), "{}", problems.join("\n"));
}

#[test]
fn ac113_7_an_older_tmux_or_one_whose_version_cannot_be_read_starts_the_bare_claude() {
    let mut remote = Remote::new();
    remote.watchdog_secs = "3";
    let folder = remote.folder("notes");
    let cases: [(&str, &str, &str); 3] =
        [("an older tmux", "tmux-version", "tmux 3.1c\n"), ("-V fails", "tmux-version-fails", ""), ("-V does not answer", "tmux-hangs", "-V")];
    for (i, (label, file, text)) in cases.into_iter().enumerate() {
        remote.mark(file, text);
        let name = format!("old-{i}");
        let id = made(&remote, &remote_new_session_command(&name, &folder, TmuxLaunch::Claude).expect("a command"));
        remote.unmark(file);
        assert_eq!(remote.show(&id, "#{session_name}"), name, "{label}: the session is made all the same");
        assert!(wait_until(WAIT, || remote.runs_of("claude").len() == i + 1), "{label}: claude was started");
        assert!(remote.runs_of("claude").iter().all(|r| r.args.is_empty()), "{label}: the bare `claude`: {:?}", remote.runs_of("claude"));
        assert!(!remote.tmux(&["show-environment", "-t", &id]).contains(CLAUDE_NAME_ENV), "{label}: no -e");
    }
}

// ---------------------------------------------------------------------------
// ほかの起動は今のまま(契約4・AC-113-6)
// ---------------------------------------------------------------------------

#[test]
fn ac113_7_shell_codex_and_claude_attach_stay_as_they_are() {
    let remote = Remote::new();
    let folder = remote.folder("notes");
    // 名前付きの Claude Code を先に作っておく(その環境がほかのセッションに漏れないこと)。
    made(&remote, &remote_new_session_command("first", &folder, TmuxLaunch::Claude).expect("a command"));
    assert!(wait_until(WAIT, || remote.runs_of("claude").len() == 1), "test setup");
    remote.forget_calls();

    let shell = made(&remote, &remote_new_session_command("term", &folder, TmuxLaunch::Shell).expect("a command"));
    assert_eq!(typed_lines(&remote), Vec::<String>::new(), "nothing is typed into a shell session");
    let codex = made(&remote, &remote_new_session_command("cdx", &folder, TmuxLaunch::Codex).expect("a command"));
    assert_eq!(typed_lines(&remote), vec!["codex".to_string()], "Codex has no way to take a name (契約4)");
    assert!(wait_until(WAIT, || !remote.runs_of("codex").is_empty()), "codex was started");
    assert_eq!(remote.runs_of("codex")[0].args, Vec::<String>::new());
    let attach = remote_background_attach_command("nightly", &folder, BACKGROUND_ID, &background("nightly")).expect("a command");
    let attached = made(&remote, &attach);
    assert!(wait_until(WAIT, || remote.runs_of("claude").len() == 2), "claude attach was started");
    assert!(remote.runs_of("claude").iter().any(|r| r.args == s(&["attach", BACKGROUND_ID])), "{:?}", remote.runs_of("claude"));

    for call in remote.calls_of("new-session") {
        assert_eq!(env_args(&call), Vec::<String>::new(), "no -e: {call:?}");
    }
    for id in [&shell, &codex, &attached] {
        assert!(!remote.tmux(&["show-environment", "-t", id]).contains(CLAUDE_NAME_ENV), "{id}: no name in its environment");
    }
}

/// 契約2・AC-113-2 のリモート: tmux の外の Background に付くと、その名前でセッションができる(重なれば -2)。
#[test]
fn ac113_7_a_background_is_attached_in_a_session_with_its_own_name() {
    let remote = Remote::new();
    let folder = remote.folder("proj");
    let sessions = background("夜間 build:1");
    let first = remote_background_attach_name(BACKGROUND_ID, &sessions, "proj", &[]);
    assert_eq!(first, "夜間-build-1");
    let id = made(&remote, &remote_background_attach_command(&first, &folder, BACKGROUND_ID, &sessions).expect("a command"));
    assert_eq!(remote.show(&id, "#{session_name}"), "夜間-build-1");
    let names = remote.session_names();
    let taken: Vec<&str> = names.iter().map(String::as_str).collect();
    let second = remote_background_attach_name(BACKGROUND_ID, &sessions, "proj", &taken);
    assert_eq!(second, "夜間-build-1-2");
    let id = made(&remote, &remote_background_attach_command(&second, &folder, BACKGROUND_ID, &sessions).expect("a command"));
    assert_eq!(remote.show(&id, "#{session_name}"), "夜間-build-1-2");
}
