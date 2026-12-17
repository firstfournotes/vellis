//! 要件95(tmux のパネル)段階1 の受け入れテスト — Rust 側の純関数とソース走査(docs/requirements/req-95.md)。
//!
//! 実際の tmux と PTY を使うものは `acceptance_req95b.rs`。ここは:
//! - 純関数(AC-95-3・4・6・11・14 の値の固定): `vellis_lib::tmux` の関数と定数
//! - ソース走査(AC-95-1・2・7・9・11・12・13): menu.rs・lib.rs・commands/tmux.rs・不変
//!
//! ## implementer への契約
//! 名前と型は `docs/requirements/req-95-interfaces.md`(test-writer 決定 2026-12-05)。
//!
//! ## 判断の記録(test-writer 2026-12-05)
//! - 既定の名前の元が空(root が `/`・フォルダ名が整えると空)のときは `tmux` を既定にする(契約5 の 1 は「root のフォルダ名」としか
//!   言わない。空の名前は契約5 の 2 で作れないので、何かを入れる)
//! - `opened_where` は Vellis のクライアントが 1 つ以上なら `attached` に関係なく Here(契約4 の 3「この Vellis のタブで開いている」を
//!   優先。ほかでも開いているときの両方表示は段階1 では持たない)
//! - 最後の動きの文言は `just now` / `N min ago` / `N h ago` / `N d ago`(契約4 の 3 の例 `3 min ago` に合わせた)
//! - ホイールの行数の上限は 50 行(TS の `TMUX_WHEEL_MAX_LINES` と同じ値。xterm.js の 1 ノッチ=数行を超えるページ送りでも
//!   1 回の command で送れる上限)
//! - 5 つの command は `generate_handler!` の末尾(`web_tab_local_file` の直後)に置く: acceptance_req93b.rs が「web_tab_* 13 個は
//!   `terminal_dropped_paths` の直後」を固定しているので、その前には入れられない
//! - `attach_args` は試験用のソケット名を受ける(`socket: Option<&str>`)。本番は `None`。`-f /dev/null` は socket のあるときだけ

use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::str::FromStr;

use muda::accelerator::Accelerator;
use vellis_lib::menu::{
    panel_default_shown, panel_item_id, panel_menu_label, panel_of_item_id, MENU_NEW_TMUX_SESSION_EVENT,
    NEW_TERMINAL_TAB_ACCELERATOR, NEW_TMUX_SESSION_ACCELERATOR, NEW_TMUX_SESSION_ITEM_ID, PANEL_IDS,
};
use vellis_lib::terminal::{STRIPPED_ENV, STRIPPED_ENV_PREFIXES};
use vellis_lib::tmux::{
    attach_args, build_rows, clean_pane_title, default_tmux_session_name, folder_label, format_age, is_tmux_session_id,
    kill_session_args, launch_argv_after_create, new_session_args, opened_where, parse_list_panes, parse_list_sessions,
    path_within_root, sanitize_tmux_session_name, scroll_args, send_line_args, session_exists_message,
    session_gone_message, session_in_scope, tmux_clean_env, OpenedWhere, ScrollDirection, TmuxLaunch, TmuxPaneInfo,
    TmuxRevealTab, TmuxSessionInfo, TmuxState, LIST_PANES_FORMAT, LIST_SESSIONS_FORMAT, TITLE_MAX_CHARS, TMUX_EMPTY_IN_FOLDER_MESSAGE,
    TMUX_EMPTY_MESSAGE, TMUX_EMPTY_NAME_MESSAGE, TMUX_FALLBACK_PATHS, TMUX_INSTALL_HINT, TMUX_NOT_INSTALLED_MESSAGE,
    TMUX_REMOTE_ROOT_MESSAGE, TMUX_REVEAL_TAB_EVENT, TMUX_SCROLL_MAX_LINES,
};

// ---------------------------------------------------------------------------
// helpers(ソース走査)— acceptance_req92.rs / acceptance_req76.rs と同じ
// ---------------------------------------------------------------------------

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn repo_root() -> PathBuf {
    manifest_dir().parent().expect("src-tauri has a parent").to_path_buf()
}

/// 無いファイルは空文字(=その上のアサートが赤になる)。
fn read_source_or_empty(rel: &str) -> String {
    std::fs::read_to_string(manifest_dir().join(rel)).unwrap_or_default()
}

fn read_repo_or_empty(rel: &str) -> String {
    std::fs::read_to_string(repo_root().join(rel)).unwrap_or_default()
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

fn menu_rs_code() -> String {
    strip_line_comments(include_str!("../src/menu.rs"))
}

fn lib_rs_code() -> String {
    strip_line_comments(include_str!("../src/lib.rs"))
}

fn commands_tmux_code() -> String {
    strip_line_comments(&read_source_or_empty("src/commands/tmux.rs"))
}

fn tmux_mod_code() -> String {
    strip_line_comments(&read_source_or_empty("src/tmux/mod.rs"))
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

fn balanced_call(code: &str, start: usize) -> &str {
    let open = code[start..].find('(').expect("call must have '('") + start;
    let close = matching_close(code, open);
    &code[start..=close]
}

fn first_string_literal(s: &str) -> Option<&str> {
    let a = s.find('"')? + 1;
    let b = s[a..].find('"')? + a;
    Some(&s[a..b])
}

fn arguments(call: &str) -> Vec<&str> {
    let open = call.find('(').expect("call must have '('");
    let inner = &call[open + 1..call.len() - 1];
    inner.split(',').map(str::trim).filter(|s| !s.is_empty()).collect()
}

fn last_argument(call: &str) -> String {
    arguments(call).last().map(|s| s.to_string()).unwrap_or_default()
}

fn submenu_call_with_label<'a>(code: &'a str, label: &str) -> Option<&'a str> {
    let mut search = 0;
    while let Some(rel) = code[search..].find("Submenu::with_") {
        let start = search + rel;
        let call = balanced_call(code, start);
        search = start + "Submenu::with_".len();
        if first_string_literal(call) == Some(label) {
            return Some(call);
        }
    }
    None
}

fn submenu_item_idents(call: &str) -> Vec<&str> {
    let slice_open = call.find("&[").expect("submenu must take an item slice");
    let slice_end = matching_close(call, slice_open + 1);
    call[slice_open + 2..slice_end]
        .split(',')
        .map(|s| s.trim().trim_start_matches('&'))
        .filter(|s| !s.is_empty())
        .collect()
}

fn item_call_using<'a>(code: &'a str, kind: &str, const_name: &str) -> Option<&'a str> {
    let needle = format!("{kind}::with_id(");
    let mut search = 0;
    while let Some(rel) = code[search..].find(&needle) {
        let start = search + rel;
        search = start + needle.len();
        let preceded_by_ident = code[..start].chars().next_back().is_some_and(|c| c.is_alphanumeric() || c == '_');
        if preceded_by_ident {
            continue;
        }
        let call = balanced_call(code, start);
        if call.contains(const_name) {
            return Some(call);
        }
    }
    None
}

fn let_binding_before<'a>(code: &'a str, use_pos: usize, what: &str) -> &'a str {
    let let_pos = code[..use_pos]
        .rfind("let ")
        .unwrap_or_else(|| panic!("{what} must be used inside a let binding"));
    code[let_pos + 4..use_pos]
        .split(|c: char| c == '=' || c.is_whitespace())
        .find(|s| !s.is_empty())
        .expect("binding name after `let`")
}

fn item_binding(code: &str, kind: &str, const_name: &str) -> String {
    let call = item_call_using(code, kind, const_name).unwrap_or_else(|| panic!("menu.rs must build {kind}::with_id(… {const_name} …)"));
    let use_pos = call.as_ptr() as usize - code.as_ptr() as usize;
    let_binding_before(code, use_pos, const_name).to_string()
}

fn str_const<'a>(code: &'a str, name: &str) -> Option<&'a str> {
    let needle = format!("pub const {name}: &str = \"");
    let start = code.find(&needle)? + needle.len();
    let end = code[start..].find('"')? + start;
    Some(&code[start..end])
}

fn on_menu_event_block(code: &str) -> &str {
    let start = code.find("on_menu_event(").expect("lib.rs must call on_menu_event");
    balanced_call(code, start)
}

fn menu_arm_body<'a>(block: &'a str, needle: &str) -> &'a str {
    let pos = block
        .find(needle)
        .unwrap_or_else(|| panic!("on_menu_event must dispatch {needle}"));
    let arrow = block[pos..].find("=>").expect("match arm must have =>") + pos;
    let open = block[arrow..].find('{').expect("arm body must be a block") + arrow;
    let close = matching_close(block, open);
    &block[open..=close]
}

fn string_literals(code: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut in_str = false;
    let mut chars = code.chars();
    while let Some(c) = chars.next() {
        if in_str {
            match c {
                '\\' => {
                    cur.push(c);
                    if let Some(next) = chars.next() {
                        cur.push(next);
                    }
                }
                '"' => {
                    out.push(std::mem::take(&mut cur));
                    in_str = false;
                }
                _ => cur.push(c),
            }
        } else if c == '"' {
            in_str = true;
        }
    }
    out
}

