//! The numbers of the session records of Claude Code and Codex, for the
//! Usage window (requirements.md #104 追補a の A5・A8).
//!
//! This is the only place that names `~/.claude` and `~/.codex`, and from
//! them it reads `<home>/.claude/projects/**/*.jsonl` (subagents included)
//! and `<home>/.codex/sessions/**/*.jsonl` only. Each line is read into
//! structs that hold the number fields alone (the time, the model, the
//! session's id, the ids of the response and the token counts): the
//! conversation (text, tool input and output, folders, branches) is skipped
//! by the JSON reader and never kept, logged or written. Nothing is written.
//!
//! [`UsageLogReader`] keeps, in memory, what each file gave with its size and
//! time; a file whose size and time have not changed is not read again, and a
//! file last changed before the period is not opened.

use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{BufRead, BufReader};
use std::ops::AddAssign;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};

/// Whose record a number comes from.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    Claude,
    Codex,
}

/// The tokens of one response (or one Codex turn).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
pub struct TokenCounts {
    /// Input not read from or written to the cache.
    pub input: u64,
    pub cache_write_5m: u64,
    pub cache_write_1h: u64,
    pub cache_read: u64,
    /// Output (Codex: reasoning included).
    pub output: u64,
}

impl TokenCounts {
    /// Every token processed: input, cache writes, cache reads and output
    /// (stops at `u64::MAX`: the hosts' numbers have no fixed bound).
    pub fn processed(&self) -> u64 {
        self.input
            .saturating_add(self.cache_write_5m)
            .saturating_add(self.cache_write_1h)
            .saturating_add(self.cache_read)
            .saturating_add(self.output)
    }

    fn is_zero(&self) -> bool {
        self.processed() == 0
    }
}

/// Saturating (stops at `u64::MAX`), as [`TokenCounts::processed`].
impl AddAssign for TokenCounts {
    fn add_assign(&mut self, other: Self) {
        self.input = self.input.saturating_add(other.input);
        self.cache_write_5m = self.cache_write_5m.saturating_add(other.cache_write_5m);
        self.cache_write_1h = self.cache_write_1h.saturating_add(other.cache_write_1h);
        self.cache_read = self.cache_read.saturating_add(other.cache_read);
        self.output = self.output.saturating_add(other.output);
    }
}

/// One numbered line of a record.
#[derive(Clone, Debug, PartialEq)]
pub struct UsageEvent {
    pub provider: Provider,
    pub session_id: String,
    /// The model's name as recorded.
    pub model: String,
    pub timestamp_ms: u64,
    pub tokens: TokenCounts,
    /// Claude Code: (`message.id`, `requestId`). One response is recorded on
    /// several lines (and copied into other files); only the first counts.
    response: Option<(String, String)>,
}

/// The model name of a line Claude Code made itself (not a model's answer).
const SYNTHETIC_MODEL: &str = "<synthetic>";
/// A line with tokens but no model.
const UNKNOWN_MODEL: &str = "unknown";

fn timestamp_ms(text: Option<&str>) -> Option<u64> {
    let at = chrono::DateTime::parse_from_rfc3339(text?).ok()?.timestamp_millis();
    u64::try_from(at).ok()
}

fn contains(haystack: &[u8], needle: &[u8]) -> bool {
    haystack.windows(needle.len()).any(|window| window == needle)
}

/// Reads one record line by line ([`ClaudeLines`], [`CodexLines`]).
trait LineReader: Default {
    fn line(&mut self, bytes: &[u8]);
    fn into_events(self) -> Vec<UsageEvent>;
}

/// The numbered lines of `text`, read by `R`.
fn parse_lines<R: LineReader>(text: &str) -> Vec<UsageEvent> {
    let mut reader = R::default();
    for line in text.lines() {
        reader.line(line.as_bytes());
    }
    reader.into_events()
}

// ---- Claude Code: `message.usage` lines ----

