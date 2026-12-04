//! 要件93 段階1b の照合で出た Issue #922・#923・#924 の直しの受け入れテスト(由谷指示 2026-12-04)。
//! 仕様の文脈: docs/requirements/req-93.md「受け入れ照合(段階1b)」(P3 の (1)〜(3))・契約10 の 5〜7。
//! 公開の形は docs/requirements/req-93-1b-interfaces.md の追補(正本)。
//!
//! - **#922** 作った直後の about:blank が URL の欄・復元の記録へ流れうる → `web_tab::is_placeholder_url`(純関数)。
//!   `send_state` はそれを見て送らない・`on_navigation` は `classify` の前に通す(Drop の debug のログが出ない)=ソースの走査
//! - **#923** 書き込みが失敗すると毎秒やり直し、確認のダイアログが続きうる → `vault::is_denial`(純関数・OSStatus の
//!   -128 / -25293 / -25308)。拒否のあと `Saver` はその起動の間は書かない(FakeStore で数える)。ふつうの Err は今どおり次の tick
//! - **#924** 起動時にキーチェーンが読めなかったとき保存済みのログインを上書きしうる → `vault::load_with_outcome` が
//!   `LoadOutcome` も返し、`Unreadable` なら `Saver::read_only()`(書かない)。`share.rs` がそれを使う=ソースの走査
//!
//! ## 判断の記録(test-writer 2026-12-04)
//! - about:blank の初回の読み込みは、今の `on_navigation` の閉包が `classify` を無条件に呼ぶので Drop(debug のログ)になる。
//!   直しは閉包の先頭で `is_placeholder_url` なら `true` を返す形に固定した(閉包の中で `is_placeholder_url(` が `classify(` より前)。
//!   `on_new_window` は対象にしない(ページが開く about:blank の窓は今どおり Drop でよい)
//! - `is_placeholder_url` は小文字の "about:blank" と `#` / `?` 付きだけを真に固定。大文字混じりは決めない(テストに入れない)
//! - 拒否の見分けはエラーの文の `(<code>)` で行う。Keychain の実装が文を作る形を `keychain_error(op, code)` に固定し、
//!   `is_denial(&keychain_error(..))` で両者が噛み合うことを見る(走査: vault.rs の Keychain の実装が `keychain_error(` を使う)
//! - 拒否を受けた当の `tick` / `flush` は `Err` を返す(呼び手がログに出せる)。その後は `Ok(false)`・書き手を呼ばない・`due()` None
//! - `Saver::suspended()` を足した(拒否のあと・read_only の観測。Debug にも出してよい)
//! - `LoadOutcome::Loaded` は「項目があり読めた」こと。期限切れを落として空になっても Loaded(Missing と区別する)
//! - share.rs の走査は `load_with_outcome(`・`Unreadable`・`read_only(` の 3 語の存在にとどめ、作りは固定しない
//! - 既存テストとの衝突: 無し(acceptance_req93d.rs の `ac93_21_a_failed_write_keeps_the_copy_for_the_next_try` は
//!   ふつうの Err(`errSecAuthFailed` の文字列・番号なし)で、`is_denial` が偽なので今どおり次の tick で書く=不変)

use std::cell::{Cell, RefCell};
use std::fs;
use std::path::PathBuf;

use vellis_lib::web_tab::is_placeholder_url;
use vellis_lib::web_tab::vault::{
    cookie, encode, is_denial, keychain_error, load, load_with_outcome, Blob, Cookie, CookieStore, LoadOutcome, SameSite,
    Saver, DENIAL_CODES, WRITE_DELAY,
};

use cookie::time::{Duration, OffsetDateTime};

// ---------------------------------------------------------------------------
// fixtures
// ---------------------------------------------------------------------------

const NOW_TS: i64 = 1_765_000_000;
const SECRET: &str = "s3cr3t-value-ghs_abc123";

