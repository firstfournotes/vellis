//! 要件122 ステージ1 AC-122-10 の機械の段(reviewer 1 回目 (B)): この Mac の本物の Claude Code が残したサブエージェントの記録を、
//! 読むだけで製品の読み手(`RealFs` の `SubagentReader::scan_at` → `attach_subagents`)に通す。
//!
//! - `#[ignore]`: 周回の `cargo test` では動かない(本物の記録は機械ごとに違う)。回すときは
//!   `cargo test --test acceptance_req122_real_records -- --ignored --nocapture`
//! - 置き場は製品と同じ `claude_projects_dir`(`CLAUDE_CONFIG_DIR` があればその下、なければ `$HOME/.claude/projects`)
//! - 読むだけ: 製品の読み手と `read_dir`・`symlink_metadata` のほかに何もしない。何も書かない
//! - 本物の中身(sessionId・説明の文・種類の名前)はファイルにもログにも出さない。出すのは数と形だけ
//! - 本物の記録が無い(置き場が無い・`subagents/` のあるセッションが無い)ときは、その旨を出して緑で終わる
//!
//! 断言すること:
//! - 選んだセッション(`meta.json` の更新がいちばん新しい `subagents/` のもの): 読み手が panic せず、
//!   出る行はどれも種類(`agent_type`)と説明(`description`)が空でなく、状態は 3 つのどれか、終わったものだけ `finished_at_ms` がある
//! - どのセッションでも(本物の記録のすべて): panic しない・木の整合(子の行の `parentAgentId` は親の行の id・3 段まで・`more` は 3 段目だけ・
//!   id は重ならない・行と `more` の合計が出すものの数)・親の行の `active_children` は動いているものの数で、
//!   待機の親は動いているものがあるときだけ作業中(契約7)

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use vellis_lib::agents::subagents::{
    attach_subagents, claude_projects_dir, running_count, subagent_state, RealFs, SubagentFile, SubagentReader,
    SubagentRow, SubagentState, SHOWN_DEPTH,
};
use vellis_lib::agents::table::{display, AgentRow, Origin, RowStatus};

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// 製品と同じ置き場(`state.rs` の `new_subagent_reader` と同じ決め方)。
fn projects_dir() -> Option<PathBuf> {
    let home = std::env::var_os("HOME").filter(|h| !h.is_empty()).map(PathBuf::from)?;
    let config = std::env::var_os("CLAUDE_CONFIG_DIR");
    Some(claude_projects_dir(&home, config.as_deref()))
}

/// `subagents/` のあるセッション: (session id, その中の `agent-*.meta.json` のいちばん新しい更新時刻, その数)。読むのは名前と stat だけ。
fn sessions_with_subagents(projects: &Path) -> Vec<(String, u64, usize)> {
    let mut out = Vec::new();
    let Ok(projects_list) = std::fs::read_dir(projects) else {
        return out;
    };
    for project in projects_list.flatten() {
        let Ok(entries) = std::fs::read_dir(project.path()) else {
            continue;
        };
        for entry in entries.flatten() {
            let sub = entry.path().join("subagents");
            let Ok(md) = std::fs::symlink_metadata(&sub) else {
                continue;
            };
            if !md.is_dir() {
                continue;
            }
            let Some(sid) = entry.file_name().to_str().map(str::to_string) else {
                continue;
            };
            let (mut newest, mut count) = (0u64, 0usize);
            for f in std::fs::read_dir(&sub).into_iter().flatten().flatten() {
                let name = f.file_name();
                let name = name.to_string_lossy();
                if !(name.starts_with("agent-") && name.ends_with(".meta.json")) {
                    continue;
                }
                count += 1;
                if let Ok(m) = std::fs::symlink_metadata(f.path()) {
                    if let Ok(t) = m.modified() {
                        newest = newest.max(t.duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0));
                    }
                }
            }
            if count > 0 {
                out.push((sid, newest, count));
            }
        }
    }
    out
}

fn parent_row(session_id: &str, at: u64) -> AgentRow {
    let status = RowStatus::Idle;
    AgentRow {
        key: "real-records".to_string(),
        kind: "claude",
        origin: Origin::Tmux { tty: None, session: None },
        display: display(&status),
        status,
        name: "real-records".to_string(),
        cwd: None,
        session_id: Some(session_id.to_string()),
        pid: None,
        started_at_ms: None,
        changed_at_ms: at,
        msg: None,
        children: Vec::new(),
        active_children: 0,
        usage: None,
        root: None,
    }
}

#[derive(Default, Debug)]
struct Shape {
    rows: usize,
    more: usize,
    running: usize,
    stalled: usize,
    finished: usize,
    deepest: usize,
    nested: usize,
    with_team: usize,
}

