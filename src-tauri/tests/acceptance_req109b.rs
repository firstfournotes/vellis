//! 要件109 ステージ2(ssh の root の窓の Agents のパネル=要件108 ステージ2 のリモートの行に、契約1〜6 を当てる)の受け入れテスト — Rust の側
//! (docs/requirements/req-109.md 契約8・AC-109-6。AC-109-1〜5 をリモートに当てたもの。ステージ1 の手元の側= `acceptance_req109a.rs`)。
//!
//! 本物の ssh・sshd・tmux・claude は動かさない。リモートの出力は手で書いた `REMOTE_COMMAND` の出力(ps・`claude agents --json`・tmux の節)で、
//! リモートで動かすコマンドは `/bin/sh -c` で一時の HOME の偽の tmux・偽の claude に当てる(acceptance_issue963.rs・acceptance_req108b.rs と同じ作り)。
//!
//! ## AC-109-0 のリモートの調べ(オーケストレーターの事実。テストの前提)
//! - 書式は `tmux -u list-panes -a -F '<pid>\t<session>\t…\t<title>'`(区切りは実物の TAB。`-u` が要る)。1 ペイン 1 行。タイトルは最後
//! - タイトルに TAB・改行は入らない(U+2028・U+0085 は入りうる。行の分割は `lines()`)。session_name にも TAB は入らない
//! - 出力は `cut -b 1-512` されるので UTF-8 の途中で切れうる(受け側は lossy に読む)。未設定のペインのタイトルはホスト名(`Alis4.local`)
//! - ps の形は手元と同じ。`claude agents --json` はクライアントに数えない。`claude attach` の引数は id で、一覧の id と完全に一致したときだけ結ぶ
//!
//! ## 実装への契約(test-writer 2026-12-18。implementer はこれに従う)
//! ```ignore
//! // src-tauri/src/agents/remote.rs
//! /// `REMOTE_COMMAND` の list-panes の書式(実物の TAB。タイトルは最後: cut で切れるのはタイトルの側)。
//! pub const REMOTE_PANES_FORMAT: &str = "#{pane_pid}\t#{session_name}\t#{pane_current_path}\t#{pane_title}";
//! /// tmux の節の後(`__VELLIS_TMUX_END__` の後・`__VELLIS_ROOTS_BEGIN__` の前)に、tmux が見つかり list-panes が見張りに
//! /// 打ち切られずに終わり、成功したか、サーバーが無いと分かったときだけ出す印(=ペインが分かった。code-review 1 回目の指摘1 で改めた。
//! /// 下の「code-review 1 回目の直し」)。
//! pub const REMOTE_MARK_TMUX_READ: &str = "__VELLIS_TMUX_READ__";
//! #[derive(Clone, Debug, PartialEq, Eq)]
//! pub struct RemotePane { pub session_name: String, pub current_path: String, pub title: String }
//! /// tmux の節の行(REMOTE_PANES_FORMAT)→ ペインの pid → ペイン。`splitn(4, '\t')`。pid が数でない行・TAB の無い行・
//! /// session_name が空(空白だけ)の行は捨てる。path・title が欠けた行(cut で切れた)は空の文字にして受ける。行は `lines()` で分ける。
//! pub fn parse_remote_panes(lines: &str) -> HashMap<i32, RemotePane>;
//! pub struct RemoteRead {
//!     … 今の欄(`tmux_panes`= pid → session_name は、TAB の行から今までどおり作る。節が壊れていれば空)…,
//!     /// ペインが分かる(= REMOTE_MARK_TMUX_READ があり、節の印が 2 つそろっている)なら Some(空でもよい)。分からなければ None。
//!     pub panes: Option<HashMap<i32, RemotePane>>,
//! }
//! // src-tauri/src/agent_panel/remote.rs
//! // remote_panel_read: 契約1〜3 をリモートの行に当てる(ステージ1 の `attach_background_clients` と同じ決まり。ペインが分からなければ
//! //   行を変えない=判断の記録 7)。付いている行= `Origin::TmuxBackground { tty: None, session, background_id, pane_pid, client }`・
//! //   付いていない行= `Origin::BackgroundOutsideTmux { tty: None }`・agent view の行= key `remote:<host>:pid:<クライアントの pid>`・
//! //   `Origin::Tmux { tty: None, session: Some(<セッション名>) }`・`RowStatus::NoState`・名前 `agent view`・pid はクライアント・
//! //   cwd はペインの `current_path`(ほかのリモートの行と同じ書き方: ホームの下なら `~`)。`RemotePanelRead` の欄は足さない
//! //   (acceptance_req108b.rs が構造体のリテラルで組んでいる)
//! // remote_open_plan: `Origin::TmuxBackground` の行は、渡された pane_pid ではなく origin の `pane_pid` のペインの計画
//! //   (Background の pid から親をたどってもペインに着かない)。ほかは今のまま(Background・付いていない行は Attach)
//! /// 押して作るリモートの tmux のセッションの名前(要件113 契約2・判断 18 と要件95 契約5 の 1 = ステージ1 の手元と同じ):
//! /// その Background の name の `;` `\` `#` を `-` にしてから `sanitize_tmux_session_name`。name が無い・何も残らない → `folder`。
//! /// そのうえで `default_tmux_session_name(<それ>, taken)`(重なれば `-2`…)。
//! pub fn remote_background_attach_name(id: &str, sessions: &[ClaudeSession], folder: &str, taken: &[&str]) -> String;
//! /// リモートの tmux に `name` のセッションを `path` で作り、そのシェルに `claude attach <id>` を打つ決まった形のコマンド。
//! /// 要件108 契約5 の `remote_new_session_command(name, path, TmuxLaunch::Claude)` と、`vl_launch=` の 1 行だけが違う
//! /// (`vl_launch='claude attach <id>'`)。先に `claude_attach_check(id, Some(sessions))`(形と、一覧の Background の id)。
//! /// 通らない id・空の path・直して何も残らない name → Err(何も作らない)。出力は `parse_remote_tmux_run` で読む。
//! pub fn remote_background_attach_command(name: &str, path: &str, id: &str, sessions: &[ClaudeSession]) -> Result<String, String>;
//! /// ステージ1 の `BackgroundTmuxAttaches` のリモート版(判断の記録 8): (ホスト, id) ごとに、押して作ったセッションの名前と時刻を持つ。
//! #[derive(Default)] pub struct RemoteBackgroundAttaches { … }
//! impl RemoteBackgroundAttaches {
//!     /// `host` の `id` のために `now` より `BACKGROUND_ATTACH_GRACE` 未満の前に作ったセッションの名前(無い・過ぎた → None)。
//!     pub fn recent(&self, host: &str, id: &str, now: Instant) -> Option<String>;
//!     /// `host` の `id` のために `at` に `name` を作った(前のものを置き換える)。
//!     pub fn made(&self, host: &str, id: &str, name: &str, at: Instant);
//! }
//! ```
//! - 配線(`commands/agent_panel.rs` の `open_ssh_root_row`): `AgentPanelOpen::Attach` を答えない。Background・付いていない行は、
//!   claude-attach のタブで既につないでいれば今までどおり表にし(`remote_attach_key(` の `.locate(`)、無ければ
//!   `RemoteBackgroundAttaches` の `.recent(`(grace の間に作ったものがまだあればそれ)、無ければ `remote_background_attach_name(`・
//!   `remote_background_attach_command(` を `run_fixed_command(`(`run_remote(` でよい)で動かし `parse_remote_tmux_run(` で読み、
//!   作れたら `.made(` して `AgentPanelOpen::Tmux { session: <名前> }`(host 付き)。tmux が無い → `REMOTE_TMUX_NOT_INSTALLED_MESSAGE`。
//!   作る前に読み直してよい(判断の記録 8: 押すたびに読み直す)。付いている行(TmuxBackground)と agent view の行は tmux の行と同じ
//!   (ペインを選んで `tmux`)。手元の `attach_background_in_tmux(`・`BackgroundTmuxAttaches` は使わない。lib.rs で
//!   `RemoteBackgroundAttaches::default()` を manage する
//! - 不変: Agents の窓の一覧(`apply_remote_result`)は結ばない(判断の記録 A。acceptance_req109a.rs の ac109_7 が見る)。
//!   tmux のパネル(要件98 の `src/tmux/remote.rs` の読み)は変えない
//!
//! ## 判断の記録(test-writer 2026-12-18。推奨の案で書いた。オーケストレーターが req-109.md に記録する)
//! - A. **Agents の窓のリモートのマシンの行は変えない**(結ばない・印を出さない): 契約8 の「要件108 ステージ2 のリモートの行」は ssh の root の
//!   窓の Agents のパネルの行(と契約12b の押下の道)と読んだ。要件108 契約15 は Agents の窓の一覧を変えないと決めており、AC-109-6 も
//!   「ssh の root の窓で」と書いている。Agents の窓から押した行は契約12b でパネルと同じ関数を通るので、押したときの行き先は新しい形になる
//! - B. **書式に `#{pane_current_path}` を足した**(オーケストレーターの調べの書式は pid・session・title の 3 つ): agent view の行(契約2)の
//!   cwd が要る。手元はクライアントの cwd(lsof)だが、リモートの ps には cwd が無く、cwd が無い行はパネルの範囲(cwd で決める)に入らない。
//!   順は pid・session・path・title(タイトルは最後=調べのとおり。cut で切れるのはタイトルの側)。path に TAB があると、ずれた分は
//!   タイトルに入り、結ばない(安全な向き)
//! - C. **「ペインが分かる」を印 `__VELLIS_TMUX_READ__` で渡す**: ステージ1 の判断の記録 7(最初の読みの前・tmux が無い・読みの失敗は
//!   印なし。読めて 0 個のときだけ印)をリモートでも守るため。節の中に置かない(acceptance_issue963.rs の節の行の数え方を壊さない)
//! - D. 押して作るセッションの名前は、手元のステージ1(要件113 契約2 で改めたもの)と同じ決め方。重なりの確かめはその読みの tmux の
//!   セッション名(ペインの節の session_name)で
//! - E. 作るコマンドは要件108 契約5 の「+」と同じ決まった形(本体は同じ・打つ語だけ `claude attach <id>`)。打てなかったときに作った
//!   セッションを消す(ステージ1 の判断の記録 11)は、リモートでは送った結果を読まない形(「+」と同じ)なので網羅しない
//!
//! ## code-review 1 回目(2026-12-18)の直し: 実装への契約(test-writer 2026-12-18。上の契約に足す・改める)
//! ```ignore
//! // 指摘1 — src-tauri/src/agents/remote.rs の REMOTE_COMMAND(上の REMOTE_MARK_TMUX_READ の注を改める)
//! //   READ 印を出すのは、tmux が見つかり list-panes が見張りに切られずに終わり、かつ
//! //   (a) list-panes が終了コード 0 で終わった、または
//! //   (b) 失敗したが stderr が `no server running` を含むか、`error connecting to` と `(No such file or directory)` を
//! //       含む(サーバーが無い=ペインは 0 個と分かった)
//! //   ときだけ。ほかの失敗(`protocol version mismatch`・`(Permission denied)`・何も言わない失敗 …)は印を出さない(分からない。
//! //   ステージ1 の判断の記録 7 のリモート版)。tmux の stderr は決まった形のコマンドの中で一時に取るだけで、出力のどこにも出さない。
//! //   失敗(b)のときも節の行は出さない(0 個)。
//! // 指摘3 — 同じ REMOTE_COMMAND: 節に出すのは、TAB がちょうど 3 つで、ほかの制御文字を含まない行だけ。tmux の行が
//! //   `#{pane_current_path}` の TAB・改行で割れても、割れた行は捨てる(節の印・READ 印・roots の節を偽れない。割れた行の
//! //   タイトルで結ばない)。改行は受け側では見分けられない(偽の印の行が先に効く)ので、少なくとも改行はコマンドの側で捨てる。
//! //   TAB の行は受け側(parse_remote_panes が path を空にしてタイトル=最後の TAB の後)で守ってもよい。
//!
//! // 指摘2 — src-tauri/src/tmux/remote.rs
//! /// 新しいセッションのコマンド(REMOTE_TMUX_NEW_SESSION_BODY。要件108 の「+」と同じ本体)が、打つ語があり、セッションを作れたのに
//! /// `send-keys`(`-l <語>` か `Enter`)が見張りに切られたとき、`__VELLIS_TMUX_SESSION__ <id>` の行の後・DONE の前に出す 1 行(値なし)。
//! pub const REMOTE_TMUX_MARK_NOT_TYPED: &str = "__VELLIS_TMUX_NOT_TYPED__";
//! pub enum RemoteTmuxRun {
//!     NoTmux,
//!     Done { session: Option<String> },
//!     /// セッション `session`(`$N`)は作れたが、語を打てなかった(NOT_TYPED の印)。
//!     NotTyped { session: String },
//! }
//! // parse_remote_tmux_run: PATH の印の後に NOT_TYPED の印があり、SESSION が `$N` → NotTyped { session }。PATH の印の前
//! //   (rc ファイルの出力)の NOT_TYPED は数えない。語の無い起動(TmuxLaunch::Shell)は今までどおり Done。
//! // src-tauri/src/agent_panel/remote.rs
//! /// `claude attach` を新しいセッション `name`(`host`)に打てなかったときの 1 行。作ったセッションを消せなかったときは、
//! /// その誤り `kill_error` も同じ 1 行に(両方の誤り。ステージ1 の判断の記録 11)。改行を含まない。
//! pub fn remote_attach_not_typed_message(name: &str, host: &str, kill_error: Option<&str>) -> String;
//! // 配線(attach_in_machine_tmux): `RemoteTmuxRun::NotTyped { session }` の match の腕で、作ったセッションを ID で
//! //   `remote_kill_session_command(` で消し、`remote_attach_not_typed_message(` の Notice を返す。その腕では `.made(` しない。
//!
//! // 指摘5 — src-tauri/src/agent_panel/remote.rs
//! /// remote_select_pane_command の 1 回の出力の読み: ペインを選んだ / その pid のペインが無い / 分からない(一時の失敗)。
//! #[derive(Clone, Copy, Debug, PartialEq, Eq)]
//! pub enum RemotePaneSelection { Selected, NoPane, NotRead }
//! /// PATH の印と DONE の印がそろい、見張りの打ち切りの印(`__VELLIS_TMUX_TIMED_OUT__`)が無く、PANE の印が `%N` → Selected、
//! /// 空 → NoPane。打ち切りの印がある・印が欠けた(ssh が途中で切れた)・空の出力 → NotRead。
//! pub fn parse_remote_pane_selection(stdout: &str) -> RemotePaneSelection;
//! // REMOTE_SELECT_PANE_BODY: list-panes・select-window・select-pane のどれかが見張りに切られたら
//! //   `__VELLIS_TMUX_TIMED_OUT__ <秒>` の行を出す(要件108 の選ぶ動きは今のまま)。
//! // 配線(attach_in_machine_tmux): 結ばれているペインを選ぶ読みは `parse_remote_pane_selection(` で、NotRead(ssh の失敗も)は
//! //   Notice の 1 行で止める(新しく作らない)。NoPane のときだけ先へ進む。
//!
//! // 指摘6 — src-tauri/src/agent_panel/remote.rs(RemotePanelRead に欄は足さない: acceptance_req108b.rs がリテラルで組む)
//! /// grace の間に作ったセッション `name` を、押したときの読みで開き直してよいか: `id` が `sessions` に対して
//! /// `claude_attach_check` を通り(一覧から消えた id → false)、かつペインが分からない(`panes` が None)か、`name` の
//! /// セッションのペインがある。
//! pub fn remote_recent_session_open(id: &str, name: &str, sessions: &[ClaudeSession], panes: Option<&HashMap<i32, RemotePane>>) -> bool;
//! // 配線: `.recent(` の分岐はこの関数で決める(行列の印=Origin::BackgroundOutsideTmux などから「ペインが分かる」を出さない)。
//! //   `panes` は押したときの読みの `RemoteRead::panes`(parse_remote_output)。
//!
//! // 指摘4・nit — RemoteBackgroundAttaches
//! impl RemoteBackgroundAttaches {
//!     /// 押下の排他は `host` ごと(あるホストの押下がほかのホストの押下を止めない。同じホストの中は 1 つずつ)。
//!     pub async fn one_at_a_time(&self, host: &str) -> /* 握っている間ほかの同じ host の呼び出しを待たせるガード */;
//!     /// 控えている(ホスト, id)の数。
//!     pub fn kept(&self) -> usize;
//!     // made(host, id, name, at): 控える前に、`at` から見て BACKGROUND_ATTACH_GRACE 以上前の項目を(どのホストのものも)捨てる。
//! }
//! ```
//! - 範囲外: 指摘7(リポジトリの外の worktree の `claude agents` の root)は判断の記録へ。nit の `RemotePanelOpenPlan::Attach` の
//!   使われていない `name` は、acceptance_req108b.rs・acceptance_issue1022.rs(ほかの要件の既存のテスト)が `Attach { id, name }` で
//!   組んでいるので消さない(消すと既存のテストの変更になる)。
//! - 判断の記録 B の「path に TAB があると、ずれた分はタイトルに入り、結ばない(安全な向き)」は誤り(タイトルの前後の空白を取るので
//!   `/w/x<TAB>nightly` と空のタイトルは `nightly` として結びうる)。指摘3 で改めた。判断の記録 E(打てなかったときは網羅しない)は指摘2 で改めた。
//!
//! ## 仕上げの 3 回目の見直し(2026-12-18)の直し: 実装への契約(test-writer 2026-12-18。上の契約に足す・改める)
//! ```ignore
//! // (A)(B) REMOTE_COMMAND の tmux 節(指摘3 を改める): 節に出すのは、第 1 欄が数字だけ(`^[0-9]+$`)の行だけ。
//! //   - TAB がちょうど 3 つで制御文字(TAB を除く)の無い行 → そのまま
//! //   - 欄が 3 つ以上で、第 2 欄(セッション名)が制御文字を含まない行 → `<pid>\t<session>` だけ(フォルダ・タイトルは捨てる。
//! //     フォルダ・タイトルに ESC・CR などがあっても、そのペインの pid とセッションは残る)
//! //   - ほか(欄が 2 つ以下・第 1 欄が数でない・セッション名が汚れている)は捨てる
//! //   限り: フォルダの改行の後が `<数字>\t<語>…` の形なら、その断片は `<数字>\t<語>`(フォルダ・タイトルなし)として残りうる
//! //   (行の単位では、本物の行の切り詰めと見分けられない)。印の行・roots の行は作れない。
//! // (A) 受け側 tmux_section_of_output: 印(TMUX_BEGIN・TMUX_END・TMUX_READ・REMOTE_END)は行の完全一致(末尾の `\r` だけ許す)。
//! //   `__VELLIS_TMUX_END__<TAB>` などは印でない(節の行として読み、pid が数でないので捨てる)。
//! // (C) 配線 open_ssh_root_row: TmuxPane の腕の `RemotePaneSelection::NotRead` は、NoPane と別の腕で
//! //   `remote_pane_not_read_message(` の Notice(AGENT_PANE_NOT_FOUND_MESSAGE ではない)。
//! pub fn remote_pane_not_read_message(host: &str) -> String; // host を含み「Try again」。AGENT_PANE_NOT_FOUND_MESSAGE と別
//! // (D) src-tauri/src/agent_panel/remote.rs
//! /// 押下で、結ばれたペインが無かった(か選べるペインが無かった)あとの次の一歩。
//! #[derive(Clone, Debug, PartialEq, Eq)]
//! pub enum RemoteAttachStep { OpenRecent { session: String }, NotRead, Make }
//! /// `recent`(grace の間に作ったセッションの名前)があり `remote_recent_session_open` が真 → OpenRecent。そうでなく、押したときの
//! /// 読みでペインが分からない(`panes` が None)→ NotRead(作らない: 二重に attach しうる)。ほか → Make。
//! pub fn remote_attach_step(id: &str, recent: Option<&str>, sessions: &[ClaudeSession], panes: Option<&HashMap<i32, RemotePane>>) -> RemoteAttachStep;
//! // 配線(attach_in_machine_tmux): `.recent(` の分岐は `remote_attach_step(` で決め、`RemoteAttachStep::NotRead` の腕は
//! //   `remote_pane_not_read_message(` の 1 行で止める(`remote_background_attach_command(` に進まない)。
//! // (E) remote_attach_not_typed_message: 「起動していた可能性があるので、もう一度押して」を足す(英語の UI。`may have started`
//! //   と `again` を含む。消せなかったときの誤りも同じ 1 行のまま)。
//! ```
//! - (F) awk が失敗しても READ 印が出る点は直さない(roots の awk も同じ前提。判断の記録へ)。
//!
//! ## 仕上げの 4 回目の見直し(2026-12-19)の直し: 実装への契約(test-writer 2026-12-19。上の契約に足す・改める)
//! ```ignore
//! // (1) src-tauri/src/agents/remote.rs
//! /// tmux の節の後(TMUX_END の後・ROOTS_BEGIN の前。節の外)に、探した PATH に tmux が見つからなかった(実行できるファイルが
//! /// 無い=`vl_tmux` が空)ときだけ出す印。READ 印と排他。tmux があれば(サーバーが無い・失敗・見張りの打ち切りでも)出さない。
//! pub const REMOTE_MARK_TMUX_NONE: &str = "__VELLIS_TMUX_NONE__";
//! pub struct RemoteRead { …, /// NONE の印が(行の完全一致で、末尾の `\r` だけ許す)節の後にある。
//!     pub tmux_missing: bool }
//! // src-tauri/src/agent_panel/remote.rs(RemotePanelRead に欄は足さない)
//! pub enum RemoteAttachStep { OpenRecent { session: String }, NotRead, NoTmux, Make }
//! /// `tmux_missing` → NoTmux(ほかより先)。ほかは 3 回目の決め方のまま。
//! pub fn remote_attach_step(id: &str, recent: Option<&str>, sessions: &[ClaudeSession], panes: Option<&HashMap<i32, RemotePane>>, tmux_missing: bool) -> RemoteAttachStep;
//! // 配線(attach_in_machine_tmux): 押したときの読みの `tmux_missing`(`.tmux_missing`)を渡し、`RemoteAttachStep::NoTmux` の腕は
//! //   `REMOTE_TMUX_NOT_INSTALLED_MESSAGE` の 1 行(作る道に届かない・「Try again」にしない)。
//! // (2) remote_attach_not_typed_message(name, host, kill_error): None(作ったセッションを消せた)→ 名前・ホストと「again」(押し直し)。
//! //   `may have started` は付けない。Some(消せなかった)→ `may have started`・`again`・その誤り。どちらも 1 行。
//! // (4) 押下でペインが分からなかった(RemoteAttachStep::NotRead)ときの 1 行。ホストと `Try again` を含み、
//! //   AGENT_PANE_NOT_FOUND_MESSAGE とも remote_pane_not_read_message(ペインを選べなかった)とも別。
//! pub fn remote_panes_not_read_message(host: &str) -> String;
//! // 配線: attach_in_machine_tmux の `RemoteAttachStep::NotRead` の腕はこれを返す(open_ssh_root_row の TmuxPane の NotRead と、
//! //   結ばれたペインを選べなかったときは remote_pane_not_read_message のまま)。
//! ```
//! - 直さない: (3) NoPane のあとに作る件(6f4e48b1 より前からの作り)。
//!
//! ## reviewer 差し戻しへの対応(2026-12-19・押下の組み立ての変異が生き残った件): 実装への契約(test-writer 2026-12-19)
//! 押下の組み立て(commands/agent_panel.rs の attach_in_machine_tmux・select_remote_pane)を、マシンとのやりとりを差し替えられる
//! 関数として agent_panel/remote.rs に出す。テストは偽のマシンで値を見る(どのコマンドをどの順に動かし、何を答え、何を控えたか)。
//! ```ignore
//! // src-tauri/src/agent_panel/remote.rs
//! /// 押下が話すマシン(ssh の root の窓のホスト。テストでは偽のもの)。
//! pub trait RemoteMachine {
//!     /// REMOTE_COMMAND の 1 回の読み(パネルの読みとして控える。失敗 → Err)。
//!     fn read(&self) -> impl Future<Output = Result<(Arc<RemotePanelRead>, RemoteTmuxFacts), RemoteFailure>>;
//!     /// 決まった形のコマンド 1 つ(remote_select_pane_command・remote_background_attach_command・remote_kill_session_command)の stdout。
//!     fn run(&self, command: &str) -> impl Future<Output = Result<String, RemoteFailure>>;
//! }
//! // (テストの偽のマシンは `async fn read` / `async fn run` で実装する。宣言を `async fn` にしても `-> impl Future … + Send` にしてもよい)
//! /// ペインを選ぶ: remote_select_pane_command(pane_pid) が Err(pid ≤ 1)→ NoPane(何も動かさない)。動かして ssh が失敗 → NotRead。
//! /// 読めたら parse_remote_pane_selection。
//! pub async fn remote_select_pane(machine: &impl RemoteMachine, pane_pid: i32) -> RemotePaneSelection;
//! /// ssh の root の窓で、付いていない Background の行の押下(契約8・4)。次の順で、答えの AgentPanelOpen を返す:
//! ///  1. `made.one_at_a_time(host)` を握る(作り終えるまで放さない。ほかのホストは止めない)
//! ///  2. machine.read() で読み直す。失敗 → 押した行の読み `read` と RemoteTmuxFacts::default()(panes = None)
//! ///  3. 読みの行に `id` の Origin::TmuxBackground があれば remote_select_pane(その pane_pid): Selected → Tmux { その行の session }・
//! ///     NotRead → Notice { remote_pane_not_read_message(host) }(作らない)・NoPane → 4 へ
//! ///  4. remote_attach_step(id, made.recent(host, id, now), sessions, panes, tmux_missing): OpenRecent → Tmux・NoTmux →
//! ///     Notice { REMOTE_TMUX_NOT_INSTALLED_MESSAGE }・NotRead → Notice { remote_panes_not_read_message(host) }・Make → 5 へ
//! ///  5. remote_root_path(root_path, home)(無い → Notice)。名前= remote_background_attach_name(id, sessions,
//! ///     <root のフォルダ名>, <読みの tmux_panes のセッション名>)。remote_background_attach_command(Err → Notice)を run し、
//! ///     parse_remote_tmux_run: Done { Some } → 作れた直後に取り直した時刻(`Instant::now()`)で made.made(host, id, name, <その時刻>) して Tmux { name }・NotTyped { session } →
//! ///     remote_kill_session_command(session) を run して Notice { remote_attach_not_typed_message(name, host, <消せなかった誤り>) }
//! ///     (控えない)・Done { None } → Notice・NoTmux → Notice { REMOTE_TMUX_NOT_INSTALLED_MESSAGE }・Err → Notice
//! pub async fn remote_attach_press(machine: &impl RemoteMachine, host: &str, root_path: &str, id: &str, read: Arc<RemotePanelRead>,
//!     made: &RemoteBackgroundAttaches, now: Instant) -> AgentPanelOpen;
//! // 配線: open_ssh_root_row は、付いていない Background の押下を remote_attach_press( に、tmux の行のペインを remote_select_pane( に任せる
//! //   (commands の側の RemoteMachine の実装= read_ssh_root・run_remote)。上の走査のテスト(届く関数・腕)は、この関数の中で満たす。
//! // REMOTE_TMUX_NEW_SESSION_BODY: `send-keys -l <語>` が見張りに切られたら `Enter` を打たない(NOT_TYPED の印は出す)。
//! ```
//! - acceptance_req109a.rs の ac109_7: Agents の窓の `apply_remote_result` が結ばないことの針を `attach_background_clients`
//!   (`_keyed` も拾う)と `tie_background_clients(` に広げた(期待を変えない整理: 強める向き)。
//!
//! ## 赤の源
//! `REMOTE_PANES_FORMAT`・`REMOTE_MARK_TMUX_READ`・`RemotePane`・`parse_remote_panes`・`RemoteRead::panes`・
//! `remote_background_attach_name`・`remote_background_attach_command`・`RemoteBackgroundAttaches` がまだ無い(このファイルはコンパイルで
//! 止まる)。それらができても、`REMOTE_COMMAND` の書式・印、リモートの行の結び付け、`remote_open_plan` の TmuxBackground、
//! `open_ssh_root_row` の配線が未実装で赤になる。
//! code-review 1 回目の直し: `REMOTE_TMUX_MARK_NOT_TYPED`・`RemoteTmuxRun::NotTyped`・`remote_attach_not_typed_message`・
//! `RemotePaneSelection`・`parse_remote_pane_selection`・`remote_recent_session_open`・`RemoteBackgroundAttaches::kept`・
//! `one_at_a_time(host)` がまだ無い(コンパイルで止まる)。それらができても、READ 印の決め方・節の行の選び方・NOT_TYPED と
//! TIMED_OUT の印・配線が未実装で赤になる。

