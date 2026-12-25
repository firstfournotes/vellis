//! 要件#74 第1段の受け入れテスト(docs/requirements/req-74.md)— Rust 層
//! (AC-74-24 フラグ・AC-74-40 Save の出し分けと門・AC-74-16 保存の照合・AC-74-23 依存と触らないもの=契約 14・20・21。
//!  契約19 の「第1段の作り」1・7・8・17・18)
//!
//! 純関数(`resolve_by_name`・`flags_map_for`・`require_any_with`・`content_hash`・`check_expected_hash`)には両側を渡して見る。
//! 入口(`menu::build` の判定・`save_document` の最初の文と照合の順)は**ソースをテキストとして読んで**判定する
//! (acceptance_req84.rs の `fn_body`・`first_statement` と同じ作り)。新しい公開の口を `use` するので、実装前は
//! このファイルはコンパイルできない=赤の理由は「未実装」(acceptance_req84.rs と同じ)。
//!
//! フロントの分(`EDITOR_FILE_FLAG`・ページの配線・package.json)は `src/lib/editor-flags.acceptance.test.ts`、
//! 面の分は `src/components/CodeEditor.wiring.test.ts`、文書モデルは `src/editor/*.acceptance.test.ts`。
//!
//! ## 確定契約(implementer はこれに従う=本テストが前提にする名前。推奨名は req-74.md のもの・無いものは test-writer が固定)
//!
//! ```ignore
//! // --- src-tauri/src/features/mod.rs
//! pub const EDITOR_FILE: &str = "editor_file";
//! // REGISTRY = &[ editor_inline(今のまま), ai_marks(今のまま),
//! //               FlagSpec { name: EDITOR_FILE, kind: Dev, default_dev: false /* 第1段の周回中。完了で true=(af) */,
//! //                          default_release: false, owner: "yutani", removal: "#820", description: "<英語 1 行>" } ]
//! /// どれかが真なら Ok。全部偽なら Err("<what> is not available in this version of Vellis")(文は `require` と同じ)。
//! pub fn require_any(names: &[&str], what: &str) -> Result<(), String>;
//! /// 純関数の版。`enabled` のどれかが真なら Ok。空でも Err。
//! pub fn require_any_with(enabled: &[bool], what: &str) -> Result<(), String>;
//!
//! // --- src-tauri/src/menu.rs(build の本文。Submenu の並びは今のまま・組んだ後に外す)
//! //   if !crate::features::is_enabled(crate::features::EDITOR_INLINE) && !crate::features::is_enabled(crate::features::EDITOR_FILE) {
//! //       file_menu.remove(&save_item)?; file_menu.remove(&save_sep)?;
//! //   }
//! //   if !crate::features::is_enabled(crate::features::EDITOR_INLINE) { edit_menu.remove(&edit_mode_item)?; }
//! //   (`crate::` の有無は問わない。`.remove(` は build に 3 つのまま=AC-84-4 の 10)
//!
//! // --- src-tauri/src/commands/document.rs
//! /// フロントの `contentHash`(src/lib/document-edit.ts)と同じ値: FNV-1a 32bit と djb2 32bit を UTF-16 の単位で回し、
//! /// `{UTF-16 の長さ(36 進)}-{fnv(36 進)}-{djb(36 進)}`(36 進は小文字)。
//! pub fn content_hash(content: &str) -> String;
//! /// 照合のエラーの接頭辞(フロントの `SAVE_CONFLICT_PREFIX` と同じ綴り)。
//! pub const SAVE_CONFLICT_PREFIX: &str = "The file was changed on disk";
//! /// 楽観ロックの純関数: `expected` が None なら Ok(従来どおり書く)。Some なら `content_hash(disk)` と比べ、違えば
//! /// Err(SAVE_CONFLICT_PREFIX で始まる文)。
//! pub fn check_expected_hash(disk: &str, expected: Option<&str>) -> Result<(), String>;
//! // save_document(uri, content, expected_hash: Option<String>, window, state):
//! //   最初の文= features::require_any(&[features::EDITOR_INLINE, features::EDITOR_FILE], "Saving")?;
//! //   `check_expected_hash(` を `store_for(`(写し)より前・`ensure_within_root(` より後に呼ぶ(root の外は従来どおり先に断る)。
//! //   引数を省いた呼び出し(今の編集の `saveDocument(uri, content)`)は従来どおり書く
//!
//! // --- src/lib/editor-flags.ts(フロントの正本は editor-flags.acceptance.test.ts)
//! export const EDITOR_FILE_FLAG = 'editor_file';
//! // --- src/editor/file-editor.ts
//! export const SAVE_CONFLICT_PREFIX = 'The file was changed on disk';
//! ```
//!
//! ## 判断の記録(test-writer 2026-11-16)
//! - `removal` は周回開始時に作った Issue #820 で固定した(req-74.md は「周回開始時に作る Issue」とだけ書く)
//! - `default_dev` は (af)=「第1段の周回中は偽・第1段の完了(人間ゲートの後)で真」。本テストは**周回中の値 `false`** を
//!   `EDITOR_FILE_DEFAULT_DEV` に置く。第1段の完了でこの定数を `true` に改める(要件側更新・同じコミットで AC-84-1 の 2 も見直す)
//! - AC-74-16 の「ファイルの byte も `.vellis/snapshots/` も変わらない・`.vellis-tmp` が残らない」は、`save_document` が
//!   Tauri の Window / State を取る command なので統合テストから呼べない。純関数 `check_expected_hash` と、本文の中で
//!   照合が写し(`store_for(`)と書き込みより前に来ること(ソース走査)で固定する。実機は人間ゲート 6
//! - `content_hash` の表は `src/editor/text-document.acceptance.test.ts` の `CONTENT_HASH_TABLE` と同じ値(2026-11-16 に
//!   フロントの `contentHash` で実測)
//!
//! ## 修正前に赤になる理由
//! - `features::EDITOR_FILE`・`require_any`・`require_any_with`・`commands::document::{content_hash, check_expected_hash,
//!   SAVE_CONFLICT_PREFIX}` が無いのでコンパイルできない(ファイル全体が赤)。依存・capability・tauri.conf.json の不変の
//!   ケースは実装前から緑(不変の固定)

