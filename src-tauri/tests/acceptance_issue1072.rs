//! Issue #1072(要件116 の試用)の受け入れテスト — `.app` の束の形で入った Claude Code の行の場所が、その束(`claude.app`)の名前の App にならない。
//!
//! 由谷の Mac の Claude Code の実体は `~/.local/share/claude/versions/bundles/2.1.351@f4f43b9b4fde.b636ff62/claude.app/Contents/MacOS/claude`
//! (p_comm = `claude`・argv[0] = `claude`)。`agents::process::place_of` はたどり始めの Claude Code 自身の段で、実行ファイルが `.app` の中なので
//! `Place::App { name: "claude" }` を返し、tmux のサーバーまでたどらない。そのため tmux のペインの中の Claude Code の行が tmux の行にならず、
//! 場所の欄が「claude」・Rename Session… / End Session… が灰色・Open and Detach Others が無い。
//! デスクトップの Claude アプリの Claude Code も今は束の形(`~/Library/Application Support/Claude/claude-code/<版>/<id>/claude.app/Contents/MacOS/claude`・
//! 親は `Claude.app/Contents/Helpers/disclaimer`)で、同じく App("claude") になっている(2026-12-17 にこの Mac の ps で見た形を写した)。
//!
//! ## 実装への契約(test-writer 2026-12-17。implementer はこれに従う。正本= Issue #1072 のコメントの判断の記録 1・2)
//! - `src-tauri/src/agents/process.rs` の `place_of`: 各段で、Vellis のシェル → tmux のサーバー → 常駐のホスト(Background)の判定は今のまま先に見る。
//!   そのあとの App の判定(`.app` の中の実行ファイル・`DETACHED_APP_HOSTS`)は、その段のプロセスが Claude Code 自身(`ProcessFacts::is_claude()`)の
//!   ときは行わず、親へ進む(たどり始めの段だけでなく、途中の段の Claude Code も同じ)。それ以外は今のまま
//! - 公開の形(関数の名前・引数・`Place`・`Origin`)は変えない。`remote_place_of` は `place_of` を通るので同じ直しで直る(判断 2)
//! - これで変わる場所: 束の形の Claude Code が tmux の下 → Tmux・Vellis のシェルの下 → Vellis・端末のアプリの下 → その App・
//!   どれにも当たらない → Other・Claude.app の下 → App("Claude")(`claude_app_supplements` の補いの対象にもなる)
//!
//! ## 判定するもの
//! - ① 束の形の Claude Code が tmux のサーバーの下(シェルを挟む・挟まない)→ Tmux。Vellis のシェルの下 → Vellis(シェルの表が無ければ Vellis.app の App)。
//!   iTerm(`iTermServer` の名前・`iTerm.app` の中)・Terminal.app の下 → その App。sshd の下・親が launchd・親が分からない → Other(App("claude") にならない)
//! - ② 束の形の常駐のホスト(`claude bg-pty-host` / `claude bg-spare`)とその下は今までどおり Background
//! - ③ デスクトップの Claude アプリの中で動く Claude Code(束の形・前の形)は App("Claude")。束の形のものも Claude のアプリの補い(`? Unknown`)になる
//! - ④ 束の形の Claude Code が途中の段にいる(claude の子の claude・claude の子の node)ときも、その上の場所になる
//! - ⑤ リモートの `remote_place_of`(ps の行から作る facts)で、argv[0] が束の形のパスの claude が tmux の下なら Tmux。ほかの場所も ① と同じ
//! - ⑥ Agents の行(`merge_rows` → `attach_tmux_sessions`)まで通すと、束の形の Claude Code の行の origin が tmux(session 付き)になり、
//!   JSON が `{"place": "tmux", "session": "<名前>"}`(要件116 の `agentRenameState` が押せる形)になる。表の純関数と、試験用のソケットの
//!   本物の tmux の中で束の形の偽の claude(`/bin/sleep` を `claude.app/Contents/MacOS/claude` に写して署名し直したもの)を動かす 1 本
//!
//! ## 赤の源(直す前)
//! ①③④⑤⑥ の束の形の Claude Code の場所が App("claude") になる(コンパイルは通る。アサーションで赤)。② と前の形の ③ は今も緑(壊さないことの見張り)。
//!
//! ## 判断の記録(test-writer 2026-12-17)
//! - 本物の Claude Code・由谷の tmux には触れない。本物の tmux は `tmux -L issue1072-<pid> -f /dev/null` だけで動かし、Drop で `kill-server` する
//! - 束の形の偽の claude は `/bin/sleep` を写したもの。写した /bin のプログラムはこの Mac(macOS 27)では署名し直さないと SIGKILL される
//!   (acceptance_req110a.rs の FakeAttach と同じく `codesign -f -s -`)。PATH に置いて `claude 300` と起こし、p_comm・argv[0] とも `claude`・
//!   実行ファイルは束の中(由谷の rename-test の行と同じ形)
//! - 「Claude Code 自身なら App とみなさない」の対象を束の名前や置き場所で絞るかどうかは固定しない(判断 1 は `is_claude()` で見る案。
//!   テストは実際の 2 つの置き場所〔`~/.local/share/claude/versions/bundles/`・`~/Library/Application Support/Claude/claude-code/`〕の形で見る)

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use vellis_lib::agents::claude_cli::{ClaudeSession, SessionKind, SessionStatus};
use vellis_lib::agents::process::{all_pids, facts_of, place_of, ppid_of, Place, ProcessFacts, TerminalShell};
use vellis_lib::agents::remote::{facts_from_ps, parse_ps, remote_place_of};
use vellis_lib::agents::table::{attach_tmux_sessions, merge_rows, AgentRow, MergeInput, Origin, PlaceKind};
use vellis_lib::tmux::{tmux_clean_env, TmuxClient, TMUX_FALLBACK_PATHS};

