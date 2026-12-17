//! 要件103(Agents の窓の行を押すと、その root の Vellis の窓を開く・前に出す・セッションを Main Area に出す)周回1 の受け入れテスト — Rust の側・値で確かめる部分
//! (docs/requirements/req-103.md 契約1・2・4)。
//! 対象= AC-103-1(同じ root の窓を探す純関数と、最後に使った窓の順)・AC-103-3・4・5 の「行から何をするかを決める所」・AC-103-6 の
//! 「スナップショットに無い key は何もしない」・AC-103-7 の Rust の部分(root の窓が開いている行の key の一覧)。
//! command の形・権限・`generate_handler!`・走査は src-tauri/tests/acceptance_req103b.rs。Web の側(AC-103-2・AC-103-7 の表示・AC-94-7 の書き換え)は周回2。
//!
//! ファイルシステムを使うテストは tempdir の中だけ(シンボリックリンクも tempdir の中に作る。`/tmp` と `/private/tmp` の件だけ、
//! acceptance_req102c.rs と同じく `/tmp` の下に作った一時のフォルダを使い、Drop で消す)。利用者の `~/.claude`・`~/.codex`・`~/.ssh/config`・
//! `settings.json`・tmux のサーバーには触れない。プロセスを起こさない。外部につながない(ssh の root は文字として比べるだけ)。
//!
//! ## 実装への約束(test-writer が決めた形。implementer はこれに従う)
//! ### `vellis_lib::window::for_root`(新しいファイル `src-tauri/src/window/for_root.rs`。`window/mod.rs` に `pub mod for_root;`)
//! - `#[derive(Clone, Debug, PartialEq, Eq)] pub struct WindowRoot { pub label: String, pub root: Option<String> }`
//!   = 窓のラベルと今の root(`WindowState::root_uri` の `raw`。まだ無ければ `initial_args.root`。どちらも無ければ `None`=履歴の選択画面や、
//!   ファイルで開いて root がまだ決まっていない窓。**周回2b の追補: 履歴の選択画面を出す窓は、利用者が root を選ぶまで `None`**=下の「追補(周回2b)」。
//!   **周回3 の追補: root を開けなかった窓も `None`**=下の「追補(周回3)」)
//! - `pub fn window_for_root(windows: &[WindowRoot], focus_order: &[String], root: &str) -> Option<String>`(契約2)
//!   - 見るのは文書の窓(`main`・`vellis-<数字>`=`terminal_allowed` と同じ判定)で root のあるものだけ。印刷の窓・`agents`・ほかのラベル・root の無い窓は返さない
//!   - root の書き方(窓の側も探す側も同じ): 手元= `file://<絶対パス>` か `<絶対パス>`。ssh= `ssh://[user@]host[:port]<絶対パス>`。それ以外(空・相対・`~/…`・ほかの scheme)は何にも一致しない
//!   - 手元どうし: 両方を実際のパスにそろえて(`canonicalize`。シンボリックリンク・`/tmp` と `/private/tmp`・末尾の `/`)全体が同じときだけ同じ。
//!     親・子・名前が前方一致するだけのフォルダは別。実際のパスにできない(フォルダが無い)ものは、書かれたまま(末尾の `/` だけ落として)比べる
//!   - ssh どうし: authority(`[user@]host[:port]`)が書かれたまま同じで、パスが(`/` の重なりをまとめ、末尾の `/` を落として)同じときだけ同じ。
//!     リモートのパスを手元のファイルシステムで解決しない。手元と ssh は同じにならない
//!   - 複数あれば `focus_order`(最後に使った窓が先頭)でいちばん前のもの。一致した窓がどれも `focus_order` に無ければ、いちばん新しい窓
//!     (`vellis-<n>` の n が数としていちばん大きいもの。`main` はどの `vellis-<n>` よりも古い)。`windows` の並びには左右されない
//! ### `vellis_lib::window::manager::WindowManager`(非公開の欄と下の 2 つの関数を足す。今ある関数の振る舞いは変えない)
//! - `pub fn focus_order(&self) -> Vec<String>`: 登録のある窓のラベルを、最後に使った順(先頭がいちばん最近)で返す。`register_window` と
//!   `set_active` がそのラベルを先頭へ動かし(重ねて持たない・登録の無いラベルの `set_active` は無視=今までどおり)、`unregister_window` が取り除く
//! - `pub fn window_roots(&self) -> Vec<WindowRoot>`: 登録のある窓それぞれの今の root(`root_uri.raw`、無ければ `initial_args.root`)。並びは問わない
//!   (**周回2b の追補: 履歴の選択画面を出す窓は、root を選んだ印が付くまで `root: None`**=すぐ下。
//!   **周回3 の追補: root を開けなかった控えのある窓は `root: None`**=その下)
//! ### 追補(周回2b・2026-12-11): 履歴の選択画面の窓は、利用者が root を選ぶまで root が無い(契約2 の 6)
//! `init_window`(`commands/app.rs`)は、引数なしで開いた窓(`initial_args.needs_root_selection()` が真=履歴の選択画面を出す窓)にも、起動したフォルダ
//! (`INIT_CWD` か cwd)を `root_uri` に入れる。その窓を「起動したフォルダを root にした窓」と数えない(数えると、そのフォルダの行を押しても選択画面の窓が
//! 前に出るだけで新しい窓ができず、説明も `Show <名前>` になる)。
//! - `impl<R: tauri::Runtime> WindowState<R>`(`src-tauri/src/window/manager.rs`)に関数を 2 つ足す(覚え方=足す欄は自由。`WindowArgs` には欄を足さない。
//!   どちらも `root_uri`・`initial_args`・文書のセッション・監視には触れない)
//!   - `pub fn mark_root_selected(&mut self)`: 利用者がこの窓の root を選んだ(今の `root_uri` が、選んだ root)
//!   - `pub fn clear_root_selected(&mut self)`: この窓のページが始まり直した(まだ何も選んでいない)
//! - `WindowManager::window_roots()`: `initial_args.needs_root_selection()` が真で、選んだ印の無い窓は `root: None`(`root_uri` に何が入っていても)。
//!   印のある窓は今までどおり `root_uri.raw`。引数(root かファイル)つきで開いた窓は印に左右されず、今までどおり(`root_uri.raw`、無ければ `initial_args.root`)。
//!   `root_uri` が起動したフォルダと同じかどうかでは見分けない(起動したフォルダそのものを選んだ窓は、その root の窓)
//! - 呼ぶ所は 3 つだけ(走査は acceptance_req103b.rs。**今ある行は残して 1 行ずつ足す**=要件48 追補m・要件92 の走査が今の行を固定している):
//!   - `commands/root.rs` の `set_root`: `win_state.root_uri = Some(new_root.clone());` の直後に `win_state.mark_root_selected();`
//!   - `ipc/handler.rs` の `handle_switch_root`(窓が確かめた後の `vellis -r`): `win_state.root_uri = Some(new_root.clone());` の直後に `win_state.mark_root_selected();`
//!   - `commands/app.rs` の `init_window`: `win_state_mut.root_uri = Some(root_uri.clone());`(この代入は今のまま。印は付けない)の隣に `win_state_mut.clear_root_selected();`
//!     (どの窓でも呼んでよい。引数つきで開いた窓は印に左右されない)
//!   - `register_window`・`handle_switch_root_request`(依頼を受けただけ)・`switch_root_confirmed`(実体は `handle_switch_root`)・要件103 の command からは呼ばない
//! ### 追補(周回3・2026-12-11): root を開けなかった窓は、その root の窓として数えない(契約2 の 6・契約1 の 5。確かめ 1 回目の指摘 3)
//! root のフォルダが無い・読めない・ssh につながらないとき、`init_window`(`commands/app.rs`)は Err を返し、窓のページは履歴の選択画面に注記
//! (`Could not open the folder: …`)を出す(要件71)。その窓は root を開いていない。なのに `initial_args.root`(読み直しで失敗した窓なら前の `root_uri`)が
//! 残るので、今は「その root の窓」として見つかり、同じ行を押しても注記の窓が前に出るだけになる(説明も `Show <名前>` になる)。
//! - `impl<R: tauri::Runtime> WindowState<R>`(`src-tauri/src/window/manager.rs`)に関数を 2 つ足す(覚え方=足す非公開の欄は自由。**公開の欄は足さない**。
//!   `WindowArgs` にも欄を足さない。どちらも `root_uri`・`initial_args`・選んだ印・文書のセッション・監視には触れない。何回呼んでも同じ)
//!   - `pub fn mark_root_failed(&mut self)`: この窓のページは root を開けていない(控えを付ける)
//!   - `pub fn clear_root_failed(&mut self)`: この窓は root を開けた・利用者が root を選んだ(控えを消す)
//! - `WindowManager::window_roots()`: 控えのある窓は `root: None`(`root_uri`・`initial_args.root`・選んだ印に何が入っていても)。控えの無い窓は今までどおり
//!   (周回2b の決まり。**登録しただけでまだ `init_window` が来ていない窓は控えが無いので、今までどおり `initial_args.root` で見つかる**=続けて押しても窓は 1 つ)。
//!   `root_uri` そのものは消さない(窓自身の command が読む値)
//! - 呼ぶ所(走査は acceptance_req103b.rs。**3 つの関数の今ある行は残して行を足す**):
//!   - `commands/app.rs` の `init_window`: 窓の状態を引いた後・失敗しうる最初の手順(`Uri::parse(`・`current_dir`・`.resolve(`・`.list(`)より前に
//!     `.mark_root_failed()` を 1 回(=まだ開けていない)。root を書く行 `win_state_mut.root_uri = Some(root_uri.clone());` と同じ所で
//!     `win_state_mut.clear_root_failed();` を 1 回(=開けた)。2 つの間で `window_manager` のロックを放さない(今の作りのまま=`drop(wm)` は書いた後)ので、
//!     ほかの command が控えを見るのは、`init_window` が途中の `?` で失敗して返ったときだけ。失敗の道(今は 5 本)に 1 本ずつ書く形にしない
//!   - `commands/root.rs` の `set_root` と `ipc/handler.rs` の `handle_switch_root`: `win_state.mark_root_selected();` と同じ所(同じロックの中)に
//!     `win_state.clear_root_failed();` を 1 回(注記の出ている選択画面で root を選んだ窓は、選んだ root の窓)
//!   - `mark_root_failed` を呼ぶのは `init_window` だけ(`set_root`・`handle_switch_root` の失敗では付けない=窓は前の root のまま)
//! ### `vellis_lib::agent_root`(新しいファイル `src-tauri/src/agent_root.rs`。lib.rs に `pub mod agent_root;`)
//! - `pub const AGENTS_OPEN_ROOT_COMMAND: &str = "agents_open_root";`・`pub const AGENTS_ROOT_WINDOWS_COMMAND: &str = "agents_root_windows";`・
//!   `pub const AGENT_ROOT_PENDING_COMMAND: &str = "agent_root_pending";`・`pub const AGENTS_OPEN_ROW_EVENT: &str = "agents_open_row";`
//!   (周回2 の Web 側が同じ綴りを持ち、1 文字ずつ合わせて固定する)
//! - `#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)] pub struct AgentsOpenRow { pub key: String }`
//!   = `AGENTS_OPEN_ROW_EVENT` の payload(JSON= `{"key":"<行の key>"}`)。Rust → 文書の窓 1 つ
//! - `#[derive(Clone, Debug, PartialEq, Eq)] pub enum RootOpenPlan { Terminal { session_id: u32 }, Focus { label: String, session_key: Option<String> },
//!   Open { root: String, session_key: Option<String> } }`
//! - `pub fn root_open_plan(snapshot: &AgentsSnapshot, key: &str, windows: &[WindowRoot], focus_order: &[String]) -> Option<RootOpenPlan>`(契約1)
//!   - `key` の行をスナップショットの全部のマシンから引く。無ければ `None`(何もしない。key をパスや URI として読まない)
//!   - This Mac の Vellis の組の行(`Origin::Vellis`)→ `Terminal { session_id }`(root や窓の有無によらない=要件94 契約7 のまま)
//!   - This Mac のほかの行: 行の `root`(`RowRoot::path`)が無い・絶対パスでない → `None`。あれば `window_for_root(windows, focus_order, <path>)` で
//!     窓があれば `Focus { label, session_key: Some(key) }`、無ければ `Open { root: "file://<path>", session_key: Some(key) }`(path は行のまま)。
//!     場所(tmux・Background・iTerm・Claude app・Other …)では分けない(出し方は行き先の窓が要件102 のパネルの行と同じ関数で決める)
//!   - リモートのマシンの行(`MachineGroup::remote` が `Some`。ホスト= `MachineGroup::name`): root が `/` で始まらなければ `None`。
//!     始まれば `ssh://<host><path>` を探して `Focus { label, session_key: Some(key) }` か `Open { root: "ssh://<host><path>", session_key: Some(key) }`
//!     (要件108 ステージ2 契約12b で改め=承認済みの書き換え R5。もとは契約1 の 3 で `session_key: None`=セッションは出さない)
//! - `pub fn keys_with_root_window(snapshot: &AgentsSnapshot, windows: &[WindowRoot]) -> Vec<String>`
//!   = `root_open_plan` が `Focus` になる行の key(Vellis の組の行・root の無い行・窓の無い行は入らない)。重ねて入れない。並びは問わない(Web は集合として使う)
//! - `#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)] #[serde(tag = "action", rename_all = "snake_case")]
//!   pub enum AgentRootOpen { Terminal, Focused, Opened, Nothing }`(`agents_open_root` の答え。JSON= `{"action":"terminal"}` …。値の固定は acceptance_req103b.rs)
//! - `#[derive(Default)] pub struct AgentRootPending`(管理の状態。`Send + Sync`)と
//!   `pub fn set(&self, label: &str, key: &str)`(同じラベルは後のもので置き換える)・`pub fn take(&self, label: &str) -> Option<String>`(1 回だけ。2 回目は `None`)・
//!   `pub fn forget(&self, label: &str)`(受け取る前に閉じた窓)。新しく開いた窓への「この行を開いて」の引き渡し(前例= `commands/branches.rs` の `BranchesPending`)
//!
//! ## 赤の源
//! `vellis_lib::window::for_root`・`vellis_lib::agent_root`・`WindowManager::focus_order`・`WindowManager::window_roots` が無いので、このファイルはコンパイルで赤
//! (全テストが巻き込まれる)。
//! 周回2b の追補: `WindowState::mark_root_selected`・`WindowState::clear_root_selected` が無いので、このファイルはもう一度コンパイルで赤。2 つを空の関数で
//! 足しただけでは、追補の 4 本のうち 3 本が値で赤(今の `window_roots()` は、選択画面の窓に `init_window` が入れた起動したフォルダを返す)。
//! `ac103_1_windows_opened_on_a_root_or_a_file_…` は「今までどおり」を守る 1 本で、関数さえあれば通る。
//! 周回3 の追補: `WindowState::mark_root_failed`・`WindowState::clear_root_failed` が無いので、このファイルはもう一度コンパイルで赤。2 つを空の関数で
//! 足しただけでは、末尾の「追補(周回3)」の `ac103_1_a_window_that_could_not_open_its_root_…`・`ac103_1_a_window_whose_root_went_away_…`・
//! `ac103_1_a_failed_window_is_found_again_…`・`ac103_1_a_failed_window_never_hides_…` の 4 本が値で赤(今の `window_roots()` は、開けなかった窓にも
//! `initial_args.root` か前の `root_uri` を返す)。`ac103_3_one_press_at_a_time_…` の 2 本と `ac103_8_what_the_decision_reads_…` は、直しの 1(`opening` を
//! 先に取る)と 3(`spawn_blocking`)が頼る性質を値で守る 3 本で、コンパイルが通れば緑(直しの 1・3 の赤は acceptance_req103b.rs の走査と実機のゲート)。
//!
//! ## 判断の記録(test-writer 2026-12-11 周回1)
//! - 純関数に渡すのは「窓の一覧(ラベルと今の root)・最後に使った順・探す root」。ファイルシステムを見るのは実際のパスにそろえる所だけなので、
//!   置き場は `window/`(`agents/**` は要件94 の走査の対象なので置かない)
//! - 「一番新しい窓」はラベルの番号で決める(`WindowManager` の番号は増える一方。`windows` は HashMap から作るので並びに意味を持たせない)
//! - フォルダが無くて実際のパスにできない root は書かれたまま比べる(まだ `init_window` が来ていない窓・開いた後でフォルダが消えた窓を、同じ root の窓として
//!   見つけるため。**周回3 で改めた**: 前は「開けなかった窓が残っているとき、同じ行を押すたびに窓が増えないように」と書いていた。開けなかった窓は
//!   `window_roots()` が root の無い窓として返すので、この純関数には root つきでは渡らない=下の「判断の記録(周回3)」)
//! - ssh の authority は書かれたまま比べる(user・port の有無も数える=要件76 の `validate_terminal_cwd` と同じ流儀。別のアカウントの窓を誤って前に出さない)
//! - 新しい窓に渡す root は `file://<行の root のパス>`(要件59 の `new_window` に渡す root と同じ書き方)。リモートは契約1 の 3 のとおり `ssh://<host><絶対パス>`
//! - リモートの行の root が `/` で始まらないときは何もしない(`ssh://<host>` の後ろに続けるとホストが変わってしまう。リモートの出力は信用しない)
//! - iTerm・Claude app・Other の行にも `session_key` を付ける(契約1 の 2 の 2「窓の Agents のパネルに決まった 1 行を出す」を、行き先の窓が
//!   要件102 の `agent_panel_open` の答え `notice` で出す。Rust は場所で分けない=同じ関数を通す)
//! - `AgentRow`・`AgentsSnapshot` に欄を足さないので、「root の窓が開いているか」(AC-103-7 の出し分け)は別の command が key の一覧で返す
//!
//! ## 判断の記録(test-writer 2026-12-11 周回2b の追補)
//! - 覚える場所は `WindowState`(窓ごとの状態)。`set_root` も `handle_switch_root` も `get_mut` で取った `win_state` に `root_uri` を書いているので、
//!   その隣の 1 行で済む(`WindowManager` の関数にすると、ラベルでもう一度引く形になる)。欄をじかに書く形にしなかったのは、覚え方を実装に任せるため
//! - 直す所は `window_roots()`(root を探す 3 つ=`window_for_root`・`root_open_plan`・`keys_with_root_window` はどれもこの一覧を受ける)。
//!   `root_uri` そのものは消さない(窓自身の command=一覧・保存・ターミナル・フォルダの監視が読む。契約5 の 2「文書の窓の振る舞いは変えない」)
//! - ページの読み直し(要件10)では `init_window` がもう一度走って起動したフォルダを入れ直す。選んだ root が控えから戻せなかった窓は選択画面に戻るので、
//!   `init_window` で印を消す約束にした(印を消さないと、その窓が起動したフォルダの窓として見つかる)。印を付ける道(`set_root`・`handle_switch_root`)とは別の 1 行
//! - 周回1 のテストは直していない: 窓の root をじかに書いている所(`ac103_1_a_window_that_switched_its_root_…`)は、root かファイルを指定して開いた窓だけで、
//!   その窓は印に左右されない約束にしたので、そのまま通る
//! - (**周回3 で改めた**。前の文=「root を開けなかった窓(`init_window` が失敗して選択画面に注記を出している窓)は、周回1 の判断のまま、開こうとした root の
//!   窓として数える(追補の範囲の外)」)root を開けなかった窓は、どの root の窓としても数えない=下の「追補(周回3)」と「判断の記録(周回3)」
//!
//! ## 判断の記録(test-writer 2026-12-11 周回3=確かめ 1 回目の指摘 1・3・5 の直し)
//! - 指摘 3: 開けなかった窓は「root の無い窓」(契約2 の 6 の「root の無い窓(履歴の選択画面)は探さない」。その窓が出しているのは注記つきの選択画面)。
//!   req-103.md の 2026-12-11 の判断(「`init_window` の失敗を控えてその窓は root の窓として数えない。周回1 の判断を改める」)に合わせ、上の 2 か所の文を改めた
//! - 控えは `WindowState` の関数 2 つ(周回2b の印と同じ流儀。欄の名前と型は実装に任せる)。名前は `mark_root_failed`・`clear_root_failed`
//!   (周回2b の走査が `mark_root_selected`・`clear_root_selected` の出てくる回数とファイルを数えているので、その文字を含まない名前にした)
//! - `init_window` は「初めに控えを付け、開けたら消す」形にした。失敗の道(`?`)は今 5 本あり、1 本ずつ控えを書く形だと、今ある行を組み替えることになるうえ
//!   (要件65・92・93 と周回2b の走査が今の行を固定している)、後から足した失敗の道で書き忘れても気づけない。`init_window` は初めから root を書くまで
//!   `window_manager` のロックを持ったままなので、途中の控えをほかの command が見ることは無い(その「ロックを放さない」も走査で固定した)
//! - 読み直し(要件10)で root を開けなくなった窓(前の `root_uri` が残る)も、注記を出している間は数えない。もう一度読み直して開ければ、また見つかる
//! - 注記の出ている窓で利用者が root を選べば(`set_root`・確かめた後の `vellis -r`)、選んだ root の窓。`set_root` が失敗したときは控えを変えない
//! - 新しい窓がその root を開けなければ、同じ行をもう一度押すと窓がもう 1 つ開く(それも注記を出す)。契約1 の 5「新しい窓の中で知らせる」のまま
//!   (注記の窓を前に出すだけにすると、フォルダを作り直した後でも、その窓を読み直さない限り root を開けない)
//! - `ac103_1_roots_that_cannot_be_resolved_…` の 1 行目の assert は変えていない(`window_for_root` は渡された root を書かれたまま比べる)。メッセージだけ、
//!   「開けなかった窓」を理由にしない文に改めた
//! - 指摘 1・5 の値のテスト: 本物の command は `AppState`(`tauri::Wry`)と `AppHandle` が要るので値では呼べない。`AgentRootPending::opening()` が
//!   1 人ずつしか通さないこと・その順番の中で「読む → 決める → 窓を登録する」をすれば同時に 4 つ押しても窓が 1 つになること(本物の `WindowManager`・
//!   `root_open_plan`・`AgentRootPending` で組んだ写し)・決める所に渡す値が別のスレッドへ渡せること(`Send + 'static`)を値で守る。command の本体が
//!   その順番になっているかは acceptance_req103b.rs の走査と実機のゲート(G15)が見る

