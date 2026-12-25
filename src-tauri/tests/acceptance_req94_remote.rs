//! 要件94 段階2(ssh のリモートのマシン)の受け入れテスト — 設定の読み書き・ssh の config の名前・リモートの出力の解析と場所・間隔・マシンの一覧と見出しの状態・待ちの数
//! (契約15 (s1)〜(s5)(s8)・契約4・5・6・10・11・12。AC-94-16・17・18・19)。
//! docs/requirements/req-94.md 契約15。公開の形は docs/requirements/req-94-interfaces.md §7(implementer はこれに従う)。
//!
//! 判定するもの:
//! - AC-94-16: `agents.remoteHosts` を読む純関数(配列の文字列を選んだ順・配列でない / 文字列でない / 空 / 255 文字超 / 重複は捨てて警告)・書く関数(ほかのキーと並びを保つ・
//!   壊れた JSON は書き換えずに Err)・`~/.ssh/config` の `Host` の名前の一覧(`*` `?` `!` と重複を除く・`Include` は呼ぶ側の解決で挟む)・ホストの文字列の検査
//! - AC-94-17: リモートの 1 回の出力(印で区切った `claude agents --json` と `ps`)を読む純関数。場所は tmux・Background(pid 無し・常駐のホスト)・`.app`・Other を契約15 の順で決め、
//!   `ps` に無い pid の行は出さない。上限超・印の欠け・JSON が読めない → 「読めない」。`claude` が無い・`agents` が無い → それと分かる失敗。コマンドの文字列は定数でホスト名を含まない。
//!   実機: `REMOTE_COMMAND` を `/bin/sh -c` で動かし(sshd 無し・一時の HOME に偽の claude)、出力が読める
//! - AC-94-18: 間隔 10 秒 / 60 秒・文書の窓が無ければ止める・前が終わる前に始めない・15 秒の上限(定数と走査)・This Mac の取り直しを遅らせない(別のポーラー・走査)
//! - AC-94-19: マシンの一覧は This Mac が先頭・続いて設定の順。状態(まだ・取れた・つながらない・読めない)ごとの見出しの材料。つながらないときは最後に取れた行を「古い」印で残す
//!   (一度も取れていなければ行は無い)。待ちの数は全マシンの ◆ を足し、古い行を数えない。JSON の形は TS の写しと同じ綴り
//!
//! ## 赤の源
//! `vellis_lib::agents::remote`・`vellis_lib::fs::ssh_config`・`settings::parse_remote_hosts`・`table::RemoteMachine`・`poll::remote_poll_decision` が無いのでコンパイルで赤。
//! fixture(tests/fixtures/req94/remote-output-*.txt)は先に置いた。ほかの統合テストのバイナリは巻き込まない(ファイルを分けている)。
//!
//! ## 判断の記録(test-writer 2026-12-07。正本=req-94-interfaces.md §7.11)
//! - macOS の `ps -o comm=` は argv[0] を 16 文字で切ったもの(この Mac で確認)。fixture はその形。`.app` の判定は args の最初の語(argv[0] のフルパス)で見る
//! - リモートの場所は `place_of` と同じ規則(Vellis のシェルが無いだけ)。tty は無い(None)
//! - 行の数の上限 256 は `claude agents --json` のセッションの数に当てる。出力全体は 1 MiB
//! - 実機の 1 本は `HOME`・`ZDOTDIR` を一時フォルダ、`SHELL=/bin/sh`、`PATH=/usr/bin:/bin` に固定し、偽の claude を `$HOME/.local/bin` に置く(利用者の rc も本物の claude も読まない)

use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use vellis_lib::agents::claude_cli::{parse_agents_json, BackgroundState, ClaudeSession, SessionKind, SessionStatus, WaitingFor};
use vellis_lib::agents::poll::{remote_poll_decision, PollDecision, RemotePollContext};
use vellis_lib::agents::process::{Place, ProcessFacts};
use vellis_lib::agents::remote::{
    facts_from_ps, facts_of_ps_entry, normalize_remote_hosts, parse_ps, parse_remote_output, remote_failure_message,
    remote_failure_of_fs_error, remote_phase_of, remote_place_of, remote_row_key, remote_rows, split_remote_output, PsEntry,
    RemoteFailure, RemoteOutput, RemoteRead, RemoteRowsInput, SshHostList, REMOTE_COMMAND, REMOTE_MARK_AGENTS_BEGIN,
    REMOTE_MARK_AGENTS_END, REMOTE_MARK_BEGIN, REMOTE_MARK_CLAUDE, REMOTE_MARK_END, REMOTE_MARK_HOME, REMOTE_MARK_PS_BEGIN,
    REMOTE_MARK_PS_END, REMOTE_MARK_SEARCHED, REMOTE_MARK_STDERR_BEGIN, REMOTE_MARK_STDERR_END, REMOTE_MARK_VERSION,
};
use vellis_lib::agents::table::{
    all_machines_of, display, group_by_place, machines_of, rank, remote_machine_group, waiting_count_of_machines, AgentRow,
    MachineGroup, Origin, PlaceKind, RemoteInfo, RemoteMachine, RemotePhase, RowStatus, THIS_MAC,
};
use vellis_lib::agents::{
    CANT_CONNECT_NOTE, CANT_READ_NOTE, CONNECTING_NOTE, MACHINES_LABEL, REMOTE_MAX_SESSIONS, REMOTE_OUTPUT_MAX_BYTES,
    REMOTE_POLL_INTERVAL_HIDDEN, REMOTE_POLL_INTERVAL_SHOWN, REMOTE_RUN_TIMEOUT, SSH_BADGE,
};
use vellis_lib::errors::FsError;
use vellis_lib::fs::ssh_config::{
    is_selectable_host_name, is_valid_host_target, read_ssh_config_host_names, ssh_config_host_names,
    ssh_config_host_names_with_includes, SSH_CONFIG_FILENAME,
};
use vellis_lib::settings::{
    default_settings_json, parse_remote_hosts, parse_settings, read_remote_hosts, remote_hosts_of, replace_remote_hosts,
    set_remote_hosts, RemoteHostsSetting, MAX_REMOTE_HOSTS, MAX_REMOTE_HOST_LEN, REMOTE_HOSTS_KEY,
};

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn fixture(name: &str) -> String {
    let path = manifest_dir().join("tests/fixtures/req94").join(name);
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("cannot read {}: {e}", path.display()))
}

fn source(rel: &str) -> String {
    let path = manifest_dir().join("src").join(rel);
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("cannot read {}: {e}", path.display()))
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

fn code(rel: &str) -> String {
    strip_line_comments(&source(rel))
}

fn no_ws(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace()).collect()
}

/// `fn name` の本体(最初の `{` から釣り合う `}` まで)。
fn fn_body(code: &str, name: &str) -> String {
    let needle = format!("fn {name}(");
    let start = code.find(&needle).unwrap_or_else(|| panic!("no `{needle}` in the source"));
    let open = code[start..].find('{').expect("fn body opens") + start;
    let mut depth = 0usize;
    for (i, c) in code[open..].char_indices() {
        match c {
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    return code[open..=open + i].to_string();
                }
            }
            _ => {}
        }
    }
    panic!("unbalanced fn body for {name}");
}

fn never_completed(_: &ClaudeSession) -> bool {
    false
}

fn always_completed(_: &ClaudeSession) -> bool {
    true
}

const NOW: u64 = 1_796_328_999_000;

/// fixture の出力 → セッション・ps・home(読めなければ panic)。
fn read_fixture(name: &str) -> RemoteRead {
    parse_remote_output(&fixture(name)).unwrap_or_else(|e| panic!("{name} must parse: {e:?}"))
}

fn rows_of(host: &str, read: &RemoteRead, completed: &dyn Fn(&ClaudeSession) -> bool) -> Vec<AgentRow> {
    remote_rows(&RemoteRowsInput {
        host,
        sessions: &read.sessions,
        ps: &read.ps,
        completed_unread: completed,
        home: read.home.as_deref(),
        now_ms: NOW,
    })
}

fn by_pid(rows: &[AgentRow], pid: i32) -> &AgentRow {
    rows.iter()
        .find(|r| r.pid == Some(pid))
        .unwrap_or_else(|| panic!("no row for pid {pid}: {:?}", rows.iter().map(|r| &r.key).collect::<Vec<_>>()))
}

fn by_key<'a>(rows: &'a [AgentRow], key: &str) -> &'a AgentRow {
    rows.iter()
        .find(|r| r.key == key)
        .unwrap_or_else(|| panic!("no row {key}: {:?}", rows.iter().map(|r| &r.key).collect::<Vec<_>>()))
}

/// 組分けのテストの行(状態と場所だけが要る)。
fn plain_row(key: &str, origin: Origin, status: RowStatus) -> AgentRow {
    AgentRow {
        key: key.to_string(),
        kind: "claude",
        origin,
        display: display(&status),
        status,
        name: key.to_string(),
        cwd: None,
        session_id: None,
        pid: None,
        started_at_ms: None,
        changed_at_ms: NOW,
        msg: None,
        children: Vec::new(),
        active_children: 0,
        usage: None,
        // 要件94 段階2b(承認済みの書き換え 4): root の欄を足すだけ。
        root: None,
    }
}

fn tmux_row(key: &str, status: RowStatus) -> AgentRow {
    plain_row(key, Origin::Tmux { tty: None, session: None }, status)
}

fn vellis_row(key: &str, status: RowStatus) -> AgentRow {
    plain_row(key, Origin::Vellis { session_id: 1, label: "main".into(), root_name: "work".into(), tab_title: "Terminal".into() }, status)
}

