//! 要件104 ステージ2(A7・AC-104-14)の受け入れテスト — ソースの走査だけ(新しい公開の名前を import しないので、実装の前でもコンパイルでき、
//! 「無い」ことで赤になる)。公開の形は acceptance_req104_remote_command.rs の先頭の「実装が持つべき公開インターフェース」。
//!
//! 見ること:
//! - `agents/usage_remote.rs` があり、`agents/mod.rs` が `pub mod usage_remote;` で出す
//! - 安全(A7・A8・要件94 契約12 の改め): usage_remote.rs が書く `~/.claude`・`~/.codex` の道は `.claude/projects`・`.codex/sessions` だけ。
//!   資格情報・設定・OAuth・API・キーチェーン・ネットワーク・子プロセス・ファイルの読み書き・標準出力への書き出しが無い。出力(会話が混ざりうる)をログに出さない
//! - command: `usage_report` は引数 `remote: Option<RemoteMode>` を足すだけ(新しい command は足さない=`#[tauri::command]` は 3 つのまま)。
//!   窓が出ているかを先に見て、`read_remotes(` で読み、`aggregate_with_remotes(` で合算する。キャッシュ(`RemoteUsageCache`)は `UsageCommandState` の中
//! - 実行: 要件5・94 の接続の入れ物(`shared_exec_pool()`)で、上限 `REMOTE_USAGE_RUN_TIMEOUT`(90 秒)。Agents の窓の `run_fixed_command` は
//!   今のまま 15 秒(`REMOTE_RUN_TIMEOUT`)
//!
//! ## 赤の源
//! `src-tauri/src/agents/usage_remote.rs` が無い・`usage_report` に `remote` が無いので、各テストの assert で赤。
//!
//! ## 判断の記録(test-writer 2026-12-14)
//! - 走査は行のコメント(`//`)を除いて見る(acceptance_req104_window.rs と同じ流儀)。本体の定数の中身の走査は acceptance_req104_remote_command.rs
//!   (定数の値そのものを見る)

use std::path::PathBuf;

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn read_source_or_empty(rel: &str) -> String {
    std::fs::read_to_string(manifest_dir().join(rel)).unwrap_or_default()
}

