//! 要件124(Agents の窓に、エージェントの動いていない Vellis の窓の root も出す)の受け入れテスト — Rust の側・値で確かめる部分
//! (docs/requirements/req-124.md 契約1・3 の 3・4・4 の 3)。
//! 対象= AC-124-1(窓の root を組に足す純関数・並び・見出しの数・同じフォルダ名の区別)・AC-124-2(ssh の窓の組・登録の無いホストの見出し・
//! 偽の sftp の木で git の本体を決める・読めないときは窓の root のまま・同じ root は読み直さない)・AC-124-6 の値の部分(窓を選ぶ純関数)・
//! AC-124-7 の値の部分(各窓の Agents のパネルの行が窓の有無で変わらない)。
//! command の形・権限・`generate_handler!`・配り直しの配線・走査・依存の集合は src-tauri/tests/acceptance_req124b.rs。画面は
//! src/components/agents/AgentsWindowView.req124.wiring.test.ts・AgentsWindowPage.req124.wiring.test.ts・src/lib/agents/root-actions.req124.acceptance.test.ts。
//!
//! ここのテストはファイルシステムにもネットワークにも触れない(手元の `.git` は差し替えの木・ssh は偽の `FileProvider`)。プロセスを起こさない。
//!
//! ## 実装への約束(test-writer が決めた形。implementer はこれに従う)
//! ### `vellis_lib::agents::table`(今のファイルに足す・変える)
//! - `RootGroup` に `pub has_window: bool` を足す(JSON も `has_window`)。その組の root に文書の窓が 1 つ以上ある(契約3 の 1: Show Window を出す組)。
//!   Other の組・窓の無い組は false
//! - `MachineGroup` に `pub window_roots: Vec<RowRoot>` を足す(そのマシンの窓の組の root=git の本体。`path` は絶対パス・`display_path` は
//!   This Mac なら `~` に縮めたもの・ssh ならパスのまま)。`machines_of`・`remote_machine_group` は空で作る。JSON に出すかは問わない
//! - `pub fn group_by_root(rows: Vec<AgentRow>, windows: &[RowRoot]) -> Vec<RootGroup>`(引数を足す。今の呼び出しは `&[]`)
//!   - 行の組は今のまま(並び・数・待ち・行の並び)。`windows` の root(表示の形=`sanitize_untrusted_text` で比べる。今の組と同じ)が行の組と同じなら、
//!     その組の `has_window` を true にするだけ。同じ root の行が無ければ、行の無い組(`rows` 空・`waiting` 0・`has_window` true)を作る。
//!     同じ root が 2 回来ても組は 1 つ
//!   - 並び: 待ちのある組 → ほかのエージェントの組(今の決まり)→ 窓だけの組(名前の順・大文字と小文字を区別しない・同じ名前は path の順)→ Other
//!   - 親のフォルダの添え(`parent_hint`)は、窓だけの組も含めて同じ名前が 2 つ以上のときに付ける
//! - `impl MachineGroup { pub fn roots(&self) }` = places の全部の行と `self.window_roots` を `group_by_root` したもの
//! - `RemotePhase` に `WindowsOnly` を足す(JSON `{"kind":"windows_only"}`)= 登録の無い ssh のホストの、窓の組だけのマシン(セッションを取りに行かない)
//! ### `vellis_lib::agent_windows`(新しいファイル `src-tauri/src/agent_windows.rs`。lib.rs に `pub mod agent_windows;`)
//! - `pub const AGENTS_SHOW_ROOT_WINDOW_COMMAND: &str = "agents_show_root_window";`
//! - `#[derive(Clone, Debug, PartialEq, Eq)] pub enum WindowRootPlace { Local { path: String }, Ssh { authority: String, path: String } }`
//! - `pub fn window_root_place(root: &str) -> Option<WindowRootPlace>`: `file://<絶対パス>`・`<絶対パス>` → Local。`ssh://<authority><絶対パス>` → Ssh
//!   (authority は書かれたまま `[user@]host[:port]`)。パスの末尾の `/` は落とす(`/` だけは `/`)。それ以外(空・相対・`~/…`・ほかの scheme・
//!   パスの無い ssh)は None
//! - `#[derive(Clone, Debug, PartialEq, Eq)] pub struct WindowGroup { pub label: String, pub machine: String, pub root: String }`
//!   = 文書の窓 1 つと、その窓が入る組(`machine` は手元なら `THIS_MAC`・ssh なら authority。`root` はそのマシンの上の git の本体の絶対パス)
//! - `pub fn window_groups(windows: &[WindowRoot], home: Option<&str>, local_git_at: &dyn Fn(&str) -> GitEntry, ssh_root_of: &dyn Fn(&str, &str) -> Option<String>) -> Vec<WindowGroup>`
//!   - 文書の窓(`terminal_allowed` のラベル=`main`・`vellis-<n>`)で root のあるものだけ(印刷の窓・`agents`・Usage の窓・root の無い窓は加えない)
//!   - 手元: `git_root::root_of_cwd_skipping_claude_home` と同じ決まり(`home` の Claude Code のフォルダの下は、その窓の root のまま・何も読まない)で
//!     `local_git_at` を当てる(要件94 契約16)
//!   - ssh: `ssh_root_of(authority, path)`(ためた結果。`SshRootCache::known` の答えを渡す想定)。None なら窓の root のまま
//!   - 並びは問わない(テストは並べ替えて比べる)
//! - `pub fn attach_windows(machines: &mut Vec<MachineGroup>, windows: &[WindowGroup], home: Option<&str>)`(契約1 の 2・3)
//!   - `machine == THIS_MAC` の窓 → This Mac の `window_roots` へ(`display_path` は `home` で `~` に縮める)
//!   - ssh の窓 → 名前が authority と同じリモートのマシン(`remote` が Some)の `window_roots` へ(`display_path` はパスのまま)。同じマシンが無ければ、
//!     今あるマシンの後に、そのホストのマシン(`name` = authority・`places` 空・`remote: Some(RemoteInfo { phase: WindowsOnly, stale: false, as_of_ms: None })`)を
//!     足して入れる。そういうマシンが 2 つ以上なら名前の順(大文字と小文字を区別しない)
//!   - 同じマシンの同じ root は 1 つ。行・places・待ちの数には触れない
//! - `pub fn window_to_show(groups: &[WindowGroup], focus_order: &[String], machine: &str, root: &str) -> Option<String>`(契約3 の 3・4)
//!   - `machine` と `root`(末尾の `/` を落として比べる)が同じ組の窓のうち、`focus_order`(最後に使った窓が先頭)でいちばん前のもの。最小化した窓も
//!     `focus_order` に残るので対象。どれも `focus_order` に無ければ、いちばん新しい窓(`vellis-<n>` の n が数としていちばん大きいもの。`main` はいちばん古い)。
//!     組に窓が無ければ None(何もしない)
//! - `pub async fn ssh_git_root(provider: &dyn FileProvider, authority: &str, path: &str) -> Option<String>`(契約1 の 4)
//!   - `path` から上へ 1 段ずつ、`ssh://<authority><dir>/.git` を `stat` で見る(`git_root::MAX_ROOT_DEPTH` 段まで・最初の `.git` で止まる)。
//!     `Dir` → `.git` フォルダ。`File` → `read_range(uri, 0, GIT_FILE_MAX_BYTES)` の先頭 1 行(改行と `\r` を除く)。`Symlink` → 読めない。
//!     `stat` が `NotFound`・`PermissionDenied` → 無い(次の段へ)。それ以外の失敗(`Io` など=つながっていない・切れた)→ 読むのをやめて None。
//!     ファイルの読み取りが `Io` で失敗 → None。ほかの失敗 → 読めない(そのフォルダ)
//!   - 決め方は `git_root::resolve_root` と同じ(worktree → もとのリポジトリ・サブモジュール・壊れた `.git` → そのフォルダ・何も無い・上限を超えた → `path`)
//!   - `path` に `.claude` という名前のフォルダが含まれるなら、何も読まずに `Some(path)`(リモートの home は分からないので、要件94 契約12 を名前で守る)。
//!     `agent_windows.rs` にはその名前の文字列をそのまま書かない(acceptance_req124b.rs の走査= AC-94-12 の禁止の文字列)。
//!     `git_root.rs` の `CLAUDE_HOME_FOLDER` と同じ `concat!(".", "claude")` の形にする
//!   - `list`・`read_bytes`・`read_text`・`write_text`・`watch` を呼ばない(フォルダの一覧を読まない・丸ごと読まない・書かない)
//! - `#[derive(Debug, Default)] pub struct SshRootCache` と `SshRootCache::new()`・
//!   `pub async fn resolve(&mut self, provider: &dyn FileProvider, authority: &str, path: &str) -> Option<String>`(`ssh_git_root` を、
//!   同じ authority とパスでは 1 回だけ。読めた結果をためる)・`pub fn known(&self, authority: &str, path: &str) -> Option<String>`(ためた結果)・
//!   `pub fn retain(&mut self, keep: impl Fn(&str, &str) -> bool)`(窓の root が変わったら古いものを捨てる)
//!
//! ## 赤の源
//! `vellis_lib::agent_windows` が無い・`RootGroup::has_window`・`MachineGroup::window_roots`・`RemotePhase::WindowsOnly` が無い・`group_by_root` の
//! 引数が 1 つなので、コンパイルで赤。
//!
//! ## 判断の記録(test-writer 2026-12-21)
//! - 窓の root の組は「窓の root に要件94 契約16 の決まりを当てた git の本体」。手元は行と同じ `root_of_cwd_skipping_claude_home` の決まり(契約4 の 1)
//! - ssh の窓のマシンは、ssh の root の authority(書かれたまま)とマシンの名前(Machines の登録=ホストの書き方)が同じかで決める(要件108 契約12b の
//!   `ssh://<host><path>` の逆)。`me@host` と `host` は別のマシン
//! - ssh の `.git` の読み方: 接続の失敗は「読めない・つながっていない」とみて、途中まで読んでも窓の root のまま(None)。`NotFound` と
//!   `PermissionDenied` は、手元の `read_git_entry`(metadata が取れない → 無い)に合わせて「無い」
//! - リモートの `~/.claude` の下は、リモートの home を Vellis が持たないので、パスに `.claude` のフォルダがあれば読まない(手元より広く守る)
//! - 読めなかった結果をためるかは決めない(テストしない)。読めた結果は、同じ root では読み直さない
//! - 窓を選ぶ純関数で、組の窓がどれも `focus_order` に無いときは、要件103 の `window_for_root` と同じく、いちばん新しい窓
//! - 窓だけのマシン(登録の無いホスト)の印は `RemotePhase::WindowsOnly`(画面は `ssh` の印だけで、Connecting… などの添え書きを出さない)

