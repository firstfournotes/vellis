//! 要件133 ステージ1 の受け入れテスト(docs/requirements/req-133.md)— ssh の範囲の読み取りの土台のうち、接続の要らない部分。
//!
//! 持ち場:
//! - AC-133-2(契約2): 往復 50 ミリ秒の遅れを入れた偽の接続で、1MiB の読み取りと、離れた 5000 個の小さな範囲の読み取りが、答えを待たずに
//!   続きの要求を送る。判定は**同時に送られている要求の数**。上限(合計 1MiB・小さな範囲は 64 個)も見る
//! - AC-133-3 の控えの部分(契約3): 鍵= URI・大きさ・更新時刻。合計の上限を超えず、古いものから捨てる
//! - AC-133-4 の「やめる」のうち偽の接続で見えるところ(契約5): 読み取りの future を捨てると、続きの要求が出ない
//! - 契約5・7・9 の画面との受け渡しの口の名前と、`lib.rs` の配線(ソースの走査)
//! - 契約10: 足すモジュールが、書き込み・コマンドの実行をしない(ソースの走査)
//!
//! 本物の sftp(テスト用の sshd)で見るもの= acceptance_req133_sshd.rs。窓で開いていないホストを断る(AC-133-7)= acceptance_req133_hosts.rs。
//!
//! ## 確定契約(公開の形。implementer はこれに従う)
//!
//! ```ignore
//! // src-tauri/src/fs/mod.rs
//! #[cfg(feature = "provider-ssh")]
//! pub mod ssh_read;
//! pub mod read_cache;
//!
//! // src-tauri/src/fs/ssh_read.rs — 開いてあるリモートのファイル 1 つに、要求をまとめて送る読み方(契約2)
//! /// 開いてあるファイルへの 1 つの要求。偽の接続に差し替えられる境目。本物は RawSftpSession の read(handle, offset, len)。
//! /// 答えは `len` より短くてよい(続きは呼ぶ側が求める)。空の答え= ファイルの末尾(sftp の Status Eof は空の答えに写す)。
//! #[async_trait]
//! pub trait OpenFile: Send + Sync {
//!     async fn read_at(&self, offset: u64, len: u32) -> Result<Vec<u8>, OpError>;
//! }
//! /// `[start, start + len)` を読む。末尾を越えた分は返さない。`on_bytes(n)` は答えが届くたびに、その答えの大きさで呼ぶ。
//! /// future を捨てれば、続きの要求は出ない。1 つでも失敗したら、その失敗を返して続きの要求を出さない。
//! pub async fn read_span(file: &dyn OpenFile, start: u64, len: u64, on_bytes: &(dyn Fn(u64) + Send + Sync)) -> Result<Vec<u8>, OpError>;
//! /// `(start, len)` の並びを読み、同じ並びで返す(順でない・重なる・空の範囲も可)。
//! pub async fn read_spans(file: &dyn OpenFile, spans: &[(u64, u64)]) -> Result<Vec<Vec<u8>>, OpError>;
//!
//! // src-tauri/src/fs/read_cache.rs — 読んだところの控え(契約3)。中で排他し、`&self` で使う
//! pub const READ_CACHE_MAX_BYTES: usize = 128 * 1024 * 1024;
//! #[derive(Clone, Debug, PartialEq, Eq, Hash)]
//! pub struct FileVersion { pub uri: String, pub size: u64, pub modified: Option<i64> }
//! impl ReadCache {
//!     pub fn new() -> Self;                                     // 上限 READ_CACHE_MAX_BYTES
//!     pub fn with_max_bytes(max: usize) -> Self;
//!     pub fn get(&self, file: &FileVersion, block: u64) -> Option<Arc<Vec<u8>>>;
//!     pub fn put(&self, file: &FileVersion, block: u64, bytes: Arc<Vec<u8>>);   // 同じ URI の古い版の塊は、ここで捨てる
//!     pub fn held_bytes(&self) -> usize;
//! }
//!
//! // src-tauri/src/fs/ssh.rs — SshProvider
//! //   FileProvider::read_range の上書き(trait の fn の集合は変えない= acceptance_req55.rs の 28)
//! pub async fn read_ranges(&self, uri: &Uri, ranges: &[(u64, u64)]) -> Result<Vec<Vec<u8>>, FsError>;   // 1 つのファイルは開いたまま
//! pub fn read_cache(&self) -> &ReadCache;
//!
//! // src-tauri/src/commands/asset_load.rs(新規)— 量の表示・失敗の理由・やめる(契約5・7・9)
//! pub const ASSET_LOAD_PROGRESS_EVENT: &str = "asset_load_progress";   // Rust → 呼んだ窓(emit_to)
//! pub const ASSET_LOAD_STOP_EVENT: &str = "asset_load_stop";           // 画面 → Rust(getCurrentWindow().emit。payload { label, load })
//! #[derive(Clone, Debug, PartialEq, serde::Serialize)]
//! pub struct AssetLoadProgress { pub load: String, pub read: u64, pub total: Option<u64>, pub error: Option<String> }
//! /// `vellis-asset://…?…&load=<id>` の id(画面が iframe ごとに付ける)。無い・空なら None。
//! pub fn asset_load_id(url: &str) -> Option<String>;
//! #[derive(Default)] pub struct AssetLoads;                            // 読み取り中のもの(tauri の managed state)
//! impl AssetLoads {
//!     pub fn new() -> Self;
//!     pub fn stop(&self, label: &str, load: &str) -> bool;             // その窓のその読み取りをやめる。無ければ false
//!     pub fn stop_window(&self, label: &str);                          // 窓が閉じた
//!     pub fn running(&self) -> usize;
//! }
//! /// `load` の付いた要求。守りは handle_asset_for_window と同じ。応答も同じ。違いは、ssh の全体の読み取りの量と失敗の理由を `notify` に渡すことと、
//! /// `AssetLoads::stop` でやめられること。登録は最初の await の前にする(接続を開いている間もやめられる)。
//! pub async fn handle_asset_load(
//!     state: &AppState, loads: &AssetLoads, label: &str, req: http::Request<Vec<u8>>,
//!     notify: &(dyn Fn(AssetLoadProgress) + Send + Sync),
//! ) -> http::Response<Vec<u8>>;
//!
//! // src-tauri/src/lib.rs
//! //   vellis-asset のハンドラ: asset_load_id が Some なら handle_asset_load(…)・None なら今までどおり handle_asset_for_window(…)
//! //   ASSET_LOAD_STOP_EVENT を listen して stop(label, load)。WindowEvent::Destroyed で stop_window(label)
//! ```
//!
//! ## 赤の源
//! `vellis_lib::fs::ssh_read`・`vellis_lib::fs::read_cache`・`vellis_lib::commands::asset_load` が無いので、コンパイルで赤。
//!
//! ## 判断の記録(test-writer 2026-12-24)
//! - やめる知らせは、新しい command でなく画面からの event にした。`generate_handler!` の一覧を固定するテストが 20 を超え、要件74・91・116 も
//!   同じ理由で event を使っている(`getCurrentWindow().emit` → `app.listen`)。`core:default` に emit は入っているので capability は変わらない
//! - `retain_documents` に相乗りしない。タブを裏に回す(要件92 契約14 の 2= 表でない間は読み込まない)・変更で出し直す・Try Again では
//!   URI の集合が変わらず、やめられないため
//! - `FileProvider` に fn を足さない(acceptance_req55.rs の 28 が集合を固定している)。離れた範囲の読み取りは `SshProvider` に置く
//!   (型の付いた口は `FileProviderRegistry::ssh()` がある)

