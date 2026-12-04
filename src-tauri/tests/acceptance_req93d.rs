//! 要件93(リモートリポジトリの Web ページを Main Area のタブで表示する)段階1b(ログインをキーチェーンに)の受け入れテスト
//! (docs/requirements/req-93.md 決定 (m)〜(p)・契約10 の 1・2・5〜8・契約13 の 1・7・2026-12-04)。
//!
//! 見る AC: **AC-93-18**(キーチェーンの塊)・**AC-93-19**(項目の形・読めないとき)・**AC-93-20**(保存先=incognito・前の版の消去)・
//! **AC-93-21**(書く時機)。公開 API 越し(白箱なし)。実装が満たす口は docs/requirements/req-93-1b-interfaces.md(正本)。
//! ソースの走査(AC-93-20 の「data_store_identifier を使わない」など)は acceptance_req93b.rs と同じ流儀。
//!
//! ## 判断の記録(test-writer 2026-12-04)
//! - 塊の形は JSON(`{"version", "cookies": […]}`)に決めた(serde_json は既存の依存・キーチェーンアクセスで中身を人が読める)。
//!   テストが固定するのは version と cookies の 2 つのキーと、知らない版が None になることだけ
//! - 時刻は `cookie::time::OffsetDateTime` を引数で渡す(壁時計=cookie の期限と同じ型。Instant と二本立てにしない)
//! - 書く時機は「最後の変化から WRITE_DELAY 後」(続けて来たら後ろへ延びる trailing)。書けなかったら控えを残して次に再び
//! - 空の一覧も塊にして書く(ログアウトでキーチェーンの項目が空になる=戻しても何も入らない)
//! - 消去は UUID のフォルダ名を大文字小文字を無視して比べる(WebKit は大文字で書くことがある。契約は小文字で書いている)
//! - 契約10 の 1 の「ほかの Web のタブへ配る」は AC に無いので固定しない(reviewer の照合か実機)
//! - **既存テストとの衝突**(書き換えていない・要件側の承認として一覧で報告): acceptance_req93b.rs の
//!   `use vellis_lib::web_tab::{DATA_STORE_ID, …}`(76 行)と `ac93_11_web_tab_create_uses_the_shared_persistent_store_and_hands_drags_to_the_page`
//!   (`.data_store_identifier(DATA_STORE_ID)`・`DATA_STORE_ID.len() == 16`・`pub const DATA_STORE_ID: [u8; 16]` の 3 つの判定)

use std::cell::{Cell, RefCell};
use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};

use vellis_lib::web_tab::vault::{
    cookie, decode, encode, is_legacy_store_dir, item_attributes, legacy_store_uuid, load, remove_legacy_store, Blob, Cookie,
    CookieStore, ItemAttributes, SameSite, Saver, ACCOUNT, FORMAT_VERSION, LEGACY_STORE_ID, SERVICE, WRITE_DELAY,
};

use cookie::time::{Duration, OffsetDateTime};

// ---------------------------------------------------------------------------
// fixtures
// ---------------------------------------------------------------------------

const NOW_TS: i64 = 1_765_000_000; // 2025-12-06 頃(値は何でもよい)
const SECRET: &str = "s3cr3t-value-ghs_abc123";

fn now() -> OffsetDateTime {
    OffsetDateTime::from_unix_timestamp(NOW_TS).expect("valid timestamp")
}

fn at(offset_secs: i64) -> OffsetDateTime {
    now() + Duration::seconds(offset_secs)
}

fn persistent(name: &str, value: &str, domain: &str, path: &str, expires: OffsetDateTime) -> Cookie<'static> {
    Cookie::build((name.to_string(), value.to_string()))
        .domain(domain.to_string())
        .path(path.to_string())
        .secure(true)
        .http_only(true)
        .same_site(SameSite::Lax)
        .expires(expires)
        .build()
}

fn session(name: &str, value: &str, domain: &str) -> Cookie<'static> {
    Cookie::build((name.to_string(), value.to_string())).domain(domain.to_string()).path("/").secure(true).build()
}

/// GitHub のログインらしい 3 つ(+ 期限切れ 1 つ・セッション 1 つ)。
fn github_cookies() -> Vec<Cookie<'static>> {
    vec![
        persistent("user_session", SECRET, "github.com", "/", at(14 * 86_400)),
        persistent("logged_in", "yes", ".github.com", "/", at(365 * 86_400)),
        Cookie::build(("_gh_sess", "zzz")).domain("github.com").path("/").secure(true).http_only(true).same_site(SameSite::Strict).expires(at(3600)).build(),
        Cookie::build(("tz", "Asia%2FTokyo")).domain("github.com").path("/").same_site(SameSite::None).expires(at(86_400)).build(),
        persistent("stale", "old", "github.com", "/", at(-60)),
        session("transient", "tmp", "github.com"),
    ]
}