/// 木の整合を確かめ、形を数える(中身は返さない)。`level` は 1 から。
fn check_tree(
    rows: &[SubagentRow],
    parent: Option<&str>,
    level: usize,
    files: &[SubagentFile],
    seen: &mut HashSet<String>,
    shape: &mut Shape,
    strict_text: bool,
) {
    for r in rows {
        assert!(seen.insert(r.id.clone()), "a subagent id is shown twice");
        assert!(level <= SHOWN_DEPTH, "rows on at most {SHOWN_DEPTH} levels");
        if level < SHOWN_DEPTH {
            assert_eq!(r.more, 0, "`more` only on the last shown level");
        } else {
            assert!(r.children.is_empty(), "no rows below the last shown level");
        }
        let file = files.iter().find(|f| f.id == r.id).expect("every row comes from a meta.json read");
        if let Some(p) = parent {
            assert_eq!(file.meta.parent_agent_id.as_deref(), Some(p), "a nested row sits under its parentAgentId");
            shape.nested += 1;
        }
        match r.state {
            SubagentState::Running => shape.running += 1,
            SubagentState::Stalled => shape.stalled += 1,
            SubagentState::Finished => shape.finished += 1,
        }
        assert_eq!(r.finished_at_ms.is_some(), r.state == SubagentState::Finished, "only a finished row has its finish time");
        if r.team.is_some() {
            shape.with_team += 1;
        }
        if strict_text {
            assert!(r.agent_type.as_deref().is_some_and(|t| !t.trim().is_empty()), "the type is not empty");
            assert!(r.description.as_deref().is_some_and(|d| !d.trim().is_empty()), "the description is not empty");
        }
        shape.rows += 1;
        shape.more += r.more;
        shape.deepest = shape.deepest.max(level);
        check_tree(&r.children, Some(&r.id), level + 1, files, seen, shape, strict_text);
    }
}

/// 1 つのセッションを製品の読み手に通し、整合を確かめて形を返す。
fn run_one(session_id: &str, at: u64, projects: &Path, strict_text: bool) -> (usize, Shape) {
    let mut reader = SubagentReader::new(RealFs, projects.to_path_buf());
    let files = reader.scan_at(session_id, at);
    let shown = files.iter().filter(|f| subagent_state(f, at).is_some()).count();
    let mut rows = vec![parent_row(session_id, at)];
    let scanned = files.clone();
    attach_subagents(&mut rows, &mut |_sid: &str| scanned.clone(), at);
    let row = &rows[0];
    let mut shape = Shape::default();
    check_tree(&row.children, None, 1, &files, &mut HashSet::new(), &mut shape, strict_text);
    assert_eq!(shape.rows + shape.more, shown, "rows and `more` add up to the ones shown");
    let running = running_count(&files, at);
    assert_eq!(row.active_children, running, "the parent counts the running ones");
    if running > 0 {
        assert_eq!(row.status, RowStatus::Working(None), "an idle parent with a running subagent is working (契約7)");
    } else {
        assert_eq!(row.status, RowStatus::Idle, "an idle parent with none running stays idle (契約7)");
    }
    (files.len(), shape)
}

#[test]
#[ignore = "reads this Mac's real Claude Code records (read only); run with -- --ignored"]
fn ac122_10_real_records_go_through_the_reader_and_the_rows() {
    let Some(projects) = projects_dir() else {
        println!("real records: no HOME; skipped");
        return;
    };
    let sessions = sessions_with_subagents(&projects);
    if sessions.is_empty() {
        println!("real records: no session with subagents/ under the projects folder; skipped");
        return;
    }
    let at = now_ms();
    let total_meta: usize = sessions.iter().map(|s| s.2).sum();
    println!("real records: {} sessions with subagents/, {} meta.json in all", sessions.len(), total_meta);

    // 選んだ 1 つ: いちばん新しく書かれたもの(動いているセッションのことが多い)。種類と説明が空でないことまで見る
    let chosen = sessions.iter().max_by_key(|s| s.1).unwrap();
    let (read, shape) = run_one(&chosen.0, at, &projects, true);
    println!(
        "real records, the newest session: {} meta.json, {} read, last written {} s ago; shown: {} rows (+{} as a number), running {}, stalled {}, finished {}, nested {}, deepest level {}, team rows {}",
        chosen.2,
        read,
        at.saturating_sub(chosen.1) / 1000,
        shape.rows,
        shape.more,
        shape.running,
        shape.stalled,
        shape.finished,
        shape.nested,
        shape.deepest,
        shape.with_team
    );

    // どのセッションも: panic せず、木と親の状態が整う(古い版の記録もあるので、文字の有無までは見ない)
    let mut all = Shape::default();
    let mut read_all = 0;
    for (sid, _, _) in &sessions {
        let (read, s) = run_one(sid, at, &projects, false);
        read_all += read;
        all.rows += s.rows;
        all.more += s.more;
        all.running += s.running;
        all.stalled += s.stalled;
        all.finished += s.finished;
        all.nested += s.nested;
        all.deepest = all.deepest.max(s.deepest);
        all.with_team += s.with_team;
    }
    println!(
        "real records, every session: {} read; shown: {} rows (+{} as a number), running {}, stalled {}, finished {}, nested {}, deepest level {}, team rows {}",
        read_all, all.rows, all.more, all.running, all.stalled, all.finished, all.nested, all.deepest, all.with_team
    );
}