#![cfg(feature = "provider-ssh")]

use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;

use vellis_lib::commands::asset_load::{
    asset_load_id, AssetLoadProgress, AssetLoads, ASSET_LOAD_PROGRESS_EVENT, ASSET_LOAD_STOP_EVENT,
};
use vellis_lib::errors::FsError;
use vellis_lib::fs::read_cache::{FileVersion, ReadCache, READ_CACHE_MAX_BYTES};
use vellis_lib::fs::ssh_pool::OpError;
use vellis_lib::fs::ssh_read::{read_span, read_spans, OpenFile};

const MIB: u64 = 1024 * 1024;

/// 偽の接続の往復の遅れ(AC-133-2)。
const ROUND_TRIP: Duration = Duration::from_millis(50);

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
// 偽の接続: 要求 1 つに往復 1 回ぶん待って答える。同時に送られている要求の数と量を控える
// ---------------------------------------------------------------------------

struct FakeFile {
    size: u64,
    round_trip: Duration,
    /// 1 つの答えの上限(OpenSSH は 261120)。
    answer_max: u64,
    /// この番号(1 から)の要求に失敗を返す。
    fail_on: Option<usize>,
    /// 要求の番号ごとに遅れを変える(答えが順でなく届く)。
    uneven: bool,
    requests: AtomicUsize,
    asked_bytes: AtomicU64,
    in_flight: AtomicUsize,
    in_flight_bytes: AtomicU64,
    max_in_flight: AtomicUsize,
    max_in_flight_bytes: AtomicU64,
}

