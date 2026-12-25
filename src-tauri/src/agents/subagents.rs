//! The subagents running inside each Claude Code session (requirements.md
//! #122): what Claude Code leaves in
//! `<projects>/*/<sessionId>/subagents/` (`agent-<id>.meta.json` and
//! `agent-<id>.jsonl`), turned into the rows under a session's row in the
//! Agents window.
//!
//! Only the named fields of a `meta.json` are kept (契約1); a conversation
//! (`agent-<id>.jsonl`) is never opened, only its size and times are looked
//! at. Nothing is written anywhere. A `meta.json` whose size and modification
//! time did not change since the last look is not read again (契約2).

use std::collections::{HashMap, HashSet};
use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::Value;

use super::table::{display, effective_status, sanitize_untrusted_text, AgentRow, RowStatus, StatusDisplay};

/// A text field of a `meta.json` longer than this many characters is dropped.
pub const META_TEXT_MAX_CHARS: usize = 200;
/// A running subagent whose conversation was not written for this long is
/// "stalled?" (契約3).
pub const STALLED_AFTER_MS: u64 = 30 * 60 * 1000;
/// A finished subagent is shown for this long after it finished (契約4).
pub const FINISHED_SHOWN_MS: u64 = 3 * 60 * 1000;
/// The levels of subagent rows shown; below them only a number (契約5).
pub const SHOWN_DEPTH: usize = 3;
/// A `meta.json` is a few hundred bytes; a larger file is not read.
const META_MAX_BYTES: u64 = 64 * 1024;
/// At most this many `meta.json` of one session are taken (the others, in
/// name order, are left out).
pub const MAX_SUBAGENTS: usize = 500;
/// A session whose `subagents/` was not found is looked for again only after
/// this long (with [`SubagentReader::scan_at`]).
pub const MISSING_RECHECK_MS: u64 = 30 * 1000;

const META_SUFFIX: &str = ".meta.json";
const LOG_SUFFIX: &str = ".jsonl";
const AGENT_PREFIX: &str = "agent-";

/// The named fields of one `meta.json` (the others are not kept).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SubagentMeta {
    pub agent_type: Option<String>,
    /// One line.
    pub description: Option<String>,
    pub model: Option<String>,
    pub spawn_depth: Option<u32>,
    pub parent_agent_id: Option<String>,
    /// `finished` is the JSON `true`.
    pub finished: bool,
    /// The team member's `name`.
    pub name: Option<String>,
}

/// A string field: dropped when it is not a string or is longer than
/// [`META_TEXT_MAX_CHARS`]; cleaned with [`sanitize_untrusted_text`]
/// (control characters that break a line become spaces first, and runs of
/// spaces one); `None` when nothing is left.
fn text_field(object: &serde_json::Map<String, Value>, key: &str) -> Option<String> {
    let raw = object.get(key)?.as_str()?;
    if raw.chars().count() > META_TEXT_MAX_CHARS {
        return None;
    }
    let spaced: String = raw.chars().map(|c| if c.is_control() && c.is_whitespace() { ' ' } else { c }).collect();
    let clean = sanitize_untrusted_text(&spaced).split_whitespace().collect::<Vec<_>>().join(" ");
    (!clean.is_empty()).then_some(clean)
}

/// The named fields of a `meta.json`; `None` when it is not a JSON object.
pub fn parse_meta(bytes: &[u8]) -> Option<SubagentMeta> {
    let value: Value = serde_json::from_slice(bytes).ok()?;
    let object = value.as_object()?;
    Some(SubagentMeta {
        agent_type: text_field(object, "agentType"),
        description: text_field(object, "description"),
        model: text_field(object, "model"),
        spawn_depth: object.get("spawnDepth").and_then(Value::as_u64).and_then(|d| u32::try_from(d).ok()),
        parent_agent_id: text_field(object, "parentAgentId"),
        finished: object.get("finished") == Some(&Value::Bool(true)),
        name: text_field(object, "name"),
    })
}

