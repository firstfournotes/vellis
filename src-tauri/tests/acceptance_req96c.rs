//! 要件96 段階1 の受け入れテスト — 入れ替え(AC-96-9)と gh の呼び方(AC-96-6・10)。
//!
//! `/Applications` には触れない。偽の app の束(`Contents/Info.plist` と `Contents/MacOS/vellis` の代わりのスクリプト)を一時の
//! フォルダに作り、`replace_app(staged, dest, backup_dir, verify)` の退避・入れ替え・失敗したら戻すを確かめる。codesign / spctl /
//! hdiutil は呼ばない(結果は `VerifyInputs` に注入)。gh は「引数を記録して決まった JSON を返す」偽の実行ファイル。
//!
//! ## 判断の記録(test-writer 2026-12-06)
//! - 17. 別のプロセスは Vellis の終了(pipe の EOF)を `INSTALL_HELPER_WAIT` まで待ち、**待ちきれなければ入れ替えずに失敗で終わる**
//!   (動いている app を入れ替えない方を取る)。入れ替えの手順は `run_helper_plan(plan, deps)` に閉じ、待つ・確かめる・開くは
//!   `HelperDeps` の閉包で注入する(`run_helper(dir)` は plan.json を読んで本物の deps で呼ぶ入口)
//! - 18. 控えのファイルは 1 回だけ読む: 期限切れ・版違い・壊れていても読んだら消す(`take_restore_file`)
//! - 19. `replace_app` は退避を戻せないときだけ退避を残して `NotRestored`(利用者が手で戻せるように)。それ以外は退避を消す

use std::cell::RefCell;
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::rc::Rc;

use vellis_lib::branches::install::{
    attempt_dir_name, attempts_dir, codesign_verify_args, hdiutil_attach_args, hdiutil_detach_args, helper_plan_path,
    install_failed_message, install_helper_args, judge_verification, open_app_args, purge_old_attempts, read_bundle_id,
    read_helper_plan, replace_app, run_helper_plan, spctl_assess_app_args, spctl_assess_dmg_args, take_restore_file,
    write_helper_plan, write_restore_file, GateOutcome, HelperDeps, HelperPlan, InstallGate, ReplaceError, RestoreFile,
    VerifyInputs, WindowSnapshot, BRANCHES_INSTALL_GATE_EVENT, BRANCHES_INSTALL_PROGRESS_EVENT, INSTALL_ATTEMPTS_DIR,
    INSTALL_DEST, INSTALL_HELPER_FLAG, INSTALL_HELPER_WAIT, INSTALL_PERMISSION_MESSAGE, RESTORE_FILE_NAME, RESTORE_TTL_SECS,
};
use vellis_lib::branches::{GhClient, InstalledBuild, VELLIS_BUNDLE_ID};

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

fn tmp() -> tempfile::TempDir {
    tempfile::Builder::new().prefix("vellis-req96c-").tempdir().unwrap()
}

/// 偽の app の束: Info.plist(CFBundleIdentifier)と、`--print-build-info` に 1 行の JSON を返す実行ファイルの代わり。
fn fake_bundle(at: &Path, bundle_id: &str, build_name: &str, version: &str, channel: &str) {
    std::fs::create_dir_all(at.join("Contents/MacOS")).unwrap();
    std::fs::create_dir_all(at.join("Contents/Resources")).unwrap();
    std::fs::write(
        at.join("Contents/Info.plist"),
        format!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n<plist version=\"1.0\">\n<dict>\n\t<key>CFBundleName</key>\n\t<string>vellis</string>\n\t<key>CFBundleIdentifier</key>\n\t<string>{bundle_id}</string>\n\t<key>CFBundleShortVersionString</key>\n\t<string>{version}</string>\n</dict>\n</plist>\n"
        ),
    )
    .unwrap();
    let json = format!(r#"{{"version":"{version}","buildNumber":"0","buildTime":"t","buildName":"{build_name}","channel":"{channel}","flags":{{}}}}"#);
    write_executable(&at.join("Contents/MacOS/vellis"), &format!("#!/bin/sh\nif [ \"$1\" = \"--print-build-info\" ]; then printf '%s\\n' '{json}'; exit 0; fi\nexit 1\n"));
    std::fs::write(at.join("Contents/Resources/marker.txt"), build_name).unwrap();
}

