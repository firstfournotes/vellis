//! Built-in terminal (requirements.md #76).
//!
//! The PTY under the terminal content (段階1a). The pure rules live here
//! — which windows may use a terminal, which shell starts, the environment it
//! gets, where it starts, flow control, when closing asks — and the sessions
//! themselves in [`session`].
//!
//! Nothing from the web side decides what runs: the Tauri commands
//! (`commands::terminal`) take no program, arguments or environment
//! (契約16-3). The internal API ([`session::SpawnSpec`]) does take a program,
//! so tests can start `/bin/sh`.

pub mod session;

use std::path::{Path, PathBuf};
use std::time::Duration;

/// Output is sent in batches: whatever was read within this time, or
/// [`BATCH_MAX_BYTES`], whichever comes first (契約8).
pub const BATCH_INTERVAL: Duration = Duration::from_millis(4);
/// The other bound of a batch (契約8).
pub const BATCH_MAX_BYTES: usize = 64 * 1024;
/// One read from the PTY. Smaller than a batch so a batch gathers several.
pub const READ_CHUNK_BYTES: usize = 16 * 1024;
/// Reading stops once this many bytes are sent but not yet acknowledged by
/// the frontend (契約8 高水位).
pub const FLOW_HIGH_WATER: usize = 1024 * 1024;
/// ...and resumes once the unacknowledged bytes fall below this (低水位).
pub const FLOW_LOW_WATER: usize = 256 * 1024;
/// Closing a session sends SIGHUP, waits this long and then SIGKILLs what is
/// left (契約7).
pub const KILL_GRACE: Duration = Duration::from_secs(2);
/// The most a single `terminal_write` may carry (契約8).
pub const MAX_WRITE_BYTES: usize = 1024 * 1024;
/// The shell when neither the account nor `SHELL` names a usable one (契約3).
pub const FALLBACK_SHELL: &str = "/bin/zsh";
/// `LANG` when the macOS locale has no matching system locale (契約4).
pub const FALLBACK_LANG: &str = "en_US.UTF-8";

/// Variables a terminal never inherits: the marks of the terminal (or the
/// Claude Code session) Vellis itself was started from (契約4). `CLAUDECODE`
/// in particular makes `claude` refuse to start, thinking it is nested.
pub const STRIPPED_ENV: &[&str] = &[
    "TERM_SESSION_ID",
    "ITERM_SESSION_ID",
    "ITERM_PROFILE",
    "LC_TERMINAL",
    "LC_TERMINAL_VERSION",
    "TMUX",
    "TMUX_PANE",
    "STY",
    "WINDOWID",
    "KITTY_WINDOW_ID",
    "WEZTERM_PANE",
    "SHLVL",
    "OLDPWD",
    "CLAUDECODE",
    "CLAUDE_CODE_ENTRYPOINT",
    "CLAUDE_CODE_SSE_PORT",
];
/// Prefixes stripped the same way (契約4).
pub const STRIPPED_ENV_PREFIXES: &[&str] = &["VSCODE_"];

/// Whether the window `label` may use the terminal commands (契約16-1): only
/// document windows — `main` and `vellis-<digits>`. Print windows and any
/// other label are refused.
pub fn terminal_allowed(label: &str) -> bool {
    if label == "main" {
        return true;
    }
    match label.strip_prefix("vellis-") {
        Some(n) => !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()),
        None => false,
    }
}

fn is_executable_file(path: &str) -> bool {
    let p = Path::new(path);
    if !p.is_absolute() || !p.is_file() {
        return false;
    }
    let Ok(c) = std::ffi::CString::new(path) else {
        return false;
    };
    // SAFETY: `c` is a valid NUL-terminated string for the duration of the call.
    unsafe { libc::access(c.as_ptr(), libc::X_OK) == 0 }
}

/// The shell to start (契約3): the account's shell, then `SHELL`, then
/// [`FALLBACK_SHELL`] — the first that is an absolute path to an executable.
pub fn resolve_login_shell(account: Option<&str>, env_shell: Option<&str>) -> String {
    [account, env_shell]
        .into_iter()
        .flatten()
        .find(|s| is_executable_file(s))
        .map(str::to_string)
        .unwrap_or_else(|| FALLBACK_SHELL.to_string())
}

/// The account's shell (`pw_shell` of `getpwuid(getuid())`).
pub fn account_shell() -> Option<String> {
    // SAFETY: getpwuid returns a pointer into static storage or NULL; the
    // string is copied out before anything else can call it on this thread.
    unsafe {
        let pw = libc::getpwuid(libc::getuid());
        if pw.is_null() || (*pw).pw_shell.is_null() {
            return None;
        }
        std::ffi::CStr::from_ptr((*pw).pw_shell)
            .to_str()
            .ok()
            .map(str::to_string)
    }
}

