//! Tauri commands of the branch tree tab (requirements.md #96).
//!
//! Every command checks the calling window first (`terminal_allowed`, the
//! same rule as the terminal, 契約8 の 4). The page sends only an
//! [`InstallTarget`] (a kind and a tag), booleans and its own snapshot
//! strings (契約8 の 1): the root comes from the window's own state in Rust,
//! the tag is looked up again in gh's list, and git and gh run only through
//! [`GitClient`] / [`GhClient`].
//!
//! The network is used only by `branches_fetch` (the tab opened, Refresh;
//! 契約4 の 1): `git fetch` and gh's lists, which are kept per root for the
//! `branches_list` calls in between.

use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex as StdMutex, OnceLock};

use serde::Serialize;
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, State, Window};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

use super::AppState;
use crate::branches::install::{
    attempt_dir_name, attempts_dir, install_failed_message, install_notice_path, installed_build_at,
    helper_log_path, purge_old_attempts, restore_file_path, spawn_helper, stage_from_dmg, take_install_notice, take_restore_file,
    trim_log, wait_for_gate, write_helper_plan, write_restore_file, GateOutcome, HelperPlan, InstallGate, RestoreFile,
    WindowSnapshot, BRANCHES_INSTALL_GATE_EVENT, BRANCHES_INSTALL_PROGRESS_EVENT, INSTALL_DEST, INSTALL_GATE_WAIT,
    INSTALL_HELPER_LOG_MAX_BYTES, RESTORE_TTL_SECS,
};
use crate::branches::{
    all_dev_builds, build_is_stale, dev_builds_for, dev_name_of_branch, github_repo_of, installed_identity,
    is_installed, merged_pr_heads, open_pr_for, parse_timestamp, public_release_repo, public_releases,
    resolve_gh_path, resolve_git_path, validate_install_target, BranchRow, BuildMark, FetchOutcome, GhClient,
    GhPullRequest, GhRelease, GitClient, InstallTarget, InstalledBuild, PrInfo, ReleaseMark, TrunkInfo, TrunkPoint,
    BRANCHES_FETCH_FAILED_MESSAGE, BRANCHES_FETCH_SKIPPED_MESSAGE, BRANCHES_GIT_NOT_INSTALLED_MESSAGE,
    BRANCHES_NOT_A_REPOSITORY_MESSAGE, BRANCHES_NO_MAIN_MESSAGE, BRANCHES_REMOTE_ROOT_MESSAGE, GH_FAILED_MESSAGE,
    GH_NOT_GITHUB_MESSAGE, GH_NOT_INSTALLED_MESSAGE, GH_NOT_LOGGED_IN_MESSAGE, VELLIS_PUBLIC_REPO,
};
use crate::terminal::session::TerminalManager;
use crate::terminal::{account_shell, resolve_login_shell, terminal_allowed, validate_terminal_cwd};
use crate::web_tab::repo::{find_repository, HostKind};

const BUNDLE_DIR_NAME: &str = "com.tetsuo.vellis";
/// The shadow repositories' folder under the cache (`<cache>/com.tetsuo.vellis/branches/<root>`).
const SHADOW_DIR: &str = "branches";
const INSTALL_BUSY_MESSAGE: &str = "Another install is in progress.";
const INSTALL_CANCELLED_MESSAGE: &str = "Install cancelled.";

fn caller(window: &Window) -> Result<String, String> {
    let label = window.label();
    if terminal_allowed(label) {
        Ok(label.to_string())
    } else {
        Err(format!("the window '{label}' cannot use the branch tree"))
    }
}

fn login_shell() -> String {
    resolve_login_shell(account_shell().as_deref(), std::env::var("SHELL").ok().as_deref())
}

fn now_seconds() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn cache_root() -> Option<PathBuf> {
    dirs::cache_dir().map(|c| c.join(BUNDLE_DIR_NAME))
}

/// Where the shadow repository of `root` lives.
fn scratch_for(root: &Path) -> PathBuf {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(root.display().to_string().as_bytes());
    let key: String = digest.iter().take(8).map(|b| format!("{b:02x}")).collect();
    cache_root().unwrap_or_else(std::env::temp_dir).join(SHADOW_DIR).join(key)
}

