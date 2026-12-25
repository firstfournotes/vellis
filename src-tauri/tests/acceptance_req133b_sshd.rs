//! 要件133 ステージ2(周回A)の受け入れテスト — 動画・音声の範囲の読み取りを、手元に立てたテスト用の sshd と中継で確かめる。
//!
//! 持ち場:
//! - AC-133-9(契約11・13): 末尾に `moov` のある動画のメタデータを、全体を転送せずに読む・シークはその先だけ・`moov` は配信とコマ番号で 1 回だけ
//! - AC-133-11 の Rust の側(契約12): 1 秒以上待っている要求があると `waiting`、届くと `ready`、読めないと `failed` と理由
//! - 契約5: やめると、答えの途中も、答えたあとの先読みも止まる
//! - 契約3・10: 控え(更新の扱い・`read_ranges` の範囲も控える・合計 128MB)・開いていないホストを断る・ログに残さない
//! 接続の要らない部分= acceptance_req133b.rs。画面の側= src/components/{VideoViewer,AudioViewer}.req133.wiring.test.ts。
//!
//! ## 確定契約(implementer はこれに従う)
//!
//! ```ignore
//! // src-tauri/src/commands/asset_load.rs(足す。ステージ1 の handle_asset_load・AssetLoadProgress の形は変えない)
//! pub const ASSET_LOAD_STATE_EVENT: &str = "asset_load_state";         // Rust → 呼んだ窓(emit_to)
//! #[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)] #[serde(rename_all = "lowercase")]
//! pub enum AssetLoadPhase { Waiting, Ready, Failed }
//! #[derive(Clone, Debug, PartialEq, serde::Serialize)]
//! pub struct AssetLoadState { pub load: String, pub state: AssetLoadPhase, pub reason: Option<String> }   // reason は Failed だけ
//! /// 答えた範囲の先に読んでおく量(固定)。2MiB 以上 8MiB 以下。値の根拠は implementer がコメントに書く。
//! pub const MEDIA_READ_AHEAD: u64;
//! /// `load` と `Range` の付いた、ssh の動画・音声への要求か(answer_asset_load の振り分け)。
//! pub fn is_media_load(req: &http::Request<Vec<u8>>) -> bool;
//! /// is_media_load の要求に答える。守りと応答は handle_asset_load と同じ(失敗の本文は理由の 1 行・やめたら 499)。違い:
//! /// - 求められた範囲を必ず全部返す(短い・空の 206 は返さない。`bytes=a-` の 1MiB の区切りは今のまま)
//! /// - 答えが 1 秒出ないと Waiting を 1 回、そのあと届いたら Ready を 1 回。失敗したら Failed と理由。速ければ何も知らせない
//! /// - 答えたあと、範囲の先の MEDIA_READ_AHEAD を控えに読む(知らせない)
//! /// - 大きさと更新時刻は、同じ load の間は 1 回だけ聞く(新しい load で聞き直す)
//! /// - AssetLoads::stop / stop_window は、答えの途中の要求と、先読みの両方を止める(先読みの間も stop は true)
//! pub async fn handle_media_load(
//!     state: &AppState, loads: &AssetLoads, label: &str, req: http::Request<Vec<u8>>,
//!     notify: &(dyn Fn(AssetLoadState) + Send + Sync),
//! ) -> http::Response<Vec<u8>>;
//!
//! // src-tauri/src/fs/ssh_read.rs
//! // - 同じ塊を同時に求めた読み取りは、1 回の転送を分け合う(配信・コマ番号・先読み・WebKit があきらめて求め直した要求)
//! // - read_ranges が読んだ範囲も read_cache に控える(held_bytes に数える・合計は READ_CACHE_MAX_BYTES まで)
//! // - SshProvider::read_range が転送する量の上限(AC-133-1)は変えない。先読みは asset_load の側でする
//! ```
//!
//! ## 測り方
//! acceptance_req133_sshd.rs と同じ道具(中継を通ったバイト数・偽の HOME・使い捨ての鍵。外のネットワークに出ない)。道具はそこから写した
//! (統合テストのファイルどうしは部品を共有しない、このリポジトリの書き方)。「往復しない」は、中継の答えを 3 秒遅らせ、1 秒以内に答えることで見る。
//!
//! ## 赤の源
//! `handle_media_load`・`AssetLoadState`・`MEDIA_READ_AHEAD` が無いので、コンパイルで赤。
//!
//! ## 判断の記録(test-writer 2026-12-24)
//! - 待ちの知らせは新しい event にした。`asset_load_progress` の payload の形はステージ1 のテストが固定していて、`Range` の要求では何も知らせない
//!   ことも固定している(`ac133_6_the_first_kilobyte…`)
//! - 先読みの量は固定にした(「5 秒ぶん」は、読む前にはビットレートが分からない)。値は implementer が 2〜8MiB で決める
//! - 違う範囲の要求が 2 つ待っているとき、`ready` をいつ出すかは固定しない(片方が、もう要らないシーク前の要求のことがある)
//! - WebKit の取り消しはこのプロセスに伝わらない(周回0)。求め直しで 2 回転送しないことを、同じ範囲の同時の 2 要求で見る

