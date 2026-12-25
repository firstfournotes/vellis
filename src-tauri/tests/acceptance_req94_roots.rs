//! 要件94 段階2b(root ごとの組・契約16)の受け入れテスト — root の決め方・マシン → root → 行の組・リモートの root・触らないもの
//! (AC-94-25・26・27・29。画面の AC-94-28 は周回2 で `AgentsWindowView.*.wiring.test.ts` に書く)。
//! docs/requirements/req-94.md「段階2b: root ごとの組(契約16)」。
//!
//! 判定するもの:
//! - AC-94-25: root を決める純関数 `git_root::resolve_root`(ファイルの木を `git_at` で差し替える)が、`.git` フォルダ → その親・
//!   worktree の `.git` ファイル(`gitdir: <X>/.git/worktrees/<名前>`・相対パスも)→ X・サブモジュールなどそれ以外の `.git` ファイル → そのフォルダ・
//!   壊れた / 読めない `.git` ファイル → そのフォルダ・git の外 → cwd そのもの・cwd なし → Other(None)を返す。深さの上限(64)で止まる。
//!   同じ cwd の結果はためる(`RootCache`: 2 回目は木を読まない)。本物の一時フォルダ(`git init`・`git worktree add`)と、本物のファイルを読む
//!   `read_git_entry`(先頭 1 行・4 KiB まで)で 1 本ずつ
//! - AC-94-26: 一覧を組み立てる純関数: 行に root を付ける `attach_roots`(`~` の cwd を home で戻して引く)・`group_by_root` の並び
//!   (待ちのある root が先・名前の順で大文字小文字を区別しない・Other は最後・0 件は出ない〔要件124 で「窓を渡さないとき」に。窓のある root は 0 件でも出る〕)・同じフォルダ名の root の親のフォルダの添え・
//!   root の中の行の並び(契約5)・`MachineGroup::roots()` と JSON の `roots`(`places` もデータとして残る)・つながらないマシンの薄い行も root の組に残り、
//!   待ちの数(StatusBar)には数えない。This Mac とリモートの結果に root が付く配線(state.rs の走査)
//! - AC-94-27: `REMOTE_COMMAND` を /bin/sh で、偽の木(`.git` フォルダ・worktree の `.git` ファイル・相対の gitdir・サブモジュール・大きな `.git`・git の外)と
//!   偽の claude に当てる実機のテスト → `parse_remote_output` → 行ごとの root。cwd に `"` や `$(…)` を含んでも、cwd そのものに落ちて、何も実行されない。
//!   root の節の無い古い形・終わりの印の欠けた節も読める(root は cwd そのもの)。コマンドの root の部分は印の中・4 KiB と 64 段の上限・git のコマンドを使わない(走査)
//! - AC-94-29: 段階2b で足したコード(`src/git_root.rs` と `src/agents/**`)に AC-94-12 の禁止の文字列が無い。`git_root.rs` はプロセスを起こさず・
//!   ネットワークに出ず・フォルダの一覧を読まず・`.git` を丸ごと読まない
//!
//! 見出しの文字(`name (n)` / `name (n · k waiting)`)は TS の `rootHeading`(src/lib/agents/roots.acceptance.test.ts)。
//!
//! ## 公開の形(implementer はこれに合わせる)
//! - 新しいモジュール `vellis_lib::git_root`(`src-tauri/src/git_root.rs`。`agents/` の外=既存の AC-94-12 の走査「agents/ でファイルを読むのは
//!   window_state.rs だけ」と両立させるため。git の root の決め方は Agents に限らない):
//!   - `pub const MAX_ROOT_DEPTH: usize = 64;` 見るフォルダの数(cwd 自身を含む)の上限
//!   - `pub const GIT_FILE_MAX_BYTES: usize = 4096;` `.git` ファイルの先頭 1 行の上限
//!   - `#[derive(Clone, Debug, PartialEq, Eq)] pub enum GitEntry { Missing, Dir, File(String), Unreadable }`(`File` は先頭 1 行・改行を除く・4 KiB まで)
//!   - `pub fn resolve_root(cwd: Option<&str>, git_at: &dyn Fn(&str) -> GitEntry) -> Option<String>`(`git_at(dir)` は `<dir>/.git` の見え方)
//!   - `pub fn read_git_entry(dir: &str) -> GitEntry`(本物のファイル。`<dir>/.git` だけを見る)
//!   - `pub struct RootCache` / `RootCache::new()` / `fn root_of(&mut self, cwd: Option<&str>, git_at: &dyn Fn(&str) -> GitEntry) -> Option<String>`
//! - `vellis_lib::agents::table`:
//!   - `#[derive(Clone, Debug, PartialEq, Eq, Serialize)] pub struct RowRoot { pub path: String, pub display_path: String }`(絶対パスと `~` に縮めたもの)
//!   - `AgentRow` に `pub root: Option<RowRoot>`(None = Other)
//!   - `pub fn attach_roots(rows: &mut [AgentRow], home: Option<&str>, root_of: &mut dyn FnMut(&str) -> Option<String>)`
//!     (cwd の無い行は None のまま・`root_of` を呼ばない。`~` / `~/…` の cwd は home で戻してから `root_of` に渡す。display_path は home で縮める)
//!   - `#[derive(Clone, Debug, PartialEq, Serialize)] pub struct RootGroup { pub path: Option<String>, pub display_path: Option<String>, pub name: String,
//!     pub parent_hint: Option<String>, pub waiting: usize, pub rows: Vec<AgentRow> }`
//!   - `pub fn group_by_root(rows: Vec<AgentRow>) -> Vec<RootGroup>`
//!   - `impl MachineGroup { pub fn roots(&self) -> Vec<RootGroup> }`(places の全部の行を group_by_root)。`MachineGroup` の欄は変えず、
//!     JSON にだけ `roots` を足す(Serialize を手で書く・`#[serde(into = …)]` など)
//! - `vellis_lib::agents::remote`:
//!   - `pub const REMOTE_MARK_ROOTS_BEGIN: &str = "__VELLIS_ROOTS_BEGIN__"` / `REMOTE_MARK_ROOTS_END = "__VELLIS_ROOTS_END__"`
//!     (`__VELLIS_TMUX_END__` の後・`__VELLIS_REMOTE_END__` の前。節の中の行の形は implementer が決める)
//!   - `impl RemoteRead { pub fn root_of(&self, cwd: Option<&str>) -> Option<String> }`(None → None・節に無い cwd → cwd そのもの)
//!
//! ## 赤の源
//! `vellis_lib::git_root`・`table::{RowRoot, RootGroup, attach_roots, group_by_root}`・`AgentRow.root`・`MachineGroup::roots`・
//! `remote::{REMOTE_MARK_ROOTS_BEGIN, REMOTE_MARK_ROOTS_END}`・`RemoteRead::root_of` が無いのでコンパイルで赤。
//!
//! ## 判断の記録(test-writer 2026-12-09)
//! - root は「絶対パス」と「`~` に縮めたもの」の 2 つを行に持たせる(`RowRoot`)。マシンごとに home が違い(リモートは `$HOME`)、
//!   `MachineGroup` は home を持たないので、縮めるのは root を付けるとき(`attach_roots`)にする
//! - 行の cwd は表示用に `~` で縮めてあるので、`attach_roots` は home で戻してから root を引く(`attach_tmux_sessions` と同じく、組み立てた行に後から付ける。
//!   `MergeInput` / `RemoteRowsInput` に欄を足すと既存テストのリテラルが壊れるため)
//! - `MachineGroup` に欄を足すと既存テスト(acceptance_req94_status.rs・acceptance_req94_remote.rs)の `MachineGroup { … }` のリテラルが壊れるので、
//!   欄は変えず `roots()` と JSON の `roots` で出す
//! - 深さの上限は「見るフォルダの数」(cwd 自身を含めて 64)。超えたら cwd そのもの
//! - 相対の gitdir は `.git` ファイルのあるフォルダから解く(git の `worktree.useRelativePaths` の形 `gitdir: ../../.git/worktrees/x`)
//! - worktree の名前は 1 段だけ(`<X>/.git/worktrees/<名前>`)。名前が空・2 段以上はそれ以外のファイル(そのフォルダ)とみる。
//!   素のリポジトリ(`/srv/repo.git/worktrees/x`)は契約の字面どおりそれ以外に当たるが、判断が分かれるのでテストにしない
//! - cwd が空の文字列は「cwd なし」(Other)とみる
//! - 同じ名前の root どうしは path の順(並びが取り直しのたびに入れ替わらないように)
//! - root の見出しの待ちの数(`RootGroup.waiting`)は場所の組と同じく rank 0 の行の数(薄い行も含む)。StatusBar の数は今までどおり薄い行を数えない

