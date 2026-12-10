//! 要件96 ステージ3 の受け入れテスト — 実際の git で `BranchRow.origin`(本当の出元)と `BranchRow.trunk_merges`
//! (main を取り込んだ所)、`trunk_points` に足す点を確かめる(AC-96-19・契約14)。
//!
//! 試験用のリポジトリの作り方は `acceptance_req96e.rs` と同じ(一時のフォルダに bare の origin と clone。ネットワークは使わない。
//! `allow_local_transport(true)` はテスト専用の口)。由谷の実リポジトリには触れない。
//!
//! ## 口(test-writer 2026-12-09。docs/requirements/req-96-interfaces.md「ステージ3」に写す)
//! ```rust
//! // src-tauri/src/branches/mod.rs
//! pub const TRUNK_MERGES_MAX: usize = 20;
//! pub struct BranchRow { …既存の欄…,
//!     pub origin: String,             // 本当の出元(JSON の鍵 `origin`)。取り込みの無い枝・列が空・base が空のときは base と同じ
//!     pub trunk_merges: Vec<String>,  // 取り込んだ所 P(JSON の鍵 `trunkMerges`)。新しい順・同じ P は 1 つ・上限 TRUNK_MERGES_MAX
//! }
//! // scan(): trunk_points に、全部の枝(merged も)の origin と trunk_merges の P を足す(数え方は契約12 の 4 のまま)
//! ```
//!
//! ## 判断の記録(test-writer 2026-12-09)
//! - 「新しい順」=`git rev-list --first-parent <先頭> ^<幹>` の並び(先頭に近いマージのコミットが先)。同じ P が 2 回出たら新しい方の
//!   位置に 1 つ。上限を超えたら古い方(列の後ろ)を落とす。落とした P は(ほかの理由が無ければ)幹の点にもしない(契約14 の 4 は
//!   「`trunkMerges` の P を足す」なので、上限の後の列)
//! - 取り込みの見分けは試験の中で git に別に問い合わせて作った答え(`oracle`)と全部の行で比べる(個々の場面の assert と両方)
//! - 3 番目の親だけが幹に入っているマージ(octopus)は取り込みにしない(契約14 の 1「3 番目以降の親は見ない」)。そのとき出元は
//!   1 番目の親をたどったいちばん古いコミットの親のまま(base とは違ってよい)
//! - 契約14 の 5 の「ブランチ 1 本につき定数回」は git の呼び出しを数える口が無いので、ここでは見ない(reviewer がコードで見る)

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::process::Command;

use vellis_lib::branches::{BranchRow, BranchScan, FetchOutcome, GitClient, TrunkPoint, TRUNK_MERGES_MAX};

// ---------------------------------------------------------------------------
// helpers(acceptance_req96e.rs と同じ作法)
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

    /// 時刻を進めて(60 秒ずつ)命令を打つ。返りは標準出力。
    fn dated_stdout(&self, dir: &Path, args: &[&str]) -> String {
        let t = self.tick();
        let date = format!("{t} +0000");
        let out = self.cmd(dir, args).env("GIT_AUTHOR_DATE", &date).env("GIT_COMMITTER_DATE", &date).output().unwrap();
        assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).trim_end().to_string()
    }

    /// 時刻を進めてコミット系の命令を打つ。返りは HEAD。
    fn dated(&self, dir: &Path, args: &[&str]) -> String {
        self.dated_stdout(dir, args);
        self.run(dir, &["rev-parse", "HEAD"])
    }

    fn commit(&self, dir: &Path, file: &str, content: &str, message: &str) -> String {
        std::fs::write(dir.join(file), content).unwrap();
        self.run(dir, &["add", "-A"]);
        self.dated(dir, &["commit", "-q", "-m", message])
    }

    fn committed_at(&self, dir: &Path, rev: &str) -> i64 {
        self.run(dir, &["log", "-1", "--format=%ct", rev]).parse().unwrap()
    }

    fn subject(&self, dir: &Path, rev: &str) -> String {
        self.run(dir, &["log", "-1", "--format=%s", rev])
    }
}

struct Repos {
    _tmp: tempfile::TempDir,
    git: Git,
    work: PathBuf,
    scratch: PathBuf,
}

