//! Installing a build of the branch tree (requirements.md #96 契約6・契約8 の 3).
//!
//! The order keeps a cancelled install from leaving anything behind:
//! download → verify (DMG and the app in it: signature, notarization, Bundle ID,
//! build name) → copy the app into the attempt folder and verify the copy →
//! unmount and delete the DMG → the quit gate (running terminals, unsaved
//! documents of every window) → the windows' snapshots into the restore file →
//! start the helper → quit. The helper is Vellis's own executable run with the
//! hidden [`INSTALL_HELPER_FLAG`]: in a session of its own (`setsid`), it waits
//! for Vellis to end (EOF on the pipe at fd 3), moves the old app aside, puts the
//! new one in, verifies it, puts the old one back on any failure, and opens
//! `/Applications/vellis.app` again.
//!
//! The Mac's own tools run by absolute path; no shell is involved.

use std::cell::RefCell;
use std::collections::HashMap;
use std::os::unix::process::CommandExt;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, ExitCode, Stdio};
use std::time::{Duration, Instant};

use super::{installed_identity, parse_build_info, InstalledBuild, VELLIS_BUNDLE_ID};

pub const INSTALL_HELPER_FLAG: &str = "--install-helper";
/// The only place an install goes (契約6 の 6).
pub const INSTALL_DEST: &str = "/Applications/vellis.app";
/// `~/Library/Caches/com.tetsuo.vellis/install/<attempt>/`.
pub const INSTALL_ATTEMPTS_DIR: &str = "install";
/// How long the helper waits for Vellis to quit (判断 17).
pub const INSTALL_HELPER_WAIT: Duration = Duration::from_secs(60);
/// How long the quit gate waits for every window's answer (契約6 の 3・判断 23).
pub const INSTALL_GATE_WAIT: Duration = Duration::from_secs(300);
/// `install-helper.log` is cut back to its newest lines past this size (判断 24).
pub const INSTALL_HELPER_LOG_MAX_BYTES: u64 = 256 * 1024;
/// `~/.config/vellis/install-restore.json` (契約6 の 5).
pub const RESTORE_FILE_NAME: &str = "install-restore.json";
pub const RESTORE_TTL_SECS: i64 = 600;
/// `~/.config/vellis/install-notice.txt`: the line the next launch shows when the helper failed.
pub const INSTALL_NOTICE_FILE_NAME: &str = "install-notice.txt";
pub const INSTALL_PERMISSION_MESSAGE: &str =
    "Vellis could not replace /Applications/vellis.app. Allow App Management for Vellis in System Settings and try again.";
pub const BRANCHES_INSTALL_PROGRESS_EVENT: &str = "branches_install_progress";
pub const BRANCHES_INSTALL_GATE_EVENT: &str = "branches_install_gate";

const CODESIGN: &str = "/usr/bin/codesign";
const SPCTL: &str = "/usr/sbin/spctl";
const HDIUTIL: &str = "/usr/bin/hdiutil";
const DITTO: &str = "/usr/bin/ditto";
const OPEN: &str = "/usr/bin/open";
const BUNDLE_DIR_NAME: &str = "com.tetsuo.vellis";

pub fn install_failed_message(identity: &str, reason: &str) -> String {
    format!("Could not install {identity}: {reason}")
}

/// The line left for the next launch when the helper refused the plan it read
/// (契約6 の 6・判断 29): the ordinary failure line when the plan names the
/// build, otherwise the same line with "this build" for the name.
pub fn helper_plan_refused_line(expected_identity: Option<&str>, reason: &str) -> String {
    install_failed_message(expected_identity.unwrap_or("this build"), reason)
}

// ---------------------------------------------------------------------------
// Attempt folders
// ---------------------------------------------------------------------------

pub fn attempts_dir(cache_dir: &Path) -> PathBuf {
    cache_dir.join(BUNDLE_DIR_NAME).join(INSTALL_ATTEMPTS_DIR)
}

pub fn attempt_dir_name(now: i64, pid: u32) -> String {
    format!("{now}-{pid}")
}

/// Removes everything in `attempts` but `keep`. A missing folder is 0.
pub fn purge_old_attempts(attempts: &Path, keep: Option<&Path>) -> usize {
    let Ok(entries) = std::fs::read_dir(attempts) else {
        return 0;
    };
    let mut removed = 0;
    for entry in entries.flatten() {
        let path = entry.path();
        if keep.is_some_and(|k| k == path) {
            continue;
        }
        let gone = match entry.file_type() {
            Ok(t) if t.is_dir() => std::fs::remove_dir_all(&path).is_ok(),
            _ => std::fs::remove_file(&path).is_ok(),
        };
        if gone {
            removed += 1;
        }
    }
    removed
}

// ---------------------------------------------------------------------------
// Verification (契約6 の 2・契約8 の 3)
// ---------------------------------------------------------------------------

fn path_arg(path: &Path) -> String {
    path.display().to_string()
}