// ---------------------------------------------------------------------------
// 表(2026-12-17 にこの Mac の ps で見た形)
// ---------------------------------------------------------------------------

/// 由谷の Mac の Claude Code(ネイティブの入れ方・束の形)。
const BUNDLE: &str = "/Users/someone/.local/share/claude/versions/bundles/2.1.351@f4f43b9b4fde.b636ff62/claude.app/Contents/MacOS/claude";
/// デスクトップの Claude アプリが動かす Claude Code(束の形)。
const DESKTOP_BUNDLE: &str =
    "/Users/someone/Library/Application Support/Claude/claude-code/2.1.347/868551ef31b5/claude.app/Contents/MacOS/claude";
/// デスクトップの Claude アプリの前の形の Claude Code(束でない。acceptance_req94_status.rs の CLAUDE_APP_CLI と同じ)。
const DESKTOP_PLAIN: &str = "/Users/someone/Library/Application Support/Claude/claude-code/2.1.335/claude";
const CLAUDE_APP: &str = "/Applications/Claude.app/Contents/MacOS/Claude";
const CLAUDE_DISCLAIMER: &str = "/Applications/Claude.app/Contents/Helpers/disclaimer";
const CLAUDE_HELPER: &str = "/Applications/Claude.app/Contents/Frameworks/Claude Helper.app/Contents/MacOS/Claude Helper";
const VELLIS_APP: &str = "/Applications/Vellis.app/Contents/MacOS/vellis";
const ITERM_SERVER_DETACHED: &str = "/Users/someone/Library/Application Support/iTerm2/iTermServer-3.6.6";
const ITERM_SERVER_IN_APP: &str = "/Applications/iTerm.app/Contents/MacOS/iTermServer";
const TERMINAL_APP: &str = "/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal";

fn facts(parent: i32, name: &str, args: &[&str], exe: &str) -> ProcessFacts {
    ProcessFacts { parent, name: name.to_string(), args: args.iter().map(|s| s.to_string()).collect(), exe_path: Some(exe.to_string()) }
}

/// 束の形の Claude Code(p_comm = `claude`・argv[0] = `claude`)。
fn bundled(parent: i32, args: &[&str]) -> ProcessFacts {
    facts(parent, "claude", args, BUNDLE)
}

fn table(rows: Vec<(i32, ProcessFacts)>) -> impl Fn(i32) -> Option<ProcessFacts> {
    let map: HashMap<i32, ProcessFacts> = rows.into_iter().collect();
    move |pid| map.get(&pid).cloned()
}