use std::cell::{Cell, RefCell};
use std::collections::{BTreeSet, HashMap};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use vellis_lib::agents::claude_cli::ClaudeSession;
use vellis_lib::agents::remote::{
    parse_remote_output, remote_rows, RemoteRowsInput, REMOTE_COMMAND, REMOTE_MARK_END, REMOTE_MARK_ROOTS_BEGIN,
    REMOTE_MARK_ROOTS_END, REMOTE_MARK_TMUX_END,
};
use vellis_lib::agents::table::{
    all_machines_of, attach_roots, display, group_by_root, machines_of, rank, remote_machine_group, waiting_count_of_machines,
    AgentRow, Origin, RemoteMachine, RemotePhase, RootGroup, RowRoot, RowStatus, THIS_MAC,
};
use vellis_lib::git_root::{read_git_entry, resolve_root, GitEntry, RootCache, GIT_FILE_MAX_BYTES, MAX_ROOT_DEPTH};

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const NOW: u64 = 1_796_328_999_000;

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn strip_line_comments(src: &str) -> String {
    src.lines()
        .map(|line| match line.find("//") {
            Some(i) if i == 0 || !line[..i].ends_with(':') => &line[..i],
            _ => line,
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn code(rel: &str) -> String {
    let path = manifest_dir().join("src").join(rel);
    strip_line_comments(&std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("cannot read {}: {e}", path.display())))
}

/// `fn name` の本体(最初の `{` から釣り合う `}` まで)。
fn fn_body(code: &str, name: &str) -> String {
    let needle = format!("fn {name}(");
    let start = code.find(&needle).unwrap_or_else(|| panic!("no `{needle}` in the source"));
    let open = code[start..].find('{').expect("fn body opens") + start;
    let mut depth = 0usize;
    for (i, c) in code[open..].char_indices() {
        match c {
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    return code[open..=open + i].to_string();
                }
            }
            _ => {}
        }
    }
    panic!("unbalanced fn body for {name}");
}

/// 差し替えの木: `<dir>/.git` の見え方を dir ごとに。無い dir は Missing。
fn tree(entries: &[(&str, GitEntry)]) -> HashMap<String, GitEntry> {
    entries.iter().map(|(d, e)| (d.to_string(), e.clone())).collect()
}

fn file(line: &str) -> GitEntry {
    GitEntry::File(line.to_string())
}

/// `resolve_root` を木に当て、尋ねられた dir を順に返す。
fn resolve_logged(cwd: Option<&str>, tree: &HashMap<String, GitEntry>) -> (Option<String>, Vec<String>) {
    let asked: RefCell<Vec<String>> = RefCell::new(Vec::new());
    let git_at = |dir: &str| {
        asked.borrow_mut().push(dir.to_string());
        tree.get(dir).cloned().unwrap_or(GitEntry::Missing)
    };
    let root = resolve_root(cwd, &git_at);
    (root, asked.into_inner())
}

fn resolve(cwd: &str, tree: &HashMap<String, GitEntry>) -> Option<String> {
    resolve_logged(Some(cwd), tree).0
}

fn s(text: &str) -> Option<String> {
    Some(text.to_string())
}

fn row(key: &str, status: RowStatus, cwd: Option<&str>, root: Option<(&str, &str)>, changed_at_ms: u64) -> AgentRow {
    AgentRow {
        key: key.to_string(),
        kind: "claude",
        origin: Origin::Other { tty: None },
        display: display(&status),
        status,
        name: key.to_string(),
        cwd: cwd.map(str::to_string),
        session_id: None,
        pid: None,
        started_at_ms: None,
        changed_at_ms,
        msg: None,
        children: Vec::new(),
        active_children: 0,
        usage: None,
        root: root.map(|(path, display_path)| RowRoot { path: path.to_string(), display_path: display_path.to_string() }),
    }
}

/// root の付いた行(cwd は root と同じにしておく)。
fn rooted(key: &str, status: RowStatus, root: (&str, &str), changed_at_ms: u64) -> AgentRow {
    row(key, status, Some(root.1), Some(root), changed_at_ms)
}

fn keys(group: &RootGroup) -> Vec<&str> {
    group.rows.iter().map(|r| r.key.as_str()).collect()
}

fn names(groups: &[RootGroup]) -> Vec<&str> {
    groups.iter().map(|g| g.name.as_str()).collect()
}

fn make_executable(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
}

fn never_completed(_: &ClaudeSession) -> bool {
    false
}

/// 一時フォルダの本当のパス(macOS の /var → /private/var)。git は gitdir に本当のパスを書くので、比べる側もそれに合わせる。
fn canonical_tempdir() -> (tempfile::TempDir, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let real = std::fs::canonicalize(dir.path()).unwrap();
    (dir, real)
}

fn p(path: &Path) -> String {
    path.to_str().expect("utf-8 path").to_string()
}

/// 一時フォルダより上に `.git` が無い(git の外の確かめの前提)。
fn no_git_above(dir: &Path) -> bool {
    dir.ancestors().all(|a| !a.join(".git").exists())
}

// ---------------------------------------------------------------------------
// AC-94-25 — root の決め方(純関数・差し替えの木)
// ---------------------------------------------------------------------------

/// 1. `.git` がフォルダ → そのフォルダの親(= `.git` のあるフォルダ)。cwd から上へ順に見て、最初に当たったところで止まる(その上は見ない)。
///    入れ子のリポジトリは内側が勝つ。cwd の末尾の `/` は無視する。
#[test]
fn ac94_25_a_git_folder_gives_the_folder_holding_it() {
    let t = tree(&[("/w/repo", GitEntry::Dir), ("/w/repo/vendor/lib", GitEntry::Dir), ("/w", GitEntry::Dir)]);
    let (root, asked) = resolve_logged(Some("/w/repo/src/deep"), &t);
    assert_eq!(root, s("/w/repo"));
    assert_eq!(asked, vec!["/w/repo/src/deep", "/w/repo/src", "/w/repo"], "from the cwd up, one folder at a time, stopping at the first .git");
    assert_eq!(resolve("/w/repo", &t), s("/w/repo"), "the cwd is the repository itself");
    assert_eq!(resolve("/w/repo/src/", &t), s("/w/repo"), "a trailing slash changes nothing");
    assert_eq!(resolve("/w/repo/vendor/lib/x", &t), s("/w/repo/vendor/lib"), "the first .git up the chain wins (a nested repository)");
    assert_eq!(resolve("/w/other", &t), s("/w"));
    let at_top = tree(&[("/", GitEntry::Dir)]);
    assert_eq!(resolve("/srv/x", &at_top), s("/"), "a .git in / makes / the root");
}

