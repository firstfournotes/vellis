//! 要件110 ステージ1 仕上げ 3 回目(/code-review・/verify の指摘)の受け入れテスト — Rust の側。
//! 終わらせている途中の印を、窓ごと(webview ごとに JS が別)ではなく Rust の 1 つの集まりで持ち、同じ的に `claude rm`・`kill-pane` が
//! 2 本並んで走らないようにする(docs/requirements/req-110.md 契約4・7。/verify で実機で再現: cross-window-ending-press =
//! パネルで行を終わらせている途中〔claude rm は最長 120 秒〕に、Agents の窓〔や別の文書の窓〕から同じ行を End Session すると、
//! `claude rm <id>` が同じ id に 2 本並ぶ)。
//!
//! 画面の側(窓の中の灰色= agent-end.ts の `SvelteSet`)はそのまま。画面の `END_SESSION_IN_PROGRESS` と Rust の
//! `END_SESSION_IN_PROGRESS` が 1 字まで同じことは vitest(src/lib/agents/agent-end.req110.acceptance.test.ts)が Rust のソースから読んで照らす。
//!
//! ## 実装への契約(test-writer 2026-12-14 仕上げ 3 回目。オーケストレーターの決定をテストにしたもの。implementer はこれに従う)
//!
//! ### 1. 終わらせている途中の的の集まり(`src-tauri/src/agent_panel/end.rs`)
//! ```ignore
//! /// 画面の END_SESSION_IN_PROGRESS(agent-end.ts)と 1 字まで同じ(U+2026)。
//! pub const END_SESSION_IN_PROGRESS: &str = "Ending this session\u{2026}";
//!
//! /// 終わらせている途中の的。Clone はどれも同じ 1 つの集まりを指す(中身= Arc<Mutex<HashSet<String>>>)。
//! #[derive(Clone, Debug, Default)]
//! pub struct EndingTargets { .. }
//! impl EndingTargets {
//!     /// 的を入れる。すでに入っている(=途中)→ None(何も変えない)。入れたら、その的を外す守り(Drop で外す)を返す。
//!     pub fn begin(&self, target: &str) -> Option<EndingGuard>;
//!     /// その的が今途中か。
//!     pub fn is_ending(&self, target: &str) -> bool;
//! }
//! /// Drop で的を外す(正常に終わった・Err・panic の巻き戻しのどれでも)。Send + 'static(集まりの Arc を持つ。借用しない)。
//! pub struct EndingGuard { .. }
//!
//! /// 計画の的: claude rm のある計画(RemoveBackground・RemoveBackgroundThenClosePane)は background id、
//! /// ClosePane は tty(`/dev/` の有無をそろえる。pid は的に入れない)。Refuse → None。
//! pub fn end_target(plan: &EndPlan) -> Option<String>;
//!
//! /// 契約4・7: 的があれば `targets` に入れてから `run_end_plan` を動かし、終わったら(何が返っても・panic でも)外す。
//! /// 入れられない(同じ的が途中)→ runner の何も呼ばず `Notice { END_SESSION_IN_PROGRESS }`。的の無い計画(Refuse)は入れずにそのまま。
//! pub fn run_end_plan_once(plan: &EndPlan, targets: &EndingTargets, runner: &dyn EndRunner) -> AgentEndAnswer;
//! ```
//! - 集まりの錠(Mutex)は、入れる・外す・見るあいだだけ持つ(`run_end_plan` を動かすあいだ持たない。持つと違う的も並べられない)。
//!   錠が毒(poison)になっていても外せるように(`unwrap_or_else(|e| e.into_inner())` など)
//!
//! ### 2. command(`src-tauri/src/commands/agent_end.rs`)と lib.rs
//! - lib.rs: `.manage(agent_panel::end::EndingTargets::default())` を 1 回(両方の窓= Agents の窓と文書の窓のパネルが同じ集まりを使う)
//! - `agents_end_session` は `State<'_, EndingTargets>` を受け(か `app.state::<EndingTargets>()`)、計画が決まって(`end_plan_for_key(`)
//!   Refuse を返したあと、`blocking(` の中で `run_end_plan_once(&plan, &targets, &runner)` を呼ぶ(`targets` は State の中身の clone。
//!   入れる・外すは blocking のスレッドの中= panic でも巻き戻しで外れる)。`run_end_plan(` を直に呼ばない
//! - そのあとの `.wake(`・`publish(` は今までどおり(途中だったときも呼んでよい)
//!
//! ## 赤の源
//! `END_SESSION_IN_PROGRESS`・`EndingTargets`・`EndingGuard`・`end_target`・`run_end_plan_once` が無いのでコンパイルで赤(未実装)。
//! 走査(command・lib.rs)も赤。
//!
//! ## 判断の記録(test-writer 2026-12-14 仕上げ 3 回目)
//! 1. 試しやすい形として、集まりと `run_end_plan` を組み合わせた `run_end_plan_once` を end.rs に置き、command はそれを blocking の中で
//!    呼ぶ形にした。並んだ 2 本の確かめは、遅らせた偽の実行役で 1 本目を `claude rm` の中に止めたまま、2 本目を別の計画(同じ id の
//!    Background の行・tmux · Background の行)で走らせ、`claude rm` が 1 回しか呼ばれないことを見る(command 自体は Tauri の窓が要るので走査)
//! 2. 外すのは blocking のスレッドの中(`run_end_plan_once` の終わり)。blocking の外で持つ形(async の本体で入れて守りを持ったまま待つ)
//!    より、試している関数と command の動きが同じになり、panic の巻き戻しでも同じ道で外れる。入れるのが tmux・claude の場所を
//!    引いたあとになるが、場所を引くのは読むだけで何も終わらせない
//! 3. `EndingTargets` は Clone で同じ集まりを指す形にした(State の借用は blocking の `'static` の閉包に入れられないため)
//! 4. 的の文字列そのもの(接頭辞の有無など)は固定しない。固定するのは「同じ的・違う的」の関係だけ(同じ id の 2 つの計画は同じ・
//!    `/dev/` の有無と pid の違いは同じ・違う id / 違う tty は違う)
//! 5. 途中で断ったときの答えは `Notice`(画面は 1 行を出し、一覧を取り直す)。`Nothing` にしない(押した人に何も起きない理由が分からないため)

