//! 要件106(リポジトリの外の worktree で動くセッションも、リポジトリの窓の Agents のパネルに出し、押せば Main Area に出す)周回1 の受け入れテスト — Rust の側
//! (docs/requirements/req-106.md 契約1・2・5・6 のパネルの側)。
//! 対象= AC-106-1(パネルの範囲の純関数)・AC-106-2(押したときに引き直す範囲)・AC-106-3 の Rust の部分(worktree のフォルダを一覧の答えに足す)・
//! AC-106-7 のパネルの側(command の形・`AgentRow` と `RowRoot` の形・`.git` の読み方・実際のパスを解く所のスレッド)。
//! Web の側(フォルダの欄の文字と印・文言)は src/lib/agents/agent-panel.req106.acceptance.test.ts・src/components/AgentSessionsPanel.req106.wiring.test.ts・
//! src/lib/agents/agent-root.req103.acceptance.test.ts(R4)。Agents の窓の行き先と説明(AC-106-4・5)は周回2、実機(AC-106-8)は周回3。
//!
//! ファイルシステムを使うテストは tempdir の中だけ(リポジトリと worktree は `.git` のフォルダと `.git` のファイルを手で書いて作る。git のコマンドは動かさない。
//! `/tmp` と `/private/tmp` の件だけ、acceptance_req102c.rs と同じく `/tmp` の下に作った一時のフォルダを使い、Drop で消す)。
//! 利用者の HOME・`~/.claude`・`~/.codex`・`~/.ssh/config`・`settings.json`・tmux のサーバーには触れない。プロセスを起こさない。外部につながない。
//!
//! ## 実装への約束(test-writer が決めた形。implementer はこれに従う)
//! ### `vellis_lib::git_root`(`src-tauri/src/git_root.rs` に足す。今ある関数の振る舞いは変えない)
//! - `#[derive(Clone, Debug, PartialEq, Eq)] pub struct Worktree { pub dir: String, pub repository: String }`
//!   = worktree 1 つ。`dir`= worktree のフォルダ(`.git` が `gitdir: <X>/.git/worktrees/<名前>` のファイルであるフォルダ。末尾の `/` なし)・
//!   `repository`= `<X>`(そのフォルダに `resolve_root` が返す root と同じ文字)。公開の欄はこの 2 つだけ
//! - `pub fn resolve_worktree(cwd: Option<&str>, git_at: &dyn Fn(&str) -> GitEntry) -> Option<Worktree>`(契約2 の 1)
//!   - `resolve_root` と同じたどり方(cwd から上へ 1 つずつ・最初の `.git` で決める・`MAX_ROOT_DEPTH` まで・最初の `.git` より上は尋ねない)。
//!     尋ねるフォルダとその順は `resolve_root` と同じ
//!   - 最初の `.git` が worktree のファイル(`resolve_root` がもとのリポジトリを返す形= `gitdir:` が絶対でも相対でも)のときだけ `Some`。
//!     `.git` のフォルダ・submodule(`<X>/.git/modules/…`)・壊れたファイル・読めないもの・`.git` が無い・cwd が無い/空 → `None`
//!   - 純関数(ファイルを自分で読まない。知るのは `git_at` の答えだけ)
//!   - `gitdir:` の読み取り(`"worktrees"` を見る所)は今の 1 か所のまま、`resolve_root` と共有する(同じ読み方を 2 つ書かない= 走査で固定)
//! - `pub fn worktree_of_cwd_skipping_claude_home(cwd: &str, home: Option<&str>, git_at: &dyn Fn(&str) -> GitEntry) -> Option<Worktree>`
//!   = `root_of_cwd_skipping_claude_home` と同じ除き方(要件94 契約16 の安全・契約12): cwd が home の Claude Code のフォルダそのものかその下なら
//!   `None`(何も尋ねない)。cwd が空 → `None`(何も尋ねない)。home が無い/空なら除かない。それ以外は `resolve_worktree(Some(cwd), git_at)`。
//!   覚え(cache)は約束にしない
//! ### `vellis_lib::agent_panel`(`src-tauri/src/agent_panel/mod.rs` に足す)
//! - `pub fn rows_in_root_and_worktrees(rows: &[AgentRow], root: &Path, home: &str) -> Vec<AgentRow>`(契約1 の 1・2。範囲を広げる関数= `rows_in_root` とは別)
//!   - `rows_in_root` が拾う行(cwd が root かその下)に加えて、**行の root(`AgentRow::root` の `RowRoot::path`= 要件94 契約16 がスナップショットで付けた値)が
//!     窓の root と同じ所**の行を拾う。同じ所= 両方を実際のパスにそろえて(シンボリックリンク・`/tmp` と `/private/tmp`・`/var` と `/private/var`)全体が同じ。
//!     親・子・名前が前方一致するだけのフォルダは別
//!   - 行は来た順のまま・1 行は 1 回だけ・行の中身は変えない(root もそのまま)
//!   - **行の root だけで決める(`.git` をここで読まない)**。root の付いていない行(`root: None`)は cwd だけで決まる(`rows_in_root` と同じ)
//!   - リポジトリの窓かどうかを見分けない(worktree のフォルダの窓・リポジトリの中のフォルダの窓・git でないフォルダの窓では、行の root が窓の root と
//!     同じになるのは cwd が中にある行だけなので、答えは `rows_in_root` と同じになる)
//! - `pub fn panel_rows(snapshot, root, home)`(今ある関数): **This Mac の行(`local_rows`)を `rows_in_root_and_worktrees` に通す**ように改める(契約1 の 1・3・4)。
//!   一覧(`agent_panel_list`)も押したとき(`agent_panel_open`)もこの 1 つを通るので、範囲がずれない。`rows_in_root` は変えない(契約6 の 4)
//! - `pub fn worktree_folders(rows: &[AgentRow], home: &str, git_at: &dyn Fn(&str) -> GitEntry) -> BTreeMap<String, String>`(契約2 の 1)
//!   = cwd が worktree の中にある行の「行の key → その worktree のフォルダ」。フォルダは**その行の cwd と同じ書き方**(cwd が `~/…` なら `~/…`、絶対パスなら絶対パス)。
//!   `with_real_paths` を通した後の行を渡す(cwd が実際のパスなので、Web が文字で比べられる)。worktree でない行・cwd の無い行・絶対パスにならない cwd の行は入れない。
//!   `.git` は `git_at` だけで知る(`worktree_of_cwd_skipping_claude_home` を通す= home の Claude Code のフォルダの下は尋ねない)
//! - `#[derive(Clone, Debug, serde::Serialize)] #[serde(rename_all = "camelCase")] pub struct AgentPanelListAnswer { #[serde(flatten)] pub listing: AgentPanelListing,
//!   pub worktrees: BTreeMap<String, String> }` = `agent_panel_list` の答え(契約6 の 3)。JSON は今までの 9 つの鍵(同じ階層)+ `worktrees`(`worktree_folders` の答え。
//!   無ければ空の `{}`)。**`AgentPanelListing` には欄を足さない**(acceptance_req102b.rs がリテラルで作り、鍵の集合を固定している)。`AgentRow`・`RowRoot` にも足さない
//! ### `src-tauri/src/commands/agent_panel.rs`
//! - `agent_panel_list(…) -> Result<AgentPanelListAnswer, String>`(引数は今のまま= Web からは何も受けない)。本体の中で `panel_rows(` → `with_real_paths(` →
//!   `worktree_folders(`(`&read_git_entry` を渡す= 要件94 と同じ読み手)の順に 1 回ずつ呼び、**3 つとも `blocking(` か `spawn_blocking(` に渡すクロージャの中**に書く
//!   (契約6 の 2: 実際のパスを解く所・`.git` を読む所は async のワーカーで動かさない。形の例= `blocking(move || { … Ok((rows, root_display, worktrees)) }).await?`)。
//!   3 つの呼び出しは本体にじかに書く(別の関数に移すと、要件102 の走査= 本体に `panel_rows(` と `with_real_paths(` がある、が落ちる)
//! - `agent_panel_open(key: String, …)`(引数は今のまま): `panel_rows(` を 1 回、`blocking(` か `spawn_blocking(` に渡すクロージャの中で呼ぶ。ほかは今のまま
//!   (先頭は `let label = caller(&window)?;`・`.snapshot(`・`.sessions()`・`plan_for_key(`・`mark_pressed_read(`・`publish(` …= 要件102・103 の走査)
//! - この 2 つのほかの command(`agent_panel_new_session` など)は変えない。command は増やさない。このファイルはファイルを自分で読まない(`.git` は `read_git_entry` だけ)
//! - 罠: `agent_panel/**` と `commands/agent_panel.rs`(コメントの外)・`AgentSessionsPanel.svelte`・`agent-panel.ts`(コメントも含む)には、Claude Code のフォルダの名前を
//!   `/` や `"` と続けて書けない(acceptance_req102b.rs の `ac102_14_the_new_code_reads_no_agent_files_…`)。例を書くなら `proj-feature` のような名前にする
//!
//! ## 赤の源
//! `vellis_lib::git_root::{Worktree, resolve_worktree, worktree_of_cwd_skipping_claude_home}`・
//! `vellis_lib::agent_panel::{rows_in_root_and_worktrees, worktree_folders, AgentPanelListAnswer}` が無いので、このファイルはコンパイルで赤(全テストが巻き込まれる。
//! ほかの結合テストのファイルは巻き込まれない)。名前だけを足して中身が今のままなら、値で赤になるもの=下の「最初から緑」に挙げていないテスト全部
//! (たとえば `panel_rows` が今のまま `rows_in_root` を通すなら AC-106-1・2 の `panel_rows` のテストが値で赤)。
//! 実装の前から成り立つこと(コンパイルが通れば緑= 変えない動きの守り)は 8 本: `ac106_1_test_setup_the_roots_are_the_ones_of_req94`・
//! `ac106_1_rows_in_root_answers_as_before`・`ac106_2_the_list_of_a_worktree_folders_window_has_no_rows_outside_it`・
//! `ac106_2_a_remote_row_and_a_key_that_is_not_in_the_list_are_not_found`・`ac106_2_the_open_command_looks_the_row_up_in_this_macs_rows_not_only_the_list`・
//! (この 3 本は要件111 ステージ2 で名前を改めた〔期待は同じ=期待を変えない整理〕。前の名前= `…_still_does_nothing_for_the_rows_outside_it`・
//! `…_still_do_nothing`・`…_in_the_same_range_as_the_list`。要件111 で押す側〔agent_panel_open〕が `local_rows(` で引くようになり、
//! root の範囲の縛りは一覧〔パネルの行〕の段だけで、コマンドの段では効かない=req-111.md 判断の記録 ステージ1 の 18 の ④)
//! `ac106_7_the_commands_take_the_key_only_and_no_command_is_added`・`ac106_7_the_rows_and_their_roots_keep_their_shape`・
//! `ac106_7_a_new_session_is_still_made_in_the_windows_root`(どれも今ある関数と今のソースだけを見る。AC-106-2 の 2 本は「今までどおり `nothing`」の基準そのもの)。
//!
//! ## 判断の記録(test-writer 2026-12-12 周回1)
//! - 範囲は「行の root(要件94 がスナップショットで付けた `RowRoot`)が窓の root と同じ所」で決め、`.git` を範囲の関数では読まない形にした。契約1 の 1 の文
//!   (「窓の root が、行の root と同じ所のとき」)のとおりで、Agents の窓のカード(同じ `RowRoot` で分ける)と範囲がずれない。リポジトリの窓かどうかの見分けも要らない
//! - 広げた範囲は `panel_rows` の中身を替えて入れる形にした。別の名前の関数を command から呼ぶ形にすると、要件103 の走査(`agent_panel_open` の本体が語として
//!   `panel_rows(` を呼ぶ)・要件102 の走査(`agent_panel_list` の本体の `panel_rows(` → `with_real_paths(` の順)と両立しない。`panel_rows` を使うのは 2 つの command だけで、
//!   要件102 の `panel_rows` のテスト(root の付いていない行・`/` の root・実際のスナップショット)は広げても答えが変わらない。`rows_in_root` は変えない(契約6 の 4)
//! - worktree の情報は「行の key → worktree のフォルダ」を `agent_panel_list` の答えに足す形にした(契約6 の 3)。フォルダの欄の文字(`<名前>`・`<名前>/<相対>`)は Web が
//!   今の `agentPanelFolder` と同じ文字の比べ方で作る(中の行の文字を変えない= AC-102-4 を書き換えない)。Rust は実際のパスにそろえた cwd と同じ書き方でフォルダを返す
//! - `AgentPanelListing` に欄を足せない(既存のテストがリテラルで作る)ので、答えは `#[serde(flatten)]` で包む新しい型にした。JSON は今までの鍵に `worktrees` が増えるだけ
//! - 実際のパスを解く所のスレッド(契約6 の 2)は、一覧の 3 つ(`panel_rows`・`with_real_paths`・`worktree_folders`)と押したときの `panel_rows` を対象にした。
//!   `with_real_paths` は要件102 からある呼び出しだが、契約の文(実際のパスを解く処理)に当たり、`worktree_folders` がその答えを受けるので同じクロージャに入れる
//! - home の Claude Code のフォルダの下の cwd は worktree として数えない(要件94 契約16 の安全と同じ除き方。その行の root は cwd 自身で、リポジトリのカードにも入らない)
//! - 行の root が窓の root と同じでも cwd が中に無い例(cwd が中から外へのシンボリックリンク越し)は、契約1 の 1 の文のとおり出る側になる。受け入れ基準に無いのでテストにしていない

