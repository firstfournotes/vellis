//! The branch tree of a root's git repository (requirements.md #96).
//!
//! What git and gh say, read and shaped here; the commands that hand it to the
//! page are in `commands/branches.rs`, the install (download, verify, replace,
//! relaunch) in [`install`].
//!
//! Safety (契約8 の 2): git and gh run only from absolute paths found the way
//! tmux is (契約9 の 1), with arguments built here. The opened repository's own
//! scripts never run:
//! - reading commands are ones that run no hook, with `core.hooksPath=/dev/null`
//!   and `core.fsmonitor=false` on top;
//! - `merge-tree` (and the `read-tree` / `write-tree` stand-in of old git) runs
//!   in a **shadow repository** under the scratch folder that reads the user's
//!   objects through `objects/info/alternates`, with SHAs only, so the
//!   repository's `merge.<name>.driver` and `info/attributes` do not exist there
//!   and nothing is written into the user's repository;
//! - `fetch` turns hooks, every transport but https / ssh, gc and submodules
//!   off, and does not run at all when the repository's local config names a
//!   command of its own ([`fetch_blockers`]).

pub mod install;

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::time::Duration;

// ---------------------------------------------------------------------------
// Messages (契約2 の 1・契約4 の 2〜4・契約7・契約8 の 2 (iii)). The same spelling
// is in `src/lib/branches/model.ts`.
// ---------------------------------------------------------------------------

pub const BRANCHES_NO_MAIN_MESSAGE: &str = "No main branch was found.";
pub const BRANCHES_FETCH_FAILED_MESSAGE: &str = "Could not fetch from origin. Showing local information.";
pub const BRANCHES_FETCH_SKIPPED_MESSAGE: &str = "Fetch was skipped because this repository sets its own commands.";
pub const BRANCHES_GIT_NOT_INSTALLED_MESSAGE: &str = "git is not installed.";
pub const BRANCHES_NOT_A_REPOSITORY_MESSAGE: &str = "This folder is not a git repository.";
pub const BRANCHES_REMOTE_ROOT_MESSAGE: &str = "Branches are not available for remote folders.";
pub const GH_NOT_INSTALLED_MESSAGE: &str = "gh is not installed. Pull requests and builds are not shown.";
pub const GH_NOT_LOGGED_IN_MESSAGE: &str = "gh is not logged in. Pull requests and builds are not shown.";
pub const GH_NOT_GITHUB_MESSAGE: &str = "The remote is not on GitHub. Pull requests and builds are not shown.";
/// gh is there and logged in, but its answer could not be read (offline, rate limit…).
pub const GH_FAILED_MESSAGE: &str = "Could not read pull requests and builds from GitHub.";
/// How many public release tags on the trunk are marked (契約3 の 5).
pub const RELEASE_MARKS_MAX: usize = 5;
pub const GIT_FALLBACK_PATHS: [&str; 2] = ["/opt/homebrew/bin/git", "/usr/local/bin/git"];
/// Used only when `xcode-select -p` succeeds: without the Command Line Tools
/// it is a shim that opens an install dialog (契約9 の 1).
pub const SYSTEM_GIT_PATH: &str = "/usr/bin/git";
pub const GH_FALLBACK_PATHS: [&str; 2] = ["/opt/homebrew/bin/gh", "/usr/local/bin/gh"];
pub const VELLIS_DEV_REPO: &str = "firstfournotes/product-vellis";
pub const VELLIS_PUBLIC_REPO: &str = "firstfournotes/vellis";
pub const VELLIS_BUNDLE_ID: &str = "com.tetsuo.vellis";
/// `git merge-tree --write-tree` came with git 2.38.
pub const MIN_MERGE_TREE_GIT: (u32, u32, u32) = (2, 38, 0);
/// How long a fetch may take before it is given up (offline ssh, a hung server).
pub const FETCH_TIMEOUT: Duration = Duration::from_secs(60);
/// At most this many trunk commits are tried as the squash of one branch.
pub const SQUASH_CANDIDATES_MAX: usize = 100;
/// At most this many merges of the trunk are listed for one branch (契約14 の 3).
pub const TRUNK_MERGES_MAX: usize = 20;

// ---------------------------------------------------------------------------
// Finding git and gh (契約9 の 1)
// ---------------------------------------------------------------------------

/// The login shell's answer, then `fallbacks` in order, then `system` — but
/// `system` (from the shell too) only with the Command Line Tools.
pub fn pick_tool_path(
    from_shell: Option<&Path>,
    fallbacks: &[&str],
    system: Option<&str>,
    clt_installed: bool,
    is_executable: &dyn Fn(&Path) -> bool,
) -> Option<PathBuf> {
    let is_system = |p: &Path| system.is_some_and(|s| p == Path::new(s));
    if let Some(path) = from_shell {
        if (!is_system(path) || clt_installed) && is_executable(path) {
            return Some(path.to_path_buf());
        }
    }
    for candidate in fallbacks {
        let path = Path::new(candidate);
        if is_executable(path) {
            return Some(path.to_path_buf());
        }
    }
    match system {
        Some(s) if clt_installed && is_executable(Path::new(s)) => Some(PathBuf::from(s)),
        _ => None,
    }
}

fn is_executable_file(path: &Path) -> bool {
    path.is_absolute() && path.metadata().is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
}

/// `<login_shell> -l -c 'command -v <tool>'` → the absolute path it prints.
fn tool_from_login_shell(login_shell: &str, tool: &str) -> Option<PathBuf> {
    let out = Command::new(login_shell)
        .args(["-l", "-c", &format!("command -v {tool}")])
        .env_clear()
        .envs(crate::tmux::tmux_clean_env())
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()
        .filter(|out| out.status.success())?;
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .rev()
        .map(str::trim)
        .find(|line| line.starts_with('/'))
        .map(PathBuf::from)
}

pub fn resolve_git_path(login_shell: &str) -> Option<PathBuf> {
    let from_shell = tool_from_login_shell(login_shell, "git");
    pick_tool_path(from_shell.as_deref(), &GIT_FALLBACK_PATHS, Some(SYSTEM_GIT_PATH), xcode_select_ok(), &is_executable_file)
}

pub fn resolve_gh_path(login_shell: &str) -> Option<PathBuf> {
    let from_shell = tool_from_login_shell(login_shell, "gh");
    pick_tool_path(from_shell.as_deref(), &GH_FALLBACK_PATHS, None, false, &is_executable_file)
}

/// `/usr/bin/xcode-select -p` succeeds = the Command Line Tools (or Xcode) are there.
pub fn xcode_select_ok() -> bool {
    Command::new("/usr/bin/xcode-select")
        .arg("-p")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|s| s.success())
}