use std::collections::BTreeSet;
use std::path::PathBuf;
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use vellis_lib::agent_panel::end::{
    end_target, run_end_plan, run_end_plan_once, AgentEndAnswer, EndPlan, EndRunner, EndingGuard, EndingTargets, END_SESSION_IN_PROGRESS,
};

const WAIT: Duration = Duration::from_secs(10);
const COMMAND: &str = "agents_end_session";
const COMMAND_FILE: &str = "src/commands/agent_end.rs";

/// Background のセッション(req-110.md の実例)と、別の Background。
const BG_ID: &str = "425a3d69";
const OTHER_BG_ID: &str = "b7e2c901";
/// tmux の行のエージェントの pid と、`claude attach` のペインの pid。
const TMUX_PID: i32 = 5101;
const PANE_PID: i32 = 4201;

// ---------------------------------------------------------------------------
// helpers(ソース走査。acceptance_req110a.rs と同じ読み方)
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

/// 無いファイルは空文字(=その上のアサートが赤になる)。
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

fn command_params(code: &str, name: &str) -> String {
    let needle_fn = format!("fn {name}(");
    let at = code.find(&needle_fn).unwrap_or_else(|| panic!("{COMMAND_FILE} must define `fn {name}(`"));
    let open = at + needle_fn.len() - 1;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
}

fn s(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| s.to_string()).collect()
}

fn remove(id: &str) -> EndPlan {
    EndPlan::RemoveBackground { id: id.to_string() }
}

fn remove_then_close(id: &str, pane_pid: i32) -> EndPlan {
    EndPlan::RemoveBackgroundThenClosePane { id: id.to_string(), pane_pid }
}

fn close_pane(tty: &str, pid: i32) -> EndPlan {
    EndPlan::ClosePane { tty: tty.to_string(), pid }
}

fn target_of(plan: &EndPlan) -> String {
    end_target(plan).unwrap_or_else(|| panic!("{plan:?} has a target"))
}

fn in_progress() -> AgentEndAnswer {
    AgentEndAnswer::Notice { text: END_SESSION_IN_PROGRESS.to_string() }
}

// ---------------------------------------------------------------------------
// 偽の実行役
// ---------------------------------------------------------------------------

/// 呼ばれた順に書き残す(acceptance_req110a.rs の Recorder と同じ記録の形)。
struct Recorder {
    calls: Mutex<Vec<String>>,
    rm: Result<(), String>,
}

