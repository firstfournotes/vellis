//! 要件96 段階1 の受け入れテスト — 実際の git で `GitClient` を確かめる(AC-96-4・5・10)。
//!
//! 由谷の実リポジトリには触れない。一時のフォルダに bare のリポジトリ(origin)と clone を作り、
//! `GitClient::new(git, work_tree, scratch).allow_local_transport(true)`(テスト専用の口。本番は `protocol.allow=never`
//! のまま=`acceptance_req96.rs` の `fetch_args`)で手元の origin へ fetch する。ネットワークは使わない。
//!
//! git の実体は `/opt/homebrew/bin/git`(無ければ `/usr/bin/git`)。どちらも無ければ panic(環境の赤)。
//!
//! ## 判断の記録(test-writer 2026-12-06)
//! - squash の見分けは「幹の、分かれた所より後の各コミット S について merge-tree --write-tree S <branch> の木が S の木と同じ」
//!   (契約2 の 3 (iii))。HEAD と比べるのではない(幹が後から同じ行を直すと HEAD とは衝突する=周回0 の発見)。ここでは
//!   積み重なった 2 本を順に squash し、その後に幹が同じ行を直す場面を作って両方が merged になることを見る
//! - 利用者のリポジトリに何も書かないことは `.git/objects` の中のファイル一覧と `.git/refs`・`.git/config`・`.git/info/attributes`
//!   の中身の前後比較で見る(fetch は「origin に新しいものが無い」場面で回し、objects が増えないことを見る)
//! - merge driver の罠(`merge.<name>.driver` + `.git/info/attributes`)と hook の罠(`core.hooksPath` の `reference-transaction` /
//!   `post-checkout` / `pre-auto-gc`)は「印のファイルを書くスクリプト」。scan と fetch の後に印が無いことを見る

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::process::Command;

use vellis_lib::branches::{fetch_blockers, BranchRow, FetchOutcome, GitClient};

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

fn git_path() -> PathBuf {
    for candidate in ["/opt/homebrew/bin/git", "/usr/local/bin/git", "/usr/bin/git"] {
        let p = PathBuf::from(candidate);
        if p.is_file() {
            return p;
        }
    }
    panic!("no git found for the test (install Xcode CLT or Homebrew git)");
}

struct Git {
    path: PathBuf,
    home: PathBuf,
    clock: std::cell::Cell<i64>,
}

impl Git {
    fn new(home: &Path) -> Self {
        Self { path: git_path(), home: home.to_path_buf(), clock: std::cell::Cell::new(1_700_000_000) }
    }

    fn tick(&self) -> i64 {
        let t = self.clock.get() + 60;
        self.clock.set(t);
        t
    }

