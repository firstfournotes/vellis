//! 要件134 の Rust 側の配線(ソース走査)。純関数と読み取り= acceptance_req134.rs(コンパイルに新しい名前が要るので分けた)。
//!
//! ## 配線に求める契約(test-writer の推奨)
//! - `src/background_tabs.rs` の見張りを lib.rs の `.setup(` から起動する。見張りは `tabs_reads(` で読むマシンと窓を決め、
//!   `tabs_read_interval(` の間隔で読み、`background_tabs_answer(` が Some のときだけ、その窓へ `emit_to(` で知らせる
//! - この Mac の `claude agents --json` は今の周回(`agents/state.rs` の `poll_loop`)だけが動かす。見張りは `set_tabs_shown(` で
//!   「パネルを隠していても 2 秒で」と頼む(二重に動かさない)
//! - SSH のマシンの Agents の読みは `read_ssh_root(` の 1 本だけ。控えに Background のペインも残し(`keep_background_panes(`)、
//!   パネルが読んでいるマシンでは `remote_panes_source(` の答えに従って控えを使う
//! - 選んでいるペインの読み(`REMOTE_ACTIVE_PANES_COMMAND`)は 1 か所だけ
//! - 新しい Tauri command は足さない(総数は req84・req111 などが固定している)
//! - 見張るマシンは、画面が知らせた窓の tmux のタブのマシンで決める(付いているターミナルではない。レビューの指摘1。値の振る舞い=
//!   acceptance_req134_tab_machines.rs)。画面から来た host は、`check_remote_host`(tmux_open と同じ確認)を通ってから ssh する
//!
//! ## 実装の前に赤になる理由
//! `src/background_tabs.rs` が無い(空文字として読む)・`read_ssh_root` と `poll_loop` に新しい呼び出しが無い。

use std::path::{Path, PathBuf};

fn src_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("src")
}

