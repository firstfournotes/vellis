//! 要件94 段階2(ssh のリモートのマシン)の受け入れテスト — 本物の sshd で見つかった 3 点の直し
//! (契約15 (s2)(s3)・安全。AC-94-22・23・24 — 番号はオーケストレーターが記帳する)。
//! docs/requirements/req-94.md 契約15。公開の形は docs/requirements/req-94-interfaces.md §7.12(implementer はこれに従う)。
//!
//! 判定するもの:
//! - AC-94-22(見張り): 打ち切った実行がリモートに残らない。`REMOTE_COMMAND` の中の見張りが `REMOTE_WATCHDOG_SECS`(12 秒・`REMOTE_RUN_TIMEOUT` より短い)で
//!   claude とその子に TERM を送り、打ち切ったことを `__VELLIS_TIMED_OUT__` の行で返す。読む側はその出力を `TimedOut` にする(→ Can't connect)。
//!   実機(sshd 無し・`/bin/sh -c`): 40 秒眠る偽の claude(子に sleep)を 2 秒の見張りで止める。(a) コマンドが自分で終わる (b) 偽の claude とその子が残らない
//!   (c) 出力が TimedOut。見張りが火を噴かない普通の実行は、見張りの秒数を待たずに終わり(stdout の EOF が来る)、TimedOut にならない
//! - AC-94-23(切断): exec のチャネルが Close も ExitStatus も無いまま終わった(接続が落ちた)ら、`Ok` でなく `OpError::Disconnected`(純関数 `finish_exec`)。
//!   ExitStatus あり・Close あり・両方は Ok で出力そのまま。`run_exec` はこの関数で終わる(走査)。切断の失敗は Can't connect に読まれる
//! - AC-94-24(ps の行の上限): `ps` の各行をリモートで `REMOTE_PS_LINE_MAX_BYTES`(512)以下に切ってから送る(走査)。
//!   実機: 3000 バイトの引数を持つプロセスを立てて `/bin/sh -c` で動かし、ps の区画の各行が上限以下で、その行の pid・ppid・comm・args の最初の語は残る
//!
//! ## 赤の源
//! `agents::{REMOTE_WATCHDOG_SECS, REMOTE_WATCHDOG_ENV, REMOTE_PS_LINE_MAX_BYTES}`・`agents::remote::REMOTE_MARK_TIMED_OUT`・`fs::ssh::finish_exec` が無いのでコンパイルで赤。
//! 実機の 2 本は今の `REMOTE_COMMAND`(見張り無し・行を切らない)でも赤(40 秒の子が残る・3000 バイトの行がそのまま来る)。
//! ほかの統合テストのバイナリは巻き込まない(ファイルを分けている)。
//!
//! ## 判断の記録(test-writer 2026-12-07。正本=req-94-interfaces.md §7.12)
//! - 見張りの秒数は `REMOTE_WATCHDOG_SECS: u64 = 12`(秒の整数。コマンドの文字列に同じ数字を手で書く=`format!` で作らない原則はそのまま)。
//!   `${VELLIS_WATCHDOG_SECS:-12}` の形で、環境変数は短くする口(テスト用)。sshd は AcceptEnv に無い変数を渡さないので本番は常に既定
//! - 打ち切りの印は `__VELLIS_TIMED_OUT__ <秒>` の 1 行(AGENTS_END の直後)。`RemoteOutput` に項目を足さない(既存テストが構造体のリテラルを持つ)。
//!   読む側は BEGIN〜END の間にこの行があれば `Err(TimedOut)`(ほかの判定より先・印の外の行は今までどおり捨てる)
//! - `TimedOut` の文言 `Timed out after 15 s.` は変えない(既存テストが 15 を固定。12 秒の見張りも 15 秒の上限の内側で起きる同じ打ち切り)
//! - 切断の判定は `finish_exec(output, channel_closed)`: `exit_status` があるか `channel_closed`(Close か ExitSignal を受けた)なら Ok、どちらも無ければ
//!   `Disconnected(FsError)`。`FsError` の種類は接続の時間切れ(`Io(TimedOut)`)にしない(`remote_failure_of_fs_error` が ConnectTimedOut と読み違えないため)
//! - ps の行の上限は `REMOTE_PS_LINE_MAX_BYTES: usize = 512`。切る道具は固定しない(`cut -c1-512` でも awk でもよい): 走査は ps の行がパイプで数字 512 を含む処理に渡ることだけを見る

