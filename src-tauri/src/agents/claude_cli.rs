//! `claude agents --json`: the sessions outside Vellis' terminals, and the
//! fallback state for those inside (requirements.md #94 契約3・11).
//!
//! The executable is looked up on the login shell's `PATH` (Vellis started
//! from Finder has a short one) and run as a child process, without a shell,
//! with a time limit. Only the agreed fields of its JSON are read; an unknown
//! value is kept as text and shown as Unknown, never guessed.

use std::io::Read;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::Value;

use crate::agent_panel::is_claude_attach_id;

use super::{CLAUDE_NOT_FOUND_MESSAGE, SESSIONS_UNREADABLE_MESSAGE};

/// The executable's name on `PATH`.
pub const CLAUDE_EXECUTABLE: &str = "claude";
/// Its arguments. No `--all`: finished background sessions are not listed
/// (契約2).
pub const AGENTS_ARGS: &[&str] = &["agents", "--json"];

/// Variables that would make `claude` think it runs inside another session
/// (the same names `terminal::STRIPPED_ENV` removes from a terminal).
const NESTING_ENV: &[&str] = &["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SSE_PORT"];

/// `kind`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub enum SessionKind {
    Interactive,
    Background,
    Unknown(String),
}

/// `status`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub enum SessionStatus {
    Busy,
    Waiting,
    Idle,
    Unknown(String),
}

/// `waitingFor`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub enum WaitingFor {
    PermissionPrompt,
    InputNeeded,
    SandboxRequest,
    WorkerRequest,
    DialogOpen,
    Unknown(String),
}

impl WaitingFor {
    /// The spelling `claude agents --json` uses.
    pub fn as_text(&self) -> &str {
        match self {
            WaitingFor::PermissionPrompt => "permission prompt",
            WaitingFor::InputNeeded => "input needed",
            WaitingFor::SandboxRequest => "sandbox request",
            WaitingFor::WorkerRequest => "worker request",
            WaitingFor::DialogOpen => "dialog open",
            WaitingFor::Unknown(s) => s,
        }
    }
}

/// `state` (background sessions only).
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub enum BackgroundState {
    Working,
    Blocked,
    Done,
    Failed,
    Stopped,
    Unknown(String),
}

/// One entry of `claude agents --json`: the agreed fields only.
#[derive(Clone, Debug, PartialEq, Default, Serialize)]
pub struct ClaudeSession {
    pub id: Option<String>,
    pub session_id: Option<String>,
    /// Only when the JSON holds a number.
    pub pid: Option<i32>,
    pub cwd: Option<String>,
    pub kind: Option<SessionKind>,
    pub name: Option<String>,
    /// `startedAt` (Unix ms).
    pub started_at_ms: Option<u64>,
    pub status: Option<SessionStatus>,
    pub waiting_for: Option<WaitingFor>,
    pub state: Option<BackgroundState>,
}

impl ClaudeSession {
    /// Whether the list gave it as a background session (`kind: "background"`).
    pub fn is_background(&self) -> bool {
        matches!(self.kind, Some(SessionKind::Background))
    }
}

fn text(obj: &serde_json::Map<String, Value>, key: &str) -> Option<String> {
    obj.get(key).and_then(Value::as_str).map(str::to_string)
}

fn parse_kind(s: String) -> SessionKind {
    match s.as_str() {
        "interactive" => SessionKind::Interactive,
        "background" => SessionKind::Background,
        _ => SessionKind::Unknown(s),
    }
}

fn parse_status(s: String) -> SessionStatus {
    match s.as_str() {
        "busy" => SessionStatus::Busy,
        "waiting" => SessionStatus::Waiting,
        "idle" => SessionStatus::Idle,
        _ => SessionStatus::Unknown(s),
    }
}

fn parse_waiting_for(s: String) -> WaitingFor {
    match s.as_str() {
        "permission prompt" => WaitingFor::PermissionPrompt,
        "input needed" => WaitingFor::InputNeeded,
        "sandbox request" => WaitingFor::SandboxRequest,
        "worker request" => WaitingFor::WorkerRequest,
        "dialog open" => WaitingFor::DialogOpen,
        _ => WaitingFor::Unknown(s),
    }
}

fn parse_background_state(s: String) -> BackgroundState {
    match s.as_str() {
        "working" => BackgroundState::Working,
        "blocked" => BackgroundState::Blocked,
        "done" => BackgroundState::Done,
        "failed" => BackgroundState::Failed,
        "stopped" => BackgroundState::Stopped,
        _ => BackgroundState::Unknown(s),
    }
}

