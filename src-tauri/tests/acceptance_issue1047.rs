//! Issue #1047(表示の行の cwd を sanitize した値のまま、root・worktree の照合とパスのコピーにも使っている)の受け入れテスト — Rust 側。
//! 正本= GitHub Issue #1047 と、オーケストレーターが推奨の案で決めた直し方の方針 1〜5・受け入れ基準 AC1〜AC8(下に写す)。
//! ページの側(AC7)= `src/components/agents/AgentsWindowView.issue1047.wiring.test.ts`・`src/components/AgentSessionsPanel.issue1047.wiring.test.ts`。
//!
//! 起きていること: 行を作る所(`merge_rows` の session.cwd と Claude のアプリの補いの cwd_of・`codex_rows` の cwd_of・
//! `remote_rows_with_facts` のリモートの session.cwd・`with_real_paths` の実際のパス)が、cwd を `sanitize_untrusted_text` に通してから
//! `~` で縮めている。その値で root(`attach_roots`)・worktree(`RowWorktrees`・`worktree_folders`)・パネルの範囲(`rows_in_root` など)を
//! 照合するので、見えない文字(U+200B)・向きを変える文字(U+202E)・制御文字(U+0007)を名前に含むフォルダでは外れる。コピーしたパスも実在しない。
//!
//! ## 受け入れ基準(正本。オーケストレーターの決定 2026-12-14)
//! - AC1 root の照合: 生の cwd が見えない文字・向きを変える文字・制御文字を含むフォルダの下の行は、生の cwd で root が付く。`merge_rows`
//!   (と Claude のアプリの補い)・`codex_rows` が作る Rust の `AgentRow.cwd` は生の cwd を `~` で書いたもの(sanitize しない)。
//!   `RowRoot.path`/`display_path` も生の cwd から求めた root(生)
//! - AC2 表示: その行を JSON にすると、行の `cwd`・`root.path`・`root.display_path`、カードの `path`・`display_path`・`name`
//!   (・あれば `parent_hint`)が `sanitize_untrusted_text` を通した値。行のキー 16 個・マシンのキー 4 個・カードのキー 6 個は変わらない
//! - AC3 worktree と窓: worktree のフォルダ名に U+200B を含む行は、`RowWorktrees::root_open_plan` がその worktree の窓(窓の root は生のパス)を
//!   前に出す(Focus)。`root_window_names` の name は表示の値。root のある行の窓(生の root のパスの窓)も、生の値で選ばれる
//! - AC4 panel の範囲: 窓の root が `<tmp>/my\u{200b}repo`(生)のとき、`panel_rows`・`rows_in_root_and_worktrees`・`rows_in_root` に、
//!   生の cwd がその下の行が入る。`worktree_folders` は生の cwd で worktree を見つけ、値(JSON に出る)は表示の値。`with_real_paths` のあとも
//!   Rust の row.cwd は生(realpath を `~` で)で、JSON の cwd は表示の値、`rootDisplay` は表示の値
//! - AC5 リモート: リモートの行(`remote_rows`・`remote_panel_read` とパネルの範囲・worktrees)も、生の cwd で照合し、JSON は表示の値
//! - AC6 コピー(Rust): スナップショット(`AgentsSnapshot` の JSON)と panel の答え(`AgentPanelListAnswer` の JSON)の一番上の `paths` は、
//!   生の cwd が表示の cwd と違い、かつ生の cwd に制御文字(`char::is_control`)が無い行にだけ `{行の key: 生の cwd(行の cwd と同じ書き方)}`
//!   を持つ。そういう行が無ければ `paths` のキー自体が無い(今の JSON と同じ)
//! - AC7 コピー(TS): ページの側のファイル
//! - AC8 普通のパスは何も変わらない(見えない文字の無い行の JSON は今と同じ)
//!
//! ## 実装への約束(オーケストレーターの方針。テストはこの形で書いた)
//! - `AgentRow`・`RowRoot`・`AgentsSnapshot`・`AgentPanelListing`・`AgentPanelListAnswer` に Rust の欄を足さない(このファイルも
//!   構造体のリテラルで作る)。JSON の表示の値と `paths` は Serialize の側で作る(serialize_with・手で書いた Serialize)
//! - Rust の値(行の cwd・root)は生。照合はすべて生の値。画面へ出る JSON は表示の値
//!
//! ファイルシステムを使うテストは tempdir の中だけ(リポジトリと worktree は `.git` のフォルダと `.git` のファイルを手で書く。git は動かさない)。
//! 利用者の HOME・`~/.claude`・tmux のサーバーには触れない。プロセスを起こさない。外部につながない。
//!
//! ## 赤の源(実装の前)
//! コンパイルは通る(今ある公開の関数と型だけを使う)。値で赤になる:
//! - 今の `merge_rows`・`codex_rows`・`remote_rows_with_facts` は cwd を sanitize するので、Rust の cwd が `~/myrepo/sub` になり、root も
//!   `.git` の無い表示のパスから求まる(AC1・AC3・AC4・AC5 の照合が外れる)
//! - 今の `with_real_paths` は実際のパスを sanitize するので、Rust の cwd が表示の値になる(AC4)
//! - JSON に `paths` が無い(AC6)。root の JSON・カードの name/parent_hint が生のまま出る形の検査(AC2)は、root が生で付いた後に赤になりうる
//! 実装の前から緑(変えない振る舞いの守り)= `i1047_ac8_*` の 2 本。
//!
//! ## 判断の記録(test-writer 2026-12-14)
//! - 行は pid の無い Background の session(key= `session:sid-<id>`)で作った。場所の判定に親の表が要らず、`RowWorktrees` の対象
//!   (This Mac・Vellis の組でない・root がある)にも入る。merge_rows のもう 1 つの経路(Claude のアプリの補い= cwd_of)と `codex_rows` は
//!   AC1 で 1 本ずつ見る
//! - home は一時のフォルダ(実際のパス)にして、行の cwd を `~/…` で書く形で見た(`expand_home` を通る照合と `~` の書き方の両方を見るため)。
//!   `with_real_paths` だけは、`/var` 越しの生のパス(tempdir が返したまま)の cwd も入れて、実際のパスに直ることを見る
//! - 表示の値の検査は、指定の欄の値の一致に加えて「JSON の文字列は `paths` の中を除いて全部 `sanitize_untrusted_text` を通しても変わらない」
//!   で見た(行の欄・カードの欄の取りこぼしを見つけるため)
//! - `worktree_folders` と `RemotePanelRead::worktrees` の Rust の値が生か表示かは方針に書かれていないので固定しない(`sanitize` した値が
//!   表示の値と一致すること・key があることだけを見る)。JSON の `worktrees` の値は表示の値で固定する
//! - `paths` はリモートのマシンの行も対象にした(方針 4 の「行のキー → 生の cwd」はマシンを分けていない。Copy はリモートの行にもある)
//! - parent_hint は、名前が同じ 2 つの root(`gr\u{202e}oup/same` と `other/same`)で見た。表示で同じに見える 2 つの root を 1 枚に
//!   まとめるかどうかは固定しない(方針 3)ので、そうならない組み合わせにした

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use serde_json::Value;
use vellis_lib::agent_panel::codex::{codex_rows, CodexRowsInput};
use vellis_lib::agent_panel::remote::{remote_panel_read, remote_panel_rows_and_worktrees};
use vellis_lib::agent_panel::{
    panel_rows, rows_in_root, rows_in_root_and_worktrees, with_real_paths, worktree_folders, AgentPanelListAnswer, AgentPanelListing,
};
use vellis_lib::agent_root::{keys_with_root_window, root_open_plan, RootOpenPlan, RowWorktrees};
use vellis_lib::agents::claude_cli::{ClaudeSession, SessionKind};
use vellis_lib::agents::process::ProcessFacts;
use vellis_lib::agents::program_status::ProgramStatusRecord;
use vellis_lib::agents::remote::{parse_remote_output, remote_rows, RemoteRowsInput};
use vellis_lib::agents::table::{
    all_machines_of, attach_roots, display, merge_rows, sanitize_untrusted_text, AgentRow, AgentsSnapshot, MergeInput, Origin, RemoteMachine,
    RowRoot, RowStatus,
};
use vellis_lib::agents::usage::UsageState;
use vellis_lib::git_root::{read_git_entry, root_of_cwd_skipping_claude_home, RootCache};
use vellis_lib::window::for_root::WindowRoot;

