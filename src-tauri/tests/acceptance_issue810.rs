//! Issue #810 — 配布版でも View ▸ Toggle Developer Tools が出ている。
//!
//! 決まった作り(由谷承認 2026-12-10): 新しい機能の旗 `devtools_menu`(kind=dev)で、View ▸ Toggle Developer Tools と
//! その上の区切り線を手元の dev ビルド(channel=dev・dev-features あり)だけに出す。開発版(channel=preview)と配布版(release)には
//! 出さない(要件87 の契約どおり=preview は release と同じ機能の組)。
//!
//! ## 対応する受け入れ(Issue #810 の決まった作り)
//! 1. `features::DEVTOOLS_MENU == "devtools_menu"`。REGISTRY の 2 本目(ai_marks の後): kind=Dev・default_dev=true・
//!    default_release=false・owner=yutani・removal=#810・description は英語 1 行
//! 2. 解決の表: Dev+compiled だけ真。Dev で dev-features なし(VELLIS_FLAGS に名前があっても)は偽。Release・Preview はどの組でも偽。
//!    release / preview の flags の payload に `devtools_menu` のキーが無い
//! 3. `menu::devtools_item_shown(channel, compiled)` は 2 の表と一致する(Dev+compiled だけ真)
//! 4. `menu::build` は View を今の 23 項目の字面のまま作り、その直後に build の外の補助関数
//!    `hide_devtools_items_unless_enabled` に `view_sep` と `toggle_devtools` を渡す。補助関数は `is_enabled(`・`DEVTOOLS_MENU`・
//!    `.remove(` で外す。build の本文に `.remove(`・`is_enabled(` は無い
//! 5. `handle_toggle_devtools_click` の最初の文は `devtools_menu` が偽なら return(メニューの event・ショートカットとも効かない)
//! 6. release.yml の Release-channel smoke と dev-release.yml の漏れの検査の名前の一覧に `devtools_menu` がある
//!
//! ## 確定契約(implementer はこれに従う)
//! ```text
//! // src-tauri/src/features/mod.rs
//! pub const DEVTOOLS_MENU: &str = "devtools_menu";
//! // REGISTRY = &[ FlagSpec { name: AI_MARKS, … }, FlagSpec { name: DEVTOOLS_MENU, kind: FlagKind::Dev, default_dev: true,
//! //               default_release: false, owner: "yutani", removal: "#810", description: "<English, one line>" } ]
//! // src-tauri/src/menu.rs
//! pub fn devtools_item_shown(channel: Channel, dev_features_compiled: bool) -> bool;
//! //   = features::resolve_by_name(DEVTOOLS_MENU, channel, dev_features_compiled, &[], false)
//! // fn hide_devtools_items_unless_enabled(…view_menu…, …view_sep…, …toggle_devtools…) — build の外。
//! //   本文に is_enabled( と DEVTOOLS_MENU と .remove( (字面は 1 つ=2 項目をループで外す)
//! // build: let view_menu = Submenu::with_items(app, "View", true, &[… &view_sep, &toggle_devtools])?; の直後
//! //   (Menu::with_items( より前)に hide_devtools_items_unless_enabled(… &view_menu …, … &view_sep …, … &toggle_devtools …) を呼ぶ
//! // handle_toggle_devtools_click: 最初の文 = if !crate::features::is_enabled(crate::features::DEVTOOLS_MENU) { return; }
//! // .github/workflows/release.yml (Release-channel smoke) と dev-release.yml (Preview-channel check) の LEAKED の行:
//! //   ['ai_marks', 'devtools_menu'].filter((name) => name in flags)
//! ```
//!
//! ## 修正前に赤になる理由
//! - `features::DEVTOOLS_MENU` と `menu::devtools_item_shown` が無い(コンパイルできない)。REGISTRY に `devtools_menu` が無い。
//!   build の後に補助関数の呼び出しが無く、`handle_toggle_devtools_click` に門が無く、2 つの workflow の名前の一覧に `devtools_menu` が無い
//!
//! ## 入れなかった確かめ
//! - `tauri::test::mock_app()` で View の Submenu を実際に作って外す確かめは、macOS の `cargo test` のスレッド(主スレッドでない)で
//!   muda が「`muda::MenuChild` can only be created on the main thread」で panic するため入れない(2026-12-10 試しで確認)。
//!   実際のメニューの見え方は、ソース走査(4)と純粋な関数(3)で押さえる