impl Repos {
    fn new() -> Self {
        let tmp = tempfile::Builder::new().prefix("vellis-req96f-").tempdir().unwrap();
        let root = tmp.path().to_path_buf();
        let home = root.join("home");
        std::fs::create_dir_all(&home).unwrap();
        let git = Git::new(&home);
        let origin = root.join("origin.git");
        let seed = root.join("seed");
        std::fs::create_dir_all(&seed).unwrap();
        git.run(&seed, &["init", "-q", "-b", "main"]);
        git.commit(&seed, "README.md", "# seed\n", "m0 seed");
        git.run(&root, &["init", "-q", "--bare", "-b", "main", origin.to_str().unwrap()]);
        git.run(&seed, &["remote", "add", "origin", origin.to_str().unwrap()]);
        git.run(&seed, &["push", "-q", "origin", "main"]);
        let work = root.join("work");
        git.run(&root, &["clone", "-q", origin.to_str().unwrap(), work.to_str().unwrap()]);
        let scratch = root.join("scratch");
        std::fs::create_dir_all(&scratch).unwrap();
        Self { _tmp: tmp, git, work, scratch }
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

    /// 幹(main)に 1 つコミットする(README.md に 1 行足す)。ブランチは main に戻した後もそのまま。
    fn trunk_commit(&self, message: &str) -> String {
        self.checkout("main");
        let path = self.work.join("README.md");
        let mut body = std::fs::read_to_string(&path).unwrap();
        body.push_str(message);
        body.push('\n');
        std::fs::write(&path, body).unwrap();
        self.run(&["add", "-A"]);
        self.git.dated(&self.work, &["commit", "-q", "-m", message])
    }

    fn push(&self, refspec: &str) {
        self.run(&["push", "-q", "origin", refspec]);
    }

    fn push_tags(&self) {
        self.run(&["push", "-q", "origin", "--tags"]);
    }

    fn checkout(&self, branch: &str) {
        self.run(&["checkout", "-q", branch]);
    }

    fn new_branch(&self, name: &str, from: &str) {
        self.run(&["checkout", "-q", "-b", name, from]);
    }

    fn sha(&self, rev: &str) -> String {
        self.git.sha(&self.work, rev)
    }

    /// 今のブランチに `what`(手元の main・ほかのブランチ)を --no-ff で取り込む。返りはマージのコミット。
    fn merge_here(&self, what: &str, message: &str) -> String {
        self.git.dated(&self.work, &["merge", "-q", "--no-ff", "-m", message, what])
    }

    /// `branch` に手元の main を取り込む(ブランチの側にマージのコミット)。返りはマージのコミット。
    fn merge_main_into(&self, branch: &str, message: &str) -> String {
        self.checkout(branch);
        self.merge_here("main", message)
    }

    /// 今の HEAD の木で、親を `parents` の順にしたコミットを作り、今のブランチをそこへ進める(octopus・同じ P の 2 回目を作る)。
    fn commit_with_parents(&self, parents: &[&str], message: &str) -> String {
        let mut args: Vec<String> = vec!["commit-tree".into(), "HEAD^{tree}".into()];
        for p in parents {
            args.push("-p".into());
            args.push((*p).to_string());
        }
        args.push("-m".into());
        args.push(message.into());
        let argv: Vec<&str> = args.iter().map(String::as_str).collect();
        let sha = self.git.dated_stdout(&self.work, &argv);
        self.run(&["reset", "-q", "--hard", &sha]);
        sha
    }

    fn scan(&self) -> BranchScan {
        let client = self.client();
        assert_eq!(client.fetch(), FetchOutcome::Fetched);
        client.scan(TRUNK, &BTreeSet::new()).unwrap()
    }

    /// `git rev-list --count --first-parent <newer> ^<older>` − 1(契約12 の 4 の数え方)。
    fn first_parent_gap(&self, newer: &str, older: &str) -> u32 {
        let n: u32 = self.run(&["rev-list", "--count", "--first-parent", newer, &format!("^{older}"), "--"]).parse().unwrap();
        n - 1
    }

    fn on_first_parent(&self, trunk: &str, sha: &str) -> bool {
        self.run(&["rev-list", "--first-parent", trunk, "--"]).lines().any(|l| l.trim() == sha)
    }

    fn is_ancestor(&self, a: &str, b: &str) -> bool {
        self.git.cmd(&self.work, &["merge-base", "--is-ancestor", a, b]).status().unwrap().success()
    }

    fn merge_base(&self, a: &str, b: &str) -> String {
        let out = self.git.cmd(&self.work, &["merge-base", a, b]).output().unwrap();
        if out.status.success() {
            String::from_utf8_lossy(&out.stdout).trim().to_string()
        } else {
            String::new()
        }
    }

    /// `rev-list --left-right --count <trunk>...<tip>` → (ahead, behind)。
    fn ahead_behind(&self, trunk: &str, tip: &str) -> (u32, u32) {
        let out = self.run(&["rev-list", "--left-right", "--count", &format!("{trunk}...{tip}"), "--"]);
        let mut it = out.split_whitespace().map(|n| n.parse::<u32>().unwrap());
        let behind = it.next().unwrap();
        let ahead = it.next().unwrap();
        (ahead, behind)
    }

    /// 契約14 の 1・2 を git に別に問い合わせて作った答え: (origin, trunk_merges)。
    fn oracle(&self, trunk: &str, tip: &str, base: &str) -> (String, Vec<String>) {
        let out = self.run(&["rev-list", "--first-parent", "--parents", tip, &format!("^{trunk}"), "--"]);
        let lines: Vec<Vec<&str>> = out.lines().map(|l| l.split_whitespace().collect()).filter(|f: &Vec<&str>| !f.is_empty()).collect();
        let mut merges: Vec<String> = Vec::new();
        for fields in &lines {
            if fields.len() >= 3 {
                let p = fields[2];
                if self.is_ancestor(p, trunk) && !merges.iter().any(|m| m == p) {
                    merges.push(p.to_string());
                }
            }
        }
        merges.truncate(TRUNK_MERGES_MAX);
        let origin = if base.is_empty() {
            String::new()
        } else {
            match lines.last() {
                Some(oldest) if oldest.len() >= 2 => oldest[1].to_string(),
                _ => base.to_string(),
            }
        };
        (origin, merges)
    }
}

impl Git {
    fn sha(&self, dir: &Path, rev: &str) -> String {
        self.run(dir, &["rev-parse", rev])
    }
}

const TRUNK: &str = "refs/remotes/origin/main";

fn row<'a>(rows: &'a [BranchRow], name: &str) -> &'a BranchRow {
    rows.iter().find(|r| r.name == name).unwrap_or_else(|| panic!("row {name} in {:?}", rows.iter().map(|r| &r.name).collect::<Vec<_>>()))
}