/// 親の表:
/// - tmux: 6421 tmux(サーバー・親は launchd)← 80338 -zsh ← 80438 claude(束・`claude --name test-rename`)← 80439 claude(束の子の claude)
///         80438 ← 80440 node(MCP のサーバー)← 80441 sh; 80338 ← 80460 claude(束・argv[0] が束のパスそのもの); 6421 ← 81000 claude(束・ペインで exec)
/// - Vellis: 100 vellis(Vellis.app)← 1000 zsh(main のシェル)← 1500 claude(束)← 1501 claude(束)
/// - iTerm: 600 iTermServer-3.6.6(束の外・親は launchd)← 610 login ← 620 -zsh ← 630 claude(束)
///          650 iTermServer(iTerm.app の中)← 660 login ← 670 -zsh ← 680 claude(束)
/// - Terminal: 800 Terminal(Terminal.app)← 810 login ← 820 -zsh ← 830 claude(束)
/// - Other: 900 sshd ← 910 -zsh ← 920 claude(束)← 921 claude(束); 950 claude(束・`claude daemon run`・親は launchd); 960 claude(束・親が表に無い)
/// - Background: 950 ← 66144 claude(束・argv[0] "claude bg-pty-host")← 66150 claude(束・`claude -p nightly`); 77840 claude(束・argv[0] "claude bg-spare"・親が無い);
///               950 ← 66200 claude(束・argv = claude, bg-pty-host)← 66201 claude(束・argv = claude, bg-spare)
/// - Claude のアプリ: 49968 Claude(Claude.app)← 50344 disclaimer(Claude.app の中)← 50345 claude(束・デスクトップ)← 50346 claude(束の子の claude)
///                    50345 ← 50347 claude(デスクトップの束・argv[0] "claude bg-pty-host"); 49968 ← 710 Claude Helper ← 720 claude(前の形・束でない)
fn machine() -> impl Fn(i32) -> Option<ProcessFacts> {
    table(vec![
        // tmux
        (6421, facts(1, "tmux", &["tmux", "new-session", "-s", "alis"], "/opt/homebrew/bin/tmux")),
        (80338, facts(6421, "zsh", &["-zsh"], "/bin/zsh")),
        (80438, bundled(80338, &["claude", "--name", "test-rename"])),
        (80439, bundled(80438, &["claude"])),
        (80440, facts(80438, "node", &["/opt/homebrew/bin/node", "/Users/someone/.local/share/claude/mcp/server.js"], "/opt/homebrew/bin/node")),
        (80441, facts(80440, "sh", &["/bin/sh", "-c", "true"], "/bin/sh")),
        (80460, bundled(80338, &[BUNDLE, "--resume"])),
        (81000, bundled(6421, &["claude"])),
        // Vellis
        (100, facts(1, "vellis", &[VELLIS_APP], VELLIS_APP)),
        (1000, facts(100, "zsh", &["-zsh"], "/bin/zsh")),
        (1500, bundled(1000, &["claude"])),
        (1501, bundled(1500, &["claude"])),
        // iTerm (the session server copied out of iTerm.app, and one inside it)
        (600, facts(1, "iTermServer-3.6.", &[ITERM_SERVER_DETACHED], ITERM_SERVER_DETACHED)),
        (610, facts(600, "login", &["login", "-fp", "someone"], "/usr/bin/login")),
        (620, facts(610, "zsh", &["-zsh"], "/bin/zsh")),
        (630, bundled(620, &["claude"])),
        (650, facts(1, "iTermServer", &[ITERM_SERVER_IN_APP], ITERM_SERVER_IN_APP)),
        (660, facts(650, "login", &["login", "-fp", "someone"], "/usr/bin/login")),
        (670, facts(660, "zsh", &["-zsh"], "/bin/zsh")),
        (680, bundled(670, &["claude"])),
        // Terminal
        (800, facts(1, "Terminal", &[TERMINAL_APP], TERMINAL_APP)),
        (810, facts(800, "login", &["login", "-pf", "someone"], "/usr/bin/login")),
        (820, facts(810, "zsh", &["-zsh"], "/bin/zsh")),
        (830, bundled(820, &["claude"])),
        // Other
        (900, facts(1, "sshd", &["sshd: someone@ttys004"], "/usr/sbin/sshd")),
        (910, facts(900, "zsh", &["-zsh"], "/bin/zsh")),
        (920, bundled(910, &["claude"])),
        (921, bundled(920, &["claude"])),
        (950, bundled(1, &["claude", "daemon", "run", "--first-version=2.1.336"])),
        (960, bundled(5555, &["claude"])),
        // Background (the resident hosts in the bundle shape)
        (66144, bundled(950, &["claude bg-pty-host", "--bg-pty-host", "/tmp/cc-daemon-501/0d785de9/spare/7f6f6395.pty.sock", "200", "50"])),
        (66150, bundled(66144, &["claude", "-p", "nightly"])),
        (77840, bundled(77834, &["claude bg-spare", "--bg-spare", "/tmp/cc-daemon-501/0d785de9/spare/fc526998.claim.sock"])),
        (66200, bundled(950, &["claude", "bg-pty-host"])),
        (66201, bundled(66200, &["claude", "bg-spare"])),
        // The Claude app
        (49968, facts(1, "Claude", &[CLAUDE_APP], CLAUDE_APP)),
        (50344, facts(49968, "disclaimer", &[CLAUDE_DISCLAIMER, "--pgroup", "--", DESKTOP_BUNDLE, "--output-format", "stream-json"], CLAUDE_DISCLAIMER)),
        (50345, facts(50344, "claude", &[DESKTOP_BUNDLE, "--output-format", "stream-json", "--verbose"], DESKTOP_BUNDLE)),
        (50346, facts(50345, "claude", &[DESKTOP_BUNDLE], DESKTOP_BUNDLE)),
        (50347, facts(50345, "claude", &["claude bg-pty-host", "--bg-pty-host", "/tmp/x.sock"], DESKTOP_BUNDLE)),
        (710, facts(49968, "Claude Helper", &[CLAUDE_HELPER, "--type=utility"], CLAUDE_HELPER)),
        (720, facts(710, "claude", &["claude"], DESKTOP_PLAIN)),
    ])
}