use std::collections::{BTreeSet, HashMap};
use std::future::Future;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::pin::{pin, Pin};
use std::process::{Child, Command, Stdio};
use std::sync::{mpsc, Arc, Mutex};
use std::task::{Context, Poll, Waker};
use std::time::{Duration, Instant};

use vellis_lib::agent_panel::remote::{
    parse_remote_pane_selection, remote_agent_pane_pid, remote_attach_not_typed_message, remote_attach_step, remote_background_attach_command,
    remote_background_attach_name, remote_open_plan, remote_pane_not_read_message, remote_panel_read, remote_panel_rows,
    remote_panes_not_read_message,
    remote_recent_session_open, remote_select_pane_command, RemoteAttachStep, RemoteBackgroundAttaches, RemotePaneSelection,
    RemotePanelOpenPlan, RemotePanelRead,
};
use vellis_lib::agent_panel::AGENT_PANE_NOT_FOUND_MESSAGE;
use vellis_lib::agent_panel::AgentPanelOpen;
use vellis_lib::agent_panel::remote::{
    remote_attach_press, remote_panel_read_with_panes, remote_select_pane, RemoteMachine, RemoteTmuxFacts,
};
use vellis_lib::agents::remote::RemoteFailure;
use vellis_lib::tmux::remote::{remote_tmux_failure_message, REMOTE_TMUX_NOT_INSTALLED_MESSAGE};
use vellis_lib::agent_panel::BACKGROUND_ATTACH_GRACE;
use vellis_lib::agents::attached::AGENT_VIEW_NAME;
use vellis_lib::agents::claude_cli::ClaudeSession;
use vellis_lib::agents::remote::{
    parse_remote_output, parse_remote_panes, RemotePane, REMOTE_COMMAND, REMOTE_MARK_ROOTS_BEGIN, REMOTE_MARK_TMUX_BEGIN, REMOTE_MARK_TMUX_END,
    REMOTE_MARK_TMUX_NONE, REMOTE_MARK_TMUX_READ, REMOTE_PANES_FORMAT, REMOTE_TMUX_MAX_LINES, REMOTE_TMUX_MAX_LINE_BYTES,
    REMOTE_TMUX_WATCHDOG_ENV,
};
use vellis_lib::agents::table::{AgentRow, Origin, PaneClient, RowStatus};
use vellis_lib::tmux::remote::{
    parse_remote_tmux_run, remote_kill_session_command, remote_new_session_command, RemoteTmuxRun, REMOTE_TMUX_MARK_NOT_TYPED,
};
use vellis_lib::tmux::TmuxLaunch;

const HOST: &str = "mini";
const HOME: &str = "/home/someone";
const ROOT: &str = "/home/someone/w/proj";
const DOCS: &str = "/home/someone/w/proj/docs";
const NOW: u64 = 1_797_000_000_000;

const NIGHTLY_ID: &str = "029608b3";
const WEEKLY_ID: &str = "5f1c2d3e";

// ===========================================================================
// helpers: 手で書いた REMOTE_COMMAND の出力
// ===========================================================================

fn json_str(s: &str) -> String {
    serde_json::to_string(s).unwrap()
}

/// pid の無い Background のセッション(`claude agents --json` の 1 件)。
fn bg(id: &str, name: Option<&str>, cwd: &str) -> String {
    let name = name.map(|n| format!(", \"name\": {}", json_str(n))).unwrap_or_default();
    format!(
        "{{\"id\": {}, \"cwd\": {}, \"kind\": \"background\", \"startedAt\": 1796328000000, \"sessionId\": {}{name}, \"state\": \"idle\"}}",
        json_str(id),
        json_str(cwd),
        json_str(&format!("sid-{id}"))
    )
}

/// pid のある対話のセッション(tmux の中で直接動く Claude Code など)。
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

/// tmux の 3 つの読み方。
enum Tmux<'a> {
    /// ペインが分からない: 節は空で、読めた印が無い(tmux が無い・打ち切られた・claude が無い)。
    Unknown,
    /// 読めた: 節の行と、読めた印。空のスライス=ペインは 0 個と分かった。
    Known(&'a [String]),
    /// 節の行はあるが、読めた印が無い。
    LinesWithoutMark(&'a [String]),
    /// 読めた印はあるが、節の終わりの印が無い(壊れた節)。
    BrokenSection(&'a [String]),
    /// 4 回目の見直し(1): tmux が無い。節は空で、読めた印の代わりに `__VELLIS_TMUX_NONE__`。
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
    out.push_str("__VELLIS_PS_END__\n");
    out.push_str(&format!("{REMOTE_MARK_TMUX_BEGIN}\n"));
    let missing = matches!(tmux, Tmux::Missing);
    let (lines, end, read): (&[String], bool, bool) = match tmux {
        Tmux::Unknown => (&[], true, false),
        Tmux::Known(lines) => (lines, true, true),
        Tmux::LinesWithoutMark(lines) => (lines, true, false),
        Tmux::BrokenSection(lines) => (lines, false, true),
        Tmux::Missing => (&[], true, false),
    };
    for line in lines {
        out.push_str(line);
        out.push('\n');
    }
    if end {
        out.push_str(&format!("{REMOTE_MARK_TMUX_END}\n"));
    }
    if read {
        out.push_str(&format!("{REMOTE_MARK_TMUX_READ}\n"));
    }
    if missing {
        out.push_str(&format!("{REMOTE_MARK_TMUX_NONE}\n"));
    }
    out.push_str(&format!("{REMOTE_MARK_ROOTS_BEGIN}\n__VELLIS_ROOTS_END__\n__VELLIS_REMOTE_END__\n"));
    out
}

/// tmux のサーバー(2340)と 3 つのペインのシェル: vellis-1(2360・root)・notes(2361・docs)・dev(2362・root)。
fn base_ps() -> Vec<String> {
    vec![
        ps(2340, 1, "tmux", "tmux new-session -d -s vellis-1"),
        ps(2360, 2340, "zsh", "-zsh"),
        ps(2361, 2340, "zsh", "-zsh"),
        ps(2362, 2340, "zsh", "-zsh"),
    ]
}

fn panes_with(notes_title: &str) -> Vec<String> {
    vec![pane(2360, "vellis-1", ROOT, "Alis4.local"), pane(2361, "notes", DOCS, notes_title), pane(2362, "dev", ROOT, "Alis4.local")]
}

fn two_backgrounds() -> Vec<String> {
    vec![bg(NIGHTLY_ID, Some("nightly"), ROOT), bg(WEEKLY_ID, Some("weekly digest"), DOCS)]
}

fn with(mut base: Vec<String>, extra: &[String]) -> Vec<String> {
    base.extend(extra.iter().cloned());
    base
}

fn read_of(stdout: &str) -> RemotePanelRead {
    remote_panel_read(HOST, stdout, NOW).unwrap_or_else(|e| panic!("the run must read: {e:?}\n--- stdout ---\n{stdout}"))
}

fn by_key<'a>(rows: &'a [AgentRow], key: &str) -> &'a AgentRow {
    rows.iter().find(|r| r.key == key).unwrap_or_else(|| panic!("no row {key}: {:?}", rows.iter().map(|r| &r.key).collect::<Vec<_>>()))
}

fn bg_key(id: &str) -> String {
    format!("remote:{HOST}:bg:{id}")
}

fn pid_key(pid: i32) -> String {
    format!("remote:{HOST}:pid:{pid}")
}

fn agent_view_rows(rows: &[AgentRow]) -> Vec<&AgentRow> {
    rows.iter().filter(|r| r.name == AGENT_VIEW_NAME).collect()
}

/// 同じ行の、ペインが分からないときの形(結ぶ前)に `origin` だけを替えたもの。
fn same_row_with_origin(untied: &AgentRow, origin: Origin) -> AgentRow {
    let mut row = untied.clone();
    row.origin = origin;
    row
}

fn tied(session: &str, id: &str, pane_pid: i32, client: PaneClient) -> Origin {
    Origin::TmuxBackground { tty: None, session: session.to_string(), background_id: id.to_string(), pane_pid, client }
}

fn sessions_of(stdout: &str) -> Vec<ClaudeSession> {
    parse_remote_output(stdout).unwrap_or_else(|e| panic!("parses: {e:?}")).sessions
}

// ===========================================================================
// 1. 決まった形のコマンド(REMOTE_COMMAND)の書式と印(AC-109-6・判断の記録 B・C)
// ===========================================================================

/// 書式は pid・session・current_path・title を実物の TAB で区切る(タイトルは最後)。`\t` の 2 文字ではない。
#[test]
fn ac109_6_the_remote_panes_format_is_pid_session_path_title_by_real_tabs() {
    assert_eq!(REMOTE_PANES_FORMAT, "#{pane_pid}\t#{session_name}\t#{pane_current_path}\t#{pane_title}");
    assert_eq!(REMOTE_PANES_FORMAT.matches('\t').count(), 3, "three real TABs");
    assert!(!REMOTE_PANES_FORMAT.contains("\\t"), "not the two characters `\\t`");
    assert!(REMOTE_PANES_FORMAT.ends_with("#{pane_title}"), "the title comes last (a cut line loses its title's end only)");
    assert_eq!(REMOTE_MARK_TMUX_READ, "__VELLIS_TMUX_READ__");
}

/// `REMOTE_COMMAND` の tmux の節は、その書式を一重引用で `-u list-panes -a -F` に渡す 1 回だけ(古い `#{pane_pid} #{session_name}` は無い)。
/// 行は今までどおり `cut -b 1-512 | head -n 1024`。読めた印は節の後・roots の前に 1 回。リモートで何かを作る・打つ語は無い。
#[test]
fn ac109_6_the_remote_command_lists_the_panes_with_titles_once_and_prints_the_read_mark_after_the_section() {
    let cmd: &'static str = REMOTE_COMMAND;
    assert!(cmd.is_ascii(), "plain sh (a real TAB is ASCII)");
    let begin = cmd.find(REMOTE_MARK_TMUX_BEGIN).expect("TMUX_BEGIN");
    let end = cmd.find(REMOTE_MARK_TMUX_END).expect("TMUX_END");
    let part = &cmd[begin..end];
    assert_eq!(cmd.matches("list-panes").count(), 1, "one list-panes in the whole command");
    let line = part.lines().find(|l| l.contains("list-panes")).expect("list-panes inside the tmux section");
    assert!(line.contains(&format!("'{REMOTE_PANES_FORMAT}'")), "the format with real TABs, single-quoted: {line:?}");
    assert!(line.contains(" -u ") || line.contains(" -u\""), "`-u`: UTF-8 whatever the remote's locale (without it non-ASCII comes as `_`): {line:?}");
    assert!(line.contains(" -a "), "every session's panes: {line:?}");
    assert!(!cmd.contains("'#{pane_pid} #{session_name}'"), "the old format is gone (one read gives both)");
    let compact: String = part.chars().filter(|c| !c.is_whitespace()).collect();
    assert!(
        compact.contains(&format!("|cut-b1-{REMOTE_TMUX_MAX_LINE_BYTES}|head-n{REMOTE_TMUX_MAX_LINES}")),
        "the lines are still cut and capped: {part}"
    );

    assert_eq!(cmd.matches(REMOTE_MARK_TMUX_READ).count(), 1, "the read mark is printed from one place");
    let read = cmd.find(REMOTE_MARK_TMUX_READ).unwrap();
    let roots = cmd.find(REMOTE_MARK_ROOTS_BEGIN).expect("ROOTS_BEGIN");
    assert!(end < read && read < roots, "TMUX_END < TMUX_READ < ROOTS_BEGIN (outside the section: its lines are only panes)");

    for word in ["send-keys", "new-session", "kill-session", "kill-pane", "attach-session", "claude attach"] {
        assert!(!cmd.contains(word), "the read changes nothing on the machine: `{word}`");
    }
}

// ---------------------------------------------------------------------------
// 1b. 実行(sshd 無し): 偽の tmux・偽の claude を一時の HOME に置いて REMOTE_COMMAND を /bin/sh -c で動かす
// ---------------------------------------------------------------------------

fn make_executable(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
}

/// 一時の HOME(`.local/bin` に偽の claude。一覧は Background 1 件)。`.profile` で `.local/bin` を PATH の先頭に置く。
fn remote_home() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().canonicalize().unwrap();
    let bin = home.join(".local/bin");
    std::fs::create_dir_all(&bin).unwrap();
    std::fs::write(home.join("agents.json"), format!("[{}]", bg(NIGHTLY_ID, Some("nightly"), ROOT))).unwrap();
    std::fs::write(
        bin.join("claude"),
        format!(
            "#!/bin/sh\nif [ \"$1\" = \"agents\" ] && [ \"$2\" = \"--json\" ]; then cat '{}'; exit 0; fi\nif [ \"$1\" = \"--version\" ]; then echo '2.1.346 (Claude Code)'; exit 0; fi\nexit 1\n",
            home.join("agents.json").display()
        ),
    )
    .unwrap();
    make_executable(&bin.join("claude"));
    std::fs::write(home.join(".profile"), "PATH=\"$HOME/.local/bin:$PATH\"\nexport PATH\n").unwrap();
    dir
}

