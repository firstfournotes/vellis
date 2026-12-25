//! 要件110(Agents のパネルと Agents の窓で、行の右クリックからエージェントのセッションを終わらせる)
//! ステージ1(手元の行)周回1 の受け入れテスト — Rust の側(docs/requirements/req-110.md 契約3〜8・AC-110-3〜6 と契約7 の失敗)。
//! 画面の側(右クリックのメニューの End Session…・確かめのシート・灰色と理由・答えのあとの取り直し=AC-110-1・2・6 の見た目)は周回2(vitest)。
//!
//! 実際の tmux は**試験用のソケット**(`tmux -L req110a-<pid>-<名前> -f /dev/null`)だけで動かし、Drop で `kill-server` する。
//! 由谷の既定の tmux サーバー・本物の `claude`・Claude Code のデーモンには触れない(`claude` は引数を書いて終わるだけの台本)。
//!
//! ## 実装への契約(test-writer 2026-12-14。implementer はこれに従う)
//!
//! ### 1. 何を終わらせるかの計画(新しいファイル `src-tauri/src/agent_panel/end.rs`。`agent_panel/mod.rs` に `pub mod end;`)
//! ```ignore
//! #[derive(Clone, Debug, PartialEq, Eq)]
//! pub enum EndPlan {
//!     ClosePane { tty: String },                                  // tmux の行(契約3): その tty のペインを kill-pane
//!     RemoveBackground { id: String },                            // Background の行(契約4): claude rm <id>
//!     RemoveBackgroundThenClosePane { id: String, pane_pid: i32 },// 要件109 の tmux · Background の行(契約5)
//!     Refuse { text: String },                                    // 終わらせない(契約6)。1 行の理由
//! }
//! pub fn end_plan(row: &AgentRow, sessions: &[ClaudeSession]) -> Option<EndPlan>;
//! pub fn end_plan_for_key(rows: &[AgentRow], key: &str, sessions: &[ClaudeSession]) -> Option<EndPlan>;
//! pub fn cannot_end_message(place: &str) -> String;   // "Running in {place} — it can't be ended here."(U+2014)
//! ```
//! - `Origin::Tmux { tty: Some(空でない) }` → `ClosePane { tty }`。tty が無い・空 → `Refuse { AGENT_PANE_NOT_FOUND_MESSAGE }`
//! - `Origin::Background`・`Origin::BackgroundOutsideTmux` → `background_session_of`(open_plan と同じ引き方)で一覧の Background に当たり、
//!   その `id` が `is_claude_attach_id` を通れば `RemoveBackground { id }`。当たらない・id が無い・形が悪い → `None`(何も起動しない)
//! - `Origin::TmuxBackground { background_id, pane_pid, .. }` → `claude_attach_check(background_id, Some(sessions))` を通れば
//!   (形が良く、一覧の Background の id) `RemoveBackgroundThenClosePane { id: background_id, pane_pid }`。通らなければ `None`
//! - `Origin::Vellis`・`Origin::App`・`Origin::Other` → `Refuse { cannot_end_message(<場所の見出し= place_kind().title()>) }`
//! - `end_plan_for_key`: `rows` の中の key の行の `end_plan`。無い key → `None`
//!
//! ### 2. 計画を動かす(同じファイル)
//! ```ignore
//! pub trait EndRunner {
//!     fn claude_rm(&self, id: &str) -> Result<(), String>;          // Err = 1 行の理由
//!     fn kill_pane_of_tty(&self, tty: &str) -> Result<bool, String>;  // Ok(false) = その tty のペインが無い
//!     fn kill_pane_of_pid(&self, pane_pid: i32) -> Result<bool, String>; // Ok(false) = その pid のペインが無い
//! }
//! pub fn run_end_plan(plan: &EndPlan, runner: &dyn EndRunner) -> AgentEndAnswer;  // (`&impl EndRunner` でもよい)
//! #[derive(Clone, Debug, PartialEq, Eq, Serialize)] #[serde(tag = "action", rename_all = "snake_case")]
//! pub enum AgentEndAnswer { Ended, Notice { text: String }, Nothing }
//! pub struct LocalEndRunner<'a> { pub tmux: Option<&'a TmuxClient>, pub claude: Option<&'a Path>, pub path_env: Option<&'a str>, pub timeout: Duration }
//! impl EndRunner for LocalEndRunner<'_> { … }   // tmux が無い → Err(TMUX_NOT_INSTALLED_MESSAGE)・claude が無い → Err(CLAUDE_NOT_FOUND_MESSAGE)
//! pub fn end_session_allowed(label: &str) -> bool; // Agents の窓(is_agents_window)か文書の窓(terminal_allowed)
//! ```
//! - `ClosePane` → `kill_pane_of_tty` だけ。Ok(true) → `Ended`・Ok(false) → `Notice { AGENT_PANE_NOT_FOUND_MESSAGE }`・Err → `Notice { 最初の空でない行 }`
//! - `RemoveBackground` → id が `is_claude_attach_id` を通らなければ何も呼ばず `Nothing`。`claude_rm` だけ。Ok → `Ended`・Err → `Notice { 最初の行 }`
//! - `RemoveBackgroundThenClosePane` → id の形が悪ければ何も呼ばず `Nothing`。先に `claude_rm`。Err なら `Notice` で、ペインは閉じない(kill を呼ばない)。
//!   Ok なら `kill_pane_of_pid(pane_pid)`。Ok(true)・Ok(false)(Background を消したらペインも閉じていた)→ `Ended`・Err → `Notice`
//! - `Refuse { text }` → 何も呼ばず `Notice { text }`
//!
//! ### 3. tmux(`src-tauri/src/tmux/mod.rs`)— kill-session は使わない
//! - `pub fn kill_pane_args(pane_id: &str) -> Option<Vec<String>>` = `["kill-pane", "-t", pane_id]`。`%` と数字だけ(`is_tmux_pane_id`)、ほかは `None`
//! - `TmuxClient::kill_pane_of_tty(&self, tty: &str) -> Result<bool, String>`: `list_pane_ttys` と `pane_for_tty`(`ttys012` も `/dev/ttys012` も)で
//!   ペインを引き、`kill_pane_args` で閉じる。引けない・サーバーが無い → `Ok(false)`(何もしない)
//! - `TmuxClient::kill_pane_of_pid(&self, pane_pid: i32) -> Result<bool, String>`: `list-panes -a` でペインの pid → ペインの id を引いて閉じる。
//!   引けない・サーバーが無い → `Ok(false)`
//! - ペインが 1 つのセッションは tmux がセッションごと消す(tmux の振る舞い)。2 つ以上ならほかのペインとセッションは残る
//!
//! ### 4. `claude rm`(`src-tauri/src/agents/claude_cli.rs`。プロセスを起こしてよいのはここ=acceptance_req94_safety.rs・acceptance_req102.rs)
//! - `pub fn claude_rm_args(id: &str) -> Option<Vec<String>>` = `["rm", id]`。id は `is_claude_attach_id` を通るものだけ(ほか → `None`)。
//!   `--discard-unpushed`・`--force-remove-worktree` は決して含めない(src-tauri/src のどこにもこの 2 つの文字列を書かない)
//! - `pub const CLAUDE_RM_TIMEOUT: Duration`(5 秒以上 120 秒以下)
//! - `pub fn run_claude_rm(program: &Path, id: &str, path_env: Option<&str>, timeout: Duration) -> Result<(), String>`:
//!   シェルを通さず `claude_rm_args` で起こす(形の悪い id は起こさずに Err)。stdin は閉じる(問い返しで止まらない)・`timeout` を過ぎたら
//!   プロセスのグループごと止めて Err(1 行)。終了コード 0 → Ok。0 でない → stderr の最初の空でない行(前後の空白を取る)、stderr が空なら
//!   stdout の最初の空でない行、どちらも空なら終了コードを書いた 1 行。見つからない → `Err(CLAUDE_NOT_FOUND_MESSAGE)`
//!   (既存の `run_with_timeout` を使ってよい)
//!
//! ### 5. command(新しいファイル `src-tauri/src/commands/agent_end.rs`。`commands/mod.rs` に `pub mod agent_end;`)
//! - `#[tauri::command] pub async fn agents_end_session(key: String, window: Window, …) -> Result<AgentEndAnswer, String>`。
//!   ページから受けるのは `key: String` だけ(契約3)。このファイルの command はこの 1 つ
//! - 最初に `end_session_allowed(` で呼び出し元を確かめる(Agents の窓と文書の窓。ほかは Err)
//! - Agents の窓(`is_agents_window(`)→ This Mac の行(`local_rows(`)。文書の窓 → `window_root(` が手元の root ならそのパネルの行(`panel_rows(`)、
//!   ssh の root・root が無い → `AgentEndAnswer::Nothing`(ステージ2。何も起動しない。`run_remote(` を呼ばない)。`remote:` の key は
//!   This Mac の行に無いので `Nothing`
//! - 一覧は最新(`.snapshot(` か `last_published`)・`sessions()` は `AgentsState` の最後の一覧。`end_plan_for_key(` → `LocalEndRunner` で
//!   `run_end_plan(`(blocking のスレッドで)。そのあと `.wake(` と `publish(` で一覧を取り直す(終わらせた・失敗したどちらも)
//! - `kill_session`・`kill-session`・`.end_session(` を使わない。`Command::new(` を使わない(tmux は TmuxClient、claude は run_claude_rm)
//! - gate: `AGENTS_WINDOW_COMMANDS` の `agents_set_remote_hosts` の直後(`agents_open_root` の前)に `"agents_end_session"`
//! - lib.rs: 両方の `generate_handler!` に `commands::agent_end::agents_end_session` を 1 回ずつ、`agent_root_pending` の直後
//!   (webdriver 版は `__test_list_windows` の前)。本数は 98 / 97
//!
//! ## 実装前の見立て(赤の理由)
//! `vellis_lib::agent_panel::end`・`claude_rm_args`・`run_claude_rm`・`kill_pane_args` などが無いのでコンパイルで赤(未実装)。
//!
//! ## 判断の記録(test-writer 2026-12-14)
//! 1. 計画の関数の置き場は `agent_panel/end.rs`、`claude rm` の実行は `agents/claude_cli.rs`。`agent_panel/` は `Command::new(` を持てない
//!    (acceptance_req102.rs の ac102_5)ので、プロセスを起こすのは claude_cli.rs(acceptance_req94_safety.rs が許す所)に置いた
//! 2. command は新しいファイル `commands/agent_end.rs`。`commands/agent_panel.rs` は文書の窓だけ(`caller` = terminal_allowed)で、
//!    command の数 5 を acceptance_req106.rs・acceptance_req108b.rs・acceptance_req109a.rs が固定しているため
//! 3. 一覧の Background に無い・id の形が悪い行は `None`(= `nothing` の答え)。open_plan の Background と同じ扱い
//! 4. tmux · Background の行で、`claude rm` のあとペインがもう無い(Background を消したらペインの `claude attach` も終わって閉じた)ときは
//!    `Ended`(Background は消えている)。ClosePane でペインが無いときは契約7 の 1 行
//! 5. Vellis の行(Vellis のふつうのタブ)も tmux の外の対話なので終わらせない(起案時判断 (c))。理由は場所の見出しを入れた 1 行
//! 6. tmux が無い環境で飛ばす作法は、既存のテスト(acceptance_req102b.rs・acceptance_req109a.rs)に合わせて飛ばさない(tmux はこの Mac と
//!    CI の runner に入っている前提で `expect`)
//!
//! ## 仕上げの直し(test-writer 2026-12-14。/code-review・/verify の指摘をオーケストレーターが決めたもの。implementer はこれに従う)
//! 1. (code-review 指摘1)`Origin::TmuxBackground` に、結び付けたクライアントの種類を持たせる(`src-tauri/src/agents/table.rs`):
//!    ```ignore
//!    #[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)] #[serde(rename_all = "snake_case")]
//!    pub enum PaneClient { Attach, AgentView }   // `claude attach <id>` のペイン / `claude agents` のペイン(題名で結び付く)
//!    Origin::TmuxBackground { tty, session, background_id, pane_pid, #[serde(skip_serializing_if = <Attach のとき>)] client: PaneClient }
//!    ```
//!    - JSON: `Attach` の行は今までどおり `{place, tty, session, background_id, pane_pid}`(`client` の鍵を出さない)。`AgentView` の行だけ
//!      `"client": "agent_view"` を足す(画面が確かめのシートの文を分けるため。ほかの鍵・`place`・行の key は変えない)
//!    - `attach_background_clients` は、`claude attach <id>` で結び付けた行を `Attach`、`claude agents` の題名で結び付けた行を `AgentView` にする
//!      (同じ Background に両方が付いているときは今までどおり `claude attach` が先=`Attach`)
//!    - `end_plan`: `client: Attach` → 今までどおり `RemoveBackgroundThenClosePane { id, pane_pid }`。`client: AgentView` → `RemoveBackground { id }`
//!      (`claude rm` だけ。ほかの Background も映している `claude agents` のペインは閉じない=契約5 の「付いていたペイン」は `claude attach` のペイン)
//! 2. (code-review 指摘2)`CLAUDE_RM_TIMEOUT` = 120 秒。時間切れの 1 行は、途中まで消えたかもしれないと分かる文
//!    (例 "`claude rm <id>` did not finish in time; the session may be partly removed."。テストは `did not finish in time`・`partly removed`・id を見る)
//! 4. (code-review 指摘4)tmux の行のペインを閉じる直前に、行の pid がまだ生きていて、その tty が行の tty と同じかを確かめる:
//!    - `EndPlan::ClosePane { tty: String, pid: i32 }`(行の pid)。tmux の行に pid が無い → `Refuse { AGENT_PANE_NOT_FOUND_MESSAGE }`
//!    - `EndRunner` に `fn tty_of_pid(&self, pid: i32) -> Option<String>;`(生きているプロセスの tty= `ttysNNN`。生きていない・tty が無い → `None`)。
//!      `LocalEndRunner` は `crate::agents::process::tty_of` で答える
//!    - `run_end_plan` の `ClosePane`: 先に `tty_of_pid(pid)`。`None` か、行の tty と違う(`/dev/` の有無は同じとみなす)→ 何も閉じずに
//!      `Notice { AGENT_PANE_NOT_FOUND_MESSAGE }`。同じときだけ `kill_pane_of_tty(tty)`(その後は今までどおり)
//! 6. (/verify 気づき(a))Other の行の理由は `pub const CANNOT_END_OTHER_MESSAGE: &str =
//!    "Running outside tmux in another app's terminal \u{2014} it can't be ended here.";`(`agent_panel::end`)。`end_plan` は Other の行に
//!    `Refuse { CANNOT_END_OTHER_MESSAGE }`。App(iTerm など)・Vellis の行は今までどおり `cannot_end_message(<場所の見出し>)`。
//!    画面の `CANNOT_END_OTHER_MESSAGE`(agent-end.ts)と 1 字まで同じ(vitest が Rust のソースから読んで照らす)
//! (3・5 は画面の側だけ= vitest)
//!
//! ### 仕上げで変えたこのファイルの期待(この要件で足したテスト。前 → 後)
//! - `EndPlan::ClosePane { tty }` → `{ tty, pid }`。`tmux_row` の行に pid 5101 を持たせた(tmux の行は ps の pid から作られる)。
//!   偽の実行役の呼び出しの記録の先頭に `tty-of <pid>` が入る
//! - Other の行: `Refuse { cannot_end_message("Other") }`("Running in Other — …")→ `Refuse { CANNOT_END_OTHER_MESSAGE }`。
//!   `cannot_end_message` の場所の見出しの確かめから "Other" を外した
//! - 実際の tmux で tmux の行を終わらせるテスト: 行の pid をそのペインのシェルの pid にした(確かめが通る行)
//! - tmux が無いときの 1 行のテスト: ClosePane の pid を、試験用の tmux のペインのシェル(tty が行と同じ)にした(確かめを通ってから
//!   tmux が無いと分かる。期待の 1 行= TMUX_NOT_INSTALLED_MESSAGE は同じ)
//! - `CLAUDE_RM_TIMEOUT` は 5〜120 秒 → ちょうど 120 秒。時間切れの 1 行に要点を足した
//! - `tmux_background_row` は `client: PaneClient::Attach` の行(期待は変えない)
//!
//! ## 仕上げ 2 回目の直し(test-writer 2026-12-14。/code-review 2 回目の指摘 A をオーケストレーターが決めたもの。implementer はこれに従う)
//! A. (中)`tmux: <名前> · Background` の行(`PaneClient::Attach` = `EndPlan::RemoveBackgroundThenClosePane { id, pane_pid }`)は、
//!    `claude rm` の**前**に、そのペイン(`pane_pid`)に今も `claude attach <id>` のクライアントがいるかを確かめる(利用者が `claude attach` を
//!    抜けて同じシェルで vim などを始めたあと、次の読みの前に End Session を選ぶと、そのペインごと閉じてしまうのを防ぐ)。
//!    - `EndRunner` に足す: `fn pane_runs_attach(&self, pane_pid: i32, id: &str) -> bool;`
//!      (`pane_pid` 自身か、その子孫のプロセスに、`claude attach <id>` のクライアントがいる= 要件109 のクライアントの見分け方:
//!      `ProcessFacts::is_claude()`・argv[0] の次の語が `attach`・その次の語が `id` と**ちょうど同じ**。親が claude のものは数えない、でよい)
//!    - `LocalEndRunner::pane_runs_attach`: この Mac のプロセス(`process::all_pids`・`process::facts_of`)を読むだけで答える。tmux は使わない
//!      (tmux が無い runner でも答える)。プロセスを起こさない(`Command::new(` を使わない)
//!    - `run_end_plan` の `RemoveBackgroundThenClosePane`: id の形が悪い → 今までどおり何も呼ばず `Nothing`。次に `pane_runs_attach(pane_pid, id)`。
//!      `false` → **何も消さず(`claude_rm` も `kill_pane_of_pid` も呼ばず)** `Notice { AGENT_PANE_NOT_FOUND_MESSAGE }`。
//!      `true` → 今までどおり `claude_rm` → (Ok なら)`kill_pane_of_pid`
//!    - `RemoveBackground`(Background の行・`claude agents` のペインの行=AgentView)は変えない(確かめを呼ばない。`claude rm` だけ)
//!
//! ### 仕上げ 2 回目で変えたこのファイルの期待(この要件で足したテスト。前 → 後。区分=仕様の変更に合わせる。根拠= 契約5・オーケストレーターの決定 A)
//! - 偽の実行役 `Recorder` に `pane_runs_attach`(記録= `attached? <pane_pid> <id>`。答え= `attached`、既定 true)を足した
//! - `RemoveBackgroundThenClosePane` の呼び出しの記録: `["rm 425a3d69", "kill-pane pid 4201"]` → 先頭に `attached? 4201 425a3d69`
//!   (ac110_5_the_background_is_removed_before_its_pane_is_closed・ac110_5_when_the_background_is_not_removed_its_pane_stays・
//!   ac110_5_a_pane_already_closed_after_the_remove_is_still_ended・ac110_5_ending_a_row_tied_by_a_claude_agents_pane_runs_claude_rm_and_closes_no_pane の後半)
//! - 実際の tmux で `claude rm` のあとにペインを閉じるテスト(ac110_5_on_a_real_server_the_pane_closes_only_after_claude_rm_succeeds): ペインが
//!   シェルだけ → ペインの中で偽の `claude attach 425a3d69`(/bin/cat を `claude` の名前で写したもの)を動かす(期待は同じ)
//! - claude が無いときの 1 行(ac110_7_without_tmux_or_claude_the_answer_is_one_line)の `RemoveBackgroundThenClosePane`: `pane_pid` 4201(何も
//!   動いていない)・tmux 無し → 偽の `claude attach 425a3d69` が動く試験用の tmux のペイン・tmux あり(確かめを通ってから claude が無いと分かる。
//!   期待の 1 行= CLAUDE_NOT_FOUND_MESSAGE は同じ。ペインは閉じない、を足した)
//!
//! ### 仕上げ 3 回目で変えたこのファイルの期待(この要件で足したテスト。前 → 後。区分=仕様の変更に合わせる。根拠= 契約4・7・
//! オーケストレーターの決定〔終わらせている途中の的を Rust の 1 つの集まりで持つ〕。新しい期待は acceptance_req110c.rs)
//! - ac110_3_the_command_checks_the_window_and_looks_the_row_up_again: command が計画を動かす呼び出し `run_end_plan(` →
//!   `run_end_plan_once(`(的の集まりを通す。`.wake(`・`publish(` がそのあとにあることは同じ)

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use vellis_lib::agent_panel::end::{
    cannot_end_message, end_plan, end_plan_for_key, end_session_allowed, run_end_plan, AgentEndAnswer, EndPlan, EndRunner, LocalEndRunner,
    CANNOT_END_OTHER_MESSAGE,
};
use vellis_lib::agent_panel::{local_rows, AGENT_PANE_NOT_FOUND_MESSAGE};
use vellis_lib::agents::claude_cli::{claude_rm_args, run_claude_rm, ClaudeSession, SessionKind, CLAUDE_RM_TIMEOUT};
use vellis_lib::agents::process::{all_pids, facts_of};
use vellis_lib::agents::table::{all_machines_of, display, AgentRow, AgentsSnapshot, Origin, PaneClient, PlaceKind, RemoteMachine, RowStatus};
use vellis_lib::agents::usage::UsageState;
use vellis_lib::agents::{AGENTS_WINDOW_LABEL, CLAUDE_NOT_FOUND_MESSAGE};
use vellis_lib::commands::gate::{app_command_allowed, AGENTS_WINDOW_COMMANDS};
use vellis_lib::tmux::{kill_pane_args, tmux_clean_env, TmuxClient, TMUX_FALLBACK_PATHS, TMUX_NOT_INSTALLED_MESSAGE};