#[derive(Deserialize)]
struct ClaudeLine {
    timestamp: Option<String>,
    #[serde(rename = "sessionId")]
    session_id: Option<String>,
    #[serde(rename = "requestId")]
    request_id: Option<String>,
    message: Option<ClaudeMessage>,
}

#[derive(Deserialize)]
struct ClaudeMessage {
    id: Option<String>,
    model: Option<String>,
    usage: Option<ClaudeUsage>,
}

#[derive(Deserialize)]
struct ClaudeUsage {
    input_tokens: Option<u64>,
    cache_creation_input_tokens: Option<u64>,
    cache_read_input_tokens: Option<u64>,
    output_tokens: Option<u64>,
    cache_creation: Option<ClaudeCacheCreation>,
}

#[derive(Deserialize)]
struct ClaudeCacheCreation {
    ephemeral_5m_input_tokens: Option<u64>,
    ephemeral_1h_input_tokens: Option<u64>,
}

impl ClaudeUsage {
    fn counts(&self) -> TokenCounts {
        let written = self.cache_creation_input_tokens.unwrap_or(0);
        // Without the breakdown every cache write is a five-minute one.
        let (cache_write_5m, cache_write_1h) = match &self.cache_creation {
            Some(split) => {
                let five = split.ephemeral_5m_input_tokens.unwrap_or(0);
                let hour = split.ephemeral_1h_input_tokens.unwrap_or(0);
                if five + hour >= written {
                    (five, hour)
                } else {
                    (written - hour, hour)
                }
            }
            None => (written, 0),
        };
        TokenCounts {
            input: self.input_tokens.unwrap_or(0),
            cache_write_5m,
            cache_write_1h,
            cache_read: self.cache_read_input_tokens.unwrap_or(0),
            output: self.output_tokens.unwrap_or(0),
        }
    }
}

/// Reads one Claude Code record line by line.
#[derive(Default)]
struct ClaudeLines {
    seen: HashSet<(String, String)>,
    events: Vec<UsageEvent>,
}

impl LineReader for ClaudeLines {
    fn line(&mut self, bytes: &[u8]) {
        if !contains(bytes, b"\"usage\"") {
            return;
        }
        let Ok(line) = serde_json::from_slice::<ClaudeLine>(bytes) else {
            return;
        };
        let Some(message) = line.message else { return };
        let Some(usage) = message.usage else { return };
        let model = message.model.unwrap_or_else(|| UNKNOWN_MODEL.to_string());
        let tokens = usage.counts();
        if model == SYNTHETIC_MODEL || tokens.is_zero() {
            return;
        }
        let Some(timestamp_ms) = timestamp_ms(line.timestamp.as_deref()) else {
            return;
        };
        let response = message.id.map(|id| (id, line.request_id.unwrap_or_default()));
        if let Some(key) = &response {
            if !self.seen.insert(key.clone()) {
                return;
            }
        }
        self.events.push(UsageEvent {
            provider: Provider::Claude,
            session_id: line.session_id.unwrap_or_default(),
            model,
            timestamp_ms,
            tokens,
            response,
        });
    }

    fn into_events(self) -> Vec<UsageEvent> {
        self.events
    }
}

/// The numbered lines of one Claude Code record (`message.usage`). The same
/// (`message.id`, `requestId`) counts once; `<synthetic>` and all-zero lines
/// and lines that cannot be read do not count.
pub fn parse_claude_lines(text: &str) -> Vec<UsageEvent> {
    parse_lines::<ClaudeLines>(text)
}

// ---- Codex: `token_count` events ----

#[derive(Deserialize)]
struct CodexKind {
    #[serde(rename = "type")]
    kind: Option<String>,
}

#[derive(Deserialize)]
struct CodexSessionMeta {
    payload: Option<CodexSessionMetaPayload>,
}

#[derive(Deserialize)]
struct CodexSessionMetaPayload {
    id: Option<String>,
}

#[derive(Deserialize)]
struct CodexTurnContext {
    payload: Option<CodexTurnContextPayload>,
}