fn write_executable(path: &Path, body: &str) {
    std::fs::write(path, body).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
}

fn marker_of(bundle: &Path) -> String {
    std::fs::read_to_string(bundle.join("Contents/Resources/marker.txt")).unwrap_or_default()
}

fn build(name: &str, version: &str, channel: &str) -> InstalledBuild {
    InstalledBuild { build_name: name.into(), version: version.into(), channel: channel.into() }
}

fn ok_inputs(identity: &str) -> VerifyInputs {
    VerifyInputs {
        codesign_dmg: Ok(()),
        spctl_dmg: Ok(()),
        codesign_app: Ok(()),
        spctl_app: Ok(()),
        bundle_id: Some(VELLIS_BUNDLE_ID.to_string()),
        build: Some(build(identity, "0.7.12", "preview")),
    }
}

fn snapshot(label: &str) -> WindowSnapshot {
    WindowSnapshot { label: label.into(), workspace: Some(format!("{{\"v\":1,\"label\":\"{label}\"}}")), reload_state: None, position: Some((10, 20)), size: Some((800, 600)) }
}

const DEV_NAME: &str = "dev-req-96-stage1 #3（2026-12-07 09:00 JST）";

// ---------------------------------------------------------------------------
// 定数・引数(契約6・契約8 の 3)
// ---------------------------------------------------------------------------

#[test]
fn ac96_9_constants_and_external_command_arguments_are_fixed() {
    assert_eq!(INSTALL_HELPER_FLAG, "--install-helper");
    assert_eq!(INSTALL_DEST, "/Applications/vellis.app");
    assert_eq!(INSTALL_ATTEMPTS_DIR, "install");
    assert_eq!(INSTALL_HELPER_WAIT, std::time::Duration::from_secs(60));
    assert_eq!(RESTORE_FILE_NAME, "install-restore.json");
    assert_eq!(RESTORE_TTL_SECS, 600);
    assert_eq!(BRANCHES_INSTALL_PROGRESS_EVENT, "branches_install_progress");
    assert_eq!(BRANCHES_INSTALL_GATE_EVENT, "branches_install_gate");
    assert_eq!(INSTALL_PERMISSION_MESSAGE, "Vellis could not replace /Applications/vellis.app. Allow App Management for Vellis in System Settings and try again.");
    assert_eq!(install_failed_message(DEV_NAME, "codesign failed"), format!("Could not install {DEV_NAME}: codesign failed"));
    assert!(install_failed_message("v0.7.11", "x").starts_with("Could not install v0.7.11: "));

    let dmg = Path::new("/tmp/attempt/vellis.dmg");
    let app = Path::new("/tmp/attempt/stage/vellis.app");
    assert_eq!(codesign_verify_args(dmg), ["--verify", "--deep", "--strict", "--verbose=2", "/tmp/attempt/vellis.dmg"]);
    assert_eq!(spctl_assess_dmg_args(dmg), ["-a", "-t", "open", "--context", "context:primary-signature", "-v", "/tmp/attempt/vellis.dmg"]);
    assert_eq!(spctl_assess_app_args(app), ["-a", "-t", "exec", "-vv", "/tmp/attempt/stage/vellis.app"]);
    assert_eq!(hdiutil_attach_args(dmg, Path::new("/tmp/attempt/mnt")), ["attach", "-readonly", "-nobrowse", "-mountpoint", "/tmp/attempt/mnt", "/tmp/attempt/vellis.dmg"]);
    assert_eq!(hdiutil_detach_args(Path::new("/tmp/attempt/mnt")), ["detach", "/tmp/attempt/mnt"]);
    assert_eq!(install_helper_args(Path::new("/tmp/attempt")), ["--install-helper", "/tmp/attempt"]);
    assert_eq!(open_app_args(Path::new(INSTALL_DEST)), ["/usr/bin/open", "/Applications/vellis.app"]);
    assert_eq!(attempts_dir(Path::new("/Users/t/Library/Caches")), PathBuf::from("/Users/t/Library/Caches/com.tetsuo.vellis/install"));
    assert_eq!(attempt_dir_name(1796535900, 4242), "1796535900-4242");
    assert_eq!(helper_plan_path(Path::new("/tmp/attempt")), PathBuf::from("/tmp/attempt/plan.json"));
}