/// `claude-opus-5-5` → `Opus 5.5`, `opus` → `Opus`; any other form as it is.
pub fn short_model_name(model: &str) -> String {
    let rest = model.strip_prefix("claude-").unwrap_or(model);
    let mut parts = rest.split('-');
    let family = match parts.next().unwrap_or("") {
        "opus" => "Opus",
        "sonnet" => "Sonnet",
        "haiku" => "Haiku",
        "fable" => "Fable",
        _ => return model.to_string(),
    };
    let rest: Vec<&str> = parts.collect();
    let is_number = |p: &str| !p.is_empty() && p.len() <= 2 && p.chars().all(|c| c.is_ascii_digit());
    let version: Vec<&str> = rest.iter().take(2).copied().take_while(|p| is_number(p)).collect();
    let tail = &rest[version.len()..];
    let dated = tail.len() == 1 && tail[0].len() == 8 && tail[0].chars().all(|c| c.is_ascii_digit());
    if !tail.is_empty() && !dated {
        return model.to_string();
    }
    if version.is_empty() {
        family.to_string()
    } else {
        format!("{family} {}", version.join("."))
    }
}

/// `<CLAUDE_CONFIG_DIR>/projects` when that is set (not empty), else
/// `<home>/.claude/projects`.
pub fn claude_projects_dir(home: &Path, claude_config_dir: Option<&OsStr>) -> PathBuf {
    match claude_config_dir.filter(|d| !d.is_empty()) {
        Some(dir) => PathBuf::from(dir).join("projects"),
        None => home.join(".claude").join("projects"),
    }
}

/// The size and times of a file, taken without opening it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct FileStat {
    pub len: u64,
    pub modified_ms: u64,
    pub created_ms: Option<u64>,
}

/// The file system the reader looks at (the tests put their own in).
pub trait SubagentFs {
    /// The names in a folder; `None` when it is not a folder or cannot be read.
    fn list(&self, dir: &Path) -> Option<Vec<String>>;
    /// The size and times, without opening the file.
    fn stat(&self, path: &Path) -> Option<FileStat>;
    /// The bytes of a file (only ever an `agent-*.meta.json`).
    fn read(&self, path: &Path) -> Option<Vec<u8>>;
}

/// The real file system.
pub struct RealFs;

