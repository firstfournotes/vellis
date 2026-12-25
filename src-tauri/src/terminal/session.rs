//! PTY sessions of the built-in terminal (requirements.md #76 契約3・7・8・16).
//!
//! A session is one shell on one pseudo-terminal, owned by the window (label)
//! that started it. Every operation names the caller's label, and a session
//! answers only to its owner (契約16-2).
//!
//! Each session has three threads:
//! - the **writer** takes what `write` queued and writes it to the PTY, so a
//!   program that does not read its input blocks only its own session's
//!   writer, never the caller (a Tauri command) or the other terminals;
//! - the **reader** reads the PTY, counts what it read against the flow
//!   control and stops while the frontend is behind (契約8). It polls a
//!   duplicate of the master so that closing the session also stops it,
//!   even when a process left behind (`nohup`) keeps the terminal open;
//! - the **batcher** gathers what was read for [`BATCH_INTERVAL`] or up to
//!   [`BATCH_MAX_BYTES`] and hands it to the output sink, then — once the
//!   reader is done — waits for the shell and reports its exit code.
//!
//! The bytes themselves are never logged (契約16-6).

use std::collections::HashMap;
use std::io::{Read, Write};
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Condvar, Mutex};
use std::time::Instant;

use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};

use super::ssh_host::{ssh_destination_unclear, ssh_host_from_process, SshHost};
use super::{
    FlowAction, FlowControl, BATCH_INTERVAL, BATCH_MAX_BYTES, KILL_GRACE, MAX_WRITE_BYTES,
    READ_CHUNK_BYTES,
};

/// The writer thread writes this much at a time, so a closed session stops
/// writing between pieces.
const WRITE_CHUNK_BYTES: usize = 16 * 1024;

/// Receives the output, batch by batch.
pub type OutputSink = Box<dyn FnMut(Vec<u8>) + Send>;
/// Receives the shell's exit code once, when it has ended.
pub type ExitSink = Box<dyn FnOnce(i32) + Send>;

/// What to start (the internal API: the Tauri commands fill it from Rust's
/// own decisions, never from the web side — 契約16-3).
pub struct SpawnSpec {
    /// Absolute path of the program.
    pub program: PathBuf,
    /// Its arguments (without argv[0]).
    pub args: Vec<String>,
    /// Working directory.
    pub cwd: PathBuf,
    /// The whole environment of the child.
    pub env: Vec<(String, String)>,
    /// Columns.
    pub cols: u16,
    /// Rows.
    pub rows: u16,
}

#[derive(Default)]
struct GateState {
    flow: FlowControl,
    closed: bool,
}

/// The flow-control state shared by the reader and `ack`.
#[derive(Default)]
struct Gate {
    state: Mutex<GateState>,
    cv: Condvar,
}

impl Gate {
    /// Block while paused. `false` once the session is closed.
    fn wait_open(&self) -> bool {
        let mut s = self.state.lock().unwrap();
        while s.flow.is_paused() && !s.closed {
            s = self.cv.wait(s).unwrap();
        }
        !s.closed
    }

    fn is_closed(&self) -> bool {
        self.state.lock().unwrap().closed
    }

    fn on_read(&self, n: usize) {
        self.state.lock().unwrap().flow.on_sent(n);
    }

    fn on_ack(&self, n: usize) {
        let mut s = self.state.lock().unwrap();
        if s.flow.on_ack(n) == FlowAction::Resume {
            self.cv.notify_all();
        }
    }

    fn close(&self) {
        self.state.lock().unwrap().closed = true;
        self.cv.notify_all();
    }
}

struct Session {
    owner: String,
    master: Arc<Mutex<Option<Box<dyn MasterPty + Send>>>>,
    /// The queue to the writer thread; `None` once the session is closed.
    input: Mutex<Option<mpsc::Sender<Vec<u8>>>>,
    shell_pid: i32,
    gate: Arc<Gate>,
    /// Never counted as running (a tmux attach, requirements.md #95 契約7 の 3).
    exempt: bool,
    /// Set once the shell has been waited for. Its pid (and process group id)
    /// may then belong to another process, so it is never signalled again.
    reaped: Arc<AtomicBool>,
}

fn alive(pid: i32) -> bool {
    // SAFETY: signal 0 only checks for existence.
    unsafe { libc::kill(pid, 0) == 0 }
}

/// Whether `pid` is a live process of the terminal session `sid` (the
/// shell's pid). A pid that ended may be given to an unrelated process.
fn alive_in_session(pid: i32, sid: i32) -> bool {
    // SAFETY: getsid(2) only reads.
    alive(pid) && unsafe { libc::getsid(pid) } == sid
}

