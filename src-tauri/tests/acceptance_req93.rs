//! 要件93(リモートリポジトリの Web ページを Main Area のタブで表示する)段階1 の受け入れテスト — Rust の純関数
//! (docs/requirements/req-93.md・2026-12-03)。
//!
//! 見る AC: **AC-93-1**(remote の URL の正規化)・**AC-93-2**(`.git` の読み取り)・**AC-93-3**(ホストの種類とファイルの URL・版)・
//! **AC-93-4**(移動の判定)・**AC-93-5**(URL の欄の入力)・**AC-93-6**(Web のファイルを手元で開く)・**AC-93-15** の純関数の部分
//! (delegate を包めたかの値で Web のタブを開くかを決める)。ソース走査(AC-93-10・11・13・14・15 の配線・command の一覧)は
//! acceptance_req93b.rs。AC-93-7〜9 は vitest(src/lib/layout/web-tab.acceptance.test.ts・src/lib/web-tab/*.acceptance.test.ts)。
//!
//! ## 実装が満たす口(test-writer 決定 2026-12-03。試作 `spike/req-93` の `web_tab::policy` の名前に合わせた)
//!
//! ```text
//! src-tauri/src/lib.rs                      pub mod web_tab;
//! src-tauri/src/web_tab/mod.rs              pub mod policy; pub mod repo; #[cfg(target_os = "macos")] pub mod native;
//!   pub const LABEL_PREFIX: &str = "web-";
//!   pub fn is_web_tab_label(label: &str) -> bool                    // starts_with(LABEL_PREFIX)
//!   pub const FRAME_PROBE_UNAVAILABLE: &str                           // 契約4 の 4 の「理由」(英語・固定の文)
//!   /// 契約4 の 4・AC-93-15: delegate を包めていなければ Web のタブを開かない(Err(FRAME_PROBE_UNAVAILABLE))。
//!   pub fn require_frame_probe(installed: bool) -> Result<(), String>
//!
//! src-tauri/src/web_tab/policy.rs(試作のまま)
//!   pub enum Decision { InTab, Browser, Drop }
//!   pub const BUILTIN_HOSTS: [&str; 2] = ["github.com", "gitlab.com"];
//!   pub fn host_matches(host: &str, base: &str) -> bool              // base そのもの・または `.base` で終わる(大文字小文字・末尾の `.` を無視)
//!   pub fn host_allowed(host: &str, extra: &BTreeSet<String>) -> bool  // BUILTIN は下位ドメインも・extra(remote のホスト・入れた URL のホスト)は同じホストだけ
//!   pub fn classify(url: &Url, extra: &BTreeSet<String>) -> Decision // 契約4 の 2・5 の表
//!   pub fn normalize_input(input: &str) -> Result<Url, String>        // 契約4 の 3: scheme 無しは https:// を補う・https 以外は Err(理由)
//!   pub fn loggable(url: &Url) -> String                              // 契約11 の 5: scheme://host/path(クエリ・fragment・利用者名を落とす)
//!
//! src-tauri/src/web_tab/repo.rs(新規。契約3・6。git のコマンドは呼ばない・ネットワークに出ない)
//!   #[derive(Debug, Clone, Copy, PartialEq, Eq)] pub enum HostKind { GitHub, GitLab, Unknown }
//!   pub fn host_kind(host: &str) -> HostKind                          // github.com → GitHub・gitlab.com と最初のラベルが gitlab → GitLab・ほか Unknown(大文字小文字を無視)
//!   pub fn normalize_remote_url(raw: &str) -> Option<Url>             // 契約3 の 2: https://host/path に。file:// / ローカルのパス / 読めない → None
//!   #[derive(Debug, Clone, PartialEq, Eq)] pub enum Head { Branch(String), Detached }
//!   #[derive(Debug, Clone, PartialEq, Eq)] pub struct Remote { pub name: String, pub url: Url, pub kind: HostKind }
//!   #[derive(Debug, Clone, PartialEq, Eq)] pub struct Repository {
//!       pub top: PathBuf,                       // 作業木の最上位(`.git` のある場所)
//!       pub remote: Option<Remote>,             // origin があれば origin・無ければ config の最初の remote。正規化できない(file:// など)なら None
//!       pub head: Head,
//!       pub local_branches: BTreeSet<String>,   // refs/heads/*(loose と packed-refs)
//!       pub remote_branches: BTreeSet<String>,  // refs/remotes/<remote>/*(HEAD を除く。loose と packed-refs)
//!       pub default_branch: Option<String>,     // refs/remotes/<remote>/HEAD の指す先のブランチ名
//!   }
//!   /// 契約3 の 1: `start` から上へたどって最初の `.git`(フォルダ・または `gitdir:` のファイル=worktree / submodule。`commondir` があれば
//!   /// config・refs・packed-refs はそこから)。リポジトリでなければ None。`url.<base>.insteadOf`・`includeIf` は解釈しない。
//!   pub fn find_repository(start: &Path) -> Option<Repository>
//!   #[derive(Debug, Clone, PartialEq, Eq)] pub struct Version { pub name: String, pub fallback: bool }
//!   #[derive(Debug, Clone, PartialEq, Eq)] pub struct PageUrl { pub url: Url, pub notice: Option<String> }
//!   #[derive(Debug, Clone, PartialEq, Eq)] pub struct PagePath { pub version: String, pub path: String, pub is_dir: bool }
//!   #[derive(Debug, Clone, PartialEq, Eq)] pub struct LocalFile { pub path: PathBuf, pub version: String, pub is_dir: bool }
//!   impl Repository {
//!       pub fn branch_on_remote(&self) -> bool                        // head がブランチで remote_branches にある
//!       pub fn version(&self) -> Version                              // 契約3 の 5: 上なら {ブランチ, false}・でなければ {既定のブランチ or "HEAD", true}
//!       pub fn page_url(&self, path: &Path, is_dir: bool) -> Option<PageUrl>   // 契約3 の 4・5・契約6 の 1: top の下の絶対パス。remote 無し・Unknown・top の外は None。fallback なら notice
//!       pub fn local_file_of(&self, url: &Url, root: &Path) -> Option<LocalFile> // 契約6 の 2: 版の候補= local ∪ remote ∪ default。root の中に実在するときだけ Some
//!   }
//!   /// 契約3 の 4: GitHub `<repo>/blob|tree/<版>/<パス>`・GitLab `<repo>/-/blob|tree/<版>/<パス>`。パスの各区切りは percent-encode
//!   /// (unreserved `A-Za-z0-9 - . _ ~` 以外を符号化。`/` は区切りのまま)。版は区切りを含んでもそのまま。Unknown は None。パスが空なら `tree/<版>`。
//!   pub fn file_page_url(repo: &Url, kind: HostKind, version: &str, rel_path: &str, is_dir: bool) -> Option<Url>
//!   /// 契約6 の 2: 同じリポジトリの blob / tree のページだけ。`versions` と前から合う最も長いものを版に・残りをパス(percent-decode)。
//!   /// 合うものが無ければ最初の 1 区切り。クエリ・fragment は見ない。blob / tree でない・別のリポジトリ・版が無い → None。
//!   pub fn split_page_url(url: &Url, repo: &Url, kind: HostKind, versions: &[&str]) -> Option<PagePath>
//!   /// 契約3 の 5 の 1 行(英語): "This branch is not on the remote. Opened <既定のブランチ> instead."
//!   pub fn fallback_notice(default_branch: &str) -> String
//! ```
//!
//! ## 判断の記録(test-writer 2026-12-03)
//! - origin があれば origin を使い、その URL が正規化できない(file:// など)ときは「remote 無し」(ほかの remote に降格しない)。
//!   契約3 の 1 の「origin が無ければ最初の remote」を文字どおりに読んだ。代案=正規化できる最初の remote を探す
//! - 入れた URL のホスト・remote のホスト(extra)は**同じホストだけ**許し、下位ドメインは許さない(試作の `host_allowed` のまま)。
//!   組み込みの github.com / gitlab.com だけ下位ドメイン(gist.github.com)も許す(契約4 の 1「とその下」はこの 2 つに付いている)
//! - 操作の帯の知らせ(契約3 の 5)の文は英語で固定(要件35=UI は英語)。本文の日本語は説明と読んだ
//! - `split_page_url` の候補が無い・合わないときの版は最初の 1 区切り(契約6 の 2 のとおり)。`..` を含むパスは `local_file_of` で None(root の外に出ない)
//! - `local_file_of` の `is_dir` は URL の blob / tree から取る(手元の種別は見ない)
//! - percent-encode の集合は unreserved(RFC 3986)以外。`.`・`-`・`_`・`~` は符号化しない(ファイル名の見た目を保つ)