use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::{Path, PathBuf};

use vellis_lib::agent_panel::{
    panel_rows, plan_for_key, rows_in_root, rows_in_root_and_worktrees, with_real_paths, worktree_folders, AgentPanelListAnswer,
    AgentPanelListing, PanelOpenPlan,
};
use vellis_lib::agents::claude_cli::{ClaudeSession, SessionKind};
use vellis_lib::agents::table::{all_machines_of, attach_roots, display, AgentRow, AgentsSnapshot, Origin, RemoteMachine, RowRoot, RowStatus};
use vellis_lib::agents::usage::UsageState;
use vellis_lib::git_root::{
    read_git_entry, resolve_root, resolve_worktree, root_of_cwd_skipping_claude_home, worktree_of_cwd_skipping_claude_home, GitEntry,
    RootCache, Worktree, MAX_ROOT_DEPTH,
};

const NOW: u64 = 1_796_600_000_000;
/// `~` を使わない行のための home(どのパスの前にも来ない)。
const NO_HOME: &str = "/nonexistent-home-req106";

const PANEL_COMMANDS_FILE: &str = "src/commands/agent_panel.rs";
const PANEL_FILE: &str = "src/agent_panel/mod.rs";
const GIT_ROOT_FILE: &str = "src/git_root.rs";

// ---------------------------------------------------------------------------
// helpers(ソース走査。acceptance_req102b.rs・acceptance_req103b.rs と同じ流儀)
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
    let code = strip_line_comments(&read_source_or_empty(rel));
    assert!(!code.trim().is_empty(), "{rel} must exist");
    code
}