pub fn codesign_verify_args(path: &Path) -> Vec<String> {
    vec!["--verify".into(), "--deep".into(), "--strict".into(), "--verbose=2".into(), path_arg(path)]
}

pub fn spctl_assess_dmg_args(path: &Path) -> Vec<String> {
    vec!["-a".into(), "-t".into(), "open".into(), "--context".into(), "context:primary-signature".into(), "-v".into(), path_arg(path)]
}

pub fn spctl_assess_app_args(path: &Path) -> Vec<String> {
    vec!["-a".into(), "-t".into(), "exec".into(), "-vv".into(), path_arg(path)]
}

pub fn hdiutil_attach_args(dmg: &Path, mountpoint: &Path) -> Vec<String> {
    vec!["attach".into(), "-readonly".into(), "-nobrowse".into(), "-mountpoint".into(), path_arg(mountpoint), path_arg(dmg)]
}

pub fn hdiutil_detach_args(mountpoint: &Path) -> Vec<String> {
    vec!["detach".into(), path_arg(mountpoint)]
}

/// The `<string>` after `<key>{key}</key>` of an XML property list.
fn read_plist_string(info_plist: &Path, key: &str) -> Option<String> {
    let text = std::fs::read_to_string(info_plist).ok()?;
    let marker = format!("<key>{key}</key>");
    let after = &text[text.find(&marker)? + marker.len()..];
    let start = after.find("<string>")?;
    // The value must be the very next element.
    if !after[..start].trim().is_empty() {
        return None;
    }
    let value = &after[start + "<string>".len()..];
    let end = value.find("</string>")?;
    let value = value[..end].trim();
    (!value.is_empty()).then(|| value.to_string())
}