fn install_tmux(home: &Path, script: &str) {
    let path = home.join(".local/bin/tmux");
    std::fs::write(&path, script).unwrap();
    make_executable(&path);
}

/// reviewer 2 回目の差し戻し R1: 書いたばかりの偽の tmux は、この Mac では初回の実行だけが遅い(syspolicyd が初回を確かめる。
/// 最大 1 秒ほど)。見張り(1〜2 秒)の中で答えるはずの呼び出しが、その遅れで切られないよう、本番の前に 1 回空打ちする
/// (引数 `__vl_warm__`: どの偽の tmux もすぐ終わる。答えない作りの偽の tmux〔無条件の `exec sleep`〕には使わない)。
/// 空打ちが書いた記録(`calls`・`tmux-args.txt`)は消す。
fn warm_tmux(home: &Path) {
    let mut child = Command::new(home.join(".local/bin/tmux"))
        .arg("__vl_warm__")
        .env_clear()
        .env("HOME", home)
        .env("PATH", "/usr/bin:/bin")
        .current_dir(home)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("run the fake tmux once");
    let started = Instant::now();
    while child.try_wait().unwrap().is_none() {
        if started.elapsed() > Duration::from_secs(10) {
            let _ = child.kill();
            break;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    let _ = child.wait();
    let _ = std::fs::remove_file(home.join("calls"));
    let _ = std::fs::remove_file(home.join("tmux-args.txt"));
}

/// 答える偽の tmux を置き、1 回空打ちしておく(R1)。
fn install_answering_tmux(home: &Path, script: &str) {
    install_tmux(home, script);
    warm_tmux(home);
}

/// 偽の tmux: 受けた引数を 1 行ずつ `$HOME/tmux-args.txt` に書き、list-panes には `$HOME/panes.txt` をそのまま出す。
const FAKE_TMUX_LISTING: &str = "#!/bin/sh\nprintf '%s\\n' \"$@\" > \"$HOME/tmux-args.txt\"\nfor a in \"$@\"; do\n  if [ \"$a\" = list-panes ]; then cat \"$HOME/panes.txt\"; exit 0; fi\ndone\nexit 1\n";

struct Run {
    stdout: Option<String>,
    finished_on_its_own: bool,
}

fn run_remote_command(home: &Path, extra_env: &[(&str, &str)], deadline: Duration) -> Run {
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
        // A real tmux, if one is found, looks for its server here (none): the default server is never reached.
        .env("TMUX_TMPDIR", home)
        .current_dir(home)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    for (key, value) in extra_env {
        command.env(key, value);
    }
    let started = Instant::now();
    let mut child = command.spawn().expect("spawn /bin/sh");
    let mut stdout = child.stdout.take().unwrap();
    let (tx, rx) = mpsc::channel::<String>();
    std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stdout.read_to_end(&mut buf);
        // 受け側と同じく lossy に読む(cut が UTF-8 の途中で切ることがある)。
        let _ = tx.send(String::from_utf8_lossy(&buf).into_owned());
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
    let stdout = rx.recv_timeout(Duration::from_secs(5)).ok();
    Run { stdout, finished_on_its_own }
}

/// 探した PATH(`__VELLIS_SEARCHED__`)の中で、`$HOME/.local/bin` より前に本物の tmux があるか(あれば偽の tmux は使われない)。
fn real_tmux_first(stdout: &str, home: &Path) -> Option<PathBuf> {
    let searched = stdout.lines().find_map(|l| l.strip_prefix("__VELLIS_SEARCHED__")).map(str::trim)?;
    let local = home.join(".local/bin");
    for dir in searched.split(':').filter(|d| !d.is_empty()) {
        if Path::new(dir) == local {
            return None;
        }
        if Path::new(dir).join("tmux").is_file() {
            return Some(Path::new(dir).join("tmux"));
        }
    }
    None
}

/// 探した PATH のどこかに tmux があるか(偽のものも含む)。
fn any_tmux_on_searched(stdout: &str) -> bool {
    stdout
        .lines()
        .find_map(|l| l.strip_prefix("__VELLIS_SEARCHED__"))
        .map(|s| s.trim().split(':').any(|d| !d.is_empty() && Path::new(d).join("tmux").is_file()))
        .unwrap_or(false)
}

/// (a) 答える tmux: `-u list-panes -a -F <書式>` で呼ばれ、TAB の行(非 ASCII・U+2028・U+0085 を含むタイトル)がそのまま読め、
/// 読めた印が出る。`tmux_panes`(pid → session)は今までどおり。
#[test]
fn ac109_6_the_remote_command_reads_the_panes_with_their_titles_and_marks_the_read() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }
    let dir = remote_home();
    let home = dir.path().canonicalize().unwrap();
    install_answering_tmux(&home, FAKE_TMUX_LISTING);
    let lines = [
        pane(4242, "vellis-1", ROOT, "開発ルール更新のPRマージ"),
        pane(4243, "two words", DOCS, "a\u{2028}b\u{0085}c"),
        pane(4244, "dev", ROOT, ""),
    ];
    std::fs::write(home.join("panes.txt"), format!("{}\n", lines.join("\n"))).unwrap();
    let run = run_remote_command(&home, &[], Duration::from_secs(30));
    assert!(run.finished_on_its_own, "the command finishes on its own");
    let stdout = run.stdout.expect("stdout");
    if let Some(real) = real_tmux_first(&stdout, &home) {
        eprintln!("skipped: a real tmux comes first on the searched PATH: {}", real.display());
        return;
    }
    let args: Vec<String> = std::fs::read_to_string(home.join("tmux-args.txt"))
        .unwrap_or_else(|e| panic!("the fake tmux was not run ({e})\n--- stdout ---\n{stdout}"))
        .lines()
        .map(str::to_string)
        .collect();
    for want in ["-u", "list-panes", "-a", "-F", REMOTE_PANES_FORMAT] {
        assert!(args.iter().any(|a| a == want), "tmux got {want:?}: {args:?}");
    }
    assert!(!args.iter().any(|a| a == "-L" || a == "-S"), "the default server: {args:?}");
    assert_eq!(stdout.lines().filter(|l| l.trim_end() == REMOTE_MARK_TMUX_READ).count(), 1, "the read mark\n--- stdout ---\n{stdout}");

    let read = parse_remote_output(&stdout).unwrap_or_else(|e| panic!("{e:?}\n--- stdout ---\n{stdout}"));
    let want: HashMap<i32, RemotePane> = [
        (4242, RemotePane { session_name: "vellis-1".into(), current_path: ROOT.into(), title: "開発ルール更新のPRマージ".into() }),
        (4243, RemotePane { session_name: "two words".into(), current_path: DOCS.into(), title: "a\u{2028}b\u{0085}c".into() }),
        (4244, RemotePane { session_name: "dev".into(), current_path: ROOT.into(), title: String::new() }),
    ]
    .into_iter()
    .collect();
    assert_eq!(read.panes, Some(want), "--- stdout ---\n{stdout}");
    let sessions: HashMap<i32, String> =
        [(4242, "vellis-1".to_string()), (4243, "two words".to_string()), (4244, "dev".to_string())].into_iter().collect();
    assert_eq!(read.tmux_panes, sessions, "pid → session as before (Issue #963)");
}

/// (b) code-review 1 回目の指摘1: READ 印(ペインが分かる)は、list-panes が成功した(終了コード 0)か、サーバーが無いと分かった
/// (stderr が `no server running`・`error connecting to … (No such file or directory)`)ときだけ。ほかの失敗(版の不整合・
/// ソケットの権限・何も言わない失敗・ペインを出してから失敗)は分からない(印なし・None。ステージ1 の判断の記録 7 のリモート版)。
/// tmux の stderr は出力のどこにも出ない。
/// (c) 答えない tmux(見張りが打ち切る)→ 分からない(印なし)。(d) tmux が無い → 分からない(印なし)。どれも全体は読める。
#[test]
fn ac109_6_the_read_mark_tells_zero_panes_from_unknown_panes() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }
    // (b) 名前・偽の tmux・期待(Some(ペインの pid)=分かる / None=分からない)・出力に出てはならない stderr の語。
    let one_pane: Option<Vec<i32>> = Some(vec![4242]);
    let cases: Vec<(&str, &str, Option<Vec<i32>>, &str)> = vec![
        ("a tmux that lists nothing (exit 0)", "#!/bin/sh\nexit 0\n", Some(vec![]), ""),
        (
            "a warning on stderr, then success",
            "#!/bin/sh\necho 'vl-warn-109: something odd' >&2\nprintf '4242\\tvellis-1\\t/x\\tt\\n'\nexit 0\n",
            one_pane.clone(),
            "vl-warn-109",
        ),
        (
            "no server running",
            "#!/bin/sh\necho 'no server running on /tmp/tmux-1000/default' >&2\nexit 1\n",
            Some(vec![]),
            "no server running",
        ),
        (
            "error connecting (No such file or directory)",
            "#!/bin/sh\necho 'error connecting to /private/tmp/tmux-501/default (No such file or directory)' >&2\nexit 1\n",
            Some(vec![]),
            "error connecting",
        ),
        (
            "protocol version mismatch",
            "#!/bin/sh\necho 'protocol version mismatch (client 8, server 7)' >&2\nexit 1\n",
            None,
            "protocol version mismatch",
        ),
        (
            "error connecting (Permission denied)",
            "#!/bin/sh\necho 'error connecting to /tmp/tmux-0/default (Permission denied)' >&2\nexit 1\n",
            None,
            "error connecting",
        ),
        ("a failure that says nothing", "#!/bin/sh\nexit 1\n", None, ""),
        (
            "panes printed, then a failure",
            "#!/bin/sh\nprintf '4242\\tvellis-1\\t/x\\tt\\n'\necho 'server exited unexpectedly' >&2\nexit 1\n",
            None,
            "server exited unexpectedly",
        ),
    ];
    for (what, script, want, stderr_word) in cases {
        let dir = remote_home();
        let home = dir.path().canonicalize().unwrap();
        install_answering_tmux(&home, script);
        let run = run_remote_command(&home, &[], Duration::from_secs(30));
        assert!(run.finished_on_its_own, "(b) {what}: the command finishes on its own");
        let stdout = run.stdout.expect("stdout");
        if let Some(real) = real_tmux_first(&stdout, &home) {
            eprintln!("skipped (b) {what}: a real tmux comes first on the searched PATH: {}", real.display());
            continue;
        }
        let read = parse_remote_output(&stdout).unwrap_or_else(|e| panic!("(b) {what}: a failing tmux is not a failed run: {e:?}\n{stdout}"));
        let marks = stdout.lines().filter(|l| l.trim_end() == REMOTE_MARK_TMUX_READ).count();
        match &want {
            Some(pids) => {
                assert_eq!(marks, 1, "(b) {what}: the panes are known: one read mark\n--- stdout ---\n{stdout}");
                let mut got: Vec<i32> = read.panes.as_ref().map(|p| p.keys().copied().collect()).unwrap_or_else(|| vec![-1]);
                got.sort();
                assert_eq!(&got, pids, "(b) {what}: known, with these panes\n--- stdout ---\n{stdout}");
            }
            None => {
                assert_eq!(marks, 0, "(b) {what}: not known: no read mark\n--- stdout ---\n{stdout}");
                assert_eq!(read.panes, None, "(b) {what}: unknown (not zero panes)\n--- stdout ---\n{stdout}");
            }
        }
        if !stderr_word.is_empty() {
            assert!(!stdout.contains(stderr_word), "(b) {what}: tmux's stderr goes nowhere in the output (`{stderr_word}`)\n--- stdout ---\n{stdout}");
        }
    }

    // (c)
    let dir = remote_home();
    let home = dir.path().canonicalize().unwrap();
    install_tmux(&home, "#!/bin/sh\nprintf '4242\\thalf\\t/x\\ttold\\n'\nexec sleep 40\n");
    let run = run_remote_command(&home, &[(REMOTE_TMUX_WATCHDOG_ENV, "1")], Duration::from_secs(30));
    assert!(run.finished_on_its_own, "(c) the watchdog ends the run");
    let stdout = run.stdout.expect("stdout");
    if let Some(real) = real_tmux_first(&stdout, &home) {
        eprintln!("skipped (c): a real tmux comes first on the searched PATH: {}", real.display());
    } else {
        assert!(!stdout.lines().any(|l| l.trim_end() == REMOTE_MARK_TMUX_READ), "(c) a cut tmux: no read mark\n--- stdout ---\n{stdout}");
        let read = parse_remote_output(&stdout).unwrap_or_else(|e| panic!("{e:?}\n{stdout}"));
        assert_eq!(read.panes, None, "(c) unknown");
        assert!(read.tmux_panes.is_empty());
    }

    // (d)
    let dir = remote_home();
    let home = dir.path().canonicalize().unwrap();
    let run = run_remote_command(&home, &[], Duration::from_secs(30));
    let stdout = run.stdout.expect("stdout");
    if any_tmux_on_searched(&stdout) {
        eprintln!("skipped (d): a tmux is on the searched PATH of this machine");
    } else {
        assert!(!stdout.lines().any(|l| l.trim_end() == REMOTE_MARK_TMUX_READ), "(d) no tmux: no read mark\n--- stdout ---\n{stdout}");
        assert_eq!(parse_remote_output(&stdout).unwrap().panes, None, "(d) unknown");
    }
}

/// 決まった PATH のログインシェル(`$SHELL -ilc` に PATH を答える)。探す PATH は `$HOME/.local/bin:/usr/bin:/bin` だけになり、
/// このマシンの tmux(Homebrew など)に左右されない。
const FAKE_LOGIN_SHELL: &str = "#!/bin/sh\nPATH=\"$HOME/.local/bin:/usr/bin:/bin\"\nexport PATH\nexec /bin/sh -c \"$2\"\n";

fn install_login_shell(home: &Path) -> String {
    let path = home.join("fake-login-shell");
    std::fs::write(&path, FAKE_LOGIN_SHELL).unwrap();
    make_executable(&path);
    path.to_string_lossy().into_owned()
}

/// 仕上げの 4 回目の見直し (1): tmux が見つからない(探した PATH に実行できる tmux が無い)ときだけ、節の外(TMUX_END の後・
/// ROOTS_BEGIN の前)に `__VELLIS_TMUX_NONE__` が 1 回出て、READ 印は出ない(`RemoteRead::tmux_missing` = true・panes = None)。
/// tmux があれば(答える・サーバーが無い・`protocol version mismatch` で失敗する・見張りが切る)出ない(tmux_missing = false)。
#[test]
fn ac109_6_the_none_mark_tells_a_machine_without_tmux() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }
    assert_eq!(REMOTE_MARK_TMUX_NONE, "__VELLIS_TMUX_NONE__");
    let cmd: &'static str = REMOTE_COMMAND;
    assert_eq!(cmd.matches(REMOTE_MARK_TMUX_NONE).count(), 1, "the none mark is printed from one place");
    let none_at = cmd.find(REMOTE_MARK_TMUX_NONE).unwrap();
    assert!(
        cmd.find(REMOTE_MARK_TMUX_END).unwrap() < none_at && none_at < cmd.find(REMOTE_MARK_ROOTS_BEGIN).unwrap(),
        "TMUX_END < TMUX_NONE < ROOTS_BEGIN (outside the section)"
    );

    // (script for tmux, or None for no tmux; whether it is executable; want tmux_missing; want the read mark)
    let cases: Vec<(&str, Option<&str>, bool, bool, bool)> = vec![
        ("no tmux at all", None, true, true, false),
        ("a tmux file that cannot be run", Some(FAKE_TMUX_LISTING), false, true, false),
        ("a tmux that answers", Some(FAKE_TMUX_LISTING), true, false, true),
        ("a tmux without a server", Some("#!/bin/sh\necho 'no server running on /tmp/tmux-1000/default' >&2\nexit 1\n"), true, false, true),
        ("a tmux that fails otherwise", Some("#!/bin/sh\necho 'protocol version mismatch (client 8, server 7)' >&2\nexit 1\n"), true, false, false),
        ("a tmux the watchdog cuts", Some("#!/bin/sh\nexec sleep 40\n"), true, false, false),
    ];
    for (what, script, executable, want_missing, want_read) in cases {
        let dir = remote_home();
        let home = dir.path().canonicalize().unwrap();
        std::fs::write(home.join("panes.txt"), format!("{}\n", pane(4242, "vellis-1", ROOT, "t"))).unwrap();
        let cut = script.is_some_and(|s| s.contains("exec sleep"));
        if let Some(script) = script {
            let path = home.join(".local/bin/tmux");
            std::fs::write(&path, script).unwrap();
            if executable {
                make_executable(&path);
                if !cut {
                    warm_tmux(&home);
                }
            } else {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();
            }
        }
        let shell = install_login_shell(&home);
        // R1: the watchdog cuts at 1 s only where a cut is what is looked at; a tmux that answers gets 8 s.
        let watchdog = if cut { "1" } else { "8" };
        let run = run_remote_command(&home, &[("SHELL", shell.as_str()), (REMOTE_TMUX_WATCHDOG_ENV, watchdog)], Duration::from_secs(30));
        assert!(run.finished_on_its_own, "{what}: the command finishes on its own");
        let stdout = run.stdout.expect("stdout");
        if script.is_none() && any_tmux_on_searched(&stdout) {
            eprintln!("skipped ({what}): a tmux is on the searched PATH of this machine");
            continue;
        }
        let nones: Vec<&str> = stdout.lines().filter(|l| l.trim_end() == REMOTE_MARK_TMUX_NONE).collect();
        let reads = stdout.lines().filter(|l| l.trim_end() == REMOTE_MARK_TMUX_READ).count();
        if want_missing {
            assert_eq!(nones, vec![REMOTE_MARK_TMUX_NONE], "{what}: the none mark, once\n--- stdout ---\n{stdout}");
        } else {
            assert!(nones.is_empty(), "{what}: a tmux was found: no none mark\n--- stdout ---\n{stdout}");
        }
        assert_eq!(reads, usize::from(want_read), "{what}: the read mark\n--- stdout ---\n{stdout}");
        let read = parse_remote_output(&stdout).unwrap_or_else(|e| panic!("{what}: {e:?}\n--- stdout ---\n{stdout}"));
        assert_eq!(read.tmux_missing, want_missing, "{what}: RemoteRead::tmux_missing\n--- stdout ---\n{stdout}");
        assert_eq!(read.panes.is_some(), want_read, "{what}: panes known only with the read mark");
    }
}

/// 仕上げの 4 回目の見直し (1) 受け側: `tmux_missing` は、節の後の NONE の印(行の完全一致・末尾の `\r` だけ許す)のときだけ。
/// 節の中の行・TAB の付いた形・印の無い出力では false。
#[test]
fn ac109_6_remote_read_tells_tmux_missing_only_by_the_whole_none_mark() {
    let sessions = two_backgrounds();
    let missing = parse_remote_output(&output(&sessions, &base_ps(), Tmux::Missing)).unwrap();
    assert!(missing.tmux_missing, "the none mark after the section");
    assert_eq!(missing.panes, None, "no tmux: the panes are not known");
    for (what, tmux) in [("unknown", Tmux::Unknown), ("zero panes", Tmux::Known(&[]))] {
        assert!(!parse_remote_output(&output(&sessions, &base_ps(), tmux)).unwrap().tmux_missing, "{what}: not missing");
    }
    let inside = [REMOTE_MARK_TMUX_NONE.to_string()];
    let read = parse_remote_output(&output(&sessions, &base_ps(), Tmux::LinesWithoutMark(&inside))).unwrap();
    assert!(!read.tmux_missing, "the mark as a line inside the section is no mark");
    let tabbed = output(&sessions, &base_ps(), Tmux::Missing)
        .replace(&format!("{REMOTE_MARK_TMUX_NONE}\n"), &format!("{REMOTE_MARK_TMUX_NONE}\t\n"));
    assert!(!parse_remote_output(&tabbed).unwrap().tmux_missing, "`__VELLIS_TMUX_NONE__<TAB>` is no mark");
    let crlf = output(&sessions, &base_ps(), Tmux::Missing)
        .replace(&format!("{REMOTE_MARK_TMUX_NONE}\n"), &format!("{REMOTE_MARK_TMUX_NONE}\r\n"));
    assert!(parse_remote_output(&crlf).unwrap().tmux_missing, "a CR at the end is allowed");
}

/// 実際の出力の ps の節を、手で書いた行に替える(このマシンの `ps` ではなく、偽の tmux のペインに合うプロセスの木で結び付けを見る)。
fn with_ps_section(stdout: &str, ps_lines: &[String]) -> String {
    let begin_mark = "__VELLIS_PS_BEGIN__\n";
    let begin = stdout.find(begin_mark).unwrap_or_else(|| panic!("no ps section\n{stdout}")) + begin_mark.len();
    let end = stdout.find("__VELLIS_PS_END__").unwrap_or_else(|| panic!("no ps end\n{stdout}"));
    let mut lines = vec![ps(1, 0, "launchd", "/sbin/launchd")];
    lines.extend(ps_lines.iter().cloned());
    format!("{}{}\n{}", &stdout[..begin], lines.join("\n"), &stdout[end..])
}