fn shells() -> Vec<TerminalShell> {
    vec![TerminalShell { session_id: 1, label: "main".into(), shell_pid: 1000 }]
}

fn app(name: &str) -> Place {
    Place::App { name: name.to_string() }
}

fn claude_app_named_claude() -> Place {
    app("claude")
}

// ---------------------------------------------------------------------------
// ① 束の形の Claude Code の場所は、親で決まる
// ---------------------------------------------------------------------------

/// 1. 由谷の rename-test の形: tmux のサーバー ← シェル ← 束の形の Claude Code → Tmux。シェルを挟まない(ペインで exec)ときも Tmux。
#[test]
fn issue1072_bundled_claude_under_a_tmux_server_is_tmux() {
    let f = machine();
    assert!(f(80438).unwrap().is_claude(), "test setup: the bundled claude is Claude Code");
    assert_eq!(place_of(80438, &shells(), &f), Place::Tmux, "tmux ← -zsh ← claude.app/Contents/MacOS/claude (由谷の rename-test の行)");
    assert_ne!(place_of(80438, &shells(), &f), claude_app_named_claude());
    assert_eq!(place_of(80460, &shells(), &f), Place::Tmux, "argv[0] is the bundle's path itself");
    assert_eq!(place_of(81000, &shells(), &f), Place::Tmux, "exec'd in the pane: its parent is the tmux server");
}

/// 2. Vellis のターミナルのシェルの下 → Vellis(シェルの表が無ければ、たどった先の Vellis.app)。
#[test]
fn issue1072_bundled_claude_under_a_vellis_shell_is_vellis() {
    let f = machine();
    assert_eq!(place_of(1500, &shells(), &f), Place::Vellis { session_id: 1, label: "main".into() });
    assert_eq!(place_of(1500, &[], &f), app("Vellis"), "without the terminals' shells, the walk goes past the claude to Vellis.app");
}

/// 3. 端末のアプリの下 → その App(iTerm の束の外のセッションのサーバー・iTerm.app の中・Terminal.app)。
#[test]
fn issue1072_bundled_claude_under_a_terminal_app_is_that_app() {
    let f = machine();
    assert_eq!(place_of(630, &shells(), &f), app("iTerm"), "iTermServer-<version> outside iTerm.app (DETACHED_APP_HOSTS)");
    assert_eq!(place_of(680, &shells(), &f), app("iTerm"), "iTermServer inside iTerm.app");
    assert_eq!(place_of(830, &shells(), &f), app("Terminal"));
}

/// 4. どれにも当たらない → Other(App("claude") にならない): sshd の下・親が launchd(`claude daemon run`)・親が表に無い。
#[test]
fn issue1072_bundled_claude_with_no_place_above_it_is_other() {
    let f = machine();
    assert_eq!(place_of(920, &shells(), &f), Place::Other, "sshd → -zsh → claude.app's claude");
    assert_eq!(place_of(950, &shells(), &f), Place::Other, "`claude daemon run` whose parent is launchd");
    assert_eq!(place_of(960, &shells(), &f), Place::Other, "the parent is not known (gone)");
    for pid in [920, 950, 960] {
        assert_ne!(place_of(pid, &shells(), &f), claude_app_named_claude(), "pid {pid}: the bundle of Claude Code itself is never the place");
    }
}

// ---------------------------------------------------------------------------
// ② 常駐のホストは今までどおり Background
// ---------------------------------------------------------------------------