use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};

use tauri::Url;
use vellis_lib::web_tab::policy::{classify, host_allowed, host_matches, loggable, normalize_input, Decision, BUILTIN_HOSTS};
use vellis_lib::web_tab::repo::{
    fallback_notice, file_page_url, find_repository, host_kind, normalize_remote_url, split_page_url, Head, HostKind, LocalFile,
    PagePath, Version,
};
use vellis_lib::web_tab::{is_web_tab_label, require_frame_probe, FRAME_PROBE_UNAVAILABLE, LABEL_PREFIX};

fn url(s: &str) -> Url {
    Url::parse(s).unwrap_or_else(|e| panic!("{s}: {e}"))
}

fn hosts(list: &[&str]) -> BTreeSet<String> {
    list.iter().map(|s| s.to_string()).collect()
}

const SHA_A: &str = "0123456789abcdef0123456789abcdef01234567";
const SHA_B: &str = "89abcdef0123456789abcdef0123456789abcdef";

fn write(path: &Path, text: &str) {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).expect("mkdir");
    }
    fs::write(path, text).expect("write");
}

// ---------------------------------------------------------------------------
// AC-93-1 remote の URL の正規化(契約3 の 2)
// ---------------------------------------------------------------------------

#[test]
fn ac93_1_remote_urls_normalise_to_https_host_path() {
    for (raw, expected) in [
        ("git@github.com:o/r.git", "https://github.com/o/r"),
        ("git@github.com:o/r", "https://github.com/o/r"),
        ("github.com:o/r.git", "https://github.com/o/r"),
        ("ssh://git@github.com:22/o/r.git", "https://github.com/o/r"),
        ("ssh://git@gitlab.com/g/sub/r.git", "https://gitlab.com/g/sub/r"),
        ("https://github.com/o/r.git", "https://github.com/o/r"),
        ("https://github.com/o/r/", "https://github.com/o/r"),
        ("https://github.com/o/r.git/", "https://github.com/o/r"),
        ("http://github.com/o/r.git", "https://github.com/o/r"),
        ("https://user@gitlab.example.co.jp/g/sub/r", "https://gitlab.example.co.jp/g/sub/r"),
        ("https://user:token@gitlab.example.co.jp:8443/g/sub/r.git", "https://gitlab.example.co.jp/g/sub/r"),
        ("git://github.com/o/r", "https://github.com/o/r"),
        ("git@GitHub.com:o/r.git", "https://github.com/o/r"),
        ("  git@github.com:o/r.git\n", "https://github.com/o/r"),
    ] {
        let got = normalize_remote_url(raw).unwrap_or_else(|| panic!("{raw:?} must normalise"));
        assert_eq!(got.as_str(), expected, "{raw:?}");
        assert_eq!(got.scheme(), "https");
        assert!(got.username().is_empty() && got.password().is_none(), "{raw:?}: no user info");
        assert_eq!(got.port(), None, "{raw:?}: no port");
        assert!(got.query().is_none() && got.fragment().is_none(), "{raw:?}: no query / fragment");
    }
}

#[test]
fn ac93_1_gitlab_subgroups_keep_their_whole_path() {
    let got = normalize_remote_url("git@gitlab.com:group/sub/deeper/repo.git").expect("normalises");
    assert_eq!(got.as_str(), "https://gitlab.com/group/sub/deeper/repo");
    assert_eq!(got.path(), "/group/sub/deeper/repo");
}

