//! Issue #1073 の残り(要件116 の試用)の受け入れテスト — Rust の側: Rename Session… で Claude Code に `/rename` を打ったあと、
//! そのペインのタイトル(TMUX のパネルの行の下の段= `pane_title`)が変わるまで見張り、変わったら(長くても 5 秒で)全部の窓へ
//! `tmux_panes_retitled` を 1 回知らせる(Issue #1073 の判断の記録 6〜8)。ページの側(TmuxPanel がその知らせで一覧を読み直す)は vitest
//! (src/components/TmuxPanel.issue1073-retitle.wiring.test.ts)。
//!
//! 由谷(2026-12-17・dev-req-116-stage1 #3 の試用): 「tmuxのセッション名はすぐ変わるようになりましたが、tmuxパネルのセッションの中に
//! 表示されているclaudeのセッション名だけ更新がまだ遅いです」。原因: Claude Code は `/rename` を受けたあと少し遅れてペインのタイトルを
//! 変える。#1073 の直しの読み直しは改名の知らせの直後の 1 回で、そのときはまだ古いタイトル。前面でない窓は定期で読まない。
//!
//! 実際の tmux は**試験用のソケット**(`tmux -L i1073-<pid>-<名前> -f /dev/null`)だけで動かし、Drop で `kill-server` する。
//! ペインの中の `claude` は偽の台本(Claude Code に似た入力の欄を出し、`/rename <name>` を受けると少し遅れて OSC 2 でタイトルを
//! `<name>` にする)。本物の Claude Code・由谷の tmux・`~/.claude` には触れない。
//!
//! ## 実装への契約(test-writer 2026-12-17。implementer はこれに従う)
//!
//! ### 1. `src-tauri/src/tmux/claude_rename.rs`
//! ```ignore
//! /// 判断 6: 見張りの間隔と上限。
//! pub const CLAUDE_RETITLE_POLL_INTERVAL: Duration = Duration::from_millis(250);
//! pub const CLAUDE_RETITLE_WAIT_LIMIT: Duration = Duration::from_secs(5);
//!
//! /// 見張りの本体(時間に頼らずに確かめられるよう、タイトルを読む関数・眠る関数・時計を引数で受ける)。
//! pub fn watch_claude_retitle<T, S, C, N>(before: &[(String, String)], read_title: T, sleep: S, elapsed: C, retitled: N) -> Vec<String>
//! where T: FnMut(&str) -> Option<String>,   // ペインの id → 今のタイトル(読めないときは None)
//!       S: FnMut(Duration),                 // 眠る(本物は std::thread::sleep)
//!       C: FnMut() -> Duration,             // 見張りを始めてからの時間(本物は Instant::now() を始めに取り .elapsed())
//!       N: FnOnce(&[String]);               // 知らせる(本物は全部の窓へ TMUX_PANES_RETITLED_EVENT)
//! ```
//! - `before` = `/rename` を打ったペインと、**打つ前に読んだ**そのタイトルの組。空なら何も読まず・眠らず・知らせず、空を返す(判断 7)
//! - 空でなければ、`before` のどのペインも `read_title` の値が `Some(t)` で `t != 打つ前のタイトル` になるまで、
//!   `CLAUDE_RETITLE_POLL_INTERVAL`(250 ms)ごとに読む(1 回の `sleep` は 0 より長く 250 ms 以下)。時間は `elapsed` だけで計る
//!   (Instant などの本物の時計を中で使わない)。全部のペインが変わったら、上限を待たずにすぐ `retitled` を**ちょうど 1 回**呼んで終わる。
//!   変わらないペインが残っても、`elapsed()` が `CLAUDE_RETITLE_WAIT_LIMIT`(5 秒)に達したら `retitled` を 1 回呼んで終わる
//!   (上限を 1 間隔より長く越えて読まない・眠らない)。`retitled` のあとは読まない・眠らない
//! - `retitled` に渡すのは見張ったペインの全部(`before` のペインの id。順はそのまま)。返り値はタイトルが変わったペイン(`before` の順)
//! - 最初の読みが `sleep` の前でも後でもよい。一度変わったペインを読み直すかは問わない
//!
//! `spawn_follow_claude_rename` に 7 番目の引数 `retitled: W`(`W: FnOnce(&[String]) + Send + 'static`)を足す:
//! ```ignore
//! pub fn spawn_follow_claude_rename<F, R, W>(client: TmuxClient, from: String, to: String, read_sessions: F,
//!                                            parent_of: fn(i32) -> Option<i32>, report: R, retitled: W) -> std::thread::JoinHandle<Vec<String>>
//! ```
//! - 追従のスレッドの上で、今のまま `read_sessions` → `follow_claude_rename_report` → `report(&結果)`(1 回)。そのあと、結果の `typed` が
//!   空でなければ `watch_claude_retitle(…)` で見張り(`std::thread::sleep`・本物の時計・tmux でペインのタイトルを読む)、`retitled(&typed)` を
//!   1 回呼ぶ。`typed` が空(送らなかった・一覧が読めない・`from == to`)なら見張らず、`retitled` を呼ばない(判断 7)
//! - 打つ前のタイトルは、`/rename` を送る前に読む(読む場所は実装が決める。例: 追従の前に `list-panes -s -t <to> -F '#{pane_id}\t#{pane_title}'`)
//! - 返すのは今のまますぐ(判断 8・要件113 判断 17)。`JoinHandle` の値は今のまま送ったペイン(見張りが終わってから返る)
//! - 本体は `watch_claude_retitle(` を呼ぶ(このテストの純粋な確かめが本物の道を見ているように)
//!
//! ### 2. `src-tauri/src/tmux/mod.rs`
//! ```ignore
//! pub const TMUX_PANES_RETITLED_EVENT: &str = "tmux_panes_retitled";   // TS の src/lib/tmux-panel.ts と同じ綴り
//! #[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
//! pub struct TmuxPanesRetitled { pub panes: Vec<String> }               // JSON: {"panes": ["%3", …]}
//! ```
//!
//! ### 3. `src-tauri/src/commands/tmux.rs`
//! - `tmux_rename_session` の `spawn_follow_claude_rename(…)` の 7 番目の引数を、`.emit(TMUX_PANES_RETITLED_EVENT, TmuxPanesRetitled { panes })`
//!   で全部の窓に知らせる closure にする(`emit_to(` は使わない。`.join(` しない=答えを待たせない)。ほかは今のまま
//!
//! ### 4. `src/lib/tmux-panel.ts`
//! - `export const TMUX_PANES_RETITLED_EVENT = 'tmux_panes_retitled';` と `export interface TmuxPanesRetitled { panes: string[] }`
//!
//! ## 判断の記録(test-writer 2026-12-17)
//! 1. 見張りの部分を、タイトルを読む関数・眠る関数・時計・知らせる関数を受ける `watch_claude_retitle` にして、偽の時計で確かめる
//!    (5 秒の上限を本物の時間で待たない)。本物の tmux の確かめは「変わったら上限を待たずに 1 回・そのときの一覧の title が新しい名前」と
//!    「送らなかったら知らせない」の 2 つにした(変わらない場面は 5 秒かかるので偽の時計の側だけ)
//! 2. 知らせる道は `spawn_follow_claude_rename` の 7 番目の引数にした(6 番目の `report` は今のまま)。そのため既存の呼び出し
//!    (acceptance_req116a.rs 3 か所・acceptance_req113c.rs 7 か所)に `|_| {}` を足した(期待を変えない整理)
//! 3. payload は見張ったペインの全部(変わらなかったペインも)。ページは来たことだけを使い、一覧を 1 回読み直す
//! 4. `report`(送らなかったペインの知らせ)のあとに見張る。送らなかった理由の 1 行を 5 秒遅らせないため
//!
//! ## 赤の源
//! `watch_claude_retitle`・`CLAUDE_RETITLE_*`・`TMUX_PANES_RETITLED_EVENT`・`TmuxPanesRetitled` が無く、`spawn_follow_claude_rename` が
//! 7 つの引数を取らないので、このファイル(と 7 番目の引数を足した既存の 2 ファイル)はコンパイルで赤。
//!
//! ## 追加の契約(test-writer 2026-12-17・Issue #1073 の判断 10 を改めたもの。見直しの指摘)
//!
//! 見張りは「タイトルが打つ前と違う」だけでは、新しい名前になったとは言えない: Claude Code は `/rename` のあと、名前を出す前に
//! 作業中の印(点字の回る印)だけのタイトルにすることがある・続けての改名 A→B→C では、2 回目の見張りが B のタイトルを「変わった」と
//! 取る・打つ前のタイトルが読めなかったペインでは、どのタイトルも「変わった」になる。どれも新しい名前が出る前に知らせてしまう。
//!
//! ### 5. `src-tauri/src/tmux/claude_rename.rs`
//! ```ignore
//! /// ペインのタイトル `title`(tmux の `#{pane_title}` そのもの)に、新しい名前 `name` が出ているか。
//! pub fn title_shows_name(title: &str, name: &str) -> bool
//! ```
//! - 制御文字を外したタイトルが `name` を含むとき真(前後に Claude Code の印 `✳`・点字の回る印・空白・記号があってもよい)。
//!   **切り詰めない**: `clean_pane_title` のように `TITLE_MAX_CHARS` で切ったものと比べない(長い名前を見失わないため)
//! - 古い名前だけ・作業中の印だけ・Claude Code の既定のタイトル・ホスト名・空(や制御文字だけ)は偽
//! - `spawn_follow_claude_rename` の見張りでタイトルを読む関数は、読んだタイトルが `title_shows_name(&読んだタイトル, &to)` のときだけ
//!   `Some`、ほかは `None`(=変わっていない)を返す。本体に `title_shows_name(` を書き、`clean_pane_title(` は使わない
//! - `watch_claude_retitle`(純粋な関数)は変えない(上の偽の時計の確かめはそのまま)
//!
//! ## 判断の記録(test-writer 2026-12-17・追加)
//! 5. 判定を純粋な `title_shows_name` に切り出して単体で確かめる(オーケストレーターの推奨のとおり)。本物の tmux では、偽の claude が
//!    ① `/rename X` を受けるとまず作業中の印だけのタイトルにし、1.2 秒あとに X にする ② 1 つずつ順に処理する Claude Code をまねて、
//!    続けての改名 B→C の C のタイトルは B のタイトルの 1.2 秒あと、の 2 つの場面で「知らせは新しい名前になってから」を確かめる
//! 6. 「打つ前のタイトルが読めなかった」場面は本物の tmux では作れない(打つ前の `list-panes -a` だけを失敗させる手段がない)。
//!    読めなかったときの比べる相手は空のタイトルで、そこから作業中の印に変わるのは 5 ② の場面と同じ道(打つ前と違うが名前を含まない)。
//!    `title_shows_name` が印・ホスト名・古い名前を偽にすることを単体で確かめ、配線を本体の走査で確かめて足りるとした
//! 7. 判定は大文字と小文字を区別する(tmux の名前は区別される)。名前を含むかだけを見るので、新しい名前が古い名前の一部
//!    (例 `work` → `work-2` の逆)のときに早く知らせうるのは受け入れる(その場合も上限の 5 秒以内であることは変わらない)
//!    → **Issue #1073 判断 12 で改めた**(下の「追加の契約 その 2」。新しい名前が古い名前の一部のときも早く知らせない)
//!
//! ## 追加の契約 その 2(test-writer 2026-12-17・Issue #1073 判断 12。8ce98112 の見直しの指摘)
//!
//! 新しい名前が古い名前の一部(`work-2` → `work`。Vellis の既定の名前は「-2」が付くので、それを外す改名はよくある)だと、
//! 古い名前のタイトル(`✳ work-2`)の印が変わっただけ・続けての改名 `x` → `work-2` → `work` で 1 つ前の名前が出ただけで、
//! `title_shows_name(title, "work")` が真になり、新しい名前が出る前に知らせてしまう。
//!
//! ### 6. `src-tauri/src/tmux/claude_rename.rs`
//! ```ignore
//! /// 見張りで、ペインのタイトル `title` に新しい名前 `to` が出たとみなすか(古い名前は `from`)。
//! pub fn title_shows_new_name(title: &str, from: &str, to: &str) -> bool
//! ```
//! - 真になるのは `title_shows_name(title, to)` で、かつ「`to` が `from` の一部(`from.contains(to)`)で、`title_shows_name(title, from)`」
//!   **ではない**とき。Claude Code のタイトルの形(印の種類・名前の位置)には頼らない
//! - `to` と `from` が互いを含まない(`chain-b` → `chain-c`)ときは `title_shows_name(title, to)` と同じ。`to` が `from` を含む
//!   (`work` → `work-2`)ときも同じ(`✳ work` は `work-2` を含まないので偽・`✳ work-2` は真)
//! - `title_shows_name` は pub のまま残す(上の単体の確かめはそのまま。`title_shows_new_name` の中で使ってよい)
//! - `spawn_follow_claude_rename` の見張りでタイトルを読む関数は、読んだタイトルが `title_shows_new_name(&読んだタイトル, &from, &to)`
//!   のときだけ `Some`、ほかは `None`(=変わっていない)を返す。本体に `title_shows_new_name(` を書く(`clean_pane_title(` は使わない)
//! - `watch_claude_retitle`(純粋な関数)は変えない
//!
//! ## 判断の記録(test-writer 2026-12-17・判断 12 の分)
//! 8. 古い名前も新しい名前も含むタイトル(例 `from`=`work-2`・`to`=`work` で `✳ work-2`)は、古い名前のタイトルとみなす
//!    (`work-2` を含めば必ず `work` も含むので、それ以外に読みようがない)。`to` が `from` の一部でないときに両方を含むタイトル
//!    (`chain-b → chain-c` のような)は、今までどおり新しい名前が出たとみなす(判断 12 の直し方の文のとおり)
//! 9. 本物の tmux の偽の claude は、Claude Code に近づけて、起きたときに古い名前のタイトル(`✳ work-2`・`✳ x`)を出し、
//!    `/rename` を受けると(あれば)まず印だけ変えたタイトル、`delay` 秒あとに `✳ <name>` にする(`claude_script_with_titles`)。
//!    起きたときのタイトルを決めておくのは、tmux の既定のタイトル(ホスト名)がたまたま `work` を含む Mac でも場面が崩れないため

