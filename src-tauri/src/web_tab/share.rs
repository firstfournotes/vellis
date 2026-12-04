//! 契約10 の 1・6・7(段階1b): one login across the Web tabs.
//!
//! Each Web tab's webview has a data store of its own that writes nothing to
//! disk (wry's `incognito`). Vellis keeps the cookie jar they share: a new tab
//! gets the whole jar before its page loads; every [`COOKIE_POLL_MS`] the tabs'
//! cookies are read, what a tab changed goes into the jar and on to the other
//! tabs, and the jar's persistent cookies go to the keychain through
//! [`vault::Saver`].
//!
//! `Webview::cookies()` waits for the main thread, so everything here runs on
//! threads of its own — never on the main thread (a sync command or an event
//! handler would wait for itself). The jar's lock is held across those waits;
//! the main thread only ever takes the saver's lock, which is never held
//! across one.

use std::collections::{BTreeMap, HashMap};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use tauri::{AppHandle, Manager, Runtime, Url};

use super::vault::{self, cookie::time::OffsetDateTime, Cookie, Keychain, LoadOutcome, Saver};
use super::WebTabs;

/// How often the Web tabs' cookies are read (契約10 の 6: the write follows
/// about a second after a change, so a second here keeps the two in step).
pub const COOKIE_POLL_MS: u64 = 1000;

type Key = (String, String, String);
type Jar = BTreeMap<Key, Cookie<'static>>;

fn key(c: &Cookie<'_>) -> Key {
    (c.domain().unwrap_or("").to_string(), c.path().unwrap_or("").to_string(), c.name().to_string())
}

/// Same cookie as far as a page can tell (the expiry to the second: WebKit
/// may hand back a rounded one).
fn same(a: &Cookie<'_>, b: &Cookie<'_>) -> bool {
    a.value() == b.value()
        && a.expires_datetime().map(|t| t.unix_timestamp()) == b.expires_datetime().map(|t| t.unix_timestamp())
        && a.secure().unwrap_or(false) == b.secure().unwrap_or(false)
        && a.http_only().unwrap_or(false) == b.http_only().unwrap_or(false)
        && a.same_site() == b.same_site()
}

fn jar_of(cookies: Vec<Cookie<'static>>) -> Jar {
    cookies.into_iter().map(|c| (key(&c), c)).collect()
}

#[derive(Default)]
struct Shared {
    /// `None` until the keychain was read (the first Web tab of the run).
    jar: Option<Jar>,
    /// What each seeded tab is known to hold.
    seen: HashMap<String, Jar>,
}

#[derive(Default)]
pub struct CookieShare {
    shared: Mutex<Shared>,
    saver: Mutex<Option<Saver>>,
    polling: AtomicBool,
}