#[test]
fn ac93_1_file_and_local_path_remotes_count_as_no_remote() {
    for raw in [
        "file:///Users/x/repo.git",
        "file://localhost/Users/x/repo",
        "/Users/x/repo",
        "/Users/x/repo.git",
        "../other-repo",
        "./repo",
        "~/repo.git",
        "repo.git",
        "",
        "   ",
        "https://",
    ] {
        assert_eq!(normalize_remote_url(raw), None, "{raw:?} must be treated as no remote");
    }
}

// ---------------------------------------------------------------------------
// AC-93-3 ホストの種類(契約3 の 3)
// ---------------------------------------------------------------------------

#[test]
fn ac93_3_host_kind_recognises_github_gitlab_and_the_first_label_gitlab() {
    assert_eq!(host_kind("github.com"), HostKind::GitHub);
    assert_eq!(host_kind("GitHub.com"), HostKind::GitHub);
    assert_eq!(host_kind("gitlab.com"), HostKind::GitLab);
    assert_eq!(host_kind("gitlab.example.co.jp"), HostKind::GitLab);
    assert_eq!(host_kind("GitLab.internal"), HostKind::GitLab);
    for other in ["bitbucket.org", "gitea.example.com", "mygitlab.example.com", "gitlab-ee.example.com", "example.com", "github.example.com", ""] {
        assert_eq!(host_kind(other), HostKind::Unknown, "{other:?}");
    }
}

// ---------------------------------------------------------------------------
// AC-93-2 `.git` の読み取り(契約3 の 1)— 仮のリポジトリ
// ---------------------------------------------------------------------------

/// `.git` フォルダの中身を `git_dir` に書く(config・HEAD・loose refs・packed-refs)。
fn populate_git_dir(git_dir: &Path, config: &str, head: &str) {
    write(&git_dir.join("config"), config);
    write(&git_dir.join("HEAD"), head);
    write(&git_dir.join("refs/heads/main"), &format!("{SHA_A}\n"));
    write(&git_dir.join("refs/heads/feature/x"), &format!("{SHA_B}\n"));
    write(&git_dir.join("refs/remotes/origin/HEAD"), "ref: refs/remotes/origin/main\n");
    write(&git_dir.join("refs/remotes/origin/feature/x"), &format!("{SHA_B}\n"));
    write(&git_dir.join("refs/tags/v1"), &format!("{SHA_A}\n"));
    write(
        &git_dir.join("packed-refs"),
        &format!(
            "# pack-refs with: peeled fully-peeled sorted \n\
             {SHA_A} refs/heads/old\n\
             {SHA_A} refs/remotes/origin/main\n\
             {SHA_B} refs/remotes/origin/release\n\
             ^{SHA_A}\n\
             {SHA_A} refs/remotes/upstream/main\n\
             {SHA_A} refs/tags/v2\n\
             ^{SHA_B}\n"
        ),
    );
}

const CONFIG_TWO_REMOTES: &str = "[core]\n\
\trepositoryformatversion = 0\n\
\tfilemode = true\n\
[remote \"upstream\"]\n\
\turl = git@github.com:up/stream.git\n\
\tfetch = +refs/heads/*:refs/remotes/upstream/*\n\
[remote \"origin\"]\n\
\turl = git@github.com:o/r.git\n\
\tfetch = +refs/heads/*:refs/remotes/origin/*\n\
[branch \"main\"]\n\
\tremote = origin\n\
\tmerge = refs/heads/main\n";

/// 仮のリポジトリ(通常の `.git` フォルダ)。戻り=作業木の最上位。
fn plain_repo(dir: &Path, config: &str, head: &str) -> PathBuf {
    let top = dir.join("repo");
    populate_git_dir(&top.join(".git"), config, head);
    write(&top.join("README.md"), "# r\n");
    write(&top.join("docs/a.md"), "a\n");
    write(&top.join("docs/設計 書.md"), "design\n");
    fs::create_dir_all(top.join("docs/dir")).expect("mkdir");
    fs::create_dir_all(top.join("src/sub")).expect("mkdir");
    top
}

#[test]
fn ac93_2_origin_is_preferred_and_branches_default_and_tracking_are_read_from_loose_and_packed_refs() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let top = plain_repo(tmp.path(), CONFIG_TWO_REMOTES, "ref: refs/heads/feature/x\n");

    let repo = find_repository(&top.join("src/sub")).expect("a repository up the chain");
    assert_eq!(repo.top, top, "the top is the folder holding .git, found from a nested folder");
    let remote = repo.remote.as_ref().expect("origin");
    assert_eq!(remote.name, "origin", "origin wins over the remote written first");
    assert_eq!(remote.url.as_str(), "https://github.com/o/r");
    assert_eq!(remote.kind, HostKind::GitHub);
    assert_eq!(repo.head, Head::Branch("feature/x".into()));
    assert_eq!(repo.local_branches, hosts(&["feature/x", "main", "old"]), "loose + packed refs/heads");
    assert_eq!(
        repo.remote_branches,
        hosts(&["feature/x", "main", "release"]),
        "refs/remotes/origin/* from loose and packed refs, without HEAD and without the other remote"
    );
    assert_eq!(repo.default_branch.as_deref(), Some("main"));
    assert!(repo.branch_on_remote(), "feature/x has refs/remotes/origin/feature/x");
    assert_eq!(repo.version(), Version { name: "feature/x".into(), fallback: false });

    // 同じ答えが top そのものからも。
    assert_eq!(find_repository(&top), Some(repo));
}

