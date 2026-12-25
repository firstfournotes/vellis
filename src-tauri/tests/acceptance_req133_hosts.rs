//! 要件133 ステージ1 の受け入れテスト(AC-133-7・契約10)— 窓で開いていないホストのファイルは、どの入口でも読まずに断る(接続も開かない)。
//! 公開の形の全体は acceptance_req133.rs の先頭。
//!
//! 入口は 4 つ: 配信(`handle_asset_load`。`handle_asset_for_window` は acceptance_req27b.rs が見ている)・`get_video_frame_index`・
//! `extract_waveform_audio`・`analyze_wav_waveform`。3 つのコマンドの署名を、要求元の窓が分かる形にする(画面からの呼び方 `{ uri }` は変わらない):
//!
//! ```ignore
//! #[tauri::command]
//! pub async fn get_video_frame_index(uri: String, window: tauri::Window<impl tauri::Runtime>, state: tauri::State<'_, AppState>)
//!     -> Result<Option<VideoFrameIndex>, String>;
//! pub async fn extract_waveform_audio(uri: String, load: Option<String>, limit: Option<u64>, window: tauri::Window<impl tauri::Runtime>,
//!     state: tauri::State<'_, AppState>) -> Result<tauri::ipc::Response, String>;
//! pub async fn analyze_wav_waveform(uri: String, load: Option<String>, limit: Option<u64>, window: tauri::Window<impl tauri::Runtime>,
//!     state: tauri::State<'_, AppState>) -> Result<tauri::ipc::Response, String>;
//! ```
//! `<R: tauri::Runtime>` でなく `impl tauri::Runtime` にするのは、acceptance_req41i.rs が `fn extract_waveform_audio(` の字面で本体を探すため
//! (守りも本体の中に足し、`plan_audio_extraction(`・`refusal_reason(` は本体に残す)。
//!
//! 判定は acceptance_req27b.rs と同じ: 127.0.0.1 の待ち受けに接続が来ないこと(断る側)・`SSH-` で始まる接続が来ること(通る側)。外のネットワークに
//! 出ない。窓は tauri の mock(画面を出さない)。
//!
//! ## 赤の源
//! `vellis_lib::commands::asset_load` が無い・3 つのコマンドの引数が 2 つなので、コンパイルで赤。
//!
//! ## 判断の記録(test-writer 2026-12-24)
//! - `analyze_wav_waveform` は今、ssh をすべて断る(読むようにするのはステージ2)。ここでは断る側だけを見て、通る側は固定しない
//! - ステージ2(契約14)で `load`・`limit` の引数が増えたので、呼び出しに `None, None` を足した(整理。期待は変えていない)。通る側は
//!   acceptance_req133c_sshd.rs が見る

#![cfg(feature = "provider-ssh")]

use std::sync::{Arc, Mutex};
use std::time::Duration;

use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};
use tauri::{App, Manager, WebviewUrl, WebviewWindowBuilder, Window};
use tokio::io::AsyncReadExt;
use tokio::net::TcpListener;
use tokio::sync::mpsc;

use vellis_lib::commands::asset_load::{handle_asset_load, AssetLoadProgress, AssetLoads};
use vellis_lib::commands::video::get_video_frame_index;
use vellis_lib::commands::wav_waveform::analyze_wav_waveform;
use vellis_lib::commands::waveform::extract_waveform_audio;
use vellis_lib::commands::AppState;
use vellis_lib::fs::registry::FileProviderRegistry;
use vellis_lib::fs::uri::Uri;
use vellis_lib::watch::hub::DocumentCoordinator;
use vellis_lib::window::manager::{WindowArgs, WindowManager};

/// 接続が来ないことを見張る時間。
const QUIET: Duration = Duration::from_secs(1);
/// 接続が来るのを待つ上限・呼び出し全体の上限。
const WAIT: Duration = Duration::from_secs(30);

/// 受けた接続の先頭を控えて、すぐ閉じる待ち受け。
struct Probe {
    port: u16,
    seen: mpsc::UnboundedReceiver<Vec<u8>>,
    task: tokio::task::JoinHandle<()>,
}

impl Probe {
    async fn start() -> Probe {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.expect("bind a loopback port");
        let port = listener.local_addr().unwrap().port();
        let (tx, seen) = mpsc::unbounded_channel();
        let task = tokio::spawn(async move {
            while let Ok((mut stream, _)) = listener.accept().await {
                let mut head = [0u8; 4];
                let _ = tokio::time::timeout(Duration::from_secs(5), stream.read_exact(&mut head)).await;
                let _ = tx.send(head.to_vec());
            }
        });
        Probe { port, seen, task }
    }
    fn uri(&self, name: &str) -> String {
        format!("ssh://probe@127.0.0.1:{}/home/probe/{name}", self.port)
    }
    fn asset_url(&self, name: &str) -> String {
        format!("vellis-asset://ssh/probe@127.0.0.1:{}/home/probe/{name}?load=l1", self.port)
    }
    async fn expect_quiet(&mut self, what: &str) {
        if let Ok(got) = tokio::time::timeout(QUIET, self.seen.recv()).await {
            panic!("{what}: a connection was opened to a host that is not open in the window ({got:?})");
        }
    }
    async fn expect_connection(&mut self, what: &str) {
        let got = tokio::time::timeout(WAIT, self.seen.recv()).await.unwrap_or_else(|_| panic!("{what}: no connection")).unwrap();
        assert_eq!(got, b"SSH-", "{what}");
    }
}