fn key(c: &Cookie<'static>) -> (String, String, String) {
    (c.domain().unwrap_or("").to_string(), c.path().unwrap_or("").to_string(), c.name().to_string())
}

fn same_cookie(a: &Cookie<'static>, b: &Cookie<'static>) {
    assert_eq!(a.name(), b.name());
    assert_eq!(a.value(), b.value(), "{}", a.name());
    assert_eq!(a.domain(), b.domain(), "{}", a.name());
    assert_eq!(a.path(), b.path(), "{}", a.name());
    assert_eq!(
        a.expires_datetime().map(|d| d.unix_timestamp()),
        b.expires_datetime().map(|d| d.unix_timestamp()),
        "{}: expires to the second",
        a.name()
    );
    assert_eq!(a.secure().unwrap_or(false), b.secure().unwrap_or(false), "{}: Secure", a.name());
    assert_eq!(a.http_only().unwrap_or(false), b.http_only().unwrap_or(false), "{}: HttpOnly", a.name());
    assert_eq!(a.same_site(), b.same_site(), "{}: SameSite", a.name());
}

#[derive(Default)]
struct FakeStore {
    stored: RefCell<Option<Blob>>,
    writes: RefCell<Vec<Blob>>,
    reads: Cell<usize>,
    deletes: Cell<usize>,
    fail_read: Cell<bool>,
    fail_write: Cell<bool>,
}

impl FakeStore {
    fn holding(blob: Blob) -> FakeStore {
        let store = FakeStore::default();
        *store.stored.borrow_mut() = Some(blob);
        store
    }
    fn write_count(&self) -> usize {
        self.writes.borrow().len()
    }
}

impl CookieStore for FakeStore {
    fn read(&self) -> Result<Option<Blob>, String> {
        self.reads.set(self.reads.get() + 1);
        if self.fail_read.get() {
            return Err("errSecInteractionNotAllowed".into());
        }
        Ok(self.stored.borrow().clone())
    }
    fn write(&self, blob: &Blob) -> Result<(), String> {
        if self.fail_write.get() {
            return Err("errSecAuthFailed".into());
        }
        self.writes.borrow_mut().push(blob.clone());
        *self.stored.borrow_mut() = Some(blob.clone());
        Ok(())
    }
    fn delete(&self) -> Result<(), String> {
        self.deletes.set(self.deletes.get() + 1);
        *self.stored.borrow_mut() = None;
        Ok(())
    }
}

// ---------------------------------------------------------------------------
// AC-93-18 キーチェーンの塊(契約10 の 5)
// ---------------------------------------------------------------------------

#[test]
fn ac93_18_round_trip_keeps_every_field_of_the_persistent_unexpired_cookies() {
    let cookies = github_cookies();
    let blob = encode(&cookies, now());
    let back = decode(&blob, now()).expect("our own blob decodes");
    let expected: Vec<&Cookie<'static>> = cookies.iter().filter(|c| !["stale", "transient"].contains(&c.name())).collect();
    assert_eq!(back.len(), expected.len(), "4 persistent, unexpired cookies come back");
    let mut back_sorted = back.clone();
    back_sorted.sort_by_key(key);
    let mut expected_sorted = expected.clone();
    expected_sorted.sort_by_key(|c| key(c));
    for (a, b) in expected_sorted.iter().zip(back_sorted.iter()) {
        same_cookie(a, b);
    }
    let names: BTreeSet<&str> = back.iter().map(|c| c.name()).collect();
    assert!(!names.contains("stale"), "an expired cookie is not stored");
    assert!(!names.contains("transient"), "a session cookie (no expiry) is not stored");
    assert!(back.iter().all(|c| c.expires_datetime().is_some()), "everything stored has an expiry");
}

