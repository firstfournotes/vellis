//! 要件108 ステージ2(ssh の root の窓の Agents のパネルに、つないでいるマシンの root の下のエージェントを出す・押す・「+」。
//! Agents の窓のリモートの行からセッションのタブまで開く)の受け入れテスト — Rust 側
//! (docs/requirements/req-108.md 契約11〜16・12b / AC-108-8・9・10・12。ページの側= `src/lib/agents/agent-panel.req108.acceptance.test.ts`・
//! `src/components/AgentSessionsPanel.req108.wiring.test.ts`。claude-attach のタブには host を足さないので、そのテストは無い。
//! 実機のゲート(AC-108-11)は周回2 で別に書く)。
//!
//! - 純関数(AC-108-8・契約11): `remote_panel_rows`(リモートの行 → root の下の行)・`remote_root_display`(root を `~` 付きで)。
//!   要件94 の `remote_rows_with_facts`・`attach_tmux_sessions` で作った行(cwd は `~` 付き・key は `remote:<host>:…`)をそのまま絞る
//! - 純関数(AC-108-9・契約12): `remote_agent_pane_pid`(ps の親をたどってエージェントのいるペインの pid)・`remote_open_plan`(押したときの計画)・
//!   `remote_select_pane_command`(リモートでウィンドウとペインを切り替える決まった形のコマンド。偽の tmux と `/bin/sh` で動かす)・
//!   `remote_claude_attach_args`(`ssh -t <ホスト> '<claude>' attach '<id>'`。偽の ssh と偽の claude で語を 1 つずつ確かめる)・
//!   `remote_attach_key`(claude-attach の記録をホストと id の組で持つ鍵)
//! - 純関数(AC-108-12・契約12b): 要件103 の `root_open_plan` がリモートの行にもセッションの key を渡す(承認済みの書き換え R5 と同じ向き)
//! - JSON(契約12・13): `agent_panel_open` の答え `AgentPanelOpenAnswer`・`agent_panel_new_session` の答え `AgentPanelCreated` に、ssh の root の
//!   ときだけ `host`
//! - ソース走査(契約11〜16): `commands/agent_panel.rs` の配線。ssh の root の道は窓の root のホスト(`ssh_root_target`)で要件94 の
//!   `REMOTE_COMMAND` を `run_fixed_command` で回し、登録(`agents.remoteHosts`)を見ない。Agents の窓の一覧(AgentsState・pollers)に
//!   書き込まない。新しい Tauri command は足さない・ページから受ける引数は変えない
//!
//! **実装の前に赤になる理由**: `vellis_lib::agent_panel::remote`(`remote_panel_rows`・`remote_root_display`・`remote_agent_pane_pid`・
//! `remote_open_plan`・`RemotePanelOpenPlan`・`remote_select_pane_command`・`remote_claude_attach_args`・`remote_attach_key`)・
//! `vellis_lib::agent_panel::AgentPanelOpenAnswer`・`vellis_lib::commands::agent_panel::AgentPanelCreated` がまだ無い(このファイルは
//! コンパイルで止まる)。配線も無い(`agent_panel_list` は ssh の root で行を返さない・`agent_panel_open` は ssh の root で `Nothing`・
//! `agent_panel_new_session` は `TMUX_REMOTE_ROOT_MESSAGE` で断る・`claude_attach_open` は手元の claude だけ・`plan_for_row` は
//! リモートの行に key を渡さない)。
//!
//! ## 周回0 の結論(オーケストレーター 2026-12-13): Codex の行
//! リモートの決まったコマンド(要件94 の `REMOTE_COMMAND`)が読むのは `claude agents --json` と `ps` だけで、Codex の状態は読まない。
//! **ssh の root の窓の Agents のパネルの行は Claude Code だけ**(Codex の行は出さない)。「+」の Codex は作れる(起動はリモートの tmux の中)。
//!
//! ## implementer への契約(test-writer 決定 2026-12-13・オーケストレーターの作りの方針 1〜11 に合わせ、既存のテストを壊さない形にした)
//! ```rust
//! // src-tauri/src/agent_panel/remote.rs(新しいファイル。agent_panel/mod.rs に `pub mod remote;`)
//! pub fn remote_panel_rows(rows: &[AgentRow], root_path: &str, home: Option<&str>) -> Vec<AgentRow>;
//! pub fn remote_root_display(root_path: &str, home: Option<&str>) -> String;
//! pub fn remote_agent_pane_pid(pid: i32, parent_of: &dyn Fn(i32) -> Option<i32>, panes: &HashMap<i32, String>) -> Option<i32>;
//! #[derive(Clone, Debug, PartialEq, Eq)]
//! pub enum RemotePanelOpenPlan { TmuxPane { session: String, pane_pid: i32 }, Attach { id: String, name: String }, Notice { text: String } }
//! pub fn remote_open_plan(row: &AgentRow, sessions: &[ClaudeSession], pane_pid: Option<i32>) -> Option<RemotePanelOpenPlan>;
//! pub fn remote_select_pane_command(pane_pid: i32) -> Result<String, String>;
//! pub fn remote_claude_attach_args(host: &str, claude_path: &str, id: &str, path: Option<&str>) -> Result<Vec<String>, String>; // path は直しの周 2 で足した
//! pub fn remote_attach_key(host: &str, id: &str) -> String;
//! // src-tauri/src/agent_panel/mod.rs
//! #[derive(Clone, Debug, PartialEq, Eq, Serialize)] #[serde(rename_all = "camelCase")]
//! pub struct AgentPanelOpenAnswer { #[serde(flatten)] pub open: AgentPanelOpen, #[serde(skip_serializing_if = "Option::is_none")] pub host: Option<String> }
//! // src-tauri/src/commands/agent_panel.rs
//! #[derive(Serialize)] #[serde(rename_all = "camelCase")]
//! pub struct AgentPanelCreated { #[serde(flatten)] pub created: TmuxCreated, #[serde(skip_serializing_if = "Option::is_none")] pub host: Option<String> }
//! pub async fn agent_panel_open(key: String, …) -> Result<AgentPanelOpenAnswer, String>;      // 引数は今のまま(key だけ)
//! pub async fn agent_panel_new_session(kind: AgentLaunchKind, name: String, …) -> Result<AgentPanelCreated, String>;  // 引数は今のまま
//! pub async fn agent_panel_list(…) -> Result<AgentPanelListAnswer, String>;    // 型も引数も今のまま(acceptance_req106.rs が固定)
//! pub async fn claude_attach_open(session_id, cols, rows, on_output, on_exit, …) -> Result<TerminalStarted, String>; // 引数は今のまま
//! ```
//! - `remote_panel_rows`: 行の cwd(要件94 の行は `~` 付き)を `home` で絶対パスに戻し、root(`~`・`~/…`・`/~`・`/~/…` は `home` で直す=
//!   ステージ1 の `remote_root_path`)かその下の行だけを、来た順のまま・行を変えずに返す。成分ごとの字面の比べ(`/a/notes` に対して
//!   `/a/notes-other` は外)。`..` を含む cwd・root は外。cwd の無い行・絶対パスにならない cwd(`home` が無いときの `~/…`・相対)は外
//! - `remote_root_display`: root(`~`・`/~` の書き方も)を `home` で絶対にしてから、`home` かその下なら `~`・`~/…` で書く(行の cwd と同じ書き方=
//!   ページの `agentPanelFolder` が字面で比べる)。外ならそのまま。`home` が無ければ root のまま
//! - `remote_agent_pane_pid`: `pid` 自身から親へ(`MAX_WALK_DEPTH` 段まで。pid ≤ 1・知らない親・輪で止める)、最初に `panes`(ペインの pid →
//!   セッション名=要件94 の `RemoteRead::tmux_panes`)にある pid。無ければ None(要件94 の `attach_tmux_sessions` と同じ辿り方)
//! - `remote_open_plan`(手元の `open_plan` のリモート版。リモートの行に Vellis の行は無い):
//!   tmux の行(`Origin::Tmux`)で session 名があり `pane_pid` がある → `TmuxPane { session, pane_pid }`。どちらかが無い →
//!   `Notice { AGENT_PANE_NOT_FOUND_MESSAGE }`。Background の行 → 手元と同じ探し方(pid、無ければ sessionId)で `sessions` の
//!   Background のセッションの `id` を引き、`is_claude_attach_id` なら `Attach { id, name: 行の名前 }`、引けない・形が違う → None。
//!   App・Other → `Notice { cannot_show_message(<場所の題>) }`(Copy はページの右クリックのまま)
//! - `remote_select_pane_command`: 要件98 の tmux の見つけ方(ログインシェルの PATH・`$HOME/.local/bin`)と見張りで、
//!   `list-panes -a -F '…#{pane_pid}…#{pane_id}…'` を読み、pid が**ちょうど**一致するペインに `select-window -t <pane_id>`・
//!   `select-pane -t <pane_id>`。一致が無ければ何も選ばない。コマンドに入るのは数だけ(ホスト・名前・パスは入らない)。pid ≤ 1 → Err。
//!   ペインが見つかったかを Rust がどう読むか(印・終了コード)は実装に任せる(見つからなければ `AGENT_PANE_NOT_FOUND_MESSAGE` の notice)
//! - `remote_claude_attach_args`: ステージ1 の `remote_attach_args` と同じく要件76 の `ssh_shell_args` で
//!   `["-l", "-c", "exec ssh -t [-p <port>] '<[user@]host>' '<リモートのコマンド>'"]`。リモートのコマンドは `'<claude>' attach '<id>'`
//!   (語はすべて一重引用)。`-` で始まる・`[user@]host[:port]` の形でないホスト、`is_claude_attach_id` でない id、絶対パスでない claude → Err
//! - `remote_attach_key`: claude-attach の記録(`ClaudeAttachState`)に入れる鍵。ホストが違えば違い、手元の id(`is_claude_attach_id` の形)とは
//!   決して同じにならない(例: `"<host>\n<id>"`)。手元の tab は今のまま id で記録する
//! - 配線(走査。`commands/agent_panel.rs`・`agent_panel/remote.rs`・`agent_panel/mod.rs`・`commands/tmux.rs`・`agents/remote.rs` の関数を辿る):
//!   - `agent_panel_list`: 窓の root が ssh なら `ssh_root_target(` のホストで `REMOTE_COMMAND` を `run_fixed_command(` で回し
//!     (`commands/tmux.rs` の `run_remote(` を使ってよい)、`parse_remote_output(` → `remote_rows_with_facts(` → `attach_tmux_sessions(` →
//!     `remote_panel_rows(`、`rootDisplay` は `remote_root_display(`・`home` はリモートのホーム。読めない・つながらない → `failure` に
//!     `remote_failure_message(` の 1 行・rows は空(古い行を残さない)・`remote: true`。登録は見ない(`read_remote_hosts(`・
//!     `check_registered_host(`・`remote_tmux_host_check(` に届かない)。手元の root の道は今のまま(`panel_rows(` は 1 回・既存のテストが見る)
//!   - 読んだ結果(行・sessions・tmux のペイン・ホーム・claude の絶対パス)は Rust がホストごとに控える(`agent_panel_open`・`claude_attach_open`
//!     が引く)。控えは Agents の窓の一覧と別(`apply_remote_result(`・`apply_rows(`・`configured_hosts(` に届かない=契約15)
//!   - `agent_panel_open`: ssh の root なら key をその控えの範囲の行から引き(無ければ 1 回だけ読み直す=Agents の窓から開いた新しい窓・契約12b)、
//!     `remote_agent_pane_pid(` → `remote_open_plan(`。TmuxPane → `remote_select_pane_command(` を `run_fixed_command(` で回し、
//!     `{ action: 'tmux', session, host }`(見つからなければ `AGENT_PANE_NOT_FOUND_MESSAGE` の notice)。Attach → `remote_attach_key(` で
//!     既につないだタブがあれば `shown`、無ければ `{ action: 'attach', id, name, host }`。Notice はそのまま。それでも無ければ `nothing`。
//!     host は `ssh_root_target(` で窓の root から決める。手元の root の道は今のまま(`plan_for_key(`・`panel_rows(`・`AgentPanelOpen::Nothing`)
//!   - `agent_panel_new_session`: ssh の root なら `TMUX_REMOTE_ROOT_MESSAGE` で断らず、ステージ1 の `new_remote_session` と同じ道
//!     (`remote_new_session_command(` を `run_fixed_command(` で。起動の語は `AgentLaunchKind::tmux_launch(`)で root のパスに作り、
//!     `{ id, name, host }` を答える。手元は今のまま `create_agent_session(`
//!   - `claude_attach_open`: **ページからホストを受けない**(引数の名前の集合は acceptance_req102b.rs の ac102_10・ac102_14 が固定)。窓の root が
//!     ssh なら Rust が `ssh_root_target(` でホストを決め、id をそのホストの控え(無ければ読み直し)の sessions で `claude_attach_check(` し、
//!     控えの claude の絶対パスで `remote_claude_attach_args(` を動かす。記録は `remote_attach_key(` の鍵で。手元は今のまま
//!   - `src/agent_root.rs` の `plan_for_row`: リモートの行(`MachineGroup::remote` が Some)にも `session_key: Some(row.key)`(承認済み R5)
//!
//! ## 判断の記録(test-writer 2026-12-13)
//! - **`claude_attach_open` に `host` を足さない**(オーケストレーターの方針 5 からの変更): 足すと acceptance_req102b.rs の
//!   `ac102_10_the_attach_command_checks_then_spawns_…`・`ac102_14_commands_check_the_caller_first_…`(引数の名前の集合を固定)が赤になり、
//!   承認済みの R3〜R5 の外の書き換えになる。リモートの claude-attach のタブは ssh の root の窓にしかできない(パネルの押下も、Agents の窓が開く
//!   `ssh://<host><root>` の窓も)ので、ホストは Rust が窓の root から決める(契約16「ホストは Rust が窓の状態から取る」にも合う)
//! - **一覧の答え(`AgentPanelListAnswer`)に `host` を足さない**: `agent_panel_list` の戻り値の型(acceptance_req106.rs の ac106_7 が
//!   `Result<AgentPanelListAnswer,String>` を固定)と、`AgentPanelListAnswer`・`AgentPanelListing` の欄(ac106_3・ac102_11 が構造体の
//!   リテラルで固定)を変えないため。ページが開く先のホストは、押したときの答え(`agent_panel_open`)と作ったときの答え
//!   (`agent_panel_new_session`)に載せる(どちらの戻り値の型も既存のテストは固定していない)
//! - `AgentPanelOpen` の `Tmux`・`Attach` に欄を足さない(acceptance_req102b.rs の ac102_9 が `AgentPanelOpen::Tmux { session }` を作って
//!   JSON を固定している)。包む型 `AgentPanelOpenAnswer` に `host` を持たせる(ステージ1 の `TmuxPanelListing` と同じ作り)
//! - 範囲は cwd だけで決める(要件106 の「root がこの窓の root の行」の広げ方はリモートでは使わない。リモートの `.git` の答えは Agents の窓の
//!   ためのもので、パネルの読みには付けない)
//! - ペインの切り替えは `select-window -t <pane_id>` と `select-pane -t <pane_id>`(ペインの id はウィンドウも指す)。pid の一致は字面の
//!   ちょうど(`42` は `4242` に一致しない)
//! - 「Agents の窓の一覧に手が入らない」は、パネルの道が Agents の窓の状態を書き換える関数に届かないことで見る(差分は reviewer が見る)
//!
//! ## implementer への契約の追記(直しの周・test-writer 2026-12-13。/code-review の指摘2・4 と reviewer の L1)
//! ```rust
//! // src-tauri/src/agent_panel/remote.rs
//! /// 控えの読みを、押す前・attach の前に読み直さずに使える長さ(= ページの TMUX_REMOTE_REFRESH_INTERVAL_MS・パネルの取り直しの間隔)。
//! pub const REMOTE_PANEL_READ_FRESH_MS: u64 = 5_000;
//! /// 読んだ時刻 `read_at_ms` の控えが `now_ms` に使えるか: `read_at_ms <= now_ms && now_ms - read_at_ms <= REMOTE_PANEL_READ_FRESH_MS`
//! /// (ちょうど 5 秒は使える・5 秒より古い・時計が戻って読んだ時刻が先にある → 使えない=読み直す)。
//! pub fn remote_read_fresh(read_at_ms: u64, now_ms: u64) -> bool;
//! impl RemotePanelReads {   // Default のまま(lib.rs の `.manage(RemotePanelReads::default())`)。時刻は控えの側に持つ(RemotePanelRead の欄には持たない。直しの周 2 で `path` だけ足した)
//!     /// `host` の読みを始める。始めた順の番号を返す(同じホストでは前に返したどれよりも大きい)。
//!     pub fn begin(&self, host: &str) -> u64;
//!     /// 番号 `seq` の読み(`read_at_ms` に読んだ)を `host` の控えにする。`host` で `seq` より後に始めた読みが既に keep・forget していれば何もしない。
//!     pub fn keep(&self, host: &str, seq: u64, read: Arc<RemotePanelRead>, read_at_ms: u64);
//!     /// 番号 `seq` の読みが失敗した: `host` の控えを消す。`host` で `seq` より後に始めた読みが既に keep・forget していれば何もしない。
//!     pub fn forget(&self, host: &str, seq: u64);
//!     /// `host` の控えのうち `now_ms` に使える(`remote_read_fresh`)もの。無い・古い → None(呼ぶ側が読み直す)。
//!     pub fn fresh(&self, host: &str, now_ms: u64) -> Option<Arc<RemotePanelRead>>;
//! }
//! ```
//! - ホストごとに「keep・forget を済ませた読みのうち、いちばん後に始めたものの番号」を持ち、それ以下の番号の keep・forget は捨てる
//!   (後に始めて先に終わった読みを、先に始めて後に終わった読みが上書きしない・消さない。後の読みの失敗の後に古い読みを戻さない)。
//!   ホストどうしは別(あるホストの読みが、ほかのホストの控えを古くしない)
//! - `commands/agent_panel.rs`: `read_ssh_root` は `run_remote(` の前に `.begin(` で番号を取り、その番号で `.keep(`・`.forget(`。
//!   読んだ時刻は**読み終えた時刻**(`run_remote(` の後に取った `now_ms()`。直しの周 2 で「読み始めた時刻」から改めた=/code-review 2 回目の指摘3)。`remote_row_of`・`remote_attach` は控えを `.fresh(<host>, now_ms())` で引く
//!   (古さを見ない `kept` は使わない。名前を残すなら commands からは呼ばない)。控えが古い・無い・key/id が無い → 1 回読み直す(今のまま)
//! - L1(要件102 契約11 の 2 と同じ): ssh の root で、root の外(範囲の外)の行の key は押しても `nothing`。`remote_row_of` は控えでも
//!   読み直しでも `remote_panel_rows(` で範囲に絞ってから key を引く(`read.rows` から直に引かない)。引けなければ `AgentPanelOpen::Nothing`
//!   → 要件111 で改めた(2026-12-19): 押したときはそのマシンの読みのすべての行から `remote_panel_row(` で引く(L1 の 2 件を書き換えた。
//!   区分・根拠・前後はそれぞれのテストの頭)
//!
//! ## implementer への契約の追記(直しの周 2・test-writer 2026-12-13。/code-review 2 回目の指摘1・3。指摘2 は直さない=契約11 の範囲のまま)
//! ```rust
//! // src-tauri/src/agent_panel/remote.rs
//! /// リモートで claude の前に付けてよい PATH の長さの上限(バイト)。
//! pub const REMOTE_ATTACH_PATH_MAX_BYTES: usize = 4096;   // 名前は任意(テストは値で 4096 / 4097 を見る)
//! pub struct RemotePanelRead {
//!     … 今の欄 …,
//!     /// その読みで claude を探した PATH(REMOTE_COMMAND の `__VELLIS_SEARCHED__` の値=`vl_path`。REMOTE_COMMAND が
//!     /// `PATH="$vl_path" "$vl_claude" agents …` で claude を動かした PATH)。使えない値(空・制御文字を含む・4096 バイト超)は None。
//!     pub path: Option<String>,
//! }
//! /// claude-attach のタブのログインシェルの引数。`path` が使える値(空でない・`char::is_control` の字を含まない・4096 バイト以下)なら、
//! /// リモートのコマンドは `PATH='<path>' '<claude>' attach '<id>'`(PATH の値も `shell_quote`)。None・使えない値なら今のまま
//! /// `'<claude>' attach '<id>'`(断らない=PATH を付けないだけ)。ホスト・id・claude の確かめは今のまま(path が良くても Err)。
//! pub fn remote_claude_attach_args(host: &str, claude_path: &str, id: &str, path: Option<&str>) -> Result<Vec<String>, String>;
//! ```
//! - 指摘1: sshd はリモートのコマンドを既定の PATH(macOS なら `/usr/bin:/bin:/usr/sbin:/sbin`)で動かすので、`#!/usr/bin/env node` の
//!   claude(npm で入れたもの)は node が Homebrew・nvm などにあると落ちる。読みの PATH を claude の環境に渡す。PATH の値はリモートの出力
//!   なので信用しない: 引用を壊す字(`'`・`;`・`$()`・空白・`"`・`\`)を含んでも 1 語のまま claude の環境に届くこと。`remote_panel_read`
//!   が `split_remote_output` の `searched`(`parse_remote_output` は捨てている)を取る方法は任せる(`RemoteRead` に欄を足してもよい)
//! - 配線(走査): `remote_attach` は控え(または読み直し)の `read.path` を `remote_claude_attach_args(` の 4 つめの引数に渡す
//! - 指摘3: `read_ssh_root` で `.keep(` に渡す時刻は、`run_remote(` より後に取った `now_ms()`(読み終えた時刻)。番号(`.begin(`)は
//!   今のまま `run_remote(` の前。`remote_read_fresh`・`RemotePanelReads` の振る舞いは変えない

