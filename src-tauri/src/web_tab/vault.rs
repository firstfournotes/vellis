//! 要件93 段階1b(決定 (m)〜(p)・契約10 の 5〜8): the Web tabs' login kept in
//! the keychain instead of a WebKit data store on disk.
//!
//! The persistent, unexpired cookies of the Web tabs go into one generic
//! password item (service `com.tetsuo.vellis.web-tab`, account `cookies`, not
//! synchronised — this Mac only). They are written about a second after they
//! change ([`Saver`]) and put back into the Web tabs before the first page
//! loads ([`load`]). The keychain is read and written only here; cookie values
//! never reach a log line, a `Debug` output or the page.
//!
//! The shape of this module is fixed by `docs/requirements/req-93-1b-interfaces.md`.

use std::path::Path;

use serde::{Deserialize, Serialize};

pub use tauri::webview::cookie::{self, Cookie, SameSite};

use cookie::time::OffsetDateTime;

/// 契約10 の 5: the keychain item.
pub const SERVICE: &str = "com.tetsuo.vellis.web-tab";
pub const ACCOUNT: &str = "cookies";
/// The version of the blob's shape.
pub const FORMAT_VERSION: u32 = 1;
/// 契約10 の 6: changes are gathered this long before one write.
pub const WRITE_DELAY: cookie::time::Duration = cookie::time::Duration::seconds(1);
/// 契約13 の 7: the data store identifier of 段階1, used only to remove that store (契約10 の 8).
pub const LEGACY_STORE_ID: [u8; 16] = *b"vellis-web-tab-1";

// ---------------------------------------------------------------------------
// The blob (AC-93-18)
// ---------------------------------------------------------------------------

/// What goes into the keychain item. Its `Debug` shows the size only.
#[derive(Clone, PartialEq, Eq)]
pub struct Blob {
    bytes: Vec<u8>,
}

impl Blob {
    pub fn from_bytes(bytes: Vec<u8>) -> Blob {
        Blob { bytes }
    }

    pub fn as_bytes(&self) -> &[u8] {
        &self.bytes
    }

    pub fn len(&self) -> usize {
        self.bytes.len()
    }

    pub fn is_empty(&self) -> bool {
        self.bytes.is_empty()
    }
}

impl std::fmt::Debug for Blob {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Blob({} bytes)", self.bytes.len())
    }
}

#[derive(Serialize, Deserialize)]
struct Stored {
    version: u32,
    cookies: Vec<StoredCookie>,
}

#[derive(Serialize, Deserialize)]
struct StoredCookie {
    name: String,
    value: String,
    domain: Option<String>,
    path: Option<String>,
    /// Unix seconds.
    expires: i64,
    secure: bool,
    http_only: bool,
    same_site: Option<StoredSameSite>,
}

#[derive(Serialize, Deserialize, Clone, Copy)]
enum StoredSameSite {
    Strict,
    Lax,
    None,
}

impl From<SameSite> for StoredSameSite {
    fn from(s: SameSite) -> Self {
        match s {
            SameSite::Strict => StoredSameSite::Strict,
            SameSite::Lax => StoredSameSite::Lax,
            SameSite::None => StoredSameSite::None,
        }
    }
}

impl From<StoredSameSite> for SameSite {
    fn from(s: StoredSameSite) -> Self {
        match s {
            StoredSameSite::Strict => SameSite::Strict,
            StoredSameSite::Lax => SameSite::Lax,
            StoredSameSite::None => SameSite::None,
        }
    }
}

/// The expiry of a persistent cookie still alive at `now`; `None` for a
/// session cookie or one that has expired (`expires <= now`).
fn alive_until(c: &Cookie<'_>, now: OffsetDateTime) -> Option<i64> {
    let expires = c.expires_datetime()?;
    (expires > now).then_some(expires.unix_timestamp())
}

