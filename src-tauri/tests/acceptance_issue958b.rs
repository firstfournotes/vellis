//! Issue #958(1 件目): コードの面(CodeMirror)で、本物の Command + Z を何回押しても途中から元に戻らなくなる — Rust のソースの走査
//! (配線と、Web のタブの守りを緩めないこと)。キーの種類と振り分けの判定そのもの(AC-958-1・AC-958-4)は acceptance_issue958.rs。
//! 周回 2 で直した(周回 1 の「アプリの webview なら何でもページが先」は、Command + S・C・V などのメニューのショートカットを全部止めた)。
//!
//! 見る受け入れ:
//! - **AC-958-2** 配線: wry の webview のクラスの `performKeyEquivalent:` を、ネイティブ(`src-tauri/src/web_tab/native.rs` の
//!   `pub mod key_equivalent { … }`)で 1 回だけ包む。包んだ実装は、受け手の view について、来た NSEvent の `charactersIgnoringModifiers`・
//!   `modifierFlags` を読んでキーの種類(`key_equivalent_kind`)を決め、取り消し / やり直しのときだけその view の `undoManager` の
//!   `canUndo` / `canRedo` を聞き、振り分け(`key_equivalent_route` → `KeyEquivalentRoute`)で、`PageFirst` なら WKWebView 本来の実装
//!   (wry のクラスの親クラス=ページが先)、`MenuFirst` なら wry の実装(元の実装=メニューが先)を、受け取った引数のまま呼び、その答え
//!   (BOOL)を返す。ページが先を自分では選ばない(振り分けの答えでだけ選ぶ)。包むのはアプリの webview ができる経路(lib.rs の `setup` /
//!   `on_page_load` / `on_webview_ready` / `on_window_event` から)で、Web のタブを作るときだけではない。包めなかったら warn のログ
//! - **AC-958-3** 守り: `performKeyEquivalent`・NSEvent のキーの読み取り・`undoManager` に触るコードは native.rs の key_equivalent の
//!   中だけ・それを使う所は macOS だけ(依存と objc2 の features を足さないことは acceptance_issue926b.rs の
//!   `ac926_3_no_dependency_and_no_objc_feature_is_added_for_the_press` が Cargo.toml を毎回読んで見ている。ここでは重ねない)
//!
//! このファイルは今ある口だけを import するので、実装の前でもコンパイルできる。配線の走査は未実装で赤、守りの一部は最初から緑。
//! 走査の道具は acceptance_issue926b.rs の写し(コメントを落とし、文字列・文字のリテラルの中身を空白にしてから括弧を数える)。
//!
//! ## 実装が満たす口(test-writer 決定 2026-12-09・周回 2。純粋な判定 `key_equivalent_kind`・`key_equivalent_route`・`KeyEquivalentKind`・
//! `KeyEquivalentRoute` は acceptance_issue958.rs の冒頭)
//!
//! ```text
//! src-tauri/src/web_tab/native.rs(macOS だけ。mod.rs の `#[cfg(target_os = "macos")] pub mod native;` のまま)
//!   pub mod key_equivalent { … }   // pointer_probe の隣。`performKeyEquivalent`・`charactersIgnoringModifiers`・`modifierFlags`・
//!                                  // `undoManager`・`canUndo`・`canRedo` の綴りは src-tauri/src の中でここにしか無い
//!     - webview のクラス(wry の WKWebView の子クラス。`msg_send![wk, class]` で引く=KVO の isa ではない)の `performKeyEquivalent:` を、
//!       objc2 の実行時の関数(`ffi::method_setImplementation` / `class_replaceMethod` / `class_addMethod` のどれか)で包む。
//!       1 回だけ(`OnceLock` / `Once`)。新しい依存・objc2 の features は足さない(型なしの msg_send! と ffi で書く)
//!     - 包んだ実装は `extern "C-unwind" fn …(this, cmd, event) -> Bool`(名前は自由。BOOL を返す)。
//!       1) `msg_send![event, charactersIgnoringModifiers]`(NSString → UTF-8。nil なら空)と `msg_send![event, modifierFlags]`(usize)を
//!          読み、`crate::web_tab::key_equivalent_kind(chars, flags)` で種類を決める
//!       2) 受け手 `this` のアドレス(`this as usize`)・種類・「ネイティブが使えるか」を遅延して答える閉包(`msg_send![this, undoManager]`
//!          の `canUndo`(Undo)/ `canRedo`(Redo)。undoManager が nil なら false)で、振り分けを引く(外から受け取った閉包 → 
//!          `key_equivalent_route`)。閉包が無い・panic したら `MenuFirst`
//!       3) `KeyEquivalentRoute::PageFirst` なら WKWebView 本来の実装(wry のクラスの親クラスの実装)、`KeyEquivalentRoute::MenuFirst`
//!          なら包む前の実装(wry の)を、受け取った引数のまま(`original(this, cmd, event)` の形)呼ぶ
//!     - 振り分けは外から閉包で受け取る(推奨: `pub unsafe fn install_from(wk: *mut AnyObject, route: impl Fn(usize, KeyEquivalentKind,
//!       &dyn Fn() -> bool) -> KeyEquivalentRoute + Send + Sync + 'static) -> bool`。名前・形は自由)。包めなかった道(メソッドが無い・
//!       親の実装が無い)では module の中で `tracing::warn!`
//!
//! src-tauri/src/(web_tab/mod.rs・lib.rs など)
//!   - `key_equivalent::…(…)` を呼ぶ所は `#[cfg(target_os = "macos")]` の付いた項目か文の中
//!   - その呼び出しへ、lib.rs の `.setup(…)` / `.on_page_load(…)` / `.on_webview_ready(…)` / `.on_window_event(…)` の閉包から
//!     (名前で 4 段まで)たどり着く=アプリの webview ができたときに入る(Web のタブを作るときだけ、ではない)
//!   - 閉包の中身は `key_equivalent_route(&<WebTabs の pointers>, view, kind, native_can)`(`key_equivalent_route(` と
//!     `key_equivalent_kind(` が定義の外で呼ばれている)
//! ```
//!
//! ## 判断の記録(test-writer 2026-12-09)
//! - native.rs の中の置き場は `pub mod key_equivalent` にした(wry のクラスを包むコードを frame_probe・pointer_probe と同じ所に集める。
//!   Web のタブの登録簿で振り分けるので web_tab/ に置く)。代案= window/ の下の新しい macOS 専用のファイル(アプリの窓の話として
//!   置く)は、objc2 の実行時の差し替えが 2 か所に散るので採らない
//! - 「1 回だけ」は `OnceLock`(か `Once`)が module にあることで見る。2 回目の差し替えは元の実装を自分自身にして無限の再帰になるので、
//!   実装が必ず守る形にした
//! - 「包めなかったら warn」は module の中の `warn!` で見る(pointer_probe の「has no mouseDown:」と同じ。呼ぶ側にも出してよい)
//! - 入れる場所は lib.rs の Builder の閉包から名前でたどる(4 段まで。名前の衝突で遠くへ届いて緑になるのを抑える)。窓ごとに入れる
//!   必要は無い(クラスに 1 回入れれば、後から作る窓・Web のタブの view にも効く)
//! - Web のタブへ wry の実装を回すこと(要件93 のまま)と、アプリの webview へ親の実装を回すことの対応(どちらの腕がどちらを呼ぶか)は、
//!   走査では名前でしか見られないので、両方の変種の名前・親クラスへの参照・引数のままの呼び出しがあることまでを見る。どちらがどちらかは
//!   実機の自動操作(req74 の gate 11 `undo all the way`=アプリの webview でページが先・Command + S などのメニューのショートカット)で見る
//! - 実装の推奨(テストでは固定しない): 包んだ実装の中の閉包の呼び出しは `catch_unwind` で包む(pointer_probe と同じ。Objective-C を
//!   越えて panic を投げない)
//! - 周回 2: 「ページが先を自分では選ばない」は、module の中の `PageFirst` が比べる所(match の腕・`==` / `!=`・`matches!`・`use`)にしか
//!   現れないことで見る(周回 1 の実装もこれは満たす=最初から緑の守り)。周回 1 の不具合(全部ページが先)の再発は、純粋な判定
//!   (Other → MenuFirst)と、この守りとで抑える
//! - 周回 2: Undo に `canUndo`・Redo に `canRedo` を対応させること、`undoManager` を受け手の view に聞くこと、Undo / Redo のときだけ
//!   聞くこと(遅延の閉包の中で聞くこと)は、走査では形が定まらないので、綴りが module にあることまでを見る。聞く・聞かないの分かれ目は
//!   純粋な判定(`native_can` を呼ぶのは Undo / Redo のアプリの webview だけ)の単体テストで見る。対応の取り違えは実機の gate 11
//!   (取り消し)で見る(やり直しの取り違えは試用での確認に回す)
//! - 周回 2: NSEvent の読み取りは native.rs の中に置く(AC-958-3 の守りを NSEvent の綴りにも広げた)。純粋な種類の判定は mod.rs に置き、
//!   ネイティブはその関数を呼ぶ(判定を native.rs に書き写さない)

