//! 要件133 ステージ2(周回B)の受け入れテスト — リモートの動画・音声の波形とスペクトル(契約14)の読み取りを、手元に立てたテスト用の sshd と中継で確かめる。
//!
//! 持ち場:
//! - AC-133-10(契約14): 読む量(`mp4`・`mov` は音声の分、`wav` はファイルの大きさ)が境目を超えたら、読まずに量を返す・手元の同じファイルと一致する・
//!   再生の読み取りが先・上限(256MiB)は今のまま
//! - AC-133-3: 同じ波形の 2 回目は転送しない(波形とスペクトルが同時に読んでも 1 回)
//! - 契約2: 音声の塊がファイルに散らばっていても、1 つずつ待たない
//! - 契約5: やめると、波形の読み取りも止まる・契約10: 開いていないホストは断る
//! 接続の要らない部分= acceptance_req133c.rs。画面の側= src/components/remote-waveform.req133.wiring.test.ts。
//!
//! ## 確定契約(implementer はこれに従う)
//!
//! ```ignore
//! // 新しい command は足さない。今の 2 つに、省ける引数を 2 つ足す(画面からの呼び方: 手元は今までどおり `{ uri }` だけ・ssh は `{ uri, load, limit }`)。
//! //   load  = この読み取りの id。`AssetLoads`(state。`window.try_state`)に載せ、`asset_load_stop`・stop_window でやめる。やめたら Err
//! //   limit = 聞かずに読んでよいバイト数(ちょうどは読む)。読む量がこれを超えたら、音声を読まずに Err(`needs-confirm:<読む量>`)。None= 聞かない
//! // 読む量: mp4・mov= 音声の標本の合計、wav= ファイルの大きさ。
//! // 順番: 読めない・音声なし・非対応のコーデック・`too-large`(256MiB)は `needs-confirm` より先(読めないものを聞かない)。
//! #[tauri::command]
//! pub async fn extract_waveform_audio(uri: String, load: Option<String>, limit: Option<u64>,
//!     window: tauri::Window<impl tauri::Runtime>, state: tauri::State<'_, AppState>) -> Result<tauri::ipc::Response, String>;
//! #[tauri::command]
//! pub async fn analyze_wav_waveform(uri: String, load: Option<String>, limit: Option<u64>,
//!     window: tauri::Window<impl tauri::Runtime>, state: tauri::State<'_, AppState>) -> Result<tauri::ipc::Response, String>;
//! // ssh の wav は、2 つとも手元と同じ答えを返す(`file` 以外を断る行を外す。開いていないホストを断るのは今のまま)。
//!
//! // src-tauri/src/commands/asset_load.rs — webm・mp3・m4a の波形(画面が全体を fetch する)
//! /// `vellis-asset://…?waveform=<id>` の id。`load=` とは別の query(再生の読み取り・webm の全体の読み取りと見分ける)。
//! pub fn waveform_load_id(url: &str) -> Option<String>;
//! /// waveform_load_id のある要求に答える。守りと応答は handle_asset_load と同じ(失敗の本文は理由の 1 行・やめたら 499)。知らせは出さない。
//! pub async fn handle_waveform_load(state: &AppState, loads: &AssetLoads, label: &str, req: http::Request<Vec<u8>>) -> http::Response<Vec<u8>>;
//!
//! // src-tauri/src/fs/ssh_read.rs — 波形の読み取り(上の 3 つ)は、同じ接続の 1MiB を分け合い、ほかの読み取り(再生・PDF・文書)が待っている間は譲る。
//! ```
//!
//! ## 測り方
//! acceptance_req133b_sshd.rs と同じ道具(中継を通ったバイト数)。道具はそこから写した(統合テストのファイルどうしは部品を共有しない、このリポジトリの書き方)。
//! 「再生が先」は時間でなくバイト数で見る: 再生の範囲を読み終えるまでに、ほかに通った量が、送りかけの分だけであること(半分ずつなら 2 倍になる)。
//!
//! ## 赤の源
//! 2 つの command の引数が足りない・`handle_waveform_load` が無いので、コンパイルで赤。
//!
//! ## 判断の記録(test-writer 2026-12-24)
//! - 境目(50MB)は画面が `limit` で渡す。境目の値を Rust と画面の 2 か所に置かない・小さなファイルで境目を確かめられる
//! - `wav` の読む量は、ファイルの大きさ(契約14 の「ほかはファイルの大きさ」)。見出しの分の差は量に入れたまま
//! - 128MB を超えるファイルの 2 回目は、控えに残らないので転送してよい(契約3)。ここでは控えに入る大きさで見る