#[test]
fn ac96_9_old_attempt_folders_are_purged_except_the_one_in_use() {
    let t = tmp();
    let attempts = t.path().join("com.tetsuo.vellis").join("install");
    assert_eq!(purge_old_attempts(&attempts, None), 0, "a missing folder is fine");
    for name in ["1-1", "2-2", "3-3"] {
        std::fs::create_dir_all(attempts.join(name).join("stage/vellis.app/Contents")).unwrap();
        std::fs::write(attempts.join(name).join("vellis.dmg"), b"x").unwrap();
    }
    std::fs::write(attempts.join("stray.txt"), b"x").unwrap();
    let keep = attempts.join("2-2");
    assert_eq!(purge_old_attempts(&attempts, Some(&keep)), 3, "two folders and the stray file");
    assert!(keep.join("vellis.dmg").exists());
    assert!(!attempts.join("1-1").exists() && !attempts.join("3-3").exists() && !attempts.join("stray.txt").exists());
    assert_eq!(purge_old_attempts(&attempts, None), 1);
    assert!(attempts.exists(), "the attempts folder itself stays");
    assert_eq!(std::fs::read_dir(&attempts).unwrap().count(), 0);
}

// ---------------------------------------------------------------------------
// 確かめ(契約6 の 2)— 結果は注入
// ---------------------------------------------------------------------------

#[test]
fn ac96_9_verification_passes_only_when_signature_gatekeeper_bundle_id_and_build_name_all_agree() {
    assert_eq!(judge_verification(&ok_inputs(DEV_NAME), DEV_NAME), Ok(()));
    let mut v = ok_inputs(DEV_NAME);
    v.codesign_dmg = Err("invalid signature".into());
    assert!(judge_verification(&v, DEV_NAME).unwrap_err().contains("invalid signature"));
    let mut v = ok_inputs(DEV_NAME);
    v.spctl_dmg = Err("rejected".into());
    assert!(judge_verification(&v, DEV_NAME).is_err());
    let mut v = ok_inputs(DEV_NAME);
    v.codesign_app = Err("modified".into());
    assert!(judge_verification(&v, DEV_NAME).is_err());
    let mut v = ok_inputs(DEV_NAME);
    v.spctl_app = Err("rejected".into());
    assert!(judge_verification(&v, DEV_NAME).is_err());
    let mut v = ok_inputs(DEV_NAME);
    v.bundle_id = Some("com.example.other".into());
    assert!(judge_verification(&v, DEV_NAME).unwrap_err().contains("com.example.other"), "another app signed by anyone is refused");
    let mut v = ok_inputs(DEV_NAME);
    v.bundle_id = None;
    assert!(judge_verification(&v, DEV_NAME).is_err());
    let mut v = ok_inputs(DEV_NAME);
    v.build = Some(build("dev-req-96-stage1 #2（2026-12-06 09:00 JST）", "0.7.12", "preview"));
    assert!(judge_verification(&v, DEV_NAME).is_err(), "the DMG holds a different build than the one chosen");
    let mut v = ok_inputs(DEV_NAME);
    v.build = None;
    assert!(judge_verification(&v, DEV_NAME).is_err(), "--print-build-info did not answer");
    // 公開版: buildName が空で version が合えばよい
    let mut v = ok_inputs("");
    v.build = Some(build("", "0.7.11", "release"));
    assert_eq!(judge_verification(&v, "v0.7.11"), Ok(()));
    v.build = Some(build("", "0.7.10", "release"));
    assert!(judge_verification(&v, "v0.7.11").is_err());
}

