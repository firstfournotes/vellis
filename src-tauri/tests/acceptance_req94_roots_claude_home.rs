//! 要件94 段階2b 周回3(reviewer の差し戻しの直し)の受け入れテスト — root を決めるたどりは `~/.claude` の下を読まない
//! (契約16 の「安全」: cwd から上へたどるときに読むのは各フォルダの `.git` だけ…`~/.claude` の下は読まない(契約12))。
//! docs/requirements/req-94.md「段階2b: root ごとの組(契約16)」。AC-94-25・26・27 の補い(安全の節)。
//!
//! 判定するもの:
//! - This Mac: cwd が `<home>/.claude` そのもの・その下のとき、root を引く関数は `<home>/.claude` とその下のフォルダについて `.git` を一度も見ず
//!   (偽の `git_at` が尋ねられたフォルダを記録して確かめる)、root は cwd そのもの(git の外と同じ扱い。末尾の `/` は除く)。
//!   `<home>/.claudeX`・`<home>/x/.claude`(ホームの直下でない)・ほかのマシンの home の `.claude` は除外しない。`<home>` や `<home>/work` は今までどおり。
//!   同じ cwd の結果はためる(`RootCache`)。本物のファイル(`read_git_entry`)でも 1 本。state.rs の This Mac の配線はこの関数を通す(走査)
//! - リモート: `REMOTE_COMMAND` を /bin/sh で偽の木と偽の claude に当てる → root の節に `<home>/.claude` とその下の cwd の行が 1 つも無く
//!   (`c` / `d` / `f` / `u` の値・`.git` ファイルの中身とも)、`RemoteRead::root_of` はその cwd そのもの。比べとして `<home>/w/repo`・
//!   `<home>/.claudeX/p`・`<home>/x/.claude/q` の root は今までどおり決まる
//!
//! ## 公開の形(implementer はこれに合わせる)
//! - `vellis_lib::git_root`:
//!   `pub fn root_of_cwd_skipping_claude_home(cwd: &str, home: Option<&str>, cache: &mut RootCache, git_at: &dyn Fn(&str) -> GitEntry) -> Option<String>`
//!   - 空の cwd → `None`(何も尋ねない)
//!   - `home`(末尾の `/` は除く・空なら無いのと同じ)があり、cwd(末尾の `/` は除く)が `<home>/.claude` か `<home>/.claude/…` → `git_at` を呼ばずに cwd そのもの(末尾の `/` を除いたもの)
//!   - それ以外 → `cache.root_of(Some(cwd), git_at)`(今までどおり・ためる)
//! - `src/agents/state.rs` の `snapshot` は This Mac の root をこの関数で引く(`read_git_entry` をこの関数に渡す。`RootCache::root_of` を直に呼ばない)
//! - `REMOTE_COMMAND`: `"$HOME/.claude"` とその下の cwd は root の節に出さない(`c` 行も出さず、たどらない)。節に無い cwd は `RemoteRead::root_of` が cwd そのものにする(今の形)
//! - 注意: `src/agents/**` と `src/git_root.rs` は AC-94-12 / AC-94-29 の走査が文字列 `.claude` を禁じている(このテストファイルは対象外)。
//!   実装は名前を組み立てる(例: `format!(".{CLAUDE_EXECUTABLE}")`・sh では `"$vl_home/."claude`)。走査は変えない
//!
//! ## 赤の源
//! `git_root::root_of_cwd_skipping_claude_home` が無いのでコンパイルで赤(このファイルの全テスト)。関数が入ったあとは、
//! state.rs の配線の走査と、リモートのコマンドの除外(`REMOTE_COMMAND` が `~/.claude` の下をたどる)が assert で赤。
//!
//! ## 判断の記録(test-writer 2026-12-09)
//! - 除外は「ホームの直下の `.claude`」だけ(`<home>/.claudeX` や `<home>/x/.claude` は契約12 の `~/.claude` ではない)
//! - 除外した cwd の root は cwd そのもの(git の外と同じ扱い)。`<home>` が git のリポジトリ(dotfiles など)でも `<home>` にまとめない
//!   (まとめるには `<home>/.claude` の上へたどる前に `.claude` の中の `.git` を見ないと worktree かどうか分からないため、cwd そのものに決める)
//! - home が無い(`None`)ときは除外しない(どこが `~/.claude` か分からない。state.rs は home を常に渡す)
//! - `.` や `..` を含む cwd は見ない(OS から来る cwd は正規化されている)
//! - 除外の場所(git_root か table か)は公開の関数 1 つに決め、state.rs の配線はその関数を通すことを走査で確かめる

