//! The relay of a tmux pane's OSC 7501 (requirements.md #102 周回0 の 2):
//! `vellis --agents-tmux-relay <file>` is the command `pipe-pane -O` hands
//! the pane's output to. It keeps none of that output: it writes only the
//! body of the last root status `ESC ] 7501 ; … (BEL | ESC \)` it saw (a
//! `state` field and no `id`) to `<file>`, rewritten at each report (so the
//! file's time is the last report's), and ends at the end of its input (the
//! pane closed, or someone else's `pipe-pane` took its place) or when the
//! Codex it was attached for ends (`--agents-tmux-relay-pid <pid>`); either
//! way it rewrites `<file>` with `state=clear` first (code-review 2 の 0・00).
//! Vellis never stops it.

use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;

use crate::agents::process::pid_alive;
use crate::terminal::shell_quote;
use crate::tmux::is_tmux_pane_id;

/// The command-line flag of the relay mode (`main.rs` branches on it before
/// anything else runs).
pub const RELAY_FLAG: &str = "--agents-tmux-relay";
/// The flag that names the Codex the relay was attached for: when that
/// process ends, the relay ends (code-review 2 の 00).
pub const RELAY_PID_FLAG: &str = "--agents-tmux-relay-pid";
/// How often the relay looks whether its Codex is still there.
pub const RELAY_PID_CHECK_INTERVAL: Duration = Duration::from_millis(500);
/// The body the relay leaves when it ends: read back as no state
/// (`? Unknown`).
const CLEARED_BODY: &str = "state=clear";
/// A body longer than this is dropped (and the next one read).
pub const RELAY_MAX_BODY_BYTES: usize = 1024;

/// The parameter of OSC 7501, with its separator.
const OSC_7501: &[u8] = b"7501;";
const ESC: u8 = 0x1b;
const BEL: u8 = 0x07;

#[derive(Default)]
enum Scan {
    /// Outside any escape sequence.
    #[default]
    Ground,
    /// After `ESC`.
    Esc,
    /// After `ESC ]`: this many bytes of `7501;` matched so far.
    Osc(usize),
    /// Inside the body of an OSC 7501.
    Body,
    /// `ESC` inside the body: `\` ends it (ST); anything else cancels it.
    BodyEsc,
}

/// Reads a pane's output chunk by chunk and finds the status bodies of OSC
/// 7501, across the chunks' boundaries.
#[derive(Default)]
pub struct RelayScanner {
    state: Scan,
    body: Vec<u8>,
    /// The body grew past [`RELAY_MAX_BODY_BYTES`]: it is read to its end
    /// and dropped.
    too_long: bool,
}

impl RelayScanner {
    /// The last root status body closed in this chunk (a `state` field and
    /// no `id` field, in any order; valid UTF-8, at most
    /// [`RELAY_MAX_BODY_BYTES`] bytes), if any. A child's body (`id=…`), a
    /// body without a state and a query (`?`) are read past.
    pub fn push(&mut self, chunk: &[u8]) -> Option<String> {
        let mut last = None;
        for &byte in chunk {
            if let Some(body) = self.step(byte) {
                last = Some(body);
            }
        }
        last
    }

    fn step(&mut self, byte: u8) -> Option<String> {
        match self.state {
            Scan::Ground => {
                if byte == ESC {
                    self.state = Scan::Esc;
                }
                None
            }
            Scan::Esc => {
                self.state = match byte {
                    b']' => Scan::Osc(0),
                    ESC => Scan::Esc,
                    _ => Scan::Ground,
                };
                None
            }
            Scan::Osc(matched) => {
                if byte == OSC_7501[matched] {
                    if matched + 1 == OSC_7501.len() {
                        self.body.clear();
                        self.too_long = false;
                        self.state = Scan::Body;
                    } else {
                        self.state = Scan::Osc(matched + 1);
                    }
                } else {
                    // Another OSC: not ours. An ESC may start the next sequence.
                    self.state = if byte == ESC { Scan::Esc } else { Scan::Ground };
                }
                None
            }
            Scan::Body => {
                match byte {
                    BEL => {
                        self.state = Scan::Ground;
                        return self.finish();
                    }
                    ESC => self.state = Scan::BodyEsc,
                    _ => {
                        if self.body.len() < RELAY_MAX_BODY_BYTES {
                            self.body.push(byte);
                        } else {
                            self.too_long = true;
                        }
                    }
                }
                None
            }
            Scan::BodyEsc => {
                if byte == b'\\' {
                    self.state = Scan::Ground;
                    return self.finish();
                }
                // ESC inside a string cancels it; the ESC starts a sequence.
                self.body.clear();
                self.too_long = false;
                self.state = Scan::Esc;
                self.step(byte)
            }
        }
    }

    fn finish(&mut self) -> Option<String> {
        let body = std::mem::take(&mut self.body);
        let too_long = std::mem::take(&mut self.too_long);
        if too_long {
            return None;
        }
        String::from_utf8(body).ok().filter(|body| is_root_status(body))
    }
}

/// code-review 6: a body with a `state` field and no `id` field — the pane's
/// own status, not a child's (the same fields the reader takes).
fn is_root_status(body: &str) -> bool {
    let keys: Vec<&str> = body.split(':').filter_map(|field| field.split_once('=').map(|(key, _)| key)).collect();
    keys.contains(&"state") && !keys.contains(&"id")
}

