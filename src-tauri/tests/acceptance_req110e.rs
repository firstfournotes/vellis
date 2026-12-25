//! 要件110 ステージ2(リモートの行の End Session…)の受け入れテスト — Rust の側
//! (docs/requirements/req-110.md 契約9・AC-110-7。AC-110-2〜6 をリモートの行に当てたもの。ステージ1 の手元の側=
//! acceptance_req110a〜d.rs。画面の側= src/lib/agents/agent-end.req110s2.acceptance.test.ts と部品の req110 の wiring テスト)。
//!
//! 本物の ssh・sshd・claude は動かさない。リモートの出力は手で書いた `REMOTE_COMMAND` の出力(ps・`claude agents --json`・tmux の節)。
//! リモートで動かす決まった形のコマンドは `/bin/sh -c` で、一時の HOME に置いた偽の tmux・偽の claude に当てる
//! (acceptance_req109b.rs・acceptance_req108b.rs と同じ作り)。tmux のペインの閉じ方だけは、試験用の一時のサーバー
//! (TMUX_TMPDIR=一時の HOME。利用者の既定のサーバーとは別)で本物の tmux に当てる。
//!
//! ## 実装への契約(test-writer 2026-12-19。implementer はこれに従う)
//!
//! ### 1. 決まった形のコマンド(`src-tauri/src/agent_panel/remote.rs`。要件108 の tmux の End Session… と同じ入れ物)
//! ```ignore
//! /// 契約9・AC-110-3 のリモート: リモートの tmux で、ペインの pid が `pane_pid` のペインを閉じる決まった形のコマンド。
//! /// Rust が入れるのは数だけ(`pane_pid` ≤ 1 → Err)で、一重引用で包む(`shell_quote`)。本体は要件108 の
//! /// `remote_kill_session_command`・`remote_select_pane_command` と同じ入れ物: `login_path_prelude!`・`find_remote_tmux!`・
//! /// `__VELLIS_TMUX_PATH__ <tmux>` の印・見張り(`tmux_watchdog!`)の下の `list-panes -a -F …`(`#{pane_pid}`・`#{pane_id}`)で
//! /// pid がちょうど同じペインの id を引き、`%` と数字だけの形を確かめてから、見張りの下で `kill-pane -t "<その id>"`
//! /// (`tmux_watchdog!("…", "kill-pane -t \"$vl_pane\"")` の形= `"$vl_tmux" -u kill-pane -t …`)。どれかが見張りに切られたら
//! /// `__VELLIS_TMUX_TIMED_OUT__`。最後に `__VELLIS_TMUX_DONE__`。閉じたペイン(か無い)を印で返す
//! /// (`remote_select_pane_command` と同じ `__VELLIS_TMUX_PANE__ <%N|空>` の形を勧める。読み方は実装に任せる)。
//! /// kill-session・kill-server・select-*・send-keys・new-session は書かない。
//! pub fn remote_kill_pane_command(pane_pid: i32) -> Result<String, String>;
//! /// 契約9・AC-110-4 のリモート: `claude rm '<id>'` だけを動かす決まった形のコマンド。id が `is_claude_attach_id` を通らない → Err
//! /// (何も作らない)。id は一重引用で包む。本体は `login_path_prelude!` のあと、`REMOTE_COMMAND` と同じ探し方で `vl_path` の
//! /// claude を見つけ、ログインシェルの PATH を付けて(`PATH="$vl_path" "$vl_claude" rm "$vl_id"` の形。npm の claude は node を
//! /// PATH で探す)、stdin を閉じて動かす。見つからない・終了コード・stderr と stdout の最初の空でない行を印で返す(印の形は実装に任せる。
//! /// `.claude` の文字列を書かない= acceptance_req94_safety.rs)。`--discard-unpushed`・`--force-remove-worktree`・ほかの `--force` は
//! /// 決して書かない。
//! pub fn remote_claude_rm_command(id: &str) -> Result<String, String>;
//! ```
//!
//! ### 2. 何を終わらせるかの計画と、動かし方(`src-tauri/src/agent_panel/end.rs`。ステージ1 の `EndPlan` の横に)
//! ```ignore
//! #[derive(Clone, Debug, PartialEq, Eq)]
//! pub enum RemoteEndPlan {
//!     ClosePane { pid: i32, pane_pid: i32 },                       // tmux の行(agent view の行も): 行の pid と、そのペインの pid
//!     RemoveBackground { id: String },                             // Background の行・`claude agents` のペインで結ばれた行(AgentView)
//!     RemoveBackgroundThenClosePane { id: String, pane_pid: i32 }, // `claude attach` のペインで結ばれた tmux · Background の行
//!     Refuse { text: String },                                     // 終わらせない(契約6)
//! }
//! /// 契約3〜6 のリモート: `row` は画面が見せている行(ssh の root の窓のパネル=パネルの読みの行・Agents の窓=Agents の窓の一覧の行)。
//! /// `read` はそのマシンを押したときに読んだもの(id・親・ペインはここから)。
//! /// - `Origin::Tmux` → 行の pid から `read.parents` をたどって `read.tmux_panes` のペイン(`remote_agent_pane_pid`)→
//! ///   `ClosePane { pid, pane_pid }`。pid が無い・ペインに着かない → `Refuse { AGENT_PANE_NOT_FOUND_MESSAGE }`
//! /// - `Origin::TmuxBackground { client: Attach }` → `claude_attach_check(background_id, Some(&read.sessions))` を通れば
//! ///   `RemoveBackgroundThenClosePane { id, pane_pid }`(origin の pane_pid)。`client: AgentView` → `RemoveBackground { id }`。通らなければ None
//! /// - `Origin::Background`・`Origin::BackgroundOutsideTmux` → `background_session_of(row, &read.sessions)` の id が
//! ///   `is_claude_attach_id` を通れば `RemoveBackground { id }`。当たらない・形が悪い → None(何も起動しない)。
//! ///   (Agents の窓の行は結ばれていない Background のまま= ステージ2 の判断 1。パネルの読みで結ばれていても、画面の行が
//! ///   Background なら `claude rm` だけ。ペインは閉じない)
//! /// - `Origin::Other` → `Refuse { CANNOT_END_OTHER_MESSAGE }`。`Origin::App`・`Origin::Vellis` → `Refuse { cannot_end_message(<場所の見出し>) }`
//! pub fn remote_end_plan(row: &AgentRow, read: &RemotePanelRead) -> Option<RemoteEndPlan>;
//! /// 契約9「ホストは Rust が行のマシンから決める」(Agents の窓): `snapshot` のリモートのマシン(`remote.is_some()`)のうち、
//! /// 行の key が `key` の行を持つマシンの名前(=ホスト)。This Mac の行・どのマシンにも無い key → None。key の文字からホストを読まない。
//! pub fn remote_row_host(snapshot: &AgentsSnapshot, key: &str) -> Option<String>;
//! /// 二重の終わらせ方の的(ステージ1 の `end_target` のリモート版)。ホストを含む: `claude rm` のある計画=ホストと id、
//! /// `ClosePane` =ホストとペインの pid(行の pid は的に入れない)。Refuse → None。手元の `end_target` と重ならない文字にする。
//! pub fn remote_end_target(host: &str, plan: &RemoteEndPlan) -> Option<String>;
//! /// 契約3〜7 のリモート: 的を `targets` に入れて(入れられない → マシンに何もせず `Notice { END_SESSION_IN_PROGRESS }`)計画を動かし、
//! /// 終わったら外す。`machine` は要件109 ステージ2 の `RemoteMachine`(読み= `REMOTE_COMMAND`・コマンド= 決まった形のコマンド)。
//! /// - Refuse → 何もせず `Notice { text }`
//! /// - id の形が悪い RemoveBackground・RemoveBackgroundThenClosePane → 何もせず `Nothing`
//! /// - RemoveBackground → `remote_claude_rm_command(id)` を 1 回だけ。消せた → `Ended`。断られた・失敗 → `Notice { 1 行 }`
//! ///   (stderr の最初の空でない行、無ければ stdout の、どちらも無ければ終了コードを書いた 1 行。claude が無い → "Claude Code was not
//! ///   found" を含む 1 行。つながらない → 1 行)。読みは要らない
//! /// - ClosePane → 先に `machine.read()`(閉じる直前の確かめ= ステージ1 の判断 12・仕上げの指摘4 のリモート版): 読めない → `Notice { 1 行 }`・
//! ///   tmux が無い(`RemoteTmuxFacts::tmux_missing`)→ `Notice { REMOTE_TMUX_NOT_INSTALLED_MESSAGE }`・行の pid がもうそのペインの下に
//! ///   無い → `Notice { AGENT_PANE_NOT_FOUND_MESSAGE }`(どれもコマンドを動かさない)。あれば `remote_kill_pane_command(pane_pid)` を 1 回:
//! ///   閉じた → `Ended`・そのペインが無い → `Notice { AGENT_PANE_NOT_FOUND_MESSAGE }`・tmux が無い → `REMOTE_TMUX_NOT_INSTALLED_MESSAGE`・
//! ///   ほか → `Notice { 1 行 }`
//! /// - RemoveBackgroundThenClosePane → 先に `machine.read()`: 読めない → 1 行・tmux が無い → `REMOTE_TMUX_NOT_INSTALLED_MESSAGE`・
//! ///   そのペイン(`pane_pid`)からその id の `claude attach` がもう結ばれていない(読みの行に `TmuxBackground { background_id: id,
//! ///   pane_pid, client: Attach }` が無い)→ `AGENT_PANE_NOT_FOUND_MESSAGE`(どれも何も消さない)。結ばれていれば `claude rm` → 消せたときだけ
//! ///   `remote_kill_pane_command(pane_pid)`(閉じた・もう無い → `Ended`)。断られたら `Notice { 1 行 }` でペインは閉じない
//! /// - 答えの 1 行は改行・制御文字を含まない(リモートの出力は信じない)
//! pub async fn run_remote_end_plan_once(
//!     machine: &impl RemoteMachine, host: &str, plan: &RemoteEndPlan, targets: &EndingTargets,
//! ) -> AgentEndAnswer;
//! ```
//!
//! ### 3. command(`src-tauri/src/commands/agent_end.rs` の `agents_end_session { key }`。引数は今のまま key だけ)
//! - 文書の窓で `window_root(` が `Root::Remote(root_uri)`(ssh の root の窓)→ ホストとパスは `ssh_root_target(root_uri)`(窓の状態)。
//!   行はパネルの範囲の読み(要件108 の `remote_row_of` と同じ引き方。`commands/agent_panel.rs` の関数を `pub(super)` にして使ってよい)で
//!   key を引き直す。無い → `Nothing`。`remote_end_plan(&row, &read)`(None → `Nothing`)→ `run_remote_end_plan_once(` を
//!   要件109 ステージ2 の `SshRootMachine`(読み= パネルの読み・コマンド= `run_remote(`)で
//! - Agents の窓で key が This Mac の行に無い → `remote_row_host(&snapshot, &key)` でホストを決め(None → `Nothing`)、そのマシンを読んで
//!   (`REMOTE_COMMAND`。パネルの読みと同じ `read_ssh_root(` でよい)、`remote_end_plan(<Agents の窓の一覧の行>, &read)` →
//!   `run_remote_end_plan_once(`
//! - 動かしたあと(答えが何でも)`.wake(`・`publish(` に加え `wake_remote_pollers(`(Agents の窓のリモートの一覧をすぐ読み直す)
//! - ホストもペインもページから受けない。key の文字からホストを読まない(`strip_prefix("remote:` や `split(':'` を書かない)
//! - リモートの道は別の関数に分けてよい(勧め)。そのとき `agents_end_session` の本体の手元の道(`end_plan_for_key(` →
//!   `EndPlan::Refuse` → `blocking(` の中の `run_end_plan_once(`)の順を崩さない(acceptance_req110c.rs が本体の文字の順を見る)。
//!   リモートの計画の Refuse は `run_remote_end_plan_once` の中で答える(本体に `RemoteEndPlan::Refuse` を書かない)
//! - lib.rs・gate・command の数は変えない
//!
//! ## 赤の源(実装の前)
//! `RemoteEndPlan`・`remote_end_plan`・`remote_row_host`・`remote_end_target`・`run_remote_end_plan_once`・`remote_kill_pane_command`・
//! `remote_claude_rm_command` が無いので、このファイルはコンパイルで赤(未実装)。
//!
//! ## 判断の記録(test-writer 2026-12-19。推奨の案で書いた。オーケストレーターが req-110.md のステージ2 の判断の記録に書く)
//! 1. **Agents の窓のリモートの行は、画面に見えている行の種類で終わらせる**: Agents の窓の一覧は Background を結ばない(要件109 の
//!    判断 A)。押したときに読んだパネルの読みでは同じ key の行が tmux · Background に結ばれていることがあるが、画面とシートは
//!    「Background を消す」なので、`claude rm` だけにしてペインは閉じない(画面で見せていないペインを閉じない)。id・ペインは押したときの
//!    読みから取る(Agents の窓はリモートの一覧の id・親・ペインを持たない)
//! 2. **ペインは pid で指す**: リモートの読みにペインの id(`%N`)は無い(`REMOTE_PANES_FORMAT` は pid・session・path・title で、
//!    要件109 ステージ2 のテストが固定している)。要件108 契約12 の `remote_select_pane_command` と同じく、Rust はペインの pid を
//!    確かめて一重引用で包み、マシンの上で pid がちょうど同じペインの `%N` を引いて形を確かめてから `kill-pane -t` する
//! 3. **閉じる前に読み直す**: ステージ1 の判断 12(`claude attach` がまだそのペインにいるか)と仕上げの指摘4(行の pid がまだそのペインに
//!    いるか)のリモート版。ペインを閉じる計画だけ、動かす直前に `machine.read()` で確かめる。`claude rm` だけの計画は読み直さない
//! 4. **二重の終わらせ方の的にホストを入れる**: 同じ id でも別のマシンなら別の的。手元の的とも重ならない
//! 5. **e2e の sshd の実機のゲートの spec はここで作らない**: GUI のセッションが無い今、決まった形のコマンドの中身(偽の tmux・偽の
//!    claude・本物の tmux の一時のサーバー)はこのファイルが `/bin/sh` で確かめ、ssh の接続の入れ物は要件108・109 と同じ
//!    `run_remote(`(`SshRootMachine`)を通ることを走査で見る。sshd を通した実機の確かめ(req-110.md「実機」のリモートの分)は、
//!    実機のゲートで `scripts/e2e-sshd.sh` と `scripts/gate-device/req108s2-fixtures.sh`(偽の claude に `rm <id>` を足して使う)で行う