/// `git version 2.56.1` / `git version 2.39.5 (Apple Git-154)` → (2, 56, 1).
pub fn parse_git_version(out: &str) -> Option<(u32, u32, u32)> {
    let rest = out.trim().strip_prefix("git version ")?;
    let word = rest.split_whitespace().next()?;
    let mut parts = word.split('.').map(|p| {
        let digits: String = p.chars().take_while(|c| c.is_ascii_digit()).collect();
        digits.parse::<u32>().ok()
    });
    let major = parts.next()??;
    let minor = parts.next()??;
    let patch = parts.next().flatten().unwrap_or(0);
    Some((major, minor, patch))
}

pub fn merge_tree_supported(version: (u32, u32, u32)) -> bool {
    version >= MIN_MERGE_TREE_GIT
}

// ---------------------------------------------------------------------------
// The trunk (契約2 の 1)
// ---------------------------------------------------------------------------

/// `origin/HEAD`'s target (when listed) → `origin/main` → `origin/master` →
/// the local `main` → the local `master` (判断 2). Full refs in and out.
pub fn choose_trunk(origin_head: Option<&str>, refs: &[&str]) -> Option<String> {
    let listed = |name: &str| refs.contains(&name);
    if let Some(head) = origin_head {
        if listed(head) {
            return Some(head.to_string());
        }
    }
    ["refs/remotes/origin/main", "refs/remotes/origin/master", "refs/heads/main", "refs/heads/master"]
        .into_iter()
        .find(|name| listed(name))
        .map(String::from)
}

pub fn short_ref(full: &str) -> &str {
    for prefix in ["refs/remotes/origin/", "refs/heads/", "refs/tags/", "refs/remotes/"] {
        if let Some(rest) = full.strip_prefix(prefix) {
            return rest;
        }
    }
    full
}

// ---------------------------------------------------------------------------
// Refs (契約2 の 2)
// ---------------------------------------------------------------------------

pub const FOR_EACH_REF_FORMAT: &str = "%(refname)%00%(objectname)%00%(committerdate:unix)%00%(subject)";
/// Tags: the commit an annotated tag points at, and that commit's date.
const FOR_EACH_TAG_FORMAT: &str = "%(refname)%00%(if)%(*objectname)%(then)%(*objectname)%(else)%(objectname)%(end)%00%(if)%(*committerdate:unix)%(then)%(*committerdate:unix)%(else)%(committerdate:unix)%(end)%00%(subject)";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RefInfo {
    pub name: String,
    pub sha: String,
    pub committed_at: i64,
    pub subject: String,
}

/// One ref per line, the fields separated by NUL; the subject is the rest of
/// the line. Lines of another shape are dropped.
pub fn parse_for_each_ref(out: &str) -> Vec<RefInfo> {
    out.lines()
        .filter_map(|line| {
            let mut parts = line.splitn(4, '\0');
            let name = parts.next()?;
            let sha = parts.next()?;
            let date = parts.next()?;
            let subject = parts.next()?;
            if !name.starts_with("refs/") || sha.is_empty() {
                return None;
            }
            let committed_at = date.trim().parse::<i64>().ok()?;
            Some(RefInfo { name: name.to_string(), sha: sha.to_string(), committed_at, subject: subject.to_string() })
        })
        .collect()
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BranchHeads {
    pub name: String,
    pub remote: Option<RefInfo>,
    pub local: Option<RefInfo>,
}

/// `refs/heads/*` and `refs/remotes/origin/*` (not `HEAD`) by name. The
/// trunk's name is left out on both sides. Sorted by name.
pub fn group_branches(refs: &[RefInfo], trunk: &str) -> Vec<BranchHeads> {
    let trunk_name = short_ref(trunk);
    let mut by_name: BTreeMap<String, BranchHeads> = BTreeMap::new();
    for r in refs {
        let (name, remote) = if let Some(name) = r.name.strip_prefix("refs/heads/") {
            (name, false)
        } else if let Some(name) = r.name.strip_prefix("refs/remotes/origin/") {
            if name == "HEAD" {
                continue;
            }
            (name, true)
        } else {
            continue;
        };
        if name.is_empty() || name == trunk_name {
            continue;
        }
        let entry = by_name
            .entry(name.to_string())
            .or_insert_with(|| BranchHeads { name: name.to_string(), remote: None, local: None });
        if remote {
            entry.remote = Some(r.clone());
        } else {
            entry.local = Some(r.clone());
        }
    }
    by_name.into_values().collect()
}

// ---------------------------------------------------------------------------
// Stacking (契約2 の 5)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StackInput {
    pub name: String,
    pub tip: String,
    pub merged: bool,
}

/// The parent of each branch: A is B's parent when A's tip is an ancestor of
/// B's, the tips differ and A is not in the trunk. Of several, the nearest
/// (the one no other candidate sits on top of); a tie goes to the smaller name.
pub fn stack_parents(branches: &[StackInput], is_ancestor: &dyn Fn(&str, &str) -> bool) -> Vec<Option<String>> {
    branches
        .iter()
        .map(|b| {
            let candidates: Vec<&StackInput> = branches
                .iter()
                .filter(|a| !a.merged && a.name != b.name && a.tip != b.tip && is_ancestor(&a.tip, &b.tip))
                .collect();
            candidates
                .iter()
                .filter(|a| !candidates.iter().any(|c| c.tip != a.tip && is_ancestor(&a.tip, &c.tip)))
                .map(|a| a.name.clone())
                .min()
        })
        .collect()
}

// ---------------------------------------------------------------------------
// Order (契約2 の 6)
// ---------------------------------------------------------------------------

/// The newest fork point first, then the newest last commit, then the name.
pub fn sort_rows(rows: &mut [BranchRow]) {
    rows.sort_by(|a, b| {
        b.base_committed_at
            .cmp(&a.base_committed_at)
            .then(b.committed_at.cmp(&a.committed_at))
            .then(a.name.cmp(&b.name))
    });
}

// ---------------------------------------------------------------------------
// Builds, releases, the installed build (契約3 の 3〜5)
// ---------------------------------------------------------------------------