pub fn read_bundle_id(info_plist: &Path) -> Option<String> {
    read_plist_string(info_plist, "CFBundleIdentifier")
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VerifyInputs {
    pub codesign_dmg: Result<(), String>,
    pub spctl_dmg: Result<(), String>,
    pub codesign_app: Result<(), String>,
    pub spctl_app: Result<(), String>,
    pub bundle_id: Option<String>,
    pub build: Option<InstalledBuild>,
}

/// Every check passed, the Bundle ID is Vellis's and the build is the one chosen.
pub fn judge_verification(v: &VerifyInputs, expected_identity: &str) -> Result<(), String> {
    judge_signatures([&v.codesign_dmg, &v.spctl_dmg, &v.codesign_app, &v.spctl_app])?;
    judge_bundle_id(v.bundle_id.as_deref())?;
    judge_build(v.build.as_ref(), expected_identity)
}

/// The DMG's and the app's signature and Gatekeeper, in that order.
fn judge_signatures(results: [&Result<(), String>; 4]) -> Result<(), String> {
    let names = ["the DMG's signature", "Gatekeeper on the DMG", "the app's signature", "Gatekeeper on the app"];
    for (what, result) in names.into_iter().zip(results) {
        if let Err(e) = result {
            return Err(format!("{what} was rejected ({e})"));
        }
    }
    Ok(())
}

fn judge_bundle_id(bundle_id: Option<&str>) -> Result<(), String> {
    match bundle_id {
        Some(VELLIS_BUNDLE_ID) => Ok(()),
        Some(other) => Err(format!("the app is {other}, not Vellis")),
        None => Err("the app has no bundle identifier".to_string()),
    }
}

fn judge_build(build: Option<&InstalledBuild>, expected_identity: &str) -> Result<(), String> {
    let Some(build) = build else {
        return Err("the app did not report its build".to_string());
    };
    let identity = installed_identity(build);
    if identity != expected_identity {
        return Err(format!("the DMG holds {identity}, not {expected_identity}"));
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Team ID (契約8 の 3・判断 20)
// ---------------------------------------------------------------------------

/// `codesign -dv <path>`: the signature's details (on stderr), `TeamIdentifier=` among them.
pub fn codesign_display_args(path: &Path) -> Vec<String> {
    vec!["-dv".into(), path_arg(path)]
}

/// The `TeamIdentifier=<id>` line of `codesign -dv`. `None` for `not set` (ad hoc, unsigned) or no line.
pub fn parse_team_id(codesign_dv_output: &str) -> Option<String> {
    codesign_dv_output.lines().find_map(|line| {
        let id = line.trim().strip_prefix("TeamIdentifier=")?.trim();
        (!id.is_empty() && id != "not set").then(|| id.to_string())
    })
}

/// Both Team IDs are there, not empty and the same. A Vellis without one of its own installs nothing.
pub fn judge_team_id(running: Option<&str>, app: Option<&str>) -> Result<(), String> {
    let app = app.map(str::trim).filter(|id| !id.is_empty());
    let running = running.map(str::trim).filter(|id| !id.is_empty());
    match (running, app) {
        (_, None) => Err("the app is not signed by a team".to_string()),
        (None, Some(app)) => Err(format!("the app is signed by team {app}, and this Vellis is not signed by a team")),
        (Some(running), Some(app)) if running == app => Ok(()),
        (Some(running), Some(app)) => Err(format!("the app is signed by team {app}, not {running}")),
    }
}

/// The Team ID of the `codesign -dv` of `path` (`None` when it is not signed by a team).
fn team_id_of(path: &Path) -> Option<String> {
    let out = Command::new(CODESIGN)
        .args(codesign_display_args(path))
        .stdin(Stdio::null())
        .output()
        .ok()?;
    let mut text = String::from_utf8_lossy(&out.stderr).into_owned();
    text.push('\n');
    text.push_str(&String::from_utf8_lossy(&out.stdout));
    parse_team_id(&text)
}

/// The `.app` that holds `exe` (`…/X.app/Contents/MacOS/exe`), or `exe` itself.
fn bundle_of(exe: &Path) -> PathBuf {
    exe.ancestors()
        .find(|p| p.extension().is_some_and(|x| x == "app"))
        .map(Path::to_path_buf)
        .unwrap_or_else(|| exe.to_path_buf())
}

/// The Team ID of the running Vellis, read once (its own bundle's `codesign -dv`).
pub fn running_team_id() -> Option<String> {
    static TEAM: std::sync::OnceLock<Option<String>> = std::sync::OnceLock::new();
    TEAM.get_or_init(|| std::env::current_exe().ok().and_then(|exe| team_id_of(&bundle_of(&exe)))).clone()
}

// ---------------------------------------------------------------------------
// The checked verification (契約8 の 3・判断 21)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SignatureChecks {
    pub codesign_dmg: Result<(), String>,
    pub spctl_dmg: Result<(), String>,
    pub codesign_app: Result<(), String>,
    pub spctl_app: Result<(), String>,
    /// `parse_team_id` of the app's `codesign -dv`.
    pub team_id: Option<String>,
}

/// Signature and Gatekeeper (DMG and app), the Bundle ID and the Team ID first;
/// only when all of them pass does the app's executable run (`--print-build-info`)
/// to compare the build with the one chosen.
pub fn verify_app_checked(app: &Path, checks: &SignatureChecks, running_team_id: Option<&str>, expected_identity: &str) -> Result<(), String> {
    judge_signatures([&checks.codesign_dmg, &checks.spctl_dmg, &checks.codesign_app, &checks.spctl_app])?;
    judge_bundle_id(read_bundle_id(&app.join("Contents").join("Info.plist")).as_deref())?;
    judge_team_id(running_team_id, checks.team_id.as_deref())?;
    judge_build(read_build_info(app).as_ref(), expected_identity)
}

fn run_tool(program: &str, args: &[String]) -> Result<(), String> {
    let out = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("{program} could not run: {e}"))?;
    if out.status.success() {
        Ok(())
    } else {
        let text = String::from_utf8_lossy(&out.stderr);
        let line = text.lines().map(str::trim).rfind(|l| !l.is_empty()).unwrap_or_default();
        Err(if line.is_empty() { format!("{program} exited with {}", out.status) } else { line.to_string() })
    }
}

/// `<app>/Contents/MacOS/<executable> --print-build-info`.
pub fn read_build_info(app: &Path) -> Option<InstalledBuild> {
    let info = app.join("Contents").join("Info.plist");
    let exe = read_plist_string(&info, "CFBundleExecutable").unwrap_or_else(|| "vellis".to_string());
    if exe.contains('/') {
        return None;
    }
    let out = Command::new(app.join("Contents").join("MacOS").join(exe))
        .arg("--print-build-info")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()
        .filter(|o| o.status.success())?;
    parse_build_info(&String::from_utf8_lossy(&out.stdout))
}

/// The identity of the app at `app` (`None` when it is not there or does not answer).
pub fn installed_build_at(app: &Path) -> Option<InstalledBuild> {
    if !app.is_dir() {
        return None;
    }
    read_build_info(app)
}

/// The app's signature checks (the DMG's were done before it was opened). Nothing of the app runs.
fn app_signature_checks(app: &Path) -> SignatureChecks {
    SignatureChecks {
        codesign_dmg: Ok(()),
        spctl_dmg: Ok(()),
        codesign_app: run_tool(CODESIGN, &codesign_verify_args(app)),
        spctl_app: run_tool(SPCTL, &spctl_assess_app_args(app)),
        team_id: team_id_of(app),
    }
}

/// The app at `app` as it is now, checked against `running_team_id`.
fn verify_app_with_team(app: &Path, running_team_id: Option<&str>, expected_identity: &str) -> Result<(), String> {
    verify_app_checked(app, &app_signature_checks(app), running_team_id, expected_identity)
}

/// The installed (or staged) app as it is now: signature, Gatekeeper, Bundle ID,
/// Team ID (the running Vellis's), then the build.
pub fn verify_app(app: &Path, expected_identity: &str) -> Result<(), String> {
    verify_app_checked(app, &app_signature_checks(app), running_team_id().as_deref(), expected_identity)
}

/// Verifies the DMG and the app in it, copies the app to `<attempt>/stage/vellis.app`,
/// verifies the copy, then unmounts and deletes the DMG. Returns the staged app.
pub fn stage_from_dmg(dmg: &Path, attempt: &Path, expected_identity: &str) -> Result<PathBuf, String> {
    let codesign_dmg = run_tool(CODESIGN, &codesign_verify_args(dmg));
    let spctl_dmg = run_tool(SPCTL, &spctl_assess_dmg_args(dmg));
    // Refuse early: nothing is mounted from a DMG that is not ours.
    if let Err(e) = codesign_dmg.as_ref().and(spctl_dmg.as_ref()) {
        return Err(format!("the DMG was rejected ({e})"));
    }
    let mountpoint = attempt.join("mnt");
    std::fs::create_dir_all(&mountpoint).map_err(|e| format!("could not make {}: {e}", mountpoint.display()))?;
    run_tool(HDIUTIL, &hdiutil_attach_args(dmg, &mountpoint)).map_err(|e| format!("could not open the DMG ({e})"))?;
    let staged = attempt.join("stage").join("vellis.app");
    let result = (|| {
        let app = std::fs::read_dir(&mountpoint)
            .map_err(|e| format!("could not read the DMG ({e})"))?
            .flatten()
            .map(|e| e.path())
            .find(|p| p.extension().is_some_and(|x| x == "app") && p.symlink_metadata().is_ok_and(|m| m.is_dir()))
            .ok_or_else(|| "the DMG holds no app".to_string())?;
        verify_app(&app, expected_identity)?;
        if let Some(parent) = staged.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("could not make {}: {e}", parent.display()))?;
        }
        run_tool(DITTO, &[path_arg(&app), path_arg(&staged)]).map_err(|e| format!("could not copy the app ({e})"))?;
        verify_app(&staged, expected_identity)
    })();
    let detach = hdiutil_detach_args(&mountpoint);
    if run_tool(HDIUTIL, &detach).is_err() {
        let mut force = detach.clone();
        force.push("-force".into());
        let _ = run_tool(HDIUTIL, &force);
    }
    let _ = std::fs::remove_dir(&mountpoint);
    let _ = std::fs::remove_file(dmg);
    result.map(|()| staged)
}

