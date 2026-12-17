//! 要件104 ステージ1 見直し 4 回目(2026-12-14 loop-item が直すと決めた指摘)の受け入れテスト — 読み手を待つ猶予の名前と値。
//! 振る舞いは acceptance_req104_pipe_hold.rs。docs/requirements/req-104.md 契約3 の 1・AC-104-3 の続き。
//!
//! ## 実装への約束(決めた直し方= loop-item 2026-12-14)
//! ```text
//! src-tauri/src/agents/claude_cli.rs
//!   pub const PIPE_DRAIN_GRACE: Duration = Duration::from_secs(1);
//!   // 子が期限の内に終わったあと、pipe の読み手を待つ固定の猶予(全体の期限の残りではない)
//! ```
//! `cost.rs` の `COST_WAIT_LIMIT`(= COST_COMMAND_TIMEOUT + 2 × AGENTS_COMMAND_TIMEOUT + 5 秒 = 35 秒)は変えない
//! (式と値は acceptance_req104_cost_wait.rs が固定している)。
//!
//! ## 赤の源
//! `claude_cli::PIPE_DRAIN_GRACE` が無いので、このバイナリはコンパイルで赤(未実装)。
//!
//! ## 判断の記録(test-writer 2026-12-14)
//! - 猶予を足しても、待つ側の上限 `COST_WAIT_LIMIT` が走る側の最も長い 1 回(ログインシェルの PATH を 2 回= -ilc と -lc、
//!   それぞれ上限+猶予。そのあと `/cost` を上限+猶予)より長いことを見る(見直し 2 回目の「待つ上限を走る全体より長く」の続き)。
//!   式は変えず、収まることだけを見る

use std::time::Duration;

use vellis_lib::agents::claude_cli::PIPE_DRAIN_GRACE;
use vellis_lib::agents::cost::{COST_COMMAND_TIMEOUT, COST_WAIT_LIMIT};
use vellis_lib::agents::AGENTS_COMMAND_TIMEOUT;

#[test]
fn ac104_3_the_pipe_drain_grace_is_one_second() {
    assert_eq!(PIPE_DRAIN_GRACE, Duration::from_secs(1));
    assert!(PIPE_DRAIN_GRACE < AGENTS_COMMAND_TIMEOUT, "a short grace, shorter than any limit of a run");
}

#[test]
fn ac104_3_the_wait_limit_still_outlasts_the_longest_run_with_the_grace() {
    let longest_run = 2 * (AGENTS_COMMAND_TIMEOUT + PIPE_DRAIN_GRACE) + COST_COMMAND_TIMEOUT + PIPE_DRAIN_GRACE;
    assert!(
        COST_WAIT_LIMIT > longest_run,
        "a waiting call outlasts the run it waits for, graces included: {COST_WAIT_LIMIT:?} vs {longest_run:?}"
    );
    assert_eq!(COST_WAIT_LIMIT, Duration::from_secs(35), "COST_WAIT_LIMIT is not changed (20 + 2 × 5 + 5)");
}