use std::future::Future;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

use vellis_lib::agent_panel::end::{
    cannot_end_message, end_target, remote_end_plan, remote_end_target, remote_row_host, run_remote_end_plan_once, AgentEndAnswer, EndPlan,
    EndingTargets, RemoteEndPlan, CANNOT_END_OTHER_MESSAGE, END_SESSION_IN_PROGRESS,
};
use vellis_lib::agent_panel::remote::{
    remote_claude_rm_command, remote_kill_pane_command, remote_panel_read_with_panes, RemoteMachine, RemotePanelRead, RemoteTmuxFacts,
};
use vellis_lib::agent_panel::AGENT_PANE_NOT_FOUND_MESSAGE;
use vellis_lib::agents::remote::RemoteFailure;
use vellis_lib::agents::table::{
    all_machines_of, display, AgentRow, AgentsSnapshot, Origin, PaneClient, RemoteMachine as RemoteMachineRows, RowStatus,
};
use vellis_lib::agents::usage::UsageState;
use vellis_lib::terminal::shell_quote;
use vellis_lib::tmux::remote::REMOTE_TMUX_NOT_INSTALLED_MESSAGE;
use vellis_lib::tmux::TMUX_FALLBACK_PATHS;

const HOST: &str = "mini";
const OTHER_HOST: &str = "mac-mini";
const ROOT: &str = "/home/someone/w/proj";
const DOCS: &str = "/home/someone/w/proj/docs";
const NOW: u64 = 1_797_100_000_000;

/// `claude attach` のペイン(vellis-1)から結ばれている Background。
const NIGHTLY_ID: &str = "029608b3";
/// `claude agents` のペイン(notes。題名 `✳ weekly digest`)から結ばれている Background。
const WEEKLY_ID: &str = "5f1c2d3e";
/// どのペインからも結ばれていない Background。
const MONTHLY_ID: &str = "7a7b7c7d";

/// tmux のサーバーと 4 つのペインのシェル。
const TMUX_SERVER: i32 = 2340;
const PANE_VELLIS: i32 = 2360; // vellis-1(ROOT): `claude attach 029608b3`(2370)
const PANE_NOTES: i32 = 2361; // notes(DOCS): `claude agents`(2385)。題名で WEEKLY に結ぶ
const PANE_DEV: i32 = 2362; // dev(ROOT): tmux の中で直接動く Claude Code(2380)
const PANE_SPARE: i32 = 2363; // spare(ROOT): `claude agents`(2386)。題名で結ばない= agent view の行
const ATTACH_CLIENT: i32 = 2370;
const DIRECT_CLAUDE: i32 = 2380;
const WEEKLY_VIEW_CLIENT: i32 = 2385;
const AGENT_VIEW_CLIENT: i32 = 2386;
const OUTSIDE_CLAUDE: i32 = 2390; // 親は launchd(tmux の外)

/// リモートの tmux のペインの id(偽の tmux の list-panes が答える)。
const PANE_IDS: [(i32, &str); 4] = [(PANE_VELLIS, "%3"), (PANE_NOTES, "%4"), (PANE_DEV, "%5"), (PANE_SPARE, "%6")];

// ===========================================================================
// helpers: 手で書いた REMOTE_COMMAND の出力(acceptance_req109b.rs と同じ形)
// ===========================================================================

fn json_str(s: &str) -> String {
    serde_json::to_string(s).unwrap()
}

/// pid の無い Background のセッション(`claude agents --json` の 1 件)。
fn bg(id: &str, name: &str, cwd: &str) -> String {
    format!(
        "{{\"id\": {}, \"cwd\": {}, \"kind\": \"background\", \"startedAt\": 1796328000000, \"sessionId\": {}, \"name\": {}, \"state\": \"idle\"}}",
        json_str(id),
        json_str(cwd),
        json_str(&format!("sid-{id}")),
        json_str(name)
    )
}

/// pid のある対話のセッション。
fn interactive(id: &str, pid: i32, name: &str, cwd: &str) -> String {
    format!(
        "{{\"id\": {}, \"pid\": {pid}, \"cwd\": {}, \"kind\": \"interactive\", \"startedAt\": 1796328100000, \"sessionId\": {}, \"name\": {}, \"status\": \"busy\"}}",
        json_str(id),
        json_str(cwd),
        json_str(&format!("sid-{id}")),
        json_str(name)
    )
}

/// ps の 1 行(`ps -A -o pid=,ppid=,comm=,args=` の形)。
fn ps(pid: i32, ppid: i32, comm: &str, args: &str) -> String {
    format!("{pid:>5} {ppid:>5} {comm:<15} {args}")
}

/// tmux の節の 1 行(REMOTE_PANES_FORMAT の形: 実物の TAB)。
fn pane(pid: i32, session: &str, path: &str, title: &str) -> String {
    format!("{pid}\t{session}\t{path}\t{title}")
}

/// tmux の読み方。
enum Tmux<'a> {
    /// 読めた(節の行と読めた印)。
    Known(&'a [String]),
    /// tmux が無い(`__VELLIS_TMUX_NONE__`)。
    Missing,
}

