//! 要件94 段階1(Agents の窓)の受け入れテスト — 触らないもの(契約12・AC-94-12)と依存の集合(AC-94-13)。
//! docs/requirements/req-94.md 契約12・13。走査が禁じる文字列は docs/requirements/req-94-interfaces.md §5。
//!
//! 判定するもの:
//! - AC-94-12: 本要件で足したコード(`src-tauri/src/agents/**`・`commands/agents.rs`・`commands/gate.rs`)が、`~/.claude` の中身(projects / sessions /
//!   settings / credentials)・`.codex`・OAuth の usage・Anthropic の API・キーチェーンに触れる文字列を含まない。ネットワークに出ない(reqwest・TcpStream)。
//!   子プロセスは `claude agents --json`(と login shell の PATH)の実行だけ。受けた値の検査(`sanitize`)。英語の文言だけ(CJK を含まない)
//! - AC-94-13: `Cargo.toml` の依存の集合(`[dependencies]`・macOS の target・`[dev-dependencies]`・`[build-dependencies]`)と `package.json` の
//!   `dependencies` / `devDependencies` の集合が周回の開始時点(2026-12-04)のまま
//!
//! ## 赤の源
//! `src-tauri/src/agents/` が無いと AC-12 の走査が「対象のファイルが無い」で赤になる(集合の検査は最初から緑=変わらないことの固定)。
//! `vellis_lib::agents::usage::sanitize` が無いのでコンパイルでも赤。
//!
//! ## 判断の記録(test-writer 2026-12-04)
//! - 禁じる文字列は「`.claude`(ドット付き)全体」にして projects / sessions / settings / credentials をまとめて含める。実行ファイルの名前 `claude`(ドット無し)は許す
//! - TS / Svelte 側の同じ走査は src/lib/agents/agents-window.acceptance.test.ts に置く(言語ごとにコメントの剥がし方が違う)

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use vellis_lib::agents::usage::{sanitize, AgentStatusReport, RateWindow, MAX_TEXT_LEN};

const CARGO_TOML: &str = include_str!("../Cargo.toml");
const PACKAGE_JSON: &str = include_str!("../../package.json");

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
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

/// 本要件で足した Rust のファイル(相対パスとコメントを剥がした中身)。
fn agents_sources() -> Vec<(String, String)> {
    fn walk(dir: &Path, base: &Path, out: &mut Vec<(String, String)>) {
        let Ok(entries) = std::fs::read_dir(dir) else { return };
        let mut paths: Vec<_> = entries.map(|e| e.unwrap().path()).collect();
        paths.sort();
        for path in paths {
            if path.is_dir() {
                walk(&path, base, out);
            } else if path.extension().is_some_and(|e| e == "rs") {
                let rel = path.strip_prefix(base).unwrap().to_string_lossy().replace('\\', "/");
                out.push((rel, strip_line_comments(&std::fs::read_to_string(&path).unwrap())));
            }
        }
    }
    let base = manifest_dir().join("src");
    let mut out = Vec::new();
    walk(&base.join("agents"), &base, &mut out);
    for extra in ["commands/agents.rs", "commands/gate.rs"] {
        if let Ok(src) = std::fs::read_to_string(base.join(extra)) {
            out.push((extra.to_string(), strip_line_comments(&src)));
        }
    }
    out
}

fn string_literals(code: &str) -> Vec<String> {
    let mut out = Vec::new();
    let bytes = code.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'"' && (i == 0 || bytes[i - 1] != b'\\') {
            let mut j = i + 1;
            while j < bytes.len() && !(bytes[j] == b'"' && bytes[j - 1] != b'\\') {
                j += 1;
            }
            if j < bytes.len() {
                out.push(code[i + 1..j].to_string());
            }
            i = j + 1;
        } else {
            i += 1;
        }
    }
    out
}

