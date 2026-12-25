//! 要件120 の受け入れテスト — 手元に立てたテスト用の sshd(scripts/e2e-sshd.sh)に、sftp で送る・片づける・外を断る。
//! 純関数とソースの走査・公開の形(関数の名前と署名)は acceptance_req120.rs の先頭(implementer はそれに従う)。
//!
//! 持ち場: AC-120-4 の Rust の部分(送ると置き場所に同じ中身で書ける。空白・日本語の名前)・AC-120-3 の実行の部分(許された置き場所の外への書き込みは
//! sshd に何も作らずに断る・ssh の root の `write_text` は今のまま断る)・AC-120-6(8 日前だけ消える)・契約3(親も 0700 で作る・一時の名前で書いて
//! 名前を変える)・契約5 の Rust の部分(リモートの絶対パス=`~` を解いたもの)・契約7 の Rust の部分(上限を超えたら何も送らない)・契約8(消すのに
//! 失敗しても送る)・契約11(ログに中身・名前・パスを書かない)。AC-120-5 のうち、つながらないホストがエラーになるところ。
//!
//! ## テスト用の sshd(外のネットワークに出ない・本物の ~/.ssh に触らない)
//! - `scripts/e2e-sshd.sh start <dir>`(127.0.0.1 の空きポート・使い捨ての鍵と ssh-agent・偽の HOME・`vellis-e2e` の別名)。`<dir>` は
//!   `CARGO_TARGET_TMPDIR`(この worktree の `src-tauri/target/tmp`)の下の一時のフォルダ。ソケットだけは、パスの長さの制限のため、スクリプトが
//!   `$TMPDIR` の短いフォルダに置く(`clean`/`stop` で消える)
//! - `VELLIS_E2E_SSHD_SFTP_HOME=1`(このテストのためにスクリプトに足した選び): sftp を偽の HOME で始める(`internal-sftp -d <dir>/home`)。
//!   これで sftp の realpath(".")=リモートのホームが `<dir>/home` になり、`~/.cache/vellis/drops` が一時のフォルダの中に作られる(本物のホームに書かない)
//! - このプロセスの `HOME`・`PATH`・`SSH_AUTH_SOCK` を `e2e-sshd.sh exec <dir> -- env` の値にする(russh は `$HOME/.ssh/known_hosts` を読み、
//!   `ssh -G vellis-e2e` は PATH の先頭の包みが使い捨ての設定で解く)。環境はプロセスで 1 つなので、このファイルのテストは 1 つずつ動かす(ロック)。
//!   終わったら戻して sshd を止める
//! - リモートはこの Mac そのものなので、書けたものは std::fs で読んで確かめ、事前に置くフォルダも std::fs で作る
//! - 既存の、本物のプログラムを使うテスト(acceptance_issue1072.rs の tmux)と同じく、既定の `cargo test` で動く(ignore にしない)。
//!   `/usr/sbin/sshd` が無ければ赤
//!
//! ## 赤の源
//! `vellis_lib::fs::ssh_drop`・`vellis_lib::fs::ssh_write`・`SshProvider::{remote_home, write_file_within, send_drop}` が無いので、コンパイルで赤。
//!
//! ## 判断の記録(test-writer 2026-12-20)
//! - 片づけで、消せないもの(書き込みのできないフォルダの中身)があっても、ほかの古いフォルダは消し、送りは続ける(契約8「消すのに失敗しても
//!   送るのは続ける」を、片づけの残りにも当てた)
//! - 古いフォルダの中のシンボリックリンクはリンクだけを消し、リンクの先(置き場所の外)は消さない(契約4 の「書いてよいのは drops の下だけ」)。
//!   形の合う名前のリンクそのものを消すかどうかは固定しない(先が残ることだけ見る)
//! - 上限を超えたときは、片づけもしない(何も送らない=接続しない。契約7)
//! - 作るフォルダの権限は、無かったものすべて(`.cache`・`.cache/vellis`・`drops`・日時のフォルダ)を 0700 で見る。あったものの権限は変えない
//!   ことまでは固定しない

use std::collections::{BTreeMap, BTreeSet};
use std::ffi::OsString;
use std::os::unix::fs::{symlink, PermissionsExt};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use chrono::{Duration as ChronoDuration, NaiveDate, NaiveDateTime};
use tracing_subscriber::fmt::MakeWriter;
use tracing_subscriber::EnvFilter;

use vellis_lib::errors::FsError;
use vellis_lib::fs::provider::FileProvider;
use vellis_lib::fs::ssh::SshProvider;
use vellis_lib::fs::ssh_drop::{drop_folder_name, drops_root, safe_file_name, unique_file_names, DropFile, DROP_MAX_TOTAL_BYTES};
use vellis_lib::fs::uri::Authority;

// ---------------------------------------------------------------------------
// テスト用の sshd
// ---------------------------------------------------------------------------

static SSHD_LOCK: Mutex<()> = Mutex::new(());

fn lock() -> MutexGuard<'static, ()> {
    SSHD_LOCK.lock().unwrap_or_else(|e| e.into_inner())
}

fn script() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/e2e-sshd.sh")
}

const APP_ENV: [&str; 3] = ["HOME", "PATH", "SSH_AUTH_SOCK"];

