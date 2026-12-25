//! 要件96(ブランチのツリーのタブと開発版のインストール)段階1 の受け入れテスト — Rust 側の純関数とソース走査
//! (docs/requirements/req-96.md)。
//!
//! 実際の git を使うものは `acceptance_req96b.rs`、入れ替え(偽の app の束・控えのファイル・偽の gh)は `acceptance_req96c.rs`。ここは:
//! - 純関数(AC-96-3・5・6・7・10 の値の固定): `vellis_lib::branches` の関数と定数
//! - ソース走査(AC-96-1・7・10・11・12): menu.rs・lib.rs・commands/branches.rs・cli.rs・main.rs・不変
//!
//! ## implementer への契約
//! 名前と型は `docs/requirements/req-96-interfaces.md`(test-writer 決定 2026-12-06)。
//!
//! ## 判断の記録(test-writer 2026-12-06)— 同じ文書の「判断の記録」1〜15。要点:
//! - View ▸ Branches は Maximize Group の直後(22 → 23 項目・区切り線 5 のまま)
//! - 幹は origin/HEAD → origin/main → origin/master → 手元の main → 手元の master
//! - 同じ先頭のブランチどうしは親子にしない・親はいちばん近い候補
//! - gh が使えない 1 行は理由で 3 つ(無い・ログインしていない・GitHub でない)
//! - 5 つの command は `tmux_rename_session` の直後(72 / 71 → 77 / 76)

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use vellis_lib::branches::{
    build_is_stale, choose_trunk, dev_builds_for, dev_name_of_branch, fetch_args, fetch_blockers, github_repo_of,
    gh_auth_status_args, gh_pr_list_args, gh_release_download_args, gh_release_list_args, group_branches, installed_identity,
    is_installed, is_release_tag, merge_tree_supported, merged_pr_heads, open_pr_for, parse_build_info, parse_config_list,
    parse_for_each_ref, parse_gh_pr_list, parse_gh_release_list, parse_git_version, parse_release_tag, parse_timestamp,
    pick_tool_path, public_release_repo, public_releases, short_ref, sort_rows, stack_parents, validate_install_target,
    BranchRow, GhPullRequest, GhRelease, InstallTarget, InstalledBuild, RefInfo, StackInput, BRANCHES_FETCH_FAILED_MESSAGE,
    BRANCHES_FETCH_SKIPPED_MESSAGE, BRANCHES_GIT_NOT_INSTALLED_MESSAGE, BRANCHES_NOT_A_REPOSITORY_MESSAGE,
    BRANCHES_NO_MAIN_MESSAGE, BRANCHES_REMOTE_ROOT_MESSAGE, GH_FALLBACK_PATHS, GH_NOT_GITHUB_MESSAGE,
    GH_NOT_INSTALLED_MESSAGE, GH_NOT_LOGGED_IN_MESSAGE, GIT_FALLBACK_PATHS, MIN_MERGE_TREE_GIT, RELEASE_MARKS_MAX,
    SYSTEM_GIT_PATH, VELLIS_BUNDLE_ID, VELLIS_DEV_REPO, VELLIS_PUBLIC_REPO,
};
use vellis_lib::menu::{BRANCHES_ITEM_ID, MENU_BRANCHES_EVENT};

// ---------------------------------------------------------------------------
// helpers(ソース走査)— acceptance_req95.rs と同じ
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

fn main_rs_code() -> String {
    strip_line_comments(include_str!("../src/main.rs"))
}

fn cli_rs_code() -> String {
    strip_line_comments(include_str!("../src/cli.rs"))
}

fn commands_branches_code() -> String {
    strip_line_comments(&read_source_or_empty("src/commands/branches.rs"))
}

fn branches_mod_code() -> String {
    strip_line_comments(&read_source_or_empty("src/branches/mod.rs"))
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
    s.chars().all(|c| c.is_ascii() || c == '…' || c == '▸')
}