#[test]
fn ac93_2_without_origin_the_first_remote_in_config_order_is_used() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let config = "[core]\n\trepositoryformatversion = 0\n\
                  [remote \"upstream\"]\n\turl = https://gitlab.example.co.jp/g/sub/r.git\n\tfetch = +refs/heads/*:refs/remotes/upstream/*\n\
                  [remote \"backup\"]\n\turl = git@github.com:b/ackup.git\n\tfetch = +refs/heads/*:refs/remotes/backup/*\n";
    let top = plain_repo(tmp.path(), config, "ref: refs/heads/main\n");
    let repo = find_repository(&top).expect("repository");
    let remote = repo.remote.as_ref().expect("first remote");
    assert_eq!(remote.name, "upstream");
    assert_eq!(remote.url.as_str(), "https://gitlab.example.co.jp/g/sub/r");
    assert_eq!(remote.kind, HostKind::GitLab);
    // 追跡ブランチは選んだ remote(upstream)のものだけ(packed-refs の refs/remotes/upstream/main)。
    assert_eq!(repo.remote_branches, hosts(&["main"]));
    assert_eq!(repo.default_branch, None, "upstream has no refs/remotes/upstream/HEAD");
    assert!(repo.branch_on_remote());
    assert_eq!(repo.version(), Version { name: "main".into(), fallback: false });
}

#[test]
fn ac93_2_a_branch_not_pushed_falls_back_to_the_default_branch_and_detached_head_too() {
    let tmp = tempfile::tempdir().expect("tempdir");
    // main はローカルにしかない(refs/remotes/origin/main を消す)。
    let top = plain_repo(tmp.path(), CONFIG_TWO_REMOTES, "ref: refs/heads/main\n");
    let packed = top.join(".git/packed-refs");
    let without_main: String = fs::read_to_string(&packed)
        .expect("packed-refs")
        .lines()
        .filter(|l| !l.ends_with("refs/remotes/origin/main"))
        .map(|l| format!("{l}\n"))
        .collect();
    write(&packed, &without_main);
    write(&top.join(".git/refs/remotes/origin/HEAD"), "ref: refs/remotes/origin/develop\n");

    let repo = find_repository(&top).expect("repository");
    assert_eq!(repo.head, Head::Branch("main".into()));
    assert!(!repo.branch_on_remote(), "main is not under refs/remotes/origin");
    assert_eq!(repo.default_branch.as_deref(), Some("develop"));
    assert_eq!(repo.version(), Version { name: "develop".into(), fallback: true });

    // detached HEAD(sha そのもの)→ 既定のブランチへ。
    write(&top.join(".git/HEAD"), &format!("{SHA_A}\n"));
    let repo = find_repository(&top).expect("repository");
    assert_eq!(repo.head, Head::Detached);
    assert!(!repo.branch_on_remote());
    assert_eq!(repo.version(), Version { name: "develop".into(), fallback: true });

    // 既定のブランチも分からなければ "HEAD" の文字列。
    fs::remove_file(top.join(".git/refs/remotes/origin/HEAD")).expect("remove");
    let repo = find_repository(&top).expect("repository");
    assert_eq!(repo.default_branch, None);
    assert_eq!(repo.version(), Version { name: "HEAD".into(), fallback: true });
}

#[test]
fn ac93_2_a_file_remote_and_a_missing_remote_section_count_as_no_remote() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let config = "[core]\n\trepositoryformatversion = 0\n[remote \"origin\"]\n\turl = file:///Users/x/mirror.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n";
    let top = plain_repo(tmp.path(), config, "ref: refs/heads/main\n");
    let repo = find_repository(&top).expect("still a repository");
    assert_eq!(repo.remote, None, "file:// is no remote");
    assert_eq!(repo.head, Head::Branch("main".into()));
    assert_eq!(repo.page_url(&top.join("README.md"), false), None, "no remote → no page URL");

    let config = "[core]\n\trepositoryformatversion = 0\n";
    let top2 = tmp.path().join("other");
    populate_git_dir(&top2.join(".git"), config, "ref: refs/heads/main\n");
    let repo = find_repository(&top2).expect("still a repository");
    assert_eq!(repo.remote, None, "no [remote] section");
}

#[test]
fn ac93_2_outside_any_repository_is_none() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let plain = tmp.path().join("plain/folder");
    fs::create_dir_all(&plain).expect("mkdir");
    write(&plain.join("note.md"), "x\n");
    assert_eq!(find_repository(&plain), None);
    assert_eq!(find_repository(&plain.join("note.md")), None, "a file path walks up like a folder");
    assert_eq!(find_repository(&tmp.path().join("does/not/exist")), None);
}

#[test]
fn ac93_2_a_worktree_gitdir_file_and_commondir_give_the_same_result() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let main = plain_repo(tmp.path(), CONFIG_TWO_REMOTES, "ref: refs/heads/main\n");
    let main_git = main.join(".git");
    // git worktree add ../wt feature/x の形: .git/worktrees/wt に HEAD・commondir・gitdir。
    let wt_git = main_git.join("worktrees/wt");
    write(&wt_git.join("HEAD"), "ref: refs/heads/feature/x\n");
    write(&wt_git.join("commondir"), "../..\n");
    write(&wt_git.join("ORIG_HEAD"), &format!("{SHA_B}\n"));
    let wt = tmp.path().join("wt");
    fs::create_dir_all(wt.join("docs")).expect("mkdir");
    write(&wt_git.join("gitdir"), &format!("{}\n", wt.join(".git").display()));
    write(&wt.join(".git"), &format!("gitdir: {}\n", wt_git.display()));
    write(&wt.join("docs/a.md"), "a\n");

    let repo = find_repository(&wt.join("docs")).expect("the worktree is a repository");
    assert_eq!(repo.top, wt, "the worktree's own top, not the main repository's");
    assert_eq!(repo.head, Head::Branch("feature/x".into()), "HEAD comes from the worktree's gitdir");
    let remote = repo.remote.as_ref().expect("remote from commondir's config");
    assert_eq!(remote.name, "origin");
    assert_eq!(remote.url.as_str(), "https://github.com/o/r");
    assert_eq!(repo.remote_branches, hosts(&["feature/x", "main", "release"]), "refs come from commondir");
    assert_eq!(repo.local_branches, hosts(&["feature/x", "main", "old"]));
    assert_eq!(repo.default_branch.as_deref(), Some("main"));
    assert!(repo.branch_on_remote());

    // 同じ remote・同じ refs を main 側から読んだ結果と、top と head だけが違う。
    let from_main = find_repository(&main).expect("main repository");
    assert_eq!(from_main.remote, repo.remote);
    assert_eq!(from_main.remote_branches, repo.remote_branches);
    assert_eq!(from_main.local_branches, repo.local_branches);
    assert_eq!(from_main.default_branch, repo.default_branch);
    assert_eq!(from_main.top, main);
    assert_eq!(from_main.head, Head::Branch("main".into()));
}