/// 契約10 の 5: the persistent cookies still alive at `now`, in a stable order
/// (domain, path, name) — the same set gives the same blob.
pub fn encode(cookies: &[Cookie<'static>], now: OffsetDateTime) -> Blob {
    let mut kept: Vec<StoredCookie> = cookies
        .iter()
        .filter_map(|c| {
            let expires = alive_until(c, now)?;
            Some(StoredCookie {
                name: c.name().to_string(),
                value: c.value().to_string(),
                domain: c.domain().map(str::to_string),
                path: c.path().map(str::to_string),
                expires,
                secure: c.secure().unwrap_or(false),
                http_only: c.http_only().unwrap_or(false),
                same_site: c.same_site().map(StoredSameSite::from),
            })
        })
        .collect();
    kept.sort_by(|a, b| (&a.domain, &a.path, &a.name).cmp(&(&b.domain, &b.path, &b.name)));
    kept.dedup_by(|a, b| (&a.domain, &a.path, &a.name) == (&b.domain, &b.path, &b.name));
    let stored = Stored { version: FORMAT_VERSION, cookies: kept };
    // Serialising plain strings, numbers and booleans does not fail.
    Blob::from_bytes(serde_json::to_vec(&stored).unwrap_or_default())
}

/// The blob back as cookies, without those expired by `now`. A broken blob or
/// one of another version → `None`.
pub fn decode(blob: &Blob, now: OffsetDateTime) -> Option<Vec<Cookie<'static>>> {
    let stored: Stored = serde_json::from_slice(blob.as_bytes()).ok()?;
    if stored.version != FORMAT_VERSION {
        return None;
    }
    let mut out = Vec::with_capacity(stored.cookies.len());
    for c in stored.cookies {
        let expires = OffsetDateTime::from_unix_timestamp(c.expires).ok()?;
        if expires <= now {
            continue;
        }
        let mut built = Cookie::build((c.name, c.value)).secure(c.secure).http_only(c.http_only).expires(expires);
        if let Some(domain) = c.domain {
            built = built.domain(domain);
        }
        if let Some(path) = c.path {
            built = built.path(path);
        }
        if let Some(same_site) = c.same_site {
            built = built.same_site(SameSite::from(same_site));
        }
        out.push(built.build());
    }
    Some(out)
}

// ---------------------------------------------------------------------------
// The keychain item (AC-93-19)
// ---------------------------------------------------------------------------

/// 契約10 の 5・7: the attributes of the one generic password item.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ItemAttributes {
    pub service: String,
    pub account: String,
    /// `false`: kSecAttrSynchronizable is not set — this Mac only, never iCloud Keychain.
    pub synchronizable: bool,
}

pub fn item_attributes() -> ItemAttributes {
    ItemAttributes { service: SERVICE.to_string(), account: ACCOUNT.to_string(), synchronizable: false }
}

/// Where the blob is kept. [`Keychain`] is the real one.
pub trait CookieStore {
    /// No item → `Ok(None)`.
    fn read(&self) -> Result<Option<Blob>, String>;
    fn write(&self, blob: &Blob) -> Result<(), String>;
    fn delete(&self) -> Result<(), String>;
}

/// The login keychain's generic password item ([`item_attributes`]).
pub struct Keychain;

/// Issue #923: the OSStatus codes of a refusal — errSecUserCanceled (the user
/// pressed Deny), errSecAuthFailed, errSecInteractionNotAllowed (no dialog
/// could be shown). After one, the run writes no more (no dialog every second).
pub const DENIAL_CODES: [i32; 3] = [-128, -25293, -25308];

/// The one form of a keychain error: "keychain <op> failed (<code>)". The
/// code is the OSStatus; nothing of the item's content is in it.
pub fn keychain_error(op: &str, code: i32) -> String {
    format!("keychain {op} failed ({code})")
}

/// Whether an error made by [`keychain_error`] is a refusal ([`DENIAL_CODES`]).
pub fn is_denial(message: &str) -> bool {
    let Some(inner) = message.strip_suffix(')') else {
        return false;
    };
    let Some(open) = inner.rfind('(') else {
        return false;
    };
    inner[open + 1..].parse::<i32>().is_ok_and(|code| DENIAL_CODES.contains(&code))
}

#[cfg(target_os = "macos")]
mod keychain {
    use security_framework::passwords::{
        delete_generic_password_options, generic_password, set_generic_password_options, PasswordOptions,
    };