/// 手で書いた REMOTE_COMMAND の 1 回の出力(ホーム `/home/someone`)。
fn output(sessions: &[String], ps_lines: &[String], tmux: Tmux<'_>) -> String {
    let mut out = String::new();
    out.push_str("__VELLIS_REMOTE_BEGIN__\n");
    out.push_str("__VELLIS_CLAUDE__ /home/someone/.local/bin/claude\n");
    out.push_str("__VELLIS_SEARCHED__ /usr/local/bin:/usr/bin:/bin:/home/someone/.local/bin\n");
    out.push_str("__VELLIS_HOME__ /home/someone\n");
    out.push_str("__VELLIS_VERSION__ \n");
    out.push_str("__VELLIS_AGENTS_BEGIN__\n[\n");
    out.push_str(&sessions.join(",\n"));
    out.push_str("\n]\n__VELLIS_AGENTS_END__ 0\n__VELLIS_STDERR_BEGIN__\n__VELLIS_STDERR_END__\n__VELLIS_PS_BEGIN__\n");
    out.push_str(&ps(1, 0, "launchd", "/sbin/launchd"));
    out.push('\n');
    for line in ps_lines {
        out.push_str(line);
        out.push('\n');
    }
    out.push_str("__VELLIS_PS_END__\n__VELLIS_TMUX_BEGIN__\n");
    match tmux {
        Tmux::Known(lines) => {
            for line in lines {
                out.push_str(line);
                out.push('\n');
            }
            out.push_str("__VELLIS_TMUX_END__\n__VELLIS_TMUX_READ__\n");
        }
        Tmux::Missing => out.push_str("__VELLIS_TMUX_END__\n__VELLIS_TMUX_NONE__\n"),
    }
    out.push_str("__VELLIS_ROOTS_BEGIN__\n__VELLIS_ROOTS_END__\n__VELLIS_REMOTE_END__\n");
    out
}

fn sessions() -> Vec<String> {
    vec![
        bg(NIGHTLY_ID, "nightly", ROOT),
        bg(WEEKLY_ID, "weekly digest", DOCS),
        bg(MONTHLY_ID, "monthly", ROOT),
        interactive("i1", DIRECT_CLAUDE, "fix-tests", ROOT),
        interactive("i2", OUTSIDE_CLAUDE, "elsewhere", ROOT),
    ]
}

fn machine_ps() -> Vec<String> {
    vec![
        ps(TMUX_SERVER, 1, "tmux", "tmux new-session -d -s vellis-1"),
        ps(PANE_VELLIS, TMUX_SERVER, "zsh", "-zsh"),
        ps(PANE_NOTES, TMUX_SERVER, "zsh", "-zsh"),
        ps(PANE_DEV, TMUX_SERVER, "zsh", "-zsh"),
        ps(PANE_SPARE, TMUX_SERVER, "zsh", "-zsh"),
        ps(ATTACH_CLIENT, PANE_VELLIS, "claude", &format!("claude attach {NIGHTLY_ID}")),
        ps(WEEKLY_VIEW_CLIENT, PANE_NOTES, "claude", "claude agents"),
        ps(AGENT_VIEW_CLIENT, PANE_SPARE, "claude", "claude agents"),
        ps(DIRECT_CLAUDE, PANE_DEV, "claude", "claude"),
        ps(OUTSIDE_CLAUDE, 1, "claude", "claude"),
    ]
}

fn machine_panes() -> Vec<String> {
    vec![
        pane(PANE_VELLIS, "vellis-1", ROOT, "Alis4.local"),
        pane(PANE_NOTES, "notes", DOCS, "✳ weekly digest"),
        pane(PANE_DEV, "dev", ROOT, "Alis4.local"),
        pane(PANE_SPARE, "spare", ROOT, "Alis4.local"),
    ]
}

fn read_from(stdout: &str) -> (Arc<RemotePanelRead>, RemoteTmuxFacts) {
    let (read, tmux) = remote_panel_read_with_panes(HOST, stdout, NOW).unwrap_or_else(|e| panic!("the run must read: {e:?}\n{stdout}"));
    (Arc::new(read), tmux)
}

/// このマシンのいまの読み(上の絵のとおり)。
fn machine_read() -> (Arc<RemotePanelRead>, RemoteTmuxFacts) {
    let panes = machine_panes();
    read_from(&output(&sessions(), &machine_ps(), Tmux::Known(&panes)))
}

/// `drop_ps` の pid を ps から除いた読み(エージェント・クライアントが終わった)。
fn machine_read_without(drop_ps: &[i32]) -> (Arc<RemotePanelRead>, RemoteTmuxFacts) {
    let ps_lines: Vec<String> = machine_ps()
        .into_iter()
        .filter(|line| {
            let pid: i32 = line.split_whitespace().next().unwrap().parse().unwrap();
            !drop_ps.contains(&pid)
        })
        .collect();
    let panes = machine_panes();
    read_from(&output(&sessions(), &ps_lines, Tmux::Known(&panes)))
}

/// tmux が無いマシンの読み。
fn machine_read_without_tmux() -> (Arc<RemotePanelRead>, RemoteTmuxFacts) {
    read_from(&output(&sessions(), &machine_ps(), Tmux::Missing))
}

fn pid_key(pid: i32) -> String {
    format!("remote:{HOST}:pid:{pid}")
}

fn bg_key(id: &str) -> String {
    format!("remote:{HOST}:bg:{id}")
}

fn by_key<'a>(rows: &'a [AgentRow], key: &str) -> &'a AgentRow {
    rows.iter().find(|r| r.key == key).unwrap_or_else(|| panic!("no row {key}: {:?}", rows.iter().map(|r| &r.key).collect::<Vec<_>>()))
}

/// 手で組む行(Agents の窓の一覧の行の形)。
fn row(key: &str, origin: Origin, pid: Option<i32>, session_id: Option<&str>) -> AgentRow {
    let status = RowStatus::Idle;
    AgentRow {
        key: key.to_string(),
        kind: "claude",
        origin,
        display: display(&status),
        status,
        name: "fix-tests".to_string(),
        cwd: Some("~/w/proj".to_string()),
        session_id: session_id.map(str::to_string),
        pid,
        started_at_ms: None,
        changed_at_ms: NOW,
        msg: None,
        children: Vec::new(),
        active_children: 0,
        usage: None,
        root: None,
    }
}

fn one_line(text: &str) -> bool {
    !text.trim().is_empty() && !text.chars().any(char::is_control)
}

fn notice_text(answer: &AgentEndAnswer) -> String {
    match answer {
        AgentEndAnswer::Notice { text } => text.clone(),
        other => panic!("expected a notice, got {other:?}"),
    }
}

fn close_pane(pid: i32, pane_pid: i32) -> RemoteEndPlan {
    RemoteEndPlan::ClosePane { pid, pane_pid }
}

fn remove(id: &str) -> RemoteEndPlan {
    RemoteEndPlan::RemoveBackground { id: id.to_string() }
}

fn remove_then_close(id: &str, pane_pid: i32) -> RemoteEndPlan {
    RemoteEndPlan::RemoveBackgroundThenClosePane { id: id.to_string(), pane_pid }
}

// ===========================================================================
// 1. 計画(remote_end_plan): 契約3〜6 をリモートの行に
// ===========================================================================

/// 前提: 上の絵の読みで、行の種類が要件109 ステージ2 のとおりになっている(計画のテストの土台)。
#[test]
fn ac110_7_the_machine_reads_as_the_picture() {
    let (read, tmux) = machine_read();
    assert!(!tmux.tmux_missing);
    assert_eq!(by_key(&read.rows, &pid_key(DIRECT_CLAUDE)).origin, Origin::Tmux { tty: None, session: Some("dev".into()) });
    assert_eq!(
        by_key(&read.rows, &bg_key(NIGHTLY_ID)).origin,
        Origin::TmuxBackground {
            tty: None,
            session: "vellis-1".into(),
            background_id: NIGHTLY_ID.into(),
            pane_pid: PANE_VELLIS,
            client: PaneClient::Attach
        }
    );
    assert_eq!(
        by_key(&read.rows, &bg_key(WEEKLY_ID)).origin,
        Origin::TmuxBackground {
            tty: None,
            session: "notes".into(),
            background_id: WEEKLY_ID.into(),
            pane_pid: PANE_NOTES,
            client: PaneClient::AgentView
        }
    );
    assert_eq!(by_key(&read.rows, &bg_key(MONTHLY_ID)).origin, Origin::BackgroundOutsideTmux { tty: None });
    assert_eq!(by_key(&read.rows, &pid_key(AGENT_VIEW_CLIENT)).origin, Origin::Tmux { tty: None, session: Some("spare".into()) });
    assert_eq!(by_key(&read.rows, &pid_key(OUTSIDE_CLAUDE)).origin, Origin::Other { tty: None });
}

/// AC-110-3 のリモート: tmux の行は、行の pid の親をたどったペイン(Rust が読みから決める)を閉じる。agent view の行も同じ。
#[test]
fn ac110_7_a_tmux_row_closes_the_pane_its_pid_runs_under() {
    let (read, _) = machine_read();
    assert_eq!(remote_end_plan(by_key(&read.rows, &pid_key(DIRECT_CLAUDE)), &read), Some(close_pane(DIRECT_CLAUDE, PANE_DEV)));
    assert_eq!(
        remote_end_plan(by_key(&read.rows, &pid_key(AGENT_VIEW_CLIENT)), &read),
        Some(close_pane(AGENT_VIEW_CLIENT, PANE_SPARE)),
        "an agent view row closes its own pane"
    );
}

/// 契約7 のリモート: tmux の行で、pid が無い・ペインに着かない → 1 行(何も起動しない)。
#[test]
fn ac110_7_a_tmux_row_without_a_pane_is_refused_with_the_pane_line() {
    let (read, _) = machine_read();
    let refused = Some(RemoteEndPlan::Refuse { text: AGENT_PANE_NOT_FOUND_MESSAGE.to_string() });
    let no_pid = row(&pid_key(DIRECT_CLAUDE), Origin::Tmux { tty: None, session: Some("dev".into()) }, None, None);
    assert_eq!(remote_end_plan(&no_pid, &read), refused, "no pid");
    let gone = row(&pid_key(9999), Origin::Tmux { tty: None, session: Some("dev".into()) }, Some(9999), None);
    assert_eq!(remote_end_plan(&gone, &read), refused, "a pid that walks to no pane");
}

/// AC-110-5 のリモート: `claude attach` のペインで結ばれた tmux · Background の行は、Background を消してからそのペイン。
/// `claude agents` のペイン(題名)で結ばれた行は `claude rm` だけ(ほかの Background も映すペインは閉じない= ステージ1 の判断 10)。
#[test]
fn ac110_7_a_tied_background_row_removes_the_session_then_closes_the_attach_pane_only() {
    let (read, _) = machine_read();
    assert_eq!(remote_end_plan(by_key(&read.rows, &bg_key(NIGHTLY_ID)), &read), Some(remove_then_close(NIGHTLY_ID, PANE_VELLIS)));
    assert_eq!(remote_end_plan(by_key(&read.rows, &bg_key(WEEKLY_ID)), &read), Some(remove(WEEKLY_ID)));
}