use std::path::{Path, PathBuf};

// ---------------------------------------------------------------------------
// helpers — ソースを読む
// ---------------------------------------------------------------------------

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn read(rel: &str) -> String {
    let path = manifest_dir().join(rel);
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("cannot read {}: {}", path.display(), e))
}

fn is_ident(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

fn fill(buf: &mut [u8], from: usize, to: usize) {
    for b in &mut buf[from..to] {
        if *b != b'\n' {
            *b = b' ';
        }
    }
}

/// (コメントを空白にしたもの, さらに文字列・文字のリテラルの中身も空白にしたもの)。どちらもバイトの位置は原文と同じ。
fn blank(src: &str) -> (String, String) {
    let bytes = src.as_bytes();
    let n = bytes.len();
    let mut code = bytes.to_vec();
    let mut bare = bytes.to_vec();
    let mut i = 0;
    while i < n {
        let c = bytes[i];
        let next = bytes.get(i + 1).copied();
        if c == b'/' && next == Some(b'/') {
            let end = bytes[i..].iter().position(|b| *b == b'\n').map_or(n, |p| i + p);
            fill(&mut code, i, end);
            fill(&mut bare, i, end);
            i = end;
        } else if c == b'/' && next == Some(b'*') {
            let mut depth = 1;
            let mut j = i + 2;
            while j < n && depth > 0 {
                if bytes[j] == b'/' && bytes.get(j + 1) == Some(&b'*') {
                    depth += 1;
                    j += 2;
                } else if bytes[j] == b'*' && bytes.get(j + 1) == Some(&b'/') {
                    depth -= 1;
                    j += 2;
                } else {
                    j += 1;
                }
            }
            let end = j.min(n);
            fill(&mut code, i, end);
            fill(&mut bare, i, end);
            i = end;
        } else if c == b'"' {
            // r"…" / r#"…"# は、手前の r と # の数で終わりが決まる。
            let mut hashes = 0;
            let mut k = i;
            while k > 0 && bytes[k - 1] == b'#' {
                hashes += 1;
                k -= 1;
            }
            let raw = k > 0
                && bytes[k - 1] == b'r'
                && (k < 2 || !is_ident(bytes[k - 2]) || (bytes[k - 2] == b'b' && (k < 3 || !is_ident(bytes[k - 3]))));
            let mut j = i + 1;
            if raw {
                while j < n {
                    if bytes[j] == b'"' && bytes[j + 1..].iter().take(hashes).filter(|b| **b == b'#').count() == hashes {
                        break;
                    }
                    j += 1;
                }
            } else {
                while j < n && bytes[j] != b'"' {
                    if bytes[j] == b'\\' {
                        j += 1;
                    }
                    j += 1;
                }
            }
            let end = j.min(n);
            fill(&mut bare, i + 1, end);
            i = (end + 1 + if raw { hashes } else { 0 }).min(n);
        } else if c == b'\'' {
            // 文字のリテラル('x'・'\n'・'\'')。ライフタイム('a)は触らない。
            if next == Some(b'\\') {
                let mut j = i + 3;
                while j < n && bytes[j] != b'\'' {
                    j += 1;
                }
                let end = j.min(n);
                fill(&mut bare, i + 1, end);
                i = (end + 1).min(n);
            } else if let Some(ch) = src[i + 1..].chars().next() {
                let after = i + 1 + ch.len_utf8();
                if bytes.get(after) == Some(&b'\'') {
                    fill(&mut bare, i + 1, after);
                    i = after + 1;
                } else {
                    i += 1;
                }
            } else {
                i += 1;
            }
        } else {
            i += 1;
        }
    }
    (String::from_utf8(code).expect("still UTF-8"), String::from_utf8(bare).expect("still UTF-8"))
}

/// 1 つのソース。`code`=コメントを空白にしたもの(文字列は残る)・`bare`=文字列と文字の中身も空白にしたもの(位置は同じ)。
struct Source {
    /// `src-tauri/src` からの相対パス(`web_tab/mod.rs`)。
    rel: String,
    code: String,
    bare: String,
}

impl Source {
    fn of(rel: &str, text: &str) -> Source {
        let (code, bare) = blank(text);
        Source { rel: rel.to_string(), code, bare }
    }
}

/// `src-tauri/src/**/*.rs`(相対パスの順)。
fn all_sources() -> Vec<Source> {
    fn walk(dir: &Path, base: &Path, out: &mut Vec<Source>) {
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
                out.push(Source::of(&rel, &std::fs::read_to_string(&path).expect("read source")));
            }
        }
    }
    let base = manifest_dir().join("src");
    let mut out = Vec::new();
    walk(&base, &base, &mut out);
    out
}