#[test]
fn ac93_2_insteadof_and_includeif_are_not_interpreted() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let config = "[core]\n\trepositoryformatversion = 0\n\
                  [url \"git@github.com:\"]\n\tinsteadOf = https://github.com/\n\
                  [includeIf \"gitdir:~/work/\"]\n\tpath = ~/.gitconfig-work\n\
                  [remote \"origin\"]\n\turl = https://github.com/o/r.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n";
    let top = plain_repo(tmp.path(), config, "ref: refs/heads/main\n");
    let repo = find_repository(&top).expect("repository");
    assert_eq!(repo.remote.as_ref().map(|r| r.url.as_str()), Some("https://github.com/o/r"), "the url is used as written");
}

// ---------------------------------------------------------------------------
// AC-93-3 ファイルのページの URL と版(契約3 の 4・5・契約6 の 1)
// ---------------------------------------------------------------------------

#[test]
fn ac93_3_github_and_gitlab_file_and_folder_urls_percent_encode_each_segment() {
    let gh = url("https://github.com/o/r");
    let gl = url("https://gitlab.com/g/sub/r");
    for (repo, kind, version, path, is_dir, expected) in [
        (&gh, HostKind::GitHub, "main", "docs/a.md", false, "https://github.com/o/r/blob/main/docs/a.md"),
        (&gh, HostKind::GitHub, "main", "docs", true, "https://github.com/o/r/tree/main/docs"),
        (&gh, HostKind::GitHub, "main", "", true, "https://github.com/o/r/tree/main"),
        (&gh, HostKind::GitHub, "feature/x", "docs/a.md", false, "https://github.com/o/r/blob/feature/x/docs/a.md"),
        (
            &gh,
            HostKind::GitHub,
            "main",
            "docs/設計 書.md",
            false,
            "https://github.com/o/r/blob/main/docs/%E8%A8%AD%E8%A8%88%20%E6%9B%B8.md",
        ),
        (&gh, HostKind::GitHub, "main", "a#b/c?d.md", false, "https://github.com/o/r/blob/main/a%23b/c%3Fd.md"),
        (&gh, HostKind::GitHub, "main", "x-y_z.~/100%.md", false, "https://github.com/o/r/blob/main/x-y_z.~/100%25.md"),
        (&gl, HostKind::GitLab, "main", "src/a.rs", false, "https://gitlab.com/g/sub/r/-/blob/main/src/a.rs"),
        (&gl, HostKind::GitLab, "main", "src", true, "https://gitlab.com/g/sub/r/-/tree/main/src"),
        (&gl, HostKind::GitLab, "release/1.0", "日本語/メモ.md", false, "https://gitlab.com/g/sub/r/-/blob/release/1.0/%E6%97%A5%E6%9C%AC%E8%AA%9E/%E3%83%A1%E3%83%A2.md"),
        (&gl, HostKind::GitLab, "main", "", true, "https://gitlab.com/g/sub/r/-/tree/main"),
    ] {
        let got = file_page_url(repo, kind, version, path, is_dir).unwrap_or_else(|| panic!("{path:?} ({kind:?}) must build"));
        assert_eq!(got.as_str(), expected, "{kind:?} {version} {path:?} dir={is_dir}");
    }
}

#[test]
fn ac93_3_unknown_hosts_build_no_file_url() {
    let repo = url("https://gitea.example.com/o/r");
    assert_eq!(file_page_url(&repo, HostKind::Unknown, "main", "docs/a.md", false), None);
    assert_eq!(file_page_url(&repo, HostKind::Unknown, "main", "docs", true), None);
    assert_eq!(file_page_url(&repo, HostKind::Unknown, "main", "", true), None);
}

#[test]
fn ac93_3_page_url_of_a_repository_uses_the_branch_or_the_default_with_a_notice() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let top = plain_repo(tmp.path(), CONFIG_TWO_REMOTES, "ref: refs/heads/feature/x\n");
    let repo = find_repository(&top).expect("repository");

    let page = repo.page_url(&top.join("docs/a.md"), false).expect("file page");
    assert_eq!(page.url.as_str(), "https://github.com/o/r/blob/feature/x/docs/a.md");
    assert_eq!(page.notice, None, "the branch is on the remote: no notice");
    let folder = repo.page_url(&top.join("docs"), true).expect("folder page");
    assert_eq!(folder.url.as_str(), "https://github.com/o/r/tree/feature/x/docs");
    let encoded = repo.page_url(&top.join("docs/設計 書.md"), false).expect("encoded page");
    assert_eq!(encoded.url.as_str(), "https://github.com/o/r/blob/feature/x/docs/%E8%A8%AD%E8%A8%88%20%E6%9B%B8.md");
    let root = repo.page_url(&top, true).expect("top folder page");
    assert_eq!(root.url.as_str(), "https://github.com/o/r/tree/feature/x");

    // top の外は None。
    assert_eq!(repo.page_url(&tmp.path().join("elsewhere/x.md"), false), None);

    // push していないブランチ → 既定のブランチ + 知らせ。
    write(&top.join(".git/HEAD"), "ref: refs/heads/local-only\n");
    let repo = find_repository(&top).expect("repository");
    let page = repo.page_url(&top.join("docs/a.md"), false).expect("file page");
    assert_eq!(page.url.as_str(), "https://github.com/o/r/blob/main/docs/a.md");
    assert_eq!(page.notice.as_deref(), Some(fallback_notice("main").as_str()));
}

#[test]
fn ac93_3_the_notice_names_the_default_branch_in_english() {
    let notice = fallback_notice("main");
    assert_eq!(notice, "This branch is not on the remote. Opened main instead.");
    assert!(notice.is_ascii());
    assert!(fallback_notice("release/2.0").contains("release/2.0"));
}

