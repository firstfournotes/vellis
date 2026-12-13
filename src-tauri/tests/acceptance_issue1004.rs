//! Issue #1004(2026-12-12 14:07Z のコメントで改めた直し方・2026-12-13 由谷の指示: ssh の窓の Show all は無くす)— Rust 側。
//!
//! ssh の root の窓の tmux のパネルは、いつも root の下のセッションだけを出す。`tmux_list` の ssh の root の道
//! (`list_ssh_root`。要件108)は、ページから `show_all` が来ても見ず、`build_remote_rows` に `false` を渡す。
//! 手元の root の道(`build_rows`)と Dashboard の道(`list_remote`・`build_dashboard_groups`)は今のまま。
//!
//! `list_ssh_root` は `Window`(Tauri の窓)が要るのでテストから直接は呼べない。そのため acceptance_req108.rs の配線の
//! テストと同じく、`src/commands/tmux.rs` のソースを走査して確かめる(コメントは外して見る)。
//! 純関数 `build_remote_rows` の `show_all` は残す(acceptance_req108.rs の
//! `ac108_1_show_all_lists_every_session_newest_first_with_folders_from_the_remote_home` が見る。書き換えない)。
//!
//! **実装の前に赤になる理由**: 今の `list_ssh_root` は `build_remote_rows(&read, &root_path, show_all, …)` と、ページの
//! `show_all` をそのまま渡している。
//!
//! ## 判断の記録(test-writer 2026-12-13)
//! - 固定するのは「commands/tmux.rs の `build_remote_rows(` の呼び出しは、3 つ目の引数がどれも字面の `false`」。関数の分け方
//!   (`list_ssh_root` に `show_all` の引数を残すか外すか)は縛らない。字面の `false` に縛るのは、オーケストレーターの直し方
//!   「build_remote_rows に false を渡す」のとおりで、定数に包むなどの形は取らないものとする
//! - commands/tmux.rs で `build_remote_rows` を呼ぶのはパネルの ssh の root の道だけ(Dashboard のマシンは
//!   `build_remote_dashboard_groups`)。その道が `tmux_list` から届くことは acceptance_req108.rs の
//!   `ac108_1_tmux_list_reads_the_windows_ssh_host_without_the_registration` が見ている
//! - 手元の root の道が今のまま `show_all` を `build_rows` に渡すこと(要件95 の Show all)も、守りとしてここで見る

use std::path::PathBuf;

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

/// 無いファイルは空文字(=その上のアサートが赤になる)。
fn read_source_or_empty(rel: &str) -> String {
    std::fs::read_to_string(manifest_dir().join(rel)).unwrap_or_default()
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

fn commands_tmux_code() -> String {
    strip_line_comments(&read_source_or_empty("src/commands/tmux.rs"))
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

fn squash(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace()).collect()
}

fn fn_body(code: &str, name: &str) -> String {
    let paren = format!("fn {name}(");
    let start = code.find(&paren).unwrap_or_else(|| panic!("source must define `fn {name}`"));
    let params_open = start + paren.len() - 1;
    let params_close = matching_close(code, params_open);
    let open = code[params_close..].find('{').expect("the fn has a body") + params_close;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
}

/// 括弧の中の、いちばん外側のカンマで分けた引数(空白を除いた字面)。
fn top_level_args(inside: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut depth = 0i32;
    let mut current = String::new();
    for c in inside.chars() {
        match c {
            '(' | '[' | '{' => {
                depth += 1;
                current.push(c);
            }
            ')' | ']' | '}' => {
                depth -= 1;
                current.push(c);
            }
            ',' if depth == 0 => out.push(squash(&std::mem::take(&mut current))),
            _ => current.push(c),
        }
    }
    let last = squash(&current);
    if !last.is_empty() {
        out.push(last);
    }
    out
}

/// `code` の中の `name(…)` の呼び出し(定義 `fn name(` と、名前の一部が同じ別の名前は除く)ごとの引数。
fn calls_of(code: &str, name: &str) -> Vec<Vec<String>> {
    let needle = format!("{name}(");
    let mut out = Vec::new();
    let mut search = 0;
    while let Some(rel) = code[search..].find(&needle) {
        let at = search + rel;
        search = at + needle.len();
        let before = code[..at].chars().next_back();
        if before.is_some_and(|c| c.is_alphanumeric() || c == '_') {
            continue;
        }
        if code[..at].trim_end().ends_with("fn") {
            continue;
        }
        let open = at + needle.len() - 1;
        let close = matching_close(code, open);
        out.push(top_level_args(&code[open + 1..close]));
    }
    out
}

fn has_word(text: &str, word: &str) -> bool {
    text.split(|c: char| !(c.is_alphanumeric() || c == '_')).any(|w| w == word)
}

/// A1: ssh の root の窓の行は、ページの `show_all` にかかわらず root の下のものだけ(`build_remote_rows` の `show_all` は `false`)。
#[test]
fn issue1004_the_ssh_roots_panel_rows_are_always_the_ones_under_the_root() {
    let code = commands_tmux_code();
    let calls = calls_of(&code, "build_remote_rows");
    assert!(!calls.is_empty(), "commands/tmux.rs still builds the ssh root's panel rows with build_remote_rows (要件108)");
    for args in &calls {
        assert_eq!(args.len(), 5, "build_remote_rows(read, root_path, show_all, now, clients): {args:?}");
        assert_eq!(
            args[2], "false",
            "the ssh root's panel lists only the sessions under the root, whatever show_all the page sends (#1004): {args:?}"
        );
    }
}

/// A3(守り): 手元の root の窓の Show all は今のまま(要件95)。`tmux_list` の手元の道は `show_all` を `build_rows` に渡す。
#[test]
fn issue1004_a_local_roots_panel_still_follows_show_all() {
    let code = commands_tmux_code();
    let body = fn_body(&code, "tmux_list");
    let calls = calls_of(&body, "build_rows");
    assert!(!calls.is_empty(), "tmux_list still builds a local root's rows with build_rows");
    for args in &calls {
        assert!(args.iter().any(|a| has_word(a, "show_all")), "a local root's rows still follow the page's show_all (要件95): {args:?}");
    }
}