fn strip_line_comments(src: &str) -> String {
    src.lines()
        .map(|line| {
            let bytes = line.as_bytes();
            let mut i = 0;
            while i + 1 < bytes.len() {
                if bytes[i] == b'/' && bytes[i + 1] == b'/' && (i == 0 || bytes[i - 1] != b':') {
                    return &line[..i];
                }
                i += 1;
            }
            line
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn code_of(rel: &str) -> String {
    strip_line_comments(&read_source_or_empty(rel))
}

fn squash(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace()).collect()
}

fn matching_close(code: &str, open: usize) -> usize {
    let mut depth = 0usize;
    for (i, c) in code[open..].char_indices() {
        match c {
            '(' | '[' | '{' => depth += 1,
            ')' | ']' | '}' => {
                depth -= 1;
                if depth == 0 {
                    return open + i;
                }
            }
            _ => {}
        }
    }
    panic!("unbalanced bracket starting at byte {open}");
}

fn fn_at(code: &str, name: &str) -> usize {
    [format!("fn {name}("), format!("fn {name}<")]
        .iter()
        .filter_map(|needle| code.find(needle.as_str()))
        .min()
        .unwrap_or_else(|| panic!("source must define `fn {name}`"))
}

fn fn_params(code: &str, name: &str) -> String {
    let at = fn_at(code, name);
    let open = code[at..].find('(').unwrap() + at;
    code[open + 1..matching_close(code, open)].to_string()
}

fn fn_body(code: &str, name: &str) -> String {
    let at = fn_at(code, name);
    let params_open = code[at..].find('(').unwrap() + at;
    let params_close = matching_close(code, params_open);
    let open = code[params_close..].find('{').expect("fn must have a body") + params_close;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
}

const USAGE_REMOTE: &str = "src/agents/usage_remote.rs";

/// 1. 新しいモジュールがあり、agents から出ている。
#[test]
fn ac104_14_the_usage_remote_module_exists() {
    let code = code_of(USAGE_REMOTE);
    assert!(!code.trim().is_empty(), "src-tauri/{USAGE_REMOTE} must exist");
    assert!(code_of("src/agents/mod.rs").contains("pub mod usage_remote;"), "agents/mod.rs: pub mod usage_remote;");
    for name in ["fn usage_remote_command(", "fn parse_usage_remote_output(", "fn usage_remote_failure_message(", "fn read_remotes", "USAGE_REMOTE_BODY"] {
        assert!(code.contains(name), "{USAGE_REMOTE} defines {name}");
    }
}

/// 2. 安全: `.claude` は `.claude/projects`、`.codex` は `.codex/sessions` としてだけ書く。資格情報・設定・ネットワーク・子プロセス・ファイルの読み書きが無い。
#[test]
fn ac104_14_the_remote_module_touches_only_the_records_on_the_remote() {
    let code = code_of(USAGE_REMOTE);
    assert!(!code.trim().is_empty(), "src-tauri/{USAGE_REMOTE} must exist");
    for (dot, folder) in [(".claude", ".claude/projects"), (".codex", ".codex/sessions")] {
        let all = code.matches(dot).count();
        assert!(all > 0, "{USAGE_REMOTE} reads {folder} on the remote");
        assert_eq!(code.matches(folder).count(), all, "{USAGE_REMOTE}: {dot} only as {folder}");
    }
    for needle in [
        ".credentials",
        "credentials",
        "settings.json",
        "settings::",
        "read_remote_hosts(",
        "auth.json",
        "config.toml",
        "oauth",
        "api.anthropic.com",
        "SecItemCopyMatching",
        "find-generic-password",
        "keychain",
        "Keychain",
        "reqwest",
        "TcpStream",
        "TcpListener",
        "UdpSocket",
        "http://",
        "https://",
        "Command::new(",
        "std::process",
        "home_dir(",
        "read_to_string(",
        "fs::read(",
        "File::open(",
        "fs::write(",
        "File::create(",
        "OpenOptions",
        "create_dir",
        "remove_file(",
        "remove_dir",
        "fs::rename(",
        "set_permissions(",
        "println!",
        "eprintln!",
        "dbg!",
    ] {
        assert!(!code.contains(needle), "{USAGE_REMOTE}: must not contain {needle:?}");
    }
    for line in code.lines() {
        let logs = ["tracing::", "warn!(", "info!(", "debug!(", "error!(", "trace!("].iter().any(|m| line.contains(m));
        if logs {
            assert!(!line.contains("stdout") && !line.contains("output"), "the remote's output (which may hold a conversation) is never logged: {line}");
        }
    }
}

/// 3. command: `usage_report` に `remote: Option<RemoteMode>` を足すだけ(新しい command は無い)。窓が出ているかを先に見て、読んで、合算する。
#[test]
fn ac104_14_usage_report_takes_the_remote_argument_and_reads_the_hosts() {
    let code = code_of("src/commands/usage.rs");
    assert_eq!(code.matches("#[tauri::command]").count(), 3, "no new command (agents_open_usage, usage_limits, usage_report)");
    let params = squash(&fn_params(&code, "usage_report"));
    for needle in ["period:UsagePeriod", "provider:ProviderFilter", "environment:EnvironmentFilter", "remote:Option<RemoteMode>"] {
        assert!(params.contains(needle), "usage_report takes {needle}: {params}");
    }
    let body = fn_body(&code, "usage_report");
    for needle in ["is_usage_window(", "is_visible(", "read_remotes(", "aggregate_with_remotes(", ".scan("] {
        assert!(body.contains(needle), "usage_report: {needle} — {body}");
    }
    let visible = body.find("is_visible(").unwrap_or(usize::MAX);
    let remotes = body.find("read_remotes(").unwrap_or(0);
    assert!(visible < remotes, "a hidden window reads nothing: the window is checked before the hosts are read");
    assert!(code.contains("RemoteUsageCache"), "the cache lives in UsageCommandState (memory only)");
}

/// 4. 実行: 共有の接続の入れ物(`shared_exec_pool()`)で 90 秒の上限。Agents の窓の `run_fixed_command` は 15 秒のまま。
#[test]
fn ac104_14_runs_over_the_shared_connection_with_its_own_limit() {
    let usage = code_of("src/commands/usage.rs");
    let remote_usage = code_of(USAGE_REMOTE);
    let both = format!("{usage}\n{remote_usage}");
    assert!(both.contains("shared_exec_pool("), "the connection of 要件5/94 is shared (shared_exec_pool)");
    assert!(both.matches("REMOTE_USAGE_RUN_TIMEOUT").count() >= 2, "REMOTE_USAGE_RUN_TIMEOUT is defined and used for the run");
    assert!(
        squash(&remote_usage).contains("Duration::from_secs(90)"),
        "{USAGE_REMOTE}: REMOTE_USAGE_RUN_TIMEOUT = 90 s (the connection included)"
    );
    let remote = code_of("src/agents/remote.rs");
    let fixed = fn_body(&remote, "run_fixed_command");
    assert!(fixed.contains("REMOTE_RUN_TIMEOUT"), "the Agents window's runs keep the 15-second limit: {fixed}");
    assert!(!fixed.contains("REMOTE_USAGE_RUN_TIMEOUT"));
}
