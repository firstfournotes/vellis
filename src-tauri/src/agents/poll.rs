//! When `claude agents --json` runs again (requirements.md #94 契約3・10・11).

use std::time::Duration;

use super::{
    POLL_INTERVAL_HIDDEN, POLL_INTERVAL_SHOWN, REMOTE_POLL_INTERVAL_HIDDEN, REMOTE_POLL_INTERVAL_SHOWN,
};

/// What the decision looks at.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PollContext {
    pub agents_window_shown: bool,
    pub document_windows: usize,
    pub claude_found: bool,
    /// The previous run has not finished.
    pub in_flight: bool,
}

/// What to do next.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PollDecision {
    /// Run now; the next run comes after `interval`.
    Run { interval: Duration },
    /// The previous run is still going: do not start, look again after
    /// `interval`.
    Wait { interval: Duration },
    /// Stop running.
    Stop,
}

/// No document window or no `claude` → `Stop`; a run in flight → `Wait`;
/// otherwise `Run`, every 2 s while the Agents window is shown and every 5 s
/// while it is hidden.
pub fn poll_decision(ctx: &PollContext) -> PollDecision {
    let PollContext { agents_window_shown, document_windows, claude_found, in_flight } = *ctx;
    if document_windows == 0 || !claude_found {
        return PollDecision::Stop;
    }
    let interval = if agents_window_shown {
        POLL_INTERVAL_SHOWN
    } else {
        POLL_INTERVAL_HIDDEN
    };
    if in_flight {
        PollDecision::Wait { interval }
    } else {
        PollDecision::Run { interval }
    }
}

/// requirements.md #102 契約3 の 2: the list is read as often as for a shown
/// Agents window while the Agents panel is shown in any document window too
/// (the caller puts this into [`PollContext::agents_window_shown`]).
pub fn shown_for_polling(agents_window_shown: bool, panel_shown: bool) -> bool {
    agents_window_shown || panel_shown
}

/// 契約11: after stopping because `claude` was not found, look for it again
/// only when the Agents window has just been shown.
pub fn should_search_again(stopped_as_not_found: bool, agents_window_just_shown: bool) -> bool {
    stopped_as_not_found && agents_window_just_shown
}

/// What the decision for one remote host looks at (契約15 (s3)).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RemotePollContext {
    pub agents_window_shown: bool,
    pub document_windows: usize,
    /// The previous run on this host has not finished.
    pub in_flight: bool,
}

/// No document window → `Stop`; a run on this host in flight → `Wait`;
/// otherwise `Run`, every 10 s while the Agents window is shown and every
/// 60 s while it is hidden. Whether the host has a `claude` is not asked
/// here: each run's output says so.
pub fn remote_poll_decision(ctx: &RemotePollContext) -> PollDecision {
    let RemotePollContext { agents_window_shown, document_windows, in_flight } = *ctx;
    if document_windows == 0 {
        return PollDecision::Stop;
    }
    let interval = if agents_window_shown {
        REMOTE_POLL_INTERVAL_SHOWN
    } else {
        REMOTE_POLL_INTERVAL_HIDDEN
    };
    if in_flight {
        PollDecision::Wait { interval }
    } else {
        PollDecision::Run { interval }
    }
}
