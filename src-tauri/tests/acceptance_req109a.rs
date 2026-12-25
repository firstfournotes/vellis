//! 要件109(Claude Code の Background のデーモンの作りを踏まえ、tmux のパネルと Agents のパネル・Agents の窓の表示を食い違わないようにする)
//! ステージ1(手元の窓)周回1 の受け入れテスト — Rust の側(docs/requirements/req-109.md 契約1〜7・AC-109-1〜5 のデータと押下の側)。
//! 画面の側(場所の欄の文字 `tmux: <名前> · Background`・`outside tmux` の印とマウスを当てたときの説明・`agent view` の行の描き方)は周回2。
//!
//! 実際の tmux は**試験用のソケット**(`tmux -L req109a-<pid>-<名前> -f /dev/null`)だけで動かし、Drop で `kill-server` する。由谷の既定の
//! tmux サーバー・本物の claude・Claude Code のデーモン・`~/.claude` には触れない(ペインのシェルは PATH=偽の bin:/usr/bin:/bin の偽のシェルで、
//! `claude` は引数とフォルダを書いて眠るだけの台本)。プロセスの表は、テストの中の表(pid → 親・名前・argv)で代える。
//!
//! ## 実装への契約(test-writer 2026-12-13。implementer はこれに従う)
//!
//! ### 1. 行の形(`agents::table`)— 既存の構造体・列挙子には欄を足さない
//! `AgentRow`(JSON の 16 個のキー= acceptance_req106.rs の ac106_7)・`Origin::Tmux { tty, session }`・`Origin::Background { tty }`・
//! `MergeInput`・`AgentsSnapshot` は今の形のまま(既存のテストがリテラルで組んでいる)。足すのは列挙子 3 つだけ:
//! - `Origin::TmuxBackground { tty: Option<String>, session: String, background_id: String, pane_pid: i32 }`
//!   = tmux のペインの下のクライアント(`claude attach <id>` / `claude agents`)が付いている Background のセッションの行(契約1)。
//!   `tty`=クライアントの制御端末(=そのペインの tty。押したときにペインを引く)・`session`=その tmux のセッション名(`clean_name` を通す)・
//!   `background_id`= `claude agents --json` の `id`・`pane_pid`=親をたどって着いたペインの pid(要件110 の `kill-pane` と `claude rm` のため)。
//!   `place_kind()` は `PlaceKind::Tmux`、`tty()` は `tty`。
//!   **JSON は tmux の行と同じ `place`**: `{"place":"tmux","tty":…,"session":…,"background_id":…,"pane_pid":…}`
//!   (ページは `origin.place === 'tmux'` のまま tmux の行として扱い、`background_id` があれば場所の欄に ` · Background` を添える=周回2)
//! - `Origin::BackgroundOutsideTmux { tty: Option<String> }`= どのペインからも付いていない、この Mac の Background の行(契約3)。
//!   `place_kind()` は `PlaceKind::Background`(見出し `Background` のまま)。
//!   **JSON は `{"place":"background","tty":…,"outside_tmux":true}`**。`Origin::Background { tty }` の JSON(`outside_tmux` のキーが無い)は変えない
//!   (リモートの行=要件108 はこの形のまま。ステージ2 まで印を出さない。ステージ2 で ssh の root の窓の行に当てる= acceptance_req109b.rs)
//!   (derive で同じ `place` の値を 2 つの列挙子に付けられなければ、`Origin` の `Serialize` を手で書く。JSON の形はこのテストが固定する)
//! - `RowStatus::NoState`= 状態なし(契約2 の `agent view` の行)。JSON `{"kind":"no_state"}`。
//!   `display()` は `StatusDisplay { symbol: "", label: "", detail: None }`。`rank()` は待ち(0)に数えず、Idle より上に並べない
//!
//! ### 2. 付いている先を見つけて行を直す純関数(新しいモジュール `agents::attached`)
//! ```ignore
//! pub const AGENT_VIEW_NAME: &str = "agent view";
//! pub struct BackgroundClientsInput<'a> {
//!     pub sessions: &'a [ClaudeSession],                         // 今の `claude agents --json`
//!     pub pids: &'a [i32],                                       // この Mac の全プロセス(実物= process::all_pids)
//!     pub facts_of: &'a dyn Fn(i32) -> Option<ProcessFacts>,     // 親・名前・argv(実物= process::facts_of)
//!     pub tty_of: &'a dyn Fn(i32) -> Option<String>,
//!     pub cwd_of: &'a dyn Fn(i32) -> Option<String>,
//!     pub panes: Option<&'a HashMap<i32, TmuxPaneTitle>>,        // ペインの pid → tmux のセッション名とペインのタイトル。
//!                                                                // None=ペインが分からない(まだ読んでいない・読めなかった・tmux が無い。§5 の 1)
//!     pub home: &'a str,
//!     pub now_ms: u64,
//! }
//! pub fn attach_background_clients(rows: Vec<AgentRow>, input: &BackgroundClientsInput<'_>) -> Vec<AgentRow>;
//! ```
//! - **クライアント**= `pids` のうち `ProcessFacts::is_claude()` で、argv[0] の次の語が `attach` か `agents`、かつ自分から親をたどると
//!   `panes` の pid に着くもの(着き方は #963 の `attach_tmux_sessions` と同じ)。argv[0] は `claude` でも絶対パスでもよい。
//!   引数に `--json` のある `claude agents`(一覧を読む呼び出し)はクライアントにしない
//! - `claude attach <引数>`: 引数が `sessions` の Background(`kind == Background`)の `id` と**完全に一致**したら、そのセッションはそのペインから
//!   付いている。一致しなければ結ばず、そのペインの行も作らない
//! - `claude agents`: そのペインのタイトル(前後の空白を取る)が、`…`(U+2026)で終われば「`…` を除いて末尾の空白を取った部分で `name` が始まる」、
//!   終わらなければ「`name` と等しい」Background のセッションが**ちょうど 1 つ**のとき、そのセッションはそのペインから付いている。
//!   0・2 つ以上・空のタイトル・`claude agents` で終わるタイトル(一覧の画面)は「付いている先が分からない」。
//!   比べる前に、タイトルの頭の Claude Code の状態の印(`✳` U+2733 か点字の U+2800〜U+28FF の 1 文字)とその後の空白は取る
//!   (2026-12-13 追記。判断の記録)
//! - 付いているセッションの行(`rows` の `Origin::Background` の行のうち、`agent_panel::background_row_key` と同じ引き方=行の pid、無ければ
//!   session_id でそのセッションに当たるもの)は、**`origin` だけ**を `Origin::TmuxBackground { … }` に替える(key・名前・状態・cwd・ほかは今のまま)。
//!   2 つ以上のペインから付いていても行は 1 つで、`claude attach <id>` のペインを先に、同じ種類どうしは tmux のセッション名の順で最初のものにする
//! - 付いている先が分からない `claude agents` のペインごとに 1 行足す: `key = "pid:<クライアントの pid>"`・`kind = "claude"`・
//!   `origin = Origin::Tmux { tty: tty_of(クライアント), session: Some(セッション名) }`・`status = RowStatus::NoState`・`name = AGENT_VIEW_NAME`・
//!   `cwd = cwd_of(クライアント)` を `home` で `~` に縮めたもの(Codex の行と同じ取り方)・`pid = Some(クライアントの pid)`・
//!   `changed_at_ms = now_ms`・ほかは空(`session_id`・`started_at_ms`・`msg`・`usage`・`root` は None、子は無し)。root は後の `attach_roots` が付ける
//! - 残った `Origin::Background { tty }` の行は `Origin::BackgroundOutsideTmux { tty }` に替える。ほかの行(Vellis・tmux・App・Other・Codex)は
//!   そのまま返す
//! - `agents/state.rs` の `snapshot` は、`merge_rows(` の後・`attach_roots(` の前にこれを呼ぶ(この Mac の行だけ。`apply_remote_result` からは
//!   呼ばない=リモートの行は変えない)
//!
//! ### 3. tmux のペインのタイトルの読み(`tmux`)
//! - `pub struct TmuxPaneTitle { pub session_name: String, pub title: String }`(`Clone`・`Debug`・`PartialEq`・`Eq`)
//! - `TmuxClient::list_pane_titles(&self) -> Result<HashMap<i32, TmuxPaneTitle>, String>`: 全ペインの pid → セッション名とタイトル
//!   (`list-panes -a -F …` を `output`=`-u` と `tmux_clean_env()` で。名前もタイトルも空白を含みうるので、区切りは空白にしない。
//!   タイトルは切り詰めない)。サーバーが無い → `Ok(空)`
//! - `PANE_SESSIONS_FORMAT`・`list_pane_sessions`・`attach_tmux_sessions` の形は変えない(acceptance_issue963.rs が固定している)。
//!   `state.rs` は今の tmux の読みのスレッドで `.list_pane_titles(` も読んで控える(`snapshot` は tmux を待たない)
//!
//! ### 4. 押したとき(`agent_panel`・`commands/agent_panel.rs`)— command は足さない・ページから渡るのは行の key だけ
//! - `open_plan`: `Origin::TmuxBackground { tty, .. }` は tmux の行と同じ(`TmuxPane { tty }`。tty が無ければ `AGENT_PANE_NOT_FOUND_MESSAGE` の 1 行)。
//!   `Origin::BackgroundOutsideTmux` は `Origin::Background` と同じ(`Attach { id, name }`。一覧に無い・id の形が悪い → `None`)
//! - `background_row_key` は、Background の行の 3 つの形(`Background`・`BackgroundOutsideTmux`・`TmuxBackground`)のどれでも引く
//! - `pub fn attach_background_in_tmux(client: &TmuxClient, root: &Path, id: &str, sessions: &[ClaudeSession]) -> Result<(String, String), String>`:
//!   `claude_attach_check(id, Some(sessions))` を通らなければ(形が悪い・一覧に Background の id として無い)何も起動せず `Err`。通れば、
//!   名前= `default_tmux_session_name(<root のフォルダ名>, <今ある tmux のセッション名>)`(要件95 契約5: フォルダ名を整え、重なれば `-2`、`-3`…)で
//!   `root` に新しいセッションを作り、要件95 契約5 の 4 と同じくそのシェルに `claude attach <id>` と Enter を打つ(エージェントの起動と同じ固定の
//!   `claude`)。答えは(セッションの ID, 名前)= `create_agent_session` と同じ形
//! - `agent_panel_open`(手元の root): `PanelOpenPlan::Attach` は、この Vellis の claude-attach のタブで既につないでいればそのタブを表にし
//!   (`.locate(`。今のまま)、無ければ `attach_background_in_tmux(` で作って `AgentPanelOpen::Tmux { session: <名前> }` を答える
//!   (ページは tmux の行と同じ道でそのタブを開く)。手元では `AgentPanelOpen::Attach` を答えない。
//!   ssh の root(`open_ssh_root_row`)は、ステージ1 では今のまま(`AgentPanelOpen::Attach` → `ssh -t <ホスト> claude attach <id>` のタブ)。
//!   ステージ2 で変えた(リモートの tmux に作る。ac109_7 の後半を 2026-12-18 に改めた。振る舞いと配線= acceptance_req109b.rs)
//! - `claude_attach_open` と中身の種類 `claude-attach` は残す(リモートの行と、前から開いている・復元されたタブのため)
//!
//! ### 5. code-review の指摘の直し(test-writer 2026-12-13・ステージ1 の仕上げ。テストは末尾の `cr1_`〜`cr4_`)
//! 1. **ペインが分からないときは印を付けない**: `BackgroundClientsInput::panes` を `Option<&HashMap<i32, TmuxPaneTitle>>` にする。
//!    `None`(まだ読んでいない・読めなかった・tmux が無い)のとき、`attach_background_clients` は行を 1 つも変えず、足しもしない
//!    (`Origin::Background` は印なしのまま。結ぶことも `agent view` も無い)。`Some(空)`(サーバーが無い=読めて 0 個)のときだけ、
//!    付いていない行に `BackgroundOutsideTmux` を付ける。
//!    読みは `pub fn agents::attached::read_pane_titles(client: Option<&TmuxClient>) -> Option<HashMap<i32, TmuxPaneTitle>>`
//!    (`None` の client・`list_pane_titles` の `Err` → `None`、`Ok(m)` → `Some(m)`)。`state.rs` はこれで読み、控えの
//!    `tmux_pane_titles` を `Option<…>` にする(最初の読みの前は `None`)。`list_pane_titles().unwrap_or_default()` で空にしない
//! 2. **続けて押しても tmux のセッションは 1 つ**(2026-12-14: 関数の名前と `attach` の引数は §6 で改めた):
//!    - `pub fn agents::attached::tmux_session_attached_to(id: &str, input: &BackgroundClientsInput<'_>) -> Option<String>`:
//!      tmux のペインの下の `claude attach <id>`(§2 のクライアントの決まり)が `id` に付いていれば、その tmux のセッション名
//!      (行の `TmuxBackground::session` と同じ選び方)。無い・ペインが分からない → `None`
//!    - `pub struct agent_panel::BackgroundTmuxAttaches`(`Default`・`Send + Sync`。Tauri の `manage` に置く)の
//!      `pub fn attach(&self, client: &TmuxClient, root: &Path, id: &str, sessions: &[ClaudeSession], attached_in: Option<&str>) -> Result<String, String>`:
//!      答えは開く tmux のセッション名。`claude_attach_check` を最初に通す(通らなければ何もせず `Err`)。`attached_in`
//!      (押したときに読み直した `tmux_session_attached_to` の答え)があればそれを答え、何も作らない。この値が前に `id` のために作った
//!      セッションがまだあれば、それを答え、何も作らない。どちらも無いときだけ `attach_background_in_tmux` で作る。同じ `id` の作成は
//!      同時に 1 つだけ(後から来た呼び出しは、先の作成の答えを待って同じセッションを答える)。ほかの `id` は別のセッション
//!    - `agent_panel_open` は、手元の `PanelOpenPlan::Attach` でこの 2 つを使う(`attach_background_in_tmux` を直に呼ばない)
//! 3. **claude の子の claude はクライアントにしない**: 親(`ProcessFacts::parent` の 1 つ上)が `is_claude()` のプロセスは、
//!    `claude attach`・`claude agents` でもクライアントに数えない(`claude_app_supplements` と同じ)
//! 4. **押して何も起きない行に印を付けない**: `Origin::Background` の行のうち、`background_session_of` で一覧の Background のセッションに
//!    当たり、その `id` が `claude_attach_check(id, Some(sessions))` を通るものだけを `BackgroundOutsideTmux` にする。
//!    ほか(当たらない・id が無い・形が悪い)は `Origin::Background` のまま
//!
//! ### 6. 仕上げの 2 回目の指摘の直し(test-writer 2026-12-14。テストは末尾の `cr5_`〜`cr7_`)— §5 の 2 の形を次のとおり改める
//! - 押したときに読み直す答えはペインも返す。`tmux_session_attached_to` は名前を改めて
//!   `pub fn agents::attached::tmux_pane_attached_to(id: &str, input: &BackgroundClientsInput<'_>) -> Option<AttachedPane>`。
//!   `pub struct agents::attached::AttachedPane { pub session: String, pub tty: Option<String>, pub pane_pid: i32 }`
//!   (`Clone`・`Debug`・`PartialEq`・`Eq`)。値は、その id の行の `Origin::TmuxBackground { tty, session, pane_pid, .. }` と同じ
//!   (同じペインを同じ選び方で選ぶ。`tty`=クライアントの制御端末= `ttys012` の形・`pane_pid`=ペインの pid)。無い・ペインが分からない → `None`
//! - `BackgroundTmuxAttaches::attach` は
//!   `pub fn attach(&self, client: &TmuxClient, root: &Path, id: &str, sessions: &[ClaudeSession], attached_in: Option<&AttachedPane>, now: Instant) -> Result<String, String>`
//!   (`now`= 押した時刻。`agent_panel_open` は `Instant::now()` を渡す)。`pub const agent_panel::BACKGROUND_ATTACH_GRACE: Duration`
//!   (2 秒以上 30 秒以下。値は実装が決める)
//! 5. **作ったセッションの `claude attach` が終わった後の押下は、新しいセッションで付く**(指摘5): 前に `id` のために作ったセッションを
//!    答えてよいのは、それを作った呼び出しの `now` から `BACKGROUND_ATTACH_GRACE` 未満の `now` の押下で、`attached_in` が `None`・
//!    そのセッションがまだあるときだけ(作った直後で、`claude attach` のプロセスがまだペインの下に見えない間。ダブルクリックを 1 つにする)。
//!    `BACKGROUND_ATTACH_GRACE` 以上たって `attached_in` が `None` なら、前のセッションが残っていても、新しいセッションを
//!    `attach_background_in_tmux` で作り(名前は要件95 契約5 の既定=前のが残っていれば `-2`…)、その `now` を新しい作成の時刻として控える。
//!    前のセッションのシェルには何も打たない(利用者が別のことに使っているかもしれない)
//! 6. **同じ root の別の id を同時に押しても名前がぶつからない**(指摘6): 名前を選んでから tmux のセッションを作り終えるまでを、
//!    id をまたいで 1 つずつにする(`BackgroundTmuxAttaches` の中の 1 つのロック。同じ id の後の呼び出しが先の答えを待つのは §5 の 2 のまま)。
//!    同時に押した N 個の id は、どれも `Ok` で、名前は `<root>`・`<root>-2`…`<root>-N` に分かれ、それぞれのセッションの中で自分の id の
//!    `claude attach` が動く
//! 7. **付いているペインを選んでから開く**(指摘7): `attached_in` が `Some(pane)` なら、何も作らず、tmux でそのペインを選んでから
//!    (そのペインのウィンドウをセッションの前面にし、ペインを選ぶ= `TmuxPane` の行の `select_agent_pane` と同じ。`tty` か `pane_pid` で引く)
//!    `pane.session` を答える。`agent_panel_open` は `tmux_pane_attached_to(` の答えを `attach` に渡す
//!    (ペインが選ぶ前に消えていたときの答えはテストで固定していない)
//!
//! ### 7. 仕上げの 3 回目の指摘の直し(test-writer 2026-12-14。テストは末尾の `cr8_`)— 形は変えない
//! 8. **`claude attach <id>` を打てなかったら、作ったセッションを残さない**(指摘8): `attach_background_in_tmux` が新しいセッションを
//!    作った(`create_session` が通った)後、そのシェルに `claude attach <id>` と Enter を打つ(`send_line`)のが失敗したら、
//!    **自分が作ったそのセッションだけ**を(セッションの ID で)消してから `Err` を返す。前からあるセッション(同じ名前の頭のもの・
//!    ほかのもの)には触れない。文字だけ打てて Enter が打てなかったときも同じ(claude は動かさない)。
//!    `BackgroundTmuxAttaches::attach` はこの `Err` をそのまま返し、そのセッションを控えない(次の押下は
//!    `BACKGROUND_ATTACH_GRACE` の中でも新しく作り、名前は要件95 契約5 の既定=前のが残っていないので番号が進まない)。
//!    消すのに失敗したときの答え(どちらの誤りを返すか)は固定しない(`Err` であることだけ)
//!
//! ## 赤の源
//! `agents::attached`・`Origin::TmuxBackground`・`Origin::BackgroundOutsideTmux`・`RowStatus::NoState`・`TmuxPaneTitle`・
//! `TmuxClient::list_pane_titles`・`agent_panel::attach_background_in_tmux` が無いので、このファイルはコンパイルで赤(全テストが巻き込まれる)。
//! あわせて acceptance_req102b.rs の `ac102_9_the_open_command_reveals_an_attached_tab_and_otherwise_attaches_in_a_new_tmux_session`
//! (名前と期待を改めた 1 件)が、`agent_panel_open` がまだ `AgentPanelOpen::Attach` を答えるので赤。
//! code-review の指摘のテスト(`cr1_`〜`cr4_`。§5)は、`agents::attached::read_pane_titles`・`tmux_session_attached_to`・
//! `agent_panel::BackgroundTmuxAttaches` が無く、`BackgroundClientsInput::panes` が `Option` でないので、これもコンパイルで赤。
//! 変わらないこと(契約5〜7)を見る `ac109_5_the_tmux_panel_…`・`ac109_6_…` は、実装の前から成り立つ値を見ている(コンパイルが通れば緑)。
//! 仕上げの 2 回目の指摘のテスト(`cr5_`〜`cr7_`。§6)は、`agents::attached::tmux_pane_attached_to`・`AttachedPane`・
//! `agent_panel::BACKGROUND_ATTACH_GRACE` が無く、`BackgroundTmuxAttaches::attach` が `AttachedPane` と `now` を受けないので、コンパイルで赤
//! (`cr2_` の `attach` の呼び出しも新しい形に直したので一緒に赤)。コンパイルが通った後の赤の理由: `cr5_` は前のセッションを答えるだけで
//! 新しいセッションを作らない・`cr6_` は 2 つ目の `new-session -s` が duplicate で `Err`(同時に押すので、たまたま順に走れば通る回がある。
//! 3 回繰り返して赤を見る)・`cr7_` はペインを選ばない。
//! 仕上げの 3 回目の指摘のテスト(`cr8_`。§7)は形を変えないのでコンパイルは通る。赤の理由: `send_line` の `?` で返るだけで、
//! 作ったセッション(`product-vellis-2` など)が試験用の tmux に残る。
//!
//! ## 判断の記録(test-writer 2026-12-13)
//! - 行の印は新しい列挙子で持たせた(`AgentRow`・`Origin::Tmux`・`Origin::Background` に欄を足さない)。欄を足すと、これらをリテラルで組む
//!   既存のテスト 14 ファイルがコンパイルできなくなり、acceptance_req106.rs の「行のキーは 16 個」も崩れるため
//! - 付いている行の JSON の `place` は `tmux` のままにした(契約1「ふつうの tmux の行と同じく」。ページの tmux の行の分かれ道=押下・
//!   Open and Detach Others がそのまま効く)
//! - `agent view` の行の key は `pid:<クライアントの pid>`(ほかの行と同じ形。プロセスが続く間は変わらない)。状態なしは `RowStatus::NoState`
//!   (`? Unknown` は「状態が分からない」の表示なので使わない)
//! - 付いていない行の押下は command を足さず `agent_panel_open` の中で tmux のセッションを作る(command の数 97 / 96 と、
//!   `agent_panel_open` が key だけを受けることを固定している既存のテストを書き換えない。ページの tmux の行の道がそのまま使える)。
//!   名前はページから受けず、Rust が要件95 契約5 の既定値を付ける(押すだけで開く。入力欄は出さない)
//! - 新しいセッションの中では、要件95 契約5 の 4 と同じくシェルに `claude attach <id>` を打つ(セッションのコマンドにはしない)。
//!   クライアントを終えてもシェルとセッションが残る(要件95 の「エージェントはシェルの中で動く」と同じ)
//! - 既に claude-attach のタブでつないでいる Background の行の押下(そのタブを表にする=要件102 契約7 の 3 の前半)は変えない
//!   (要件109 が改めたのは「無ければ tmux の外の claude-attach のタブを作る」の側)
//! - `claude attach <引数>` の引数は id の完全一致だけで結ぶ(名前・id の頭だけ・一覧に無い id は結ばない)
//! - `…` だけのタイトル・名前の無いセッション・1 つのペインの下の 2 つ以上のクライアントは、テストで固定していない
//! - tmux が無い・root のフォルダが無いときの押下の 1 行は、テストで固定していない(作りに任せる)
//!
//! ### 引き継いだ test-writer の追記(2026-12-13 21:xx・周回0 の確かめの後)
//! - 周回0(この Mac・Claude Code 2.1.346)で、`claude agents` から付いているペインの pane_title はセッションの名前そのもの(印なし)、
//!   tmux の中で直接動く Claude Code の pane_title は `✳ <名前>` と確かめた。前の設計(タイトルと名前で結ぶ・`…` は頭で結ぶ)は事実と合うので
//!   そのまま使う。迷った点=付いている側のタイトルにも、版や状態(作業中の点字の回転の印)によって頭の印が付きうるか。選んだ案=頭の 1 文字が
//!   `✳`(U+2733)か点字(U+2800〜U+28FF)で、その後に空白があれば、それを取ってから比べる(`ac109_2_a_leading_status_mark_…`)。
//!   理由=取っても誤って結ぶ恐れは小さく(残りが Background のセッションの名前のちょうど 1 つに当たるときだけ結ぶ)、版で印が付いたときに
//!   行が `agent view` と Background の 2 つに割れるのを防げる。印の後に空白の無いタイトルは固定していない
//! - 一覧に pid の無い Background のセッション(行の key が `session:<id>`)も、`background_row_key` と同じく session_id で引いて結ぶことを
//!   固定した(`ac109_1_a_background_session_listed_without_a_pid_…`)
//! - 契約5(tmux のパネルは今のまま)を、tmux のパネルの読み(`tmux_list`・`build_rows`)が新しい読みに触れないことで固定した(`ac109_5_the_tmux_panel_…`)
//! - acceptance_req102b.rs の ac102_9(`agent_panel_open` が手元で `AgentPanelOpen::Attach` を答えることを固定)は、名前と期待を改めた
//!   (区分=仕様の変更に合わせる・根拠=req-109.md 起案時判断 (c)・契約4)。`open_plan` が Background の行に `PanelOpenPlan::Attach` を
//!   立てること(ac102_9_a_background_row_attaches_…)と `AgentPanelOpen::Attach` の JSON(ac102_9_the_answers_…)は、リモートの行と
//!   command の中の分かれ道でそのまま使うので変えない
//!
//! ### 仕上げの 2 回目(test-writer 2026-12-14・指摘5〜7。直し方はオーケストレーターが決めた)
//! - 時刻は `attach` の引数 `now: Instant` で渡す(テストは `t0 + 間` で時間を進め、眠らない)。間の定数は公開して
//!   `BACKGROUND_ATTACH_GRACE`。範囲を 2 秒以上 30 秒以下に固定した。理由=下はシェルが立ち `claude attach` が見えるまでとダブルクリックを
//!   覆う長さ、上は attach を終えた利用者がすぐ押し直しても付かない時間を短く保つため(値そのものは実装に任せる)。境目ちょうどは固定しない
//! - 押したときの答えは、名前を改めて `tmux_pane_attached_to`・`AttachedPane { session, tty, pane_pid }` にした(ペインも返すので
//!   「session」の名前と食い違うため)。ペインを選ぶのは `BackgroundTmuxAttaches::attach` の中(tmux の client を持ち、実際の tmux で
//!   振る舞いを確かめられる)。`tty` と `pane_pid` の両方を持たせ、どちらで引くかは実装に任せる
//! - 前のセッションのシェルに打たないことは、試験用の tmux で、終えた後の前のペインの `pane_current_command` が `sleep`(偽の claude)に
//!   戻らないことと、そのペインに `attach <id>` の行が 1 回しか無いことで見る
//! - 名前のぶつかりは、同時に押す競争なので決まって赤にはならない。3 つの root で繰り返し(2 つ・2 つ・4 つ)、赤を見やすくした
//! - 選ぶ前にペインが消えていたときの答え(名前を答える・作る)は固定していない。前の `cr2_a_pane_already_attached_…` は、試験用の tmux に
//!   無い `vellis-1` を `attached_in` に渡していたので、実際にあるペインに改め、§6 の 7 の確かめ(`cr7_`)に移した
//!
//! ### 仕上げの 3 回目(test-writer 2026-12-14・指摘8。直し方はオーケストレーターが決めた)
//! - `send-keys` だけを失敗させる道具は、本物の tmux を包む小さな台本(引数に `send-keys` があれば stderr に 1 行を書いて終了コード 1、
//!   ほかは `exec <本物の tmux> "$@"`)にした。同じ試験用のソケットに向けた 2 つ目の `TmuxClient` で使い、観察は本物の tmux で行う。
//!   理由=`new-session`・`capture-pane`・`list-sessions`・`kill-session` は本物のまま通り、実装の中の呼び方(何回・どの順)に依らない
//! - 全部の `send-keys` が失敗する形と、Enter の `send-keys` だけが失敗する形(文字は打てた)の 2 つで見る。`send_line` は 2 回の
//!   `send-keys` で、どちらで失敗しても同じく残さないため
//! - 消すのが「自分が作ったセッションだけ」であることは、同じ root の名前のセッション(`product-vellis`)と別のセッションを先に作っておき、
//!   作られる側が `product-vellis-2` になる状態で、前からのセッションの ID が変わらないことで見る(名前で引いて消す誤りを拾う)
//! - 「控えない」は、失敗の直後(`BACKGROUND_ATTACH_GRACE` の中)に `send-keys` の通る client で押すと、既定の名前で新しく作られ
//!   (残っていれば `-2` になる)`claude attach <id>` が 1 回動くことで見る(消えたセッションを控えても観察は同じなので、それ以上は固定しない)
//!
//! ### 要件113 で改めた期待(test-writer 2026-12-14・区分=仕様の変更に合わせる。根拠= req-113.md 起案時判断 (h)・契約2・AC-113-2)
//! - §4 の `attach_background_in_tmux` の名前は、`default_tmux_session_name(<その Background の name>, …)` に変わった(name が無い・直したら
//!   空になるときだけ、前の既定の名前= root のフォルダ名)。名前を見る期待を Background の名前に改めた: `ac109_4_pressing_…`
//!   (`product-vellis` → `nightly`)・`cr2_pressing_the_same_row_twice_…`・`cr2_presses_at_the_same_time_…`・`cr8_background_tmux_attaches_…`
//!   (`product-vellis` → `nightly`)・`cr2_once_the_made_session_is_gone_…`(`product-vellis`/`-2` → `one`/`two`)・`cr5_after_its_claude_attach_…`
//!   (`product-vellis`/`-2` → `nightly`/`nightly-2`)
//! - 名前が主題でないテストは、期待を変えずに用意だけ改めた: `ac109_4_the_new_sessions_name_is_the_default_…`(名前の無い Background に)・
//!   `cr6_…`(同じ回の Background を同じ名前に=名前のぶつかりを起こすため)・`cr8_when_claude_attach_cannot_be_typed_…`(前からある同じ名前の
//!   セッションを `nightly` に)