#[test]
fn ac93_3_unknown_host_repository_has_a_top_page_but_no_file_page() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let config = "[core]\n\trepositoryformatversion = 0\n[remote \"origin\"]\n\turl = git@gitea.example.com:o/r.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n";
    let top = plain_repo(tmp.path(), config, "ref: refs/heads/main\n");
    let repo = find_repository(&top).expect("repository");
    let remote = repo.remote.as_ref().expect("remote");
    assert_eq!(remote.kind, HostKind::Unknown);
    assert_eq!(remote.url.as_str(), "https://gitea.example.com/o/r", "the repository's top page can still be opened");
    assert_eq!(repo.page_url(&top.join("docs/a.md"), false), None, "no file-level URL for an unknown host");
    assert_eq!(repo.page_url(&top, true), None);
}

// ---------------------------------------------------------------------------
// AC-93-4 移動の判定(契約4 の 1・2・5)
// ---------------------------------------------------------------------------

#[test]
fn ac93_4_builtin_hosts_and_their_subdomains_stay_in_the_tab() {
    assert_eq!(BUILTIN_HOSTS, ["github.com", "gitlab.com"]);
    let none = hosts(&[]);
    for allowed in [
        "https://github.com/",
        "https://github.com/o/r/issues/1?q=is%3Aopen#top",
        "https://gist.github.com/x/abc",
        "https://raw.github.com/o/r/main/README.md",
        "https://gitlab.com/g/sub/r",
        "https://sub.gitlab.com/x",
        "https://GITHUB.COM/o/r",
        "https://github.com./o/r",
    ] {
        assert_eq!(classify(&url(allowed), &none), Decision::InTab, "{allowed}");
    }
}

#[test]
fn ac93_4_other_https_and_http_go_to_the_browser_and_other_schemes_are_dropped() {
    let none = hosts(&[]);
    for browser in [
        "https://example.com/",
        "https://githubusercontent.com/",
        "https://github.com.evil.example/",
        "https://evilgithub.com/",
        "https://gitlab.com.evil.example/x",
        "https://notgitlab.com/",
        "http://github.com/o/r",
        "http://example.com/",
    ] {
        assert_eq!(classify(&url(browser), &none), Decision::Browser, "{browser}");
    }
    for dropped in [
        "file:///etc/hosts",
        "tauri://localhost/index.html",
        "vellis-asset://local/Users/x/a.md",
        "javascript:alert(1)",
        "data:text/html,<script>1</script>",
        "ftp://github.com/x",
        "mailto:a@example.com",
        "about:blank",
        "ssh://git@github.com/o/r.git",
    ] {
        assert_eq!(classify(&url(dropped), &none), Decision::Drop, "{dropped}");
    }
}

#[test]
fn ac93_4_the_remote_host_and_typed_hosts_are_allowed_exactly_per_tab() {
    let extra = hosts(&["gitlab.example.co.jp", "gitea.example.com"]);
    assert_eq!(classify(&url("https://gitlab.example.co.jp/g/sub/r"), &extra), Decision::InTab);
    assert_eq!(classify(&url("https://GITLAB.example.co.jp/g"), &extra), Decision::InTab, "case does not matter");
    assert_eq!(classify(&url("https://gitea.example.com/o/r"), &extra), Decision::InTab);
    assert_eq!(classify(&url("https://sub.gitlab.example.co.jp/"), &extra), Decision::Browser, "a typed host does not cover its subdomains");
    assert_eq!(classify(&url("https://example.co.jp/"), &extra), Decision::Browser);
    assert_eq!(classify(&url("https://gitlab.example.co.jp.evil.example/"), &extra), Decision::Browser);
    assert_eq!(classify(&url("http://gitlab.example.co.jp/"), &extra), Decision::Browser, "http stays http: browser");
    assert_eq!(classify(&url("https://github.com/"), &extra), Decision::InTab, "the builtin hosts stay allowed");
    // 別のタブ(extra が空)では許さない。
    assert_eq!(classify(&url("https://gitlab.example.co.jp/g"), &hosts(&[])), Decision::Browser);
}

#[test]
fn ac93_4_host_matching_helpers_are_strict_about_dots() {
    assert!(host_matches("github.com", "github.com"));
    assert!(host_matches("gist.github.com", "github.com"));
    assert!(host_matches("a.b.github.com", "github.com"));
    assert!(host_matches("GitHub.com.", "github.com"));
    assert!(!host_matches("evilgithub.com", "github.com"));
    assert!(!host_matches("github.com.evil.example", "github.com"));
    assert!(!host_matches("github.co", "github.com"));
    assert!(!host_matches("", "github.com"));
    let extra = hosts(&["gitlab.example.co.jp"]);
    assert!(host_allowed("gitlab.example.co.jp", &extra));
    assert!(host_allowed("GITLAB.EXAMPLE.CO.JP", &extra));
    assert!(host_allowed("gist.github.com", &extra));
    assert!(!host_allowed("sub.gitlab.example.co.jp", &extra));
    assert!(!host_allowed("example.co.jp", &extra));
    assert!(!host_allowed("example.com", &hosts(&[])));
}

// ---------------------------------------------------------------------------
// AC-93-5 URL の欄の入力(契約4 の 3)
// ---------------------------------------------------------------------------

#[test]
fn ac93_5_a_bare_host_gets_https_and_an_https_url_passes_as_it_is() {
    for (input, expected) in [
        ("github.com/o/r", "https://github.com/o/r"),
        ("GitHub.com/o/r", "https://github.com/o/r"),
        ("  github.com/o/r/issues?q=x#a  ", "https://github.com/o/r/issues?q=x#a"),
        ("github.com", "https://github.com/"),
        ("github.com:443/o/r", "https://github.com/o/r"),
        ("gitlab.example.co.jp:8443/g/r", "https://gitlab.example.co.jp:8443/g/r"),
        ("https://github.com/o/r", "https://github.com/o/r"),
        ("HTTPS://github.com/o/r", "https://github.com/o/r"),
        ("https://gitlab.com/g/sub/r/-/blob/main/README.md", "https://gitlab.com/g/sub/r/-/blob/main/README.md"),
    ] {
        let got = normalize_input(input).unwrap_or_else(|e| panic!("{input:?} must open: {e}"));
        assert_eq!(got.as_str(), expected, "{input:?}");
    }
}

