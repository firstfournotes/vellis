//! Issue #926: 分割したとき、フォーカスしていないグループの Web のタブ(要件93)の**ページの中**をクリックしても、そのグループに
//! フォーカスが移らない(要件92 契約11 の 6)— Rust のソースの走査(配線と、守りを緩めないこと)。
//!
//! 見る AC(この Issue の受け入れ基準):
//! - **AC-926-1** の配線: 子の Web ビューの中のマウスの押下をネイティブ(`src-tauri/src/web_tab/native.rs`)で拾う・タブを作るときに
//!   登録簿へ入れ、閉じる / ページが始まり直す / 窓が消えるときに忘れる・知らせを送るのは `notify_pointer_down` だけ(`emit_to`)。
//!   登録簿と知らせそのものの振る舞いは acceptance_issue926.rs(MockRuntime)
//! - **AC-926-3**(守りを緩めない=要件93 契約11・13): ページへスクリプトを入れない・ページから Vellis への IPC の経路を作らない・
//!   新しい tauri command を足さない・依存と objc2 の features を足さない・macOS 以外では何もしない
//!
//! このファイルは今ある口だけを import するので、実装の前でもコンパイルできる。配線の走査は未実装で赤、守りの走査は最初から緑で、
//! 実装の後も緑のまま(緩めたら赤)。流儀は acceptance_req93b.rs(コメントを落とし、括弧の対応で切り出す)。
//!
//! ## 実装が満たす口(test-writer 決定 2026-12-07。型と関数は acceptance_issue926.rs の冒頭)
//!
//! ```text
//! src-tauri/src/web_tab/native.rs(macOS だけ。mod.rs の `#[cfg(target_os = "macos")] pub mod native;` のまま)
//!   pub mod pointer_probe { … }      // frame_probe の隣。マウスの押下に触るコードはこの中だけ(`mouseDown:` の綴りはここにしか無い)
//!     - 子の Web ビューのクラスの `mouseDown:` を、objc2 の実行時の関数(`ffi::method_setImplementation` / `class_replaceMethod` /
//!       `class_addMethod` のどれか)で包む。frame_probe と同じやり方。新しい依存・objc2 の features は足さない
//!     - 包んだ実装は `extern "C-unwind" fn …(this, cmd, event)`(名前は自由)。① 押されたビュー(`this`)を知らせに回し、
//!       ② **元の実装を同じ引数で呼ぶ**(`original(this, cmd, event)` の形。親のクラスへ送る `msg_send![super(this, …), mouseDown: event]`
//!       の形でもよい。ページのクリックはそのまま届く)
//!     - 中の関数の名前(install_from など)・知らせ先の持ち方(static の閉包・AppHandle など)は自由
//!
//! src-tauri/src/web_tab/(mod.rs ほか)
//!   - `pointer_probe` を使う所(包む・知らせ先を渡す)は、`#[cfg(target_os = "macos")]` の付いた項目か文の中
//!   - `web_tab_create`: 作った子の Web ビューを登録簿へ(`….watch(view, label, window)`。直接でも、そこから呼ぶ関数の中でも)
//!   - `web_tab_close`: そのタブを忘れる(`….forget(label)`)
//!   - `web_tab_reset_window`: その窓の分を忘れる(`….forget_window(window)` か、label ごとの `….forget(label)`)
//!   - `impl WebTabs` の `forget_window`: 登録簿の分も忘れる(lib.rs の Destroyed の処理は今のまま `web_tabs.forget_window(…)` を呼ぶだけ)
//!   - `POINTER_DOWN_EVENT` を送るのは `notify_pointer_down` の中だけで、宛先つき(`emit_to`。全部の窓へ送る `emit` は使わない)。
//!     `"web_tab_pointer_down"` の綴りは定数の定義 1 か所。`POINTER_DOWN_EVENT` の名前が出るのは、定義・`use`・`notify_pointer_down` の本体だけ。
//!     包んだ実装からの知らせは `notify_pointer_down(…)` を通る(どこかで呼ばれている)
//!   - 新しい `#[tauri::command]` は無い(13 個のまま)。`eval` は今ある `web_tab_find` の 1 か所だけ。`admit` は今のまま
//!
//! src-tauri/Cargo.toml   macOS の節は objc2 / objc2-app-kit / objc2-foundation の 3 つのまま。features は今あるものの範囲。
//!                        `block2`・`objc2-web-kit` を直接の依存にしない
//! src/components/WebTabView.svelte   `'web_tab_pointer_down'` を listen する(振る舞いは WebTabView.issue926.wiring.test.ts)
//! ```
//!
//! ## この Issue でも変えないもの(既存のテストが固定している。ここでは重ねない)
//! - capability(permissions の並び・windows の一覧・`remote` が無い・`web-*` に届かない)/ 本体の CSP / Entitlements.plist:
//!   acceptance_req96.rs の `ac96_12_capabilities_csp_and_entitlements_are_unchanged`・acceptance_req92c.rs の
//!   `ac92a_5_capability_adds_only_start_dragging`・acceptance_req93b.rs の `ac93_11_no_capability_mentions_remote`・
//!   `ac93_13_capabilities_do_not_reach_web_tab_labels`・`ac93_11_the_csp_and_the_entitlements_are_unchanged`
//! - 両方の `generate_handler!` の一覧(本数と並び): acceptance_req93b.rs の
//!   `commands_the_thirteen_web_tab_commands_follow_terminal_dropped_paths_in_both_handler_lists`
//! - `[dependencies]` の集合・Cargo.lock・package.json の依存: acceptance_req96.rs の `ac96_12_cargo_dependencies_and_lock_are_unchanged`・
//!   `ac96_12_npm_dependencies_are_unchanged`(ほか acceptance_req95.rs・acceptance_req74.rs の同じ形のテスト)。`block2`・`objc2-web-kit` は
//!   acceptance_req93b.rs の `ac93_11_cargo_enables_tauri_unstable_and_adds_no_webkit_dependency` も見ている
//!
//! ## 判断の記録(test-writer 2026-12-07)
//! - 包み方は frame_probe の前例(実行時にメソッドを差し替える)に合わせた。`block2`(NSEvent のローカルモニタ)と `objc2-web-kit` は
//!   直接の依存にできないので使えない。「元の実装を同じ引数で呼ぶ」ことも走査で固定した(呼ばなければ Web のタブのページが
//!   クリックを受けなくなる。E2E は Web のタブのある窓を駆動できない=要件93 契約13 の 5 ので、ここで守る)
//! - 「包んだ実装 → notify_pointer_down」の間(static の閉包など)は名前でたどれないので、「どこかで notify_pointer_down が呼ばれている」
//!   までを見る。つながっていることは実機の確かめ(本物のクリック)で見る
//! - 「macOS 以外では何もしない」は、押下のコードが native.rs(macOS だけの module)の中にしか無いことと、それを使う所が
//!   `#[cfg(target_os = "macos")]` の中にあることで見る。mod.rs が macOS 以外用の `native` の代わりを持つ作りなら、使う所の cfg は問わない
//! - 右ボタン・中ボタン(`rightMouseDown:`・`otherMouseDown:`)は固定しない
//! - 走査は、文字列・文字のリテラルとコメントの中身を空白にしてから括弧を数える(repo.rs の `'['` などで数え違えないため)

