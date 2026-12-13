//! 要件98 ステージ1(Dashboard にこの Mac の tmux のセッションをルートごとに出す)の受け入れテスト — Rust 側
//! (docs/requirements/req-98.md 契約2・3・4・5 / AC-98-1・AC-98-2 と、`tmux_list` の配線)。
//!
//! - 純関数(AC-98-1・契約3): `vellis_lib::tmux::dashboard_root_index`(作業フォルダ → 知っているルートの添字)と
//!   `dashboard_known_roots`(Web から来た URI の一覧 → `file://` だけを (URI, パス) に)。tempdir とシンボリックリンクで確かめる
//! - 純関数(AC-98-2・契約3・4・5): `vellis_lib::tmux::build_dashboard_groups`(セッションとペイン → ルートの組の並び)
//! - ソース走査(契約1・2): 新しい Tauri command を足さず、既存の `tmux_list` に省略できる引数 `roots` を足して組を返す
//!
//! **実装の前に赤になる理由**: `dashboard_root_index`・`dashboard_known_roots`・`build_dashboard_groups`・`TmuxRootGroup` が
//! `vellis_lib::tmux` にまだ無い(このファイルがコンパイルで止まる)。`tmux_list` に `roots` の引数も、`TmuxListing` に `groups` も無い。
//!
//! ## implementer への契約(test-writer 決定 2026-12-10)
//! ```rust
//! // src-tauri/src/tmux/mod.rs
//! pub fn dashboard_root_index(work: &Path, known: &[PathBuf]) -> Option<usize>;
//! pub fn dashboard_known_roots(uris: &[String]) -> Vec<(String, PathBuf)>;
//! #[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
//! pub struct TmuxRootGroup { pub root: String, pub name: String, pub path: String, pub rows: Vec<TmuxSessionRow> }
//! pub fn build_dashboard_groups(
//!     sessions: &[TmuxSessionInfo], panes: &[TmuxPaneInfo], known: &[(String, PathBuf)],
//!     home: &Path, now: i64, vellis_clients: &HashMap<String, u32>,
//! ) -> Vec<TmuxRootGroup>;
//! // src-tauri/src/commands/tmux.rs
//! pub async fn tmux_list(show_all: bool, roots: Option<Vec<String>>, window: Window, …) -> Result<TmuxListing, String>;
//! pub struct TmuxListing { …, #[serde(skip_serializing_if = "Option::is_none")] pub groups: Option<Vec<TmuxRootGroup>> }
//! ```
//! - `dashboard_root_index`: work と known をどちらも実際のパスにそろえて(要件95 の `path_within_root` と同じ規則。`..` を含むものは
//!   当てない)、work そのものか work の祖先である known のうち、**実際のパスで一番深い**ものの添字。同じ深さ(同じフォルダを
//!   `/tmp/x` と `/private/tmp/x` の両方で知っている)なら先のもの。当たらなければ None
//! - `dashboard_known_roots`: `file://` の URI だけを残し、パスは `file://` を外しただけの絶対パス(**パーセントを解かない**=アプリの
//!   `Uri::parse` と同じ読み方。仕上げのレビューの指摘7 で改めた 2026-12-10。初めは要件76 の `validate_terminal_cwd` にそろえていた)。`ssh://`(契約3: ステージ1 では当てない)・ほかの scheme・絶対パスでないものは捨てる。URI の文字列は渡されたまま・並びも保つ
//! - `build_dashboard_groups`: セッションの作業フォルダ=作業中のウィンドウの作業中のペイン(`TmuxPaneInfo.active`)の `current_path`。
//!   作業中のペインが無い・パスが空なら `session_path`(契約3)。`file://` でない known は当てない。組の `root` は当たった known の
//!   URI(渡されたままの文字列)、当たらなければ `file://` + 作業フォルダの実際のパス。`name` はルートのフォルダ名、`path` は
//!   ルートの `~` からのパス(当たった known はその URI から得たパスを解かずに・home の下なら `~`=仕上げのレビューの指摘4 で改めた
//!   2026-12-10。当たらない組は `folder_label(None, ルート, home)` と同じ。home の外は絶対パス)。行は要件95 の `TmuxSessionRow`
//!   (folder は組のルートからの相対・ルートそのものなら `.`)で、最後の動きが新しい順(同じなら名前の順)。組の並びは中の一番新しい
//!   最後の動きの順(同じなら root の文字列の順)
//! - `tmux_list(show_all, roots)`: `roots` が Some のときは、窓の root・`show_all` にかかわらずこの Mac の全部のセッションを
//!   `groups` で返す(窓の root が ssh でも返す=Dashboard は This Mac の一覧)。None のときは `groups` を出力に出さない(パネルの
//!   答えは今のまま)。`roots` が Some のときは使わない `rows` を作らない(空。指摘6(a))。**command は足さない**(`generate_handler!` の本数の固定=acceptance_req95.rs ほかを変えないため)
//!
//! ## 判断の記録(test-writer 2026-12-10)
//! - 組の見出しの `~` からのパスは Rust が作る(`TmuxRootGroup.path`)。契約4 は「`~` からのパス」と書く一方、Recent Folders の行は
//!   要件83 (ah) で `~` に縮めない OS のパスを出している。契約の文言(`~`)を取り、ホームを知っている Rust の `folder_label` を
//!   使い回す(TS にホームの口を足さない)。名前も Rust が付ける(`name`)
//! - 作業中のペインが無いときは `session_path`(契約3 の「取れなければ」をそのまま。要件95 の `build_rows` の「先頭のペイン」には
//!   寄せない)。空の `current_path` も「取れない」に数える
//! - `ssh://` の known は二重に外す(`dashboard_known_roots` で捨て、`build_dashboard_groups` も `file://` でない URI を当てない)
//! - 当たらない作業フォルダは、同じ実際のパスなら 1 つの組にまとめる(root の文字列が同じになる)

