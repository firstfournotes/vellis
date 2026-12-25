//! 要件111 ステージ1 の見直し(/code-review 1 回目の指摘 3)の受け入れテスト — `tmux_list` の答えの `paths`。
//! 正本= docs/requirements/req-111.md 契約14(子の行の Copy Folder Path)・Issue #1047 の決まり(`copy_paths`)。
//! ページの側は src/components/SessionsPanel.req111-copy-paths.wiring.test.ts。
//!
//! 場面: 子の行は `tmux_list` の行が持つエージェント(cwd は表示用に無害化して送る)から出る。生のパスは `agent_panel_list` の `paths` にしか無く、
//! cwd が root の外のエージェントはその範囲に入らないので、無害化した(存在しない)フォルダのパスがコピーされる。
//!
//! ## 実装への契約(test-writer 2026-12-23。implementer はこれに従う)
//! - `tmux_list` の答え(`TmuxPanelListing`)の JSON の一番上に `paths`(行の key → 生の cwd)を足す。中身= すべての行の `agents` を今の
//!   `copy_paths` に通したもの(表示の値と違い、制御文字の無いものだけ)。空なら鍵を出さない。`AgentPanelListAnswer` と同じに、JSON にするときに
//!   行から作る(構造体に欄を足して `tmux_list` で埋める形にしない= 埋め忘れる道を作らない)。手元・ssh の root のどちらの答えにも効く
//! - TS の `TmuxListing`(`$lib/tmux-panel`)に任意の `paths?: Record<string, string>` を足す
//!
//! ## 赤の源
//! 1 と 3 は、答えに `paths` が無いので赤。2 は最初から緑の見張り(ふつうの答えの JSON を変えない)。

use std::collections::BTreeMap;

use vellis_lib::agents::table::{display, AgentRow, Origin, RowStatus};
use vellis_lib::commands::tmux::{TmuxListing, TmuxPanelListing};
use vellis_lib::tmux::{OpenedWhere, TmuxSessionRow};

const ZWSP: char = '\u{200b}';
const RLO: char = '\u{202e}';

fn agent(key: &str, cwd: Option<&str>) -> AgentRow {
    let status = RowStatus::Idle;
    AgentRow {
        key: key.to_string(),
        kind: "claude",
        origin: Origin::Tmux { tty: Some("ttys010".to_string()), session: Some("notes".to_string()) },
        display: display(&status),
        status,
        name: format!("agent-{key}"),
        cwd: cwd.map(str::to_string),
        session_id: None,
        pid: None,
        started_at_ms: None,
        changed_at_ms: 1_796_900_000_000,
        msg: None,
        children: Vec::new(),
        active_children: 0,
        usage: None,
        root: None,
    }
}

fn row(id: &str, agents: Vec<AgentRow>) -> TmuxSessionRow {
    TmuxSessionRow {
        id: id.to_string(),
        name: format!("session-{id}"),
        title: None,
        folder: ".".to_string(),
        opened: OpenedWhere::None,
        activity: 100,
        age: "1 min ago".to_string(),
        path: "/Users/someone/notes".to_string(),
        agents,
    }
}

fn answer(rows: Vec<TmuxSessionRow>, host: Option<&str>) -> serde_json::Value {
    let listing = TmuxListing { available: true, remote: host.is_some(), default_name: "notes".into(), rows, ..Default::default() };
    serde_json::to_value(TmuxPanelListing { listing, host: host.map(str::to_string) }).unwrap()
}

/// 無害化で変わる cwd だけが、生のまま `paths` に入る(`~/…` も絶対も書かれたまま)。行の `cwd` は表示の値のまま。
#[test]
fn ac111_12_the_answer_carries_the_raw_folders_of_the_agents_in_its_rows() {
    let raw_home = format!("~/w/my{ZWSP}repo/sub");
    let raw_absolute = format!("/srv/rt{RLO}l-wt");
    let json = answer(
        vec![
            row("$1", vec![agent("pid:1", Some("~/notes")), agent("pid:2", Some(&raw_home))]),
            row("$2", vec![]),
            row("$3", vec![agent("pid:3", Some(&raw_absolute)), agent("pid:4", Some("/srv/be\u{7}ll")), agent("pid:5", None)]),
        ],
        None,
    );
    let want = BTreeMap::from([("pid:2".to_string(), raw_home), ("pid:3".to_string(), raw_absolute)]);
    assert_eq!(json["paths"], serde_json::to_value(want).unwrap(), "only the folders shown otherwise, none with a control character: {json}");
    assert_eq!(json["rows"][0]["agents"][1]["cwd"], "~/w/myrepo/sub", "the row still shows the sanitized folder");
    assert_eq!(json["rows"][2]["agents"][0]["cwd"], "/srv/rtl-wt");
}

/// (見張り)ふつうのフォルダだけ・エージェントのいない答えには `paths` の鍵が無い(今の JSON のまま)。
#[test]
fn ac111_12_an_ordinary_answer_has_no_paths_key() {
    for rows in [vec![], vec![row("$1", vec![])], vec![row("$1", vec![agent("pid:1", Some("~/notes")), agent("pid:4", Some("/srv/be\u{7}ll"))])]] {
        let json = answer(rows, None);
        assert!(json.get("paths").is_none(), "{json}");
        assert!(json.get("listing").is_none() && json["defaultName"] == "notes", "the listing stays flat: {json}");
    }
}

/// ssh の root の窓の答えも同じ(host の鍵と並ぶ)。
#[test]
fn ac111_12_the_answer_of_an_ssh_root_carries_them_too() {
    let raw = format!("/srv/a{ZWSP}b");
    let json = answer(vec![row("$1", vec![agent("remote:mini:pid:2", Some(&raw))])], Some("mini"));
    assert_eq!(json["host"], "mini");
    assert_eq!(json["paths"], serde_json::json!({ "remote:mini:pid:2": raw }), "{json}");
}