use std::path::PathBuf;

use vellis_lib::annotation::sha256_hex;
use vellis_lib::commands::document::{check_expected_hash, content_hash, SAVE_CONFLICT_PREFIX};
// 要件74 第2段 2-5(2026-11-17 仮・契約21・AC-74-24 → AC-74-46): `editor_file`(#820)と `editor_inline`(#811)は REGISTRY から外れ、
// AC-74-24(フラグ)と AC-74-40(Save の出し分けと門)はこのファイルから外した。後継は acceptance_req74_removal.rs(AC-74-46)。
use vellis_lib::features::{require_any_with, require_with, AI_MARKS, DEVTOOLS_MENU, REGISTRY};

// ---------------------------------------------------------------------------
// 共通ヘルパ — acceptance_req84.rs と同じ流儀(コメント落とし・括弧の対応)
// ---------------------------------------------------------------------------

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

fn menu_rs_code() -> String {
    strip_line_comments(include_str!("../src/menu.rs"))
}

fn document_rs_code() -> String {
    strip_line_comments(include_str!("../src/commands/document.rs"))
}

fn lib_rs_code() -> String {
    strip_line_comments(include_str!("../src/lib.rs"))
}

fn fn_decl_start(code: &str, name: &str) -> Option<usize> {
    let marker = format!("fn {name}");
    let mut search = 0;
    while let Some(rel) = code[search..].find(&marker) {
        let at = search + rel;
        let after = code[at + marker.len()..].chars().next();
        if matches!(after, Some('(') | Some('<')) {
            return Some(at);
        }
        search = at + marker.len();
    }
    None
}

