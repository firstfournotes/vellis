//! 要件#22 追補b の受け入れテスト(docs/requirements/req-22.md・Issue #762)— Rust 層
//!
//! 「ローカルの root で開いている文書の**親(先祖)のフォルダ**が名前の変更・別の場所へ移動・
//!  Finder の『ゴミ箱に入れる』(同じボリュームの中の rename)・`rm -r` で無くなったときも、
//!  ファイル自身が無くなったときと同じ `file_removed { uri }` で知らせる」
//!
//! 背景: 追補a(#759・acceptance_req22a.rs)でファイル自身の rename・移動・ゴミ箱は直った。
//! しかし hub はファイルのパスだけを監視しており、macOS の FSEvents は先祖のフォルダの
//! rename をそのフォルダのパスの 1 件として届けるだけで、中のファイルのパスには何も届けない。
//! そのため `announce_gone` に入る契機が無く、文書が閉じず、消えたことの帯(要件#48 追補g)も出ない。
//!
//! ## 契約(本ファイルの判定点)
//!
//! 1. 親フォルダが rename(同じボリュームの別の場所へ)されたら、元の uri で `file_removed`
//!    (テキスト=`subscribe`・バイナリ=`subscribe_binary` の両方)
//! 2. 祖父母(さらに上)のフォルダの rename でも同じ
//! 3. 親フォルダが `remove_dir_all`(`rm -r`)で消えても同じ
//! 4. 関係のないフォルダ(隣のフォルダ)の rename では `file_removed` も `file_changed` も出ず、
//!    監視はそのまま生きている(続けて書き換えると `file_changed` が届く)
//! 5. 1 回の親フォルダの rename で `file_removed` はちょうど 1 回。無くなったパスを読み直して
//!    `file_changed` を出さない(追補a 契約3 と同じ)
//!
//! 判定は実装の形(親フォルダの監視・stat し直し・FSEvents の root の監視など)に縛られない。
//! 本物の `DocumentCoordinator` と本物の notify(FSEvents)を mock app で動かし、hub が app へ
//! emit するイベントだけを観測する(`acceptance_req22a.rs` と同じ道具立て)。
//!
//! 「届く」は期限つきで待つ(`ARRIVAL_TIMEOUT`=追補a と同じ 5 秒)。「出ない」「1 回だけ」は
//! 操作のあと一定の窓(`QUIET_WINDOW`)を待って数える。
//!
//! 契約との対応:
//! - 1: `rename_parent_dir_emits_file_removed_for_text_document`・
//!      `rename_parent_dir_emits_file_removed_for_binary_document`
//! - 2: `rename_grandparent_dir_emits_file_removed`
//! - 3: `remove_parent_dir_tree_emits_file_removed`
//! - 4: `rename_unrelated_sibling_dir_emits_nothing_and_watch_stays_alive`
//! - 5: `one_parent_rename_emits_file_removed_exactly_once_without_file_changed`
//!
//! ## 判断の記録(test-writer 2026-12-01)
//! - 「ゴミ箱に入れる」は同じボリュームの中の rename なので、TempDir の中の別のフォルダ
//!   (`trash/`)へ `std::fs::rename` で移して模す(追補a と同じ読み替え。実際のゴミ箱へは入れない)
//! - 契約 3(`rm -r`)は、ファイル自身の unlink が FSEvents で届くので今でも緑の見込み。
//!   親フォルダの検知を足したときに後退しないための守りとして置く
//! - 契約 4 に「監視が生きている」(続けて書き換えると `file_changed`)を足した。先祖の監視を
//!   足す実装が、無関係なフォルダの出来事で文書の監視を壊していないことを外から見るため

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tauri::test::MockRuntime;
use tauri::Listener;
use tempfile::TempDir;

use vellis_lib::fs::registry::FileProviderRegistry;
use vellis_lib::fs::uri::Uri;
use vellis_lib::watch::hub::{DocumentCoordinator, WindowId};

// ---------------------------------------------------------------------------
// Helpers(acceptance_req22a.rs と同じ流儀。共有 helper モジュールが無いので写す)
// ---------------------------------------------------------------------------

/// 「届く」の上限(FSEvents の遅延込み。acceptance_req22a.rs と同じ)。
const ARRIVAL_TIMEOUT: Duration = Duration::from_secs(5);

/// 「出ない」「1 回だけ」を数える窓(acceptance_req22a.rs と同じ)。
const QUIET_WINDOW: Duration = Duration::from_secs(2);