/// One writer of the relay's file at a time in this process: the input's
/// reader and the end of the relay (which exits holding it, so nothing is
/// written after `state=clear`) share the file beside it.
static WRITE_LOCK: Mutex<()> = Mutex::new(());

fn write_lock() -> MutexGuard<'static, ()> {
    WRITE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Write `body` as the whole of `file` (through a file beside it and a
/// rename, so a reader never sees half of it).
fn write_body(file: &Path, body: &str) -> io::Result<()> {
    let _guard = write_lock();
    write_body_locked(file, body)
}

fn write_body_locked(file: &Path, body: &str) -> io::Result<()> {
    let mut temp = file.as_os_str().to_owned();
    temp.push(".tmp");
    let temp = PathBuf::from(temp);
    {
        let mut out = std::fs::File::create(&temp)?;
        out.write_all(body.as_bytes())?;
    }
    std::fs::rename(&temp, file)
}

/// The relay mode: read `input` to its end; at each root status body,
/// rewrite `file` with that body only (no newline) — the same body again too,
/// so the file's time is the last report's (code-review 3). No body, no
/// file. A failed write does not end the relay (the pane's pipe stays, so
/// it is not attached again and again); the first such failure is returned
/// at the end.
pub fn run_tmux_relay<R: Read>(mut input: R, file: &Path) -> io::Result<()> {
    let mut scanner = RelayScanner::default();
    let mut write_error: Option<io::Error> = None;
    let mut buf = [0u8; 8192];
    loop {
        let n = match input.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => n,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(e),
        };
        let Some(body) = scanner.push(&buf[..n]) else {
            continue;
        };
        if let Err(e) = write_body(file, &body) {
            write_error.get_or_insert(e);
        }
    }
    match write_error {
        Some(e) => Err(e),
        None => Ok(()),
    }
}

/// code-review 2 の 0・00: the end of the relay mode — rewrite `file` with
/// `state=clear` (whether a body came or not; the file is not removed) and
/// exit: 0 when `relayed` (what [`run_tmux_relay`] returned) and the rewrite
/// went well, else 1. Holds the write lock to the end, so no write of the
/// input's reader comes after it.
pub fn end_tmux_relay(file: &Path, relayed: io::Result<()>) -> ! {
    // Held until the exit: `exit` never returns.
    let _guard = write_lock();
    let cleared = write_body_locked(file, CLEARED_BODY);
    std::process::exit(if relayed.is_ok() && cleared.is_ok() { 0 } else { 1 });
}

/// code-review 2 の 00: watch the Codex `codex_pid` the relay was attached
/// for, on a thread of its own: every [`RELAY_PID_CHECK_INTERVAL`] (and at
/// once), and when it is gone, end the relay ([`end_tmux_relay`]) even with
/// its input still open — tmux then drops the pane's pipe at its next
/// output. tmux is not called. A thread that cannot start leaves the relay
/// to end with its input (as before).
pub fn watch_codex_of_relay(file: &Path, codex_pid: i32) {
    let file = file.to_path_buf();
    let spawned = std::thread::Builder::new().name("agents-tmux-relay-pid".into()).spawn(move || loop {
        if !pid_alive(codex_pid) {
            end_tmux_relay(&file, Ok(()));
        }
        std::thread::sleep(RELAY_PID_CHECK_INTERVAL);
    });
    let _ = spawned;
}

/// The command `pipe-pane` runs (tmux hands it to `sh -c`): the Vellis
/// executable in relay mode, writing to `file`. Both paths are quoted for
/// the shell; then `#` → `##` and `%` → `%%`, since tmux expands its formats
/// (`#T`, `#{…}`) and strftime (`%Y`) in the command before the shell sees
/// it, and turns those back into `#` and `%` (security 1).
pub fn relay_command(exe: &Path, file: &Path) -> String {
    let quoted = format!(
        "{} {RELAY_FLAG} {}",
        shell_quote(&exe.to_string_lossy()),
        shell_quote(&file.to_string_lossy())
    );
    quoted.replace('#', "##").replace('%', "%%")
}

/// code-review 2 の 00: [`relay_command`] and the Codex it is attached for
/// (`--agents-tmux-relay-pid <pid>`: the relay ends when that process ends).
/// The pid is digits only, so nothing more is escaped. `None` when
/// `codex_pid` is not one process (`<= 0`: `kill(pid, 0)` would name a group).
pub fn relay_command_watching(exe: &Path, file: &Path, codex_pid: i32) -> Option<String> {
    (codex_pid > 0).then(|| format!("{} {RELAY_PID_FLAG} {codex_pid}", relay_command(exe, file)))
}

/// The relay's file for the pane `pane_id` (`%12` → `dir/tmux-pane-12`);
/// `None` when `pane_id` is not a pane id.
pub fn relay_file_for(dir: &Path, pane_id: &str) -> Option<PathBuf> {
    if !is_tmux_pane_id(pane_id) {
        return None;
    }
    Some(dir.join(format!("tmux-pane-{}", &pane_id[1..])))
}