const NOW: u64 = 1_797_000_000_000;

/// 見えない文字(U+200B)を名前に含むリポジトリ。
const ZW: &str = "my\u{200b}repo";
/// 向きを変える文字(U+202E)を名前に含むリポジトリ。
const RTL: &str = "rt\u{202e}l";
/// 制御文字(U+0007)を名前に含むリポジトリ。
const BELL: &str = "be\u{7}ll";
/// 見えない文字を名前に含む worktree(`proj` の外の worktree)。
const WT: &str = "wt\u{200b}x";
/// 向きを変える文字を含む親の下の `same`(名前の同じ root がもう 1 つある= parent_hint が出る)。
const GROUP_SAME: &str = "gr\u{202e}oup/same";
const OTHER_SAME: &str = "other/same";

/// このファイルで使う「落とされる文字」。
const ODD: [char; 3] = ['\u{200b}', '\u{202e}', '\u{7}'];

// ---------------------------------------------------------------------------
// helpers(一時のフォルダの木)
// ---------------------------------------------------------------------------

fn p(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

/// 見えない文字を `\u{…}` で書いて、失敗の文で見えるようにする。
fn visible(s: &str) -> String {
    s.chars()
        .map(|c| if c.is_ascii_graphic() || c == ' ' { c.to_string() } else { format!("\\u{{{:x}}}", c as u32) })
        .collect()
}

struct Tree {
    _dir: tempfile::TempDir,
    /// 実際のパス(macOS では /private/var/…)。home にもする。
    base: PathBuf,
    /// tempdir が返したままのパス(macOS では /var/… = /private/var へのリンク越し)。
    raw: PathBuf,
}

impl Tree {
    fn home(&self) -> String {
        p(&self.base)
    }
    /// `base/<rel>`(絶対・生)。
    fn abs(&self, rel: &str) -> String {
        p(&self.base.join(rel))
    }
}

/// `~/<rel>`(生)。
fn tilde(rel: &str) -> String {
    format!("~/{rel}")
}

/// ```text
/// base/my\u{200b}repo/      .git はフォルダ   base/my\u{200b}repo/sub/
/// base/rt\u{202e}l/         .git はフォルダ   base/rt\u{202e}l/sub/
/// base/be\u{7}ll/           .git はフォルダ   base/be\u{7}ll/sub/
/// base/plain/               .git はフォルダ   base/plain/sub/
/// base/proj/                .git はフォルダ(worktrees/x もある)
/// base/wt\u{200b}x/         .git = gitdir: <base>/proj/.git/worktrees/x   base/wt\u{200b}x/src/
/// base/gr\u{202e}oup/same/  .git はフォルダ   base/other/same/  .git はフォルダ
/// ```
fn tree() -> Tree {
    let dir = tempfile::tempdir().expect("tempdir");
    let raw = dir.path().to_path_buf();
    let base = raw.canonicalize().expect("canonicalize tempdir");
    for repo in [ZW, RTL, BELL, "plain", "proj", GROUP_SAME, OTHER_SAME] {
        std::fs::create_dir_all(base.join(repo).join(".git")).unwrap();
        std::fs::create_dir_all(base.join(repo).join("sub")).unwrap();
    }
    std::fs::create_dir_all(base.join("proj/.git/worktrees/x")).unwrap();
    std::fs::create_dir_all(base.join(WT).join("src")).unwrap();
    std::fs::write(base.join(WT).join(".git"), format!("gitdir: {}/proj/.git/worktrees/x\n", p(&base))).unwrap();
    for folder in [ZW, RTL, BELL, WT] {
        assert!(base.join(folder).is_dir(), "test setup: the folder {} exists on the disk", visible(folder));
        let shown = sanitize_untrusted_text(folder);
        assert_ne!(shown, folder, "test setup: {} changes when sanitized", visible(folder));
        assert!(!base.join(&shown).exists(), "test setup: the sanitized name {shown} does not exist");
    }
    Tree { _dir: dir, base, raw }
}

// ---------------------------------------------------------------------------
// helpers(行・スナップショット)
// ---------------------------------------------------------------------------

/// pid の無い Background の session(key= `session:sid-<id>`)。
fn bg_session(id: &str, cwd: &str) -> ClaudeSession {
    ClaudeSession {
        id: Some(id.to_string()),
        session_id: Some(format!("sid-{id}")),
        pid: None,
        cwd: Some(cwd.to_string()),
        kind: Some(SessionKind::Background),
        name: None,
        ..Default::default()
    }
}

fn key_of(id: &str) -> String {
    format!("session:sid-{id}")
}

fn never_completed(_: &ClaudeSession) -> bool {
    false
}
fn no_facts(_: i32) -> Option<ProcessFacts> {
    None
}
fn all_alive(_: i32) -> bool {
    true
}
fn no_text(_: i32) -> Option<String> {
    None
}

/// (id, base からの cwd, base からの root)。root は cwd の上の最初の `.git` で決まる(worktree はもとのリポジトリ)。
const CASES: [(&str, &str, &str); 8] = [
    ("zw", "my\u{200b}repo/sub", ZW),
    ("rtl", "rt\u{202e}l/sub", RTL),
    ("bell", "be\u{7}ll/sub", BELL),
    ("wt", "wt\u{200b}x/src", "proj"),
    ("grp", GROUP_SAME, GROUP_SAME),
    ("oth", OTHER_SAME, OTHER_SAME),
    ("plain", "plain/sub", "plain"),
    ("inproj", "proj/sub", "proj"),
];

fn case(id: &str) -> (&'static str, &'static str, &'static str) {
    *CASES.iter().find(|(i, _, _)| *i == id).unwrap_or_else(|| panic!("no case {id}"))
}

/// `ids` の session(cwd は生の絶対パス)を `merge_rows` に通した行(home= base)。
fn merged(t: &Tree, ids: &[&str]) -> Vec<AgentRow> {
    let sessions: Vec<ClaudeSession> = ids.iter().map(|id| bg_session(id, &t.abs(case(id).1))).collect();
    let home = t.home();
    merge_rows(&MergeInput {
        sessions: &sessions,
        terminals: &[],
        shells: &[],
        completed_unread: &never_completed,
        facts_of: &no_facts,
        alive: &all_alive,
        tty_of: &no_text,
        cwd_of: &no_text,
        pids: &[],
        home: &home,
        now_ms: NOW,
    })
}

/// 行に root を付ける。`AgentsState::snapshot`(src/agents/state.rs)と同じ道具= `attach_roots` + `root_of_cwd_skipping_claude_home` + `read_git_entry`。
fn with_roots(mut rows: Vec<AgentRow>, home: &str) -> Vec<AgentRow> {
    let mut cache = RootCache::new();
    attach_roots(&mut rows, Some(home), &mut |cwd: &str| root_of_cwd_skipping_claude_home(cwd, Some(home), &mut cache, &read_git_entry));
    rows
}

/// `ids` の行(`merge_rows` → root)。
fn local_rows(t: &Tree, ids: &[&str]) -> Vec<AgentRow> {
    with_roots(merged(t, ids), &t.home())
}

const ALL: [&str; 8] = ["zw", "rtl", "bell", "wt", "grp", "oth", "plain", "inproj"];

fn snapshot_of(local: Vec<AgentRow>, remotes: &[RemoteMachine]) -> AgentsSnapshot {
    AgentsSnapshot {
        machines: all_machines_of(local, remotes),
        waiting_count: 0,
        usage: UsageState::default(),
        failure: None,
        stale: false,
        updated_at_ms: None,
        generated_at_ms: NOW,
    }
}

fn by_key<'a>(rows: &'a [AgentRow], key: &str) -> &'a AgentRow {
    rows.iter().find(|r| r.key == key).unwrap_or_else(|| panic!("no row {key}: {:?}", rows.iter().map(|r| &r.key).collect::<Vec<_>>()))
}