const WAIT: Duration = Duration::from_secs(10);
const NOW: u64 = 1_796_700_000_000;
const COMMAND: &str = "agents_end_session";
const COMMAND_FILE: &str = "src/commands/agent_end.rs";
const END_FILE: &str = "src/agent_panel/end.rs";

/// Background のセッション(実例= req-110.md の 2026-12-13: `claude rm` で消した 425a3d69)。
const BG_ID: &str = "425a3d69";
const BG_SESSION_ID: &str = "425a3d69-1c2d-4e5f-8a9b-0c1d2e3f4a5b";
const BG_PID: i32 = 45898;
/// tmux の行のエージェントの pid(行の key と同じ)。
const TMUX_PID: i32 = 5101;

// ---------------------------------------------------------------------------
// helpers(ソース走査。acceptance_req102b.rs と同じ読み方)
// ---------------------------------------------------------------------------

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

/// 無いファイルは空文字(=その上のアサートが赤になる)。
fn read_source_or_empty(rel: &str) -> String {
    std::fs::read_to_string(manifest_dir().join(rel)).unwrap_or_default()
}

fn strip_line_comments(src: &str) -> String {
    src.lines()
        .map(|line| {
            let bytes = line.as_bytes();
            let mut i = 0;
            while i + 1 < bytes.len() {
                if bytes[i] == b'/' && bytes[i + 1] == b'/' && (i == 0 || bytes[i - 1] != b':') {
                    return &line[..i];
                }
                i += 1;
            }
            line
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn code_of(rel: &str) -> String {
    strip_line_comments(&read_source_or_empty(rel))
}

/// `src-tauri/src` の下の .rs(コメントの外)。(相対の名前, 中身)。
fn all_sources() -> Vec<(String, String)> {
    fn walk(base: &Path, at: &Path, out: &mut Vec<(String, String)>) {
        let Ok(entries) = std::fs::read_dir(at) else { return };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                walk(base, &path, out);
            } else if path.extension().is_some_and(|e| e == "rs") {
                let rel = path.strip_prefix(base).unwrap().to_string_lossy().into_owned();
                out.push((rel, strip_line_comments(&std::fs::read_to_string(&path).unwrap_or_default())));
            }
        }
    }
    let base = manifest_dir().join("src");
    let mut out = Vec::new();
    walk(&base, &base, &mut out);
    out.sort();
    out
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

fn squash(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace()).collect()
}

fn fn_body(code: &str, name: &str) -> String {
    let paren = format!("fn {name}(");
    let generic = format!("fn {name}<");
    let start = code.find(&paren).or_else(|| code.find(&generic)).unwrap_or_else(|| panic!("source must define `fn {name}`"));
    let params_open = code[start..].find('(').expect("fn must take parameters") + start;
    let params_close = matching_close(code, params_open);
    let open = code[params_close..].find('{').expect("fn must have a body") + params_close;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
}

/// `#[tauri::command]` の直後の `fn <name>(…)` の引数の文字面。
fn command_params(code: &str, name: &str) -> String {
    let needle_fn = format!("fn {name}(");
    let at = code.find(&needle_fn).unwrap_or_else(|| panic!("{COMMAND_FILE} must define `fn {name}(`"));
    let attr = code[..at].rfind("#[tauri::command]").expect("the fn must follow #[tauri::command]");
    assert!(!code[attr..at].contains("fn "), "{name} must be the fn right after its #[tauri::command] attribute");
    let open = at + needle_fn.len() - 1;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
}

/// 引数を (名前, 型) に分ける(`<…>` の中のカンマでは切らない)。
fn param_list(params: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let mut depth = 0i32;
    let mut cur = String::new();
    let push = |cur: &mut String, out: &mut Vec<(String, String)>| {
        let p = cur.trim();
        if !p.is_empty() {
            let (name, ty) = p.split_once(':').unwrap_or((p, ""));
            out.push((name.trim().trim_start_matches("mut ").to_string(), squash(ty)));
        }
        cur.clear();
    };
    for c in params.chars() {
        match c {
            '<' | '(' | '[' => {
                depth += 1;
                cur.push(c);
            }
            '>' | ')' | ']' => {
                depth -= 1;
                cur.push(c);
            }
            ',' if depth == 0 => push(&mut cur, &mut out),
            _ => cur.push(c),
        }
    }
    push(&mut cur, &mut out);
    out
}

/// Tauri が入れる引数(窓・状態・アプリ)を除いた、Web から来る引数(名前, 型)。
fn page_params(params: &str) -> Vec<(String, String)> {
    param_list(params)
        .into_iter()
        .filter(|(_, ty)| !(ty.starts_with("Window") || ty.starts_with("State<") || ty.starts_with("AppHandle") || ty.starts_with("tauri::")))
        .collect()
}

fn generate_handler_lists(code: &str) -> Vec<Vec<String>> {
    let mut out = Vec::new();
    let mut search = 0;
    while let Some(rel) = code[search..].find("generate_handler![") {
        let start = search + rel + "generate_handler!".len();
        let end = matching_close(code, start);
        let names = code[start + 1..end]
            .split(',')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.rsplit("::").next().unwrap_or(s).to_string())
            .collect();
        out.push(names);
        search = end;
    }
    out
}