use std::collections::{BTreeSet, HashMap};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::sync::Arc;
use std::time::{Duration, Instant};

use vellis_lib::agent_panel::remote::{
    remote_agent_pane_pid, remote_attach_key, remote_claude_attach_args, remote_open_plan, remote_panel_read, remote_panel_row, remote_panel_rows, remote_read_fresh,
    remote_root_display, remote_select_pane_command, RemotePanelOpenPlan, RemotePanelRead, RemotePanelReads, REMOTE_PANEL_READ_FRESH_MS,
};
use vellis_lib::agent_panel::{
    cannot_show_message, is_claude_attach_id, AgentPanelOpen, AgentPanelOpenAnswer, ClaudeAttachState, AGENT_PANE_NOT_FOUND_MESSAGE,
};
use vellis_lib::agent_root::{keys_with_root_window, root_open_plan, RootOpenPlan, RowWorktrees};
use vellis_lib::agents::claude_cli::{ClaudeSession, SessionKind};
use vellis_lib::agents::process::MAX_WALK_DEPTH;
use vellis_lib::agents::remote::{facts_from_ps, remote_rows_with_facts, PsEntry, RemoteRowsInput};
use vellis_lib::agents::table::{
    all_machines_of, attach_tmux_sessions, display, AgentRow, AgentsSnapshot, Origin, RemoteMachine, RowRoot, RowStatus,
};
use vellis_lib::agents::usage::UsageState;
use vellis_lib::commands::agent_panel::AgentPanelCreated;
use vellis_lib::commands::tmux::TmuxCreated;
use vellis_lib::git_root::GitEntry;
use vellis_lib::window::for_root::WindowRoot;

const NOW: u64 = 1_796_800_000_000;
const HOME: &str = "/home/alice";

// ===========================================================================
// helpers(ソース走査)— acceptance_req108.rs と同じ
// ===========================================================================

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

fn panel_commands_code() -> String {
    code_of("src/commands/agent_panel.rs")
}

