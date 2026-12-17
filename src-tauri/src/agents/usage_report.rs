//! The Usage window's totals (requirements.md #104 追補a の A4): the
//! numbered lines of [`super::usage_log`] summed over a period, by provider,
//! by hour or day, and by model, with the estimated costs of
//! [`super::pricing`]. With the remote machines (A7) the rows of
//! [`super::usage_remote`] are summed the same way
//! ([`aggregate_with_remotes`]).
//!
//! Days are cut at midnight of this Mac's time zone (its offset from UTC is
//! passed in). `24h` is the 24 whole hours that end with the current one; `7d`
//! / `30d` / `90d` are that many days, today included.

use std::collections::{BTreeMap, HashMap, HashSet};

use serde::{Deserialize, Deserializer, Serialize, Serializer};

use super::pricing::{cache_savings_usd, cost_usd, normalize_model_name, price_of, ModelPrice, PRICES_AS_OF};
use super::usage_log::{Provider, TokenCounts, UsageEvent};
use super::usage_remote::{HostUsage, RemoteState, RemoteStatus};

const HOUR_MS: i64 = 3_600_000;
pub(super) const DAY_MS: i64 = 24 * HOUR_MS;

/// The period chosen.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum UsagePeriod {
    #[serde(rename = "24h")]
    Hours24,
    #[serde(rename = "7d")]
    Days7,
    #[serde(rename = "30d")]
    Days30,
    #[serde(rename = "90d")]
    Days90,
}

/// The providers chosen.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ProviderFilter {
    All,
    Claude,
    Codex,
}

/// The machines chosen: this Mac and the hosts of `agents.remoteHosts`
/// (`all`), this Mac (`local`), or one host (`ssh:<host>`). Written and read
/// as those strings.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum EnvironmentFilter {
    All,
    Local,
    Ssh(String),
}

impl EnvironmentFilter {
    /// Whether this Mac's numbers are in (`all`, `local`).
    pub fn includes_local(&self) -> bool {
        !matches!(self, EnvironmentFilter::Ssh(_))
    }

    /// Whether `host`'s numbers are in (`all`, or `ssh:<host>`).
    pub fn includes_host(&self, host: &str) -> bool {
        match self {
            EnvironmentFilter::All => true,
            EnvironmentFilter::Local => false,
            EnvironmentFilter::Ssh(one) => one == host,
        }
    }
}

impl Serialize for EnvironmentFilter {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            EnvironmentFilter::All => serializer.serialize_str("all"),
            EnvironmentFilter::Local => serializer.serialize_str("local"),
            EnvironmentFilter::Ssh(host) => serializer.serialize_str(&format!("ssh:{host}")),
        }
    }
}

impl<'de> Deserialize<'de> for EnvironmentFilter {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let text = String::deserialize(deserializer)?;
        match text.as_str() {
            "all" => Ok(EnvironmentFilter::All),
            "local" => Ok(EnvironmentFilter::Local),
            _ => match text.strip_prefix("ssh:") {
                Some(host) if !host.is_empty() && !host.chars().any(|c| c.is_whitespace() || c.is_control()) => {
                    Ok(EnvironmentFilter::Ssh(host.to_string()))
                }
                _ => Err(serde::de::Error::custom("the environment is all, local or ssh:<host>")),
            },
        }
    }
}

/// The length of one point of the series.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Bucket {
    Hour,
    Day,
}

/// What the Usage window asks for.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct UsageQuery {
    pub period: UsagePeriod,
    pub provider: ProviderFilter,
    pub environment: EnvironmentFilter,
}

/// The totals of the period.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct UsageTotal {
    /// Sessions with a numbered line in the period.
    pub sessions: u64,
    pub input: u64,
    pub cache_write: u64,
    pub cache_read: u64,
    pub output: u64,
    /// input + cache write + cache read + output.
    pub processed: u64,
    /// = cache read.
    pub cached_input: u64,
    /// = input + cache write.
    pub uncached_input: u64,
    /// Priced models only (USD, estimated).
    pub cost_usd: f64,
    /// Priced models only (USD, estimated).
    pub cache_savings_usd: f64,
}

/// One provider's part.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct ProviderTotal {
    pub provider: Provider,
    pub sessions: u64,
    pub processed: u64,
    /// Priced models only.
    pub cost_usd: f64,
    /// Some of its models have no price.
    pub unpriced: bool,
}

/// One hour or day, oldest first.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct SeriesPoint {
    pub start_ms: u64,
    pub processed: u64,
    /// Priced models only.
    pub cost_usd: f64,
}

/// One model (named without its date and bracketed suffix).
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct ModelTotal {
    pub model: String,
    pub provider: Provider,
    pub processed: u64,
    /// `None` when the model has no price (shown as `—`).
    pub cost_usd: Option<f64>,
}