    fn cmd(&self, dir: &Path, args: &[&str]) -> Command {
        let mut c = Command::new(&self.path);
        c.current_dir(dir)
            .env("HOME", &self.home)
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("GIT_AUTHOR_NAME", "Test")
            .env("GIT_AUTHOR_EMAIL", "test@example.invalid")
            .env("GIT_COMMITTER_NAME", "Test")
            .env("GIT_COMMITTER_EMAIL", "test@example.invalid")
            .args(["-c", "protocol.file.allow=always", "-c", "init.defaultBranch=main", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false"])
            .args(args);
        c
    }

    fn run(&self, dir: &Path, args: &[&str]) -> String {
        let out = self.cmd(dir, args).output().unwrap_or_else(|e| panic!("git {args:?}: {e}"));
        assert!(
            out.status.success(),
            "git {args:?} in {} failed:\n{}\n{}",
            dir.display(),
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        );
        String::from_utf8_lossy(&out.stdout).trim_end().to_string()
    }

    fn fails(&self, dir: &Path, args: &[&str]) -> String {
        let out = self.cmd(dir, args).output().unwrap_or_else(|e| panic!("git {args:?}: {e}"));
        assert!(!out.status.success(), "git {args:?} unexpectedly succeeded");
        String::from_utf8_lossy(&out.stderr).to_string()
    }

    /// ファイルを書いてコミット。コミッターの時刻は tick ごとに 60 秒進む(並びの試験のため)。
    fn commit(&self, dir: &Path, file: &str, content: &str, message: &str) -> String {
        std::fs::write(dir.join(file), content).unwrap();
        self.run(dir, &["add", "-A"]);
        let t = self.tick();
        let date = format!("{t} +0000");
        let out = self
            .cmd(dir, &["commit", "-q", "-m", message])
            .env("GIT_AUTHOR_DATE", &date)
            .env("GIT_COMMITTER_DATE", &date)
            .output()
            .unwrap();
        assert!(out.status.success(), "commit {message}: {}", String::from_utf8_lossy(&out.stderr));
        self.run(dir, &["rev-parse", "HEAD"])
    }

    fn sha(&self, dir: &Path, rev: &str) -> String {
        self.run(dir, &["rev-parse", rev])
    }

    fn committed_at(&self, dir: &Path, rev: &str) -> i64 {
        self.run(dir, &["log", "-1", "--format=%ct", rev]).parse().unwrap()
    }

    fn ahead_behind(&self, dir: &Path, base: &str, tip: &str) -> (u32, u32) {
        let out = self.run(dir, &["rev-list", "--left-right", "--count", &format!("{base}...{tip}")]);
        let mut it = out.split_whitespace();
        let behind: u32 = it.next().unwrap().parse().unwrap();
        let ahead: u32 = it.next().unwrap().parse().unwrap();
        (ahead, behind)
    }
}

/// bare の origin と、それを clone した作業木(origin/HEAD は main)。
struct Repos {
    _tmp: tempfile::TempDir,
    git: Git,
    origin: PathBuf,
    work: PathBuf,
    scratch: PathBuf,
}

impl Repos {
    fn new() -> Self {
        let tmp = tempfile::Builder::new().prefix("vellis-req96-").tempdir().unwrap();
        let root = tmp.path().to_path_buf();
        let home = root.join("home");
        std::fs::create_dir_all(&home).unwrap();
        let git = Git::new(&home);
        let origin = root.join("origin.git");
        let seed = root.join("seed");
        std::fs::create_dir_all(&seed).unwrap();
        git.run(&seed, &["init", "-q", "-b", "main"]);
        git.commit(&seed, "README.md", "# seed\n", "m1 seed");
        git.run(&root, &["init", "-q", "--bare", "-b", "main", origin.to_str().unwrap()]);
        git.run(&seed, &["remote", "add", "origin", origin.to_str().unwrap()]);
        git.run(&seed, &["push", "-q", "origin", "main"]);
        let work = root.join("work");
        git.run(&root, &["clone", "-q", origin.to_str().unwrap(), work.to_str().unwrap()]);
        let scratch = root.join("scratch");
        std::fs::create_dir_all(&scratch).unwrap();
        Self { _tmp: tmp, git, origin, work, scratch }
    }

    fn client(&self) -> GitClient {
        GitClient::new(git_path(), self.work.clone(), self.scratch.clone()).allow_local_transport(true)
    }

    fn run(&self, args: &[&str]) -> String {
        self.git.run(&self.work, args)
    }

    fn commit(&self, file: &str, content: &str, message: &str) -> String {
        self.git.commit(&self.work, file, content, message)
    }

    fn push(&self, refspec: &str) {
        self.run(&["push", "-q", "origin", refspec]);
    }

    fn checkout(&self, branch: &str) {
        self.run(&["checkout", "-q", branch]);
    }

    fn new_branch(&self, name: &str, from: &str) {
        self.run(&["checkout", "-q", "-b", name, from]);
    }

    /// `branch` を幹へ squash(幹は main を checkout した状態に戻す)。返りは squash のコミット。
    fn squash_into_main(&self, branch: &str, message: &str) -> String {
        self.checkout("main");
        self.run(&["merge", "--squash", "-q", branch]);
        let t = self.git.tick();
        let date = format!("{t} +0000");
        let out = self.git.cmd(&self.work, &["commit", "-q", "-m", message]).env("GIT_AUTHOR_DATE", &date).env("GIT_COMMITTER_DATE", &date).output().unwrap();
        assert!(out.status.success(), "squash {branch}: {}", String::from_utf8_lossy(&out.stderr));
        self.push("main");
        self.git.sha(&self.work, "HEAD")
    }

    fn git_dir(&self) -> PathBuf {
        self.work.join(".git")
    }

    /// 利用者のリポジトリの「書かれると分かる」中身の写し。
    fn fingerprint(&self) -> Fingerprint {
        let mut objects = BTreeSet::new();
        fn walk(dir: &Path, out: &mut BTreeSet<String>, base: &Path) {
            for e in std::fs::read_dir(dir).unwrap() {
                let p = e.unwrap().path();
                if p.is_dir() {
                    walk(&p, out, base);
                } else {
                    out.insert(p.strip_prefix(base).unwrap().display().to_string());
                }
            }
        }
        walk(&self.git_dir().join("objects"), &mut objects, &self.git_dir());
        let refs = self.run(&["for-each-ref", "--format=%(refname) %(objectname)"]);
        let config = std::fs::read_to_string(self.git_dir().join("config")).unwrap();
        let attributes = std::fs::read_to_string(self.git_dir().join("info/attributes")).unwrap_or_default();
        let head = std::fs::read_to_string(self.git_dir().join("HEAD")).unwrap();
        let index_mtime = std::fs::metadata(self.git_dir().join("index")).ok().and_then(|m| m.modified().ok());
        Fingerprint { objects, refs, config, attributes, head, index_mtime }
    }

    fn marker_script(&self, name: &str) -> (PathBuf, PathBuf) {
        let marker = self._tmp.path().join(format!("{name}.ran"));
        let script = self._tmp.path().join(format!("{name}.sh"));
        std::fs::write(&script, format!("#!/bin/sh\ntouch '{}'\nexit 0\n", marker.display())).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        (script, marker)
    }
}

#[derive(Debug, PartialEq, Eq)]
struct Fingerprint {
    objects: BTreeSet<String>,
    refs: String,
    config: String,
    attributes: String,
    head: String,
    index_mtime: Option<std::time::SystemTime>,
}

fn row<'a>(rows: &'a [BranchRow], name: &str) -> &'a BranchRow {
    rows.iter().find(|r| r.name == name).unwrap_or_else(|| panic!("row {name} in {:?}", rows.iter().map(|r| &r.name).collect::<Vec<_>>()))
}

fn names(rows: &[BranchRow]) -> Vec<String> {
    rows.iter().map(|r| r.name.clone()).collect()
}