fn is_cjk(c: char) -> bool {
    matches!(c as u32, 0x3040..=0x30FF | 0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xFF00..=0xFFEF)
}

// ---------------------------------------------------------------------------
// AC-94-12 — 触らないもの
// ---------------------------------------------------------------------------

/// 1. 対象のファイルがある(無ければ走査にならない)。
#[test]
fn ac94_12_the_agents_sources_exist() {
    let sources = agents_sources();
    let names: BTreeSet<&str> = sources.iter().map(|(rel, _)| rel.as_str()).collect();
    for required in [
        "agents/mod.rs",
        "agents/program_status.rs",
        "agents/claude_cli.rs",
        "agents/process.rs",
        "agents/table.rs",
        "agents/poll.rs",
        "agents/usage.rs",
        "agents/relay.rs",
        "agents/window.rs",
        "agents/window_state.rs",
        "commands/agents.rs",
        "commands/gate.rs",
    ] {
        assert!(names.contains(required), "src-tauri/src/{required} must exist (interfaces §0); found {names:?}");
    }
}

/// 2. `~/.claude` の中身・`.codex`・OAuth・API・キーチェーンに触れる文字列が無い(コメントの外)。
#[test]
fn ac94_12_no_forbidden_strings_in_the_agents_code() {
    const FORBIDDEN: &[&str] = &[
        ".claude",
        ".codex",
        ".credentials",
        "oauth",
        "api.anthropic.com",
        "SecItemCopyMatching",
        "find-generic-password",
        "Security.framework",
        "keychain",
        "Keychain",
    ];
    let sources = agents_sources();
    assert!(!sources.is_empty());
    for (rel, code) in &sources {
        for needle in FORBIDDEN {
            // 要件104 で改めた(2026-12-13・docs/requirements/req-104.md 追補a の A8=要件94 契約12 の改め): 記録の数字を読む agents/usage_log.rs だけは
            // `~/.claude/projects/**/*.jsonl` と `~/.codex/sessions/**/*.jsonl` を名指してよい(読むのは数字だけ・書かない。中身の固定は acceptance_req104_window.rs)。
            // ほかの禁止の文字列(資格情報・OAuth・API・キーチェーン)は usage_log.rs でも今までどおり。
            // 要件104 ステージ2 で改めた(2026-12-14・追補a の A7): リモートのマシンで同じ記録の数字を集計する決まった形のコマンドを持つ
            // agents/usage_remote.rs も名指してよい(リモートの `$HOME/.claude/projects`・`$HOME/.codex/sessions` だけ。中身の固定は
            // acceptance_req104_remote_command.rs・acceptance_req104_remote_wiring.rs)。
            let usage_log_may_name =
                (rel == "agents/usage_log.rs" || rel == "agents/usage_remote.rs") && (*needle == ".claude" || *needle == ".codex");
            if usage_log_may_name {
                continue;
            }
            // 要件122 で改めた(2026-12-21・区分=仕様の変更に合わせる。根拠=要件122 契約1・起案時判断 (a)=要件94 契約12 の改め): サブエージェントの
            // `meta.json` の決まった項目と jsonl の更新時刻を読む agents/subagents.rs は `~/.claude/projects` を名指してよい(`.claude` だけ。`.codex` と
            // ほかの禁止の文字列は今までどおり。中身の固定は acceptance_req122.rs)。前の期待= usage_log.rs・usage_remote.rs だけ。
            if rel == "agents/subagents.rs" && *needle == ".claude" {
                continue;
            }
            // 要件122 ステージ2 で改めた(2026-12-21・区分=仕様の変更に合わせる。根拠=要件122 契約10・AC-122-11): ssh のリモートで同じ meta.json を
            // 読む決まった形のコマンドを持つ agents/subagents_remote.rs も `.claude`(リモートの `$HOME/.claude/projects` だけ)を名指してよい
            // (`.codex` とほかの禁止の文字列は今までどおり。中身の固定は acceptance_req122_stage2.rs)。前の期待= subagents.rs までだけ。
            if rel == "agents/subagents_remote.rs" && *needle == ".claude" {
                continue;
            }
            assert!(!code.contains(needle), "{rel}: must not contain {needle:?} (契約12)");
        }
    }
}