use std::path::PathBuf;

use vellis_lib::channel::Channel;
use vellis_lib::features::{
    current_channel, flags_map_for, is_enabled, resolve_by_name, FlagKind, AI_MARKS, DEVTOOLS_MENU, DEV_FEATURES_COMPILED,
    REGISTRY,
};
use vellis_lib::menu::devtools_item_shown;

const ALL_CHANNELS: [Channel; 3] = [Channel::Dev, Channel::Preview, Channel::Release];

// ---------------------------------------------------------------------------
// ソース走査の補助(acceptance_req74_removal.rs と同じ書き方)
// ---------------------------------------------------------------------------

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}
fn read_source(rel: &str) -> String {
    let path = manifest_dir().join(rel);
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{} must be readable: {e}", path.display()))
}
fn strip_line_comments(src: &str) -> String {
    src.lines()
        .map(|line| {
            if let Some(at) = line.find("//") {
                if line[..at].matches('"').count() % 2 == 0 && !line[..at].contains("http") {
                    return &line[..at];
                }
            }
            line
        })
        .collect::<Vec<_>>()
        .join("\n")
}
fn menu_rs_code() -> String {
    strip_line_comments(&read_source("src/menu.rs"))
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
fn fn_body(code: &str, name: &str) -> String {
    let start = fn_decl_start(code, name).unwrap_or_else(|| panic!("source must define `fn {name}(`"));
    let params_open = code[start..].find('(').expect("fn must take parameters") + start;
    let params_close = matching_close(code, params_open);
    let open = code[params_close..].find('{').expect("fn must have a body") + params_close;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
}
fn first_statement(code: &str, name: &str) -> String {
    let body = fn_body(code, name);
    let end = body.find(';').map(|i| i + 1).unwrap_or(body.len());
    body[..end].split_whitespace().collect::<Vec<_>>().join(" ")
}
fn squash(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace()).collect()
}