fn ms_since_epoch(time: SystemTime) -> u64 {
    time.duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

impl SubagentFs for RealFs {
    fn list(&self, dir: &Path) -> Option<Vec<String>> {
        let entries = std::fs::read_dir(dir).ok()?;
        Some(entries.filter_map(|e| e.ok()?.file_name().into_string().ok()).collect())
    }

    fn stat(&self, path: &Path) -> Option<FileStat> {
        // A link is not followed: only what is really in the folder is read.
        // Only a plain file (not a folder, a FIFO or a device).
        let md = std::fs::symlink_metadata(path).ok()?;
        if !md.file_type().is_file() {
            return None;
        }
        Some(FileStat {
            len: md.len(),
            modified_ms: ms_since_epoch(md.modified().ok()?),
            created_ms: md.created().ok().map(ms_since_epoch),
        })
    }

    fn read(&self, path: &Path) -> Option<Vec<u8>> {
        use std::io::Read;
        let file = std::fs::File::open(path).ok()?;
        if !file.metadata().ok()?.is_file() {
            return None;
        }
        // Never more than the limit, even when the file grew since its stat.
        let mut bytes = Vec::new();
        file.take(META_MAX_BYTES + 1).read_to_end(&mut bytes).ok()?;
        (bytes.len() as u64 <= META_MAX_BYTES).then_some(bytes)
    }
}

/// What was read about one subagent.
#[derive(Clone, Debug, PartialEq)]
pub struct SubagentFile {
    /// The `<id>` of `agent-<id>.meta.json`.
    pub id: String,
    pub meta: SubagentMeta,
    pub meta_stat: FileStat,
    /// The conversation's size and times (`None` without one; never opened).
    pub log_stat: Option<FileStat>,
}

/// A session id or a subagent id: letters, digits, `-` and `_` only.
pub(super) fn is_plain_id(id: &str) -> bool {
    !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// What is remembered about one `meta.json`.
struct MetaCache {
    len: u64,
    modified_ms: u64,
    parsed: Option<SubagentMeta>,
    /// The conversation's stat last taken (kept for a finished one no
    /// longer shown, whose conversation is not looked at again).
    log_stat: Option<FileStat>,
}

/// What is remembered about one session's `subagents/`.
struct SessionCache {
    dir: PathBuf,
    metas: HashMap<String, MetaCache>,
}

/// Reads the subagents of the sessions asked for, keeping what was parsed so
/// an unchanged `meta.json` is not read again (契約2).
pub struct SubagentReader<F: SubagentFs> {
    fs: F,
    projects_dir: PathBuf,
    sessions: HashMap<String, SessionCache>,
    /// Session id → when its `subagents/` was last looked for and not found.
    missing: HashMap<String, u64>,
}

impl<F: SubagentFs> SubagentReader<F> {
    pub fn new(fs: F, projects_dir: PathBuf) -> Self {
        SubagentReader { fs, projects_dir, sessions: HashMap::new(), missing: HashMap::new() }
    }

    /// The names in the session's `subagents/` and the folder itself: the
    /// one found last time when it is still there, else looked for under
    /// every project.
    fn listing(&mut self, session_id: &str) -> Option<(PathBuf, Vec<String>)> {
        if let Some(cache) = self.sessions.get(session_id) {
            if let Some(names) = self.fs.list(&cache.dir) {
                return Some((cache.dir.clone(), names));
            }
            self.sessions.remove(session_id);
        }
        for project in self.fs.list(&self.projects_dir)? {
            let dir = self.projects_dir.join(project).join(session_id).join("subagents");
            if let Some(names) = self.fs.list(&dir) {
                return Some((dir, names));
            }
        }
        None
    }

    /// One [`SubagentFile`] per `agent-*.meta.json` of the session's
    /// `subagents/` (in no set order; at most [`MAX_SUBAGENTS`]). A session
    /// id other than letters, digits, `-` and `_` gives none without
    /// touching the file system. Without a time: every look is made again.
    pub fn scan(&mut self, session_id: &str) -> Vec<SubagentFile> {
        self.scan_inner(session_id, None)
    }

    /// [`Self::scan`] at `now_ms`: a session whose `subagents/` was not found
    /// is not looked for again for [`MISSING_RECHECK_MS`], and the
    /// conversation of a subagent finished more than [`FINISHED_SHOWN_MS`]
    /// ago (not shown) is not looked at again.
    pub fn scan_at(&mut self, session_id: &str, now_ms: u64) -> Vec<SubagentFile> {
        self.scan_inner(session_id, Some(now_ms))
    }

    fn scan_inner(&mut self, session_id: &str, now_ms: Option<u64>) -> Vec<SubagentFile> {
        if !is_plain_id(session_id) {
            return Vec::new();
        }
        if let (Some(now), Some(&looked)) = (now_ms, self.missing.get(session_id)) {
            if now.saturating_sub(looked) < MISSING_RECHECK_MS {
                return Vec::new();
            }
        }
        let Some((dir, names)) = self.listing(session_id) else {
            match now_ms {
                Some(now) => self.missing.insert(session_id.to_string(), now),
                None => self.missing.remove(session_id),
            };
            return Vec::new();
        };
        self.missing.remove(session_id);
        let mut old = self.sessions.remove(session_id).filter(|c| c.dir == dir).map(|c| c.metas).unwrap_or_default();
        let mut metas = HashMap::new();
        let mut out = Vec::new();
        let mut ids: Vec<&str> = names
            .iter()
            .filter_map(|n| n.strip_prefix(AGENT_PREFIX)?.strip_suffix(META_SUFFIX))
            .filter(|id| is_plain_id(id))
            .collect::<HashSet<&str>>()
            .into_iter()
            .collect();
        // Over the limit, the ones known not to be shown (finished more than
        // FINISHED_SHOWN_MS ago, or not a meta.json) go last, so a running
        // one is never left out for an old one; then in name order.
        let known_hidden = |id: &str| {
            old.get(id).is_some_and(|c| match &c.parsed {
                None => true,
                Some(meta) => meta.finished && now_ms.is_some_and(|now| now.saturating_sub(c.modified_ms) > FINISHED_SHOWN_MS),
            })
        };
        ids.sort_unstable_by_key(|id| (known_hidden(id), *id));
        let left_out: Vec<&str> = ids.split_off(ids.len().min(MAX_SUBAGENTS));
        for id in ids {
            let meta_path = dir.join(format!("{AGENT_PREFIX}{id}{META_SUFFIX}"));
            let Some(meta_stat) = self.fs.stat(&meta_path) else {
                continue;
            };
            let kept = old.remove(id).filter(|c| c.len == meta_stat.len && c.modified_ms == meta_stat.modified_ms);
            let (parsed, old_log) = match kept {
                Some(c) => (c.parsed, Some(c.log_stat)),
                None if meta_stat.len > META_MAX_BYTES => (None, None),
                None => (self.fs.read(&meta_path).and_then(|bytes| parse_meta(&bytes)), None),
            };
            let log_stat = match &parsed {
                None => None,
                Some(meta) => {
                    let long_finished = meta.finished
                        && now_ms.is_some_and(|now| now.saturating_sub(meta_stat.modified_ms) > FINISHED_SHOWN_MS);
                    match old_log {
                        Some(log) if long_finished => log,
                        _ => self.fs.stat(&dir.join(format!("{AGENT_PREFIX}{id}{LOG_SUFFIX}"))),
                    }
                }
            };
            metas.insert(
                id.to_string(),
                MetaCache { len: meta_stat.len, modified_ms: meta_stat.modified_ms, parsed: parsed.clone(), log_stat },
            );
            if let Some(meta) = parsed {
                out.push(SubagentFile { id: id.to_string(), meta, meta_stat, log_stat });
            }
        }
        // What is known of the ones left out is kept, so they stay last.
        for id in left_out {
            if let Some(cache) = old.remove(id) {
                metas.insert(id.to_string(), cache);
            }
        }
        self.sessions.insert(session_id.to_string(), SessionCache { dir, metas });
        out
    }

    /// Forget the sessions `keep` says no.
    pub fn retain_sessions(&mut self, keep: impl Fn(&str) -> bool) {
        self.sessions.retain(|sid, _| keep(sid));
        self.missing.retain(|sid, _| keep(sid));
    }
}

/// The three states of a shown subagent (契約3・4).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SubagentState {
    Running,
    Stalled,
    Finished,
}

/// `None` = not shown (finished more than [`FINISHED_SHOWN_MS`] ago). A
/// finished one is `Finished`; the others are `Stalled` when the
/// conversation (else the `meta.json`) was last written
/// [`STALLED_AFTER_MS`] ago or more, else `Running`.
pub fn subagent_state(file: &SubagentFile, now_ms: u64) -> Option<SubagentState> {
    if file.meta.finished {
        return (now_ms.saturating_sub(file.meta_stat.modified_ms) <= FINISHED_SHOWN_MS).then_some(SubagentState::Finished);
    }
    let last = file.log_stat.map_or(file.meta_stat.modified_ms, |s| s.modified_ms);
    Some(if now_ms.saturating_sub(last) >= STALLED_AFTER_MS { SubagentState::Stalled } else { SubagentState::Running })
}

/// One subagent line of the Agents window.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct SubagentRow {
    pub id: String,
    pub state: SubagentState,
    pub status: RowStatus,
    pub display: StatusDisplay,
    pub team: Option<String>,
    pub agent_type: Option<String>,
    pub description: Option<String>,
    /// The short name ([`short_model_name`]).
    pub model: Option<String>,
    /// `None` when it is not known (see [`started_at`]): no elapsed time is
    /// shown.
    pub started_at_ms: Option<u64>,
    pub finished_at_ms: Option<u64>,
    /// Empty on the last shown level.
    pub children: Vec<SubagentRow>,
    /// On the last shown level only: how many are below it, not shown.
    pub more: usize,
}