fn source(rel: &str) -> Source {
    Source::of(rel, &read(&format!("src/{rel}")))
}

fn squash(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace()).collect()
}

// ---------------------------------------------------------------------------
// helpers — 括弧・関数・呼び出し(`bare` の上で数える)
// ---------------------------------------------------------------------------

fn skip_ws(bytes: &[u8], mut i: usize) -> usize {
    while i < bytes.len() && bytes[i].is_ascii_whitespace() {
        i += 1;
    }
    i
}

/// `open` の括弧に対応する閉じ括弧の位置。
fn close_of(bare: &str, open: usize) -> Option<usize> {
    let mut depth = 0usize;
    for (i, b) in bare.bytes().enumerate().skip(open) {
        match b {
            b'(' | b'[' | b'{' => depth += 1,
            b')' | b']' | b'}' => {
                depth = depth.checked_sub(1)?;
                if depth == 0 {
                    return Some(i);
                }
            }
            _ => {}
        }
    }
    None
}

/// 語として現れる位置(`foo_bar` の中の `bar` には当たらない)。
fn word_positions(text: &str, word: &str) -> Vec<usize> {
    let bytes = text.as_bytes();
    text.match_indices(word)
        .map(|(i, _)| i)
        .filter(|&i| (i == 0 || !is_ident(bytes[i - 1])) && bytes.get(i + word.len()).is_none_or(|b| !is_ident(*b)))
        .collect()
}

/// `name(…)` / `x.name(…)` / `path::name(…)` / `name::<T>(…)` の呼び出しの位置(`mem::forget` は数えない)。
fn call_positions(text: &str, name: &str) -> Vec<usize> {
    let bytes = text.as_bytes();
    word_positions(text, name)
        .into_iter()
        .filter(|&i| {
            let j = skip_ws(bytes, i + name.len());
            let called = bytes.get(j) == Some(&b'(') || text[j..].starts_with("::<");
            called && !text[..i].ends_with("mem::")
        })
        .collect()
}

fn calls(text: &str, name: &str) -> bool {
    !call_positions(text, name).is_empty()
}

/// 関数の定義(位置は渡した文字列の中)。
#[derive(Clone, Debug)]
struct FnDef {
    name: String,
    /// `fn` の位置。
    at: usize,
    /// 引数の括弧の中。
    params: (usize, usize),
    /// 本体の波括弧の中。
    body: (usize, usize),
}