/// build の本文の中の View の `Submenu::with_items(` の呼び出し: (呼び出しの始まり, 閉じ括弧, 項目のスライスの束縛名)。
fn view_menu_call(body: &str) -> (usize, usize, Vec<String>) {
    let label = body.find("\"View\"").expect("build creates the View submenu (\"View\")");
    let call = body[..label].rfind("Submenu::with_items(").expect("View is a Submenu::with_items(");
    let open = call + "Submenu::with_items".len();
    let close = matching_close(body, open);
    assert!(label < close, "\"View\" is an argument of the Submenu::with_items( call");
    let slice_open = body[label..close].find("&[").expect("View takes a slice of items") + label + 1;
    let slice_close = matching_close(body, slice_open);
    let idents = body[slice_open + 1..slice_close]
        .split(',')
        .map(|s| s.trim().trim_start_matches('&').trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    (call, close, idents)
}

/// workflow の `- name: <step>` の節(次の `      - name: ` まで)。
fn workflow_step(yml: &str, step: &str) -> String {
    let marker = format!("- name: {step}");
    let start = yml.find(&marker).unwrap_or_else(|| panic!("the workflow keeps the `{step}` step"));
    let rest = &yml[start..];
    let end = rest[marker.len()..].find("\n      - name: ").map(|i| i + marker.len()).unwrap_or(rest.len());
    rest[..end].to_string()
}
fn is_comment_or_echo(line: &str) -> bool {
    let t = line.trim_start();
    t.starts_with('#') || t.starts_with("echo")
}

// ---------------------------------------------------------------------------
// 1. 旗の名前とレジストリの行
// ---------------------------------------------------------------------------

/// 1. `DEVTOOLS_MENU == "devtools_menu"`。REGISTRY の 2 本目(ai_marks の後)で、kind=Dev・dev 既定は真・release 既定は偽・
///    removal は #810・owner と description は空でない(description は英語 1 行)。
#[test]
fn issue810_1_devtools_menu_is_a_dev_flag_registered_after_ai_marks() {
    assert_eq!(DEVTOOLS_MENU, "devtools_menu");
    let names: Vec<&str> = REGISTRY.iter().map(|f| f.name).collect();
    assert_eq!(names, vec![AI_MARKS, DEVTOOLS_MENU], "devtools_menu is the second row, after ai_marks");
    let spec = REGISTRY.iter().find(|f| f.name == DEVTOOLS_MENU).expect("devtools_menu is registered");
    assert_eq!(spec.kind, FlagKind::Dev, "devtools_menu is kind=dev (structurally excluded from shipped builds)");
    assert!(spec.default_dev, "devtools_menu is on by default in a local dev build");
    assert!(!spec.default_release, "devtools_menu is off on release");
    assert_eq!(spec.removal, "#810", "removal points at Issue #810");
    assert!(!spec.owner.trim().is_empty(), "owner must not be empty");
    assert!(!spec.description.trim().is_empty(), "description must not be empty");
    assert!(!spec.description.contains('\n'), "description is one line");
    assert!(spec.description.is_ascii(), "description is English: {:?}", spec.description);
}

// ---------------------------------------------------------------------------
// 2. 解決の表(resolve_by_name・flags_map_for・is_enabled)
// ---------------------------------------------------------------------------

/// 2. 手元の dev ビルド(channel=dev・dev-features あり)では、VELLIS_FLAGS の有無にかかわらず真(ops の停止は kind=dev に効かない)。
#[test]
fn issue810_2_on_in_a_local_dev_build_with_dev_features() {
    let none: &[&str] = &[];
    for listed in [none, &[DEVTOOLS_MENU][..]] {
        for killed in [false, true] {
            assert!(
                resolve_by_name(DEVTOOLS_MENU, Channel::Dev, true, listed, killed),
                "Dev + dev-features compiled → on (listed={listed:?}, killed={killed})"
            );
        }
    }
}

/// 3. channel=dev でも dev-features が無ければ偽(VELLIS_FLAGS に名前があっても=外側の hard-AND)。
#[test]
fn issue810_2_off_on_the_dev_channel_without_dev_features_even_when_listed() {
    let none: &[&str] = &[];
    for listed in [none, &[DEVTOOLS_MENU][..], &[AI_MARKS, DEVTOOLS_MENU][..]] {
        for killed in [false, true] {
            assert!(
                !resolve_by_name(DEVTOOLS_MENU, Channel::Dev, false, listed, killed),
                "Dev without dev-features → off (listed={listed:?}, killed={killed})"
            );
        }
    }
}

/// 4. 開発版(preview)と配布版(release)では、dev-features・VELLIS_FLAGS・ops の停止のどの組でも偽。
#[test]
fn issue810_2_off_on_preview_and_release_in_every_combination() {
    let none: &[&str] = &[];
    for channel in [Channel::Preview, Channel::Release] {
        for compiled in [false, true] {
            for listed in [none, &[DEVTOOLS_MENU][..], &[AI_MARKS, DEVTOOLS_MENU][..]] {
                for killed in [false, true] {
                    assert!(
                        !resolve_by_name(DEVTOOLS_MENU, channel, compiled, listed, killed),
                        "{channel:?}: devtools_menu is off (compiled={compiled}, listed={listed:?}, killed={killed})"
                    );
                }
            }
        }
    }
}

/// 5. release / preview の flags の payload(--print-build-info・get_build_info)に `devtools_menu` のキーが無い。
///    dev では出て、値は dev-features の有無のとおり。
#[test]
fn issue810_2_flags_payload_omits_devtools_menu_on_preview_and_release() {
    let none: &[&str] = &[];
    for channel in [Channel::Preview, Channel::Release] {
        for compiled in [false, true] {
            for listed in [none, &[DEVTOOLS_MENU][..]] {
                let map = flags_map_for(channel, compiled, listed);
                assert!(
                    !map.contains_key(DEVTOOLS_MENU),
                    "{channel:?}: the payload must not carry devtools_menu (compiled={compiled}, listed={listed:?}): {map:?}"
                );
            }
        }
    }
    assert_eq!(flags_map_for(Channel::Dev, true, &[]).get(DEVTOOLS_MENU), Some(&true), "dev + dev-features: devtools_menu = true");
    assert_eq!(flags_map_for(Channel::Dev, false, &[]).get(DEVTOOLS_MENU), Some(&false), "dev without dev-features: devtools_menu = false");
}

/// 6. 今のビルドの `is_enabled(DEVTOOLS_MENU)` は表のとおり(cargo test は dev チャンネル=dev-features の有無で決まる)。
#[test]
fn issue810_2_runtime_is_enabled_follows_the_table() {
    let expected = current_channel() == Channel::Dev && DEV_FEATURES_COMPILED;
    assert_eq!(is_enabled(DEVTOOLS_MENU), expected, "is_enabled(devtools_menu) == (dev channel && DEV_FEATURES_COMPILED)");
}

// ---------------------------------------------------------------------------
// 3. menu::devtools_item_shown(メニューに出すかの純粋な関数)
// ---------------------------------------------------------------------------

/// 7. `devtools_item_shown(channel, compiled)` は `resolve_by_name(DEVTOOLS_MENU, channel, compiled, &[], false)` と一致し、
///    Dev + dev-features だけ真(開発版・配布版では出さない)。
#[test]
fn issue810_3_devtools_item_shown_only_in_a_local_dev_build() {
    for channel in ALL_CHANNELS {
        for compiled in [false, true] {
            let shown = devtools_item_shown(channel, compiled);
            assert_eq!(
                shown,
                resolve_by_name(DEVTOOLS_MENU, channel, compiled, &[], false),
                "devtools_item_shown agrees with the flag ({channel:?}, compiled={compiled})"
            );
            assert_eq!(
                shown,
                channel == Channel::Dev && compiled,
                "Toggle Developer Tools is shown only in a local dev build ({channel:?}, compiled={compiled})"
            );
        }
    }
}

// ---------------------------------------------------------------------------
// 4. menu.rs の組み立て(ソース走査)
// ---------------------------------------------------------------------------

/// 8. View の字面は今の 23 項目のまま(最後の 2 つが `view_sep`・`toggle_devtools`)。build の本文に `.remove(`・`is_enabled(` が無い。
#[test]
fn issue810_4_build_keeps_the_view_slice_and_reads_no_flag() {
    let code = menu_rs_code();
    let body = fn_body(&code, "build");
    let (_, _, idents) = view_menu_call(&body);
    assert_eq!(idents.len(), 23, "View keeps its 23 items in the source: {idents:?}");
    assert_eq!(&idents[21..], ["view_sep", "toggle_devtools"], "View still ends with the separator and Toggle Developer Tools: {idents:?}");
    assert!(!body.contains(".remove("), "build removes nothing itself (the helper does): {body}");
    assert!(!body.contains("is_enabled("), "build reads no flag itself (the helper does): {body}");
}

/// 9. build は View を作った直後(`Menu::with_items(` より前)に `hide_devtools_items_unless_enabled` を呼び、
///    View・`view_sep`・`toggle_devtools` を渡す。
#[test]
fn issue810_4_build_calls_the_helper_right_after_creating_view() {
    let code = menu_rs_code();
    let body = fn_body(&code, "build");
    let (_, view_close, _) = view_menu_call(&body);
    let marker = "hide_devtools_items_unless_enabled(";
    assert_eq!(body.matches(marker).count(), 1, "build calls hide_devtools_items_unless_enabled once: {body}");
    let at = body.find(marker).unwrap();
    assert!(at > view_close, "the helper is called after View is created");
    let bar = body
        .match_indices("Menu::with_items(")
        .map(|(i, _)| i)
        .find(|&i| !body[..i].ends_with("Sub"))
        .expect("build still creates the menu bar with Menu::with_items(");
    assert!(at < bar, "the helper is called right after View, before the menu bar is assembled");
    let open = at + marker.len() - 1;
    let close = matching_close(&body, open);
    let args = squash(&body[open + 1..close]);
    for binding in ["view_menu", "view_sep", "toggle_devtools"] {
        assert!(args.contains(binding), "the helper is given {binding}: ({args})");
    }
}

/// 10. 補助関数は build の外にあり、本文で `DEVTOOLS_MENU` の `is_enabled(` を見て、`.remove(`(字面は 1 つ=2 項目をループで外す)で外す。
#[test]
fn issue810_4_helper_reads_devtools_menu_and_removes_the_items() {
    let code = menu_rs_code();
    let helper = fn_body(&code, "hide_devtools_items_unless_enabled");
    assert!(helper.contains("is_enabled("), "the helper reads the flag with is_enabled(: {helper}");
    assert!(helper.contains("DEVTOOLS_MENU"), "the helper reads DEVTOOLS_MENU: {helper}");
    assert_eq!(helper.matches(".remove(").count(), 1, "the helper removes the two items in a loop with one .remove(: {helper}");
    let build = fn_body(&code, "build");
    assert!(!build.contains("fn hide_devtools_items_unless_enabled"), "the helper is defined outside build");
}

// ---------------------------------------------------------------------------
// 5. handle_toggle_devtools_click の門
// ---------------------------------------------------------------------------

/// 11. `handle_toggle_devtools_click` の最初の文は、`devtools_menu` が偽なら return する門(メニューの event もショートカットも効かない)。
#[test]
fn issue810_5_toggle_devtools_handler_returns_first_when_the_flag_is_off() {
    let code = menu_rs_code();
    let first = first_statement(&code, "handle_toggle_devtools_click");
    assert!(first.starts_with("if "), "the first statement is the flag gate: `{first}`");
    assert!(first.contains("is_enabled(") && first.contains("DEVTOOLS_MENU"), "the gate reads DEVTOOLS_MENU with is_enabled(: `{first}`");
    let cond_end = first.find('{').unwrap_or_else(|| panic!("the gate has a block: `{first}`"));
    let cond = squash(&first[..cond_end]);
    assert!(cond.contains("!crate::features::is_enabled(") || cond.contains("!is_enabled(") || cond.contains("!features::is_enabled(") || cond.contains("==false"),
        "the gate returns when the flag is OFF: `{first}`");
    assert!(first[cond_end..].contains("return"), "the gate returns: `{first}`");
}

// ---------------------------------------------------------------------------
// 6. CI の漏れの検査
// ---------------------------------------------------------------------------

/// 12. release.yml の Release-channel smoke: `--print-build-info` の flags を見る行(コメント・echo でない)に `devtools_menu` がある。
#[test]
fn issue810_6_release_smoke_checks_devtools_menu() {
    let step = workflow_step(&read_source("../.github/workflows/release.yml"), "Release-channel smoke");
    let check: Vec<&str> = step
        .lines()
        .filter(|l| !is_comment_or_echo(l) && l.contains("--print-build-info") && l.contains("flags"))
        .collect();
    assert!(!check.is_empty(), "the smoke still reads --print-build-info's flags: {step}");
    assert!(
        check.iter().any(|l| l.contains("'ai_marks'") && l.contains("'devtools_menu'")),
        "the smoke's name list holds 'ai_marks' and 'devtools_menu': {check:?}"
    );
}

/// 13. dev-release.yml の Preview-channel check: `--print-build-info` の出力($INFO)の flags を見る漏れの検査の行に `devtools_menu` がある。
#[test]
fn issue810_6_dev_release_leak_check_names_devtools_menu() {
    let step = workflow_step(&read_source("../.github/workflows/dev-release.yml"), "Preview-channel check");
    assert!(step.contains("--print-build-info"), "the check still reads --print-build-info: {step}");
    let check: Vec<&str> = step
        .lines()
        .filter(|l| !is_comment_or_echo(l) && l.contains("flags") && l.contains("'ai_marks'"))
        .collect();
    assert!(!check.is_empty(), "the check keeps the leak line over flags: {step}");
    assert!(
        check.iter().all(|l| l.contains("'devtools_menu'")),
        "the leak check's name list holds 'devtools_menu': {check:?}"
    );
    assert!(step.contains("$LEAKED") && step.contains("exit 1"), "a leak still fails the build: {step}");
}

// ---------------------------------------------------------------------------
// 7. 2 周目: webview を作るときに devtools を旗で決める(押す道=Command + Option + I も旗が偽なら効かない)
//
// 実機の確かめ(2026-12-10)で、配布版でも本物の Command + Option + I で Web インスペクタが開いた。tauri の `devtools` 機能で
// wry が全 webview に inspectable を付け、WKWebView 自身がそのキーを受けるため。直し=webview を作るどの道でも
// `devtools` を `is_enabled(DEVTOOLS_MENU)` で決める:
//   - lib.rs: generate_context!() の結果の windows(設定から自動で作られる窓)の `devtools` に旗の値を入れてから build/run
//   - `WebviewWindowBuilder::new(`・`WebviewBuilder::new(` の文に `.devtools(crate::features::is_enabled(crate::features::DEVTOOLS_MENU))`
//   - self_check の `WebviewWindowBuilder::from_config(` は、同じ関数で `config.devtools` に旗の値を入れるか builder に `.devtools(` を付ける
// ---------------------------------------------------------------------------

/// 文字列・文字・生文字列の字面を飛ばした次の位置(字面でなければ None)。
fn skip_literal(bytes: &[u8], i: usize) -> Option<usize> {
    let c = bytes[i];
    if c == b'"' {
        let mut j = i + 1;
        while j < bytes.len() {
            match bytes[j] {
                b'\\' => j += 2,
                b'"' => return Some(j + 1),
                _ => j += 1,
            }
        }
        return Some(bytes.len());
    }
    if c == b'r' && (i == 0 || !(bytes[i - 1].is_ascii_alphanumeric() || bytes[i - 1] == b'_')) {
        let mut j = i + 1;
        let mut hashes = 0;
        while j < bytes.len() && bytes[j] == b'#' {
            hashes += 1;
            j += 1;
        }
        if j < bytes.len() && bytes[j] == b'"' && (hashes > 0 || j == i + 1) {
            let mut close = vec![b'"'];
            close.extend(std::iter::repeat(b'#').take(hashes));
            let mut k = j + 1;
            while k + close.len() <= bytes.len() {
                if bytes[k..k + close.len()] == close[..] {
                    return Some(k + close.len());
                }
                k += 1;
            }
            return Some(bytes.len());
        }
        return None;
    }
    if c == b'\'' {
        if i + 1 < bytes.len() && bytes[i + 1] == b'\\' {
            let mut j = i + 2;
            while j < bytes.len() && bytes[j] != b'\'' {
                j += 1;
            }
            return Some(j + 1);
        }
        if i + 2 < bytes.len() && bytes[i + 2] == b'\'' {
            return Some(i + 3);
        }
    }
    None
}

/// `open` の括弧に対応する閉じ括弧(字面の中は数えない)。
fn close_of(code: &str, open: usize) -> Option<usize> {
    let bytes = code.as_bytes();
    let mut depth = 0i32;
    let mut i = open;
    while i < bytes.len() {
        if let Some(next) = skip_literal(bytes, i) {
            i = next;
            continue;
        }
        match bytes[i] {
            b'(' | b'[' | b'{' => depth += 1,
            b')' | b']' | b'}' => {
                depth -= 1;
                if depth == 0 {
                    return Some(i);
                }
            }
            _ => {}
        }
        i += 1;
    }
    None
}

/// `[start, end)` を深さ 0 の `;` で文に分ける(外の `}` に当たったら、そこも文の切れ目にする)。(文の始まり, 文の終わり) の一覧。
fn statements(code: &str, start: usize, end: usize) -> Vec<(usize, usize)> {
    let bytes = code.as_bytes();
    let mut out = Vec::new();
    let mut depth = 0i32;
    let mut from = start;
    let mut i = start;
    while i < end {
        if let Some(next) = skip_literal(bytes, i) {
            i = next;
            continue;
        }
        match bytes[i] {
            b'(' | b'[' | b'{' => depth += 1,
            b')' | b']' => depth -= 1,
            b'}' => {
                if depth == 0 {
                    out.push((from, i));
                    from = i + 1;
                } else {
                    depth -= 1;
                }
            }
            b';' if depth == 0 => {
                out.push((from, i + 1));
                from = i + 1;
            }
            _ => {}
        }
        i += 1;
    }
    if from < end {
        out.push((from, end));
    }
    out
}

/// `at` を含むいちばん内側の `fn` の本文の範囲(`{` の次から `}` まで)。
fn enclosing_fn_body(code: &str, at: usize) -> Option<(usize, usize)> {
    let bytes = code.as_bytes();
    let mut best: Option<(usize, usize)> = None;
    for (pos, _) in code.match_indices("fn ") {
        if pos >= at {
            break;
        }
        if pos > 0 && (bytes[pos - 1].is_ascii_alphanumeric() || bytes[pos - 1] == b'_') {
            continue;
        }
        let name_start = pos + 3;
        if !bytes.get(name_start).is_some_and(|c| c.is_ascii_alphabetic() || *c == b'_') {
            continue;
        }
        let Some(paren) = code[name_start..].find('(').map(|i| i + name_start) else { continue };
        let Some(params_close) = close_of(code, paren) else { continue };
        let rest = &code[params_close..];
        let (Some(brace), semi) = (rest.find('{'), rest.find(';')) else { continue };
        if semi.is_some_and(|s| s < brace) {
            continue;
        }
        let open = params_close + brace;
        let Some(close) = close_of(code, open) else { continue };
        if open < at && at < close && best.is_none_or(|(s, _)| open + 1 > s) {
            best = Some((open + 1, close));
        }
    }
    best
}

/// `at` の builder を受ける `let` の束縛名(`let builder = …`・`let mut builder = tauri::…`)。
fn let_binding_before(code: &str, at: usize) -> Option<String> {
    let head = &code[..at];
    let eq = head.rfind('=')?;
    let between = squash(&head[eq + 1..]);
    if !(between.is_empty() || between == "tauri::") {
        return None;
    }
    let lhs = &head[..eq];
    let let_at = lhs.rfind("let ")?;
    let binding = lhs[let_at + 4..].trim().trim_start_matches("mut ").trim();
    let name: String = binding.chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '_').collect();
    (!name.is_empty() && name.len() == binding.len()).then_some(name)
}