/// Read the standard output of `claude agents --json`: a JSON array of
/// objects. Not JSON or not an array → `Err`. Elements that are not objects
/// are skipped; unknown fields are ignored; a field of the wrong type is
/// `None`.
pub fn parse_agents_json(json: &str) -> Result<Vec<ClaudeSession>, String> {
    let value: Value = serde_json::from_str(json).map_err(|e| format!("not JSON: {e}"))?;
    let Value::Array(items) = value else {
        return Err("expected a JSON array".to_string());
    };
    Ok(items
        .iter()
        .filter_map(Value::as_object)
        .map(|obj| ClaudeSession {
            id: text(obj, "id"),
            session_id: text(obj, "sessionId"),
            pid: obj
                .get("pid")
                .and_then(Value::as_i64)
                .and_then(|n| i32::try_from(n).ok()),
            cwd: text(obj, "cwd"),
            kind: text(obj, "kind").map(parse_kind),
            name: text(obj, "name"),
            started_at_ms: obj.get("startedAt").and_then(Value::as_u64),
            status: text(obj, "status").map(parse_status),
            waiting_for: text(obj, "waitingFor").map(parse_waiting_for),
            state: text(obj, "state").map(parse_background_state),
        })
        .collect())
}

/// The first `dir/name` on `path_var` (`:`-separated, empty entries skipped)
/// that satisfies `is_executable`.
pub fn find_in_path(
    path_var: &str,
    name: &str,
    is_executable: &dyn Fn(&Path) -> bool,
) -> Option<PathBuf> {
    path_var
        .split(':')
        .filter(|dir| !dir.is_empty())
        .map(|dir| Path::new(dir).join(name))
        .find(|candidate| is_executable(candidate))
}