/// 3. ネットワークに出ない・ファイルを読まない(`claude agents --json` の子プロセスだけ)。
#[test]
fn ac94_12_no_network_and_no_reading_of_claude_code_files() {
    let sources = agents_sources();
    for (rel, code) in &sources {
        for needle in ["reqwest", "TcpStream", "TcpListener", "http://", "https://"] {
            assert!(!code.contains(needle), "{rel}: no network: {needle:?}");
        }
        let may_spawn = rel == "agents/claude_cli.rs" || rel == "agents/relay.rs";
        if !may_spawn {
            assert!(!code.contains("Command::new("), "{rel}: only claude_cli.rs (claude agents --json / login shell PATH) and relay.rs (the wrapped command) start processes");
        }
        // 要件104 で改めた(2026-12-13・追補a の A8): 記録の数字を読む agents/usage_log.rs も読む(読むのは projects / sessions の *.jsonl の数字だけ)。
        // 要件122 で改めた(2026-12-21・区分=仕様の変更に合わせる。根拠=要件122 契約1・(a)): サブエージェントの meta.json を読む agents/subagents.rs も
        // 読む(読むのは `agent-*.meta.json` だけ。jsonl を開かないことは acceptance_req122.rs が数える)。前の期待= window_state.rs・usage_log.rs だけ。
        let may_read_files = rel == "agents/window_state.rs" || rel == "agents/usage_log.rs" || rel == "agents/subagents.rs";
        if !may_read_files {
            assert!(!code.contains("read_to_string(") && !code.contains("fs::read("), "{rel}: only window_state.rs (agents-window.json), usage_log.rs (the numbers of the session records, 要件104 A8) and subagents.rs (the subagents' meta.json, 要件122) read a file");
        }
    }
    let cli = sources.iter().find(|(rel, _)| rel == "agents/claude_cli.rs").map(|(_, c)| c.as_str()).unwrap_or_default();
    assert!(!cli.contains("home_dir("), "claude_cli.rs never looks into the home folder");
    assert!(!cli.contains("--all"), "sessions of other users are not asked for (契約2)");
}

/// 4. 受けた値の検査(契約12): % は 0〜100 以外・NaN → None、cost は負・NaN → None、文字列は長すぎ・制御文字入り → None。良い値はそのまま。
#[test]
fn ac94_12_sanitize_rejects_out_of_range_and_unsafe_values() {
    assert_eq!(MAX_TEXT_LEN, 200);
    let good = AgentStatusReport {
        session_id: Some("6ee1d7c9-6034-4180-8db9-0701bff08131".into()),
        model: Some("Haiku 5.5".into()),
        context_used_percentage: Some(6.4),
        cost_usd: Some(0.0421),
        five_hour: Some(RateWindow { used_percentage: Some(100.0), resets_at: Some(1_796_335_200) }),
        seven_day: Some(RateWindow { used_percentage: Some(0.0), resets_at: None }),
    };
    assert_eq!(sanitize(good.clone()), good, "values in range pass unchanged");

    let bad = AgentStatusReport {
        session_id: Some("a".repeat(MAX_TEXT_LEN + 1)),
        model: Some("Haiku\u{1b}[31m 5.5".into()),
        context_used_percentage: Some(101.0),
        cost_usd: Some(-1.0),
        five_hour: Some(RateWindow { used_percentage: Some(f64::NAN), resets_at: Some(1) }),
        seven_day: Some(RateWindow { used_percentage: Some(-0.1), resets_at: Some(2) }),
    };
    let clean = sanitize(bad);
    assert_eq!(clean.session_id, None, "too long");
    assert_eq!(clean.model, None, "control characters");
    assert_eq!(clean.context_used_percentage, None, "over 100");
    assert_eq!(clean.cost_usd, None, "negative");
    assert_eq!(clean.five_hour, Some(RateWindow { used_percentage: None, resets_at: Some(1) }), "NaN percentage dropped, resets_at kept");
    assert_eq!(clean.seven_day, Some(RateWindow { used_percentage: None, resets_at: Some(2) }), "negative percentage dropped");

    let exactly_max = AgentStatusReport { model: Some("x".repeat(MAX_TEXT_LEN)), cost_usd: Some(f64::NAN), ..Default::default() };
    let clean = sanitize(exactly_max);
    assert_eq!(clean.model.as_deref().map(str::len), Some(MAX_TEXT_LEN), "exactly the limit is fine");
    assert_eq!(clean.cost_usd, None, "NaN cost");
    let multibyte = AgentStatusReport { model: Some("ü".repeat(MAX_TEXT_LEN)), ..Default::default() };
    assert!(sanitize(multibyte).model.is_some(), "the limit counts characters, not bytes");
}

