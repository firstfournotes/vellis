//! 要件133 ステージ1 の受け入れテスト — 手元に立てたテスト用の sshd(scripts/e2e-sshd.sh)から、sftp で範囲を読む。
//! 接続の要らない部分と**公開の形(関数の名前と署名)は acceptance_req133.rs の先頭**(implementer はそれに従う)。
//!
//! 持ち場: AC-133-1(中身・転送した量・端の答え)・AC-133-3(2 回目は転送しない・変わったら読み直す・合計 128MB)・AC-133-4(ほかの読み取りを
//! 待たせない・やめる・切れたら 1 回つなぎ直して続く)・契約5・7・9 の Rust の側(`handle_asset_load`)・契約10(書かない・コマンドを動かさない・ログ)。
//!
//! ## 測り方
//! - sshd と Vellis の間に、このファイルの中継(`Relay`。127.0.0.1 の空きポート)を挟み、**中継を通ったバイト数**を転送した量とする。接続の数・速さの
//!   制限・途中で切る・新しい接続を断る/黙らせるのも中継でする。sshd の道具は acceptance_req120_sshd.rs と同じ(偽の HOME・使い捨ての鍵。
//!   外のネットワークに出ない・本物の ~/.ssh に触らない)
//! - URI は `ssh://vellis-e2e:<中継のポート>/…`(URI のポートが ssh の設定より優先される)。中継のポートの鍵は偽の HOME の known_hosts に覚えられる
//! - 転送した量の上限= 求めた範囲 + 1MiB(先読みの上限) + ssh と sftp の包みの分(2% + 64KiB)
//! - 環境変数(HOME など)はプロセスで 1 つなので、このファイルのテストは 1 つずつ動かす(ロック)
//!
//! ## 赤の源
//! `vellis_lib::commands::asset_load` と `SshProvider::{read_ranges, read_cache}` が無いので、コンパイルで赤。
//!
//! ## 判断の記録(test-writer 2026-12-24)
//! - つなぎ直したあとは、届いているところを読み直さない(契約3「同じところをもう一度転送しない」と AC-133-4「続く」)。全体の転送量で見る
//! - 切れたことは要求の時間切れ(30 秒)を待たずに分かること(20 秒以内に続くか、失敗を返す)。russh-sftp 2.1.1 は、切れても待っている要求を
//!   時間切れまで返さないので、接続が閉じたことを見て切り上げる必要がある
//! - 失敗の理由の文そのものは固定しない。1 行であること・権限なしと見つからないが別の文であること・応答の本文と知らせが同じ文であることを見る

#![cfg(feature = "provider-ssh")]

