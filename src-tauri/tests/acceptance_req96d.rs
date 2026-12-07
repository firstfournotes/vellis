//! 要件96 段階1 の受け入れテスト — 照合 1 回目(reviewer 2026-12-06・HEAD ce69417)の指摘に対応する分。
//!
//! - P2-1(契約8 の 3): 取ってきた app の実行ファイル(`--print-build-info`)は、署名・公証・Bundle ID・Team ID の確かめが
//!   全部通るまで動かさない
//! - P3-5(契約8 の 3): 署名の Team ID が動いている Vellis と違えば入れない
//! - P2-2(契約6 の 6): 別のプロセスの側でも plan を確かめる(入れ替える先は `/Applications/vellis.app` だけ・入れるものと退避は
//!   試みのフォルダの下)。違えば何も rename せず失敗で終わる
//! - P3-4(契約6 の 3): 関門(各窓の答え)の待ちに上限があり、過ぎたら入れずに Cancel と同じ扱い
//! - P3-7: `install-helper.log` が大きくなりすぎない(起動時に上限を超えたら切る)
//!
//! `/Applications`・由谷の `~/Library`・ネットワークには触れない。偽の app の束を一時のフォルダに作り、署名の確かめの結果は
//! `SignatureChecks` に注入する。codesign / spctl / hdiutil は呼ばない。
//!
//! ## 判断の記録(test-writer 2026-12-06・照合 1 回目の後)
//! - 20. **Team ID の取り方**=`codesign -dv <app>` の出力(stderr)の `TeamIdentifier=<id>` を読む純関数 `parse_team_id`。`not set`
//!   (ad hoc・無署名)は None。**動いている Vellis の Team ID が無い(無署名の開発ビルド)ときも入れない**(`judge_team_id(None, _)`
//!   は Err)。契約8 の 3「同じもの」を厳しく読んだ。入れる先は /Applications なので開発ビルドから入れる場面は無い
//! - 21. **確かめの口は `verify_app_checked(app, checks, running_team_id, expected_identity)`**。`VerifyInputs` / `judge_verification` の
//!   形は変えない(既存テストの構造体リテラルを壊さない)。署名 4 つ → Bundle ID → Team ID が全部通ってから `read_build_info(app)`
//!   を動かし、版の名前を比べる。`stage_from_dmg` と `verify_app` はこの口を通る(`read_build_info(` を直に呼ばない)
//! - 22. **plan の確かめは `validate_helper_plan(plan, attempt)`**。dest は `INSTALL_DEST` と同じ(成分で比べる=`..` も断る)。
//!   staged と backup_dir は絶対パス・`..` を含まず・attempt の下・途中にシンボリックリンクが無い(attempt 自身は与えられたまま。
//!   canonicalize するなら両方)。`run_helper_checked(plan, attempt, deps)`=確かめてから `run_helper_plan`。`run_helper`(入口)は
//!   plan.json を読んで `run_helper_checked` を呼ぶ。`run_helper_plan` の既存のテストは触らない
//! - 23. **関門の待ちは `wait_for_gate(rx, limit)`(install.rs・async)**。過ぎた・送り手が消えた → `Cancelled`。上限 `INSTALL_GATE_WAIT`
//!   は 60 秒以上 10 分以下(値は implementer)。既存の走査(`ac96_10_no_timer_based_fetch_anywhere_on_either_side`)が
//!   commands/branches.rs に `tokio::time` の字面を禁じるので、timeout は install.rs に置く
//! - 24. **ログの切り方は `trim_log(path, max_bytes) -> bool`**。上限以下なら触らず false。超えたら末尾(新しい方)を行の境目から残して
//!   true(残す量は implementer・上限以下)。`on_startup` が `helper_log_path()` に `INSTALL_HELPER_LOG_MAX_BYTES` で呼ぶ

use std::cell::RefCell;
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::time::{Duration, Instant};

use vellis_lib::branches::install::{
    codesign_display_args, helper_log_path, judge_team_id, parse_team_id, run_helper_checked, trim_log,
    validate_helper_plan, verify_app_checked, wait_for_gate, GateOutcome, HelperDeps, HelperPlan, SignatureChecks,
    WindowSnapshot, INSTALL_DEST, INSTALL_GATE_WAIT, INSTALL_HELPER_LOG_MAX_BYTES,
};
use vellis_lib::branches::VELLIS_BUNDLE_ID;

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const TEAM: &str = "98869MTED8";
const OTHER_TEAM: &str = "ZZ99XX88YY";
const DEV_NAME: &str = "dev-req-96-stage1 #4（2026-12-07 10:00 JST）";

fn tmp() -> tempfile::TempDir {
    tempfile::Builder::new().prefix("vellis-req96d-").tempdir().unwrap()
}

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn read_source_or_empty(rel: &str) -> String {
    std::fs::read_to_string(manifest_dir().join(rel)).unwrap_or_default()
}