use std::cell::RefCell;
use std::collections::{BTreeSet, HashMap, HashSet};
use std::sync::Mutex;

use async_trait::async_trait;
use tokio::sync::mpsc;

use vellis_lib::agent_panel::{local_rows, panel_rows};
use vellis_lib::agent_windows::{
    attach_windows, ssh_git_root, window_groups, window_root_place, window_to_show, SshRootCache, WindowGroup, WindowRootPlace,
    AGENTS_SHOW_ROOT_WINDOW_COMMAND,
};
use vellis_lib::agents::table::{
    all_machines_of, display, group_by_root, machines_of, waiting_count_of_machines, AgentRow, AgentsSnapshot, MachineGroup, Origin,
    RemoteMachine, RemotePhase, RootGroup, RowRoot, RowStatus, THIS_MAC,
};
use vellis_lib::agents::usage::UsageState;
use vellis_lib::errors::FsError;
use vellis_lib::fs::entry::{Entry, FileKind};
use vellis_lib::fs::provider::{FileProvider, WatchEvent, WatchHandle};
use vellis_lib::fs::uri::Uri;
use vellis_lib::git_root::{resolve_root, GitEntry, GIT_FILE_MAX_BYTES, MAX_ROOT_DEPTH};
use vellis_lib::window::for_root::WindowRoot;

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const NOW: u64 = 1_797_200_000_000;
const HOME: &str = "/Users/me";

fn s(text: &str) -> Option<String> {
    Some(text.to_string())
}

fn rr(path: &str, display_path: &str) -> RowRoot {
    RowRoot { path: path.to_string(), display_path: display_path.to_string() }
}

fn row(key: &str, status: RowStatus, root: Option<(&str, &str)>, changed_at_ms: u64) -> AgentRow {
    AgentRow {
        key: key.to_string(),
        kind: "claude",
        origin: Origin::Other { tty: None },
        display: display(&status),
        status,
        name: key.to_string(),
        cwd: root.map(|(_, shown)| shown.to_string()),
        session_id: None,
        pid: None,
        started_at_ms: None,
        changed_at_ms,
        msg: None,
        children: Vec::new(),
        active_children: 0,
        usage: None,
        root: root.map(|(path, shown)| rr(path, shown)),
    }
}

fn names(groups: &[RootGroup]) -> Vec<&str> {
    groups.iter().map(|g| g.name.as_str()).collect()
}

fn group<'a>(groups: &'a [RootGroup], path: &str) -> &'a RootGroup {
    groups.iter().find(|g| g.path.as_deref() == Some(path)).unwrap_or_else(|| panic!("no group of {path}: {:?}", names(groups)))
}

fn win(label: &str, root: Option<&str>) -> WindowRoot {
    WindowRoot { label: label.to_string(), root: root.map(str::to_string) }
}

fn wg(label: &str, machine: &str, root: &str) -> WindowGroup {
    WindowGroup { label: label.to_string(), machine: machine.to_string(), root: root.to_string() }
}

fn labels(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| s.to_string()).collect()
}

/// 差し替えの木: `<dir>/.git` の見え方を dir ごとに。無い dir は Missing。尋ねられた dir を残す。
struct Tree {
    entries: HashMap<String, GitEntry>,
    asked: RefCell<Vec<String>>,
}