/// 印で挟んだ 1 回の出力を組み立てる(fixture と同じ形)。`exit` は `"0"` / `"1"` / `"-"`。
fn remote_output(claude: &str, searched: &str, home: &str, version: &str, agents: &str, exit: &str, stderr: &str, ps: &str) -> String {
    format!(
        "{REMOTE_MARK_BEGIN}\n{REMOTE_MARK_CLAUDE} {claude}\n{REMOTE_MARK_SEARCHED} {searched}\n{REMOTE_MARK_HOME} {home}\n{REMOTE_MARK_VERSION} {version}\n\
         {REMOTE_MARK_AGENTS_BEGIN}\n{agents}\n{REMOTE_MARK_AGENTS_END} {exit}\n{REMOTE_MARK_STDERR_BEGIN}\n{stderr}\n{REMOTE_MARK_STDERR_END}\n\
         {REMOTE_MARK_PS_BEGIN}\n{ps}\n{REMOTE_MARK_PS_END}\n{REMOTE_MARK_END}\n"
    )
}

const PS_SMALL: &str = "    1     0 systemd         /sbin/init\n  100     1 bash            -bash\n  200   100 claude          claude\n";

fn make_executable(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
}

// ---------------------------------------------------------------------------
// AC-94-16 — agents.remoteHosts の読み書き・ssh の config の名前(契約15 (s1))
// ---------------------------------------------------------------------------

/// 1. 読む: 配列の文字列を選んだ順に。配列でない・文字列でない・空・255 文字超・重複・形の悪いものは捨てて警告 1 つずつ。キーが無ければ空で警告なし。
#[test]
fn ac94_16_remote_hosts_are_read_in_order_and_bad_elements_are_dropped_with_warnings() {
    assert_eq!(REMOTE_HOSTS_KEY, "agents.remoteHosts");
    assert_eq!(MAX_REMOTE_HOST_LEN, 255);
    let long = "h".repeat(MAX_REMOTE_HOST_LEN + 1);
    let exactly = "h".repeat(MAX_REMOTE_HOST_LEN);
    let text = format!(
        r#"{{ "appearance.theme": "default", "agents.remoteHosts": ["mac-mini", "build-server", 42, "", "nas", "mac-mini", "{long}", "bad host", "user@host:2222", "a*b", "nas", "{exactly}"] }}"#
    );
    let read = parse_remote_hosts(&text);
    assert_eq!(read.hosts, vec!["mac-mini", "build-server", "nas", "user@host:2222", exactly.as_str()], "the good ones, in the array's order");
    assert_eq!(read.warnings.len(), 7, "42, \"\", duplicate mac-mini, too long, a space, a wildcard, duplicate nas: {:?}", read.warnings);
    for w in &read.warnings {
        assert!(w.is_ascii(), "English warnings: {w}");
    }

    let none = parse_remote_hosts(r#"{ "appearance.theme": "default" }"#);
    assert_eq!(none, RemoteHostsSetting::default(), "no key: empty, no warning");
    let empty_list = parse_remote_hosts(r#"{ "agents.remoteHosts": [] }"#);
    assert_eq!(empty_list, RemoteHostsSetting::default());

    let not_array = parse_remote_hosts(r#"{ "agents.remoteHosts": "mac-mini" }"#);
    assert!(not_array.hosts.is_empty());
    assert_eq!(not_array.warnings.len(), 1, "not an array: one warning: {:?}", not_array.warnings);
    assert!(not_array.warnings[0].contains("agents.remoteHosts"));

    let not_json = parse_remote_hosts("{ not json");
    assert!(not_json.hosts.is_empty());
    assert_eq!(not_json.warnings.len(), 1);
    let not_object = parse_remote_hosts("[1, 2]");
    assert!(not_object.hosts.is_empty());
    assert_eq!(not_object.warnings.len(), 1);

    // The same reading from an already parsed object (what parse_settings' callers hold).
    let value: serde_json::Value = serde_json::from_str(&text).unwrap();
    let from_object = remote_hosts_of(value.as_object().unwrap());
    assert_eq!(from_object, read);
}

/// 2. 書く: ほかのキーと並びを保ったまま `agents.remoteHosts` だけを置き換える。無ければ末尾に足す。JSON でない・オブジェクトでない → Err。
#[test]
fn ac94_16_replace_remote_hosts_keeps_the_other_keys_and_their_order() {
    let text = r#"{
  "files.exclude": { "**/.git": true, "**/.*": false },
  "agents.remoteHosts": ["old-host"],
  "appearance.theme": "forest",
  "search.exclude": { "**/target": true }
}
"#;
    let hosts = vec!["mac-mini".to_string(), "user@build:2222".to_string()];
    let out = replace_remote_hosts(text, &hosts).expect("valid JSON is rewritten");
    assert!(out.ends_with('\n'), "ends with a newline like the theme writer");
    let value: serde_json::Value = serde_json::from_str(&out).expect("the output is JSON");
    let object = value.as_object().unwrap();
    let keys: Vec<&String> = object.keys().collect();
    assert_eq!(keys, vec!["files.exclude", "agents.remoteHosts", "appearance.theme", "search.exclude"], "the key stays where it was; the others keep their order");
    assert_eq!(object["agents.remoteHosts"], serde_json::json!(["mac-mini", "user@build:2222"]));
    assert_eq!(object["appearance.theme"], "forest");
    assert_eq!(object["files.exclude"].as_object().unwrap().keys().collect::<Vec<_>>(), vec!["**/.git", "**/.*"], "nested order kept too");
    assert_eq!(object["search.exclude"], serde_json::json!({ "**/target": true }));
    assert_eq!(parse_remote_hosts(&out).hosts, hosts, "round trip");
    assert!(parse_settings(&out).warnings.is_empty(), "the rest still reads clean");

    // Missing key: appended last, nothing else moves.
    let without = r#"{ "appearance.theme": "default", "files.exclude": { "**/.git": true } }"#;
    let out = replace_remote_hosts(without, &["nas".to_string()]).unwrap();
    let value: serde_json::Value = serde_json::from_str(&out).unwrap();
    let keys: Vec<&String> = value.as_object().unwrap().keys().collect();
    assert_eq!(keys, vec!["appearance.theme", "files.exclude", "agents.remoteHosts"]);
    assert_eq!(value["agents.remoteHosts"], serde_json::json!(["nas"]));

    // An empty list is written as an empty array (the key stays; the user may add again).
    let out = replace_remote_hosts(text, &[]).unwrap();
    assert_eq!(serde_json::from_str::<serde_json::Value>(&out).unwrap()["agents.remoteHosts"], serde_json::json!([]));

    assert!(replace_remote_hosts("{ not json", &hosts).is_err(), "broken JSON is never rewritten");
    assert!(replace_remote_hosts("[1, 2]", &hosts).is_err(), "not an object is never rewritten");
    let err = replace_remote_hosts("{ not json", &hosts).unwrap_err();
    assert!(err.is_ascii(), "English: {err}");
}

/// 3. ファイルに当てる: 無ければ雛形 + キーで作る(親フォルダも)。あれば並びを保って書き換える。壊れていれば Err でバイトのまま。
#[test]
fn ac94_16_set_remote_hosts_on_a_file_creates_fixes_and_refuses_broken() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("vellis").join("settings.json");
    assert_eq!(read_remote_hosts(&path), RemoteHostsSetting::default(), "no file: empty, no warning");

    set_remote_hosts(&path, &["mac-mini".to_string()]).expect("a missing file is created");
    let text = std::fs::read_to_string(&path).unwrap();
    let loaded = parse_settings(&text);
    assert!(loaded.warnings.is_empty(), "the template still reads clean: {:?}", loaded.warnings);
    assert_eq!(loaded.settings.appearance_theme, "default");
    assert_eq!(read_remote_hosts(&path).hosts, vec!["mac-mini"]);
    let template_keys: Vec<String> = serde_json::from_str::<serde_json::Value>(&default_settings_json()).unwrap().as_object().unwrap().keys().cloned().collect();
    let keys: Vec<String> = serde_json::from_str::<serde_json::Value>(&text).unwrap().as_object().unwrap().keys().cloned().collect();
    assert_eq!(&keys[..template_keys.len()], &template_keys[..], "the template's keys first, in their order");
    assert_eq!(keys.last().map(String::as_str), Some(REMOTE_HOSTS_KEY));

    // Existing file: only the key changes.
    std::fs::write(&path, "{\n  \"appearance.theme\": \"forest\",\n  \"agents.remoteHosts\": [\"a\"],\n  \"search.exclude\": {}\n}\n").unwrap();
    set_remote_hosts(&path, &["b".to_string(), "c".to_string()]).unwrap();
    let after = std::fs::read_to_string(&path).unwrap();
    let value: serde_json::Value = serde_json::from_str(&after).unwrap();
    assert_eq!(value.as_object().unwrap().keys().collect::<Vec<_>>(), vec!["appearance.theme", "agents.remoteHosts", "search.exclude"]);
    assert_eq!(value["appearance.theme"], "forest");
    assert_eq!(read_remote_hosts(&path).hosts, vec!["b", "c"]);

    // Broken file: refused, untouched.
    std::fs::write(&path, "{ broken").unwrap();
    assert!(set_remote_hosts(&path, &["x".to_string()]).is_err());
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "{ broken", "byte for byte as it was");
    let broken = read_remote_hosts(&path);
    assert!(broken.hosts.is_empty());
    assert_eq!(broken.warnings.len(), 1);
}

/// 4. `~/.ssh/config` の名前: `Host` の行(大文字小文字・`=`・1 行に複数)を現れた順に。`*` `?` `!` を含むものと重複を除く。コメントと `Match` は見ない。
#[test]
fn ac94_16_ssh_config_host_names_lists_plain_host_names_once() {
    assert_eq!(SSH_CONFIG_FILENAME, "config");
    let config = "\
# Host commented-out
Host mac-mini
  HostName 192.168.1.20
  User someone

host build-server nas
Host=github.com
    IdentityFile ~/.ssh/id_ed25519
Host *
  ServerAliveInterval 30
Host *.example.com
Host !nas
Host raspi?
Host mac-mini
Match host vps-tokyo
  User root
\tHOST   vps-tokyo
Host
";
    assert_eq!(ssh_config_host_names(config), vec!["mac-mini", "build-server", "nas", "github.com", "vps-tokyo"]);
    assert!(ssh_config_host_names("").is_empty());
    assert!(ssh_config_host_names("HostName only.example.com\nUser x\n").is_empty(), "HostName is not Host");

    for ok in ["mac-mini", "github.com", "10.0.0.5", "user@host:2222", "a_b"] {
        assert!(is_selectable_host_name(ok), "{ok}");
    }
    let too_long = "h".repeat(256);
    for bad in ["", "*", "*.example.com", "raspi?", "!nas", "a*", too_long.as_str()] {
        assert!(!is_selectable_host_name(bad), "{bad:?} is a pattern, a negation, empty or too long");
    }
    assert!(is_selectable_host_name(&"h".repeat(255)));
}