use std::collections::BTreeSet;
use std::path::Path;
use std::sync::Arc;

use tauri::test::MockRuntime;

use vellis_lib::agent_root::{keys_with_root_window, root_open_plan, AgentRootPending, AgentsOpenRow, RootOpenPlan, AGENTS_OPEN_ROW_EVENT};
use vellis_lib::agents::table::{all_machines_of, display, AgentRow, AgentsSnapshot, Origin, RemoteMachine, RowRoot, RowStatus};
use vellis_lib::agents::usage::UsageState;
use vellis_lib::fs::uri::Uri;
use vellis_lib::window::for_root::{window_for_root, WindowRoot};
use vellis_lib::window::manager::{WindowArgs, WindowManager};

const NOW: u64 = 1_796_500_000_000;

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

fn w(label: &str, root: Option<&str>) -> WindowRoot {
    WindowRoot { label: label.to_string(), root: root.map(str::to_string) }
}

fn s(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| s.to_string()).collect()
}

fn some(label: &str) -> Option<String> {
    Some(label.to_string())
}

fn text(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

/// tempdir の中の実在のフォルダ(実際のパスで返す)。
fn real_dir(base: &Path, name: &str) -> String {
    let dir = base.canonicalize().expect("the tempdir resolves").join(name);
    std::fs::create_dir_all(&dir).expect("create the folder");
    text(&dir)
}

fn row(key: &str, origin: Origin, root: Option<&str>) -> AgentRow {
    let status = RowStatus::Idle;
    AgentRow {
        key: key.to_string(),
        kind: "claude",
        origin,
        display: display(&status),
        status,
        name: "fix-tests".to_string(),
        cwd: root.map(str::to_string),
        session_id: None,
        pid: None,
        started_at_ms: None,
        changed_at_ms: NOW,
        msg: None,
        children: Vec::new(),
        active_children: 0,
        usage: None,
        root: root.map(|path| RowRoot { path: path.to_string(), display_path: path.to_string() }),
    }
}

fn tmux() -> Origin {
    Origin::Tmux { tty: Some("ttys031".into()), session: Some("coo".into()) }
}

fn vellis(session_id: u32, label: &str) -> Origin {
    Origin::Vellis { session_id, label: label.into(), root_name: "vellis".into(), tab_title: "Terminal".into() }
}

fn remote(host: &str, rows: Vec<AgentRow>) -> RemoteMachine {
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

fn focus(label: &str, session_key: Option<&str>) -> Option<RootOpenPlan> {
    Some(RootOpenPlan::Focus { label: label.to_string(), session_key: session_key.map(str::to_string) })
}

fn open(root: &str, session_key: Option<&str>) -> Option<RootOpenPlan> {
    Some(RootOpenPlan::Open { root: root.to_string(), session_key: session_key.map(str::to_string) })
}

fn set(items: &[&str]) -> BTreeSet<String> {
    items.iter().map(|s| s.to_string()).collect()
}

/// `keys_with_root_window` の答えを集合で(同じ key が 2 回入っていないことも見る)。
fn key_set(snapshot: &AgentsSnapshot, windows: &[WindowRoot]) -> BTreeSet<String> {
    let listed = keys_with_root_window(snapshot, windows);
    let set: BTreeSet<String> = listed.iter().cloned().collect();
    assert_eq!(set.len(), listed.len(), "no key is listed twice: {listed:?}");
    set
}

fn root_in<'a>(roots: &'a [WindowRoot], label: &str) -> Option<&'a str> {
    roots
        .iter()
        .find(|w| w.label == label)
        .unwrap_or_else(|| panic!("window_roots() must list the registered window {label}: {roots:?}"))
        .root
        .as_deref()
}