fn make_coordinator() -> Arc<DocumentCoordinator<MockRuntime>> {
    Arc::new(DocumentCoordinator::new(Arc::new(FileProviderRegistry::new())))
}

/// 既存テストと同じ作り方(canonicalize しない)。macOS の一時ディレクトリは
/// `/var/...` と `/private/var/...` の両方の名前を持つので、uri の比較は常に
/// `make_uri(&path).canonical()` 同士で行う。
fn make_uri(path: &std::path::Path) -> Uri {
    Uri {
        scheme: "file".into(),
        authority: None,
        path: path.to_path_buf(),
        raw: format!("file://{}", path.display()),
    }
}

/// PNG マジックナンバー+不正 UTF-8 バイト列(`read_text` に通すと必ず失敗する中身)。
const PNG_LIKE_BYTES: &[u8] = &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0xFF, 0xFE, 0x00];

const TEXT_V1: &str = "# v1\n\nbefore\n";
const TEXT_V2: &str = "# v2\n\nafter the sibling moved\n";

/// 指定イベントを捕捉するリスナーを張る。App 本体はイベント配送に
/// 生きている必要があるので、呼び出し側が保持する。
fn capture_events(
    app: &tauri::App<MockRuntime>,
    event_name: &str,
) -> Arc<Mutex<Vec<serde_json::Value>>> {
    let events: Arc<Mutex<Vec<serde_json::Value>>> = Arc::new(Mutex::new(Vec::new()));
    let sink = Arc::clone(&events);
    app.listen_any(event_name.to_string(), move |event| {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(event.payload()) {
            sink.lock().unwrap().push(v);
        }
    });
    events
}