/// 5. `Include`: 呼ぶ側の解決(token → 本文)で挟む。位置はその行・入れ子も解く・重複は全体で 1 つ・自分を含む輪でも止まる。
#[test]
fn ac94_16_ssh_config_includes_are_resolved_by_the_caller_and_spliced_in_place() {
    let config = "Host a\nInclude config.d/* ~/.ssh/work\nHost z\n";
    let asked = std::cell::RefCell::new(Vec::new());
    let resolve = |token: &str| -> Vec<String> {
        asked.borrow_mut().push(token.to_string());
        match token {
            "config.d/*" => vec!["Host b\nHost c\n".to_string(), "Host d\nInclude nested\n".to_string()],
            "~/.ssh/work" => vec!["Host w\n".to_string()],
            "nested" => vec!["Host n\nHost a\n".to_string()],
            _ => vec![],
        }
    };
    let names = ssh_config_host_names_with_includes(config, &resolve);
    assert_eq!(names, vec!["a", "b", "c", "d", "n", "w", "z"], "spliced where the Include line is; nested too; `a` once");
    assert_eq!(asked.borrow().as_slice(), &["config.d/*", "~/.ssh/work", "nested"]);

    // Without Include the pure list is the same as ssh_config_host_names.
    let plain = "Host p\nHost q\n";
    assert_eq!(ssh_config_host_names_with_includes(plain, &|_| vec![]), ssh_config_host_names(plain));

    // A file that includes itself: the names come once and the walk ends.
    let looping = "Host l\nInclude config\n";
    let names = ssh_config_host_names_with_includes(looping, &|_| vec![looping.to_string()]);
    assert_eq!(names, vec!["l"]);
}

/// 6. 読む関数: `<ssh_dir>/config` と、相対 / 絶対の Include、最後の要素の `*`(名前の順)。無いファイルは飛ばす。config が無ければ空。
#[test]
fn ac94_16_read_ssh_config_host_names_from_a_folder_with_includes_and_a_star() {
    let dir = tempfile::tempdir().unwrap();
    let ssh_dir = dir.path().join("dot-ssh");
    assert!(read_ssh_config_host_names(&ssh_dir).is_empty(), "no folder, no config: empty");
    std::fs::create_dir_all(ssh_dir.join("config.d")).unwrap();
    let extra = dir.path().join("extra.conf");
    std::fs::write(&extra, "Host extra\n").unwrap();
    std::fs::write(ssh_dir.join("config.d/b.conf"), "Host beta\n").unwrap();
    std::fs::write(ssh_dir.join("config.d/a.conf"), "Host alpha\nHost top\n").unwrap();
    std::fs::write(ssh_dir.join("config.d/ignored.txt"), "Host nope\n").unwrap();
    std::fs::write(
        ssh_dir.join(SSH_CONFIG_FILENAME),
        format!("Host top\nInclude config.d/*.conf missing-file\nInclude {}\nHost last\n", extra.display()),
    )
    .unwrap();
    assert_eq!(read_ssh_config_host_names(&ssh_dir), vec!["top", "alpha", "beta", "extra", "last"]);
}

/// 7. 1 件の検査(`[user@]host[:port]`)と、command が受ける一覧の正規化(trim・重複を捨てる・形の悪いものは Err・32 件まで)。
#[test]
fn ac94_16_is_valid_host_target_and_normalize_remote_hosts() {
    for ok in ["mac-mini", "user@host", "host:22", "user@host:2222", "10.0.0.5", "build.example.com", "u.ser-1@h"] {
        assert!(is_valid_host_target(ok), "{ok}");
    }
    let too_long = "h".repeat(256);
    for bad in [
        "", " ", "a b", "a*b", "a?b", "!a", "user@", "@host", "host:", "host:0", "host:70000", "host:22a", "u@h@x", "a:b:c", "ssh://h", "h/x",
        "h\u{7}", "h\n", too_long.as_str(),
    ] {
        assert!(!is_valid_host_target(bad), "{bad:?} is not a host to connect to");
    }

    assert_eq!(MAX_REMOTE_HOSTS, 32);
    let ok = normalize_remote_hosts(&[" mac-mini ".into(), "nas".into(), "mac-mini".into(), "user@build:2222".into()]).unwrap();
    assert_eq!(ok, vec!["mac-mini", "nas", "user@build:2222"], "trimmed, first of a duplicate kept, order kept");
    assert_eq!(normalize_remote_hosts(&[]).unwrap(), Vec::<String>::new());
    let err = normalize_remote_hosts(&["mac-mini".into(), "a*b".into()]).unwrap_err();
    assert!(err.contains("a*b"), "names the bad one: {err}");
    assert!(err.is_ascii(), "English: {err}");
    assert!(normalize_remote_hosts(&["".into()]).is_err());
    assert!(normalize_remote_hosts(&["host:99999".into()]).is_err());
    let many: Vec<String> = (0..=MAX_REMOTE_HOSTS).map(|i| format!("host-{i}")).collect();
    assert!(normalize_remote_hosts(&many).is_err(), "more than {MAX_REMOTE_HOSTS}");
    assert!(normalize_remote_hosts(&many[..MAX_REMOTE_HOSTS]).is_ok(), "exactly {MAX_REMOTE_HOSTS} is fine");

    // The command's answer carries the three lists (serde names = the TS copy).
    let list = SshHostList { config_hosts: vec!["a".into()], selected: vec!["b".into()], warnings: vec![] };
    let json = serde_json::to_value(&list).unwrap();
    assert_eq!(json, serde_json::json!({ "config_hosts": ["a"], "selected": ["b"], "warnings": [] }));
}

// ---------------------------------------------------------------------------
// AC-94-17 — リモートの出力の解析と場所(契約15 (s2)(s5)・安全)
// ---------------------------------------------------------------------------

/// 8. 印は定数。コマンドは `&'static str` の 1 本で、ホストの名前も設定の値も入らない(`format!` で作らない)。中身に要る語が入っている。
#[test]
fn ac94_17_markers_and_the_command_are_constants_without_a_host() {
    assert_eq!(REMOTE_MARK_BEGIN, "__VELLIS_REMOTE_BEGIN__");
    assert_eq!(REMOTE_MARK_END, "__VELLIS_REMOTE_END__");
    assert_eq!(REMOTE_MARK_CLAUDE, "__VELLIS_CLAUDE__");
    assert_eq!(REMOTE_MARK_SEARCHED, "__VELLIS_SEARCHED__");
    assert_eq!(REMOTE_MARK_HOME, "__VELLIS_HOME__");
    assert_eq!(REMOTE_MARK_VERSION, "__VELLIS_VERSION__");
    assert_eq!(REMOTE_MARK_AGENTS_BEGIN, "__VELLIS_AGENTS_BEGIN__");
    assert_eq!(REMOTE_MARK_AGENTS_END, "__VELLIS_AGENTS_END__");
    assert_eq!(REMOTE_MARK_STDERR_BEGIN, "__VELLIS_STDERR_BEGIN__");
    assert_eq!(REMOTE_MARK_STDERR_END, "__VELLIS_STDERR_END__");
    assert_eq!(REMOTE_MARK_PS_BEGIN, "__VELLIS_PS_BEGIN__");
    assert_eq!(REMOTE_MARK_PS_END, "__VELLIS_PS_END__");

    let command: &'static str = REMOTE_COMMAND;
    assert!(command.is_ascii(), "plain sh, no CJK");
    assert!(command.contains("agents --json"), "runs `claude agents --json`");
    assert!(!command.contains("--all"), "sessions of other users are not asked for (契約2)");
    assert!(command.contains("ps -A -o pid=,ppid=,comm=,args="), "the one ps form that works on Linux and macOS");
    for mark in [
        REMOTE_MARK_BEGIN, REMOTE_MARK_END, REMOTE_MARK_CLAUDE, REMOTE_MARK_SEARCHED, REMOTE_MARK_HOME, REMOTE_MARK_VERSION,
        REMOTE_MARK_AGENTS_BEGIN, REMOTE_MARK_AGENTS_END, REMOTE_MARK_STDERR_BEGIN, REMOTE_MARK_STDERR_END, REMOTE_MARK_PS_BEGIN, REMOTE_MARK_PS_END,
    ] {
        assert!(command.contains(mark), "the command prints {mark}");
    }
    let ilc = command.find("-ilc").expect("the interactive login shell is asked for the PATH (#932)");
    let lc = command.rfind("-lc").expect("…and a plain login shell when that fails");
    assert!(ilc < lc, "-ilc comes before the -lc fallback");
    assert!(command.contains(".local/bin"), "the native installer's place is looked at too (#932)");
    assert!(command.contains("--version"), "the version is asked when agents fails (for the message)");
    for placeholder in ["{host}", "{}", "{0}", "<host>"] {
        assert!(!command.contains(placeholder), "no placeholder for a host: {placeholder}");
    }
    assert!(!command.contains("ssh "), "the command runs on the remote machine; it does not call ssh itself");

    let remote = code("agents/remote.rs");
    let definition = remote.find("REMOTE_COMMAND").expect("defines REMOTE_COMMAND");
    assert!(remote[definition + "REMOTE_COMMAND".len()..].contains("REMOTE_COMMAND"), "REMOTE_COMMAND is used (handed to exec)");
    let mut from = 0;
    while let Some(rel) = remote[from..].find("format!(") {
        let at = from + rel;
        let end = remote[at..].find(';').map(|i| at + i).unwrap_or(remote.len());
        assert!(!remote[at..end].contains("REMOTE_COMMAND"), "the command is not built with format!: {}", &remote[at..end]);
        from = end;
    }
}

