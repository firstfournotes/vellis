//! 要件130(ショートカットキーの一覧)の受け入れテスト — **本物のメニュー(macOS の NSMenu)** と一覧の一致
//! (docs/requirements/req-130.md 契約1・契約3 の 1 / AC-130-1・AC-130-3)。
//!
//! `menu::build` で組み立てたメニューを `App::set_menu` で macOS に渡し、`NSApp.mainMenu` を上から歩いて「題・キー・修飾」を
//! 読む。一覧のもとになる `menu::menu_shortcuts` の答えが、それと **集合も並びも** 同じことを見る。手で書いた表とは比べない
//! (メニューのショートカットが変われば、このテストの期待も一緒に変わる)。
//!
//! ## 実装への約束(test-writer が決めた形。implementer はこれに従う)
//! `vellis_lib::menu`(`src-tauri/src/menu.rs`)
//! - `pub fn menu_shortcuts<R: Runtime>(menu: &Menu<R>) -> Vec<MenuShortcutGroup>`: 今のメニューの、ショートカットの付いた項目を
//!   メニューの順に。1 番上のメニュー 1 つに 1 組(ショートカットの付いた項目が無いメニューの組は出さない)
//! - `pub struct MenuShortcutGroup { pub title: String, pub items: Vec<MenuShortcut> }`(`title`= メニューの名前。`Vellis`・`File` …)
//! - `pub struct MenuShortcut { pub label: String, pub accelerator: String }`
//!   - `label`= 項目の文字。サブメニューの項目はサブメニューの名前を ` ▸ ` でつないで前に付ける(`Alerts ▸ Show All Alerts`)
//!   - `accelerator`= Tauri のアクセラレータの綴り(`CmdOrCtrl+Shift+N`)。画面の書き方(`Shift + Command + N` など)に直すのは
//!     フロントの `formatKeys` だけ。綴りの揺れ(`Cmd` / `CmdOrCtrl`・`/` / `Slash`)はこのテストは区別しない
//! - macOS が付ける標準の項目(Hide・Quit・Undo・Copy・Minimize …)も、メニューにあってキーが付いていれば載せる
//! - `pub fn attach_help_menu_to_nsapp<R: Runtime>(menu: &Menu<R>)`: `attach_windows_menu_to_nsapp` と同じ形。`set_menu` の後に呼ぶと
//!   Help のサブメニューが `NSApp.helpMenu` になる(項目の検索の欄は macOS が付ける)
//!
//! ## このファイルだけ `harness = false` の理由(判断の記録 test-writer 2026-12-22)
//! - muda のメニューは main スレッドでしか作れず(`MainThreadMarker`)、libtest は各テストを別のスレッドで走らせる。
//!   `src-tauri/Cargo.toml` に `[[test]] name = "acceptance_req130_menu"・harness = false` を足し、この `main` で走らせる
//!   (テストの登録だけ。依存は足していない。objc2・objc2-foundation・muda・tauri の test は今ある依存)
//! - Tauri にも muda にも項目のアクセラレータを読む口が無い(付ける `set_accelerator` だけ)。だからソースの走査でなく、
//!   macOS が実際に持っているキー(`keyEquivalent`)を正とした。これなら標準の項目のキーも確かめられる
//! - 窓は作らない・画面には出さない(MockRuntime。イベントの輪を回さない)。設定ファイルは `build` が View ▸ Appearance のチェックのために
//!   読むことがあるだけで、キーも並びもそれに左右されない(環境変数は書き換えない=要件65 追補b の決まり)

#[cfg(not(target_os = "macos"))]
fn main() {
    println!("acceptance_req130_menu: macOS only");
}

#[cfg(target_os = "macos")]
fn main() {
    mac::run();
}

#[cfg(target_os = "macos")]
mod mac {
    use std::str::FromStr;

