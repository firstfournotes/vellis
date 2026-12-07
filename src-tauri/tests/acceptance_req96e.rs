//! 要件96 段階2 の受け入れテスト — 実際の git で `BranchRow.subject` と `trunk_points` を確かめる(AC-96-17・契約12 の 4)、
//! `branches_list` の答えの形(`trunkPoints`)、線の色のトークンの既定への補い(契約13 の 3・AC-96-18 の Rust 側)。
//!
//! 試験用のリポジトリの作り方は `acceptance_req96b.rs` と同じ(一時のフォルダに bare の origin と clone。ネットワークは使わない。
//! `allow_local_transport(true)` はテスト専用の口)。
//!
//! ## 判断の記録(test-writer 2026-12-07。interfaces の判断 40・42)
//! - 点=幹の先頭・全部の枝(merged も)の分かれた所・`releases` のタグの sha。同じ sha は 1 点。新しい順(幹の first-parent の順)
//! - `gap_after` = `rev-list --count --first-parent <この点> ^<次の点>` − 1。最後の点は None
//! - 幹の first-parent の上に無い分かれた所(幹がマージのコミットを持つとき)は committed_at の順で間に挟み、その点と直前の点の gap_after は None
//! - 契約13 の 3 は `resolve_theme` の既存の補い(無い名前は Default で埋める)で満たす。`TOKENS` に `color-graph-1`〜`8` が Color で載る

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::process::Command;

use vellis_lib::branches::{BranchRow, FetchOutcome, GitClient, TrunkPoint};
use vellis_lib::commands::branches::BranchesListing;
use vellis_lib::theme::{resolve_theme, TokenType, TOKENS};