fn shas(points: &[TrunkPoint]) -> Vec<&str> {
    points.iter().map(|p| p.sha.as_str()).collect()
}

fn gaps(points: &[TrunkPoint]) -> Vec<Option<u32>> {
    points.iter().map(|p| p.gap_after).collect()
}

fn strs(v: &[String]) -> Vec<&str> {
    v.iter().map(String::as_str).collect()
}

/// 全部の行で: `base`・`ahead`・`behind` は git の答えのまま(契約14 の 3)、`origin`・`trunk_merges` は git に別に
/// 問い合わせた答えと同じ(契約14 の 1・2)。
fn check_rows(repos: &Repos, scan: &BranchScan) {
    let trunk = scan.trunk.sha.as_str();
    for r in &scan.rows {
        assert_eq!(r.base, repos.merge_base(trunk, &r.tip), "{}: base stays `git merge-base <trunk> <tip>`", r.name);
        assert_eq!((r.ahead, r.behind), repos.ahead_behind(trunk, &r.tip), "{}: +N -M stay git's answer", r.name);
        let (origin, merges) = repos.oracle(trunk, &r.tip, &r.base);
        assert_eq!(r.origin, origin, "{}: origin = the first parent of the oldest commit on the first-parent line off the trunk", r.name);
        assert_eq!(r.trunk_merges, merges, "{}: trunk_merges = second parents in the trunk, newest first, once each, at most {TRUNK_MERGES_MAX}", r.name);
        assert!(r.trunk_merges.len() <= TRUNK_MERGES_MAX);
    }
}