fn now() -> OffsetDateTime {
    OffsetDateTime::from_unix_timestamp(NOW_TS).expect("valid timestamp")
}

fn at(offset_secs: i64) -> OffsetDateTime {
    now() + Duration::seconds(offset_secs)
}

fn persistent(name: &str, value: &str, expires: OffsetDateTime) -> Cookie<'static> {
    Cookie::build((name.to_string(), value.to_string()))
        .domain("github.com".to_string())
        .path("/".to_string())
        .secure(true)
        .http_only(true)
        .same_site(SameSite::Lax)
        .expires(expires)
        .build()
}

fn login() -> Vec<Cookie<'static>> {
    vec![persistent("user_session", SECRET, at(14 * 86_400)), persistent("logged_in", "yes", at(365 * 86_400))]
}

/// What GitHub puts on a page that is not logged in (#924).
fn logged_out() -> Vec<Cookie<'static>> {
    vec![persistent("_octo", "GH1.1.123", at(365 * 86_400)), persistent("logged_in", "no", at(365 * 86_400))]
}

#[derive(Default)]
struct FakeStore {
    stored: RefCell<Option<Blob>>,
    writes: Cell<usize>,
    reads: Cell<usize>,
    deletes: Cell<usize>,
    read_error: RefCell<Option<String>>,
    write_error: RefCell<Option<String>>,
}

impl FakeStore {
    fn holding(blob: Blob) -> FakeStore {
        let store = FakeStore::default();
        *store.stored.borrow_mut() = Some(blob);
        store
    }
    fn refusing_reads(code: i32) -> FakeStore {
        let store = FakeStore::default();
        *store.read_error.borrow_mut() = Some(keychain_error("read", code));
        store
    }
    fn fail_writes_with(&self, message: Option<String>) {
        *self.write_error.borrow_mut() = message;
    }
}

impl CookieStore for FakeStore {
    fn read(&self) -> Result<Option<Blob>, String> {
        self.reads.set(self.reads.get() + 1);
        if let Some(e) = self.read_error.borrow().clone() {
            return Err(e);
        }
        Ok(self.stored.borrow().clone())
    }
    fn write(&self, blob: &Blob) -> Result<(), String> {
        if let Some(e) = self.write_error.borrow().clone() {
            return Err(e);
        }
        self.writes.set(self.writes.get() + 1);
        *self.stored.borrow_mut() = Some(blob.clone());
        Ok(())
    }
    fn delete(&self) -> Result<(), String> {
        self.deletes.set(self.deletes.get() + 1);
        *self.stored.borrow_mut() = None;
        Ok(())
    }
}

/// A store that counts every call to `write`, even a refused one.
struct CountingRefusal {
    code: i32,
    attempts: Cell<usize>,
}

impl CookieStore for CountingRefusal {
    fn read(&self) -> Result<Option<Blob>, String> {
        Ok(None)
    }
    fn write(&self, _blob: &Blob) -> Result<(), String> {
        self.attempts.set(self.attempts.get() + 1);
        Err(keychain_error("write", self.code))
    }
    fn delete(&self) -> Result<(), String> {
        Ok(())
    }
}

// ---------------------------------------------------------------------------
// #922 about:blank(純関数)
// ---------------------------------------------------------------------------

#[test]
fn issue922_about_blank_is_the_placeholder_with_or_without_fragment_and_query() {
    for url in ["about:blank", "about:blank#", "about:blank#x", "about:blank?", "about:blank?a=1", "about:blank?a=1#b"] {
        assert!(is_placeholder_url(url), "{url:?} is the blank page the tab is made on");
    }
}

#[test]
fn issue922_real_pages_and_other_about_urls_are_not_the_placeholder() {
    for url in [
        "https://github.com/",
        "https://github.com/about:blank",
        "https://about:blank",
        "http://github.com/",
        "",
        "about:",
        "about:blankx",
        "about:blank/",
        "about:srcdoc",
        "about:home",
        "blank",
        " about:blank",
        "javascript:void(0)",
    ] {
        assert!(!is_placeholder_url(url), "{url:?} is a page (or nothing), not the placeholder");
    }
}