const TRUNK: &str = "refs/remotes/origin/main";

// ---------------------------------------------------------------------------
// AC-96-3・4 幹・fetch・基本の行
// ---------------------------------------------------------------------------

#[test]
fn ac96_3_the_trunk_of_a_clone_is_origin_head_and_follows_it_when_it_moves() {
    let repos = Repos::new();
    let client = repos.client();
    assert!(client.is_repository());
    assert_eq!(client.trunk().unwrap(), Some(TRUNK.to_string()), "clone sets origin/HEAD → origin/main");
    // origin/HEAD が develop を指すならそれ
    repos.new_branch("develop", "main");
    repos.commit("d.txt", "d\n", "develop 1");
    repos.push("develop");
    repos.checkout("main");
    repos.run(&["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/develop"]);
    assert_eq!(client.trunk().unwrap(), Some("refs/remotes/origin/develop".to_string()));
    // origin/HEAD が無ければ origin/main
    repos.run(&["symbolic-ref", "--delete", "refs/remotes/origin/HEAD"]);
    assert_eq!(client.trunk().unwrap(), Some(TRUNK.to_string()));
    // origin/main も無ければ(消す)origin/master → 無ければ手元の main
    repos.run(&["update-ref", "-d", "refs/remotes/origin/main"]);
    assert_eq!(client.trunk().unwrap(), Some("refs/heads/main".to_string()));
    repos.run(&["branch", "-m", "main", "trunk"]);
    assert_eq!(client.trunk().unwrap(), None, "no main/master anywhere → None (契約2 の 1: `No main branch was found.`)");
}

#[test]
fn ac96_3_a_folder_without_git_is_not_a_repository_and_a_repo_without_a_remote_uses_local_main() {
    let tmp = tempfile::Builder::new().prefix("vellis-req96-").tempdir().unwrap();
    let plain = tmp.path().join("plain");
    std::fs::create_dir_all(&plain).unwrap();
    std::fs::write(plain.join("note.md"), "# hi\n").unwrap();
    let scratch = tmp.path().join("scratch");
    std::fs::create_dir_all(&scratch).unwrap();
    let client = GitClient::new(git_path(), plain.clone(), scratch.clone()).allow_local_transport(true);
    assert!(!client.is_repository(), "a plain folder (契約4 の 3: `This folder is not a git repository.`)");

    let home = tmp.path().join("home");
    std::fs::create_dir_all(&home).unwrap();
    let git = Git::new(&home);
    let local = tmp.path().join("local");
    std::fs::create_dir_all(&local).unwrap();
    git.run(&local, &["init", "-q", "-b", "main"]);
    git.commit(&local, "a.md", "a\n", "first");
    git.run(&local, &["checkout", "-q", "-b", "topic"]);
    git.commit(&local, "b.md", "b\n", "topic 1");
    git.run(&local, &["checkout", "-q", "main"]);
    let client = GitClient::new(git_path(), local.clone(), scratch).allow_local_transport(true);
    assert!(client.is_repository());
    assert_eq!(client.trunk().unwrap(), Some("refs/heads/main".to_string()));
    assert!(matches!(client.fetch(), FetchOutcome::Failed(_)), "no origin → the fetch fails (契約4 の 2: `Could not fetch from origin…`) but the tree still draws");
    let scan = client.scan("refs/heads/main", &BTreeSet::new()).unwrap();
    assert_eq!(names(&scan.rows), ["topic"]);
    let topic = row(&scan.rows, "topic");
    assert!(topic.local_only && !topic.remote_only);
    assert_eq!((topic.ahead, topic.behind), (1, 0));
    assert_eq!(scan.trunk.name, "main");
    assert_eq!(scan.trunk.full_ref, "refs/heads/main");
    // 作業木の中のサブフォルダを root にしても同じリポジトリ
    let sub = local.join("docs");
    std::fs::create_dir_all(&sub).unwrap();
    let client = GitClient::new(git_path(), sub, tmp.path().join("scratch2")).allow_local_transport(true);
    assert!(client.is_repository());
    assert_eq!(client.trunk().unwrap(), Some("refs/heads/main".to_string()));
}

#[test]
fn ac96_4_fetch_brings_new_branches_and_prunes_deleted_ones_from_a_local_bare_origin() {
    let repos = Repos::new();
    let client = repos.client();
    // 別の clone から origin にブランチを足す(この作業木は知らない)
    let other = repos._tmp.path().join("other");
    repos.git.run(repos._tmp.path(), &["clone", "-q", repos.origin.to_str().unwrap(), other.to_str().unwrap()]);
    repos.git.run(&other, &["checkout", "-q", "-b", "loop/req-96-stage1"]);
    repos.git.commit(&other, "x.md", "x\n", "stage1 1");
    repos.git.run(&other, &["push", "-q", "origin", "loop/req-96-stage1"]);
    repos.git.run(&other, &["checkout", "-q", "-b", "gone-soon", "main"]);
    repos.git.commit(&other, "g.md", "g\n", "gone 1");
    repos.git.run(&other, &["push", "-q", "origin", "gone-soon"]);

    assert!(!repos.run(&["for-each-ref"]).contains("origin/loop/req-96-stage1"), "not fetched yet");
    assert_eq!(client.fetch(), FetchOutcome::Fetched);
    let refs = repos.run(&["for-each-ref", "--format=%(refname)"]);
    assert!(refs.contains("refs/remotes/origin/loop/req-96-stage1") && refs.contains("refs/remotes/origin/gone-soon"), "{refs}");

    // origin から消えたブランチは --prune で消える
    repos.git.run(&other, &["push", "-q", "origin", "--delete", "gone-soon"]);
    assert_eq!(client.fetch(), FetchOutcome::Fetched);
    let refs = repos.run(&["for-each-ref", "--format=%(refname)"]);
    assert!(!refs.contains("gone-soon"), "pruned: {refs}");
    let scan = client.scan(TRUNK, &BTreeSet::new()).unwrap();
    assert_eq!(names(&scan.rows), ["loop/req-96-stage1"]);
    let r = row(&scan.rows, "loop/req-96-stage1");
    assert!(r.remote_only && !r.local_only, "only on origin");
    assert_eq!(r.tip, repos.git.sha(&other, "loop/req-96-stage1"));
}