struct Sshd {
    tmp: Option<tempfile::TempDir>,
    /// The state dir (`pwd -P` of the temp dir).
    dir: PathBuf,
    /// The fake home: the remote home sftp starts in.
    home: PathBuf,
    alias: String,
    saved_env: Vec<(&'static str, Option<OsString>)>,
}

impl Sshd {
    fn start() -> Sshd {
        assert!(Path::new("/usr/sbin/sshd").exists(), "/usr/sbin/sshd is on this Mac and the CI runner");
        let base = Path::new(env!("CARGO_TARGET_TMPDIR"));
        std::fs::create_dir_all(base).unwrap();
        let tmp = tempfile::Builder::new().prefix("req120-").tempdir_in(base).unwrap();
        let mut cmd = Command::new(script());
        cmd.arg("start").arg(tmp.path()).env("VELLIS_E2E_SSHD_SFTP_HOME", "1");
        for k in ["VELLIS_E2E_SSHD_DIR", "VELLIS_E2E_SSHD_PORT", "VELLIS_E2E_SSHD_TOFU", "VELLIS_E2E_SSHD_NO_AGENT", "VELLIS_E2E_SSHD_TMUX_TMPDIR"] {
            cmd.env_remove(k);
        }
        let out = cmd.output().expect("run scripts/e2e-sshd.sh start");
        assert!(out.status.success(), "e2e-sshd.sh start failed:\n{}", String::from_utf8_lossy(&out.stderr));
        let exports = parse_exports(&String::from_utf8_lossy(&out.stdout));
        let dir = PathBuf::from(&exports["VELLIS_E2E_SSHD_DIR"]);
        let alias = exports["VELLIS_E2E_SSH_ALIAS"].clone();

        let env_out = Command::new(script()).arg("exec").arg(&dir).arg("--").arg("/usr/bin/env").output().expect("e2e-sshd.sh exec env");
        assert!(env_out.status.success(), "e2e-sshd.sh exec env failed:\n{}", String::from_utf8_lossy(&env_out.stderr));
        let app_env: BTreeMap<String, String> = String::from_utf8_lossy(&env_out.stdout)
            .lines()
            .filter_map(|l| l.split_once('=').map(|(k, v)| (k.to_string(), v.to_string())))
            .collect();
        let mut saved_env = Vec::new();
        for k in APP_ENV {
            saved_env.push((k, std::env::var_os(k)));
            let v = app_env.get(k).unwrap_or_else(|| panic!("the app env has {k}"));
            std::env::set_var(k, v);
        }
        let home = dir.join("home");
        assert_eq!(std::env::var("HOME").unwrap(), home.to_str().unwrap(), "the fake home");
        Sshd { tmp: Some(tmp), dir, home, alias, saved_env }
    }

    fn authority(&self) -> Authority {
        Authority { user: None, host: self.alias.clone(), port: None }
    }

    fn home_str(&self) -> String {
        self.home.to_str().unwrap().to_string()
    }

    fn run(&self, sub: &str) {
        let out = Command::new(script()).arg(sub).arg(&self.dir).output().unwrap();
        assert!(out.status.success(), "e2e-sshd.sh {sub}: {}", String::from_utf8_lossy(&out.stderr));
    }
}

impl Drop for Sshd {
    fn drop(&mut self) {
        for (k, v) in self.saved_env.drain(..) {
            match v {
                Some(v) => std::env::set_var(k, v),
                None => std::env::remove_var(k),
            }
        }
        let _ = Command::new(script()).arg("stop").arg(&self.dir).output();
        // Give back write permission anywhere a test took it away, so the temp dir can go.
        restore_permissions(&self.dir);
        drop(self.tmp.take());
    }
}

fn restore_permissions(dir: &Path) {
    let Ok(meta) = std::fs::symlink_metadata(dir) else { return };
    if meta.is_dir() {
        let _ = std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700));
        if let Ok(entries) = std::fs::read_dir(dir) {
            for e in entries.flatten() {
                restore_permissions(&e.path());
            }
        }
    }
}

/// `export KEY='VALUE'` lines (the harness exports of e2e-sshd.sh).
fn parse_exports(text: &str) -> BTreeMap<String, String> {
    text.lines()
        .filter_map(|l| l.strip_prefix("export "))
        .filter_map(|l| l.split_once('='))
        .map(|(k, v)| (k.to_string(), v.trim_matches('\'').trim_matches('"').to_string()))
        .collect()
}

// ---------------------------------------------------------------------------
// 道具
// ---------------------------------------------------------------------------

fn at(y: i32, mo: u32, d: u32, h: u32, mi: u32, s: u32) -> NaiveDateTime {
    NaiveDate::from_ymd_opt(y, mo, d).unwrap().and_hms_opt(h, mi, s).unwrap()
}

fn file(name: &str, bytes: &[u8]) -> DropFile {
    DropFile { name: name.to_string(), bytes: bytes.to_vec() }
}

/// Every path under `root` (relative, `/`-separated), with `d` / `f` / `l`. Links are not followed.
fn tree(root: &Path) -> BTreeSet<String> {
    fn walk(dir: &Path, base: &Path, out: &mut BTreeSet<String>) {
        let Ok(entries) = std::fs::read_dir(dir) else { return };
        for e in entries.flatten() {
            let path = e.path();
            let meta = std::fs::symlink_metadata(&path).unwrap();
            let rel = path.strip_prefix(base).unwrap().to_string_lossy().to_string();
            let kind = if meta.file_type().is_symlink() {
                'l'
            } else if meta.is_dir() {
                'd'
            } else {
                'f'
            };
            out.insert(format!("{kind} {rel}"));
            if kind == 'd' {
                walk(&path, base, out);
            }
        }
    }
    let mut out = BTreeSet::new();
    walk(root, root, &mut out);
    out
}

fn names_in(dir: &Path) -> BTreeSet<String> {
    std::fs::read_dir(dir)
        .unwrap_or_else(|e| panic!("{}: {e}", dir.display()))
        .map(|e| e.unwrap().file_name().to_string_lossy().to_string())
        .collect()
}

fn mode_of(path: &Path) -> u32 {
    std::fs::symlink_metadata(path).unwrap_or_else(|e| panic!("{}: {e}", path.display())).permissions().mode() & 0o777
}

fn exists(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok()
}

fn write(path: &Path, bytes: &[u8]) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, bytes).unwrap();
}

/// The log lines (tracing) written while the guard lives: `warn` for everything, `trace` for Vellis's own code.
#[derive(Clone, Default)]
struct Captured(Arc<Mutex<Vec<u8>>>);

