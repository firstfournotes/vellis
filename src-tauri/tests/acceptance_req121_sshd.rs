//! 要件121 の受け入れテスト — 手元に立てたテスト用の sshd(scripts/e2e-sshd.sh)の root に、Explorer へ落としたものを送る相当の操作を
//! `SshProvider::upload_conflicts`・`upload_begin` と `UploadWriter` で行い、リモート(この Mac そのもの)を std::fs で読んで確かめる。
//! 型と署名は acceptance_req121.rs の先頭(implementer はそれに従う)。
//!
//! 持ち場: AC-121-2(root の外・`..`・リンクの先へは書かない・行き先は root そのものと root の下・ssh の root の write_text は今のまま断る)・
//! AC-121-3(ファイル 2 つと入れ子のフォルダを同じ形・同じ中身で書く。チャンク分け・空のファイル・数 MB。書いたあとの一覧に出る)・
//! AC-121-4(Replace・Keep Both・フォルダどうしの合わせ・ファイルとフォルダの重なり・upload_conflicts の戻り)・AC-121-5(一時の名前は書いている
//! 間だけ・abort_file・接続が切れたとき)・AC-121-6(合計 1GiB 超えは書く前に断る・危ない rel_path を断る)・契約8(権限が無い・つながらない)・
//! 契約11(エラーの文とログに名前・中身・パスを出さない)。
//!
//! ## テスト用の sshd(外のネットワークに出ない・本物の ~/.ssh とホームを変えない)
//! acceptance_req120_sshd.rs と同じ作り方: `scripts/e2e-sshd.sh start <dir>`(127.0.0.1 の空きポート・使い捨ての鍵と ssh-agent・偽の HOME・
//! `vellis-e2e` の別名)・`VELLIS_E2E_SSHD_SFTP_HOME=1`(sftp は偽の HOME で始まる)。`<dir>` は `CARGO_TARGET_TMPDIR`(この worktree の
//! `src-tauri/target/tmp`)の下。このプロセスの `HOME`・`PATH`・`SSH_AUTH_SOCK` を差し替えるので、このファイルのテストは 1 つずつ動かす(ロック)。
//! Explorer の root は偽の HOME の下の `proj`(など)にする。
//!
//! ## 赤の源
//! `vellis_lib::fs::ssh_upload` と `SshProvider::{upload_conflicts, upload_begin}`・`UploadWriter` が無いので、コンパイルで赤。
//!
//! ## 判断の記録(test-writer 2026-12-20)
//! - 接続が切れたとき(sshd を止めた=sftp のサーバーのプロセスも止まる)は、リモートの側で一時のファイルを消す相手がいないので、
//!   「元の名前には何も無い(壊れたファイルを残さない)・書き終えたものは残る・ほかに残るのは `.<名前>.vellis-upload-<4 文字>` の一時の名前だけ」
//!   を固定する(一時の名前が残らないことまでは固定しない)。`abort_file` は切れていても待ち続けず戻る
//! - 一時の名前の `<4 文字>` は ASCII の英数字 4 文字と読んだ(文字の種類は要件120 の drop_folder_name の `[0-9a-z]` に限らない)
//! - 権限は「リモートの既定のまま(umask)」(契約5)を、ファイル= 0666 & !umask・フォルダ= 0777 & !umask で見る(umask はこのプロセスの
//!   もの。テスト用の sshd はこのプロセスから立ち上がり、umask を受け継ぐ)。要件120 の 0700 / 0600 にしない
//! - ファイルとフォルダの重なり・リンクとの重なりは、Replace でも Keep Both でも付け直す(契約4)。リンクは upload_conflicts で `Other`
//! - upload_conflicts は、親が無い・親がフォルダでない(ファイル)ものは飛ばす(設計「親が無ければ飛ばす」を、親がファイルのときにも当てた)。
//!   危ない rel_path が混じっていれば PermissionDenied で断る(何も返さない)
//! - 行き先そのものが root の下のシンボリックリンク(先は root の外)のときは、upload_begin で断っても、その後の書き込みで断ってもよい(先に何も
//!   作らないことを固定する)
//! - upload_begin に申告した合計(total_bytes)を超えて write_chunk で書こうとしたら PermissionDenied で断る(ページが申告を偽っても 1GiB の上限を
//!   Rust の側で越えさせない。契約7 を Rust の側の守りとして読んだ)
//! - 一覧が読み直される(AC-121-3)のうち Rust の側は、送ったあとに同じ SshProvider の `list` で新しい名前が見えること(読み直しの呼び出しは
//!   フロントのテスト)

use std::collections::{BTreeMap, BTreeSet};
use std::ffi::OsString;
use std::future::Future;
use std::os::unix::fs::{symlink, PermissionsExt};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use tracing_subscriber::fmt::MakeWriter;
use tracing_subscriber::EnvFilter;

use vellis_lib::errors::FsError;
use vellis_lib::fs::provider::FileProvider;
use vellis_lib::fs::ssh::SshProvider;
use vellis_lib::fs::ssh_upload::{Conflict, ExistingKind, Resolution, UploadItem, UploadKind, UploadWriter, UPLOAD_MAX_TOTAL_BYTES};
use vellis_lib::fs::uri::{Authority, Uri};

// ---------------------------------------------------------------------------
// テスト用の sshd(acceptance_req120_sshd.rs と同じ)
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
    dir: PathBuf,
    home: PathBuf,
    alias: String,
    saved_env: Vec<(&'static str, Option<OsString>)>,
}

impl Sshd {
    fn start() -> Sshd {
        assert!(Path::new("/usr/sbin/sshd").exists(), "/usr/sbin/sshd is on this Mac and the CI runner");
        let base = Path::new(env!("CARGO_TARGET_TMPDIR"));
        std::fs::create_dir_all(base).unwrap();
        let tmp = tempfile::Builder::new().prefix("req121-").tempdir_in(base).unwrap();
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

    /// A folder under the fake home, made empty, to be an Explorer root.
    fn root(&self, name: &str) -> PathBuf {
        let root = self.home.join(name);
        std::fs::create_dir_all(&root).unwrap();
        root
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

const MIB: usize = 1024 * 1024;

fn s(p: &Path) -> String {
    p.to_str().unwrap().to_string()
}

/// One thing dropped: a folder or a file with its contents (in the order the page sends them: a folder before what is in it).
enum Put {
    Dir(String),
    File(String, Vec<u8>),
}

fn dir(rel: &str) -> Put {
    Put::Dir(rel.to_string())
}

fn put(rel: &str, bytes: &[u8]) -> Put {
    Put::File(rel.to_string(), bytes.to_vec())
}

fn items_of(puts: &[Put]) -> Vec<UploadItem> {
    puts.iter()
        .map(|p| match p {
            Put::Dir(rel) => UploadItem { rel_path: rel.clone(), kind: UploadKind::Dir },
            Put::File(rel, bytes) => UploadItem { rel_path: rel.clone(), kind: UploadKind::File { size: bytes.len() as u64 } },
        })
        .collect()
}

fn total_of(puts: &[Put]) -> u64 {
    puts.iter().map(|p| if let Put::File(_, b) = p { b.len() as u64 } else { 0 }).sum()
}

fn item_file(rel: &str, size: u64) -> UploadItem {
    UploadItem { rel_path: rel.to_string(), kind: UploadKind::File { size } }
}

fn item_dir(rel: &str) -> UploadItem {
    UploadItem { rel_path: rel.to_string(), kind: UploadKind::Dir }
}

fn conflict(rel: &str, existing: ExistingKind) -> Conflict {
    Conflict { rel_path: rel.to_string(), existing }
}

/// Bytes that differ from place to place (a wrong offset or a lost chunk shows).
fn pattern(n: usize, seed: u8) -> Vec<u8> {
    (0..n).map(|i| ((i % 251) as u8).wrapping_mul(7).wrapping_add(seed).wrapping_add((i / 251) as u8)).collect()
}

/// Wait for `fut` at most `secs` seconds (an upload must not hang on a lost connection).
async fn within<T>(secs: u64, what: &str, fut: impl Future<Output = T>) -> T {
    tokio::time::timeout(Duration::from_secs(secs), fut).await.unwrap_or_else(|_| panic!("{what} did not return within {secs}s"))
}

/// Send `puts` through `w` the way the page does: a folder is made, a file is started, written in `chunk`-byte chunks (none for an
/// empty file) and finished. Answers the rel paths the writer answered (where each ended up).
async fn send(w: &mut UploadWriter, puts: &[Put], chunk: usize) -> Vec<String> {
    let mut out = Vec::new();
    for p in puts {
        match p {
            Put::Dir(rel) => out.push(within(30, "make_dir", w.make_dir(rel)).await.unwrap_or_else(|e| panic!("make_dir {rel}: {e}"))),
            Put::File(rel, bytes) => {
                within(30, "start_file", w.start_file(rel)).await.unwrap_or_else(|e| panic!("start_file {rel}: {e}"));
                for part in bytes.chunks(chunk) {
                    within(30, "write_chunk", w.write_chunk(part)).await.unwrap_or_else(|e| panic!("write_chunk {rel}: {e}"));
                }
                out.push(within(30, "finish_file", w.finish_file()).await.unwrap_or_else(|e| panic!("finish_file {rel}: {e}")));
            }
        }
    }
    out
}

fn strings(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| s.to_string()).collect()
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

fn set(items: &[&str]) -> BTreeSet<String> {
    items.iter().map(|s| s.to_string()).collect()
}

/// The contents of every plain file under `root` (relative path → bytes).
fn contents(root: &Path) -> BTreeMap<String, Vec<u8>> {
    tree(root)
        .into_iter()
        .filter_map(|e| e.strip_prefix("f ").map(str::to_string))
        .map(|rel| {
            let bytes = std::fs::read(root.join(&rel)).unwrap();
            (rel, bytes)
        })
        .collect()
}

fn names_in(dir: &Path) -> BTreeSet<String> {
    std::fs::read_dir(dir)
        .unwrap_or_else(|e| panic!("{}: {e}", dir.display()))
        .map(|e| e.unwrap().file_name().to_string_lossy().to_string())
        .collect()
}

fn exists(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok()
}

fn write(path: &Path, bytes: &[u8]) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, bytes).unwrap();
}

fn mode_of(path: &Path) -> u32 {
    std::fs::symlink_metadata(path).unwrap_or_else(|e| panic!("{}: {e}", path.display())).permissions().mode() & 0o777
}

/// This process's umask (the test sshd is started from it and keeps it).
fn umask() -> u32 {
    let out = Command::new("/bin/sh").arg("-c").arg("umask").output().expect("sh -c umask");
    u32::from_str_radix(String::from_utf8_lossy(&out.stdout).trim(), 8).expect("an octal umask")
}

/// `.<name>.vellis-upload-<4 characters>` for the file `name` (契約5).
fn is_temp_name_of(entry: &str, name: &str) -> bool {
    let Some(rest) = entry.strip_prefix(&format!(".{name}.vellis-upload-")) else { return false };
    rest.chars().count() == 4 && rest.chars().all(|c| c.is_ascii_alphanumeric())
}

/// Open the connection first, so a snapshot of the folders taken next is not changed by connecting itself.
async fn warm(provider: &SshProvider, auth: &Authority) {
    provider.remote_home(auth).await.expect("connect to the test sshd");
}

fn assert_permission_denied<T>(what: &str, got: Result<T, FsError>) -> FsError {
    match got {
        Err(e @ FsError::PermissionDenied(_)) => e,
        Err(other) => panic!("{what}: must be PermissionDenied, got {other:?}"),
        Ok(_) => panic!("{what}: must be refused (PermissionDenied), got Ok"),
    }
}

/// The error text carries none of `secrets` (契約11: no names, contents or paths).
fn assert_quiet(e: &FsError, secrets: &[&str]) {
    let text = e.to_string();
    for secret in secrets {
        assert!(!text.contains(secret), "the error must not carry {secret:?}: {text}");
    }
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
// AC-121-3 — 同じ形・同じ中身で書ける
// ---------------------------------------------------------------------------

/// 1. root そのものへ、ファイル 2 つ(1 つは日本語と空白の名前)と入れ子のフォルダ(数 MB のファイル・空のファイル・空のフォルダ)を
///    1 MiB ずつのチャンクで送ると、同じ形・同じ中身で書け、戻りの rel_path は送ったとおり(同じ名前が無いので付け直さない)。
///    一時の名前は残らない。権限はリモートの既定(umask)のまま。送ったあとの一覧(同じ SshProvider の list)に出る。ログに名前・中身・パスが出ない。
#[tokio::test]
async fn ac121_3_two_files_and_a_nested_folder_are_written_with_the_same_shape_and_bytes() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::new();
    let auth = sshd.authority();
    let root = sshd.root("proj");
    let root_s = s(&root);

    let puts = vec![
        put("a.png", &pattern(300_000, 1)),
        put("メモ 1.txt", b"MARKER-memo-121"),
        dir("pics"),
        dir("pics/inner"),
        put("pics/inner/deep.bin", &pattern(3 * MIB + 17, 9)),
        put("pics/empty.txt", b""),
        dir("pics/空のフォルダ"),
    ];
    let (logs, log_guard) = capture_logs();
    let conflicts = within(30, "upload_conflicts", provider.upload_conflicts(&auth, &root_s, &root_s, &items_of(&puts)))
        .await
        .expect("upload_conflicts");
    assert!(conflicts.is_empty(), "nothing under the same name: {conflicts:?}");
    assert!(tree(&root).is_empty(), "upload_conflicts writes nothing");
    let mut w = within(30, "upload_begin", provider.upload_begin(&auth, &root_s, &root_s, Resolution::Replace, total_of(&puts)))
        .await
        .expect("upload_begin at the root itself");
    let rels = send(&mut w, &puts, MIB).await;
    within(30, "finish", w.finish()).await.expect("finish");
    drop(log_guard);

    assert_eq!(rels, strings(&["a.png", "メモ 1.txt", "pics", "pics/inner", "pics/inner/deep.bin", "pics/empty.txt", "pics/空のフォルダ"]));
    assert_eq!(
        tree(&root),
        set(&["f a.png", "f メモ 1.txt", "d pics", "d pics/inner", "f pics/inner/deep.bin", "f pics/empty.txt", "d pics/空のフォルダ"]),
        "the same shape, and no temporary names left"
    );
    let got = contents(&root);
    for p in &puts {
        if let Put::File(rel, bytes) = p {
            assert!(got[rel] == *bytes, "{rel}: the same bytes ({} vs {})", got[rel].len(), bytes.len());
        }
    }

    let mask = umask();
    for f in ["a.png", "pics/inner/deep.bin", "pics/empty.txt"] {
        assert_eq!(mode_of(&root.join(f)), 0o666 & !mask, "{f}: the remote's default file mode (umask {mask:03o}), not 0600");
    }
    for d in ["pics", "pics/inner", "pics/空のフォルダ"] {
        assert_eq!(mode_of(&root.join(d)), 0o777 & !mask, "{d}: the remote's default folder mode (umask {mask:03o}), not 0700");
    }

    let text = logs.text();
    for secret in ["MARKER-", "メモ", "a.png", "deep.bin", "pics", "空のフォルダ", root_s.as_str(), s(&sshd.home).as_str()] {
        assert!(!text.contains(secret), "the log must not carry {secret:?} (契約11):\n{text}");
    }

    let listed: BTreeSet<String> = provider
        .list(&Uri::parse(&format!("ssh://{}{}", sshd.alias, root_s)).unwrap())
        .await
        .expect("list the root after the upload")
        .into_iter()
        .map(|e| e.name)
        .collect();
    for name in ["a.png", "メモ 1.txt", "pics"] {
        assert!(listed.contains(name), "{name} is listed right after the upload: {listed:?}");
    }
}

/// 2. root の下のフォルダも行き先になる。行き先のほかのもの・root の直下は変わらない。チャンクの大きさがファイルの大きさを割り切らなくても同じ中身。
#[tokio::test]
async fn ac121_3_a_folder_under_the_root_is_a_destination() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::new();
    let auth = sshd.authority();
    let root = sshd.root("proj");
    let dest = root.join("sub dir/写真");
    write(&dest.join("keep.txt"), b"keep");
    write(&root.join("top.txt"), b"top");