use std::cell::{Cell, RefCell};
use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::{json, Map, Value};

use vellis_lib::agents::claude_cli::{parse_agents_json, ClaudeSession};
use vellis_lib::tmux::claude_rename::{
    prompt_input_is_empty, spawn_follow_claude_rename, title_shows_name, title_shows_new_name, watch_claude_retitle, ClaudeRenameReport, CLAUDE_RETITLE_POLL_INTERVAL, CLAUDE_RETITLE_WAIT_LIMIT,
};
use vellis_lib::tmux::{
    build_rows, clean_pane_title, tmux_clean_env, TmuxClient, TmuxLaunch, TmuxPanesRetitled, TITLE_MAX_CHARS, TMUX_FALLBACK_PATHS,
    TMUX_PANES_RETITLED_EVENT,
};

const WAIT: Duration = Duration::from_secs(10);
const QUIET: Duration = Duration::from_millis(1500);
const PROMPT: char = '\u{276f}';

// ---------------------------------------------------------------------------
// 偽の時計での見張り(watch_claude_retitle)
// ---------------------------------------------------------------------------

/// 偽の時計と、読んだ・眠った・知らせたの控え。タイトルは `script(pane, 時刻)` で決まる。
struct Clockwork {
    now: Cell<Duration>,
    reads: RefCell<Vec<(String, Duration)>>,
    sleeps: RefCell<Vec<Duration>>,
    told: RefCell<Vec<(Vec<String>, Duration)>>,
}

struct Outcome {
    changed: Vec<String>,
    reads: Vec<(String, Duration)>,
    sleeps: Vec<Duration>,
    told: Vec<(Vec<String>, Duration)>,
    end: Duration,
}

fn run_watch(before: &[(&str, &str)], script: impl Fn(&str, Duration) -> Option<String>) -> Outcome {
    let before: Vec<(String, String)> = before.iter().map(|(p, t)| (p.to_string(), t.to_string())).collect();
    let w = Clockwork { now: Cell::new(Duration::ZERO), reads: RefCell::new(Vec::new()), sleeps: RefCell::new(Vec::new()), told: RefCell::new(Vec::new()) };
    let changed = watch_claude_retitle(
        &before,
        |pane: &str| {
            let t = w.now.get();
            w.reads.borrow_mut().push((pane.to_string(), t));
            assert!(w.reads.borrow().len() < 10_000, "the watch does not spin without sleeping");
            script(pane, t)
        },
        |d: Duration| {
            w.sleeps.borrow_mut().push(d);
            w.now.set(w.now.get() + d);
        },
        || w.now.get(),
        |panes: &[String]| {
            w.told.borrow_mut().push((panes.to_vec(), w.now.get()));
        },
    );
    Outcome { changed, reads: w.reads.into_inner(), sleeps: w.sleeps.into_inner(), told: w.told.into_inner(), end: w.now.get() }
}

/// 時刻 `at` から `new` になるタイトル(それまでは `old`)。
fn changes_at(old: &'static str, new: &'static str, at: Duration) -> impl Fn(Duration) -> Option<String> {
    move |t| Some(if t >= at { new.to_string() } else { old.to_string() })
}

fn assert_sleeps_are_short(o: &Outcome) {
    for d in &o.sleeps {
        assert!(*d > Duration::ZERO && *d <= CLAUDE_RETITLE_POLL_INTERVAL, "each sleep is one interval or less, and not zero: {:?}", o.sleeps);
    }
}