fn generate_handler_lists(code: &str) -> Vec<Vec<String>> {
    let mut out = Vec::new();
    let mut search = 0;
    while let Some(rel) = code[search..].find("generate_handler![") {
        let start = search + rel + "generate_handler!".len();
        let end = matching_close(code, start);
        let names = code[start + 1..end]
            .split(',')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.rsplit("::").next().unwrap_or(s).to_string())
            .collect();
        out.push(names);
        search = end;
    }
    out
}

fn ts_string_const(src: &str, name: &str) -> String {
    let marker = format!("export const {name}");
    let at = src.find(&marker).unwrap_or_else(|| panic!("the TS module must `{marker}`"));
    let rest = &src[at + marker.len()..];
    let eq = rest.find('=').expect("`=` after the const name");
    let after = rest[eq + 1..].trim_start();
    let quote = after.chars().next().expect("a quoted string");
    assert!(quote == '\'' || quote == '"' || quote == '`', "{name} must be a string literal, got {after:?}");
    let body = &after[quote.len_utf8()..];
    let end = body.find(quote).expect("closing quote");
    body[..end].to_string()
}

fn squash(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace()).collect()
}

fn is_ascii_english(s: &str) -> bool {
    s.chars().all(|c| c.is_ascii() || c == '…' || c == '▸' || c == '“' || c == '”')
}

/// `#[tauri::command]` の直後の `fn <name>(` の、引数の括弧の中。
fn command_params(code: &str, name: &str) -> String {
    let needle_fn = format!("fn {name}(");
    let at = code.find(&needle_fn).unwrap_or_else(|| panic!("commands/tmux.rs must define `fn {name}(`"));
    let attr = code[..at].rfind("#[tauri::command]").expect("the fn must follow #[tauri::command]");
    assert!(
        !code[attr..at].contains("fn "),
        "{name} must be the fn right after its #[tauri::command] attribute"
    );
    let open = at + needle_fn.len() - 1;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
}

fn fn_body(code: &str, name: &str) -> String {
    let paren = format!("fn {name}(");
    let generic = format!("fn {name}<");
    let start = code.find(&paren).or_else(|| code.find(&generic)).unwrap_or_else(|| panic!("source must define `fn {name}`"));
    let params_open = code[start..].find('(').expect("fn must take parameters") + start;
    let params_close = matching_close(code, params_open);
    let open = code[params_close..].find('{').expect("fn must have a body") + params_close;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
}

fn set(items: &[&str]) -> BTreeSet<String> {
    items.iter().map(|s| s.to_string()).collect()
}

fn s(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| s.to_string()).collect()
}

fn sv(items: &[&[&str]]) -> Vec<Vec<String>> {
    items.iter().map(|i| s(i)).collect()
}

fn cargo_section_body(header: &str) -> String {
    let toml = read_source_or_empty("Cargo.toml");
    let start = toml.find(header).unwrap_or_else(|| panic!("Cargo.toml has {header}")) + header.len();
    let rest = &toml[start..];
    let end = rest.find("\n[").unwrap_or(rest.len());
    rest[..end].to_string()
}

fn cargo_section_keys(header: &str) -> BTreeSet<String> {
    cargo_section_body(header)
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with('#'))
        .filter_map(|l| l.split('=').next())
        .map(|k| k.trim().trim_matches('"').to_string())
        .collect()
}

// ---------------------------------------------------------------------------
// AC-95-6 名前(契約5 の 1・2・純関数)
// ---------------------------------------------------------------------------

#[test]
fn ac95_6_sanitize_replaces_colon_dot_whitespace_and_control_with_dash_and_trims() {
    assert_eq!(sanitize_tmux_session_name("vellis"), Some("vellis".to_string()));
    assert_eq!(sanitize_tmux_session_name("coo:2"), Some("coo-2".to_string()));
    assert_eq!(sanitize_tmux_session_name("a.b c"), Some("a-b-c".to_string()));
    assert_eq!(sanitize_tmux_session_name("  spaced  "), Some("spaced".to_string()));
    assert_eq!(sanitize_tmux_session_name("-x-"), Some("x".to_string()));
    assert_eq!(sanitize_tmux_session_name("tab\there"), Some("tab-here".to_string()));
    assert_eq!(sanitize_tmux_session_name("ctl\u{7}x"), Some("ctl-x".to_string()));
    assert_eq!(sanitize_tmux_session_name("product-vellis"), Some("product-vellis".to_string()));
    assert_eq!(sanitize_tmux_session_name("日本語"), Some("日本語".to_string()), "non-ASCII letters stay");
}

#[test]
fn ac95_6_sanitize_rejects_names_that_become_empty() {
    for raw in ["", ":::", "...", " \t ", "\u{1b}", "-", "--", ": . -"] {
        assert_eq!(sanitize_tmux_session_name(raw), None, "{raw:?} sanitizes to nothing");
    }
}

#[test]
fn ac95_6_sanitized_names_never_carry_separators_or_edge_dashes() {
    for raw in ["a:b", "x.y.z", "p q", "\u{1b}[0m", ":lead", "trail.", "--d--", "mixed: .\tone"] {
        if let Some(name) = sanitize_tmux_session_name(raw) {
            assert!(!name.is_empty());
            assert!(!name.contains([':', '.']), "{raw:?} → {name:?}");
            assert!(!name.chars().any(|c| c.is_whitespace() || c.is_control()), "{raw:?} → {name:?}");
            assert!(!name.starts_with('-') && !name.ends_with('-'), "{raw:?} → {name:?}");
        }
    }
}

#[test]
fn ac95_6_default_name_is_the_folder_name_then_dash_2_dash_3_first_free() {
    assert_eq!(default_tmux_session_name("product-vellis", &[]), "product-vellis");
    assert_eq!(default_tmux_session_name("product-vellis", &["product-vellis"]), "product-vellis-2");
    assert_eq!(default_tmux_session_name("product-vellis", &["product-vellis", "product-vellis-2"]), "product-vellis-3");
    assert_eq!(
        default_tmux_session_name("product-vellis", &["product-vellis", "product-vellis-3"]),
        "product-vellis-2",
        "the first free suffix wins"
    );
    assert_eq!(default_tmux_session_name("product-vellis", &["product-vellis-2"]), "product-vellis", "the bare name is free");
    assert_eq!(default_tmux_session_name("product-vellis", &["vellis", "coo:2"]), "product-vellis");
}

#[test]
fn ac95_6_default_name_is_sanitized_and_falls_back_to_tmux() {
    assert_eq!(default_tmux_session_name(".claude", &[]), "claude");
    assert_eq!(default_tmux_session_name("my notes", &[]), "my-notes");
    assert_eq!(default_tmux_session_name("", &[]), "tmux");
    assert_eq!(default_tmux_session_name("", &["tmux"]), "tmux-2");
    assert_eq!(default_tmux_session_name("...", &["tmux", "tmux-2"]), "tmux-3");
}

// ---------------------------------------------------------------------------
// AC-95-11・契約11 の 3 セッション ID の形
// ---------------------------------------------------------------------------

#[test]
fn ac95_11_session_ids_are_a_dollar_sign_and_digits_only() {
    for ok in ["$0", "$4", "$123"] {
        assert!(is_tmux_session_id(ok), "{ok}");
    }
    for bad in ["4", "$", "$4a", "$ 4", "", "$-1", "vellis", "$4\n", " $4", "$$4", "coo:2"] {
        assert!(!is_tmux_session_id(bad), "{bad:?}");
    }
}

// ---------------------------------------------------------------------------
// AC-95-3 範囲(契約4 の 1・純関数。tempdir とシンボリックリンクで確かめる)
// ---------------------------------------------------------------------------

struct Tree {
    _dir: tempfile::TempDir,
    /// 実際のパス(/private/var/…)。
    base: PathBuf,
    /// tempdir が返したままのパス(/var/… = macOS では /private/var へのリンク)。
    raw: PathBuf,
}

/// base/notes, base/notes/sub, base/notes-other, base/elsewhere, base/link → notes/sub, base/notes/out-link → elsewhere,
/// base/root-link → notes
fn tree() -> Tree {
    let dir = tempfile::Builder::new().prefix("req95-scope").tempdir().expect("tempdir");
    // 実際のパス(/var → /private/var)で持つ。リンクのテストは root 側を別に非正規化して確かめる。
    let raw = dir.path().to_path_buf();
    let base = raw.canonicalize().expect("canonical tempdir");
    std::fs::create_dir_all(base.join("notes/sub")).unwrap();
    std::fs::create_dir_all(base.join("notes-other")).unwrap();
    std::fs::create_dir_all(base.join("elsewhere")).unwrap();
    std::os::unix::fs::symlink(base.join("notes/sub"), base.join("link")).unwrap();
    std::os::unix::fs::symlink(base.join("elsewhere"), base.join("notes/out-link")).unwrap();
    std::os::unix::fs::symlink(base.join("notes"), base.join("root-link")).unwrap();
    Tree { _dir: dir, base, raw }
}