/// 述語を満たすイベントが届くまで待つ(notify は非同期なのでポーリング)。
async fn wait_for_event(
    events: &Arc<Mutex<Vec<serde_json::Value>>>,
    pred: impl Fn(&serde_json::Value) -> bool,
    timeout: Duration,
) -> Option<serde_json::Value> {
    let deadline = Instant::now() + timeout;
    loop {
        if let Some(found) = events.lock().unwrap().iter().find(|v| pred(v)).cloned() {
            return Some(found);
        }
        if Instant::now() >= deadline {
            return None;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

/// `canonical` を uri に持つイベントの数。
fn count_for(events: &Arc<Mutex<Vec<serde_json::Value>>>, canonical: &str) -> usize {
    events
        .lock()
        .unwrap()
        .iter()
        .filter(|v| v["uri"].as_str() == Some(canonical))
        .count()
}

/// 「出ない」「1 回だけ」を数えるための待ち。
async fn quiet_window() {
    tokio::time::sleep(QUIET_WINDOW).await;
}

/// 試験用の木: `<tmp>/root/docs/<file>` と、ゴミ箱の代わりの `<tmp>/trash/`。
/// 返すのは (root, docs, file_path)。
fn make_tree(tmp: &TempDir, file_name: &str, bytes: &[u8]) -> (std::path::PathBuf, std::path::PathBuf, std::path::PathBuf) {
    let root = tmp.path().join("root");
    let docs = root.join("docs");
    std::fs::create_dir_all(&docs).unwrap();
    std::fs::create_dir_all(tmp.path().join("trash")).unwrap();
    let file_path = docs.join(file_name);
    std::fs::write(&file_path, bytes).unwrap();
    (root, docs, file_path)
}

// ---------------------------------------------------------------------------
// 契約 1: 親フォルダの rename(別の場所へ=ゴミ箱に入れると同じ)→ file_removed
// ---------------------------------------------------------------------------

/// (1-text) テキストの文書を `subscribe` で開き、その親フォルダを別のフォルダ(ゴミ箱の代わり)へ
///          rename で移すと、元の uri で `file_removed` が届く(数秒以内)。
#[tokio::test]
async fn rename_parent_dir_emits_file_removed_for_text_document() {
    let tmp = TempDir::new().unwrap();
    let (_root, docs, doc_path) = make_tree(&tmp, "doc.md", TEXT_V1.as_bytes());

    let coord = make_coordinator();
    let app = tauri::test::mock_app();
    let removed_events = capture_events(&app, "file_removed");
    let uri = make_uri(&doc_path);
    let canonical = uri.canonical();

    let _sub = coord
        .subscribe(uri.clone(), WindowId("win-1".into()), app.handle().clone())
        .await
        .expect("subscribing an existing text document must succeed");

    std::fs::rename(&docs, tmp.path().join("trash").join("docs")).unwrap();

    let payload = wait_for_event(
        &removed_events,
        |v| v["uri"].as_str() == Some(canonical.as_str()),
        ARRIVAL_TIMEOUT,
    )
    .await
    .expect(
        "moving the PARENT folder of a watched text document (Finder's Move to Trash is the \
         same same-volume rename) must broadcast file_removed with the document's original \
         uri — FSEvents reports the folder's path only, so the watch must notice the \
         document's path is gone (Issue #762)",
    );
    assert_eq!(payload["uri"].as_str(), Some(canonical.as_str()));
}

/// (1-binary) ラスタ画像を `subscribe_binary` で開いて親フォルダを移しても同じ `file_removed`。
#[tokio::test]
async fn rename_parent_dir_emits_file_removed_for_binary_document() {
    let tmp = TempDir::new().unwrap();
    let (_root, docs, img_path) = make_tree(&tmp, "photo.png", PNG_LIKE_BYTES);

    let coord = make_coordinator();
    let app = tauri::test::mock_app();
    let removed_events = capture_events(&app, "file_removed");
    let binary_events = capture_events(&app, "binary_file_changed");
    let uri = make_uri(&img_path);
    let canonical = uri.canonical();

    let _sub = coord
        .subscribe_binary(uri.clone(), WindowId("win-1".into()), app.handle().clone())
        .await
        .expect("subscribing an existing raster image must succeed");

    std::fs::rename(&docs, tmp.path().join("trash").join("docs")).unwrap();

    let payload = wait_for_event(
        &removed_events,
        |v| v["uri"].as_str() == Some(canonical.as_str()),
        ARRIVAL_TIMEOUT,
    )
    .await
    .expect(
        "moving the PARENT folder of a watched raster image must broadcast file_removed with \
         the image's original uri (the same event unlink produces, so the existing close \
         wiring applies)",
    );
    assert_eq!(payload["uri"].as_str(), Some(canonical.as_str()));

    quiet_window().await;
    assert_eq!(
        count_for(&binary_events, &canonical),
        0,
        "after the parent moved, the hub must not announce binary_file_changed for the \
         vanished path"
    );
}

// ---------------------------------------------------------------------------
// 契約 2: 祖父母のフォルダの rename でも file_removed
// ---------------------------------------------------------------------------

/// (2) 親の親(`root/`)を rename しても、元の uri で `file_removed` が届く。
#[tokio::test]
async fn rename_grandparent_dir_emits_file_removed() {
    let tmp = TempDir::new().unwrap();
    let (root, _docs, doc_path) = make_tree(&tmp, "doc.md", TEXT_V1.as_bytes());

    let coord = make_coordinator();
    let app = tauri::test::mock_app();
    let removed_events = capture_events(&app, "file_removed");
    let uri = make_uri(&doc_path);
    let canonical = uri.canonical();

    let _sub = coord
        .subscribe(uri.clone(), WindowId("win-1".into()), app.handle().clone())
        .await
        .expect("subscribing an existing text document must succeed");

    std::fs::rename(&root, tmp.path().join("root-renamed")).unwrap();

    let payload = wait_for_event(
        &removed_events,
        |v| v["uri"].as_str() == Some(canonical.as_str()),
        ARRIVAL_TIMEOUT,
    )
    .await
    .expect(
        "renaming the GRANDPARENT folder of a watched text document must broadcast \
         file_removed with the document's original uri — any ancestor leaving its path \
         takes the document's path away (Issue #762)",
    );
    assert_eq!(payload["uri"].as_str(), Some(canonical.as_str()));
}

// ---------------------------------------------------------------------------
// 契約 3: 親フォルダの削除(rm -r)でも file_removed
// ---------------------------------------------------------------------------

/// (3) 親フォルダを `remove_dir_all` で消しても、元の uri で `file_removed` が届く。
#[tokio::test]
async fn remove_parent_dir_tree_emits_file_removed() {
    let tmp = TempDir::new().unwrap();
    let (_root, docs, doc_path) = make_tree(&tmp, "doc.md", TEXT_V1.as_bytes());

    let coord = make_coordinator();
    let app = tauri::test::mock_app();
    let removed_events = capture_events(&app, "file_removed");
    let uri = make_uri(&doc_path);
    let canonical = uri.canonical();

    let _sub = coord
        .subscribe(uri.clone(), WindowId("win-1".into()), app.handle().clone())
        .await
        .expect("subscribing an existing text document must succeed");

    std::fs::remove_dir_all(&docs).unwrap();

    let payload = wait_for_event(
        &removed_events,
        |v| v["uri"].as_str() == Some(canonical.as_str()),
        ARRIVAL_TIMEOUT,
    )
    .await
    .expect(
        "deleting the PARENT folder tree (rm -r) of a watched text document must broadcast \
         file_removed with the document's original uri",
    );
    assert_eq!(payload["uri"].as_str(), Some(canonical.as_str()));
}

// ---------------------------------------------------------------------------
// 契約 4: 関係のないフォルダの rename では知らせない・監視は生きている
// ---------------------------------------------------------------------------

/// (4) 隣のフォルダ(`root/other/`)を rename しても、文書には `file_removed` も `file_changed` も
///     出ない。そのあと文書を書き換えると `file_changed` が届く(監視は壊れていない)。
#[tokio::test]
async fn rename_unrelated_sibling_dir_emits_nothing_and_watch_stays_alive() {
    let tmp = TempDir::new().unwrap();
    let (root, _docs, doc_path) = make_tree(&tmp, "doc.md", TEXT_V1.as_bytes());
    let other = root.join("other");
    std::fs::create_dir(&other).unwrap();
    std::fs::write(other.join("bystander.md"), "# bystander\n").unwrap();

    let coord = make_coordinator();
    let app = tauri::test::mock_app();
    let removed_events = capture_events(&app, "file_removed");
    let changed_events = capture_events(&app, "file_changed");
    let uri = make_uri(&doc_path);
    let canonical = uri.canonical();

    let _sub = coord
        .subscribe(uri.clone(), WindowId("win-1".into()), app.handle().clone())
        .await
        .expect("subscribing an existing text document must succeed");

    std::fs::rename(&other, tmp.path().join("trash").join("other")).unwrap();

    quiet_window().await;
    assert_eq!(
        count_for(&removed_events, &canonical),
        0,
        "moving an UNRELATED sibling folder must not announce the watched document as removed"
    );
    assert_eq!(
        count_for(&changed_events, &canonical),
        0,
        "moving an unrelated sibling folder must not announce file_changed for the watched \
         document either"
    );

    std::fs::write(&doc_path, TEXT_V2).unwrap();
    let payload = wait_for_event(
        &changed_events,
        |v| {
            v["uri"].as_str() == Some(canonical.as_str()) && v["content"].as_str() == Some(TEXT_V2)
        },
        ARRIVAL_TIMEOUT,
    )
    .await
    .expect(
        "after an unrelated sibling folder moved, the document's watch must still be alive: \
         a write to the document must broadcast file_changed with the new content",
    );
    assert_eq!(payload["content"].as_str(), Some(TEXT_V2));
    assert_eq!(
        count_for(&removed_events, &canonical),
        0,
        "the document never left its path, so file_removed must never have been announced"
    );
}

// ---------------------------------------------------------------------------
// 契約 5: 1 回の親フォルダの rename で file_removed はちょうど 1 回・file_changed は出ない
// ---------------------------------------------------------------------------

/// (5) 親フォルダの 1 回の rename で `file_removed` はちょうど 1 回。無くなったパスを読み直して
///     `file_changed` を出さない(追補a 契約3 と同じ約束)。
#[tokio::test]
async fn one_parent_rename_emits_file_removed_exactly_once_without_file_changed() {
    let tmp = TempDir::new().unwrap();
    let (_root, docs, doc_path) = make_tree(&tmp, "doc.md", TEXT_V1.as_bytes());

    let coord = make_coordinator();
    let app = tauri::test::mock_app();
    let removed_events = capture_events(&app, "file_removed");
    let changed_events = capture_events(&app, "file_changed");
    let uri = make_uri(&doc_path);
    let canonical = uri.canonical();

    let _sub = coord
        .subscribe(uri.clone(), WindowId("win-1".into()), app.handle().clone())
        .await
        .expect("subscribing an existing text document must succeed");

    std::fs::rename(&docs, tmp.path().join("trash").join("docs")).unwrap();

    wait_for_event(
        &removed_events,
        |v| v["uri"].as_str() == Some(canonical.as_str()),
        ARRIVAL_TIMEOUT,
    )
    .await
    .expect("one move of the parent folder must broadcast file_removed for the document");

    quiet_window().await;
    assert_eq!(
        count_for(&removed_events, &canonical),
        1,
        "one move of the parent folder must produce exactly one file_removed — the follow-up \
         notify events for the same move must not repeat it"
    );
    assert_eq!(
        count_for(&changed_events, &canonical),
        0,
        "after the parent moved, the hub must not re-read the vanished path and emit file_changed"
    );
}