// ---------------------------------------------------------------------------
// Replacing (契約6 の 4)
// ---------------------------------------------------------------------------

#[derive(Debug, PartialEq, Eq)]
pub enum ReplaceError {
    /// The old app could not be moved aside (nothing changed).
    Backup(String),
    /// The new app could not be put in (the old one is back).
    Install(String),
    /// The new app failed its checks (the old one is back).
    Verify(String),
    /// Another failure after which the old app is back.
    Restored(String),
    /// The old app could not be put back: it stays in the backup folder.
    NotRestored(String),
}

impl ReplaceError {
    pub fn reason(&self) -> &str {
        match self {
            ReplaceError::Backup(r)
            | ReplaceError::Install(r)
            | ReplaceError::Verify(r)
            | ReplaceError::Restored(r)
            | ReplaceError::NotRestored(r) => r,
        }
    }
}

/// `rename`, or a copy and a removal when the two are on different volumes.
fn move_bundle(from: &Path, to: &Path) -> Result<(), String> {
    match std::fs::rename(from, to) {
        Ok(()) => Ok(()),
        Err(e) if e.raw_os_error() == Some(libc::EXDEV) => {
            run_tool(DITTO, &[path_arg(from), path_arg(to)])?;
            std::fs::remove_dir_all(from).map_err(|e| format!("could not remove {}: {e}", from.display()))
        }
        Err(e) => Err(format!("could not move {} to {}: {e}", from.display(), to.display())),
    }
}

/// Moves `dest` to `backup_dir/vellis.app` (when there is one), `staged` to
/// `dest`, and verifies `dest`. On a failure the new app goes back to
/// `staged` and the old one to `dest`.
pub fn replace_app(staged: &Path, dest: &Path, backup_dir: &Path, verify: &dyn Fn(&Path) -> Result<(), String>) -> Result<(), ReplaceError> {
    if !staged.is_dir() {
        return Err(ReplaceError::Install(format!("{} is not there", staged.display())));
    }
    let backup = backup_dir.join("vellis.app");
    let had_old = dest.symlink_metadata().is_ok();
    if had_old {
        std::fs::create_dir_all(backup_dir).map_err(|e| ReplaceError::Backup(format!("could not make {}: {e}", backup_dir.display())))?;
        if backup.symlink_metadata().is_ok() {
            std::fs::remove_dir_all(&backup).map_err(|e| ReplaceError::Backup(format!("could not clear {}: {e}", backup.display())))?;
        }
        move_bundle(dest, &backup).map_err(ReplaceError::Backup)?;
    }
    let restore_old = |why: String, make: fn(String) -> ReplaceError| -> ReplaceError {
        if !had_old {
            return make(why);
        }
        match move_bundle(&backup, dest) {
            Ok(()) => make(why),
            Err(e) => ReplaceError::NotRestored(format!("{why}; the old app could not be put back ({e}) and is in {}", backup.display())),
        }
    };
    if let Err(e) = move_bundle(staged, dest) {
        return Err(restore_old(e, ReplaceError::Install));
    }
    if let Err(e) = verify(dest) {
        if let Err(back) = move_bundle(dest, staged) {
            // The rejected app could not be taken out: remove it so the old one can go back.
            let _ = std::fs::remove_dir_all(dest);
            tracing::warn!("install: could not move the rejected app back: {back}");
        }
        return Err(restore_old(e, ReplaceError::Verify));
    }
    if had_old {
        let _ = std::fs::remove_dir_all(&backup);
    }
    Ok(())
}