/// code-review 1 回目の指摘3: `#{pane_current_path}` に TAB・改行を持つペインがあっても、ほかのペインの行・節の印・READ 印・
/// roots の節は壊れない(改行で偽の印の行・偽の roots の行を作れない)。TAB で割れた行のタイトル(`/w/x<TAB>nightly` と空の
/// タイトル → `nightly<TAB>`)で Background を結ばない。ほかのペインの `claude attach` は今までどおり結ぶ。
#[test]
fn ac109_6_a_tab_or_a_line_break_in_a_pane_folder_breaks_nothing() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }
    let dir = remote_home();
    let home = dir.path().canonicalize().unwrap();
    std::fs::write(home.join("agents.json"), format!("[{}]", two_backgrounds().join(","))).unwrap();
    install_answering_tmux(&home, FAKE_TMUX_LISTING);
    let forged_path = "/w/y\n__VELLIS_TMUX_END__\n__VELLIS_TMUX_READ__\n__VELLIS_ROOTS_BEGIN__\nc /forged\nd /forged\n__VELLIS_ROOTS_END__\nz";
    let lines = [
        pane(2360, "vellis-1", ROOT, "Alis4.local"),
        // A TAB in the folder and an empty title: split at the first TABs the title would be `nightly<TAB>`.
        pane(2361, "notes", "/w/x\tnightly", ""),
        // A line break in the folder carrying forged marks and roots lines.
        pane(2362, "dev", forged_path, "Alis4.local"),
        pane(2363, "last", DOCS, "Alis4.local"),
    ];
    std::fs::write(home.join("panes.txt"), format!("{}\n", lines.join("\n"))).unwrap();
    let run = run_remote_command(&home, &[], Duration::from_secs(30));
    assert!(run.finished_on_its_own, "the command finishes on its own");
    let stdout = run.stdout.expect("stdout");
    if let Some(real) = real_tmux_first(&stdout, &home) {
        eprintln!("skipped: a real tmux comes first on the searched PATH: {}", real.display());
        return;
    }
    for mark in [REMOTE_MARK_TMUX_END, REMOTE_MARK_TMUX_READ, REMOTE_MARK_ROOTS_BEGIN, "__VELLIS_ROOTS_END__"] {
        assert_eq!(
            stdout.lines().filter(|l| l.trim_end() == mark).count(),
            1,
            "`{mark}` stands once as a line: no pane's folder forges it\n--- stdout ---\n{stdout}"
        );
    }
    let read = parse_remote_output(&stdout).unwrap_or_else(|e| panic!("{e:?}\n--- stdout ---\n{stdout}"));
    assert!(!read.git_facts.contains_key("/forged"), "no roots line comes from a pane's folder: {:?}", read.git_facts);
    let panes = read.panes.clone().unwrap_or_else(|| panic!("list-panes succeeded: the panes are known\n--- stdout ---\n{stdout}"));
    assert_eq!(
        panes.get(&2360),
        Some(&RemotePane { session_name: "vellis-1".into(), current_path: ROOT.into(), title: "Alis4.local".into() }),
        "the pane before is read as written"
    );
    assert_eq!(
        panes.get(&2363),
        Some(&RemotePane { session_name: "last".into(), current_path: DOCS.into(), title: "Alis4.local".into() }),
        "the pane after is read as written"
    );
    for (pid, pane) in &panes {
        for field in [&pane.session_name, &pane.current_path, &pane.title] {
            assert!(!field.contains('\t') && !field.contains('\n'), "pane {pid}: no TAB or line break in a field: {pane:?}");
        }
        assert!(!pane.title.contains("nightly"), "pane {pid}: a folder's piece is never a title: {pane:?}");
    }
    if let Some(p) = panes.get(&2361) {
        assert_eq!((p.current_path.as_str(), p.title.as_str()), ("", ""), "the TAB line, if kept: no folder, its own (empty) title");
    }
    if let Some(p) = panes.get(&2362) {
        assert!(p.current_path.is_empty(), "the broken line, if kept: no folder: {p:?}");
    }
    assert_eq!(read.tmux_panes.get(&2360).map(String::as_str), Some("vellis-1"));
    assert_eq!(read.tmux_panes.get(&2363).map(String::as_str), Some("last"));

    // The rows: `claude attach <weekly>` under vellis-1 ties; `claude agents` under the TAB pane never ties nightly.
    let mut ps_lines = base_ps();
    ps_lines.push(ps(2363, 2340, "zsh", "-zsh"));
    ps_lines.push(ps(2370, 2360, "claude", &format!("claude attach {WEEKLY_ID}")));
    ps_lines.push(ps(2380, 2361, "claude", "claude agents"));
    let spliced = with_ps_section(&stdout, &ps_lines);
    let rows = remote_panel_read(HOST, &spliced, NOW).unwrap_or_else(|e| panic!("{e:?}\n--- stdout ---\n{spliced}")).rows;
    assert_eq!(by_key(&rows, &bg_key(WEEKLY_ID)).origin, tied("vellis-1", WEEKLY_ID, 2360, PaneClient::Attach), "the good pane still ties");
    assert_eq!(
        by_key(&rows, &bg_key(NIGHTLY_ID)).origin,
        Origin::BackgroundOutsideTmux { tty: None },
        "nightly is tied by no piece of a folder (契約3 stays)"
    );
}

/// 仕上げの 3 回目の見直し (A)(B): 実コマンド(/bin/sh)に、フォルダの改行の後に TAB 付きの印(`__VELLIS_TMUX_END__<TAB>` …・
/// タイトルが空のときは行末が TAB になる)や `1234<TAB>title` を持つペイン、ESC・CR・BEL を持つペインを通す。
/// - 印の行はちょうど 1 回で、TAB の付いた印の形の行は出力に出ない(第 1 欄が数でない断片は捨てる)
/// - 前後のペインの行は失われない。割れた行のペインは pid とセッションだけ残る(フォルダ・タイトルなし)
/// - どのペインのどの欄にも制御文字は無く、印の形のセッション名は無い
/// - (B) フォルダ・タイトルが汚れていても、pid とセッションがきれいならそのペインは残り、その中の claude は tmux の行のまま。
///   セッション名が汚れたペインは捨てる
#[test]
fn ac109_6_forged_marks_and_control_characters_in_pane_lines_break_nothing() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }
    let dir = remote_home();
    let home = dir.path().canonicalize().unwrap();
    let sessions = with(two_backgrounds(), &[interactive("r1", 2501, "direct", ROOT)]);
    std::fs::write(home.join("agents.json"), format!("[{}]", sessions.join(","))).unwrap();
    install_answering_tmux(&home, FAKE_TMUX_LISTING);
    let lines = [
        pane(2360, "vellis-1", ROOT, "Alis4.local"),
        pane(2364, "e1", "/a\n__VELLIS_TMUX_END__\t", ""),
        pane(2365, "e2", "/a\n__VELLIS_TMUX_READ__\t", ""),
        pane(2366, "e3", "/a\n__VELLIS_ROOTS_BEGIN__\t", ""),
        pane(2367, "e4", "/a\n__VELLIS_REMOTE_END__\t", ""),
        pane(2368, "e5", "/b\n1234\ttitle", ""),
        pane(2369, "e6", "/a\n__VELLIS_TMUX_END__", "T"),
        pane(2371, "esc", ROOT, "\u{1b}[31mred"),
        pane(2372, "cr", "/c\rx", "T"),
        pane(2373, "bad\u{1b}name", ROOT, "T"),
        pane(2374, "s\u{7}", "/d", "\u{7}"),
        pane(2363, "last", DOCS, "Alis4.local"),
    ];
    std::fs::write(home.join("panes.txt"), format!("{}\n", lines.join("\n"))).unwrap();
    let run = run_remote_command(&home, &[], Duration::from_secs(30));
    assert!(run.finished_on_its_own, "the command finishes on its own");
    let stdout = run.stdout.expect("stdout");
    if let Some(real) = real_tmux_first(&stdout, &home) {
        eprintln!("skipped: a real tmux comes first on the searched PATH: {}", real.display());
        return;
    }
    for mark in [
        REMOTE_MARK_TMUX_BEGIN,
        REMOTE_MARK_TMUX_END,
        REMOTE_MARK_TMUX_READ,
        REMOTE_MARK_ROOTS_BEGIN,
        "__VELLIS_ROOTS_END__",
        "__VELLIS_REMOTE_END__",
    ] {
        let hits: Vec<&str> = stdout.lines().filter(|l| l.trim_end() == mark).collect();
        assert_eq!(hits, vec![mark], "`{mark}`: exactly one line, the mark itself (no TAB after it)\n--- stdout ---\n{stdout}");
    }
    assert!(
        !stdout.lines().any(|l| l.starts_with("__VELLIS_") && l.contains('\t')),
        "no mark-shaped line with a TAB is printed\n--- stdout ---\n{stdout}"
    );

    let read = parse_remote_output(&stdout).unwrap_or_else(|e| panic!("{e:?}\n--- stdout ---\n{stdout}"));
    let panes = read.panes.clone().unwrap_or_else(|| panic!("list-panes succeeded: the panes are known\n--- stdout ---\n{stdout}"));
    let p = |session: &str, path: &str, title: &str| RemotePane { session_name: session.into(), current_path: path.into(), title: title.into() };
    assert_eq!(panes.get(&2360), Some(&p("vellis-1", ROOT, "Alis4.local")), "the pane before");
    assert_eq!(panes.get(&2363), Some(&p("last", DOCS, "Alis4.local")), "the pane after is not lost");
    for (pid, session) in [(2364, "e1"), (2365, "e2"), (2366, "e3"), (2367, "e4"), (2368, "e5"), (2369, "e6")] {
        assert_eq!(panes.get(&pid), Some(&p(session, "", "")), "pane {pid}: broken by its folder, its pid and session stay");
    }
    // (B)
    assert_eq!(panes.get(&2371), Some(&p("esc", "", "")), "ESC in the title: the pid and session stay");
    assert_eq!(panes.get(&2372), Some(&p("cr", "", "")), "CR in the folder: the pid and session stay");
    assert_eq!(panes.get(&2373), None, "a session name with ESC: dropped");
    assert_eq!(panes.get(&2374), None, "a session name with BEL: dropped");
    for (pid, pane) in &panes {
        for field in [&pane.session_name, &pane.current_path, &pane.title] {
            assert!(!field.chars().any(char::is_control), "pane {pid}: no control character in a field: {pane:?}");
        }
        assert!(!pane.session_name.starts_with("__VELLIS_"), "pane {pid}: no mark as a session: {pane:?}");
    }
    // 限り(契約の注): `1234<TAB>title` の断片は pid とセッションだけで残りうる。残っても、フォルダ・タイトルは持たない。
    if let Some(forged) = panes.get(&1234) {
        assert_eq!((forged.current_path.as_str(), forged.title.as_str()), ("", ""), "a fragment carries no folder or title: {forged:?}");
    }
    assert_eq!(read.tmux_panes.get(&2371).map(String::as_str), Some("esc"), "Issue #963's table keeps the pane");
    assert!(read.git_facts.keys().all(|k| !k.contains("__VELLIS")), "no roots fact from a pane line: {:?}", read.git_facts);

    // (B) The claude running in the ESC-titled pane stays a tmux row of `esc`.
    let mut ps_lines = base_ps();
    ps_lines.push(ps(2371, 2340, "zsh", "-zsh"));
    ps_lines.push(ps(2501, 2371, "claude", "claude"));
    let spliced = with_ps_section(&stdout, &ps_lines);
    let rows = remote_panel_read(HOST, &spliced, NOW).unwrap_or_else(|e| panic!("{e:?}\n--- stdout ---\n{spliced}")).rows;
    assert_eq!(
        by_key(&rows, &pid_key(2501)).origin,
        Origin::Tmux { tty: None, session: Some("esc".into()) },
        "a pane whose title has a control character is still that claude's tmux session"
    );
}

/// 仕上げの 3 回目の見直し (A) 受け側: tmux の節の印は行の完全一致(末尾の `\r` だけ許す)。`__VELLIS_TMUX_END__<TAB>` は節を
/// 終えず、`__VELLIS_TMUX_READ__<TAB>` は読めた印にならない。
#[test]
fn ac109_6_the_reader_takes_a_tmux_mark_only_as_the_whole_line() {
    let sessions = two_backgrounds();
    let lines = [pane(2360, "vellis-1", ROOT, "t"), "__VELLIS_TMUX_END__\t".to_string(), pane(2363, "last", DOCS, "u")];
    let read = parse_remote_output(&output(&sessions, &base_ps(), Tmux::Known(&lines))).unwrap();
    let panes = read.panes.expect("the real marks are there: known");
    let mut pids: Vec<i32> = panes.keys().copied().collect();
    pids.sort();
    assert_eq!(pids, vec![2360, 2363], "`__VELLIS_TMUX_END__<TAB>` does not end the section; the pane after it is read");

    let unknown = output(&sessions, &base_ps(), Tmux::LinesWithoutMark(&lines[..1]));
    let forged = unknown.replace(&format!("{REMOTE_MARK_ROOTS_BEGIN}\n"), &format!("{REMOTE_MARK_TMUX_READ}\t\n{REMOTE_MARK_ROOTS_BEGIN}\n"));
    assert!(forged.contains(&format!("{REMOTE_MARK_TMUX_READ}\t\n")));
    assert_eq!(parse_remote_output(&forged).unwrap().panes, None, "`__VELLIS_TMUX_READ__<TAB>` is not the read mark");
    let spaced = unknown.replace(&format!("{REMOTE_MARK_ROOTS_BEGIN}\n"), &format!("{REMOTE_MARK_TMUX_READ} \n{REMOTE_MARK_ROOTS_BEGIN}\n"));
    assert_eq!(parse_remote_output(&spaced).unwrap().panes, None, "`__VELLIS_TMUX_READ__ ` (a space) is not the read mark");

    // A CR at the end (CRLF) is allowed.
    let crlf = output(&sessions, &base_ps(), Tmux::Known(&lines[..1]))
        .replace(&format!("{REMOTE_MARK_TMUX_BEGIN}\n"), &format!("{REMOTE_MARK_TMUX_BEGIN}\r\n"))
        .replace(&format!("{REMOTE_MARK_TMUX_END}\n"), &format!("{REMOTE_MARK_TMUX_END}\r\n"))
        .replace(&format!("{REMOTE_MARK_TMUX_READ}\n"), &format!("{REMOTE_MARK_TMUX_READ}\r\n"));
    let crlf_panes = parse_remote_output(&crlf).unwrap().panes.expect("marks ending in CR are marks");
    assert!(crlf_panes.contains_key(&2360));
}

// ===========================================================================
// 2. 節の行の読み(parse_remote_panes・RemoteRead::panes)の境界
// ===========================================================================

#[test]
fn ac109_6_parse_remote_panes_reads_four_fields_by_tabs_and_drops_bad_lines() {
    let text = [
        pane(10, "vellis-1", ROOT, "✳ nightly"),
        pane(11, "two words", "/a b/c", "title with  spaces"),
        "12\tcut-name".to_string(),                // cut: path and title gone
        format!("13\tdev\t{ROOT}"),                // cut: title gone
        pane(14, "dev", ROOT, ""),                 // an empty title (a trailing TAB)
        "15 old-format".to_string(),               // no TAB: dropped
        format!("x9\tneg\t{ROOT}\tt"),             // pid not a number: dropped
        pane(16, "", ROOT, "t"),                   // no session name: dropped
        pane(17, "   ", ROOT, "t"),                // a blank session name: dropped
        String::new(),
        pane(18, "u", ROOT, "a\u{2028}b\u{0085}c…"), // U+2028 / U+0085 / … stay in one line's title
        format!("19\tlossy\t{ROOT}\tweekly dig\u{FFFD}"), // cut in the middle of a character, read lossy
    ]
    .join("\n");
    let panes = parse_remote_panes(&text);
    let p = |session: &str, path: &str, title: &str| RemotePane { session_name: session.into(), current_path: path.into(), title: title.into() };
    let want: HashMap<i32, RemotePane> = [
        (10, p("vellis-1", ROOT, "✳ nightly")),
        (11, p("two words", "/a b/c", "title with  spaces")),
        (12, p("cut-name", "", "")),
        (13, p("dev", ROOT, "")),
        (14, p("dev", ROOT, "")),
        (18, p("u", ROOT, "a\u{2028}b\u{0085}c…")),
        (19, p("lossy", ROOT, "weekly dig\u{FFFD}")),
    ]
    .into_iter()
    .collect();
    assert_eq!(panes, want);
    assert!(parse_remote_panes("").is_empty());
    // A TAB in the path (code-review 1 回目の指摘3) is left to the command (the line is dropped there) or to this reader; that the
    // whole read ties nothing by such a line is `ac109_6_a_tab_or_a_line_break_in_a_pane_folder_breaks_nothing`.
}

/// 読めた印と節の印の組み合わせ → Some / None。`tmux_panes`(pid → session)は印に関係なく、節がそろっていれば TAB の行から。
#[test]
fn ac109_6_remote_read_knows_the_panes_only_with_the_read_mark_and_a_whole_section() {
    let lines = [pane(2360, "vellis-1", ROOT, "t")];
    let sessions = two_backgrounds();
    let known = parse_remote_output(&output(&sessions, &base_ps(), Tmux::Known(&lines))).unwrap();
    assert_eq!(
        known.panes,
        Some([(2360, RemotePane { session_name: "vellis-1".into(), current_path: ROOT.into(), title: "t".into() })].into_iter().collect())
    );
    assert_eq!(known.tmux_panes, [(2360, "vellis-1".to_string())].into_iter().collect::<HashMap<_, _>>());

    let zero = parse_remote_output(&output(&sessions, &base_ps(), Tmux::Known(&[]))).unwrap();
    assert_eq!(zero.panes, Some(HashMap::new()), "read, no pane: zero known");

    let unknown = parse_remote_output(&output(&sessions, &base_ps(), Tmux::Unknown)).unwrap();
    assert_eq!(unknown.panes, None, "no read mark: unknown");

    let no_mark = parse_remote_output(&output(&sessions, &base_ps(), Tmux::LinesWithoutMark(&lines))).unwrap();
    assert_eq!(no_mark.panes, None, "lines without the read mark: unknown");
    assert_eq!(no_mark.tmux_panes, [(2360, "vellis-1".to_string())].into_iter().collect::<HashMap<_, _>>(), "Issue #963's table as before");

    let broken = parse_remote_output(&output(&sessions, &base_ps(), Tmux::BrokenSection(&lines))).unwrap_or_else(|e| panic!("still readable: {e:?}"));
    assert_eq!(broken.panes, None, "a broken section: unknown");
    assert!(broken.tmux_panes.is_empty());
    assert_eq!(broken.sessions, known.sessions, "the rest of the run is read as before");
}

// ===========================================================================
// 3. リモートの行(remote_panel_read): AC-109-1〜3・5 をリモートに
// ===========================================================================

/// AC-109-1: ペインの下の `claude attach <id>` → その Background の行が 1 つ、tmux · Background の行になる(名前・状態ほかはそのまま)。
/// クライアントのプロセスは行にならない。どのペインからも付いていない Background は、付いていない印の行になる。
#[test]
fn ac109_6_a_claude_attach_under_a_remote_pane_ties_the_background_row_to_that_pane() {
    let ps_lines = with(base_ps(), &[ps(2370, 2360, "claude", &format!("claude attach {NIGHTLY_ID}"))]);
    let panes = panes_with("Alis4.local");
    let known = read_of(&output(&two_backgrounds(), &ps_lines, Tmux::Known(&panes)));
    let unknown = read_of(&output(&two_backgrounds(), &ps_lines, Tmux::Unknown));

    let nightly = bg_key(NIGHTLY_ID);
    assert_eq!(
        by_key(&known.rows, &nightly),
        &same_row_with_origin(by_key(&unknown.rows, &nightly), tied("vellis-1", NIGHTLY_ID, 2360, PaneClient::Attach)),
        "only the place changes: tmux vellis-1 · Background (no tty on a remote)"
    );
    let weekly = bg_key(WEEKLY_ID);
    assert_eq!(
        by_key(&known.rows, &weekly),
        &same_row_with_origin(by_key(&unknown.rows, &weekly), Origin::BackgroundOutsideTmux { tty: None }),
        "契約3: attached from no pane → the outside-tmux row"
    );
    assert_eq!(known.rows.len(), unknown.rows.len(), "one row per session; the client is not a row");
    assert!(known.rows.iter().all(|r| r.key != pid_key(2370)), "the client process is no row");
    assert!(agent_view_rows(&known.rows).is_empty(), "a `claude attach` pane adds no agent view row");
    let in_panel: Vec<String> = remote_panel_rows(&known.rows, ROOT, known.home.as_deref()).into_iter().map(|r| r.key).collect();
    assert!(in_panel.contains(&nightly), "the tied row stays in the panel's range: {in_panel:?}");
}

