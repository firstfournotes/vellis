//! Issue #958(1 件目): コードの面(CodeMirror)で、本物の Command + Z を何回押しても途中から元に戻らなくなる — キーの種類と振り分けの判定
//! (純粋な部分)。周回 2 で書き直し(周回 1 の「アプリの webview なら何でもページが先」を前提にしたテストは捨てた)。
//!
//! 原因(実機で確かめ済み): 要件93 で tauri の `unstable` が入り、窓の webview が子(wry の `build_as_child`)で作られるようになった。
//! wry 0.54.4 の `WryWebView` の `performKeyEquivalent:` は、子の webview では常に NO を返す(tauri #9426 の回避)ので、Command 付きの
//! キーはページより先にネイティブのメニュー(Edit ▸ Undo)へ行く。Edit ▸ Undo は WebKit 自身の取り消しの記録が尽きると無効になり、
//! CodeMirror の履歴が残っていても Command + Z が何もしなくなる。
//!
//! 周回 1 の結果(実機): アプリの webview の Command 付きのキーを全部 WKWebView 本来の実装(ページが先)へ回すと、gate 11 は緑になったが、
//! Command + S・C・V などメニューのショートカットが全部効かなくなった(子の webview では、ページが扱わなかったキーをメニューへ回し直す
//! 経路が通らない。tauri #9426 の wry の回避の理由)。
//!
//! 周回 2 の決定(オーケストレーター): ページを先にするのは、アプリの webview(Web のタブでない)で、取り消し・やり直しのキーのうち、
//! ネイティブの Edit ▸ Undo / Redo が使えない(その webview の `undoManager` の `canUndo` / `canRedo` が NO)ときだけ。それ以外は今のまま
//! (wry の実装=メニューが先)。Web のタブ(`PointerWatch` に登録された view)は常にメニューが先(要件93 のまま)。
//!
//! 見る受け入れ(この Issue の直しの受け入れ):
//! - **AC-958-1** キーの種類: `charactersIgnoringModifiers` と `modifierFlags` から、取り消し(Command + Z)・やり直し(Shift + Command + Z)・
//!   それ以外を分ける。このファイル
//! - **AC-958-4** 振り分け: Web のタブ → いつもメニューが先・それ以外のキー → メニューが先(Command + S・C・V を壊さない)・取り消し /
//!   やり直しでネイティブが使える → メニューが先(今も動いている WebKit の経路)・使えない → ページが先。ネイティブに聞くのは、アプリの
//!   webview の取り消し / やり直しのときだけ。このファイル
//! - **AC-958-2 / AC-958-3** 配線と守り: ソースの走査の acceptance_issue958b.rs
//! - 本物の Command + Z が CodeMirror の履歴を最後まで戻すこと(req74 の実機 gate 11 `undo all the way`)と、Command + S などのメニューの
//!   ショートカットが効くことは実機の自動操作で見る
//!
//! このファイルは新しい口を import するので、実装の前はコンパイルできない(赤。理由=未実装)。acceptance_issue926.rs と同じ流儀。
//!
//! ## 実装が満たす口(test-writer 決定 2026-12-09・周回 2)
//!
//! ```text
//! src-tauri/src/web_tab/mod.rs(macOS に限らない場所。`vellis_lib::web_tab::…` で届くこと)
//!   /// Command 付きのキーの種類(performKeyEquivalent: に来た NSEvent から)。
//!   #[derive(Debug, Clone, Copy, PartialEq, Eq)]
//!   pub enum KeyEquivalentKind { Undo, Redo, Other }
//!
//!   /// `chars_ignoring_modifiers` = NSEvent の `charactersIgnoringModifiers`(UTF-8 にしたもの)・`modifier_flags` = `modifierFlags`
//!   /// (NSEventModifierFlags の数のまま)。device-independent の bit(0xffff0000)の中で、Command(1<<20)・Shift(1<<17)・
//!   /// Option(1<<19)・Control(1<<18)だけを見る。CapsLock(1<<16)・NumericPad(1<<21)・Help(1<<22)・Function(1<<23)と
//!   /// device-dependent の下位 16 bit は無視する。
//!   ///   字が "z" か "Z"(ちょうど 1 字)で Command あり・Option なし・Control なし: Shift なし → Undo・Shift あり → Redo
//!   ///   それ以外 → Other
//!   pub fn key_equivalent_kind(chars_ignoring_modifiers: &str, modifier_flags: usize) -> KeyEquivalentKind
//!
//!   /// Command 付きのキー(performKeyEquivalent:)を、どちらの実装へ回すか(周回 1 のまま)。
//!   pub enum KeyEquivalentRoute { PageFirst, MenuFirst }
//!
//!   /// キーを受けた view(WKWebView のアドレス)・キーの種類・ネイティブの Edit ▸ Undo / Redo が使えるか(遅延して聞く)から振り分ける。
//!   ///   watch.pressed(view) がある(Web のタブ)→ MenuFirst(native_can を呼ばない)
//!   ///   kind == Other → MenuFirst(native_can を呼ばない)
//!   ///   kind が Undo / Redo → native_can() を 1 回だけ呼び、true → MenuFirst・false → PageFirst
//!   pub fn key_equivalent_route(watch: &PointerWatch, view: usize, kind: KeyEquivalentKind, native_can: impl FnOnce() -> bool)
//!       -> KeyEquivalentRoute
//! ```
//!
//! ## 判断の記録(test-writer 2026-12-09・周回 2)
//! - `native_can` は bool でなく、遅延して呼ぶ閉包(`impl FnOnce() -> bool`)にした。「Undo / Redo のときだけ undoManager に聞く」を
//!   単体のテストで確かめられる(走査では順序を見られない)。代案= bool で受け、native.rs が Undo / Redo のときだけ聞く形は、聞く・聞かない
//!   の分かれ目がネイティブの側に残り、機械で確かめられない。native.rs は `&|| … canUndo …` のような閉包を渡せばよい(`&dyn Fn() -> bool`
//!   も `impl FnOnce() -> bool` を満たす)
//! - 修飾キーの判定: Command は必須・Option / Control が付いたら Other(Option + Command + Z などはメニューに別の割り当てがありうるので
//!   今のまま)。Shift の有無で Undo / Redo を分け、字の大小では分けない(CapsLock が付いた Command + Z は "Z" になりうる。Shift + Command
//!   + Z の字は "Z" でも "z" でもありうる)
//! - CapsLock・NumericPad・Help・Function は無視する: CapsLock を点けたまま Command + Z を押す人がいる。NumericPad は Z のキーでは立たず、
//!   Function(fn / Globe)を押しながらの Command + Z も取り消しとして扱う。どれを Other にしても「今のまま=メニューが先」になるだけで
//!   壊れはしないが、取り消しが途中で止まる不具合をそのぶん残す。下位 16 bit(左右の Command など device-dependent)は実機の
//!   NSEvent に必ず立つので無視する(実機の値= Command + Z で 0x100108・Shift + Command + Z で 0x12010a)
//! - 字は "z" / "Z" のちょうど 1 字だけ。空・2 字以上・全角の "ｚ"・ほかの配列の字(キリル文字など)は Other(今のまま=メニューが先)。
//!   ほかの配列の Command + Z はメニューの側の照合に任せる
//! - Web のタブの判定を最初にする(Web のタブではネイティブにも聞かない)。要件93 の Web のタブの守りを緩めない
//! - 受け手の view そのもので判定する(周回 1 のまま): NSWindow は `performKeyEquivalent:` を view の木に沿って順に送るので、フックは窓の
//!   中の webview ごとに、その view を受け手として呼ばれる