#[test]
fn ac95_3_root_itself_and_descendants_are_within_but_siblings_with_the_same_prefix_are_not() {
    let t = tree();
    let root = t.base.join("notes");
    assert!(path_within_root(&root, &root), "the root itself");
    assert!(path_within_root(&root, &root.join("sub")));
    assert!(path_within_root(&root, &root.join("sub/deeper/not-created")), "a folder that is gone still compares by components");
    assert!(!path_within_root(&root, &t.base.join("notes-other")), "/a/notes-other is not under /a/notes");
    assert!(!path_within_root(&root, &t.base), "the parent is outside");
    assert!(!path_within_root(&root, &t.base.join("elsewhere")));
    assert!(!path_within_root(&root, Path::new("/")));
}

#[test]
fn ac95_3_dot_dot_is_refused_even_when_it_would_resolve_inside() {
    let t = tree();
    let root = t.base.join("notes");
    assert!(!path_within_root(&root, &root.join("../notes-other")));
    assert!(!path_within_root(&root, &root.join("sub/../sub")), "`..` is refused outright (validate_terminal_cwd と同じ規則)");
    assert!(!path_within_root(&root, &t.base.join("notes-other/../notes")));
}

#[test]
fn ac95_3_symlinks_are_resolved_before_comparing_in_both_directions() {
    let t = tree();
    let root = t.base.join("notes");
    // 外のリンクが中を指す → 中
    assert!(path_within_root(&root, &t.base.join("link")), "base/link → notes/sub resolves inside");
    // 中のリンクが外を指す → 外
    assert!(!path_within_root(&root, &root.join("out-link")), "notes/out-link → elsewhere resolves outside");
    // root がリンク
    assert!(path_within_root(&t.base.join("root-link"), &root.join("sub")));
    assert!(path_within_root(&t.base.join("root-link"), &t.base.join("link")));
    // /var ↔ /private/var(macOS の tmp)のような、片方だけ実際のパスでも同じ
    let raw_root = t.raw.join("notes");
    assert!(path_within_root(&raw_root, &root.join("sub")), "{} vs {}", raw_root.display(), root.display());
    assert!(path_within_root(&root, &raw_root.join("sub")));
    assert!(!path_within_root(&raw_root, &t.base.join("notes-other")));
}

#[test]
fn ac95_3_session_is_in_scope_when_its_path_or_any_pane_path_is_under_the_root() {
    let t = tree();
    let root = t.base.join("notes");
    let outside = t.base.join("elsewhere");
    assert!(session_in_scope(&root, &root, &[]), "created in the root");
    assert!(session_in_scope(&root, &outside, &[outside.clone(), root.join("sub")]), "one pane cd'ed into the root");
    assert!(!session_in_scope(&root, &outside, &[outside.clone()]));
    assert!(!session_in_scope(&root, &t.base.join("notes-other"), &[t.base.join("notes-other")]));
    assert!(!session_in_scope(&root, &outside, &[]));
}

// ---------------------------------------------------------------------------
// AC-95-4 1 行の中身(契約4 の 3・4・純関数)
// ---------------------------------------------------------------------------

#[test]
fn ac95_4_list_formats_are_tab_separated_and_name_the_fields_the_rows_need() {
    assert_eq!(LIST_SESSIONS_FORMAT, "#{session_id}\t#{session_name}\t#{session_path}\t#{session_attached}\t#{session_activity}");
    assert_eq!(LIST_PANES_FORMAT, "#{session_id}\t#{pane_current_path}\t#{window_active}\t#{pane_active}\t#{pane_title}");
}

#[test]
fn ac95_4_parse_list_sessions_reads_the_format_and_skips_malformed_lines() {
    let out = "$4\tvellis\t/Users/t/ffn/works/product-vellis\t1\t1764900000\n\
               $7\tcoo:2\t/Users/t/coo\t0\t1764800000\n\
               garbage\n\
               $9\tbad\t/x\tone\t5\n";
    let sessions = parse_list_sessions(out);
    assert_eq!(
        sessions,
        vec![
            TmuxSessionInfo { id: "$4".into(), name: "vellis".into(), path: PathBuf::from("/Users/t/ffn/works/product-vellis"), attached: 1, activity: 1764900000 },
            TmuxSessionInfo { id: "$7".into(), name: "coo:2".into(), path: PathBuf::from("/Users/t/coo"), attached: 0, activity: 1764800000 },
        ]
    );
    assert!(parse_list_sessions("").is_empty());
}

#[test]
fn ac95_4_parse_list_panes_reads_the_format_and_keeps_tabs_in_the_title() {
    let out = "$4\t/Users/t/x\t1\t1\t✳ agent-manager\n\
               $4\t/Users/t/y\t1\t0\tzsh\n\
               $7\t/Users/t/coo\t0\t1\tt\twith\ttabs\n\
               $8\t/Users/t/z\t1\t1\n";
    let panes = parse_list_panes(out);
    assert_eq!(panes.len(), 4);
    assert_eq!(panes[0], TmuxPaneInfo { session_id: "$4".into(), current_path: PathBuf::from("/Users/t/x"), title: "✳ agent-manager".into(), active: true });
    assert_eq!(panes[1].active, false, "window active but pane not");
    assert_eq!(panes[2].title, "t\twith\ttabs", "the title is everything after the 4th tab");
    assert_eq!(panes[2].active, false, "pane active but window not");
    assert_eq!(panes[3].title, "", "an empty title is allowed");
}

#[test]
fn ac95_4_opened_where_has_three_values_and_vellis_wins() {
    assert_eq!(opened_where(0, 0), OpenedWhere::None);
    assert_eq!(opened_where(1, 0), OpenedWhere::Elsewhere);
    assert_eq!(opened_where(3, 0), OpenedWhere::Elsewhere);
    assert_eq!(opened_where(1, 1), OpenedWhere::Here);
    assert_eq!(opened_where(2, 1), OpenedWhere::Here, "open here and elsewhere shows as here");
    assert_eq!(opened_where(0, 1), OpenedWhere::Here);
    assert_eq!(serde_json::to_value(OpenedWhere::Here).unwrap(), serde_json::json!("here"));
    assert_eq!(serde_json::to_value(OpenedWhere::Elsewhere).unwrap(), serde_json::json!("elsewhere"));
    assert_eq!(serde_json::to_value(OpenedWhere::None).unwrap(), serde_json::json!("none"));
}

#[test]
fn ac95_4_pane_title_drops_control_characters_trims_and_truncates() {
    assert_eq!(clean_pane_title("✳ agent-manager"), Some("✳ agent-manager".to_string()));
    assert_eq!(clean_pane_title("a\u{7}b\u{1b}c"), Some("abc".to_string()));
    assert_eq!(clean_pane_title("  zsh \n"), Some("zsh".to_string()));
    assert_eq!(clean_pane_title(""), None);
    assert_eq!(clean_pane_title("   "), None);
    assert_eq!(clean_pane_title("\u{7}\u{1b}\t"), None);
    let long: String = "x".repeat(TITLE_MAX_CHARS + 40);
    let cut = clean_pane_title(&long).expect("something remains");
    assert!(cut.chars().count() <= TITLE_MAX_CHARS, "{} chars", cut.chars().count());
    assert!(cut.ends_with('…'), "the tail is elided: {cut:?}");
    let exact: String = "y".repeat(TITLE_MAX_CHARS);
    assert_eq!(clean_pane_title(&exact), Some(exact.clone()), "exactly the limit is kept whole");
    assert_eq!(TITLE_MAX_CHARS, 60);
}

#[test]
fn ac95_4_folder_label_is_relative_to_the_root_dot_for_the_root_and_tilde_outside() {
    let root = Path::new("/Users/t/ffn/works/product-vellis");
    let home = Path::new("/Users/t");
    assert_eq!(folder_label(Some(root), root, home), ".");
    assert_eq!(folder_label(Some(root), Path::new("/Users/t/ffn/works/product-vellis/src/lib"), home), "src/lib");
    assert_eq!(folder_label(Some(root), Path::new("/Users/t/other"), home), "~/other");
    assert_eq!(folder_label(Some(root), home, home), "~");
    assert_eq!(folder_label(Some(root), Path::new("/opt/x"), home), "/opt/x");
    assert_eq!(folder_label(Some(Path::new("/a/notes")), Path::new("/a/notes-other"), Path::new("/h")), "/a/notes-other", "no prefix match");
    assert_eq!(folder_label(Some(root), Path::new("/Users/tetsuo"), home), "/Users/tetsuo", "~ needs a path component boundary too");
}

/// reviewer P3-1(2026-12-05): root の無い窓(Dashboard)の「全部を出す」では root が無い。`.`/相対にはならず、home 基準(`~`・`~/…`)、
/// home の外は絶対パス。`Path::new("/")` を root に見せかけて `Users/t/…` のような頭の無い相対を出してはいけない。
#[test]
fn ac95_4_folder_label_without_a_root_is_from_home_or_absolute() {
    let home = Path::new("/Users/t");
    assert_eq!(folder_label(None, home, home), "~");
    assert_eq!(folder_label(None, Path::new("/Users/t/ffn/works/product-vellis"), home), "~/ffn/works/product-vellis");
    assert_eq!(folder_label(None, Path::new("/Users/t/ffn/works/product-vellis/src"), home), "~/ffn/works/product-vellis/src");
    assert_eq!(folder_label(None, Path::new("/opt/x"), home), "/opt/x");
    assert_eq!(folder_label(None, Path::new("/Users/tetsuo"), home), "/Users/tetsuo", "~ needs a path component boundary");
    assert_eq!(folder_label(None, Path::new("/"), home), "/");
    for p in ["/Users/t/a", "/opt/x", "/"] {
        let label = folder_label(None, Path::new(p), home);
        assert!(label.starts_with('~') || label.starts_with('/'), "{p}: no headless relative path like `Users/t/a`: {label:?}");
    }
}

