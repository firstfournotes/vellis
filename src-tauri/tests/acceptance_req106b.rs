//! 要件106(リポジトリの外の worktree で動くセッションも、リポジトリの窓の Agents のパネルに出し、押せば Main Area に出す)周回2 の受け入れテスト — Rust の側・Agents の窓
//! (docs/requirements/req-106.md 契約3・4 と、契約6 のうち Agents の窓に関わるもの)。
//! 対象= AC-106-4(Agents の窓で行を押したときの行き先)・AC-106-5(行の説明= `agents_root_windows` の答え)・AC-106-7 の Agents の窓の側
//! (command は key だけ・worktree は Rust が行の cwd から決める・`.git` の読み方とスレッド・行とカードの形)。
//! パネルの側(AC-106-1・2・3・6)は周回1= src-tauri/tests/acceptance_req106.rs。実機(AC-106-8)は周回3。
//! Web の側は src/lib/agents/agent-root.req106.acceptance.test.ts・src/components/agents/AgentsWindowView.req106.wiring.test.ts・
//! src/components/agents/AgentsWindowPage.req106.wiring.test.ts。承認済みの書き換え R2 は src-tauri/tests/acceptance_req103b.rs の
//! `ac103_7_the_rows_whose_root_window_is_open_are_answered_to_the_agents_window`、R3 は src/components/agents/AgentsWindowPage.req103.wiring.test.ts。
//!
//! ファイルシステムを使うテストは tempdir の中だけ(リポジトリと worktree は `.git` のフォルダと `.git` のファイルを手で書いて作る。git のコマンドは動かさない。
//! `/tmp` と `/private/tmp` の件だけ、acceptance_req103.rs と同じく `/tmp` の下に作った一時のフォルダを使い、Drop で消す)。
//! 利用者の HOME・`~/.claude`・`~/.codex`・`~/.ssh/config`・`settings.json`・tmux のサーバーには触れない(home は tempdir の中のフォルダか、どこにも無いパスを渡す)。
//! プロセスを起こさない。外部につながない(ssh の root は文字として比べるだけ)。
//!
//! ## 実装への約束(test-writer が決めた形。implementer はこれに従う)
//! ### `vellis_lib::agent_root`(`src-tauri/src/agent_root.rs` に足す。今ある名前・型・関数の答えは変えない)
//! - `pub struct RowWorktrees<'a>`(公開の欄は約束にしない)と
//!   `impl<'a> RowWorktrees<'a> { pub fn new(home: &'a str, git_at: &'a dyn Fn(&str) -> GitEntry) -> Self }`
//!   = 行の cwd がどの worktree の中かを知る手だて。`home`= 行の cwd の `~` が指すフォルダ(空なら `~` を戻さない)・`git_at`= `<dir>/.git` の様子
//!   (本物は `git_root::read_git_entry`= 要件94 契約16 の読み手)。**`.git` はこの `git_at` だけで知る**(自分でファイルを読まない・git のコマンドを動かさない)
//! - `pub fn root_open_plan(&self, snapshot: &AgentsSnapshot, key: &str, windows: &[WindowRoot], focus_order: &[String]) -> Option<RootOpenPlan>`(契約3)
//!   = Agents の窓で行 `key` を押したときにすること。今ある同じ名前の関数(引数 4 つの `agent_root::root_open_plan`= 要件103)に、次の 1 つを先に足したもの:
//!   - この Mac の行(`MachineGroup::remote` が `None`)で、Vellis の組(`Origin::Vellis`)でなく、root があり、cwd が worktree の中のとき
//!     (`git_root::worktree_of_cwd_skipping_claude_home(<home で戻した絶対の cwd>, Some(home), git_at)` が `Some(Worktree { dir, .. })`)、
//!     その `dir` を root にした文書の窓(`window_for_root` と同じ見分け方= 実際のパスで全体が同じ・文書の窓だけ・複数なら `focus_order` の先頭・無ければ番号の大きい窓)が
//!     あれば `Focus { label: <その窓>, session_key: Some(key) }`。リポジトリの窓が開いていても、最後に使ったのがリポジトリの窓でも、worktree の窓が先
//!   - それ以外(worktree の窓が無い・cwd が worktree の中でない・Vellis の組の行・リモートの行・root の無い行・スナップショットに無い key)は、
//!     今ある `root_open_plan(snapshot, key, windows, focus_order)` と同じ答え(リポジトリの窓へ `Focus`・無ければ `Open { root: "file://<行の root>" }`・`Terminal`・`None`)
//!   - `git_at` を尋ねるのは、この Mac の、cwd が絶対パス(`~` は home で戻す。戻せず `~` のまま・相対のままなら尋ねない)になる行のときだけ。尋ねるのは
//!     要件94 のたどり方(cwd から上へ・最初の `.git` まで)の範囲だけで、home の Claude Code のフォルダとその下は尋ねない。リモートの行・cwd の無い行・
//!     スナップショットに無い key では何も尋ねない(Vellis の組の行で尋ねるかどうかは問わない。答えは `Terminal` のまま)
//! - `pub fn root_window_names(&self, snapshot: &AgentsSnapshot, windows: &[WindowRoot]) -> Vec<RootWindowName>`(契約4)
//!   = 押すと既にある窓が前に出る行(上の `root_open_plan` が `Focus` になる行。`focus_order` には左右されない)の、行の key とその窓の名前。
//!   1 つの key は 1 回だけ。並びは問わない。**決め方は上の `root_open_plan` と同じ**(同じ関数を通す)
//!   - 名前= 前に出るのが worktree の窓なら、その worktree のフォルダ(`Worktree::dir`)の最後のフォルダ名(制御文字と文字の向きを変える見えない文字は
//!     `agents::table::sanitize_untrusted_text` で落とす)。リポジトリの窓(ssh の root の窓も)なら、行の root の名前= カードの見出しの名前
//!     (`MachineGroup::roots()` の `RootGroup::name` と同じ文字。root が `/` なら `/`)
//!   - パスは答えない(名前に `/` が入るのは root が `/` のときだけ)
//! - `#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)] pub struct RootWindowName { pub key: String, pub name: String }`
//!   = `agents_root_windows` の答えの 1 件。JSON= `{"key":"<行の key>","name":"<窓の名前>"}`(鍵はこの 2 つだけ)
//! - 今ある `pub fn root_open_plan(snapshot, key, windows, focus_order)`・`pub fn keys_with_root_window(snapshot, windows)`・`RootOpenPlan`・`AgentRootOpen`・
//!   `AgentRootPending` は形も答えも変えない(要件103 のテストが引数 4 つ・2 つで呼んでいる。worktree を知らないまま= home も `.git` も見ない)。
//!   `.git` を何も見つけない読み手(`&|_| GitEntry::Missing`)を渡した `RowWorktrees` は、この 2 つと同じ答えになる
//! - このファイルは今までどおり値で決めるだけ(`tauri::`・`spawn_blocking`・`std::fs`・`read_git_entry`・`"git"`・`gitdir` を書かない。`.git` の読み取りは `git_root.rs` だけ)。
//!   要件103 の走査がこのファイルに禁じている文字もそのまま(`agent_panel`・`canonicalize(`・`metadata(`・Claude Code のフォルダの名前を `/` や `"` と続けたもの…)
//! ### `src-tauri/src/commands/agent_root.rs`(command は 3 つのまま・名前も引数もそのまま)
//! - `agents_open_root(key: String, …)`: 本体の `spawn_blocking` に渡すクロージャ(今の `off_the_workers(move || …)`)の中で、
//!   `RowWorktrees::new(&home, &read_git_entry).root_open_plan(&snapshot, &key, &windows, &order)` の形で決める(`root_open_plan(` の呼び出しは今までどおり本体に 1 回・
//!   クロージャの中。ただし `RowWorktrees` のメソッドとして呼ぶ)。`RowWorktrees` と `read_git_entry` は本体のクロージャの中にじかに書く。ほかは今のまま
//!   (最初の文・順番を取る 2 つ目の文・3 つの腕・`create_window(` は 1 か所 …= 要件103 の走査)
//! - `agents_root_windows(…) -> Result<Vec<RootWindowName>, String>`(Web から来る引数は無いまま): 本体の `spawn_blocking` に渡すクロージャの中で
//!   `RowWorktrees::new(&home, &read_git_entry).root_window_names(&snapshot, &windows)` を 1 回。`keys_with_root_window(` はこのファイルから呼ばない
//!   (worktree を知らない関数で説明を決めると、押したときとずれる)。何も変えない(窓を作らない・前に出さない・イベントを送らない)のは今のまま
//! - home は Rust が自分で取る(Web から受けない)。**罠**: このファイルは `tmux` の文字を書けない(要件103 の走査)ので `commands/tmux.rs` の `home_dir` は借りられない。
//!   `agent_panel` の文字も書けないので `commands/agent_panel.rs` の `home_string` も借りられない
//! - このファイルは今までどおりファイルを自分で読まない(`std::fs`・`File::open`・`read_to_string(`・`metadata(`・`canonicalize(`・`Command::new(` を書かない)
//!
//! ## 赤の源
//! `vellis_lib::agent_root::{RowWorktrees, RootWindowName}` が無いので、このファイルはコンパイルで赤(このファイルの全テストが巻き込まれる。`cargo test` 全体も
//! ここで止まるので、R2 の 1 本の値の赤は `cargo test --test acceptance_req103b` で見る)。
//! 名前だけを足して中身が今の関数のまま(`root_open_plan` は要件103 と同じ答え・`root_window_names` は空)なら、下の 6 本を除く全部が値で赤になる
//! (worktree の窓へ行かない・名前が無い・command が今のまま)。
//! コンパイルが通れば実装の前から成り立つもの(変えない動きの守り)は 6 本: `ac106_4_test_setup_the_roots_are_the_ones_of_req94`・
//! `ac106_4_without_a_window_of_the_worktree_it_is_the_repositorys_window_or_a_new_one_as_before`・`ac106_4_rows_that_are_not_in_a_worktree_go_where_they_went`・
//! `ac106_5_the_functions_of_req103_still_know_no_worktree`・`ac106_7_the_decision_reads_nothing_itself_and_knows_no_thread`・
//! `ac106_7_the_rows_the_cards_and_the_commands_keep_their_shape`(契約3 の 2・4 と契約6 の「今までどおり」そのもの)。
//!
//! ## 承認済みの書き換えの外で、実装の後に赤になる既存のテスト(書き換えていない。報告に一覧と推奨の案)
//! 契約4 の 3(答えを key と名前の組にする)のとおりに実装すると、acceptance_req103b.rs の次の 2 か所が赤になる(どちらも R2 と同じ事実を固定している):
//! - `ac103_6_the_commands_take_the_key_only_and_check_the_caller_first` の `agents_root_windows` の戻り値の型 `"Result<Vec<String>,String>"`
//! - `ac103_8_the_real_path_lookups_run_on_a_blocking_thread_not_on_the_async_workers` の組 `("agents_root_windows", "keys_with_root_window")`
//!
//! ## 判断の記録(test-writer 2026-12-12 周回2)
//! - 行き先を決める口は `RowWorktrees` のメソッドにした。要件103 の走査(`ac103_8_the_real_path_lookups_…`・`ac103_3_…`・`ac103_6_nothing_but_the_key_…`)が、
//!   `agents_open_root` の本体に語としての `root_open_plan(` を 1 回(クロージャの中)求めていて、要件103 の値のテストが引数 4 つの `root_open_plan` を呼んでいる。
//!   同じ名前のメソッドなら、どちらも書き換えずに通る(引数を足した別の名前の関数にすると、走査が落ちる)
//! - 今ある 2 つの関数は残し、worktree を知らないままにした(home と `.git` を自分で読ませると「値で決めるだけ」が崩れ、要件103 の値のテストがディスクを読むようになる)
//! - worktree の窓が無いときは要件103 のまま: 新しく開くのはリポジトリ(行の root)で、worktree のフォルダではない(契約3 の 2)
//! - worktree の窓は、リポジトリの窓が開いていても・後から使われていても先(契約3 の 1「開いていれば、その窓を前に出し」)
//! - リモートの行は、`ssh://<host><worktree のフォルダ>` の窓があっても選ばない(契約3 の 4「リモートの行は今までどおり」。リモートの `.git` はこの Mac から読まない)
//! - 説明の名前は、どの行にも Rust が答える(リポジトリの窓の行にも)。カードの見出しの名前と食い違わないことは、`MachineGroup::roots()` の名前と比べて値で固定した。
//!   Web は答えの名前をそのまま `Show <名前>` に使う(名前の無い key はカードの名前= 要件103 のテストの形)
//! - worktree の名前は `sanitize_untrusted_text` を通す(利用者のディスクの名前が、マウスを乗せたときの説明にそのまま出るため)。リポジトリの名前は
//!   カードの見出しと同じ文字であることだけを固定した(変な文字の入った名前でどうするかは固定しない= 見出しの今の扱いを変えない)
//! - シンボリックリンク越しの cwd の行(`wt:cwd-link`)の名前は固定しない(cwd の書き方のフォルダ名か、実際のフォルダ名か。契約に無い)。行き先と一覧に入ることだけを見る
//! - `git_at` を何回尋ねるかは固定しない(窓が無ければ尋ねない作りでもよい)。尋ねてよい範囲(要件94 のたどり方の中・home の Claude Code のフォルダの外・この Mac の
//!   行だけ・絶対パスだけ)を固定した。リモートの行のパスをこの Mac で読むこと、`~` のままのパスをプロセスの作業フォルダから読むことは、どちらも別の所を読む誤りになる
//! - home の末尾の `/` の扱い・名前が空になる場合は固定しない(受け入れ基準に無い)
//! - command の本体は mock では呼べない(`AppState` が要る)ので、走査で見る: 戻り値の型・クロージャの中・`read_git_entry` を渡す・`keys_with_root_window(` を呼ばない