use std::cell::Cell;
use std::sync::Arc;

use vellis_lib::web_tab::{
    is_web_tab_label, key_equivalent_kind, key_equivalent_route, KeyEquivalentKind, KeyEquivalentRoute, PointerWatch,
};

use KeyEquivalentKind::{Other, Redo, Undo};
use KeyEquivalentRoute::{MenuFirst, PageFirst};

/// NSEventModifierFlags の bit(AppKit の値)。
const CAPS_LOCK: usize = 1 << 16;
const SHIFT: usize = 1 << 17;
const CONTROL: usize = 1 << 18;
const OPTION: usize = 1 << 19;
const COMMAND: usize = 1 << 20;
const NUMERIC_PAD: usize = 1 << 21;
const HELP: usize = 1 << 22;
const FUNCTION: usize = 1 << 23;
/// 実機の NSEvent に立つ device-dependent の bit(左の Command=0x8・左の Shift=0x2・NX_NONCOALSESCEDMASK=0x100)。
const LEFT_COMMAND_DEVICE: usize = 0x0000_0108;
const LEFT_SHIFT_DEVICE: usize = 0x0000_0002;

/// Web のタブのビュー(WKWebView のアドレスの代わり)。
const TAB_A: usize = 0x7f00_1000;
const TAB_B: usize = 0x7f00_2000;
const TAB_C: usize = 0x7f00_3000;
/// アプリ自身の webview(`main` / `vellis-*`)のつもりのアドレス。登録簿には入らない。
const APP_MAIN: usize = 0x7f00_f000;
const APP_SECOND: usize = 0x7f00_e000;