#[test]
fn ac95_4_age_is_short_english_like_3_min_ago() {
    let now = 1_000_000;
    assert_eq!(format_age(now, now), "just now");
    assert_eq!(format_age(now, now - 59), "just now");
    assert_eq!(format_age(now, now + 100), "just now", "a clock in the future is not negative");
    assert_eq!(format_age(now, now - 60), "1 min ago");
    assert_eq!(format_age(now, now - 180), "3 min ago");
    assert_eq!(format_age(now, now - 3599), "59 min ago");
    assert_eq!(format_age(now, now - 3600), "1 h ago");
    assert_eq!(format_age(now, now - 5 * 3600), "5 h ago");
    assert_eq!(format_age(now, now - 86400), "1 d ago");
    assert_eq!(format_age(now, now - 3 * 86400 - 5), "3 d ago");
    for label in [format_age(now, now - 7), format_age(now, now - 777), format_age(now, now - 77777), format_age(now, now - 7777777)] {
        assert!(is_ascii_english(&label), "{label}");
    }
}

fn session(id: &str, name: &str, path: &Path, attached: u32, activity: i64) -> TmuxSessionInfo {
    TmuxSessionInfo { id: id.into(), name: name.into(), path: path.to_path_buf(), attached, activity }
}

fn pane(session_id: &str, path: &Path, title: &str, active: bool) -> TmuxPaneInfo {
    TmuxPaneInfo { session_id: session_id.into(), current_path: path.to_path_buf(), title: title.into(), active }
}

#[test]
fn ac95_4_rows_are_scoped_sorted_by_activity_and_carry_name_title_folder_opened_and_age() {
    let t = tree();
    let root = t.base.join("notes");
    let home = t.base.clone();
    let elsewhere = t.base.join("elsewhere");
    let sessions = vec![
        session("$1", "a-root", &root, 1, 100),
        session("$2", "b-away", &elsewhere, 0, 300),
        session("$3", "c-cd", &elsewhere, 0, 200),
    ];
    let panes = vec![
        pane("$1", &root, "zsh", true),
        pane("$1", &root.join("sub"), "vim (inactive pane)", false),
        pane("$2", &elsewhere, "", true),
        pane("$3", &root.join("sub"), "✳ work\u{7}", true),
    ];
    let now = 100 + 180;
    let no_clients = HashMap::new();

    let rows = build_rows(&sessions, &panes, Some(&root), &home, now, false, &no_clients);
    assert_eq!(rows.iter().map(|r| r.name.as_str()).collect::<Vec<_>>(), ["c-cd", "a-root"], "in scope only, newest activity first");
    let a = rows.iter().find(|r| r.id == "$1").unwrap();
    assert_eq!(a.title.as_deref(), Some("zsh"), "the active pane's title");
    assert_eq!(a.folder, ".", "the active pane's folder relative to the root");
    assert_eq!(a.opened, OpenedWhere::Elsewhere);
    assert_eq!(a.activity, 100);
    assert_eq!(a.age, "3 min ago");
    let c = rows.iter().find(|r| r.id == "$3").unwrap();
    assert_eq!(c.title.as_deref(), Some("✳ work"), "control characters dropped");
    assert_eq!(c.folder, "sub");
    assert_eq!(c.opened, OpenedWhere::None);

    let all = build_rows(&sessions, &panes, Some(&root), &home, now, true, &no_clients);
    assert_eq!(all.iter().map(|r| r.name.as_str()).collect::<Vec<_>>(), ["b-away", "c-cd", "a-root"]);
    let b = all.iter().find(|r| r.id == "$2").unwrap();
    assert_eq!(b.title, None, "an empty title is not shown");
    assert_eq!(b.folder, "~/elsewhere", "outside the root: from home");

    let mut clients = HashMap::new();
    clients.insert("$1".to_string(), 1u32);
    let rows = build_rows(&sessions, &panes, Some(&root), &home, now, false, &clients);
    assert_eq!(rows.iter().find(|r| r.id == "$1").unwrap().opened, OpenedWhere::Here);
}

/// reviewer P3-1(2026-12-05): root の無い窓。範囲の絞りは「何も root の下にない」= show_all でなければ空。show_all なら全部で、
/// フォルダは home 基準(`~/…`)・home の外は絶対パス。
#[test]
fn ac95_4_rows_without_a_root_are_empty_unless_show_all_and_then_folders_are_from_home() {
    let t = tree();
    let home = t.base.clone();
    let notes = t.base.join("notes");
    let sessions = vec![session("$1", "a", &notes, 0, 100), session("$2", "b", Path::new("/opt/x"), 0, 200)];
    let panes = vec![pane("$1", &notes.join("sub"), "zsh", true)];
    assert_eq!(build_rows(&sessions, &panes, None, &home, 300, false, &HashMap::new()), vec![], "nothing is under a missing root");
    let all = build_rows(&sessions, &panes, None, &home, 300, true, &HashMap::new());
    assert_eq!(all.iter().map(|r| r.name.as_str()).collect::<Vec<_>>(), ["b", "a"]);
    assert_eq!(all.iter().find(|r| r.id == "$1").unwrap().folder, "~/notes/sub", "from home, not `.`/`notes/sub`");
    assert_eq!(all.iter().find(|r| r.id == "$2").unwrap().folder, "/opt/x", "outside home: absolute");
    for r in &all {
        assert!(r.folder.starts_with('~') || r.folder.starts_with('/'), "{}: {:?}", r.name, r.folder);
    }
}

#[test]
fn ac95_4_rows_without_panes_fall_back_to_the_session_path_and_ties_sort_by_name() {
    let t = tree();
    let root = t.base.join("notes");
    let sessions = vec![session("$2", "beta", &root, 0, 50), session("$1", "alpha", &root, 0, 50)];
    let rows = build_rows(&sessions, &[], Some(&root), &t.base, 60, false, &HashMap::new());
    assert_eq!(rows.iter().map(|r| r.name.as_str()).collect::<Vec<_>>(), ["alpha", "beta"]);
    assert_eq!(rows[0].folder, ".", "no pane → the session's own folder");
    assert_eq!(rows[0].title, None);
}

#[test]
fn ac95_4_row_serializes_with_the_field_names_the_panel_reads() {
    let t = tree();
    let root = t.base.join("notes");
    let rows = build_rows(&[session("$4", "vellis", &root, 0, 10)], &[], Some(&root), &t.base, 10, false, &HashMap::new());
    let json = serde_json::to_value(&rows[0]).unwrap();
    let keys: BTreeSet<&str> = json.as_object().unwrap().keys().map(String::as_str).collect();
    assert_eq!(keys, ["id", "name", "title", "folder", "opened", "activity", "age"].into_iter().collect());
    assert_eq!(json["id"], "$4");
    assert_eq!(json["opened"], "none");
    assert_eq!(json["title"], serde_json::Value::Null);
}

// ---------------------------------------------------------------------------
// AC-95-7・8・11・14 tmux の引数(契約5 の 4・契約6 の 3・6・契約9 の 2・純関数)
// ---------------------------------------------------------------------------

#[test]
fn ac95_7_new_session_is_detached_prints_the_id_and_starts_in_the_root() {
    assert_eq!(
        new_session_args("vellis", Path::new("/Users/t/ffn/works/product-vellis")),
        s(&["new-session", "-d", "-P", "-F", "#{session_id}", "-s", "vellis", "-c", "/Users/t/ffn/works/product-vellis"])
    );
}

#[test]
fn ac95_7_launch_sends_the_fixed_command_literally_then_enter_and_shell_sends_nothing() {
    assert_eq!(TmuxLaunch::Shell.command_line(), None);
    assert_eq!(TmuxLaunch::Claude.command_line(), Some("claude"));
    assert_eq!(TmuxLaunch::Codex.command_line(), Some("codex"));
    // 要件113 で改めた(2026-12-14・区分=仕様の変更に合わせる。根拠= req-113.md 起案時判断 (a)・契約1・AC-113-1): 新しいセッションの
    // シェルに打つ Claude Code の語は `claude --name '<tmux のセッション名>'`。`launch_argv_after_create` はセッションの名前を受ける。
    // 前の期待= `launch_argv_after_create("$4", Claude)` が `claude` を打つ。Shell・Codex の期待は変えない(契約4)。
    // 要件113 の仕上げ 1 回目の判断 15 で改めた(2026-12-15・区分=仕様の変更に合わせる。根拠= req-113.md「ステージ1 の周回の記録」15):
    // 名前をシェルの解釈に通さない。名前は new-session の `-e VELLIS_CLAUDE_NAME=<名前>` でセッションの環境に入り、打つ行は固定の
    // `claude --name "$VELLIS_CLAUDE_NAME"`。`launch_argv_after_create` は名前を受けない(2 引数に戻す)。
    // 前の期待= `launch_argv_after_create("$4", Claude, "vellis")` が `claude --name 'vellis'` を打つ。Shell・Codex の期待は変えない。
    assert_eq!(launch_argv_after_create("$4", TmuxLaunch::Shell), Vec::<Vec<String>>::new());
    assert_eq!(
        launch_argv_after_create("$4", TmuxLaunch::Claude),
        sv(&[&["send-keys", "-t", "$4", "-l", "claude --name \"$VELLIS_CLAUDE_NAME\""], &["send-keys", "-t", "$4", "Enter"]])
    );
    assert_eq!(
        launch_argv_after_create("$4", TmuxLaunch::Codex),
        sv(&[&["send-keys", "-t", "$4", "-l", "codex"], &["send-keys", "-t", "$4", "Enter"]])
    );
    assert_eq!(send_line_args("$7", "echo hi"), sv(&[&["send-keys", "-t", "$7", "-l", "echo hi"], &["send-keys", "-t", "$7", "Enter"]]));
    // 3 値だけ(契約11 の 1): JSON は小文字
    assert_eq!(serde_json::from_str::<TmuxLaunch>("\"shell\"").unwrap(), TmuxLaunch::Shell);
    assert_eq!(serde_json::from_str::<TmuxLaunch>("\"claude\"").unwrap(), TmuxLaunch::Claude);
    assert_eq!(serde_json::from_str::<TmuxLaunch>("\"codex\"").unwrap(), TmuxLaunch::Codex);
    assert!(serde_json::from_str::<TmuxLaunch>("\"rm -rf /\"").is_err());
    assert!(serde_json::from_str::<TmuxLaunch>("\"Claude\"").is_err());
}