#[test]
fn ac93_5_non_https_and_unreadable_input_is_refused_with_a_reason() {
    for input in [
        "http://github.com/o/r",
        "file:///etc/hosts",
        "javascript:alert(1)",
        "data:text/html,hi",
        "tauri://localhost/",
        "vellis-asset://local/x",
        "ftp://github.com/",
        "",
        "   ",
        "https://",
        "not a url",
        "https://exa mple.com/",
        "://github.com",
    ] {
        let err = normalize_input(input).err().unwrap_or_else(|| panic!("{input:?} must not open"));
        assert!(!err.trim().is_empty(), "{input:?}: the reason shown under the field is not empty");
        assert!(err.is_ascii(), "{input:?}: the reason is English: {err}");
    }
    let http = normalize_input("http://github.com/o/r").err().expect("refused");
    assert!(http.contains("https"), "the reason for http names https: {http}");
}

#[test]
fn ac93_5_loggable_keeps_scheme_host_and_path_only() {
    assert_eq!(loggable(&url("https://github.com/o/r?token=abc#frag")), "https://github.com/o/r");
    assert_eq!(loggable(&url("https://user:pw@gitlab.com/g/r/-/blob/main/x.md?plain=1")), "https://gitlab.com/g/r/-/blob/main/x.md");
    assert_eq!(loggable(&url("https://github.com/")), "https://github.com/");
    let logged = loggable(&url("https://github.com/o/r/search?q=secret+term"));
    assert!(!logged.contains("secret"), "{logged}");
}

// ---------------------------------------------------------------------------
// AC-93-6 Web のファイルを手元で開く(契約6 の 2)
// ---------------------------------------------------------------------------

#[test]
fn ac93_6_blob_and_tree_urls_split_into_the_longest_known_version_and_the_path() {
    let gh = url("https://github.com/o/r");
    let versions = ["feature/x", "main", "feature", "release/1.0"];
    for (page, expected) in [
        ("https://github.com/o/r/blob/main/docs/a.md", PagePath { version: "main".into(), path: "docs/a.md".into(), is_dir: false }),
        ("https://github.com/o/r/blob/feature/x/docs/a.md", PagePath { version: "feature/x".into(), path: "docs/a.md".into(), is_dir: false }),
        ("https://github.com/o/r/blob/feature/y/docs/a.md", PagePath { version: "feature".into(), path: "y/docs/a.md".into(), is_dir: false }),
        ("https://github.com/o/r/tree/main/docs", PagePath { version: "main".into(), path: "docs".into(), is_dir: true }),
        ("https://github.com/o/r/tree/main/docs/", PagePath { version: "main".into(), path: "docs".into(), is_dir: true }),
        ("https://github.com/o/r/tree/main", PagePath { version: "main".into(), path: String::new(), is_dir: true }),
        ("https://github.com/o/r/tree/release/1.0/src/sub", PagePath { version: "release/1.0".into(), path: "src/sub".into(), is_dir: true }),
        (
            "https://github.com/o/r/blob/main/docs/%E8%A8%AD%E8%A8%88%20%E6%9B%B8.md?plain=1#L3",
            PagePath { version: "main".into(), path: "docs/設計 書.md".into(), is_dir: false },
        ),
        // 候補に無い版は最初の 1 区切り。
        ("https://github.com/o/r/blob/v1.2/a.md", PagePath { version: "v1.2".into(), path: "a.md".into(), is_dir: false }),
    ] {
        assert_eq!(split_page_url(&url(page), &gh, HostKind::GitHub, &versions), Some(expected), "{page}");
    }
    // 候補が無ければ最初の 1 区切り。
    assert_eq!(
        split_page_url(&url("https://github.com/o/r/blob/feature/x/docs/a.md"), &gh, HostKind::GitHub, &[]),
        Some(PagePath { version: "feature".into(), path: "x/docs/a.md".into(), is_dir: false })
    );
}

#[test]
fn ac93_6_gitlab_pages_use_the_dash_prefix() {
    let gl = url("https://gitlab.com/g/sub/r");
    let versions = ["main", "feature/x"];
    assert_eq!(
        split_page_url(&url("https://gitlab.com/g/sub/r/-/blob/main/src/a.rs"), &gl, HostKind::GitLab, &versions),
        Some(PagePath { version: "main".into(), path: "src/a.rs".into(), is_dir: false })
    );
    assert_eq!(
        split_page_url(&url("https://gitlab.com/g/sub/r/-/tree/feature/x/src"), &gl, HostKind::GitLab, &versions),
        Some(PagePath { version: "feature/x".into(), path: "src".into(), is_dir: true })
    );
    assert_eq!(
        split_page_url(&url("https://gitlab.com/g/sub/r/-/blob/release/2.0/日本語.md"), &gl, HostKind::GitLab, &versions),
        Some(PagePath { version: "release".into(), path: "2.0/日本語.md".into(), is_dir: false }),
        "an unknown version takes one segment"
    );
    // サブグループの一部だけ合う別のリポジトリは None。
    assert_eq!(split_page_url(&url("https://gitlab.com/g/sub/-/blob/main/a.md"), &gl, HostKind::GitLab, &versions), None);
    assert_eq!(split_page_url(&url("https://gitlab.com/g/sub/r2/-/blob/main/a.md"), &gl, HostKind::GitLab, &versions), None);
}