/// 9. 印の間を読む: 前後の rc の出力は捨てる。各項目が fixture のとおり(Linux と macOS)。
#[test]
fn ac94_17_split_reads_the_sections_and_drops_the_noise_around() {
    let linux = split_remote_output(&fixture("remote-output-linux.txt")).expect("linux fixture splits");
    assert_eq!(linux.claude.as_deref(), Some("/home/someone/.local/bin/claude"));
    assert!(linux.searched.starts_with("/home/someone/.cargo/bin:") && linux.searched.ends_with("/home/someone/.local/bin"));
    assert_eq!(linux.home.as_deref(), Some("/home/someone"));
    assert_eq!(linux.version, None, "not asked when agents succeeded");
    assert_eq!(linux.exit_code, Some(0));
    assert_eq!(linux.stderr_first_line, "");
    assert_eq!(parse_agents_json(&linux.agents_stdout).unwrap(), parse_agents_json(&fixture("remote-agents-linux.json")).unwrap());
    assert_eq!(linux.ps.lines().filter(|l| !l.trim().is_empty()).count(), 17);
    for noise in ["Welcome", "Last login", REMOTE_MARK_BEGIN, REMOTE_MARK_PS_END] {
        assert!(!linux.ps.contains(noise) && !linux.agents_stdout.contains(noise), "{noise} is outside every section");
    }

    let mac = split_remote_output(&fixture("remote-output-macos.txt")).expect("macos fixture splits");
    assert_eq!(mac.claude.as_deref(), Some("/Users/someone/.local/bin/claude"));
    assert_eq!(mac.home.as_deref(), Some("/Users/someone"));
    assert_eq!(mac.exit_code, Some(0));
    assert_eq!(parse_agents_json(&mac.agents_stdout).unwrap(), parse_agents_json(&fixture("remote-agents-macos.json")).unwrap());
    assert_eq!(mac.ps.lines().filter(|l| !l.trim().is_empty()).count(), 18);
    assert!(!mac.ps.contains("Connection to mac-mini closed"), "the line after END is dropped");

    let expected = RemoteOutput {
        claude: Some("/x/claude".into()),
        searched: "/usr/bin:/bin".into(),
        home: Some("/home/x".into()),
        version: Some("2.1.100".into()),
        agents_stdout: "[]".into(),
        exit_code: Some(1),
        stderr_first_line: "error: unknown command 'agents'".into(),
        ps: PS_SMALL.trim_end_matches('\n').into(),
    };
    let text = remote_output("/x/claude", "/usr/bin:/bin", "/home/x", "2.1.100 (Claude Code)", "[]", "1", "\nerror: unknown command 'agents'\n(Did you mean…)", PS_SMALL.trim_end_matches('\n'));
    let got = split_remote_output(&text).unwrap();
    assert_eq!(got.claude, expected.claude);
    assert_eq!(got.searched, expected.searched);
    assert_eq!(got.home, expected.home);
    assert_eq!(got.version, expected.version, "the first word of the version line");
    assert_eq!(got.exit_code, expected.exit_code);
    assert_eq!(got.stderr_first_line, expected.stderr_first_line, "the first non-empty line of stderr");
    assert_eq!(got.agents_stdout.trim(), "[]");
    assert_eq!(got.ps.trim(), expected.ps.trim());

    // Not run: `-` for the exit code, empty claude.
    let got = split_remote_output(&remote_output("", "/usr/bin:/bin", "/home/x", "", "", "-", "", PS_SMALL)).unwrap();
    assert_eq!(got.claude, None);
    assert_eq!(got.exit_code, None);
    assert_eq!(got.version, None);
}

/// 10. `ps` の行: pid・ppid と、comm / args の分け方(macOS は argv[0] の 16 文字・Linux は 15 文字。空白を含む comm も)。数字でない行は飛ばす。
#[test]
fn ac94_17_parse_ps_splits_comm_and_args_for_linux_and_macos() {
    let entries = parse_ps(
        "\
 2350  2320 tmux: server (/ tmux: server (/tmp/tmux-1000/default)
 3100  3000 claude bg-pty-h claude bg-pty-host --bg-pty-host /tmp/x.sock 200 50
 2401  2360 2.1.337         claude
 2320  2310 bash            -bash
    1     0 systemd         /sbin/init splash
18621 18538 /Applications/Cl /Applications/Claude.app/Contents/Frameworks/Claude Helper.app/Contents/MacOS/Claude Helper --type=utility
66144 20061 claude bg-pty-ho claude bg-pty-host --bg-pty-host /tmp/a.pty.sock 200 50
  620   612 -zsh             -zsh
 7000  6500 /opt/homebrew/bi /opt/homebrew/bin/tmux attach-session -t alis
  PID  PPID COMM             ARGS
not a line at all

 9000  8999 lonely
",
    );
    let find = |pid: i32| entries.iter().find(|e| e.pid == pid).unwrap_or_else(|| panic!("pid {pid}: {entries:?}"));
    assert_eq!(entries.len(), 10, "the header, the prose and the empty line are skipped: {entries:?}");
    let tmux = find(2350);
    assert_eq!((tmux.ppid, tmux.comm.as_str(), tmux.args.as_str()), (2320, "tmux: server (/", "tmux: server (/tmp/tmux-1000/default)"));
    let host = find(3100);
    assert_eq!((host.comm.as_str(), host.args.as_str()), ("claude bg-pty-h", "claude bg-pty-host --bg-pty-host /tmp/x.sock 200 50"));
    let versioned = find(2401);
    assert_eq!((versioned.comm.as_str(), versioned.args.as_str()), ("2.1.337", "claude"), "no prefix match: the first word is comm");
    let bash = find(2320);
    assert_eq!((bash.comm.as_str(), bash.args.as_str()), ("bash", "-bash"));
    let init = find(1);
    assert_eq!((init.ppid, init.comm.as_str(), init.args.as_str()), (0, "systemd", "/sbin/init splash"));
    let helper = find(18621);
    assert_eq!(helper.comm, "/Applications/Cl");
    assert!(helper.args.starts_with("/Applications/Claude.app/Contents/Frameworks/Claude Helper.app/Contents/MacOS/Claude Helper --type"), "{}", helper.args);
    let mac_host = find(66144);
    assert_eq!(mac_host.comm, "claude bg-pty-ho");
    assert!(mac_host.args.starts_with("claude bg-pty-host --bg-pty-host"));
    let zsh = find(620);
    assert_eq!((zsh.comm.as_str(), zsh.args.as_str()), ("-zsh", "-zsh"));
    let client = find(7000);
    assert_eq!((client.comm.as_str(), client.args.as_str()), ("/opt/homebrew/bi", "/opt/homebrew/bin/tmux attach-session -t alis"));
    let lonely = find(9000);
    assert_eq!((lonely.comm.as_str(), lonely.args.as_str()), ("lonely", ""), "no args column: comm only");
    assert!(parse_ps("").is_empty());
}

/// 11. 親たどりの材料: parent = ppid・args = args の語・exe_path = `/` で始まる最初の語・name = comm(`/` を含めば argv[0] の最後の要素)。
#[test]
fn ac94_17_facts_from_ps_feed_the_parent_walk() {
    let entry = |pid, ppid, comm: &str, args: &str| PsEntry { pid, ppid, comm: comm.into(), args: args.into() };
    let f = facts_of_ps_entry(&entry(2401, 2360, "2.1.337", "claude --resume"));
    assert_eq!(f, ProcessFacts { parent: 2360, name: "2.1.337".into(), args: vec!["claude".into(), "--resume".into()], exe_path: None });
    assert!(f.is_claude(), "argv[0] is claude even when comm is the version (契約4)");

    let f = facts_of_ps_entry(&entry(18621, 18538, "/Applications/Cl", "/Applications/Claude.app/Contents/Frameworks/Claude Helper.app/Contents/MacOS/Claude Helper --type=utility"));
    assert_eq!(f.parent, 18538);
    assert_eq!(f.name, "Claude", "comm is cut: the name is the last path element of argv[0]'s first word");
    assert_eq!(f.exe_path.as_deref(), Some("/Applications/Claude.app/Contents/Frameworks/Claude"));
    assert_eq!(f.args[0], "/Applications/Claude.app/Contents/Frameworks/Claude");

    let f = facts_of_ps_entry(&entry(7000, 6500, "/opt/homebrew/bi", "/opt/homebrew/bin/tmux attach-session -t alis"));
    assert_eq!(f.name, "tmux");
    assert_eq!(f.exe_path.as_deref(), Some("/opt/homebrew/bin/tmux"));

    let f = facts_of_ps_entry(&entry(2350, 2320, "tmux: server (/", "tmux: server (/tmp/tmux-1000/default)"));
    assert_eq!(f.name, "tmux:", "a comm with a slash (the socket path) falls back to argv[0]'s first word");

    let f = facts_of_ps_entry(&entry(3100, 3000, "claude bg-pty-h", "claude bg-pty-host --bg-pty-host /tmp/x.sock"));
    assert_eq!(f.name, "claude bg-pty-h");
    assert_eq!(f.args, vec!["claude", "bg-pty-host", "--bg-pty-host", "/tmp/x.sock"]);
    assert_eq!(f.exe_path, None);

    let f = facts_of_ps_entry(&entry(5201, 5200, "claude", "/usr/bin/node /usr/lib/node_modules/@anthropic-ai/claude-code/cli.js"));
    assert_eq!(f.name, "claude", "comm without a slash is kept as the name (the npm claude runs under node)");
    assert!(f.is_claude());

    let f = facts_of_ps_entry(&entry(9000, 8999, "lonely", ""));
    assert_eq!(f, ProcessFacts { parent: 8999, name: "lonely".into(), args: vec![], exe_path: None });

    let table = facts_from_ps(&[entry(1, 0, "systemd", "/sbin/init"), entry(100, 1, "bash", "-bash")]);
    assert_eq!(table.len(), 2);
    assert_eq!(table[&100].parent, 1);
    assert_eq!(table[&1].exe_path.as_deref(), Some("/sbin/init"));
}