/// 本体を持つ `fn <name>…(…) … { … }` を全部(入れ子の関数も)。`fn(…)` の型・本体の無い宣言は拾わない。
fn fn_defs(bare: &str) -> Vec<FnDef> {
    let bytes = bare.as_bytes();
    let n = bytes.len();
    let mut out = Vec::new();
    let mut search = 0;
    while let Some(rel) = bare[search..].find("fn ") {
        let at = search + rel;
        search = at + 3;
        if at > 0 && is_ident(bytes[at - 1]) {
            continue;
        }
        let name_at = skip_ws(bytes, at + 3);
        let mut i = name_at;
        while i < n && is_ident(bytes[i]) {
            i += 1;
        }
        if i == name_at {
            continue;
        }
        let name = bare[name_at..i].to_string();
        i = skip_ws(bytes, i);
        if i < n && bytes[i] == b'<' {
            // 総称の引数(`->` の `>` は数えない)。
            let mut depth = 0usize;
            while i < n {
                match bytes[i] {
                    b'<' => depth += 1,
                    b'>' if bytes[i - 1] != b'-' => {
                        depth = depth.saturating_sub(1);
                        if depth == 0 {
                            i += 1;
                            break;
                        }
                    }
                    _ => {}
                }
                i += 1;
            }
            i = skip_ws(bytes, i);
        }
        if i >= n || bytes[i] != b'(' {
            continue;
        }
        let Some(params_close) = close_of(bare, i) else { continue };
        let mut j = params_close + 1;
        let mut depth = 0i32;
        let mut open = None;
        while j < n {
            match bytes[j] {
                b'(' | b'[' => depth += 1,
                b')' | b']' => depth -= 1,
                b'{' if depth == 0 => {
                    open = Some(j);
                    break;
                }
                b';' if depth == 0 => break,
                _ => {}
            }
            j += 1;
        }
        let Some(open) = open else { continue };
        let Some(close) = close_of(bare, open) else { continue };
        out.push(FnDef { name, at, params: (i + 1, params_close), body: (open + 1, close) });
    }
    out
}

/// `head`(`impl WebTabs`・`mod pointer_probe`)の直後の `{ … }` の中。
fn block_of(bare: &str, head: &str) -> Option<(usize, usize)> {
    let bytes = bare.as_bytes();
    for (at, _) in bare.match_indices(head) {
        if at > 0 && is_ident(bytes[at - 1]) {
            continue;
        }
        let open = skip_ws(bytes, at + head.len());
        if bytes.get(open) != Some(&b'{') {
            continue;
        }
        if let Some(close) = close_of(bare, open) {
            return Some((open + 1, close));
        }
    }
    None
}

/// 引数の名前(`this: *mut AnyObject, cmd: Sel` → `this`・`cmd`)。
fn param_names(params: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut depth = 0i32;
    let mut cur = String::new();
    let mut prev = ' ';
    let mut push = |cur: &mut String| {
        let name = cur.split(':').next().unwrap_or("").trim();
        let name = name.strip_prefix("mut ").unwrap_or(name).trim();
        if !name.is_empty() {
            out.push(name.to_string());
        }
        cur.clear();
    };
    for c in params.chars() {
        match c {
            '(' | '[' | '<' => depth += 1,
            ')' | ']' => depth -= 1,
            '>' if prev != '-' => depth -= 1,
            _ => {}
        }
        if c == ',' && depth == 0 {
            push(&mut cur);
        } else {
            cur.push(c);
        }
        prev = c;
    }
    push(&mut cur);
    out
}

// ---------------------------------------------------------------------------
// helpers — `#[cfg(…)]` の付いた項目・文の範囲
// ---------------------------------------------------------------------------

const ON_MACOS: &str = "#[cfg(target_os = \"macos\")]";
const NOT_MACOS: &str = "#[cfg(not(target_os = \"macos\"))]";

/// `from`(属性の直後)から始まる項目・文の終わり。
fn statement_end(bare: &str, from: usize) -> usize {
    let bytes = bare.as_bytes();
    let n = bytes.len();
    let mut i = skip_ws(bytes, from);
    // 続く属性は飛ばす。
    while i + 1 < n && bytes[i] == b'#' && bytes[i + 1] == b'[' {
        match close_of(bare, i + 1) {
            Some(close) => i = skip_ws(bytes, close + 1),
            None => return n,
        }
    }
    let mut depth = 0i32;
    while i < n {
        match bytes[i] {
            b'(' | b'[' | b'{' => depth += 1,
            b')' | b']' | b'}' => {
                depth -= 1;
                if depth < 0 {
                    return i;
                }
                if depth == 0 && bytes[i] == b'}' {
                    let j = skip_ws(bytes, i + 1);
                    if bytes.get(j) == Some(&b';') {
                        return j + 1;
                    }
                    let goes_on = bare[j..].starts_with("else") || matches!(bytes.get(j), Some(b'.') | Some(b'?'));
                    if !goes_on {
                        return i + 1;
                    }
                }
            }
            b';' if depth == 0 => return i + 1,
            _ => {}
        }
        i += 1;
    }
    n
}

/// `attr` の付いた項目・文の範囲。
fn gated(src: &Source, attr: &str) -> Vec<(usize, usize)> {
    src.code
        .match_indices(attr)
        .map(|(at, _)| {
            let start = at + attr.len();
            (start, statement_end(&src.bare, start))
        })
        .collect()
}

fn within(ranges: &[(usize, usize)], at: usize) -> bool {
    ranges.iter().any(|(a, b)| (*a..*b).contains(&at))
}


// ---------------------------------------------------------------------------
// helpers — この Issue の分(module の中・呼び出し・Builder の閉包からたどる)
// ---------------------------------------------------------------------------

/// native.rs の `mod key_equivalent { … }` の中(コメントを落としたもの, リテラルも落としたもの)。
fn key_equivalent_module() -> (String, String) {
    let native = source("web_tab/native.rs");
    let (a, b) = block_of(&native.bare, "mod key_equivalent").expect(
        "src/web_tab/native.rs must define `pub mod key_equivalent { … }` (next to pointer_probe): the code that wraps the webview's \
         performKeyEquivalent: (Issue #958)",
    );
    (native.code[a..b].to_string(), native.bare[a..b].to_string())
}