/// AC-110-4 のリモート: 結ばれていない Background の行は `claude rm <一覧の id>` だけ。
#[test]
fn ac110_7_a_background_row_removes_the_listed_id() {
    let (read, _) = machine_read();
    assert_eq!(remote_end_plan(by_key(&read.rows, &bg_key(MONTHLY_ID)), &read), Some(remove(MONTHLY_ID)));
}

/// 判断 1: Agents の窓の行(結ばれていない Background のまま)は、押したときの読みで結ばれていても `claude rm` だけ。
#[test]
fn ac110_7_an_agents_window_background_row_is_ended_as_it_is_shown() {
    let (read, _) = machine_read();
    let shown = row(&bg_key(NIGHTLY_ID), Origin::Background { tty: None }, None, Some(&format!("sid-{NIGHTLY_ID}")));
    assert_eq!(remote_end_plan(&shown, &read), Some(remove(NIGHTLY_ID)), "the sheet says the background is removed; no pane closes");
    let outside = row(&bg_key(NIGHTLY_ID), Origin::BackgroundOutsideTmux { tty: None }, None, Some(&format!("sid-{NIGHTLY_ID}")));
    assert_eq!(remote_end_plan(&outside, &read), Some(remove(NIGHTLY_ID)));
}

/// AC-110-4 のリモート: 一覧に無い Background・形の合わない id は何も起動しない(None = nothing)。
#[test]
fn ac110_7_a_background_not_listed_or_with_an_id_of_another_shape_starts_nothing() {
    let (read, _) = machine_read();
    let not_listed = row(&bg_key("ffffffff"), Origin::Background { tty: None }, None, Some("sid-ffffffff"));
    assert_eq!(remote_end_plan(&not_listed, &read), None, "not in the machine's agents list");

    for bad in ["bad id", "a;b", "-rf", "$(x)", "a'b"] {
        let panes = machine_panes();
        let sessions = vec![bg(bad, "odd", ROOT)];
        let (read, _) = read_from(&output(&sessions, &machine_ps(), Tmux::Known(&panes)));
        let rows: Vec<&AgentRow> = read.rows.iter().filter(|r| r.session_id.as_deref() == Some(&format!("sid-{bad}"))).collect();
        assert_eq!(rows.len(), 1, "{bad:?}: one row of it");
        assert_eq!(remote_end_plan(rows[0], &read), None, "{bad:?}: an id of another shape starts nothing");
    }
}

/// AC-110-5 のリモート: 結ばれている先の id が一覧の Background でない(形が悪い)なら何も起動しない。
#[test]
fn ac110_7_a_tied_row_whose_id_is_not_a_listed_background_starts_nothing() {
    let (read, _) = machine_read();
    for id in ["ffffffff", "a;b"] {
        let tied = row(
            &bg_key(id),
            Origin::TmuxBackground { tty: None, session: "vellis-1".into(), background_id: id.into(), pane_pid: PANE_VELLIS, client: PaneClient::Attach },
            None,
            None,
        );
        assert_eq!(remote_end_plan(&tied, &read), None, "{id:?}");
    }
}

/// AC-110-6 のリモート: tmux の外の対話の行は終わらせない(理由の 1 行。手元と同じ文)。
#[test]
fn ac110_7_rows_outside_tmux_are_refused_with_the_same_words_as_on_this_mac() {
    let (read, _) = machine_read();
    assert_eq!(
        remote_end_plan(by_key(&read.rows, &pid_key(OUTSIDE_CLAUDE)), &read),
        Some(RemoteEndPlan::Refuse { text: CANNOT_END_OTHER_MESSAGE.to_string() })
    );
    let iterm = row(&pid_key(2400), Origin::App { name: "iTerm".into(), tty: None }, Some(2400), None);
    assert_eq!(remote_end_plan(&iterm, &read), Some(RemoteEndPlan::Refuse { text: cannot_end_message("iTerm") }));
}

// ===========================================================================
// 2. ホスト(remote_row_host)と二重の終わらせ方の的(remote_end_target)
// ===========================================================================

fn agents_window_snapshot() -> AgentsSnapshot {
    let local = vec![row("pid:5101", Origin::Tmux { tty: Some("ttys012".into()), session: Some("coo".into()) }, Some(5101), None)];
    let mut mini = RemoteMachineRows::new(HOST);
    mini.apply_rows(
        vec![
            row(&pid_key(DIRECT_CLAUDE), Origin::Tmux { tty: None, session: Some("dev".into()) }, Some(DIRECT_CLAUDE), None),
            row(&bg_key(NIGHTLY_ID), Origin::Background { tty: None }, None, Some("sid-029608b3")),
        ],
        NOW,
    );
    let mut mac_mini = RemoteMachineRows::new(OTHER_HOST);
    mac_mini.apply_rows(
        vec![
            row("remote:mac-mini:pid:3", Origin::Tmux { tty: None, session: Some("render".into()) }, Some(3), None),
            // key の文字が別のホストを名乗っていても、ホストは行のあるマシンから決める
            row("remote:evil:pid:4", Origin::Tmux { tty: None, session: Some("render".into()) }, Some(4), None),
        ],
        NOW,
    );
    AgentsSnapshot {
        machines: all_machines_of(local, &[mini, mac_mini]),
        waiting_count: 0,
        usage: UsageState::default(),
        failure: None,
        stale: false,
        updated_at_ms: None,
        generated_at_ms: 0,
    }
}

/// 契約9: ホストは Rust が行のマシンから決める(key の文字から読まない)。This Mac の行・一覧に無い key → None。
#[test]
fn ac110_7_the_host_is_the_machine_the_row_is_listed_under() {
    let snapshot = agents_window_snapshot();
    assert_eq!(remote_row_host(&snapshot, &pid_key(DIRECT_CLAUDE)).as_deref(), Some(HOST));
    assert_eq!(remote_row_host(&snapshot, &bg_key(NIGHTLY_ID)).as_deref(), Some(HOST));
    assert_eq!(remote_row_host(&snapshot, "remote:mac-mini:pid:3").as_deref(), Some(OTHER_HOST));
    assert_eq!(remote_row_host(&snapshot, "remote:evil:pid:4").as_deref(), Some(OTHER_HOST), "the machine's name, not the key's words");
    assert_eq!(remote_row_host(&snapshot, "pid:5101"), None, "This Mac's row is no remote row");
    assert_eq!(remote_row_host(&snapshot, &pid_key(9999)), None, "a key no longer listed");
    assert_eq!(remote_row_host(&snapshot, "remote:unlisted:pid:3"), None, "a host that is not one of the machines");
    assert_eq!(remote_row_host(&snapshot, ""), None);
}

/// 契約4・7 のリモート: 的にはホストが入る。同じホストの同じ id / 同じペインは同じ的。手元の的とは重ならない。
#[test]
fn ac110_7_a_remote_target_names_its_host() {
    let t = |host: &str, plan: &RemoteEndPlan| remote_end_target(host, plan).unwrap_or_else(|| panic!("{plan:?} has a target"));
    assert_eq!(t(HOST, &remove(NIGHTLY_ID)), t(HOST, &remove(NIGHTLY_ID)));
    assert_eq!(t(HOST, &remove(NIGHTLY_ID)), t(HOST, &remove_then_close(NIGHTLY_ID, PANE_VELLIS)), "the same background session");
    assert_ne!(t(HOST, &remove(NIGHTLY_ID)), t(OTHER_HOST, &remove(NIGHTLY_ID)), "another machine's session of the same id");
    assert_ne!(t(HOST, &remove(NIGHTLY_ID)), t(HOST, &remove(MONTHLY_ID)));
    assert_eq!(t(HOST, &close_pane(DIRECT_CLAUDE, PANE_DEV)), t(HOST, &close_pane(4242, PANE_DEV)), "the pane is the target, not the row's pid");
    assert_ne!(t(HOST, &close_pane(DIRECT_CLAUDE, PANE_DEV)), t(OTHER_HOST, &close_pane(DIRECT_CLAUDE, PANE_DEV)));
    assert_ne!(t(HOST, &close_pane(DIRECT_CLAUDE, PANE_DEV)), t(HOST, &close_pane(DIRECT_CLAUDE, PANE_SPARE)));
    let local = end_target(&EndPlan::RemoveBackground { id: NIGHTLY_ID.to_string() }).unwrap();
    assert_ne!(t(HOST, &remove(NIGHTLY_ID)), local, "a remote target never equals This Mac's");
    let local_pane = end_target(&EndPlan::ClosePane { tty: "ttys012".into(), pid: DIRECT_CLAUDE }).unwrap();
    assert_ne!(t(HOST, &close_pane(DIRECT_CLAUDE, PANE_DEV)), local_pane);
    assert_eq!(remote_end_target(HOST, &RemoteEndPlan::Refuse { text: "x".into() }), None, "a refusal ends nothing");
}

// ===========================================================================
// 3. 決まった形のコマンド(形)
// ===========================================================================

const FORBIDDEN_IN_COMMANDS: [&str; 10] = [
    "kill-session",
    "kill-server",
    "select-pane",
    "select-window",
    "send-keys",
    "new-session",
    "respawn",
    "--discard-unpushed",
    "--force-remove-worktree",
    "--force",
];

/// 契約9: kill-pane のコマンドは、Rust が確かめたペインの pid を一重引用で包み、要件108 の入れ物(ログインの PATH・tmux の探し方・
/// 見張り・印)で `kill-pane -t` だけを動かす。pid ≤ 1 は作らない。
#[test]
fn ac110_7_the_kill_pane_command_is_fixed_and_takes_the_checked_pane_pid_only() {
    for bad in [i32::MIN, -1, 0, 1] {
        assert!(remote_kill_pane_command(bad).is_err(), "{bad}: no command");
    }
    let command = remote_kill_pane_command(PANE_DEV).expect("a command for a pane's pid");
    assert!(command.contains(&shell_quote(&PANE_DEV.to_string())), "the pid single-quoted: {command}");
    assert!(command.contains("\"$vl_tmux\" -u kill-pane -t "), "kill-pane under the tmux watchdog (要件108 の入れ物): {command}");
    assert_eq!(command.matches("kill-pane").count(), 1, "one kill-pane");
    assert!(command.contains("list-panes -a"), "the pane is found by its pid on the machine: {command}");
    assert!(command.contains("__VELLIS_PATH_BEGIN__"), "the login shell's PATH (login_path_prelude!)");
    assert!(command.contains("__VELLIS_TMUX_PATH__") && command.contains("__VELLIS_TMUX_DONE__"), "the marks of 要件108's commands");
    assert!(command.contains("__VELLIS_TMUX_TIMED_OUT__"), "a cut tmux is told");
    for needle in FORBIDDEN_IN_COMMANDS {
        assert!(!command.contains(needle), "the kill-pane command must not contain {needle:?}");
    }
    assert!(!command.contains(" rm "), "no claude rm in it");
    assert_eq!(remote_kill_pane_command(PANE_DEV), Ok(command), "the same command each time");
}