impl Tree {
    fn new(entries: &[(&str, GitEntry)]) -> Self {
        Self { entries: entries.iter().map(|(d, e)| (d.to_string(), e.clone())).collect(), asked: RefCell::new(Vec::new()) }
    }
    fn git_at(&self, dir: &str) -> GitEntry {
        self.asked.borrow_mut().push(dir.to_string());
        self.entries.get(dir).cloned().unwrap_or(GitEntry::Missing)
    }
}

fn file(line: &str) -> GitEntry {
    GitEntry::File(line.to_string())
}

fn sorted(mut groups: Vec<WindowGroup>) -> Vec<WindowGroup> {
    groups.sort_by(|a, b| a.label.cmp(&b.label));
    groups
}

fn snapshot_of(machines: Vec<MachineGroup>) -> AgentsSnapshot {
    AgentsSnapshot {
        waiting_count: waiting_count_of_machines(&machines),
        machines,
        usage: UsageState::default(),
        failure: None,
        stale: false,
        updated_at_ms: None,
        generated_at_ms: NOW,
    }
}

// ---------------------------------------------------------------------------
// 偽の sftp(`FileProvider`)
// ---------------------------------------------------------------------------

#[derive(Clone)]
enum Node {
    Dir,
    File(Vec<u8>),
    Link,
}

/// `<dir>/.git` だけを持つ ssh の木。`stat` と `read_range` に答え、ほかの呼び出しは `forbidden` に残して断る。
struct FakeSftp {
    user: Option<String>,
    host: String,
    port: Option<u16>,
    /// key = `.git` の絶対パス(`/srv/w/repo/.git`)
    nodes: HashMap<String, Node>,
    /// stat が PermissionDenied になる `.git` のパス
    denied: HashSet<String>,
    /// つながっていない: どの stat も Io で失敗する
    disconnected: bool,
    /// ファイルの読み取りだけが Io で失敗する(接続が途中で切れた)
    read_breaks: bool,
    stats: Mutex<Vec<String>>,
    reads: Mutex<Vec<(String, u64, u64)>>,
    forbidden: Mutex<Vec<String>>,
}

impl FakeSftp {
    fn new(authority: &str, nodes: &[(&str, Node)]) -> Self {
        let (user, rest) = match authority.split_once('@') {
            Some((u, r)) => (Some(u.to_string()), r),
            None => (None, authority),
        };
        let (host, port) = match rest.split_once(':') {
            Some((h, p)) => (h.to_string(), Some(p.parse().unwrap())),
            None => (rest.to_string(), None),
        };
        Self {
            user,
            host,
            port,
            nodes: nodes.iter().map(|(p, n)| (p.to_string(), n.clone())).collect(),
            denied: HashSet::new(),
            disconnected: false,
            read_breaks: false,
            stats: Mutex::new(Vec::new()),
            reads: Mutex::new(Vec::new()),
            forbidden: Mutex::new(Vec::new()),
        }
    }

    /// uri のパス(`//` を 1 つにまとめる)。authority が違えば forbidden に残す。
    fn path_of(&self, what: &str, uri: &Uri) -> String {
        let ok_authority = uri.scheme == "ssh"
            && uri.authority.as_ref().is_some_and(|a| a.host == self.host && a.user == self.user && a.port == self.port);
        if !ok_authority {
            self.forbidden.lock().unwrap().push(format!("{what} on another place: {}", uri.raw));
        }
        let mut path = uri.path.to_string_lossy().into_owned();
        while path.contains("//") {
            path = path.replace("//", "/");
        }
        path
    }

    fn stat_count(&self) -> usize {
        self.stats.lock().unwrap().len()
    }

    fn calls(&self) -> usize {
        self.stat_count() + self.reads.lock().unwrap().len()
    }

    fn forbidden(&self) -> Vec<String> {
        self.forbidden.lock().unwrap().clone()
    }
}

fn entry(uri: &Uri, kind: FileKind) -> Entry {
    Entry { uri: uri.raw.clone(), name: ".git".to_string(), kind, size: None, modified: None, link: None }
}

fn broken_connection() -> FsError {
    FsError::Io(std::io::Error::new(std::io::ErrorKind::NotConnected, "the connection is gone"))
}

#[async_trait]
impl FileProvider for FakeSftp {
    fn scheme(&self) -> &'static str {
        "ssh"
    }

    async fn list(&self, uri: &Uri) -> Result<Vec<Entry>, FsError> {
        self.forbidden.lock().unwrap().push(format!("list {}", uri.raw));
        Err(FsError::Unsupported("list".into()))
    }

    async fn stat(&self, uri: &Uri) -> Result<Entry, FsError> {
        let path = self.path_of("stat", uri);
        self.stats.lock().unwrap().push(path.clone());
        if self.disconnected {
            return Err(broken_connection());
        }
        if self.denied.contains(&path) {
            return Err(FsError::PermissionDenied(path));
        }
        match self.nodes.get(&path) {
            Some(Node::Dir) => Ok(entry(uri, FileKind::Dir)),
            Some(Node::File(_)) => Ok(entry(uri, FileKind::File)),
            Some(Node::Link) => Ok(entry(uri, FileKind::Symlink)),
            None => Err(FsError::NotFound(path)),
        }
    }

    async fn read_bytes(&self, uri: &Uri) -> Result<Vec<u8>, FsError> {
        self.forbidden.lock().unwrap().push(format!("read_bytes {}", uri.raw));
        Err(FsError::Unsupported("read_bytes".into()))
    }

    async fn read_range(&self, uri: &Uri, start: u64, max_len: u64) -> Result<Vec<u8>, FsError> {
        let path = self.path_of("read_range", uri);
        self.reads.lock().unwrap().push((path.clone(), start, max_len));
        if self.disconnected || self.read_breaks {
            return Err(broken_connection());
        }
        match self.nodes.get(&path) {
            Some(Node::File(bytes)) => {
                let start = (start as usize).min(bytes.len());
                let end = start.saturating_add(max_len as usize).min(bytes.len());
                Ok(bytes[start..end].to_vec())
            }
            _ => Err(FsError::NotFound(path)),
        }
    }

    async fn read_text(&self, uri: &Uri) -> Result<String, FsError> {
        self.forbidden.lock().unwrap().push(format!("read_text {}", uri.raw));
        Err(FsError::Unsupported("read_text".into()))
    }

    async fn write_text(&self, uri: &str, _content: &str) -> Result<(), FsError> {
        self.forbidden.lock().unwrap().push(format!("write_text {uri}"));
        Err(FsError::Unsupported("write_text".into()))
    }

    async fn watch(&self, uri: &Uri, _tx: mpsc::Sender<WatchEvent>) -> Result<WatchHandle, FsError> {
        self.forbidden.lock().unwrap().push(format!("watch {}", uri.raw));
        Err(FsError::Unsupported("watch".into()))
    }
}

const AUTH: &str = "me@build-box:2222";

fn git_file(text: &str) -> Node {
    Node::File(text.as_bytes().to_vec())
}