    let puts = vec![put("x.txt", &pattern(10_000, 3)), dir("d"), put("d/y.txt", &pattern(4_097, 5))];
    let mut w = provider.upload_begin(&auth, &s(&root), &s(&dest), Resolution::KeepBoth, total_of(&puts)).await.expect("upload_begin under the root");
    let rels = send(&mut w, &puts, 1000).await;
    w.finish().await.expect("finish");

    assert_eq!(rels, strings(&["x.txt", "d", "d/y.txt"]));
    assert_eq!(tree(&dest), set(&["f keep.txt", "f x.txt", "d d", "f d/y.txt"]));
    assert_eq!(std::fs::read(dest.join("x.txt")).unwrap(), pattern(10_000, 3));
    assert_eq!(std::fs::read(dest.join("d/y.txt")).unwrap(), pattern(4_097, 5));
    assert_eq!(std::fs::read(dest.join("keep.txt")).unwrap(), b"keep");
    assert_eq!(names_in(&root), set(&["sub dir", "top.txt"]), "nothing is written at the root");
}

// ---------------------------------------------------------------------------
// AC-121-5 — 一時の名前で書いてから名前を変える・Stop・接続が切れたとき
// ---------------------------------------------------------------------------

/// 3. 書いている間だけ `.<名前>.vellis-upload-<4 文字>` が同じフォルダにあり、元の名前はまだ無い。書き終えると元の名前だけが残る。
///    Replace で前のファイルがあるときは、書いている間も前のファイルが前の中身のまま(壊れたファイルを残さない)。
#[tokio::test]
async fn ac121_5_the_temporary_name_exists_only_while_writing() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::new();
    let auth = sshd.authority();
    let root = sshd.root("proj");
    write(&root.join("old.txt"), b"MARKER-old-contents-that-are-long");
    let part1 = pattern(MIB, 1);
    let part2 = pattern(1234, 2);

    let mut w = provider.upload_begin(&auth, &s(&root), &s(&root), Resolution::Replace, (2 * (part1.len() + part2.len())) as u64 + 10).await.expect("upload_begin");
    w.start_file("report.pdf").await.expect("start_file");
    w.write_chunk(&part1).await.expect("write_chunk");
    let during = names_in(&root);
    let temps: Vec<&String> = during.iter().filter(|n| is_temp_name_of(n, "report.pdf")).collect();
    assert_eq!(temps.len(), 1, "one temporary name while writing: {during:?}");
    assert!(!during.contains("report.pdf"), "the final name is not there while writing: {during:?}");
    assert_eq!(during.len(), 2, "only old.txt and the temporary file: {during:?}");
    w.write_chunk(&part2).await.expect("write_chunk");
    assert_eq!(w.finish_file().await.expect("finish_file"), "report.pdf");
    assert_eq!(names_in(&root), set(&["old.txt", "report.pdf"]), "no temporary name after the file is finished");
    assert_eq!(std::fs::read(root.join("report.pdf")).unwrap(), [part1.clone(), part2.clone()].concat());

    w.make_dir("pics").await.expect("make_dir");
    w.start_file("pics/a b.png").await.expect("start_file in a folder");
    w.write_chunk(b"MARKER-png").await.expect("write_chunk");
    let in_pics = names_in(&root.join("pics"));
    assert!(in_pics.len() == 1 && in_pics.iter().all(|n| is_temp_name_of(n, "a b.png")), "the temporary name is in the same folder: {in_pics:?}");
    assert_eq!(w.finish_file().await.expect("finish_file"), "pics/a b.png");
    assert_eq!(names_in(&root.join("pics")), set(&["a b.png"]));

    w.start_file("old.txt").await.expect("start_file over an existing file");
    w.write_chunk(b"MARKER-new").await.expect("write_chunk");
    assert_eq!(std::fs::read(root.join("old.txt")).unwrap(), b"MARKER-old-contents-that-are-long", "the old file is untouched while writing");
    assert_eq!(w.finish_file().await.expect("finish_file"), "old.txt");
    assert_eq!(std::fs::read(root.join("old.txt")).unwrap(), b"MARKER-new", "replaced, nothing of the longer contents left");
    w.finish().await.expect("finish");
    assert_eq!(tree(&root), set(&["f old.txt", "f report.pdf", "d pics", "f pics/a b.png"]), "no temporary or backup names left");
}

/// 4. Stop(abort_file)で、今のファイルの一時の名前が消え、元の名前には何も作られない。書き終えたものは残る。Replace で前のファイルが
///    あったときは、前のファイルが前の中身のまま残る。
#[tokio::test]
async fn ac121_5_abort_removes_the_temporary_file_and_keeps_what_was_finished() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::new();
    let auth = sshd.authority();
    let root = sshd.root("proj");
    write(&root.join("keep.txt"), b"MARKER-keep-old");

    let mut w = provider.upload_begin(&auth, &s(&root), &s(&root), Resolution::Replace, 10 * MIB as u64).await.expect("upload_begin");
    w.start_file("done.txt").await.unwrap();
    w.write_chunk(b"MARKER-done").await.unwrap();
    assert_eq!(w.finish_file().await.unwrap(), "done.txt");
    w.start_file("half.bin").await.unwrap();
    w.write_chunk(&pattern(MIB, 4)).await.unwrap();
    within(30, "abort_file", w.abort_file()).await;
    let _ = w.finish().await;
    assert_eq!(names_in(&root), set(&["done.txt", "keep.txt"]), "no half.bin and no temporary name after Stop");
    assert_eq!(std::fs::read(root.join("done.txt")).unwrap(), b"MARKER-done", "what was finished stays");

    let mut w = provider.upload_begin(&auth, &s(&root), &s(&root), Resolution::Replace, 10 * MIB as u64).await.expect("upload_begin");
    w.start_file("keep.txt").await.unwrap();
    w.write_chunk(b"MARKER-keep-new-but-stopped").await.unwrap();
    within(30, "abort_file", w.abort_file()).await;
    let _ = w.finish().await;
    assert_eq!(names_in(&root), set(&["done.txt", "keep.txt"]), "no temporary or backup name after Stop");
    assert_eq!(std::fs::read(root.join("keep.txt")).unwrap(), b"MARKER-keep-old", "Stop before the end does not replace the old file");
}

/// 5. 送っている途中で接続が切れる(sshd とその sftp を止める)と、書くか終えるところでエラーになり(待ち続けない)、元の名前には何も無い。
///    書き終えたものは残る。ほかに残ってよいのは、そのファイルの一時の名前だけ(サーバーが止まって消す相手がいないため)。
///    abort_file は切れていても待ち続けずに戻る。エラーは権限・大きさの種類でなく(接続と分かる)、文に名前・パスが入らない。
#[tokio::test]
async fn ac121_5_a_lost_connection_leaves_nothing_under_the_file_s_name() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::with_connect_timeout(Duration::from_secs(5));
    let auth = sshd.authority();
    let root = sshd.root("proj");
    let root_s = s(&root);

    let mut w = provider.upload_begin(&auth, &root_s, &root_s, Resolution::Replace, 64 * MIB as u64).await.expect("upload_begin");
    w.start_file("done.txt").await.unwrap();
    w.write_chunk(b"MARKER-done").await.unwrap();
    w.finish_file().await.unwrap();
    w.start_file("secret-big.bin").await.unwrap();
    w.write_chunk(&pattern(MIB, 6)).await.unwrap();

    sshd.run("pause");
    let started = Instant::now();
    let mut failure = None;
    for _ in 0..16 {
        if let Err(e) = within(60, "write_chunk after the connection is lost", w.write_chunk(&pattern(MIB, 7))).await {
            failure = Some(e);
            break;
        }
    }
    let failure = match failure {
        Some(e) => e,
        None => within(60, "finish_file after the connection is lost", w.finish_file()).await.expect_err("finishing over a lost connection fails"),
    };
    assert!(started.elapsed() < Duration::from_secs(90), "the loss is told without waiting long ({:?})", started.elapsed());
    assert!(
        !matches!(failure, FsError::PermissionDenied(_) | FsError::FileTooLarge(_)),
        "a lost connection is told apart from a permission or size error: {failure:?}"
    );
    assert_quiet(&failure, &["secret-big", root_s.as_str()]);
    within(30, "abort_file over a lost connection", w.abort_file()).await;
    let _ = within(30, "finish over a lost connection", w.finish()).await;

    assert!(!exists(&root.join("secret-big.bin")), "no half-written file under its name");
    assert_eq!(std::fs::read(root.join("done.txt")).unwrap(), b"MARKER-done", "what was finished stays");
    for name in names_in(&root) {
        assert!(name == "done.txt" || is_temp_name_of(&name, "secret-big.bin"), "{name}: only the temporary name may be left (the server is gone)");
    }
}