use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};

use vellis_lib::tmux::{
    build_dashboard_groups, dashboard_known_roots, dashboard_root_index, format_age, OpenedWhere, TmuxPaneInfo,
    TmuxRootGroup, TmuxSessionInfo,
};

// ---------------------------------------------------------------------------
// helpers(ソース走査)— acceptance_req95.rs と同じ
// ---------------------------------------------------------------------------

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

fn lib_rs_code() -> String {
    strip_line_comments(include_str!("../src/lib.rs"))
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

/// `#[tauri::command]` の直後の `fn <name>(` の、引数の括弧の中。
fn command_params(code: &str, name: &str) -> String {
    let needle_fn = format!("fn {name}(");
    let at = code.find(&needle_fn).unwrap_or_else(|| panic!("commands/tmux.rs must define `fn {name}(`"));
    let attr = code[..at].rfind("#[tauri::command]").expect("the fn must follow #[tauri::command]");
    assert!(!code[attr..at].contains("fn "), "{name} must be the fn right after its #[tauri::command] attribute");
    let open = at + needle_fn.len() - 1;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
}

fn fn_body(code: &str, name: &str) -> String {
    let paren = format!("fn {name}(");
    let start = code.find(&paren).unwrap_or_else(|| panic!("source must define `fn {name}`"));
    let params_open = code[start..].find('(').expect("fn must take parameters") + start;
    let params_close = matching_close(code, params_open);
    let open = code[params_close..].find('{').expect("fn must have a body") + params_close;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
}

fn struct_body(code: &str, name: &str) -> String {
    let needle = format!("pub struct {name} {{");
    let at = code.find(&needle).unwrap_or_else(|| panic!("source must define `pub struct {name} {{`"));
    let open = at + needle.len() - 1;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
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

// ---------------------------------------------------------------------------
// 木(tempdir)
// ---------------------------------------------------------------------------

struct Tree {
    _dir: tempfile::TempDir,
    /// 実際のパス(/private/var/…)。
    base: PathBuf,
    /// tempdir が返したままのパス(macOS では /var/… = /private/var へのリンクを通る)。
    raw: PathBuf,
}

/// base/notes/sub/deep, base/notes-other, base/elsewhere, base/link → notes/sub, base/notes/out-link → elsewhere,
/// base/root-link → notes
fn tree() -> Tree {
    let dir = tempfile::Builder::new().prefix("req98-roots").tempdir().expect("tempdir");
    let raw = dir.path().to_path_buf();
    let base = raw.canonicalize().expect("canonical tempdir");
    std::fs::create_dir_all(base.join("notes/sub/deep")).unwrap();
    std::fs::create_dir_all(base.join("notes-other")).unwrap();
    std::fs::create_dir_all(base.join("elsewhere")).unwrap();
    std::os::unix::fs::symlink(base.join("notes/sub"), base.join("link")).unwrap();
    std::os::unix::fs::symlink(base.join("elsewhere"), base.join("notes/out-link")).unwrap();
    std::os::unix::fs::symlink(base.join("notes"), base.join("root-link")).unwrap();
    Tree { _dir: dir, base, raw }
}

fn file_uri(path: &Path) -> String {
    format!("file://{}", path.display())
}

fn known<P: AsRef<Path>>(paths: &[P]) -> Vec<(String, PathBuf)> {
    paths.iter().map(|p| (file_uri(p.as_ref()), p.as_ref().to_path_buf())).collect()
}

fn session(id: &str, name: &str, path: &Path, attached: u32, activity: i64) -> TmuxSessionInfo {
    TmuxSessionInfo { id: id.into(), name: name.into(), path: path.to_path_buf(), attached, activity }
}

fn pane(session_id: &str, path: &Path, title: &str, active: bool) -> TmuxPaneInfo {
    TmuxPaneInfo { session_id: session_id.into(), current_path: path.to_path_buf(), title: title.into(), active }
}

fn roots_of(groups: &[TmuxRootGroup]) -> Vec<String> {
    groups.iter().map(|g| g.root.clone()).collect()
}

fn names_in<'a>(groups: &'a [TmuxRootGroup], root: &str) -> Vec<&'a str> {
    let group = groups.iter().find(|g| g.root == root).unwrap_or_else(|| panic!("a group for {root}: {:?}", roots_of(groups)));
    group.rows.iter().map(|r| r.name.as_str()).collect()
}