/// `module::name(…)` の呼び出しの位置(`native::key_equivalent::install_from(wk, route)` の `key_equivalent`)。
fn calls_into_positions(text: &str, module: &str) -> Vec<usize> {
    let bytes = text.as_bytes();
    word_positions(text, module)
        .into_iter()
        .filter(|&at| {
            let mut j = at + module.len();
            if !text[j..].starts_with("::") {
                return false;
            }
            j += 2;
            let name_at = j;
            while j < bytes.len() && is_ident(bytes[j]) {
                j += 1;
            }
            if j == name_at {
                return false;
            }
            let k = skip_ws(bytes, j);
            bytes.get(k) == Some(&b'(') || text[k..].starts_with("::<")
        })
        .collect()
}

fn calls_into(text: &str, module: &str) -> bool {
    !calls_into_positions(text, module).is_empty()
}

/// lib.rs の `.name(…)` の呼び出しの括弧の中(Builder の閉包)。
fn builder_hooks(lib: &Source, names: &[&str]) -> Vec<(String, (usize, usize))> {
    let bytes = lib.bare.as_bytes();
    let mut out = Vec::new();
    for name in names {
        for at in call_positions(&lib.bare, name) {
            if !lib.bare[..at].trim_end().ends_with('.') {
                continue;
            }
            let open = skip_ws(bytes, at + name.len());
            if bytes.get(open) != Some(&b'(') {
                continue;
            }
            if let Some(close) = close_of(&lib.bare, open) {
                out.push((name.to_string(), (open + 1, close)));
            }
        }
    }
    out
}

/// 走査の深さの上限(名前の衝突で遠くへ届いて緑になるのを抑える)。
const MAX_DEPTH: usize = 4;

/// `starts`((ファイルの番号, 範囲))か、そこから名前で呼ばれる関数(`MAX_DEPTH` 段まで)の本体が、`module::…(…)` を呼んでいる。
fn reaches_module_call(files: &[Source], starts: &[(usize, (usize, usize))], module: &str) -> bool {
    let defs: Vec<(usize, FnDef)> =
        files.iter().enumerate().flat_map(|(f, s)| fn_defs(&s.bare).into_iter().map(move |d| (f, d))).collect();
    let mut queue: Vec<(usize, (usize, usize), usize)> = starts.iter().map(|(f, r)| (*f, *r, 0)).collect();
    let mut seen: std::collections::BTreeSet<(usize, usize)> = std::collections::BTreeSet::new();
    while let Some((f, (a, b), depth)) = queue.pop() {
        if !seen.insert((f, a)) {
            continue;
        }
        let body = &files[f].bare[a..b];
        if calls_into(body, module) {
            return true;
        }
        if depth >= MAX_DEPTH {
            continue;
        }
        for (g, def) in &defs {
            if calls(body, &def.name) && !seen.contains(&(*g, def.body.0)) {
                queue.push((*g, def.body, depth + 1));
            }
        }
    }
    false
}

// ---------------------------------------------------------------------------
// 走査の道具そのものの確かめ(実装の前から緑)
// ---------------------------------------------------------------------------

#[test]
fn the_scan_reads_module_calls_and_builder_hooks() {
    assert!(calls_into("let ok = unsafe { native::key_equivalent::install_from(wk, route) };", "key_equivalent"));
    assert!(calls_into("key_equivalent::install (wk, r)", "key_equivalent"));
    assert!(!calls_into("let key_equivalent = 1; key_equivalent_route(&w, v); use native::key_equivalent;", "key_equivalent"));
    assert!(!calls_into("KeyEquivalentRoute::PageFirst", "key_equivalent"));

    let text = "fn run() {\n    let b = Builder::default()\n        .on_page_load(|w, p| { helper(w); })\n        .setup(move |app| {\n            \
                let x = 1;\n            Ok(())\n        });\n}\nfn helper(w: W) { deeper(w) }\nfn deeper(w: W) {\n    \
                #[cfg(target_os = \"macos\")]\n    let _ = unsafe { native::key_equivalent::install_from(w, r) };\n}\nfn unrelated() { \
                native::key_equivalent::install_from(a, b); }\n";
    let src = Source::of("lib.rs", text);
    let hooks = builder_hooks(&src, &["setup", "on_page_load"]);
    assert_eq!(hooks.iter().map(|(n, _)| n.as_str()).collect::<Vec<_>>(), ["setup", "on_page_load"]);
    let files = vec![src];
    let starts: Vec<(usize, (usize, usize))> = hooks.iter().map(|(_, r)| (0, *r)).collect();
    assert!(reaches_module_call(&files, &starts, "key_equivalent"), "on_page_load → helper → deeper reaches the install");
    let setup_only: Vec<(usize, (usize, usize))> =
        hooks.iter().filter(|(n, _)| n == "setup").map(|(_, r)| (0, *r)).collect();
    assert!(!reaches_module_call(&files, &setup_only, "key_equivalent"), "the setup of the sample installs nothing");

    // 周回 2: ページが先を自分で選ぶ所(値を作る所)だけを拾う。
    let sample = "use crate::web_tab::KeyEquivalentRoute::{MenuFirst, PageFirst};\n\
                  fn f(r: KeyEquivalentRoute) -> Bool {\n    match r {\n        KeyEquivalentRoute::PageFirst => a(),\n        \
                  MenuFirst | Other => b(),\n    }\n    if r == KeyEquivalentRoute::PageFirst { x() }\n    \
                  if let KeyEquivalentRoute::PageFirst = r { y() }\n    let _ = matches!(r, KeyEquivalentRoute::PageFirst);\n    \
                  if r != PageFirst { z() }\n    if PageFirst == r { w() }\n}\n";
    assert!(constructions(sample, "PageFirst").is_empty(), "patterns, comparisons, matches! and imports are no choice");
    let chosen = "fn g() -> KeyEquivalentRoute { KeyEquivalentRoute::PageFirst }\n\
                  fn h() { let r = route.unwrap_or(KeyEquivalentRoute::PageFirst); }\n\
                  fn i() { let r = PageFirst; }\n";
    assert_eq!(constructions(chosen, "PageFirst").len(), 3, "a value made of PageFirst is a choice: {:?}", constructions(chosen, "PageFirst"));
}