/// ssh の木(`/srv/w` の下):
/// - repo: `.git` フォルダ
/// - repo-wt: worktree の `.git` ファイル(絶対の gitdir)・rel-wt: 相対の gitdir・crlf-wt: 行末が CRLF
/// - repo/mod: サブモジュール(`gitdir: ../.git/modules/mod`)・broken: 壊れた `.git`・empty: 空の `.git`・link: `.git` がシンボリックリンク
/// - big-wt: 先頭行は worktree の gitdir、その後に 10 KiB のごみ
fn ssh_tree() -> Vec<(&'static str, Node)> {
    let mut big = b"gitdir: /srv/w/repo/.git/worktrees/big-wt\n".to_vec();
    big.extend(vec![b'x'; 10 * 1024]);
    vec![
        ("/srv/w/repo/.git", Node::Dir),
        ("/srv/w/repo-wt/.git", git_file("gitdir: /srv/w/repo/.git/worktrees/repo-wt\n")),
        ("/srv/w/rel-wt/.git", git_file("gitdir: ../repo/.git/worktrees/rel-wt\n")),
        ("/srv/w/crlf-wt/.git", git_file("gitdir: /srv/w/repo/.git/worktrees/crlf-wt\r\n")),
        ("/srv/w/repo/mod/.git", git_file("gitdir: ../.git/modules/mod\n")),
        ("/srv/w/broken/.git", git_file("this is not a git file\n")),
        ("/srv/w/empty/.git", git_file("")),
        ("/srv/w/link/.git", Node::Link),
        ("/srv/w/big-wt/.git", Node::File(big)),
    ]
}

// ---------------------------------------------------------------------------
// AC-124-1 — 窓の root の場所と、手元の窓の組
// ---------------------------------------------------------------------------

/// 1. 窓の root の書き方: 手元(`file://` か絶対パス)・ssh(authority は書かれたまま)。末尾の `/` は落とす。root にならないものは None。
#[test]
fn ac124_1_window_root_place_reads_local_and_ssh_roots() {
    let local = |p: &str| Some(WindowRootPlace::Local { path: p.to_string() });
    let ssh = |a: &str, p: &str| Some(WindowRootPlace::Ssh { authority: a.to_string(), path: p.to_string() });
    assert_eq!(window_root_place("file:///Users/me/w/product-vellis"), local("/Users/me/w/product-vellis"));
    assert_eq!(window_root_place("/Users/me/w/product-vellis/"), local("/Users/me/w/product-vellis"), "the trailing / is dropped");
    assert_eq!(window_root_place("file:///"), local("/"), "/ stays /");
    assert_eq!(window_root_place("ssh://mac-mini/home/u/render-farm"), ssh("mac-mini", "/home/u/render-farm"));
    assert_eq!(window_root_place("ssh://me@build-box:2222/srv/w/repo/"), ssh("me@build-box:2222", "/srv/w/repo"), "the authority as written");
    for not_a_root in ["", "relative/dir", "~/w/x", "ssh://host-without-path", "ssh:///no-host", "http://example.com/x", "web://x/y"] {
        assert_eq!(window_root_place(not_a_root), None, "{not_a_root:?} is no window root");
    }
}

/// 2. 契約1 の 1・2: 文書の窓だけ・root のあるものだけ。手元の窓は git の本体の組(worktree・下のフォルダもリポジトリ・git の外は root のまま)。
///    home の Claude Code のフォルダの下は root のまま・`.git` を読まない(契約4 の 1)。ssh の窓はためた結果、無ければ窓の root のまま。
#[test]
fn ac124_1_window_groups_put_local_windows_in_their_git_repository() {
    let tree = Tree::new(&[
        ("/Users/me/w/product-vellis", GitEntry::Dir),
        ("/Users/me/w/pv-wt", file("gitdir: /Users/me/w/product-vellis/.git/worktrees/pv-wt")),
        ("/Users/me", GitEntry::Missing),
    ]);
    let windows = vec![
        win("main", Some("file:///Users/me/w/product-vellis")),
        win("vellis-1", Some("/Users/me/w/product-vellis/docs/notes")),
        win("vellis-2", Some("file:///Users/me/w/pv-wt")),
        win("vellis-3", Some("/Users/me/notes")),
        win("vellis-4", None),
        win("vellis-5", Some("ssh://me@build-box:2222/srv/w/repo/docs")),
        win("vellis-6", Some("ssh://mac-mini/home/u/elsewhere")),
        win("vellis-7", Some("/Users/me/.claude/projects")),
        win("vellis-8", Some("~/w/x")),
        win("print-1", Some("/Users/me/w/product-vellis")),
        win("agents", Some("/Users/me/w/product-vellis")),
        win("usage", Some("/Users/me/w/product-vellis")),
        win("web-1", Some("/Users/me/w/product-vellis")),
    ];
    let ssh_asked: RefCell<Vec<(String, String)>> = RefCell::new(Vec::new());
    let ssh_root_of = |authority: &str, path: &str| {
        ssh_asked.borrow_mut().push((authority.to_string(), path.to_string()));
        (authority == "me@build-box:2222" && path == "/srv/w/repo/docs").then(|| "/srv/w/repo".to_string())
    };
    let groups = sorted(window_groups(&windows, Some(HOME), &|dir: &str| tree.git_at(dir), &ssh_root_of));
    assert_eq!(
        groups,
        vec![
            wg("main", THIS_MAC, "/Users/me/w/product-vellis"),
            wg("vellis-1", THIS_MAC, "/Users/me/w/product-vellis"),
            wg("vellis-2", THIS_MAC, "/Users/me/w/product-vellis"),
            wg("vellis-3", THIS_MAC, "/Users/me/notes"),
            wg("vellis-5", "me@build-box:2222", "/srv/w/repo"),
            wg("vellis-6", "mac-mini", "/home/u/elsewhere"),
            wg("vellis-7", THIS_MAC, "/Users/me/.claude/projects"),
        ],
        "a window under a folder of the repository / a worktree joins the repository; outside git the root itself; \
         no print / agents / usage / web / root-less / ~ window"
    );
    let asked = tree.asked.borrow();
    assert!(
        !asked.iter().any(|d| d.starts_with("/Users/me/.claude")),
        "nothing under the home's Claude Code folder is looked at (契約4 の 1): {asked:?}"
    );
    assert!(!asked.iter().any(|d| d.starts_with("/srv") || d.starts_with("/home/u")), "an ssh root is never looked at on this Mac: {asked:?}");
    drop(asked); // tree.git_at below borrows `asked` mutably
    let mut ssh_asked = ssh_asked.into_inner();
    ssh_asked.sort();
    assert_eq!(
        ssh_asked,
        vec![("mac-mini".to_string(), "/home/u/elsewhere".to_string()), ("me@build-box:2222".to_string(), "/srv/w/repo/docs".to_string())],
        "the ssh windows ask for what was read of their root"
    );

    // the local rule is the one of the rows (要件94 契約16): the same tree gives the same root as resolve_root
    for path in ["/Users/me/w/product-vellis/docs/notes", "/Users/me/w/pv-wt", "/Users/me/notes"] {
        let one = window_groups(&[win("vellis-9", Some(path))], Some(HOME), &|dir: &str| tree.git_at(dir), &|_: &str, _: &str| None);
        assert_eq!(one.len(), 1);
        assert_eq!(Some(one[0].root.clone()), resolve_root(Some(path), &|dir: &str| tree.git_at(dir)), "{path}");
    }
    assert!(window_groups(&[], Some(HOME), &|dir: &str| tree.git_at(dir), &|_: &str, _: &str| None).is_empty());
}