impl Recorder {
    fn new() -> Self {
        Recorder { calls: Mutex::new(Vec::new()), rm: Ok(()) }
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
        Ok(true)
    }

    fn kill_pane_of_pid(&self, pane_pid: i32) -> Result<bool, String> {
        self.calls.lock().unwrap().push(format!("kill-pane pid {pane_pid}"));
        Ok(true)
    }

    fn tty_of_pid(&self, pid: i32) -> Option<String> {
        self.calls.lock().unwrap().push(format!("tty-of {pid}"));
        Some("ttys012".to_string())
    }

    fn pane_runs_attach(&self, pane_pid: i32, id: &str) -> bool {
        self.calls.lock().unwrap().push(format!("attached? {pane_pid} {id}"));
        true
    }
}

/// 終わらせる動き(`claude rm`・`kill-pane`)に入ったところで知らせ、放されるまで止まる偽の実行役(claude rm は最長 120 秒かかる)。
/// 終わらせる動きの回数は、ほかの実行役と分け合う `ended`(的ごとに `rm <id>`・`kill-pane tty <tty>` を数える)に書く。
struct Slow {
    ended: Arc<Mutex<Vec<String>>>,
    entered: mpsc::Sender<()>,
    release: Mutex<mpsc::Receiver<()>>,
}

impl Slow {
    fn hold(&self, what: String) {
        self.ended.lock().unwrap().push(what);
        let _ = self.entered.send(());
        let _ = self.release.lock().unwrap().recv_timeout(WAIT);
    }
}

impl EndRunner for Slow {
    fn claude_rm(&self, id: &str) -> Result<(), String> {
        self.hold(format!("rm {id}"));
        Ok(())
    }

    fn kill_pane_of_tty(&self, tty: &str) -> Result<bool, String> {
        self.hold(format!("kill-pane tty {tty}"));
        Ok(true)
    }

    fn kill_pane_of_pid(&self, pane_pid: i32) -> Result<bool, String> {
        self.ended.lock().unwrap().push(format!("kill-pane pid {pane_pid}"));
        Ok(true)
    }

    fn tty_of_pid(&self, _pid: i32) -> Option<String> {
        Some("ttys012".to_string())
    }

    fn pane_runs_attach(&self, _pane_pid: i32, _id: &str) -> bool {
        true
    }
}