#![cfg(feature = "provider-ssh")]

use std::collections::BTreeMap;
use std::ffi::OsString;
use std::future::Future;
use std::io::{Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use tauri::ipc::{InvokeResponseBody, IpcResponse};
use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};
use tauri::{App, Manager, WebviewUrl, WebviewWindowBuilder, Window};

use vellis_lib::commands::asset_load::{handle_media_load, handle_waveform_load, AssetLoadState, AssetLoads};
use vellis_lib::commands::wav_waveform::analyze_wav_waveform;
use vellis_lib::commands::waveform::extract_waveform_audio;
use vellis_lib::commands::AppState;
use vellis_lib::fs::registry::FileProviderRegistry;
use vellis_lib::fs::uri::Uri;
use vellis_lib::watch::hub::DocumentCoordinator;
use vellis_lib::window::manager::{WindowArgs, WindowManager};

const MIB: u64 = 1024 * 1024;
const KIB: u64 = 1024;

/// 塊の端の分として、求めた範囲のほかに転送してよい量(AC-133-1)。
const BLOCK_SLACK: u64 = MIB;

/// 転送が止まるまで・切れたことが分かるまでの上限。
const SOON: Duration = Duration::from_secs(20);

const WIN: &str = "main";

/// `wanted` バイトを読むときの、転送した量の上限(塊の端 + ssh と sftp の包みの分)。
fn ceiling(wanted: u64) -> u64 {
    let bytes = wanted + BLOCK_SLACK;
    bytes + bytes / 50 + 64 * KIB
}

/// 位置から中身が一意に決まるバイト列。
fn content(start: u64, len: usize) -> Vec<u8> {
    let skip = (start % 8) as usize;
    let mut out = Vec::with_capacity(len + 16);
    let mut word = start / 8;
    while out.len() < len + skip {
        out.extend_from_slice(&word.wrapping_mul(0x9E37_79B9_7F4A_7C15).to_le_bytes());
        word += 1;
    }
    out.drain(..skip);
    out.truncate(len);
    out
}