/// 5. 束の形の常駐のホスト(argv[0] が "claude bg-pty-host" の 1 つの文字列・argv が claude, bg-pty-host の 2 つ)とその下は Background。
#[test]
fn issue1072_bundled_resident_hosts_stay_background() {
    let f = machine();
    assert_eq!(place_of(66144, &shells(), &f), Place::Background, "the host itself (argv[0] = \"claude bg-pty-host\")");
    assert_eq!(place_of(66150, &shells(), &f), Place::Background, "a session under the host");
    assert_eq!(place_of(77840, &shells(), &f), Place::Background, "`claude bg-spare` whose parent is gone");
    assert_eq!(place_of(66200, &shells(), &f), Place::Background, "argv = claude, bg-pty-host");
    assert_eq!(place_of(66201, &shells(), &f), Place::Background, "argv = claude, bg-spare under that host");
    assert_eq!(place_of(50347, &shells(), &f), Place::Background, "the desktop app's bundled host is Background before Claude.app");
}

// ---------------------------------------------------------------------------
// ③ デスクトップの Claude アプリの中は App("Claude")
// ---------------------------------------------------------------------------

/// 6. デスクトップの Claude アプリの束の形の Claude Code(親は Claude.app の disclaimer)→ App("Claude")。前の形(束でない)も今までどおり。
#[test]
fn issue1072_claude_code_in_the_desktop_app_is_the_claude_app() {
    let f = machine();
    assert_eq!(place_of(50345, &shells(), &f), app("Claude"), "claude.app's claude → disclaimer (Claude.app) → Claude");
    assert_eq!(place_of(720, &shells(), &f), app("Claude"), "the plain (not bundled) claude under Claude Helper.app stays Claude");
}

// ---------------------------------------------------------------------------
// ④ 途中の段の束の形の Claude Code
// ---------------------------------------------------------------------------

/// 7. 束の形の Claude Code が途中の段にいる: claude の子の claude・claude の子の node(とその子)も、その上の場所になる。
#[test]
fn issue1072_a_bundled_claude_in_the_middle_of_the_walk_is_passed_through() {
    let f = machine();
    assert_eq!(place_of(80439, &shells(), &f), Place::Tmux, "claude (bundle) under claude (bundle) under tmux");
    assert_eq!(place_of(80440, &shells(), &f), Place::Tmux, "node (an MCP server) under the bundled claude under tmux");
    assert_eq!(place_of(80441, &shells(), &f), Place::Tmux, "sh under that node");
    assert_eq!(place_of(1501, &shells(), &f), Place::Vellis { session_id: 1, label: "main".into() });
    assert_eq!(place_of(921, &shells(), &f), Place::Other, "claude under claude under sshd");
    assert_eq!(place_of(50346, &shells(), &f), app("Claude"), "claude under the desktop app's bundled claude");
}

// ---------------------------------------------------------------------------
// ⑤ リモート(ps の行から作る facts)
// ---------------------------------------------------------------------------

/// `ps -A -o pid=,ppid=,comm=,args=` の形(comm は argv[0] を 16 文字で切ったもの)。
const PS_BUNDLED: &str = "\
    1     0 launchd          /sbin/launchd
 6421     1 tmux             tmux new-session -s alis
80338  6421 -zsh             -zsh
80438 80338 /Users/someone/. /Users/someone/.local/share/claude/versions/bundles/2.1.351@f4f43b9b4fde.b636ff62/claude.app/Contents/MacOS/claude --name test-rename
80439 80438 /Users/someone/. /Users/someone/.local/share/claude/versions/bundles/2.1.351@f4f43b9b4fde.b636ff62/claude.app/Contents/MacOS/claude
80500 80338 claude           claude --resume
  900     1 sshd-session     sshd-session: someone@ttys004
  910   900 -zsh             -zsh
  920   910 /Users/someone/. /Users/someone/.local/share/claude/versions/bundles/2.1.351@f4f43b9b4fde.b636ff62/claude.app/Contents/MacOS/claude
  950     1 /Users/someone/. /Users/someone/.local/share/claude/versions/bundles/2.1.351@f4f43b9b4fde.b636ff62/claude.app/Contents/MacOS/claude daemon run