impl FakeFile {
    fn new(size: u64) -> FakeFile {
        FakeFile {
            size,
            round_trip: ROUND_TRIP,
            answer_max: 261_120,
            fail_on: None,
            uneven: false,
            requests: AtomicUsize::new(0),
            asked_bytes: AtomicU64::new(0),
            in_flight: AtomicUsize::new(0),
            in_flight_bytes: AtomicU64::new(0),
            max_in_flight: AtomicUsize::new(0),
            max_in_flight_bytes: AtomicU64::new(0),
        }
    }
    fn requests(&self) -> usize {
        self.requests.load(Ordering::SeqCst)
    }
    fn max_in_flight(&self) -> usize {
        self.max_in_flight.load(Ordering::SeqCst)
    }
    fn max_in_flight_bytes(&self) -> u64 {
        self.max_in_flight_bytes.load(Ordering::SeqCst)
    }
    fn asked_bytes(&self) -> u64 {
        self.asked_bytes.load(Ordering::SeqCst)
    }
}

/// 要求が送られている間だけ数える(future が捨てられても戻す)。
struct InFlight<'a> {
    file: &'a FakeFile,
    len: u64,
}

impl<'a> InFlight<'a> {
    fn new(file: &'a FakeFile, len: u64) -> InFlight<'a> {
        let count = file.in_flight.fetch_add(1, Ordering::SeqCst) + 1;
        let bytes = file.in_flight_bytes.fetch_add(len, Ordering::SeqCst) + len;
        file.max_in_flight.fetch_max(count, Ordering::SeqCst);
        file.max_in_flight_bytes.fetch_max(bytes, Ordering::SeqCst);
        InFlight { file, len }
    }
}

impl Drop for InFlight<'_> {
    fn drop(&mut self) {
        self.file.in_flight.fetch_sub(1, Ordering::SeqCst);
        self.file.in_flight_bytes.fetch_sub(self.len, Ordering::SeqCst);
    }
}

#[async_trait]
impl OpenFile for FakeFile {
    async fn read_at(&self, offset: u64, len: u32) -> Result<Vec<u8>, OpError> {
        let n = self.requests.fetch_add(1, Ordering::SeqCst) + 1;
        self.asked_bytes.fetch_add(u64::from(len), Ordering::SeqCst);
        let _in_flight = InFlight::new(self, u64::from(len));
        let wait = if self.uneven { self.round_trip * (1 + (n as u32 * 7) % 5) / 3 } else { self.round_trip };
        tokio::time::sleep(wait).await;
        if self.fail_on == Some(n) {
            return Err(OpError::Failed(FsError::PermissionDenied("the fake refused".to_string())));
        }
        let end = offset.saturating_add(u64::from(len).min(self.answer_max)).min(self.size);
        if offset >= end {
            return Ok(Vec::new());
        }
        Ok(content(offset, (end - offset) as usize))
    }
}

fn ignore_bytes(_: u64) {}

// ---------------------------------------------------------------------------
// AC-133-2 — 1 つの範囲
// ---------------------------------------------------------------------------

/// 1MiB の読み取りは、答えを待たずに続きの要求を送る(1 つずつ待つ読み方なら、同時に送られている要求は 1)。
#[tokio::test]
async fn ac133_2_one_mebibyte_is_asked_for_in_parallel() {
    let file = FakeFile::new(64 * MIB);
    let start = 10 * MIB + 123;
    let got = read_span(&file, start, MIB, &ignore_bytes).await.expect("read");
    assert!(got == content(start, MIB as usize), "the bytes of the range ({} bytes)", got.len());
    assert!(file.max_in_flight() >= 4, "requests in flight together: {} (one at a time is 1)", file.max_in_flight());
    assert!(file.max_in_flight_bytes() <= MIB, "no more than 1 MiB is asked for at a time: {}", file.max_in_flight_bytes());
}