use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use vellis_lib::agent_panel::worktree_folders;
use vellis_lib::agent_root::{keys_with_root_window, root_open_plan, RootOpenPlan, RootWindowName, RowWorktrees};
use vellis_lib::agents::table::{
    all_machines_of, attach_roots, display, sanitize_untrusted_text, AgentRow, AgentsSnapshot, Origin, RemoteMachine, RowRoot, RowStatus,
};
use vellis_lib::agents::usage::UsageState;
use vellis_lib::git_root::{read_git_entry, root_of_cwd_skipping_claude_home, GitEntry, RootCache};
use vellis_lib::window::for_root::{window_for_root, WindowRoot};

const NOW: u64 = 1_796_700_000_000;
/// `~` を使わない行のための home(どのパスの前にも来ない)。
const NO_HOME: &str = "/nonexistent-home-req106b";

const COMMANDS_FILE: &str = "src/commands/agent_root.rs";
const PURE_FILE: &str = "src/agent_root.rs";

// ---------------------------------------------------------------------------
// helpers(ソース走査。acceptance_req103b.rs・acceptance_req106.rs と同じ流儀)
// ---------------------------------------------------------------------------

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

/// ファイルのコメントの外。無ければここで赤。
fn code_of(rel: &str) -> String {
    let code = strip_line_comments(&std::fs::read_to_string(manifest_dir().join(rel)).unwrap_or_default());
    assert!(!code.trim().is_empty(), "{rel} must exist");
    code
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

/// `fn <name>(`(型引数があれば `fn <name><…>(`)の `(` の位置。
fn fn_params_open(code: &str, name: &str) -> usize {
    let at = [format!("fn {name}("), format!("fn {name}<")]
        .iter()
        .filter_map(|needle| code.find(needle.as_str()))
        .min()
        .unwrap_or_else(|| panic!("source must define `fn {name}`"));
    code[at..].find('(').expect("fn must take parameters") + at
}

fn fn_params(code: &str, name: &str) -> String {
    let open = fn_params_open(code, name);
    code[open + 1..matching_close(code, open)].to_string()
}

fn fn_body(code: &str, name: &str) -> String {
    let params_close = matching_close(code, fn_params_open(code, name));
    let open = code[params_close..].find('{').expect("fn must have a body") + params_close;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
}

/// `fn <name>(…) -> <ここ> {` の戻り値の型(空白を詰めたもの)。
fn fn_return(code: &str, name: &str) -> String {
    let params_close = matching_close(code, fn_params_open(code, name));
    let open = code[params_close..].find('{').expect("fn must have a body") + params_close;
    squash(code[params_close + 1..open].trim().trim_start_matches("->"))
}

/// `#[tauri::command]` の直後の `fn <name>(…)` の引数の文字面。
fn command_params(code: &str, name: &str) -> String {
    let at = code.find(&format!("fn {name}(")).unwrap_or_else(|| panic!("{COMMANDS_FILE} must define `fn {name}(`"));
    let attr = code[..at].rfind("#[tauri::command]").unwrap_or_else(|| panic!("{name} must follow #[tauri::command]"));
    assert!(!code[attr..at].contains("fn "), "{name} must be the fn right after its #[tauri::command] attribute");
    fn_params(code, name)
}

/// かっこの外のカンマで分ける(`<…>` の中のカンマでも切らない)。
fn split_top_level(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut depth = 0i32;
    let mut cur = String::new();
    for c in text.chars() {
        match c {
            '<' | '(' | '[' | '{' => {
                depth += 1;
                cur.push(c);
            }
            '>' | ')' | ']' | '}' => {
                depth -= 1;
                cur.push(c);
            }
            ',' if depth == 0 => {
                out.push(cur.trim().to_string());
                cur.clear();
            }
            _ => cur.push(c),
        }
    }
    if !cur.trim().is_empty() {
        out.push(cur.trim().to_string());
    }
    out
}

/// Tauri が入れる引数(窓・状態・アプリ)を除いた、Web から来る引数の (名前, 型)。
fn page_params(params: &str) -> Vec<(String, String)> {
    split_top_level(params)
        .into_iter()
        .filter(|p| !p.is_empty())
        .map(|p| {
            let (name, ty) = p.split_once(':').unwrap_or((p.as_str(), ""));
            (name.trim().trim_start_matches("mut ").to_string(), squash(ty))
        })
        .filter(|(_, ty)| !(ty.starts_with("Window") || ty.starts_with("State<") || ty.starts_with("AppHandle") || ty.starts_with("tauri::")))
        .collect()
}

fn ident_char(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

/// 語として `name(` を呼んでいる所の位置(`.root_open_plan(` も `root_open_plan(` も数える。`root_open_plan_x(` は数えない)。
fn call_positions(text: &str, name: &str) -> Vec<usize> {
    text.match_indices(&format!("{name}("))
        .filter(|(at, _)| !text[..*at].chars().next_back().is_some_and(ident_char))
        .map(|(at, _)| at)
        .collect()
}

/// `at` を囲んでいて、まだ閉じていない `(` の位置(内側から外側へ)。
fn open_parens_around(text: &str, at: usize) -> Vec<usize> {
    let mut out = Vec::new();
    let mut closed = 0usize;
    for (i, c) in text[..at].char_indices().rev() {
        match c {
            ')' => closed += 1,
            '(' if closed == 0 => out.push(i),
            '(' => closed -= 1,
            _ => {}
        }
    }
    out
}

/// `(` の直前の名前(`tauri::async_runtime::spawn_blocking(` なら `spawn_blocking`。名前でなければ空)。
fn callee_before(text: &str, open: usize) -> String {
    let name: String = text[..open].trim_end().chars().rev().take_while(|c| ident_char(*c)).collect();
    name.chars().rev().collect()
}

/// このファイルで定義している関数の名前。
fn local_fn_names(code: &str) -> Vec<String> {
    let mut out = Vec::new();
    for (at, _) in code.match_indices("fn ") {
        if code[..at].chars().next_back().is_some_and(ident_char) {
            continue;
        }
        let name: String = code[at + 3..].chars().take_while(|c| ident_char(*c)).collect();
        if !name.is_empty() {
            out.push(name);
        }
    }
    out
}

/// 関数 `name` が、渡された引数をそのまま `spawn_blocking(<引数>)` に渡しているか(今の `off_the_workers` の形)。
fn hands_its_argument_to_spawn_blocking(code: &str, name: &str) -> bool {
    let Some(at) = [format!("fn {name}("), format!("fn {name}<")].iter().filter_map(|needle| code.find(needle.as_str())).min() else {
        return false;
    };
    let Some(body_open) = code[at..].find('{') else { return false };
    let signature = squash(&code[at..at + body_open]);
    let body = squash(&fn_body(code, name));
    body.match_indices("spawn_blocking(").any(|(i, needle)| {
        let rest = &body[i + needle.len()..];
        let arg: String = rest.chars().take_while(|c| ident_char(*c)).collect();
        !arg.is_empty() && rest[arg.len()..].starts_with(')') && (signature.contains(&format!("({arg}:")) || signature.contains(&format!(",{arg}:")))
    })
}

/// `body` の `at` の位置が、別のスレッドへ渡すクロージャ(`move || …` か `|| …`)の中か。
/// 渡す先= `spawn_blocking(` か、引数をそのまま `spawn_blocking(` に渡すこのファイルの関数。
fn in_a_blocking_closure(code: &str, body: &str, at: usize) -> bool {
    let mut wrappers: Vec<String> = vec!["spawn_blocking".to_string()];
    wrappers.extend(local_fn_names(code).into_iter().filter(|name| hands_its_argument_to_spawn_blocking(code, name)));
    open_parens_around(body, at).into_iter().any(|open| {
        let argument = squash(&body[open + 1..at]);
        wrappers.contains(&callee_before(body, open)) && (argument.starts_with("move||") || argument.starts_with("||"))
    })
}

// ---------------------------------------------------------------------------
// helpers(値)
// ---------------------------------------------------------------------------

fn s(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| s.to_string()).collect()
}

fn p(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

fn row(key: &str, cwd: Option<&str>, origin: Origin) -> AgentRow {
    let status = RowStatus::Idle;
    AgentRow {
        key: key.to_string(),
        kind: "claude",
        origin,
        display: display(&status),
        status,
        name: key.to_string(),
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

/// root を手で付けた行(リモートの行・読み手を作り物にするテスト)。
fn rooted(mut row: AgentRow, root: &str) -> AgentRow {
    row.root = Some(RowRoot { path: root.to_string(), display_path: root.to_string() });
    row
}

fn tmux(tty: &str) -> Origin {
    Origin::Tmux { tty: Some(tty.to_string()), session: Some("work".to_string()) }
}

fn background() -> Origin {
    Origin::Background { tty: None }
}

fn vellis(session_id: u32, label: &str) -> Origin {
    Origin::Vellis { session_id, label: label.into(), root_name: "proj".into(), tab_title: "Terminal".into() }
}

fn remote(host: &str, rows: Vec<AgentRow>) -> RemoteMachine {
    let mut machine = RemoteMachine::new(host);
    machine.apply_rows(rows, NOW);
    machine
}

/// 行に root を付ける。`AgentsState::snapshot`(src/agents/state.rs)と同じ道具= `attach_roots` + `root_of_cwd_skipping_claude_home` + `read_git_entry`。
fn with_roots(mut rows: Vec<AgentRow>, home: &str) -> Vec<AgentRow> {
    let mut cache = RootCache::new();
    attach_roots(&mut rows, Some(home), &mut |cwd: &str| root_of_cwd_skipping_claude_home(cwd, Some(home), &mut cache, &read_git_entry));
    rows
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

fn all_rows(snapshot: &AgentsSnapshot) -> Vec<AgentRow> {
    snapshot.machines.iter().flat_map(|m| m.places.iter().flat_map(|place| place.rows.iter().cloned())).collect()
}

fn root_path(snapshot: &AgentsSnapshot, key: &str) -> String {
    all_rows(snapshot)
        .into_iter()
        .find(|r| r.key == key)
        .and_then(|r| r.root)
        .map(|r| r.path)
        .unwrap_or_else(|| panic!("row {key} has a root"))
}

/// 行の key → その行の入るカードの見出しの名前(要件94 契約16 の `RootGroup::name`。Web がカードから読む名前)。
fn card_names(snapshot: &AgentsSnapshot) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    for machine in &snapshot.machines {
        for group in machine.roots() {
            for row in &group.rows {
                out.insert(row.key.clone(), group.name.clone());
            }
        }
    }
    out
}

fn w(label: &str, root: &str) -> WindowRoot {
    WindowRoot { label: label.to_string(), root: Some(root.to_string()) }
}

fn file(path: &str) -> String {
    format!("file://{path}")
}

fn focus(label: &str, key: &str) -> Option<RootOpenPlan> {
    Some(RootOpenPlan::Focus { label: label.to_string(), session_key: Some(key.to_string()) })
}

fn open(root: &str, key: &str) -> Option<RootOpenPlan> {
    Some(RootOpenPlan::Open { root: root.to_string(), session_key: Some(key.to_string()) })
}

fn map(items: &[(&str, &str)]) -> BTreeMap<String, String> {
    items.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
}

fn set(items: &[&str]) -> BTreeSet<String> {
    items.iter().map(|s| s.to_string()).collect()
}

/// 行き先(本物の `.git` を要件94 の読み手で読む・`~` は使わない)。
fn plan(snapshot: &AgentsSnapshot, key: &str, windows: &[WindowRoot], order: &[String]) -> Option<RootOpenPlan> {
    RowWorktrees::new(NO_HOME, &read_git_entry).root_open_plan(snapshot, key, windows, order)
}

/// 説明の答えを key → 名前で(同じ key が 2 回入っていないことも見る)。
fn name_map(listed: &[RootWindowName]) -> BTreeMap<String, String> {
    let names: BTreeMap<String, String> = listed.iter().map(|entry| (entry.key.clone(), entry.name.clone())).collect();
    assert_eq!(names.len(), listed.len(), "no key is listed twice: {listed:?}");
    names
}

/// 説明(本物の `.git` を要件94 の読み手で読む・`~` は使わない)。
fn names(snapshot: &AgentsSnapshot, windows: &[WindowRoot]) -> BTreeMap<String, String> {
    name_map(&RowWorktrees::new(NO_HOME, &read_git_entry).root_window_names(snapshot, windows))
}

// ---------------------------------------------------------------------------
// helpers(tempdir の中のリポジトリと worktree。`.git` は手で書く)
// ---------------------------------------------------------------------------

/// `<dir>/.git` をフォルダにする(リポジトリ)。
fn git_dir(dir: &Path) {
    std::fs::create_dir_all(dir.join(".git")).unwrap();
}

/// `<dir>/.git` を、`text` を中身にしたファイルにする(worktree・submodule・壊れたもの)。
fn git_file(dir: &Path, text: &str) {
    std::fs::create_dir_all(dir).unwrap();
    std::fs::write(dir.join(".git"), text).unwrap();
}

struct Tree {
    _dir: tempfile::TempDir,
    /// 実際のパス(macOS では /private/var/…)。
    base: PathBuf,
    /// tempdir が返したままのパス(macOS では /var/… = /private/var へのリンク越し)。
    raw: PathBuf,
}

impl Tree {
    fn at(&self, rel: &str) -> String {
        p(&self.base.join(rel))
    }
}

/// リポジトリの中の worktree(決定 6)。
const INNER: &str = "proj/.claude/worktrees/inner";

/// ```text
/// base/proj/                      .git はフォルダ(リポジトリ)
/// base/proj/src/
/// base/proj/.claude/worktrees/inner/   .git = gitdir: <base>/proj/.git/worktrees/inner   (リポジトリの中の worktree)
/// base/proj/vendor/sub/           .git = gitdir: ../../.git/modules/sub                  (submodule)
/// base/proj-feature/              .git = gitdir: <base>/proj/.git/worktrees/feature      (外の worktree・絶対)
/// base/proj-feature/src/lib/
/// base/proj-feature-2/            git でないフォルダ(名前が前方一致するだけ)
/// base/proj-rel/                  .git = gitdir: ../proj/.git/worktrees/rel              (外の worktree・相対)
/// base/wt-link  -> proj-feature   (worktree へのシンボリックリンク)
/// base/other/                     .git はフォルダ(ほかのリポジトリ)   base/other-wt/ = その外の worktree
/// base/broken/                    .git = garbage
/// base/plain/sub/                 git でないフォルダ
/// ```
fn tree() -> Tree {
    let dir = tempfile::tempdir().expect("tempdir");
    let raw = dir.path().to_path_buf();
    let base = raw.canonicalize().expect("canonicalize tempdir");
    let b = p(&base);
    git_dir(&base.join("proj"));
    for d in ["proj/src", "proj-feature/src/lib", "proj-feature-2", "plain/sub", "other/src", "broken/src"] {
        std::fs::create_dir_all(base.join(d)).unwrap();
    }
    std::fs::create_dir_all(base.join(INNER).join("src")).unwrap();
    git_file(&base.join(INNER), &format!("gitdir: {b}/proj/.git/worktrees/inner\n"));
    git_file(&base.join("proj/vendor/sub"), "gitdir: ../../.git/modules/sub\n");
    git_file(&base.join("proj-feature"), &format!("gitdir: {b}/proj/.git/worktrees/feature\n"));
    git_file(&base.join("proj-rel"), "gitdir: ../proj/.git/worktrees/rel\n");
    std::os::unix::fs::symlink(base.join("proj-feature"), base.join("wt-link")).unwrap();
    git_dir(&base.join("other"));
    git_file(&base.join("other-wt"), &format!("gitdir: {b}/other/.git/worktrees/wt\n"));
    git_file(&base.join("broken"), "garbage\n");
    Tree { _dir: dir, base, raw }
}

/// この木の行(root は要件94 の道具で付ける)。key の頭= `wt:` 外の worktree・`in:` リポジトリの中。場所(tmux・Background・iTerm・Other)は混ぜてある。
fn tree_rows(t: &Tree) -> Vec<AgentRow> {
    with_roots(
        vec![
            row("in:root", Some(&t.at("proj")), tmux("ttys001")),
            row("in:src", Some(&t.at("proj/src")), Origin::App { name: "iTerm".into(), tty: Some("ttys002".into()) }),
            row("wt:abs", Some(&t.at("proj-feature")), tmux("ttys003")),
            row("wt:abs-src", Some(&t.at("proj-feature/src")), background()),
            row("wt:rel", Some(&t.at("proj-rel")), tmux("ttys005")),
            // cwd がシンボリックリンク越し
            row("wt:cwd-link", Some(&t.at("wt-link/src")), tmux("ttys006")),
            // /var/… と /private/var/… の取り違え(cwd の側)
            row("wt:raw", Some(&p(&t.raw.join("proj-feature"))), Origin::Other { tty: Some("ttys007".into()) }),
            row("in:inner", Some(&t.at(&format!("{INNER}/src"))), tmux("ttys008")),
            row("in:submodule", Some(&t.at("proj/vendor/sub")), tmux("ttys009")),
            row("other:src", Some(&t.at("other/src")), tmux("ttys010")),
            row("other:wt", Some(&t.at("other-wt")), background()),
            row("broken:src", Some(&t.at("broken/src")), tmux("ttys012")),
            row("plain:sub", Some(&t.at("plain/sub")), tmux("ttys013")),
            row("no-cwd", None, tmux("ttys014")),
        ],
        NO_HOME,
    )
}

const TREE_KEYS: [&str; 14] = [
    "in:root", "in:src", "wt:abs", "wt:abs-src", "wt:rel", "wt:cwd-link", "wt:raw", "in:inner", "in:submodule", "other:src", "other:wt", "broken:src",
    "plain:sub", "no-cwd",
];

/// 木の窓の候補: (ラベル, base からの相対)。root はどれも違うので、最後に使った順には左右されない。
const TREE_WINDOWS: [(&str, &str); 8] = [
    ("main", "proj"),
    ("vellis-1", "proj-feature"),
    ("vellis-2", INNER),
    ("vellis-3", "proj-rel"),
    ("vellis-4", "other"),
    // worktree の子のフォルダ(どの行の root でも worktree のフォルダでもない)
    ("vellis-5", "proj-feature/src"),
    ("vellis-6", "plain/sub"),
    ("vellis-7", "other-wt"),
];

/// 木の行 → (その行の worktree のフォルダの窓, その行の root の窓)。`TREE_WINDOWS` のラベル。
fn tree_windows_of(key: &str) -> (Option<&'static str>, Option<&'static str>) {
    match key {
        "wt:abs" | "wt:abs-src" | "wt:raw" | "wt:cwd-link" => (Some("vellis-1"), Some("main")),
        "in:inner" => (Some("vellis-2"), Some("main")),
        "wt:rel" => (Some("vellis-3"), Some("main")),
        "other:wt" => (Some("vellis-7"), Some("vellis-4")),
        "in:root" | "in:src" => (None, Some("main")),
        "other:src" => (None, Some("vellis-4")),
        "plain:sub" => (None, Some("vellis-6")),
        // in:submodule(root は proj/vendor/sub)・broken:src(root は broken): その root の窓は候補に無い。no-cwd: root が無い。
        _ => (None, None),
    }
}

/// `TREE_WINDOWS` のうち `mask` のビットが立っているもの。
fn tree_window_set(t: &Tree, mask: usize) -> Vec<WindowRoot> {
    TREE_WINDOWS
        .iter()
        .enumerate()
        .filter(|(i, _)| mask & (1 << i) != 0)
        .map(|(_, (label, rel))| w(label, &file(&t.at(rel))))
        .collect()
}

fn has(windows: &[WindowRoot], label: &str) -> bool {
    windows.iter().any(|w| w.label == label)
}

/// 契約3 のとおりの行き先(木の行・`TREE_WINDOWS` の窓): worktree の窓 → リポジトリ(root)の窓 → root の新しい窓。root の無い行は何もしない。
fn expected_tree_plan(snapshot: &AgentsSnapshot, key: &str, windows: &[WindowRoot]) -> Option<RootOpenPlan> {
    if key == "no-cwd" {
        return None;
    }
    let (worktree_window, root_window) = tree_windows_of(key);
    for label in [worktree_window, root_window].into_iter().flatten() {
        if has(windows, label) {
            return focus(label, key);
        }
    }
    open(&file(&root_path(snapshot, key)), key)
}

// ---------------------------------------------------------------------------
// AC-106-4 行き先(契約3。純関数・tempdir の中の `.git`)
// ---------------------------------------------------------------------------

#[test]
fn ac106_4_test_setup_the_roots_are_the_ones_of_req94() {
    // 要件94 契約16 の今の動き(変えない)を、この木で確かめておく: worktree の行の root はもとのリポジトリ。
    let t = tree();
    let snapshot = snapshot_of(tree_rows(&t), &[]);
    for key in ["in:root", "in:src", "wt:abs", "wt:abs-src", "wt:rel", "wt:cwd-link", "wt:raw", "in:inner"] {
        assert_eq!(root_path(&snapshot, key), t.at("proj"), "{key}: the repository");
    }
    assert_eq!(root_path(&snapshot, "in:submodule"), t.at("proj/vendor/sub"), "a submodule is its own root");
    assert_eq!(root_path(&snapshot, "other:src"), t.at("other"));
    assert_eq!(root_path(&snapshot, "other:wt"), t.at("other"));
    assert_eq!(root_path(&snapshot, "broken:src"), t.at("broken"), "a broken .git file: its folder");
    assert_eq!(root_path(&snapshot, "plain:sub"), t.at("plain/sub"), "outside git: the folder itself");
    assert_eq!(all_rows(&snapshot).iter().find(|r| r.key == "no-cwd").unwrap().root, None);
    // 候補の窓は、どれも自分の root では見つかる(下のテストの「選ばない」が、窓を見ていないためでないこと)。
    for (label, rel) in TREE_WINDOWS {
        assert_eq!(window_for_root(&tree_window_set(&t, 0xff), &[], &t.at(rel)), Some(label.to_string()), "{label} shows {rel}");
    }
}

#[test]
fn ac106_4_a_row_in_a_worktree_goes_to_the_window_of_the_worktrees_folder() {
    let t = tree();
    let snapshot = snapshot_of(tree_rows(&t), &[]);
    let feature = w("vellis-3", &file(&t.at("proj-feature")));

    // worktree のフォルダを root にした窓が開いている: その窓を前に出し、その窓にセッションの key を渡す(契約3 の 1)。
    for key in ["wt:abs", "wt:abs-src", "wt:raw", "wt:cwd-link"] {
        assert_eq!(
            plan(&snapshot, key, &[feature.clone()], &[]),
            focus("vellis-3", key),
            "{key}: its cwd is in the worktree proj-feature, and a window shows that folder — that window comes to the front and is handed the row's key"
        );
    }
    // リポジトリの窓も開いていて、そちらを後に使っていても、worktree の窓。
    let both = [w("main", &file(&t.at("proj"))), feature.clone()];
    for order in [s(&[]), s(&["main", "vellis-3"]), s(&["vellis-3", "main"]), s(&["main"])] {
        for key in ["wt:abs", "wt:abs-src"] {
            assert_eq!(plan(&snapshot, key, &both, &order), focus("vellis-3", key), "{key}: the worktree's window comes before the repository's (used in the order {order:?})");
        }
        // リポジトリの中の行は、今までどおりリポジトリの窓。
        assert_eq!(plan(&snapshot, "in:src", &both, &order), focus("main", "in:src"));
    }
    // ほかの worktree の窓は、その worktree の行だけのもの。
    let rel = w("vellis-4", &file(&t.at("proj-rel")));
    assert_eq!(plan(&snapshot, "wt:rel", &[feature.clone(), rel.clone()], &[]), focus("vellis-4", "wt:rel"), "a relative gitdir: line is a worktree too");
    assert_eq!(plan(&snapshot, "wt:abs", &[rel.clone()], &[]), open(&file(&t.at("proj")), "wt:abs"), "the window of another worktree is not this row's");
    assert_eq!(plan(&snapshot, "other:wt", &[w("vellis-9", &file(&t.at("other-wt")))], &[]), focus("vellis-9", "other:wt"), "a worktree of another repository");
}

#[test]
fn ac106_4_without_a_window_of_the_worktree_it_is_the_repositorys_window_or_a_new_one_as_before() {
    let t = tree();
    let snapshot = snapshot_of(tree_rows(&t), &[]);
    let repository = [w("vellis-2", &file(&t.at("proj")))];
    for key in ["wt:abs", "wt:abs-src", "wt:rel", "wt:raw", "wt:cwd-link", "in:inner"] {
        // リポジトリの窓だけ: その窓(要件103 のまま。パネルの範囲は周回1 で広がっている)。
        assert_eq!(plan(&snapshot, key, &repository, &[]), focus("vellis-2", key), "{key}: no window of its worktree — the repository's window, as 要件103");
        assert_eq!(plan(&snapshot, key, &repository, &[]), root_open_plan(&snapshot, key, &repository, &[]), "{key}: … which is what 要件103 answers");
        // どちらの窓も無い: リポジトリ(行の root)の新しい窓。worktree のフォルダを開くのではない(契約3 の 2)。
        assert_eq!(
            plan(&snapshot, key, &[], &[]),
            open(&file(&t.at("proj")), key),
            "{key}: no window at all — a new window of the repository (the row's root), not of the worktree's folder"
        );
        assert_eq!(plan(&snapshot, key, &[], &[]), root_open_plan(&snapshot, key, &[], &[]));
    }
    // 文書の窓でない窓・root の無い窓が worktree のフォルダを持っていても、数えない(要件103 契約2 の 6)。
    let not_documents = [
        w("print-1", &file(&t.at("proj-feature"))),
        w("agents", &file(&t.at("proj-feature"))),
        w("web-1", &file(&t.at("proj-feature"))),
        WindowRoot { label: "vellis-8".to_string(), root: None },
    ];
    assert_eq!(plan(&snapshot, "wt:abs", &not_documents, &s(&["print-1", "agents", "vellis-8"])), open(&file(&t.at("proj")), "wt:abs"));
}

#[test]
fn ac106_4_a_worktree_inside_the_repository_is_treated_the_same() {
    // 決定 6: リポジトリの中の worktree(`.git` のファイルがあるフォルダ)を root にした窓があれば、その窓。
    let t = tree();
    let snapshot = snapshot_of(tree_rows(&t), &[]);
    let inner = w("vellis-2", &file(&t.at(INNER)));
    let repository = w("main", &file(&t.at("proj")));
    assert_eq!(plan(&snapshot, "in:inner", &[inner.clone()], &[]), focus("vellis-2", "in:inner"), "the window of the worktree inside the repository");
    for order in [s(&[]), s(&["main", "vellis-2"]), s(&["vellis-2", "main"])] {
        assert_eq!(
            plan(&snapshot, "in:inner", &[repository.clone(), inner.clone()], &order),
            focus("vellis-2", "in:inner"),
            "the worktree's window comes before the repository's, whichever was used last ({order:?})"
        );
        // リポジトリの中の、worktree でない行は、リポジトリの窓のまま。
        assert_eq!(plan(&snapshot, "in:root", &[repository.clone(), inner.clone()], &order), focus("main", "in:root"));
        assert_eq!(plan(&snapshot, "in:src", &[repository.clone(), inner.clone()], &order), focus("main", "in:src"));
    }
    assert_eq!(plan(&snapshot, "in:inner", &[repository.clone()], &[]), focus("main", "in:inner"), "no window of the worktree: the repository's");
    assert_eq!(plan(&snapshot, "in:inner", &[], &[]), open(&file(&t.at("proj")), "in:inner"), "no window at all: a new window of the repository");
    // 外の worktree の窓は、中の worktree の行のものではない(その逆も)。
    let feature = w("vellis-3", &file(&t.at("proj-feature")));
    assert_eq!(plan(&snapshot, "in:inner", &[feature.clone()], &[]), open(&file(&t.at("proj")), "in:inner"));
    assert_eq!(plan(&snapshot, "wt:abs", &[inner], &[]), open(&file(&t.at("proj")), "wt:abs"));
}

#[test]
fn ac106_4_the_windows_of_a_parent_or_a_child_folder_are_not_chosen() {
    // 契約3 の 3: worktree の親・子のフォルダの窓は選ばない(名前が前方一致するだけのフォルダも)。
    let t = tree();
    let snapshot = snapshot_of(tree_rows(&t), &[]);
    let near = vec![
        w("vellis-1", &file(&p(&t.base))),
        w("vellis-2", &file(&t.at("proj-feature/src"))),
        w("vellis-3", &file(&t.at("proj-feature/src/lib"))),
        w("vellis-4", &file(&t.at("proj-feature-2"))),
        w("vellis-5", &file(&t.at("proj/.claude/worktrees"))),
        w("vellis-6", &file(&t.at(&format!("{INNER}/src")))),
        w("vellis-7", &file(&t.at("proj/src"))),
    ];
    let order = s(&["vellis-7", "vellis-6", "vellis-5", "vellis-4", "vellis-3", "vellis-2", "vellis-1"]);
    // どの窓も、自分の root では見つかる(下の「選ばない」が、窓を見ていないためでないこと)。
    for window in &near {
        let root = window.root.as_deref().unwrap();
        assert_eq!(window_for_root(&near, &[], root), Some(window.label.clone()), "test setup: {} shows {root}", window.label);
    }
    for key in ["wt:abs", "wt:abs-src", "wt:raw", "wt:cwd-link", "in:inner", "in:src"] {
        assert_eq!(
            plan(&snapshot, key, &near, &order),
            open(&file(&t.at("proj")), key),
            "{key}: the windows of a parent folder, of a folder inside the worktree (even the row's own cwd) and of a folder whose name only starts the same \
             are not the worktree's window — and not the repository's either, so a new window of the repository opens"
        );
    }
    // そこにリポジトリの窓が加われば、リポジトリの窓。worktree の窓が加われば、その窓。
    let mut with_repository = near.clone();
    with_repository.push(w("vellis-8", &file(&t.at("proj"))));
    for key in ["wt:abs", "wt:abs-src", "in:inner", "in:src"] {
        assert_eq!(plan(&snapshot, key, &with_repository, &order), focus("vellis-8", key), "{key}: the repository's window");
    }
    let mut with_worktree = with_repository.clone();
    with_worktree.push(w("vellis-9", &file(&t.at("proj-feature"))));
    for key in ["wt:abs", "wt:abs-src"] {
        assert_eq!(plan(&snapshot, key, &with_worktree, &order), focus("vellis-9", key), "{key}: the worktree's own window");
    }
    assert_eq!(plan(&snapshot, "in:inner", &with_worktree, &order), focus("vellis-8", "in:inner"));
}

#[test]
fn ac106_4_of_several_windows_of_the_worktree_the_last_used_wins() {
    // 契約3 の 3: worktree の窓が 2 つ以上なら、要件103 契約2 と同じく最後に使った窓(履歴に無ければ一番新しい窓)。
    let t = tree();
    let snapshot = snapshot_of(tree_rows(&t), &[]);
    let feature = t.at("proj-feature");
    let windows = vec![
        w("main", &file(&feature)),
        w("vellis-2", &feature),
        w("vellis-9", &format!("{}/", file(&feature))),
        w("vellis-10", &file(&t.at("wt-link"))),
        // リポジトリの窓(worktree の窓ではない)
        w("vellis-4", &file(&t.at("proj"))),
    ];
    let mut reversed = windows.clone();
    reversed.reverse();
    for windows in [&windows, &reversed] {
        for key in ["wt:abs", "wt:abs-src"] {
            assert_eq!(
                plan(&snapshot, key, windows, &s(&["vellis-4", "vellis-2", "main", "vellis-10", "vellis-9"])),
                focus("vellis-2", key),
                "{key}: the window used last among those of the worktree (vellis-4, used after it, shows the repository)"
            );
            assert_eq!(plan(&snapshot, key, windows, &s(&["main", "vellis-10"])), focus("main", key));
            assert_eq!(plan(&snapshot, key, windows, &s(&["vellis-9"])), focus("vellis-9", key), "a window in the history comes before the ones that are not");
            assert_eq!(plan(&snapshot, key, windows, &s(&["vellis-4"])), focus("vellis-10", key), "none of them was used: the newest window (10 > 9 as numbers)");
            assert_eq!(plan(&snapshot, key, windows, &[]), focus("vellis-10", key), "no history: the newest window");
        }
        // リポジトリの中の行は、その間もリポジトリの窓。
        assert_eq!(plan(&snapshot, "in:root", windows, &s(&["vellis-2", "vellis-4"])), focus("vellis-4", "in:root"));
    }
}

#[test]
fn ac106_4_the_worktrees_window_is_found_however_its_root_and_the_rows_cwd_are_written() {
    // 要件103 契約2 の見分け方: 実際のパスにそろえて比べる(シンボリックリンク・`/var` と `/private/var`・末尾の `/`・`file://` の有無)。
    let t = tree();
    let snapshot = snapshot_of(tree_rows(&t), &[]);
    let real = t.at("proj-feature");
    let link = t.at("wt-link");
    let loose = p(&t.raw.join("proj-feature"));
    let spellings = [
        real.clone(),
        format!("{real}/"),
        file(&real),
        format!("{}/", file(&real)),
        link.clone(),
        file(&link),
        format!("{}/", file(&link)),
        loose.clone(),
        file(&loose),
    ];
    // cwd の書き方: 実際のパス(wt:abs)・その下(wt:abs-src)・シンボリックリンク越し(wt:cwd-link)・`/var/…`(wt:raw)。
    for key in ["wt:abs", "wt:abs-src", "wt:cwd-link", "wt:raw"] {
        for root in &spellings {
            assert_eq!(
                plan(&snapshot, key, &[w("vellis-3", root)], &[]),
                focus("vellis-3", key),
                "{key}: the window's root {root:?} is the worktree's folder (the same real path)"
            );
        }
    }
    // 手元と ssh は同じにならない: 同じパスの ssh の root の窓は、この Mac の行の worktree の窓ではない。
    assert_eq!(
        plan(&snapshot, "wt:abs", &[w("vellis-3", &format!("ssh://mini{real}"))], &[]),
        open(&file(&t.at("proj")), "wt:abs"),
        "an ssh root with the same path is on another machine"
    );
}

#[cfg(target_os = "macos")]
#[test]
fn ac106_4_tmp_and_private_tmp_are_the_same_worktree_folder() {
    let dir = tempfile::Builder::new().prefix("req106b-").tempdir_in("/tmp").unwrap();
    let tmp = p(dir.path());
    assert!(tmp.starts_with("/tmp/"), "test setup: the folder is written under /tmp: {tmp:?}");
    let private = format!("/private{tmp}");
    git_dir(&dir.path().join("proj"));
    git_file(&dir.path().join("proj-a"), &format!("gitdir: {tmp}/proj/.git/worktrees/a\n"));
    // a: cwd は /private/tmp で書く。b: cwd は /tmp で書く。
    let rows = with_roots(
        vec![row("a", Some(&format!("{private}/proj-a")), tmux("ttys001")), row("b", Some(&format!("{tmp}/proj-a")), tmux("ttys002"))],
        NO_HOME,
    );
    let snapshot = snapshot_of(rows, &[]);
    for root in [format!("{tmp}/proj-a"), format!("{private}/proj-a"), file(&format!("{tmp}/proj-a/")), file(&format!("{private}/proj-a"))] {
        for key in ["a", "b"] {
            assert_eq!(plan(&snapshot, key, &[w("main", &root)], &[]), focus("main", key), "{key}: /tmp/x is /private/tmp/x (window root {root:?})");
        }
    }
}

#[test]
fn ac106_4_cwds_written_with_a_tilde_are_expanded_with_home() {
    // 行の cwd は `~` の形で来る(This Mac の一覧)。home で戻してから worktree を探す。
    let t = tree();
    let home = p(&t.base);
    let rows = with_roots(
        vec![
            row("pid:1", Some("~/proj-feature/src"), tmux("ttys001")),
            row("pid:2", Some("~/proj/.claude/worktrees/inner"), background()),
            row("pid:3", Some("~/proj/src"), tmux("ttys003")),
        ],
        &home,
    );
    let snapshot = snapshot_of(rows, &[]);
    for key in ["pid:1", "pid:2", "pid:3"] {
        assert_eq!(root_path(&snapshot, key), t.at("proj"), "test setup: 要件94 gives {key} the repository as its root (absolute)");
    }
    let windows = [w("vellis-1", &file(&t.at("proj-feature"))), w("vellis-2", &file(&t.at(INNER)))];
    let lookup = RowWorktrees::new(&home, &read_git_entry);
    assert_eq!(lookup.root_open_plan(&snapshot, "pid:1", &windows, &[]), focus("vellis-1", "pid:1"), "~/proj-feature/src is in the worktree <home>/proj-feature");
    assert_eq!(lookup.root_open_plan(&snapshot, "pid:2", &windows, &[]), focus("vellis-2", "pid:2"), "a worktree inside the repository, written with ~");
    assert_eq!(lookup.root_open_plan(&snapshot, "pid:3", &windows, &[]), open(&file(&t.at("proj")), "pid:3"), "a row of the repository itself");
    assert_eq!(
        name_map(&lookup.root_window_names(&snapshot, &windows)),
        map(&[("pid:1", "proj-feature"), ("pid:2", "inner")]),
        "the names are found with the same home"
    );

    // home が分からない(空・別のフォルダ)と `~/…` は絶対パスにならない: worktree は探せず、要件103 のまま(行の root の窓か新しい窓)。読み手に相対のパスを渡さない。
    for other_home in ["", NO_HOME] {
        let asked: RefCell<Vec<String>> = RefCell::new(Vec::new());
        let reader = |dir: &str| -> GitEntry {
            asked.borrow_mut().push(dir.to_string());
            read_git_entry(dir)
        };
        let lost = RowWorktrees::new(other_home, &reader);
        assert_eq!(lost.root_open_plan(&snapshot, "pid:1", &windows, &[]), open(&file(&t.at("proj")), "pid:1"), "home {other_home:?}: as 要件103");
        assert_eq!(name_map(&lost.root_window_names(&snapshot, &windows)), map(&[]), "home {other_home:?}: no row has a window");
        assert!(
            asked.borrow().iter().all(|dir| dir.starts_with('/') && !dir.contains('~')),
            "home {other_home:?}: the reader is only asked about absolute folders, never about a path that still has its ~: {:?}",
            asked.borrow()
        );
    }
}

#[test]
fn ac106_4_every_row_goes_to_its_worktrees_window_then_its_repositorys_then_a_new_one() {
    // 契約3 の全部を、窓の組み合わせの全部(8 つの候補の有無= 256 とおり)で見る。
    let t = tree();
    let snapshot = snapshot_of(tree_rows(&t), &[]);
    let labels: Vec<String> = TREE_WINDOWS.iter().map(|(label, _)| label.to_string()).collect();
    let mut backwards = labels.clone();
    backwards.reverse();
    for mask in 0..(1usize << TREE_WINDOWS.len()) {
        let windows = tree_window_set(&t, mask);
        // 窓の root はどれも違うので、最後に使った順は答えを変えない。
        let order: &[String] = if mask % 2 == 0 { &labels } else { &backwards };
        for key in TREE_KEYS {
            let wanted = expected_tree_plan(&snapshot, key, &windows);
            assert_eq!(
                plan(&snapshot, key, &windows, order),
                wanted,
                "{key} with the windows {:?}: the window of its worktree's folder, else the window of its root, else a new window of its root",
                windows.iter().map(|w| w.label.as_str()).collect::<Vec<_>>()
            );
            // worktree の窓が開いていない行は、要件103 の関数と同じ答え(契約3 の 2・4)。
            let (worktree_window, _) = tree_windows_of(key);
            if !worktree_window.is_some_and(|label| has(&windows, label)) {
                assert_eq!(wanted, root_open_plan(&snapshot, key, &windows, order), "{key}: as 要件103 when no window shows its worktree");
            }
        }
    }
}

#[test]
fn ac106_4_rows_that_are_not_in_a_worktree_go_where_they_went() {
    // worktree でない行(リポジトリそのもの・中のフォルダ・submodule・壊れた `.git`・git でないフォルダ)は、cwd の窓が開いていても今までどおり行の root で決める。
    let t = tree();
    let snapshot = snapshot_of(tree_rows(&t), &[]);
    let folders = ["proj", "proj/src", "proj/vendor/sub", "proj/vendor", "other", "other/src", "broken", "broken/src", "plain", "plain/sub", "proj-feature", INNER];
    let every: Vec<WindowRoot> = folders.iter().enumerate().map(|(i, rel)| w(&format!("vellis-{}", i + 1), &file(&t.at(rel)))).collect();
    let order: Vec<String> = every.iter().rev().map(|w| w.label.clone()).collect();
    for key in ["in:root", "in:src", "in:submodule", "other:src", "broken:src", "plain:sub", "no-cwd"] {
        let (all, none): (&[WindowRoot], &[WindowRoot]) = (&every, &[]);
        for windows in every.iter().map(std::slice::from_ref).chain([all, none]) {
            assert_eq!(
                plan(&snapshot, key, windows, &order),
                root_open_plan(&snapshot, key, windows, &order),
                "{key} is in no worktree: what 要件103 answers, with the windows {:?}",
                windows.iter().map(|w| w.root.as_deref().unwrap_or_default()).collect::<Vec<_>>()
            );
        }
    }
    // その答えの中身(要件103 のまま): cwd の窓ではなく root の窓。
    assert_eq!(plan(&snapshot, "in:src", &every, &order), focus("vellis-1", "in:src"), "proj/src runs in the repository proj: the window of proj, not of proj/src");
    assert_eq!(plan(&snapshot, "in:src", &every[1..2], &order), open(&file(&t.at("proj")), "in:src"), "only the window of proj/src: not the root's window");
    assert_eq!(plan(&snapshot, "in:submodule", &every, &order), focus("vellis-3", "in:submodule"), "a submodule is its own root (not a worktree)");
    assert_eq!(plan(&snapshot, "broken:src", &every, &order), focus("vellis-7", "broken:src"), "a broken .git file: the folder that holds it");
    assert_eq!(plan(&snapshot, "broken:src", &every[7..8], &order), open(&file(&t.at("broken")), "broken:src"));
    assert_eq!(plan(&snapshot, "plain:sub", &every, &order), focus("vellis-10", "plain:sub"), "outside git: the folder itself");
    assert_eq!(plan(&snapshot, "no-cwd", &every, &order), None, "a row without a root does nothing (契約3 の 4)");
}

#[test]
fn ac106_4_vellis_rows_remote_rows_and_rows_without_a_root_are_as_before() {
    // 契約3 の 4。
    let t = tree();
    let feature = t.at("proj-feature");
    let proj = t.at("proj");
    let local = with_roots(
        vec![
            row("terminal:7", Some(&feature), vellis(7, "vellis-1")),
            row("pid:1", Some(&feature), tmux("ttys001")),
            row("no-cwd", None, tmux("ttys002")),
        ],
        NO_HOME,
    );
    // リモートのマシンの行: たまたまこの Mac の worktree と同じパス(この Mac の `.git` を読んで決めない)。
    let far = remote(
        "mini",
        vec![
            rooted(row("remote:mini:pid:3", Some(&format!("{feature}/src")), tmux("ttys003")), &proj),
            rooted(row("remote:mini:bg:nightly", Some(&feature), background()), &proj),
            row("remote:mini:pid:9", None, tmux("ttys004")),
        ],
    );
    let snapshot = snapshot_of(local, &[far]);
    let windows = vec![w("vellis-1", &file(&feature)), w("vellis-2", &format!("ssh://mini{feature}"))];
    let order = s(&["vellis-2", "vellis-1"]);

    // 比べ: 同じ cwd の、Vellis の組でない行は worktree の窓へ。
    assert_eq!(plan(&snapshot, "pid:1", &windows, &order), focus("vellis-1", "pid:1"));
    // Vellis の組の行: その窓とタブへ(要件94 契約7 のまま)。
    assert_eq!(plan(&snapshot, "terminal:7", &windows, &order), Some(RootOpenPlan::Terminal { session_id: 7 }), "a Vellis row goes to its tab, whatever window shows its worktree");
    // リモートの行: ssh の root(リポジトリ)で探す。この Mac の同じパスの窓も、ssh の worktree のフォルダの窓も選ばない。
    // 要件108 ステージ2 契約12b で改め・R6・由谷の指示 2026-12-13: セッションの key を渡す(もとは `session_key: None`=渡さない)。
    for key in ["remote:mini:pid:3", "remote:mini:bg:nightly"] {
        assert_eq!(
            plan(&snapshot, key, &windows, &order),
            Some(RootOpenPlan::Open { root: format!("ssh://mini{proj}"), session_key: Some(key.to_string()) }),
            "{key}: a remote row opens its ssh root as before"
        );
        let mut with_root = windows.clone();
        with_root.push(w("vellis-5", &format!("ssh://mini{proj}")));
        assert_eq!(
            plan(&snapshot, key, &with_root, &order),
            Some(RootOpenPlan::Focus { label: "vellis-5".to_string(), session_key: Some(key.to_string()) }),
            "{key}: … or the window of that ssh root"
        );
    }
    // root の無い行・スナップショットに無い key: 何もしない。
    let as_uri = file(&feature);
    for key in ["no-cwd", "remote:mini:pid:9", "pid:424242", "", feature.as_str(), as_uri.as_str()] {
        assert_eq!(plan(&snapshot, key, &windows, &order), None, "{key:?}: nothing happens (a key is never read as a path)");
    }
    // どれも要件103 の関数と同じ答え。
    for key in ["terminal:7", "remote:mini:pid:3", "remote:mini:bg:nightly", "remote:mini:pid:9", "no-cwd", "pid:424242"] {
        assert_eq!(plan(&snapshot, key, &windows, &order), root_open_plan(&snapshot, key, &windows, &order), "{key}: as 要件103");
    }

    // これらの行のために `.git` を尋ねない(リモートのパスをこの Mac で読まない・cwd の無い行とスナップショットに無い key は何も読まない)。
    let asked: RefCell<Vec<String>> = RefCell::new(Vec::new());
    let reader = |dir: &str| -> GitEntry {
        asked.borrow_mut().push(dir.to_string());
        read_git_entry(dir)
    };
    let lookup = RowWorktrees::new(NO_HOME, &reader);
    for key in ["remote:mini:pid:3", "remote:mini:bg:nightly", "remote:mini:pid:9", "no-cwd", "pid:424242", ""] {
        lookup.root_open_plan(&snapshot, key, &windows, &order);
    }
    assert!(asked.borrow().is_empty(), "no .git is asked about for a remote row, a row without a cwd or a key that is not in the list: {:?}", asked.borrow());
    // 説明の一覧も、尋ねるのはこの Mac の行の cwd(どれも worktree のフォルダそのもの)だけ。リモートの行の cwd(`…/src`)は尋ねない。
    let listed = name_map(&lookup.root_window_names(&snapshot, &windows));
    assert_eq!(listed, map(&[("pid:1", "proj-feature")]), "only the row whose press brings a window forward is listed (not the Vellis row, not the remote rows without a window)");
    assert!(asked.borrow().iter().all(|dir| *dir == feature), "the reader is asked about the folder of This Mac's rows only: {:?}", asked.borrow());
}

#[test]
fn ac106_4_the_git_files_are_known_through_the_reader_only() {
    // 契約6 の 2: `.git` は渡された読み手(要件94 の読み方)だけで知る。自分でファイルを読まない。
    let t = tree();
    let snapshot = snapshot_of(tree_rows(&t), &[]);
    let windows = vec![w("main", &file(&t.at("proj"))), w("vellis-1", &file(&t.at("proj-feature"))), w("vellis-2", &file(&t.at(INNER)))];

    // ディスクには本物の worktree があるが、読み手が何も見つけない: worktree を知らない= 要件103 の答え。
    let nothing = |_: &str| GitEntry::Missing;
    let blind = RowWorktrees::new(NO_HOME, &nothing);
    for key in TREE_KEYS {
        assert_eq!(
            blind.root_open_plan(&snapshot, key, &windows, &[]),
            root_open_plan(&snapshot, key, &windows, &[]),
            "{key}: with a reader that finds no .git, the worktree's window is not known (the files are not read behind the reader's back)"
        );
    }
    assert_eq!(blind.root_open_plan(&snapshot, "wt:abs", &windows, &[]), focus("main", "wt:abs"));

    // ディスクには `.git` が無いが、読み手が worktree だと答える: その答えで決める。
    let plain = t.at("plain");
    let claimed = snapshot_of(vec![rooted(row("pid:1", Some(&t.at("plain/sub")), tmux("ttys001")), &t.at("proj"))], &[]);
    let gitdir = format!("gitdir: {}/proj/.git/worktrees/p", p(&t.base));
    let telling = |dir: &str| -> GitEntry {
        if dir == plain {
            GitEntry::File(gitdir.clone())
        } else {
            GitEntry::Missing
        }
    };
    let told = RowWorktrees::new(NO_HOME, &telling);
    let plain_window = [w("vellis-6", &file(&plain)), w("main", &file(&t.at("proj")))];
    assert_eq!(told.root_open_plan(&claimed, "pid:1", &plain_window, &s(&["main"])), focus("vellis-6", "pid:1"), "the reader says <base>/plain is a worktree: its window");
    assert_eq!(name_map(&told.root_window_names(&claimed, &plain_window)), map(&[("pid:1", "plain")]));
    // `.git` のフォルダ・読めないもの・worktree でない gitdir は worktree ではない(要件94 と同じ読み方)。
    for entry in [GitEntry::Dir, GitEntry::Unreadable, GitEntry::File("garbage".into()), GitEntry::File(format!("gitdir: {}/proj/.git/modules/p", p(&t.base)))] {
        let other = |dir: &str| -> GitEntry {
            if dir == plain {
                entry.clone()
            } else {
                GitEntry::Missing
            }
        };
        assert_eq!(
            RowWorktrees::new(NO_HOME, &other).root_open_plan(&claimed, "pid:1", &plain_window, &s(&["vellis-6"])),
            focus("main", "pid:1"),
            "{entry:?} at <base>/plain is no worktree: the window of the row's root"
        );
    }

    // 尋ねるのは要件94 のたどり方の範囲だけ: cwd から上へ、最初の `.git` まで(その上のフォルダ・リポジトリ・窓の root は尋ねない)。
    let asked: RefCell<Vec<String>> = RefCell::new(Vec::new());
    let recording = |dir: &str| -> GitEntry {
        asked.borrow_mut().push(dir.to_string());
        read_git_entry(dir)
    };
    let deep = snapshot_of(with_roots(vec![row("pid:2", Some(&t.at("proj-feature/src/lib")), tmux("ttys002"))], NO_HOME), &[]);
    let lookup = RowWorktrees::new(NO_HOME, &recording);
    assert_eq!(lookup.root_open_plan(&deep, "pid:2", &windows, &[]), focus("vellis-1", "pid:2"));
    name_map(&lookup.root_window_names(&deep, &windows));
    let walk = set(&[&t.at("proj-feature/src/lib"), &t.at("proj-feature/src"), &t.at("proj-feature")]);
    let seen: BTreeSet<String> = asked.borrow().iter().cloned().collect();
    assert!(!seen.is_empty(), "test setup: the worktree was found through the reader");
    assert!(seen.is_subset(&walk), "the reader is asked from the cwd up to the first .git and no further: asked {seen:?}, the walk is {walk:?}");
}

#[test]
fn ac106_4_the_homes_claude_code_folder_is_never_asked() {
    // 要件94 契約16 の安全(契約12)と同じ除き方: home の Claude Code のフォルダとその下は `.git` を尋ねない(worktree として数えない)。
    let t = tree();
    let home = t.at("home");
    let claude = format!("{home}/.claude");
    let inside = format!("{claude}/worktrees/x");
    let elsewhere = format!("{home}/w/proj-wt");
    for dir in [&inside, &elsewhere] {
        std::fs::create_dir_all(format!("{dir}/src")).unwrap();
    }
    git_file(Path::new(&inside), &format!("gitdir: {}/proj/.git/worktrees/x\n", p(&t.base)));
    git_file(Path::new(&elsewhere), &format!("gitdir: {}/proj/.git/worktrees/w\n", p(&t.base)));
    let rows = with_roots(
        vec![row("claude-home", Some("~/.claude/worktrees/x/src"), tmux("ttys001")), row("elsewhere", Some("~/w/proj-wt/src"), tmux("ttys002"))],
        &home,
    );
    let snapshot = snapshot_of(rows, &[]);
    assert_eq!(root_path(&snapshot, "claude-home"), format!("{inside}/src"), "test setup: 要件94 makes a folder under the home's Claude Code folder its own root");
    assert_eq!(root_path(&snapshot, "elsewhere"), t.at("proj"), "test setup: a worktree elsewhere in the home belongs to its repository");

    let windows = [w("vellis-1", &file(&inside)), w("vellis-2", &file(&elsewhere))];
    let asked: RefCell<Vec<String>> = RefCell::new(Vec::new());
    let reader = |dir: &str| -> GitEntry {
        asked.borrow_mut().push(dir.to_string());
        read_git_entry(dir)
    };
    let lookup = RowWorktrees::new(&home, &reader);
    assert_eq!(lookup.root_open_plan(&snapshot, "elsewhere", &windows, &[]), focus("vellis-2", "elsewhere"), "a worktree elsewhere in the home is found");
    assert_eq!(
        lookup.root_open_plan(&snapshot, "claude-home", &windows, &[]),
        open(&file(&format!("{inside}/src")), "claude-home"),
        "under the home's Claude Code folder no .git is looked at: the row goes where 要件103 sends it (its own root), not to the window of the folder with the .git file"
    );
    assert_eq!(name_map(&lookup.root_window_names(&snapshot, &windows)), map(&[("elsewhere", "proj-wt")]));
    let within: Vec<String> = asked.borrow().iter().filter(|dir| **dir == claude || dir.starts_with(&format!("{claude}/"))).cloned().collect();
    assert!(within.is_empty(), "the reader is never asked about the home's Claude Code folder or a folder under it: {within:?}");
    assert!(asked.borrow().iter().any(|dir| dir.starts_with(&elsewhere)), "test setup: the reader was asked about the other row: {:?}", asked.borrow());

    // プロジェクトの中の同じ名前のフォルダ(home のものではない)は除かない(`ac106_4_a_worktree_inside_the_repository_…` の `proj/.claude/worktrees/inner`)。
}

// ---------------------------------------------------------------------------
// AC-106-5 説明(契約4): 行の key と、前に出る窓の名前
// ---------------------------------------------------------------------------

#[test]
fn ac106_5_the_rows_whose_press_shows_a_window_are_listed_with_that_windows_name() {
    let t = tree();
    let rows = tree_rows(&t);
    let snapshot = snapshot_of(rows.clone(), &[]);
    // どちらの窓も無い: 何も答えない(Web は `Open <リポジトリの名前> in Vellis` のまま= 契約4 の 2)。
    assert_eq!(names(&snapshot, &[]), map(&[]), "no window: every row would open a new one");

    // worktree の窓が開いている: その worktree のフォルダ名(契約4 の 1)。
    let feature = w("vellis-3", &file(&t.at("proj-feature")));
    let mut listed = names(&snapshot, &[feature.clone()]);
    // シンボリックリンク越しの cwd の行は、一覧に入ることだけを見る(名前は固定しない= 判断の記録)。
    assert!(listed.remove("wt:cwd-link").is_some(), "wt:cwd-link is in the worktree too: it is listed");
    assert_eq!(
        listed,
        map(&[("wt:abs", "proj-feature"), ("wt:abs-src", "proj-feature"), ("wt:raw", "proj-feature")]),
        "the rows in the worktree proj-feature say its folder's name — and only they are listed (the repository has no window)"
    );

    // リポジトリの窓だけ: リポジトリの名前(カードの見出しの名前)。そのカードの行の全部。
    let repository = w("main", &file(&t.at("proj")));
    assert_eq!(
        names(&snapshot, &[repository.clone()]),
        map(&[
            ("in:root", "proj"),
            ("in:src", "proj"),
            ("wt:abs", "proj"),
            ("wt:abs-src", "proj"),
            ("wt:rel", "proj"),
            ("wt:cwd-link", "proj"),
            ("wt:raw", "proj"),
            ("in:inner", "proj"),
        ]),
        "only the repository's window is open: every row of its card says the repository's name"
    );

    // 両方: worktree の窓のある行は worktree の名前、ほかはリポジトリの名前。
    let inner = w("vellis-5", &file(&t.at(INNER)));
    let mut listed = names(&snapshot, &[repository.clone(), feature.clone(), inner.clone()]);
    listed.remove("wt:cwd-link");
    assert_eq!(
        listed,
        map(&[
            ("in:root", "proj"),
            ("in:src", "proj"),
            ("wt:abs", "proj-feature"),
            ("wt:abs-src", "proj-feature"),
            ("wt:rel", "proj"),
            ("wt:raw", "proj-feature"),
            ("in:inner", "inner"),
        ]),
        "a row says the name of the window its press brings forward: its worktree's when one is open, else the repository's"
    );

    // ほかのリポジトリとその worktree。
    assert_eq!(names(&snapshot, &[w("vellis-7", &file(&t.at("other")))]), map(&[("other:src", "other"), ("other:wt", "other")]));
    assert_eq!(names(&snapshot, &[w("vellis-8", &file(&t.at("other-wt")))]), map(&[("other:wt", "other-wt")]));

    // パネルのフォルダの欄(周回1 の `worktree_folders`)と同じフォルダの名前。
    let folders = worktree_folders(&rows, NO_HOME, &read_git_entry);
    let in_agents_window = names(&snapshot, &[feature, inner, w("vellis-8", &file(&t.at("other-wt"))), w("vellis-9", &file(&t.at("proj-rel")))]);
    for key in ["wt:abs", "wt:abs-src", "wt:rel", "in:inner", "other:wt"] {
        let folder = folders.get(key).unwrap_or_else(|| panic!("test setup: the panel knows the worktree of {key}"));
        let last = folder.trim_end_matches('/').rsplit('/').next().unwrap();
        assert_eq!(in_agents_window.get(key).map(String::as_str), Some(last), "{key}: the name the Agents window says is the worktree folder the panel shows ({folder})");
    }
}

#[test]
fn ac106_5_the_names_are_decided_by_the_function_of_the_press() {
    // 契約4 の 3: 説明の決め方は、押したとき(契約3)と同じ。窓の組み合わせの全部で、`Focus` になる行の集合と説明の key の集合が同じで、
    // 名前は、その `Focus` の窓の root のフォルダ名。
    let t = tree();
    let snapshot = snapshot_of(tree_rows(&t), &[]);
    let labels: Vec<String> = TREE_WINDOWS.iter().map(|(label, _)| label.to_string()).collect();
    for mask in 0..(1usize << TREE_WINDOWS.len()) {
        let windows = tree_window_set(&t, mask);
        let shown: Vec<&str> = windows.iter().map(|w| w.label.as_str()).collect();
        let listed = names(&snapshot, &windows);
        let mut focused = BTreeSet::new();
        for key in TREE_KEYS {
            // 最後に使った順は、どの窓が前に出るか(同じ root の窓どうし)を決めるだけで、説明には関わらない。
            let pressed = plan(&snapshot, key, &windows, &labels);
            let label = match &pressed {
                Some(RootOpenPlan::Focus { label, session_key }) => {
                    assert_eq!(session_key.as_deref(), Some(key));
                    label.as_str()
                }
                _ => {
                    assert!(!listed.contains_key(key), "{key} with {shown:?}: a press brings no window forward ({pressed:?}), so it is not listed");
                    continue;
                }
            };
            focused.insert(key.to_string());
            let rel = TREE_WINDOWS.iter().find(|(l, _)| *l == label).map(|(_, rel)| *rel).expect("a window of the set");
            let folder = rel.rsplit('/').next().unwrap();
            let named = listed.get(key).unwrap_or_else(|| panic!("{key} with {shown:?}: a press brings {label} forward, so it is listed"));
            if key == "wt:cwd-link" && label == "vellis-1" {
                // シンボリックリンク越しの cwd の行の worktree の名前は固定しない(判断の記録)。
                continue;
            }
            assert_eq!(named, folder, "{key} with {shown:?}: the name is that of the window a press brings forward ({label} shows {rel})");
        }
        assert_eq!(listed.keys().cloned().collect::<BTreeSet<_>>(), focused, "with {shown:?}: listed exactly when the plan of the press is Focus");
    }
}

#[test]
fn ac106_5_a_repositorys_window_is_named_as_its_card_is() {
    // 契約4 の 1: リポジトリの窓の名前= カードの見出しの名前(Web がカードに出している `RootGroup::name` と同じ文字。食い違わない)。
    let t = tree();
    let far = remote(
        "mini",
        vec![
            rooted(row("remote:mini:pid:3", Some("/srv/u/render-farm/src"), tmux("ttys003")), "/srv/u/render-farm"),
            rooted(row("remote:mini:pid:4", Some("/srv/u/else"), tmux("ttys004")), "/srv/u/else"),
        ],
    );
    let snapshot = snapshot_of(tree_rows(&t), &[far]);
    let cards = card_names(&snapshot);
    let windows = vec![
        w("main", &file(&t.at("proj"))),
        w("vellis-4", &file(&t.at("other"))),
        w("vellis-6", &file(&t.at("plain/sub"))),
        w("vellis-7", &file(&t.at("proj/vendor/sub"))),
        w("vellis-8", &file(&t.at("broken"))),
        w("vellis-9", "ssh://mini/srv/u/render-farm/"),
    ];
    let listed = names(&snapshot, &windows);
    let wanted = [
        "in:root", "in:src", "wt:abs", "wt:abs-src", "wt:rel", "wt:cwd-link", "wt:raw", "in:inner", "in:submodule", "other:src", "other:wt", "broken:src",
        "plain:sub", "remote:mini:pid:3",
    ];
    assert_eq!(listed.keys().cloned().collect::<BTreeSet<_>>(), set(&wanted), "every row whose root has a window (no window of a worktree is open)");
    for key in wanted {
        assert_eq!(listed.get(key), cards.get(key), "{key}: the name is the heading of the row's card");
    }
    assert_eq!(listed["wt:abs"], "proj");
    assert_eq!(listed["in:submodule"], "sub");
    assert_eq!(listed["plain:sub"], "sub");
    assert_eq!(listed["remote:mini:pid:3"], "render-farm", "a remote row: the name of its ssh root's folder");
    assert!(!listed.contains_key("remote:mini:pid:4") && !listed.contains_key("no-cwd"));
    // 答えるのは名前だけ(パスは答えない)。
    for (key, name) in &listed {
        assert!(!name.is_empty() && !name.contains('/'), "{key}: a folder's name, not a path: {name:?}");
    }

    // root が `/` の行(カードの見出しは `/`)。本物の `/` の `.git` は読まない(何も見つけない読み手)。
    let slash = snapshot_of(vec![rooted(row("pid:1", Some("/"), tmux("ttys001")), "/")], &[]);
    let nothing = |_: &str| GitEntry::Missing;
    let lookup = RowWorktrees::new(NO_HOME, &nothing);
    let at_slash = [w("vellis-1", "file:///")];
    assert_eq!(lookup.root_open_plan(&slash, "pid:1", &at_slash, &[]), focus("vellis-1", "pid:1"));
    let listed = name_map(&lookup.root_window_names(&slash, &at_slash));
    assert_eq!(listed.get("pid:1"), card_names(&slash).get("pid:1"), "the root `/`: as its card");
    assert_eq!(listed["pid:1"], "/");
}

#[test]
fn ac106_5_a_worktrees_name_carries_no_control_characters_or_direction_marks() {
    // フォルダの名前は利用者のディスクの文字。マウスを乗せたときの説明に出す前に、制御文字と文字の向きを変える見えない文字を落とす。
    let t = tree();
    let odd = "feat\u{202E}ure\u{7}x";
    let folder = t.at(odd);
    git_file(Path::new(&folder), &format!("gitdir: {}/proj/.git/worktrees/odd\n", p(&t.base)));
    let plain_names = ["my feature", "設計メモ", "<b>bold", "a&b"];
    let mut rows = vec![row("odd", Some(&folder), tmux("ttys001"))];
    let mut windows = vec![w("vellis-1", &file(&folder))];
    for (i, name) in plain_names.iter().enumerate() {
        let dir = t.at(name);
        git_file(Path::new(&dir), &format!("gitdir: {}/proj/.git/worktrees/n{i}\n", p(&t.base)));
        rows.push(row(&format!("plain:{i}"), Some(&dir), tmux("ttys002")));
        windows.push(w(&format!("vellis-{}", i + 2), &file(&dir)));
    }
    let snapshot = snapshot_of(with_roots(rows, NO_HOME), &[]);
    assert_eq!(root_path(&snapshot, "odd"), t.at("proj"), "test setup: a worktree of proj");
    assert_eq!(plan(&snapshot, "odd", &windows, &[]), focus("vellis-1", "odd"), "the window is found by its folder as it is on the disk");
    let listed = names(&snapshot, &windows);
    assert_eq!(listed["odd"], sanitize_untrusted_text(odd), "the name goes through sanitize_untrusted_text");
    assert_eq!(listed["odd"], "featurex");
    // ふつうの名前はそのまま(空白・ほかの文字・記号。切り詰めない・囲まない)。
    for (i, name) in plain_names.iter().enumerate() {
        assert_eq!(listed[&format!("plain:{i}")], *name, "{name:?} is used as it is");
    }
}

#[test]
fn ac106_5_one_entry_is_a_key_and_a_name_and_crosses_threads() {
    let entry = RootWindowName { key: "pid:4101".to_string(), name: "proj-feature".to_string() };
    assert_eq!(serde_json::to_value(&entry).unwrap(), serde_json::json!({ "key": "pid:4101", "name": "proj-feature" }), "the JSON of one entry: the two keys and nothing else");
    assert_eq!(
        serde_json::to_value(vec![entry.clone(), RootWindowName { key: "bg:d14cba8b".to_string(), name: "proj".to_string() }]).unwrap(),
        serde_json::json!([{ "key": "pid:4101", "name": "proj-feature" }, { "key": "bg:d14cba8b", "name": "proj" }]),
        "the answer of agents_root_windows is a list of them"
    );
    assert_eq!(entry.clone(), entry);
    assert!(format!("{entry:?}").contains("proj-feature"));

    // `spawn_blocking(move || RowWorktrees::new(&home, &read_git_entry).…)` に持ち込む値と、返る値。
    fn handed_to_another_thread<T: Send + 'static>() {}
    handed_to_another_thread::<Vec<RootWindowName>>();
    handed_to_another_thread::<Option<RootOpenPlan>>();
    handed_to_another_thread::<(std::sync::Arc<AgentsSnapshot>, Vec<WindowRoot>, Vec<String>, String, String)>();

    // 別のスレッドで決めても、答えは同じ(読み手と home は、そのスレッドの中で渡す)。
    let t = tree();
    let snapshot = std::sync::Arc::new(snapshot_of(tree_rows(&t), &[]));
    let windows = vec![w("main", &file(&t.at("proj"))), w("vellis-1", &file(&t.at("proj-feature")))];
    let order = s(&["main"]);
    let here = (plan(&snapshot, "wt:abs", &windows, &order), RowWorktrees::new(NO_HOME, &read_git_entry).root_window_names(&snapshot, &windows));
    let there = {
        let (snapshot, windows, order, home) = (snapshot.clone(), windows.clone(), order.clone(), NO_HOME.to_string());
        std::thread::spawn(move || {
            let lookup = RowWorktrees::new(&home, &read_git_entry);
            (lookup.root_open_plan(&snapshot, "wt:abs", &windows, &order), lookup.root_window_names(&snapshot, &windows))
        })
        .join()
        .expect("the decision does not panic on another thread")
    };
    assert_eq!(here.0, focus("vellis-1", "wt:abs"), "test setup: the worktree's window");
    assert_eq!(name_map(&there.1), name_map(&here.1));
    assert_eq!(there.0, here.0, "the same answers on another thread");
}

#[test]
fn ac106_5_a_reader_that_finds_nothing_answers_as_req103() {
    // worktree を知らないとき(読み手が何も見つけない)は、押したときも説明も要件103 の 2 つの関数と同じ。名前はカードの見出しの名前。
    let t = tree();
    let far = remote("mini", vec![rooted(row("remote:mini:pid:3", Some("/srv/u/render-farm"), tmux("ttys003")), "/srv/u/render-farm")]);
    let mut local = tree_rows(&t);
    local.extend(with_roots(vec![row("terminal:7", Some(&t.at("proj-feature")), vellis(7, "main"))], NO_HOME));
    let snapshot = snapshot_of(local, &[far]);
    let cards = card_names(&snapshot);
    let nothing = |_: &str| GitEntry::Missing;
    let blind = RowWorktrees::new(NO_HOME, &nothing);
    let mut keys: Vec<&str> = TREE_KEYS.to_vec();
    keys.extend(["terminal:7", "remote:mini:pid:3", "pid:424242"]);
    for mask in [0usize, 0x01, 0x02, 0x03, 0x1f, 0xff] {
        let mut windows = tree_window_set(&t, mask);
        windows.push(w("vellis-20", "ssh://mini/srv/u/render-farm"));
        let order: Vec<String> = windows.iter().map(|w| w.label.clone()).collect();
        for key in &keys {
            assert_eq!(blind.root_open_plan(&snapshot, key, &windows, &order), root_open_plan(&snapshot, key, &windows, &order), "{key} (windows {mask:#x})");
        }
        let listed = name_map(&blind.root_window_names(&snapshot, &windows));
        let before: BTreeSet<String> = keys_with_root_window(&snapshot, &windows).into_iter().collect();
        assert_eq!(listed.keys().cloned().collect::<BTreeSet<_>>(), before, "the rows listed are those of keys_with_root_window (windows {mask:#x})");
        for (key, name) in &listed {
            assert_eq!(Some(name), cards.get(key), "{key}: named as its card");
        }
        assert!(!listed.contains_key("terminal:7"), "a Vellis row is never listed (it goes to its tab)");
    }
}

#[test]
fn ac106_5_the_functions_of_req103_still_know_no_worktree() {
    // 今ある 2 つの関数(要件103 のテストが引数 4 つ・2 つで呼ぶ)は、形も答えも変えない: home も `.git` も見ない。
    let t = tree();
    let snapshot = snapshot_of(tree_rows(&t), &[]);
    let feature = [w("vellis-3", &file(&t.at("proj-feature")))];
    assert_eq!(
        root_open_plan(&snapshot, "wt:abs", &feature, &s(&["vellis-3"])),
        open(&file(&t.at("proj")), "wt:abs"),
        "要件103's root_open_plan decides from the row's root only: it does not see the window of the worktree"
    );
    assert_eq!(keys_with_root_window(&snapshot, &feature), Vec::<String>::new(), "… and keys_with_root_window lists no row for it");
    let both = [w("main", &file(&t.at("proj"))), feature[0].clone()];
    assert_eq!(root_open_plan(&snapshot, "wt:abs", &both, &s(&["vellis-3", "main"])), focus("main", "wt:abs"));
    let listed: BTreeSet<String> = keys_with_root_window(&snapshot, &both).into_iter().collect();
    assert_eq!(listed, set(&["in:root", "in:src", "wt:abs", "wt:abs-src", "wt:rel", "wt:cwd-link", "wt:raw", "in:inner"]), "the rows of the repository's card, as before");
}

// ---------------------------------------------------------------------------
// AC-106-4・5・7 command の側(走査): worktree は Rust が行の cwd から決める・`.git` の読み方とスレッド(契約3・4 の 3・6)
// ---------------------------------------------------------------------------

#[test]
fn ac106_4_the_press_decides_with_the_worktrees_of_the_rows() {
    let code = code_of(COMMANDS_FILE);
    let body = fn_body(&code, "agents_open_root");
    let at = call_positions(&body, "root_open_plan");
    assert_eq!(at.len(), 1, "agents_open_root decides in one place: {body}");
    let before = body[..at[0]].trim_end();
    assert!(
        before.ends_with('.') || before.ends_with("RowWorktrees::"),
        "agents_open_root decides with RowWorktrees's root_open_plan — the one that knows the worktree a row runs in — not with 要件103's free function \
         (a row in a worktree would never reach the window of its worktree's folder): {body}"
    );
    assert!(in_a_blocking_closure(&code, &body, at[0]), "… inside the closure handed to spawn_blocking( (real paths and .git files are looked at there): {body}");
    assert!(body.contains("RowWorktrees"), "the lookup is made in the command's own body: {body}");
    let readers: Vec<usize> = body.match_indices("read_git_entry").map(|(i, _)| i).collect();
    assert!(!readers.is_empty(), "the .git files are read by 要件94's reader (git_root::read_git_entry: the first line only, no git command): {body}");
    for reader in readers {
        assert!(
            in_a_blocking_closure(&code, &body, reader),
            "read_git_entry is named inside the closure handed to spawn_blocking( only — a .git file is never read on an async worker (契約6 の 2): {body}"
        );
    }
}

#[test]
fn ac106_5_the_command_answers_the_keys_and_the_names_decided_like_the_press() {
    let code = code_of(COMMANDS_FILE);
    assert_eq!(
        fn_return(&code, "agents_root_windows"),
        "Result<Vec<RootWindowName>,String>",
        "agents_root_windows answers the rows' keys with the names of the windows (契約4 の 3)"
    );
    let body = fn_body(&code, "agents_root_windows");
    let at = call_positions(&body, "root_window_names");
    assert_eq!(at.len(), 1, "agents_root_windows asks RowWorktrees for the names, once, in its own body: {body}");
    assert!(
        in_a_blocking_closure(&code, &body, at[0]),
        "root_window_names( resolves real paths and reads .git files, so it is written inside the closure handed to spawn_blocking( (契約6 の 2): {body}"
    );
    assert!(body.contains("RowWorktrees"), "the same lookup as the press (RowWorktrees): {body}");
    let readers: Vec<usize> = body.match_indices("read_git_entry").map(|(i, _)| i).collect();
    assert!(!readers.is_empty(), "the .git files are read by 要件94's reader, as for the press: {body}");
    for reader in readers {
        assert!(in_a_blocking_closure(&code, &body, reader), "read_git_entry is named inside the closure handed to spawn_blocking( only: {body}");
    }
    assert_eq!(call_positions(&code, "root_window_names").len(), 1, "{COMMANDS_FILE} asks for the names nowhere else (a press needs none)");
    assert!(
        call_positions(&code, "keys_with_root_window").is_empty(),
        "{COMMANDS_FILE} no longer decides the words with keys_with_root_window: that function knows no worktree, and the words would differ from what a press does"
    );
    // 何も変えない(今までどおり)。
    for needle in ["create_window(", ".set_focus(", ".unminimize(", "emit_to(", ".set(", "agents_focus_session(", ".show("] {
        assert!(!body.contains(needle), "asking changes nothing: no `{needle}` in agents_root_windows");
    }
}

#[test]
fn ac106_7_the_commands_take_the_key_only_and_the_worktree_is_rusts_own() {
    let code = code_of(COMMANDS_FILE);
    assert_eq!(code.matches("#[tauri::command]").count(), 3, "{COMMANDS_FILE} still has its 3 commands (契約6 の 4)");
    // 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1 (h): Agents の窓の Open and Detach Others): agents_open_root に
    // 省略できる `detach_others: Option<bool>` を足す。パス・worktree・窓を受けないのはそのまま。
    let wanted: [(&str, &[(&str, &str)]); 3] =
        [("agents_open_root", &[("key", "String"), ("detach_others", "Option<bool>")]), ("agents_root_windows", &[]), ("agent_root_pending", &[])];
    for (cmd, from_page) in wanted {
        let params = command_params(&code, cmd);
        let page = page_params(&params);
        let wanted_page: Vec<(String, String)> = from_page.iter().map(|(n, t)| (n.to_string(), t.to_string())).collect();
        assert_eq!(page, wanted_page, "{cmd} takes only {from_page:?} from the page (契約6 の 1): {params}");
        for forbidden in ["path", "cwd", "root", "dir", "folder", "worktree", "repository", "home", "name", "window", "label"] {
            assert!(!page.iter().any(|(name, _)| name == forbidden), "{cmd} must not take `{forbidden}` from the page");
        }
    }
    for cmd in ["agents_open_root", "agents_root_windows"] {
        assert!(squash(&fn_body(&code, cmd)).starts_with("agents_caller(&window)?;"), "{cmd} still checks the caller first");
    }
    // このファイルはファイルを自分で読まない・何も起こさない。`.git` を読むのは渡した読み手(`git_root.rs`)だけ。
    for needle in ["Command::new(", "process::Command", "std::fs", "File::open", "read_to_string(", "read_dir(", "metadata(", "canonicalize(", "\"git\"", "gitdir", "\".git\""] {
        assert!(!code.contains(needle), "{COMMANDS_FILE} must not contain {needle:?}");
    }
    assert!(code.contains("read_git_entry"), "{COMMANDS_FILE} hands 要件94's reader to the lookup");
}

#[test]
fn ac106_7_the_decision_reads_nothing_itself_and_knows_no_thread() {
    let pure = code_of(PURE_FILE);
    for needle in [
        "Command::new(", "process::Command", "std::fs", "File::open", "read_to_string(", "read_dir(", "metadata(", "canonicalize(", "\"git\"", "gitdir", "\".git\"",
        "worktrees/", "\"worktrees\"",
    ] {
        assert!(!pure.contains(needle), "{PURE_FILE} must not contain {needle:?} (the .git files are read in git_root.rs only, by the reader it is handed)");
    }
    assert!(!pure.contains("read_git_entry"), "{PURE_FILE} names no reader of its own: it is handed one (git_at)");
    assert!(!pure.contains("spawn_blocking") && !pure.contains("tauri::"), "{PURE_FILE} decides from values only; the thread is chosen by the command");
    assert!(!pure.contains("env::var") && !pure.contains("home_dir"), "{PURE_FILE} does not look for the home itself: it is handed one");
    // 読み方は 1 つのまま: worktree の `.git` のファイルの読み取りは git_root.rs にだけある(周回1 と同じ)。
    let git_root = code_of("src/git_root.rs");
    assert_eq!(git_root.matches("\"worktrees\"").count(), 1, "git_root.rs keeps the one reading of a worktree's .git file");
    // 要件94・102 のコードは、要件103・106 の Agents の窓の側を知らないまま。
    for rel in ["src/agents/table.rs", "src/agents/state.rs", "src/commands/agents.rs"] {
        let code = code_of(rel);
        for needle in ["RowWorktrees", "RootWindowName", "root_window_names"] {
            assert!(!code.contains(needle), "{rel} must not contain {needle:?}");
        }
    }
}

#[test]
fn ac106_7_the_rows_the_cards_and_the_commands_keep_their_shape() {
    // 契約6 の 3: 表の行の形(`AgentRow`・`RowRoot`)と Agents の窓のカード分けは変えない。worktree の情報は `agents_root_windows` の答えに足すだけ。
    let t = tree();
    let snapshot = snapshot_of(tree_rows(&t), &[]);
    let value = serde_json::to_value(&snapshot).unwrap();
    let machine = &value["machines"][0];
    let keys_of = |v: &serde_json::Value| -> BTreeSet<String> { v.as_object().expect("an object").keys().cloned().collect() };
    assert_eq!(keys_of(machine), set(&["name", "places", "remote", "roots"]), "a machine has the 4 keys it had");
    let row_keys = set(&[
        "active_children", "changed_at_ms", "children", "cwd", "display", "key", "kind", "msg", "name", "origin", "pid", "root", "session_id",
        "started_at_ms", "status", "usage",
    ]);
    let mut seen = 0;
    for card in machine["roots"].as_array().expect("the cards") {
        // 要件124 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-124.md 契約3 の 1: 窓のある組に Show Window)
        // カードに `has_window` を足して 7 個に。
        assert_eq!(
            keys_of(card),
            set(&["display_path", "has_window", "name", "parent_hint", "path", "rows", "waiting"]),
            "a card has the 6 keys it had and has_window (要件124)"
        );
        for row in card["rows"].as_array().expect("the rows of a card") {
            assert_eq!(keys_of(row), row_keys, "a row has the 16 keys it had (nothing about a worktree or a window)");
            if !row["root"].is_null() {
                assert_eq!(keys_of(&row["root"]), set(&["display_path", "path"]), "a root is its path, twice");
            }
            seen += 1;
        }
    }
    assert_eq!(seen, TREE_KEYS.len(), "test setup: every row is in a card");
    // カード分けは要件94 のまま: worktree の行は、もとのリポジトリのカード。
    let cards = card_names(&snapshot);
    for key in ["in:root", "in:src", "wt:abs", "wt:abs-src", "wt:rel", "wt:cwd-link", "wt:raw", "in:inner"] {
        assert_eq!(cards[key], "proj", "{key} is in the repository's card");
    }
    assert_eq!(cards["other:wt"], "other");
    assert_eq!(cards["no-cwd"], "Other");

    // command の名前と、Web から来る引数(契約6 の 1・4)。
    let code = code_of(COMMANDS_FILE);
    // 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1 (h)): 省略できる `detach_others: Option<bool>` を足す。
    assert_eq!(
        page_params(&command_params(&code, "agents_open_root")),
        vec![("key".to_string(), "String".to_string()), ("detach_others".to_string(), "Option<bool>".to_string())]
    );
    assert_eq!(page_params(&command_params(&code, "agents_root_windows")), Vec::<(String, String)>::new());
    assert_eq!(fn_return(&code, "agents_open_root"), "Result<AgentRootOpen,String>", "the answer of a press keeps its shape");
    assert_eq!(code.matches("#[tauri::command]").count(), 3);
}