#[test]
fn ac96_4_fetch_failure_is_reported_and_the_local_tree_still_scans() {
    let repos = Repos::new();
    repos.new_branch("topic", "main");
    repos.commit("t.md", "t\n", "topic 1");
    repos.push("topic");
    repos.checkout("main");
    let client = repos.client();
    assert_eq!(client.fetch(), FetchOutcome::Fetched);
    repos.run(&["remote", "set-url", "origin", repos._tmp.path().join("does-not-exist.git").to_str().unwrap()]);
    match client.fetch() {
        FetchOutcome::Failed(reason) => assert!(!reason.is_empty()),
        other => panic!("expected Failed, got {other:?}"),
    }
    let scan = client.scan(TRUNK, &BTreeSet::new()).unwrap();
    assert_eq!(names(&scan.rows), ["topic"], "local information is still shown (契約4 の 2)");
}

// ---------------------------------------------------------------------------
// AC-96-4 マージ済みの見分け・+N/-M・分かれた所(契約2 の 2〜4)
// ---------------------------------------------------------------------------

/// 幹: m1 → m2。ブランチ: stage3b(m2 から 2 コミット)→ stage4(stage3b から 1 コミット)、other(m1 から 1 コミット)、
/// ff(m2 と同じ先頭=幹に含まれる)、merged-noff(--no-ff でマージ)、open(m2 から 2 コミット、未マージ)。
struct Scene {
    repos: Repos,
    m1: String,
    m2: String,
    stage3b_tip: String,
    stage4_tip: String,
}

fn scene() -> Scene {
    let repos = Repos::new();
    let m1 = repos.git.sha(&repos.work, "HEAD");
    let m2 = repos.commit("README.md", "# seed\nline2\n", "m2 trunk");
    repos.push("main");

    repos.new_branch("loop/req-92-stage3b", "main");
    repos.commit("stage3b.md", "3b-1\n", "3b 1");
    let stage3b_tip = repos.commit("stage3b.md", "3b-1\n3b-2\n", "3b 2");
    repos.push("loop/req-92-stage3b");
    repos.new_branch("loop/req-92-stage4", "loop/req-92-stage3b");
    let stage4_tip = repos.commit("stage4.md", "4-1\n", "4 1");
    repos.push("loop/req-92-stage4");

    repos.new_branch("docs/other", &m1);
    repos.commit("other.md", "o\n", "other 1");
    repos.push("docs/other");

    repos.new_branch("ff", "main");
    repos.push("ff");

    repos.new_branch("merged-noff", "main");
    repos.commit("noff.md", "n\n", "noff 1");
    repos.push("merged-noff");

    repos.new_branch("open", "main");
    repos.commit("open.md", "o1\n", "open 1");
    repos.commit("open.md", "o1\no2\n", "open 2");
    repos.push("open");
    repos.checkout("main");
    Scene { repos, m1, m2, stage3b_tip, stage4_tip }
}