fn keys(rows: &[AgentRow]) -> BTreeSet<String> {
    rows.iter().map(|r| r.key.clone()).collect()
}

/// 直接作る行(`with_real_paths` などの入力)。
fn row(key: &str, cwd: Option<&str>) -> AgentRow {
    let status = RowStatus::Idle;
    AgentRow {
        key: key.to_string(),
        kind: "claude",
        origin: Origin::Background { tty: None },
        display: display(&status),
        status,
        name: key.to_string(),
        cwd: cwd.map(str::to_string),
        session_id: None,
        pid: None,
        started_at_ms: None,
        changed_at_ms: NOW,
        msg: None,
        children: Vec::new(),
        active_children: 0,
        usage: None,
        root: None,
    }
}

fn panel_answer(rows: Vec<AgentRow>, root_display: String, home: &str, worktrees: BTreeMap<String, String>) -> Value {
    serde_json::to_value(AgentPanelListAnswer {
        listing: AgentPanelListing {
            rows,
            root_display,
            home: home.to_string(),
            remote: false,
            tmux_available: true,
            claude_found: true,
            codex_found: false,
            failure: None,
            default_name: "proj".to_string(),
        },
        worktrees,
    })
    .expect("the answer serializes")
}

// ---------------------------------------------------------------------------
// helpers(JSON)
// ---------------------------------------------------------------------------

fn object_keys(value: &Value) -> BTreeSet<String> {
    value.as_object().unwrap_or_else(|| panic!("an object: {value}")).keys().cloned().collect()
}

fn set(items: &[&str]) -> BTreeSet<String> {
    items.iter().map(|s| s.to_string()).collect()
}

/// JSON の文字列の値を全部(一番上の `paths` の中は除く)、(場所, 値) で。
fn strings_outside_paths(value: &Value) -> Vec<(String, String)> {
    fn walk(at: &str, value: &Value, out: &mut Vec<(String, String)>) {
        match value {
            Value::String(s) => out.push((at.to_string(), s.clone())),
            Value::Array(items) => items.iter().enumerate().for_each(|(i, v)| walk(&format!("{at}[{i}]"), v, out)),
            Value::Object(map) => map.iter().for_each(|(k, v)| walk(&format!("{at}.{k}"), v, out)),
            _ => {}
        }
    }
    let mut out = Vec::new();
    match value.as_object() {
        Some(map) => map.iter().filter(|(k, _)| k.as_str() != "paths").for_each(|(k, v)| walk(k, v, &mut out)),
        None => walk("", value, &mut out),
    }
    out
}

/// 画面へ出る JSON の文字列は、どれも表示の値(`sanitize_untrusted_text` を通しても変わらない)。`paths` の中だけは生。
fn assert_shown_values_are_clean(value: &Value, what: &str) {
    for (at, s) in strings_outside_paths(value) {
        assert_eq!(sanitize_untrusted_text(&s), s, "{what}: {at} is shown on the screen and must be the sanitized value: {}", visible(&s));
        assert!(!s.chars().any(|c| ODD.contains(&c)), "{what}: {at} carries an odd character: {}", visible(&s));
    }
}

/// スナップショットの JSON の、マシン `m` の場所の組の行(key → 行の JSON)。
fn place_rows_json(snapshot: &Value, m: usize) -> BTreeMap<String, Value> {
    snapshot["machines"][m]["places"]
        .as_array()
        .expect("places")
        .iter()
        .flat_map(|g| g["rows"].as_array().expect("rows").iter().cloned())
        .map(|r| (r["key"].as_str().expect("key").to_string(), r))
        .collect()
}

/// スナップショットの JSON の、マシン `m` の、行 `key` の入ったカード。
fn card_of(snapshot: &Value, m: usize, key: &str) -> Value {
    snapshot["machines"][m]["roots"]
        .as_array()
        .expect("roots")
        .iter()
        .find(|card| card["rows"].as_array().expect("card rows").iter().any(|r| r["key"] == key))
        .unwrap_or_else(|| panic!("a card holds {key}: {}", snapshot["machines"][m]["roots"]))
        .clone()
}

