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

pub mod remote_drop;
pub mod session;
pub mod ssh_host;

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

pub(crate) fn decoded_absolute_path(encoded: &str, uri: &str) -> Result<String, String> {
    let decoded = percent_encoding::percent_decode_str(encoded)
        .decode_utf8()
        .map_err(|_| format!("not a valid path: {uri}"))?
        .into_owned();
    if !decoded.starts_with('/') {
        return Err(format!("not an absolute path: {uri}"));
    }
    let trimmed = decoded.trim_end_matches('/');
    Ok(if trimmed.is_empty() { "/".to_string() } else { trimmed.to_string() })
}

fn file_uri_path(uri: &str) -> Result<String, String> {
    let rest = uri
        .strip_prefix("file://")
        .ok_or_else(|| format!("not a local folder: {uri}"))?;
    decoded_absolute_path(rest, uri)
}

/// The parts of an `ssh://[user@]host[:port]/path` URI the terminal needs.
#[derive(Debug, Clone, PartialEq, Eq)]
struct SshUriParts {
    /// `user@host` or `host`, as written (no port).
    destination: String,
    port: Option<u16>,
    /// Percent-decoded, absolute, without a trailing slash (`/` stays `/`).
    path: String,
}

fn ssh_uri_parts(uri: &str) -> Result<SshUriParts, String> {
    let rest = uri
        .strip_prefix("ssh://")
        .ok_or_else(|| format!("not an ssh folder: {uri}"))?;
    let slash = rest
        .find('/')
        .ok_or_else(|| format!("an ssh URI needs a path: {uri}"))?;
    let (authority, path) = rest.split_at(slash);
    let (user, host_port) = match authority.rfind('@') {
        Some(at) => (Some(&authority[..at]), &authority[at + 1..]),
        None => (None, authority),
    };
    let (host, port) = match host_port.rfind(':') {
        // `[::1]` without a port: the last ':' is inside the brackets.
        Some(colon) if !host_port[colon..].contains(']') => {
            let port = host_port[colon + 1..]
                .parse::<u16>()
                .map_err(|_| format!("invalid port: {uri}"))?;
            (&host_port[..colon], Some(port))
        }
        _ => (host_port, None),
    };
    if host.is_empty() || user.is_some_and(str::is_empty) {
        return Err(format!("empty user or host: {uri}"));
    }
    let destination = match user {
        Some(user) => format!("{user}@{host}"),
        None => host.to_string(),
    };
    Ok(SshUriParts { destination, port, path: decoded_absolute_path(path, uri)? })
}

/// Whether `cwd_path` is `root_path` or under it, by the literal rules of
/// [`validate_terminal_cwd`].
fn cwd_path_within(root_path: &str, cwd_path: &str, cwd: &str, root: &str) -> Result<PathBuf, String> {
    if Path::new(cwd_path)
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

/// The working directory, if it is the root or under it (契約5・16-4): the
/// same literal rules as `ensure_within_root` — no `..`, nothing outside the
/// root, and `/a/notes-other` is not under `/a/notes`. A trailing slash and
/// percent-encoding make no difference.
///
/// A `file://` root takes a `file://` folder; an `ssh://` root takes an
/// `ssh://` folder on the same user, host and port (compared as written: the
/// port being there or not counts too), and the path returned is the path
/// on that host (要件76 ステージ2・AC-76-30).
pub fn validate_terminal_cwd(root: &str, cwd: &str) -> Result<PathBuf, String> {
    if root.starts_with("ssh://") {
        let root_parts = ssh_uri_parts(root)?;
        let cwd_parts = ssh_uri_parts(cwd)?;
        if root_parts.destination != cwd_parts.destination || root_parts.port != cwd_parts.port {
            return Err(format!("{cwd} is not on the host of the root {root}"));
        }
        return cwd_path_within(&root_parts.path, &cwd_parts.path, cwd, root);
    }
    let root_path = file_uri_path(root)?;
    let cwd_path = file_uri_path(cwd)?;
    cwd_path_within(&root_path, &cwd_path, cwd, root)
}

/// requirements.md #111 契約8: the `file://` folder `cwd` if it is the local
/// root `root` (a path, as the window holds it) or under it — the rules of
/// [`validate_terminal_cwd`] (no `..`, `/a/notes-other` is not under
/// `/a/notes`, a trailing slash and percent-encoding make no difference).
/// Anything that is not a `file://` URI with an absolute path is refused.
pub fn file_cwd_within_root(root: &Path, cwd: &str) -> Result<PathBuf, String> {
    let root_text = root.to_string_lossy();
    let trimmed = root_text.trim_end_matches('/');
    let root_path = if trimmed.is_empty() { "/" } else { trimmed };
    let cwd_path = file_uri_path(cwd)?;
    cwd_path_within(root_path, &cwd_path, cwd, &root_text)
}

/// How a terminal of an `ssh://` root starts (契約6): the local login shell
/// runs `exec ssh -t [-p <port>] <destination> <remote_command>`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SshTerminalLaunch {
    /// The authority as written, without the port: `alice@host`, `work`.
    pub destination: String,
    /// The port of the URI; `None` leaves it to ssh and `~/.ssh/config`.
    pub port: Option<u16>,
    /// `cd -- '<folder>' && exec "$SHELL" -l`, run by the remote shell.
    pub remote_command: String,
}