impl std::io::Write for Captured {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(buf);
        Ok(buf.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

impl<'a> MakeWriter<'a> for Captured {
    type Writer = Captured;
    fn make_writer(&'a self) -> Self::Writer {
        self.clone()
    }
}

impl Captured {
    fn text(&self) -> String {
        String::from_utf8_lossy(&self.0.lock().unwrap()).to_string()
    }
}

fn capture_logs() -> (Captured, tracing::subscriber::DefaultGuard) {
    let cap = Captured::default();
    let subscriber = tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::new("warn,vellis_lib=trace"))
        .with_writer(cap.clone())
        .with_ansi(false)
        .finish();
    let guard = tracing::subscriber::set_default(subscriber);
    (cap, guard)
}

// ---------------------------------------------------------------------------
// AC-120-4 — 送ると置き場所に同じ中身で書ける(空白・日本語の名前を含む)
// ---------------------------------------------------------------------------

/// 1. リモートのホームは sftp の始まりのフォルダ(`~` を解いた絶対パス)。送ると `<ホーム>/.cache/vellis/drops/<日時>-<4 文字>/` の下に
///    元の名前(同じ名前は ` (2)`・危ない名前は置き換え)で同じ中身が書け、`written` はそのリモートの絶対パス(落とした順)。一時のファイルは残らない。
///    無かったフォルダは 0700 で作る。置き場所の外には何も作らない。ログに中身・名前・パスが出ない(契約11)。
#[tokio::test]
async fn ac120_4_files_are_written_under_drops_with_the_same_bytes() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::new();
    let auth = sshd.authority();

    let home = provider.remote_home(&auth).await.expect("remote_home over sftp");
    assert_eq!(home, sshd.home_str(), "the remote home is where sftp starts (~ resolved)");
    let root = drops_root(&home);
    let before = tree(&sshd.home);
    assert!(!sshd.home.join(".cache").exists(), "test setup: the fake home has no .cache yet");

    let now = at(2026, 12, 18, 9, 5, 7);
    let random = 0x1234_5678;
    let big: Vec<u8> = (0..=255u8).cycle().take(300_000).collect();
    let specs: Vec<(&str, Vec<u8>)> = vec![
        ("screen shot 1.png", big),
        ("画面の写し.png", b"\x89PNG\r\n\x1a\nMARKER-jp-120".to_vec()),
        ("report.pdf", b"%PDF-1 MARKER-a-120".to_vec()),
        ("report.pdf", b"%PDF-2 MARKER-b-120".to_vec()),
        ("../evil.txt", b"MARKER-evil-120".to_vec()),
        ("empty.txt", Vec::new()),
    ];
    let files: Vec<DropFile> = specs.iter().map(|(n, b)| file(n, b)).collect();
    let names: Vec<String> = specs.iter().map(|(n, _)| safe_file_name(n)).collect();
    let expected_names = unique_file_names(&names);
    assert_eq!(&expected_names[..4], &["screen shot 1.png", "画面の写し.png", "report.pdf", "report (2).pdf"]);

    let (logs, log_guard) = capture_logs();
    let outcome = provider.send_drop(&auth, files, now, random).await.expect("send_drop to the test sshd");
    drop(log_guard);

    let folder_name = drop_folder_name(now, random);
    let folder = format!("{root}/{folder_name}");
    assert_eq!(outcome.folder, folder);
    assert!(outcome.failed.is_empty(), "nothing failed: {:?}", outcome.failed.iter().map(|f| &f.name).collect::<Vec<_>>());
    let expected_paths: Vec<String> = expected_names.iter().map(|n| format!("{folder}/{n}")).collect();
    assert_eq!(outcome.written, expected_paths, "absolute remote paths, in the order dropped");
    for (path, (_, bytes)) in outcome.written.iter().zip(&specs) {
        assert!(path.starts_with('/'), "{path}: absolute");
        let got = std::fs::read(path).unwrap_or_else(|e| panic!("{path}: {e}"));
        assert!(got == *bytes, "{path}: the same bytes ({} vs {})", got.len(), bytes.len());
    }

    let folder_path = PathBuf::from(&folder);
    assert_eq!(names_in(&folder_path), expected_names.iter().cloned().collect::<BTreeSet<_>>(), "only the files: no temporary names left");
    for dir in [
        sshd.home.join(".cache"),
        sshd.home.join(".cache/vellis"),
        sshd.home.join(".cache/vellis/drops"),
        folder_path.clone(),
    ] {
        assert_eq!(mode_of(&dir), 0o700, "{} is made with 0700", dir.display());
    }

    let rel_folder = format!(".cache/vellis/drops/{folder_name}");
    for entry in tree(&sshd.home).difference(&before) {
        let rel = &entry[2..];
        assert!(
            [".cache", ".cache/vellis", ".cache/vellis/drops", rel_folder.as_str()].contains(&rel) || rel.starts_with(&format!("{rel_folder}/")),
            "{entry}: nothing is made outside the drops folder"
        );
    }
    for p in ["evil.txt", ".cache/evil.txt", ".cache/vellis/evil.txt", ".cache/vellis/drops/evil.txt"] {
        assert!(!exists(&sshd.home.join(p)), "{p} must not exist");
    }
    assert!(!exists(&sshd.dir.join("evil.txt")));

    let text = logs.text();
    for secret in ["MARKER-", "screen shot 1", "画面の写し", "report", "evil", folder_name.as_str(), root.as_str(), home.as_str()] {
        assert!(!text.contains(secret), "the log must not carry {secret:?} (契約11):\n{text}");
    }
}

// ---------------------------------------------------------------------------
// AC-120-3 — 許された置き場所の外は sshd に何も作らずに断る・write_text は今のまま断る
// ---------------------------------------------------------------------------