fn json_map(value: &Value) -> BTreeMap<String, String> {
    value
        .as_object()
        .unwrap_or_else(|| panic!("an object: {value}"))
        .iter()
        .map(|(k, v)| (k.clone(), v.as_str().unwrap_or_else(|| panic!("{k}: a string: {v}")).to_string()))
        .collect()
}

fn strings(pairs: &[(String, String)]) -> BTreeMap<String, String> {
    pairs.iter().cloned().collect()
}

fn w(label: &str, root: &str) -> WindowRoot {
    WindowRoot { label: label.to_string(), root: Some(root.to_string()) }
}

fn file(path: &str) -> String {
    format!("file://{path}")
}

fn focus(label: &str, key: &str) -> Option<RootOpenPlan> {
    Some(RootOpenPlan::Focus { label: label.to_string(), session_key: Some(key.to_string()) })
}

// ===========================================================================
// AC1 root の照合(生の cwd で)
// ===========================================================================

#[test]
fn i1047_ac1_merge_rows_keeps_the_raw_cwd_written_with_tilde() {
    let t = tree();
    let rows = merged(&t, &ALL);
    for (id, cwd, _) in CASES {
        let row = by_key(&rows, &key_of(id));
        assert_eq!(
            row.cwd.as_deref().map(visible),
            Some(visible(&tilde(cwd))),
            "{id}: the row's cwd in Rust is the session's cwd as it is on the disk, written with ~ (not sanitized)"
        );
    }
}

#[test]
fn i1047_ac1_a_row_under_an_odd_folder_gets_the_root_of_its_raw_cwd() {
    let t = tree();
    let rows = local_rows(&t, &ALL);
    for (id, _, root) in CASES {
        let got = by_key(&rows, &key_of(id)).root.clone();
        let want = RowRoot { path: t.abs(root), display_path: tilde(root) };
        assert_eq!(
            got.as_ref().map(|r| (visible(&r.path), visible(&r.display_path))),
            Some((visible(&want.path), visible(&want.display_path))),
            "{id}: the root is found from the raw cwd (the folder whose .git is there), and kept raw"
        );
    }
}

#[test]
fn i1047_ac1_the_claude_app_supplement_keeps_the_raw_cwd_and_its_root() {
    let t = tree();
    let home = t.home();
    let zw_cwd = t.abs(case("zw").1);
    // 700 = Claude のアプリ・720 = その下の claude(agents の一覧に無い= 補いの行)。
    let facts_of = |pid: i32| match pid {
        700 => Some(ProcessFacts {
            parent: 1,
            name: "Claude".to_string(),
            args: vec!["Claude".to_string()],
            exe_path: Some("/Applications/Claude.app/Contents/MacOS/Claude".to_string()),
        }),
        720 => Some(ProcessFacts {
            parent: 700,
            name: "claude".to_string(),
            args: vec!["claude".to_string()],
            exe_path: Some("/Users/someone/.local/bin/claude".to_string()),
        }),
        _ => None,
    };
    let cwd_of = |pid: i32| (pid == 720).then(|| zw_cwd.clone());
    let rows = merge_rows(&MergeInput {
        sessions: &[],
        terminals: &[],
        shells: &[],
        completed_unread: &never_completed,
        facts_of: &facts_of,
        alive: &all_alive,
        tty_of: &no_text,
        cwd_of: &cwd_of,
        pids: &[700, 720],
        home: &home,
        now_ms: NOW,
    });
    let added = by_key(&rows, "pid:720");
    assert_eq!(added.origin, Origin::App { name: "Claude".to_string(), tty: None }, "test setup: the Claude app supplement");
    assert_eq!(added.cwd.as_deref().map(visible), Some(visible(&tilde(case("zw").1))), "the supplement's cwd is raw (written with ~)");
    let rows = with_roots(rows, &home);
    assert_eq!(
        by_key(&rows, "pid:720").root.as_ref().map(|r| visible(&r.path)),
        Some(visible(&t.abs(ZW))),
        "its root comes from the raw cwd"
    );
}

#[test]
fn i1047_ac1_a_codex_row_keeps_the_raw_cwd() {
    let t = tree();
    let home = t.home();
    let rtl_cwd = t.abs(case("rtl").1);
    let facts_of = |pid: i32| {
        (pid == 900).then(|| ProcessFacts { parent: 1, name: "codex".to_string(), args: vec!["codex".to_string()], exe_path: None })
    };
    let tty_of = |pid: i32| (pid == 900).then(|| "ttys009".to_string());
    let cwd_of = |pid: i32| (pid == 900).then(|| rtl_cwd.clone());
    let relayed_of = |_: i32| -> Option<ProgramStatusRecord> { None };
    let rows = codex_rows(&CodexRowsInput {
        pids: &[900],
        facts_of: &facts_of,
        tty_of: &tty_of,
        cwd_of: &cwd_of,
        alive: &all_alive,
        shells: &[],
        terminals: &[],
        relayed_of: &relayed_of,
        home: &home,
        now_ms: NOW,
    });
    let codex = by_key(&rows, "pid:900");
    assert_eq!(codex.kind, "codex", "test setup: a Codex row");
    assert_eq!(codex.cwd.as_deref().map(visible), Some(visible(&tilde(case("rtl").1))), "the Codex row's cwd is raw (written with ~)");
    let rows = with_roots(rows, &home);
    assert_eq!(by_key(&rows, "pid:900").root.as_ref().map(|r| visible(&r.path)), Some(visible(&t.abs(RTL))), "its root comes from the raw cwd");
}

// ===========================================================================
// AC2 表示(JSON は表示の値・形は変わらない)
// ===========================================================================

#[test]
fn i1047_ac2_the_snapshot_json_shows_the_sanitized_cwd_and_root_of_each_row() {
    let t = tree();
    let snapshot = serde_json::to_value(snapshot_of(local_rows(&t, &ALL), &[])).unwrap();
    let rows = place_rows_json(&snapshot, 0);
    for (id, cwd, root) in CASES {
        let row = rows.get(&key_of(id)).unwrap_or_else(|| panic!("{id}: a row in the JSON"));
        assert_eq!(row["cwd"], Value::String(sanitize_untrusted_text(&tilde(cwd))), "{id}: the JSON cwd is the shown value");
        assert_eq!(
            row["root"],
            serde_json::json!({ "path": sanitize_untrusted_text(&t.abs(root)), "display_path": sanitize_untrusted_text(&tilde(root)) }),
            "{id}: the JSON root is the shown value of the raw root"
        );
    }
    assert_eq!(rows[&key_of("zw")]["cwd"], "~/myrepo/sub");
    assert_eq!(rows[&key_of("rtl")]["cwd"], "~/rtl/sub");
    assert_eq!(rows[&key_of("bell")]["cwd"], "~/bell/sub");
    assert_eq!(rows[&key_of("wt")]["cwd"], "~/wtx/src");
    assert_eq!(rows[&key_of("zw")]["root"]["display_path"], "~/myrepo");
    assert_eq!(rows[&key_of("wt")]["root"]["display_path"], "~/proj");
}

