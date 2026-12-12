//! CLI argument definitions for the `vellis` command.

use clap::{CommandFactory, Parser};

#[derive(Parser, Debug)]
#[command(
    name = "vellis",
    version,
    about = "A file viewer for Markdown, HTML, images, 3D models, video, audio and PDF"
)]
pub struct Cli {
    /// Target path or URI (file, directory, ssh://...)
    pub path: Option<String>,

    /// Switch the root of the running instance instead of opening a new file
    #[arg(short = 'r', long = "root")]
    pub root_switch: bool,

    /// Force a new window even if an instance is already running
    #[arg(short = 'n', long = "new-window")]
    pub new_window: bool,

    /// Do not fork; run the main process in foreground (for debugging)
    #[arg(long = "foreground", hide = true)]
    pub foreground: bool,

    /// Install a `vellis` symlink into `~/.local/bin` so the CLI is on PATH,
    /// then exit. Useful after installing the `.dmg` to `/Applications`.
    #[arg(long = "install-cli")]
    pub install_cli: bool,

    /// Open the marks sidebar (ai-collab) on startup, or focus the
    /// existing instance with the sidebar visible.
    #[arg(long = "marks")]
    pub marks: bool,

    /// Open the marks sidebar filtered to drifted marks
    /// (status = changed_by_agent / stale).  Implies `--marks`.
    #[arg(long = "changed")]
    pub changed: bool,

    /// Run an AI agent (defined in `~/.config/vellis/agents.toml`)
    /// against the current `.vellis/agent-inbox.md` and exit.  CLI-only
    /// — Tauri capabilities unaffected (`docs/ai-collab.md` §9.2).
    #[arg(long = "fix", value_name = "AGENT")]
    pub fix: Option<String>,

    /// Override the inbox path used by `--fix`.  Defaults to
    /// `<root>/.vellis/agent-inbox.md`.
    #[arg(long = "inbox", value_name = "PATH")]
    pub inbox: Option<std::path::PathBuf>,

    /// Verbosity (repeat -v for more: -v, -vv, -vvv)
    #[arg(short = 'v', long, action = clap::ArgAction::Count)]
    pub verbose: u8,

    /// Print build info (version / channel / flags) as JSON to stdout
    /// and exit. Used by the CI release-channel smoke since
    /// `get_build_info` is an IPC command not otherwise shell-invokable
    /// (feature-flags.md §3.6-A / R2-A).
    #[arg(long = "print-build-info")]
    pub print_build_info: bool,

    /// Run as the installer of the branch tree (requirements.md #96 判断 17):
    /// wait for the Vellis that started it to quit, replace
    /// /Applications/vellis.app with the app staged in `<DIR>` and open it.
    /// Not for people: hidden from `--help`.
    #[arg(long = "install-helper", hide = true, value_name = "DIR")]
    pub install_helper: Option<std::path::PathBuf>,

    /// Render `<FILE>` in a window nobody sees, print what went wrong while
    /// it rendered (CSP violations, failed loads, console errors…) as one
    /// JSON line and exit (requirements.md #72). Hidden from `--help`, but in
    /// every build — release included — since it checks the shipped app.
    #[arg(
        long = "self-check",
        value_name = "FILE",
        hide = true,
        conflicts_with_all = [
            "path",
            "root_switch",
            "new_window",
            "marks",
            "changed",
            "fix",
            "install_cli",
            "print_build_info",
        ]
    )]
    pub self_check: Option<std::path::PathBuf>,

    /// Relay a Claude Code status line to Vellis' Agents window, then run the
    /// status line command given after `--` on the same input and pass its
    /// output and exit code through: `vellis --statusline-relay -- <command…>`
    /// (requirements.md #94 契約8).
    #[arg(long = "statusline-relay")]
    pub statusline_relay: bool,

    /// Everything after `--`: the original status line command.
    #[arg(last = true, value_name = "COMMAND")]
    pub relay_command: Vec<String>,

    /// Write the state a tmux pane's Codex reports (OSC 7501) to `<FILE>`,
    /// reading the pane's output from the standard input until it ends
    /// (requirements.md #102): the command Vellis gives `tmux pipe-pane`.
    /// Not for people: hidden from `--help`.
    #[arg(long = "agents-tmux-relay", hide = true, value_name = "FILE")]
    pub agents_tmux_relay: Option<std::path::PathBuf>,

    /// The Codex the relay was attached for: when that process ends, the
    /// relay ends too (requirements.md #102, code-review 2 の 00). Only with
    /// `--agents-tmux-relay`; hidden from `--help`.
    #[arg(long = "agents-tmux-relay-pid", hide = true, value_name = "PID", requires = "agents_tmux_relay")]
    pub agents_tmux_relay_pid: Option<i32>,
}