#![cfg(feature = "provider-ssh")]

use std::collections::BTreeMap;
use std::ffi::OsString;
use std::io::{Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};
use tauri::{App, Manager, WebviewUrl, WebviewWindowBuilder, Window};
use tracing_subscriber::fmt::MakeWriter;
use tracing_subscriber::EnvFilter;

use vellis_lib::commands::asset_load::{handle_media_load, AssetLoadPhase, AssetLoadState, AssetLoads, MEDIA_READ_AHEAD};
use vellis_lib::commands::video::get_video_frame_index;
use vellis_lib::commands::AppState;
use vellis_lib::fs::registry::FileProviderRegistry;
use vellis_lib::fs::ssh::SshProvider;
use vellis_lib::fs::uri::Uri;
use vellis_lib::video_frames::parse_frame_index;
use vellis_lib::watch::hub::DocumentCoordinator;
use vellis_lib::window::manager::{WindowArgs, WindowManager};

const MIB: u64 = 1024 * 1024;
const KIB: u64 = 1024;

/// 塊の端の分として、求めた範囲のほかに転送してよい量(AC-133-1)。
const BLOCK_SLACK: u64 = MIB;

/// 転送が止まるまで・切れたことが分かるまでの上限。
const SOON: Duration = Duration::from_secs(20);

/// 往復 1 回にかかる時間を、これだけに延ばす(往復したかを見分ける)。
const FAR: u64 = 3000;

const WIN: &str = "main";