/// 契約9・AC-110-4: claude rm のコマンドは、形を確かめた id を一重引用で包んで `rm` だけ。捨てる・強いる旗は無い。
#[test]
fn ac110_7_the_claude_rm_command_is_fixed_and_takes_a_checked_id_only() {
    let long = "a".repeat(65);
    for bad in ["", "bad id", "-rf", "a;b", "$(x)", "a'b", "`x`", "a\nb", "--discard-unpushed", long.as_str()] {
        assert!(remote_claude_rm_command(bad).is_err(), "{bad:?}: no command");
    }
    let command = remote_claude_rm_command(NIGHTLY_ID).expect("a command for a listed id");
    assert!(command.contains(&shell_quote(NIGHTLY_ID)), "the id single-quoted: {command}");
    assert!(command.contains(" rm "), "claude rm: {command}");
    assert!(command.contains("__VELLIS_PATH_BEGIN__"), "the login shell's PATH (login_path_prelude!)");
    for needle in FORBIDDEN_IN_COMMANDS {
        assert!(!command.contains(needle), "the claude rm command must not contain {needle:?}");
    }
    for needle in ["kill-pane", " stop ", " attach ", ".claude"] {
        assert!(!command.contains(needle), "the claude rm command must not contain {needle:?}");
    }
    assert_ne!(remote_claude_rm_command(MONTHLY_ID).unwrap(), command, "the id is in it");
}

// ===========================================================================
// 4. 決まった形のコマンドを /bin/sh で: 偽の tmux・偽の claude(一時の HOME)
// ===========================================================================

fn make_executable(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
}

/// 偽の tmux: 呼ばれた引数を `$HOME/log` に 1 行(`tmux` と各引数を US で区切る)。list-panes は `-F` の書式の `#{pane_pid}`・
/// `#{pane_id}` を `$HOME/panes`(1 行= `<pid> <id>`)で埋めて出す。kill-pane はそのペインを `$HOME/panes` から除く
/// (無い → 「can't find pane」で 1)。
const FAKE_TMUX: &str = r#"#!/bin/sh
{ printf 'tmux'; for vl_a in "$@"; do printf '\037%s' "$vl_a"; done; printf '\n'; } >> "$HOME/log"
[ "$1" = "-u" ] && shift
case "$1" in
  __vl_warm__) exit 0 ;;
  list-panes)
    vl_fmt='#{pane_pid} #{pane_id}'
    vl_prev=''
    for vl_a in "$@"; do
      [ "$vl_prev" = "-F" ] && vl_fmt=$vl_a
      vl_prev=$vl_a
    done
    [ -f "$HOME/panes" ] || exit 0
    while read -r vl_pid vl_id; do
      [ -n "$vl_pid" ] || continue
      printf '%s\n' "$vl_fmt" | sed -e "s/#{pane_pid}/$vl_pid/g" -e "s/#{pane_id}/$vl_id/g"
    done < "$HOME/panes"
    exit 0 ;;
  kill-pane)
    vl_target=''
    vl_prev=''
    for vl_a in "$@"; do
      [ "$vl_prev" = "-t" ] && vl_target=$vl_a
      vl_prev=$vl_a
    done
    if [ -f "$HOME/panes" ] && grep -q " $vl_target\$" "$HOME/panes"; then
      grep -v " $vl_target\$" "$HOME/panes" > "$HOME/panes.new"
      mv "$HOME/panes.new" "$HOME/panes"
      exit 0
    fi
    echo "can't find pane: $vl_target" >&2
    exit 1 ;;
esac
exit 0
"#;

/// 偽の claude: npm の claude と同じく PATH で「node」(vl110-node。ログインシェルの PATH にだけある)を探す。呼ばれた引数を
/// `$HOME/log` に 1 行。`rm` は `$HOME/rm-stdout`・`$HOME/rm-stderr` を出し、`$HOME/rm-exit` の終了コードで終わる(無ければ 0)。
const FAKE_CLAUDE: &str = r#"#!/usr/bin/env vl110-node
{ printf 'claude'; for vl_a in "$@"; do printf '\037%s' "$vl_a"; done; printf '\n'; } >> "$HOME/log"
case "$1" in
  __vl_warm__) exit 0 ;;
  rm)
    [ -f "$HOME/rm-stdout" ] && cat "$HOME/rm-stdout"
    [ -f "$HOME/rm-stderr" ] && cat "$HOME/rm-stderr" >&2
    if [ -f "$HOME/rm-exit" ]; then exit "$(cat "$HOME/rm-exit")"; fi
    exit 0 ;;
esac
exit 1
"#;

/// 一時の HOME(偽のマシン)。
struct FakeRemote {
    _dir: tempfile::TempDir,
    home: PathBuf,
}

impl FakeRemote {
    /// `tmux`・`claude`: 置くか。ペインは PANE_IDS。
    fn new(tmux: bool, claude: bool) -> FakeRemote {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().canonicalize().unwrap();
        let bin = home.join(".local/bin");
        let nodebin = home.join("nodebin");
        std::fs::create_dir_all(&bin).unwrap();
        std::fs::create_dir_all(&nodebin).unwrap();
        std::fs::write(nodebin.join("vl110-node"), "#!/bin/sh\nexec /bin/sh \"$@\"\n").unwrap();
        make_executable(&nodebin.join("vl110-node"));
        if tmux {
            std::fs::write(bin.join("tmux"), FAKE_TMUX).unwrap();
            make_executable(&bin.join("tmux"));
        }
        if claude {
            std::fs::write(bin.join("claude"), FAKE_CLAUDE).unwrap();
            make_executable(&bin.join("claude"));
        }
        std::fs::write(home.join(".profile"), "PATH=\"$HOME/.local/bin:$HOME/nodebin:$PATH\"\nexport PATH\n").unwrap();
        let panes: String = PANE_IDS.iter().map(|(pid, id)| format!("{pid} {id}\n")).collect();
        std::fs::write(home.join("panes"), panes).unwrap();
        let remote = FakeRemote { _dir: dir, home };
        remote.warm();
        remote
    }