use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use serde_json::json;

use vellis_lib::agent_panel::{
    attach_background_in_tmux, background_row_key, claude_attach_check, open_plan, panel_rows, plan_for_key, BackgroundTmuxAttaches, PanelOpenPlan,
    AGENT_PANE_NOT_FOUND_MESSAGE, BACKGROUND_ATTACH_GRACE,
};
use vellis_lib::agents::attached::{
    attach_background_clients, read_pane_titles, tmux_pane_attached_to, AttachedPane, BackgroundClientsInput, AGENT_VIEW_NAME,
};
use vellis_lib::agents::claude_cli::{BackgroundState, ClaudeSession, SessionKind, SessionStatus, AGENTS_ARGS};
use vellis_lib::agents::process::{ProcessFacts, TerminalShell};
use vellis_lib::agents::table::{
    all_machines_of, attach_roots, attach_tmux_sessions, display, group_by_place, merge_rows, rank, waiting_count, AgentRow, AgentsSnapshot, MergeInput,
    Origin, PaneClient, PlaceKind, RowRoot, RowStatus, StatusDisplay, TerminalRecords,
};
use vellis_lib::agents::usage::UsageState;
use vellis_lib::tmux::{default_tmux_session_name, sanitize_tmux_session_name, tmux_clean_env, TmuxClient, TmuxPaneTitle, TMUX_FALLBACK_PATHS};

const WAIT: Duration = Duration::from_secs(10);
const NOW: u64 = 1_796_600_000_000;
const HOME: &str = "/Users/someone";

/// `p_comm` は版の番号(周回0 の 1: `pane_current_command` も同じ)。Claude Code かどうかは argv[0] で決まる。
const CLAUDE_COMM: &str = "2.1.346";
/// tmux のサーバーと Claude Code のデーモン(どちらも親は launchd)。
const TMUX_SERVER: i32 = 100;
const DAEMON: i32 = 300;

/// Background のセッション X(実例= req-109.md の 2026-12-13 17:32: vellis-1 の `claude agents` から付いていた 029608b3)。
const X_PID: i32 = 311;
const X_KEY: &str = "pid:311";
const X_ID: &str = "029608b3";
const X_NAME: &str = "開発ルール更新のPRマージ";
const X_CWD: &str = "/Users/someone/ffn/works/product-vellis";
/// もう 1 つの Background のセッション Y。
const Y_PID: i32 = 321;
const Y_KEY: &str = "pid:321";
const Y_ID: &str = "7c1d22aa";

// ---------------------------------------------------------------------------
// helpers(プロセスの表・tmux のペイン・セッションの一覧)
// ---------------------------------------------------------------------------

/// 1 回の読み: `claude agents --json` の行・プロセスの表・tmux のペイン。
#[derive(Default)]
struct World {
    sessions: Vec<ClaudeSession>,
    facts: HashMap<i32, ProcessFacts>,
    ttys: HashMap<i32, String>,
    cwds: HashMap<i32, String>,
    panes: HashMap<i32, TmuxPaneTitle>,
    /// tmux のペインが分からない(まだ読んでいない・読めなかった・tmux が無い)。false なら `panes` が読めたペインの全部
    /// (空=サーバーが無い)。code-review 指摘1(2026-12-13)。
    panes_unknown: bool,
}

impl World {
    /// tmux のサーバーとデーモンだけがいる。
    fn new() -> Self {
        let mut w = World::default();
        w.process(TMUX_SERVER, 1, "tmux", &["tmux", "new-session", "-s", "vellis-1"]);
        w.process(DAEMON, 1, CLAUDE_COMM, &["claude", "daemon", "run"]);
        w
    }

    fn process(&mut self, pid: i32, parent: i32, name: &str, args: &[&str]) {
        let args = args.iter().map(|a| a.to_string()).collect();
        self.facts.insert(pid, ProcessFacts { parent, name: name.to_string(), args, exe_path: None });
    }

    /// tmux のペイン: サーバーの下のシェル `pane_pid`。tmux のセッション `session`・ペインのタイトル `title`。
    fn pane(&mut self, pane_pid: i32, session: &str, title: &str) {
        self.process(pane_pid, TMUX_SERVER, "zsh", &["-zsh"]);
        self.panes.insert(pane_pid, TmuxPaneTitle { session_name: session.to_string(), title: title.to_string() });
    }

    /// Background のセッション: デーモン → `claude bg-pty-host`(pid - 1)→ `claude bg-spare`(pid= 一覧の `pid`)。
    fn background(&mut self, pid: i32, id: &str, name: &str, cwd: &str, state: BackgroundState) {
        self.process(pid - 1, DAEMON, CLAUDE_COMM, &["claude", "bg-pty-host"]);
        self.process(pid, pid - 1, CLAUDE_COMM, &["claude", "bg-spare"]);
        self.sessions.push(ClaudeSession {
            id: Some(id.to_string()),
            session_id: Some(format!("{id}-0000-4000-8000-000000000000")),
            pid: Some(pid),
            cwd: Some(cwd.to_string()),
            kind: Some(SessionKind::Background),
            name: Some(name.to_string()),
            started_at_ms: Some(NOW - 60_000),
            state: Some(state),
            ..Default::default()
        });
    }

    /// 対話のセッション: ペインのシェル `parent` の下で直接動く `claude`(一覧の `kind` は interactive)。
    fn interactive(&mut self, pid: i32, parent: i32, name: &str, cwd: &str, tty: &str) {
        self.process(pid, parent, CLAUDE_COMM, &["claude"]);
        self.ttys.insert(pid, tty.to_string());
        self.cwds.insert(pid, cwd.to_string());
        self.sessions.push(ClaudeSession {
            session_id: Some(format!("{pid:08}-1111-4111-8111-111111111111")),
            pid: Some(pid),
            cwd: Some(cwd.to_string()),
            kind: Some(SessionKind::Interactive),
            name: Some(name.to_string()),
            status: Some(SessionStatus::Idle),
            ..Default::default()
        });
    }

    /// 外から付く側のプロセス(`claude attach <id>`・`claude agents`)。一覧には出ない。
    fn client(&mut self, pid: i32, parent: i32, args: &[&str], tty: &str, cwd: &str) {
        self.process(pid, parent, CLAUDE_COMM, args);
        self.ttys.insert(pid, tty.to_string());
        self.cwds.insert(pid, cwd.to_string());
    }

    fn pids(&self) -> Vec<i32> {
        let mut pids: Vec<i32> = self.facts.keys().copied().collect();
        pids.sort_unstable();
        pids
    }

    /// 今の作りの行: `merge_rows` → `attach_tmux_sessions`(#963)。Background のセッションは `Origin::Background` の行になる。
    fn merged(&self) -> Vec<AgentRow> {
        let facts_of = |pid: i32| self.facts.get(&pid).cloned();
        let alive = |pid: i32| self.facts.contains_key(&pid);
        let tty_of = |pid: i32| self.ttys.get(&pid).cloned();
        let cwd_of = |pid: i32| self.cwds.get(&pid).cloned();
        let completed = |_: &ClaudeSession| false;
        let shells: Vec<TerminalShell> = Vec::new();
        let terminals: Vec<TerminalRecords> = Vec::new();
        let pids = self.pids();
        let mut rows = merge_rows(&MergeInput {
            sessions: &self.sessions,
            terminals: &terminals,
            shells: &shells,
            completed_unread: &completed,
            facts_of: &facts_of,
            alive: &alive,
            tty_of: &tty_of,
            cwd_of: &cwd_of,
            pids: &pids,
            home: HOME,
            now_ms: NOW,
        });
        let parent_of = |pid: i32| self.facts.get(&pid).map(|f| f.parent);
        let names: HashMap<i32, String> = self.panes.iter().map(|(pid, pane)| (*pid, pane.session_name.clone())).collect();
        attach_tmux_sessions(&mut rows, &parent_of, &names);
        rows
    }

    /// 要件109 の読み: `rows` に、付いている先を当てる。
    fn attach(&self, rows: Vec<AgentRow>) -> Vec<AgentRow> {
        let facts_of = |pid: i32| self.facts.get(&pid).cloned();
        let tty_of = |pid: i32| self.ttys.get(&pid).cloned();
        let cwd_of = |pid: i32| self.cwds.get(&pid).cloned();
        let pids = self.pids();
        attach_background_clients(
            rows,
            &BackgroundClientsInput {
                sessions: &self.sessions,
                pids: &pids,
                facts_of: &facts_of,
                tty_of: &tty_of,
                cwd_of: &cwd_of,
                panes: (!self.panes_unknown).then_some(&self.panes),
                home: HOME,
                now_ms: NOW,
            },
        )
    }