/// The dev name of a branch: its last segment (要件87).
pub fn dev_name_of_branch(branch: &str) -> &str {
    branch.rsplit('/').next().unwrap_or(branch)
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GhRelease {
    pub tag_name: String,
    pub name: String,
    pub is_prerelease: bool,
    pub is_draft: bool,
    pub created_at: String,
}

pub fn parse_gh_release_list(json: &str) -> Result<Vec<GhRelease>, String> {
    serde_json::from_str::<Vec<GhRelease>>(json.trim()).map_err(|e| format!("could not read the release list: {e}"))
}

/// Published prereleases tagged `dev/<name>/<n>` (the form of `channel.rs`).
fn is_dev_build(release: &GhRelease) -> bool {
    release.is_prerelease && !release.is_draft && crate::channel::parse_preview_tag(&release.tag_name).is_some()
}

/// Every dev build of the list, any dev name.
pub fn all_dev_builds(releases: &[GhRelease]) -> Vec<GhRelease> {
    releases.iter().filter(|r| is_dev_build(r)).cloned().collect()
}

/// The dev builds of `dev_name`, the newest `n` first (compared as numbers).
pub fn dev_builds_for<'a>(dev_name: &str, releases: &'a [GhRelease]) -> Vec<&'a GhRelease> {
    if dev_name.is_empty() {
        return Vec::new();
    }
    let mut builds: Vec<(u32, &GhRelease)> = releases
        .iter()
        .filter(|r| r.is_prerelease && !r.is_draft)
        .filter_map(|r| match crate::channel::parse_preview_tag(&r.tag_name) {
            Some((name, n)) if name == dev_name => Some((n, r)),
            _ => None,
        })
        .collect();
    builds.sort_by(|a, b| b.0.cmp(&a.0));
    builds.into_iter().map(|(_, r)| r).collect()
}

/// `v<x>.<y>.<z>`, digits only.
pub fn is_release_tag(tag: &str) -> bool {
    parse_release_tag(tag).is_some()
}

pub fn parse_release_tag(tag: &str) -> Option<(u64, u64, u64)> {
    let rest = tag.strip_prefix('v')?;
    let parts: Vec<&str> = rest.split('.').collect();
    if parts.len() != 3 {
        return None;
    }
    let num = |p: &str| -> Option<u64> {
        if p.is_empty() || !p.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        p.parse::<u64>().ok()
    };
    Some((num(parts[0])?, num(parts[1])?, num(parts[2])?))
}

/// The public releases: `v<x>.<y>.<z>`, not a prerelease nor a draft, the
/// newest version first.
pub fn public_releases<'a>(releases: &'a [GhRelease]) -> Vec<&'a GhRelease> {
    let mut out: Vec<((u64, u64, u64), &GhRelease)> = releases
        .iter()
        .filter(|r| !r.is_prerelease && !r.is_draft)
        .filter_map(|r| parse_release_tag(&r.tag_name).map(|v| (v, r)))
        .collect();
    out.sort_by(|a, b| b.0.cmp(&a.0));
    out.into_iter().map(|(_, r)| r).collect()
}

pub fn parse_timestamp(rfc3339: &str) -> Option<i64> {
    chrono::DateTime::parse_from_rfc3339(rfc3339.trim()).ok().map(|t| t.timestamp())
}

/// Commits were added to the branch after the build came out.
pub fn build_is_stale(release_created_at: i64, tip_committed_at: i64) -> bool {
    tip_committed_at > release_created_at
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledBuild {
    #[serde(default)]
    pub build_name: String,
    pub version: String,
    #[serde(default)]
    pub channel: String,
}

/// The line `vellis --print-build-info` prints.
pub fn parse_build_info(json: &str) -> Option<InstalledBuild> {
    json.lines()
        .map(str::trim)
        .filter(|l| l.starts_with('{'))
        .find_map(|l| serde_json::from_str::<InstalledBuild>(l).ok())
}

/// The name a build is known by: a preview's build name, or `v<version>`.
pub fn installed_identity(build: &InstalledBuild) -> String {
    if build.build_name.is_empty() {
        format!("v{}", build.version)
    } else {
        build.build_name.clone()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum InstallTarget {
    Dev { tag: String },
    Release { tag: String },
}

/// 契約8 の 1: only a tag of the right form that is in the list. `Ok` = the
/// identity of what will be installed (a dev build's name, or the tag).
pub fn validate_install_target(target: &InstallTarget, dev_releases: &[GhRelease], public: &[GhRelease]) -> Result<String, String> {
    match target {
        InstallTarget::Dev { tag } => {
            if crate::channel::parse_preview_tag(tag).is_none() {
                return Err(format!("{tag:?} is not a build tag"));
            }
            dev_releases
                .iter()
                .find(|r| r.tag_name == *tag && is_dev_build(r))
                .map(|r| r.name.clone())
                .ok_or_else(|| format!("{tag} is not in the list of builds"))
        }
        InstallTarget::Release { tag } => {
            if !is_release_tag(tag) {
                return Err(format!("{tag:?} is not a release tag"));
            }
            public
                .iter()
                .find(|r| r.tag_name == *tag && !r.is_prerelease && !r.is_draft)
                .map(|r| r.tag_name.clone())
                .ok_or_else(|| format!("{tag} is not in the list of releases"))
        }
    }
}

pub fn is_installed(installed: &InstalledBuild, identity: &str) -> bool {
    installed_identity(installed) == identity
}

/// Public releases are offered for the Vellis repositories only (判断 9).
pub fn public_release_repo(github_repo: &str) -> Option<&'static str> {
    match github_repo {
        VELLIS_DEV_REPO | VELLIS_PUBLIC_REPO => Some(VELLIS_PUBLIC_REPO),
        _ => None,
    }
}

/// `https://github.com/<owner>/<repo>` → `owner/repo`.
pub fn github_repo_of(remote_web_url: &str) -> Option<String> {
    let rest = remote_web_url.trim().strip_prefix("https://github.com/")?;
    let rest = rest.trim_end_matches('/');
    let parts: Vec<&str> = rest.split('/').collect();
    match parts.as_slice() {
        [owner, repo] if !owner.is_empty() && !repo.is_empty() => Some(format!("{owner}/{repo}")),
        _ => None,
    }
}

// ---------------------------------------------------------------------------
// Pull requests (契約3 の 2・契約2 の 3 (ii))
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GhPullRequest {
    pub number: u64,
    pub head_ref_name: String,
    pub head_ref_oid: String,
    pub state: String,
    pub url: String,
}

pub fn parse_gh_pr_list(json: &str) -> Result<Vec<GhPullRequest>, String> {
    serde_json::from_str::<Vec<GhPullRequest>>(json.trim()).map_err(|e| format!("could not read the pull request list: {e}"))
}

/// The open pull request of `branch` (the smallest number of several).
pub fn open_pr_for<'a>(branch: &str, prs: &'a [GhPullRequest]) -> Option<&'a GhPullRequest> {
    prs.iter().filter(|p| p.state == "OPEN" && p.head_ref_name == branch).min_by_key(|p| p.number)
}