/// 点=幹の先頭 ∪ 分かれた所 ∪ 出元 ∪ 取り込んだ所 ∪ タグ(全部の枝。merged も)。同じ sha は 1 点。件名と日時は git のまま。
/// 隣の点が幹の first-parent の上にあれば gap_after は git の数え方と同じ(契約14 の 4・契約12 の 4)。
fn check_points(repos: &Repos, scan: &BranchScan) {
    let points = &scan.trunk_points;
    assert!(!points.is_empty(), "the trunk tip is always a point");
    assert_eq!(points[0].sha, scan.trunk.sha, "the tip is the first (newest) point");
    let set: BTreeSet<&str> = points.iter().map(|p| p.sha.as_str()).collect();
    assert_eq!(set.len(), points.len(), "one point per commit: {:?}", shas(points));
    let mut expected: BTreeSet<String> = BTreeSet::new();
    expected.insert(scan.trunk.sha.clone());
    for r in &scan.rows {
        if !r.base.is_empty() {
            expected.insert(r.base.clone());
        }
        if !r.origin.is_empty() {
            expected.insert(r.origin.clone());
        }
        for p in &r.trunk_merges {
            expected.insert(p.clone());
        }
    }
    for m in &scan.releases {
        expected.insert(m.sha.clone());
    }
    assert_eq!(
        set.iter().map(|s| s.to_string()).collect::<BTreeSet<_>>(),
        expected,
        "points = tip ∪ fork points ∪ origins ∪ trunk merges ∪ release tags (契約14 の 4)"
    );
    for p in points {
        assert_eq!(p.subject, repos.git.subject(&repos.work, &p.sha), "{}: subject", p.sha);
        assert_eq!(p.committed_at, repos.git.committed_at(&repos.work, &p.sha), "{}: committed_at", p.sha);
    }
    for w in points.windows(2) {
        let (a, b) = (&w[0], &w[1]);
        let both_on_line = repos.on_first_parent(&scan.trunk.sha, &a.sha) && repos.on_first_parent(&scan.trunk.sha, &b.sha);
        if both_on_line {
            assert_eq!(a.gap_after, Some(repos.first_parent_gap(&a.sha, &b.sha)), "{} → {}: gap_after = rev-list --count --first-parent − 1", a.sha, b.sha);
        } else {
            assert_eq!(a.gap_after, None, "{} → {}: a point off the first-parent line cannot be counted", a.sha, b.sha);
        }
    }
    assert_eq!(points.last().unwrap().gap_after, None, "the last point has nothing after it");
}

// ---------------------------------------------------------------------------
// AC-96-19 取り込みの無い枝
// ---------------------------------------------------------------------------

#[test]
fn ac96_19_the_limit_of_trunk_merges_is_20() {
    assert_eq!(TRUNK_MERGES_MAX, 20, "契約14 の 3");
}

#[test]
fn ac96_19_a_branch_without_a_merge_of_the_trunk_has_origin_equal_to_base_and_no_trunk_merges() {
    let repos = Repos::new();
    let m0 = repos.sha("HEAD");
    let m1 = repos.trunk_commit("m1");
    repos.push("main");
    repos.new_branch("plain", &m1);
    repos.commit("plain.md", "p1\n", "plain 1");
    repos.commit("plain.md", "p1\np2\n", "plain 2");
    repos.push("plain");
    repos.new_branch("plain-child", "plain");
    repos.commit("child.md", "c1\n", "child 1");
    repos.push("plain-child");
    repos.new_branch("old", &m0);
    repos.commit("old.md", "o1\n", "old 1");
    repos.push("old");
    repos.new_branch("local-only", &m1);
    repos.commit("local.md", "l\n", "local 1");
    let m2 = repos.trunk_commit("m2");
    repos.push("main");
    let scan = repos.scan();
    check_rows(&repos, &scan);
    check_points(&repos, &scan);
    for r in &scan.rows {
        assert_eq!(r.origin, r.base, "{}: origin = base without a merge of the trunk (契約14 の 2)", r.name);
        assert!(r.trunk_merges.is_empty(), "{}: no trunk merges", r.name);
    }
    assert_eq!(row(&scan.rows, "plain").origin, m1);
    assert_eq!(row(&scan.rows, "plain-child").origin, m1);
    assert_eq!(row(&scan.rows, "plain-child").parent.as_deref(), Some("plain"));
    assert_eq!(row(&scan.rows, "old").origin, m0);
    assert_eq!(shas(&scan.trunk_points), [m2.as_str(), m1.as_str(), m0.as_str()], "no new point without a merge of the trunk");
}