use std::collections::BTreeSet;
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

/// `src-tauri/src/web_tab/*.rs`。
fn web_tab_sources() -> Vec<Source> {
    all_sources().into_iter().filter(|s| s.rel.starts_with("web_tab/")).collect()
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

/// web_tab/ の関数を名前でたどる。
struct Tree {
    files: Vec<Source>,
    /// (ファイルの番号, 関数)。
    defs: Vec<(usize, FnDef)>,
}

impl Tree {
    fn of(files: Vec<Source>) -> Tree {
        let mut defs = Vec::new();
        for (f, src) in files.iter().enumerate() {
            for def in fn_defs(&src.bare) {
                defs.push((f, def));
            }
        }
        Tree { files, defs }
    }

    fn web_tab() -> Tree {
        Tree::of(web_tab_sources())
    }

    fn file(&self, rel: &str) -> usize {
        self.files.iter().position(|s| s.rel == rel).unwrap_or_else(|| panic!("src/{rel} must exist"))
    }

    fn body(&self, f: usize, def: &FnDef) -> &str {
        &self.files[f].bare[def.body.0..def.body.1]
    }

    fn named(&self, name: &str) -> Vec<(usize, FnDef)> {
        self.defs.iter().filter(|(_, d)| d.name == name).cloned().collect()
    }

    /// `starts` の本体か、そこから名前で呼ばれる web_tab/ の関数(何段でも)の本体が、`needles` のどれかを呼んでいる。
    fn reaches_call(&self, starts: &[(usize, FnDef)], needles: &[&str]) -> bool {
        let mut queue: Vec<(usize, FnDef)> = starts.to_vec();
        let mut seen: BTreeSet<(usize, usize)> = BTreeSet::new();
        while let Some((f, def)) = queue.pop() {
            if !seen.insert((f, def.at)) {
                continue;
            }
            let body = self.body(f, &def);
            if needles.iter().any(|n| calls(body, n)) {
                return true;
            }
            for (g, other) in &self.defs {
                if !seen.contains(&(*g, other.at)) && calls(body, &other.name) {
                    queue.push((*g, other.clone()));
                }
            }
        }
        false
    }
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

/// `use …;` の文の範囲。
fn use_statements(bare: &str) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    let mut offset = 0;
    for line in bare.split_inclusive('\n') {
        let t = line.trim_start();
        if t.starts_with("use ") || t.starts_with("pub use ") || t.starts_with("pub(crate) use ") {
            let end = bare[offset..].find(';').map_or(bare.len(), |p| offset + p + 1);
            out.push((offset, end));
        }
        offset += line.len();
    }
    out
}

fn within(ranges: &[(usize, usize)], at: usize) -> bool {
    ranges.iter().any(|(a, b)| (*a..*b).contains(&at))
}

/// `generate_handler![ … ]` の一覧(`::` の最後の名前だけ)。
fn generate_handler_lists(bare: &str) -> Vec<Vec<String>> {
    let mut out = Vec::new();
    for (at, m) in bare.match_indices("generate_handler![") {
        let open = at + m.len() - 1;
        let close = close_of(bare, open).expect("generate_handler![ … ]");
        out.push(
            bare[open + 1..close]
                .split(',')
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| s.rsplit("::").next().unwrap_or(s).to_string())
                .collect(),
        );
    }
    out
}