// ---------------------------------------------------------------------------
// #923 拒否(純関数+Saver)
// ---------------------------------------------------------------------------

#[test]
fn issue923_the_denial_codes_are_the_three_of_the_issue() {
    let mut codes = DENIAL_CODES.to_vec();
    codes.sort();
    assert_eq!(codes, vec![-25308, -25293, -128], "errSecUserCanceled, errSecAuthFailed, errSecInteractionNotAllowed");
}

#[test]
fn issue923_keychain_errors_carry_the_code_in_a_fixed_form_that_is_denial_reads() {
    for code in DENIAL_CODES {
        for op in ["read", "write", "delete"] {
            let message = keychain_error(op, code);
            assert!(message.contains(&format!("({code})")), "{message}");
            assert!(message.contains(op), "{message}");
            assert!(is_denial(&message), "{message} is a denial");
        }
    }
    // errSecItemNotFound, errSecDuplicateItem, errSecDecode, success, unknown: not a denial.
    for code in [-25300, -25299, -26275, 0, 1, -1] {
        let message = keychain_error("write", code);
        assert!(!is_denial(&message), "{message} is an ordinary error");
    }
}

#[test]
fn issue923_is_denial_matches_the_code_exactly_and_nothing_else() {
    assert!(is_denial("keychain write failed (-128)"));
    assert!(is_denial("keychain read failed (-25293)"));
    assert!(is_denial("keychain write failed (-25308)"));
    for message in [
        "",
        "keychain write failed",
        "keychain write failed (-1280)",
        "keychain write failed (-12)",
        "keychain write failed (128)",
        "keychain write failed (-252930)",
        "errSecAuthFailed",
        "no keychain on this platform",
        "-128",
    ] {
        assert!(!is_denial(message), "{message:?} is not a denial");
    }
}

#[test]
fn issue923_after_a_denial_the_saver_writes_nothing_more_this_run() {
    for code in DENIAL_CODES {
        let store = CountingRefusal { code, attempts: Cell::new(0) };
        let mut saver = Saver::new(None);
        assert!(!saver.suspended());
        saver.changed(&login(), at(0));
        let first = saver.tick(at(0) + WRITE_DELAY, &store);
        assert!(first.is_err(), "code {code}: the refused write is reported once");
        assert!(is_denial(&first.unwrap_err()), "code {code}: as the denial it was");
        assert_eq!(store.attempts.get(), 1);
        assert!(saver.suspended(), "code {code}: the saver gives up for this run");
        assert_eq!(saver.due(), None, "code {code}: nothing is due any more");

        // 毎秒の tick が続いても、書き手を呼ばない(ダイアログが続かない)。
        for s in 1..=30 {
            assert_eq!(saver.tick(at(s) + WRITE_DELAY, &store), Ok(false), "code {code}: tick {s}");
        }
        assert_eq!(saver.flush(&store), Ok(false), "code {code}: the quit does not ask either");
        assert_eq!(store.attempts.get(), 1, "code {code}: exactly one attempt in the whole run");

        // 次の cookie の変化が来ても同じ。
        let mut later = login();
        later.push(persistent("more", "x", at(3600)));
        saver.changed(&later, at(40));
        assert_eq!(saver.due(), None, "code {code}: a change does not revive the writes");
        assert_eq!(saver.tick(at(40) + WRITE_DELAY, &store), Ok(false));
        assert_eq!(saver.flush(&store), Ok(false));
        assert_eq!(store.attempts.get(), 1);
        assert!(saver.suspended());
    }
}