    fn rows(&self) -> Vec<AgentRow> {
        self.attach(self.merged())
    }

    /// code-review 指摘2・7: 押したときに読み直す「`id` にペインから付いているペイン(と tmux のセッション)」。
    fn attached_to(&self, id: &str) -> Option<AttachedPane> {
        let facts_of = |pid: i32| self.facts.get(&pid).cloned();
        let tty_of = |pid: i32| self.ttys.get(&pid).cloned();
        let cwd_of = |pid: i32| self.cwds.get(&pid).cloned();
        let pids = self.pids();
        tmux_pane_attached_to(
            id,
            &BackgroundClientsInput {
                sessions: &self.sessions,
                pids: &pids,
                facts_of: &facts_of,
                tty_of: &tty_of,
                cwd_of: &cwd_of,
                panes: (!self.panes_unknown).then_some(&self.panes),
                home: HOME,
                now_ms: NOW,
            },
        )
    }
}

fn keys(rows: &[AgentRow]) -> Vec<&str> {
    rows.iter().map(|r| r.key.as_str()).collect()
}

fn by_key<'a>(rows: &'a [AgentRow], key: &str) -> &'a AgentRow {
    rows.iter().find(|r| r.key == key).unwrap_or_else(|| panic!("a row with the key {key:?} among {:?}", keys(rows)))
}

fn sorted_by_key(mut rows: Vec<AgentRow>) -> Vec<AgentRow> {
    rows.sort_by(|a, b| a.key.cmp(&b.key));
    rows
}

fn with_origin(row: &AgentRow, origin: Origin) -> AgentRow {
    AgentRow { origin, ..row.clone() }
}

fn origin_json(origin: &Origin) -> serde_json::Value {
    serde_json::to_value(origin).expect("an origin is JSON")
}

/// Background の行の「付いていない」2 つの形(`claude agents --json` のままの形と、tmux の外の印の付いた形)。
fn is_unattached_background(origin: &Origin) -> bool {
    matches!(origin, Origin::Background { .. } | Origin::BackgroundOutsideTmux { .. })
}

fn tmux_background(tty: &str, session: &str, id: &str, pane_pid: i32) -> Origin {
    tmux_background_by(PaneClient::Attach, tty, session, id, pane_pid)
}

// 2026-12-14 要件110 ステージ1 の仕上げ(code-review 指摘1)で足した(区分=仕様の変更に合わせる。根拠= 要件110 契約5「付いていたペイン」=
// `claude attach` のペイン。オーケストレーターの決定): 行がどのクライアント(`claude attach <id>`・`claude agents`)で結び付いたかを
// `Origin::TmuxBackground` の `client` に持つ。`claude agents` のペインで結び付いた行の期待は、この関数(`PaneClient::AgentView`)にした。
fn tmux_background_view(tty: &str, session: &str, id: &str, pane_pid: i32) -> Origin {
    tmux_background_by(PaneClient::AgentView, tty, session, id, pane_pid)
}

fn tmux_background_by(client: PaneClient, tty: &str, session: &str, id: &str, pane_pid: i32) -> Origin {
    Origin::TmuxBackground { tty: Some(tty.to_string()), session: session.to_string(), background_id: id.to_string(), pane_pid, client }
}

/// 手で組む行(tmux の中の Codex・Vellis・ほかのアプリなど、この読みが触れないはずの行)。
fn row(key: &str, kind: &'static str, origin: Origin, status: RowStatus, pid: Option<i32>) -> AgentRow {
    AgentRow {
        key: key.to_string(),
        kind,
        origin,
        display: display(&status),
        status,
        name: key.to_string(),
        cwd: Some("~/work/proj".to_string()),
        session_id: None,
        pid,
        started_at_ms: None,
        changed_at_ms: NOW - 5_000,
        msg: None,
        children: Vec::new(),
        active_children: 0,
        usage: None,
        root: None,
    }
}

fn snapshot_of(local: Vec<AgentRow>) -> AgentsSnapshot {
    AgentsSnapshot {
        machines: all_machines_of(local, &[]),
        waiting_count: 0,
        usage: UsageState::default(),
        failure: None,
        stale: false,
        updated_at_ms: None,
        generated_at_ms: 0,
    }
}

/// X が Background で動いていて、tmux のセッション vellis-1 のペイン(4201)の下でクライアント(5201・ttys012)が動く。
fn world_with_a_client_in_vellis_1(client_args: &[&str]) -> World {
    let mut w = World::new();
    w.background(X_PID, X_ID, X_NAME, X_CWD, BackgroundState::Blocked);
    w.pane(4201, "vellis-1", "");
    w.client(5201, 4201, client_args, "ttys012", X_CWD);
    w
}

// ---------------------------------------------------------------------------
// AC-109-1 `claude attach <id>` がペインから Background のセッションに付いている
// ---------------------------------------------------------------------------

#[test]
fn ac109_1_a_background_session_attached_by_claude_attach_in_a_pane_is_one_row_of_that_tmux_session() {
    let w = world_with_a_client_in_vellis_1(&["claude", "attach", X_ID]);
    let merged = w.merged();
    let before = by_key(&merged, X_KEY).clone();
    assert_eq!(before.origin, Origin::Background { tty: None }, "test setup: as read today, the session is a Background row with no tmux name");
    assert_eq!(keys(&merged), vec![X_KEY], "test setup: the client in the pane is not a session, so it has no row today");

    let rows = w.attach(merged);
    assert_eq!(keys(&rows), vec![X_KEY], "one row: the session's own (nothing is added for the pane, nothing is shown twice)");
    let row = by_key(&rows, X_KEY);
    assert_eq!(
        *row,
        with_origin(&before, tmux_background("ttys012", "vellis-1", X_ID, 4201)),
        "only where it runs changes: the key, the name, the state and the folder stay the session's"
    );
    assert_eq!(row.name, X_NAME, "the name is the session's");
    assert_eq!(row.status, RowStatus::NeedsYou(None), "the state is the session's (blocked)");
    assert_eq!(row.cwd.as_deref(), Some("~/ffn/works/product-vellis"), "the folder is the session's cwd");
    assert_eq!(row.pid, Some(X_PID), "… and so is the process (the one of `claude agents --json`)");
    assert!(rows.iter().all(|r| !is_unattached_background(&r.origin)), "no Background row is left for it: {rows:?}");
}

#[test]
fn ac109_1_the_attached_row_is_a_tmux_row_that_names_the_background_session_and_the_pane() {
    let w = world_with_a_client_in_vellis_1(&["claude", "attach", X_ID]);
    let rows = w.rows();
    let row = by_key(&rows, X_KEY);
    // 要件110(End Session…)のために、行が Background の id と、付いているペイン(tmux のセッション名・ペインの pid・その tty)を持つ。
    let Origin::TmuxBackground { tty, session, background_id, pane_pid, .. } = &row.origin else {
        panic!("the row of an attached background session is Origin::TmuxBackground: {:?}", row.origin);
    };
    assert_eq!((tty.as_deref(), session.as_str(), background_id.as_str(), *pane_pid), (Some("ttys012"), "vellis-1", X_ID, 4201));
    assert_eq!(row.origin.place_kind(), PlaceKind::Tmux, "it belongs to tmux, not to Background");
    assert_eq!(row.origin.tty(), Some("ttys012"), "the tty is the client's (the pane's)");
    // ページに渡る形: tmux の行と同じ place。`background_id` があれば、場所の欄は `tmux: vellis-1 · Background`(周回2)。
    assert_eq!(
        origin_json(&row.origin),
        json!({ "place": "tmux", "tty": "ttys012", "session": "vellis-1", "background_id": X_ID, "pane_pid": 4201 })
    );
    let groups = group_by_place(rows.clone());
    assert_eq!(groups.iter().map(|g| g.kind.clone()).collect::<Vec<_>>(), vec![PlaceKind::Tmux], "no Background group is left");
    assert_eq!(keys(&groups[0].rows), vec![X_KEY]);
    assert_eq!(groups[0].waiting, 1, "a blocked session still counts as waiting, in the tmux group");
}

#[test]
fn ac109_1_the_client_is_found_with_an_absolute_argv0_and_through_shells_between_it_and_the_pane() {
    // argv[0] が絶対パス(周回0 の 1)。
    let absolute = world_with_a_client_in_vellis_1(&["/Users/someone/.local/bin/claude", "attach", X_ID]);
    assert_eq!(by_key(&absolute.rows(), X_KEY).origin, tmux_background("ttys012", "vellis-1", X_ID, 4201), "argv[0] may be an absolute path");

    // ペインのシェルの下にもう 1 つシェルがある(親をたどってペインに着く= #963 と同じ着き方)。
    let mut nested = World::new();
    nested.background(X_PID, X_ID, X_NAME, X_CWD, BackgroundState::Blocked);
    nested.pane(4201, "vellis-1", "");
    nested.process(4202, 4201, "zsh", &["zsh"]);
    nested.process(4203, 4202, "bash", &["bash"]);
    nested.client(5201, 4203, &["claude", "attach", X_ID], "ttys012", X_CWD);
    let rows = nested.rows();
    assert_eq!(by_key(&rows, X_KEY).origin, tmux_background("ttys012", "vellis-1", X_ID, 4201), "the pane is the one up the parents");
    assert_eq!(keys(&rows), vec![X_KEY]);
}

#[test]
fn ac109_1_claude_attach_outside_a_pane_or_with_anything_but_a_listed_id_ties_nothing() {
    // tmux の外(iTerm のシェルの下)の `claude attach <id>`: ペインから付いていない。
    let mut outside = World::new();
    outside.background(X_PID, X_ID, X_NAME, X_CWD, BackgroundState::Blocked);
    outside.pane(4201, "vellis-1", "");
    outside.process(800, 1, "zsh", &["-zsh"]);
    outside.client(5201, 800, &["claude", "attach", X_ID], "ttys040", X_CWD);
    let merged = outside.merged();
    let before = by_key(&merged, X_KEY).clone();
    let rows = outside.attach(merged);
    assert_eq!(rows, vec![with_origin(&before, Origin::BackgroundOutsideTmux { tty: None })], "a client outside tmux does not put the session in a pane");

    // ペインの下でも、引数が今の一覧の Background の id と完全に一致しなければ結ばない。そのペインは行にしない。
    let arguments: [&[&str]; 6] = [
        &["claude", "attach"],
        &["claude", "attach", X_NAME],
        &["claude", "attach", "029608b"],
        &["claude", "attach", "029608b3x"],
        &["claude", "attach", "deadbeef"],
        &["claude", "attach", "--help"],
    ];
    for args in arguments {
        let w = world_with_a_client_in_vellis_1(args);
        let merged = w.merged();
        let before = by_key(&merged, X_KEY).clone();
        let rows = w.attach(merged);
        assert_eq!(
            rows,
            vec![with_origin(&before, Origin::BackgroundOutsideTmux { tty: None })],
            "{args:?}: the session stays a Background row outside tmux, and the pane gets no row"
        );
    }

    // 対話のセッションの `id` と同じ文字の引数でも、Background のセッションでなければ結ばない。
    let mut not_background = world_with_a_client_in_vellis_1(&["claude", "attach", "0a0a0a0a"]);
    not_background.pane(4401, "vellis-dev-loop", "✳ direct work");
    not_background.interactive(6101, 4401, "direct work", X_CWD, "ttys031");
    not_background.sessions.last_mut().unwrap().id = Some("0a0a0a0a".to_string());
    let rows = not_background.rows();
    assert_eq!(by_key(&rows, "pid:6101").origin, Origin::Tmux { tty: Some("ttys031".into()), session: Some("vellis-dev-loop".into()) });
    assert_eq!(by_key(&rows, X_KEY).origin, Origin::BackgroundOutsideTmux { tty: None });
    assert_eq!(rows.len(), 2, "no row for the pane of that client: {:?}", keys(&rows));
}

#[test]
fn ac109_1_a_session_attached_from_several_panes_is_still_one_row_at_the_first_pane() {
    // `claude attach <id>` のペインが、`claude agents` のペインより先(tmux のセッション名の順では後でも)。
    let mut mixed = World::new();
    mixed.background(X_PID, X_ID, X_NAME, X_CWD, BackgroundState::Working);
    mixed.pane(4301, "alpha", X_NAME);
    mixed.client(5301, 4301, &["claude", "agents"], "ttys013", X_CWD);
    mixed.pane(4201, "zeta", "");
    mixed.client(5201, 4201, &["claude", "attach", X_ID], "ttys012", X_CWD);
    let rows = mixed.rows();
    assert_eq!(keys(&rows), vec![X_KEY], "one row, and no `agent view` row for the pane that is attached too");
    assert_eq!(rows[0].origin, tmux_background("ttys012", "zeta", X_ID, 4201), "the pane of `claude attach <id>` comes first");

    // 同じ種類どうしは tmux のセッション名の順で最初のもの。
    let mut two_attach = World::new();
    two_attach.background(X_PID, X_ID, X_NAME, X_CWD, BackgroundState::Working);
    two_attach.pane(4201, "beta", "");
    two_attach.client(5201, 4201, &["claude", "attach", X_ID], "ttys012", X_CWD);
    two_attach.pane(4301, "alpha", "");
    two_attach.client(5301, 4301, &["claude", "attach", X_ID], "ttys013", X_CWD);
    let rows = two_attach.rows();
    assert_eq!(keys(&rows), vec![X_KEY]);
    assert_eq!(rows[0].origin, tmux_background("ttys013", "alpha", X_ID, 4301), "of two `claude attach` panes, the first by session name");

    let mut two_views = World::new();
    two_views.background(X_PID, X_ID, X_NAME, X_CWD, BackgroundState::Working);
    two_views.pane(4201, "beta", X_NAME);
    two_views.client(5201, 4201, &["claude", "agents"], "ttys012", X_CWD);
    two_views.pane(4301, "alpha", X_NAME);
    two_views.client(5301, 4301, &["claude", "agents"], "ttys013", X_CWD);
    let rows = two_views.rows();
    assert_eq!(keys(&rows), vec![X_KEY]);
    assert_eq!(rows[0].origin, tmux_background_view("ttys013", "alpha", X_ID, 4301), "of two `claude agents` panes, the first by session name");
}

#[test]
fn ac109_1_a_background_session_listed_without_a_pid_is_found_by_its_session_id() {
    // 一覧が pid を出さない Background のセッション: 行の key は `session:<sessionId>`。行とセッションは session_id で引く
    // (`background_row_key`・`open_plan` と同じ引き方)。
    let mut w = world_with_a_client_in_vellis_1(&["claude", "attach", X_ID]);
    w.sessions[0].pid = None;
    let key = format!("session:{X_ID}-0000-4000-8000-000000000000");
    let merged = w.merged();
    assert_eq!(keys(&merged), vec![key.as_str()], "test setup: a row keyed by its session id");
    let before = by_key(&merged, &key).clone();
    assert_eq!(before.origin, Origin::Background { tty: None }, "test setup");
    let rows = w.attach(merged);
    assert_eq!(keys(&rows), vec![key.as_str()], "still one row");
    assert_eq!(*by_key(&rows, &key), with_origin(&before, tmux_background("ttys012", "vellis-1", X_ID, 4201)), "tied by its session id");

    // `claude agents` のペインでも同じ。
    let mut view = World::new();
    view.background(X_PID, X_ID, X_NAME, X_CWD, BackgroundState::Blocked);
    view.sessions[0].pid = None;
    view.pane(4301, "vellis-2", X_NAME);
    view.client(5301, 4301, &["claude", "agents"], "ttys013", X_CWD);
    let rows = view.rows();
    assert_eq!(keys(&rows), vec![key.as_str()], "no `agent view` row: the pane is attached to the session");
    assert_eq!(rows[0].origin, tmux_background_view("ttys013", "vellis-2", X_ID, 4301));
}

#[test]
fn ac109_1_a_press_on_the_attached_row_goes_to_the_clients_pane_like_any_tmux_row() {
    let w = world_with_a_client_in_vellis_1(&["claude", "attach", X_ID]);
    let rows = w.rows();
    let row = by_key(&rows, X_KEY);
    assert_eq!(
        open_plan(row, &w.sessions),
        Some(PanelOpenPlan::TmuxPane { tty: "ttys012".into() }),
        "the tmux session is opened at the pane of the client (found by its tty), never a new attach"
    );
    let plain = with_origin(row, Origin::Tmux { tty: Some("ttys012".into()), session: Some("vellis-1".into()) });
    assert_eq!(open_plan(row, &w.sessions), open_plan(&plain, &w.sessions), "the same plan as a row that runs in that pane itself");
    assert_eq!(open_plan(row, &[]), Some(PanelOpenPlan::TmuxPane { tty: "ttys012".into() }), "the agents list is not needed for it");
    let no_tty = with_origin(row, Origin::TmuxBackground { tty: None, session: "vellis-1".into(), background_id: X_ID.into(), pane_pid: 4201, client: PaneClient::Attach });
    assert_eq!(
        open_plan(&no_tty, &w.sessions),
        Some(PanelOpenPlan::Notice { text: AGENT_PANE_NOT_FOUND_MESSAGE.to_string() }),
        "without a tty: the fixed line of a tmux row"
    );
}

// ---------------------------------------------------------------------------
// AC-109-2 `claude agents`(agent view)のペイン
// ---------------------------------------------------------------------------

const A_NAME: &str = "Reply with the single word OK and then stop.";
const B_NAME: &str = "Reply with a haiku about tmux";
const C_NAME: &str = "開発ルール更新のPRマージを確かめる長い名前のテスト";
const C_PID: i32 = 331;
const C_KEY: &str = "pid:331";
const C_ID: &str = "a1b2c3d4";
const VIEW_KEY: &str = "pid:5401";
const PROJ: &str = "/Users/someone/work/proj";

/// Background のセッション A(X の pid と id)・B(Y の pid と id)・C と、tmux の中で直接動く対話のセッション(6101)。
/// vellis-1 のペイン(4201)の下で `claude agents`(5401・ttys014)が動き、そのペインのタイトルが `title`。
fn agent_view_world(argv: &[&str], title: &str) -> World {
    let mut w = World::new();
    w.background(X_PID, X_ID, A_NAME, PROJ, BackgroundState::Done);
    w.background(Y_PID, Y_ID, B_NAME, PROJ, BackgroundState::Working);
    w.background(C_PID, C_ID, C_NAME, X_CWD, BackgroundState::Blocked);
    w.pane(4401, "vellis-dev-loop", "✳ direct work");
    w.interactive(6101, 4401, "direct work", PROJ, "ttys031");
    w.pane(4201, "vellis-1", title);
    w.client(5401, 4201, argv, "ttys014", PROJ);
    w
}

fn agent_view_row() -> AgentRow {
    AgentRow {
        key: VIEW_KEY.to_string(),
        kind: "claude",
        origin: Origin::Tmux { tty: Some("ttys014".to_string()), session: Some("vellis-1".to_string()) },
        status: RowStatus::NoState,
        display: display(&RowStatus::NoState),
        name: AGENT_VIEW_NAME.to_string(),
        cwd: Some("~/work/proj".to_string()),
        session_id: None,
        pid: Some(5401),
        started_at_ms: None,
        changed_at_ms: NOW,
        msg: None,
        children: Vec::new(),
        active_children: 0,
        usage: None,
        root: None,
    }
}