/// The ssh host of the foreground process group `leader` of the terminal
/// session `sid` (requirements.md #107 契約1 の 1): the group's leader (pid ==
/// pgid) must still be a process of that session, and this user's own
/// (its effective and real uid are getuid — 契約4 の 1) before its name and
/// arguments are read.
fn foreground_ssh_host(leader: i32, sid: i32) -> Option<SshHost> {
    let (name, argv) = foreground_process(leader, sid)?;
    ssh_host_from_process(&name, &argv)
}

/// [`foreground_ssh_host`] only when the arguments change where it connects
/// ([`ssh_destination_unclear`]; requirements.md #120 契約1 ③).
fn foreground_ssh_unclear_host(leader: i32, sid: i32) -> Option<SshHost> {
    let (name, argv) = foreground_process(leader, sid)?;
    if !ssh_destination_unclear(&argv) {
        return None;
    }
    ssh_host_from_process(&name, &argv)
}

/// The name and arguments of the foreground process group `leader` of the
/// terminal session `sid`, under the same checks as [`foreground_ssh_host`].
fn foreground_process(leader: i32, sid: i32) -> Option<(String, Vec<String>)> {
    if leader <= 0 || !alive_in_session(leader, sid) {
        return None;
    }
    // SAFETY: getuid(2) only reads.
    let me = unsafe { libc::getuid() };
    let (name, uid, ruid) = crate::agents::process::name_and_uids_of(leader)?;
    if uid != me || ruid != me {
        return None;
    }
    Some((name, crate::agents::process::args_of(leader)))
}

/// requirements.md #111 契約11 (m): the ssh host of the foreground of a tmux
/// pane whose process (the session leader of the pane's terminal) is
/// `pane_pid` — the way of requirements.md #107 ([`foreground_ssh_host`]) on
/// the pane's terminal.
pub fn pane_ssh_host(pane_pid: i32) -> Option<SshHost> {
    let leader = crate::agents::process::terminal_foreground_pgid_of(pane_pid)?;
    foreground_ssh_host(leader, pane_pid)
}

/// The host of [`pane_ssh_host`] only when that ssh's arguments change where
/// it connects (requirements.md #120 契約1 ③: `ssh -p 2222 dev` is not `dev`
/// as Vellis connects); `None` for a clear destination or anything else.
pub fn pane_ssh_unclear_host(pane_pid: i32) -> Option<SshHost> {
    let leader = crate::agents::process::terminal_foreground_pgid_of(pane_pid)?;
    foreground_ssh_unclear_host(leader, pane_pid)
}

fn signal_group(pgid: i32, sig: libc::c_int) {
    if pgid > 0 {
        // SAFETY: plain kill(2) on a process group.
        unsafe {
            libc::kill(-pgid, sig);
        }
    }
}

impl Session {
    fn foreground_pgid(&self) -> Option<i32> {
        self.master.lock().unwrap().as_ref()?.process_group_leader()
    }

    /// Whether something other than the shell holds the foreground (契約7).
    fn is_busy(&self) -> bool {
        if self.exempt {
            return false;
        }
        self.foreground_pgid()
            .is_some_and(|fg| super::needs_close_confirmation(self.shell_pid, fg))
    }