#[test]
fn ac93_18_same_site_and_flags_survive_in_every_variant() {
    let variants = vec![
        Cookie::build(("a", "1")).domain("x.example").path("/").same_site(SameSite::Strict).secure(true).http_only(true).expires(at(100)).build(),
        Cookie::build(("b", "2")).domain("x.example").path("/p").same_site(SameSite::Lax).secure(false).http_only(false).expires(at(100)).build(),
        Cookie::build(("c", "3")).domain("x.example").path("/").same_site(SameSite::None).secure(true).expires(at(100)).build(),
        Cookie::build(("d", "4")).domain("x.example").path("/").expires(at(100)).build(),
    ];
    let back = decode(&encode(&variants, now()), now()).expect("decodes");
    assert_eq!(back.len(), 4);
    for v in &variants {
        let b = back.iter().find(|c| c.name() == v.name()).unwrap_or_else(|| panic!("{} comes back", v.name()));
        same_cookie(v, b);
    }
    assert_eq!(back.iter().find(|c| c.name() == "d").and_then(|c| c.same_site()), None, "no SameSite stays none");
}

#[test]
fn ac93_18_the_expiry_boundary_is_strict_and_the_decoder_drops_what_expired_since() {
    let edge = vec![
        persistent("expires-now", "v", "x.example", "/", now()),
        persistent("expires-soon", "v", "x.example", "/", at(1)),
        persistent("expired", "v", "x.example", "/", at(-1)),
    ];
    let back = decode(&encode(&edge, now()), now()).expect("decodes");
    assert_eq!(back.iter().map(|c| c.name()).collect::<Vec<_>>(), vec!["expires-soon"], "expires <= now is out");

    // 書いたときは生きていた cookie が、読むときには切れている → 読むときに落とす。
    let blob = encode(&[persistent("short", "v", "x.example", "/", at(10))], now());
    assert_eq!(decode(&blob, at(5)).expect("decodes").len(), 1);
    assert_eq!(decode(&blob, at(10)).expect("decodes").len(), 0);
    assert_eq!(decode(&blob, at(11)).expect("decodes").len(), 0);
}

#[test]
fn ac93_18_an_empty_list_is_a_valid_blob_and_the_order_does_not_change_the_bytes() {
    let empty = encode(&[], now());
    assert!(!empty.is_empty(), "an empty vault is still a blob with a version");
    assert_eq!(decode(&empty, now()), Some(vec![]));

    let cookies = github_cookies();
    let mut reversed = cookies.clone();
    reversed.reverse();
    assert_eq!(encode(&cookies, now()), encode(&reversed, now()), "the same set gives the same blob (stable order)");
    // 期限切れ・セッションを除いた集合と同じ塊。
    let only_kept: Vec<Cookie<'static>> = cookies.iter().filter(|c| !["stale", "transient"].contains(&c.name())).cloned().collect();
    assert_eq!(encode(&cookies, now()), encode(&only_kept, now()));
    assert_ne!(encode(&cookies, now()), empty);
}

#[test]
fn ac93_18_the_blob_is_json_with_a_version_and_a_cookies_array() {
    let blob = encode(&github_cookies(), now());
    let json: serde_json::Value = serde_json::from_slice(blob.as_bytes()).expect("the blob is JSON");
    assert_eq!(json.get("version").and_then(|v| v.as_u64()), Some(u64::from(FORMAT_VERSION)));
    assert_eq!(json.get("cookies").and_then(|v| v.as_array()).map(|a| a.len()), Some(4));
    assert_eq!(FORMAT_VERSION, 1);
    assert_eq!(blob.len(), blob.as_bytes().len());
    assert_eq!(Blob::from_bytes(blob.as_bytes().to_vec()), blob);
}