fn strip_line_comments(src: &str) -> String {
    src.lines()
        .map(|line| {
            let bytes = line.as_bytes();
            let mut i = 0;
            while i + 1 < bytes.len() {
                if bytes[i] == b'/' && bytes[i + 1] == b'/' && (i == 0 || bytes[i - 1] != b':') {
                    return &line[..i];
                }
                i += 1;
            }
            line
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn install_rs_code() -> String {
    strip_line_comments(&read_source_or_empty("src/branches/install.rs"))
}

fn commands_branches_code() -> String {
    strip_line_comments(&read_source_or_empty("src/commands/branches.rs"))
}

fn matching_close(code: &str, open: usize) -> usize {
    let mut depth = 0usize;
    for (i, c) in code[open..].char_indices() {
        match c {
            '(' | '[' | '{' => depth += 1,
            ')' | ']' | '}' => {
                depth -= 1;
                if depth == 0 {
                    return open + i;
                }
            }
            _ => {}
        }
    }
    panic!("unbalanced bracket starting at byte {open}");
}

fn fn_body(code: &str, name: &str) -> String {
    let paren = format!("fn {name}(");
    let generic = format!("fn {name}<");
    let start = code.find(&paren).or_else(|| code.find(&generic)).unwrap_or_else(|| panic!("source must define `fn {name}`"));
    let params_open = code[start..].find('(').expect("fn must take parameters") + start;
    let params_close = matching_close(code, params_open);
    let open = code[params_close..].find('{').expect("fn must have a body") + params_close;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
}

fn write_executable(path: &Path, body: &str) {
    std::fs::write(path, body).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
}

/// 偽の app の束。実行ファイルの代わりは `--print-build-info` で **動いた印(`Contents/Resources/ran.txt`)を書いてから** 1 行の
/// JSON を返す。印が無い=実行ファイルは動いていない。
fn fake_bundle(at: &Path, bundle_id: &str, build_name: &str, version: &str, channel: &str) {
    std::fs::create_dir_all(at.join("Contents/MacOS")).unwrap();
    std::fs::create_dir_all(at.join("Contents/Resources")).unwrap();
    std::fs::write(
        at.join("Contents/Info.plist"),
        format!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n<plist version=\"1.0\">\n<dict>\n\t<key>CFBundleName</key>\n\t<string>vellis</string>\n\t<key>CFBundleIdentifier</key>\n\t<string>{bundle_id}</string>\n\t<key>CFBundleExecutable</key>\n\t<string>vellis</string>\n\t<key>CFBundleShortVersionString</key>\n\t<string>{version}</string>\n</dict>\n</plist>\n"
        ),
    )
    .unwrap();
    let json = format!(r#"{{"version":"{version}","buildNumber":"0","buildTime":"t","buildName":"{build_name}","channel":"{channel}","flags":{{}}}}"#);
    write_executable(
        &at.join("Contents/MacOS/vellis"),
        &format!(
            "#!/bin/sh\nif [ \"$1\" = \"--print-build-info\" ]; then\n  : > \"$(dirname \"$0\")/../Resources/ran.txt\"\n  printf '%s\\n' '{json}'\n  exit 0\nfi\nexit 1\n"
        ),
    );
    std::fs::write(at.join("Contents/Resources/marker.txt"), build_name).unwrap();
}

fn ran(bundle: &Path) -> bool {
    bundle.join("Contents/Resources/ran.txt").exists()
}

fn marker_of(bundle: &Path) -> String {
    std::fs::read_to_string(bundle.join("Contents/Resources/marker.txt")).unwrap_or_default()
}

fn all_ok(team_id: Option<&str>) -> SignatureChecks {
    SignatureChecks {
        codesign_dmg: Ok(()),
        spctl_dmg: Ok(()),
        codesign_app: Ok(()),
        spctl_app: Ok(()),
        team_id: team_id.map(str::to_string),
    }
}

/// `codesign -dv` が stderr に出す形(この Mac の公証済みの app で見たもの。Team の行だけ差し替え)。
fn codesign_dv_output(team_line: &str) -> String {
    format!(
        "Executable=/Applications/vellis.app/Contents/MacOS/vellis\nIdentifier=com.tetsuo.vellis\nFormat=app bundle with Mach-O universal (x86_64 arm64)\nCodeDirectory v=20500 size=1234 flags=0x10000(runtime) hashes=30+7 location=embedded\nSignature size=9000\nAuthority=Developer ID Application: Tetsuo Yutani ({TEAM})\nAuthority=Developer ID Certification Authority\nAuthority=Apple Root CA\nTimestamp=Dec 6, 2026 at 14:45:00\nInfo.plist entries=25\n{team_line}\nSealed Resources version=2 rules=13 files=40\nInternal requirements count=1 size=200\n"
    )
}

// ---------------------------------------------------------------------------
// P3-5(契約8 の 3)— Team ID
// ---------------------------------------------------------------------------

#[test]
fn ac96_9_team_id_is_read_from_codesign_dv_and_must_match_the_running_vellis() {
    let app = Path::new("/tmp/attempt/stage/vellis.app");
    assert_eq!(codesign_display_args(app), ["-dv", "/tmp/attempt/stage/vellis.app"]);

    assert_eq!(parse_team_id(&codesign_dv_output(&format!("TeamIdentifier={TEAM}"))), Some(TEAM.to_string()));
    assert_eq!(parse_team_id(&codesign_dv_output("TeamIdentifier=not set")), None, "ad hoc / unsigned");
    assert_eq!(parse_team_id(&codesign_dv_output("")), None, "no Team line at all");
    assert_eq!(parse_team_id(""), None);
    assert_eq!(parse_team_id(&format!("  TeamIdentifier={OTHER_TEAM}  \n")), Some(OTHER_TEAM.to_string()), "surrounding whitespace is trimmed");
    assert_eq!(parse_team_id("Identifier=com.tetsuo.vellis\n"), None, "Identifier= is not TeamIdentifier=");

    assert_eq!(judge_team_id(Some(TEAM), Some(TEAM)), Ok(()));
    let err = judge_team_id(Some(TEAM), Some(OTHER_TEAM)).unwrap_err();
    assert!(err.contains(OTHER_TEAM), "the line names the app's team: {err}");
    assert!(judge_team_id(Some(TEAM), None).is_err(), "an unsigned / ad hoc app is refused");
    assert!(judge_team_id(None, Some(TEAM)).is_err(), "判断 20: a Vellis without a Team ID of its own installs nothing");
    assert!(judge_team_id(None, None).is_err());
    assert!(judge_team_id(Some(""), Some("")).is_err(), "an empty Team ID is not a match");
}

// ---------------------------------------------------------------------------
// P2-1(契約8 の 3)— 確かめが全部通るまで --print-build-info を動かさない
// ---------------------------------------------------------------------------

#[test]
fn ac96_9_the_fetched_app_is_not_executed_until_signature_gatekeeper_bundle_id_and_team_id_all_pass() {
    let t = tmp();
    let app = t.path().join("stage/vellis.app");
    fake_bundle(&app, VELLIS_BUNDLE_ID, DEV_NAME, "0.7.12", "preview");

    // 署名の確かめ 4 つのどれかが落ちる → Err・動いていない
    let failing: [(&str, fn(&mut SignatureChecks)); 4] = [
        ("codesign on the DMG", |c| c.codesign_dmg = Err("invalid signature".into())),
        ("spctl on the DMG", |c| c.spctl_dmg = Err("rejected".into())),
        ("codesign on the app", |c| c.codesign_app = Err("code object is not signed at all".into())),
        ("spctl on the app", |c| c.spctl_app = Err("rejected (the code is valid but does not seem to be an app)".into())),
    ];
    for (what, break_it) in failing {
        let mut checks = all_ok(Some(TEAM));
        break_it(&mut checks);
        assert!(verify_app_checked(&app, &checks, Some(TEAM), DEV_NAME).is_err(), "{what} failed → refused");
        assert!(!ran(&app), "{what} failed → the fetched executable was NOT run (契約8 の 3)");
    }
    // Team ID が無い・違う → Err・動いていない
    assert!(verify_app_checked(&app, &all_ok(None), Some(TEAM), DEV_NAME).is_err());
    assert!(!ran(&app), "no Team ID → not run");
    assert!(verify_app_checked(&app, &all_ok(Some(OTHER_TEAM)), Some(TEAM), DEV_NAME).is_err());
    assert!(!ran(&app), "another Team → not run");
    assert!(verify_app_checked(&app, &all_ok(Some(TEAM)), None, DEV_NAME).is_err());
    assert!(!ran(&app), "the running Vellis has no Team ID → not run (判断 20)");

    // Bundle ID が Vellis でない → Err・動いていない(公証済みのよその app を 1 回も実行しない)
    let other = t.path().join("other/Some.app");
    fake_bundle(&other, "com.example.other", DEV_NAME, "0.7.12", "preview");
    let err = verify_app_checked(&other, &all_ok(Some(TEAM)), Some(TEAM), DEV_NAME).unwrap_err();
    assert!(err.contains("com.example.other"), "{err}");
    assert!(!ran(&other), "another app, even notarized and of the same team, is never executed");
    // Bundle ID が読めない → Err・動いていない
    let no_plist = t.path().join("noplist/vellis.app");
    fake_bundle(&no_plist, VELLIS_BUNDLE_ID, DEV_NAME, "0.7.12", "preview");
    std::fs::remove_file(no_plist.join("Contents/Info.plist")).unwrap();
    assert!(verify_app_checked(&no_plist, &all_ok(Some(TEAM)), Some(TEAM), DEV_NAME).is_err());
    assert!(!ran(&no_plist));

    // 全部通る → 動いて(印がある)Ok
    assert!(!ran(&app), "still not run before the passing call");
    assert_eq!(verify_app_checked(&app, &all_ok(Some(TEAM)), Some(TEAM), DEV_NAME), Ok(()));
    assert!(ran(&app), "every check passed → --print-build-info ran and the build name was compared");

    // 全部通るが版の名前が違う → 動いた上で Err(名前は動かさないと分からない)
    let wrong = t.path().join("wrong/vellis.app");
    fake_bundle(&wrong, VELLIS_BUNDLE_ID, "dev-other #1（2026-12-01 09:00 JST）", "0.7.12", "preview");
    let err = verify_app_checked(&wrong, &all_ok(Some(TEAM)), Some(TEAM), DEV_NAME).unwrap_err();
    assert!(err.contains("dev-other #1"), "{err}");
    assert!(ran(&wrong));
    // 公開版: identity は v<version>
    let public = t.path().join("public/vellis.app");
    fake_bundle(&public, VELLIS_BUNDLE_ID, "", "0.7.11", "release");
    assert_eq!(verify_app_checked(&public, &all_ok(Some(TEAM)), Some(TEAM), "v0.7.11"), Ok(()));
}

#[test]
fn ac96_9_stage_and_verify_go_through_the_checked_verification_and_never_run_the_build_info_first() {
    let src = install_rs_code();
    assert!(!src.is_empty(), "src/branches/install.rs exists");
    assert!(src.contains("pub fn verify_app_checked("), "the checked verification is the public口 (判断 21)");
    assert!(src.contains("pub fn parse_team_id(") && src.contains("pub fn judge_team_id(") && src.contains("pub fn codesign_display_args("), "Team ID (判断 20)");
    assert!(src.contains("fn running_team_id("), "the running Vellis's Team ID is read once (codesign -dv of its own bundle)");
    for name in ["stage_from_dmg", "verify_app"] {
        let body = fn_body(&src, name);
        assert!(!body.contains("read_build_info("), "{name} does not run the fetched executable itself (P2-1); it goes through verify_app_checked");
        assert!(body.contains("verify_app_checked(") || body.contains("verify_app("), "{name} verifies through the checked口: {body:.200}");
    }
    // read_build_info は、確かめの口と「今入っている版」を読む所からだけ呼ぶ
    let checked = fn_body(&src, "verify_app_checked");
    assert!(checked.contains("read_build_info("), "verify_app_checked runs --print-build-info (after the checks)");
    assert!(checked.contains("judge_team_id("), "…and compares the Team ID (契約8 の 3)");
    let bundle_pos = checked.find("read_bundle_id(").expect("verify_app_checked reads the Bundle ID");
    let team_pos = checked.find("judge_team_id(").unwrap();
    let build_pos = checked.find("read_build_info(").unwrap();
    assert!(bundle_pos < build_pos && team_pos < build_pos, "Bundle ID and Team ID are checked before the executable runs");
}

// ---------------------------------------------------------------------------
// P2-2(契約6 の 6)— 別のプロセスの側でも plan を確かめる
// ---------------------------------------------------------------------------

fn good_plan(attempt: &Path) -> HelperPlan {
    HelperPlan {
        staged: attempt.join("stage/vellis.app"),
        dest: PathBuf::from(INSTALL_DEST),
        backup_dir: attempt.join("backup"),
        expected_identity: DEV_NAME.into(),
        open_after: true,
    }
}

#[test]
fn ac96_9_the_helper_accepts_only_a_plan_for_applications_with_its_folders_inside_the_attempt() {
    let t = tmp();
    let attempt = t.path().join("install/1796535900-4242");
    std::fs::create_dir_all(attempt.join("stage/vellis.app/Contents")).unwrap();
    let outside = t.path().join("outside");
    std::fs::create_dir_all(outside.join("vellis.app/Contents")).unwrap();

    assert_eq!(validate_helper_plan(&good_plan(&attempt), &attempt), Ok(()));
    let mut no_backup_yet = good_plan(&attempt);
    no_backup_yet.backup_dir = attempt.join("backup/deeper");
    assert_eq!(validate_helper_plan(&no_backup_yet, &attempt), Ok(()), "the backup folder need not exist yet (replace_app makes it)");

    // 入れ替える先は /Applications/vellis.app だけ
    for dest in [
        t.path().join("Applications/vellis.app"),
        PathBuf::from("/Applications/Vellis Beta.app"),
        PathBuf::from("/Applications/../Applications/vellis.app"),
        PathBuf::from("/Users/t/Applications/vellis.app"),
        PathBuf::from("Applications/vellis.app"),
        PathBuf::from("/"),
    ] {
        let mut plan = good_plan(&attempt);
        plan.dest = dest.clone();
        assert!(validate_helper_plan(&plan, &attempt).is_err(), "dest {} is refused (契約6 の 6)", dest.display());
    }
    // 入れるものは試みのフォルダの下
    for staged in [
        attempt.join("../other/vellis.app"),
        attempt.join("stage/../../other/vellis.app"),
        outside.join("vellis.app"),
        PathBuf::from("stage/vellis.app"),
        PathBuf::from("/Applications/vellis.app"),
        t.path().join("install/1796535900-42420/stage/vellis.app"),
    ] {
        let mut plan = good_plan(&attempt);
        plan.staged = staged.clone();
        assert!(validate_helper_plan(&plan, &attempt).is_err(), "staged {} is refused", staged.display());
    }
    // 退避の置き場も試みのフォルダの下
    for backup in [
        attempt.join("../backup"),
        outside.clone(),
        PathBuf::from("/Applications"),
        PathBuf::from("backup"),
        attempt.join("backup/../../x"),
        t.path().join("install"),
    ] {
        let mut plan = good_plan(&attempt);
        plan.backup_dir = backup.clone();
        assert!(validate_helper_plan(&plan, &attempt).is_err(), "backup_dir {} is refused", backup.display());
    }
    // シンボリックリンクで外へ出るものも断る
    #[cfg(unix)]
    {
        let linked = t.path().join("install/1796535900-9999");
        std::fs::create_dir_all(&linked).unwrap();
        std::os::unix::fs::symlink(&outside, linked.join("stage")).unwrap();
        let mut plan = good_plan(&linked);
        assert!(plan.staged.is_dir(), "the staged app is reachable through the link");
        assert!(validate_helper_plan(&plan, &linked).is_err(), "staged through a symlink that leaves the attempt is refused");
        plan.staged = linked.join("real/vellis.app");
        std::fs::create_dir_all(&plan.staged).unwrap();
        std::os::unix::fs::symlink(&outside, linked.join("backup")).unwrap();
        assert!(validate_helper_plan(&plan, &linked).is_err(), "backup_dir through a symlink that leaves the attempt is refused");
        plan.backup_dir = linked.join("realbackup");
        assert_eq!(validate_helper_plan(&plan, &linked), Ok(()), "…and the same plan without the links is fine");
    }
}

#[derive(Debug, PartialEq)]
enum Step {
    Wait,
    Verify(String),
    Open(PathBuf),
}

fn deps(log: Rc<RefCell<Vec<Step>>>) -> HelperDeps<'static> {
    let l1 = log.clone();
    let l2 = log.clone();
    let l3 = log;
    HelperDeps {
        wait_for_exit: Box::new(move || {
            l1.borrow_mut().push(Step::Wait);
            true
        }),
        verify: Box::new(move |p: &Path| {
            l2.borrow_mut().push(Step::Verify(marker_of(p)));
            Ok(())
        }),
        open: Box::new(move |p: &Path| {
            l3.borrow_mut().push(Step::Open(p.to_path_buf()));
            Ok(())
        }),
    }
}

#[test]
fn ac96_9_the_helper_renames_nothing_and_does_not_even_wait_when_the_plan_is_refused() {
    let t = tmp();
    let attempt = t.path().join("install/1796535900-4242");
    // 「入れ替えられたら困るもの」: plan の dest が指す別の場所の app と、試みの外の app
    let elsewhere = t.path().join("Applications/vellis.app");
    fake_bundle(&elsewhere, VELLIS_BUNDLE_ID, "old", "0.7.11", "release");
    let staged = attempt.join("stage/vellis.app");
    fake_bundle(&staged, VELLIS_BUNDLE_ID, "new", "0.7.12", "preview");
    let outside = t.path().join("outside/vellis.app");
    fake_bundle(&outside, VELLIS_BUNDLE_ID, "outside", "0.7.12", "preview");

    // dest が /Applications/vellis.app でない
    let mut plan = good_plan(&attempt);
    plan.dest = elsewhere.clone();
    let log = Rc::new(RefCell::new(Vec::new()));
    let mut d = deps(log.clone());
    assert!(run_helper_checked(&plan, &attempt, &mut d).is_err(), "a plan for another destination is refused (契約6 の 6)");
    assert!(log.borrow().is_empty(), "nothing waited, verified or opened: {:?}", log.borrow());
    assert_eq!(marker_of(&elsewhere), "old", "the other app is untouched");
    assert_eq!(marker_of(&staged), "new", "the staged app is untouched");
    assert!(!attempt.join("backup/vellis.app").exists(), "nothing was moved aside");

    // staged が試みの外(plan を書き換えて、よそのフォルダを /Applications へ運ばせようとするもの)
    let mut plan = good_plan(&attempt);
    plan.staged = outside.clone();
    let log = Rc::new(RefCell::new(Vec::new()));
    let mut d = deps(log.clone());
    assert!(run_helper_checked(&plan, &attempt, &mut d).is_err());
    assert!(log.borrow().is_empty(), "{:?}", log.borrow());
    assert_eq!(marker_of(&outside), "outside");
    assert!(outside.is_dir(), "the outside app is still where it was");

    // backup_dir が試みの外(退避で任意の場所に書かせようとするもの)
    let mut plan = good_plan(&attempt);
    plan.backup_dir = t.path().join("outside");
    let log = Rc::new(RefCell::new(Vec::new()));
    let mut d = deps(log.clone());
    assert!(run_helper_checked(&plan, &attempt, &mut d).is_err());
    assert!(log.borrow().is_empty(), "{:?}", log.borrow());
    assert_eq!(marker_of(&staged), "new");
}

#[test]
fn ac96_9_the_helper_entry_validates_the_plan_before_the_procedure() {
    let src = install_rs_code();
    assert!(src.contains("pub fn validate_helper_plan("), "判断 22");
    assert!(src.contains("pub fn run_helper_checked("), "判断 22");
    let entry = fn_body(&src, "run_helper");
    assert!(entry.contains("run_helper_checked(") || entry.contains("validate_helper_plan("), "run_helper (the --install-helper entry) checks the plan it read from disk");
    assert!(!entry.contains("run_helper_plan("), "…and does not call the unchecked procedure directly");
    let checked = fn_body(&src, "run_helper_checked");
    let validate = checked.find("validate_helper_plan(").expect("run_helper_checked validates");
    let run = checked.find("run_helper_plan(").expect("run_helper_checked runs the procedure");
    assert!(validate < run, "validate first, then wait / replace");
    let validate_body = fn_body(&src, "validate_helper_plan");
    assert!(validate_body.contains("INSTALL_DEST"), "the destination is compared with the constant");
    assert!(validate_body.contains("..") || validate_body.contains("ParentDir"), "`..` is refused");
    assert!(validate_body.contains("symlink") || validate_body.contains("is_symlink") || validate_body.contains("canonicalize"), "links that leave the attempt are refused");
}

// ---------------------------------------------------------------------------
// P3-4(契約6 の 3)— 関門の待ちの上限
// ---------------------------------------------------------------------------

fn runtime() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap()
}

#[test]
fn ac96_9_the_quit_gate_waits_no_longer_than_its_limit_and_then_cancels() {
    assert!(INSTALL_GATE_WAIT >= Duration::from_secs(60), "long enough for a person to answer Save / Don't Save in every window: {INSTALL_GATE_WAIT:?}");
    assert!(INSTALL_GATE_WAIT <= Duration::from_secs(600), "…but not forever (判断 23): {INSTALL_GATE_WAIT:?}");

    let rt = runtime();
    // 答えが来ない → 上限で Cancelled(入れない)
    let (_tx, rx) = tokio::sync::oneshot::channel::<GateOutcome>();
    let started = Instant::now();
    let outcome = rt.block_on(wait_for_gate(rx, Duration::from_millis(40)));
    assert_eq!(outcome, GateOutcome::Cancelled, "a window that never answers cancels the install");
    assert!(started.elapsed() < Duration::from_secs(5), "…within the limit, not forever: {:?}", started.elapsed());
    drop(_tx);

    // 間に合った Proceed はそのまま
    let (tx, rx) = tokio::sync::oneshot::channel();
    let snapshot = WindowSnapshot { label: "main".into(), workspace: Some("{}".into()), reload_state: None, position: None, size: None };
    tx.send(GateOutcome::Proceed(vec![snapshot.clone()])).unwrap();
    assert_eq!(rt.block_on(wait_for_gate(rx, Duration::from_secs(5))), GateOutcome::Proceed(vec![snapshot]));

    // 間に合った Cancelled もそのまま
    let (tx, rx) = tokio::sync::oneshot::channel();
    tx.send(GateOutcome::Cancelled).unwrap();
    assert_eq!(rt.block_on(wait_for_gate(rx, Duration::from_secs(5))), GateOutcome::Cancelled);

    // 送り手が消えた(関門が片付けられた)→ Cancelled
    let (tx, rx) = tokio::sync::oneshot::channel::<GateOutcome>();
    drop(tx);
    assert_eq!(rt.block_on(wait_for_gate(rx, Duration::from_secs(5))), GateOutcome::Cancelled);

    // 遅れて来た答え(上限の後)は待たない
    let (tx, rx) = tokio::sync::oneshot::channel::<GateOutcome>();
    let outcome = rt.block_on(async {
        let late = tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(300)).await;
            let _ = tx.send(GateOutcome::Proceed(Vec::new()));
        });
        let outcome = wait_for_gate(rx, Duration::from_millis(30)).await;
        late.abort();
        outcome
    });
    assert_eq!(outcome, GateOutcome::Cancelled);
}