/// 辿る先のファイル(パネルの道が使ってよい関数のあるところ)。
fn extra_sources() -> Vec<String> {
    ["src/agent_panel/remote.rs", "src/agent_panel/mod.rs", "src/commands/tmux.rs", "src/agents/remote.rs", "src/tmux/remote.rs"]
        .iter()
        .map(|rel| code_of(rel))
        .collect()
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

/// `#[tauri::command]` の直後の `fn <name>(` の、引数の括弧の中。
fn command_params(code: &str, name: &str) -> String {
    let needle_fn = format!("fn {name}(");
    let at = code.find(&needle_fn).unwrap_or_else(|| panic!("commands/agent_panel.rs must define `fn {name}(`"));
    let attr = code[..at].rfind("#[tauri::command]").expect("the fn must follow #[tauri::command]");
    assert!(!code[attr..at].contains("fn "), "{name} must be the fn right after its #[tauri::command] attribute");
    let open = at + needle_fn.len() - 1;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
}

/// `fn <name>(…) -> <ここ> {` の戻り値の型(空白を除く)。
fn fn_return(code: &str, name: &str) -> String {
    let at = code.find(&format!("fn {name}(")).unwrap_or_else(|| panic!("source must define `fn {name}(`"));
    let open = at + format!("fn {name}").len();
    let close = matching_close(code, open);
    let after = &code[close + 1..];
    let ret = &after[..after.find('{').expect("the fn has a body")];
    squash(ret.trim_start_matches(|c: char| c.is_whitespace()).trim_start_matches("->"))
}

fn fn_body_opt(code: &str, name: &str) -> Option<String> {
    let paren = format!("fn {name}(");
    let generic = format!("fn {name}<");
    let start = code.find(&paren).or_else(|| code.find(&generic))?;
    let params_open = code[start..].find('(')? + start;
    let params_close = matching_close(code, params_open);
    let open = code[params_close..].find('{')? + params_close;
    let close = matching_close(code, open);
    Some(code[open + 1..close].to_string())
}

fn fn_body(code: &str, name: &str) -> String {
    fn_body_opt(code, name).unwrap_or_else(|| panic!("source must define `fn {name}`"))
}

fn idents(text: &str) -> Vec<String> {
    text.split(|c: char| !(c.is_alphanumeric() || c == '_'))
        .filter(|w| !w.is_empty() && !w.chars().next().unwrap().is_ascii_digit())
        .map(str::to_string)
        .collect()
}

/// `start`(ある関数の本体)と、そこから呼ぶ同じファイル(と `extra` のファイル)の関数の本体を `depth` 段まで足したもの。
fn expanded_from(code: &str, extra: &[String], start: &str, start_name: &str, depth: usize, exclude: &[&str]) -> String {
    let mut out = start.to_string();
    let mut frontier = out.clone();
    let mut seen: BTreeSet<String> = BTreeSet::new();
    seen.insert(start_name.to_string());
    for name in exclude {
        seen.insert(name.to_string());
    }
    for _ in 0..depth {
        let mut next = String::new();
        for ident in idents(&frontier) {
            if seen.contains(&ident) {
                continue;
            }
            seen.insert(ident.clone());
            for src in std::iter::once(code).chain(extra.iter().map(String::as_str)) {
                if let Some(body) = fn_body_opt(src, &ident) {
                    next.push('\n');
                    next.push_str(&body);
                    break;
                }
            }
        }
        if next.is_empty() {
            break;
        }
        out.push_str(&next);
        frontier = next;
    }
    out
}

/// command の本体から `depth` 段まで辿った文字。手元の root の道の関数(`exclude`)は辿らない。
fn reach(name: &str, depth: usize, exclude: &[&str]) -> String {
    let code = panel_commands_code();
    let extra = extra_sources();
    expanded_from(&code, &extra, &fn_body(&code, name), name, depth, exclude)
}

/// 手元の root の道の関数(辿ると Agents の窓の状態の読み方まで入ってくるので、リモートの道の確かめからは外す)。
const LOCAL_WAY: &[&str] = &[
    "panel_rows",
    "with_real_paths",
    "worktree_folders",
    "plan_for_key",
    "create_agent_session",
    "claude_lookup",
    "claude_attach_args",
    "agents_focus_session",
    "mark_pressed_read",
    "publish",
    "client",
    "select_agent_pane",
    "find_codex",
    "list_remote",
];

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

// ===========================================================================
// helpers(行・セッション)
// ===========================================================================

fn agent_row(key: &str, origin: Origin, cwd: Option<&str>) -> AgentRow {
    let status = RowStatus::Idle;
    AgentRow {
        key: key.to_string(),
        kind: "claude",
        origin,
        display: display(&status),
        status,
        name: "fix-tests".to_string(),
        cwd: cwd.map(str::to_string),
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

fn keys(rows: &[AgentRow]) -> Vec<&str> {
    rows.iter().map(|r| r.key.as_str()).collect()
}

fn tmux_origin(session: Option<&str>) -> Origin {
    Origin::Tmux { tty: None, session: session.map(str::to_string) }
}

fn ps(pid: i32, ppid: i32, comm: &str) -> PsEntry {
    PsEntry { pid, ppid, comm: comm.to_string(), args: comm.to_string() }
}

fn session(pid: Option<i32>, id: &str, cwd: &str, kind: SessionKind) -> ClaudeSession {
    ClaudeSession {
        id: Some(id.to_string()),
        session_id: Some(format!("sid-{id}")),
        pid,
        cwd: Some(cwd.to_string()),
        kind: Some(kind),
        name: Some(format!("name-{id}")),
        ..Default::default()
    }
}

/// 要件94 の読み方と同じ順(remote_rows_with_facts → attach_tmux_sessions)で、ホスト `mini` の行を作る。
/// ps: 1 launchd ─ 500 tmux(サーバー)─ 600 zsh(ペイン「coo」)─ 700 claude / 601 zsh(ペイン「work」)─ 650 node ─ 701 claude
///     1 ─ 800 sshd ─ 810 zsh ─ 820 claude(tmux の外)
fn remote_fixture() -> (Vec<AgentRow>, Vec<ClaudeSession>, Vec<PsEntry>, HashMap<i32, String>) {
    let ps_entries = vec![
        ps(1, 0, "launchd"),
        ps(500, 1, "tmux"),
        ps(600, 500, "zsh"),
        ps(700, 600, "claude"),
        ps(601, 500, "zsh"),
        ps(650, 601, "node"),
        ps(701, 650, "claude"),
        ps(800, 1, "sshd"),
        ps(810, 800, "zsh"),
        ps(820, 810, "claude"),
    ];
    let sessions = vec![
        session(Some(700), "s700", "/home/alice/notes", SessionKind::Interactive),
        session(Some(701), "s701", "/home/alice/notes/sub", SessionKind::Interactive),
        session(Some(820), "s820", "/home/alice/notes-other", SessionKind::Interactive),
        session(None, "d14cba8b", "/home/alice/notes/docs", SessionKind::Background),
        session(None, "e0e0e0e0", "/srv/elsewhere", SessionKind::Background),
    ];
    let panes: HashMap<i32, String> = [(600, "coo".to_string()), (601, "work".to_string())].into_iter().collect();
    let facts = facts_from_ps(&ps_entries);
    let no_unread = |_: &ClaudeSession| false;
    let mut rows = remote_rows_with_facts(
        &RemoteRowsInput { host: "mini", sessions: &sessions, ps: &ps_entries, completed_unread: &no_unread, home: Some(HOME), now_ms: NOW },
        &facts,
    );
    let parent_of = |pid: i32| facts.get(&pid).map(|f| f.parent);
    attach_tmux_sessions(&mut rows, &parent_of, &panes);
    (rows, sessions, ps_entries, panes)
}

fn row_by_pid(rows: &[AgentRow], pid: i32) -> AgentRow {
    rows.iter().find(|r| r.pid == Some(pid)).cloned().unwrap_or_else(|| panic!("a row of pid {pid} in {:?}", keys(rows)))
}

// ===========================================================================
// AC-108-8(契約11): 範囲(純関数)
// ===========================================================================

/// 契約11: 要件94 の読み方で作った行(cwd は `~` 付き・key は `remote:mini:…`)のうち、root のパスかその下の行だけ。来た順・行はそのまま。
#[test]
fn ac108_8_the_panel_rows_of_an_ssh_root_are_the_hosts_rows_under_the_root() {
    let (rows, _, _, _) = remote_fixture();
    assert!(rows.iter().all(|r| r.key.starts_with("remote:mini:")), "fixture: the keys of the Agents window: {:?}", keys(&rows));
    assert!(
        rows.iter().any(|r| r.cwd.as_deref() == Some("~/notes/sub")),
        "fixture: the rows' cwd is written with ~ (要件94): {:?}",
        rows.iter().map(|r| r.cwd.clone()).collect::<Vec<_>>()
    );
    let kept = remote_panel_rows(&rows, "/home/alice/notes", Some(HOME));
    let expected: Vec<&str> = rows
        .iter()
        .filter(|r| matches!(r.cwd.as_deref(), Some("~/notes") | Some("~/notes/sub") | Some("~/notes/docs")))
        .map(|r| r.key.as_str())
        .collect();
    assert_eq!(expected.len(), 3, "fixture: three rows under ~/notes");
    assert_eq!(keys(&kept), expected, "the root itself and under it, in the order they came; not ~/notes-other, not /srv/elsewhere");
    for row in &kept {
        assert_eq!(Some(row), rows.iter().find(|r| r.key == row.key), "the rows come back unchanged");
    }
}

#[test]
fn ac108_8_the_range_is_compared_by_components_and_never_through_dot_dot() {
    let rows = vec![
        agent_row("remote:mini:pid:1", tmux_origin(None), Some("~/notes")),
        agent_row("remote:mini:pid:2", tmux_origin(None), Some("~/notes/sub/deep")),
        agent_row("remote:mini:pid:3", tmux_origin(None), Some("~/notes-other")),
        agent_row("remote:mini:pid:4", tmux_origin(None), Some("/home/alice/notes/abs")),
        agent_row("remote:mini:pid:5", tmux_origin(None), Some("~/notes/../notes-other")),
        agent_row("remote:mini:pid:6", tmux_origin(None), None),
        agent_row("remote:mini:pid:7", tmux_origin(None), Some("")),
        agent_row("remote:mini:pid:8", tmux_origin(None), Some("notes")),
        agent_row("remote:mini:pid:9", tmux_origin(None), Some("~")),
        agent_row("remote:mini:pid:10", tmux_origin(None), Some("/home/alice/notes/")),
    ];
    let want = ["remote:mini:pid:1", "remote:mini:pid:2", "remote:mini:pid:4", "remote:mini:pid:10"];
    assert_eq!(keys(&remote_panel_rows(&rows, "/home/alice/notes", Some(HOME))), want, "`/a/notes-other` is not under `/a/notes`; `..`, no cwd, a relative cwd are out");
    for root in ["/home/alice/notes/", "~/notes", "/~/notes", "/~/notes/"] {
        assert_eq!(keys(&remote_panel_rows(&rows, root, Some(HOME))), want, "root {root:?} is /home/alice/notes (the remote's home)");
    }
    assert!(remote_panel_rows(&rows, "/home/alice/x/../notes", Some(HOME)).is_empty(), "a root with `..` matches nothing");
    let at_home = keys(&remote_panel_rows(&rows, "~", Some(HOME))).len();
    assert_eq!(at_home, 6, "the home holds every absolute row but the one through `..`: {:?}", keys(&remote_panel_rows(&rows, "~", Some(HOME))));
}

#[test]
fn ac108_8_without_a_home_only_absolute_cwds_can_be_under_the_root() {
    let rows = vec![
        agent_row("remote:mini:pid:1", tmux_origin(None), Some("~/notes")),
        agent_row("remote:mini:pid:2", tmux_origin(None), Some("/home/alice/notes/x")),
    ];
    assert_eq!(keys(&remote_panel_rows(&rows, "/home/alice/notes", None)), ["remote:mini:pid:2"], "`~` cannot be made absolute without the remote's home");
    assert!(remote_panel_rows(&rows, "~/notes", None).is_empty(), "a root from the home cannot be placed without the home");
}

/// 契約11: 行のフォルダの欄(ページの `agentPanelFolder` は字面で比べる)のため、root も行の cwd と同じく `~` で書く。
#[test]
fn ac108_8_the_root_is_displayed_the_way_the_rows_cwd_are_written() {
    for (root, want) in [
        ("/home/alice/notes", "~/notes"),
        ("/home/alice/notes/", "~/notes"),
        ("/~/notes", "~/notes"),
        ("~/notes", "~/notes"),
        ("/home/alice", "~"),
        ("/~", "~"),
        ("/home/alicex/notes", "/home/alicex/notes"),
        ("/srv/app", "/srv/app"),
    ] {
        assert_eq!(remote_root_display(root, Some(HOME)), want, "{root:?}");
    }
    assert_eq!(remote_root_display("/srv/app", None), "/srv/app", "no home: as written");
}

// ===========================================================================
// AC-108-9(契約12): 押したとき(純関数)
// ===========================================================================

/// 契約12: tmux の中の行は、ps の親をたどって見つけたペインの pid(Rust の持ち物)。
#[test]
fn ac108_9_the_agents_pane_is_found_up_its_parents() {
    let (_, _, ps_entries, panes) = remote_fixture();
    let facts = facts_from_ps(&ps_entries);
    let parent_of = |pid: i32| facts.get(&pid).map(|f| f.parent);
    assert_eq!(remote_agent_pane_pid(700, &parent_of, &panes), Some(600), "claude → its shell, the pane of `coo`");
    assert_eq!(remote_agent_pane_pid(701, &parent_of, &panes), Some(601), "two steps up: node → the pane of `work`");
    assert_eq!(remote_agent_pane_pid(600, &parent_of, &panes), Some(600), "a pane's own pid");
    assert_eq!(remote_agent_pane_pid(820, &parent_of, &panes), None, "outside tmux: no pane");
    assert_eq!(remote_agent_pane_pid(1, &parent_of, &panes), None);
    assert_eq!(remote_agent_pane_pid(0, &parent_of, &panes), None);
    assert_eq!(remote_agent_pane_pid(9999, &parent_of, &panes), None, "a pid ps does not know");

    // 輪(親が子)は止まる。
    let cycle = |pid: i32| match pid {
        30 => Some(31),
        31 => Some(30),
        _ => None,
    };
    assert_eq!(remote_agent_pane_pid(30, &cycle, &panes), None, "a cycle ends the walk");

    // MAX_WALK_DEPTH 段より上のペインは探さない。
    let far: HashMap<i32, String> = [(10_000, "far".to_string())].into_iter().collect();
    let chain = |pid: i32| (pid > 10_000 && pid < 20_000).then_some(pid - 1);
    let deep = 10_000 + MAX_WALK_DEPTH as i32 + 5;
    assert_eq!(remote_agent_pane_pid(deep, &chain, &far), None, "at most MAX_WALK_DEPTH steps");
    assert_eq!(remote_agent_pane_pid(10_003, &chain, &far), Some(10_000));
}

/// 契約12: tmux の中の行 → そのセッションとペイン。session 名かペインが無い → 手元と同じ 1 行。
#[test]
fn ac108_9_a_tmux_row_opens_its_session_at_the_agents_pane() {
    let (rows, sessions, _, _) = remote_fixture();
    let coo = row_by_pid(&rows, 700);
    assert_eq!(coo.origin, tmux_origin(Some("coo")), "fixture: the row knows its tmux session (Issue #963)");
    assert_eq!(
        remote_open_plan(&coo, &sessions, Some(600)),
        Some(RemotePanelOpenPlan::TmuxPane { session: "coo".to_string(), pane_pid: 600 })
    );
    let not_found = Some(RemotePanelOpenPlan::Notice { text: AGENT_PANE_NOT_FOUND_MESSAGE.to_string() });
    assert_eq!(remote_open_plan(&coo, &sessions, None), not_found, "no pane up its parents");
    let nameless = agent_row("remote:mini:pid:4", tmux_origin(None), Some("~/notes"));
    assert_eq!(remote_open_plan(&nameless, &sessions, Some(600)), not_found, "no session name (its pane was not in the tmux section)");
}

/// 契約12 (j): Background の行 → `claude agents --json` の id で claude-attach。id の形は手元と同じ。
#[test]
fn ac108_9_a_background_row_attaches_by_the_id_of_the_agents_list() {
    let (rows, sessions, _, _) = remote_fixture();
    let bg = rows
        .iter()
        .find(|r| r.cwd.as_deref() == Some("~/notes/docs"))
        .cloned()
        .expect("fixture: the background row under the root");
    assert!(matches!(bg.origin, Origin::Background { .. }), "fixture: {:?}", bg.origin);
    assert_eq!(
        remote_open_plan(&bg, &sessions, None),
        Some(RemotePanelOpenPlan::Attach { id: "d14cba8b".to_string(), name: bg.name.clone() }),
        "found by its session id (a remote background row has no pid)"
    );

    // 一覧に無い・形の違う id・Background でないセッション → 開かない(None)。
    assert_eq!(remote_open_plan(&bg, &[], None), None, "not in the agents list");
    for bad in ["-rf", "a b", "a;b", "", &"x".repeat(65)] {
        let mut odd = session(None, "placeholder", "/home/alice/notes/docs", SessionKind::Background);
        odd.id = Some(bad.to_string());
        odd.session_id = bg.session_id.clone();
        assert_eq!(remote_open_plan(&bg, &[odd], None), None, "{bad:?} is not an id to hand to `claude attach`");
    }
    let mut interactive = session(None, "d14cba8b", "/home/alice/notes/docs", SessionKind::Interactive);
    interactive.session_id = bg.session_id.clone();
    assert_eq!(remote_open_plan(&bg, &[interactive], None), None, "only a background session is attached");
}

/// 契約12: tmux でも Background でもない行は、手元と同じ理由の 1 行(Copy はページの右クリックのまま)。
#[test]
fn ac108_9_other_rows_answer_the_line_of_the_place() {
    let (rows, sessions, _, _) = remote_fixture();
    let outside = row_by_pid(&rows, 820);
    assert!(matches!(outside.origin, Origin::Other { .. }), "fixture: sshd → zsh → claude is Other: {:?}", outside.origin);
    let line = |row: &AgentRow| Some(RemotePanelOpenPlan::Notice { text: cannot_show_message(&row.origin.place_kind().title()) });
    assert_eq!(remote_open_plan(&outside, &sessions, None), line(&outside));
    let app = agent_row("remote:mini:pid:5", Origin::App { name: "iTerm".into(), tty: None }, Some("~/notes"));
    assert_eq!(remote_open_plan(&app, &sessions, None), line(&app));
    assert_eq!(line(&app), Some(RemotePanelOpenPlan::Notice { text: cannot_show_message("iTerm") }));
}

// ---------------------------------------------------------------------------
// AC-108-9: ウィンドウとペインを切り替えるコマンド(偽の tmux を /bin/sh で動かす)
// ---------------------------------------------------------------------------

fn make_executable(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
}

/// 偽の tmux: 受けた引数を 1 語ずつ NUL で区切って `$HOME/calls` に足し、1 回の終わりに `\x1e` の 1 語を足す。
/// `list-panes` には `$HOME/panes` の各行(`<pid> <pane_id>`)を `-F` の形に入れて答える。ほかは何も出さずに 0。
const FAKE_TMUX_PANES: &str = r#"#!/bin/sh
for vl_a in "$@"; do printf '%s\0' "$vl_a" >> "$HOME/calls"; done
printf '\036\0' >> "$HOME/calls"
[ "$1" = "-u" ] && shift
case "$1" in
  list-panes)
    vl_fmt=''
    vl_prev=''
    for vl_a in "$@"; do
      [ "$vl_prev" = "-F" ] && vl_fmt="$vl_a"
      vl_prev="$vl_a"
    done
    while read -r vl_pid vl_id; do
      [ -n "$vl_pid" ] || continue
      printf '%s\n' "$vl_fmt" | sed -e "s/#{pane_pid}/$vl_pid/g" -e "s/#{pane_id}/$vl_id/g"
    done < "$HOME/panes"
    ;;
esac
exit 0
"#;

struct ShRun {
    stdout: String,
    finished_on_its_own: bool,
    /// 偽の tmux が受けた呼び出し(先頭の `-u` は外す)。
    calls: Vec<Vec<String>>,
}

/// `/bin/sh -c <command>` の 1 回(sshd 無し)。偽の tmux は `$HOME/.local/bin`(PATH には入れない。`.profile` でログインシェルの PATH の先頭)。
fn run_on_fake_remote(command: &str, panes: &str) -> ShRun {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().canonicalize().unwrap();
    let bin = home.join(".local/bin");
    std::fs::create_dir_all(&bin).unwrap();
    std::fs::write(bin.join("tmux"), FAKE_TMUX_PANES).unwrap();
    make_executable(&bin.join("tmux"));
    std::fs::write(home.join("panes"), panes).unwrap();
    std::fs::write(home.join(".profile"), "PATH=\"$HOME/.local/bin:$PATH\"\nexport PATH\n").unwrap();
    let sock = home.join("sock");
    std::fs::create_dir_all(&sock).unwrap();
    let mut child: Child = Command::new("/bin/sh")
        .arg("-c")
        .arg(command)
        .env_clear()
        .env("HOME", &home)
        .env("ZDOTDIR", &home)
        .env("SHELL", "/bin/sh")
        .env("PATH", "/usr/bin:/bin")
        .env("TERM", "dumb")
        .env("TMUX_TMPDIR", &sock)
        .current_dir(&home)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .expect("spawn /bin/sh");
    let mut stdout = child.stdout.take().unwrap();
    let (tx, rx) = mpsc::channel::<String>();
    std::thread::spawn(move || {
        let mut buf = String::new();
        let _ = stdout.read_to_string(&mut buf);
        let _ = tx.send(buf);
    });
    let started = Instant::now();
    let deadline = Duration::from_secs(20);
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
    let stdout = rx.recv_timeout(Duration::from_secs(3)).unwrap_or_default();
    let raw = std::fs::read(home.join("calls")).unwrap_or_default();
    let mut calls: Vec<Vec<String>> = Vec::new();
    let mut current: Vec<String> = Vec::new();
    for word in raw.split(|b| *b == 0) {
        let word = String::from_utf8(word.to_vec()).unwrap();
        if word == "\u{1e}" {
            if current.first().is_some_and(|w| w == "-u") {
                current.remove(0);
            }
            calls.push(std::mem::take(&mut current));
        } else {
            current.push(word);
        }
    }
    ShRun { stdout, finished_on_its_own, calls }
}

fn calls_of<'a>(run: &'a ShRun, sub: &str) -> Vec<&'a Vec<String>> {
    run.calls.iter().filter(|c| c.first().is_some_and(|w| w == sub)).collect()
}