/// 大きな範囲でも、同時に送る量は 1MiB まで(契約2「上限を置く」)。求めた分より多くは求めない。
#[tokio::test]
async fn ac133_2_a_large_read_keeps_the_ceiling() {
    let file = FakeFile::new(64 * MIB);
    let got = read_span(&file, 0, 16 * MIB, &ignore_bytes).await.expect("read");
    assert!(got == content(0, 16 * MIB as usize), "the bytes of the range");
    assert!(file.max_in_flight() >= 4, "requests in flight together: {}", file.max_in_flight());
    assert!(file.max_in_flight_bytes() <= MIB, "no more than 1 MiB is asked for at a time: {}", file.max_in_flight_bytes());
    assert!(file.asked_bytes() <= 17 * MIB, "asked for {} bytes for a 16 MiB range", file.asked_bytes());
}

/// 答えが短くても(サーバーの上限)、順でなく届いても、中身は正しい。`on_bytes` の合計は返した量。
#[tokio::test]
async fn ac133_2_short_and_out_of_order_answers_still_give_the_right_bytes() {
    let mut file = FakeFile::new(20 * MIB);
    file.answer_max = 50_001;
    file.uneven = true;
    file.round_trip = Duration::from_millis(6);
    let counted = AtomicU64::new(0);
    let on_bytes = |n: u64| {
        counted.fetch_add(n, Ordering::SeqCst);
    };
    let got = read_span(&file, 777, 3 * MIB, &on_bytes).await.expect("read");
    assert!(got == content(777, 3 * MIB as usize), "the bytes of the range ({} bytes)", got.len());
    assert_eq!(counted.load(Ordering::SeqCst), 3 * MIB, "on_bytes adds up to what came back");
}

/// 末尾を越えた分は返さない・末尾から先と空の範囲は空(エラーにしない)。
#[tokio::test]
async fn ac133_2_reading_past_the_end_is_not_an_error() {
    let mut file = FakeFile::new(3 * MIB + 5);
    file.round_trip = Duration::from_millis(2);
    let got = read_span(&file, 2 * MIB, 10 * MIB, &ignore_bytes).await.expect("past the end");
    assert!(got == content(2 * MIB, MIB as usize + 5), "what is left ({} bytes)", got.len());
    assert!(read_span(&file, 3 * MIB + 5, 10, &ignore_bytes).await.expect("at the end").is_empty());
    assert!(read_span(&file, u64::MAX - 1, 10, &ignore_bytes).await.expect("far past the end").is_empty());
    assert!(read_span(&file, 100, 0, &ignore_bytes).await.expect("empty range").is_empty());
}

/// 1 つの要求の失敗は、その失敗のまま返り、続きの要求は出ない。
#[tokio::test]
async fn ac133_2_a_failed_request_ends_the_read() {
    let mut file = FakeFile::new(64 * MIB);
    file.fail_on = Some(10);
    file.round_trip = Duration::from_millis(5);
    let err = read_span(&file, 0, 32 * MIB, &ignore_bytes).await.expect_err("the failure comes back");
    assert!(!err.is_disconnected(), "an answer of the server is not a disconnection: {err:?}");
    assert!(matches!(err.into_fs(), FsError::PermissionDenied(_)));
    let asked = file.requests();
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert_eq!(file.requests(), asked, "nothing more is asked for after the failure");
}

/// 契約5: 読み取りの future を捨てると、続きの要求が出ない。
#[tokio::test]
async fn ac133_4_dropping_the_read_stops_the_requests() {
    let file = Arc::new(FakeFile::new(256 * MIB));
    let reading = tokio::time::timeout(Duration::from_millis(180), read_span(file.as_ref(), 0, 256 * MIB, &ignore_bytes)).await;
    assert!(reading.is_err(), "256 MiB is still being read");
    let asked = file.requests();
    assert!(asked > 0);
    tokio::time::sleep(ROUND_TRIP * 4).await;
    assert_eq!(file.requests(), asked, "nothing more is asked for once the read is dropped");
}

// ---------------------------------------------------------------------------
// AC-133-2 — 離れた小さな範囲
// ---------------------------------------------------------------------------