/// AC-109-2: `claude agents` のペインのタイトルで結ぶ(印 ✳・点字の印を外す・`…` は頭の一致・ちょうど 1 つ)。
#[test]
fn ac109_6_a_claude_agents_pane_is_tied_by_its_title() {
    let ps_lines = with(base_ps(), &[ps(2380, 2361, "claude", "claude agents")]);
    for title in ["✳ weekly digest", "\u{2802} weekly digest", "weekly digest", "  weekly…", "weekly digest…"] {
        let panes = panes_with(title);
        let known = read_of(&output(&two_backgrounds(), &ps_lines, Tmux::Known(&panes)));
        let unknown = read_of(&output(&two_backgrounds(), &ps_lines, Tmux::Unknown));
        let weekly = bg_key(WEEKLY_ID);
        assert_eq!(
            by_key(&known.rows, &weekly),
            &same_row_with_origin(by_key(&unknown.rows, &weekly), tied("notes", WEEKLY_ID, 2361, PaneClient::AgentView)),
            "title {title:?}: tied to the notes pane"
        );
        assert!(agent_view_rows(&known.rows).is_empty(), "title {title:?}: the pane is told, no agent view row");
        assert_eq!(by_key(&known.rows, &bg_key(NIGHTLY_ID)).origin, Origin::BackgroundOutsideTmux { tty: None });
    }
}

/// AC-109-2: 付いている先が分からない `claude agents` のペイン → `agent view` の行(状態なし・tmux のセッション・ペインのフォルダ)。
/// Background の行は契約3 のまま(印付き)。分からないタイトル: ホスト名(未設定)・空・`…` だけ・一覧の画面・切れて U+FFFD で終わる・
/// 名前の重なりが 2 以上。
#[test]
fn ac109_6_an_untold_claude_agents_pane_is_an_agent_view_row_in_the_panel() {
    let ps_lines = with(base_ps(), &[ps(2380, 2361, "claude", "claude agents")]);
    for title in ["Alis4.local", "", "…", "✳ claude agents", "weekly dig\u{FFFD}"] {
        let panes = panes_with(title);
        let read = read_of(&output(&two_backgrounds(), &ps_lines, Tmux::Known(&panes)));
        let views = agent_view_rows(&read.rows);
        assert_eq!(views.len(), 1, "title {title:?}: one agent view row: {:?}", read.rows);
        let view = views[0];
        assert_eq!(view.key, pid_key(2380), "title {title:?}: keyed by the client's pid, on this host");
        assert_eq!(view.origin, Origin::Tmux { tty: None, session: Some("notes".into()) }, "title {title:?}");
        assert_eq!(view.status, RowStatus::NoState, "title {title:?}: no state");
        assert_eq!(view.pid, Some(2380));
        assert_eq!(view.kind, "claude");
        assert_eq!(
            view.cwd,
            by_key(&read.rows, &bg_key(WEEKLY_ID)).cwd,
            "title {title:?}: the pane's folder ({DOCS}), written as the machine's other rows are"
        );
        let in_panel: Vec<String> = remote_panel_rows(&read.rows, ROOT, read.home.as_deref()).into_iter().map(|r| r.key).collect();
        assert!(in_panel.contains(&view.key), "title {title:?}: the agent view row is in the panel of the root: {in_panel:?}");
        for id in [NIGHTLY_ID, WEEKLY_ID] {
            assert_eq!(by_key(&read.rows, &bg_key(id)).origin, Origin::BackgroundOutsideTmux { tty: None }, "title {title:?}: {id} keeps 契約3");
        }
    }

    // 名前の重なりが 2 以上 → 結ばない。
    let sessions = vec![bg("d1", Some("dup"), ROOT), bg("d2", Some("dup"), ROOT)];
    let panes = panes_with("✳ dup");
    let read = read_of(&output(&sessions, &ps_lines, Tmux::Known(&panes)));
    assert_eq!(agent_view_rows(&read.rows).len(), 1, "two sessions named dup: the pane is not told");
    for id in ["d1", "d2"] {
        assert_eq!(by_key(&read.rows, &bg_key(id)).origin, Origin::BackgroundOutsideTmux { tty: None }, "{id}: not tied");
    }
}

/// U+2028・U+0085 を含む名前とタイトル: 1 行のまま読まれ、同じなら結ぶ。
#[test]
fn ac109_6_a_title_with_line_separators_stays_one_line_and_ties() {
    let name = "line\u{2028}sep\u{0085}x";
    let sessions = vec![bg("ls1", Some(name), ROOT)];
    let ps_lines = with(base_ps(), &[ps(2380, 2361, "claude", "claude agents")]);
    let panes = panes_with(&format!("✳ {name}"));
    let read = read_of(&output(&sessions, &ps_lines, Tmux::Known(&panes)));
    assert_eq!(by_key(&read.rows, &bg_key("ls1")).origin, tied("notes", "ls1", 2361, PaneClient::AgentView));
    assert!(agent_view_rows(&read.rows).is_empty());
}

/// id で結ぶのは完全に一致したときだけ。クライアントに数えないもの: `claude agents --json`・親が claude の claude・npm の claude
/// (argv[0] が node)。一覧の Background でない id。
#[test]
fn ac109_6_only_an_exact_background_id_of_a_real_client_ties() {
    let sessions = with(two_backgrounds(), &[interactive("r1", 2501, "direct", ROOT)]);
    let cases: Vec<(&str, Vec<String>)> = vec![
        ("a prefix of the id", vec![ps(2370, 2360, "claude", "claude attach 029608b")]),
        ("the id and more", vec![ps(2370, 2360, "claude", "claude attach 029608b3x")]),
        ("an interactive session's id", vec![ps(2370, 2360, "claude", "claude attach r1"), ps(2501, 2362, "claude", "claude")]),
        ("claude agents --json", vec![ps(2370, 2360, "claude", "claude agents --json")]),
        (
            "a claude's child",
            vec![ps(2369, 2360, "claude", "claude"), ps(2370, 2369, "claude", &format!("claude attach {NIGHTLY_ID}"))],
        ),
        ("npm's claude (node …/cli.js)", vec![ps(2370, 2360, "node", &format!("/usr/bin/node /usr/lib/node_modules/@anthropic-ai/claude-code/cli.js attach {NIGHTLY_ID}"))]),
        ("no pane up its parents", vec![ps(2370, 1, "claude", &format!("claude attach {NIGHTLY_ID}"))]),
    ];
    let panes = panes_with("Alis4.local");
    for (what, extra) in cases {
        let read = read_of(&output(&sessions, &with(base_ps(), &extra), Tmux::Known(&panes)));
        assert_eq!(by_key(&read.rows, &bg_key(NIGHTLY_ID)).origin, Origin::BackgroundOutsideTmux { tty: None }, "{what}: not tied");
        assert!(agent_view_rows(&read.rows).is_empty(), "{what}: no agent view row");
    }
}

/// 判断の記録 7(リモート版): ペインが分からない(印なし・節が壊れた)→ 行は変えない(印なし・結ばない・agent view の行を足さない)。
/// 読めて 0 個 → 付いていない印。id の形の確かめを通らない Background には印を出さない(判断の記録 10)。
#[test]
fn ac109_6_unknown_panes_leave_the_rows_and_zero_panes_mark_them() {
    let sessions = with(two_backgrounds(), &[bg("bad id", Some("bad"), ROOT)]);
    let ps_lines = with(base_ps(), &[ps(2370, 2360, "claude", &format!("claude attach {NIGHTLY_ID}")), ps(2380, 2361, "claude", "claude agents")]);
    let panes = panes_with("Alis4.local");
    for (what, tmux) in [
        ("no read mark", Tmux::Unknown),
        ("lines without the read mark", Tmux::LinesWithoutMark(&panes)),
        ("a broken section", Tmux::BrokenSection(&panes)),
    ] {
        let read = read_of(&output(&sessions, &ps_lines, tmux));
        for id in [NIGHTLY_ID, WEEKLY_ID, "bad id"] {
            assert_eq!(by_key(&read.rows, &bg_key(id)).origin, Origin::Background { tty: None }, "{what}: {id} as before");
        }
        assert!(agent_view_rows(&read.rows).is_empty(), "{what}: no agent view row");
    }
    let read = read_of(&output(&sessions, &base_ps(), Tmux::Known(&[])));
    for id in [NIGHTLY_ID, WEEKLY_ID] {
        assert_eq!(by_key(&read.rows, &bg_key(id)).origin, Origin::BackgroundOutsideTmux { tty: None }, "zero panes: {id} is marked");
    }
    assert_eq!(by_key(&read.rows, &bg_key("bad id")).origin, Origin::Background { tty: None }, "an id a press cannot attach gets no mark");
}

/// AC-109-5: tmux の中で直接動く Claude Code の行は今のまま(Issue #963 の tmux の行・セッション名)。ペインが分かっても変わらない。
#[test]
fn ac109_6_a_claude_running_in_a_remote_pane_stays_a_tmux_row() {
    let sessions = with(two_backgrounds(), &[interactive("r1", 2501, "direct", ROOT)]);
    let ps_lines = with(base_ps(), &[ps(2501, 2362, "claude", "claude")]);
    let panes = panes_with("✳ direct");
    let known = read_of(&output(&sessions, &ps_lines, Tmux::Known(&panes)));
    let lines_only = read_of(&output(&sessions, &ps_lines, Tmux::LinesWithoutMark(&panes)));
    let key = pid_key(2501);
    assert_eq!(by_key(&known.rows, &key).origin, Origin::Tmux { tty: None, session: Some("dev".into()) });
    assert_eq!(by_key(&known.rows, &key), by_key(&lines_only.rows, &key), "the same row as without the read mark");
    assert!(agent_view_rows(&known.rows).is_empty(), "a claude in a pane is no client");
}

// ===========================================================================
// 4. 押したとき(remote_open_plan): 付いている行・agent view の行はペイン、付いていない行は作る道(Attach の計画のまま)
// ===========================================================================

#[test]
fn ac109_6_a_press_on_a_tied_row_opens_its_pane_and_an_agent_view_row_opens_its_pane() {
    let ps_lines = with(base_ps(), &[ps(2370, 2360, "claude", &format!("claude attach {NIGHTLY_ID}")), ps(2380, 2361, "claude", "claude agents")]);
    let panes = panes_with("Alis4.local");
    let read = read_of(&output(&two_backgrounds(), &ps_lines, Tmux::Known(&panes)));

    // 付いている行: Background の pid から親をたどってもペインに着かない(pid が無い)ので、origin の pane_pid を使う。
    let tied_row = by_key(&read.rows, &bg_key(NIGHTLY_ID));
    assert_eq!(
        remote_open_plan(tied_row, &read.sessions, None),
        Some(RemotePanelOpenPlan::TmuxPane { session: "vellis-1".into(), pane_pid: 2360 }),
        "契約1: the tied row opens the tmux tab of its pane's session, at that pane"
    );

    // agent view の行: クライアントの pid から親をたどったペイン。
    let view = agent_view_rows(&read.rows)[0].clone();
    let parent_of = |pid: i32| read.parents.get(&pid).copied();
    let pane_pid = view.pid.and_then(|pid| remote_agent_pane_pid(pid, &parent_of, &read.tmux_panes));
    assert_eq!(pane_pid, Some(2361), "the agent view's client is under the notes pane");
    assert_eq!(
        remote_open_plan(&view, &read.sessions, pane_pid),
        Some(RemotePanelOpenPlan::TmuxPane { session: "notes".into(), pane_pid: 2361 }),
        "契約2: an agent view row opens its tmux tab"
    );

    // 付いていない行: 計画は id と名前(コマンドの側でリモートの tmux に作る)。
    let outside = by_key(&read.rows, &bg_key(WEEKLY_ID));
    assert_eq!(
        remote_open_plan(outside, &read.sessions, None),
        Some(RemotePanelOpenPlan::Attach { id: WEEKLY_ID.into(), name: "weekly digest".into() })
    );
}

// ===========================================================================
// 5. 押して作るセッション: 名前と決まった形のコマンド(AC-109-4 のリモート版・AC-109-6)
// ===========================================================================

fn naming_sessions() -> Vec<ClaudeSession> {
    let sessions = vec![
        bg(NIGHTLY_ID, Some("nightly"), ROOT),
        bg("a1", Some("a;b\\c#d"), ROOT),
        bg("n0", None, ROOT),
        bg("n1", Some("..."), ROOT),
        bg("n2", Some("x:y.z w"), ROOT),
        bg("q1", Some("o'neil $HOME"), ROOT),
        interactive("r1", 2501, "direct", ROOT),
    ];
    sessions_of(&output(&sessions, &with(base_ps(), &[ps(2501, 2362, "claude", "claude")]), Tmux::Known(&[])))
}

/// 名前(要件113 契約2・判断 18 と要件95 契約5 の 1。手元のステージ1 と同じ): Background の name(`;` `\` `#` → `-`、直す)、無ければ root のフォルダ名。
/// 重なれば `-2`・`-3`…
#[test]
fn ac109_6_the_session_made_for_a_background_is_named_as_on_this_mac() {
    let s = naming_sessions();
    assert_eq!(remote_background_attach_name(NIGHTLY_ID, &s, "proj", &[]), "nightly");
    assert_eq!(remote_background_attach_name(NIGHTLY_ID, &s, "proj", &["nightly"]), "nightly-2");
    assert_eq!(remote_background_attach_name(NIGHTLY_ID, &s, "proj", &["nightly", "nightly-2", "dev"]), "nightly-3");
    assert_eq!(remote_background_attach_name("a1", &s, "proj", &[]), "a-b-c-d", "`;` `\\` `#` become `-` first (判断 18)");
    assert_eq!(remote_background_attach_name("n2", &s, "proj", &[]), "x-y-z-w", "cleaned as a new session's name (要件95)");
    assert_eq!(remote_background_attach_name("q1", &s, "proj", &[]), "o'neil-$HOME", "quotes and `$` are kept (the command quotes them)");
    assert_eq!(remote_background_attach_name("n0", &s, "proj", &[]), "proj", "no name → the root's folder name");
    assert_eq!(remote_background_attach_name("n0", &s, "proj", &["proj"]), "proj-2");
    assert_eq!(remote_background_attach_name("n1", &s, "proj", &[]), "proj", "a name with nothing left → the folder name");
}

/// 決まった形: 要件108 契約5 の「+」のコマンドと、打つ語の 1 行だけが違う(`vl_launch='claude attach <id>'`)。
#[test]
fn ac109_6_the_attach_command_is_the_fixed_new_session_command_typing_claude_attach() {
    let s = naming_sessions();
    let path = "/home/someone/w/a#b c";
    let made = remote_background_attach_command("nightly", path, NIGHTLY_ID, &s).expect("a listed background id");
    let plus = remote_new_session_command("nightly", path, TmuxLaunch::Claude).unwrap();
    let launch = |cmd: &str| cmd.lines().filter(|l| l.starts_with("vl_launch=")).map(str::to_string).collect::<Vec<_>>();
    assert_eq!(launch(&made), [format!("vl_launch='claude attach {NIGHTLY_ID}'")], "the one line typed: the fixed `claude` and the checked id");
    let others = |cmd: &str| cmd.lines().filter(|l| !l.starts_with("vl_launch=")).map(str::to_string).collect::<Vec<_>>();
    assert_eq!(others(&made), others(&plus), "everything else is the fixed command of 要件108 契約5 (the name, the folder with `#` as `##`, the body)");
    assert!(made.contains("vl_cwd='/home/someone/w/a##b c'"), "the folder as tmux reads `-c` (Issue #1045)");
}

/// id の形の確かめ(要件102 契約8 の 4): 通らない id・一覧の Background でない id では、コマンドを作らない。空の path・何も残らない名前も。
#[test]
fn ac109_6_the_attach_command_refuses_an_id_that_is_not_a_listed_background() {
    let s = naming_sessions();
    let long = "a".repeat(65);
    for id in ["", "bad id", "-rf", "a;b", "$(x)", "r1", "ffffffff", long.as_str()] {
        assert!(remote_background_attach_command("n", ROOT, id, &s).is_err(), "{id:?}: nothing is made");
    }
    assert!(remote_background_attach_command("n", "", NIGHTLY_ID, &s).is_err(), "no folder");
    assert!(remote_background_attach_command("...", ROOT, NIGHTLY_ID, &s).is_err(), "a name with nothing left");
}

// ---- 実行(sshd 無し): 偽の tmux で、作る・打つの順と語を見る -----------------------------------------------------------

/// 偽の tmux: 受けた引数を NUL で区切って `$HOME/calls` に足す(1 回の終わりに `\x1e`)。new-session には `$7`、capture-pane には
/// 変わらないプロンプトを答える。
const FAKE_TMUX_MAKER: &str = r#"#!/bin/sh
for vl_a in "$@"; do printf '%s\0' "$vl_a" >> "$HOME/calls"; done
printf '\036\0' >> "$HOME/calls"
[ "$1" = "-u" ] && shift
case "$1" in
  new-session) printf '$7\n' ;;
  capture-pane) printf 'g109$ \n' ;;
esac
exit 0
"#;

struct ShRun {
    stdout: String,
    finished_on_its_own: bool,
    calls: Vec<Vec<String>>,
}

fn run_on_fake_remote(command: &str) -> ShRun {
    run_on_fake_remote_with(command, FAKE_TMUX_MAKER, "", &[])
}

/// 偽の tmux(code-review 1 回目の指摘2・5): FAKE_TMUX_MAKER と同じに書き、list-panes には `$HOME/panes` を出す。`VL_HANG` に
/// 並べたサブコマンド(空白で区切る)と、`VL_HANG_ENTER` があるときの `send-keys … Enter`、`VL_HANG_LITERAL` があるときの
/// `send-keys … -l <語>` は答えない(見張りが切る)。
const FAKE_TMUX_SCRIPTED: &str = r#"#!/bin/sh
for vl_a in "$@"; do printf '%s\0' "$vl_a" >> "$HOME/calls"; done
printf '\036\0' >> "$HOME/calls"
[ "$1" = "-u" ] && shift
case " ${VL_HANG:-} " in *" $1 "*) exec sleep 40 ;; esac
if [ "$1" = send-keys ] && [ "$4" = Enter ] && [ -n "${VL_HANG_ENTER:-}" ]; then exec sleep 40; fi
if [ "$1" = send-keys ] && [ "$4" = -l ] && [ -n "${VL_HANG_LITERAL:-}" ]; then exec sleep 40; fi
case "$1" in
  new-session) printf '$7\n' ;;
  capture-pane) printf 'g109$ \n' ;;
  list-panes) cat "$HOME/panes" 2>/dev/null ;;
esac
exit 0
"#;

fn run_on_fake_remote_with(command: &str, tmux_script: &str, panes: &str, extra_env: &[(&str, &str)]) -> ShRun {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().canonicalize().unwrap();
    let bin = home.join(".local/bin");
    std::fs::create_dir_all(&bin).unwrap();
    std::fs::write(bin.join("tmux"), tmux_script).unwrap();
    make_executable(&bin.join("tmux"));
    std::fs::write(home.join("panes"), panes).unwrap();
    std::fs::write(home.join(".profile"), "PATH=\"$HOME/.local/bin:$PATH\"\nexport PATH\n").unwrap();
    // R1: FAKE_TMUX_MAKER・FAKE_TMUX_SCRIPTED answer `__vl_warm__` at once (VL_HANG* are not set for it).
    warm_tmux(&home);
    let mut sh = Command::new("/bin/sh");
    sh.arg("-c")
        .arg(command)
        .env_clear()
        .env("HOME", &home)
        .env("ZDOTDIR", &home)
        .env("SHELL", "/bin/sh")
        .env("PATH", "/usr/bin:/bin")
        .env("TERM", "dumb")
        .env("TMUX_TMPDIR", &home)
        .current_dir(&home)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    for (key, value) in extra_env {
        sh.env(key, value);
    }
    let mut child: Child = sh.spawn().expect("spawn /bin/sh");
    let mut stdout = child.stdout.take().unwrap();
    let (tx, rx) = mpsc::channel::<String>();
    std::thread::spawn(move || {
        let mut buf = String::new();
        let _ = stdout.read_to_string(&mut buf);
        let _ = tx.send(buf);
    });
    let started = Instant::now();
    let mut finished_on_its_own = false;
    while started.elapsed() < Duration::from_secs(20) {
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
        } else if !word.is_empty() || !current.is_empty() {
            current.push(word);
        }
    }
    ShRun { stdout, finished_on_its_own, calls }
}

/// 接続先に在る作業のフォルダ(一時フォルダの下の `rest`)。要件111 契約8・19 の後、作るコマンドは無いフォルダを断るので、
/// 動かして見るテストは本当に在るフォルダを渡す(期待は変えていない)。
fn existing_folder(base: &Path, rest: &str) -> String {
    let folder = base.join(rest);
    std::fs::create_dir_all(&folder).unwrap();
    folder.to_str().unwrap().to_string()
}