66144   950 /Users/someone/. /Users/someone/.local/share/claude/versions/bundles/2.1.351@f4f43b9b4fde.b636ff62/claude.app/Contents/MacOS/claude bg-pty-host --bg-pty-host /tmp/x.sock 200 50
66150 66144 claude           claude -p nightly
49968     1 /Applications/Cl /Applications/Claude.app/Contents/MacOS/Claude
50344 49968 /Applications/Cl /Applications/Claude.app/Contents/Helpers/disclaimer --pgroup -- /Users/someone/Library/Application Support/Claude/claude-code/2.1.347/868551ef31b5/claude.app/Contents/MacOS/claude --output-format stream-json
50345 50344 /Users/someone/L /Users/someone/Library/Application Support/Claude/claude-code/2.1.347/868551ef31b5/claude.app/Contents/MacOS/claude --output-format stream-json
";

/// 8. 束の形のパスの claude が tmux の下 → Tmux。ほかの場所も手元と同じ規則(sshd の下・launchd の下 → Other・常駐のホスト → Background・Claude.app → Claude)。
#[test]
fn issue1072_remote_bundled_claude_follows_the_same_walk() {
    let ps = facts_from_ps(&parse_ps(PS_BUNDLED));
    assert_eq!(ps.len(), 15, "test setup: every ps line is read");
    assert!(
        ps[&80438].exe_path.as_deref().is_some_and(|p| p.ends_with("claude.app/Contents/MacOS/claude")),
        "test setup: the executable is the bundle's path: {:?}",
        ps[&80438]
    );
    assert!(ps[&80438].is_claude(), "test setup: argv[0]'s last element is claude");

    assert_eq!(remote_place_of(80438, &ps), Place::Tmux, "argv[0] = the bundle's path, under -zsh under the tmux server");
    assert_eq!(remote_place_of(80439, &ps), Place::Tmux, "a bundled claude under a bundled claude");
    assert_eq!(remote_place_of(80500, &ps), Place::Tmux, "argv[0] = `claude` (no path): Tmux as before");
    assert_eq!(remote_place_of(920, &ps), Place::Other, "sshd-session → -zsh → bundled claude");
    assert_eq!(remote_place_of(950, &ps), Place::Other, "`claude daemon run` under launchd");
    assert_eq!(remote_place_of(66144, &ps), Place::Background, "the bundled host");
    assert_eq!(remote_place_of(66150, &ps), Place::Background);
    assert_eq!(remote_place_of(50345, &ps), app("Claude"), "the desktop app's claude (its path has a space) under the disclaimer in Claude.app");
}

// ---------------------------------------------------------------------------
// ⑥ Agents の行まで
// ---------------------------------------------------------------------------

fn session(pid: i32, name: &str) -> ClaudeSession {
    ClaudeSession {
        id: Some(format!("id-{name}")),
        session_id: Some(format!("sid-{name}")),
        pid: Some(pid),
        cwd: Some(format!("/Users/someone/work/{name}")),
        kind: Some(SessionKind::Interactive),
        name: Some(name.to_string()),
        started_at_ms: Some(1_796_328_000_000),
        status: Some(SessionStatus::Idle),
        waiting_for: None,
        state: None,
    }
}

fn no_tty(_: i32) -> Option<String> {
    None
}
fn no_cwd(_: i32) -> Option<String> {
    None
}
fn all_alive(_: i32) -> bool {
    true
}
fn never_completed(_: &ClaudeSession) -> bool {
    false
}

fn row_of(rows: &[AgentRow], pid: i32) -> &AgentRow {
    rows.iter()
        .find(|r| r.pid == Some(pid))
        .unwrap_or_else(|| panic!("no row for pid {pid}: {:?}", rows.iter().map(|r| (&r.key, &r.origin)).collect::<Vec<_>>()))
}

/// 要件116 の `agentRowTmuxSession` / `agentRenameState` が読む形: `place` が "tmux" で `session` が空でない文字列。
fn assert_renamable_tmux_row(row: &AgentRow, session_name: &str) {
    assert_eq!(row.origin.place_kind(), PlaceKind::Tmux, "the row is in the tmux group: {:?}", row.origin);
    let json = serde_json::to_value(&row.origin).expect("origin as JSON");
    assert_eq!(json["place"], "tmux", "origin JSON: {json}");
    assert_eq!(json["session"], session_name, "origin JSON: {json}");
}