// ---------------------------------------------------------------------------
// AC-958-2 配線 — native.rs が performKeyEquivalent: を 1 回だけ包む
// ---------------------------------------------------------------------------

#[test]
fn ac958_2_native_wraps_perform_key_equivalent_once() {
    let (code, bare) = key_equivalent_module();
    assert!(
        code.contains("performKeyEquivalent:"),
        "key_equivalent wraps `performKeyEquivalent:` (the selector Command + Z goes through before the menu)"
    );
    let wraps = ["method_setImplementation", "class_replaceMethod", "class_addMethod"];
    assert!(
        wraps.iter().any(|w| calls(&bare, w)),
        "the method is wrapped at run time with objc2's ffi ({wraps:?}), as frame_probe / pointer_probe do — no new dependency"
    );
    assert!(
        ["OnceLock", "Once", "OnceCell"].iter().any(|w| !word_positions(&bare, w).is_empty()),
        "the wrap is done once per run (`OnceLock`): a second wrap would make the original call itself"
    );
}

#[test]
fn ac958_2_the_replacement_routes_by_the_receiver_and_answers_the_bool() {
    let (code, bare) = key_equivalent_module();
    let mut hooks = Vec::new();
    for def in fn_defs(&bare) {
        let line = code[..def.at].rfind('\n').map_or(0, |p| p + 1);
        if !code[line..def.at].contains("extern \"C") {
            continue;
        }
        let names = param_names(&bare[def.params.0..def.params.1]);
        if names.len() < 3 {
            continue;
        }
        let body = &bare[def.body.0..def.body.1];
        let flat = squash(body);
        // performKeyEquivalent: は BOOL を返す(答えを捨てると、扱ったキーがメニューにも行く・扱わないキーが止まる)。
        let answers = bare[def.params.1..def.body.0].contains("->");
        // 受け取った引数のまま、どれかの実装を呼ぶ(`original(this, cmd, event)`)。親へ送る形(`super(this, …)` +
        // `performKeyEquivalent:`)でもよい。
        let to_super = flat.contains("super(") && body.contains("performKeyEquivalent:") && !word_positions(body, &names[2]).is_empty();
        let forwards = flat.contains(&format!("({})", names.join(","))) || to_super;
        hooks.push((def.name.clone(), answers, forwards));
    }
    assert!(
        !hooks.is_empty(),
        "key_equivalent must hold the replacement as `extern \"C-unwind\" fn …(this, cmd, event) -> Bool` (receiver, selector, event)"
    );
    assert!(
        hooks.iter().any(|(_, answers, forwards)| *answers && *forwards),
        "the replacement must return the BOOL of the implementation it calls, with the arguments it got: {hooks:?}"
    );

    // 振り分けの両方の腕がある。
    for variant in ["PageFirst", "MenuFirst"] {
        assert!(
            !word_positions(&bare, variant).is_empty(),
            "key_equivalent must route by KeyEquivalentRoute: `{variant}` is not handled (PageFirst = WebKit's own implementation for \
             the app's webview, MenuFirst = wry's for a Web tab)"
        );
    }
    // 受け手の view のアドレスで引く(登録簿の鍵は usize)。
    assert!(
        ["as usize", ".addr()", "expose_provenance"].iter().any(|w| bare.contains(w)),
        "the route is looked up with the receiving view's address (`this as usize`)"
    );
}

#[test]
fn ac958_2_the_apps_webview_gets_webkits_own_implementation() {
    let (code, bare) = key_equivalent_module();
    // WKWebView 本来の実装= wry のクラスの親クラスの実装(要件93 の前と同じ。ページが先に keydown を受ける)。
    let parent = !word_positions(&bare, "superclass").is_empty()
        || calls(&bare, "class_getSuperclass")
        || squash(&bare).contains("super(")
        || code.contains("WKWebView");
    assert!(
        parent,
        "for the app's own webview the replacement calls WKWebView's own performKeyEquivalent: (the parent class of wry's class: \
         `superclass` / `class_getSuperclass` / `msg_send![super(this, …), performKeyEquivalent: event]`)"
    );
    // wry の実装(包む前のもの)も持っている= Web のタブはそのまま。
    assert!(
        calls(&bare, "method_getImplementation") || calls(&bare, "method_setImplementation") || calls(&bare, "class_replaceMethod"),
        "the implementation there was before (wry's, for Web tabs) is kept to be called"
    );
}

#[test]
fn ac958_2_a_wrap_that_fails_is_logged() {
    let (code, _) = key_equivalent_module();
    assert!(
        code.contains("warn!("),
        "when performKeyEquivalent: cannot be wrapped (no method / no parent implementation), key_equivalent logs it with \
         `tracing::warn!` (Command + Z would then go to the menu first again)"
    );
}

// ---------------------------------------------------------------------------
// AC-958-2 配線 — アプリの webview ができる経路で入れる・振り分けは Web のタブの登録簿で
// ---------------------------------------------------------------------------

#[test]
fn ac958_2_the_wrap_is_installed_from_outside_native() {
    let all = all_sources();
    let sites: Vec<&str> = all
        .iter()
        .filter(|s| s.rel != "web_tab/native.rs" && calls_into(&s.bare, "key_equivalent"))
        .map(|s| s.rel.as_str())
        .collect();
    assert!(!sites.is_empty(), "someone must install native::key_equivalent (`native::key_equivalent::…(…)`) from outside native.rs");
}