#[test]
fn ac96_19_origin_and_trunk_merges_serialize_in_camel_case() {
    let repos = Repos::new();
    let m0 = repos.sha("HEAD");
    repos.new_branch("feature", &m0);
    repos.commit("f.md", "f1\n", "feature 1");
    let m1 = repos.trunk_commit("m1");
    repos.push("main");
    repos.merge_main_into("feature", "merge main into feature");
    repos.commit("f.md", "f1\nf2\n", "feature 2");
    repos.push("feature");
    repos.new_branch("quiet", "main");
    repos.commit("q.md", "q\n", "quiet 1");
    repos.push("quiet");
    let scan = repos.scan();
    let v = serde_json::to_value(row(&scan.rows, "feature")).unwrap();
    assert_eq!(v["origin"], serde_json::json!(m0));
    assert_eq!(v["trunkMerges"], serde_json::json!([m1]));
    assert!(v.get("trunk_merges").is_none(), "snake_case must not leak");
    let quiet = serde_json::to_value(row(&scan.rows, "quiet")).unwrap();
    assert_eq!(quiet["origin"], serde_json::json!(m1));
    assert_eq!(quiet["trunkMerges"], serde_json::json!([]), "an empty list, not null or missing");
}

// ---------------------------------------------------------------------------
// AC-96-19 main を 2 回取り込んだ枝
// ---------------------------------------------------------------------------

#[test]
fn ac96_19_a_branch_that_merged_main_twice_keeps_its_first_fork_as_origin_and_lists_both_merges_newest_first() {
    let repos = Repos::new();
    let m0 = repos.sha("HEAD");
    repos.new_branch("twice", &m0);
    repos.commit("t.md", "1\n", "twice 1");
    let m1 = repos.trunk_commit("m1");
    repos.merge_main_into("twice", "merge main (1)");
    repos.commit("t.md", "1\n2\n", "twice 2");
    let _m2 = repos.trunk_commit("m2");
    let m3 = repos.trunk_commit("m3");
    repos.merge_main_into("twice", "merge main (2)");
    repos.commit("t.md", "1\n2\n3\n", "twice 3");
    repos.push("twice");
    let m4 = repos.trunk_commit("m4");
    repos.push("main");
    let scan = repos.scan();
    check_rows(&repos, &scan);
    check_points(&repos, &scan);
    let twice = row(&scan.rows, "twice");
    assert_eq!(twice.origin, m0, "origin = where it first left the trunk (契約14 の 2)");
    assert_eq!(strs(&twice.trunk_merges), [m3.as_str(), m1.as_str()], "both merged points, newest first (契約14 の 3)");
    assert_eq!(twice.base, m3, "base stays the newest merge-base (契約14 の 3)");
    assert_eq!((twice.ahead, twice.behind), (5, 1), "3 own commits + 2 merges ahead; m4 behind");
    assert_eq!(shas(&scan.trunk_points), [m4.as_str(), m3.as_str(), m1.as_str(), m0.as_str()], "the origin and both merged points are points");
    assert_eq!(gaps(&scan.trunk_points), [Some(0), Some(1), Some(0), None], "m2 sits between m3 and m1");
}

#[test]
fn ac96_19_the_same_merged_point_twice_is_listed_once() {
    let repos = Repos::new();
    let m0 = repos.sha("HEAD");
    repos.new_branch("dup", &m0);
    repos.commit("d.md", "1\n", "dup 1");
    let m1 = repos.trunk_commit("m1");
    repos.push("main");
    repos.merge_main_into("dup", "merge main");
    repos.commit("d.md", "1\n2\n", "dup 2");
    let head = repos.sha("HEAD");
    repos.commit_with_parents(&[&head, &m1], "merge m1 again");
    repos.commit("d.md", "1\n2\n3\n", "dup 3");
    repos.push("dup");
    let scan = repos.scan();
    check_rows(&repos, &scan);
    check_points(&repos, &scan);
    let dup = row(&scan.rows, "dup");
    assert_eq!(strs(&dup.trunk_merges), [m1.as_str()], "one entry per merged point (契約14 の 3)");
    assert_eq!(dup.origin, m0);
}