/// 9. 表の純関数で: 束の形の Claude Code の行は tmux の行になり、ペインのセッションの名前が付く。Vellis のシェルの下なら Vellis の行(terminal の key)。
///    デスクトップの束の形の Claude Code は App("Claude") の行で、一覧に無いものは Claude のアプリの補い(`? Unknown`・名前 claude)になる。
#[test]
fn issue1072_rows_of_bundled_claude_have_their_real_origin() {
    let f = machine();
    let shells = shells();
    let sessions = vec![session(80438, "test-rename"), session(1500, "in-vellis"), session(630, "in-iterm"), session(920, "over-ssh")];
    let mut rows = merge_rows(&MergeInput {
        sessions: &sessions,
        terminals: &[],
        shells: &shells,
        completed_unread: &never_completed,
        facts_of: &f,
        alive: &all_alive,
        tty_of: &no_tty,
        cwd_of: &no_cwd,
        pids: &[80438, 80439, 1500, 630, 920, 50345, 50346, 720],
        home: "/Users/someone",
        now_ms: 1_796_328_999_000,
    });
    let parent_of = |pid: i32| f(pid).map(|facts| facts.parent);
    let panes: HashMap<i32, String> = [(80338, "rename-test".to_string())].into_iter().collect();
    attach_tmux_sessions(&mut rows, &parent_of, &panes);

    let tmux_row = row_of(&rows, 80438);
    assert_eq!(tmux_row.origin, Origin::Tmux { tty: None, session: Some("rename-test".into()) });
    assert_renamable_tmux_row(tmux_row, "rename-test");

    let vellis_row = row_of(&rows, 1500);
    assert_eq!(vellis_row.key, "terminal:1", "the Vellis row is keyed by its terminal");
    assert!(matches!(&vellis_row.origin, Origin::Vellis { session_id: 1, .. }), "{:?}", vellis_row.origin);
    assert_eq!(row_of(&rows, 630).origin, Origin::App { name: "iTerm".into(), tty: None });
    assert_eq!(row_of(&rows, 920).origin, Origin::Other { tty: None });

    // The Claude app supplement: the desktop app's bundled claude (not in the list, its parent is not a claude) is a row;
    // its child claude and the bundled claudes elsewhere are not.
    let desktop = row_of(&rows, 50345);
    assert_eq!(desktop.origin, Origin::App { name: "Claude".into(), tty: None });
    assert_eq!(desktop.name, "claude");
    assert!(rows.iter().all(|r| r.pid != Some(50346)), "a claude under a claude is not a session");
    assert!(rows.iter().all(|r| r.pid != Some(80439)), "a bundled claude under tmux is not supplemented");
    assert_eq!(row_of(&rows, 720).origin, Origin::App { name: "Claude".into(), tty: None }, "the plain desktop claude is supplemented as before");
    assert!(
        rows.iter().all(|r| r.origin.place_kind() != PlaceKind::App { name: "claude".into() }),
        "no row is in a place named after Claude Code's own bundle: {:?}",
        rows.iter().map(|r| (&r.key, &r.origin)).collect::<Vec<_>>()
    );
}

// --- 本物のプロセス・本物の tmux(試験用のソケット)で 1 本 ---

const WAIT: Duration = Duration::from_secs(10);

fn wait_until(timeout: Duration, mut cond: impl FnMut() -> bool) -> bool {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if cond() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    cond()
}

fn sh_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}

fn tmux_path() -> PathBuf {
    TMUX_FALLBACK_PATHS
        .iter()
        .map(PathBuf::from)
        .find(|p| p.is_file())
        .expect("tmux is installed at /opt/homebrew/bin/tmux or /usr/local/bin/tmux on this Mac and the CI runner")
}

/// 束の形の偽の Claude Code(`<tmp>/bundles/2.1.351@test/claude.app/Contents/MacOS/claude` = 署名し直した /bin/sleep)と、
/// それを動かす試験用のソケットの tmux。由谷の tmux・本物の Claude Code には触れない。
struct BundledClaudeInTmux {
    dir: tempfile::TempDir,
    socket: String,
    client: TmuxClient,
}