// ---------------------------------------------------------------------------
// AC-121-4 — 同じ名前(Replace・Keep Both・フォルダどうし・ファイルとフォルダの重なり・upload_conflicts)
// ---------------------------------------------------------------------------

/// 6. upload_conflicts は、入れ子の中も含めて同じ名前のもの(とその種類)を送る順に返す。親が無い・親がファイルのものは飛ばす。何も書かない。
#[tokio::test]
async fn ac121_4_conflicts_include_nested_names_and_write_nothing() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::new();
    let auth = sshd.authority();
    let root = sshd.root("proj");
    write(&root.join("a/b/c.txt"), b"c");
    write(&root.join("top.txt"), b"top");
    write(&root.join("f"), b"a file named f");
    warm(&provider, &auth).await;
    let before = tree(&sshd.home);

    let items = vec![
        item_dir("a"),
        item_dir("a/b"),
        item_file("a/b/c.txt", 3),
        item_file("a/b/d.txt", 3),
        item_file("a/new.txt", 3),
        item_dir("z"),
        item_file("z/q.txt", 1),
        item_file("top.txt", 1),
        item_dir("f"),
        item_file("f/x.txt", 1),
    ];
    let got = provider.upload_conflicts(&auth, &s(&root), &s(&root), &items).await.expect("upload_conflicts");
    assert_eq!(
        got,
        vec![
            conflict("a", ExistingKind::Dir),
            conflict("a/b", ExistingKind::Dir),
            conflict("a/b/c.txt", ExistingKind::File),
            conflict("top.txt", ExistingKind::File),
            conflict("f", ExistingKind::File),
        ],
        "same names, nested ones too, in the order sent"
    );
    let got = provider.upload_conflicts(&auth, &s(&root), &s(&root.join("a")), &[item_dir("b"), item_file("b/c.txt", 1), item_file("n.txt", 1)]).await.expect("under the root");
    assert_eq!(got, vec![conflict("b", ExistingKind::Dir), conflict("b/c.txt", ExistingKind::File)], "relative to the destination folder");
    assert_eq!(tree(&sshd.home), before, "upload_conflicts writes nothing");
}

/// 7. Replace: 同じ名前のファイルは置き換え(長い中身 → 短い中身でも後ろが残らない)、フォルダどうしは中身を合わせ(同じ名前のファイルを
///    置き換え、ほかは残す。入れ子のフォルダも)、戻りの rel_path は送ったとおり。退避・一時の名前は残らない。
#[tokio::test]
async fn ac121_4_replace_replaces_files_and_merges_folders() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::new();
    let auth = sshd.authority();
    let root = sshd.root("proj");
    write(&root.join("a.png"), b"MARKER-old-a-with-a-long-tail-0123456789");
    write(&root.join("pics/keep.txt"), b"keep");
    write(&root.join("pics/b.md"), b"MARKER-old-b");
    write(&root.join("pics/inner/z.txt"), b"z");

    let puts = vec![
        put("a.png", b"MARKER-new-a"),
        dir("pics"),
        put("pics/b.md", b"MARKER-new-b"),
        put("pics/new.txt", b"new"),
        dir("pics/inner"),
        put("pics/inner/w.txt", b"w"),
    ];
    let conflicts = provider.upload_conflicts(&auth, &s(&root), &s(&root), &items_of(&puts)).await.expect("upload_conflicts");
    assert_eq!(
        conflicts,
        vec![
            conflict("a.png", ExistingKind::File),
            conflict("pics", ExistingKind::Dir),
            conflict("pics/b.md", ExistingKind::File),
            conflict("pics/inner", ExistingKind::Dir),
        ]
    );
    let mut w = provider.upload_begin(&auth, &s(&root), &s(&root), Resolution::Replace, total_of(&puts)).await.expect("upload_begin");
    let rels = send(&mut w, &puts, MIB).await;
    w.finish().await.expect("finish");

    assert_eq!(rels, strings(&["a.png", "pics", "pics/b.md", "pics/new.txt", "pics/inner", "pics/inner/w.txt"]), "nothing is renamed under Replace");
    assert_eq!(
        contents(&root),
        [
            ("a.png", "MARKER-new-a"),
            ("pics/keep.txt", "keep"),
            ("pics/b.md", "MARKER-new-b"),
            ("pics/new.txt", "new"),
            ("pics/inner/z.txt", "z"),
            ("pics/inner/w.txt", "w"),
        ]
        .into_iter()
        .map(|(k, v)| (k.to_string(), v.as_bytes().to_vec()))
        .collect::<BTreeMap<_, _>>()
    );
    assert_eq!(
        tree(&root),
        set(&["f a.png", "d pics", "f pics/keep.txt", "f pics/b.md", "f pics/new.txt", "d pics/inner", "f pics/inner/z.txt", "f pics/inner/w.txt"]),
        "merged; no temporary or backup names left"
    );
}

/// 8. Keep Both: 最初に空いている番号で付け直す(`photo 2.png` があれば `photo 3.png`・拡張子なし・`.hidden`)。同じ名前のフォルダは
///    最上位だけ `dir 2` に付け直し、その中は付け直さない。前のものはそのまま。戻りの rel_path は付け直した先。
#[tokio::test]
async fn ac121_4_keep_both_takes_the_first_free_number() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::new();
    let auth = sshd.authority();
    let root = sshd.root("proj");
    write(&root.join("photo.png"), b"old-photo");
    write(&root.join("photo 2.png"), b"old-photo-2");
    write(&root.join("shot.png"), b"old-shot");
    write(&root.join("README"), b"old-readme");
    write(&root.join(".hidden"), b"old-hidden");
    write(&root.join("dir/x.txt"), b"old-x");

    let puts = vec![
        put("photo.png", b"new-photo"),
        put("shot.png", b"new-shot"),
        put("README", b"new-readme"),
        put(".hidden", b"new-hidden"),
        dir("dir"),
        put("dir/x.txt", b"new-x"),
        put("dir/y.txt", b"new-y"),
        put("fresh.txt", b"fresh"),
    ];
    let conflicts = provider.upload_conflicts(&auth, &s(&root), &s(&root), &items_of(&puts)).await.expect("upload_conflicts");
    assert_eq!(
        conflicts,
        vec![
            conflict("photo.png", ExistingKind::File),
            conflict("shot.png", ExistingKind::File),
            conflict("README", ExistingKind::File),
            conflict(".hidden", ExistingKind::File),
            conflict("dir", ExistingKind::Dir),
            conflict("dir/x.txt", ExistingKind::File),
        ]
    );
    let mut w = provider.upload_begin(&auth, &s(&root), &s(&root), Resolution::KeepBoth, total_of(&puts)).await.expect("upload_begin");
    let rels = send(&mut w, &puts, MIB).await;
    w.finish().await.expect("finish");

    assert_eq!(rels, strings(&["photo 3.png", "shot 2.png", "README 2", ".hidden 2", "dir 2", "dir 2/x.txt", "dir 2/y.txt", "fresh.txt"]));
    assert_eq!(
        contents(&root),
        [
            ("photo.png", "old-photo"),
            ("photo 2.png", "old-photo-2"),
            ("photo 3.png", "new-photo"),
            ("shot.png", "old-shot"),
            ("shot 2.png", "new-shot"),
            ("README", "old-readme"),
            ("README 2", "new-readme"),
            (".hidden", "old-hidden"),
            (".hidden 2", "new-hidden"),
            ("dir/x.txt", "old-x"),
            ("dir 2/x.txt", "new-x"),
            ("dir 2/y.txt", "new-y"),
            ("fresh.txt", "fresh"),
        ]
        .into_iter()
        .map(|(k, v)| (k.to_string(), v.as_bytes().to_vec()))
        .collect::<BTreeMap<_, _>>(),
        "the old ones stay; the new ones are renamed with the first free number"
    );
    assert_eq!(tree(&root).iter().filter(|e| e.starts_with("d ")).cloned().collect::<BTreeSet<_>>(), set(&["d dir", "d dir 2"]), "no other folder");
}

/// 9. ファイルとフォルダが同じ名前のとき(どちらの向きも)と、同じ名前がシンボリックリンクのときは、Replace でも Keep Both でも
///    Keep Both と同じに付け直す。前のもの(リンクとリンクの先も)はそのまま。
#[tokio::test]
async fn ac121_4_a_file_and_a_folder_under_the_same_name_are_renamed() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::new();
    let auth = sshd.authority();
    let outside = sshd.dir.join("outside");
    write(&outside.join("target.png"), b"outside-target");
    write(&outside.join("linked-dir/inner.txt"), b"outside-inner");

    for (name, resolution) in [("proj-replace", Resolution::Replace), ("proj-keep", Resolution::KeepBoth)] {
        let root = sshd.root(name);
        write(&root.join("data"), b"old-data-file");
        write(&root.join("notes.md/inner.txt"), b"old-inner");
        symlink(outside.join("target.png"), root.join("link.png")).unwrap();
        symlink(outside.join("linked-dir"), root.join("linked")).unwrap();

        let puts = vec![
            dir("data"),
            put("data/a.txt", b"new-a"),
            put("notes.md", b"new-notes"),
            put("link.png", b"new-link"),
            dir("linked"),
            put("linked/x.txt", b"new-x"),
        ];
        let conflicts = provider.upload_conflicts(&auth, &s(&root), &s(&root), &items_of(&puts)).await.expect("upload_conflicts");
        assert_eq!(
            conflicts,
            vec![
                conflict("data", ExistingKind::File),
                conflict("notes.md", ExistingKind::Dir),
                conflict("link.png", ExistingKind::Other),
                conflict("linked", ExistingKind::Other),
            ],
            "{name}: a file under a folder's name, a folder under a file's name, links (not followed)"
        );
        let mut w = provider.upload_begin(&auth, &s(&root), &s(&root), resolution, total_of(&puts)).await.expect("upload_begin");
        let rels = send(&mut w, &puts, MIB).await;
        w.finish().await.expect("finish");

        assert_eq!(rels, strings(&["data 2", "data 2/a.txt", "notes 2.md", "link 2.png", "linked 2", "linked 2/x.txt"]), "{name}: renamed as Keep Both");
        assert_eq!(std::fs::read(root.join("data")).unwrap(), b"old-data-file", "{name}: the file stays");
        assert_eq!(std::fs::read(root.join("notes.md/inner.txt")).unwrap(), b"old-inner", "{name}: the folder stays");
        assert_eq!(std::fs::read_link(root.join("link.png")).unwrap(), outside.join("target.png"), "{name}: the link stays");
        assert_eq!(std::fs::read_link(root.join("linked")).unwrap(), outside.join("linked-dir"), "{name}: the folder link stays");
        assert_eq!(std::fs::read(root.join("data 2/a.txt")).unwrap(), b"new-a");
        assert_eq!(std::fs::read(root.join("notes 2.md")).unwrap(), b"new-notes");
        assert_eq!(std::fs::read(root.join("link 2.png")).unwrap(), b"new-link");
        assert_eq!(std::fs::read(root.join("linked 2/x.txt")).unwrap(), b"new-x");
        assert_eq!(
            tree(&root),
            set(&[
                "f data",
                "d data 2",
                "f data 2/a.txt",
                "d notes.md",
                "f notes.md/inner.txt",
                "f notes 2.md",
                "l link.png",
                "f link 2.png",
                "l linked",
                "d linked 2",
                "f linked 2/x.txt",
            ]),
            "{name}: nothing else (no temporary names)"
        );
    }
    assert_eq!(std::fs::read(outside.join("target.png")).unwrap(), b"outside-target", "the link's target is not written");
    assert_eq!(tree(&outside), set(&["f target.png", "d linked-dir", "f linked-dir/inner.txt"]), "nothing is written through the links");
}

