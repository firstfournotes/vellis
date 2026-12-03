//! 要件76(ターミナル)段階1 の追補「長押しで繰り返す」(Issue #905)の受け入れテスト — Rust 側(docs/requirements/req-76.md
//! 「### 段階1 の追補: 長押しで繰り返す(2026-12-03・Issue #905)」)。
//!
//! 契約=ターミナルの中でキーを長押しすると、同じ文字を繰り返す(Terminal.app と同じ)。原因は macOS の press-and-hold
//! (`ApplePressAndHoldEnabled`・既定で有効)で、AppKit はこの値をプロセスが最初のキーを処理したときに 1 回だけ読む(スパイク
//! impl-905-spike.md)。作り=起動時(`run_app` の冒頭・Builder の前)に、macOS のときだけ NSUserDefaults の `registerDefaults:` で
//! `ApplePressAndHoldEnabled = NO` を登録する。登録は registration domain(メモリの中だけ)で、ディスクには書かない。利用者が
//! `defaults write <bundle id> ApplePressAndHoldEnabled -bool true` で明示すれば、そちらが勝つ。
//!
//! 効き目そのもの(長押しで 25 本届く)は本物のキー(HID の経路・ABC)でしか見えない。ここで機械判定するのは「起動の経路で、
//! 正しい API に、正しい値を、1 回だけ登録しているか」と「テストのプロセスの中で登録した結果が NSUserDefaults から読めるか」。
//!
//! ## implementer への契約(test-writer 決定 2026-12-03)
//!
//! ```text
//! src-tauri/src/terminal/mod.rs
//!   pub const PRESS_AND_HOLD_DEFAULTS_KEY: &str = "ApplePressAndHoldEnabled";
//!   pub fn disable_press_and_hold()
//!     // どの OS でも定義する(引数なし・戻り値なし)。本体の中を `#[cfg(target_os = "macos")]` で分け、macOS 以外は何もしない。
//!     // 関数そのものに `#[cfg(target_os = "macos")]` を付けない(lib.rs の呼び出しを cfg で分けずに済ませる)
//!     // macOS: `[[NSUserDefaults standardUserDefaults] registerDefaults:@{ PRESS_AND_HOLD_DEFAULTS_KEY: @NO }]`
//!     //   - キーは定数 PRESS_AND_HOLD_DEFAULTS_KEY を使う("ApplePressAndHoldEnabled" のリテラルは src/ の中で定数の宣言の 1 か所だけ)
//!     //   - `setBool:` / `setObject:` / `setValue:` / `setPersistentDomain:` / `synchronize` / `removeObjectForKey:` は使わない(ディスクに書かない)
//!     //   - registerDefaults の呼び出しはこの関数の本体の中に書く(別の関数へ逃がさない。走査がこの関数の本体を見る)
//!     //   - 書き方は `msg_send!`(print.rs の PDFKit と同じ型なしの流儀。feature を足さない)でも、objc2-foundation の feature
//!     //     `NSUserDefaults`・`NSDictionary`・`NSValue` を足した型付きの API でもよい。新しい crate は足さない(acceptance_req76 の
//!     //     ac76_17_* が [dependencies] / macOS の dependencies の集合と Cargo.lock の package を固定している。feature の追加は package を足さない)
//! src-tauri/src/lib.rs run_app
//!   `terminal::disable_press_and_hold();` を 1 回。`self_check::install_plan(plan);` の直後・`let builder = tauri::Builder::default()` より前。
//!   cfg で囲まない・閉包や setup の中に置かない。ほかの場所(commands・setup・RunEvent)から呼ばない
//!   フォーカスの出入り・窓の切り替え・終了時に戻す処理は書かない(切り替えは効かない・registration domain は消えるので戻すものがない)
//! Tauri command・TS 側の変更・features/mod.rs のフラグ: 足さない
//! ```
//!
//! ## 判断の記録(test-writer 2026-12-03)
//! - 置き場所は `terminal/mod.rs`(ブリーフは「既存のモジュール構成から選ぶ」)。効き目はアプリ全体だが、理由はターミナル(要件76)で、
//!   スパイクも terminal モジュールを挙げた。代案=`window/`(窓・AppKit の置き場)。テストはコンパイル時の import の経路が要るので固定した
//! - 関数は macOS 以外でも定義する(本体の中で cfg を分ける)。lib.rs の呼び出しを 1 行の素の文にして「Builder より前に 1 回」の走査を
//!   単純にするため。代案=関数と呼び出しの両方に `#[cfg(target_os = "macos")]`
//! - 「ディスクに書かない」の機械判定は 2 重: (1) 本体の走査で書き込み系のセレクタを禁じる、(2) プロセスの中で呼んだあと、このプロセスの
//!   persistent domain(`persistentDomainForName:` にプロセス名)に鍵が増えていないこと。読むだけで、テストは何も書かない
//! - 「呼んだあと boolForKey が false」は、利用者の明示(NSGlobalDomain またはこのプロセスの persistent domain に鍵がある)があれば
//!   そちらが勝つのが契約なので、明示が無いときだけ false を要求し、あるときは明示の値と一致することを要求する。登録そのものは
//!   `volatileDomainForName:NSRegistrationDomain` に `ApplePressAndHoldEnabled = NO` があることで見る(鍵が無いときも boolForKey は
//!   false を返すので、boolForKey だけでは「何もしていない」実装が通ってしまう)
//! - `NSRegistrationDomain` / `NSGlobalDomain` の定数は objc2-foundation の `NSUserDefaults` feature にあるが、値はどちらも同じ綴りの
//!   文字列なので、テストは feature を足さずに `NSString` で作る(実装がどちらの書き方でも緑になる)