#[test]
fn i1047_ac2_the_cards_show_the_sanitized_path_name_and_parent_hint() {
    let t = tree();
    let snapshot = serde_json::to_value(snapshot_of(local_rows(&t, &ALL), &[])).unwrap();
    for (id, root, name) in [("zw", ZW, "myrepo"), ("rtl", RTL, "rtl"), ("bell", BELL, "bell"), ("wt", "proj", "proj")] {
        let card = card_of(&snapshot, 0, &key_of(id));
        assert_eq!(card["path"], Value::String(sanitize_untrusted_text(&t.abs(root))), "{id}: the card's path is shown sanitized");
        assert_eq!(card["display_path"], Value::String(sanitize_untrusted_text(&tilde(root))), "{id}: the card's display_path is shown sanitized");
        assert_eq!(card["name"], name, "{id}: the card's heading is the sanitized folder name");
        assert_eq!(card["parent_hint"], Value::Null, "{id}: no other root has this name");
    }
    // 名前が同じ 2 つの root(`same`): 親のフォルダが表示の値で出る。
    let grp = card_of(&snapshot, 0, &key_of("grp"));
    let oth = card_of(&snapshot, 0, &key_of("oth"));
    assert_eq!(grp["name"], "same");
    assert_eq!(oth["name"], "same");
    assert_eq!(grp["parent_hint"], "~/group", "the parent hint is the shown value (U+202E dropped)");
    assert_eq!(oth["parent_hint"], "~/other");
    assert_eq!(grp["display_path"], "~/group/same");
    assert_ne!(grp["rows"], oth["rows"], "test setup: two cards");
}

#[test]
fn i1047_ac2_every_shown_string_is_sanitized_and_the_shapes_do_not_change() {
    let t = tree();
    let snapshot = serde_json::to_value(snapshot_of(local_rows(&t, &ALL), &[])).unwrap();
    assert_shown_values_are_clean(&snapshot, "the Agents window's snapshot");

    let row_keys = set(&[
        "active_children", "changed_at_ms", "children", "cwd", "display", "key", "kind", "msg", "name", "origin", "pid", "root", "session_id",
        "started_at_ms", "status", "usage",
    ]);
    let machine = &snapshot["machines"][0];
    assert_eq!(object_keys(machine), set(&["name", "places", "remote", "roots"]), "a machine has its 4 keys");
    for (key, row) in place_rows_json(&snapshot, 0) {
        assert_eq!(object_keys(&row), row_keys, "{key}: a row has its 16 keys");
        assert_eq!(object_keys(&row["root"]), set(&["path", "display_path"]), "{key}: a root is its path, twice");
    }
    for card in machine["roots"].as_array().expect("roots") {
        // 要件124 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-124.md 契約3 の 1: 窓のある組に Show Window)
        // カードに `has_window` を足して 7 個に。
        assert_eq!(
            object_keys(card),
            set(&["path", "display_path", "name", "parent_hint", "waiting", "rows", "has_window"]),
            "a card has its 7 keys"
        );
        for row in card["rows"].as_array().expect("rows") {
            assert_eq!(object_keys(row), row_keys, "a card's row has its 16 keys");
        }
    }
    let all_card_rows: BTreeSet<String> = machine["roots"]
        .as_array()
        .unwrap()
        .iter()
        .flat_map(|c| c["rows"].as_array().unwrap().iter().map(|r| r["key"].as_str().unwrap().to_string()))
        .collect();
    assert_eq!(all_card_rows, ALL.iter().map(|id| key_of(id)).collect::<BTreeSet<String>>(), "every row is in a card once the cards are made");
}

// ===========================================================================
// AC3 worktree と窓(生の値で選ぶ・名前は表示の値)
// ===========================================================================

#[test]
fn i1047_ac3_a_press_on_a_row_in_an_odd_worktree_brings_that_worktrees_window_forward() {
    let t = tree();
    let home = t.home();
    let snapshot = snapshot_of(local_rows(&t, &ALL), &[]);
    let windows = vec![w("main", &file(&t.abs("proj"))), w("vellis-1", &file(&t.abs(WT))), w("vellis-2", &file(&t.abs(ZW)))];
    let lookup = RowWorktrees::new(&home, &read_git_entry);
    let wt = key_of("wt");
    assert_eq!(
        lookup.root_open_plan(&snapshot, &wt, &windows, &[]),
        focus("vellis-1", &wt),
        "the row runs in the worktree wt\\u{{200b}}x: the window of that folder (its raw path) comes to the front"
    );
    let names: BTreeMap<String, String> = lookup.root_window_names(&snapshot, &windows).into_iter().map(|n| (n.key, n.name)).collect();
    assert_eq!(names.get(&wt).map(|n| visible(n)), Some("wtx".to_string()), "the worktree window's name is the sanitized folder name");
    // 窓が worktree のものでなく、リポジトリのものだけのとき: 行の root(生の `proj`)の窓。
    let only_repo = vec![w("main", &file(&t.abs("proj")))];
    assert_eq!(lookup.root_open_plan(&snapshot, &wt, &only_repo, &[]), focus("main", &wt), "without the worktree's window: the repository's");
    let names: BTreeMap<String, String> = lookup.root_window_names(&snapshot, &only_repo).into_iter().map(|n| (n.key, n.name)).collect();
    assert_eq!(names.get(&wt).map(String::as_str), Some("proj"));
}

#[test]
fn i1047_ac3_a_row_whose_root_is_an_odd_folder_finds_the_window_of_its_raw_root() {
    let t = tree();
    let home = t.home();
    let snapshot = snapshot_of(local_rows(&t, &ALL), &[]);
    let windows = vec![w("vellis-2", &file(&t.abs(ZW))), w("vellis-3", &file(&t.abs(RTL))), w("vellis-4", &file(&t.abs(BELL)))];
    let lookup = RowWorktrees::new(&home, &read_git_entry);
    for (id, label, name) in [("zw", "vellis-2", "myrepo"), ("rtl", "vellis-3", "rtl"), ("bell", "vellis-4", "bell")] {
        let key = key_of(id);
        assert_eq!(root_open_plan(&snapshot, &key, &windows, &[]), focus(label, &key), "{id}: the window of the row's raw root (root_open_plan)");
        assert_eq!(lookup.root_open_plan(&snapshot, &key, &windows, &[]), focus(label, &key), "{id}: the same through RowWorktrees");
        let names: BTreeMap<String, String> = lookup.root_window_names(&snapshot, &windows).into_iter().map(|n| (n.key, n.name)).collect();
        assert_eq!(names.get(&key).map(|n| visible(n)), Some(name.to_string()), "{id}: the window's name is the card's heading (sanitized)");
    }
    let open = keys_with_root_window(&snapshot, &windows);
    for id in ["zw", "rtl", "bell"] {
        assert!(open.contains(&key_of(id)), "{id}: its press brings an open window forward: {open:?}");
    }
    // 窓が無ければ、生の root の窓を開く。
    assert_eq!(
        root_open_plan(&snapshot, &key_of("zw"), &[], &[]),
        Some(RootOpenPlan::Open { root: file(&t.abs(ZW)), session_key: Some(key_of("zw")) }),
        "no window: a new window opens on the raw root (the folder that exists)"
    );
}

