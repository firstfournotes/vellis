//! Where a session runs (requirements.md #94 契約4, 2026-12-06): walk the
//! pid's parents and stop at the first place met — one of Vellis' terminal
//! shells, a tmux server, Claude Code's resident host, or a process inside an
//! `.app` bundle — or `Other` when nothing is met.
//!
//! The process facts come from libc only (`proc_pidinfo` with
//! `PROC_PIDT_SHORTBSDINFO` / `PROC_PIDTBSDINFO` / `PROC_PIDVNODEPATHINFO`, `proc_pidpath`,
//! `sysctl(KERN_PROCARGS2)`, `proc_listallpids` and `kill(pid, 0)`): no child
//! process is started and no file is read. The walking itself takes the lookup
//! as a function, so it is tested with a table in place of the real processes.

use std::ffi::CStr;

/// The deepest walk up the parents (a guard against a cycle).
pub const MAX_WALK_DEPTH: usize = 64;

/// The marks of Claude Code's resident host: one of these among `claude`'s
/// arguments after argv[0] (`claude bg-pty-host …`, `claude bg-spare …`).
pub const BACKGROUND_HOST_ARGS: &[&str] = &["bg-pty-host", "bg-spare"];

/// The name Claude Code runs under.
const CLAUDE_NAME: &str = "claude";

/// Hosts that run outside their app's bundle, by the start of their name:
/// iTerm2 copies its session server out of `iTerm.app` (to
/// `~/Library/Application Support/iTerm2/iTermServer-<version>`) and leaves it
/// to launchd, so neither its path nor its parents lead to `iTerm.app`.
const DETACHED_APP_HOSTS: &[(&str, &str)] = &[("iTermServer", "iTerm")];

/// One terminal session's shell.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TerminalShell {
    pub session_id: u32,
    /// The label of the window that owns the session.
    pub label: String,
    pub shell_pid: i32,
}

/// What is known about one process (the material of the walk).
#[derive(Clone, Debug, PartialEq, Eq, Default)]
pub struct ProcessFacts {
    /// The parent pid (launchd's children have 1; launchd itself 0).
    pub parent: i32,
    /// `p_comm` (cut at 16 characters).
    pub name: String,
    /// argv, argv[0] included (empty when it cannot be read).
    pub args: Vec<String>,
    /// The executable's absolute path, when it can be read.
    pub exe_path: Option<String>,
}

impl ProcessFacts {
    /// argv as words. A process may rewrite its title into argv[0]: Claude
    /// Code's resident host shows `claude bg-pty-host` as one argv[0], with
    /// `--bg-pty-host …` after it, so argv[0] is split at whitespace.
    pub(crate) fn arg_words(&self) -> impl Iterator<Item = &str> {
        let first = self.args.first().map(|a| a.split_whitespace()).into_iter().flatten();
        first.chain(self.args.iter().skip(1).map(String::as_str))
    }

    /// Whether this is Claude Code: its `p_comm`, or the last path component
    /// of its argv[0]'s first word, is `claude`. The native installer runs a
    /// binary named after its version (`p_comm` = `2.1.337`) under argv[0]
    /// `claude`, so the name alone is not enough.
    pub fn is_claude(&self) -> bool {
        self.name == CLAUDE_NAME
            || self
                .arg_words()
                .next()
                .is_some_and(|word| word.rsplit('/').next() == Some(CLAUDE_NAME))
    }

    /// Whether this is Claude Code's resident host (契約4: Background): a
    /// `claude` with one of [`BACKGROUND_HOST_ARGS`] among its arguments after
    /// the first word.
    fn is_background_host(&self) -> bool {
        self.is_claude() && self.arg_words().skip(1).any(|word| BACKGROUND_HOST_ARGS.contains(&word))
    }

    pub(crate) fn is_tmux(&self) -> bool {
        self.name == "tmux" || self.name.starts_with("tmux:")
    }