// ---------------------------------------------------------------------------
// AC-96-19 積み重ねて main を取り込んだ子(このリポジトリの loop/req-94-stage2 の形)
// ---------------------------------------------------------------------------

#[test]
fn ac96_19_a_stacked_child_that_merged_main_keeps_its_parent_and_its_origin_is_on_the_parents_side() {
    let repos = Repos::new();
    let _m0 = repos.sha("HEAD");
    let m1 = repos.trunk_commit("m1");
    repos.push("main");
    repos.new_branch("docs/req94-agent-dashboard", &m1);
    repos.commit("docs.md", "d1\n", "docs 1");
    repos.push("docs/req94-agent-dashboard");
    repos.new_branch("loop/req-94-stage1", "docs/req94-agent-dashboard");
    repos.commit("s1.md", "a1\n", "stage1 1");
    repos.commit("s1.md", "a1\na2\n", "stage1 2");
    repos.push("loop/req-94-stage1");
    repos.new_branch("loop/req-94-stage2", "loop/req-94-stage1");
    repos.commit("s2.md", "c1\n", "stage2 1");
    let m2 = repos.trunk_commit("m2");
    let m3 = repos.trunk_commit("m3 (90ce1d6)");
    repos.push("main");
    repos.merge_main_into("loop/req-94-stage2", "Merge main into loop/req-94-stage2");
    repos.commit("s2.md", "c1\nc2\n", "stage2 2");
    repos.push("loop/req-94-stage2");
    repos.new_branch("loop/req-94-stage2b", "loop/req-94-stage2");
    repos.commit("s2b.md", "e1\n", "stage2b 1");
    repos.push("loop/req-94-stage2b");
    let m4 = repos.trunk_commit("m4");
    repos.push("main");
    let scan = repos.scan();
    check_rows(&repos, &scan);
    check_points(&repos, &scan);

    let docs = row(&scan.rows, "docs/req94-agent-dashboard");
    let s1 = row(&scan.rows, "loop/req-94-stage1");
    let s2 = row(&scan.rows, "loop/req-94-stage2");
    let s2b = row(&scan.rows, "loop/req-94-stage2b");
    assert_eq!(s1.parent.as_deref(), Some("docs/req94-agent-dashboard"));
    assert_eq!(s2.parent.as_deref(), Some("loop/req-94-stage1"), "the parent stays the parent after merging main (契約14 の 3)");
    assert_eq!(s2b.parent.as_deref(), Some("loop/req-94-stage2"));
    assert_eq!(s2.base, m3, "base moved to the merged point (as before)");
    assert_eq!(s2.origin, m1, "origin is on the parent's side: where the stack first left the trunk");
    assert_eq!(s2.origin, s1.origin);
    assert_eq!(s1.origin, docs.origin);
    assert_eq!(strs(&s2.trunk_merges), [m3.as_str()]);
    assert_eq!(strs(&s2b.trunk_merges), [m3.as_str()], "the child of the child has the same merge on its first-parent line");
    assert_eq!(s2b.origin, m1);
    assert!(s1.trunk_merges.is_empty() && docs.trunk_merges.is_empty());
    assert_eq!(s1.origin, s1.base);
    assert_eq!(shas(&scan.trunk_points), [m4.as_str(), m3.as_str(), m1.as_str()], "m2 is not a point (nothing forks or merges there)");
    assert_eq!(gaps(&scan.trunk_points), [Some(0), Some(1), None], "m2 sits between m3 and m1");
    let _ = m2;
}

// ---------------------------------------------------------------------------
// AC-96-19 ブランチどうしのマージ・3 番目の親は取り込みにしない
// ---------------------------------------------------------------------------