// ---------------------------------------------------------------------------
// AC-121-2 — root の外・リンクの先へは書かない・write_text は今のまま断る
// ---------------------------------------------------------------------------

/// 10. 行き先が root の外(`..` を含む・root の上・横の似た名前・別の場所・相対)なら、upload_conflicts も upload_begin も PermissionDenied で、
///     どこにも何も作らない。エラーの文にパスが入らない。行き先が無いフォルダなら upload_begin は断り、そのフォルダを作らない。
#[tokio::test]
async fn ac121_2_a_destination_outside_the_root_is_refused_and_nothing_is_made() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::new();
    let auth = sshd.authority();
    let root = sshd.root("proj");
    let root_s = s(&root);
    let evil = sshd.root("proj-evil");
    let outside = sshd.dir.join("outside");
    std::fs::create_dir_all(&outside).unwrap();
    warm(&provider, &auth).await;
    let before = tree(&sshd.dir);

    let items = vec![item_file("x.txt", 3)];
    for dest in [
        format!("{root_s}/.."),
        format!("{root_s}/../proj-evil"),
        format!("{root_s}/sub/../../proj-evil"),
        s(&sshd.home),
        s(&evil),
        s(&outside),
        "/".to_string(),
        "proj".to_string(),
        String::new(),
    ] {
        let e = assert_permission_denied(&format!("upload_conflicts to {dest:?}"), provider.upload_conflicts(&auth, &root_s, &dest, &items).await);
        assert_quiet(&e, &[s(&sshd.home).as_str(), "proj-evil", s(&outside).as_str()]);
        let e = assert_permission_denied(&format!("upload_begin to {dest:?}"), provider.upload_begin(&auth, &root_s, &dest, Resolution::Replace, 3).await.map(|_| ()));
        assert_quiet(&e, &[s(&sshd.home).as_str(), "proj-evil", s(&outside).as_str()]);
    }
    assert_eq!(tree(&sshd.dir), before, "nothing is made anywhere");

    let missing = root.join("missing");
    assert!(provider.upload_begin(&auth, &root_s, &s(&missing), Resolution::Replace, 3).await.is_err(), "a destination that is not there is refused");
    assert!(!exists(&missing), "the missing destination is not made");
}

/// 11. 行き先が root の下のシンボリックリンク(先は root の外)なら、送り始めるか書くところで断り、リンクの先に何も作らない。
///     行き先の下のフォルダがリンク(先は外)なら、その下へのフォルダもファイルも PermissionDenied で断る。
#[tokio::test]
async fn ac121_2_nothing_is_written_through_a_link() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::new();
    let auth = sshd.authority();
    let root = sshd.root("proj");
    let outside = sshd.dir.join("outside");
    write(&outside.join("keep.txt"), b"outside-keep");
    symlink(&outside, root.join("linkout")).unwrap();
    let before = tree(&outside);

    match provider.upload_begin(&auth, &s(&root), &s(&root.join("linkout")), Resolution::Replace, 3).await {
        Err(_) => {}
        Ok(mut w) => {
            let made = w.make_dir("d").await;
            let started = w.start_file("x.txt").await;
            let finished = if started.is_ok() {
                let _ = w.write_chunk(b"bad").await;
                w.finish_file().await.map(|_| ())
            } else {
                started
            };
            w.abort_file().await;
            let _ = w.finish().await;
            assert!(made.is_err() && finished.is_err(), "writes into a destination that is a link must be refused");
        }
    }
    assert_eq!(tree(&outside), before, "nothing is made where the link points");

    let mut w = provider.upload_begin(&auth, &s(&root), &s(&root), Resolution::Replace, 10).await.expect("upload_begin at the root");
    let e = assert_permission_denied("start_file under a linked folder", w.start_file("linkout/x.txt").await);
    assert_quiet(&e, &["linkout", "x.txt", s(&root).as_str()]);
    assert_permission_denied("make_dir under a linked folder", w.make_dir("linkout/sub").await);
    w.abort_file().await;
    let _ = w.finish().await;
    assert_eq!(tree(&outside), before, "nothing is made where the link points");
    assert_eq!(std::fs::read(outside.join("keep.txt")).unwrap(), b"outside-keep");
}

/// 12. 送ったあとの接続の上でも、ssh の root の write_text(エディタの保存)は Unsupported のまま。何も書かない。
#[tokio::test]
async fn ac121_2_write_text_stays_unsupported_after_an_upload() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::new();
    let auth = sshd.authority();
    let root = sshd.root("proj");
    let puts = vec![put("a.md", b"MARKER-a")];
    let mut w = provider.upload_begin(&auth, &s(&root), &s(&root), Resolution::Replace, total_of(&puts)).await.expect("upload_begin");
    send(&mut w, &puts, MIB).await;
    w.finish().await.expect("finish");

    for path in [root.join("a.md"), root.join("new.md")] {
        let uri = format!("ssh://{}{}", sshd.alias, s(&path));
        match provider.write_text(&uri, "MARKER-write-text").await {
            Err(FsError::Unsupported(_)) => {}
            other => panic!("{uri}: write_text must stay Unsupported, got {other:?}"),
        }
    }
    assert_eq!(std::fs::read(root.join("a.md")).unwrap(), b"MARKER-a");
    assert!(!exists(&root.join("new.md")));
}

// ---------------------------------------------------------------------------
// AC-121-6 — 危ない rel_path・合計 1GiB 超え
// ---------------------------------------------------------------------------

const BAD_REL_PATHS: [&str; 16] = [
    "",
    ".",
    "..",
    "../evil.txt",
    "a/../../evil.txt",
    "a/./evil.txt",
    "./evil.txt",
    "/evil.txt",
    "a//evil.txt",
    "a/",
    "evil\n.txt",
    "evil\r",
    "evil\u{7}.txt",
    "evil\0.txt",
    "\u{1b}[31mevil",
    "a/evil\u{7f}",
];

/// 13. 成分が空・`.`・`..`・制御文字(NUL・改行・DEL など)を含む rel_path は、make_dir も start_file も upload_conflicts も PermissionDenied で断り、
///     何も作らない。エラーの文に名前が入らない。
#[tokio::test]
async fn ac121_6_dangerous_rel_paths_are_refused() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::new();
    let auth = sshd.authority();
    let root = sshd.root("proj/inside");
    warm(&provider, &auth).await;
    let before = tree(&sshd.dir);

    let mut w = provider.upload_begin(&auth, &s(&root), &s(&root), Resolution::Replace, 100).await.expect("upload_begin");
    for bad in BAD_REL_PATHS {
        let e = assert_permission_denied(&format!("make_dir({bad:?})"), w.make_dir(bad).await);
        assert_quiet(&e, &["evil"]);
        let e = assert_permission_denied(&format!("start_file({bad:?})"), w.start_file(bad).await);
        assert_quiet(&e, &["evil"]);
        let items = vec![item_file("ok.txt", 1), item_file(bad, 1)];
        let e = assert_permission_denied(&format!("upload_conflicts with {bad:?}"), provider.upload_conflicts(&auth, &s(&root), &s(&root), &items).await);
        assert_quiet(&e, &["evil"]);
    }
    w.abort_file().await;
    let _ = w.finish().await;
    assert_eq!(tree(&sshd.dir), before, "nothing is made anywhere");
}

/// 14. 申告した合計が 1GiB を 1 バイトでも超えたら upload_begin は PermissionDenied で、何も作らない。ちょうど 1GiB は通る(本物の 1GB は作らない)。
///     申告を超えて書こうとしたら断り、そのファイルは元の名前に作られない。
#[tokio::test]
async fn ac121_6_over_one_gibibyte_in_total_is_refused_before_anything_is_written() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::new();
    let auth = sshd.authority();
    let root = sshd.root("proj");
    let root_s = s(&root);
    warm(&provider, &auth).await;
    let before = tree(&sshd.dir);

    for total in [UPLOAD_MAX_TOTAL_BYTES + 1, 2 * UPLOAD_MAX_TOTAL_BYTES, u64::MAX] {
        assert_permission_denied(&format!("upload_begin with {total} bytes"), provider.upload_begin(&auth, &root_s, &root_s, Resolution::Replace, total).await.map(|_| ()));
    }
    assert_eq!(tree(&sshd.dir), before, "nothing is written");
    let w = provider.upload_begin(&auth, &root_s, &root_s, Resolution::Replace, UPLOAD_MAX_TOTAL_BYTES).await.expect("exactly 1 GiB is allowed");
    w.finish().await.expect("finish with nothing sent");
    assert_eq!(tree(&sshd.dir), before, "beginning writes nothing by itself");

    let mut w = provider.upload_begin(&auth, &root_s, &root_s, Resolution::Replace, 10).await.expect("upload_begin with 10 bytes");
    w.start_file("a.bin").await.expect("start_file");
    w.write_chunk(&[1u8; 6]).await.expect("6 of the 10 bytes");
    assert_permission_denied("writing past the declared total", w.write_chunk(&[2u8; 6]).await);
    w.abort_file().await;
    let _ = w.finish().await;
    assert!(!exists(&root.join("a.bin")), "the file is not made under its name");
    assert!(names_in(&root).is_empty(), "no temporary name left: {:?}", names_in(&root));
}

// ---------------------------------------------------------------------------
// 契約8 — 書く権限が無い・つながらない
// ---------------------------------------------------------------------------

/// 15. 書く権限の無いフォルダへは PermissionDenied(送り始めるところか、ファイルを始めるところで)。一時の名前も残らない。
#[tokio::test]
async fn ac121_8_a_folder_without_write_permission_is_a_permission_error() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::new();
    let auth = sshd.authority();
    let root = sshd.root("proj");
    let locked = root.join("locked");
    std::fs::create_dir_all(&locked).unwrap();
    std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o500)).unwrap();
    if std::fs::write(locked.join("probe"), b"x").is_ok() {
        // root で動いているときは権限で書けなくならない(この確かめは成り立たない)
        let _ = std::fs::remove_file(locked.join("probe"));
        std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o700)).unwrap();
        return;
    }

    let result: Result<(), FsError> = async {
        let mut w = provider.upload_begin(&auth, &s(&root), &s(&locked), Resolution::Replace, 10).await?;
        let started = w.start_file("secret-x.txt").await;
        if started.is_err() {
            w.abort_file().await;
            let _ = w.finish().await;
            return started;
        }
        w.write_chunk(b"x").await?;
        w.finish_file().await.map(|_| ())
    }
    .await;
    let names = names_in(&locked);
    std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o700)).unwrap();
    let e = assert_permission_denied("writing into a folder without write permission", result);
    assert_quiet(&e, &["secret-x", s(&root).as_str()]);
    assert!(names.is_empty(), "nothing is left in the folder: {names:?}");
}

