//! The plan's usage, as the status line relay sends it (requirements.md #94
//! 契約8・9・12).
//!
//! The relay takes the agreed fields only ([`extract_status_line`]); the
//! receiving side checks their types and ranges ([`sanitize`]) and keeps the
//! latest values in memory ([`UsageState`]). Nothing here touches a file.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// The longest string accepted (in characters).
pub const MAX_TEXT_LEN: usize = 200;

/// One rate-limit window (`rate_limits.five_hour` / `.seven_day`).
#[derive(Clone, Debug, PartialEq, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct RateWindow {
    pub used_percentage: Option<f64>,
    /// Unix seconds.
    pub resets_at: Option<u64>,
}

/// What the relay sends: the agreed fields of the status line JSON only.
#[derive(Clone, Debug, PartialEq, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct AgentStatusReport {
    pub session_id: Option<String>,
    /// `model.display_name`
    pub model: Option<String>,
    /// `context_window.used_percentage`
    pub context_used_percentage: Option<f64>,
    /// `cost.total_cost_usd`
    pub cost_usd: Option<f64>,
    /// `rate_limits.five_hour`
    pub five_hour: Option<RateWindow>,
    /// `rate_limits.seven_day`
    pub seven_day: Option<RateWindow>,
}

fn at<'a>(value: &'a Value, path: &[&str]) -> Option<&'a Value> {
    path.iter().try_fold(value, |v, key| v.get(key))
}

fn rate_window(value: &Value, key: &str) -> Option<RateWindow> {
    let window = at(value, &["rate_limits", key])?;
    if !window.is_object() {
        return None;
    }
    Some(RateWindow {
        used_percentage: window.get("used_percentage").and_then(Value::as_f64),
        resets_at: window.get("resets_at").and_then(Value::as_u64),
    })
}

/// The relay's side: Claude Code's status line JSON → the agreed fields
/// (absent ones are `None`). Not a JSON object → `Err`.
pub fn extract_status_line(json: &str) -> Result<AgentStatusReport, String> {
    let value: Value = serde_json::from_str(json).map_err(|e| format!("not JSON: {e}"))?;
    if !value.is_object() {
        return Err("expected a JSON object".to_string());
    }
    Ok(AgentStatusReport {
        session_id: value.get("session_id").and_then(Value::as_str).map(str::to_string),
        model: at(&value, &["model", "display_name"]).and_then(Value::as_str).map(str::to_string),
        context_used_percentage: at(&value, &["context_window", "used_percentage"]).and_then(Value::as_f64),
        cost_usd: at(&value, &["cost", "total_cost_usd"]).and_then(Value::as_f64),
        five_hour: rate_window(&value, "five_hour"),
        seven_day: rate_window(&value, "seven_day"),
    })
}

fn percentage(value: Option<f64>) -> Option<f64> {
    value.filter(|v| v.is_finite() && (0.0..=100.0).contains(v))
}

fn cost(value: Option<f64>) -> Option<f64> {
    value.filter(|v| v.is_finite() && *v >= 0.0)
}

fn short_text(value: Option<String>) -> Option<String> {
    value.filter(|s| s.chars().count() <= MAX_TEXT_LEN && !s.chars().any(char::is_control))
}

/// The receiving side (契約12): a percentage outside 0–100 or NaN, a negative
/// or NaN cost, a string over [`MAX_TEXT_LEN`] characters or with control
/// characters → `None`. (`resets_at` is a `u64`: serde already refused
/// anything but a number.)
pub fn sanitize(report: AgentStatusReport) -> AgentStatusReport {
    let window = |w: Option<RateWindow>| {
        w.map(|w| RateWindow { used_percentage: percentage(w.used_percentage), resets_at: w.resets_at })
    };
    AgentStatusReport {
        session_id: short_text(report.session_id),
        model: short_text(report.model),
        context_used_percentage: percentage(report.context_used_percentage),
        cost_usd: cost(report.cost_usd),
        five_hour: window(report.five_hour),
        seven_day: window(report.seven_day),
    }
}

/// The latest values of one Claude Code session.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct SessionUsage {
    pub model: Option<String>,
    pub context_used_percentage: Option<f64>,
    pub cost_usd: Option<f64>,
    pub received_at_ms: u64,
}

/// What the relay has told, in memory only (lost on restart).
#[derive(Clone, Debug, PartialEq, Default, Serialize)]
pub struct UsageState {
    /// Something came from the relay at least once.
    pub connected: bool,
    pub five_hour: Option<RateWindow>,
    pub seven_day: Option<RateWindow>,
    /// When `seven_day` last came (Unix ms; requirements.md #104 契約1 の
    /// 1a: the newer of it and `/cost` draws the all-models bar). Not sent
    /// with the agents list (`usage_limits` returns it).
    #[serde(skip_serializing)]
    pub seven_day_received_at_ms: Option<u64>,
    /// Keyed by `session_id`.
    pub by_session: HashMap<String, SessionUsage>,
}

impl UsageState {
    /// Take in a sanitized report. A rate-limit window is replaced only when
    /// the report carries it.
    pub fn receive(&mut self, report: AgentStatusReport, now_ms: u64) {
        self.connected = true;
        if let Some(window) = report.five_hour {
            self.five_hour = Some(window);
        }
        if let Some(window) = report.seven_day {
            self.seven_day = Some(window);
            self.seven_day_received_at_ms = Some(now_ms);
        }
        if let Some(session_id) = report.session_id {
            self.by_session.insert(
                session_id,
                SessionUsage {
                    model: report.model,
                    context_used_percentage: report.context_used_percentage,
                    cost_usd: report.cost_usd,
                    received_at_ms: now_ms,
                },
            );
        }
    }

    /// The sum of the costs of the running sessions `session_ids`; `None`
    /// when none of them has one.
    pub fn estimated_cost_total<'a>(&self, session_ids: impl Iterator<Item = &'a str>) -> Option<f64> {
        let mut seen = std::collections::HashSet::new();
        let costs: Vec<f64> = session_ids
            .filter(|id| seen.insert(*id))
            .filter_map(|id| self.by_session.get(id).and_then(|u| u.cost_usd))
            .collect();
        (!costs.is_empty()).then(|| costs.iter().sum())
    }
}