#[test]
fn issue923_a_denial_at_flush_also_stops_the_writes() {
    let store = CountingRefusal { code: -128, attempts: Cell::new(0) };
    let mut saver = Saver::new(None);
    saver.changed(&login(), at(0));
    assert!(saver.flush(&store).is_err(), "the user pressed Deny at quit / last tab");
    assert_eq!(store.attempts.get(), 1);
    saver.changed(&logged_out(), at(1));
    assert_eq!(saver.flush(&store), Ok(false));
    assert_eq!(saver.tick(at(5), &store), Ok(false));
    assert_eq!(store.attempts.get(), 1);
}

#[test]
fn issue923_an_ordinary_error_still_retries_on_the_next_tick() {
    let store = FakeStore::default();
    let mut saver = Saver::new(None);
    saver.changed(&login(), at(0));
    // errSecDuplicateItem / an unknown message: not a denial.
    for message in [keychain_error("write", -25299), "something else went wrong".to_string()] {
        store.fail_writes_with(Some(message.clone()));
        let failed = saver.tick(at(0) + WRITE_DELAY, &store);
        assert!(failed.is_err(), "{message}: reported");
        assert!(!saver.suspended(), "{message}: not given up");
        assert!(saver.due().is_some(), "{message}: the copy is kept");
    }
    store.fail_writes_with(None);
    assert_eq!(saver.tick(at(5), &store), Ok(true), "written on the next try");
    assert_eq!(store.writes.get(), 1);
    assert_eq!(saver.due(), None);
}

#[test]
fn issue923_a_denial_does_not_leak_cookie_values_through_debug() {
    let store = CountingRefusal { code: -128, attempts: Cell::new(0) };
    let mut saver = Saver::new(None);
    saver.changed(&login(), at(0));
    let _ = saver.flush(&store);
    let shown = format!("{saver:?}");
    assert!(!shown.contains(SECRET), "{shown}");
    assert!(!shown.contains("user_session"), "{shown}");
}

// ---------------------------------------------------------------------------
// #924 読めなかった起動(load_with_outcome・read_only)
// ---------------------------------------------------------------------------

#[test]
fn issue924_load_with_outcome_tells_the_four_cases_apart_and_matches_load() {
    // Loaded
    let good = FakeStore::holding(encode(&login(), now()));
    let (cookies, outcome) = load_with_outcome(&good, now());
    assert_eq!(outcome, LoadOutcome::Loaded);
    assert_eq!(cookies.len(), 2);
    assert_eq!(good.deletes.get(), 0);
    assert_eq!(load(&FakeStore::holding(encode(&login(), now())), now()).len(), 2, "load = load_with_outcome.0");

    // Loaded, even when everything in it has expired meanwhile (the item is fine).
    let expired = FakeStore::holding(encode(&[persistent("short", "v", at(10))], now()));
    let (cookies, outcome) = load_with_outcome(&expired, at(20));
    assert_eq!((cookies.len(), outcome), (0, LoadOutcome::Loaded));
    assert_eq!(expired.deletes.get(), 0);

    // Missing
    let missing = FakeStore::default();
    let (cookies, outcome) = load_with_outcome(&missing, now());
    assert_eq!((cookies.len(), outcome), (0, LoadOutcome::Missing));
    assert_eq!(missing.deletes.get(), 0);
    assert!(load(&FakeStore::default(), now()).is_empty());

    // Broken: deleted once.
    for bad in [b"garbage".to_vec(), br#"{"version":99,"cookies":[]}"#.to_vec(), Vec::new()] {
        let broken = FakeStore::holding(Blob::from_bytes(bad.clone()));
        let (cookies, outcome) = load_with_outcome(&broken, now());
        assert_eq!((cookies.len(), outcome), (0, LoadOutcome::Broken), "{bad:?}");
        assert_eq!(broken.deletes.get(), 1, "{bad:?}");
        assert_eq!(broken.writes.get(), 0);
    }

    // Unreadable: denied / locked / any Err. Nothing deleted, nothing written.
    for code in [-128, -25293, -25308, -25291, -36] {
        let refused = FakeStore::refusing_reads(code);
        *refused.stored.borrow_mut() = Some(encode(&login(), now()));
        let (cookies, outcome) = load_with_outcome(&refused, now());
        assert_eq!((cookies.len(), outcome), (0, LoadOutcome::Unreadable), "code {code}");
        assert_eq!(refused.deletes.get(), 0, "code {code}: the item is kept");
        assert_eq!(refused.writes.get(), 0);
        assert!(load(&FakeStore::refusing_reads(code), now()).is_empty(), "code {code}: load is empty and quiet");
    }
    let other = FakeStore::default();
    *other.read_error.borrow_mut() = Some("no keychain on this platform".to_string());
    assert_eq!(load_with_outcome(&other, now()).1, LoadOutcome::Unreadable);
}

