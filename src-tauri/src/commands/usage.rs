//! The commands of the plan's limits and the Usage window (requirements.md
//! #104).
//!
//! - `agents_open_usage`: the Agents window's bars open the Usage window.
//! - `usage_limits`: the sources of the bars (the relay's week and
//!   `/cost`), for the Agents window and the Usage window. With a trigger
//!   it runs `/cost` first when [`CostState::begin`] says so (never while
//!   the calling window is hidden, never two at once), off the async
//!   runtime's threads, and waits for it. A call that comes while another
//!   window's run is going waits for that run's end (up to
//!   [`COST_WAIT_LIMIT`]), so no window is left with `fetching: true`.
//! - `usage_report`: the Usage window's totals, read from the session
//!   records while the window is shown. With `remote` (`cached` / `fetch` /
//!   `refresh`) it also reads the same numbers on the hosts of
//!   `agents.remoteHosts` (追補a の A7), kept in memory by host and period.
//!
//! The gate ([`super::gate`]) lets each window call only its own; the bodies
//! check the caller again.

use std::sync::{Arc, Mutex, MutexGuard};

use tauri::{AppHandle, Manager, State, Window};

use crate::agents::claude_cli::{run_cost_json, AgentsFailure};
use crate::agents::cost::{
    check_cost_json, cost_failure_message, limits_snapshot, CostFailure, CostTrigger, SharedCostState, UsageLimits,
    COST_COMMAND_TIMEOUT, COST_WAIT_LIMIT,
};
use crate::agents::remote::{configured_hosts, RemoteFailure};
use crate::agents::usage_log::UsageLogReader;
use crate::agents::usage_remote::{read_remotes, RemoteMode, RemoteUsageCache};
#[cfg(feature = "provider-ssh")]
use crate::agents::usage_remote::REMOTE_USAGE_RUN_TIMEOUT;
use crate::agents::usage_report::{
    aggregate_with_remotes, period_start_ms, EnvironmentFilter, ProviderFilter, UsagePeriod, UsageQuery, UsageReport,
};
use crate::agents::usage_window::show_usage_window;
use crate::agents::{is_agents_window, is_usage_window, now_ms, AgentsState};

/// `/cost`, the records' numbers and the hosts' numbers, in memory for the
/// whole app (`.manage(UsageCommandState::default())`).
#[derive(Default)]
pub struct UsageCommandState {
    cost: Arc<SharedCostState>,
    logs: Arc<Mutex<UsageLogReader>>,
    remotes: Arc<Mutex<RemoteUsageCache>>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Run blocking work off the async runtime's threads.
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())
}

/// The home folder (`/cost` runs there; the records are under it).
fn home() -> Result<std::path::PathBuf, String> {
    dirs::home_dir().ok_or_else(|| "There is no home folder.".to_string())
}

/// This Mac's offset from UTC now (seconds).
fn utc_offset_secs() -> i32 {
    chrono::Local::now().offset().local_minus_utc()
}

/// The bars of the Agents window open the Usage window (requirements.md #104
/// 追補a の A3): shown in front when there is one, else created.
#[tauri::command]
pub async fn agents_open_usage(window: Window, app: AppHandle) -> Result<(), String> {
    let label = window.label();
    if !is_agents_window(label) {
        return Err(format!("the window '{label}' is not the Agents window"));
    }
    show_usage_window(&app).map_err(|e| e.to_string())
}

/// The sources of the bars (契約1 の 1a・契約4). `trigger` = what asks for
/// `/cost` (契約3 の 2); `None` answers what is kept without running it.
#[tauri::command]
pub async fn usage_limits(
    trigger: Option<CostTrigger>,
    window: Window,
    app: AppHandle,
    state: State<'_, UsageCommandState>,
) -> Result<UsageLimits, String> {
    let label = window.label();
    if !(is_agents_window(label) || is_usage_window(label)) {
        return Err(format!("the window '{label}' shows no usage"));
    }
    if let Some(trigger) = trigger {
        let visible = window.is_visible().unwrap_or(false);
        let run = state.cost.begin(trigger, visible, now_ms());
        if run {
            let app = app.clone();
            let outcome = blocking(move || -> Result<String, String> {
                // Where `claude` is: 要件94's way (the login shell's PATH).
                let (program, searched) = app.state::<AgentsState>().claude_lookup();
                let failed = |failure: CostFailure| cost_failure_message(&failure, &searched);
                let Some(program) = program else {
                    return Err(failed(CostFailure::Run(AgentsFailure::NotFound)));
                };
                let home = home()?;
                let stdout = run_cost_json(&program, &home, COST_COMMAND_TIMEOUT, Some(searched.as_str()))
                    .map_err(|e| failed(CostFailure::Run(e)))?;
                check_cost_json(&stdout).map_err(failed)
            })
            .await
            .and_then(|outcome| outcome);
            state.cost.finish(outcome, now_ms());
        }
    }
    let shared = state.cost.clone();
    blocking(move || {
        let cost = shared.wait_while_fetching(COST_WAIT_LIMIT);
        app.state::<AgentsState>().with_usage(|usage| limits_snapshot(usage, &cost))
    })
    .await
}

/// One run of the usage command on `host` over the connection the Agents
/// window shares (要件5・94), cut off after `REMOTE_USAGE_RUN_TIMEOUT`.
/// `read_remotes` calls it on threads of its own, so it waits here.
#[cfg(feature = "provider-ssh")]
fn run_usage_command(host: &str, command: &str) -> Result<String, RemoteFailure> {
    let pool = crate::agents::remote::shared_exec_pool();
    tauri::async_runtime::block_on(crate::agents::remote::run_fixed_command_within(
        &pool,
        host,
        command,
        REMOTE_USAGE_RUN_TIMEOUT,
    ))
}

#[cfg(not(feature = "provider-ssh"))]
fn run_usage_command(_host: &str, _command: &str) -> Result<String, RemoteFailure> {
    Err(RemoteFailure::Unreachable("this build has no ssh".to_string()))
}

/// The Usage window's totals (追補a の A4・A5・A7): the records read (what has
/// not changed comes from memory) and summed for the period, providers and
/// machines chosen, in this Mac's time zone. `remote` (none = `cached`) says
/// whether the hosts are read now or what is kept of them is used.
#[tauri::command]
pub async fn usage_report(
    period: UsagePeriod,
    provider: ProviderFilter,
    environment: EnvironmentFilter,
    remote: Option<RemoteMode>,
    window: Window,
    state: State<'_, UsageCommandState>,
) -> Result<UsageReport, String> {
    let label = window.label();
    if !is_usage_window(label) {
        return Err(format!("the window '{label}' is not the Usage window"));
    }
    if !window.is_visible().unwrap_or(false) {
        return Err("The Usage window is not shown.".to_string());
    }
    let home = home()?;
    let now = now_ms();
    let offset = utc_offset_secs();
    let since = period_start_ms(period, now, offset);
    let logs = state.logs.clone();
    let remotes = state.remotes.clone();
    let mode = remote.unwrap_or_default();
    let query = UsageQuery { period, provider, environment };
    blocking(move || -> Result<UsageReport, String> {
        let hosts = read_remotes(
            &remotes,
            &configured_hosts(),
            &query.environment,
            period,
            mode,
            now,
            offset,
            run_usage_command,
        )?;
        // One host alone: this Mac's records are not needed.
        let local = if query.environment.includes_local() { lock(&logs).scan(&home, since) } else { Vec::new() };
        Ok(aggregate_with_remotes(&local, &hosts, &query, now, offset))
    })
    .await?
}