// ===========================================================================
// AC4 panel の範囲(生の値で照合・JSON は表示の値)
// ===========================================================================

#[test]
fn i1047_ac4_the_panel_of_an_odd_root_holds_the_rows_under_it() {
    let t = tree();
    let home = t.home();
    let rows = local_rows(&t, &ALL);
    let snapshot = snapshot_of(rows.clone(), &[]);
    for (root, ids) in [(ZW, vec!["zw"]), (RTL, vec!["rtl"]), (BELL, vec!["bell"]), (WT, vec!["wt"])] {
        let want: BTreeSet<String> = ids.iter().map(|id| key_of(id)).collect();
        for at in [t.base.join(root), t.raw.join(root)] {
            assert_eq!(keys(&rows_in_root(&rows, &at, &home)), want, "{}: rows_in_root (the raw cwd under the raw root)", visible(&p(&at)));
            assert_eq!(keys(&rows_in_root_and_worktrees(&rows, &at, &home)), want, "{}: rows_in_root_and_worktrees", visible(&p(&at)));
            assert_eq!(keys(&panel_rows(&snapshot, &at, &home)), want, "{}: panel_rows", visible(&p(&at)));
        }
    }
    // リポジトリの窓には、外の worktree(wt\u{200b}x)の行も入る(行の root が生の `proj`)。
    let proj = t.base.join("proj");
    assert_eq!(keys(&panel_rows(&snapshot, &proj, &home)), set(&[key_of("wt").as_str(), key_of("inproj").as_str()]), "the repository's panel holds its odd worktree's row");
    assert_eq!(keys(&rows_in_root(&rows, &proj, &home)), set(&[key_of("inproj").as_str()]), "test setup: the worktree's cwd is outside the repository");
}

#[test]
fn i1047_ac4_the_listing_keeps_raw_values_inside_and_shows_sanitized_ones() {
    let t = tree();
    let home = t.home();
    let snapshot = snapshot_of(local_rows(&t, &ALL), &[]);
    // agent_panel_list の順: panel_rows → with_real_paths → worktree_folders。
    let proj = t.base.join("proj");
    let rows = panel_rows(&snapshot, &proj, &home);
    let (rows, root_display) = with_real_paths(rows, &proj, &home);
    assert_eq!(by_key(&rows, &key_of("wt")).cwd.as_deref().map(visible), Some(visible(&tilde(case("wt").1))), "after with_real_paths the Rust cwd is raw");
    let worktrees = worktree_folders(&rows, &home, &read_git_entry);
    let found = worktrees.get(&key_of("wt")).unwrap_or_else(|| panic!("the odd worktree is found from the raw cwd: {worktrees:?}"));
    assert_eq!(sanitize_untrusted_text(found), "~/wtx", "the worktree's folder (written as the cwd is)");
    let answer = panel_answer(rows, root_display, &home, worktrees);
    assert_eq!(answer["rootDisplay"], "~/proj");
    assert_eq!(answer["worktrees"][&key_of("wt")], "~/wtx", "the JSON worktree folder is the shown value");
    let shown: BTreeMap<String, Value> =
        answer["rows"].as_array().unwrap().iter().map(|r| (r["key"].as_str().unwrap().to_string(), r.clone())).collect();
    assert_eq!(shown[&key_of("wt")]["cwd"], "~/wtx/src", "the JSON cwd is the shown value");
    assert_eq!(shown[&key_of("wt")]["root"]["path"], Value::String(sanitize_untrusted_text(&t.abs("proj"))));
    assert_shown_values_are_clean(&answer, "the panel's answer");

    // 見えない文字の root の窓。
    let zw_root = t.base.join(ZW);
    let (rows, root_display) = with_real_paths(panel_rows(&snapshot, &zw_root, &home), &zw_root, &home);
    assert_eq!(keys(&rows), set(&[key_of("zw").as_str()]));
    let answer = panel_answer(rows, root_display, &home, worktree_folders(&[], &home, &read_git_entry));
    assert_eq!(answer["rootDisplay"], "~/myrepo", "rootDisplay is the shown value");
    assert_eq!(answer["rows"][0]["cwd"], "~/myrepo/sub");
    assert_shown_values_are_clean(&answer, "the panel's answer of the odd root");
}

#[test]
fn i1047_ac4_with_real_paths_keeps_the_raw_real_path() {
    let t = tree();
    let home = t.home();
    let via_link = p(&t.raw.join(ZW).join("sub"));
    let rows = vec![row("a", Some(&tilde(&format!("{ZW}/sub")))), row("b", Some(&via_link)), row("c", Some(&tilde(&format!("{BELL}/sub"))))];
    let (rows, root_display) = with_real_paths(rows, &t.raw.join(ZW), &home);
    for key in ["a", "b"] {
        assert_eq!(
            by_key(&rows, key).cwd.as_deref().map(visible),
            Some(visible(&tilde(&format!("{ZW}/sub")))),
            "{key}: the real path, raw, written with ~"
        );
    }
    assert_eq!(by_key(&rows, "c").cwd.as_deref().map(visible), Some(visible(&tilde(&format!("{BELL}/sub")))), "c: a control character stays in Rust");
    let answer = panel_answer(rows, root_display, &home, BTreeMap::new());
    assert_eq!(answer["rootDisplay"], "~/myrepo", "the root shown as the rows' cwd are (sanitized)");
    let cwds: Vec<&str> = answer["rows"].as_array().unwrap().iter().map(|r| r["cwd"].as_str().unwrap()).collect();
    assert_eq!(cwds, ["~/myrepo/sub", "~/myrepo/sub", "~/bell/sub"], "the JSON cwd is the shown value");
}

// ===========================================================================
// AC5 リモート(生の値で照合・JSON は表示の値)
// ===========================================================================

const SOMEONE: &str = "/home/someone";
const R_ZW: &str = "/home/someone/w/my\u{200b}repo";
const R_WT: &str = "/home/someone/w/wt\u{200b}x";