// ---------------------------------------------------------------------------
// 走査の道具そのものの確かめ(実装の前から緑)
// ---------------------------------------------------------------------------

#[test]
fn the_scan_ignores_comments_and_literals_when_it_counts_brackets() {
    let src = "fn a() { let c = '['; let s = \"}\"; /* { */ g(']'); } // }\nfn b<'x>(v: &'x str) -> bool { v.starts_with(['#', '?']) }\n";
    let (code, bare) = blank(src);
    assert_eq!(code.len(), src.len());
    assert_eq!(bare.len(), src.len());
    assert!(code.contains("\"}\"") && !code.contains("/*") && !code.contains("// }"), "comments go, strings stay: {code}");
    assert!(!bare.contains("'['") && !bare.contains("\"}\""), "literal contents go: {bare}");
    assert!(bare.contains("<'x>") && bare.contains("&'x str"), "lifetimes stay: {bare}");
    let defs = fn_defs(&bare);
    assert_eq!(defs.iter().map(|d| d.name.as_str()).collect::<Vec<_>>(), ["a", "b"]);
    assert!(bare[defs[0].body.0..defs[0].body.1].contains("g("), "the body of `a` runs to its own brace");
    assert_eq!(param_names(&bare[defs[1].params.0..defs[1].params.1]), ["v"]);

    let raw = "let a = r#\"a \" } b\"#; let b = \"x\\\"}\"; f(a)";
    let (_, bare) = blank(raw);
    assert!(!bare.contains('}'), "raw strings and escaped quotes are blanked: {bare}");
    assert!(calls(&bare, "f"));
}