#[test]
fn ac96_4_ahead_behind_base_and_dates_match_git_and_the_rows_are_sorted_by_fork_point() {
    let sc = scene();
    let repos = &sc.repos;
    let client = repos.client();
    assert_eq!(client.fetch(), FetchOutcome::Fetched);
    let scan = client.scan(TRUNK, &BTreeSet::new()).unwrap();
    assert_eq!(scan.trunk.sha, sc.m2);
    assert_eq!(scan.trunk.name, "main");
    for r in &scan.rows {
        let (ahead, behind) = repos.git.ahead_behind(&repos.work, TRUNK, &r.tip);
        assert_eq!((r.ahead, r.behind), (ahead, behind), "{}: +N/-M as `rev-list --left-right --count` says", r.name);
        assert_eq!(r.base, repos.run(&["merge-base", TRUNK, &r.tip]), "{}: base = merge-base", r.name);
        assert_eq!(r.base_subject, repos.run(&["log", "-1", "--format=%s", &r.base]), "{}", r.name);
        assert_eq!(r.base_committed_at, repos.git.committed_at(&repos.work, &r.base), "{}", r.name);
        assert_eq!(r.committed_at, repos.git.committed_at(&repos.work, &r.tip), "{}", r.name);
        assert_eq!(r.tip, repos.git.sha(&repos.work, &format!("refs/remotes/origin/{}", r.name)), "{}", r.name);
        assert!(!r.local_only && !r.remote_only && r.local_ahead == 0 && r.local_behind == 0, "{} is on both sides and in step", r.name);
    }
    let open = row(&scan.rows, "open");
    assert_eq!((open.ahead, open.behind), (2, 0));
    assert_eq!(open.base, sc.m2);
    let other = row(&scan.rows, "docs/other");
    assert_eq!((other.ahead, other.behind), (1, 1));
    assert_eq!(other.base, sc.m1);
    assert_eq!(other.base_subject, "m1 seed");
    let stage4 = row(&scan.rows, "loop/req-92-stage4");
    assert_eq!((stage4.ahead, stage4.behind), (3, 0));
    // 並び: 分かれた所が新しい順(m2 から出た 5 本が先・m1 から出た docs/other が最後)、同じなら最後のコミットが新しい順
    assert_eq!(names(&scan.rows).last().map(String::as_str), Some("docs/other"));
    let m2_group: Vec<&BranchRow> = scan.rows.iter().filter(|r| r.base == sc.m2).collect();
    assert_eq!(m2_group.len(), 5);
    assert!(m2_group.windows(2).all(|w| w[0].committed_at >= w[1].committed_at), "newest commit first within the same fork point: {:?}", names(&scan.rows));
    assert_eq!(m2_group[0].name, "open", "open has the newest commit");
    assert_eq!(m2_group[4].name, "ff", "ff's tip is m2 itself: the oldest");
}

#[test]
fn ac96_4_fast_forward_and_no_ff_merges_are_merged_and_an_open_branch_is_not() {
    let sc = scene();
    let repos = &sc.repos;
    repos.checkout("main");
    repos.run(&["merge", "-q", "--no-ff", "-m", "merge noff", "merged-noff"]);
    repos.push("main");
    let client = repos.client();
    assert_eq!(client.fetch(), FetchOutcome::Fetched);
    let scan = client.scan(TRUNK, &BTreeSet::new()).unwrap();
    assert!(row(&scan.rows, "ff").merged, "(i) the tip is an ancestor of the trunk");
    assert!(row(&scan.rows, "merged-noff").merged, "(i) a --no-ff merge makes the tip an ancestor");
    assert!(!row(&scan.rows, "open").merged);
    assert!(!row(&scan.rows, "docs/other").merged);
    assert!(!row(&scan.rows, "loop/req-92-stage3b").merged);
    assert!(!row(&scan.rows, "loop/req-92-stage4").merged);
    // (ii) gh が「マージされた PR の先頭」と言うなら merged(squash で木が変わっていても)
    let heads: BTreeSet<String> = [repos.git.sha(&repos.work, "refs/remotes/origin/open")].into_iter().collect();
    let scan = client.scan(TRUNK, &heads).unwrap();
    assert!(row(&scan.rows, "open").merged, "(ii) merged PR head");
    assert!(!row(&scan.rows, "docs/other").merged);
}

#[test]
fn ac96_4_a_squashed_branch_is_merged_even_after_the_trunk_edits_the_same_lines_and_the_stacked_one_follows() {
    let sc = scene();
    let repos = &sc.repos;
    // stage3b を squash(S1)→ stage4 を squash(S2)→ 幹が stage3b と同じ行を直す(m3)
    repos.squash_into_main("loop/req-92-stage3b", "squash 3b");
    repos.squash_into_main("loop/req-92-stage4", "squash 4");
    repos.commit("stage3b.md", "3b-1 edited by trunk\n3b-2\n", "m3 trunk edits 3b's line");
    repos.push("main");
    // 周回0 の発見の再現: HEAD と merge-tree すると衝突する
    let out = repos.git.cmd(&repos.work, &["merge-tree", "--write-tree", "refs/remotes/origin/main", "loop/req-92-stage3b"]).output().unwrap();
    assert!(!out.status.success(), "merge-tree against HEAD conflicts: the HEAD-only approach would call stage3b unmerged");

    let client = repos.client();
    assert_eq!(client.fetch(), FetchOutcome::Fetched);
    let scan = client.scan(TRUNK, &BTreeSet::new()).unwrap();
    let s3b = row(&scan.rows, "loop/req-92-stage3b");
    let s4 = row(&scan.rows, "loop/req-92-stage4");
    assert!(s3b.merged, "(iii) squash of stage3b is found against the trunk commit S1 right after the squash");
    assert!(s4.merged, "(iii) squash of the stacked stage4 is found against S2");
    assert!(!row(&scan.rows, "open").merged);
    assert!(!row(&scan.rows, "docs/other").merged);
    // +N/-M は変わらない(squash は履歴を共有しない)
    assert_eq!((s3b.ahead, s3b.behind), (2, 3), "{s3b:?}");
    assert_eq!(s3b.base, sc.m2);
    assert_eq!(s4.tip, sc.stage4_tip);
    assert_eq!(s3b.tip, sc.stage3b_tip);
    // 親: 両方幹に入っているので誰の親でもない(契約2 の 5)
    assert_eq!(s4.parent, None, "a merged parent is skipped");
    assert_eq!(s3b.parent, None);
}