fn s(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| s.to_string()).collect()
}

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

fn write_script(path: &Path, body: &str) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::write(path, body).expect("write script");
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).expect("chmod 755");
}

fn one_line(text: &str) -> bool {
    !text.trim().is_empty() && !text.contains('\n') && !text.contains('\r')
}

// ---------------------------------------------------------------------------
// helpers(行・セッション)
// ---------------------------------------------------------------------------

fn row(key: &str, origin: Origin) -> AgentRow {
    let status = RowStatus::Idle;
    AgentRow {
        key: key.to_string(),
        kind: "claude",
        origin,
        display: display(&status),
        status,
        name: "fix-tests".to_string(),
        cwd: Some("~/work/vellis".to_string()),
        session_id: None,
        pid: None,
        started_at_ms: None,
        changed_at_ms: NOW,
        msg: None,
        children: Vec::new(),
        active_children: 0,
        usage: None,
        root: None,
    }
}

fn background_session(pid: Option<i32>, id: &str, session_id: &str) -> ClaudeSession {
    ClaudeSession {
        id: Some(id.to_string()),
        session_id: Some(session_id.to_string()),
        pid,
        cwd: Some("/Users/someone/work/vellis".to_string()),
        kind: Some(SessionKind::Background),
        name: Some("fix-tests".to_string()),
        ..Default::default()
    }
}

fn background_row(key: &str, origin: Origin) -> AgentRow {
    let mut r = row(key, origin);
    r.pid = Some(BG_PID);
    r.session_id = Some(BG_SESSION_ID.to_string());
    r
}

fn tmux_row(tty: Option<&str>) -> AgentRow {
    let mut r = row("pid:5101", Origin::Tmux { tty: tty.map(str::to_string), session: Some("vellis-1".to_string()) });
    r.pid = Some(TMUX_PID);
    r
}

/// `claude attach <id>` のペインで結び付いた tmux · Background の行(要件109 契約1)。
fn tmux_background_row(id: &str, pane_pid: i32) -> AgentRow {
    tmux_background_row_by(PaneClient::Attach, id, pane_pid)
}

/// `claude agents` のペイン(題名)で結び付いた tmux · Background の行(要件109 契約2)。
fn tmux_background_view_row(id: &str, pane_pid: i32) -> AgentRow {
    tmux_background_row_by(PaneClient::AgentView, id, pane_pid)
}

fn tmux_background_row_by(client: PaneClient, id: &str, pane_pid: i32) -> AgentRow {
    background_row(
        &format!("pid:{BG_PID}"),
        Origin::TmuxBackground {
            tty: Some("ttys040".to_string()),
            session: "vellis-1".to_string(),
            background_id: id.to_string(),
            pane_pid,
            client,
        },
    )
}

fn close_pane(tty: &str, pid: i32) -> EndPlan {
    EndPlan::ClosePane { tty: tty.to_string(), pid }
}

fn snapshot_of(local: Vec<AgentRow>, remotes: &[RemoteMachine]) -> AgentsSnapshot {
    AgentsSnapshot {
        machines: all_machines_of(local, remotes),
        waiting_count: 0,
        usage: UsageState::default(),
        failure: None,
        stale: false,
        updated_at_ms: None,
        generated_at_ms: 0,
    }
}

/// 形の悪い id(`claude rm` に渡ると option に読まれうる・空白・パス・長すぎ・空)。
fn bad_ids() -> Vec<String> {
    vec![
        "-rf".to_string(),
        "--discard-unpushed".to_string(),
        "a b".to_string(),
        "../x".to_string(),
        "id;rm".to_string(),
        "x".repeat(65),
        String::new(),
    ]
}

// ---------------------------------------------------------------------------
// 偽の実行役(呼ばれた順に書き残す)
// ---------------------------------------------------------------------------

struct Recorder {
    calls: Mutex<Vec<String>>,
    rm: Result<(), String>,
    by_tty: Result<bool, String>,
    by_pid: Result<bool, String>,
    /// `tty_of_pid` の答え(既定= 行の tty と同じ `ttys012`)。
    tty: Option<String>,
    /// 仕上げ 2 回目 A: `pane_runs_attach` の答え(既定= そのペインで今も `claude attach <id>` が動いている)。
    attached: bool,
}

impl Recorder {
    fn new() -> Self {
        Recorder {
            calls: Mutex::new(Vec::new()),
            rm: Ok(()),
            by_tty: Ok(true),
            by_pid: Ok(true),
            tty: Some("ttys012".to_string()),
            attached: true,
        }
    }

    fn calls(&self) -> Vec<String> {
        self.calls.lock().unwrap().clone()
    }
}

impl EndRunner for Recorder {
    fn claude_rm(&self, id: &str) -> Result<(), String> {
        self.calls.lock().unwrap().push(format!("rm {id}"));
        self.rm.clone()
    }

    fn kill_pane_of_tty(&self, tty: &str) -> Result<bool, String> {
        self.calls.lock().unwrap().push(format!("kill-pane tty {tty}"));
        self.by_tty.clone()
    }

    fn kill_pane_of_pid(&self, pane_pid: i32) -> Result<bool, String> {
        self.calls.lock().unwrap().push(format!("kill-pane pid {pane_pid}"));
        self.by_pid.clone()
    }

    fn tty_of_pid(&self, pid: i32) -> Option<String> {
        self.calls.lock().unwrap().push(format!("tty-of {pid}"));
        self.tty.clone()
    }

    fn pane_runs_attach(&self, pane_pid: i32, id: &str) -> bool {
        self.calls.lock().unwrap().push(format!("attached? {pane_pid} {id}"));
        self.attached
    }
}

// ===========================================================================
// AC-110-3 tmux の中の行(計画)
// ===========================================================================

#[test]
fn ac110_3_a_tmux_row_closes_the_pane_of_its_tty() {
    assert_eq!(end_plan(&tmux_row(Some("ttys012")), &[]), Some(close_pane("ttys012", TMUX_PID)));
    // Codex の tmux の行も同じ(場所で決まる)
    let mut codex = tmux_row(Some("ttys013"));
    codex.kind = "codex";
    assert_eq!(end_plan(&codex, &[]), Some(close_pane("ttys013", TMUX_PID)));
}

// 仕上げ(code-review 指摘4): 閉じる前に行の pid とその tty を確かめるので、pid の無い tmux の行は閉じない。
#[test]
fn ac110_3_a_tmux_row_without_its_pid_is_refused_with_the_pane_line() {
    let mut r = tmux_row(Some("ttys012"));
    r.pid = None;
    assert_eq!(
        end_plan(&r, &[]),
        Some(EndPlan::Refuse { text: AGENT_PANE_NOT_FOUND_MESSAGE.to_string() }),
        "the agent's process cannot be checked: nothing is closed"
    );
}

#[test]
fn ac110_3_a_tmux_row_without_its_tty_is_refused_with_the_pane_line() {
    for tty in [None, Some("")] {
        assert_eq!(
            end_plan(&tmux_row(tty), &[]),
            Some(EndPlan::Refuse { text: AGENT_PANE_NOT_FOUND_MESSAGE.to_string() }),
            "tty {tty:?}: the pane cannot be found, nothing is ended"
        );
    }
}

// ===========================================================================
// AC-110-4 Background の行(計画)
// ===========================================================================

#[test]
fn ac110_4_a_background_row_removes_the_id_of_the_agents_list() {
    let sessions = vec![
        background_session(Some(BG_PID), BG_ID, BG_SESSION_ID),
        background_session(None, "a1b2c3d4", "a1b2c3d4-0000-0000-0000-000000000000"),
    ];
    // 行の pid で引く(Background・印の付いた BackgroundOutsideTmux のどちらも)
    for origin in [Origin::Background { tty: None }, Origin::BackgroundOutsideTmux { tty: None }] {
        let r = background_row(&format!("pid:{BG_PID}"), origin.clone());
        assert_eq!(end_plan(&r, &sessions), Some(EndPlan::RemoveBackground { id: BG_ID.to_string() }), "{origin:?}");
    }
    // pid が無ければ session id で引く
    let mut by_session = row("session:a1b2c3d4-0000-0000-0000-000000000000", Origin::Background { tty: None });
    by_session.session_id = Some("a1b2c3d4-0000-0000-0000-000000000000".to_string());
    assert_eq!(end_plan(&by_session, &sessions), Some(EndPlan::RemoveBackground { id: "a1b2c3d4".to_string() }));
}

#[test]
fn ac110_4_a_background_row_not_in_the_list_or_with_an_id_of_another_shape_plans_nothing() {
    let r = background_row(&format!("pid:{BG_PID}"), Origin::Background { tty: None });
    assert_eq!(end_plan(&r, &[]), None, "no list → nothing starts");
    assert_eq!(end_plan(&r, &[background_session(Some(1), BG_ID, "other")]), None, "the list has no session of this row");
    let mut interactive = background_session(Some(BG_PID), BG_ID, BG_SESSION_ID);
    interactive.kind = Some(SessionKind::Interactive);
    assert_eq!(end_plan(&r, &[interactive]), None, "only a background session of the list is removed");
    let mut no_id = background_session(Some(BG_PID), BG_ID, BG_SESSION_ID);
    no_id.id = None;
    assert_eq!(end_plan(&r, &[no_id]), None, "a session without an id");
    for bad in bad_ids() {
        let sessions = vec![background_session(Some(BG_PID), &bad, BG_SESSION_ID)];
        for origin in [Origin::Background { tty: None }, Origin::BackgroundOutsideTmux { tty: None }] {
            let r = background_row(&format!("pid:{BG_PID}"), origin);
            assert_eq!(end_plan(&r, &sessions), None, "id {bad:?} has another shape: nothing starts");
        }
    }
}