use std::path::{Path, PathBuf};

use vellis_lib::terminal::PRESS_AND_HOLD_DEFAULTS_KEY;

// ---------------------------------------------------------------------------
// helpers(ソース走査)— acceptance_req76b.rs と同じ
// ---------------------------------------------------------------------------

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn read_source(rel: &str) -> String {
    let path = manifest_dir().join(rel);
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("cannot read {}: {}", path.display(), e))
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

fn lib_rs_code() -> String {
    strip_line_comments(include_str!("../src/lib.rs"))
}

fn terminal_mod_rs_code() -> String {
    strip_line_comments(&read_source("src/terminal/mod.rs"))
}

/// `src-tauri/src/**/*.rs`(相対パス・ソート済み・コメントを落としたもの)。
fn all_rust_sources() -> Vec<(String, String)> {
    fn walk(dir: &Path, base: &Path, out: &mut Vec<(String, String)>) {
        let mut entries: Vec<_> = std::fs::read_dir(dir)
            .unwrap_or_else(|e| panic!("cannot read {}: {}", dir.display(), e))
            .map(|e| e.expect("dir entry").path())
            .collect();
        entries.sort();
        for path in entries {
            if path.is_dir() {
                walk(&path, base, out);
            } else if path.extension().is_some_and(|ext| ext == "rs") {
                let rel = path.strip_prefix(base).expect("under src").to_string_lossy().replace('\\', "/");
                out.push((rel, strip_line_comments(&std::fs::read_to_string(&path).expect("read source"))));
            }
        }
    }
    let base = manifest_dir().join("src");
    let mut out = Vec::new();
    walk(&base, &base, &mut out);
    out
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

fn str_const<'a>(code: &'a str, name: &str) -> Option<&'a str> {
    let needle = format!("pub const {name}: &str = \"");
    let start = code.find(&needle)? + needle.len();
    let end = code[start..].find('"')? + start;
    Some(&code[start..end])
}