#[test]
fn ac96_19_a_merge_from_another_branch_is_not_a_trunk_merge() {
    let repos = Repos::new();
    let m0 = repos.sha("HEAD");
    repos.new_branch("other", &m0);
    let o1 = repos.commit("o.md", "o1\n", "other 1");
    repos.push("other");
    repos.new_branch("feat", &m0);
    repos.commit("f.md", "f1\n", "feat 1");
    repos.merge_here("other", "Merge other into feat");
    repos.commit("f.md", "f1\nf2\n", "feat 2");
    let m1 = repos.trunk_commit("m1");
    repos.push("main");
    repos.merge_main_into("feat", "Merge main into feat");
    repos.commit("f.md", "f1\nf2\nf3\n", "feat 3");
    repos.push("feat");
    // 2 番目の親はブランチ・3 番目の親が幹(octopus)→ 取り込みにしない
    repos.new_branch("octo", &m0);
    let x1 = repos.commit("x.md", "x1\n", "octo 1");
    repos.commit_with_parents(&[&x1, &o1, &m1], "octopus: other + main");
    repos.commit("x.md", "x1\nx2\n", "octo 2");
    repos.push("octo");
    let scan = repos.scan();
    check_rows(&repos, &scan);
    check_points(&repos, &scan);
    let feat = row(&scan.rows, "feat");
    assert_eq!(strs(&feat.trunk_merges), [m1.as_str()], "the merge of `other` (not in the trunk) is not listed (契約14 の 1・(s3-d))");
    assert!(!feat.trunk_merges.contains(&o1));
    assert_eq!(feat.origin, m0);
    let octo = row(&scan.rows, "octo");
    assert!(octo.trunk_merges.is_empty(), "the third parent is not looked at (契約14 の 1): {:?}", octo.trunk_merges);
    assert_eq!(octo.origin, m0, "origin follows the first parents only");
    assert!(!scan.trunk_points.iter().any(|p| p.sha == o1), "a branch's commit is never a trunk point");
}

// ---------------------------------------------------------------------------
// AC-96-19 早送りの取り込み・履歴の繋がらない枝
// ---------------------------------------------------------------------------

#[test]
fn ac96_19_a_fast_forward_only_moves_base() {
    let repos = Repos::new();
    let m0 = repos.sha("HEAD");
    repos.new_branch("ff-only", &m0);
    repos.push("ff-only");
    repos.new_branch("ff-then-work", &m0);
    repos.push("ff-then-work");
    let m1 = repos.trunk_commit("m1");
    let m2 = repos.trunk_commit("m2");
    let _m3 = repos.trunk_commit("m3");
    repos.push("main");
    repos.checkout("ff-only");
    repos.run(&["merge", "-q", "--ff-only", &m1]);
    repos.push("ff-only");
    repos.checkout("ff-then-work");
    repos.run(&["merge", "-q", "--ff-only", &m2]);
    repos.commit("w.md", "w1\n", "work 1");
    repos.push("ff-then-work");
    let scan = repos.scan();
    check_rows(&repos, &scan);
    check_points(&repos, &scan);
    let ff = row(&scan.rows, "ff-only");
    assert_eq!((ff.base.as_str(), ff.origin.as_str()), (m1.as_str(), m1.as_str()), "tip on the trunk: origin = base (契約14 の 2)");
    assert!(ff.trunk_merges.is_empty(), "a fast-forward is not a merge (契約14 の 1)");
    assert_eq!((ff.ahead, ff.behind), (0, 2));
    let work = row(&scan.rows, "ff-then-work");
    assert_eq!(work.base, m2, "base moved by the fast-forward");
    assert_eq!(work.origin, m2, "and origin with it (no merge commit to look through)");
    assert!(work.trunk_merges.is_empty());
    assert!(!scan.trunk_points.iter().any(|p| p.sha == m0), "m0 is no longer anybody's fork point or origin");
}