// ---------------------------------------------------------------------------
// AC-98-1 ルートへの寄せ方(契約3・純関数)
// ---------------------------------------------------------------------------

#[test]
fn ac98_1_the_deepest_known_ancestor_wins_whatever_the_order() {
    let t = tree();
    let base = t.base.clone();
    let notes = t.base.join("notes");
    let sub = t.base.join("notes/sub");
    let work = t.base.join("notes/sub/deep");
    for order in [[&base, &notes, &sub], [&sub, &base, &notes], [&notes, &sub, &base]] {
        let list: Vec<PathBuf> = order.iter().map(|p| p.to_path_buf()).collect();
        let want = list.iter().position(|p| p == &sub).unwrap();
        assert_eq!(dashboard_root_index(&work, &list), Some(want), "the deepest ancestor (sub) in {list:?}");
        let want = list.iter().position(|p| p == &notes).unwrap();
        assert_eq!(dashboard_root_index(&notes.join("not-created"), &list), Some(want), "a folder that is gone still compares by components");
        let want = list.iter().position(|p| p == &base).unwrap();
        assert_eq!(dashboard_root_index(&t.base.join("elsewhere"), &list), Some(want), "only base is an ancestor of elsewhere");
    }
}

#[test]
fn ac98_1_the_working_folder_itself_is_its_own_root() {
    let t = tree();
    let notes = t.base.join("notes");
    assert_eq!(dashboard_root_index(&notes, &[notes.clone()]), Some(0));
    assert_eq!(dashboard_root_index(&notes, &[t.base.clone(), notes.clone()]), Some(1), "itself is deeper than its parent");
}

#[test]
fn ac98_1_a_sibling_with_the_same_prefix_is_not_an_ancestor() {
    let t = tree();
    let notes = t.base.join("notes");
    let other = t.base.join("notes-other");
    let list = vec![notes.clone(), other.clone()];
    assert_eq!(dashboard_root_index(&other.join("x"), &list), Some(1), "/a/notes-other/x belongs to /a/notes-other");
    assert_eq!(dashboard_root_index(&other, &list), Some(1));
    assert_eq!(dashboard_root_index(&notes.join("sub"), &list), Some(0));
    assert_eq!(dashboard_root_index(&other, &[notes.clone()]), None, "/a/notes is not an ancestor of /a/notes-other");
    assert_eq!(dashboard_root_index(&other.join("x"), &[notes.clone()]), None);
}

#[test]
fn ac98_1_no_known_ancestor_gives_none() {
    let t = tree();
    let notes = t.base.join("notes");
    assert_eq!(dashboard_root_index(&notes, &[]), None, "no known roots");
    assert_eq!(dashboard_root_index(&t.base.join("elsewhere"), &[notes.clone()]), None);
    assert_eq!(dashboard_root_index(&t.base, &[notes.clone()]), None, "a parent of the root is outside it");
    assert_eq!(dashboard_root_index(Path::new("/"), &[notes.clone()]), None);
}

#[test]
fn ac98_1_symlinks_are_resolved_on_both_sides() {
    let t = tree();
    let notes = t.base.join("notes");
    // known がリンク(root-link → notes)、work は実際のパス
    assert_eq!(dashboard_root_index(&notes.join("sub"), &[t.base.join("root-link")]), Some(0));
    // work がリンク(link → notes/sub)、known は実際のパス
    assert_eq!(dashboard_root_index(&t.base.join("link"), &[notes.clone()]), Some(0), "base/link resolves under notes");
    // known の中のリンクが外を指す → その known の配下ではない
    assert_eq!(dashboard_root_index(&notes.join("out-link"), &[notes.clone()]), None, "notes/out-link → elsewhere is outside notes");
    assert_eq!(
        dashboard_root_index(&notes.join("out-link"), &[notes.clone(), t.base.join("elsewhere")]),
        Some(1),
        "it belongs to elsewhere"
    );
    // リンクを通った known と実際のパスの known が同じフォルダ(同じ深さ)→ 先のもの
    let notes_by_link = t.base.join("root-link");
    assert_eq!(dashboard_root_index(&notes.join("sub"), &[notes_by_link.clone(), notes.clone()]), Some(0));
    assert_eq!(dashboard_root_index(&notes.join("sub"), &[notes.clone(), notes_by_link.clone()]), Some(0));
}

/// macOS の tempdir は /var/folders/… で返り、実際のパスは /private/var/folders/…(/tmp と /private/tmp と同じ形)。
#[test]
fn ac98_1_var_and_private_var_are_the_same_folder_and_depth_counts_on_the_real_path() {
    let t = tree();
    let raw_notes = t.raw.join("notes");
    let notes = t.base.join("notes");
    assert_eq!(dashboard_root_index(&notes.join("sub"), &[raw_notes.clone()]), Some(0), "{} vs {}", raw_notes.display(), notes.display());
    assert_eq!(dashboard_root_index(&raw_notes.join("sub"), &[notes.clone()]), Some(0));
    assert_eq!(dashboard_root_index(&t.base.join("notes-other"), &[raw_notes.clone()]), None);
    // 同じフォルダを 2 通りで知っている → 先のもの
    assert_eq!(dashboard_root_index(&notes.join("sub"), &[raw_notes.clone(), notes.clone()]), Some(0));
    assert_eq!(dashboard_root_index(&notes.join("sub"), &[notes.clone(), raw_notes.clone()]), Some(0));
    // 深さは実際のパスで数える: /var/…/notes の字面の部品の数は /private/var/…/<base> と同じだが、実際は notes の方が深い
    assert_eq!(
        dashboard_root_index(&notes.join("sub"), &[t.base.clone(), raw_notes.clone()]),
        Some(1),
        "notes (written through /var) is deeper than its parent written as /private/var"
    );
}