/// Run blocking git / gh work off the async runtime's threads.
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| format!("git did not answer: {e}"))?
}

// ---------------------------------------------------------------------------
// The window's root and the tools
// ---------------------------------------------------------------------------

enum Root {
    None,
    Remote,
    Local(PathBuf),
}

async fn window_root(state: &AppState, label: &str) -> Root {
    let raw = {
        let wm = state.window_manager.lock().await;
        wm.get(label)
            .and_then(|w| w.root_uri.as_ref().map(|u| u.raw.clone()).or_else(|| w.initial_args.root.clone()))
    };
    match raw.as_deref() {
        None => Root::None,
        Some(root) if root.starts_with("file://") => match validate_terminal_cwd(root, root) {
            Ok(dir) => Root::Local(dir),
            Err(_) => Root::None,
        },
        Some(root) if root.starts_with('/') => Root::Local(PathBuf::from(root)),
        Some(_) => Root::Remote,
    }
}

static GIT_PATH: OnceLock<Option<PathBuf>> = OnceLock::new();
static GH_PATH: OnceLock<Option<PathBuf>> = OnceLock::new();

/// git's path, found once through the login shell (契約9 の 1).
async fn git_path() -> Option<PathBuf> {
    if let Some(found) = GIT_PATH.get() {
        return found.clone();
    }
    tauri::async_runtime::spawn_blocking(|| GIT_PATH.get_or_init(|| resolve_git_path(&login_shell())).clone())
        .await
        .ok()
        .flatten()
}

fn gh_path_blocking() -> Option<PathBuf> {
    GH_PATH.get_or_init(|| resolve_gh_path(&login_shell())).clone()
}

// ---------------------------------------------------------------------------
// What gh said, kept per root between fetches
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq)]
enum GhStatus {
    NotGitHub,
    NotInstalled,
    NotLoggedIn,
    Failed,
    Ready,
}

impl GhStatus {
    fn notice(&self) -> Option<&'static str> {
        match self {
            GhStatus::NotGitHub => Some(GH_NOT_GITHUB_MESSAGE),
            GhStatus::NotInstalled => Some(GH_NOT_INSTALLED_MESSAGE),
            GhStatus::NotLoggedIn => Some(GH_NOT_LOGGED_IN_MESSAGE),
            GhStatus::Failed => Some(GH_FAILED_MESSAGE),
            GhStatus::Ready => None,
        }
    }
}

#[derive(Debug, Clone)]
struct GhSnapshot {
    status: GhStatus,
    /// `owner/repo` of the root's GitHub remote.
    repo: Option<String>,
    dev: Vec<GhRelease>,
    public: Vec<GhRelease>,
    prs: Vec<GhPullRequest>,
}

static GH_CACHE: OnceLock<StdMutex<HashMap<PathBuf, GhSnapshot>>> = OnceLock::new();

fn gh_cache() -> &'static StdMutex<HashMap<PathBuf, GhSnapshot>> {
    GH_CACHE.get_or_init(|| StdMutex::new(HashMap::new()))
}

/// The root's remote as a Web URL and, when it is GitHub, `owner/repo`.
fn remote_of(root: &Path) -> (Option<String>, Option<String>) {
    let Some(remote) = find_repository(root).and_then(|r| r.remote) else {
        return (None, None);
    };
    let url = remote.url.as_str().trim_end_matches('/').to_string();
    let github = if remote.kind == HostKind::GitHub { github_repo_of(&url) } else { None };
    (Some(url), github)
}

/// A ready gh client, or the reason there is none.
fn ready_gh() -> Result<GhClient, GhStatus> {
    let Some(path) = gh_path_blocking() else {
        return Err(GhStatus::NotInstalled);
    };
    let gh = GhClient::new(path);
    if !gh.auth_ok() {
        return Err(GhStatus::NotLoggedIn);
    }
    Ok(gh)
}