/// 16. つながらないホスト(sshd を止めた)は、upload_conflicts も upload_begin も上限の時間の中でエラーになり、その種類は権限・大きさでない。何も作らない。
#[tokio::test]
async fn ac121_8_an_unreachable_host_is_a_connection_error() {
    let _g = lock();
    let sshd = Sshd::start();
    let root = sshd.root("proj");
    sshd.run("pause");
    let provider = SshProvider::with_connect_timeout(Duration::from_secs(5));
    let auth = sshd.authority();
    let before = tree(&sshd.home);

    let started = Instant::now();
    let conflicts = within(30, "upload_conflicts", provider.upload_conflicts(&auth, &s(&root), &s(&root), &[item_file("secret-a.txt", 1)])).await;
    let begun = within(30, "upload_begin", provider.upload_begin(&auth, &s(&root), &s(&root), Resolution::Replace, 1)).await.map(|_| ());
    assert!(started.elapsed() < Duration::from_secs(40), "both fail within the connect timeout ({:?})", started.elapsed());
    for (what, got) in [("upload_conflicts", conflicts.map(|_| ())), ("upload_begin", begun)] {
        match got {
            Err(FsError::PermissionDenied(_)) | Err(FsError::FileTooLarge(_)) => panic!("{what}: an unreachable host is not a permission or size error"),
            Err(e) => assert_quiet(&e, &["secret-a", s(&root).as_str()]),
            Ok(()) => panic!("{what}: an unreachable host must be an error"),
        }
    }
    assert_eq!(tree(&sshd.home), before);
}

// ---------------------------------------------------------------------------
// 仕上げの検査(code-review・security-review・verify の 1 回目)の指摘を直すもの(test-writer 2026-12-20 仕上げ・既存のテストは変えない)
//
// - R1(code-review 3): フォルダの Keep Both の付け直しは、名前全体の末尾に ` N`(`app.v1` → `app.v1 2`・`v1.2` → `v1.2 2`)。拡張子で
//   分けるのはファイルだけ。ファイル・リンクと重なるフォルダ(Replace でも)も同じ
// - R2(code-review 5): 付け直した名前が、同じ送りの別のもの(落としたもの)とぶつかって、どちらかの中身が消えることがない
// - R3(code-review 9・verify 穴1): 名前が長くても(ASCII 240 字・255 バイト・日本語 80 字)書ける。一時の名前は名前の部分を切り詰め、
//   形 `.<…>.vellis-upload-<4 文字>` を保ち、255 バイト(NAME_MAX)以内
// - R4(code-review 6): write_chunk の 1 回は 4 MiB まで。超えたら PermissionDenied で何も書かない(申告の残りも減らさない)
// - R5(code-review 1): 切れたあとの後始末は、元のセッションで消せなければ新しい接続で一時の名前を消し直す(5 秒ほどの上限)
//
// ## 赤の源
// R1: make_dir の付け直しがファイルと同じ拡張子の分け方(`app 2.v1`)。R2: 付け直しが送りの中で出した名前を覚えず、次の同じ名前を
// Replace で上書きする。R3: 一時の名前が「名前 + 21 バイト」で 255 バイトを超え、start_file(と退避)が失敗する。R4: 1 回の上限が無い。
// R5: abort_file は元の(切れた)セッションでしか消さない。
//
// ## 判断の記録(test-writer 2026-12-20 仕上げ)
// - R2 は、ファイル(`a.png` と `a 2.png`)に加え、フォルダ(`d` と `d 2`。中に同じ名前のファイル)も入れた(どちらも「付け直した名前が同じ送りの
//   別のものとぶつかる」同じ欠陥。フォルダの側は Replace で 2 つが 1 つに合わさり、同じ名前のファイルが上書きされる)。付け直す先の番号は問わず、
//   戻りの rel_path が互いに違い、どれも送った中身のまま残ることを見る
// - R3 の日本語 80 字(240 バイト + `.txt`)は、この Mac(APFS)では直す前でも書けることがある。一時の名前が 255 バイト以内であることを
//   書いている途中に見て、直す前に赤にする
// - R4 の上限は「4 MiB ちょうどは通る・4 MiB + 1 は断る」と読んだ(定数の名前は固定しない)
// - R5 は、本物の切断(`e2e-sshd.sh pause` で sshd と sftp のプロセスを止める)のあと `resume` で同じ sshd を戻し、そのあとの abort_file で
//   一時の名前が消えることを見る(新しい接続で消す)。切れている間(resume の前)に消せないのは best-effort として許す(AC-121-5 の 5 は変えない)
// ---------------------------------------------------------------------------

/// 17. R1: フォルダの Keep Both は名前全体の末尾に ` N`(拡張子らしい `.` があっても分けない)。最初に空いている番号。ファイル・リンクと重なる
///     フォルダは Replace でも同じく付け直す。中に送ったものは付け直した先に入る。ファイルの Keep Both は今のまま拡張子の前に ` N`。
#[tokio::test]
async fn ac121_4_a_folder_kept_apart_gets_the_number_after_its_whole_name() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::new();
    let auth = sshd.authority();
    let outside = sshd.dir.join("outside");
    write(&outside.join("t/inner.txt"), b"outside-inner");

    // Keep Both: フォルダどうし
    let root = sshd.root("proj-keep");
    write(&root.join("app.v1/old.txt"), b"old-app");
    write(&root.join("v1.2/old.txt"), b"old-v12");
    write(&root.join("v1.2 2/old.txt"), b"old-v12-2");
    write(&root.join("dir/old.txt"), b"old-dir");
    write(&root.join(".config/old.txt"), b"old-config");
    write(&root.join("photo.v1.png"), b"old-photo");
    let puts = vec![
        dir("app.v1"),
        put("app.v1/new.txt", b"new-app"),
        dir("v1.2"),
        put("v1.2/new.txt", b"new-v12"),
        dir("dir"),
        put("dir/new.txt", b"new-dir"),
        dir(".config"),
        put(".config/new.txt", b"new-config"),
        put("photo.v1.png", b"new-photo"),
    ];
    let mut w = provider.upload_begin(&auth, &s(&root), &s(&root), Resolution::KeepBoth, total_of(&puts)).await.expect("upload_begin");
    let rels = send(&mut w, &puts, MIB).await;
    w.finish().await.expect("finish");
    assert_eq!(
        rels,
        strings(&[
            "app.v1 2",
            "app.v1 2/new.txt",
            "v1.2 3",
            "v1.2 3/new.txt",
            "dir 2",
            "dir 2/new.txt",
            ".config 2",
            ".config 2/new.txt",
            "photo.v1 2.png",
        ]),
        "a folder gets ` N` after its whole name (not before a `.`); a file keeps the number before its extension"
    );
    assert_eq!(
        contents(&root),
        [
            ("app.v1/old.txt", "old-app"),
            ("app.v1 2/new.txt", "new-app"),
            ("v1.2/old.txt", "old-v12"),
            ("v1.2 2/old.txt", "old-v12-2"),
            ("v1.2 3/new.txt", "new-v12"),
            ("dir/old.txt", "old-dir"),
            ("dir 2/new.txt", "new-dir"),
            (".config/old.txt", "old-config"),
            (".config 2/new.txt", "new-config"),
            ("photo.v1.png", "old-photo"),
            ("photo.v1 2.png", "new-photo"),
        ]
        .into_iter()
        .map(|(k, v)| (k.to_string(), v.as_bytes().to_vec()))
        .collect::<BTreeMap<_, _>>(),
        "the old ones stay"
    );
    assert!(!exists(&root.join("app 2.v1")) && !exists(&root.join("v1 2.2")), "no folder is split at a `.`: {:?}", tree(&root));

    // ファイル・リンクと重なるフォルダ(Replace でも Keep Both でも)
    for (name, resolution) in [("proj-file-replace", Resolution::Replace), ("proj-file-keep", Resolution::KeepBoth)] {
        let root = sshd.root(name);
        write(&root.join("pkg.tar"), b"old-pkg-file");
        symlink(outside.join("t"), root.join("x.y")).unwrap();
        let puts = vec![dir("pkg.tar"), put("pkg.tar/a.txt", b"new-a"), dir("x.y"), put("x.y/b.txt", b"new-b")];
        let mut w = provider.upload_begin(&auth, &s(&root), &s(&root), resolution, total_of(&puts)).await.expect("upload_begin");
        let rels = send(&mut w, &puts, MIB).await;
        w.finish().await.expect("finish");
        assert_eq!(rels, strings(&["pkg.tar 2", "pkg.tar 2/a.txt", "x.y 2", "x.y 2/b.txt"]), "{name}: ` N` after the folder's whole name");
        assert_eq!(std::fs::read(root.join("pkg.tar")).unwrap(), b"old-pkg-file", "{name}: the file stays");
        assert_eq!(std::fs::read_link(root.join("x.y")).unwrap(), outside.join("t"), "{name}: the link stays");
        assert_eq!(
            tree(&root),
            set(&["f pkg.tar", "d pkg.tar 2", "f pkg.tar 2/a.txt", "l x.y", "d x.y 2", "f x.y 2/b.txt"]),
            "{name}: nothing else"
        );
    }
    assert_eq!(tree(&outside), set(&["d t", "f t/inner.txt"]), "nothing is written through the link");
}

/// 18. R2: 付け直した名前が、同じ送りの別のもの(落としたもの)とぶつかっても、どれの中身も消えない(Replace でも Keep Both でも)。
///     ホストの `a.png` がフォルダのとき `a.png` と `a 2.png` を落とすと、2 つのファイルが別の名前で、送った中身のまま残る。
///     ホストの `d` がファイルのとき、フォルダ `d` と `d 2`(中に同じ名前の x.txt)を落とすと、2 つのフォルダが別々に、中身のまま残る。
#[tokio::test]
async fn ac121_4_a_renamed_item_does_not_collide_with_another_item_of_the_same_upload() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::new();
    let auth = sshd.authority();

    for (name, resolution) in [("proj-replace", Resolution::Replace), ("proj-keep", Resolution::KeepBoth)] {
        let root = sshd.root(name);
        write(&root.join("a.png/inside.txt"), b"old-inside");
        write(&root.join("d"), b"old-d-file");

        let puts = vec![
            put("a.png", b"MARKER-first-a"),
            put("a 2.png", b"MARKER-second-a2"),
            dir("d"),
            put("d/x.txt", b"MARKER-x-of-d"),
            dir("d 2"),
            put("d 2/x.txt", b"MARKER-x-of-d2"),
        ];
        let conflicts = provider.upload_conflicts(&auth, &s(&root), &s(&root), &items_of(&puts)).await.expect("upload_conflicts");
        assert_eq!(conflicts, vec![conflict("a.png", ExistingKind::Dir), conflict("d", ExistingKind::File)], "{name}: only these are on the host");
        let mut w = provider.upload_begin(&auth, &s(&root), &s(&root), resolution, total_of(&puts)).await.expect("upload_begin");
        let rels = send(&mut w, &puts, MIB).await;
        w.finish().await.expect("finish");

        let (file1, file2, dir1, x1, dir2, x2) = (&rels[0], &rels[1], &rels[2], &rels[3], &rels[4], &rels[5]);
        assert_ne!(file1, file2, "{name}: the two files end up under different names: {rels:?}");
        assert_ne!(dir1, dir2, "{name}: the two folders stay apart (not merged into one): {rels:?}");
        assert!(file1 != "a.png" && file1 != "d" && dir1 != "d", "{name}: the host's things keep their names: {rels:?}");
        assert_eq!(std::fs::read(root.join(file1)).unwrap(), b"MARKER-first-a", "{name}: {file1} is the first file");
        assert_eq!(std::fs::read(root.join(file2)).unwrap(), b"MARKER-second-a2", "{name}: {file2} is the second file");
        assert_eq!(std::fs::read(root.join(x1)).unwrap(), b"MARKER-x-of-d", "{name}: {x1} is d/x.txt");
        assert_eq!(std::fs::read(root.join(x2)).unwrap(), b"MARKER-x-of-d2", "{name}: {x2} is d 2/x.txt");
        assert_eq!(std::fs::read(root.join("a.png/inside.txt")).unwrap(), b"old-inside", "{name}: the host's folder stays");
        assert_eq!(std::fs::read(root.join("d")).unwrap(), b"old-d-file", "{name}: the host's file stays");
        let expected: BTreeSet<String> = [
            "d a.png".to_string(),
            "f a.png/inside.txt".to_string(),
            "f d".to_string(),
            format!("f {file1}"),
            format!("f {file2}"),
            format!("d {dir1}"),
            format!("f {x1}"),
            format!("d {dir2}"),
            format!("f {x2}"),
        ]
        .into_iter()
        .collect();
        assert_eq!(tree(&root), expected, "{name}: everything sent is there, nothing else (no temporary names)");
    }
}

