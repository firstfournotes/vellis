//! The repository behind a root (requirements.md #93 契約3・6): the remote's
//! Web URL, the kind of host, the page URL of a file and the way back from a
//! page URL to a local file.
//!
//! Read straight from the files under `.git` (`config`, `HEAD`, the loose refs
//! and `packed-refs`): git itself is never started, so a repository's own
//! settings cannot make Vellis run anything, and nothing here goes to the
//! network (契約3 の 1・6). `url.<base>.insteadOf` and `includeIf` are not
//! interpreted: the `url` of the remote is used as written.

use std::collections::BTreeSet;
use std::fs;
use std::path::{Component, Path, PathBuf};

use tauri::Url;

/// The kind of a Git host (契約3 の 3). Only GitHub and GitLab get file pages.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HostKind {
    GitHub,
    GitLab,
    Unknown,
}

impl HostKind {
    /// The name the page uses (`src/lib/web-tab/menu.ts` の `WebHost`).
    pub fn as_str(self) -> &'static str {
        match self {
            HostKind::GitHub => "github",
            HostKind::GitLab => "gitlab",
            HostKind::Unknown => "unknown",
        }
    }
}

/// `github.com` → GitHub; `gitlab.com` and hosts whose first label is `gitlab`
/// (`gitlab.example.co.jp`) → GitLab; anything else → Unknown.
pub fn host_kind(host: &str) -> HostKind {
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    if host == "github.com" {
        return HostKind::GitHub;
    }
    if host == "gitlab.com" {
        return HostKind::GitLab;
    }
    match host.split_once('.') {
        Some((first, rest)) if first == "gitlab" && !rest.is_empty() => HostKind::GitLab,
        _ => HostKind::Unknown,
    }
}

/// A remote's URL as the repository's Web page (契約3 の 2):
/// `git@host:owner/repo.git`, `<scheme>://[user@]host[:port]/owner/repo(.git)`
/// → `https://host/owner/repo`. The user, the port, a trailing `.git` and `/`
/// go; GitLab's subgroups stay in the path. `file://`, local paths and what
/// cannot be read → `None` (the same as no remote).
pub fn normalize_remote_url(raw: &str) -> Option<Url> {
    let raw = raw.trim();
    if raw.is_empty() {
        return None;
    }
    let (host, path) = if let Some((scheme, rest)) = raw.split_once("://") {
        // Any scheme with an authority: git, http, https and the secure-shell forms.
        if scheme.is_empty() || scheme.eq_ignore_ascii_case("file") {
            return None;
        }
        let (authority, path) = rest.split_once('/').unwrap_or((rest, ""));
        (host_of_authority(authority)?, path.to_string())
    } else {
        // The scp-like form `[user@]host:path` — a `:` before the first `/`.
        let colon = raw.find(':')?;
        if raw[..colon].contains('/') {
            return None;
        }
        let host = host_of_authority(&raw[..colon])?;
        (host, raw[colon + 1..].to_string())
    };
    let path = path.trim_matches('/');
    let path = path.strip_suffix(".git").unwrap_or(path).trim_end_matches('/');
    if path.is_empty() {
        return None;
    }
    let url = Url::parse(&format!("https://{host}/{path}")).ok()?;
    if url.host_str().is_none_or(str::is_empty) {
        return None;
    }
    Some(url)
}

/// `[user[:password]@]host[:port]` → the host, lowercased. `None` when empty.
fn host_of_authority(authority: &str) -> Option<String> {
    let host_port = authority.rsplit_once('@').map(|(_, h)| h).unwrap_or(authority);
    let host = match host_port.rsplit_once(':') {
        Some((host, port)) if port.chars().all(|c| c.is_ascii_digit()) => host,
        _ => host_port,
    };
    let host = host.trim().to_ascii_lowercase();
    if host.is_empty() || host.contains(['/', ' ', '\\']) {
        return None;
    }
    Some(host)
}

/// What `HEAD` points at.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Head {
    Branch(String),
    Detached,
}

/// The remote the Web pages come from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Remote {
    pub name: String,
    pub url: Url,
    pub kind: HostKind,
}

/// A repository found from a root (契約3 の 1).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Repository {
    /// The top of the working tree (where `.git` is).
    pub top: PathBuf,
    /// `origin` if there is one, otherwise the first remote in `config`.
    /// `None` when its URL is no Web URL (`file://`, a local path).
    pub remote: Option<Remote>,
    pub head: Head,
    /// `refs/heads/*` (loose and packed).
    pub local_branches: BTreeSet<String>,
    /// `refs/remotes/<remote>/*` without `HEAD` (loose and packed).
    pub remote_branches: BTreeSet<String>,
    /// The branch `refs/remotes/<remote>/HEAD` points at.
    pub default_branch: Option<String>,
}