/// AC-109-4 のリモート版: root のフォルダに名前のセッションを 1 つ作り、そのシェルに `claude attach <id>` を文字のまま打って Enter。
/// tmux に渡るのはそれだけ(名前・フォルダは 1 語のまま。引用を壊す字も)。出力は `parse_remote_tmux_run` で読め、作ったセッションの id。
#[test]
fn ac109_6_the_attach_command_makes_one_session_in_the_root_and_types_claude_attach_into_it() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }
    let s = naming_sessions();
    let name = remote_background_attach_name("q1", &s, "proj", &[]);
    let folders = tempfile::tempdir().unwrap();
    let path = existing_folder(folders.path(), "it's #1 $HOME");
    let cmd = remote_background_attach_command(&name, &path, "q1", &s).expect("q1 is a listed background id");
    let run = run_on_fake_remote(&cmd);
    assert!(run.finished_on_its_own, "the command finishes on its own");
    let subs: BTreeSet<&str> = run.calls.iter().filter_map(|c| c.first().map(String::as_str)).collect();
    assert!(
        subs.iter().all(|sub| ["new-session", "capture-pane", "send-keys"].contains(sub)),
        "only make, look and type: {:?}",
        run.calls
    );
    let made: Vec<&Vec<String>> = run.calls.iter().filter(|c| c.first().is_some_and(|w| w == "new-session")).collect();
    assert_eq!(made.len(), 1, "one session is made: {:?}", run.calls);
    let escaped = path.replace('#', "##");
    assert!(escaped.ends_with("/it's ##1 $HOME"), "test setup: {escaped}");
    let want_new: Vec<String> = ["new-session", "-d", "-P", "-F", "#{session_id}", "-s", "o'neil-$HOME", "-c", escaped.as_str()]
        .iter()
        .map(|w| w.to_string())
        .collect();
    assert_eq!(made[0], &want_new, "the name and the folder as one word each (the folder's `#` as `##`)");
    let typed: Vec<&Vec<String>> = run.calls.iter().filter(|c| c.first().is_some_and(|w| w == "send-keys")).collect();
    let want_typed: Vec<Vec<String>> = vec![
        ["send-keys", "-t", "$7", "-l", "claude attach q1"].iter().map(|w| w.to_string()).collect(),
        ["send-keys", "-t", "$7", "Enter"].iter().map(|w| w.to_string()).collect(),
    ];
    assert_eq!(typed.into_iter().cloned().collect::<Vec<_>>(), want_typed, "`claude attach <id>` typed literally into the new session, then Enter");
    assert_eq!(
        parse_remote_tmux_run(&run.stdout),
        Ok(RemoteTmuxRun::Done { session: Some("$7".to_string()) }),
        "--- stdout ---\n{}",
        run.stdout
    );
}

// ---- code-review 1 回目の指摘2: `claude attach` を打てなかったとき(ステージ1 の判断の記録 11 のリモート版) ------------------

/// 決まった形のコマンドは、作ったセッションに `send-keys`(`-l <語>` か `Enter`)を打てなかった(見張りが切った)ことを
/// `__VELLIS_TMUX_NOT_TYPED__` の行で返し、`parse_remote_tmux_run` は `NotTyped { session }`(消すセッションの ID)と読む。
/// 打てたときは今までどおり `Done`。語の無い起動(要件108 の「+」のシェル)は send-keys をせず `Done` のまま。
#[test]
fn ac109_6_the_attach_command_tells_when_claude_attach_could_not_be_typed() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }
    assert_eq!(REMOTE_TMUX_MARK_NOT_TYPED, "__VELLIS_TMUX_NOT_TYPED__");
    let s = naming_sessions();
    let folders = tempfile::tempdir().unwrap();
    let root = existing_folder(folders.path(), "proj");
    let cmd = remote_background_attach_command("nightly", &root, NIGHTLY_ID, &s).expect("a listed background id");
    // R1: nothing is cut in this run: a long watchdog.
    let watchdog = [(REMOTE_TMUX_WATCHDOG_ENV, "8")];

    let fine = run_on_fake_remote_with(&cmd, FAKE_TMUX_SCRIPTED, "", &watchdog);
    assert!(fine.finished_on_its_own);
    assert_eq!(
        parse_remote_tmux_run(&fine.stdout),
        Ok(RemoteTmuxRun::Done { session: Some("$7".to_string()) }),
        "typed: as before\n--- stdout ---\n{}",
        fine.stdout
    );
    assert!(!fine.stdout.contains(REMOTE_TMUX_MARK_NOT_TYPED), "typed: no mark\n--- stdout ---\n{}", fine.stdout);

    for (what, env) in [
        ("send-keys never answers", vec![(REMOTE_TMUX_WATCHDOG_ENV, "1"), ("VL_HANG", "send-keys")]),
        ("only the Enter never answers", vec![(REMOTE_TMUX_WATCHDOG_ENV, "1"), ("VL_HANG_ENTER", "1")]),
    ] {
        let run = run_on_fake_remote_with(&cmd, FAKE_TMUX_SCRIPTED, "", &env);
        assert!(run.finished_on_its_own, "{what}: the watchdog ends the command");
        assert!(
            run.calls.iter().any(|c| c.first().is_some_and(|w| w == "send-keys")),
            "{what}: the word was being typed: {:?}",
            run.calls
        );
        assert_eq!(
            parse_remote_tmux_run(&run.stdout),
            Ok(RemoteTmuxRun::NotTyped { session: "$7".to_string() }),
            "{what}: the session made, the word not typed\n--- stdout ---\n{}",
            run.stdout
        );
    }

    // 要件108 の「+」のシェル: 打つ語が無い → send-keys は無く、Done のまま(send-keys が答えない tmux でも)。
    let shell = remote_new_session_command("work", &root, TmuxLaunch::Shell).unwrap();
    let run = run_on_fake_remote_with(&shell, FAKE_TMUX_SCRIPTED, "", &[(REMOTE_TMUX_WATCHDOG_ENV, "1"), ("VL_HANG", "send-keys")]);
    assert_eq!(parse_remote_tmux_run(&run.stdout), Ok(RemoteTmuxRun::Done { session: Some("$7".to_string()) }), "{}", run.stdout);
    assert!(!run.stdout.contains(REMOTE_TMUX_MARK_NOT_TYPED));
}

/// reviewer 差し戻し 7: `send-keys -l <語>` だけが見張りに切られたら、`Enter` は打たない(打てていない語の代わりに空の Enter を
/// 送らない)。NOT_TYPED の印は出す。
#[test]
fn ac109_6_no_enter_is_typed_after_the_word_could_not_be_typed() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }
    let s = naming_sessions();
    let folders = tempfile::tempdir().unwrap();
    let root = existing_folder(folders.path(), "proj");
    let cmd = remote_background_attach_command("nightly", &root, NIGHTLY_ID, &s).expect("a listed background id");
    let run = run_on_fake_remote_with(&cmd, FAKE_TMUX_SCRIPTED, "", &[(REMOTE_TMUX_WATCHDOG_ENV, "1"), ("VL_HANG_LITERAL", "1")]);
    assert!(run.finished_on_its_own, "the watchdog ends the command");
    let typed: Vec<&Vec<String>> = run.calls.iter().filter(|c| c.first().is_some_and(|w| w == "send-keys")).collect();
    assert!(typed.iter().any(|c| c.iter().any(|w| w == "-l")), "the word was being typed: {:?}", run.calls);
    assert!(!typed.iter().any(|c| c.last().is_some_and(|w| w == "Enter")), "no Enter after the word was cut: {:?}", run.calls);
    assert_eq!(
        parse_remote_tmux_run(&run.stdout),
        Ok(RemoteTmuxRun::NotTyped { session: "$7".to_string() }),
        "--- stdout ---\n{}",
        run.stdout
    );
}

/// `parse_remote_tmux_run` の NOT_TYPED の読み: PATH の印の後だけ数える(rc ファイルの出力の偽の印は数えない)。消すコマンドの出力は
/// 今までどおり。
#[test]
fn ac109_6_parse_remote_tmux_run_reads_the_not_typed_mark_after_the_tmux_mark_only() {
    let run = |body: &str| format!("motd line\n__VELLIS_TMUX_PATH__ /usr/bin/tmux\n{body}__VELLIS_TMUX_DONE__\n");
    assert_eq!(
        parse_remote_tmux_run(&run("__VELLIS_TMUX_SESSION__ $7\n__VELLIS_TMUX_NOT_TYPED__\n")),
        Ok(RemoteTmuxRun::NotTyped { session: "$7".to_string() })
    );
    assert_eq!(parse_remote_tmux_run(&run("__VELLIS_TMUX_SESSION__ $7\n")), Ok(RemoteTmuxRun::Done { session: Some("$7".to_string()) }));
    assert_eq!(
        parse_remote_tmux_run(&format!("__VELLIS_TMUX_NOT_TYPED__\n{}", run("__VELLIS_TMUX_SESSION__ $7\n"))),
        Ok(RemoteTmuxRun::Done { session: Some("$7".to_string()) }),
        "a mark before the tmux mark is the rc files' output"
    );
    assert_eq!(parse_remote_tmux_run(&run("")), Ok(RemoteTmuxRun::Done { session: None }), "a kill's run as before");
    let kill = remote_kill_session_command("$7").unwrap();
    assert!(!kill.contains(REMOTE_TMUX_MARK_NOT_TYPED), "the kill command types nothing");
}

/// 打てなかったときの 1 行: セッションの名前とホスト。消せなかったときは、その誤りも同じ 1 行に(両方の誤り)。
#[test]
fn ac109_6_the_not_typed_line_tells_both_errors_when_the_session_could_not_be_ended() {
    // 仕上げの 4 回目の見直し (2): the session made was ended (None) → press the row again, nothing "may have started".
    let plain = remote_attach_not_typed_message("nightly", HOST, None);
    assert!(plain.contains("nightly") && plain.contains(HOST), "{plain}");
    let lower = plain.to_lowercase();
    assert!(lower.contains("again"), "says to press again: {plain}");
    assert!(!lower.contains("may have started"), "the session was ended: nothing to look for: {plain}");
    let kill_error = "tmux did not answer within 2 s.";
    assert!(!plain.contains(kill_error));
    // It could not be ended (Some) → it may have started anyway, press again, and why it could not be ended.
    let both = remote_attach_not_typed_message("nightly", HOST, Some(kill_error));
    let both_lower = both.to_lowercase();
    assert!(both.contains("nightly") && both.contains(HOST), "{both}");
    assert!(both_lower.contains("may have started") && both_lower.contains("again"), "may have started anyway; press again: {both}");
    assert!(both.contains(kill_error), "and the session could not be ended: {both}");
    for line in [&plain, &both] {
        assert!(!line.contains('\n'), "one line: {line:?}");
    }
}

// ===========================================================================
// 6. 2 回目は重ねない(ステージ1 の判断の記録 8 のリモート版)
// ===========================================================================

#[test]
fn ac109_6_a_session_made_for_an_id_is_answered_again_within_the_grace_only() {
    let attaches = RemoteBackgroundAttaches::default();
    let t0 = Instant::now();
    assert_eq!(attaches.recent(HOST, NIGHTLY_ID, t0), None, "nothing made yet");
    attaches.made(HOST, NIGHTLY_ID, "nightly", t0);
    assert_eq!(attaches.recent(HOST, NIGHTLY_ID, t0), Some("nightly".to_string()), "a double click: the same session");
    assert_eq!(
        attaches.recent(HOST, NIGHTLY_ID, t0 + BACKGROUND_ATTACH_GRACE - Duration::from_millis(1)),
        Some("nightly".to_string()),
        "within the grace"
    );
    assert_eq!(attaches.recent(HOST, NIGHTLY_ID, t0 + BACKGROUND_ATTACH_GRACE), None, "the grace is over: a new session may be made");
    assert_eq!(attaches.recent("other-host", NIGHTLY_ID, t0), None, "another machine");
    assert_eq!(attaches.recent(HOST, WEEKLY_ID, t0), None, "another id");
    let t1 = t0 + BACKGROUND_ATTACH_GRACE + Duration::from_secs(1);
    attaches.made(HOST, NIGHTLY_ID, "nightly-2", t1);
    assert_eq!(attaches.recent(HOST, NIGHTLY_ID, t1 + Duration::from_secs(1)), Some("nightly-2".to_string()), "the later one replaces it");
}

/// code-review 1 回目の nit: `made()` は、控える前に grace を過ぎた項目(どのホストのものも)を捨てる。同じ(ホスト, id)は 1 つ。
#[test]
fn ac109_6_made_drops_the_sessions_whose_grace_is_over() {
    let attaches = RemoteBackgroundAttaches::default();
    assert_eq!(attaches.kept(), 0);
    let t0 = Instant::now();
    attaches.made(HOST, NIGHTLY_ID, "nightly", t0);
    attaches.made("other-host", WEEKLY_ID, "weekly", t0 + Duration::from_secs(1));
    assert_eq!(attaches.kept(), 2, "both within the grace");
    // At t0 + GRACE the first is over (recent answers none from then), the second is not.
    attaches.made(HOST, WEEKLY_ID, "weekly", t0 + BACKGROUND_ATTACH_GRACE);
    assert_eq!(attaches.kept(), 2, "the first was dropped, the new one kept");
    assert_eq!(attaches.recent("other-host", WEEKLY_ID, t0 + BACKGROUND_ATTACH_GRACE), Some("weekly".to_string()));
    let t2 = t0 + BACKGROUND_ATTACH_GRACE + Duration::from_secs(2);
    attaches.made(HOST, "x1", "x", t2);
    assert_eq!(attaches.kept(), 2, "the other host's is over too: dropped (the one of t0 + GRACE and the new one stay)");
    attaches.made(HOST, "x1", "x-2", t2);
    assert_eq!(attaches.kept(), 2, "the same host and id: replaced, not added");
}

fn poll_once<F: Future>(future: Pin<&mut F>) -> Poll<F::Output> {
    future.poll(&mut Context::from_waker(Waker::noop()))
}

/// code-review 1 回目の指摘4: 押下の排他はホストごと。あるホストの押下(読み直しから作り終えるまで)は、ほかのホストの押下を
/// 止めない。同じホストの中は 1 つずつ(先のものを放すまで待つ)。
#[test]
fn ac109_6_presses_on_one_machine_do_not_hold_presses_on_another() {
    let attaches = RemoteBackgroundAttaches::default();
    let mut first = pin!(attaches.one_at_a_time(HOST));
    let Poll::Ready(held) = poll_once(first.as_mut()) else {
        panic!("nothing is held: the first press goes at once");
    };
    {
        let mut other = pin!(attaches.one_at_a_time("other-host"));
        assert!(poll_once(other.as_mut()).is_ready(), "another machine's press is not held by this one");
    }
    let mut same = pin!(attaches.one_at_a_time(HOST));
    assert!(poll_once(same.as_mut()).is_pending(), "the same machine: one at a time");
    drop(held);
    assert!(poll_once(same.as_mut()).is_ready(), "it goes once the first is let go");
}

// ===========================================================================
// 6b. code-review 1 回目の指摘5: ペインが無いことと一時の失敗を分ける(結ばれている id を二重に attach しない)
// ===========================================================================

/// 出力の読み: PATH と DONE の印がそろい、打ち切りの印が無ければ、PANE の印の `%N` → Selected、空 → NoPane。打ち切りの印・
/// 欠けた印・空の出力 → NotRead(分からない: 新しく作らない)。
#[test]
fn ac109_6_a_pane_selection_tells_no_pane_from_a_failed_run() {
    let run = |body: &str| format!("motd line\n__VELLIS_TMUX_PATH__ /usr/bin/tmux\n{body}");
    let cases: Vec<(&str, String, RemotePaneSelection)> = vec![
        ("selected", run("__VELLIS_TMUX_PANE__ %7\n__VELLIS_TMUX_DONE__\n"), RemotePaneSelection::Selected),
        ("no pane of that pid", run("__VELLIS_TMUX_PANE__ \n__VELLIS_TMUX_DONE__\n"), RemotePaneSelection::NoPane),
        (
            "list-panes cut by the watchdog",
            run("__VELLIS_TMUX_TIMED_OUT__ 2\n__VELLIS_TMUX_PANE__ \n__VELLIS_TMUX_DONE__\n"),
            RemotePaneSelection::NotRead,
        ),
        (
            "select-pane cut by the watchdog",
            run("__VELLIS_TMUX_PANE__ %7\n__VELLIS_TMUX_TIMED_OUT__ 2\n__VELLIS_TMUX_DONE__\n"),
            RemotePaneSelection::NotRead,
        ),
        ("no end mark (the connection was cut)", run("__VELLIS_TMUX_PANE__ %7\n"), RemotePaneSelection::NotRead),
        ("no end mark, no pane mark", run(""), RemotePaneSelection::NotRead),
        ("no tmux mark", "__VELLIS_TMUX_PANE__ %7\n__VELLIS_TMUX_DONE__\n".to_string(), RemotePaneSelection::NotRead),
        ("nothing", String::new(), RemotePaneSelection::NotRead),
    ];
    for (what, stdout, want) in cases {
        assert_eq!(parse_remote_pane_selection(&stdout), want, "{what}\n--- stdout ---\n{stdout}");
    }
}

/// 決まった形のコマンド(要件108 の remote_select_pane_command)を偽の tmux で: 選べた → Selected、その pid のペインが無い →
/// NoPane、list-panes か select-pane を見張りが切った → NotRead(打ち切りの印を出す)。
#[test]
fn ac109_6_the_select_command_tells_a_cut_tmux_from_no_pane() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }
    let panes = "2360 %3\n2361 %4\n";
    let cases: Vec<(&str, i32, Option<&str>, RemotePaneSelection)> = vec![
        ("the pane is there", 2360, None, RemotePaneSelection::Selected),
        ("no pane of that pid", 2399, None, RemotePaneSelection::NoPane),
        ("list-panes never answers", 2360, Some("list-panes"), RemotePaneSelection::NotRead),
        ("select-pane never answers", 2360, Some("select-pane"), RemotePaneSelection::NotRead),
        ("select-window never answers", 2360, Some("select-window"), RemotePaneSelection::NotRead),
    ];
    for (what, pid, hang, want) in cases {
        // R1: 1 s only where a cut is what is looked at.
        let mut env = vec![(REMOTE_TMUX_WATCHDOG_ENV, if hang.is_some() { "1" } else { "8" })];
        if let Some(sub) = hang {
            env.push(("VL_HANG", sub));
        }
        let run = run_on_fake_remote_with(&remote_select_pane_command(pid).unwrap(), FAKE_TMUX_SCRIPTED, panes, &env);
        assert!(run.finished_on_its_own, "{what}: the command finishes on its own");
        assert_eq!(parse_remote_pane_selection(&run.stdout), want, "{what}\n--- stdout ---\n{}\n--- calls ---\n{:?}", run.stdout, run.calls);
    }
}

// ===========================================================================
// 6c. code-review 1 回目の指摘6: grace の間の開き直しを、行列ではなく読みのペインと一覧で決める
// ===========================================================================

fn panes_map(entries: &[(i32, &str)]) -> HashMap<i32, RemotePane> {
    entries
        .iter()
        .map(|(pid, session)| (*pid, RemotePane { session_name: session.to_string(), current_path: ROOT.into(), title: String::new() }))
        .collect()
}

#[test]
fn ac109_6_a_recent_session_is_opened_again_only_for_a_listed_id_and_a_live_or_unknown_session() {
    let s = naming_sessions();
    let live = panes_map(&[(2360, "nightly"), (2361, "notes")]);
    let gone = panes_map(&[(2361, "notes")]);
    let none = HashMap::new();
    assert!(remote_recent_session_open(NIGHTLY_ID, "nightly", &s, None), "panes unknown: the session made is taken as there");
    assert!(remote_recent_session_open(NIGHTLY_ID, "nightly", &s, Some(&live)), "a pane of it is there");
    assert!(!remote_recent_session_open(NIGHTLY_ID, "nightly", &s, Some(&gone)), "known, and none of its panes: gone");
    assert!(!remote_recent_session_open(NIGHTLY_ID, "nightly", &s, Some(&none)), "known zero panes: gone");
    // The id left the list within the grace: the session made for it is not opened (whatever the panes say).
    for panes in [None, Some(&live)] {
        assert!(!remote_recent_session_open(WEEKLY_ID, "nightly", &s, panes), "an id not listed");
        assert!(!remote_recent_session_open("r1", "nightly", &s, panes), "an interactive session's id");
        assert!(!remote_recent_session_open("bad id", "nightly", &s, panes), "an id of another shape");
    }
}