fn assert_nothing_after_telling(o: &Outcome) {
    let (_, at) = o.told[0];
    assert!(o.reads.iter().all(|(_, t)| *t <= at), "no title is read after telling: reads {:?}, told at {at:?}", o.reads);
    assert_eq!(o.end, at, "no sleep after telling (the watch ends there)");
}

#[test]
fn issue1073_the_watch_looks_every_250_ms_for_at_most_5_s() {
    assert_eq!(CLAUDE_RETITLE_POLL_INTERVAL, Duration::from_millis(250), "判断 6: 250 ms ごと");
    assert_eq!(CLAUDE_RETITLE_WAIT_LIMIT, Duration::from_secs(5), "判断 6: 長くても 5 秒");
}

#[test]
fn issue1073_1_the_title_changes_then_it_tells_once_without_waiting_for_the_limit() {
    // Claude Code が `/rename my-work` を受けて 700 ms あとにタイトルを my-work にする。
    let title = changes_at("Alis4.local", "my-work", Duration::from_millis(700));
    let o = run_watch(&[("%3", "Alis4.local")], |pane, t| {
        assert_eq!(pane, "%3", "only the pane typed into is read");
        title(t)
    });
    assert_eq!(o.told.len(), 1, "told exactly once: {:?}", o.told);
    let (panes, at) = o.told[0].clone();
    assert_eq!(panes, vec!["%3".to_string()], "the panes watched");
    assert!(at >= Duration::from_millis(700), "not before the title changed: told at {at:?}");
    assert!(at <= Duration::from_millis(700) + CLAUDE_RETITLE_POLL_INTERVAL, "within one interval of the change, not at the limit: told at {at:?}");
    assert!(at < CLAUDE_RETITLE_WAIT_LIMIT);
    assert_eq!(o.changed, vec!["%3".to_string()], "the pane whose title changed");
    assert_sleeps_are_short(&o);
    assert_nothing_after_telling(&o);
}

#[test]
fn issue1073_1_a_title_already_changed_is_told_within_the_first_interval() {
    // Claude Code が速く、見張りの始めにもう新しいタイトル。
    let o = run_watch(&[("%3", "Alis4.local")], |_, _| Some("my-work".to_string()));
    assert_eq!(o.told.len(), 1, "{:?}", o.told);
    assert_eq!(o.told[0].0, vec!["%3".to_string()]);
    assert!(o.end <= CLAUDE_RETITLE_POLL_INTERVAL, "at once (at most one interval): ended at {:?}", o.end);
    assert_eq!(o.changed, vec!["%3".to_string()]);
    assert_nothing_after_telling(&o);
}

#[test]
fn issue1073_2_several_panes_are_told_once_after_all_of_them_changed() {
    // 2 つのペインに打った: %3 は 300 ms、%4 は 1600 ms で変わる。%3 が変わっただけでは知らせない。
    let a = changes_at("host", "my-work", Duration::from_millis(300));
    let b = changes_at("host", "my-work", Duration::from_millis(1600));
    let o = run_watch(&[("%3", "host"), ("%4", "host")], |pane, t| match pane {
        "%3" => a(t),
        "%4" => b(t),
        other => panic!("only the panes typed into are read: {other}"),
    });
    assert_eq!(o.told.len(), 1, "told exactly once, not once per pane: {:?}", o.told);
    let (panes, at) = o.told[0].clone();
    assert_eq!(panes.iter().cloned().collect::<BTreeSet<_>>(), BTreeSet::from(["%3".to_string(), "%4".to_string()]), "both panes");
    assert_eq!(panes.len(), 2);
    assert!(at >= Duration::from_millis(1600), "after the last pane changed (not after the first): told at {at:?}");
    assert!(at <= Duration::from_millis(1600) + CLAUDE_RETITLE_POLL_INTERVAL, "within one interval of it: told at {at:?}");
    assert_eq!(o.changed.iter().cloned().collect::<BTreeSet<_>>(), BTreeSet::from(["%3".to_string(), "%4".to_string()]));
    assert!(o.reads.iter().any(|(p, _)| p == "%4"), "%4 was read");
    assert_sleeps_are_short(&o);
    assert_nothing_after_telling(&o);
}

#[test]
fn issue1073_2_each_pane_is_compared_with_its_own_title_before() {
    // %3 の前は "a"、%4 の前は "b"。%4 が "a" になったのは変わった、%3 が "a" のままなのは変わっていない。
    let o = run_watch(&[("%3", "a"), ("%4", "b")], |pane, t| match pane {
        "%3" => Some(if t >= Duration::from_millis(1000) { "c".to_string() } else { "a".to_string() }),
        _ => Some("a".to_string()),
    });
    assert_eq!(o.told.len(), 1);
    let at = o.told[0].1;
    assert!(at >= Duration::from_millis(1000) && at <= Duration::from_millis(1000) + CLAUDE_RETITLE_POLL_INTERVAL, "told at {at:?}");
}

#[test]
fn issue1073_3_a_title_that_never_changes_is_told_once_at_the_limit_and_the_watch_ends() {
    let o = run_watch(&[("%3", "Alis4.local")], |_, _| Some("Alis4.local".to_string()));
    assert_eq!(o.told.len(), 1, "told once at the limit all the same: {:?}", o.told);
    let (panes, at) = o.told[0].clone();
    assert_eq!(panes, vec!["%3".to_string()]);
    assert!(at + CLAUDE_RETITLE_POLL_INTERVAL >= CLAUDE_RETITLE_WAIT_LIMIT, "it watched up to the limit, not giving up early: told at {at:?}");
    assert!(at <= CLAUDE_RETITLE_WAIT_LIMIT + CLAUDE_RETITLE_POLL_INTERVAL, "not past the limit by more than one interval: told at {at:?}");
    assert!(o.changed.is_empty(), "nothing changed: {:?}", o.changed);
    let most = (CLAUDE_RETITLE_WAIT_LIMIT.as_millis() / CLAUDE_RETITLE_POLL_INTERVAL.as_millis()) as usize + 2;
    assert!(o.reads.len() <= most, "about one read per interval ({} reads, at most {most})", o.reads.len());
    assert!(o.reads.len() >= 2, "it read more than once while waiting");
    assert_sleeps_are_short(&o);
    assert_nothing_after_telling(&o);
}

#[test]
fn issue1073_3_one_of_two_panes_never_changes_then_both_are_told_at_the_limit() {
    let a = changes_at("host", "my-work", Duration::from_millis(500));
    let o = run_watch(&[("%3", "host"), ("%4", "host")], |pane, t| if pane == "%3" { a(t) } else { Some("host".to_string()) });
    assert_eq!(o.told.len(), 1, "{:?}", o.told);
    let (panes, at) = o.told[0].clone();
    assert_eq!(panes.len(), 2, "the payload is every pane watched: {panes:?}");
    assert!(at + CLAUDE_RETITLE_POLL_INTERVAL >= CLAUDE_RETITLE_WAIT_LIMIT, "%4 kept it waiting to the limit: told at {at:?}");
    assert!(at <= CLAUDE_RETITLE_WAIT_LIMIT + CLAUDE_RETITLE_POLL_INTERVAL, "told at {at:?}");
    assert_eq!(o.changed, vec!["%3".to_string()], "only %3 changed");
    assert_nothing_after_telling(&o);
}

#[test]
fn issue1073_4_nothing_typed_means_no_watch_and_no_word() {
    let o = run_watch(&[], |pane, _| panic!("nothing is read when nothing was typed: {pane}"));
    assert!(o.told.is_empty(), "判断 7: not told: {:?}", o.told);
    assert!(o.reads.is_empty() && o.sleeps.is_empty(), "no watch: reads {:?}, sleeps {:?}", o.reads, o.sleeps);
    assert!(o.changed.is_empty());
    assert_eq!(o.end, Duration::ZERO);
}

#[test]
fn issue1073_the_word_goes_to_the_page_in_this_shape() {
    assert_eq!(TMUX_PANES_RETITLED_EVENT, "tmux_panes_retitled");
    let payload = TmuxPanesRetitled { panes: vec!["%3".into(), "%4".into()] };
    assert_eq!(serde_json::to_value(&payload).unwrap(), json!({ "panes": ["%3", "%4"] }));
    let ts = std::fs::read_to_string(manifest_dir().join("../src/lib/tmux-panel.ts")).unwrap_or_default();
    assert!(
        ts.contains("TMUX_PANES_RETITLED_EVENT = 'tmux_panes_retitled'") || ts.contains("TMUX_PANES_RETITLED_EVENT = \"tmux_panes_retitled\""),
        "src/lib/tmux-panel.ts has the same event name"
    );
}

// ---------------------------------------------------------------------------
// 新しい名前が出たかの判定(title_shows_name。判断 10 を改めたもの)
// ---------------------------------------------------------------------------

/// Claude Code の作業中の印(点字の回る印の 1 つ)。
const WORKING_MARK: &str = "\u{2802}";