/// 2. `.git` がファイルで `gitdir: <X>/.git/worktrees/<名前>` → X(もとのリポジトリ)。リポジトリの中の worktree(`.claude/worktrees/…` の形)も外の worktree も。
///    前後の空白と CR は除く。相対の gitdir は `.git` ファイルのあるフォルダから解く。
#[test]
fn ac94_25_a_worktree_git_file_gives_the_original_repository() {
    let t = tree(&[
        ("/w/repo", GitEntry::Dir),
        ("/w/repo/wts/req95", file("gitdir: /w/repo/.git/worktrees/req95")),
        ("/w/wt-out", file("gitdir: /w/repo/.git/worktrees/wt-out")),
        ("/w/wt-cr", file("gitdir:   /w/repo/.git/worktrees/wt-cr  \r")),
        ("/w/repo/wts/rel", file("gitdir: ../../.git/worktrees/rel")),
        ("/w/wt-rel", file("gitdir: ../repo/.git/worktrees/wt-rel")),
    ]);
    let (root, asked) = resolve_logged(Some("/w/repo/wts/req95/src-tauri"), &t);
    assert_eq!(root, s("/w/repo"), "a worktree inside the repository joins the repository");
    assert!(!asked.iter().any(|d| d == "/w/repo/wts" || d == "/w/repo"), "the walk stops at the worktree's .git file: {asked:?}");
    assert_eq!(resolve("/w/repo/wts/req95", &t), s("/w/repo"));
    assert_eq!(resolve("/w/wt-out/src", &t), s("/w/repo"), "a worktree outside the repository joins it too");
    assert_eq!(resolve("/w/wt-cr", &t), s("/w/repo"), "spaces and a CR around the path are dropped");
    assert_eq!(resolve("/w/repo/wts/rel/x", &t), s("/w/repo"), "a relative gitdir is read from the folder of the .git file");
    assert_eq!(resolve("/w/wt-rel", &t), s("/w/repo"), "…a sibling folder too");
}

/// 3. `.git` がファイルでそれ以外(サブモジュールの `<X>/.git/modules/…` など)・壊れている・読めない → その `.git` のあるフォルダ。
///    上に別の `.git` があっても、そこまでは行かない。
#[test]
fn ac94_25_other_broken_or_unreadable_git_files_give_their_own_folder() {
    let cases: Vec<(&str, GitEntry)> = vec![
        ("submodule (absolute)", file("gitdir: /w/repo/.git/modules/sub")),
        ("submodule (relative)", file("gitdir: ../.git/modules/sub")),
        ("nested submodule", file("gitdir: ../../.git/modules/a/modules/b")),
        ("empty file", file("")),
        ("not a gitdir line", file("garbage")),
        ("gitdir without a path", file("gitdir:")),
        ("worktrees without a name", file("gitdir: /w/x/.git/worktrees/")),
        ("a name of two parts", file("gitdir: /w/x/.git/worktrees/a/b")),
        ("unreadable", GitEntry::Unreadable),
    ];
    for (what, entry) in cases {
        let t = tree(&[("/w/repo", GitEntry::Dir), ("/w/repo/sub", entry), ("/w", GitEntry::Dir)]);
        let (root, asked) = resolve_logged(Some("/w/repo/sub/src"), &t);
        assert_eq!(root, s("/w/repo/sub"), "{what}: the folder of the .git file");
        assert_eq!(asked, vec!["/w/repo/sub/src", "/w/repo/sub"], "{what}: nothing above is looked at");
    }
}

/// 4. `/` まで当たらない → cwd そのもの(`/` も見る)。cwd が無い・空 → Other(None)で、木を読まない。
#[test]
fn ac94_25_outside_git_is_the_cwd_and_no_cwd_is_other() {
    let empty = tree(&[]);
    let (root, asked) = resolve_logged(Some("/tmp/scratch/a"), &empty);
    assert_eq!(root, s("/tmp/scratch/a"), "git の外: the cwd itself");
    assert_eq!(asked, vec!["/tmp/scratch/a", "/tmp/scratch", "/tmp", "/"], "up to / and no further");
    assert_eq!(resolve("/", &empty), s("/"));
    let (none, asked) = resolve_logged(None, &empty);
    assert_eq!(none, None, "no cwd → Other");
    assert!(asked.is_empty(), "no cwd: nothing is read");
    let (blank, asked) = resolve_logged(Some(""), &empty);
    assert_eq!(blank, None, "an empty cwd is no cwd → Other");
    assert!(asked.is_empty());
}

/// 5. 深さの上限: 見るフォルダは cwd 自身を含めて `MAX_ROOT_DEPTH`(64)まで。64 段目で当たれば root、65 段目なら cwd そのもの。
#[test]
fn ac94_25_the_walk_stops_at_the_depth_limit() {
    assert_eq!(MAX_ROOT_DEPTH, 64);
    let deep = |levels: usize| -> String { (1..=levels).map(|i| format!("/d{i}")).collect() };
    let t = tree(&[("/d1", GitEntry::Dir)]);

    let within = deep(MAX_ROOT_DEPTH);
    let (root, asked) = resolve_logged(Some(&within), &t);
    assert_eq!(root, s("/d1"), "the 64th folder looked at is still looked at");
    assert_eq!(asked.len(), MAX_ROOT_DEPTH);

    let beyond = deep(MAX_ROOT_DEPTH + 1);
    let (root, asked) = resolve_logged(Some(&beyond), &t);
    assert_eq!(root, Some(beyond.clone()), "past the limit: the cwd itself");
    assert!(asked.len() <= MAX_ROOT_DEPTH, "no more than {MAX_ROOT_DEPTH} folders are looked at: {}", asked.len());

    let very_deep = deep(1000);
    let (root, asked) = resolve_logged(Some(&very_deep), &tree(&[]));
    assert_eq!(root, Some(very_deep.clone()));
    assert!(asked.len() <= MAX_ROOT_DEPTH, "{}", asked.len());
}

/// 6. 同じ cwd の結果はためておく: 2 回目は木を読まない。違う cwd は読む。cwd なしは読まない。
#[test]
fn ac94_25_the_cache_reads_the_tree_once_per_cwd() {
    let t = tree(&[("/w/repo", GitEntry::Dir), ("/w/wt", file("gitdir: /w/repo/.git/worktrees/wt"))]);
    let reads = Cell::new(0usize);
    let git_at = |dir: &str| {
        reads.set(reads.get() + 1);
        t.get(dir).cloned().unwrap_or(GitEntry::Missing)
    };
    let mut cache = RootCache::new();
    assert_eq!(cache.root_of(Some("/w/repo/src"), &git_at), s("/w/repo"));
    let first = reads.get();
    assert!(first > 0, "the first time the tree is read");
    assert_eq!(cache.root_of(Some("/w/repo/src"), &git_at), s("/w/repo"));
    assert_eq!(reads.get(), first, "the second time for the same cwd, nothing is read");
    assert_eq!(cache.root_of(Some("/w/wt/x"), &git_at), s("/w/repo"));
    assert!(reads.get() > first, "another cwd is read");
    let after = reads.get();
    assert_eq!(cache.root_of(Some("/w/wt/x"), &git_at), s("/w/repo"));
    assert_eq!(cache.root_of(None, &git_at), None);
    assert_eq!(reads.get(), after);
}

// ---------------------------------------------------------------------------
// AC-94-25 — 本物のファイル
// ---------------------------------------------------------------------------