    /// 書いたばかりの台本は、この Mac では初回の実行だけが遅い(acceptance_req109b.rs の R1)。見張りの中で答えるよう、1 回空打ちする。
    fn warm(&self) {
        for name in ["tmux", "claude"] {
            let path = self.home.join(".local/bin").join(name);
            if !path.exists() {
                continue;
            }
            let mut child = Command::new(&path)
                .arg("__vl_warm__")
                .env_clear()
                .env("HOME", &self.home)
                .env("PATH", format!("{}:/usr/bin:/bin", self.home.join("nodebin").display()))
                .current_dir(&self.home)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .expect("run the fake once");
            let started = Instant::now();
            while child.try_wait().unwrap().is_none() {
                if started.elapsed() > Duration::from_secs(10) {
                    let _ = child.kill();
                    break;
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            let _ = child.wait();
        }
        let _ = std::fs::remove_file(self.home.join("log"));
    }

    fn set_rm(&self, exit: i32, stdout: &str, stderr: &str) {
        std::fs::write(self.home.join("rm-exit"), exit.to_string()).unwrap();
        std::fs::write(self.home.join("rm-stdout"), stdout).unwrap();
        std::fs::write(self.home.join("rm-stderr"), stderr).unwrap();
    }

    fn set_panes(&self, panes: &[(i32, &str)]) {
        let text: String = panes.iter().map(|(pid, id)| format!("{pid} {id}\n")).collect();
        std::fs::write(self.home.join("panes"), text).unwrap();
    }

    fn panes(&self) -> String {
        std::fs::read_to_string(self.home.join("panes")).unwrap_or_default()
    }

    /// 偽の tmux・偽の claude が呼ばれた順の記録(1 回= 語の並び)。
    fn log(&self) -> Vec<Vec<String>> {
        std::fs::read_to_string(self.home.join("log"))
            .unwrap_or_default()
            .lines()
            .map(|line| line.split('\u{1f}').map(str::to_string).collect())
            .collect()
    }

    /// tmux の `kill-pane` の呼び出し(`-u` を除いた語)。
    fn kills(&self) -> Vec<Vec<String>> {
        self.log()
            .into_iter()
            .filter(|call| call.first().map(String::as_str) == Some("tmux"))
            .map(|call| call.into_iter().skip(1).filter(|w| w != "-u").collect::<Vec<_>>())
            .filter(|words| words.first().map(String::as_str) == Some("kill-pane"))
            .collect()
    }

    /// claude の呼び出し(`claude` を除いた語)。
    fn claude_calls(&self) -> Vec<Vec<String>> {
        self.log()
            .into_iter()
            .filter(|call| call.first().map(String::as_str) == Some("claude"))
            .map(|call| call.into_iter().skip(1).collect())
            .collect()
    }

    /// 決まった形のコマンドを、sshd の向こうのシェルと同じ形(`/bin/sh -c`)で 1 回動かし、その標準出力を返す。
    fn run(&self, command: &str) -> String {
        let mut sh = Command::new("/bin/sh");
        sh.arg("-c")
            .arg(command)
            .env_clear()
            .env("HOME", &self.home)
            .env("ZDOTDIR", &self.home)
            .env("SHELL", "/bin/sh")
            .env("PATH", "/usr/bin:/bin")
            .env("TERM", "dumb")
            .env("TMUX_TMPDIR", &self.home)
            .current_dir(&self.home)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        let mut child: Child = sh.spawn().expect("spawn /bin/sh");
        let mut stdout = child.stdout.take().unwrap();
        let (tx, rx) = mpsc::channel::<String>();
        std::thread::spawn(move || {
            let mut buf = String::new();
            let _ = stdout.read_to_string(&mut buf);
            let _ = tx.send(buf);
        });
        let started = Instant::now();
        let mut finished = false;
        while started.elapsed() < Duration::from_secs(20) {
            if child.try_wait().unwrap().is_some() {
                finished = true;
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        if !finished {
            let _ = child.kill();
        }
        let _ = child.wait();
        assert!(finished, "the fixed command ended on its own within 20 s");
        rx.recv_timeout(Duration::from_secs(3)).unwrap_or_default()
    }
}

fn words(items: &[&str]) -> Vec<String> {
    items.iter().map(|w| w.to_string()).collect()
}

/// 契約9・AC-110-3: その pid のペインだけを、マシンの tmux が答えた id で `kill-pane -t` する。
#[test]
fn ac110_7_the_kill_pane_command_closes_the_pane_of_that_pid_only() {
    let remote = FakeRemote::new(true, true);
    remote.run(&remote_kill_pane_command(PANE_NOTES).unwrap());
    assert_eq!(remote.kills(), vec![words(&["kill-pane", "-t", "%4"])], "only the notes pane (%4): {:?}", remote.log());
    assert!(!remote.panes().contains("%4") && remote.panes().contains("%3") && remote.panes().contains("%5"), "the others stay");
    assert!(remote.claude_calls().is_empty(), "claude is not run");
}

/// 契約7: その pid のペインが無いときは何も閉じない。マシンが答えた id の形が悪いときも閉じない(コマンドの側で形を確かめる)。
#[test]
fn ac110_7_the_kill_pane_command_closes_nothing_without_a_pane_of_that_pid_or_with_an_odd_id() {
    let remote = FakeRemote::new(true, true);
    remote.run(&remote_kill_pane_command(9999).unwrap());
    assert!(remote.kills().is_empty(), "no pane of that pid: {:?}", remote.log());

    let odd = FakeRemote::new(true, true);
    odd.set_panes(&[(PANE_NOTES, "%4;touch"), (PANE_DEV, "%5")]);
    odd.run(&remote_kill_pane_command(PANE_NOTES).unwrap());
    assert!(odd.kills().is_empty(), "an id that is not `%` and digits is never given to kill-pane: {:?}", odd.log());

    let prefix = FakeRemote::new(true, true);
    prefix.set_panes(&[(23610, "%9"), (PANE_DEV, "%5")]);
    prefix.run(&remote_kill_pane_command(PANE_NOTES).unwrap());
    assert!(prefix.kills().is_empty(), "a pid that only starts with the same digits is another pane: {:?}", prefix.log());
}

/// 契約9・AC-110-4: `claude rm '<id>'` だけが、ログインシェルの PATH で動く(偽の claude は PATH で「node」を探す)。
#[test]
fn ac110_7_the_claude_rm_command_runs_claude_rm_of_the_id_only_with_the_login_path() {
    let remote = FakeRemote::new(true, true);
    remote.run(&remote_claude_rm_command(NIGHTLY_ID).unwrap());
    assert_eq!(remote.claude_calls(), vec![words(&["rm", NIGHTLY_ID])], "exactly `claude rm <id>`: {:?}", remote.log());
    assert!(remote.kills().is_empty(), "no pane is closed by it");
}

// ===========================================================================
// 5. 本物の tmux(一時のサーバー): ペインが 1 つのセッションは消え、2 つ以上のセッションはほかのペインが残る(AC-110-3 のリモート)
// ===========================================================================

fn real_tmux() -> Option<PathBuf> {
    let from_path = std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).map(|dir| dir.join("tmux")).collect::<Vec<_>>())
        .unwrap_or_default();
    from_path.into_iter().chain(TMUX_FALLBACK_PATHS.iter().map(PathBuf::from)).find(|p| p.is_file())
}

/// 一時の HOME の下の試験用の tmux のサーバー(TMUX_TMPDIR=HOME)。Drop で kill-server。
struct TestServer<'a> {
    remote: &'a FakeRemote,
    tmux: PathBuf,
}

impl TestServer<'_> {
    fn tmux(&self, args: &[&str]) -> std::process::Output {
        Command::new(&self.tmux)
            .args(["-f", "/dev/null"])
            .args(args)
            .env_clear()
            .env("HOME", &self.remote.home)
            .env("TMUX_TMPDIR", &self.remote.home)
            .env("PATH", "/usr/bin:/bin")
            .env("TERM", "xterm-256color")
            .stdin(Stdio::null())
            .output()
            .expect("run tmux")
    }

    /// (ペインの pid, セッション名)の一覧。
    fn panes(&self) -> Vec<(i32, String)> {
        let out = self.tmux(&["list-panes", "-a", "-F", "#{pane_pid} #{session_name}"]);
        String::from_utf8_lossy(&out.stdout)
            .lines()
            .filter_map(|line| {
                let (pid, name) = line.split_once(' ')?;
                Some((pid.parse().ok()?, name.to_string()))
            })
            .collect()
    }
}

impl Drop for TestServer<'_> {
    fn drop(&mut self) {
        let _ = self.tmux(&["kill-server"]);
    }
}

#[test]
fn ac110_7_on_a_real_tmux_server_a_lone_pane_ends_its_session_and_a_shared_one_leaves_the_others() {
    let tmux = real_tmux().expect("tmux is installed on this Mac and the CI runner (acceptance_req110a.rs の判断 6)");
    let remote = FakeRemote::new(false, false);
    std::os::unix::fs::symlink(&tmux, remote.home.join(".local/bin/tmux")).unwrap();
    let server = TestServer { remote: &remote, tmux };
    assert!(server.tmux(&["new-session", "-d", "-s", "solo", "-x", "80", "-y", "24", "/bin/sh"]).status.success(), "make solo");
    assert!(server.tmux(&["new-session", "-d", "-s", "pair", "-x", "80", "-y", "24", "/bin/sh"]).status.success(), "make pair");
    assert!(server.tmux(&["split-window", "-t", "pair", "/bin/sh"]).status.success(), "split pair");
    let panes = server.panes();
    let solo: Vec<i32> = panes.iter().filter(|(_, s)| s == "solo").map(|(p, _)| *p).collect();
    let pair: Vec<i32> = panes.iter().filter(|(_, s)| s == "pair").map(|(p, _)| *p).collect();
    assert_eq!((solo.len(), pair.len()), (1, 2), "test setup: {panes:?}");

    remote.run(&remote_kill_pane_command(solo[0]).unwrap());
    assert!(!server.tmux(&["has-session", "-t", "=solo"]).status.success(), "the session of its only pane ended");

    remote.run(&remote_kill_pane_command(pair[0]).unwrap());
    assert!(server.tmux(&["has-session", "-t", "=pair"]).status.success(), "a session with another pane stays");
    let left: Vec<i32> = server.panes().iter().filter(|(_, s)| s == "pair").map(|(p, _)| *p).collect();
    assert_eq!(left, vec![pair[1]], "only that pane closed; the other pane stays");
}

// ===========================================================================
// 6. 動かし方(run_remote_end_plan_once): 偽のマシン(読み=値・コマンド= 一時の HOME の /bin/sh)
// ===========================================================================

/// 押したときに話すマシン: 読みは値で答え、コマンドは FakeRemote で動かす。`ssh_fails` ならコマンドはつながらない。
struct Machine<'a> {
    remote: &'a FakeRemote,
    read: Option<(Arc<RemotePanelRead>, RemoteTmuxFacts)>,
    ssh_fails: bool,
    reads: Mutex<usize>,
    commands: Mutex<Vec<String>>,
}

impl<'a> Machine<'a> {
    fn new(remote: &'a FakeRemote, read: Option<(Arc<RemotePanelRead>, RemoteTmuxFacts)>) -> Self {
        Machine { remote, read, ssh_fails: false, reads: Mutex::new(0), commands: Mutex::new(Vec::new()) }
    }

    fn reads(&self) -> usize {
        *self.reads.lock().unwrap()
    }

    fn commands(&self) -> Vec<String> {
        self.commands.lock().unwrap().clone()
    }

    fn touched(&self) -> bool {
        self.reads() > 0 || !self.commands().is_empty()
    }
}

impl RemoteMachine for Machine<'_> {
    async fn read(&self) -> Result<(Arc<RemotePanelRead>, RemoteTmuxFacts), RemoteFailure> {
        *self.reads.lock().unwrap() += 1;
        self.read.clone().ok_or_else(|| RemoteFailure::Unreachable("ssh: connect to host mini port 22: Connection refused".into()))
    }

    async fn run(&self, command: &str) -> Result<String, RemoteFailure> {
        self.commands.lock().unwrap().push(command.to_string());
        if self.ssh_fails {
            return Err(RemoteFailure::Unreachable("ssh: connect to host mini port 22: Connection refused".into()));
        }
        Ok(self.remote.run(command))
    }
}

fn block_on<F: Future>(future: F) -> F::Output {
    tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(future)
}

fn end(machine: &Machine<'_>, plan: &RemoteEndPlan, targets: &EndingTargets) -> AgentEndAnswer {
    block_on(run_remote_end_plan_once(machine, HOST, plan, targets))
}

fn pane_id_of(pane_pid: i32) -> &'static str {
    PANE_IDS.iter().find(|(pid, _)| *pid == pane_pid).map(|(_, id)| *id).unwrap()
}

/// AC-110-3 のリモート: 閉じる直前に読み直し、行の pid がまだそのペインの下にいれば、そのペインだけを決まった形のコマンドで閉じる。
#[test]
fn ac110_7_ending_a_tmux_row_reads_again_and_closes_its_pane_with_the_fixed_command() {
    let remote = FakeRemote::new(true, true);
    let machine = Machine::new(&remote, Some(machine_read()));
    let targets = EndingTargets::default();
    let plan = close_pane(DIRECT_CLAUDE, PANE_DEV);
    assert_eq!(end(&machine, &plan, &targets), AgentEndAnswer::Ended);
    assert_eq!(machine.reads(), 1, "read once, right before closing");
    assert_eq!(machine.commands(), vec![remote_kill_pane_command(PANE_DEV).unwrap()], "the fixed kill-pane command only");
    assert_eq!(remote.kills(), vec![words(&["kill-pane", "-t", pane_id_of(PANE_DEV)])]);
    assert!(remote.claude_calls().is_empty());
    assert_eq!(remote_end_target(HOST, &plan).map(|t: String| targets.is_ending(&t)), Some(false), "freed after it answered");
}