/// `LANG` for a terminal started without one (契約4): the macOS locale
/// (`ja_JP`) as `ja_JP.UTF-8` when the system has that locale, otherwise
/// [`FALLBACK_LANG`].
pub fn default_lang<S: AsRef<str>>(apple_locale: Option<&str>, available: &[S]) -> String {
    let Some(locale) = apple_locale else {
        return FALLBACK_LANG.to_string();
    };
    // `ja_JP@calendar=japanese` → `ja_JP`
    let base = locale.split('@').next().unwrap_or("").trim();
    if base.is_empty() {
        return FALLBACK_LANG.to_string();
    }
    let candidate = format!("{base}.UTF-8");
    if available.iter().any(|a| a.as_ref() == candidate) {
        candidate
    } else {
        FALLBACK_LANG.to_string()
    }
}

/// The macOS locale from the global defaults (`AppleLocale`).
pub fn apple_locale() -> Option<String> {
    let out = std::process::Command::new("/usr/bin/defaults")
        .args(["read", "-g", "AppleLocale"])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let s = String::from_utf8(out.stdout).ok()?.trim().to_string();
    (!s.is_empty()).then_some(s)
}

/// The locales the system has (`/usr/share/locale`).
pub fn available_locales() -> Vec<String> {
    std::fs::read_dir("/usr/share/locale")
        .map(|dir| {
            dir.flatten()
                .filter_map(|e| e.file_name().into_string().ok())
                .collect()
        })
        .unwrap_or_default()
}

/// Adds `LANG` from `lang()` when none of `LANG`, `LC_ALL`, `LC_CTYPE` is set
/// (an app started from Finder has none).
pub fn ensure_lang(env: &mut Vec<(String, String)>, lang: impl FnOnce() -> String) {
    let has_locale = env
        .iter()
        .any(|(k, v)| matches!(k.as_str(), "LANG" | "LC_ALL" | "LC_CTYPE") && !v.is_empty());
    if !has_locale {
        env.retain(|(k, _)| k != "LANG");
        env.push(("LANG".into(), lang()));
    }
}

/// What `terminal_env` sets besides what it inherits.
pub struct TerminalEnvContext<'a> {
    /// The working directory (`PWD`).
    pub cwd: &'a str,
    /// The app's version (`TERM_PROGRAM_VERSION`).
    pub app_version: &'a str,
}

/// The child's environment, built from the app's own (契約4): inherited as
/// is, minus [`STRIPPED_ENV`] and [`STRIPPED_ENV_PREFIXES`], plus `TERM`,
/// `COLORTERM`, `TERM_PROGRAM(_VERSION)` and `PWD`. `LANG` is added — from
/// `lang()` — only when none of `LANG`, `LC_ALL`, `LC_CTYPE` is there.
pub fn terminal_env(
    base: impl IntoIterator<Item = (String, String)>,
    ctx: &TerminalEnvContext<'_>,
    lang: impl FnOnce() -> String,
) -> Vec<(String, String)> {
    const SET: &[&str] = &["TERM", "COLORTERM", "TERM_PROGRAM", "TERM_PROGRAM_VERSION", "PWD"];
    let mut env: Vec<(String, String)> = base
        .into_iter()
        .filter(|(k, _)| {
            !STRIPPED_ENV.contains(&k.as_str())
                && !STRIPPED_ENV_PREFIXES.iter().any(|p| k.starts_with(p))
                && !SET.contains(&k.as_str())
        })
        .collect();
    ensure_lang(&mut env, lang);
    env.push(("TERM".into(), "xterm-256color".into()));
    env.push(("COLORTERM".into(), "truecolor".into()));
    env.push(("TERM_PROGRAM".into(), "Vellis".into()));
    env.push(("TERM_PROGRAM_VERSION".into(), ctx.app_version.into()));
    env.push(("PWD".into(), ctx.cwd.into()));
    env
}

fn file_uri_path(uri: &str) -> Result<String, String> {
    let rest = uri
        .strip_prefix("file://")
        .ok_or_else(|| format!("not a local folder: {uri}"))?;
    let decoded = percent_encoding::percent_decode_str(rest)
        .decode_utf8()
        .map_err(|_| format!("not a valid path: {uri}"))?
        .into_owned();
    if !decoded.starts_with('/') {
        return Err(format!("not an absolute path: {uri}"));
    }
    let trimmed = decoded.trim_end_matches('/');
    Ok(if trimmed.is_empty() { "/".to_string() } else { trimmed.to_string() })
}

/// The working directory, if it is the root or under it (契約5・16-4): the
/// same literal rules as `ensure_within_root` — no `..`, nothing outside the
/// root, and `/a/notes-other` is not under `/a/notes`. A trailing slash and
/// percent-encoding make no difference.
pub fn validate_terminal_cwd(root: &str, cwd: &str) -> Result<PathBuf, String> {
    let root_path = file_uri_path(root)?;
    let cwd_path = file_uri_path(cwd)?;
    if Path::new(&cwd_path)
        .components()
        .any(|c| matches!(c, std::path::Component::ParentDir))
    {
        return Err(format!("refusing a path with '..': {cwd}"));
    }
    let inside = cwd_path == root_path
        || root_path == "/"
        || cwd_path.starts_with(&format!("{root_path}/"));
    if inside {
        Ok(PathBuf::from(cwd_path))
    } else {
        Err(format!("{cwd} is outside the root {root}"))
    }
}