/// `src-tauri/src/<dir>` の下の .rs(コメントの外)。(相対の名前, 中身)。
fn sources_under(dir: &str) -> Vec<(String, String)> {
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
    walk(&base, &base.join(dir), &mut out);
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
    let at = code.find(&format!("fn {name}(")).unwrap_or_else(|| panic!("the file must define `fn {name}(`"));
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

fn ident_char(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

/// 語として `name(` を呼んでいる所の位置(`rows_in_root_and_worktrees(` は `rows_in_root(` の呼び出しに数えない)。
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

/// 関数 `name` が、渡された引数をそのまま `spawn_blocking(<引数>)` に渡しているか(`commands/tmux.rs` の `blocking` の形)。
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

/// `body` の中の `name(` の呼び出し(1 回だけのはず)が、別のスレッドへ渡すクロージャの中に書かれているか。
/// 渡す先= `spawn_blocking(`・`commands/tmux.rs` の `blocking(`(引数をそのまま `spawn_blocking` に渡す)・このファイルの同じ形の関数。
fn runs_on_a_blocking_thread(commands: &str, body: &str, name: &str) -> bool {
    let mut wrappers: Vec<String> = vec!["spawn_blocking".to_string()];
    if hands_its_argument_to_spawn_blocking(&code_of("src/commands/tmux.rs"), "blocking") {
        wrappers.push("blocking".to_string());
    }
    wrappers.extend(local_fn_names(commands).into_iter().filter(|f| hands_its_argument_to_spawn_blocking(commands, f)));
    let at = call_positions(body, name);
    at.len() == 1
        && open_parens_around(body, at[0]).into_iter().any(|open| {
            let argument = squash(&body[open + 1..at[0]]);
            wrappers.contains(&callee_before(body, open)) && (argument.starts_with("||") || argument.contains("move||"))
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

fn tmux(tty: &str) -> Origin {
    Origin::Tmux { tty: Some(tty.to_string()), session: None }
}

fn keys(rows: &[AgentRow]) -> Vec<String> {
    rows.iter().map(|r| r.key.clone()).collect()
}

fn key_set(rows: &[AgentRow]) -> BTreeSet<String> {
    rows.iter().map(|r| r.key.clone()).collect()
}

fn set(items: &[&str]) -> BTreeSet<String> {
    items.iter().map(|s| s.to_string()).collect()
}

/// `rows` のうち `wanted` の key の行を、`rows` の順のまま。
fn picked(rows: &[AgentRow], wanted: &[&str]) -> Vec<AgentRow> {
    rows.iter().filter(|r| wanted.contains(&r.key.as_str())).cloned().collect()
}

fn root_path(row: &AgentRow) -> String {
    row.root.as_ref().map(|r| r.path.clone()).unwrap_or_else(|| panic!("row {} has a root", row.key))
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

fn background_session(pid: i32, id: &str, cwd: &str) -> ClaudeSession {
    ClaudeSession {
        id: Some(id.to_string()),
        session_id: Some(format!("session-of-{id}")),
        pid: Some(pid),
        cwd: Some(cwd.to_string()),
        kind: Some(SessionKind::Background),
        name: Some("nightly".to_string()),
        ..Default::default()
    }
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

/// ```text
/// base/proj/                      .git はフォルダ(リポジトリ)
/// base/proj/src/
/// base/proj/.claude/worktrees/inner/   .git = gitdir: <base>/proj/.git/worktrees/inner      (リポジトリの中の worktree)
/// base/proj/vendor/sub/           .git = gitdir: ../../.git/modules/sub                     (submodule)
/// base/proj-feature/              .git = gitdir: <base>/proj/.git/worktrees/feature         (外の worktree・絶対)
/// base/proj-rel/                  .git = gitdir: ../proj/.git/worktrees/rel                 (外の worktree・相対)
/// base/proj-linked/               .git = gitdir: <base>/alias/.git/worktrees/linked         (外の worktree・リンク越しの gitdir)
/// base/alias    -> proj           (リポジトリへのシンボリックリンク)
/// base/wt-link  -> proj-feature   (worktree へのシンボリックリンク)
/// base/proj-2/                    .git はフォルダ(名前が前方一致する別のリポジトリ)
/// base/other/                     .git はフォルダ(ほかのリポジトリ)   base/other-wt/ = その外の worktree
/// base/group/nested/              .git はフォルダ                     base/away/nested-wt/ = その外の worktree
/// base/broken/                    .git = garbage                      base/emptygit/ .git = gitdir:
/// base/outside-sub/               .git = gitdir: <base>/proj/.git/modules/outside-sub       (worktree でない gitdir)
/// base/second-line/               .git = 1 行目は別の文・2 行目に worktree の gitdir        (1 行目しか読まない)
/// base/plain/                     git でないフォルダ
/// ```
fn tree() -> Tree {
    let dir = tempfile::tempdir().expect("tempdir");
    let raw = dir.path().to_path_buf();
    let base = raw.canonicalize().expect("canonicalize tempdir");
    let b = p(&base);
    git_dir(&base.join("proj"));
    for d in ["proj/src", "proj/.git/worktrees/feature", "proj-feature/src/lib", "plain", "other/src", "proj/.claude/worktrees/inner/src"] {
        std::fs::create_dir_all(base.join(d)).unwrap();
    }
    git_file(&base.join("proj/.claude/worktrees/inner"), &format!("gitdir: {b}/proj/.git/worktrees/inner\n"));
    git_file(&base.join("proj/vendor/sub"), "gitdir: ../../.git/modules/sub\n");
    git_file(&base.join("proj-feature"), &format!("gitdir: {b}/proj/.git/worktrees/feature\n"));
    git_file(&base.join("proj-rel"), "gitdir: ../proj/.git/worktrees/rel\n");
    std::os::unix::fs::symlink(base.join("proj"), base.join("alias")).unwrap();
    git_file(&base.join("proj-linked"), &format!("gitdir: {b}/alias/.git/worktrees/linked\n"));
    std::os::unix::fs::symlink(base.join("proj-feature"), base.join("wt-link")).unwrap();
    git_dir(&base.join("proj-2"));
    git_dir(&base.join("other"));
    git_file(&base.join("other-wt"), &format!("gitdir: {b}/other/.git/worktrees/wt\n"));
    git_dir(&base.join("group/nested"));
    git_file(&base.join("away/nested-wt"), &format!("gitdir: {b}/group/nested/.git/worktrees/wt\n"));
    git_file(&base.join("broken"), "garbage\n");
    git_file(&base.join("emptygit"), "gitdir:\n");
    git_file(&base.join("outside-sub"), &format!("gitdir: {b}/proj/.git/modules/outside-sub\n"));
    git_file(&base.join("second-line"), &format!("# not the gitdir line\ngitdir: {b}/proj/.git/worktrees/second\n"));
    Tree { _dir: dir, base, raw }
}

/// この木の行(root は要件94 の道具で付ける)。key の頭= リポジトリの窓から見た所(`in:` 中・`wt:` 外の worktree・それ以外は外)。
fn tree_rows(t: &Tree) -> Vec<AgentRow> {
    let at = |rel: &str| p(&t.base.join(rel));
    let raw = |rel: &str| p(&t.raw.join(rel));
    with_roots(
        vec![
            row("in:root", Some(&at("proj")), tmux("ttys001")),
            row("in:src", Some(&at("proj/src")), tmux("ttys002")),
            row("wt:abs", Some(&at("proj-feature")), tmux("ttys003")),
            row("wt:abs-src", Some(&at("proj-feature/src")), tmux("ttys004")),
            row("wt:rel", Some(&at("proj-rel")), tmux("ttys005")),
            // gitdir がシンボリックリンク越し(行の root は <base>/alias と書かれる)
            row("wt:via-link", Some(&at("proj-linked")), tmux("ttys006")),
            // cwd がシンボリックリンク越し
            row("wt:cwd-link", Some(&at("wt-link/src")), tmux("ttys007")),
            // /var/… と /private/var/… の取り違え(cwd の側・root の側)
            row("wt:raw", Some(&raw("proj-feature")), tmux("ttys008")),
            row("wt:raw-rel", Some(&raw("proj-rel")), tmux("ttys009")),
            row("in:inner", Some(&at("proj/.claude/worktrees/inner/src")), tmux("ttys010")),
            row("in:submodule", Some(&at("proj/vendor/sub")), tmux("ttys011")),
            row("proj-2", Some(&at("proj-2")), tmux("ttys012")),
            row("other:src", Some(&at("other/src")), tmux("ttys013")),
            row("other:wt", Some(&at("other-wt")), tmux("ttys014")),
            row("nested:root", Some(&at("group/nested")), tmux("ttys015")),
            row("nested:wt", Some(&at("away/nested-wt")), tmux("ttys016")),
            row("broken", Some(&at("broken")), tmux("ttys017")),
            row("emptygit", Some(&at("emptygit")), tmux("ttys018")),
            row("outside-sub", Some(&at("outside-sub")), tmux("ttys019")),
            row("second-line", Some(&at("second-line")), tmux("ttys020")),
            row("plain", Some(&at("plain")), tmux("ttys021")),
            row("no-cwd", None, tmux("ttys022")),
        ],
        NO_HOME,
    )
}

/// リポジトリの窓(root= base/proj)に出る行(来た順)。
const REPOSITORY_WINDOW: [&str; 11] = [
    "in:root", "in:src", "wt:abs", "wt:abs-src", "wt:rel", "wt:via-link", "wt:cwd-link", "wt:raw", "wt:raw-rel", "in:inner", "in:submodule",
];
/// そのうち、今までの範囲(cwd が root かその下)の行。
const REPOSITORY_WINDOW_BEFORE: [&str; 4] = ["in:root", "in:src", "in:inner", "in:submodule"];

// ---------------------------------------------------------------------------
// AC-106-1 パネルの範囲(契約1。純関数・tempdir の中の `.git`)
// ---------------------------------------------------------------------------

#[test]
fn ac106_1_test_setup_the_roots_are_the_ones_of_req94() {
    // 要件94 契約16 の今の動き(変えない)を、この木で確かめておく: worktree の行の root はもとのリポジトリ(書かれたまま・実際のパスにはしない)。
    let t = tree();
    let rows = tree_rows(&t);
    let root_of = |key: &str| rows.iter().find(|r| r.key == key).map(root_path).unwrap();
    let at = |rel: &str| p(&t.base.join(rel));
    for key in ["in:root", "in:src", "wt:abs", "wt:abs-src", "wt:rel", "wt:cwd-link", "wt:raw", "in:inner"] {
        assert_eq!(root_of(key), at("proj"), "{key}: the repository");
    }
    assert_eq!(root_of("wt:via-link"), at("alias"), "a gitdir written through a link gives a root written through that link");
    assert_eq!(root_of("wt:raw-rel"), p(&t.raw.join("proj")), "a relative gitdir is worked out from the folder as it was written");
    assert_eq!(root_of("in:submodule"), at("proj/vendor/sub"), "a submodule is its own root");
    assert_eq!(root_of("other:wt"), at("other"));
    assert_eq!(root_of("nested:wt"), at("group/nested"));
    for key in ["broken", "emptygit", "outside-sub", "second-line", "plain", "proj-2"] {
        assert_eq!(root_of(key), at(key), "{key}: its own folder");
    }
    assert_eq!(rows.iter().find(|r| r.key == "no-cwd").unwrap().root, None);
}

#[test]
fn ac106_1_the_window_of_a_repository_gets_the_rows_of_its_worktrees_outside_it() {
    let t = tree();
    let rows = tree_rows(&t);
    let kept = rows_in_root_and_worktrees(&rows, &t.base.join("proj"), NO_HOME);
    assert_eq!(
        keys(&kept),
        s(&REPOSITORY_WINDOW),
        "the rows under the root as before, and the rows of the worktrees outside it: gitdir absolute (wt:abs, wt:abs-src), relative (wt:rel), \
         through a symlink (wt:via-link), a cwd through a symlink (wt:cwd-link), /var written for /private/var (wt:raw, wt:raw-rel)"
    );
    assert_eq!(kept, picked(&rows, &REPOSITORY_WINDOW), "in the order they came, each once, and as they were (the root too)");
}

#[test]
fn ac106_1_the_root_is_compared_as_a_real_path_however_the_window_writes_it() {
    let t = tree();
    let rows = tree_rows(&t);
    for (how, root) in [("the /var alias", t.raw.join("proj")), ("a symlink to the repository", t.base.join("alias")), ("a / at the end", PathBuf::from(format!("{}/", p(&t.base.join("proj")))))] {
        assert_eq!(keys(&rows_in_root_and_worktrees(&rows, &root, NO_HOME)), s(&REPOSITORY_WINDOW), "the window's root written as {how}: {root:?}");
    }
}

#[test]
fn ac106_1_tmp_and_private_tmp_are_the_same_place() {
    let dir = tempfile::Builder::new().prefix("req106-").tempdir_in("/tmp").unwrap();
    let tmp = dir.path().to_path_buf();
    assert!(tmp.starts_with("/tmp"), "test setup: the folder is written under /tmp: {tmp:?}");
    let private = Path::new("/private").join(tmp.strip_prefix("/").unwrap());
    assert!(private.is_dir(), "test setup: /tmp is /private/tmp on this machine: {private:?}");
    git_dir(&tmp.join("proj"));
    // a: gitdir は /tmp で書き、cwd は /private/tmp で書く。b: その逆。
    git_file(&tmp.join("proj-a"), &format!("gitdir: {}/proj/.git/worktrees/a\n", p(&tmp)));
    git_file(&tmp.join("proj-b"), &format!("gitdir: {}/proj/.git/worktrees/b\n", p(&private)));
    let rows = with_roots(
        vec![row("a", Some(&p(&private.join("proj-a"))), tmux("ttys001")), row("b", Some(&p(&tmp.join("proj-b"))), tmux("ttys002"))],
        NO_HOME,
    );
    assert_eq!(root_path(&rows[0]), p(&tmp.join("proj")), "test setup: 要件94 writes the root as the gitdir line does");
    assert_eq!(root_path(&rows[1]), p(&private.join("proj")));
    for root in [tmp.join("proj"), private.join("proj")] {
        assert_eq!(keys(&rows_in_root_and_worktrees(&rows, &root, NO_HOME)), s(&["a", "b"]), "/tmp/x and /private/tmp/x are the same repository: {root:?}");
        assert!(rows_in_root(&rows, &root, NO_HOME).is_empty(), "… and neither row is under the root (the old range does not know them)");
    }
}

#[test]
fn ac106_1_the_window_of_a_worktree_folder_gets_the_rows_of_that_worktree_only() {
    let t = tree();
    let rows = tree_rows(&t);
    let own = ["wt:abs", "wt:abs-src", "wt:cwd-link", "wt:raw"];
    for root in [t.base.join("proj-feature"), t.base.join("wt-link"), t.raw.join("proj-feature")] {
        let kept = rows_in_root_and_worktrees(&rows, &root, NO_HOME);
        assert_eq!(keys(&kept), s(&own), "{root:?}: the rows in this worktree; not the repository's rows, not the other worktrees' rows");
        assert_eq!(kept, rows_in_root(&rows, &root, NO_HOME), "… which is the range of 要件102 (cwd in the root), as before");
    }
    // リポジトリの中の worktree のフォルダの窓も同じ(契約1 の 2)。
    let inner = t.base.join("proj/.claude/worktrees/inner");
    assert_eq!(keys(&rows_in_root_and_worktrees(&rows, &inner, NO_HOME)), s(&["in:inner"]));
    assert_eq!(keys(&rows_in_root_and_worktrees(&rows, &t.base.join("proj-rel"), NO_HOME)), s(&["wt:rel", "wt:raw-rel"]));
}

#[test]
fn ac106_1_the_other_windows_answer_as_before() {
    let t = tree();
    let rows = tree_rows(&t);
    let cases: [(&str, &[&str]); 11] = [
        // リポジトリの中のフォルダの窓: 外の worktree の行は入らない
        ("proj/src", &["in:src"]),
        // submodule の窓・submodule の行
        ("proj/vendor/sub", &["in:submodule"]),
        // 名前が前方一致するだけの別のリポジトリ
        ("proj-2", &["proj-2"]),
        // 壊れた `.git`・worktree でない gitdir・2 行目にだけ gitdir がある `.git`・git でないフォルダ
        ("broken", &["broken"]),
        ("emptygit", &["emptygit"]),
        ("outside-sub", &["outside-sub"]),
        ("second-line", &["second-line"]),
        ("plain", &["plain"]),
        // リポジトリの親のフォルダの窓: 中の行だけ(その外の worktree の行は入らない)
        ("group", &["nested:root"]),
        // worktree の親のフォルダの窓
        ("away", &["nested:wt"]),
        // 何もかもの親: cwd が中の行ぜんぶ(今までどおり)
        ("", &[
            "in:root", "in:src", "wt:abs", "wt:abs-src", "wt:rel", "wt:via-link", "wt:cwd-link", "wt:raw", "wt:raw-rel", "in:inner", "in:submodule",
            "proj-2", "other:src", "other:wt", "nested:root", "nested:wt", "broken", "emptygit", "outside-sub", "second-line", "plain",
        ]),
    ];
    for (rel, wanted) in cases {
        let root = if rel.is_empty() { t.base.clone() } else { t.base.join(rel) };
        let kept = rows_in_root_and_worktrees(&rows, &root, NO_HOME);
        assert_eq!(keys(&kept), s(wanted), "the window of {root:?}");
        assert_eq!(kept, rows_in_root(&rows, &root, NO_HOME), "{root:?}: the same answer as the range of 要件102");
    }
}

#[test]
fn ac106_1_every_repository_window_gets_its_own_worktrees_and_no_other_repositorys() {
    let t = tree();
    let rows = tree_rows(&t);
    assert_eq!(keys(&rows_in_root_and_worktrees(&rows, &t.base.join("other"), NO_HOME)), s(&["other:src", "other:wt"]), "none of proj's rows");
    assert_eq!(keys(&rows_in_root_and_worktrees(&rows, &t.base.join("group/nested"), NO_HOME)), s(&["nested:root", "nested:wt"]));
    let proj = key_set(&rows_in_root_and_worktrees(&rows, &t.base.join("proj"), NO_HOME));
    for key in ["proj-2", "other:src", "other:wt", "nested:root", "nested:wt", "broken", "emptygit", "outside-sub", "second-line", "plain", "no-cwd"] {
        assert!(!proj.contains(key), "{key} is not shown in the window of proj: {proj:?}");
    }
}

#[test]
fn ac106_1_the_range_is_decided_from_the_rows_root_and_reads_no_git_file_itself() {
    let t = tree();
    let proj = t.base.join("proj");
    // 外の worktree の行でも、root の付いていない行(スナップショットを通っていない行)は cwd だけで決まる。
    let bare = row("wt:no-root", Some(&p(&t.base.join("proj-feature"))), tmux("ttys001"));
    assert_eq!(bare.root, None);
    assert!(rows_in_root_and_worktrees(&[bare.clone()], &proj, NO_HOME).is_empty(), "no root on the row: only its cwd counts (and it is outside)");
    assert_eq!(keys(&rows_in_root_and_worktrees(&with_roots(vec![bare], NO_HOME), &proj, NO_HOME)), s(&["wt:no-root"]), "the same row with the root of 要件94");
    // 逆に、root がリポジトリと書かれた行は、cwd に `.git` が無くても出る(行の値だけで決める)。
    let mut by_value = row("by-value", Some(&p(&t.base.join("plain"))), tmux("ttys002"));
    by_value.root = Some(RowRoot { path: p(&proj), display_path: p(&proj) });
    assert_eq!(keys(&rows_in_root_and_worktrees(&[by_value], &proj, NO_HOME)), s(&["by-value"]));
    // 走査: 範囲の関数は `.git` の読み手を知らない。
    let body = fn_body(&code_of(PANEL_FILE), "rows_in_root_and_worktrees");
    for needle in ["git_at", "read_git_entry", "resolve_worktree", "resolve_root", "File::open", "read_to_string(", "metadata(", "Command::new("] {
        assert!(!body.contains(needle), "rows_in_root_and_worktrees must not contain {needle:?} (the row's root is the one of the snapshot): {body}");
    }
}

#[test]
fn ac106_1_cwds_written_with_a_tilde_are_expanded_with_home() {
    let t = tree();
    let home = p(&t.base);
    let rows = with_roots(
        vec![
            row("t:wt", Some("~/proj-feature/src"), tmux("ttys001")),
            row("t:in", Some("~/proj/src"), tmux("ttys002")),
            row("t:other", Some("~/other"), tmux("ttys003")),
            row("t:home", Some("~"), tmux("ttys004")),
        ],
        &home,
    );
    assert_eq!(rows[0].root, Some(RowRoot { path: p(&t.base.join("proj")), display_path: "~/proj".to_string() }), "test setup: the root of 要件94");
    assert_eq!(keys(&rows_in_root_and_worktrees(&rows, &t.base.join("proj"), &home)), s(&["t:wt", "t:in"]));
    assert_eq!(keys(&rows_in_root(&rows, &t.base.join("proj"), &home)), s(&["t:in"]));
}

#[test]
fn ac106_1_the_place_does_not_matter() {
    let t = tree();
    let cwd = p(&t.base.join("proj-feature/src"));
    let rows = with_roots(
        vec![
            row("terminal:1", Some(&cwd), Origin::Vellis { session_id: 1, label: "main".into(), root_name: "proj-feature".into(), tab_title: "T".into() }),
            row("pid:2", Some(&cwd), tmux("ttys002")),
            row("pid:3", Some(&cwd), Origin::App { name: "iTerm".into(), tty: Some("ttys004".into()) }),
            row("pid:4", Some(&cwd), Origin::App { name: "Claude".into(), tty: None }),
            row("bg:5", Some(&cwd), Origin::Background { tty: None }),
            row("pid:6", Some(&cwd), Origin::Other { tty: None }),
        ],
        NO_HOME,
    );
    assert_eq!(rows_in_root_and_worktrees(&rows, &t.base.join("proj"), NO_HOME), rows, "Vellis, tmux, apps, Background and Other alike");
}

#[test]
fn ac106_1_rows_in_root_answers_as_before() {
    let t = tree();
    let rows = tree_rows(&t);
    let kept = rows_in_root(&rows, &t.base.join("proj"), NO_HOME);
    assert_eq!(keys(&kept), s(&REPOSITORY_WINDOW_BEFORE), "rows_in_root is the range of 要件102: the cwd is the root or under it (契約6 の 4)");
    assert_eq!(kept, picked(&rows, &REPOSITORY_WINDOW_BEFORE));
    assert_eq!(keys(&rows_in_root(&rows, &t.base.join("proj-feature"), NO_HOME)), s(&["wt:abs", "wt:abs-src", "wt:cwd-link", "wt:raw"]));
    assert!(code_of(PANEL_FILE).contains("pub fn rows_in_root("), "the function of 要件102 stays (the wider range is another function)");
}

#[test]
fn ac106_1_panel_rows_is_the_wider_range_of_this_macs_rows_and_never_a_remote_machines() {
    let t = tree();
    let local = tree_rows(&t);
    // リモートのマシンが、同じパスと同じ root を知らせてきた行(出さない= 要件102 契約4 の 2 のまま)。
    let mut far = row("remote:mac-mini:pid:1", Some(&p(&t.base.join("proj-feature"))), Origin::Tmux { tty: None, session: None });
    far.root = Some(RowRoot { path: p(&t.base.join("proj")), display_path: p(&t.base.join("proj")) });
    let mut far_inside = row("remote:mac-mini:pid:2", Some(&p(&t.base.join("proj/src"))), Origin::Tmux { tty: None, session: None });
    far_inside.root = far.root.clone();
    let mut remote = RemoteMachine::new("mac-mini");
    remote.apply_rows(vec![far, far_inside], NOW);
    let snap = snapshot_of(local.clone(), &[remote]);
    assert_eq!(snap.machines.len(), 2, "test setup: This Mac and one remote machine");

    let rows = panel_rows(&snap, &t.base.join("proj"), NO_HOME);
    assert_eq!(key_set(&rows), set(&REPOSITORY_WINDOW), "the panel of the repository's window: the rows of the worktrees outside it too, no remote row");
    assert_eq!(rows.len(), REPOSITORY_WINDOW.len(), "each row once");
    for row in &rows {
        assert_eq!(Some(row), local.iter().find(|r| r.key == row.key), "{}: the row as it is in the list", row.key);
    }
    assert_eq!(key_set(&panel_rows(&snap, &t.base.join("proj-feature"), NO_HOME)), set(&["wt:abs", "wt:abs-src", "wt:cwd-link", "wt:raw"]));
    assert_eq!(key_set(&panel_rows(&snap, &t.base.join("proj/src"), NO_HOME)), set(&["in:src"]));

    // 走査: 一覧も押したときも通る `panel_rows` が、This Mac の行を広げた範囲に通す。
    let body = fn_body(&code_of(PANEL_FILE), "panel_rows");
    assert_eq!(call_positions(&body, "rows_in_root_and_worktrees").len(), 1, "panel_rows goes through the wider range: {body}");
    assert_eq!(call_positions(&body, "local_rows").len(), 1, "… of This Mac's rows only: {body}");
    assert!(call_positions(&body, "rows_in_root").is_empty(), "… and no longer through the range of the cwd alone: {body}");
}

// ---------------------------------------------------------------------------
// AC-106-2 押したとき(契約1 の 4): `agent_panel_open` が引き直す範囲
// ---------------------------------------------------------------------------

/// 押す行: 外の worktree の tmux の行と Background の行・リポジトリの中の tmux の行。
fn pressed_rows(t: &Tree) -> Vec<AgentRow> {
    let mut tmux_row = row("pid:4101", Some(&p(&t.base.join("proj-feature/src"))), Origin::Tmux { tty: Some("ttys031".into()), session: Some("feature".into()) });
    tmux_row.pid = Some(4101);
    let mut background = row("bg:nightly", Some(&p(&t.base.join("proj-rel"))), Origin::Background { tty: None });
    background.pid = Some(45898);
    background.name = "nightly".to_string();
    let inside = row("pid:4200", Some(&p(&t.base.join("proj/src"))), tmux("ttys032"));
    with_roots(vec![tmux_row, background, inside], NO_HOME)
}

#[test]
fn ac106_2_the_repository_window_finds_a_tmux_row_and_a_background_row_of_a_worktree_outside_it() {
    let t = tree();
    let local = pressed_rows(&t);
    let sessions = vec![background_session(45898, "a1b2c3d4", &p(&t.base.join("proj-rel")))];
    let snap = snapshot_of(local.clone(), &[]);
    let rows = panel_rows(&snap, &t.base.join("proj"), NO_HOME);
    assert_eq!(
        plan_for_key(&rows, "pid:4101", &sessions),
        Some(PanelOpenPlan::TmuxPane { tty: "ttys031".into() }),
        "a tmux row in a worktree outside the repository: its pane (the command answers `tmux`)"
    );
    assert_eq!(
        plan_for_key(&rows, "bg:nightly", &sessions),
        Some(PanelOpenPlan::Attach { id: "a1b2c3d4".into(), name: "nightly".into() }),
        "a Background row in a worktree outside the repository: its attach (the command answers `attach`)"
    );
    assert_eq!(plan_for_key(&rows, "pid:4200", &sessions), Some(PanelOpenPlan::TmuxPane { tty: "ttys032".into() }), "a row under the root, as before");
    // 今までの範囲では見つからなかった(= 窓が `nothing` と答え、1 行が出ていた)。
    let before = rows_in_root(&local, &t.base.join("proj"), NO_HOME);
    assert_eq!(plan_for_key(&before, "pid:4101", &sessions), None);
    assert_eq!(plan_for_key(&before, "bg:nightly", &sessions), None);
}

/// 要件111 ステージ2 で名前と注記を改めた(2026-12-20・期待を変えない整理。根拠= req-111.md 判断の記録 ステージ1 の 18 の ④)。
/// 前の名前= `ac106_2_the_window_of_a_worktree_folder_still_does_nothing_for_the_rows_outside_it`。見ているのは一覧の範囲
/// (`panel_rows` と、その行から引く `plan_for_key`)で、期待は同じ。コマンドの段では、要件111 契約6・14 で `agent_panel_open` が
/// この Mac のすべての行(`local_rows(`)から引くので、worktree のフォルダの窓からも外の行を key で開ける(パネルに行が出ないので画面からは
/// 押せない。Show All の真偽は Web から来るので Rust で縛っても境界にならない=事後確認)。
#[test]
fn ac106_2_the_list_of_a_worktree_folders_window_has_no_rows_outside_it() {
    let t = tree();
    let sessions = vec![background_session(45898, "a1b2c3d4", &p(&t.base.join("proj-rel")))];
    let snap = snapshot_of(pressed_rows(&t), &[]);
    // worktree のフォルダの窓(root= proj-feature): 自分の行は出せる。リポジトリの中の行・ほかの worktree の行は今までどおり無い(答えは `nothing`)。
    let rows = panel_rows(&snap, &t.base.join("proj-feature"), NO_HOME);
    assert_eq!(plan_for_key(&rows, "pid:4101", &sessions), Some(PanelOpenPlan::TmuxPane { tty: "ttys031".into() }));
    assert_eq!(plan_for_key(&rows, "pid:4200", &sessions), None, "a row of the repository is not in the window of the worktree's folder");
    assert_eq!(plan_for_key(&rows, "bg:nightly", &sessions), None, "a row of another worktree is not there either");
    // リポジトリの中のフォルダの窓・ほかのリポジトリの窓からも、外の worktree の行は引けない。
    for other in ["proj/src", "other", "plain"] {
        let rows = panel_rows(&snap, &t.base.join(other), NO_HOME);
        assert_eq!(plan_for_key(&rows, "pid:4101", &sessions), None, "the window of {other}");
        assert_eq!(plan_for_key(&rows, "bg:nightly", &sessions), None, "the window of {other}");
    }
}

/// 要件111 ステージ2 で名前を改めた(2026-12-20・期待を変えない整理。根拠= req-111.md 判断の記録 ステージ1 の 18 の ④)。
/// 前の名前= `ac106_2_a_remote_row_and_a_key_that_is_not_in_the_list_still_do_nothing`。見ているのは一覧(`panel_rows`)から引く
/// `plan_for_key` で、期待は同じ。リモートのマシンの行はコマンドの段(`local_rows(`=この Mac の行だけ)でも引けない。
#[test]
fn ac106_2_a_remote_row_and_a_key_that_is_not_in_the_list_are_not_found() {
    let t = tree();
    let mut far = row("remote:mac-mini:pid:4101", Some(&p(&t.base.join("proj-feature"))), Origin::Tmux { tty: Some("ttys031".into()), session: None });
    far.root = Some(RowRoot { path: p(&t.base.join("proj")), display_path: p(&t.base.join("proj")) });
    let mut remote = RemoteMachine::new("mac-mini");
    remote.apply_rows(vec![far], NOW);
    let snap = snapshot_of(pressed_rows(&t), &[remote]);
    let rows = panel_rows(&snap, &t.base.join("proj"), NO_HOME);
    assert_eq!(plan_for_key(&rows, "remote:mac-mini:pid:4101", &[]), None, "a remote machine's row is not in the panel (要件102 契約4 の 2)");
    assert_eq!(plan_for_key(&rows, "pid:9999", &[]), None);
    assert_eq!(plan_for_key(&rows, "", &[]), None);
    assert_eq!(plan_for_key(&rows, &p(&t.base.join("proj-feature")), &[]), None, "a key is never read as a path");
}

/// 要件111 ステージ2 で名前を改めた(2026-12-20・期待を変えない整理。根拠= req-111.md 判断の記録 ステージ1 の 18 の ④)。
/// 前の名前= `ac106_2_the_open_command_looks_the_row_up_in_the_same_range_as_the_list`(要件111 ステージ1 で期待を改めたあとは、押す側は
/// 一覧より広い `local_rows(` で引くので、名前が中身と合っていなかった)。期待は下のとおり同じ。
#[test]
fn ac106_2_the_open_command_looks_the_row_up_in_this_macs_rows_not_only_the_list() {
    // 要件111 で改めた(2026-12-18・仕様の変更に合わせる。根拠= req-111.md 契約6・14・(h)): Sessions のパネルの Show All は
    // この Mac のすべてのエージェントのセッションを出し、その行も押して開ける。一覧は Show All のとき `local_rows(`・ほかは今のまま
    // `panel_rows(`(root と外の worktree の範囲)。押す側は、どちらで出た行も引けるよう `local_rows(`(Agents の窓と同じ。root の範囲は
    // その中に入る)。前の期待= 一覧も押す側も `panel_rows(` を 1 回だけ・`local_rows(` は使わない。
    let code = code_of(PANEL_COMMANDS_FILE);
    let list = fn_body(&code, "agent_panel_list");
    assert_eq!(call_positions(&list, "panel_rows").len(), 1, "agent_panel_list takes the root's range from panel_rows( once: {list}");
    assert_eq!(call_positions(&list, "local_rows").len(), 1, "… and with Show All every row of This Mac (local_rows( once): {list}");
    let open = fn_body(&code, "agent_panel_open");
    assert_eq!(call_positions(&open, "local_rows").len(), 1, "agent_panel_open looks the key up in This Mac's rows (local_rows( once), so a row of either list is found: {open}");
    for cmd in ["agent_panel_list", "agent_panel_open"] {
        let body = fn_body(&code, cmd);
        for narrower in ["rows_in_root", "rows_in_root_and_worktrees"] {
            assert!(call_positions(&body, narrower).is_empty(), "{cmd} does not build a range of its own ({narrower}): {body}");
        }
    }
    assert!(call_positions(&code, "rows_in_root").is_empty(), "{PANEL_COMMANDS_FILE} does not call the range of the cwd alone");
    let open = fn_body(&code, "agent_panel_open");
    assert!(open.contains("plan_for_key(") && open.contains("AgentPanelOpen::Nothing"), "a key that is not in that range still answers `nothing`");
    assert!(open.contains(".snapshot("), "the row is looked up again in the latest list (要件102 契約11 の 2)");
}

// ---------------------------------------------------------------------------
// AC-106-3 の Rust の部分(契約2 の 1): worktree を見分ける純関数
// ---------------------------------------------------------------------------

/// 差し替えの木: `<dir>/.git` の見え方を dir ごとに。無い dir は Missing。
fn git_tree(entries: &[(&str, GitEntry)]) -> HashMap<String, GitEntry> {
    entries.iter().map(|(d, e)| (d.to_string(), e.clone())).collect()
}

fn file(line: &str) -> GitEntry {
    GitEntry::File(line.to_string())
}

fn worktree(dir: &str, repository: &str) -> Option<Worktree> {
    Some(Worktree { dir: dir.to_string(), repository: repository.to_string() })
}

/// `resolve_worktree` と `resolve_root` を同じ木に当て、(worktree, root, worktree が尋ねた dir, root が尋ねた dir) を返す。
fn resolved(cwd: Option<&str>, tree: &HashMap<String, GitEntry>) -> (Option<Worktree>, Option<String>, Vec<String>, Vec<String>) {
    let asked_w: RefCell<Vec<String>> = RefCell::new(Vec::new());
    let found = resolve_worktree(cwd, &|dir: &str| {
        asked_w.borrow_mut().push(dir.to_string());
        tree.get(dir).cloned().unwrap_or(GitEntry::Missing)
    });
    let asked_r: RefCell<Vec<String>> = RefCell::new(Vec::new());
    let root = resolve_root(cwd, &|dir: &str| {
        asked_r.borrow_mut().push(dir.to_string());
        tree.get(dir).cloned().unwrap_or(GitEntry::Missing)
    });
    (found, root, asked_w.into_inner(), asked_r.into_inner())
}

fn sample_git_tree() -> HashMap<String, GitEntry> {
    git_tree(&[
        ("/w/proj", GitEntry::Dir),
        ("/w/proj-feature", file("gitdir: /w/proj/.git/worktrees/proj-feature")),
        ("/w/proj-rel", file("gitdir: ../proj/.git/worktrees/rel")),
        ("/w/proj/.claude/worktrees/inner", file("gitdir: /w/proj/.git/worktrees/inner")),
        ("/w/proj/vendor/sub", file("gitdir: ../../.git/modules/sub")),
        ("/w/spaced", file("  gitdir:   /w/proj/.git/worktrees/spaced/  ")),
        ("/w/broken", file("garbage")),
        ("/w/emptygit", file("gitdir:")),
        ("/w/no-name", file("gitdir: /w/proj/.git/worktrees/")),
        ("/w/not-worktrees", file("gitdir: /w/proj/.git/modules/x")),
        ("/w/unreadable", GitEntry::Unreadable),
        // worktree の中に置かれた別のリポジトリ(最初の `.git` はこのフォルダ)
        ("/w/proj-feature/vendor/repo", GitEntry::Dir),
    ])
}

#[test]
fn ac106_3_a_folder_in_a_worktree_is_told_with_the_worktrees_folder_and_its_repository() {
    let tree = sample_git_tree();
    let cases: [(&str, Option<Worktree>); 9] = [
        ("/w/proj-feature", worktree("/w/proj-feature", "/w/proj")),
        ("/w/proj-feature/src/deep", worktree("/w/proj-feature", "/w/proj")),
        ("/w/proj-feature/", worktree("/w/proj-feature", "/w/proj")),
        ("/w/proj-rel", worktree("/w/proj-rel", "/w/proj")),
        ("/w/proj-rel/a/b", worktree("/w/proj-rel", "/w/proj")),
        ("/w/proj/.claude/worktrees/inner", worktree("/w/proj/.claude/worktrees/inner", "/w/proj")),
        ("/w/proj/.claude/worktrees/inner/src", worktree("/w/proj/.claude/worktrees/inner", "/w/proj")),
        ("/w/spaced", worktree("/w/spaced", "/w/proj")),
        ("/w/spaced/x", worktree("/w/spaced", "/w/proj")),
    ];
    for (cwd, wanted) in cases {
        let (found, root, asked_w, asked_r) = resolved(Some(cwd), &tree);
        assert_eq!(found, wanted, "the worktree of {cwd}");
        assert_eq!(root, found.as_ref().map(|w| w.repository.clone()), "{cwd}: the repository is the root resolve_root answers");
        assert_eq!(asked_w, asked_r, "{cwd}: the same folders are asked, in the same order, as resolve_root asks (not past the first .git)");
    }
}

#[test]
fn ac106_3_anything_else_is_not_a_worktree() {
    let tree = sample_git_tree();
    for cwd in [
        "/w/proj",
        "/w/proj/src",
        "/w/proj/vendor/sub",
        "/w/proj/vendor/sub/lib",
        "/w/broken",
        "/w/emptygit/x",
        "/w/no-name",
        "/w/not-worktrees",
        "/w/unreadable/x",
        "/w/plain/deep",
        "/",
        // 最初の `.git` で決まる: worktree の中の別のリポジトリは worktree ではない
        "/w/proj-feature/vendor/repo",
        "/w/proj-feature/vendor/repo/src",
    ] {
        let (found, _root, asked_w, asked_r) = resolved(Some(cwd), &tree);
        assert_eq!(found, None, "{cwd} is not in a worktree");
        assert_eq!(asked_w, asked_r, "{cwd}: the same folders are asked as resolve_root asks");
    }
    for nothing in [None, Some("")] {
        let (found, root, asked_w, _) = resolved(nothing, &tree);
        assert_eq!((found, root), (None, None), "no cwd");
        assert!(asked_w.is_empty(), "no cwd: nothing is asked");
    }
}

#[test]
fn ac106_3_the_walk_is_the_one_of_req94_and_reads_nothing_itself() {
    // `MAX_ROOT_DEPTH` 個までしか尋ねない(それより上に worktree の `.git` があっても見ない)。
    let deep = format!("/top{}", "/d".repeat(MAX_ROOT_DEPTH + 10));
    let tree = git_tree(&[("/top", file("gitdir: /w/proj/.git/worktrees/top"))]);
    let (found, root, asked_w, asked_r) = resolved(Some(&deep), &tree);
    assert_eq!(found, None, "the walk stops after MAX_ROOT_DEPTH folders");
    assert_eq!(root.as_deref(), Some(deep.as_str()), "test setup: resolve_root gives the folder itself there");
    assert_eq!(asked_w.len(), MAX_ROOT_DEPTH);
    assert_eq!(asked_w, asked_r);

    // 走査: 純関数(`git_at` の答えだけで決める)。git のコマンドも、フォルダの一覧も、ファイルの読み込みも無い。
    let code = code_of(GIT_ROOT_FILE);
    for name in ["resolve_worktree", "worktree_of_cwd_skipping_claude_home"] {
        let body = fn_body(&code, name);
        for needle in ["std::fs", "File::open", "metadata(", "read_to_string(", "read_dir(", "canonicalize(", "Command::new(", "std::process"] {
            assert!(!body.contains(needle), "{name} must not contain {needle:?} (it knows the files through git_at only): {body}");
        }
    }
    assert!(fn_body(&code, "resolve_worktree").contains("git_at"), "resolve_worktree asks git_at (itself, or through the walk it shares with resolve_root)");
    for needle in ["Command::new(", "std::process", "read_dir(", "read_to_string(", "fs::read("] {
        assert!(!code.contains(needle), "{GIT_ROOT_FILE} must not contain {needle:?} (要件94 契約16: only <dir>/.git is looked at, no git command)");
    }
    assert!(code.contains("GIT_FILE_MAX_BYTES"), "a .git file is still read up to its first line, GIT_FILE_MAX_BYTES at most");
}

#[test]
fn ac106_3_the_homes_claude_code_folder_is_never_asked() {
    let home = "/Users/u";
    // 尋ねられれば worktree と答える木(尋ねないことを確かめる)。
    let tree = git_tree(&[
        ("/Users/u/.claude/worktrees/x", file("gitdir: /Users/u/proj/.git/worktrees/x")),
        ("/Users/u/.claude", file("gitdir: /Users/u/proj/.git/worktrees/home")),
        ("/Users/u/.claudex/wt", file("gitdir: /Users/u/proj/.git/worktrees/other")),
        ("/Users/u/proj/.claude/worktrees/y", file("gitdir: /Users/u/proj/.git/worktrees/y")),
    ]);
    let ask = |cwd: &str, home: Option<&str>| {
        let asked: RefCell<Vec<String>> = RefCell::new(Vec::new());
        let found = worktree_of_cwd_skipping_claude_home(cwd, home, &|dir: &str| {
            asked.borrow_mut().push(dir.to_string());
            tree.get(dir).cloned().unwrap_or(GitEntry::Missing)
        });
        (found, asked.into_inner())
    };
    for cwd in ["/Users/u/.claude", "/Users/u/.claude/", "/Users/u/.claude/worktrees/x", "/Users/u/.claude/worktrees/x/src"] {
        for home in [home, "/Users/u/"] {
            let (found, asked) = ask(cwd, Some(home));
            assert_eq!(found, None, "{cwd} (home {home}): a folder in the home's Claude Code folder is not looked at");
            assert!(asked.is_empty(), "{cwd} (home {home}): nothing is asked: {asked:?}");
        }
    }
    assert_eq!(ask("", Some(home)), (None, Vec::new()), "no cwd: nothing is asked");
    // 名前が前方一致するだけのフォルダ・リポジトリの中の同じ名前のフォルダは除かない。
    assert_eq!(ask("/Users/u/.claudex/wt/src", Some(home)).0, worktree("/Users/u/.claudex/wt", "/Users/u/proj"));
    assert_eq!(ask("/Users/u/proj/.claude/worktrees/y/src", Some(home)).0, worktree("/Users/u/proj/.claude/worktrees/y", "/Users/u/proj"));
    // home が無ければ除かない(`resolve_worktree` と同じ)。
    for no_home in [None, Some("")] {
        assert_eq!(ask("/Users/u/.claude/worktrees/x/src", no_home).0, worktree("/Users/u/.claude/worktrees/x", "/Users/u/proj"));
    }
    let (found, asked) = ask("/Users/u/.claudex/wt/src", Some(home));
    assert_eq!(found, resolve_worktree(Some("/Users/u/.claudex/wt/src"), &|dir: &str| tree.get(dir).cloned().unwrap_or(GitEntry::Missing)));
    assert_eq!(asked, s(&["/Users/u/.claudex/wt/src", "/Users/u/.claudex/wt"]), "the walk of resolve_worktree");
}

// ---------------------------------------------------------------------------
// AC-106-3 の Rust の部分(契約2・契約6 の 3): 一覧の答えに足す worktree のフォルダ
// ---------------------------------------------------------------------------

/// Web の `agentPanelFolder`(src/lib/agents/agent-panel.ts)と同じ文字の比べ方(acceptance_req102c.rs と同じ写し)。
fn web_folder(cwd: &str, root_display: &str) -> String {
    let (path, root) = (trimmed(cwd), trimmed(root_display));
    if path == root {
        return ".".to_string();
    }
    let prefix = if root == "/" { "/".to_string() } else { format!("{root}/") };
    if !root.is_empty() && path.starts_with(&prefix) {
        return path[prefix.len()..].to_string();
    }
    cwd.to_string()
}

fn trimmed(path: &str) -> String {
    let t = path.trim_end_matches('/');
    if t.is_empty() && path.starts_with('/') {
        "/".to_string()
    } else {
        t.to_string()
    }
}

/// Web の `agentPanelFolderView`(要件106。src/lib/agents/agent-panel.req106.acceptance.test.ts が同じ決まりを固定する)の写し: (欄の文字, 印)。
/// worktree のフォルダが無い → 今までの文字・印なし。cwd が root かその下 → 今までの文字と印。root の外 → `<フォルダ名>` か `<フォルダ名>/<相対>` と印。
fn web_folder_view(cwd: &str, root_display: &str, worktree_dir: Option<&str>) -> (String, bool) {
    let as_before = web_folder(cwd, root_display);
    let Some(dir) = worktree_dir.filter(|d| !d.is_empty()) else {
        return (as_before, false);
    };
    let (path, root, dir) = (trimmed(cwd), trimmed(root_display), trimmed(dir));
    let root_prefix = if root == "/" { "/".to_string() } else { format!("{root}/") };
    if path == root || (!root.is_empty() && path.starts_with(&root_prefix)) {
        return (as_before, true);
    }
    let name = dir.rsplit('/').next().unwrap_or(dir.as_str()).to_string();
    if path == dir {
        return (name, true);
    }
    let dir_prefix = format!("{dir}/");
    match path.strip_prefix(&dir_prefix) {
        Some(rest) => (format!("{name}/{rest}"), true),
        None => (as_before, true),
    }
}

/// command と同じ順(`panel_rows` → `with_real_paths` → `worktree_folders`)で、窓 `root` の一覧を作る。
fn listed(snapshot: &AgentsSnapshot, root: &Path, home: &str) -> (Vec<AgentRow>, String, BTreeMap<String, String>) {
    let rows = panel_rows(snapshot, root, home);
    let (rows, root_display) = with_real_paths(rows, root, home);
    let worktrees = worktree_folders(&rows, home, &read_git_entry);
    (rows, root_display, worktrees)
}

/// 一覧の行 `key` の(欄の文字, 印)。
fn folder_cell(rows: &[AgentRow], root_display: &str, worktrees: &BTreeMap<String, String>, key: &str) -> (String, bool) {
    let row = rows.iter().find(|r| r.key == key).unwrap_or_else(|| panic!("row {key} is listed"));
    let cwd = row.cwd.as_deref().unwrap_or_else(|| panic!("row {key} has a cwd"));
    web_folder_view(cwd, root_display, worktrees.get(key).map(String::as_str))
}

#[test]
fn ac106_3_the_listing_of_the_repository_window_names_the_worktree_of_each_row_in_one() {
    let t = tree();
    let snap = snapshot_of(tree_rows(&t), &[]);
    let at = |rel: &str| p(&t.base.join(rel));
    // リンク越しに書いた root でも、行の cwd・root・worktree のフォルダは実際のパスでそろう。
    for root in [t.base.join("proj"), t.base.join("alias"), t.raw.join("proj")] {
        let (rows, root_display, worktrees) = listed(&snap, &root, NO_HOME);
        assert_eq!(root_display, at("proj"), "{root:?}: the root as its real path (要件102 の with_real_paths のまま)");
        let wanted: BTreeMap<String, String> = [
            ("wt:abs", at("proj-feature")),
            ("wt:abs-src", at("proj-feature")),
            ("wt:cwd-link", at("proj-feature")),
            ("wt:raw", at("proj-feature")),
            ("wt:rel", at("proj-rel")),
            ("wt:raw-rel", at("proj-rel")),
            ("wt:via-link", at("proj-linked")),
            ("in:inner", at("proj/.claude/worktrees/inner")),
        ]
        .into_iter()
        .map(|(k, v)| (k.to_string(), v))
        .collect();
        assert_eq!(worktrees, wanted, "{root:?}: row key → the folder of its worktree, written as the row's cwd is; rows not in a worktree have no entry");

        // 契約2 の 2: 窓の root の外にある worktree の行= `<worktree のフォルダ名>` か `<フォルダ名>/<相対>` と印。
        let cell = |key: &str| folder_cell(&rows, &root_display, &worktrees, key);
        assert_eq!(cell("wt:abs"), ("proj-feature".to_string(), true));
        assert_eq!(cell("wt:abs-src"), ("proj-feature/src".to_string(), true));
        assert_eq!(cell("wt:cwd-link"), ("proj-feature/src".to_string(), true), "a cwd written through a link is told by the worktree's real name");
        assert_eq!(cell("wt:raw"), ("proj-feature".to_string(), true));
        assert_eq!(cell("wt:rel"), ("proj-rel".to_string(), true));
        assert_eq!(cell("wt:raw-rel"), ("proj-rel".to_string(), true));
        assert_eq!(cell("wt:via-link"), ("proj-linked".to_string(), true));
        // 契約2 の 3: 中の worktree の行= 今までの相対の文字と印。worktree でない行= 今のまま・印なし。
        assert_eq!(cell("in:inner"), (".claude/worktrees/inner/src".to_string(), true));
        assert_eq!(cell("in:root"), (".".to_string(), false));
        assert_eq!(cell("in:src"), ("src".to_string(), false));
        assert_eq!(cell("in:submodule"), ("vendor/sub".to_string(), false), "a submodule is not a worktree");
    }
}

#[test]
fn ac106_3_the_listing_of_a_worktree_folders_window_marks_its_rows_and_keeps_their_folder() {
    let t = tree();
    let snap = snapshot_of(tree_rows(&t), &[]);
    for root in [t.base.join("proj-feature"), t.base.join("wt-link")] {
        let (rows, root_display, worktrees) = listed(&snap, &root, NO_HOME);
        assert_eq!(root_display, p(&t.base.join("proj-feature")));
        assert_eq!(key_set(&rows), set(&["wt:abs", "wt:abs-src", "wt:cwd-link", "wt:raw"]));
        assert_eq!(worktrees.keys().cloned().collect::<BTreeSet<_>>(), key_set(&rows), "every row of this window is in the worktree");
        let cell = |key: &str| folder_cell(&rows, &root_display, &worktrees, key);
        assert_eq!(cell("wt:abs"), (".".to_string(), true), "the root itself: `.` as before, and the mark (契約2 の 3)");
        assert_eq!(cell("wt:raw"), (".".to_string(), true));
        assert_eq!(cell("wt:abs-src"), ("src".to_string(), true));
        assert_eq!(cell("wt:cwd-link"), ("src".to_string(), true));
    }
    // git でないフォルダ・ほかの窓: worktree でない行に印は付かない。
    let (rows, root_display, worktrees) = listed(&snap, &t.base.join("plain"), NO_HOME);
    assert_eq!(keys(&rows), s(&["plain"]));
    assert!(worktrees.is_empty(), "no row in a worktree: an empty map");
    assert_eq!(folder_cell(&rows, &root_display, &worktrees, "plain"), (".".to_string(), false));
    // 2 行目にだけ gitdir がある `.git`・壊れた `.git`・worktree でない gitdir は worktree と数えない(1 行目だけを読む)。
    for rel in ["second-line", "broken", "emptygit", "outside-sub"] {
        let (rows, _, worktrees) = listed(&snap, &t.base.join(rel), NO_HOME);
        assert_eq!(keys(&rows), s(&[rel]));
        assert!(worktrees.is_empty(), "{rel} is not a worktree");
    }
}

#[test]
fn ac106_3_the_worktree_folder_is_written_the_way_the_rows_cwd_is() {
    let t = tree();
    // home の下: cwd も root も worktree のフォルダも `~` で書く。
    let home = p(&t.base);
    let rows = with_roots(
        vec![row("t:wt", Some("~/proj-feature/src"), tmux("ttys001")), row("t:top", Some("~/proj-rel"), tmux("ttys002")), row("t:in", Some("~/proj/src"), tmux("ttys003"))],
        &home,
    );
    let (rows, root_display, worktrees) = listed(&snapshot_of(rows, &[]), &t.base.join("proj"), &home);
    assert_eq!(root_display, "~/proj");
    assert_eq!(worktrees, BTreeMap::from([("t:top".to_string(), "~/proj-rel".to_string()), ("t:wt".to_string(), "~/proj-feature".to_string())]));
    assert_eq!(folder_cell(&rows, &root_display, &worktrees, "t:wt"), ("proj-feature/src".to_string(), true));
    assert_eq!(folder_cell(&rows, &root_display, &worktrees, "t:top"), ("proj-rel".to_string(), true));
    assert_eq!(folder_cell(&rows, &root_display, &worktrees, "t:in"), ("src".to_string(), false));

    // home 自体がシンボリックリンク越しの書き方(/var/folders → /private/var/folders)でも、cwd と worktree のフォルダは同じ書き方になる。
    let loose_home = p(&t.raw);
    let rows = with_roots(vec![row("l:wt", Some(&p(&t.base.join("proj-feature/src/lib"))), tmux("ttys001"))], &loose_home);
    let (rows, root_display, worktrees) = listed(&snapshot_of(rows, &[]), &t.raw.join("proj"), &loose_home);
    assert_eq!(folder_cell(&rows, &root_display, &worktrees, "l:wt"), ("proj-feature/src/lib".to_string(), true), "home written loosely: still the same form on both sides");
}

#[test]
fn ac106_3_worktree_folders_knows_the_files_through_git_at_only() {
    let home = "/Users/u";
    let tree = git_tree(&[
        ("/Users/u/work/proj", GitEntry::Dir),
        ("/Users/u/work/proj-feature", file("gitdir: /Users/u/work/proj/.git/worktrees/feature")),
        ("/opt/x/wt", file("gitdir: ../repo/.git/worktrees/wt")),
        ("/opt/x/repo", GitEntry::Dir),
        // 尋ねられれば worktree と答える(尋ねないことを確かめる)。
        ("/Users/u/.claude/worktrees/x", file("gitdir: /Users/u/work/proj/.git/worktrees/x")),
    ]);
    let rows = vec![
        row("tilde", Some("~/work/proj-feature/src"), tmux("ttys001")),
        row("tilde-top", Some("~/work/proj-feature"), tmux("ttys002")),
        row("absolute", Some("/opt/x/wt/deep/er"), tmux("ttys003")),
        row("repo", Some("~/work/proj/src"), tmux("ttys004")),
        row("claude-home", Some("~/.claude/worktrees/x/src"), tmux("ttys005")),
        row("no-cwd", None, tmux("ttys006")),
        row("empty", Some(""), tmux("ttys007")),
        row("relative", Some("work/proj-feature"), tmux("ttys008")),
    ];
    let asked: RefCell<Vec<String>> = RefCell::new(Vec::new());
    let folders = worktree_folders(&rows, home, &|dir: &str| {
        asked.borrow_mut().push(dir.to_string());
        tree.get(dir).cloned().unwrap_or(GitEntry::Missing)
    });
    assert_eq!(
        folders,
        BTreeMap::from([
            ("absolute".to_string(), "/opt/x/wt".to_string()),
            ("tilde".to_string(), "~/work/proj-feature".to_string()),
            ("tilde-top".to_string(), "~/work/proj-feature".to_string()),
        ]),
        "row key → the worktree's folder, written as that row's cwd is (`~` for the home, or absolute); no entry for the repository's row, a row in \
         the home's Claude Code folder, a row without a cwd and a cwd that is not absolute"
    );
    let asked = asked.into_inner();
    assert!(!asked.is_empty(), "the folders are asked through git_at");
    for dir in &asked {
        assert!(dir.starts_with('/'), "only absolute folders are asked: {dir:?}");
        assert!(
            *dir != "/Users/u/.claude" && !dir.starts_with("/Users/u/.claude/"),
            "nothing in the home's Claude Code folder is asked (要件94 契約16 の安全): {dir:?}"
        );
    }
    for stop in ["/Users/u/work", "/Users/u", "/opt/x", "/opt", "/"] {
        assert!(!asked.iter().any(|d| d == stop), "the walk does not go past the first .git ({stop} is above it): {asked:?}");
    }
    // 走査: この関数は `.git` を自分で読まない(読み手は引数)。
    let body = fn_body(&code_of(PANEL_FILE), "worktree_folders");
    assert!(body.contains("git_at"), "worktree_folders hands its reader on: {body}");
    for needle in ["read_git_entry", "File::open", "read_to_string(", "metadata(", "Command::new("] {
        assert!(!body.contains(needle), "worktree_folders must not contain {needle:?} (the reader is its argument): {body}");
    }
}

#[test]
fn ac106_3_only_the_first_line_of_a_git_file_is_read() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path().canonicalize().unwrap();
    let b = p(&base);
    git_dir(&base.join("proj"));
    // 1 行目が worktree の gitdir で、その後ろに長い続きがある(読むのは 1 行目だけ)。
    git_file(&base.join("long"), &format!("gitdir: {b}/proj/.git/worktrees/long\n{}", "x".repeat(64 * 1024)));
    // CRLF で終わる 1 行目。
    git_file(&base.join("crlf"), &format!("gitdir: {b}/proj/.git/worktrees/crlf\r\nsecond\r\n"));
    // 1 行目が別の文で、2 行目に gitdir がある。
    git_file(&base.join("second"), &format!("\ngitdir: {b}/proj/.git/worktrees/second\n"));
    let rows = vec![
        row("long", Some(&p(&base.join("long"))), tmux("ttys001")),
        row("crlf", Some(&p(&base.join("crlf"))), tmux("ttys002")),
        row("second", Some(&p(&base.join("second"))), tmux("ttys003")),
    ];
    let folders = worktree_folders(&rows, NO_HOME, &read_git_entry);
    assert_eq!(folders, BTreeMap::from([("crlf".to_string(), p(&base.join("crlf"))), ("long".to_string(), p(&base.join("long")))]));
    for (key, rel) in [("long", "long"), ("crlf", "crlf")] {
        assert_eq!(
            worktree_of_cwd_skipping_claude_home(&p(&base.join(rel)), Some(NO_HOME), &read_git_entry),
            worktree(&p(&base.join(rel)), &p(&base.join("proj"))),
            "{key}"
        );
    }
    assert_eq!(worktree_of_cwd_skipping_claude_home(&p(&base.join("second")), Some(NO_HOME), &read_git_entry), None);
}

#[test]
fn ac106_3_the_answer_of_the_list_is_the_listing_as_before_and_the_worktrees() {
    let listing = AgentPanelListing {
        rows: Vec::new(),
        root_display: "~/work/proj".into(),
        home: "/Users/someone".into(),
        remote: false,
        tmux_available: true,
        claude_found: true,
        codex_found: false,
        failure: None,
        default_name: "proj-2".into(),
    };
    let before = serde_json::to_value(&listing).unwrap();
    let answer = AgentPanelListAnswer {
        listing: listing.clone(),
        worktrees: BTreeMap::from([("pid:4101".to_string(), "~/work/proj-feature".to_string())]),
    };
    let value = serde_json::to_value(&answer).unwrap();
    let keys: BTreeSet<&str> = value.as_object().unwrap().keys().map(String::as_str).collect();
    assert_eq!(
        keys,
        ["claudeFound", "codexFound", "defaultName", "failure", "home", "remote", "rootDisplay", "rows", "tmuxAvailable", "worktrees"].into_iter().collect(),
        "the 9 keys of 要件102 at the same level (no `listing` key) and `worktrees`"
    );
    for (key, old) in before.as_object().unwrap() {
        assert_eq!(&value[key], old, "{key} is answered as before");
    }
    assert_eq!(value["worktrees"], serde_json::json!({ "pid:4101": "~/work/proj-feature" }), "row key → the worktree's folder");
    let none = serde_json::to_value(AgentPanelListAnswer { listing, worktrees: BTreeMap::new() }).unwrap();
    assert_eq!(none["worktrees"], serde_json::json!({}), "no worktree row: an empty object (the key is always there)");
}

#[test]
fn ac106_3_the_list_command_answers_the_worktrees_of_the_rows_it_lists() {
    let code = code_of(PANEL_COMMANDS_FILE);
    assert_eq!(fn_return(&code, "agent_panel_list"), "Result<AgentPanelListAnswer,String>", "agent_panel_list answers the listing and the worktrees");
    let body = fn_body(&code, "agent_panel_list");
    let at = |name: &str| {
        let found = call_positions(&body, name);
        assert_eq!(found.len(), 1, "agent_panel_list calls {name}( once: {body}");
        found[0]
    };
    let (range, real, folders) = (at("panel_rows"), at("with_real_paths"), at("worktree_folders"));
    assert!(range < real && real < folders, "the range, then the real paths, then the worktrees of the rows as they are listed (their cwd is a real path)");
    let call = &body[folders..=matching_close(&body, folders + "worktree_folders".len())];
    assert!(call.contains("read_git_entry"), "the .git files are read by 要件94's reader (its first line only): {call}");
    assert_eq!(call_positions(&code, "worktree_folders").len(), 1, "{PANEL_COMMANDS_FILE} asks for the worktrees nowhere else (a press needs none)");
}

// ---------------------------------------------------------------------------
// AC-106-7 安全と不変(契約6)のパネルの側
// ---------------------------------------------------------------------------

#[test]
fn ac106_7_the_commands_take_the_key_only_and_no_command_is_added() {
    let code = code_of(PANEL_COMMANDS_FILE);
    let list = command_params(&code, "agent_panel_list");
    // 要件111 で改めた(2026-12-18・仕様の変更に合わせる。根拠= req-111.md 契約6・(h) の Show All): 一覧はページから Show All の
    // 真偽だけを受ける。前の期待= 何も受けない。
    assert_eq!(
        page_params(&list),
        vec![("show_all".to_string(), "Option<bool>".to_string())],
        "agent_panel_list takes Show All only from the page: {list}"
    );
    let open = command_params(&code, "agent_panel_open");
    assert_eq!(page_params(&open), vec![("key".to_string(), "String".to_string())], "agent_panel_open takes the row's key only: {open}");
    for cmd in ["agent_panel_list", "agent_panel_open"] {
        let params = command_params(&code, cmd);
        assert!(squash(&params).contains("window:Window"), "{cmd} takes the calling window: {params}");
        assert!(squash(&fn_body(&code, cmd)).starts_with("letlabel=caller(&window)?;"), "{cmd} checks the caller first");
        for forbidden in ["path", "cwd", "root", "dir", "folder", "worktree", "repository"] {
            assert!(!page_params(&params).iter().any(|(name, _)| name == forbidden), "{cmd} must not take `{forbidden}` from the page (契約6 の 1)");
        }
    }
    // command の数と名前(契約6 の 4)。
    assert_eq!(code.matches("#[tauri::command]").count(), 5, "{PANEL_COMMANDS_FILE} still has its 5 commands");
    assert_eq!(code_of("src/commands/agent_root.rs").matches("#[tauri::command]").count(), 3, "commands/agent_root.rs still has its 3 commands");
    let lists = generate_handler_lists(&code_of("src/lib.rs"));
    assert_eq!(lists.len(), 2, "lib.rs builds the invoke handler twice (webdriver / not)");
    // main への取り込み(2026-12-12): 要件103 の 95 / 94 に #989 の terminal_set_clipboard が入って 96 / 95(要件106 は足さない)。
    // 要件107 で改めた(2026-12-12 由谷承認 R1): ssh の接続先を見る command `terminal_ssh_status` を両方の一覧の retain_documents の直後に 1 つ足して 97 / 96(並び・名前のほかの assert は変えない)。
    // 要件104 で改めた(2026-12-13・docs/requirements/req-104.md「要件側更新の承認」3): Usage の窓の command 3 つ(agents_open_usage・usage_limits・usage_report)を両方の一覧の agent_root_pending の直後に足して 100 / 99(並び・名前のほかの assert は変えない)。
    // 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1 (h)・契約3)。main への取り込み(2026-12-15)で要件104 に合わせた: 行を終わらせる command `agents_end_session` を両方の一覧の要件104 の 3 つ(… usage_report)の直後(webdriver 版は __test_list_windows の前)に 1 つ足して 101 / 100(並び・名前のほかの assert は変えない)。
    // 要件120 で改めた(2026-12-20・仕様の変更に合わせる。根拠= req-120.md 契約1・2・9): リモートのターミナルへの落とし込みの command 2 つ(terminal_send_drop・terminal_send_local_drop)を両方の一覧の terminal_ssh_status の直後に足して 103 / 102(並び・名前のほかの assert は変えない)。
    // 要件121 で改めた(2026-12-20・仕様の変更に合わせる。根拠= req-121.md 契約3・5・6): Explorer の送りの command 8 つ(explorer_upload_conflicts・begin・make_dir・file_start・chunk・file_end・abort・finish)を両方の一覧の terminal_send_local_drop の直後に足して 111 / 110(並び・名前のほかの assert は変えない)。
    // 要件124 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-124.md 契約3 の 5): agents_show_root_window を両方の一覧の agents_end_session の直後に 1 つ足して 102 / 101(要件106 は足さない)。
    // 取り込み(2026-12-22): main(要件120・121)の固定に要件124 の agents_show_root_window の 1 本を合わせる。
    // 要件125 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-125.md 契約3 の 1): Agents の窓の New Window の command `agents_new_window` を両方の一覧の agents_show_root_window の直後(webdriver 版は __test_list_windows の前)に 1 つ足して 103 / 102。
    // 取り込み(2026-12-22): main(要件120・121・124)の固定に要件125 の agents_new_window の 1 本を合わせる。
    // 要件129 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-129.md 契約2 の 5): リモートのフォルダの一覧の command `list_remote_folders` を両方の一覧の list_dir の直後に 1 つ足して 104 / 103(並び・名前のほかの assert は変えない)。
    // 取り込み(2026-12-22): main(要件120・121・124・125)の固定に要件129 の list_remote_folders の 1 本を合わせる。
    // 要件130 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-130.md 契約3 の 1): メニューの一覧を返す command(keyboard_shortcuts)が get_theme の直後に入り 115 / 114。
    assert_eq!((lists[0].len(), lists[1].len()), (115, 114), "no command is added or taken away (要件103 + #989 + 要件107 の terminal_ssh_status + 要件104 の 3 つ + 要件110 の agents_end_session + 要件120 の 2 つ + 要件121 の 8 つ) + keyboard_shortcuts (要件130)");
    for list in &lists {
        for cmd in ["agent_panel_list", "agent_panel_set_shown", "agent_panel_open", "agent_panel_new_session", "claude_attach_open"] {
            assert_eq!(list.iter().filter(|n| *n == cmd).count(), 1, "{cmd} is registered once");
        }
        assert!(!list.iter().any(|n| n.to_lowercase().contains("worktree")), "no command of worktrees: {list:?}");
    }
}

#[test]
fn ac106_7_the_rows_and_their_roots_keep_their_shape() {
    // 欄が増えればこのリテラルがコンパイルで落ちる(契約6 の 3: `AgentRow`・`RowRoot` の形は変えない)。
    let status = RowStatus::Idle;
    let row = AgentRow {
        key: "pid:4101".to_string(),
        kind: "claude",
        origin: tmux("ttys031"),
        display: display(&status),
        status,
        name: "fix-tests".to_string(),
        cwd: Some("~/work/proj-feature".to_string()),
        session_id: None,
        pid: Some(4101),
        started_at_ms: None,
        changed_at_ms: NOW,
        msg: None,
        children: Vec::new(),
        active_children: 0,
        usage: None,
        root: Some(RowRoot { path: "/Users/someone/work/proj".to_string(), display_path: "~/work/proj".to_string() }),
    };
    let value = serde_json::to_value(&row).unwrap();
    let keys: BTreeSet<&str> = value.as_object().unwrap().keys().map(String::as_str).collect();
    assert_eq!(
        keys,
        [
            "active_children", "changed_at_ms", "children", "cwd", "display", "key", "kind", "msg", "name", "origin", "pid", "root", "session_id",
            "started_at_ms", "status", "usage",
        ]
        .into_iter()
        .collect(),
        "a row has the 16 keys it had (nothing about a worktree)"
    );
    assert_eq!(value["root"], serde_json::json!({ "path": "/Users/someone/work/proj", "display_path": "~/work/proj" }), "a root is its path, twice");
}

#[test]
fn ac106_7_the_cards_of_req94_are_not_changed_and_stay_inside_the_panels_range() {
    let t = tree();
    let rows = tree_rows(&t);
    let snap = snapshot_of(rows.clone(), &[]);
    let this_mac = snap.machines.iter().find(|m| m.remote.is_none()).expect("This Mac");
    let cards = this_mac.roots();
    let card = |path: &str| -> BTreeSet<String> {
        cards.iter().filter(|g| g.path.as_deref() == Some(path)).flat_map(|g| g.rows.iter().map(|r| r.key.clone())).collect()
    };
    // 要件94 のカード(root の文字で分ける)は今のまま: 外の worktree の行は、もとのリポジトリのカードに入る。
    let proj = card(&p(&t.base.join("proj")));
    let mut wanted = set(&["in:root", "in:src", "wt:abs", "wt:abs-src", "wt:rel", "wt:cwd-link", "wt:raw", "in:inner"]);
    if t.raw == t.base {
        // 一時のフォルダがもともと実際のパスで書かれている環境では、wt:raw-rel の root も同じ文字になる。
        wanted.insert("wt:raw-rel".to_string());
    }
    assert_eq!(proj, wanted, "the card of the repository (rows whose root is written as the repository)");
    assert_eq!(card(&p(&t.base.join("other"))), set(&["other:src", "other:wt"]));
    assert_eq!(card(&p(&t.base.join("proj/vendor/sub"))), set(&["in:submodule"]));
    // 決定 1: そのカードの行は、どれもリポジトリの窓のパネルに出る。
    let panel = key_set(&panel_rows(&snap, &t.base.join("proj"), NO_HOME));
    assert!(proj.is_subset(&panel), "every row of the repository's card is in the panel of its window: card {proj:?} / panel {panel:?}");
    // 要件94 の行と表のコードは worktree を知らないまま(契約6 の 3)。
    for (rel, code) in sources_under("agents") {
        assert!(!code.to_lowercase().contains("worktree"), "agents/{rel} must not learn about worktrees (the rows and the cards of 要件94 are not changed)");
    }
}

#[test]
fn ac106_7_the_real_paths_and_the_git_files_are_looked_at_on_a_blocking_thread() {
    let code = code_of(PANEL_COMMANDS_FILE);
    let list = fn_body(&code, "agent_panel_list");
    for name in ["panel_rows", "with_real_paths", "worktree_folders"] {
        assert!(
            runs_on_a_blocking_thread(&code, &list, name),
            "agent_panel_list: {name}( resolves real paths or reads .git files, so it is written (once) inside the closure handed to blocking( / \
             spawn_blocking( and never runs on an async worker (契約6 の 2): {list}"
        );
    }
    // 要件111 で改めた(2026-12-18・仕様の変更に合わせる。根拠= req-111.md 契約6・14・(h)): 押す側は root の範囲(実のパスを比べる
    // `panel_rows(`)でなく、この Mac の行(`local_rows(`。パスを見ない)で引くので、押す側の「blocking の中で panel_rows(」の確かめは外す。
    // 前の期待= agent_panel_open の panel_rows( が blocking( の中。
    let open = fn_body(&code, "agent_panel_open");
    assert!(call_positions(&open, "panel_rows").is_empty(), "agent_panel_open compares no real paths (This Mac's rows): {open}");
    assert!(
        hands_its_argument_to_spawn_blocking(&code_of("src/commands/tmux.rs"), "blocking"),
        "commands/tmux.rs's blocking still hands its argument to tauri::async_runtime::spawn_blocking"
    );
    // 値で決める関数はスレッドを知らない(渡すのは command の側)。
    for (rel, names) in [(PANEL_FILE, vec!["rows_in_root_and_worktrees", "worktree_folders", "panel_rows"]), (GIT_ROOT_FILE, vec!["resolve_worktree", "worktree_of_cwd_skipping_claude_home"])] {
        let source = code_of(rel);
        for name in names {
            let body = fn_body(&source, name);
            assert!(!body.contains("spawn_blocking") && !body.contains("tauri::"), "{rel}: {name} decides from values; the thread is chosen by the command");
        }
    }
}

#[test]
fn ac106_7_the_new_code_runs_no_git_command_and_reads_git_files_through_req94s_reader_only() {
    let commands = code_of(PANEL_COMMANDS_FILE);
    for needle in ["Command::new(", "process::Command", "std::fs", "File::open", "read_to_string(", "read_dir(", "metadata(", "canonicalize(", "\"git\""] {
        assert!(!commands.contains(needle), "{PANEL_COMMANDS_FILE} must not contain {needle:?} (it reads no file itself and runs nothing)");
    }
    assert!(commands.contains("read_git_entry"), "{PANEL_COMMANDS_FILE} hands 要件94's reader (git_root::read_git_entry) to worktree_folders");
    let panel = code_of(PANEL_FILE);
    for name in ["rows_in_root_and_worktrees", "worktree_folders"] {
        let body = fn_body(&panel, name);
        for needle in ["Command::new(", "process::Command", "File::open", "read_to_string(", "read_dir(", "\"git\"", "gitdir"] {
            assert!(!body.contains(needle), "{PANEL_FILE}: {name} must not contain {needle:?}");
        }
    }
    for (rel, code) in sources_under("agent_panel") {
        for needle in ["\"git\"", "gitdir", "worktrees/"] {
            assert!(!code.contains(needle), "agent_panel/{rel} must not contain {needle:?} (the .git files are read in git_root.rs only)");
        }
    }
    // 読み方は 1 つのまま: `gitdir:` の読み取りは git_root.rs だけにある。
    let git_root = code_of(GIT_ROOT_FILE);
    assert!(git_root.contains("gitdir:") && git_root.contains("\"worktrees\""), "{GIT_ROOT_FILE} keeps the one reading of a worktree's .git file");
    assert_eq!(git_root.matches("\"worktrees\"").count(), 1, "… written once (resolve_root and resolve_worktree share it)");
}

#[test]
fn ac106_7_a_new_session_is_still_made_in_the_windows_root() {
    let body = fn_body(&code_of(PANEL_COMMANDS_FILE), "agent_panel_new_session");
    assert!(body.contains("window_root(") && body.contains("create_agent_session("), "the new session is made in the window's root (契約1 の 5): {body}");
    assert!(!body.to_lowercase().contains("worktree"), "… and knows nothing of worktrees: {body}");
}