#[test]
fn ac109_2_a_pane_title_that_names_exactly_one_background_session_ties_claude_agents_to_it() {
    let cases = [
        // タイトル= 名前を切り詰めて `…` を付けたもの(周回0 の 3 の実例 2 つ)。
        ("Reply with the…", X_KEY, X_ID),
        ("開発ルール更新のPRマージ…", C_KEY, C_ID),
        // `…` の前の空白は取る。
        ("Reply with the …", X_KEY, X_ID),
        // 切り詰めの無いタイトル= 名前と等しい。
        (B_NAME, Y_KEY, Y_ID),
        (A_NAME, X_KEY, X_ID),
        // 前後の空白は取る。
        ("  Reply with a haiku about tmux  ", Y_KEY, Y_ID),
        ("\tReply with a…  ", Y_KEY, Y_ID),
    ];
    for (title, key, id) in cases {
        let w = agent_view_world(&["claude", "agents"], title);
        let merged = w.merged();
        let before = by_key(&merged, key).clone();
        let rows = w.attach(merged.clone());
        assert_eq!(rows.len(), merged.len(), "{title:?}: the pane becomes the session's row, so no row is added: {:?}", keys(&rows));
        assert_eq!(
            *by_key(&rows, key),
            with_origin(&before, tmux_background_view("ttys014", "vellis-1", id, 4201)),
            "{title:?}: the same as with `claude attach <id>` — the session's row, in the pane's tmux session"
        );
        for other in [X_KEY, Y_KEY, C_KEY].into_iter().filter(|k| *k != key) {
            assert_eq!(by_key(&rows, other).origin, Origin::BackgroundOutsideTmux { tty: None }, "{title:?}: {other} is attached from no pane");
        }
        assert!(rows.iter().all(|r| r.name != AGENT_VIEW_NAME), "{title:?}: no `agent view` row");
    }
}

#[test]
fn ac109_2_a_pane_title_that_singles_out_no_session_makes_an_agent_view_row_and_leaves_the_background_rows() {
    let titles = [
        // 一覧の画面(`claude agents` で終わる)。
        "1 awaiting input · claude agents",
        "claude agents",
        "3 working · 1 awaiting input · claude agents",
        // 空。
        "",
        "   ",
        // 0 件。
        "Something else…",
        "Something else",
        "Reply with a haiku",
        "reply with the…",
        // 2 件以上(A と B のどちらも `Reply with` で始まる)。
        "Reply with…",
        "Reply…",
        // 対話のセッションの名前にしか当たらない(Background ではない)。
        "direct work",
        "✳ direct work",
        "direct…",
    ];
    for title in titles {
        let w = agent_view_world(&["claude", "agents"], title);
        let merged = w.merged();
        let rows = w.attach(merged.clone());
        assert_eq!(rows.len(), merged.len() + 1, "{title:?}: one row is added for the pane: {:?}", keys(&rows));
        assert_eq!(*by_key(&rows, VIEW_KEY), agent_view_row(), "{title:?}: the pane's row is `agent view`");
        for key in [X_KEY, Y_KEY, C_KEY] {
            let before = by_key(&merged, key);
            assert_eq!(
                *by_key(&rows, key),
                with_origin(before, Origin::BackgroundOutsideTmux { tty: None }),
                "{title:?}: {key} stays a Background row (attached from no pane that can be told)"
            );
        }
        assert_eq!(by_key(&rows, "pid:6101"), by_key(&merged, "pid:6101"), "{title:?}: the session that runs in tmux itself is as it was");
    }
}

#[test]
fn ac109_2_a_leading_status_mark_on_the_pane_title_is_not_part_of_the_name() {
    // tmux の中で直接動く Claude Code のタイトルは `✳ <名前>`(周回0)。作業中は頭の印が点字の回転(`⠂`・`⠐` …)になる。
    // 付いている側のタイトルにも版や状態で印が付きうるので、頭の 1 文字の印とその後の空白は取ってから比べる(判断の記録)。
    let tied = [
        ("✳ Reply with a haiku about tmux", Y_KEY, Y_ID),
        ("✳ Reply with the…", X_KEY, X_ID),
        ("⠂ Reply with the…", X_KEY, X_ID),
        ("⠐ 開発ルール更新のPRマージ…", C_KEY, C_ID),
        ("  ✳  Reply with a haiku about tmux ", Y_KEY, Y_ID),
    ];
    for (title, key, id) in tied {
        let w = agent_view_world(&["claude", "agents"], title);
        let merged = w.merged();
        let before = by_key(&merged, key).clone();
        let rows = w.attach(merged.clone());
        assert_eq!(rows.len(), merged.len(), "{title:?}: no row is added: {:?}", keys(&rows));
        assert_eq!(*by_key(&rows, key), with_origin(&before, tmux_background_view("ttys014", "vellis-1", id, 4201)), "{title:?}: the mark is not part of the name");
    }
    // 印を取っても 1 つに決まらないものは、今までどおり `agent view`。
    for title in ["✳ Reply with…", "✳ claude agents", "⠂ 1 awaiting input · claude agents", "✳ direct work", "✳ "] {
        let w = agent_view_world(&["claude", "agents"], title);
        let merged = w.merged();
        let rows = w.attach(merged.clone());
        assert_eq!(rows.len(), merged.len() + 1, "{title:?}: one row is added for the pane: {:?}", keys(&rows));
        assert_eq!(*by_key(&rows, VIEW_KEY), agent_view_row(), "{title:?}: the pane's row is `agent view`");
        for key in [X_KEY, Y_KEY, C_KEY] {
            assert_eq!(by_key(&rows, key).origin, Origin::BackgroundOutsideTmux { tty: None }, "{title:?}: {key} is tied to no pane");
        }
    }
}

#[test]
fn ac109_2_the_agent_view_row_has_no_state_and_opens_its_tmux_session_like_any_tmux_row() {
    assert_eq!(AGENT_VIEW_NAME, "agent view");
    let w = agent_view_world(&["claude", "agents"], "1 awaiting input · claude agents");
    let rows = w.rows();
    let view = by_key(&rows, VIEW_KEY);
    assert_eq!(view.name, "agent view");
    assert_eq!(view.kind, "claude");

    // 状態なし: 記号も文字も出さない。待ちにも作業中にも数えない。
    assert_eq!(view.status, RowStatus::NoState);
    assert_eq!(serde_json::to_value(&view.status).unwrap(), json!({ "kind": "no_state" }));
    assert_eq!(display(&RowStatus::NoState), StatusDisplay { symbol: "", label: "", detail: None });
    assert_eq!(view.display, display(&RowStatus::NoState));
    assert_eq!(waiting_count([view].into_iter()), 0, "an agent view is never counted as waiting");
    assert!(rank(&RowStatus::NoState) >= rank(&RowStatus::Idle), "… and never sorts above a row that has a state to tell");

    // 場所= `tmux: vellis-1`(ふつうの tmux の行の形。Background の印は無い)。
    assert_eq!(origin_json(&view.origin), json!({ "place": "tmux", "tty": "ttys014", "session": "vellis-1" }));
    assert_eq!(view.origin.place_kind(), PlaceKind::Tmux);

    // 押すとその tmux のタブ(クライアントのいるペイン)。
    assert_eq!(open_plan(view, &w.sessions), Some(PanelOpenPlan::TmuxPane { tty: "ttys014".into() }));

    // ペインごとに 1 行。
    let mut two = agent_view_world(&["claude", "agents"], "claude agents");
    two.pane(4501, "vellis-2", "");
    two.client(5501, 4501, &["claude", "agents"], "ttys015", X_CWD);
    let rows = two.rows();
    assert_eq!(*by_key(&rows, VIEW_KEY), agent_view_row());
    let second = by_key(&rows, "pid:5501");
    assert_eq!(second.name, AGENT_VIEW_NAME);
    assert_eq!(second.origin, Origin::Tmux { tty: Some("ttys015".into()), session: Some("vellis-2".into()) });
    assert_eq!(second.cwd.as_deref(), Some("~/ffn/works/product-vellis"), "its folder is the cwd of its own process");
    assert_eq!(rows.iter().filter(|r| r.name == AGENT_VIEW_NAME).count(), 2);
}

#[test]
fn ac109_2_the_agent_view_row_belongs_to_the_root_its_folder_is_under() {
    // フォルダは Codex の行と同じ取り方(プロセスの cwd)。root はほかの行と同じ決まり(フォルダが root の下)。
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path().canonicalize().unwrap();
    let (proj, other) = (base.join("proj"), base.join("other"));
    std::fs::create_dir_all(proj.join("src")).unwrap();
    std::fs::create_dir_all(&other).unwrap();
    let cwd = proj.join("src").to_string_lossy().into_owned();
    let proj_s = proj.to_string_lossy().into_owned();

    let mut w = World::new();
    w.pane(4201, "vellis-1", "1 awaiting input · claude agents");
    w.client(5401, 4201, &["claude", "agents"], "ttys014", &cwd);
    let mut rows = w.rows();
    assert_eq!(keys(&rows), vec![VIEW_KEY]);
    assert_eq!(rows[0].cwd.as_deref(), Some(cwd.as_str()), "the cwd of the `claude agents` process (outside the home: written as it is)");

    attach_roots(&mut rows, Some(HOME), &mut |at: &str| at.starts_with(proj_s.as_str()).then(|| proj_s.clone()));
    assert_eq!(rows[0].root, Some(RowRoot { path: proj_s.clone(), display_path: proj_s.clone() }), "the root comes from its folder, as for any row");

    let snapshot = snapshot_of(rows);
    assert_eq!(keys(&panel_rows(&snapshot, &proj, HOME)), vec![VIEW_KEY], "the window of that root lists it");
    assert!(panel_rows(&snapshot, &other, HOME).is_empty(), "another root's window does not");
    assert_eq!(
        plan_for_key(&panel_rows(&snapshot, &proj, HOME), VIEW_KEY, &[]),
        Some(PanelOpenPlan::TmuxPane { tty: "ttys014".into() }),
        "a press finds it by its key and opens its tmux session"
    );
}

#[test]
fn ac109_2_claude_agents_json_is_not_a_client() {
    // 一覧を読む呼び出し(Vellis 自身・道具)。タイトルが Background の名前に当たっていても、行を作らず、結びもしない。
    let calls: [&[&str]; 4] = [
        &["claude", "agents", "--json"],
        &["/Users/someone/.local/bin/claude", "agents", "--json"],
        &["claude", "agents", "--json", "--all"],
        &["claude", "agents", "--all", "--json"],
    ];
    for argv in calls {
        for title in ["1 awaiting input · claude agents", B_NAME, ""] {
            let w = agent_view_world(argv, title);
            let merged = w.merged();
            let rows = w.attach(merged.clone());
            assert_eq!(rows.len(), merged.len(), "{argv:?} / {title:?}: no row for the pane of a call that only reads the list: {:?}", keys(&rows));
            assert!(rows.iter().all(|r| r.name != AGENT_VIEW_NAME), "{argv:?} / {title:?}: no `agent view` row");
            for key in [X_KEY, Y_KEY, C_KEY] {
                assert_eq!(by_key(&rows, key).origin, Origin::BackgroundOutsideTmux { tty: None }, "{argv:?} / {title:?}: {key} is tied to nothing");
            }
        }
    }
}

#[test]
fn ac109_2_claude_agents_with_an_absolute_argv0_is_picked_up_too() {
    let argv: &[&str] = &["/Users/someone/.local/bin/claude", "agents"];
    // 付いている先が決まる。
    let tied = agent_view_world(argv, "Reply with the…");
    let rows = tied.rows();
    assert_eq!(by_key(&rows, X_KEY).origin, tmux_background_view("ttys014", "vellis-1", X_ID, 4201));
    assert!(rows.iter().all(|r| r.name != AGENT_VIEW_NAME));
    // 決まらない。
    let list = agent_view_world(argv, "1 awaiting input · claude agents");
    assert_eq!(*by_key(&list.rows(), VIEW_KEY), agent_view_row());
    // tmux の外の `claude agents` は行にしない(ペインの行ではない)。
    let mut outside = World::new();
    outside.background(X_PID, X_ID, A_NAME, PROJ, BackgroundState::Done);
    outside.pane(4201, "vellis-1", "Reply with the…");
    outside.process(800, 1, "zsh", &["-zsh"]);
    outside.client(5401, 800, argv, "ttys040", PROJ);
    let rows = outside.rows();
    assert_eq!(keys(&rows), vec![X_KEY], "a `claude agents` outside tmux is no row");
    assert_eq!(rows[0].origin, Origin::BackgroundOutsideTmux { tty: None }, "… and ties nothing, whatever the title of some pane");
}

fn tmux_path() -> PathBuf {
    TMUX_FALLBACK_PATHS
        .iter()
        .map(PathBuf::from)
        .find(|p| p.is_file())
        .expect("tmux is installed at /opt/homebrew/bin/tmux or /usr/local/bin/tmux on this Mac and the CI runner")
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

/// 試験用のサーバー(`-L req109a-<pid>-<名前> -f /dev/null`)。シェルは偽のシェル(PATH=偽の bin:/usr/bin:/bin・HOME=一時のフォルダ)で、
/// `claude` は「動いたフォルダと受けた引数を 1 行ずつ `runs/` の新しいファイルに書いて眠る」だけの台本(本物の claude には届かない)。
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
        let (bin, runs, home) = (base.join("bin"), base.join("runs"), base.join("home"));
        for d in [&bin, &runs, &home] {
            std::fs::create_dir_all(d).unwrap();
        }
        let template = sh_quote(&runs.join("run.XXXXXX").to_string_lossy());
        write_script(
            &bin.join("claude"),
            &format!("#!/bin/sh\nf=$(/usr/bin/mktemp {template}) || exit 1\nprintf '%s\\n' \"$PWD\" \"$@\" > \"$f\"\nexec /bin/sleep 600\n"),
        );
        let path = sh_quote(&format!("{}:/usr/bin:/bin", bin.display()));
        let home_q = sh_quote(&home.to_string_lossy());
        let shell = base.join("fake-shell");
        write_script(
            &shell,
            &format!(
                "#!/bin/sh\nif [ \"$1\" = \"-c\" ]; then exec /usr/bin/env -i PATH={path} HOME={home_q} TERM=\"${{TERM:-xterm-256color}}\" /bin/sh -c \"$2\"; fi\n\
                 exec /usr/bin/env -i PATH={path} HOME={home_q} TERM=\"${{TERM:-xterm-256color}}\" PS1='$ ' /bin/sh -i\n"
            ),
        );
        let socket = format!("req109a-{}-{}", std::process::id(), name);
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

    /// 偽の claude が動いた回ごとの(フォルダ, 引数 …)。書き終わっていない回(空のファイル)は入れない。
    fn runs(&self) -> Vec<Vec<String>> {
        let Ok(entries) = std::fs::read_dir(self.base().join("runs")) else { return Vec::new() };
        let mut runs: Vec<Vec<String>> = entries
            .flatten()
            .filter_map(|entry| std::fs::read_to_string(entry.path()).ok())
            .map(|text| text.lines().map(str::to_string).collect::<Vec<_>>())
            .filter(|lines| !lines.is_empty())
            .collect();
        runs.sort();
        runs
    }

    fn session_names(&self) -> BTreeSet<String> {
        self.client.list_sessions().expect("list-sessions").into_iter().map(|s| s.name).collect()
    }

    fn pane_pid(&self, session_id: &str) -> i32 {
        self.raw(&["display-message", "-p", "-t", session_id, "#{pane_pid}"]).parse().expect("a pane pid")
    }
}

impl Drop for FakeTmux {
    fn drop(&mut self) {
        let _ = self.client.kill_server();
        assert!(self.socket.starts_with("req109a-") && self.socket != "default");
        let uid = unsafe { libc::getuid() };
        let base = std::env::var_os("TMUX_TMPDIR").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/tmp"));
        let _ = std::fs::remove_file(base.join(format!("tmux-{uid}")).join(&self.socket));
        if let Ok(private) = Path::new("/private/tmp").join(format!("tmux-{uid}")).join(&self.socket).canonicalize() {
            let _ = std::fs::remove_file(private);
        }
    }
}

#[test]
fn ac109_2_the_panes_are_read_with_their_session_names_and_titles_on_a_real_server() {
    let server = FakeTmux::start("titles");
    let root = server.base().join("root");
    std::fs::create_dir_all(&root).unwrap();
    // 名前に空白のあるセッション・切り詰めたタイトル(`…`)・一覧のタイトル(空白と `·`)・切り詰めの無い長いタイトル。
    let long_title = "Check that the release notes of every package mention the migration steps in full";
    let cases = [("vellis 1", "開発ルール更新のPRマージ…"), ("vellis-2", "1 awaiting input · claude agents"), ("vellis-3", long_title)];
    let mut expected: HashMap<i32, TmuxPaneTitle> = HashMap::new();
    for (name, title) in cases {
        let id = server.client.new_session(name, &root).expect("new-session");
        server.raw(&["select-pane", "-t", &id, "-T", title]);
        assert_eq!(server.raw(&["display-message", "-p", "-t", &id, "#{session_name}|#{pane_title}"]), format!("{name}|{title}"), "test setup");
        expected.insert(server.pane_pid(&id), TmuxPaneTitle { session_name: name.to_string(), title: title.to_string() });
    }

    let panes = server.client.list_pane_titles().expect("list_pane_titles");
    for (pid, pane) in &expected {
        assert_eq!(panes.get(pid), Some(pane), "pane pid {pid}: its session's name and its title, whole (spaces kept, nothing cut): {panes:?}");
    }
    assert_eq!(panes.len(), expected.len() + 1, "every pane of the server (the 3 above and the boot session's): {panes:?}");
    let boot = panes.iter().find(|(pid, _)| !expected.contains_key(*pid)).map(|(_, pane)| pane).unwrap();
    assert_eq!(boot.session_name, "boot");

    // サーバーの無いソケット → 空(誤りにしない)。
    let nobody = TmuxClient::new(tmux_path(), Some(format!("req109a-{}-nobody", std::process::id())));
    assert_eq!(nobody.list_pane_titles(), Ok(HashMap::new()));
}

// ---------------------------------------------------------------------------
// AC-109-3 どのペインからも付いていない Background の行(データの側)
// ---------------------------------------------------------------------------