#[test]
fn ac93_18_broken_or_unknown_blobs_read_as_none() {
    let good = encode(&github_cookies(), now());
    let bytes = good.as_bytes();
    for (what, bad) in [
        ("empty", Vec::new()),
        ("not json", b"not json at all".to_vec()),
        ("binary", vec![0u8, 1, 2, 255, 254]),
        ("truncated", bytes[..bytes.len() / 2].to_vec()),
        ("json array", b"[]".to_vec()),
        ("json string", b"\"cookies\"".to_vec()),
        ("no cookies key", br#"{"version":1}"#.to_vec()),
        ("cookies not an array", br#"{"version":1,"cookies":{}}"#.to_vec()),
        ("no version", br#"{"cookies":[]}"#.to_vec()),
        ("unknown version", br#"{"version":99,"cookies":[]}"#.to_vec()),
        ("version 0", br#"{"version":0,"cookies":[]}"#.to_vec()),
        ("version as string", br#"{"version":"1","cookies":[]}"#.to_vec()),
        ("invalid utf-8", vec![0xff, 0xfe, b'{', b'}']),
    ] {
        assert_eq!(decode(&Blob::from_bytes(bad), now()), None, "{what} reads as none");
    }
    // 版だけ変えた本物の塊も None。
    let mut json: serde_json::Value = serde_json::from_slice(bytes).expect("json");
    json["version"] = serde_json::json!(FORMAT_VERSION + 1);
    assert_eq!(decode(&Blob::from_bytes(serde_json::to_vec(&json).expect("json")), now()), None, "a newer version is not guessed at");
    // 元の塊は読める。
    assert!(decode(&good, now()).is_some());
}

#[test]
fn ac93_18_debug_of_the_blob_and_the_saver_shows_no_cookie_value() {
    let cookies = github_cookies();
    let blob = encode(&cookies, now());
    let shown = format!("{blob:?}");
    assert!(!shown.contains(SECRET), "Debug must not print the value: {shown}");
    assert!(!shown.contains("user_session"), "Debug must not print cookie names either: {shown}");
    assert!(!shown.contains("github.com"), "Debug must not print domains: {shown}");
    assert!(shown.len() < 200, "Debug is a short summary, not the bytes: {shown}");
    let alt = format!("{blob:#?}");
    assert!(!alt.contains(SECRET), "{alt}");

    let mut saver = Saver::new(None);
    saver.changed(&cookies, now());
    let shown = format!("{saver:?}");
    assert!(!shown.contains(SECRET), "Saver's Debug must not print the value: {shown}");
    assert!(!shown.contains("user_session"), "{shown}");
}

// ---------------------------------------------------------------------------
// AC-93-19 キーチェーンの項目の形・読めないとき(契約10 の 5・7)
// ---------------------------------------------------------------------------

#[test]
fn ac93_19_the_item_attributes_are_fixed_and_not_synchronised() {
    assert_eq!(SERVICE, "com.tetsuo.vellis.web-tab");
    assert_eq!(ACCOUNT, "cookies");
    let attrs = item_attributes();
    assert_eq!(attrs, ItemAttributes { service: SERVICE.to_string(), account: ACCOUNT.to_string(), synchronizable: false });
    assert!(!attrs.synchronizable, "kSecAttrSynchronizable is not set: this Mac only, nothing goes to iCloud Keychain");
    assert_eq!(item_attributes(), item_attributes(), "a pure function");
}

#[test]
fn ac93_19_load_returns_the_cookies_when_the_item_is_good() {
    let cookies = github_cookies();
    let store = FakeStore::holding(encode(&cookies, now()));
    let loaded = load(&store, now());
    assert_eq!(loaded.len(), 4);
    assert_eq!(store.reads.get(), 1);
    assert_eq!(store.deletes.get(), 0, "a good item is not deleted");
    assert_eq!(store.write_count(), 0, "loading writes nothing");
    assert!(loaded.iter().any(|c| c.name() == "user_session" && c.value() == SECRET));
}

#[test]
fn ac93_19_load_is_empty_and_quiet_when_there_is_no_item_or_the_keychain_refuses() {
    let none = FakeStore::default();
    assert!(load(&none, now()).is_empty(), "no item → not logged in");
    assert_eq!(none.deletes.get(), 0, "nothing to delete");

    let refused = FakeStore::holding(encode(&github_cookies(), now()));
    refused.fail_read.set(true);
    assert!(load(&refused, now()).is_empty(), "the user denied / the keychain is locked → not logged in, no error");
    assert_eq!(refused.deletes.get(), 0, "a refusal does not delete the item (it may be fine next time)");
    assert_eq!(refused.write_count(), 0);
}

#[test]
fn ac93_19_load_empties_and_deletes_a_broken_item() {
    for bad in [b"garbage".to_vec(), br#"{"version":99,"cookies":[]}"#.to_vec(), Vec::new()] {
        let store = FakeStore::holding(Blob::from_bytes(bad.clone()));
        assert!(load(&store, now()).is_empty(), "{bad:?}: broken → not logged in");
        assert_eq!(store.deletes.get(), 1, "{bad:?}: the broken item is deleted once (契約10 の 7)");
        assert_eq!(store.write_count(), 0, "{bad:?}: nothing is written in its place at load time");
        assert_eq!(*store.stored.borrow(), None);
    }
}

#[test]
fn ac93_19_load_drops_what_expired_while_the_app_was_closed() {
    let store = FakeStore::holding(encode(&[persistent("short", "v", "x.example", "/", at(100)), persistent("long", "v", "x.example", "/", at(10_000))], now()));
    let loaded = load(&store, at(200));
    assert_eq!(loaded.iter().map(|c| c.name()).collect::<Vec<_>>(), vec!["long"]);
    assert_eq!(store.deletes.get(), 0, "a partly expired item is still a good item");
}

// ---------------------------------------------------------------------------
// AC-93-21 書く時機(契約10 の 6)
// ---------------------------------------------------------------------------

#[test]
fn ac93_21_the_delay_is_about_a_second() {
    assert!(WRITE_DELAY >= Duration::milliseconds(500) && WRITE_DELAY <= Duration::seconds(2), "契約10 の 6「1 秒ほど」: {WRITE_DELAY:?}");
}

#[test]
fn ac93_21_changes_in_a_row_are_written_once_after_the_delay() {
    let store = FakeStore::default();
    let mut saver = Saver::new(None);
    let base = github_cookies();
    assert_eq!(saver.due(), None, "nothing pending at start");
    assert_eq!(saver.tick(now(), &store), Ok(false), "nothing to write at start");

    // ログインの流れ: 0.0 s・0.2 s・0.4 s に cookie が変わる。
    saver.changed(&base[..1], at(0));
    assert_eq!(saver.due(), Some(at(0) + WRITE_DELAY));
    saver.changed(&base[..2], now() + Duration::milliseconds(200));
    saver.changed(&base, now() + Duration::milliseconds(400));
    assert_eq!(saver.due(), Some(now() + Duration::milliseconds(400) + WRITE_DELAY), "the delay restarts from the last change");

    assert_eq!(saver.tick(now() + Duration::milliseconds(500), &store), Ok(false), "too early");
    assert_eq!(saver.tick(now() + Duration::milliseconds(400) + WRITE_DELAY - Duration::milliseconds(100), &store), Ok(false), "still inside the delay after the last change");
    assert_eq!(store.write_count(), 0);

    assert_eq!(saver.tick(now() + Duration::milliseconds(400) + WRITE_DELAY, &store), Ok(true), "written once the delay has passed");
    assert_eq!(store.write_count(), 1, "the three changes become one write");
    assert_eq!(store.writes.borrow()[0], encode(&base, now() + Duration::milliseconds(400)), "the write holds the latest cookies");
    assert_eq!(saver.due(), None, "nothing pending after the write");
    assert_eq!(saver.tick(at(10), &store), Ok(false));
    assert_eq!(store.write_count(), 1);
}

#[test]
fn ac93_21_unchanged_content_is_not_written() {
    let cookies = github_cookies();
    let already = encode(&cookies, now());
    let store = FakeStore::holding(already.clone());
    let mut saver = Saver::new(Some(already));

    // 同じ中身(順序が違っても)→ 書かない。
    let mut reversed = cookies.clone();
    reversed.reverse();
    saver.changed(&reversed, at(0));
    assert_eq!(saver.tick(at(0) + WRITE_DELAY, &store), Ok(false), "same content: no write");
    assert_eq!(store.write_count(), 0);
    assert_eq!(saver.due(), None, "the pending copy is dropped");

    // セッションの cookie だけ増えた → 塊は同じ → 書かない。
    let mut with_session = cookies.clone();
    with_session.push(session("more", "x", "github.com"));
    saver.changed(&with_session, at(5));
    assert_eq!(saver.flush(&store), Ok(false));
    assert_eq!(store.write_count(), 0);

    // 値が変わった → 書く。
    let mut changed = cookies.clone();
    changed[0] = persistent("user_session", "another-value", "github.com", "/", at(14 * 86_400));
    saver.changed(&changed, at(10));
    assert_eq!(saver.tick(at(10) + WRITE_DELAY, &store), Ok(true));
    assert_eq!(store.write_count(), 1);
    // 同じ値でもう一度 → 書かない(last_written が進んでいる)。
    saver.changed(&changed, at(20));
    assert_eq!(saver.tick(at(20) + WRITE_DELAY, &store), Ok(false));
    assert_eq!(store.write_count(), 1);
}

#[test]
fn ac93_21_flush_writes_at_once_when_the_last_tab_closes_or_the_app_quits() {
    let store = FakeStore::default();
    let mut saver = Saver::new(None);
    saver.changed(&github_cookies(), at(0));
    assert_eq!(saver.flush(&store), Ok(true), "no waiting for the delay");
    assert_eq!(store.write_count(), 1);
    assert_eq!(saver.due(), None);
    assert_eq!(saver.flush(&store), Ok(false), "nothing pending → nothing written");
    assert_eq!(store.write_count(), 1);

    // ログアウト(cookie が無くなった)→ 空の塊を書く(戻しても何も入らない)。
    saver.changed(&[], at(1));
    assert_eq!(saver.flush(&store), Ok(true));
    assert_eq!(store.write_count(), 2);
    assert_eq!(decode(&store.writes.borrow()[1], at(1)), Some(vec![]));
}

#[test]
fn ac93_21_a_failed_write_keeps_the_copy_for_the_next_try() {
    let store = FakeStore::default();
    let mut saver = Saver::new(None);
    saver.changed(&github_cookies(), at(0));
    store.fail_write.set(true);
    let failed = saver.tick(at(0) + WRITE_DELAY, &store);
    assert!(failed.is_err(), "the keychain refused: the caller learns it");
    assert_eq!(store.write_count(), 0);
    assert!(saver.due().is_some(), "the copy is kept");
    store.fail_write.set(false);
    assert_eq!(saver.tick(at(5), &store), Ok(true), "written on the next try");
    assert_eq!(store.write_count(), 1);
    assert_eq!(saver.due(), None);
}

#[test]
fn ac93_21_the_saver_writes_only_through_the_store_it_is_given() {
    // 書き手を差し替えて数える: 2 つの店に別々に書く。
    let a = FakeStore::default();
    let b = FakeStore::default();
    let mut saver = Saver::new(None);
    saver.changed(&github_cookies(), at(0));
    assert_eq!(saver.flush(&a), Ok(true));
    assert_eq!((a.write_count(), b.write_count()), (1, 0));
    saver.changed(&[], at(1));
    assert_eq!(saver.flush(&b), Ok(true));
    assert_eq!((a.write_count(), b.write_count()), (1, 1));
}

// ---------------------------------------------------------------------------
// AC-93-20 保存先(契約10 の 1・8・契約13 の 7)
// ---------------------------------------------------------------------------

#[test]
fn ac93_20_the_legacy_identifier_is_the_stage1_store_id_and_its_uuid_spelling() {
    assert_eq!(&LEGACY_STORE_ID, b"vellis-web-tab-1");
    assert_eq!(legacy_store_uuid(), "76656c6c-6973-2d77-6562-2d7461622d31", "契約10 の 8 のフォルダ名");
    assert!(is_legacy_store_dir("76656c6c-6973-2d77-6562-2d7461622d31"));
    assert!(is_legacy_store_dir("76656C6C-6973-2D77-6562-2D7461622D31"), "WebKit may spell it in capitals");
    for other in ["76656c6c-6973-2d77-6562-2d7461622d32", "A1B2C3D4-0000-0000-0000-000000000000", "", "Cookies", "76656c6c6973-2d77-6562-2d7461622d31"] {
        assert!(!is_legacy_store_dir(other), "{other:?}");
    }
}

fn website_data_store(tmp: &Path) -> PathBuf {
    let base = tmp.join("Library/WebKit/com.tetsuo.vellis/WebsiteDataStore");
    let legacy = base.join("76656c6c-6973-2d77-6562-2d7461622d31");
    fs::create_dir_all(legacy.join("Cookies")).expect("mkdir");
    fs::write(legacy.join("Cookies/Cookies.binarycookies"), b"cook").expect("write");
    fs::create_dir_all(legacy.join("LocalStorage")).expect("mkdir");
    fs::write(legacy.join("LocalStorage/x.localstorage"), b"ls").expect("write");
    let other = base.join("A1B2C3D4-0000-0000-0000-000000000000");
    fs::create_dir_all(other.join("Cookies")).expect("mkdir");
    fs::write(other.join("Cookies/Cookies.binarycookies"), b"other").expect("write");
    fs::write(base.join("salt"), b"salt").expect("write");
    base
}

#[test]
fn ac93_20_remove_legacy_store_removes_only_that_folder_and_only_once() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let base = website_data_store(tmp.path());
    let legacy = base.join("76656c6c-6973-2d77-6562-2d7461622d31");
    let other = base.join("A1B2C3D4-0000-0000-0000-000000000000");

    assert_eq!(remove_legacy_store(&base).expect("ok"), true, "the first start removes it");
    assert!(!legacy.exists(), "the stage-1 store is gone");
    assert!(other.join("Cookies/Cookies.binarycookies").exists(), "another store is untouched");
    assert_eq!(fs::read(base.join("salt")).expect("salt"), b"salt", "other files are untouched");
    assert!(base.exists(), "the WebsiteDataStore folder itself stays");

    assert_eq!(remove_legacy_store(&base).expect("ok"), false, "the second start has nothing to remove");
    assert!(other.exists());
}

#[test]
fn ac93_20_remove_legacy_store_handles_capitals_and_a_missing_base_folder() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let base = tmp.path().join("WebsiteDataStore");
    let upper = base.join("76656C6C-6973-2D77-6562-2D7461622D31");
    fs::create_dir_all(upper.join("Cookies")).expect("mkdir");
    fs::write(upper.join("Cookies/Cookies.binarycookies"), b"cook").expect("write");
    assert_eq!(remove_legacy_store(&base).expect("ok"), true);
    assert!(!upper.exists());

    let missing = tmp.path().join("no/such/WebsiteDataStore");
    assert_eq!(remove_legacy_store(&missing).expect("a missing base folder is not an error"), false);

    // 空の基点でも何も起きない。
    let empty = tmp.path().join("empty");
    fs::create_dir_all(&empty).expect("mkdir");
    assert_eq!(remove_legacy_store(&empty).expect("ok"), false);
}

// ---------------------------------------------------------------------------
// ソースの走査(AC-93-20 の作り・契約10 の 5・契約13 の 1)
// ---------------------------------------------------------------------------

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn read_source(rel: &str) -> String {
    let path = manifest_dir().join(rel);
    fs::read_to_string(&path).unwrap_or_else(|e| panic!("cannot read {}: {}", path.display(), e))
}

fn strip_line_comments(src: &str) -> String {
    src.lines()
        .map(|line| {
            let bytes = line.as_bytes();
            let mut i = 0;
            while i + 1 < bytes.len() {
                if bytes[i] == b'/' && bytes[i + 1] == b'/' && (i == 0 || bytes[i - 1] != b':') {
                    return &line[..i];
                }
                i += 1;
            }
            line
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn all_rust_sources() -> Vec<(String, String)> {
    fn walk(dir: &Path, base: &Path, out: &mut Vec<(String, String)>) {
        let mut entries: Vec<_> = fs::read_dir(dir)
            .unwrap_or_else(|e| panic!("cannot read {}: {}", dir.display(), e))
            .map(|e| e.expect("dir entry").path())
            .collect();
        entries.sort();
        for path in entries {
            if path.is_dir() {
                walk(&path, base, out);
            } else if path.extension().is_some_and(|ext| ext == "rs") {
                let rel = path.strip_prefix(base).expect("under src").to_string_lossy().replace('\\', "/");
                out.push((rel, fs::read_to_string(&path).expect("read source")));
            }
        }
    }
    let base = manifest_dir().join("src");
    let mut out = Vec::new();
    walk(&base, &base, &mut out);
    out
}

fn web_tab_sources() -> Vec<(String, String)> {
    all_rust_sources()
        .into_iter()
        .filter(|(rel, _)| rel.starts_with("web_tab/"))
        .map(|(rel, src)| (rel, strip_line_comments(&src)))
        .collect()
}

fn matching_close(code: &str, open: usize) -> usize {
    let mut depth = 0usize;
    for (i, c) in code[open..].char_indices() {
        match c {
            '(' | '[' | '{' => depth += 1,
            ')' | ']' | '}' => {
                depth -= 1;
                if depth == 0 {
                    return open + i;
                }
            }
            _ => {}
        }
    }
    panic!("unbalanced bracket starting at byte {open}");
}

fn fn_body(code: &str, name: &str) -> String {
    let start = code
        .find(&format!("fn {name}("))
        .or_else(|| code.find(&format!("fn {name}<")))
        .unwrap_or_else(|| panic!("source must define `fn {name}`"));
    let params_open = code[start..].find('(').expect("params") + start;
    let params_close = matching_close(code, params_open);
    let open = code[params_close..].find('{').expect("body") + params_close;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
}

fn tokens(s: &str) -> Vec<&str> {
    s.split(|c: char| !(c.is_alphanumeric() || c == '_')).filter(|t| !t.is_empty()).collect()
}

fn has_word(code: &str, word: &str) -> bool {
    tokens(code).contains(&word)
}

#[test]
fn ac93_20_web_tabs_use_a_non_persistent_store_and_no_data_store_identifier() {
    let sources = web_tab_sources();
    assert!(!sources.is_empty());
    let module = sources.iter().find(|(rel, _)| rel == "web_tab/mod.rs").map(|(_, c)| c.clone()).expect("web_tab/mod.rs");
    let create = fn_body(&module, "web_tab_create");
    assert!(create.contains(".incognito(true)"), "契約10 の 1: the Web tab's webview writes nothing to disk (wry incognito): {create}");
    for (rel, code) in &sources {
        assert!(!code.contains("data_store_identifier("), "{rel}: 契約13 の 7: the persistent data store of 段階1 is gone");
        assert!(!has_word(code, "DATA_STORE_ID"), "{rel}: the 段階1 constant is gone (LEGACY_STORE_ID is used for the removal only)");
    }
    assert!(module.contains("pub mod vault;"), "web_tab/mod.rs declares `pub mod vault;`");
}

#[test]
fn ac93_20_the_legacy_store_is_removed_once_at_startup() {
    let lib = strip_line_comments(&read_source("src/lib.rs"));
    let setup_at = lib.find(".setup(").expect("lib.rs has .setup(");
    let setup_close = matching_close(&lib, setup_at + ".setup".len());
    let setup = &lib[setup_at..=setup_close];
    assert_eq!(setup.matches("remove_legacy_store(").count(), 1, "契約10 の 8: the removal runs once, in setup: {}", setup.len());
    assert_eq!(lib.matches("remove_legacy_store(").count(), 1, "and nowhere else in lib.rs");
    let elsewhere: Vec<String> = all_rust_sources()
        .into_iter()
        .filter(|(rel, _)| rel != "lib.rs" && !rel.starts_with("web_tab/"))
        .filter(|(_, src)| strip_line_comments(src).contains("remove_legacy_store("))
        .map(|(rel, _)| rel)
        .collect();
    assert!(elsewhere.is_empty(), "the removal is not triggered from other modules: {elsewhere:?}");
}

#[test]
fn contract10_5_the_keychain_is_touched_only_inside_web_tab_and_values_stay_out_of_logs() {
    let mut inside = false;
    for (rel, src) in all_rust_sources() {
        let code = strip_line_comments(&src);
        let uses = code.contains("security_framework");
        if rel.starts_with("web_tab/") {
            inside |= uses;
        } else {
            assert!(!uses, "{rel}: the keychain is read and written only inside src/web_tab/ (契約10 の 5)");
        }
    }
    assert!(inside, "src/web_tab/ uses security_framework for the keychain item");

    let vault = web_tab_sources().into_iter().find(|(rel, _)| rel == "web_tab/vault.rs").map(|(_, c)| c).expect("src/web_tab/vault.rs");
    for forbidden in ["eprintln!", "println!", "dbg!"] {
        assert!(!vault.contains(forbidden), "vault.rs logs with tracing, not {forbidden}");
    }
    for name in ["warn!(", "error!(", "info!(", "debug!(", "trace!("] {
        let mut search = 0;
        while let Some(p) = vault[search..].find(name) {
            let at = search + p;
            search = at + name.len();
            let open = at + name.len() - 1;
            let close = matching_close(&vault, open);
            let args = &vault[open..=close];
            assert!(!args.contains(".value()"), "vault.rs: a log line must not carry a cookie value: {args}");
            assert!(!args.contains("{:?}") || (!has_word(args, "cookies") && !has_word(args, "cookie")), "vault.rs: cookies are not Debug-printed into logs: {args}");
        }
    }
    assert!(!vault.contains("synchronizable(true)") && !vault.contains("Synchronizable::Yes"), "the item is never marked synchronizable");
}

#[test]
fn contract13_1_security_framework_is_the_only_new_dependency_and_matches_the_lock() {
    let cargo: toml::Value = toml::from_str(&read_source("Cargo.toml")).expect("Cargo.toml");
    let deps = cargo.get("dependencies").and_then(|d| d.as_table()).expect("[dependencies]");
    let sf = deps.get("security-framework").expect("security-framework is a direct dependency (決定 (n))");
    let version = sf.as_str().map(str::to_string).or_else(|| sf.get("version").and_then(|v| v.as_str()).map(str::to_string)).expect("version");
    assert!(version.trim_start_matches(['^', '=', '~']).starts_with('3'), "the version matches the 3.x already in the tree: {version}");
    for forbidden in ["keyring", "keychain-services", "security-framework-sys", "core-foundation"] {
        assert!(!deps.contains_key(forbidden), "no other keychain crate / no sys crate as a direct dependency: {forbidden}");
    }
    let lock = read_source("Cargo.lock");
    let sf_versions: Vec<&str> = lock
        .split("[[package]]")
        .filter(|p| p.contains("name = \"security-framework\"\n"))
        .filter_map(|p| p.lines().find(|l| l.starts_with("version = ")))
        .collect();
    assert_eq!(sf_versions.len(), 1, "one security-framework in the lock (no new crate added): {sf_versions:?}");
    assert!(sf_versions[0].contains("\"3."), "{sf_versions:?}");
    assert!(!lock.contains("name = \"keyring\""), "no keyring crate entered the lock");
}