/// 12. 場所(契約15 (s5)): tmux の子孫 → tmux・常駐のホストの下(と自身)→ Background・`.app` の中(macOS)→ その app・どれでもない / 表に無い → Other。Linux と macOS の両方。
#[test]
fn ac94_17_remote_place_follows_contract_15_on_linux_and_macos() {
    let linux = facts_from_ps(&read_fixture("remote-output-linux.txt").ps);
    assert_eq!(remote_place_of(2401, &linux), Place::Tmux, "zsh under the tmux server (comm `tmux: server (/`)");
    assert_eq!(remote_place_of(2402, &linux), Place::Tmux);
    assert_eq!(remote_place_of(3101, &linux), Place::Background, "under `claude bg-pty-host`");
    assert_eq!(remote_place_of(3100, &linux), Place::Background, "the host itself");
    assert_eq!(remote_place_of(4201, &linux), Place::Other, "sshd → zsh → claude: no place");
    assert_eq!(remote_place_of(5201, &linux), Place::Other, "the npm claude under node, in a plain bash");
    assert_eq!(remote_place_of(3000, &linux), Place::Other, "the daemon under init");
    assert_eq!(remote_place_of(9999, &linux), Place::Other, "not in the table");

    let mac = facts_from_ps(&read_fixture("remote-output-macos.txt").ps);
    assert_eq!(remote_place_of(630, &mac), Place::Other, "sshd-session → zsh → claude");
    assert_eq!(remote_place_of(6600, &mac), Place::Tmux);
    assert_eq!(remote_place_of(7000, &mac), Place::Tmux, "a tmux started by its full path (comm cut to `/opt/homebrew/bi`)");
    assert_eq!(remote_place_of(18700, &mac), Place::App { name: "Claude".into() }, "under Claude Helper.app inside Claude.app: the outermost bundle");
    assert_eq!(remote_place_of(66150, &mac), Place::Background);
    assert_eq!(remote_place_of(77840, &mac), Place::Background, "`claude bg-spare` whose parent is gone");
    assert_eq!(remote_place_of(20061, &mac), Place::Other);
    assert_eq!(remote_place_of(1, &mac), Place::Other);

    // A table of one's own (the pure function needs no fixture).
    let small = facts_from_ps(&parse_ps(PS_SMALL));
    assert_eq!(remote_place_of(200, &small), Place::Other);
    assert_eq!(remote_place_of(300, &HashMap::new()), Place::Other);
}

/// 13. 読んだ結果 → 行: `ps` に無い pid は出ない・pid の無い行は Background・tty 無し・cwd は remote の home で `~`・並びは契約5・key はホスト付き。
#[test]
fn ac94_17_parse_remote_output_gives_sessions_rows_and_drops_dead_pids() {
    let linux = read_fixture("remote-output-linux.txt");
    assert_eq!(linux.sessions.len(), 7);
    assert_eq!(linux.ps.len(), 17);
    assert_eq!(linux.home.as_deref(), Some("/home/someone"));
    let rows = rows_of("build-server", &linux, &never_completed);
    let keys: Vec<&str> = rows.iter().map(|r| r.key.as_str()).collect();
    assert_eq!(
        keys,
        vec![
            "remote:build-server:pid:2401",   // waiting (permission)
            "remote:build-server:bg:queue",   // waiting (blocked, no pid)
            "remote:build-server:pid:3101",   // working
            "remote:build-server:pid:4201",   // working
            "remote:build-server:pid:2402",   // idle
            "remote:build-server:pid:5201",   // idle
        ],
        "waiting → working → idle; the dead pid 9999 is gone"
    );
    assert!(rows.iter().all(|r| r.pid != Some(9999)), "a pid not in ps is a dead pid");
    assert!(rows.iter().all(|r| r.changed_at_ms == NOW));
    assert!(rows.iter().all(|r| r.msg.is_none() && r.children.is_empty() && r.active_children == 0), "no OSC 7501 on a remote");
    assert!(rows.iter().all(|r| r.origin.tty().is_none()), "ps has no tty column");
    assert!(rows.iter().all(|r| r.kind == "claude"));

    let render = by_pid(&rows, 2401);
    assert_eq!(render.status, RowStatus::NeedsPermission);
    assert_eq!(render.origin, Origin::Tmux { tty: None, session: None });
    assert_eq!(render.name, "render-farm");
    assert_eq!(render.cwd.as_deref(), Some("~/projects/render-farm"), "shortened with the remote home");
    assert_eq!(render.session_id.as_deref(), Some("aaaaaaaa-1111-4111-8111-111111111111"));
    assert_eq!(render.started_at_ms, Some(1_796_328_000_000));
    assert_eq!(by_pid(&rows, 3101).origin, Origin::Background { tty: None });
    assert_eq!(by_pid(&rows, 3101).status, RowStatus::Working(None));
    assert_eq!(by_pid(&rows, 4201).origin, Origin::Other { tty: None });
    assert_eq!(by_pid(&rows, 5201).origin, Origin::Other { tty: None });
    let queue = by_key(&rows, "remote:build-server:bg:queue");
    assert_eq!(queue.pid, None);
    assert_eq!(queue.origin, Origin::Background { tty: None });
    assert_eq!(queue.status, RowStatus::NeedsYou(None), "background `blocked`");
    assert_eq!(queue.cwd.as_deref(), Some("~/jobs/queue"));

    // Grouping is the same function as This Mac's (契約5): tmux → Other → Background; the heading counts.
    let groups = group_by_place(rows.clone());
    let titles: Vec<&str> = groups.iter().map(|g| g.title.as_str()).collect();
    assert_eq!(titles, vec!["Other", "tmux", "Background"]);
    let counts: Vec<(usize, usize)> = groups.iter().map(|g| (g.rows.len(), g.waiting)).collect();
    assert_eq!(counts, vec![(2, 0), (2, 1), (2, 1)]);

    // macOS: the Claude app group, a done background row read / unread.
    let mac = read_fixture("remote-output-macos.txt");
    let rows = rows_of("mac-mini", &mac, &never_completed);
    assert_eq!(rows.len(), 5, "pid 5555 is not in ps");
    assert_eq!(by_pid(&rows, 18700).origin, Origin::App { name: "Claude".into(), tty: None });
    assert_eq!(by_pid(&rows, 18700).status, RowStatus::Working(None));
    assert_eq!(by_pid(&rows, 6600).origin, Origin::Tmux { tty: None, session: None });
    assert_eq!(by_pid(&rows, 6600).status, RowStatus::NeedsAnswer);
    assert_eq!(by_pid(&rows, 630).origin, Origin::Other { tty: None });
    assert_eq!(by_pid(&rows, 630).cwd.as_deref(), Some("~/ffn/works/product-vellis"));
    assert_eq!(by_pid(&rows, 66150).origin, Origin::Background { tty: None });
    let queue = by_key(&rows, "remote:mac-mini:bg:m6");
    assert_eq!(queue.status, RowStatus::Idle, "done and read → Idle");
    let unread = rows_of("mac-mini", &mac, &always_completed);
    assert_eq!(by_key(&unread, "remote:mac-mini:bg:m6").status, RowStatus::Done, "done and unread → Done");
    assert_eq!(rank(&RowStatus::Done), 2);

    // Without a remote home the cwd is left as it is.
    let no_home = remote_rows(&RemoteRowsInput { host: "h", sessions: &mac.sessions, ps: &mac.ps, completed_unread: &never_completed, home: None, now_ms: NOW });
    assert_eq!(by_pid(&no_home, 630).cwd.as_deref(), Some("/Users/someone/ffn/works/product-vellis"));

    // Keys.
    let session = |pid: Option<i32>, sid: Option<&str>, id: Option<&str>| ClaudeSession {
        id: id.map(str::to_string),
        session_id: sid.map(str::to_string),
        pid,
        ..ClaudeSession::default()
    };
    assert_eq!(remote_row_key("h", &session(Some(7), Some("s"), Some("i")), 0), "remote:h:pid:7");
    assert_eq!(remote_row_key("h", &session(None, Some("s"), Some("i")), 0), "remote:h:session:s");
    assert_eq!(remote_row_key("h", &session(None, None, Some("i")), 0), "remote:h:bg:i");
    assert_eq!(remote_row_key("h", &session(None, None, None), 3), "remote:h:bg:#3");
    assert_eq!(remote_row_key("user@host:2222", &session(Some(7), None, None), 0), "remote:user@host:2222:pid:7");
}