#[test]
fn issue1073_7_a_title_showing_the_new_name_counts_with_marks_or_symbols_around_it() {
    for title in [
        "my-work",
        "\u{2733} my-work",          // ✳ my-work(待っている)
        "\u{2802} my-work",          // 作業中の印と名前
        "\u{2810}  my-work  ",       // 別の印・前後の空白
        "[my-work]",                 // 記号に囲まれて
        "\u{2733} my-work \u{2014} Claude Code", // 名前のあとに続きがある
        "my-work\u{7}",              // 末尾の制御文字
        "\u{1b}\u{2733} my-work",    // 先頭の制御文字
    ] {
        assert!(title_shows_name(title, "my-work"), "{title:?} shows the new name my-work");
    }
    assert!(title_shows_name("\u{2733} work (2)", "work (2)"), "a name with a space and brackets is looked for as it is");
    assert!(title_shows_name("\u{2733} \u{65e5}\u{672c}\u{8a9e}\u{306e}\u{540d}\u{524d}", "\u{65e5}\u{672c}\u{8a9e}\u{306e}\u{540d}\u{524d}"), "a Japanese name");
}

#[test]
fn issue1073_7_a_title_without_the_new_name_does_not_count() {
    for title in [
        "old-name",                  // 古い名前だけ(続けての改名の 1 つ前、または打つ前)
        "\u{2733} old-name",
        "\u{2802} old-name",         // 作業中の印と古い名前
        WORKING_MARK,                // 作業中の印だけ
        "\u{2810} ",
        "\u{2733} Claude Code",      // Claude Code の既定のタイトル
        "Alis4.local",               // tmux の既定(ホスト名)
        "",                          // 空
        "   ",
        "\u{7}\u{1b}",               // 制御文字だけ
        "my-wor",                    // 名前の途中まで
        "My-Work",                   // 大文字と小文字が違う(tmux の名前は区別される)
    ] {
        assert!(!title_shows_name(title, "my-work"), "{title:?} does not show the new name my-work");
    }
}

#[test]
fn issue1073_7_a_name_longer_than_the_panel_cut_is_still_found() {
    // TMUX のパネルは TITLE_MAX_CHARS で切って「…」を付ける。見張りの比べは切る前のタイトルで行う。
    let name = format!("long-{}", "x".repeat(TITLE_MAX_CHARS + 10));
    let title = format!("\u{2733} {name}");
    let shown = clean_pane_title(&title).expect("test setup: the panel shows something");
    assert!(!shown.contains(&name), "test setup: the panel's cut title no longer holds the whole name: {shown}");
    assert!(title_shows_name(&title, &name), "the whole title is looked at, not the cut one: a long name is not lost");

    // 名前がタイトルの TITLE_MAX_CHARS より後ろにあっても。
    let late = format!("\u{2733} {} my-work", "y".repeat(TITLE_MAX_CHARS + 5));
    assert!(title_shows_name(&late, "my-work"), "a name past the cut is found: {late}");
    assert!(!title_shows_name(&title, &format!("{name}z")), "a name longer than what the title shows is not there");
}

// ---------------------------------------------------------------------------
// 新しい名前が古い名前の一部のとき(title_shows_new_name。Issue #1073 判断 12)
// ---------------------------------------------------------------------------

#[test]
fn issue1073_10_a_new_name_inside_the_old_one_does_not_count_while_the_title_still_shows_the_old_name() {
    // work-2 → work(既定の名前の「-2」を外す改名)。古い名前のタイトルは work も含むが、まだ新しい名前ではない。
    for title in [
        "\u{2733} work-2", // ✳ work-2(待っている・打つ前のまま)
        "\u{2802} work-2", // 印だけ変わった(作業中の印と古い名前)
        "\u{2810} work-2",
        "work-2",
        "[work-2]",
        "\u{1b}\u{2733} work-2\u{7}", // 制御文字が付いていても
    ] {
        assert!(!title_shows_new_name(title, "work-2", "work"), "{title:?} still shows the old name work-2, not the new name work");
    }
    for title in ["\u{2733} work", "\u{2802} work", "work", "\u{2733} work \u{2014} Claude Code"] {
        assert!(title_shows_new_name(title, "work-2", "work"), "{title:?} shows the new name work (and not work-2)");
    }
    for title in ["Alis4.local", "", WORKING_MARK, "\u{2733} Claude Code", "\u{2733} wor"] {
        assert!(!title_shows_new_name(title, "work-2", "work"), "{title:?} shows neither name");
    }
    // 前に付く形(my-work → work)でも同じ。
    assert!(!title_shows_new_name("\u{2733} my-work", "my-work", "work"), "the old name my-work holds work: not new yet");
    assert!(title_shows_new_name("\u{2733} work", "my-work", "work"), "work alone is the new name");
}

#[test]
fn issue1073_10_names_that_do_not_hold_each_other_are_judged_as_before() {
    // chain-b → chain-c: 互いを含まない。title_shows_name(title, to) と同じ。
    for (title, shows) in [
        ("\u{2733} chain-b", false),
        ("\u{2802} chain-b", false),
        ("\u{2733} chain-c", true),
        ("\u{2802} chain-c", true),
        ("chain-c", true),
        ("\u{2733} chain-b \u{2192} chain-c", true), // to が from の一部でなければ、両方を含んでも新しい名前が出たとみなす(判断の記録 8)
        ("Alis4.local", false),
        ("", false),
    ] {
        assert_eq!(title_shows_new_name(title, "chain-b", "chain-c"), shows, "{title:?} for chain-b → chain-c");
        assert_eq!(title_shows_new_name(title, "chain-b", "chain-c"), title_shows_name(title, "chain-c"), "{title:?}: as before");
    }
    // 判断 10 を改めたときの単体の場面(古い名前 old-name・新しい名前 my-work)も、今までどおり。
    for title in [
        "my-work",
        "\u{2733} my-work",
        "\u{2802} my-work",
        "\u{2733} my-work \u{2014} Claude Code",
        "old-name",
        "\u{2733} old-name",
        "\u{2802} old-name",
        WORKING_MARK,
        "\u{2733} Claude Code",
        "Alis4.local",
        "",
        "my-wor",
        "My-Work",
    ] {
        assert_eq!(title_shows_new_name(title, "old-name", "my-work"), title_shows_name(title, "my-work"), "{title:?}: as before");
    }
}

#[test]
fn issue1073_10_a_new_name_that_holds_the_old_one_needs_the_whole_new_name() {
    // work → work-2: 新しい名前が古い名前を含む。古い名前のタイトルは新しい名前を含まないので偽、新しい名前で真。
    assert!(!title_shows_new_name("\u{2733} work", "work", "work-2"), "the old title ✳ work is not the new name work-2");
    assert!(!title_shows_new_name("\u{2802} work", "work", "work-2"), "a working mark on the old name is not either");
    assert!(title_shows_new_name("\u{2733} work-2", "work", "work-2"), "✳ work-2 shows the new name");
    assert!(title_shows_new_name("\u{2802} work-2", "work", "work-2"), "with a working mark too");
}

// ---------------------------------------------------------------------------
// 本物の tmux(試験用のソケット)と偽の claude
// ---------------------------------------------------------------------------