use std::collections::BTreeMap;
use std::ffi::OsString;
use std::io::{Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::os::unix::fs::{symlink, PermissionsExt};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use tracing_subscriber::fmt::MakeWriter;
use tracing_subscriber::EnvFilter;

use vellis_lib::commands::asset::handle_asset_for_window;
use vellis_lib::commands::asset_load::{handle_asset_load, AssetLoadProgress, AssetLoads};
use vellis_lib::commands::AppState;
use vellis_lib::fs::provider::FileProvider;
use vellis_lib::fs::registry::FileProviderRegistry;
use vellis_lib::fs::ssh::SshProvider;
use vellis_lib::fs::uri::Uri;
use vellis_lib::watch::hub::DocumentCoordinator;
use vellis_lib::window::manager::{WindowArgs, WindowManager};

const MIB: u64 = 1024 * 1024;
const KIB: u64 = 1024;

/// 先読みの上限(AC-133-1)。
const READ_AHEAD: u64 = MIB;

/// 大きな読み取りの途中を作るときの速さ。
const SLOW: u64 = 4 * MIB;

/// 切れたこと・やめたことが分かるまでの上限(要求の時間切れの 30 秒より短い)。
const SOON: Duration = Duration::from_secs(20);

const WIN: &str = "main";

/// `wanted` バイトを読むときの、転送した量の上限。
fn ceiling(wanted: u64) -> u64 {
    let bytes = wanted + READ_AHEAD;
    bytes + bytes / 50 + 64 * KIB
}

/// 位置から中身が一意に決まるバイト列(`seed` で版を分ける)。
fn content_of(seed: u64, start: u64, len: usize) -> Vec<u8> {
    let skip = (start % 8) as usize;
    let mut out = Vec::with_capacity(len + 16);
    let mut word = start / 8;
    while out.len() < len + skip {
        out.extend_from_slice(&(word ^ seed).wrapping_mul(0x9E37_79B9_7F4A_7C15).to_le_bytes());
        word += 1;
    }
    out.drain(..skip);
    out.truncate(len);
    out
}

fn content(start: u64, len: usize) -> Vec<u8> {
    content_of(0, start, len)
}

// ---------------------------------------------------------------------------
// テスト用の sshd(acceptance_req120_sshd.rs と同じ道具)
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
    root: PathBuf,
    alias: String,
    port: u16,
    saved_env: Vec<(&'static str, Option<OsString>)>,
}

impl Sshd {
    fn start() -> Sshd {
        Sshd::start_with(&[])
    }

    /// `options` は scripts/e2e-sshd.sh の選び(環境変数)。
    fn start_with(options: &[(&str, &str)]) -> Sshd {
        assert!(Path::new("/usr/sbin/sshd").exists(), "/usr/sbin/sshd is on this Mac and the CI runner");
        let base = Path::new(env!("CARGO_TARGET_TMPDIR"));
        std::fs::create_dir_all(base).unwrap();
        let tmp = tempfile::Builder::new().prefix("req133-").tempdir_in(base).unwrap();
        let mut cmd = Command::new(script());
        cmd.arg("start").arg(tmp.path()).env("VELLIS_E2E_SSHD_SFTP_HOME", "1");
        for k in [
            "VELLIS_E2E_SSHD_DIR",
            "VELLIS_E2E_SSHD_PORT",
            "VELLIS_E2E_SSHD_TOFU",
            "VELLIS_E2E_SSHD_NO_AGENT",
            "VELLIS_E2E_SSHD_TMUX_TMPDIR",
            "VELLIS_E2E_SSHD_MAX_SESSIONS",
        ] {
            cmd.env_remove(k);
        }
        cmd.envs(options.iter().copied());
        let out = cmd.output().expect("run scripts/e2e-sshd.sh start");
        assert!(out.status.success(), "e2e-sshd.sh start failed:\n{}", String::from_utf8_lossy(&out.stderr));
        let exports = parse_exports(&String::from_utf8_lossy(&out.stdout));
        let dir = PathBuf::from(&exports["VELLIS_E2E_SSHD_DIR"]);

        let env_out = Command::new(script()).arg("exec").arg(&dir).arg("--").arg("/usr/bin/env").output().expect("e2e-sshd.sh exec env");
        assert!(env_out.status.success(), "e2e-sshd.sh exec env failed:\n{}", String::from_utf8_lossy(&env_out.stderr));
        let app_env: BTreeMap<String, String> = String::from_utf8_lossy(&env_out.stdout)
            .lines()
            .filter_map(|l| l.split_once('=').map(|(k, v)| (k.to_string(), v.to_string())))
            .collect();
        let mut saved_env = Vec::new();
        for k in APP_ENV {
            saved_env.push((k, std::env::var_os(k)));
            std::env::set_var(k, app_env.get(k).unwrap_or_else(|| panic!("the app env has {k}")));
        }
        assert_eq!(std::env::var("HOME").unwrap(), dir.join("home").to_str().unwrap(), "the fake home");
        Sshd {
            tmp: Some(tmp),
            root: dir.join("root"),
            alias: exports["VELLIS_E2E_SSH_ALIAS"].clone(),
            port: exports["VELLIS_E2E_SSH_PORT"].parse().unwrap(),
            dir,
            saved_env,
        }
    }

    /// `len` バイトの大きなファイルを置く。更新時刻は `secs`(sftp の時刻は秒まで)。
    fn put(&self, name: &str, bytes: &[u8], secs: u64) -> PathBuf {
        let path = self.root.join(name);
        std::fs::write(&path, bytes).unwrap();
        set_time(&path, secs);
        path
    }

    /// sshd がコマンドを動かした回数(LogLevel VERBOSE の `Starting session: command`)。
    fn commands_run(&self) -> usize {
        self.sessions_started("command")
    }

    /// 始まった sftp のチャネルの数。
    fn sftp_sessions(&self) -> usize {
        self.sessions_started("subsystem 'sftp'")
    }

    fn sessions_started(&self, what: &str) -> usize {
        let log = std::fs::read_to_string(self.dir.join("sshd/sshd.log")).unwrap();
        log.matches(&format!("Starting session: {what}")).count()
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
        drop(self.tmp.take());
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

fn set_time(path: &Path, secs: u64) {
    let file = std::fs::File::options().write(true).open(path).unwrap();
    file.set_modified(UNIX_EPOCH + Duration::from_secs(secs)).unwrap();
}

// ---------------------------------------------------------------------------
// 中継(転送した量を数える・遅くする・切る)
// ---------------------------------------------------------------------------

#[derive(Default)]
struct RelayState {
    /// sshd → Vellis に渡したバイト。
    down: AtomicU64,
    /// Vellis → sshd に渡したバイト。
    up: AtomicU64,
    connections: AtomicU64,
    /// 1 秒あたりのバイト数(0= 制限なし)。
    rate: AtomicU64,
    /// 下りの 1 塊ごとに、渡すのを遅らせるミリ秒(0= 遅らせない。答えの遅い回線)。
    delay_ms: AtomicU64,
    /// あとこれだけ渡したら、生きている接続を 1 回切る(0 以下= 何もしない)。
    cut_once: AtomicI64,
    /// どの接続も、これだけ渡したら切る(0= しない)。
    cut_each: AtomicU64,
    /// 新しい接続をすぐ閉じる(戻らないホスト)。
    refuse: AtomicBool,
    /// 新しい接続を受けたまま黙る(つながりかけのホスト)。
    hold: AtomicBool,
    stop: AtomicBool,
    live: Mutex<Vec<TcpStream>>,
}

impl RelayState {
    fn cut_all(&self) {
        for s in self.live.lock().unwrap().drain(..) {
            let _ = s.shutdown(Shutdown::Both);
        }
    }

    /// 下りの 1 塊を渡してよいか(切るなら false)。
    fn pass_down(&self, n: u64, of_connection: u64) -> bool {
        let each = self.cut_each.load(Ordering::SeqCst);
        if each > 0 && of_connection >= each {
            return false;
        }
        let left = self.cut_once.load(Ordering::SeqCst);
        if left > 0 && self.cut_once.fetch_sub(n as i64, Ordering::SeqCst) <= n as i64 {
            self.cut_once.store(0, Ordering::SeqCst);
            return false;
        }
        true
    }
}

struct Relay {
    port: u16,
    state: Arc<RelayState>,
}

impl Relay {
    fn start(target: u16) -> Relay {
        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("bind a loopback port");
        let port = listener.local_addr().unwrap().port();
        let state = Arc::new(RelayState::default());
        let shared = state.clone();
        std::thread::spawn(move || {
            for client in listener.incoming() {
                if shared.stop.load(Ordering::SeqCst) {
                    break;
                }
                let Ok(client) = client else { continue };
                shared.connections.fetch_add(1, Ordering::SeqCst);
                if shared.refuse.load(Ordering::SeqCst) {
                    let _ = client.shutdown(Shutdown::Both);
                    continue;
                }
                if shared.hold.load(Ordering::SeqCst) {
                    shared.live.lock().unwrap().push(client);
                    continue;
                }
                let server = TcpStream::connect(("127.0.0.1", target)).expect("connect to the test sshd");
                let _ = client.set_nodelay(true);
                let _ = server.set_nodelay(true);
                {
                    let mut live = shared.live.lock().unwrap();
                    live.push(client.try_clone().unwrap());
                    live.push(server.try_clone().unwrap());
                }
                let (up_from, up_to) = (client.try_clone().unwrap(), server.try_clone().unwrap());
                let up_state = shared.clone();
                std::thread::spawn(move || pump(up_from, up_to, &up_state, false));
                let down_state = shared.clone();
                std::thread::spawn(move || pump(server, client, &down_state, true));
            }
        });
        Relay { port, state }
    }

    fn down(&self) -> u64 {
        self.state.down.load(Ordering::SeqCst)
    }
    fn up(&self) -> u64 {
        self.state.up.load(Ordering::SeqCst)
    }
    fn connections(&self) -> u64 {
        self.state.connections.load(Ordering::SeqCst)
    }
    fn slow_down(&self, bytes_per_second: u64) {
        self.state.rate.store(bytes_per_second, Ordering::SeqCst);
    }

    /// 転送が止まるまで待って(0.5 秒のあいだ増えない)、渡したバイトの合計を返す。
    async fn settled(&self) -> u64 {
        let started = Instant::now();
        let mut last = self.down();
        loop {
            tokio::time::sleep(Duration::from_millis(500)).await;
            let now = self.down();
            if now == last {
                return now;
            }
            assert!(started.elapsed() < SOON, "the transfer does not stop: {now} bytes and counting");
            last = now;
        }
    }

    /// 渡したバイトが `bytes` 増えるまで待つ。
    async fn wait_for(&self, bytes: u64) {
        let target = self.down() + bytes;
        let started = Instant::now();
        while self.down() < target {
            assert!(started.elapsed() < SOON, "only {} of {target} bytes went through", self.down());
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }
}

impl Drop for Relay {
    fn drop(&mut self) {
        self.state.stop.store(true, Ordering::SeqCst);
        self.state.cut_all();
        let _ = TcpStream::connect(("127.0.0.1", self.port));
    }
}

fn pump(mut from: TcpStream, mut to: TcpStream, state: &RelayState, down: bool) {
    let mut buf = vec![0u8; 16 * 1024];
    let mut of_connection = 0u64;
    loop {
        let n = match from.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => n,
        };
        of_connection += n as u64;
        if down && !state.pass_down(n as u64, of_connection) {
            break;
        }
        if down {
            std::thread::sleep(Duration::from_millis(state.delay_ms.load(Ordering::SeqCst)));
        }
        if to.write_all(&buf[..n]).is_err() {
            break;
        }
        if down {
            state.down.fetch_add(n as u64, Ordering::SeqCst);
            let rate = state.rate.load(Ordering::SeqCst);
            if rate > 0 {
                std::thread::sleep(Duration::from_secs_f64(n as f64 / rate as f64));
            }
        } else {
            state.up.fetch_add(n as u64, Ordering::SeqCst);
        }
    }
    let _ = from.shutdown(Shutdown::Both);
    let _ = to.shutdown(Shutdown::Both);
}

// ---------------------------------------------------------------------------
// 道具
// ---------------------------------------------------------------------------

/// リモートの絶対パスの URI(中継を通る)。
fn uri(sshd: &Sshd, relay: &Relay, path: &Path) -> Uri {
    Uri::parse(&format!("ssh://{}:{}{}", sshd.alias, relay.port, path.display())).unwrap()
}

/// パスの、URL にそのまま書けない文字を %XX にする。
fn encode(path: &str) -> String {
    path.bytes()
        .map(|b| match b {
            b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'/' | b'.' | b'-' | b'_' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

fn load_request(sshd: &Sshd, relay: &Relay, path: &Path, load: &str, range: Option<&str>) -> http::Request<Vec<u8>> {
    let url = format!("vellis-asset://ssh/{}:{}{}?v=1&load={load}", sshd.alias, relay.port, encode(path.to_str().unwrap()));
    let mut req = http::Request::builder().method(http::Method::GET).uri(url);
    if let Some(range) = range {
        req = req.header("Range", range);
    }
    req.body(Vec::new()).unwrap()
}

/// 窓 `main` が、中継を通るホストを root に開いている AppState。
async fn window_state(sshd: &Sshd, relay: &Relay) -> Arc<AppState> {
    let registry = Arc::new(FileProviderRegistry::new());
    let state = AppState {
        fs_registry: registry.clone(),
        coordinator: Arc::new(DocumentCoordinator::new(registry)),
        window_manager: Arc::new(tokio::sync::Mutex::new(WindowManager::new())),
        annotation_stores: Arc::new(std::sync::Mutex::new(std::collections::HashMap::new())),
    };
    {
        let mut wm = state.window_manager.lock().await;
        wm.register_window(WIN.to_string(), WindowArgs::default());
        wm.get_mut(WIN).unwrap().root_uri = Some(uri(sshd, relay, &sshd.root));
    }
    Arc::new(state)
}

type Notices = Arc<Mutex<Vec<AssetLoadProgress>>>;

/// `handle_asset_load` を最後まで待ち、応答と知らせを返す。
async fn load(state: &AppState, loads: &AssetLoads, req: http::Request<Vec<u8>>) -> (http::Response<Vec<u8>>, Vec<AssetLoadProgress>) {
    let notices = Mutex::new(Vec::new());
    let notify = |p: AssetLoadProgress| notices.lock().unwrap().push(p);
    let resp = handle_asset_load(state, loads, WIN, req, &notify).await;
    let notices = notices.lock().unwrap().clone();
    (resp, notices)
}

/// `handle_asset_load` を別のタスクで始める。
fn start_load(
    state: &Arc<AppState>,
    loads: &Arc<AssetLoads>,
    req: http::Request<Vec<u8>>,
) -> (tokio::task::JoinHandle<http::Response<Vec<u8>>>, Notices) {
    let notices: Notices = Arc::default();
    let (state, loads, seen) = (state.clone(), loads.clone(), notices.clone());
    let task = tokio::spawn(async move {
        let notify = move |p: AssetLoadProgress| seen.lock().unwrap().push(p);
        handle_asset_load(&state, &loads, WIN, req, &notify).await
    });
    (task, notices)
}

/// root の下の、名前・大きさ・更新時刻(書いていないことを見る)。
fn listing(root: &Path) -> BTreeMap<PathBuf, (u64, SystemTime)> {
    let mut out = BTreeMap::new();
    for e in std::fs::read_dir(root).unwrap().flatten() {
        let meta = std::fs::symlink_metadata(e.path()).unwrap();
        out.insert(e.path(), (meta.len(), meta.modified().unwrap()));
        if meta.is_dir() && meta.permissions().mode() & 0o500 == 0o500 {
            out.extend(listing(&e.path()));
        }
    }
    out
}

#[derive(Clone, Default)]
struct Captured(Arc<Mutex<Vec<u8>>>);

impl Write for Captured {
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

// ---------------------------------------------------------------------------
// AC-133-1 — 求めた範囲だけを読む
// ---------------------------------------------------------------------------

/// 大きなファイルの途中の範囲の中身が正しく、転送した量が「求めた範囲 + 先読みの上限」を超えない。
#[tokio::test]
async fn ac133_1_a_range_transfers_the_range_and_not_the_file() {
    let _g = lock();
    let sshd = Sshd::start();
    let relay = Relay::start(sshd.port);
    let big = sshd.put("big.bin", &content(0, 48 * MIB as usize), 1_700_000_000);
    let provider = SshProvider::new();
    let big = uri(&sshd, &relay, &big);
    provider.stat(&big).await.expect("stat through the relay");

    for (start, len) in [(20 * MIB + 123, 3 * MIB), (40 * MIB + 7, 16), (0, 1024)] {
        let before = relay.settled().await;
        let got = provider.read_range(&big, start, len).await.expect("read_range");
        assert!(got == content(start, len as usize), "the bytes at {start} ({} of {len})", got.len());
        let moved = relay.settled().await - before;
        assert!(moved <= ceiling(len), "{len} bytes at {start}: {moved} bytes were transferred (limit {})", ceiling(len));
    }
    assert_eq!(relay.connections(), 1, "the reads use the connection that is already open (契約4)");
    assert_eq!(sshd.sftp_sessions(), 2, "on a channel of their own (要件の「機械が決めたこと」)");
}

/// 末尾を越えた範囲・末尾から先・空の範囲・空のファイルは、今と同じくエラーでなく、あるだけを返す。
#[tokio::test]
async fn ac133_1_the_edges_of_a_file_answer_as_before() {
    let _g = lock();
    let sshd = Sshd::start();
    let relay = Relay::start(sshd.port);
    let size = 2 * MIB + 5;
    let file = uri(&sshd, &relay, &sshd.put("file.bin", &content(0, size as usize), 1_700_000_000));
    let empty = uri(&sshd, &relay, &sshd.put("empty.bin", b"", 1_700_000_000));
    let provider = SshProvider::new();

    let past = provider.read_range(&file, MIB, 10 * MIB).await.expect("past the end");
    assert!(past == content(MIB, (size - MIB) as usize), "what is left ({} bytes)", past.len());
    let all = provider.read_range(&file, 0, u64::MAX).await.expect("an unknown size reads to the end");
    assert!(all == content(0, size as usize), "the whole file ({} bytes)", all.len());
    for (start, len) in [(size, 10), (size + 100, 10), (u64::MAX, 10), (100, 0)] {
        let got = provider.read_range(&file, start, len).await.unwrap_or_else(|e| panic!("({start}, {len}): {e}"));
        assert!(got.is_empty(), "({start}, {len}) is empty");
    }
    assert!(provider.read_range(&empty, 0, u64::MAX).await.expect("an empty file").is_empty());
}

/// 無いファイル・フォルダ・フォルダへのリンク・権限なしのエラーは、全体の読み取り(今の答え)と同じ文。範囲の読み取りは、サーバーの答えの
/// エラーではつなぎ直さない。比べる相手の `read_bytes` はフォルダの読み取りの失敗を切断として扱い 1 回つなぎ直す(acceptance_req5a.rs の f5)
/// ので、接続の数は `read_range` の前後で比べる。
#[tokio::test]
async fn ac133_1_what_cannot_be_read_fails_as_before() {
    let _g = lock();
    let sshd = Sshd::start();
    let relay = Relay::start(sshd.port);
    let locked = sshd.put("locked.bin", b"locked", 1_700_000_000);
    std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o000)).unwrap();
    symlink(sshd.root.join("docs"), sshd.root.join("docs-link")).unwrap();
    let provider = SshProvider::new();

    for name in ["missing.bin", "docs", "docs-link", "locked.bin"] {
        let target = uri(&sshd, &relay, &sshd.root.join(name));
        let whole = provider.read_bytes(&target).await.expect_err(name);
        let connections = relay.connections();
        let range = provider.read_range(&target, 0, 10).await.expect_err(name);
        assert_eq!(relay.connections(), connections, "{name}: an answer of the server does not reopen the connection");
        assert_eq!(range.to_string(), whole.to_string(), "{name}: the same answer as before");
        assert_eq!(std::mem::discriminant(&range), std::mem::discriminant(&whole), "{name}: the same kind of error");
    }
}

/// 契約2: 離れた範囲をいくつも読むとき、ファイルは開いたまま使う(範囲ごとに開き直すと、そのたびに長いパスが送られる)。中身は求めた並び。
#[tokio::test]
async fn ac133_1_scattered_ranges_use_one_open_file() {
    let _g = lock();
    let sshd = Sshd::start();
    let relay = Relay::start(sshd.port);
    let name = format!("{}.bin", "scattered-".repeat(20));
    let file = uri(&sshd, &relay, &sshd.put(&name, &content(0, 40 * MIB as usize), 1_700_000_000));
    let provider = SshProvider::new();
    provider.stat(&file).await.expect("stat through the relay");

    let ranges: Vec<(u64, u64)> = (0..2000u64).map(|i| (i * 20_000 + i % 7, 500 + i % 1000)).collect();
    let wanted: u64 = ranges.iter().map(|(_, len)| len).sum();
    let (down, up) = (relay.settled().await, relay.up());
    let got = provider.read_ranges(&file, &ranges).await.expect("read_ranges");
    assert_eq!(got.len(), ranges.len());
    for ((start, len), bytes) in ranges.iter().zip(&got) {
        assert!(*bytes == content(*start, *len as usize), "the range at {start}");
    }
    let moved = relay.settled().await - down;
    // 1 つの答えの包み(sftp と ssh)は 100 バイトほど。
    let limit = ceiling(wanted) + 200 * ranges.len() as u64;
    assert!(moved <= limit, "{wanted} bytes in {} ranges: {moved} bytes were transferred (limit {limit})", ranges.len());
    let asked = (relay.up() - up) / ranges.len() as u64;
    assert!(asked < 200, "{asked} bytes were sent for each range — the file is opened again and again");

    let missing = uri(&sshd, &relay, &sshd.root.join("missing.bin"));
    assert!(provider.read_ranges(&missing, &[(0, 10), (100, 10)]).await.is_err(), "a missing file is an error");
}

// ---------------------------------------------------------------------------
// AC-133-3 — 控え
// ---------------------------------------------------------------------------

/// 同じ範囲(とその中)の 2 回目は転送しない。離れた範囲の読み取りも、控えにあるところは転送しない。
/// 大きさか更新時刻が変わると読み直す。
#[tokio::test]
async fn ac133_3_the_second_read_is_not_transferred_until_the_file_changes() {
    let _g = lock();
    let sshd = Sshd::start();
    let relay = Relay::start(sshd.port);
    let path = sshd.put("doc.pdf", &content_of(1, 0, 6 * MIB as usize), 1_700_000_000);
    let file = uri(&sshd, &relay, &path);
    let provider = SshProvider::new();
    let (start, len) = (MIB + 11, 3 * MIB);
    let read = || async { provider.read_range(&file, start, len).await.expect("read_range") };

    assert!(read().await == content_of(1, start, len as usize));
    let before = relay.settled().await;
    assert!(read().await == content_of(1, start, len as usize), "the second read has the same bytes");
    let inside = provider.read_range(&file, start + 100, 1000).await.expect("inside");
    assert!(inside == content_of(1, start + 100, 1000));
    let spans = provider.read_ranges(&file, &[(start + MIB, 500), (start + 5, 500)]).await.expect("read_ranges");
    assert!(spans[0] == content_of(1, start + MIB, 500) && spans[1] == content_of(1, start + 5, 500));
    let moved = relay.settled().await - before;
    assert!(moved < 32 * KIB, "the second reads transferred {moved} bytes");

    // 更新時刻だけが違う(大きさは同じ)。
    sshd.put("doc.pdf", &content_of(2, 0, 6 * MIB as usize), 1_700_000_100);
    assert!(read().await == content_of(2, start, len as usize), "a new modification time is read again");
    // 大きさだけが違う(更新時刻は同じ)。
    sshd.put("doc.pdf", &content_of(3, 0, 6 * MIB as usize + 1), 1_700_000_100);
    assert!(read().await == content_of(3, start, len as usize), "a new size is read again");
}

/// 控えの合計は 128MB を超えない(それより多く読んでも、中身は正しい)。
#[tokio::test]
async fn ac133_3_the_cache_never_holds_more_than_128_mb() {
    let _g = lock();
    let sshd = Sshd::start();
    let relay = Relay::start(sshd.port);
    let file = uri(&sshd, &relay, &sshd.put("huge.bin", &content(0, 144 * MIB as usize), 1_700_000_000));
    let provider = SshProvider::new();
    let limit = 128 * MIB as usize;
    for i in 0..18u64 {
        let got = provider.read_range(&file, i * 8 * MIB, 8 * MIB).await.expect("read_range");
        assert!(got == content(i * 8 * MIB, 8 * MIB as usize), "part {i}");
        assert!(provider.read_cache().held_bytes() <= limit, "part {i}: {} bytes are held", provider.read_cache().held_bytes());
    }
    assert!(provider.read_cache().held_bytes() > limit / 2, "the reads are held: {}", provider.read_cache().held_bytes());
    let again = provider.read_range(&file, 0, MIB).await.expect("the part that was dropped");
    assert!(again == content(0, MIB as usize), "what was dropped is read again");
}

// ---------------------------------------------------------------------------
// AC-133-4 — ほかの読み取りを待たせない・やめる・切れたら続ける
// ---------------------------------------------------------------------------

/// 大きな読み取りの途中でも、同じホストの一覧・小さな文書・変更の見張りが動く。読み取りを捨てると転送が止まり、接続はそのまま使える。
#[tokio::test]
async fn ac133_4_other_reads_finish_during_a_large_one_and_dropping_it_stops_the_transfer() {
    let _g = lock();
    let sshd = Sshd::start();
    let relay = Relay::start(sshd.port);
    let big = uri(&sshd, &relay, &sshd.put("big.bin", &content(0, 96 * MIB as usize), 1_700_000_000));
    let provider = Arc::new(SshProvider::new());
    provider.stat(&big).await.expect("stat through the relay");

    relay.slow_down(SLOW); // 96MiB に 24 秒
    let reading = tokio::spawn({
        let (provider, big) = (provider.clone(), big.clone());
        async move { provider.read_range(&big, 0, 96 * MIB).await.map(|b| b.len()) }
    });
    relay.wait_for(2 * MIB).await;

    let started = Instant::now();
    let names: Vec<String> = provider.list(&uri(&sshd, &relay, &sshd.root)).await.expect("list").into_iter().map(|e| e.name).collect();
    assert!(names.contains(&"README.md".to_string()), "{names:?}");
    let text = provider.read_text(&uri(&sshd, &relay, &sshd.root.join("docs/guide.md"))).await.expect("read_text");
    assert!(text.starts_with("# Guide"));
    let quick = started.elapsed();
    assert!(quick < Duration::from_secs(5), "the list and a small document took {quick:?} during the large read");

    let (tx, mut rx) = tokio::sync::mpsc::channel(8);
    let notes = sshd.root.join("notes.txt");
    let _watch = provider.watch(&uri(&sshd, &relay, &notes), tx).await.expect("watch");
    tokio::time::sleep(Duration::from_millis(1500)).await;
    std::fs::write(&notes, "changed while the large file is read\n").unwrap();
    let event = tokio::time::timeout(Duration::from_secs(10), rx.recv()).await.expect("the change is seen during the large read");
    assert!(event.is_some());
    assert!(!reading.is_finished(), "the large read is still going");
    drop(_watch);

    // 契約5: 捨てたあとに届くのは、もう送ってしまった分(1MiB まで)だけ。
    let before = relay.down();
    reading.abort();
    let _ = reading.await;
    let moved = relay.settled().await - before;
    assert!(moved <= 2 * MIB, "{moved} bytes came after the read was dropped");

    relay.slow_down(0);
    provider.stat(&big).await.expect("the connection is still usable");
    assert_eq!(relay.connections(), 1, "everything ran on one connection (契約4)");
}

/// 読み取りの途中で接続が切れると、1 回つなぎ直して続ける。届いていたところは読み直さない。
#[tokio::test]
async fn ac133_4_a_cut_connection_is_opened_once_more_and_the_read_goes_on() {
    let _g = lock();
    let sshd = Sshd::start();
    let relay = Relay::start(sshd.port);
    let size = 32 * MIB;
    let big = uri(&sshd, &relay, &sshd.put("big.bin", &content(0, size as usize), 1_700_000_000));
    let provider = SshProvider::new();
    provider.stat(&big).await.expect("stat through the relay");

    let before = relay.settled().await;
    relay.state.cut_once.store(20 * MIB as i64, Ordering::SeqCst);
    let got = tokio::time::timeout(SOON, provider.read_range(&big, 0, size))
        .await
        .expect("the cut is noticed without waiting for a request to time out")
        .expect("the read goes on");
    assert!(got == content(0, size as usize), "the bytes are right after the cut ({} bytes)", got.len());
    assert_eq!(relay.connections(), 2, "opened once more");
    let moved = relay.settled().await - before;
    assert!(moved <= ceiling(size) + 2 * MIB, "{moved} bytes for a {size}-byte file: what had arrived was read again");
}

/// つなぎ直すのは 1 回だけ。また切れたとき・戻らないホストのときは、待ち続けずに失敗を返す。
#[tokio::test]
async fn ac133_4_a_second_cut_and_a_host_that_is_gone_are_errors() {
    let _g = lock();
    let sshd = Sshd::start();
    let relay = Relay::start(sshd.port);
    let big = uri(&sshd, &relay, &sshd.put("big.bin", &content(0, 48 * MIB as usize), 1_700_000_000));

    let provider = SshProvider::new();
    relay.state.cut_each.store(8 * MIB, Ordering::SeqCst);
    let twice = tokio::time::timeout(SOON, provider.read_range(&big, 0, 48 * MIB)).await.expect("returns soon");
    assert!(twice.is_err(), "the second cut is a failure");
    assert_eq!(relay.connections(), 2, "opened once more, and only once");
    relay.state.cut_each.store(0, Ordering::SeqCst);

    let provider = SshProvider::new();
    provider.stat(&big).await.expect("the host is back");
    let connections = relay.connections();
    relay.state.refuse.store(true, Ordering::SeqCst);
    relay.state.cut_once.store(8 * MIB as i64, Ordering::SeqCst);
    let gone = tokio::time::timeout(SOON, provider.read_range(&big, 0, 48 * MIB)).await.expect("returns soon");
    assert!(gone.is_err(), "a host that does not come back is a failure");
    assert_eq!(relay.connections(), connections + 1, "tried once more");
}

// ---------------------------------------------------------------------------
// 契約2・4 — いくつもの読み取りが同時に走るとき(送ってある量の上限は、接続で 1 つ)
// ---------------------------------------------------------------------------

/// `names` 個の別のファイル(中身は同じ `size` バイト。実体は 1 つ)を置いた sshd と、それを読む provider。
async fn many_files(names: usize, size: u64) -> (Sshd, Relay, Arc<SshProvider>, Vec<Uri>) {
    let sshd = Sshd::start();
    let relay = Relay::start(sshd.port);
    let first = sshd.put("many-0.bin", &content(0, size as usize), 1_700_000_000);
    let mut files = vec![uri(&sshd, &relay, &first)];
    for i in 1..names {
        let name = sshd.root.join(format!("many-{i}.bin"));
        std::fs::hard_link(&first, &name).unwrap();
        files.push(uri(&sshd, &relay, &name));
    }
    let provider = Arc::new(SshProvider::new());
    // 接続と、範囲の読み取りのチャネルを先に作る。
    provider.read_range(&uri(&sshd, &relay, &sshd.root.join("README.md")), 0, 1).await.expect("the first read");
    (sshd, relay, provider, files)
}

type Reading = tokio::task::JoinHandle<Result<Vec<u8>, vellis_lib::errors::FsError>>;

/// どのファイルも、先頭から `size` バイトを同時に読み始める。
fn read_all(provider: &Arc<SshProvider>, files: &[Uri], size: u64) -> Vec<Reading> {
    let read = |file: &Uri| {
        let (provider, file) = (provider.clone(), file.clone());
        tokio::spawn(async move { provider.read_range(&file, 0, size).await })
    };
    files.iter().map(read).collect()
}

/// 24 個のファイルを同時に読んでいても、送ってあって答えの来ていない要求の合計は、1 つの読み取りのときと同じ上限(1MiB)に収まる。
/// 全部を一度に捨てて、そのあとに届いた量(= 捨てたときに送ってあった分)で見る。
#[tokio::test]
async fn ac133_4_the_reads_of_one_host_share_one_limit_on_what_is_asked_for() {
    let _g = lock();
    let (_sshd, relay, provider, files) = many_files(24, 8 * MIB).await;
    relay.slow_down(SLOW);
    let reading = read_all(&provider, &files, 8 * MIB);
    relay.wait_for(4 * MIB).await;
    assert!(reading.iter().all(|r| !r.is_finished()), "test setup: every read is still going");

    let before = relay.down();
    reading.iter().for_each(|r| r.abort());
    let moved = relay.settled().await - before;
    assert!(moved <= 2 * MIB, "{moved} bytes had been asked for by {} reads together", files.len());
    assert_eq!(relay.connections(), 1, "on one connection");
}

/// 大きな読み取りがいくつも走っていても、あとから始めた小さな範囲の読み取りは、その後ろに並ばずに終わる。
#[tokio::test]
async fn ac133_4_a_small_range_is_not_held_up_by_many_large_reads() {
    let _g = lock();
    let (sshd, relay, provider, files) = many_files(24, 8 * MIB).await;
    let small = uri(&sshd, &relay, &sshd.put("small.bin", &content_of(1, 0, 3000), 1_700_000_000));
    relay.slow_down(SLOW); // 全部で 48 秒
    let reading = read_all(&provider, &files, 8 * MIB);
    relay.wait_for(4 * MIB).await;

    let started = Instant::now();
    let got = provider.read_range(&small, 0, 3000).await.expect("the small read");
    let took = started.elapsed();
    assert!(got == content_of(1, 0, 3000));
    assert!(reading.iter().any(|r| !r.is_finished()), "test setup: the large reads are still going");
    assert!(took < Duration::from_secs(5), "3000 bytes took {took:?} behind {} large reads", files.len());
    reading.iter().for_each(|r| r.abort());
}

/// 遅い回線(約 1MB/s)で 1MiB の画像を 40 枚まとめて読んでも、後ろの分が時間切れ(1 つの要求に 30 秒)にならず、接続も捨てない。
#[tokio::test]
async fn ac133_4_many_reads_on_a_slow_line_do_not_time_out() {
    let _g = lock();
    let (_sshd, relay, provider, files) = many_files(40, MIB).await;
    relay.slow_down(MIB); // 全部で 40 秒より長い
    let started = Instant::now();
    for (i, read) in read_all(&provider, &files, MIB).into_iter().enumerate() {
        let got = tokio::time::timeout(Duration::from_secs(150), read).await.expect("ends").expect("no panic");
        let got = got.unwrap_or_else(|e| panic!("file {i} failed after {:?}: {e}", started.elapsed()));
        assert!(got == content(0, MIB as usize), "the bytes of file {i}");
    }
    assert!(started.elapsed() > Duration::from_secs(32), "test setup: longer than the time limit of one request ({:?})", started.elapsed());
    assert_eq!(relay.connections(), 1, "the connection is not given up");
}

// ---------------------------------------------------------------------------
// 契約5 — ファイルを開く途中で取り消しても、リモートに開いたまま残らない
// ---------------------------------------------------------------------------

/// `path` を開いているプロセス(sftp-server)があるか。
fn is_open(path: &Path) -> bool {
    let out = Command::new("/usr/sbin/lsof").arg("-t").arg("--").arg(path).output().expect("run lsof");
    !out.stdout.is_empty()
}

/// `path` が開いている(`open`)か閉じている状態になるまで待つ。
async fn until_open(path: &Path, open: bool, limit: Duration) -> bool {
    let started = Instant::now();
    loop {
        if is_open(path) == open {
            return true;
        }
        if started.elapsed() > limit {
            return false;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}

/// サーバーがファイルを開き、その答えがまだ届かないうちに読み取りを取り消す。答えが遅れて届いたあと、ファイルは閉じられる
/// (接続は開いたままなので、閉じる要求を送らないと残り続ける)。
async fn a_read_dropped_while_opening_leaves_nothing_open(options: &[(&str, &str)]) {
    let sshd = Sshd::start_with(options);
    let relay = Relay::start(sshd.port);
    let path = sshd.put("opened.bin", &content(0, 4 * MIB as usize), 1_700_000_000);
    let file = uri(&sshd, &relay, &path);
    let provider = Arc::new(SshProvider::new());
    provider.read_range(&uri(&sshd, &relay, &sshd.root.join("README.md")), 0, 1).await.expect("the first read");
    assert!(until_open(&path, false, SOON).await, "test setup: nobody has the file open");

    relay.state.delay_ms.store(3000, Ordering::SeqCst);
    let before = relay.down();
    let reading = tokio::spawn({
        let (provider, file) = (provider.clone(), file.clone());
        async move { provider.read_range(&file, 0, 4 * MIB).await.map(|b| b.len()) }
    });
    assert!(until_open(&path, true, SOON).await, "test setup: the server opens the file");
    reading.abort();
    assert!(reading.await.is_err_and(|e| e.is_cancelled()));
    let moved = relay.down() - before;
    assert!(moved < 4 * KIB, "test setup: dropped before the answer to the open came ({moved} bytes)");

    let closed = until_open(&path, false, SOON).await;
    assert!(closed, "the file is still open on the remote {SOON:?} after the read was dropped");
    assert_eq!(relay.connections(), 1, "closed by a request, not by giving up the connection");
    relay.state.delay_ms.store(0, Ordering::SeqCst);
    provider.stat(&file).await.expect("the connection is still usable");
}

#[tokio::test]
async fn ac133_4_a_read_dropped_while_the_file_is_being_opened_leaves_it_closed() {
    let _g = lock();
    a_read_dropped_while_opening_leaves_nothing_open(&[]).await;
}

/// 1 本目のチャネルで読むサーバーでも同じ。
#[tokio::test]
async fn ac133_4_the_same_on_a_host_without_a_second_channel() {
    let _g = lock();
    a_read_dropped_while_opening_leaves_nothing_open(&[("VELLIS_E2E_SSHD_MAX_SESSIONS", "1")]).await;
}

// ---------------------------------------------------------------------------
// 2 本目の sftp のチャネルを断るサーバー(MaxSessions 1)
// ---------------------------------------------------------------------------

/// 1 つの接続にセッションを 1 つしか許さないサーバーでも、1 本目のチャネルで求めた範囲だけを読む(契約1)。100MB を超える PDF も、先頭の
/// 確かめでは本体を読まない(契約8・AC-133-6)。画像と PDF は出て、読めない理由も届き、つなぎ直さない。
#[tokio::test]
async fn ac133_4_a_host_without_a_second_channel_still_transfers_only_the_range() {
    let _g = lock();
    let sshd = Sshd::start_with(&[("VELLIS_E2E_SSHD_MAX_SESSIONS", "1")]);
    let relay = Relay::start(sshd.port);
    let size = 5 * MIB + 9;
    let file = uri(&sshd, &relay, &sshd.put("file.bin", &content(0, size as usize), 1_700_000_000));
    let png = sshd.put("photo.png", &content_of(7, 0, 300_000), 1_700_000_000);
    let pdf = sshd.put("paper.pdf", &content_of(8, 0, size as usize), 1_700_000_000);
    let large = sshd.put("large.pdf", &content_of(9, 0, 4096), 1_700_000_000);
    let large_size = 101 * MIB;
    std::fs::File::options().write(true).open(&large).unwrap().set_len(large_size).unwrap();
    let locked = sshd.put("locked.pdf", b"%PDF-1.4", 1_700_000_000);
    std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o000)).unwrap();
    let state = window_state(&sshd, &relay).await;
    let provider = state.fs_registry.ssh().expect("the ssh provider");
    let loads = AssetLoads::new();
    provider.stat(&file).await.expect("stat through the relay");

    let before = relay.settled().await;
    let part = provider.read_range(&file, MIB + 3, 1000).await.expect("read_range");
    assert!(part == content(MIB + 3, 1000), "the bytes of the range ({})", part.len());
    let moved = relay.settled().await - before;
    assert!(moved <= ceiling(1000), "1000 bytes of a {size}-byte file: {moved} bytes were transferred (limit {})", ceiling(1000));
    let past = provider.read_range(&file, size - 4, 100).await.expect("past the end");
    assert!(past == content(size - 4, 4), "past the end ({})", past.len());
    let before = relay.settled().await;
    let parts = provider.read_ranges(&file, &[(size - 4, 100), (5, 10), (50, 0)]).await.expect("read_ranges");
    assert_eq!(parts, vec![content(size - 4, 4), content(5, 10), Vec::new()]);
    let moved = relay.settled().await - before;
    assert!(moved <= ceiling(114), "three small ranges: {moved} bytes were transferred (limit {})", ceiling(114));

    let before = relay.settled().await;
    let (head, _) = load(&state, &loads, load_request(&sshd, &relay, &large, "large", Some("bytes=0-1023"))).await;
    assert_eq!(head.status().as_u16(), 206);
    assert_eq!(head.headers()["content-range"], format!("bytes 0-1023/{large_size}").as_str());
    assert!(*head.body() == content_of(9, 0, 1024));
    let moved = relay.settled().await - before;
    assert!(moved <= ceiling(1024), "a PDF over 100 MB is read before Open: {moved} bytes (limit {})", ceiling(1024));

    let image = format!("vellis-asset://ssh/{}:{}{}", sshd.alias, relay.port, encode(png.to_str().unwrap()));
    let image = http::Request::builder().uri(image).body(Vec::new()).unwrap();
    let shown = handle_asset_for_window(&state, WIN, image).await;
    assert_eq!(shown.status().as_u16(), 200);
    assert_eq!(shown.headers()["content-type"], "image/png");
    assert!(*shown.body() == content_of(7, 0, 300_000), "the image ({} bytes)", shown.body().len());

    let (whole, notices) = load(&state, &loads, load_request(&sshd, &relay, &pdf, "pdf", None)).await;
    assert_eq!(whole.status().as_u16(), 200);
    assert!(*whole.body() == content_of(8, 0, size as usize), "the PDF ({} bytes)", whole.body().len());
    let last = notices.last().expect("the amount is reported");
    assert_eq!((last.read, last.total, last.error.as_deref()), (size, Some(size), None));

    let (refused, notices) = load(&state, &loads, load_request(&sshd, &relay, &locked, "locked", None)).await;
    assert!(!refused.status().is_success());
    let reason = notices.last().and_then(|n| n.error.clone()).expect("the reason is reported");
    assert!(reason.contains("Permission denied"), "{reason}");
    assert_eq!(relay.connections(), 1, "the refused channel does not reopen the connection");
    // このテストの前提: 2 本目は本当に断られた(許すサーバーなら、ここは 2 になる)。
    assert_eq!(sshd.sftp_sessions(), 1, "the host refuses a second sftp channel");
}

// ---------------------------------------------------------------------------
// 契約5・7・9 — 配信(handle_asset_load)
// ---------------------------------------------------------------------------

/// `Range` の無い要求(WebKit の PDF のビューア)で、読んだ量を知らせる。応答は今と同じ。もう一度開いても転送しない。
#[tokio::test]
async fn ac133_5_a_whole_read_reports_how_much_has_arrived() {
    let _g = lock();
    let sshd = Sshd::start();
    let relay = Relay::start(sshd.port);
    let size = 12 * MIB + 345;
    let path = sshd.put("報告 書.pdf", &content(0, size as usize), 1_700_000_000);
    let state = window_state(&sshd, &relay).await;
    let loads = AssetLoads::new();

    let (resp, notices) = load(&state, &loads, load_request(&sshd, &relay, &path, "one", None)).await;
    assert_eq!(resp.status().as_u16(), 200);
    assert_eq!(resp.headers()["content-type"], "application/pdf");
    assert!(*resp.body() == content(0, size as usize), "the whole file ({} bytes)", resp.body().len());
    assert!(notices.iter().all(|n| n.load == "one" && n.total == Some(size) && n.error.is_none()), "{notices:?}");
    let reads: Vec<u64> = notices.iter().map(|n| n.read).collect();
    assert!(reads.windows(2).all(|w| w[0] <= w[1]), "the amount only grows: {reads:?}");
    assert!(reads.iter().filter(|r| **r > 0 && **r < size).count() >= 3, "reported while reading: {reads:?}");
    assert_eq!(reads.last(), Some(&size), "the last one is the whole file");
    assert_eq!(loads.running(), 0, "nothing is left running");

    let plain = handle_asset_for_window(&state, WIN, load_request(&sshd, &relay, &path, "one", None)).await;
    assert_eq!(plain.headers(), resp.headers(), "the same headers as a request without a load");

    let before = relay.settled().await;
    let (again, notices) = load(&state, &loads, load_request(&sshd, &relay, &path, "two", None)).await;
    assert!(again.body() == resp.body());
    assert_eq!(notices.last().map(|n| (n.load.as_str(), n.read)), Some(("two", size)));
    let moved = relay.settled().await - before;
    assert!(moved < 64 * KIB, "opening it again transferred {moved} bytes");
}

/// 先頭の確かめ(`Range: bytes=0-1023`)は 206 で全体の大きさが分かり、本体を読まない(契約8 の大きさ)。量の知らせも出さない。
#[tokio::test]
async fn ac133_6_the_first_kilobyte_tells_the_size_without_reading_the_rest() {
    let _g = lock();
    let sshd = Sshd::start();
    let relay = Relay::start(sshd.port);
    let size = 24 * MIB;
    let path = sshd.put("large.pdf", &content(0, size as usize), 1_700_000_000);
    let state = window_state(&sshd, &relay).await;
    let loads = AssetLoads::new();

    let (resp, notices) = load(&state, &loads, load_request(&sshd, &relay, &path, "head", Some("bytes=0-1023"))).await;
    assert_eq!(resp.status().as_u16(), 206);
    assert_eq!(resp.headers()["content-range"], format!("bytes 0-1023/{size}").as_str());
    assert!(*resp.body() == content(0, 1024));
    assert!(notices.is_empty(), "a part is not reported: {notices:?}");
    let moved = relay.settled().await;
    // つなぐとき(鍵の交換と認証)の分も入れて。
    assert!(moved <= ceiling(1024) + 64 * KIB, "{moved} bytes were transferred for the first kilobyte");
}

/// やめる: `stop`(タブを閉じた・別のファイルに替えた)と `stop_window`(窓を閉じた)で、応答を待たずに終わり、転送が止まる。
/// ほかの窓・ほかの id では止まらない。
#[tokio::test]
async fn ac133_4_stopping_a_load_stops_the_transfer() {
    let _g = lock();
    let sshd = Sshd::start();
    let relay = Relay::start(sshd.port);
    let state = window_state(&sshd, &relay).await;
    let loads = Arc::new(AssetLoads::new());

    for how in ["stop", "stop_window"] {
        let path = sshd.put(&format!("{how}.pdf"), &content(0, 64 * MIB as usize), 1_700_000_000);
        relay.slow_down(SLOW);
        let (task, notices) = start_load(&state, &loads, load_request(&sshd, &relay, &path, how, None));
        relay.wait_for(3 * MIB).await;
        assert_eq!(loads.running(), 1, "{how}: one load is running");
        assert!(!loads.stop("other-window", how), "{how}: another window cannot stop it");
        assert!(!loads.stop(WIN, "another-load"));
        loads.stop_window("other-window");
        relay.wait_for(MIB).await;
        assert!(!task.is_finished(), "{how}: still reading");

        let before = relay.down();
        if how == "stop" {
            assert!(loads.stop(WIN, how), "the load is stopped");
        } else {
            loads.stop_window(WIN);
        }
        let resp = tokio::time::timeout(Duration::from_secs(3), task).await.expect("ends at once").expect("no panic");
        assert!(!resp.status().is_success(), "{how}: a stopped load is not a file ({})", resp.status());
        assert_eq!(loads.running(), 0);
        let told = notices.lock().unwrap().len();
        let moved = relay.settled().await - before;
        assert!(moved <= 2 * MIB, "{how}: {moved} bytes came after the load was stopped");
        assert_eq!(notices.lock().unwrap().len(), told, "{how}: nothing is reported after it ended");
        relay.slow_down(0);
    }
    assert_eq!(relay.connections(), 1, "the connection stays");
}

/// つなぐ途中(相手が黙っている)でもやめられる。
#[tokio::test]
async fn ac133_4_a_load_can_be_stopped_while_the_connection_is_being_opened() {
    let _g = lock();
    let sshd = Sshd::start();
    let relay = Relay::start(sshd.port);
    let path = sshd.put("doc.pdf", b"%PDF-1.4", 1_700_000_000);
    let state = window_state(&sshd, &relay).await;
    let loads = Arc::new(AssetLoads::new());
    relay.state.hold.store(true, Ordering::SeqCst);

    let (task, _notices) = start_load(&state, &loads, load_request(&sshd, &relay, &path, "opening", None));
    let started = Instant::now();
    while relay.connections() == 0 {
        assert!(started.elapsed() < SOON, "no connection was tried");
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert!(loads.stop(WIN, "opening"), "the load is registered before the connection is open");
    let resp = tokio::time::timeout(Duration::from_secs(3), task).await.expect("ends at once").expect("no panic");
    assert!(!resp.status().is_success());
    assert_eq!(loads.running(), 0);
}

/// 契約9: 読めない理由が 1 行で届く(知らせと応答の本文が同じ文)。権限なし・見つからないは別の文。途中で切れて戻らないときも届く。
#[tokio::test]
async fn ac133_5_a_failed_load_says_why() {
    let _g = lock();
    let sshd = Sshd::start();
    let relay = Relay::start(sshd.port);
    let locked = sshd.put("locked.pdf", b"%PDF-1.4", 1_700_000_000);
    std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o000)).unwrap();
    let missing = sshd.root.join("missing.pdf");
    let big = sshd.put("big.pdf", &content(0, 48 * MIB as usize), 1_700_000_000);
    let state = window_state(&sshd, &relay).await;
    let loads = AssetLoads::new();

    let mut reasons = Vec::new();
    for (what, path) in [("locked", &locked), ("missing", &missing), ("cut", &big)] {
        if what == "cut" {
            relay.state.refuse.store(true, Ordering::SeqCst);
            relay.state.cut_once.store(8 * MIB as i64, Ordering::SeqCst);
        }
        let asked = load(&state, &loads, load_request(&sshd, &relay, path, what, None));
        let (resp, notices) = tokio::time::timeout(SOON, asked).await.expect("returns soon");
        assert!(resp.status().is_client_error() || resp.status().is_server_error(), "{what}: {}", resp.status());
        let last = notices.last().unwrap_or_else(|| panic!("{what}: the failure is reported"));
        assert_eq!(last.load, what);
        let reason = last.error.clone().unwrap_or_else(|| panic!("{what}: the last notice carries the reason: {notices:?}"));
        assert!(!reason.trim().is_empty() && !reason.contains('\n'), "{what}: one line — {reason:?}");
        assert_eq!(String::from_utf8_lossy(resp.body()), reason, "{what}: the response says the same");
        assert_eq!(resp.headers()["access-control-allow-origin"], "*", "{what}: the page can read the reason");
        assert_eq!(notices.iter().filter(|n| n.error.is_some()).count(), 1, "{what}: reported once");
        if what == "cut" {
            assert!(last.read > 0, "some of it had arrived");
        }
        reasons.push(reason);
    }
    assert_ne!(reasons[0], reasons[1], "no permission and not found read differently");
    assert_ne!(reasons[2], reasons[1], "a lost connection is not “not found”");
    assert_eq!(loads.running(), 0);

    // 先頭の確かめ(Range)でも、理由は本文で分かる。
    relay.state.refuse.store(false, Ordering::SeqCst);
    let (head, _) = load(&state, &loads, load_request(&sshd, &relay, &locked, "head", Some("bytes=0-1023"))).await;
    assert!(!head.status().is_success());
    assert_eq!(String::from_utf8_lossy(head.body()), reasons[0]);
}

/// 契約9: 「Permission denied」と言うのは、ログインを断られたときだけ。つなぐ途中で切れた・ホスト鍵が違うのは、権限の話ではない。
#[tokio::test]
async fn ac133_5_only_a_refused_login_reads_as_permission_denied() {
    let _g = lock();
    let sshd = Sshd::start();
    let path = sshd.put("paper.pdf", b"%PDF-1.4", 1_700_000_000);
    let known_hosts = sshd.dir.join("home/.ssh/known_hosts");
    let mut wrong = Vec::new();
    for what in ["cut", "host key", "login"] {
        let relay = Relay::start(sshd.port);
        match what {
            // 相手の最初の一言のところで切れる。
            "cut" => relay.state.cut_each.store(1, Ordering::SeqCst),
            // このポートのホスト鍵として、別の鍵(利用者の公開鍵)を覚えている。
            "host key" => {
                let key = std::fs::read_to_string(sshd.dir.join("home/.ssh/id_ed25519.pub")).unwrap();
                let known = std::fs::read_to_string(&known_hosts).unwrap();
                std::fs::write(&known_hosts, format!("{known}[127.0.0.1]:{} {key}", relay.port)).unwrap();
            }
            _ => std::fs::write(sshd.dir.join("sshd/authorized_keys"), "").unwrap(),
        }
        let state = window_state(&sshd, &relay).await;
        let asked = load_request(&sshd, &relay, &path, what.split(' ').next().unwrap(), None);
        let (resp, _) = tokio::time::timeout(SOON, load(&state, &AssetLoads::new(), asked)).await.expect("returns soon");
        assert!(!resp.status().is_success(), "test setup: {what} fails");
        let reason = String::from_utf8_lossy(resp.body()).into_owned();
        assert!(!reason.trim().is_empty() && !reason.contains('\n'), "{what}: one line — {reason:?}");
        if reason.to_lowercase().contains("permission denied") != (what == "login") {
            wrong.push(format!("{what}: {reason:?}"));
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

// ---------------------------------------------------------------------------
// 契約10 — 書かない・動かさない・ログに残さない
// ---------------------------------------------------------------------------

/// 読んでも、リモートに何も書かず、コマンドを動かさない。ログ(trace まで)に、ファイルの名前・パス・中身が出ない(成功・失敗とも)。
#[tokio::test]
async fn ac133_10_reading_leaves_no_trace() {
    let _g = lock();
    let sshd = Sshd::start();
    let relay = Relay::start(sshd.port);
    let mut bytes = content(0, 3 * MIB as usize);
    bytes[..24].copy_from_slice(b"%PDF-MARKER-content-133\n");
    let path = sshd.put("marker-name-133.pdf", &bytes, 1_700_000_000);
    let locked = sshd.put("marker-locked-133.pdf", b"MARKER-content-133", 1_700_000_000);
    std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o000)).unwrap();
    let state = window_state(&sshd, &relay).await;
    let loads = AssetLoads::new();
    let before = listing(&sshd.root);
    let commands = sshd.commands_run();
    assert!(commands > 0, "test setup: the log shows the self-test's command");

    let logs = Captured::default();
    let subscriber = tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::new("warn,vellis_lib=trace"))
        .with_writer(logs.clone())
        .with_ansi(false)
        .finish();
    let guard = tracing::subscriber::set_default(subscriber);
    let (ok, _) = load(&state, &loads, load_request(&sshd, &relay, &path, "a", None)).await;
    let (refused, _) = load(&state, &loads, load_request(&sshd, &relay, &locked, "b", None)).await;
    let missing = sshd.root.join("marker-missing-133.pdf");
    let (not_found, _) = load(&state, &loads, load_request(&sshd, &relay, &missing, "c", None)).await;
    let ssh = state.fs_registry.ssh().expect("the ssh provider");
    ssh.read_ranges(&uri(&sshd, &relay, &path), &[(0, 10), (MIB, 10)]).await.expect("read_ranges");
    drop(guard);

    assert_eq!(ok.status().as_u16(), 200);
    assert!(!refused.status().is_success() && !not_found.status().is_success());
    let text = String::from_utf8_lossy(&logs.0.lock().unwrap()).to_string();
    for needle in ["marker-", "MARKER", sshd.root.to_str().unwrap()] {
        assert!(!text.contains(needle), "the log has {needle:?}:\n{text}");
    }
    assert_eq!(listing(&sshd.root), before, "nothing is written on the remote");
    assert_eq!(sshd.commands_run(), commands, "no command runs on the remote");
}
