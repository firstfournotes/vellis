//! 要件104 ステージ2(リモートのマシンの記録=追補a の A7・AC-104-14)の受け入れテスト — 決まった形のコマンド(14-1)・コマンドと
//! `UsageLogReader::scan` の等価(14-3)・見張り(14-4)。読み手は acceptance_req104_remote_parse.rs、合算は acceptance_req104_remote_merge.rs、
//! 環境とキャッシュは acceptance_req104_remote_read.rs、名前を使わない走査は acceptance_req104_remote_wiring.rs。
//! 正本(読むだけ): docs/requirements/req-104.md 追補a の A7・AC-104-14・(p)。周回0 の結果と決めたこと: loop-item の brief(req104s2-brief.md)。
//!
//! ## 実装が持つべき公開インターフェース(test-writer 2026-12-14。5 つのテストのファイルが使う名前の全部。implementer はこれに従う)
//!
//! ```text
//! src-tauri/src/agents/mod.rs:  pub mod usage_remote;
//! src-tauri/src/agents/usage_remote.rs(新しいファイル。`.claude/projects`・`.codex/sessions` を書いてよいのは usage_log.rs とこのファイルだけ)
//!   pub const USAGE_REMOTE_BODY: &str;                 // 周回0 の body.sh の `AWKPROGRAM` を usage.awk で置き換えたもの(Rust のリテラル)
//!   pub const REMOTE_USAGE_MARK_BEGIN: &str = "__VELLIS_USAGE_BEGIN__";
//!   pub const REMOTE_USAGE_MARK_END: &str = "__VELLIS_USAGE_END__";
//!   pub const REMOTE_USAGE_MARK_NO_TOOL: &str = "__VELLIS_USAGE_NO_TOOL__";
//!   pub const REMOTE_USAGE_MARK_TIMED_OUT: &str = "__VELLIS_USAGE_TIMED_OUT__";
//!   pub const REMOTE_USAGE_MAX_LINES: usize = 16384;   // BEGIN と END の間の行の上限(コマンドは head -n 16385)
//!   pub const REMOTE_USAGE_RUN_TIMEOUT: Duration = 90 s;   // 接続を張る時間を含む 1 回の上限
//!   pub const REMOTE_USAGE_WATCHDOG_SECS: u64 = 80;    // コマンドの中の見張り(`${VELLIS_USAGE_WATCHDOG_SECS:-80}`)
//!   pub const REMOTE_USAGE_WATCHDOG_ENV: &str = "VELLIS_USAGE_WATCHDOG_SECS";
//!   pub const REMOTE_USAGE_FRESH_SECS: u64 = 300;      // 取れた結果がこれより新しければ fetch で取り直さない
//!   pub const REMOTE_USAGE_FAILED_FRESH_SECS: u64 = 60; // 失敗はこれより新しければ fetch で取り直さない
//!   #[derive(Clone, Copy, Debug, PartialEq, Eq)]
//!   pub struct RemoteUsageSpec { pub since_ms: u64, pub bucket_ms: u64, pub count: u64, pub days: u64 }
//!   impl RemoteUsageSpec { pub fn for_period(period: UsagePeriod, now_ms: u64, utc_offset_secs: i32) -> RemoteUsageSpec }
//!     // since_ms = period_start_ms(period, now, offset)・bucket_ms = 1 時間(24h)/ 1 日・count = 24/7/30/90・days = 期間の日数(24h は 1)+ 2
//!   pub fn usage_remote_command(spec: &RemoteUsageSpec) -> String
//!     // = format!("vl_since={}; vl_bucket={}; vl_count={}; vl_days={}\n{}", …, USAGE_REMOTE_BODY)(ホストの名前・設定の値・パスを入れない)
//!   #[derive(Clone, Debug, PartialEq)]
//!   pub struct RemoteUsageRow { pub index: u64, pub provider: Provider, pub model: String, pub tokens: TokenCounts }
//!   #[derive(Clone, Debug, PartialEq)]
//!   pub struct RemoteUsage { pub spec: RemoteUsageSpec, pub rows: Vec<RemoteUsageRow>, pub sessions: Vec<(Provider, String)> }
//!     // rows・sessions は出力の順のまま(spec は読んだ時の spec)
//!   #[derive(Clone, Debug, PartialEq)]
//!   pub enum RemoteUsageFailure {
//!     Run(RemoteFailure),       // つながらない・認証・host key・1 回の上限(REMOTE_USAGE_RUN_TIMEOUT)を越えた(要件94 の見分け)
//!     NoTool(String),           // `__VELLIS_USAGE_NO_TOOL__ <名前>`
//!     TimedOut,                 // `__VELLIS_USAGE_TIMED_OUT__ <秒>`(コマンドの見張りが止めた)
//!     Unreadable(String),       // 形が違う・印が欠ける・上限を越える(理由の文に出力の中身を入れない)
//!   }
//!   pub fn parse_usage_remote_output(stdout: &str, spec: &RemoteUsageSpec) -> Result<RemoteUsage, RemoteUsageFailure>
//!     // 文法と上限は acceptance_req104_remote_parse.rs の先頭(NO_TOOL の名前は 7 つの道具のどれか・行は切り詰めない・1 MiB・16384 行)
//!   pub fn usage_remote_failure_message(host: &str, failure: &RemoteUsageFailure) -> String   // ASCII・200 字まで・`Could not read <host>: …`
//!   #[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)] #[serde(rename_all = "lowercase")]
//!   pub enum RemoteMode { #[default] Cached, Fetch, Refresh }                 // "cached" / "fetch" / "refresh"
//!   #[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)] #[serde(rename_all = "lowercase")]
//!   pub enum RemoteState { Ok, Pending, Failed, Skipped }                     // "ok" / "pending" / "failed" / "skipped"
//!   #[derive(Clone, Debug, PartialEq, Serialize)]
//!   pub struct RemoteStatus { pub host: String, pub state: RemoteState, pub message: Option<String>, pub fetched_at_ms: Option<u64> }
//!   #[derive(Clone, Debug, PartialEq)]
//!   pub struct HostUsage { pub status: RemoteStatus, pub usage: Option<RemoteUsage> }   // usage は state が ok のときだけ Some
//!   #[derive(Default)] pub struct RemoteUsageCache { … }                       // メモリだけ。キー = (host, period)
//!   pub fn read_remotes<R>(cache: &Mutex<RemoteUsageCache>, configured: &[String], environment: &EnvironmentFilter, period: UsagePeriod,
//!                          mode: RemoteMode, now_ms: u64, utc_offset_secs: i32, run: R) -> Result<Vec<HostUsage>, String>
//!     where R: Fn(&str /* host */, &str /* command */) -> Result<String /* stdout */, RemoteFailure> + Sync
//!     // 返すのは configured の順に全部のホスト。environment が local → 全部 skipped(run を呼ばない)・ssh:<host> → そのホストだけ読み、ほかは skipped・
//!     // 設定に無いホスト → Err(run を呼ばない)。cached → run を呼ばない(キャッシュが無ければ pending)・fetch → キャッシュが無いか古い(ok は
//!     // REMOTE_USAGE_FRESH_SECS・failed は REMOTE_USAGE_FAILED_FRESH_SECS)ホストだけ run・refresh → 全部 run。run はホストごとに並行・同じホストを
//!     // 重ねて run しない。run の command = usage_remote_command(&RemoteUsageSpec::for_period(period, now_ms, utc_offset_secs))。fetched_at_ms = run を
//!     // 決めた時の now_ms。configured に無いホストのキャッシュは捨てる
//! src-tauri/src/agents/usage_report.rs
//!   pub enum EnvironmentFilter { All, Local, Ssh(String) }   // serde は文字列 "all" / "local" / "ssh:<host>"(host は空でない)。Copy は外れてよい
//!   pub struct UsageReport { …今まで…, pub remotes: Vec<RemoteStatus> }   // aggregate(ステージ1)は remotes = []
//!   pub fn aggregate_with_remotes(local: &[UsageEvent], remotes: &[HostUsage], query: &UsageQuery, now_ms: u64, utc_offset_secs: i32) -> UsageReport
//!     // environment: all → この Mac + ok のホスト・local → この Mac だけ・ssh:<h> → h だけ(この Mac は入れない)。remotes の状態はそのまま report.remotes へ。
//!     // リモートの行は spec.since_ms + index × spec.bucket_ms の時刻として、今の期間の窓へ入れる(外は捨てる)。リモートのセッションは
//!     // (ホスト, provider, id) で数える(同じ id でもマシンが違えば別)。価格・Cache savings・unpriced・models・series はこの Mac と同じ計算
//! src-tauri/src/commands/usage.rs
//!   #[tauri::command] async fn usage_report(period: UsagePeriod, provider: ProviderFilter, environment: EnvironmentFilter,
//!                                           remote: Option<RemoteMode>, window: Window, …) -> Result<UsageReport, String>
//!     // read_remotes(…) を configured_hosts の一覧で・run は shared_exec_pool() の ExecPool::exec を REMOTE_USAGE_RUN_TIMEOUT で(15 秒の
//!     // run_fixed_command は今のまま)。合算は aggregate_with_remotes(…)。新しい command は足さない(generate_handler・gate の一覧は今のまま)
//! ```
//!
//! ## このファイルが見ること
//! - 14-1: コマンドは最初の 1 行の数字 4 つだけが変わり、残りは定数の本体。本体に会話・設定・資格情報・書き込みが無い。見張りと行の上限がある
//! - 14-3: 作り物の HOME(tests/fixtures/req104s2/records.txt から書き出す)で、コマンドを `/bin/sh -c`(HOME=fixture・PATH=/usr/bin:/bin)で動かし、
//!   読み手で読んだ (idx, provider, model) ごとの 5 つの数字とセッションの集合が、同じ HOME を `UsageLogReader::scan` で読んで同じ窓に入れたものと
//!   完全に一致(24h と 7d)。会話の中身・cwd・ブランチの目印が出力に出ない。HOME の中のファイルを書かない(ファイルの数・大きさ・mtime が同じ)
//! - 14-4: 遅い偽の grep を PATH の先頭に置き、`VELLIS_USAGE_WATCHDOG_SECS=1` で動かすと、数秒で TIMED_OUT の印で終わり、偽の grep とその子(sleep)が残らない
//! - 道具が足りない(pgrep が無い PATH)と `__VELLIS_USAGE_NO_TOOL__ pgrep` → NoTool
//!
//! ## 赤の源
//! `vellis_lib::agents::usage_remote` が無いので、このバイナリはコンパイルで赤(ほかの統合テストのバイナリは巻き込まない。ファイルを分けてある)。
//!
//! ## 判断の記録(test-writer 2026-12-14)
//! - 等価の比べ方: `scan(home, spec.since_ms)` の行のうち `[since, since + count × bucket)` に入るものを `(時刻 − since) / bucket` の窓に入れ、
//!   (idx, provider, model) ごとに足したものと、セッション=その行の (provider, session_id) の集合。モデルとセッションの名前は fixture では決まった文字だけ
//!   (読み手の文字の決まりで `unknown`・`-` に変わる名前は等価の外=周回0 の「既知の限り」③)
//! - fixture は時刻を「今」から決める(find の `-mtime` が今から数えるため)。日の区切りは Asia/Tokyo(+9 時間)で、24h の時の区切りは UTC と同じ
//! - 周回0 の「既知の限り」①②(1 行に詰めた JSON だけ読む・message.id の無い行に別の `"id":"` を置かない)に当たる行は fixture に入れていない
//! - 見張りの確かめは偽の grep(`$$` と子の sleep の pid をファイルに書く)で。止まったあと 3 秒の間に両方が消えることを見る
//!
//! ## /code-review の見直し(test-writer 2026-12-14)
//! - 1 progress の行: fixture に `"type":"progress"` の行(`data.message.message.usage` にだけ数字・この行だけの message.id とセッション)を足した。
//!   14-3 の等価(24h・7d)で、数えれば数字とセッションに差が出る。この Mac の読み手が数えないことも、セッションの集合に無いことで見る
//! - 2 完了の印 `z`: 本体の出力は BEGIN と END の間の最後の行が `z`(1 回だけ)。偽の awk(構文の誤りのように stderr に書いて 2 で終わる)を PATH の
//!   先頭に置くと `z` が出ず、読み手は Unreadable(0 件の成功にしない)。HOME が空・無いときは sh が `z` を出し、空の結果(Ok)
//! - 3 `find -H`: `.claude/projects`・`.codex/sessions` が別のフォルダへのシンボリックリンクでも読む(この Mac の read_dir はたどる)。
//!   リンクの先の中のファイルのリンク・フォルダのリンクはたどらない(この Mac と同じ。`-L` にすると差が出る)
//! - 4 `LC_ALL=C`: 本体は find・grep・sort・awk より前で `LC_ALL=C` にして export する(並べ方・文字の扱いをロケールに左右させない)
//!
//! ## /code-review の見直し 2(test-writer 2026-12-14)
//! - 3 progress の行の除外を広げる: fixture に、`data` の中の `message` が `"data":{` の直後でない progress の行を 2 つ足した
//!   (`"data":{"type":"agent_progress","message":{…}}`・`"data":{"agentId":…,"prompt":…,"nested":{…},"message":{…}}`)。最上位に message が
//!   無いのでこの Mac の読み手は数えない。本体は最上位の `"message":{` より前のどこかに `"data":{` があればその行を数えない(直前だけでなく)。
//!   14-3 の等価(24h・7d)で見る(この行だけの message.id とセッション `sess-progress-2`・`sess-progress-3`。数えれば数字とセッションに差が出る)