/// 契約7 のリモート(ステージ1 の仕上げの指摘4): 行のエージェントがもうそのペインにいない(終わった)→ 何も閉じずに 1 行。
#[test]
fn ac110_7_a_tmux_row_whose_agent_left_the_pane_closes_nothing() {
    let remote = FakeRemote::new(true, true);
    let machine = Machine::new(&remote, Some(machine_read_without(&[DIRECT_CLAUDE])));
    let answer = end(&machine, &close_pane(DIRECT_CLAUDE, PANE_DEV), &EndingTargets::default());
    assert_eq!(answer, AgentEndAnswer::Notice { text: AGENT_PANE_NOT_FOUND_MESSAGE.to_string() });
    assert!(machine.commands().is_empty(), "no command: {:?}", machine.commands());
    assert!(remote.kills().is_empty());
}

/// 契約7 のリモート: その pid のペインがマシンにもう無い(読み直しの後に閉じた)→ 1 行。
#[test]
fn ac110_7_a_pane_gone_on_the_machine_is_the_pane_line() {
    let remote = FakeRemote::new(true, true);
    remote.set_panes(&[(PANE_VELLIS, "%3"), (PANE_NOTES, "%4")]);
    let machine = Machine::new(&remote, Some(machine_read()));
    let answer = end(&machine, &close_pane(DIRECT_CLAUDE, PANE_DEV), &EndingTargets::default());
    assert_eq!(answer, AgentEndAnswer::Notice { text: AGENT_PANE_NOT_FOUND_MESSAGE.to_string() });
    assert!(remote.kills().is_empty());
}

/// 契約7 のリモート: tmux が無いマシン → `REMOTE_TMUX_NOT_INSTALLED_MESSAGE`(何も動かさない)。読めない → 1 行(何も動かさない)。
#[test]
fn ac110_7_closing_a_pane_without_tmux_or_without_a_read_runs_nothing() {
    let remote = FakeRemote::new(true, true);
    for plan in [close_pane(DIRECT_CLAUDE, PANE_DEV), remove_then_close(NIGHTLY_ID, PANE_VELLIS)] {
        let machine = Machine::new(&remote, Some(machine_read_without_tmux()));
        assert_eq!(
            end(&machine, &plan, &EndingTargets::default()),
            AgentEndAnswer::Notice { text: REMOTE_TMUX_NOT_INSTALLED_MESSAGE.to_string() },
            "{plan:?}"
        );
        assert!(machine.commands().is_empty(), "{plan:?}: nothing is removed, nothing is closed");

        let unreadable = Machine::new(&remote, None);
        let text = notice_text(&end(&unreadable, &plan, &EndingTargets::default()));
        assert!(one_line(&text), "{plan:?}: one line: {text:?}");
        assert!(unreadable.commands().is_empty(), "{plan:?}: nothing runs when the machine cannot be read");
    }
    assert!(remote.log().is_empty(), "neither tmux nor claude was run: {:?}", remote.log());
}

/// AC-110-4 のリモート: Background は `claude rm <id>` の決まった形のコマンドを 1 回だけ。ペインに触れない。
#[test]
fn ac110_7_ending_a_background_runs_claude_rm_once() {
    let remote = FakeRemote::new(true, true);
    let machine = Machine::new(&remote, Some(machine_read()));
    assert_eq!(end(&machine, &remove(MONTHLY_ID), &EndingTargets::default()), AgentEndAnswer::Ended);
    assert_eq!(machine.commands(), vec![remote_claude_rm_command(MONTHLY_ID).unwrap()]);
    assert_eq!(remote.claude_calls(), vec![words(&["rm", MONTHLY_ID])]);
    assert!(remote.kills().is_empty(), "no pane is closed");
}

/// AC-110-4 のリモート: `claude rm` が断ったら理由の 1 行(stderr の最初の空でない行・無ければ stdout の)。何も消えない。
#[test]
fn ac110_7_when_claude_rm_refuses_its_reason_is_the_one_line() {
    let refusal = "Error: Refusing to remove 7a7b7c7d: its worktree has unpushed commits.";
    let on_stderr = format!("\n  {refusal}  \nRun with --discard-unpushed to remove it anyway.\n");
    let on_stdout = format!("\n{refusal}\nmore\n");
    let cases = vec![("stderr", String::new(), on_stderr), ("stdout", on_stdout, String::new())];
    for (what, stdout, stderr) in cases {
        let remote = FakeRemote::new(true, true);
        remote.set_rm(1, &stdout, &stderr);
        let machine = Machine::new(&remote, Some(machine_read()));
        assert_eq!(
            end(&machine, &remove(MONTHLY_ID), &EndingTargets::default()),
            AgentEndAnswer::Notice { text: refusal.to_string() },
            "{what}: the first line that is not empty"
        );
        assert_eq!(remote.claude_calls(), vec![words(&["rm", MONTHLY_ID])], "{what}: claude rm ran once, without forcing");
    }
    let silent = FakeRemote::new(true, true);
    silent.set_rm(3, "", "");
    let machine = Machine::new(&silent, Some(machine_read()));
    let text = notice_text(&end(&machine, &remove(MONTHLY_ID), &EndingTargets::default()));
    assert!(one_line(&text) && text.contains("rm"), "nothing printed: one line that names claude rm: {text:?}");
}

/// 契約7 のリモート: claude が無いマシン → "Claude Code was not found" を含む 1 行。つながらない → 1 行。
#[test]
fn ac110_7_claude_missing_or_no_connection_is_one_line() {
    let no_claude = FakeRemote::new(true, false);
    let machine = Machine::new(&no_claude, Some(machine_read()));
    let text = notice_text(&end(&machine, &remove(MONTHLY_ID), &EndingTargets::default()));
    // 一時の HOME の外(ログインシェルの PATH の /usr/local/bin など)に claude があると、この確かめは成り立たない。
    let found_elsewhere = no_claude.run("/bin/sh -lc 'command -v claude' 2>/dev/null || true");
    if !found_elsewhere.trim().is_empty() {
        eprintln!("skipped the not-found half: a claude outside the test's home is on the login PATH");
    } else {
        assert!(one_line(&text) && text.contains("Claude Code was not found"), "{text:?}");
    }

    let remote = FakeRemote::new(true, true);
    let mut cut = Machine::new(&remote, Some(machine_read()));
    cut.ssh_fails = true;
    for plan in [remove(MONTHLY_ID), close_pane(DIRECT_CLAUDE, PANE_DEV)] {
        let text = notice_text(&end(&cut, &plan, &EndingTargets::default()));
        assert!(one_line(&text), "{plan:?}: one line: {text:?}");
    }
    assert!(remote.log().is_empty(), "nothing ran on the machine");
}

/// AC-110-5 のリモート: tmux · Background(`claude attach` のペイン)は、読み直して結ばれていることを確かめ、Background を消してから
/// そのペインを閉じる(順は claude rm → kill-pane)。
#[test]
fn ac110_7_a_tied_background_is_removed_before_its_pane_is_closed() {
    let remote = FakeRemote::new(true, true);
    let machine = Machine::new(&remote, Some(machine_read()));
    assert_eq!(end(&machine, &remove_then_close(NIGHTLY_ID, PANE_VELLIS), &EndingTargets::default()), AgentEndAnswer::Ended);
    assert_eq!(machine.reads(), 1, "read again first");
    assert_eq!(
        machine.commands(),
        vec![remote_claude_rm_command(NIGHTLY_ID).unwrap(), remote_kill_pane_command(PANE_VELLIS).unwrap()],
        "claude rm first, then the pane"
    );
    let order: Vec<String> = remote
        .log()
        .into_iter()
        .filter_map(|call| match (call.first().map(String::as_str), call.iter().find(|w| *w == "rm" || *w == "kill-pane")) {
            (Some("claude"), Some(_)) => Some(format!("claude rm {}", call.last().unwrap())),
            (Some("tmux"), Some(_)) => Some(format!("tmux kill-pane {}", call.last().unwrap())),
            _ => None,
        })
        .collect();
    assert_eq!(order, vec![format!("claude rm {NIGHTLY_ID}"), format!("tmux kill-pane {}", pane_id_of(PANE_VELLIS))]);
}

/// AC-110-5 のリモート: Background を消せなかったらペインは閉じない。
#[test]
fn ac110_7_when_the_background_is_not_removed_its_pane_stays() {
    let remote = FakeRemote::new(true, true);
    remote.set_rm(1, "", "Error: the worktree has uncommitted changes.\n");
    let machine = Machine::new(&remote, Some(machine_read()));
    assert_eq!(
        end(&machine, &remove_then_close(NIGHTLY_ID, PANE_VELLIS), &EndingTargets::default()),
        AgentEndAnswer::Notice { text: "Error: the worktree has uncommitted changes.".to_string() }
    );
    assert_eq!(machine.commands(), vec![remote_claude_rm_command(NIGHTLY_ID).unwrap()], "no kill-pane command");
    assert!(remote.kills().is_empty(), "the pane stays");
    assert!(remote.panes().contains(pane_id_of(PANE_VELLIS)));
}

/// AC-110-5 のリモート(ステージ1 の判断 12): 読み直したら、そのペインの `claude attach <id>` がもういない → 何も消さず何も閉じない。
#[test]
fn ac110_7_a_pane_that_no_longer_runs_the_attach_removes_nothing() {
    let remote = FakeRemote::new(true, true);
    let machine = Machine::new(&remote, Some(machine_read_without(&[ATTACH_CLIENT])));
    assert_eq!(
        end(&machine, &remove_then_close(NIGHTLY_ID, PANE_VELLIS), &EndingTargets::default()),
        AgentEndAnswer::Notice { text: AGENT_PANE_NOT_FOUND_MESSAGE.to_string() }
    );
    assert!(machine.commands().is_empty(), "no claude rm, no kill-pane: {:?}", machine.commands());
    assert!(remote.log().is_empty());
}