/// The ssh launch for a terminal of the `ssh://` root `root_uri` started in
/// `cwd_uri` (契約6). The folder is checked as [`validate_terminal_cwd`]
/// does; a destination starting with `-` is refused so ssh never reads it as
/// an option (契約16).
pub fn ssh_terminal_launch(root_uri: &str, cwd_uri: &str) -> Result<SshTerminalLaunch, String> {
    if !root_uri.starts_with("ssh://") {
        return Err(format!("not an ssh folder: {root_uri}"));
    }
    let cwd_path = validate_terminal_cwd(root_uri, cwd_uri)?;
    let parts = ssh_uri_parts(cwd_uri)?;
    if parts.destination.starts_with('-') {
        return Err(format!("refusing a destination that looks like an option: {root_uri}"));
    }
    let cwd_path = cwd_path
        .to_str()
        .ok_or_else(|| format!("not a valid path: {cwd_uri}"))?;
    Ok(SshTerminalLaunch {
        destination: parts.destination,
        port: parts.port,
        remote_command: format!("cd -- {} && exec \"$SHELL\" -l", shell_quote(cwd_path)),
    })
}

/// The arguments of the local login shell for `launch` (契約6):
/// `["-l", "-c", "exec ssh -t [-p <port> ]<destination> <remote command>"]`,
/// each word quoted so the local shell expands nothing (`$SHELL` is left to
/// the remote shell).
pub fn ssh_shell_args(launch: &SshTerminalLaunch) -> Vec<String> {
    let mut command = String::from("exec ssh -t ");
    if let Some(port) = launch.port {
        command.push_str(&format!("-p {port} "));
    }
    command.push_str(&shell_quote(&launch.destination));
    command.push(' ');
    command.push_str(&shell_quote(&launch.remote_command));
    vec!["-l".to_string(), "-c".to_string(), command]
}

/// Where and how a terminal starts (要件76 ステージ2・契約5・6).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TerminalLaunch {
    /// A `file://` root: the login shell with `-l` only, in `cwd` (checked to
    /// be under the root; whether it exists is not looked at here).
    Local { cwd: PathBuf },
    /// An `ssh://` root: the local login shell runs [`ssh_shell_args`] of
    /// `launch`. `remote_dir` is the folder on the host (percent-decoded).
    Ssh { launch: SshTerminalLaunch, remote_dir: String },
}

/// How the terminal of the root `root` starts in the Open in Terminal folder
/// `folder` (the root itself when `None`). The folder must be the root or
/// under it, on the same host for an `ssh://` root (契約5・16-4); anything
/// else is an error — the terminal never falls back to the root.
pub fn terminal_launch(root: &str, folder: Option<&str>) -> Result<TerminalLaunch, String> {
    let cwd = folder.unwrap_or(root);
    if root.starts_with("ssh://") {
        let launch = ssh_terminal_launch(root, cwd)?;
        let remote_dir = validate_terminal_cwd(root, cwd)?
            .to_str()
            .ok_or_else(|| format!("not a valid path: {cwd}"))?
            .to_string();
        return Ok(TerminalLaunch::Ssh { launch, remote_dir });
    }
    if root.starts_with("file://") {
        return Ok(TerminalLaunch::Local { cwd: validate_terminal_cwd(root, cwd)? });
    }
    Err(format!("not a folder a terminal can start in: {root}"))
}

/// This Mac's host name (`gethostname(3)`, what `hostname` prints). A
/// `file://` link of an OSC 8 hyperlink naming it is a local path (要件76
/// ステージ2 の 7). Empty when it cannot be read.
pub fn local_host_name() -> String {
    let mut buf = [0u8; 256];
    // SAFETY: `buf` is writable for its whole length; gethostname writes at
    // most that many bytes.
    let rc = unsafe { libc::gethostname(buf.as_mut_ptr().cast(), buf.len()) };
    if rc != 0 {
        return String::new();
    }
    let end = buf.iter().position(|&b| b == 0).unwrap_or(buf.len());
    String::from_utf8_lossy(&buf[..end]).into_owned()
}

/// `s` as one word for a POSIX shell: in single quotes, with each `'` as
/// `'\''`. Nothing inside is expanded.
pub fn shell_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', r"'\''"))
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