use std::cell::RefCell;
use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use vellis_lib::agents::claude_cli::ClaudeSession;
use vellis_lib::agents::remote::{
    parse_remote_output, remote_rows, RemoteRowsInput, REMOTE_COMMAND, REMOTE_MARK_ROOTS_BEGIN, REMOTE_MARK_ROOTS_END,
};
use vellis_lib::agents::table::{attach_roots, display, AgentRow, Origin, RowRoot, RowStatus};
use vellis_lib::git_root::{read_git_entry, root_of_cwd_skipping_claude_home, GitEntry, RootCache};

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const NOW: u64 = 1_796_328_999_000;
const HOME: &str = "/Users/u";
const CLAUDE_HOME: &str = "/Users/u/.claude";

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

/// `dir` が `base` そのものか、その下。
fn is_under(dir: &str, base: &str) -> bool {
    let dir = dir.trim_end_matches('/');
    dir == base || dir.starts_with(&format!("{base}/"))
}

/// 差し替えの木: `<dir>/.git` の見え方を dir ごとに。無い dir は Missing。
fn tree(entries: &[(&str, GitEntry)]) -> HashMap<String, GitEntry> {
    entries.iter().map(|(d, e)| (d.to_string(), e.clone())).collect()
}

/// ホームが dotfiles のリポジトリ・`~/.claude` にも `.git`(フォルダ)・`~/.claude/skills/alis` に worktree の `.git` ファイル、という木。
/// 除外が効かなければ、`~/.claude/…` の root は cwd そのものにならない。
fn home_tree() -> HashMap<String, GitEntry> {
    tree(&[
        (HOME, GitEntry::Dir),
        (CLAUDE_HOME, GitEntry::Dir),
        ("/Users/u/.claude/skills/alis", GitEntry::File("gitdir: /Users/u/w/repo/.git/worktrees/alis".into())),
        ("/Users/u/.claude/projects/p", GitEntry::File("gitdir: ../../../w/repo/.git/worktrees/p".into())),
        ("/Users/u/.claudeX", GitEntry::Dir),
        ("/Users/u/x", GitEntry::Dir),
        ("/Users/u/w/repo", GitEntry::Dir),
    ])
}

/// 新しい関数を木に当て、尋ねられた dir を順に返す。
fn root_logged(
    cwd: &str,
    home: Option<&str>,
    cache: &mut RootCache,
    tree: &HashMap<String, GitEntry>,
) -> (Option<String>, Vec<String>) {
    let asked: RefCell<Vec<String>> = RefCell::new(Vec::new());
    let git_at = |dir: &str| {
        asked.borrow_mut().push(dir.to_string());
        tree.get(dir).cloned().unwrap_or(GitEntry::Missing)
    };
    let root = root_of_cwd_skipping_claude_home(cwd, home, cache, &git_at);
    (root, asked.into_inner())
}

fn s(text: &str) -> Option<String> {
    Some(text.to_string())
}

fn row(key: &str, cwd: Option<&str>) -> AgentRow {
    let status = RowStatus::Idle;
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
        changed_at_ms: NOW,
        msg: None,
        children: Vec::new(),
        active_children: 0,
        usage: None,
        root: None,
    }
}

fn make_executable(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
}

fn never_completed(_: &ClaudeSession) -> bool {
    false
}

/// 一時フォルダの本当のパス(macOS の /var → /private/var)。
fn canonical_tempdir() -> (tempfile::TempDir, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let real = std::fs::canonicalize(dir.path()).unwrap();
    (dir, real)
}

fn p(path: &Path) -> String {
    path.to_str().expect("utf-8 path").to_string()
}

// ---------------------------------------------------------------------------
// This Mac — 差し替えの木
// ---------------------------------------------------------------------------