// ===========================================================================
// AC-110-5 要件109 の tmux · Background の行(計画)
// ===========================================================================

#[test]
fn ac110_5_a_tmux_background_row_removes_the_background_then_closes_its_pane() {
    let sessions = vec![background_session(Some(BG_PID), BG_ID, BG_SESSION_ID)];
    assert_eq!(
        end_plan(&tmux_background_row(BG_ID, 4201), &sessions),
        Some(EndPlan::RemoveBackgroundThenClosePane { id: BG_ID.to_string(), pane_pid: 4201 })
    );
}

// 仕上げ(code-review 指摘1): `claude agents` のペイン(題名)で結び付いた行は、Background を消すだけ。そのペインはほかの Background も
// 映している一覧の画面なので閉じない(契約5 の「付いていたペイン」は `claude attach` のペイン)。
#[test]
fn ac110_5_a_tmux_background_row_tied_by_a_claude_agents_pane_removes_the_background_only() {
    let sessions = vec![background_session(Some(BG_PID), BG_ID, BG_SESSION_ID)];
    assert_eq!(end_plan(&tmux_background_view_row(BG_ID, 4201), &sessions), Some(EndPlan::RemoveBackground { id: BG_ID.to_string() }));
    // 一覧に無い・形の悪い id は今までどおり何も起動しない
    assert_eq!(end_plan(&tmux_background_view_row(BG_ID, 4201), &[]), None);
    for bad in bad_ids() {
        let sessions = vec![background_session(Some(BG_PID), &bad, BG_SESSION_ID)];
        assert_eq!(end_plan(&tmux_background_view_row(&bad, 4201), &sessions), None, "id {bad:?}: nothing starts");
    }
}

#[test]
fn ac110_5_ending_a_row_tied_by_a_claude_agents_pane_runs_claude_rm_and_closes_no_pane() {
    let sessions = vec![background_session(Some(BG_PID), BG_ID, BG_SESSION_ID)];
    let plan = end_plan(&tmux_background_view_row(BG_ID, 4201), &sessions).expect("a plan");
    let rec = Recorder::new();
    assert_eq!(run_end_plan(&plan, &rec), AgentEndAnswer::Ended);
    assert_eq!(rec.calls(), s(&["rm 425a3d69"]), "no kill-pane: the `claude agents` pane stays");
    // `claude attach` のペインの行は今までどおり、消してから閉じる
    // (仕上げ 2 回目 A: 消す前に、そのペインで今も `claude attach <id>` が動いているかを確かめる)
    let plan = end_plan(&tmux_background_row(BG_ID, 4201), &sessions).expect("a plan");
    let rec = Recorder::new();
    assert_eq!(run_end_plan(&plan, &rec), AgentEndAnswer::Ended);
    assert_eq!(rec.calls(), s(&["attached? 4201 425a3d69", "rm 425a3d69", "kill-pane pid 4201"]));
}

#[test]
fn ac110_5_the_client_of_a_tmux_background_row_is_in_its_json_only_for_a_claude_agents_pane() {
    let attach = tmux_background_row(BG_ID, 4201);
    assert_eq!(
        serde_json::to_value(&attach.origin).unwrap(),
        serde_json::json!({ "place": "tmux", "tty": "ttys040", "session": "vellis-1", "background_id": BG_ID, "pane_pid": 4201 }),
        "the JSON of 要件109 as it was (no `client` key)"
    );
    let view = tmux_background_view_row(BG_ID, 4201);
    assert_eq!(
        serde_json::to_value(&view.origin).unwrap(),
        serde_json::json!({ "place": "tmux", "tty": "ttys040", "session": "vellis-1", "background_id": BG_ID, "pane_pid": 4201, "client": "agent_view" }),
        "only a row tied by a `claude agents` pane says so (the sheet's words differ)"
    );
    // 行の key・場所の組・tty・Background であることは、どちらのクライアントでも同じ
    assert_eq!(attach.key, view.key);
    for r in [&attach, &view] {
        assert_eq!(r.origin.place_kind(), PlaceKind::Tmux);
        assert_eq!(r.origin.tty(), Some("ttys040"));
        assert!(r.origin.is_background_session());
    }
}

#[test]
fn ac110_5_a_tmux_background_row_whose_id_is_not_a_listed_background_plans_nothing() {
    let r = tmux_background_row(BG_ID, 4201);
    assert_eq!(end_plan(&r, &[]), None, "the id is not in the agents list");
    let mut interactive = background_session(Some(BG_PID), BG_ID, BG_SESSION_ID);
    interactive.kind = Some(SessionKind::Interactive);
    assert_eq!(end_plan(&r, &[interactive]), None, "the id is not a background session's");
    for bad in bad_ids() {
        let sessions = vec![background_session(Some(BG_PID), &bad, BG_SESSION_ID)];
        assert_eq!(end_plan(&tmux_background_row(&bad, 4201), &sessions), None, "id {bad:?}: nothing starts");
    }
}

// ===========================================================================
// AC-110-6 tmux の外の対話の行(計画)
// ===========================================================================

#[test]
fn ac110_6_rows_outside_tmux_and_background_are_refused_with_one_line() {
    let cases = [
        (Origin::App { name: "iTerm".to_string(), tty: Some("ttys020".to_string()) }, "iTerm"),
        (Origin::App { name: "Orca".to_string(), tty: Some("ttys021".to_string()) }, "Orca"),
        (Origin::App { name: "Claude".to_string(), tty: None }, "Claude app"),
        (
            Origin::Vellis { session_id: 3, label: "main".to_string(), root_name: "vellis".to_string(), tab_title: "Terminal".to_string() },
            "Vellis",
        ),
    ];
    let sessions = vec![background_session(Some(BG_PID), BG_ID, BG_SESSION_ID)];
    for (origin, place) in cases {
        let mut r = row("pid:7001", origin.clone());
        // Background の一覧と同じ pid でも、場所で決まる(他のアプリのプロセスに触れない)
        r.pid = Some(BG_PID);
        assert_eq!(end_plan(&r, &sessions), Some(EndPlan::Refuse { text: cannot_end_message(place) }), "{origin:?}");
    }
    // 仕上げ(/verify 気づき(a)): Other の行は「Running in Other」ではなく、どこで動いているかが分かる文(契約6)
    let mut other = row("pid:7001", Origin::Other { tty: Some("ttys022".to_string()) });
    other.pid = Some(BG_PID);
    assert_eq!(end_plan(&other, &sessions), Some(EndPlan::Refuse { text: CANNOT_END_OTHER_MESSAGE.to_string() }));
}

#[test]
fn ac110_6_the_refusal_of_an_other_row_says_it_runs_in_another_apps_terminal() {
    assert_eq!(CANNOT_END_OTHER_MESSAGE, "Running outside tmux in another app's terminal \u{2014} it can't be ended here.");
    assert!(one_line(CANNOT_END_OTHER_MESSAGE));
    assert!(!CANNOT_END_OTHER_MESSAGE.contains("Running in Other"));
}

#[test]
fn ac110_6_the_refusal_names_the_place_in_one_english_line() {
    assert_eq!(cannot_end_message("iTerm"), "Running in iTerm \u{2014} it can't be ended here.");
    for place in ["iTerm", "Orca", "Claude app", "Vellis"] {
        let text = cannot_end_message(place);
        assert!(one_line(&text) && text.contains(place), "{text:?}");
    }
}

// ===========================================================================
// 契約3: ページから渡るのは key だけ・行は最新の一覧で引き直す
// ===========================================================================

#[test]
fn ac110_3_the_plan_is_looked_up_by_the_key_in_this_macs_rows_only() {
    let sessions = vec![background_session(Some(BG_PID), BG_ID, BG_SESSION_ID)];
    let local = vec![tmux_row(Some("ttys012")), background_row(&format!("pid:{BG_PID}"), Origin::BackgroundOutsideTmux { tty: None })];
    let mut remote = RemoteMachine::new("mac-mini");
    remote.apply_rows(vec![row("remote:mac-mini:pid:5101", Origin::Tmux { tty: Some("ttys012".to_string()), session: None })], NOW);
    let snapshot = snapshot_of(local, &[remote]);
    let rows = local_rows(&snapshot);
    assert_eq!(end_plan_for_key(&rows, "pid:5101", &sessions), Some(close_pane("ttys012", TMUX_PID)));
    assert_eq!(end_plan_for_key(&rows, &format!("pid:{BG_PID}"), &sessions), Some(EndPlan::RemoveBackground { id: BG_ID.to_string() }));
    assert_eq!(end_plan_for_key(&rows, "remote:mac-mini:pid:5101", &sessions), None, "a remote machine's row is ステージ2: nothing");
    assert_eq!(end_plan_for_key(&rows, "pid:9999", &sessions), None, "a key no longer in the list");
    assert_eq!(end_plan_for_key(&rows, "", &sessions), None);
}

// ===========================================================================
// 計画を動かす(偽の実行役で、呼ばれたものと順序を見る)
// ===========================================================================

#[test]
fn ac110_3_closing_a_tmux_row_calls_kill_pane_of_its_tty_only() {
    let rec = Recorder::new();
    assert_eq!(run_end_plan(&close_pane("ttys012", TMUX_PID), &rec), AgentEndAnswer::Ended);
    assert_eq!(rec.calls(), s(&["tty-of 5101", "kill-pane tty ttys012"]), "the agent is checked first; no claude rm, no other pane");
    // `/dev/` の有無は同じ tty
    let mut dev = Recorder::new();
    dev.tty = Some("/dev/ttys012".to_string());
    assert_eq!(run_end_plan(&close_pane("ttys012", TMUX_PID), &dev), AgentEndAnswer::Ended);
    assert_eq!(dev.calls(), s(&["tty-of 5101", "kill-pane tty ttys012"]));
}

// 仕上げ(code-review 指摘4): エージェントが終わって、その tty が別のペインに使い回されていたら、そのペインを閉じない。
#[test]
fn ac110_7_when_the_agent_is_gone_or_its_tty_is_another_nothing_is_closed() {
    for (what, tty) in [("the agent's process is gone", None), ("the process now has another tty", Some("ttys044".to_string()))] {
        let mut rec = Recorder::new();
        rec.tty = tty;
        assert_eq!(
            run_end_plan(&close_pane("ttys012", TMUX_PID), &rec),
            AgentEndAnswer::Notice { text: AGENT_PANE_NOT_FOUND_MESSAGE.to_string() },
            "{what}"
        );
        assert_eq!(rec.calls(), s(&["tty-of 5101"]), "{what}: no kill-pane");
    }
}

#[test]
fn ac110_7_a_pane_that_is_gone_or_a_tmux_error_is_one_line() {
    let mut gone = Recorder::new();
    gone.by_tty = Ok(false);
    assert_eq!(
        run_end_plan(&close_pane("ttys012", TMUX_PID), &gone),
        AgentEndAnswer::Notice { text: AGENT_PANE_NOT_FOUND_MESSAGE.to_string() }
    );
    let mut failed = Recorder::new();
    failed.by_tty = Err("\nno server running on /private/tmp/tmux-501/default\nsecond line".to_string());
    assert_eq!(
        run_end_plan(&close_pane("ttys012", TMUX_PID), &failed),
        AgentEndAnswer::Notice { text: "no server running on /private/tmp/tmux-501/default".to_string() },
        "the first line that is not empty"
    );
}

#[test]
fn ac110_4_removing_a_background_row_calls_claude_rm_only() {
    let rec = Recorder::new();
    assert_eq!(run_end_plan(&EndPlan::RemoveBackground { id: BG_ID.to_string() }, &rec), AgentEndAnswer::Ended);
    assert_eq!(rec.calls(), s(&["rm 425a3d69"]));
}

#[test]
fn ac110_4_a_refused_claude_rm_answers_its_reason_and_nothing_else_runs() {
    let mut rec = Recorder::new();
    rec.rm = Err("Error: worktree has unpushed commits".to_string());
    assert_eq!(
        run_end_plan(&EndPlan::RemoveBackground { id: BG_ID.to_string() }, &rec),
        AgentEndAnswer::Notice { text: "Error: worktree has unpushed commits".to_string() }
    );
    assert_eq!(rec.calls(), s(&["rm 425a3d69"]), "nothing else is tried (no forced remove)");
}