fn matching_close(code: &str, open: usize) -> usize {
    let bytes = code.as_bytes();
    let (inc, dec) = match bytes[open] {
        b'{' => (b'{', b'}'),
        b'(' => (b'(', b')'),
        b'[' => (b'[', b']'),
        other => panic!("not an opening bracket at {open}: {}", other as char),
    };
    let mut depth = 0usize;
    let mut in_str = false;
    let mut i = open;
    while i < bytes.len() {
        let c = bytes[i];
        if in_str {
            if c == b'\\' {
                i += 2;
                continue;
            }
            if c == b'"' {
                in_str = false;
            }
        } else if c == b'"' {
            in_str = true;
        } else if c == inc {
            depth += 1;
        } else if c == dec {
            depth -= 1;
            if depth == 0 {
                return i;
            }
        }
        i += 1;
    }
    panic!("unbalanced bracket starting at byte {open}");
}

/// 関数の本体(外側の括弧を除く)。無ければ panic(=赤)。
fn fn_body(code: &str, name: &str) -> String {
    let start = fn_decl_start(code, name)
        .unwrap_or_else(|| panic!("source must define `fn {name}(` (or `fn {name}<`)"));
    let params_open = code[start..].find('(').expect("fn must take parameters") + start;
    let params_close = matching_close(code, params_open);
    let open = code[params_close..].find('{').expect("fn must have a body") + params_close;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
}

/// 関数のシグネチャの引数部分(`(`…`)` の中身)。
fn fn_params(code: &str, name: &str) -> String {
    let start = fn_decl_start(code, name)
        .unwrap_or_else(|| panic!("source must define `fn {name}(`"));
    let params_open = code[start..].find('(').expect("fn must take parameters") + start;
    let params_close = matching_close(code, params_open);
    code[params_open + 1..params_close].to_string()
}

fn squash(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace()).collect()
}

fn has_cjk(s: &str) -> bool {
    s.chars().any(|c| {
        matches!(c as u32,
            0x3000..=0x303F | 0x3040..=0x309F | 0x30A0..=0x30FF | 0x4E00..=0x9FFF | 0xFF00..=0xFFEF)
    })
}

fn first_statement(code: &str, name: &str) -> String {
    let body = fn_body(code, name);
    let trimmed = body.trim_start();
    let end = trimmed.find(';').unwrap_or(trimmed.len());
    squash(&trimmed[..end])
}

/// `export const NAME = '…'` の文字列リテラルの中身(acceptance_req84.rs の写し)。
fn ts_string_const(src: &str, file: &str, name: &str) -> String {
    let marker = format!("export const {name}");
    let at = src
        .find(&marker)
        .unwrap_or_else(|| panic!("{file} must `{marker}`"));
    let rest = &src[at + marker.len()..];
    let eq = rest.find('=').expect("`=` after the const name");
    let after = rest[eq + 1..].trim_start();
    let quote = after.chars().next().expect("a quoted string");
    assert!(
        quote == '\'' || quote == '"' || quote == '`',
        "{name} must be a string literal, got {after:?}"
    );
    let body = &after[quote.len_utf8()..];
    let end = body.find(quote).expect("closing quote");
    body[..end].to_string()
}

/// `if <cond> { <block> }` の一覧(`else if` も拾う。`cond` は `if` から `{` の手前まで・`block` は括弧を含む)。
fn if_statements(body: &str) -> Vec<(String, String)> {
    let bytes = body.as_bytes();
    let mut out = Vec::new();
    let mut search = 0;
    while let Some(rel) = body[search..].find("if ") {
        let at = search + rel;
        let word_start = at == 0 || !(bytes[at - 1].is_ascii_alphanumeric() || bytes[at - 1] == b'_');
        search = at + 3;
        if !word_start {
            continue;
        }
        // 条件の終わり= 括弧の深さ 0 の最初の `{`。
        let mut depth = 0i32;
        let mut i = at + 3;
        let mut block_open = None;
        while i < bytes.len() {
            match bytes[i] {
                b'(' | b'[' => depth += 1,
                b')' | b']' => depth -= 1,
                b'{' if depth == 0 => {
                    block_open = Some(i);
                    break;
                }
                b';' if depth == 0 => break,
                _ => {}
            }
            i += 1;
        }
        let Some(open) = block_open else { continue };
        let close = matching_close(body, open);
        out.push((
            body[at + 3..open].trim().to_string(),
            body[open..=close].to_string(),
        ));
    }
    out
}