#[test]
fn issue924_load_outcome_is_a_plain_value() {
    assert_eq!(LoadOutcome::Loaded, LoadOutcome::Loaded);
    assert_ne!(LoadOutcome::Loaded, LoadOutcome::Missing);
    assert_ne!(LoadOutcome::Broken, LoadOutcome::Unreadable);
    let copy = LoadOutcome::Unreadable;
    let same = copy;
    assert_eq!(copy, same, "Copy");
    assert!(format!("{:?}", LoadOutcome::Unreadable).contains("Unreadable"), "Debug");
}

#[test]
fn issue924_a_read_only_saver_takes_changes_but_never_writes() {
    let store = FakeStore::holding(encode(&login(), now()));
    let mut saver = Saver::read_only();
    assert!(saver.suspended());
    assert_eq!(saver.due(), None);

    // The page of a run that could not read the keychain puts its logged-out cookies.
    saver.changed(&logged_out(), at(0));
    assert_eq!(saver.due(), None, "nothing is ever due");
    for s in 0..=5 {
        assert_eq!(saver.tick(at(s) + WRITE_DELAY, &store), Ok(false), "tick {s}");
    }
    assert_eq!(saver.flush(&store), Ok(false), "quit / last tab: still nothing");
    assert_eq!(store.writes.get(), 0, "the saved login is not overwritten");
    assert_eq!(*store.stored.borrow(), Some(encode(&login(), now())), "the keychain still holds the login");

    // Even a later change (a login in this run) is not written: the run started blind.
    saver.changed(&login(), at(10));
    assert_eq!(saver.flush(&store), Ok(false));
    assert_eq!(store.writes.get(), 0);
    assert!(saver.suspended());
    let shown = format!("{saver:?}");
    assert!(!shown.contains(SECRET) && !shown.contains("_octo"), "{shown}");
}

#[test]
fn issue924_a_normal_saver_still_writes_when_the_item_was_missing_or_broken() {
    // Missing (first run ever): the logged-out cookies are written as before.
    let missing = FakeStore::default();
    let (loaded, outcome) = load_with_outcome(&missing, now());
    assert_eq!(outcome, LoadOutcome::Missing);
    let mut saver = Saver::new(Some(encode(&loaded, now())));
    assert!(!saver.suspended());
    saver.changed(&logged_out(), at(0));
    assert_eq!(saver.tick(at(0) + WRITE_DELAY, &missing), Ok(true));
    assert_eq!(missing.writes.get(), 1);

    // Broken: deleted at load, then written as before.
    let broken = FakeStore::holding(Blob::from_bytes(b"garbage".to_vec()));
    let (loaded, outcome) = load_with_outcome(&broken, now());
    assert_eq!(outcome, LoadOutcome::Broken);
    let mut saver = Saver::new(Some(encode(&loaded, now())));
    saver.changed(&login(), at(0));
    assert_eq!(saver.flush(&broken), Ok(true));
    assert_eq!(broken.writes.get(), 1);
}

// ---------------------------------------------------------------------------
// ソースの走査(send_state / on_navigation / Keychain の文 / share.rs)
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