// ---------------------------------------------------------------------------
// AC-124-1 — group_by_root に窓の root を渡す
// ---------------------------------------------------------------------------

/// 3. 契約1 の 2・5・6: 窓のある root は行が無くても組になる。並びは 待ち → ほかのエージェントの組(今のまま)→ 窓だけの組(名前の順)→ Other。
///    見出しの数は行の数のまま(窓の数を数えない)。窓のある組に `has_window`。同じ root の窓が 2 つでも組は 1 つ。
#[test]
fn ac124_1_window_only_roots_come_after_the_agent_roots() {
    let pv = ("/Users/me/w/product-vellis", "~/w/product-vellis");
    let office = ("/Users/me/w/office-yutani", "~/w/office-yutani");
    let alpha = ("/Users/me/w/alpha", "~/w/alpha");
    let rows = vec![
        row("pv-1", RowStatus::Idle, Some(pv), 10),
        row("pv-2", RowStatus::NeedsPermission, Some(pv), 20),
        row("office-1", RowStatus::Working(None), Some(office), 30),
        row("alpha-1", RowStatus::Idle, Some(alpha), 40),
        row("other-1", RowStatus::NeedsAnswer, None, 50),
    ];
    let windows = vec![
        rr("/Users/me/w/product-vellis", "~/w/product-vellis"),
        rr("/Users/me/w/zeta", "~/w/zeta"),
        rr("/Users/me/w/Beta", "~/w/Beta"),
        rr("/Users/me/w/product-ai-cad", "~/w/product-ai-cad"),
        rr("/Users/me/w/zeta", "~/w/zeta"),
        rr("/Users/me/w/alpha", "~/w/alpha"),
    ];
    let before = group_by_root(rows.clone(), &[]);
    let groups = group_by_root(rows.clone(), &windows);
    assert_eq!(
        names(&groups),
        vec!["product-vellis", "alpha", "office-yutani", "Beta", "product-ai-cad", "zeta", "Other"],
        "waiting → the other agent groups as today → the window-only groups by name ignoring case → Other"
    );
    assert_eq!(
        names(&before),
        vec!["product-vellis", "alpha", "office-yutani", "Other"],
        "no windows: as before (no empty root)"
    );
    // the agent groups keep their order, rows, counts and waiting
    let agent_names: Vec<&str> = names(&groups).into_iter().filter(|n| names(&before).contains(n)).collect();
    assert_eq!(agent_names, names(&before), "the order of the agent groups does not change");
    for b in &before {
        let g = groups.iter().find(|g| g.path == b.path && g.name == b.name).unwrap();
        assert_eq!(g.rows, b.rows, "{}: the same rows in the same order", b.name);
        assert_eq!(g.waiting, b.waiting, "{}: waiting", b.name);
        assert_eq!(g.parent_hint, b.parent_hint, "{}", b.name);
        assert!(!b.has_window, "{}: no window was given", b.name);
    }
    // window-only groups
    for (path, name, shown) in [
        ("/Users/me/w/Beta", "Beta", "~/w/Beta"),
        ("/Users/me/w/product-ai-cad", "product-ai-cad", "~/w/product-ai-cad"),
        ("/Users/me/w/zeta", "zeta", "~/w/zeta"),
    ] {
        let g = group(&groups, path);
        assert_eq!(g.name, name);
        assert_eq!(g.display_path.as_deref(), Some(shown));
        assert!(g.rows.is_empty(), "{name}: no row (`{name} (0)`)");
        assert_eq!(g.waiting, 0);
        assert!(g.has_window, "{name}: a window-only group has a window");
    }
    assert_eq!(groups.iter().filter(|g| g.path.as_deref() == Some("/Users/me/w/zeta")).count(), 1, "two windows of zeta: one group");
    assert!(group(&groups, "/Users/me/w/product-vellis").has_window, "an agent group with a window has one too (契約3 の 1)");
    assert!(group(&groups, "/Users/me/w/alpha").has_window);
    assert!(!group(&groups, "/Users/me/w/office-yutani").has_window, "no window of office-yutani");
    let other = groups.last().unwrap();
    assert_eq!(other.name, "Other");
    assert!(!other.has_window, "Other never has a window");
    // 契約1 の 6: the count is the rows (2), never the windows
    assert_eq!(group(&groups, "/Users/me/w/product-vellis").rows.len(), 2);

    // only windows: every group is a window-only group, by name
    let only = group_by_root(Vec::new(), &windows[1..4]);
    assert_eq!(names(&only), vec!["Beta", "product-ai-cad", "zeta"], "no rows: the window-only groups by name, no Other");
    assert!(group_by_root(Vec::new(), &[]).is_empty(), "no rows, no windows: no group");
}

/// 4. 契約1 の 6: 同じフォルダ名の root の区別(親のフォルダの添え)は、窓だけの組も含めて行う。窓の root も表示の形で比べる(Issue #1047)。
#[test]
fn ac124_1_same_folder_names_are_told_apart_with_window_only_groups_too() {
    let rows = vec![row("old", RowStatus::Idle, Some(("/Users/me/old/vellis", "~/old/vellis")), 1)];
    let windows = vec![rr("/Users/me/new/vellis", "~/new/vellis"), rr("/srv/vellis", "/srv/vellis"), rr("/Users/me/w/solo", "~/w/solo")];
    let groups = group_by_root(rows, &windows);
    let vellis: Vec<&RootGroup> = groups.iter().filter(|g| g.name == "vellis").collect();
    assert_eq!(vellis.len(), 3);
    let hints: BTreeSet<Option<&str>> = vellis.iter().map(|g| g.parent_hint.as_deref()).collect();
    assert_eq!(hints, [Some("~/new"), Some("~/old"), Some("/srv")].into_iter().collect(), "each vellis gets its parent folder, the window-only ones too");
    assert_eq!(group(&groups, "/Users/me/w/solo").parent_hint, None, "a name used once has none");
    assert_eq!(group(&groups, "/Users/me/old/vellis").rows.len(), 1, "the agent group first");
    assert_eq!(names(&groups)[0], "vellis");
    // the window-only groups by name ignoring case, the same name by path
    let order: Vec<(&str, &str)> = groups[1..].iter().map(|g| (g.name.as_str(), g.path.as_deref().unwrap())).collect();
    assert_eq!(order, vec![("solo", "/Users/me/w/solo"), ("vellis", "/Users/me/new/vellis"), ("vellis", "/srv/vellis")]);

    // a window root that is the same as a row root once shown (Issue #1047) is that root's group
    let tricky = "/Users/me/w/re\u{202e}po";
    let rows = vec![row("t", RowStatus::Idle, Some((tricky, tricky)), 1)];
    let groups = group_by_root(rows, &[rr(tricky, tricky)]);
    assert_eq!(groups.len(), 1, "one card: {:?}", names(&groups));
    assert!(groups[0].has_window);
}