/// 離れた 5000 個の小さな範囲(音声の塊の並び)も、まとめて送る。中身は求めた並びで返る。
#[tokio::test]
async fn ac133_2_five_thousand_small_ranges_are_asked_for_in_parallel() {
    let file = FakeFile::new(5000 * 200_000 + 100_000);
    let spans: Vec<(u64, u64)> = (0..5000u64).map(|i| (i * 200_000 + i % 13, 64 + (i * 37) % 8000)).collect();
    let wanted: u64 = spans.iter().map(|(_, len)| len).sum();
    let got = read_spans(&file, &spans).await.expect("read");
    assert_eq!(got.len(), spans.len());
    for ((start, len), bytes) in spans.iter().zip(&got) {
        assert!(*bytes == content(*start, *len as usize), "the range at {start} ({len} bytes, got {})", bytes.len());
    }
    assert!(file.max_in_flight() >= 16, "requests in flight together: {} (one at a time is 1)", file.max_in_flight());
    assert!(file.max_in_flight() <= 64, "no more than 64 requests at a time: {}", file.max_in_flight());
    assert!(file.max_in_flight_bytes() <= MIB, "no more than 1 MiB is asked for at a time: {}", file.max_in_flight_bytes());
    assert!(file.asked_bytes() <= wanted + MIB, "asked for {} bytes for {wanted}", file.asked_bytes());
}

/// 順でない・重なる・空・末尾を越える・大きい範囲が混ざっても、求めた並びで返る。
#[tokio::test]
async fn ac133_2_mixed_ranges_come_back_in_the_order_asked() {
    let mut file = FakeFile::new(10 * MIB);
    file.round_trip = Duration::from_millis(4);
    file.uneven = true;
    let spans = [
        (9 * MIB, 100),
        (0, 10),
        (5, 10),
        (4 * MIB, 3 * MIB),
        (50, 0),
        (10 * MIB - 7, 1000),
        (10 * MIB, 5),
        (0, 10),
    ];
    let got = read_spans(&file, &spans).await.expect("read");
    let lens: Vec<usize> = got.iter().map(Vec::len).collect();
    assert_eq!(lens, vec![100, 10, 10, 3 * MIB as usize, 0, 7, 0, 10]);
    for ((start, _), bytes) in spans.iter().zip(&got) {
        assert!(*bytes == content(*start, bytes.len()), "the range at {start}");
    }
    assert!(file.max_in_flight_bytes() <= MIB, "no more than 1 MiB is asked for at a time: {}", file.max_in_flight_bytes());
    assert!(read_spans(&file, &[]).await.expect("no ranges").is_empty());
}

// ---------------------------------------------------------------------------
// AC-133-3 — 控え
// ---------------------------------------------------------------------------

fn version(uri: &str, size: u64, modified: i64) -> FileVersion {
    FileVersion { uri: uri.to_string(), size, modified: Some(modified) }
}

fn block(byte: u8, len: usize) -> Arc<Vec<u8>> {
    Arc::new(vec![byte; len])
}

/// 控えの上限は 128MB。鍵は URI・大きさ・更新時刻で、どれが違っても当たらない。
#[test]
fn ac133_3_the_cache_is_keyed_by_uri_size_and_time() {
    assert_eq!(READ_CACHE_MAX_BYTES, 128 * 1024 * 1024);
    let cache = ReadCache::new();
    let a = version("ssh://h/a.pdf", 1000, 10);
    cache.put(&a, 0, block(1, 100));
    cache.put(&a, 7, block(2, 100));
    assert_eq!(cache.get(&a, 0).as_deref(), Some(&vec![1u8; 100]));
    assert_eq!(cache.get(&a, 7).as_deref(), Some(&vec![2u8; 100]));
    assert_eq!(cache.get(&a, 1), None);
    assert_eq!(cache.get(&version("ssh://h/b.pdf", 1000, 10), 0), None);
    assert_eq!(cache.get(&version("ssh://h/a.pdf", 1001, 10), 0), None);
    assert_eq!(cache.get(&version("ssh://h/a.pdf", 1000, 11), 0), None);
    assert_eq!(cache.held_bytes(), 200);
}