    /// The app this process belongs to: the outermost `.app` of its
    /// executable, or one of [`DETACHED_APP_HOSTS`].
    fn app_name(&self) -> Option<String> {
        self.exe_path.as_deref().and_then(app_name_of_path).or_else(|| {
            DETACHED_APP_HOSTS
                .iter()
                .find(|(prefix, _)| self.name.starts_with(prefix))
                .map(|(_, app)| app.to_string())
        })
    }
}

/// Where a pid runs (契約4). `App { name }` is the bundle's name without
/// `.app` (`Claude.app` → "Claude", `iTerm.app` → "iTerm").
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Place {
    Vellis { session_id: u32, label: String },
    Tmux,
    App { name: String },
    Background,
    Other,
}

/// The name of the outermost bundle in `path`: the leftmost component that
/// ends in `.app` and is followed by `Contents/`, without `.app`.
pub fn app_name_of_path(path: &str) -> Option<String> {
    let parts: Vec<&str> = path.split('/').collect();
    for (i, part) in parts.iter().enumerate() {
        let Some(name) = part.strip_suffix(".app") else {
            continue;
        };
        if name.is_empty() {
            continue;
        }
        // `<name>.app/Contents/<something>`: a bundle's own file.
        if parts.get(i + 1) == Some(&"Contents") && parts.get(i + 2).is_some_and(|p| !p.is_empty()) {
            return Some(name.to_string());
        }
    }
    None
}

/// The place of `pid`: from `pid` itself up through its parents, the first
/// of — in each step — one of `shells`' shells (Vellis), a tmux server, Claude
/// Code's resident host (Background), a process inside an `.app` or one of
/// [`DETACHED_APP_HOSTS`] (App). A step that is Claude Code itself
/// ([`ProcessFacts::is_claude`]) is never an App, even when its executable is
/// inside an `.app` (the native installer's `claude.app` bundle, #1072): the
/// CLI is not a terminal app of its own, so the walk goes on to its parent.
/// The walk ends in `Other` at pid 0 / 1 (launchd is not looked at), at a pid
/// with no facts, or after [`MAX_WALK_DEPTH`] steps.
pub fn place_of(
    pid: i32,
    shells: &[TerminalShell],
    facts_of: &dyn Fn(i32) -> Option<ProcessFacts>,
) -> Place {
    let mut current = pid;
    for _ in 0..MAX_WALK_DEPTH {
        if current <= 1 {
            return Place::Other;
        }
        let Some(facts) = facts_of(current) else {
            return Place::Other;
        };
        if let Some(shell) = shells.iter().find(|s| s.shell_pid == current) {
            return Place::Vellis { session_id: shell.session_id, label: shell.label.clone() };
        }
        if facts.is_tmux() {
            return Place::Tmux;
        }
        if facts.is_background_host() {
            return Place::Background;
        }
        if !facts.is_claude() {
            if let Some(name) = facts.app_name() {
                return Place::App { name };
            }
        }
        current = facts.parent;
    }
    Place::Other
}

/// `PROC_PIDT_SHORTBSDINFO` (`sys/proc_info.h`; not in the `libc` crate).
const PROC_PIDT_SHORTBSDINFO: libc::c_int = 13;

/// `struct proc_bsdshortinfo` (`sys/proc_info.h`; not in the `libc` crate).
/// Every field is there for the layout; only the parent, the name and the
/// user ids are read.
#[repr(C)]
#[allow(dead_code)]
struct ProcBsdShortInfo {
    pbsi_pid: u32,
    pbsi_ppid: u32,
    pbsi_pgid: u32,
    pbsi_status: u32,
    pbsi_comm: [libc::c_char; 16],
    pbsi_flags: u32,
    pbsi_uid: libc::uid_t,
    pbsi_gid: libc::gid_t,
    pbsi_ruid: libc::uid_t,
    pbsi_rgid: libc::gid_t,
    pbsi_svuid: libc::uid_t,
    pbsi_svgid: libc::gid_t,
    pbsi_rfu: u32,
}

const _: () = assert!(std::mem::size_of::<ProcBsdShortInfo>() == 64);