// ---------------------------------------------------------------------------
// AC-103-1 同じ root の窓を探す(契約2)
// ---------------------------------------------------------------------------

#[test]
fn ac103_1_the_same_local_root_is_found_however_it_is_written() {
    let dir = tempfile::tempdir().unwrap();
    let real = real_dir(dir.path(), "proj");
    let link = format!("{}/link", text(&dir.path().canonicalize().unwrap()));
    std::os::unix::fs::symlink(&real, &link).unwrap();
    // tempdir の、実際のパスにそろえる前の書き方(macOS のふつうの TMPDIR なら /var/folders/… → /private/var/folders/…)。
    let loose = text(&dir.path().join("proj"));

    let spellings = [
        real.clone(),
        format!("{real}/"),
        format!("file://{real}"),
        format!("file://{real}/"),
        link.clone(),
        format!("{link}/"),
        format!("file://{link}"),
        loose.clone(),
        format!("file://{loose}"),
    ];
    for window_root in &spellings {
        for target in &spellings {
            assert_eq!(
                window_for_root(&[w("vellis-3", Some(window_root.as_str()))], &[], target),
                some("vellis-3"),
                "the window's root {window_root:?} and the row's root {target:?} are the same folder (契約2 の 1)"
            );
        }
    }
}

#[cfg(target_os = "macos")]
#[test]
fn ac103_1_tmp_and_private_tmp_are_the_same_root() {
    let dir = tempfile::Builder::new().prefix("req103-").tempdir_in("/tmp").unwrap();
    let under_tmp = text(dir.path());
    assert!(under_tmp.starts_with("/tmp/"), "test setup: the folder is written under /tmp: {under_tmp:?}");
    let under_private = format!("/private{under_tmp}");
    assert_eq!(window_for_root(&[w("main", Some(&format!("file://{under_private}")))], &[], &under_tmp), some("main"), "/tmp/x is /private/tmp/x");
    assert_eq!(window_for_root(&[w("main", Some(&format!("file://{under_tmp}")))], &[], &under_private), some("main"), "… and the other way round");
    assert_eq!(window_for_root(&[w("main", Some(&under_tmp))], &[], &format!("{under_private}/")), some("main"), "… with a trailing slash too");
}

#[test]
fn ac103_1_folder_names_are_compared_as_they_are_written() {
    let dir = tempfile::tempdir().unwrap();
    let spaced = real_dir(dir.path(), "My プロジェクト");
    let literal = real_dir(dir.path(), "My%20プロジェクト");
    let windows = [w("vellis-1", Some(&format!("file://{spaced}"))), w("vellis-2", Some(&format!("file://{literal}/")))];
    assert_eq!(
        window_for_root(&windows, &[], &spaced),
        some("vellis-1"),
        "a space and non-ASCII letters are part of the name (a root is written without percent-encoding: fs/uri.rs)"
    );
    assert_eq!(window_for_root(&windows, &[], &format!("file://{spaced}/")), some("vellis-1"));
    assert_eq!(window_for_root(&windows, &[], &literal), some("vellis-2"), "%20 in a name is three characters, not a space");

    let snapshot = snapshot_of(vec![row("pid:1", tmux(), Some(&spaced))], &[]);
    assert_eq!(
        root_open_plan(&snapshot, "pid:1", &[], &[]),
        open(&format!("file://{spaced}"), Some("pid:1")),
        "the root goes to the new window as it is written"
    );
    assert_eq!(root_open_plan(&snapshot, "pid:1", &windows, &[]), focus("vellis-1", Some("pid:1")));
}

#[test]
fn ac103_1_parent_child_and_sibling_folders_are_other_roots() {
    let dir = tempfile::tempdir().unwrap();
    let base = text(&dir.path().canonicalize().unwrap());
    let proj = real_dir(dir.path(), "proj");
    let child = real_dir(dir.path(), "proj/sub");
    let sibling = real_dir(dir.path(), "proj-other");
    let windows = [
        w("main", Some(&format!("file://{base}"))),
        w("vellis-1", Some(&format!("file://{child}"))),
        w("vellis-2", Some(&format!("file://{sibling}"))),
    ];
    assert_eq!(window_for_root(&windows, &s(&["main", "vellis-1", "vellis-2"]), &proj), None, "a parent, a child and a folder that only starts with the same name are other roots (契約2 の 4)");
    // どの窓も、自分の root では見つかる(上の None が「どれも見ていない」ためではないこと)。
    assert_eq!(window_for_root(&windows, &[], &base), some("main"));
    assert_eq!(window_for_root(&windows, &[], &child), some("vellis-1"));
    assert_eq!(window_for_root(&windows, &[], &sibling), some("vellis-2"));
    // 親へのシンボリックリンクを通した子は、子の窓(実際のパスが同じ)。
    let link = format!("{base}/up");
    std::os::unix::fs::symlink(&base, &link).unwrap();
    assert_eq!(window_for_root(&windows, &[], &format!("{link}/proj/sub")), some("vellis-1"));
    assert_eq!(window_for_root(&windows, &[], &format!("{link}/proj")), None);
}

#[test]
fn ac103_1_only_document_windows_with_a_root_are_looked_at() {
    let dir = tempfile::tempdir().unwrap();
    let proj = real_dir(dir.path(), "proj");
    let uri = format!("file://{proj}");
    for label in ["print-1", "print-01ARZ3NDEKTSV4RRFFQ69G5FAV", "agents", "web-1", "vellis-", "vellis-x", "vellis-1a", "vellis--1", "Main", "main2", "xvellis-1", ""] {
        assert_eq!(
            window_for_root(&[w(label, Some(&uri))], &s(&[label]), &proj),
            None,
            "{label:?} is not a document window (main / vellis-<digits>): never returned (契約2 の 6)"
        );
    }
    let no_root = [w("main", None), w("vellis-7", None)];
    assert_eq!(window_for_root(&no_root, &s(&["vellis-7", "main"]), &proj), None, "a window without a root (the history picker) is not looked at");
    assert_eq!(window_for_root(&[], &[], &proj), None, "no window at all");
    // 同じ一覧に文書の窓が混じっていれば、その窓だけが返る。
    let mixed = [w("print-1", Some(&uri)), w("agents", Some(&uri)), w("vellis-7", None), w("vellis-8", Some(&uri))];
    assert_eq!(window_for_root(&mixed, &s(&["agents", "print-1", "vellis-7", "vellis-8"]), &proj), some("vellis-8"));
    assert_eq!(window_for_root(&[w("main", Some(&uri))], &[], &proj), some("main"), "main is a document window");
}

#[test]
fn ac103_1_of_several_windows_the_last_used_wins_and_without_a_history_the_newest() {
    let dir = tempfile::tempdir().unwrap();
    let proj = real_dir(dir.path(), "proj");
    let other = real_dir(dir.path(), "other");
    let uri = format!("file://{proj}");
    let windows = vec![
        w("main", Some(&uri)),
        w("vellis-2", Some(&proj)),
        w("vellis-9", Some(&format!("{uri}/"))),
        w("vellis-10", Some(&uri)),
        w("vellis-4", Some(&format!("file://{other}"))),
    ];
    let mut reversed = windows.clone();
    reversed.reverse();
    for windows in [&windows, &reversed] {
        assert_eq!(
            window_for_root(windows, &s(&["vellis-4", "vellis-2", "main", "vellis-10", "vellis-9"]), &proj),
            some("vellis-2"),
            "the window used last among those with the root (vellis-4 has another root): 契約2 の 2"
        );
        assert_eq!(window_for_root(windows, &s(&["main", "vellis-10"]), &proj), some("main"));
        assert_eq!(window_for_root(windows, &s(&["vellis-9"]), &proj), some("vellis-9"), "a window in the history comes before the ones that are not");
        assert_eq!(
            window_for_root(windows, &s(&["vellis-99", "print-1", "agents", "vellis-9", "main"]), &proj),
            some("vellis-9"),
            "labels in the history that are not among the windows are skipped"
        );
        assert_eq!(window_for_root(windows, &s(&["vellis-4"]), &proj), some("vellis-10"), "none of them was used: the newest window (10 > 9 as numbers)");
        assert_eq!(window_for_root(windows, &[], &proj), some("vellis-10"), "no history: the newest window");
        assert_eq!(window_for_root(windows, &s(&["vellis-2", "vellis-4"]), &other), some("vellis-4"));
    }
    let two = [w("vellis-1", Some(&uri)), w("main", Some(&uri))];
    assert_eq!(window_for_root(&two, &[], &proj), some("vellis-1"), "main is older than every vellis-<n>");
    assert_eq!(window_for_root(&two[1..], &[], &proj), some("main"));
}

#[test]
fn ac103_1_the_window_manager_remembers_the_order_windows_were_used_in() {
    let mut wm: WindowManager<MockRuntime> = WindowManager::new();
    assert_eq!(wm.focus_order(), Vec::<String>::new(), "no window yet");
    wm.register_window("main".to_string(), WindowArgs::default());
    let a = wm.register_new_window(None, Some("file:///work/a".to_string()));
    let b = wm.register_new_window(None, Some("file:///work/b".to_string()));
    assert_eq!((a.as_str(), b.as_str()), ("vellis-1", "vellis-2"));
    assert_eq!(wm.focus_order(), s(&["vellis-2", "vellis-1", "main"]), "a window just registered is the one used last (it is the active one)");

    wm.set_active("main");
    assert_eq!(wm.focus_order(), s(&["main", "vellis-2", "vellis-1"]), "set_active moves the window to the front of the order");
    assert_eq!(wm.active_label(), Some("main"), "… and it is still the active window (unchanged)");
    wm.set_active("main");
    assert_eq!(wm.focus_order(), s(&["main", "vellis-2", "vellis-1"]), "a label is held once");
    wm.set_active("vellis-1");
    assert_eq!(wm.focus_order(), s(&["vellis-1", "main", "vellis-2"]));

    for unknown in ["agents", "print-01ARZ3NDEKTSV4RRFFQ69G5FAV", "vellis-99", ""] {
        wm.set_active(unknown);
        assert_eq!(wm.focus_order(), s(&["vellis-1", "main", "vellis-2"]), "{unknown:?} is not registered: the order does not change");
    }
    assert_eq!(wm.active_label(), Some("vellis-1"));

    wm.unregister_window("main");
    assert_eq!(wm.focus_order(), s(&["vellis-1", "vellis-2"]), "a closed window leaves the order; the others keep theirs");
    assert_eq!(wm.active_label(), Some("vellis-1"), "closing a window that is not the active one does not move the active one (unchanged)");
    wm.unregister_window("vellis-1");
    assert_eq!(wm.focus_order(), s(&["vellis-2"]));
    wm.unregister_window("vellis-2");
    assert_eq!(wm.focus_order(), Vec::<String>::new());
    assert_eq!(wm.window_count(), 0);

    let c = wm.register_new_window(None, None);
    assert_eq!(c, "vellis-3", "labels are never handed out twice (unchanged)");
    assert_eq!(wm.focus_order(), s(&["vellis-3"]));
}

#[test]
fn ac103_1_a_window_that_switched_its_root_is_compared_by_the_new_root() {
    let dir = tempfile::tempdir().unwrap();
    let old = real_dir(dir.path(), "old");
    let new = real_dir(dir.path(), "new");

    let mut wm: WindowManager<MockRuntime> = WindowManager::new();
    wm.register_window("main".to_string(), WindowArgs::default());
    let a = wm.register_new_window(None, Some(format!("file://{old}")));
    let b = wm.register_new_window(Some(format!("file://{old}/notes.md")), None);

    let roots = wm.window_roots();
    assert_eq!(roots.len(), 3, "one entry per registered window: {roots:?}");
    assert_eq!(root_in(&roots, "main"), None, "the history picker has no root");
    assert_eq!(root_in(&roots, &a), Some(format!("file://{old}").as_str()), "before init_window: the root the window was opened with");
    assert_eq!(root_in(&roots, &b), None, "opened on a file: no root until init_window settles one");
    assert_eq!(window_for_root(&roots, &wm.focus_order(), &old), some(&a));

    // root を切り替える(set_root・init_window が `root_uri` を書く)。
    wm.get_mut(&a).expect("registered").root_uri = Some(Uri::parse(&format!("file://{new}")).unwrap());
    let roots = wm.window_roots();
    assert_eq!(root_in(&roots, &a), Some(format!("file://{new}").as_str()), "the root now (root_uri), not the one it was opened with");
    assert_eq!(window_for_root(&roots, &wm.focus_order(), &old), None, "the old root is no longer open (契約2 の 3)");
    assert_eq!(window_for_root(&roots, &wm.focus_order(), &new), some(&a), "the window is found by its new root");

    // ファイルで開いた窓の root が決まった後は、その root で見つかる。同じ root が 2 つなら最後に使った窓。
    wm.get_mut(&b).expect("registered").root_uri = Some(Uri::parse(&format!("file://{new}")).unwrap());
    assert_eq!(window_for_root(&wm.window_roots(), &wm.focus_order(), &new), some(&b), "b was registered last");
    wm.set_active(&a);
    assert_eq!(window_for_root(&wm.window_roots(), &wm.focus_order(), &new), some(&a), "a was used last");
    wm.unregister_window(&a);
    assert_eq!(window_for_root(&wm.window_roots(), &wm.focus_order(), &new), some(&b), "a closed window is not found");
    assert!(wm.window_roots().iter().all(|w| w.label != a), "window_roots() lists registered windows only");
}