#[test]
fn ac110_4_an_id_of_another_shape_runs_nothing() {
    for bad in bad_ids() {
        let rec = Recorder::new();
        assert_eq!(run_end_plan(&EndPlan::RemoveBackground { id: bad.clone() }, &rec), AgentEndAnswer::Nothing, "{bad:?}");
        assert_eq!(
            run_end_plan(&EndPlan::RemoveBackgroundThenClosePane { id: bad.clone(), pane_pid: 4201 }, &rec),
            AgentEndAnswer::Nothing,
            "{bad:?}"
        );
        assert!(rec.calls().is_empty(), "id {bad:?}: nothing is called: {:?}", rec.calls());
    }
}

#[test]
fn ac110_5_the_background_is_removed_before_its_pane_is_closed() {
    let rec = Recorder::new();
    let plan = EndPlan::RemoveBackgroundThenClosePane { id: BG_ID.to_string(), pane_pid: 4201 };
    assert_eq!(run_end_plan(&plan, &rec), AgentEndAnswer::Ended);
    assert_eq!(
        rec.calls(),
        s(&["attached? 4201 425a3d69", "rm 425a3d69", "kill-pane pid 4201"]),
        "the pane still runs its claude attach, then claude rm, then the pane of its pid"
    );
}

#[test]
fn ac110_5_when_the_background_is_not_removed_its_pane_stays() {
    let mut rec = Recorder::new();
    rec.rm = Err("Refusing to remove: the worktree has uncommitted changes".to_string());
    let plan = EndPlan::RemoveBackgroundThenClosePane { id: BG_ID.to_string(), pane_pid: 4201 };
    assert_eq!(run_end_plan(&plan, &rec), AgentEndAnswer::Notice { text: "Refusing to remove: the worktree has uncommitted changes".to_string() });
    assert_eq!(rec.calls(), s(&["attached? 4201 425a3d69", "rm 425a3d69"]), "the pane is not closed");
}

#[test]
fn ac110_5_a_pane_already_closed_after_the_remove_is_still_ended() {
    let mut rec = Recorder::new();
    rec.by_pid = Ok(false);
    let plan = EndPlan::RemoveBackgroundThenClosePane { id: BG_ID.to_string(), pane_pid: 4201 };
    assert_eq!(run_end_plan(&plan, &rec), AgentEndAnswer::Ended, "the background is gone; its pane closed with it");
    assert_eq!(rec.calls(), s(&["attached? 4201 425a3d69", "rm 425a3d69", "kill-pane pid 4201"]));
}

// 仕上げ 2 回目 A: 前の読みのあとに利用者が `claude attach` を抜けて、同じシェルで別のもの(vim など)を始めていたら、そのペインはもう
// その Background のペインではない。何も消さず(claude rm もしない)、ペインも閉じず、契約7 の 1 行。
#[test]
fn ac110_5_a_pane_that_no_longer_runs_its_claude_attach_removes_nothing_and_closes_nothing() {
    let mut rec = Recorder::new();
    rec.attached = false;
    let plan = EndPlan::RemoveBackgroundThenClosePane { id: BG_ID.to_string(), pane_pid: 4201 };
    assert_eq!(run_end_plan(&plan, &rec), AgentEndAnswer::Notice { text: AGENT_PANE_NOT_FOUND_MESSAGE.to_string() });
    assert_eq!(rec.calls(), s(&["attached? 4201 425a3d69"]), "neither claude rm nor kill-pane is called");
}

// 仕上げ 2 回目 A: 確かめるのは `claude attach` のペインの行だけ。Background の行・`claude agents` のペインの行(RemoveBackground)は
// ペインを閉じないので、今までどおり claude rm だけ(確かめを呼ばない)。答えが false でも変わらない。
#[test]
fn ac110_5_only_a_row_whose_pane_is_closed_checks_its_claude_attach() {
    let mut rec = Recorder::new();
    rec.attached = false;
    assert_eq!(run_end_plan(&EndPlan::RemoveBackground { id: BG_ID.to_string() }, &rec), AgentEndAnswer::Ended);
    assert_eq!(rec.calls(), s(&["rm 425a3d69"]), "no check for a row whose pane is not closed");
    let rec = Recorder::new();
    assert_eq!(run_end_plan(&close_pane("ttys012", TMUX_PID), &rec), AgentEndAnswer::Ended);
    assert!(
        rec.calls().iter().all(|c| !c.starts_with("attached?")),
        "a tmux row checks its pid and tty, not a claude attach: {:?}",
        rec.calls()
    );
}

#[test]
fn ac110_6_a_refused_row_runs_nothing() {
    let rec = Recorder::new();
    let text = cannot_end_message("iTerm");
    assert_eq!(run_end_plan(&EndPlan::Refuse { text: text.clone() }, &rec), AgentEndAnswer::Notice { text });
    assert!(rec.calls().is_empty(), "nothing is started: {:?}", rec.calls());
}

#[test]
fn ac110_answers_are_tagged_by_action() {
    assert_eq!(serde_json::to_value(AgentEndAnswer::Ended).unwrap(), serde_json::json!({ "action": "ended" }));
    assert_eq!(
        serde_json::to_value(AgentEndAnswer::Notice { text: "x".to_string() }).unwrap(),
        serde_json::json!({ "action": "notice", "text": "x" })
    );
    assert_eq!(serde_json::to_value(AgentEndAnswer::Nothing).unwrap(), serde_json::json!({ "action": "nothing" }));
}

// ===========================================================================
// AC-110-4 claude rm(偽の claude を本当に起こす)
// ===========================================================================

#[test]
fn ac110_4_the_arguments_of_claude_rm_are_rm_and_the_id_only() {
    assert_eq!(claude_rm_args(BG_ID), Some(s(&["rm", BG_ID])));
    assert_eq!(claude_rm_args("d14cba8b-6336_x"), Some(s(&["rm", "d14cba8b-6336_x"])));
    for bad in bad_ids() {
        assert_eq!(claude_rm_args(&bad), None, "{bad:?}");
    }
    // 仕上げ(code-review 指摘2): worktree を消すのに時間がかかっても途中で止めないよう、許す範囲の上端
    assert_eq!(CLAUDE_RM_TIMEOUT, Duration::from_secs(120), "{CLAUDE_RM_TIMEOUT:?}");
}

#[test]
fn ac110_4_never_discards_changes_or_forces_a_worktree_out() {
    for (rel, code) in all_sources() {
        for flag in ["--discard-unpushed", "--force-remove-worktree", "discard-unpushed", "force-remove-worktree"] {
            assert!(!code.contains(flag), "src/{rel}: must not contain {flag:?} (起案時判断 (f))");
        }
    }
}

/// 偽の `claude`: 受けた引数を 1 行ずつ `args` に、stdin が閉じていたかを `stdin` に書き、`tail` を続ける。
struct FakeClaude {
    dir: tempfile::TempDir,
    program: PathBuf,
}

impl FakeClaude {
    fn new(tail: &str) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().canonicalize().unwrap();
        let args = sh_quote(&base.join("args").to_string_lossy());
        let stdin = sh_quote(&base.join("stdin").to_string_lossy());
        let program = base.join("claude");
        write_script(
            &program,
            &format!(
                "#!/bin/sh\n: > {args}\nfor a in \"$@\"; do printf '%s\\n' \"$a\" >> {args}; done\n\
                 if IFS= read -r line; then echo data > {stdin}; else echo eof > {stdin}; fi\n{tail}\n"
            ),
        );
        FakeClaude { dir, program }
    }

    fn base(&self) -> PathBuf {
        self.dir.path().canonicalize().unwrap()
    }

    fn args(&self) -> Option<Vec<String>> {
        std::fs::read_to_string(self.base().join("args")).ok().map(|t| t.lines().map(str::to_string).collect())
    }

    fn stdin(&self) -> Option<String> {
        std::fs::read_to_string(self.base().join("stdin")).ok().map(|t| t.trim().to_string())
    }
}

#[test]
fn ac110_4_claude_rm_runs_with_exactly_rm_and_the_id_and_a_closed_stdin() {
    let fake = FakeClaude::new("echo 'Removed 425a3d69'\nexit 0");
    let started = Instant::now();
    assert_eq!(run_claude_rm(&fake.program, BG_ID, None, Duration::from_secs(10)), Ok(()));
    assert!(started.elapsed() < Duration::from_secs(8), "it does not wait for an answer on stdin");
    assert_eq!(fake.args(), Some(s(&["rm", BG_ID])), "exactly `claude rm <id>`: no other option");
    assert_eq!(fake.stdin().as_deref(), Some("eof"), "stdin is closed: a question is never waited for");
}

#[test]
fn ac110_4_a_refusal_of_claude_rm_is_its_first_line_and_nothing_else_is_tried() {
    let fake = FakeClaude::new(
        "printf '\\n  Error: worktree /tmp/wt has unpushed commits  \\nPass a flag to remove anyway\\n' >&2\nprintf 'ignored stdout\\n'\nexit 1",
    );
    assert_eq!(run_claude_rm(&fake.program, BG_ID, None, Duration::from_secs(10)), Err("Error: worktree /tmp/wt has unpushed commits".to_string()));
    assert_eq!(fake.args(), Some(s(&["rm", BG_ID])), "run once, with no forcing option");
}

#[test]
fn ac110_4_without_stderr_the_first_line_of_stdout_is_the_reason() {
    let fake = FakeClaude::new("printf '\\n\\n  Session 425a3d69 not found\\nmore\\n'\nexit 2");
    assert_eq!(run_claude_rm(&fake.program, BG_ID, None, Duration::from_secs(10)), Err("Session 425a3d69 not found".to_string()));
}

#[test]
fn ac110_4_a_silent_failure_is_still_one_line() {
    let fake = FakeClaude::new("exit 3");
    let err = run_claude_rm(&fake.program, BG_ID, None, Duration::from_secs(10)).expect_err("a non-zero exit is a failure");
    assert!(one_line(&err), "{err:?}");
}

#[test]
fn ac110_7_claude_not_found_is_one_line() {
    let dir = tempfile::tempdir().unwrap();
    let missing = dir.path().join("no-such-claude");
    assert_eq!(run_claude_rm(&missing, BG_ID, None, Duration::from_secs(5)), Err(CLAUDE_NOT_FOUND_MESSAGE.to_string()));
}

/// 動いているプロセスのうち、コマンドの行に `marker` を含むものの pid(`ps` の行を読むだけ。何も止めない)。
fn processes_with(marker: &str) -> Vec<i32> {
    let out = Command::new("/bin/ps").args(["-axww", "-o", "pid=,command="]).output().expect("ps runs");
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter(|line| line.contains(marker))
        .filter_map(|line| line.split_whitespace().next()?.parse().ok())
        .collect()
}