#[test]
fn ac958_2_the_wrap_is_installed_when_the_apps_webview_is_there_not_only_with_a_web_tab() {
    let all = all_sources();
    let lib = all.iter().position(|s| s.rel == "lib.rs").expect("src/lib.rs");
    let hooks = builder_hooks(&all[lib], &["setup", "on_page_load", "on_webview_ready", "on_window_event"]);
    assert!(
        hooks.iter().any(|(n, _)| n == "setup") && hooks.iter().any(|(n, _)| n == "on_page_load"),
        "lib.rs builds the app with `.setup(…)` and `.on_page_load(…)`: {:?}",
        hooks.iter().map(|(n, _)| n.as_str()).collect::<Vec<_>>()
    );
    let starts: Vec<(usize, (usize, usize))> = hooks.iter().map(|(_, r)| (lib, *r)).collect();
    assert!(
        reaches_module_call(&all, &starts, "key_equivalent"),
        "performKeyEquivalent: must be wrapped when the app's own webview is there — from lib.rs's `.setup(…)` (the `main` window's \
         webview) or `.on_page_load(…)` / `.on_webview_ready(…)` / `.on_window_event(…)`, within {MAX_DEPTH} calls — not only when a \
         Web tab is made (a window with no Web tab must get Command + Z as a keydown too)"
    );
}

/// `name(…)` が定義(`fn name(`)の外で呼ばれているファイル。
fn callers_of(all: &[Source], name: &str) -> Vec<String> {
    all.iter()
        .filter(|s| call_positions(&s.bare, name).into_iter().any(|at| !s.bare[..at].trim_end().ends_with("fn")))
        .map(|s| s.rel.clone())
        .collect()
}

#[test]
fn ac958_2_the_route_comes_from_the_web_tab_registry() {
    let all = all_sources();
    assert!(
        !callers_of(&all, "key_equivalent_route").is_empty(),
        "key_equivalent_route(&pointers, view, kind, native_can) must be called (the closure handed to native::key_equivalent decides \
         with the Web tabs' registry)"
    );
}

#[test]
fn ac958_2_the_kind_of_the_key_comes_from_the_pure_judgement() {
    let all = all_sources();
    assert!(
        !callers_of(&all, "key_equivalent_kind").is_empty(),
        "key_equivalent_kind(chars, flags) must be called on the NSEvent's charactersIgnoringModifiers / modifierFlags (the kind is \
         decided by the tested function in web_tab/mod.rs, not written out again in native.rs)"
    );
}

// ---------------------------------------------------------------------------
// AC-958-2 配線(周回 2)— キーを読み、取り消し / やり直しはネイティブに聞き、ページが先を自分では選ばない
// ---------------------------------------------------------------------------

#[test]
fn ac958_2_the_replacement_reads_the_key_of_the_event() {
    let (_, bare) = key_equivalent_module();
    for selector in ["charactersIgnoringModifiers", "modifierFlags"] {
        assert!(
            !word_positions(&bare, selector).is_empty(),
            "key_equivalent reads `{selector}` of the NSEvent (`msg_send![event, {selector}]`): only Command + Z / Shift + Command + Z \
             may go to the page first — 周回 1 sent every Command + key there and the menu shortcuts (Command + S / C / V) stopped"
        );
    }
    assert!(
        calls(&bare, "key_equivalent_kind"),
        "key_equivalent hands the characters and the flags to `key_equivalent_kind(…)` (crate::web_tab)"
    );
}

#[test]
fn ac958_2_the_native_undo_and_redo_are_asked_of_the_webview() {
    let (_, bare) = key_equivalent_module();
    for selector in ["undoManager", "canUndo", "canRedo"] {
        assert!(
            !word_positions(&bare, selector).is_empty(),
            "key_equivalent asks the receiving webview's `undoManager` whether Edit ▸ Undo / Redo can run (`canUndo` / `canRedo`): \
             `{selector}` is missing — while WebKit has a record the menu stays first, as now"
        );
    }
}

/// `word` の現れのうち、値を作る所(比べる所でない所)。比べる所= match の腕(`… =>` / `… |`)・`if let … =`・`==` / `!=` の右・
/// `matches!(…)` の中・`use` の行。
fn constructions(bare: &str, word: &str) -> Vec<usize> {
    let bytes = bare.as_bytes();
    let matches_ranges: Vec<(usize, usize)> = word_positions(bare, "matches")
        .into_iter()
        .filter_map(|at| {
            let bang = skip_ws(bytes, at + "matches".len());
            if bytes.get(bang) != Some(&b'!') {
                return None;
            }
            let open = skip_ws(bytes, bang + 1);
            close_of(bare, open).map(|close| (open, close))
        })
        .collect();
    word_positions(bare, word)
        .into_iter()
        .filter(|&at| {
            // パスの頭(`KeyEquivalentRoute::PageFirst` の `K`)。
            let mut start = at;
            loop {
                if start >= 2 && &bare[start - 2..start] == "::" {
                    start -= 2;
                    while start > 0 && is_ident(bytes[start - 1]) {
                        start -= 1;
                    }
                } else {
                    break;
                }
            }
            let after = skip_ws(bytes, at + word.len());
            let rest = &bare[after..];
            let pattern = rest.starts_with("=>")
                || (rest.starts_with('|') && !rest.starts_with("||"))
                || (rest.starts_with('=') && !rest.starts_with("=="));
            let before = bare[..start].trim_end();
            let compared =
                before.ends_with("==") || before.ends_with("!=") || rest.starts_with("==") || rest.starts_with("!=");
            let line = bare[..start].rfind('\n').map_or(0, |p| p + 1);
            let head = bare[line..start].trim_start();
            let imported = head.starts_with("use ") || head.starts_with("pub use ");
            let in_matches = matches_ranges.iter().any(|(a, b)| (*a..*b).contains(&at));
            !(pattern || compared || imported || in_matches)
        })
        .collect()
}