#[test]
fn ac96_4_a_squash_that_was_not_done_is_not_merged() {
    // stage3b だけ squash。stage4 はまだ(stage4 の変更は幹に無い)
    let sc = scene();
    let repos = &sc.repos;
    repos.squash_into_main("loop/req-92-stage3b", "squash 3b");
    let client = repos.client();
    assert_eq!(client.fetch(), FetchOutcome::Fetched);
    let scan = client.scan(TRUNK, &BTreeSet::new()).unwrap();
    assert!(row(&scan.rows, "loop/req-92-stage3b").merged);
    assert!(!row(&scan.rows, "loop/req-92-stage4").merged, "stage4 brings stage4.md which the trunk does not have");
    assert_eq!(row(&scan.rows, "loop/req-92-stage4").parent, None, "its only candidate parent (stage3b) is merged; it hangs from the trunk");
    // 幹に「同じ内容だが別のファイル名」が入っても merged ではない
    repos.checkout("main");
    repos.commit("stage4-copy.md", "4-1\n", "unrelated");
    repos.push("main");
    let scan = client.scan(TRUNK, &BTreeSet::new()).unwrap();
    assert!(!row(&scan.rows, "loop/req-92-stage4").merged);
    assert_eq!(sc.m2, row(&scan.rows, "loop/req-92-stage3b").base);
}

// ---------------------------------------------------------------------------
// AC-96-5 積み重なり(実際の git の is_ancestor で)
// ---------------------------------------------------------------------------

#[test]
fn ac96_5_stacked_branches_get_their_nearest_parent_from_real_ancestry() {
    let sc = scene();
    let repos = &sc.repos;
    repos.new_branch("loop/req-92-stage5", "loop/req-92-stage4");
    repos.commit("stage5.md", "5\n", "5 1");
    repos.push("loop/req-92-stage5");
    // 同じ先頭の双子
    repos.new_branch("twin", "open");
    repos.push("twin");
    repos.checkout("main");
    let client = repos.client();
    assert_eq!(client.fetch(), FetchOutcome::Fetched);
    assert!(client.is_ancestor(&sc.stage3b_tip, &sc.stage4_tip).unwrap());
    assert!(!client.is_ancestor(&sc.stage4_tip, &sc.stage3b_tip).unwrap());
    assert_eq!(client.merge_base(TRUNK, &sc.stage4_tip).unwrap(), sc.m2);
    assert_eq!(client.ahead_behind(TRUNK, &sc.stage4_tip).unwrap(), (3, 0));
    let scan = client.scan(TRUNK, &BTreeSet::new()).unwrap();
    assert_eq!(row(&scan.rows, "loop/req-92-stage3b").parent, None);
    assert_eq!(row(&scan.rows, "loop/req-92-stage4").parent.as_deref(), Some("loop/req-92-stage3b"));
    assert_eq!(row(&scan.rows, "loop/req-92-stage5").parent.as_deref(), Some("loop/req-92-stage4"), "the nearest, not stage3b");
    assert_eq!(row(&scan.rows, "open").parent, None);
    assert_eq!(row(&scan.rows, "twin").parent, None, "same tip: siblings");
    assert_eq!(row(&scan.rows, "docs/other").parent, None);
    assert_eq!(row(&scan.rows, "ff").parent, None, "ff's tip is the trunk's: not a parent of anything and merged");
    assert!(row(&scan.rows, "ff").merged);
    for r in &scan.rows {
        if r.name != "ff" {
            assert_ne!(r.parent.as_deref(), Some("ff"), "{}: a merged branch is never a parent", r.name);
        }
    }
}

// ---------------------------------------------------------------------------
// 契約2 の 2 手元と origin のずれ
// ---------------------------------------------------------------------------

#[test]
fn ac96_4_local_and_remote_heads_of_one_branch_are_one_row_with_the_difference_noted() {
    let repos = Repos::new();
    repos.new_branch("both", "main");
    repos.commit("b.md", "1\n", "both 1");
    repos.push("both");
    let remote_tip = repos.git.sha(&repos.work, "HEAD");
    let local_tip = repos.commit("b.md", "1\n2\n", "both 2 local only");
    repos.new_branch("local-only", "main");
    repos.commit("l.md", "l\n", "local 1");
    repos.checkout("main");
    let client = repos.client();
    assert_eq!(client.fetch(), FetchOutcome::Fetched);
    let scan = client.scan(TRUNK, &BTreeSet::new()).unwrap();
    assert_eq!(names(&scan.rows).iter().collect::<BTreeSet<_>>(), ["both".to_string(), "local-only".to_string()].iter().collect());
    let both = row(&scan.rows, "both");
    assert!(!both.local_only && !both.remote_only);
    assert_eq!(both.local_ahead, 1, "the local branch has 1 commit origin does not");
    assert_eq!(both.local_behind, 0);
    assert_eq!(both.tip, remote_tip, "判断 16: the row's tip is origin's head when it exists (builds and PRs are made from pushed commits)");
    assert_ne!(both.tip, local_tip);
    assert_eq!(both.ahead, 1, "+N counts origin's commits; the extra local one is local_ahead");
    let local = row(&scan.rows, "local-only");
    assert!(local.local_only && !local.remote_only);
    assert_eq!(local.local_ahead, 0, "nothing to compare with");
}

// ---------------------------------------------------------------------------
// 契約3 の 5 幹の上の公開の版のタグ
// ---------------------------------------------------------------------------

