//! 要件133 ステージ2(周回B)の受け入れテスト — 波形とスペクトル(契約14)の読み取りのうち、接続の要らない部分。
//! 公開の形(関数の名前と署名)の全体は acceptance_req133c_sshd.rs の先頭(implementer はそれに従う)。
//!
//! 持ち場:
//! - 波形のための全体の読み取り(`?waveform=<id>`)を、再生の読み取り(`?load=<id>`)と見分ける・`lib.rs` までの配線(ソースの走査)
//! - AC-133-12: 手元のファイルでは、足した引数が答えを変えない
//!
//! ## 赤の源
//! `waveform_load_id` が無い・2 つの command の引数が足りないので、コンパイルで赤。

#![cfg(feature = "provider-ssh")]

use std::sync::{Arc, Mutex};

use tauri::ipc::{InvokeResponseBody, IpcResponse, Response};
use tauri::test::{mock_builder, mock_context, noop_assets};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

use vellis_lib::commands::asset_load::{asset_load_id, is_media_load, waveform_load_id};
use vellis_lib::commands::wav_waveform::analyze_wav_waveform;
use vellis_lib::commands::waveform::extract_waveform_audio;
use vellis_lib::commands::AppState;
use vellis_lib::fs::registry::FileProviderRegistry;
use vellis_lib::watch::hub::DocumentCoordinator;
use vellis_lib::window::manager::WindowManager;

/// 波形の読み取りは、版の query の後ろの `waveform=` で分かる。再生(`load=`)とは互いに混ざらない。
#[test]
fn contract14_a_waveform_read_is_told_apart_from_playback() {
    let file = "vellis-asset://ssh/alice@build-box:2222/srv/take.mp3";
    for (query, waveform, load) in [
        ("?waveform=w1", Some("w1"), None),
        ("?v=2&waveform=w1", Some("w1"), None),
        ("?v=2&load=m1", None, Some("m1")),
        ("?waveform=", None, None),
        ("?v=2", None, None),
        ("", None, None),
    ] {
        let url = format!("{file}{query}");
        assert_eq!(waveform_load_id(&url).as_deref(), waveform, "{url}");
        assert_eq!(asset_load_id(&url).as_deref(), load, "{url}");
    }
    // 名前の中の字面には引っかからない。
    assert_eq!(waveform_load_id("vellis-asset://ssh/alice@build-box/srv/waveform=w1.mp3"), None);
    let req = http::Request::builder().uri(format!("{file}?waveform=w1")).header("Range", "bytes=0-1").body(Vec::new()).unwrap();
    assert!(!is_media_load(&req), "not a player's request: nothing is read ahead for it");
}

/// 行コメントを外したソース。
fn source(rel: &str) -> String {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(rel);
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    text.lines().filter(|l| !l.trim_start().starts_with("//")).collect::<Vec<_>>().join("\n")
}

/// 配線: `waveform=` の付いた要求は `handle_waveform_load(` へ行く(行かないと、やめられず、再生と順番を争う)。
#[test]
fn contract14_the_waveform_request_reaches_its_handler() {
    let wired = format!("{}\n{}", source("src/lib.rs"), source("src/commands/asset_load.rs"));
    assert!(wired.matches("waveform_load_id(").count() >= 2, "waveform_load_id is defined and tells the requests apart");
    assert!(wired.matches("handle_waveform_load(").count() >= 2, "handle_waveform_load is defined and called");
}

fn raw(response: Result<Response, String>) -> Vec<u8> {
    match response.expect("the local file").body().expect("a body") {
        InvokeResponseBody::Raw(bytes) => bytes,
        InvokeResponseBody::Json(_) => panic!("raw bytes, not JSON"),
    }
}

/// 手元のファイルは今のまま: `{ uri }` だけで読め、`AssetLoads` の無いところでも動く。
#[tokio::test]
async fn ac133_12_local_files_are_analyzed_as_before() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("take.wav");
    let samples: Vec<u8> = (0..8000i32).flat_map(|i| ((i * 37 % 20_000 - 10_000) as i16).to_le_bytes()).collect();
    let mut wav = b"RIFF".to_vec();
    wav.extend_from_slice(&(36 + samples.len() as u32).to_le_bytes());
    wav.extend_from_slice(b"WAVEfmt \x10\0\0\0\x01\0\x01\0");
    wav.extend_from_slice(&8000u32.to_le_bytes());
    wav.extend_from_slice(&16_000u32.to_le_bytes());
    wav.extend_from_slice(b"\x02\0\x10\0data");
    wav.extend_from_slice(&(samples.len() as u32).to_le_bytes());
    wav.extend_from_slice(&samples);
    std::fs::write(&path, &wav).unwrap();

    let registry = Arc::new(FileProviderRegistry::new());
    let app = mock_builder().build(mock_context(noop_assets())).expect("mock app");
    app.manage(AppState {
        fs_registry: registry.clone(),
        coordinator: Arc::new(DocumentCoordinator::new(registry)),
        window_manager: Arc::new(tokio::sync::Mutex::new(WindowManager::new())),
        annotation_stores: Arc::new(Mutex::new(std::collections::HashMap::new())),
    });
    let webview = WebviewWindowBuilder::new(&app, "main", WebviewUrl::default()).build().expect("mock window");
    let window = webview.as_ref().window();
    let uri = format!("file://{}", path.display());

    let waveform = raw(analyze_wav_waveform(uri.clone(), None, None, window.clone(), app.state::<AppState>()).await);
    assert_eq!(waveform[..4], 1u32.to_le_bytes(), "one channel");
    assert_eq!(waveform[24..32], 1f64.to_le_bytes(), "one second");
    let spectrum = raw(extract_waveform_audio(uri, None, None, window, app.state::<AppState>()).await);
    assert!(spectrum.starts_with(b"RIFF"), "a wav for the spectrum");
}