/// ステージ1 の判断 4 のリモート: Background を消したらペインももう無かった → Ended(Background は消えている)。
#[test]
fn ac110_7_a_pane_already_gone_after_the_remove_is_still_ended() {
    let remote = FakeRemote::new(true, true);
    remote.set_panes(&[(PANE_NOTES, "%4"), (PANE_DEV, "%5")]);
    let machine = Machine::new(&remote, Some(machine_read()));
    assert_eq!(end(&machine, &remove_then_close(NIGHTLY_ID, PANE_VELLIS), &EndingTargets::default()), AgentEndAnswer::Ended);
    assert_eq!(remote.claude_calls(), vec![words(&["rm", NIGHTLY_ID])]);
    assert!(remote.kills().is_empty());
}

/// AC-110-6 のリモート: 拒む計画はマシンに何もせず理由の 1 行。形の合わない id は何もせず nothing。
#[test]
fn ac110_7_a_refusal_or_an_id_of_another_shape_touches_nothing() {
    let remote = FakeRemote::new(true, true);
    let machine = Machine::new(&remote, Some(machine_read()));
    let targets = EndingTargets::default();
    assert_eq!(
        end(&machine, &RemoteEndPlan::Refuse { text: CANNOT_END_OTHER_MESSAGE.to_string() }, &targets),
        AgentEndAnswer::Notice { text: CANNOT_END_OTHER_MESSAGE.to_string() }
    );
    for plan in [remove("a;b"), remove(""), remove_then_close("$(x)", PANE_VELLIS)] {
        assert_eq!(end(&machine, &plan, &targets), AgentEndAnswer::Nothing, "{plan:?}");
    }
    assert!(!machine.touched(), "no read, no command");
    assert!(remote.log().is_empty());
}

// ===========================================================================
// 7. 二重の終わらせ方(EndingTargets。リモートの的はホストを含む)
// ===========================================================================

/// 契約4・7 のリモート: 同じホストの同じ的を終わらせている途中は、マシンに何もせず「Ending this session…」。終われば外れる。
#[test]
fn ac110_7_the_same_remote_target_is_ended_once_at_a_time() {
    let remote = FakeRemote::new(true, true);
    let targets = EndingTargets::default();
    for plan in [remove(NIGHTLY_ID), remove_then_close(NIGHTLY_ID, PANE_VELLIS), close_pane(DIRECT_CLAUDE, PANE_DEV)] {
        let target = remote_end_target(HOST, &plan).unwrap();
        let held = targets.begin(&target).expect("free before");
        let machine = Machine::new(&remote, Some(machine_read()));
        assert_eq!(end(&machine, &plan, &targets), AgentEndAnswer::Notice { text: END_SESSION_IN_PROGRESS.to_string() }, "{plan:?}");
        assert!(!machine.touched(), "{plan:?}: no read, no command while it is being ended");
        drop(held);
    }
    // 同じ id の Background と tmux · Background の行(別の窓)も同じ的
    let held = targets.begin(&remote_end_target(HOST, &remove(NIGHTLY_ID)).unwrap()).unwrap();
    let machine = Machine::new(&remote, Some(machine_read()));
    assert_eq!(end(&machine, &remove_then_close(NIGHTLY_ID, PANE_VELLIS), &targets), AgentEndAnswer::Notice {
        text: END_SESSION_IN_PROGRESS.to_string()
    });
    drop(held);
    assert!(remote.log().is_empty(), "nothing ran: {:?}", remote.log());

    let machine = Machine::new(&remote, Some(machine_read()));
    assert_eq!(end(&machine, &remove(NIGHTLY_ID), &targets), AgentEndAnswer::Ended, "it can be ended once freed");
    assert!(!targets.is_ending(&remote_end_target(HOST, &remove(NIGHTLY_ID)).unwrap()), "freed after it answered");
}

/// 的はホストを含む: 別のマシンの同じ id・手元の同じ id を終わらせている途中でも、このマシンの行は終わらせられる。
#[test]
fn ac110_7_another_hosts_or_this_macs_target_does_not_hold_a_remote_row() {
    let remote = FakeRemote::new(true, true);
    let targets = EndingTargets::default();
    let _other_host = targets.begin(&remote_end_target(OTHER_HOST, &remove(MONTHLY_ID)).unwrap()).unwrap();
    let _this_mac = targets.begin(&end_target(&EndPlan::RemoveBackground { id: MONTHLY_ID.to_string() }).unwrap()).unwrap();
    let machine = Machine::new(&remote, Some(machine_read()));
    assert_eq!(end(&machine, &remove(MONTHLY_ID), &targets), AgentEndAnswer::Ended);
    assert_eq!(remote.claude_calls(), vec![words(&["rm", MONTHLY_ID])]);
}

/// 的は失敗のあとも外れる(断られた・つながらない)。
#[test]
fn ac110_7_a_remote_target_is_freed_after_a_failure() {
    let remote = FakeRemote::new(true, true);
    remote.set_rm(1, "", "Error: refused\n");
    let targets = EndingTargets::default();
    let machine = Machine::new(&remote, Some(machine_read()));
    assert_eq!(end(&machine, &remove(MONTHLY_ID), &targets), AgentEndAnswer::Notice { text: "Error: refused".to_string() });
    assert!(!targets.is_ending(&remote_end_target(HOST, &remove(MONTHLY_ID)).unwrap()));
    let unreadable = Machine::new(&remote, None);
    let _ = end(&unreadable, &close_pane(DIRECT_CLAUDE, PANE_DEV), &targets);
    assert!(!targets.is_ending(&remote_end_target(HOST, &close_pane(DIRECT_CLAUDE, PANE_DEV)).unwrap()));
}

// ===========================================================================
// 8. 配線(走査): command
// ===========================================================================

const COMMAND: &str = "agents_end_session";
const COMMAND_FILE: &str = "src/commands/agent_end.rs";

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn strip_line_comments(src: &str) -> String {
    src.lines()
        .map(|line| {
            let trimmed = line.trim_start();
            if trimmed.starts_with("//") {
                ""
            } else {
                line
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn code_of(rel: &str) -> String {
    strip_line_comments(&std::fs::read_to_string(manifest_dir().join(rel)).unwrap_or_default())
}

fn matching_close(code: &str, open: usize) -> usize {
    let mut depth = 0usize;
    for (i, c) in code[open..].char_indices() {
        match c {
            '(' | '[' | '{' => depth += 1,
            ')' | ']' | '}' => {
                depth -= 1;
                if depth == 0 {
                    return open + i;
                }
            }
            _ => {}
        }
    }
    panic!("unbalanced bracket starting at byte {open}");
}

fn fn_body(code: &str, name: &str) -> String {
    let at = code.find(&format!("fn {name}(")).unwrap_or_else(|| panic!("fn {name} must exist"));
    let open = at + code[at..].find('{').unwrap();
    code[open..=matching_close(code, open)].to_string()
}

fn squash(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace()).collect()
}

/// ssh の root の窓のパネルの行と Agents の窓のリモートのマシンの行は、もう「何も起動せず nothing」ではない。
#[test]
fn ac110_7_the_command_no_longer_answers_nothing_for_an_ssh_root_window() {
    let code = code_of(COMMAND_FILE);
    assert!(!code.is_empty(), "{COMMAND_FILE} exists");
    let body = squash(&fn_body(&code, COMMAND));
    for stage1 in ["Root::Remote(_)|Root::None=>returnOk(AgentEndAnswer::Nothing)", "Root::Remote(_)=>returnOk(AgentEndAnswer::Nothing)"] {
        assert!(!body.contains(stage1), "{COMMAND}: an ssh root's window is ended now (契約9): {body}");
    }
    let squashed = squash(&code);
    let binds = squashed.match_indices("Root::Remote(").any(|(at, _)| !squashed[at + "Root::Remote(".len()..].starts_with('_'));
    assert!(binds, "{COMMAND_FILE}: the ssh root's URI is taken (`Root::Remote(<name>)`), not dropped");
}

/// 契約9: 計画・動かし方・ホストの決め方・取り直しを通る。ホストもペインもページから受けない(key の文字からホストを読まない)。
#[test]
fn ac110_7_the_command_ends_remote_rows_through_the_fixed_way() {
    let code = code_of(COMMAND_FILE);
    for needle in ["remote_end_plan(", "run_remote_end_plan_once(", "remote_row_host(", "wake_remote_pollers(", "publish(", ".wake("] {
        assert!(code.contains(needle), "{COMMAND_FILE} reaches `{needle}`");
    }
    let way = format!("{code}\n{}", code_of("src/commands/agent_panel.rs"));
    assert!(way.contains("ssh_root_target("), "the ssh root's host and path come from the window's root (ssh_root_target)");
    assert!(way.contains("run_remote("), "the commands go over 要件108's connection (run_remote)");
    for forbidden in ["strip_prefix(\"remote:", ".split(':')", ".splitn(", "rsplit(':')", "Command::new(", "process::Command", "kill_session", "kill-session"] {
        assert!(!code.contains(forbidden), "{COMMAND_FILE} must not contain {forbidden:?} (the host is the machine's, not the key's)");
    }
    let wake = code.rfind("wake_remote_pollers(").unwrap();
    let run = code.find("run_remote_end_plan_once(").unwrap();
    assert!(run < wake, "the Agents window's remote list is read again after the remote end");
}

/// 走査: 捨てる・強いる旗は src-tauri/src のどこにも無い(ステージ1 の決まりをリモートにも)。
#[test]
fn ac110_7_no_force_flag_anywhere_in_the_rust_sources() {
    fn walk(dir: &Path, out: &mut Vec<(String, String)>) {
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                walk(&path, out);
            } else if path.extension().is_some_and(|e| e == "rs") {
                out.push((path.display().to_string(), strip_line_comments(&std::fs::read_to_string(&path).unwrap())));
            }
        }
    }
    let mut sources = Vec::new();
    walk(&manifest_dir().join("src"), &mut sources);
    assert!(!sources.is_empty());
    for (path, code) in &sources {
        for needle in ["--discard-unpushed", "--force-remove-worktree"] {
            assert!(!code.contains(needle), "{path}: must not contain {needle:?}");
        }
    }
    assert!(code_of("src/agent_panel/remote.rs").contains("fn remote_claude_rm_command("), "the remote claude rm command lives in agent_panel/remote.rs");
    assert!(code_of("src/agent_panel/remote.rs").contains("fn remote_kill_pane_command("), "the remote kill-pane command lives in agent_panel/remote.rs");
}