#[test]
fn ac96_9_the_install_command_waits_for_the_gate_through_the_limit_and_frees_the_next_install() {
    let code = commands_branches_code();
    assert!(!code.is_empty(), "src/commands/branches.rs exists");
    let body = fn_body(&code, "install");
    assert!(body.contains("wait_for_gate("), "the gate's answers are awaited through wait_for_gate (判断 23)");
    assert!(body.contains("INSTALL_GATE_WAIT"), "…with the fixed limit");
    assert!(!body.contains("rx.await"), "no unbounded await on the gate's receiver");
    let wait = body.find("wait_for_gate(").unwrap();
    let after = &body[wait..];
    assert!(after.contains("cancelled("), "a timeout is handled like Cancel: the attempt folder goes and nothing is installed");
    assert!(after.contains("gate.clear()"), "…and the pending gate is dropped so the next Install can start");
    let outer = fn_body(&code, "branches_install");
    assert!(outer.contains("INSTALL_IN_FLIGHT.store(false"), "INSTALL_IN_FLIGHT comes down after a cancelled (or timed-out) install");
    assert!(!code.contains("tokio::time"), "the timer itself lives in branches/install.rs (the existing no-timer scan of this file stays true)");
}

// ---------------------------------------------------------------------------
// P3-7 — install-helper.log の肥大
// ---------------------------------------------------------------------------