use std::collections::{BTreeMap, BTreeSet};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant, UNIX_EPOCH};

use vellis_lib::agents::usage_log::{Provider, TokenCounts, UsageLogReader};
use vellis_lib::agents::usage_remote::{
    parse_usage_remote_output, usage_remote_command, RemoteUsage, RemoteUsageFailure, RemoteUsageSpec, REMOTE_USAGE_MARK_BEGIN,
    REMOTE_USAGE_MARK_END, REMOTE_USAGE_MARK_NO_TOOL, REMOTE_USAGE_MARK_TIMED_OUT, REMOTE_USAGE_MAX_LINES, REMOTE_USAGE_RUN_TIMEOUT,
    REMOTE_USAGE_WATCHDOG_ENV, REMOTE_USAGE_WATCHDOG_SECS, USAGE_REMOTE_BODY,
};
use vellis_lib::agents::usage_report::{period_start_ms, UsagePeriod};
use vellis_lib::agents::{REMOTE_OUTPUT_MAX_BYTES, REMOTE_RUN_TIMEOUT};

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const TOKYO: i32 = 9 * 3600;
const HOUR: u64 = 3_600_000;
const DAY: u64 = 24 * HOUR;
const SECRETS: [&str; 4] = ["SECRET-CONVERSATION-TEXT", "SECRET-CWD-MARK", "SECRET-BRANCH-MARK", "秘密"];

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as u64
}