/// `.<part of name>.vellis-upload-<4 characters>`: a non-empty prefix of `name` (cut on a character), at most 255 bytes in all.
fn is_short_temp_name_of(entry: &str, name: &str) -> bool {
    let Some(rest) = entry.strip_prefix('.') else { return false };
    let Some(at) = rest.rfind(".vellis-upload-") else { return false };
    let (part, tail) = (&rest[..at], &rest[at + ".vellis-upload-".len()..]);
    entry.len() <= 255
        && !part.is_empty()
        && name.starts_with(part)
        && tail.chars().count() == 4
        && tail.chars().all(|c| c.is_ascii_alphanumeric())
}

/// 19. R3: 名前が長いファイル(ASCII 240 字・ASCII 255 バイトちょうど・日本語 80 字)も書ける。書いている間の一時の名前は
///     `.<名前の頭>.vellis-upload-<4 文字>` の形で 255 バイト以内。書き終えると元の名前だけ。Replace の置き換え(退避の名前)と
///     Keep Both(` 2` を足して 255 バイト以内)も通る。一時・退避の名前は残らない。
#[tokio::test]
async fn ac121_5_a_long_name_is_written_with_a_shortened_temporary_name() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::new();
    let auth = sshd.authority();
    let root = sshd.root("proj");
    let ascii240 = format!("{}.txt", "a".repeat(236));
    let ascii255 = format!("{}.bin", "b".repeat(251));
    let japanese80 = format!("{}.txt", "あ".repeat(80));
    assert_eq!((ascii240.len(), ascii255.len(), japanese80.chars().count() - 4), (240, 255, 80));

    let names = [ascii240.clone(), ascii255.clone(), japanese80.clone()];
    let mut w = provider.upload_begin(&auth, &s(&root), &s(&root), Resolution::Replace, 1000).await.expect("upload_begin");
    for (i, name) in names.iter().enumerate() {
        within(30, "start_file", w.start_file(name)).await.unwrap_or_else(|e| panic!("start_file of a {}-byte name: {e}", name.len()));
        w.write_chunk(format!("MARKER-long-{i}").as_bytes()).await.expect("write_chunk");
        let during: Vec<String> = names_in(&root).into_iter().filter(|n| !names[..i].contains(n)).collect();
        assert!(
            during.len() == 1 && is_short_temp_name_of(&during[0], name),
            "one temporary name `.<the head of the name>.vellis-upload-<4>` of at most 255 bytes: {:?}",
            during.iter().map(|n| (n.len(), n)).collect::<Vec<_>>()
        );
        assert_eq!(&within(30, "finish_file", w.finish_file()).await.expect("finish_file"), name);
    }
    w.finish().await.expect("finish");
    assert_eq!(names_in(&root), names.iter().cloned().collect::<BTreeSet<_>>(), "only the names (no temporary name left)");
    for (i, name) in names.iter().enumerate() {
        assert_eq!(std::fs::read(root.join(name)).unwrap(), format!("MARKER-long-{i}").as_bytes());
    }

    // Replace: 同じ長い名前のファイルを置き換える(退避の名前も 255 バイト以内で)
    let puts: Vec<Put> = names.iter().map(|n| put(n, format!("MARKER-replaced-{n}").as_bytes())).collect();
    let mut w = provider.upload_begin(&auth, &s(&root), &s(&root), Resolution::Replace, total_of(&puts)).await.expect("upload_begin");
    let rels = send(&mut w, &puts, MIB).await;
    w.finish().await.expect("finish");
    assert_eq!(rels, names.to_vec(), "replaced under the same names");
    assert_eq!(names_in(&root), names.iter().cloned().collect::<BTreeSet<_>>(), "no temporary or backup name left");
    for name in &names {
        assert_eq!(std::fs::read(root.join(name)).unwrap(), format!("MARKER-replaced-{name}").as_bytes());
    }

    // Keep Both: ` 2` を足しても 255 バイト以内の名前(ASCII 240 字・日本語 80 字)
    let puts = vec![put(&ascii240, b"MARKER-kept-ascii"), put(&japanese80, b"MARKER-kept-japanese")];
    let mut w = provider.upload_begin(&auth, &s(&root), &s(&root), Resolution::KeepBoth, total_of(&puts)).await.expect("upload_begin");
    let rels = send(&mut w, &puts, MIB).await;
    w.finish().await.expect("finish");
    let kept_ascii = format!("{} 2.txt", "a".repeat(236));
    let kept_japanese = format!("{} 2.txt", "あ".repeat(80));
    assert_eq!(rels, vec![kept_ascii.clone(), kept_japanese.clone()]);
    assert_eq!(std::fs::read(root.join(&kept_ascii)).unwrap(), b"MARKER-kept-ascii");
    assert_eq!(std::fs::read(root.join(&kept_japanese)).unwrap(), b"MARKER-kept-japanese");
    assert_eq!(names_in(&root).len(), 5, "the three names and the two kept apart, nothing else: {:?}", names_in(&root));
}

/// 20. R4: write_chunk の 1 回は 4 MiB まで(ちょうど 4 MiB は通る)。4 MiB + 1 は PermissionDenied で断り、何も書かない(一時のファイルは
///     0 バイトのまま)・申告の残りも減らさない(そのあと申告の合計まで書ける)。文に名前・パスが入らない。
#[tokio::test]
async fn ac121_6_one_chunk_over_four_mebibytes_is_refused_and_writes_nothing() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::new();
    let auth = sshd.authority();
    let root = sshd.root("proj");
    let total = 8 * MIB + 1;

    let mut w = provider.upload_begin(&auth, &s(&root), &s(&root), Resolution::Replace, total as u64).await.expect("upload_begin");
    w.start_file("secret-big.bin").await.expect("start_file");
    let e = assert_permission_denied("one chunk of 4 MiB + 1", within(30, "write_chunk", w.write_chunk(&pattern(4 * MIB + 1, 1))).await);
    assert_quiet(&e, &["secret-big", s(&root).as_str()]);
    let temps: Vec<String> = names_in(&root).into_iter().collect();
    assert!(temps.len() == 1 && is_temp_name_of(&temps[0], "secret-big.bin"), "only the temporary name: {temps:?}");
    assert_eq!(std::fs::metadata(root.join(&temps[0])).unwrap().len(), 0, "nothing of the refused chunk is written");

    let parts = [pattern(4 * MIB, 2), pattern(4 * MIB, 3), pattern(1, 4)];
    for part in &parts {
        within(30, "write_chunk", w.write_chunk(part)).await.unwrap_or_else(|e| panic!("a chunk of {} bytes (4 MiB at most) within the declared total: {e}", part.len()));
    }
    assert_eq!(within(30, "finish_file", w.finish_file()).await.expect("finish_file"), "secret-big.bin");
    w.finish().await.expect("finish");
    assert!(std::fs::read(root.join("secret-big.bin")).unwrap() == parts.concat(), "the file is the chunks that were taken");
    assert_eq!(names_in(&root), set(&["secret-big.bin"]));
}

/// 21. R5: 書いている途中で接続が切れ(sshd とその sftp を止める)、そのあと同じ sshd が戻ってから Stop(abort_file)すると、
///     元の(切れた)セッションで消せない一時の名前を、新しい接続で消す。元の名前には何も無く、書き終えたものは残る。待ち続けない。
#[tokio::test]
async fn ac121_5_after_a_lost_connection_the_temporary_name_is_removed_over_a_new_connection() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::with_connect_timeout(Duration::from_secs(5));
    let auth = sshd.authority();
    let root = sshd.root("proj");
    let root_s = s(&root);

    let mut w = provider.upload_begin(&auth, &root_s, &root_s, Resolution::Replace, 64 * MIB as u64).await.expect("upload_begin");
    w.start_file("done.txt").await.unwrap();
    w.write_chunk(b"MARKER-done").await.unwrap();
    w.finish_file().await.unwrap();
    w.start_file("secret-big.bin").await.unwrap();
    w.write_chunk(&pattern(MIB, 6)).await.unwrap();

    sshd.run("pause");
    let mut failed = false;
    for _ in 0..16 {
        if within(60, "write_chunk after the connection is lost", w.write_chunk(&pattern(MIB, 7))).await.is_err() {
            failed = true;
            break;
        }
    }
    assert!(failed, "writing over a lost connection fails");
    assert!(
        names_in(&root).iter().any(|n| is_temp_name_of(n, "secret-big.bin")),
        "the temporary file is still on the host while the connection is lost: {:?}",
        names_in(&root)
    );

    sshd.run("resume");
    let started = Instant::now();
    within(40, "abort_file after the connection is back", w.abort_file()).await;
    assert!(started.elapsed() < Duration::from_secs(30), "the clean-up does not wait long ({:?})", started.elapsed());
    let _ = within(30, "finish", w.finish()).await;

    assert_eq!(names_in(&root), set(&["done.txt"]), "the temporary name is removed over a new connection; nothing under the file's name");
    assert_eq!(std::fs::read(root.join("done.txt")).unwrap(), b"MARKER-done", "what was finished stays");
}

// ---------------------------------------------------------------------------
// 仕上げの検査(code-review の 3 回目)の重要な指摘を直すもの(test-writer 2026-12-21・既存のテストは変えない)
//
// - T1(code-review 3 の 1): 送りの途中で接続が止まる(切れずに、相手が何も答えなくなる)と、write_chunk の書き込み(write_all)に時間切れが
//   無いので、チャンクが長く戻らず、そのあいだ command の側のロックが戻らない(explorer_upload_abort が返らない)。write_chunk は時間切れを持ち、
//   止まった接続では上限の時間の中で `FsError::Io`(種類 `TimedOut`。ページには「接続が切れた」の文)で戻る。そのあとの abort_file・finish も
//   上限の時間の中で戻る。本番の既定(60 秒)と command の側のロック待ちの上限は、ソースの走査で固定する(acceptance_req121_timeout.rs)
//
// ## 実装への約束(テストが使う名前と形)
// ```ignore
// impl UploadWriter {
//     /// この送りのチャンク 1 回の時間切れ(既定は CHUNK_TIMEOUT = 60 秒)。テストで短くするための口。
//     pub fn set_chunk_timeout(&mut self, timeout: std::time::Duration);
// }
// // write_chunk: 時間切れなら Err(FsError::Io(io::Error::from(io::ErrorKind::TimedOut))) 相当(文に名前・パスを入れない)
// ```
//
// ## 赤の源
// `UploadWriter::set_chunk_timeout` が無いので、コンパイルで赤(このファイル全体)。仮にあっても、今の write_chunk は russh-sftp の要求ごとの
// 時間切れ(10 秒)でしか戻らず、種類も `Other` なので赤。
//
// ## 判断の記録(test-writer 2026-12-21)
// - 「止まった接続」は `e2e-sshd.sh pause` では作れない: pause は sshd とその session のプロセスを終わらせるので、TCP が閉じられ、クライアントは
//   すぐに「session closed」で失敗する(既存の 5・21 が 60 秒の中で失敗を見られるのはこのため)。そこで、テスト用の sshd(待ち受け)と
//   その下のプロセス(session・sftp)を SIGSTOP で止める(`stall`)。TCP は開いたまま、答えが来ない(ネットワークが途切れた状態)。
//   新しい接続も待ち受けが止まっているので答えない。戻すのは `pause`(止めたプロセスを終わらせる。止まった session は KILL で終わる)→ `resume`
//   (21 と同じ作り)。スクリプト(scripts/e2e-sshd.sh)は変えず、テストの中で pgrep と kill を使う(待ち受けの pid は state.env の SSHD_PID)
// - 時間切れの上限は、テストでは 2 秒(set_chunk_timeout)にし、「2 秒 + 5 秒の中で戻る」を見る(russh-sftp の 10 秒より短い)
// - 時間切れのあとの abort_file(止まったまま)は、今の後始末の上限(約 15 秒)を許して 30 秒の中で戻ることを見る。止まっている間に一時の
//   名前を消せないのは best-effort として許し(5 と同じ)、戻したあとの abort_file で消えることは 23 で見る
// ---------------------------------------------------------------------------