/// The argument ids of the current AI integration's options (要件84 契約6).
/// Their `Cli` fields stay so they still parse (and still conflict with
/// `--self-check`); only `--help` hides them and `main` refuses them when
/// `ai_marks` is off.
const AI_OPTION_IDS: [&str; 4] = ["marks", "changed", "fix", "inbox"];

/// Exit code when `main` refuses an option this build does not offer
/// (要件84 契約6).
pub const UNAVAILABLE_OPTION_EXIT_CODE: i32 = 2;

/// `Cli::command()`, with `--marks` / `--changed` / `--fix` / `--inbox`
/// hidden from `--help` and `-h` when `ai_enabled` is false (要件84 契約6).
/// Hiding does not remove them: they still parse, so `main` can refuse
/// them with a message of its own.
pub fn command_with(ai_enabled: bool) -> clap::Command {
    let command = Cli::command();
    if ai_enabled {
        return command;
    }
    AI_OPTION_IDS.iter().fold(command, |command, id| {
        command.mut_arg(*id, |arg| arg.hide(true))
    })
}

/// The first of `--marks`, `--changed`, `--fix`, `--inbox` given on the
/// command line when `ai_enabled` is false, or `None` (要件84 契約6).
pub fn unavailable_option(cli: &Cli, ai_enabled: bool) -> Option<&'static str> {
    if ai_enabled {
        return None;
    }
    [
        (cli.marks, "--marks"),
        (cli.changed, "--changed"),
        (cli.fix.is_some(), "--fix"),
        (cli.inbox.is_some(), "--inbox"),
    ]
    .into_iter()
    .find_map(|(given, option)| given.then_some(option))
}

/// The one line `main` prints on stderr when it refuses `option`.
pub fn unavailable_option_message(option: &str) -> String {
    format!("vellis: {option} is not available in this version of Vellis")
}