/// The parent and `p_comm` of `pid` (`proc_pidinfo(PROC_PIDT_SHORTBSDINFO)`),
/// or `None` when there is no such process. Unlike `PROC_PIDTBSDINFO`, this
/// is answered for another user's process too, such as the `login` (root)
/// between a terminal app and its shell, so the walk does not stop there.
fn short_info(pid: i32) -> Option<(i32, String)> {
    short_info_raw(pid)
        .map(|info| (info.pbsi_ppid as i32, c_chars_to_string(&info.pbsi_comm).unwrap_or_default()))
}

/// `proc_pidinfo(PROC_PIDT_SHORTBSDINFO)` of `pid` as it is.
fn short_info_raw(pid: i32) -> Option<ProcBsdShortInfo> {
    if pid <= 0 {
        return None;
    }
    let size = std::mem::size_of::<ProcBsdShortInfo>() as libc::c_int;
    // SAFETY: an all-zero ProcBsdShortInfo is a valid value of this plain C struct.
    let mut info: ProcBsdShortInfo = unsafe { std::mem::zeroed() };
    // SAFETY: the buffer is exactly one proc_bsdshortinfo, and its size is passed.
    let written = unsafe {
        libc::proc_pidinfo(
            pid,
            PROC_PIDT_SHORTBSDINFO,
            0,
            &mut info as *mut ProcBsdShortInfo as *mut libc::c_void,
            size,
        )
    };
    (written == size).then_some(info)
}

/// The name (`p_comm`) and the effective and the real user id of `pid`, or
/// `None` when there is no such process (requirements.md #107 契約4 の 1: the
/// arguments are read only for this user's own processes).
pub fn name_and_uids_of(pid: i32) -> Option<(String, libc::uid_t, libc::uid_t)> {
    short_info_raw(pid).map(|info| {
        (c_chars_to_string(&info.pbsi_comm).unwrap_or_default(), info.pbsi_uid, info.pbsi_ruid)
    })
}

/// What `proc_pidinfo(PROC_PIDTBSDINFO)` reports for `pid`, or `None` when
/// there is no such process (or it belongs to another user).
fn bsd_info(pid: i32) -> Option<libc::proc_bsdinfo> {
    if pid <= 0 {
        return None;
    }
    let size = std::mem::size_of::<libc::proc_bsdinfo>() as libc::c_int;
    // SAFETY: an all-zero proc_bsdinfo is a valid value of this plain C struct.
    let mut info: libc::proc_bsdinfo = unsafe { std::mem::zeroed() };
    // SAFETY: the buffer is exactly one proc_bsdinfo, and its size is passed.
    let written = unsafe {
        libc::proc_pidinfo(
            pid,
            libc::PROC_PIDTBSDINFO,
            0,
            &mut info as *mut libc::proc_bsdinfo as *mut libc::c_void,
            size,
        )
    };
    (written == size).then_some(info)
}

fn c_chars_to_string(chars: &[libc::c_char]) -> Option<String> {
    let bytes: Vec<u8> = chars.iter().take_while(|c| **c != 0).map(|c| *c as u8).collect();
    let text = String::from_utf8_lossy(&bytes).into_owned();
    (!text.is_empty()).then_some(text)
}

/// The executable's path (`proc_pidpath`).
fn exe_path_of(pid: i32) -> Option<String> {
    let mut buffer = vec![0u8; libc::PROC_PIDPATHINFO_MAXSIZE as usize];
    // SAFETY: the buffer holds PROC_PIDPATHINFO_MAXSIZE bytes, and that size is passed.
    let written = unsafe {
        libc::proc_pidpath(pid, buffer.as_mut_ptr() as *mut libc::c_void, buffer.len() as u32)
    };
    if written <= 0 {
        return None;
    }
    buffer.truncate(written as usize);
    let path = String::from_utf8_lossy(&buffer).into_owned();
    (!path.is_empty()).then_some(path)
}