/// 5. 文言は英語(要件35): agents のコードの文字列に CJK が無い。
#[test]
fn ac94_12_agents_strings_are_english() {
    for (rel, code) in agents_sources() {
        for literal in string_literals(&code) {
            assert!(!literal.chars().any(is_cjk), "{rel}: string literal contains CJK: {literal:?}");
        }
    }
}

// ---------------------------------------------------------------------------
// AC-94-13 — 依存の集合は変わらない
// ---------------------------------------------------------------------------

fn cargo_section_body(header: &str) -> &'static str {
    let marker = format!("\n{header}\n");
    let start = CARGO_TOML.find(&marker).unwrap_or_else(|| panic!("Cargo.toml must have section {header}")) + marker.len();
    let body = &CARGO_TOML[start..];
    let end = body
        .lines()
        .scan(0usize, |acc, l| {
            let at = *acc;
            *acc += l.len() + 1;
            Some((at, l))
        })
        .find(|(_, l)| l.starts_with('['))
        .map(|(at, _)| at)
        .unwrap_or(body.len());
    &body[..end]
}

fn cargo_section_keys(header: &str) -> BTreeSet<String> {
    cargo_section_body(header)
        .lines()
        .filter_map(|l| {
            let l = l.trim_start();
            if l.starts_with('#') {
                return None;
            }
            let (key, _) = l.split_once('=')?;
            let key = key.trim().trim_matches('"');
            (!key.is_empty() && !key.contains(' ')).then(|| key.to_string())
        })
        .collect()
}

fn set(items: &[&str]) -> BTreeSet<String> {
    items.iter().map(|s| s.to_string()).collect()
}

/// 周回の開始時点(2026-12-04)の `[dependencies]`(acceptance_req66.rs の集合 + regex + portable-pty)。
const DEPENDENCIES_AT_REQ94: &[&str] = &[
    "tauri",
    "tauri-plugin-opener",
    // main の取り込み(2026-12-07・由谷承認): main の要件93 段階1b が Cargo.toml の [dependencies] に足した `security-framework = "3"`(Web のタブのログインをキーチェーンに置く)を期待の集合に足す。要件94 は依存を足していない。
    "security-framework",
    "serde",
    "serde_json",
    "clap",
    "thiserror",
    "tokio",
    "async-trait",
    "notify",
    "libc",
    "tracing",
    "tracing-subscriber",
    "mime_guess",
    "http",
    "percent-encoding",
    "tauri-plugin-dialog",
    "reqwest",
    "russh",
    "russh-sftp",
    "bytes",
    "dirs",
    "ulid",
    "chrono",
    "strsim",
    "sha2",
    "similar",
    "hidapi",
    "toml",
    "regex",
    "portable-pty",
    "tauri-plugin-webdriver",
    "tauri-plugin-window-state",
];