#[test]
fn ac95_8_attach_runs_through_the_login_shell_with_the_id_single_quoted() {
    let tmux = Path::new("/opt/homebrew/bin/tmux");
    assert_eq!(attach_args(tmux, None, "$4", false), s(&["-l", "-c", "exec '/opt/homebrew/bin/tmux' attach-session -t '$4'"]));
    assert_eq!(attach_args(tmux, None, "$4", true), s(&["-l", "-c", "exec '/opt/homebrew/bin/tmux' attach-session -d -t '$4'"]));
    assert_eq!(
        attach_args(tmux, Some("req95x"), "$12", false),
        s(&["-l", "-c", "exec '/opt/homebrew/bin/tmux' -L 'req95x' -f /dev/null attach-session -t '$12'"])
    );
    assert_eq!(
        attach_args(Path::new("/usr/local/bin/tmux"), Some("sock"), "$0", true),
        s(&["-l", "-c", "exec '/usr/local/bin/tmux' -L 'sock' -f /dev/null attach-session -d -t '$0'"])
    );
}

#[test]
fn ac95_11_kill_session_targets_the_id() {
    assert_eq!(kill_session_args("$4"), s(&["kill-session", "-t", "$4"]));
}

#[test]
fn ac95_14_scroll_args_enter_copy_mode_on_the_way_up_and_only_scroll_down_inside_copy_mode() {
    assert_eq!(TMUX_SCROLL_MAX_LINES, 50);
    assert_eq!(
        scroll_args("$4", ScrollDirection::Up, 3, false),
        sv(&[&["copy-mode", "-e", "-t", "$4"], &["send-keys", "-t", "$4", "-X", "-N", "3", "scroll-up"]])
    );
    assert_eq!(scroll_args("$4", ScrollDirection::Up, 3, true), sv(&[&["send-keys", "-t", "$4", "-X", "-N", "3", "scroll-up"]]));
    assert_eq!(scroll_args("$4", ScrollDirection::Down, 3, false), Vec::<Vec<String>>::new(), "not in copy-mode: the wheel down does nothing");
    assert_eq!(scroll_args("$4", ScrollDirection::Down, 3, true), sv(&[&["send-keys", "-t", "$4", "-X", "-N", "3", "scroll-down"]]));
    // 行数の丸め
    let capped = scroll_args("$4", ScrollDirection::Up, 10_000, true);
    assert_eq!(capped[0][5], TMUX_SCROLL_MAX_LINES.to_string());
    assert_eq!(scroll_args("$4", ScrollDirection::Up, 0, false), Vec::<Vec<String>>::new(), "0 lines: nothing");
    assert_eq!(scroll_args("$4", ScrollDirection::Down, 0, true), Vec::<Vec<String>>::new());
    assert_eq!(serde_json::from_str::<ScrollDirection>("\"up\"").unwrap(), ScrollDirection::Up);
    assert_eq!(serde_json::from_str::<ScrollDirection>("\"down\"").unwrap(), ScrollDirection::Down);
    assert!(serde_json::from_str::<ScrollDirection>("\"left\"").is_err());
}

#[test]
fn ac95_12_messages_are_fixed_english() {
    assert_eq!(TMUX_NOT_INSTALLED_MESSAGE, "tmux is not installed.");
    assert_eq!(TMUX_INSTALL_HINT, "Install it with: brew install tmux");
    assert_eq!(TMUX_REMOTE_ROOT_MESSAGE, "tmux sessions are not available for remote folders.");
    assert_eq!(TMUX_EMPTY_IN_FOLDER_MESSAGE, "No tmux sessions in this folder.");
    assert_eq!(TMUX_EMPTY_MESSAGE, "No tmux sessions.");
    assert_eq!(TMUX_EMPTY_NAME_MESSAGE, "Enter a session name.");
    assert_eq!(session_exists_message("vellis"), "A session named vellis already exists.");
    assert_eq!(session_gone_message("coo:2"), "tmux session coo:2 no longer exists.");
    assert_eq!(TMUX_FALLBACK_PATHS, ["/opt/homebrew/bin/tmux", "/usr/local/bin/tmux"]);
}

#[test]
fn ac95_12_ts_side_carries_the_same_messages() {
    let ts = read_repo_or_empty("src/lib/tmux-panel.ts");
    assert!(!ts.is_empty(), "src/lib/tmux-panel.ts exists");
    assert_eq!(ts_string_const(&ts, "TMUX_NOT_INSTALLED_MESSAGE"), TMUX_NOT_INSTALLED_MESSAGE);
    assert_eq!(ts_string_const(&ts, "TMUX_INSTALL_HINT"), TMUX_INSTALL_HINT);
    assert_eq!(ts_string_const(&ts, "TMUX_REMOTE_ROOT_MESSAGE"), TMUX_REMOTE_ROOT_MESSAGE);
    assert_eq!(ts_string_const(&ts, "TMUX_EMPTY_IN_FOLDER_MESSAGE"), TMUX_EMPTY_IN_FOLDER_MESSAGE);
    assert_eq!(ts_string_const(&ts, "TMUX_EMPTY_MESSAGE"), TMUX_EMPTY_MESSAGE);
    assert_eq!(ts_string_const(&ts, "TMUX_EMPTY_NAME_MESSAGE"), TMUX_EMPTY_NAME_MESSAGE);
    let max = ts
        .lines()
        .find(|l| l.contains("export const TMUX_WHEEL_MAX_LINES"))
        .and_then(|l| l.split('=').nth(1))
        .map(|v| v.trim().trim_end_matches(';').to_string())
        .expect("TMUX_WHEEL_MAX_LINES");
    assert_eq!(max, TMUX_SCROLL_MAX_LINES.to_string(), "the wheel's cap is the same on both sides");
}

#[test]
fn ac95_7_tmux_is_started_without_the_terminal_marks_of_vellis_itself() {
    let env = tmux_clean_env();
    let keys: BTreeSet<&str> = env.iter().map(|(k, _)| k.as_str()).collect();
    for stripped in STRIPPED_ENV {
        assert!(!keys.contains(stripped), "{stripped} is not handed to tmux");
    }
    for prefix in STRIPPED_ENV_PREFIXES {
        assert!(!keys.iter().any(|k| k.starts_with(prefix)), "{prefix}* is not handed to tmux");
    }
    assert!(keys.contains("PATH") || std::env::var_os("PATH").is_none(), "the rest of the environment stays");
}

// ---------------------------------------------------------------------------
// AC-95-1 パネルの表(Rust 側=契約21 の PANEL_IDS)
// ---------------------------------------------------------------------------

#[test]
fn ac95_1_panel_ids_gain_tmux_after_marks_and_the_menu_label_is_tmux_shown_by_default() {
    // 要件102 ステージ1 で改めた(2026-12-10 由谷承認 1・docs/requirements/req-102.md 契約1): marks と tmux の間に agents。
    assert_eq!(PANEL_IDS, ["explorer", "recent-files", "find-in-folder", "marks", "agents", "tmux"]);
    assert_eq!(panel_menu_label("tmux"), Some("tmux"));
    assert!(panel_default_shown("tmux"), "shown by default (契約1 の 1)");
    assert_eq!(panel_item_id("tmux"), "panel:tmux");
    assert_eq!(panel_of_item_id("panel:tmux"), Some("tmux"));
    // ほかの 4 行は変わらない
    assert_eq!(panel_menu_label("marks"), Some("Marks"));
    assert!(!panel_default_shown("marks"));
    assert!(panel_default_shown("explorer"));
    assert_eq!(panel_menu_label("outline"), None);
}