/// 1 本目を別のスレッドで、終わらせる動きの中に止めたまま、2 本目の窓の押下 `during`(集まりの clone を受ける)を別のスレッドで動かし、
/// 放して両方の答えを返す。`during` が `WAIT` のうちに答えなければ(1 本目が錠を持ったまま止まっているなど)赤にする(止まらない)。
fn while_one_is_ending<R: Send + 'static>(
    targets: &EndingTargets,
    first: &EndPlan,
    ended: &Arc<Mutex<Vec<String>>>,
    during: impl FnOnce(EndingTargets) -> R + Send + 'static,
) -> (AgentEndAnswer, R) {
    let (entered_tx, entered_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let slow = Slow { ended: Arc::clone(ended), entered: entered_tx, release: Mutex::new(release_rx) };
    // 1 本目の窓(例: 文書の窓のパネル)も 2 本目の窓(Agents の窓)も、同じ 1 つの集まりの clone を持つ
    let (first_targets, second_targets) = (targets.clone(), targets.clone());
    let first_plan = first.clone();
    let first_handle = std::thread::spawn(move || run_end_plan_once(&first_plan, &first_targets, &slow));
    entered_rx.recv_timeout(WAIT).expect("test setup: the first end reaches claude rm / kill-pane");
    let (done_tx, done_rx) = mpsc::channel();
    let second_handle = std::thread::spawn(move || {
        let result = during(second_targets);
        let _ = done_tx.send(());
        result
    });
    let answered = done_rx.recv_timeout(WAIT);
    release_tx.send(()).expect("release the first end");
    let first_answer = first_handle.join().expect("the first end does not panic");
    // Disconnected = `during` の中のアサートが落ちた(下の join でその panic を出す)。Timeout = 1 本目の終わるのを待たされた
    assert!(
        !matches!(answered, Err(mpsc::RecvTimeoutError::Timeout)),
        "the second press is not kept waiting while the first end runs (the lock is not held during run_end_plan)"
    );
    let second = second_handle.join().unwrap_or_else(|e| std::panic::resume_unwind(e));
    (first_answer, second)
}

// ===========================================================================
// 1 字まで同じ 1 行
// ===========================================================================

#[test]
fn ac110_7_the_in_progress_line_is_the_screens_ending_this_session() {
    assert_eq!(END_SESSION_IN_PROGRESS, "Ending this session\u{2026}", "the same sentence as END_SESSION_IN_PROGRESS of agent-end.ts (U+2026)");
    assert!(!END_SESSION_IN_PROGRESS.contains('\n'), "one line");
}

// ===========================================================================
// 終わらせている途中の的の集まり(単体)
// ===========================================================================

#[test]
fn ac110_7_a_target_is_taken_once_and_a_second_take_is_refused() {
    let targets = EndingTargets::default();
    assert!(!targets.is_ending(BG_ID));
    let first = targets.begin(BG_ID).expect("the first take");
    assert!(targets.is_ending(BG_ID));
    assert!(targets.begin(BG_ID).is_none(), "the same target is already being ended");
    assert!(targets.is_ending(BG_ID), "a refused take changes nothing (the first end still holds it)");
    drop(first);
}

#[test]
fn ac110_7_other_targets_are_taken_side_by_side() {
    let targets = EndingTargets::default();
    let a = targets.begin(BG_ID).expect("one background");
    let b = targets.begin(OTHER_BG_ID).expect("another background at the same time");
    let c = targets.begin("ttys012").expect("a tty at the same time");
    assert!(targets.is_ending(BG_ID) && targets.is_ending(OTHER_BG_ID) && targets.is_ending("ttys012"));
    drop((a, b, c));
}

#[test]
fn ac110_7_dropping_the_guard_frees_its_target_only() {
    let targets = EndingTargets::default();
    let a = targets.begin(BG_ID).expect("take");
    let b = targets.begin(OTHER_BG_ID).expect("take another");
    drop(a);
    assert!(!targets.is_ending(BG_ID), "dropped → freed");
    assert!(targets.is_ending(OTHER_BG_ID), "the other target stays held");
    let again = targets.begin(BG_ID).expect("a freed target can be taken again");
    drop(again);
    drop(b);
    assert!(!targets.is_ending(BG_ID) && !targets.is_ending(OTHER_BG_ID));
}

#[test]
fn ac110_7_a_clone_is_the_same_one_set() {
    let targets = EndingTargets::default();
    let other_window = targets.clone();
    let held = targets.begin(BG_ID).expect("take");
    assert!(other_window.is_ending(BG_ID), "a clone sees the same targets");
    assert!(other_window.begin(BG_ID).is_none(), "a clone cannot take the same target");
    drop(held);
    assert!(other_window.begin(BG_ID).is_some(), "… and sees it freed");
}

#[test]
fn ac110_7_a_guard_is_freed_even_when_its_thread_panics() {
    let targets = EndingTargets::default();
    let guard: EndingGuard = targets.begin(BG_ID).expect("take");
    let panicked = std::thread::spawn(move || {
        let _held = guard;
        panic!("test: the end panics while the target is held");
    })
    .join();
    assert!(panicked.is_err(), "test setup: the thread panicked");
    assert!(!targets.is_ending(BG_ID), "the unwinding dropped the guard");
    assert!(targets.begin(BG_ID).is_some(), "the target can be taken again");
}

#[test]
fn ac110_7_the_set_can_be_managed_and_the_guard_moved_to_a_blocking_thread() {
    fn managed<T: Send + Sync + Clone + Default + 'static>() {}
    fn moved<T: Send + 'static>() {}
    managed::<EndingTargets>();
    moved::<EndingGuard>();
}

// ===========================================================================
// 計画の的
// ===========================================================================

#[test]
fn ac110_7_the_target_of_a_plan_with_claude_rm_is_its_background_id() {
    let by_remove = target_of(&remove(BG_ID));
    assert!(by_remove.contains(BG_ID), "the background id: {by_remove:?}");
    assert_eq!(target_of(&remove_then_close(BG_ID, PANE_PID)), by_remove, "a tmux · Background row of the same id is the same target");
    assert_eq!(target_of(&remove_then_close(BG_ID, 9999)), by_remove, "the pane does not change the target");
    assert_ne!(target_of(&remove(OTHER_BG_ID)), by_remove, "another id is another target");
    assert_ne!(target_of(&remove_then_close(OTHER_BG_ID, PANE_PID)), by_remove);
}

#[test]
fn ac110_7_the_target_of_closing_a_pane_is_its_tty_with_or_without_dev() {
    let bare = target_of(&close_pane("ttys012", TMUX_PID));
    assert!(bare.contains("ttys012"), "the tty: {bare:?}");
    assert_eq!(target_of(&close_pane("/dev/ttys012", TMUX_PID)), bare, "/dev/ or not is the same terminal");
    assert_eq!(target_of(&close_pane("ttys012", 7777)), bare, "the pid does not change the target (the same pane)");
    assert_ne!(target_of(&close_pane("ttys044", TMUX_PID)), bare, "another tty is another target");
    assert_ne!(target_of(&remove(BG_ID)), bare);
}

#[test]
fn ac110_7_a_refused_plan_has_no_target() {
    assert_eq!(end_target(&EndPlan::Refuse { text: "Running in iTerm \u{2014} it can't be ended here.".to_string() }), None);
}

// ===========================================================================
// 計画を 1 本ずつ動かす(run_end_plan_once)
// ===========================================================================

#[test]
fn ac110_7_a_free_target_runs_as_run_end_plan_and_is_freed_after() {
    for plan in [remove(BG_ID), remove_then_close(BG_ID, PANE_PID), close_pane("ttys012", TMUX_PID)] {
        let targets = EndingTargets::default();
        let (once, plain) = (Recorder::new(), Recorder::new());
        assert_eq!(run_end_plan_once(&plan, &targets, &once), run_end_plan(&plan, &plain), "{plan:?}: the same answer");
        assert_eq!(once.calls(), plain.calls(), "{plan:?}: the same calls in the same order");
        assert!(!targets.is_ending(&target_of(&plan)), "{plan:?}: freed after it ended");
    }
}

#[test]
fn ac110_7_a_target_being_ended_runs_nothing_and_answers_the_in_progress_line() {
    let cases = [
        (remove(BG_ID), remove(BG_ID)),
        (remove(BG_ID), remove_then_close(BG_ID, PANE_PID)),
        (remove_then_close(BG_ID, PANE_PID), remove(BG_ID)),
        (close_pane("ttys012", TMUX_PID), close_pane("ttys012", TMUX_PID)),
        (close_pane("ttys012", TMUX_PID), close_pane("/dev/ttys012", TMUX_PID)),
    ];
    for (held, pressed) in cases {
        let targets = EndingTargets::default();
        let guard = targets.begin(&target_of(&held)).expect("test setup: the first end holds its target");
        let rec = Recorder::new();
        assert_eq!(run_end_plan_once(&pressed, &targets, &rec), in_progress(), "{held:?} being ended, {pressed:?} pressed");
        assert!(rec.calls().is_empty(), "{pressed:?}: nothing is called (no check, no claude rm, no kill-pane): {:?}", rec.calls());
        assert!(targets.is_ending(&target_of(&held)), "the first end still holds its target");
        drop(guard);
        // 1 本目が終わったら、同じ行をもう一度終わらせられる
        let rec = Recorder::new();
        assert_ne!(run_end_plan_once(&pressed, &targets, &rec), in_progress(), "{pressed:?}: runs once freed");
        assert!(!rec.calls().is_empty(), "{pressed:?}: runs once freed");
    }
}

#[test]
fn ac110_7_other_targets_run_while_one_is_being_ended() {
    let targets = EndingTargets::default();
    let _held = targets.begin(&target_of(&remove(BG_ID))).expect("test setup");
    let rec = Recorder::new();
    assert_eq!(run_end_plan_once(&remove(OTHER_BG_ID), &targets, &rec), AgentEndAnswer::Ended);
    assert_eq!(run_end_plan_once(&close_pane("ttys012", TMUX_PID), &targets, &rec), AgentEndAnswer::Ended);
    assert_eq!(rec.calls(), s(&["rm b7e2c901", "tty-of 5101", "kill-pane tty ttys012"]));
}

#[test]
fn ac110_7_a_refused_plan_takes_nothing_and_answers_its_own_line() {
    let targets = EndingTargets::default();
    let _held = targets.begin(&target_of(&remove(BG_ID))).expect("test setup: something else is being ended");
    let text = "Running in iTerm \u{2014} it can't be ended here.".to_string();
    let rec = Recorder::new();
    assert_eq!(run_end_plan_once(&EndPlan::Refuse { text: text.clone() }, &targets, &rec), AgentEndAnswer::Notice { text });
    assert!(rec.calls().is_empty());
}

#[test]
fn ac110_7_a_target_is_freed_after_a_failure() {
    let targets = EndingTargets::default();
    let mut refusing = Recorder::new();
    refusing.rm = Err("Error: worktree has unpushed commits".to_string());
    assert_eq!(
        run_end_plan_once(&remove(BG_ID), &targets, &refusing),
        AgentEndAnswer::Notice { text: "Error: worktree has unpushed commits".to_string() }
    );
    assert!(!targets.is_ending(&target_of(&remove(BG_ID))), "freed after claude rm refused");
    let rec = Recorder::new();
    assert_eq!(run_end_plan_once(&remove(BG_ID), &targets, &rec), AgentEndAnswer::Ended, "it can be ended again");
    assert_eq!(rec.calls(), s(&["rm 425a3d69"]));
}

/// claude rm の中で panic する実行役。
struct Panicky;

impl EndRunner for Panicky {
    fn claude_rm(&self, _id: &str) -> Result<(), String> {
        panic!("test: claude rm panics");
    }
    fn kill_pane_of_tty(&self, _tty: &str) -> Result<bool, String> {
        panic!("test: kill-pane panics");
    }
    fn kill_pane_of_pid(&self, _pane_pid: i32) -> Result<bool, String> {
        panic!("test: kill-pane panics");
    }
    fn tty_of_pid(&self, _pid: i32) -> Option<String> {
        Some("ttys012".to_string())
    }
    fn pane_runs_attach(&self, _pane_pid: i32, _id: &str) -> bool {
        true
    }
}

#[test]
fn ac110_7_a_target_is_freed_after_a_panic() {
    for plan in [remove(BG_ID), close_pane("ttys012", TMUX_PID)] {
        let targets = EndingTargets::default();
        let shared = targets.clone();
        let moved = plan.clone();
        let panicked = std::thread::spawn(move || run_end_plan_once(&moved, &shared, &Panicky)).join();
        assert!(panicked.is_err(), "test setup: {plan:?} panicked");
        assert!(!targets.is_ending(&target_of(&plan)), "{plan:?}: the unwinding freed its target");
        let rec = Recorder::new();
        assert_ne!(run_end_plan_once(&plan, &targets, &rec), in_progress(), "{plan:?}: it can be ended again");
    }
}

// ===========================================================================
// 並んだ 2 本(/verify の cross-window-ending-press)
// ===========================================================================

// パネルで Background の行を終わらせている途中(claude rm の中)に、Agents の窓から同じ行(同じ id)を End Session する。
#[test]
fn ac110_7_two_windows_ending_the_same_background_run_claude_rm_once() {
    let targets = EndingTargets::default();
    let ended = Arc::new(Mutex::new(Vec::new()));
    let (first_answer, (held, second, tmux_background)) = while_one_is_ending(&targets, &remove(BG_ID), &ended, |targets| {
        let held = targets.is_ending(&target_of(&remove(BG_ID)));
        // Agents の窓の Background の行
        let second = Recorder::new();
        let second_answer = run_end_plan_once(&remove(BG_ID), &targets, &second);
        // 別の文書の窓のパネルでは tmux · Background の行に見えている(同じ id)
        let as_tmux_background = Recorder::new();
        let tmux_background_answer = run_end_plan_once(&remove_then_close(BG_ID, PANE_PID), &targets, &as_tmux_background);
        (held, (second_answer, second.calls()), (tmux_background_answer, as_tmux_background.calls()))
    });
    assert!(held, "the first end holds the id while claude rm runs");
    assert_eq!(second, (in_progress(), Vec::new()), "the Agents window's press calls nothing");
    assert_eq!(tmux_background, (in_progress(), Vec::new()), "the other window's press calls nothing (no check, no claude rm, no kill-pane)");
    assert_eq!(first_answer, AgentEndAnswer::Ended);
    assert_eq!(*ended.lock().unwrap(), s(&["rm 425a3d69"]), "claude rm ran once for that id");
    assert!(!targets.is_ending(&target_of(&remove(BG_ID))), "freed after the first end answered");
}

// tmux の行のペインを閉じている途中に、もう一方の窓から同じペイン(`/dev/` の付いた tty でも)を閉じる。
#[test]
fn ac110_7_two_windows_closing_the_same_pane_run_kill_pane_once() {
    let targets = EndingTargets::default();
    let ended = Arc::new(Mutex::new(Vec::new()));
    let (first_answer, second) = while_one_is_ending(&targets, &close_pane("ttys012", TMUX_PID), &ended, |targets| {
        let rec = Recorder::new();
        (run_end_plan_once(&close_pane("/dev/ttys012", TMUX_PID), &targets, &rec), rec.calls())
    });
    assert_eq!(second, (in_progress(), Vec::new()), "no tty check, no kill-pane");
    assert_eq!(first_answer, AgentEndAnswer::Ended);
    assert_eq!(*ended.lock().unwrap(), s(&["kill-pane tty ttys012"]));
}

// 違う的は並んで走る(錠を `run_end_plan` のあいだ持たない。持っていると while_one_is_ending が待たされたと赤にする)。
#[test]
fn ac110_7_another_background_ends_while_one_is_in_claude_rm() {
    let targets = EndingTargets::default();
    let ended = Arc::new(Mutex::new(Vec::new()));
    let (first_answer, other) = while_one_is_ending(&targets, &remove(BG_ID), &ended, |targets| {
        let rec = Recorder::new();
        (run_end_plan_once(&remove(OTHER_BG_ID), &targets, &rec), rec.calls())
    });
    assert_eq!(other, (AgentEndAnswer::Ended, s(&["rm b7e2c901"])), "another background is removed meanwhile");
    assert_eq!(first_answer, AgentEndAnswer::Ended);
    assert_eq!(*ended.lock().unwrap(), s(&["rm 425a3d69"]));
}

// ===========================================================================
// 配線(走査): command・lib.rs
// ===========================================================================

#[test]
fn ac110_7_the_command_runs_the_plan_once_per_target_on_its_blocking_thread() {
    let code = code_of(COMMAND_FILE);
    assert!(!code.is_empty(), "{COMMAND_FILE} exists");
    let params = squash(&command_params(&code, COMMAND));
    let body = fn_body(&code, COMMAND);
    assert!(
        params.contains("State<'_,EndingTargets>") || squash(&body).contains("state::<EndingTargets>()"),
        "{COMMAND} reaches the one managed EndingTargets: {params}"
    );
    let plan = body.find("end_plan_for_key(").unwrap_or_else(|| panic!("{COMMAND} plans by the key: {body}"));
    let refuse = body.find("EndPlan::Refuse").unwrap_or_else(|| panic!("{COMMAND} answers a refused plan first: {body}"));
    let once = body.find("run_end_plan_once(").unwrap_or_else(|| panic!("{COMMAND} runs the plan through run_end_plan_once: {body}"));
    assert!(plan < refuse && refuse < once, "the plan is decided (and a refusal answered) before a target is taken");
    assert!(!body.contains("run_end_plan("), "{COMMAND} does not run a plan without taking its target: {body}");
    let blocking = body[..once].rfind("blocking(").unwrap_or_else(|| panic!("run_end_plan_once runs inside blocking(: {body}"));
    let blocking_close = matching_close(&body, blocking + "blocking".len());
    assert!(once < blocking_close, "run_end_plan_once is called inside the blocking closure (taken and freed on that thread)");
    let wake = body[once..].find(".wake(");
    let publish = body[once..].find("publish(");
    assert!(wake.is_some() && publish.is_some(), "after it, the list is read again and sent (契約3・7)");
}

#[test]
fn ac110_7_lib_manages_one_ending_targets_for_both_windows() {
    let lib = squash(&code_of("src/lib.rs"));
    let mut managed = Vec::new();
    let mut from = 0;
    while let Some(rel) = lib[from..].find(".manage(") {
        let open = from + rel + ".manage".len();
        let close = matching_close(&lib, open);
        managed.push(lib[open + 1..close].to_string());
        from = close;
    }
    let ending: Vec<&String> = managed.iter().filter(|m| m.contains("EndingTargets")).collect();
    assert_eq!(ending.len(), 1, "lib.rs manages EndingTargets once: {managed:?}");
    let allowed: BTreeSet<&str> = [
        "agent_panel::end::EndingTargets::default()",
        "crate::agent_panel::end::EndingTargets::default()",
        "EndingTargets::default()",
    ]
    .into_iter()
    .collect();
    assert!(allowed.contains(ending[0].as_str()), "an empty set at the start: {}", ending[0]);
}