/// The time limit the tests give one chunk (production: 60 seconds).
const CHUNK_LIMIT: Duration = Duration::from_secs(2);

/// The test sshd's listener and every process under it (its sessions and their sftp server), as `e2e-sshd.sh` finds them.
fn sshd_processes(sshd: &Sshd) -> Vec<String> {
    let state = std::fs::read_to_string(sshd.dir.join("state.env")).expect("state.env of the test sshd");
    let listener = state
        .lines()
        .find_map(|l| l.strip_prefix("SSHD_PID="))
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .expect("the test sshd runs (SSHD_PID in state.env)")
        .to_string();
    fn below(pid: &str, out: &mut Vec<String>) {
        let found = Command::new("/usr/bin/pgrep").arg("-P").arg(pid).output().expect("pgrep -P");
        for child in String::from_utf8_lossy(&found.stdout).split_whitespace() {
            out.push(child.to_string());
            below(child, out);
        }
    }
    let mut out = vec![listener.clone()];
    below(&listener, &mut out);
    out
}

/// The connection stalls without being closed (the network is gone): the listener and its sessions are stopped with SIGSTOP, so
/// nothing answers and nothing is closed. `pause` then `resume` bring the server back (the stopped sessions end).
fn stall(sshd: &Sshd) {
    let pids = sshd_processes(sshd);
    assert!(pids.len() >= 2, "the upload's session runs under the test sshd: {pids:?}");
    let status = Command::new("/bin/kill").arg("-STOP").args(&pids).status().expect("kill -STOP");
    assert!(status.success(), "the test sshd and its sessions are stopped: {pids:?}");
}

/// Start an upload, finish `done.txt`, write the first MiB of `secret-big.bin`, stall the connection and send the next chunk:
/// it fails within the chunk's time limit as a timed-out connection, with no name or path in the error.
async fn a_chunk_times_out(sshd: &Sshd, provider: &SshProvider, root: &Path) -> UploadWriter {
    let root_s = s(root);
    let mut w = provider.upload_begin(&sshd.authority(), &root_s, &root_s, Resolution::Replace, 64 * MIB as u64).await.expect("upload_begin");
    w.set_chunk_timeout(CHUNK_LIMIT);
    w.start_file("done.txt").await.expect("start_file");
    w.write_chunk(b"MARKER-done").await.expect("write_chunk within the limit");
    w.finish_file().await.expect("finish_file");
    w.start_file("secret-big.bin").await.expect("start_file");
    w.write_chunk(&pattern(MIB, 6)).await.expect("one MiB within the limit");

    stall(sshd);
    let started = Instant::now();
    let failure = within(60, "write_chunk over a stalled connection", w.write_chunk(&pattern(MIB, 7)))
        .await
        .expect_err("a chunk over a stalled connection fails");
    let took = started.elapsed();
    assert!(took < CHUNK_LIMIT + Duration::from_secs(5), "the chunk gives up within its time limit ({took:?}, limit {CHUNK_LIMIT:?})");
    assert!(
        matches!(&failure, FsError::Io(io) if io.kind() == std::io::ErrorKind::TimedOut),
        "a stalled connection is a timed-out I/O error: {failure:?}"
    );
    assert_quiet(&failure, &["secret-big", root_s.as_str()]);
    assert_eq!(
        vellis_lib::commands::explorer_upload::upload_error(failure),
        "The connection to the host was lost.",
        "the page is told the connection was lost"
    );
    w
}

/// 22. T1: 送りの途中で接続が止まる(切れずに答えなくなる)と、write_chunk は時間切れ(テストでは 2 秒)の中で `Io(TimedOut)` で戻る
///     (待ち続けない)。そのあと止まったままでも abort_file と finish は上限の時間の中で戻る。戻したあと、元の名前には何も無く、書き終えた
///     ものは残る。ほかに残ってよいのは、そのファイルの一時の名前だけ(止まっている間は消す相手が答えない)。
#[tokio::test]
async fn ac121_5_a_stalled_connection_times_out_a_chunk_and_stop_returns() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::with_connect_timeout(Duration::from_secs(5));
    let root = sshd.root("proj");
    let mut w = a_chunk_times_out(&sshd, &provider, &root).await;

    let started = Instant::now();
    within(60, "abort_file over a stalled connection", w.abort_file()).await;
    let _ = within(30, "finish over a stalled connection", w.finish()).await;
    assert!(started.elapsed() < Duration::from_secs(30), "Stop does not wait long on a stalled connection ({:?})", started.elapsed());

    sshd.run("pause");
    sshd.run("resume");
    assert!(!exists(&root.join("secret-big.bin")), "no half-written file under its name");
    assert_eq!(std::fs::read(root.join("done.txt")).unwrap(), b"MARKER-done", "what was finished stays");
    for name in names_in(&root) {
        assert!(name == "done.txt" || is_temp_name_of(&name, "secret-big.bin"), "{name}: only the temporary name may be left");
    }
}

/// 23. T1: チャンクが時間切れになったあと、同じ sshd が戻ってから Stop(abort_file)すると、一時の名前は(新しい接続で)消え、元の名前には
///     何も無い。書き終えたものは残る。abort_file と finish は待ち続けない。
#[tokio::test]
async fn ac121_5_after_a_chunk_timed_out_the_temporary_name_is_removed_once_the_host_is_back() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::with_connect_timeout(Duration::from_secs(5));
    let root = sshd.root("proj");
    let mut w = a_chunk_times_out(&sshd, &provider, &root).await;

    sshd.run("pause");
    sshd.run("resume");
    let started = Instant::now();
    within(40, "abort_file after the host is back", w.abort_file()).await;
    let _ = within(30, "finish after the host is back", w.finish()).await;
    assert!(started.elapsed() < Duration::from_secs(30), "the clean-up does not wait long ({:?})", started.elapsed());

    assert_eq!(names_in(&root), set(&["done.txt"]), "the temporary name is removed; nothing under the file's name");
    assert_eq!(std::fs::read(root.join("done.txt")).unwrap(), b"MARKER-done", "what was finished stays");
}

// ---------------------------------------------------------------------------
// 仕上げの検査(code-review の 4 回目の 1・2、verify の 4 回目の (3))の穴を直すもの(test-writer 2026-12-21・既存のテストは変えない)
//
// - T1(code-review 4 の 1): 時間切れが write_chunk の書き込みだけにある。止まった接続(切れずに答えない)では、make_dir(kind_of・mkdir)・
//   start_file(open)・finish_file(shutdown・rename・replace_file・free_name)が戻らない(russh-sftp の要求ごとの 10 秒まで待ち、種類も
//   TimedOut でない。finish_file はそのあと後始末でさらに待つ)。どれも set_chunk_timeout で設定した時間の時間切れで
//   `FsError::Io`(種類 `TimedOut`)として、「設定した時間 + 5 秒」の中で戻る。そのあとの abort_file・finish も上限の時間の中で戻る
// - T2(code-review 4 の 2・verify 4 の (3)): write_chunk がホストの側で失敗した(時間切れを含む)あと、その UploadWriter の今のファイルは
//   「壊れた」状態になる。接続が戻っても、以後の write_chunk・start_file・finish_file は失敗する(取りこぼしたチャンクのぶん中身がずれた
//   ファイルが元の名前で完成してはいけない)。abort_file は壊れたあとでも一時の名前を消せ、そのあとは新しい start_file で次のファイルが書ける
//
// ## 実装への約束(テストが使う名前と形。新しい公開の名前は無い)
// - `UploadWriter::{make_dir, start_file, finish_file}` は、ホストへの各要求(または 1 回の呼び出し全体)を `set_chunk_timeout` の時間で
//   区切る。時間切れは `Err(FsError::Io(io::Error::from(io::ErrorKind::TimedOut)))` 相当(文に名前・パスを入れない)
// - finish_file が時間切れで失敗したときも「設定した時間 + 5 秒」の中で戻る(その場で一時の名前の後始末に何秒も使わない。後始末は
//   abort_file・Drop・背景のタスクに任せてよい)
// - write_chunk が書き込みに入ってから失敗したら(時間切れ・I/O の失敗)、今のファイルに「壊れた」印を付ける。印の付いた間は write_chunk・
//   start_file・finish_file を断る(種類は問わない)。abort_file で印は消え、一時の名前を消す。書く前の断り(4 MiB 超え・申告の合計超え・
//   書いているファイルが無い)は印を付けない(既存の 20 が、断ったあとも同じファイルに書き続けられることを固定している)
//
// ## 赤の源
// - 24・25・26: 今は止まった接続で make_dir・start_file・finish_file が russh-sftp の 10 秒まで戻らない(種類も TimedOut でない)ので、
//   「2 秒 + 5 秒の中・TimedOut」で赤
// - 27: 今は止まった接続が戻る(SIGCONT)と、時間切れのあとの write_chunk・finish_file が Ok になり、ずれた中身のファイルが元の名前で
//   できるので赤(verify 4 の (3) の再現)
//
// ## 判断の記録(test-writer 2026-12-21)
// - finish_file の時間切れは、書いたあと止めて shutdown(閉じる)で止まる形で見る。rename・replace_file・free_name だけを止める
//   (shutdown を通したあとで止める)ことは外から決まった順に起こせないので、動きのテストにしない(reviewer と code-review が読む)。
//   なお、finish_file 全体を 1 つの時間切れで包むと、replace_file の「退避 → 名前を変える」の途中で捨てられ、古いファイルが退避の名前の
//   まま元の名前から消えるおそれがある(要求ごとに区切り、戻す処理を走らせる作りを勧める。テストでは固定しない)
// - 「壊れた」状態の間の start_file は失敗にする(依頼の T2 のとおり)。テストは write_chunk → start_file → finish_file の順に失敗を見て、
//   finish_file の失敗のあとに印が残るかどうかは固定しない(finish_file が失敗の後始末で今のファイルを終わらせる作りも許す)。abort_file の
//   あとに start_file が通ることは固定する(失敗を Stop のたびに引きずらない)
// - 止まった接続を戻すのは、27 では SIGCONT(接続を落とさない= verify 4 の (3) と同じ)、24〜26 では 22 と同じ pause → resume
// - 止まっている間に送った mkdir・open が、戻したあとにホストで行われていないことは固定しない(止めたプロセスは pause で KILL されるが、
//   順序はスクリプトしだい)。元の名前に中身のずれたファイルが無いこと・書き終えたものが残ることを見る
// ---------------------------------------------------------------------------

/// Resume what `stall` stopped, without closing anything (the network is back; the same connection goes on).
fn unstall(sshd: &Sshd) {
    let pids = sshd_processes(sshd);
    let status = Command::new("/bin/kill").arg("-CONT").args(&pids).status().expect("kill -CONT");
    assert!(status.success(), "the test sshd and its sessions run again: {pids:?}");
}