/// 仕上げの 3 回目の見直し (D): 結ばれたペインが無いあとの一歩。grace の間のセッションが開けるならそれ。押したときの読みで
/// ペインが分からない(None)なら、作らずに止める(NotRead: 付いているかもしれないものに二重に attach しない)。分かっていれば作る。
#[test]
fn ac109_6_a_press_with_unknown_panes_and_nothing_tied_makes_nothing() {
    let s = naming_sessions();
    let live = panes_map(&[(2360, "nightly")]);
    let other = panes_map(&[(2361, "notes")]);
    let open = |session: &str| RemoteAttachStep::OpenRecent { session: session.to_string() };
    assert_eq!(remote_attach_step(NIGHTLY_ID, Some("nightly"), &s, None, false), open("nightly"), "made within the grace, panes unknown: open it");
    assert_eq!(remote_attach_step(NIGHTLY_ID, Some("nightly"), &s, Some(&live), false), open("nightly"), "made within the grace and there");
    assert_eq!(remote_attach_step(NIGHTLY_ID, None, &s, None, false), RemoteAttachStep::NotRead, "nothing recent, panes unknown: make nothing");
    assert_eq!(remote_attach_step(NIGHTLY_ID, Some("nightly"), &s, Some(&other), false), RemoteAttachStep::Make, "known gone: make one");
    assert_eq!(remote_attach_step(NIGHTLY_ID, None, &s, Some(&other), false), RemoteAttachStep::Make, "panes known, nothing attached: make one");
    assert_eq!(remote_attach_step(NIGHTLY_ID, None, &s, Some(&HashMap::new()), false), RemoteAttachStep::Make, "zero panes known: make one");
    assert_eq!(
        remote_attach_step(WEEKLY_ID, Some("nightly"), &s, None, false),
        RemoteAttachStep::NotRead,
        "an id gone from the list is never opened again; with panes unknown nothing is made either"
    );
}

/// 仕上げの 4 回目の見直し (1): tmux の無いマシンでは、ほかの何よりも先に NoTmux(「tmux is not installed」の 1 行。
/// 「Try again」にしない・作らない)。
#[test]
fn ac109_6_a_press_on_a_machine_without_tmux_is_no_tmux() {
    let s = naming_sessions();
    let live = panes_map(&[(2360, "nightly")]);
    for (what, recent, panes) in [
        ("nothing recent, panes unknown", None, None),
        ("a recent session (it cannot be there)", Some("nightly"), None),
        ("panes given anyway", None, Some(&live)),
    ] {
        assert_eq!(remote_attach_step(NIGHTLY_ID, recent, &s, panes, true), RemoteAttachStep::NoTmux, "{what}");
    }
    assert_eq!(remote_attach_step(WEEKLY_ID, None, &s, None, true), RemoteAttachStep::NoTmux, "an id not listed: still no tmux first");
}

/// 仕上げの 3 回目の見直し (C): 選べなかった(読めなかった)ときの 1 行は、ペインが無いときの 1 行と別(「Try again」・ホスト)。
#[test]
fn ac109_6_the_not_read_line_differs_from_the_pane_not_found_line() {
    let line = remote_pane_not_read_message(HOST);
    assert_ne!(line, AGENT_PANE_NOT_FOUND_MESSAGE);
    assert!(line.contains(HOST) && line.contains("Try again"), "{line}");
    assert!(!line.contains('\n'));
}

/// 仕上げの 4 回目の見直し (4): ペインが分からなかった(選ぼうとしていない)ときの 1 行は、ペインを選べなかったときとも、
/// ペインが無いときとも別。ホストと「Try again」を含み、読めなかったと言う。
#[test]
fn ac109_6_the_panes_not_read_line_differs_from_the_selection_lines() {
    let line = remote_panes_not_read_message(HOST);
    assert_ne!(line, remote_pane_not_read_message(HOST), "not the could-not-select line");
    assert_ne!(line, AGENT_PANE_NOT_FOUND_MESSAGE);
    assert!(line.contains(HOST) && line.contains("Try again"), "{line}");
    assert!(line.to_lowercase().contains("read"), "says the panes could not be read: {line}");
    assert!(!line.to_lowercase().contains("select"), "nothing was being selected: {line}");
    assert!(!line.contains('\n'));
}

// ===========================================================================
// 6d. reviewer 差し戻し: 押下の組み立て(remote_attach_press・remote_select_pane)を偽のマシンで値として見る
// ===========================================================================

/// What the fake machine answers to one kind of command: `Some(stdout)`, or `None` for an ssh failure.
#[derive(Clone)]
struct Answers {
    select: Option<String>,
    make: Option<String>,
    kill: Option<String>,
}

const TMUX_PATH_LINE: &str = "__VELLIS_TMUX_PATH__ /usr/bin/tmux\n";

fn selected() -> Option<String> {
    Some(format!("{TMUX_PATH_LINE}__VELLIS_TMUX_PANE__ %3\n__VELLIS_TMUX_DONE__\n"))
}
fn no_pane() -> Option<String> {
    Some(format!("{TMUX_PATH_LINE}__VELLIS_TMUX_PANE__ \n__VELLIS_TMUX_DONE__\n"))
}
fn select_cut() -> Option<String> {
    Some(format!("{TMUX_PATH_LINE}__VELLIS_TMUX_TIMED_OUT__ 2\n__VELLIS_TMUX_PANE__ \n__VELLIS_TMUX_DONE__\n"))
}
fn made_7() -> Option<String> {
    Some(format!("{TMUX_PATH_LINE}__VELLIS_TMUX_SESSION__ $7\n__VELLIS_TMUX_DONE__\n"))
}
fn made_7_not_typed() -> Option<String> {
    Some(format!("{TMUX_PATH_LINE}__VELLIS_TMUX_SESSION__ $7\n{REMOTE_TMUX_MARK_NOT_TYPED}\n__VELLIS_TMUX_DONE__\n"))
}
fn killed() -> Option<String> {
    Some(format!("{TMUX_PATH_LINE}__VELLIS_TMUX_DONE__\n"))
}

/// A machine that answers from values and writes down every call: `read`, or `select <command>`, `make <command>`,
/// `kill <command>` (the kind told by the fixed command's first line). At each call it also notes whether a press on
/// `HOST` was being held (`made.one_at_a_time(HOST)` would wait).
struct FakeMachine<'a> {
    read: Option<(Arc<RemotePanelRead>, RemoteTmuxFacts)>,
    answers: Answers,
    made: &'a RemoteBackgroundAttaches,
    calls: Mutex<Vec<String>>,
    held: Mutex<Vec<bool>>,
}

impl<'a> FakeMachine<'a> {
    fn new(read: Option<(Arc<RemotePanelRead>, RemoteTmuxFacts)>, answers: Answers, made: &'a RemoteBackgroundAttaches) -> Self {
        FakeMachine { read, answers, made, calls: Mutex::new(Vec::new()), held: Mutex::new(Vec::new()) }
    }

    fn note(&self, call: String) {
        let mut lock = pin!(self.made.one_at_a_time(HOST));
        let held = poll_once(lock.as_mut()).is_pending();
        self.held.lock().unwrap().push(held);
        self.calls.lock().unwrap().push(call);
    }

    fn calls(&self) -> Vec<String> {
        self.calls.lock().unwrap().clone()
    }

    fn kinds(&self) -> Vec<String> {
        self.calls().iter().map(|c| c.split_whitespace().next().unwrap_or_default().to_string()).collect()
    }

    fn call_of(&self, kind: &str) -> Option<String> {
        self.calls().into_iter().find(|c| c.starts_with(&format!("{kind} ")))
    }
}

fn ssh_failure() -> RemoteFailure {
    RemoteFailure::Unreachable("ssh: connect to host mini port 22: Connection refused".to_string())
}

impl RemoteMachine for FakeMachine<'_> {
    async fn read(&self) -> Result<(Arc<RemotePanelRead>, RemoteTmuxFacts), RemoteFailure> {
        self.note("read".to_string());
        self.read.clone().ok_or_else(ssh_failure)
    }

    async fn run(&self, command: &str) -> Result<String, RemoteFailure> {
        let first = command.lines().next().unwrap_or_default();
        let (kind, answer) = if first.starts_with("vl_pid=") {
            ("select", &self.answers.select)
        } else if first.starts_with("vl_name=") {
            ("make", &self.answers.make)
        } else if first.starts_with("vl_target=") {
            ("kill", &self.answers.kill)
        } else {
            panic!("the press runs only the fixed commands: {command}")
        };
        self.note(format!("{kind} {command}"));
        answer.clone().ok_or_else(ssh_failure)
    }
}

/// Run a future that never waits (the fake machine answers at once) to its end.
fn finish<F: Future>(future: F) -> F::Output {
    let mut future = pin!(future);
    match poll_once(future.as_mut()) {
        Poll::Ready(out) => out,
        Poll::Pending => panic!("the press waited on something that never comes (a lock held elsewhere?)"),
    }
}

/// The machine as read: two background sessions, three panes (vellis-1, notes, dev) and `extra_panes`, `extra_ps`.
fn machine_read(extra_ps: &[String], extra_panes: &[String]) -> (Arc<RemotePanelRead>, RemoteTmuxFacts) {
    machine_read_with(&two_backgrounds(), extra_ps, extra_panes)
}

fn machine_read_with(sessions: &[String], extra_ps: &[String], extra_panes: &[String]) -> (Arc<RemotePanelRead>, RemoteTmuxFacts) {
    let mut panes = panes_with("Alis4.local");
    panes.extend(extra_panes.iter().cloned());
    let mut ps_lines = base_ps();
    ps_lines.extend(extra_ps.iter().cloned());
    let stdout = output(sessions, &ps_lines, Tmux::Known(&panes));
    let (read, tmux) = remote_panel_read_with_panes(HOST, &stdout, NOW).unwrap_or_else(|e| panic!("{e:?}\n{stdout}"));
    (Arc::new(read), tmux)
}

fn attached_from_vellis_1() -> Vec<String> {
    vec![ps(2370, 2360, "claude", &format!("claude attach {NIGHTLY_ID}"))]
}

fn press(machine: &FakeMachine<'_>, row_read: Arc<RemotePanelRead>, made: &RemoteBackgroundAttaches, now: Instant) -> AgentPanelOpen {
    finish(remote_attach_press(machine, HOST, ROOT, NIGHTLY_ID, row_read, made, now))
}

/// 1(名前の重なり・契約4): 作るセッションの名前は、読み直した tmux のセッション名と重ならない(`nightly` があれば `nightly-2`)。
/// 作ったら控え、その名前の tmux のタブを開く。どの呼び出しの間も、そのホストの押下を握っている(6)。
#[test]
fn ac109_6_a_press_names_the_new_session_past_the_machines_sessions() {
    let made = RemoteBackgroundAttaches::default();
    let now = Instant::now();
    let read = machine_read(&[ps(2363, 2340, "zsh", "-zsh")], &[pane(2363, "nightly", ROOT, "Alis4.local")]);
    let machine = FakeMachine::new(Some(read.clone()), Answers { select: None, make: made_7(), kill: None }, &made);
    assert_eq!(press(&machine, read.0.clone(), &made, now), AgentPanelOpen::Tmux { session: "nightly-2".into() });
    assert_eq!(machine.kinds(), ["read", "make"], "read again, then make once: {:?}", machine.calls());
    let make = machine.call_of("make").unwrap();
    assert!(make.contains("vl_name='nightly-2'"), "the name past the machine's `nightly`: {make}");
    assert!(make.contains(&format!("vl_launch='claude attach {NIGHTLY_ID}'")), "{make}");
    assert_eq!(made.recent(HOST, NIGHTLY_ID, now), Some("nightly-2".to_string()), "the session made is kept");
    assert!(machine.held.lock().unwrap().iter().all(|h| *h), "the press on {HOST} is held from the read to the make");

    // No session of that name: the name itself.
    let made = RemoteBackgroundAttaches::default();
    let read = machine_read(&[], &[]);
    let machine = FakeMachine::new(Some(read.clone()), Answers { select: None, make: made_7(), kill: None }, &made);
    assert_eq!(press(&machine, read.0.clone(), &made, now), AgentPanelOpen::Tmux { session: "nightly".into() });
    assert!(machine.call_of("make").unwrap().contains("vl_name='nightly'"));
}

/// 2(判断の記録 8): 読み直しで `claude attach <id>` の付いたペインがあれば、そのペインを選んで、そのセッションを開く。作らない。
/// 3・4: そのペインを選べなかった(打ち切り・ssh の失敗)→「選べなかった」の 1 行で止まる(作らない・控えない)。ペインが無かった
/// (NoPane)ときだけ先へ進んで作る。
#[test]
fn ac109_6_a_press_opens_the_tied_pane_and_makes_only_when_it_is_gone() {
    let now = Instant::now();
    let read = machine_read(&attached_from_vellis_1(), &[]);
    let row_read = machine_read(&[], &[]).0;
    for (what, select, want, kinds, kept) in [
        ("the tied pane is selected", selected(), AgentPanelOpen::Tmux { session: "vellis-1".into() }, vec!["read", "select"], None),
        (
            "the selection was cut",
            select_cut(),
            AgentPanelOpen::Notice { text: remote_pane_not_read_message(HOST) },
            vec!["read", "select"],
            None,
        ),
        (
            "ssh failed at the selection",
            None,
            AgentPanelOpen::Notice { text: remote_pane_not_read_message(HOST) },
            vec!["read", "select"],
            None,
        ),
        ("the pane is gone", no_pane(), AgentPanelOpen::Tmux { session: "nightly".into() }, vec!["read", "select", "make"], Some("nightly")),
    ] {
        let made = RemoteBackgroundAttaches::default();
        let machine = FakeMachine::new(Some(read.clone()), Answers { select, make: made_7(), kill: None }, &made);
        assert_eq!(press(&machine, row_read.clone(), &made, now), want, "{what}");
        assert_eq!(machine.kinds(), kinds, "{what}: {:?}", machine.calls());
        assert!(machine.call_of("select").unwrap().contains("vl_pid='2360'"), "{what}: the tied pane (vellis-1's 2360) is selected");
        assert_eq!(made.recent(HOST, NIGHTLY_ID, now).as_deref(), kept, "{what}: kept only when made");
    }
}

/// reviewer 2 回目の差し戻し R2(変異 C6): 付いているペインは、押した id のものだけ。ほかの Background(WEEKLY)だけがペインに
/// 付いていても、付いていない NIGHTLY の押下はそのペインを選ばず、新しいセッションを作る。
#[test]
fn ac109_6_a_press_looks_for_the_pane_of_the_pressed_id_only() {
    let now = Instant::now();
    let read = machine_read(&[ps(2370, 2360, "claude", &format!("claude attach {WEEKLY_ID}"))], &[]);
    assert!(
        read.0.rows.iter().any(|r| matches!(&r.origin, Origin::TmuxBackground { background_id, .. } if background_id == WEEKLY_ID)),
        "the read ties WEEKLY to the vellis-1 pane"
    );
    let made = RemoteBackgroundAttaches::default();
    let machine = FakeMachine::new(Some(read.clone()), Answers { select: selected(), make: made_7(), kill: None }, &made);
    assert_eq!(press(&machine, read.0.clone(), &made, now), AgentPanelOpen::Tmux { session: "nightly".into() }, "a new session for NIGHTLY");
    assert_eq!(machine.kinds(), ["read", "make"], "WEEKLY's pane is not selected for NIGHTLY: {:?}", machine.calls());
}

/// The fixed command's answers that make no session.
fn made_none() -> Option<String> {
    Some(format!("{TMUX_PATH_LINE}__VELLIS_TMUX_SESSION__ \n__VELLIS_TMUX_DONE__\n"))
}
fn made_no_tmux() -> Option<String> {
    Some("__VELLIS_TMUX_PATH__ \n__VELLIS_TMUX_DONE__\n".to_string())
}

/// reviewer 2 回目の差し戻し(変異 C8〜C12): 作る道のほかの答え(今の振る舞いのまま)。
/// - C8: 名前の無い Background → root のフォルダ名(`proj`)で作る
/// - C9: マシンのホームが分からず root が `~` から → 「ホームが分からない」の 1 行(作らない)
/// - C10: tmux がセッションを作らなかった(`Done { session: None }`)→ 作れなかった 1 行(開かない・控えない)
/// - C11: 作るコマンドの ssh が失敗 → その失敗の 1 行(remote_tmux_failure_message。控えない)
/// - C12: 作るときに tmux が無い(`NoTmux`)→ REMOTE_TMUX_NOT_INSTALLED_MESSAGE(控えない)
#[test]
fn ac109_6_a_press_answers_every_way_making_can_end() {
    let now = Instant::now();

    // C8
    let nameless = "0a1b2c3d";
    let read = machine_read_with(&[bg(nameless, None, ROOT)], &[], &[]);
    let made = RemoteBackgroundAttaches::default();
    let machine = FakeMachine::new(Some(read.clone()), Answers { select: None, make: made_7(), kill: None }, &made);
    assert_eq!(
        finish(remote_attach_press(&machine, HOST, ROOT, nameless, read.0.clone(), &made, now)),
        AgentPanelOpen::Tmux { session: "proj".into() },
        "no name: the root's folder name"
    );
    assert!(machine.call_of("make").unwrap().contains("vl_name='proj'"), "{:?}", machine.calls());
    assert_eq!(made.recent(HOST, nameless, Instant::now()), Some("proj".to_string()));

    // C9
    let (read, tmux) = machine_read(&[], &[]);
    let mut homeless = (*read).clone();
    homeless.home = None;
    let homeless = (Arc::new(homeless), tmux);
    let made = RemoteBackgroundAttaches::default();
    let machine = FakeMachine::new(Some(homeless.clone()), Answers { select: None, make: made_7(), kill: None }, &made);
    let answer = finish(remote_attach_press(&machine, HOST, "~/w/proj", NIGHTLY_ID, homeless.0.clone(), &made, now));
    let AgentPanelOpen::Notice { text } = answer else {
        panic!("no home: one line, got {answer:?}");
    };
    assert!(text.contains(HOST) && text.to_lowercase().contains("home"), "the home folder is not known: {text}");
    assert_eq!(machine.kinds(), ["read"], "nothing is made: {:?}", machine.calls());

    // C10・C11・C12
    let read = machine_read(&[], &[]);
    for (what, answer, want) in [
        ("tmux made no session", made_none(), None),
        ("ssh failed at the make", None, Some(AgentPanelOpen::Notice { text: remote_tmux_failure_message(HOST, &ssh_failure()) })),
        ("no tmux at the make", made_no_tmux(), Some(AgentPanelOpen::Notice { text: REMOTE_TMUX_NOT_INSTALLED_MESSAGE.to_string() })),
    ] {
        let made = RemoteBackgroundAttaches::default();
        let machine = FakeMachine::new(Some(read.clone()), Answers { select: None, make: answer, kill: None }, &made);
        let got = press(&machine, read.0.clone(), &made, now);
        match want {
            Some(want) => assert_eq!(got, want, "{what}"),
            None => {
                let AgentPanelOpen::Notice { text } = &got else {
                    panic!("{what}: one line, not {got:?}");
                };
                assert!(text.contains("nightly") && text.contains(HOST), "{what}: could not make nightly on {HOST}: {text}");
            }
        }
        assert_eq!(machine.kinds(), ["read", "make"], "{what}: {:?}", machine.calls());
        assert_eq!(made.recent(HOST, NIGHTLY_ID, Instant::now()), None, "{what}: nothing kept");
    }
}

/// 5(3 回目の (D)): 押したときの読みが失敗 → ペインは分からない(RemoteTmuxFacts::default() は panes = None)→ 作らずに
/// 「読めなかった」の 1 行。tmux の無いマシン → 「tmux is not installed」の 1 行(作らない)。
#[test]
fn ac109_6_a_press_whose_read_fails_or_finds_no_tmux_makes_nothing() {
    assert_eq!(RemoteTmuxFacts::default(), RemoteTmuxFacts { panes: None, tmux_missing: false }, "the default knows no panes");
    let now = Instant::now();
    let made = RemoteBackgroundAttaches::default();
    // The row's own read (even one that knew the panes) is answered from, with its panes unknown.
    let row_read = machine_read(&[], &[]).0;
    let machine = FakeMachine::new(None, Answers { select: None, make: made_7(), kill: None }, &made);
    assert_eq!(press(&machine, row_read.clone(), &made, now), AgentPanelOpen::Notice { text: remote_panes_not_read_message(HOST) });
    assert_eq!(machine.kinds(), ["read"], "nothing is made: {:?}", machine.calls());
    assert_eq!(made.recent(HOST, NIGHTLY_ID, now), None);

    let (read, _) = machine_read(&[], &[]);
    let no_tmux = (read.clone(), RemoteTmuxFacts { panes: None, tmux_missing: true });
    let machine = FakeMachine::new(Some(no_tmux), Answers { select: None, make: made_7(), kill: None }, &made);
    assert_eq!(press(&machine, read, &made, now), AgentPanelOpen::Notice { text: REMOTE_TMUX_NOT_INSTALLED_MESSAGE.to_string() });
    assert_eq!(machine.kinds(), ["read"], "nothing is made: {:?}", machine.calls());
}