/// gh's lists for `root` (network).
fn read_gh(root: &Path) -> GhSnapshot {
    let empty = |status, repo| GhSnapshot { status, repo, dev: Vec::new(), public: Vec::new(), prs: Vec::new() };
    let (_, github) = remote_of(root);
    let Some(repo) = github else {
        return empty(GhStatus::NotGitHub, None);
    };
    let gh = match ready_gh() {
        Ok(gh) => gh,
        Err(status) => return empty(status, Some(repo)),
    };
    let lists = (|| -> Result<(Vec<GhRelease>, Vec<GhRelease>, Vec<GhPullRequest>), String> {
        let dev = all_dev_builds(&gh.release_list(&repo)?);
        let public = match public_release_repo(&repo) {
            Some(public_repo) => public_releases(&gh.release_list(public_repo)?).into_iter().cloned().collect(),
            None => Vec::new(),
        };
        let prs = gh.pr_list(&repo)?;
        Ok((dev, public, prs))
    })();
    match lists {
        Ok((dev, public, prs)) => GhSnapshot { status: GhStatus::Ready, repo: Some(repo), dev, public, prs },
        Err(e) => {
            tracing::warn!("branches: gh failed: {e}");
            empty(GhStatus::Failed, Some(repo))
        }
    }
}

// ---------------------------------------------------------------------------
// branches_list
// ---------------------------------------------------------------------------

/// What `branches_list` answers (`BranchesListing` in `src/lib/branches/model.ts`).
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct BranchesListing {
    /// git was found.
    pub available: bool,
    /// The root is a git repository.
    pub repository: bool,
    /// An ssh root (契約7).
    pub remote: bool,
    /// gh can be used and the remote is GitHub.
    pub gh: bool,
    pub trunk: Option<TrunkInfo>,
    /// English lines, one each.
    pub notices: Vec<String>,
    pub rows: Vec<BranchRow>,
    pub releases: Vec<ReleaseMark>,
    /// The points on the trunk's line, newest first (契約12 の 4).
    pub trunk_points: Vec<TrunkPoint>,
    /// The identity of `/Applications/vellis.app`.
    pub installed: Option<String>,
    pub repo_web_url: Option<String>,
}

/// `encodeURIComponent` for one path segment.
fn encode_segment(segment: &str) -> String {
    use percent_encoding::{utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};
    const COMPONENT: &AsciiSet = &NON_ALPHANUMERIC
        .remove(b'-')
        .remove(b'_')
        .remove(b'.')
        .remove(b'!')
        .remove(b'~')
        .remove(b'*')
        .remove(b'\'')
        .remove(b'(')
        .remove(b')');
    utf8_percent_encode(segment, COMPONENT).to_string()
}

fn branch_web_url(repo_web_url: &str, name: &str) -> String {
    let path: Vec<String> = name.split('/').map(encode_segment).collect();
    format!("{}/tree/{}", repo_web_url.trim_end_matches('/'), path.join("/"))
}

fn build_mark(release: &GhRelease, tip_committed_at: i64, installed: Option<&InstalledBuild>) -> BuildMark {
    let created_at = parse_timestamp(&release.created_at).unwrap_or(0);
    BuildMark {
        tag: release.tag_name.clone(),
        name: release.name.clone(),
        created_at,
        stale: build_is_stale(created_at, tip_committed_at),
        installed: installed.is_some_and(|b| is_installed(b, &release.name)),
    }
}