#[test]
fn the_scan_reads_calls_parameters_and_gated_statements() {
    assert!(calls("tabs.pointers.watch(view, &label, &window);", "watch"));
    assert!(calls("native::pointer_probe::forget(&label)", "forget"));
    assert!(calls("emit_to::<&str, P>(window, EVENT, p)", "emit_to"));
    assert!(!calls("let watcher = rewatch(x); watch_all(y); let watch = 1;", "watch"));
    assert!(!calls("std::mem::forget(guard);", "forget"));
    assert_eq!(param_names("this: *mut AnyObject, _cmd: Sel,\n    mut event: *mut AnyObject,"), ["this", "_cmd", "event"]);
    assert_eq!(param_names("f: fn(usize, usize) -> bool, map: HashMap<usize, String>"), ["f", "map"]);

    let text = "fn f() {\n    #[cfg(target_os = \"macos\")]\n    let a = unsafe { native::x(1) };\n    let b = native::y();\n    #[cfg(target_os = \"macos\")]\n    if native::z() {\n        return;\n    }\n    native::w();\n}\n#[cfg(target_os = \"macos\")]\nfn g() { native::v(); }\nfn h() {}\n";
    let src = Source::of("sample.rs", text);
    let regions = gated(&src, ON_MACOS);
    assert_eq!(regions.len(), 3);
    let inside = |needle: &str| within(&regions, src.bare.find(needle).expect(needle));
    assert!(inside("native::x") && inside("native::z") && inside("native::v"), "the gated statement / item covers its own text");
    assert!(!inside("native::y") && !inside("native::w") && !inside("fn h"), "…and stops at its end");
    assert_eq!(use_statements("use a::{\n    B,\n    C,\n};\nfn x() {}\n").len(), 1);
}

// ---------------------------------------------------------------------------
// AC-926-1 配線 — ネイティブで押下を拾う(native.rs の pointer_probe)
// ---------------------------------------------------------------------------

/// native.rs の `mod pointer_probe { … }` の中(コメントを落としたもの, リテラルも落としたもの)。
fn pointer_probe() -> (String, String) {
    let native = source("web_tab/native.rs");
    let (a, b) = block_of(&native.bare, "mod pointer_probe").expect(
        "src/web_tab/native.rs must define `pub mod pointer_probe { … }` (next to frame_probe): the code that wraps the web view's mouseDown:",
    );
    (native.code[a..b].to_string(), native.bare[a..b].to_string())
}

#[test]
fn ac926_1_native_wraps_the_mouse_press_of_the_web_view() {
    let (code, bare) = pointer_probe();
    assert!(
        code.contains("mouseDown:"),
        "the probe picks up the mouse press (`mouseDown:`), not the first responder (the view may already be first responder)"
    );
    let wraps = ["method_setImplementation", "class_replaceMethod", "class_addMethod"];
    assert!(
        wraps.iter().any(|w| calls(&bare, w)),
        "the method is wrapped at run time with objc2's ffi ({wraps:?}), as frame_probe does — no new dependency"
    );
}