#[test]
fn ac96_9_the_helper_log_is_trimmed_when_it_grows_past_the_limit() {
    assert!(INSTALL_HELPER_LOG_MAX_BYTES >= 64 * 1024, "room for many installs: {INSTALL_HELPER_LOG_MAX_BYTES}");
    assert!(INSTALL_HELPER_LOG_MAX_BYTES <= 8 * 1024 * 1024, "…but bounded (判断 24): {INSTALL_HELPER_LOG_MAX_BYTES}");
    if let Some(path) = helper_log_path() {
        assert!(path.ends_with("com.tetsuo.vellis/install-helper.log"), "{}", path.display());
    }

    let t = tmp();
    let log = t.path().join("install-helper.log");
    // 無い → false・作らない
    assert!(!trim_log(&log, 4096));
    assert!(!log.exists());
    // 上限以下 → 触らない
    let small = "2026-12-06 14:45:00 installed dev-req-96-stage1 #3\n".repeat(10);
    std::fs::write(&log, &small).unwrap();
    assert!(!trim_log(&log, 4096));
    assert_eq!(std::fs::read_to_string(&log).unwrap(), small);
    assert!(!trim_log(&log, small.len() as u64), "exactly at the limit is not over it");
    assert_eq!(std::fs::read_to_string(&log).unwrap(), small);
    // 上限を超えた → 末尾(新しい方)を行の境目から残す
    let lines: Vec<String> = (0..400).map(|i| format!("2026-12-06 14:{:02}:{:02} could not install dev-req-96-stage1 #{i}: Vellis did not quit in time; nothing was replaced", i / 60, i % 60)).collect();
    let big = lines.join("\n") + "\n";
    std::fs::write(&log, &big).unwrap();
    assert!(big.len() > 4096);
    assert!(trim_log(&log, 4096));
    let kept = std::fs::read_to_string(&log).unwrap();
    assert!(kept.len() as u64 <= 4096, "{} bytes", kept.len());
    assert!(!kept.is_empty(), "the newest lines stay");
    assert!(big.ends_with(&kept), "what stays is the tail of what was there");
    let cut = big.len() - kept.len();
    assert_eq!(&big[cut - 1..cut], "\n", "the kept part starts at a line boundary");
    assert!(kept.ends_with(lines.last().unwrap().as_str()) || kept.ends_with(&format!("{}\n", lines.last().unwrap())), "the newest line is kept");
    assert!(!trim_log(&log, 4096), "a second call has nothing to do");
    assert_eq!(std::fs::read_to_string(&log).unwrap(), kept);
}