/// /tmp と /private/tmp(macOS)。/tmp に書けない環境(sandbox)では、上の /var の試験が同じ形を確かめる。
#[test]
fn ac98_1_tmp_and_private_tmp_are_the_same_folder() {
    let Ok(real_tmp) = Path::new("/tmp").canonicalize() else { return };
    if real_tmp != Path::new("/private/tmp") {
        return; // /tmp がリンクでない OS
    }
    let Ok(dir) = tempfile::Builder::new().prefix("req98-tmp").tempdir_in("/tmp") else {
        eprintln!("cannot write in /tmp here; covered by the /var test");
        return;
    };
    let name = dir.path().file_name().unwrap().to_owned();
    let via_tmp = Path::new("/tmp").join(&name);
    let via_private = Path::new("/private/tmp").join(&name);
    std::fs::create_dir_all(via_private.join("notes/sub")).unwrap();
    let a = via_tmp.join("notes");
    let b = via_private.join("notes");
    assert_eq!(dashboard_root_index(&via_private.join("notes/sub"), &[a.clone(), b.clone()]), Some(0));
    assert_eq!(dashboard_root_index(&via_tmp.join("notes/sub"), &[b.clone(), a.clone()]), Some(0));
    assert_eq!(dashboard_root_index(&via_tmp.join("notes"), &[via_private.clone()]), Some(0));
    assert_eq!(dashboard_root_index(&via_private.join("notes"), &[via_tmp.join("notes-other")]), None);
}

#[test]
fn ac98_1_dot_dot_is_never_matched() {
    let t = tree();
    let notes = t.base.join("notes");
    assert_eq!(dashboard_root_index(&notes.join("sub/../sub"), &[notes.clone()]), None, "a working folder with `..` is not matched");
    assert_eq!(
        dashboard_root_index(&notes.join("sub"), &[t.base.join("notes-other/../notes"), t.base.clone()]),
        Some(1),
        "a known root with `..` is skipped"
    );
}