    /// Close the PTY and end the processes (契約7): SIGHUP to the shell's
    /// group and the foreground group, then SIGKILL after [`KILL_GRACE`].
    /// With `wait`, the grace period is spent on this thread; otherwise on a
    /// thread of its own.
    /// A shell that has already ended (and was waited for) is not signalled:
    /// its pid may have been given to another process since (requirements.md
    /// #95: a tmux tab is closed after its client ended, and the pid can be a
    /// tmux server's by then).
    fn close(self, wait: bool) {
        let reaped = self.reaped.clone();
        let shell_gone = reaped.load(Ordering::SeqCst);
        // The kernel already hung up the foreground group when the shell (the
        // session leader) ended.
        let fg = if shell_gone { None } else { self.foreground_pgid() };
        let pgid = self.shell_pid;
        self.gate.close();
        if !shell_gone {
            signal_group(pgid, libc::SIGHUP);
        }
        if let Some(fg) = fg.filter(|fg| *fg != pgid) {
            signal_group(fg, libc::SIGHUP);
        }
        // The queue to the writer is closed only once the processes are gone:
        // the writer thread then ends and drops the PTY writer, whose drop
        // sends "\n" + EOF. A program that still runs (a tmux client handles
        // its SIGHUP a moment later) would read them as Enter and Control + D
        // and pass them on — into the tmux session (requirements.md #95 契約7 の 3).
        let input = self.input.lock().unwrap().take();
        self.master.lock().unwrap().take();
        tracing::info!("terminal: session of '{}' closed", self.owner);
        let finish = move || {
            let _input = input;
            let deadline = Instant::now() + KILL_GRACE;
            while Instant::now() < deadline {
                let shell_alive = !reaped.load(Ordering::SeqCst) && alive(pgid);
                let fg_alive = fg.is_some_and(|fg| fg != pgid && alive_in_session(fg, pgid));
                if !shell_alive && !fg_alive {
                    return;
                }
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
            if !reaped.load(Ordering::SeqCst) {
                signal_group(pgid, libc::SIGKILL);
            }
            if let Some(fg) = fg.filter(|fg| *fg != pgid && alive_in_session(*fg, pgid)) {
                signal_group(fg, libc::SIGKILL);
            }
        };
        if wait {
            finish();
        } else {
            std::thread::spawn(finish);
        }
    }
}

/// All terminal sessions of the app, keyed by id.
#[derive(Default)]
pub struct TerminalManager {
    sessions: Mutex<HashMap<u32, Session>>,
    next_id: AtomicU32,
}

fn not_found(id: u32) -> String {
    format!("no terminal session {id} for this window")
}

impl TerminalManager {
    /// An empty manager.
    pub fn new() -> Self {
        Self::default()
    }

    /// Start `spec` on a new PTY for the window `owner`; returns the id.
    pub fn spawn(
        &self,
        owner: &str,
        spec: SpawnSpec,
        mut output: OutputSink,
        exit: ExitSink,
    ) -> Result<u32, String> {
        let pty = native_pty_system();
        let pair = pty
            .openpty(PtySize {
                rows: spec.rows.max(1),
                cols: spec.cols.max(1),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| format!("cannot open a pseudo-terminal: {e}"))?;
        let mut cmd = CommandBuilder::new(&spec.program);
        cmd.args(&spec.args);
        cmd.cwd(&spec.cwd);
        cmd.env_clear();
        for (k, v) in &spec.env {
            cmd.env(k, v);
        }
        let mut child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| format!("cannot start {}: {e}", spec.program.display()))?;
        // The child holds the slave now; keeping ours would hide its EOF.
        drop(pair.slave);
        let master = pair.master;
        let mut reader = master
            .try_clone_reader()
            .map_err(|e| format!("cannot read the pseudo-terminal: {e}"))?;
        let writer = master
            .take_writer()
            .map_err(|e| format!("cannot write the pseudo-terminal: {e}"))?;
        let shell_pid = child.process_id().map(|p| p as i32).unwrap_or(-1);
        let poll_fd = master
            .as_raw_fd()
            // SAFETY: dup(2) of a live descriptor; the result is owned below.
            .map(|fd| unsafe { libc::dup(fd) })
            .filter(|fd| *fd >= 0)
            // SAFETY: a fresh descriptor from dup(2), owned by nobody else.
            .map(|fd| unsafe { OwnedFd::from_raw_fd(fd) })
            .ok_or_else(|| "cannot watch the pseudo-terminal".to_string())?;

        let gate = Arc::new(Gate::default());
        let (tx, rx) = mpsc::channel::<Vec<u8>>();
        let (input_tx, input_rx) = mpsc::channel::<Vec<u8>>();

        let writer_gate = gate.clone();
        std::thread::Builder::new()
            .name("terminal-writer".into())
            .spawn(move || {
                let mut writer = writer;
                for data in input_rx {
                    for chunk in data.chunks(WRITE_CHUNK_BYTES) {
                        if writer_gate.is_closed() {
                            return;
                        }
                        if writer.write_all(chunk).and_then(|_| writer.flush()).is_err() {
                            return;
                        }
                    }
                }
            })
            .map_err(|e| format!("cannot start the writer: {e}"))?;

        let reader_gate = gate.clone();
        std::thread::Builder::new()
            .name("terminal-reader".into())
            .spawn(move || {
                let mut buf = vec![0u8; READ_CHUNK_BYTES];
                while reader_gate.wait_open() {
                    let mut pfd = libc::pollfd {
                        fd: poll_fd.as_raw_fd(),
                        events: libc::POLLIN,
                        revents: 0,
                    };
                    // SAFETY: one valid pollfd.
                    let ready = unsafe { libc::poll(&mut pfd, 1, 100) };
                    if ready == 0 {
                        continue;
                    }
                    if ready < 0 {
                        if std::io::Error::last_os_error().kind() == std::io::ErrorKind::Interrupted {
                            continue;
                        }
                        break;
                    }
                    match reader.read(&mut buf) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => {
                            reader_gate.on_read(n);
                            if tx.send(buf[..n].to_vec()).is_err() {
                                break;
                            }
                        }
                    }
                }
            })
            .map_err(|e| format!("cannot start the reader: {e}"))?;

