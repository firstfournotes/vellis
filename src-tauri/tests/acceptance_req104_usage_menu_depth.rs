//! 要件104 ステージ1 見直し 7 回目(2026-12-14 loop-item が直すと決めた指摘 1・important)の受け入れテスト —
//! **View ▸ Panels と View ▸ Alerts の項目は 3 段目にあり、`find_check_menu_item` が届かない**。
//!
//! 起きていたこと: 見直し 6 回目(e4a2c73f)で、宛先が無いとき(Usage の窓が前など)は `revert_unsent_check` →
//! `revert_check_toggle` → `find_check_menu_item` で muda の反転を戻す形にした。ところが `find_check_menu_item` は
//! メニューバーの直下(`Menu::get`)と各サブメニューの直下(`Submenu::get`)の 2 段までしか探さない。Tauri 2.10.3 の
//! `Menu::get`・`Submenu::get` は `items().into_iter().find(|i| i.id() == &id)` で、深くは探さない。
//! View ▸ Panels ▸ の各項目(`panel_item_id(PANEL_IDS の各々)`。`insert_marks_panel_item` で足す Marks も含む)と
//! View ▸ Alerts ▸ の種類(`alert_kind_item_id(ALERT_KINDS の各々)`)はメニューバー ▸ View ▸ Panels / Alerts ▸ の
//! 3 段目にあるので見つからず、Usage の窓が前のときに押すと muda が反転した印が残る(見直し 6 回目の直しが Panels と
//! Alerts で効かない)。`listen_side_layout_state`・`listen_alerts_state` は `find_panels_submenu`・`find_alerts_submenu`
//! を経て探しているので、こちらは届いている。
//!
//! ## 決めた直し方(2026-12-14 loop-item)
//! `find_check_menu_item` を、サブメニューを深さに関係なくたどる形にする(ほかの呼び手 Raw Source・Show Formatting
//! Toolbar・Show Audio Spectrum・Window ▸ Agents なども同じ結果になる=2 段目までの項目は今までどおり見つかる)。
//!
//! ## 実装への約束(このテストが固定する形。ソースの走査)
//! - `src-tauri/src/menu.rs` の `find_check_menu_item` か、そこから呼ぶ menu.rs の関数(3 段まで)のどれかが、
//!   サブメニューの項目の一覧(`items(`)を開き(`as_submenu(`)、さらに
//!   (a) 自分を呼ぶ(再帰。ほかの関数を経て戻ってくる相互の再帰も可)か、
//!   (b) `while let Some(` / `loop {` の繰り返しの中で、まだ見ていない項目を積む(`.push(`・`.push_back(`・`.extend(`・
//!       `.append(`)
//!   の形で、深さに関係なくたどる
//! - `revert_unsent_check` → `revert_check_toggle` → `find_check_menu_item` の道は変えない(見直し 6 回目・
//!   main の acceptance_req74_menu_check_revert.rs の B1)
//!
//! ## 振る舞いで確かめなかった理由(判断の記録 test-writer 2026-12-14)
//! - 指示の第一の案は `tauri::test::mock_app()` で `menu::build` を組み立て、`should_revert_unsent_check` の対象の全 id
//!   が `find_check_menu_item` で引けることを見る形だった。しかし macOS の muda 0.17.2 は `muda::Menu::new` で
//!   `MainThreadMarker::new().expect("`muda::Menu` can only be created on the main thread")`、`MenuChild::new_submenu`
//!   でも同じく main スレッドを求める(`cfg!(test)` の逃げ道は muda 自身のテストだけ)。MockRuntime の
//!   `run_on_main_thread` は呼んだスレッドでそのまま実行し、libtest は各テストを別のスレッドで走らせるので、
//!   メニューの組み立ては panic する。テストを main スレッドで走らせるには Cargo.toml に `harness = false` の
//!   `[[test]]` を足す必要があり、依存・Cargo.toml を変えない決まり(共通の前提)に触れる。だからソースの走査にした
//! - 走査は「再帰か作業の列でたどる」の形だけを見て、書き方(補助の関数の名前・`MenuItemKind` を取るかなど)は縛らない
//! - 前提(3 段目にあること)も走査で固定した(`build` の View の項目の並びに `&panels_menu`・`&alerts_menu` があり、
//!   それぞれ `PANELS_MENU_ID`・`ALERTS_MENU_ID` の Submenu)。項目の置き場が変わってもこのテストの意味が分かるように
//! - main の既存のテストとは食い違わない: acceptance_req74_menu_check_revert.rs の B1 は `revert_check_toggle` の本文に
//!   `find_check_menu_item(` があることだけを見る。acceptance_req90.rs の冒頭の例は「再帰か Alerts の Submenu を経由」で、
//!   この直しはその再帰の側。`find_check_menu_item` の形(引数・2 段まで)を固定しているテストは無い(grep 済み)
//!
//! ## 赤の源
//! 今の `find_check_menu_item` は `menu.get(id)` と `menu.items()…find_map(… submenu.get(id) …)` の 2 段だけで、
//! 再帰も作業の列も無いので `ac104_r7_1_find_check_menu_item_walks_submenus_at_any_depth` が赤(未実装)。
//! ほかの 2 件は前提と道の固定で、今も緑。