#[test]
fn ac98_1_known_roots_keep_file_uris_only_and_ssh_roots_are_dropped() {
    let uris: Vec<String> = [
        "file:///a/notes",
        "ssh://alice@host:22/a/notes",
        "ssh://work/srv/notes",
        "file:///a/my notes",
        "https://example.com/a",
        "file://relative/notes",
        "",
        "file:///a/x/",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    let got = dashboard_known_roots(&uris);
    assert_eq!(
        got.iter().map(|(u, _)| u.as_str()).collect::<Vec<_>>(),
        ["file:///a/notes", "file:///a/my notes", "file:///a/x/"],
        "file:// only, in order, the URI as given (ssh is not matched in stage 1)"
    );
    assert_eq!(got[0].1, PathBuf::from("/a/notes"));
    assert_eq!(got[1].1, PathBuf::from("/a/my notes"));
    assert_eq!(got[2].1, PathBuf::from("/a/x"), "a trailing slash names the same folder");
    assert!(dashboard_known_roots(&[]).is_empty());
}

// ---------------------------------------------------------------------------
// AC-98-2 組と 1 行(契約3・4・5・純関数)
// ---------------------------------------------------------------------------

#[test]
fn ac98_2_sessions_are_grouped_by_root_and_groups_and_rows_are_newest_first() {
    let t = tree();
    let home = t.base.clone();
    let notes = t.base.join("notes");
    let sub = t.base.join("notes/sub");
    let elsewhere = t.base.join("elsewhere");
    let other = t.base.join("notes-other");
    let known_roots = known(&[&notes, &sub]);
    let sessions = vec![
        // 作業中のペインが notes → notes の組(session_path は外でもよい)
        session("$1", "alpha", &elsewhere, 1, 100),
        // 作業中のペインが notes/sub/deep → 一番深い sub の組
        session("$2", "beta", &notes, 0, 300),
        // 作業中のペインが無い → session_path(notes)
        session("$3", "gamma", &notes, 0, 200),
        // どれにも入らない → 作業フォルダそのもの(elsewhere)の組に 2 つ
        session("$4", "delta", &notes, 0, 50),
        session("$5", "eps", &notes, 0, 60),
        // 作業中のペインのパスが空 → session_path(notes-other=notes の兄弟。notes には入らない)
        session("$6", "zeta", &other, 0, 10),
    ];
    let panes = vec![
        pane("$1", &notes, "✳ work\u{7}", true),
        pane("$1", &sub, "vim (inactive)", false),
        pane("$2", &sub.join("deep"), "zsh", true),
        pane("$3", &elsewhere, "not active", false),
        pane("$4", &elsewhere, "", true),
        pane("$5", &elsewhere, "", true),
        pane("$6", Path::new(""), "", true),
    ];
    let now = 300 + 180;
    let mut clients = HashMap::new();
    clients.insert("$2".to_string(), 1u32);

    let groups = build_dashboard_groups(&sessions, &panes, &known_roots, &home, now, &clients);
    assert_eq!(
        roots_of(&groups),
        vec![file_uri(&sub), file_uri(&notes), file_uri(&elsewhere), file_uri(&other)],
        "groups ordered by their newest activity (300, 200, 60, 10)"
    );
    assert_eq!(names_in(&groups, &file_uri(&sub)), ["beta"]);
    assert_eq!(names_in(&groups, &file_uri(&notes)), ["gamma", "alpha"], "rows newest first");
    assert_eq!(names_in(&groups, &file_uri(&elsewhere)), ["eps", "delta"], "sessions outside every known root share their own folder's group");
    assert_eq!(names_in(&groups, &file_uri(&other)), ["zeta"], "an empty pane path falls back to the session's path");

    let notes_group = groups.iter().find(|g| g.root == file_uri(&notes)).unwrap();
    assert_eq!(notes_group.name, "notes");
    assert_eq!(notes_group.path, "~/notes", "the root's path from home");
    let alpha = notes_group.rows.iter().find(|r| r.name == "alpha").unwrap();
    assert_eq!(alpha.id, "$1");
    assert_eq!(alpha.title.as_deref(), Some("✳ work"), "the active pane's title, control characters dropped");
    assert_eq!(alpha.folder, ".", "the working folder relative to the group's root");
    assert_eq!(alpha.opened, OpenedWhere::Elsewhere);
    assert_eq!(alpha.activity, 100);
    assert_eq!(alpha.age, format_age(now, 100));
    let gamma = notes_group.rows.iter().find(|r| r.name == "gamma").unwrap();
    assert_eq!(gamma.folder, ".", "no active pane → the session's own folder");
    assert_eq!(gamma.opened, OpenedWhere::None);

    let sub_group = groups.iter().find(|g| g.root == file_uri(&sub)).unwrap();
    assert_eq!(sub_group.name, "sub");
    assert_eq!(sub_group.path, "~/notes/sub");
    let beta = &sub_group.rows[0];
    assert_eq!(beta.folder, "deep", "relative to the deepest root");
    assert_eq!(beta.title.as_deref(), Some("zsh"));
    assert_eq!(beta.opened, OpenedWhere::Here, "a Vellis tab wins");
    assert_eq!(beta.age, "3 min ago");

    let elsewhere_group = groups.iter().find(|g| g.root == file_uri(&elsewhere)).unwrap();
    assert_eq!(elsewhere_group.name, "elsewhere");
    assert_eq!(elsewhere_group.path, "~/elsewhere");
    assert!(elsewhere_group.rows.iter().all(|r| r.folder == "."), "the working folder is the root itself");
    assert!(elsewhere_group.rows.iter().all(|r| r.title.is_none()), "an empty title is not shown");
}

#[test]
fn ac98_2_the_group_root_is_the_known_uri_as_given_or_the_real_path_of_the_working_folder() {
    let t = tree();
    let raw_notes = t.raw.join("notes");
    let raw_uri = format!("file://{}/", raw_notes.display()); // 書かれたまま(/var/…・末尾の /)
    let known_roots = vec![(raw_uri.clone(), raw_notes.clone())];
    let sessions = vec![session("$1", "a", &t.base, 0, 20), session("$2", "b", &t.base, 0, 10)];
    let panes = vec![
        pane("$1", &t.base.join("notes/sub"), "", true),
        // 当たらない作業フォルダはリンクを通って書かれていても、実際のパスの URI にそろう
        pane("$2", &t.raw.join("elsewhere"), "", true),
    ];
    let groups = build_dashboard_groups(&sessions, &panes, &known_roots, &t.base, 30, &HashMap::new());
    assert_eq!(roots_of(&groups), vec![raw_uri.clone(), file_uri(&t.base.join("elsewhere"))]);
    assert_eq!(groups[0].rows[0].folder, "sub", "relative to the known root, whichever way it was written");
    assert_eq!(groups[0].name, "notes");
    assert_eq!(groups[1].rows[0].folder, ".");
}

#[test]
fn ac98_2_a_symlinked_known_root_takes_the_sessions_under_its_target() {
    let t = tree();
    let link_root = t.base.join("root-link"); // → notes
    let known_roots = known(&[&link_root]);
    let sessions = vec![session("$1", "a", &t.base, 0, 5)];
    let panes = vec![pane("$1", &t.base.join("link"), "", true)]; // link → notes/sub
    let groups = build_dashboard_groups(&sessions, &panes, &known_roots, &t.base, 5, &HashMap::new());
    assert_eq!(roots_of(&groups), vec![file_uri(&link_root)]);
    assert_eq!(groups[0].rows[0].folder, "sub");
}

#[test]
fn ac98_2_ssh_known_roots_are_never_matched() {
    let t = tree();
    let notes = t.base.join("notes");
    let ssh = format!("ssh://alice@host{}", notes.display());
    let known_roots = vec![(ssh.clone(), notes.clone())];
    let sessions = vec![session("$1", "a", &notes, 0, 5)];
    let panes = vec![pane("$1", &notes.join("sub"), "", true)];
    let groups = build_dashboard_groups(&sessions, &panes, &known_roots, &t.base, 5, &HashMap::new());
    assert_eq!(groups.len(), 1);
    assert!(!groups[0].root.starts_with("ssh://"), "stage 1 matches local roots only: {}", groups[0].root);
    assert_eq!(groups[0].root, file_uri(&notes.join("sub")), "unmatched → the working folder itself");
}

#[test]
fn ac98_2_ties_sort_groups_by_root_and_rows_by_name() {
    let t = tree();
    let notes = t.base.join("notes");
    let elsewhere = t.base.join("elsewhere");
    let known_roots = known(&[&notes, &elsewhere]);
    let sessions = vec![
        session("$1", "zz", &notes, 0, 100),
        session("$2", "aa", &notes, 0, 100),
        session("$3", "mm", &elsewhere, 0, 100),
    ];
    let groups = build_dashboard_groups(&sessions, &[], &known_roots, &t.base, 100, &HashMap::new());
    let mut want = vec![file_uri(&notes), file_uri(&elsewhere)];
    want.sort();
    assert_eq!(roots_of(&groups), want, "the same newest activity → by the root's string");
    assert_eq!(names_in(&groups, &file_uri(&notes)), ["aa", "zz"], "the same activity → by name");
}

#[test]
fn ac98_2_the_heading_path_is_from_home_or_absolute_outside_home() {
    let t = tree();
    let home = t.base.join("notes");
    let known_roots = known(&[&home]);
    let sessions = vec![session("$1", "in-home", &home, 0, 2), session("$2", "outside", &t.base.join("elsewhere"), 0, 1)];
    let groups = build_dashboard_groups(&sessions, &[], &known_roots, &home, 2, &HashMap::new());
    assert_eq!(groups[0].path, "~", "the home folder itself");
    assert_eq!(groups[0].name, "notes");
    assert_eq!(groups[1].path, t.base.join("elsewhere").display().to_string(), "outside home: absolute");
}

#[test]
fn ac98_2_no_sessions_no_groups() {
    let t = tree();
    let known_roots = known(&[&t.base.join("notes")]);
    assert!(build_dashboard_groups(&[], &[], &known_roots, &t.base, 0, &HashMap::new()).is_empty());
}

#[test]
fn ac98_2_group_serializes_with_the_field_names_the_dashboard_reads() {
    let t = tree();
    let notes = t.base.join("notes");
    let groups = build_dashboard_groups(&[session("$4", "vellis", &notes, 0, 10)], &[], &known(&[&notes]), &t.base, 10, &HashMap::new());
    let json = serde_json::to_value(&groups[0]).unwrap();
    let keys: BTreeSet<&str> = json.as_object().unwrap().keys().map(String::as_str).collect();
    assert_eq!(keys, ["root", "name", "path", "rows"].into_iter().collect());
    let row_keys: BTreeSet<&str> = json["rows"][0].as_object().unwrap().keys().map(String::as_str).collect();
    assert_eq!(row_keys, ["id", "name", "title", "folder", "opened", "activity", "age"].into_iter().collect(), "the same row as the panel (要件95)");
    assert_eq!(json["root"], file_uri(&notes));
    assert_eq!(json["rows"][0]["opened"], "none");
}

// ---------------------------------------------------------------------------
// 契約1・2 tmux_list の配線(ソース走査)— command は足さない
// ---------------------------------------------------------------------------

#[test]
fn ac98_3_tmux_list_takes_optional_roots_and_answers_groups() {
    let code = commands_tmux_code();
    let params = command_params(&code, "tmux_list");
    assert!(params.contains("show_all: bool"), "the panel's argument stays: {params}");
    assert!(squash(&params).contains("roots:Option<Vec<String>>"), "tmux_list takes the known roots as an optional list of URIs: {params}");
    let listing = squash(&struct_body(&code, "TmuxListing"));
    assert!(
        listing.contains("#[serde(skip_serializing_if=\"Option::is_none\")]pubgroups:Option<Vec<TmuxRootGroup>>"),
        "TmuxListing has `groups`, left out of the answer when None (the panel's answer is unchanged): {listing}"
    );
    let body = fn_body(&code, "tmux_list");
    assert!(body.contains("dashboard_known_roots("), "the URIs are read by dashboard_known_roots (ssh dropped)");
    assert!(body.contains("build_dashboard_groups("), "the groups come from build_dashboard_groups");
    // 窓の root が ssh でも This Mac の一覧を返す: roots の分岐は ssh の root の扱いより前に来る。
    // 要件108 R2 で書き換え(2026-12-12 由谷承認): ssh の root は「早い return で空」ではなく、窓のホストを読んで行を出す
    // (要件108 ステージ1)。その読み=`build_remote_rows(` に届く呼び出しは、`dashboard_known_roots(` で roots を読んだ後に来て、
    // `known`(または `roots`)を見て分かれる(roots があれば Dashboard の This Mac の組)。
    let known_at = body.find("dashboard_known_roots(").expect("tmux_list reads `roots` with dashboard_known_roots");
    if let Some(read_at) = first_call_reaching_remote_rows(&code, &body) {
        assert!(known_at < read_at, "the Dashboard's listing is decided before the ssh root's read");
        let between: BTreeSet<&str> = body[known_at + "dashboard_known_roots(".len()..read_at]
            .split(|c: char| !(c.is_alphanumeric() || c == '_'))
            .collect();
        assert!(
            between.contains("known") || between.contains("roots"),
            "the ssh root's read is taken only without the Dashboard's roots (it looks at `known`/`roots` first)"
        );
    }
}

/// 要件108 R2: `body` の中で、`build_remote_rows(` に(commands/tmux.rs と tmux/remote.rs の関数を 2 段まで辿って)届く最初の呼び出しの位置。
fn first_call_reaching_remote_rows(code: &str, body: &str) -> Option<usize> {
    const NEEDLE: &str = "build_remote_rows(";
    let remote = strip_line_comments(&read_source_or_empty("src/tmux/remote.rs"));
    let body_of = |name: &str| -> Option<String> {
        [code, remote.as_str()].into_iter().find_map(|src| {
            let start = src.find(&format!("fn {name}("))?;
            let params_open = src[start..].find('(')? + start;
            let params_close = matching_close(src, params_open);
            let open = src[params_close..].find('{')? + params_close;
            Some(src[open + 1..matching_close(src, open)].to_string())
        })
    };
    let reaches = |name: &str| -> bool {
        let Some(first) = body_of(name) else { return false };
        if first.contains(NEEDLE) {
            return true;
        }
        first
            .split(|c: char| !(c.is_alphanumeric() || c == '_'))
            .filter(|w| !w.is_empty() && *w != name)
            .any(|w| body_of(w).is_some_and(|b| b.contains(NEEDLE)))
    };
    let bytes = body.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i].is_ascii_alphabetic() || bytes[i] == b'_' {
            let start = i;
            while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                i += 1;
            }
            let ident = &body[start..i];
            let next = body[i..].trim_start();
            if next.starts_with('(') && (format!("{ident}(") == NEEDLE || reaches(ident)) {
                return Some(start);
            }
        } else {
            i += 1;
        }
    }
    None
}