/// 同じ URI の新しい版を控えたら、古い版の塊は捨てる(メモリに残さない)。ほかの URI は残る。
#[test]
fn ac133_3_a_new_version_drops_the_old_one() {
    let cache = ReadCache::new();
    let old = version("ssh://h/a.pdf", 1000, 10);
    let other = version("ssh://h/b.pdf", 1000, 10);
    cache.put(&old, 0, block(1, 100));
    cache.put(&old, 1, block(1, 100));
    cache.put(&other, 0, block(3, 50));
    let new = version("ssh://h/a.pdf", 1200, 20);
    cache.put(&new, 0, block(2, 100));
    assert_eq!(cache.get(&old, 0), None);
    assert_eq!(cache.get(&old, 1), None);
    assert_eq!(cache.get(&new, 0).as_deref(), Some(&vec![2u8; 100]));
    assert_eq!(cache.get(&other, 0).as_deref(), Some(&vec![3u8; 50]));
    assert_eq!(cache.held_bytes(), 150);
}

/// 合計は上限を超えない。古いものから捨てる。同じ塊を入れ直しても二重に数えない。
#[test]
fn ac133_3_the_oldest_blocks_go_first_and_the_total_stays_under_the_limit() {
    let cache = ReadCache::with_max_bytes(1000);
    let a = version("ssh://h/a.pdf", 5000, 1);
    let b = version("ssh://h/b.pdf", 5000, 1);
    for i in 0..5 {
        cache.put(&a, i, block(i as u8, 200));
        assert!(cache.held_bytes() <= 1000);
    }
    assert_eq!(cache.held_bytes(), 1000);
    cache.put(&a, 4, block(4, 200));
    assert_eq!(cache.held_bytes(), 1000, "the same block is counted once");
    assert!(cache.get(&b, 0).is_none());
    cache.put(&b, 0, block(9, 300));
    assert!(cache.held_bytes() <= 1000, "held {}", cache.held_bytes());
    assert_eq!(cache.get(&a, 0), None, "the oldest goes first");
    assert_eq!(cache.get(&a, 1), None, "…then the next oldest");
    assert!(cache.get(&a, 4).is_some(), "the newer ones stay");
    assert!(cache.get(&b, 0).is_some());
}

// ---------------------------------------------------------------------------
// 契約5・7・9 — 画面との受け渡しの口
// ---------------------------------------------------------------------------

/// `load` は query から読む。版の query(`v=`)と並んでもよい。無い・空なら None。パスの中の文字は読まない。
#[test]
fn the_load_id_is_read_from_the_query() {
    let some = |url: &str| asset_load_id(url).unwrap_or_else(|| panic!("{url}: an id"));
    assert_eq!(some("vellis-asset://ssh/h:22/a.pdf?load=0b1c-7"), "0b1c-7");
    assert_eq!(some("vellis-asset://ssh/h:22/a.pdf?v=3&load=0b1c-7"), "0b1c-7");
    assert_eq!(some("vellis-asset://ssh/h:22/a.pdf?load=0b1c-7&v=3"), "0b1c-7");
    for url in [
        "vellis-asset://ssh/h:22/a.pdf",
        "vellis-asset://ssh/h:22/a.pdf?v=3",
        "vellis-asset://ssh/h:22/a.pdf?load=",
        "vellis-asset://ssh/h:22/a.pdf?reload=9",
        "vellis-asset://ssh/h:22/a%3Fload=9.pdf",
        "vellis-asset://ssh/h:22/load=9/a.pdf",
    ] {
        assert_eq!(asset_load_id(url), None, "{url}");
    }
}

/// 画面が読む payload の形(`src/lib/asset-load.ts` の AssetLoadProgress と同じ名前)。
#[test]
fn the_progress_payload_has_the_names_the_page_reads() {
    let going = AssetLoadProgress { load: "a".into(), read: 5, total: Some(10), error: None };
    assert_eq!(
        serde_json::to_value(&going).unwrap(),
        serde_json::json!({ "load": "a", "read": 5, "total": 10, "error": null })
    );
    let failed = AssetLoadProgress { load: "a".into(), read: 5, total: None, error: Some("Permission denied.".into()) };
    assert_eq!(
        serde_json::to_value(&failed).unwrap(),
        serde_json::json!({ "load": "a", "read": 5, "total": null, "error": "Permission denied." })
    );
    assert_eq!(ASSET_LOAD_PROGRESS_EVENT, "asset_load_progress");
    assert_eq!(ASSET_LOAD_STOP_EVENT, "asset_load_stop");
}