/// The listing of a local root (blocking).
fn list_local(git: PathBuf, root: PathBuf, gh: Option<GhSnapshot>) -> BranchesListing {
    let mut listing = BranchesListing { available: true, ..Default::default() };
    let client = GitClient::new(git, root.clone(), scratch_for(&root));
    if !client.is_repository() {
        listing.notices.push(BRANCHES_NOT_A_REPOSITORY_MESSAGE.to_string());
        return listing;
    }
    listing.repository = true;
    let (repo_web_url, _) = remote_of(&root);
    listing.repo_web_url = repo_web_url.clone();
    let gh_ready = gh.as_ref().is_some_and(|g| g.status == GhStatus::Ready);
    listing.gh = gh_ready;
    let installed = installed_build_at(Path::new(INSTALL_DEST));
    listing.installed = installed.as_ref().map(installed_identity);

    let trunk = match client.trunk() {
        Ok(Some(trunk)) => trunk,
        Ok(None) => {
            listing.notices.push(BRANCHES_NO_MAIN_MESSAGE.to_string());
            if let Some(line) = gh.as_ref().and_then(|g| g.status.notice()) {
                listing.notices.push(line.to_string());
            }
            return listing;
        }
        Err(e) => {
            listing.notices.push(BRANCHES_NOT_A_REPOSITORY_MESSAGE.to_string());
            tracing::warn!("branches: could not read the refs: {e}");
            return listing;
        }
    };
    let merged_heads: BTreeSet<String> = gh.as_ref().map(|g| merged_pr_heads(&g.prs)).unwrap_or_default();
    let scan = match client.scan(&trunk, &merged_heads) {
        Ok(scan) => scan,
        Err(e) => {
            tracing::warn!("branches: scan failed: {e}");
            listing.notices.push(BRANCHES_NO_MAIN_MESSAGE.to_string());
            return listing;
        }
    };
    if let Some(line) = gh.as_ref().and_then(|g| g.status.notice()) {
        listing.notices.push(line.to_string());
    }
    let mut rows = scan.rows;
    for row in &mut rows {
        if let Some(url) = &repo_web_url {
            row.web_url = Some(branch_web_url(url, &row.name));
        }
        let Some(g) = gh.as_ref().filter(|_| gh_ready) else { continue };
        row.pr = open_pr_for(&row.name, &g.prs).map(|p| PrInfo { number: p.number, url: p.url.clone() });
        let builds = dev_builds_for(dev_name_of_branch(&row.name), &g.dev);
        let mut marks = builds.iter().map(|b| build_mark(b, row.committed_at, installed.as_ref()));
        row.build = marks.next();
        row.older_builds = marks.collect();
        row.installed = row.build.iter().chain(row.older_builds.iter()).any(|b| b.installed);
    }
    let is_vellis = gh.as_ref().and_then(|g| g.repo.as_deref()).and_then(public_release_repo).is_some();
    listing.releases = scan
        .releases
        .into_iter()
        .map(|mut mark| {
            mark.installed = listing.installed.as_deref() == Some(mark.tag.as_str());
            mark.installable =
                gh_ready && is_vellis && gh.as_ref().is_some_and(|g| g.public.iter().any(|r| r.tag_name == mark.tag));
            mark.web_url = if is_vellis {
                Some(format!("https://github.com/{VELLIS_PUBLIC_REPO}/releases/tag/{}", mark.tag))
            } else {
                repo_web_url.as_ref().map(|u| format!("{u}/releases/tag/{}", encode_segment(&mark.tag)))
            };
            mark
        })
        .collect();
    listing.trunk = Some(scan.trunk);
    listing.trunk_points = scan.trunk_points;
    listing.rows = rows;
    listing
}

/// The tree of the window's root (local information and what gh said at the last fetch).
#[tauri::command]
pub async fn branches_list(window: Window, state: State<'_, AppState>) -> Result<BranchesListing, String> {
    let label = caller(&window)?;
    let root = match window_root(&state, &label).await {
        Root::Remote => {
            return Ok(BranchesListing {
                available: true,
                remote: true,
                notices: vec![BRANCHES_REMOTE_ROOT_MESSAGE.to_string()],
                ..Default::default()
            })
        }
        Root::None => {
            return Ok(BranchesListing {
                available: true,
                notices: vec![BRANCHES_NOT_A_REPOSITORY_MESSAGE.to_string()],
                ..Default::default()
            })
        }
        Root::Local(root) => root,
    };
    let Some(git) = git_path().await else {
        return Ok(BranchesListing { notices: vec![BRANCHES_GIT_NOT_INSTALLED_MESSAGE.to_string()], ..Default::default() });
    };
    let gh = gh_cache().lock().ok().and_then(|cache| cache.get(&root).cloned());
    blocking(move || Ok(list_local(git, root, gh))).await
}

// ---------------------------------------------------------------------------
// branches_fetch
// ---------------------------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FetchReport {
    pub fetched: bool,
    pub notice: Option<String>,
}