/// A regular file with an execute bit.
pub fn is_executable_file(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(path)
        .map(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
        .unwrap_or(false)
}

/// Why `claude agents --json` gave no list.
#[derive(Debug, PartialEq, Eq)]
pub enum AgentsFailure {
    NotFound,
    TimedOut,
    Failed { exit_code: Option<i32>, stderr_first_line: String },
    /// The output is not the agents list (`parse_agents_json`'s `Err`).
    Unreadable(String),
}

/// What one run of a child process ended with.
struct Finished {
    status: std::process::ExitStatus,
    stdout: Vec<u8>,
    stderr: Vec<u8>,
}

enum RunError {
    NotFound,
    TimedOut,
    Spawn(String),
}

/// After the child ends within its limit, how long the readers of its pipes
/// are waited for (a fixed grace, not what is left of the limit). A
/// grandchild that inherited the pipes and lives on (a background job of an rc
/// file or a hook) cannot keep the run waiting longer than this; what was read
/// by then is the output (requirements.md #104 契約3 の 1).
pub const PIPE_DRAIN_GRACE: Duration = Duration::from_secs(1);

/// What one reader of a pipe has read so far, a mark that tells its thread to
/// throw what it reads away, and a channel that disconnects when the pipe is
/// closed (the reader's thread has ended).
struct PipeReader {
    read: Arc<Mutex<Vec<u8>>>,
    /// Set when the output is taken ([`PipeReader::take_by`]) or the reader is
    /// dropped: a grandchild still holding the pipe may keep writing, and what
    /// it writes after that is read and dropped rather than kept
    /// (requirements.md #104 見直し 5・6 回目).
    discard: Arc<AtomicBool>,
    done: mpsc::Receiver<()>,
}

impl PipeReader {
    /// Read `pipe` on a thread of its own (so a full pipe never stalls the
    /// child), adding each chunk to the shared buffer as it comes — until the
    /// output is taken, after which each chunk is dropped. The thread keeps
    /// reading either way: closing the pipe would kill a grandchild that
    /// writes to it with SIGPIPE.
    ///
    /// `Err` when no thread can be made (the pipe is closed with it).
    fn spawn(pipe: Option<Box<dyn Read + Send>>) -> std::io::Result<Self> {
        let read = Arc::new(Mutex::new(Vec::new()));
        let discard = Arc::new(AtomicBool::new(false));
        let (tx, done) = mpsc::channel::<()>();
        let buf = Arc::clone(&read);
        let thrown_away = Arc::clone(&discard);
        std::thread::Builder::new()
            .name("claude-cli-pipe".into())
            .spawn(move || {
                // Dropping `tx` at the end tells the waiting side the pipe closed.
                let _tx = tx;
                let Some(mut pipe) = pipe else { return };
                let mut chunk = [0u8; 8192];
                loop {
                    match pipe.read(&mut chunk) {
                        Ok(0) => break,
                        Ok(n) => {
                            // The mark is read under the buffer's lock, which take_by holds while it sets the
                            // mark and takes the buffer: no chunk lands in the buffer after it was taken.
                            let mut buf = buf.lock().unwrap_or_else(|e| e.into_inner());
                            if !thrown_away.load(Ordering::Acquire) {
                                buf.extend_from_slice(&chunk[..n]);
                            }
                        }
                        Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                        Err(_) => break,
                    }
                }
            })?;
        Ok(PipeReader { read, discard, done })
    }

    /// Wait for the pipe to close until `until`, then take what was read. A
    /// pipe still held open by then is left to its thread, which reads and
    /// drops the rest and ends on its own when the pipe closes.
    fn take_by(self, until: Instant) -> Vec<u8> {
        let _ = self.done.recv_timeout(until.saturating_duration_since(Instant::now()));
        let mut read = self.read.lock().unwrap_or_else(|e| e.into_inner());
        self.discard.store(true, Ordering::Release);
        std::mem::take(&mut *read)
    }
}

impl Drop for PipeReader {
    /// A reader let go without its output taken (the child ran past its limit,
    /// or the other reader could not be made) throws away what its thread
    /// still reads: a grandchild outside the killed group may hold the pipe
    /// and keep writing (requirements.md #104 見直し 6 回目). After
    /// [`PipeReader::take_by`] the mark is already set and the buffer empty.
    fn drop(&mut self) {
        let mut read = self.read.lock().unwrap_or_else(|e| e.into_inner());
        self.discard.store(true, Ordering::Release);
        read.clear();
        read.shrink_to_fit();
    }
}

/// SIGKILL the process group `child` leads (grandchildren with it) and reap
/// the child.
fn kill_group(child: &mut std::process::Child) {
    let pgid = child.id() as i32;
    // SAFETY: kill(2) on the process group run_with_timeout started. Its id is
    // not reused while any member of the group is left (the child is not
    // reaped yet).
    unsafe {
        libc::kill(-pgid, libc::SIGKILL);
    }
    let _ = child.kill();
    let _ = child.wait();
}

/// Run `program args…` without a shell, in a process group of its own, and
/// collect its output.
///
/// - The child itself running past `timeout`: the whole group is killed
///   (grandchildren with it) and the run is `TimedOut`.
/// - The child ending within `timeout`: the readers of its pipes are waited
///   for at most [`PIPE_DRAIN_GRACE`] more. A pipe a grandchild still holds
///   open by then gives what was read so far, and the run is `Finished` with
///   the child's exit status. The group is not killed: grandchildren live on.
fn run_with_timeout(
    program: &Path,
    args: &[&str],
    path_env: Option<&str>,
    cwd: Option<&Path>,
    timeout: Duration,
) -> Result<Finished, RunError> {
    let mut command = Command::new(program);
    command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .process_group(0);
    for name in NESTING_ENV {
        command.env_remove(name);
    }
    if let Some(path) = path_env {
        command.env("PATH", path);
    }
    if let Some(dir) = cwd {
        command.current_dir(dir);
    }
    let mut child = command.spawn().map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => RunError::NotFound,
        _ => RunError::Spawn(format!("cannot start {}: {e}", program.display())),
    })?;
    let stdout_pipe = child.stdout.take().map(|p| Box::new(p) as Box<dyn Read + Send>);
    let stderr_pipe = child.stderr.take().map(|p| Box::new(p) as Box<dyn Read + Send>);
    let readers = PipeReader::spawn(stdout_pipe)
        .and_then(|stdout| PipeReader::spawn(stderr_pipe).map(|stderr| (stdout, stderr)));
    let (stdout, stderr) = match readers {
        Ok(readers) => readers,
        Err(e) => {
            // The child is already running: end its group rather than leave it unread
            // (2026-12-14 loop-item). A reader already made ends when the group's pipes close.
            kill_group(&mut child);
            return Err(RunError::Spawn(format!("cannot read the output of {}: {e}", program.display())));
        }
    };
    let deadline = Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(10)),
            _ => {
                kill_group(&mut child);
                // The readers are dropped here: their threads throw away what a grandchild outside
                // the killed group still writes, and end when the pipes close.
                return Err(RunError::TimedOut);
            }
        }
    };
    let drained_by = Instant::now() + PIPE_DRAIN_GRACE;
    let stdout = stdout.take_by(drained_by);
    let stderr = stderr.take_by(drained_by);
    Ok(Finished { status, stdout, stderr })
}

/// The mark printed just before `$PATH` by [`shell_path_command`].
pub const SHELL_PATH_BEGIN: &str = "__VELLIS_PATH_BEGIN__";
/// The mark printed just after `$PATH` by [`shell_path_command`].
pub const SHELL_PATH_END: &str = "__VELLIS_PATH_END__";

