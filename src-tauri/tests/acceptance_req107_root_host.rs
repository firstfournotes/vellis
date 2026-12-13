//! 要件107 の受け入れテスト AC-107-8(#1008・docs/requirements/req-107.md「3 の追補」4〜6)— ssh の root の窓は、ターミナルの
//! タブが無くても(ssh が動いていなくても)、窓の名前を `<今の名前> — ssh: <root のホスト>` にする。Rust 側(窓の名前の決め方の
//! 純関数と、窓の名前を付ける所すべてがそれを使うことのソースの走査)。ページ側(帯)は
//! `src/lib/layout/ssh-title.root-host.req107.acceptance.test.ts`、実機は `tests/e2e/specs/req107-ssh-title-gate.e2e.ts` の G7・G5。
//!
//! ## 作りの形(テストが求める名前と形。test-writer が決めた 2026-12-13)
//!
//! ```text
//! src-tauri/src/terminal/ssh_host.rs(今のファイルに足す)
//!   /// ssh の root(`ssh://[user@]host[:port]/path`)のホスト。利用者とポートは捨てる(user は None)。IPv6 は角括弧ごと。
//!   /// ssh の root でない(file:// ・素のパス)・root が無い(None=履歴の選択の画面)・ホストが空なら None。
//!   pub fn root_ssh_host(root: Option<&str>) -> Option<SshHost>
//!   /// 窓の名前に足すホスト: フォーカスのタブの ssh のホスト(focused)があればそれ、無ければ root のホスト(契約3 の追補 5)。
//!   pub fn window_ssh_host(root: Option<&str>, focused: Option<&SshHost>) -> Option<SshHost>
//!   /// 窓の名前: window_title_with_ssh(&derive_window_title(root), window_ssh_host(root, focused).as_ref())
//!   pub fn window_title_for_root(root: Option<&str>, focused: Option<&SshHost>) -> String
//! ```
//!
//! 窓の名前を付ける所(`set_title(` / builder の `.title(`)は、すべてこの規則で名前を作る(`window_title_for_root(` か、
//! `window_title_with_ssh(&derive_window_title(r), <window_ssh_host / root_ssh_host の答え>)`):
//! `commands/app.rs` の `init_window`・`commands/root.rs` の `set_root`・`ipc/handler.rs` の `handle_open_path`(新しい窓の
//! builder)と `handle_switch_root`・`commands/window.rs` の `create_window`(新しい窓の builder)・`commands/terminal_ssh.rs` の
//! `terminal_ssh_status`(ssh が終わったら root のホストに戻す。root の切り替えと行き違ったときの `title_after_root_change` には、
//! 読み直した root の `window_ssh_host` を渡す)。
//!
//! 不変(契約5 の 1・3 の追補 6): `derive_window_title`・`window_title_with_ssh`・`title_after_root_change` の答えは変えない
//! (それぞれ acceptance_req17.rs・acceptance_req107.rs が固定している)。
//!
//! acceptance_req107.rs の今のテストとの両立(terminal_ssh_status): 18 / 18b は command の本体に
//! `derive_window_title(<その窓の root>)` と `window_title_with_ssh(` を求めるので、そこでは `window_title_for_root(` でなく
//! `window_title_with_ssh(&derive_window_title(root…), window_ssh_host(root…, host).as_ref())` の形で書く。18d は
//! `title_after_root_change(…)` の引数に `host` の文字を求めるので、3 番目は `window_ssh_host(root_after…, host).as_ref()` と
//! その場で書くか、名前に host を含む変数にする。
//!
//! ## 判断の記録(test-writer 2026-12-13)
//! - **ファイルを分けた**(acceptance_req107.rs に足さない): 新しい関数を import すると、実装の前はこのファイルのコンパイルが
//!   通らない。acceptance_req107.rs に足すと、そこの既存の 30 件ほども一緒に落ちて、赤の理由が見分けられない。分ければ、赤は
//!   このファイルだけ(cargo test 全体はこのファイルのコンパイルで落ちる=実装の前の赤)
//! - root のホストの `user` は None(利用者は窓の名前に出さない=(g)・要件17。持たなければ漏れようがない)
//! - root のホストは整えない(clean_host_label を通すかは決めない)。表には普通のホスト名だけを置く
//! - 戻る先の無い Dashboard(root が None)ではホストを付けない。root が None でフォーカスのホストがあるとき
//!   (`window_title_for_root(None, Some(..))`)は決めない(ページは Dashboard の間 focused を null で送る)
//! - `ssh://host`(パスが無い)は root にならない(Uri::parse が拒む)ので表に置かない