pub fn install_helper_args(attempt: &Path) -> Vec<String> {
    vec![INSTALL_HELPER_FLAG.to_string(), path_arg(attempt)]
}

/// An error string that says the system refused (App Management, a folder we may not write).
pub fn is_permission_error(reason: &str) -> bool {
    reason.contains("(os error 1)") || reason.contains("(os error 13)")
}

// ---------------------------------------------------------------------------
// The helper (判断 17)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct HelperPlan {
    pub staged: PathBuf,
    pub dest: PathBuf,
    pub backup_dir: PathBuf,
    pub expected_identity: String,
    pub open_after: bool,
}

pub fn helper_plan_path(attempt: &Path) -> PathBuf {
    attempt.join("plan.json")
}

pub fn write_helper_plan(attempt: &Path, plan: &HelperPlan) -> Result<(), String> {
    let json = serde_json::to_string_pretty(plan).map_err(|e| format!("could not write the plan: {e}"))?;
    std::fs::write(helper_plan_path(attempt), json).map_err(|e| format!("could not write the plan: {e}"))
}

pub fn read_helper_plan(attempt: &Path) -> Result<HelperPlan, String> {
    let text = std::fs::read_to_string(helper_plan_path(attempt)).map_err(|e| format!("could not read the plan: {e}"))?;
    serde_json::from_str(&text).map_err(|e| format!("could not read the plan: {e}"))
}

pub struct HelperDeps<'a> {
    /// Waits for Vellis to end (EOF on fd 3) up to [`INSTALL_HELPER_WAIT`]; false when it did not.
    pub wait_for_exit: Box<dyn FnMut() -> bool + 'a>,
    /// Checks the app now at the destination.
    pub verify: Box<dyn FnMut(&Path) -> Result<(), String> + 'a>,
    /// Opens the app at the destination.
    pub open: Box<dyn FnMut(&Path) -> Result<(), String> + 'a>,
}

/// Wait; when Vellis did not quit, change nothing. Otherwise replace and
/// verify, then open the new app — or, when that failed and the old app is
/// back, open the old one, so Vellis does not stay gone.
pub fn run_helper_plan(plan: &HelperPlan, deps: &mut HelperDeps<'_>) -> Result<(), String> {
    if !(deps.wait_for_exit)() {
        return Err("Vellis did not quit in time; nothing was replaced".to_string());
    }
    let verify = RefCell::new(&mut deps.verify);
    let result = replace_app(&plan.staged, &plan.dest, &plan.backup_dir, &|p: &Path| (verify.borrow_mut())(p));
    match result {
        Ok(()) => {
            if plan.open_after {
                (deps.open)(&plan.dest)?;
            }
            Ok(())
        }
        Err(e) => {
            if plan.open_after && !matches!(e, ReplaceError::NotRestored(_)) && plan.dest.exists() {
                let _ = (deps.open)(&plan.dest);
            }
            Err(e.reason().to_string())
        }
    }
}

/// The helper's own check of the plan it read from disk (契約6 の 6・判断 22):
/// the destination is [`INSTALL_DEST`], and the staged app and the backup folder
/// are absolute, free of `..`, below `attempt` and reached without a symbolic
/// link from `attempt` down.
pub fn validate_helper_plan(plan: &HelperPlan, attempt: &Path) -> Result<(), String> {
    if !plan.dest.components().eq(Path::new(INSTALL_DEST).components()) {
        return Err(format!("the plan replaces {}, not {INSTALL_DEST}", plan.dest.display()));
    }
    if !attempt.is_absolute() || attempt.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err(format!("the attempt folder {} is not an absolute path", attempt.display()));
    }
    for (what, path) in [("app to install", &plan.staged), ("backup folder", &plan.backup_dir)] {
        if !path.is_absolute() || path.components().any(|c| matches!(c, Component::ParentDir)) {
            return Err(format!("the {what} {} is not an absolute path without `..`", path.display()));
        }
        let below = match path.strip_prefix(attempt) {
            Ok(rest) if rest.components().next().is_some() => rest,
            _ => return Err(format!("the {what} {} is not inside {}", path.display(), attempt.display())),
        };
        let mut at = attempt.to_path_buf();
        for part in below.components() {
            at.push(part);
            match at.symlink_metadata() {
                Ok(meta) if meta.file_type().is_symlink() => {
                    return Err(format!("the {what} {} goes through the link {}", path.display(), at.display()));
                }
                Ok(_) => {}
                // Not there yet (the backup folder): nothing further down can be a link.
                Err(_) => break,
            }
        }
    }
    Ok(())
}