#[derive(Deserialize)]
struct CodexTurnContextPayload {
    model: Option<String>,
}

#[derive(Deserialize)]
struct CodexEvent {
    timestamp: Option<String>,
    payload: Option<CodexEventPayload>,
}

#[derive(Deserialize)]
struct CodexEventPayload {
    #[serde(rename = "type")]
    kind: Option<String>,
    info: Option<CodexInfo>,
}

#[derive(Deserialize)]
struct CodexInfo {
    total_token_usage: Option<CodexTokens>,
    last_token_usage: Option<CodexTokens>,
}

#[derive(Clone, Copy, Deserialize, PartialEq)]
struct CodexTokens {
    input_tokens: Option<u64>,
    cached_input_tokens: Option<u64>,
    cache_write_input_tokens: Option<u64>,
    /// Reasoning included.
    output_tokens: Option<u64>,
}

impl CodexTokens {
    /// Codex counts the cache inside `input_tokens`: take it out.
    fn counts(&self) -> TokenCounts {
        let cached = self.cached_input_tokens.unwrap_or(0);
        let written = self.cache_write_input_tokens.unwrap_or(0);
        TokenCounts {
            input: self.input_tokens.unwrap_or(0).saturating_sub(cached).saturating_sub(written),
            cache_write_5m: written,
            cache_write_1h: 0,
            cache_read: cached,
            output: self.output_tokens.unwrap_or(0),
        }
    }
}

/// Reads one Codex record line by line.
#[derive(Default)]
struct CodexLines {
    session_id: String,
    model: Option<String>,
    last_total: Option<CodexTokens>,
    events: Vec<UsageEvent>,
}

impl LineReader for CodexLines {
    fn line(&mut self, bytes: &[u8]) {
        let count = contains(bytes, b"token_count");
        if !(count || contains(bytes, b"session_meta") || contains(bytes, b"turn_context")) {
            return;
        }
        let Ok(CodexKind { kind: Some(kind) }) = serde_json::from_slice::<CodexKind>(bytes) else {
            return;
        };
        match kind.as_str() {
            "session_meta" => {
                if let Ok(CodexSessionMeta { payload: Some(CodexSessionMetaPayload { id: Some(id) }) }) =
                    serde_json::from_slice(bytes)
                {
                    self.session_id = id;
                }
            }
            "turn_context" => {
                if let Ok(CodexTurnContext { payload: Some(CodexTurnContextPayload { model: Some(model) }) }) =
                    serde_json::from_slice(bytes)
                {
                    self.model = Some(model);
                }
            }
            "event_msg" if count => self.token_count(bytes),
            _ => {}
        }
    }

    fn into_events(self) -> Vec<UsageEvent> {
        self.events
    }
}

impl CodexLines {
    fn token_count(&mut self, bytes: &[u8]) {
        let Ok(event) = serde_json::from_slice::<CodexEvent>(bytes) else {
            return;
        };
        let Some(payload) = event.payload else { return };
        if payload.kind.as_deref() != Some("token_count") {
            return;
        }
        let Some(info) = payload.info else { return };
        if let Some(total) = info.total_token_usage {
            // The same running total as the token count before it: a repeat.
            if self.last_total == Some(total) {
                return;
            }
            self.last_total = Some(total);
        }
        let Some(last) = info.last_token_usage else { return };
        let tokens = last.counts();
        if tokens.is_zero() {
            return;
        }
        let Some(timestamp_ms) = timestamp_ms(event.timestamp.as_deref()) else {
            return;
        };
        self.events.push(UsageEvent {
            provider: Provider::Codex,
            session_id: self.session_id.clone(),
            model: self.model.clone().unwrap_or_else(|| UNKNOWN_MODEL.to_string()),
            timestamp_ms,
            tokens,
            response: None,
        });
    }
}

/// The numbered lines of one Codex record: `session_meta` names the session,
/// `turn_context` the model from there on, and each `token_count` event's
/// `last_token_usage` is one turn. An event without `info`, and one whose
/// `total_token_usage` repeats the one before, do not count.
pub fn parse_codex_lines(text: &str) -> Vec<UsageEvent> {
    parse_lines::<CodexLines>(text)
}