/// 1. cwd が `<home>/.claude` そのもの・その下(末尾の `/` 付きも)→ `<home>/.claude` とその下の `.git` を一度も尋ねず、root は cwd そのもの。
///    ホームが git のリポジトリでも、ホームにはまとめない。
#[test]
fn claude_home_cwds_are_never_walked_and_are_their_own_root() {
    let t = home_tree();
    let cases: &[(&str, &str)] = &[
        ("/Users/u/.claude", "/Users/u/.claude"),
        ("/Users/u/.claude/", "/Users/u/.claude"),
        ("/Users/u/.claude/skills/alis", "/Users/u/.claude/skills/alis"),
        ("/Users/u/.claude/skills/alis/", "/Users/u/.claude/skills/alis"),
        ("/Users/u/.claude/projects/p", "/Users/u/.claude/projects/p"),
        ("/Users/u/.claude/a/b/c", "/Users/u/.claude/a/b/c"),
    ];
    for (cwd, expected) in cases {
        let mut cache = RootCache::new();
        let (root, asked) = root_logged(cwd, Some(HOME), &mut cache, &t);
        let inside: Vec<&String> = asked.iter().filter(|d| is_under(d, CLAUDE_HOME)).collect();
        assert!(inside.is_empty(), "{cwd}: no .git under ~/.claude is looked at (契約16 安全・契約12), asked {inside:?}");
        assert_eq!(root, s(expected), "{cwd}: the cwd itself is its root (as outside git), asked {asked:?}");
        // 2 回目(ためたものがあっても無くても)も尋ねない。
        let (again, asked) = root_logged(cwd, Some(HOME), &mut cache, &t);
        assert!(asked.iter().all(|d| !is_under(d, CLAUDE_HOME)), "{cwd}: the second time too, asked {asked:?}");
        assert_eq!(again, s(expected));
    }
}

/// 2. ホームの末尾に `/` があっても同じ(`<home>/` → `<home>`)。
#[test]
fn a_home_with_a_trailing_slash_still_skips_its_claude_folder() {
    let t = home_tree();
    let mut cache = RootCache::new();
    let (root, asked) = root_logged("/Users/u/.claude/skills/alis", Some("/Users/u/"), &mut cache, &t);
    assert!(asked.iter().all(|d| !is_under(d, CLAUDE_HOME)), "asked {asked:?}");
    assert_eq!(root, s("/Users/u/.claude/skills/alis"));
}

/// 3. 除外しないもの: `<home>/.claudeX`(名前が違う)・`<home>/x/.claude`(ホームの直下でない)・ほかの home の `.claude`・
///    `<home>` そのもの・`<home>/work`・home が無いとき。今までどおりたどり、たどったフォルダを尋ねる。
#[test]
fn other_folders_are_walked_as_before() {
    let t = home_tree();
    let cases: &[(&str, Option<&str>, &str, &str)] = &[
        // cwd, home, root, 尋ねられるはずのフォルダ(cwd 自身)
        ("/Users/u/.claudeX/p", Some(HOME), "/Users/u/.claudeX", "/Users/u/.claudeX/p"),
        ("/Users/u/.claudeX", Some(HOME), "/Users/u/.claudeX", "/Users/u/.claudeX"),
        ("/Users/u/x/.claude/q", Some(HOME), "/Users/u/x", "/Users/u/x/.claude/q"),
        ("/Users/u/x/.claude", Some(HOME), "/Users/u/x", "/Users/u/x/.claude"),
        ("/Users/u", Some(HOME), "/Users/u", "/Users/u"),
        ("/Users/u/work", Some(HOME), "/Users/u", "/Users/u/work"),
        ("/Users/u/w/repo/src", Some(HOME), "/Users/u/w/repo", "/Users/u/w/repo/src"),
        // 別のマシン・別の人の home: その home の `.claude` だけが除外の対象
        ("/Users/u/.claude/skills/alis", Some("/home/me"), "/Users/u/w/repo", "/Users/u/.claude/skills/alis"),
        // home が無い: どこが ~/.claude か分からないので除外しない
        ("/Users/u/.claude/skills/alis", None, "/Users/u/w/repo", "/Users/u/.claude/skills/alis"),
        ("/Users/u/work", None, "/Users/u", "/Users/u/work"),
    ];
    for (cwd, home, expected, first) in cases {
        let mut cache = RootCache::new();
        let (root, asked) = root_logged(cwd, *home, &mut cache, &t);
        assert_eq!(root, s(expected), "{cwd} (home {home:?}): the root as before, asked {asked:?}");
        assert_eq!(asked.first().map(String::as_str), Some(*first), "{cwd} (home {home:?}): walked from the cwd as before");
    }
}