#[test]
fn ac96_9_the_bundle_id_is_read_from_info_plist() {
    let t = tmp();
    let app = t.path().join("vellis.app");
    fake_bundle(&app, VELLIS_BUNDLE_ID, DEV_NAME, "0.7.12", "preview");
    assert_eq!(read_bundle_id(&app.join("Contents/Info.plist")), Some(VELLIS_BUNDLE_ID.to_string()));
    let other = t.path().join("other.app");
    fake_bundle(&other, "com.example.other", "x", "1.0", "release");
    assert_eq!(read_bundle_id(&other.join("Contents/Info.plist")), Some("com.example.other".to_string()));
    assert_eq!(read_bundle_id(&t.path().join("missing.plist")), None);
    std::fs::write(t.path().join("broken.plist"), "<plist><dict><key>CFBundleName</key><string>x</string></dict></plist>").unwrap();
    assert_eq!(read_bundle_id(&t.path().join("broken.plist")), None, "no identifier key");
}

// ---------------------------------------------------------------------------
// 入れ替え(契約6 の 4)— 偽の束で
// ---------------------------------------------------------------------------

#[test]
fn ac96_9_replace_moves_the_old_app_aside_puts_the_new_one_in_and_removes_the_backup_on_success() {
    let t = tmp();
    let staged = t.path().join("attempt/stage/vellis.app");
    let dest = t.path().join("Applications/vellis.app");
    let backup = t.path().join("attempt/backup");
    fake_bundle(&staged, VELLIS_BUNDLE_ID, "new", "0.7.12", "preview");
    fake_bundle(&dest, VELLIS_BUNDLE_ID, "old", "0.7.11", "release");
    let seen = Rc::new(RefCell::new(Vec::<PathBuf>::new()));
    let seen2 = seen.clone();
    let verify = move |p: &Path| {
        seen2.borrow_mut().push(p.to_path_buf());
        assert_eq!(marker_of(p), "new", "verify sees the new bundle at the destination");
        Ok(())
    };
    assert_eq!(replace_app(&staged, &dest, &backup, &verify), Ok(()));
    assert_eq!(marker_of(&dest), "new");
    assert!(!staged.exists(), "moved, not copied");
    assert!(!backup.join("vellis.app").exists(), "the backup is removed after success");
    assert_eq!(seen.borrow().as_slice(), [dest.clone()], "verified exactly once, at the destination");
    assert!(dest.join("Contents/MacOS/vellis").exists());
}

#[test]
fn ac96_9_replace_works_when_nothing_is_installed_yet() {
    let t = tmp();
    let staged = t.path().join("attempt/stage/vellis.app");
    let dest = t.path().join("Applications/vellis.app");
    std::fs::create_dir_all(dest.parent().unwrap()).unwrap();
    let backup = t.path().join("attempt/backup");
    fake_bundle(&staged, VELLIS_BUNDLE_ID, "new", "0.7.12", "preview");
    assert_eq!(replace_app(&staged, &dest, &backup, &|_p: &Path| Ok(())), Ok(()));
    assert_eq!(marker_of(&dest), "new");
}

#[test]
fn ac96_9_replace_rolls_back_to_the_old_app_when_verification_fails() {
    let t = tmp();
    let staged = t.path().join("attempt/stage/vellis.app");
    let dest = t.path().join("Applications/vellis.app");
    let backup = t.path().join("attempt/backup");
    fake_bundle(&staged, VELLIS_BUNDLE_ID, "new", "0.7.12", "preview");
    fake_bundle(&dest, VELLIS_BUNDLE_ID, "old", "0.7.11", "release");
    let result = replace_app(&staged, &dest, &backup, &|_p: &Path| Err("signature does not match".to_string()));
    assert_eq!(result, Err(ReplaceError::Verify("signature does not match".to_string())));
    assert_eq!(marker_of(&dest), "old", "the old app is back");
    assert_eq!(marker_of(&staged), "new", "the rejected bundle is back in the attempt folder (removed with the attempt)");
    assert!(!backup.join("vellis.app").exists(), "nothing left in the backup");
}