/// 何も読んでいなければ、やめる相手は無い。
#[test]
fn stopping_an_unknown_load_does_nothing() {
    let loads = AssetLoads::new();
    assert!(!loads.stop("main", "nothing"));
    loads.stop_window("main");
    assert_eq!(loads.running(), 0);
}

// ---------------------------------------------------------------------------
// 配線と安全(ソースの走査)
// ---------------------------------------------------------------------------

/// 行コメントを落とす(`://` は残す)。
fn strip_line_comments(src: &str) -> String {
    src.lines()
        .map(|line| {
            let bytes = line.as_bytes();
            (0..bytes.len().saturating_sub(1))
                .find(|&i| bytes[i] == b'/' && bytes[i + 1] == b'/' && (i == 0 || bytes[i - 1] != b':'))
                .map_or(line, |i| &line[..i])
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn source(rel: &str) -> String {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(rel);
    strip_line_comments(&std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display())))
}

/// `lib.rs`: `load` の付いた要求は `handle_asset_load(`・進みは呼んだ窓だけへ(`emit_to`)・やめる event を聞く・窓が閉じたらその窓の読み取りをやめる・
/// `AssetLoads` を持つ。
#[test]
fn lib_rs_wires_the_progress_and_the_stop() {
    let lib = source("src/lib.rs");
    let wired = format!("{lib}\n{}", source("src/commands/asset_load.rs"));
    let at = lib.find("\"vellis-asset\"").expect("the vellis-asset protocol is registered");
    let handler = &lib[at..at + lib[at..].find("PRINT_SCHEME").expect("the print protocol follows")];
    assert!(handler.contains("asset_load"), "the vellis-asset handler sends the requests with a load id to asset_load:\n{handler}");
    assert!(wired.contains("handle_asset_load("));
    assert!(wired.contains("emit_to(") && wired.contains("ASSET_LOAD_PROGRESS_EVENT,"), "the progress goes to the calling window (emit_to)");
    assert!(
        wired.contains("listen(ASSET_LOAD_STOP_EVENT") || wired.contains("listen_any(ASSET_LOAD_STOP_EVENT"),
        "the page's stop event is listened to"
    );
    assert!(lib.contains("AssetLoads"), "AssetLoads is managed by the app");
    let destroyed = lib.find("WindowEvent::Destroyed").expect("the Destroyed path");
    let until_close = lib[destroyed..].find("WindowEvent::CloseRequested").map_or(lib.len(), |i| destroyed + i);
    assert!(lib[destroyed..until_close].contains(".stop_window("), "a closed window stops its loads (契約5)");
}

/// 契約9: 返事が来ないのは時間切れ(`failure_reason` が「時間内に返事が無い」と言える種類)。接続を作り直す扱いと文は今のまま
/// (acceptance_req5a.rs の a10)。
#[test]
fn an_sftp_request_without_an_answer_is_a_time_out() {
    let e = vellis_lib::fs::ssh::classify_sftp_error(russh_sftp::client::error::Error::Timeout);
    assert!(e.is_disconnected(), "the connection is opened again, as before");
    match e.into_fs() {
        FsError::Io(io) => {
            assert_eq!(io.to_string(), "Timeout", "the words stay");
            assert_eq!(io.kind(), std::io::ErrorKind::TimedOut);
        }
        other => panic!("{other:?}"),
    }
}

/// 契約10: 足すモジュールは sftp の読み取りだけ。書かない・消さない・コマンドを動かさない・ディスクに控えない。
#[test]
fn the_new_modules_only_read() {
    for rel in ["src/fs/ssh_read.rs", "src/fs/read_cache.rs", "src/commands/asset_load.rs"] {
        let code = source(rel);
        for needle in [
            "OpenFlags::WRITE",
            "OpenFlags::CREATE",
            "OpenFlags::APPEND",
            "OpenFlags::TRUNCATE",
            ".exec(",
            "Command::new",
            "remove_file",
            "remove_dir",
            "std::fs::",
            "tokio::fs::",
            "tempfile",
        ] {
            assert!(!code.contains(needle), "{rel} must not use {needle}");
        }
    }
}