#[test]
fn ac96_6_release_tags_on_the_trunk_are_listed_newest_first_and_capped() {
    let repos = Repos::new();
    repos.run(&["tag", "v0.1.0"]);
    for i in 2..=7 {
        repos.commit("README.md", &format!("# seed\n{i}\n"), &format!("m{i}"));
        repos.run(&["tag", &format!("v0.{i}.0")]);
    }
    repos.commit("README.md", "# seed\nuntagged\n", "untagged tip");
    repos.push("main");
    repos.run(&["push", "-q", "origin", "--tags"]);
    repos.new_branch("side", "main");
    repos.commit("s.md", "s\n", "side 1");
    repos.run(&["tag", "v9.9.9"]);
    repos.run(&["tag", "dev/side/1"]);
    repos.push("side");
    repos.run(&["push", "-q", "origin", "--tags"]);
    repos.checkout("main");
    let client = repos.client();
    assert_eq!(client.fetch(), FetchOutcome::Fetched);
    let scan = client.scan(TRUNK, &BTreeSet::new()).unwrap();
    let tags: Vec<&str> = scan.releases.iter().map(|r| r.tag.as_str()).collect();
    assert_eq!(tags, ["v0.7.0", "v0.6.0", "v0.5.0", "v0.4.0", "v0.3.0"], "newest 5 on the trunk; v9.9.9 is on a side branch, dev/side/1 is not a release tag");
    for mark in &scan.releases {
        assert_eq!(mark.sha, repos.run(&["rev-list", "-1", &mark.tag]), "{}: the commit the tag points at", mark.tag);
        assert!(!mark.installed && !mark.installable, "git alone cannot say; the command fills these from gh");
    }
}

// ---------------------------------------------------------------------------
// AC-96-10 守り: 罠が動かない・利用者のリポジトリに書かない・危ない設定なら fetch しない
// ---------------------------------------------------------------------------

#[test]
fn ac96_10_a_merge_driver_in_the_repository_does_not_run_and_no_object_lands_in_the_users_repo() {
    let sc = scene();
    let repos = &sc.repos;
    repos.squash_into_main("loop/req-92-stage3b", "squash 3b");
    repos.commit("stage3b.md", "3b-1 edited by trunk\n3b-2\n", "m3 trunk edits 3b's line");
    repos.push("main");
    // 罠: merge driver(merge-tree が利用者のリポジトリで動けば呼ばれる)
    let (driver, marker) = repos.marker_script("merge-driver");
    repos.run(&["config", "--local", "merge.evil.name", "evil"]);
    repos.run(&["config", "--local", "merge.evil.driver", &format!("{} %O %A %B", driver.display())]);
    std::fs::write(repos.git_dir().join("info/attributes"), "* merge=evil\n").unwrap();
    // 罠: hooks(fetch / checkout で呼ばれる)
    let hooks = repos._tmp.path().join("hooks");
    std::fs::create_dir_all(&hooks).unwrap();
    let (hook, hook_marker) = repos.marker_script("hook");
    for name in ["reference-transaction", "post-checkout", "pre-auto-gc", "post-merge", "post-index-change"] {
        std::fs::copy(&hook, hooks.join(name)).unwrap();
    }
    repos.run(&["config", "--local", "core.hooksPath", hooks.to_str().unwrap()]);
    // 罠の確認: この作業木で merge すれば driver は本当に呼ばれる(罠が生きている)
    let probe = repos._tmp.path().join("probe");
    repos.git.run(repos._tmp.path(), &["clone", "-q", repos.work.to_str().unwrap(), probe.to_str().unwrap()]);
    repos.git.run(&probe, &["config", "--local", "merge.evil.driver", &format!("{} %O %A %B", driver.display())]);
    std::fs::write(probe.join(".git/info/attributes"), "* merge=evil\n").unwrap();
    let _ = repos.git.cmd(&probe, &["merge", "--no-commit", "origin/loop/req-92-stage3b"]).output();
    assert!(marker.exists(), "sanity: the driver trap fires in a normal merge");
    std::fs::remove_file(&marker).unwrap();

    let client = repos.client();
    assert_eq!(client.fetch(), FetchOutcome::Fetched, "core.hooksPath is not a blocker; it is overridden by -c core.hooksPath=/dev/null");
    let before = repos.fingerprint();
    let scan = client.scan(TRUNK, &BTreeSet::new()).unwrap();
    assert!(row(&scan.rows, "loop/req-92-stage3b").merged, "merge-tree still works (in the shadow repository)");
    assert!(!marker.exists(), "the merge driver never ran (契約8 の 2 (i): merge-tree runs in the shadow repository where the config and attributes do not exist)");
    assert!(!hook_marker.exists(), "no hook ran (契約8 の 2 (i): -c core.hooksPath=/dev/null)");
    let after = repos.fingerprint();
    assert_eq!(before.objects, after.objects, "no object was written into the user's repository by the scan");
    assert_eq!(before.refs, after.refs);
    assert_eq!(before.config, after.config);
    assert_eq!(before.attributes, after.attributes);
    assert_eq!(before.head, after.head);
    assert_eq!(before.index_mtime, after.index_mtime, "the index is untouched (no checkout)");
    // 影のリポジトリは scratch の下
    let alternates = repos.scratch.join("shadow.git").join("objects").join("info").join("alternates");
    assert!(alternates.exists(), "the shadow repository reads the user's objects through alternates: {}", alternates.display());
    let target = std::fs::read_to_string(&alternates).unwrap();
    assert!(target.trim_end().ends_with("objects"), "{target}");
    assert!(Path::new(target.trim_end()).starts_with(std::fs::canonicalize(repos.git_dir()).unwrap()) || Path::new(target.trim_end()).starts_with(repos.git_dir()), "{target}");
    // 2 回目の fetch(origin に新しいものが無い)でも objects は増えない
    let before = repos.fingerprint();
    assert_eq!(client.fetch(), FetchOutcome::Fetched);
    assert_eq!(before.objects, repos.fingerprint().objects);
    assert!(!hook_marker.exists());
}