// 2026-12-14 周回2 で直した(期待を変えない整理。理由= 公式の実行で負荷の下、500 ms の上限で偽の claude のシェルが pid を書く前に
// 止められ、pid のファイルを読めずに panic した。単独では 5/5 緑): 上限を 3 秒にしてシェルが起きる間をとり、経過の上限はゆるく取る。
// 確かめる中身は変えない(上限で止まる・1 行・偽の claude が残らない)。残らないことは、pid のファイル(書けたとき)に加えて、
// 偽の claude のパスと、このテストだけの sleep の引数でプロセスの一覧を見て確かめる(pid を書く前に止められても見落とさない)。
// 足した確かめ: 上限より前には返らない(待たずに失敗にしていない)。
#[test]
fn ac110_4_claude_rm_that_hangs_is_stopped_at_the_time_limit() {
    const LIMIT: Duration = Duration::from_secs(3);
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path().canonicalize().unwrap();
    let pidfile = base.join("pid");
    let program = base.join("claude");
    // このテストだけの sleep の秒数(600.<この試験の pid と時刻>)。`exec` の後は、この引数でだけ見分けられる。
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().subsec_nanos();
    let sleep_arg = format!("600.{}{:09}", std::process::id(), nanos);
    // pid は一時のファイルに書いてから名前を変える(書きかけを読まない)。
    let tmp = base.join("pid.tmp");
    write_script(
        &program,
        &format!(
            "#!/bin/sh\necho $$ > {tmp} && mv {tmp} {pid}\nexec /bin/sleep {arg}\n",
            tmp = sh_quote(&tmp.to_string_lossy()),
            pid = sh_quote(&pidfile.to_string_lossy()),
            arg = sleep_arg
        ),
    );
    let program_text = program.to_string_lossy().into_owned();

    let started = Instant::now();
    let err = run_claude_rm(&program, BG_ID, None, LIMIT).expect_err("past the limit it is a failure");
    let elapsed = started.elapsed();
    assert!(elapsed >= LIMIT.mul_f32(0.9), "it waits for the limit before it gives up: {elapsed:?}");
    assert!(elapsed < LIMIT + Duration::from_secs(12), "it returns soon after the limit: {elapsed:?}");
    assert!(one_line(&err), "{err:?}");
    // 仕上げ(code-review 指摘2): 止めた `claude rm` は途中まで消したかもしれない。そう分かる 1 行にする
    assert!(err.contains("did not finish in time"), "the line says it did not finish: {err:?}");
    assert!(err.contains("partly removed"), "the line says the session may be partly removed: {err:?}");
    assert!(err.contains(BG_ID), "the line names the id: {err:?}");

    // 偽の claude(シェルのとき=パス、exec の後= sleep の引数)が一覧から消える。
    assert!(
        wait_until(WAIT, || processes_with(&program_text).is_empty() && processes_with(&sleep_arg).is_empty()),
        "the stopped claude rm is not left running: {:?} {:?}",
        processes_with(&program_text),
        processes_with(&sleep_arg)
    );
    // pid を書けていたら(負荷が軽いとき)、その pid も無い。
    if let Ok(text) = std::fs::read_to_string(&pidfile) {
        let pid: i32 = text.trim().parse().expect("the fake wrote a whole pid (written then renamed)");
        // SAFETY: kill(pid, 0) only asks whether the process is there.
        assert!(wait_until(WAIT, || unsafe { libc::kill(pid, 0) } != 0), "the stopped claude rm is not left running (pid {pid})");
    }
}

#[test]
fn ac110_4_an_id_of_another_shape_starts_no_process() {
    let fake = FakeClaude::new("exit 0");
    for bad in bad_ids() {
        assert!(run_claude_rm(&fake.program, &bad, None, Duration::from_secs(5)).is_err(), "{bad:?}");
    }
    assert_eq!(fake.args(), None, "the fake claude never ran");
}

// ===========================================================================
// AC-110-3・5 実際の tmux(試験用の -L のサーバー)
// ===========================================================================

fn tmux_path() -> PathBuf {
    TMUX_FALLBACK_PATHS
        .iter()
        .map(PathBuf::from)
        .find(|p| p.is_file())
        .expect("tmux is installed at /opt/homebrew/bin/tmux or /usr/local/bin/tmux on this Mac and the CI runner")
}

/// 試験用のサーバー(`-L req110a-<pid>-<名前> -f /dev/null`)。シェルは偽のシェル(PATH=/usr/bin:/bin・HOME=一時のフォルダ)。
/// Drop で kill-server と自分のソケットのファイルの削除(既定のサーバーには触れない)。
struct FakeTmux {
    client: TmuxClient,
    socket: String,
    dir: tempfile::TempDir,
}

impl FakeTmux {
    fn start(name: &str) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().canonicalize().unwrap();
        let home = base.join("home");
        std::fs::create_dir_all(&home).unwrap();
        let home_q = sh_quote(&home.to_string_lossy());
        let shell = base.join("fake-shell");
        write_script(
            &shell,
            &format!(
                "#!/bin/sh\nif [ \"$1\" = \"-c\" ]; then exec /usr/bin/env -i PATH=/usr/bin:/bin HOME={home_q} TERM=\"${{TERM:-xterm-256color}}\" /bin/sh -c \"$2\"; fi\n\
                 exec /usr/bin/env -i PATH=/usr/bin:/bin HOME={home_q} TERM=\"${{TERM:-xterm-256color}}\" PS1='$ ' /bin/sh -i\n"
            ),
        );
        let socket = format!("req110a-{}-{}", std::process::id(), name);
        let client = TmuxClient::new(tmux_path(), Some(socket.clone()));
        let me = Self { client, socket, dir };
        let shell_s = shell.to_string_lossy().into_owned();
        me.raw(&["start-server", ";", "set-option", "-g", "default-shell", &shell_s, ";", "new-session", "-d", "-s", "boot"]);
        me
    }

    fn base(&self) -> PathBuf {
        self.dir.path().canonicalize().unwrap()
    }

    /// このサーバーにだけ tmux を直に送る(試験の用意と観察だけに使う)。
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

    fn session_names(&self) -> BTreeSet<String> {
        self.client.list_sessions().expect("list-sessions").into_iter().map(|s| s.name).collect()
    }

    /// 全ペインの id。
    fn pane_ids(&self) -> BTreeSet<String> {
        self.raw(&["list-panes", "-a", "-F", "#{pane_id}"]).lines().map(str::to_string).collect()
    }

    /// セッション `name` を作り、そのペインの(id, ps と同じ形の tty= `ttysNNN`, pane_pid)。
    fn session_with_pane(&self, name: &str) -> (String, String, i32) {
        let line = self.raw(&["new-session", "-d", "-s", name, "-P", "-F", "#{pane_id} #{pane_tty} #{pane_pid}"]);
        Self::pane_fields(&line)
    }

    /// `target` のウィンドウをもう 1 つのペインに分けて、そのペインの(id, tty, pane_pid)。
    fn split(&self, target: &str) -> (String, String, i32) {
        let line = self.raw(&["split-window", "-d", "-t", target, "-P", "-F", "#{pane_id} #{pane_tty} #{pane_pid}"]);
        Self::pane_fields(&line)
    }

    fn pane_fields(line: &str) -> (String, String, i32) {
        let parts: Vec<&str> = line.split_whitespace().collect();
        let [pane, tty, pid] = parts.as_slice() else { panic!("pane fields: {line:?}") };
        let tty = tty.strip_prefix("/dev/").unwrap_or(tty).to_string();
        (pane.to_string(), tty, pid.parse().expect("a pane pid"))
    }

    /// 仕上げ 2 回目 A: セッション `name` を作り、そのペインのシェルで `command` を動かす。(id, tty, pane_pid)。
    fn session_running(&self, name: &str, command: &str) -> (String, String, i32) {
        let line = self.raw(&["new-session", "-d", "-s", name, "-P", "-F", "#{pane_id} #{pane_tty} #{pane_pid}", command]);
        Self::pane_fields(&line)
    }
}

// ---------------------------------------------------------------------------
// 仕上げ 2 回目 A: ペインの中の偽の `claude attach <id>`
// ---------------------------------------------------------------------------

/// 偽の `claude attach` のクライアント。`/bin/cat` を `claude` の名前で写したもの(`p_comm` も argv[0] の最後も `claude`)を、
/// `attach` という名前の FIFO のあるフォルダで `claude attach <id>` と起こすと、cat は FIFO を開くところで止まり、argv が
/// `<dir>/claude attach <id>` のまま動き続ける(本物の claude・Claude Code のデーモンには触れない)。
/// 写した /bin/cat は、この Mac(macOS 27)では署名し直さないと起動で SIGKILL される(acceptance_req102b.rs の fake_codex と同じ)。
struct FakeAttach {
    dir: tempfile::TempDir,
}

impl FakeAttach {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().canonicalize().unwrap();
        let claude = base.join("claude");
        std::fs::copy("/bin/cat", &claude).expect("copy /bin/cat as claude");
        let signed = Command::new("/usr/bin/codesign").args(["-f", "-s", "-"]).arg(&claude).output().expect("run /usr/bin/codesign");
        assert!(signed.status.success(), "re-signing the copied /bin/cat ad hoc failed: {}", String::from_utf8_lossy(&signed.stderr));
        let fifo = Command::new("/usr/bin/mkfifo").arg(base.join("attach")).output().expect("run /usr/bin/mkfifo");
        assert!(fifo.status.success(), "mkfifo: {}", String::from_utf8_lossy(&fifo.stderr));
        FakeAttach { dir }
    }

    fn base(&self) -> PathBuf {
        self.dir.path().canonicalize().unwrap()
    }

    /// ペインのシェルで動かす行: `claude attach <id>` を子として動かし、それが終わったら同じシェルで `then`(vim などの見立て)を続ける。
    fn line(&self, id: &str, then: &str) -> String {
        let base = self.base();
        format!(
            "cd {} && {} attach {}; {then}",
            sh_quote(&base.to_string_lossy()),
            sh_quote(&base.join("claude").to_string_lossy()),
            sh_quote(id)
        )
    }

    /// `claude attach <id>` を孫として動かす行(ペインのシェル → sh → claude)。
    fn nested_line(&self, id: &str, then: &str) -> String {
        let base = self.base();
        let inner = format!("{} attach {}; :", sh_quote(&base.join("claude").to_string_lossy()), sh_quote(id));
        format!("cd {} && /bin/sh -c {}; {then}", sh_quote(&base.to_string_lossy()), sh_quote(&inner))
    }

    /// 今動いている、このフォルダの偽の claude の pid(argv[0] で見分ける。読むだけ)。
    fn running(&self) -> Vec<i32> {
        let program = self.base().join("claude").to_string_lossy().into_owned();
        all_pids().into_iter().filter(|&pid| facts_of(pid).is_some_and(|f| f.args.first() == Some(&program))).collect()
    }

    /// 偽の claude の 1 つ(`args` が `attach <id>`)の pid。
    fn client_of(&self, id: &str) -> Option<i32> {
        self.running().into_iter().find(|&pid| facts_of(pid).is_some_and(|f| f.args.get(1).map(String::as_str) == Some("attach") && f.args.get(2).map(String::as_str) == Some(id)))
    }
}

impl Drop for FakeAttach {
    fn drop(&mut self) {
        // 試験の外に偽の claude を残さない(自分のフォルダの偽の claude だけを止める)
        for pid in self.running() {
            unsafe {
                libc::kill(pid, libc::SIGKILL);
            }
        }
    }
}

// 仕上げ 2 回目 A: `LocalEndRunner::pane_runs_attach` は、そのペインのプロセス(自身か子孫)に `claude attach <id>`(id がちょうど同じ)が
// いるときだけ true。tmux を使わずプロセスを読むだけ(tmux の無い runner でも同じ答え)。
#[test]
fn ac110_5_on_a_real_server_pane_runs_attach_sees_only_the_claude_attach_of_that_id_under_that_pane() {
    let server = FakeTmux::start("attached");
    let fake = FakeAttach::new();
    let (_, _, pid_a) = server.session_running("vellis-1", &fake.line(BG_ID, "sleep 600"));
    let (_, _, pid_b) = server.session_running("vellis-2", &fake.line("9f8e7d6c", "sleep 600"));
    let (_, _, pid_c) = server.session_with_pane("plain");
    let (_, _, pid_d) = server.session_running("vellis-3", &fake.nested_line("b7c6d5e4", "sleep 600"));
    let claude = FakeClaude::new("exit 0");
    let runner = LocalEndRunner { tmux: Some(&server.client), claude: Some(claude.program.as_path()), path_env: None, timeout: Duration::from_secs(10) };
    let no_tmux = LocalEndRunner { tmux: None, claude: None, path_env: None, timeout: Duration::from_secs(10) };

    assert!(wait_until(WAIT, || runner.pane_runs_attach(pid_a, BG_ID)), "the pane runs claude attach 425a3d69");
    assert!(wait_until(WAIT, || runner.pane_runs_attach(pid_b, "9f8e7d6c")), "the other pane runs claude attach 9f8e7d6c");
    assert!(wait_until(WAIT, || runner.pane_runs_attach(pid_d, "b7c6d5e4")), "a claude attach under a shell of the pane (a grandchild) counts");
    assert!(no_tmux.pane_runs_attach(pid_a, BG_ID), "the processes are read without tmux");

    assert!(!runner.pane_runs_attach(pid_a, "9f8e7d6c"), "another id is not this pane's");
    assert!(!runner.pane_runs_attach(pid_a, "425a3d6"), "the id is the same, not its head");
    assert!(!runner.pane_runs_attach(pid_b, BG_ID), "425a3d69 is attached from another pane, not this one");
    assert!(!runner.pane_runs_attach(pid_c, BG_ID), "a pane with a shell only");
    assert!(!runner.pane_runs_attach(999_999, BG_ID), "no such process");
    assert_eq!(claude.args(), None, "the check runs no claude");

    // 利用者が claude attach を抜け、同じシェルで別のもの(sleep = vim の見立て)を始めた
    let client = fake.client_of(BG_ID).expect("the claude attach of the pane");
    unsafe {
        libc::kill(client, libc::SIGTERM);
    }
    assert!(wait_until(WAIT, || !runner.pane_runs_attach(pid_a, BG_ID)), "the pane no longer runs claude attach 425a3d69");
    assert!(server.session_names().contains("vellis-1"), "test setup: the pane goes on with its shell");
}