/// [`validate_helper_plan`], then [`run_helper_plan`]. A refused plan waits for,
/// moves and opens nothing.
pub fn run_helper_checked(plan: &HelperPlan, attempt: &Path, deps: &mut HelperDeps<'_>) -> Result<(), String> {
    validate_helper_plan(plan, attempt)?;
    run_helper_plan(plan, deps)
}

pub fn open_app_args(dest: &Path) -> Vec<String> {
    vec![OPEN.to_string(), path_arg(dest)]
}

fn open_app(dest: &Path) -> Result<(), String> {
    let args = open_app_args(dest);
    run_tool(&args[0], &args[1..])
}

/// The read end of the pipe Vellis keeps open while it runs.
const PARENT_PIPE_FD: libc::c_int = 3;

/// EOF on fd 3 within `limit`: Vellis has ended.
fn wait_for_parent_exit(limit: Duration) -> bool {
    let started = Instant::now();
    let mut buf = [0u8; 64];
    loop {
        let left = limit.saturating_sub(started.elapsed());
        if left.is_zero() {
            return false;
        }
        let mut pfd = libc::pollfd { fd: PARENT_PIPE_FD, events: libc::POLLIN, revents: 0 };
        let ms = left.as_millis().min(i32::MAX as u128) as libc::c_int;
        // SAFETY: one valid pollfd on the stack.
        let ready = unsafe { libc::poll(&mut pfd, 1, ms) };
        if ready < 0 {
            if std::io::Error::last_os_error().kind() == std::io::ErrorKind::Interrupted {
                continue;
            }
            return false;
        }
        if ready == 0 {
            return false;
        }
        if pfd.revents & libc::POLLNVAL != 0 {
            return false;
        }
        // SAFETY: reading into a buffer we own.
        let n = unsafe { libc::read(PARENT_PIPE_FD, buf.as_mut_ptr().cast(), buf.len()) };
        if n == 0 {
            return true;
        }
        if n < 0 && std::io::Error::last_os_error().kind() != std::io::ErrorKind::Interrupted {
            return false;
        }
    }
}

/// `<cache>/com.tetsuo.vellis/install-helper.log`.
pub fn helper_log_path() -> Option<PathBuf> {
    dirs::cache_dir().map(|cache| cache.join(BUNDLE_DIR_NAME).join("install-helper.log"))
}

fn helper_log(line: &str) {
    if let Some(path) = helper_log_path() {
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
            use std::io::Write;
            let _ = writeln!(f, "{} {line}", chrono::Local::now().format("%Y-%m-%d %H:%M:%S"));
        }
    }
}

/// Past `max_bytes`, keeps only the newest whole lines that fit (judged at a
/// line boundary). A missing file or one within the limit is left alone (false).
pub fn trim_log(path: &Path, max_bytes: u64) -> bool {
    let Ok(meta) = std::fs::metadata(path) else { return false };
    if !meta.is_file() || meta.len() <= max_bytes {
        return false;
    }
    let Ok(bytes) = std::fs::read(path) else { return false };
    let limit = usize::try_from(max_bytes).unwrap_or(usize::MAX);
    let from = bytes.len().saturating_sub(limit);
    // The kept part starts right after a newline (or is empty when no line fits).
    let start = if from == 0 || bytes[from - 1] == b'\n' {
        from
    } else {
        bytes[from..].iter().position(|&b| b == b'\n').map_or(bytes.len(), |i| from + i + 1)
    };
    let tmp = path.with_extension("log.tmp");
    if std::fs::write(&tmp, &bytes[start..]).is_err() {
        let _ = std::fs::remove_file(&tmp);
        return false;
    }
    if std::fs::rename(&tmp, path).is_err() {
        let _ = std::fs::remove_file(&tmp);
        return false;
    }
    true
}