#[test]
fn ac958_2_the_replacement_never_picks_the_page_by_itself() {
    let (_, bare) = key_equivalent_module();
    let made: Vec<String> = constructions(&bare, "PageFirst")
        .into_iter()
        .map(|at| {
            let line = bare[..at].rfind('\n').map_or(0, |p| p + 1);
            let end = bare[at..].find('\n').map_or(bare.len(), |p| at + p);
            bare[line..end].trim().to_string()
        })
        .collect();
    assert!(
        made.is_empty(),
        "key_equivalent must not choose `PageFirst` by itself (only `key_equivalent_route` does: Command + Z / Shift + Command + Z of \
         the app's webview when Edit ▸ Undo / Redo cannot run). A fallback (no route, a panic) keeps `MenuFirst`. Found: {made:?}"
    );
    assert!(
        !word_positions(&bare, "MenuFirst").is_empty(),
        "key_equivalent handles `MenuFirst` (wry's implementation: the menu first)"
    );
}

// ---------------------------------------------------------------------------
// AC-958-3 守り — performKeyEquivalent に触るのは native.rs の key_equivalent だけ・macOS だけ
// ---------------------------------------------------------------------------

#[test]
fn ac958_3_perform_key_equivalent_is_touched_in_native_only_and_on_macos_only() {
    let all = all_sources();

    let holders: Vec<&str> = all.iter().filter(|s| s.code.contains("performKeyEquivalent")).map(|s| s.rel.as_str()).collect();
    assert_eq!(holders, ["web_tab/native.rs"], "`performKeyEquivalent:` is handled in src/web_tab/native.rs only");
    let native = all.iter().find(|s| s.rel == "web_tab/native.rs").expect("native.rs");
    let (a, b) = block_of(&native.bare, "mod key_equivalent").expect("native.rs has `mod key_equivalent { … }`");
    for (at, _) in native.code.match_indices("performKeyEquivalent") {
        assert!((a..b).contains(&at), "native.rs: `performKeyEquivalent` belongs inside key_equivalent");
    }
    // 周回 2: NSEvent のキーの読み取りと、ネイティブの取り消しの問い合わせも key_equivalent の中だけ。
    for selector in ["charactersIgnoringModifiers", "modifierFlags", "undoManager", "canUndo", "canRedo"] {
        let holders: Vec<&str> =
            all.iter().filter(|s| !word_positions(&s.code, selector).is_empty()).map(|s| s.rel.as_str()).collect();
        assert!(
            holders.iter().all(|h| *h == "web_tab/native.rs"),
            "`{selector}` is read in src/web_tab/native.rs only (key_equivalent): {holders:?}"
        );
        for at in word_positions(&native.code, selector) {
            assert!((a..b).contains(&at), "native.rs: `{selector}` belongs inside key_equivalent");
        }
    }
    // pointer_probe・frame_probe の中では触らない(Web のタブのクリックと、ナビゲーションの判定は今のまま)。
    for other in ["mod pointer_probe", "mod frame_probe"] {
        let (c, d) = block_of(&native.bare, other).unwrap_or_else(|| panic!("native.rs keeps `{other} {{ … }}`"));
        assert!(
            !native.code[c..d].contains("performKeyEquivalent") && !native.code[c..d].contains("keyDown"),
            "{other} is not changed for the keys"
        );
    }

    let module = all.iter().find(|s| s.rel == "web_tab/mod.rs").expect("web_tab/mod.rs");
    assert!(
        squash(&module.code).contains("#[cfg(target_os=\"macos\")]pubmodnative;"),
        "web_tab/mod.rs keeps `#[cfg(target_os = \"macos\")] pub mod native;`"
    );
    let stand_in = gated(module, NOT_MACOS).iter().any(|(a, b)| module.bare[*a..*b].contains("mod native"));
    let mut uses = 0;
    for src in all.iter().filter(|s| s.rel != "web_tab/native.rs") {
        let regions = gated(src, ON_MACOS);
        for at in word_positions(&src.bare, "key_equivalent") {
            uses += 1;
            assert!(
                stand_in || within(&regions, at),
                "{}: native::key_equivalent is used outside `#[cfg(target_os = \"macos\")]` — nothing happens on other platforms",
                src.rel
            );
        }
    }
    assert!(uses >= 1, "native::key_equivalent is used from outside native.rs");
}

#[test]
fn ac958_3_the_web_tabs_keep_their_probes_and_no_command_is_added() {
    // Web のタブの側は今のまま: frame_probe・pointer_probe はそのまま。キーの振り分けのための tauri command は作らない
    // (web_tab/ の 13 本の数と並びは acceptance_issue926b.rs・acceptance_req93b.rs が見ている)。
    let native = source("web_tab/native.rs");
    for module in ["mod frame_probe", "mod pointer_probe"] {
        assert!(block_of(&native.bare, module).is_some(), "native.rs keeps `{module} {{ … }}`");
    }
    for src in &all_sources() {
        for (at, _) in src.code.match_indices("#[tauri::command]") {
            let rest = &src.bare[at..];
            let Some(fn_at) = rest.find("fn ") else { continue };
            let name: String = rest[fn_at + 3..].trim_start().chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '_').collect();
            assert!(
                !name.contains("key_equivalent") && !name.contains("perform_key"),
                "{}: no tauri command for the key routing (`{name}`)",
                src.rel
            );
        }
    }
}