fn target_of(call: &[String]) -> Option<&str> {
    call.iter().position(|w| w == "-t").and_then(|i| call.get(i + 1)).map(String::as_str)
}

const PANES: &str = "42 %1\n4242 %7\n14242 %9\n600 %3\n";

/// 契約12: pid がちょうど一致するペインのウィンドウとペインに切り替える。tmux はログインシェルの PATH で見つける。
#[test]
fn ac108_9_the_select_command_switches_to_the_window_and_the_pane_of_that_pid() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }
    let cmd = remote_select_pane_command(4242).expect("a pane pid");
    let run = run_on_fake_remote(&cmd, PANES);
    assert!(run.finished_on_its_own, "the command finishes on its own: {cmd}");
    let lists = calls_of(&run, "list-panes");
    assert!(!lists.is_empty(), "the panes are listed: {:?}", run.calls);
    for call in &lists {
        assert!(call.iter().any(|w| w == "-a"), "every session's panes (-a): {call:?}");
        let fmt = call.iter().position(|w| w == "-F").and_then(|i| call.get(i + 1)).map(String::as_str).unwrap_or("");
        assert!(fmt.contains("#{pane_pid}") && fmt.contains("#{pane_id}"), "each pane's pid and id: {call:?}");
    }
    let windows: Vec<Option<&str>> = calls_of(&run, "select-window").into_iter().map(|c| target_of(c)).collect();
    let panes: Vec<Option<&str>> = calls_of(&run, "select-pane").into_iter().map(|c| target_of(c)).collect();
    assert_eq!(windows, [Some("%7")], "the window of the pane of 4242 (not 42's %1, not 14242's %9): {:?}", run.calls);
    assert_eq!(panes, [Some("%7")], "that pane: {:?}", run.calls);
    let _ = &run.stdout;

    let run = run_on_fake_remote(&remote_select_pane_command(42).unwrap(), PANES);
    assert_eq!(calls_of(&run, "select-pane").into_iter().map(|c| target_of(c)).collect::<Vec<_>>(), [Some("%1")], "42 is 42 exactly: {:?}", run.calls);
}

#[test]
fn ac108_9_the_select_command_selects_nothing_when_no_pane_has_that_pid_and_does_nothing_else() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }
    let run = run_on_fake_remote(&remote_select_pane_command(5555).unwrap(), PANES);
    assert!(run.finished_on_its_own);
    assert!(calls_of(&run, "select-window").is_empty() && calls_of(&run, "select-pane").is_empty(), "no pane of 5555: nothing is selected: {:?}", run.calls);

    let run = run_on_fake_remote(&remote_select_pane_command(600).unwrap(), PANES);
    for call in &run.calls {
        let sub = call.first().map(String::as_str).unwrap_or("");
        assert!(
            ["list-panes", "select-window", "select-pane", "-V"].contains(&sub),
            "only the panes are read and one pane selected (no {sub}): {:?}",
            run.calls
        );
    }
    for bad in [0, 1, -1, -600] {
        assert!(remote_select_pane_command(bad).is_err(), "{bad} is no pane's pid");
    }
}

// ---------------------------------------------------------------------------
// AC-108-9 (j): claude attach をリモートで(偽の ssh と偽の claude)
// ---------------------------------------------------------------------------

fn run_to_end(mut command: Command, limit: Duration) -> (Option<i32>, String, String) {
    let mut child = command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().expect("spawn");
    let mut stdout = child.stdout.take().unwrap();
    let mut stderr = child.stderr.take().unwrap();
    let out_reader = std::thread::spawn(move || {
        let mut buf = String::new();
        let _ = stdout.read_to_string(&mut buf);
        buf
    });
    let err_reader = std::thread::spawn(move || {
        let mut buf = String::new();
        let _ = stderr.read_to_string(&mut buf);
        buf
    });
    let deadline = Instant::now() + limit;
    let status = loop {
        if let Some(status) = child.try_wait().unwrap() {
            break status;
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            panic!("the command must finish on its own within {limit:?}");
        }
        std::thread::sleep(Duration::from_millis(20));
    };
    (status.code(), out_reader.join().unwrap(), err_reader.join().unwrap())
}

fn words_of(record: &Path) -> Vec<String> {
    let raw = std::fs::read(record).expect("the fake recorded its arguments");
    let mut words: Vec<String> = raw.split(|b| *b == 0).map(|w| String::from_utf8(w.to_vec()).unwrap()).collect();
    if words.last().is_some_and(|w| w.is_empty()) {
        words.pop();
    }
    words
}

/// ログインシェルの引数(-l -c <行>)の行を、偽の ssh だけが PATH にある /bin/sh で動かし、ssh が受けた語を返す。
fn ssh_args_of(args: &[String], dir: &Path) -> Vec<String> {
    assert_eq!(args.len(), 3, "the login shell's arguments: -l -c <line>: {args:?}");
    assert_eq!(&args[..2], ["-l", "-c"], "{args:?}");
    let line = &args[2];
    assert!(line.starts_with("exec ssh "), "the line runs ssh from the login shell's PATH (`exec ssh -t …`): {line}");
    let bin = dir.join("ssh-bin");
    std::fs::create_dir_all(&bin).unwrap();
    std::fs::write(bin.join("ssh"), "#!/bin/sh\nprintf '%s\\0' \"$@\" > \"$VL_SSH_ARGS\"\n").unwrap();
    make_executable(&bin.join("ssh"));
    let record = dir.join("ssh-args");
    let _ = std::fs::remove_file(&record);
    let mut command = Command::new("/bin/sh");
    command.arg("-c").arg(line).env_clear().env("PATH", &bin).env("VL_SSH_ARGS", &record);
    let (code, _, stderr) = run_to_end(command, Duration::from_secs(10));
    assert_eq!(code, Some(0), "the line ran the fake ssh: {stderr}");
    words_of(&record)
}