        let owner_for_log = owner.to_string();
        let batch_gate = gate.clone();
        let reaped = Arc::new(AtomicBool::new(false));
        let batch_reaped = reaped.clone();
        std::thread::Builder::new()
            .name("terminal-batcher".into())
            .spawn(move || {
                let mut done = false;
                while !done {
                    let Ok(first) = rx.recv() else { break };
                    let mut pending = first;
                    let deadline = Instant::now() + BATCH_INTERVAL;
                    while pending.len() < BATCH_MAX_BYTES {
                        let now = Instant::now();
                        if now >= deadline {
                            break;
                        }
                        match rx.recv_timeout(deadline - now) {
                            Ok(more) => pending.extend_from_slice(&more),
                            Err(mpsc::RecvTimeoutError::Timeout) => break,
                            Err(mpsc::RecvTimeoutError::Disconnected) => {
                                done = true;
                                break;
                            }
                        }
                    }
                    if !batch_gate.is_closed() {
                        output(pending);
                    }
                }
                let code = match child.wait() {
                    Ok(status) => status.exit_code() as i32,
                    Err(_) => -1,
                };
                batch_reaped.store(true, Ordering::SeqCst);
                tracing::info!("terminal: shell of '{}' exited with {}", owner_for_log, code);
                exit(code);
            })
            .map_err(|e| format!("cannot start the batcher: {e}"))?;

        let id = self.next_id.fetch_add(1, Ordering::Relaxed) + 1;
        self.sessions.lock().unwrap().insert(
            id,
            Session {
                owner: owner.to_string(),
                master: Arc::new(Mutex::new(Some(master))),
                input: Mutex::new(Some(input_tx)),
                shell_pid,
                gate,
                exempt: false,
                reaped,
            },
        );
        tracing::info!("terminal: session {} started for '{}'", id, owner);
        Ok(id)
    }

    fn with<T>(&self, owner: &str, id: u32, f: impl FnOnce(&Session) -> T) -> Result<T, String> {
        let sessions = self.sessions.lock().unwrap();
        match sessions.get(&id) {
            Some(s) if s.owner == owner => Ok(f(s)),
            _ => Err(not_found(id)),
        }
    }

    /// Send keystrokes / pasted text to the session (at most
    /// [`MAX_WRITE_BYTES`]).
    pub fn write(&self, owner: &str, id: u32, data: &[u8]) -> Result<(), String> {
        if data.len() > MAX_WRITE_BYTES {
            return Err(format!("too much input at once ({} bytes)", data.len()));
        }
        // Queued for the session's writer thread: the call returns at once even
        // when the program in the terminal is not reading its input.
        let input = self.with(owner, id, |s| s.input.lock().unwrap().clone())?;
        input
            .ok_or_else(|| not_found(id))?
            .send(data.to_vec())
            .map_err(|_| format!("terminal session {id} is closed"))
    }