/// `git fetch --prune origin` and gh's lists (契約4 の 1). Only when the tab
/// opens and on Refresh.
#[tauri::command]
pub async fn branches_fetch(window: Window, state: State<'_, AppState>) -> Result<FetchReport, String> {
    let label = caller(&window)?;
    let Root::Local(root) = window_root(&state, &label).await else {
        return Ok(FetchReport { fetched: false, notice: None });
    };
    let Some(git) = git_path().await else {
        return Ok(FetchReport { fetched: false, notice: None });
    };
    blocking(move || {
        let client = GitClient::new(git, root.clone(), scratch_for(&root));
        if !client.is_repository() {
            return Ok(FetchReport { fetched: false, notice: None });
        }
        let report = match client.fetch() {
            FetchOutcome::Fetched => FetchReport { fetched: true, notice: None },
            FetchOutcome::Skipped => FetchReport { fetched: false, notice: Some(BRANCHES_FETCH_SKIPPED_MESSAGE.to_string()) },
            FetchOutcome::Failed(reason) => {
                tracing::info!("branches: fetch failed: {reason}");
                FetchReport { fetched: false, notice: Some(BRANCHES_FETCH_FAILED_MESSAGE.to_string()) }
            }
        };
        let snapshot = read_gh(&root);
        if let Ok(mut cache) = gh_cache().lock() {
            cache.insert(root, snapshot);
        }
        Ok(report)
    })
    .await
}

// ---------------------------------------------------------------------------
// branches_install / branches_install_answer (契約6)
// ---------------------------------------------------------------------------

/// The quit gate waiting for the windows' answers (判断 7).
struct PendingGate {
    gate: InstallGate,
    tx: Option<tokio::sync::oneshot::Sender<GateOutcome>>,
}

#[derive(Default)]
pub struct InstallGateState(StdMutex<Option<PendingGate>>);

impl InstallGateState {
    fn start(&self, gate: InstallGate) -> tokio::sync::oneshot::Receiver<GateOutcome> {
        let (tx, rx) = tokio::sync::oneshot::channel();
        if let Ok(mut slot) = self.0.lock() {
            *slot = Some(PendingGate { gate, tx: Some(tx) });
        }
        rx
    }

    fn settle(&self, f: impl FnOnce(&mut InstallGate) -> GateOutcome) {
        let Ok(mut slot) = self.0.lock() else { return };
        let Some(pending) = slot.as_mut() else { return };
        let outcome = f(&mut pending.gate);
        if outcome != GateOutcome::Waiting {
            if let Some(tx) = pending.tx.take() {
                let _ = tx.send(outcome);
            }
            *slot = None;
        }
    }

    fn answer(&self, attempt: &str, label: &str, proceed: bool, snapshot: Option<WindowSnapshot>) {
        self.settle(|gate| {
            if gate.attempt() != attempt {
                return GateOutcome::Waiting;
            }
            gate.answer(label, proceed, snapshot)
        });
    }

    /// A window closed while the gate waited for it.
    pub fn window_gone(&self, label: &str) {
        self.settle(|gate| gate.window_gone(label));
    }

    fn clear(&self) {
        if let Ok(mut slot) = self.0.lock() {
            *slot = None;
        }
    }
}

static INSTALL_IN_FLIGHT: AtomicBool = AtomicBool::new(false);

#[derive(Serialize, Clone)]
struct InstallProgress<'a> {
    attempt: &'a str,
    stage: &'a str,
    message: &'a str,
}

fn progress(window: &Window, attempt: &str, stage: &str, message: &str) {
    let payload = InstallProgress { attempt, stage, message };
    if let Err(e) = window.emit_to(window.label(), BRANCHES_INSTALL_PROGRESS_EVENT, payload) {
        tracing::warn!("branches: could not report the install's progress: {e}");
    }
}

/// Ask once whether to quit while `busy` terminals run something (the
/// Command + Q confirmation).
async fn confirm_running_terminals(app: &AppHandle, busy: usize) -> bool {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .message(crate::terminal::quit_confirmation_message(busy))
        .title(crate::terminal::QUIT_CONFIRMATION_TITLE)
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom(
            crate::terminal::QUIT_BUTTON.to_string(),
            crate::terminal::CANCEL_BUTTON.to_string(),
        ))
        .show(move |quit| {
            let _ = tx.send(quit);
        });
    rx.await.unwrap_or(false)
}

/// The document windows asked about their unsaved documents.
fn document_windows(app: &AppHandle) -> Vec<String> {
    let mut labels: Vec<String> = app.windows().into_keys().filter(|l| terminal_allowed(l)).collect();
    labels.sort();
    labels
}