/// ssh の後ろの語をリモートと同じく空白でつなぎ、/bin/sh -c に読ませて、偽の claude が受けた引数を返す。
fn remote_claude_args_of(remote_words: &[String], dir: &Path) -> Vec<String> {
    let joined = remote_words.join(" ");
    let record = dir.join("claude-args");
    let _ = std::fs::remove_file(&record);
    let mut command = Command::new("/bin/sh");
    command.arg("-c").arg(&joined).env_clear().env("PATH", "/usr/bin:/bin").env("VL_CLAUDE_ARGS", &record);
    let (code, _, stderr) = run_to_end(command, Duration::from_secs(10));
    assert_eq!(code, Some(0), "the remote shell ran the fake claude: {joined}: {stderr}");
    words_of(&record)
}

/// リモートの claude の絶対パス(空白・一重引用・`$` を含むフォルダに置いて、一重引用で包まれていることを確かめる)。
fn fake_claude(dir: &Path) -> String {
    let odd = dir.join("bin dir 'q' $HOME");
    std::fs::create_dir_all(&odd).unwrap();
    let claude = odd.join("claude");
    std::fs::write(&claude, "#!/bin/sh\nprintf '%s\\0' \"$@\" > \"$VL_CLAUDE_ARGS\"\n").unwrap();
    make_executable(&claude);
    claude.to_str().unwrap().to_string()
}

/// 契約12 (j): `ssh -t <ホスト> '<claude>' attach '<id>'`。ホストの書き方(user・port)は SSH Machines のまま。
#[test]
fn ac108_9_the_remote_claude_attach_runs_ssh_t_host_claude_attach_id() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let claude = fake_claude(dir.path());
    for (host, prefix) in [("nas", vec!["-t", "nas"]), ("alice@nas:2222", vec!["-t", "-p", "2222", "alice@nas"])] {
        let args = remote_claude_attach_args(host, &claude, "d14cba8b", None).unwrap_or_else(|e| panic!("{host}: {e}"));
        let ssh = ssh_args_of(&args, dir.path());
        assert!(ssh.len() > prefix.len(), "ssh got a remote command: {ssh:?}");
        assert_eq!(&ssh[..prefix.len()], prefix.as_slice(), "{host}: ssh's options and destination");
        let remote = ssh[prefix.len()..].to_vec();
        assert!(remote.join(" ").contains("'d14cba8b'"), "the id is single-quoted for the remote shell: {remote:?}");
        assert_eq!(remote_claude_args_of(&remote, dir.path()), ["attach", "d14cba8b"], "{host}: claude gets `attach <id>`, one word each");
    }
}

#[test]
fn ac108_9_the_remote_claude_attach_refuses_a_bad_host_id_or_claude_path() {
    let claude = "/usr/local/bin/claude";
    assert!(remote_claude_attach_args("nas", claude, "d14cba8b", None).is_ok());
    assert!(remote_claude_attach_args("nas", claude, "d14cba8b", Some("/usr/local/bin:/usr/bin:/bin")).is_ok());
    for host in ["-oProxyCommand=touch", "-p", "", "a b", "nas;touch", "@nas", "nas:abc"] {
        assert!(remote_claude_attach_args(host, claude, "d14cba8b", None).is_err(), "host {host:?} must be refused");
        assert!(remote_claude_attach_args(host, claude, "d14cba8b", Some("/usr/bin:/bin")).is_err(), "host {host:?} must be refused (a good PATH changes nothing)");
    }
    let long = "x".repeat(65);
    for id in ["", "-rf", "a b", "a;b", "$(touch x)", "a'b", long.as_str()] {
        assert!(!is_claude_attach_id(id), "fixture: {id:?} is not an id");
        assert!(remote_claude_attach_args("nas", claude, id, None).is_err(), "id {id:?} must be refused");
        assert!(remote_claude_attach_args("nas", claude, id, Some("/usr/bin:/bin")).is_err(), "id {id:?} must be refused (a good PATH changes nothing)");
    }
    for path in ["claude", "~/bin/claude", "", "bin/claude"] {
        assert!(remote_claude_attach_args("nas", path, "d14cba8b", None).is_err(), "claude {path:?} must be an absolute path");
        assert!(remote_claude_attach_args("nas", path, "d14cba8b", Some("/usr/bin:/bin")).is_err(), "claude {path:?} must be an absolute path (a good PATH changes nothing)");
    }
}

/// 契約12: つないだ記録はホストと id の組。手元の id と混ざらない・ホストが違えば別。
#[test]
fn ac108_9_the_attach_record_of_a_remote_session_is_by_host_and_id() {
    let mini = remote_attach_key("mini", "d14cba8b");
    assert_ne!(mini, "d14cba8b", "never the local id");
    assert!(!is_claude_attach_id(&mini), "never the shape of a local id: {mini:?}");
    assert_ne!(mini, remote_attach_key("alice@mini", "d14cba8b"), "another host");
    assert_ne!(mini, remote_attach_key("mini", "d14cba8c"), "another id");
    assert_eq!(mini, remote_attach_key("mini", "d14cba8b"), "the same pair, the same key");

    let table = ClaudeAttachState::default();
    table.register("vellis-2", 9, &mini);
    table.register("main", 3, "d14cba8b");
    assert_eq!(table.locate(&mini), Some(("vellis-2".to_string(), 9)), "the remote tab is found by its pair");
    assert_eq!(table.locate("d14cba8b"), Some(("main".to_string(), 3)), "the local tab of the same id is its own");
    assert_eq!(table.locate(&remote_attach_key("other", "d14cba8b")), None);
}

// ===========================================================================
// 契約12・13: 答えの JSON(host は ssh の root のときだけ)
// ===========================================================================

#[test]
fn ac108_9_the_answer_of_a_press_carries_the_host_of_an_ssh_root_only() {
    use serde_json::json;
    let answer = |open: AgentPanelOpen, host: Option<&str>| serde_json::to_value(AgentPanelOpenAnswer { open, host: host.map(str::to_string) }).unwrap();
    assert_eq!(
        answer(AgentPanelOpen::Tmux { session: "coo".into() }, Some("alice@mini:2222")),
        json!({ "action": "tmux", "session": "coo", "host": "alice@mini:2222" })
    );
    assert_eq!(
        answer(AgentPanelOpen::Attach { id: "d14cba8b".into(), name: "nightly".into() }, Some("mini")),
        json!({ "action": "attach", "id": "d14cba8b", "name": "nightly", "host": "mini" })
    );
    // 手元の root: 今の答えと同じ JSON(host の鍵は無い)。
    for open in [
        AgentPanelOpen::Shown,
        AgentPanelOpen::Tmux { session: "coo".into() },
        AgentPanelOpen::Attach { id: "d14cba8b".into(), name: "nightly".into() },
        AgentPanelOpen::Notice { text: AGENT_PANE_NOT_FOUND_MESSAGE.into() },
        AgentPanelOpen::Nothing,
    ] {
        assert_eq!(answer(open.clone(), None), serde_json::to_value(&open).unwrap(), "{open:?}: as before, flat");
    }
}

#[test]
fn ac108_10_the_answer_of_a_new_session_carries_the_host_of_an_ssh_root_only() {
    use serde_json::json;
    let made = |host: Option<&str>| {
        serde_json::to_value(AgentPanelCreated { created: TmuxCreated { id: "$11".into(), name: "notes-2".into() }, host: host.map(str::to_string) })
            .unwrap()
    };
    assert_eq!(made(Some("mini")), json!({ "id": "$11", "name": "notes-2", "host": "mini" }));
    assert_eq!(made(None), json!({ "id": "$11", "name": "notes-2" }), "a local root: as before");
}

// ===========================================================================
// AC-108-12(契約12b): Agents の窓のリモートの行もセッションの key を渡す(要件103 の root_open_plan)
// ===========================================================================

fn rooted(key: &str, origin: Origin, root: &str) -> AgentRow {
    let mut row = agent_row(key, origin, Some(root));
    row.root = Some(RowRoot { path: root.to_string(), display_path: root.to_string() });
    row
}

