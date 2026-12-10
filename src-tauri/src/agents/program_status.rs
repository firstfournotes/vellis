//! The OSC 7501 records of one terminal, as a document window reports them
//! (requirements.md #94 契約3・6).
//!
//! The frontend reads the escape sequence (`src/lib/agents/program-status.ts`)
//! and keeps the table of records for its terminal; on every change it sends
//! the whole table here (`agents_report_records`). Rust only applies the
//! lifetime rule that needs the PTY: when the foreground process is the shell
//! again, the `working` / `blocked` records go.

use serde::{Deserialize, Serialize};

/// `state=` of a record (`clear` never becomes a record).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RecordState {
    Idle,
    Working,
    Done,
    Blocked,
    Error,
}

/// `kind=` of a `blocked` record.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BlockedKind {
    Permission,
    Question,
    Auth,
}

/// One record: the root (`id` = `None`) or a child such as a subagent.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ProgramStatusRecord {
    /// `None` = the root record.
    pub id: Option<String>,
    pub state: RecordState,
    pub kind: Option<BlockedKind>,
    pub progress: Option<u8>,
    pub app: Option<String>,
    pub title: Option<String>,
    pub msg: Option<String>,
    /// When the record last changed (Unix ms, the frontend's clock).
    pub changed_at_ms: u64,
}

/// Whether the record is one that the shell's return removes.
fn is_transient(state: &RecordState) -> bool {
    matches!(state, RecordState::Working | RecordState::Blocked)
}

/// The lifetime of 契約3: drop the `working` / `blocked` records and keep
/// `idle` / `done` / `error` (root and children alike).
pub fn prune_transient_records(records: &mut Vec<ProgramStatusRecord>) {
    records.retain(|r| !is_transient(&r.state));
}

/// 契約6: how many child records (with an `id`) are `working` / `blocked`.
pub fn active_child_count(records: &[ProgramStatusRecord]) -> usize {
    records
        .iter()
        .filter(|r| r.id.is_some() && is_transient(&r.state))
        .count()
}

/// The root record (`id` = `None`), if there is one.
pub fn root_record(records: &[ProgramStatusRecord]) -> Option<&ProgramStatusRecord> {
    records.iter().find(|r| r.id.is_none())
}