#[test]
fn ac96_10_fetch_is_skipped_when_the_local_config_sets_its_own_commands() {
    let repos = Repos::new();
    let client = repos.client();
    assert_eq!(client.fetch(), FetchOutcome::Fetched);
    let (script, marker) = repos.marker_script("ssh");
    repos.run(&["config", "--local", "core.sshCommand", script.to_str().unwrap()]);
    let config = client.local_config().unwrap();
    assert!(config.iter().any(|(k, _)| k == "core.sshcommand"), "{config:?}");
    assert_eq!(fetch_blockers(&config), vec!["core.sshcommand".to_string()]);
    assert_eq!(client.fetch(), FetchOutcome::Skipped, "契約8 の 2 (iii): `Fetch was skipped because this repository sets its own commands.`");
    assert!(!marker.exists());
    repos.run(&["config", "--local", "--unset", "core.sshCommand"]);
    assert_eq!(client.fetch(), FetchOutcome::Fetched);
    for (key, value) in [
        ("credential.helper", "!/bin/echo"),
        ("url.ssh://git@example.invalid/.insteadOf", "https://github.com/"),
        ("protocol.ext.allow", "always"),
        ("remote.origin.uploadpack", script.to_str().unwrap()),
    ] {
        repos.run(&["config", "--local", key, value]);
        assert_eq!(client.fetch(), FetchOutcome::Skipped, "{key} blocks the fetch");
        repos.run(&["config", "--local", "--unset", key]);
    }
    assert_eq!(client.fetch(), FetchOutcome::Fetched);
    assert!(!marker.exists(), "none of the configured commands ran");
    // 読むだけの scan は危ない設定があっても動く(fetch を飛ばすだけ)
    repos.run(&["config", "--local", "core.sshCommand", script.to_str().unwrap()]);
    assert!(client.scan(TRUNK, &BTreeSet::new()).is_ok());
    assert!(!marker.exists());
}

#[test]
fn ac96_10_the_production_transport_rules_refuse_a_local_path_origin() {
    // 判断 6 の裏: allow_local_transport(false)(本番)では手元のパスの origin へ fetch できない=protocol.allow=never が効いている。
    let repos = Repos::new();
    let client = GitClient::new(git_path(), repos.work.clone(), repos.scratch.clone());
    match client.fetch() {
        FetchOutcome::Failed(reason) => assert!(reason.to_lowercase().contains("file") || reason.to_lowercase().contains("transport") || reason.to_lowercase().contains("not allowed"), "{reason}"),
        other => panic!("a file:// origin must be refused in production: {other:?}"),
    }
    // git 自体の挙動の確認(テストの前提)
    // 道具の `cmd` は protocol.file.allow=always を前に付けるので、前提の確認だけは素の git で呼ぶ。
    let out = Command::new(git_path())
        .current_dir(&repos.work)
        .env("HOME", &repos.git.home)
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_TERMINAL_PROMPT", "0")
        .args(["-c", "protocol.allow=never", "-c", "protocol.https.allow=always", "-c", "protocol.ssh.allow=always", "fetch", "origin"])
        .output()
        .expect("git fetch");
    assert!(!out.status.success(), "protocol.allow=never must refuse a local path origin");
    let err = String::from_utf8_lossy(&out.stderr).to_string();
    assert!(err.contains("not allowed") || err.contains("transport"), "{err}");
}

#[test]
fn ac96_10_a_repository_with_an_unusual_ref_or_branch_name_is_read_without_running_anything() {
    let repos = Repos::new();
    for name in ["feature/with space", "weird;echo", "quote'name", "dash-start", "日本語/ブランチ"] {
        let ok = repos.git.cmd(&repos.work, &["checkout", "-q", "-b", name, "main"]).output().unwrap().status.success();
        if !ok {
            continue; // git 自身が許さない名前は飛ばす
        }
        repos.commit("f.md", &format!("{name}\n"), &format!("commit for {name}"));
        repos.run(&["push", "-q", "origin", &format!("HEAD:refs/heads/{name}")]);
    }
    repos.checkout("main");
    let client = repos.client();
    assert_eq!(client.fetch(), FetchOutcome::Fetched);
    let scan = client.scan(TRUNK, &BTreeSet::new()).unwrap();
    let got: BTreeSet<String> = names(&scan.rows).into_iter().collect();
    for expected in ["weird;echo", "quote'name", "dash-start", "日本語/ブランチ"] {
        assert!(got.contains(expected), "{expected} is listed as data: {got:?}");
    }
    assert!(!repos._tmp.path().join("echo").exists());
}