/// The argument list of the first `.<method>(` call in `code`.
fn call_args(code: &str, method: &str) -> String {
    let needle = format!(".{method}(");
    let at = code.find(&needle).unwrap_or_else(|| panic!("source must call `{needle}`"));
    let open = at + needle.len() - 1;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
}

fn web_tab_mod() -> String {
    strip_line_comments(&read_source("src/web_tab/mod.rs"))
}

#[test]
fn issue922_send_state_skips_the_placeholder_before_sending() {
    let module = web_tab_mod();
    let body = fn_body(&module, "send_state");
    let check = body.find("is_placeholder_url(").expect("send_state looks at is_placeholder_url");
    let emit = body.find("emit_to(").expect("send_state still emits the state");
    assert!(check < emit, "the placeholder is filtered before the state goes to the page: {body}");
    assert!(body.contains("STATE_EVENT"), "the state event is unchanged");
}

#[test]
fn issue922_the_first_about_blank_does_not_go_through_classify() {
    let module = web_tab_mod();
    let create = fn_body(&module, "web_tab_create");
    assert!(create.contains("\"about:blank\""), "the tab is still made on about:blank (契約10 の 7: the login goes in first)");
    let on_navigation = call_args(&create, "on_navigation");
    let check = on_navigation.find("is_placeholder_url(").expect("on_navigation looks at is_placeholder_url");
    let classify = on_navigation.find("classify(").expect("on_navigation still classifies real navigations");
    assert!(check < classify, "about:blank is let through before classify (no Drop, no debug line): {on_navigation}");
    let between = &on_navigation[check..classify];
    assert!(between.contains("true"), "the placeholder navigation is allowed (`true`): {between}");
}

#[test]
fn issue923_the_keychain_builds_its_errors_with_keychain_error() {
    let vault = strip_line_comments(&read_source("src/web_tab/vault.rs"));
    assert!(vault.contains("pub fn keychain_error("), "the fixed form is a public function");
    assert!(vault.contains("pub fn is_denial("), "the denial check is a public function");
    // The macOS implementation (there is a stub for other platforms too): the one that talks to the keychain.
    let impls: Vec<&str> = vault
        .match_indices("impl CookieStore for Keychain")
        .map(|(at, _)| {
            let open = vault[at..].find('{').expect("impl body") + at;
            &vault[open..=matching_close(&vault, open)]
        })
        .collect();
    assert!(!impls.is_empty(), "Keychain implements CookieStore");
    let keychain_impl = impls
        .iter()
        .find(|body| body.contains("generic_password"))
        .unwrap_or_else(|| panic!("the real Keychain uses security_framework's generic password: {impls:?}"));
    assert!(
        keychain_impl.matches("keychain_error(").count() >= 3,
        "read / write / delete build their error text with keychain_error: {keychain_impl}"
    );
    assert!(!keychain_impl.contains("format!(\"keychain"), "no hand-written error text in the Keychain: {keychain_impl}");
    let saver_impl_at = vault.find("impl Saver").expect("impl Saver");
    let saver_open = vault[saver_impl_at..].find('{').expect("impl body") + saver_impl_at;
    let saver_close = matching_close(&vault, saver_open);
    assert!(vault[saver_open..=saver_close].contains("is_denial("), "Saver decides to give up with is_denial");
}

#[test]
fn issue924_share_builds_a_read_only_saver_when_the_keychain_was_unreadable() {
    let share = strip_line_comments(&read_source("src/web_tab/share.rs"));
    assert!(share.contains("load_with_outcome("), "share.rs reads the keychain with load_with_outcome");
    assert!(share.contains("Unreadable"), "share.rs looks at LoadOutcome::Unreadable");
    assert!(share.contains("read_only("), "share.rs makes a read-only Saver for that run");
    assert!(share.contains("Saver::new("), "the other outcomes keep the normal Saver");
}