/// `kern.argmax`: the largest argument area of a process.
fn arg_max() -> usize {
    let mut mib = [libc::CTL_KERN, libc::KERN_ARGMAX];
    let mut value: libc::c_int = 0;
    let mut size = std::mem::size_of::<libc::c_int>();
    // SAFETY: the out buffer is one c_int and its size is passed.
    let rc = unsafe {
        libc::sysctl(
            mib.as_mut_ptr(),
            mib.len() as libc::c_uint,
            &mut value as *mut libc::c_int as *mut libc::c_void,
            &mut size,
            std::ptr::null_mut(),
            0,
        )
    };
    if rc == 0 && value > 0 {
        value as usize
    } else {
        // The usual value on macOS.
        1024 * 1024
    }
}

/// argv of `pid` (`sysctl(KERN_PROCARGS2)`): `argc`, the executable's path,
/// padding NULs, then the `argc` arguments. Empty when it cannot be read (for
/// example, another user's process).
pub(crate) fn args_of(pid: i32) -> Vec<String> {
    if pid <= 0 {
        return Vec::new();
    }
    let mut mib = [libc::CTL_KERN, libc::KERN_PROCARGS2, pid];
    // Ask for the size first (a NULL buffer), so that each process costs its
    // own few bytes, not `kern.argmax`.
    let mut wanted: libc::size_t = 0;
    // SAFETY: a NULL out buffer asks only for the size, written to `wanted`.
    let rc = unsafe {
        libc::sysctl(
            mib.as_mut_ptr(),
            mib.len() as libc::c_uint,
            std::ptr::null_mut(),
            &mut wanted,
            std::ptr::null_mut(),
            0,
        )
    };
    if rc != 0 {
        return Vec::new();
    }
    let capacity = if wanted > 0 { wanted.min(arg_max()) } else { arg_max() };
    let mut buffer = vec![0u8; capacity];
    let mut size = buffer.len();
    // SAFETY: the out buffer holds `size` bytes, and `size` is passed by pointer.
    let rc = unsafe {
        libc::sysctl(
            mib.as_mut_ptr(),
            mib.len() as libc::c_uint,
            buffer.as_mut_ptr() as *mut libc::c_void,
            &mut size,
            std::ptr::null_mut(),
            0,
        )
    };
    let int_size = std::mem::size_of::<libc::c_int>();
    if rc != 0 || size < int_size {
        return Vec::new();
    }
    buffer.truncate(size);
    let mut argc_bytes = [0u8; 4];
    argc_bytes.copy_from_slice(&buffer[..int_size]);
    let argc = libc::c_int::from_ne_bytes(argc_bytes).max(0) as usize;
    let rest = &buffer[int_size..];
    // Skip the executable's path, then the NULs that pad it.
    let Some(path_end) = rest.iter().position(|b| *b == 0) else {
        return Vec::new();
    };
    let mut at = path_end;
    while at < rest.len() && rest[at] == 0 {
        at += 1;
    }
    let mut args = Vec::with_capacity(argc);
    for piece in rest[at..].split(|b| *b == 0) {
        if args.len() == argc {
            break;
        }
        args.push(String::from_utf8_lossy(piece).into_owned());
    }
    if args.len() < argc {
        // Cut short: what was read is not argv as a whole.
        return Vec::new();
    }
    args
}

/// The facts of `pid` (parent, `p_comm`, argv, executable), or `None` when
/// there is no such process.
pub fn facts_of(pid: i32) -> Option<ProcessFacts> {
    let (parent, name) = short_info(pid)?;
    Some(ProcessFacts { parent, name, args: args_of(pid), exe_path: exe_path_of(pid) })
}

/// Every pid on the machine (`proc_listallpids`).
pub fn all_pids() -> Vec<i32> {
    // SAFETY: a NULL buffer asks only for the count.
    let count = unsafe { libc::proc_listallpids(std::ptr::null_mut(), 0) };
    if count <= 0 {
        return Vec::new();
    }
    // Room for the processes started since the count was taken.
    let capacity = count as usize + 64;
    let mut pids: Vec<libc::pid_t> = vec![0; capacity];
    let bytes = (capacity * std::mem::size_of::<libc::pid_t>()) as libc::c_int;
    // SAFETY: the buffer holds `capacity` pids, and its size in bytes is passed.
    let listed = unsafe { libc::proc_listallpids(pids.as_mut_ptr() as *mut libc::c_void, bytes) };
    if listed <= 0 {
        return Vec::new();
    }
    pids.truncate((listed as usize).min(capacity));
    pids.retain(|pid| *pid > 0);
    pids
}