/// `wanted` バイトを読むときの、転送した量の上限(塊の端 + ssh と sftp の包みの分)。
fn ceiling(wanted: u64) -> u64 {
    let bytes = wanted + BLOCK_SLACK;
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

/// 知らせと、それが届いた時刻(要求を始めてから)。
type Notices = Arc<Mutex<Vec<(AssetLoadState, Duration)>>>;

fn phases(notices: &Notices) -> Vec<AssetLoadPhase> {
    notices.lock().unwrap().iter().map(|(n, _)| n.state).collect()
}

/// `handle_media_load` を別のタスクで始める。
fn start_media(
    state: &Arc<AppState>,
    loads: &Arc<AssetLoads>,
    req: http::Request<Vec<u8>>,
    notices: &Notices,
) -> tokio::task::JoinHandle<http::Response<Vec<u8>>> {
    let (state, loads, seen) = (state.clone(), loads.clone(), notices.clone());
    let started = Instant::now();
    tokio::spawn(async move {
        let notify = move |n: AssetLoadState| seen.lock().unwrap().push((n, started.elapsed()));
        handle_media_load(&state, &loads, WIN, req, &notify).await
    })
}

/// `handle_media_load` を最後まで待つ。
async fn media(state: &Arc<AppState>, loads: &Arc<AssetLoads>, req: http::Request<Vec<u8>>) -> (http::Response<Vec<u8>>, Notices) {
    let notices: Notices = Arc::default();
    let resp = start_media(state, loads, req, &notices).await.expect("no panic");
    (resp, notices)
}

/// 応答が、`file` の `[start, end]` をちょうど全部持つ 206 であること。
fn assert_full(resp: &http::Response<Vec<u8>>, file: &[u8], start: u64, end: u64) {
    assert_eq!(resp.status().as_u16(), 206, "{}", String::from_utf8_lossy(&resp.body()[..resp.body().len().min(200)]));
    let range = resp.headers().get("Content-Range").expect("Content-Range").to_str().unwrap();
    assert_eq!(range, format!("bytes {start}-{end}/{}", file.len()));
    assert!(resp.body()[..] == file[start as usize..=end as usize], "the bytes {start}-{end} ({} of them)", resp.body().len());
}

/// 接続を開いておく(つなぐ時間を、待ちや転送量に数えない)。
async fn warm_up(state: &AppState, file: &Uri) {
    state.fs_registry.resolve(file).unwrap().stat(file).await.expect("stat through the relay");
}

// ---------------------------------------------------------------------------
// 合成の動画(acceptance_req37.rs と同じ箱)。`moov` は末尾
// ---------------------------------------------------------------------------

fn mp4_box(kind: &[u8; 4], payload: &[u8]) -> Vec<u8> {
    let mut b = Vec::with_capacity(payload.len() + 8);
    b.extend_from_slice(&(payload.len() as u32 + 8).to_be_bytes());
    b.extend_from_slice(kind);
    b.extend_from_slice(payload);
    b
}

fn container(kind: &[u8; 4], children: &[Vec<u8>]) -> Vec<u8> {
    mp4_box(kind, &children.concat())
}

/// 30fps・`frames` コマの映像トラック 1 本と、大きさを合わせる `free` の入った `moov`。
fn moov(frames: u32, padding: u64) -> Vec<u8> {
    let be = |values: &[u32]| values.iter().flat_map(|v| v.to_be_bytes()).collect::<Vec<u8>>();
    let mut handler = be(&[0, 0]);
    handler.extend_from_slice(b"vide");
    handler.extend_from_slice(&[0; 12]);
    handler.extend_from_slice(b"Handler\0");
    let stbl = container(b"stbl", &[mp4_box(b"stsd", &be(&[0, 0])), mp4_box(b"stts", &be(&[0, 1, frames, 1001]))]);
    let mdhd = mp4_box(b"mdhd", &be(&[0, 0, 0, 30_000, frames * 1001, 0x55c4_0000]));
    let mdia = container(b"mdia", &[mdhd, mp4_box(b"hdlr", &handler), container(b"minf", &[stbl])]);
    let trak = container(b"trak", &[mp4_box(b"tkhd", &[0; 84]), mdia]);
    container(b"moov", &[mp4_box(b"mvhd", &[0; 100]), trak, mp4_box(b"free", &content_of(7, 0, padding as usize))])
}

struct Movie {
    bytes: Vec<u8>,
    moov_at: u64,
}

/// `ftyp`・`mdat`(`media` バイト)・`moov`(だいたい `moov_len` バイト)。
fn movie(media: u64, moov_len: u64) -> Movie {
    let mut bytes = mp4_box(b"ftyp", b"isom\x00\x00\x02\x00isomiso2mp41");
    bytes.extend_from_slice(&mp4_box(b"mdat", &content(0, media as usize)));
    let moov_at = bytes.len() as u64;
    bytes.extend_from_slice(&moov(300, moov_len));
    Movie { bytes, moov_at }
}

/// 窓 `main` を持つ mock のアプリ(command に渡す `Window`)。
fn app_of(state: &AppState) -> (App<MockRuntime>, Window<MockRuntime>) {
    let app = mock_builder().build(mock_context(noop_assets())).expect("mock app");
    app.manage(state.clone());
    let webview = WebviewWindowBuilder::new(&app, WIN, WebviewUrl::default()).build().expect("mock window");
    let window = webview.as_ref().window();
    (app, window)
}

// ---------------------------------------------------------------------------
// AC-133-9 — 全体を転送しない・シークはその先だけ・moov は 1 回
// ---------------------------------------------------------------------------

/// 末尾に `moov` のある動画で、WebKit がメタデータのために求める範囲(頭の 2 バイト・頭・末尾)に、全体を転送せずに答える。速ければ何も知らせない。
#[tokio::test]
async fn ac133_9_the_metadata_of_a_movie_with_its_moov_at_the_end_is_read_without_the_movie() {
    let _g = lock();
    let sshd = Sshd::start();
    let relay = Relay::start(sshd.port);
    let m = movie(64 * MIB, 400 * KIB);
    let end = m.bytes.len() as u64 - 1;
    let path = sshd.put("clip.mp4", &m.bytes, 1_700_000_000);
    let state = window_state(&sshd, &relay).await;
    let loads = Arc::new(AssetLoads::new());
    warm_up(&state, &uri(&sshd, &relay, &path)).await;

    let before = relay.settled().await;
    for (start, last) in [(0, 1), (0, 64 * KIB - 1), (m.moov_at, end)] {
        let (resp, notices) = media(&state, &loads, load_request(&sshd, &relay, &path, "m1", Some(&format!("bytes={start}-{last}")))).await;
        assert_full(&resp, &m.bytes, start, last);
        assert!(phases(&notices).is_empty(), "a fast answer tells nothing");
    }
    let moved = relay.settled().await - before;
    let limit = ceiling(end + 1 - m.moov_at + 64 * KIB + MEDIA_READ_AHEAD);
    assert!(moved <= limit, "{moved} of {} bytes were transferred for the metadata (limit {limit})", m.bytes.len());
    assert_eq!(relay.connections(), 1, "on the connection that is already open");
}

/// シークすると、行き先の範囲とその先の先読みだけを読む(間は読まない)。動画も音声も同じ。
#[tokio::test]
async fn ac133_9_a_seek_reads_only_from_where_it_goes() {
    let _g = lock();
    let sshd = Sshd::start();
    let relay = Relay::start(sshd.port);
    let state = window_state(&sshd, &relay).await;
    let loads = Arc::new(AssetLoads::new());
    for (name, bytes) in [
        ("clip.mp4", movie(64 * MIB, 200 * KIB).bytes),
        ("clip.webm", content(0, 64 * MIB as usize)),
        ("take.wav", content(0, 64 * MIB as usize)),
        ("take.mp3", content(0, 64 * MIB as usize)),
    ] {
        let path = sshd.put(name, &bytes, 1_700_000_000);
        let (first, _) = media(&state, &loads, load_request(&sshd, &relay, &path, name, Some("bytes=0-65535"))).await;
        assert_full(&first, &bytes, 0, 65535);

        let before = relay.settled().await;
        let (start, end) = (40 * MIB + 123, 40 * MIB + 123 + 512 * KIB - 1);
        let (resp, _) = media(&state, &loads, load_request(&sshd, &relay, &path, name, Some(&format!("bytes={start}-{end}")))).await;
        assert_full(&resp, &bytes, start, end);
        let moved = relay.settled().await - before;
        let limit = ceiling(512 * KIB + MEDIA_READ_AHEAD);
        assert!(moved <= limit, "{name}: {moved} bytes were transferred for the seek (limit {limit})");
        std::fs::remove_file(&path).unwrap();
    }
}

/// 先読みは決まった量まで。答えた範囲の続きは、もう控えにある(往復しない)。大きさと更新時刻も、同じ load の間は聞き直さない。
#[tokio::test]
async fn ac133_9_what_follows_a_range_is_already_here() {
    let _g = lock();
    let sshd = Sshd::start();
    let relay = Relay::start(sshd.port);
    let bytes = content(0, 32 * MIB as usize);
    let path = sshd.put("take.wav", &bytes, 1_700_000_000);
    let state = window_state(&sshd, &relay).await;
    let loads = Arc::new(AssetLoads::new());
    assert!((2 * MIB..=8 * MIB).contains(&MEDIA_READ_AHEAD), "a few MiB: {MEDIA_READ_AHEAD}");

    let range = |start: u64, len: u64| format!("bytes={start}-{}", start + len - 1);
    let (resp, _) = media(&state, &loads, load_request(&sshd, &relay, &path, "a1", Some(&range(8 * MIB, 256 * KIB)))).await;
    assert_full(&resp, &bytes, 8 * MIB, 8 * MIB + 256 * KIB - 1);
    relay.settled().await;

    relay.state.delay_ms.store(FAR, Ordering::SeqCst);
    // 1 回目と同じところ・そのすぐ先・先読みの終わりの手前。
    for start in [8 * MIB, 8 * MIB + 256 * KIB, 8 * MIB + MEDIA_READ_AHEAD - 256 * KIB] {
        let started = Instant::now();
        let (resp, notices) = media(&state, &loads, load_request(&sshd, &relay, &path, "a1", Some(&range(start, 256 * KIB)))).await;
        let took = started.elapsed();
        assert_full(&resp, &bytes, start, start + 256 * KIB - 1);
        assert!(took < Duration::from_secs(1), "the range at {start} asked the remote again ({took:?})");
        assert!(phases(&notices).is_empty());
    }
    loads.stop(WIN, "a1");
    relay.state.delay_ms.store(0, Ordering::SeqCst);
}

/// `moov` は、配信(書き換えの判断と `<video>` の要求)とコマ番号で 1 回だけ転送する。順に求めても、同時に求めても。コマ番号は手元と同じ。
#[tokio::test]
async fn ac133_9_the_moov_is_transferred_once() {
    let _g = lock();
    let sshd = Sshd::start();
    let relay = Relay::start(sshd.port);
    let moov_len = 12 * MIB;
    let m = movie(24 * MIB, moov_len);
    let end = m.bytes.len() as u64 - 1;
    let state = window_state(&sshd, &relay).await;
    let (app, window) = app_of(&state);
    let expected = parse_frame_index(&m.bytes).expect("the movie has frames");
    let limit = ceiling(moov_len + 256 * KIB + MEDIA_READ_AHEAD);
    assert!(limit < 2 * moov_len, "test setup: two transfers of the moov are over the limit");

    for together in [false, true] {
        let name = format!("clip-{together}.mp4");
        let path = sshd.put(&name, &m.bytes, 1_700_000_000);
        let file = uri(&sshd, &relay, &path);
        let loads = Arc::new(AssetLoads::new());
        warm_up(&state, &file).await;
        let before = relay.settled().await;
        // 重なりを作るために、転送に 1 秒ほどかけさせる。
        relay.slow_down(12 * MIB);

        let head = media(&state, &loads, load_request(&sshd, &relay, &path, &name, Some("bytes=0-1")));
        let tail = media(&state, &loads, load_request(&sshd, &relay, &path, &name, Some(&format!("bytes={}-{end}", m.moov_at))));
        let frames = get_video_frame_index(file.raw.clone(), window.clone(), app.state::<AppState>());
        let (head, tail, frames) = if together {
            tokio::join!(head, tail, frames)
        } else {
            (head.await, tail.await, frames.await)
        };
        assert_full(&head.0, &m.bytes, 0, 1);
        assert_full(&tail.0, &m.bytes, m.moov_at, end);
        assert_eq!(frames.expect("frame index"), Some(expected.clone()), "the same frames as the local file (契約13)");
        let moved = relay.settled().await - before;
        assert!(moved <= limit, "together={together}: {moved} bytes were transferred for a moov of {moov_len} (limit {limit})");
        relay.slow_down(0);
    }
}

/// 同じ範囲を同時に 2 回求めても(WebKit が 10 秒であきらめて求め直したとき)、転送は 1 回。待ちの知らせも 1 組。
#[tokio::test]
async fn ac133_9_the_same_range_asked_for_twice_is_transferred_once() {
    let _g = lock();
    let sshd = Sshd::start();
    let relay = Relay::start(sshd.port);
    let bytes = content(0, 48 * MIB as usize);
    let path = sshd.put("take.wav", &bytes, 1_700_000_000);
    let state = window_state(&sshd, &relay).await;
    let loads = Arc::new(AssetLoads::new());
    warm_up(&state, &uri(&sshd, &relay, &path)).await;
    let len = 12 * MIB;
    let limit = ceiling(len + MEDIA_READ_AHEAD);
    assert!(limit < 2 * len, "test setup");

    let before = relay.settled().await;
    relay.slow_down(5 * MIB);
    let (start, end) = (16 * MIB, 16 * MIB + len - 1);
    let range = format!("bytes={start}-{end}");
    let notices: Notices = Arc::default();
    let first = start_media(&state, &loads, load_request(&sshd, &relay, &path, "a1", Some(&range)), &notices);
    relay.wait_for(2 * MIB).await;
    let second = start_media(&state, &loads, load_request(&sshd, &relay, &path, "a1", Some(&range)), &notices);
    assert_full(&first.await.unwrap(), &bytes, start, end);
    assert_full(&second.await.unwrap(), &bytes, start, end);
    relay.slow_down(0);
    let moved = relay.settled().await - before;
    assert!(moved <= limit, "{moved} bytes were transferred for {len} (limit {limit})");
    assert_eq!(phases(&notices), [AssetLoadPhase::Waiting, AssetLoadPhase::Ready], "one wait of one load");
}

/// 新しい load(変更で出し直した・開き直した)は、変わったファイルを読み直す。
#[tokio::test]
async fn ac133_9_a_new_load_reads_a_changed_file_again() {
    let _g = lock();
    let sshd = Sshd::start();
    let relay = Relay::start(sshd.port);
    let state = window_state(&sshd, &relay).await;
    let loads = Arc::new(AssetLoads::new());
    let old = content_of(1, 0, 4 * MIB as usize);
    let new = content_of(2, 0, 4 * MIB as usize);
    let path = sshd.put("take.wav", &old, 1_700_000_000);
    let (resp, _) = media(&state, &loads, load_request(&sshd, &relay, &path, "a1", Some("bytes=0-65535"))).await;
    assert_full(&resp, &old, 0, 65535);
    loads.stop(WIN, "a1");
    // 大きさは同じ・更新時刻だけが違う。
    sshd.put("take.wav", &new, 1_700_000_100);
    let (resp, _) = media(&state, &loads, load_request(&sshd, &relay, &path, "a2", Some("bytes=0-65535"))).await;
    assert_full(&resp, &new, 0, 65535);
}

// ---------------------------------------------------------------------------
// AC-133-11 — 待ち・失敗の知らせ(契約12)
// ---------------------------------------------------------------------------

/// 答えが 1 秒出ないと `waiting`、届くと `ready`。答えは、遅くても求めた範囲の全部。
#[tokio::test]
async fn ac133_11_a_slow_answer_says_waiting_then_ready_and_is_whole() {
    let _g = lock();
    let sshd = Sshd::start();
    let relay = Relay::start(sshd.port);
    let bytes = content(0, 24 * MIB as usize);
    let path = sshd.put("take.m4a", &bytes, 1_700_000_000);
    let state = window_state(&sshd, &relay).await;
    let loads = Arc::new(AssetLoads::new());
    warm_up(&state, &uri(&sshd, &relay, &path)).await;
    relay.slow_down(512 * KIB);

    // 塊の境目に揃えた 1.5MiB= 3 秒ほど。
    let (start, end) = (8 * MIB, 8 * MIB + 3 * MIB / 2 - 1);
    let started = Instant::now();
    let (resp, notices) = media(&state, &loads, load_request(&sshd, &relay, &path, "a1", Some(&format!("bytes={start}-{end}")))).await;
    let took = started.elapsed();
    loads.stop(WIN, "a1");
    relay.slow_down(0);
    assert_full(&resp, &bytes, start, end);
    assert!(took > Duration::from_secs(2), "test setup: the answer was slow ({took:?})");
    let told = notices.lock().unwrap().clone();
    let expect = |state| AssetLoadState { load: "a1".into(), state, reason: None };
    let states: Vec<AssetLoadState> = told.iter().map(|(n, _)| n.clone()).collect();
    assert_eq!(states, [expect(AssetLoadPhase::Waiting), expect(AssetLoadPhase::Ready)]);
    let waited = told[0].1;
    assert!(waited >= Duration::from_millis(950) && waited < Duration::from_millis(1900), "waiting is told after 1 second ({waited:?})");
}

/// 読めないときは `failed` と理由(応答の本文と同じ 1 行)。`ready` は出さない。戻ってきたら、次の要求は読める。
#[tokio::test]
async fn ac133_11_a_failed_read_says_why() {
    let _g = lock();
    let sshd = Sshd::start();
    let relay = Relay::start(sshd.port);
    let bytes = content(0, 24 * MIB as usize);
    let path = sshd.put("take.wav", &bytes, 1_700_000_000);
    let locked = sshd.put("locked.wav", &bytes[..1024], 1_700_000_000);
    std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o000)).unwrap();
    let missing = sshd.root.join("missing.mp4");
    let state = window_state(&sshd, &relay).await;
    let loads = Arc::new(AssetLoads::new());
    warm_up(&state, &uri(&sshd, &relay, &path)).await;

    let check = |what: &str, resp: &http::Response<Vec<u8>>, notices: &Notices| {
        let body = String::from_utf8(resp.body().clone()).expect("the reason is text");
        assert!(!body.is_empty() && !body.contains('\n'), "{what}: one line: {body:?}");
        let last = notices.lock().unwrap().last().cloned().unwrap_or_else(|| panic!("{what}: nothing was told")).0;
        assert_eq!(last.state, AssetLoadPhase::Failed, "{what}");
        assert_eq!(last.reason.as_deref(), Some(body.as_str()), "{what}: the reason is the body of the answer");
        assert!(!phases(notices).contains(&AssetLoadPhase::Ready), "{what}: never ready");
        body
    };

    let (resp, notices) = media(&state, &loads, load_request(&sshd, &relay, &missing, "m", Some("bytes=0-1"))).await;
    assert_eq!(resp.status().as_u16(), 404);
    let gone = check("missing", &resp, &notices);
    let (resp, notices) = media(&state, &loads, load_request(&sshd, &relay, &locked, "l", Some("bytes=0-1"))).await;
    assert!(resp.status().is_server_error(), "{}", resp.status());
    let refused = check("locked", &resp, &notices);
    assert_ne!(gone, refused, "the two reasons are told apart");

    // 読んでいる途中で切れて、ホストも戻らない。
    relay.slow_down(2 * MIB);
    let notices: Notices = Arc::default();
    let task = start_media(&state, &loads, load_request(&sshd, &relay, &path, "c", Some(&format!("bytes={}-{}", 4 * MIB, 16 * MIB - 1))), &notices);
    relay.wait_for(MIB).await;
    relay.state.refuse.store(true, Ordering::SeqCst);
    relay.state.cut_all();
    let resp = tokio::time::timeout(SOON, task).await.expect("a lost host is noticed").unwrap();
    assert!(resp.status().is_server_error(), "{}: never a short 206", resp.status());
    check("cut", &resp, &notices);

    relay.state.refuse.store(false, Ordering::SeqCst);
    relay.slow_down(0);
    let (resp, _) = media(&state, &loads, load_request(&sshd, &relay, &path, "c2", Some("bytes=0-65535"))).await;
    assert_full(&resp, &bytes, 0, 65535);
}