impl BundledClaudeInTmux {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let socket = format!("issue1072-{}", std::process::id());
        let client = TmuxClient::new(tmux_path(), Some(socket.clone()));
        let me = Self { dir, socket, client };
        let macos = me.macos_dir();
        std::fs::create_dir_all(&macos).unwrap();
        let claude = macos.join("claude");
        std::fs::copy("/bin/sleep", &claude).expect("copy /bin/sleep as the bundled claude");
        let signed = Command::new("/usr/bin/codesign").args(["-f", "-s", "-"]).arg(&claude).output().expect("run /usr/bin/codesign");
        assert!(signed.status.success(), "re-signing the copied /bin/sleep ad hoc failed: {}", String::from_utf8_lossy(&signed.stderr));
        me
    }

    fn macos_dir(&self) -> PathBuf {
        self.dir.path().canonicalize().unwrap().join("bundles/2.1.351@test/claude.app/Contents/MacOS")
    }

    fn exe(&self) -> String {
        self.macos_dir().join("claude").to_string_lossy().into_owned()
    }

    fn raw(&self, args: &[&str]) -> String {
        let out = Command::new(tmux_path())
            .arg("-u")
            .args(["-L", self.socket.as_str(), "-f", "/dev/null"])
            .args(args)
            .env_clear()
            .envs(tmux_clean_env())
            .stdin(Stdio::null())
            .output()
            .expect("run tmux");
        assert!(out.status.success(), "tmux {args:?}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    /// セッション `name` のペインのシェルで `claude 300`(PATH の上の束の claude)を子として動かし、(ペインの pid, claude の pid)を返す。
    fn start(&self, name: &str) -> (i32, i32) {
        let line = format!("PATH={}:/usr/bin:/bin; export PATH; claude 300; :", sh_quote(&self.macos_dir().to_string_lossy()));
        let pane_pid: i32 = self
            .raw(&["new-session", "-d", "-s", name, "-P", "-F", "#{pane_pid}", "/bin/sh", "-c", &line])
            .parse()
            .expect("a pane pid");
        let exe = self.exe();
        let mut found = None;
        assert!(
            wait_until(WAIT, || {
                found = all_pids().into_iter().find(|&pid| {
                    facts_of(pid).is_some_and(|f| f.exe_path.as_deref() == Some(exe.as_str()) && f.parent == pane_pid)
                });
                found.is_some()
            }),
            "test setup: the bundled claude started under the pane's shell {pane_pid}"
        );
        (pane_pid, found.unwrap())
    }
}

impl Drop for BundledClaudeInTmux {
    fn drop(&mut self) {
        let _ = self.client.kill_server();
        assert!(self.socket.starts_with("issue1072-") && self.socket != "default");
        let uid = unsafe { libc::getuid() };
        let base = std::env::var_os("TMUX_TMPDIR").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/tmp"));
        let _ = std::fs::remove_file(base.join(format!("tmux-{uid}")).join(&self.socket));
        if let Ok(private) = Path::new("/private/tmp").join(format!("tmux-{uid}")).join(&self.socket).canonicalize() {
            let _ = std::fs::remove_file(private);
        }
    }
}

/// 10. 本物で 1 本: 試験用のソケットの tmux のペインのシェルの中で、束の形の claude(p_comm・argv[0] とも `claude`・実行ファイルは
///     `claude.app/Contents/MacOS/claude`)を動かす。libc で引いた facts で `place_of` が Tmux になり、`merge_rows` →
///     `attach_tmux_sessions`(そのソケットの `list_pane_sessions`・親は `ppid_of`)で行の origin が tmux・session 付きになる。
#[test]
fn issue1072_real_bundled_claude_in_a_tmux_pane_is_a_renamable_tmux_row() {
    let fake = BundledClaudeInTmux::new();
    let (pane_pid, claude_pid) = fake.start("rename-test");

    let facts = facts_of(claude_pid).expect("facts of the bundled claude");
    assert!(facts.is_claude(), "test setup: p_comm / argv[0] is claude: {facts:?}");
    assert!(
        facts.exe_path.as_deref().is_some_and(|p| p.ends_with("claude.app/Contents/MacOS/claude")),
        "test setup: the executable is inside claude.app: {facts:?}"
    );
    assert_eq!(facts.parent, pane_pid, "test setup: the pane's shell is the parent");

    assert_eq!(place_of(claude_pid, &[], &facts_of), Place::Tmux, "the bundled claude under the pane's shell under the tmux server");

    let sessions = vec![session(claude_pid, "rename-test")];
    let mut rows = merge_rows(&MergeInput {
        sessions: &sessions,
        terminals: &[],
        shells: &[],
        completed_unread: &never_completed,
        facts_of: &facts_of,
        alive: &all_alive,
        tty_of: &no_tty,
        cwd_of: &no_cwd,
        pids: &[],
        home: "/Users/someone",
        now_ms: 1_796_328_999_000,
    });
    let panes = fake.client.list_pane_sessions().expect("list the panes of the test server");
    assert_eq!(panes.get(&pane_pid).map(String::as_str), Some("rename-test"), "test setup: {panes:?}");
    attach_tmux_sessions(&mut rows, &ppid_of, &panes);

    let row = row_of(&rows, claude_pid);
    assert_eq!(row.origin, Origin::Tmux { tty: None, session: Some("rename-test".into()) });
    assert_renamable_tmux_row(row, "rename-test");
}