    use super::{item_attributes, Blob, CookieStore, Keychain};

    use super::keychain_error;

    /// errSecItemNotFound
    const ITEM_NOT_FOUND: i32 = -25300;

    fn options() -> PasswordOptions {
        let attrs = item_attributes();
        let mut options = PasswordOptions::new_generic_password(&attrs.service, &attrs.account);
        options.set_access_synchronized(Some(attrs.synchronizable));
        options
    }

    impl CookieStore for Keychain {
        fn read(&self) -> Result<Option<Blob>, String> {
            match generic_password(options()) {
                Ok(bytes) => Ok(Some(Blob::from_bytes(bytes))),
                Err(e) if e.code() == ITEM_NOT_FOUND => Ok(None),
                Err(e) => Err(keychain_error("read", e.code())),
            }
        }

        fn write(&self, blob: &Blob) -> Result<(), String> {
            set_generic_password_options(blob.as_bytes(), options()).map_err(|e| keychain_error("write", e.code()))
        }

        fn delete(&self) -> Result<(), String> {
            match delete_generic_password_options(options()) {
                Ok(()) => Ok(()),
                Err(e) if e.code() == ITEM_NOT_FOUND => Ok(()),
                Err(e) => Err(keychain_error("delete", e.code())),
            }
        }
    }
}

#[cfg(not(target_os = "macos"))]
impl CookieStore for Keychain {
    fn read(&self) -> Result<Option<Blob>, String> {
        Err("no keychain on this platform".into())
    }
    fn write(&self, _blob: &Blob) -> Result<(), String> {
        Err("no keychain on this platform".into())
    }
    fn delete(&self) -> Result<(), String> {
        Ok(())
    }
}

/// What reading the keychain at start found (Issue #924).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LoadOutcome {
    /// The item was there and read (even if everything in it has expired).
    Loaded,
    /// No item.
    Missing,
    /// The item was broken; it was deleted.
    Broken,
    /// The keychain did not give it (denied, locked): the item is kept, and
    /// the run must not overwrite it ([`Saver::read_only`]).
    Unreadable,
}

/// 契約10 の 7: the cookies to put into the first Web tab. No item, a refusal
/// (locked, denied) → none, and the item stays. A broken item → none, and the
/// item is deleted. Never fails.
pub fn load(store: &dyn CookieStore, now: OffsetDateTime) -> Vec<Cookie<'static>> {
    load_with_outcome(store, now).0
}

/// [`load`], telling also what was found.
pub fn load_with_outcome(store: &dyn CookieStore, now: OffsetDateTime) -> (Vec<Cookie<'static>>, LoadOutcome) {
    match store.read() {
        Ok(None) => (Vec::new(), LoadOutcome::Missing),
        Ok(Some(blob)) => match decode(&blob, now) {
            Some(cookies) => (cookies, LoadOutcome::Loaded),
            None => {
                tracing::warn!("web_tab: the saved login could not be read ({} bytes); it is removed", blob.len());
                if let Err(e) = store.delete() {
                    tracing::warn!("web_tab: removing the unreadable saved login failed: {}", e);
                }
                (Vec::new(), LoadOutcome::Broken)
            }
        },
        Err(e) => {
            tracing::warn!("web_tab: the saved login is not available: {}", e);
            (Vec::new(), LoadOutcome::Unreadable)
        }
    }
}

// ---------------------------------------------------------------------------
// Writing (AC-93-21)
// ---------------------------------------------------------------------------

/// 契約10 の 6: gathers changes and writes once, [`WRITE_DELAY`] after the
/// last one. Its `Debug` shows whether a write is pending and when.
pub struct Saver {
    last_written: Option<Blob>,
    pending: Option<Blob>,
    due: Option<OffsetDateTime>,
    /// Writes nothing more this run: the keychain refused (Issue #923), or it
    /// could not be read at start (Issue #924).
    suspended: bool,
}

impl Saver {
    /// `last_written` = what the keychain held at start (so the same content
    /// is not written again).
    pub fn new(last_written: Option<Blob>) -> Saver {
        Saver { last_written, pending: None, due: None, suspended: false }
    }