// ---------------------------------------------------------------------------
// 契約5 — やめる
// ---------------------------------------------------------------------------

/// 答えの途中でやめると、すぐ終わり(499)、転送が止まり、そのあと何も知らせない。
#[tokio::test]
async fn contract5_stopping_ends_the_answer_under_way() {
    let _g = lock();
    let sshd = Sshd::start();
    let relay = Relay::start(sshd.port);
    let path = sshd.put("take.wav", &content(0, 48 * MIB as usize), 1_700_000_000);
    let state = window_state(&sshd, &relay).await;
    let loads = Arc::new(AssetLoads::new());
    warm_up(&state, &uri(&sshd, &relay, &path)).await;
    relay.slow_down(4 * MIB);
    let notices: Notices = Arc::default();
    let task = start_media(&state, &loads, load_request(&sshd, &relay, &path, "a1", Some(&format!("bytes=0-{}", 40 * MIB - 1))), &notices);
    relay.wait_for(6 * MIB).await;
    assert!(!loads.stop("other-window", "a1") && !loads.stop(WIN, "a2"), "only its own window and id stop it");
    assert!(!task.is_finished());

    let before = relay.down();
    assert!(loads.stop(WIN, "a1"));
    let resp = tokio::time::timeout(Duration::from_secs(3), task).await.expect("ends at once").unwrap();
    assert_eq!(resp.status().as_u16(), 499);
    let moved = relay.settled().await - before;
    assert!(moved <= 2 * MIB, "{moved} bytes came after the stop");
    assert_eq!(phases(&notices), [AssetLoadPhase::Waiting], "a stop is neither ready nor failed");
    assert_eq!(loads.running(), 0);
}