/// `pub fn name(` / `fn name(` の本体(対応する閉じ波括弧まで)。
fn fn_body<'a>(code: &'a str, name: &str) -> &'a str {
    let needle = format!("fn {name}(");
    let at = code.find(&needle).unwrap_or_else(|| panic!("source must define fn {name}("));
    let open = code[at..].find('{').expect("fn body") + at;
    let close = matching_close(code, open);
    &code[open..=close]
}

fn string_literals(code: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut in_str = false;
    let mut chars = code.chars();
    while let Some(c) = chars.next() {
        if in_str {
            match c {
                '\\' => {
                    cur.push(c);
                    if let Some(next) = chars.next() {
                        cur.push(next);
                    }
                }
                '"' => {
                    in_str = false;
                    out.push(std::mem::take(&mut cur));
                }
                _ => cur.push(c),
            }
        } else if c == '"' {
            in_str = true;
        }
    }
    out
}

fn squash(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace()).collect()
}

const FN_NAME: &str = "disable_press_and_hold";
const KEY: &str = "ApplePressAndHoldEnabled";

// ---------------------------------------------------------------------------
// 1. 定数の綴り
// ---------------------------------------------------------------------------

/// 1. `PRESS_AND_HOLD_DEFAULTS_KEY` は値固定・`pub const … &str` で terminal/mod.rs に宣言。
///    "ApplePressAndHoldEnabled" のリテラルは src/ の中でその宣言の 1 か所だけ(関数は定数を使う)。
#[test]
fn issue905_defaults_key_is_apple_press_and_hold_enabled() {
    assert_eq!(PRESS_AND_HOLD_DEFAULTS_KEY, KEY);
    let code = terminal_mod_rs_code();
    assert_eq!(
        str_const(&code, "PRESS_AND_HOLD_DEFAULTS_KEY"),
        Some(KEY),
        "terminal/mod.rs must declare `pub const PRESS_AND_HOLD_DEFAULTS_KEY: &str = \"{KEY}\"`"
    );
    let literal_sites: Vec<String> = all_rust_sources()
        .iter()
        .flat_map(|(rel, code)| string_literals(code).into_iter().filter(|s| s == KEY).map(move |_| rel.clone()))
        .collect();
    assert_eq!(literal_sites, vec!["terminal/mod.rs".to_string()], "the key literal appears once, at the const declaration");
}

// ---------------------------------------------------------------------------
// 2. 関数は registerDefaults を使い、ディスクに書く API を使わない
// ---------------------------------------------------------------------------

/// 2. `pub fn disable_press_and_hold()` は引数なし・どの OS でも定義され(関数に cfg を付けない)、本体の中で
///    `#[cfg(target_os = "macos")]` に分けて `standardUserDefaults` に `registerDefaults` で `PRESS_AND_HOLD_DEFAULTS_KEY` を登録する。
///    書き込み系(`setBool` / `setObject` / `setValue` / `setPersistentDomain` / `synchronize` / `removeObjectForKey`)は使わない。
///    `registerDefaults` は src/ の中でこの関数の本体にしか現れない。
#[test]
fn issue905_disable_press_and_hold_registers_defaults_in_memory_only() {
    let code = terminal_mod_rs_code();
    let signature = format!("pub fn {FN_NAME}()");
    assert!(code.contains(&signature), "terminal/mod.rs must define `{signature}` (no arguments)");
    assert!(
        !squash(&code).contains(&format!("#[cfg(target_os=\"macos\")]pubfn{FN_NAME}(")),
        "the function is defined on every OS; the macOS part lives inside its body"
    );
    assert_eq!(code.matches(&format!("fn {FN_NAME}(")).count(), 1, "defined exactly once");

    let body = fn_body(&code, FN_NAME);
    assert!(body.contains("target_os = \"macos\""), "the body is split by #[cfg(target_os = \"macos\")]: {body}");
    assert!(body.contains("standardUserDefaults"), "uses NSUserDefaults.standardUserDefaults: {body}");
    assert!(body.contains("registerDefaults"), "registers with registerDefaults: (registration domain, in memory): {body}");
    assert!(body.contains("PRESS_AND_HOLD_DEFAULTS_KEY"), "uses the const for the key: {body}");
    for forbidden in ["setBool", "setObject", "setValue", "setPersistentDomain", "synchronize", "removeObjectForKey"] {
        assert!(!body.contains(forbidden), "{forbidden} writes the persistent domain (disk); the body must not use it: {body}");
    }

    let inside = body.matches("registerDefaults").count();
    let everywhere: usize = all_rust_sources().iter().map(|(_, c)| c.matches("registerDefaults").count()).sum();
    assert_eq!(everywhere, inside, "registerDefaults appears in src/ only inside {FN_NAME}");
}