fn tmux_path() -> PathBuf {
    TMUX_FALLBACK_PATHS
        .iter()
        .map(PathBuf::from)
        .find(|p| p.is_file())
        .expect("tmux is installed at /opt/homebrew/bin/tmux or /usr/local/bin/tmux on this Mac and the CI runner")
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

/// 偽の claude: pid を `runs/claude.XXXXXX` に書き、Claude Code に似た入力の欄(罫線・`❯ `・罫線)を出して、打たれた行を `<そのファイル>.got` に
/// 足す(acceptance_req116a.rs と同じ形)。`/rename <name>` を受けたら、0.8 秒あとに OSC 2 でペインのタイトルを `<name>` にする
/// (Claude Code が少し遅れてタイトルを変えるのをまねる)。
fn fake_claude_script(runs: &Path) -> String {
    let template = sh_quote(&runs.join("claude.XXXXXX").to_string_lossy());
    format!(
        "#!/bin/sh\nf=$(/usr/bin/mktemp {template}) || exit 1\nprintf '%s\\n' \"$$\" \"$PWD\" \"$@\" > \"$f\"\n\
         printf '%s\\n' '\u{276f} earlier question' '  an earlier answer'\n\
         while :; do\n  printf '\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\\n\u{276f} \\n\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\\n\\033[2A\\r\\033[2C'\n  IFS= read -r line || exec /bin/sleep 600\n  printf '%s\\n' \"$line\" >> \"$f.got\"\n\
         \x20 case \"$line\" in\n    '/rename '*) n=\"${{line#/rename }}\"; /bin/sleep 0.8; printf '\\033]2;%s\\007' \"$n\" ;;\n  esac\ndone\n"
    )
}

/// 偽の claude(判断 5): 打たれた行を控えると、すぐ空の入力の欄を描き直してから処理する(続けて打たれた行は端末に溜まり、
/// 処理は 1 つずつ順に)。`/rename <name>` を受けたら、`mark` があればまずタイトルをそれにし、`delay` 秒あとにタイトルを `<name>` にする。
fn retitling_claude_script(runs: &Path, mark: Option<&str>, delay: &str) -> String {
    claude_script_with_titles(runs, None, mark, delay, "")
}

/// [`retitling_claude_script`] に、起きたときのタイトル `initial`(あれば OSC 2 で出す)と、名前のタイトルの前に付ける `prefix`
/// (Claude Code の待っている印 `✳ ` など)を足したもの(判断の記録 9)。`/rename <name>` のタイトルは `<prefix><name>`。
fn claude_script_with_titles(runs: &Path, initial: Option<&str>, mark: Option<&str>, delay: &str, prefix: &str) -> String {
    let template = sh_quote(&runs.join("claude.XXXXXX").to_string_lossy());
    let rule = "\u{2500}".repeat(6);
    let set_title = |t: &str| format!("printf '\\033]2;%s\\007' {}; ", sh_quote(t));
    let initial_step = initial.map(|t| format!("{}\n", set_title(t))).unwrap_or_default();
    let mark_step = mark.map(set_title).unwrap_or_default();
    let prefix = sh_quote(prefix);
    format!(
        "#!/bin/sh\nf=$(/usr/bin/mktemp {template}) || exit 1\nprintf '%s\\n' \"$$\" \"$PWD\" \"$@\" > \"$f\"\n\
         {initial_step}\
         printf '%s\\n' '\u{276f} earlier question' '  an earlier answer'\n\
         draw() {{ printf '{rule}\\n\u{276f} \\n{rule}\\n\\033[2A\\r\\033[2C'; }}\n\
         draw\n\
         while :; do\n  IFS= read -r line || exec /bin/sleep 600\n  printf '%s\\n' \"$line\" >> \"$f.got\"\n  draw\n\
         \x20 case \"$line\" in\n    '/rename '*) n=\"${{line#/rename }}\"; {mark_step}/bin/sleep {delay}; printf '\\033]2;%s%s\\007' {prefix} \"$n\" ;;\n  esac\ndone\n"
    )
}

#[derive(Clone, Debug)]
struct Agent {
    pid: i32,
    file: PathBuf,
}

impl Agent {
    fn got(&self) -> Vec<String> {
        let mut got = self.file.as_os_str().to_owned();
        got.push(".got");
        std::fs::read_to_string(PathBuf::from(got)).map(|t| t.lines().map(str::to_string).collect()).unwrap_or_default()
    }
}

struct FakeTmux {
    client: TmuxClient,
    socket: String,
    dir: tempfile::TempDir,
}

impl FakeTmux {
    fn start(name: &str) -> Self {
        Self::start_with(name, fake_claude_script)
    }

    /// `claude` の台本を `claude_script(runs の場所)` にして起こす。
    fn start_with(name: &str, claude_script: impl Fn(&Path) -> String) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().canonicalize().unwrap();
        let (bin, runs, home, root) = (base.join("bin"), base.join("runs"), base.join("home"), base.join("proj"));
        for d in [&bin, &runs, &home, &root] {
            std::fs::create_dir_all(d).unwrap();
        }
        write_script(&bin.join("claude"), &claude_script(&runs));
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
        let socket = format!("i1073-{}-{}", std::process::id(), name);
        let client = TmuxClient::new(tmux_path(), Some(socket.clone()));
        let me = Self { client, socket, dir };
        let shell_s = shell.to_string_lossy().into_owned();
        me.raw(&["start-server", ";", "set-option", "-g", "default-shell", &shell_s, ";", "new-session", "-d", "-s", "boot"]);
        me
    }

    fn base(&self) -> PathBuf {
        self.dir.path().canonicalize().unwrap()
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

    fn run_files(&self) -> Vec<PathBuf> {
        let Ok(entries) = std::fs::read_dir(self.base().join("runs")) else { return Vec::new() };
        entries
            .flatten()
            .filter(|e| {
                let name = e.file_name().to_string_lossy().into_owned();
                name.split_once('.').is_some_and(|(_, rest)| !rest.contains('.'))
            })
            .filter(|e| std::fs::read_to_string(e.path()).is_ok_and(|t| t.lines().count() >= 2))
            .map(|e| e.path())
            .collect()
    }

    /// `target` のシェルで偽の claude を起こし、入力の欄(`❯`)が出て、製品の条件3 でも空の入力の欄と読めるまで待つ。
    fn start_claude(&self, target: &str) -> Agent {
        let before = self.run_files();
        self.raw(&["send-keys", "-t", target, "-l", "claude"]);
        self.raw(&["send-keys", "-t", target, "Enter"]);
        let mut found: Option<PathBuf> = None;
        assert!(
            wait_until(WAIT, || {
                found = self.run_files().into_iter().find(|f| !before.contains(f));
                found.is_some()
            }),
            "test setup: claude started in {target}"
        );
        let file = found.unwrap();
        let pid = std::fs::read_to_string(&file).unwrap().lines().next().unwrap().parse().expect("a pid");
        assert!(
            wait_until(WAIT, || self.last_prompt_line(target).as_deref() == Some("\u{276f}") && self.input_is_empty(target)),
            "test setup: the input of {target} is drawn"
        );
        Agent { pid, file }
    }

    fn last_prompt_line(&self, target: &str) -> Option<String> {
        let screen = self.raw(&["capture-pane", "-p", "-t", target]);
        screen.lines().map(str::trim).filter(|l| l.starts_with(PROMPT)).last().map(str::to_string)
    }

    /// 製品が打つかを決める条件3 と同じ読み方(`capture-pane -e -p` を [`prompt_input_is_empty`])で、`target` の入力の欄が空か。
    /// 偽の claude の欄の描き直しは何回かに分けて端末に届く(sh の printf は改行ごとに書き出す)ので、`❯` の行が出ただけでは、
    /// 下の罫線がまだで、最後の 2 本の罫線のあいだが前の行のままのことがある(そこで追従が読むと下書きとして保留になる)。
    fn input_is_empty(&self, target: &str) -> bool {
        prompt_input_is_empty(&self.raw(&["capture-pane", "-e", "-p", "-t", target]))
    }

    fn session(&self, name: &str) -> String {
        let id = self.client.create_session(name, &self.base().join("proj"), TmuxLaunch::Shell).expect("new-session");
        self.raw(&["display-message", "-p", "-t", &id, "#{pane_id}"])
    }

    fn pane_title(&self, pane: &str) -> String {
        self.raw(&["display-message", "-p", "-t", pane, "#{pane_title}"])
    }
}

impl Drop for FakeTmux {
    fn drop(&mut self) {
        let _ = self.client.kill_server();
        assert!(self.socket.starts_with("i1073-") && self.socket != "default");
        let uid = unsafe { libc::getuid() };
        let base = std::env::var_os("TMUX_TMPDIR").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/tmp"));
        let _ = std::fs::remove_file(base.join(format!("tmux-{uid}")).join(&self.socket));
        if let Ok(private) = Path::new("/private/tmp").join(format!("tmux-{uid}")).join(&self.socket).canonicalize() {
            let _ = std::fs::remove_file(private);
        }
    }
}

fn parent_of(pid: i32) -> Option<i32> {
    let out = Command::new("/bin/ps").args(["-o", "ppid=", "-p", &pid.to_string()]).output().ok()?;
    String::from_utf8_lossy(&out.stdout).trim().parse().ok()
}

fn idle_claude(pid: i32) -> Vec<ClaudeSession> {
    let mut obj = Map::new();
    obj.insert("kind".into(), json!("interactive"));
    obj.insert("pid".into(), json!(pid));
    obj.insert("sessionId".into(), json!(format!("{pid:08}-1111-4111-8111-111111111111")));
    obj.insert("cwd".into(), json!("/Users/someone/work/proj"));
    obj.insert("startedAt".into(), json!(1_796_600_000_000u64));
    obj.insert("name".into(), json!("auto title"));
    obj.insert("status".into(), json!("idle"));
    parse_agents_json(&serde_json::to_string(&Value::Array(vec![Value::Object(obj)])).unwrap()).expect("the fake `claude agents --json` reads")
}

/// TMUX のパネルの一覧(`tmux_list` と同じ `build_rows`。全部を出す)の、名前 `name` の行の title。
fn panel_title_of(client: &TmuxClient, name: &str) -> Option<Option<String>> {
    let sessions = client.list_sessions().ok()?;
    let panes = client.list_panes().ok()?;
    let rows = build_rows(&sessions, &panes, None, Path::new("/nonexistent-home"), 1_800_000_000, true, &HashMap::new());
    rows.into_iter().find(|r| r.name == name).map(|r| r.title)
}

#[derive(Debug, Clone)]
enum Step {
    Report(ClaudeRenameReport),
    Retitled { panes: Vec<String>, after: Duration, title: Option<Option<String>> },
}

#[test]
fn issue1073_5_real_tmux_after_claude_code_retitles_its_pane_the_word_comes_once_and_the_panel_row_has_the_new_title() {
    let server = FakeTmux::start("retitle");
    let pane = server.session("s-title");
    let claude = server.start_claude(&pane);
    let old_title = server.pane_title(&pane);
    assert_ne!(old_title, "title-2", "test setup: the title is not the new name yet");
    let sessions = idle_claude(claude.pid);
    let to = server.client.rename_session_by_name("s-title", "title-2").expect("rename-session");
    assert_eq!(to, "title-2");

    let steps: Arc<Mutex<Vec<Step>>> = Arc::new(Mutex::new(Vec::new()));
    let (on_report, on_retitled) = (steps.clone(), steps.clone());
    let lister = server.client.clone();
    let t0 = Instant::now();
    let handle = spawn_follow_claude_rename(
        server.client.clone(),
        "s-title".into(),
        to.clone(),
        move || Some(sessions),
        parent_of,
        move |report| on_report.lock().unwrap().push(Step::Report(report.clone())),
        move |panes: &[String]| {
            let after = t0.elapsed();
            let title = panel_title_of(&lister, "title-2");
            on_retitled.lock().unwrap().push(Step::Retitled { panes: panes.to_vec(), after, title });
        },
    );
    assert!(t0.elapsed() < Duration::from_millis(500), "it returns at once (判断 8): the rename's answer does not wait for the watch");
    let typed = handle.join().expect("the follow's thread ends");
    assert_eq!(typed, vec![pane.clone()], "the handle still gives the panes typed into");
    assert_eq!(claude.got(), vec!["/rename title-2".to_string()], "test setup: /rename was typed once");

    let got = steps.lock().unwrap().clone();
    let retitled: Vec<&Step> = got.iter().filter(|s| matches!(s, Step::Retitled { .. })).collect();
    assert_eq!(retitled.len(), 1, "the word comes exactly once: {got:?}");
    assert!(matches!(got.first(), Some(Step::Report(_))), "the report (held panes) first, then the watch: {got:?}");
    let Step::Retitled { panes, after, title } = retitled[0].clone() else { unreachable!() };
    assert_eq!(panes, vec![pane.clone()], "the pane typed into");
    assert_eq!(
        title,
        Some(Some("title-2".to_string())),
        "when the word comes, the panel's row (tmux_list の行) already has the title Claude Code took (the read it starts shows it)"
    );
    assert!(after >= Duration::from_millis(700), "not before Claude Code changed the title (0.8 s after /rename): {after:?}");
    assert!(after < Duration::from_millis(4000), "without waiting for the 5 s limit: {after:?}");

    std::thread::sleep(QUIET);
    assert_eq!(steps.lock().unwrap().iter().filter(|s| matches!(s, Step::Retitled { .. })).count(), 1, "nothing more comes later");
}

#[test]
fn issue1073_5_real_tmux_nothing_typed_means_no_watch_and_no_word() {
    // 判断 7: 下書きがあって送らなかった・一覧が読めなかった → 見張らず、知らせない。
    let server = FakeTmux::start("held");
    let pane = server.session("s-held");
    let claude = server.start_claude(&pane);
    server.raw(&["send-keys", "-t", &pane, "-l", "draft"]);
    assert!(wait_until(WAIT, || server.last_prompt_line(&pane).as_deref() == Some("\u{276f} draft")), "test setup: a draft");
    let sessions = idle_claude(claude.pid);
    let to = server.client.rename_session_by_name("s-held", "held-2").expect("rename-session");

    let words: Arc<Mutex<Vec<Vec<String>>>> = Arc::new(Mutex::new(Vec::new()));
    let reports: Arc<Mutex<usize>> = Arc::new(Mutex::new(0));
    let (sink, count) = (words.clone(), reports.clone());
    let t0 = Instant::now();
    let typed = spawn_follow_claude_rename(
        server.client.clone(),
        "s-held".into(),
        to.clone(),
        move || Some(sessions),
        parent_of,
        move |_| *count.lock().unwrap() += 1,
        move |panes: &[String]| sink.lock().unwrap().push(panes.to_vec()),
    )
    .join()
    .expect("ends");
    let took = t0.elapsed();
    assert_eq!(typed, Vec::<String>::new(), "test setup: held for the draft");
    assert_eq!(*reports.lock().unwrap(), 1, "the report still comes once");
    assert!(words.lock().unwrap().is_empty(), "no word when nothing was typed: {:?}", words.lock().unwrap());
    assert!(took < CLAUDE_RETITLE_WAIT_LIMIT - Duration::from_millis(1000), "no watch (it did not wait toward the 5 s limit): {took:?}");

    let to3 = server.client.rename_session_by_name(&to, "held-3").expect("rename-session");
    let sink = words.clone();
    let t0 = Instant::now();
    let typed = spawn_follow_claude_rename(server.client.clone(), to.clone(), to3, || None, parent_of, |_| {}, move |panes: &[String]| {
        sink.lock().unwrap().push(panes.to_vec())
    })
    .join()
    .expect("ends");
    assert_eq!(typed, Vec::<String>::new());
    assert!(words.lock().unwrap().is_empty(), "no list → nothing typed → no word");
    assert!(t0.elapsed() < CLAUDE_RETITLE_WAIT_LIMIT - Duration::from_millis(1000), "no watch");
    std::thread::sleep(QUIET);
    assert_eq!(claude.got(), Vec::<String>::new());
}

/// `pane` のタイトルを 20 ms ごとに読み、変わるたびに控える(`stop` が立つまで。立たないまま 60 秒たったら止める:
/// 同じ scope の中の前提の assert が落ちたとき、テストが止まらずに残らないように)。場面が本当に起きたかの確かめ用。
fn sample_titles(server: &FakeTmux, pane: &str, stop: &AtomicBool) -> Vec<String> {
    let mut seen: Vec<String> = Vec::new();
    let give_up = Instant::now() + Duration::from_secs(60);
    while !stop.load(Ordering::SeqCst) && Instant::now() < give_up {
        let title = server.pane_title(pane);
        if seen.last() != Some(&title) {
            seen.push(title);
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    seen
}

fn position_of(seen: &[String], title: &str) -> Option<usize> {
    seen.iter().position(|t| t == title)
}

#[test]
fn issue1073_8_real_tmux_a_working_mark_before_the_name_brings_no_word_it_comes_once_the_name_shows() {
    // Claude Code が `/rename mark-2` を受けて、まずタイトルを作業中の印だけにし、1.2 秒あとに mark-2 にする。
    // 印は打つ前のタイトルと違うが新しい名前ではない: そこで知らせると、パネルは印を読み直して止まる(由谷の「更新が遅い」)。
    let server = FakeTmux::start_with("mark", |runs| retitling_claude_script(runs, Some(WORKING_MARK), "1.2"));
    let pane = server.session("s-mark");
    let claude = server.start_claude(&pane);
    let old_title = server.pane_title(&pane);
    assert!(!old_title.contains("mark-2") && old_title != WORKING_MARK, "test setup: the title before is neither the mark nor the name: {old_title}");
    let sessions = idle_claude(claude.pid);
    let to = server.client.rename_session_by_name("s-mark", "mark-2").expect("rename-session");

    let steps: Arc<Mutex<Vec<Step>>> = Arc::new(Mutex::new(Vec::new()));
    let stop = AtomicBool::new(false);
    let (typed, seen, t0) = std::thread::scope(|s| {
        let sampler = s.spawn(|| sample_titles(&server, &pane, &stop));
        let on_retitled = steps.clone();
        let lister = server.client.clone();
        let t0 = Instant::now();
        let typed = spawn_follow_claude_rename(
            server.client.clone(),
            "s-mark".into(),
            to.clone(),
            move || Some(sessions),
            parent_of,
            |_| {},
            move |panes: &[String]| {
                let after = t0.elapsed();
                let title = panel_title_of(&lister, "mark-2");
                on_retitled.lock().unwrap().push(Step::Retitled { panes: panes.to_vec(), after, title });
            },
        )
        .join()
        .expect("the follow's thread ends");
        // 名前が出るのを見届けてから止める(知らせが早すぎた場合も、場面が起きたことを確かめられるように)。
        wait_until(WAIT, || server.pane_title(&pane) == "mark-2");
        std::thread::sleep(Duration::from_millis(100));
        stop.store(true, Ordering::SeqCst);
        (typed, sampler.join().expect("the sampler ends"), t0)
    });
    assert_eq!(typed, vec![pane.clone()], "test setup: /rename was typed into the pane");
    assert_eq!(claude.got(), vec!["/rename mark-2".to_string()], "test setup: once");
    let (mark_at, name_at) = (position_of(&seen, WORKING_MARK), position_of(&seen, "mark-2"));
    assert!(
        matches!((mark_at, name_at), (Some(m), Some(n)) if m < n),
        "test setup: the pane showed the working mark first, then the name: {seen:?}"
    );

    let got = steps.lock().unwrap().clone();
    assert_eq!(got.len(), 1, "the word comes exactly once: {got:?}");
    let Step::Retitled { panes, after, title } = got[0].clone() else { unreachable!() };
    assert_eq!(panes, vec![pane.clone()]);
    assert_eq!(
        title,
        Some(Some("mark-2".to_string())),
        "the word comes when the title shows the new name, not at the working mark (the panel's re-read then shows mark-2)"
    );
    assert!(after >= Duration::from_millis(1000), "not at the mark (the name comes 1.2 s after /rename): {after:?}");
    assert!(after < Duration::from_millis(4000), "without waiting for the 5 s limit: {after:?}");
    assert!(t0.elapsed() >= after);

    std::thread::sleep(QUIET);
    assert_eq!(steps.lock().unwrap().len(), 1, "nothing more comes later");
}

#[test]
fn issue1073_9_real_tmux_renamed_again_before_the_first_name_showed_the_second_word_waits_for_the_last_name() {
    // A→B のあと、Claude Code のタイトルが B になる前に B→C。Claude Code は 1 つずつ順に処理するので、タイトルは B(1.2 秒あと)→ C
    // (さらに 1.2 秒あと)。2 回目の見張りの「打つ前のタイトル」は B の前のタイトルなので、B に変わったのを「変わった」と取ってはいけない。
    let server = FakeTmux::start_with("chain", |runs| retitling_claude_script(runs, None, "1.2"));
    let pane = server.session("chain-a");
    let claude = server.start_claude(&pane);
    let old_title = server.pane_title(&pane);
    assert!(!old_title.contains("chain-"), "test setup: the title before has neither name: {old_title}");

    #[derive(Debug, Clone)]
    struct Word {
        follow: u8,
        panes: Vec<String>,
        panel_c: Option<Option<String>>,
    }
    let words: Arc<Mutex<Vec<Word>>> = Arc::new(Mutex::new(Vec::new()));
    let title_when_c_typed: Arc<Mutex<Option<Option<Option<String>>>>> = Arc::new(Mutex::new(None));
    let stop = AtomicBool::new(false);
    let (typed1, typed2, seen) = std::thread::scope(|s| {
        let sampler = s.spawn(|| sample_titles(&server, &pane, &stop));

        let b = server.client.rename_session_by_name("chain-a", "chain-b").expect("rename-session a → b");
        let (sink, lister) = (words.clone(), server.client.clone());
        let first = spawn_follow_claude_rename(
            server.client.clone(),
            "chain-a".into(),
            b.clone(),
            {
                let sessions = idle_claude(claude.pid);
                move || Some(sessions)
            },
            parent_of,
            |_| {},
            move |panes: &[String]| {
                let panel_c = panel_title_of(&lister, "chain-c");
                sink.lock().unwrap().push(Word { follow: 1, panes: panes.to_vec(), panel_c });
            },
        );
        // claude が /rename chain-b を受け取り、空の入力の欄を描き直した(B のタイトルはまだ)ところで、続けて B→C。
        assert!(
            wait_until(WAIT, || {
                claude.got() == vec!["/rename chain-b".to_string()]
                    && server.last_prompt_line(&pane).as_deref() == Some("\u{276f}")
                    && server.input_is_empty(&pane)
            }),
            "test setup: claude took /rename chain-b and drew an empty input again"
        );
        let c = server.client.rename_session_by_name(&b, "chain-c").expect("rename-session b → c");
        let (sink, lister, lister2, when_typed) = (words.clone(), server.client.clone(), server.client.clone(), title_when_c_typed.clone());
        let second = spawn_follow_claude_rename(
            server.client.clone(),
            b.clone(),
            c.clone(),
            {
                let sessions = idle_claude(claude.pid);
                move || Some(sessions)
            },
            parent_of,
            move |_| *when_typed.lock().unwrap() = Some(panel_title_of(&lister2, "chain-c")),
            move |panes: &[String]| {
                let panel_c = panel_title_of(&lister, "chain-c");
                sink.lock().unwrap().push(Word { follow: 2, panes: panes.to_vec(), panel_c });
            },
        );
        let typed1 = first.join().expect("the first follow ends");
        let typed2 = second.join().expect("the second follow ends");
        wait_until(WAIT, || server.pane_title(&pane) == "chain-c");
        std::thread::sleep(Duration::from_millis(100));
        stop.store(true, Ordering::SeqCst);
        (typed1, typed2, sampler.join().expect("the sampler ends"))
    });
    assert_eq!(typed1, vec![pane.clone()], "test setup: /rename chain-b typed");
    assert_eq!(typed2, vec![pane.clone()], "test setup: /rename chain-c typed");
    assert_eq!(claude.got(), vec!["/rename chain-b".to_string(), "/rename chain-c".to_string()], "test setup: both lines, in order");
    let when_typed = title_when_c_typed.lock().unwrap().clone();
    assert!(
        matches!(&when_typed, Some(Some(t)) if t.as_deref() != Some("chain-b") && t.as_deref() != Some("chain-c")),
        "test setup: /rename chain-c was typed before the title became chain-b: {when_typed:?}"
    );
    let (b_at, c_at) = (position_of(&seen, "chain-b"), position_of(&seen, "chain-c"));
    assert!(matches!((b_at, c_at), (Some(b), Some(c)) if b < c), "test setup: the title went chain-b, then chain-c: {seen:?}");

    let got = words.lock().unwrap().clone();
    let second: Vec<&Word> = got.iter().filter(|w| w.follow == 2).collect();
    assert_eq!(second.len(), 1, "the second follow tells exactly once: {got:?}");
    assert_eq!(second[0].panes, vec![pane.clone()]);
    assert_eq!(
        second[0].panel_c,
        Some(Some("chain-c".to_string())),
        "the second word comes when the title shows chain-c, not at chain-b (which only differs from the title before): {got:?}"
    );
    assert_eq!(got.iter().filter(|w| w.follow == 1).count(), 1, "the first follow tells once too: {got:?}");

    std::thread::sleep(QUIET);
    assert_eq!(words.lock().unwrap().len(), 2, "nothing more comes later");
}

#[test]
fn issue1073_11_real_tmux_renamed_to_a_part_of_the_old_name_the_word_waits_for_the_new_name_not_a_new_mark_on_the_old_one() {
    // 判断 12: work-2 → work。Claude Code は `/rename work` を受けて、まず印だけ変えたタイトル(⠂ work-2。古い名前のまま)にし、
    // 1.2 秒あとに ✳ work にする。⠂ work-2 も ✳ work-2 も work を含むが、新しい名前が出たのではない。
    let old_title = "\u{2733} work-2";
    let marked_old = "\u{2802} work-2";
    let new_title = "\u{2733} work";
    let server = FakeTmux::start_with("part", |runs| claude_script_with_titles(runs, Some(old_title), Some(marked_old), "1.2", "\u{2733} "));
    let pane = server.session("work-2");
    let claude = server.start_claude(&pane);
    assert!(wait_until(WAIT, || server.pane_title(&pane) == old_title), "test setup: Claude Code shows the old name: {}", server.pane_title(&pane));
    let sessions = idle_claude(claude.pid);
    let to = server.client.rename_session_by_name("work-2", "work").expect("rename-session");
    assert_eq!(to, "work");

    let steps: Arc<Mutex<Vec<Step>>> = Arc::new(Mutex::new(Vec::new()));
    let stop = AtomicBool::new(false);
    let (typed, seen) = std::thread::scope(|s| {
        let sampler = s.spawn(|| sample_titles(&server, &pane, &stop));
        let on_retitled = steps.clone();
        let lister = server.client.clone();
        let t0 = Instant::now();
        let typed = spawn_follow_claude_rename(
            server.client.clone(),
            "work-2".into(),
            to.clone(),
            move || Some(sessions),
            parent_of,
            |_| {},
            move |panes: &[String]| {
                let after = t0.elapsed();
                let title = panel_title_of(&lister, "work");
                on_retitled.lock().unwrap().push(Step::Retitled { panes: panes.to_vec(), after, title });
            },
        )
        .join()
        .expect("the follow's thread ends");
        wait_until(WAIT, || server.pane_title(&pane) == new_title);
        std::thread::sleep(Duration::from_millis(100));
        stop.store(true, Ordering::SeqCst);
        (typed, sampler.join().expect("the sampler ends"))
    });
    assert_eq!(typed, vec![pane.clone()], "test setup: /rename was typed into the pane");
    assert_eq!(claude.got(), vec!["/rename work".to_string()], "test setup: once");
    let (mark_at, name_at) = (position_of(&seen, marked_old), position_of(&seen, new_title));
    assert!(
        matches!((mark_at, name_at), (Some(m), Some(n)) if m < n),
        "test setup: the pane showed the old name with a new mark first, then the new name: {seen:?}"
    );

    let got = steps.lock().unwrap().clone();
    assert_eq!(got.len(), 1, "the word comes exactly once: {got:?}");
    let Step::Retitled { panes, after, title } = got[0].clone() else { unreachable!() };
    assert_eq!(panes, vec![pane.clone()]);
    assert_eq!(
        title,
        Some(Some(new_title.to_string())),
        "the word comes when the title shows ✳ work, not at ✳ work-2 / ⠂ work-2 (they hold work, but are the old name)"
    );
    assert!(after >= Duration::from_millis(1000), "not at the mark on the old name (the new name comes 1.2 s after /rename): {after:?}");
    assert!(after < Duration::from_millis(4000), "without waiting for the 5 s limit: {after:?}");

    std::thread::sleep(QUIET);
    assert_eq!(steps.lock().unwrap().len(), 1, "nothing more comes later");
}

#[test]
fn issue1073_11_real_tmux_renamed_again_to_a_part_of_the_name_before_it_showed_the_second_word_waits_for_the_last_name() {
    // 判断 12: x → work-2 のあと、Claude Code のタイトルが work-2 になる前に work-2 → work。Claude Code は 1 つずつ順に処理するので、
    // タイトルは ✳ work-2(1.2 秒あと)→ ✳ work(さらに 1.2 秒あと)。✳ work-2 は work を含むが、2 回目の知らせはまだ出ない。
    let server = FakeTmux::start_with("partchain", |runs| claude_script_with_titles(runs, Some("\u{2733} x"), None, "1.2", "\u{2733} "));
    let pane = server.session("x");
    let claude = server.start_claude(&pane);
    assert!(wait_until(WAIT, || server.pane_title(&pane) == "\u{2733} x"), "test setup: the title before is ✳ x: {}", server.pane_title(&pane));

    #[derive(Debug, Clone)]
    struct Word {
        follow: u8,
        panes: Vec<String>,
        panel_work: Option<Option<String>>,
    }
    let words: Arc<Mutex<Vec<Word>>> = Arc::new(Mutex::new(Vec::new()));
    let title_when_work_typed: Arc<Mutex<Option<Option<Option<String>>>>> = Arc::new(Mutex::new(None));
    let stop = AtomicBool::new(false);
    let (typed1, typed2, seen) = std::thread::scope(|s| {
        let sampler = s.spawn(|| sample_titles(&server, &pane, &stop));

        let w2 = server.client.rename_session_by_name("x", "work-2").expect("rename-session x → work-2");
        let (sink, lister) = (words.clone(), server.client.clone());
        let first = spawn_follow_claude_rename(
            server.client.clone(),
            "x".into(),
            w2.clone(),
            {
                let sessions = idle_claude(claude.pid);
                move || Some(sessions)
            },
            parent_of,
            |_| {},
            move |panes: &[String]| {
                // 1 回目の知らせのときは、まだ work の名前のセッションがないこともある(2 回目の改名の前)。控えるだけ。
                let panel_work = panel_title_of(&lister, "work");
                sink.lock().unwrap().push(Word { follow: 1, panes: panes.to_vec(), panel_work });
            },
        );
        // claude が /rename work-2 を受け取り、空の入力の欄を描き直した(work-2 のタイトルはまだ)ところで、続けて work-2 → work。
        assert!(
            wait_until(WAIT, || {
                claude.got() == vec!["/rename work-2".to_string()]
                    && server.last_prompt_line(&pane).as_deref() == Some("\u{276f}")
                    && server.input_is_empty(&pane)
            }),
            "test setup: claude took /rename work-2 and drew an empty input again"
        );
        let w = server.client.rename_session_by_name(&w2, "work").expect("rename-session work-2 → work");
        let (sink, lister, lister2, when_typed) = (words.clone(), server.client.clone(), server.client.clone(), title_when_work_typed.clone());
        let second = spawn_follow_claude_rename(
            server.client.clone(),
            w2.clone(),
            w.clone(),
            {
                let sessions = idle_claude(claude.pid);
                move || Some(sessions)
            },
            parent_of,
            move |_| *when_typed.lock().unwrap() = Some(panel_title_of(&lister2, "work")),
            move |panes: &[String]| {
                let panel_work = panel_title_of(&lister, "work");
                sink.lock().unwrap().push(Word { follow: 2, panes: panes.to_vec(), panel_work });
            },
        );
        let typed1 = first.join().expect("the first follow ends");
        let typed2 = second.join().expect("the second follow ends");
        wait_until(WAIT, || server.pane_title(&pane) == "\u{2733} work");
        std::thread::sleep(Duration::from_millis(100));
        stop.store(true, Ordering::SeqCst);
        (typed1, typed2, sampler.join().expect("the sampler ends"))
    });
    assert_eq!(typed1, vec![pane.clone()], "test setup: /rename work-2 typed");
    assert_eq!(typed2, vec![pane.clone()], "test setup: /rename work typed");
    assert_eq!(claude.got(), vec!["/rename work-2".to_string(), "/rename work".to_string()], "test setup: both lines, in order");
    let when_typed = title_when_work_typed.lock().unwrap().clone();
    assert_eq!(when_typed, Some(Some(Some("\u{2733} x".to_string()))), "test setup: /rename work was typed before the title became ✳ work-2");
    let (w2_at, w_at) = (position_of(&seen, "\u{2733} work-2"), position_of(&seen, "\u{2733} work"));
    assert!(matches!((w2_at, w_at), (Some(a), Some(b)) if a < b), "test setup: the title went ✳ work-2, then ✳ work: {seen:?}");

    let got = words.lock().unwrap().clone();
    let second: Vec<&Word> = got.iter().filter(|w| w.follow == 2).collect();
    assert_eq!(second.len(), 1, "the second follow tells exactly once: {got:?}");
    assert_eq!(second[0].panes, vec![pane.clone()]);
    assert_eq!(
        second[0].panel_work,
        Some(Some("\u{2733} work".to_string())),
        "the second word comes when the title shows ✳ work, not at ✳ work-2 (it holds work, but is the name before): {got:?}"
    );
    assert_eq!(got.iter().filter(|w| w.follow == 1).count(), 1, "the first follow tells once too: {got:?}");

    std::thread::sleep(QUIET);
    assert_eq!(words.lock().unwrap().len(), 2, "nothing more comes later");
}

// ---------------------------------------------------------------------------
// 配線(ソース走査)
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
    let start = code.find(&format!("fn {name}(")).or_else(|| code.find(&format!("fn {name}<"))).unwrap_or_else(|| panic!("source must define `fn {name}`"));
    let params_open = code[start..].find('(').expect("fn must take parameters") + start;
    let params_close = matching_close(code, params_open);
    let open = code[params_close..].find('{').expect("fn must have a body") + params_close;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
}

#[test]
fn issue1073_tmux_rename_session_tells_every_window_when_the_titles_changed_without_waiting() {
    let code = code_of("src/commands/tmux.rs");
    let body = fn_body(&code, "tmux_rename_session");
    let spawn = body.find("spawn_follow_claude_rename(").unwrap_or_else(|| panic!("the follow still runs on its own thread: {body}"));
    let args_open = spawn + "spawn_follow_claude_rename".len();
    let args = &body[args_open..=matching_close(&body, args_open)];
    assert!(args.contains("TMUX_PANES_RETITLED_EVENT"), "the word goes out from the follow's thread (its 7th argument): {args}");
    assert!(args.contains("TmuxPanesRetitled"), "with the payload {{ panes }}: {args}");
    assert!(args.matches(".emit(").count() >= 2, "to every window, like the held report: {args}");
    assert!(!body.contains("emit_to("), "a broadcast, not emit_to (要件95c)");
    assert!(!body.contains(".join("), "the rename's answer does not wait for the watch (判断 8): {body}");
    let module = code_of("src/tmux/mod.rs");
    assert!(module.contains("pub const TMUX_PANES_RETITLED_EVENT"), "src/tmux/mod.rs defines the event name");

    let rename = code_of("src/tmux/claude_rename.rs");
    let spawn_body = fn_body(&rename, "spawn_follow_claude_rename");
    assert!(spawn_body.contains("watch_claude_retitle("), "the follow's thread watches through watch_claude_retitle (the one the clock tests check): {spawn_body}");
}

#[test]
fn issue1073_7_the_follow_s_watch_reads_a_title_as_new_only_when_it_shows_the_new_name() {
    let rename = code_of("src/tmux/claude_rename.rs");
    let spawn_body = fn_body(&rename, "spawn_follow_claude_rename");
    // Issue #1073 判断 12: 判定は古い名前も見る title_shows_new_name(上の単体の確かめのもの)。
    assert!(
        spawn_body.contains("title_shows_new_name("),
        "the title the watch reads counts only when it shows the new name and not the old one holding it (title_shows_new_name, the one checked above): {spawn_body}"
    );
    assert!(
        !spawn_body.contains("clean_pane_title("),
        "the whole title is compared, not the one cut for the panel (a long name is not lost): {spawn_body}"
    );
    assert!(spawn_body.contains("watch_claude_retitle("), "the watch itself stays watch_claude_retitle: {spawn_body}");
}