#[test]
fn ac98_3_no_new_command_is_registered_for_the_dashboard() {
    let lists = generate_handler_lists(&lib_rs_code());
    assert_eq!(lists.len(), 2);
    for list in &lists {
        assert!(
            !list.iter().any(|n| n.contains("dashboard") && n.contains("tmux")),
            "the Dashboard reuses tmux_list (no new command): {list:?}"
        );
        assert_eq!(list.iter().filter(|n| *n == "tmux_list").count(), 1);
    }
}

// ---------------------------------------------------------------------------
// 仕上げのレビュー(コミット d68d12f9)の指摘に対応する追加(test-writer 2026-12-10)
//
// - 指摘4(契約4「Recent Folders の行と同じ書き方」): 知っているルートに当たった組の見出しの `path` は、ルートの URI から得た
//   パスを**解かずに**(シンボリックリンクを辿らない)、home の下なら `~` にしたもの。当たらない組(作業フォルダそのもの)は
//   今のまま(実際のパス)。home との比べ方は字面(この試験は home がルートの字面の祖先かどうかがはっきりする形だけを使う)
// - 指摘7: `dashboard_known_roots` のパスの読み方は、アプリの `Uri::parse`(`src/fs/uri.rs`)と同じ=`file://` を外すだけで
//   **パーセントを解かない**(名前に `%` を含むフォルダが当たる)。上の判断の記録の「パーセントを解いた絶対パス(要件76 の
//   `validate_terminal_cwd` と同じ読み方)」はこれで置き換える(それを確かめていた判定は元から無い)
// - 指摘6(a): `tmux_list` は `roots` が Some(Dashboard)のときは使わない `rows` を作らない(`build_rows` を呼ばず空)。
//   ソース走査: `rows` を束ねる式の中で、`build_rows(` より前に `known`(または `roots`)を見る
// ---------------------------------------------------------------------------