// ---------------------------------------------------------------------------
// 3. run_app は Builder より前に 1 回だけ呼ぶ
// ---------------------------------------------------------------------------

/// 3. `run_app` の本体で `terminal::disable_press_and_hold();` が 1 回、`tauri::Builder::default()` より前。cfg で囲まない。
///    src/ の中で `disable_press_and_hold(` は宣言と run_app の呼び出しの 2 か所だけ(ほかの場所から呼ばない)。
#[test]
fn issue905_run_app_calls_disable_press_and_hold_once_before_the_builder() {
    let lib = lib_rs_code();
    let body = fn_body(&lib, "run_app");
    let call = format!("{FN_NAME}(");
    assert_eq!(body.matches(&call).count(), 1, "run_app calls {FN_NAME}() exactly once: {body}");
    assert!(
        squash(body).contains(&format!("terminal::{FN_NAME}();")),
        "the call is the plain statement `terminal::{FN_NAME}();`"
    );
    assert!(
        !squash(body).contains(&format!("#[cfg(target_os=\"macos\")]terminal::{FN_NAME}(")),
        "the call is not wrapped in cfg (the function is a no-op elsewhere)"
    );
    let call_at = body.find(&call).expect("the call");
    let builder_at = body.find("tauri::Builder::default()").expect("run_app builds tauri::Builder::default()");
    assert!(call_at < builder_at, "{FN_NAME}() runs before the Builder is created (before the first key event can be processed)");
    let install_at = body.find("self_check::install_plan(plan)").expect("run_app keeps self_check::install_plan(plan) (要件72)");
    assert!(install_at < call_at, "{FN_NAME}() comes after install_plan, at the head of run_app");

    let everywhere: usize = all_rust_sources().iter().map(|(_, c)| c.matches(&call).count()).sum();
    assert_eq!(everywhere, 2, "{FN_NAME}( appears in src/ exactly twice: the definition and the call in run_app");
}

// ---------------------------------------------------------------------------
// 4. macOS: 実際に呼ぶと NSUserDefaults から NO が読める・ディスクには書かない
// ---------------------------------------------------------------------------