/// 答えたあとの先読みも、やめると止まる(タブを閉じた・窓を閉じた)。
#[tokio::test]
async fn contract5_stopping_ends_the_read_ahead() {
    let _g = lock();
    let sshd = Sshd::start();
    let relay = Relay::start(sshd.port);
    let state = window_state(&sshd, &relay).await;
    let loads = Arc::new(AssetLoads::new());
    for how in ["stop", "stop_window"] {
        let bytes = content(0, 48 * MIB as usize);
        let path = sshd.put(&format!("{how}.wav"), &bytes, 1_700_000_000);
        warm_up(&state, &uri(&sshd, &relay, &path)).await;
        relay.settled().await;
        relay.slow_down(MIB);
        let start = 20 * MIB;
        let (resp, _) = media(&state, &loads, load_request(&sshd, &relay, &path, how, Some(&format!("bytes={start}-{}", start + 65535)))).await;
        assert_full(&resp, &bytes, start, start + 65535);
        // 先読みが始まっている。
        relay.wait_for(128 * KIB).await;
        assert!(loads.running() > 0, "{how}: the read-ahead counts as under way");
        if how == "stop" {
            assert!(loads.stop(WIN, how), "the read-ahead can be stopped");
        } else {
            loads.stop_window(WIN);
        }
        relay.settled().await;
        let stopped_at = relay.down();
        assert_eq!(loads.running(), 0, "{how}");
        relay.slow_down(0);

        // 先読みの終わりのほうは届いていない= もう一度求めると転送する。
        let last = start + MEDIA_READ_AHEAD - 256 * KIB;
        let (resp, _) = media(&state, &loads, load_request(&sshd, &relay, &path, "again", Some(&format!("bytes={last}-{}", last + 65535)))).await;
        assert_full(&resp, &bytes, last, last + 65535);
        assert!(relay.down() - stopped_at >= 64 * KIB, "{how}: the read-ahead went on to its end after the stop");
        loads.stop_window(WIN);
        relay.settled().await;
    }
}