/// 14. 失敗の見分け: claude 無し・agents 無し(古い版)・0 でない終了・JSON が読めない・印の欠け・大きすぎる・行が多すぎる。
#[test]
fn ac94_17_failures_are_told_apart() {
    assert_eq!(REMOTE_OUTPUT_MAX_BYTES, 1024 * 1024);
    assert_eq!(REMOTE_MAX_SESSIONS, 256);
    let searched = "/usr/local/bin:/usr/bin:/bin:/home/x/.local/bin";

    let not_found = parse_remote_output(&remote_output("", searched, "/home/x", "", "", "-", "", PS_SMALL));
    assert_eq!(not_found, Err(RemoteFailure::ClaudeNotFound { searched: searched.into() }));

    let old = parse_remote_output(&remote_output("/home/x/.local/bin/claude", searched, "/home/x", "2.1.100 (Claude Code)", "", "1", "error: unknown command 'agents'\n(Did you mean agent?)", PS_SMALL));
    assert_eq!(old, Err(RemoteFailure::NoAgentsCommand { version: Some("2.1.100".into()) }));
    let old_no_version = parse_remote_output(&remote_output("/home/x/.local/bin/claude", searched, "/home/x", "", "", "1", "Error: Unknown Command 'agents'", PS_SMALL));
    assert_eq!(old_no_version, Err(RemoteFailure::NoAgentsCommand { version: None }), "case does not matter");

    let failed = parse_remote_output(&remote_output("/home/x/.local/bin/claude", searched, "/home/x", "2.1.337", "", "2", "\n\nboom: something else", PS_SMALL));
    assert_eq!(failed, Err(RemoteFailure::Failed { exit_code: Some(2), stderr_first_line: "boom: something else".into() }));
    let killed = parse_remote_output(&remote_output("/home/x/.local/bin/claude", searched, "/home/x", "", "", "-", "", PS_SMALL));
    assert_eq!(killed, Err(RemoteFailure::Failed { exit_code: None, stderr_first_line: String::new() }), "claude is there but agents did not end with a code");

    let bad_json = parse_remote_output(&remote_output("/home/x/.local/bin/claude", searched, "/home/x", "", "not json at all", "0", "", PS_SMALL));
    assert!(matches!(bad_json, Err(RemoteFailure::Unreadable(_))), "{bad_json:?}");
    let not_array = parse_remote_output(&remote_output("/home/x/.local/bin/claude", searched, "/home/x", "", "{\"a\": 1}", "0", "", PS_SMALL));
    assert!(matches!(not_array, Err(RemoteFailure::Unreadable(_))), "{not_array:?}");

    let ok_text = remote_output("/home/x/.local/bin/claude", searched, "/home/x", "", "[]", "0", "", PS_SMALL);
    let ok = parse_remote_output(&ok_text).unwrap();
    assert!(ok.sessions.is_empty());
    assert_eq!(ok.ps.len(), 3);

    for missing in [REMOTE_MARK_BEGIN, REMOTE_MARK_END, REMOTE_MARK_AGENTS_BEGIN, REMOTE_MARK_AGENTS_END, REMOTE_MARK_PS_BEGIN, REMOTE_MARK_PS_END, REMOTE_MARK_STDERR_BEGIN] {
        let broken = ok_text.replacen(missing, "__GONE__", 1);
        assert!(matches!(split_remote_output(&broken), Err(RemoteFailure::Unreadable(_))), "without {missing}: {:?}", split_remote_output(&broken));
    }
    assert!(matches!(split_remote_output(""), Err(RemoteFailure::Unreadable(_))));
    assert!(matches!(split_remote_output("just a banner\n"), Err(RemoteFailure::Unreadable(_))));

    // Size: the whole stdout over 1 MiB is thrown away whole; at the limit it is read.
    let padding = "x".repeat(REMOTE_OUTPUT_MAX_BYTES - ok_text.len());
    let at_limit = format!("{padding}{ok_text}");
    assert_eq!(at_limit.len(), REMOTE_OUTPUT_MAX_BYTES);
    assert!(parse_remote_output(&at_limit).is_ok(), "exactly the limit is fine (the banner before BEGIN is dropped)");
    let over = format!("{padding}x{ok_text}");
    assert!(matches!(parse_remote_output(&over), Err(RemoteFailure::Unreadable(_))));

    // Rows: more than 256 sessions is thrown away whole.
    let sessions = |n: usize| -> String {
        let items: Vec<String> = (0..n).map(|i| format!(r#"{{"id": "s{i}", "pid": {}, "cwd": "/home/x", "kind": "interactive", "status": "idle"}}"#, 100 + i)).collect();
        format!("[{}]", items.join(","))
    };
    let many = parse_remote_output(&remote_output("/home/x/.local/bin/claude", searched, "/home/x", "", &sessions(REMOTE_MAX_SESSIONS + 1), "0", "", PS_SMALL));
    assert!(matches!(many, Err(RemoteFailure::Unreadable(_))), "{:?}", many.map(|r| r.sessions.len()));
    let enough = parse_remote_output(&remote_output("/home/x/.local/bin/claude", searched, "/home/x", "", &sessions(REMOTE_MAX_SESSIONS), "0", "", PS_SMALL)).unwrap();
    assert_eq!(enough.sessions.len(), REMOTE_MAX_SESSIONS);
}

/// 15. 失敗の文言(英語・ホスト名入り)と段階(つながらない / 読めない)。要件5 の接続の失敗の読み替え。
#[test]
fn ac94_17_remote_failure_messages_and_phases() {
    let host = "mac-mini";
    let msg = |f: &RemoteFailure| remote_failure_message(host, f);
    assert_eq!(msg(&RemoteFailure::ConnectTimedOut), "Connection timed out.");
    assert_eq!(msg(&RemoteFailure::AuthFailed), "Authentication failed. Add your key to ssh-agent.");
    assert_eq!(msg(&RemoteFailure::HostKeyFailed), "Host key verification failed.");
    let unreachable = msg(&RemoteFailure::Unreachable("connection refused".into()));
    assert!(unreachable.starts_with("Could not connect") && unreachable.contains("connection refused"), "{unreachable}");
    let timed_out = msg(&RemoteFailure::TimedOut);
    assert!(timed_out.to_lowercase().contains("timed out") && timed_out.contains("15"), "{timed_out}");
    assert_eq!(msg(&RemoteFailure::ClaudeNotFound { searched: "/usr/bin:/bin".into() }), "Claude Code was not found on mac-mini. Searched: /usr/bin:/bin");
    assert_eq!(msg(&RemoteFailure::ClaudeNotFound { searched: String::new() }), "Claude Code was not found on mac-mini. Searched: (no PATH)");
    assert_eq!(
        msg(&RemoteFailure::NoAgentsCommand { version: Some("2.1.100".into()) }),
        "Claude Code 2.1.100 on mac-mini has no `claude agents`. Update Claude Code on that host."
    );
    assert_eq!(msg(&RemoteFailure::NoAgentsCommand { version: None }), "Claude Code on mac-mini has no `claude agents`. Update Claude Code on that host.");
    assert_eq!(
        msg(&RemoteFailure::Failed { exit_code: Some(2), stderr_first_line: "boom".into() }),
        "Could not read Claude Code sessions on mac-mini (exit code 2) boom"
    );
    let signal = msg(&RemoteFailure::Failed { exit_code: None, stderr_first_line: String::new() });
    assert!(signal.starts_with("Could not read Claude Code sessions on mac-mini") && signal.contains("signal"), "{signal}");
    assert_eq!(msg(&RemoteFailure::Unreadable("no PS marker".into())), "Could not read Claude Code sessions on mac-mini. no PS marker");
    for f in [
        RemoteFailure::ConnectTimedOut,
        RemoteFailure::AuthFailed,
        RemoteFailure::HostKeyFailed,
        RemoteFailure::Unreachable("x".into()),
        RemoteFailure::TimedOut,
        RemoteFailure::ClaudeNotFound { searched: String::new() },
        RemoteFailure::NoAgentsCommand { version: None },
        RemoteFailure::Failed { exit_code: Some(1), stderr_first_line: String::new() },
        RemoteFailure::Unreadable(String::new()),
    ] {
        assert!(msg(&f).is_ascii(), "English: {f:?}");
    }

    // Phases (s4): the connection failures and the 15 s cut-off are "Can't connect"; the rest "Can't read sessions". The reason is the message.
    for f in [RemoteFailure::ConnectTimedOut, RemoteFailure::AuthFailed, RemoteFailure::HostKeyFailed, RemoteFailure::Unreachable("x".into()), RemoteFailure::TimedOut] {
        assert_eq!(remote_phase_of(host, &f), RemotePhase::CantConnect { reason: msg(&f) }, "{f:?}");
    }
    for f in [
        RemoteFailure::ClaudeNotFound { searched: "/bin".into() },
        RemoteFailure::NoAgentsCommand { version: None },
        RemoteFailure::Failed { exit_code: Some(1), stderr_first_line: "e".into() },
        RemoteFailure::Unreadable("u".into()),
    ] {
        assert_eq!(remote_phase_of(host, &f), RemotePhase::CantRead { reason: msg(&f) }, "{f:?}");
    }

    // 要件5 の接続の失敗 → RemoteFailure.
    let timed = FsError::Io(std::io::Error::new(std::io::ErrorKind::TimedOut, "ssh: opening a connection to mac-mini did not finish within 15s"));
    assert_eq!(remote_failure_of_fs_error(&timed), RemoteFailure::ConnectTimedOut);
    assert_eq!(remote_failure_of_fs_error(&FsError::PermissionDenied("no key accepted by someone@mac-mini (1 encrypted IdentityFile skipped — load with `ssh-add`)".into())), RemoteFailure::AuthFailed);
    assert_eq!(remote_failure_of_fs_error(&FsError::PermissionDenied("ssh: Unknown key".into())), RemoteFailure::HostKeyFailed, "russh's UnknownKey = the known_hosts check said no");
    let refused = FsError::Io(std::io::Error::new(std::io::ErrorKind::ConnectionRefused, "Connection refused (os error 61)"));
    assert!(matches!(remote_failure_of_fs_error(&refused), RemoteFailure::Unreachable(ref d) if d.contains("refused")), "{:?}", remote_failure_of_fs_error(&refused));
    assert!(matches!(remote_failure_of_fs_error(&FsError::NotFound("ssh".into())), RemoteFailure::Unreachable(_)));
}

/// 16. 実機(sshd 無し): `REMOTE_COMMAND` を `/bin/sh -c` で動かす。一時の HOME の `.local/bin` に置いた偽の claude が見つかり、出力が読めてセッションと ps の表が取れる。
///     claude が無ければ ClaudeNotFound(探した PATH に /usr/bin と .local/bin)。`agents` を知らない版は NoAgentsCommand(版付き)。
#[test]
fn ac94_17_the_command_runs_under_sh_and_its_output_parses() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }
    let run = |home: &Path| -> String {
        let mut child = Command::new("/bin/sh")
            .arg("-c")
            .arg(REMOTE_COMMAND)
            .env_clear()
            .env("HOME", home)
            .env("ZDOTDIR", home)
            .env("SHELL", "/bin/sh")
            .env("PATH", "/usr/bin:/bin")
            .env("TERM", "dumb")
            .current_dir(home)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .expect("spawn /bin/sh");
        let mut stdout = child.stdout.take().unwrap();
        let reader = std::thread::spawn(move || {
            let mut buf = String::new();
            stdout.read_to_string(&mut buf).unwrap();
            buf
        });
        let deadline = Instant::now() + Duration::from_secs(30);
        loop {
            if child.try_wait().unwrap().is_some() {
                break;
            }
            assert!(Instant::now() < deadline, "the remote command must finish on its own");
            std::thread::sleep(Duration::from_millis(20));
        }
        reader.join().unwrap()
    };

    // (a) claude found in $HOME/.local/bin, agents answers the fixture.
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    let bin = home.join(".local/bin");
    std::fs::create_dir_all(&bin).unwrap();
    let agents_json = fixture("remote-agents-linux.json");
    let fixture_copy = home.join("agents.json");
    std::fs::write(&fixture_copy, &agents_json).unwrap();
    std::fs::write(
        bin.join("claude"),
        format!(
            "#!/bin/sh\nif [ \"$1\" = \"agents\" ] && [ \"$2\" = \"--json\" ]; then cat '{}'; exit 0; fi\nif [ \"$1\" = \"--version\" ]; then echo '2.1.337 (Claude Code)'; exit 0; fi\necho 'error: unknown command' >&2\nexit 1\n",
            fixture_copy.display()
        ),
    )
    .unwrap();
    make_executable(&bin.join("claude"));
    let stdout = run(home);
    let read = parse_remote_output(&stdout).unwrap_or_else(|e| panic!("{e:?}\n--- stdout ---\n{stdout}"));
    assert_eq!(read.sessions, parse_agents_json(&agents_json).unwrap(), "the fake claude's list comes through");
    assert_eq!(read.home.as_deref(), Some(home.to_str().unwrap()));
    let me = std::process::id() as i32;
    assert!(read.ps.iter().any(|e| e.pid == me), "this test's process is in the remote-style ps table: {} entries", read.ps.len());
    let split = split_remote_output(&stdout).unwrap();
    assert_eq!(split.claude.as_deref(), Some(bin.join("claude").to_str().unwrap()), "found through $HOME/.local/bin");
    assert!(split.searched.contains("/usr/bin"), "{}", split.searched);
    assert!(split.searched.contains(".local/bin"), "{}", split.searched);
    assert_eq!(split.exit_code, Some(0));
    assert_eq!(split.version, None, "the version is not asked when agents succeeds");

    // (b) no claude anywhere.
    let dir = tempfile::tempdir().unwrap();
    let stdout = run(dir.path());
    match parse_remote_output(&stdout) {
        Err(RemoteFailure::ClaudeNotFound { searched }) => {
            assert!(searched.contains("/usr/bin") && searched.contains(".local/bin"), "{searched}");
        }
        other => panic!("expected ClaudeNotFound: {other:?}\n--- stdout ---\n{stdout}"),
    }

    // (c) an old claude without `agents`.
    let dir = tempfile::tempdir().unwrap();
    let bin = dir.path().join(".local/bin");
    std::fs::create_dir_all(&bin).unwrap();
    std::fs::write(
        bin.join("claude"),
        "#!/bin/sh\nif [ \"$1\" = \"--version\" ]; then echo '2.1.100 (Claude Code)'; exit 0; fi\necho \"error: unknown command '$1'\" >&2\nexit 1\n",
    )
    .unwrap();
    make_executable(&bin.join("claude"));
    let stdout = run(dir.path());
    assert_eq!(parse_remote_output(&stdout), Err(RemoteFailure::NoAgentsCommand { version: Some("2.1.100".into()) }), "--- stdout ---\n{stdout}");
}

