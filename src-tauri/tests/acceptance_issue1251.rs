//! Issue #1251 の受け入れテスト — SpaceMouse の入力源を選ぶとき、HID の初期化を
//! メインスレッドで行わない
//!
//! `hidapi::HidApi::new()` は macOS で呼び出したスレッドの RunLoop を回す(`hid_enumerate` の
//! `process_pending_events`)。`spacemouse::start` は Tauri の `setup`(メインスレッド・tao の
//! callback のロックを持ったまま)から呼ばれるので、その中で呼ぶと窓の描画が割り込んで同じ
//! ロックを取りに行き、起動が固まる(macOS 27.3.1・3DxWare の SDK が使えない Mac)。
//!
//! 判定は `spacemouse.rs` のソース走査で行う(固まるかどうかは描画の割り込みの時機と SDK の
//! 可否で決まり、単体テストでは起こせない。実機の確かめは Issue のコメント)。
//!
//! - `HidApi::new` を呼ぶのは読みスレッドの本体 `reader_loop` だけ
//! - `src-tauri/src` で hidapi を使うのは `spacemouse.rs` だけ
//! - `reader_loop` を呼ぶのは `spawn_reader` が立てる `spacemouse-hid` のスレッドの中だけ
//! - SDK が使えないときは、`start` が事前の確認なしに `spawn_reader` へ進む

use std::path::{Path, PathBuf};

const SPACEMOUSE_RS: &str = include_str!("../src/spacemouse.rs");

fn code() -> String {
    strip_comments(SPACEMOUSE_RS)
}

/// 行コメント(`//`・`///`・`//!`)を落としたソース。
fn strip_comments(source: &str) -> String {
    source
        .lines()
        .map(|line| line.split("//").next().unwrap_or(""))
        .collect::<Vec<_>>()
        .join("\n")
}

/// `fn <name>` の本体(最初の `{` から対応する `}` まで)。
fn body_of(code: &str, name: &str) -> String {
    let at = [format!("fn {name}("), format!("fn {name}<")]
        .iter()
        .find_map(|head| code.find(head.as_str()))
        .unwrap_or_else(|| panic!("spacemouse.rs に fn {name} が無い"));
    let open = at + code[at..].find('{').expect("関数の本体");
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
    panic!("fn {name} の本体が閉じていない");
}

#[test]
fn hid_api_is_created_only_on_the_reader_thread() {
    let code = code();
    assert_eq!(
        code.matches("HidApi::new").count(),
        1,
        "HidApi::new は RunLoop を回すので、読みスレッドの外で呼ばない(Issue #1251)"
    );
    assert!(body_of(&code, "reader_loop").contains("HidApi::new"));
}

#[test]
fn reader_loop_runs_only_on_its_own_thread() {
    let code = code();
    // 定義の 1 つと、呼び出しの 1 つ。
    assert_eq!(code.matches("reader_loop").count(), 2);
    let spawn = body_of(&code, "spawn_reader");
    let thread = spawn.find("std::thread::Builder::new()").expect("専用のスレッドを立てる");
    let closure = spawn.find(".spawn(move ||").expect("スレッドの本体");
    let call = spawn.find("reader_loop(").expect("spawn_reader が reader_loop を動かす");
    assert!(thread < closure && closure < call);
}

#[test]
fn start_goes_to_the_reader_without_probing_hid() {
    let start = body_of(&code(), "start");
    assert!(start.contains("spawn_reader("), "SDK が使えなければ raw HID の読みへ進む");
    assert!(
        !start.contains("raw_hid_available"),
        "start(メインスレッド)で HID を事前に確かめない"
    );
}

/// `dir` の下の `.rs` をすべて集める。
fn rust_files(dir: &Path, out: &mut Vec<PathBuf>) {
    for entry in std::fs::read_dir(dir).expect("src を読む") {
        let path = entry.expect("src の項目").path();
        if path.is_dir() {
            rust_files(&path, out);
        } else if path.extension().is_some_and(|ext| ext == "rs") {
            out.push(path);
        }
    }
}

#[test]
fn hidapi_is_used_only_in_spacemouse_rs() {
    let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut files = Vec::new();
    rust_files(&src, &mut files);
    let users: Vec<PathBuf> = files
        .into_iter()
        .filter(|path| {
            let text = std::fs::read_to_string(path).expect("ソースを読む");
            strip_comments(&text).contains("hidapi::")
        })
        .collect();
    assert_eq!(users, [src.join("spacemouse.rs")]);
}