/// 7. `read_git_entry` は `<dir>/.git` だけを見る: 無い → Missing・フォルダ → Dir・ファイル → 先頭 1 行(改行を除く・4 KiB まで)・読めない → Unreadable。
#[test]
fn ac94_25_read_git_entry_reads_the_first_line_up_to_4_kib() {
    assert_eq!(GIT_FILE_MAX_BYTES, 4096);
    let (_keep, root) = canonical_tempdir();
    let plain = root.join("plain");
    std::fs::create_dir_all(&plain).unwrap();
    std::fs::write(plain.join("README"), "not git").unwrap();
    assert_eq!(read_git_entry(&p(&plain)), GitEntry::Missing);

    let repo = root.join("repo");
    std::fs::create_dir_all(repo.join(".git")).unwrap();
    assert_eq!(read_git_entry(&p(&repo)), GitEntry::Dir, "an empty .git folder is a .git folder");

    let wt = root.join("wt");
    std::fs::create_dir_all(&wt).unwrap();
    std::fs::write(wt.join(".git"), "gitdir: /x/repo/.git/worktrees/wt\nsecond line\n").unwrap();
    assert_eq!(read_git_entry(&p(&wt)), file("gitdir: /x/repo/.git/worktrees/wt"), "the first line only");

    let big = root.join("big");
    std::fs::create_dir_all(&big).unwrap();
    std::fs::write(big.join(".git"), format!("gitdir: {}\nsecond line\n", "a".repeat(10_000))).unwrap();
    match read_git_entry(&p(&big)) {
        GitEntry::File(line) => {
            assert!(line.len() <= GIT_FILE_MAX_BYTES, "cut to 4 KiB: {} bytes", line.len());
            assert!(line.starts_with("gitdir: aaaa"), "{}", &line[..line.len().min(40)]);
            assert!(!line.contains("second"), "nothing past the first line");
        }
        other => panic!("a big .git file is still a file: {other:?}"),
    }
    assert_eq!(resolve_root(Some(&p(&big.join("x"))), &read_git_entry), Some(p(&big)), "not a worktree line → its own folder");

    // 読めない .git ファイル(root で動かすと読めてしまうので、そのときは飛ばす)。
    let locked = root.join("locked");
    std::fs::create_dir_all(&locked).unwrap();
    std::fs::write(locked.join(".git"), "gitdir: /x/repo/.git/worktrees/locked\n").unwrap();
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(locked.join(".git"), std::fs::Permissions::from_mode(0o000)).unwrap();
    }
    // SAFETY: geteuid(2) has no preconditions.
    if unsafe { libc::geteuid() } != 0 {
        assert_eq!(read_git_entry(&p(&locked)), GitEntry::Unreadable);
        assert_eq!(resolve_root(Some(&p(&locked)), &read_git_entry), Some(p(&locked)), "unreadable → that folder");
    }
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(locked.join(".git"), std::fs::Permissions::from_mode(0o644)).unwrap();
    }
}

fn git_available() -> bool {
    Command::new("git").arg("--version").stdout(Stdio::null()).stderr(Stdio::null()).status().is_ok_and(|s| s.success())
}

/// 利用者の設定を読まない git(準備にだけ使う。実装は git のコマンドを使わない)。
fn git(dir: &Path, home: &Path, args: &[&str]) -> bool {
    Command::new("git")
        .current_dir(dir)
        .env("HOME", home)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .args(["-c", "user.name=Vellis Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main"])
        .args(args)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|s| s.success())
}

/// 8. 本物の一時フォルダ: `git init` と `git worktree add`(リポジトリの外と中)。本物のファイルを読む `read_git_entry` で、
///    本体の下・worktree の下はどちらも本体が root。サブモジュールの形の `.git` ファイルはそのフォルダ。git の外は cwd そのもの。
///    git が相対の gitdir を書ける版なら(`--relative-paths`)、それも本体。ためる形(`RootCache`)でも同じ。
#[test]
fn ac94_25_a_real_repository_and_its_worktrees_on_disk() {
    if !git_available() {
        eprintln!("skipped: no git to prepare the folders");
        return;
    }
    let (_keep, root) = canonical_tempdir();
    let repo = root.join("repo");
    std::fs::create_dir_all(repo.join("src/deep")).unwrap();
    assert!(git(&root, &root, &["init", "-q", "repo"]), "git init");
    assert!(git(&repo, &root, &["commit", "-q", "--allow-empty", "-m", "init"]), "a first commit");
    assert!(git(&repo, &root, &["worktree", "add", "-q", "-b", "outside", "../wt-out"]), "a worktree outside the repository");
    assert!(git(&repo, &root, &["worktree", "add", "-q", "-b", "inside", "wts/inner"]), "a worktree inside the repository");
    let wt_out = root.join("wt-out");
    let inner = repo.join("wts/inner");
    assert!(wt_out.join(".git").is_file() && inner.join(".git").is_file(), "the worktrees have a .git file");
    std::fs::create_dir_all(wt_out.join("sub")).unwrap();
    std::fs::create_dir_all(inner.join("x")).unwrap();
    let submodule = repo.join("mods/sub");
    std::fs::create_dir_all(submodule.join("y")).unwrap();
    std::fs::write(submodule.join(".git"), "gitdir: ../../.git/modules/sub\n").unwrap();
    let plain = root.join("plain/p");
    std::fs::create_dir_all(&plain).unwrap();

    let real = |cwd: &Path| resolve_root(Some(&p(cwd)), &read_git_entry);
    assert_eq!(real(&repo.join("src/deep")), Some(p(&repo)));
    assert_eq!(real(&repo), Some(p(&repo)));
    assert_eq!(real(&wt_out), Some(p(&repo)), "the worktree outside → the repository");
    assert_eq!(real(&wt_out.join("sub")), Some(p(&repo)));
    assert_eq!(real(&inner.join("x")), Some(p(&repo)), "the worktree inside (.claude/worktrees/…) → the repository");
    assert_eq!(real(&submodule.join("y")), Some(p(&submodule)), "a submodule's .git file → its own folder");
    if no_git_above(&root) {
        assert_eq!(real(&plain), Some(p(&plain)), "outside git → the cwd itself");
    } else {
        eprintln!("skipped the outside-git case: a .git above {}", root.display());
    }

    if git(&repo, &root, &["worktree", "add", "-q", "--relative-paths", "-b", "relative", "wts/rel"]) {
        let rel = repo.join("wts/rel");
        let line = std::fs::read_to_string(rel.join(".git")).unwrap();
        if line.trim_start().starts_with("gitdir: ..") {
            assert_eq!(real(&rel), Some(p(&repo)), "a relative gitdir written by git → the repository: {line}");
        }
    }

    let mut cache = RootCache::new();
    assert_eq!(cache.root_of(Some(&p(&inner.join("x"))), &read_git_entry), Some(p(&repo)));
    assert_eq!(cache.root_of(Some(&p(&inner.join("x"))), &read_git_entry), Some(p(&repo)));
}

// ---------------------------------------------------------------------------
// AC-94-26 — マシン → root → 行
// ---------------------------------------------------------------------------

/// 9. `attach_roots`: 行の cwd(`~` で縮めたもの)を home で戻して root を引き、絶対パスと `~` に縮めたものを付ける。cwd の無い行は None のまま(引かない)。
///    home が無ければ cwd はそのまま。
#[test]
fn ac94_26_attach_roots_gives_each_row_its_root() {
    let home = "/Users/me";
    let mut rows = vec![
        row("in-repo", RowStatus::Idle, Some("~/w/repo/src"), None, 1),
        row("outside-home", RowStatus::Idle, Some("/opt/tools/x"), None, 2),
        row("no-cwd", RowStatus::Idle, None, None, 3),
        row("home", RowStatus::Idle, Some("~"), None, 4),
    ];
    let mut asked: Vec<String> = Vec::new();
    let answers: HashMap<&str, &str> =
        [("/Users/me/w/repo/src", "/Users/me/w/repo"), ("/opt/tools/x", "/opt/tools/x"), ("/Users/me", "/Users/me")].into_iter().collect();
    attach_roots(&mut rows, Some(home), &mut |cwd: &str| {
        asked.push(cwd.to_string());
        answers.get(cwd).map(|r| r.to_string())
    });
    asked.sort();
    assert_eq!(asked, vec!["/Users/me", "/Users/me/w/repo/src", "/opt/tools/x"], "the absolute cwd is asked; the row without a cwd is not");
    let root_of = |key: &str| rows.iter().find(|r| r.key == key).unwrap().root.clone();
    assert_eq!(root_of("in-repo"), Some(RowRoot { path: "/Users/me/w/repo".into(), display_path: "~/w/repo".into() }));
    assert_eq!(root_of("outside-home"), Some(RowRoot { path: "/opt/tools/x".into(), display_path: "/opt/tools/x".into() }));
    assert_eq!(root_of("no-cwd"), None, "no cwd → Other");
    assert_eq!(root_of("home"), Some(RowRoot { path: "/Users/me".into(), display_path: "~".into() }));

    let mut remote = vec![row("r", RowStatus::Idle, Some("/home/u/p"), None, 1)];
    attach_roots(&mut remote, None, &mut |cwd: &str| Some(format!("{cwd}-root")));
    assert_eq!(remote[0].root, Some(RowRoot { path: "/home/u/p-root".into(), display_path: "/home/u/p-root".into() }), "no home: as it is");
}