/// 5 回目の code-review(中): 控える時刻は、作れた直後の時刻(`Instant::now()` の取り直し)。押下の初めの `now` は、初めの
/// `recent()` の判定にだけ使う。読み直し・ペインの選択・作成の往復に 9 秒かかった押下でも、作ってから 2 秒後の再押下には
/// grace(10 秒)の中として同じセッションが答えられる(押下の初めの時刻を控えると 11 秒前になり、2 つ目を作ってしまう)。
#[test]
fn ac109_6_a_slow_press_keeps_the_time_the_session_was_made() {
    let slow = Duration::from_secs(9);
    let pressed_at = match Instant::now().checked_sub(slow) {
        Some(at) => at,
        None => {
            // The clock started less than 9 s ago: let 9 s pass instead, so the press still began 9 s before it ends.
            let at = Instant::now();
            std::thread::sleep(slow);
            at
        }
    };
    let read = machine_read(&[], &[]);
    let made = RemoteBackgroundAttaches::default();
    let machine = FakeMachine::new(Some(read.clone()), Answers { select: None, make: made_7(), kill: None }, &made);
    assert_eq!(press(&machine, read.0.clone(), &made, pressed_at), AgentPanelOpen::Tmux { session: "nightly".into() });
    assert_eq!(machine.kinds(), ["read", "make"], "{:?}", machine.calls());
    assert_eq!(
        made.recent(HOST, NIGHTLY_ID, Instant::now() + Duration::from_secs(2)),
        Some("nightly".to_string()),
        "2 s after the session was made it is within the grace (kept at the make, not at the press's start)"
    );
}

/// 判断の記録 8: grace の間に作ったセッションがまだあれば、それを開く(作らない)。
#[test]
fn ac109_6_a_second_press_within_the_grace_opens_the_session_made() {
    let now = Instant::now();
    let made = RemoteBackgroundAttaches::default();
    made.made(HOST, NIGHTLY_ID, "nightly", now - Duration::from_secs(1));
    let read = machine_read(&[ps(2363, 2340, "zsh", "-zsh")], &[pane(2363, "nightly", ROOT, "Alis4.local")]);
    let machine = FakeMachine::new(Some(read.clone()), Answers { select: None, make: made_7(), kill: None }, &made);
    assert_eq!(press(&machine, read.0.clone(), &made, now), AgentPanelOpen::Tmux { session: "nightly".into() });
    assert_eq!(machine.kinds(), ["read"], "nothing is made: {:?}", machine.calls());
}

/// 指摘2(判断の記録 11 のリモート版): 打てなかった → 作ったセッションを ID で消し、打てなかった 1 行(控えない)。消せなかったら
/// その誤りも同じ 1 行に。
#[test]
fn ac109_6_a_press_that_could_not_type_ends_the_session_it_made() {
    let now = Instant::now();
    let read = machine_read(&[], &[]);
    let made = RemoteBackgroundAttaches::default();
    let machine = FakeMachine::new(Some(read.clone()), Answers { select: None, make: made_7_not_typed(), kill: killed() }, &made);
    assert_eq!(
        press(&machine, read.0.clone(), &made, now),
        AgentPanelOpen::Notice { text: remote_attach_not_typed_message("nightly", HOST, None) }
    );
    assert_eq!(machine.kinds(), ["read", "make", "kill"], "{:?}", machine.calls());
    assert!(machine.call_of("kill").unwrap().contains("vl_target='$7'"), "the session made, by its id");
    assert_eq!(made.recent(HOST, NIGHTLY_ID, now), None, "nothing kept");

    let made = RemoteBackgroundAttaches::default();
    let machine = FakeMachine::new(Some(read.clone()), Answers { select: None, make: made_7_not_typed(), kill: None }, &made);
    let AgentPanelOpen::Notice { text } = press(&machine, read.0.clone(), &made, now) else {
        panic!("one line");
    };
    assert_ne!(text, remote_attach_not_typed_message("nightly", HOST, None), "the kill's failure is told too: {text}");
    assert!(text.to_lowercase().contains("may have started"), "{text}");
    assert_eq!(made.recent(HOST, NIGHTLY_ID, now), None);
}

/// 6(指摘4): 押下はそのホストの押下を握る。握られていれば待ち(何も動かさない)、放されたら進む。ほかのホストの押下は止めない。
#[test]
fn ac109_6_a_press_waits_for_a_press_on_the_same_machine_only() {
    let now = Instant::now();
    let read = machine_read(&[], &[]);
    let made = RemoteBackgroundAttaches::default();
    let machine = FakeMachine::new(Some(read.clone()), Answers { select: None, make: made_7(), kill: None }, &made);
    let mut held = pin!(made.one_at_a_time(HOST));
    let Poll::Ready(guard) = poll_once(held.as_mut()) else { panic!("free") };
    {
        let mut pressing = pin!(remote_attach_press(&machine, HOST, ROOT, NIGHTLY_ID, read.0.clone(), &made, now));
        assert!(poll_once(pressing.as_mut()).is_pending(), "the same machine: it waits");
        assert!(machine.calls().is_empty(), "nothing runs while it waits: {:?}", machine.calls());
        drop(guard);
        assert_eq!(poll_once(pressing.as_mut()), Poll::Ready(AgentPanelOpen::Tmux { session: "nightly".into() }), "then it goes");
    }
    // A press on another machine is not held by one on HOST.
    let other = RemoteBackgroundAttaches::default();
    let mut on_host = pin!(other.one_at_a_time(HOST));
    let Poll::Ready(_guard) = poll_once(on_host.as_mut()) else { panic!("free") };
    let machine = FakeMachine::new(Some(read.clone()), Answers { select: None, make: made_7(), kill: None }, &other);
    let mut pressing = pin!(remote_attach_press(&machine, "other-host", ROOT, NIGHTLY_ID, read.0.clone(), &other, now));
    assert!(poll_once(pressing.as_mut()).is_ready(), "another machine's press goes");
}

/// 4: ペインを選ぶ: pid ≤ 1 → NoPane(何も動かさない)。ssh の失敗 → NotRead(NoPane にしない)。読めたら出力のとおり。
#[test]
fn ac109_6_selecting_a_pane_tells_an_ssh_failure_from_no_pane() {
    let made = RemoteBackgroundAttaches::default();
    for (what, answer, want) in [
        ("selected", selected(), RemotePaneSelection::Selected),
        ("no pane", no_pane(), RemotePaneSelection::NoPane),
        ("cut", select_cut(), RemotePaneSelection::NotRead),
        ("ssh failed", None, RemotePaneSelection::NotRead),
    ] {
        let machine = FakeMachine::new(None, Answers { select: answer, make: None, kill: None }, &made);
        assert_eq!(finish(remote_select_pane(&machine, 2360)), want, "{what}");
        assert_eq!(machine.kinds(), ["select"], "{what}");
    }
    let machine = FakeMachine::new(None, Answers { select: selected(), make: None, kill: None }, &made);
    assert_eq!(finish(remote_select_pane(&machine, 1)), RemotePaneSelection::NoPane, "no pane has pid 1");
    assert!(machine.calls().is_empty(), "nothing runs for pid 1");
}

/// 配線: ssh の root の窓の押下は、付いていない Background を remote_attach_press に、tmux の行のペインを remote_select_pane に
/// 任せる(commands の側で同じ判断を組み直さない)。
#[test]
fn ac109_6_an_ssh_roots_press_goes_through_the_press_functions() {
    let text = reach("open_ssh_root_row", 3);
    for needle in ["remote_attach_press(", "remote_select_pane("] {
        assert!(text.contains(needle), "open_ssh_root_row reaches `{needle}`");
    }
    let code = code_of("src/commands/agent_panel.rs");
    for word in ["remote_attach_step(", "remote_background_attach_name(", ".made(", "parse_remote_pane_selection("] {
        assert!(!code.contains(word), "commands/agent_panel.rs leaves `{word}` to the press functions");
    }
}

// ===========================================================================
// 7. 配線(走査): ssh の root の窓の押下(commands/agent_panel.rs)
// ===========================================================================

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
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

fn fn_whole(code: &str, name: &str) -> String {
    let start = code.find(&format!("fn {name}(")).unwrap_or_else(|| panic!("source must define `fn {name}`"));
    let params_open = code[start..].find('(').unwrap() + start;
    let params_close = matching_close(code, params_open);
    let open = code[params_close..].find('{').expect("fn must have a body") + params_close;
    code[start..=matching_close(code, open)].to_string()
}

fn idents(text: &str) -> Vec<String> {
    text.split(|c: char| !(c.is_alphanumeric() || c == '_'))
        .filter(|w| !w.is_empty() && !w.chars().next().unwrap().is_ascii_digit())
        .map(str::to_string)
        .collect()
}

/// `name` の本体と、そこから呼ぶ関数(`commands/agent_panel.rs` とリモートの道のファイル)の本体を `depth` 段まで。
/// The files the press's way runs through (commands/agent_panel.rs first).
fn way_sources() -> Vec<String> {
    ["src/commands/agent_panel.rs", "src/agent_panel/remote.rs", "src/agent_panel/mod.rs", "src/commands/tmux.rs", "src/agents/remote.rs", "src/tmux/remote.rs"]
        .iter()
        .map(|rel| code_of(rel))
        .collect()
}

fn reach(name: &str, depth: usize) -> String {
    let code = code_of("src/commands/agent_panel.rs");
    let start = fn_body_opt(&code, name).unwrap_or_else(|| panic!("commands/agent_panel.rs must define `fn {name}`"));
    reach_from(name, start, depth)
}

/// `start` (the text of `name`, or a part of it) and the bodies of the functions it calls, `depth` steps.
fn reach_from(name: &str, start: String, depth: usize) -> String {
    let mut sources = way_sources();
    let code = sources.remove(0);
    let extra = sources;
    let mut out = start.clone();
    let mut frontier = start;
    let mut seen: BTreeSet<String> = BTreeSet::new();
    seen.insert(name.to_string());
    // 手元の root の道(辿ると Agents の窓の状態まで入る)は辿らない(acceptance_req108b.rs の LOCAL_WAY と同じ)。
    for local in ["panel_rows", "with_real_paths", "worktree_folders", "plan_for_key", "create_agent_session", "claude_lookup", "claude_attach_args", "agents_focus_session", "mark_pressed_read", "publish", "client", "select_agent_pane", "find_codex", "list_remote"] {
        seen.insert(local.to_string());
    }
    for _ in 0..depth {
        let mut next = String::new();
        for ident in idents(&frontier) {
            if !seen.insert(ident.clone()) {
                continue;
            }
            for src in std::iter::once(code.as_str()).chain(extra.iter().map(String::as_str)) {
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

/// 契約8: ssh の root の窓で Background の行を押すと、claude-attach のタブ(`ssh -t <ホスト> claude attach <id>`)ではなく、
/// リモートの tmux に作ったセッションの tmux のタブ。決まった形のコマンドで作り、2 回目は重ねない。手元の作り方は使わない。
#[test]
fn ac109_6_an_ssh_roots_press_attaches_a_background_inside_the_machines_tmux() {
    let code = code_of("src/commands/agent_panel.rs");
    let body = fn_body_opt(&code, "open_ssh_root_row").expect("commands/agent_panel.rs keeps `open_ssh_root_row`");
    assert!(!body.contains("AgentPanelOpen::Attach"), "an ssh root's window no longer answers `attach` (契約8・(c)): {body}");
    for local in ["attach_background_in_tmux(", "BackgroundTmuxAttaches", "TmuxClient"] {
        assert!(!body.contains(local), "this Mac's tmux is not used for a machine's row: `{local}`");
    }
    let text = reach("open_ssh_root_row", 5);
    for needle in [
        "remote_background_attach_name(",
        "remote_background_attach_command(",
        "parse_remote_tmux_run(",
        "run_fixed_command(",
        "AgentPanelOpen::Tmux",
        ".recent(",
        ".made(",
        // 既に claude-attach のタブでつないでいれば、そのタブを表に(今のまま)。
        "remote_attach_key(",
    ] {
        assert!(text.contains(needle), "open_ssh_root_row reaches `{needle}`");
    }
    let whole = fn_whole(&code, "agent_panel_open");
    assert!(
        whole.contains("RemoteBackgroundAttaches") || reach("agent_panel_open", 2).contains("RemoteBackgroundAttaches"),
        "the sessions made for a machine's background ids are kept by the app (RemoteBackgroundAttaches)"
    );
    assert!(code_of("src/lib.rs").contains("RemoteBackgroundAttaches::default()"), "lib.rs manages RemoteBackgroundAttaches");
}

/// Every function (name, body) of the press's way whose body holds `needle`.
fn fns_holding(needle: &str) -> Vec<(String, String)> {
    let mut found = Vec::new();
    for src in way_sources() {
        let mut at = 0;
        while let Some(i) = src[at..].find("fn ") {
            let start = at + i;
            at = start + 3;
            if start > 0 && src.as_bytes()[start - 1].is_ascii_alphanumeric() {
                continue;
            }
            let name: String = src[start + 3..].chars().take_while(|c| c.is_alphanumeric() || *c == '_').collect();
            if name.is_empty() {
                continue;
            }
            if let Some(body) = fn_body_opt(&src[start..], &name) {
                if body.contains(needle) {
                    found.push((name, body));
                }
            }
        }
    }
    found
}

/// The arm of `pattern` in a `match` of `text`: what follows its `=>` (a `{ … }` block, else the rest of the line).
fn match_arm(text: &str, pattern: &str) -> String {
    let at = text.find(pattern).unwrap_or_else(|| panic!("`{pattern}` is matched on the way"));
    let arrow = text[at..].find("=>").map(|i| at + i + 2).unwrap_or_else(|| panic!("`{pattern}` is a match arm (`=>`)"));
    let rest = &text[arrow..];
    let lead = rest.len() - rest.trim_start().len();
    if rest.trim_start().starts_with('{') {
        let open = arrow + lead;
        text[open..=matching_close(text, open)].to_string()
    } else {
        rest.lines().next().unwrap_or_default().to_string()
    }
}

/// code-review 1 回目の指摘2・5・6 の配線(ssh の root の窓の押下):
/// - 2: `RemoteTmuxRun::NotTyped` の腕で、作ったセッションを ID で消し(`remote_kill_session_command(`)、打てなかった 1 行
///   (`remote_attach_not_typed_message(`)を返す。その腕(と、そこから呼ぶ関数)では控えない(`.made(` しない)
/// - 5: 結ばれているペインを選ぶ読みは `parse_remote_pane_selection(` で分け、`RemotePaneSelection::NotRead` は 1 行で止める
/// - 6: `.recent(` の分岐は `remote_recent_session_open(` で決め、行列の印(`BackgroundOutsideTmux`)から「ペインが分かる」を出さない。
///   押したときの読みのペイン(`RemoteRead::panes` = `.panes`)を渡す
#[test]
fn ac109_6_an_ssh_roots_press_handles_a_failed_attach_a_failed_selection_and_the_grace_by_the_read() {
    let text = reach("open_ssh_root_row", 5);
    // 2
    for needle in ["RemoteTmuxRun::NotTyped", "remote_kill_session_command(", "remote_attach_not_typed_message("] {
        assert!(text.contains(needle), "open_ssh_root_row reaches `{needle}`");
    }
    let holders = fns_holding("RemoteTmuxRun::NotTyped");
    let (name, body) = holders
        .iter()
        .find(|(_, body)| body.contains("=>"))
        .unwrap_or_else(|| panic!("a function of the press's way matches `RemoteTmuxRun::NotTyped`"));
    let arm = match_arm(body, "RemoteTmuxRun::NotTyped");
    let arm_way = reach_from(name, arm.clone(), 2);
    assert!(arm_way.contains("remote_kill_session_command("), "the NotTyped arm ends the session made, by its id: {arm}");
    assert!(arm_way.contains("remote_attach_not_typed_message("), "the NotTyped arm answers the one line: {arm}");
    assert!(!arm_way.contains(".made("), "the NotTyped arm keeps nothing (no session to open again): {arm}");
    // 5
    for needle in ["parse_remote_pane_selection(", "RemotePaneSelection::NotRead"] {
        assert!(text.contains(needle), "open_ssh_root_row reaches `{needle}`");
    }
    // 6 (仕上げの 3 回目の見直し (D): remote_recent_session_open は remote_attach_step の中で使う)
    let recent = fns_holding(".recent(");
    assert!(!recent.is_empty(), "the press's way still asks `.recent(`");
    for (name, body) in &recent {
        assert!(body.contains("remote_attach_step("), "`{name}` decides the next step by remote_attach_step: {body}");
        assert!(
            !body.contains("BackgroundOutsideTmux"),
            "`{name}` does not take \"the panes are known\" from the rows' marks: {body}"
        );
        // (D): unknown panes and nothing tied → one line, nothing made.
        // 仕上げの 4 回目の見直し (4): that line is the panes-not-read one, not the could-not-select one.
        let arm = match_arm(body, "RemoteAttachStep::NotRead");
        let arm_way = reach_from(name, arm.clone(), 2);
        assert!(arm_way.contains("remote_panes_not_read_message("), "`{name}`: the NotRead step answers the panes-not-read line: {arm}");
        assert!(!arm.contains("remote_pane_not_read_message("), "`{name}`: not the could-not-select line: {arm}");
        assert!(!arm_way.contains("remote_background_attach_command("), "`{name}`: the NotRead step makes nothing: {arm}");
        // 仕上げの 4 回目の見直し (1): no tmux → the tmux-is-not-installed line, nothing made, no Try again.
        let arm = match_arm(body, "RemoteAttachStep::NoTmux");
        let arm_way = reach_from(name, arm.clone(), 2);
        assert!(arm_way.contains("REMOTE_TMUX_NOT_INSTALLED_MESSAGE"), "`{name}`: the NoTmux step answers tmux is not installed: {arm}");
        for not in ["remote_background_attach_command(", "remote_pane_not_read_message(", "remote_panes_not_read_message("] {
            assert!(!arm_way.contains(not), "`{name}`: the NoTmux step does not reach `{not}`: {arm}");
        }
        assert!(body.contains("tmux_missing"), "`{name}` passes the press's read's tmux_missing to remote_attach_step: {body}");
    }
    let step_way = reach_from("remote_attach_step", fn_body_opt(&code_of("src/agent_panel/remote.rs"), "remote_attach_step").unwrap_or_default(), 1);
    assert!(step_way.contains("remote_recent_session_open("), "remote_attach_step decides the grace by remote_recent_session_open");
}

/// 仕上げの 3 回目の見直し (C): ssh の root の窓で tmux の行を押し、ペインを選べなかった(読めなかった)ときは、ペインが無いときと
/// 別の腕で `remote_pane_not_read_message(` の 1 行。
#[test]
fn ac109_6_a_tmux_row_press_tells_a_failed_selection_from_no_pane() {
    let code = code_of("src/commands/agent_panel.rs");
    let body = fn_body_opt(&code, "open_ssh_root_row").expect("commands/agent_panel.rs keeps `open_ssh_root_row`");
    let not_read = match_arm(&body, "RemotePaneSelection::NotRead");
    assert!(!not_read.contains("AGENT_PANE_NOT_FOUND_MESSAGE"), "NotRead is not \"no pane\": {not_read}");
    assert!(
        reach_from("open_ssh_root_row", not_read.clone(), 1).contains("remote_pane_not_read_message("),
        "NotRead answers the Try again line: {not_read}"
    );
    let no_pane = match_arm(&body, "RemotePaneSelection::NoPane");
    assert!(no_pane.contains("AGENT_PANE_NOT_FOUND_MESSAGE"), "NoPane keeps the pane-not-found line: {no_pane}");
    assert!(!no_pane.contains("remote_pane_not_read_message("), "NoPane is its own arm: {no_pane}");
}

/// 契約16・AC-109-6: リモートで動かす語は決まった形のコマンドの中だけ。commands の側で tmux の語や `claude attach` を組まない。
#[test]
fn ac109_6_the_commands_build_no_remote_command_of_their_own() {
    let code = code_of("src/commands/agent_panel.rs");
    for word in ["\"claude attach", "claude attach {", "new-session", "send-keys", "list-panes"] {
        assert!(!code.contains(word), "commands/agent_panel.rs builds no remote command (`{word}`): only the fixed ones run");
    }
}

/// AC-109-5: tmux のパネル(要件98 のリモートの読み)は変えない — Background の結び付けに触れない。
#[test]
fn ac109_6_the_remote_tmux_panel_is_left_alone() {
    let code = code_of("src/tmux/remote.rs");
    assert!(!code.is_empty());
    for needle in ["attach_background_clients(", "parse_remote_panes(", "TmuxBackground", "BackgroundOutsideTmux", "REMOTE_MARK_TMUX_READ"] {
        assert!(!code.contains(needle), "src/tmux/remote.rs (the tmux panel's read) does not reach `{needle}`");
    }
}