fn remote_machine(host: &str, rows: Vec<AgentRow>) -> RemoteMachine {
    let mut machine = RemoteMachine::new(host);
    machine.apply_rows(rows, NOW);
    machine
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

fn w(label: &str, root: &str) -> WindowRoot {
    WindowRoot { label: label.to_string(), root: Some(root.to_string()) }
}

#[test]
fn ac108_12_a_remote_row_hands_its_key_to_the_ssh_root_window_found_or_opened() {
    let far_tmux = rooted("remote:mini:pid:700", tmux_origin(Some("coo")), "/home/alice/notes");
    let far_bg = rooted("remote:mini:bg:d14cba8b", Origin::Background { tty: None }, "/home/alice/notes");
    let far_other = rooted("remote:mini:pid:820", Origin::Other { tty: None }, "/home/alice/notes");
    let build = rooted("remote:alice@build:2222:pid:7", tmux_origin(Some("ci")), "/srv/app");
    let snapshot = snapshot_of(Vec::new(), &[remote_machine("mini", vec![far_tmux, far_bg, far_other]), remote_machine("alice@build:2222", vec![build])]);

    for key in ["remote:mini:pid:700", "remote:mini:bg:d14cba8b", "remote:mini:pid:820"] {
        assert_eq!(
            root_open_plan(&snapshot, key, &[], &[]),
            Some(RootOpenPlan::Open { root: "ssh://mini/home/alice/notes".to_string(), session_key: Some(key.to_string()) }),
            "{key}: a new ssh root window is handed the row's key (it shows the session through the panel's function)"
        );
        assert_eq!(
            root_open_plan(&snapshot, key, &[w("vellis-3", "ssh://mini/home/alice/notes")], &[]),
            Some(RootOpenPlan::Focus { label: "vellis-3".to_string(), session_key: Some(key.to_string()) }),
            "{key}: the window of that ssh root comes to the front and is handed the key"
        );
    }
    assert_eq!(
        root_open_plan(&snapshot, "remote:alice@build:2222:pid:7", &[], &[]),
        Some(RootOpenPlan::Open { root: "ssh://alice@build:2222/srv/app".to_string(), session_key: Some("remote:alice@build:2222:pid:7".to_string()) })
    );
    // 要件106 の worktree の窓を選ぶ道を通っても同じ(リモートの行は .git を尋ねない)。
    let asked = std::cell::RefCell::new(0usize);
    let git_at = |_: &str| -> GitEntry {
        *asked.borrow_mut() += 1;
        GitEntry::Missing
    };
    let lookup = RowWorktrees::new(HOME, &git_at);
    assert_eq!(
        lookup.root_open_plan(&snapshot, "remote:mini:pid:700", &[w("vellis-3", "ssh://mini/home/alice/notes")], &[]),
        Some(RootOpenPlan::Focus { label: "vellis-3".to_string(), session_key: Some("remote:mini:pid:700".to_string()) })
    );
    assert_eq!(*asked.borrow(), 0, "a remote row never asks this Mac's .git");
    // 前に出る窓の一覧(説明の文言)の決め方は変わらない。
    assert_eq!(
        keys_with_root_window(&snapshot, &[w("vellis-3", "ssh://mini/home/alice/notes")]).into_iter().collect::<BTreeSet<_>>(),
        ["remote:mini:bg:d14cba8b", "remote:mini:pid:700", "remote:mini:pid:820"].into_iter().map(str::to_string).collect::<BTreeSet<_>>()
    );
}

/// 契約12b: 渡す key は Agents の窓の行の key そのもの。パネルの行(要件94 の読み方で同じホストの名前)の key と同じ形
/// (`remote:<host>:…`)なので、行き先の窓のパネルが同じ key で引ける。
#[test]
fn ac108_12_the_key_handed_over_is_the_one_the_panel_lists() {
    let (rows, _, _, _) = remote_fixture();
    let panel = remote_panel_rows(&rows, "/home/alice/notes", Some(HOME));
    let snapshot = snapshot_of(
        Vec::new(),
        &[remote_machine("mini", panel.iter().map(|r| {
            let mut r = r.clone();
            r.root = Some(RowRoot { path: "/home/alice/notes".into(), display_path: "~/notes".into() });
            r
        }).collect())],
    );
    for row in &panel {
        match root_open_plan(&snapshot, &row.key, &[], &[]) {
            Some(RootOpenPlan::Open { session_key: Some(handed), .. }) => {
                assert!(panel.iter().any(|r| r.key == handed), "{handed} is a key of the panel's rows")
            }
            other => panic!("{}: a remote row opens its ssh root with its key: {other:?}", row.key),
        }
    }
}

// ===========================================================================
// 配線(走査): agent_panel_list(AC-108-8・契約11・14・15)
// ===========================================================================

#[test]
fn ac108_8_agent_panel_list_reads_the_windows_ssh_host_without_the_registration() {
    let text = reach("agent_panel_list", 4, LOCAL_WAY);
    for needle in [
        "ssh_root_target(",
        "REMOTE_COMMAND",
        "run_fixed_command(",
        "parse_remote_output(",
        "remote_rows_with_facts(",
        "attach_tmux_sessions(",
        "remote_root_display(",
        "remote_failure_message(",
    ] {
        assert!(text.contains(needle), "agent_panel_list on an ssh root reaches `{needle}`");
    }
    // Issue #1022(2026-12-13 書き換え): 範囲の関数は、cwd の範囲(`remote_panel_rows(`)か、それに外の worktree の行を足した
    // `remote_panel_rows_and_worktrees(` のどちらか(acceptance_issue1022.rs が後者を求める)。
    assert!(
        text.contains("remote_panel_rows(") || text.contains("remote_panel_rows_and_worktrees("),
        "agent_panel_list on an ssh root reaches the panel's range (`remote_panel_rows(` / `remote_panel_rows_and_worktrees(`)"
    );
    for forbidden in ["check_registered_host(", "remote_tmux_host_check(", "read_remote_hosts(", "configured_hosts("] {
        assert!(
            !text.contains(forbidden),
            "the window's own host needs no entry in agents.remoteHosts (契約11・(b)): the ssh root's way must not reach `{forbidden}`"
        );
    }
    let body = fn_body(&panel_commands_code(), "agent_panel_list");
    assert!(!body.contains("Root::Remote(_) => (Vec::new()"), "an ssh root no longer answers no rows");
}

/// 契約15: パネルの読みは Agents の窓の一覧(AgentsState のリモートのマシン・pollers)に書き込まない。
#[test]
fn ac108_8_the_panels_read_leaves_the_agents_windows_list_alone() {
    for cmd in ["agent_panel_list", "agent_panel_open", "claude_attach_open"] {
        let text = reach(cmd, 4, LOCAL_WAY);
        for forbidden in ["apply_remote_result(", "apply_rows(", "apply_failure(", "set_remote_hosts(", "configured_hosts(", "RemotePollers"] {
            assert!(!text.contains(forbidden), "{cmd}: the Agents window's list is not touched (`{forbidden}`)");
        }
    }
}

// ===========================================================================
// 配線(走査): agent_panel_open(AC-108-9・12・契約12・12b)
// ===========================================================================

#[test]
fn ac108_9_agent_panel_open_plans_a_remote_row_and_selects_its_pane() {
    let code = panel_commands_code();
    let text = reach("agent_panel_open", 4, LOCAL_WAY);
    for needle in [
        "ssh_root_target(",
        "remote_agent_pane_pid(",
        "remote_open_plan(",
        "remote_select_pane_command(",
        "run_fixed_command(",
        "remote_attach_key(",
        "AGENT_PANE_NOT_FOUND_MESSAGE",
    ] {
        assert!(text.contains(needle), "agent_panel_open on an ssh root reaches `{needle}`");
    }
    // 契約12b: Agents の窓から開いた新しい窓はまだパネルが読んでいない → 控えに無ければ 1 回読み直す。
    for needle in ["REMOTE_COMMAND", "parse_remote_output("] {
        assert!(text.contains(needle), "a key not in the kept read is read again once (`{needle}`)");
    }
    assert!(!text.contains("check_registered_host("), "the window's own host needs no registration");
    assert_eq!(fn_return(&code, "agent_panel_open"), "Result<AgentPanelOpenAnswer,String>", "the answer carries the host of an ssh root");
    let params = squash(&command_params(&code, "agent_panel_open"));
    assert!(params.contains("key:String") && !params.contains("host"), "the page sends the key only (契約16): {params}");
}

// ===========================================================================
// 配線(走査): agent_panel_new_session(AC-108-10・契約13)
// ===========================================================================

#[test]
fn ac108_10_the_new_session_of_an_ssh_root_is_made_on_its_machine() {
    let code = panel_commands_code();
    let body = fn_body(&code, "agent_panel_new_session");
    assert!(!body.contains("TMUX_REMOTE_ROOT_MESSAGE"), "an ssh root's window makes the agent's session on its machine (no longer refused)");
    let text = reach("agent_panel_new_session", 4, LOCAL_WAY);
    for needle in ["ssh_root_target(", "remote_new_session_command(", "run_fixed_command(", "tmux_launch("] {
        assert!(text.contains(needle), "agent_panel_new_session on an ssh root reaches `{needle}` (契約5 と同じ道)");
    }
    assert!(!text.contains("check_registered_host("), "the window's own host needs no registration");
    assert_eq!(fn_return(&code, "agent_panel_new_session"), "Result<AgentPanelCreated,String>", "the answer carries the host of an ssh root");
    let params = squash(&command_params(&code, "agent_panel_new_session"));
    for forbidden in ["host:", "path:", "root:"] {
        assert!(!params.contains(forbidden), "the host and the folder are Rust's (契約16): {params}");
    }
}

// ===========================================================================
// 配線(走査): claude_attach_open(AC-108-9 (j)・契約12・16)
// ===========================================================================

#[test]
fn ac108_9_claude_attach_open_attaches_on_the_windows_ssh_host() {
    let code = panel_commands_code();
    let text = reach("claude_attach_open", 4, LOCAL_WAY);
    for needle in ["ssh_root_target(", "remote_claude_attach_args(", "remote_attach_key(", "claude_attach_check("] {
        assert!(text.contains(needle), "claude_attach_open on an ssh root reaches `{needle}`");
    }
    assert!(!text.contains("check_registered_host("), "the window's own host needs no registration");
    let params = squash(&command_params(&code, "claude_attach_open"));
    assert!(!params.contains("host"), "the host is decided in Rust from the window's root (契約16・acceptance_req102b の引数の固定): {params}");
    let body = fn_body(&code, "claude_attach_open");
    let spawn = body.find(".spawn(").expect("the attach still runs on a PTY of the TerminalManager");
    let check = body.find("claude_attach_check(").expect("the id is checked (as before)");
    assert!(check < spawn, "checked before anything runs");
}

// ===========================================================================
// 契約16・不変: command は足さない・Agents の窓の command の集合は今のまま
// ===========================================================================

#[test]
fn ac108_16_no_command_is_added() {
    let code = panel_commands_code();
    assert_eq!(code.matches("#[tauri::command]").count(), 5, "commands/agent_panel.rs keeps its 5 commands");
    let lists = generate_handler_lists(&code_of("src/lib.rs"));
    assert_eq!(lists.len(), 2, "the two handler lists of lib.rs");
    let expected: BTreeSet<&str> = [
        "agents_snapshot",
        "agents_focus_session",
        "agents_set_always_on_top",
        "agents_mark_read",
        "agents_show_window",
        "agents_report_records",
        "agents_terminal_shown",
        "agents_ssh_hosts",
        "agents_set_remote_hosts",
        "agent_panel_list",
        "agent_panel_set_shown",
        "agent_panel_open",
        "agent_panel_new_session",
        "claude_attach_open",
        "agents_open_root",
        "agents_root_windows",
        "agent_root_pending",
        // 要件107(確認済み・先に main に入った)の command。要件108 が足したものではない
        "terminal_ssh_status",
        // 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1 (h)・契約3): 要件110 の command(行を終わらせる)。要件108 が足したものではない
        "agents_end_session",
        // 要件104 で改めた(2026-12-13・docs/requirements/req-104.md「要件側更新の承認」3): 帯の棒から Usage の窓を開く command。要件108 が足したものではない
        // (同じ要件104 の usage_limits・usage_report は名前に agent・claude・remote・ssh を含まないので、この集合の外)
        "agents_open_usage",
        // 要件124 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-124.md 契約3 の 4・5): Agents の窓の組の Show Window の command。要件108 が足したものではない
        "agents_show_root_window",
        // 要件125 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-125.md 契約3 の 1): Agents の窓のマシンの見出しの New Window の command。要件108 が足したものではない
        "agents_new_window",
        // 要件129 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-129.md 契約2 の 5): マシンに結びついた Dashboard のリモートのフォルダの一覧の
        // command(名前に remote を含む)。要件108 が足したものではない
        "list_remote_folders",
    ]
    .into_iter()
    .collect();
    for list in &lists {
        let named: BTreeSet<&str> = list
            .iter()
            .map(String::as_str)
            .filter(|n| n.contains("agent") || n.contains("claude") || n.contains("remote") || n.contains("ssh"))
            .collect();
        assert_eq!(named, expected, "no command of agents, claude, remote machines or ssh is added: {list:?}");
    }
}

// ===========================================================================
// 直しの周(2026-12-13): reviewer の L1・/code-review の指摘2・4
// ===========================================================================

/// L1 → 要件111 で改めた(2026-12-19・区分=仕様の変更に合わせる。根拠= req-111.md 契約2 の 3・14〔Sessions のパネルの tmux の
/// セッションの行は、そのマシンの読みのすべてのエージェントを子の行に持ち、子の行は押して開ける〕と、手元の `agent_panel_open` が
/// この Mac のすべての行〔`local_rows(`〕で引くこと。オーケストレーターの指示 P1)。
/// 前の名前= `ac108_9_l1_a_key_outside_the_root_is_not_found_by_a_press`。前の期待= 「root の外の行の key は押しても何もしない
/// (範囲 `remote_panel_rows` で引く)」。後の期待= 「押したときはそのマシンの読みのすべての行から key で引く(`remote_panel_row`):
/// root の外の行も、root の下の行も引けて、引けた行は `remote_open_plan` で開く先がある。ほかのホストの key・手元の key・パスは引けない。
/// 読みと違うホストを渡しても引けない」。`remote_panel_rows`(一覧の範囲)そのものの期待は ac108_8 が今のまま固定している。
#[test]
fn ac108_9_l1_a_key_outside_the_root_is_found_by_a_press_on_the_same_machine() {
    let (rows, sessions, ps_entries, panes) = remote_fixture();
    let facts = facts_from_ps(&ps_entries);
    let parent_of = |pid: i32| facts.get(&pid).map(|f| f.parent);
    let read = RemotePanelRead {
        rows: rows.clone(),
        sessions: sessions.clone(),
        parents: facts.iter().map(|(pid, f)| (*pid, f.parent)).collect(),
        tmux_panes: panes.clone(),
        home: Some(HOME.to_string()),
        claude: "/usr/local/bin/claude".to_string(),
        path: None,
        worktrees: Default::default(),
    };
    let lookup = |key: &str| remote_panel_row(&read, "mini", key);

    let outside: Vec<&AgentRow> = rows
        .iter()
        .filter(|r| matches!(r.cwd.as_deref(), Some("~/notes-other") | Some("/srv/elsewhere")))
        .collect();
    assert_eq!(outside.len(), 2, "fixture: ~/notes-other (pid 820, tmux の外) and /srv/elsewhere (Background e0e0e0e0): {:?}", keys(&rows));
    for row in outside {
        assert!(
            remote_panel_rows(&rows, "/home/alice/notes", Some(HOME)).iter().all(|r| r.key != row.key),
            "fixture: {} is outside the root's range (the list leaves it out)",
            row.key
        );
        let found = lookup(&row.key);
        assert_eq!(found.as_ref(), Some(row), "{}: outside the root, a press on the same machine finds the row", row.key);
        let pane = row.pid.and_then(|pid| remote_agent_pane_pid(pid, &parent_of, &panes));
        assert!(remote_open_plan(found.as_ref().unwrap(), &sessions, pane).is_some(), "{}: … and it opens something", row.key);
    }
    for row in &rows {
        assert_eq!(lookup(&row.key).as_ref(), Some(row), "{}: every row of the machine's read is found, unchanged", row.key);
        assert_eq!(remote_panel_row(&read, "build", &row.key), None, "{}: asked for another host, the row is not found", row.key);
    }
    for key in ["remote:other:pid:700", "pid:700", "", "/home/alice/notes"] {
        assert_eq!(lookup(key), None, "{key:?}: another host's key, a local key or a path finds nothing");
    }
}

/// L1(走査)→ 要件111 で改めた(2026-12-19・区分=仕様の変更に合わせる。根拠= 上と同じ)。
/// 前の名前= `ac108_9_l1_the_press_looks_the_key_up_in_the_range_only`。前の期待= 「`remote_row_of` は範囲(`remote_panel_rows(` か
/// `remote_panel_rows_and_worktrees(`)を通して引き、マシンのすべての行からは引かない」。後の期待= 「`remote_row_of` は控えでも
/// 読み直しでも `remote_panel_row(`(そのマシンの読みのすべての行・そのマシンの key だけ)で引き、範囲の関数では絞らない」。
/// 「押したときは `remote_row_of` で引き、引けなければ `AgentPanelOpen::Nothing`」は今のまま。
#[test]
fn ac108_9_l1_the_press_looks_the_key_up_in_every_row_of_the_machine() {
    let code = panel_commands_code();
    let body = fn_body(&code, "remote_row_of");
    assert!(body.contains("remote_panel_row("), "remote_row_of looks the key up with remote_panel_row (every row of the machine's read)");
    for range in ["remote_panel_rows(", "remote_panel_rows_and_worktrees("] {
        assert!(!body.contains(range), "remote_row_of no longer narrows the rows to the panel's range (`{range}`)");
    }
    let open = squash(&fn_body(&code, "open_ssh_root_row"));
    let at = open.find("remote_row_of(").expect("a press of an ssh root looks its row up with remote_row_of");
    let after: String = open[at..].chars().take(160).collect();
    assert!(after.contains("AgentPanelOpen::Nothing"), "a key not found answers nothing: {after}");
}

// ---------------------------------------------------------------------------
// /code-review 指摘2: 控えの古さ(押す前・attach の前)
// ---------------------------------------------------------------------------

fn panel_read(claude: &str) -> Arc<RemotePanelRead> {
    Arc::new(RemotePanelRead {
        rows: Vec::new(),
        sessions: Vec::new(),
        parents: HashMap::new(),
        tmux_panes: HashMap::new(),
        home: Some(HOME.to_string()),
        claude: claude.to_string(),
        path: None,
        // Issue #1022: the read's worktree folders (the field was added; nothing here looks at it).
        worktrees: Default::default(),
    })
}

fn claude_of(read: Option<Arc<RemotePanelRead>>) -> Option<String> {
    read.map(|read| read.claude.clone())
}

#[test]
fn review2_a_kept_read_is_used_for_5_seconds_only() {
    assert_eq!(REMOTE_PANEL_READ_FRESH_MS, 5_000, "the panel's refresh interval (TMUX_REMOTE_REFRESH_INTERVAL_MS)");
    let page = read_source_or_empty("../src/lib/tmux-panel.ts");
    assert!(
        squash(&page).contains("exportconstTMUX_REMOTE_REFRESH_INTERVAL_MS=5000;"),
        "the page refreshes every 5 s too (the same length)"
    );
    for (age, fresh) in [(0, true), (1, true), (4_999, true), (5_000, true), (5_001, false), (15_000, false), (3_600_000, false)] {
        assert_eq!(remote_read_fresh(NOW, NOW + age), fresh, "read {age} ms ago");
    }
    assert!(!remote_read_fresh(NOW + 1, NOW), "a read dated after now (the clock went back) is read again");
    assert!(!remote_read_fresh(u64::MAX, 0));
    assert!(remote_read_fresh(0, 0));
}

#[test]
fn review2_the_kept_read_is_handed_out_while_it_is_fresh() {
    let reads = RemotePanelReads::default();
    assert_eq!(claude_of(reads.fresh("mini", NOW)), None, "nothing kept yet");
    let seq = reads.begin("mini");
    reads.keep("mini", seq, panel_read("/usr/bin/claude"), NOW);
    assert_eq!(claude_of(reads.fresh("mini", NOW)).as_deref(), Some("/usr/bin/claude"));
    assert_eq!(claude_of(reads.fresh("mini", NOW + REMOTE_PANEL_READ_FRESH_MS)).as_deref(), Some("/usr/bin/claude"), "5 s old: still used");
    assert_eq!(claude_of(reads.fresh("mini", NOW + REMOTE_PANEL_READ_FRESH_MS + 1)), None, "older than 5 s: read again before the press / the attach");
    assert_eq!(claude_of(reads.fresh("mini", NOW - 1)), None, "dated after now: read again");
    assert_eq!(claude_of(reads.fresh("build", NOW)), None, "another host has nothing kept");
    // 読み直した後は新しい時刻で使える。
    let again = reads.begin("mini");
    reads.keep("mini", again, panel_read("/opt/claude"), NOW + 60_000);
    assert_eq!(claude_of(reads.fresh("mini", NOW + 61_000)).as_deref(), Some("/opt/claude"));
}

/// 指摘2(走査): 押す前(`remote_row_of`)・attach の前(`remote_attach`)は、控えを古さを見て引く(古ければ読み直す)。
#[test]
fn review2_the_press_and_the_attach_take_a_fresh_read_only() {
    let code = panel_commands_code();
    for name in ["remote_row_of", "remote_attach"] {
        let body = fn_body(&code, name);
        assert!(body.contains(".fresh("), "{name}: the kept read is taken only while fresh (`.fresh(host, now)`)");
        assert!(body.contains("now_ms("), "{name}: its age is seen against now");
        assert!(body.contains("read_ssh_root("), "{name}: no fresh read → read again (as before)");
    }
    assert!(!code.contains(".kept("), "commands/agent_panel.rs never takes a kept read without seeing its age");
}

// ---------------------------------------------------------------------------
// /code-review 指摘4: 同じホストの読みが前後したとき、後に始めた読みが勝つ
// ---------------------------------------------------------------------------

#[test]
fn review4_reads_of_a_host_are_numbered_in_the_order_they_began() {
    let reads = RemotePanelReads::default();
    let a = reads.begin("mini");
    let b = reads.begin("mini");
    let c = reads.begin("mini");
    assert!(a < b && b < c, "the order they began: {a} {b} {c}");
    let x = reads.begin("build");
    let d = reads.begin("mini");
    assert!(c < d, "another host's read in between does not turn the numbers back: {c} {d} ({x})");
}

#[test]
fn review4_an_older_read_that_ends_later_does_not_overwrite_a_newer_one() {
    let reads = RemotePanelReads::default();
    let older = reads.begin("mini");
    let newer = reads.begin("mini");
    reads.keep("mini", newer, panel_read("/new/claude"), NOW + 100);
    reads.keep("mini", older, panel_read("/old/claude"), NOW);
    assert_eq!(claude_of(reads.fresh("mini", NOW + 200)).as_deref(), Some("/new/claude"), "the read begun later stays");
}

#[test]
fn review4_an_older_failure_does_not_forget_a_newer_read() {
    let reads = RemotePanelReads::default();
    let older = reads.begin("mini");
    let newer = reads.begin("mini");
    reads.keep("mini", newer, panel_read("/new/claude"), NOW);
    reads.forget("mini", older);
    assert_eq!(claude_of(reads.fresh("mini", NOW)).as_deref(), Some("/new/claude"), "the older read's failure leaves the newer read");
}

#[test]
fn review4_an_older_read_does_not_come_back_after_a_newer_failure() {
    let reads = RemotePanelReads::default();
    let older = reads.begin("mini");
    let newer = reads.begin("mini");
    reads.forget("mini", newer);
    reads.keep("mini", older, panel_read("/old/claude"), NOW);
    assert_eq!(claude_of(reads.fresh("mini", NOW)), None, "the machine could not be read last: no old row is pressed (契約8・14)");
}

#[test]
fn review4_reads_that_end_in_order_keep_and_forget_as_before() {
    let reads = RemotePanelReads::default();
    let first = reads.begin("mini");
    reads.keep("mini", first, panel_read("/first/claude"), NOW);
    assert_eq!(claude_of(reads.fresh("mini", NOW)).as_deref(), Some("/first/claude"));
    let second = reads.begin("mini");
    reads.keep("mini", second, panel_read("/second/claude"), NOW + 10);
    assert_eq!(claude_of(reads.fresh("mini", NOW + 10)).as_deref(), Some("/second/claude"), "a newer read replaces the kept one");
    let third = reads.begin("mini");
    reads.forget("mini", third);
    assert_eq!(claude_of(reads.fresh("mini", NOW + 10)), None, "a newer failure forgets the kept read");
    let fourth = reads.begin("mini");
    reads.keep("mini", fourth, panel_read("/fourth/claude"), NOW + 20);
    assert_eq!(claude_of(reads.fresh("mini", NOW + 20)).as_deref(), Some("/fourth/claude"), "a read after the failure is kept again");
    // 始めた読みが終わる前は、前の控えのまま。
    let _pending = reads.begin("mini");
    assert_eq!(claude_of(reads.fresh("mini", NOW + 20)).as_deref(), Some("/fourth/claude"), "beginning a read does not drop the kept one");
}

#[test]
fn review4_hosts_are_apart() {
    let reads = RemotePanelReads::default();
    let mini = reads.begin("mini");
    let build = reads.begin("build");
    reads.keep("build", build, panel_read("/build/claude"), NOW);
    reads.keep("mini", mini, panel_read("/mini/claude"), NOW);
    assert_eq!(claude_of(reads.fresh("mini", NOW)).as_deref(), Some("/mini/claude"), "a read of another host begun later does not make this one old");
    assert_eq!(claude_of(reads.fresh("build", NOW)).as_deref(), Some("/build/claude"));
    let later = reads.begin("build");
    reads.forget("build", later);
    assert_eq!(claude_of(reads.fresh("build", NOW)), None);
    assert_eq!(claude_of(reads.fresh("mini", NOW)).as_deref(), Some("/mini/claude"), "another host's failure leaves this host's read");
}

/// 指摘4(走査): `read_ssh_root` は読む前に番号を取り、その番号で keep・forget する。
#[test]
fn review4_read_ssh_root_numbers_its_read_before_running_it() {
    let body = fn_body(&panel_commands_code(), "read_ssh_root");
    let begin = body.find(".begin(").expect("read_ssh_root takes its number with `.begin(`");
    let run = body.find("run_remote(").expect("read_ssh_root still runs REMOTE_COMMAND with run_remote");
    assert!(begin < run, "the number is taken before the read runs (the order it began)");
    let flat = squash(&body);
    let keep = flat.find(".keep(").expect("a read is kept");
    let forget = flat.find(".forget(").expect("a failure forgets");
    let args = |at: usize| {
        let open = at + flat[at..].find('(').unwrap();
        flat[open + 1..matching_close(&flat, open)].to_string()
    };
    assert!(args(keep).matches(',').count() >= 3, "keep(host, seq, read, read_at): {}", args(keep));
    assert!(args(forget).matches(',').count() >= 1, "forget(host, seq): {}", args(forget));
}

// ---------------------------------------------------------------------------
// /code-review 2 回目 指摘1: リモートの claude-attach のタブは、読みの PATH で claude を動かす
// (sshd の既定の PATH では、`#!/usr/bin/env node` の claude は node を見つけられずに落ちる)
// ---------------------------------------------------------------------------

/// sshd がリモートのコマンドを動かすときの PATH(ログインでないシェル・既定の PATH)の代わり。
const SSHD_DEFAULT_PATH: &str = "/usr/bin:/bin";

/// 偽の claude の本体: 引数を NUL 区切りで `$VL_CLAUDE_ARGS` に、受けた `PATH` を `$VL_CLAUDE_PATH` に書く。
const FAKE_CLAUDE_BODY: &str = "printf '%s\\0' \"$@\" > \"$VL_CLAUDE_ARGS\"\nprintf '%s' \"$PATH\" > \"$VL_CLAUDE_PATH\"\n";

/// npm で入れた claude の代わり: `#!/usr/bin/env vl-fake-node` で始まり、`vl-fake-node`(中身は /bin/sh に渡すだけ)は
/// sshd の既定の PATH に無いフォルダ(`<dir>/node bin`。空白を含む)にだけある。返すのは (claude の絶対パス, node のフォルダ)。
fn fake_npm_claude(dir: &Path) -> (String, String) {
    let node_dir = dir.join("node bin");
    std::fs::create_dir_all(&node_dir).unwrap();
    std::fs::write(node_dir.join("vl-fake-node"), "#!/bin/sh\nexec /bin/sh \"$@\"\n").unwrap();
    make_executable(&node_dir.join("vl-fake-node"));
    let odd = dir.join("npm dir 'q' $HOME");
    std::fs::create_dir_all(&odd).unwrap();
    let claude = odd.join("claude");
    std::fs::write(&claude, format!("#!/usr/bin/env vl-fake-node\n{FAKE_CLAUDE_BODY}")).unwrap();
    make_executable(&claude);
    (claude.to_str().unwrap().to_string(), node_dir.to_str().unwrap().to_string())
}

/// PATH に頼らない偽の claude(素の sh)。受けた PATH を書く。
fn fake_plain_claude(dir: &Path) -> String {
    let odd = dir.join("plain dir 'q' $HOME");
    std::fs::create_dir_all(&odd).unwrap();
    let claude = odd.join("claude");
    std::fs::write(&claude, format!("#!/bin/sh\n{FAKE_CLAUDE_BODY}")).unwrap();
    make_executable(&claude);
    claude.to_str().unwrap().to_string()
}

struct RemoteClaudeRun {
    code: Option<i32>,
    stderr: String,
    /// 偽の claude が受けた引数(動かなければ None)。
    args: Option<Vec<String>>,
    /// 偽の claude が受けた PATH(動かなければ None)。
    path: Option<String>,
}

/// ssh の後ろの語をリモートと同じく空白でつなぎ、sshd の既定の PATH の /bin/sh -c に読ませる(cwd は `dir`)。
fn run_remote_words(remote_words: &[String], dir: &Path) -> RemoteClaudeRun {
    let joined = remote_words.join(" ");
    let args_file = dir.join("claude-args");
    let path_file = dir.join("claude-path");
    let _ = std::fs::remove_file(&args_file);
    let _ = std::fs::remove_file(&path_file);
    let mut command = Command::new("/bin/sh");
    command
        .arg("-c")
        .arg(&joined)
        .env_clear()
        .env("PATH", SSHD_DEFAULT_PATH)
        .env("HOME", dir)
        .env("VL_CLAUDE_ARGS", &args_file)
        .env("VL_CLAUDE_PATH", &path_file)
        .current_dir(dir);
    let (code, _, stderr) = run_to_end(command, Duration::from_secs(10));
    RemoteClaudeRun {
        code,
        stderr,
        args: args_file.exists().then(|| words_of(&args_file)),
        path: std::fs::read_to_string(&path_file).ok(),
    }
}

/// `remote_claude_attach_args` → ログインシェルの行を偽の ssh で受け → リモートのシェルで動かす。
fn attach_on_fake_remote(host: &str, claude: &str, id: &str, path: Option<&str>, dir: &Path) -> (Vec<String>, RemoteClaudeRun) {
    let args = remote_claude_attach_args(host, claude, id, path).unwrap_or_else(|e| panic!("{host} {path:?}: {e}"));
    let ssh = ssh_args_of(&args, dir);
    let prefix = if host.contains(':') { 4 } else { 2 };
    assert!(ssh.len() > prefix, "ssh got a remote command: {ssh:?}");
    let remote = ssh[prefix..].to_vec();
    let run = run_remote_words(&remote, dir);
    (remote, run)
}

/// 前提(偽の npm の claude): sshd の既定の PATH では動かない(node が見つからない)=指摘1 の落ち方をそのまま作れている。
#[test]
fn review_cr2_1_fixture_an_npm_claude_needs_the_path_of_the_read() {
    if !Path::new("/bin/sh").exists() || !Path::new("/usr/bin/env").exists() {
        eprintln!("skipped: no /bin/sh or /usr/bin/env");
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let dir = dir.path().canonicalize().unwrap();
    let (claude, node_dir) = fake_npm_claude(&dir);
    let bare = run_remote_words(&[shell_quote_for_test(&claude), "attach".into(), "d14cba8b".into()], &dir);
    assert!(bare.code != Some(0) && bare.args.is_none(), "with sshd's default PATH the npm-like claude cannot start: {:?} {}", bare.code, bare.stderr);
    let with = run_remote_words(
        &[format!("PATH={}", shell_quote_for_test(&format!("{node_dir}:{SSHD_DEFAULT_PATH}"))), shell_quote_for_test(&claude), "attach".into(), "d14cba8b".into()],
        &dir,
    );
    assert_eq!(with.code, Some(0), "with the folder of node on PATH it starts: {}", with.stderr);
    assert_eq!(with.args.as_deref(), Some(&["attach".to_string(), "d14cba8b".to_string()][..]));
}

/// テストの側の一重引用(製品の `shell_quote` と同じ形)。前提の確かめだけに使う。
fn shell_quote_for_test(s: &str) -> String {
    format!("'{}'", s.replace('\'', r"'\''"))
}

/// 指摘1: 読みの PATH を付けると、npm の claude もリモートで動き、claude の環境の PATH がちょうどその値になる。
#[test]
fn review_cr2_1_the_remote_attach_runs_claude_with_the_path_of_the_read() {
    if !Path::new("/bin/sh").exists() || !Path::new("/usr/bin/env").exists() {
        eprintln!("skipped: no /bin/sh or /usr/bin/env");
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let dir = dir.path().canonicalize().unwrap();
    let (claude, node_dir) = fake_npm_claude(&dir);
    let path = format!("{node_dir}:/opt/homebrew/bin:{SSHD_DEFAULT_PATH}");
    for host in ["nas", "alice@nas:2222"] {
        let (remote, run) = attach_on_fake_remote(host, &claude, "d14cba8b", Some(&path), &dir);
        assert_eq!(run.code, Some(0), "{host}: the claude-attach starts on the remote with the read's PATH: {remote:?}: {}", run.stderr);
        assert_eq!(run.args.as_deref(), Some(&["attach".to_string(), "d14cba8b".to_string()][..]), "{host}: claude gets `attach <id>`, one word each");
        assert_eq!(run.path.as_deref(), Some(path.as_str()), "{host}: claude's PATH is the read's PATH exactly");
    }
}

/// 指摘1: PATH の値はリモートの出力(信用しない)。引用・`;`・`$()`・バッククォート・空白などを含んでも 1 語のまま claude の環境に届き、
/// 何も実行されない。
#[test]
fn review_cr2_1_a_path_that_would_break_the_quoting_stays_one_word() {
    if !Path::new("/bin/sh").exists() || !Path::new("/usr/bin/env").exists() {
        eprintln!("skipped: no /bin/sh or /usr/bin/env");
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let dir = dir.path().canonicalize().unwrap();
    let (claude, node_dir) = fake_npm_claude(&dir);
    let tails = [
        "/it's here",
        "/a'; touch pwned1; echo '",
        "/$(touch pwned2)",
        "/`touch pwned3`",
        "/a b\"c\\d*?[x]~{y,z}",
        "/x' '$HOME' '",
        "/$HOME/${PATH}/&|<>#!",
    ];
    for tail in tails {
        let path = format!("{node_dir}:{tail}:{SSHD_DEFAULT_PATH}");
        let (remote, run) = attach_on_fake_remote("nas", &claude, "d14cba8b", Some(&path), &dir);
        assert_eq!(run.code, Some(0), "{tail:?}: claude starts: {remote:?}: {}", run.stderr);
        assert_eq!(run.args.as_deref(), Some(&["attach".to_string(), "d14cba8b".to_string()][..]), "{tail:?}: claude gets `attach <id>` only");
        assert_eq!(run.path.as_deref(), Some(path.as_str()), "{tail:?}: the PATH reaches claude as one word, unchanged");
    }
    for name in ["pwned1", "pwned2", "pwned3"] {
        assert!(!dir.join(name).exists(), "nothing in the PATH value ran on the remote ({name})");
    }
}

/// 指摘1: 使えない PATH(None・空・制御文字を含む・4096 バイト超)は付けない(断らない)= 今の形のまま、sshd の既定の PATH で動く。
/// 4096 バイトちょうどは付ける。
#[test]
fn review_cr2_1_an_unusable_path_is_not_put_before_claude() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let dir = dir.path().canonicalize().unwrap();
    let claude = fake_plain_claude(&dir);
    let too_long = format!("/usr/local/bin:{}", "x".repeat(4097 - "/usr/local/bin:".len()));
    assert_eq!(too_long.len(), 4097);
    let unusable: Vec<(&str, Option<String>)> = vec![
        ("none", None),
        ("empty", Some(String::new())),
        ("a line break", Some("/usr/local/bin\n/usr/bin:/bin".to_string())),
        ("a carriage return", Some("/usr/local/bin\r:/usr/bin".to_string())),
        ("a tab", Some("/usr/local/bin\t:/usr/bin".to_string())),
        ("an escape", Some("/usr/local/bin:\u{1b}[31m/x".to_string())),
        ("a NUL-like control (\\u{1})", Some("/usr/\u{1}local/bin".to_string())),
        ("DEL", Some("/usr/local/bin\u{7f}".to_string())),
        ("a C1 control (\\u{85})", Some("/usr/local/bin\u{85}".to_string())),
        ("over 4096 bytes", Some(too_long)),
    ];
    for (what, path) in &unusable {
        let (remote, run) = attach_on_fake_remote("nas", &claude, "d14cba8b", path.as_deref(), &dir);
        assert!(!remote.join(" ").contains("PATH="), "{what}: no PATH is put before claude: {remote:?}");
        assert_eq!(run.code, Some(0), "{what}: the attach still runs (as before): {}", run.stderr);
        assert_eq!(run.args.as_deref(), Some(&["attach".to_string(), "d14cba8b".to_string()][..]), "{what}");
        assert_eq!(run.path.as_deref(), Some(SSHD_DEFAULT_PATH), "{what}: claude runs with sshd's own PATH (nothing added)");
    }
    let exact = format!("/usr/local/bin:{SSHD_DEFAULT_PATH}:/{}", "y".repeat(4096 - "/usr/local/bin:/usr/bin:/bin:/".len()));
    assert_eq!(exact.len(), 4096);
    let (_, run) = attach_on_fake_remote("nas", &claude, "d14cba8b", Some(&exact), &dir);
    assert_eq!(run.code, Some(0), "4096 bytes: {}", run.stderr);
    assert_eq!(run.path.as_deref(), Some(exact.as_str()), "4096 bytes exactly: the PATH is put before claude");
}

/// 指摘1: 読み(`remote_panel_read`)は、REMOTE_COMMAND が claude を探して動かした PATH(`__VELLIS_SEARCHED__`)を控えに残す。
/// 使えない値(空・制御文字・4096 バイト超)は残さない(None)。
#[test]
fn review_cr2_1_the_read_keeps_the_path_it_searched() {
    let output = std::fs::read_to_string(manifest_dir().join("tests/fixtures/req94/remote-output-linux.txt")).expect("the req94 fixture");
    let searched_line = output
        .lines()
        .find(|l| l.starts_with("__VELLIS_SEARCHED__ "))
        .expect("the fixture has the searched PATH")
        .to_string();
    let searched = searched_line["__VELLIS_SEARCHED__ ".len()..].to_string();
    assert_eq!(searched, "/home/someone/.cargo/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/home/someone/.local/bin");
    let read = remote_panel_read("nas", &output, NOW).expect("the fixture reads");
    assert_eq!(read.path.as_deref(), Some(searched.as_str()), "the PATH REMOTE_COMMAND ran claude with is kept");
    assert_eq!(read.claude, "/home/someone/.local/bin/claude", "the claude found (as before)");

    let with = |value: &str| output.replace(&searched_line, &format!("__VELLIS_SEARCHED__ {value}"));
    let quoted = "/opt/it's here/$(x):/usr/bin";
    assert_eq!(remote_panel_read("nas", &with(quoted), NOW).expect("reads").path.as_deref(), Some(quoted), "kept as it is (quoted when used)");
    let exact = format!("/{}", "p".repeat(4095));
    assert_eq!(remote_panel_read("nas", &with(&exact), NOW).expect("reads").path.as_deref(), Some(exact.as_str()), "4096 bytes: kept");
    let over = format!("/{}", "p".repeat(4096));
    for (what, value) in [("empty", String::new()), ("an escape", "/usr/\u{1b}bin:/bin".to_string()), ("DEL", "/usr/bin\u{7f}:/bin".to_string()), ("4097 bytes", over)] {
        let read = remote_panel_read("nas", &with(&value), NOW).unwrap_or_else(|e| panic!("{what}: the read itself is good: {e:?}"));
        assert_eq!(read.path, None, "{what}: not kept (no PATH is put before claude)");
        assert_eq!(read.claude, "/home/someone/.local/bin/claude", "{what}: the rest of the read is as before");
    }
}

/// 指摘1(走査): `remote_attach` は読み(控え・読み直し)の PATH を `remote_claude_attach_args(` の 4 つめの引数に渡す。
#[test]
fn review_cr2_1_remote_attach_hands_the_reads_path_to_the_attach() {
    let body = squash(&fn_body(&panel_commands_code(), "remote_attach"));
    let at = body.find("remote_claude_attach_args(").expect("remote_attach builds the tab's arguments with remote_claude_attach_args");
    let open = at + "remote_claude_attach_args".len();
    let args = &body[open + 1..matching_close(&body, open)];
    // 括弧の外の `,` で区切る。
    let mut parts: Vec<String> = Vec::new();
    let mut depth = 0i32;
    let mut cur = String::new();
    for c in args.chars() {
        match c {
            '(' | '[' | '{' => depth += 1,
            ')' | ']' | '}' => depth -= 1,
            ',' if depth == 0 => {
                parts.push(std::mem::take(&mut cur));
                continue;
            }
            _ => {}
        }
        cur.push(c);
    }
    if !cur.is_empty() {
        parts.push(cur);
    }
    assert_eq!(parts.len(), 4, "remote_claude_attach_args(host, claude, id, path): {args}");
    assert!(parts[3].contains(".path"), "the 4th argument is the read's PATH (`read.path`): {}", parts[3]);
}

// ---------------------------------------------------------------------------
// /code-review 2 回目 指摘3: 控えの古さは、読み終えた時刻で測る
// ---------------------------------------------------------------------------

/// 指摘3(走査): `read_ssh_root` で `.keep(` に渡す時刻は、`run_remote(` より後に取った `now_ms()`。番号(`.begin(`)は前のまま。
#[test]
fn review_cr2_3_read_ssh_root_dates_its_read_when_it_ends() {
    let flat = squash(&fn_body(&panel_commands_code(), "read_ssh_root"));
    let run = flat.find("run_remote(").expect("read_ssh_root runs REMOTE_COMMAND with run_remote");
    let begin = flat.find(".begin(").expect("read_ssh_root takes its number with `.begin(`");
    assert!(begin < run, "the number is still taken before the read runs (指摘4)");
    let keep = flat.find(".keep(").expect("a read is kept");
    let open = keep + ".keep".len();
    let keep_args = &flat[open + 1..matching_close(&flat, open)];
    let last = keep_args.rsplit(',').next().unwrap_or("").to_string();
    if last.contains("now_ms(") {
        // `.keep(host, seq, read, now_ms())`: keep は run_remote の後にあるので、読み終えた時刻。
        assert!(keep > run, "kept after the read ran");
        return;
    }
    let var: String = last.chars().take_while(|c| c.is_alphanumeric() || *c == '_').collect();
    assert!(!var.is_empty() && var == last, "keep's time is a plain name or now_ms(): {last}");
    let binding = [format!("let{var}=now_ms()"), format!("let{var}:u64=now_ms()")]
        .iter()
        .filter_map(|needle| flat.find(needle.as_str()))
        .min()
        .unwrap_or_else(|| panic!("`{var}` is taken with now_ms() in read_ssh_root: {flat}"));
    assert!(binding > run, "`{var}` (keep's time) is taken after run_remote( — when the read ended, not when it began");
    let rebinding_before = flat[..run].contains(&format!("let{var}="));
    assert!(!rebinding_before, "no `{var}` taken before the read is used for keep");
}