/// 手書きの REMOTE_COMMAND の出力(要件94 の linux の素材の頭と ps を使い、claude の一覧と roots の節だけ差し替える。
/// acceptance_issue1022.rs の `hand_output` と同じ作り)。ホームは `/home/someone`。セッションは pid の無い Background。
fn hand_output(sessions: &[(&str, &str)], roots: &[String]) -> String {
    let fixture = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/req94/remote-output-linux.txt");
    let base = std::fs::read_to_string(fixture).expect("the req94 fixture");
    let head = &base[..base.find("__VELLIS_AGENTS_BEGIN__").expect("agents begin")];
    let after_agents = &base[base.find("__VELLIS_AGENTS_END__").expect("agents end")..];
    let ps_end = after_agents.find("__VELLIS_PS_END__").expect("ps end") + "__VELLIS_PS_END__".len();
    let middle = &after_agents[..ps_end];
    let items: Vec<String> = sessions
        .iter()
        .map(|(name, cwd)| {
            format!(
                "{{\"id\": \"{name}\", \"cwd\": {}, \"kind\": \"background\", \"startedAt\": 1796328000000, \"sessionId\": \"sid-{name}\", \"name\": \"{name}\", \"state\": \"idle\"}}",
                serde_json::to_string(cwd).unwrap()
            )
        })
        .collect();
    format!(
        "{head}__VELLIS_AGENTS_BEGIN__\n[{}]\n{middle}\n__VELLIS_TMUX_BEGIN__\n__VELLIS_TMUX_END__\n__VELLIS_ROOTS_BEGIN__\n{}\n__VELLIS_ROOTS_END__\n__VELLIS_REMOTE_END__\n",
        items.join(",\n"),
        roots.join("\n")
    )
}

fn remote_output() -> String {
    let sessions = [("zw", format!("{R_ZW}/src")), ("wt", R_WT.to_string()), ("plain", "/home/someone/w/plain".to_string())];
    let sessions: Vec<(&str, &str)> = sessions.iter().map(|(n, c)| (*n, c.as_str())).collect();
    let roots = vec![
        format!("c {R_ZW}/src"),
        format!("d {R_ZW}"),
        format!("c {R_WT}"),
        format!("f {R_WT}"),
        "l gitdir: /home/someone/w/proj/.git/worktrees/x".to_string(),
        "c /home/someone/w/plain".to_string(),
        "d /home/someone/w/plain".to_string(),
    ];
    hand_output(&sessions, &roots)
}

const R_ZW_KEY: &str = "remote:mini:bg:zw";
const R_WT_KEY: &str = "remote:mini:bg:wt";
const R_PLAIN_KEY: &str = "remote:mini:bg:plain";

#[test]
fn i1047_ac5_the_remote_panel_read_matches_with_the_raw_cwd() {
    let read = remote_panel_read("mini", &remote_output(), NOW).unwrap_or_else(|e| panic!("the output reads: {e:?}"));
    assert_eq!(read.home.as_deref(), Some(SOMEONE), "test setup: the home");
    let zw = by_key(&read.rows, R_ZW_KEY);
    assert_eq!(zw.cwd.as_deref().map(visible), Some(visible("~/w/my\u{200b}repo/src")), "the remote row's cwd is raw (written with ~)");
    assert_eq!(
        zw.root.as_ref().map(|r| (visible(&r.path), visible(&r.display_path))),
        Some((visible(R_ZW), visible("~/w/my\u{200b}repo"))),
        "its root is found from the run's facts of the raw cwd"
    );
    assert_eq!(
        by_key(&read.rows, R_WT_KEY).root.as_ref().map(|r| r.path.clone()),
        Some("/home/someone/w/proj".to_string()),
        "an odd worktree's row has the repository as its root"
    );
    let found = read.worktrees.get(R_WT_KEY).unwrap_or_else(|| panic!("the odd worktree is found: {:?}", read.worktrees));
    assert_eq!(sanitize_untrusted_text(found), "~/w/wtx");

    let home = read.home.as_deref();
    let in_zw: Vec<String> = remote_panel_rows_and_worktrees(&read.rows, R_ZW, home).into_iter().map(|r| r.key).collect();
    assert_eq!(in_zw, [R_ZW_KEY], "the window of the raw root holds the row under it");
    let in_zw_tilde: Vec<String> = remote_panel_rows_and_worktrees(&read.rows, "~/w/my\u{200b}repo", home).into_iter().map(|r| r.key).collect();
    assert_eq!(in_zw_tilde, [R_ZW_KEY], "the root written from the home");
    let in_proj: Vec<String> = remote_panel_rows_and_worktrees(&read.rows, "/home/someone/w/proj", home).into_iter().map(|r| r.key).collect();
    assert_eq!(in_proj, [R_WT_KEY], "the repository's window holds its odd worktree's row");
    let in_wt: Vec<String> = remote_panel_rows_and_worktrees(&read.rows, R_WT, home).into_iter().map(|r| r.key).collect();
    assert_eq!(in_wt, [R_WT_KEY], "the worktree's own window");

    // 一覧の答えの JSON は表示の値。
    let rows = remote_panel_rows_and_worktrees(&read.rows, "/home/someone/w/proj", home);
    let worktrees: BTreeMap<String, String> = rows.iter().filter_map(|r| Some((r.key.clone(), read.worktrees.get(&r.key)?.clone()))).collect();
    let answer = panel_answer(rows, "~/w/proj".to_string(), SOMEONE, worktrees);
    assert_eq!(answer["worktrees"][R_WT_KEY], "~/w/wtx");
    assert_eq!(answer["rows"][0]["cwd"], "~/w/wtx");
    assert_shown_values_are_clean(&answer, "the remote panel's answer");
}