/// The head commits of the merged pull requests.
pub fn merged_pr_heads(prs: &[GhPullRequest]) -> BTreeSet<String> {
    prs.iter()
        .filter(|p| p.state == "MERGED" && !p.head_ref_oid.is_empty())
        .map(|p| p.head_ref_oid.clone())
        .collect()
}

// ---------------------------------------------------------------------------
// gh (契約8 の 1: the arguments are built here)
// ---------------------------------------------------------------------------

fn strings(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| s.to_string()).collect()
}

pub fn gh_auth_status_args() -> Vec<String> {
    strings(&["auth", "status"])
}

pub fn gh_release_list_args(repo: &str) -> Vec<String> {
    strings(&["release", "list", "--repo", repo, "--limit", "500", "--json", "tagName,name,isPrerelease,isDraft,createdAt"])
}

pub fn gh_pr_list_args(repo: &str) -> Vec<String> {
    strings(&["pr", "list", "--repo", repo, "--state", "all", "--limit", "200", "--json", "number,headRefName,headRefOid,state,url"])
}

pub fn gh_release_download_args(repo: &str, tag: &str, dir: &Path) -> Vec<String> {
    let mut args = strings(&["release", "download", tag, "--repo", repo, "--pattern", "*.dmg", "--dir"]);
    args.push(dir.display().to_string());
    args
}

fn stderr_or_status(out: &Output) -> String {
    let text = String::from_utf8_lossy(&out.stderr).trim().to_string();
    if text.is_empty() {
        format!("exited with {}", out.status)
    } else {
        text.lines().last().unwrap_or_default().to_string()
    }
}

#[derive(Debug, Clone)]
pub struct GhClient {
    path: PathBuf,
}