/// 呼ばれたら落ちる「ネイティブに聞く」(聞いてはいけない所で使う)。
fn must_not_ask() -> bool {
    panic!("the native Edit ▸ Undo / Redo must not be asked here")
}

// ---------------------------------------------------------------------------
// AC-958-1 キーの種類の型
// ---------------------------------------------------------------------------

#[test]
fn ac958_1_the_kinds_and_routes_are_distinct_plain_values() {
    fn plain<T: Copy + Eq + std::fmt::Debug + Send + Sync + 'static>() {}
    plain::<KeyEquivalentKind>();
    plain::<KeyEquivalentRoute>();
    assert_ne!(Undo, Redo);
    assert_ne!(Undo, Other);
    assert_ne!(Redo, Other);
    assert_ne!(PageFirst, MenuFirst, "the page-first route (WebKit's own) and the menu-first route (wry's) are two answers");
}

// ---------------------------------------------------------------------------
// AC-958-1 取り消し= Command + Z・やり直し= Shift + Command + Z
// ---------------------------------------------------------------------------

#[test]
fn ac958_1_command_z_is_undo() {
    assert_eq!(key_equivalent_kind("z", COMMAND), Undo, "Command + Z is the undo key");
    assert_eq!(
        key_equivalent_kind("z", COMMAND | LEFT_COMMAND_DEVICE),
        Undo,
        "the real NSEvent of Command + Z carries device-dependent bits (0x100108): only the device-independent bits count"
    );
}

#[test]
fn ac958_1_shift_command_z_is_redo_whatever_the_case_of_the_letter() {
    assert_eq!(key_equivalent_kind("Z", COMMAND | SHIFT), Redo, "Shift + Command + Z is the redo key");
    assert_eq!(key_equivalent_kind("z", COMMAND | SHIFT), Redo, "charactersIgnoringModifiers may give \"z\" with Shift down: still redo");
    assert_eq!(
        key_equivalent_kind("Z", COMMAND | SHIFT | LEFT_COMMAND_DEVICE | LEFT_SHIFT_DEVICE),
        Redo,
        "the real NSEvent of Shift + Command + Z (0x12010a)"
    );
}

#[test]
fn ac958_1_the_shift_flag_not_the_case_of_the_letter_tells_undo_from_redo() {
    // CapsLock を点けたままの Command + Z は "Z" になりうる。Shift が無ければ取り消し。
    assert_eq!(key_equivalent_kind("Z", COMMAND), Undo, "an upper-case Z without Shift is still undo");
    assert_eq!(key_equivalent_kind("Z", COMMAND | CAPS_LOCK), Undo, "Caps Lock on: Command + Z is still undo");
    assert_eq!(key_equivalent_kind("z", COMMAND | CAPS_LOCK), Undo);
    assert_eq!(key_equivalent_kind("Z", COMMAND | SHIFT | CAPS_LOCK), Redo, "Caps Lock on: Shift + Command + Z is still redo");
}

#[test]
fn ac958_1_flags_that_do_not_change_the_shortcut_are_ignored() {
    for extra in [CAPS_LOCK, NUMERIC_PAD, HELP, FUNCTION, CAPS_LOCK | FUNCTION, LEFT_COMMAND_DEVICE, 0xffff] {
        assert_eq!(key_equivalent_kind("z", COMMAND | extra), Undo, "Command + Z with {extra:#x} is still undo");
        assert_eq!(key_equivalent_kind("Z", COMMAND | SHIFT | extra), Redo, "Shift + Command + Z with {extra:#x} is still redo");
    }
}