/// 10. `group_by_root` の並び: 待ち(rank 0)のある root が先、その中と残りは名前の順(大文字小文字を区別しない)。Other は待ちがあっても最後。0 件の root は無い。
///     見出しの材料: 名前(フォルダ名・Other は "Other")・パス・`~` のパス・待ちの数(rank 0 の行の数)。root の中の行は契約5 の並び。
#[test]
fn ac94_26_group_by_root_orders_the_roots_and_their_rows() {
    let beta = ("/Users/me/w/beta", "~/w/beta");
    let kappa = ("/Users/me/w/Kappa", "~/w/Kappa");
    let alpha = ("/Users/me/w/alpha", "~/w/alpha");
    let big_b = ("/Users/me/w/Beta2", "~/w/Beta2");
    let gamma = ("/Users/me/w/gamma", "~/w/gamma");
    let rows = vec![
        rooted("beta-idle", RowStatus::Idle, beta, 50),
        rooted("gamma-idle", RowStatus::Idle, gamma, 10),
        rooted("kappa-perm", RowStatus::NeedsPermission, kappa, 20),
        row("other-idle", RowStatus::Idle, None, None, 30),
        row("other-answer", RowStatus::NeedsAnswer, None, None, 31),
        rooted("alpha-work", RowStatus::Working(None), alpha, 40),
        rooted("beta-you", RowStatus::NeedsYou(None), beta, 5),
        rooted("Beta2-done", RowStatus::Done, big_b, 60),
        rooted("beta-work-new", RowStatus::Working(None), beta, 70),
        rooted("beta-work-old", RowStatus::Working(None), beta, 60),
    ];
    let groups = group_by_root(rows, &[]);
    assert_eq!(
        names(&groups),
        vec!["beta", "Kappa", "alpha", "Beta2", "gamma", "Other"],
        "waiting roots first (beta, Kappa: by name ignoring case), then the rest by name ignoring case, Other last even when someone waits there"
    );
    let beta_group = &groups[0];
    assert_eq!(beta_group.path.as_deref(), Some("/Users/me/w/beta"));
    assert_eq!(beta_group.display_path.as_deref(), Some("~/w/beta"));
    assert_eq!(beta_group.waiting, 1);
    assert_eq!(beta_group.parent_hint, None, "a name used once has no parent folder added");
    assert_eq!(keys(beta_group), vec!["beta-you", "beta-work-new", "beta-work-old", "beta-idle"], "契約5: waiting → working (newest first) → idle");
    assert_eq!(groups[1].waiting, 1);
    assert_eq!(groups[2].waiting, 0);
    let other = groups.last().unwrap();
    assert_eq!(other.name, "Other");
    assert_eq!(other.path, None);
    assert_eq!(other.display_path, None);
    assert_eq!(other.parent_hint, None);
    assert_eq!(other.waiting, 1);
    assert_eq!(keys(other), vec!["other-answer", "other-idle"]);
    // 要件124 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-124.md 契約1 の 2・6): 「0 件の root は出ない」は、窓を渡さないときの期待として残す
    // (`group_by_root` に窓の root の引数が増え、ここでは `&[]`)。窓のある root は行が無くても組になる(下の 2 行。詳しくは acceptance_req124.rs)。
    for g in &groups {
        assert!(!g.rows.is_empty(), "no window given: no empty root: {}", g.name);
        assert_eq!(g.waiting, g.rows.iter().filter(|r| rank(&r.status) == 0).count(), "{}: waiting = the rows of rank 0", g.name);
    }
    assert!(group_by_root(Vec::new(), &[]).is_empty(), "no rows → no roots (not even Other)");
    let window_only = group_by_root(Vec::new(), &[RowRoot { path: "/Users/me/w/delta".into(), display_path: "~/w/delta".into() }]);
    assert_eq!(
        window_only.iter().map(|g| (g.name.as_str(), g.rows.len(), g.has_window)).collect::<Vec<_>>(),
        vec![("delta", 0, true)],
        "要件124: a root with a window is a group even with no rows"
    );

    let only_named = group_by_root(vec![rooted("a", RowStatus::Idle, alpha, 1)], &[]);
    assert_eq!(names(&only_named), vec!["alpha"], "no Other group when every row has a root");
}

/// 11. 同じマシンに同じフォルダ名の root が 2 つ以上あるときだけ、親のフォルダ(`~` で縮めた形)を添える。同じ名前どうしは path の順。
///     `/` の root の名前は "/"。
#[test]
fn ac94_26_same_folder_names_get_their_parent_folder() {
    let rows = vec![
        rooted("old", RowStatus::Idle, ("/Users/me/old/vellis", "~/old/vellis"), 1),
        rooted("srv", RowStatus::Idle, ("/srv/vellis", "/srv/vellis"), 2),
        rooted("new", RowStatus::Idle, ("/Users/me/new/vellis", "~/new/vellis"), 3),
        rooted("solo", RowStatus::Idle, ("/Users/me/w/solo", "~/w/solo"), 4),
        rooted("top", RowStatus::Idle, ("/", "/"), 5),
    ];
    let groups = group_by_root(rows, &[]);
    let vellis: Vec<&RootGroup> = groups.iter().filter(|g| g.name == "vellis").collect();
    assert_eq!(
        vellis.iter().map(|g| g.path.as_deref().unwrap()).collect::<Vec<_>>(),
        vec!["/Users/me/new/vellis", "/Users/me/old/vellis", "/srv/vellis"],
        "the same name: by path, so the order does not change between reads"
    );
    assert_eq!(
        vellis.iter().map(|g| g.parent_hint.as_deref()).collect::<Vec<_>>(),
        vec![Some("~/new"), Some("~/old"), Some("/srv")],
        "the parent folder, written with ~ when under home"
    );
    let solo = groups.iter().find(|g| g.name == "solo").unwrap();
    assert_eq!(solo.parent_hint, None);
    let top = groups.iter().find(|g| g.path.as_deref() == Some("/")).expect("the root of /");
    assert_eq!(top.name, "/");
}

/// 12. マシンの組は root の組を持つ: `MachineGroup::roots()` は places の全部の行を `group_by_root` したもの。JSON には `roots` が足され、
///     `places` も残る(データとして)。行の JSON に `root`(`{path, display_path}` か null)。RootGroup の JSON の綴りは TS の写しと同じ。
#[test]
fn ac94_26_machine_groups_carry_roots_in_their_json() {
    let repo = ("/Users/me/w/repo", "~/w/repo");
    let rows = vec![
        rooted("a", RowStatus::NeedsPermission, repo, 10),
        rooted("b", RowStatus::Idle, ("/Users/me/w/notes", "~/w/notes"), 20),
        row("c", RowStatus::Working(None), None, None, 30),
        rooted("d", RowStatus::Idle, repo, 40),
    ];
    let machines = machines_of(rows.clone());
    assert_eq!(machines.len(), 1);
    let mac = &machines[0];
    assert_eq!(mac.name, THIS_MAC);
    assert_eq!(mac.roots(), group_by_root(rows, &[]), "the machine's roots are its rows grouped by root");

    let json = serde_json::to_value(mac).unwrap();
    assert_eq!(json["name"], THIS_MAC);
    assert!(json["places"].is_array(), "places stay in the data: {json}");
    assert_eq!(json["roots"], serde_json::to_value(mac.roots()).unwrap(), "the JSON carries the roots");
    let first = &json["roots"][0];
    let fields: BTreeSet<&str> = first.as_object().unwrap().keys().map(String::as_str).collect();
    // 要件124 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-124.md 契約3 の 1: 窓のある組すべてに Show Window を出すため、組に窓の有無を持たせる): `has_window` を足す。
    assert_eq!(fields, ["display_path", "has_window", "name", "parent_hint", "path", "rows", "waiting"].into_iter().collect::<BTreeSet<_>>());
    assert_eq!(first["has_window"], false, "要件124: no window was given to machines_of");
    assert_eq!(first["name"], "repo");
    assert_eq!(first["path"], "/Users/me/w/repo");
    assert_eq!(first["display_path"], "~/w/repo");
    assert_eq!(first["waiting"], 1);
    assert_eq!(first["parent_hint"], serde_json::Value::Null);
    assert_eq!(first["rows"][0]["root"], serde_json::json!({ "path": "/Users/me/w/repo", "display_path": "~/w/repo" }));
    let other = json["roots"].as_array().unwrap().last().unwrap();
    assert_eq!(other["name"], "Other");
    assert_eq!(other["path"], serde_json::Value::Null);
    assert_eq!(other["rows"][0]["root"], serde_json::Value::Null);

    let empty = &machines_of(Vec::new())[0];
    assert!(empty.roots().is_empty());
    assert_eq!(serde_json::to_value(empty).unwrap()["roots"], serde_json::json!([]), "This Mac with no rows: no roots, the heading still comes");
}