#[test]
fn ac103_1_ssh_roots_match_by_host_and_path_only() {
    let windows = [w("vellis-2", Some("ssh://mini/srv/u/proj"))];
    for same in ["ssh://mini/srv/u/proj", "ssh://mini/srv/u/proj/", "ssh://mini//srv//u/proj", "ssh://mini/srv/u//proj//"] {
        assert_eq!(window_for_root(&windows, &[], same), some("vellis-2"), "{same:?}: the same host and the same path (runs of / and a trailing / do not count)");
    }
    assert_eq!(window_for_root(&[w("vellis-2", Some("ssh://mini//srv/u/proj/"))], &[], "ssh://mini/srv/u/proj"), some("vellis-2"), "the window's side is tidied the same way");
    for other in [
        "ssh://other/srv/u/proj",
        "ssh://mini/srv/u",
        "ssh://mini/srv/u/proj/sub",
        "ssh://mini/srv/u/proj-2",
        "ssh://mini/srv/u/pro",
        "ssh://alice@mini/srv/u/proj",
        "ssh://mini:2222/srv/u/proj",
        "ssh://mini",
        "ssh:///srv/u/proj",
        "/srv/u/proj",
        "file:///srv/u/proj",
    ] {
        assert_eq!(window_for_root(&windows, &s(&["vellis-2"]), other), None, "{other:?} is another root (契約2 の 4・5)");
    }
    assert_eq!(window_for_root(&[w("main", Some("file:///srv/u/proj"))], &[], "ssh://mini/srv/u/proj"), None, "a local window is never an ssh root");

    let with_user = [w("vellis-3", Some("ssh://alice@build:2222/srv/app/"))];
    assert_eq!(window_for_root(&with_user, &[], "ssh://alice@build:2222/srv/app"), some("vellis-3"), "user and port as written");
    assert_eq!(window_for_root(&with_user, &[], "ssh://build:2222/srv/app"), None, "another account as written");
    assert_eq!(window_for_root(&with_user, &[], "ssh://alice@build/srv/app"), None, "another port as written");

    assert_eq!(window_for_root(&[w("main", Some("ssh://mini/"))], &[], "ssh://mini//"), some("main"), "the root folder of the host");
    assert_eq!(window_for_root(&[w("main", Some("ssh://mini/"))], &[], "ssh://mini/srv"), None);

    // 複数あれば最後に使った窓(手元の root と同じ決まり)。
    let two = [w("vellis-5", Some("ssh://mini/srv/u/proj/")), w("vellis-6", Some("ssh://mini/srv/u/proj"))];
    assert_eq!(window_for_root(&two, &s(&["vellis-5", "vellis-6"]), "ssh://mini/srv/u/proj"), some("vellis-5"));
    assert_eq!(window_for_root(&two, &[], "ssh://mini/srv/u/proj"), some("vellis-6"));
}

#[test]
fn ac103_1_remote_paths_are_never_resolved_on_this_mac() {
    let dir = tempfile::tempdir().unwrap();
    let real = real_dir(dir.path(), "proj");
    let link = format!("{}/link", text(&dir.path().canonicalize().unwrap()));
    std::os::unix::fs::symlink(&real, &link).unwrap();
    assert_eq!(window_for_root(&[w("main", Some(&real))], &[], &link), some("main"), "test setup: locally the link is the folder");
    assert_eq!(
        window_for_root(&[w("main", Some(&format!("ssh://mini{real}")))], &[], &format!("ssh://mini{link}")),
        None,
        "a path on the host is compared as written; this Mac's symlinks say nothing about it"
    );
    assert_eq!(window_for_root(&[w("main", Some(&format!("ssh://mini{link}")))], &[], &format!("ssh://mini{link}/")), some("main"));
}

#[test]
fn ac103_1_roots_that_cannot_be_resolved_are_compared_as_written_and_bad_targets_find_nothing() {
    let gone = format!("/nonexistent-req103-{}/proj", std::process::id());
    assert!(!Path::new(&gone).exists(), "test setup: the folder does not exist");
    let windows = [w("vellis-5", Some(&format!("file://{gone}/")))];
    assert_eq!(
        window_for_root(&windows, &[], &gone),
        some("vellis-5"),
        "a root that cannot be resolved is compared as written (a window that has not started yet, or one whose folder went away while it shows it; a window \
         that could not open its root is listed without a root by window_roots() and never gets here with one)"
    );
    assert_eq!(window_for_root(&windows, &[], &format!("file://{gone}")), some("vellis-5"));
    assert_eq!(window_for_root(&windows, &[], &format!("{gone}/sub")), None);
    assert_eq!(window_for_root(&windows, &[], gone.trim_end_matches("/proj")), None);
    assert_eq!(window_for_root(&windows, &[], &format!("{gone}-other")), None);

    let dir = tempfile::tempdir().unwrap();
    let proj = real_dir(dir.path(), "proj");
    let real_window = [w("main", Some(&format!("file://{proj}")))];
    for bad in ["", "proj", "./proj", "~/proj", "file://proj", "file://", "smb://nas/proj", "ssh://", "://"] {
        assert_eq!(window_for_root(&real_window, &s(&["main"]), bad), None, "{bad:?} is no root to look for");
    }
    for bad in ["", "proj", "~/proj", "smb://nas/proj"] {
        assert_eq!(window_for_root(&[w("main", Some(bad))], &[], bad), None, "a window whose root is {bad:?} is not matched by the same text");
    }
}

// ---------------------------------------------------------------------------
// AC-103-3 窓があれば前に出す・無ければ新しい窓(契約1 の 2 の 1)
// ---------------------------------------------------------------------------

#[test]
fn ac103_3_a_row_whose_root_has_a_window_brings_it_to_the_front_and_otherwise_opens_one() {
    let dir = tempfile::tempdir().unwrap();
    let base = text(&dir.path().canonicalize().unwrap());
    let proj = real_dir(dir.path(), "proj");
    let child = real_dir(dir.path(), "proj/sub");
    let snapshot = snapshot_of(vec![row("pid:4101", tmux(), Some(&proj))], &[]);

    assert_eq!(
        root_open_plan(&snapshot, "pid:4101", &[], &[]),
        open(&format!("file://{proj}"), Some("pid:4101")),
        "no window: a new one with the row's root, written the way 要件59 hands a root to new_window"
    );
    let others = vec![
        w("main", None),
        w("vellis-1", Some(&format!("file://{base}"))),
        w("vellis-2", Some(&format!("file://{child}"))),
        w("print-1", Some(&format!("file://{proj}"))),
        w("agents", Some(&format!("file://{proj}"))),
    ];
    assert_eq!(
        root_open_plan(&snapshot, "pid:4101", &others, &s(&["vellis-2", "vellis-1", "main"])),
        open(&format!("file://{proj}"), Some("pid:4101")),
        "the history picker, a parent, a child, the print window and the Agents window are not the root's window: a new one"
    );

    let mut with_it = others.clone();
    with_it.push(w("vellis-3", Some(&format!("file://{proj}/"))));
    assert_eq!(
        root_open_plan(&snapshot, "pid:4101", &with_it, &s(&["vellis-2", "vellis-1", "main"])),
        focus("vellis-3", Some("pid:4101")),
        "a window with the root: that window comes to the front and no window is made"
    );
}

#[test]
fn ac103_3_the_rows_root_is_matched_as_a_real_path_and_the_last_used_window_wins() {
    let dir = tempfile::tempdir().unwrap();
    let proj = real_dir(dir.path(), "proj");
    let link = format!("{}/link", text(&dir.path().canonicalize().unwrap()));
    std::os::unix::fs::symlink(&proj, &link).unwrap();
    let snapshot = snapshot_of(vec![row("pid:4101", tmux(), Some(&link))], &[]);

    let windows = [w("main", Some(&format!("file://{proj}"))), w("vellis-4", Some(&proj)), w("vellis-6", Some(&format!("file://{link}")))];
    assert_eq!(root_open_plan(&snapshot, "pid:4101", &windows, &s(&["vellis-4", "vellis-6", "main"])), focus("vellis-4", Some("pid:4101")));
    assert_eq!(root_open_plan(&snapshot, "pid:4101", &windows, &s(&["main", "vellis-6", "vellis-4"])), focus("main", Some("pid:4101")));
    assert_eq!(root_open_plan(&snapshot, "pid:4101", &windows, &[]), focus("vellis-6", Some("pid:4101")), "no history: the newest window");
    assert_eq!(
        root_open_plan(&snapshot, "pid:4101", &[], &[]),
        open(&format!("file://{link}"), Some("pid:4101")),
        "a new window gets the root as the list holds it (the card's root)"
    );
}

#[test]
fn ac103_3_a_vellis_row_goes_to_its_tab_as_before() {
    let dir = tempfile::tempdir().unwrap();
    let proj = real_dir(dir.path(), "proj");
    let mut no_root = row("terminal:8", vellis(8, "main"), None);
    no_root.cwd = None;
    let snapshot = snapshot_of(vec![row("terminal:7", vellis(7, "vellis-2"), Some(&proj)), no_root], &[]);
    let windows = [w("main", Some(&format!("file://{proj}"))), w("vellis-2", Some("file:///somewhere/else"))];
    let no_windows: &[WindowRoot] = &[];
    for (windows, order) in [(&windows[..], s(&["main", "vellis-2"])), (no_windows, Vec::new())] {
        assert_eq!(
            root_open_plan(&snapshot, "terminal:7", windows, &order),
            Some(RootOpenPlan::Terminal { session_id: 7 }),
            "a Vellis row: its window and tab (要件94 契約7), whatever windows have its root (契約1 の 1)"
        );
        assert_eq!(root_open_plan(&snapshot, "terminal:8", windows, &order), Some(RootOpenPlan::Terminal { session_id: 8 }), "… without a root too");
    }
}

#[test]
fn ac103_3_a_row_without_a_root_does_nothing() {
    let mut rootless = row("pid:4102", Origin::Other { tty: None }, None);
    rootless.cwd = None;
    let relative = row("pid:4103", tmux(), Some("work/proj"));
    let tilde = row("pid:4104", tmux(), Some("~/work/proj"));
    let empty = row("pid:4105", tmux(), Some(""));
    let snapshot = snapshot_of(vec![rootless, relative, tilde, empty], &[]);
    let windows = [w("main", Some("file:///work/proj")), w("vellis-1", Some("work/proj")), w("vellis-2", Some("~/work/proj")), w("vellis-3", Some(""))];
    assert_eq!(root_open_plan(&snapshot, "pid:4102", &windows, &s(&["main"])), None, "a row of the Other card (no cwd) only gets read (契約1 の 4)");
    for key in ["pid:4103", "pid:4104", "pid:4105"] {
        assert_eq!(root_open_plan(&snapshot, key, &windows, &s(&["main"])), None, "{key}: a root that is not an absolute path opens nothing");
    }
}

// ---------------------------------------------------------------------------
// AC-103-4 セッション: 行き先の窓へ行の key を渡す(契約1 の 2 の 2・3)
// ---------------------------------------------------------------------------