#[test]
fn i1047_ac5_the_agents_windows_remote_rows_match_with_the_raw_cwd_and_show_sanitized_values() {
    let parsed = parse_remote_output(&remote_output()).expect("parses");
    let home = parsed.home.as_deref();
    let mut rows = remote_rows(&RemoteRowsInput {
        host: "mini",
        sessions: &parsed.sessions,
        ps: &parsed.ps,
        completed_unread: &never_completed,
        home,
        now_ms: NOW,
    });
    assert_eq!(by_key(&rows, R_ZW_KEY).cwd.as_deref().map(visible), Some(visible("~/w/my\u{200b}repo/src")), "remote_rows keeps the raw cwd");
    // agents/state.rs と同じ: その読みの事実で root を付ける。
    attach_roots(&mut rows, home, &mut |cwd: &str| parsed.root_of(Some(cwd)));
    assert_eq!(by_key(&rows, R_ZW_KEY).root.as_ref().map(|r| visible(&r.path)), Some(visible(R_ZW)), "the root of the raw cwd");
    let mut machine = RemoteMachine::new("mini");
    machine.apply_rows(rows, NOW);
    let snapshot = snapshot_of(Vec::new(), &[machine]);
    assert_eq!(
        root_open_plan(&snapshot, R_ZW_KEY, &[], &[]),
        Some(RootOpenPlan::Open { root: format!("ssh://mini{R_ZW}"), session_key: Some(R_ZW_KEY.to_string()) }),
        "a press opens the window of the raw root on that machine"
    );
    let json = serde_json::to_value(&snapshot).unwrap();
    let shown = place_rows_json(&json, 1);
    assert_eq!(shown[R_ZW_KEY]["cwd"], "~/w/myrepo/src", "the JSON cwd is the shown value");
    assert_eq!(shown[R_ZW_KEY]["root"], serde_json::json!({ "path": "/home/someone/w/myrepo", "display_path": "~/w/myrepo" }));
    assert_eq!(card_of(&json, 1, R_ZW_KEY)["name"], "myrepo");
    assert_shown_values_are_clean(&json, "the snapshot with a remote machine");
    assert_eq!(
        json_map(&json["paths"]),
        strings(&[
            (R_ZW_KEY.to_string(), "~/w/my\u{200b}repo/src".to_string()),
            (R_WT_KEY.to_string(), "~/w/wt\u{200b}x".to_string()),
        ]),
        "paths: a remote row's raw cwd too (written as its cwd is)"
    );
    assert!(json["paths"].get(R_PLAIN_KEY).is_none());
}

// ===========================================================================
// AC6 コピー(Rust): JSON の `paths`
// ===========================================================================

#[test]
fn i1047_ac6_the_snapshot_json_carries_the_raw_cwd_of_the_rows_that_differ() {
    let t = tree();
    let snapshot = serde_json::to_value(snapshot_of(local_rows(&t, &ALL), &[])).unwrap();
    let want = strings(&[
        (key_of("zw"), tilde(case("zw").1)),
        (key_of("rtl"), tilde(case("rtl").1)),
        (key_of("wt"), tilde(case("wt").1)),
        (key_of("grp"), tilde(case("grp").1)),
    ]);
    let got = json_map(snapshot.get("paths").unwrap_or_else(|| panic!("the snapshot JSON has `paths` when a row's raw cwd differs")));
    assert_eq!(
        got.iter().map(|(k, v)| (k.clone(), visible(v))).collect::<BTreeMap<_, _>>(),
        want.iter().map(|(k, v)| (k.clone(), visible(v))).collect::<BTreeMap<_, _>>(),
        "paths: the rows whose raw cwd differs from the shown one and has no control character; written with ~ as the row's cwd"
    );
    assert!(snapshot["paths"].get(key_of("bell")).is_none(), "a raw cwd with a control character is never copied");
    assert!(snapshot["paths"].get(key_of("plain")).is_none(), "an ordinary cwd is not repeated");
    let top = object_keys(&snapshot);
    assert_eq!(
        top,
        set(&["machines", "waiting_count", "usage", "failure", "stale", "updated_at_ms", "generated_at_ms", "paths"]),
        "the snapshot keeps its keys and adds paths at the top"
    );
}

#[test]
fn i1047_ac6_the_panel_answer_carries_the_raw_cwd_of_the_rows_that_differ() {
    let t = tree();
    let home = t.home();
    let rows = vec![
        row("a", Some(&tilde(case("zw").1))),
        row("b", Some(&t.abs(case("rtl").1))),
        row("c", Some(&tilde(case("bell").1))),
        row("d", Some(&tilde("plain/sub"))),
        row("e", None),
    ];
    let answer = panel_answer(rows, "~".to_string(), &home, BTreeMap::new());
    let got = json_map(answer.get("paths").unwrap_or_else(|| panic!("the panel's answer has `paths` when a row's raw cwd differs")));
    assert_eq!(
        got.iter().map(|(k, v)| (k.clone(), visible(v))).collect::<BTreeMap<_, _>>(),
        [("a", visible(&tilde(case("zw").1))), ("b", visible(&t.abs(case("rtl").1)))]
            .into_iter()
            .map(|(k, v)| (k.to_string(), v))
            .collect::<BTreeMap<_, _>>(),
        "paths: written as the row's cwd is (~ or absolute); none for a control character, an ordinary cwd or no cwd"
    );
    assert_eq!(
        object_keys(&answer),
        set(&["rows", "rootDisplay", "home", "remote", "tmuxAvailable", "claudeFound", "codexFound", "failure", "defaultName", "worktrees", "paths"]),
        "the answer keeps its keys and adds paths at the top"
    );
    assert_shown_values_are_clean(&answer, "the panel's answer");
}

// ===========================================================================
// AC8 普通のパスは何も変わらない(実装の前から緑)
// ===========================================================================

#[test]
fn i1047_ac8_ordinary_rows_give_the_same_snapshot_json_as_before() {
    let t = tree();
    let rows = local_rows(&t, &["plain", "oth", "inproj"]);
    let snapshot = serde_json::to_value(snapshot_of(rows.clone(), &[])).unwrap();
    assert_eq!(
        object_keys(&snapshot),
        set(&["machines", "waiting_count", "usage", "failure", "stale", "updated_at_ms", "generated_at_ms"]),
        "no row differs: no `paths` key at all"
    );
    let shown = place_rows_json(&snapshot, 0);
    for row in &rows {
        let json = &shown[&row.key];
        assert_eq!(json["cwd"].as_str(), row.cwd.as_deref(), "{}: the JSON cwd is the cwd", row.key);
        let root = row.root.as_ref().expect("a root");
        assert_eq!(json["root"], serde_json::json!({ "path": root.path, "display_path": root.display_path }), "{}: the root as it is", row.key);
    }
    assert_eq!(by_key(&rows, &key_of("plain")).cwd.as_deref(), Some("~/plain/sub"));
    assert_eq!(by_key(&rows, &key_of("plain")).root, Some(RowRoot { path: t.abs("plain"), display_path: "~/plain".to_string() }));
}

#[test]
fn i1047_ac8_an_ordinary_panel_answer_has_no_paths() {
    let rows = vec![row("a", Some("~/work/proj/src")), row("b", Some("/srv/app")), row("c", None)];
    let answer = panel_answer(rows, "~/work/proj".to_string(), "/Users/someone", BTreeMap::new());
    assert_eq!(
        object_keys(&answer),
        set(&["rows", "rootDisplay", "home", "remote", "tmuxAvailable", "claudeFound", "codexFound", "failure", "defaultName", "worktrees"]),
        "no row differs: no `paths` key"
    );
    let cwds: Vec<Value> = answer["rows"].as_array().unwrap().iter().map(|r| r["cwd"].clone()).collect();
    assert_eq!(cwds, [Value::from("~/work/proj/src"), Value::from("/srv/app"), Value::Null]);
    assert_eq!(answer["rootDisplay"], "~/work/proj");
}