/// 5. 契約1 の 2・6: This Mac の窓は This Mac の組に(`~` で縮めた形)。マシンの組の JSON の `roots` に窓だけの組と `has_window`。
///    待ちの数(StatusBar)・行・場所の組は窓で変わらない。
#[test]
fn ac124_1_attach_windows_gives_this_mac_its_window_roots() {
    let pv = ("/Users/me/w/product-vellis", "~/w/product-vellis");
    let local = vec![row("pv-1", RowStatus::NeedsAnswer, Some(pv), 10), row("nocwd", RowStatus::Idle, None, 20)];
    let plain = machines_of(local.clone());
    let mut machines = machines_of(local.clone());
    attach_windows(
        &mut machines,
        &[
            wg("main", THIS_MAC, "/Users/me/w/product-vellis"),
            wg("vellis-1", THIS_MAC, "/Users/me/w/product-ai-cad"),
            wg("vellis-2", THIS_MAC, "/Users/me/w/product-ai-cad"),
            wg("vellis-3", THIS_MAC, "/opt/elsewhere"),
        ],
        Some(HOME),
    );
    assert_eq!(machines.len(), 1, "no machine is added for This Mac's windows");
    let mac = &machines[0];
    assert_eq!(mac.name, THIS_MAC);
    assert_eq!(mac.places, plain[0].places, "the rows and the place groups do not change");
    assert_eq!(mac.remote, None);
    let roots: BTreeSet<(String, String)> = mac.window_roots.iter().map(|r| (r.path.clone(), r.display_path.clone())).collect();
    assert_eq!(
        roots,
        [
            ("/Users/me/w/product-vellis".to_string(), "~/w/product-vellis".to_string()),
            ("/Users/me/w/product-ai-cad".to_string(), "~/w/product-ai-cad".to_string()),
            ("/opt/elsewhere".to_string(), "/opt/elsewhere".to_string()),
        ]
        .into_iter()
        .collect(),
        "each root once, written with ~ under the home"
    );
    assert_eq!(mac.window_roots.len(), 3, "two windows of one root: one entry");
    let groups = mac.roots();
    assert_eq!(names(&groups), vec!["product-vellis", "elsewhere", "product-ai-cad", "Other"]);
    assert_eq!(groups, group_by_root(local, &mac.window_roots), "roots() = the rows and the window roots, grouped");
    assert_eq!(waiting_count_of_machines(&machines), waiting_count_of_machines(&plain), "windows add nothing to the waiting count");

    let json = serde_json::to_value(mac).unwrap();
    let cad = json["roots"].as_array().unwrap().iter().find(|g| g["name"] == "product-ai-cad").expect("the window-only group is sent");
    assert_eq!(cad["rows"], serde_json::json!([]));
    assert_eq!(cad["waiting"], 0);
    assert_eq!(cad["has_window"], true);
    assert_eq!(cad["path"], "/Users/me/w/product-ai-cad");
    assert_eq!(cad["display_path"], "~/w/product-ai-cad");
    let pv_json = json["roots"].as_array().unwrap().iter().find(|g| g["name"] == "product-vellis").unwrap();
    assert_eq!(pv_json["has_window"], true);
    let other = json["roots"].as_array().unwrap().last().unwrap();
    assert_eq!(other["name"], "Other");
    assert_eq!(other["has_window"], false);

    // no windows: as before
    let mut untouched = machines_of(vec![row("pv-1", RowStatus::NeedsAnswer, Some(pv), 10)]);
    attach_windows(&mut untouched, &[], Some(HOME));
    assert_eq!(untouched, machines_of(vec![row("pv-1", RowStatus::NeedsAnswer, Some(pv), 10)]));
}

// ---------------------------------------------------------------------------
// AC-124-2 — ssh の窓のマシン
// ---------------------------------------------------------------------------

/// 6. 契約1 の 3: ssh の窓は、登録したマシン(名前= authority)の下に。登録の無いホストは、登録したマシンの後に、そのホストのマシン
///    (`<host>  ssh` の見出し・窓だけ・`RemotePhase::WindowsOnly`)。そのマシンには行も場所の組も無い(セッションを取りに行かない)。
#[test]
fn ac124_2_ssh_windows_join_their_registered_machine_or_get_a_heading_of_their_own() {
    let farm = ("/home/u/render-farm", "~/render-farm");
    let mut mini = RemoteMachine::new("mac-mini");
    mini.apply_rows(vec![row("remote:mac-mini:pid:1", RowStatus::Idle, Some(farm), 10)], NOW);
    let studio = RemoteMachine::new("studio");
    let remotes = vec![mini, studio];
    let local = vec![row("pv-1", RowStatus::Idle, Some(("/Users/me/w/product-vellis", "~/w/product-vellis")), 10)];
    let plain = all_machines_of(local.clone(), &remotes);
    let mut machines = all_machines_of(local.clone(), &remotes);
    attach_windows(
        &mut machines,
        &[
            wg("vellis-1", "mac-mini", "/home/u/render-farm"),
            wg("vellis-2", "mac-mini", "/home/u/notes"),
            wg("vellis-3", "zz-box", "/srv/zz"),
            wg("vellis-4", "Build-Box", "/srv/build"),
            wg("vellis-5", "zz-box", "/srv/zz"),
            wg("vellis-6", "me@mac-mini", "/home/me/x"),
        ],
        Some(HOME),
    );
    assert_eq!(
        machines.iter().map(|m| m.name.as_str()).collect::<Vec<_>>(),
        vec![THIS_MAC, "mac-mini", "studio", "Build-Box", "me@mac-mini", "zz-box"],
        "This Mac, the registered machines as they were, then a machine per host that is not registered (by name ignoring case)"
    );
    // the registered machine: its rows as they were, a window-only group added
    let mini = &machines[1];
    assert_eq!(mini.places, plain[1].places);
    assert_eq!(mini.remote, plain[1].remote, "its phase does not change");
    let roots = mini.roots();
    assert_eq!(names(&roots), vec!["render-farm", "notes"]);
    assert!(roots.iter().all(|g| g.has_window));
    assert_eq!(group(&roots, "/home/u/notes").display_path.as_deref(), Some("/home/u/notes"), "an ssh window root is written as its path");
    assert_eq!(group(&roots, "/home/u/render-farm").display_path.as_deref(), Some("~/render-farm"), "the rows' group keeps its own ~ path");
    assert_eq!(machines[2], plain[2], "a registered machine without windows is untouched");

    for (at, host, paths) in [(3, "Build-Box", vec!["/srv/build"]), (4, "me@mac-mini", vec!["/home/me/x"]), (5, "zz-box", vec!["/srv/zz"])] {
        let m = &machines[at];
        assert_eq!(m.name, host);
        assert!(m.places.is_empty(), "{host}: no session is read there");
        let remote = m.remote.as_ref().expect("an ssh machine: the heading has the ssh mark");
        assert_eq!(remote.phase, RemotePhase::WindowsOnly, "{host}: windows only");
        assert!(!remote.stale);
        assert_eq!(remote.as_of_ms, None);
        let roots = m.roots();
        assert_eq!(roots.iter().map(|g| g.path.clone().unwrap()).collect::<Vec<_>>(), paths, "{host}: one group per root");
        assert!(roots.iter().all(|g| g.rows.is_empty() && g.has_window && g.waiting == 0));
        let json = serde_json::to_value(m).unwrap();
        assert_eq!(json["remote"]["phase"], serde_json::json!({ "kind": "windows_only" }), "{host}: {json}");
    }
    assert_eq!(waiting_count_of_machines(&machines), waiting_count_of_machines(&plain));
    assert_eq!(remotes.len(), 2, "the registered machines stay two (no session is fetched from the others)");
}