#[test]
fn ac103_4_every_place_hands_its_session_to_the_window_by_the_rows_key() {
    let dir = tempfile::tempdir().unwrap();
    let proj = real_dir(dir.path(), "proj");
    let uri = format!("file://{proj}");
    let places: Vec<(&str, Origin)> = vec![
        ("pid:4101", tmux()),
        ("pid:4102", Origin::Tmux { tty: None, session: None }),
        ("bg:d14cba8b", Origin::Background { tty: None }),
        ("pid:4104", Origin::App { name: "iTerm".into(), tty: Some("ttys004".into()) }),
        ("pid:4105", Origin::App { name: "Terminal".into(), tty: Some("ttys005".into()) }),
        ("pid:4106", Origin::App { name: "Claude".into(), tty: None }),
        ("session:0f3a", Origin::Other { tty: None }),
    ];
    let snapshot = snapshot_of(places.iter().map(|(key, origin)| row(key, origin.clone(), Some(&proj))).collect(), &[]);
    for (key, origin) in &places {
        let key: &str = key;
        assert_eq!(
            root_open_plan(&snapshot, key, &[w("vellis-2", Some(&uri))], &[]),
            focus("vellis-2", Some(key)),
            "{origin:?}: the window then shows this row's session through the panel's own function (tmux tab / claude-attach tab / the one line)"
        );
        assert_eq!(root_open_plan(&snapshot, key, &[], &[]), open(&uri, Some(key)), "{origin:?}: a new window is handed the same key");
    }
}

#[test]
fn ac103_4_the_key_reaches_an_open_window_by_an_event_and_a_new_window_once_at_startup() {
    assert_eq!(AGENTS_OPEN_ROW_EVENT, "agents_open_row");
    // 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1 (h): Agents の窓の Open and Detach Others): AgentsOpenRow に
    // `detach_others` を足したので値の作り方だけ足す。detach しないときの JSON は今までどおり key だけ(期待は変えない。true のときは acceptance_req110b.rs)。
    assert_eq!(
        serde_json::to_value(AgentsOpenRow { key: "pid:4101".to_string(), detach_others: false }).unwrap(),
        serde_json::json!({ "key": "pid:4101" }),
        "the event's payload is the row's key only"
    );

    fn managed<T: Default + Send + Sync + 'static>() {}
    managed::<AgentRootPending>();

    let pending = AgentRootPending::default();
    assert_eq!(pending.take("vellis-3"), None, "nothing was handed to this window");
    pending.set("vellis-3", "pid:4101");
    pending.set("vellis-4", "bg:d14cba8b");
    assert_eq!(pending.take("vellis-4"), some("bg:d14cba8b"));
    assert_eq!(pending.take("vellis-4"), None, "handed over once: a second ask (a reload) opens nothing again");
    assert_eq!(pending.take("vellis-3"), some("pid:4101"), "each window gets its own");
    assert_eq!(pending.take("vellis-3"), None);

    pending.set("vellis-5", "pid:1");
    pending.set("vellis-5", "pid:2");
    assert_eq!(pending.take("vellis-5"), some("pid:2"), "the later one replaces the earlier one");

    pending.set("vellis-6", "pid:4101");
    pending.forget("vellis-6");
    assert_eq!(pending.take("vellis-6"), None, "a window closed before it asked leaves nothing behind");
    pending.forget("vellis-99");
    assert_eq!(pending.take("main"), None);
}

// ---------------------------------------------------------------------------
// AC-103-5 リモートの行(契約1 の 3)
// ---------------------------------------------------------------------------

// 要件108 ステージ2 契約12b で改め(承認済みの書き換え R5・2026-12-12 由谷): リモートの行も行き先の ssh の root の窓にセッションの key を渡す
// (もとは `session_key: None`)。テストの名前は req-108.md の R5 が名指すので当時のまま。
#[test]
fn ac103_5_a_remote_row_looks_for_or_opens_the_ssh_root_and_shows_no_session() {
    let far = row("remote:mini:pid:4101", Origin::Tmux { tty: None, session: None }, Some("/srv/u/proj"));
    let far_bg = row("remote:mini:bg:d14cba8b", Origin::Background { tty: None }, Some("/srv/u/proj"));
    let build = row("remote:alice@build:2222:pid:7", Origin::Other { tty: None }, Some("/srv/app"));
    let here = row("pid:4101", tmux(), Some("/srv/u/proj"));
    let snapshot = snapshot_of(vec![here], &[remote("mini", vec![far, far_bg]), remote("alice@build:2222", vec![build])]);

    for key in ["remote:mini:pid:4101", "remote:mini:bg:d14cba8b"] {
        assert_eq!(
            root_open_plan(&snapshot, key, &[], &[]),
            open("ssh://mini/srv/u/proj", Some(key)),
            "{key}: ssh://<host><root> in a new window, handed the row's key (要件108 契約12b)"
        );
    }
    let not_it = vec![
        w("main", Some("file:///srv/u/proj")),
        w("vellis-1", Some("ssh://other/srv/u/proj")),
        w("vellis-2", Some("ssh://mini/srv/u")),
        w("vellis-3", Some("ssh://mini/srv/u/proj/sub")),
        w("vellis-4", Some("ssh://alice@mini/srv/u/proj")),
    ];
    assert_eq!(
        root_open_plan(&snapshot, "remote:mini:pid:4101", &not_it, &s(&["main", "vellis-1", "vellis-2", "vellis-3", "vellis-4"])),
        open("ssh://mini/srv/u/proj", Some("remote:mini:pid:4101")),
        "a local window with the same path, another host, a parent, a child and another account are not this root"
    );
    let mut with_it = not_it.clone();
    with_it.push(w("vellis-5", Some("ssh://mini/srv/u/proj/")));
    assert_eq!(
        root_open_plan(&snapshot, "remote:mini:pid:4101", &with_it, &s(&["main"])),
        focus("vellis-5", Some("remote:mini:pid:4101")),
        "the window of the same ssh root comes to the front, handed the row's key (要件108 契約12b)"
    );
    with_it.push(w("vellis-6", Some("ssh://mini//srv/u/proj")));
    assert_eq!(root_open_plan(&snapshot, "remote:mini:bg:d14cba8b", &with_it, &s(&["vellis-5", "vellis-6"])), focus("vellis-5", Some("remote:mini:bg:d14cba8b")), "several: the one used last");
    assert_eq!(root_open_plan(&snapshot, "remote:mini:bg:d14cba8b", &with_it, &[]), focus("vellis-6", Some("remote:mini:bg:d14cba8b")), "… or the newest");

    assert_eq!(root_open_plan(&snapshot, "remote:alice@build:2222:pid:7", &[], &[]), open("ssh://alice@build:2222/srv/app", Some("remote:alice@build:2222:pid:7")), "the host as the machine is named (user and port included)");
    assert_eq!(
        root_open_plan(&snapshot, "remote:alice@build:2222:pid:7", &[w("vellis-9", Some("ssh://alice@build:2222/srv/app"))], &[]),
        focus("vellis-9", Some("remote:alice@build:2222:pid:7"))
    );

    // 同じパスの This Mac の行は、ssh の窓ではなく手元の root を探す。
    assert_eq!(root_open_plan(&snapshot, "pid:4101", &with_it, &[]), focus("main", Some("pid:4101")));
    assert_eq!(root_open_plan(&snapshot, "pid:4101", &[w("vellis-5", Some("ssh://mini/srv/u/proj"))], &[]), open("file:///srv/u/proj", Some("pid:4101")));
}

#[test]
fn ac103_5_a_remote_root_that_is_not_absolute_does_nothing() {
    let bad_roots = ["evil.example/x", ".evil.example/x", "@evil.example/x", ":22/x", "~/proj", "proj", ""];
    let rows: Vec<AgentRow> = bad_roots
        .iter()
        .enumerate()
        .map(|(i, root)| row(&format!("remote:mini:pid:{i}"), Origin::Other { tty: None }, Some(root)))
        .collect();
    let mut rootless = row("remote:mini:pid:99", Origin::Other { tty: None }, None);
    rootless.cwd = None;
    let mut all = rows;
    all.push(rootless);
    let snapshot = snapshot_of(Vec::new(), &[remote("mini", all)]);
    let windows = [w("main", Some("ssh://minievil.example/x")), w("vellis-1", Some("ssh://mini/proj"))];
    for (i, root) in bad_roots.iter().enumerate() {
        assert_eq!(
            root_open_plan(&snapshot, &format!("remote:mini:pid:{i}"), &windows, &s(&["main", "vellis-1"])),
            None,
            "a remote root {root:?} that does not start with / is never glued behind ssh://<host> (it would name another host)"
        );
    }
    assert_eq!(root_open_plan(&snapshot, "remote:mini:pid:99", &windows, &[]), None, "a remote row without a root does nothing (契約1 の 4)");
}

// ---------------------------------------------------------------------------
// AC-103-6 スナップショットに無い key は何もしない・key をパスとして読まない(契約4 の 1・2)
// ---------------------------------------------------------------------------

#[test]
fn ac103_6_a_key_not_in_the_snapshot_does_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let proj = real_dir(dir.path(), "proj");
    let uri = format!("file://{proj}");
    let snapshot = snapshot_of(
        vec![row("pid:4101", tmux(), Some(&proj)), row("terminal:7", vellis(7, "main"), Some(&proj))],
        &[remote("mini", vec![row("remote:mini:pid:4101", Origin::Other { tty: None }, Some("/srv/u/proj"))])],
    );
    let windows = [w("main", Some(&uri)), w("vellis-1", Some("ssh://mini/srv/u/proj")), w("vellis-2", Some("file:///etc"))];
    let order = s(&["main", "vellis-1", "vellis-2"]);
    assert_eq!(root_open_plan(&snapshot, "pid:4101", &windows, &order), focus("main", Some("pid:4101")), "test setup: a key of the list is planned");

    let as_path_keys = [proj.as_str(), uri.as_str(), "/etc", "file:///etc", "ssh://mini/srv/u/proj", "ssh://evil.example/x", "../../etc", "~"];
    let stale_keys = ["", " ", "pid:4102", "pid:41011", "pid:410", "PID:4101", "terminal:8", "remote:mini:pid:4102", "remote:other:pid:4101", "mini:pid:4101", "pid:4101 ", " pid:4101"];
    for key in as_path_keys.iter().chain(stale_keys.iter()) {
        assert_eq!(root_open_plan(&snapshot, key, &windows, &order), None, "{key:?} is not a row of the latest list: nothing happens, and it is never read as a path");
        assert_eq!(root_open_plan(&snapshot, key, &[], &[]), None, "{key:?}: no window is opened for it either");
    }
    let empty = snapshot_of(Vec::new(), &[]);
    assert_eq!(root_open_plan(&empty, "pid:4101", &windows, &order), None, "the row is gone from the list");
}

// ---------------------------------------------------------------------------
// AC-103-7 の Rust の部分: root の窓が開いている行(契約3 の 2 の出し分けのもと)
// ---------------------------------------------------------------------------

#[test]
fn ac103_7_the_rows_whose_root_window_is_open_are_listed_by_key() {
    let dir = tempfile::tempdir().unwrap();
    let proj = real_dir(dir.path(), "proj");
    let other = real_dir(dir.path(), "other");
    let link = format!("{}/link", text(&dir.path().canonicalize().unwrap()));
    std::os::unix::fs::symlink(&proj, &link).unwrap();
    let mut rootless = row("pid:5", Origin::Other { tty: None }, None);
    rootless.cwd = None;
    let local = vec![
        row("pid:1", tmux(), Some(&proj)),
        row("bg:d14cba8b", Origin::Background { tty: None }, Some(&link)),
        row("pid:3", Origin::App { name: "iTerm".into(), tty: None }, Some(&other)),
        row("terminal:7", vellis(7, "main"), Some(&proj)),
        rootless,
    ];
    let far = vec![
        row("remote:mini:pid:9", Origin::Tmux { tty: None, session: None }, Some("/srv/u/proj")),
        row("remote:mini:pid:10", Origin::Other { tty: None }, Some("/srv/u/else")),
    ];
    let snapshot = snapshot_of(local, &[remote("mini", far)]);
    let keys = |windows: &[WindowRoot]| key_set(&snapshot, windows);

    assert_eq!(keys(&[]), set(&[]), "no window: every row would open a new one");
    let windows = vec![
        w("main", Some(&format!("file://{proj}"))),
        w("vellis-1", Some("ssh://mini/srv/u/proj/")),
        w("vellis-2", None),
        w("print-1", Some(&format!("file://{other}"))),
        w("agents", Some(&format!("file://{other}"))),
    ];
    assert_eq!(
        keys(&windows[..]),
        set(&["pid:1", "bg:d14cba8b", "remote:mini:pid:9"]),
        "the rows whose press would bring a window to the front: not the Vellis row (it goes to its tab), not a row without a root, not a root shown only by a print or the Agents window"
    );
    for key in ["pid:1", "bg:d14cba8b", "remote:mini:pid:9"] {
        assert!(matches!(root_open_plan(&snapshot, key, &windows, &[]), Some(RootOpenPlan::Focus { .. })), "{key}: listed exactly when the plan is Focus");
    }
    for key in ["pid:3", "remote:mini:pid:10"] {
        assert!(matches!(root_open_plan(&snapshot, key, &windows, &[]), Some(RootOpenPlan::Open { .. })), "{key}: not listed exactly when the plan is Open");
    }
    let mut more = windows.clone();
    more.push(w("vellis-3", Some(&other)));
    more.push(w("vellis-4", Some("ssh://mini/srv/u/else")));
    assert_eq!(keys(&more[..]), set(&["pid:1", "bg:d14cba8b", "pid:3", "remote:mini:pid:9", "remote:mini:pid:10"]));
}