/// 2. 土台の `write_file_within`: 置き場所の外(`..`・外の絶対パス・`drops-evil`・置き場所そのもの・相対)は PermissionDenied で、
///    リモートに何も作らない(フォルダも作らない)。下なら書け、無い親は 0700 で作り、一時のファイルを残さない。
#[tokio::test]
async fn ac120_3_write_file_within_refuses_outside_and_creates_nothing() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::new();
    let auth = sshd.authority();
    let home = provider.remote_home(&auth).await.expect("remote_home");
    let root = drops_root(&home);
    let outside = sshd.dir.join("outside");
    let before_home = tree(&sshd.home);
    let before_dir = tree(&sshd.dir);

    for target in [
        format!("{root}/../escaped.txt"),
        format!("{root}/20261218-090507-ab12/../../escaped.txt"),
        format!("{root}/a/../escaped.txt"),
        format!("{home}/escaped.txt"),
        format!("{home}/.ssh/authorized_keys"),
        format!("{home}/.cache/vellis/drops-evil/escaped.txt"),
        format!("{}/escaped.txt", outside.display()),
        root.clone(),
        format!("{root}/"),
        "escaped.txt".to_string(),
        ".cache/vellis/drops/escaped.txt".to_string(),
        format!("{root}/x\0/../../../escaped.txt"),
    ] {
        match provider.write_file_within(&auth, &root, &target, b"MARKER-escaped").await {
            Err(FsError::PermissionDenied(_)) => {}
            other => panic!("{target:?} must be refused with PermissionDenied, got {other:?}"),
        }
    }
    assert_eq!(tree(&sshd.home), before_home, "nothing was made in the remote home");
    assert_eq!(tree(&sshd.dir), before_dir, "nothing was made anywhere in the test's folder");

    let target = format!("{root}/20261218-090507-ab12/sub/ok.txt");
    provider.write_file_within(&auth, &root, &target, b"MARKER-ok").await.expect("a target under the allowed root is written");
    assert_eq!(std::fs::read(&target).unwrap(), b"MARKER-ok");
    let second = format!("{root}/20261218-090507-ab12/sub/second.txt");
    provider.write_file_within(&auth, &root, &second, b"MARKER-second").await.expect("a second file");
    assert_eq!(std::fs::read(&target).unwrap(), b"MARKER-ok", "the first file is untouched");
    assert_eq!(std::fs::read(&second).unwrap(), b"MARKER-second");
    let sub = PathBuf::from(format!("{root}/20261218-090507-ab12/sub"));
    let only: BTreeSet<String> = ["ok.txt", "second.txt"].iter().map(|s| s.to_string()).collect();
    assert_eq!(names_in(&sub), only, "no temporary names left");
    for dir in [
        sshd.home.join(".cache"),
        sshd.home.join(".cache/vellis"),
        PathBuf::from(&root),
        PathBuf::from(format!("{root}/20261218-090507-ab12")),
        sub,
    ] {
        assert_eq!(mode_of(&dir), 0o700, "{} is made with 0700", dir.display());
    }
}

/// 3. 送りで接続が開いたあとでも、ssh の root の `write_text` は Unsupported のまま(置き場所の下の URI でも)。何も書かない。
#[tokio::test]
async fn ac120_3_write_text_stays_unsupported_over_a_live_connection() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::new();
    let auth = sshd.authority();
    let outcome = provider.send_drop(&auth, vec![file("a.txt", b"MARKER-a")], at(2026, 12, 18, 9, 5, 7), 7).await.expect("send_drop");
    let note = format!("{}/note.md", outcome.folder);
    for path in [note.clone(), format!("{}/a.txt", outcome.folder), format!("{}/memo.md", sshd.home_str())] {
        let uri = format!("ssh://{}{}", sshd.alias, path);
        match provider.write_text(&uri, "MARKER-write-text").await {
            Err(FsError::Unsupported(_)) => {}
            other => panic!("{uri}: write_text must stay Unsupported, got {other:?}"),
        }
    }
    assert!(!exists(Path::new(&note)));
    assert!(!exists(&sshd.home.join("memo.md")));
    assert_eq!(std::fs::read(format!("{}/a.txt", outcome.folder)).unwrap(), b"MARKER-a", "the sent file is untouched");
}

// ---------------------------------------------------------------------------
// AC-120-6 — 片づけ: 8 日前のものだけ消える
// ---------------------------------------------------------------------------

/// 4. 8 日前(中身・入れ子・リンク入り)・6 日前・形の違う名前のフォルダを置いて送ると、8 日前のものだけが中身ごと消える。
///    古いフォルダの中のリンクの先(置き場所の外)は消えない。新しいフォルダには送ったものが書ける。
#[tokio::test]
async fn ac120_6_sending_removes_only_the_folders_older_than_seven_days() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::new();
    let auth = sshd.authority();
    let now = at(2026, 12, 20, 12, 0, 0);
    let root = sshd.home.join(".cache/vellis/drops");

    let outside = sshd.dir.join("outside");
    write(&outside.join("keep.txt"), b"outside-keep");
    write(&outside.join("dir/inner.txt"), b"outside-inner");
    write(&outside.join("dir2/keep2.txt"), b"outside-keep2");

    let old = root.join(drop_folder_name(now - ChronoDuration::days(8), 1));
    write(&old.join("a.png"), b"old-a");
    write(&old.join("nested/deep/b.txt"), b"old-b");
    symlink(outside.join("keep.txt"), old.join("link.txt")).unwrap();
    symlink(outside.join("dir"), old.join("linkdir")).unwrap();
    let old_link = root.join(drop_folder_name(now - ChronoDuration::days(9), 3));
    symlink(outside.join("dir2"), &old_link).unwrap();
    let young = root.join(drop_folder_name(now - ChronoDuration::days(6), 2));
    write(&young.join("c.png"), b"young-c");
    let others = ["notes", "20201218-090507", "old-20201218-090507-ab12", "20201218-090507-AB12"];
    for name in others {
        write(&root.join(name).join("x.txt"), name.as_bytes());
    }

    let outcome = provider.send_drop(&auth, vec![file("new.png", b"MARKER-new")], now, 99).await.expect("send_drop");

    assert!(!exists(&old), "the 8-day-old folder is removed with what is in it");
    assert!(exists(&young.join("c.png")), "the 6-day-old folder stays");
    assert_eq!(std::fs::read(young.join("c.png")).unwrap(), b"young-c");
    for name in others {
        assert_eq!(std::fs::read(root.join(name).join("x.txt")).unwrap(), name.as_bytes(), "{name}: another shape is never touched");
    }
    assert_eq!(std::fs::read(outside.join("keep.txt")).unwrap(), b"outside-keep", "a link's target outside drops stays");
    assert_eq!(std::fs::read(outside.join("dir/inner.txt")).unwrap(), b"outside-inner", "a linked folder's contents stay");
    assert_eq!(std::fs::read(outside.join("dir2/keep2.txt")).unwrap(), b"outside-keep2", "a linked old-shaped folder's contents stay");
    let folder = root.join(drop_folder_name(now, 99));
    assert_eq!(outcome.folder, folder.to_str().unwrap());
    assert_eq!(outcome.written, vec![format!("{}/new.png", folder.display())]);
    assert_eq!(std::fs::read(folder.join("new.png")).unwrap(), b"MARKER-new");
}