/// 7. 契約1 の 4: ssh の窓の git の本体を、偽の sftp の木で決める(`.git` フォルダ・下のフォルダ・worktree(絶対・相対・CRLF)・サブモジュール・
///    壊れた / 空の / リンクの `.git` → そのフォルダ・git の外 → 窓の root)。見るのは `<dir>/.git` の stat と、`.git` ファイルの先頭 4 KiB だけ。
#[tokio::test]
async fn ac124_2_the_git_root_of_an_ssh_window_comes_from_the_sftp_tree() {
    let cases = [
        ("/srv/w/repo", "/srv/w/repo"),
        ("/srv/w/repo/docs/sub", "/srv/w/repo"),
        ("/srv/w/repo-wt", "/srv/w/repo"),
        ("/srv/w/repo-wt/src", "/srv/w/repo"),
        ("/srv/w/rel-wt", "/srv/w/repo"),
        ("/srv/w/crlf-wt", "/srv/w/repo"),
        ("/srv/w/big-wt", "/srv/w/repo"),
        ("/srv/w/repo/mod/lib", "/srv/w/repo/mod"),
        ("/srv/w/broken/x", "/srv/w/broken"),
        ("/srv/w/empty", "/srv/w/empty"),
        ("/srv/w/link/y", "/srv/w/link"),
        ("/srv/outside/git", "/srv/outside/git"),
    ];
    for (path, want) in cases {
        let sftp = FakeSftp::new(AUTH, &ssh_tree());
        assert_eq!(ssh_git_root(&sftp, AUTH, path).await, s(want), "{path}");
        assert_eq!(sftp.forbidden(), Vec::<String>::new(), "{path}: only stat and read_range on the window's host");
        let stats = sftp.stats.lock().unwrap().clone();
        assert!(stats.iter().all(|p| p.ends_with("/.git")), "{path}: only <dir>/.git is looked at: {stats:?}");
        for (read, start, max_len) in sftp.reads.lock().unwrap().iter() {
            assert!(read.ends_with("/.git"), "{path}: only a .git file is read");
            assert_eq!((*start, *max_len), (0, GIT_FILE_MAX_BYTES as u64), "{path}: the first {GIT_FILE_MAX_BYTES} bytes only");
        }
    }
    // the walk goes up from the window's root and stops at the first .git
    let sftp = FakeSftp::new(AUTH, &ssh_tree());
    assert_eq!(ssh_git_root(&sftp, AUTH, "/srv/w/repo/docs/sub").await, s("/srv/w/repo"));
    assert_eq!(
        sftp.stats.lock().unwrap().clone(),
        vec!["/srv/w/repo/docs/sub/.git", "/srv/w/repo/docs/.git", "/srv/w/repo/.git"],
        "from the root up, one folder at a time, not past the first .git"
    );
    assert!(sftp.reads.lock().unwrap().is_empty(), "a .git folder is not read");
    // outside git: up to / and the window's root itself
    let sftp = FakeSftp::new(AUTH, &ssh_tree());
    assert_eq!(ssh_git_root(&sftp, AUTH, "/srv/outside/git").await, s("/srv/outside/git"));
    assert_eq!(sftp.stats.lock().unwrap().last().map(String::as_str), Some("/.git"), "up to /");
}

/// 8. 契約1 の 4: 上限は要件94 契約16 と同じ(64 段)。超えたら窓の root のまま。`PermissionDenied` は「無い」(次の段へ)。
#[tokio::test]
async fn ac124_2_the_ssh_walk_has_the_depth_limit_of_contract_16() {
    let deep: String = (1..=70).map(|i| format!("/d{i}")).collect();
    let sftp = FakeSftp::new(AUTH, &[("/.git", Node::Dir)]);
    assert_eq!(ssh_git_root(&sftp, AUTH, &deep).await, Some(deep.clone()), "past the limit: the window's root");
    assert_eq!(sftp.stat_count(), MAX_ROOT_DEPTH, "at most {MAX_ROOT_DEPTH} folders are looked at");

    let mut sftp = FakeSftp::new(AUTH, &ssh_tree());
    sftp.denied.insert("/srv/w/repo/docs/.git".to_string());
    assert_eq!(ssh_git_root(&sftp, AUTH, "/srv/w/repo/docs").await, s("/srv/w/repo"), "a .git that cannot be looked at is passed (as read_git_entry)");
}

/// 9. 契約1 の 4: つながっていない・接続が切れたときは、窓の root をそのまま組の root にする(None を返し、呼ぶ側が窓の root を使う)。
#[tokio::test]
async fn ac124_2_an_ssh_window_that_cannot_be_read_keeps_its_root() {
    let mut sftp = FakeSftp::new(AUTH, &ssh_tree());
    sftp.disconnected = true;
    assert_eq!(ssh_git_root(&sftp, AUTH, "/srv/w/repo/docs/sub").await, None, "not connected: nothing decided");
    assert_eq!(sftp.stat_count(), 1, "it stops at the first failure");

    let mut sftp = FakeSftp::new(AUTH, &ssh_tree());
    sftp.read_breaks = true;
    assert_eq!(ssh_git_root(&sftp, AUTH, "/srv/w/repo-wt").await, None, "the connection broke while the .git file was read");

    // with window_groups: what could not be read is the window's root
    let groups = window_groups(
        &[win("vellis-1", Some("ssh://me@build-box:2222/srv/w/repo/docs/sub"))],
        Some(HOME),
        &|_: &str| GitEntry::Missing,
        &|_: &str, _: &str| None,
    );
    assert_eq!(groups, vec![wg("vellis-1", AUTH, "/srv/w/repo/docs/sub")]);
}

/// 10. 契約4 の 1: リモートの Claude Code のフォルダ(`.claude`)の下の窓は、何も読まずにその root のまま。書かない・一覧を読まない。
#[tokio::test]
async fn ac124_2_an_ssh_window_under_a_claude_folder_reads_nothing() {
    let sftp = FakeSftp::new(AUTH, &ssh_tree());
    assert_eq!(ssh_git_root(&sftp, AUTH, "/home/u/.claude/projects/x").await, s("/home/u/.claude/projects/x"));
    assert_eq!(sftp.calls(), 0, "nothing is looked at under .claude");
    assert_eq!(sftp.forbidden(), Vec::<String>::new());
}