use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;

// ---------------------------------------------------------------------------
// ソースの読み取り(acceptance_req74_menu_check_revert.rs と同じ道具)
// ---------------------------------------------------------------------------

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn read_source(rel: &str) -> String {
    let path = manifest_dir().join(rel);
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{} must be readable: {e}", path.display()))
}

/// `//` のコメント行を落とす(文字列リテラルの中の `//` は URL 以外に無い前提。`"` の数が奇数の行は残す)。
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

fn is_ident_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

fn fn_decl_start(code: &str, name: &str) -> Option<usize> {
    let marker = format!("fn {name}");
    let mut search = 0;
    while let Some(rel) = code[search..].find(&marker) {
        let at = search + rel;
        let after = code[at + marker.len()..].chars().next();
        let before_ok = at == 0 || !is_ident_byte(code.as_bytes()[at - 1]);
        if before_ok && matches!(after, Some('(') | Some('<')) {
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

/// `fn name(` の本文(`{` と `}` の内側)。
fn fn_body(code: &str, name: &str) -> String {
    let start =
        fn_decl_start(code, name).unwrap_or_else(|| panic!("src/menu.rs must define `fn {name}(` (or `fn {name}<`)"));
    let params_open = code[start..].find('(').expect("fn must take parameters") + start;
    let params_close = matching_close(code, params_open);
    let open = code[params_close..].find('{').expect("fn must have a body") + params_close;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
}

fn squash(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace()).collect()
}

/// menu.rs で定義される関数の名前の全部(`fn name(` / `fn name<`)。
fn defined_fn_names(code: &str) -> BTreeSet<String> {
    let bytes = code.as_bytes();
    let mut names = BTreeSet::new();
    let mut search = 0;
    while let Some(rel) = code[search..].find("fn ") {
        let at = search + rel;
        search = at + 3;
        if at > 0 && is_ident_byte(bytes[at - 1]) {
            continue;
        }
        let mut end = at + 3;
        while end < bytes.len() && is_ident_byte(bytes[end]) {
            end += 1;
        }
        if end > at + 3 && end < bytes.len() && matches!(bytes[end], b'(' | b'<') {
            names.insert(code[at + 3..end].to_string());
        }
    }
    names
}

/// `body` の中で、`name(` か `name::<` の形で(メソッド呼び出し `.name(` でなく)関数 `name` を呼んでいるか。
fn calls_fn(body: &str, name: &str) -> bool {
    let bytes = body.as_bytes();
    let mut search = 0;
    while let Some(rel) = body[search..].find(name) {
        let at = search + rel;
        search = at + name.len();
        if at > 0 && (is_ident_byte(bytes[at - 1]) || bytes[at - 1] == b'.') {
            continue;
        }
        let rest = &body[at + name.len()..];
        if rest.starts_with('(') || rest.starts_with("::<") {
            return true;
        }
    }
    false
}

/// `root` から、menu.rs の関数の呼び出しを `depth` 段までたどった関数の名前と本文(`root` を含む)。
fn call_closure(code: &str, root: &str, depth: usize) -> BTreeMap<String, String> {
    let names = defined_fn_names(code);
    let mut seen: BTreeMap<String, String> = BTreeMap::new();
    let mut frontier = vec![root.to_string()];
    seen.insert(root.to_string(), fn_body(code, root));
    for _ in 0..depth {
        let mut next = Vec::new();
        for f in &frontier {
            let body = seen[f].clone();
            for n in &names {
                if !seen.contains_key(n) && calls_fn(&body, n) {
                    seen.insert(n.clone(), fn_body(code, n));
                    next.push(n.clone());
                }
            }
        }
        frontier = next;
    }
    seen
}

/// `name` が(直接か、menu.rs のほかの関数を経て)自分を呼ぶか。
fn is_recursive(code: &str, name: &str) -> bool {
    let closure = call_closure(code, name, 4);
    let own = &closure[name];
    if calls_fn(own, name) {
        return true;
    }
    closure.iter().any(|(other, body)| other != name && calls_fn(body, name))
}

/// 繰り返しの中で、まだ見ていない項目を積んでいるか(作業の列でたどる形)。
fn uses_worklist(body: &str) -> bool {
    let flat = squash(body);
    let has_loop = flat.contains("whileletSome(") || flat.contains("loop{");
    let pushes = [".push(", ".push_back(", ".extend(", ".append("].iter().any(|p| flat.contains(p));
    has_loop && pushes
}

// ---------------------------------------------------------------------------
// テスト
// ---------------------------------------------------------------------------

/// 見直し 7 回目の指摘 1: `find_check_menu_item` が、サブメニューを深さに関係なくたどる。
/// `find_check_menu_item` か、そこから呼ぶ menu.rs の関数(3 段まで)のどれかが、サブメニューの項目の一覧を開き
/// (`as_submenu(` と `items(`)、再帰か作業の列でたどる。View ▸ Panels ▸ と View ▸ Alerts ▸ の項目(3 段目)に届くため。
#[test]
fn ac104_r7_1_find_check_menu_item_walks_submenus_at_any_depth() {
    let code = menu_rs_code();
    let closure = call_closure(&code, "find_check_menu_item", 3);
    let deep: Vec<&String> = closure
        .iter()
        .filter(|(name, body)| {
            let flat = squash(body);
            let opens_submenus = flat.contains("as_submenu(") && flat.contains("items(");
            opens_submenus && (is_recursive(&code, name) || uses_worklist(body))
        })
        .map(|(name, _)| name)
        .collect();
    assert!(
        !deep.is_empty(),
        "find_check_menu_item must walk submenus at any depth (recursion, or a work list in a loop), so that the \
         View ▸ Panels items (panel_item_id(PANEL_IDS), Marks included) and the View ▸ Alerts kinds \
         (alert_kind_item_id(ALERT_KINDS)) three levels down are found and revert_unsent_check undoes muda's flip \
         while the Usage window is in front (要件104 見直し 7 回目). Tauri's Menu::get / Submenu::get look one level \
         only. Functions looked at: {:?}\nfind_check_menu_item body:\n{}",
        closure.keys().collect::<Vec<_>>(),
        closure["find_check_menu_item"]
    );
}

/// 道の固定: 宛先が無いときに戻すのは `revert_unsent_check` → `revert_check_toggle` → `find_check_menu_item`
/// (見直し 6 回目)。深くたどる直しが、この道に効くこと。
#[test]
fn ac104_r7_1_unsent_check_revert_goes_through_find_check_menu_item() {
    let code = menu_rs_code();
    let unsent = fn_body(&code, "revert_unsent_check");
    assert!(
        calls_fn(&unsent, "should_revert_unsent_check") && calls_fn(&unsent, "revert_check_toggle"),
        "revert_unsent_check decides with should_revert_unsent_check and undoes with revert_check_toggle: {unsent}"
    );
    let toggle = fn_body(&code, "revert_check_toggle");
    assert!(
        calls_fn(&toggle, "find_check_menu_item"),
        "revert_check_toggle looks the item up with find_check_menu_item (the lookup this fix deepens): {toggle}"
    );
}

/// 前提: View ▸ Panels と View ▸ Alerts は View の中のサブメニュー(=その項目はメニューバーから 3 段目)。
/// `build` の View の項目の並びに `&panels_menu`・`&alerts_menu` があり、それぞれ `PANELS_MENU_ID`・`ALERTS_MENU_ID`
/// の Submenu で、Panels の項目は `panel_item(`(`panel_item_id`)、Alerts の種類は `alert_kind_item(`
/// (`alert_kind_item_id`)で作る。Marks は `insert_marks_panel_item` が Panels のサブメニューに足す。
#[test]
fn ac104_r7_1_panels_and_alert_kinds_are_three_levels_down() {
    let code = menu_rs_code();
    let build = squash(&fn_body(&code, "build"));
    assert!(
        build.contains("letpanels_menu=Submenu::with_id_and_items(app,PANELS_MENU_ID,"),
        "View ▸ Panels is the Submenu PANELS_MENU_ID"
    );
    assert!(
        build.contains("letalerts_menu=Submenu::with_id_and_items(app,ALERTS_MENU_ID,"),
        "View ▸ Alerts is the Submenu ALERTS_MENU_ID"
    );
    let view_at = build.find("letview_menu=Submenu::with_items(").expect("build makes the View submenu");
    let view_items_open = build[view_at..].find("&[").expect("View lists its items") + view_at + 1;
    let view_items = &build[view_items_open..=matching_close(&build, view_items_open)];
    assert!(view_items.contains("&panels_menu,"), "Panels is an item of View: {view_items}");
    assert!(view_items.contains("&alerts_menu,"), "Alerts is an item of View: {view_items}");
    assert!(build.contains("panel_item(app,"), "the Panels items are made by panel_item");
    assert!(build.contains("alert_kind_item(app,"), "the Alerts kinds are made by alert_kind_item");
    assert!(squash(&fn_body(&code, "panel_item")).contains("panel_item_id(panel)"));
    assert!(squash(&fn_body(&code, "alert_kind_item")).contains("alert_kind_item_id(kind)"));
    assert!(
        squash(&fn_body(&code, "insert_marks_panel_item")).contains("panels_menu.insert(&panel_item(app,\"marks\")?"),
        "Marks goes into the Panels submenu"
    );
}