// ---------------------------------------------------------------------------
// AC-958-1 それ以外のキーは Other(メニューのショートカットを壊さない)
// ---------------------------------------------------------------------------

#[test]
fn ac958_1_option_or_control_makes_it_another_shortcut() {
    for extra in [OPTION, CONTROL, OPTION | CONTROL] {
        assert_eq!(key_equivalent_kind("z", COMMAND | extra), Other, "Command + Z with {extra:#x} (Option / Control) is not undo");
        assert_eq!(key_equivalent_kind("Z", COMMAND | SHIFT | extra), Other, "Shift + Command + Z with {extra:#x} is not redo");
    }
}

#[test]
fn ac958_1_z_without_command_is_no_undo() {
    for flags in [0, SHIFT, OPTION, CONTROL, SHIFT | OPTION, CONTROL | SHIFT, CAPS_LOCK, FUNCTION, LEFT_COMMAND_DEVICE] {
        assert_eq!(key_equivalent_kind("z", flags), Other, "z with {flags:#x} (no Command) is not undo");
        assert_eq!(key_equivalent_kind("Z", flags), Other, "Z with {flags:#x} (no Command) is not redo");
    }
}

#[test]
fn ac958_1_other_command_keys_are_other() {
    // 周回 1 で壊れた Command + S・C・V などは、すべて今のまま(メニューが先)へ。
    for chars in ["s", "c", "v", "x", "a", "w", "n", "o", "p", "f", "q", "y", "Y", "S", "1", "=", "-", "[", ",", "\u{1b}", " "] {
        assert_eq!(key_equivalent_kind(chars, COMMAND), Other, "Command + {chars:?} is not undo / redo");
        assert_eq!(key_equivalent_kind(chars, COMMAND | SHIFT), Other, "Shift + Command + {chars:?} is not undo / redo");
    }
}

#[test]
fn ac958_1_only_the_single_letter_z_counts() {
    for chars in ["", "zz", "Zz", "z ", " z", "ｚ", "Ｚ", "я", "Я", "ζ", "ず"] {
        assert_eq!(key_equivalent_kind(chars, COMMAND), Other, "{chars:?} with Command is not undo");
        assert_eq!(key_equivalent_kind(chars, COMMAND | SHIFT), Other, "{chars:?} with Shift + Command is not redo");
    }
}

// ---------------------------------------------------------------------------
// AC-958-4 Web のタブ → いつもメニューが先(要件93 のまま)・ネイティブにも聞かない
// ---------------------------------------------------------------------------

#[test]
fn ac958_4_a_web_tab_keeps_wrys_menu_first_route_for_every_key() {
    let watch = PointerWatch::default();
    assert!(watch.watch(TAB_A, "web-1", "main"));
    assert!(watch.watch(TAB_B, "web-2", "vellis-2"));
    assert!(watch.watch(TAB_C, "web-3", "main"), "two Web tabs of one window (split groups)");

    for view in [TAB_A, TAB_B, TAB_C] {
        for kind in [Undo, Redo, Other] {
            assert_eq!(
                key_equivalent_route(&watch, view, kind, must_not_ask),
                MenuFirst,
                "a Web tab's view keeps wry's performKeyEquivalent: (the menu first, as 要件93 has it) for {kind:?}, without asking the \
                 native undo"
            );
        }
    }
    assert_eq!(watch.pressed(TAB_A).map(|t| t.label), Some("web-1".to_string()), "routing does not take the tab off the watch");
}

// ---------------------------------------------------------------------------
// AC-958-4 アプリの webview: それ以外のキー → メニューが先(Command + S・C・V を壊さない)
// ---------------------------------------------------------------------------

