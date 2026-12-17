//! 要件110 ステージ1 仕上げ 4 回目(/code-review の指摘)の受け入れテスト — Rust の側。
//! tmux が無いときに、`tmux: <名前> · Background` の行(`RemoveBackgroundThenClosePane`)を終わらせると、今は `claude rm` で
//! Background のセッション(と worktree)を消してから、ペインを閉じるところで「tmux is not installed.」になる(セッションは消えたのに
//! ペインは残り、1 行の知らせも実際と食い違う)。docs/requirements/req-110.md 契約5(消せたらペインを閉じる。消せなかったらペインも閉じない)
//! と契約7(tmux が無いときは 1 行で知らせる)に合わせ、ペインを閉じる計画(`ClosePane`・`RemoveBackgroundThenClosePane`)は、tmux が
//! 無ければ**何も消さず何も閉じずに** `Notice { TMUX_NOT_INSTALLED_MESSAGE }` を返す。`RemoveBackground`(tmux を使わない)は今までどおり。
//!
//! ## 実装への契約(test-writer 2026-12-14 仕上げ 4 回目。オーケストレーターの推奨の形。implementer はこれに従う)
//!
//! ### `src-tauri/src/agent_panel/end.rs`
//! ```ignore
//! pub trait EndRunner {
//!     // …今までの 5 つ…
//!     /// tmux を使えるか(ペインを閉じられるか)。既定 true(今までの偽の実行役はそのまま通る)。
//!     fn has_tmux(&self) -> bool { true }
//! }
//! impl EndRunner for LocalEndRunner<'_> {
//!     fn has_tmux(&self) -> bool { self.tmux.is_some() }   // tmux が None → false
//!     // …
//! }
//! ```
//! - `run_end_plan`: 計画が `ClosePane` か `RemoveBackgroundThenClosePane` で `!runner.has_tmux()` → `claude_rm`・`kill_pane_of_tty`・
//!   `kill_pane_of_pid` のどれも呼ばず `AgentEndAnswer::Notice { text: TMUX_NOT_INSTALLED_MESSAGE }`(推奨= 計画の最初に確かめる)
//! - `RemoveBackground` は `has_tmux` を見ない(tmux が無くても `claude_rm` を呼び、Ok なら `Ended`)
//! - `run_end_plan_once` も同じ答え(的は答えたあと外れる)
//!
//! ## 赤の源
//! `EndRunner::has_tmux` が無いので、このファイルの偽の実行役(`has_tmux` を上書きする)と `LocalEndRunner::has_tmux` の呼び出しが
//! コンパイルで赤(未実装)。`has_tmux` だけ足して `run_end_plan` を変えないと、ac110_5_* が `rm 425a3d69` の記録で赤。
//!
//! ## 判断の記録(test-writer 2026-12-14 仕上げ 4 回目)
//! 1. 試しやすい形として、`EndRunner` に既定の `has_tmux`(true)を足す形にした(オーケストレーターの推奨。今までの偽の実行役
//!    〔acceptance_req110a/c.rs〕は変えずにコンパイルが通る)
//! 2. 確かめの順(tmux の有無・ペインの `claude attach`・行の pid の tty のどれを先に見るか)は固定しない。偽の実行役は
//!    `pane_runs_attach` に true・`tty_of_pid` に行の tty を返すので、どの順でも答えは `TMUX_NOT_INSTALLED_MESSAGE` になる。固定するのは
//!    「消す・閉じるを呼ばない」と答えの 1 行だけ(読むだけの確かめ〔`attached?`・`tty-of`〕は呼んでもよい)
//! 3. 実際の `LocalEndRunner` で `run_end_plan` を通す確かめは足さない。tmux が無い `LocalEndRunner` は `pane_runs_attach` で実際の
//!    `claude attach` のプロセスを要し(acceptance_req110a.rs の試験用の tmux と偽の attach が要る)、`has_tmux` が `self.tmux.is_some()`
//!    であることと、偽の実行役での `run_end_plan` の動きの 2 つで足りるため
//! 4. 今までのテスト(acceptance_req110a.rs の ac110_7_without_tmux_or_claude_the_answer_is_one_line ほか)は変えない。新しい動きと
//!    食い違わない(tmux が無い `ClosePane` → 同じ 1 行・claude も tmux も無い `RemoveBackground` → CLAUDE_NOT_FOUND_MESSAGE のまま)

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use vellis_lib::agent_panel::end::{run_end_plan, run_end_plan_once, AgentEndAnswer, EndPlan, EndRunner, EndingTargets, LocalEndRunner};
use vellis_lib::tmux::{TmuxClient, TMUX_NOT_INSTALLED_MESSAGE};