/// 製品のコード(コメントを除き、`#[cfg(test)] mod …` から後ろを切る)。
fn product_code(src: &str) -> String {
    let code = strip_line_comments(src);
    let mut cut = code.len();
    for (pos, m) in code.match_indices("#[cfg(test)]") {
        if code[pos + m.len()..].trim_start().starts_with("mod ") {
            cut = pos;
            break;
        }
    }
    code[..cut].to_string()
}

fn rs_files(dir: &std::path::Path, out: &mut Vec<PathBuf>) {
    let mut entries: Vec<_> = std::fs::read_dir(dir)
        .unwrap_or_else(|e| panic!("{} must be readable: {e}", dir.display()))
        .map(|e| e.unwrap().path())
        .collect();
    entries.sort();
    for path in entries {
        if path.is_dir() {
            rs_files(&path, out);
        } else if path.extension().is_some_and(|ext| ext == "rs") {
            out.push(path);
        }
    }
}

const BUILDER_MARKERS: [&str; 3] = ["WebviewWindowBuilder::new(", "WebviewBuilder::new(", "WebviewWindowBuilder::from_config("];

/// webview を作る場所(ファイルの src/ からの相対パス, 印, そのファイルの製品のコード, 位置)。
fn webview_builders() -> Vec<(String, &'static str, String, usize)> {
    let src = manifest_dir().join("src");
    let mut files = Vec::new();
    rs_files(&src, &mut files);
    let mut out = Vec::new();
    for path in files {
        let code = product_code(&std::fs::read_to_string(&path).unwrap());
        let rel = path.strip_prefix(&src).unwrap().to_string_lossy().replace('\\', "/");
        for marker in BUILDER_MARKERS {
            for (at, _) in code.match_indices(marker) {
                // `WebviewBuilder::new(` は `WebviewWindowBuilder::new(` の一部でない時だけ
                if marker == "WebviewBuilder::new(" && code[..at].ends_with("Window") {
                    continue;
                }
                out.push((rel.clone(), marker, code.clone(), at));
            }
        }
    }
    out
}