impl GhClient {
    pub fn new(path: PathBuf) -> Self {
        Self { path }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    fn output(&self, args: &[String]) -> Result<Output, String> {
        Command::new(&self.path)
            .args(args)
            .env("GH_PROMPT_DISABLED", "1")
            .env("GH_NO_UPDATE_NOTIFIER", "1")
            .env("NO_COLOR", "1")
            .env("GIT_TERMINAL_PROMPT", "0")
            .stdin(Stdio::null())
            .output()
            .map_err(|e| format!("gh could not run: {e}"))
    }

    fn run(&self, args: &[String]) -> Result<String, String> {
        let out = self.output(args)?;
        if !out.status.success() {
            return Err(stderr_or_status(&out));
        }
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    }

    /// `gh auth status` exits 0.
    pub fn auth_ok(&self) -> bool {
        self.output(&gh_auth_status_args()).is_ok_and(|out| out.status.success())
    }

    pub fn release_list(&self, repo: &str) -> Result<Vec<GhRelease>, String> {
        parse_gh_release_list(&self.run(&gh_release_list_args(repo))?)
    }

    pub fn pr_list(&self, repo: &str) -> Result<Vec<GhPullRequest>, String> {
        parse_gh_pr_list(&self.run(&gh_pr_list_args(repo))?)
    }

    /// Downloads the release's DMG into `dir`. `Ok` only with exactly one DMG there.
    pub fn release_download(&self, repo: &str, tag: &str, dir: &Path) -> Result<PathBuf, String> {
        std::fs::create_dir_all(dir).map_err(|e| format!("could not make {}: {e}", dir.display()))?;
        self.run(&gh_release_download_args(repo, tag, dir))?;
        let dmgs: Vec<PathBuf> = std::fs::read_dir(dir)
            .map_err(|e| format!("could not read {}: {e}", dir.display()))?
            .filter_map(|e| e.ok().map(|e| e.path()))
            .filter(|p| p.is_file() && p.extension().is_some_and(|x| x.eq_ignore_ascii_case("dmg")))
            .collect();
        match dmgs.as_slice() {
            [one] => Ok(one.clone()),
            [] => Err(format!("{tag} has no DMG")),
            _ => Err(format!("{tag} has more than one DMG")),
        }
    }
}

// ---------------------------------------------------------------------------
// git's arguments and guards (契約8 の 2)
// ---------------------------------------------------------------------------

/// The fetch's arguments. `allow_local` (tests only) opens the file transport.
pub fn fetch_args(allow_local: bool) -> Vec<String> {
    let mut args = strings(&[
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "protocol.allow=never",
        "-c",
        "protocol.https.allow=always",
        "-c",
        "protocol.ssh.allow=always",
        "-c",
        "gc.auto=0",
        "-c",
        "maintenance.auto=false",
        "-c",
        "fetch.recurseSubmodules=false",
    ]);
    if allow_local {
        args.extend(strings(&["-c", "protocol.file.allow=always"]));
    }
    args.extend(strings(&["fetch", "--prune", "origin"]));
    args
}

/// `git config --list -z`: `key\nvalue\0` per entry (a bare key has no value).
pub fn parse_config_list(out_z: &str) -> Vec<(String, String)> {
    out_z
        .split('\0')
        .filter(|entry| !entry.is_empty())
        .map(|entry| match entry.split_once('\n') {
            Some((k, v)) => (k.to_string(), v.to_string()),
            None => (entry.to_string(), String::new()),
        })
        .collect()
}

/// 契約8 の 2 (iii): keys of the local config that name a command the fetch
/// would run (`core.sshCommand`, `credential.*`, `url.*.insteadOf`,
/// `protocol.*`, `remote.*.uploadpack`, and `core.askPass`). Empty = the
/// fetch may run.
pub fn fetch_blockers(local_config: &[(String, String)]) -> Vec<String> {
    local_config
        .iter()
        .filter(|(key, _)| {
            let k = key.to_ascii_lowercase();
            k == "core.sshcommand"
                || k == "core.askpass"
                || k.starts_with("credential.")
                || (k.starts_with("url.") && k.ends_with(".insteadof"))
                || k.starts_with("protocol.")
                || (k.starts_with("remote.") && k.ends_with(".uploadpack"))
        })
        .map(|(key, _)| key.clone())
        .collect()
}

// ---------------------------------------------------------------------------
// git itself
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FetchOutcome {
    Fetched,
    Skipped,
    Failed(String),
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrunkInfo {
    /// The short name (`main`).
    pub name: String,
    pub full_ref: String,
    pub sha: String,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrInfo {
    pub number: u64,
    pub url: String,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildMark {
    pub tag: String,
    pub name: String,
    pub created_at: i64,
    pub stale: bool,
    pub installed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReleaseMark {
    pub tag: String,
    pub sha: String,
    pub installed: bool,
    pub installable: bool,
    pub web_url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchRow {
    pub name: String,
    /// origin's head when the branch is there (判断 16), else the local one.
    pub tip: String,
    pub ahead: u32,
    pub behind: u32,
    /// The fork point (`merge-base`); empty when the histories are unrelated.
    pub base: String,
    pub base_subject: String,
    /// The tip commit's subject (契約12 の 4).
    pub subject: String,
    pub base_committed_at: i64,
    pub committed_at: i64,
    pub merged: bool,
    pub parent: Option<String>,
    pub local_only: bool,
    pub remote_only: bool,
    pub local_ahead: u32,
    pub local_behind: u32,
    // Filled from gh by the command (None / empty / false with git alone).
    pub pr: Option<PrInfo>,
    pub build: Option<BuildMark>,
    pub older_builds: Vec<BuildMark>,
    pub installed: bool,
    pub web_url: Option<String>,
    /// Where the branch first left the trunk (契約14 の 2): the first parent of
    /// the oldest commit on its first-parent line off the trunk. `base` when
    /// there is no such commit or the histories are unrelated.
    pub origin: String,
    /// The trunk commits merged into the branch (契約14 の 1・3): second
    /// parents in the trunk of the merges on its first-parent line, newest
    /// first, once each, at most [`TRUNK_MERGES_MAX`].
    pub trunk_merges: Vec<String>,
}

/// 契約14 の 1・2: (`origin`, `trunk_merges`) of a branch from its own
/// commits (`rev-list --parents <tip> ^<trunk>`: each commit the trunk does
/// not have, with its parents). Walks the first parents from `tip` while the
/// commit is the branch's own. A merge's second parent that is not one of
/// the branch's own commits is in the trunk (it is reachable from `tip`), so
/// it is a merge of the trunk; third and later parents are not looked at.
pub fn origin_and_trunk_merges(tip: &str, base: &str, own: &HashMap<String, Vec<String>>) -> (String, Vec<String>) {
    let mut merges: Vec<String> = Vec::new();
    let mut origin: Option<&str> = None;
    let mut cur = tip;
    // The first-parent line cannot be longer than the branch's own commits.
    for _ in 0..own.len() {
        let Some(parents) = own.get(cur) else { break };
        if let Some(second) = parents.get(1) {
            if merges.len() < TRUNK_MERGES_MAX && !own.contains_key(second) && !merges.iter().any(|m| m == second) {
                merges.push(second.clone());
            }
        }
        match parents.first() {
            Some(first) => {
                origin = Some(first);
                cur = first;
            }
            None => {
                // A root commit: the line never left the trunk.
                origin = None;
                break;
            }
        }
    }
    let origin = match origin {
        Some(o) if !base.is_empty() && !own.contains_key(o) => o.to_string(),
        _ => base.to_string(),
    };
    (origin, merges)
}

/// A point on the trunk's line (契約12 の 4): the trunk's tip, a fork point
/// or a public release tag. `gap_after` = the first-parent commits between
/// this point and the next one; `None` for the last point, and on both sides
/// of a point off the trunk's first-parent line (契約11 の 2).
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrunkPoint {
    pub sha: String,
    pub subject: String,
    pub committed_at: i64,
    pub gap_after: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BranchScan {
    pub trunk: TrunkInfo,
    pub rows: Vec<BranchRow>,
    pub releases: Vec<ReleaseMark>,
    /// Newest first (契約12 の 4).
    pub trunk_points: Vec<TrunkPoint>,
}

/// Environment variables that would point git somewhere else.
const GIT_LOCATION_ENV: [&str; 7] = [
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_COMMON_DIR",
    "GIT_INDEX_FILE",
    "GIT_OBJECT_DIRECTORY",
    "GIT_ALTERNATE_OBJECT_DIRECTORIES",
    "GIT_CONFIG_PARAMETERS",
];

#[derive(Debug, Clone)]
pub struct GitClient {
    git: PathBuf,
    work_tree: PathBuf,
    scratch: PathBuf,
    allow_local: bool,
}

impl GitClient {
    /// `scratch` holds the shadow repository (`shadow.git`); nothing is
    /// written into the user's repository.
    pub fn new(git: PathBuf, work_tree: PathBuf, scratch: PathBuf) -> Self {
        Self { git, work_tree, scratch, allow_local: false }
    }

    /// Tests only: lets the fetch use a local path as origin.
    pub fn allow_local_transport(mut self, yes: bool) -> Self {
        self.allow_local = yes;
        self
    }

    fn base_command(&self) -> Command {
        let mut cmd = Command::new(&self.git);
        for name in GIT_LOCATION_ENV {
            cmd.env_remove(name);
        }
        cmd.env("GIT_OPTIONAL_LOCKS", "0")
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("LC_ALL", "C")
            .stdin(Stdio::null());
        cmd
    }

    /// A reading command in the user's repository.
    fn read_command(&self, args: &[&str]) -> Command {
        let mut cmd = self.base_command();
        cmd.arg("-C")
            .arg(&self.work_tree)
            .args(["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "core.quotePath=true"])
            .args(args);
        cmd
    }

    fn output(&self, args: &[&str]) -> Result<Output, String> {
        self.read_command(args).output().map_err(|e| format!("git could not run: {e}"))
    }

    fn run(&self, args: &[&str]) -> Result<String, String> {
        let out = self.output(args)?;
        if !out.status.success() {
            return Err(stderr_or_status(&out));
        }
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    }

    fn shadow_dir(&self) -> PathBuf {
        self.scratch.join("shadow.git")
    }

    /// A command in the shadow repository.
    fn shadow_command(&self, args: &[&str]) -> Command {
        let mut cmd = self.base_command();
        cmd.arg("--git-dir")
            .arg(self.shadow_dir())
            .args(["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "gc.auto=0", "-c", "maintenance.auto=false"])
            .args(args)
            .current_dir(&self.scratch);
        cmd
    }

    pub fn is_repository(&self) -> bool {
        self.run(&["rev-parse", "--is-inside-work-tree"]).is_ok_and(|out| out.trim() == "true")
    }

    pub fn version(&self) -> Result<(u32, u32, u32), String> {
        let out = self.run(&["version"])?;
        parse_git_version(&out).ok_or_else(|| format!("unknown git version: {}", out.trim()))
    }

    /// (`origin/HEAD`'s target, heads + origin's and other remotes' branches + tags).
    pub fn refs(&self) -> Result<(Option<String>, Vec<RefInfo>), String> {
        let origin_head = self
            .output(&["symbolic-ref", "-q", "refs/remotes/origin/HEAD"])
            .ok()
            .filter(|out| out.status.success())
            .map(|out| String::from_utf8_lossy(&out.stdout).trim().to_string())
            .filter(|s| s.starts_with("refs/"));
        let format = format!("--format={FOR_EACH_REF_FORMAT}");
        let mut refs = parse_for_each_ref(&self.run(&["for-each-ref", &format, "refs/heads", "refs/remotes"])?);
        let tag_format = format!("--format={FOR_EACH_TAG_FORMAT}");
        refs.extend(parse_for_each_ref(&self.run(&["for-each-ref", &tag_format, "refs/tags"])?));
        Ok((origin_head, refs))
    }

    pub fn trunk(&self) -> Result<Option<String>, String> {
        let (origin_head, refs) = self.refs()?;
        let names: Vec<&str> = refs.iter().map(|r| r.name.as_str()).collect();
        Ok(choose_trunk(origin_head.as_deref(), &names))
    }

    pub fn local_config(&self) -> Result<Vec<(String, String)>, String> {
        Ok(parse_config_list(&self.run(&["config", "--local", "--includes", "--list", "-z"])?))
    }

    /// `git fetch --prune origin` with the guards of 契約8 の 2 (ii)(iii).
    pub fn fetch(&self) -> FetchOutcome {
        let config = match self.local_config() {
            Ok(config) => config,
            Err(e) => return FetchOutcome::Failed(e),
        };
        if !fetch_blockers(&config).is_empty() {
            return FetchOutcome::Skipped;
        }
        let mut cmd = self.base_command();
        cmd.arg("-C").arg(&self.work_tree).args(fetch_args(self.allow_local));
        match run_with_timeout(cmd, FETCH_TIMEOUT) {
            Ok(out) if out.status.success() => FetchOutcome::Fetched,
            Ok(out) => FetchOutcome::Failed(stderr_or_status(&out)),
            Err(e) => FetchOutcome::Failed(e),
        }
    }

    /// `rev-list --left-right --count base...tip` → (commits only `tip` has, commits only `base` has).
    pub fn ahead_behind(&self, base: &str, tip: &str) -> Result<(u32, u32), String> {
        let out = self.run(&["rev-list", "--left-right", "--count", &format!("{base}...{tip}")])?;
        let mut it = out.split_whitespace().map(|n| n.parse::<u32>());
        match (it.next(), it.next()) {
            (Some(Ok(behind)), Some(Ok(ahead))) => Ok((ahead, behind)),
            _ => Err(format!("unexpected rev-list output: {}", out.trim())),
        }
    }

    pub fn merge_base(&self, a: &str, b: &str) -> Result<String, String> {
        Ok(self.run(&["merge-base", a, b])?.trim().to_string())
    }

    pub fn is_ancestor(&self, a: &str, b: &str) -> Result<bool, String> {
        let out = self.output(&["merge-base", "--is-ancestor", a, b])?;
        match out.status.code() {
            Some(0) => Ok(true),
            Some(1) => Ok(false),
            _ => Err(stderr_or_status(&out)),
        }
    }

    fn tree_of(&self, commit: &str) -> Result<String, String> {
        Ok(self.run(&["rev-parse", "--verify", "--quiet", &format!("{commit}^{{tree}}")])?.trim().to_string())
    }

    /// The commit's date and subject.
    fn commit_line(&self, commit: &str) -> Result<(i64, String), String> {
        let out = self.run(&["log", "-1", "--no-show-signature", "--format=%ct%x00%s", commit])?;
        let line = out.lines().next().unwrap_or_default();
        let (date, subject) = line.split_once('\0').unwrap_or((line, ""));
        Ok((date.trim().parse::<i64>().unwrap_or(0), subject.to_string()))
    }

    /// 契約2 の 3: the branch's changes are in the trunk — (ii) a merged pull
    /// request's head, (i) its tip is an ancestor of the trunk, or (iii) a
    /// squash of it is on the trunk's first-parent line after the fork point.
    pub fn is_merged(&self, trunk: &str, tip: &str, merged_pr_heads: &BTreeSet<String>) -> Result<bool, String> {
        let base = self.merge_base(trunk, tip).ok();
        let new_merge_tree = self.version().map(merge_tree_supported).unwrap_or(true);
        self.is_merged_with(trunk, tip, base.as_deref(), merged_pr_heads, new_merge_tree)
    }

    fn is_merged_with(
        &self,
        trunk: &str,
        tip: &str,
        base: Option<&str>,
        merged_pr_heads: &BTreeSet<String>,
        new_merge_tree: bool,
    ) -> Result<bool, String> {
        if merged_pr_heads.contains(tip) {
            return Ok(true);
        }
        if self.is_ancestor(tip, trunk)? {
            return Ok(true);
        }
        let Some(base) = base.filter(|b| !b.is_empty()) else {
            return Ok(false);
        };
        let files = self.changed_files(base, tip)?;
        for candidate in self.squash_candidates(base, trunk, &files)? {
            if self.merges_cleanly_into(&candidate, base, tip, new_merge_tree)? {
                return Ok(true);
            }
        }
        Ok(false)
    }

    fn changed_files(&self, from: &str, to: &str) -> Result<BTreeSet<String>, String> {
        let out = self.run(&["diff", "--name-only", "--no-renames", "--no-ext-diff", "--no-textconv", from, to, "--"])?;
        Ok(out.lines().filter(|l| !l.is_empty()).map(String::from).collect())
    }

    /// The trunk's first-parent commits after `base`, oldest first, once the
    /// commits so far have touched every file of the branch's change, and only
    /// those that touch one of them.
    fn squash_candidates(&self, base: &str, trunk: &str, files: &BTreeSet<String>) -> Result<Vec<String>, String> {
        let range = format!("{base}..{trunk}");
        let out = self.run(&[
            "log",
            "--first-parent",
            "-m",
            "--reverse",
            "--no-renames",
            "--no-ext-diff",
            "--no-textconv",
            "--name-only",
            "--format=%x01%H",
            &range,
            "--",
        ])?;
        let mut touched: BTreeSet<String> = BTreeSet::new();
        let mut candidates = Vec::new();
        for record in out.split('\u{1}').filter(|r| !r.trim().is_empty()) {
            let mut lines = record.lines().map(str::trim).filter(|l| !l.is_empty());
            let Some(sha) = lines.next() else { continue };
            let mine: Vec<String> = lines.map(String::from).collect();
            let touches_branch = mine.iter().any(|f| files.contains(f));
            touched.extend(mine);
            if touches_branch && files.is_subset(&touched) {
                candidates.push(sha.to_string());
                if candidates.len() >= SQUASH_CANDIDATES_MAX {
                    break;
                }
            }
        }
        Ok(candidates)
    }

    /// The shadow repository: a bare repository in the scratch folder that
    /// reads the user's objects through `objects/info/alternates`.
    fn ensure_shadow(&self) -> Result<PathBuf, String> {
        let shadow = self.shadow_dir();
        let common = self.run(&["rev-parse", "--git-common-dir"])?;
        let common = PathBuf::from(common.trim());
        let common = if common.is_absolute() { common } else { self.work_tree.join(common) };
        let common = std::fs::canonicalize(&common).unwrap_or(common);
        let objects = common.join("objects");
        let sha256 = self
            .run(&["rev-parse", "--show-object-format"])
            .map(|f| f.trim() == "sha256")
            .unwrap_or(false);
        let mkdir = |p: &Path| std::fs::create_dir_all(p).map_err(|e| format!("could not make {}: {e}", p.display()));
        mkdir(&shadow.join("objects").join("info"))?;
        mkdir(&shadow.join("refs").join("heads"))?;
        mkdir(&shadow.join("refs").join("tags"))?;
        let write = |p: PathBuf, body: String| std::fs::write(&p, body).map_err(|e| format!("could not write {}: {e}", p.display()));
        write(shadow.join("HEAD"), "ref: refs/heads/main\n".to_string())?;
        let config = if sha256 {
            "[core]\n\trepositoryformatversion = 1\n\tbare = true\n[extensions]\n\tobjectformat = sha256\n"
        } else {
            "[core]\n\trepositoryformatversion = 0\n\tbare = true\n"
        };
        write(shadow.join("config"), config.to_string())?;
        write(shadow.join("objects").join("info").join("alternates"), format!("{}\n", objects.display()))?;
        Ok(shadow)
    }

    /// Merging `tip` into `commit` (with `base` as their fork point) gives
    /// `commit`'s own tree: the branch adds nothing to it.
    fn merges_cleanly_into(&self, commit: &str, base: &str, tip: &str, new_merge_tree: bool) -> Result<bool, String> {
        self.ensure_shadow()?;
        let expected = self.tree_of(commit)?;
        let merged = if new_merge_tree {
            let out = self
                .shadow_command(&["merge-tree", "--write-tree", "--no-messages", commit, tip])
                .output()
                .map_err(|e| format!("git could not run: {e}"))?;
            match out.status.code() {
                Some(0) => String::from_utf8_lossy(&out.stdout).lines().next().unwrap_or_default().trim().to_string(),
                Some(1) => return Ok(false),
                _ => return Err(stderr_or_status(&out)),
            }
        } else {
            let index = self.scratch.join("merge.index");
            let _ = std::fs::remove_file(&index);
            let read = self
                .shadow_command(&["read-tree", "-i", "-m", "--aggressive", base, commit, tip])
                .env("GIT_INDEX_FILE", &index)
                .output()
                .map_err(|e| format!("git could not run: {e}"))?;
            if !read.status.success() {
                let _ = std::fs::remove_file(&index);
                return Ok(false);
            }
            let written = self
                .shadow_command(&["write-tree"])
                .env("GIT_INDEX_FILE", &index)
                .output()
                .map_err(|e| format!("git could not run: {e}"))?;
            let _ = std::fs::remove_file(&index);
            if !written.status.success() {
                return Ok(false);
            }
            String::from_utf8_lossy(&written.stdout).trim().to_string()
        };
        Ok(!merged.is_empty() && merged == expected)
    }

    /// The commits of `tip` that `trunk` does not have, each with its parents
    /// (`rev-list --parents`: the commit, then its parents in order).
    fn own_commits(&self, trunk: &str, tip: &str) -> Result<HashMap<String, Vec<String>>, String> {
        let out = self.run(&["rev-list", "--parents", tip, &format!("^{trunk}"), "--"])?;
        Ok(out
            .lines()
            .filter_map(|line| {
                let mut fields = line.split_whitespace().map(String::from);
                let sha = fields.next()?;
                Some((sha, fields.collect()))
            })
            .collect())
    }

    /// The tree of `trunk`: every branch of origin and of the clone, with
    /// +N / -M, fork point, merged-ness and the branch it sits on; and the
    /// public release tags on the trunk.
    pub fn scan(&self, trunk: &str, merged_pr_heads: &BTreeSet<String>) -> Result<BranchScan, String> {
        let (_, refs) = self.refs()?;
        let trunk_ref = refs.iter().find(|r| r.name == trunk).ok_or_else(|| format!("{trunk} was not found"))?;
        let trunk_sha = trunk_ref.sha.clone();
        let trunk_info = TrunkInfo { name: short_ref(trunk).to_string(), full_ref: trunk.to_string(), sha: trunk_sha.clone() };
        let new_merge_tree = self.version().map(merge_tree_supported).unwrap_or(true);
        let mut base_lines: HashMap<String, (i64, String)> = HashMap::new();
        let mut rows = Vec::new();
        for heads in group_branches(&refs, trunk) {
            let head = heads.remote.as_ref().or(heads.local.as_ref()).expect("a group has one side");
            let tip = head.sha.clone();
            let (local_ahead, local_behind) = match (&heads.remote, &heads.local) {
                (Some(remote), Some(local)) if remote.sha != local.sha => self.ahead_behind(&remote.sha, &local.sha)?,
                _ => (0, 0),
            };
            let (ahead, behind) = self.ahead_behind(&trunk_sha, &tip)?;
            let base = self.merge_base(&trunk_sha, &tip).unwrap_or_default();
            let (base_committed_at, base_subject) = if base.is_empty() {
                (0, String::new())
            } else if let Some(line) = base_lines.get(&base) {
                line.clone()
            } else {
                let line = self.commit_line(&base)?;
                base_lines.insert(base.clone(), line.clone());
                line
            };
            let merged = self.is_merged_with(&trunk_sha, &tip, Some(&base), merged_pr_heads, new_merge_tree)?;
            rows.push(BranchRow {
                name: heads.name.clone(),
                tip,
                ahead,
                behind,
                base,
                base_subject,
                subject: head.subject.clone(),
                base_committed_at,
                committed_at: head.committed_at,
                merged,
                parent: None,
                local_only: heads.remote.is_none(),
                remote_only: heads.local.is_none(),
                local_ahead,
                local_behind,
                pr: None,
                build: None,
                older_builds: Vec::new(),
                installed: false,
                web_url: None,
                origin: String::new(),
                trunk_merges: Vec::new(),
            });
        }
        sort_rows(&mut rows);

        // Stacking: an unmerged A is an ancestor of B when A's tip is one of
        // B's own commits (a tip the trunk has makes A merged).
        let mut own: HashMap<String, HashMap<String, Vec<String>>> = HashMap::new();
        for row in &rows {
            if !own.contains_key(&row.tip) {
                own.insert(row.tip.clone(), self.own_commits(&trunk_sha, &row.tip)?);
            }
        }
        // 契約14: where each branch first left the trunk and the trunk commits it merged.
        for row in rows.iter_mut() {
            let (origin, trunk_merges) = own
                .get(&row.tip)
                .map(|mine| origin_and_trunk_merges(&row.tip, &row.base, mine))
                .unwrap_or_else(|| (row.base.clone(), Vec::new()));
            row.origin = origin;
            row.trunk_merges = trunk_merges;
        }
        let inputs: Vec<StackInput> = rows
            .iter()
            .map(|r| StackInput { name: r.name.clone(), tip: r.tip.clone(), merged: r.merged })
            .collect();
        let is_ancestor = |a: &str, b: &str| a == b || own.get(b).is_some_and(|mine| mine.contains_key(a));
        for (row, parent) in rows.iter_mut().zip(stack_parents(&inputs, &is_ancestor)) {
            row.parent = parent;
        }

        // Public release tags on the trunk, the newest version first.
        let mut tags: Vec<(&RefInfo, (u64, u64, u64))> = refs
            .iter()
            .filter(|r| r.name.starts_with("refs/tags/"))
            .filter_map(|r| parse_release_tag(short_ref(&r.name)).map(|v| (r, v)))
            .collect();
        tags.sort_by(|a, b| b.1.cmp(&a.1));
        let mut releases = Vec::new();
        for (tag, _) in tags {
            if releases.len() >= RELEASE_MARKS_MAX {
                break;
            }
            if self.is_ancestor(&tag.sha, &trunk_sha)? {
                releases.push(ReleaseMark {
                    tag: short_ref(&tag.name).to_string(),
                    sha: tag.sha.clone(),
                    installed: false,
                    installable: false,
                    web_url: None,
                });
            }
        }
        let trunk_points = self.trunk_points(&trunk_sha, &rows, &releases, &mut base_lines)?;
        Ok(BranchScan { trunk: trunk_info, rows, releases, trunk_points })
    }

    /// 契約12 の 4・契約14 の 4: the trunk's tip, every branch's fork point,
    /// origin and merged trunk commits (merged branches too) and the release tags, one point per commit, in the order of the
    /// trunk's first-parent line (newest first). A point off that line goes
    /// in by its date, and the counts on both sides of it are `None`.
    fn trunk_points(
        &self,
        trunk_sha: &str,
        rows: &[BranchRow],
        releases: &[ReleaseMark],
        lines: &mut HashMap<String, (i64, String)>,
    ) -> Result<Vec<TrunkPoint>, String> {
        let mut wanted: Vec<&str> = vec![trunk_sha];
        for row in rows {
            wanted.push(row.base.as_str());
            wanted.push(row.origin.as_str());
            wanted.extend(row.trunk_merges.iter().map(String::as_str));
        }
        wanted.retain(|sha| !sha.is_empty());
        wanted.extend(releases.iter().map(|m| m.sha.as_str()));
        let mut seen: BTreeSet<&str> = BTreeSet::new();
        wanted.retain(|sha| seen.insert(sha));

        let line_out = self.run(&["rev-list", "--first-parent", trunk_sha, "--"])?;
        let position: HashMap<&str, usize> = line_out
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty())
            .enumerate()
            .map(|(i, sha)| (sha, i))
            .collect();

        let mut points: Vec<(TrunkPoint, Option<usize>)> = Vec::new();
        for sha in wanted {
            let (committed_at, subject) = match lines.get(sha) {
                Some(line) => line.clone(),
                None => {
                    let line = self.commit_line(sha)?;
                    lines.insert(sha.to_string(), line.clone());
                    line
                }
            };
            let point = TrunkPoint { sha: sha.to_string(), subject, committed_at, gap_after: None };
            points.push((point, position.get(sha).copied()));
        }

        // The first-parent line in its own order, then each point off it
        // before the first point of the line that is older than it.
        let (mut ordered, mut off): (Vec<_>, Vec<_>) = points.into_iter().partition(|(_, pos)| pos.is_some());
        ordered.sort_by_key(|(_, pos)| *pos);
        off.sort_by(|a, b| b.0.committed_at.cmp(&a.0.committed_at));
        for point in off {
            let at = ordered
                .iter()
                .enumerate()
                .skip(1)
                .find(|(_, (p, _))| p.committed_at < point.0.committed_at)
                .map_or(ordered.len(), |(i, _)| i);
            ordered.insert(at.max(1).min(ordered.len()), point);
        }

        let mut out: Vec<TrunkPoint> = Vec::with_capacity(ordered.len());
        for i in 0..ordered.len() {
            let gap = match (ordered.get(i), ordered.get(i + 1)) {
                (Some((a, Some(_))), Some((b, Some(_)))) => self.first_parent_gap(&a.sha, &b.sha),
                _ => None,
            };
            let mut point = ordered[i].0.clone();
            point.gap_after = gap;
            out.push(point);
        }
        Ok(out)
    }

    /// `rev-list --count --first-parent <newer> ^<older>` − 1: the commits of
    /// the trunk's line between the two points. `None` when git cannot say.
    fn first_parent_gap(&self, newer: &str, older: &str) -> Option<u32> {
        let out = self.run(&["rev-list", "--count", "--first-parent", newer, &format!("^{older}"), "--"]).ok()?;
        out.trim().parse::<u32>().ok().map(|n| n.saturating_sub(1))
    }
}

/// Runs `cmd` and gives up (killing it) after `limit`.
fn run_with_timeout(mut cmd: Command, limit: Duration) -> Result<Output, String> {
    let child = cmd
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("git could not run: {e}"))?;
    let pid = child.id();
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(child.wait_with_output());
    });
    match rx.recv_timeout(limit) {
        Ok(Ok(out)) => Ok(out),
        Ok(Err(e)) => Err(format!("git did not finish: {e}")),
        Err(_) => {
            // SAFETY: `kill` on the pid of our own child that has not been waited for yet.
            unsafe {
                libc::kill(pid as libc::pid_t, libc::SIGKILL);
            }
            Err(format!("git fetch took longer than {} seconds", limit.as_secs()))
        }
    }
}