// ---------------------------------------------------------------------------
// AC-94-18 — 間隔(契約15 (s3))
// ---------------------------------------------------------------------------

/// 17. 窓が出ている間 10 秒・隠れている間 60 秒・文書の窓が無ければ止める・前が終わる前に始めない。上限は 15 秒。This Mac の 2 秒 / 5 秒は変わらない。
#[test]
fn ac94_18_remote_poll_decision_and_intervals() {
    assert_eq!(REMOTE_POLL_INTERVAL_SHOWN, Duration::from_secs(10));
    assert_eq!(REMOTE_POLL_INTERVAL_HIDDEN, Duration::from_secs(60));
    assert_eq!(REMOTE_RUN_TIMEOUT, Duration::from_secs(15));
    assert_eq!(vellis_lib::agents::POLL_INTERVAL_SHOWN, Duration::from_secs(2), "This Mac keeps its own pace");
    assert_eq!(vellis_lib::agents::POLL_INTERVAL_HIDDEN, Duration::from_secs(5));
    let ctx = |shown, docs, in_flight| RemotePollContext { agents_window_shown: shown, document_windows: docs, in_flight };
    assert_eq!(remote_poll_decision(&ctx(true, 1, false)), PollDecision::Run { interval: REMOTE_POLL_INTERVAL_SHOWN });
    assert_eq!(remote_poll_decision(&ctx(false, 1, false)), PollDecision::Run { interval: REMOTE_POLL_INTERVAL_HIDDEN });
    assert_eq!(remote_poll_decision(&ctx(false, 4, false)), PollDecision::Run { interval: REMOTE_POLL_INTERVAL_HIDDEN });
    assert_eq!(remote_poll_decision(&ctx(true, 0, false)), PollDecision::Stop, "no document window: stop (契約15)");
    assert_eq!(remote_poll_decision(&ctx(false, 0, false)), PollDecision::Stop);
    assert_eq!(remote_poll_decision(&ctx(true, 1, true)), PollDecision::Wait { interval: REMOTE_POLL_INTERVAL_SHOWN }, "the previous run of this host has not finished");
    assert_eq!(remote_poll_decision(&ctx(false, 1, true)), PollDecision::Wait { interval: REMOTE_POLL_INTERVAL_HIDDEN });
    assert_eq!(remote_poll_decision(&ctx(true, 0, true)), PollDecision::Stop, "stopping wins over waiting");
}

/// 18. 走査: リモートのポーラーは This Mac の `poll_loop` とは別(state.rs は ssh に触れない)。ホストごとに `remote_poll_decision` で回し、`REMOTE_RUN_TIMEOUT` で打ち切って TimedOut。
///     接続は要件5 の `ExecPool`(1 本を使い回す)で、`ssh` のコマンドは起こさない。
#[test]
fn ac94_18_remote_polling_is_per_host_and_does_not_block_this_mac() {
    let remote = code("agents/remote.rs");
    assert!(remote.contains("pub fn start_remote_pollers("), "agents::remote::start_remote_pollers exists");
    assert!(remote.contains("pub fn remote_hosts_changed("), "agents::remote::remote_hosts_changed exists");
    assert!(remote.contains("remote_poll_decision("), "each host's loop asks remote_poll_decision");
    assert!(remote.contains("REMOTE_RUN_TIMEOUT"), "the 15 s limit is the constant");
    assert!(remote.contains("RemoteFailure::TimedOut") || remote.contains("TimedOut =>") || remote.contains("TimedOut)"), "a run over the limit becomes TimedOut (→ Can't connect)");
    assert!(remote.contains("ExecPool"), "one connection per host, reused (fs::ssh::ExecPool)");
    assert!(!remote.contains("Command::new("), "the ssh command is never started; Vellis' own ssh is used (s2)");
    assert!(!remote.contains("read_to_string(") && !remote.contains("fs::read("), "remote.rs reads no file (settings.rs and fs::ssh_config do)");

    let state = code("agents/state.rs");
    let poll_loop = fn_body(&state, "poll_loop");
    for forbidden in ["remote", "ssh", "Exec", "REMOTE_"] {
        assert!(!poll_loop.contains(forbidden), "This Mac's poll_loop does not wait on a remote: {forbidden}");
    }
    let ssh = code("fs/ssh.rs");
    assert!(ssh.contains("pub struct ExecPool"), "fs::ssh::ExecPool");
    assert!(ssh.contains("channel_open_session()") && ssh.contains(".exec("), "an exec channel on the session");
    let lib = code("lib.rs");
    assert!(lib.contains("start_remote_pollers("), "lib.rs starts the remote pollers next to start_poller");
    assert!(lib.contains("start_poller("), "…and This Mac's poller is still started");
}

// ---------------------------------------------------------------------------
// AC-94-19 — マシンの一覧と状態(契約15 (s4)(s8))
// ---------------------------------------------------------------------------

/// 19. 1 台の状態: 足した直後は Connecting・行なし。取れたら Ok・行と時刻。失敗したら段階だけ変わり、最後に取れた行と時刻は残る。一度も取れていなければ行は無い。
#[test]
fn ac94_19_remote_machine_phases_keep_the_last_rows() {
    let mut m = RemoteMachine::new("mac-mini");
    assert_eq!(m.host, "mac-mini");
    assert_eq!(m.phase, RemotePhase::Connecting);
    assert!(m.rows.is_empty());
    assert_eq!(m.updated_at_ms, None);
    let group = remote_machine_group(&m);
    assert_eq!(group.name, "mac-mini");
    assert!(group.places.is_empty());
    assert_eq!(group.remote, Some(RemoteInfo { phase: RemotePhase::Connecting, stale: false, as_of_ms: None }));

    // Fails before ever reading: no rows, nothing stale, no time.
    m.apply_failure(RemotePhase::CantConnect { reason: "Connection timed out.".into() });
    assert!(m.rows.is_empty());
    assert_eq!(m.updated_at_ms, None);
    let group = remote_machine_group(&m);
    assert!(group.places.is_empty(), "never read: no rows to keep");
    assert_eq!(group.remote, Some(RemoteInfo { phase: RemotePhase::CantConnect { reason: "Connection timed out.".into() }, stale: false, as_of_ms: None }));

    // Reads: Ok, rows, time.
    let rows = vec![tmux_row("remote:mac-mini:pid:1", RowStatus::NeedsPermission), tmux_row("remote:mac-mini:pid:2", RowStatus::Idle)];
    m.apply_rows(rows.clone(), 1_000);
    assert_eq!(m.phase, RemotePhase::Ok);
    assert_eq!(m.rows, rows);
    assert_eq!(m.updated_at_ms, Some(1_000));
    let group = remote_machine_group(&m);
    assert_eq!(group.remote, Some(RemoteInfo { phase: RemotePhase::Ok, stale: false, as_of_ms: Some(1_000) }));
    assert_eq!(group.places, group_by_place(rows.clone()));
    assert_eq!(group.places[0].title, "tmux");
    assert_eq!((group.places[0].rows.len(), group.places[0].waiting), (2, 1));

    // Fails after reading: the rows and the time stay, the group is stale.
    m.apply_failure(RemotePhase::CantRead { reason: "Claude Code was not found on mac-mini. Searched: /bin".into() });
    assert_eq!(m.rows, rows, "the last good rows are kept");
    assert_eq!(m.updated_at_ms, Some(1_000), "as of the last read");
    let group = remote_machine_group(&m);
    assert_eq!(
        group.remote,
        Some(RemoteInfo { phase: RemotePhase::CantRead { reason: "Claude Code was not found on mac-mini. Searched: /bin".into() }, stale: true, as_of_ms: Some(1_000) })
    );
    assert_eq!(group.places.len(), 1, "shown faded, still there");

    // Reads again: back to Ok with the new rows (an empty list is a real, fresh list).
    m.apply_rows(vec![], 2_000);
    assert_eq!(m.phase, RemotePhase::Ok);
    assert!(m.rows.is_empty());
    assert_eq!(remote_machine_group(&m).remote, Some(RemoteInfo { phase: RemotePhase::Ok, stale: false, as_of_ms: Some(2_000) }));
}