/// What `usage_report` answers.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct UsageReport {
    pub period: UsagePeriod,
    pub provider: ProviderFilter,
    pub environment: EnvironmentFilter,
    pub start_ms: u64,
    pub end_ms: u64,
    pub bucket: Bucket,
    pub total: UsageTotal,
    pub providers: Vec<ProviderTotal>,
    pub series: Vec<SeriesPoint>,
    pub models: Vec<ModelTotal>,
    /// Some models in the period have no price ("Some models have no price").
    pub unpriced_models: bool,
    pub prices_as_of: &'static str,
    /// The hosts of the setting and what became of each (none for this
    /// Mac's numbers alone).
    pub remotes: Vec<RemoteStatus>,
}

/// The length of one point and how many there are (also the windows of
/// [`super::usage_remote::RemoteUsageSpec`]).
pub(super) fn buckets(period: UsagePeriod) -> (Bucket, i64, i64) {
    match period {
        UsagePeriod::Hours24 => (Bucket::Hour, HOUR_MS, 24),
        UsagePeriod::Days7 => (Bucket::Day, DAY_MS, 7),
        UsagePeriod::Days30 => (Bucket::Day, DAY_MS, 30),
        UsagePeriod::Days90 => (Bucket::Day, DAY_MS, 90),
    }
}

/// When the period starts (Unix ms): `24h` = the start of the current hour
/// less 23 hours; the others = midnight of the first of the N days ending
/// today, in the time zone `utc_offset_secs` from UTC.
pub fn period_start_ms(period: UsagePeriod, now_ms: u64, utc_offset_secs: i32) -> u64 {
    let offset = i64::from(utc_offset_secs) * 1000;
    let local = now_ms as i64 + offset;
    let (_, len, count) = buckets(period);
    let current = local.div_euclid(len) * len;
    (current - (count - 1) * len - offset).max(0) as u64
}

/// Whose session: this Mac's (`None`) or a host's, then the provider and
/// the id (the same id on two machines is two sessions).
type SessionKey<'a> = (Option<&'a str>, Provider, &'a str);

#[derive(Default)]
struct Part<'a> {
    sessions: HashSet<SessionKey<'a>>,
    tokens: TokenCounts,
    cost_usd: f64,
    cache_savings_usd: f64,
    unpriced: bool,
}

impl Part<'_> {
    fn add(&mut self, tokens: TokenCounts, cost: Option<(f64, f64)>) {
        self.tokens += tokens;
        match cost {
            Some((cost, savings)) => {
                self.cost_usd += cost;
                self.cache_savings_usd += savings;
            }
            None => self.unpriced = true,
        }
    }
}

/// The sums of one report while its lines are added.
struct Sums<'a> {
    bucket: Bucket,
    start: i64,
    len: i64,
    end_of_buckets: i64,
    providers: &'static [Provider],
    total: Part<'a>,
    by_provider: BTreeMap<Provider, Part<'a>>,
    series: Vec<(u64, f64)>,
    by_model: BTreeMap<(Provider, String), (u64, Option<f64>)>,
    /// Each model as recorded is named and priced once.
    known: HashMap<&'a str, (String, Option<ModelPrice>)>,
}