/// Background のセッション(req-110.md の実例)・`claude attach` のペインの pid・tmux の行のエージェントの pid と tty。
const BG_ID: &str = "425a3d69";
const PANE_PID: i32 = 4201;
const TMUX_PID: i32 = 5101;
const TTY: &str = "ttys012";

fn s(items: &[&str]) -> Vec<String> {
    items.iter().map(|x| x.to_string()).collect()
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

fn no_tmux_notice() -> AgentEndAnswer {
    AgentEndAnswer::Notice { text: TMUX_NOT_INSTALLED_MESSAGE.to_string() }
}

/// 呼ばれた順に書き残す偽の実行役(acceptance_req110a/c.rs の Recorder と同じ記録の形)。`tmux` = `has_tmux` の答え。
/// 確かめ(`attached?`・`tty-of`)は通る答えを返す(どの順で見ても tmux の無いことだけが止める理由になる)。
struct Recorder {
    calls: Mutex<Vec<String>>,
    tmux: bool,
}

impl Recorder {
    fn new(tmux: bool) -> Self {
        Recorder { calls: Mutex::new(Vec::new()), tmux }
    }

    fn calls(&self) -> Vec<String> {
        self.calls.lock().unwrap().clone()
    }

    /// 消す・閉じる呼び出し(`rm`・`kill-pane`)だけ。
    fn ended(&self) -> Vec<String> {
        self.calls().into_iter().filter(|c| c.starts_with("rm ") || c.starts_with("kill-pane ")).collect()
    }
}

impl EndRunner for Recorder {
    fn claude_rm(&self, id: &str) -> Result<(), String> {
        self.calls.lock().unwrap().push(format!("rm {id}"));
        Ok(())
    }

    fn kill_pane_of_tty(&self, tty: &str) -> Result<bool, String> {
        self.calls.lock().unwrap().push(format!("kill-pane tty {tty}"));
        if self.tmux {
            Ok(true)
        } else {
            Err(TMUX_NOT_INSTALLED_MESSAGE.to_string())
        }
    }

    fn kill_pane_of_pid(&self, pane_pid: i32) -> Result<bool, String> {
        self.calls.lock().unwrap().push(format!("kill-pane pid {pane_pid}"));
        if self.tmux {
            Ok(true)
        } else {
            Err(TMUX_NOT_INSTALLED_MESSAGE.to_string())
        }
    }

    fn tty_of_pid(&self, pid: i32) -> Option<String> {
        self.calls.lock().unwrap().push(format!("tty-of {pid}"));
        Some(TTY.to_string())
    }

    fn pane_runs_attach(&self, pane_pid: i32, id: &str) -> bool {
        self.calls.lock().unwrap().push(format!("attached? {pane_pid} {id}"));
        true
    }

    fn has_tmux(&self) -> bool {
        self.tmux
    }
}

// ===========================================================================
// 契約5・7: tmux が無いと、ペインを閉じる計画は何も消さず何も閉じない
// ===========================================================================

// /code-review 4 回目の指摘: tmux · Background の行は、tmux が無ければ claude rm を呼ばない(セッションと worktree が消えたのに
// ペインが残る、を起こさない)。
#[test]
fn ac110_5_without_tmux_a_tmux_background_row_removes_nothing_and_closes_nothing() {
    let rec = Recorder::new(false);
    assert_eq!(run_end_plan(&remove_then_close(BG_ID, PANE_PID), &rec), no_tmux_notice(), "one line: tmux is not installed");
    assert_eq!(rec.ended(), Vec::<String>::new(), "no claude rm, no kill-pane: {:?}", rec.calls());
}

#[test]
fn ac110_7_without_tmux_a_tmux_row_closes_no_pane() {
    let rec = Recorder::new(false);
    assert_eq!(run_end_plan(&close_pane(TTY, TMUX_PID), &rec), no_tmux_notice());
    assert_eq!(rec.ended(), Vec::<String>::new(), "no kill-pane: {:?}", rec.calls());
}

// tmux を使わない Background の行(と claude agents のペインの行)は、tmux が無くても今までどおり claude rm だけ。
#[test]
fn ac110_4_without_tmux_a_background_row_is_still_removed() {
    let rec = Recorder::new(false);
    assert_eq!(run_end_plan(&remove(BG_ID), &rec), AgentEndAnswer::Ended);
    assert_eq!(rec.calls(), s(&["rm 425a3d69"]), "only claude rm: {:?}", rec.calls());
}

// 対照: tmux があれば今までどおり(消してから閉じる・閉じる)。
#[test]
fn ac110_5_with_tmux_the_background_is_removed_and_then_its_pane_closed() {
    let rec = Recorder::new(true);
    assert_eq!(run_end_plan(&remove_then_close(BG_ID, PANE_PID), &rec), AgentEndAnswer::Ended);
    assert_eq!(rec.ended(), s(&["rm 425a3d69", "kill-pane pid 4201"]));
    let rec = Recorder::new(true);
    assert_eq!(run_end_plan(&close_pane(TTY, TMUX_PID), &rec), AgentEndAnswer::Ended);
    assert_eq!(rec.ended(), s(&["kill-pane tty ttys012"]));
}

// 窓から動くのは run_end_plan_once(的の集まりを通す)。答えも呼び出しも同じで、的は答えたあと外れる。
#[test]
fn ac110_7_without_tmux_run_end_plan_once_answers_the_same_and_frees_its_target() {
    let targets = EndingTargets::default();
    for plan in [remove_then_close(BG_ID, PANE_PID), close_pane(TTY, TMUX_PID)] {
        let rec = Recorder::new(false);
        assert_eq!(run_end_plan_once(&plan, &targets, &rec), no_tmux_notice(), "{plan:?}");
        assert_eq!(rec.ended(), Vec::<String>::new(), "{plan:?}: nothing removed or closed: {:?}", rec.calls());
    }
    let rec = Recorder::new(false);
    assert_eq!(run_end_plan_once(&remove(BG_ID), &targets, &rec), AgentEndAnswer::Ended, "the target was freed after the notice");
    assert_eq!(rec.calls(), s(&["rm 425a3d69"]));
}

// ===========================================================================
// この Mac の実行役: tmux が None なら tmux は無い
// ===========================================================================

#[test]
fn ac110_7_the_local_runner_has_tmux_only_with_a_tmux_client() {
    let none = LocalEndRunner { tmux: None, claude: None, path_env: None, timeout: Duration::from_secs(5) };
    assert!(!none.has_tmux(), "tmux: None → no tmux");
    let claude = Path::new("/nonexistent/claude");
    let with_claude_only = LocalEndRunner { tmux: None, claude: Some(claude), path_env: None, timeout: Duration::from_secs(5) };
    assert!(!with_claude_only.has_tmux(), "claude alone is not tmux");
    // TmuxClient::new はプロセスを起こさない(作るだけ)
    let client = TmuxClient::new(PathBuf::from("/nonexistent/tmux"), Some(format!("req110d-{}", std::process::id())));
    let with_tmux = LocalEndRunner { tmux: Some(&client), claude: None, path_env: None, timeout: Duration::from_secs(5) };
    assert!(with_tmux.has_tmux(), "tmux: Some → tmux");
}