#[test]
fn ac926_1_the_wrapped_press_still_reaches_the_page() {
    let (code, bare) = pointer_probe();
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
        // 元の実装を、受け取った引数のまま呼ぶ(`original(this, cmd, event)`)。親のクラスへ送る形(`msg_send![super(this, …), mouseDown: event]`)でもよい。
        let to_super = flat.contains("super(") && body.contains("mouseDown:") && !word_positions(body, &names[2]).is_empty();
        let forwards = flat.contains(&format!("({})", names.join(","))) || to_super;
        // 押されたビュー(受け手)を、知らせにも使う。
        let uses_receiver = word_positions(body, &names[0]).len() >= 2;
        hooks.push((def.name.clone(), forwards, uses_receiver));
    }
    assert!(
        !hooks.is_empty(),
        "pointer_probe must hold the replacement as `extern \"C-unwind\" fn …(this, cmd, event)` (receiver, selector, event)"
    );
    assert!(
        hooks.iter().any(|(_, forwards, uses_receiver)| *forwards && *uses_receiver),
        "the replacement must (1) pass the pressed view (its receiver) on and (2) call the original implementation with the \
         same arguments, so the page still gets the click: {hooks:?}"
    );
}

#[test]
fn ac926_1_the_probe_is_installed_from_outside_native() {
    let uses: usize = all_sources()
        .iter()
        .filter(|s| s.rel != "web_tab/native.rs")
        .map(|s| word_positions(&s.bare, "pointer_probe").len())
        .sum();
    assert!(uses >= 1, "someone must install native::pointer_probe (web_tab/mod.rs, when a Web tab is made)");
}

// ---------------------------------------------------------------------------
// AC-926-1 配線 — 登録簿へ出し入れする(作る・閉じる・始まり直す・窓が消える)
// ---------------------------------------------------------------------------

#[test]
fn ac926_1_a_new_web_tab_is_put_on_the_watch() {
    let tree = Tree::web_tab();
    let create = tree.named("web_tab_create");
    assert_eq!(create.len(), 1, "web_tab/ defines web_tab_create once");
    assert!(
        tree.reaches_call(&create, &["watch"]),
        "web_tab_create (or a function it calls) must register the new child webview: `….watch(view, label, window)`"
    );
}

#[test]
fn ac926_1_a_closed_web_tab_is_taken_off_the_watch() {
    let tree = Tree::web_tab();
    let close = tree.named("web_tab_close");
    assert_eq!(close.len(), 1, "web_tab/ defines web_tab_close once");
    assert!(
        tree.reaches_call(&close, &["forget"]),
        "web_tab_close (or a function it calls) must forget the closed tab: `….forget(label)`"
    );
}

#[test]
fn ac926_1_a_restarted_page_and_a_window_that_is_gone_clear_the_watch() {
    let tree = Tree::web_tab();
    let reset = tree.named("web_tab_reset_window");
    assert_eq!(reset.len(), 1, "web_tab/ defines web_tab_reset_window once");
    assert!(
        tree.reaches_call(&reset, &["forget_window", "forget"]),
        "web_tab_reset_window must forget the window's Web tabs: `….forget_window(window)` (or `….forget(label)` for each)"
    );

    // 窓が消えた: lib.rs は今までどおり `web_tabs.forget_window(…)` を呼ぶだけ。
    let f = tree.file("web_tab/mod.rs");
    let (a, b) = block_of(&tree.files[f].bare, "impl WebTabs").expect("web_tab/mod.rs has `impl WebTabs { … }`");
    let forget_window: Vec<(usize, FnDef)> =
        tree.named("forget_window").into_iter().filter(|(g, d)| *g == f && (a..b).contains(&d.at)).collect();
    assert_eq!(forget_window.len(), 1, "WebTabs::forget_window stays (lib.rs calls it when a window is destroyed)");
    assert!(
        tree.reaches_call(&forget_window, &["forget_window", "forget"]),
        "WebTabs::forget_window must clear the watch of that window too: `….forget_window(window)`"
    );
    let lib = source("lib.rs");
    assert!(calls(&lib.bare, "forget_window"), "lib.rs still calls web_tabs.forget_window(…) on Destroyed");
}

// ---------------------------------------------------------------------------
// AC-926-1 配線 — 知らせを送るのは notify_pointer_down だけ(emit_to)
// ---------------------------------------------------------------------------