/// 13. つながらないマシンの薄い行は、最後に取れた root の組に残る。StatusBar の待ちの数(`waiting_count_of_machines`)には数えない。
#[test]
fn ac94_26_a_failing_remote_keeps_its_faded_rows_in_their_roots() {
    let farm = ("/home/u/render-farm", "~/render-farm");
    let remote_rows_with_roots = vec![
        rooted("remote:mac-mini:pid:1", RowStatus::NeedsPermission, farm, 10),
        rooted("remote:mac-mini:pid:2", RowStatus::Idle, farm, 20),
        row("remote:mac-mini:bg:q", RowStatus::Idle, None, None, 30),
    ];
    let mut machine = RemoteMachine::new("mac-mini");
    machine.apply_rows(remote_rows_with_roots.clone(), NOW);
    let fresh = remote_machine_group(&machine);
    assert_eq!(fresh.roots(), group_by_root(remote_rows_with_roots.clone(), &[]));

    machine.apply_failure(RemotePhase::CantConnect { reason: "Connection timed out.".into() });
    let faded = remote_machine_group(&machine);
    assert!(faded.remote.as_ref().unwrap().stale, "the last rows are kept, faded");
    let roots = faded.roots();
    assert_eq!(names(&roots), vec!["render-farm", "Other"], "the faded rows stay in the roots they had");
    assert_eq!(roots, group_by_root(remote_rows_with_roots, &[]));

    let local = vec![rooted("terminal:1", RowStatus::NeedsAnswer, ("/Users/me/w/repo", "~/w/repo"), 5)];
    let machines = all_machines_of(local, &[machine]);
    assert_eq!(machines.len(), 2);
    assert_eq!(names(&machines[1].roots()), vec!["render-farm", "Other"]);
    assert_eq!(waiting_count_of_machines(&machines), 1, "the faded rows are not counted (契約15 (s8))");
}

/// 14. 配線(走査): This Mac の一覧(`snapshot`)は、場所の組を作る前に本物のファイルで root を付ける(`RootCache` にためる)。
///     リモートの結果(`apply_remote_result`)は、その回の出力の root(`RemoteRead::root_of`)を行に付けてから覚える。
#[test]
fn ac94_26_the_snapshot_and_the_remote_results_attach_roots() {
    let state = code("agents/state.rs");
    assert!(state.contains("RootCache"), "AgentsState keeps a RootCache (the same cwd is not walked again)");
    let snapshot = fn_body(&state, "snapshot");
    let attach = snapshot.find("attach_roots(").expect("snapshot attaches the roots to This Mac's rows");
    let group = snapshot.find("all_machines_of(").expect("snapshot groups the machines");
    assert!(attach < group, "the roots are attached before the rows are grouped");
    assert!(snapshot.contains("read_git_entry"), "This Mac's roots come from the real .git files");
    let remote = fn_body(&state, "apply_remote_result");
    let attach = remote.find("attach_roots(").expect("apply_remote_result attaches the roots of the run");
    let keep = remote.find("apply_rows(").expect("apply_remote_result keeps the rows");
    assert!(attach < keep, "the rows are kept with their roots (so the faded rows keep them)");
    assert!(remote.contains("root_of("), "the roots come from the run's output (RemoteRead::root_of)");
    assert!(!remote.contains("read_git_entry"), "a remote's roots never come from this Mac's files");
}

// ---------------------------------------------------------------------------
// AC-94-27 — リモートの root(実機の /bin/sh)
// ---------------------------------------------------------------------------