/// The current folder of `pid` (`proc_pidinfo(PROC_PIDVNODEPATHINFO)`).
pub fn cwd_of(pid: i32) -> Option<String> {
    if pid <= 0 {
        return None;
    }
    let size = std::mem::size_of::<libc::proc_vnodepathinfo>() as libc::c_int;
    // SAFETY: an all-zero proc_vnodepathinfo is a valid value of this plain C struct.
    let mut info: libc::proc_vnodepathinfo = unsafe { std::mem::zeroed() };
    // SAFETY: the buffer is exactly one proc_vnodepathinfo, and its size is passed.
    let written = unsafe {
        libc::proc_pidinfo(
            pid,
            libc::PROC_PIDVNODEPATHINFO,
            0,
            &mut info as *mut libc::proc_vnodepathinfo as *mut libc::c_void,
            size,
        )
    };
    if written != size {
        return None;
    }
    let flat: Vec<libc::c_char> = info.pvi_cdir.vip_path.iter().flatten().copied().collect();
    c_chars_to_string(&flat)
}

/// The parent of `pid`, or `None` when there is no such process (the same
/// value as `facts_of(pid).parent`).
pub fn ppid_of(pid: i32) -> Option<i32> {
    short_info(pid).map(|(parent, _)| parent)
}

/// Whether `pid` exists (`kill(pid, 0)`; `EPERM` counts as alive).
pub fn pid_alive(pid: i32) -> bool {
    if pid <= 0 {
        return false;
    }
    // SAFETY: signal 0 only checks for existence.
    if unsafe { libc::kill(pid, 0) } == 0 {
        return true;
    }
    std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
}

/// The process name (`p_comm`) of `pid`.
pub fn process_name_of(pid: i32) -> Option<String> {
    short_info(pid).map(|(_, name)| name).filter(|name| !name.is_empty())
}

/// The name of `pid`'s controlling terminal (such as `ttys003`), if it has one.
pub fn tty_of(pid: i32) -> Option<String> {
    let info = bsd_info(pid)?;
    let dev = info.e_tdev;
    if dev == 0 || dev == u32::MAX {
        return None;
    }
    // SAFETY: devname returns a pointer to a static buffer or NULL.
    let name = unsafe { libc::devname(dev as libc::dev_t, libc::S_IFCHR) };
    if name.is_null() {
        return None;
    }
    // SAFETY: a non-NULL result of devname is a NUL-terminated string.
    let name = unsafe { CStr::from_ptr(name) }.to_string_lossy().into_owned();
    (!name.is_empty() && name != "??").then_some(name)
}

/// requirements.md #111 契約11 (m): the foreground process group of `pid`'s
/// controlling terminal (`e_tpgid`), or `None` when it cannot be told (no
/// such process, another user's, no terminal).
pub fn terminal_foreground_pgid_of(pid: i32) -> Option<i32> {
    let info = bsd_info(pid)?;
    if info.e_tdev == 0 || info.e_tdev == u32::MAX {
        return None;
    }
    let pgid = info.e_tpgid as i32;
    (pgid > 0).then_some(pgid)
}

/// `tty` as `ps` writes it (`ttys003`, `pts/3`): without `/dev/`.
pub(crate) fn short_tty(tty: &str) -> &str {
    tty.strip_prefix("/dev/").unwrap_or(tty)
}

/// requirements.md #113 判断 19: whether `pid`'s process group is the
/// foreground process group of its controlling terminal, and that terminal
/// is `tty` (tmux's `#{pane_tty}`, such as `/dev/ttys003`). `false` when it
/// cannot be told (no such process, no terminal, another user's process).
pub fn holds_foreground_of(pid: i32, tty: &str) -> bool {
    let Some(info) = bsd_info(pid) else { return false };
    let tty = short_tty(tty);
    info.pbi_pgid != 0 && info.pbi_pgid == info.e_tpgid && !tty.is_empty() && tty_of(pid).as_deref() == Some(tty)
}