use std::path::{Path, PathBuf};

use vellis_lib::terminal::ssh_host::{
    root_ssh_host, title_after_root_change, window_ssh_host, window_title_for_root, window_title_with_ssh, SshHost,
    SSH_TITLE_SEPARATOR,
};
use vellis_lib::window::title::derive_window_title;

// ---------------------------------------------------------------------------
// helpers(acceptance_req107.rs と同じ作り)
// ---------------------------------------------------------------------------

fn host(name: &str, user: Option<&str>) -> SshHost {
    SshHost { host: name.to_string(), user: user.map(str::to_string) }
}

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

fn code_of(rel: &str) -> String {
    strip_line_comments(&read_source_or_empty(rel))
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

/// `fn name(…) … {` / `fn name<…>(…) … {` の本体(波かっこの内側)と、その範囲(バイト)。
fn fn_body_span(code: &str, name: &str) -> Option<(usize, usize)> {
    let mut search = 0;
    while let Some(rel) = code[search..].find(&format!("fn {name}")) {
        let at = search + rel;
        search = at + 3;
        let after = &code[at + 3 + name.len()..];
        let Some(next) = after.chars().next() else { continue };
        if next != '(' && next != '<' {
            continue;
        }
        let open = at + 3 + name.len() + after.find('(')?;
        let close_params = matching_close(code, open);
        let brace = code[close_params..].find('{')? + close_params;
        // `fn f(…);`(本体の無い宣言)は飛ばす。
        if code[close_params..brace].contains(';') {
            continue;
        }
        let close = matching_close(code, brace);
        return Some((brace + 1, close));
    }
    None
}

fn fn_body(code: &str, name: &str) -> Option<String> {
    fn_body_span(code, name).map(|(a, b)| code[a..b].to_string())
}

/// トップレベルの `,` で分けた引数(前後の空白を落とす)。
fn split_args(args: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut depth = 0i32;
    let mut current = String::new();
    for c in args.chars() {
        match c {
            '<' | '(' | '[' | '{' => depth += 1,
            '>' | ')' | ']' | '}' => depth -= 1,
            _ => {}
        }
        if c == ',' && depth == 0 {
            out.push(std::mem::take(&mut current));
        } else {
            current.push(c);
        }
    }
    out.push(current);
    out.into_iter().map(|p| p.trim().to_string()).filter(|p| !p.is_empty()).collect()
}

/// `code` の中の `name(` の呼び出しすべての引数(かっこの内側)。`fn name(` の宣言と、`.name(` のメソッドの呼び出しは除く。
fn calls_of(code: &str, name: &str) -> Vec<String> {
    let needle = format!("{name}(");
    let mut out = Vec::new();
    let mut search = 0;
    while let Some(rel) = code[search..].find(&needle) {
        let at = search + rel;
        search = at + needle.len();
        let before = code[..at].chars().last();
        if before.is_some_and(|c| c.is_alphanumeric() || c == '_' || c == '.') {
            continue;
        }
        if code[..at].trim_end().ends_with("fn") {
            continue;
        }
        let open = at + name.len();
        out.push(code[open + 1..matching_close(code, open)].to_string());
    }
    out
}

/// `let <ident>` の初期化の式(`=` の後ろから、かっこの外の `;` まで)。`let mut` と型の注釈も受ける。最後に書いたものを返す。
fn let_initializer(body: &str, ident: &str) -> Option<String> {
    let mut found = None;
    let mut search = 0;
    while let Some(rel) = body[search..].find("let ") {
        let at = search + rel;
        search = at + 4;
        if at > 0 && body[..at].chars().last().is_some_and(|c| c.is_alphanumeric() || c == '_') {
            continue;
        }
        let rest = body[at + 4..].trim_start();
        let rest = rest.strip_prefix("mut ").map(str::trim_start).unwrap_or(rest);
        let Some(after) = rest.strip_prefix(ident) else { continue };
        if after.chars().next().is_some_and(|c| c.is_alphanumeric() || c == '_') {
            continue;
        }
        let rest_at = body.len() - after.len();
        let Some(eq_rel) = body[rest_at..].find('=') else { continue };
        let eq = rest_at + eq_rel;
        let mut depth = 0i32;
        let mut end = body.len();
        for (i, c) in body[eq + 1..].char_indices() {
            match c {
                '(' | '[' | '{' => depth += 1,
                ')' | ']' | '}' => depth -= 1,
                ';' if depth == 0 => {
                    end = eq + 1 + i;
                    break;
                }
                _ => {}
            }
        }
        found = Some(body[eq + 1..end].to_string());
    }
    found
}

/// 式の頭の識別子(`&` と空白を飛ばす)。`root.as_deref()` → `root`。
fn leading_ident(expr: &str) -> String {
    expr.trim_start_matches(|c: char| c == '&' || c.is_whitespace())
        .chars()
        .take_while(|c| c.is_alphanumeric() || *c == '_')
        .collect()
}

/// 式と、その中の識別子の `let` の初期化をたどってつないだもの(深さ 3)。変数名を決め打ちしないため。
fn traced(body: &str, expr: &str) -> String {
    let mut all = expr.to_string();
    let mut frontier = vec![expr.to_string()];
    let mut seen: Vec<String> = Vec::new();
    for _ in 0..3 {
        let mut next = Vec::new();
        for e in &frontier {
            let idents: Vec<String> = e
                .split(|c: char| !(c.is_alphanumeric() || c == '_'))
                .filter(|w| !w.is_empty() && w.chars().next().is_some_and(|c| c.is_alphabetic() || c == '_'))
                .map(str::to_string)
                .collect();
            for id in idents {
                if seen.contains(&id) {
                    continue;
                }
                seen.push(id.clone());
                if let Some(init) = let_initializer(body, &id) {
                    all.push('\n');
                    all.push_str(&init);
                    next.push(init);
                }
            }
        }
        if next.is_empty() {
            break;
        }
        frontier = next;
    }
    all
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

/// `pos` を本体に含む、いちばん内側の `fn` の名前。
fn enclosing_fn(code: &str, pos: usize) -> Option<String> {
    let mut best: Option<(usize, String)> = None;
    let mut search = 0;
    while let Some(rel) = code[search..pos.min(code.len())].find("fn ") {
        let at = search + rel;
        search = at + 3;
        if at > 0 && code[..at].chars().last().is_some_and(|c| c.is_alphanumeric() || c == '_') {
            continue;
        }
        let name: String = code[at + 3..].chars().take_while(|c| c.is_alphanumeric() || *c == '_').collect();
        if name.is_empty() {
            continue;
        }
        if let Some((from, to)) = fn_body_span(&code[at..], &name) {
            let (from, to) = (at + from, at + to);
            if from <= pos && pos <= to && best.as_ref().is_none_or(|(s, _)| at > *s) {
                best = Some((at, name));
            }
        }
    }
    best.map(|(_, n)| n)
}

/// 窓の名前の規則の関数(どれかを通して名前を作る)。
const RULES: [&str; 3] = ["window_title_for_root(", "window_ssh_host(", "root_ssh_host("];

/// 窓の名前を Rust が付ける所(ファイル・関数)。オーケストレーターの grep と test-writer の grep(2026-12-13)。
const SITES: [(&str, &str); 6] = [
    ("src/commands/app.rs", "init_window"),
    ("src/commands/root.rs", "set_root"),
    ("src/ipc/handler.rs", "handle_open_path"),
    ("src/ipc/handler.rs", "handle_switch_root"),
    ("src/commands/window.rs", "create_window"),
    ("src/commands/terminal_ssh.rs", "terminal_ssh_status"),
];

/// 文書の窓でない窓・ダイアログの決まった名前(`.title(` の引数がこれなら root から作る名前ではない)。
fn is_fixed_title(arg: &str) -> bool {
    let a = arg.trim();
    if a.is_empty() || a.starts_with('"') {
        return true;
    }
    if a == "dialog.title" {
        return true;
    }
    // `DIALOG_TITLE`・`crate::terminal::QUIT_CONFIRMATION_TITLE` などの定数。
    let last = a.rsplit("::").next().unwrap_or(a);
    !last.is_empty() && last.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_')
}

// ---------------------------------------------------------------------------
// AC-107-8 純関数: root のホスト(3 の追補 4)
// ---------------------------------------------------------------------------

/// 1. ssh の root のホストは、authority のホストの部分だけ(利用者とポートは捨てる・IPv6 は角括弧ごと)。user は None。
#[test]
fn ac107_8_root_ssh_host_is_the_host_of_the_authority_only() {
    let cases: &[(&str, &str)] = &[
        ("ssh://mini/home/alice/notes", "mini"),
        ("ssh://alice@mini/home/alice/notes", "mini"),
        ("ssh://alice@mini:2222/home/alice/notes", "mini"),
        ("ssh://mini:2222/srv/docs", "mini"),
        ("ssh://mini/", "mini"),
        ("ssh://mini.example.com/notes", "mini.example.com"),
        ("ssh://alice@mini.example.com:22/notes/", "mini.example.com"),
        ("ssh://[::1]/home/a/notes", "[::1]"),
        ("ssh://[::1]:2222/home/a/notes", "[::1]"),
        ("ssh://alice@[::1]:2222/home/a/notes", "[::1]"),
        ("ssh://vellis-e2e/private/tmp/vgate-x/sshd/root", "vellis-e2e"),
    ];
    for (root, want) in cases {
        assert_eq!(root_ssh_host(Some(root)), Some(host(want, None)), "root_ssh_host({root:?}): the host only, no user, no port");
    }
}

/// 2. ssh の root でなければ(ローカルの root・root が無い=履歴の選択の画面)ホストは無い。ホストが空でも無い。
#[test]
fn ac107_8_a_root_that_is_not_ssh_has_no_host() {
    let cases: &[Option<&str>] = &[
        None,
        Some(""),
        Some("file:///Users/a/product-vellis"),
        Some("file:///Users/a/product-vellis/"),
        Some("file:///"),
        Some("/Users/a/docs"),
        Some("docs/notes"),
        Some("file:///Users/a/ssh:/mini"),
        Some("ssh:///home/a/notes"),
    ];
    for root in cases {
        assert_eq!(root_ssh_host(*root), None, "root_ssh_host({root:?}) is None");
    }
}

/// 3. 窓に足すホスト: フォーカスのタブの ssh のホストを優先し、無ければ root のホスト(3 の追補 5)。
#[test]
fn ac107_8_the_focused_tabs_host_comes_before_the_roots() {
    let other = host("other", Some("bob"));
    let mini = host("mini", Some("alice"));
    let ssh_root = Some("ssh://alice@mini:2222/home/alice/notes");
    let local_root = Some("file:///Users/a/product-vellis");

    assert_eq!(window_ssh_host(ssh_root, Some(&other)), Some(other.clone()), "the focused tab's ssh wins over the root's host");
    assert_eq!(window_ssh_host(ssh_root, None), Some(host("mini", None)), "no ssh in front: the root's host");
    assert_eq!(window_ssh_host(local_root, Some(&mini)), Some(mini.clone()), "a local root: the focused tab's ssh (AC-107-4 as before)");
    assert_eq!(window_ssh_host(local_root, None), None, "a local root without ssh in front: nothing");
    assert_eq!(window_ssh_host(None, None), None, "the history picker: nothing");
}

// ---------------------------------------------------------------------------
// AC-107-8 純関数: 窓の名前(3 の追補 4〜6。ページの帯と同じ表)
// ---------------------------------------------------------------------------

/// 4. `<今の名前> — ssh: <ホスト>`。この表は `src/lib/layout/ssh-title.root-host.req107.acceptance.test.ts` の
///    ROOT_TITLE_CASES と同じ(帯と窓の名前が同じ文字=契約3 の 2)。片方を変えるときは両方を変える(vitest が突き合わせる)。
#[test]
fn ac107_8_window_title_for_root_matches_the_page() {
    let mini_alice = host("mini", Some("alice"));
    let other_bob = host("other", Some("bob"));
    let ip = host("127.0.0.1", Some("alice"));
    let cases: Vec<(Option<&str>, Option<&SshHost>, &str)> = vec![
        // ssh の root: ターミナルが無くても root のホストが付く。利用者・ポートは出さない。
        (Some("ssh://mini/home/alice/notes"), None, "notes — ssh: mini"),
        (Some("ssh://alice@mini:2222/home/alice/notes"), None, "notes — ssh: mini"),
        (Some("ssh://alice@mini/home/alice/notes/"), None, "notes — ssh: mini"),
        (Some("ssh://mini:2222/srv/docs"), None, "docs — ssh: mini"),
        (Some("ssh://mini/"), None, "vellis — ssh: mini"),
        (Some("ssh://[::1]:2222/home/a/notes"), None, "notes — ssh: [::1]"),
        (Some("ssh://mini.example.com/notes"), None, "notes — ssh: mini.example.com"),
        // フォーカスのタブの ssh が優先・`— ssh:` は 1 つ。
        (Some("ssh://alice@mini:2222/home/alice/notes"), Some(&other_bob), "notes — ssh: other"),
        (Some("ssh://mini/home/alice/notes"), Some(&mini_alice), "notes — ssh: mini"),
        (Some("ssh://vellis-e2e/tmp/sshd/root"), Some(&ip), "root — ssh: 127.0.0.1"),
        // ローカルの root は今のまま(フォーカスのタブの ssh だけ)。
        (Some("file:///Users/a/product-vellis"), None, "product-vellis"),
        (Some("file:///Users/a/product-vellis"), Some(&mini_alice), "product-vellis — ssh: mini"),
        (Some("/Users/a/docs"), None, "docs"),
        (Some("file:///"), None, "vellis"),
        // 戻る先の無い Dashboard(root が無い): 付けない。
        (None, None, "vellis"),
    ];
    for (root, focused, want) in &cases {
        let got = window_title_for_root(*root, *focused);
        assert_eq!(got, *want, "window_title_for_root({root:?}, {focused:?})");
        assert!(got.matches(SSH_TITLE_SEPARATOR).count() <= 1, "one `— ssh:` at most: {got:?}");
        for leak in ["alice", "bob", "@", "2222"] {
            assert!(!got.contains(leak), "no user and no port in the window title: {got:?} contains {leak:?}");
        }
    }
}

/// 5. 窓の名前は今の規則の組み合わせ(derive_window_title の名前 + window_title_with_ssh の書き方)。ssh の root では
///    `— ssh:` がちょうど 1 つ・ローカルの root でフォーカスのホストが無ければ derive_window_title のまま。
#[test]
fn ac107_8_window_title_for_root_is_the_name_and_the_ssh_part() {
    let roots: [Option<&str>; 8] = [
        None,
        Some("file:///Users/a/product-vellis"),
        Some("/Users/a/docs"),
        Some("ssh://mini/"),
        Some("ssh://mini/home/a/notes"),
        Some("ssh://alice@mini:2222/home/a/notes"),
        Some("ssh://[::1]:2222/x/y"),
        Some("ssh://alice@other:22/srv/wiki/"),
    ];
    let focus = host("focus-host", Some("carol"));
    for root in roots {
        for focused in [None, Some(&focus)] {
            if root.is_none() && focused.is_some() {
                continue; // 決めない(判断の記録)
            }
            let got = window_title_for_root(root, focused);
            let want = window_title_with_ssh(&derive_window_title(root), window_ssh_host(root, focused).as_ref());
            assert_eq!(got, want, "window_title_for_root({root:?}, {focused:?}) = the name + the ssh part");
            assert!(got.starts_with(&derive_window_title(root)), "the name is derive_window_title's, unchanged: {got:?}");
            let is_ssh_root = root.is_some_and(|r| r.starts_with("ssh://"));
            if is_ssh_root || focused.is_some() {
                assert_eq!(got.matches(SSH_TITLE_SEPARATOR).count(), 1, "exactly one `— ssh:`: {got:?}");
            } else {
                assert_eq!(got, derive_window_title(root), "a local root without ssh in front stays as it was: {got:?}");
            }
        }
    }
}

/// 6. 不変(3 の追補 6・契約5 の 1): 今の関数の答えは変わらない(ssh の root でも、名前に root のホストを入れない)。
///    ホストを足すのは、窓の名前を付ける側(window_title_for_root)だけ。
#[test]
fn ac107_8_the_existing_rules_answer_as_before_for_an_ssh_root() {
    assert_eq!(derive_window_title(Some("ssh://alice@mini:2222/home/alice/notes")), "notes");
    assert_eq!(derive_window_title(Some("ssh://mini/")), "vellis");
    assert_eq!(window_title_with_ssh("notes", None), "notes");
    assert_eq!(
        title_after_root_change(Some("file:///a/old"), Some("ssh://mini/home/a/notes"), None, Some("old")),
        Some("notes".to_string()),
        "title_after_root_change keeps its answer (the caller passes the host it wants)"
    );
    assert_eq!(
        title_after_root_change(
            Some("file:///a/old"),
            Some("ssh://mini/home/a/notes"),
            window_ssh_host(Some("ssh://mini/home/a/notes"), None).as_ref(),
            Some("old")
        ),
        Some("notes — ssh: mini".to_string()),
        "with the root's host passed in, the title named again carries it"
    );
}

// ---------------------------------------------------------------------------
// AC-107-8 窓の名前を Rust が付ける所すべて(3 の追補 4。ソースの走査)
// ---------------------------------------------------------------------------

/// `body` の中で、窓の名前の規則(RULES)を使っているか。このファイルの別の関数を通して使っていてもよい。
fn uses_the_rule(code: &str, body: &str) -> bool {
    if RULES.iter().any(|r| body.contains(r)) {
        return true;
    }
    // このファイルの関数で、本体が規則を使うものを、body が呼んでいる。
    let mut search = 0;
    while let Some(rel) = code[search..].find("fn ") {
        let at = search + rel;
        search = at + 3;
        let name: String = code[at + 3..].chars().take_while(|c| c.is_alphanumeric() || *c == '_').collect();
        if name.is_empty() {
            continue;
        }
        let called = !calls_of(body, &name).is_empty();
        if called && fn_body(&code[at..], &name).is_some_and(|b| RULES.iter().any(|r| b.contains(r))) {
            return true;
        }
    }
    false
}

/// 7. 窓の名前を付ける所(SITES)は、どれも窓の名前を付けていて(`set_title(` / `.title(`)、名前を窓の名前の規則
///    (window_title_for_root / window_ssh_host / root_ssh_host)で作る。
#[test]
fn ac107_8_every_place_that_names_a_window_uses_the_roots_host() {
    let mut missing = Vec::new();
    for (file, func) in SITES {
        let code = code_of(file);
        assert!(!code.is_empty(), "{file} must exist");
        let body = fn_body(&code, func).unwrap_or_else(|| panic!("{file} defines fn {func}"));
        assert!(
            body.contains("set_title(") || body.contains(".title("),
            "{file}::{func} names the window (set_title / the builder's .title)"
        );
        if !uses_the_rule(&code, &body) {
            missing.push(format!("{file}::{func}"));
        }
    }
    assert!(
        missing.is_empty(),
        "these places name the window without the root's host (window_title_for_root / window_ssh_host / root_ssh_host): {missing:?}"
    );
}

/// 8. SITES の中では、名前は「規則を通した形」だけで作る: `window_title_with_ssh(` の 2 番目の引数は規則の答え
///    (window_ssh_host / root_ssh_host。`let` をたどる)で、`derive_window_title(` は `window_title_with_ssh(` の 1 番目の
///    引数の中でだけ使う(素の derive_window_title を窓の名前にしない)。
#[test]
fn ac107_8_the_title_is_never_the_bare_root_name_at_those_places() {
    let mut bad = Vec::new();
    for (file, func) in SITES {
        let code = code_of(file);
        let Some(body) = fn_body(&code, func) else {
            bad.push(format!("{file}: fn {func} is missing"));
            continue;
        };
        for args in calls_of(&body, "window_title_with_ssh") {
            let parts = split_args(&args);
            let second = parts.get(1).cloned().unwrap_or_default();
            let src = traced(&body, &second);
            if !src.contains("window_ssh_host(") && !src.contains("root_ssh_host(") {
                bad.push(format!("{file}::{func}: window_title_with_ssh({args}) — the host is not window_ssh_host / root_ssh_host's: {src}"));
            }
        }
        // derive_window_title( の呼び出しは、どれも window_title_with_ssh( の 1 番目の引数の中(か、その引数がたどる let の中)。
        let wrapped: Vec<String> = calls_of(&body, "window_title_with_ssh")
            .iter()
            .map(|a| traced(&body, split_args(a).first().map(String::as_str).unwrap_or("")))
            .collect();
        let bare = calls_of(&body, "derive_window_title").len();
        let inside: usize = wrapped.iter().map(|w| calls_of(w, "derive_window_title").len()).sum();
        if bare > inside {
            bad.push(format!(
                "{file}::{func}: derive_window_title(…) is used outside window_title_with_ssh(…) ({bare} calls, {inside} inside) — the root's host would be missing"
            ));
        }
    }
    assert!(bad.is_empty(), "{bad:#?}");
}

/// 9. 漏れが無い: src のどこでも、root から作る窓の名前(`set_title(<決まった名前でないもの>)`・builder の
///    `.title(<決まった名前でないもの>)`・`derive_window_title(`)は SITES の関数の中だけ(新しい所ができたら SITES に
///    足して、規則を通す)。window/title.rs・terminal/ssh_host.rs(規則そのもの)は除く。
#[test]
fn ac107_8_no_other_place_names_a_window_after_its_root() {
    let mut outside = Vec::new();
    for (rel, code) in all_rust_sources() {
        if rel == "window/title.rs" || rel == "terminal/ssh_host.rs" {
            continue;
        }
        for needle in ["set_title(", ".title(", "derive_window_title("] {
            let mut search = 0;
            while let Some(r) = code[search..].find(needle) {
                let at = search + r;
                search = at + needle.len();
                if needle == "derive_window_title(" && code[..at].trim_end().ends_with("fn") {
                    continue;
                }
                let open = at + needle.len() - 1;
                let arg = code[open + 1..matching_close(&code, open)].to_string();
                if needle != "derive_window_title(" && is_fixed_title(&arg) {
                    continue;
                }
                let func = enclosing_fn(&code, at).unwrap_or_else(|| "(no fn)".to_string());
                let site = format!("src/{rel}");
                if !SITES.iter().any(|(f, n)| *f == site && *n == func) {
                    outside.push(format!("{site}::{func}: {needle}{arg})"));
                }
            }
        }
    }
    assert!(
        outside.is_empty(),
        "a window is named after its root outside the known places (add it to SITES and make it use the rule): {outside:#?}"
    );
}

/// 10. terminal_ssh_status: ssh が終わったら root のホストに戻す・root の切り替えと行き違ったときも root のホストを保つ。
///     title_after_root_change(root_before, root_after, <host>, …) の <host> は、読み直した root(2 番目の引数と同じ変数)の
///     window_ssh_host / root_ssh_host の答え(前の root のホストや、フォーカスのホストだけを渡さない)。
#[test]
fn ac107_8_the_command_keeps_the_roots_host_when_the_root_changed_meanwhile() {
    let file = "src/commands/terminal_ssh.rs";
    let code = code_of(file);
    let body = fn_body(&code, "terminal_ssh_status").unwrap_or_else(|| panic!("{file} defines fn terminal_ssh_status"));
    let calls = calls_of(&body, "title_after_root_change");
    assert_eq!(calls.len(), 1, "terminal_ssh_status calls title_after_root_change once: {body}");
    let args = split_args(&calls[0]);
    assert_eq!(args.len(), 4, "title_after_root_change(root before, root after, host, title now): {args:?}");
    let root_after = leading_ident(&args[1]);
    assert!(!root_after.is_empty(), "the root after is a variable: {args:?}");
    let host_src = traced(&body, &args[2]);
    let rule_arg = ["window_ssh_host", "root_ssh_host"]
        .iter()
        .flat_map(|r| calls_of(&host_src, r))
        .map(|a| leading_ident(split_args(&a).first().map(String::as_str).unwrap_or("")))
        .collect::<Vec<_>>();
    assert!(
        !rule_arg.is_empty(),
        "the host given to title_after_root_change is window_ssh_host / root_ssh_host's: {host_src}"
    );
    assert!(
        rule_arg.iter().all(|a| *a == root_after),
        "that host is of the root read again ({root_after}), not of the root before: {rule_arg:?} in {host_src}"
    );
}
