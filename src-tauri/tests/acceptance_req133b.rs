//! 要件133 ステージ2(周回A)の受け入れテスト — 動画・音声の読み取りのうち、接続の要らない部分。
//! 公開の形(関数の名前と署名)の全体は acceptance_req133b_sshd.rs の先頭(implementer はそれに従う)。
//!
//! 持ち場:
//! - AC-133-8・11 の口: どの要求を「動画・音声の読み取り」として扱うか(`is_media_load`)・知らせの payload の形・`lib.rs` までの配線(ソースの走査)
//!
//! 依存・capability・CSP が変わらないこと(AC-133-12)は acceptance_req102.rs の `ac102_15_*` が見ている。ここでは重ねない。
//!
//! ## 赤の源
//! `is_media_load`・`AssetLoadState`・`ASSET_LOAD_STATE_EVENT` が無いので、コンパイルで赤。

#![cfg(feature = "provider-ssh")]

use vellis_lib::commands::asset_load::{is_media_load, AssetLoadPhase, AssetLoadState, ASSET_LOAD_STATE_EVENT};

fn request(url: &str, range: Option<&str>) -> http::Request<Vec<u8>> {
    let mut req = http::Request::builder().method(http::Method::GET).uri(url);
    if let Some(range) = range {
        req = req.header("Range", range);
    }
    req.body(Vec::new()).unwrap()
}

/// ssh の動画・音声への、`load` と `Range` の付いた要求だけ。拡張子の大文字・版の query・%XX の名前も。
#[test]
fn ac133_11_ranged_requests_for_remote_media_are_media_loads() {
    let ssh = "vellis-asset://ssh/alice@build-box:2222/srv";
    for name in ["clip.mp4", "clip.mov", "clip.webm", "take.wav", "take.mp3", "take.m4a", "CLIP.MP4", "%E5%8B%95%E7%94%BB%201.mp4"] {
        let url = format!("{ssh}/{name}?v=2&load=m1");
        assert!(is_media_load(&request(&url, Some("bytes=0-1"))), "{name}");
        // Range の無い要求は全体の読み取り(量を知らせる handle_asset_load のまま。webm を全体で読むときに使う)。
        assert!(!is_media_load(&request(&url, None)), "{name} without Range");
        assert!(!is_media_load(&request(&format!("{ssh}/{name}?v=2"), Some("bytes=0-1"))), "{name} without a load id");
        assert!(!is_media_load(&request(&format!("vellis-asset://local/srv/{name}?load=m1"), Some("bytes=0-1"))), "{name} on this machine");
    }
    for name in ["paper.pdf", "photo.png", "part.stl", "notes.md", "mp4"] {
        assert!(!is_media_load(&request(&format!("{ssh}/{name}?load=m1"), Some("bytes=0-1023"))), "{name}");
    }
}

/// 画面が読む名前(src/lib/asset-load.ts の `AssetLoadState`)。
#[test]
fn ac133_11_the_state_payload_has_the_names_the_page_reads() {
    let json = |state, reason: Option<&str>| {
        serde_json::to_value(AssetLoadState { load: "m1".into(), state, reason: reason.map(str::to_string) }).unwrap()
    };
    assert_eq!(json(AssetLoadPhase::Waiting, None), serde_json::json!({ "load": "m1", "state": "waiting", "reason": null }));
    assert_eq!(json(AssetLoadPhase::Ready, None), serde_json::json!({ "load": "m1", "state": "ready", "reason": null }));
    assert_eq!(
        json(AssetLoadPhase::Failed, Some("The connection was lost.")),
        serde_json::json!({ "load": "m1", "state": "failed", "reason": "The connection was lost." })
    );
    assert_eq!(ASSET_LOAD_STATE_EVENT, "asset_load_state");
}

/// 行コメントを外したソース。
fn source(rel: &str) -> String {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(rel);
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    text.lines().filter(|l| !l.trim_start().starts_with("//")).collect::<Vec<_>>().join("\n")
}

/// 配線: `load` の付いた要求のうち動画・音声は `handle_media_load(` へ、知らせは呼んだ窓だけへ(`emit_to`)。
#[test]
fn ac133_11_the_state_goes_to_the_calling_window() {
    let wired = format!("{}\n{}", source("src/lib.rs"), source("src/commands/asset_load.rs"));
    assert!(wired.matches("is_media_load(").count() >= 2, "is_media_load is defined and tells the requests apart");
    assert!(wired.matches("handle_media_load(").count() >= 2, "handle_media_load is defined and called");
    let at = wired.find("ASSET_LOAD_STATE_EVENT,").expect("the state is emitted");
    let before: Vec<&str> = wired[..at].lines().rev().take(4).collect();
    let call = before.join("\n");
    assert!(call.contains("emit_to("), "to the calling window only: {call}");
}