// 仕上げ 2 回目 A(指摘の場面): 前の読みでは `claude attach 425a3d69` のペインだったが、利用者がそれを抜けて同じシェルで別のものを
// 始めたあとに End Session を選んだ → 何も消さない(claude rm を起こさない)・そのペインを閉じない・1 行。
#[test]
fn ac110_5_on_a_real_server_a_pane_whose_claude_attach_ended_is_neither_removed_nor_closed() {
    let server = FakeTmux::start("left");
    let fake = FakeAttach::new();
    let (pane, _, pane_pid) = server.session_running("vellis-1", &fake.line(BG_ID, "sleep 600"));
    let claude = FakeClaude::new("exit 0");
    let runner = LocalEndRunner { tmux: Some(&server.client), claude: Some(claude.program.as_path()), path_env: None, timeout: Duration::from_secs(10) };
    let client = {
        let mut found = None;
        assert!(wait_until(WAIT, || { found = fake.client_of(BG_ID); found.is_some() }), "test setup: claude attach runs in the pane");
        found.unwrap()
    };
    unsafe {
        libc::kill(client, libc::SIGTERM);
    }
    assert!(wait_until(WAIT, || fake.client_of(BG_ID).is_none()), "test setup: the claude attach ended");

    let plan = EndPlan::RemoveBackgroundThenClosePane { id: BG_ID.to_string(), pane_pid };
    assert_eq!(run_end_plan(&plan, &runner), AgentEndAnswer::Notice { text: AGENT_PANE_NOT_FOUND_MESSAGE.to_string() });
    assert_eq!(claude.args(), None, "claude rm never ran: the background session stays");
    std::thread::sleep(Duration::from_millis(300));
    assert!(server.pane_ids().contains(&pane), "the pane (now running something else) stays");
    assert!(server.session_names().contains("vellis-1"), "its session stays");
}

impl Drop for FakeTmux {
    fn drop(&mut self) {
        let _ = self.client.kill_server();
        assert!(self.socket.starts_with("req110a-") && self.socket != "default");
        let uid = unsafe { libc::getuid() };
        let base = std::env::var_os("TMUX_TMPDIR").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/tmp"));
        let _ = std::fs::remove_file(base.join(format!("tmux-{uid}")).join(&self.socket));
        if let Ok(private) = Path::new("/private/tmp").join(format!("tmux-{uid}")).join(&self.socket).canonicalize() {
            let _ = std::fs::remove_file(private);
        }
    }
}

// 仕上げ(code-review 指摘4): 実際のプロセスで確かめる。行の pid が別の tty のプロセス・もう無いプロセスなら、行の tty のペインは閉じない。
#[test]
fn ac110_7_on_a_real_server_a_tty_whose_agent_is_not_the_rows_is_not_closed() {
    let server = FakeTmux::start("reuse");
    let (pane_a, tty_a, pid_a) = server.session_with_pane("a");
    let (_, _, pid_b) = server.session_with_pane("b");
    let claude = FakeClaude::new("exit 0");
    let runner = LocalEndRunner { tmux: Some(&server.client), claude: Some(claude.program.as_path()), path_env: None, timeout: Duration::from_secs(10) };

    // 行の pid が、別のペイン(別の tty)のプロセス
    assert_eq!(run_end_plan(&close_pane(&tty_a, pid_b), &runner), AgentEndAnswer::Notice { text: AGENT_PANE_NOT_FOUND_MESSAGE.to_string() });
    // 行の pid のプロセスがもう無い
    let mut gone = Command::new("/usr/bin/true").spawn().expect("spawn true");
    let gone_pid = gone.id() as i32;
    gone.wait().expect("wait true");
    assert_eq!(run_end_plan(&close_pane(&tty_a, gone_pid), &runner), AgentEndAnswer::Notice { text: AGENT_PANE_NOT_FOUND_MESSAGE.to_string() });
    assert!(server.pane_ids().contains(&pane_a), "the pane of that tty stays");
    assert_eq!(server.session_names(), ["a", "b", "boot"].map(String::from).into_iter().collect(), "every session stays");

    // 行の pid がそのペインのプロセス → 閉じる
    assert_eq!(run_end_plan(&close_pane(&tty_a, pid_a), &runner), AgentEndAnswer::Ended);
    assert!(wait_until(WAIT, || !server.pane_ids().contains(&pane_a)), "now the pane is closed");
    assert_eq!(claude.args(), None, "a tmux row never runs claude");
}

#[test]
fn ac110_3_kill_pane_arguments_take_a_pane_id_only() {
    assert_eq!(kill_pane_args("%5"), Some(s(&["kill-pane", "-t", "%5"])));
    assert_eq!(kill_pane_args("%120"), Some(s(&["kill-pane", "-t", "%120"])));
    for bad in ["", "%", "5", "%5a", "$1", "@1", "%5;kill-server", "% 5", "-t", "vellis-1"] {
        assert_eq!(kill_pane_args(bad), None, "{bad:?}");
    }
}

#[test]
fn ac110_3_the_pane_of_a_tty_is_closed_and_a_session_of_one_pane_goes_with_it_on_a_real_server() {
    let server = FakeTmux::start("tty");
    let (_, lone_tty, _) = server.session_with_pane("lone");
    let (pair_pane, pair_tty, _) = server.session_with_pane("pair");
    let (other_pane, _, _) = server.split(&pair_pane);
    assert_eq!(server.session_names(), ["boot", "lone", "pair"].map(String::from).into_iter().collect(), "test setup");

    // ペインが 1 つのセッション: そのペインを閉じると tmux がセッションごと消す
    assert_eq!(server.client.kill_pane_of_tty(&lone_tty), Ok(true));
    assert!(wait_until(WAIT, || !server.session_names().contains("lone")), "the session of one pane is gone");
    // ペインが 2 つのセッション: そのペインだけが閉じ、ほかのペインとセッションは残る
    assert_eq!(server.client.kill_pane_of_tty(&format!("/dev/{pair_tty}")), Ok(true), "the tty with /dev/ finds it too");
    assert!(wait_until(WAIT, || !server.pane_ids().contains(&pair_pane)), "the agent's pane is closed");
    assert!(server.pane_ids().contains(&other_pane), "the other pane stays");
    assert_eq!(server.session_names(), ["boot", "pair"].map(String::from).into_iter().collect(), "the other sessions stay");
}

#[test]
fn ac110_3_a_tty_without_a_pane_closes_nothing_on_a_real_server() {
    let server = FakeTmux::start("none");
    let before = server.pane_ids();
    assert_eq!(server.client.kill_pane_of_tty("ttys999999"), Ok(false));
    assert_eq!(server.client.kill_pane_of_tty(""), Ok(false));
    assert_eq!(server.client.kill_pane_of_pid(999_999), Ok(false));
    assert_eq!(server.pane_ids(), before, "nothing was closed");
    // サーバーの無いソケット → Ok(false)(誤りにしない)
    let nobody = TmuxClient::new(tmux_path(), Some(format!("req110a-{}-nobody", std::process::id())));
    assert_eq!(nobody.kill_pane_of_tty("ttys012"), Ok(false));
    assert_eq!(nobody.kill_pane_of_pid(4201), Ok(false));
}

#[test]
fn ac110_5_the_pane_of_a_pane_pid_is_closed_on_a_real_server() {
    let server = FakeTmux::start("pid");
    let (pair_pane, _, pair_pid) = server.session_with_pane("pair");
    let (other_pane, _, _) = server.split(&pair_pane);
    assert_eq!(server.client.kill_pane_of_pid(pair_pid), Ok(true));
    assert!(wait_until(WAIT, || !server.pane_ids().contains(&pair_pane)), "the pane of that pid is closed");
    assert!(server.pane_ids().contains(&other_pane) && server.session_names().contains("pair"), "the other pane and its session stay");
}

#[test]
fn ac110_5_on_a_real_server_the_pane_closes_only_after_claude_rm_succeeds() {
    let server = FakeTmux::start("both");
    // 仕上げ 2 回目 A: ペインの中で `claude attach 425a3d69` が動いている(要件109 の行が付いたペイン)
    let attach = FakeAttach::new();
    let (pane, _, pane_pid) = server.session_running("vellis-1", &attach.line(BG_ID, "sleep 600"));
    let (other, _, _) = server.split(&pane);
    assert!(wait_until(WAIT, || attach.client_of(BG_ID).is_some()), "test setup: claude attach runs in the pane");
    let plan = EndPlan::RemoveBackgroundThenClosePane { id: BG_ID.to_string(), pane_pid };

    // claude rm が断る → ペインは閉じない
    let refusing = FakeClaude::new("echo 'Error: worktree has uncommitted changes' >&2\nexit 1");
    let runner = LocalEndRunner { tmux: Some(&server.client), claude: Some(refusing.program.as_path()), path_env: None, timeout: Duration::from_secs(10) };
    assert_eq!(run_end_plan(&plan, &runner), AgentEndAnswer::Notice { text: "Error: worktree has uncommitted changes".to_string() });
    assert_eq!(refusing.args(), Some(s(&["rm", BG_ID])));
    assert!(server.pane_ids().contains(&pane), "the pane stays when the background was not removed");

    // claude rm が通る → そのペインだけが閉じる
    let removing = FakeClaude::new("exit 0");
    let runner = LocalEndRunner { tmux: Some(&server.client), claude: Some(removing.program.as_path()), path_env: None, timeout: Duration::from_secs(10) };
    assert_eq!(run_end_plan(&plan, &runner), AgentEndAnswer::Ended);
    assert_eq!(removing.args(), Some(s(&["rm", BG_ID])));
    assert!(wait_until(WAIT, || !server.pane_ids().contains(&pane)), "the pane is closed after the remove");
    assert!(server.pane_ids().contains(&other), "the other pane stays");
}

#[test]
fn ac110_3_on_a_real_server_a_tmux_row_ends_through_the_local_runner() {
    let server = FakeTmux::start("row");
    let (_, tty, pane_pid) = server.session_with_pane("agents");
    let claude = FakeClaude::new("exit 0");
    let runner = LocalEndRunner { tmux: Some(&server.client), claude: Some(claude.program.as_path()), path_env: None, timeout: Duration::from_secs(10) };
    // 行の pid = そのペインで動くプロセス(ここではペインのシェル。tty がペインの tty)
    let mut r = tmux_row(Some(tty.as_str()));
    r.pid = Some(pane_pid);
    let plan = end_plan(&r, &[]).expect("a plan");
    assert_eq!(run_end_plan(&plan, &runner), AgentEndAnswer::Ended);
    assert!(wait_until(WAIT, || !server.session_names().contains("agents")), "its pane (and so its session of one pane) is gone");
    assert!(server.session_names().contains("boot"), "the other session stays");
    assert_eq!(claude.args(), None, "a tmux row never runs claude");
}