#[test]
fn ac96_9_startup_trims_the_helper_log() {
    let code = commands_branches_code();
    let body = fn_body(&code, "on_startup");
    assert!(body.contains("trim_log("), "on_startup trims the helper log (P3-7)");
    assert!(body.contains("INSTALL_HELPER_LOG_MAX_BYTES"), "…with the fixed limit");
    assert!(body.contains("helper_log_path()"), "…at its one path");
    let src = install_rs_code();
    assert!(src.contains("pub fn helper_log_path(") && src.contains("pub const INSTALL_HELPER_LOG_MAX_BYTES"), "判断 24");
    let logger = fn_body(&src, "helper_log");
    assert!(logger.contains("helper_log_path()"), "the helper writes to the same path the trim reads");
}

// ---------------------------------------------------------------------------
// 照合 2 回目(reviewer 2026-12-06・HEAD cbe4584)P3(契約6 の 6)— plan の読み・確かめに落ちた別のプロセスも英語の 1 行を残す
//
// test-writer 2026-12-06・判断 29(req-96-interfaces.md): `run_helper`(`--install-helper` の入口)が plan.json を読めない・
// `validate_helper_plan` で断ったときも、普通の失敗と同じく `install_notice_path()` に英語の 1 行を書き(次の起動で知らせる)、
// 試みのフォルダを消して失敗で終わる。1 行は純関数 `helper_plan_refused_line(expected_identity, reason)`:
// 版の名前が読めれば `install_failed_message(名前, reason)` と同じ、読めなければ名前の代わりの決まった語で `Could not install …: reason`。
// `open`(/usr/bin/open)は契約6 の 6 どおり呼ばない(何もせずに失敗で終わる)。
// ---------------------------------------------------------------------------