/// The absolute path of a local `vellis <path>` argument that is not there,
/// or `None` (要件#5 追補d 契約1〜4).
///
/// `main` calls this before the IPC probe and before starting the app, and
/// exits with `no such file or directory` when it returns `Some`, instead of
/// opening the parent folder as if the file were there.
///
/// - An argument with `://` (`file://`, `ssh://` …) is not checked (契約3).
/// - An absolute path is taken as given; a relative one is joined to `cwd`.
///   No canonicalize: a missing path cannot be canonicalized, and the path
///   returned is the one checked.
/// - Only `try_exists() == Ok(false)` counts as missing — a dangling symlink
///   included, since `try_exists` follows links. `Err` (permissions and the
///   like) means "cannot tell", and the launch goes on as before so the
///   opening side reports it (契約2). `Path::exists()` would fold that `Err`
///   into "missing", so it is not used.
pub fn missing_local_path(path: &str, cwd: &std::path::Path) -> Option<std::path::PathBuf> {
    if path.contains("://") {
        return None;
    }
    let path = std::path::Path::new(path);
    let abs = if path.is_absolute() {
        path.to_path_buf()
    } else {
        cwd.join(path)
    };
    match abs.try_exists() {
        Ok(false) => Some(abs),
        Ok(true) | Err(_) => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use clap::Parser;

    #[test]
    fn parse_no_args() {
        let cli = Cli::parse_from(["vellis"]);
        assert!(cli.path.is_none());
        assert!(!cli.root_switch);
        assert!(!cli.new_window);
        assert!(!cli.foreground);
        assert_eq!(cli.verbose, 0);
    }

    #[test]
    fn parse_path_only() {
        let cli = Cli::parse_from(["vellis", "README.md"]);
        assert_eq!(cli.path.as_deref(), Some("README.md"));
        assert!(!cli.root_switch);
        assert!(!cli.new_window);
    }

    #[test]
    fn parse_root_switch() {
        let cli = Cli::parse_from(["vellis", "-r", "./docs"]);
        assert_eq!(cli.path.as_deref(), Some("./docs"));
        assert!(cli.root_switch);
    }

    #[test]
    fn parse_root_switch_long() {
        let cli = Cli::parse_from(["vellis", "--root", "./docs"]);
        assert!(cli.root_switch);
    }

    #[test]
    fn parse_new_window() {
        let cli = Cli::parse_from(["vellis", "-n", "README.md"]);
        assert!(cli.new_window);
        assert_eq!(cli.path.as_deref(), Some("README.md"));
    }

    #[test]
    fn parse_new_window_long() {
        let cli = Cli::parse_from(["vellis", "--new-window", "README.md"]);
        assert!(cli.new_window);
    }

    #[test]
    fn parse_foreground() {
        let cli = Cli::parse_from(["vellis", "--foreground"]);
        assert!(cli.foreground);
    }

    #[test]
    fn parse_verbose_levels() {
        let cli0 = Cli::parse_from(["vellis"]);
        assert_eq!(cli0.verbose, 0);

        let cli1 = Cli::parse_from(["vellis", "-v"]);
        assert_eq!(cli1.verbose, 1);

        let cli2 = Cli::parse_from(["vellis", "-vv"]);
        assert_eq!(cli2.verbose, 2);

        let cli3 = Cli::parse_from(["vellis", "-vvv"]);
        assert_eq!(cli3.verbose, 3);
    }

    #[test]
    fn parse_combined_flags() {
        let cli = Cli::parse_from(["vellis", "-n", "-vv", "--foreground", "file.md"]);
        assert!(cli.new_window);
        assert!(cli.foreground);
        assert_eq!(cli.verbose, 2);
        assert_eq!(cli.path.as_deref(), Some("file.md"));
    }

    #[test]
    fn parse_marks_flag() {
        let cli = Cli::parse_from(["vellis", "--marks"]);
        assert!(cli.marks);
        assert!(cli.path.is_none());
    }

    #[test]
    fn parse_marks_with_path() {
        let cli = Cli::parse_from(["vellis", "--marks", "./docs"]);
        assert!(cli.marks);
        assert_eq!(cli.path.as_deref(), Some("./docs"));
    }

    #[test]
    fn parse_changed_flag() {
        let cli = Cli::parse_from(["vellis", "--changed"]);
        assert!(cli.changed);
        assert!(!cli.marks);
        assert!(cli.path.is_none());
    }

    #[test]
    fn parse_changed_with_path() {
        let cli = Cli::parse_from(["vellis", "--changed", "./docs"]);
        assert!(cli.changed);
        assert_eq!(cli.path.as_deref(), Some("./docs"));
    }

    #[test]
    fn parse_fix_agent() {
        let cli = Cli::parse_from(["vellis", "--fix", "claude"]);
        assert_eq!(cli.fix.as_deref(), Some("claude"));
    }

    #[test]
    fn parse_fix_with_inbox_override() {
        let cli = Cli::parse_from([
            "vellis",
            "--fix",
            "codex",
            "--inbox",
            "/tmp/inbox.md",
        ]);
        assert_eq!(cli.fix.as_deref(), Some("codex"));
        assert_eq!(
            cli.inbox.as_deref(),
            Some(std::path::Path::new("/tmp/inbox.md"))
        );
    }
}
