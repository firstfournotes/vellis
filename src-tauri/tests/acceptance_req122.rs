//! 要件122 ステージ1(Agents の窓に、各セッションの中で動いているサブエージェントを出す)の受け入れテスト — Rust の側。
//! docs/requirements/req-122.md 契約1〜9(ステージ2 の契約10・AC-122-11 と AC-122-10 の実機は対象外)。
//!
//! 判定するもの:
//! - AC-122-1: `meta.json` の読み取りの純関数 `parse_meta` が決まった 7 項目だけを受け、型の違う値・長すぎる値(200 文字を超える)を捨て、
//!   制御文字・見えない文字を整える(`agentType`・`description`・`name` は `sanitize_untrusted_text` を通す)。読み手 `SubagentReader` は
//!   `agent-*.jsonl` を開かない(差し替えたファイルシステムで、`read` の呼び出しが `*.meta.json` だけであることを数える。本物のファイル
//!   システムでも、読めない権限 000 の jsonl の更新時刻が取れる)。何も書かない(読む前と後でフォルダの中身・時刻・権限が同じ・ソースに書く
//!   API が無い)。行の無いセッションの `subagents/` は読まない。大きさと更新時刻の変わらない `meta.json` は読み直さない(契約2)
//! - AC-122-2: `finished` 無し+親の行がある → 動いている。`finished: true` → 終わった。親の行が無い → 読まない・出さない。
//!   会話の記録(jsonl)の更新から 30 分以上 → 止まっている?
//! - AC-122-3: 終わってから 3 分以内(終わった時刻= `meta.json` の更新時刻)は終わった印で出て、3 分を過ぎると消える(時刻は引数で差し替える)
//! - AC-122-4: `parentAgentId` で入れ子(親が見つからない・出していない → セッションの直下)。3 段まで行・4 段目より下は 3 段目の `more` の数だけ。
//!   並びは どの段でも 動いているもの(止まっている? を含む)→ 終わったもの、それぞれ始まった時刻の古い順
//! - AC-122-6(Rust の分): 1 行の材料= 状態(`state`・`status`・`display`)・チームの名前(`team`)・種類・説明・モデルの短い名前・始まった時刻・
//!   終わった時刻。`short_model_name` の表
//! - AC-122-7: 親の行が待機でも、動いているサブエージェント(止まっている? と終わったものは数えない・4 段目より下も数える)があれば作業中。
//!   待ちは作業中より強い。組(`machines_of` → root の組)もこの状態で並ぶ
//! - AC-122-9(Rust の分): tmux・Background・Vellis のタブの行のどれでも、`session_id` があれば同じに付く。Vellis のタブの行でも 7501 の子の記録は
//!   一覧(`children`)にも数(`active_children`)にも使わない(親の状態と msg は 7501 のまま)。Codex の行には付けない
//! - 配線: `agents/mod.rs` の `pub mod subagents;`・`AgentsState::snapshot` が `attach_background_clients` の後・`all_machines_of` の前に
//!   `attach_subagents` を呼ぶ・読み手(`SubagentReader`)は呼ぶたびに作らず持ち続ける(契約2 の「変わったものだけ読み直す」のため)・
//!   `CLAUDE_CONFIG_DIR` を見る
//!
//! ## 実装への約束(公開の形。implementer はこれに従う。名前はこのテストが決めた)
//! 新しいファイル `src-tauri/src/agents/subagents.rs`(`agents/mod.rs` に `pub mod subagents;`):
//! ```rust
//! pub const META_TEXT_MAX_CHARS: usize = 200;          // 文字列の上限(文字数で数える。超えたらその項目を捨てる)
//! pub const STALLED_AFTER_MS: u64 = 30 * 60 * 1000;    // jsonl の更新からこれ以上 → 止まっている?(ちょうどで止まっている?)
//! pub const FINISHED_SHOWN_MS: u64 = 3 * 60 * 1000;    // 終わってからこれ以内は出す(ちょうどまで出す。1 ms 過ぎたら消える)
//! pub const SHOWN_DEPTH: usize = 3;                     // 行を出す段の数
//!
//! #[derive(Clone, Debug, PartialEq, Eq)]
//! pub struct SubagentMeta {                             // meta.json の決まった項目だけ(ほかの項目は読まない)
//!     pub agent_type: Option<String>,                   // `agentType`(sanitize 済み)
//!     pub description: Option<String>,                  // `description`(sanitize 済み・制御文字の無い 1 行)
//!     pub model: Option<String>,                        // `model`(そのまま。短い名前にするのは行を作るとき)
//!     pub spawn_depth: Option<u32>,                     // `spawnDepth`(0 以上の整数だけ)
//!     pub parent_agent_id: Option<String>,              // `parentAgentId`
//!     pub finished: bool,                               // `finished` が JSON の true のときだけ true
//!     pub name: Option<String>,                         // チームの `name`(sanitize 済み)
//! }
//! pub fn parse_meta(bytes: &[u8]) -> Option<SubagentMeta>;   // JSON のオブジェクトでなければ None。項目ごとに型・長さを見て、だめなら None
//! pub fn short_model_name(model: &str) -> String;            // "claude-opus-5-5" → "Opus 5.5"・"opus" → "Opus"・知らない形はそのまま
//! pub fn claude_projects_dir(home: &Path, claude_config_dir: Option<&OsStr>) -> PathBuf;
//!                                                            // CLAUDE_CONFIG_DIR(空でない)があれば <それ>/projects、無ければ <home>/.claude/projects
//!
//! #[derive(Clone, Copy, Debug, PartialEq, Eq)]
//! pub struct FileStat { pub len: u64, pub modified_ms: u64, pub created_ms: Option<u64> }
//! pub trait SubagentFs {                                     // 読み手が触るファイルシステム(テストは差し替える)
//!     fn list(&self, dir: &Path) -> Option<Vec<String>>;     // フォルダの中の名前(フォルダでない・読めない → None)
//!     fn stat(&self, path: &Path) -> Option<FileStat>;       // 開かずに大きさと時刻(symlink_metadata / metadata)
//!     fn read(&self, path: &Path) -> Option<Vec<u8>>;        // ファイルの中身。呼んでよいのは `agent-*.meta.json` だけ
//! }
//! pub struct RealFs;                                         // std::fs での実装(impl SubagentFs for RealFs)
//!
//! #[derive(Clone, Debug, PartialEq)]
//! pub struct SubagentFile {                                  // 1 つのサブエージェントについて読んだもの
//!     pub id: String,                                        // `agent-<id>.meta.json` の <id>
//!     pub meta: SubagentMeta,
//!     pub meta_stat: FileStat,                               // meta.json の大きさと時刻
//!     pub log_stat: Option<FileStat>,                        // `agent-<id>.jsonl` の大きさと時刻(無ければ None。開かない)
//! }
//! pub struct SubagentReader<F: SubagentFs> { .. }            // 中で (大きさ, 更新時刻) が同じ meta.json の解析結果を覚える
//! impl<F: SubagentFs> SubagentReader<F> {
//!     pub fn new(fs: F, projects_dir: PathBuf) -> Self;
//!     /// `<projects_dir>/*/<session_id>/subagents/` の `agent-*.meta.json` ごとに 1 つ(並びは問わない)。session_id が
//!     /// [A-Za-z0-9_-] 以外を含む・空なら、ファイルシステムに触らず空。`subagents/` は 1 回の scan で 1 回だけ list する。
//!     /// 大きさと更新時刻が前の scan と同じ meta.json は read しない。jsonl は stat だけ。
//!     pub fn scan(&mut self, session_id: &str) -> Vec<SubagentFile>;
//! }
//!
//! #[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)] #[serde(rename_all = "snake_case")]
//! pub enum SubagentState { Running, Stalled, Finished }
//! /// None = 出さない(終わってから FINISHED_SHOWN_MS を過ぎた)。finished → Finished(now − meta の更新時刻 ≤ 3 分のとき)。
//! /// それ以外は、jsonl の更新時刻(jsonl が無ければ meta.json の更新時刻)から STALLED_AFTER_MS 以上 → Stalled、未満 → Running。
//! pub fn subagent_state(file: &SubagentFile, now_ms: u64) -> Option<SubagentState>;
//!
//! #[derive(Clone, Debug, PartialEq, Serialize)]
//! pub struct SubagentRow {                                   // JSON の鍵はこの 12 個だけ(TS の写し `SubagentRow` と同じ綴り)
//!     pub id: String,
//!     pub state: SubagentState,                              // "running" / "stalled" / "finished"
//!     pub status: RowStatus,                                 // Running → Working(None)・Stalled → Unknown(None)・Finished → Done
//!     pub display: StatusDisplay,                            // display(&status)(要件94 契約6 の印)
//!     pub team: Option<String>,                              // meta の name
//!     pub agent_type: Option<String>,
//!     pub description: Option<String>,
//!     pub model: Option<String>,                             // short_model_name(meta.model)
//!     pub started_at_ms: Option<u64>,                        // meta.json と jsonl の作られた時刻の早い方(どちらも無ければ: 終わっていないものは meta の更新時刻・
//!                                                            // 終わったものは None=経過を出さない。要件122 ステージ2 で Option に改めた。acceptance_req122_stage2.rs)
//!     pub finished_at_ms: Option<u64>,                       // Finished のとき meta.json の更新時刻
//!     pub children: Vec<SubagentRow>,                        // 3 段目では空
//!     pub more: usize,                                       // 3 段目の行だけ: その下(4 段目より下)に出していない数
//! }
//! pub fn subagent_tree(files: &[SubagentFile], now_ms: u64) -> Vec<SubagentRow>;  // 出すものだけ・入れ子・並び・段の上限
//! pub fn running_count(files: &[SubagentFile], now_ms: u64) -> usize;            // Running の数(段を問わない)
//! /// kind が "claude" で session_id のある行ごとに scan(session_id) を 1 回呼び、children = subagent_tree・
//! /// active_children = running_count・status = effective_status(status, active_children)・display = display(&status)。
//! /// ほかの行(Codex・session_id の無い行)は scan を呼ばず children 空・active_children 0 のまま。
//! pub fn attach_subagents(rows: &mut [AgentRow], scan: &mut dyn FnMut(&str) -> Vec<SubagentFile>, now_ms: u64);
//! ```
//! `table::AgentRow` の `children` は `Vec<SubagentRow>` に変わる(欄の名前 `children`・`active_children` はそのまま。
//! 7501 の子の記録から作る `ChildRow` は行に入れない)。`merge_rows`・Codex の行は `children` を空・`active_children` を 0 にし、
//! 状態の子の数に 7501 の子を数えない(7501 の根の記録の状態・msg は今のまま)。
//! `AgentsState::snapshot` は `SubagentReader<RealFs>` を持ち続け(Inner に置く)、`attach_background_clients` の後・`all_machines_of` の前に
//! `attach_subagents(&mut rows, &mut |sid| reader.scan(sid), now)` を呼ぶ。projects_dir は `claude_projects_dir(home, CLAUDE_CONFIG_DIR)`。
//!
//! ## 赤の源
//! `vellis_lib::agents::subagents` が無いので、このファイルはコンパイルで赤(ほかの統合テストのバイナリは巻き込まない)。
//!
//! ## 判断の記録(test-writer 2026-12-21)
//! - 始まった時刻: 契約6 は「meta.json ができた時刻」と書くが、この Mac の実物(2026-12-21 に 8 つを `stat` で見た)では、終わったときに
//!   meta.json が置き換えられ、作られた時刻が終わった時刻と同じになる(jsonl の作られた時刻が本当の始まり)。文字どおりだと終わったものの
//!   「掛かった時間」がいつも 0 になるので、始まった時刻= meta.json と jsonl の作られた時刻の早い方(どちらも開かずに取れる時刻)にした。
//!   jsonl は開かない(契約1)のまま
//! - 止まっている? は「動いているもの」の組に入れて並べる(契約3 で動いているものの中の印として書かれている)。親の状態には数えない(契約7)
//! - 親が出ていない(見つからない・3 分を過ぎて消えた)サブエージェントは、セッションの直下に出す。parentAgentId の循環も直下に置いてよい(止まること・
//!   1 回ずつ出ることだけを見る)
//! - 型の違う `finished`(文字列の "true" など)は「無い」と同じ=動いているものにする(契約1「型が違う値は捨てる」)
//! - 長さは捨てる前の文字列の文字数で数える(ちょうど 200 は受ける)。整えた結果が空になったものは None
//! - 7501 の子の記録を読む `program_status::active_child_count` は残してよい(Codex の 7501 の扱いは今のまま)。行の状態の子の数にだけ使わない

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use vellis_lib::agents::claude_cli::{ClaudeSession, SessionKind, SessionStatus};
use vellis_lib::agents::process::{ProcessFacts, TerminalShell};
use vellis_lib::agents::program_status::{ProgramStatusRecord, RecordState};
use vellis_lib::agents::subagents::{
    attach_subagents, claude_projects_dir, parse_meta, running_count, short_model_name, subagent_state, subagent_tree,
    FileStat, RealFs, SubagentFile, SubagentFs, SubagentMeta, SubagentReader, SubagentRow, SubagentState,
    FINISHED_SHOWN_MS, MAX_SUBAGENTS, META_TEXT_MAX_CHARS, MISSING_RECHECK_MS, SHOWN_DEPTH, STALLED_AFTER_MS,
};
use vellis_lib::agents::table::{
    display, machines_of, merge_rows, sanitize_untrusted_text, AgentRow, MergeInput, Origin, RowStatus, TerminalRecords,
};

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const NOW: u64 = 1_796_400_000_000;
const SID_A: &str = "6ee1d7c9-6034-4180-8db9-0701bff08131";
const SID_B: &str = "c7e2a9f4-1b3d-4c5e-9f60-a1b2c3d4e5f6";
const MIN: u64 = 60_000;

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn code_of(rel: &str) -> String {
    strip_line_comments(&std::fs::read_to_string(manifest_dir().join(rel)).unwrap_or_default())
}