#[test]
fn ac109_3_a_background_session_no_pane_is_attached_to_carries_the_outside_tmux_mark() {
    // tmux のペインが 1 つも無い(tmux のサーバーが無い= 読めて 0 個。tmux が無い・読めないときは code-review 指摘1 の
    // `cr1_…` で別に見る)。
    let mut no_tmux = World::default();
    no_tmux.process(DAEMON, 1, CLAUDE_COMM, &["claude", "daemon", "run"]);
    no_tmux.background(X_PID, X_ID, X_NAME, X_CWD, BackgroundState::Done);
    // ペインはあるが、シェルが動いているだけ。
    let mut shells_only = World::new();
    shells_only.background(X_PID, X_ID, X_NAME, X_CWD, BackgroundState::Done);
    shells_only.pane(4201, "vellis-1", X_NAME);
    shells_only.pane(4301, "vellis-2", "");
    // ペインの中で直接動く Claude Code がいるだけ(付く側ではない)。タイトルが Background の名前でも結ばない。
    let mut direct_only = World::new();
    direct_only.background(X_PID, X_ID, X_NAME, X_CWD, BackgroundState::Done);
    direct_only.pane(4401, "vellis-dev-loop", X_NAME);
    direct_only.interactive(6101, 4401, "direct work", X_CWD, "ttys031");

    for (what, w) in [("no tmux server", no_tmux), ("shells only", shells_only), ("a session that runs in a pane itself", direct_only)] {
        let merged = w.merged();
        let before = by_key(&merged, X_KEY).clone();
        assert_eq!(before.origin, Origin::Background { tty: None }, "{what}: test setup");
        let rows = w.attach(merged.clone());
        assert_eq!(rows.len(), merged.len(), "{what}: no row is added or dropped: {:?}", keys(&rows));
        let row = by_key(&rows, X_KEY);
        assert_eq!(*row, with_origin(&before, Origin::BackgroundOutsideTmux { tty: None }), "{what}: only the mark is added to the row");
        // 場所の欄の文字は `Background` のまま(組も Background)。印は別の項目。
        assert_eq!(row.origin.place_kind(), PlaceKind::Background, "{what}");
        assert_eq!(row.origin.place_kind().title(), "Background", "{what}");
        assert_eq!(origin_json(&row.origin), json!({ "place": "background", "tty": null, "outside_tmux": true }), "{what}");
    }

    // 行が tty を持っていれば、そのまま持つ。
    let mut with_tty = World::new();
    with_tty.background(X_PID, X_ID, X_NAME, X_CWD, BackgroundState::Done);
    with_tty.ttys.insert(X_PID, "ttys099".to_string());
    let rows = with_tty.rows();
    assert_eq!(rows[0].origin, Origin::BackgroundOutsideTmux { tty: Some("ttys099".into()) });
    assert_eq!(rows[0].origin.tty(), Some("ttys099"));
    assert_eq!(origin_json(&rows[0].origin), json!({ "place": "background", "tty": "ttys099", "outside_tmux": true }));
}

#[test]
fn ac109_3_no_other_row_carries_the_mark() {
    // X は vellis-1 のペインから付いている・Y はどこからも付いていない・vellis-2 のペインは一覧の画面の agent view・
    // vellis-dev-loop では Claude Code が直接動く。
    let mut w = World::new();
    w.background(X_PID, X_ID, X_NAME, X_CWD, BackgroundState::Working);
    w.background(Y_PID, Y_ID, "nightly", X_CWD, BackgroundState::Done);
    w.pane(4201, "vellis-1", "");
    w.client(5201, 4201, &["claude", "attach", X_ID], "ttys012", X_CWD);
    w.pane(4301, "vellis-2", "1 awaiting input · claude agents");
    w.client(5401, 4301, &["claude", "agents"], "ttys014", X_CWD);
    w.pane(4401, "vellis-dev-loop", "✳ direct work");
    w.interactive(6101, 4401, "direct work", X_CWD, "ttys031");
    let mut input = w.merged();
    input.extend([
        row("pid:7101", "codex", Origin::Tmux { tty: Some("ttys050".into()), session: Some("vellis-merge-loop".into()) }, RowStatus::Working(None), Some(7101)),
        row(
            "terminal:7",
            "claude",
            Origin::Vellis { session_id: 7, label: "main".into(), root_name: "product-vellis".into(), tab_title: "Terminal".into() },
            RowStatus::Idle,
            Some(7201),
        ),
        row("pid:7301", "claude", Origin::App { name: "iTerm".into(), tty: Some("ttys060".into()) }, RowStatus::Idle, Some(7301)),
        row("pid:7401", "claude", Origin::Other { tty: None }, RowStatus::Unknown(None), Some(7401)),
    ]);
    let rows = w.attach(input);

    assert_eq!(origin_json(&by_key(&rows, Y_KEY).origin)["outside_tmux"], json!(true), "the one row no pane is attached to");
    for row in rows.iter().filter(|r| r.key != Y_KEY) {
        let value = origin_json(&row.origin);
        assert!(value.get("outside_tmux").is_none(), "{}: no mark on a row that is attached, runs in tmux or runs elsewhere: {value}", row.key);
    }
    assert_eq!(rows.len(), 8, "X, Y, the agent view, the direct session and the 4 others: {:?}", keys(&rows));

    // ほかの行の JSON の形は今のまま(リモートの Background の行=要件108 は `Origin::Background` のまま: 印のキーは無い)。
    assert_eq!(origin_json(&Origin::Background { tty: None }), json!({ "place": "background", "tty": null }));
    assert_eq!(origin_json(&Origin::Background { tty: Some("ttys001".into()) }), json!({ "place": "background", "tty": "ttys001" }));
    assert_eq!(
        origin_json(&Origin::Tmux { tty: Some("ttys031".into()), session: Some("vellis-dev-loop".into()) }),
        json!({ "place": "tmux", "tty": "ttys031", "session": "vellis-dev-loop" })
    );
    assert_eq!(origin_json(&Origin::Tmux { tty: None, session: None }), json!({ "place": "tmux", "tty": null }));
}

// ---------------------------------------------------------------------------
// AC-109-4 付いていない Background の行を押したとき(Rust の側)
// ---------------------------------------------------------------------------

fn listed(pid: i32, id: &str, name: &str, cwd: &Path) -> ClaudeSession {
    ClaudeSession {
        id: Some(id.to_string()),
        session_id: Some(format!("{id}-0000-4000-8000-000000000000")),
        pid: Some(pid),
        cwd: Some(cwd.to_string_lossy().into_owned()),
        kind: Some(SessionKind::Background),
        name: Some(name.to_string()),
        state: Some(BackgroundState::Done),
        ..Default::default()
    }
}

#[test]
fn ac109_4_the_plan_of_a_row_outside_tmux_is_the_attach_of_its_listed_id() {
    let mut w = World::new();
    w.background(Y_PID, Y_ID, "nightly", X_CWD, BackgroundState::Done);
    let rows = w.rows();
    let outside = by_key(&rows, Y_KEY);
    assert_eq!(outside.origin, Origin::BackgroundOutsideTmux { tty: None });
    assert_eq!(
        open_plan(outside, &w.sessions),
        Some(PanelOpenPlan::Attach { id: Y_ID.into(), name: "nightly".into() }),
        "the id is the one `claude agents --json` gave for the row's session"
    );
    assert_eq!(plan_for_key(&rows, Y_KEY, &w.sessions), open_plan(outside, &w.sessions), "the row is found by its key");
    // 一覧に無い → 何もしない。
    assert_eq!(open_plan(outside, &[]), None, "a session that is not in the list any more is not attached");
    // 形の確かめ(要件102 契約8 の 4)を通らない id → 何もしない。
    for bad in ["7c1d'; rm -rf ~", "-7c1d22aa", "7c1d 22aa", ""] {
        let lying = vec![ClaudeSession { id: Some(bad.to_string()), ..w.sessions[0].clone() }];
        assert_eq!(open_plan(outside, &lying), None, "{bad:?}: an id of another shape never becomes an attach");
    }
}

#[test]
fn ac109_4_pressing_an_unattached_background_row_runs_claude_attach_in_a_new_tmux_session_of_the_root() {
    let server = FakeTmux::start("attach");
    let root = server.base().join("product-vellis");
    std::fs::create_dir_all(&root).unwrap();
    let sessions = vec![listed(Y_PID, Y_ID, "nightly", &root)];

    // 要件113 で改めた(2026-12-14・区分=仕様の変更に合わせる。根拠= req-113.md 起案時判断 (h)・契約2・AC-113-2): Background に tmux で
    // 付くときの tmux の名前は、その Background の名前(`claude agents --json` の name)から作る。
    // 前の期待= root のフォルダ名 `product-vellis`。後の期待= Background の名前 `nightly`。
    let (id, name) = attach_background_in_tmux(&server.client, &root, Y_ID, &sessions).expect("a listed background id is attached in tmux");
    assert_eq!(name, "nightly", "the background session's name (要件113 契約2)");
    assert!(id.starts_with('$'), "the new session's id: {id}");
    assert_eq!(
        server.raw(&["display-message", "-p", "-t", &id, "#{session_name}|#{session_path}"]),
        format!("nightly|{}", root.display()),
        "the session is made in the root itself"
    );
    assert_eq!(server.session_names(), ["boot", "nightly"].into_iter().map(str::to_string).collect::<BTreeSet<_>>(), "one new session");
    assert!(wait_until(WAIT, || server.runs().iter().any(|run| run.len() >= 3)), "`claude attach <id>` and Enter were typed (the fake claude ran)");
    assert_eq!(
        server.runs(),
        vec![s(&[&root.to_string_lossy(), "attach", Y_ID])],
        "claude ran once, in the root, with `attach <id>` only (one word each)"
    );
}

#[test]
fn ac109_4_the_new_sessions_name_is_the_default_of_req95_cleaned_and_numbered() {
    let server = FakeTmux::start("names");
    let root = server.base().join("my.proj v2");
    std::fs::create_dir_all(&root).unwrap();
    // 要件113 で改めた(2026-12-14・区分=仕様の変更に合わせる。根拠= req-113.md 起案時判断 (h)・契約2・AC-113-2): Background に tmux で
    // 付くときの tmux の名前は、その Background の名前(`claude agents --json` の name)から作る。
    // 既定の名前(root のフォルダ名)は、Background に名前が無いときだけになった。前= 名前 "one"・"two"・"three" の Background で既定の名前。
    // 後= 名前の無い Background で既定の名前(期待の名前は変えない。名前のある Background の期待は acceptance_req113a.rs)。
    let unnamed = |pid: i32, id: &str| ClaudeSession { name: None, ..listed(pid, id, "", &root) };
    let sessions = vec![unnamed(X_PID, X_ID), unnamed(Y_PID, Y_ID), unnamed(C_PID, C_ID)];
    let clean = sanitize_tmux_session_name("my.proj v2").expect("a usable name");
    assert_eq!(clean, "my-proj-v2", "test setup: 要件95 契約5 の 2");

    let (_, first) = attach_background_in_tmux(&server.client, &root, X_ID, &sessions).expect("first");
    assert_eq!(first, clean, "the folder's name, cleaned by 要件95's rules");
    let (_, second) = attach_background_in_tmux(&server.client, &root, Y_ID, &sessions).expect("second");
    assert_eq!(second, format!("{clean}-2"), "the name is taken: -2");
    // ほかで作られたセッションの名前も数える。
    server.client.new_session(&format!("{clean}-3"), &root).expect("new-session");
    let taken = [clean.clone(), format!("{clean}-2"), format!("{clean}-3"), "boot".to_string()];
    let taken: Vec<&str> = taken.iter().map(String::as_str).collect();
    let (_, third) = attach_background_in_tmux(&server.client, &root, C_ID, &sessions).expect("third");
    assert_eq!(third, format!("{clean}-4"), "the first free number");
    assert_eq!(third, default_tmux_session_name("my.proj v2", &taken), "the same function as the name field's default (要件95 契約5 の 1)");

    assert!(wait_until(WAIT, || server.runs().iter().filter(|run| run.len() >= 3).count() == 3), "claude ran in each of the 3 sessions: {:?}", server.runs());
    let root_s = root.to_string_lossy().into_owned();
    let mut expected = vec![s(&[&root_s, "attach", X_ID]), s(&[&root_s, "attach", Y_ID]), s(&[&root_s, "attach", C_ID])];
    expected.sort();
    assert_eq!(server.runs(), expected, "each in the root, each with its own id");
}

#[test]
fn ac109_4_an_id_of_another_shape_or_not_in_the_agents_list_starts_nothing() {
    let server = FakeTmux::start("refuse");
    let root = server.base().join("product-vellis");
    std::fs::create_dir_all(&root).unwrap();
    let sessions = vec![listed(Y_PID, Y_ID, "nightly", &root)];
    let before = server.session_names();

    // 形の確かめ(要件102 契約8 の 4: 英数字と - _ だけ・64 文字以下・先頭は英数字)を通らない id。一覧がその id を出していても起動しない。
    let long = "a".repeat(65);
    for bad in ["", " ", "-7c1d22aa", "7c1d 22aa", "7c1d22aa; touch pwned", "$(touch pwned)", "`touch pwned`", "7c1d'22aa", "../7c1d22aa", "7c1d22aa\n", long.as_str()] {
        let lying = vec![ClaudeSession { id: Some(bad.to_string()), ..sessions[0].clone() }];
        assert!(attach_background_in_tmux(&server.client, &root, bad, &lying).is_err(), "{bad:?} is refused");
    }
    // 形は合うが、一覧に無い id。
    assert!(attach_background_in_tmux(&server.client, &root, "deadbeef", &sessions).is_err(), "an id the agents list does not hold is refused");
    assert!(attach_background_in_tmux(&server.client, &root, Y_ID, &[]).is_err(), "an empty list holds no id");
    assert!(attach_background_in_tmux(&server.client, &root, "7c1d22a", &sessions).is_err(), "the whole id only");
    // 一覧にあっても、Background のセッションの id でなければ起動しない。
    let interactive = vec![ClaudeSession { kind: Some(SessionKind::Interactive), ..sessions[0].clone() }];
    assert!(attach_background_in_tmux(&server.client, &root, Y_ID, &interactive).is_err(), "not a background session's id");

    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(server.session_names(), before, "no tmux session was made");
    assert_eq!(server.runs(), Vec::<Vec<String>>::new(), "claude was never started");
    assert!(!root.join("pwned").exists() && !server.base().join("pwned").exists() && !server.base().join("home/pwned").exists(), "nothing was run");
}

#[test]
fn ac109_4_at_the_next_read_the_row_is_the_row_of_the_new_tmux_session() {
    let server = FakeTmux::start("next");
    let root = server.base().join("product-vellis");
    std::fs::create_dir_all(&root).unwrap();
    let root_s = root.to_string_lossy().into_owned();

    // 押す前: どのペインからも付いていない Background の行。
    let mut w = World::new();
    w.background(Y_PID, Y_ID, "nightly", &root_s, BackgroundState::Done);
    let rows = w.rows();
    let before = by_key(&rows, Y_KEY).clone();
    assert_eq!(before.origin, Origin::BackgroundOutsideTmux { tty: None });
    let Some(PanelOpenPlan::Attach { id, .. }) = open_plan(&before, &w.sessions) else {
        panic!("the press plans the attach of the row's id");
    };

    // 押す: root のフォルダの新しい tmux のセッションの中で `claude attach <id>`。
    let (session_id, name) = attach_background_in_tmux(&server.client, &root, &id, &w.sessions).expect("attach in tmux");
    assert!(wait_until(WAIT, || server.runs().iter().any(|run| run.len() >= 3)), "the fake claude ran in the new session");

    // 次の読み: tmux の実際のペインの表と、そのペインの下の `claude attach <id>` のプロセス。
    let panes = server.client.list_pane_titles().expect("list_pane_titles");
    let pane_pid = server.pane_pid(&session_id);
    assert_eq!(panes.get(&pane_pid).map(|pane| pane.session_name.as_str()), Some(name.as_str()), "the new session's pane is read: {panes:?}");
    w.panes = panes;
    w.process(pane_pid, TMUX_SERVER, "sh", &["/bin/sh", "-i"]);
    w.client(5901, pane_pid, &["claude", "attach", Y_ID], "ttys021", &root_s);

    let rows = w.rows();
    assert_eq!(keys(&rows), vec![Y_KEY], "still one row");
    let after = by_key(&rows, Y_KEY);
    assert_eq!(
        *after,
        with_origin(&before, tmux_background("ttys021", &name, Y_ID, pane_pid)),
        "the row is now the row of the new tmux session (the shape of AC-109-1)"
    );
    assert_eq!(open_plan(after, &w.sessions), Some(PanelOpenPlan::TmuxPane { tty: "ttys021".into() }), "a press now opens that tmux session");
}

// ---------------------------------------------------------------------------
// helpers(ソース走査)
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
    let paren = format!("fn {name}(");
    let generic = format!("fn {name}<");
    let start = code.find(&paren).or_else(|| code.find(&generic)).unwrap_or_else(|| panic!("source must define `fn {name}`"));
    let params_open = code[start..].find('(').expect("fn must take parameters") + start;
    let params_close = matching_close(code, params_open);
    let open = code[params_close..].find('{').expect("fn must have a body") + params_close;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
}

/// `fn <name>(` から本体の終わりまで(引数を含む)。
fn fn_whole(code: &str, name: &str) -> String {
    let start = code.find(&format!("fn {name}(")).unwrap_or_else(|| panic!("source must define `fn {name}`"));
    let params_open = code[start..].find('(').unwrap() + start;
    let params_close = matching_close(code, params_open);
    let open = code[params_close..].find('{').expect("fn must have a body") + params_close;
    code[start..=matching_close(code, open)].to_string()
}

const PANEL_COMMANDS_FILE: &str = "src/commands/agent_panel.rs";
const STATE_FILE: &str = "src/agents/state.rs";

#[test]
fn ac109_4_the_open_command_attaches_in_tmux_and_this_mac_never_answers_attach() {
    let code = code_of(PANEL_COMMANDS_FILE);
    let body = fn_body(&code, "agent_panel_open");
    // code-review 指摘2(2026-12-13): 作るのは `BackgroundTmuxAttaches` を通して(同じ id で 2 つ作らない)。中で
    // `attach_background_in_tmux` を呼ぶ(`cr2_…` が振る舞いを固定する)。
    let whole = fn_whole(&code, "agent_panel_open");
    assert!(
        whole.contains("BackgroundTmuxAttaches") && body.contains(".attach("),
        "a Background row attached from no pane is attached inside a new tmux session of the window's root (契約4), through BackgroundTmuxAttaches: {whole}"
    );
    assert!(body.contains("AgentPanelOpen::Tmux"), "… and the page opens that tmux session the way of a tmux row");
    assert!(
        !body.contains("AgentPanelOpen::Attach"),
        "on this Mac a press no longer answers `attach` (no claude-attach tab outside tmux; 起案時判断 (c)): {body}"
    );
    assert!(body.contains("window_root("), "the folder is the window's root, decided in Rust");
    assert!(body.contains(".sessions()"), "the id is checked against the last agents list");
    // ページから渡るのは今までどおり行の key だけ(引数の形は acceptance_req102b.rs・acceptance_req106.rs が固定している)。
    assert_eq!(code.matches("#[tauri::command]").count(), 5, "no command is added for it");
}

// ---------------------------------------------------------------------------
// AC-109-5・契約5〜7 変わらないもの
// ---------------------------------------------------------------------------