/// 4. 空の cwd は None(何も尋ねない)。同じ cwd の結果はためる(2 回目は木を読まない)。
#[test]
fn an_empty_cwd_is_other_and_the_cache_still_works() {
    let t = home_tree();
    let mut cache = RootCache::new();
    let (root, asked) = root_logged("", Some(HOME), &mut cache, &t);
    assert_eq!(root, None, "no cwd → Other");
    assert!(asked.is_empty());

    let (first, asked_first) = root_logged("/Users/u/work", Some(HOME), &mut cache, &t);
    assert_eq!(first, s(HOME));
    assert!(!asked_first.is_empty(), "the first time the tree is read");
    let (second, asked_second) = root_logged("/Users/u/work", Some(HOME), &mut cache, &t);
    assert_eq!(second, s(HOME));
    assert!(asked_second.is_empty(), "the same cwd is not walked again (RootCache), asked {asked_second:?}");
}

/// 5. 行に付けると(`attach_roots` の閉包でこの関数を使う=state.rs の形): `~/.claude/…` の行は cwd そのものの root(`~` の形も)、
///    ほかの行は今までどおり。`~/.claude` の下は尋ねられない。
#[test]
fn attached_rows_under_the_claude_folder_get_their_own_cwd() {
    let t = home_tree();
    let mut cache = RootCache::new();
    let asked: RefCell<Vec<String>> = RefCell::new(Vec::new());
    let git_at = |dir: &str| {
        asked.borrow_mut().push(dir.to_string());
        t.get(dir).cloned().unwrap_or(GitEntry::Missing)
    };
    let mut rows = vec![
        row("alis", Some("~/.claude/skills/alis")),
        row("claude-home", Some("~/.claude")),
        row("claudex", Some("~/.claudeX/p")),
        row("work", Some("~/work")),
        row("none", None),
    ];
    attach_roots(&mut rows, Some(HOME), &mut |cwd: &str| root_of_cwd_skipping_claude_home(cwd, Some(HOME), &mut cache, &git_at));
    let root_of = |key: &str| rows.iter().find(|r| r.key == key).unwrap().root.clone();
    assert_eq!(
        root_of("alis"),
        Some(RowRoot { path: "/Users/u/.claude/skills/alis".into(), display_path: "~/.claude/skills/alis".into() })
    );
    assert_eq!(root_of("claude-home"), Some(RowRoot { path: CLAUDE_HOME.into(), display_path: "~/.claude".into() }));
    assert_eq!(root_of("claudex"), Some(RowRoot { path: "/Users/u/.claudeX".into(), display_path: "~/.claudeX".into() }));
    assert_eq!(root_of("work"), Some(RowRoot { path: HOME.into(), display_path: "~".into() }));
    assert_eq!(root_of("none"), None);
    let asked = asked.into_inner();
    assert!(asked.iter().all(|d| !is_under(d, CLAUDE_HOME)), "no .git under ~/.claude is looked at, asked {asked:?}");
}

// ---------------------------------------------------------------------------
// This Mac — 本物のファイル
// ---------------------------------------------------------------------------

/// 6. 本物の一時フォルダ: `<home>/.claude/.git`(フォルダ)と `<home>/.claude/x/.git`(worktree の gitdir を書いたファイル)があっても、
///    `read_git_entry` は `<home>/.claude` とその下について呼ばれず、root は cwd そのもの。比べとして `<home>/w/repo` は今までどおり。
#[test]
fn real_files_under_the_claude_folder_are_not_read() {
    let (_keep, t) = canonical_tempdir();
    let home = t.join("home");
    let claude_home = home.join(".claude");
    let repo = home.join("w/repo");
    let mk = |path: &Path| std::fs::create_dir_all(path).unwrap();
    mk(&repo.join(".git/worktrees/x"));
    mk(&claude_home.join(".git"));
    mk(&claude_home.join("x/sub"));
    std::fs::write(claude_home.join("x/.git"), format!("gitdir: {}\n", p(&repo.join(".git/worktrees/x")))).unwrap();
    let home_s = p(&home);
    let claude_s = p(&claude_home);

    let asked: RefCell<Vec<String>> = RefCell::new(Vec::new());
    let git_at = |dir: &str| {
        asked.borrow_mut().push(dir.to_string());
        read_git_entry(dir)
    };
    let mut cache = RootCache::new();
    for cwd in [claude_home.join("x"), claude_home.join("x/sub"), claude_home.clone()] {
        let cwd = p(&cwd);
        let root = root_of_cwd_skipping_claude_home(&cwd, Some(&home_s), &mut cache, &git_at);
        assert_eq!(root, Some(cwd.clone()), "{cwd}: the cwd itself");
    }
    let inside: Vec<String> = asked.borrow().iter().filter(|d| is_under(d, &claude_s)).cloned().collect();
    assert!(inside.is_empty(), "read_git_entry is never called under ~/.claude, called for {inside:?}");

    let root = root_of_cwd_skipping_claude_home(&p(&repo.join("src")), Some(&home_s), &mut cache, &git_at);
    assert_eq!(root, Some(p(&repo)), "a repository elsewhere in the home is found as before");
}