/// The version a page is opened at (契約3 の 5). `fallback` = the current
/// branch is not on the remote (or HEAD is detached), so the default branch.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Version {
    pub name: String,
    pub fallback: bool,
}

/// A file's page and the strip's one-line notice when it fell back.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PageUrl {
    pub url: Url,
    pub notice: Option<String>,
}

/// A `blob` / `tree` page split into its version and path (契約6 の 2).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PagePath {
    pub version: String,
    pub path: String,
    pub is_dir: bool,
}

/// The local counterpart of a page (契約6 の 2).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LocalFile {
    pub path: PathBuf,
    pub version: String,
    pub is_dir: bool,
}

/// The strip's line when a page fell back to the default branch (契約3 の 5).
pub fn fallback_notice(default_branch: &str) -> String {
    format!("This branch is not on the remote. Opened {default_branch} instead.")
}

/// The line over a document opened from a page of another version (契約6 の 3).
pub fn local_version_notice(web_version: &str, head: &Head) -> Option<String> {
    match head {
        Head::Branch(branch) if branch == web_version => None,
        Head::Branch(branch) => Some(format!("On the web you were viewing {web_version}. The local copy is on {branch}.")),
        Head::Detached => Some(format!("On the web you were viewing {web_version}. The local copy is a detached HEAD.")),
    }
}

/// The repository holding `start` (a folder or a file): the first `.git` up
/// the chain — a folder, or a file with `gitdir: <path>` (a worktree or a
/// submodule; `commondir` there names where `config` and the refs are).
pub fn find_repository(start: &Path) -> Option<Repository> {
    if !start.exists() {
        return None;
    }
    let mut dir = if start.is_dir() { Some(start) } else { start.parent() };
    while let Some(d) = dir {
        let dot_git = d.join(".git");
        if let Some(git_dir) = git_dir_of(d, &dot_git) {
            return read_repository(d, &git_dir);
        }
        dir = d.parent();
    }
    None
}

/// The git dir behind `<top>/.git`, if it is one.
fn git_dir_of(top: &Path, dot_git: &Path) -> Option<PathBuf> {
    if dot_git.is_dir() {
        return dot_git.join("HEAD").is_file().then(|| dot_git.to_path_buf());
    }
    if !dot_git.is_file() {
        return None;
    }
    let text = fs::read_to_string(dot_git).ok()?;
    let target = text.lines().find_map(|l| l.trim().strip_prefix("gitdir:"))?.trim();
    if target.is_empty() {
        return None;
    }
    let path = Path::new(target);
    let git_dir = if path.is_absolute() { path.to_path_buf() } else { top.join(path) };
    git_dir.join("HEAD").is_file().then_some(git_dir)
}

fn read_repository(top: &Path, git_dir: &Path) -> Option<Repository> {
    let common = match fs::read_to_string(git_dir.join("commondir")) {
        Ok(text) if !text.trim().is_empty() => {
            let p = Path::new(text.trim());
            if p.is_absolute() { p.to_path_buf() } else { git_dir.join(p) }
        }
        _ => git_dir.to_path_buf(),
    };
    let head = read_head(&fs::read_to_string(git_dir.join("HEAD")).ok()?);
    let remotes = parse_remotes(&fs::read_to_string(common.join("config")).unwrap_or_default());
    let chosen = remotes
        .iter()
        .find(|(name, _)| name == "origin")
        .or_else(|| remotes.first())
        .cloned();
    let refs = read_refs(&common);

    let local_branches: BTreeSet<String> = refs
        .iter()
        .filter_map(|r| r.strip_prefix("refs/heads/"))
        .filter(|b| !b.is_empty())
        .map(str::to_string)
        .collect();
    let (remote, remote_branches, default_branch) = match chosen {
        Some((name, raw_url)) => {
            let prefix = format!("refs/remotes/{name}/");
            let branches: BTreeSet<String> = refs
                .iter()
                .filter_map(|r| r.strip_prefix(prefix.as_str()))
                .filter(|b| !b.is_empty() && *b != "HEAD")
                .map(str::to_string)
                .collect();
            let default = fs::read_to_string(common.join("refs/remotes").join(&name).join("HEAD"))
                .ok()
                .and_then(|t| t.trim().strip_prefix("ref:").map(|r| r.trim().to_string()))
                .and_then(|r| r.strip_prefix(prefix.as_str()).map(str::to_string))
                .filter(|b| !b.is_empty());
            let remote = normalize_remote_url(&raw_url).map(|url| {
                let kind = host_kind(url.host_str().unwrap_or(""));
                Remote { name, url, kind }
            });
            match remote {
                Some(remote) => (Some(remote), branches, default),
                None => (None, BTreeSet::new(), None),
            }
        }
        None => (None, BTreeSet::new(), None),
    };
    Some(Repository { top: top.to_path_buf(), remote, head, local_branches, remote_branches, default_branch })
}