/// Download, verify, stage, pass the quit gate, start the helper and quit
/// (契約6 の 1〜5). A failure answers one English line and leaves nothing behind.
#[tauri::command]
pub async fn branches_install(
    target: InstallTarget,
    window: Window,
    app: AppHandle,
    state: State<'_, AppState>,
    gate: State<'_, InstallGateState>,
) -> Result<String, String> {
    let label = caller(&window)?;
    if INSTALL_IN_FLIGHT.swap(true, Ordering::SeqCst) {
        return Err(INSTALL_BUSY_MESSAGE.to_string());
    }
    let result = install(target, &label, &window, &app, &state, &gate).await;
    if result.is_err() {
        INSTALL_IN_FLIGHT.store(false, Ordering::SeqCst);
    }
    result.map(|(attempt, quitting)| {
        if !quitting {
            INSTALL_IN_FLIGHT.store(false, Ordering::SeqCst);
        }
        attempt
    })
}

/// `Ok((attempt, true))` = quitting for the install; `Ok((attempt, false))` = cancelled.
async fn install(
    target: InstallTarget,
    label: &str,
    window: &Window,
    app: &AppHandle,
    state: &AppState,
    gate: &InstallGateState,
) -> Result<(String, bool), String> {
    let tag = match &target {
        InstallTarget::Dev { tag } | InstallTarget::Release { tag } => tag.clone(),
    };
    let Root::Local(root) = window_root(state, label).await else {
        return Err(install_failed_message(&tag, BRANCHES_NOT_A_REPOSITORY_MESSAGE));
    };
    // 契約8 の 1: the tag is looked up in gh's list again before anything is downloaded.
    let target_for_lookup = target.clone();
    let (gh, download_repo, identity) = blocking(move || {
        let (_, github) = remote_of(&root);
        let repo = github.ok_or_else(|| GH_NOT_GITHUB_MESSAGE.to_string())?;
        let gh = ready_gh().map_err(|status| status.notice().unwrap_or(GH_FAILED_MESSAGE).to_string())?;
        let dev = match &target_for_lookup {
            InstallTarget::Dev { .. } => all_dev_builds(&gh.release_list(&repo)?),
            InstallTarget::Release { .. } => Vec::new(),
        };
        let public: Vec<GhRelease> = match (&target_for_lookup, public_release_repo(&repo)) {
            (InstallTarget::Release { .. }, Some(public_repo)) => {
                public_releases(&gh.release_list(public_repo)?).into_iter().cloned().collect()
            }
            _ => Vec::new(),
        };
        let identity = validate_install_target(&target_for_lookup, &dev, &public)?;
        let download_repo = match &target_for_lookup {
            InstallTarget::Dev { .. } => repo,
            InstallTarget::Release { .. } => VELLIS_PUBLIC_REPO.to_string(),
        };
        Ok((gh, download_repo, identity))
    })
    .await
    .map_err(|e| install_failed_message(&tag, &e))?;

    let attempts = attempts_dir(&dirs::cache_dir().ok_or_else(|| install_failed_message(&identity, "no cache folder"))?);
    let attempt_name = attempt_dir_name(now_seconds(), std::process::id());
    let attempt = attempts.join(&attempt_name);
    std::fs::create_dir_all(&attempt).map_err(|e| install_failed_message(&identity, &e.to_string()))?;
    let fail = |reason: &str| -> String {
        let _ = std::fs::remove_dir_all(&attempt);
        let line = install_failed_message(&identity, reason);
        progress(window, &attempt_name, "failed", &line);
        line
    };

    // Download and verify while Vellis runs (契約6 の 2).
    progress(window, &attempt_name, "download", &format!("Downloading {identity}…"));
    let staged = {
        let (attempt, identity, tag, gh, repo) = (attempt.clone(), identity.clone(), tag.clone(), gh.clone(), download_repo.clone());
        let window = window.clone();
        let attempt_name = attempt_name.clone();
        blocking(move || {
            let dmg = gh.release_download(&repo, &tag, &attempt)?;
            progress(&window, &attempt_name, "verify", &format!("Verifying {identity}…"));
            stage_from_dmg(&dmg, &attempt, &identity)
        })
        .await
    };
    let staged = staged.map_err(|e| fail(&e))?;

    // The quit gate (契約6 の 3): running terminals, then every window's unsaved documents.
    progress(window, &attempt_name, "gate", &format!("Ready to install {identity}."));
    let busy = app.try_state::<TerminalManager>().map(|terminals| terminals.busy_count()).unwrap_or(0);
    let cancelled = |attempt: &Path| {
        let _ = std::fs::remove_dir_all(attempt);
        progress(window, &attempt_name, "cancelled", INSTALL_CANCELLED_MESSAGE);
        Ok((attempt_name.clone(), false))
    };
    if busy > 0 && !confirm_running_terminals(app, busy).await {
        return cancelled(&attempt);
    }
    let windows = document_windows(app);
    let snapshots = if windows.is_empty() {
        Vec::new()
    } else {
        let rx = gate.start(InstallGate::new(attempt_name.clone(), &windows));
        for w in &windows {
            if let Err(e) = app.emit_to(w.as_str(), BRANCHES_INSTALL_GATE_EVENT, serde_json::json!({ "attempt": attempt_name })) {
                tracing::warn!("branches: could not ask '{w}' about its documents: {e}");
                gate.window_gone(w);
            }
        }
        match wait_for_gate(rx, INSTALL_GATE_WAIT).await {
            GateOutcome::Proceed(snapshots) => snapshots,
            _ => {
                gate.clear();
                return cancelled(&attempt);
            }
        }
    };

    // The windows come back after the relaunch (契約6 の 5).
    let restore_path = restore_file_path();
    if let Some(path) = &restore_path {
        let file = RestoreFile { version: 1, expires_at: now_seconds() + RESTORE_TTL_SECS, build: identity.clone(), windows: snapshots };
        if let Err(e) = write_restore_file(path, &file) {
            tracing::warn!("branches: {e}");
        }
    }
    let plan = HelperPlan {
        staged,
        dest: PathBuf::from(INSTALL_DEST),
        backup_dir: attempt.join("backup"),
        expected_identity: identity.clone(),
        open_after: true,
    };
    let started = write_helper_plan(&attempt, &plan).and_then(|()| {
        let exe = std::env::current_exe().map_err(|e| format!("could not find Vellis itself: {e}"))?;
        spawn_helper(&exe, &attempt)
    });
    if let Err(e) = started {
        if let Some(path) = &restore_path {
            let _ = std::fs::remove_file(path);
        }
        return Err(fail(&e));
    }
    progress(window, &attempt_name, "quit", &format!("Quitting to install {identity}…"));
    app.exit(0);
    Ok((attempt_name, true))
}