#[test]
fn ac110_7_without_tmux_or_claude_the_answer_is_one_line() {
    let fake = FakeClaude::new("exit 0");
    // 行の pid と tty の確かめを通る行(試験用の tmux のペインのシェル)で、tmux が無いときの 1 行を見る
    let server = FakeTmux::start("notmux");
    let (pane, tty, pane_pid) = server.session_with_pane("agents");
    let no_tmux = LocalEndRunner { tmux: None, claude: Some(fake.program.as_path()), path_env: None, timeout: Duration::from_secs(5) };
    assert_eq!(
        run_end_plan(&close_pane(&tty, pane_pid), &no_tmux),
        AgentEndAnswer::Notice { text: TMUX_NOT_INSTALLED_MESSAGE.to_string() }
    );
    assert!(server.pane_ids().contains(&pane), "nothing was closed");
    let no_claude = LocalEndRunner { tmux: None, claude: None, path_env: None, timeout: Duration::from_secs(5) };
    assert_eq!(
        run_end_plan(&EndPlan::RemoveBackground { id: BG_ID.to_string() }, &no_claude),
        AgentEndAnswer::Notice { text: CLAUDE_NOT_FOUND_MESSAGE.to_string() }
    );
    // 仕上げ 2 回目 A: tmux · Background の行は、そのペインで今も claude attach が動いているのを確かめてから claude が無いと分かる
    let attach = FakeAttach::new();
    let (attached_pane, _, attached_pid) = server.session_running("vellis-1", &attach.line(BG_ID, "sleep 600"));
    assert!(wait_until(WAIT, || attach.client_of(BG_ID).is_some()), "test setup: claude attach runs in the pane");
    let no_claude_with_tmux = LocalEndRunner { tmux: Some(&server.client), claude: None, path_env: None, timeout: Duration::from_secs(5) };
    assert_eq!(
        run_end_plan(&EndPlan::RemoveBackgroundThenClosePane { id: BG_ID.to_string(), pane_pid: attached_pid }, &no_claude_with_tmux),
        AgentEndAnswer::Notice { text: CLAUDE_NOT_FOUND_MESSAGE.to_string() }
    );
    assert!(server.pane_ids().contains(&attached_pane), "the pane is not closed when the background was not removed");
    assert_eq!(fake.args(), None);
}

// ===========================================================================
// 配線(走査): command・gate・lib.rs
// ===========================================================================

#[test]
fn ac110_3_the_command_takes_the_rows_key_only() {
    let code = code_of(COMMAND_FILE);
    assert!(!code.is_empty(), "{COMMAND_FILE} exists");
    assert_eq!(code.matches("#[tauri::command]").count(), 1, "{COMMAND_FILE} holds {COMMAND} only");
    let params = command_params(&code, COMMAND);
    assert_eq!(page_params(&params), vec![("key".to_string(), "String".to_string())], "the page sends the row's key only (契約3): {params}");
    assert!(squash(&params).contains("window:Window"), "{COMMAND} takes the calling window: {params}");
    assert!(code.contains("pub async fn agents_end_session("), "an async command (tmux and claude run on a blocking thread)");
    assert!(squash(&code).contains("Result<AgentEndAnswer,String>"), "it answers AgentEndAnswer");
    let mods = code_of("src/commands/mod.rs");
    assert!(mods.contains("pub mod agent_end;"), "commands/mod.rs declares agent_end");
    assert!(code_of("src/agent_panel/mod.rs").contains("pub mod end;"), "agent_panel/mod.rs declares end");
}

#[test]
fn ac110_3_the_command_checks_the_window_and_looks_the_row_up_again() {
    let code = code_of(COMMAND_FILE);
    let body = fn_body(&code, COMMAND);
    let gate = body.find("end_session_allowed(").unwrap_or_else(|| panic!("{COMMAND} checks the caller with end_session_allowed: {body}"));
    let plan = body.find("end_plan_for_key(").unwrap_or_else(|| panic!("{COMMAND} plans by the key in the latest rows: {body}"));
    assert!(gate < plan, "the caller is checked before anything is looked up");
    assert!(body.contains("is_agents_window("), "the Agents window is told apart: {body}");
    assert!(body.contains("local_rows("), "the Agents window ends This Mac's rows only: {body}");
    // 要件111 で改めた(2026-12-18・仕様の変更に合わせる。根拠= req-111.md 契約6・14・(h)): 文書の窓も、Sessions のパネルの Show All で
    // 出た行を終わらせられるよう、この Mac の行(`local_rows(`)で引く(ssh の root の窓は今のまま何もしない)。前の期待= 文書の窓は
    // `panel_rows(`(root の範囲)。
    // (「今のまま何もしない」はステージ1 の間。ステージ2 の ssh の root の窓は、その窓のマシンで終わらせる=acceptance_req110e.rs・
    // acceptance_req111c.rs の p1_end_session_of_an_ssh_root_ends_the_row_found_by_key。下のアサートの期待は変えず、文言だけ改めた)
    assert!(body.contains("window_root(") && !body.contains("panel_rows("), "a document window ends This Mac's rows too (a row shown by Show All): {body}");
    assert!(body.contains("Root::Remote") || code.contains("Root::Remote"), "an ssh root's window is told apart (ステージ2: ended on its machine)");
    assert!(body.contains(".sessions()"), "the id comes from the last agents list: {body}");
    // 仕上げ 3 回目: 計画は、終わらせている途中の的の集まりを通して 1 本ずつ動かす(acceptance_req110c.rs)
    let run = body.find("run_end_plan_once(").unwrap_or_else(|| panic!("{COMMAND} runs the plan (once per target): {body}"));
    assert!(body.contains("LocalEndRunner"), "… with the local runner: {body}");
    assert!(body.contains("blocking(") || body.contains("spawn_blocking("), "tmux and claude run on a blocking thread: {body}");
    let wake = body[run..].find(".wake(").map(|i| i + run);
    let publish = body[run..].find("publish(").map(|i| i + run);
    assert!(wake.is_some() && publish.is_some(), "after running, the list is read again and sent (契約3・7): {body}");
}

#[test]
fn ac110_3_nothing_ends_a_whole_session_or_runs_a_process_of_its_own() {
    for rel in [COMMAND_FILE, END_FILE] {
        let code = code_of(rel);
        assert!(!code.is_empty(), "{rel} exists");
        for needle in ["kill_session", "kill-session", ".end_session(", "kill_server", "kill-server", "Command::new(", "process::Command"] {
            assert!(!code.contains(needle), "{rel}: must not contain {needle:?}");
        }
    }
    // ステージ2(2026-12-19・区分=仕様の変更に合わせる。根拠= req-110.md 契約9・AC-110-7): 前= COMMAND_FILE と END_FILE の両方で
    // `run_remote(`・`ssh_root_target(` を禁じていた(ステージ1 はリモートの行に何も起動しない)。後= command は ssh の root の窓の
    // ホストを窓の root から決め(`ssh_root_target(`)、要件108 と同じ接続(`run_remote(`)で決まった形のコマンドを動かしてよい。
    // 計画と動かし方(END_FILE)は `RemoteMachine` を通すだけで、今までどおり ssh に直に触れない。リモートの道の確かめは acceptance_req110e.rs。
    let end_code = code_of(END_FILE);
    for needle in ["run_remote(", "ssh_root_target("] {
        assert!(!end_code.contains(needle), "{END_FILE}: must not contain {needle:?} (the remote is reached through RemoteMachine)");
    }
    let tmux = code_of("src/tmux/mod.rs");
    for name in ["kill_pane_of_tty", "kill_pane_of_pid"] {
        let body = fn_body(&tmux, name);
        assert!(body.contains("kill_pane_args("), "{name} closes through kill_pane_args: {body}");
        for needle in ["kill_session", "kill-session", "kill_server", "kill-server"] {
            assert!(!body.contains(needle), "{name}: must not contain {needle:?}");
        }
    }
}

#[test]
fn ac110_3_both_windows_may_call_the_command() {
    assert_eq!(AGENTS_WINDOW_COMMANDS.iter().filter(|c| **c == COMMAND).count(), 1, "{COMMAND} is listed once");
    let at = AGENTS_WINDOW_COMMANDS.iter().position(|c| *c == COMMAND).unwrap();
    assert_eq!(AGENTS_WINDOW_COMMANDS.get(at.wrapping_sub(1)), Some(&"agents_set_remote_hosts"), "it follows agents_set_remote_hosts");
    assert_eq!(AGENTS_WINDOW_COMMANDS.get(at + 1), Some(&"agents_open_root"), "… before 要件103's two");
    assert!(app_command_allowed(AGENTS_WINDOW_LABEL, COMMAND), "the Agents window may call it (契約1 (h))");
    for label in ["main", "vellis-1", "vellis-42"] {
        assert!(app_command_allowed(label, COMMAND), "{label}: a document window may call it (the Agents panel)");
    }
    // command の中の呼び出し元の確かめ
    for label in [AGENTS_WINDOW_LABEL, "main", "vellis-1", "vellis-42"] {
        assert!(end_session_allowed(label), "{label} may end a session");
    }
    for label in ["print-1", "web-1-2", "vellis-", "vellis-x", "agents-2", ""] {
        assert!(!end_session_allowed(label), "{label:?} may not end a session");
    }
}

#[test]
fn ac110_3_the_command_is_registered_once_in_both_lists_after_agent_root_pending() {
    let lib = code_of("src/lib.rs");
    let lists = generate_handler_lists(&lib);
    assert_eq!(lists.len(), 2, "lib.rs builds the invoke handler twice (webdriver / not)");
    for (which, list) in [("webdriver", &lists[0]), ("default", &lists[1])] {
        assert_eq!(list.iter().filter(|n| *n == COMMAND).count(), 1, "{which}: {COMMAND} registered once: {list:?}");
        // main への取り込み(2026-12-15)で要件104 に合わせた: agent_root_pending の直後には先に main に入った要件104 の 3 つ
        // (agents_open_usage・usage_limits・usage_report。acceptance_req104_window.rs)が続くので、その直後に置く。97 / 96 → 101 / 100。
        let anchor = list.iter().position(|n| n == "usage_report").expect("usage_report");
        assert_eq!(list.get(anchor + 1).map(String::as_str), Some(COMMAND), "{which}: {COMMAND} follows 要件104's usage_report");
    }
    // 要件120 で改めた(2026-12-20・仕様の変更に合わせる。根拠= req-120.md 契約1・2・9): リモートのターミナルへの落とし込みの command 2 つ(terminal_send_drop・terminal_send_local_drop)を両方の一覧の terminal_ssh_status の直後に足して 103 / 102(並び・名前のほかの assert は変えない)。
    // 要件121 で改めた(2026-12-20・仕様の変更に合わせる。根拠= req-121.md 契約3・5・6): Explorer の送りの command 8 つ(explorer_upload_conflicts・begin・make_dir・file_start・chunk・file_end・abort・finish)を両方の一覧の terminal_send_local_drop の直後に足して 111 / 110(並び・名前のほかの assert は変えない)。
    // 要件124 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-124.md 契約3 の 5): agents_end_session の直後に agents_show_root_window を 1 つ足して 102 / 101。
    // 取り込み(2026-12-22): main(要件120・121)の固定に要件124 の agents_show_root_window の 1 本を合わせる。
    // 要件125 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-125.md 契約3 の 1): Agents の窓の New Window の command `agents_new_window` を両方の一覧の agents_show_root_window の直後(webdriver 版は __test_list_windows の前)に 1 つ足して 103 / 102。
    // 取り込み(2026-12-22): main(要件120・121・124)の固定に要件125 の agents_new_window の 1 本を合わせる。
    // 要件129 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-129.md 契約2 の 5): リモートのフォルダの一覧の command `list_remote_folders` を両方の一覧の list_dir の直後に 1 つ足して 104 / 103(並び・名前のほかの assert は変えない)。
    // 取り込み(2026-12-22): main(要件120・121・124・125)の固定に要件129 の list_remote_folders の 1 本を合わせる。
    // 要件130 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-130.md 契約3 の 1): メニューの一覧を返す command(keyboard_shortcuts)が get_theme の直後に入り 115 / 114。
    assert_eq!((lists[0].len(), lists[1].len()), (115, 114), "one command is added (要件110) + 2 remote drop commands (要件120) + 8 explorer upload commands (要件121) after 要件104's three + keyboard_shortcuts (要件130)");
    assert_eq!(lists[0].last().map(String::as_str), Some("__test_list_windows"), "the webdriver helper stays last");
    assert_eq!(
        squash(&lib).matches("commands::agent_end::agents_end_session,").count(),
        2,
        "both lists register commands::agent_end::agents_end_session"
    );
}