/// The entry of `vellis --install-helper <attempt>`: reads the plan, runs it with
/// the real waits and checks, leaves a line for the next launch when it failed,
/// and removes the attempt folder.
pub fn run_helper(attempt: &Path) -> ExitCode {
    let plan = read_helper_plan(attempt).map_err(|e| (None, e)).and_then(|plan| {
        let identity = plan.expected_identity.clone();
        validate_helper_plan(&plan, attempt).map(|()| plan).map_err(|e| (Some(identity), e))
    });
    let mut plan = match plan {
        Ok(plan) => plan,
        Err((expected, e)) => {
            // 契約6 の 6: a plan that is not ours changes nothing and starts no app,
            // but the next launch still says in one line that the install failed (判断 29).
            helper_log(&format!("install helper: {e}"));
            if let Some(path) = install_notice_path() {
                let _ = write_install_notice(&path, &helper_plan_refused_line(expected.as_deref(), &e));
            }
            // Nothing was replaced: the windows come back with the app that is still installed.
            if expected.is_some() {
                if let Some(old) = installed_build_at(Path::new(INSTALL_DEST)) {
                    restore_file_for_build(&installed_identity(&old));
                }
            }
            let _ = std::fs::remove_dir_all(attempt);
            return ExitCode::FAILURE;
        }
    };
    // Read before the replacement: the running Vellis may be the app that is moved aside.
    let team = running_team_id();
    let old_identity = installed_build_at(&plan.dest).map(|b| installed_identity(&b));
    let open_after = plan.open_after;
    // Open here, after the notice is written, so the next launch sees it.
    plan.open_after = false;
    let expected = plan.expected_identity.clone();
    let mut deps = HelperDeps {
        wait_for_exit: Box::new(|| wait_for_parent_exit(INSTALL_HELPER_WAIT)),
        verify: Box::new(|p: &Path| verify_app_with_team(p, team.as_deref(), &expected)),
        open: Box::new(open_app),
    };
    let result = run_helper_checked(&plan, attempt, &mut deps);
    let code = match &result {
        Ok(()) => {
            helper_log(&format!("installed {expected}"));
            if open_after {
                if let Err(e) = open_app(&plan.dest) {
                    helper_log(&format!("could not open {}: {e}", plan.dest.display()));
                }
            }
            ExitCode::SUCCESS
        }
        Err(reason) => {
            helper_log(&format!("could not install {expected}: {reason}"));
            let line = if is_permission_error(reason) {
                INSTALL_PERMISSION_MESSAGE.to_string()
            } else {
                install_failed_message(&expected, reason)
            };
            if let Some(path) = install_notice_path() {
                let _ = write_install_notice(&path, &line);
            }
            // The old app comes back: it restores the windows when it reads the file.
            if let Some(old) = old_identity.as_deref() {
                restore_file_for_build(old);
            }
            let vellis_quit = !reason.starts_with("Vellis did not quit");
            if open_after && vellis_quit && plan.dest.exists() {
                let _ = open_app(&plan.dest);
            }
            ExitCode::FAILURE
        }
    };
    let _ = std::fs::remove_dir_all(attempt);
    code
}

/// Points the restore file Vellis wrote at `build` (the app still or again at
/// the destination), so that app restores the windows when it reads the file.
fn restore_file_for_build(build: &str) {
    let Some(path) = restore_file_path() else { return };
    let Ok(text) = std::fs::read_to_string(&path) else { return };
    if let Ok(mut file) = serde_json::from_str::<RestoreFile>(&text) {
        file.build = build.to_string();
        let _ = write_restore_file(&path, &file);
    }
}

/// Starts `exe --install-helper <attempt>` in a session of its own, with the
/// read end of a pipe at fd 3. The write end stays open (and is not inherited
/// by anything else) until Vellis ends, which the helper sees as EOF.
pub fn spawn_helper(exe: &Path, attempt: &Path) -> Result<(), String> {
    let mut fds = [0 as libc::c_int; 2];
    // SAFETY: a two-int array for pipe(2).
    if unsafe { libc::pipe(fds.as_mut_ptr()) } != 0 {
        return Err(format!("could not make a pipe: {}", std::io::Error::last_os_error()));
    }
    let (read_fd, write_fd) = (fds[0], fds[1]);
    for fd in fds {
        // SAFETY: fcntl on descriptors we just made.
        unsafe {
            libc::fcntl(fd, libc::F_SETFD, libc::FD_CLOEXEC);
        }
    }
    let mut cmd = Command::new(exe);
    cmd.args(install_helper_args(attempt))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .current_dir("/");
    // SAFETY: only async-signal-safe calls between fork and exec.
    unsafe {
        cmd.pre_exec(move || {
            if libc::setsid() == -1 {
                return Err(std::io::Error::last_os_error());
            }
            if read_fd == PARENT_PIPE_FD {
                if libc::fcntl(read_fd, libc::F_SETFD, 0) == -1 {
                    return Err(std::io::Error::last_os_error());
                }
            } else if libc::dup2(read_fd, PARENT_PIPE_FD) == -1 {
                return Err(std::io::Error::last_os_error());
            }
            Ok(())
        });
    }
    let spawned = cmd.spawn();
    // SAFETY: closing our copy of the read end.
    unsafe {
        libc::close(read_fd);
    }
    match spawned {
        Ok(_child) => {
            // The write end is never closed: the process's end closes it.
            HELPER_PIPE.store(write_fd, std::sync::atomic::Ordering::SeqCst);
            Ok(())
        }
        Err(e) => {
            // SAFETY: closing the write end we made.
            unsafe {
                libc::close(write_fd);
            }
            Err(format!("could not start the installer: {e}"))
        }
    }
}

/// The pipe's write end, kept for the life of the process.
static HELPER_PIPE: std::sync::atomic::AtomicI32 = std::sync::atomic::AtomicI32::new(-1);