#[test]
fn ac926_1_the_event_is_sent_only_by_notify_pointer_down_and_only_to_one_window() {
    let all = all_sources();

    // 綴りは定数の定義 1 か所。
    let literal = "\"web_tab_pointer_down\"";
    let holders: Vec<(&str, usize)> =
        all.iter().map(|s| (s.rel.as_str(), s.code.matches(literal).count())).filter(|(_, n)| *n > 0).collect();
    assert_eq!(holders.len(), 1, "the event name is written once in src-tauri/src (the constant): {holders:?}");
    let (home, count) = holders[0];
    assert_eq!(count, 1, "{home}: the event name is written once");
    assert!(home.starts_with("web_tab/"), "{home}: the constant lives in web_tab/");
    let home_src = all.iter().find(|s| s.rel == home).expect("the file that holds the constant");
    assert!(
        squash(&home_src.code).contains("pubconstPOINTER_DOWN_EVENT:&str=\"web_tab_pointer_down\";"),
        "{home}: pub const POINTER_DOWN_EVENT: &str = \"web_tab_pointer_down\";"
    );

    // 送るのは notify_pointer_down の中だけで、宛先つき。
    let tree = Tree::web_tab();
    let notify = tree.named("notify_pointer_down");
    assert_eq!(notify.len(), 1, "web_tab/ defines notify_pointer_down once");
    let (nf, nd) = &notify[0];
    let body = tree.body(*nf, nd);
    assert!(!word_positions(body, "POINTER_DOWN_EVENT").is_empty(), "notify_pointer_down sends POINTER_DOWN_EVENT: {body}");
    let directed = ["emit_to", "emit_str_to", "emit_filter", "emit_str_filter"];
    assert!(directed.iter().any(|d| calls(body, d)), "the event goes to one window (emit_to(window, …)): {body}");
    for broadcast in ["emit", "emit_str"] {
        assert!(!calls(body, broadcast), "notify_pointer_down must not broadcast to every window (`{broadcast}`): {body}");
    }
    for src in &all {
        let uses = use_statements(&src.bare);
        for at in word_positions(&src.bare, "POINTER_DOWN_EVENT") {
            let defined_here = src.bare[..at].trim_end().ends_with("pub const");
            let in_notify = src.rel == tree.files[*nf].rel && (nd.body.0..nd.body.1).contains(&at);
            assert!(
                defined_here || within(&uses, at) || in_notify,
                "{}: POINTER_DOWN_EVENT is used outside notify_pointer_down — the event must be sent there only",
                src.rel
            );
        }
    }

    // 包んだ実装からの知らせは notify_pointer_down を通る。
    let callers: usize = all
        .iter()
        .map(|s| call_positions(&s.bare, "notify_pointer_down").into_iter().filter(|&at| !s.bare[..at].trim_end().ends_with("fn")).count())
        .sum();
    assert!(callers >= 1, "notify_pointer_down must be called (the wrapped mouseDown: reports through it)");
}

#[test]
fn ac926_1_the_page_listens_for_the_name_rust_sends() {
    let view = read("../src/components/WebTabView.svelte");
    assert!(
        view.contains("'web_tab_pointer_down'") || view.contains("\"web_tab_pointer_down\""),
        "src/components/WebTabView.svelte must listen to 'web_tab_pointer_down' (the value of web_tab::POINTER_DOWN_EVENT)"
    );
}

// ---------------------------------------------------------------------------
// AC-926-3 守りを緩めない(要件93 契約11・13)
// ---------------------------------------------------------------------------