/// fixture の時刻の起点。
struct Anchors {
    now: u64,
    hour: u64,
    day: u64,
}

impl Anchors {
    fn at(now: u64) -> Self {
        let off = TOKYO as u64 * 1000;
        Anchors { now, hour: now / HOUR * HOUR, day: (now + off) / DAY * DAY - off }
    }

    /// `NOW-60s`・`H-5h+1s`・`D-2d` など。
    fn eval(&self, expr: &str) -> u64 {
        let (mut value, mut rest) = if let Some(r) = expr.strip_prefix("NOW") {
            (self.now as i64, r)
        } else if let Some(r) = expr.strip_prefix('H') {
            (self.hour as i64, r)
        } else if let Some(r) = expr.strip_prefix('D') {
            (self.day as i64, r)
        } else {
            panic!("fixture time {expr:?}");
        };
        while !rest.is_empty() {
            let sign = match rest.as_bytes()[0] {
                b'+' => 1,
                b'-' => -1,
                _ => panic!("fixture time {expr:?}"),
            };
            let digits: String = rest[1..].chars().take_while(|c| c.is_ascii_digit()).collect();
            let unit = rest[1 + digits.len()..].chars().next().unwrap_or_else(|| panic!("fixture time {expr:?}"));
            let n: i64 = digits.parse().unwrap_or_else(|_| panic!("fixture time {expr:?}"));
            let len = match unit {
                'd' => DAY,
                'h' => HOUR,
                'm' => 60_000,
                's' => 1000,
                _ => panic!("fixture time {expr:?}"),
            } as i64;
            value += sign * n * len;
            rest = &rest[2 + digits.len()..];
        }
        value as u64
    }
}