// ---------------------------------------------------------------------------
// テスト用の sshd(acceptance_req133b_sshd.rs と同じ道具)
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

    fn put(&self, name: &str, bytes: &[u8]) -> PathBuf {
        let path = self.root.join(name);
        std::fs::write(&path, bytes).unwrap();
        path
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

// ---------------------------------------------------------------------------
// 中継(転送した量を数える・遅くする)
// ---------------------------------------------------------------------------

#[derive(Default)]
struct RelayState {
    /// sshd → Vellis に渡したバイト。
    down: AtomicU64,
    connections: AtomicU64,
    /// 1 秒あたりのバイト数(0= 制限なし)。
    rate: AtomicU64,
    /// 下りの 1 塊ごとに、渡すのを遅らせるミリ秒(0= 遅らせない。答えの遅い回線)。
    delay_ms: AtomicU64,
    stop: AtomicBool,
    live: Mutex<Vec<TcpStream>>,
}

impl RelayState {
    fn cut_all(&self) {
        for s in self.live.lock().unwrap().drain(..) {
            let _ = s.shutdown(Shutdown::Both);
        }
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
    loop {
        let n = match from.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => n,
        };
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

/// 接続を開いておく(つなぐ時間を、待ちや転送量に数えない)。
async fn warm_up(state: &AppState, file: &Uri) {
    state.fs_registry.resolve(file).unwrap().stat(file).await.expect("stat through the relay");
}

/// 窓 `main` を持つ mock のアプリ。`AssetLoads` も本物のアプリと同じく state に置く。
fn app_of(state: &AppState, loads: &AssetLoads) -> (App<MockRuntime>, Window<MockRuntime>) {
    let app = mock_builder().build(mock_context(noop_assets())).expect("mock app");
    app.manage(state.clone());
    app.manage(loads.clone());
    let webview = WebviewWindowBuilder::new(&app, WIN, WebviewUrl::default()).build().expect("mock window");
    let window = webview.as_ref().window();
    (app, window)
}

/// 波形・スペクトルのための読み取りの口。
#[derive(Clone, Copy, Debug, PartialEq)]
enum Entry {
    /// 動画の音声・wav のスペクトル(`extract_waveform_audio`)。
    Extract,
    /// wav の波形(`analyze_wav_waveform`)。
    AnalyzeWav,
    /// ファイルの全体(`?waveform=`。webm・mp3・m4a)。
    Whole,
}

struct Remote {
    sshd: Sshd,
    relay: Relay,
    state: Arc<AppState>,
    loads: AssetLoads,
    app: App<MockRuntime>,
    window: Window<MockRuntime>,
}

impl Remote {
    async fn start() -> Remote {
        let sshd = Sshd::start();
        let relay = Relay::start(sshd.port);
        let state = window_state(&sshd, &relay).await;
        let loads = AssetLoads::new();
        let (app, window) = app_of(&state, &loads);
        warm_up(&state, &uri(&sshd, &relay, &sshd.root)).await;
        Remote { sshd, relay, state, loads, app, window }
    }

    fn uri(&self, path: &Path) -> String {
        uri(&self.sshd, &self.relay, path).raw
    }

    fn request(&self, path: &Path, query: &str) -> http::request::Builder {
        let url = format!("vellis-asset://ssh/{}:{}{}?{query}", self.sshd.alias, self.relay.port, encode(path.to_str().unwrap()));
        http::Request::builder().method(http::Method::GET).uri(url)
    }

    /// 口を 1 回使う。`uri` は手元のファイルでもよい(`Whole` を除く)。
    async fn command(&self, entry: Entry, uri: String, load: Option<&str>, limit: Option<u64>) -> Result<Vec<u8>, String> {
        let (load, window, state) = (load.map(str::to_string), self.window.clone(), self.app.state::<AppState>());
        let response = match entry {
            Entry::Extract => extract_waveform_audio(uri, load, limit, window, state).await?,
            Entry::AnalyzeWav => analyze_wav_waveform(uri, load, limit, window, state).await?,
            Entry::Whole => unreachable!("not a command"),
        };
        match response.body().expect("a body") {
            InvokeResponseBody::Raw(bytes) => Ok(bytes),
            InvokeResponseBody::Json(text) => panic!("raw bytes, not JSON: {}", &text[..text.len().min(80)]),
        }
    }

    /// リモートのファイルを、id `load` で、聞かずに読む。
    async fn read(&self, entry: Entry, path: &Path, load: &str) -> Result<Vec<u8>, String> {
        if entry != Entry::Whole {
            return self.command(entry, self.uri(path), Some(load), None).await;
        }
        let req = self.request(path, &format!("waveform={load}")).body(Vec::new()).unwrap();
        let resp = handle_waveform_load(&self.state, &self.loads, WIN, req).await;
        match resp.status().as_u16() {
            200 => Ok(resp.into_body()),
            status => Err(format!("{status} {}", String::from_utf8_lossy(resp.body()))),
        }
    }

    /// 手元の同じファイルの答え。
    async fn local(&self, entry: Entry, path: &Path) -> Vec<u8> {
        match entry {
            Entry::Whole => std::fs::read(path).unwrap(),
            _ => self.command(entry, format!("file://{}", path.display()), None, None).await.expect("the local file"),
        }
    }

    /// `call` の間に転送した量(止まるまで待つ)。
    async fn moved<T>(&self, call: impl Future<Output = T>) -> (T, u64) {
        let before = self.relay.settled().await;
        let out = call.await;
        (out, self.relay.settled().await - before)
    }
}

// ---------------------------------------------------------------------------
// 合成の音声と動画(wav は acceptance_req50.rs、箱は acceptance_req41.rs と同じ)
// ---------------------------------------------------------------------------

/// 16bit PCM・44.1kHz の wav。`data` の手前に、読み飛ばす奇数長のチャンクを挟む。
fn wav(channels: u16, data: &[u8]) -> Vec<u8> {
    let align = channels * 2;
    let mut fmt = Vec::new();
    fmt.extend_from_slice(&1u16.to_le_bytes());
    fmt.extend_from_slice(&channels.to_le_bytes());
    fmt.extend_from_slice(&44_100u32.to_le_bytes());
    fmt.extend_from_slice(&(44_100 * u32::from(align)).to_le_bytes());
    fmt.extend_from_slice(&align.to_le_bytes());
    fmt.extend_from_slice(&16u16.to_le_bytes());
    let mut body = b"WAVE".to_vec();
    for (id, payload) in [(b"fmt ", &fmt[..]), (b"LIST", b"abc"), (b"data", data)] {
        body.extend_from_slice(id);
        body.extend_from_slice(&(payload.len() as u32).to_le_bytes());
        body.extend_from_slice(payload);
        if payload.len() % 2 == 1 {
            body.push(0);
        }
    }
    let mut file = b"RIFF".to_vec();
    file.extend_from_slice(&(body.len() as u32).to_le_bytes());
    file.extend_from_slice(&body);
    file
}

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

fn be(values: &[u32]) -> Vec<u8> {
    values.iter().flat_map(|v| v.to_be_bytes()).collect()
}

/// `kind`(`soun`・`vide`)のトラック 1 本。
fn track(kind: &[u8; 4], tables: &[Vec<u8>]) -> Vec<u8> {
    let mut handler = be(&[0, 0]);
    handler.extend_from_slice(kind);
    handler.extend_from_slice(&[0; 12]);
    handler.extend_from_slice(b"Handler\0");
    let mdhd = mp4_box(b"mdhd", &be(&[0, 0, 0, 44_100, 999_999, 0x55c4_0000]));
    let mdia = container(b"mdia", &[mdhd, mp4_box(b"hdlr", &handler), container(b"minf", &[container(b"stbl", tables)])]);
    container(b"trak", &[mp4_box(b"tkhd", &[0; 84]), mdia])
}

/// 16bit・2ch の `sowt`(PCM)の標本の表: `chunks` 個の塊(`offsets`)に、`size` バイトの標本が `per_chunk` 個ずつ。
fn sound_tables(offsets: &[u32], per_chunk: u32, size: u32) -> Vec<Vec<u8>> {
    let count = offsets.len() as u32 * per_chunk;
    let mut entry = vec![0u8; 6];
    for v in [1u16, 0, 0, 0, 0, 2, 16, 0, 0] {
        entry.extend_from_slice(&v.to_be_bytes());
    }
    entry.extend_from_slice(&(44_100u32 << 16).to_be_bytes());
    let mut stsd = be(&[0, 1]);
    stsd.extend_from_slice(&mp4_box(b"sowt", &entry));
    let mut stco = be(&[0, offsets.len() as u32]);
    stco.extend_from_slice(&be(offsets));
    vec![
        mp4_box(b"stsd", &stsd),
        mp4_box(b"stts", &be(&[0, 1, count, 1])),
        mp4_box(b"stsc", &be(&[0, 1, 1, per_chunk, 1])),
        mp4_box(b"stsz", &be(&[0, size, count])),
        mp4_box(b"stco", &stco),
    ]
}

struct Movie {
    bytes: Vec<u8>,
    /// 音声の標本の合計。
    audio: u64,
    /// `moov` の大きさ。
    moov: u64,
}

/// 映像の間に音声の塊(`chunk` バイト)が `every` バイトおきに `chunks` 個ある動画。`moov` は末尾。
fn movie(chunks: u64, chunk: u64, every: u64) -> Movie {
    let mut bytes = mp4_box(b"ftyp", b"isom\x00\x00\x02\x00isomiso2mp41");
    let media = bytes.len() as u64 + 8;
    bytes.extend_from_slice(&mp4_box(b"mdat", &content(0, (chunks * every) as usize)));
    let offsets: Vec<u32> = (0..chunks).map(|i| (media + i * every) as u32).collect();
    let sound = track(b"soun", &sound_tables(&offsets, (chunk / 4) as u32, 4));
    let moov = container(b"moov", &[mp4_box(b"mvhd", &[0; 100]), track(b"vide", &[]), sound]);
    bytes.extend_from_slice(&moov);
    Movie { bytes, audio: chunks * chunk, moov: moov.len() as u64 }
}

/// どの口でも `MIB * mib` を読むファイル(動画は、そのうえに同じ量の映像)と、その名前。
fn sample(entry: Entry, name: &str, mib: u64) -> (String, Vec<u8>) {
    match entry {
        Entry::Extract => (format!("{name}.mov"), movie(mib * 16, 64 * KIB, 128 * KIB).bytes),
        Entry::AnalyzeWav => (format!("{name}.wav"), wav(2, &content(0, (mib * MIB) as usize))),
        Entry::Whole => (format!("{name}.mp3"), content(0, (mib * MIB) as usize)),
    }
}

const ENTRIES: [Entry; 3] = [Entry::Extract, Entry::AnalyzeWav, Entry::Whole];

// ---------------------------------------------------------------------------
// AC-133-10 — 手元の同じファイルと一致する・読む量
// ---------------------------------------------------------------------------

/// ssh の wav の波形とスペクトルの音声が、手元の同じファイルと一致する。波形とスペクトルを同時に読んでも転送は 1 回分、もう一度作っても転送しない。
#[tokio::test]
async fn ac133_10_a_remote_wav_gives_what_the_local_file_gives() {
    let _g = lock();
    let r = Remote::start().await;
    // 塊(4MiB・256KiB)の途中で終わる長さ。
    for (channels, len) in [(2u16, 12 * MIB + 5 * KIB + 4), (1, 3 * MIB + 2)] {
        let file = wav(channels, &content(0, len as usize));
        let path = r.sshd.put(&format!("take-{channels}.wav"), &file);
        let (waveform, spectrum) = (r.local(Entry::AnalyzeWav, &path).await, r.local(Entry::Extract, &path).await);

        let both = || async { tokio::join!(r.read(Entry::AnalyzeWav, &path, "w1"), r.read(Entry::Extract, &path, "w1")) };
        let ((of_wave, of_spectrum), moved) = r.moved(both()).await;
        assert!(of_wave.expect("the waveform") == waveform, "{channels} ch: the waveform of the local file");
        assert!(of_spectrum.expect("the spectrum") == spectrum, "{channels} ch: the spectrum audio of the local file");
        let limit = ceiling(file.len() as u64);
        assert!(moved <= limit, "{channels} ch: {moved} bytes were transferred for a file of {} (limit {limit})", file.len());

        let ((of_wave, of_spectrum), again) = r.moved(both()).await;
        assert!(of_wave.unwrap() == waveform && of_spectrum.unwrap() == spectrum, "{channels} ch: the same again");
        assert!(again < 64 * KIB, "{channels} ch: the second time transferred {again} bytes (AC-133-3)");
    }
    assert_eq!(r.loads.running(), 0);
}

/// 動画の音声は、手元の同じ動画と同じ。転送するのは音声と `moov` の分だけで、映像は読まない。2 回目は転送しない。
#[tokio::test]
async fn ac133_10_the_audio_of_a_remote_movie_is_read_without_the_movie() {
    let _g = lock();
    let r = Remote::start().await;
    let m = movie(1500, 2 * KIB, 32 * KIB);
    for name in ["clip.mp4", "clip.mov"] {
        let path = r.sshd.put(name, &m.bytes);
        let expected = r.local(Entry::Extract, &path).await;
        let (got, moved) = r.moved(r.read(Entry::Extract, &path, "w1")).await;
        assert!(got.expect("the audio") == expected, "{name}: the audio of the local file");
        // 小さな要求 1 つごとの包みの分を足す。
        let limit = ceiling(m.audio + m.moov) + 1500 * 256;
        assert!(moved <= limit, "{name}: {moved} of {} bytes were transferred for {} of audio (limit {limit})", m.bytes.len(), m.audio);

        let (got, again) = r.moved(r.read(Entry::Extract, &path, "w2")).await;
        assert!(got.unwrap() == expected, "{name}: the same again");
        assert!(again < 64 * KIB, "{name}: the second time transferred {again} bytes (AC-133-3)");
    }
}

/// 散らばった音声の塊は、答えを待たずに続きを求める(契約2)。1 つずつ待つと 40 秒を超える。
#[tokio::test]
async fn contract2_the_scattered_audio_is_not_asked_for_one_by_one() {
    let _g = lock();
    let r = Remote::start().await;
    let m = movie(2000, KIB, 16 * KIB);
    let path = r.sshd.put("clip.mov", &m.bytes);
    let expected = r.local(Entry::Extract, &path).await;
    r.relay.state.delay_ms.store(20, Ordering::SeqCst);
    let started = Instant::now();
    let got = tokio::time::timeout(Duration::from_secs(20), r.read(Entry::Extract, &path, "w1")).await;
    r.relay.state.delay_ms.store(0, Ordering::SeqCst);
    let got = got.unwrap_or_else(|_| panic!("2000 pieces took more than {:?}: one round trip each", started.elapsed()));
    assert!(got.expect("the audio") == expected);
}

/// 読む量が境目を超えたら、音声を読まずに量を返す。ちょうどは読む。境目が無ければ(ボタンを押した)読む。
#[tokio::test]
async fn ac133_10_over_the_limit_the_size_is_told_and_nothing_is_read() {
    let _g = lock();
    let r = Remote::start().await;
    let m = movie(128, 64 * KIB, 128 * KIB);
    let sound = wav(2, &content(0, 8 * MIB as usize));
    let sound_len = sound.len() as u64;
    let movie_path = r.sshd.put("clip.mp4", &m.bytes);
    let sound_path = r.sshd.put("take.wav", &sound);
    // 動画は音声の分(ファイルの大きさではない)、wav はファイルの大きさ。
    for (entry, path, size, needed) in [
        (Entry::Extract, &movie_path, m.audio, m.moov),
        (Entry::AnalyzeWav, &sound_path, sound_len, 0),
        (Entry::Extract, &sound_path, sound_len, 0),
    ] {
        let what = format!("{entry:?} {}", path.file_name().unwrap().to_string_lossy());
        // 前の口が控えに読んだものを使わせない。
        let copy = path.with_file_name(format!("{entry:?}-{}", path.file_name().unwrap().to_string_lossy()));
        std::fs::copy(path, &copy).unwrap();
        let (asked, moved) = r.moved(r.command(entry, r.uri(&copy), Some("w1"), Some(size - 1))).await;
        assert_eq!(asked.expect_err(&what), format!("needs-confirm:{size}"), "{what}");
        let limit = ceiling(needed);
        assert!(moved <= limit, "{what}: {moved} bytes were transferred before the user said so (limit {limit})");
        assert_eq!(r.loads.running(), 0, "{what}");

        let expected = r.local(entry, &copy).await;
        for limit in [Some(size), None] {
            let got = r.command(entry, r.uri(&copy), Some("w2"), limit).await;
            assert!(got.unwrap_or_else(|e| panic!("{what}, limit {limit:?}: {e}")) == expected, "{what}, limit {limit:?}");
        }
    }
}

/// 上限(256MiB)を超える音声・音声の無い動画・読めないファイルは、境目に関わらず今までの理由を返す(読めないものを「読みますか」と聞かない)。
#[tokio::test]
async fn ac133_10_what_cannot_be_shown_is_not_asked_about() {
    let _g = lock();
    let r = Remote::start().await;
    let file = |tracks: &[Vec<u8>]| {
        let mut bytes = mp4_box(b"ftyp", b"isom\x00\x00\x02\x00isomiso2mp41");
        let mut children = vec![mp4_box(b"mvhd", &[0; 100])];
        children.extend_from_slice(tracks);
        bytes.extend_from_slice(&container(b"moov", &children));
        bytes
    };
    // 標本の表が 257MiB を言う(実体は無い。読む前に断る)。
    let huge = r.sshd.put("huge.mov", &file(&[track(b"soun", &sound_tables(&[4096], 257, MIB as u32))]));
    let silent = r.sshd.put("silent.mp4", &file(&[track(b"vide", &[])]));
    let missing = r.sshd.root.join("missing.wav");
    for limit in [Some(MIB), None] {
        for (entry, path, reason) in [
            (Entry::Extract, &huge, "too-large"),
            (Entry::Extract, &silent, "no-audio"),
            (Entry::Extract, &missing, "unreadable"),
            (Entry::AnalyzeWav, &missing, "unreadable"),
        ] {
            let got = r.command(entry, r.uri(path), Some("w1"), limit).await;
            assert_eq!(got.expect_err(reason), reason, "{entry:?} {path:?}, limit {limit:?}");
        }
    }
    assert_eq!(r.loads.running(), 0);
}

/// 全体を読む口(webm・mp3・m4a)は、ファイルをそのまま返す。同時の 2 回(波形とスペクトル)も、あとの 2 回目も、転送は 1 回分。
#[tokio::test]
async fn ac133_10_the_whole_of_a_file_is_read_once() {
    let _g = lock();
    let r = Remote::start().await;
    for name in ["clip.webm", "take.mp3", "take 日本.m4a"] {
        let bytes = content(0, 6 * MIB as usize + 77);
        let path = r.sshd.put(name, &bytes);
        let ((a, b), moved) = r.moved(async { tokio::join!(r.read(Entry::Whole, &path, "w1"), r.read(Entry::Whole, &path, "w2")) }).await;
        assert!(a.expect("the file") == bytes && b.expect("the file") == bytes, "{name}");
        let limit = ceiling(bytes.len() as u64);
        assert!(moved <= limit, "{name}: {moved} bytes were transferred for {} (limit {limit})", bytes.len());
        let (c, again) = r.moved(r.read(Entry::Whole, &path, "w3")).await;
        assert!(c.unwrap() == bytes, "{name}");
        assert!(again < 64 * KIB, "{name}: the second time transferred {again} bytes (AC-133-3)");
    }
    let gone = r.read(Entry::Whole, &r.sshd.root.join("missing.mp3"), "w4").await.expect_err("a missing file");
    assert!(gone.starts_with("404 ") && gone.len() > 4 && !gone.contains('\n'), "the reason in one line: {gone:?}");
    assert_eq!(r.loads.running(), 0);
}

// ---------------------------------------------------------------------------
// 契約14 — 再生の読み取りが先
// ---------------------------------------------------------------------------

/// 波形を読んでいる間に再生が範囲を求めると、その答えが先。波形は譲るだけで、あとで終わり、中身も正しい。
#[tokio::test]
async fn contract14_playback_is_read_before_the_waveform() {
    let _g = lock();
    let r = Remote::start().await;
    let played = content(1 << 40, 24 * MIB as usize);
    for entry in ENTRIES {
        let (name, bytes) = sample(entry, "long", 40);
        let path = r.sshd.put(&name, &bytes);
        let playing = r.sshd.put(&format!("playing-{entry:?}.wav"), &played);
        let expected = r.local(entry, &path).await;
        r.relay.slow_down(16 * MIB);

        let playback = async {
            r.relay.wait_for(4 * MIB).await;
            let range = 16 * MIB;
            let load = format!("p-{entry:?}");
            let req = r.request(&playing, &format!("load={load}")).header("Range", format!("bytes=0-{}", range - 1)).body(Vec::new()).unwrap();
            let notify = |_: AssetLoadState| {};
            let before = r.relay.down();
            let resp = handle_media_load(&r.state, &r.loads, WIN, req, &notify).await;
            let moved = r.relay.down() - before;
            r.loads.stop(WIN, &load);
            r.relay.slow_down(0);
            assert_eq!(resp.status().as_u16(), 206, "{entry:?}");
            assert!(resp.body()[..] == played[..range as usize], "{entry:?}: the bytes that are played");
            // 送りかけの 1MiB が、開く・大きさを聞く・読むの前にそれぞれ通ってよい。半分ずつなら 16MiB 増える。
            let limit = range + range / 50 + 5 * MIB;
            assert!(moved <= limit, "{entry:?}: {moved} bytes went through while {range} were played (limit {limit})");
        };
        let waveform = tokio::time::timeout(Duration::from_secs(90), r.read(entry, &path, "w1"));
        let (got, ()) = tokio::join!(waveform, playback);
        assert!(got.expect("the waveform is finished after the playback").expect("the waveform") == expected, "{entry:?}");
        r.relay.settled().await;
        std::fs::remove_file(&path).unwrap();
        std::fs::remove_file(&playing).unwrap();
    }
}

/// 波形が読みかけの場所を再生が求めても、答えが返る。波形は再生に譲って止まり、再生は波形の持つ塊を待つので、そのままだと互いに待ち続ける。
/// 別の再生(ほかのタブ)を動かしておくと、波形は塊を持ったまま止まっている。固まったら時間切れで落ちる。
#[tokio::test]
async fn contract14_playback_gets_what_the_waveform_has_begun() {
    let _g = lock();
    let r = Remote::start().await;
    let played = content(1 << 40, 16 * MIB as usize);
    let play = |path: &Path, load: &'static str, start: u64, end: u64| {
        let req = r.request(path, &format!("load={load}")).header("Range", format!("bytes={start}-{}", end - 1)).body(Vec::new()).unwrap();
        let (state, loads) = (&r.state, &r.loads);
        async move {
            let answer = handle_media_load(state, loads, WIN, req, &|_: AssetLoadState| {});
            let resp = tokio::time::timeout(Duration::from_secs(30), answer).await;
            // 先読みを続けさせない(波形がそのあとに終わるのを見るため)。
            loads.stop(WIN, load);
            resp.unwrap_or_else(|_| panic!("{load}: no answer in 30 seconds: the playback and the waveform wait for each other"))
        }
    };
    // 塊を分け合う 2 つの口(動画の音声は、小さな範囲をそのまま読むので塊を持たない)。
    for entry in [Entry::Whole, Entry::AnalyzeWav] {
        let (name, bytes) = sample(entry, "long", 40);
        let path = r.sshd.put(&name, &bytes);
        // 口ごとに別のファイル(控えに当てない)。
        let other = r.sshd.put(&format!("other-{entry:?}.wav"), &played);
        let expected = r.local(entry, &path).await;
        r.relay.settled().await;
        r.relay.slow_down(4 * MIB);

        let playback = async {
            r.relay.wait_for(4 * MIB).await;
            let elsewhere = play(&other, "elsewhere", 0, 16 * MIB);
            let here = async {
                // 波形が止まるまで(送りかけの分が通り切り、別の再生だけになる)。
                r.relay.wait_for(3 * MIB).await;
                // 波形は頭から 4〜7MiB のところまで来ている。
                let (start, end) = (3 * MIB, 9 * MIB);
                let resp = play(&path, "here", start, end).await;
                assert_eq!(resp.status().as_u16(), 206, "{entry:?}");
                assert!(resp.body()[..] == bytes[start as usize..end as usize], "{entry:?}: the bytes that are played");
            };
            let (resp, ()) = tokio::join!(elsewhere, here);
            assert_eq!(resp.status().as_u16(), 206, "{entry:?}: the other playback");
            r.relay.slow_down(0);
        };
        let waveform = tokio::time::timeout(Duration::from_secs(60), r.read(entry, &path, "w1"));
        let (got, ()) = tokio::join!(waveform, playback);
        assert!(got.expect("the waveform is finished after the playback").expect("the waveform") == expected, "{entry:?}");
        r.relay.settled().await;
        std::fs::remove_file(&path).unwrap();
        std::fs::remove_file(&other).unwrap();
    }
}

// ---------------------------------------------------------------------------
// 契約5・10 — やめる・守り
// ---------------------------------------------------------------------------

/// タブを閉じる・別のファイルに替える(`asset_load_stop`)・窓を閉じると、波形の読み取りはすぐ終わり、転送が止まる。
#[tokio::test]
async fn contract5_stopping_ends_the_waveform_reads() {
    let _g = lock();
    let r = Remote::start().await;
    for (entry, window_closes) in [(Entry::Extract, false), (Entry::AnalyzeWav, false), (Entry::Whole, false), (Entry::Whole, true), (Entry::AnalyzeWav, true)] {
        let what = format!("{entry:?}, window closes: {window_closes}");
        let (name, bytes) = sample(entry, &format!("stopped-{window_closes}"), 24);
        let path = r.sshd.put(&name, &bytes);
        r.relay.settled().await;
        r.relay.slow_down(4 * MIB);

        let stopping = async {
            r.relay.wait_for(3 * MIB).await;
            assert!(!r.loads.stop("other-window", "w1") && !r.loads.stop(WIN, "w2"), "{what}: only its own window and id stop it");
            assert_eq!(r.loads.running(), 1, "{what}: it is under way");
            let before = r.relay.down();
            if window_closes {
                r.loads.stop_window(WIN);
            } else {
                assert!(r.loads.stop(WIN, "w1"), "{what}: it can be stopped");
            }
            (before, Instant::now())
        };
        let reading = async { (r.read(entry, &path, "w1").await, Instant::now()) };
        let ((got, ended), (before, stopped)) = tokio::join!(reading, stopping);
        assert!(got.is_err(), "{what}: no answer after the stop");
        let took = ended.saturating_duration_since(stopped);
        assert!(took < Duration::from_secs(3), "{what}: it ends at once ({took:?})");
        if entry == Entry::Whole {
            assert!(got.unwrap_err().starts_with("499 "), "{what}");
        }
        assert_eq!(r.loads.running(), 0, "{what}");
        let moved = r.relay.settled().await - before;
        assert!(moved <= 2 * MIB, "{what}: {moved} bytes came after the stop");
        r.relay.slow_down(0);
        std::fs::remove_file(&path).unwrap();
    }
}

/// 窓で開いていないホストのファイルは、接続を開かずに断る(AC-133-7 の守りのまま。引数を足した口と、新しい口)。
#[tokio::test]
async fn contract10_a_host_that_is_not_open_is_refused() {
    let _g = lock();
    let sshd = Sshd::start();
    let relay = Relay::start(sshd.port);
    let path = sshd.put("take.wav", &wav(2, &content(0, 4096)));
    let state = window_state(&sshd, &relay).await;
    state.window_manager.lock().await.get_mut(WIN).unwrap().root_uri = Some(Uri::parse("file:///tmp").unwrap());
    let loads = AssetLoads::new();
    let (app, window) = app_of(&state, &loads);
    let r = Remote { sshd, relay, state, loads, app, window };
    for entry in ENTRIES {
        let refused = r.read(entry, &path, "w1").await.expect_err("refused");
        if entry == Entry::Whole {
            assert!(refused.starts_with("403 "), "{refused}");
        }
    }
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert_eq!(r.relay.connections(), 0, "no connection is opened");
    assert_eq!(r.loads.running(), 0);
}