/// The command given to the shell to print its `PATH` between
/// [`SHELL_PATH_BEGIN`] and [`SHELL_PATH_END`], so whatever the rc files
/// print around it can be told apart.
pub fn shell_path_command() -> String {
    format!("printf '{SHELL_PATH_BEGIN}%s{SHELL_PATH_END}' \"$PATH\"")
}

/// The `PATH` between the last [`SHELL_PATH_BEGIN`] and the
/// [`SHELL_PATH_END`] after it, trimmed. `None` when a mark is missing or
/// nothing but white space is between them.
pub fn path_from_shell_output(stdout: &str) -> Option<String> {
    let start = stdout.rfind(SHELL_PATH_BEGIN)? + SHELL_PATH_BEGIN.len();
    let rest = &stdout[start..];
    let end = rest.find(SHELL_PATH_END)?;
    let path = rest[..end].trim();
    (!path.is_empty()).then(|| path.to_string())
}

/// `path_env` with the native installer's place (`<home>/.local/bin`) added
/// at the end, unless already there. Without a home, `path_env` as it is.
pub fn with_install_dirs(path_env: &str, home: Option<&Path>) -> String {
    let Some(home) = home else {
        return path_env.to_string();
    };
    let dir = home.join(".local/bin");
    let dir = dir.to_string_lossy();
    if path_env.split(':').any(|entry| entry == dir) {
        path_env.to_string()
    } else if path_env.is_empty() {
        dir.into_owned()
    } else {
        format!("{path_env}:{dir}")
    }
}

/// The `PATH` of the login shell as a terminal tab sees it: read from an
/// interactive login shell (`<login shell> -ilc`, so `~/.zshrc` is read too),
/// then, failing that, from a login shell (`-lc`). The value is taken from
/// between the marks of [`shell_path_command`], whatever the exit status (an
/// rc file may leave a non-zero one). `None` when neither gives it.
pub fn login_shell_path() -> Option<String> {
    let shell = crate::terminal::resolve_login_shell(
        crate::terminal::account_shell().as_deref(),
        std::env::var("SHELL").ok().as_deref(),
    );
    let command = shell_path_command();
    ["-ilc", "-lc"].iter().find_map(|flags| {
        let finished = run_with_timeout(
            Path::new(&shell),
            &[flags, &command],
            None,
            None,
            super::AGENTS_COMMAND_TIMEOUT,
        )
        .ok()?;
        path_from_shell_output(&String::from_utf8_lossy(&finished.stdout))
    })
}

/// Run `program agents --json` (no shell) and return its standard output.
/// Past `timeout` the child is killed (`TimedOut`); a non-zero exit is
/// `Failed`.
pub fn run_agents_json(program: &Path, timeout: Duration) -> Result<String, AgentsFailure> {
    run_agents_json_with_path(program, timeout, None)
}

/// [`run_agents_json`] with `PATH` set for the child (the login shell's,
/// so a `claude` launched through `env node` finds `node`).
pub fn run_agents_json_with_path(
    program: &Path,
    timeout: Duration,
    path_env: Option<&str>,
) -> Result<String, AgentsFailure> {
    stdout_of(run_with_timeout(program, AGENTS_ARGS, path_env, None, timeout))
}

/// The standard output of a run that exited with 0; the other ends as an
/// [`AgentsFailure`].
fn stdout_of(run: Result<Finished, RunError>) -> Result<String, AgentsFailure> {
    let finished = run.map_err(|e| match e {
        RunError::NotFound => AgentsFailure::NotFound,
        RunError::TimedOut => AgentsFailure::TimedOut,
        RunError::Spawn(message) => AgentsFailure::Unreadable(message),
    })?;
    if !finished.status.success() {
        let stderr = String::from_utf8_lossy(&finished.stderr);
        let first = stderr.lines().next().unwrap_or("").trim_end().to_string();
        return Err(AgentsFailure::Failed {
            exit_code: finished.status.code(),
            stderr_first_line: first,
        });
    }
    Ok(String::from_utf8_lossy(&finished.stdout).into_owned())
}

/// requirements.md #110 契約4: the longest `claude rm` may take before it is
/// stopped (it removes the session's worktree, which can take a while; a
/// stop part way may leave it partly removed, so the limit is generous).
pub const CLAUDE_RM_TIMEOUT: Duration = Duration::from_secs(120);

/// requirements.md #110 契約4: the arguments of `claude rm <id>` — exactly
/// these two, never an option that removes anyway. An id of another shape
/// (requirements.md #102 契約11 の 4) → `None`.
pub fn claude_rm_args(id: &str) -> Option<Vec<String>> {
    is_claude_attach_id(id).then(|| vec!["rm".to_string(), id.to_string()])
}