// ---------------------------------------------------------------------------
// helpers(acceptance_req96b.rs と同じ作法)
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

    /// 時刻を進めて(60 秒ずつ)コミット系の命令を打つ。返りは HEAD。
    fn dated(&self, dir: &Path, args: &[&str]) -> String {
        let t = self.tick();
        let date = format!("{t} +0000");
        let out = self.cmd(dir, args).env("GIT_AUTHOR_DATE", &date).env("GIT_COMMITTER_DATE", &date).output().unwrap();
        assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
        self.run(dir, &["rev-parse", "HEAD"])
    }

    fn commit(&self, dir: &Path, file: &str, content: &str, message: &str) -> String {
        std::fs::write(dir.join(file), content).unwrap();
        self.run(dir, &["add", "-A"]);
        self.dated(dir, &["commit", "-q", "-m", message])
    }

    fn sha(&self, dir: &Path, rev: &str) -> String {
        self.run(dir, &["rev-parse", rev])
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
        let tmp = tempfile::Builder::new().prefix("vellis-req96e-").tempdir().unwrap();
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

    fn tag(&self, name: &str) {
        self.run(&["tag", name]);
    }

    fn sha(&self, rev: &str) -> String {
        self.git.sha(&self.work, rev)
    }

    /// `branch` を幹へ squash。返りは squash のコミット。
    fn squash_into_main(&self, branch: &str, message: &str) -> String {
        self.checkout("main");
        self.run(&["merge", "--squash", "-q", branch]);
        let sha = self.git.dated(&self.work, &["commit", "-q", "-m", message]);
        self.push("main");
        sha
    }

    /// `branch` を幹へ --no-ff でマージ(マージのコミットも時刻を進める)。返りはマージのコミット。
    fn merge_no_ff_into_main(&self, branch: &str, message: &str) -> String {
        self.checkout("main");
        let sha = self.git.dated(&self.work, &["merge", "-q", "--no-ff", "-m", message, branch]);
        self.push("main");
        sha
    }

    /// `git rev-list --count --first-parent <newer> ^<older>` − 1(契約12 の 4 の数え方)。
    fn first_parent_gap(&self, newer: &str, older: &str) -> u32 {
        let n: u32 = self.run(&["rev-list", "--count", "--first-parent", newer, &format!("^{older}"), "--"]).parse().unwrap();
        n - 1
    }

    fn on_first_parent(&self, trunk: &str, sha: &str) -> bool {
        self.run(&["rev-list", "--first-parent", trunk, "--"]).lines().any(|l| l.trim() == sha)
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

/// 幹: m1 → m2。ブランチ: stage3b(m2 から 2)→ stage4(stage3b から 1)、other(m1 から 1)、ff(m2 と同じ先頭)、open(m2 から 2)。
struct Scene {
    repos: Repos,
    m1: String,
    m2: String,
}

fn scene() -> Scene {
    let repos = Repos::new();
    let m1 = repos.sha("HEAD");
    let m2 = repos.commit("README.md", "# seed\nline2\n", "m2 trunk");
    repos.push("main");
    repos.new_branch("loop/req-92-stage3b", "main");
    repos.commit("stage3b.md", "3b-1\n", "3b 1");
    repos.commit("stage3b.md", "3b-1\n3b-2\n", "3b 2");
    repos.push("loop/req-92-stage3b");
    repos.new_branch("loop/req-92-stage4", "loop/req-92-stage3b");
    repos.commit("stage4.md", "4-1\n", "4 1");
    repos.push("loop/req-92-stage4");
    repos.new_branch("docs/other", &m1);
    repos.commit("other.md", "o\n", "other 1");
    repos.push("docs/other");
    repos.new_branch("ff", "main");
    repos.push("ff");
    repos.new_branch("open", "main");
    repos.commit("open.md", "o1\n", "open 1");
    repos.commit("open.md", "o1\no2\n", "open 2");
    repos.push("open");
    repos.checkout("main");
    Scene { repos, m1, m2 }
}

/// 全部の場面で成り立つこと: 先頭が最初・同じ sha は 1 点・点の集合=先頭 ∪ 分かれた所 ∪ タグ・件名と日時は git のまま・
/// 隣の点が first-parent の上にあれば gap_after は git の数え方と同じ。
fn check_points(repos: &Repos, scan: &vellis_lib::branches::BranchScan) {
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
    }
    for m in &scan.releases {
        expected.insert(m.sha.clone());
    }
    assert_eq!(set.iter().map(|s| s.to_string()).collect::<BTreeSet<_>>(), expected, "points = tip ∪ fork points (merged too) ∪ release tags");
    for p in points {
        assert_eq!(p.subject, repos.git.subject(&repos.work, &p.sha), "{}: subject", p.sha);
        assert_eq!(p.committed_at, repos.git.committed_at(&repos.work, &p.sha), "{}: committed_at", p.sha);
    }
    for w in points.windows(2) {
        let (a, b) = (&w[0], &w[1]);
        assert!(a.committed_at >= b.committed_at, "newest first: {} ({}) before {} ({})", a.sha, a.committed_at, b.sha, b.committed_at);
        let both_on_line = repos.on_first_parent(&scan.trunk.sha, &a.sha) && repos.on_first_parent(&scan.trunk.sha, &b.sha);
        if both_on_line {
            assert_eq!(a.gap_after, Some(repos.first_parent_gap(&a.sha, &b.sha)), "{} → {}: gap_after = rev-list --count --first-parent − 1", a.sha, b.sha);
        } else {
            assert_eq!(a.gap_after, None, "{} → {}: a point off the first-parent line cannot be counted (契約11 の 2)", a.sha, b.sha);
        }
    }
    assert_eq!(points.last().unwrap().gap_after, None, "the last point has nothing after it");
}

// ---------------------------------------------------------------------------
// AC-96-17 subject
// ---------------------------------------------------------------------------

#[test]
fn ac96_17_subject_is_the_subject_of_the_tip_commit() {
    let sc = scene();
    let repos = &sc.repos;
    let client = repos.client();
    assert_eq!(client.fetch(), FetchOutcome::Fetched);
    let scan = client.scan(TRUNK, &BTreeSet::new()).unwrap();
    for r in &scan.rows {
        assert_eq!(r.subject, repos.git.subject(&repos.work, &r.tip), "{}: subject = the tip commit's subject (契約12 の 4)", r.name);
        assert_eq!(r.base_subject, repos.git.subject(&repos.work, &r.base), "{}: base_subject stays the fork point's", r.name);
    }
    assert_eq!(row(&scan.rows, "open").subject, "open 2");
    assert_eq!(row(&scan.rows, "loop/req-92-stage4").subject, "4 1");
    assert_eq!(row(&scan.rows, "loop/req-92-stage3b").subject, "3b 2");
    assert_eq!(row(&scan.rows, "docs/other").subject, "other 1");
    assert_eq!(row(&scan.rows, "ff").subject, "m2 trunk", "ff's tip is m2 itself");
    assert_ne!(row(&scan.rows, "open").subject, row(&scan.rows, "open").base_subject);
}

#[test]
fn ac96_17_a_local_only_branch_has_the_subject_of_its_local_tip() {
    let repos = Repos::new();
    repos.new_branch("local-only", "main");
    repos.commit("l.md", "l\n", "local tip subject");
    repos.checkout("main");
    let client = repos.client();
    assert_eq!(client.fetch(), FetchOutcome::Fetched);
    let scan = client.scan(TRUNK, &BTreeSet::new()).unwrap();
    assert_eq!(row(&scan.rows, "local-only").subject, "local tip subject");
}

// ---------------------------------------------------------------------------
// AC-96-17 trunk_points
// ---------------------------------------------------------------------------

#[test]
fn ac96_17_trunk_points_follow_the_first_parent_line_newest_first_with_the_count_between() {
    let sc = scene();
    let repos = &sc.repos;
    // 幹を進める: m3(タグ v0.1.0)→ m4 → m5
    repos.checkout("main");
    let m3 = repos.commit("README.md", "# seed\nline2\nline3\n", "m3 trunk");
    repos.tag("v0.1.0");
    let _m4 = repos.commit("README.md", "# seed\nline2\nline3\nline4\n", "m4 trunk");
    let m5 = repos.commit("README.md", "# seed\nline2\nline3\nline4\nline5\n", "m5 trunk");
    repos.push("main");
    repos.push_tags();
    let client = repos.client();
    assert_eq!(client.fetch(), FetchOutcome::Fetched);
    let scan = client.scan(TRUNK, &BTreeSet::new()).unwrap();
    check_points(repos, &scan);
    assert_eq!(scan.trunk.sha, m5);
    assert_eq!(shas(&scan.trunk_points), [m5.as_str(), m3.as_str(), sc.m2.as_str(), sc.m1.as_str()], "tip → tag → fork (5 branches) → fork (docs/other)");
    assert_eq!(gaps(&scan.trunk_points), [Some(1), Some(0), Some(0), None], "m4 sits between m5 and m3; nothing between the others");
    assert_eq!(scan.trunk_points[1].subject, "m3 trunk");
    assert_eq!(scan.releases.iter().map(|r| r.tag.as_str()).collect::<Vec<_>>(), ["v0.1.0"]);
    assert_eq!(scan.releases[0].sha, m3);
}

#[test]
fn ac96_17_a_fork_point_and_a_tag_on_one_commit_make_one_point_and_the_tip_merges_too() {
    let sc = scene();
    let repos = &sc.repos;
    // 幹の先頭 m2 = 5 本の分かれた所 = タグ v0.1.0。m1 = docs/other の分かれた所 = タグ v0.0.1
    repos.checkout("main");
    repos.tag("v0.1.0");
    repos.run(&["tag", "v0.0.1", &sc.m1]);
    repos.push_tags();
    let client = repos.client();
    assert_eq!(client.fetch(), FetchOutcome::Fetched);
    let scan = client.scan(TRUNK, &BTreeSet::new()).unwrap();
    check_points(repos, &scan);
    assert_eq!(shas(&scan.trunk_points), [sc.m2.as_str(), sc.m1.as_str()], "tip + fork + tag → one point; fork + tag → one point");
    assert_eq!(gaps(&scan.trunk_points), [Some(0), None]);
    assert_eq!(scan.releases.iter().map(|r| (r.tag.as_str(), r.sha.as_str())).collect::<Vec<_>>(), [("v0.1.0", sc.m2.as_str()), ("v0.0.1", sc.m1.as_str())]);
}

#[test]
fn ac96_17_the_fork_point_of_a_merged_branch_is_still_a_point_and_commits_between_are_counted() {
    let repos = Repos::new();
    let m1 = repos.sha("HEAD");
    let _m2 = repos.commit("README.md", "# seed\n2\n", "m2");
    let m3 = repos.commit("README.md", "# seed\n2\n3\n", "m3");
    repos.push("main");
    repos.new_branch("old", &m1);
    repos.commit("old.md", "old\n", "old 1");
    repos.push("old");
    let m4 = repos.squash_into_main("old", "squash old");
    repos.new_branch("cur", &m3);
    repos.commit("cur.md", "cur\n", "cur 1");
    repos.push("cur");
    repos.checkout("main");
    let client = repos.client();
    assert_eq!(client.fetch(), FetchOutcome::Fetched);
    let scan = client.scan(TRUNK, &BTreeSet::new()).unwrap();
    check_points(&repos, &scan);
    assert!(row(&scan.rows, "old").merged, "old was squashed");
    assert_eq!(row(&scan.rows, "old").base, m1);
    assert_eq!(shas(&scan.trunk_points), [m4.as_str(), m3.as_str(), m1.as_str()], "the merged branch's fork point m1 is a point regardless of Show Merged (契約12 の 4); m2 is not");
    assert_eq!(gaps(&scan.trunk_points), [Some(0), Some(1), None], "m2 is the one commit between m3 and m1");
}

#[test]
fn ac96_17_a_fork_point_off_the_first_parent_line_is_placed_by_date_without_counts() {
    let repos = Repos::new();
    let m1 = repos.sha("HEAD");
    repos.new_branch("feature", "main");
    let f1 = repos.commit("feature.md", "f\n", "feature 1");
    repos.push("feature");
    repos.checkout("main");
    let m2 = repos.commit("README.md", "# seed\n2\n", "m2 trunk");
    repos.tag("v0.1.0");
    let merge = repos.merge_no_ff_into_main("feature", "merge feature");
    // f1 は幹の祖先だが first-parent の上には無い
    assert!(repos.on_first_parent(&merge, &m2));
    assert!(!repos.on_first_parent(&merge, &f1), "sanity: f1 is reachable only through the merge's second parent");
    repos.new_branch("offline", &f1);
    repos.commit("offline.md", "x\n", "offline 1");
    repos.push("offline");
    repos.new_branch("other", &m1);
    repos.commit("other.md", "y\n", "other 1");
    repos.push("other");
    repos.push_tags();
    repos.checkout("main");
    let client = repos.client();
    assert_eq!(client.fetch(), FetchOutcome::Fetched);
    let scan = client.scan(TRUNK, &BTreeSet::new()).unwrap();
    check_points(&repos, &scan);
    assert_eq!(scan.trunk.sha, merge);
    assert_eq!(row(&scan.rows, "offline").base, f1);
    assert_eq!(row(&scan.rows, "feature").base, f1, "feature's tip is an ancestor of the trunk, so its fork point is its own tip");
    assert_eq!(
        shas(&scan.trunk_points),
        [merge.as_str(), m2.as_str(), f1.as_str(), m1.as_str()],
        "the off-line fork point f1 is placed by its date between m2 and m1 (契約11 の 2)"
    );
    assert_eq!(gaps(&scan.trunk_points), [Some(0), None, None, None], "no count on either side of the off-line point; the last is None");
}

// ---------------------------------------------------------------------------
// AC-96-17 branches_list の答えの形
// ---------------------------------------------------------------------------

#[test]
fn ac96_17_branches_listing_carries_trunk_points_in_camel_case() {
    let listing = BranchesListing {
        trunk_points: vec![
            TrunkPoint { sha: "a".repeat(40), subject: "tip".into(), committed_at: 1_700_000_300, gap_after: Some(2) },
            TrunkPoint { sha: "b".repeat(40), subject: "fork".into(), committed_at: 1_700_000_100, gap_after: None },
        ],
        ..Default::default()
    };
    let v = serde_json::to_value(&listing).unwrap();
    let points = v.get("trunkPoints").and_then(|p| p.as_array()).expect("trunkPoints is an array");
    assert_eq!(points.len(), 2);
    let keys: BTreeSet<&str> = points[0].as_object().unwrap().keys().map(String::as_str).collect();
    assert_eq!(keys, ["sha", "subject", "committedAt", "gapAfter"].into_iter().collect::<BTreeSet<_>>());
    assert_eq!(points[0]["gapAfter"], serde_json::json!(2));
    assert_eq!(points[0]["committedAt"], serde_json::json!(1_700_000_300));
    assert!(points[1]["gapAfter"].is_null(), "None → null (the Web reads `number | null`)");
    assert!(v.get("trunk_points").is_none(), "snake_case must not leak");
    // 空の答え(git が無い・リポジトリでない)でも trunkPoints は空の配列
    let empty = serde_json::to_value(BranchesListing::default()).unwrap();
    assert_eq!(empty["trunkPoints"], serde_json::json!([]));
}

#[test]
fn ac96_17_branch_row_serializes_subject_in_camel_case() {
    let sc = scene();
    let client = sc.repos.client();
    assert_eq!(client.fetch(), FetchOutcome::Fetched);
    let scan = client.scan(TRUNK, &BTreeSet::new()).unwrap();
    let v = serde_json::to_value(row(&scan.rows, "open")).unwrap();
    assert_eq!(v["subject"], serde_json::json!("open 2"));
    assert_eq!(v["baseSubject"], serde_json::json!("m2 trunk"));
    let point = serde_json::to_value(&scan.trunk_points[0]).unwrap();
    assert_eq!(point["sha"], serde_json::json!(sc.m2));
    assert!(point.get("gapAfter").is_some());
    assert!(point.get("gap_after").is_none());
}

// ---------------------------------------------------------------------------
// 契約13 の 3(AC-96-18 の Rust 側): 利用者のテーマに 8 名が無ければ既定
// ---------------------------------------------------------------------------

const GRAPH_TOKENS: [&str; 8] = [
    "color-graph-1",
    "color-graph-2",
    "color-graph-3",
    "color-graph-4",
    "color-graph-5",
    "color-graph-6",
    "color-graph-7",
    "color-graph-8",
];

#[test]
fn ac96_18_graph_tokens_are_colour_tokens_and_fall_back_to_default_when_a_theme_lacks_them() {
    for name in GRAPH_TOKENS {
        let ty = TOKENS.iter().find(|(n, _)| *n == name).map(|(_, t)| *t);
        assert_eq!(ty, Some(TokenType::Color), "{name} is in TOKENS as a colour (契約13 の 1)");
    }
    let default = resolve_theme(None, |_| None);
    assert!(default.warnings.is_empty(), "{:?}", default.warnings);
    for name in GRAPH_TOKENS {
        assert!(default.light.contains_key(name), "{name} in Default light");
        assert!(default.dark.contains_key(name), "{name} in Default dark");
        assert_ne!(default.light[name], default.dark[name], "{name}: light and dark are tuned to their own --color-bg-base");
    }
    // 8 名を持たない利用者のテーマ(Export Default Theme の古い写しなど)→ 8 名は既定の値・警告なし(契約13 の 3)
    let body = r##"{"version": 1, "light": {"color-accent": "#123456"}, "dark": {"color-accent": "#abcdef"}}"##.to_string();
    let forest = resolve_theme(Some(r#"{"appearance.theme": "forest"}"#), move |name| if name == "forest" { Some(body.clone()) } else { None });
    assert_eq!(forest.name, "forest");
    assert!(forest.warnings.is_empty(), "missing names are silent: {:?}", forest.warnings);
    assert_eq!(forest.light["color-accent"], "#123456");
    for name in GRAPH_TOKENS {
        assert_eq!(forest.light[name], default.light[name], "{name}: light falls back to Default");
        assert_eq!(forest.dark[name], default.dark[name], "{name}: dark falls back to Default");
    }
    // 持っていれば使う
    let body = r##"{"version": 1, "light": {"color-graph-3": "#112233"}}"##.to_string();
    let custom = resolve_theme(Some(r#"{"appearance.theme": "forest"}"#), move |name| if name == "forest" { Some(body.clone()) } else { None });
    assert!(custom.warnings.is_empty(), "{:?}", custom.warnings);
    assert_eq!(custom.light["color-graph-3"], "#112233");
    assert_eq!(custom.dark["color-graph-3"], default.dark["color-graph-3"]);
}