/// 11. 契約1 の 4: 結果は root ごとにためる。同じ root は読み直さない。別の root は読む。捨てた root はまた読む。
#[tokio::test]
async fn ac124_2_the_ssh_root_cache_reads_a_root_once() {
    let sftp = FakeSftp::new(AUTH, &ssh_tree());
    let mut cache = SshRootCache::new();
    assert_eq!(cache.known(AUTH, "/srv/w/repo-wt"), None, "nothing known yet");
    assert_eq!(cache.resolve(&sftp, AUTH, "/srv/w/repo-wt").await, s("/srv/w/repo"));
    let after_first = sftp.calls();
    assert!(after_first > 0);
    assert_eq!(cache.resolve(&sftp, AUTH, "/srv/w/repo-wt").await, s("/srv/w/repo"));
    assert_eq!(sftp.calls(), after_first, "the same root is not read again");
    assert_eq!(cache.known(AUTH, "/srv/w/repo-wt"), s("/srv/w/repo"));
    assert_eq!(cache.known("other-host", "/srv/w/repo-wt"), None, "kept per host and path");

    assert_eq!(cache.resolve(&sftp, AUTH, "/srv/w/repo/docs").await, s("/srv/w/repo"));
    assert!(sftp.calls() > after_first, "another root is read");

    let before_retain = sftp.calls();
    cache.retain(|_, path| path != "/srv/w/repo-wt");
    assert_eq!(cache.known(AUTH, "/srv/w/repo-wt"), None, "the root no window has any more is forgotten");
    assert_eq!(cache.known(AUTH, "/srv/w/repo/docs"), s("/srv/w/repo"));
    assert_eq!(cache.resolve(&sftp, AUTH, "/srv/w/repo-wt").await, s("/srv/w/repo"));
    assert!(sftp.calls() > before_retain, "a root that came back is read again");
    assert_eq!(sftp.forbidden(), Vec::<String>::new());
}

// ---------------------------------------------------------------------------
// AC-124-6 — 窓を選ぶ純関数
// ---------------------------------------------------------------------------

/// 12. 契約3 の 3・4: 組の窓のうち最後に使った窓(`focus_order` の先頭に近いもの)。最小化した窓も `focus_order` に残るので選ばれる。
///     マシンと root の両方が同じ組だけ。窓が無ければ None(何もしない)。
#[test]
fn ac124_6_window_to_show_picks_the_window_used_last_in_the_group() {
    let groups = vec![
        wg("vellis-1", THIS_MAC, "/Users/me/w/a"),
        wg("vellis-2", THIS_MAC, "/Users/me/w/a"),
        wg("main", THIS_MAC, "/Users/me/w/b"),
        wg("vellis-3", "mac-mini", "/Users/me/w/a"),
        wg("vellis-4", "mac-mini", "/srv/x"),
    ];
    let order = labels(&["main", "vellis-2", "vellis-4", "vellis-3", "vellis-1"]);
    assert_eq!(window_to_show(&groups, &order, THIS_MAC, "/Users/me/w/a"), s("vellis-2"), "the one used last of the group");
    // vellis-1 was minimised after it was used: it is still first in the order, and it is the one shown (brought back)
    let order = labels(&["vellis-1", "main", "vellis-2"]);
    assert_eq!(window_to_show(&groups, &order, THIS_MAC, "/Users/me/w/a"), s("vellis-1"), "a minimised window is a candidate");
    assert_eq!(window_to_show(&groups, &order, THIS_MAC, "/Users/me/w/b"), s("main"));
    assert_eq!(window_to_show(&groups, &order, "mac-mini", "/Users/me/w/a"), s("vellis-3"), "the same path on another machine is another group");
    assert_eq!(window_to_show(&groups, &order, THIS_MAC, "/Users/me/w/a/"), s("vellis-1"), "a trailing / is the same root");
    // none of the group's windows in the order: the newest
    assert_eq!(window_to_show(&groups, &labels(&["main"]), THIS_MAC, "/Users/me/w/a"), s("vellis-2"), "vellis-2 is newer than vellis-1");
    let many = vec![wg("vellis-9", THIS_MAC, "/w"), wg("vellis-10", THIS_MAC, "/w"), wg("main", THIS_MAC, "/w")];
    assert_eq!(window_to_show(&many, &[], THIS_MAC, "/w"), s("vellis-10"), "n as a number (10 > 9); main is the oldest");
    // no window: nothing
    assert_eq!(window_to_show(&groups, &order, THIS_MAC, "/Users/me/w/zzz"), None);
    assert_eq!(window_to_show(&groups, &order, "studio", "/Users/me/w/a"), None);
    assert_eq!(window_to_show(&[], &order, THIS_MAC, "/Users/me/w/a"), None, "the window was closed: nothing to show");
    assert_eq!(window_to_show(&groups, &order, THIS_MAC, ""), None);
}

/// 13. command と event の名前(TS の写しと 1 文字ずつ同じ)。
#[test]
fn ac124_6_the_name_of_the_command_is_fixed() {
    assert_eq!(AGENTS_SHOW_ROOT_WINDOW_COMMAND, "agents_show_root_window");
}

// ---------------------------------------------------------------------------
// AC-124-7 — 各窓の Agents のパネルは変わらない
// ---------------------------------------------------------------------------

/// 14. 契約4 の 3: 各窓の Agents のパネル(要件102)の行(`panel_rows`・`local_rows`)は、窓の組を足しても同じ。This Mac の行だけ・窓だけの組の
///     マシンは入らない。
#[test]
fn ac124_7_the_agents_panel_rows_do_not_change_with_windows() {
    let pv = ("/Users/me/w/product-vellis", "~/w/product-vellis");
    let local = vec![
        row("pv-1", RowStatus::Idle, Some(pv), 10),
        row("pv-2", RowStatus::NeedsAnswer, Some(pv), 20),
        row("nocwd", RowStatus::Idle, None, 30),
    ];
    let mut mini = RemoteMachine::new("mac-mini");
    mini.apply_rows(vec![row("remote:mac-mini:pid:1", RowStatus::Idle, Some(("/Users/me/w/product-vellis", "~/w/product-vellis")), 10)], NOW);
    let without = snapshot_of(all_machines_of(local.clone(), std::slice::from_ref(&mini)));
    let mut machines = all_machines_of(local.clone(), std::slice::from_ref(&mini));
    attach_windows(
        &mut machines,
        &[
            wg("main", THIS_MAC, "/Users/me/w/product-vellis"),
            wg("vellis-1", THIS_MAC, "/Users/me/w/product-ai-cad"),
            wg("vellis-2", "mac-mini", "/Users/me/w/product-vellis"),
            wg("vellis-3", "zz-box", "/Users/me/w/product-vellis"),
        ],
        Some(HOME),
    );
    let with = snapshot_of(machines);
    assert_eq!(local_rows(&with), local_rows(&without), "the panel's rows are This Mac's rows, windows or not");
    for root in ["/Users/me/w/product-vellis", "/Users/me/w/product-ai-cad", "/Users/me/w/product-vellis/docs"] {
        assert_eq!(
            panel_rows(&with, std::path::Path::new(root), HOME),
            panel_rows(&without, std::path::Path::new(root), HOME),
            "{root}: the window's Agents panel lists the same rows"
        );
    }
    assert!(panel_rows(&with, std::path::Path::new("/Users/me/w/product-ai-cad"), HOME).is_empty(), "a window-only root has no row in its panel");
    assert_eq!(with.waiting_count, without.waiting_count, "the StatusBar count does not change");
}