#[test]
fn ac926_3_the_press_is_picked_up_natively_and_on_macos_only() {
    let all = all_sources();

    // 押下に触るコードは native.rs(macOS だけの module)の pointer_probe の中だけ。
    let holders: Vec<&str> = all.iter().filter(|s| s.code.contains("mouseDown:")).map(|s| s.rel.as_str()).collect();
    assert_eq!(holders, ["web_tab/native.rs"], "`mouseDown:` is handled in src/web_tab/native.rs only");
    let native = all.iter().find(|s| s.rel == "web_tab/native.rs").expect("native.rs");
    let (a, b) = block_of(&native.bare, "mod pointer_probe").expect("native.rs has `mod pointer_probe { … }`");
    for (at, _) in native.code.match_indices("mouseDown:") {
        assert!((a..b).contains(&at), "native.rs: `mouseDown:` belongs inside pointer_probe");
    }
    let module = all.iter().find(|s| s.rel == "web_tab/mod.rs").expect("web_tab/mod.rs");
    assert!(
        squash(&module.code).contains("#[cfg(target_os=\"macos\")]pubmodnative;"),
        "web_tab/mod.rs keeps `#[cfg(target_os = \"macos\")] pub mod native;`"
    );

    // それを使う所も macOS だけ(mod.rs が macOS 以外用の native の代わりを持つなら問わない)。
    let stand_in = gated(module, NOT_MACOS).iter().any(|(a, b)| module.bare[*a..*b].contains("mod native"));
    let mut uses = 0;
    for src in all.iter().filter(|s| s.rel != "web_tab/native.rs") {
        let regions = gated(src, ON_MACOS);
        for at in word_positions(&src.bare, "pointer_probe") {
            uses += 1;
            assert!(
                stand_in || within(&regions, at),
                "{}: pointer_probe is used outside `#[cfg(target_os = \"macos\")]` — nothing happens on other platforms",
                src.rel
            );
        }
    }
    assert!(uses >= 1, "native::pointer_probe is used from outside native.rs");
}

#[test]
fn ac926_3_no_script_is_put_into_the_page() {
    let tree = Tree::web_tab();
    assert!(!tree.files.is_empty());

    // eval は今ある 1 か所(ページ内の検索の固定の文=契約7 の 2・11 の 3)だけ。
    let evals: Vec<(&str, usize)> =
        tree.files.iter().map(|s| (s.rel.as_str(), call_positions(&s.bare, "eval").len())).filter(|(_, n)| *n > 0).collect();
    assert_eq!(evals, [("web_tab/mod.rs", 1)], "the only eval in web_tab/ is the find script of web_tab_find");
    let find = tree.named("web_tab_find");
    assert_eq!(find.len(), 1);
    assert!(calls(tree.body(find[0].0, &find[0].1), "eval"), "…and it is inside web_tab_find");

    for src in &tree.files {
        for forbidden in
            ["initialization_script", "evaluate_script", "evaluateJavaScript", "callAsyncJavaScript", "addUserScript", "WKUserScript"]
        {
            assert!(!src.code.contains(forbidden), "{}: no script goes into a Web tab's page (`{forbidden}`)", src.rel);
        }
    }
}

const WEB_TAB_COMMANDS: [&str; 13] = [
    "web_tab_create",
    "web_tab_set_bounds",
    "web_tab_set_visible",
    "web_tab_navigate",
    "web_tab_go",
    "web_tab_zoom",
    "web_tab_find",
    "web_tab_focus",
    "web_tab_close",
    "web_tab_reset_window",
    "web_tab_repository",
    "web_tab_page_url",
    "web_tab_local_file",
];