/// builder が devtools を旗で決めているか。決めていなければ理由。
fn devtools_decided_by_flag(code: &str, marker: &str, at: usize) -> Result<(), String> {
    let has_flag = |s: &str| s.contains("DEVTOOLS_MENU");
    let chain_end = statements(code, at, code.len()).first().map(|&(_, e)| e).unwrap_or(code.len());
    let chain = squash(&code[at..chain_end]);
    if chain.contains(".devtools(") && has_flag(&chain) {
        return Ok(());
    }
    let (body_start, body_end) = enclosing_fn_body(code, at).ok_or("no enclosing fn")?;
    // builder の変数への後続の代入(`let builder = builder.devtools(…)`・`builder = builder.devtools(…)`)
    if let Some(var) = let_binding_before(code, at) {
        let needle = format!("{var}.devtools(");
        for (s, e) in statements(code, chain_end, body_end) {
            let stmt = squash(&code[s..e]);
            if stmt.contains(&needle) && has_flag(&stmt) {
                return Ok(());
            }
        }
    }
    // from_config: 同じ関数で、builder を作る前に設定の devtools に旗の値を入れる
    if marker.ends_with("from_config(") {
        for (s, e) in statements(code, body_start, at) {
            let stmt = squash(&code[s..e]);
            if stmt.contains(".devtools=") && has_flag(&stmt) {
                return Ok(());
            }
        }
    }
    Err(format!("devtools is not decided by DEVTOOLS_MENU: `{chain}`"))
}