use vellis_lib::branches::install::{helper_plan_refused_line, install_failed_message, take_install_notice, write_install_notice};

/// `text` の中で呼ばれている install.rs の関数の本体をつなげる(直し方の形=分けた関数に出す・インラインのどちらでも読めるように)。
fn with_callees(src: &str, text: &str, skip: &[&str]) -> String {
    let mut out = text.to_string();
    let bytes = text.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i].is_ascii_alphabetic() || bytes[i] == b'_' {
            let start = i;
            while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                i += 1;
            }
            let name = &text[start..i];
            if i < bytes.len() && bytes[i] == b'(' && !skip.contains(&name) && src.contains(&format!("fn {name}(")) {
                out.push('\n');
                out.push_str(&fn_body(src, name));
            }
        } else {
            i += 1;
        }
    }
    out
}

/// `Err(…) =>` の腕の文(ブロックならその中、式なら深さ 0 の `,` まで)。
fn err_arms(code: &str) -> Vec<String> {
    let mut arms = Vec::new();
    let mut from = 0usize;
    while let Some(rel) = code[from..].find("Err(") {
        let at = from + rel;
        let close = matching_close(code, at + 3);
        let after = &code[close + 1..];
        let trimmed = after.trim_start();
        if let Some(rest) = trimmed.strip_prefix("=>") {
            let rest_at = code.len() - rest.len();
            let body_start = rest_at + (rest.len() - rest.trim_start().len());
            if code[body_start..].starts_with('{') {
                let end = matching_close(code, body_start);
                arms.push(code[body_start + 1..end].to_string());
                from = end;
                continue;
            }
            let mut depth = 0i32;
            let mut end = code.len();
            for (i, c) in code[body_start..].char_indices() {
                match c {
                    '(' | '[' | '{' => depth += 1,
                    ')' | ']' | '}' if depth > 0 => depth -= 1,
                    ',' | '}' if depth == 0 => {
                        end = body_start + i;
                        break;
                    }
                    _ => {}
                }
            }
            arms.push(code[body_start..end].to_string());
            from = end;
        } else {
            from = close + 1;
        }
    }
    arms
}