#[test]
fn ac958_4_other_command_keys_of_the_apps_webview_go_to_the_menu_first() {
    let watch = PointerWatch::default();
    assert!(watch.watch(TAB_A, "web-1", "main"));
    for view in [APP_MAIN, APP_SECOND] {
        assert_eq!(
            key_equivalent_route(&watch, view, Other, must_not_ask),
            MenuFirst,
            "Command + S / C / V of the app's webview must reach the menu (周回 1 broke them by giving every key to the page first); \
             the native undo is not asked for them"
        );
    }
    // 実機の NSEvent の形から。
    for (chars, flags) in [("s", COMMAND | LEFT_COMMAND_DEVICE), ("c", COMMAND), ("v", COMMAND), ("Z", COMMAND | OPTION)] {
        let kind = key_equivalent_kind(chars, flags);
        assert_eq!(key_equivalent_route(&watch, APP_MAIN, kind, must_not_ask), MenuFirst, "{chars:?} {flags:#x}: the menu first");
    }
}

// ---------------------------------------------------------------------------
// AC-958-4 アプリの webview: 取り消し / やり直し → ネイティブが使えればメニューが先・使えなければページが先
// ---------------------------------------------------------------------------

#[test]
fn ac958_4_undo_goes_to_the_menu_while_webkit_can_still_undo() {
    let watch = PointerWatch::default();
    for kind in [Undo, Redo] {
        assert_eq!(
            key_equivalent_route(&watch, APP_MAIN, kind, || true),
            MenuFirst,
            "{kind:?} while Edit ▸ {kind:?} is enabled (WebKit has a record): the menu first, as now (menu → WebKit → beforeinput → \
             the editor's history)"
        );
    }
}

#[test]
fn ac958_4_undo_goes_to_the_page_once_webkit_has_nothing_left() {
    let watch = PointerWatch::default();
    assert!(watch.watch(TAB_A, "web-1", "main"), "a window with a Web tab: its own webview is still the app's");
    for view in [APP_MAIN, APP_SECOND] {
        for kind in [Undo, Redo] {
            assert_eq!(
                key_equivalent_route(&watch, view, kind, || false),
                PageFirst,
                "{kind:?} when Edit ▸ {kind:?} is disabled: the page gets the keydown first (CodeMirror / ProseMirror's Mod-z / \
                 Mod-Shift-z) — Issue #958"
            );
        }
    }
    assert_eq!(key_equivalent_route(&watch, TAB_A + 1, Undo, || false), PageFirst, "a view is matched exactly, not by a range");
}

#[test]
fn ac958_4_the_native_undo_is_asked_once_and_only_for_undo_or_redo() {
    let watch = PointerWatch::default();
    for (kind, can) in [(Undo, true), (Undo, false), (Redo, true), (Redo, false)] {
        let asked = Cell::new(0);
        let route = key_equivalent_route(&watch, APP_MAIN, kind, || {
            asked.set(asked.get() + 1);
            can
        });
        assert_eq!(asked.get(), 1, "{kind:?}: the native Edit ▸ {kind:?} is asked exactly once");
        assert_eq!(route, if can { MenuFirst } else { PageFirst });
    }
    let asked = Cell::new(0);
    let _ = key_equivalent_route(&watch, APP_MAIN, Other, || {
        asked.set(asked.get() + 1);
        false
    });
    assert_eq!(asked.get(), 0, "another key never asks the undo manager");
}

#[test]
fn ac958_4_undo_all_the_way_switches_to_the_page_when_webkits_record_runs_out() {
    // req74 の gate 11 の流れ: WebKit の記録が 2 つ・CodeMirror の履歴が 12。本物の Command + Z(0x100108)を 12 回。
    let watch = PointerWatch::default();
    let mut webkit_record = 2;
    let mut routes = Vec::new();
    for _ in 0..12 {
        let kind = key_equivalent_kind("z", COMMAND | LEFT_COMMAND_DEVICE);
        let route = key_equivalent_route(&watch, APP_MAIN, kind, || webkit_record > 0);
        if route == MenuFirst {
            webkit_record -= 1;
        }
        routes.push(route);
    }
    assert_eq!(&routes[..2], [MenuFirst, MenuFirst], "while WebKit can undo, the menu undoes (as now)");
    assert!(routes[2..].iter().all(|r| *r == PageFirst), "after that every Command + Z reaches the page: {routes:?}");
}