/// A window's answer to the quit gate: whether to go on (its unsaved documents
/// are saved or discarded) and, when it goes on, its own snapshot strings.
#[tauri::command]
pub async fn branches_install_answer(
    attempt: String,
    proceed: bool,
    workspace: Option<String>,
    reload_state: Option<String>,
    window: Window,
    gate: State<'_, InstallGateState>,
) -> Result<(), String> {
    let label = caller(&window)?;
    let snapshot = (proceed && (workspace.is_some() || reload_state.is_some())).then(|| {
        let scale = window.scale_factor().unwrap_or(1.0);
        let position = window.outer_position().ok().map(|p| {
            let p = p.to_logical::<f64>(scale);
            (p.x.round() as i32, p.y.round() as i32)
        });
        let size = window.inner_size().ok().map(|s| {
            let s = s.to_logical::<f64>(scale);
            (s.width.round() as u32, s.height.round() as u32)
        });
        WindowSnapshot { label: label.clone(), workspace, reload_state, position, size }
    });
    gate.answer(&attempt, &label, proceed, snapshot);
    Ok(())
}

// ---------------------------------------------------------------------------
// branches_startup (契約6 の 5・Move Tab to New Window)
// ---------------------------------------------------------------------------

/// What a window takes once when its page starts.
#[derive(Debug, Clone, Default)]
pub struct PendingStartup {
    pub restore: Option<WindowSnapshot>,
    pub installed_build: Option<String>,
    pub open_tab: bool,
    pub notice: Option<String>,
}