fn strip_line_comments(src: &str) -> String {
    src.lines()
        .map(|line| {
            let bytes = line.as_bytes();
            (0..bytes.len().saturating_sub(1))
                .find(|&i| bytes[i] == b'/' && bytes[i + 1] == b'/' && (i == 0 || bytes[i - 1] != b':'))
                .map_or(line, |i| &line[..i])
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// コメントと、ファイルの末尾の `#[cfg(test)]` を除いたコード。無いファイルは空文字(=その上のアサートが赤になる)。
fn code_of(path: &Path) -> String {
    let code = strip_line_comments(&std::fs::read_to_string(path).unwrap_or_default());
    code.split("#[cfg(test)]\nmod ").next().unwrap_or_default().to_string()
}

fn code(rel: &str) -> String {
    code_of(&src_dir().join(rel))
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
    panic!("unbalanced bracket at byte {open}");
}

fn fn_body(code: &str, name: &str) -> String {
    let start = code.find(&format!("fn {name}(")).unwrap_or_else(|| panic!("source must define `fn {name}`"));
    let params = code[start..].find('(').unwrap() + start;
    let after = matching_close(code, params);
    let open = code[after..].find('{').unwrap() + after;
    code[open + 1..matching_close(code, open)].to_string()
}

/// `name(` の呼び出しの数(`fn name(` の定義は数えない)。
fn calls(code: &str, name: &str) -> usize {
    code.matches(&format!("{name}(")).count() - code.matches(&format!("fn {name}(")).count()
}

fn all_code() -> Vec<(PathBuf, String)> {
    fn walk(dir: &Path, out: &mut Vec<(PathBuf, String)>) {
        for entry in std::fs::read_dir(dir).unwrap().flatten() {
            let path = entry.path();
            if path.is_dir() {
                walk(&path, out);
            } else if path.extension().is_some_and(|e| e == "rs") {
                out.push((path.clone(), code_of(&path)));
            }
        }
    }
    let mut out = Vec::new();
    walk(&src_dir(), &mut out);
    out
}

#[test]
fn ac134_7_the_watch_starts_with_the_app_and_tells_each_window_alone() {
    let lib = code("lib.rs");
    let setup = lib.find(".setup(").expect("lib.rs has a setup");
    assert!(lib[setup..].contains("background_tabs::"), "the watch of background_tabs.rs starts from setup");
    let watch = code("background_tabs.rs");
    for name in ["tabs_reads", "tabs_read_interval", "background_tabs_answer", "local_selected_panes", "remote_panes_source"] {
        assert!(calls(&watch, name) >= 1, "background_tabs.rs uses `{name}(` itself");
    }
    assert!(watch.contains("emit_to(") && !watch.contains(".emit("), "to the windows that asked, never to all");
    assert!(watch.matches("BACKGROUND_TABS_EVENT").count() >= 2, "the event is sent by its constant");
    assert!(watch.contains("is_focused()"), "a window counts while it has the focus");
}

#[test]
fn ac134_7_this_mac_keeps_one_agents_read_and_the_watch_only_asks_for_it_sooner() {
    let watch = code("background_tabs.rs");
    assert!(calls(&watch, "set_tabs_shown") >= 1, "the watch tells the poll loop that tabs are on show");
    for word in ["run_agents_json_list", "AGENTS_ARGS", "\"claude\""] {
        assert!(!watch.contains(word), "the watch does not run `claude agents` itself: {word}");
    }
    let body = fn_body(&code("agents/state.rs"), "poll_loop");
    assert!(body.contains(".tabs_shown()"), "poll_loop reads every 2 s while tabs are on show: {body}");
}

#[test]
fn ac134_7_a_machine_has_one_agents_read_and_it_keeps_the_background_panes() {
    let body = fn_body(&code("commands/agent_panel.rs"), "read_ssh_root");
    let keep = body.find(".keep(").expect("read_ssh_root keeps its read");
    let panes = body.find(".keep_background_panes(").expect("read_ssh_root keeps the background panes of the same run");
    assert!(panes > keep, "after the read itself (the number is settled there)");
    assert!(body.contains("remote_background_panes("), "from the output of that run");
    let watch = code("background_tabs.rs");
    assert!(calls(&watch, "read_ssh_root") >= 1, "without the panel the watch reads through the same function");
    assert!(watch.contains(".background_panes("), "and with it, from what is kept");
    assert!(!watch.contains("::REMOTE_COMMAND") && !watch.contains(" REMOTE_COMMAND"), "no second run of its own");
}

#[test]
fn ac134_7_the_selected_panes_of_a_machine_are_read_from_one_place() {
    let users: Vec<String> = all_code()
        .into_iter()
        .filter(|(_, code)| code.replace("const REMOTE_ACTIVE_PANES_COMMAND", "").contains("REMOTE_ACTIVE_PANES_COMMAND"))
        .map(|(path, _)| path.file_name().unwrap().to_string_lossy().into_owned())
        .collect();
    assert_eq!(users, vec!["background_tabs.rs".to_string()]);
    assert_eq!(code("background_tabs.rs").matches("run_remote(").count(), 1, "the panel's ssh runner, once");
}

// ===========================================================================
// レビューの指摘1: 見張るマシンは画面が知らせたタブのマシン
// ===========================================================================

#[test]
fn ac134_7_the_app_listens_for_the_machines_of_the_tabs_from_setup() {
    let lib = code("lib.rs");
    let setup = lib.find(".setup(").expect("lib.rs has a setup");
    assert!(lib[setup..].contains("background_tabs::listen_tab_machines("), "setup listens before any page reports");
    let watch = code("background_tabs.rs");
    assert!(watch.contains(".tab_machines_of("), "the watch asks for the machines of the tabs");
    for attached in [".local_tabs_of(", ".session_of(", ".remote_of("] {
        assert!(!watch.contains(attached), "never the attached terminals: {attached}");
    }
}

/// reload と窓を閉じたときに、前のページの一覧を忘れる(`TmuxState::forget_owner`)。
#[test]
fn ac134_7_a_reload_and_a_closed_window_forget_the_machines() {
    let lib = code("lib.rs");
    for from in [".on_page_load(", "WindowEvent::Destroyed"] {
        let at = lib.find(from).unwrap_or_else(|| panic!("lib.rs has {from}"));
        let open = at + lib[at..].find('{').unwrap();
        assert!(lib[open..matching_close(&lib, open)].contains("tmux.forget_owner("), "{from}");
    }
}

#[test]
fn ac134_8_a_machine_is_checked_before_any_ssh() {
    let body = fn_body(&code("background_tabs.rs"), "read_machine");
    let check = body.find("check_remote_host(").expect("read_machine checks the host as tmux_open does");
    for ssh in ["read_ssh_root(", "run_remote("] {
        let at = body.find(ssh).unwrap_or_else(|| panic!("read_machine calls {ssh}"));
        assert!(check < at, "the check comes before {ssh}");
    }
    let squashed: String = body.split_whitespace().collect();
    assert!(!squashed.contains("let_=check_remote_host("), "its answer decides");
    let watch = code("background_tabs.rs");
    for ssh in ["read_ssh_root", "run_remote"] {
        assert_eq!(calls(&watch, ssh), calls(&body, ssh), "{ssh} is called from read_machine alone");
    }
    let defined: usize = all_code().iter().map(|(_, code)| code.matches("fn check_remote_host(").count()).sum();
    assert_eq!(defined, 1, "the one check of commands/tmux.rs, not a copy");
}

/// レビュー 2 回目の指摘A: その窓にその host へ付いているターミナルがあれば読んでよい(窓の root を替えた後も)。それは見張りだけの
/// 決まりで、タブを開くときなどの確認(`check_remote_host`)はゆるめない。
#[test]
fn ac134_7_a_machine_with_an_attached_terminal_of_the_window_is_read_too() {
    let body = fn_body(&code("background_tabs.rs"), "read_machine");
    let squashed: String = body.split_whitespace().collect();
    let attached = squashed.find(".has_terminal_on(label,host)").expect("read_machine asks, for each window it reads for, for an attached terminal");
    for ssh in ["read_ssh_root(", "run_remote("] {
        assert!(attached < squashed.find(ssh).unwrap(), "before {ssh}");
    }
    let users: Vec<String> = all_code()
        .into_iter()
        .filter(|(_, code)| calls(code, "has_terminal_on") > 0)
        .map(|(path, _)| path.file_name().unwrap().to_string_lossy().into_owned())
        .collect();
    assert_eq!(users, vec!["background_tabs.rs".to_string()], "no other check is loosened by it");
}

/// 上の決まりの根拠: 付いているターミナルの控えは、確認を通って開いたものだけ。
#[test]
fn ac134_8_a_terminal_is_attached_to_a_machine_only_after_the_check() {
    let commands = code("commands/tmux.rs");
    let registering: usize = all_code().iter().map(|(_, code)| calls(code, "register_remote")).sum();
    assert_eq!(registering, 1, "kept in one place");
    assert!(fn_body(&commands, "open_remote").contains("register_remote("));
    assert_eq!(calls(&commands, "open_remote"), 1);
    let open = fn_body(&commands, "tmux_open");
    let check = open.find("check_remote_host(&host, &state, &label).await?").expect("a refused host ends tmux_open");
    assert!(check < open.find("open_remote(").expect("tmux_open opens the remote tab"));
}