    /// Change the size (the shell gets SIGWINCH).
    pub fn resize(&self, owner: &str, id: u32, cols: u16, rows: u16) -> Result<(), String> {
        let master = self.with(owner, id, |s| s.master.clone())?;
        let guard = master.lock().unwrap();
        let m = guard.as_ref().ok_or_else(|| not_found(id))?;
        m.resize(PtySize {
            rows: rows.max(1),
            cols: cols.max(1),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| e.to_string())
    }

    /// The frontend has drawn `bytes` more (契約8).
    pub fn ack(&self, owner: &str, id: u32, bytes: usize) -> Result<(), String> {
        self.with(owner, id, |s| s.gate.on_ack(bytes))
    }

    /// Whether something other than the shell holds the foreground (契約7).
    pub fn busy(&self, owner: &str, id: u32) -> Result<bool, String> {
        self.with(owner, id, Session::is_busy)
    }

    /// Never count this session as running (requirements.md #95 契約7 の 3):
    /// `busy` answers `false` and `busy_count` leaves it out. For a tmux
    /// attach, whose closing only detaches.
    pub fn exempt_from_busy(&self, owner: &str, id: u32) -> Result<(), String> {
        let mut sessions = self.sessions.lock().unwrap();
        match sessions.get_mut(&id) {
            Some(s) if s.owner == owner => {
                s.exempt = true;
                Ok(())
            }
            _ => Err(not_found(id)),
        }
    }

    /// How many sessions of every window are busy (契約7: Command + Q asks
    /// once when this is not 0).
    pub fn busy_count(&self) -> usize {
        self.sessions.lock().unwrap().values().filter(|s| s.is_busy()).count()
    }

    /// Every session as (id, owning window's label, shell pid), by id
    /// (requirements.md #94 契約4).
    pub fn shells(&self) -> Vec<crate::agents::process::TerminalShell> {
        let mut shells: Vec<_> = self
            .sessions
            .lock()
            .unwrap()
            .iter()
            .map(|(id, s)| crate::agents::process::TerminalShell {
                session_id: *id,
                label: s.owner.clone(),
                shell_pid: s.shell_pid,
            })
            .collect();
        shells.sort_by_key(|s| s.session_id);
        shells
    }

    /// Whether session `id` runs something other than its shell, whoever owns
    /// it; `None` when there is no such session (requirements.md #94 契約3).
    pub fn busy_of(&self, id: u32) -> Option<bool> {
        self.sessions.lock().unwrap().get(&id).map(Session::is_busy)
    }

    /// The ssh hosts of the window `owner`'s terminals: session id → the host
    /// of the `ssh` that holds the terminal's foreground (requirements.md #107
    /// 契約1 の 1). Sessions whose foreground is anything else are left out.
    pub fn ssh_hosts_of(&self, owner: &str) -> HashMap<u32, SshHost> {
        self.foreground_leaders(owner)
            .into_iter()
            .filter_map(|(id, leader, sid)| foreground_ssh_host(leader, sid).map(|host| (id, host)))
            .collect()
    }

    /// The hosts of the window `owner`'s foreground ssh (seen as in
    /// [`Self::ssh_hosts_of`]) whose arguments change where it connects
    /// ([`ssh_destination_unclear`]; requirements.md #120 契約1 ③). In no
    /// particular order.
    pub fn ssh_unclear_hosts_of(&self, owner: &str) -> Vec<SshHost> {
        self.foreground_leaders(owner)
            .into_iter()
            .filter_map(|(_, leader, sid)| foreground_ssh_unclear_host(leader, sid))
            .collect()
    }

    /// Session id, foreground process group and shell pid of the window
    /// `owner`'s live sessions that have a foreground group.
    fn foreground_leaders(&self, owner: &str) -> Vec<(u32, i32, i32)> {
        self.sessions
            .lock()
            .unwrap()
            .iter()
            .filter(|(_, s)| s.owner == owner && !s.reaped.load(Ordering::SeqCst))
            .filter_map(|(id, s)| s.foreground_pgid().map(|fg| (*id, fg, s.shell_pid)))
            .collect()
    }

    /// The shell's pid (for tests and diagnostics).
    pub fn shell_pid(&self, owner: &str, id: u32) -> Result<i32, String> {
        self.with(owner, id, |s| s.shell_pid)
    }

    /// Close one session.
    pub fn kill(&self, owner: &str, id: u32) -> Result<(), String> {
        let session = {
            let mut sessions = self.sessions.lock().unwrap();
            match sessions.get(&id) {
                Some(s) if s.owner == owner => sessions.remove(&id),
                _ => None,
            }
        }
        .ok_or_else(|| not_found(id))?;
        session.close(false);
        Ok(())
    }

    /// Close every session of the window `owner` (destroyed or reloaded).
    pub fn forget(&self, owner: &str) {
        let closing: Vec<Session> = {
            let mut sessions = self.sessions.lock().unwrap();
            let ids: Vec<u32> = sessions
                .iter()
                .filter(|(_, s)| s.owner == owner)
                .map(|(id, _)| *id)
                .collect();
            ids.into_iter().filter_map(|id| sessions.remove(&id)).collect()
        };
        for s in closing {
            s.close(false);
        }
    }

    /// Close everything; with `wait`, spend the grace period here (app exit).
    pub fn close_all(&self, wait: bool) {
        let closing: Vec<Session> = self.sessions.lock().unwrap().drain().map(|(_, s)| s).collect();
        if wait {
            let handles: Vec<_> = closing
                .into_iter()
                .map(|s| std::thread::spawn(move || s.close(true)))
                .collect();
            for h in handles {
                let _ = h.join();
            }
        } else {
            for s in closing {
                s.close(false);
            }
        }
    }

    /// How many sessions are open.
    pub fn len(&self) -> usize {
        self.sessions.lock().unwrap().len()
    }

    /// Whether no session is open.
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

impl Drop for TerminalManager {
    fn drop(&mut self) {
        self.close_all(true);
    }
}