// ---------------------------------------------------------------------------
// AC-103-1 追補(周回2b): 履歴の選択画面の窓は、利用者が root を選ぶまで root が無い(契約2 の 6)
// ---------------------------------------------------------------------------

/// `init_window`(commands/app.rs)が窓の root を決めた所と同じ動き: 初めに「まだ開けていない」と控え(周回3)、`root_uri` をじかに書き、
/// 選んだ印を消し(窓のページが始まり直した)、開けたので控えを消す(周回3)。
fn init_window_settles(wm: &mut WindowManager<MockRuntime>, label: &str, root: &str) {
    let state = wm.get_mut(label).unwrap_or_else(|| panic!("{label} is registered"));
    state.mark_root_failed();
    state.root_uri = Some(Uri::parse(root).expect("a root URI"));
    state.clear_root_selected();
    state.clear_root_failed();
}

/// `init_window` が root を開けずに Err で返った所と同じ動き(周回3): 初めの控えが残る。`root_uri` も選んだ印も書かれない。
fn init_window_fails(wm: &mut WindowManager<MockRuntime>, label: &str) {
    wm.get_mut(label).unwrap_or_else(|| panic!("{label} is registered")).mark_root_failed();
}

/// `set_root`(commands/root.rs)と、窓が確かめた後の `vellis -r`(ipc/handler.rs の `handle_switch_root`)と同じ動き: `root_uri` を書き、選んだ印を付け、
/// 開けなかった控えを消す(周回3)。
fn user_selects_root(wm: &mut WindowManager<MockRuntime>, label: &str, root: &str) {
    let state = wm.get_mut(label).unwrap_or_else(|| panic!("{label} is registered"));
    state.root_uri = Some(Uri::parse(root).expect("a root URI"));
    state.mark_root_selected();
    state.clear_root_failed();
}

/// 窓が自分で持っている root(`root_uri`。窓自身の command=一覧・保存・ターミナル・フォルダの監視が読む値)。
fn stored_root(wm: &WindowManager<MockRuntime>, label: &str) -> Option<String> {
    wm.get(label).and_then(|state| state.root_uri.as_ref().map(|uri| uri.raw.clone()))
}

#[test]
fn ac103_1_a_history_picker_is_not_the_window_of_the_folder_the_app_was_started_in() {
    let dir = tempfile::tempdir().unwrap();
    let launch = real_dir(dir.path(), "launch");
    let launch_uri = format!("file://{launch}");
    let snapshot = snapshot_of(vec![row("pid:1", tmux(), Some(&launch)), row("bg:d14cba8b", Origin::Background { tty: None }, Some(&launch))], &[]);

    // 引数なしの起動・File ▸ New Window・`vellis --marks`(サイドバーの指定はパスの引数ではない)= どれも履歴の選択画面を出す窓。
    let mut wm: WindowManager<MockRuntime> = WindowManager::new();
    wm.register_window("main".to_string(), WindowArgs::default());
    let new_window = wm.register_new_window(None, None);
    let with_flag = wm.next_label();
    wm.register_window(with_flag.clone(), WindowArgs { show_marks: true, ..WindowArgs::default() });
    let pickers = ["main".to_string(), new_window, with_flag];
    for label in &pickers {
        assert!(wm.get(label).expect("registered").initial_args.needs_root_selection(), "test setup: {label} shows the history picker");
        assert_eq!(root_in(&wm.window_roots(), label), None, "{label}: no root before init_window (as before)");
    }

    // init_window は、選択画面の後ろに起動したフォルダを入れる。
    for label in &pickers {
        init_window_settles(&mut wm, label, &launch_uri);
    }
    let roots = wm.window_roots();
    let order = wm.focus_order();
    assert_eq!(roots.len(), 3, "one entry per registered window: {roots:?}");
    for label in &pickers {
        assert_eq!(
            stored_root(&wm, label),
            Some(launch_uri.clone()),
            "{label}: init_window still stores the folder the app was started in (the window's own commands read it; unchanged)"
        );
        assert_eq!(root_in(&roots, label), None, "{label}: a history picker has no root until the user selects one (契約2 の 6)");
    }
    for spelling in [launch.clone(), format!("{launch}/"), launch_uri.clone()] {
        assert_eq!(window_for_root(&roots, &order, &spelling), None, "{spelling:?}: no picker is the window of the folder the app was started in");
    }
    assert_eq!(
        root_open_plan(&snapshot, "pid:1", &roots, &order),
        open(&launch_uri, Some("pid:1")),
        "a press on a row of that folder opens a new window (it does not bring a picker to the front)"
    );
    assert_eq!(root_open_plan(&snapshot, "bg:d14cba8b", &roots, &order), open(&launch_uri, Some("bg:d14cba8b")));
    assert_eq!(key_set(&snapshot, &roots), set(&[]), "the rows say Open, not Show: no window shows that folder");

    // そのフォルダを本当に開いている窓があれば、その窓だけが見つかる(選択画面の窓のほうが最後に使われていても)。
    let shown = wm.register_new_window(None, Some(launch_uri.clone()));
    init_window_settles(&mut wm, &shown, &launch_uri);
    wm.set_active("main");
    let roots = wm.window_roots();
    let order = wm.focus_order();
    assert_eq!(order.first().map(String::as_str), Some("main"), "test setup: a picker was used last");
    assert_eq!(window_for_root(&roots, &order, &launch), some(&shown), "the window that shows the folder, not the picker used last");
    assert_eq!(root_open_plan(&snapshot, "pid:1", &roots, &order), focus(&shown, Some("pid:1")));
    assert_eq!(key_set(&snapshot, &roots), set(&["pid:1", "bg:d14cba8b"]));
}

#[test]
fn ac103_1_a_picker_window_is_found_by_the_root_the_user_selected_even_when_it_is_the_launch_folder() {
    let dir = tempfile::tempdir().unwrap();
    let launch = real_dir(dir.path(), "launch");
    let chosen = real_dir(dir.path(), "chosen");
    let (launch_uri, chosen_uri) = (format!("file://{launch}"), format!("file://{chosen}"));
    let snapshot = snapshot_of(vec![row("pid:1", tmux(), Some(&launch)), row("pid:2", tmux(), Some(&chosen))], &[]);

    let mut wm: WindowManager<MockRuntime> = WindowManager::new();
    wm.register_window("main".to_string(), WindowArgs::default());
    let other = wm.register_new_window(None, None);
    init_window_settles(&mut wm, "main", &launch_uri);
    init_window_settles(&mut wm, &other, &launch_uri);
    assert_eq!(key_set(&snapshot, &wm.window_roots()), set(&[]), "two pickers: no row has a window yet");

    // 選択画面で root を選ぶ(set_root。`vellis -r` も同じ印を付ける)。
    user_selects_root(&mut wm, "main", &chosen_uri);
    let roots = wm.window_roots();
    let order = wm.focus_order();
    assert_eq!(root_in(&roots, "main"), Some(chosen_uri.as_str()), "the root the user selected");
    assert_eq!(root_in(&roots, &other), None, "the other picker is still a picker");
    assert_eq!(window_for_root(&roots, &order, &chosen), some("main"));
    assert_eq!(window_for_root(&roots, &order, &launch), None, "main moved on from the launch folder, and the other window never selected it");
    assert_eq!(root_open_plan(&snapshot, "pid:2", &roots, &order), focus("main", Some("pid:2")));
    assert_eq!(root_open_plan(&snapshot, "pid:1", &roots, &order), open(&launch_uri, Some("pid:1")));
    assert_eq!(key_set(&snapshot, &roots), set(&["pid:2"]));

    // 選んだ root が、起動したフォルダそのものでも見つかる(`root_uri` の文字は選ぶ前と同じ=文字の比べでは見分けられない)。
    assert_eq!(stored_root(&wm, &other), Some(launch_uri.clone()), "test setup: behind the picker root_uri already reads the launch folder");
    user_selects_root(&mut wm, &other, &launch_uri);
    assert_eq!(stored_root(&wm, &other), Some(launch_uri.clone()), "test setup: … and it reads the same after the selection");
    let roots = wm.window_roots();
    let order = wm.focus_order();
    assert_eq!(
        root_in(&roots, &other),
        Some(launch_uri.as_str()),
        "selected: the window of that folder, although root_uri reads as it did behind the picker"
    );
    assert_eq!(window_for_root(&roots, &order, &launch), some(&other));
    assert_eq!(root_open_plan(&snapshot, "pid:1", &roots, &order), focus(&other, Some("pid:1")));
    assert_eq!(key_set(&snapshot, &roots), set(&["pid:1", "pid:2"]));

    // 選んだ後の切り替え(Explorer の ↑・Open Folder…・vellis -r)は、今までどおり新しい root で比べる(契約2 の 3)。
    user_selects_root(&mut wm, "main", &launch_uri);
    let roots = wm.window_roots();
    assert_eq!(window_for_root(&roots, &wm.focus_order(), &chosen), None, "no window shows the chosen folder any more");
    assert_eq!(window_for_root(&roots, &wm.focus_order(), &launch), some(&other), "two windows of the launch folder: the one used last");
    wm.set_active("main");
    assert_eq!(window_for_root(&wm.window_roots(), &wm.focus_order(), &launch), some("main"));
}

#[test]
fn ac103_1_windows_opened_on_a_root_or_a_file_are_found_after_init_window_as_before() {
    let dir = tempfile::tempdir().unwrap();
    let proj = real_dir(dir.path(), "proj");
    let docs = real_dir(dir.path(), "docs");
    let site = real_dir(dir.path(), "site");
    let copy = real_dir(dir.path(), "copy");
    let uri = |path: &str| format!("file://{path}");
    let note = format!("{}/notes.md", uri(&docs));

    // root を指定(要件59・`vellis <フォルダ>`・本要件の新しい窓)・ファイルを指定(`vellis <ファイル>`)・Web のタブの Move Tab to New Window・窓の複製。
    let mut wm: WindowManager<MockRuntime> = WindowManager::new();
    let on_root = wm.register_new_window(None, Some(uri(&proj)));
    let on_file = wm.register_new_window(Some(note.clone()), None);
    let on_web = wm.register_new_window_for_web(Some(uri(&site)), "https://example.com/".to_string());
    let duplicate = wm.register_new_window_with_dirs(Some(format!("{}/a.md", uri(&copy))), Some(uri(&copy)), vec![format!("{}/sub", uri(&copy))]);

    // init_window: 渡された root はそのまま・ファイルで開いた窓は親フォルダを root にする。
    let parent = Uri::parse(&note).unwrap().parent().expect("a file has a parent folder").raw;
    assert_eq!(parent, uri(&docs), "test setup: the root init_window derives for a window opened on a file");
    let settled: Vec<(String, String, String)> = vec![
        (on_root.clone(), uri(&proj), proj.clone()),
        (on_file.clone(), parent, docs.clone()),
        (on_web.clone(), uri(&site), site.clone()),
        (duplicate.clone(), uri(&copy), copy.clone()),
    ];
    for (label, root, _) in &settled {
        assert!(!wm.get(label).expect("registered").initial_args.needs_root_selection(), "test setup: {label} was opened on a root or a file");
        init_window_settles(&mut wm, label, root);
    }
    let roots = wm.window_roots();
    let order = wm.focus_order();
    for (label, root, path) in &settled {
        assert_eq!(
            root_in(&roots, label),
            Some(root.as_str()),
            "{label}: not a history picker — found by the root init_window settled, with nothing selected"
        );
        assert_eq!(window_for_root(&roots, &order, path), some(label));
    }
    let snapshot = snapshot_of(vec![row("pid:1", tmux(), Some(&proj)), row("pid:2", tmux(), Some(&docs))], &[]);
    assert_eq!(root_open_plan(&snapshot, "pid:1", &roots, &order), focus(&on_root, Some("pid:1")));
    assert_eq!(root_open_plan(&snapshot, "pid:2", &roots, &order), focus(&on_file, Some("pid:2")));
    assert_eq!(key_set(&snapshot, &roots), set(&["pid:1", "pid:2"]));

    // こういう窓は選んだ印に左右されない: root を切り替えれば新しい root(契約2 の 3)、ページが始まり直せば(読み直し)開いたときの root。
    user_selects_root(&mut wm, &on_root, &uri(&docs));
    assert_eq!(window_for_root(&wm.window_roots(), &wm.focus_order(), &proj), None, "the window left its first root");
    wm.set_active(&on_root);
    assert_eq!(window_for_root(&wm.window_roots(), &wm.focus_order(), &docs), some(&on_root), "… and is found by the new one");
    init_window_settles(&mut wm, &on_root, &uri(&proj));
    assert_eq!(
        root_in(&wm.window_roots(), &on_root),
        Some(uri(&proj).as_str()),
        "a reload of a window opened on a root: init_window settles that root again and the window is found by it"
    );
    assert_eq!(window_for_root(&wm.window_roots(), &wm.focus_order(), &proj), some(&on_root));
}