#[test]
fn ac958_4_the_apps_own_labels_never_turn_into_a_web_tab() {
    let watch = PointerWatch::default();
    // 本体の webview の label は登録簿が断る(Issue #926)。断られた view はアプリの webview のまま。
    for label in ["main", "vellis-2", "vellis-web-1", "print-3", "web", "Web-1", ""] {
        assert!(!is_web_tab_label(label), "{label:?} is not a Web tab's label");
        assert!(!watch.watch(APP_MAIN, label, "main"), "{label:?} must be refused by the registry");
        assert_eq!(key_equivalent_route(&watch, APP_MAIN, Undo, || false), PageFirst, "{label:?}: the app's webview");
    }
}

// ---------------------------------------------------------------------------
// AC-958-4 登録簿の出し入れに従う(閉じた・窓が消えた・アドレスの使い回し)
// ---------------------------------------------------------------------------

#[test]
fn ac958_4_a_closed_web_tab_no_longer_counts_as_one() {
    let watch = PointerWatch::default();
    assert!(watch.watch(TAB_A, "web-1", "main"));
    assert!(watch.watch(TAB_C, "web-3", "main"));

    watch.forget("web-1");
    assert_eq!(key_equivalent_route(&watch, TAB_A, Undo, || false), PageFirst, "the closed tab's address is no Web tab any more");
    assert_eq!(key_equivalent_route(&watch, TAB_C, Undo, must_not_ask), MenuFirst, "the other Web tab of the window is still one");
}

#[test]
fn ac958_4_a_window_that_is_gone_takes_its_web_tabs_with_it() {
    let watch = PointerWatch::default();
    assert!(watch.watch(TAB_A, "web-1", "main"));
    assert!(watch.watch(TAB_B, "web-2", "vellis-2"));

    watch.forget_window("main");
    assert_eq!(key_equivalent_route(&watch, TAB_A, Redo, || false), PageFirst);
    assert_eq!(key_equivalent_route(&watch, TAB_B, Redo, must_not_ask), MenuFirst, "another window's Web tab stays menu-first");
}

#[test]
fn ac958_4_a_reused_address_follows_the_newest_registration() {
    let watch = PointerWatch::default();
    assert!(watch.watch(TAB_A, "web-1", "main"));
    watch.forget("web-1");
    assert_eq!(key_equivalent_route(&watch, TAB_A, Undo, || false), PageFirst);

    // 同じアドレスに、新しい Web のタブの view ができた。
    assert!(watch.watch(TAB_A, "web-7", "vellis-2"));
    assert_eq!(key_equivalent_route(&watch, TAB_A, Undo, must_not_ask), MenuFirst, "the newest Web tab at the address is menu-first");
    watch.forget_window("main");
    assert_eq!(key_equivalent_route(&watch, TAB_A, Undo, must_not_ask), MenuFirst, "forgetting the old window does not touch the new tab");
}

// ---------------------------------------------------------------------------
// AC-958-4 ネイティブのフックから使える形(閉包にして別のスレッドへ渡せる)
// ---------------------------------------------------------------------------

#[test]
fn ac958_4_the_route_can_be_handed_to_the_native_hook_as_a_closure() {
    fn hook<F: Fn(usize, KeyEquivalentKind, &dyn Fn() -> bool) -> KeyEquivalentRoute + Send + Sync + 'static>(f: F) -> F {
        f
    }
    let watch = Arc::new(PointerWatch::default());
    let shared = Arc::clone(&watch);
    let route = hook(move |view, kind, native_can: &dyn Fn() -> bool| key_equivalent_route(&shared, view, kind, native_can));

    assert_eq!(route(APP_MAIN, Undo, &|| false), PageFirst);
    assert_eq!(route(APP_MAIN, Undo, &|| true), MenuFirst);
    assert_eq!(route(APP_MAIN, Other, &|| false), MenuFirst);
    assert!(watch.watch(TAB_A, "web-1", "main"));
    assert_eq!(route(TAB_A, Undo, &|| false), MenuFirst, "the closure reads the registry as it is now, not a copy taken when it was made");

    let route = Arc::new(route);
    let other = Arc::clone(&route);
    let from_another_thread = std::thread::spawn(move || (other(TAB_A, Redo, &|| false), other(APP_MAIN, Redo, &|| false)))
        .join()
        .expect("route on another thread");
    assert_eq!(from_another_thread, (MenuFirst, PageFirst));
}