impl<'a> Sums<'a> {
    fn new(query: &UsageQuery, now_ms: u64, utc_offset_secs: i32) -> Self {
        let (bucket, len, count) = buckets(query.period);
        let providers: &'static [Provider] = match query.provider {
            ProviderFilter::All => &[Provider::Claude, Provider::Codex],
            ProviderFilter::Claude => &[Provider::Claude],
            ProviderFilter::Codex => &[Provider::Codex],
        };
        let start = period_start_ms(query.period, now_ms, utc_offset_secs) as i64;
        Sums {
            bucket,
            start,
            len,
            end_of_buckets: start + count * len,
            providers,
            total: Part::default(),
            by_provider: providers.iter().map(|p| (*p, Part::default())).collect(),
            series: vec![(0, 0.0); count as usize],
            by_model: BTreeMap::new(),
            known: HashMap::new(),
        }
    }

    /// Add one line at `at_ms`; whether it is in the period and of a provider
    /// chosen.
    fn line(&mut self, provider: Provider, model: &'a str, at_ms: u64, tokens: TokenCounts) -> bool {
        let at = at_ms as i64;
        if !self.providers.contains(&provider) || at < self.start || at >= self.end_of_buckets {
            return false;
        }
        let (name, price) = self.known.entry(model).or_insert_with(|| (normalize_model_name(model), price_of(model)));
        let cost = price.map(|p| (cost_usd(&p, &tokens), cache_savings_usd(&p, &tokens)));
        self.total.add(tokens, cost);
        if let Some(part) = self.by_provider.get_mut(&provider) {
            part.add(tokens, cost);
        }
        let processed = tokens.processed();
        let point = &mut self.series[((at - self.start) / self.len) as usize];
        point.0 = point.0.saturating_add(processed);
        point.1 += cost.map_or(0.0, |(c, _)| c);
        let row = self.by_model.entry((provider, name.clone())).or_insert((0, price.map(|_| 0.0)));
        row.0 = row.0.saturating_add(processed);
        if let (Some(sum), Some((c, _))) = (&mut row.1, cost) {
            *sum += c;
        }
        true
    }

    /// Count a session (of a provider chosen).
    fn session(&mut self, key: SessionKey<'a>) {
        if !self.providers.contains(&key.1) {
            return;
        }
        self.total.sessions.insert(key);
        if let Some(part) = self.by_provider.get_mut(&key.1) {
            part.sessions.insert(key);
        }
    }

    fn report(self, query: &UsageQuery, now_ms: u64, remotes: Vec<RemoteStatus>) -> UsageReport {
        let (start, len) = (self.start, self.len);
        let t = self.total.tokens;
        let cache_write = t.cache_write_5m.saturating_add(t.cache_write_1h);
        let mut models: Vec<ModelTotal> = self
            .by_model
            .into_iter()
            .map(|((provider, model), (processed, cost_usd))| ModelTotal { model, provider, processed, cost_usd })
            .collect();
        models.sort_by(|a, b| b.processed.cmp(&a.processed).then_with(|| a.model.cmp(&b.model)));

        UsageReport {
            period: query.period,
            provider: query.provider,
            environment: query.environment.clone(),
            start_ms: start as u64,
            end_ms: now_ms,
            bucket: self.bucket,
            total: UsageTotal {
                sessions: self.total.sessions.len() as u64,
                input: t.input,
                cache_write,
                cache_read: t.cache_read,
                output: t.output,
                processed: t.processed(),
                cached_input: t.cache_read,
                uncached_input: t.input.saturating_add(cache_write),
                cost_usd: self.total.cost_usd,
                cache_savings_usd: self.total.cache_savings_usd,
            },
            providers: self
                .by_provider
                .into_iter()
                .map(|(provider, part)| ProviderTotal {
                    provider,
                    sessions: part.sessions.len() as u64,
                    processed: part.tokens.processed(),
                    cost_usd: part.cost_usd,
                    unpriced: part.unpriced,
                })
                .collect(),
            series: self
                .series
                .into_iter()
                .enumerate()
                .map(|(i, (processed, cost_usd))| SeriesPoint {
                    start_ms: (start + i as i64 * len) as u64,
                    processed,
                    cost_usd,
                })
                .collect(),
            models,
            unpriced_models: self.total.unpriced,
            prices_as_of: PRICES_AS_OF,
            remotes,
        }
    }
}

/// Add this Mac's lines in the period (and their sessions).
fn add_local<'a>(sums: &mut Sums<'a>, events: &'a [UsageEvent]) {
    for event in events {
        if sums.line(event.provider, &event.model, event.timestamp_ms, event.tokens) {
            sums.session((None, event.provider, &event.session_id));
        }
    }
}

/// Sum `events` for `query` (the lines in the period's hours or days, of the
/// providers chosen). This Mac alone: `remotes` is empty.
pub fn aggregate(events: &[UsageEvent], query: &UsageQuery, now_ms: u64, utc_offset_secs: i32) -> UsageReport {
    let mut sums = Sums::new(query, now_ms, utc_offset_secs);
    add_local(&mut sums, events);
    sums.report(query, now_ms, Vec::new())
}

/// Sum this Mac's `events` and the hosts' rows for `query`, the same way as
/// [`aggregate`]. The environment chooses the machines: `all` = this Mac and
/// the hosts that are `ok`, `local` = this Mac, `ssh:<host>` = that host. A
/// host's row is put at `spec.since_ms + index × spec.bucket_ms` of the spec
/// it was read with (outside the period now, it is left out); its sessions
/// are counted apart from every other machine's. The hosts' states are
/// listed as they are (`report.remotes`).
pub fn aggregate_with_remotes(
    local: &[UsageEvent],
    remotes: &[HostUsage],
    query: &UsageQuery,
    now_ms: u64,
    utc_offset_secs: i32,
) -> UsageReport {
    let mut sums = Sums::new(query, now_ms, utc_offset_secs);
    if query.environment.includes_local() {
        add_local(&mut sums, local);
    }
    for remote in remotes {
        let host = remote.status.host.as_str();
        let usage = match (&remote.usage, remote.status.state) {
            (Some(usage), RemoteState::Ok) if query.environment.includes_host(host) => usage,
            _ => continue,
        };
        for row in &usage.rows {
            let at = usage.spec.since_ms.saturating_add(row.index.saturating_mul(usage.spec.bucket_ms));
            sums.line(row.provider, &row.model, at, row.tokens);
        }
        for (provider, id) in &usage.sessions {
            sums.session((Some(host), *provider, id));
        }
    }
    sums.report(query, now_ms, remotes.iter().map(|r| r.status.clone()).collect())
}