#[test]
fn ac109_5_rows_that_run_in_tmux_themselves_and_rows_of_other_places_are_left_as_they_are() {
    // X は vellis-1 から付いている・vellis-2 は一覧の画面の agent view。その横で、tmux の中で直接動く Claude Code(2 つ)と、手で組んだ
    // Codex・Vellis・ほかのアプリ・Other・外の worktree(root を持つ)の行。
    let mut w = World::new();
    w.background(X_PID, X_ID, X_NAME, X_CWD, BackgroundState::Working);
    w.pane(4201, "vellis-1", "");
    w.client(5201, 4201, &["claude", "attach", X_ID], "ttys012", X_CWD);
    w.pane(4301, "vellis-2", "claude agents");
    w.client(5401, 4301, &["claude", "agents"], "ttys014", X_CWD);
    w.pane(4401, "vellis-dev-loop", "✳ direct work");
    w.interactive(6101, 4401, "direct work", X_CWD, "ttys031");
    // タイトルが Background の名前と同じペインで直接動く Claude Code も、付く側ではない。
    w.pane(4501, "vellis-merge-loop", X_NAME);
    w.interactive(6201, 4501, "merge loop", X_CWD, "ttys032");
    let merged = w.merged();
    for (key, tty, session) in [("pid:6101", "ttys031", "vellis-dev-loop"), ("pid:6201", "ttys032", "vellis-merge-loop")] {
        assert_eq!(by_key(&merged, key).origin, Origin::Tmux { tty: Some(tty.into()), session: Some(session.into()) }, "test setup (#963)");
    }
    let mut worktree = row("pid:7501", "claude", Origin::Tmux { tty: Some("ttys070".into()), session: Some("mako".into()) }, RowStatus::Idle, Some(7501));
    worktree.cwd = Some("~/orca/workspaces/product-vellis/mako".to_string());
    worktree.root = Some(RowRoot { path: X_CWD.to_string(), display_path: "~/ffn/works/product-vellis".to_string() });
    let others = vec![
        row("pid:7101", "codex", Origin::Tmux { tty: Some("ttys050".into()), session: Some("vellis-codex".into()) }, RowStatus::Working(None), Some(7101)),
        row("pid:7102", "codex", Origin::Tmux { tty: None, session: None }, RowStatus::Unknown(None), Some(7102)),
        row(
            "terminal:7",
            "claude",
            Origin::Vellis { session_id: 7, label: "main".into(), root_name: "product-vellis".into(), tab_title: "Terminal".into() },
            RowStatus::Done,
            Some(7201),
        ),
        row("pid:7301", "claude", Origin::App { name: "iTerm".into(), tty: Some("ttys060".into()) }, RowStatus::Idle, Some(7301)),
        row("pid:7302", "claude", Origin::App { name: "Claude".into(), tty: None }, RowStatus::Unknown(None), Some(7302)),
        row("pid:7401", "claude", Origin::Other { tty: None }, RowStatus::NeedsPermission, Some(7401)),
        worktree,
    ];
    let mut input = merged.clone();
    input.extend(others.clone());

    let rows = w.attach(input.clone());
    for before in input.iter().filter(|r| r.key != X_KEY) {
        assert_eq!(by_key(&rows, &before.key), before, "{}: unchanged", before.key);
    }
    assert_eq!(rows.len(), input.len() + 1, "only the agent view of vellis-2 is added: {:?}", keys(&rows));
    assert_eq!(rows.iter().filter(|r| r.name == AGENT_VIEW_NAME).count(), 1, "a session that runs in a pane itself never becomes an agent view");
    assert_eq!(by_key(&rows, X_KEY).origin, tmux_background("ttys012", "vellis-1", X_ID, 4201));

    // 付く側のプロセスが 1 つも無ければ、Background でない行は 1 つも変わらず、行も増えない。
    let mut quiet = World::new();
    quiet.pane(4401, "vellis-dev-loop", "✳ direct work");
    quiet.interactive(6101, 4401, "direct work", X_CWD, "ttys031");
    let mut input = quiet.merged();
    input.extend(others);
    assert_eq!(sorted_by_key(quiet.attach(input.clone())), sorted_by_key(input), "nothing to tie: the rows come back as they went in");
}

#[test]
fn ac109_5_the_other_keepers_of_the_background_rows_find_them_in_every_form() {
    // 要件102 の claude-attach のタブ(前から開いている・復元されたタブ)の既読の引き当ては、行の形が変わっても今のまま働く。
    let mut w = World::new();
    w.background(X_PID, X_ID, X_NAME, X_CWD, BackgroundState::Done);
    w.background(Y_PID, Y_ID, "nightly", X_CWD, BackgroundState::Done);
    w.pane(4201, "vellis-1", "");
    w.client(5201, 4201, &["claude", "attach", X_ID], "ttys012", X_CWD);
    let merged = w.merged();
    assert_eq!(background_row_key(&merged, &w.sessions, X_ID), Some(X_KEY.to_string()), "test setup: as read today");
    let rows = w.attach(merged);
    assert!(matches!(by_key(&rows, X_KEY).origin, Origin::TmuxBackground { .. }));
    assert!(matches!(by_key(&rows, Y_KEY).origin, Origin::BackgroundOutsideTmux { .. }));
    assert_eq!(background_row_key(&rows, &w.sessions, X_ID), Some(X_KEY.to_string()), "the row attached from a pane");
    assert_eq!(background_row_key(&rows, &w.sessions, Y_ID), Some(Y_KEY.to_string()), "the row outside tmux");
    assert_eq!(background_row_key(&rows, &w.sessions, "deadbeef"), None);
}

#[test]
fn ac109_5_the_tmux_panel_still_lists_tmux_sessions_only() {
    // 契約5・起案時判断 (f): tmux のパネルは tmux のセッションの一覧だけ。Background のセッション・付いている先の読みには触れない。
    let list = fn_body(&code_of("src/commands/tmux.rs"), "tmux_list");
    let build = fn_body(&code_of("src/tmux/mod.rs"), "build_rows");
    // 要件111 で改めた(2026-12-18・仕様の変更に合わせる。根拠= req-111.md 契約2・3・(b)): tmux のパネルは Sessions のパネルになり、
    // tmux のセッションの行に、そのペインで動くエージェントの行(Agents の窓の一覧の行)を結ぶ。そのため `tmux_list` は Agents の窓の
    // 一覧(`AgentsState`)を読んでよい。付いている先を自分で読むこと(`attach_background_clients(`・`list_pane_titles(`)と、行の作り
    // (`build_rows`)が Background を知らないことは今のまま。前の期待= `tmux_list` の中にも `AgentsState` が無い。
    for (what, body, needles) in [
        ("tmux_list", &list, &["attach_background_clients(", "list_pane_titles(", "TmuxBackground", "BackgroundOutsideTmux", "ClaudeSession"][..]),
        ("build_rows", &build, &["attach_background_clients(", "list_pane_titles(", "TmuxBackground", "BackgroundOutsideTmux", "AgentsState", "ClaudeSession"][..]),
    ] {
        for needle in needles {
            assert!(!body.contains(needle), "{what}: the tmux panel does not reach `{needle}`");
        }
    }
}

#[test]
fn ac109_6_the_agents_list_is_read_without_all() {
    // 契約6: 止まった・終わった Background は出さない(`claude agents --json` に `--all` を付けない)。
    assert_eq!(AGENTS_ARGS, &["agents", "--json"]);
}

#[test]
fn ac109_7_the_snapshot_ties_this_macs_rows_only_and_never_waits_for_tmux() {
    let state = code_of(STATE_FILE);
    let snapshot = fn_body(&state, "snapshot");
    let merge = snapshot.find("merge_rows(").expect("snapshot makes the rows through merge_rows (as before)");
    let tie = snapshot.find("attach_background_clients(").expect("snapshot ties the background sessions to the tmux panes they are attached from (契約1〜3)");
    let roots = snapshot.find("attach_roots(").expect("snapshot gives each row its root (as before)");
    assert!(merge < tie && tie < roots, "the rows are tied before the roots are given (an `agent view` row gets its root like any row)");
    // code-review 指摘1(2026-12-13): 読みは `read_pane_titles(`(中で `.list_pane_titles(`)を通してもよい。
    assert!(
        state.contains(".list_pane_titles(") || state.contains("read_pane_titles("),
        "state.rs reads the titles of this Mac's tmux panes"
    );
    assert!(state.contains(".list_pane_sessions("), "… beside the read of Issue #963, which stays");
    assert!(
        !snapshot.contains("list_pane_titles(") && !snapshot.contains("read_pane_titles("),
        "snapshot holds the lock: it never waits for tmux itself"
    );
    // Agents の窓のリモートのマシンの行(要件94)は結ばない(要件108 契約15。ステージ2 でも変えない=acceptance_req109b.rs の判断の記録 A)。
    // reviewer 差し戻し 8(2026-12-19・期待を変えない整理: 針を広げた): `attach_background_clients_keyed(`・リモートの
    // `tie_background_clients(` も拾う。
    let apply = fn_body(&state, "apply_remote_result");
    for needle in ["attach_background_clients", "tie_background_clients("] {
        assert!(!apply.contains(needle), "the Agents window's rows of a remote machine are not tied (要件108 契約15): `{needle}`");
    }
    // 要件109 ステージ2 で改めた(2026-12-18・区分=仕様の変更に合わせる。根拠= req-109.md 契約8・起案時判断 (c)(d)):
    // 前= 3 つのリモートのファイルのどれも `attach_background_clients(` に届かない・`open_ssh_root_row` は `AgentPanelOpen::Attach` を答える。
    // 後= ssh の root の窓のパネルの読み(`src/agents/remote.rs`・`src/agent_panel/remote.rs`)は Background を結んでよい
    //     (契約8 で契約1〜3 をリモートの行に当てる)。tmux のパネルの読み(`src/tmux/remote.rs`)は今までどおり結ばない(契約5)。
    //     手元の作り方(`attach_background_in_tmux(`)と手元の tmux の読み(`list_pane_titles(`)には、どのリモートのファイルも届かない(今のまま)。
    //     `open_ssh_root_row` は `attach` を答えず、リモートの tmux に作る(acceptance_req109b.rs が振る舞いと配線を見る)。
    for rel in ["src/agents/remote.rs", "src/agent_panel/remote.rs", "src/tmux/remote.rs"] {
        let code = code_of(rel);
        assert!(!code.is_empty(), "{rel} exists");
        for needle in ["attach_background_in_tmux(", "list_pane_titles("] {
            assert!(!code.contains(needle), "{rel}: the remote way does not reach this Mac's `{needle}`");
        }
    }
    assert!(
        !code_of("src/tmux/remote.rs").contains("attach_background_clients("),
        "the tmux panel's remote read does not tie background sessions (契約5)"
    );
    let remote_open = fn_body(&code_of(PANEL_COMMANDS_FILE), "open_ssh_root_row");
    assert!(!remote_open.contains("AgentPanelOpen::Attach"), "an ssh root's window no longer answers `attach` for a Background row (契約8)");
    assert!(!remote_open.contains("attach_background_in_tmux("), "… and never makes a session in this Mac's tmux for it");
}

// ---------------------------------------------------------------------------
// code-review の指摘(2026-12-13・ステージ1 の仕上げ)。契約は冒頭の §5
// ---------------------------------------------------------------------------

fn squash(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace()).collect()
}

/// X・Y が Background。X は vellis-1 のペイン(4201)の `claude attach X` から付き、vellis-2(4301)は一覧の画面の `claude agents`、
/// vellis-dev-loop(4401)では Claude Code が直接動く。
fn busy_world() -> World {
    let mut w = World::new();
    w.background(X_PID, X_ID, X_NAME, X_CWD, BackgroundState::Working);
    w.background(Y_PID, Y_ID, "nightly", X_CWD, BackgroundState::Done);
    w.pane(4201, "vellis-1", "");
    w.client(5201, 4201, &["claude", "attach", X_ID], "ttys012", X_CWD);
    w.pane(4301, "vellis-2", "1 awaiting input · claude agents");
    w.client(5401, 4301, &["claude", "agents"], "ttys014", X_CWD);
    w.pane(4401, "vellis-dev-loop", "✳ direct work");
    w.interactive(6101, 4401, "direct work", X_CWD, "ttys031");
    w
}

// --- 指摘1 ペインが分からないとき ---------------------------------------------

#[test]
fn cr1_while_the_panes_are_unknown_no_row_is_marked_tied_or_added() {
    // 最初の tmux の読みの前・tmux が無い・`list_pane_titles` が失敗した: どのペインから付いているかは分からない。
    // 付いていないと言えないので、Background の行は印なしの `Origin::Background` のまま(押すと付いた tmux のセッションを作り直す誤りを防ぐ)。
    let mut w = busy_world();
    w.panes_unknown = true;
    let merged = w.merged();
    for key in [X_KEY, Y_KEY] {
        assert_eq!(by_key(&merged, key).origin, Origin::Background { tty: None }, "test setup: {key}");
    }
    let rows = w.attach(merged.clone());
    assert_eq!(rows, merged, "the panes are unknown: every row comes back as it went in (no mark, no tie, no `agent view` row)");
    for key in [X_KEY, Y_KEY] {
        let value = origin_json(&by_key(&rows, key).origin);
        assert_eq!(value, json!({ "place": "background", "tty": null }), "{key}: a Background row without the outside-tmux mark");
    }
    // 押せることは今までどおり(一覧の id の attach)。
    assert_eq!(plan_for_key(&rows, Y_KEY, &w.sessions), Some(PanelOpenPlan::Attach { id: Y_ID.into(), name: "nightly".into() }));

    // tmux もサーバーもいない Mac でも同じ。
    let mut bare = World::default();
    bare.process(DAEMON, 1, CLAUDE_COMM, &["claude", "daemon", "run"]);
    bare.background(X_PID, X_ID, X_NAME, X_CWD, BackgroundState::Done);
    bare.panes_unknown = true;
    let merged = bare.merged();
    assert_eq!(bare.attach(merged.clone()), merged, "no tmux: the Background row is left unmarked");
}

#[test]
fn cr1_only_a_read_that_found_no_panes_marks_the_background_rows_outside_tmux() {
    // 読めて 0 個(サーバーが無い)なら、どのペインからも付いていない(契約3 の印)。
    let mut w = World::new();
    w.background(X_PID, X_ID, X_NAME, X_CWD, BackgroundState::Done);
    w.background(Y_PID, Y_ID, "nightly", X_CWD, BackgroundState::Done);
    assert!(w.panes.is_empty() && !w.panes_unknown, "test setup: the read answered, with no pane");
    let rows = w.rows();
    for key in [X_KEY, Y_KEY] {
        assert_eq!(by_key(&rows, key).origin, Origin::BackgroundOutsideTmux { tty: None }, "{key}: known to be attached from no pane");
    }
    // 同じプロセスの表でも、分からなければ印なし。
    w.panes_unknown = true;
    let rows = w.rows();
    for key in [X_KEY, Y_KEY] {
        assert_eq!(by_key(&rows, key).origin, Origin::Background { tty: None }, "{key}: unknown is not \"outside tmux\"");
    }
}

#[test]
fn cr1_the_panes_are_unknown_without_tmux_or_when_tmux_fails_and_empty_without_a_server() {
    // tmux が無い(tmux のパネルが見つけられない)。
    assert_eq!(read_pane_titles(None), None, "no tmux: unknown");

    // tmux が誤りを返す(サーバーが無いのとは別の誤り)。
    let dir = tempfile::tempdir().unwrap();
    let failing_path = dir.path().join("failing-tmux");
    write_script(&failing_path, "#!/bin/sh\necho 'boom: cannot list the panes' >&2\nexit 1\n");
    let failing = TmuxClient::new(failing_path, Some(format!("req109a-{}-cr1-failing", std::process::id())));
    assert!(failing.list_pane_titles().is_err(), "test setup: the read fails");
    assert_eq!(read_pane_titles(Some(&failing)), None, "a failed read: unknown (not \"no panes\")");

    // tmux を起動できない。
    let missing = TmuxClient::new(dir.path().join("no-such-tmux"), Some(format!("req109a-{}-cr1-missing", std::process::id())));
    assert_eq!(read_pane_titles(Some(&missing)), None, "tmux cannot be run: unknown");

    // サーバーが無い: 読めて 0 個。
    let nobody = TmuxClient::new(tmux_path(), Some(format!("req109a-{}-cr1-nobody", std::process::id())));
    assert_eq!(read_pane_titles(Some(&nobody)), Some(HashMap::new()), "no server: read, and no pane");

    // サーバーがある: 読めたペインの全部。
    let server = FakeTmux::start("cr1-read");
    let read = read_pane_titles(Some(&server.client)).expect("a server's panes are read");
    assert_eq!(read, server.client.list_pane_titles().expect("list_pane_titles"), "the same read as list_pane_titles");
    assert_eq!(read.len(), 1, "the boot session's pane: {read:?}");
}

#[test]
fn cr1_the_state_keeps_the_panes_unknown_until_a_read_answers() {
    // state.rs の控え: 最初の読みの前は分からない(None)。読めないときも空にしない。
    let state = code_of(STATE_FILE);
    let flat = squash(&state);
    assert!(state.contains("read_pane_titles("), "state.rs reads the pane titles through read_pane_titles (None without tmux or on a failure)");
    assert!(
        !flat.contains("list_pane_titles().unwrap_or_default()"),
        "a failed read of the pane titles is not taken for \"no panes\""
    );
    assert!(flat.contains("tmux_pane_titles:Option<"), "the kept pane titles are an Option: None before the first read");
}

// --- 指摘2 続けて押しても tmux のセッションは 1 つ ------------------------------

#[test]
fn cr2_a_pane_already_running_claude_attach_for_the_id_is_found_when_pressed() {
    // 仕上げの 2 回目 指摘7(2026-12-14): 答えはセッションの名前だけでなく、そのペイン(押したときに選ぶため)。
    let w = world_with_a_client_in_vellis_1(&["claude", "attach", X_ID]);
    assert_eq!(
        w.attached_to(X_ID),
        Some(AttachedPane { session: "vellis-1".to_string(), tty: Some("ttys012".to_string()), pane_pid: 4201 }),
        "a pane runs `claude attach <id>`: that pane (its terminal and pid) and its tmux session"
    );
    assert_eq!(w.attached_to("deadbeef"), None, "no pane is attached to another id");

    // 2 つのペインから: 行の tmux のセッションと同じ選び方(tmux のセッション名の順で最初)。ペインも行と同じ。
    let mut two = World::new();
    two.background(X_PID, X_ID, X_NAME, X_CWD, BackgroundState::Working);
    two.pane(4201, "beta", "");
    two.client(5201, 4201, &["claude", "attach", X_ID], "ttys012", X_CWD);
    two.pane(4301, "alpha", "");
    two.client(5301, 4301, &["claude", "attach", X_ID], "ttys013", X_CWD);
    let two_rows = two.rows();
    let Origin::TmuxBackground { tty, session, pane_pid, .. } = &by_key(&two_rows, X_KEY).origin else { panic!("test setup") };
    assert_eq!(
        two.attached_to(X_ID),
        Some(AttachedPane { session: session.clone(), tty: tty.clone(), pane_pid: *pane_pid }),
        "the same pane and tmux session as the row's"
    );
    assert_eq!(two.attached_to(X_ID), Some(AttachedPane { session: "alpha".to_string(), tty: Some("ttys013".to_string()), pane_pid: 4301 }));

    // tmux の外の `claude attach <id>` は数えない。
    let mut outside = World::new();
    outside.background(X_PID, X_ID, X_NAME, X_CWD, BackgroundState::Blocked);
    outside.pane(4201, "vellis-1", "");
    outside.process(800, 1, "zsh", &["-zsh"]);
    outside.client(5201, 800, &["claude", "attach", X_ID], "ttys040", X_CWD);
    assert_eq!(outside.attached_to(X_ID), None, "a client outside tmux");

    // ペインが分からなければ見つからない(作る側が決める)。
    let mut unknown = world_with_a_client_in_vellis_1(&["claude", "attach", X_ID]);
    unknown.panes_unknown = true;
    assert_eq!(unknown.attached_to(X_ID), None, "the panes are unknown");
}