fn read_head(text: &str) -> Head {
    match text.trim().strip_prefix("ref:").map(str::trim).and_then(|r| r.strip_prefix("refs/heads/")) {
        Some(branch) if !branch.is_empty() => Head::Branch(branch.to_string()),
        _ => Head::Detached,
    }
}

/// `[remote "<name>"]` sections with a `url`, in the order of the file.
fn parse_remotes(config: &str) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = Vec::new();
    let mut current: Option<String> = None;
    for line in config.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with(';') {
            continue;
        }
        if let Some(header) = line.strip_prefix('[') {
            let header = header.split(']').next().unwrap_or("").trim();
            current = header
                .split_once(char::is_whitespace)
                .filter(|(section, _)| section.eq_ignore_ascii_case("remote"))
                .map(|(_, sub)| sub.trim().trim_matches('"').to_string())
                .filter(|name| !name.is_empty());
            continue;
        }
        let Some(name) = &current else { continue };
        let Some((key, value)) = line.split_once('=') else { continue };
        if !key.trim().eq_ignore_ascii_case("url") {
            continue;
        }
        let value = value.trim();
        let value = value.strip_prefix('"').and_then(|v| v.strip_suffix('"')).unwrap_or(value).to_string();
        match out.iter_mut().find(|(n, _)| n == name) {
            Some(entry) => entry.1 = value,
            None => out.push((name.clone(), value)),
        }
    }
    out
}

/// Every ref name under `<common>/refs` (loose) and in `packed-refs`.
fn read_refs(common: &Path) -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    fn walk(dir: &Path, name: &str, out: &mut BTreeSet<String>) {
        let Ok(entries) = fs::read_dir(dir) else { return };
        for entry in entries.flatten() {
            let file_name = entry.file_name().to_string_lossy().into_owned();
            let full = format!("{name}/{file_name}");
            let path = entry.path();
            if path.is_dir() {
                walk(&path, &full, out);
            } else {
                out.insert(full);
            }
        }
    }
    walk(&common.join("refs"), "refs", &mut out);
    if let Ok(packed) = fs::read_to_string(common.join("packed-refs")) {
        for line in packed.lines() {
            let line = line.trim();
            if line.is_empty() || line.starts_with('#') || line.starts_with('^') {
                continue;
            }
            if let Some((_, name)) = line.split_once(char::is_whitespace) {
                let name = name.trim();
                if name.starts_with("refs/") {
                    out.insert(name.to_string());
                }
            }
        }
    }
    out
}

impl Repository {
    /// HEAD is a branch that `refs/remotes/<remote>/` has.
    pub fn branch_on_remote(&self) -> bool {
        matches!(&self.head, Head::Branch(b) if self.remote_branches.contains(b))
    }

    /// 契約3 の 5: the branch when it is on the remote; otherwise the default
    /// branch (or `HEAD`, which GitHub and GitLab read as the default branch).
    pub fn version(&self) -> Version {
        match &self.head {
            Head::Branch(b) if self.remote_branches.contains(b) => Version { name: b.clone(), fallback: false },
            _ => Version { name: self.default_branch.clone().unwrap_or_else(|| "HEAD".into()), fallback: true },
        }
    }

    /// The page of `path` (a file or a folder under `top`). `None` without a
    /// remote, on an unknown host and outside `top`.
    pub fn page_url(&self, path: &Path, is_dir: bool) -> Option<PageUrl> {
        let remote = self.remote.as_ref()?;
        let rel = path.strip_prefix(&self.top).ok()?;
        let mut parts = Vec::new();
        for c in rel.components() {
            match c {
                Component::Normal(s) => parts.push(s.to_str()?.to_string()),
                Component::CurDir => {}
                _ => return None,
            }
        }
        let version = self.version();
        let url = file_page_url(&remote.url, remote.kind, &version.name, &parts.join("/"), is_dir)?;
        let notice = version.fallback.then(|| fallback_notice(&version.name));
        Some(PageUrl { url, notice })
    }

    /// The versions a page's path may start with: the local branches, the
    /// remote's branches and the default branch.
    pub fn known_versions(&self) -> BTreeSet<String> {
        let mut all: BTreeSet<String> = self.local_branches.union(&self.remote_branches).cloned().collect();
        if let Some(d) = &self.default_branch {
            all.insert(d.clone());
        }
        all
    }