/// `generate_handler![ … ]` の 2 つの一覧(acceptance_req84.rs の写し)。
fn generate_handler_lists(code: &str) -> Vec<Vec<String>> {
    let mut out = Vec::new();
    let mut search = 0;
    while let Some(rel) = code[search..].find("generate_handler![") {
        let start = search + rel + "generate_handler!".len();
        let close = matching_close(code, start);
        let names = code[start + 1..close]
            .split(',')
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .map(|s| s.rsplit("::").next().unwrap_or(s).to_string())
            .collect();
        out.push(names);
        search = close;
    }
    out
}

// ---------------------------------------------------------------------------
// AC-74-24 → AC-74-46(撤去の後): REGISTRY は ai_marks だけ(詳細は acceptance_req74_removal.rs)
// ---------------------------------------------------------------------------

// Issue #810(2026-12-10 由谷承認=既存テストの書き換え): `devtools_menu` が `ai_marks` の後に入る(中身は acceptance_issue810.rs)。
#[test]
fn ac74_46_registry_holds_ai_marks_alone() {
    let names: Vec<&str> = REGISTRY.iter().map(|f| f.name).collect();
    assert_eq!(
        names,
        vec![AI_MARKS, DEVTOOLS_MENU],
        "REGISTRY = ai_marks (契約21・AC-74-46: the editing flags are removed) then devtools_menu (Issue #810)"
    );
}

/// `require_any_with` は純関数として残る(門には使わない)。
#[test]
fn ac74_40_require_any_with_is_or_of_the_flags() {
    assert_eq!(require_any_with(&[true, false], "Saving"), Ok(()));
    assert_eq!(require_any_with(&[false, false], "Saving"), require_with(false, "Saving"));
}

// ---------------------------------------------------------------------------
// AC-74-16 — 保存の照合(契約14・契約19-7)
// ---------------------------------------------------------------------------

/// `src/editor/text-document.acceptance.test.ts` の `CONTENT_HASH_TABLE` と同じ値。
fn content_hash_table() -> Vec<(&'static str, String, &'static str)> {
    vec![
        ("empty", String::new(), "0-ztntfp-45h"),
        ("ascii", "abc".to_string(), "3-7aigaz-3772q3"),
        ("japanese", "日本語のテキスト\n".to_string(), "9-mdn3tu-iq79uo"),
        ("surrogate", "a😀b".to_string(), "4-13waept-zlbdid"),
        ("crlf", "line one\r\nline two\r\n".to_string(), "k-1oi56o7-2or8vz"),
        ("bom", "\u{FEFF}bom".to_string(), "4-1nrhob8-29w4w2"),
        ("longx", "x".repeat(100_000), "255s-3s8zlx-vloc1x"),
    ]
}

/// 13. `content_hash` はフロントの `contentHash` と同じ値(空・ASCII・日本語・サロゲート対・CRLF・BOM・10 万字)。
#[test]
fn ac74_16_content_hash_matches_the_frontend_table() {
    for (name, input, expected) in content_hash_table() {
        assert_eq!(content_hash(&input), expected, "content_hash({name})");
    }
}

/// 14. `check_expected_hash`: None は Ok・一致は Ok・不一致は接頭辞つきの Err。
#[test]
fn ac74_16_check_expected_hash_table() {
    let disk = "line one\r\nline two\r\n";
    assert_eq!(check_expected_hash(disk, None), Ok(()), "no expected hash → write as before");
    assert_eq!(check_expected_hash(disk, Some(&content_hash(disk))), Ok(()));
    assert_eq!(check_expected_hash("", Some(&content_hash(""))), Ok(()));
    let err = check_expected_hash(disk, Some(&content_hash("line one\r\nline two\r\nline three\r\n")))
        .expect_err("different disk content → conflict");
    assert!(
        err.starts_with(SAVE_CONFLICT_PREFIX),
        "conflict error starts with the fixed prefix: {err}"
    );
    assert!(!has_cjk(&err));
    let err = check_expected_hash(disk, Some("not-a-hash")).expect_err("garbage expected → conflict");
    assert!(err.starts_with(SAVE_CONFLICT_PREFIX));
}