/// 5. 消せない古いフォルダ(書き込みのできないフォルダの中身)があっても、ほかの古いフォルダは消し、送りは続く(契約8)。
#[tokio::test]
async fn ac120_6_a_folder_that_cannot_be_removed_does_not_stop_the_send() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::new();
    let auth = sshd.authority();
    let now = at(2026, 12, 20, 12, 0, 0);
    let root = sshd.home.join(".cache/vellis/drops");

    let stuck = root.join(drop_folder_name(now - ChronoDuration::days(8), 1));
    write(&stuck.join("locked/f.txt"), b"stuck");
    std::fs::set_permissions(stuck.join("locked"), std::fs::Permissions::from_mode(0o500)).unwrap();
    let older = root.join(drop_folder_name(now - ChronoDuration::days(10), 2));
    write(&older.join("g.txt"), b"older");

    let result = provider.send_drop(&auth, vec![file("new.png", b"MARKER-new")], now, 5).await;
    std::fs::set_permissions(stuck.join("locked"), std::fs::Permissions::from_mode(0o700)).unwrap();
    let outcome = result.expect("the send goes on although the cleanup failed");

    assert!(outcome.failed.is_empty());
    let folder = root.join(drop_folder_name(now, 5));
    assert_eq!(outcome.written, vec![format!("{}/new.png", folder.display())]);
    assert_eq!(std::fs::read(folder.join("new.png")).unwrap(), b"MARKER-new");
    assert!(exists(&stuck.join("locked/f.txt")), "test setup: the locked file could not be removed");
    assert!(!exists(&older), "the other old folder is still removed");
}

// ---------------------------------------------------------------------------
// 契約7・AC-120-5 の Rust の部分 — 上限を超えたら何も送らない・つながらないホストはエラー
// ---------------------------------------------------------------------------

/// 6. 合計が 100MB を 1 バイト超えたら FileTooLarge で、何も作らず、片づけもしない。
#[tokio::test]
async fn ac120_7_over_the_limit_sends_nothing() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::new();
    let auth = sshd.authority();
    let now = at(2026, 12, 20, 12, 0, 0);
    let old = sshd.home.join(".cache/vellis/drops").join(drop_folder_name(now - ChronoDuration::days(8), 1));
    write(&old.join("a.png"), b"old-a");
    let before = tree(&sshd.home);

    let half = (DROP_MAX_TOTAL_BYTES / 2) as usize;
    let files = vec![
        DropFile { name: "a.bin".to_string(), bytes: vec![0u8; half + 1] },
        DropFile { name: "b.bin".to_string(), bytes: vec![0u8; DROP_MAX_TOTAL_BYTES as usize - half] },
    ];
    match provider.send_drop(&auth, files, now, 1).await {
        Err(FsError::FileTooLarge(_)) => {}
        other => panic!("over 100 MB in total must be FileTooLarge, got {:?}", other.map(|o| o.written)),
    }
    assert_eq!(tree(&sshd.home), before, "nothing is sent, made or cleaned up");
}

/// 7. つながらないホスト(sshd を止めた)はエラーで戻り(上限の時間の中で)、何も作らない。エラーの文に中身が入らない。
#[tokio::test]
async fn ac120_5_an_unreachable_host_is_an_error() {
    let _g = lock();
    let sshd = Sshd::start();
    sshd.run("pause");
    let provider = SshProvider::with_connect_timeout(Duration::from_secs(5));
    let auth = sshd.authority();
    let before = tree(&sshd.home);
    let started = Instant::now();
    let result = provider.send_drop(&auth, vec![file("a.txt", b"MARKER-unreachable")], at(2026, 12, 18, 9, 5, 7), 1).await;
    let elapsed = started.elapsed();
    match result {
        Err(FsError::FileTooLarge(_)) => panic!("not a size error"),
        Err(e) => assert!(!e.to_string().contains("MARKER-"), "the error does not carry the contents: {e}"),
        Ok(o) => panic!("an unreachable host must be an error, got {:?}", o.written),
    }
    assert!(elapsed < Duration::from_secs(20), "it fails within the connect timeout ({elapsed:?})");
    assert_eq!(tree(&sshd.home), before);
}

// ---------------------------------------------------------------------------
// /code-review 2 回目(2026-12-20・79421f90)— 既存のファイルの置き換え(要件121 と共有する土台)・空の送り
//
// 契約(test-writer 2026-12-20 周回4):
// - `write_file_within` と `write_file_in_made_dir_within`(send_drop の中)は、置き場所の下の **既存の通常ファイル** を置き換えて書ける
//   (OpenSSH の sftp v3 の rename は宛先があると失敗するので、posix-rename@openssh.com か、宛先が通常ファイルのときだけ消してから rename)。
//   一時のファイルは残らない。置き換えの途中で失敗したときに元のファイルが残ることまでは固定しない
// - 宛先がフォルダ・シンボリックリンク(先が drops の外・先の無いリンクも)なら触らずに断る(Err。send_drop では failed)。
//   フォルダとその中身・リンクそのもの・リンクの先は変わらず、リンクの先の無いところにも何も作らない
// - send_drop に 0 件を渡したら、何も作らず、片づけもしない(Ok なら written・failed とも空。Err でもよい)
// 赤の源: 置き換え(1・2)は今の実装では rename が失敗して Err / failed。宛先がフォルダ・リンク(3・4)は今も断るので緑のことがある
// (posix-rename にしたときにリンクを置き換えてしまわないことの見張り)。空の送り(5)は今の実装では空の drops フォルダを作り片づけも走るので赤。
// ---------------------------------------------------------------------------