/// Per window label (判断 13). An async lock: a window being created holds it
/// until its entry is in, so its page cannot ask too early.
#[derive(Default)]
pub struct BranchesPending(pub tokio::sync::Mutex<HashMap<String, PendingStartup>>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchesStartup {
    pub restore: Option<WindowSnapshot>,
    pub installed_build: Option<String>,
    pub open_tab: bool,
    /// A line about an install that failed (the helper left it).
    pub notice: Option<String>,
}

/// The window's startup hand-off, once (a second call answers nothing).
#[tauri::command]
pub async fn branches_startup(window: Window, pending: State<'_, BranchesPending>) -> Result<BranchesStartup, String> {
    let label = caller(&window)?;
    let entry = pending.0.lock().await.remove(&label).unwrap_or_default();
    Ok(BranchesStartup { restore: entry.restore, installed_build: entry.installed_build, open_tab: entry.open_tab, notice: entry.notice })
}

/// Move Tab to New Window of the Branches tab: the new window opens one.
pub async fn create_window_with_branches_tab(app: &AppHandle, root: Option<String>) -> Result<String, String> {
    let pending = app.state::<BranchesPending>();
    let mut entries = pending.0.lock().await;
    let label = super::window::create_window(app, None, root, Vec::new(), None).await?;
    entries.entry(label.clone()).or_default().open_tab = true;
    Ok(label)
}

fn place(window: &tauri::Window, snapshot: &WindowSnapshot) {
    if let Some((x, y)) = snapshot.position {
        let _ = window.set_position(LogicalPosition::new(x as f64, y as f64));
    }
    if let Some((w, h)) = snapshot.size {
        if w > 0 && h > 0 {
            let _ = window.set_size(LogicalSize::new(w as f64, h as f64));
        }
    }
}

/// At every launch (not the self-check): old attempt folders and shadow
/// repositories go (契約6 の 4); after an install, the restore file brings the
/// windows back (契約6 の 5) and the helper's line about a failure is shown.
pub fn on_startup(app: &AppHandle) {
    if let Some(cache) = dirs::cache_dir() {
        let removed = purge_old_attempts(&attempts_dir(&cache), None);
        if removed > 0 {
            tracing::info!("branches: removed {removed} old install attempt(s)");
        }
    }
    if let Some(root) = cache_root() {
        let _ = std::fs::remove_dir_all(root.join(SHADOW_DIR));
    }
    if let Some(log) = helper_log_path() {
        trim_log(&log, INSTALL_HELPER_LOG_MAX_BYTES);
    }
    let notice = install_notice_path().and_then(|p| take_install_notice(&p));
    let info = super::build_info::get_build_info();
    let identity = installed_identity(&InstalledBuild {
        build_name: info.build_name.to_string(),
        version: info.version.to_string(),
        channel: info.channel.to_string(),
    });
    let restore = restore_file_path().and_then(|p| take_restore_file(&p, now_seconds(), &identity));
    if notice.is_none() && restore.is_none() {
        return;
    }
    let pending = app.state::<BranchesPending>();
    let Ok(mut entries) = pending.0.try_lock() else {
        tracing::warn!("branches: the startup hand-off was busy");
        return;
    };
    let mut windows = restore.as_ref().map(|r| r.windows.clone()).unwrap_or_default().into_iter();
    let first = windows.next();
    let main = entries.entry("main".to_string()).or_default();
    main.notice = notice;
    if let Some(file) = &restore {
        main.installed_build = Some(file.build.clone());
    }
    if let Some(snapshot) = first {
        if let Some(window) = app.get_window("main") {
            place(&window, &snapshot);
        }
        main.restore = Some(snapshot);
    }
    drop(entries);
    let rest: Vec<WindowSnapshot> = windows.collect();
    if rest.is_empty() {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let pending = app.state::<BranchesPending>();
        let mut entries = pending.0.lock().await;
        for snapshot in rest {
            match super::window::create_window(&app, None, None, Vec::new(), None).await {
                Ok(label) => {
                    if let Some(window) = app.get_window(&label) {
                        place(&window, &snapshot);
                    }
                    entries.entry(label).or_default().restore = Some(snapshot);
                }
                Err(e) => tracing::warn!("branches: could not reopen a window: {e}"),
            }
        }
    });
}