/// The first line of `text` that is not empty, trimmed.
pub(crate) fn first_nonempty_line(text: &str) -> Option<String> {
    text.lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .map(str::to_string)
}

/// The line when `claude rm <id>` (on `host`; `None`: This Mac) was stopped
/// at its time limit: it may have removed part of the session (requirements.md
/// #110 の判断 11).
pub(crate) fn claude_rm_timed_out_message(id: &str, host: Option<&str>) -> String {
    let on = host.map(|host| format!(" on {host}")).unwrap_or_default();
    format!("`{CLAUDE_EXECUTABLE} rm {id}` did not finish in time{on}; the session may be partly removed.")
}

/// requirements.md #110 契約4・7: run `program rm <id>` (no shell, stdin
/// closed so a question is never waited for, stopped with its process group
/// past `timeout`). An id of another shape starts nothing. `Err` is one line:
/// [`CLAUDE_NOT_FOUND_MESSAGE`] when `program` is not there, else why it did
/// not remove the session — the first line of its stderr, else of its
/// stdout, else its exit code.
pub fn run_claude_rm(program: &Path, id: &str, path_env: Option<&str>, timeout: Duration) -> Result<(), String> {
    let args = claude_rm_args(id).ok_or_else(|| "Not a background session id.".to_string())?;
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let finished = run_with_timeout(program, &args, path_env, None, timeout).map_err(|e| match e {
        RunError::NotFound => CLAUDE_NOT_FOUND_MESSAGE.to_string(),
        RunError::TimedOut => {
            claude_rm_timed_out_message(id, None)
        }
        RunError::Spawn(message) => first_nonempty_line(&message).unwrap_or(message),
    })?;
    if finished.status.success() {
        return Ok(());
    }
    Err(first_nonempty_line(&String::from_utf8_lossy(&finished.stderr))
        .or_else(|| first_nonempty_line(&String::from_utf8_lossy(&finished.stdout)))
        .unwrap_or_else(|| match finished.status.code() {
            Some(code) => format!("`{CLAUDE_EXECUTABLE} rm {id}` failed (exit code {code})."),
            None => format!("`{CLAUDE_EXECUTABLE} rm {id}` was ended by a signal."),
        }))
}

/// The arguments of `/cost` (requirements.md #104 契約3 の 1): print mode,
/// the local command only, nothing kept as a session, JSON out. Fixed: nothing
/// from the Web is added.
pub const COST_ARGS: &[&str] = &["-p", "/cost", "--no-session-persistence", "--output-format", "json"];

/// Run `program -p /cost …` ([`COST_ARGS`], no shell) in the folder `cwd`
/// (the caller passes the home) and return its standard output. Past
/// `timeout` the child's process group is killed (`TimedOut`); a non-zero
/// exit is `Failed` (as [`run_agents_json`]).
pub fn run_cost_json(
    program: &Path,
    cwd: &Path,
    timeout: Duration,
    path_env: Option<&str>,
) -> Result<String, AgentsFailure> {
    stdout_of(run_with_timeout(program, COST_ARGS, path_env, Some(cwd), timeout))
}

/// The words of 契約11. `NotFound` names the places searched (`searched`);
/// the others start with [`SESSIONS_UNREADABLE_MESSAGE`].
pub fn failure_message(failure: &AgentsFailure, searched: &str) -> String {
    match failure {
        AgentsFailure::NotFound => {
            if searched.is_empty() {
                format!("{CLAUDE_NOT_FOUND_MESSAGE} Searched: (no PATH)")
            } else {
                format!("{CLAUDE_NOT_FOUND_MESSAGE} Searched: {searched}")
            }
        }
        AgentsFailure::TimedOut => format!(
            "{SESSIONS_UNREADABLE_MESSAGE} `{CLAUDE_EXECUTABLE} {}` timed out.",
            AGENTS_ARGS.join(" ")
        ),
        AgentsFailure::Failed { exit_code, stderr_first_line } => {
            let how = match exit_code {
                Some(code) => format!("exit code {code}"),
                None => "ended by a signal".to_string(),
            };
            if stderr_first_line.is_empty() {
                format!("{SESSIONS_UNREADABLE_MESSAGE} ({how})")
            } else {
                format!("{SESSIONS_UNREADABLE_MESSAGE} ({how}) {stderr_first_line}")
            }
        }
        AgentsFailure::Unreadable(reason) => format!("{SESSIONS_UNREADABLE_MESSAGE} {reason}"),
    }
}