#[test]
fn ac96_19_a_branch_with_unrelated_history_has_empty_origin_like_base() {
    let repos = Repos::new();
    repos.run(&["checkout", "-q", "--orphan", "lonely"]);
    repos.run(&["rm", "-q", "-rf", "--cached", "."]);
    std::fs::remove_file(repos.work.join("README.md")).unwrap();
    repos.commit("lonely.md", "l1\n", "lonely 1");
    repos.commit("lonely.md", "l1\nl2\n", "lonely 2");
    repos.push("lonely");
    repos.checkout("main");
    let scan = repos.scan();
    check_rows(&repos, &scan);
    check_points(&repos, &scan);
    let lonely = row(&scan.rows, "lonely");
    assert_eq!(lonely.base, "");
    assert_eq!(lonely.origin, "", "origin = base when the histories are unrelated (契約14 の 2)");
    assert!(lonely.trunk_merges.is_empty());
}

// ---------------------------------------------------------------------------
// AC-96-19 上限 TRUNK_MERGES_MAX
// ---------------------------------------------------------------------------

#[test]
fn ac96_19_trunk_merges_keep_the_newest_trunk_merges_max_and_drop_the_older_ones() {
    let repos = Repos::new();
    let m0 = repos.sha("HEAD");
    repos.new_branch("many", &m0);
    repos.commit("n.md", "0\n", "many 0");
    let rounds = TRUNK_MERGES_MAX + 2;
    let mut merged: Vec<String> = Vec::new();
    let mut body = String::from("0\n");
    for i in 1..=rounds {
        merged.push(repos.trunk_commit(&format!("m{i}")));
        repos.merge_main_into("many", &format!("merge main ({i})"));
        body.push_str(&format!("{i}\n"));
        repos.commit("n.md", &body, &format!("many {i}"));
    }
    repos.push("main");
    repos.push("many");
    let scan = repos.scan();
    check_rows(&repos, &scan);
    check_points(&repos, &scan);
    let many = row(&scan.rows, "many");
    let newest_first: Vec<&str> = merged.iter().rev().map(String::as_str).collect();
    assert_eq!(many.trunk_merges.len(), TRUNK_MERGES_MAX, "at most TRUNK_MERGES_MAX (契約14 の 3)");
    assert_eq!(strs(&many.trunk_merges), newest_first[..TRUNK_MERGES_MAX], "the newest ones are kept, newest first");
    assert_eq!(many.origin, m0, "origin is still where it first left the trunk");
    for dropped in &merged[..2] {
        assert!(!many.trunk_merges.contains(dropped), "the oldest ones are dropped");
        assert!(!scan.trunk_points.iter().any(|p| &p.sha == dropped), "a dropped merge is not a point");
    }
    let tip = merged.last().unwrap();
    assert_eq!(&many.base, tip);
}

// ---------------------------------------------------------------------------
// AC-96-19 Show Merged にかかわらず: マージ済みの枝の出元と取り込んだ所も点
// ---------------------------------------------------------------------------

#[test]
fn ac96_19_a_merged_branch_still_gives_its_origin_and_merged_points_to_trunk_points() {
    let repos = Repos::new();
    let m0 = repos.sha("HEAD");
    repos.new_branch("done", &m0);
    repos.commit("done.md", "d1\n", "done 1");
    let m1 = repos.trunk_commit("m1");
    repos.merge_main_into("done", "merge main into done");
    repos.commit("done.md", "d1\nd2\n", "done 2");
    repos.push("done");
    // done を幹へ squash(done の先頭は幹に入らないが merged と見分けられる=契約2 の 3)
    repos.checkout("main");
    repos.run(&["merge", "--squash", "-q", "done"]);
    let _squash = repos.git.dated(&repos.work, &["commit", "-q", "-m", "squash done"]);
    let m3 = repos.trunk_commit("m3");
    repos.push("main");
    let scan = repos.scan();
    check_rows(&repos, &scan);
    check_points(&repos, &scan);
    let done = row(&scan.rows, "done");
    assert!(done.merged, "sanity: done was squashed into the trunk");
    assert_eq!(done.origin, m0);
    assert_eq!(strs(&done.trunk_merges), [m1.as_str()]);
    let points = shas(&scan.trunk_points);
    assert!(points.contains(&m0.as_str()), "a merged branch's origin is a point regardless of Show Merged (契約14 の 4)");
    assert!(points.contains(&m1.as_str()), "and so is its merged point");
    assert_eq!(points[0], m3.as_str());
}