fn rfc3339(ms: u64) -> String {
    chrono::DateTime::<chrono::Utc>::from_timestamp_millis(ms as i64).unwrap().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

fn set_mtime(path: &Path, at_ms: u64) {
    let file = std::fs::File::options().write(true).open(path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    file.set_modified(UNIX_EPOCH + Duration::from_millis(at_ms)).unwrap();
}

/// tests/fixtures/req104s2/records.txt を `home` に書き出す(`claude/…` → `.claude/…`・`codex/…` → `.codex/…`)。
fn write_fixture_home(home: &Path, anchors: &Anchors) {
    let template = std::fs::read_to_string(manifest_dir().join("tests/fixtures/req104s2/records.txt")).expect("the fixture");
    let mut files: Vec<(PathBuf, u64, Vec<String>)> = Vec::new();
    for line in template.lines() {
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if let Some(rest) = line.strip_prefix("@file ") {
            let (rel, mtime) = rest.split_once(" mtime=").expect("@file <path> mtime=<time>");
            let (top, below) = rel.split_once('/').unwrap();
            files.push((home.join(format!(".{top}")).join(below), anchors.eval(mtime), Vec::new()));
            continue;
        }
        let mut out = String::new();
        let mut rest = line;
        while let Some(at) = rest.find("{{T:") {
            out.push_str(&rest[..at]);
            let end = rest[at..].find("}}").expect("{{T:…}}") + at;
            out.push_str(&rfc3339(anchors.eval(&rest[at + 4..end])));
            rest = &rest[end + 2..];
        }
        out.push_str(rest);
        files.last_mut().expect("a line before @file").2.push(out);
    }
    for (path, mtime, lines) in files {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, lines.join("\n") + "\n").unwrap();
        set_mtime(&path, mtime);
    }
}

/// HOME の中の全部(隠れたものも)の (道, 大きさ, mtime)。フォルダは大きさ・mtime なしで数える。
fn snapshot(dir: &Path) -> BTreeMap<PathBuf, Option<(u64, u128)>> {
    fn walk(dir: &Path, out: &mut BTreeMap<PathBuf, Option<(u64, u128)>>) {
        for entry in std::fs::read_dir(dir).unwrap().flatten() {
            let path = entry.path();
            let meta = std::fs::symlink_metadata(&path).unwrap();
            if meta.is_dir() {
                out.insert(path.clone(), None);
                walk(&path, out);
            } else {
                let mtime = meta.modified().unwrap().duration_since(UNIX_EPOCH).unwrap().as_nanos();
                out.insert(path, Some((meta.len(), mtime)));
            }
        }
    }
    let mut out = BTreeMap::new();
    walk(dir, &mut out);
    out
}

/// 1 回の実行の結果。`stdout` は EOF まで読めたときだけ。
struct ShRun {
    stdout: Option<String>,
    elapsed: Duration,
    finished_on_its_own: bool,
}

/// `command` を `/bin/sh -c` で動かす(環境は空にして HOME・PATH・extra だけ。cwd は HOME)。`deadline` を過ぎたら止めて帰る。
fn run_sh(command: &str, home: &Path, path: &str, extra_env: &[(&str, String)], deadline: Duration) -> ShRun {
    run_sh_in(command, home, Some(home.as_os_str()), path, extra_env, deadline)
}

/// `run_sh` の HOME を選べる形(`None` = HOME を渡さない・`Some("")` = 空の HOME)。cwd は `cwd`。
fn run_sh_in(
    command: &str,
    cwd: &Path,
    home: Option<&std::ffi::OsStr>,
    path: &str,
    extra_env: &[(&str, String)],
    deadline: Duration,
) -> ShRun {
    let mut cmd = Command::new("/bin/sh");
    cmd.arg("-c").arg(command).env_clear();
    if let Some(home) = home {
        cmd.env("HOME", home);
    }
    cmd.env("PATH", path)
        .current_dir(cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    for (key, value) in extra_env {
        cmd.env(key, value);
    }
    let started = Instant::now();
    let mut child = cmd.spawn().expect("spawn /bin/sh");
    let mut stdout = child.stdout.take().unwrap();
    let mut stderr = child.stderr.take().unwrap();
    let (tx, rx) = mpsc::channel::<String>();
    std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stdout.read_to_end(&mut buf);
        let _ = tx.send(String::from_utf8_lossy(&buf).into_owned());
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
    }
    let _ = child.wait();
    let remaining = deadline.saturating_sub(started.elapsed()).max(Duration::from_secs(3));
    let stdout = rx.recv_timeout(remaining).ok();
    ShRun { stdout, elapsed: started.elapsed(), finished_on_its_own }
}

type Rows = BTreeMap<(u64, Provider, String), TokenCounts>;
type Sessions = BTreeSet<(Provider, String)>;

/// この Mac の読み方(ステージ1 の `UsageLogReader::scan`)で読み、spec の窓に入れたもの。
fn local_rows(home: &Path, spec: &RemoteUsageSpec) -> (Rows, Sessions) {
    let end = spec.since_ms + spec.count * spec.bucket_ms;
    let mut rows = Rows::new();
    let mut sessions = Sessions::new();
    for event in UsageLogReader::default().scan(home, spec.since_ms) {
        if event.timestamp_ms < spec.since_ms || event.timestamp_ms >= end {
            continue;
        }
        let idx = (event.timestamp_ms - spec.since_ms) / spec.bucket_ms;
        *rows.entry((idx, event.provider, event.model.clone())).or_default() += event.tokens;
        sessions.insert((event.provider, event.session_id.clone()));
    }
    (rows, sessions)
}

fn remote_rows(usage: &RemoteUsage) -> (Rows, Sessions) {
    let mut rows = Rows::new();
    for row in &usage.rows {
        let before = rows.insert((row.index, row.provider, row.model.clone()), row.tokens);
        assert!(before.is_none(), "the same (idx, provider, model) twice: {row:?}");
    }
    (rows, usage.sessions.iter().cloned().collect())
}

/// BEGIN と END の間の行。
fn between_marks(stdout: &str) -> Vec<&str> {
    stdout
        .lines()
        .skip_while(|l| *l != REMOTE_USAGE_MARK_BEGIN)
        .skip(1)
        .take_while(|l| *l != REMOTE_USAGE_MARK_END)
        .collect()
}

/// 完了の印 `z` が BEGIN と END の間の最後の行に 1 回だけある(/code-review の見直し 2)。
fn assert_done_mark(stdout: &str) {
    let lines = between_marks(stdout);
    assert_eq!(lines.last(), Some(&"z"), "the body ends its lines with the done mark z\n{stdout}");
    assert_eq!(lines.iter().filter(|l| **l == "z").count(), 1, "the done mark once\n{stdout}");
}

fn tokens(input: u64, cache_write_5m: u64, cache_write_1h: u64, cache_read: u64, output: u64) -> TokenCounts {
    TokenCounts { input, cache_write_5m, cache_write_1h, cache_read, output }
}

fn spec_of(period: UsagePeriod, now: u64) -> RemoteUsageSpec {
    RemoteUsageSpec::for_period(period, now, TOKYO)
}

/// 単引用符で囲んだ部分(sh の文字列)を `''` に置き換えたもの(シェルの文法の部分だけを見るため)。
fn shell_outside_single_quotes(command: &str) -> String {
    let mut out = String::new();
    let mut inside = false;
    for c in command.chars() {
        if c == '\'' {
            inside = !inside;
            out.push('\'');
        } else if !inside {
            out.push(c);
        }
    }
    assert!(!inside, "the single quotes of the command are balanced");
    out
}

fn single_quoted_parts(command: &str) -> Vec<String> {
    command.split('\'').enumerate().filter(|(i, _)| i % 2 == 1).map(|(_, s)| s.to_string()).collect()
}

fn words(text: &str) -> Vec<&str> {
    text.split(|c: char| !(c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '.')).filter(|w| !w.is_empty()).collect()
}

// ---------------------------------------------------------------------------
// AC-104-14 の 1 — 決まった形のコマンド
// ---------------------------------------------------------------------------

/// 1. 期間ごとの spec: since = 期間の始まり・窓の長さと数・find の日数(期間の日数 + 2)。
#[test]
fn ac104_14_1_the_spec_of_each_period() {
    let now = chrono::DateTime::parse_from_rfc3339("2026-12-10T03:00:00Z").unwrap().timestamp_millis() as u64;
    for (period, bucket, count, days) in [
        (UsagePeriod::Hours24, HOUR, 24, 3),
        (UsagePeriod::Days7, DAY, 7, 9),
        (UsagePeriod::Days30, DAY, 30, 32),
        (UsagePeriod::Days90, DAY, 90, 92),
    ] {
        assert_eq!(
            spec_of(period, now),
            RemoteUsageSpec { since_ms: period_start_ms(period, now, TOKYO), bucket_ms: bucket, count, days },
            "{period:?}"
        );
    }
}

/// 2. コマンド = 最初の 1 行の数字 4 つ + 定数の本体。期間・時刻が変わっても本体は同じ(ホストの名前は引数に無い=どのホストでも同じ文字列)。
#[test]
fn ac104_14_1_the_command_is_four_numbers_and_the_fixed_body() {
    assert!(!USAGE_REMOTE_BODY.trim().is_empty());
    let mut bodies = BTreeSet::new();
    for now in [1_796_000_000_000u64, 1_800_123_456_789] {
        for period in [UsagePeriod::Hours24, UsagePeriod::Days7, UsagePeriod::Days30, UsagePeriod::Days90] {
            let spec = spec_of(period, now);
            let command = usage_remote_command(&spec);
            let (first, body) = command.split_once('\n').expect("two parts");
            assert_eq!(
                first,
                format!("vl_since={}; vl_bucket={}; vl_count={}; vl_days={}", spec.since_ms, spec.bucket_ms, spec.count, spec.days),
                "the first line holds the four numbers only"
            );
            assert_eq!(body, USAGE_REMOTE_BODY, "the rest is the fixed body");
            assert_eq!(usage_remote_command(&spec), command, "the same spec gives the same string (any host)");
            bodies.insert(body.to_string());
        }
    }
    assert_eq!(bodies.len(), 1);
    // 数字は 10 進の u64 のまま入る(大きな値でも)。
    let big = RemoteUsageSpec { since_ms: u64::MAX, bucket_ms: 1, count: 2, days: 3 };
    assert!(usage_remote_command(&big).starts_with(&format!("vl_since={}; vl_bucket=1; vl_count=2; vl_days=3\n", u64::MAX)));
}

/// 3. 本体の走査: 読むのは `$HOME/.claude/projects` と `$HOME/.codex/sessions` の `*.jsonl` だけ。設定・資格情報・履歴・`.ssh`・`$SHELL` に触れない。
///    シェルの部分のリダイレクトは `>/dev/null`・`2>/dev/null`・`2>&1`・`3>&-` だけ(ファイルに書かない)。パイプの先は決まった道具だけ。
///    awk のプログラムは外の命令を起こさず(system・getline・パイプ)、ファイルに書かない。
#[test]
fn ac104_14_1_the_body_reads_only_the_records_and_writes_nothing() {
    let body = USAGE_REMOTE_BODY;
    let lower = body.to_lowercase();
    for needle in ["settings", "credentials", ".ssh", "$shell", "history", "todos", "auth", "keychain", "/etc/", "statsig", "shell-snapshots", "config"] {
        assert!(!lower.contains(needle), "the body must not name {needle:?}");
    }
    for word in words(body) {
        assert!(
            ![
                "rm", "mv", "cp", "ln", "dd", "tee", "touch", "mkdir", "chmod", "curl", "wget", "nc", "ssh", "scp", "python", "python3", "perl",
                "jq", "eval", "sudo", "base64", "exec", "source"
            ]
            .contains(&word),
            "the body must not use {word:?}"
        );
    }
    // `.claude` / `.codex` は projects / sessions の前だけ。
    for (dot, folder) in [(".claude", ".claude/projects"), (".codex", ".codex/sessions")] {
        let count = body.matches(dot).count();
        assert!(count > 0, "the body reads {folder}");
        assert_eq!(body.matches(&format!("$vl_home/{folder}\"")).count(), count, "{dot} only as \"$vl_home/{folder}\"");
    }
    assert_eq!(body.matches("-name '*.jsonl'").count(), 2, "only *.jsonl files");
    assert!(body.contains("vl_home=\"${HOME:-}\""), "the home is the remote's own $HOME");

    let shell = shell_outside_single_quotes(body);
    let mut rest = shell.clone();
    for allowed in ["2>/dev/null", ">/dev/null", "2>&1", "3>&-"] {
        rest = rest.replace(allowed, "");
    }
    assert!(!rest.contains('>'), "the shell part redirects only to /dev/null: {shell}");
    let piped: Vec<&str> = shell
        .match_indices('|')
        .filter(|(i, _)| !shell[..*i].ends_with('|') && !shell[i + 1..].starts_with('|'))
        .map(|(i, _)| shell[i + 1..].split_whitespace().next().unwrap_or(""))
        .collect();
    assert!(!piped.is_empty());
    for target in &piped {
        assert!(["sort", "while", "awk", "head", "tr"].contains(target), "a pipe into {target:?}");
    }

    let programs: Vec<String> = single_quoted_parts(body).into_iter().filter(|p| p.contains("function ")).collect();
    assert_eq!(programs.len(), 1, "one awk program, in single quotes");
    let awk = &programs[0];
    for needle in ["system(", "getline", "close(", "fflush(", "ENVIRON", "| \"", "|\""] {
        assert!(!awk.contains(needle), "the awk program must not use {needle:?}");
    }
    for line in awk.lines().filter(|l| l.contains("print")) {
        assert!(!line.contains('>') && !line.contains('|'), "awk prints only to its standard output: {line}");
    }
}

/// 4. 見張りと上限: 本体の見張りは `${VELLIS_USAGE_WATCHDOG_SECS:-80}` で孫まで TERM・出力は `head -n 16385` で切る・道具を先に確かめる。
///    Rust の定数: 1 回の上限 90 秒(接続を含む)> 見張り 80 秒・行の上限 16384・出力の上限 1 MiB(要件94 と同じ)。Agents の窓の 15 秒は今のまま。
#[test]
fn ac104_14_1_the_watchdog_and_the_limits() {
    let body = USAGE_REMOTE_BODY;
    assert_eq!(REMOTE_USAGE_WATCHDOG_SECS, 80);
    assert_eq!(REMOTE_USAGE_WATCHDOG_ENV, "VELLIS_USAGE_WATCHDOG_SECS");
    assert!(body.contains(&format!("${{{REMOTE_USAGE_WATCHDOG_ENV}:-{REMOTE_USAGE_WATCHDOG_SECS}}}")), "the watchdog's default is written in the body");
    assert_eq!(REMOTE_USAGE_RUN_TIMEOUT, Duration::from_secs(90));
    assert!(REMOTE_USAGE_WATCHDOG_SECS < REMOTE_USAGE_RUN_TIMEOUT.as_secs(), "the watchdog ends the run before the connection is cut");
    assert_eq!(REMOTE_RUN_TIMEOUT, Duration::from_secs(15), "the Agents window's limit is unchanged");
    assert_eq!(REMOTE_USAGE_MAX_LINES, 16384);
    assert!(body.contains(&format!("head -n {}", REMOTE_USAGE_MAX_LINES + 1)), "the output is cut one line past the limit");
    assert_eq!(REMOTE_OUTPUT_MAX_BYTES, 1024 * 1024);
    for needle in ["pgrep -P", "kill -TERM", "sleep \"$vl_wd\"", "-mtime -\"$vl_days\"", "</dev/null"] {
        assert!(body.contains(needle), "the body has {needle:?}");
    }
    assert!(body.contains("for vl_tool in awk find grep sort head pgrep tr"), "the tools are checked first");
    assert_eq!(REMOTE_USAGE_MARK_BEGIN, "__VELLIS_USAGE_BEGIN__");
    assert_eq!(REMOTE_USAGE_MARK_END, "__VELLIS_USAGE_END__");
    assert_eq!(REMOTE_USAGE_MARK_NO_TOOL, "__VELLIS_USAGE_NO_TOOL__");
    assert_eq!(REMOTE_USAGE_MARK_TIMED_OUT, "__VELLIS_USAGE_TIMED_OUT__");
    for mark in [REMOTE_USAGE_MARK_BEGIN, REMOTE_USAGE_MARK_END, REMOTE_USAGE_MARK_NO_TOOL, REMOTE_USAGE_MARK_TIMED_OUT] {
        assert!(body.contains(mark), "the body writes {mark}");
    }
    for tool in ["python", "jq", "node", "perl", "ruby"] {
        assert!(!words(body).contains(&tool), "nothing is added to the remote: no {tool}");
    }
}

/// 5. 実機(sshd 無し): 道具が足りない PATH(pgrep が無い)では `__VELLIS_USAGE_NO_TOOL__ pgrep` で終わり、読み手は NoTool。
#[test]
fn ac104_14_1_a_missing_tool_is_named() {
    let home = tempfile::tempdir().unwrap();
    let bin = tempfile::tempdir().unwrap();
    for tool in ["awk", "find", "grep", "sort", "head", "tr"] {
        let real = ["/usr/bin", "/bin"].iter().map(|d| Path::new(d).join(tool)).find(|p| p.exists()).unwrap_or_else(|| panic!("{tool}"));
        std::os::unix::fs::symlink(real, bin.path().join(tool)).unwrap();
    }
    let spec = spec_of(UsagePeriod::Days7, now_ms());
    let run = run_sh(&usage_remote_command(&spec), home.path(), &bin.path().to_string_lossy(), &[], Duration::from_secs(20));
    assert!(run.finished_on_its_own, "the command ends on its own");
    let stdout = run.stdout.expect("stdout");
    assert!(stdout.contains("__VELLIS_USAGE_NO_TOOL__ pgrep"), "{stdout}");
    assert_eq!(parse_usage_remote_output(&stdout, &spec), Err(RemoteUsageFailure::NoTool("pgrep".to_string())));
}

// ---------------------------------------------------------------------------
// AC-104-14 の 3 — コマンドの結果 = この Mac の読み方の結果
// ---------------------------------------------------------------------------

fn equivalence(period: UsagePeriod) -> (Rows, Sessions) {
    let home = tempfile::tempdir().unwrap();
    let anchors = Anchors::at(now_ms());
    write_fixture_home(home.path(), &anchors);
    let spec = spec_of(period, anchors.now);
    let (local, local_sessions) = local_rows(home.path(), &spec);

    let before = snapshot(home.path());
    let run = run_sh(&usage_remote_command(&spec), home.path(), "/usr/bin:/bin", &[], Duration::from_secs(30));
    let after = snapshot(home.path());
    assert!(run.finished_on_its_own, "the command ends on its own ({:?})", run.elapsed);
    let stdout = run.stdout.expect("stdout");
    assert_eq!(before, after, "the command writes nothing in the home (files, sizes and times are the same)");
    for secret in SECRETS {
        assert!(!stdout.contains(secret), "the conversation never comes back: {secret}");
    }
    assert!(stdout.lines().any(|l| l == REMOTE_USAGE_MARK_BEGIN) && stdout.lines().any(|l| l == REMOTE_USAGE_MARK_END), "{stdout}");
    assert_done_mark(&stdout);

    let usage = parse_usage_remote_output(&stdout, &spec).unwrap_or_else(|e| panic!("{e:?}\n{stdout}"));
    assert_eq!(usage.spec, spec);
    let (remote, remote_sessions) = remote_rows(&usage);
    assert!(!local.is_empty(), "the fixture has lines in the period");
    for progress in ["sess-progress", "sess-progress-2", "sess-progress-3"] {
        assert!(
            !local_sessions.contains(&(Provider::Claude, progress.to_string())),
            "this Mac's reader does not count a progress line (no message at the top): {progress}"
        );
    }
    assert_eq!(remote, local, "every (idx, provider, model) and its five numbers are the same as UsageLogReader's\n{stdout}");
    assert_eq!(remote_sessions, local_sessions, "the same sessions");
    (local, local_sessions)
}

/// 6. 24h: 時の窓で一致。時をまたぐ組は別の窓・同じ応答は 1 回・サブエージェントの記録も入る。
#[test]
fn ac104_14_3_the_command_gives_what_this_mac_reads_24h() {
    let (rows, sessions) = equivalence(UsagePeriod::Hours24);
    let claude = |idx: u64, model: &str| rows.get(&(idx, Provider::Claude, model.to_string())).copied();
    assert_eq!(claude(17, "claude-haiku-5-5"), Some(tokens(31, 0, 0, 0, 3)), "one second before the hour");
    assert_eq!(claude(18, "claude-haiku-5-5"), Some(tokens(32, 0, 0, 0, 4)), "one second after the hour");
    assert_eq!(claude(22, "claude-opus-5-5"), Some(tokens(10, 100, 200, 5000, 120)), "one response, counted once (two lines and a copy in a subagent's file)");
    assert_eq!(claude(22, "claude-sonnet-5-5"), Some(tokens(2, 3, 0, 4, 5)), "the subagent's record");
    assert!(rows.keys().any(|(_, p, m)| *p == Provider::Codex && m == "gpt-5.5-codex"), "Codex is read too");
    assert!(sessions.contains(&(Provider::Codex, "cx-sess-1".to_string())));
    for progress in ["sess-progress", "sess-progress-2", "sess-progress-3"] {
        assert!(!sessions.contains(&(Provider::Claude, progress.to_string())), "a progress line is not counted: {progress}");
    }
}

/// 7. 7d: 日の窓で一致。日をまたぐ組・キャッシュ書き 1 時間・`[1m]`・途中でモデルが変わる Codex・2 つ目の Codex のセッション。
#[test]
fn ac104_14_3_the_command_gives_what_this_mac_reads_7d() {
    let (rows, sessions) = equivalence(UsagePeriod::Days7);
    let get = |idx: u64, provider: Provider, model: &str| rows.get(&(idx, provider, model.to_string())).copied();
    assert_eq!(get(3, Provider::Claude, "claude-haiku-5-5"), Some(tokens(21, 0, 0, 0, 1)), "one second before midnight (Asia/Tokyo)");
    assert_eq!(get(4, Provider::Claude, "claude-haiku-5-5"), Some(tokens(22, 0, 0, 0, 2)), "one second after midnight");
    assert_eq!(get(3, Provider::Claude, "claude-opus-5-5[1m]"), Some(tokens(2000, 0, 0, 40000, 800)));
    assert_eq!(get(5, Provider::Claude, "claude-opus-4-8"), Some(tokens(7, 700, 300, 0, 9)), "a breakdown short of the total: the rest is 5-minute");
    assert_eq!(get(2, Provider::Claude, "claude-fable-5-2"), Some(tokens(4000, 0, 2000, 6000, 500)), "one-hour cache writes");
    assert_eq!(get(5, Provider::Codex, "gpt-5.5"), Some(tokens(1200, 200, 0, 1100, 170)), "two Codex sessions on one day");
    assert_eq!(get(4, Provider::Codex, "gpt-5.5"), Some(tokens(0, 30, 0, 80, 10)), "cached and written above the input: no plain input");
    assert!(!rows.keys().any(|(_, _, m)| m == "<synthetic>"));
    assert_eq!(
        sessions,
        [(Provider::Claude, "sess-a"), (Provider::Claude, "sess-b"), (Provider::Codex, "cx-sess-1"), (Provider::Codex, "cx-sess-2")]
            .into_iter()
            .map(|(p, s)| (p, s.to_string()))
            .collect::<Sessions>(),
        "not the old file's session, not the history, not a .txt"
    );
}

// ---------------------------------------------------------------------------
// AC-104-14 の 4 — 見張り
// ---------------------------------------------------------------------------

fn alive(pid: i32) -> bool {
    unsafe { libc::kill(pid, 0) == 0 }
}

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

/// 8. 遅い偽の grep(PATH の先頭)と `VELLIS_USAGE_WATCHDOG_SECS=1`: 数秒で TIMED_OUT の印で終わり、読み手は TimedOut。偽の grep と子の sleep が残らない。
#[test]
fn ac104_14_4_the_watchdog_stops_a_slow_run_and_leaves_nothing() {
    let home = tempfile::tempdir().unwrap();
    write_fixture_home(home.path(), &Anchors::at(now_ms()));
    let fake = tempfile::tempdir().unwrap();
    let pids = fake.path().join("pids");
    let grep = fake.path().join("grep");
    std::fs::write(&grep, "#!/bin/sh\necho $$ >> \"$VL_TEST_PIDS\"\nsleep 30 &\necho $! >> \"$VL_TEST_PIDS\"\nwait\n").unwrap();
    std::fs::set_permissions(&grep, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();

    let spec = spec_of(UsagePeriod::Days7, now_ms());
    let path = format!("{}:/usr/bin:/bin", fake.path().display());
    let env = [(REMOTE_USAGE_WATCHDOG_ENV, "1".to_string()), ("VL_TEST_PIDS", pids.to_string_lossy().into_owned())];
    let run = run_sh(&usage_remote_command(&spec), home.path(), &path, &env, Duration::from_secs(20));

    let recorded: Vec<i32> = std::fs::read_to_string(&pids).unwrap_or_default().lines().filter_map(|l| l.trim().parse().ok()).collect();
    let leftovers: Vec<i32> = recorded.iter().copied().filter(|pid| !gone_within(*pid, Duration::from_secs(3))).collect();
    for pid in &leftovers {
        unsafe {
            libc::kill(*pid, libc::SIGKILL);
        }
    }
    assert!(recorded.len() >= 2, "the fake grep ran and started its sleep: {recorded:?}");
    assert!(run.finished_on_its_own, "the command ends on its own (not cut off by the test)");
    assert!(run.elapsed < Duration::from_secs(10), "a few seconds, not the 30 s of the fake grep: {:?}", run.elapsed);
    let stdout = run.stdout.expect("the output ends (nothing left holds it open)");
    assert!(stdout.lines().any(|l| l == "__VELLIS_USAGE_TIMED_OUT__ 1"), "{stdout}");
    assert!(stdout.lines().any(|l| l == REMOTE_USAGE_MARK_END), "{stdout}");
    assert_eq!(parse_usage_remote_output(&stdout, &spec), Err(RemoteUsageFailure::TimedOut));
    assert!(leftovers.is_empty(), "the fake grep and its sleep are gone: {leftovers:?}");
}

// ---------------------------------------------------------------------------
// /code-review の見直し 2〜4 — 完了の印・リンクのフォルダ・ロケール
// ---------------------------------------------------------------------------

/// 9. awk が失敗した(偽の awk が stderr に書いて 2 で終わる): 出力に完了の印 `z` が無く、読み手は Unreadable(記録があるのに 0 件の成功にしない)。
#[test]
fn ac104_14_2_a_failing_awk_is_not_an_empty_success() {
    let home = tempfile::tempdir().unwrap();
    write_fixture_home(home.path(), &Anchors::at(now_ms()));
    let fake = tempfile::tempdir().unwrap();
    let awk = fake.path().join("awk");
    std::fs::write(&awk, "#!/bin/sh\necho oops >&2\nexit 2\n").unwrap();
    std::fs::set_permissions(&awk, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();

    let spec = spec_of(UsagePeriod::Days7, now_ms());
    let path = format!("{}:/usr/bin:/bin", fake.path().display());
    let run = run_sh(&usage_remote_command(&spec), home.path(), &path, &[], Duration::from_secs(30));
    assert!(run.finished_on_its_own, "the command ends on its own ({:?})", run.elapsed);
    let stdout = run.stdout.expect("stdout");
    assert!(stdout.lines().any(|l| l == REMOTE_USAGE_MARK_BEGIN) && stdout.lines().any(|l| l == REMOTE_USAGE_MARK_END), "{stdout}");
    assert!(!between_marks(&stdout).contains(&"z"), "no done mark when awk failed\n{stdout}");
    match parse_usage_remote_output(&stdout, &spec) {
        Err(RemoteUsageFailure::Unreadable(reason)) => assert!(reason.is_ascii(), "{reason}"),
        other => panic!("a failed awk is not an empty success: {other:?}\n{stdout}"),
    }
}

/// 10. HOME が空・無い: 本体は awk を動かさず、sh が完了の印 `z` を出して終わる。読み手は空の結果(Ok)。
#[test]
fn ac104_14_2_an_empty_home_ends_with_the_done_mark() {
    let cwd = tempfile::tempdir().unwrap();
    let spec = spec_of(UsagePeriod::Hours24, now_ms());
    for (home, why) in [(Some(std::ffi::OsStr::new("")), "an empty HOME"), (None, "no HOME")] {
        let run = run_sh_in(&usage_remote_command(&spec), cwd.path(), home, "/usr/bin:/bin", &[], Duration::from_secs(20));
        assert!(run.finished_on_its_own, "{why}");
        let stdout = run.stdout.expect("stdout");
        assert_eq!(between_marks(&stdout), vec!["z"], "{why}: only the done mark between the marks\n{stdout}");
        assert_eq!(
            parse_usage_remote_output(&stdout, &spec),
            Ok(RemoteUsage { spec, rows: vec![], sessions: vec![] }),
            "{why}: nothing to read is an empty success"
        );
    }
}

/// 11. `.claude/projects`・`.codex/sessions` が別のフォルダへのシンボリックリンク: コマンドも読み(`find -H`)、`UsageLogReader::scan` と完全に一致。
///     リンクの先の中にあるファイルのリンク・フォルダのリンクは、この Mac と同じくたどらない。
#[test]
fn ac104_14_3_linked_record_folders_are_read() {
    let home = tempfile::tempdir().unwrap();
    let elsewhere = tempfile::tempdir().unwrap();
    let anchors = Anchors::at(now_ms());
    write_fixture_home(home.path(), &anchors);
    for (dot, folder) in [(".claude", "projects"), (".codex", "sessions")] {
        let link = home.path().join(dot).join(folder);
        let target = elsewhere.path().join(format!("{}-{folder}", &dot[1..]));
        std::fs::rename(&link, &target).unwrap();
        std::os::unix::fs::symlink(&target, &link).unwrap();
    }
    // リンクの先の中のリンク(数えない): ファイルのリンクとフォルダのリンク。
    let outside = elsewhere.path().join("outside");
    std::fs::create_dir_all(outside.join("linked-dir")).unwrap();
    let record = |id: &str, session: &str| {
        format!(
            "{{\"message\":{{\"model\":\"claude-opus-5-5\",\"id\":\"{id}\",\"type\":\"message\",\"role\":\"assistant\",\"content\":[],\"usage\":{{\"input_tokens\":61,\"cache_creation_input_tokens\":0,\"cache_read_input_tokens\":0,\"output_tokens\":6}}}},\"requestId\":\"req_{id}\",\"type\":\"assistant\",\"timestamp\":\"{}\",\"sessionId\":\"{session}\"}}\n",
            rfc3339(anchors.hour - HOUR)
        )
    };
    std::fs::write(outside.join("file.jsonl"), record("msg_linkfile", "sess-linkfile")).unwrap();
    std::fs::write(outside.join("linked-dir").join("inner.jsonl"), record("msg_linkdir", "sess-linkdir")).unwrap();
    let projects = elsewhere.path().join("claude-projects");
    std::os::unix::fs::symlink(outside.join("file.jsonl"), projects.join("-Users-u-w-proj").join("linked.jsonl")).unwrap();
    std::os::unix::fs::symlink(outside.join("linked-dir"), projects.join("linked-dir")).unwrap();

    for period in [UsagePeriod::Hours24, UsagePeriod::Days7] {
        let spec = spec_of(period, anchors.now);
        let (local, local_sessions) = local_rows(home.path(), &spec);
        assert!(!local.is_empty(), "{period:?}: this Mac reads through the linked folders");
        assert!(local_sessions.contains(&(Provider::Codex, "cx-sess-1".to_string())), "{period:?}: and the linked Codex folder");
        for session in ["sess-linkfile", "sess-linkdir"] {
            assert!(!local_sessions.contains(&(Provider::Claude, session.to_string())), "{period:?}: links inside are not followed");
        }
        let run = run_sh(&usage_remote_command(&spec), home.path(), "/usr/bin:/bin", &[], Duration::from_secs(30));
        assert!(run.finished_on_its_own, "{period:?}");
        let stdout = run.stdout.expect("stdout");
        let usage = parse_usage_remote_output(&stdout, &spec).unwrap_or_else(|e| panic!("{period:?}: {e:?}\n{stdout}"));
        let (remote, remote_sessions) = remote_rows(&usage);
        assert_eq!(remote, local, "{period:?}: the command reads the linked folders as this Mac does\n{stdout}");
        assert_eq!(remote_sessions, local_sessions, "{period:?}");
    }
}

/// 12. 本体は find・grep・sort・awk より前で `LC_ALL=C` にして export する(ASCII のまま)。
#[test]
fn ac104_14_1_the_body_sets_the_c_locale_first() {
    let body = USAGE_REMOTE_BODY;
    let set = body.find("LC_ALL=C").expect("the body sets LC_ALL=C");
    let export = body.find("export LC_ALL").expect("the body exports LC_ALL");
    for tool in ["find ", "grep ", "sort", "awk -v"] {
        let at = body.find(tool).unwrap_or_else(|| panic!("the body uses {tool:?}"));
        assert!(set < at && export < at, "LC_ALL=C is set and exported before {tool:?}");
    }
    let line = body.lines().find(|l| l.contains("LC_ALL=C")).unwrap();
    assert!(line.is_ascii(), "{line}");
}