#[cfg(target_os = "macos")]
mod user_defaults {
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};
    use objc2_foundation::NSString;

    fn standard() -> Retained<AnyObject> {
        // SAFETY: `+[NSUserDefaults standardUserDefaults]` returns the shared, retained instance.
        unsafe { msg_send![class!(NSUserDefaults), standardUserDefaults] }
    }

    /// `dict[key]` を NSNumber として読み、`boolValue`。鍵が無ければ None。
    fn bool_in(dict: Option<Retained<AnyObject>>, key: &str) -> Option<bool> {
        let dict = dict?;
        let key = NSString::from_str(key);
        // SAFETY: `-[NSDictionary objectForKey:]` returns nil or the object; `-[NSNumber boolValue]` returns a BOOL.
        unsafe {
            let value: Option<Retained<AnyObject>> = msg_send![&*dict, objectForKey: &*key];
            let value = value?;
            Some(msg_send![&*value, boolValue])
        }
    }

    /// `volatileDomainForName:NSRegistrationDomain` の中の key(registerDefaults: が置く層)。
    pub(super) fn registered(key: &str) -> Option<bool> {
        let name = NSString::from_str("NSRegistrationDomain");
        // SAFETY: `-[NSUserDefaults volatileDomainForName:]` returns an NSDictionary (possibly empty).
        let dict: Option<Retained<AnyObject>> = unsafe { msg_send![&*standard(), volatileDomainForName: &*name] };
        bool_in(dict, key)
    }

    /// `persistentDomainForName:domain` の中の key(ディスクに書かれた層。NSGlobalDomain=`defaults write -g`)。
    pub(super) fn persisted(domain: &str, key: &str) -> Option<bool> {
        let name = NSString::from_str(domain);
        // SAFETY: `-[NSUserDefaults persistentDomainForName:]` returns an NSDictionary or nil.
        let dict: Option<Retained<AnyObject>> = unsafe { msg_send![&*standard(), persistentDomainForName: &*name] };
        bool_in(dict, key)
    }

    /// `objectForKey:` が nil でないか(無い鍵の boolForKey も NO なので、登録の有無はこちらで見る)。
    pub(super) fn has_object(key: &str) -> bool {
        let key = NSString::from_str(key);
        // SAFETY: `-[NSUserDefaults objectForKey:]` returns nil or the object.
        let value: Option<Retained<AnyObject>> = unsafe { msg_send![&*standard(), objectForKey: &*key] };
        value.is_some()
    }

    pub(super) fn bool_for_key(key: &str) -> bool {
        let key = NSString::from_str(key);
        // SAFETY: `-[NSUserDefaults boolForKey:]` returns a BOOL.
        unsafe { msg_send![&*standard(), boolForKey: &*key] }
    }

    /// このプロセスの defaults のドメイン名(バンドルの無いプロセスは実行ファイル名=processName)。
    pub(super) fn process_name() -> String {
        // SAFETY: `+[NSProcessInfo processInfo]` and `-processName` are documented, non-nil.
        unsafe {
            let info: Retained<AnyObject> = msg_send![class!(NSProcessInfo), processInfo];
            let name: Retained<NSString> = msg_send![&*info, processName];
            name.to_string()
        }
    }
}

/// 4. macOS: `disable_press_and_hold()` を呼ぶと、NSRegistrationDomain に `ApplePressAndHoldEnabled = NO` が入り、
///    `objectForKey:` は nil でなくなり、利用者の明示(NSGlobalDomain・このプロセスの persistent domain)が無ければ
///    `boolForKey:` は false(明示があればその値=利用者が勝つ)。このプロセスの persistent domain には鍵が増えない(ディスクに書かない)。
///    2 回呼んでも壊れない。テストは読むだけで、何も書かない。
#[cfg(target_os = "macos")]
#[test]
fn issue905_calling_it_registers_no_in_memory_and_writes_nothing_to_disk() {
    use vellis_lib::terminal::disable_press_and_hold;

    let key = PRESS_AND_HOLD_DEFAULTS_KEY;
    let me = user_defaults::process_name();
    let own_domain_before = user_defaults::persisted(&me, key);
    let global = user_defaults::persisted("NSGlobalDomain", key);

    disable_press_and_hold();
    disable_press_and_hold();

    assert_eq!(
        user_defaults::registered(key),
        Some(false),
        "registerDefaults: must put {key} = NO into NSRegistrationDomain (process {me})"
    );
    assert!(user_defaults::has_object(key), "after the call, objectForKey:{key} is no longer nil");
    assert_eq!(
        user_defaults::persisted(&me, key),
        own_domain_before,
        "the call must not touch this process's persistent domain ({me}): nothing is written to disk"
    );

    let effective = user_defaults::bool_for_key(key);
    match own_domain_before.or(global) {
        None => assert!(!effective, "with no explicit user setting, boolForKey:{key} reads NO after the call"),
        Some(explicit) => assert_eq!(effective, explicit, "an explicit `defaults write` wins over the registration"),
    }
}