/// 15. 接頭辞はフロントの `SAVE_CONFLICT_PREFIX`(`src/editor/file-editor.ts`)と同じ綴り。
#[test]
fn ac74_16_conflict_prefix_matches_the_frontend() {
    assert_eq!(SAVE_CONFLICT_PREFIX, "The file was changed on disk");
    let ts = read_source_or_empty("../src/editor/file-editor.ts");
    assert!(!ts.is_empty(), "src/editor/file-editor.ts must exist");
    assert_eq!(
        ts_string_const(&ts, "src/editor/file-editor.ts", "SAVE_CONFLICT_PREFIX"),
        SAVE_CONFLICT_PREFIX
    );
}

/// 16. `save_document` は省略可能な `expected_hash: Option<String>` を取り、照合を root の確かめの後・写し(`store_for(`)の
///     前に置く。引数を省いた呼び出し(今の `saveDocument(uri, content)`)が通る形(Option)である。
#[test]
fn ac74_16_save_document_takes_expected_hash_and_checks_before_the_snapshot() {
    let code = document_rs_code();
    let params = squash(&fn_params(&code, "save_document"));
    assert!(
        params.contains("expected_hash:Option<String>"),
        "save_document must take `expected_hash: Option<String>` (invoke では expectedHash・省略可): {params}"
    );
    let body = fn_body(&code, "save_document");
    let check = body
        .find("check_expected_hash(")
        .expect("save_document must call check_expected_hash( (契約14)");
    let root = body
        .find("ensure_within_root(")
        .expect("save_document still checks the root with ensure_within_root(");
    let snapshot = body
        .find("store_for(")
        .expect("save_document still takes the pre-save snapshot through store_for(");
    let write = body
        .find("write_text_within_root(")
        .expect("save_document still writes through write_text_within_root(");
    assert!(root < check, "root containment is judged before the hash check (outside-root is refused as before)");
    assert!(check < snapshot, "the hash check comes before the snapshot: nothing is copied on a conflict");
    assert!(check < write, "the hash check comes before the write");
    let call_open = check + "check_expected_hash".len();
    let call_close = matching_close(&body, call_open);
    let call = squash(&body[check..=call_close]);
    assert!(call.contains("expected_hash"), "the check is given the argument: {call}");
    // 照合の失敗は `?` で呼び手へ返す(書かずに衝突として返す)。`check_expected_hash(…)?;` でも
    // `check_expected_hash(…).map_err(…)?;` でもよいが、同じ文の中で `?` が付くこと。
    let rest = &body[call_close + 1..];
    let stmt_end = rest.find(';').unwrap_or(rest.len());
    assert!(
        rest[..stmt_end].contains('?'),
        "check_expected_hash(…) must return the conflict with `?` in the same statement: …{}",
        &rest[..stmt_end]
    );
}

// ---------------------------------------------------------------------------
// AC-74-23 / 契約19-18 — 依存・capability・command の数・触らないもの(Rust 側)
// ---------------------------------------------------------------------------

/// 2026-11-16 の main の `[dependencies]`(31 名=AC-56-11 と同じ数え方)。
/// 要件76 で改めた(2026-12-01 由谷承認): 要件76 の `portable-pty` を足して 32 名(契約19・起案時判断 (g))。
/// 要件93 で改めた(2026-12-04 由谷承認): 要件93 の `security-framework` を足して 33 名(契約13 の 1・起案時判断 (n))。
const CARGO_DEPENDENCIES: [&str; 33] = [
    "async-trait",
    "bytes",
    "chrono",
    "clap",
    "dirs",
    "hidapi",
    "http",
    "libc",
    "mime_guess",
    "notify",
    "percent-encoding",
    "portable-pty",
    "regex",
    "reqwest",
    "russh",
    "russh-sftp",
    "security-framework",
    "serde",
    "serde_json",
    "sha2",
    "similar",
    "strsim",
    "tauri",
    "tauri-plugin-dialog",
    "tauri-plugin-opener",
    "tauri-plugin-webdriver",
    "tauri-plugin-window-state",
    "thiserror",
    "tokio",
    "toml",
    "tracing",
    "tracing-subscriber",
    "ulid",
];