#[test]
fn ac103_1_a_page_that_starts_over_is_a_picker_again_until_a_root_is_selected_again() {
    let dir = tempfile::tempdir().unwrap();
    let launch = real_dir(dir.path(), "launch");
    let chosen = real_dir(dir.path(), "chosen");
    let (launch_uri, chosen_uri) = (format!("file://{launch}"), format!("file://{chosen}"));

    let mut wm: WindowManager<MockRuntime> = WindowManager::new();
    wm.register_window("main".to_string(), WindowArgs::default());
    init_window_settles(&mut wm, "main", &launch_uri);
    user_selects_root(&mut wm, "main", &chosen_uri);
    assert_eq!(window_for_root(&wm.window_roots(), &wm.focus_order(), &chosen), some("main"), "test setup: the window of the selected root");

    // ページの読み直し: init_window がもう一度走り、起動したフォルダを入れ直す(選んだ root は、控えからの set_root で戻る=要件10)。
    init_window_settles(&mut wm, "main", &launch_uri);
    let roots = wm.window_roots();
    assert_eq!(stored_root(&wm, "main"), Some(launch_uri.clone()), "test setup: init_window stored the launch folder again");
    assert_eq!(root_in(&roots, "main"), None, "the page started over: nothing is selected yet, so the window has no root");
    assert_eq!(window_for_root(&roots, &wm.focus_order(), &launch), None, "… it is not the window of the launch folder");
    assert_eq!(window_for_root(&roots, &wm.focus_order(), &chosen), None, "… nor of the root it had before the reload");

    // 控えから戻せた(set_root)→ また選んだ root の窓。戻せなかった窓は選択画面に戻る(上の状態のまま)。
    user_selects_root(&mut wm, "main", &chosen_uri);
    assert_eq!(window_for_root(&wm.window_roots(), &wm.focus_order(), &chosen), some("main"));
    assert_eq!(window_for_root(&wm.window_roots(), &wm.focus_order(), &launch), None);
}

// ---------------------------------------------------------------------------
// AC-103-1 追補(周回3): root を開けなかった窓は、その root の窓として数えない(契約2 の 6・契約1 の 5)
// ---------------------------------------------------------------------------

#[test]
fn ac103_1_a_window_that_could_not_open_its_root_is_the_window_of_no_root() {
    let dir = tempfile::tempdir().unwrap();
    let base = text(&dir.path().canonicalize().unwrap());
    let gone = format!("{base}/gone");
    let gone_uri = format!("file://{gone}");
    assert!(!Path::new(&gone).exists(), "test setup: the folder does not exist");
    let snapshot = snapshot_of(vec![row("bg:d14cba8b", Origin::Background { tty: None }, Some(&gone)), row("pid:1", tmux(), Some(&gone))], &[]);

    let mut wm: WindowManager<MockRuntime> = WindowManager::new();
    wm.register_window("main".to_string(), WindowArgs::default());
    init_window_settles(&mut wm, "main", &format!("file://{base}"));

    // 行を押して新しい窓ができた所(create_window が登録した。ページはまだ始まっていない)。
    let opened = wm.register_new_window(None, Some(gone_uri.clone()));
    let roots = wm.window_roots();
    let order = wm.focus_order();
    assert_eq!(
        root_in(&roots, &opened),
        Some(gone_uri.as_str()),
        "a window that has not started yet is found by the root it was opened with, as before (a second press makes no second window)"
    );
    assert_eq!(root_open_plan(&snapshot, "pid:1", &roots, &order), focus(&opened, Some("pid:1")));
    assert_eq!(key_set(&snapshot, &roots), set(&["bg:d14cba8b", "pid:1"]));

    // ページが始まり、init_window はフォルダを読めずに Err で返った。窓は選択画面に注記を出している(要件71)。
    init_window_fails(&mut wm, &opened);
    let roots = wm.window_roots();
    let order = wm.focus_order();
    assert_eq!(roots.len(), 2, "the window is still registered and listed: {roots:?}");
    assert_eq!(stored_root(&wm, &opened), None, "test setup: init_window stored no root");
    assert_eq!(
        wm.get(&opened).expect("registered").initial_args.root.as_deref(),
        Some(gone_uri.as_str()),
        "test setup: the arguments the window was opened with still name the root (they are not rewritten)"
    );
    assert_eq!(root_in(&roots, &opened), None, "a window that could not open its root is the window of no root (契約2 の 6)");
    for spelling in [gone.clone(), format!("{gone}/"), gone_uri.clone()] {
        assert_eq!(window_for_root(&roots, &order, &spelling), None, "{spelling:?}: the window that shows the note is not found");
    }
    for key in ["bg:d14cba8b", "pid:1"] {
        assert_eq!(
            root_open_plan(&snapshot, key, &roots, &order),
            open(&gone_uri, Some(key)),
            "{key}: a press opens a window for the root again (it does not bring the window with the note to the front)"
        );
    }
    assert_eq!(key_set(&snapshot, &roots), set(&[]), "the rows say Open, not Show: no window shows that folder");

    // もう一度失敗しても(読み直し)同じ。
    init_window_fails(&mut wm, &opened);
    assert_eq!(root_in(&wm.window_roots(), &opened), None);
    assert_eq!(key_set(&snapshot, &wm.window_roots()), set(&[]));

    // ssh の root(つながらなかった)も同じ。
    // 要件108 ステージ2 契約12b で改め・R6・由谷の指示 2026-12-13: リモートの行も行き先の窓にセッションの key を渡す
    // (もとは `focus(&far, None)`・`open("ssh://mini/srv/u/proj", None)`)。
    let far_snapshot = snapshot_of(Vec::new(), &[remote("mini", vec![row("remote:mini:pid:9", Origin::Other { tty: None }, Some("/srv/u/proj"))])]);
    let far = wm.register_new_window(None, Some("ssh://mini/srv/u/proj".to_string()));
    assert_eq!(
        root_open_plan(&far_snapshot, "remote:mini:pid:9", &wm.window_roots(), &wm.focus_order()),
        focus(&far, Some("remote:mini:pid:9")),
        "test setup: while the window starts it is the window of the ssh root"
    );
    init_window_fails(&mut wm, &far);
    assert_eq!(
        root_open_plan(&far_snapshot, "remote:mini:pid:9", &wm.window_roots(), &wm.focus_order()),
        open("ssh://mini/srv/u/proj", Some("remote:mini:pid:9")),
        "a host that could not be reached: the window with the note is not the window of that root"
    );
    assert_eq!(key_set(&far_snapshot, &wm.window_roots()), set(&[]));

    // ファイルで開いた窓(root は init_window が親から決める)は、失敗の前も後も root が無い。
    let on_file = wm.register_new_window(Some(format!("{gone_uri}/notes.md")), None);
    assert_eq!(root_in(&wm.window_roots(), &on_file), None);
    init_window_fails(&mut wm, &on_file);
    assert_eq!(root_in(&wm.window_roots(), &on_file), None);
}

#[test]
fn ac103_1_a_window_whose_root_went_away_is_not_found_while_its_page_shows_the_note() {
    let dir = tempfile::tempdir().unwrap();
    let proj = real_dir(dir.path(), "proj");
    let docs = real_dir(dir.path(), "docs");
    let (proj_uri, docs_uri) = (format!("file://{proj}"), format!("file://{docs}"));
    let snapshot = snapshot_of(vec![row("pid:1", tmux(), Some(&proj)), row("pid:2", tmux(), Some(&docs))], &[]);

    // root を開いて使っていた窓。
    let mut wm: WindowManager<MockRuntime> = WindowManager::new();
    let label = wm.register_new_window(None, Some(proj_uri.clone()));
    init_window_settles(&mut wm, &label, &proj_uri);
    assert_eq!(root_open_plan(&snapshot, "pid:1", &wm.window_roots(), &wm.focus_order()), focus(&label, Some("pid:1")), "test setup: the window of the root");

    // ページの読み直し(要件10)。今度は root を開けなかった(フォルダが消えた・外れたボリューム・権限)。前の root_uri は残っている。
    init_window_fails(&mut wm, &label);
    let roots = wm.window_roots();
    let order = wm.focus_order();
    assert_eq!(stored_root(&wm, &label), Some(proj_uri.clone()), "the note does not erase root_uri (the window's own commands read it)");
    assert_eq!(
        root_in(&roots, &label),
        None,
        "the page shows the note, not the folder: the window is not found, although root_uri and the arguments still name the root"
    );
    assert_eq!(window_for_root(&roots, &order, &proj), None);
    assert_eq!(root_open_plan(&snapshot, "pid:1", &roots, &order), open(&proj_uri, Some("pid:1")));
    assert_eq!(key_set(&snapshot, &roots), set(&[]));

    // root を切り替えて使っていた窓(選んだ印は無い=引数つきで開いた窓)も、読み直しで失敗している間は、前の root でも切り替えた root でも見つからない。
    let moved = wm.register_new_window(None, Some(proj_uri.clone()));
    init_window_settles(&mut wm, &moved, &proj_uri);
    user_selects_root(&mut wm, &moved, &docs_uri);
    assert_eq!(window_for_root(&wm.window_roots(), &wm.focus_order(), &docs), some(&moved), "test setup: found by the root it switched to");
    init_window_fails(&mut wm, &moved);
    let roots = wm.window_roots();
    assert_eq!(stored_root(&wm, &moved), Some(docs_uri.clone()), "test setup: root_uri still reads the root it had");
    assert_eq!(root_in(&roots, &moved), None);
    assert_eq!(window_for_root(&roots, &wm.focus_order(), &docs), None);
    assert_eq!(window_for_root(&roots, &wm.focus_order(), &proj), None);
    assert_eq!(root_open_plan(&snapshot, "pid:2", &roots, &wm.focus_order()), open(&docs_uri, Some("pid:2")));
}

#[test]
fn ac103_1_a_failed_window_is_found_again_once_its_page_opens_a_root() {
    let dir = tempfile::tempdir().unwrap();
    let base = text(&dir.path().canonicalize().unwrap());
    let proj = real_dir(dir.path(), "proj");
    let docs = real_dir(dir.path(), "docs");
    let launch = real_dir(dir.path(), "launch");
    let gone = format!("{base}/gone");
    let uri = |path: &str| format!("file://{path}");
    let snapshot = snapshot_of(vec![row("pid:1", tmux(), Some(&proj)), row("pid:2", tmux(), Some(&docs)), row("pid:3", tmux(), Some(&gone))], &[]);

    // (1) 読み直したら開けた: init_window が控えを消す。開いたときの root の窓として、また見つかる。
    let mut wm: WindowManager<MockRuntime> = WindowManager::new();
    let reloaded = wm.register_new_window(None, Some(uri(&proj)));
    init_window_fails(&mut wm, &reloaded);
    assert_eq!(root_open_plan(&snapshot, "pid:1", &wm.window_roots(), &wm.focus_order()), open(&uri(&proj), Some("pid:1")), "test setup: not found while it failed");
    init_window_settles(&mut wm, &reloaded, &uri(&proj));
    let roots = wm.window_roots();
    assert_eq!(root_in(&roots, &reloaded), Some(uri(&proj).as_str()), "the page opened the root this time: the window of that root again");
    assert_eq!(root_open_plan(&snapshot, "pid:1", &roots, &wm.focus_order()), focus(&reloaded, Some("pid:1")));
    assert_eq!(key_set(&snapshot, &roots), set(&["pid:1"]));

    // (2) 注記の出ている選択画面で root を選んだ(set_root・確かめた後の vellis -r): 選んだ root の窓。開けなかった root の窓ではない。
    let picked = wm.register_new_window(None, Some(uri(&gone)));
    init_window_fails(&mut wm, &picked);
    user_selects_root(&mut wm, &picked, &uri(&docs));
    let roots = wm.window_roots();
    let order = wm.focus_order();
    assert_eq!(root_in(&roots, &picked), Some(uri(&docs).as_str()), "the root the user selected on the picker that shows the note");
    assert_eq!(window_for_root(&roots, &order, &docs), some(&picked));
    assert_eq!(window_for_root(&roots, &order, &gone), None, "it never opened the root it was made for");
    assert_eq!(root_open_plan(&snapshot, "pid:2", &roots, &order), focus(&picked, Some("pid:2")));
    assert_eq!(root_open_plan(&snapshot, "pid:3", &roots, &order), open(&uri(&gone), Some("pid:3")));
    assert_eq!(key_set(&snapshot, &roots), set(&["pid:1", "pid:2"]));

    // (3) 履歴の選択画面を出す窓(引数なし)。起動で失敗 → root を選ぶ → 読み直しで失敗 → 読み直しで開けた(選択画面に戻る=周回2b)→ もう一度選ぶ。
    wm.register_window("main".to_string(), WindowArgs::default());
    init_window_fails(&mut wm, "main");
    assert_eq!(root_in(&wm.window_roots(), "main"), None);
    user_selects_root(&mut wm, "main", &uri(&launch));
    assert_eq!(root_in(&wm.window_roots(), "main"), Some(uri(&launch).as_str()), "selecting a root on the failed picker makes it the window of that root");
    init_window_fails(&mut wm, "main");
    assert_eq!(
        root_in(&wm.window_roots(), "main"),
        None,
        "a page that could not start has no root, whatever was selected before the reload (root_uri and the selected mark are still there)"
    );
    init_window_settles(&mut wm, "main", &uri(&launch));
    assert_eq!(root_in(&wm.window_roots(), "main"), None, "started again: a history picker until a root is selected again (周回2b, unchanged)");
    user_selects_root(&mut wm, "main", &uri(&launch));
    assert_eq!(window_for_root(&wm.window_roots(), &wm.focus_order(), &launch), some("main"));

    // 控えを消すだけでは何も選んだことにならない・root も作らない(消した後は、控えの無い窓の決まりのまま)。
    let picker = wm.register_new_window(None, None);
    init_window_settles(&mut wm, &picker, &uri(&launch));
    wm.get_mut(&picker).expect("registered").clear_root_failed();
    assert_eq!(root_in(&wm.window_roots(), &picker), None, "clearing the note selects nothing: still a history picker");
    let starting = wm.register_new_window(None, Some(uri(&gone)));
    init_window_fails(&mut wm, &starting);
    wm.get_mut(&starting).expect("registered").clear_root_failed();
    assert_eq!(
        root_in(&wm.window_roots(), &starting),
        Some(uri(&gone).as_str()),
        "without the note the window follows the rules it followed before (the root it was opened with)"
    );
}