impl Drop for Probe {
    fn drop(&mut self) {
        self.task.abort();
    }
}

/// 窓 `main` を 1 つ持つ mock のアプリ。`root` は窓の root(None= 窓が WindowManager に無い)。
async fn app_with(root: Option<&str>) -> (App<MockRuntime>, Window<MockRuntime>) {
    let registry = Arc::new(FileProviderRegistry::new());
    let state = AppState {
        fs_registry: registry.clone(),
        coordinator: Arc::new(DocumentCoordinator::new(registry)),
        window_manager: Arc::new(tokio::sync::Mutex::new(WindowManager::new())),
        annotation_stores: Arc::new(Mutex::new(std::collections::HashMap::new())),
    };
    if let Some(root) = root {
        let mut wm = state.window_manager.lock().await;
        wm.register_window("main".to_string(), WindowArgs::default());
        wm.get_mut("main").unwrap().root_uri = Some(Uri::parse(root).unwrap());
    }
    let app = mock_builder().build(mock_context(noop_assets())).expect("mock app");
    app.manage(state);
    let webview = WebviewWindowBuilder::new(&app, "main", WebviewUrl::default()).build().expect("mock window");
    let window = webview.as_ref().window();
    (app, window)
}

async fn soon<T>(what: &str, call: impl std::future::Future<Output = T>) -> T {
    tokio::time::timeout(WAIT, call).await.unwrap_or_else(|_| panic!("{what}: did not return"))
}

/// 手元の root・別のホストの root・WindowManager に無い窓からは、4 つの入口とも断り、接続を開かない。
#[tokio::test]
async fn ac133_7_a_host_that_is_not_open_in_the_window_is_refused_everywhere() {
    let mut probe = Probe::start().await;
    let other = format!("ssh://other@127.0.0.1:{}/home/other", probe.port);
    for root in [Some("file:///tmp"), Some(other.as_str()), None] {
        let (app, window) = app_with(root).await;
        let what = |entry: &str| format!("{entry} (root {root:?})");

        let frames = soon("frames", get_video_frame_index(probe.uri("a.mp4"), window.clone(), app.state::<AppState>())).await;
        assert!(frames.is_err(), "{}: refused", what("get_video_frame_index"));
        probe.expect_quiet(&what("get_video_frame_index")).await;

        let audio = soon("audio", extract_waveform_audio(probe.uri("a.mp4"), None, None, window.clone(), app.state::<AppState>())).await;
        assert!(audio.is_err(), "{}: refused", what("extract_waveform_audio"));
        probe.expect_quiet(&what("extract_waveform_audio")).await;

        let wav = soon("wav", analyze_wav_waveform(probe.uri("a.wav"), None, None, window.clone(), app.state::<AppState>())).await;
        assert!(wav.is_err(), "{}: refused", what("analyze_wav_waveform"));
        probe.expect_quiet(&what("analyze_wav_waveform")).await;

        let state = app.state::<AppState>();
        let loads = AssetLoads::new();
        for range in [None, Some("bytes=0-1023")] {
            let mut req = http::Request::builder().uri(probe.asset_url("a.pdf"));
            if let Some(range) = range {
                req = req.header("Range", range);
            }
            let notify = |_: AssetLoadProgress| {};
            let resp = soon("load", handle_asset_load(&state, &loads, "main", req.body(Vec::new()).unwrap(), &notify)).await;
            assert_eq!(resp.status().as_u16(), 403, "{}", what("handle_asset_load"));
            probe.expect_quiet(&what("handle_asset_load")).await;
        }
        assert_eq!(loads.running(), 0);
    }
}

/// 窓で開いているホストなら、今までどおり読みにいく(守りが断りすぎない)。
#[tokio::test]
async fn ac133_7_the_host_of_the_window_is_still_read() {
    let mut probe = Probe::start().await;
    let root = probe.uri("");
    let (app, window) = app_with(Some(&root)).await;

    let _ = soon("frames", get_video_frame_index(probe.uri("a.mp4"), window.clone(), app.state::<AppState>())).await;
    probe.expect_connection("get_video_frame_index").await;
    let _ = soon("audio", extract_waveform_audio(probe.uri("a.mp4"), None, None, window.clone(), app.state::<AppState>())).await;
    probe.expect_connection("extract_waveform_audio").await;

    let loads = AssetLoads::new();
    let req = http::Request::builder().uri(probe.asset_url("a.pdf")).body(Vec::new()).unwrap();
    let notify = |_: AssetLoadProgress| {};
    let resp = soon("load", handle_asset_load(&app.state::<AppState>(), &loads, "main", req, &notify)).await;
    assert_ne!(resp.status().as_u16(), 403);
    probe.expect_connection("handle_asset_load").await;
}

/// 手元のファイルは、窓に関わらず今までどおり(AC-133-12)。
#[tokio::test]
async fn ac133_12_local_files_are_read_as_before() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("notes.mp4");
    std::fs::write(&path, "this is not a movie at all").unwrap();
    let (app, window) = app_with(None).await;
    let frames = get_video_frame_index(format!("file://{}", path.display()), window, app.state::<AppState>()).await;
    assert!(matches!(frames, Ok(None)), "a local file that is not a movie has no frame index, as before");
}