// ---------------------------------------------------------------------------
// 契約3 — 離れた範囲の控え
// ---------------------------------------------------------------------------

/// `read_ranges` が読んだ範囲も控える: 同じ並びの 2 回目は転送しない。更新時刻が変わったら読み直す。
#[tokio::test]
async fn contract3_scattered_ranges_are_kept() {
    let _g = lock();
    let sshd = Sshd::start();
    let relay = Relay::start(sshd.port);
    let provider = SshProvider::new();
    let path = sshd.put("clip.mov", &content_of(1, 0, 48 * MIB as usize), 1_700_000_000);
    let file = uri(&sshd, &relay, &path);
    // 480 個 × 8KiB(3.75MiB)。塊の半分にも満たない。
    let ranges: Vec<(u64, u64)> = (0..480).map(|i| (i * 100 * KIB + 7, 8 * KIB)).collect();
    let wanted = 480 * 8 * KIB;

    let check = |seed: u64, got: &[Vec<u8>]| {
        for (&(start, len), bytes) in ranges.iter().zip(got) {
            assert!(*bytes == content_of(seed, start, len as usize), "the range at {start}");
        }
    };
    let before = relay.settled().await;
    check(1, &provider.read_ranges(&file, &ranges).await.expect("read_ranges"));
    let first = relay.settled().await;
    // 要求 1 つごとの包みがあるので、ここの上限は緩い(48MiB の全体でなく、範囲の分)。
    assert!(first - before <= 2 * wanted, "{} bytes were transferred for {wanted}", first - before);
    assert!(provider.read_cache().held_bytes() as u64 >= wanted, "the ranges are held: {}", provider.read_cache().held_bytes());

    check(1, &provider.read_ranges(&file, &ranges).await.expect("the second read"));
    let second = relay.settled().await - first;
    assert!(second < 32 * KIB, "the second read transferred {second} bytes");

    sshd.put("clip.mov", &content_of(2, 0, 48 * MIB as usize), 1_700_000_100);
    check(2, &provider.read_ranges(&file, &ranges).await.expect("the changed file"));
}