/// `REMOTE_COMMAND` を 1 回(sshd 無し。acceptance_req94_remote.rs の 16 と同じ環境の作り方。tmux は一時のソケットのフォルダ)。
fn run_remote_command(home: &Path, tmux_tmpdir: &Path) -> String {
    let mut child = Command::new("/bin/sh")
        .arg("-c")
        .arg(REMOTE_COMMAND)
        .env_clear()
        .env("HOME", home)
        .env("ZDOTDIR", home)
        .env("SHELL", "/bin/sh")
        .env("PATH", "/usr/bin:/bin")
        .env("TERM", "dumb")
        .env("TMUX_TMPDIR", tmux_tmpdir)
        .current_dir(home)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .expect("spawn /bin/sh");
    let mut stdout = child.stdout.take().unwrap();
    let reader = std::thread::spawn(move || {
        let mut buf = Vec::new();
        stdout.read_to_end(&mut buf).unwrap();
        String::from_utf8_lossy(&buf).into_owned()
    });
    let deadline = Instant::now() + Duration::from_secs(30);
    loop {
        if child.try_wait().unwrap().is_some() {
            break;
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            panic!("the remote command must finish on its own");
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    reader.join().unwrap()
}

/// 偽の claude が返す 1 行の JSON(実機と同じく 1 行・`"cwd": "…"` の形)。
fn agents_line(sessions: &[(&str, Option<&str>)]) -> String {
    let items: Vec<String> = sessions
        .iter()
        .enumerate()
        .map(|(i, (name, cwd))| {
            let cwd = cwd.map(|c| format!("\"cwd\": {}, ", serde_json::to_string(c).unwrap())).unwrap_or_default();
            format!(
                "{{\"id\": \"s{i}\", {cwd}\"kind\": \"interactive\", \"startedAt\": 1796328000000, \"sessionId\": \"0000000{i}-1111-4111-8111-111111111111\", \"name\": \"{name}\", \"status\": \"idle\"}}"
            )
        })
        .collect();
    format!("[{}]", items.join(", "))
}

/// 出力から root の節を(印の行ごと)取り除く=段階2 の形。
fn without_roots_section(stdout: &str) -> String {
    let mut out = Vec::new();
    let mut inside = false;
    for line in stdout.lines() {
        let trimmed = line.trim_end();
        if trimmed == REMOTE_MARK_ROOTS_BEGIN {
            inside = true;
            continue;
        }
        if inside {
            if trimmed == REMOTE_MARK_ROOTS_END {
                inside = false;
            }
            continue;
        }
        out.push(line);
    }
    out.join("\n") + "\n"
}

/// 15. 実機(sshd 無し): 偽の木と偽の claude に `REMOTE_COMMAND` を当てると、`parse_remote_output` の結果から cwd ごとの root が決まる
///     (本体の下・中の worktree・外の worktree(相対の gitdir)・サブモジュール・大きな `.git`・git の外)。`"` や `$(…)` を含む cwd は cwd そのものに落ち、
///     何も実行されない。cwd の無いセッションは Other。行に付けると `~` の形も付く。root の節の無い古い形・終わりの印の欠けた節も読め、root は cwd そのもの。
#[test]
fn ac94_27_the_remote_command_finds_the_root_of_each_cwd() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }
    let (_keep, t) = canonical_tempdir();
    let home = t.join("home");
    let w = home.join("w");
    let repo = w.join("repo");
    let mk = |path: &Path| std::fs::create_dir_all(path).unwrap();
    mk(&repo.join(".git/worktrees/req95"));
    mk(&repo.join("src/deep"));
    let inner = repo.join("wts/req95");
    mk(&inner.join("my dir"));
    std::fs::write(inner.join(".git"), format!("gitdir: {}\n", p(&repo.join(".git/worktrees/req95")))).unwrap();
    let wt_out = w.join("wt-out");
    mk(&wt_out.join("x"));
    std::fs::write(wt_out.join(".git"), "gitdir: ../repo/.git/worktrees/wt-out\n").unwrap();
    let sub = repo.join("mods/sub");
    mk(&sub.join("x"));
    std::fs::write(sub.join(".git"), "gitdir: ../../.git/modules/sub\n").unwrap();
    let big = w.join("big");
    mk(&big.join("y"));
    std::fs::write(big.join(".git"), format!("gitdir: {}\nsecond\n", "a".repeat(10_000))).unwrap();
    let plain = home.join("plain/p");
    mk(&plain);
    let quote = home.join("plain/we\"ird");
    mk(&quote);
    let pwned = t.join("pwned");
    let inject = format!("{}/$(touch {}1)`touch {}2`;touch {}3", p(&home.join("plain")), p(&pwned), p(&pwned), p(&pwned));
    let tmux_dir = t.join("tmux");
    mk(&tmux_dir);

    let cases: Vec<(&str, String, Option<String>)> = vec![
        ("deep", p(&repo.join("src/deep")), Some(p(&repo))),
        ("repo", p(&repo), Some(p(&repo))),
        ("inner", p(&inner), Some(p(&repo))),
        ("inner-space", p(&inner.join("my dir")), Some(p(&repo))),
        ("wt-out", p(&wt_out.join("x")), Some(p(&repo))),
        ("sub", p(&sub.join("x")), Some(p(&sub))),
        ("big", p(&big.join("y")), Some(p(&big))),
        ("plain", p(&plain), Some(p(&plain))),
        ("quote", p(&quote), Some(p(&quote))),
        ("inject", inject.clone(), Some(inject.clone())),
    ];
    let outside_ok = no_git_above(&t);
    let mut sessions: Vec<(&str, Option<&str>)> = cases.iter().map(|(n, c, _)| (*n, Some(c.as_str()))).collect();
    sessions.push(("no-cwd", None));
    sessions.push(("deep-again", Some(cases[0].1.as_str())));
    let json = agents_line(&sessions);
    let bin = home.join(".local/bin");
    mk(&bin);
    let json_file = t.join("agents.json");
    std::fs::write(&json_file, &json).unwrap();
    std::fs::write(
        bin.join("claude"),
        format!(
            "#!/bin/sh\nif [ \"$1\" = \"agents\" ] && [ \"$2\" = \"--json\" ]; then cat '{}'; exit 0; fi\necho 'error: unknown command' >&2\nexit 1\n",
            p(&json_file)
        ),
    )
    .unwrap();
    make_executable(&bin.join("claude"));

    let stdout = run_remote_command(&home, &tmux_dir);
    for n in 1..=3 {
        assert!(!t.join(format!("pwned{n}")).exists(), "a cwd is never run as a command (pwned{n})\n--- stdout ---\n{stdout}");
    }
    assert!(stdout.contains(REMOTE_MARK_ROOTS_BEGIN) && stdout.contains(REMOTE_MARK_ROOTS_END), "the run prints the roots section\n--- stdout ---\n{stdout}");
    let section_start = stdout.find(REMOTE_MARK_ROOTS_BEGIN).unwrap();
    let section_end = stdout.find(REMOTE_MARK_ROOTS_END).unwrap();
    let section = &stdout[section_start..section_end];
    assert!(!section.contains(&"a".repeat(GIT_FILE_MAX_BYTES + 1)), "a .git file's line is cut to 4 KiB on the remote");
    assert!(!section.contains("second"), "only the first line of a .git file is sent");

    let read = parse_remote_output(&stdout).unwrap_or_else(|e| panic!("{e:?}\n--- stdout ---\n{stdout}"));
    assert_eq!(read.home.as_deref(), Some(p(&home).as_str()));
    for (name, cwd, expected) in &cases {
        if !outside_ok && matches!(*name, "plain" | "quote" | "inject") {
            continue;
        }
        assert_eq!(read.root_of(Some(cwd)), *expected, "{name}: the root of {cwd}\n--- section ---\n{section}");
    }
    assert_eq!(read.root_of(None), None, "no cwd → Other");

    // The rows of the run, with their roots (as apply_remote_result does).
    let mut rows = remote_rows(&RemoteRowsInput {
        host: "mac-mini",
        sessions: &read.sessions,
        ps: &read.ps,
        completed_unread: &never_completed,
        home: read.home.as_deref(),
        now_ms: NOW,
    });
    attach_roots(&mut rows, read.home.as_deref(), &mut |cwd: &str| read.root_of(Some(cwd)));
    let by_name = |name: &str| rows.iter().find(|r| r.name == name).unwrap_or_else(|| panic!("no row {name}"));
    let repo_root = Some(RowRoot { path: p(&repo), display_path: "~/w/repo".into() });
    for name in ["deep", "deep-again", "repo", "inner", "inner-space", "wt-out"] {
        assert_eq!(by_name(name).root, repo_root, "{name}: grouped under the repository");
    }
    assert_eq!(by_name("sub").root, Some(RowRoot { path: p(&sub), display_path: "~/w/repo/mods/sub".into() }));
    assert_eq!(by_name("no-cwd").root, None);
    if outside_ok {
        assert_eq!(by_name("plain").root, Some(RowRoot { path: p(&plain), display_path: "~/plain/p".into() }));
    }
    let groups = group_by_root(rows, &[]);
    let repo_group = groups.iter().find(|g| g.path.as_deref() == Some(p(&repo).as_str())).expect("a repo group");
    assert_eq!(repo_group.rows.len(), 6, "the repository and its worktrees are one group");
    assert_eq!(groups.last().unwrap().name, "Other");

    // 段階2 の形(root の節が無い)も読める: root は cwd そのもの。
    let old = without_roots_section(&stdout);
    assert!(!old.contains(REMOTE_MARK_ROOTS_BEGIN));
    let old_read = parse_remote_output(&old).unwrap_or_else(|e| panic!("an output without the roots section still reads: {e:?}"));
    assert_eq!(old_read.sessions, read.sessions);
    for (name, cwd, _) in &cases {
        assert_eq!(old_read.root_of(Some(cwd)), Some(cwd.clone()), "{name}: no section → the cwd itself");
    }
    assert_eq!(old_read.root_of(None), None);

    // 終わりの印の欠けた節: 節は無いものとして読む(tmux の節と同じ)。
    let broken: String = stdout
        .lines()
        .filter(|line| line.trim_end() != REMOTE_MARK_ROOTS_END)
        .map(|line| format!("{line}\n"))
        .collect();
    let broken_read = parse_remote_output(&broken).unwrap_or_else(|e| panic!("a broken roots section does not throw the run away: {e:?}"));
    assert_eq!(broken_read.sessions, read.sessions);
    for (name, cwd, _) in &cases {
        assert_eq!(broken_read.root_of(Some(cwd)), Some(cwd.clone()), "{name}: a broken section → the cwd itself");
    }
}