// ---- the folders ----

/// How deep below `projects` / `sessions` the records are looked for.
const MAX_DEPTH: usize = 6;

/// Every `*.jsonl` file under `dir` (symbolic links are not followed).
fn jsonl_files(dir: &Path, depth: usize, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let Ok(kind) = entry.file_type() else { continue };
        let path = entry.path();
        if kind.is_dir() {
            if depth < MAX_DEPTH {
                jsonl_files(&path, depth + 1, out);
            }
        } else if kind.is_file() && path.extension().is_some_and(|ext| ext == "jsonl") {
            out.push(path);
        }
    }
}

/// Read one record file line by line with `R` (a line that is not text or
/// not JSON is skipped). `None` when it cannot be opened.
fn read_file_with<R: LineReader>(path: &Path) -> Option<Vec<UsageEvent>> {
    let mut file = BufReader::new(File::open(path).ok()?);
    let mut reader = R::default();
    let mut line = Vec::new();
    while let Ok(1..) = file.read_until(b'\n', &mut line) {
        reader.line(&line);
        line.clear();
    }
    Some(reader.into_events())
}

fn read_file(path: &Path, provider: Provider) -> Option<Vec<UsageEvent>> {
    match provider {
        Provider::Claude => read_file_with::<ClaudeLines>(path),
        Provider::Codex => read_file_with::<CodexLines>(path),
    }
}

/// What one file gave, and the size and time it had then.
struct ReadFile {
    len: u64,
    modified_ms: u64,
    events: Vec<UsageEvent>,
}

/// The records' numbers, read when asked and kept in memory.
#[derive(Default)]
pub struct UsageLogReader {
    files: HashMap<PathBuf, ReadFile>,
    files_read: u64,
}

impl UsageLogReader {
    /// The numbered lines of every record under `<home>/.claude/projects`
    /// and `<home>/.codex/sessions`. A file last changed before `since_ms` is
    /// not opened (what it gave before stays kept, for a wider period later);
    /// one whose size and time are as kept is not read again; a removed file
    /// gives nothing. The same response in several files counts
    /// once. Lines are not cut by time here (`usage_report::aggregate` does).
    pub fn scan(&mut self, home: &Path, since_ms: u64) -> Vec<UsageEvent> {
        let roots = [
            (Provider::Claude, home.join(".claude").join("projects")),
            (Provider::Codex, home.join(".codex").join("sessions")),
        ];
        let mut kept = std::mem::take(&mut self.files);
        let mut order = Vec::new();
        for (provider, root) in roots {
            let mut paths = Vec::new();
            jsonl_files(&root, 0, &mut paths);
            paths.sort();
            for path in paths {
                let Ok(meta) = std::fs::metadata(&path) else { continue };
                let modified_ms = meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_millis() as u64)
                    .unwrap_or(0);
                if modified_ms < since_ms {
                    if let Some(read) = kept.remove(&path) {
                        self.files.insert(path, read);
                    }
                    continue;
                }
                let read = match kept.remove(&path) {
                    Some(read) if read.len == meta.len() && read.modified_ms == modified_ms => read,
                    _ => {
                        let Some(events) = read_file(&path, provider) else { continue };
                        self.files_read += 1;
                        ReadFile { len: meta.len(), modified_ms, events }
                    }
                };
                self.files.insert(path.clone(), read);
                order.push(path);
            }
        }
        let mut seen = HashSet::new();
        let mut events = Vec::new();
        for path in &order {
            for event in &self.files[path].events {
                if let Some(key) = &event.response {
                    if !seen.insert(key) {
                        continue;
                    }
                }
                events.push(event.clone());
            }
        }
        events
    }

    /// How many files have been opened and read so far (the ones given back
    /// from memory are not counted).
    pub fn files_read(&self) -> u64 {
        self.files_read
    }
}