// ---------------------------------------------------------------------------
// The restore file (契約6 の 5)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowSnapshot {
    pub label: String,
    pub workspace: Option<String>,
    pub reload_state: Option<String>,
    pub position: Option<(i32, i32)>,
    pub size: Option<(u32, u32)>,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreFile {
    pub version: u32,
    pub expires_at: i64,
    pub build: String,
    pub windows: Vec<WindowSnapshot>,
}

/// `$XDG_CONFIG_HOME/vellis` or `~/.config/vellis` (where settings.json lives).
fn config_dir() -> Option<PathBuf> {
    match std::env::var("XDG_CONFIG_HOME") {
        Ok(xdg) if !xdg.is_empty() => Some(PathBuf::from(xdg).join("vellis")),
        _ => dirs::home_dir().map(|h| h.join(".config").join("vellis")),
    }
}

pub fn restore_file_path() -> Option<PathBuf> {
    config_dir().map(|d| d.join(RESTORE_FILE_NAME))
}

pub fn install_notice_path() -> Option<PathBuf> {
    config_dir().map(|d| d.join(INSTALL_NOTICE_FILE_NAME))
}

fn write_atomically(path: &Path, body: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("could not make {}: {e}", parent.display()))?;
    }
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, body).map_err(|e| format!("could not write {}: {e}", tmp.display()))?;
    std::fs::rename(&tmp, path).map_err(|e| format!("could not write {}: {e}", path.display()))
}

pub fn write_restore_file(path: &Path, file: &RestoreFile) -> Result<(), String> {
    let json = serde_json::to_string(file).map_err(|e| format!("could not write the restore file: {e}"))?;
    write_atomically(path, &json)
}

/// Reads the file once and removes it. `None` when it is missing, broken,
/// expired (`now >= expiresAt`) or for another build (判断 18).
pub fn take_restore_file(path: &Path, now: i64, installed_identity: &str) -> Option<RestoreFile> {
    let text = std::fs::read_to_string(path).ok()?;
    let _ = std::fs::remove_file(path);
    let file: RestoreFile = serde_json::from_str(&text).ok()?;
    if file.version != 1 || now >= file.expires_at || file.build != installed_identity {
        return None;
    }
    Some(file)
}

pub fn write_install_notice(path: &Path, line: &str) -> Result<(), String> {
    write_atomically(path, line)
}

/// The helper's line about a failed install, once.
pub fn take_install_notice(path: &Path) -> Option<String> {
    let text = std::fs::read_to_string(path).ok()?;
    let _ = std::fs::remove_file(path);
    let line = text.lines().next().unwrap_or_default().trim().to_string();
    (!line.is_empty()).then_some(line)
}

// ---------------------------------------------------------------------------
// The quit gate (契約6 の 3)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GateOutcome {
    Waiting,
    Proceed(Vec<WindowSnapshot>),
    Cancelled,
}

/// Every window's answer about its unsaved documents.
#[derive(Debug)]
pub struct InstallGate {
    attempt: String,
    windows: Vec<String>,
    answers: HashMap<String, Option<WindowSnapshot>>,
    cancelled: bool,
}

impl InstallGate {
    pub fn new(attempt: String, windows: &[String]) -> Self {
        Self { attempt, windows: windows.to_vec(), answers: HashMap::new(), cancelled: false }
    }

    pub fn attempt(&self) -> &str {
        &self.attempt
    }

    fn outcome(&self) -> GateOutcome {
        if self.cancelled {
            return GateOutcome::Cancelled;
        }
        if self.windows.is_empty() || self.answers.len() < self.windows.len() {
            return GateOutcome::Waiting;
        }
        GateOutcome::Proceed(self.windows.iter().filter_map(|w| self.answers.get(w).cloned().flatten()).collect())
    }

    /// An unknown window and a second answer are ignored. One `false` cancels;
    /// every window `true` proceeds with their snapshots in window order.
    pub fn answer(&mut self, label: &str, proceed: bool, snapshot: Option<WindowSnapshot>) -> GateOutcome {
        if self.cancelled || !self.windows.iter().any(|w| w == label) || self.answers.contains_key(label) {
            return self.outcome();
        }
        if !proceed {
            self.cancelled = true;
            return GateOutcome::Cancelled;
        }
        self.answers.insert(label.to_string(), snapshot);
        self.outcome()
    }

    /// A window closed while it was asked: nothing of it to keep or lose.
    pub fn window_gone(&mut self, label: &str) -> GateOutcome {
        self.answer(label, true, None)
    }
}

/// The gate's outcome within `limit`. Past it, or when the gate was dropped,
/// the install is cancelled (契約6 の 3・判断 23).
pub async fn wait_for_gate(rx: tokio::sync::oneshot::Receiver<GateOutcome>, limit: Duration) -> GateOutcome {
    match tokio::time::timeout(limit, rx).await {
        Ok(Ok(outcome)) => outcome,
        _ => GateOutcome::Cancelled,
    }
}