/// 16. 走査: root の節は tmux の節の後・終わりの印の前に 1 つだけ。コマンドは定数のまま(ASCII・ホストの置き場所なし)。
///     root の部分は 4 KiB(`.git` ファイルの先頭 1 行)と 64 段(たどる深さ)の上限を手で書き、git のコマンドを呼ばない。
#[test]
fn ac94_27_the_roots_part_of_the_command_is_bounded_and_runs_no_git() {
    assert_eq!(REMOTE_MARK_ROOTS_BEGIN, "__VELLIS_ROOTS_BEGIN__");
    assert_eq!(REMOTE_MARK_ROOTS_END, "__VELLIS_ROOTS_END__");
    let cmd: &'static str = REMOTE_COMMAND;
    assert!(cmd.is_ascii(), "plain sh");
    let pos = |needle: &str| cmd.find(needle).unwrap_or_else(|| panic!("REMOTE_COMMAND has no {needle}"));
    let tmux_end = pos(REMOTE_MARK_TMUX_END);
    let begin = pos(REMOTE_MARK_ROOTS_BEGIN);
    let end = pos(REMOTE_MARK_ROOTS_END);
    let remote_end = cmd.rfind(REMOTE_MARK_END).unwrap();
    assert!(tmux_end < begin && begin < end && end < remote_end, "TMUX_END < ROOTS_BEGIN < ROOTS_END < REMOTE_END");
    assert_eq!(cmd.matches(REMOTE_MARK_ROOTS_BEGIN).count(), 1);
    assert_eq!(cmd.matches(REMOTE_MARK_ROOTS_END).count(), 1);
    for placeholder in ["{host}", "{}", "{0}", "<host>"] {
        assert!(!cmd.contains(placeholder), "no placeholder for a host: {placeholder}");
    }

    let part = &cmd[tmux_end + REMOTE_MARK_TMUX_END.len()..remote_end];
    assert!(part.contains(".git"), "the roots part looks at .git:\n{part}");
    assert!(part.contains(&GIT_FILE_MAX_BYTES.to_string()), "the first line of a .git file is cut to {GIT_FILE_MAX_BYTES} bytes:\n{part}");
    assert!(part.contains(&MAX_ROOT_DEPTH.to_string()), "the walk up stops after {MAX_ROOT_DEPTH} folders:\n{part}");
    let words = part.split(|c: char| !(c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '.' || c == '/'));
    for word in words {
        assert!(word != "git" && !word.ends_with("/git"), "no git command on the remote (the .git files are read as files): {word:?}\n{part}");
    }

    let remote = code("agents/remote.rs");
    assert!(remote.contains("pub const REMOTE_COMMAND: &str"), "the command stays a constant");
    assert!(remote.contains("resolve_root("), "the remote's roots are decided by the same pure function as This Mac's");
}

// ---------------------------------------------------------------------------
// AC-94-29 — 段階2b で足したコードにも触らないものの決まり
// ---------------------------------------------------------------------------

fn stage2b_sources() -> Vec<(String, String)> {
    fn walk(dir: &Path, base: &Path, out: &mut Vec<(String, String)>) {
        let Ok(entries) = std::fs::read_dir(dir) else { return };
        let mut paths: Vec<_> = entries.map(|e| e.unwrap().path()).collect();
        paths.sort();
        for path in paths {
            if path.is_dir() {
                walk(&path, base, out);
            } else if path.extension().is_some_and(|e| e == "rs") {
                let rel = path.strip_prefix(base).unwrap().to_string_lossy().replace('\\', "/");
                out.push((rel, strip_line_comments(&std::fs::read_to_string(&path).unwrap())));
            }
        }
    }
    let base = manifest_dir().join("src");
    let mut out = Vec::new();
    walk(&base.join("agents"), &base, &mut out);
    out.push(("git_root.rs".to_string(), code("git_root.rs")));
    out
}

fn is_cjk(c: char) -> bool {
    matches!(c as u32, 0x3040..=0x30FF | 0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xFF00..=0xFFEF)
}

fn string_literals(code: &str) -> Vec<String> {
    let mut out = Vec::new();
    let bytes = code.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'"' && (i == 0 || bytes[i - 1] != b'\\') {
            let mut j = i + 1;
            while j < bytes.len() && !(bytes[j] == b'"' && bytes[j - 1] != b'\\') {
                j += 1;
            }
            if j < bytes.len() {
                out.push(code[i + 1..j].to_string());
            }
            i = j + 1;
        } else {
            i += 1;
        }
    }
    out
}

/// 17. AC-94-12 の禁止の文字列が、段階2b で足したコード(`git_root.rs` と `agents/**`)に無い。`git_root.rs` は文言が英語・プロセスを起こさない・
///     ネットワークに出ない・フォルダの一覧を読まない・`.git` を丸ごと読まない(先頭 1 行・4 KiB まで)。
#[test]
fn ac94_29_stage2b_code_keeps_the_rules_of_ac94_12() {
    const FORBIDDEN: &[&str] = &[
        ".claude",
        ".codex",
        ".credentials",
        "oauth",
        "api.anthropic.com",
        "SecItemCopyMatching",
        "find-generic-password",
        "Security.framework",
        "keychain",
        "Keychain",
    ];
    let sources = stage2b_sources();
    assert!(sources.iter().any(|(rel, _)| rel == "git_root.rs"), "src-tauri/src/git_root.rs exists");
    for (rel, code) in &sources {
        for needle in FORBIDDEN {
            // 要件104 で改めた(2026-12-13・docs/requirements/req-104.md 追補a の A8=要件94 契約12 の改め): agents/usage_log.rs だけは記録の数字を読むために
            // `.claude`(projects)と `.codex`(sessions)を名指してよい(中身の固定は acceptance_req104_window.rs)。ほかの文字列は今までどおり。
            // 要件104 ステージ2 で改めた(2026-12-14・追補a の A7): リモートで同じ数字を集計するコマンドを持つ agents/usage_remote.rs も同じ
            // (リモートの projects / sessions だけ。中身の固定は acceptance_req104_remote_command.rs・acceptance_req104_remote_wiring.rs)。
            if (rel == "agents/usage_log.rs" || rel == "agents/usage_remote.rs") && (*needle == ".claude" || *needle == ".codex") {
                continue;
            }
            // 要件122 で改めた(2026-12-21・区分=仕様の変更に合わせる。根拠=要件122 契約1・起案時判断 (a)): agents/subagents.rs は
            // `<home>/.claude/projects/*/<sessionId>/subagents/` の meta.json を読むため `.claude` だけを名指してよい(`.codex` とほかの文字列は
            // 今までどおり禁止。中身の固定は acceptance_req122.rs の ac122_safety_*)。前の期待= subagents.rs も `.claude` を含まない。
            if rel == "agents/subagents.rs" && *needle == ".claude" {
                continue;
            }
            // 要件122 ステージ2 で改めた(2026-12-21・区分=仕様の変更に合わせる。根拠=要件122 契約10・AC-122-11): リモートで同じ meta.json を読む
            // 決まった形のコマンドを持つ agents/subagents_remote.rs も `.claude` だけを名指してよい(`.codex` とほかは禁止のまま。中身の固定は
            // acceptance_req122_stage2.rs)。前の期待= subagents.rs までだけ。
            if rel == "agents/subagents_remote.rs" && *needle == ".claude" {
                continue;
            }
            assert!(!code.contains(needle), "{rel}: must not contain {needle:?} (契約12)");
        }
    }
    let git_root = code("git_root.rs");
    for needle in ["Command::new(", "std::process", "reqwest", "TcpStream", "http://", "https://"] {
        assert!(!git_root.contains(needle), "git_root.rs: no process, no network: {needle:?}");
    }
    assert!(!git_root.contains("read_dir("), "git_root.rs looks only at <dir>/.git, never lists a folder");
    assert!(
        !git_root.contains("read_to_string(") && !git_root.contains("fs::read("),
        "git_root.rs never reads a .git file whole (the first line, up to {GIT_FILE_MAX_BYTES} bytes)"
    );
    assert!(git_root.contains("GIT_FILE_MAX_BYTES"), "the read is bounded by the constant");
    for literal in string_literals(&git_root) {
        assert!(!literal.chars().any(is_cjk), "git_root.rs: string literal contains CJK: {literal:?}");
    }
}