fn cargo_dependency_names() -> Vec<String> {
    let toml = include_str!("../Cargo.toml");
    let mut names = Vec::new();
    let mut in_section = false;
    for line in toml.lines() {
        if line.starts_with('[') {
            in_section = line.trim() == "[dependencies]";
            continue;
        }
        if !in_section {
            continue;
        }
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        if let Some(eq) = trimmed.find('=') {
            let name = trimmed[..eq].trim();
            if name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
                names.push(name.to_string());
            }
        }
    }
    names.sort();
    names
}

/// 17. `Cargo.toml` の `[dependencies]` は無改変(契約20「Rust の依存は増やさない」)。
#[test]
fn ac74_23_cargo_dependencies_are_unchanged() {
    let mut expected: Vec<String> = CARGO_DEPENDENCIES.iter().map(|s| s.to_string()).collect();
    expected.sort();
    assert_eq!(cargo_dependency_names(), expected);
}

/// 18. `capabilities/default.json` と `tauri.conf.json` は無改変(SHA-256・2026-11-16 の main)。
///
/// 2026-11-21 要件側の更新:版上げ(0.7.0)で version は変わるので除く。
/// `tauri.conf.json` は JSON として読み、トップの `version` の欄だけを除いた正規の形
/// (`serde_json::to_string`・preserve_order で欄の並びはファイルのまま・空白なし)の SHA-256 を比べる。
/// 期待値は 2026-11-16 の main(a45dd887…=0.6.0)から `version` を除いた形。version 以外の欄が 1 つでも
/// 変われば(値・欄の追加/削除・並び)赤のまま。capabilities の側はファイルの byte のまま固定する。
#[test]
fn ac74_23_capabilities_and_tauri_conf_are_unchanged() {
    // 要件92 追補a で改めた(2026-12-01 由谷承認): タイトルバーの帯のドラッグに `core:window:allow-start-dragging` が要るので、
    // permissions の末尾("core:window:allow-destroy" の後ろ・同じ 4 空白の字下げ)にその 1 行だけを足した形の SHA
    // (要件92 追補a 契約11 の例外)。他は 2026-11-16 のまま。
    assert_eq!(
        sha256_hex(include_str!("../capabilities/default.json")),
        "96ff8778c74b7d256a9a7c11366a97c37b6b8eee68e8ae9842ada52a2ccf0342",
        "capabilities/default.json (契約20: capability は増やさない。要件92 追補a の 1 行だけ)"
    );
    let mut conf: serde_json::Value =
        serde_json::from_str(include_str!("../tauri.conf.json")).expect("tauri.conf.json is JSON");
    let top = conf.as_object_mut().expect("tauri.conf.json is a JSON object");
    // `remove` は preserve_order では swap_remove(最後の欄が前に来る)なので、並びを保つ shift_remove を使う
    top.shift_remove("version");
    let canonical = serde_json::to_string(&conf).expect("serialize tauri.conf.json");
    // 要件92 第2段で改めた(2026-11-30 由谷承認): OS のタブをやめ app.windows[0] の `tabbingIdentifier` を外した(要件92 契約17)。
    // 要件92 追補a で改めた(2026-12-01 由谷承認): タイトルバーを Overlay にするため app.windows[0] に
    // `"titleBarStyle": "Overlay", "hiddenTitle": true` を title / width / height の後ろにこの並びで足した(要件92 追補a 契約1)。
    // 期待値はその形(windows[0] 以外は 2026-11-16 のまま)。並びが違えば赤(acceptance_req92c.rs の ac92a_1 が並びも固定する)。
    assert_eq!(
        sha256_hex(&canonical),
        "75f34aee211f63f420f04e4da0286ed9ef1504eb1f11785902f0648be3724a9c",
        "tauri.conf.json without the top-level `version` (契約19-18; 要件92 追補a で titleBarStyle / hiddenTitle を足した形)"
    );
}