#[test]
fn ac98_2_a_matched_group_heading_path_is_the_known_root_as_written_not_its_target() {
    let t = tree();
    let link_root = t.base.join("root-link"); // → notes
    let known_roots = known(&[&link_root]);
    let sessions = vec![session("$1", "a", &t.base, 0, 5)];
    let panes = vec![pane("$1", &t.base.join("notes/sub"), "", true)];

    let groups = build_dashboard_groups(&sessions, &panes, &known_roots, &t.base, 5, &HashMap::new());
    assert_eq!(roots_of(&groups), vec![file_uri(&link_root)]);
    assert_eq!(groups[0].name, "root-link", "the name of the root as written");
    assert_eq!(groups[0].path, "~/root-link", "the root as written from home, not its target (~/notes)");

    let outside = t.base.join("elsewhere");
    let groups = build_dashboard_groups(&sessions, &panes, &known_roots, &outside, 5, &HashMap::new());
    assert_eq!(
        groups[0].path,
        link_root.display().to_string(),
        "outside home: the root's path as written, not the real path {}",
        t.base.join("notes").display()
    );
}

/// macOS の tempdir は /var/folders/…(= /private/var/folders/… へのリンク)。URI に /var で書いた知っているルートは /var のまま。
#[test]
fn ac98_2_a_matched_group_heading_path_keeps_var_as_written() {
    let t = tree();
    if t.raw == t.base {
        return; // tempdir がリンクを通らない OS
    }
    let raw_notes = t.raw.join("notes");
    let known_roots = vec![(format!("file://{}/", raw_notes.display()), raw_notes.clone())];
    let sessions = vec![session("$1", "a", &t.base, 0, 5)];
    let panes = vec![pane("$1", &t.base.join("notes/sub"), "", true)];

    let groups = build_dashboard_groups(&sessions, &panes, &known_roots, &t.raw, 5, &HashMap::new());
    assert_eq!(groups[0].path, "~/notes", "home written the same way → from home");

    let outside = t.raw.join("elsewhere");
    let groups = build_dashboard_groups(&sessions, &panes, &known_roots, &outside, 5, &HashMap::new());
    assert_eq!(groups[0].path, raw_notes.display().to_string(), "outside home: /var/… as written, not /private/var/…");
}