use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use vellis_lib::agents::remote::{
    parse_ps, parse_remote_output, remote_phase_of, split_remote_output, RemoteFailure, REMOTE_COMMAND,
    REMOTE_MARK_AGENTS_BEGIN, REMOTE_MARK_AGENTS_END, REMOTE_MARK_BEGIN, REMOTE_MARK_CLAUDE, REMOTE_MARK_END,
    REMOTE_MARK_HOME, REMOTE_MARK_PS_BEGIN, REMOTE_MARK_PS_END, REMOTE_MARK_SEARCHED, REMOTE_MARK_STDERR_BEGIN,
    REMOTE_MARK_STDERR_END, REMOTE_MARK_TIMED_OUT, REMOTE_MARK_VERSION,
};
use vellis_lib::agents::table::RemotePhase;
use vellis_lib::agents::{REMOTE_PS_LINE_MAX_BYTES, REMOTE_RUN_TIMEOUT, REMOTE_WATCHDOG_ENV, REMOTE_WATCHDOG_SECS};

#[cfg(feature = "provider-ssh")]
use vellis_lib::agents::remote::remote_failure_of_fs_error;
#[cfg(feature = "provider-ssh")]
use vellis_lib::fs::ssh::{finish_exec, ExecOutput};
#[cfg(feature = "provider-ssh")]
use vellis_lib::fs::ssh_pool::OpError;

// ---------------------------------------------------------------------------
// helpers(acceptance_req94_remote.rs と同じ流儀。別バイナリなので写す)
// ---------------------------------------------------------------------------

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn source(rel: &str) -> String {
    let path = manifest_dir().join("src").join(rel);
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("cannot read {}: {e}", path.display()))
}