/// 14. src/ の下で webview を作るすべての文が、devtools を `is_enabled(DEVTOOLS_MENU)` で決める
///     (`.devtools(` を付ける。from_config は設定の devtools に入れてもよい)。既知の 6 か所(5 ファイル + self_check)をすべて見る。
#[test]
fn issue810_7_every_webview_builder_decides_devtools_by_the_flag() {
    let builders = webview_builders();
    assert!(!builders.is_empty(), "the scan finds the webview builders under src/");
    let mut failures = Vec::new();
    for (file, marker, code, at) in &builders {
        if let Err(why) = devtools_decided_by_flag(code, marker, *at) {
            failures.push(format!("{file}: {marker} — {why}"));
        }
    }
    assert!(failures.is_empty(), "every webview builder must set devtools from DEVTOOLS_MENU (Issue #810):\n{}", failures.join("\n"));
    let files: std::collections::BTreeSet<&str> = builders.iter().map(|(f, _, _, _)| f.as_str()).collect();
    for known in ["print.rs", "web_tab/mod.rs", "agents/window.rs", "ipc/handler.rs", "commands/window.rs", "self_check/mod.rs"] {
        assert!(files.contains(known), "the scan covers {known}: {files:?}");
    }
    assert!(builders.len() >= 6, "at least the six known builders are checked: {}", builders.len());
    assert!(
        builders.iter().any(|(f, m, _, _)| f == "self_check/mod.rs" && m.ends_with("from_config(")),
        "the self-check window's from_config is checked"
    );
    assert!(
        builders.iter().any(|(f, m, _, _)| f == "web_tab/mod.rs" && *m == "WebviewBuilder::new("),
        "the web tab's WebviewBuilder is checked"
    );
}