#[test]
fn cr2_pressing_the_same_row_twice_makes_one_tmux_session() {
    fn send_sync_default<T: Send + Sync + Default>() {}
    send_sync_default::<BackgroundTmuxAttaches>();

    let server = FakeTmux::start("cr2-twice");
    let root = server.base().join("product-vellis");
    std::fs::create_dir_all(&root).unwrap();
    let sessions = vec![listed(Y_PID, Y_ID, "nightly", &root)];
    let attaches = BackgroundTmuxAttaches::default();

    let t0 = Instant::now();
    // 要件113 で改めた(2026-12-14・区分=仕様の変更に合わせる。根拠= req-113.md 起案時判断 (h)・契約2・AC-113-2): Background に tmux で
    // 付くときの tmux の名前は、その Background の名前(`claude agents --json` の name)から作る。
    // 前の期待= `product-vellis`(root のフォルダ名)。後の期待= `nightly`(Background の名前)。
    let first = attaches.attach(&server.client, &root, Y_ID, &sessions, None, t0).expect("the first press attaches in a new tmux session");
    assert_eq!(first, "nightly", "the background session's name (要件113 契約2)");
    let first_id = server.raw(&["display-message", "-p", "-t", "nightly", "#{session_id}"]);
    // 次の読みの前の 2 回目(ダブルクリック・行がまだ Outside tmux のまま)。作ってから短い間(§6 の 5)。
    let second = attaches.attach(&server.client, &root, Y_ID, &sessions, None, t0 + Duration::from_millis(300)).expect("the second press");
    assert_eq!(second, first, "the second press opens the session the first one made");
    assert_eq!(
        server.session_names(),
        ["boot", "nightly"].into_iter().map(str::to_string).collect::<BTreeSet<_>>(),
        "one session, not `nightly` and `nightly-2`"
    );
    assert_eq!(server.raw(&["display-message", "-p", "-t", "nightly", "#{session_id}"]), first_id, "the same session");
    assert!(wait_until(WAIT, || !server.runs().is_empty()), "claude attach ran in it");
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(server.runs(), vec![s(&[&root.to_string_lossy(), "attach", Y_ID])], "`claude attach <id>` ran once");
}

#[test]
fn cr2_presses_at_the_same_time_make_one_tmux_session() {
    let server = FakeTmux::start("cr2-race");
    let root = server.base().join("product-vellis");
    std::fs::create_dir_all(&root).unwrap();
    let sessions = vec![listed(Y_PID, Y_ID, "nightly", &root)];
    let attaches = BackgroundTmuxAttaches::default();
    let presses = 4;
    let barrier = std::sync::Barrier::new(presses);
    let t0 = Instant::now();
    let answers: Vec<Result<String, String>> = std::thread::scope(|scope| {
        let handles: Vec<_> = (0..presses)
            .map(|_| {
                scope.spawn(|| {
                    barrier.wait();
                    attaches.attach(&server.client, &root, Y_ID, &sessions, None, t0)
                })
            })
            .collect();
        handles.into_iter().map(|h| h.join().expect("a press")).collect()
    });
    // 要件113 で改めた(2026-12-14・区分=仕様の変更に合わせる。根拠= req-113.md 起案時判断 (h)・契約2・AC-113-2): Background に tmux で
    // 付くときの tmux の名前は、その Background の名前(`claude agents --json` の name)から作る。
    // 前の期待= `product-vellis`。後の期待= `nightly`。
    for answer in &answers {
        assert_eq!(answer.as_deref(), Ok("nightly"), "every press opens the one session: {answers:?}");
    }
    assert_eq!(
        server.session_names(),
        ["boot", "nightly"].into_iter().map(str::to_string).collect::<BTreeSet<_>>(),
        "made once"
    );
    assert!(wait_until(WAIT, || !server.runs().is_empty()), "claude attach ran");
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(server.runs().len(), 1, "`claude attach <id>` ran once: {:?}", server.runs());
}

#[test]
fn cr2_a_pane_already_attached_is_opened_and_nothing_is_made() {
    let server = FakeTmux::start("cr2-attached");
    let root = server.base().join("product-vellis");
    std::fs::create_dir_all(&root).unwrap();
    let sessions = vec![listed(Y_PID, Y_ID, "nightly", &root)];
    // 仕上げの 2 回目 指摘7(2026-12-14): 前は試験用の tmux に無い `vellis-1` の名前を渡していた。実際にあるペインを渡す
    // (選ぶことの確かめは `cr7_…`)。
    let session_id = server.client.new_session("vellis-1", &root).expect("new-session");
    let pane = attached_pane(&server, &session_id);
    let before = server.session_names();
    let attaches = BackgroundTmuxAttaches::default();
    // 押したときに読み直したら、vellis-1 のペインの `claude attach <id>` が付いていた(前の読みの後に付いた)。
    let t0 = Instant::now();
    assert_eq!(attaches.attach(&server.client, &root, Y_ID, &sessions, Some(&pane), t0), Ok("vellis-1".to_string()), "that session is opened");
    assert_eq!(
        attaches.attach(&server.client, &root, Y_ID, &sessions, Some(&pane), t0 + BACKGROUND_ATTACH_GRACE * 3),
        Ok("vellis-1".to_string()),
        "… each time, however long after"
    );
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(server.session_names(), before, "no tmux session was made");
    assert_eq!(server.runs(), Vec::<Vec<String>>::new(), "claude attach was not run again");
}

#[test]
fn cr2_once_the_made_session_is_gone_a_press_makes_a_new_one_and_other_ids_get_their_own() {
    let server = FakeTmux::start("cr2-gone");
    let root = server.base().join("product-vellis");
    std::fs::create_dir_all(&root).unwrap();
    let sessions = vec![listed(X_PID, X_ID, "one", &root), listed(Y_PID, Y_ID, "two", &root)];
    let attaches = BackgroundTmuxAttaches::default();

    // 要件113 で改めた(2026-12-14・区分=仕様の変更に合わせる。根拠= req-113.md 起案時判断 (h)・契約2・AC-113-2): Background に tmux で
    // 付くときの tmux の名前は、その Background の名前(`claude agents --json` の name)から作る。
    // 前の期待= X は `product-vellis`・Y は `product-vellis-2`。後の期待= X は `one`・Y は `two`(それぞれの Background の名前)。
    // ほかの id は別のセッション。同じ id はそのセッション(どれも作ってから短い間の押下=§6 の 5)。
    let t0 = Instant::now();
    assert_eq!(attaches.attach(&server.client, &root, X_ID, &sessions, None, t0), Ok("one".to_string()));
    assert_eq!(attaches.attach(&server.client, &root, Y_ID, &sessions, None, t0), Ok("two".to_string()), "another id: its own session");
    assert_eq!(attaches.attach(&server.client, &root, X_ID, &sessions, None, t0), Ok("one".to_string()), "X again: X's session");
    assert_eq!(attaches.attach(&server.client, &root, Y_ID, &sessions, None, t0), Ok("two".to_string()), "Y again: Y's session");
    assert_eq!(server.session_names().len(), 3, "boot and the two: {:?}", server.session_names());
    assert!(wait_until(WAIT, || server.runs().len() == 2), "claude attach ran once for each id: {:?}", server.runs());

    // 作ったセッションが閉じられた後に押すと、作り直す。
    let old_id = server.raw(&["display-message", "-p", "-t", "one", "#{session_id}"]);
    server.raw(&["kill-session", "-t", "one"]);
    assert_eq!(
        attaches.attach(&server.client, &root, X_ID, &sessions, None, t0 + Duration::from_millis(500)),
        Ok("one".to_string()),
        "made again, by the background session's name (even soon after: the session made before is gone)"
    );
    let new_id = server.raw(&["display-message", "-p", "-t", "one", "#{session_id}"]);
    assert_ne!(new_id, old_id, "a new session");
    assert!(wait_until(WAIT, || server.runs().len() == 3), "claude attach ran in the new one: {:?}", server.runs());
}

#[test]
fn cr2_an_id_that_fails_the_check_starts_nothing_even_with_an_attached_pane() {
    let server = FakeTmux::start("cr2-refuse");
    let root = server.base().join("product-vellis");
    std::fs::create_dir_all(&root).unwrap();
    let sessions = vec![listed(Y_PID, Y_ID, "nightly", &root)];
    let before = server.session_names();
    let attaches = BackgroundTmuxAttaches::default();
    let now = Instant::now();
    let some_pane = AttachedPane { session: "vellis-1".to_string(), tty: Some("ttys999".to_string()), pane_pid: 999_999 };
    for bad in ["", "-7c1d22aa", "7c1d22aa; touch pwned", "$(touch pwned)", "7c1d 22aa"] {
        let lying = vec![ClaudeSession { id: Some(bad.to_string()), ..sessions[0].clone() }];
        assert!(claude_attach_check(bad, Some(lying.as_slice())).is_err(), "test setup: {bad:?}");
        assert!(attaches.attach(&server.client, &root, bad, &lying, None, now).is_err(), "{bad:?} is refused");
        assert!(attaches.attach(&server.client, &root, bad, &lying, Some(&some_pane), now).is_err(), "{bad:?} is refused before anything is opened");
    }
    assert!(attaches.attach(&server.client, &root, "deadbeef", &sessions, None, now).is_err(), "an id the list does not hold");
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(server.session_names(), before, "no tmux session was made");
    assert_eq!(server.runs(), Vec::<Vec<String>>::new(), "claude was never started");
}

#[test]
fn cr2_the_open_command_reads_the_panes_again_and_attaches_through_the_kept_sessions() {
    let code = code_of(PANEL_COMMANDS_FILE);
    let body = fn_body(&code, "agent_panel_open");
    // 仕上げの 2 回目 指摘7(2026-12-14): 読み直す答えはペインも返す(名前を改めた)。
    assert!(body.contains("tmux_pane_attached_to("), "a press looks again for a pane already attached to the id: {body}");
    assert!(fn_whole(&code, "agent_panel_open").contains("BackgroundTmuxAttaches"), "… and attaches through the kept sessions");
    assert!(!body.contains("attach_background_in_tmux("), "never makes a session without looking at what this Vellis made: {body}");
    assert!(code_of("src/lib.rs").contains("BackgroundTmuxAttaches"), "the app keeps one BackgroundTmuxAttaches (manage)");
}

// --- 指摘3 claude の子の claude ------------------------------------------------

#[test]
fn cr3_a_claude_whose_parent_is_a_claude_is_not_a_client() {
    // ペインの `claude agents` からセッションに入ると子の `claude attach <id>` ができる版: 子は数えない。親は今までどおり。
    // (a) 一覧の画面のタイトル: 親は `agent view` の行 1 つ。子の id のセッションには結ばない。
    let mut list = World::new();
    list.background(X_PID, X_ID, X_NAME, X_CWD, BackgroundState::Working);
    list.background(Y_PID, Y_ID, "nightly", X_CWD, BackgroundState::Done);
    list.pane(4201, "vellis-1", "1 awaiting input · claude agents");
    list.client(5401, 4201, &["claude", "agents"], "ttys014", X_CWD);
    list.client(5402, 5401, &["claude", "attach", X_ID], "ttys014", X_CWD);
    let rows = list.rows();
    assert_eq!(sorted_by_key(rows.clone()).iter().map(|r| r.key.as_str()).collect::<Vec<_>>(), vec![X_KEY, Y_KEY, VIEW_KEY], "one row for the pane: {:?}", keys(&rows));
    let view = by_key(&rows, VIEW_KEY);
    assert_eq!((view.name.as_str(), &view.origin), (AGENT_VIEW_NAME, &Origin::Tmux { tty: Some("ttys014".into()), session: Some("vellis-1".into()) }));
    assert_eq!(by_key(&rows, X_KEY).origin, Origin::BackgroundOutsideTmux { tty: None }, "the child does not tie X to the pane");
    assert!(rows.iter().all(|r| !matches!(r.origin, Origin::TmuxBackground { .. })), "no second row for the same pane: {rows:?}");

    // (b) タイトルが Y を名指す: Y だけがそのペインの行。子の X は結ばない。
    let mut named = World::new();
    named.background(X_PID, X_ID, X_NAME, X_CWD, BackgroundState::Working);
    named.background(Y_PID, Y_ID, "nightly", X_CWD, BackgroundState::Done);
    named.pane(4201, "vellis-1", "nightly");
    named.client(5401, 4201, &["claude", "agents"], "ttys014", X_CWD);
    named.client(5402, 5401, &["claude", "attach", X_ID], "ttys014", X_CWD);
    let rows = named.rows();
    assert_eq!(rows.len(), 2, "X and Y, no `agent view`: {:?}", keys(&rows));
    assert_eq!(by_key(&rows, Y_KEY).origin, tmux_background_view("ttys014", "vellis-1", Y_ID, 4201), "the parent ties Y by the title");
    assert_eq!(by_key(&rows, X_KEY).origin, Origin::BackgroundOutsideTmux { tty: None }, "the child does not tie X");

    // (c) ペインで直接動く Claude Code の子の `claude agents`・`claude attach <id>` も数えない。
    let mut direct = World::new();
    direct.background(X_PID, X_ID, X_NAME, X_CWD, BackgroundState::Working);
    direct.pane(4401, "vellis-dev-loop", "✳ direct work");
    direct.interactive(6101, 4401, "direct work", X_CWD, "ttys031");
    direct.client(6102, 6101, &["claude", "agents"], "ttys031", X_CWD);
    direct.client(6103, 6101, &["/Users/someone/.local/bin/claude", "attach", X_ID], "ttys031", X_CWD);
    let merged = direct.merged();
    let rows = direct.attach(merged.clone());
    assert_eq!(rows.len(), merged.len(), "no `agent view` row for a claude's child: {:?}", keys(&rows));
    assert!(rows.iter().all(|r| r.name != AGENT_VIEW_NAME));
    assert_eq!(by_key(&rows, X_KEY).origin, Origin::BackgroundOutsideTmux { tty: None }, "X is not tied by a claude's child");
    assert_eq!(by_key(&rows, "pid:6101"), by_key(&merged, "pid:6101"), "the session in the pane is as it was");

    // 親がシェル(ペインのシェルの下のシェル)なら今までどおり数える。
    let mut shell = World::new();
    shell.background(X_PID, X_ID, X_NAME, X_CWD, BackgroundState::Working);
    shell.pane(4201, "vellis-1", "");
    shell.process(4202, 4201, "zsh", &["zsh"]);
    shell.client(5201, 4202, &["claude", "attach", X_ID], "ttys012", X_CWD);
    assert_eq!(by_key(&shell.rows(), X_KEY).origin, tmux_background("ttys012", "vellis-1", X_ID, 4201));
}

// --- 指摘4 押しても何も起きない行に印を付けない ------------------------------------

#[test]
fn cr4_only_a_background_row_a_press_can_attach_carries_the_outside_tmux_mark() {
    // ペインは読めて 0 個(付いていないと分かっている)。
    let mut w = World::new();
    // 印を付ける行: 一覧の Background のセッションで、attach できる id を持つ。
    w.background(Y_PID, Y_ID, "nightly", X_CWD, BackgroundState::Done);
    // (a) 一覧の kind が background でない(pid の無い対話のセッションも Background の行になる)。
    w.sessions.push(ClaudeSession {
        session_id: Some("1a1a1a1a-1111-4111-8111-111111111111".to_string()),
        pid: None,
        cwd: Some(X_CWD.to_string()),
        kind: Some(SessionKind::Interactive),
        name: Some("interactive without a pid".to_string()),
        status: Some(SessionStatus::Idle),
        ..Default::default()
    });
    // (b) Background のセッションだが id が無い。
    w.background(341, "unused", "no id", X_CWD, BackgroundState::Done);
    w.sessions.last_mut().unwrap().id = None;
    // (c) id の形が悪い(要件102 契約8 の 4 を通らない)。
    let long = "a".repeat(65);
    let bad_ids = ["-7c1d22aa", "7c1d 22aa", "7c1d'22aa", "", long.as_str()];
    for (i, bad) in bad_ids.iter().enumerate() {
        let pid = 351 + 10 * i as i32;
        w.background(pid, bad, &format!("bad id {i}"), X_CWD, BackgroundState::Done);
        assert!(claude_attach_check(bad, Some(w.sessions.as_slice())).is_err(), "test setup: {bad:?}");
    }
    let mut input = w.merged();
    // (d) 一覧のどのセッションにも当たらない Background の行(pid も session_id も無い・違う)。
    input.push(row("pid:7601", "claude", Origin::Background { tty: None }, RowStatus::Idle, Some(7601)));
    let unmatched_by_sid = AgentRow { session_id: Some("ffffffff-0000-4000-8000-000000000000".to_string()), ..row("session:ffffffff", "claude", Origin::Background { tty: None }, RowStatus::Idle, None) };
    input.push(unmatched_by_sid);
    let unattachable: Vec<String> = input.iter().filter(|r| r.key != Y_KEY).map(|r| r.key.clone()).collect();
    assert_eq!(unattachable.len(), 1 + 1 + bad_ids.len() + 2, "test setup: {unattachable:?}");
    for key in &unattachable {
        let before = by_key(&input, key);
        assert_eq!(before.origin, Origin::Background { tty: None }, "test setup: {key} is a Background row");
        assert_eq!(plan_for_key(&input, key, &w.sessions), None, "test setup: a press on {key} does nothing");
    }

    let rows = w.attach(input.clone());
    assert_eq!(rows.len(), input.len(), "no row is added or dropped: {:?}", keys(&rows));
    let y = by_key(&rows, Y_KEY);
    assert_eq!(y.origin, Origin::BackgroundOutsideTmux { tty: None }, "a listed background session with an attachable id: the mark");
    assert_eq!(plan_for_key(&rows, Y_KEY, &w.sessions), Some(PanelOpenPlan::Attach { id: Y_ID.into(), name: "nightly".into() }));
    for key in &unattachable {
        assert_eq!(by_key(&rows, key), by_key(&input, key), "{key}: nothing a press could attach, so no outside-tmux mark (no tooltip that promises tmux)");
        assert!(origin_json(&by_key(&rows, key).origin).get("outside_tmux").is_none(), "{key}");
    }
}

// ---------------------------------------------------------------------------
// 仕上げの 2 回目の指摘(2026-12-14・/code-review と /verify の実機)。契約は冒頭の §6
// ---------------------------------------------------------------------------

/// 試験用の tmux の `target` のペインを、押したときに読み直した答えの形で(tty は `ttys012` の形)。
fn attached_pane(server: &FakeTmux, target: &str) -> AttachedPane {
    let out = server.raw(&["display-message", "-p", "-t", target, "#{session_name}|#{pane_tty}|#{pane_pid}"]);
    let parts: Vec<&str> = out.split('|').collect();
    assert_eq!(parts.len(), 3, "test setup: {out:?}");
    AttachedPane {
        session: parts[0].to_string(),
        tty: Some(parts[1].trim_start_matches("/dev/").to_string()),
        pane_pid: parts[2].parse().expect("a pane pid"),
    }
}