/// 離れた範囲の控えも、合計 128MB に数える。
#[tokio::test]
async fn contract3_the_ranges_count_against_the_128_mb() {
    let _g = lock();
    let sshd = Sshd::start();
    let relay = Relay::start(sshd.port);
    let provider = SshProvider::new();
    let file = uri(&sshd, &relay, &sshd.put("huge.mov", &content(0, 144 * MIB as usize), 1_700_000_000));
    let limit = 128 * MIB as usize;
    for i in 0..18u64 {
        // 塊の全部は覆わない範囲(60KiB ずつ)。
        let ranges: Vec<(u64, u64)> = (0..128).map(|n| (i * 8 * MIB + n * 64 * KIB, 60 * KIB)).collect();
        let got = provider.read_ranges(&file, &ranges).await.expect("read_ranges");
        assert!(got[127] == content(ranges[127].0, 60 * KIB as usize), "part {i}");
        let held = provider.read_cache().held_bytes();
        assert!(held <= limit, "part {i}: {held} bytes are held");
    }
    assert!(provider.read_cache().held_bytes() > limit / 2, "the ranges are held: {}", provider.read_cache().held_bytes());
}

// ---------------------------------------------------------------------------
// 契約10 — 守り・ログ
// ---------------------------------------------------------------------------

