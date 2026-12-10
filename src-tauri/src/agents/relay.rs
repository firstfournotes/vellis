//! `vellis --statusline-relay -- <command…>` (requirements.md #94 契約8).
//!
//! Claude Code runs the status line command with its JSON on standard input.
//! The relay (1) sends the agreed fields to the running Vellis as
//! `Request::AgentStatus`, giving up after [`RELAY_SEND_TIMEOUT`] and saying
//! nothing when it cannot, and (2) runs the user's own status line command
//! with the same standard input, passing its output and exit code through.
//! The status line therefore looks exactly as before, Vellis running or not.

use std::io::Write;
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::Duration;

use crate::agents::usage::extract_status_line;
use crate::ipc::protocol::Request;

/// The connection and the answer together, at most.
pub const RELAY_SEND_TIMEOUT: Duration = Duration::from_millis(100);

/// Exit code when the wrapped command cannot be started (the shells' own).
const CANNOT_START_EXIT_CODE: i32 = 127;

/// Send `request` to `socket` and wait for the answer, within
/// [`RELAY_SEND_TIMEOUT`] in all. Every failure is silent.
fn send_quietly(socket: &Path, request: &Request) {
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
    let Ok(mut line) = serde_json::to_string(request) else {
        return;
    };
    line.push('\n');
    let Ok(runtime) = tokio::runtime::Builder::new_current_thread().enable_all().build() else {
        return;
    };
    let socket = socket.to_path_buf();
    runtime.block_on(async move {
        let exchange = async {
            let stream = tokio::net::UnixStream::connect(&socket).await?;
            let (reader, mut writer) = stream.into_split();
            writer.write_all(line.as_bytes()).await?;
            writer.flush().await?;
            let mut answer = String::new();
            BufReader::new(reader).read_line(&mut answer).await?;
            Ok::<_, std::io::Error>(())
        };
        let _ = tokio::time::timeout(RELAY_SEND_TIMEOUT, exchange).await;
    });
}

/// Run the relay: send what `stdin` says to `socket`, then run `command`
/// (`command[0]` with `command[1..]`) on the same `stdin`, its standard output
/// and error inherited, and return its exit code. No command → 0, printing
/// nothing; a command that cannot start → 127.
pub fn relay_statusline(stdin: &[u8], command: &[String], socket: &Path) -> i32 {
    if let Ok(report) = extract_status_line(&String::from_utf8_lossy(stdin)) {
        send_quietly(socket, &Request::AgentStatus { report });
    }
    let Some((program, args)) = command.split_first() else {
        return 0;
    };
    let mut child = match Command::new(program)
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::inherit())
        .stderr(Stdio::inherit())
        .spawn()
    {
        Ok(child) => child,
        Err(_) => return CANNOT_START_EXIT_CODE,
    };
    if let Some(mut pipe) = child.stdin.take() {
        let input = stdin.to_vec();
        // On a thread of its own: a command that does not read its input must
        // not hold the relay up (a refused write is simply dropped).
        std::thread::spawn(move || {
            let _ = pipe.write_all(&input);
        });
    }
    match child.wait() {
        Ok(status) => {
            use std::os::unix::process::ExitStatusExt;
            status
                .code()
                .unwrap_or_else(|| 128 + status.signal().unwrap_or(0))
        }
        Err(_) => CANNOT_START_EXIT_CODE,
    }
}