#[test]
fn ac103_1_a_failed_window_never_hides_a_window_that_shows_the_root() {
    let dir = tempfile::tempdir().unwrap();
    let proj = real_dir(dir.path(), "proj");
    let proj_uri = format!("file://{proj}");
    let snapshot = snapshot_of(vec![row("pid:1", tmux(), Some(&proj))], &[]);

    let mut wm: WindowManager<MockRuntime> = WindowManager::new();
    let shown = wm.register_new_window(None, Some(proj_uri.clone()));
    init_window_settles(&mut wm, &shown, &proj_uri);
    let failed = wm.register_new_window(None, Some(proj_uri.clone()));
    init_window_fails(&mut wm, &failed);
    wm.set_active(&failed);
    let roots = wm.window_roots();
    let order = wm.focus_order();
    assert_eq!(order.first(), Some(&failed), "test setup: the window with the note was used last");
    assert_eq!(window_for_root(&roots, &order, &proj), some(&shown), "the window that shows the root, not the one with the note (although it was used last)");
    assert_eq!(root_open_plan(&snapshot, "pid:1", &roots, &order), focus(&shown, Some("pid:1")));
    assert_eq!(key_set(&snapshot, &roots), set(&["pid:1"]));

    // root を出している窓が閉じたら、残っているのは注記の窓だけ=その root の窓は無い。
    wm.unregister_window(&shown);
    let roots = wm.window_roots();
    assert_eq!(roots.len(), 1, "test setup: only the window with the note is left: {roots:?}");
    assert_eq!(root_open_plan(&snapshot, "pid:1", &roots, &wm.focus_order()), open(&proj_uri, Some("pid:1")));
    assert_eq!(key_set(&snapshot, &roots), set(&[]));
}

// ---------------------------------------------------------------------------
// AC-103-3 追補(周回3): 押した行を扱うのは 1 つずつ(確かめ 1 回目の指摘 1)。command の本体がその順番かどうかは acceptance_req103b.rs の走査と実機のゲート
// ---------------------------------------------------------------------------

/// 今、順番(`AgentRootPending::opening()`)をだれかが持っているか。待たずに 1 回だけ試す(取れたらすぐ返す)。
async fn turn_is_taken(pending: &AgentRootPending) -> bool {
    tokio::select! {
        biased;
        _turn = pending.opening() => false,
        _ = std::future::ready(()) => true,
    }
}

#[tokio::test]
async fn ac103_3_one_press_at_a_time_holds_the_turn() {
    let pending = AgentRootPending::default();
    assert!(!turn_is_taken(&pending).await, "nobody holds the turn at first");
    let first = pending.opening().await;
    assert!(turn_is_taken(&pending).await, "while one press holds the turn, the next one waits (it does not read the windows yet)");
    assert!(turn_is_taken(&pending).await, "… however often it asks");
    // 引き渡しの置き場は順番の後ろに無い(順番を持った押下が、作った窓に key を残す)。
    pending.set("vellis-1", "pid:1");
    drop(first);
    assert!(!turn_is_taken(&pending).await, "the turn is free once the press before is done");
    let second = pending.opening().await;
    assert!(turn_is_taken(&pending).await, "… and taken again by the next");
    assert_eq!(pending.take("vellis-1"), some("pid:1"), "the key left under the turn is there for the new window");
    drop(second);
    assert!(!turn_is_taken(&pending).await);
}

/// 1 回の押下の写し= `agents_open_root`(commands/agent_root.rs)が約束の順番で行うこと: 順番を取る → 窓の一覧を読む → 決める → 新しい窓を登録して
/// (`create_window` が `WindowManager` に登録する所まで)行の key を残す。`turn_first` が偽なら、直す前の順番(読んで決めた後、窓を作る所でだけ順番を取る)。
/// 途中の `yield_now` は、本物の command の `.await`(ロック・`spawn_blocking`・`create_window`)で、ほかの押下が進む所。
async fn press(
    turn_first: bool,
    pending: &AgentRootPending,
    wm: &tokio::sync::Mutex<WindowManager<MockRuntime>>,
    snapshot: &AgentsSnapshot,
    key: &str,
) -> &'static str {
    let early = if turn_first { Some(pending.opening().await) } else { None };
    let (windows, order) = {
        let manager = wm.lock().await;
        (manager.window_roots(), manager.focus_order())
    };
    tokio::task::yield_now().await;
    let plan = root_open_plan(snapshot, key, &windows, &order);
    tokio::task::yield_now().await;
    let answer = match plan {
        Some(RootOpenPlan::Open { root, session_key }) => {
            let late = if turn_first { None } else { Some(pending.opening().await) };
            let label = wm.lock().await.register_new_window(None, Some(root));
            tokio::task::yield_now().await;
            if let Some(key) = session_key {
                pending.set(&label, &key);
            }
            drop(late);
            "opened"
        }
        Some(RootOpenPlan::Focus { .. }) => "focused",
        other => panic!("test setup: a row with a root opens or shows a window: {other:?}"),
    };
    drop(early);
    answer
}

/// 4 つの押下を同時に送る(Agents の窓のページが 1 度に 4 回 `invoke` したのと同じ)。答え・窓の一覧・引き渡しの置き場を返す。
async fn press_together(turn_first: bool, snapshot: &AgentsSnapshot, keys: [&str; 4]) -> (Vec<&'static str>, Vec<WindowRoot>, AgentRootPending) {
    let pending = AgentRootPending::default();
    let wm = tokio::sync::Mutex::new(WindowManager::<MockRuntime>::new());
    wm.lock().await.register_window("main".to_string(), WindowArgs::default());
    let (a, b, c, d) = tokio::join!(
        press(turn_first, &pending, &wm, snapshot, keys[0]),
        press(turn_first, &pending, &wm, snapshot, keys[1]),
        press(turn_first, &pending, &wm, snapshot, keys[2]),
        press(turn_first, &pending, &wm, snapshot, keys[3]),
    );
    let roots = wm.lock().await.window_roots();
    (vec![a, b, c, d], roots, pending)
}

#[tokio::test]
async fn ac103_3_one_press_at_a_time_opens_one_window_for_a_root_however_many_are_sent_together() {
    let dir = tempfile::tempdir().unwrap();
    let proj = real_dir(dir.path(), "proj");
    let sub = real_dir(dir.path(), "proj/src");
    let proj_uri = format!("file://{proj}");
    // 同じ root の 2 行(2 つ目は root の下のフォルダで動いている)。
    let mut second = row("bg:22222222", Origin::Background { tty: None }, Some(&proj));
    second.cwd = Some(sub);
    let snapshot = snapshot_of(vec![row("bg:11111111", Origin::Background { tty: None }, Some(&proj)), second], &[]);

    for keys in [["bg:11111111"; 4], ["bg:11111111", "bg:22222222", "bg:11111111", "bg:22222222"]] {
        let of_root = |roots: &[WindowRoot]| -> Vec<String> {
            roots.iter().filter(|w| w.root.as_deref() == Some(proj_uri.as_str())).map(|w| w.label.clone()).collect()
        };

        // 直す前の順番では、4 つとも窓が登録される前に決めてしまう(=この写しの押下が本当に重なっていることの確かめ)。
        let (answers, roots, _) = press_together(false, &snapshot, keys).await;
        assert_eq!(
            answers,
            ["opened"; 4],
            "test setup ({keys:?}): presses that decide before they take the turn overlap — each of them opens a window (if this fails, the presses below did not overlap either)"
        );
        assert_eq!(of_root(&roots).len(), 4, "test setup ({keys:?}): four windows of one root: {roots:?}");

        // 約束の順番(順番を取ってから読む): 1 つが窓を開き、残りはその窓を前に出す。
        let (answers, roots, pending) = press_together(true, &snapshot, keys).await;
        assert_eq!(answers.iter().filter(|a| **a == "opened").count(), 1, "{keys:?}: one press opens the window: {answers:?}");
        assert_eq!(answers.iter().filter(|a| **a == "focused").count(), 3, "{keys:?}: the others find it (AC-103-3: no second window of the same root): {answers:?}");
        let made = of_root(&roots);
        assert_eq!(made.len(), 1, "{keys:?}: one window of the root: {roots:?}");
        assert_eq!(roots.len(), 2, "{keys:?}: main and the new window, nothing else: {roots:?}");
        let left = pending.take(&made[0]);
        assert!(
            left.as_deref().is_some_and(|key| keys.contains(&key)),
            "{keys:?}: the row of the press that opened the window waits for it (one key, left once): {left:?}"
        );
        assert_eq!(pending.take(&made[0]), None);
        assert_eq!(pending.take("main"), None, "nothing is left for a window that was already open");
    }
}

// ---------------------------------------------------------------------------
// AC-103-8 追補(周回3): root を実際のパスにそろえる所は、別のスレッドで動かせる(確かめ 1 回目の指摘 5)。動かしている所の走査は acceptance_req103b.rs
// ---------------------------------------------------------------------------

fn handed_to_another_thread<T: Send + 'static>() {}

#[test]
fn ac103_8_what_the_decision_reads_and_answers_can_be_handed_to_a_blocking_thread() {
    // `spawn_blocking(move || root_open_plan(&snapshot, &key, &windows, &order))`・`… keys_with_root_window(&snapshot, &windows)` に持ち込む値と、返る値。
    handed_to_another_thread::<AgentsSnapshot>();
    handed_to_another_thread::<Arc<AgentsSnapshot>>();
    handed_to_another_thread::<Vec<WindowRoot>>();
    handed_to_another_thread::<Vec<String>>();
    handed_to_another_thread::<String>();
    handed_to_another_thread::<Option<RootOpenPlan>>();

    // 別のスレッドで決めても、答えは同じ(決める所は渡された値だけを見る)。
    let dir = tempfile::tempdir().unwrap();
    let proj = real_dir(dir.path(), "proj");
    let link = format!("{}/link", text(&dir.path().canonicalize().unwrap()));
    std::os::unix::fs::symlink(&proj, &link).unwrap();
    let snapshot = Arc::new(snapshot_of(vec![row("pid:1", tmux(), Some(&link)), row("pid:2", tmux(), Some("/nonexistent-req103/else"))], &[]));
    let windows = vec![w("main", Some(&format!("file://{proj}")))];
    let order = s(&["main"]);
    let here = (root_open_plan(&snapshot, "pid:1", &windows, &order), keys_with_root_window(&snapshot, &windows));
    let there = {
        let (snapshot, windows, order) = (snapshot.clone(), windows.clone(), order.clone());
        std::thread::spawn(move || (root_open_plan(&snapshot, "pid:1", &windows, &order), keys_with_root_window(&snapshot, &windows)))
            .join()
            .expect("the decision does not panic on another thread")
    };
    assert_eq!(here.0, focus("main", Some("pid:1")), "test setup: the row's root is the window's, through a symlink");
    assert_eq!(here.1, s(&["pid:1"]));
    assert_eq!(there, here, "the same answers on another thread");
}