/// Whether closing must ask (契約7): something other than the shell holds
/// the foreground.
pub fn needs_close_confirmation(shell_pgid: i32, foreground_pgid: i32) -> bool {
    shell_pgid != foreground_pgid
}

/// The quit confirmation (契約7・AC-76-25): Command + Q while a terminal of
/// any window is running something asks once.
pub const QUIT_CONFIRMATION_TITLE: &str = "Quit Vellis?";
/// The button that quits anyway.
pub const QUIT_BUTTON: &str = "Quit";
/// The button that keeps Vellis running.
pub const CANCEL_BUTTON: &str = "Cancel";

/// The body of the quit confirmation for `busy` running terminals.
pub fn quit_confirmation_message(busy: usize) -> String {
    if busy == 1 {
        "Processes are still running in 1 terminal.".to_string()
    } else {
        format!("Processes are still running in {busy} terminals.")
    }
}

/// Whether a terminal closes when its shell ends (契約7): only on 0.
pub fn should_close_on_exit(code: i32) -> bool {
    code == 0
}

/// The NSUserDefaults key of macOS's press-and-hold (the accent picker).
/// While it is on, a held key does not repeat (Issue #905).
pub const PRESS_AND_HOLD_DEFAULTS_KEY: &str = "ApplePressAndHoldEnabled";

/// Turn press-and-hold off for the whole app, so a held key repeats in a
/// terminal as it does in Terminal.app (Issue #905).
///
/// AppKit reads the key once, when the process handles its first key, so
/// this runs at launch, before the Builder (switching it on terminal focus
/// has no effect). The value goes into the registration domain with
/// `registerDefaults:`: in memory only, nothing is written to disk, and a
/// user's own `defaults write … ApplePressAndHoldEnabled -bool true` still
/// wins. Does nothing on other systems.
pub fn disable_press_and_hold() {
    #[cfg(target_os = "macos")]
    {
        use objc2::rc::Retained;
        use objc2::runtime::AnyObject;
        use objc2::{class, msg_send};
        use objc2_foundation::NSString;

        let key = NSString::from_str(PRESS_AND_HOLD_DEFAULTS_KEY);
        // SAFETY: `+[NSUserDefaults standardUserDefaults]`, `+[NSNumber
        // numberWithBool:]` and `+[NSDictionary dictionaryWithObject:forKey:]`
        // return non-nil autoreleased objects (retained by `Retained`);
        // `-[NSUserDefaults registerDefaults:]` takes an NSDictionary and
        // returns void.
        unsafe {
            let defaults: Retained<AnyObject> = msg_send![class!(NSUserDefaults), standardUserDefaults];
            let no: Retained<AnyObject> = msg_send![class!(NSNumber), numberWithBool: false];
            let registration: Retained<AnyObject> =
                msg_send![class!(NSDictionary), dictionaryWithObject: &*no, forKey: &*key];
            let _: () = msg_send![&*defaults, registerDefaults: &*registration];
        }
    }
}

/// What [`FlowControl`] asks of the reader.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FlowAction {
    /// Keep going as is.
    None,
    /// Stop reading from the PTY.
    Pause,
    /// Start reading again.
    Resume,
}

/// Flow control between the PTY reader and the frontend (契約8): bytes sent
/// but not yet acknowledged above [`FLOW_HIGH_WATER`] pause the reader,
/// below [`FLOW_LOW_WATER`] resume it.
#[derive(Debug, Default)]
pub struct FlowControl {
    unacked: usize,
    paused: bool,
}

impl FlowControl {
    /// A fresh state: nothing outstanding, reading.
    pub fn new() -> Self {
        Self::default()
    }

    /// `n` more bytes went out.
    pub fn on_sent(&mut self, n: usize) -> FlowAction {
        self.unacked = self.unacked.saturating_add(n);
        if !self.paused && self.unacked > FLOW_HIGH_WATER {
            self.paused = true;
            FlowAction::Pause
        } else {
            FlowAction::None
        }
    }

    /// The frontend drew `n` bytes.
    pub fn on_ack(&mut self, n: usize) -> FlowAction {
        self.unacked = self.unacked.saturating_sub(n);
        if self.paused && self.unacked < FLOW_LOW_WATER {
            self.paused = false;
            FlowAction::Resume
        } else {
            FlowAction::None
        }
    }

    /// Whether the reader should be stopped.
    pub fn is_paused(&self) -> bool {
        self.paused
    }

    /// Bytes sent and not yet acknowledged.
    pub fn unacked(&self) -> usize {
        self.unacked
    }
}