#[test]
fn ac93_6_other_pages_other_repositories_and_unknown_hosts_split_to_none() {
    let gh = url("https://github.com/o/r");
    let versions = ["main"];
    for page in [
        "https://github.com/o/r",
        "https://github.com/o/r/",
        "https://github.com/o/r/issues/1",
        "https://github.com/o/r/pulls",
        "https://github.com/o/r/blob",
        "https://github.com/o/r/blob/",
        "https://github.com/o/r/commits/main",
        "https://github.com/o/other/blob/main/a.md",
        "https://github.com/other/r/blob/main/a.md",
        "https://github.com/o/r2/blob/main/a.md",
        "https://gitlab.com/o/r/blob/main/a.md",
        "https://gist.github.com/o/r/blob/main/a.md",
        "https://github.com/o/r/-/blob/main/a.md",
    ] {
        assert_eq!(split_page_url(&url(page), &gh, HostKind::GitHub, &versions), None, "{page}");
    }
    assert_eq!(split_page_url(&url("https://github.com/o/r/blob/main/a.md"), &gh, HostKind::Unknown, &versions), None, "Unknown has no file pages");
    assert_eq!(
        split_page_url(&url("https://gitlab.com/g/r/blob/main/a.md"), &url("https://gitlab.com/g/r"), HostKind::GitLab, &versions),
        None,
        "GitLab pages carry /-/"
    );
}

#[test]
fn ac93_6_local_file_of_returns_the_path_under_root_when_it_exists() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let top = plain_repo(tmp.path(), CONFIG_TWO_REMOTES, "ref: refs/heads/main\n");
    let repo = find_repository(&top).expect("repository");
    let root = top.join("docs");

    assert_eq!(
        repo.local_file_of(&url("https://github.com/o/r/blob/feature/x/docs/a.md"), &root),
        Some(LocalFile { path: top.join("docs/a.md"), version: "feature/x".into(), is_dir: false }),
        "a tracking-branch name with a slash is matched as a whole"
    );
    assert_eq!(
        repo.local_file_of(&url("https://github.com/o/r/blob/main/docs/%E8%A8%AD%E8%A8%88%20%E6%9B%B8.md#L1"), &root),
        Some(LocalFile { path: top.join("docs/設計 書.md"), version: "main".into(), is_dir: false })
    );
    assert_eq!(
        repo.local_file_of(&url("https://github.com/o/r/tree/main/docs/dir"), &root),
        Some(LocalFile { path: top.join("docs/dir"), version: "main".into(), is_dir: true })
    );
    assert_eq!(
        repo.local_file_of(&url("https://github.com/o/r/tree/main/docs"), &root),
        Some(LocalFile { path: top.join("docs"), version: "main".into(), is_dir: true }),
        "the root itself is inside the root"
    );
    // 版の候補= local(main・feature/x・old)∪ remote(main・feature/x・release)∪ default(main)。old はローカルだけでも版。
    assert_eq!(
        repo.local_file_of(&url("https://github.com/o/r/blob/old/docs/a.md"), &root),
        Some(LocalFile { path: top.join("docs/a.md"), version: "old".into(), is_dir: false })
    );
    assert_eq!(
        repo.local_file_of(&url("https://github.com/o/r/blob/release/docs/a.md"), &root),
        Some(LocalFile { path: top.join("docs/a.md"), version: "release".into(), is_dir: false })
    );
    // root が top なら README も開ける。
    assert_eq!(
        repo.local_file_of(&url("https://github.com/o/r/blob/main/README.md"), &top),
        Some(LocalFile { path: top.join("README.md"), version: "main".into(), is_dir: false })
    );
}

#[test]
fn ac93_6_local_file_of_is_none_for_another_repository_outside_root_or_missing_on_disk() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let top = plain_repo(tmp.path(), CONFIG_TWO_REMOTES, "ref: refs/heads/main\n");
    let repo = find_repository(&top).expect("repository");
    let root = top.join("docs");
    for page in [
        "https://github.com/o/other/blob/main/docs/a.md",
        "https://gitlab.com/o/r/-/blob/main/docs/a.md",
        "https://github.com/o/r/blob/main/README.md",
        "https://github.com/o/r/tree/main",
        "https://github.com/o/r/blob/main/docs/missing.md",
        "https://github.com/o/r/tree/main/docs/missing",
        "https://github.com/o/r/blob/main/docs/../README.md",
        "https://github.com/o/r/blob/main/docs/%2E%2E/README.md",
        "https://github.com/o/r/blob/main/src/sub",
        "https://github.com/o/r/issues/1",
        "https://github.com/o/r",
    ] {
        assert_eq!(repo.local_file_of(&url(page), &root), None, "{page}");
    }

    // remote の無いリポジトリでは何も開けない。
    let config = "[core]\n\trepositoryformatversion = 0\n";
    let top2 = tmp.path().join("other");
    populate_git_dir(&top2.join(".git"), config, "ref: refs/heads/main\n");
    write(&top2.join("docs/a.md"), "a\n");
    let repo2 = find_repository(&top2).expect("repository");
    assert_eq!(repo2.local_file_of(&url("https://github.com/o/r/blob/main/docs/a.md"), &top2), None);
}

// ---------------------------------------------------------------------------
// AC-93-13 の純関数(ラベル)・AC-93-15 の純関数(delegate を包めたか)
// ---------------------------------------------------------------------------

#[test]
fn ac93_13_web_tab_labels_start_with_web_dash_and_never_look_like_app_windows() {
    assert_eq!(LABEL_PREFIX, "web-");
    for label in ["web-1", "web-12", "web-999"] {
        assert!(is_web_tab_label(label), "{label}");
    }
    for label in ["main", "vellis-1", "vellis-12", "web", "webview-1", "print-1", "", "xweb-1", "self-check"] {
        assert!(!is_web_tab_label(label), "{label} is not a Web tab");
    }
}

#[test]
fn ac93_15_a_web_tab_opens_only_when_the_navigation_delegate_was_wrapped() {
    assert_eq!(require_frame_probe(true), Ok(()));
    let err = require_frame_probe(false).err().expect("not wrapped → refused");
    assert_eq!(err, FRAME_PROBE_UNAVAILABLE);
    assert!(!FRAME_PROBE_UNAVAILABLE.trim().is_empty());
    assert!(FRAME_PROBE_UNAVAILABLE.is_ascii(), "the reason shown to the user is English");
}