/// When it started: the earlier creation time of the `meta.json` and the
/// conversation (the `meta.json` is made again when it finishes). Without
/// either (a remote whose `stat` has no creation time): the `meta.json`'s
/// modification time while it runs (written when it started), `None` once it
/// finished (that time is when it finished, so the time it took would read
/// as 0).
fn started_at(file: &SubagentFile) -> Option<u64> {
    let created = [file.meta_stat.created_ms, file.log_stat.and_then(|s| s.created_ms)].into_iter().flatten().min();
    match created {
        Some(at) => Some(at),
        None if file.meta.finished => None,
        None => Some(file.meta_stat.modified_ms),
    }
}

/// [`started_at`], or the `meta.json`'s modification time when it is not
/// known (for ordering only).
fn started_or_modified(file: &SubagentFile) -> u64 {
    started_at(file).unwrap_or(file.meta_stat.modified_ms)
}

/// The subagents shown, as a tree by `parentAgentId` (契約4・5): a subagent
/// whose parent is not shown (or that sits in a loop of parents) is at the
/// top. On every level the running ones (stalled too) come first, then the
/// finished ones, each oldest first. [`SHOWN_DEPTH`] levels of rows; below
/// that, the number on the last level's row.
pub fn subagent_tree(files: &[SubagentFile], now_ms: u64) -> Vec<SubagentRow> {
    let shown: Vec<(&SubagentFile, SubagentState)> =
        files.iter().filter_map(|f| subagent_state(f, now_ms).map(|s| (f, s))).collect();
    let index: HashMap<&str, usize> = shown.iter().enumerate().map(|(i, (f, _))| (f.id.as_str(), i)).collect();
    let raw_parent = |i: usize| -> Option<usize> {
        let p = *index.get(shown[i].0.meta.parent_agent_id.as_deref()?)?;
        (p != i).then_some(p)
    };
    // A parent is kept unless following the parents leads back to the child
    // (a loop through it is at most `shown.len()` steps long).
    let parent: Vec<Option<usize>> = (0..shown.len())
        .map(|i| {
            let first = raw_parent(i)?;
            let mut at = Some(first);
            for _ in 0..shown.len() {
                match at {
                    Some(p) if p == i => return None,
                    Some(p) => at = raw_parent(p),
                    None => break,
                }
            }
            Some(first)
        })
        .collect();
    let mut kids: Vec<Vec<usize>> = vec![Vec::new(); shown.len()];
    let mut tops = Vec::new();
    for (i, p) in parent.iter().enumerate() {
        match p {
            Some(p) => kids[*p].push(i),
            None => tops.push(i),
        }
    }
    let order = |list: &mut Vec<usize>| {
        list.sort_by_key(|&i| (
                shown[i].1 == SubagentState::Finished,
                started_or_modified(shown[i].0),
                shown[i].0.id.clone(),
            ));
    };
    for list in kids.iter_mut() {
        order(list);
    }
    order(&mut tops);

    // Counted with a stack, not by recursion: a long chain of parents
    // cannot run out of stack.
    fn below(i: usize, kids: &[Vec<usize>]) -> usize {
        let mut count = 0;
        let mut stack: Vec<usize> = kids[i].clone();
        while let Some(k) = stack.pop() {
            count += 1;
            stack.extend_from_slice(&kids[k]);
        }
        count
    }
    fn build(i: usize, level: usize, shown: &[(&SubagentFile, SubagentState)], kids: &[Vec<usize>]) -> SubagentRow {
        let (file, state) = shown[i];
        let status = match state {
            SubagentState::Running => RowStatus::Working(None),
            SubagentState::Stalled => RowStatus::Unknown(None),
            SubagentState::Finished => RowStatus::Done,
        };
        let last_level = level >= SHOWN_DEPTH;
        SubagentRow {
            id: file.id.clone(),
            state,
            display: display(&status),
            status,
            team: file.meta.name.clone(),
            agent_type: file.meta.agent_type.clone(),
            description: file.meta.description.clone(),
            model: file.meta.model.as_deref().map(short_model_name),
            started_at_ms: started_at(file),
            finished_at_ms: (state == SubagentState::Finished).then_some(file.meta_stat.modified_ms),
            children: if last_level { Vec::new() } else { kids[i].iter().map(|&k| build(k, level + 1, shown, kids)).collect() },
            more: if last_level { below(i, kids) } else { 0 },
        }
    }
    tops.iter().map(|&i| build(i, 1, &shown, &kids)).collect()
}

/// How many are running (not stalled, not finished), on any level.
pub fn running_count(files: &[SubagentFile], now_ms: u64) -> usize {
    files.iter().filter(|f| subagent_state(f, now_ms) == Some(SubagentState::Running)).count()
}

/// Each Claude Code row with a session id gets its subagents (`scan` once
/// per row): the tree, the number running, and the state of 契約7 (an idle
/// parent with a running subagent is working). Other rows are left as they
/// are.
pub fn attach_subagents(rows: &mut [AgentRow], scan: &mut dyn FnMut(&str) -> Vec<SubagentFile>, now_ms: u64) {
    for row in rows.iter_mut() {
        if row.kind != "claude" {
            continue;
        }
        let Some(session_id) = row.session_id.as_deref() else {
            continue;
        };
        let files = scan(session_id);
        row.children = subagent_tree(&files, now_ms);
        row.active_children = running_count(&files, now_ms);
        row.status = effective_status(row.status.clone(), row.active_children);
        row.display = display(&row.status);
    }
}
