//! 要件94 段階1(Agents の窓)の受け入れテスト — 使用量の中継(契約8・9。AC-94-8・AC-94-9 の Rust 側)。
//! docs/requirements/req-94.md 契約8・9・12。公開の形は docs/requirements/req-94-interfaces.md §1.6・§1.7(implementer はこれに従う)。
//!
//! 判定するもの:
//! - AC-94-8: `vellis --statusline-relay -- <command…>` は (1) 標準入力の status line の JSON から決まった項目だけを `Request::AgentStatus` にして
//!   Unix ソケットへ送り(Vellis が動いていなければ 100 ms 以内に諦める)、(2) 同じ標準入力で元のコマンドを実行してその標準出力と終了コードをそのまま返す。
//!   実際にビルドした `vellis`(`CARGO_BIN_EXE_vellis`)で `cat` と `sh -c 'exit 3'` を包み、偽の本体(ソケット)が受けた 1 行を見る
//! - AC-94-9: 受けた側はメモリの中だけに置く(`UsageState::receive`)。rate_limits の窓は来たものだけ置き換える。コストは動いているセッションの合計
//! - CLI: `--statusline-relay` と `--` の後ろ(元のコマンド)の解析。main.rs は IPC の probe より前で分岐する(ソース走査)
//!
//! ## 赤の源
//! `vellis_lib::agents`・`Request::AgentStatus`・`Cli::statusline_relay` が無いのでこのバイナリはコンパイルで赤。
//!
//! ## 判断の記録(test-writer 2026-12-04)
//! - バイナリで試すときは必ずソケットに listener を置く(答えない listener でも)。置かないと、途中まで実装された版が IPC の probe に落ちて
//!   GUI を起動し得る(acceptance_req3d.rs の守りと同じ)。「ソケットが無い」場合は関数(`relay_statusline`)で試す
//! - 100 ms の上限は関数で測る(プロセスの起動の揺れを含めない): 接続はできるが答えないソケットで 350 ms 以内。バイナリ側は 1.5 秒以内の緩い上限だけ
//! - 標準エラーは見ない(元のコマンドの stderr は継承=そのまま。中継の失敗は黙る、が契約)

use std::io::{BufRead, BufReader, Write};
use std::os::unix::net::UnixListener;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use clap::Parser;

use vellis_lib::agents::relay::{relay_statusline, RELAY_SEND_TIMEOUT};
use vellis_lib::agents::usage::{extract_status_line, AgentStatusReport, RateWindow, UsageState};
use vellis_lib::cli::Cli;
use vellis_lib::ipc::protocol::{Request, Response};
use vellis_lib::ipc::server::socket_path_for;

const CHILD_LIMIT: Duration = Duration::from_secs(10);

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn statusline_json() -> Vec<u8> {
    std::fs::read(manifest_dir().join("tests/fixtures/req94/statusline.json")).expect("fixture")
}