/// `#[tauri::command]` の直後の `fn <name>(` の、引数の括弧の中。
fn command_params(code: &str, name: &str) -> String {
    let needle_fn = format!("fn {name}(");
    let at = code.find(&needle_fn).unwrap_or_else(|| panic!("commands/branches.rs must define `fn {name}(`"));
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

fn param_names(params: &str) -> Vec<String> {
    params
        .split(',')
        .filter_map(|p| p.split(':').next())
        .map(|n| n.trim().trim_start_matches("mut ").to_string())
        .filter(|n| !n.is_empty())
        .collect()
}

fn set(items: &[&str]) -> BTreeSet<String> {
    items.iter().map(|s| s.to_string()).collect()
}

fn s(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| s.to_string()).collect()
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

fn sha256_hex(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    let mut h = Sha256::new();
    h.update(bytes);
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

fn release(tag: &str, name: &str, prerelease: bool, draft: bool, created: &str) -> GhRelease {
    GhRelease { tag_name: tag.into(), name: name.into(), is_prerelease: prerelease, is_draft: draft, created_at: created.into() }
}

fn r(name: &str, sha: &str, at: i64, subject: &str) -> RefInfo {
    RefInfo { name: name.into(), sha: sha.into(), committed_at: at, subject: subject.into() }
}

fn row(name: &str, base_at: i64, at: i64) -> BranchRow {
    BranchRow {
        name: name.into(),
        tip: format!("tip-{name}"),
        ahead: 1,
        behind: 0,
        base: "b".into(),
        base_subject: "s".into(),
        // 要件96 ステージ3 の既存テストの書き換え 1(2026-12-09 由谷承認): 本当の出元と取り込んだ所を足す(足すだけ)。
        origin: "b".into(),
        trunk_merges: Vec::new(),
        // 要件96 段階2 の要件側更新 3(2026-12-07 由谷承認): 先頭のコミットの件名を足す(足すだけ)。
        subject: "t".into(),
        base_committed_at: base_at,
        committed_at: at,
        merged: false,
        parent: None,
        local_only: false,
        remote_only: false,
        local_ahead: 0,
        local_behind: 0,
        pr: None,
        build: None,
        older_builds: Vec::new(),
        installed: false,
        web_url: None,
    }
}

// ---------------------------------------------------------------------------
// AC-96-3 幹の決め方(契約2 の 1・純関数)
// ---------------------------------------------------------------------------

const ALL_REFS: [&str; 6] = [
    "refs/heads/main",
    "refs/heads/master",
    "refs/heads/loop/req-96-stage1",
    "refs/remotes/origin/main",
    "refs/remotes/origin/master",
    "refs/remotes/origin/loop/req-96-stage1",
];

#[test]
fn ac96_3_origin_head_wins_when_it_points_at_a_known_ref() {
    assert_eq!(choose_trunk(Some("refs/remotes/origin/main"), &ALL_REFS), Some("refs/remotes/origin/main".to_string()));
    assert_eq!(choose_trunk(Some("refs/remotes/origin/master"), &ALL_REFS), Some("refs/remotes/origin/master".to_string()));
    // origin/HEAD が develop を指すならそれ(main より優先=契約2 の 1「origin の既定のブランチ」)
    let with_develop = ["refs/remotes/origin/develop", "refs/remotes/origin/main", "refs/heads/main"];
    assert_eq!(choose_trunk(Some("refs/remotes/origin/develop"), &with_develop), Some("refs/remotes/origin/develop".to_string()));
}

#[test]
fn ac96_3_without_origin_head_origin_main_then_origin_master_then_local_main_then_local_master() {
    assert_eq!(choose_trunk(None, &ALL_REFS), Some("refs/remotes/origin/main".to_string()));
    let no_origin_main = ["refs/heads/main", "refs/remotes/origin/master", "refs/remotes/origin/x"];
    assert_eq!(choose_trunk(None, &no_origin_main), Some("refs/remotes/origin/master".to_string()));
    let local_only = ["refs/heads/main", "refs/heads/master", "refs/heads/x"];
    assert_eq!(choose_trunk(None, &local_only), Some("refs/heads/main".to_string()));
    let master_only = ["refs/heads/master", "refs/heads/x"];
    assert_eq!(choose_trunk(None, &master_only), Some("refs/heads/master".to_string()));
    // 判断 2: remote があっても main / master が無ければ手元に落とす
    let remote_without_main = ["refs/remotes/origin/feature", "refs/heads/main"];
    assert_eq!(choose_trunk(None, &remote_without_main), Some("refs/heads/main".to_string()));
}

#[test]
fn ac96_3_a_dangling_origin_head_or_no_main_at_all_gives_none() {
    // origin/HEAD の指す先が無い(prune で消えた)→ 次の候補へ
    assert_eq!(choose_trunk(Some("refs/remotes/origin/gone"), &ALL_REFS), Some("refs/remotes/origin/main".to_string()));
    assert_eq!(choose_trunk(None, &["refs/heads/feature", "refs/remotes/origin/feature"]), None);
    assert_eq!(choose_trunk(None, &[]), None);
    assert_eq!(choose_trunk(Some("refs/remotes/origin/main"), &[]), None, "a target that is not listed is not trusted");
    // 名前の部分一致で取らない
    assert_eq!(choose_trunk(None, &["refs/heads/main-old", "refs/heads/mainline", "refs/remotes/origin/main2"]), None);
}

#[test]
fn ac96_3_short_ref_drops_the_prefixes() {
    assert_eq!(short_ref("refs/remotes/origin/main"), "main");
    assert_eq!(short_ref("refs/remotes/origin/loop/req-96-stage1"), "loop/req-96-stage1");
    assert_eq!(short_ref("refs/heads/loop/req-96-stage1"), "loop/req-96-stage1");
    assert_eq!(short_ref("refs/tags/v0.7.11"), "v0.7.11");
    assert_eq!(short_ref("main"), "main");
}

// ---------------------------------------------------------------------------
// 契約2 の 2 ref の読み方・まとめ方(純関数)
// ---------------------------------------------------------------------------

#[test]
fn ac96_4_parse_for_each_ref_reads_nul_separated_fields_and_skips_malformed_lines() {
    let out = "refs/heads/main\0aaaa\01764900000\0main subject\n\
               refs/remotes/origin/loop/x\0bbbb\01764800000\0with\ttab and \0 nul-free subject\n\
               garbage line\n\
               refs/heads/bad\0cccc\0notanumber\0x\n\
               refs/tags/v0.7.11\0dddd\01764700000\0\n";
    let refs = parse_for_each_ref(out);
    assert_eq!(refs.len(), 3, "{refs:?}");
    assert_eq!(refs[0], r("refs/heads/main", "aaaa", 1764900000, "main subject"));
    assert_eq!(refs[1].name, "refs/remotes/origin/loop/x");
    assert_eq!(refs[1].subject, "with\ttab and \0 nul-free subject", "the subject is everything after the 3rd NUL");
    assert_eq!(refs[2], r("refs/tags/v0.7.11", "dddd", 1764700000, ""), "an empty subject is allowed");
    assert!(parse_for_each_ref("").is_empty());
}

#[test]
fn ac96_4_group_branches_merges_local_and_remote_of_the_same_name_and_drops_head_and_the_trunk() {
    let refs = vec![
        r("refs/heads/main", "m1", 10, ""),
        r("refs/remotes/origin/main", "m1", 10, ""),
        r("refs/remotes/origin/HEAD", "m1", 10, ""),
        r("refs/heads/loop/a", "a-local", 30, ""),
        r("refs/remotes/origin/loop/a", "a-remote", 20, ""),
        r("refs/remotes/origin/loop/b", "b", 40, ""),
        r("refs/heads/local-only", "l", 50, ""),
        r("refs/tags/v0.7.11", "t", 5, ""),
        r("refs/remotes/upstream/loop/c", "c", 60, ""),
    ];
    let groups = group_branches(&refs, "refs/remotes/origin/main");
    let names: Vec<&str> = groups.iter().map(|g| g.name.as_str()).collect();
    assert_eq!(names, ["local-only", "loop/a", "loop/b"], "sorted by name; HEAD, the trunk, tags and other remotes are not branches here");
    let a = groups.iter().find(|g| g.name == "loop/a").unwrap();
    assert_eq!(a.local.as_ref().map(|x| x.sha.as_str()), Some("a-local"));
    assert_eq!(a.remote.as_ref().map(|x| x.sha.as_str()), Some("a-remote"));
    let b = groups.iter().find(|g| g.name == "loop/b").unwrap();
    assert!(b.local.is_none() && b.remote.is_some(), "remote only");
    let l = groups.iter().find(|g| g.name == "local-only").unwrap();
    assert!(l.local.is_some() && l.remote.is_none(), "local only");
    // 幹が手元の main のときは手元の main も除く
    let groups = group_branches(&refs, "refs/heads/main");
    assert!(!groups.iter().any(|g| g.name == "main"));
}

// ---------------------------------------------------------------------------
// AC-96-5 積み重なり(契約2 の 5・純関数)
// ---------------------------------------------------------------------------

/// 試験用の DAG: main ← s3b ← s4 ← s5、main ← other。merged3b は s3b と同じ先頭だが幹に入っている。
fn ancestor_oracle() -> impl Fn(&str, &str) -> bool {
    // (祖先, 子孫) の対。自分自身も祖先。
    let pairs: BTreeSet<(&'static str, &'static str)> = [
        ("s3b", "s4"),
        ("s3b", "s5"),
        ("s4", "s5"),
        ("s3b", "s3b"),
        ("s4", "s4"),
        ("s5", "s5"),
        ("other", "other"),
        ("twin", "twin"),
    ]
    .into_iter()
    .collect();
    move |a: &str, b: &str| pairs.contains(&(a, b)) || a == b
}

fn input(name: &str, tip: &str, merged: bool) -> StackInput {
    StackInput { name: name.into(), tip: tip.into(), merged }
}

#[test]
fn ac96_5_a_branch_on_top_of_another_hangs_from_the_nearest_one() {
    let is_ancestor = ancestor_oracle();
    let branches = vec![
        input("loop/req-92-stage3b", "s3b", false),
        input("loop/req-92-stage4", "s4", false),
        input("loop/req-92-stage5", "s5", false),
        input("docs/other", "other", false),
    ];
    let parents = stack_parents(&branches, &is_ancestor);
    assert_eq!(
        parents,
        vec![None, Some("loop/req-92-stage3b".to_string()), Some("loop/req-92-stage4".to_string()), None],
        "stage4 hangs from stage3b, stage5 from the nearest (stage4, not stage3b)"
    );
}

#[test]
fn ac96_5_a_branch_already_in_the_trunk_is_never_a_parent() {
    let is_ancestor = ancestor_oracle();
    let branches = vec![
        input("loop/req-92-stage3b", "s3b", true),
        input("loop/req-92-stage4", "s4", false),
        input("loop/req-92-stage5", "s5", false),
    ];
    let parents = stack_parents(&branches, &is_ancestor);
    assert_eq!(parents, vec![None, None, Some("loop/req-92-stage4".to_string())], "a merged stage3b is skipped; stage4 comes from the trunk");
    // 全部マージ済みなら誰も親にならない
    let all_merged = vec![input("a", "s3b", true), input("b", "s4", true)];
    assert_eq!(stack_parents(&all_merged, &is_ancestor), vec![None, None]);
}

#[test]
fn ac96_5_branches_with_the_same_tip_are_siblings_and_the_order_of_the_input_does_not_matter() {
    let is_ancestor = ancestor_oracle();
    let same_tip = vec![input("x", "twin", false), input("y", "twin", false)];
    assert_eq!(stack_parents(&same_tip, &is_ancestor), vec![None, None], "判断 3: identical tips are not stacked (no cycle)");
    let reversed = vec![input("s5", "s5", false), input("s3b", "s3b", false), input("s4", "s4", false)];
    assert_eq!(stack_parents(&reversed, &is_ancestor), vec![Some("s4".to_string()), None, Some("s3b".to_string())]);
    assert_eq!(stack_parents(&[], &is_ancestor), Vec::<Option<String>>::new());
}

// ---------------------------------------------------------------------------
// 契約2 の 6 並び(純関数)
// ---------------------------------------------------------------------------

#[test]
fn ac96_4_sort_rows_puts_the_newest_fork_point_first_then_the_newest_commit_then_the_name() {
    let mut rows = vec![row("old-fork", 100, 900), row("new-fork-older-commit", 300, 400), row("new-fork-newer-commit", 300, 500), row("b-same", 200, 200), row("a-same", 200, 200)];
    sort_rows(&mut rows);
    let names: Vec<&str> = rows.iter().map(|r| r.name.as_str()).collect();
    assert_eq!(names, ["new-fork-newer-commit", "new-fork-older-commit", "a-same", "b-same", "old-fork"]);
}

// ---------------------------------------------------------------------------
// AC-96-6 開発版の名前の対応(契約3 の 3〜5・純関数)
// ---------------------------------------------------------------------------

#[test]
fn ac96_6_the_dev_name_is_the_last_segment_of_the_branch_name() {
    assert_eq!(dev_name_of_branch("loop/req-96-stage1"), "req-96-stage1");
    assert_eq!(dev_name_of_branch("loop/issue-939"), "issue-939");
    assert_eq!(dev_name_of_branch("docs/req94-agent-dashboard"), "req94-agent-dashboard");
    assert_eq!(dev_name_of_branch("a/b/c"), "c");
    assert_eq!(dev_name_of_branch("main"), "main");
    assert_eq!(dev_name_of_branch(""), "");
}

const RELEASE_LIST_JSON: &str = r#"[
  {"tagName":"dev/req-96-stage1/2","name":"dev-req-96-stage1 #2（2026-12-07 09:00 JST）","isPrerelease":true,"isDraft":false,"createdAt":"2026-12-07T00:00:00Z"},
  {"tagName":"dev/req-96-stage1/10","name":"dev-req-96-stage1 #10（2026-12-09 09:00 JST）","isPrerelease":true,"isDraft":false,"createdAt":"2026-12-09T00:00:00Z"},
  {"tagName":"dev/req-96-stage1/9","name":"dev-req-96-stage1 #9（2026-12-08 09:00 JST）","isPrerelease":true,"isDraft":false,"createdAt":"2026-12-08T00:00:00Z"},
  {"tagName":"dev/req-96-stage1/11","name":"draft","isPrerelease":true,"isDraft":true,"createdAt":"2026-12-10T00:00:00Z"},
  {"tagName":"dev/req-96-stage1/12","name":"not a prerelease","isPrerelease":false,"isDraft":false,"createdAt":"2026-12-10T00:00:00Z"},
  {"tagName":"dev/req-96-stage10/1","name":"dev-req-96-stage10 #1（2026-12-07 09:00 JST）","isPrerelease":true,"isDraft":false,"createdAt":"2026-12-07T00:00:00Z"},
  {"tagName":"dev/issue-939/2","name":"dev-issue-939 #2（2026-12-06 14:45 JST）","isPrerelease":true,"isDraft":false,"createdAt":"2026-12-06T05:45:00Z"},
  {"tagName":"v0.7.11","name":"v0.7.11","isPrerelease":false,"isDraft":false,"createdAt":"2026-12-05T00:00:00Z"},
  {"tagName":"v0.7.9","name":"v0.7.9","isPrerelease":false,"isDraft":false,"createdAt":"2026-12-01T00:00:00Z"},
  {"tagName":"v0.7.10","name":"v0.7.10","isPrerelease":false,"isDraft":false,"createdAt":"2026-12-03T00:00:00Z"},
  {"tagName":"v0.8.0","name":"v0.8.0 (pre)","isPrerelease":true,"isDraft":false,"createdAt":"2026-12-06T00:00:00Z"},
  {"tagName":"v1.0","name":"not a release tag","isPrerelease":false,"isDraft":false,"createdAt":"2026-12-06T00:00:00Z"}
]"#;

#[test]
fn ac96_6_gh_release_list_json_is_read_with_its_camel_case_fields() {
    let releases = parse_gh_release_list(RELEASE_LIST_JSON).expect("parses");
    assert_eq!(releases.len(), 12);
    assert_eq!(releases[1], release("dev/req-96-stage1/10", "dev-req-96-stage1 #10（2026-12-09 09:00 JST）", true, false, "2026-12-09T00:00:00Z"));
    assert!(parse_gh_release_list("not json").is_err());
    assert!(parse_gh_release_list("{}").is_err(), "a list is expected");
    assert_eq!(parse_gh_release_list("[]").unwrap(), vec![]);
}

#[test]
fn ac96_6_dev_builds_of_a_name_are_the_prereleases_of_dev_name_n_newest_n_first_compared_as_numbers() {
    let releases = parse_gh_release_list(RELEASE_LIST_JSON).unwrap();
    let builds: Vec<&str> = dev_builds_for("req-96-stage1", &releases).iter().map(|b| b.tag_name.as_str()).collect();
    assert_eq!(builds, ["dev/req-96-stage1/10", "dev/req-96-stage1/9", "dev/req-96-stage1/2"], "10 > 9 > 2 (numeric, not lexical); drafts and non-prereleases are out");
    assert_eq!(dev_builds_for("req-96-stage10", &releases).len(), 1, "req-96-stage1 is not a prefix match of req-96-stage10");
    assert_eq!(dev_builds_for("issue-939", &releases)[0].name, "dev-issue-939 #2（2026-12-06 14:45 JST）");
    assert!(dev_builds_for("req-96", &releases).is_empty(), "no prefix match");
    assert!(dev_builds_for("", &releases).is_empty());
    assert!(dev_builds_for("main", &releases).is_empty());
}

#[test]
fn ac96_6_public_releases_are_v_x_y_z_and_not_prereleases_newest_version_first() {
    let releases = parse_gh_release_list(RELEASE_LIST_JSON).unwrap();
    let tags: Vec<&str> = public_releases(&releases).iter().map(|b| b.tag_name.as_str()).collect();
    assert_eq!(tags, ["v0.7.11", "v0.7.10", "v0.7.9"], "v0.8.0 is a prerelease; v1.0 is not the form; order is by version numbers (10 > 9)");
    for ok in ["v0.7.11", "v1.0.0", "v10.20.30"] {
        assert!(is_release_tag(ok), "{ok}");
    }
    for bad in ["0.7.11", "v1.0", "v0.7.11-rc1", "dev/x/1", "v0.7.11 ", "V0.7.11", "", "v0.7.11.1"] {
        assert!(!is_release_tag(bad), "{bad:?}");
    }
    assert_eq!(parse_release_tag("v0.7.11"), Some((0, 7, 11)));
    assert_eq!(parse_release_tag("v1.0"), None);
}

#[test]
fn ac96_6_timestamps_and_the_stale_mark() {
    assert_eq!(parse_timestamp("2026-12-06T05:45:00Z"), Some(1796535900));
    assert_eq!(parse_timestamp("2026-12-06T14:45:00+09:00"), Some(1796535900), "the same instant in JST");
    assert_eq!(parse_timestamp("yesterday"), None);
    assert_eq!(parse_timestamp(""), None);
    // 開発版が出た後にコミットが足された(先頭の方が新しい)→ 古い印
    assert!(build_is_stale(1796535900, 1796535901));
    assert!(!build_is_stale(1796535900, 1796535900));
    assert!(!build_is_stale(1796535900, 1796535000));
}

#[test]
fn ac96_6_the_installed_build_is_read_from_print_build_info_and_compared_by_identity() {
    let dev = parse_build_info(r#"{"version":"0.7.11","buildNumber":"abc","buildTime":"2026-12-06 14:45 JST","buildName":"dev-issue-939 #2（2026-12-06 14:45 JST）","channel":"preview","flags":{}}"#)
        .expect("parses");
    assert_eq!(dev, InstalledBuild { build_name: "dev-issue-939 #2（2026-12-06 14:45 JST）".into(), version: "0.7.11".into(), channel: "preview".into() });
    assert_eq!(installed_identity(&dev), "dev-issue-939 #2（2026-12-06 14:45 JST）");
    let release = parse_build_info(r#"{"version":"0.7.11","buildNumber":"abc","buildTime":"t","buildName":"","channel":"release","flags":{}}"#).unwrap();
    assert_eq!(installed_identity(&release), "v0.7.11", "a public build has no name: its tag");
    let old = parse_build_info(r#"{"version":"0.6.0","buildNumber":"abc","buildTime":"t","channel":"release"}"#).expect("buildName may be missing on older builds");
    assert_eq!(old.build_name, "");
    assert_eq!(installed_identity(&old), "v0.6.0");
    assert_eq!(parse_build_info("garbage"), None);
    assert_eq!(parse_build_info(r#"{"buildName":"x"}"#), None, "version is required");

    assert!(is_installed(&dev, "dev-issue-939 #2（2026-12-06 14:45 JST）"));
    assert!(!is_installed(&dev, "dev-issue-939 #3（2026-12-07 10:00 JST）"));
    assert!(!is_installed(&dev, "v0.7.11"), "a preview build is not the public release of the same version");
    assert!(is_installed(&release, "v0.7.11"));
    assert!(!is_installed(&release, "v0.7.10"));
}

#[test]
fn ac96_10_install_targets_are_accepted_only_when_the_tag_is_listed_and_has_the_right_form() {
    let releases = parse_gh_release_list(RELEASE_LIST_JSON).unwrap();
    let dev: Vec<GhRelease> = dev_builds_for("req-96-stage1", &releases).into_iter().cloned().collect();
    let public: Vec<GhRelease> = public_releases(&releases).into_iter().cloned().collect();
    assert_eq!(
        validate_install_target(&InstallTarget::Dev { tag: "dev/req-96-stage1/10".into() }, &dev, &public),
        Ok("dev-req-96-stage1 #10（2026-12-09 09:00 JST）".to_string()),
        "a dev build's identity is the release name (= buildName)"
    );
    assert_eq!(validate_install_target(&InstallTarget::Release { tag: "v0.7.10".into() }, &dev, &public), Ok("v0.7.10".to_string()));
    for bad in ["dev/req-96-stage1/11", "dev/req-96-stage1/12", "dev/other/1", "v0.7.10", "", "dev/req-96-stage1/10; rm -rf /", "../x"] {
        assert!(validate_install_target(&InstallTarget::Dev { tag: bad.into() }, &dev, &public).is_err(), "dev {bad:?} is refused");
    }
    for bad in ["v0.8.0", "v1.0", "dev/req-96-stage1/10", "0.7.10", "", "v0.7.10\n"] {
        assert!(validate_install_target(&InstallTarget::Release { tag: bad.into() }, &dev, &public).is_err(), "release {bad:?} is refused");
    }
    // JSON の形(Web から来る): kind と tag だけ
    assert_eq!(serde_json::from_str::<InstallTarget>(r#"{"kind":"dev","tag":"dev/x/1"}"#).unwrap(), InstallTarget::Dev { tag: "dev/x/1".into() });
    assert_eq!(serde_json::from_str::<InstallTarget>(r#"{"kind":"release","tag":"v0.7.10"}"#).unwrap(), InstallTarget::Release { tag: "v0.7.10".into() });
    assert!(serde_json::from_str::<InstallTarget>(r#"{"kind":"path","tag":"/tmp/x.dmg"}"#).is_err());
    assert!(serde_json::from_str::<InstallTarget>(r#"{"kind":"dev","url":"https://x"}"#).is_err());
}

#[test]
fn ac96_8_public_release_installs_are_offered_for_the_vellis_repositories_only() {
    assert_eq!(VELLIS_DEV_REPO, "firstfournotes/product-vellis");
    assert_eq!(VELLIS_PUBLIC_REPO, "firstfournotes/vellis");
    assert_eq!(VELLIS_BUNDLE_ID, "com.tetsuo.vellis");
    assert_eq!(public_release_repo("firstfournotes/product-vellis"), Some("firstfournotes/vellis"));
    assert_eq!(public_release_repo("firstfournotes/vellis"), Some("firstfournotes/vellis"));
    assert_eq!(public_release_repo("someone/else"), None);
    assert_eq!(public_release_repo(""), None);
    assert_eq!(github_repo_of("https://github.com/firstfournotes/product-vellis"), Some("firstfournotes/product-vellis".to_string()));
    assert_eq!(github_repo_of("https://github.com/o/r/"), Some("o/r".to_string()));
    assert_eq!(github_repo_of("https://gitlab.com/o/r"), None, "not GitHub");
    assert_eq!(github_repo_of("https://github.com/o"), None);
    assert_eq!(github_repo_of("not a url"), None);
}

// ---------------------------------------------------------------------------
// 契約3 の 2 PR(純関数)
// ---------------------------------------------------------------------------

const PR_LIST_JSON: &str = r#"[
  {"number":950,"headRefName":"loop/req-96-stage1","headRefOid":"aaaa","state":"OPEN","url":"https://github.com/firstfournotes/product-vellis/pull/950"},
  {"number":945,"headRefName":"loop/req-92-stage3b","headRefOid":"3b3b","state":"MERGED","url":"https://github.com/firstfournotes/product-vellis/pull/945"},
  {"number":946,"headRefName":"loop/req-92-stage4","headRefOid":"4444","state":"MERGED","url":"https://github.com/firstfournotes/product-vellis/pull/946"},
  {"number":900,"headRefName":"loop/req-96-stage1","headRefOid":"old1","state":"CLOSED","url":"https://github.com/firstfournotes/product-vellis/pull/900"},
  {"number":951,"headRefName":"loop/req-96-stage1","headRefOid":"aaaa","state":"OPEN","url":"https://github.com/firstfournotes/product-vellis/pull/951"}
]"#;

#[test]
fn ac96_8_pr_list_json_gives_the_open_pr_of_a_branch_and_the_heads_of_merged_prs() {
    let prs = parse_gh_pr_list(PR_LIST_JSON).expect("parses");
    assert_eq!(prs.len(), 5);
    assert_eq!(prs[0], GhPullRequest { number: 950, head_ref_name: "loop/req-96-stage1".into(), head_ref_oid: "aaaa".into(), state: "OPEN".into(), url: "https://github.com/firstfournotes/product-vellis/pull/950".into() });
    assert_eq!(open_pr_for("loop/req-96-stage1", &prs).map(|p| p.number), Some(950), "the open one with the smallest number");
    assert_eq!(open_pr_for("loop/req-92-stage4", &prs), None, "merged is not open");
    assert_eq!(open_pr_for("loop/req-96", &prs), None, "no prefix match");
    assert_eq!(merged_pr_heads(&prs), set(&["3b3b", "4444"]));
    assert!(parse_gh_pr_list("nope").is_err());
}

// ---------------------------------------------------------------------------
// AC-96-7 文言・fetch の引数(契約4・契約8 の 2・純関数)
// ---------------------------------------------------------------------------

#[test]
fn ac96_7_messages_are_fixed_english() {
    assert_eq!(BRANCHES_NO_MAIN_MESSAGE, "No main branch was found.");
    assert_eq!(BRANCHES_FETCH_FAILED_MESSAGE, "Could not fetch from origin. Showing local information.");
    assert_eq!(BRANCHES_FETCH_SKIPPED_MESSAGE, "Fetch was skipped because this repository sets its own commands.");
    assert_eq!(BRANCHES_GIT_NOT_INSTALLED_MESSAGE, "git is not installed.");
    assert_eq!(BRANCHES_NOT_A_REPOSITORY_MESSAGE, "This folder is not a git repository.");
    assert_eq!(BRANCHES_REMOTE_ROOT_MESSAGE, "Branches are not available for remote folders.");
    assert_eq!(GH_NOT_INSTALLED_MESSAGE, "gh is not installed. Pull requests and builds are not shown.");
    assert_eq!(GH_NOT_LOGGED_IN_MESSAGE, "gh is not logged in. Pull requests and builds are not shown.");
    assert_eq!(GH_NOT_GITHUB_MESSAGE, "The remote is not on GitHub. Pull requests and builds are not shown.");
    for m in [
        BRANCHES_NO_MAIN_MESSAGE, BRANCHES_FETCH_FAILED_MESSAGE, BRANCHES_FETCH_SKIPPED_MESSAGE, BRANCHES_GIT_NOT_INSTALLED_MESSAGE,
        BRANCHES_NOT_A_REPOSITORY_MESSAGE, BRANCHES_REMOTE_ROOT_MESSAGE, GH_NOT_INSTALLED_MESSAGE, GH_NOT_LOGGED_IN_MESSAGE, GH_NOT_GITHUB_MESSAGE,
    ] {
        assert!(is_ascii_english(m) && !m.contains('\n'), "one English line: {m:?}");
    }
    assert_eq!(RELEASE_MARKS_MAX, 5);
}

#[test]
fn ac96_7_ts_side_carries_the_same_messages() {
    let ts = read_repo_or_empty("src/lib/branches/model.ts");
    assert!(!ts.is_empty(), "src/lib/branches/model.ts exists");
    for (name, value) in [
        ("BRANCHES_NO_MAIN_MESSAGE", BRANCHES_NO_MAIN_MESSAGE),
        ("BRANCHES_FETCH_FAILED_MESSAGE", BRANCHES_FETCH_FAILED_MESSAGE),
        ("BRANCHES_FETCH_SKIPPED_MESSAGE", BRANCHES_FETCH_SKIPPED_MESSAGE),
        ("BRANCHES_GIT_NOT_INSTALLED_MESSAGE", BRANCHES_GIT_NOT_INSTALLED_MESSAGE),
        ("BRANCHES_NOT_A_REPOSITORY_MESSAGE", BRANCHES_NOT_A_REPOSITORY_MESSAGE),
        ("BRANCHES_REMOTE_ROOT_MESSAGE", BRANCHES_REMOTE_ROOT_MESSAGE),
        ("GH_NOT_INSTALLED_MESSAGE", GH_NOT_INSTALLED_MESSAGE),
        ("GH_NOT_LOGGED_IN_MESSAGE", GH_NOT_LOGGED_IN_MESSAGE),
        ("GH_NOT_GITHUB_MESSAGE", GH_NOT_GITHUB_MESSAGE),
    ] {
        assert_eq!(ts_string_const(&ts, name), value, "{name}");
    }
}

#[test]
fn ac96_10_fetch_args_turn_off_hooks_and_every_transport_but_https_and_ssh() {
    assert_eq!(
        fetch_args(false),
        s(&[
            "-c", "core.hooksPath=/dev/null",
            "-c", "protocol.allow=never",
            "-c", "protocol.https.allow=always",
            "-c", "protocol.ssh.allow=always",
            "-c", "gc.auto=0",
            "-c", "maintenance.auto=false",
            "-c", "fetch.recurseSubmodules=false",
            "fetch", "--prune", "origin",
        ])
    );
    // 判断 6: テストだけ手元の bare を origin にできる(file の transport を開ける)。本番の引数に file は無い。
    let local = fetch_args(true);
    assert!(local.windows(2).any(|w| w == ["-c", "protocol.file.allow=always"]), "{local:?}");
    assert!(local.ends_with(&s(&["fetch", "--prune", "origin"])));
    assert!(!fetch_args(false).iter().any(|a| a.contains("protocol.file")));
    // credential.helper は触らない(契約8 の 2 (ii))
    assert!(!fetch_args(false).iter().any(|a| a.contains("credential")));
}

#[test]
fn ac96_10_fetch_is_skipped_when_the_local_config_names_its_own_commands() {
    let listing = "core.repositoryformatversion\n0\0core.hookspath\n../hooks\0remote.origin.url\nhttps://github.com/o/r\0remote.origin.fetch\n+refs/heads/*:refs/remotes/origin/*\0";
    let config = parse_config_list(listing);
    assert_eq!(config.len(), 4, "{config:?}");
    assert_eq!(config[1], ("core.hookspath".to_string(), "../hooks".to_string()));
    assert_eq!(fetch_blockers(&config), Vec::<String>::new(), "hooksPath is neutralised by -c; it does not block");
    let kv = |k: &str, v: &str| (k.to_string(), v.to_string());
    for blocker in ["core.sshcommand", "core.sshCommand", "credential.helper", "credential.https://github.com.username", "url.ssh://git@github.com/.insteadof", "url.x.insteadOf", "protocol.allow", "protocol.ext.allow", "remote.origin.uploadpack", "remote.origin.uploadPack"] {
        let found = fetch_blockers(&[kv("remote.origin.url", "x"), kv(blocker, "evil")]);
        assert_eq!(found.len(), 1, "{blocker} blocks the fetch: {found:?}");
        assert!(found[0].eq_ignore_ascii_case(blocker), "{found:?}");
    }
    for harmless in ["remote.origin.url", "remote.origin.fetch", "branch.main.remote", "core.hookspath", "user.name", "merge.evil.driver", "remote.origin.pushurl", "credentials.x", "protocolx.y"] {
        assert!(fetch_blockers(&[kv(harmless, "v")]).is_empty(), "{harmless} does not block");
    }
    assert!(parse_config_list("").is_empty());
}

#[test]
fn ac96_10_gh_arguments_are_built_by_rust_from_the_repository_and_the_listed_tag() {
    assert_eq!(gh_auth_status_args(), s(&["auth", "status"]));
    assert_eq!(
        gh_release_list_args("firstfournotes/product-vellis"),
        s(&["release", "list", "--repo", "firstfournotes/product-vellis", "--limit", "500", "--json", "tagName,name,isPrerelease,isDraft,createdAt"])
    );
    assert_eq!(
        gh_pr_list_args("o/r"),
        s(&["pr", "list", "--repo", "o/r", "--state", "all", "--limit", "200", "--json", "number,headRefName,headRefOid,state,url"])
    );
    assert_eq!(
        gh_release_download_args("o/r", "dev/x/3", Path::new("/tmp/attempt")),
        s(&["release", "download", "dev/x/3", "--repo", "o/r", "--pattern", "*.dmg", "--dir", "/tmp/attempt"])
    );
    assert_eq!(GH_FALLBACK_PATHS, ["/opt/homebrew/bin/gh", "/usr/local/bin/gh"]);
}

// ---------------------------------------------------------------------------
// 契約9 の 1 git / gh の見つけ方(純関数)
// ---------------------------------------------------------------------------

#[test]
fn ac96_12_git_is_taken_from_the_login_shell_then_homebrew_then_usr_local_and_usr_bin_only_with_the_clt() {
    assert_eq!(GIT_FALLBACK_PATHS, ["/opt/homebrew/bin/git", "/usr/local/bin/git"]);
    assert_eq!(SYSTEM_GIT_PATH, "/usr/bin/git");
    let exists = |set: &[&str]| {
        let set: BTreeSet<String> = set.iter().map(|p| p.to_string()).collect();
        move |p: &Path| set.contains(&p.display().to_string())
    };
    let all = exists(&["/Users/t/bin/git", "/opt/homebrew/bin/git", "/usr/local/bin/git", "/usr/bin/git"]);
    assert_eq!(
        pick_tool_path(Some(Path::new("/Users/t/bin/git")), &GIT_FALLBACK_PATHS, Some(SYSTEM_GIT_PATH), true, &all),
        Some(PathBuf::from("/Users/t/bin/git")),
        "the login shell's answer wins"
    );
    assert_eq!(pick_tool_path(None, &GIT_FALLBACK_PATHS, Some(SYSTEM_GIT_PATH), true, &all), Some(PathBuf::from("/opt/homebrew/bin/git")));
    let no_brew = exists(&["/usr/local/bin/git", "/usr/bin/git"]);
    assert_eq!(pick_tool_path(None, &GIT_FALLBACK_PATHS, Some(SYSTEM_GIT_PATH), true, &no_brew), Some(PathBuf::from("/usr/local/bin/git")));
    let system_only = exists(&["/usr/bin/git"]);
    assert_eq!(pick_tool_path(None, &GIT_FALLBACK_PATHS, Some(SYSTEM_GIT_PATH), true, &system_only), Some(PathBuf::from("/usr/bin/git")));
    assert_eq!(pick_tool_path(None, &GIT_FALLBACK_PATHS, Some(SYSTEM_GIT_PATH), false, &system_only), None, "no CLT: /usr/bin/git is the shim that opens a dialog → treated as not installed");
    // ログインシェルが shim を返しても、CLT が無ければ使わない
    assert_eq!(pick_tool_path(Some(Path::new("/usr/bin/git")), &GIT_FALLBACK_PATHS, Some(SYSTEM_GIT_PATH), false, &system_only), None);
    assert_eq!(pick_tool_path(Some(Path::new("/usr/bin/git")), &GIT_FALLBACK_PATHS, Some(SYSTEM_GIT_PATH), true, &system_only), Some(PathBuf::from("/usr/bin/git")));
    // 実行できないパスは飛ばす
    let none = exists(&[]);
    assert_eq!(pick_tool_path(Some(Path::new("/nope/git")), &GIT_FALLBACK_PATHS, Some(SYSTEM_GIT_PATH), true, &none), None);
    // gh は system の候補なし
    assert_eq!(pick_tool_path(None, &GH_FALLBACK_PATHS, None, true, &exists(&["/usr/bin/gh"])), None);
    assert_eq!(pick_tool_path(None, &GH_FALLBACK_PATHS, None, true, &exists(&["/usr/local/bin/gh"])), Some(PathBuf::from("/usr/local/bin/gh")));
}

#[test]
fn ac96_12_git_version_is_parsed_and_merge_tree_needs_2_38() {
    assert_eq!(parse_git_version("git version 2.56.1\n"), Some((2, 56, 1)));
    assert_eq!(parse_git_version("git version 2.39.5 (Apple Git-154)"), Some((2, 39, 5)));
    assert_eq!(parse_git_version("git version 2.54.0"), Some((2, 54, 0)));
    assert_eq!(parse_git_version("xcode-select: note: no developer tools were found"), None);
    assert_eq!(parse_git_version(""), None);
    assert_eq!(MIN_MERGE_TREE_GIT, (2, 38, 0));
    assert!(merge_tree_supported((2, 38, 0)));
    assert!(merge_tree_supported((2, 56, 1)));
    assert!(merge_tree_supported((3, 0, 0)));
    assert!(!merge_tree_supported((2, 37, 9)));
    assert!(!merge_tree_supported((2, 30, 1)));
}

// ---------------------------------------------------------------------------
// AC-96-1 入口(契約1 の 1・ソース走査)
// ---------------------------------------------------------------------------

#[test]
fn ac96_1_constants_are_fixed_and_match_the_ts_side() {
    assert_eq!(BRANCHES_ITEM_ID, "branches");
    assert_eq!(MENU_BRANCHES_EVENT, "menu_branches");
    let code = menu_rs_code();
    assert_eq!(str_const(&code, "BRANCHES_ITEM_ID"), Some("branches"));
    assert_eq!(str_const(&code, "MENU_BRANCHES_EVENT"), Some("menu_branches"));
    let ts = read_repo_or_empty("src/lib/layout/tab-menu.ts");
    assert_eq!(ts_string_const(&ts, "MENU_BRANCHES_EVENT"), MENU_BRANCHES_EVENT);
}

#[test]
fn ac96_1_menu_item_is_a_plain_item_labelled_branches_with_no_shortcut() {
    let code = menu_rs_code();
    let call = item_call_using(&code, "MenuItem", "BRANCHES_ITEM_ID").expect("menu.rs must build MenuItem::with_id(… BRANCHES_ITEM_ID …)");
    assert!(call.starts_with("MenuItem::with_id("), "a plain MenuItem (not a CheckMenuItem): {call}");
    assert_eq!(first_string_literal(call), Some("Branches"));
    assert!(squash(call).contains(",true,"), "enabled: {call}");
    assert_eq!(last_argument(call), "None::<&str>", "no accelerator (契約1 の 1): {call}");
    assert_eq!(item_binding(&code, "MenuItem", "BRANCHES_ITEM_ID"), "branches_item");
    assert_eq!(string_literals(&code).iter().filter(|s| s.as_str() == "Branches").count(), 1, "one label literal");
    assert!(item_call_using(&code, "CheckMenuItem", "BRANCHES_ITEM_ID").is_none());
}

#[test]
fn ac96_1_view_menu_places_branches_right_after_maximize_group() {
    let code = menu_rs_code();
    let view = submenu_call_with_label(&code, "View").expect("menu.rs must build a \"View\" submenu");
    let idents = submenu_item_idents(view);
    assert_eq!(
        idents,
        [
            "reload_file_item",
            "view_reload_sep",
            "show_left_sidebar_item",
            "show_right_sidebar_item",
            "panels_menu",
            "view_sidebar_sep",
            "split_right_item",
            "split_down_item",
            "maximize_group_item",
            "branches_item",
            "view_split_sep",
            "appearance_menu",
            "toggle_full_width_item",
            "raw_source_item",
            "show_format_toolbar_item",
            "alerts_menu",
            "show_spectrum_item",
            "view_chrome_sep",
            "zoom_in_item",
            "zoom_out_item",
            "actual_size_item",
            "view_sep",
            "toggle_devtools",
        ],
        "View: 23 entries, Branches right after Maximize Group (判断 1): {idents:?}"
    );
    for label in ["File", "Window", "Edit", "Go", "Format"] {
        if let Some(call) = submenu_call_with_label(&code, label) {
            assert!(!submenu_item_idents(call).contains(&"branches_item"), "{label} must not hold branches_item");
        }
    }
}

#[test]
fn ac96_1_lib_rs_dispatches_the_item_to_the_focused_window() {
    let lib = lib_rs_code();
    let block = on_menu_event_block(&lib);
    let body = menu_arm_body(block, "menu::BRANCHES_ITEM_ID");
    assert!(
        squash(body).contains(&squash("menu::handle_menu_open_click(app_handle, menu::MENU_BRANCHES_EVENT)")),
        "the arm emits MENU_BRANCHES_EVENT to the focused window: {body}"
    );
}

// ---------------------------------------------------------------------------
// AC-96-10・12 command の形と登録(契約8 の 1・4・契約9)
// ---------------------------------------------------------------------------

const BRANCHES_COMMANDS: [&str; 5] = ["branches_list", "branches_fetch", "branches_install", "branches_install_answer", "branches_startup"];

#[test]
fn ac96_12_the_five_commands_follow_tmux_rename_session_in_both_handler_lists() {
    let lists = generate_handler_lists(&lib_rs_code());
    assert_eq!(lists.len(), 2, "lib.rs builds the invoke handler twice (webdriver / not)");
    for (which, list) in [("webdriver", &lists[0]), ("default", &lists[1])] {
        for cmd in BRANCHES_COMMANDS {
            assert_eq!(list.iter().filter(|n| *n == cmd).count(), 1, "{which}: {cmd} registered once");
        }
        let anchor = list.iter().position(|n| n == "tmux_rename_session").expect("tmux_rename_session");
        assert_eq!(&list[anchor + 1..anchor + 1 + BRANCHES_COMMANDS.len()], &BRANCHES_COMMANDS.map(String::from), "{which}: the 5 follow tmux_rename_session in this order");
    }
    // 要件95 の 72 / 71 に 5 つ足して 77 / 76(要件側更新の承認 2・2026-12-06)。
    // main の取り込み(2026-12-07・由谷承認): 要件94 の agents の 9 command(段階1 の 7 + 段階2 の 2)を一覧の末尾(branches_startup の直後。webdriver 版は __test_list_windows の前)に足して 86 / 85(位置の検査は変えない)。
    // 要件76 ステージ2 の main への取り込み(2026-12-10・由谷 OK のあと。main に合わせる): tmux_pane_path を要件94 の 9 command の後(一覧の末尾。webdriver 版は __test_list_windows の前)に足して 87 / 86。
    // 要件102 ステージ1 周回2 で改めた(2026-12-10 由谷承認 3): agent_panel_list・agent_panel_set_shown・agent_panel_open・agent_panel_new_session・claude_attach_open の 5 command を tmux_pane_path の直後(webdriver 版は __test_list_windows の前)に足して 92 / 91。
    // 要件103 で改めた(2026-12-10 由谷承認 2): agents_open_root・agents_root_windows・agent_root_pending の 3 command を claude_attach_open の直後(webdriver 版は __test_list_windows の前)に足して 95 / 94。
    // 要件107 で改めた(2026-12-12 由谷承認 R1): ssh の接続先を見る command `terminal_ssh_status` を両方の一覧の retain_documents の直後に 1 つ足して 97 / 96(並び・名前のほかの assert は変えない)。
    // 要件104 で改めた(2026-12-13・docs/requirements/req-104.md「要件側更新の承認」3): Usage の窓の command 3 つ(agents_open_usage・usage_limits・usage_report)を両方の一覧の agent_root_pending の直後に足して 100 / 99(並び・名前のほかの assert は変えない)。
    // 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1 (h)・契約3)。main への取り込み(2026-12-15)で要件104 に合わせた: 行を終わらせる command `agents_end_session` を両方の一覧の要件104 の 3 つ(… usage_report)の直後(webdriver 版は __test_list_windows の前)に 1 つ足して 101 / 100(並び・名前のほかの assert は変えない)。
    // 要件120 で改めた(2026-12-20・仕様の変更に合わせる。根拠= req-120.md 契約1・2・9): リモートのターミナルへの落とし込みの command 2 つ(terminal_send_drop・terminal_send_local_drop)を両方の一覧の terminal_ssh_status の直後に足して 103 / 102(並び・名前のほかの assert は変えない)。
    // 要件121 で改めた(2026-12-20・仕様の変更に合わせる。根拠= req-121.md 契約3・5・6): Explorer の送りの command 8 つ(explorer_upload_conflicts・begin・make_dir・file_start・chunk・file_end・abort・finish)を両方の一覧の terminal_send_local_drop の直後に足して 111 / 110(並び・名前のほかの assert は変えない)。
    // 要件124 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-124.md 契約3 の 5): Agents の窓の Show Window の command `agents_show_root_window` を両方の一覧の agents_end_session の直後(webdriver 版は __test_list_windows の前)に 1 つ足して 102 / 101(並び・名前のほかの assert は変えない)。
    // 取り込み(2026-12-22): main(要件120・121)の固定に要件124 の agents_show_root_window の 1 本を合わせる。
    // 要件125 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-125.md 契約3 の 1): Agents の窓の New Window の command `agents_new_window` を両方の一覧の agents_show_root_window の直後(webdriver 版は __test_list_windows の前)に 1 つ足して 103 / 102。
    // 取り込み(2026-12-22): main(要件120・121・124)の固定に要件125 の agents_new_window の 1 本を合わせる。
    // 要件129 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-129.md 契約2 の 5): リモートのフォルダの一覧の command `list_remote_folders` を両方の一覧の list_dir の直後に 1 つ足して 104 / 103(並び・名前のほかの assert は変えない)。
    // 取り込み(2026-12-22): main(要件120・121・124・125)の固定に要件129 の list_remote_folders の 1 本を合わせる。
    // 要件130 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-130.md 契約3 の 1): メニューの一覧を返す command(keyboard_shortcuts)が get_theme の直後に入り 115 / 114。
    assert_eq!(lists[0].len(), 115, "webdriver list: 72 + 5 branches commands + 9 agents commands (要件94) + tmux_pane_path (要件76 ステージ2) + 5 agent panel commands (要件102) + 3 agent root commands (要件103) + terminal_set_clipboard (#989) + 3 usage commands (要件104) + agents_end_session (要件110) + 2 remote drop commands (要件120) + 8 explorer upload commands (要件121): {:?} + keyboard_shortcuts (要件130)", lists[0]);
    assert_eq!(lists[1].len(), 114, "default list: 71 + 5 branches commands + 9 agents commands (要件94) + tmux_pane_path (要件76 ステージ2) + 5 agent panel commands (要件102) + 3 agent root commands (要件103) + terminal_set_clipboard (#989) + 3 usage commands (要件104) + agents_end_session (要件110) + 2 remote drop commands (要件120) + 8 explorer upload commands (要件121): {:?} + keyboard_shortcuts (要件130)", lists[1]);
    assert_eq!(lists[0].last().map(String::as_str), Some("__test_list_windows"), "the webdriver helper stays last");
}

#[test]
fn ac96_12_modules_are_declared_and_the_states_are_managed() {
    let lib = lib_rs_code();
    assert!(lib.contains("pub mod branches;"), "lib.rs declares `pub mod branches;`");
    assert!(squash(&lib).contains(&squash(".manage(commands::branches::BranchesPending::default())")), "lib.rs manages BranchesPending (判断 13)");
    assert!(squash(&lib).contains(&squash(".manage(commands::branches::InstallGateState::default())")), "lib.rs manages InstallGateState (判断 7)");
    let mods = strip_line_comments(&read_source_or_empty("src/commands/mod.rs"));
    assert!(mods.contains("pub mod branches;"), "commands/mod.rs declares `pub mod branches;`");
    let branches = branches_mod_code();
    assert!(branches.contains("pub mod install;"), "branches/mod.rs declares `pub mod install;`");
}

#[test]
fn ac96_10_commands_check_the_caller_and_take_no_paths_commands_or_urls_from_the_page() {
    let code = commands_branches_code();
    assert!(!code.is_empty(), "src/commands/branches.rs exists");
    for cmd in BRANCHES_COMMANDS {
        let params = command_params(&code, cmd);
        assert!(params.contains("window: Window") || params.contains("window:Window"), "{cmd} takes the calling Window: {params}");
        let names = param_names(&params);
        for forbidden in ["command", "program", "args", "argv", "path", "dmg", "url", "repo", "remote", "cmd", "shell", "env", "git", "gh", "dest", "app_path", "branch_ref", "sha", "label", "owner"] {
            assert!(!names.iter().any(|n| n == forbidden), "{cmd} must not take `{forbidden}` from the page: {names:?}");
        }
        let body = fn_body(&code, cmd);
        let first = body.trim_start();
        assert!(first.starts_with("let label = caller(&window)?") || first.starts_with("caller(&window)?"), "{cmd} checks the caller first (契約8 の 4): {first:.80}");
    }
    assert!(command_params(&code, "branches_install").contains("target: InstallTarget"), "the install takes the enum (kind + tag) only");
    let answer = command_params(&code, "branches_install_answer");
    assert!(answer.contains("attempt: String") && answer.contains("proceed: bool"), "{answer}");
    assert!(answer.contains("workspace: Option<String>") && answer.contains("reload_state: Option<String>"), "the window's own snapshot strings: {answer}");
    assert!(!code.contains("process::Command"), "commands/branches.rs runs git and gh only through GitClient / GhClient");
    assert!(code.contains("validate_install_target("), "the tag is looked up in the list again before anything is downloaded (契約8 の 1)");
    assert!(code.contains("BRANCHES_REMOTE_ROOT_MESSAGE"), "an ssh root answers the fixed line (契約7)");
    assert!(code.contains("BRANCHES_GIT_NOT_INSTALLED_MESSAGE") && code.contains("BRANCHES_NOT_A_REPOSITORY_MESSAGE"), "git missing / not a repository (契約4 の 3)");
    assert!(code.contains("BRANCHES_NO_MAIN_MESSAGE"), "no trunk (契約2 の 1)");
    assert!(code.contains("BRANCHES_FETCH_FAILED_MESSAGE") && code.contains("BRANCHES_FETCH_SKIPPED_MESSAGE"), "fetch outcomes (契約4 の 2・契約8 の 2)");
    assert!(code.contains("GH_NOT_INSTALLED_MESSAGE") && code.contains("GH_NOT_LOGGED_IN_MESSAGE") && code.contains("GH_NOT_GITHUB_MESSAGE"), "gh outcomes (契約4 の 4)");
    assert!(code.contains("busy_count()"), "the running-terminal gate uses the app-wide count like Command + Q (契約6 の 3)");
    assert!(code.contains("BRANCHES_INSTALL_GATE_EVENT"), "each window is asked about its unsaved documents through the fixed event");
    assert!(code.contains("purge_old_attempts("), "old attempts are removed (契約6 の 4)");
}

#[test]
fn ac96_10_no_timer_based_fetch_anywhere_on_either_side() {
    let code = commands_branches_code();
    let module = branches_mod_code();
    for (label, src) in [("commands/branches.rs", &code), ("branches/mod.rs", &module)] {
        assert!(!src.is_empty(), "{label} exists");
        for forbidden in ["spawn_poller", "interval(", "sleep(Duration", "tokio::time"] {
            assert!(!src.contains(forbidden), "{label} does not fetch on a timer (契約4 の 1): `{forbidden}`");
        }
    }
    let view = read_repo_or_empty("src/components/BranchesView.svelte");
    assert!(!view.is_empty(), "src/components/BranchesView.svelte exists");
    assert!(!view.contains("setInterval"), "BranchesView.svelte has no interval (契約4 の 1)");
    assert!(!view.contains("TMUX_REFRESH_INTERVAL_MS"), "and does not borrow the tmux panel's interval");
}

#[test]
fn ac96_12_git_and_gh_are_run_from_resolved_absolute_paths_only() {
    let module = branches_mod_code();
    assert!(module.contains("fn resolve_git_path(") && module.contains("fn resolve_gh_path("), "the tools are found the way tmux is (契約9 の 1)");
    assert!(module.contains("xcode-select"), "/usr/bin/git is used only when `xcode-select -p` succeeds");
    assert!(!module.contains("Command::new(\"git\")") && !module.contains("Command::new(\"gh\")"), "never a bare `git` / `gh` from PATH");
    assert!(module.contains("alternates"), "merge-tree runs in a shadow repository that reads the user's objects through objects/info/alternates (契約8 の 2 (i))");
    assert!(!module.contains("Command::new(\"git\").arg(\"merge-tree\")"));
}

// ---------------------------------------------------------------------------
// AC-96-9 別のプロセスの入口(契約6 の 4・ソース走査)
// ---------------------------------------------------------------------------

#[test]
fn ac96_9_the_install_helper_is_a_hidden_argument_handled_before_ipc_and_tauri() {
    let cli = cli_rs_code();
    let at = cli.find("long = \"install-helper\"").expect("cli.rs declares `#[arg(long = \"install-helper\", …)]`");
    let attr_start = cli[..at].rfind("#[arg").expect("inside an #[arg(…)] attribute");
    let attr = balanced_call(&cli, attr_start + 1);
    assert!(attr.contains("hide = true"), "hidden from --help: {attr}");
    assert!(cli[at..].contains("pub install_helper: Option<std::path::PathBuf>") || cli[at..].contains("pub install_helper: Option<PathBuf>"), "the field is `install_helper: Option<PathBuf>`");
    let main = main_rs_code();
    let helper = main.find("cli.install_helper").expect("main.rs branches on cli.install_helper");
    let ipc = main.find("IpcClient::probe(").or_else(|| main.find("launch(")).expect("main.rs talks to a running instance somewhere");
    assert!(helper < ipc, "the helper branch comes before any IPC (契約6 の 4: it must not talk to the Vellis that is quitting)");
    let run_app = main.find("run_as_main(").or_else(|| main.find("run_with_args(")).expect("main.rs starts the app somewhere");
    assert!(helper < run_app, "…and before Tauri starts");
    assert!(main[helper..].contains("install::run_helper("), "the branch runs branches::install::run_helper(dir)");
}

// ---------------------------------------------------------------------------
// AC-96-12 依存と不変(契約9)
// ---------------------------------------------------------------------------

#[test]
fn ac96_12_npm_dependencies_are_unchanged() {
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
fn ac96_12_cargo_dependencies_and_lock_are_unchanged() {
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
    assert_eq!(names.len(), 615, "Cargo.lock has the same packages as before 要件96");
    // plist は tauri 2.10.3 が間接に引く(要件96 の前から Cargo.lock にある)ので一覧に入れない。直接の依存は上の [dependencies] の集合で固定している。
    for forbidden in ["git2", "gix", "gitoxide", "libgit2-sys", "octocrab"] {
        assert!(!names.contains(forbidden), "{forbidden} is not pulled in (契約9 の 1: git and gh are the Mac's own)");
    }
}

#[test]
fn ac96_12_capabilities_csp_and_entitlements_are_unchanged() {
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
}

#[test]
fn ac96_12_update_check_and_install_dev_sh_are_byte_for_byte_unchanged() {
    // 契約9 の 2: 公開版の更新の知らせと scripts/install-dev.sh は変えない(2026-12-06 の中身の SHA-256)。
    let update_check = std::fs::read(manifest_dir().join("src/update_check.rs")).expect("src/update_check.rs");
    assert_eq!(sha256_hex(&update_check), "3d0c91db9470367381cc5e117fb71ae8cf7992be4b243ba417a4d5d887be1dce", "update_check.rs is unchanged");
    let script = std::fs::read(repo_root().join("scripts/install-dev.sh")).expect("scripts/install-dev.sh");
    assert_eq!(sha256_hex(&script), "79c4ae95573bddc1a174ed1cd0eb587d30c7ad7440d8c334d25e4c0eeee4c152", "install-dev.sh is unchanged");
    // 入れ替えは Vellis の中(Rust)。開いているリポジトリのスクリプトは実行しない(判断 (k))。
    let code = commands_branches_code();
    let module = branches_mod_code();
    let install = strip_line_comments(&read_source_or_empty("src/branches/install.rs"));
    for (label, src) in [("commands/branches.rs", &code), ("branches/mod.rs", &module), ("branches/install.rs", &install)] {
        assert!(!src.contains("install-dev.sh"), "{label} does not run the repository's script (契約6 判断 (k))");
        assert!(!src.contains("osascript"), "{label} does not quit through AppleScript (the quit goes through the gate and app.exit)");
    }
}

#[test]
fn ac96_12_the_existing_tab_kinds_are_untouched() {
    let tab_content = read_repo_or_empty("src/lib/layout/tab-content.ts");
    assert!(squash(&tab_content).contains(&squash("closeConfirm: () => 'terminal'")), "the terminal kind still asks when busy");
    assert!(squash(&tab_content).contains(&squash("export const EMPTY_TAB_TITLE = 'New Tab'")));
    assert!(squash(&tab_content).contains(&squash("export const TERMINAL_TAB_TITLE = 'Terminal'")));
    assert!(tab_content.contains("export function tmuxTabTitle(session: string): string"));
    assert!(tab_content.contains("export function webTitle(content: WebContent): string"));
}