/// 6. `Cargo.toml` の 4 つの節の集合が変わらない(base64 の解釈は TS が `atob` で・プロセスの親は libc の sysctl で=新しいクレート無し)。
#[test]
fn ac94_13_cargo_dependency_sets_are_unchanged() {
    assert_eq!(cargo_section_keys("[dependencies]"), set(DEPENDENCIES_AT_REQ94));
    assert_eq!(
        cargo_section_keys("[target.'cfg(target_os = \"macos\")'.dependencies]"),
        set(&["objc2", "objc2-app-kit", "objc2-foundation"])
    );
    assert_eq!(cargo_section_keys("[dev-dependencies]"), set(&["tempfile", "tauri", "muda"]));
    assert_eq!(cargo_section_keys("[build-dependencies]"), set(&["tauri-build", "chrono"]));
    let tokio = cargo_section_body("[dependencies]").lines().find(|l| l.trim_start().starts_with("tokio")).unwrap();
    for feature in ["\"net\"", "\"io-util\"", "\"time\"", "\"rt\""] {
        assert!(tokio.contains(feature), "the relay uses tokio's existing features: {tokio}");
    }
}

/// 7. `package.json` の `dependencies` / `devDependencies` の集合が変わらない(xterm.js の OSC の受け口は `@xterm/xterm` の `parser` で足りる)。
#[test]
fn ac94_13_package_json_dependency_sets_are_unchanged() {
    let json: serde_json::Value = serde_json::from_str(PACKAGE_JSON).expect("package.json is JSON");
    let keys = |section: &str| -> BTreeSet<String> {
        json[section].as_object().unwrap_or_else(|| panic!("{section}")).keys().cloned().collect()
    };
    assert_eq!(
        keys("dependencies"),
        set(&[
            "@codemirror/commands",
            "@codemirror/language",
            "@codemirror/language-data",
            "@codemirror/state",
            "@codemirror/view",
            "@lezer/highlight",
            "@shikijs/rehype",
            "@tauri-apps/api",
            "@tauri-apps/plugin-dialog",
            "@tauri-apps/plugin-opener",
            "@xterm/addon-fit",
            "@xterm/addon-search",
            "@xterm/addon-unicode11",
            "@xterm/addon-webgl",
            "@xterm/xterm",
            "mdast-util-to-markdown",
            "mdast-util-to-string",
            "mermaid",
            "prosemirror-commands",
            "prosemirror-dropcursor",
            "prosemirror-gapcursor",
            "prosemirror-history",
            "prosemirror-inputrules",
            "prosemirror-keymap",
            "prosemirror-model",
            "prosemirror-schema-list",
            "prosemirror-state",
            "prosemirror-tables",
            "prosemirror-transform",
            "prosemirror-view",
            "rehype-parse",
            "rehype-raw",
            "rehype-sanitize",
            "rehype-stringify",
            "remark-gfm",
            "remark-parse",
            "remark-rehype",
            "three",
            "unified",
            "unist-util-visit",
        ])
    );
    assert_eq!(
        keys("devDependencies"),
        set(&[
            "@sveltejs/adapter-static",
            "@sveltejs/kit",
            "@sveltejs/vite-plugin-svelte",
            "@tauri-apps/cli",
            "@testing-library/svelte",
            "@testing-library/user-event",
            "@types/hast",
            "@types/mdast",
            "@types/node",
            "@types/three",
            "@wdio/cli",
            "@wdio/globals",
            "@wdio/local-runner",
            "@wdio/mocha-framework",
            "@wdio/spec-reporter",
            "expect-webdriverio",
            "happy-dom",
            "jsdom",
            "shiki",
            "svelte",
            "svelte-check",
            "tsx",
            "typescript",
            "vite",
            "vitest",
            "webdriverio",
        ])
    );
}