#[test]
fn ac926_3_the_page_gets_no_way_to_call_vellis_and_no_command_is_added() {
    let tree = Tree::web_tab();

    // ページから Vellis へ値を返す経路(script message handler・custom protocol)を作らない。
    for src in &tree.files {
        for forbidden in [
            "addScriptMessageHandler",
            "WKScriptMessageHandler",
            "userContentController",
            "ipc_handler",
            "register_uri_scheme_protocol",
            "register_asynchronous_uri_scheme_protocol",
        ] {
            assert!(!src.code.contains(forbidden), "{}: a Web tab's page gets no channel to Vellis (`{forbidden}`)", src.rel);
        }
    }

    // 門は今までどおり: web- の label は全部断る(command の名前で通す例外を作らない)。
    let admit = tree.named("admit");
    assert_eq!(admit.len(), 1, "web_tab/ defines admit once");
    let body = tree.body(admit[0].0, &admit[0].1);
    assert!(squash(body).starts_with("if!is_web_tab_label("), "admit lets a call through only when the webview is not a Web tab: {body}");
    assert_eq!(body.matches("Some(").count(), 1, "admit has one way through: {body}");
    assert!(calls(body, "reject"), "a call from a Web tab is rejected: {body}");
    assert!(!body.contains("matches!") && !squash(body).contains("command()=="), "no command is exempt from the gate: {body}");

    // 新しい command は無い。
    let commands: usize = tree.files.iter().map(|s| s.code.matches("#[tauri::command]").count()).sum();
    assert_eq!(commands, WEB_TAB_COMMANDS.len(), "web_tab/ has the 13 commands it had — the press adds none");
    let lists = generate_handler_lists(&source("lib.rs").bare);
    assert_eq!(lists.len(), 2, "lib.rs builds the invoke handler twice (webdriver / not)");
    for list in &lists {
        let web: Vec<&str> = list.iter().map(String::as_str).filter(|n| n.starts_with("web_tab_")).collect();
        assert_eq!(web, WEB_TAB_COMMANDS, "the registered web_tab_* commands are the 13 there were");
        assert!(!list.iter().any(|n| n.contains("pointer")), "no command for the press: {list:?}");
    }
}

fn features_of(dep: &toml::Value) -> BTreeSet<String> {
    dep.get("features")
        .and_then(|f| f.as_array())
        .map(|a| a.iter().filter_map(|v| v.as_str()).map(str::to_string).collect())
        .unwrap_or_default()
}

fn set(items: &[&str]) -> BTreeSet<String> {
    items.iter().map(|s| s.to_string()).collect()
}

#[test]
fn ac926_3_no_dependency_and_no_objc_feature_is_added_for_the_press() {
    let cargo: toml::Value = toml::from_str(&read("Cargo.toml")).expect("Cargo.toml");
    let deps = cargo.get("dependencies").and_then(|d| d.as_table()).expect("[dependencies]");
    let mac = cargo
        .get("target")
        .and_then(|t| t.get("cfg(target_os = \"macos\")"))
        .and_then(|t| t.get("dependencies"))
        .and_then(|d| d.as_table())
        .expect("[target.'cfg(target_os = \"macos\")'.dependencies]");

    let names: BTreeSet<String> = mac.keys().cloned().collect();
    assert_eq!(names, set(&["objc2", "objc2-app-kit", "objc2-foundation"]), "the macOS-only dependencies are the three there were");
    for forbidden in ["block2", "objc2-web-kit"] {
        assert!(!deps.contains_key(forbidden) && !mac.contains_key(forbidden), "`{forbidden}` must not become a direct dependency");
    }

    // features は今あるものの範囲(NSEvent・NSView などを足さない。型なしの msg_send! で呼ぶ)。
    assert!(features_of(&mac["objc2"]).is_empty(), "objc2 gets no feature");
    let app_kit = features_of(&mac["objc2-app-kit"]);
    let allowed = set(&["std", "NSGraphics", "NSResponder", "NSWindow", "NSWindowTab", "NSWindowTabGroup"]);
    assert!(app_kit.is_subset(&allowed), "objc2-app-kit features must not grow: added {:?}", app_kit.difference(&allowed).collect::<Vec<_>>());
    let foundation = features_of(&mac["objc2-foundation"]);
    let allowed = set(&["std", "NSArray", "NSString"]);
    assert!(
        foundation.is_subset(&allowed),
        "objc2-foundation features must not grow: added {:?}",
        foundation.difference(&allowed).collect::<Vec<_>>()
    );
}