fn code_of(rel: &str) -> String {
    let src = std::fs::read_to_string(manifest_dir().join(rel)).unwrap_or_default();
    src.lines()
        .map(|line| match line.find("//") {
            Some(i) if i == 0 || !line[..i].ends_with(':') => &line[..i],
            _ => line,
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// 一時の XDG_RUNTIME_DIR と、そこに `vellis` が引くソケットの道。
struct Env {
    dir: tempfile::TempDir,
}

impl Env {
    fn new() -> Self {
        Self { dir: tempfile::tempdir().expect("tempdir") }
    }
    fn runtime_dir(&self) -> &Path {
        self.dir.path()
    }
    fn socket(&self) -> PathBuf {
        // SAFETY: getuid has no preconditions.
        let uid = unsafe { libc::getuid() };
        socket_path_for(Some(self.runtime_dir()), uid)
    }
}

/// 接続はできるが決して答えない本体(accept しない listener。backlog が接続を受ける)。
fn silent_listener(socket: &Path) -> UnixListener {
    let _ = std::fs::remove_file(socket);
    UnixListener::bind(socket).expect("bind silent listener")
}

/// 1 接続だけ受け、最初の 1 行を返してから `{"type":"Ok"}` を答える偽の本体。
fn replying_server(socket: &Path) -> mpsc::Receiver<String> {
    let _ = std::fs::remove_file(socket);
    let listener = UnixListener::bind(socket).expect("bind mock main");
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        if let Ok((stream, _)) = listener.accept() {
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut line = String::new();
            let _ = reader.read_line(&mut line);
            let mut writer = stream;
            let _ = writer.write_all(format!("{}\n", serde_json::to_string(&Response::Ok).unwrap()).as_bytes());
            let _ = writer.flush();
            let _ = tx.send(line);
        }
    });
    rx
}

struct Run {
    status: std::process::ExitStatus,
    stdout: Vec<u8>,
    elapsed: Duration,
}

/// ビルドされた `vellis --statusline-relay -- <command>` を、`stdin` を流して走らせる。
fn run_relay(env: &Env, stdin: &[u8], command: &[&str]) -> Run {
    assert!(env.socket().exists(), "test setup: a listener must sit on the socket before starting vellis (no GUI)");
    let started = Instant::now();
    let mut child = Command::new(env!("CARGO_BIN_EXE_vellis"))
        .arg("--statusline-relay")
        .arg("--")
        .args(command)
        .env("XDG_RUNTIME_DIR", env.runtime_dir())
        .env("HOME", env.runtime_dir())
        .current_dir(env.runtime_dir())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn the built vellis binary");
    {
        let mut pipe = child.stdin.take().expect("stdin");
        pipe.write_all(stdin).expect("write stdin");
    }
    loop {
        match child.try_wait().expect("poll vellis") {
            Some(_) => break,
            None => {
                if started.elapsed() > CHILD_LIMIT {
                    let _ = child.kill();
                    let out = child.wait_with_output().unwrap();
                    panic!("vellis did not exit within {CHILD_LIMIT:?}; killed. stderr: {}", String::from_utf8_lossy(&out.stderr));
                }
                std::thread::sleep(Duration::from_millis(10));
            }
        }
    }
    let elapsed = started.elapsed();
    let output = child.wait_with_output().expect("collect output");
    Run { status: output.status, stdout: output.stdout, elapsed }
}

fn report_from_fixture() -> AgentStatusReport {
    extract_status_line(std::str::from_utf8(&statusline_json()).unwrap()).expect("fixture extracts")
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

/// 1. `--statusline-relay -- <command…>`: `--` の後ろが元のコマンド(オプションに見える語も含めてそのまま)。
#[test]
fn ac94_8_cli_parses_statusline_relay_and_the_command_after_the_double_dash() {
    let cli = Cli::parse_from(["vellis", "--statusline-relay", "--", "my-statusline", "--json", "x y"]);
    assert!(cli.statusline_relay);
    assert_eq!(cli.relay_command, vec!["my-statusline", "--json", "x y"]);
    assert!(cli.path.is_none(), "the command is not taken as the path to open");

    let bare = Cli::parse_from(["vellis", "--statusline-relay"]);
    assert!(bare.statusline_relay);
    assert!(bare.relay_command.is_empty(), "no command: just send");

    let plain = Cli::parse_from(["vellis", "README.md"]);
    assert!(!plain.statusline_relay);
    assert!(plain.relay_command.is_empty());
}

/// 2. main.rs は IPC の probe より前で分岐し(窓を開かない・本体を起こさない)、`relay_statusline` の戻りで終わる。
#[test]
fn ac94_8_main_branches_to_the_relay_before_the_ipc_probe() {
    let main = code_of("src/main.rs");
    let branch = main.find("statusline_relay").expect("main.rs handles cli.statusline_relay");
    let probe = main.find("IpcClient::probe(").expect("main.rs probes the running instance");
    assert!(branch < probe, "the relay branch comes before the IPC probe");
    let launch = main.find("launch(").expect("main.rs launches the app");
    assert!(branch < launch);
    assert!(main.contains("relay_statusline("), "main.rs calls agents::relay::relay_statusline");
    let after = &main[branch..branch + 900];
    assert!(after.contains("process::exit("), "the branch exits with the relay's code: {after}");
    let cli = code_of("src/cli.rs");
    let relay_at = cli.find("relay_command").expect("cli.rs has relay_command");
    let attr = &cli[relay_at.saturating_sub(200)..relay_at];
    assert!(attr.contains("last = true"), "relay_command takes everything after `--`: {attr}");
}

// ---------------------------------------------------------------------------
// AC-94-8 — 決まった項目だけを取り出す・Request::AgentStatus
// ---------------------------------------------------------------------------

/// 3. status line の JSON から決まった項目だけ。ほかの項目(transcript_path・cwd・workspace…)は型に無い。
#[test]
fn ac94_8_extract_status_line_takes_only_the_agreed_fields() {
    let report = report_from_fixture();
    assert_eq!(report.session_id.as_deref(), Some("6ee1d7c9-6034-4180-8db9-0701bff08131"));
    assert_eq!(report.model.as_deref(), Some("Haiku 5.5"));
    assert_eq!(report.context_used_percentage, Some(6.4));
    assert_eq!(report.cost_usd, Some(0.0421));
    assert_eq!(report.five_hour, Some(RateWindow { used_percentage: Some(37.5), resets_at: Some(1_796_335_200) }));
    assert_eq!(report.seven_day, Some(RateWindow { used_percentage: Some(12.0), resets_at: Some(1_796_800_000) }));
    let json = serde_json::to_value(&report).unwrap();
    let keys: Vec<&str> = json.as_object().unwrap().keys().map(String::as_str).collect();
    for forbidden in ["transcript_path", "cwd", "workspace", "version", "hook_event_name", "output_style"] {
        assert!(!keys.contains(&forbidden), "{forbidden} must not be relayed: {keys:?}");
    }
    assert!(!json.to_string().contains("/Users/someone"), "no path leaves the machine's status line: {json}");

    let partial = extract_status_line(r#"{"session_id": "abc", "model": {"id": "x"}, "cost": {}}"#).unwrap();
    assert_eq!(partial.session_id.as_deref(), Some("abc"));
    assert_eq!(partial.model, None);
    assert_eq!(partial.cost_usd, None);
    assert_eq!(partial.five_hour, None);
    assert_eq!(extract_status_line("{}").unwrap(), AgentStatusReport::default());
    assert!(extract_status_line("not json").is_err());
    assert!(extract_status_line("[]").is_err(), "an array is not a status line");
}

/// 4. IPC の種類 `AgentStatus`: `{"type":"AgentStatus","report":{…}}`。既存の 6 種はそのまま。
#[test]
fn ac94_8_request_agent_status_round_trips_and_the_old_requests_are_unchanged() {
    let request = Request::AgentStatus { report: report_from_fixture() };
    let json = serde_json::to_string(&request).unwrap();
    assert!(json.starts_with(r#"{"type":"AgentStatus","report":{"#), "{json}");
    assert!(!json.contains('\n'), "one JSON line");
    let parsed: Request = serde_json::from_str(&json).unwrap();
    assert_eq!(parsed, request);
    let minimal: Request = serde_json::from_str(r#"{"type":"AgentStatus","report":{}}"#).expect("all fields optional");
    assert_eq!(minimal, Request::AgentStatus { report: AgentStatusReport::default() });

    assert_eq!(serde_json::to_string(&Request::Ping).unwrap(), r#"{"type":"Ping"}"#);
    assert_eq!(serde_json::to_string(&Request::Shutdown).unwrap(), r#"{"type":"Shutdown"}"#);
    assert_eq!(serde_json::to_string(&Request::ShowMarks).unwrap(), r#"{"type":"ShowMarks"}"#);
    assert_eq!(serde_json::to_string(&Request::ShowChanged).unwrap(), r#"{"type":"ShowChanged"}"#);
    let open: Request = serde_json::from_str(r#"{"type":"OpenPath","uri":"file:///tmp/a.md","new_window":false}"#).unwrap();
    assert_eq!(open, Request::OpenPath { uri: "file:///tmp/a.md".into(), new_window: false });
    let switch: Request = serde_json::from_str(r#"{"type":"SwitchRoot","uri":"file:///tmp"}"#).unwrap();
    assert_eq!(switch, Request::SwitchRoot { uri: "file:///tmp".into() });
}

// ---------------------------------------------------------------------------
// AC-94-8 — 実際のバイナリで包む
// ---------------------------------------------------------------------------

/// 5. `cat` を包む: 標準出力は標準入力のまま・終了コード 0。偽の本体は AgentStatus の 1 行を受ける。
#[test]
fn ac94_8_wrapping_cat_passes_stdin_through_and_sends_agent_status() {
    let env = Env::new();
    let received = replying_server(&env.socket());
    let input = statusline_json();
    let run = run_relay(&env, &input, &["cat"]);
    assert!(run.status.success(), "exit {:?}", run.status);
    assert_eq!(run.stdout, input, "the wrapped command's output is passed through byte for byte");
    let line = received.recv_timeout(Duration::from_secs(5)).expect("the mock main received one line");
    let request: Request = serde_json::from_str(line.trim()).unwrap_or_else(|e| panic!("not a Request: {e}: {line}"));
    match request {
        Request::AgentStatus { report } => {
            assert_eq!(report.session_id.as_deref(), Some("6ee1d7c9-6034-4180-8db9-0701bff08131"));
            assert_eq!(report.five_hour.as_ref().and_then(|w| w.used_percentage), Some(37.5));
            assert_eq!(report.model.as_deref(), Some("Haiku 5.5"));
        }
        other => panic!("expected AgentStatus, got {other:?}"),
    }
    assert!(!line.contains("transcript_path") && !line.contains("/Users/someone"), "only the agreed fields travel: {line}");
}

/// 6. 元のコマンドの終了コードはそのまま(`sh -c 'exit 3'` → 3)。本体が答えなくても同じ。
#[test]
fn ac94_8_the_wrapped_commands_exit_code_is_returned_even_when_the_main_does_not_answer() {
    let env = Env::new();
    let _silent = silent_listener(&env.socket());
    let run = run_relay(&env, b"{\"session_id\": \"s\"}", &["sh", "-c", "exit 3"]);
    assert_eq!(run.status.code(), Some(3));
    assert!(run.elapsed < Duration::from_millis(1500), "a silent main must not hold the status line up: {:?}", run.elapsed);
}

/// 7. 標準入力が JSON でなくても元のコマンドは走る(status line を壊さない)。
#[test]
fn ac94_8_non_json_stdin_still_runs_the_command() {
    let env = Env::new();
    let _silent = silent_listener(&env.socket());
    let run = run_relay(&env, b"not json at all\n", &["cat"]);
    assert!(run.status.success());
    assert_eq!(run.stdout, b"not json at all\n");
}

/// 8. コマンド無し(`--` の後ろが空)でも 0 で終わり、何も出さない。
#[test]
fn ac94_8_without_a_command_the_relay_exits_0_and_prints_nothing() {
    let env = Env::new();
    let received = replying_server(&env.socket());
    let run = run_relay(&env, &statusline_json(), &[]);
    assert!(run.status.success());
    assert!(run.stdout.is_empty(), "nothing on stdout: {:?}", String::from_utf8_lossy(&run.stdout));
    assert!(received.recv_timeout(Duration::from_secs(5)).unwrap().contains("AgentStatus"));
}

// ---------------------------------------------------------------------------
// AC-94-8 — 100 ms の上限(関数で測る)
// ---------------------------------------------------------------------------

/// 9. Vellis が動いていない(ソケットが無い): すぐ諦める。接続はできるが答えない: 100 ms で諦める。どちらも元のコマンドは走る。
#[test]
fn ac94_8_the_send_gives_up_within_100ms() {
    assert_eq!(RELAY_SEND_TIMEOUT, Duration::from_millis(100));
    let env = Env::new();
    let missing = env.runtime_dir().join("nobody-here.sock");
    let input = statusline_json();

    let started = Instant::now();
    let code = relay_statusline(&input, &[], &missing);
    let elapsed = started.elapsed();
    assert_eq!(code, 0);
    assert!(elapsed < Duration::from_millis(100), "no socket: give up at once, took {elapsed:?}");

    let socket = env.socket();
    let _silent = silent_listener(&socket);
    let started = Instant::now();
    let code = relay_statusline(&input, &["sh".to_string(), "-c".to_string(), "exit 7".to_string()], &socket);
    let elapsed = started.elapsed();
    assert_eq!(code, 7, "the command still runs and its code is returned");
    assert!(elapsed < Duration::from_millis(350), "a silent main: 100 ms timeout plus a little, took {elapsed:?}");
}

/// 10. 始められないコマンドは 127(シェルの慣例)。
#[test]
fn ac94_8_an_unstartable_command_returns_127() {
    let env = Env::new();
    let missing = env.runtime_dir().join("nobody-here.sock");
    let code = relay_statusline(b"{}", &[env.runtime_dir().join("no-such-program").to_string_lossy().into_owned()], &missing);
    assert_eq!(code, 127);
}

// ---------------------------------------------------------------------------
// AC-94-9 — 受けた側はメモリの中だけ
// ---------------------------------------------------------------------------

/// 11. `UsageState::receive`: connected が立ち、rate_limits は来たものだけ置き換え、セッションごとの値は session_id で持つ。
#[test]
fn ac94_9_usage_state_keeps_the_latest_in_memory() {
    let mut state = UsageState::default();
    assert!(!state.connected);
    assert_eq!(state.estimated_cost_total(std::iter::empty()), None);

    state.receive(report_from_fixture(), 1_000);
    assert!(state.connected);
    assert_eq!(state.five_hour.as_ref().and_then(|w| w.used_percentage), Some(37.5));
    assert_eq!(state.seven_day.as_ref().and_then(|w| w.resets_at), Some(1_796_800_000));
    let session = state.by_session.get("6ee1d7c9-6034-4180-8db9-0701bff08131").expect("per-session usage");
    assert_eq!(session.model.as_deref(), Some("Haiku 5.5"));
    assert_eq!(session.cost_usd, Some(0.0421));
    assert_eq!(session.context_used_percentage, Some(6.4));
    assert_eq!(session.received_at_ms, 1_000);

    // A second session reports only the five-hour window: seven_day stays.
    state.receive(
        AgentStatusReport {
            session_id: Some("other".into()),
            model: Some("Opus 5.5".into()),
            context_used_percentage: Some(50.0),
            cost_usd: Some(1.0),
            five_hour: Some(RateWindow { used_percentage: Some(40.0), resets_at: None }),
            seven_day: None,
        },
        2_000,
    );
    assert_eq!(state.five_hour.as_ref().and_then(|w| w.used_percentage), Some(40.0), "replaced by the newer report");
    assert_eq!(state.seven_day.as_ref().and_then(|w| w.used_percentage), Some(12.0), "not reported this time: kept");
    assert_eq!(state.by_session.len(), 2);

    // The total counts only the sessions that are running.
    let both = state.estimated_cost_total(["6ee1d7c9-6034-4180-8db9-0701bff08131", "other"].into_iter()).unwrap();
    assert!((both - 1.0421).abs() < 1e-9, "{both}");
    let one = state.estimated_cost_total(["other"].into_iter()).unwrap();
    assert!((one - 1.0).abs() < 1e-9);
    assert_eq!(state.estimated_cost_total(["gone"].into_iter()), None, "no running session with usage: nothing to show");

    // A report without session_id updates the windows but no per-session entry.
    state.receive(
        AgentStatusReport { five_hour: Some(RateWindow { used_percentage: Some(41.0), resets_at: Some(5) }), ..Default::default() },
        3_000,
    );
    assert_eq!(state.by_session.len(), 2);
    assert_eq!(state.five_hour, Some(RateWindow { used_percentage: Some(41.0), resets_at: Some(5) }));
}

/// 12. 使用量はファイルに書かない: `UsageState` を扱うコードに書き込みが無い(agents のコードで書き込むのは window_state.rs だけ)。
#[test]
fn ac94_9_usage_is_never_written_to_disk() {
    let dir = manifest_dir().join("src/agents");
    let mut writers = Vec::new();
    for entry in std::fs::read_dir(&dir).expect("src-tauri/src/agents exists") {
        let path = entry.unwrap().path();
        if path.extension().is_some_and(|e| e == "rs") {
            let code = code_of(&format!("src/agents/{}", path.file_name().unwrap().to_string_lossy()));
            if ["fs::write(", "File::create(", "OpenOptions", "create_new("].iter().any(|n| code.contains(n)) {
                writers.push(path.file_name().unwrap().to_string_lossy().into_owned());
            }
        }
    }
    writers.sort();
    assert_eq!(writers, vec!["window_state.rs".to_string()], "only agents-window.json is written (shown / always_on_top)");
}