/// 20. 一覧: This Mac が先頭(`remote` は None)、続いて設定の順。段階1 の `machines_of` はそのまま This Mac だけを返す。
#[test]
fn ac94_19_all_machines_of_puts_this_mac_first_then_the_setting_order() {
    assert_eq!(THIS_MAC, "This Mac");
    let local = vec![vellis_row("terminal:1", RowStatus::Working(None)), tmux_row("pid:500", RowStatus::Idle)];
    let mut nas = RemoteMachine::new("nas");
    nas.apply_rows(vec![plain_row("remote:nas:pid:9", Origin::Other { tty: None }, RowStatus::NeedsAnswer)], 10);
    let mut build = RemoteMachine::new("user@build-server:2222");
    build.apply_rows(vec![tmux_row("remote:user@build-server:2222:pid:3", RowStatus::Idle)], 20);
    build.apply_failure(RemotePhase::CantConnect { reason: "Connection timed out.".into() });
    let connecting = RemoteMachine::new("mac-mini");

    let machines = all_machines_of(local.clone(), &[nas.clone(), build.clone(), connecting.clone()]);
    let names: Vec<&str> = machines.iter().map(|m| m.name.as_str()).collect();
    assert_eq!(names, vec![THIS_MAC, "nas", "user@build-server:2222", "mac-mini"], "This Mac first, then the setting's order (not sorted)");
    assert_eq!(machines[0].remote, None, "This Mac is not a remote");
    assert_eq!(machines[0].places, group_by_place(local.clone()));
    assert_eq!(machines[0].places.iter().map(|p| p.title.as_str()).collect::<Vec<_>>(), vec!["Vellis", "tmux"]);
    assert_eq!(machines[1], remote_machine_group(&nas));
    assert_eq!(machines[2], remote_machine_group(&build));
    assert_eq!(machines[3], remote_machine_group(&connecting));
    assert!(machines[1..].iter().all(|m| m.remote.is_some()));
    assert!(machines[1..].iter().flat_map(|m| &m.places).all(|p| p.kind != PlaceKind::Vellis), "no Vellis group on a remote");

    // No remotes: the same as 段階1.
    assert_eq!(all_machines_of(local.clone(), &[]), machines_of(local.clone()));
    let only_mac = machines_of(vec![]);
    assert_eq!(only_mac.len(), 1);
    // 要件124 で整理(2026-12-21・期待を変えない整理): MachineGroup に窓の組の root(`window_roots`)の欄が増えた。窓の無い This Mac は空。
    assert_eq!(only_mac[0], MachineGroup { name: THIS_MAC.into(), places: vec![], remote: None, window_roots: vec![] });
    let with_empty_local = all_machines_of(vec![], &[connecting]);
    assert_eq!(with_empty_local.len(), 2, "This Mac is there even with no rows (AC-94-14)");

    let state = code("agents/state.rs");
    assert!(state.contains("all_machines_of("), "the snapshot's machines come from all_machines_of");
    assert!(state.contains("waiting_count_of_machines("), "…and the StatusBar's count from waiting_count_of_machines (s8)");
}

/// 21. 待ちの数(s8): 全マシンの ◆ を足す。つながらないマシンの古い(薄い)行は数えない。まだ取れていないマシンは 0。
#[test]
fn ac94_19_waiting_count_counts_every_machine_but_not_stale_rows() {
    let local = vec![vellis_row("terminal:1", RowStatus::NeedsPermission), tmux_row("pid:500", RowStatus::Working(None))];
    let mut ok = RemoteMachine::new("nas");
    ok.apply_rows(
        vec![
            tmux_row("remote:nas:pid:1", RowStatus::NeedsAnswer),
            plain_row("remote:nas:bg:q", Origin::Background { tty: None }, RowStatus::NeedsYou(Some("sandbox request".into()))),
            tmux_row("remote:nas:pid:2", RowStatus::Idle),
        ],
        1,
    );
    let mut down = RemoteMachine::new("build-server");
    down.apply_rows(vec![tmux_row("remote:build-server:pid:7", RowStatus::NeedsPermission)], 1);
    down.apply_failure(RemotePhase::CantConnect { reason: "Connection timed out.".into() });
    let mut unreadable = RemoteMachine::new("raspi");
    unreadable.apply_rows(vec![tmux_row("remote:raspi:pid:8", RowStatus::SignInRequired)], 1);
    unreadable.apply_failure(RemotePhase::CantRead { reason: "Claude Code was not found on raspi. Searched: /bin".into() });
    let connecting = RemoteMachine::new("mac-mini");

    let machines = all_machines_of(local.clone(), &[ok.clone(), down.clone(), unreadable.clone(), connecting]);
    assert_eq!(waiting_count_of_machines(&machines), 1 + 2, "This Mac 1 + nas 2; the stale rows of build-server and raspi do not count");
    assert_eq!(waiting_count_of_machines(&all_machines_of(local.clone(), &[])), 1);
    assert_eq!(waiting_count_of_machines(&all_machines_of(vec![], &[ok.clone()])), 2);
    assert_eq!(waiting_count_of_machines(&all_machines_of(vec![], &[down.clone()])), 0, "a machine that cannot be reached counts nothing");
    assert_eq!(waiting_count_of_machines(&[]), 0);
    // The faded rows are still shown (selectable, copyable), just not counted.
    let build = machines.iter().find(|m| m.name == "build-server").unwrap();
    assert_eq!(build.places.iter().map(|p| p.rows.len()).sum::<usize>(), 1);
    assert_eq!(build.places[0].waiting, 1, "the group's own number still says who waits there");
    assert!(build.remote.as_ref().unwrap().stale);
}

/// 22. 見出しの材料(文言の定数)と JSON の形(TS の写し `snapshot.ts` と同じ綴り): machines[].remote = null | { phase: { kind, reason? }, stale, as_of_ms }。
#[test]
fn ac94_19_heading_words_and_json_shape() {
    assert_eq!(SSH_BADGE, "ssh");
    assert_eq!(CONNECTING_NOTE, "Connecting…");
    assert_eq!(CANT_CONNECT_NOTE, "Can't connect");
    assert_eq!(CANT_READ_NOTE, "Can't read sessions");
    assert_eq!(MACHINES_LABEL, "Machines…");

    let mut down = RemoteMachine::new("build-server");
    down.apply_rows(vec![tmux_row("remote:build-server:pid:7", RowStatus::Working(None))], 123);
    down.apply_failure(RemotePhase::CantConnect { reason: "Connection timed out.".into() });
    let mut ok = RemoteMachine::new("nas");
    ok.apply_rows(vec![], 456);
    let mut unreadable = RemoteMachine::new("raspi");
    unreadable.apply_failure(RemotePhase::CantRead { reason: "Claude Code was not found on raspi. Searched: /bin".into() });
    let machines = all_machines_of(vec![], &[RemoteMachine::new("mac-mini"), down, ok, unreadable]);
    let json = serde_json::to_value(&machines).unwrap();
    let list = json.as_array().unwrap();
    assert_eq!(list.len(), 5);
    assert_eq!(list[0]["name"], "This Mac");
    assert_eq!(list[0]["remote"], serde_json::Value::Null);
    assert_eq!(list[0]["places"], serde_json::json!([]));
    assert_eq!(list[1]["name"], "mac-mini");
    assert_eq!(list[1]["remote"], serde_json::json!({ "phase": { "kind": "connecting" }, "stale": false, "as_of_ms": null }));
    assert_eq!(list[2]["name"], "build-server");
    assert_eq!(list[2]["remote"], serde_json::json!({ "phase": { "kind": "cant_connect", "reason": "Connection timed out." }, "stale": true, "as_of_ms": 123 }));
    assert_eq!(list[2]["places"][0]["title"], "tmux");
    assert_eq!(list[2]["places"][0]["rows"][0]["key"], "remote:build-server:pid:7");
    assert_eq!(list[3]["remote"], serde_json::json!({ "phase": { "kind": "ok" }, "stale": false, "as_of_ms": 456 }));
    assert_eq!(list[4]["remote"], serde_json::json!({ "phase": { "kind": "cant_read", "reason": "Claude Code was not found on raspi. Searched: /bin" }, "stale": false, "as_of_ms": null }));

    // Serialized names of the enums the frontend reads back.
    assert_eq!(serde_json::to_value(RemotePhase::Connecting).unwrap(), serde_json::json!({ "kind": "connecting" }));
    assert_eq!(serde_json::to_value(RemotePhase::Ok).unwrap(), serde_json::json!({ "kind": "ok" }));

    // The 段階1 rows keep their shape on a remote too (session kinds / statuses unchanged).
    let _ = (SessionKind::Interactive, SessionStatus::Busy, WaitingFor::PermissionPrompt, BackgroundState::Working);
    let _ = no_ws("");
}