/// `target` のペインの前面で動いているコマンドの名前(偽の claude は `sleep` になって眠る)。
fn pane_command(server: &FakeTmux, target: &str) -> String {
    server.raw(&["display-message", "-p", "-t", target, "#{pane_current_command}"])
}

/// `target` のペインに見えている文字。
fn pane_text(server: &FakeTmux, target: &str) -> String {
    server.raw(&["capture-pane", "-p", "-t", target])
}

/// セッション `session` の前面のウィンドウの、選ばれているペインの id。
fn front_pane(server: &FakeTmux, session: &str) -> String {
    server.raw(&["display-message", "-p", "-t", session, "#{pane_id}"])
}

// --- 指摘5 作ったセッションの `claude attach` が終わった後 ------------------------

#[test]
fn cr5_the_grace_is_short_but_covers_a_double_click_and_the_start_of_claude_attach() {
    assert!(
        Duration::from_secs(2) <= BACKGROUND_ATTACH_GRACE && BACKGROUND_ATTACH_GRACE <= Duration::from_secs(30),
        "the session made for an id is answered again only shortly after it is made: {BACKGROUND_ATTACH_GRACE:?}"
    );
}

#[test]
fn cr5_after_its_claude_attach_ended_a_press_attaches_in_a_new_session_and_leaves_the_old_shell_alone() {
    // 実機で再現した道(2026-12-14 /verify): 押す → 作ったセッションで `claude attach` が動く → 利用者が attach を終える
    // (シェルとセッションは残る)→ 行が Outside tmux に戻る → 押す。前は前のセッションを答えるだけで、何も付かなかった。
    let server = FakeTmux::start("cr5-ended");
    let root = server.base().join("product-vellis");
    std::fs::create_dir_all(&root).unwrap();
    let root_s = root.to_string_lossy().into_owned();
    let sessions = vec![listed(Y_PID, Y_ID, "nightly", &root)];
    let attaches = BackgroundTmuxAttaches::default();
    let attach_line = format!("attach {Y_ID}");

    // 要件113 で改めた(2026-12-14・区分=仕様の変更に合わせる。根拠= req-113.md 起案時判断 (h)・契約2・AC-113-2): Background に tmux で
    // 付くときの tmux の名前は、その Background の名前(`claude agents --json` の name)から作る。
    // 前の期待= `product-vellis` と、新しく作ると `product-vellis-2`。後の期待= `nightly` と `nightly-2`(同じ名前の重なりの直し方)。
    let t0 = Instant::now();
    assert_eq!(attaches.attach(&server.client, &root, Y_ID, &sessions, None, t0), Ok("nightly".to_string()), "the first press");
    let old_pane = front_pane(&server, "nightly");
    assert!(wait_until(WAIT, || pane_command(&server, &old_pane) == "sleep"), "test setup: `claude attach <id>` runs in the made session");

    // 作ってから短い間(まだ `claude attach` がペインの下に見えないことがある間): 前のセッションを答え、何も作らない(ダブルクリック)。
    let soon = t0 + BACKGROUND_ATTACH_GRACE / 2;
    assert_eq!(attaches.attach(&server.client, &root, Y_ID, &sessions, None, soon), Ok("nightly".to_string()), "a double click: the same session");
    assert_eq!(server.runs().len(), 1, "nothing more was run");

    // 利用者が `claude attach` を終える(シェルとセッションは残る)。
    server.raw(&["send-keys", "-t", &old_pane, "C-c"]);
    assert!(wait_until(WAIT, || pane_command(&server, &old_pane) != "sleep"), "test setup: the attach ended, the shell is back");

    // 間を過ぎて、どのペインからも付いていない(押したときの読み直しが None)ときの押下: 新しいセッションの中で `claude attach <id>`。
    let later = t0 + BACKGROUND_ATTACH_GRACE + Duration::from_secs(1);
    let answer = attaches.attach(&server.client, &root, Y_ID, &sessions, None, later);
    assert_eq!(answer, Ok("nightly-2".to_string()), "a new session (the background session's name, numbered past the one left)");
    assert_eq!(
        server.session_names(),
        ["boot", "nightly", "nightly-2"].into_iter().map(str::to_string).collect::<BTreeSet<_>>(),
        "the session made before is left as it is, beside the new one"
    );
    assert!(wait_until(WAIT, || server.runs().len() == 2), "claude attach ran again: {:?}", server.runs());
    assert_eq!(server.runs(), vec![s(&[&root_s, "attach", Y_ID]), s(&[&root_s, "attach", Y_ID])], "in the root, with `attach <id>`");
    assert!(wait_until(WAIT, || pane_command(&server, "nightly-2") == "sleep"), "… running in the new session");
    assert!(pane_text(&server, "nightly-2").contains(&attach_line), "the new session's shell got `claude attach <id>`");
    // 前のセッションのシェルには何も打たない(利用者が別のことに使っているかもしれない)。
    std::thread::sleep(Duration::from_millis(300));
    assert_ne!(pane_command(&server, &old_pane), "sleep", "nothing runs again in the old session's shell");
    let old_text = pane_text(&server, &old_pane);
    assert_eq!(old_text.matches(&attach_line).count(), 1, "the old shell got `claude attach <id>` once only, at the first press: {old_text:?}");

    // 新しく作ったセッションは、その作成の時刻から短い間は答えられる(ダブルクリック)。
    let again = later + BACKGROUND_ATTACH_GRACE / 2;
    assert_eq!(attaches.attach(&server.client, &root, Y_ID, &sessions, None, again), Ok("nightly-2".to_string()), "a double click on the new one");
    // 間を過ぎても、読み直しがそのペインの `claude attach` を見つければ、そこを開く(作らない)。
    let pane = attached_pane(&server, "nightly-2");
    let much_later = later + BACKGROUND_ATTACH_GRACE * 3;
    assert_eq!(attaches.attach(&server.client, &root, Y_ID, &sessions, Some(&pane), much_later), Ok("nightly-2".to_string()), "attached: that session");
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(server.session_names().len(), 3, "nothing more was made: {:?}", server.session_names());
    assert_eq!(server.runs().len(), 2, "nothing more was run: {:?}", server.runs());
}

// --- 指摘6 同じ root の別の id を同時に押す -------------------------------------

#[test]
fn cr6_presses_on_other_ids_of_one_root_at_the_same_time_get_sessions_of_their_own_names() {
    let server = FakeTmux::start("cr6-names");
    let ids = [(X_PID, X_ID), (Y_PID, Y_ID), (C_PID, C_ID), (361, "e5f6a7b8")];
    // 同時に押す競争なので、たまたま順に走る回もある。3 つの root で繰り返す。
    let rounds = [("product-vellis", 2), ("two-again", 2), ("four-at-once", 4)];
    let mut expected_runs: Vec<Vec<String>> = Vec::new();
    let mut expected_sessions: BTreeSet<String> = BTreeSet::from(["boot".to_string()]);
    for (folder, count) in rounds {
        let root = server.base().join(folder);
        std::fs::create_dir_all(&root).unwrap();
        let root_s = root.to_string_lossy().into_owned();
        let pressed = &ids[..count];
        // 要件113 で改めた(2026-12-14・区分=仕様の変更に合わせる。根拠= req-113.md (h)・契約2): tmux の名前は Background の名前から作るので、
        // 名前のぶつかりを起こすため、同じ回の Background はみな同じ名前(フォルダと同じ文字)にした。前= 名前 `bg <id>`(既定の名前=
        // フォルダ名でぶつかっていた)。期待の名前(`<folder>`・`<folder>-2`…)は変えない。
        let sessions: Vec<ClaudeSession> = pressed.iter().map(|(pid, id)| listed(*pid, *id, folder, &root)).collect();
        // 回ごとに新しく(同じ id を前の回の root で作ったことは、この回に持ち込まない)。
        let attaches = BackgroundTmuxAttaches::default();
        let barrier = std::sync::Barrier::new(count);
        let t0 = Instant::now();
        let answers: Vec<Result<String, String>> = std::thread::scope(|scope| {
            let handles: Vec<_> = pressed
                .iter()
                .map(|(_, id)| {
                    let (attaches, server, root, sessions, barrier) = (&attaches, &server, &root, &sessions, &barrier);
                    scope.spawn(move || {
                        barrier.wait();
                        attaches.attach(&server.client, root, id, sessions, None, t0)
                    })
                })
                .collect();
            handles.into_iter().map(|h| h.join().expect("a press")).collect()
        });

        for (answer, (_, id)) in answers.iter().zip(pressed) {
            assert!(answer.is_ok(), "{folder}: the press on {id} attaches (no `duplicate session`): {answers:?}");
        }
        let names: BTreeSet<String> = answers.iter().filter_map(|a| a.clone().ok()).collect();
        let wanted: BTreeSet<String> = (1..=count).map(|n| if n == 1 { folder.to_string() } else { format!("{folder}-{n}") }).collect();
        assert_eq!(names, wanted, "{folder}: each id its own session, named `<name>`, `<name>-2`, … after the shared background name: {answers:?}");
        // それぞれのセッションの中で、自分の id の `claude attach` が動く。
        for (answer, (_, id)) in answers.iter().zip(pressed) {
            let name = answer.as_ref().unwrap();
            assert!(
                wait_until(WAIT, || pane_text(&server, name).contains(&format!("attach {id}"))),
                "{folder}: `claude attach {id}` was typed in {name}: {:?}",
                pane_text(&server, name)
            );
            let text = pane_text(&server, name);
            for (_, other) in pressed.iter().filter(|(_, other)| other != id) {
                assert!(!text.contains(*other), "{folder}: {name} is {id}'s only, not {other}'s: {text:?}");
            }
            expected_runs.push(s(&[&root_s, "attach", *id]));
        }
        expected_sessions.extend(wanted);
    }
    assert_eq!(server.session_names(), expected_sessions, "only the sessions answered were made");
    expected_runs.sort();
    assert!(wait_until(WAIT, || server.runs().len() == expected_runs.len()), "claude attach ran once per press: {:?}", server.runs());
    assert_eq!(server.runs(), expected_runs);
}

// --- 指摘7 付いているペインを選んでから開く ----------------------------------------

#[test]
fn cr7_a_press_on_an_id_attached_in_a_pane_selects_that_pane_before_its_session_is_opened() {
    let server = FakeTmux::start("cr7-select");
    let root = server.base().join("product-vellis");
    std::fs::create_dir_all(&root).unwrap();
    let sessions = vec![listed(Y_PID, Y_ID, "nightly", &root)];
    let attaches = BackgroundTmuxAttaches::default();

    // vellis-1: ウィンドウ 1 つ目のペイン A で `claude attach <id>` が動く。同じウィンドウにもう 1 つのペイン(そちらが選ばれている)、
    // 2 つ目のウィンドウがセッションの前面。
    let session_id = server.client.new_session("vellis-1", &root).expect("new-session");
    let attach_pane_id = front_pane(&server, &session_id);
    let pane = attached_pane(&server, &attach_pane_id);
    assert_eq!(pane.session, "vellis-1", "test setup");
    server.raw(&["split-window", "-t", &attach_pane_id]);
    server.raw(&["new-window", "-t", &format!("{session_id}:")]);
    let front_window = server.raw(&["display-message", "-p", "-t", &session_id, "#{window_id}"]);
    server.raw(&["select-window", "-t", &front_window]);
    assert_ne!(front_pane(&server, "vellis-1"), attach_pane_id, "test setup: another window is in front");
    assert_eq!(server.raw(&["display-message", "-p", "-t", &attach_pane_id, "#{window_active}#{pane_active}"]), "00", "test setup: A is neither");
    let before = server.session_names();

    let t0 = Instant::now();
    assert_eq!(attaches.attach(&server.client, &root, Y_ID, &sessions, Some(&pane), t0), Ok("vellis-1".to_string()), "its session is opened");
    assert_eq!(front_pane(&server, "vellis-1"), attach_pane_id, "… with the pane of `claude attach <id>` in front (its window, then the pane)");
    assert_eq!(server.raw(&["display-message", "-p", "-t", &attach_pane_id, "#{window_active}#{pane_active}"]), "11");

    // 利用者がほかのウィンドウを前に出した後も、押すたびにそのペインを選ぶ(作ってからの間に関わらない)。
    server.raw(&["select-window", "-t", &front_window]);
    assert_ne!(front_pane(&server, "vellis-1"), attach_pane_id, "test setup");
    let later = t0 + BACKGROUND_ATTACH_GRACE * 3;
    assert_eq!(attaches.attach(&server.client, &root, Y_ID, &sessions, Some(&pane), later), Ok("vellis-1".to_string()));
    assert_eq!(front_pane(&server, "vellis-1"), attach_pane_id, "selected again");

    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(server.session_names(), before, "nothing was made");
    assert_eq!(server.runs(), Vec::<Vec<String>>::new(), "claude attach was not run");
}

#[test]
fn cr7_the_open_command_hands_the_attached_pane_to_the_attach() {
    let code = code_of(PANEL_COMMANDS_FILE);
    let body = fn_body(&code, "agent_panel_open");
    let call = body.find("tmux_pane_attached_to(").expect("a press reads again the pane attached to the id");
    let attach = body.find(".attach(").expect("… and attaches through the kept sessions");
    assert!(call < attach, "the pane read again is handed to `attach` (which selects it): {body}");
    assert!(!body.contains("tmux_session_attached_to("), "the name alone is not enough to select the pane: {body}");
}

// ---------------------------------------------------------------------------
// 仕上げの 3 回目の指摘(2026-12-14・/code-review)。契約は冒頭の §7
// ---------------------------------------------------------------------------

/// 同じ試験用のサーバーに向けた、`send-keys` が失敗する tmux(本物の tmux を包む台本)。`only_enter` なら Enter の `send-keys` だけが
/// 失敗する(文字は打てる)。ほかの命令(`new-session`・`capture-pane`・`list-sessions`・`kill-session` …)は本物の tmux がそのまま行う。
fn tmux_failing_send_keys(server: &FakeTmux, only_enter: bool) -> TmuxClient {
    let name = if only_enter { "tmux-failing-enter" } else { "tmux-failing-send-keys" };
    let path = server.base().join(name);
    let refuse = if only_enter { "[ \"$last\" = Enter ]" } else { "true" };
    let real = sh_quote(&tmux_path().to_string_lossy());
    write_script(
        &path,
        &format!(
            "#!/bin/sh\nlast=\nfor last; do :; done\nfor a in \"$@\"; do\n  if [ \"$a\" = send-keys ] && {refuse}; then\n    \
             echo 'send-keys refused by the test' >&2\n    exit 1\n  fi\ndone\nexec {real} \"$@\"\n"
        ),
    );
    TmuxClient::new(path, Some(server.socket.clone()))
}

/// tmux のセッション名 → セッションの ID(本物の tmux で読む)。
fn session_ids(server: &FakeTmux) -> std::collections::BTreeMap<String, String> {
    server.client.list_sessions().expect("list-sessions").into_iter().map(|s| (s.name, s.id)).collect()
}

#[test]
fn cr8_when_claude_attach_cannot_be_typed_the_session_made_for_it_is_removed_and_no_other() {
    for only_enter in [false, true] {
        let server = FakeTmux::start(if only_enter { "cr8-enter" } else { "cr8-keys" });
        let root = server.base().join("product-vellis");
        std::fs::create_dir_all(&root).unwrap();
        let sessions = vec![listed(Y_PID, Y_ID, "nightly", &root)];
        // 前からあるセッション: 作られる側と同じ名前のもの(作られる側は `nightly-2` になる)と、ほかのもの。
        // 要件113 で改めた(2026-12-14・区分=仕様の変更に合わせる。根拠= req-113.md (h)・契約2): 作られる側の名前が Background の名前
        // (`nightly`)になったので、前からある同じ名前のセッションも `nightly` にした(前= `product-vellis`)。期待は変えない。
        server.client.new_session("nightly", &root).expect("new-session");
        server.client.new_session("someone-else", &root).expect("new-session");
        let before = session_ids(&server);
        let failing = tmux_failing_send_keys(&server, only_enter);
        assert_eq!(failing.list_sessions().map(|l| l.len()), Ok(before.len()), "test setup: the wrapped tmux reads the test server");
        assert!(failing.send_line(&before["boot"], ":").is_err(), "test setup: send-keys fails (only_enter={only_enter})");

        for press in 1..=3 {
            let answer = attach_background_in_tmux(&failing, &root, Y_ID, &sessions);
            assert!(answer.is_err(), "only_enter={only_enter}, press {press}: `claude attach <id>` was not typed, so it is an error: {answer:?}");
            assert_eq!(
                session_ids(&server),
                before,
                "only_enter={only_enter}, press {press}: the session made for it is removed before the error, and the sessions there before \
                 (same names, same ids) are left alone — no empty shell session piles up"
            );
        }
        std::thread::sleep(Duration::from_millis(300));
        assert_eq!(server.runs(), Vec::<Vec<String>>::new(), "only_enter={only_enter}: claude never ran");
    }
}

#[test]
fn cr8_background_tmux_attaches_keeps_no_session_when_claude_attach_cannot_be_typed() {
    let server = FakeTmux::start("cr8-kept");
    let root = server.base().join("product-vellis");
    std::fs::create_dir_all(&root).unwrap();
    let root_s = root.to_string_lossy().into_owned();
    let sessions = vec![listed(Y_PID, Y_ID, "nightly", &root)];
    let before = session_ids(&server);
    let failing = tmux_failing_send_keys(&server, false);
    let attaches = BackgroundTmuxAttaches::default();

    let t0 = Instant::now();
    let first = attaches.attach(&failing, &root, Y_ID, &sessions, None, t0);
    assert!(first.is_err(), "`claude attach <id>` was not typed: an error, not a session to open: {first:?}");
    assert_eq!(session_ids(&server), before, "the session made for it is gone");
    // 間の中の 2 回目(ダブルクリック)も、残ったセッションを答えない。
    let second = attaches.attach(&failing, &root, Y_ID, &sessions, None, t0 + Duration::from_millis(300));
    assert!(second.is_err(), "the second press is an error too (nothing was kept to open): {second:?}");
    assert_eq!(session_ids(&server), before, "… and leaves nothing either");

    // tmux が直った後の押下(まだ間の中): 控えが無いので新しく作り、名前は既定のまま(残りが無いので `-2` に進まない)。
    // 要件113 で改めた(2026-12-14・区分=仕様の変更に合わせる。根拠= req-113.md 起案時判断 (h)・契約2・AC-113-2): Background に tmux で
    // 付くときの tmux の名前は、その Background の名前(`claude agents --json` の name)から作る。
    // 前の期待= `product-vellis`。後の期待= `nightly`。
    let third = attaches.attach(&server.client, &root, Y_ID, &sessions, None, t0 + Duration::from_millis(600));
    assert_eq!(third, Ok("nightly".to_string()), "a new session by the background session's name");
    assert_eq!(
        server.session_names(),
        ["boot", "nightly"].into_iter().map(str::to_string).collect::<BTreeSet<_>>(),
        "only the session that attached"
    );
    assert!(wait_until(WAIT, || !server.runs().is_empty()), "claude attach ran in it");
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(server.runs(), vec![s(&[&root_s, "attach", Y_ID])], "`claude attach <id>` ran once, in the new session");
}