    /// 契約6 の 2: the local file or folder of a `blob` / `tree` page of this
    /// repository, when it is inside `root` and on disk.
    pub fn local_file_of(&self, url: &Url, root: &Path) -> Option<LocalFile> {
        let remote = self.remote.as_ref()?;
        let versions = self.known_versions();
        let versions: Vec<&str> = versions.iter().map(String::as_str).collect();
        let page = split_page_url(url, &remote.url, remote.kind, &versions)?;
        let mut path = self.top.clone();
        if !page.path.is_empty() {
            for part in page.path.split('/') {
                if part.is_empty() || part == "." || part == ".." || part.contains('\\') {
                    return None;
                }
                path.push(part);
            }
        }
        if !path.starts_with(root) {
            return None;
        }
        let on_disk = if page.is_dir { path.is_dir() } else { path.is_file() };
        on_disk.then_some(LocalFile { path, version: page.version, is_dir: page.is_dir })
    }
}

/// Percent-encode one path segment: everything but the unreserved characters
/// (`A-Za-z0-9 - . _ ~`).
fn encode_segment(segment: &str) -> String {
    let mut out = String::with_capacity(segment.len());
    for b in segment.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn encode_path(path: &str) -> String {
    path.split('/').map(encode_segment).collect::<Vec<_>>().join("/")
}

fn decode_segment(segment: &str) -> Option<String> {
    let bytes = segment.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let escaped = (bytes[i] == b'%' && i + 2 < bytes.len())
            .then(|| std::str::from_utf8(&bytes[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok()))
            .flatten();
        if let Some(byte) = escaped {
            out.push(byte);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// 契約3 の 4: GitHub `<repo>/blob|tree/<version>/<path>`, GitLab
/// `<repo>/-/blob|tree/<version>/<path>`. An empty path is the version's top
/// (`tree/<version>`). Unknown hosts get no file page.
pub fn file_page_url(repo: &Url, kind: HostKind, version: &str, rel_path: &str, is_dir: bool) -> Option<Url> {
    let marker = match kind {
        HostKind::GitHub => "",
        HostKind::GitLab => "-/",
        HostKind::Unknown => return None,
    };
    let what = if is_dir || rel_path.is_empty() { "tree" } else { "blob" };
    let base = repo.as_str().trim_end_matches('/');
    let mut s = format!("{base}/{marker}{what}/{}", encode_path(version));
    if !rel_path.is_empty() {
        s.push('/');
        s.push_str(&encode_path(rel_path.trim_matches('/')));
    }
    Url::parse(&s).ok()
}

/// 契約6 の 2: a `blob` / `tree` page of `repo` split into the longest of
/// `versions` that its path starts with (or its first segment) and the rest.
/// The query and the fragment are not looked at.
pub fn split_page_url(url: &Url, repo: &Url, kind: HostKind, versions: &[&str]) -> Option<PagePath> {
    if kind == HostKind::Unknown || url.scheme() != "https" {
        return None;
    }
    if !url.host_str()?.eq_ignore_ascii_case(repo.host_str()?) || url.port() != repo.port() {
        return None;
    }
    let repo_segments: Vec<&str> = repo.path().trim_matches('/').split('/').filter(|s| !s.is_empty()).collect();
    let mut segments: Vec<&str> = url.path().trim_start_matches('/').split('/').collect();
    while segments.last().is_some_and(|s| s.is_empty()) {
        segments.pop();
    }
    if segments.len() < repo_segments.len() || segments[..repo_segments.len()] != repo_segments[..] {
        return None;
    }
    let mut rest = &segments[repo_segments.len()..];
    if kind == HostKind::GitLab {
        rest = rest.strip_prefix(&["-"][..])?;
    }
    let (what, rest) = rest.split_first()?;
    let is_dir = match *what {
        "blob" => false,
        "tree" => true,
        _ => return None,
    };
    let decoded: Vec<String> = rest.iter().map(|s| decode_segment(s)).collect::<Option<_>>()?;
    if decoded.is_empty() || decoded[0].is_empty() {
        return None;
    }
    let taken = versions
        .iter()
        .filter(|v| !v.is_empty())
        .filter_map(|v| {
            let parts: Vec<&str> = v.split('/').collect();
            (parts.len() <= decoded.len() && parts.iter().zip(&decoded).all(|(a, b)| a == b)).then_some(parts.len())
        })
        .max()
        .unwrap_or(1);
    Some(PagePath { version: decoded[..taken].join("/"), path: decoded[taken..].join("/"), is_dir })
}