/// 19. `generate_handler!` の 2 つの一覧は 52 / 51(並びは AC-84-6 の 23 が固定)。
///     要件89(2026-11-26)で改めた(docs/requirements/req-89.md「要件側の更新」): Save As… の command `save_document_as` を足して
///     45/44 → 46/45。テスト名の数は要件74 当時のまま残す(名前は変えない)。
///     要件76 で改めた(2026-12-01 由谷承認): ターミナルの command 6 つを足して 46/45 → 52/51(契約19・AC-76-14)。
#[test]
fn ac74_23_generate_handler_lists_keep_45_and_44_commands() {
    let lists = generate_handler_lists(&lib_rs_code());
    assert_eq!(lists.len(), 2);
    // 要件92 第2段で改めた(2026-11-30 由谷承認): new_tab / set_tab_title を撤去し retain_documents を足した(要件92 契約17・AC-92-19)。46/45 → 45/44。
    // 要件76 で改めた(2026-12-01 由谷承認): ターミナルの command 6 つを足した(契約19・AC-76-14)。
    // 要件76 と要件92 のマージで改めた(2026-12-01): 45/44 + 6 → 51/50。
    // 要件76 段階1 の追補 #908 で改めた(2026-12-03): ターミナルへのファイルのドロップの command `terminal_dropped_paths` が 1 つ増えて 52/51。
    // 要件93 段階1 で改めた(2026-12-03 由谷承認・docs/requirements/req-93.md「要件側更新の承認(案)」2): Web のタブの command 13 個
    // (web_tab_*。一覧は acceptance_req93b.rs の WEB_TAB_COMMANDS)を足して 51/50 → 64/63。
    // main の取り込み(2026-12-04): 要件76 追補 #908 の `terminal_dropped_paths`(terminal_kill の直後)と要件93 段階1 の web_tab_* 13 個(その後ろ)の両方を足して 65 / 64。
    // 要件95 段階1 で改めた(2026-12-05 由谷承認・docs/requirements/req-95.md「要件側更新の承認」3): tmux の command 5 個(web_tab_local_file の直後)で 70 / 69。
    // reviewer P2(2026-12-05・承認 3 の範囲): `tmux_reveal` を足して 6 個 → 71 / 70。
    // 要件95 契約14(#934・2026-12-06): `tmux_rename_session` を足して 7 個 → 72 / 71。
    // 要件96 段階1(2026-12-06 要件側更新の承認 2): branches_* の 5 command を tmux_rename_session の直後に足して 77 / 76(中身の固定は acceptance_req96.rs)。
    // 要件94 で更新(2026-12-04 由谷承認): Agents の窓の command 7 つが増えて 51/50 + 7 → 58/57。
    // 要件94 段階2 で更新(2026-12-07 由谷承認): リモートのマシンの command 2 つが増えて 58/57 + 2 → 60/59。
    // main の取り込み(2026-12-07・由谷「最新のmainを取り込んでください」「末尾に並べる」): 要件94 の agents の 9 command(段階1 の 7 + 段階2 の 2)を branches_startup の直後に並べて 77 / 76 + 9 → 86 / 85。
    // 要件76 ステージ2 の main への取り込み(2026-12-10・由谷 OK のあと。main に合わせる): tmux_pane_path を要件94 の 9 command の後(一覧の末尾。webdriver 版は __test_list_windows の前)に足して 87 / 86。
    // 要件102 ステージ1 周回2 で改めた(2026-12-10 由谷承認 3): agent_panel_list・agent_panel_set_shown・agent_panel_open・agent_panel_new_session・claude_attach_open の 5 command を tmux_pane_path の直後(webdriver 版は __test_list_windows の前)に足して 92 / 91。
    // 要件103 で改めた(2026-12-10 由谷承認 2): agents_open_root・agents_root_windows・agent_root_pending の 3 command を claude_attach_open の直後(webdriver 版は __test_list_windows の前)に足して 95 / 94。
    // 要件107 で改めた(2026-12-12 由谷承認 R1): ssh の接続先を見る command `terminal_ssh_status` を両方の一覧の retain_documents の直後に 1 つ足して 97 / 96(並び・名前のほかの assert は変えない)。
    // 要件104 で改めた(2026-12-13・docs/requirements/req-104.md「要件側更新の承認」3): Usage の窓の command 3 つ(agents_open_usage・usage_limits・usage_report)を両方の一覧の agent_root_pending の直後に足して 100 / 99(並び・名前のほかの assert は変えない)。
    // 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1 (h)・契約3)。main への取り込み(2026-12-15)で要件104 に合わせた: 行を終わらせる command `agents_end_session` を両方の一覧の要件104 の 3 つ(… usage_report)の直後(webdriver 版は __test_list_windows の前)に 1 つ足して 101 / 100(並び・名前のほかの assert は変えない)。
    // 要件120 で改めた(2026-12-20・仕様の変更に合わせる。根拠= req-120.md 契約1・2・9): リモートのターミナルへの落とし込みの command 2 つ(terminal_send_drop・terminal_send_local_drop)を両方の一覧の terminal_ssh_status の直後に足して 103 / 102(並び・名前のほかの assert は変えない)。
    // 要件121 で改めた(2026-12-20・仕様の変更に合わせる。根拠= req-121.md 契約3・5・6): Explorer の送りの command 8 つ(explorer_upload_conflicts・begin・make_dir・file_start・chunk・file_end・abort・finish)を両方の一覧の terminal_send_local_drop の直後に足して 111 / 110(並び・名前のほかの assert は変えない)。
    // 要件124 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-124.md 契約3 の 5): Agents の窓の Show Window の command `agents_show_root_window` を両方の一覧の agents_end_session の直後(webdriver 版は __test_list_windows の前)に 1 つ足して 102 / 101(並び・名前のほかの assert は変えない)。
    // 取り込み(2026-12-22): main(要件120・121)の固定に要件124 の agents_show_root_window の 1 本を合わせる。
    // 要件125 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-125.md 契約3 の 1): Agents の窓の New Window の command `agents_new_window` を両方の一覧の agents_show_root_window の直後(webdriver 版は __test_list_windows の前)に 1 つ足して 103 / 102。
    // 取り込み(2026-12-22): main(要件120・121・124)の固定に要件125 の agents_new_window の 1 本を合わせる。
    // 要件129 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-129.md 契約2 の 5): リモートのフォルダの一覧の command `list_remote_folders` を両方の一覧の list_dir の直後に 1 つ足して 104 / 103(並び・名前のほかの assert は変えない)。
    // 取り込み(2026-12-22): main(要件120・121・124・125)の固定に要件129 の list_remote_folders の 1 本を合わせる。
    // 要件130 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-130.md 契約3 の 1): メニューの一覧を返す command(keyboard_shortcuts)が get_theme の直後に入り 115 / 114。
    assert_eq!(lists[0].len(), 115, "webdriver list (51, 要件76 + 要件92; + 13 web_tab commands, 要件93 段階1) + terminal_dropped_paths (#908) + 7 tmux commands (要件95) + 9 agents commands (要件94) + tmux_pane_path (要件76 ステージ2) + 5 agent panel commands (要件102) + 3 agent root commands (要件103) + 3 usage commands (要件104) + agents_end_session (要件110) + 2 remote drop commands (要件120) + 8 explorer upload commands (要件121) + keyboard_shortcuts (要件130)");
    assert_eq!(lists[1].len(), 114, "default list (50, 要件76 + 要件92; + 13 web_tab commands, 要件93 段階1) + terminal_dropped_paths (#908) + 7 tmux commands (要件95) + 9 agents commands (要件94) + tmux_pane_path (要件76 ステージ2) + 5 agent panel commands (要件102) + 3 agent root commands (要件103) + 3 usage commands (要件104) + agents_end_session (要件110) + 2 remote drop commands (要件120) + 8 explorer upload commands (要件121) + keyboard_shortcuts (要件130)");
    assert!(lists[0].contains(&"save_document".to_string()));
    assert!(lists[1].contains(&"save_document".to_string()));
}