// ---------------------------------------------------------------------------
// This Mac — 配線(走査)
// ---------------------------------------------------------------------------

/// 7. state.rs の This Mac の一覧(`snapshot`)は、root をこの関数で引く(`read_git_entry` はこの関数に渡すだけ。`RootCache::root_of` を直に呼ばない)。
///    home を渡す。
#[test]
fn the_snapshot_finds_roots_through_the_skipping_function() {
    let state = code("agents/state.rs");
    let snapshot = fn_body(&state, "snapshot");
    let call = snapshot
        .find("root_of_cwd_skipping_claude_home(")
        .expect("snapshot finds This Mac's roots with git_root::root_of_cwd_skipping_claude_home");
    // 呼び出しの引数(釣り合う `)` まで)。
    let open = call + "root_of_cwd_skipping_claude_home".len();
    let mut depth = 0usize;
    let mut close = snapshot.len();
    for (i, c) in snapshot[open..].char_indices() {
        match c {
            '(' => depth += 1,
            ')' => {
                depth -= 1;
                if depth == 0 {
                    close = open + i;
                    break;
                }
            }
            _ => {}
        }
    }
    let args = &snapshot[open..close];
    assert!(args.contains("home"), "the machine's home is handed to the function: {args}");
    assert!(args.contains("read_git_entry"), "This Mac's real .git files are read through the function: {args}");
    assert!(!snapshot.contains("root_of(Some("), "snapshot does not call RootCache::root_of directly (it would walk ~/.claude)");
    // `read_git_entry` は、use の行を除いて、この関数の呼び出しの中にだけ出る。
    for (at, _) in state.match_indices("read_git_entry") {
        let line_start = state[..at].rfind('\n').map(|i| i + 1).unwrap_or(0);
        if state[line_start..].trim_start().starts_with("use ") {
            continue;
        }
        let before = &state[at.saturating_sub(300)..at];
        assert!(
            before.contains("root_of_cwd_skipping_claude_home("),
            "read_git_entry is only handed to root_of_cwd_skipping_claude_home:\n{}",
            &state[at.saturating_sub(300)..(at + 40).min(state.len())]
        );
    }
    let attach = snapshot.find("attach_roots(").expect("snapshot attaches the roots");
    assert!(attach < call, "the function is used where the roots are attached");
}

// ---------------------------------------------------------------------------
// リモート — 実機の /bin/sh
// ---------------------------------------------------------------------------

/// `REMOTE_COMMAND` を 1 回(acceptance_req94_roots.rs の 15 と同じ環境の作り方)。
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
fn agents_line(sessions: &[(&str, &str)]) -> String {
    let items: Vec<String> = sessions
        .iter()
        .enumerate()
        .map(|(i, (name, cwd))| {
            format!(
                "{{\"id\": \"s{i}\", \"cwd\": {}, \"kind\": \"interactive\", \"startedAt\": 1796328000000, \"sessionId\": \"0000000{i}-1111-4111-8111-111111111111\", \"name\": \"{name}\", \"status\": \"idle\"}}",
                serde_json::to_string(cwd).unwrap()
            )
        })
        .collect();
    format!("[{}]", items.join(", "))
}