#[test]
fn ac98_2_an_unmatched_group_heading_path_stays_the_real_path() {
    let t = tree();
    let sessions = vec![session("$1", "a", &t.base, 0, 5)];
    let panes = vec![pane("$1", &t.base.join("link"), "", true)]; // link → notes/sub
    let groups = build_dashboard_groups(&sessions, &panes, &[], &t.base, 5, &HashMap::new());
    assert_eq!(roots_of(&groups), vec![file_uri(&t.base.join("notes/sub"))]);
    assert_eq!(groups[0].path, "~/notes/sub", "the working folder itself: its real path (as before)");
}

#[test]
fn ac98_1_known_roots_read_percent_signs_as_written_like_the_app_uri() {
    let uris: Vec<String> = ["file:///a/100%25", "file:///a/a%20b", "file:///a/100%", "file:///a/%E3%81%82/x"]
        .iter()
        .map(|s| s.to_string())
        .collect();
    let got = dashboard_known_roots(&uris);
    assert_eq!(
        got.iter().map(|(u, _)| u.as_str()).collect::<Vec<_>>(),
        ["file:///a/100%25", "file:///a/a%20b", "file:///a/100%", "file:///a/%E3%81%82/x"],
        "every file:// URI with an absolute path is kept (Uri::parse reads them all)"
    );
    assert_eq!(got[0].1, PathBuf::from("/a/100%25"), "not decoded to /a/100%");
    assert_eq!(got[1].1, PathBuf::from("/a/a%20b"), "not decoded to /a/a b");
    assert_eq!(got[2].1, PathBuf::from("/a/100%"));
    assert_eq!(got[3].1, PathBuf::from("/a/%E3%81%82/x"));
}

#[test]
fn ac98_1_a_known_root_with_a_percent_in_its_name_takes_the_sessions_under_it() {
    let t = tree();
    let odd = t.base.join("a%20b");
    std::fs::create_dir_all(odd.join("sub")).unwrap();
    std::fs::create_dir_all(t.base.join("a b")).unwrap(); // 解いた名前のフォルダもある(こちらには当たらない)
    let uris = vec![file_uri(&odd)];
    let known_roots = dashboard_known_roots(&uris);
    assert_eq!(known_roots, vec![(file_uri(&odd), odd.clone())], "the folder as the app writes it (file:// + the raw path)");

    let sessions = vec![session("$1", "s", &odd, 0, 1)];
    let panes = vec![pane("$1", &odd.join("sub"), "", true)];
    let groups = build_dashboard_groups(&sessions, &panes, &known_roots, &t.base, 1, &HashMap::new());
    assert_eq!(roots_of(&groups), vec![file_uri(&odd)], "the session under a%20b belongs to the known root a%20b");
    assert_eq!(groups[0].rows[0].folder, "sub");
}

#[test]
fn ac98_3_tmux_list_builds_no_panel_rows_for_the_dashboard() {
    let code = commands_tmux_code();
    let body = fn_body(&code, "tmux_list");
    assert_eq!(body.matches("build_rows(").count(), 1, "tmux_list calls build_rows once");
    let at = body.find("build_rows(").unwrap();
    let stmt = body[..at].rfind("let rows").expect("tmux_list binds `let rows`");
    let expr = &body[stmt..at];
    assert!(
        expr.contains("known") || expr.contains("roots"),
        "with `roots` (the Dashboard) the unused panel rows are not built: the `rows` expression looks at `known`/`roots` before build_rows: {expr}"
    );
}