/// 8. write_file_within は既存の通常ファイルを置き換える(長い中身 → 短い中身でも後ろが残らない)。一時のファイルは残らない。
#[tokio::test]
async fn ac120_4_write_file_within_replaces_an_existing_file() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::new();
    let auth = sshd.authority();
    let home = provider.remote_home(&auth).await.expect("remote_home");
    let root = drops_root(&home);
    let dir = PathBuf::from(format!("{root}/20261218-090507-ab12"));
    let target = dir.join("note.md");
    write(&target, b"MARKER-old-contents-that-are-long");
    write(&dir.join("other.txt"), b"MARKER-other");
    let target_s = target.to_str().unwrap().to_string();

    provider
        .write_file_within(&auth, &root, &target_s, b"MARKER-new-longer-contents-than-before-0123456789")
        .await
        .expect("an existing plain file under the allowed root is replaced");
    assert_eq!(std::fs::read(&target).unwrap(), b"MARKER-new-longer-contents-than-before-0123456789");
    provider.write_file_within(&auth, &root, &target_s, b"MARKER-short").await.expect("replaced again");
    assert_eq!(std::fs::read(&target).unwrap(), b"MARKER-short", "nothing of the longer contents is left");
    assert!(std::fs::symlink_metadata(&target).unwrap().file_type().is_file(), "still a plain file");
    assert_eq!(std::fs::read(dir.join("other.txt")).unwrap(), b"MARKER-other", "another file in the folder is untouched");
    let only: BTreeSet<String> = ["note.md", "other.txt"].iter().map(|s| s.to_string()).collect();
    assert_eq!(names_in(&dir), only, "no temporary names left");
}

/// 9. send_drop(write_file_in_made_dir_within)も、同じ名前の日時のフォルダに同じ名前のファイルがあれば置き換える。
#[tokio::test]
async fn ac120_4_send_drop_replaces_an_existing_file_in_its_folder() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::new();
    let auth = sshd.authority();
    let now = at(2026, 12, 20, 12, 0, 0);
    let folder = sshd.home.join(".cache/vellis/drops").join(drop_folder_name(now, 42));
    write(&folder.join("a.txt"), b"MARKER-old-a-with-a-long-tail");

    let outcome = provider.send_drop(&auth, vec![file("a.txt", b"MARKER-new-a")], now, 42).await.expect("send_drop");
    assert!(outcome.failed.is_empty(), "nothing failed: {:?}", outcome.failed.iter().map(|f| &f.reason).collect::<Vec<_>>());
    let path = folder.join("a.txt");
    assert_eq!(outcome.written, vec![path.to_str().unwrap().to_string()]);
    assert_eq!(std::fs::read(&path).unwrap(), b"MARKER-new-a", "the existing file is replaced");
    let only: BTreeSet<String> = ["a.txt".to_string()].into_iter().collect();
    assert_eq!(names_in(&folder), only, "no temporary names left");
}

/// 10. 宛先がフォルダなら断り、フォルダとその中身は残る。一時のファイルは残らない。
#[tokio::test]
async fn ac120_3_write_file_within_refuses_a_folder_as_the_target() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::new();
    let auth = sshd.authority();
    let home = provider.remote_home(&auth).await.expect("remote_home");
    let root = drops_root(&home);
    let dir = PathBuf::from(format!("{root}/20261218-090507-ab12"));
    let target = dir.join("pics");
    write(&target.join("inner.png"), b"MARKER-inner");
    let before = tree(&sshd.home);

    let result = provider.write_file_within(&auth, &root, target.to_str().unwrap(), b"MARKER-over-a-folder").await;
    assert!(result.is_err(), "a folder is not replaced by a file");
    assert!(std::fs::symlink_metadata(&target).unwrap().is_dir(), "the folder stays");
    assert_eq!(std::fs::read(target.join("inner.png")).unwrap(), b"MARKER-inner", "what is in it stays");
    assert_eq!(tree(&sshd.home), before, "nothing else is made (no temporary file left)");
}

/// 11. 宛先が drops の外を指すシンボリックリンク(先のあるもの・先の無いもの)なら断り、リンクの先を書き換えず、先の無いところに作らない。
///     リンクそのものも残る。send_drop の中(write_file_in_made_dir_within)でも同じで、その名前は failed に入る。
#[tokio::test]
async fn ac120_3_a_symbolic_link_as_the_target_is_not_written_through() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::new();
    let auth = sshd.authority();
    let home = provider.remote_home(&auth).await.expect("remote_home");
    let root = drops_root(&home);
    let outside = sshd.dir.join("outside");
    write(&outside.join("keep.txt"), b"outside-keep");
    let now = at(2026, 12, 20, 12, 0, 0);
    let dir = PathBuf::from(&root).join(drop_folder_name(now, 7));
    std::fs::create_dir_all(&dir).unwrap();
    let link = dir.join("link.txt");
    let dangling = dir.join("dangling.txt");
    symlink(outside.join("keep.txt"), &link).unwrap();
    symlink(outside.join("never.txt"), &dangling).unwrap();
    let before_home = tree(&sshd.home);

    for target in [&link, &dangling] {
        let result = provider.write_file_within(&auth, &root, target.to_str().unwrap(), b"MARKER-through-a-link").await;
        assert!(result.is_err(), "{}: a link is not written through or replaced", target.display());
    }
    assert_eq!(std::fs::read(outside.join("keep.txt")).unwrap(), b"outside-keep", "the link's target is not rewritten");
    assert!(!exists(&outside.join("never.txt")), "nothing is made where a dangling link points");
    for (l, to) in [(&link, outside.join("keep.txt")), (&dangling, outside.join("never.txt"))] {
        assert!(std::fs::symlink_metadata(l).unwrap().file_type().is_symlink(), "{}: the link stays", l.display());
        assert_eq!(std::fs::read_link(l).unwrap(), to, "{}: pointing where it did", l.display());
    }
    assert_eq!(tree(&sshd.home), before_home, "nothing else is made (no temporary file left)");

    let outcome = provider.send_drop(&auth, vec![file("link.txt", b"MARKER-dropped-on-a-link")], now, 7).await.expect("send_drop");
    assert!(outcome.written.is_empty(), "nothing is written through the link: {:?}", outcome.written);
    assert_eq!(outcome.failed.iter().map(|f| f.name.as_str()).collect::<Vec<_>>(), vec!["link.txt"], "the file is told as failed");
    assert_eq!(std::fs::read(outside.join("keep.txt")).unwrap(), b"outside-keep", "the link's target is not rewritten by send_drop");
    assert!(std::fs::symlink_metadata(&link).unwrap().file_type().is_symlink(), "the link stays");
    assert_eq!(names_in(&dir), ["dangling.txt", "link.txt"].iter().map(|s| s.to_string()).collect::<BTreeSet<_>>(), "no temporary names left");
}