#[test]
fn ac96_9_the_refused_plan_line_is_one_english_line_that_names_the_build_when_it_can() {
    let reason = "could not read the plan: No such file or directory (os error 2)";
    let named = helper_plan_refused_line(Some(DEV_NAME), reason);
    assert_eq!(named, install_failed_message(DEV_NAME, reason), "with the plan's expected identity it is the ordinary failure line");

    let anonymous = helper_plan_refused_line(None, reason);
    assert!(anonymous.starts_with("Could not install"), "{anonymous}");
    assert!(anonymous.contains(reason), "{anonymous}");
    assert!(!anonymous.contains(DEV_NAME));
    // 開発版の名前(要件87)は全角の括弧を含むので、英語の判定は名前の部分を除いた文にかける(判断の記録 13)。
    for line in [named.replace(DEV_NAME, ""), anonymous.clone()] {
        assert!(!line.contains('\n') && !line.trim().is_empty(), "one line: {line:?}");
        assert!(line.chars().all(|c| !('\u{3000}'..='\u{9FFF}').contains(&c) && !('\u{FF00}'..='\u{FFEF}').contains(&c)), "English: {line}");
    }
    assert!(!named.contains('\n'), "one line: {named:?}");

    // 次の起動が読む形(1 行をそのまま書き、1 回読んで消す)。
    let dir = tmp();
    let notice = dir.path().join("install-notice.txt");
    write_install_notice(&notice, &anonymous).unwrap();
    assert_eq!(take_install_notice(&notice).as_deref(), Some(anonymous.as_str()));
    assert!(!notice.exists());
}