    use muda::accelerator::{Accelerator, Code, Modifiers};
    use objc2::msg_send;
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject};
    use objc2_foundation::NSString;
    use vellis_lib::menu;

    /// 修飾キー。NSEventModifierFlags の並び(Shift・Control・Option・Command)。
    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    struct Mods {
        shift: bool,
        control: bool,
        option: bool,
        command: bool,
    }

    /// ショートカットの付いた 1 項目。
    #[derive(Clone, Debug, PartialEq, Eq)]
    struct Entry {
        menu: String,
        label: String,
        key: String,
        mods: Mods,
    }

    fn title_of(object: &AnyObject) -> String {
        let title: Retained<NSString> = unsafe { msg_send![object, title] };
        title.to_string()
    }

    fn items_of(ns_menu: &AnyObject) -> Vec<Retained<AnyObject>> {
        let count: isize = unsafe { msg_send![ns_menu, numberOfItems] };
        (0..count).map(|i| unsafe { msg_send![ns_menu, itemAtIndex: i] }).collect()
    }

    fn submenu_of(item: &AnyObject) -> Option<Retained<AnyObject>> {
        unsafe { msg_send![item, submenu] }
    }

    /// `ns_menu` の項目を上から。サブメニューは名前を前に付けて中へ入る。
    fn walk(top: &str, prefix: &str, ns_menu: &AnyObject, out: &mut Vec<Entry>) {
        for item in items_of(ns_menu) {
            let label = format!("{prefix}{}", title_of(&item));
            if let Some(sub) = submenu_of(&item) {
                walk(top, &format!("{label} ▸ "), &sub, out);
                continue;
            }
            let key: Retained<NSString> = unsafe { msg_send![&*item, keyEquivalent] };
            let key = key.to_string();
            if key.is_empty() {
                continue;
            }
            let mask: usize = unsafe { msg_send![&*item, keyEquivalentModifierMask] };
            let mods = Mods {
                shift: mask & (1 << 17) != 0,
                control: mask & (1 << 18) != 0,
                option: mask & (1 << 19) != 0,
                command: mask & (1 << 20) != 0,
            };
            out.push(Entry { menu: top.to_string(), label, key, mods });
        }
    }

    /// アクセラレータの綴り → macOS のキー(muda が `keyEquivalent` に入れる字)と修飾。
    fn parse(accelerator: &str) -> (String, Mods) {
        let parsed = Accelerator::from_str(accelerator)
            .unwrap_or_else(|e| panic!("{accelerator:?} must be an accelerator Tauri can parse: {e}"));
        let mods = parsed.modifiers();
        let key = match parsed.key() {
            Code::Comma => ",".to_string(),
            Code::Minus => "-".to_string(),
            Code::Period => ".".to_string(),
            Code::Equal => "=".to_string(),
            Code::Semicolon => ";".to_string(),
            Code::Slash => "/".to_string(),
            Code::Backslash => "\\".to_string(),
            Code::Quote => "'".to_string(),
            Code::Backquote => "`".to_string(),
            Code::BracketLeft => "[".to_string(),
            Code::BracketRight => "]".to_string(),
            Code::Space => " ".to_string(),
            Code::Tab => "⇥".to_string(),
            Code::Escape => "\u{1b}".to_string(),
            Code::Enter => "\u{3}".to_string(),
            Code::Backspace => "\u{8}".to_string(),
            Code::Delete => "\u{7f}".to_string(),
            Code::Home => "\u{F729}".to_string(),
            Code::End => "\u{F72B}".to_string(),
            Code::PageUp => "\u{F72C}".to_string(),
            Code::PageDown => "\u{F72D}".to_string(),
            Code::ArrowUp => "\u{F700}".to_string(),
            Code::ArrowDown => "\u{F701}".to_string(),
            Code::ArrowLeft => "\u{F702}".to_string(),
            Code::ArrowRight => "\u{F703}".to_string(),
            code => {
                let name = code.to_string();
                match name.strip_prefix("Key").or_else(|| name.strip_prefix("Digit")) {
                    Some(one) => one.to_lowercase(),
                    None => panic!("{accelerator:?}: add {name} to this test's table"),
                }
            }
        };
        let mods = Mods {
            shift: mods.contains(Modifiers::SHIFT),
            control: mods.contains(Modifiers::CONTROL),
            option: mods.contains(Modifiers::ALT),
            command: mods.contains(Modifiers::SUPER),
        };
        (key, mods)
    }

    pub fn run() {
        let app = tauri::test::mock_app();
        let built = menu::build(app.handle()).expect("menu::build");
        let owner = built.clone();
        app.set_menu(built).expect("set_menu");
        menu::attach_windows_menu_to_nsapp(&owner);
        menu::attach_help_menu_to_nsapp(&owner);

        let class = AnyClass::get(c"NSApplication").expect("NSApplication");
        let ns_app: Retained<AnyObject> = unsafe { msg_send![class, sharedApplication] };
        let main_menu: Option<Retained<AnyObject>> = unsafe { msg_send![&*ns_app, mainMenu] };
        let main_menu = main_menu.expect("NSApp.mainMenu after set_menu");
        let bar = items_of(&main_menu);

        // --- AC-130-1: 並びは 8 つで最後が Help・項目は Keyboard Shortcuts(Command + /)の 1 つ ---
        let titles: Vec<String> = bar.iter().map(|item| title_of(item)).collect();
        assert_eq!(
            titles,
            ["Vellis", "File", "Edit", "Format", "View", "Go", "Window", "Help"],
            "AC-130-1: the menu bar, Help last"
        );
        let help = submenu_of(bar.last().unwrap()).expect("Help is a menu");
        assert_eq!(
            items_of(&help).iter().map(|item| title_of(item)).collect::<Vec<_>>(),
            ["Keyboard Shortcuts"],
            "AC-130-1: Help holds one item"
        );

        // --- AC-130-1: macOS の Help のメニューとして登録されている ---
        let ns_help: Option<Retained<AnyObject>> = unsafe { msg_send![&*ns_app, helpMenu] };
        let ns_help = ns_help.expect("AC-130-1: NSApp.helpMenu is set after attach_help_menu_to_nsapp");
        assert_eq!(
            Retained::as_ptr(&ns_help),
            Retained::as_ptr(&help),
            "AC-130-1: NSApp.helpMenu is the Help menu of the bar"
        );

        // --- AC-130-3: 本物のメニューの、キーの付いた項目 ---
        let mut wanted = Vec::new();
        for item in &bar {
            let top = title_of(item);
            walk(&top, "", &submenu_of(item).expect("a menu"), &mut wanted);
        }
        // 歩き方そのものの確かめ(標準の項目・サブメニューの項目・矢印を拾えている)
        let command = Mods { shift: false, control: false, option: false, command: true };
        for (menu, label, key, mods) in [
            ("Vellis", "Quit Vellis", "q", command),
            ("File", "New Window", "n", command),
            ("Edit", "Copy", "c", command),
            ("View", "Alerts ▸ Show All Alerts", "a", Mods { option: true, ..command }),
            ("Window", "Focus Group Left", "\u{F702}", Mods { option: true, ..command }),
            ("Help", "Keyboard Shortcuts", "/", command),
        ] {
            let entry = Entry { menu: menu.into(), label: label.into(), key: key.into(), mods };
            assert!(wanted.contains(&entry), "AC-130-1/3: the menu bar holds {entry:?}");
        }
        assert_eq!(
            wanted.iter().filter(|e| e.key == "/" && e.mods == command).count(),
            1,
            "AC-130-1: Command + / belongs to one item"
        );

        let groups = menu::menu_shortcuts(&owner);
        let mut got = Vec::new();
        for group in &groups {
            assert!(!group.items.is_empty(), "AC-130-3: no empty group: {:?}", group.title);
            for item in &group.items {
                let (key, mods) = parse(&item.accelerator);
                got.push(Entry { menu: group.title.clone(), label: item.label.clone(), key, mods });
            }
        }
        let missing: Vec<_> = wanted.iter().filter(|e| !got.contains(e)).collect();
        assert!(missing.is_empty(), "AC-130-3: in the menu but not in the list: {missing:#?}");
        let extra: Vec<_> = got.iter().filter(|e| !wanted.contains(e)).collect();
        assert!(extra.is_empty(), "AC-130-3: in the list but not in the menu: {extra:#?}");
        assert_eq!(got, wanted, "AC-130-3: the list is in the order of the menu");
        assert_eq!(
            groups.iter().map(|g| g.title.as_str()).collect::<Vec<_>>(),
            titles,
            "AC-130-3: one group for each menu, in the order of the menu bar"
        );

        // --- AC-130-3: 今のメニューから集める(項目を外せば一覧からも消える。前に集めた表を持ち回らない) ---
        let first_help = owner
            .get(menu::HELP_MENU_ID)
            .and_then(|kind| kind.as_submenu().cloned())
            .expect("menu::HELP_MENU_ID is the Help menu's id");
        let item = first_help.get(menu::KEYBOARD_SHORTCUTS_ITEM_ID).expect("menu::KEYBOARD_SHORTCUTS_ITEM_ID is in Help");
        first_help.remove(&item).expect("remove");
        let after = menu::menu_shortcuts(&owner);
        assert!(
            !after.iter().any(|g| g.items.iter().any(|i| i.label == "Keyboard Shortcuts")),
            "AC-130-3: an item taken out of the menu is not listed"
        );
        assert_eq!(after.iter().map(|g| g.items.len()).sum::<usize>(), wanted.len() - 1, "AC-130-3: the others stay");

        println!("acceptance_req130_menu: ok ({} shortcuts)", wanted.len());
    }
}