/// 12. 0 件の send_drop は、何も作らず(drops も日時のフォルダも)、片づけもしない(8 日前のフォルダが残る)。
#[tokio::test]
async fn ac120_2_sending_no_files_makes_and_cleans_nothing() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::new();
    let auth = sshd.authority();
    let now = at(2026, 12, 20, 12, 0, 0);
    let old = sshd.home.join(".cache/vellis/drops").join(drop_folder_name(now - ChronoDuration::days(8), 1));
    write(&old.join("a.png"), b"old-a");
    let before = tree(&sshd.home);

    match provider.send_drop(&auth, Vec::new(), now, 3).await {
        Ok(outcome) => {
            assert!(outcome.written.is_empty() && outcome.failed.is_empty(), "nothing is sent: {:?}", outcome.written);
        }
        Err(_) => {}
    }
    assert!(!exists(&sshd.home.join(".cache/vellis/drops").join(drop_folder_name(now, 3))), "no empty drop folder is made");
    assert!(exists(&old.join("a.png")), "the cleanup does not run for nothing");
    assert_eq!(tree(&sshd.home), before, "nothing is made or removed");
}

// ---------------------------------------------------------------------------
// /code-review 4 回目(2026-12-20・e2cd519a)— 置き換えで元のファイルを失わない(要件121 と共有)・長い名前
//
// 契約(test-writer 2026-12-20 周回6。くわしくは acceptance_req120_review4.rs の先頭):
// - 置き換えは「同じフォルダの `.vellis-bak-…` へ退避 → temp を宛先へ rename → 退避を消す」。2 つ目の rename が失敗したら退避を宛先に戻す。
//   成功のあとに退避も temp も残らない。途中で失敗したら元のファイルが残り、退避も temp も残らない。フォルダ・リンクは今のまま断る
// - send_drop の書く名前は 1 つの部分が 255 バイト以内(拡張子を残し、UTF-8 の文字の途中で切らない。` (2)` を付けても)。
//   一時の名前・退避の名前も 255 バイト以内(元の名前を含めない)
// 赤の源: 15 は今の safe_file_name が長い名前をそのまま返し、sshd 側が `File name too long` で断るので failed が空でなく赤。
// 13・14 は今の実装でも緑のことがある(退避を足したときに、退避が残らない・1 つ目の rename で失敗したら元が残ることの見張り)。
// 2 つ目の rename だけを外から確実に失敗させる方法が無いので、その順は acceptance_req120_review4.rs の 18 でソースを走査して固定する。
// ---------------------------------------------------------------------------

/// `.vellis-bak-` / `.vellis-tmp-` で始まる名前(退避・一時のファイル)が `root` の下のどこにも無いこと。
fn assert_no_backup_or_temp(root: &Path, when: &str) {
    for entry in tree(root) {
        let name = entry.rsplit('/').next().unwrap_or(&entry);
        let name = name.strip_prefix("f ").or_else(|| name.strip_prefix("d ")).or_else(|| name.strip_prefix("l ")).unwrap_or(name);
        assert!(
            !name.starts_with(".vellis-bak-") && !name.starts_with(".vellis-tmp-"),
            "{when}: no backup or temporary file is left ({entry})"
        );
    }
}

/// 13. 置き換えを何度くり返しても(write_file_within・send_drop の両方)、退避(`.vellis-bak-…`)も temp(`.vellis-tmp-…`)も残らず、
///     中身は最後に書いたもの。フォルダの中のほかのファイルは変わらない。
#[tokio::test]
async fn ac120_4_replacing_leaves_no_backup_or_temporary_file() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::new();
    let auth = sshd.authority();
    let home = provider.remote_home(&auth).await.expect("remote_home");
    let root = drops_root(&home);
    let dir = PathBuf::from(format!("{root}/20261218-090507-ab12"));
    let target = dir.join("note.md");
    write(&target, b"MARKER-first");
    write(&dir.join("other.txt"), b"MARKER-other");
    let target_s = target.to_str().unwrap().to_string();

    for i in 0..4 {
        let body = format!("MARKER-round-{i}-{}", "z".repeat(i * 50));
        provider.write_file_within(&auth, &root, &target_s, body.as_bytes()).await.unwrap_or_else(|e| panic!("round {i}: {e}"));
        assert_eq!(std::fs::read(&target).unwrap(), body.as_bytes(), "round {i}: the latest contents");
        assert_no_backup_or_temp(&sshd.home, &format!("write_file_within round {i}"));
    }
    let only: BTreeSet<String> = ["note.md", "other.txt"].iter().map(|s| s.to_string()).collect();
    assert_eq!(names_in(&dir), only);
    assert_eq!(std::fs::read(dir.join("other.txt")).unwrap(), b"MARKER-other");

    let now = at(2026, 12, 20, 12, 0, 0);
    let folder = sshd.home.join(".cache/vellis/drops").join(drop_folder_name(now, 9));
    for i in 0..3 {
        let body = format!("MARKER-drop-{i}");
        let outcome = provider
            .send_drop(&auth, vec![file("a.txt", body.as_bytes()), file("b.txt", b"MARKER-b")], now, 9)
            .await
            .expect("send_drop");
        assert!(outcome.failed.is_empty(), "round {i}: nothing failed: {:?}", outcome.failed.iter().map(|f| &f.reason).collect::<Vec<_>>());
        assert_eq!(std::fs::read(folder.join("a.txt")).unwrap(), body.as_bytes(), "round {i}: replaced");
        assert_no_backup_or_temp(&sshd.home, &format!("send_drop round {i}"));
    }
    let only: BTreeSet<String> = ["a.txt", "b.txt"].iter().map(|s| s.to_string()).collect();
    assert_eq!(names_in(&folder), only);
}