#[test]
fn ac96_9_the_helper_entry_leaves_the_notice_when_the_plan_is_refused_and_never_opens() {
    let src = install_rs_code();
    assert!(src.contains("pub fn helper_plan_refused_line("), "判断 29");
    let entry = fn_body(&src, "run_helper");
    let procedure = entry.find("run_helper_checked(").expect("run_helper calls run_helper_checked (判断 22)");
    let before = &entry[..procedure];
    let skip = ["run_helper_checked", "run_helper_plan", "run_helper"];
    let refusal = with_callees(&src, before, &skip);

    // 読めない・断った plan → 英語の 1 行を次の起動の知らせに書く(普通の失敗と同じ置き場)。
    assert!(
        refusal.contains("install_notice_path()") && refusal.contains("write_install_notice("),
        "the refused plan writes the notice for the next launch before the procedure would run"
    );
    assert!(
        refusal.contains("helper_plan_refused_line(") || refusal.contains("install_failed_message("),
        "the notice is the failure line (判断 29)"
    );
    assert!(before.contains("remove_dir_all(attempt)"), "the attempt folder is removed when the plan is refused");
    // 契約6 の 6: 何もせずに失敗で終わる = open も呼ばない。
    assert!(!refusal.contains("open_app("), "the refused plan never opens an app: {refusal}");
    assert!(!refusal.contains("(deps.open)"));
    assert!(!refusal.contains("OPEN"));

    // Err の腕の形で書いてあるなら、その腕ごとに同じこと(腕が 1 つも無い形=let-else などは上の判定だけ)。
    let arms = err_arms(before);
    for arm in &arms {
        let text = with_callees(&src, arm, &skip);
        assert!(text.contains("write_install_notice(") || text.contains("install_notice_path()"), "every refusal arm leaves the notice: {arm}");
        assert!(!text.contains("open_app("), "no refusal arm opens an app: {arm}");
        assert!(text.contains("return") || text.contains("ExitCode::FAILURE"), "a refused plan ends the helper with failure: {arm}");
    }
}