    /// Issue #924: a Saver that writes nothing (the keychain could not be read
    /// at start, so what the item holds is unknown and must not be overwritten).
    pub fn read_only() -> Saver {
        Saver { last_written: None, pending: None, due: None, suspended: true }
    }

    /// Whether this Saver writes nothing more ([`Saver::read_only`], or after a refusal).
    pub fn suspended(&self) -> bool {
        self.suspended
    }

    /// The cookies changed (all of them now): keep a copy and move the write
    /// to `now + WRITE_DELAY`.
    pub fn changed(&mut self, cookies: &[Cookie<'static>], now: OffsetDateTime) {
        if self.suspended {
            // Taken, and dropped: nothing is written this run.
            return;
        }
        self.pending = Some(encode(cookies, now));
        self.due = Some(now + WRITE_DELAY);
    }

    pub fn due(&self) -> Option<OffsetDateTime> {
        if self.suspended {
            return None;
        }
        self.pending.as_ref().and(self.due)
    }

    /// Write when the time has come. `Ok(false)`: not yet, nothing pending, or
    /// the same content as last written (the copy is dropped). A failed write
    /// keeps the copy for the next tick — unless it was a refusal
    /// ([`is_denial`]): that one is returned, and nothing is written any more
    /// this run (Issue #923).
    pub fn tick(&mut self, now: OffsetDateTime, store: &dyn CookieStore) -> Result<bool, String> {
        match self.due() {
            Some(due) if due <= now => self.write(store),
            _ => Ok(false),
        }
    }

    /// The last Web tab closed / the app quits: write now (unless unchanged).
    pub fn flush(&mut self, store: &dyn CookieStore) -> Result<bool, String> {
        self.write(store)
    }

    fn write(&mut self, store: &dyn CookieStore) -> Result<bool, String> {
        if self.suspended {
            return Ok(false);
        }
        let Some(pending) = self.pending.as_ref() else {
            return Ok(false);
        };
        if self.last_written.as_ref() == Some(pending) {
            self.pending = None;
            self.due = None;
            return Ok(false);
        }
        if let Err(e) = store.write(pending) {
            if is_denial(&e) {
                self.suspended = true;
                self.pending = None;
                self.due = None;
            }
            return Err(e);
        }
        self.last_written = self.pending.take();
        self.due = None;
        Ok(true)
    }
}

impl std::fmt::Debug for Saver {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Saver")
            .field("pending", &self.pending.is_some())
            .field("due", &self.due())
            .field("suspended", &self.suspended)
            .finish()
    }
}

// ---------------------------------------------------------------------------
// The store of 段階1 (AC-93-20・契約10 の 8)
// ---------------------------------------------------------------------------

/// [`LEGACY_STORE_ID`] spelt as WebKit names its folder (lower case).
pub fn legacy_store_uuid() -> String {
    let hex: String = LEGACY_STORE_ID.iter().map(|b| format!("{b:02x}")).collect();
    format!("{}-{}-{}-{}-{}", &hex[0..8], &hex[8..12], &hex[12..16], &hex[16..20], &hex[20..32])
}

/// Whether a folder name is that UUID (case ignored).
pub fn is_legacy_store_dir(name: &str) -> bool {
    name.eq_ignore_ascii_case(&legacy_store_uuid())
}

/// Remove the 段階1 store from `~/Library/WebKit/<bundle id>/WebsiteDataStore`
/// — that one folder only. `Ok(true)` when it was removed, `Ok(false)` when
/// there was none (or no base folder).
pub fn remove_legacy_store(website_data_store_dir: &Path) -> std::io::Result<bool> {
    let entries = match std::fs::read_dir(website_data_store_dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(e) => return Err(e),
    };
    let mut removed = false;
    for entry in entries {
        let entry = entry?;
        let name = entry.file_name();
        if !name.to_str().is_some_and(is_legacy_store_dir) {
            continue;
        }
        if entry.file_type()?.is_dir() {
            std::fs::remove_dir_all(entry.path())?;
            removed = true;
        }
    }
    Ok(removed)
}