/// Takes the `uchg` flag off `path` when the test ends (so the temp dir can be removed).
struct Unlocked(PathBuf);

impl Drop for Unlocked {
    fn drop(&mut self) {
        let _ = Command::new("/usr/bin/chflags").arg("nouchg").arg(&self.0).output();
    }
}

/// 14. 置き換えが途中で失敗しても(宛先が変えられないファイル= `chflags uchg`。退避の rename も消すこともできない)、元のファイルは
///     同じ中身で残り、退避も temp も残らない。write_file_within は Err、send_drop ではその名前が failed に入り、ほかのファイルは書ける。
#[cfg(target_os = "macos")]
#[tokio::test]
async fn ac120_4_a_failed_replacement_keeps_the_original_file() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::new();
    let auth = sshd.authority();
    let home = provider.remote_home(&auth).await.expect("remote_home");
    let root = drops_root(&home);
    let now = at(2026, 12, 20, 12, 0, 0);
    let dir = PathBuf::from(&root).join(drop_folder_name(now, 11));
    let target = dir.join("keep.md");
    write(&target, b"MARKER-original-contents");
    let out = Command::new("/usr/bin/chflags").arg("uchg").arg(&target).output().expect("chflags");
    assert!(out.status.success(), "test setup: chflags uchg: {}", String::from_utf8_lossy(&out.stderr));
    let _unlocked = Unlocked(target.clone());
    assert!(std::fs::rename(&target, dir.join("x")).is_err(), "test setup: the file cannot be renamed");

    let result = provider.write_file_within(&auth, &root, target.to_str().unwrap(), b"MARKER-new").await;
    assert!(result.is_err(), "a file that cannot be replaced is an error");
    assert_eq!(std::fs::read(&target).unwrap(), b"MARKER-original-contents", "the original file stays as it was");
    assert!(std::fs::symlink_metadata(&target).unwrap().file_type().is_file());
    assert_eq!(names_in(&dir), ["keep.md".to_string()].into_iter().collect::<BTreeSet<_>>(), "no backup or temporary file left");

    let outcome = provider
        .send_drop(&auth, vec![file("keep.md", b"MARKER-dropped"), file("fresh.md", b"MARKER-fresh")], now, 11)
        .await
        .expect("send_drop");
    assert_eq!(outcome.failed.iter().map(|f| f.name.as_str()).collect::<Vec<_>>(), vec!["keep.md"], "the file is told as failed");
    assert_eq!(outcome.written, vec![dir.join("fresh.md").to_str().unwrap().to_string()], "the other file is written");
    assert_eq!(std::fs::read(&target).unwrap(), b"MARKER-original-contents", "send_drop also keeps the original");
    assert_eq!(std::fs::read(dir.join("fresh.md")).unwrap(), b"MARKER-fresh");
    assert_eq!(
        names_in(&dir),
        ["fresh.md", "keep.md"].iter().map(|s| s.to_string()).collect::<BTreeSet<_>>(),
        "no backup or temporary file left"
    );
    assert_no_backup_or_temp(&sshd.home, "after the failed replacement");
}

/// 15. 長い日本語の名前(1 つの部分の上限を超える)も書ける: 名前は 255 バイト以内に切られ(拡張子は残る)、同じ名前の 2 つ目は ` (2)`、
///     中身は同じ。同じ日時のフォルダへもう一度送ると置き換わる(退避・一時の名前も長さの上限に収まる)。退避も temp も残らない。
#[tokio::test]
async fn ac120_4_a_long_japanese_name_is_written_within_255_bytes() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::new();
    let auth = sshd.authority();
    let now = at(2026, 12, 20, 12, 0, 0);
    let long_png = format!("{}.png", "とても長い日本語の名前の画面の写し".repeat(20)); // 1024 bytes, 341 characters
    let long_plain = "拡張子の無いとても長い名前".repeat(30); // 1170 bytes
    assert!(long_png.chars().count() > 255 && long_plain.chars().count() > 255, "test setup: over the limit in characters too (APFS)");

    let send = |round: &'static str| {
        let files = vec![
            file(&long_png, format!("MARKER-{round}-1").as_bytes()),
            file(&long_png, format!("MARKER-{round}-2").as_bytes()),
            file(&long_plain, format!("MARKER-{round}-3").as_bytes()),
        ];
        let provider = &provider;
        let auth = &auth;
        async move { provider.send_drop(auth, files, now, 5).await.expect("send_drop") }
    };

    let mut written_before: Option<Vec<String>> = None;
    for round in ["first", "again"] {
        let outcome = send(round).await;
        assert!(
            outcome.failed.is_empty(),
            "{round}: a long name is written, not refused: {:?}",
            outcome.failed.iter().map(|f| &f.reason).collect::<Vec<_>>()
        );
        assert_eq!(outcome.written.len(), 3, "{round}");
        let names: Vec<String> = outcome.written.iter().map(|p| p.rsplit('/').next().unwrap().to_string()).collect();
        for (i, name) in names.iter().enumerate() {
            assert!(name.len() <= 255, "{round} #{}: {} bytes", i + 1, name.len());
            assert_eq!(std::fs::read(&outcome.written[i]).unwrap(), format!("MARKER-{round}-{}", i + 1).as_bytes(), "{round} #{}", i + 1);
        }
        assert!(names[0].ends_with(".png") && names[1].ends_with(" (2).png"), "{round}: the extension is kept, the second numbered: {names:?}");
        assert!(long_png.starts_with(names[0].trim_end_matches(".png")), "{round}: the start of the name is kept");
        assert!(long_plain.starts_with(names[2].as_str()), "{round}: the start of the name is kept");
        assert_eq!(names.iter().collect::<BTreeSet<_>>().len(), 3, "{round}: all different");
        let folder = PathBuf::from(&outcome.folder);
        assert_eq!(names_in(&folder), names.iter().cloned().collect::<BTreeSet<_>>(), "{round}: only the files");
        assert_no_backup_or_temp(&sshd.home, round);
        if let Some(before) = &written_before {
            assert_eq!(&outcome.written, before, "the second send replaces the same files");
        }
        written_before = Some(outcome.written.clone());
    }
}