#[test]
fn ac95_1_view_panels_submenu_holds_tmux_after_search_and_before_the_separator() {
    let code = menu_rs_code();
    let panels = submenu_call_with_label(&code, "Panels").expect("menu.rs must build a \"Panels\" submenu");
    assert_eq!(
        submenu_item_idents(panels),
        // 要件102 ステージ1 で改めた(2026-12-10 由谷承認 1・docs/requirements/req-102.md 契約1): tmux の前に panel_agents_item。
        ["panel_explorer_item", "panel_recent_files_item", "panel_search_item", "panel_agents_item", "panel_tmux_item", "panels_sep", "reset_panel_layout_item"],
        "Panels: the fixed slice gains panel_tmux_item (Marks is still inserted at 3 when the flag is on → marks, agents, tmux)"
    );
    assert!(squash(&code).contains(&squash("let panel_tmux_item = panel_item(app, \"tmux\")")), "menu.rs must bind `let panel_tmux_item = panel_item(app, \"tmux\")?;`");
    assert!(code.contains("panels_menu.insert(&panel_item(app, \"marks\")?, 3)"), "the Marks insert index stays 3 (table order: marks, tmux)");
}

#[test]
fn ac95_1_ts_panel_table_has_the_tmux_row_last() {
    let ts = read_repo_or_empty("src/lib/layout/panel-registry.ts");
    let squashed = squash(&ts);
    assert!(
        squashed.contains(&squash("{ id: 'tmux', title: 'TMUX', defaultSide: 'right', defaultVisible: true }")),
        "panel-registry.ts must carry the tmux row (TMUX / right / shown by default / no flag)"
    );
    let marks = squashed.find("id:'marks'").expect("marks row");
    let tmux = squashed.find("id:'tmux'").expect("tmux row");
    assert!(tmux > marks, "tmux comes after the 4 rows of 要件92");
}

// ---------------------------------------------------------------------------
// AC-95-2 入口(契約2)
// ---------------------------------------------------------------------------

#[test]
fn ac95_2_constants_are_fixed_and_match_the_ts_side() {
    assert_eq!(NEW_TMUX_SESSION_ITEM_ID, "new-tmux-session");
    assert_eq!(MENU_NEW_TMUX_SESSION_EVENT, "menu_new_tmux_session");
    assert_eq!(NEW_TMUX_SESSION_ACCELERATOR, "Ctrl+Shift+T");
    let code = menu_rs_code();
    for (name, value) in [
        ("NEW_TMUX_SESSION_ITEM_ID", "new-tmux-session"),
        ("MENU_NEW_TMUX_SESSION_EVENT", "menu_new_tmux_session"),
        ("NEW_TMUX_SESSION_ACCELERATOR", "Ctrl+Shift+T"),
    ] {
        assert_eq!(str_const(&code, name), Some(value), "menu.rs must declare `pub const {name}: &str = \"{value}\"`");
    }
    let ts = read_repo_or_empty("src/lib/layout/tab-menu.ts");
    assert_eq!(ts_string_const(&ts, "MENU_NEW_TMUX_SESSION_EVENT"), MENU_NEW_TMUX_SESSION_EVENT);
}

#[test]
fn ac95_2_accelerator_parses_is_unique_in_menu_rs_and_differs_from_new_terminal_tab() {
    let acc = Accelerator::from_str(NEW_TMUX_SESSION_ACCELERATOR).unwrap_or_else(|e| panic!("'{NEW_TMUX_SESSION_ACCELERATOR}' must parse: {e:?}"));
    assert_ne!(acc, Accelerator::from_str(NEW_TERMINAL_TAB_ACCELERATOR).unwrap());
    let code = menu_rs_code();
    let same = string_literals(&code)
        .into_iter()
        .filter(|s| s.contains('+'))
        .filter_map(|s| Accelerator::from_str(&s).ok())
        .filter(|a| *a == acc)
        .count();
    assert_eq!(same, 1, "Control + Shift + T is registered exactly once in menu.rs");
}

#[test]
fn ac95_2_menu_item_carries_the_english_label_and_the_constants() {
    let code = menu_rs_code();
    let call = item_call_using(&code, "MenuItem", "NEW_TMUX_SESSION_ITEM_ID").expect("menu.rs must build MenuItem::with_id(… NEW_TMUX_SESSION_ITEM_ID …)");
    assert!(call.starts_with("MenuItem::with_id("), "a plain MenuItem: {call}");
    assert_eq!(first_string_literal(call), Some("New tmux Session"));
    assert!(squash(call).contains(",true,"), "enabled: {call}");
    assert_eq!(last_argument(call), "Some(NEW_TMUX_SESSION_ACCELERATOR)", "the accelerator is the constant: {call}");
    assert_eq!(item_binding(&code, "MenuItem", "NEW_TMUX_SESSION_ITEM_ID"), "new_tmux_session_item");
    assert_eq!(string_literals(&code).iter().filter(|s| s.as_str() == "New tmux Session").count(), 1, "one label literal");
}

#[test]
fn ac95_2_file_menu_places_new_tmux_session_right_after_new_terminal_tab() {
    let code = menu_rs_code();
    let file = submenu_call_with_label(&code, "File").expect("menu.rs must build a \"File\" submenu");
    let idents = submenu_item_idents(file);
    assert_eq!(
        idents,
        [
            "new_window_item",
            "new_tab_item",
            "duplicate_window_item",
            "new_terminal_tab_item",
            "new_tmux_session_item",
            // 要件102 ステージ1 で改めた(2026-12-10 由谷承認 2・docs/requirements/req-102.md 契約2 の 1): New tmux Session の直後に New Agent Session…。20 → 21。
            "new_agent_session_item",
            // 要件98 ステージ2 で改めた(2026-12-10 由谷承認・docs/requirements/req-98.md 契約11): New tmux Session の近く(要件102 の New Agent Session… の直後)に SSH Machines…。21 → 22。
            "ssh_machines_item",
            "web_sep",
            "open_repository_on_web_item",
            "open_file_on_web_item",
            "open_url_item",
            "new_window_sep",
            "open_file_item",
            "open_folder_item",
            "file_sep",
            "close_tab_item",
            "close_window_item",
            "close_sep",
            "save_item",
            "save_as_item",
            "save_sep",
            "print_item",
        ],
        "File: 22 entries, New tmux Session right after New Terminal Tab: {idents:?}"
    );
    for label in ["View", "Window", "Edit", "Go", "Format"] {
        if let Some(call) = submenu_call_with_label(&code, label) {
            assert!(!submenu_item_idents(call).contains(&"new_tmux_session_item"), "{label} must not hold new_tmux_session_item");
        }
    }
}

#[test]
fn ac95_2_lib_rs_dispatches_the_item_to_the_focused_window() {
    let lib = lib_rs_code();
    let block = on_menu_event_block(&lib);
    let body = menu_arm_body(block, "menu::NEW_TMUX_SESSION_ITEM_ID");
    assert!(
        squash(body).contains(&squash("menu::handle_menu_open_click(app_handle, menu::MENU_NEW_TMUX_SESSION_EVENT)")),
        "the arm emits MENU_NEW_TMUX_SESSION_EVENT to the focused window: {body}"
    );
}

// ---------------------------------------------------------------------------
// AC-95-7・11 command の形と登録(契約11・契約13)
// ---------------------------------------------------------------------------

// reviewer P2(2026-12-05)で `tmux_reveal` を足して 6 個(契約6 の 1 の前半: ほかの窓のタブで開いていればその窓を前に出す)。
// 契約14(#934・2026-12-06)で `tmux_rename_session` を足して 7 個(tmux_reveal の直後。中身の固定は acceptance_req95c.rs)。テスト名の数は残す。
const TMUX_COMMANDS: [&str; 7] = ["tmux_list", "tmux_new_session", "tmux_open", "tmux_kill_session", "tmux_scroll", "tmux_reveal", "tmux_rename_session"];