/// Start an upload with the tests' time limit and finish `done.txt` (the session is open and answers).
async fn an_upload_with_a_short_limit(sshd: &Sshd, provider: &SshProvider, root: &Path) -> UploadWriter {
    let root_s = s(root);
    let mut w = provider.upload_begin(&sshd.authority(), &root_s, &root_s, Resolution::Replace, 64 * MIB as u64).await.expect("upload_begin");
    w.set_chunk_timeout(CHUNK_LIMIT);
    w.start_file("done.txt").await.expect("start_file");
    w.write_chunk(b"MARKER-done").await.expect("write_chunk within the limit");
    w.finish_file().await.expect("finish_file");
    w
}

/// `fut` (a call over a stalled connection) fails as a timed-out connection within the time limit + 5 seconds, with no name or
/// path in the error.
async fn times_out<T: std::fmt::Debug>(what: &str, root: &Path, secrets: &[&str], fut: impl Future<Output = Result<T, FsError>>) {
    let started = Instant::now();
    let failure = within(60, what, fut).await.expect_err("a call over a stalled connection fails");
    let took = started.elapsed();
    assert!(took < CHUNK_LIMIT + Duration::from_secs(5), "{what} gives up within the time limit ({took:?}, limit {CHUNK_LIMIT:?})");
    assert!(
        matches!(&failure, FsError::Io(io) if io.kind() == std::io::ErrorKind::TimedOut),
        "{what} over a stalled connection is a timed-out I/O error: {failure:?}"
    );
    let root_s = s(root);
    let mut quiet = secrets.to_vec();
    quiet.push(root_s.as_str());
    assert_quiet(&failure, &quiet);
}

/// Stop after a timed-out call (the connection still stalled): abort_file and finish return within the bound, then the host is
/// brought back. What was finished stays.
async fn stop_and_bring_back(sshd: &Sshd, mut w: UploadWriter, root: &Path) {
    let started = Instant::now();
    within(60, "abort_file over a stalled connection", w.abort_file()).await;
    let _ = within(30, "finish over a stalled connection", w.finish()).await;
    assert!(started.elapsed() < Duration::from_secs(30), "Stop does not wait long on a stalled connection ({:?})", started.elapsed());
    sshd.run("pause");
    sshd.run("resume");
    assert_eq!(std::fs::read(root.join("done.txt")).unwrap(), b"MARKER-done", "what was finished stays");
}

/// 24. T1: 接続が止まったところで make_dir を呼ぶと、設定した時間(2 秒)+ 5 秒の中で `Io(TimedOut)` で戻る(無限に待たない・
///     russh-sftp の 10 秒まで待たない)。そのあとの abort_file・finish も上限の時間の中で戻る。
#[tokio::test]
async fn ac121_5_a_stalled_connection_times_out_make_dir() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::with_connect_timeout(Duration::from_secs(5));
    let root = sshd.root("proj");
    let mut w = an_upload_with_a_short_limit(&sshd, &provider, &root).await;

    stall(&sshd);
    times_out("make_dir over a stalled connection", &root, &["secret-dir"], w.make_dir("secret-dir")).await;
    stop_and_bring_back(&sshd, w, &root).await;
    for name in names_in(&root) {
        assert!(name == "done.txt" || name == "secret-dir", "{name}: nothing else is made");
    }
}

/// 25. T1: 接続が止まったところで start_file を呼ぶと(一時の名前を開くところで止まる)、設定した時間 + 5 秒の中で `Io(TimedOut)` で戻る。
///     そのあとの abort_file・finish も上限の時間の中で戻る。元の名前には何も無い。
#[tokio::test]
async fn ac121_5_a_stalled_connection_times_out_start_file() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::with_connect_timeout(Duration::from_secs(5));
    let root = sshd.root("proj");
    let mut w = an_upload_with_a_short_limit(&sshd, &provider, &root).await;

    stall(&sshd);
    times_out("start_file over a stalled connection", &root, &["secret-new"], w.start_file("secret-new.txt")).await;
    stop_and_bring_back(&sshd, w, &root).await;
    assert!(!exists(&root.join("secret-new.txt")), "nothing under the file's name");
    for name in names_in(&root) {
        assert!(name == "done.txt" || is_temp_name_of(&name, "secret-new.txt"), "{name}: only the temporary name may be left");
    }
}

/// 26. T1: ファイルを書いたあと接続が止まったところで finish_file を呼ぶと(閉じる・名前を付けるところで止まる)、設定した時間 + 5 秒の
///     中で `Io(TimedOut)` で戻る(後始末でさらに待たない)。そのあとの abort_file・finish も上限の時間の中で戻る。元の名前には何も無く、
///     書き終えたものは残る。
#[tokio::test]
async fn ac121_5_a_stalled_connection_times_out_finish_file() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::with_connect_timeout(Duration::from_secs(5));
    let root = sshd.root("proj");
    let mut w = an_upload_with_a_short_limit(&sshd, &provider, &root).await;
    w.start_file("secret-big.bin").await.expect("start_file");
    w.write_chunk(&pattern(MIB, 6)).await.expect("one MiB within the limit");

    stall(&sshd);
    times_out("finish_file over a stalled connection", &root, &["secret-big"], w.finish_file()).await;
    stop_and_bring_back(&sshd, w, &root).await;
    assert!(!exists(&root.join("secret-big.bin")), "no half-written file under its name");
    for name in names_in(&root) {
        assert!(name == "done.txt" || is_temp_name_of(&name, "secret-big.bin"), "{name}: only the temporary name may be left");
    }
}

/// 27. T2: チャンクが時間切れになったあと、接続を落とさずに戻しても(SIGCONT)、その UploadWriter の今のファイルは壊れたまま:
///     続きの write_chunk・start_file・finish_file は失敗し、元の名前には何もできない(中身のずれたファイルを完成させない)。
///     abort_file は壊れたあとでも一時の名前を消し、そのあとは新しい start_file で次のファイルが書ける。書き終えたものは残る。
#[tokio::test]
async fn ac121_5_after_a_chunk_failed_the_file_is_broken_until_stop() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::with_connect_timeout(Duration::from_secs(5));
    let root = sshd.root("proj");
    let mut w = a_chunk_times_out(&sshd, &provider, &root).await;

    unstall(&sshd);
    let again = within(30, "write_chunk after a chunk timed out", w.write_chunk(&pattern(MIB, 8))).await;
    assert!(again.is_err(), "a file that lost a chunk takes no more chunks, even once the connection is back: {again:?}");
    let other = within(30, "start_file after a chunk timed out", w.start_file("other.txt")).await;
    assert!(other.is_err(), "no other file starts before Stop while the file is broken: {other:?}");
    let finished = within(30, "finish_file after a chunk timed out", w.finish_file()).await;
    assert!(finished.is_err(), "a file that lost a chunk is not finished under its name: {finished:?}");
    assert!(!exists(&root.join("secret-big.bin")), "no file with shifted contents under its name");
    assert!(!exists(&root.join("other.txt")), "nothing under the other file's name");

    let started = Instant::now();
    within(40, "abort_file after a chunk timed out", w.abort_file()).await;
    assert!(started.elapsed() < Duration::from_secs(30), "the clean-up does not wait long ({:?})", started.elapsed());
    assert_eq!(names_in(&root), set(&["done.txt"]), "Stop removes the broken file's temporary name");

    within(30, "start_file after Stop", w.start_file("next.txt")).await.expect("after Stop, the next file starts");
    within(30, "write_chunk after Stop", w.write_chunk(b"MARKER-next")).await.expect("after Stop, the next file takes chunks");
    assert_eq!(within(30, "finish_file after Stop", w.finish_file()).await.expect("after Stop, the next file is finished"), "next.txt");
    within(30, "finish", w.finish()).await.expect("finish");
    assert_eq!(names_in(&root), set(&["done.txt", "next.txt"]));
    assert_eq!(std::fs::read(root.join("next.txt")).unwrap(), b"MARKER-next", "the next file is whole");
    assert_eq!(std::fs::read(root.join("done.txt")).unwrap(), b"MARKER-done", "what was finished stays");
}

// ---------------------------------------------------------------------------
// 仕上げの検査(verify の 5 回目の H3・code-review の 5 回目の 1)の穴を直すもの(test-writer 2026-12-21・既存のテストは変えない)
//
// - H3: start_file の open(一時の名前を CREATE|EXCL で開く)が時間切れで戻ると、今は current を置く前に Err を返すので、一時の名前を
//   誰も知らない。そのあとホストが戻って open を行うと、空の `.<名前>.vellis-upload-<4 文字>` が行き先に残り、abort_file・finish・Drop の
//   どれも消さない。start_file は時間切れのとき、その一時の名前を背景の後始末(`remove_in_background`)に渡す
//
// ## 実装への約束(新しい公開の名前は無い)
// - `UploadWriter::start_file`: open が時間切れ(`Io(TimedOut)`)で戻ったら、作ろうとした一時の名前を `remove_in_background` に渡して
//   から Err を返す(戻りの値・時間は 25 のまま。設定した時間 + 5 秒の中で `Io(TimedOut)`)。そのあとの start_file・write_chunk・
//   finish_file は今までどおり使える(壊れた印は付けない)
//
// ## 赤の源
// - 28: 今は start_file の時間切れのあとホストが戻ると、一時の名前が残る(verify 5 の H3 の再現)ので、「root は done.txt だけ」で赤
//
// ## 判断の記録(test-writer 2026-12-21)
// - 戻すのは SIGCONT(unstall。同じ接続のまま。verify 5 の再現のとおり)。sftp のサーバーは要求を順に処理するので、止まっている間に
//   出した後始末の remove は open のあとに行われる。後始末が背景で行われるのを待つため、root が done.txt だけになるまで 15 秒まで
//   見直す(CLEANUP_TIMEOUT 5 秒 × 2 回 + 余裕)
// - make_dir の時間切れで作られたフォルダは、依頼の外(verify 5 も許容と読む)なのでテストにしない
// ---------------------------------------------------------------------------

/// 28. H3: 接続が止まったところで start_file が時間切れで戻ったあと、接続を落とさずに戻して(SIGCONT)ホストが open を行っても、
///     その一時の名前は(背景の後始末で)消え、root には書き終えたものだけが残る。そのあと同じ UploadWriter で次のファイルが書ける。
#[tokio::test]
async fn ac121_5_after_start_file_timed_out_its_temporary_name_does_not_stay_once_the_host_is_back() {
    let _g = lock();
    let sshd = Sshd::start();
    let provider = SshProvider::with_connect_timeout(Duration::from_secs(5));
    let root = sshd.root("proj");
    let mut w = an_upload_with_a_short_limit(&sshd, &provider, &root).await;

    stall(&sshd);
    times_out("start_file over a stalled connection", &root, &["secret-x"], w.start_file("secret-x.txt")).await;
    unstall(&sshd);

    let deadline = Instant::now() + Duration::from_secs(15);
    let mut left = names_in(&root);
    while left != set(&["done.txt"]) && Instant::now() < deadline {
        tokio::time::sleep(Duration::from_millis(250)).await;
        left = names_in(&root);
    }
    assert_eq!(left, set(&["done.txt"]), "the temporary name of the file that timed out does not stay once the host is back");
    assert_eq!(std::fs::read(root.join("done.txt")).unwrap(), b"MARKER-done", "what was finished stays");

    within(30, "start_file after the host is back", w.start_file("y.txt")).await.expect("the next file starts");
    within(30, "write_chunk after the host is back", w.write_chunk(b"MARKER-y")).await.expect("the next file takes chunks");
    assert_eq!(within(30, "finish_file after the host is back", w.finish_file()).await.expect("the next file is finished"), "y.txt");
    within(30, "finish", w.finish()).await.expect("finish");
    assert_eq!(names_in(&root), set(&["done.txt", "y.txt"]), "no temporary name is left after the upload");
    assert_eq!(std::fs::read(root.join("y.txt")).unwrap(), b"MARKER-y", "the next file is whole");
}