/// 8. 実機(sshd 無し): 偽の木に `<home>/.claude/.git`(フォルダ)・`<home>/.claude/x/.git`(worktree の gitdir を書いたファイル)を置き、
///    cwd `<home>/.claude/x`・`<home>/.claude`・`<home>/.claude/skills/alis` のセッションを偽の claude に返させる → root の節にそれらの行が無く
///    (`.claude` の下のパスが節に 1 つも出ない・`.git` ファイルの中身も出ない)、`root_of` はその cwd そのもの。
///    比べとして `<home>/w/repo`・`<home>/.claudeX/p`・`<home>/x/.claude/q` の root は今までどおり決まる。
#[test]
fn the_remote_command_never_walks_the_claude_folder() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }
    let (_keep, t) = canonical_tempdir();
    let home = t.join("home");
    let claude_home = home.join(".claude");
    let repo = home.join("w/repo");
    let mk = |path: &Path| std::fs::create_dir_all(path).unwrap();
    const SENTINEL: &str = "clx-sentinel";
    mk(&repo.join(".git/worktrees").join(SENTINEL));
    mk(&claude_home.join(".git"));
    mk(&claude_home.join("x"));
    mk(&claude_home.join("skills/alis"));
    std::fs::write(claude_home.join("x/.git"), format!("gitdir: {}\n", p(&repo.join(".git/worktrees").join(SENTINEL)))).unwrap();
    let claudex = home.join(".claudeX");
    mk(&claudex.join(".git"));
    mk(&claudex.join("p"));
    let x = home.join("x");
    mk(&x.join(".git"));
    mk(&x.join(".claude/q"));
    let tmux_dir = t.join("tmux");
    mk(&tmux_dir);

    let claude_s = p(&claude_home);
    let skipped: Vec<(&str, String)> = vec![
        ("claude-x", p(&claude_home.join("x"))),
        ("claude-home", claude_s.clone()),
        ("claude-alis", p(&claude_home.join("skills/alis"))),
    ];
    let walked: Vec<(&str, String, String)> = vec![
        ("repo", p(&repo), p(&repo)),
        ("claudex", p(&claudex.join("p")), p(&claudex)),
        ("x-claude", p(&x.join(".claude/q")), p(&x)),
    ];
    let mut sessions: Vec<(&str, &str)> = skipped.iter().map(|(n, c)| (*n, c.as_str())).collect();
    sessions.extend(walked.iter().map(|(n, c, _)| (*n, c.as_str())));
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
    assert!(
        stdout.contains(REMOTE_MARK_ROOTS_BEGIN) && stdout.contains(REMOTE_MARK_ROOTS_END),
        "the run prints the roots section\n--- stdout ---\n{stdout}"
    );
    let section_start = stdout.find(REMOTE_MARK_ROOTS_BEGIN).unwrap();
    let section_end = stdout.find(REMOTE_MARK_ROOTS_END).unwrap();
    let section = &stdout[section_start + REMOTE_MARK_ROOTS_BEGIN.len()..section_end];

    // 節に ~/.claude の下のパスが 1 つも出ない(c / d / f / u の値)。.git ファイルの中身も出ない。
    for line in section.lines().filter(|l| !l.trim().is_empty()) {
        let (kind, value) = line.split_once(' ').unwrap_or((line, ""));
        if matches!(kind, "c" | "d" | "f" | "u") {
            assert!(!is_under(value, &claude_s), "the roots section has no line for ~/.claude or under it: {line:?}\n--- section ---\n{section}");
        }
    }
    assert!(!section.contains(SENTINEL), "no .git file under ~/.claude is read\n--- section ---\n{section}");
    // 比べ: ほかの cwd は今までどおり節に出る(除外が広すぎない)。
    for (name, cwd, _) in &walked {
        assert!(section.lines().any(|l| l == format!("c {cwd}")), "{name}: {cwd} is still walked\n--- section ---\n{section}");
    }

    let read = parse_remote_output(&stdout).unwrap_or_else(|e| panic!("{e:?}\n--- stdout ---\n{stdout}"));
    assert_eq!(read.home.as_deref(), Some(p(&home).as_str()));
    for (name, cwd) in &skipped {
        assert_eq!(read.root_of(Some(cwd)), Some(cwd.clone()), "{name}: the cwd itself\n--- section ---\n{section}");
    }
    for (name, cwd, expected) in &walked {
        assert_eq!(read.root_of(Some(cwd)), Some(expected.clone()), "{name}: the root as before\n--- section ---\n{section}");
    }

    // 行に付けると(apply_remote_result の形): ~/.claude の下の行は cwd そのもの。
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
    assert_eq!(
        by_name("claude-x").root,
        Some(RowRoot { path: p(&claude_home.join("x")), display_path: "~/.claude/x".into() })
    );
    assert_eq!(by_name("claude-home").root, Some(RowRoot { path: claude_s.clone(), display_path: "~/.claude".into() }));
    assert_eq!(by_name("repo").root, Some(RowRoot { path: p(&repo), display_path: "~/w/repo".into() }));
}