fn strip_line_comments(src: &str) -> String {
    src.lines()
        .map(|line| match line.find("//") {
            Some(i) if i == 0 || !line[..i].ends_with(':') => &line[..i],
            _ => line,
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn meta() -> SubagentMeta {
    SubagentMeta {
        agent_type: Some("general-purpose".into()),
        description: Some("look around".into()),
        model: Some("claude-sonnet-5-5".into()),
        spawn_depth: Some(1),
        parent_agent_id: None,
        finished: false,
        name: None,
    }
}

/// 動いているサブエージェント 1 つ: `started` に meta.json と jsonl ができ、jsonl は 1 秒前に書かれた。
fn sub(id: &str, started: u64) -> SubagentFile {
    SubagentFile {
        id: id.to_string(),
        meta: SubagentMeta { description: Some(format!("task {id}")), ..meta() },
        meta_stat: FileStat { len: 300, modified_ms: started, created_ms: Some(started) },
        log_stat: Some(FileStat { len: 4_000, modified_ms: NOW - 1_000, created_ms: Some(started) }),
    }
}

/// `at` に終わった: meta.json は `finished: true` で置き換わる(作られた時刻も `at` になる=この Mac の実物の形)。
fn finished_at(mut f: SubagentFile, at: u64) -> SubagentFile {
    f.meta.finished = true;
    f.meta_stat = FileStat { len: 320, modified_ms: at, created_ms: Some(at) };
    if let Some(log) = f.log_stat.as_mut() {
        log.modified_ms = at.saturating_sub(500);
    }
    f
}

fn last_log(mut f: SubagentFile, at: u64) -> SubagentFile {
    f.log_stat.as_mut().expect("a jsonl").modified_ms = at;
    f
}

fn under(mut f: SubagentFile, parent: &str) -> SubagentFile {
    f.meta.parent_agent_id = Some(parent.to_string());
    f
}

fn ids(rows: &[SubagentRow]) -> Vec<&str> {
    rows.iter().map(|r| r.id.as_str()).collect()
}

fn find<'a>(rows: &'a [SubagentRow], id: &str) -> Option<&'a SubagentRow> {
    for r in rows {
        if r.id == id {
            return Some(r);
        }
        if let Some(found) = find(&r.children, id) {
            return Some(found);
        }
    }
    None
}

/// 木の中の行の数と、`more` の合計。
fn counted(rows: &[SubagentRow]) -> (usize, usize) {
    rows.iter().fold((0, 0), |(n, m), r| {
        let (cn, cm) = counted(&r.children);
        (n + 1 + cn, m + r.more + cm)
    })
}

fn agent_row(key: &str, kind: &'static str, origin: Origin, status: RowStatus, session_id: Option<&str>) -> AgentRow {
    AgentRow {
        key: key.to_string(),
        kind,
        origin,
        display: display(&status),
        status,
        name: key.to_string(),
        cwd: None,
        session_id: session_id.map(str::to_string),
        pid: None,
        started_at_ms: None,
        changed_at_ms: NOW - MIN,
        msg: None,
        children: Vec::new(),
        active_children: 0,
        usage: None,
        root: None,
    }
}

fn tmux() -> Origin {
    Origin::Tmux { tty: Some("ttys003".into()), session: Some("vellis-2".into()) }
}

// ---- 差し替えのファイルシステム(呼び出しを数える) --------------------------------------------

#[derive(Clone, Debug, PartialEq)]
enum Call {
    List(PathBuf),
    Stat(PathBuf),
    Read(PathBuf),
}

impl Call {
    fn path(&self) -> &Path {
        match self {
            Call::List(p) | Call::Stat(p) | Call::Read(p) => p,
        }
    }
}

#[derive(Clone, Debug)]
enum Node {
    Dir,
    File { stat: FileStat, bytes: Vec<u8> },
}

#[derive(Clone, Default)]
struct FakeFs {
    nodes: Arc<Mutex<BTreeMap<PathBuf, Node>>>,
    calls: Arc<Mutex<Vec<Call>>>,
}

impl FakeFs {
    fn add_dir(&self, path: &Path) {
        let mut nodes = self.nodes.lock().unwrap();
        for anc in path.ancestors() {
            if anc.as_os_str().is_empty() {
                break;
            }
            nodes.entry(anc.to_path_buf()).or_insert(Node::Dir);
        }
    }
    fn add_file(&self, path: &Path, bytes: &[u8], stat: FileStat) {
        self.add_dir(path.parent().unwrap());
        self.nodes.lock().unwrap().insert(path.to_path_buf(), Node::File { stat, bytes: bytes.to_vec() });
    }
    fn remove(&self, path: &Path) {
        self.nodes.lock().unwrap().remove(path);
    }
    fn calls(&self) -> Vec<Call> {
        self.calls.lock().unwrap().clone()
    }
    fn clear_calls(&self) {
        self.calls.lock().unwrap().clear();
    }
    fn reads(&self) -> Vec<PathBuf> {
        self.calls().into_iter().filter_map(|c| if let Call::Read(p) = c { Some(p) } else { None }).collect()
    }
}

impl SubagentFs for FakeFs {
    fn list(&self, dir: &Path) -> Option<Vec<String>> {
        self.calls.lock().unwrap().push(Call::List(dir.to_path_buf()));
        let nodes = self.nodes.lock().unwrap();
        if !matches!(nodes.get(dir), Some(Node::Dir)) {
            return None;
        }
        Some(
            nodes
                .keys()
                .filter(|p| p.parent() == Some(dir))
                .map(|p| p.file_name().unwrap().to_string_lossy().into_owned())
                .collect(),
        )
    }
    fn stat(&self, path: &Path) -> Option<FileStat> {
        self.calls.lock().unwrap().push(Call::Stat(path.to_path_buf()));
        match self.nodes.lock().unwrap().get(path)? {
            Node::Dir => Some(FileStat { len: 0, modified_ms: 0, created_ms: None }),
            Node::File { stat, .. } => Some(*stat),
        }
    }
    fn read(&self, path: &Path) -> Option<Vec<u8>> {
        self.calls.lock().unwrap().push(Call::Read(path.to_path_buf()));
        match self.nodes.lock().unwrap().get(path)? {
            Node::Dir => None,
            Node::File { bytes, .. } => Some(bytes.clone()),
        }
    }
}

const PROJECTS: &str = "/home/u/.claude/projects";
/// cwd から作った名前と一致しない project のフォルダ(契約1 の `*`: どの project の下でも見つける)。
const PROJECT_A: &str = "-Users-u-w-somewhere-else";
const PROJECT_B: &str = "-Users-u-w-other";
const AGENT_1: &str = "a0e1d2c3b4a5f6e7d";
const AGENT_2: &str = "a1b2c3d4e5f6a7b8c";

fn subagents_dir(project: &str, sid: &str) -> PathBuf {
    Path::new(PROJECTS).join(project).join(sid).join("subagents")
}

fn meta_bytes(agent_type: &str, extra: serde_json::Value) -> Vec<u8> {
    let mut v = serde_json::json!({
        "agentType": agent_type,
        "description": format!("{agent_type} at work"),
        "model": "claude-opus-5-5",
        "spawnDepth": 1,
        "requestShape": "background",
        "toolUseId": "toolu_01ABC",
        "isBuiltIn": false,
    });
    for (k, val) in extra.as_object().unwrap() {
        v[k] = val.clone();
    }
    serde_json::to_vec(&v).unwrap()
}

/// 2 つの session(SID_A は PROJECT_A・SID_B は PROJECT_B)。SID_A の subagents/ に 2 つのサブエージェント(meta.json + jsonl)と関係ないファイル、
/// session の会話の記録(`<sid>.jsonl`)も置く。
fn fake_tree() -> FakeFs {
    let fs = FakeFs::default();
    let a = subagents_dir(PROJECT_A, SID_A);
    fs.add_file(
        &a.join(format!("agent-{AGENT_1}.meta.json")),
        &meta_bytes("test-writer", serde_json::json!({})),
        FileStat { len: 310, modified_ms: NOW - 5 * MIN, created_ms: Some(NOW - 5 * MIN) },
    );
    fs.add_file(
        &a.join(format!("agent-{AGENT_1}.jsonl")),
        b"{\"secret\":\"the conversation\"}\n",
        FileStat { len: 90_000, modified_ms: NOW - 2_000, created_ms: Some(NOW - 5 * MIN) },
    );
    fs.add_file(
        &a.join(format!("agent-{AGENT_2}.meta.json")),
        &meta_bytes("test-runner", serde_json::json!({ "finished": true })),
        FileStat { len: 330, modified_ms: NOW - MIN, created_ms: Some(NOW - MIN) },
    );
    fs.add_file(
        &a.join(format!("agent-{AGENT_2}.jsonl")),
        b"{\"secret\":\"more conversation\"}\n",
        FileStat { len: 40_000, modified_ms: NOW - MIN, created_ms: Some(NOW - 4 * MIN) },
    );
    fs.add_file(&a.join("README.md"), b"not a subagent", FileStat { len: 14, modified_ms: NOW, created_ms: Some(NOW) });
    fs.add_file(
        &Path::new(PROJECTS).join(PROJECT_A).join(format!("{SID_A}.jsonl")),
        b"{\"secret\":\"the session\"}\n",
        FileStat { len: 900_000, modified_ms: NOW - 1_000, created_ms: Some(NOW - 60 * MIN) },
    );
    let b = subagents_dir(PROJECT_B, SID_B);
    fs.add_file(
        &b.join("agent-bbbbbbbbbbbbbbbbb.meta.json"),
        &meta_bytes("Explore", serde_json::json!({})),
        FileStat { len: 300, modified_ms: NOW - MIN, created_ms: Some(NOW - MIN) },
    );
    fs.add_file(
        &b.join("agent-bbbbbbbbbbbbbbbbb.jsonl"),
        b"{}\n",
        FileStat { len: 3, modified_ms: NOW - MIN, created_ms: Some(NOW - MIN) },
    );
    fs
}

fn by_id(files: Vec<SubagentFile>) -> BTreeMap<String, SubagentFile> {
    files.into_iter().map(|f| (f.id.clone(), f)).collect()
}

// ---------------------------------------------------------------------------
// AC-122-1 読むもの — meta.json の読み取りの純関数
// ---------------------------------------------------------------------------

/// 1. 実物の形(2026-12-18 にこの Mac で数えた項目): 決まった 7 項目だけを受け、ほかの項目(toolUseId・requestShape・worktree など)は持たない。
#[test]
fn ac122_1_parse_meta_takes_the_named_fields_of_the_real_shape() {
    let finished = r#"{"agentType":"test-writer","description":"テストの下書きを作る","model":"claude-opus-5-5","spawnDepth":2,"parentAgentId":"a5d4c3b2a1f0e9d87","requestShape":"background","finished":true,"toolUseId":"toolu_01XYZ","isBuiltIn":false,"pickedEffortModel":"claude-opus-5-5","spawnedWithWorktree":true,"inheritedWorktreePath":"/Users/u/w/.claude/worktrees/x","requestNonInteractive":true,"modelNotNamed":false}"#
    .as_bytes();
    assert_eq!(
        parse_meta(finished),
        Some(SubagentMeta {
            agent_type: Some("test-writer".into()),
            description: Some("テストの下書きを作る".into()),
            model: Some("claude-opus-5-5".into()),
            spawn_depth: Some(2),
            parent_agent_id: Some("a5d4c3b2a1f0e9d87".into()),
            finished: true,
            name: None,
        })
    );
    // 動いている間は `finished` が無い
    let running = br#"{"agentType":"codex:codex-rescue","description":"second opinion","model":"opus","spawnDepth":1,"isBuiltIn":false}"#;
    let m = parse_meta(running).expect("a running meta.json");
    assert!(!m.finished, "no `finished`: running");
    assert_eq!(m.agent_type.as_deref(), Some("codex:codex-rescue"), "a plugin's agent type stays as written");
    assert_eq!(m.parent_agent_id, None);
    // チームのもの(name・teamName・color。finished が無い)
    let team = br#"{"agentType":"reviewer","description":"review","model":"claude-fable-5-2","name":"alpha","teamName":"loop","color":"blue","spawnDepth":0,"permissionMode":"default"}"#;
    let m = parse_meta(team).expect("a team meta.json");
    assert_eq!(m.name.as_deref(), Some("alpha"));
    assert_eq!(m.spawn_depth, Some(0));
    assert!(!m.finished);
}

/// 2. 型の違う値は捨てる(その項目だけ None。`finished` は false)。
#[test]
fn ac122_1_parse_meta_drops_values_of_the_wrong_type() {
    let wrong = br#"{"agentType":7,"description":["x"],"model":{"a":1},"spawnDepth":"2","parentAgentId":12,"finished":"true","name":false}"#;
    assert_eq!(
        parse_meta(wrong),
        Some(SubagentMeta {
            agent_type: None,
            description: None,
            model: None,
            spawn_depth: None,
            parent_agent_id: None,
            finished: false,
            name: None,
        })
    );
    for depth in ["-1", "1.5", "null", "true", "99999999999999999999"] {
        let text = format!(r#"{{"agentType":"x","spawnDepth":{depth}}}"#);
        assert_eq!(parse_meta(text.as_bytes()).expect("an object").spawn_depth, None, "spawnDepth {depth}");
    }
    for finished in ["1", "null", "\"yes\"", "false"] {
        let text = format!(r#"{{"agentType":"x","finished":{finished}}}"#);
        assert!(!parse_meta(text.as_bytes()).expect("an object").finished, "finished {finished} is not true");
    }
}

/// 3. 長すぎる値(200 文字を超える)は捨てる。ちょうど 200 文字は受ける。数えるのは文字(バイトでない)。
#[test]
fn ac122_1_parse_meta_drops_values_longer_than_200_characters() {
    assert_eq!(META_TEXT_MAX_CHARS, 200);
    let long = "a".repeat(META_TEXT_MAX_CHARS + 1);
    let max = "ü".repeat(META_TEXT_MAX_CHARS);
    let japanese = "説".repeat(META_TEXT_MAX_CHARS);
    let v = serde_json::json!({
        "agentType": max, "description": long, "model": long, "parentAgentId": long, "name": japanese,
    });
    let m = parse_meta(&serde_json::to_vec(&v).unwrap()).expect("an object");
    assert_eq!(m.agent_type.as_deref(), Some(max.as_str()), "exactly 200 characters (400 bytes) is kept");
    assert_eq!(m.name.as_deref(), Some(japanese.as_str()), "exactly 200 characters (600 bytes) is kept");
    assert_eq!(m.description, None, "201 characters: dropped");
    assert_eq!(m.model, None, "201 characters: dropped");
    assert_eq!(m.parent_agent_id, None, "201 characters: dropped");
}

/// 4. 制御文字・見えない文字: 種類・説明・チームの名前は sanitize_untrusted_text を通す。説明は 1 行(制御文字が無い)。整えて空なら None。
///    モデルと親の id は、整えるか捨てる(制御文字・見えない文字を残さない)。
#[test]
fn ac122_1_parse_meta_cleans_control_and_invisible_characters() {
    let rlo = "\u{202E}gnirts\u{200B}x";
    let v = serde_json::json!({
        "agentType": "test\u{2066}-writer",
        "description": rlo,
        "name": "al\u{0007}pha",
        "model": "claude-opus\u{1b}[31m-5-5",
        "parentAgentId": "ab\u{0}cd\u{200F}",
    });
    let m = parse_meta(&serde_json::to_vec(&v).unwrap()).expect("an object");
    assert_eq!(m.agent_type.as_deref(), Some(sanitize_untrusted_text("test\u{2066}-writer").as_str()));
    assert_eq!(m.agent_type.as_deref(), Some("test-writer"));
    assert_eq!(m.description.as_deref(), Some(sanitize_untrusted_text(rlo).as_str()));
    assert_eq!(m.name.as_deref(), Some("alpha"));
    let bad = |c: char| c.is_control() || matches!(c, '\u{200B}'..='\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}' | '\u{FEFF}');
    for (what, value) in [("model", &m.model), ("parentAgentId", &m.parent_agent_id)] {
        if let Some(value) = value {
            assert!(!value.chars().any(bad), "{what} keeps no control / invisible character: {value:?}");
        }
    }

    let multi = serde_json::json!({ "agentType": "x", "description": "line one\nline two\ttab\r\n" });
    let d = parse_meta(&serde_json::to_vec(&multi).unwrap()).unwrap().description.expect("kept");
    assert!(!d.chars().any(char::is_control), "one line: {d:?}");
    assert!(d.starts_with("line one") && d.contains("line two") && d.trim_end().ends_with("tab"), "{d:?}");

    let empty = serde_json::json!({ "agentType": "\u{200B}", "description": "\u{200B}\u{FEFF}\u{2060}", "name": "\u{202E}" });
    let m = parse_meta(&serde_json::to_vec(&empty).unwrap()).unwrap();
    assert_eq!((m.agent_type, m.description, m.name), (None, None, None), "nothing left after cleaning: None");
}

/// 5. JSON のオブジェクトでなければ None(壊れたファイル・配列・文字列・空)。
#[test]
fn ac122_1_parse_meta_needs_a_json_object() {
    for text in [&b"not json"[..], b"[1,2]", b"\"agentType\"", b"", b"{\"agentType\":", b"null", &[0xff, 0xfe, 0x00][..]] {
        assert_eq!(parse_meta(text), None, "{:?}", String::from_utf8_lossy(text));
    }
    assert!(parse_meta(b"{}").is_some(), "an empty object is a meta.json with nothing in it");
}

/// 6. 置き場: CLAUDE_CONFIG_DIR(空でない)があればその下の projects、無ければ <home>/.claude/projects。
#[test]
fn ac122_1_the_projects_folder_follows_claude_config_dir() {
    let home = Path::new("/Users/u");
    assert_eq!(claude_projects_dir(home, None), PathBuf::from("/Users/u/.claude/projects"));
    assert_eq!(claude_projects_dir(home, Some(OsStr::new(""))), PathBuf::from("/Users/u/.claude/projects"), "an empty value is not set");
    assert_eq!(claude_projects_dir(home, Some(OsStr::new("/opt/cc"))), PathBuf::from("/opt/cc/projects"));
}

// ---------------------------------------------------------------------------
// AC-122-1・契約2 — 読み手(差し替えたファイルシステム)
// ---------------------------------------------------------------------------

/// 7. どの project の下でも sessionId のフォルダの subagents/ を見つけ、meta.json の中身と、meta.json・jsonl の大きさと時刻を返す。
#[test]
fn ac122_1_reader_finds_the_session_under_any_project_and_returns_meta_and_times() {
    let fs = fake_tree();
    let mut reader = SubagentReader::new(fs.clone(), PathBuf::from(PROJECTS));
    let files = by_id(reader.scan(SID_A));
    assert_eq!(files.keys().map(String::as_str).collect::<Vec<_>>(), vec![AGENT_1, AGENT_2], "one per agent-*.meta.json; README.md is not one");
    let one = &files[AGENT_1];
    assert_eq!(one.meta.agent_type.as_deref(), Some("test-writer"));
    assert_eq!(one.meta.description.as_deref(), Some("test-writer at work"));
    assert!(!one.meta.finished);
    assert_eq!(one.meta_stat, FileStat { len: 310, modified_ms: NOW - 5 * MIN, created_ms: Some(NOW - 5 * MIN) });
    assert_eq!(one.log_stat, Some(FileStat { len: 90_000, modified_ms: NOW - 2_000, created_ms: Some(NOW - 5 * MIN) }));
    let two = &files[AGENT_2];
    assert!(two.meta.finished);
    assert_eq!(two.meta_stat.modified_ms, NOW - MIN);
    assert_eq!(two.log_stat.map(|s| s.created_ms), Some(Some(NOW - 4 * MIN)));
}

/// 8. jsonl を開かない: read を呼ぶのは subagents/ の `agent-*.meta.json` だけ(会話の記録・セッションの記録・関係ないファイルは読まない)。
#[test]
fn ac122_1_reader_never_opens_a_jsonl() {
    let fs = fake_tree();
    let mut reader = SubagentReader::new(fs.clone(), PathBuf::from(PROJECTS));
    let _ = reader.scan(SID_A);
    let reads = fs.reads();
    assert!(!reads.is_empty(), "the meta.json files are read");
    let dir = subagents_dir(PROJECT_A, SID_A);
    for path in &reads {
        let name = path.file_name().unwrap().to_string_lossy();
        assert!(name.starts_with("agent-") && name.ends_with(".meta.json"), "only agent-*.meta.json is read: {}", path.display());
        assert_eq!(path.parent(), Some(dir.as_path()), "only the session's own subagents/: {}", path.display());
    }
    assert!(reads.iter().all(|p| !p.to_string_lossy().ends_with(".jsonl")), "no jsonl is opened: {reads:?}");
    let stat_logs: Vec<_> = fs.calls().into_iter().filter(|c| matches!(c, Call::Stat(p) if p.to_string_lossy().ends_with(".jsonl"))).collect();
    assert!(!stat_logs.is_empty(), "the jsonl is looked at by its times only (stat)");
}

/// 9. 行の無いセッションの subagents/ は読まない(scan に渡したセッションだけ)。
#[test]
fn ac122_1_reader_touches_only_the_session_it_is_asked_for() {
    let fs = fake_tree();
    let mut reader = SubagentReader::new(fs.clone(), PathBuf::from(PROJECTS));
    let _ = reader.scan(SID_A);
    for call in fs.calls() {
        assert!(!call.path().to_string_lossy().contains(SID_B), "the other session is not touched: {call:?}");
        assert!(call.path().starts_with(PROJECTS), "nothing outside the projects folder: {call:?}");
    }
}

/// 10. 契約2: subagents/ は 1 回の scan で 1 回だけ list する。大きさと更新時刻の変わらない meta.json は読み直さない。変わったもの・
///     新しいものだけ読む。消えたものは出ない。
#[test]
fn ac122_1_reader_reads_again_only_what_changed() {
    let fs = fake_tree();
    let dir = subagents_dir(PROJECT_A, SID_A);
    let mut reader = SubagentReader::new(fs.clone(), PathBuf::from(PROJECTS));
    let first = by_id(reader.scan(SID_A));
    assert_eq!(fs.reads().len(), 2, "the first scan reads both meta.json");

    fs.clear_calls();
    let second = by_id(reader.scan(SID_A));
    assert_eq!(second, first, "nothing changed: the same answer");
    assert_eq!(fs.reads(), Vec::<PathBuf>::new(), "nothing changed: no meta.json is read again");
    let lists = fs.calls().into_iter().filter(|c| *c == Call::List(dir.clone())).count();
    assert_eq!(lists, 1, "subagents/ is listed once per scan");

    // AGENT_1 が終わった(meta.json が置き換わり、大きさと時刻が変わる)
    let one = dir.join(format!("agent-{AGENT_1}.meta.json"));
    fs.add_file(
        &one,
        &meta_bytes("test-writer", serde_json::json!({ "finished": true })),
        FileStat { len: 325, modified_ms: NOW, created_ms: Some(NOW) },
    );
    // 新しいサブエージェント
    let three = dir.join("agent-a3333333333333333.meta.json");
    fs.add_file(&three, &meta_bytes("implementer", serde_json::json!({})), FileStat { len: 300, modified_ms: NOW, created_ms: Some(NOW) });
    fs.clear_calls();
    let third = by_id(reader.scan(SID_A));
    let mut reads = fs.reads();
    reads.sort();
    assert_eq!(reads, vec![one.clone(), three.clone()], "only the changed and the new meta.json are read");
    assert!(third[AGENT_1].meta.finished, "the changed one is read again");
    assert_eq!(third["a3333333333333333"].meta.agent_type.as_deref(), Some("implementer"));
    assert_eq!(third[AGENT_2], first[AGENT_2], "the unchanged one is kept as it was");

    // 時刻だけ変わった(大きさは同じ)ものも読み直す
    fs.add_file(&one, &meta_bytes("test-writer", serde_json::json!({ "finished": true, "description": "x" })), FileStat { len: 325, modified_ms: NOW + 5, created_ms: Some(NOW) });
    fs.clear_calls();
    let _ = reader.scan(SID_A);
    assert_eq!(fs.reads(), vec![one.clone()], "a new modification time: read again");

    // 消えたもの
    fs.remove(&three);
    fs.clear_calls();
    let fourth = by_id(reader.scan(SID_A));
    assert!(!fourth.contains_key("a3333333333333333"), "a removed meta.json is gone");
    assert!(fs.reads().is_empty());
}

/// 11. sessionId に使えない文字があれば、ファイルシステムに触らずに空(パスを外へ出さない)。subagents/ の無いセッションも空。
#[test]
fn ac122_1_reader_refuses_an_unsafe_session_id_and_survives_a_missing_folder() {
    let fs = fake_tree();
    let mut reader = SubagentReader::new(fs.clone(), PathBuf::from(PROJECTS));
    for sid in ["", ".", "..", "../x", "a/b", "/etc", "6ee1d7c9/../../..", "a\0b", "a b", "~"] {
        fs.clear_calls();
        assert!(reader.scan(sid).is_empty(), "{sid:?}");
        assert_eq!(fs.calls(), Vec::<Call>::new(), "{sid:?}: the file system is not touched");
    }
    assert!(reader.scan("0f0f0f0f-0000-0000-0000-000000000000").is_empty(), "a session without subagents/ has none");
}

// ---------------------------------------------------------------------------
// AC-122-1 — 本物のファイルシステム(RealFs・一時フォルダに実物の形を作る)
// ---------------------------------------------------------------------------

fn ms_of(t: SystemTime) -> u64 {
    t.duration_since(UNIX_EPOCH).unwrap().as_millis() as u64
}

/// フォルダの中のすべて(名前・種類・大きさ・更新時刻・権限・読めるファイルの中身)。
fn tree_state(root: &Path) -> BTreeMap<PathBuf, (bool, u64, u128, u32, Option<Vec<u8>>)> {
    use std::os::unix::fs::PermissionsExt;
    let mut out = BTreeMap::new();
    fn walk(dir: &Path, out: &mut BTreeMap<PathBuf, (bool, u64, u128, u32, Option<Vec<u8>>)>) {
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            let md = std::fs::symlink_metadata(&path).unwrap();
            let mtime = md.modified().unwrap().duration_since(UNIX_EPOCH).unwrap().as_nanos();
            let mode = md.permissions().mode();
            let content = if md.is_file() { std::fs::read(&path).ok() } else { None };
            out.insert(path.clone(), (md.is_dir(), md.len(), mtime, mode, content));
            if md.is_dir() {
                walk(&path, out);
            }
        }
    }
    walk(root, &mut out);
    out
}

/// 12. RealFs: 一時フォルダの実物の形を読む。jsonl は読めない権限(000)にしても更新時刻が取れる(開かずに見ている)。
///     読む前と後で、フォルダの中身・大きさ・時刻・権限が同じ(何も書かない)。
#[test]
fn ac122_1_real_files_are_read_without_opening_the_jsonl_and_nothing_is_written() {
    use std::os::unix::fs::PermissionsExt;
    let home = tempfile::tempdir().unwrap();
    let projects = claude_projects_dir(home.path(), None);
    let dir = projects.join(PROJECT_A).join(SID_A).join("subagents");
    std::fs::create_dir_all(&dir).unwrap();
    let meta_path = dir.join(format!("agent-{AGENT_1}.meta.json"));
    let meta_text = meta_bytes("test-writer", serde_json::json!({ "name": "alpha" }));
    std::fs::write(&meta_path, &meta_text).unwrap();
    let log_path = dir.join(format!("agent-{AGENT_1}.jsonl"));
    std::fs::write(&log_path, b"{\"secret\":\"conversation\"}\n").unwrap();
    let log_time = UNIX_EPOCH + Duration::from_millis(1_797_000_000_123);
    std::fs::File::options().write(true).open(&log_path).unwrap().set_modified(log_time).unwrap();
    std::fs::set_permissions(&log_path, std::fs::Permissions::from_mode(0o000)).unwrap();
    std::fs::write(projects.join(PROJECT_A).join(format!("{SID_A}.jsonl")), b"{}\n").unwrap();

    let before = tree_state(home.path());
    let mut reader = SubagentReader::new(RealFs, projects.clone());
    let files = reader.scan(SID_A);
    let again = reader.scan(SID_A);
    let after = tree_state(home.path());
    std::fs::set_permissions(&log_path, std::fs::Permissions::from_mode(0o644)).unwrap();

    assert_eq!(files.len(), 1, "{files:?}");
    assert_eq!(again, files);
    let f = &files[0];
    assert_eq!(f.id, AGENT_1);
    assert_eq!(f.meta.agent_type.as_deref(), Some("test-writer"));
    assert_eq!(f.meta.name.as_deref(), Some("alpha"));
    assert_eq!(f.meta_stat.len, meta_text.len() as u64);
    let meta_mtime = ms_of(std::fs::metadata(&meta_path).unwrap().modified().unwrap());
    assert_eq!(f.meta_stat.modified_ms, meta_mtime);
    let log = f.log_stat.expect("the jsonl's times, though it cannot be opened");
    assert_eq!(log.modified_ms, ms_of(log_time), "the jsonl's modification time");
    if cfg!(target_os = "macos") {
        assert!(f.meta_stat.created_ms.is_some() && log.created_ms.is_some(), "APFS keeps the creation time");
    }
    assert_eq!(before, after, "nothing is written, renamed, touched or made");
}

// ---------------------------------------------------------------------------
// AC-122-2 動いているもの・AC-122-3 出すもの
// ---------------------------------------------------------------------------

/// 13. finished 無し → 動いている。jsonl の更新から 30 分以上 → 止まっている?(ちょうど 30 分で止まっている?・1 ms 手前は動いている)。
#[test]
fn ac122_2_running_and_stalled_by_the_jsonl_time() {
    assert_eq!(STALLED_AFTER_MS, 30 * 60 * 1000);
    let r = sub("r", NOW - 10 * MIN);
    assert_eq!(subagent_state(&r, NOW), Some(SubagentState::Running));
    let s = last_log(sub("s", NOW - 60 * MIN), NOW - STALLED_AFTER_MS);
    assert_eq!(subagent_state(&s, NOW), Some(SubagentState::Stalled), "exactly 30 minutes");
    let s2 = last_log(sub("s2", NOW - 60 * MIN), NOW - STALLED_AFTER_MS + 1);
    assert_eq!(subagent_state(&s2, NOW), Some(SubagentState::Running), "1 ms short of 30 minutes");
    // 止まっているかどうかは jsonl の時刻で見る(meta.json は始まってから書かれないことがある)
    let mut quiet_meta = sub("q", NOW - 60 * MIN);
    quiet_meta.meta_stat.modified_ms = NOW - 60 * MIN;
    assert_eq!(subagent_state(&quiet_meta, NOW), Some(SubagentState::Running), "the jsonl was written a second ago");
}

/// 14. finished: true → 終わった(3 分以内)。3 分を 1 ms でも過ぎたら出さない(None)。終わった時刻= meta.json の更新時刻。
#[test]
fn ac122_3_finished_stays_three_minutes_then_goes() {
    assert_eq!(FINISHED_SHOWN_MS, 3 * 60 * 1000);
    let f = finished_at(sub("f", NOW - 10 * MIN), NOW - FINISHED_SHOWN_MS);
    assert_eq!(subagent_state(&f, NOW - FINISHED_SHOWN_MS), Some(SubagentState::Finished), "just finished");
    assert_eq!(subagent_state(&f, NOW - MIN), Some(SubagentState::Finished), "2 minutes after");
    assert_eq!(subagent_state(&f, NOW), Some(SubagentState::Finished), "exactly 3 minutes");
    assert_eq!(subagent_state(&f, NOW + 1), None, "3 minutes and 1 ms: gone");
    // 終わったものは、jsonl が古くても止まっている? にならない
    let old_log = last_log(f.clone(), NOW - 2 * STALLED_AFTER_MS);
    assert_eq!(subagent_state(&old_log, NOW), Some(SubagentState::Finished));

    let shown = subagent_tree(&[f.clone()], NOW);
    assert_eq!(ids(&shown), vec!["f"]);
    let row = &shown[0];
    assert_eq!(row.state, SubagentState::Finished);
    assert_eq!(row.status, RowStatus::Done);
    assert_eq!(row.display, display(&RowStatus::Done));
    assert_eq!(row.display.symbol, "✓", "the finished mark");
    assert_eq!(row.finished_at_ms, Some(NOW - FINISHED_SHOWN_MS), "the meta.json's modification time");
    assert!(subagent_tree(&[f.clone()], NOW + 1).is_empty(), "past 3 minutes: not in the tree");
    assert_eq!(running_count(&[f], NOW), 0, "a finished one is not running");
}

/// 15. 状態ごとの印(要件94 契約6): 動いている= ● Working・止まっている?= ? Unknown(不明の扱い)・終わった= ✓ Done。
#[test]
fn ac122_2_the_marks_of_the_three_states() {
    let files = vec![
        sub("run", NOW - 5 * MIN),
        last_log(sub("stall", NOW - 50 * MIN), NOW - 40 * MIN),
        finished_at(sub("done", NOW - 9 * MIN), NOW - MIN),
    ];
    let tree = subagent_tree(&files, NOW);
    let run = find(&tree, "run").unwrap();
    assert_eq!((run.state, &run.status), (SubagentState::Running, &RowStatus::Working(None)));
    assert_eq!(run.display, display(&RowStatus::Working(None)));
    let stall = find(&tree, "stall").unwrap();
    assert_eq!((stall.state, &stall.status), (SubagentState::Stalled, &RowStatus::Unknown(None)));
    assert_eq!(stall.display.symbol, "?");
    let done = find(&tree, "done").unwrap();
    assert_eq!((done.state, &done.status), (SubagentState::Finished, &RowStatus::Done));
    assert_eq!(running_count(&files, NOW), 1, "only the running one: not the stalled, not the finished");
}

// ---------------------------------------------------------------------------
// AC-122-4 入れ子と並び
// ---------------------------------------------------------------------------

/// 16. 並び: どの段でも、動いているもの(止まっている? を含む)→ 終わったもの、それぞれ始まった時刻の古い順。
#[test]
fn ac122_4_order_running_then_finished_each_oldest_first() {
    let files = vec![
        finished_at(sub("fin-old", NOW - 30 * MIN), NOW - MIN),
        sub("run-late", NOW - 3 * MIN),
        sub("run-early", NOW - 20 * MIN),
        last_log(sub("stalled-mid", NOW - 50 * MIN), NOW - 31 * MIN),
        finished_at(sub("fin-new", NOW - 10 * MIN), NOW - 30_000),
        under(sub("c-run-late", NOW - 2 * MIN), "run-early"),
        under(finished_at(sub("c-fin", NOW - 19 * MIN), NOW - 2 * MIN), "run-early"),
        under(sub("c-run-early", NOW - 15 * MIN), "run-early"),
    ];
    let tree = subagent_tree(&files, NOW);
    assert_eq!(ids(&tree), vec!["stalled-mid", "run-early", "run-late", "fin-old", "fin-new"]);
    let parent = find(&tree, "run-early").unwrap();
    assert_eq!(ids(&parent.children), vec!["c-run-early", "c-run-late", "c-fin"], "the same order one level down");
}

/// 17. 入れ子: parentAgentId の下に入る。親が見つからない・出していない(終わって 3 分を過ぎた)ものはセッションの直下。
///     出している終わったもの(3 分以内)の下には入る。
#[test]
fn ac122_4_nesting_by_parent_agent_id() {
    let files = vec![
        sub("loop-item", NOW - 20 * MIN),
        under(sub("test-writer", NOW - 4 * MIN), "loop-item"),
        under(finished_at(sub("test-runner", NOW - 6 * MIN), NOW - 2 * MIN), "loop-item"),
        under(sub("orphan", NOW - 5 * MIN), "a-missing-agent"),
        finished_at(sub("gone-parent", NOW - 40 * MIN), NOW - 10 * MIN),
        under(sub("child-of-gone", NOW - 35 * MIN), "gone-parent"),
        finished_at(sub("shown-parent", NOW - 9 * MIN), NOW - MIN),
        under(finished_at(sub("child-of-shown", NOW - 8 * MIN), NOW - 90_000), "shown-parent"),
    ];
    let tree = subagent_tree(&files, NOW);
    assert_eq!(ids(&tree), vec!["child-of-gone", "loop-item", "orphan", "shown-parent"], "top level");
    assert_eq!(ids(&find(&tree, "loop-item").unwrap().children), vec!["test-writer", "test-runner"]);
    assert_eq!(ids(&find(&tree, "shown-parent").unwrap().children), vec!["child-of-shown"]);
    assert!(find(&tree, "gone-parent").is_none(), "finished more than 3 minutes ago: not shown");
    assert_eq!(counted(&tree), (7, 0));
}

/// 18. 深さ: 3 段まで行を出し、4 段目より下は 3 段目の行の `more` に数だけ(行は出さない)。
#[test]
fn ac122_4_three_levels_of_rows_and_the_rest_as_a_number() {
    assert_eq!(SHOWN_DEPTH, 3);
    let files = vec![
        sub("d1", NOW - 50 * MIN),
        under(sub("d2", NOW - 40 * MIN), "d1"),
        under(sub("d3", NOW - 30 * MIN), "d2"),
        under(sub("d4", NOW - 20 * MIN), "d3"),
        under(sub("d5", NOW - 10 * MIN), "d4"),
        under(finished_at(sub("d4b", NOW - 9 * MIN), NOW - MIN), "d3"),
        under(sub("d3b", NOW - 25 * MIN), "d2"),
    ];
    let tree = subagent_tree(&files, NOW);
    assert_eq!(ids(&tree), vec!["d1"]);
    let d2 = find(&tree, "d2").unwrap();
    assert_eq!(ids(&d2.children), vec!["d3", "d3b"]);
    let d3 = find(&tree, "d3").unwrap();
    assert!(d3.children.is_empty(), "no 4th level row");
    assert_eq!(d3.more, 3, "d4, d5 and d4b are counted on the 3rd level row");
    assert_eq!(find(&tree, "d3b").unwrap().more, 0);
    assert_eq!(find(&tree, "d1").unwrap().more, 0, "only a 3rd level row has a number");
    assert!(find(&tree, "d4").is_none() && find(&tree, "d5").is_none());
    assert_eq!(counted(&tree), (4, 3));
    assert_eq!(running_count(&files, NOW), 6, "the running ones below the 3rd level count too");
}

/// 19. parentAgentId の循環・自分が親でも止まり、どれも 1 回ずつ(行か数)出る。
#[test]
fn ac122_4_a_cycle_of_parents_ends() {
    let files = vec![
        under(sub("x", NOW - 3 * MIN), "y"),
        under(sub("y", NOW - 2 * MIN), "x"),
        under(sub("self", NOW - MIN), "self"),
    ];
    let tree = subagent_tree(&files, NOW);
    let (rows, more) = counted(&tree);
    assert_eq!(rows + more, 3, "{tree:?}");
    for id in ["x", "y", "self"] {
        assert!(find(&tree, id).is_some() || more > 0, "{id} is shown");
    }
}

// ---------------------------------------------------------------------------
// AC-122-6 1 行の中身(Rust の材料)
// ---------------------------------------------------------------------------

/// 20. 行の材料: チームの名前(meta の name)・種類・説明・モデルの短い名前・始まった時刻・終わった時刻。
#[test]
fn ac122_6_a_row_carries_team_type_description_model_and_times() {
    let mut f = sub("t1", NOW - 125_000);
    f.meta = SubagentMeta {
        agent_type: Some("codex:codex-rescue".into()),
        description: Some("要件124 を実装(Agents の窓に root を出す)".into()),
        model: Some("claude-opus-5-5".into()),
        spawn_depth: Some(1),
        parent_agent_id: None,
        finished: false,
        name: Some("alpha".into()),
    };
    let tree = subagent_tree(&[f], NOW);
    let row = &tree[0];
    assert_eq!(row.id, "t1");
    assert_eq!(row.team.as_deref(), Some("alpha"));
    assert_eq!(row.agent_type.as_deref(), Some("codex:codex-rescue"), "a plugin's name stays as it is");
    assert_eq!(row.description.as_deref(), Some("要件124 を実装(Agents の窓に root を出す)"));
    assert_eq!(row.model.as_deref(), Some("Opus 5.5"));
    // 要件122 ステージ2 で改めた(2026-12-21・期待を変えない整理: started_at_ms が Option<u64> になった。値は同じ)。
    assert_eq!(row.started_at_ms, Some(NOW - 125_000));
    assert_eq!(row.finished_at_ms, None);
    assert!(row.children.is_empty());
    assert_eq!(row.more, 0);

    let mut plain = sub("t2", NOW - MIN);
    plain.meta.model = Some("gpt-5.4".into());
    plain.meta.name = None;
    let row = &subagent_tree(&[plain], NOW)[0];
    assert_eq!(row.team, None);
    assert_eq!(row.model.as_deref(), Some("gpt-5.4"), "an unknown model stays as written");
}

/// 21. 始まった時刻: meta.json と jsonl の作られた時刻の早い方(終わると meta.json は置き換わり、作られた時刻が終わった時刻になる)。
///     終わったものの「掛かった時間」= finished_at_ms − started_at_ms。
#[test]
fn ac122_6_the_start_survives_the_meta_json_being_replaced() {
    let f = finished_at(sub("f", NOW - 72_000 - MIN), NOW - MIN);
    assert_eq!(f.meta_stat.created_ms, Some(NOW - MIN), "the fixture: meta.json was made again when it finished");
    let row = &subagent_tree(&[f], NOW)[0];
    // 要件122 ステージ2 で改めた(2026-12-21・期待を変えない整理: started_at_ms が Option<u64> になった。値は同じ)。
    assert_eq!(row.started_at_ms, Some(NOW - 72_000 - MIN), "the jsonl was made when it started");
    assert_eq!(row.finished_at_ms.unwrap() - row.started_at_ms.unwrap(), 72_000, "it took 1 m 12 s");

    let mut running = sub("r", NOW - 5 * MIN);
    running.log_stat.as_mut().unwrap().created_ms = Some(NOW - 5 * MIN + 40);
    assert_eq!(subagent_tree(&[running], NOW)[0].started_at_ms, Some(NOW - 5 * MIN), "the earlier of the two");
}

/// 22. モデルの短い名前。
#[test]
fn ac122_6_short_model_names() {
    for (model, short) in [
        ("claude-opus-5-5", "Opus 5.5"),
        ("claude-sonnet-5-5", "Sonnet 5.5"),
        ("claude-haiku-5-5", "Haiku 5.5"),
        ("claude-fable-5-2", "Fable 5.2"),
        ("claude-fable-5-1", "Fable 5.1"),
        ("claude-opus-4-5-20251101", "Opus 4.5"),
        ("opus", "Opus"),
        ("sonnet", "Sonnet"),
        ("haiku", "Haiku"),
        ("gpt-5.4", "gpt-5.4"),
        ("inherit", "inherit"),
        ("", ""),
    ] {
        assert_eq!(short_model_name(model), short, "{model:?}");
    }
}

// ---------------------------------------------------------------------------
// AC-122-7 親の状態・AC-122-9 どこのセッションでも
// ---------------------------------------------------------------------------

fn scan_table(table: HashMap<String, Vec<SubagentFile>>, asked: Arc<Mutex<Vec<String>>>) -> impl FnMut(&str) -> Vec<SubagentFile> {
    move |sid: &str| {
        asked.lock().unwrap().push(sid.to_string());
        table.get(sid).cloned().unwrap_or_default()
    }
}

/// 23. 親が待機で動いているものがあれば作業中(display も)。止まっている? だけ・終わったものだけなら待機のまま。待ちは作業中より強い。
///     4 段目より下の動いているものも数える。
#[test]
fn ac122_7_an_idle_parent_with_running_subagents_is_working() {
    let mut rows = vec![
        agent_row("pid:500", "claude", tmux(), RowStatus::Idle, Some("sid-run")),
        agent_row("pid:600", "claude", tmux(), RowStatus::Idle, Some("sid-stall")),
        agent_row("pid:700", "claude", tmux(), RowStatus::NeedsPermission, Some("sid-wait")),
        agent_row("pid:800", "claude", tmux(), RowStatus::Idle, Some("sid-done")),
        agent_row("pid:900", "claude", tmux(), RowStatus::Idle, Some("sid-deep")),
        agent_row("pid:950", "claude", tmux(), RowStatus::Working(Some(40)), Some("sid-run2")),
    ];
    let deep = vec![
        finished_at(sub("e1", NOW - 50 * MIN), NOW - MIN),
        under(last_log(sub("e2", NOW - 49 * MIN), NOW - 45 * MIN), "e1"),
        under(last_log(sub("e3", NOW - 48 * MIN), NOW - 45 * MIN), "e2"),
        under(sub("e4", NOW - 47 * MIN), "e3"),
    ];
    let table: HashMap<String, Vec<SubagentFile>> = [
        ("sid-run", vec![sub("a", NOW - MIN)]),
        ("sid-stall", vec![last_log(sub("b", NOW - 60 * MIN), NOW - 31 * MIN)]),
        ("sid-wait", vec![sub("c", NOW - MIN)]),
        ("sid-done", vec![finished_at(sub("d", NOW - 5 * MIN), NOW - MIN)]),
        ("sid-deep", deep),
        ("sid-run2", vec![sub("f", NOW - MIN)]),
    ]
    .into_iter()
    .map(|(k, v)| (k.to_string(), v))
    .collect();
    let asked = Arc::new(Mutex::new(Vec::new()));
    let mut scan = scan_table(table, asked.clone());
    attach_subagents(&mut rows, &mut scan, NOW);
    let row = |key: &str| rows.iter().find(|r| r.key == key).unwrap();

    assert_eq!(row("pid:500").status, RowStatus::Working(None), "idle + a running subagent");
    assert_eq!(row("pid:500").display, display(&RowStatus::Working(None)));
    assert_eq!(row("pid:500").active_children, 1);
    assert_eq!(ids(&row("pid:500").children), vec!["a"]);

    assert_eq!(row("pid:600").status, RowStatus::Idle, "a stalled one does not count");
    assert_eq!(row("pid:600").display, display(&RowStatus::Idle));
    assert_eq!(row("pid:600").active_children, 0);
    assert_eq!(ids(&row("pid:600").children), vec!["b"], "but it is shown");

    assert_eq!(row("pid:700").status, RowStatus::NeedsPermission, "waiting wins over working subagents");
    assert_eq!(row("pid:700").active_children, 1);

    assert_eq!(row("pid:800").status, RowStatus::Idle, "a finished one does not count");
    assert_eq!(ids(&row("pid:800").children), vec!["d"]);

    assert_eq!(row("pid:900").status, RowStatus::Working(None), "the running one on the 4th level counts");
    assert_eq!(row("pid:900").active_children, 1);
    assert_eq!(find(&row("pid:900").children, "e3").unwrap().more, 1);

    assert_eq!(row("pid:950").status, RowStatus::Working(Some(40)), "a working parent keeps its own detail");
}

/// 24. 要件114 のまとめも、この状態で数える: 組(machines_of → root の組)の行は作業中として並ぶ。
#[test]
fn ac122_7_the_groups_see_the_parent_as_working() {
    let mut rows = vec![
        agent_row("pid:500", "claude", tmux(), RowStatus::Idle, Some("sid-run")),
        agent_row("pid:600", "claude", tmux(), RowStatus::Idle, None),
    ];
    let table: HashMap<String, Vec<SubagentFile>> = [("sid-run".to_string(), vec![sub("a", NOW - MIN)])].into_iter().collect();
    let mut scan = scan_table(table, Arc::new(Mutex::new(Vec::new())));
    attach_subagents(&mut rows, &mut scan, NOW);
    let machines = machines_of(rows);
    let roots = machines[0].roots();
    let group = &roots[0];
    assert_eq!(group.rows[0].key, "pid:500", "the working row sorts first (契約5 の rank)");
    assert_eq!(group.rows[0].status, RowStatus::Working(None));
}

fn record(id: Option<&str>, state: RecordState, changed_at_ms: u64) -> ProgramStatusRecord {
    ProgramStatusRecord {
        id: id.map(str::to_string),
        state,
        kind: None,
        progress: None,
        app: Some("claude-code".into()),
        title: id.map(|i| format!("7501 child {i}")),
        msg: None,
        changed_at_ms,
    }
}

fn session(pid: Option<i32>, name: &str) -> ClaudeSession {
    ClaudeSession {
        id: Some(format!("id-{name}")),
        session_id: Some(format!("sid-{name}")),
        pid,
        cwd: Some(format!("/Users/someone/work/{name}")),
        kind: Some(if pid.is_some() { SessionKind::Interactive } else { SessionKind::Background }),
        name: Some(name.to_string()),
        started_at_ms: Some(NOW - 60 * MIN),
        status: Some(SessionStatus::Idle),
        waiting_for: None,
        state: None,
    }
}

fn facts(parent: i32, name: &str, exe: &str) -> ProcessFacts {
    ProcessFacts { parent, name: name.to_string(), args: vec![name.to_string()], exe_path: Some(exe.to_string()) }
}

/// Vellis: 100 vellis ← 1000 zsh(main のシェル)← 1500 claude。tmux: 300 tmux ← 400 zsh ← 500 claude。
fn machine(pid: i32) -> Option<ProcessFacts> {
    match pid {
        100 => Some(facts(1, "vellis", "/Applications/Vellis.app/Contents/MacOS/vellis")),
        1000 => Some(facts(100, "zsh", "/bin/zsh")),
        1500 => Some(facts(1000, "claude", "/Users/someone/.local/bin/claude")),
        300 => Some(facts(1, "tmux", "/opt/homebrew/bin/tmux")),
        400 => Some(facts(300, "zsh", "/bin/zsh")),
        500 => Some(facts(400, "claude", "/Users/someone/.local/bin/claude")),
        _ => None,
    }
}

/// 25. どこのセッションでも同じ: tmux・Background・Vellis のタブの行に、sessionId ごとの meta.json の一覧が同じに付く。
///     Vellis のタブの 7501 の子の記録は一覧にも数にも状態にも使わない(親の状態は 7501 の根の記録のまま)。sessionId の無い行は読まない。
#[test]
fn ac122_9_every_place_gets_the_same_subagents_and_7501_children_are_not_used() {
    let sessions = vec![session(Some(500), "in-tmux"), session(None, "in-background"), session(Some(1500), "in-vellis")];
    let terminals = vec![
        TerminalRecords {
            session_id: 1,
            label: "main".into(),
            tab_title: "Terminal".into(),
            root_name: "work".into(),
            records: vec![record(None, RecordState::Idle, NOW - 2 * MIN), record(Some("seven-five-oh-one"), RecordState::Working, NOW - MIN)],
            read: false,
        },
        // agents に無いターミナルの 7501 だけの行(sessionId が無い)
        TerminalRecords {
            session_id: 2,
            label: "main".into(),
            tab_title: "Trust".into(),
            root_name: "work".into(),
            records: vec![record(None, RecordState::Idle, NOW - MIN), record(Some("lonely-child"), RecordState::Working, NOW - MIN)],
            read: false,
        },
    ];
    let shells = vec![TerminalShell { session_id: 1, label: "main".into(), shell_pid: 1000 }];
    let never = |_: &ClaudeSession| false;
    let alive = |_: i32| true;
    let none_s = |_: i32| None::<String>;
    let mut rows = merge_rows(&MergeInput {
        sessions: &sessions,
        terminals: &terminals,
        shells: &shells,
        completed_unread: &never,
        facts_of: &machine,
        alive: &alive,
        tty_of: &none_s,
        cwd_of: &none_s,
        pids: &[],
        home: "/Users/someone",
        now_ms: NOW,
    });
    let vellis = rows.iter().find(|r| r.key == "terminal:1").expect("the Vellis row");
    assert!(vellis.children.is_empty(), "merge_rows makes no list from OSC 7501 children");
    assert_eq!(vellis.active_children, 0, "OSC 7501 children are not counted");
    assert_eq!(vellis.status, RowStatus::Idle, "the root record's idle; the 7501 child does not make it working");
    let lonely = rows.iter().find(|r| r.key == "terminal:2").expect("the 7501-only row");
    assert!(lonely.children.is_empty() && lonely.active_children == 0);
    assert_eq!(lonely.status, RowStatus::Idle);

    let table: HashMap<String, Vec<SubagentFile>> = ["sid-in-tmux", "sid-in-background", "sid-in-vellis"]
        .into_iter()
        .map(|sid| (sid.to_string(), vec![sub(&format!("x-{sid}"), NOW - 2 * MIN), under(sub(&format!("y-{sid}"), NOW - MIN), &format!("x-{sid}"))]))
        .collect();
    let asked = Arc::new(Mutex::new(Vec::new()));
    let mut scan = scan_table(table, asked.clone());
    attach_subagents(&mut rows, &mut scan, NOW);

    let mut asked = asked.lock().unwrap().clone();
    asked.sort();
    assert_eq!(asked, vec!["sid-in-background", "sid-in-tmux", "sid-in-vellis"], "each row with a sessionId once; the 7501-only row is not read");
    for (key_part, sid) in [("pid:500", "sid-in-tmux"), ("in-background", "sid-in-background"), ("terminal:1", "sid-in-vellis")] {
        let row = rows
            .iter()
            .find(|r| r.key == key_part || r.session_id.as_deref() == Some(sid))
            .unwrap_or_else(|| panic!("no row for {sid}"));
        assert_eq!(ids(&row.children), vec![format!("x-{sid}").as_str()], "{key_part}");
        assert_eq!(ids(&row.children[0].children), vec![format!("y-{sid}").as_str()], "{key_part}");
        assert_eq!(row.active_children, 2, "{key_part}");
        assert_eq!(row.status, RowStatus::Working(None), "{key_part}");
        assert!(find(&row.children, "seven-five-oh-one").is_none(), "{key_part}: no 7501 child in the list");
    }
    let lonely = rows.iter().find(|r| r.key == "terminal:2").unwrap();
    assert!(lonely.children.is_empty() && lonely.active_children == 0 && lonely.status == RowStatus::Idle);

    // Vellis の行で meta.json に何も無いとき: 7501 の子が動いていても待機のまま
    let mut rows2 = merge_rows(&MergeInput {
        sessions: &sessions[2..],
        terminals: &terminals[..1],
        shells: &shells,
        completed_unread: &never,
        facts_of: &machine,
        alive: &alive,
        tty_of: &none_s,
        cwd_of: &none_s,
        pids: &[],
        home: "/Users/someone",
        now_ms: NOW,
    });
    attach_subagents(&mut rows2, &mut |_sid: &str| Vec::new(), NOW);
    assert_eq!(rows2[0].status, RowStatus::Idle);
    assert!(rows2[0].children.is_empty());
}

/// 26. Codex の行には出さない(scan も呼ばない)。sessionId の無い行も読まない。
#[test]
fn ac122_9_codex_rows_get_no_subagents() {
    let mut rows = vec![
        agent_row("pid:5200", "codex", tmux(), RowStatus::Idle, Some("sid-codex")),
        agent_row("pid:5300", "claude", tmux(), RowStatus::Idle, None),
    ];
    let asked = Arc::new(Mutex::new(Vec::new()));
    let table: HashMap<String, Vec<SubagentFile>> = [("sid-codex".to_string(), vec![sub("z", NOW - MIN)])].into_iter().collect();
    let mut scan = scan_table(table, asked.clone());
    attach_subagents(&mut rows, &mut scan, NOW);
    assert!(asked.lock().unwrap().is_empty(), "not read: {:?}", asked.lock().unwrap());
    for row in &rows {
        assert!(row.children.is_empty(), "{}", row.key);
        assert_eq!(row.active_children, 0);
        assert_eq!(row.status, RowStatus::Idle);
    }
}

/// 27. JSON の形(TS の写し `SubagentRow` と同じ綴り): 行の `children` の中は 12 の鍵・`state` は running / stalled / finished・入れ子。
#[test]
fn ac122_json_shape_matches_the_frontend_copy() {
    let mut rows = vec![agent_row("pid:500", "claude", tmux(), RowStatus::Idle, Some("sid"))];
    let mut team = sub("p", NOW - 10 * MIN);
    team.meta.name = Some("alpha".into());
    let files = vec![
        team,
        under(last_log(sub("q", NOW - 50 * MIN), NOW - 40 * MIN), "p"),
        under(finished_at(sub("r", NOW - 5 * MIN), NOW - MIN), "p"),
    ];
    attach_subagents(&mut rows, &mut |_: &str| files.clone(), NOW);
    let json = serde_json::to_value(&rows[0]).unwrap();
    let keys: BTreeSet<&str> = json.as_object().unwrap().keys().map(String::as_str).collect();
    assert!(keys.contains("children") && keys.contains("active_children"), "the row keeps its two keys: {keys:?}");
    let p = &json["children"][0];
    let sub_keys: BTreeSet<&str> = p.as_object().unwrap().keys().map(String::as_str).collect();
    assert_eq!(
        sub_keys,
        [
            "id", "state", "status", "display", "team", "agent_type", "description", "model", "started_at_ms", "finished_at_ms", "children", "more",
        ]
        .into_iter()
        .collect::<BTreeSet<_>>()
    );
    assert_eq!(p["id"], "p");
    assert_eq!(p["state"], "running");
    assert_eq!(p["status"]["kind"], "working");
    assert_eq!(p["display"]["symbol"], "●");
    assert_eq!(p["team"], "alpha");
    assert_eq!(p["model"], "Sonnet 5.5");
    assert_eq!(p["more"], 0);
    assert_eq!(p["finished_at_ms"], serde_json::Value::Null);
    let kids = p["children"].as_array().unwrap();
    assert_eq!(kids.len(), 2);
    assert_eq!(kids[0]["id"], "q");
    assert_eq!(kids[0]["state"], "stalled");
    assert_eq!(kids[0]["status"]["kind"], "unknown");
    assert_eq!(kids[1]["id"], "r");
    assert_eq!(kids[1]["state"], "finished");
    assert_eq!(kids[1]["status"]["kind"], "done");
    assert_eq!(kids[1]["finished_at_ms"], NOW - MIN);
    assert_eq!(json["active_children"], 1);
}

// ---------------------------------------------------------------------------
// 配線と安全(ソースを読む)
// ---------------------------------------------------------------------------

const SUBAGENTS_RS: &str = "src/agents/subagents.rs";

/// 28. 配線: mod.rs が subagents を公開し、AgentsState::snapshot が attach_background_clients の後・all_machines_of の前に attach_subagents を呼ぶ。
///     読み手は snapshot のたびに作らない(持ち続けて変わったものだけ読む)。CLAUDE_CONFIG_DIR を見て projects の置き場を決める。
#[test]
fn ac122_wiring_the_snapshot_attaches_subagents_before_the_groups() {
    assert!(code_of("src/agents/mod.rs").contains("pub mod subagents;"), "agents/mod.rs: pub mod subagents;");
    let state = code_of("src/agents/state.rs");
    let start = state.find("pub fn snapshot(").expect("AgentsState::snapshot");
    let body = &state[start..];
    let at = |needle: &str| body.find(needle).unwrap_or_else(|| panic!("state.rs snapshot: no {needle}"));
    let attach = at("attach_subagents(");
    assert!(at("attach_background_clients(") < attach, "after the background clients (every place's rows are made)");
    assert!(attach < at("all_machines_of("), "before the groups (the root summary and the order see the state)");
    assert!(!body[..attach].contains("SubagentReader::new("), "the reader is kept, not made again for each snapshot");
    assert!(state.contains("SubagentReader"), "the state keeps a SubagentReader");
    let agents: String = ["src/agents/state.rs", SUBAGENTS_RS, "src/agents/mod.rs"].iter().map(|r| code_of(r)).collect();
    assert!(agents.contains("CLAUDE_CONFIG_DIR"), "CLAUDE_CONFIG_DIR is looked at");
    assert!(agents.matches("claude_projects_dir(").count() >= 2, "claude_projects_dir is defined and used");
}

/// 29. 安全(契約1・要件94 契約12 の改め): subagents.rs は書かない・ネットワークに出ない・子プロセスを起こさない。`~/.claude` は projects だけを名指し、
///     `.codex`・設定・資格情報に触れない。文言は英語。
#[test]
fn ac122_safety_the_subagents_module_reads_only_and_names_only_projects() {
    let code = code_of(SUBAGENTS_RS);
    assert!(!code.trim().is_empty(), "src-tauri/{SUBAGENTS_RS} must exist");
    for needle in [
        "fs::write(",
        "File::create(",
        "OpenOptions",
        "create_dir",
        "remove_file(",
        "remove_dir",
        "fs::rename(",
        "fs::copy(",
        "set_permissions(",
        "write_all(",
        "set_modified(",
        "set_len(",
        "set_times(",
        "reqwest",
        "TcpStream",
        "TcpListener",
        "UdpSocket",
        "http://",
        "https://",
        "Command::new(",
        "std::process",
        ".codex",
        ".credentials",
        "credentials",
        "settings.json",
        "oauth",
        "keychain",
        "Keychain",
        "home_dir(",
    ] {
        assert!(!code.contains(needle), "{SUBAGENTS_RS}: must not contain {needle:?}");
    }
    for literal in string_literals(&code) {
        if literal.contains(".claude") {
            assert!([".claude", ".claude/projects"].contains(&literal.as_str()), "{SUBAGENTS_RS}: only the projects folder of ~/.claude: {literal:?}");
        }
        for other in ["settings", "todos", "history", "statsig", "shell-snapshots", "plugins", "auth", "config.json"] {
            assert!(!literal.contains(other), "{SUBAGENTS_RS} names no other part of ~/.claude: {literal:?}");
        }
        assert!(!literal.chars().any(is_cjk), "{SUBAGENTS_RS}: English strings only (要件35): {literal:?}");
    }
    let literals = string_literals(&code).join("\n");
    for needle in ["projects", "subagents", ".meta.json"] {
        assert!(literals.contains(needle), "{SUBAGENTS_RS} reads {needle}");
    }
}

fn is_cjk(c: char) -> bool {
    matches!(c, '\u{3040}'..='\u{30FF}' | '\u{3400}'..='\u{4DBF}' | '\u{4E00}'..='\u{9FFF}' | '\u{FF00}'..='\u{FFEF}')
}

/// 文字列のリテラル(`"…"`。生の文字列 r"…" / r#"…"# も)の中身。
fn string_literals(code: &str) -> Vec<String> {
    let chars: Vec<char> = code.chars().collect();
    let mut out = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if c == '\'' {
            // a char literal ('"' or '\\'): skip it
            if i + 2 < chars.len() && chars[i + 2] == '\'' {
                i += 3;
                continue;
            }
            if i + 3 < chars.len() && chars[i + 1] == '\\' && chars[i + 3] == '\'' {
                i += 4;
                continue;
            }
            i += 1;
            continue;
        }
        if c == 'r' && i + 1 < chars.len() && (chars[i + 1] == '"' || chars[i + 1] == '#') && (i == 0 || !chars[i - 1].is_alphanumeric()) {
            let mut j = i + 1;
            let mut hashes = 0;
            while j < chars.len() && chars[j] == '#' {
                hashes += 1;
                j += 1;
            }
            if j < chars.len() && chars[j] == '"' {
                let close: String = std::iter::once('"').chain(std::iter::repeat('#').take(hashes)).collect();
                let rest: String = chars[j + 1..].iter().collect();
                if let Some(end) = rest.find(&close) {
                    out.push(rest[..end].to_string());
                    i = j + 1 + rest[..end].chars().count() + close.chars().count();
                    continue;
                }
            }
        }
        if c == '"' {
            let mut s = String::new();
            let mut j = i + 1;
            while j < chars.len() && chars[j] != '"' {
                if chars[j] == '\\' && j + 1 < chars.len() {
                    s.push(chars[j]);
                    s.push(chars[j + 1]);
                    j += 2;
                    continue;
                }
                s.push(chars[j]);
                j += 1;
            }
            out.push(s);
            i = j + 1;
            continue;
        }
        i += 1;
    }
    out
}

// ---------------------------------------------------------------------------
// 要件122 レビューの直し(2026-12-21 test-writer が足した。implementer の直し 1 回目の「新しい挙動」を固める。契約1・2 の読み方の上限)
// 公開の形(足したもの): `MAX_SUBAGENTS = 500`・`MISSING_RECHECK_MS = 30 秒`・`SubagentReader::scan_at(session_id, now_ms)`・
// `SubagentReader::retain_sessions(keep)`。RealFs の stat は通常のファイルだけ(FIFO・フォルダ・リンクは None)・read は 64 KiB を超えたら None。
// ---------------------------------------------------------------------------

fn lists_of(fs: &FakeFs) -> usize {
    fs.calls().into_iter().filter(|c| matches!(c, Call::List(_))).count()
}

/// R1. scan_at: subagents/ の無いセッションは、見つからなかった時刻から 30 秒の間は探し直さない(projects を list しない)。
///     30 秒たてば探し直す。retain_sessions で忘れたら、30 秒以内でも探し直す。見つかったら覚えを消す。scan(時刻なし)は毎回探す。
#[test]
fn ac122_fix_scan_at_remembers_a_missing_session_for_30_seconds() {
    assert_eq!(MISSING_RECHECK_MS, 30 * 1000);
    const SID_NONE: &str = "0f0f0f0f-0000-0000-0000-000000000000";
    let fs = fake_tree();
    let mut reader = SubagentReader::new(fs.clone(), PathBuf::from(PROJECTS));

    assert!(reader.scan_at(SID_NONE, NOW).is_empty());
    assert!(lists_of(&fs) > 0, "the first time it is looked for under every project");
    fs.clear_calls();
    assert!(reader.scan_at(SID_NONE, NOW + 1_000).is_empty());
    assert!(reader.scan_at(SID_NONE, NOW + MISSING_RECHECK_MS - 1).is_empty());
    assert_eq!(fs.calls(), Vec::<Call>::new(), "within 30 seconds: the file system is not touched");

    assert!(reader.scan_at(SID_NONE, NOW + MISSING_RECHECK_MS).is_empty());
    assert!(lists_of(&fs) > 0, "after 30 seconds it is looked for again");

    // forgotten: looked for again at once
    fs.clear_calls();
    reader.retain_sessions(|_| false);
    assert!(reader.scan_at(SID_NONE, NOW + MISSING_RECHECK_MS + 1).is_empty());
    assert!(lists_of(&fs) > 0, "retain_sessions forgets the missing session");

    // found later (after 30 seconds): read, and not remembered as missing any more
    let dir = subagents_dir(PROJECT_B, SID_NONE);
    fs.add_file(
        &dir.join(format!("agent-{AGENT_1}.meta.json")),
        &meta_bytes("Explore", serde_json::json!({})),
        FileStat { len: 300, modified_ms: NOW, created_ms: Some(NOW) },
    );
    let at = NOW + 2 * MISSING_RECHECK_MS + 2;
    assert_eq!(reader.scan_at(SID_NONE, at).len(), 1, "found once it exists");
    fs.remove(&dir.join(format!("agent-{AGENT_1}.meta.json")));
    fs.remove(&dir);
    fs.clear_calls();
    assert!(reader.scan_at(SID_NONE, at + 1).is_empty());
    assert!(lists_of(&fs) > 0, "a session found last time is looked for again at once when it is gone");

    // scan without a time looks every time
    let fs2 = fake_tree();
    let mut plain = SubagentReader::new(fs2.clone(), PathBuf::from(PROJECTS));
    assert!(plain.scan(SID_NONE).is_empty());
    fs2.clear_calls();
    assert!(plain.scan(SID_NONE).is_empty());
    assert!(lists_of(&fs2) > 0, "scan (no time) does not remember a missing session");
}

/// R2. scan_at: 終わって 3 分を過ぎた(出さない)ものは、meta.json が変わらなければ 2 回目から jsonl を stat しない(前の log_stat のまま)。
///     動いているもの・終わって 3 分以内のものは毎回 stat する。meta.json が変われば stat し直す。meta.json の stat は毎回する。
#[test]
fn ac122_fix_scan_at_does_not_stat_the_jsonl_of_a_long_finished_subagent() {
    let fs = fake_tree();
    let a = subagents_dir(PROJECT_A, SID_A);
    let log1 = a.join(format!("agent-{AGENT_1}.jsonl"));
    let log2 = a.join(format!("agent-{AGENT_2}.jsonl"));
    let meta2 = a.join(format!("agent-{AGENT_2}.meta.json"));
    let stats_of = |fs: &FakeFs, p: &Path| fs.calls().into_iter().filter(|c| *c == Call::Stat(p.to_path_buf())).count();
    let mut reader = SubagentReader::new(fs.clone(), PathBuf::from(PROJECTS));

    // AGENT_2 finished at NOW - MIN: within 3 minutes at NOW + MIN, past them at NOW + 3 * MIN
    let first = by_id(reader.scan_at(SID_A, NOW + MIN));
    assert_eq!(stats_of(&fs, &log2), 1);
    fs.clear_calls();
    let _ = reader.scan_at(SID_A, NOW + MIN + 1_000);
    assert_eq!(stats_of(&fs, &log2), 1, "finished within 3 minutes (shown): its jsonl is looked at");
    assert_eq!(stats_of(&fs, &log1), 1, "a running one: its jsonl is looked at");

    fs.clear_calls();
    let late = NOW - MIN + FINISHED_SHOWN_MS + 1;
    let _ = reader.scan_at(SID_A, late);
    fs.clear_calls();
    let again = by_id(reader.scan_at(SID_A, late + 1_000));
    assert_eq!(stats_of(&fs, &log2), 0, "finished more than 3 minutes ago, meta.json unchanged: the jsonl is not looked at");
    assert_eq!(stats_of(&fs, &meta2), 1, "the meta.json is still looked at (a change is noticed)");
    assert_eq!(stats_of(&fs, &log1), 1, "the running one is still looked at");
    assert_eq!(again[AGENT_2].log_stat, first[AGENT_2].log_stat, "the last jsonl times are kept");

    // the meta.json changed: read again and the jsonl looked at again
    fs.add_file(
        &meta2,
        &meta_bytes("test-runner", serde_json::json!({ "finished": true, "description": "again" })),
        FileStat { len: 345, modified_ms: late + 2_000, created_ms: Some(late + 2_000) },
    );
    fs.clear_calls();
    let changed = by_id(reader.scan_at(SID_A, late + 3_000));
    assert_eq!(stats_of(&fs, &log2), 1, "a changed meta.json: its jsonl is looked at again");
    assert_eq!(changed[AGENT_2].meta.description.as_deref(), Some("again"));
}

/// R3. 1 つのセッションで見るのは MAX_SUBAGENTS(500)個まで。501 個あれば 500 件で、残りは stat も read もしない。
#[test]
fn ac122_fix_at_most_500_subagents_are_looked_at() {
    assert_eq!(MAX_SUBAGENTS, 500);
    let fs = FakeFs::default();
    let dir = subagents_dir(PROJECT_A, SID_A);
    for i in 0..501 {
        fs.add_file(
            &dir.join(format!("agent-a{i:04}.meta.json")),
            &meta_bytes("Explore", serde_json::json!({})),
            FileStat { len: 300, modified_ms: NOW - MIN, created_ms: Some(NOW - MIN) },
        );
    }
    let mut reader = SubagentReader::new(fs.clone(), PathBuf::from(PROJECTS));
    let files = reader.scan(SID_A);
    assert_eq!(files.len(), 500);
    let meta_stats = fs
        .calls()
        .into_iter()
        .filter(|c| matches!(c, Call::Stat(p) if p.to_string_lossy().ends_with(".meta.json")))
        .count();
    assert_eq!(meta_stats, 500, "the one over the limit is not looked at");
    assert_eq!(fs.reads().len(), 500, "nor read");
    let distinct: BTreeSet<&str> = files.iter().map(|f| f.id.as_str()).collect();
    assert_eq!(distinct.len(), 500);
}

/// R3b(reviewer 1 回目 (C)・契約3・7): 1 つのセッションに 500 個を超える meta.json があるとき、前の回で「終わって 3 分を過ぎた」
/// (出さない)と分かったものを後ろに回し、動いているもの・終わって 3 分以内のもの・まだ見ていないものが先に採られる。
/// 1 回の scan で見る(stat・read)のは 500 個までのまま。
/// 置くもの(510 個。名前順で長く終わったものが先に来る):
///   a0000〜a0494 = 終わって 10 分(出さない)・a0495〜a0497 = 動いている・a0498〜a0499 = 終わって 1 分・b0000〜b0009 = 動いている
/// 限界(実装の判断の記録どおり): 最初の 1 回(覚えが空)は名前順で 500 個 → b0000〜b0009 は採られない。これも固定する。
#[test]
fn ac122_fix_over_500_the_ones_known_long_finished_go_last_from_the_second_scan() {
    let fs = FakeFs::default();
    let dir = subagents_dir(PROJECT_A, SID_A);
    let put = |id: &str, extra: serde_json::Value, modified: u64| {
        fs.add_file(
            &dir.join(format!("agent-{id}.meta.json")),
            &meta_bytes("Explore", extra),
            FileStat { len: 300, modified_ms: modified, created_ms: Some(modified) },
        );
    };
    let long_finished: Vec<String> = (0..495).map(|i| format!("a{i:04}")).collect();
    let running_seen: Vec<String> = (495..498).map(|i| format!("a{i:04}")).collect();
    let recent_finished: Vec<String> = (498..500).map(|i| format!("a{i:04}")).collect();
    let running_unseen: Vec<String> = (0..10).map(|i| format!("b{i:04}")).collect();
    for id in &long_finished {
        put(id, serde_json::json!({ "finished": true }), NOW - 10 * MIN);
    }
    for id in running_seen.iter().chain(&running_unseen) {
        put(id, serde_json::json!({}), NOW - MIN);
    }
    for id in &recent_finished {
        put(id, serde_json::json!({ "finished": true }), NOW - MIN);
    }
    let meta_stats = |fs: &FakeFs| {
        fs.calls().into_iter().filter(|c| matches!(c, Call::Stat(p) if p.to_string_lossy().ends_with(".meta.json"))).count()
    };
    let ids_of = |files: &[SubagentFile]| files.iter().map(|f| f.id.clone()).collect::<BTreeSet<String>>();
    let mut reader = SubagentReader::new(fs.clone(), PathBuf::from(PROJECTS));

    // 1 回目: 覚えが空なので名前順の 500 個(限界)。まだ見ていない b は採られない
    let first = reader.scan_at(SID_A, NOW);
    assert_eq!(first.len(), 500);
    assert!(meta_stats(&fs) <= MAX_SUBAGENTS && fs.reads().len() <= MAX_SUBAGENTS);
    let first_ids = ids_of(&first);
    assert!(running_unseen.iter().all(|id| !first_ids.contains(id)), "the first scan takes the first 500 by name (the known limit)");

    // 2 回目: 長く終わったと分かったものが後ろへ。動いているもの・終わって 1 分のもの・まだ見ていないものが全部採られる
    for (n, at) in [(2, NOW + 2_000), (3, NOW + 4_000)] {
        fs.clear_calls();
        let files = reader.scan_at(SID_A, at);
        assert!(files.len() <= MAX_SUBAGENTS, "scan {n}: at most 500");
        assert!(meta_stats(&fs) <= MAX_SUBAGENTS, "scan {n}: at most 500 meta.json looked at");
        assert!(fs.reads().len() <= MAX_SUBAGENTS, "scan {n}: at most 500 read");
        let got = ids_of(&files);
        for id in running_seen.iter().chain(&running_unseen) {
            assert!(got.contains(id), "scan {n}: the running {id} is taken");
        }
        for id in &recent_finished {
            assert!(got.contains(id), "scan {n}: {id}, finished 1 minute ago (shown), is taken");
        }
        // 契約3・7: 行と親の状態にも出る
        assert_eq!(running_count(&files, at), 13, "scan {n}: the 13 running ones count");
        let rows = subagent_tree(&files, at);
        assert_eq!(counted(&rows).0, 15, "scan {n}: 13 running + 2 finished within 3 minutes are shown");
        let mut parent = vec![agent_row("p", "claude", tmux(), RowStatus::Idle, Some(SID_A))];
        attach_subagents(&mut parent, &mut |_sid: &str| files.clone(), at);
        assert_eq!(parent[0].active_children, 13);
        assert_eq!(parent[0].status, RowStatus::Working(None), "scan {n}: the idle parent is working");
    }
}

/// R4. 親の鎖が数千段でも、木を作るときにスタックが溢れない(小さなスタックのスレッドで作る)。3 段まで行・その下は 3 段目の more に数。
#[test]
fn ac122_fix_a_very_long_chain_of_parents_does_not_overflow_the_stack() {
    const DEPTH: usize = 3_000;
    let files: Vec<SubagentFile> = (0..DEPTH)
        .map(|i| {
            let f = sub(&format!("c{i:05}"), NOW - (DEPTH as u64 - i as u64) * 1_000);
            if i == 0 { f } else { under(f, &format!("c{:05}", i - 1)) }
        })
        .collect();
    let handle = std::thread::Builder::new()
        .stack_size(256 * 1024)
        .spawn(move || (counted(&subagent_tree(&files, NOW)), running_count(&files, NOW)))
        .unwrap();
    let ((rows, more), running) = handle.join().expect("the tree is made without running out of stack");
    assert_eq!(rows, SHOWN_DEPTH);
    assert_eq!(more, DEPTH - SHOWN_DEPTH, "the rest is the number on the 3rd level row");
    assert_eq!(running, DEPTH);
}

/// R5. RealFs: 名前が agent-*.meta.json でも FIFO なら stat は None。scan に出ず、止まらない(開かない)。
///     FIFO は libc::mkfifo で一時フォルダに作る(libc は既にこの crate の依存)。
#[test]
fn ac122_fix_a_fifo_meta_json_is_not_a_file() {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    let home = tempfile::tempdir().unwrap();
    let projects = claude_projects_dir(home.path(), None);
    let dir = projects.join(PROJECT_A).join(SID_A).join("subagents");
    std::fs::create_dir_all(&dir).unwrap();
    let fifo = dir.join(format!("agent-{AGENT_1}.meta.json"));
    let c = CString::new(fifo.as_os_str().as_bytes()).unwrap();
    assert_eq!(unsafe { libc::mkfifo(c.as_ptr(), 0o644) }, 0, "mkfifo");
    std::fs::write(dir.join(format!("agent-{AGENT_2}.meta.json")), meta_bytes("Explore", serde_json::json!({}))).unwrap();

    assert_eq!(RealFs.stat(&fifo), None, "a FIFO is not a plain file");
    assert_eq!(RealFs.stat(&dir), None, "nor a folder");
    let (tx, rx) = std::sync::mpsc::channel();
    let p = projects.clone();
    std::thread::spawn(move || {
        let mut reader = SubagentReader::new(RealFs, p);
        let _ = tx.send(reader.scan(SID_A));
    });
    let files = rx.recv_timeout(Duration::from_secs(10)).expect("scan does not block on a FIFO");
    let got: Vec<&str> = files.iter().map(|f| f.id.as_str()).collect();
    assert_eq!(got, vec![AGENT_2], "the FIFO is left out, the plain file is read");
}

/// R6. RealFs: 64 KiB を超える meta.json は read が None(ちょうど 64 KiB は読む)。読み手は大きすぎる meta.json を read しない。
#[test]
fn ac122_fix_a_meta_json_over_64_kib_is_not_read() {
    let home = tempfile::tempdir().unwrap();
    let small = home.path().join("agent-small.meta.json");
    let exact = home.path().join("agent-exact.meta.json");
    let big = home.path().join("agent-big.meta.json");
    std::fs::write(&small, b"{}").unwrap();
    std::fs::write(&exact, vec![b' '; 64 * 1024]).unwrap();
    std::fs::write(&big, vec![b' '; 64 * 1024 + 1]).unwrap();
    assert_eq!(RealFs.read(&small), Some(b"{}".to_vec()));
    assert_eq!(RealFs.read(&exact).map(|b| b.len()), Some(64 * 1024));
    assert_eq!(RealFs.read(&big), None, "over 64 KiB");

    let fs = FakeFs::default();
    let dir = subagents_dir(PROJECT_A, SID_A);
    let huge = dir.join(format!("agent-{AGENT_1}.meta.json"));
    fs.add_file(&huge, &meta_bytes("Explore", serde_json::json!({})), FileStat { len: 70_000, modified_ms: NOW, created_ms: Some(NOW) });
    let mut reader = SubagentReader::new(fs.clone(), PathBuf::from(PROJECTS));
    assert!(reader.scan(SID_A).is_empty());
    assert!(!fs.reads().contains(&huge), "a meta.json whose stat says over 64 KiB is not read");
}