#[test]
fn ac95_11_the_six_commands_follow_web_tab_local_file_in_both_handler_lists() {
    let lists = generate_handler_lists(&lib_rs_code());
    assert_eq!(lists.len(), 2, "lib.rs builds the invoke handler twice (webdriver / not)");
    for (which, list) in [("webdriver", &lists[0]), ("default", &lists[1])] {
        for cmd in TMUX_COMMANDS {
            assert_eq!(list.iter().filter(|n| *n == cmd).count(), 1, "{which}: {cmd} registered once");
        }
        let anchor = list.iter().position(|n| n == "web_tab_local_file").expect("web_tab_local_file");
        assert_eq!(&list[anchor + 1..anchor + 1 + TMUX_COMMANDS.len()], &TMUX_COMMANDS.map(String::from), "{which}: the 6 follow web_tab_local_file in this order");
    }
    // 契約14(#934・2026-12-06): `tmux_rename_session` を足して 7 個 → 72 / 71。
    // 要件96 段階1(2026-12-06 要件側更新の承認 2): branches_* の 5 command を tmux_rename_session の直後に足して 77 / 76(中身の固定は acceptance_req96.rs)。
    // main の取り込み(2026-12-07・由谷承認): 要件94 の agents の 9 command(段階1 の 7 + 段階2 の 2)を一覧の末尾(branches_startup の直後。webdriver 版は __test_list_windows の前)に足して 86 / 85(位置の検査は変えない)。
    // 要件76 ステージ2 の main への取り込み(2026-12-10・由谷 OK のあと。main に合わせる): tmux_pane_path を要件94 の 9 command の後(一覧の末尾。webdriver 版は __test_list_windows の前)に足して 87 / 86。
    // 要件102 ステージ1 周回2 で改めた(2026-12-10 由谷承認 3): agent_panel_list・agent_panel_set_shown・agent_panel_open・agent_panel_new_session・claude_attach_open の 5 command を tmux_pane_path の直後(webdriver 版は __test_list_windows の前)に足して 92 / 91。
    // 要件103 で改めた(2026-12-10 由谷承認 2): agents_open_root・agents_root_windows・agent_root_pending の 3 command を claude_attach_open の直後(webdriver 版は __test_list_windows の前)に足して 95 / 94。
    // 要件107 で改めた(2026-12-12 由谷承認 R1): ssh の接続先を見る command `terminal_ssh_status` を両方の一覧の retain_documents の直後に 1 つ足して 97 / 96(並び・名前のほかの assert は変えない)。
    // 要件104 で改めた(2026-12-13・docs/requirements/req-104.md「要件側更新の承認」3): Usage の窓の command 3 つ(agents_open_usage・usage_limits・usage_report)を両方の一覧の agent_root_pending の直後に足して 100 / 99(並び・名前のほかの assert は変えない)。
    // 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1 (h)・契約3)。main への取り込み(2026-12-15)で要件104 に合わせた: 行を終わらせる command `agents_end_session` を両方の一覧の要件104 の 3 つ(… usage_report)の直後(webdriver 版は __test_list_windows の前)に 1 つ足して 101 / 100(並び・名前のほかの assert は変えない)。
    assert_eq!(lists[0].len(), 101, "webdriver list: 65 + 7 tmux commands + 9 agents commands (要件94) + tmux_pane_path (要件76 ステージ2) + 5 agent panel commands (要件102) + 3 agent root commands (要件103) + terminal_set_clipboard (#989) + 3 usage commands (要件104) + agents_end_session (要件110): {:?}", lists[0]);
    assert_eq!(lists[1].len(), 100, "default list: 64 + 7 tmux commands + 9 agents commands (要件94) + tmux_pane_path (要件76 ステージ2) + 5 agent panel commands (要件102) + 3 agent root commands (要件103) + terminal_set_clipboard (#989) + 3 usage commands (要件104) + agents_end_session (要件110): {:?}", lists[1]);
    assert_eq!(lists[0].last().map(String::as_str), Some("__test_list_windows"), "the webdriver helper stays last");
}

#[test]
fn ac95_11_modules_are_declared_and_the_state_is_managed() {
    let lib = lib_rs_code();
    assert!(lib.contains("pub mod tmux;"), "lib.rs declares `pub mod tmux;`");
    assert!(squash(&lib).contains(&squash(".manage(tmux::TmuxState::default())")), "lib.rs manages TmuxState");
    assert!(lib.contains("forget_owner("), "WindowEvent::Destroyed forgets the window's tmux terminals");
    let mods = strip_line_comments(&read_source_or_empty("src/commands/mod.rs"));
    assert!(mods.contains("pub mod tmux;"), "commands/mod.rs declares `pub mod tmux;`");
}

#[test]
fn ac95_11_commands_check_the_caller_and_take_no_command_strings_from_the_page() {
    let code = commands_tmux_code();
    assert!(!code.is_empty(), "src/commands/tmux.rs exists");
    for cmd in TMUX_COMMANDS {
        let params = command_params(&code, cmd);
        assert!(params.contains("window: Window") || params.contains("window:Window"), "{cmd} takes the calling Window: {params}");
        let names: Vec<String> = params
            .split(',')
            .filter_map(|p| p.split(':').next())
            .map(|n| n.trim().trim_start_matches("mut ").to_string())
            .filter(|n| !n.is_empty())
            .collect();
        for forbidden in ["command", "program", "args", "argv", "path", "keys", "cmd", "shell", "env", "text"] {
            assert!(!names.iter().any(|n| n == forbidden), "{cmd} must not take `{forbidden}` from the page: {names:?}");
        }
        let body = fn_body(&code, cmd);
        let first = body.trim_start();
        // 要件116 で改めた(2026-12-16・仕様の変更に合わせる。根拠= req-116.md 契約1・2): Agents の窓からも呼ぶ tmux_rename_session だけは、呼び出し元の
        // 確かめが `rename_caller(&window)`(文書の窓と Agents の窓)。ほかの command は今のまま `caller(&window)`。最初に確かめることは変えない。
        if cmd == "tmux_rename_session" {
            assert!(first.starts_with("let label = rename_caller(&window)?"), "{cmd} checks the caller first: {first:.80}");
        } else {
            assert!(first.starts_with("let label = caller(&window)?") || first.starts_with("caller(&window)?"), "{cmd} checks the caller first: {first:.80}");
        }
    }
    assert!(command_params(&code, "tmux_new_session").contains("launch: TmuxLaunch"), "the launch is the 3-value enum");
    assert!(command_params(&code, "tmux_new_session").contains("name: String"));
    assert!(command_params(&code, "tmux_open").contains("session: String"));
    assert!(command_params(&code, "tmux_open").contains("detach_others: bool"));
    assert!(command_params(&code, "tmux_kill_session").contains("session: String"));
    assert!(command_params(&code, "tmux_list").contains("show_all: bool"));
    assert!(command_params(&code, "tmux_scroll").contains("direction: ScrollDirection"));
    assert!(command_params(&code, "tmux_scroll").contains("lines: u32"));
    assert!(!code.contains("process::Command"), "commands/tmux.rs runs tmux only through TmuxClient / TerminalManager");
    assert!(code.contains("exempt_from_busy("), "tmux_open exempts the attach from the running count (契約7 の 3)");
    assert!(code.contains("session_gone_message("), "tmux_open answers with the fixed line when the session is gone (契約8 の 2)");
    assert!(code.contains("end_session("), "tmux_kill_session ends only a listed session (契約11 の 5)");
    // reviewer P3-1: root の無い窓を `/` で装わない(folder_label / build_rows が Option の root を受ける)
    assert!(!code.contains("Path::new(\"/\")"), "tmux_list passes None (not `/`) as the root of a rootless window (P3-1)");
}

/// reviewer P2(2026-12-05)・契約6 の 1 の前半: 「この Vellis のどこかのタブで既に開いていれば、その窓を前に出してそのタブを表にする」。
/// `tmux_reveal(session)`: 名前 → ID(完全一致)→ `TmuxState::locate` で (窓のラベル, ターミナル ID) を引き、あればその窓を
/// `set_focus` し、その窓へ `TMUX_REVEAL_TAB_EVENT`(`TmuxRevealTab { terminal_id }`)を `emit_to` して Ok(true)。無ければ Ok(false)。
/// Web 側から受けるのはセッション名だけ(契約11 の 1)。窓が実際に前に出ることは機械で辿れないので、分岐と呼ぶ名前を固定する。
#[test]
fn ac95_8_tmux_reveal_locates_the_tab_in_any_window_and_tells_that_window() {
    let code = commands_tmux_code();
    let params = command_params(&code, "tmux_reveal");
    assert!(params.contains("session: String"), "tmux_reveal takes the session name only: {params}");
    assert!(params.contains("window: Window") || params.contains("window:Window"));
    assert!(!params.contains("label") && !params.contains("terminal_id") && !params.contains("owner"), "the page does not say which window / terminal: {params}");
    let body = fn_body(&code, "tmux_reveal");
    assert!(body.contains("session_id_by_name("), "the name is resolved to the id (契約6 の 5)");
    assert!(body.contains("retain_terminals("), "terminals that have gone are dropped first (a closed tab must not be 'revealed')");
    assert!(body.contains(".locate("), "TmuxState::locate finds (owner, terminal id)");
    assert!(body.contains("set_focus("), "the window that holds the tab is brought to the front");
    assert!(body.contains("emit_to("), "… and told which terminal's tab to activate");
    assert!(body.contains("TMUX_REVEAL_TAB_EVENT"), "through the fixed event name");
    assert!(body.contains("TmuxRevealTab"), "with the fixed payload");
    assert!(body.contains("Ok(true)") && body.contains("Ok(false)"), "answers true (revealed) / false (not open anywhere): the page attaches only on false");
    assert!(!body.contains("spawn(") && !body.contains("attach_args("), "tmux_reveal never attaches");
}

#[test]
fn ac95_8_reveal_event_name_and_payload_are_fixed_on_both_sides() {
    assert_eq!(TMUX_REVEAL_TAB_EVENT, "tmux_reveal_tab");
    let ts = read_repo_or_empty("src/lib/tmux-panel.ts");
    assert_eq!(ts_string_const(&ts, "TMUX_REVEAL_TAB_EVENT"), TMUX_REVEAL_TAB_EVENT, "the TS side spells the event the same");
    let json = serde_json::to_value(TmuxRevealTab { terminal_id: 7 }).unwrap();
    assert_eq!(json, serde_json::json!({ "terminalId": 7 }), "camelCase payload the page reads");
}