#[test]
fn ac96_9_replace_fails_cleanly_when_the_new_bundle_is_missing_or_the_destination_cannot_be_written() {
    let t = tmp();
    let dest = t.path().join("Applications/vellis.app");
    let backup = t.path().join("attempt/backup");
    fake_bundle(&dest, VELLIS_BUNDLE_ID, "old", "0.7.11", "release");
    let missing = t.path().join("attempt/stage/vellis.app");
    let result = replace_app(&missing, &dest, &backup, &|_p: &Path| panic!("verify must not run when nothing was installed"));
    assert!(matches!(result, Err(ReplaceError::Install(_))), "{result:?}");
    assert_eq!(marker_of(&dest), "old", "the old app is back in place");
    assert!(!backup.join("vellis.app").exists());

    // 書けない置き場(読み取り専用のフォルダ)→ Install で失敗・古い app はそのまま
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let staged = t.path().join("attempt2/stage/vellis.app");
        fake_bundle(&staged, VELLIS_BUNDLE_ID, "new", "0.7.12", "preview");
        let ro_apps = t.path().join("ReadOnlyApplications");
        let ro_dest = ro_apps.join("vellis.app");
        fake_bundle(&ro_dest, VELLIS_BUNDLE_ID, "old", "0.7.11", "release");
        std::fs::set_permissions(&ro_apps, std::fs::Permissions::from_mode(0o555)).unwrap();
        let result = replace_app(&staged, &ro_dest, &t.path().join("attempt2/backup"), &|_p: &Path| Ok(()));
        std::fs::set_permissions(&ro_apps, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert!(matches!(result, Err(ReplaceError::Backup(_)) | Err(ReplaceError::Install(_))), "{result:?}");
        assert_eq!(marker_of(&ro_dest), "old");
        assert_eq!(marker_of(&staged), "new");
    }
}

// ---------------------------------------------------------------------------
// 別のプロセスの手順(契約6 の 4)— 待つ・確かめる・開くは注入
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq)]
enum Step {
    Wait,
    Verify(String),
    Open(PathBuf),
}

fn deps(log: Rc<RefCell<Vec<Step>>>, wait_result: bool, verify_result: Result<(), String>) -> HelperDeps<'static> {
    let l1 = log.clone();
    let l2 = log.clone();
    let l3 = log;
    HelperDeps {
        wait_for_exit: Box::new(move || {
            l1.borrow_mut().push(Step::Wait);
            wait_result
        }),
        verify: Box::new(move |p: &Path| {
            l2.borrow_mut().push(Step::Verify(marker_of(p)));
            verify_result.clone()
        }),
        open: Box::new(move |p: &Path| {
            l3.borrow_mut().push(Step::Open(p.to_path_buf()));
            Ok(())
        }),
    }
}

fn plan(t: &Path) -> HelperPlan {
    HelperPlan {
        staged: t.join("attempt/stage/vellis.app"),
        dest: t.join("Applications/vellis.app"),
        backup_dir: t.join("attempt/backup"),
        expected_identity: DEV_NAME.into(),
        open_after: true,
    }
}

#[test]
fn ac96_9_the_helper_waits_for_vellis_to_quit_then_replaces_verifies_and_opens() {
    let t = tmp();
    let p = plan(t.path());
    fake_bundle(&p.staged, VELLIS_BUNDLE_ID, "new", "0.7.12", "preview");
    fake_bundle(&p.dest, VELLIS_BUNDLE_ID, "old", "0.7.11", "release");
    let log = Rc::new(RefCell::new(Vec::new()));
    let mut d = deps(log.clone(), true, Ok(()));
    assert_eq!(run_helper_plan(&p, &mut d), Ok(()));
    assert_eq!(log.borrow().as_slice(), [Step::Wait, Step::Verify("new".into()), Step::Open(p.dest.clone())], "wait → replace+verify → open, in this order");
    assert_eq!(marker_of(&p.dest), "new");
}