/// 15. lib.rs: generate_context!() の結果の windows(設定から自動で作られる窓)の devtools に、build/run の前に旗の値を入れる。
#[test]
fn issue810_7_config_windows_take_devtools_from_the_flag() {
    let code = product_code(&read_source("src/lib.rs"));
    let gc = code.find("generate_context!(").expect("lib.rs calls tauri::generate_context!()");
    let (start, end) = enclosing_fn_body(&code, gc).expect("generate_context!() is inside a fn");
    let body = &code[start..end];
    let gc_in_body = gc - start;
    let launch = [".build(context)", ".run(context)"]
        .iter()
        .filter_map(|m| body[gc_in_body..].find(m).map(|i| i + gc_in_body))
        .min()
        .expect("the app is built or run with the context");
    let between = &body[gc_in_body..launch];
    let squashed = squash(between);
    assert!(squashed.contains("config_mut()"), "the context's config is changed before the launch: {between}");
    assert!(squashed.contains("DEVTOOLS_MENU"), "the flag DEVTOOLS_MENU is read before the launch: {between}");
    let assigned = statements(between, 0, between.len())
        .into_iter()
        .map(|(s, e)| squash(&between[s..e]))
        .any(|stmt| stmt.contains(".devtools=") && stmt.contains("windows"));
    assert!(assigned, "each config window's devtools is set (`… .app.windows … w.devtools = …`) before the launch: {between}");
}