fn strip_line_comments(src: &str) -> String {
    src.lines()
        .map(|line| match line.find("//") {
            Some(i) if i == 0 || !line[..i].ends_with(':') => &line[..i],
            _ => line,
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn code(rel: &str) -> String {
    strip_line_comments(&source(rel))
}

/// `fn name` の本体(最初の `{` から釣り合う `}` まで)。
fn fn_body(code: &str, name: &str) -> String {
    let needle = format!("fn {name}(");
    let start = code.find(&needle).unwrap_or_else(|| panic!("no `{needle}` in the source"));
    let open = code[start..].find('{').expect("fn body opens") + start;
    let mut depth = 0usize;
    for (i, c) in code[open..].char_indices() {
        match c {
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    return code[open..=open + i].to_string();
                }
            }
            _ => {}
        }
    }
    panic!("unbalanced fn body for {name}");
}

/// 印で挟んだ 1 回の出力を組み立てる(fixture と同じ形)。`exit` は `"0"` / `"1"` / `"-"`。
fn remote_output(claude: &str, searched: &str, home: &str, version: &str, agents: &str, exit: &str, stderr: &str, ps: &str) -> String {
    format!(
        "{REMOTE_MARK_BEGIN}\n{REMOTE_MARK_CLAUDE} {claude}\n{REMOTE_MARK_SEARCHED} {searched}\n{REMOTE_MARK_HOME} {home}\n{REMOTE_MARK_VERSION} {version}\n\
         {REMOTE_MARK_AGENTS_BEGIN}\n{agents}\n{REMOTE_MARK_AGENTS_END} {exit}\n{REMOTE_MARK_STDERR_BEGIN}\n{stderr}\n{REMOTE_MARK_STDERR_END}\n\
         {REMOTE_MARK_PS_BEGIN}\n{ps}\n{REMOTE_MARK_PS_END}\n{REMOTE_MARK_END}\n"
    )
}

const PS_SMALL: &str = "    1     0 systemd         /sbin/init\n  100     1 bash            -bash\n  200   100 claude          claude\n";

fn make_executable(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
}

/// 偽の claude を `<home>/.local/bin/claude` に置く。
fn install_fake_claude(home: &Path, script: &str) -> PathBuf {
    let bin = home.join(".local/bin");
    std::fs::create_dir_all(&bin).unwrap();
    let path = bin.join("claude");
    std::fs::write(&path, script).unwrap();
    make_executable(&path);
    path
}

/// `/bin/sh -c REMOTE_COMMAND` の 1 回(sshd 無し。acceptance_req94_remote.rs の 16 と同じ環境の作り方:
/// HOME・ZDOTDIR を一時フォルダ、SHELL=/bin/sh、PATH を固定、偽の claude は `$HOME/.local/bin`)。
/// 戻り: (stdout(EOF まで読めたとき)・stdout の EOF までの時間・コマンドが自分で終わったか)。
/// `deadline` を過ぎたら sh を止めて帰る(残った子が stdout のパイプを握っていると EOF は来ない → None)。
struct ShRun {
    stdout: Option<String>,
    elapsed: Duration,
    finished_on_its_own: bool,
}

fn run_remote_command(home: &Path, extra_env: &[(&str, &str)], deadline: Duration) -> ShRun {
    let mut command = Command::new("/bin/sh");
    command
        .arg("-c")
        .arg(REMOTE_COMMAND)
        .env_clear()
        .env("HOME", home)
        .env("ZDOTDIR", home)
        .env("SHELL", "/bin/sh")
        .env("PATH", "/usr/bin:/bin")
        .env("TERM", "dumb")
        .current_dir(home)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    for (k, v) in extra_env {
        command.env(k, v);
    }
    let started = Instant::now();
    let mut child: Child = command.spawn().expect("spawn /bin/sh");
    let mut stdout = child.stdout.take().unwrap();
    let mut stderr = child.stderr.take().unwrap();
    let (tx, rx) = mpsc::channel::<String>();
    std::thread::spawn(move || {
        let mut buf = String::new();
        let _ = stdout.read_to_string(&mut buf);
        let _ = tx.send(buf);
    });
    std::thread::spawn(move || {
        let mut sink = Vec::new();
        let _ = stderr.read_to_end(&mut sink);
    });
    let mut finished_on_its_own = false;
    while started.elapsed() < deadline {
        if child.try_wait().unwrap().is_some() {
            finished_on_its_own = true;
            break;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    if !finished_on_its_own {
        let _ = child.kill();
        let _ = child.wait();
    }
    let remaining = deadline.saturating_sub(started.elapsed()).max(Duration::from_secs(3));
    let stdout = rx.recv_timeout(remaining).ok();
    ShRun { stdout, elapsed: started.elapsed(), finished_on_its_own }
}

/// `kill -0`: その pid のプロセスがまだいる(ゾンビを含む)。
fn alive(pid: i32) -> bool {
    unsafe { libc::kill(pid, 0) == 0 }
}

/// `grace` の間に消えたら true。
fn gone_within(pid: i32, grace: Duration) -> bool {
    let until = Instant::now() + grace;
    while Instant::now() < until {
        if !alive(pid) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    !alive(pid)
}

fn read_pid(path: &Path) -> i32 {
    let text = std::fs::read_to_string(path).unwrap_or_else(|e| panic!("the fake claude did not write {}: {e}", path.display()));
    text.trim().parse::<i32>().unwrap_or_else(|e| panic!("not a pid in {}: {text:?} ({e})", path.display()))
}

/// 本物の `ps -A -o pid=,ppid=,comm=,args=` の、その pid の行(切っていない長さを見るため)。
fn raw_ps_line_of(pid: u32) -> String {
    let out = Command::new("ps").args(["-A", "-o", "pid=,ppid=,comm=,args="]).env("PATH", "/usr/bin:/bin").output().expect("ps");
    let text = String::from_utf8_lossy(&out.stdout);
    text.lines()
        .find(|line| line.split_whitespace().next() == Some(&pid.to_string()))
        .map(str::to_string)
        .unwrap_or_else(|| panic!("pid {pid} is not in this machine's ps"))
}

// ---------------------------------------------------------------------------
// AC-94-22 — 見張り: 打ち切った実行をリモートに残さない(契約15 (s3) の打ち切り・安全)
// ---------------------------------------------------------------------------

/// 1. 定数と走査: 見張りの秒数は定数(12・15 秒の上限より短い)。コマンドは `${VELLIS_WATCHDOG_SECS:-12}` で既定を持ち(環境変数は短くする口だけ)、
///    `kill` で止め、打ち切ったことを `__VELLIS_TIMED_OUT__` の行で返す。ホスト名も設定の値も入らないのは今までどおり。
#[test]
fn ac94_22_the_watchdog_is_a_constant_shorter_than_the_run_timeout_and_the_command_carries_it() {
    assert_eq!(REMOTE_WATCHDOG_SECS, 12, "12 s: cuts the command before the 15 s limit cuts the connection");
    assert!(REMOTE_WATCHDOG_SECS < REMOTE_RUN_TIMEOUT.as_secs(), "the watchdog fires before ExecPool gives up");
    assert!(REMOTE_RUN_TIMEOUT.as_secs() - REMOTE_WATCHDOG_SECS >= 2, "…with room for ps and the trip back");
    assert_eq!(REMOTE_WATCHDOG_ENV, "VELLIS_WATCHDOG_SECS");
    assert_eq!(REMOTE_MARK_TIMED_OUT, "__VELLIS_TIMED_OUT__");

    let command: &'static str = REMOTE_COMMAND;
    let default = format!("${{{REMOTE_WATCHDOG_ENV}:-{REMOTE_WATCHDOG_SECS}}}");
    assert!(command.contains(&default), "the command reads `{default}`: the constant's digits are the default, the env var only shortens it for tests");
    assert_eq!(command.matches(REMOTE_WATCHDOG_ENV).count(), 1, "the env var is read once (then held in a variable)");
    assert!(command.contains("kill"), "the watchdog sends a signal");
    assert!(command.contains(REMOTE_MARK_TIMED_OUT), "the command prints the cut-off mark");
    let agents_end = command.find(REMOTE_MARK_AGENTS_END).expect("AGENTS_END is printed");
    let timed_out = command.rfind(REMOTE_MARK_TIMED_OUT).expect("TIMED_OUT is printed");
    let version = command.rfind(REMOTE_MARK_VERSION).expect("VERSION is printed");
    assert!(agents_end < timed_out && timed_out < version, "the cut-off line comes right after AGENTS_END, before VERSION (between sections)");
    assert!(command.is_ascii(), "plain sh");
    for placeholder in ["{host}", "{}", "{0}", "<host>"] {
        assert!(!command.contains(placeholder), "no placeholder for a host: {placeholder}");
    }

    // The constant and the digits in the command are the same number (no format!: the implementer keeps them in step by hand, this test checks it).
    let remote = code("agents/remote.rs");
    let mut from = 0;
    while let Some(rel) = remote[from..].find("format!(") {
        let at = from + rel;
        let end = remote[at..].find(';').map(|i| at + i).unwrap_or(remote.len());
        assert!(!remote[at..end].contains("REMOTE_COMMAND"), "the command is not built with format!: {}", &remote[at..end]);
        from = end;
    }
}

/// 2. 読む(純関数): BEGIN〜END の間に `__VELLIS_TIMED_OUT__` の行があれば TimedOut(終了コードや JSON より先)。印の外(挨拶)にあっても読まない。
///    印が無ければ今までどおり。TimedOut は Can't connect。
#[test]
fn ac94_22_the_cut_off_mark_reads_as_timed_out() {
    let searched = "/usr/bin:/bin:/home/x/.local/bin";
    let ok_text = remote_output("/home/x/.local/bin/claude", searched, "/home/x", "", "[]", "0", "", PS_SMALL);
    assert!(parse_remote_output(&ok_text).is_ok(), "without the mark nothing changes");

    // The watchdog fired: claude was killed (143), the mark follows AGENTS_END, the version was asked as for any failure.
    let end_line = format!("{REMOTE_MARK_AGENTS_END} 0\n");
    assert!(ok_text.contains(&end_line));
    let cut = ok_text.replacen(&end_line, &format!("{REMOTE_MARK_AGENTS_END} 143\n{REMOTE_MARK_TIMED_OUT} {REMOTE_WATCHDOG_SECS}\n"), 1);
    assert_eq!(parse_remote_output(&cut), Err(RemoteFailure::TimedOut), "the mark wins over the exit code and the (empty) JSON");
    // …also when claude happened to exit 0 and print good JSON just as the watchdog fired: cut is cut.
    let cut_ok = ok_text.replacen(&end_line, &format!("{REMOTE_MARK_AGENTS_END} 0\n{REMOTE_MARK_TIMED_OUT} {REMOTE_WATCHDOG_SECS}\n"), 1);
    assert_eq!(parse_remote_output(&cut_ok), Err(RemoteFailure::TimedOut));
    // …and the mark without a value (a shell that printed nothing after it).
    let cut_bare = ok_text.replacen(&end_line, &format!("{REMOTE_MARK_AGENTS_END} 143\n{REMOTE_MARK_TIMED_OUT}\n"), 1);
    assert_eq!(parse_remote_output(&cut_bare), Err(RemoteFailure::TimedOut));

    // The mark in the banner (before BEGIN) or after END is noise, as every line outside the marks is.
    let banner = format!("{REMOTE_MARK_TIMED_OUT} 12\n{ok_text}");
    assert!(parse_remote_output(&banner).is_ok(), "before BEGIN: dropped");
    let trailer = format!("{ok_text}{REMOTE_MARK_TIMED_OUT} 12\n");
    assert!(parse_remote_output(&trailer).is_ok(), "after END: dropped");
    // A word that merely starts with the mark is not the mark.
    let lookalike = ok_text.replacen(&end_line, &format!("{REMOTE_MARK_AGENTS_END} 0\n{REMOTE_MARK_TIMED_OUT}X\n"), 1);
    assert!(parse_remote_output(&lookalike).is_ok(), "`__VELLIS_TIMED_OUT__X` is not the mark");

    // Phase: the cut-off is Can't connect (契約15 (s4)), the message is the one already fixed.
    assert!(matches!(remote_phase_of("mac-mini", &RemoteFailure::TimedOut), RemotePhase::CantConnect { .. }));
    // split_remote_output still reads the frame of a cut output or says TimedOut; it never reports a missing mark for it.
    match split_remote_output(&cut) {
        Ok(out) => assert_eq!(out.exit_code, Some(143)),
        Err(RemoteFailure::TimedOut) => {}
        Err(other) => panic!("a cut output is TimedOut, not {other:?}"),
    }
}

/// 3. 実機(sshd 無し): 40 秒眠る偽の claude(子に `sleep 40`)を 2 秒の見張りで止める。
///    (a) コマンドが自分で終わり stdout の EOF が来る(残った子がパイプを握らない) (b) 偽の claude とその子が残らない (c) 出力が TimedOut。
///    (d) 普通の実行(すぐ答える偽の claude)は見張りの秒数(8 秒)を待たずに終わり、TimedOut にならない(見張り自身がパイプを握って残らない)。
#[test]
fn ac94_22_a_hanging_claude_is_killed_with_its_child_and_the_run_reads_as_timed_out() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }

    // (a)(b)(c)
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    install_fake_claude(
        home,
        "#!/bin/sh\n\
         if [ \"$1\" = \"agents\" ] && [ \"$2\" = \"--json\" ]; then\n\
           echo $$ > \"$HOME/claude.pid\"\n\
           sleep 40 &\n\
           echo $! > \"$HOME/child.pid\"\n\
           wait\n\
           exit 7\n\
         fi\n\
         if [ \"$1\" = \"--version\" ]; then echo '2.1.337 (Claude Code)'; exit 0; fi\n\
         exit 1\n",
    );
    let watchdog = "2";
    let run = run_remote_command(home, &[(REMOTE_WATCHDOG_ENV, watchdog)], Duration::from_secs(25));
    let mut problems: Vec<String> = Vec::new();
    if !run.finished_on_its_own {
        problems.push("the command did not finish on its own within 25 s (the fake claude sleeps 40 s; the watchdog is 2 s)".into());
    }
    if run.elapsed > Duration::from_secs(20) {
        problems.push(format!("stdout's EOF took {:?}: a child of the killed claude still holds the pipe", run.elapsed));
    }
    let claude_pid = read_pid(&home.join("claude.pid"));
    let child_pid = read_pid(&home.join("child.pid"));
    if !gone_within(claude_pid, Duration::from_secs(3)) {
        problems.push(format!("the fake claude (pid {claude_pid}) is still alive after the run"));
    }
    if !gone_within(child_pid, Duration::from_secs(3)) {
        problems.push(format!("the fake claude's child `sleep 40` (pid {child_pid}) is still alive after the run: TERM must reach the children too"));
        unsafe {
            libc::kill(child_pid, libc::SIGKILL);
        }
    }
    match &run.stdout {
        None => problems.push("no stdout (EOF never came)".into()),
        Some(stdout) => {
            if !stdout.contains(REMOTE_MARK_TIMED_OUT) {
                problems.push(format!("the output has no {REMOTE_MARK_TIMED_OUT} line\n--- stdout ---\n{stdout}"));
            }
            match parse_remote_output(stdout) {
                Err(RemoteFailure::TimedOut) => {}
                other => problems.push(format!("the cut-off run must read as TimedOut, not {other:?}\n--- stdout ---\n{stdout}")),
            }
        }
    }
    assert!(problems.is_empty(), "{}", problems.join("\n"));

    // (d) a normal run with an 8 s watchdog ends well before 8 s and is not TimedOut.
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    install_fake_claude(
        home,
        "#!/bin/sh\n\
         if [ \"$1\" = \"agents\" ] && [ \"$2\" = \"--json\" ]; then echo '[]'; exit 0; fi\n\
         if [ \"$1\" = \"--version\" ]; then echo '2.1.337 (Claude Code)'; exit 0; fi\n\
         exit 1\n",
    );
    let run = run_remote_command(home, &[(REMOTE_WATCHDOG_ENV, "8")], Duration::from_secs(25));
    assert!(run.finished_on_its_own, "a normal run finishes");
    assert!(run.elapsed < Duration::from_secs(6), "stdout's EOF came after {:?}: the watchdog's own sleep must not hold the pipe for 8 s", run.elapsed);
    let stdout = run.stdout.expect("stdout");
    let read = parse_remote_output(&stdout).unwrap_or_else(|e| panic!("a normal run reads: {e:?}\n--- stdout ---\n{stdout}"));
    assert!(read.sessions.is_empty());
    assert!(!stdout.contains(REMOTE_MARK_TIMED_OUT), "the watchdog did not fire: no mark\n--- stdout ---\n{stdout}");
}

// ---------------------------------------------------------------------------
// AC-94-23 — 切断: Close も ExitStatus も無い終わりは Disconnected(契約15 (s2) の「切れていたら開き直す」)
// ---------------------------------------------------------------------------

/// 4. 純関数 `finish_exec`: ExitStatus あり → Ok・Close あり → Ok・両方 → Ok(出力そのまま)。どちらも無い(`channel.wait()` が None)→ `OpError::Disconnected`。
///    その失敗は接続の時間切れではなく、Can't connect に読まれる。`run_exec` はこの関数で終わる(走査)。
#[cfg(feature = "provider-ssh")]
#[test]
fn ac94_23_an_exec_channel_that_ends_without_close_or_exit_status_is_a_disconnect() {
    let output = |exit_status: Option<u32>| ExecOutput { stdout: b"__VELLIS_REMOTE_BEGIN__\npartial".to_vec(), stderr: b"warn\n".to_vec(), exit_status };

    // ExitStatus, no Close (the connection went before Close but the command had ended): the result stands.
    match finish_exec(output(Some(0)), false) {
        Ok(out) => assert_eq!(out, output(Some(0))),
        Err(e) => panic!("ExitStatus seen: Ok, not {e:?}"),
    }
    match finish_exec(output(Some(143)), false) {
        Ok(out) => assert_eq!(out.exit_status, Some(143)),
        Err(e) => panic!("a non-zero ExitStatus is still a finished command: {e:?}"),
    }
    // Close, no ExitStatus (ended by a signal, or sshd said nothing): the result stands with exit_status None.
    match finish_exec(output(None), true) {
        Ok(out) => assert_eq!(out, output(None)),
        Err(e) => panic!("Close seen: Ok, not {e:?}"),
    }
    // Both.
    match finish_exec(output(Some(1)), true) {
        Ok(out) => assert_eq!(out, output(Some(1))),
        Err(e) => panic!("{e:?}"),
    }
    // Neither: `channel.wait()` returned None while the command ran — the connection is gone.
    match finish_exec(output(None), false) {
        Err(OpError::Disconnected(e)) => {
            let words = e.to_string();
            assert!(words.is_ascii(), "English: {words}");
            let failure = remote_failure_of_fs_error(&e);
            assert!(!matches!(failure, RemoteFailure::ConnectTimedOut), "a dropped connection is not `Connection timed out`: {failure:?}");
            assert!(!matches!(failure, RemoteFailure::TimedOut | RemoteFailure::Unreadable(_)), "{failure:?}");
            assert!(matches!(remote_phase_of("mac-mini", &failure), RemotePhase::CantConnect { .. }), "Can't connect, not Can't read sessions: {failure:?}");
        }
        Err(OpError::Failed(e)) => panic!("Failed is kept and not retried by the pool; a lost connection must be Disconnected: {e}"),
        Ok(out) => panic!("a channel that ended without Close or ExitStatus must not be taken as a result: {out:?}"),
    }
    // An empty output that ended the same way is a disconnect too (nothing arrived at all).
    assert!(matches!(finish_exec(ExecOutput::default(), false), Err(OpError::Disconnected(_))));

    // Scan: run_exec ends through finish_exec, so the pool's "reopen once" (ConnectionPool::run) sees the disconnect.
    let ssh = code("fs/ssh.rs");
    let body = fn_body(&ssh, "run_exec");
    assert!(body.contains("finish_exec("), "run_exec returns finish_exec(out, …): {body}");
    assert!(body.contains("ChannelMsg::Close"), "Close is still watched for");
    assert!(body.contains("ChannelMsg::ExitStatus"), "ExitStatus is still read");
    assert!(ssh.contains("pub fn finish_exec("), "fs::ssh::finish_exec is public (tested on its own)");
}

// ---------------------------------------------------------------------------
// AC-94-24 — ps の行の上限(契約15 安全: 1 MiB の上限に余裕を持たせる)
// ---------------------------------------------------------------------------

/// 5. 定数と走査: `REMOTE_PS_LINE_MAX_BYTES` は 512。コマンドの ps の行は、その数字を含む処理にパイプで渡る(`cut -c1-512` など)。
#[test]
fn ac94_24_ps_lines_are_cut_on_the_remote_to_a_constant_length() {
    assert_eq!(REMOTE_PS_LINE_MAX_BYTES, 512);
    assert!(REMOTE_PS_LINE_MAX_BYTES * 2048 <= vellis_lib::agents::REMOTE_OUTPUT_MAX_BYTES, "2048 processes of the longest line still fit the 1 MiB");
    let ps_line = REMOTE_COMMAND
        .lines()
        .find(|line| line.contains("ps -A -o pid=,ppid=,comm=,args="))
        .expect("the one ps line (the form that works on Linux and macOS)");
    assert!(ps_line.contains('|'), "ps is piped into something that cuts the lines: {ps_line}");
    let after_pipe = &ps_line[ps_line.find('|').unwrap()..];
    assert!(after_pipe.contains(&REMOTE_PS_LINE_MAX_BYTES.to_string()), "the cut length is the constant's digits ({REMOTE_PS_LINE_MAX_BYTES}): {ps_line}");
    assert_eq!(REMOTE_COMMAND.matches("ps -A").count(), 1, "ps runs once");
}

/// 6. 実機(sshd 無し): 3000 バイトの引数を持つプロセスを立て、`/bin/sh -c` で REMOTE_COMMAND を動かす。本物の ps のその行は 512 を超えるが、
///    出力の ps の区画の各行は上限以下。切ってもその行の pid・ppid・comm と args の最初の語は残る(parse_ps が読める)。
#[test]
fn ac94_24_the_command_sends_ps_lines_no_longer_than_the_limit_and_keeps_pid_ppid_comm_and_argv0() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }
    // A process of this test's own with a very long argument list (sh -c keeps the extra words as $0, $1…: they show in ps args).
    // Two statements (`; :`): with a single command, bash-as-/bin/sh execs itself into `sleep` and the long args vanish.
    let marker = "vellis-test-long-args";
    let long_arg = "x".repeat(3000);
    let mut long = Command::new("/bin/sh")
        .args(["-c", "sleep 30; :", marker, &long_arg])
        .env_clear()
        .env("PATH", "/usr/bin:/bin")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("spawn the long-args process");
    let long_pid = long.id();
    let me = std::process::id() as i32;

    let result = std::panic::catch_unwind(|| {
        let raw = raw_ps_line_of(long_pid);
        assert!(raw.len() > REMOTE_PS_LINE_MAX_BYTES, "this machine's ps prints the whole args when piped ({} bytes): the cut has work to do", raw.len());
        assert!(raw.contains(marker), "{raw}");

        let dir = tempfile::tempdir().unwrap();
        let home = dir.path();
        install_fake_claude(
            home,
            "#!/bin/sh\n\
             if [ \"$1\" = \"agents\" ] && [ \"$2\" = \"--json\" ]; then echo '[]'; exit 0; fi\n\
             if [ \"$1\" = \"--version\" ]; then echo '2.1.337 (Claude Code)'; exit 0; fi\n\
             exit 1\n",
        );
        let run = run_remote_command(home, &[], Duration::from_secs(30));
        assert!(run.finished_on_its_own, "the remote command must finish on its own");
        let stdout = run.stdout.expect("stdout");
        let split = split_remote_output(&stdout).unwrap_or_else(|e| panic!("{e:?}\n--- stdout ---\n{stdout}"));
        let longest = split.ps.lines().map(str::len).max().unwrap_or(0);
        assert!(longest <= REMOTE_PS_LINE_MAX_BYTES, "a ps line of {longest} bytes came through; the limit is {REMOTE_PS_LINE_MAX_BYTES}");
        let entries = parse_ps(&split.ps);
        let mine = entries.iter().find(|e| e.pid == long_pid as i32).unwrap_or_else(|| panic!("pid {long_pid} is not in the ps section ({} entries)", entries.len()));
        assert_eq!(mine.ppid, me, "ppid survives the cut");
        assert!(mine.comm.ends_with("sh"), "comm survives the cut: {:?}", mine.comm);
        assert_eq!(mine.args.split_whitespace().next(), Some("/bin/sh"), "argv[0] (the .app test's word) survives the cut: {:?}", mine.args);
        assert!(mine.args.contains(marker), "the words before the long one are still there: {:?}", mine.args);
        assert!(!mine.args.contains(&long_arg), "the 3000-byte word is cut");
        // The rest of the output is untouched: the sessions read, this test's own process is in the table.
        let read = parse_remote_output(&stdout).unwrap();
        assert!(read.sessions.is_empty());
        assert!(read.ps.iter().any(|e| e.pid == me));
    });

    let _ = long.kill();
    let _ = long.wait();
    if let Err(panic) = result {
        std::panic::resume_unwind(panic);
    }
}