#[test]
fn ac96_9_the_helper_does_not_replace_when_vellis_did_not_quit_in_time_or_when_verification_fails() {
    let t = tmp();
    let p = plan(t.path());
    fake_bundle(&p.staged, VELLIS_BUNDLE_ID, "new", "0.7.12", "preview");
    fake_bundle(&p.dest, VELLIS_BUNDLE_ID, "old", "0.7.11", "release");
    // 判断 17: 待ちきれない → 入れ替えない・開かない
    let log = Rc::new(RefCell::new(Vec::new()));
    let mut d = deps(log.clone(), false, Ok(()));
    let err = run_helper_plan(&p, &mut d).unwrap_err();
    assert!(err.to_lowercase().contains("quit") || err.to_lowercase().contains("time"), "{err}");
    assert_eq!(log.borrow().as_slice(), [Step::Wait]);
    assert_eq!(marker_of(&p.dest), "old");
    assert_eq!(marker_of(&p.staged), "new");
    // 確かめに失敗 → 戻す・古い方を開き直す(利用者の Vellis が消えたままにならない)
    let log = Rc::new(RefCell::new(Vec::new()));
    let mut d = deps(log.clone(), true, Err("bad signature".into()));
    let err = run_helper_plan(&p, &mut d).unwrap_err();
    assert!(err.contains("bad signature"), "{err}");
    assert_eq!(marker_of(&p.dest), "old");
    assert_eq!(log.borrow().as_slice(), [Step::Wait, Step::Verify("new".into()), Step::Open(p.dest.clone())], "the restored old app is opened again");
    // open_after=false なら開かない
    let mut p2 = plan(t.path());
    p2.open_after = false;
    let log = Rc::new(RefCell::new(Vec::new()));
    let mut d = deps(log.clone(), true, Ok(()));
    assert_eq!(run_helper_plan(&p2, &mut d), Ok(()));
    assert_eq!(log.borrow().as_slice(), [Step::Wait, Step::Verify("new".into())]);
}

#[test]
fn ac96_9_the_helper_plan_round_trips_through_the_attempt_folder() {
    let t = tmp();
    let attempt = t.path().join("attempt");
    std::fs::create_dir_all(&attempt).unwrap();
    let p = plan(t.path());
    write_helper_plan(&attempt, &p).unwrap();
    assert!(helper_plan_path(&attempt).exists());
    assert_eq!(read_helper_plan(&attempt).unwrap(), p);
    assert!(read_helper_plan(&t.path().join("nope")).is_err());
    std::fs::write(helper_plan_path(&attempt), "{broken").unwrap();
    assert!(read_helper_plan(&attempt).is_err());
}

// ---------------------------------------------------------------------------
// 控えのファイル(契約6 の 5)
// ---------------------------------------------------------------------------

#[test]
fn ac96_9_the_restore_file_is_used_once_only_for_the_installed_build_and_before_it_expires() {
    let t = tmp();
    let path = t.path().join(RESTORE_FILE_NAME);
    let file = RestoreFile { version: 1, expires_at: 1_000_600, build: DEV_NAME.into(), windows: vec![snapshot("main"), snapshot("vellis-2")] };
    write_restore_file(&path, &file).unwrap();
    assert!(path.exists());
    let json: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
    assert_eq!(json["expiresAt"], 1_000_600);
    assert_eq!(json["build"], DEV_NAME);
    assert_eq!(json["windows"][1]["label"], "vellis-2");
    assert_eq!(json["windows"][0]["reloadState"], serde_json::Value::Null);
    assert_eq!(take_restore_file(&path, 1_000_000, DEV_NAME), Some(file.clone()));
    assert!(!path.exists(), "判断 18: read once, then removed");
    assert_eq!(take_restore_file(&path, 1_000_000, DEV_NAME), None, "nothing left");

    // 期限切れ
    write_restore_file(&path, &file).unwrap();
    assert_eq!(take_restore_file(&path, 1_000_600, DEV_NAME), None, "now >= expiresAt");
    assert!(!path.exists(), "removed even when it is not used");
    write_restore_file(&path, &file).unwrap();
    assert!(take_restore_file(&path, 1_000_599, DEV_NAME).is_some());

    // 版違い(入れ替えに失敗して古い版が起動した)
    write_restore_file(&path, &file).unwrap();
    assert_eq!(take_restore_file(&path, 1_000_000, "v0.7.11"), None);
    assert!(!path.exists());

    // 壊れている
    std::fs::write(&path, "{not json").unwrap();
    assert_eq!(take_restore_file(&path, 1_000_000, DEV_NAME), None);
    assert!(!path.exists());
    // 無い
    assert_eq!(take_restore_file(&t.path().join("none.json"), 0, DEV_NAME), None);
}

// ---------------------------------------------------------------------------
// 終了の関門(契約6 の 3)
// ---------------------------------------------------------------------------