/// `TmuxState::locate(session_id)`: その tmux のセッションに attach している Vellis のターミナルの (窓のラベル, ターミナル ID)。
/// 複数あれば (ラベル, ID) の小さい順で最初の 1 つ(決定的)。無ければ None。forget の後は引けない。
#[test]
fn ac95_8_tmux_state_locate_finds_the_window_and_terminal_of_a_session() {
    let state = TmuxState::default();
    assert_eq!(state.locate("$4"), None);
    state.register("vellis-2", 9, "$4");
    state.register("main", 3, "$4");
    state.register("main", 1, "$9");
    assert_eq!(state.locate("$4"), Some(("main".to_string(), 3)), "the smallest (owner, id) when several tabs hold the session");
    assert_eq!(state.locate("$9"), Some(("main".to_string(), 1)));
    assert_eq!(state.locate("$5"), None);
    assert_eq!(state.locate(""), None);
    state.forget_terminal("main", 3);
    assert_eq!(state.locate("$4"), Some(("vellis-2".to_string(), 9)), "the other window's tab remains");
    state.forget_owner("vellis-2");
    assert_eq!(state.locate("$4"), None);
    assert_eq!(state.locate("$9"), Some(("main".to_string(), 1)));
}

#[test]
fn ac95_12_nobody_touches_the_users_tmux_configuration() {
    for (label, code) in [("tmux/mod.rs", tmux_mod_code()), ("commands/tmux.rs", commands_tmux_code())] {
        assert!(!code.is_empty(), "{label} exists");
        for forbidden in ["set-option", "set-window-option", "\"set\"", "source-file"] {
            assert!(!code.contains(forbidden), "{label} does not send `{forbidden}` (契約12 の 4)");
        }
    }
    for rel in ["src/components/TmuxPanel.svelte", "src/components/TerminalView.svelte", "src/lib/tmux-panel.ts"] {
        let ts = read_repo_or_empty(rel);
        assert!(!ts.is_empty(), "{rel} exists");
        assert!(!ts.contains("set-option"), "{rel} does not carry tmux configuration");
    }
}

// ---------------------------------------------------------------------------
// AC-95-13 依存と不変(契約12)
// ---------------------------------------------------------------------------

#[test]
fn ac95_13_npm_dependencies_are_unchanged() {
    let pkg: serde_json::Value = serde_json::from_str(&read_repo_or_empty("package.json")).expect("package.json");
    let keys = |field: &str| -> BTreeSet<String> { pkg[field].as_object().expect(field).keys().cloned().collect() };
    assert_eq!(
        keys("dependencies"),
        set(&[
            "@codemirror/commands", "@codemirror/language", "@codemirror/language-data", "@codemirror/state", "@codemirror/view",
            "@lezer/highlight", "@shikijs/rehype", "@tauri-apps/api", "@tauri-apps/plugin-dialog", "@tauri-apps/plugin-opener",
            "@xterm/addon-fit", "@xterm/addon-search", "@xterm/addon-unicode11", "@xterm/addon-webgl", "@xterm/xterm",
            "mdast-util-to-markdown", "mdast-util-to-string", "mermaid", "prosemirror-commands", "prosemirror-dropcursor",
            "prosemirror-gapcursor", "prosemirror-history", "prosemirror-inputrules", "prosemirror-keymap", "prosemirror-model",
            "prosemirror-schema-list", "prosemirror-state", "prosemirror-tables", "prosemirror-transform", "prosemirror-view",
            "rehype-parse", "rehype-raw", "rehype-sanitize", "rehype-stringify", "remark-gfm", "remark-parse", "remark-rehype",
            "three", "unified", "unist-util-visit",
        ])
    );
    assert_eq!(
        keys("devDependencies"),
        set(&[
            "@sveltejs/adapter-static", "@sveltejs/kit", "@sveltejs/vite-plugin-svelte", "@tauri-apps/cli", "@testing-library/svelte",
            "@testing-library/user-event", "@types/hast", "@types/mdast", "@types/node", "@types/three", "@wdio/cli", "@wdio/globals",
            "@wdio/local-runner", "@wdio/mocha-framework", "@wdio/spec-reporter", "expect-webdriverio", "happy-dom", "jsdom", "shiki",
            "svelte", "svelte-check", "tsx", "typescript", "vite", "vitest", "webdriverio",
        ])
    );
}

#[test]
fn ac95_13_cargo_dependencies_and_lock_are_unchanged() {
    assert_eq!(
        cargo_section_keys("[dependencies]"),
        set(&[
            "async-trait", "bytes", "chrono", "clap", "dirs", "hidapi", "http", "libc", "mime_guess", "notify", "percent-encoding",
            "portable-pty", "regex", "reqwest", "russh", "russh-sftp", "security-framework", "serde", "serde_json", "sha2", "similar",
            "strsim", "tauri", "tauri-plugin-dialog", "tauri-plugin-opener", "tauri-plugin-webdriver", "tauri-plugin-window-state",
            "thiserror", "tokio", "toml", "tracing", "tracing-subscriber", "ulid",
        ])
    );
    assert_eq!(cargo_section_keys("[dev-dependencies]"), set(&["tempfile", "tauri", "muda"]));
    let lock = read_source_or_empty("Cargo.lock");
    let names: BTreeSet<&str> = lock.lines().filter_map(|l| l.strip_prefix("name = ")).map(|n| n.trim_matches('"')).collect();
    assert_eq!(names.len(), 615, "Cargo.lock has the same packages as before 要件95");
    for forbidden in ["tmux_interface", "tmux-interface", "tmux"] {
        assert!(!names.contains(forbidden), "{forbidden} is not pulled in (契約12 の 1: tmux is a system command)");
    }
}

#[test]
fn ac95_13_capabilities_csp_and_stripped_env_are_unchanged() {
    let json: serde_json::Value = serde_json::from_str(&read_source_or_empty("capabilities/default.json")).expect("capabilities/default.json");
    assert_eq!(json["windows"], serde_json::json!(["main", "vellis-*"]));
    let perms: Vec<String> = json["permissions"]
        .as_array()
        .expect("permissions")
        .iter()
        .map(|p| p.as_str().map(String::from).unwrap_or_else(|| p["identifier"].as_str().expect("identifier").to_string()))
        .collect();
    assert_eq!(
        perms,
        [
            "core:default",
            "opener:allow-open-url",
            "opener:allow-reveal-item-in-dir",
            "opener:allow-open-path",
            "dialog:default",
            "window-state:default",
            "core:window:allow-destroy",
            "core:window:allow-start-dragging",
        ]
    );
    assert!(json.get("remote").is_none());
    let conf: serde_json::Value = serde_json::from_str(&read_source_or_empty("tauri.conf.json")).expect("tauri.conf.json");
    assert_eq!(
        conf["app"]["security"]["csp"].as_str().expect("csp"),
        "default-src 'self' tauri: customprotocol: asset:; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: vellis-asset: asset: http://asset.localhost tauri: customprotocol:; font-src 'self' data:; media-src 'self' vellis-asset: asset: http://asset.localhost; frame-src 'self' vellis-asset:; connect-src 'self' ipc: http://ipc.localhost vellis-asset: asset: http://asset.localhost tauri: customprotocol:; object-src 'none'; base-uri 'self' vellis-asset:; frame-ancestors 'none'"
    );
    let plist = read_source_or_empty("Entitlements.plist");
    let keys: Vec<&str> = plist.split("<key>").skip(1).filter_map(|s| s.split("</key>").next()).collect();
    assert_eq!(keys, ["com.apple.security.cs.disable-library-validation"]);
    assert_eq!(STRIPPED_ENV.len(), 16, "契約4 of 要件76 stays: TMUX / TMUX_PANE / CLAUDECODE are still stripped");
    assert!(STRIPPED_ENV.contains(&"TMUX") && STRIPPED_ENV.contains(&"TMUX_PANE") && STRIPPED_ENV.contains(&"CLAUDECODE"));
}

#[test]
fn ac95_13_the_plain_terminal_is_untouched() {
    let terminal_cmds = strip_line_comments(&read_source_or_empty("src/commands/terminal.rs"));
    assert!(!terminal_cmds.to_lowercase().contains("tmux"), "commands/terminal.rs (New Terminal Tab) knows nothing about tmux (契約12 の 2)");
    assert!(squash(&terminal_cmds).contains(&squash("args: vec![\"-l\".to_string()]")), "terminal_spawn still starts the login shell with -l only");
    let session = strip_line_comments(&read_source_or_empty("src/terminal/session.rs"));
    let spec_start = session.find("pub struct SpawnSpec").expect("SpawnSpec");
    let spec = &session[spec_start..spec_start + matching_close(&session, session[spec_start..].find('{').unwrap() + spec_start) - spec_start + 1];
    let fields: Vec<&str> = spec
        .lines()
        .skip(1) // `pub struct SpawnSpec {` の行は欄でない
        .filter_map(|l| l.trim().strip_prefix("pub "))
        .filter(|l| !l.starts_with("struct ") && !l.starts_with("fn "))
        .filter_map(|l| l.split(':').next())
        .collect();
    assert_eq!(fields, ["program", "args", "cwd", "env", "cols", "rows"], "SpawnSpec keeps its six fields (要件76 のテストが構造体リテラルで作る)");
    let tab_content = read_repo_or_empty("src/lib/layout/tab-content.ts");
    assert!(squash(&tab_content).contains(&squash("closeConfirm: () => 'terminal'")), "the terminal kind still asks when busy");
}