/// 窓で開いていないホストの動画・音声は、接続を開かずに断る。
#[tokio::test]
async fn contract10_a_host_that_is_not_open_is_refused() {
    let _g = lock();
    let sshd = Sshd::start();
    let relay = Relay::start(sshd.port);
    let path = sshd.put("clip.mp4", &content(0, 4096), 1_700_000_000);
    let state = window_state(&sshd, &relay).await;
    state.window_manager.lock().await.get_mut(WIN).unwrap().root_uri = Some(Uri::parse("file:///tmp").unwrap());
    let loads = Arc::new(AssetLoads::new());
    let (resp, _) = media(&state, &loads, load_request(&sshd, &relay, &path, "m1", Some("bytes=0-1"))).await;
    assert_eq!(resp.status().as_u16(), 403);
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert_eq!(relay.connections(), 0, "no connection is opened");
    assert_eq!(loads.running(), 0, "and nothing is read ahead");
}

/// 読んでも、リモートに何も書かず、コマンドを動かさない。ログ(trace まで)に、名前・パス・中身が出ない(成功・失敗・先読みとも)。
#[tokio::test]
async fn contract10_media_reads_leave_no_trace() {
    let _g = lock();
    let sshd = Sshd::start();
    let relay = Relay::start(sshd.port);
    let mut bytes = content(0, 4 * MIB as usize);
    bytes[..24].copy_from_slice(b"RIFFMARKER-content-133\0\0");
    let path = sshd.put("marker-name-133.wav", &bytes, 1_700_000_000);
    let missing = sshd.root.join("marker-missing-133.mp4");
    let state = window_state(&sshd, &relay).await;
    let loads = Arc::new(AssetLoads::new());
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
    let (ok, _) = media(&state, &loads, load_request(&sshd, &relay, &path, "a", Some("bytes=0-65535"))).await;
    let (gone, _) = media(&state, &loads, load_request(&sshd, &relay, &missing, "b", Some("bytes=0-1"))).await;
    relay.settled().await;
    drop(guard);

    assert_full(&ok, &bytes, 0, 65535);
    assert_eq!(gone.status().as_u16(), 404);
    let text = String::from_utf8_lossy(&logs.0.lock().unwrap()).to_string();
    for needle in ["marker-", "MARKER", sshd.root.to_str().unwrap()] {
        assert!(!text.contains(needle), "the log has {needle:?}:\n{text}");
    }
    assert_eq!(listing(&sshd.root), before, "nothing is written on the remote");
    assert_eq!(sshd.commands_run(), commands, "no command runs on the remote");
}