#[test]
fn ac96_9_the_gate_proceeds_only_when_every_window_answered_yes_and_a_single_no_cancels() {
    let mut gate = InstallGate::new("1-1".into(), &["main".into(), "vellis-2".into()]);
    assert_eq!(gate.attempt(), "1-1");
    assert_eq!(gate.answer("main", true, Some(snapshot("main"))), GateOutcome::Waiting);
    assert_eq!(gate.answer("main", true, Some(snapshot("main"))), GateOutcome::Waiting, "a second answer from the same window is ignored");
    assert_eq!(gate.answer("stranger", true, None), GateOutcome::Waiting, "an unknown window is ignored");
    assert_eq!(gate.answer("vellis-2", true, Some(snapshot("vellis-2"))), GateOutcome::Proceed(vec![snapshot("main"), snapshot("vellis-2")]));

    let mut gate = InstallGate::new("1-2".into(), &["main".into(), "vellis-2".into()]);
    assert_eq!(gate.answer("vellis-2", false, None), GateOutcome::Cancelled, "one Cancel cancels at once");
    assert_eq!(gate.answer("main", true, Some(snapshot("main"))), GateOutcome::Cancelled, "stays cancelled");

    let mut gate = InstallGate::new("1-3".into(), &["main".into()]);
    assert_eq!(gate.answer("main", true, None), GateOutcome::Proceed(vec![]), "a window with nothing to restore still proceeds");
    assert_eq!(InstallGate::new("1-4".into(), &[]).answer("x", true, None), GateOutcome::Waiting, "no windows → nothing to do with answers (the command proceeds without a gate)");
}

// ---------------------------------------------------------------------------
// AC-96-6・10 gh の呼び方(偽の gh)
// ---------------------------------------------------------------------------

/// 引数を 1 行ずつ記録し、サブコマンドに応じて決まった答えを返す偽の gh。
fn fake_gh(dir: &Path, auth_ok: bool, dmg_count: usize) -> (PathBuf, PathBuf) {
    let log = dir.join("gh-args.log");
    let gh = dir.join("gh");
    let release_json = r#"[{"tagName":"dev/req-96-stage1/3","name":"dev-req-96-stage1 #3（2026-12-07 09:00 JST）","isPrerelease":true,"isDraft":false,"createdAt":"2026-12-07T00:00:00Z"},{"tagName":"v0.7.11","name":"v0.7.11","isPrerelease":false,"isDraft":false,"createdAt":"2026-12-05T00:00:00Z"}]"#;
    let pr_json = r#"[{"number":950,"headRefName":"loop/req-96-stage1","headRefOid":"aaaa","state":"OPEN","url":"https://github.com/firstfournotes/product-vellis/pull/950"}]"#;
    let mut body = format!("#!/bin/sh\nprintf '%s\\n' \"$*\" >> '{}'\n", log.display());
    body.push_str(&format!("if [ \"$1\" = \"auth\" ]; then exit {}; fi\n", if auth_ok { 0 } else { 1 }));
    body.push_str(&format!("if [ \"$1\" = \"release\" ] && [ \"$2\" = \"list\" ]; then printf '%s\\n' '{release_json}'; exit 0; fi\n"));
    body.push_str(&format!("if [ \"$1\" = \"pr\" ] && [ \"$2\" = \"list\" ]; then printf '%s\\n' '{pr_json}'; exit 0; fi\n"));
    body.push_str("if [ \"$1\" = \"release\" ] && [ \"$2\" = \"download\" ]; then\n  dir=''\n  while [ $# -gt 0 ]; do if [ \"$1\" = \"--dir\" ]; then dir=\"$2\"; fi; shift; done\n  mkdir -p \"$dir\"\n");
    for i in 0..dmg_count {
        body.push_str(&format!("  printf 'dmg' > \"$dir/vellis-{i}.dmg\"\n"));
    }
    body.push_str("  exit 0\nfi\nexit 2\n");
    write_executable(&gh, &body);
    (gh, log)
}

fn log_lines(log: &Path) -> Vec<String> {
    std::fs::read_to_string(log).unwrap_or_default().lines().map(String::from).collect()
}