impl CookieShare {
    /// The jar, read from the keychain the first time (契約10 の 7).
    fn jar<'a>(&self, shared: &'a mut Shared) -> &'a mut Jar {
        shared.jar.get_or_insert_with(|| {
            let now = OffsetDateTime::now_utc();
            let (loaded, outcome) = vault::load_with_outcome(&Keychain, now);
            // Issue #924: when the keychain did not give the item (denied,
            // locked), what it holds is unknown — this run must not overwrite it.
            let saver = match outcome {
                LoadOutcome::Unreadable => Saver::read_only(),
                LoadOutcome::Loaded | LoadOutcome::Missing | LoadOutcome::Broken => {
                    Saver::new(Some(vault::encode(&loaded, now)))
                }
            };
            *self.saver.lock().unwrap() = Some(saver);
            jar_of(loaded)
        })
    }

    /// 契約10 の 6: write when the time has come; `flush` writes now.
    fn save(&self, flush: bool) {
        let mut saver = self.saver.lock().unwrap();
        let Some(saver) = saver.as_mut() else {
            return;
        };
        let written = if flush { saver.flush(&Keychain) } else { saver.tick(OffsetDateTime::now_utc(), &Keychain) };
        if let Err(e) = written {
            tracing::warn!("web_tab: saving the login failed: {}", e);
        }
    }

    /// The app quits: write what is pending (the main thread may call this:
    /// it takes the saver's lock only).
    pub fn flush(&self) {
        self.save(true);
    }

    /// Read the tabs in `labels`, take what they changed into the jar and
    /// hand it to the others. `None`-seeded tabs are skipped.
    fn sync<R: Runtime>(&self, app: &AppHandle<R>, labels: &[String]) {
        let mut shared = self.shared.lock().unwrap();
        if shared.jar.is_none() {
            return;
        }
        // A tab that is closing (not listed, its webview still there) is kept
        // until `sync_and_close` has taken its last changes.
        shared.seen.retain(|label, _| labels.contains(label) || app.get_webview(label).is_some());
        let mut changed: Vec<(Key, Option<Cookie<'static>>)> = Vec::new();
        for label in labels {
            let Some(seen) = shared.seen.get(label) else {
                continue;
            };
            let Some(webview) = app.get_webview(label) else {
                continue;
            };
            let Ok(now) = webview.cookies() else {
                continue;
            };
            let now = jar_of(now);
            for (k, c) in &now {
                if !seen.get(k).is_some_and(|s| same(s, c)) {
                    changed.push((k.clone(), Some(c.clone())));
                }
            }
            for k in seen.keys() {
                if !now.contains_key(k) {
                    changed.push((k.clone(), None));
                }
            }
            shared.seen.insert(label.clone(), now);
        }
        if changed.is_empty() {
            return;
        }
        let jar = self.jar(&mut shared);
        for (k, c) in &changed {
            match c {
                Some(c) => jar.insert(k.clone(), c.clone()),
                None => jar.remove(k),
            };
        }
        // The jar's final value of each changed cookie goes to every tab that
        // does not hold it (the source too, if two tabs changed it at once).
        let jar = jar.clone();
        let Shared { seen, .. } = &mut *shared;
        for (label, held) in seen.iter_mut() {
            let Some(webview) = app.get_webview(label) else {
                continue;
            };
            for (k, _) in &changed {
                let wanted = jar.get(k);
                let has = held.get(k);
                if let Some(c) = wanted {
                    let up_to_date = has.is_some_and(|h| same(h, c));
                    if !up_to_date && webview.set_cookie(c.clone()).is_ok() {
                        held.insert(k.clone(), c.clone());
                    }
                } else if let Some(h) = has {
                    if webview.delete_cookie(h.clone()).is_ok() {
                        held.remove(k);
                    }
                }
            }
        }
        let all: Vec<Cookie<'static>> = jar.into_values().collect();
        if let Some(saver) = self.saver.lock().unwrap().as_mut() {
            saver.changed(&all, OffsetDateTime::now_utc());
        }
    }
}

/// A new Web tab (契約10 の 1・7): put the jar into its store, then load
/// `start`. Off the main thread. Starts the polling if it is not running.
pub fn seed_and_load<R: Runtime>(app: AppHandle<R>, label: String, start: Url) {
    std::thread::spawn(move || {
        let tabs = app.state::<WebTabs>();
        let share = &tabs.share;
        {
            let mut shared = share.shared.lock().unwrap();
            let Some(webview) = app.get_webview(&label) else {
                return;
            };
            let jar = share.jar(&mut shared).clone();
            for c in jar.values() {
                if webview.set_cookie(c.clone()).is_err() {
                    tracing::warn!("web_tab: {} could not take a saved cookie", label);
                }
            }
            // A round trip through the main thread: every cookie above is in
            // the store before the page is asked for (and this is what it holds).
            let held = webview.cookies().map(jar_of).unwrap_or(jar);
            shared.seen.insert(label.clone(), held);
            if let Err(e) = webview.navigate(start) {
                tracing::warn!("web_tab: {} could not start loading: {}", label, e);
            }
        }
        start_polling(&app);
    });
}

/// A Web tab is closing (契約10 の 6): take what it changed last, close it,
/// and write at once when it was the last one. Off the main thread.
pub fn sync_and_close<R: Runtime>(app: AppHandle<R>, webview: tauri::Webview<R>) {
    std::thread::spawn(move || {
        let tabs = app.state::<WebTabs>();
        let mut labels = tabs.labels();
        labels.push(webview.label().to_string());
        tabs.share.sync(&app, &labels);
        if let Err(e) = webview.close() {
            tracing::warn!("web_tab: closing {} failed: {}", webview.label(), e);
        }
        tabs.share.shared.lock().unwrap().seen.remove(webview.label());
        if tabs.labels().is_empty() {
            tabs.share.flush();
        }
    });
}

fn start_polling<R: Runtime>(app: &AppHandle<R>) {
    let tabs = app.state::<WebTabs>();
    if tabs.share.polling.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_millis(COOKIE_POLL_MS));
        let tabs = app.state::<WebTabs>();
        let labels = tabs.labels();
        if labels.is_empty() {
            // The last Web tab is gone (closed, or its window): write now and stop.
            tabs.share.flush();
            tabs.share.polling.store(false, Ordering::SeqCst);
            // A tab made just now restarts the loop here (its own start lost the race).
            if tabs.labels().is_empty() || tabs.share.polling.swap(true, Ordering::SeqCst) {
                break;
            }
            continue;
        }
        tabs.share.sync(&app, &labels);
        tabs.share.save(false);
    });
}