#[test]
fn ac96_6_gh_is_called_with_the_fixed_arguments_and_its_json_is_read() {
    let t = tmp();
    let (gh, log) = fake_gh(t.path(), true, 1);
    let client = GhClient::new(gh.clone());
    assert_eq!(client.path(), gh.as_path());
    assert!(client.auth_ok());
    let releases = client.release_list("firstfournotes/product-vellis").unwrap();
    assert_eq!(releases.len(), 2);
    assert_eq!(releases[0].tag_name, "dev/req-96-stage1/3");
    let prs = client.pr_list("firstfournotes/product-vellis").unwrap();
    assert_eq!(prs[0].number, 950);
    let dir = t.path().join("attempt");
    let dmg = client.release_download("firstfournotes/product-vellis", "dev/req-96-stage1/3", &dir).unwrap();
    assert_eq!(dmg, dir.join("vellis-0.dmg"));
    assert_eq!(
        log_lines(&log),
        [
            "auth status",
            "release list --repo firstfournotes/product-vellis --limit 500 --json tagName,name,isPrerelease,isDraft,createdAt",
            "pr list --repo firstfournotes/product-vellis --state all --limit 200 --json number,headRefName,headRefOid,state,url",
            &format!("release download dev/req-96-stage1/3 --repo firstfournotes/product-vellis --pattern *.dmg --dir {}", dir.display()),
        ]
    );
}

#[test]
fn ac96_10_gh_failures_are_errors_not_silent_defaults() {
    let t = tmp();
    let (gh, _log) = fake_gh(t.path(), false, 0);
    let client = GhClient::new(gh);
    assert!(!client.auth_ok(), "exit code 1 from `gh auth status` → not logged in (契約4 の 4)");
    let dir = t.path().join("attempt");
    assert!(client.release_download("o/r", "dev/x/1", &dir).is_err(), "no DMG downloaded");
    std::fs::create_dir_all(t.path().join("two")).unwrap();
    let (gh2, _log2) = fake_gh(&t.path().join("two"), true, 2);
    let client = GhClient::new(gh2);
    assert!(client.release_download("o/r", "dev/x/1", &t.path().join("attempt2")).is_err(), "two DMGs: ambiguous → refused");
    let client = GhClient::new(t.path().join("missing-gh"));
    assert!(!client.auth_ok());
    assert!(client.release_list("o/r").is_err());
    assert!(client.pr_list("o/r").is_err());
}

// ---------------------------------------------------------------------------
// 安全(契約8 の 3)— 入れ替えに関わるソースの走査
// ---------------------------------------------------------------------------

#[test]
fn ac96_10_install_code_never_touches_applications_in_tests_and_builds_every_external_call_from_constants() {
    let src = std::fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("src/branches/install.rs")).unwrap_or_default();
    assert!(!src.is_empty(), "src/branches/install.rs exists");
    assert!(src.contains("INSTALL_DEST"), "the destination is the constant, not a string scattered around");
    assert_eq!(src.matches("\"/Applications/vellis.app\"").count(), 1, "the literal appears once (the constant)");
    assert!(src.contains("setsid") || src.contains("Setsid") || src.contains("setpgid") || src.contains("process_group("), "the helper is detached from Vellis's process group (契約6 の 4)");
    assert!(src.contains("/usr/bin/codesign") && src.contains("/usr/sbin/spctl") && src.contains("/usr/bin/hdiutil") && src.contains("/usr/bin/open"), "the Mac's own tools by absolute path");
    assert!(!src.contains("Command::new(\"codesign\")") && !src.contains("Command::new(\"spctl\")") && !src.contains("Command::new(\"hdiutil\")") && !src.contains("Command::new(\"open\")"));
    assert!(!src.contains("sh -c") && !src.contains("\"-c\""), "no shell in the install path");
    assert!(!src.contains("osascript"));
    assert!(src.contains("fn run_helper("), "the entry the hidden argument calls");
    assert!(src.contains("fn run_helper_plan("), "…and the testable procedure it delegates to");
    let names: BTreeSet<&str> = ["INSTALL_HELPER_FLAG", "RESTORE_TTL_SECS", "RESTORE_FILE_NAME"].into_iter().collect();
    for n in names {
        assert!(src.contains(&format!("pub const {n}")), "{n}");
    }
}
