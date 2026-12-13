//! Issue #917 — 要件93 の `web_tab_repository` の `top` と `web_tab_local_file` の `uri`(手元のパス → アプリの URI)。
//!
//! ## 調べと決定(オーケストレーター 2026-12-10)
//! Issue の前提(「Rust は生のパス・ページは `%`・`#`・`?` を符号化するので食い違う」)は誤り。アプリの URI の形(app URI)は
//! 「`file://` + パスの文字そのまま(符号化しない)」で、Rust の `Uri::with_path`(src/fs/uri.rs)・ツリーの項目・文書タブの
//! `content.uri`・窓の `root` はすべてこの形。src/lib/uri.ts が `%#?` を符号化するのは `appUriToUrl` で WHATWG の `new URL` に
//! 渡す直前だけで、`urlToAppUri` / `decodePercentLenient` で生の形に戻す(Issue #845)。ページは src/lib/web-tab/menu.ts の
//! `isInsideTop` / `canOpenOnWeb` / `canOpenFileOnWeb` で `repo.top` と生の `content.uri` を文字列で比べ、`web_tab_local_file` の
//! `uri` は Open Local File で `open_document` 等にそのまま渡り、Rust の `Uri::parse`(復号しない)で読まれる。だから Rust で
//! `top` / `uri` を符号化すると、`#` や `%` を含むフォルダで判定と手元で開くパスが逆に壊れる。
//!
//! 直し: Rust に「手元のパス → app URI」の小さな関数を 1 つ置き(`vellis_lib::fs::uri::file_uri`)、`web_tab_repository` の `top`
//! と `web_tab_local_file` の `uri` はそれで作る(規則は今と同じ=符号化しない。`Uri::with_path` の file の場合と同じ文字列)。
//! Rust とページの答えが同じ規則になることを、共有の表(リポジトリ直下の fixtures/issue917-file-uris.json)で両方のテストから
//! 固定する(ページの側= src/lib/web-tab/menu.issue917-file-uri.acceptance.test.ts)。
//!
//! ## 受け入れ
//! - **AC-917-1** 共有の表の各行で、Rust の `file_uri(path)` が `appUri` と一致し、`Uri::parse(appUri)` の path が `path` に戻り、
//!   `Uri::parse("file:///").with_path(path)` の文字列も `appUri` と同じ
//! - **AC-917-2** `web_tab_repository` / `web_tab_local_file` が、本物の `#`・`%`・`?`・空白・日本語入りのフォルダで生の app URI
//!   (`file_uri` の答え)を返し、それが `Uri::parse` で実在のパスに戻る
//! - **AC-917-3** src/web_tab/mod.rs に手で組んだ `format!("file://`(コメントを除く)が無い
//! - (AC-917-4 はページの側のテスト)
//!
//! ## 実装が満たす口(オーケストレーター決定)
//! ```rust
//! // src/fs/uri.rs
//! /// `file://` + the path as it is (the app URI form; nothing escaped).
//! pub fn file_uri(path: &std::path::Path) -> String;
//! ```
//! Tauri の command は足さない(command の本数は acceptance_req93b.rs ほかが固定している)。
//!
//! ## 判断の記録(test-writer 2026-12-10)
//! - 表の読み込みは `serde_json::Value`(serde_json は既に依存にある。テストのための型を足さない)
//! - 本物の動きの一時フォルダは tempfile(既に dev-dependency)。macOS の `/var` → `/private/var` を避けるため canonicalize
//!   した上に作る(`local_path_of` は `file://` の root を canonicalize しないので、そのまま比べられる)
//! - `.git` は repo.rs の `find_repository` / `read_repository` / `local_file_of` が読む最小のもの: `HEAD`=`ref: refs/heads/main`・
//!   `config` の `[remote "origin"] url`・`refs/heads/main`・`refs/remotes/origin/main`・`refs/remotes/origin/HEAD`
//! - ページの URL は手で符号化したもの(unreserved 以外を `%XX`)と、`web_tab_page_url` が作るものの両方で `web_tab_local_file`
//!   に渡す(手元 → Web → 手元 の往復で同じ app URI に戻ることも見る)
//! - 実装の前は `file_uri` が無いのでこのファイル全体がコンパイルできない(=未実装の赤)。AC-917-2 の値そのものは今の
//!   `format!("file://{}", …)` と同じ規則なので、実装の後は「規則を変えていないこと」の固定になる

use std::fs;
use std::path::{Path, PathBuf};

use vellis_lib::fs::uri::{file_uri, Uri};
use vellis_lib::web_tab::{web_tab_local_file, web_tab_page_url, web_tab_repository};

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

/// 無いファイルは空文字(=その上のアサートが赤になる)。
fn read_source_or_empty(rel: &str) -> String {
    fs::read_to_string(manifest_dir().join(rel)).unwrap_or_default()
}

/// 行のコメント(`//`・`///`・`//!`)を落とす。`://` の `//` はコメントでない(acceptance_issue978.rs と同じ流儀)。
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

struct Row {
    path: String,
    app_uri: String,
}

fn table() -> Vec<Row> {
    let file = manifest_dir().join("../fixtures/issue917-file-uris.json");
    let text = fs::read_to_string(&file).unwrap_or_else(|e| panic!("the shared table {}: {e}", file.display()));
    let json: serde_json::Value = serde_json::from_str(&text).expect("the shared table is JSON");
    json["rows"]
        .as_array()
        .expect("rows")
        .iter()
        .map(|r| Row {
            path: r["path"].as_str().expect("path").to_string(),
            app_uri: r["appUri"].as_str().expect("appUri").to_string(),
        })
        .collect()
}

// ---------------------------------------------------------------------------
// AC-917-1 共有の表
// ---------------------------------------------------------------------------

#[test]
fn ac917_1_the_shared_table_covers_the_characters_that_url_parsers_read_specially() {
    let rows = table();
    assert!((8..=16).contains(&rows.len()), "8〜12 行ほど(今 {})", rows.len());
    for needle in ["%", "#", "?", " ", "+", "設計", "50% off", "a#b?c%d"] {
        assert!(
            rows.iter().any(|r| r.path.contains(needle)),
            "表に {needle:?} を含むパスがある"
        );
    }
    assert!(
        rows.iter().any(|r| !r.path.contains(['%', '#', '?', ' ', '+']) && r.path.is_ascii()),
        "ふつうのパスの行もある"
    );
}

#[test]
fn ac917_1_file_uri_is_file_scheme_plus_the_path_as_it_is() {
    for row in table() {
        let path = Path::new(&row.path);
        assert_eq!(file_uri(path), row.app_uri, "file_uri({:?})", row.path);
        assert_eq!(row.app_uri, format!("file://{}", row.path), "表の appUri は file:// + パスそのまま: {:?}", row.path);
    }
}

#[test]
fn ac917_1_uri_parse_reads_the_app_uri_back_to_the_same_path() {
    for row in table() {
        let uri = Uri::parse(&row.app_uri).unwrap_or_else(|e| panic!("Uri::parse({:?}): {e:?}", row.app_uri));
        assert_eq!(uri.scheme, "file");
        assert!(uri.authority.is_none());
        assert_eq!(uri.path, PathBuf::from(&row.path), "Uri::parse({:?}).path", row.app_uri);
        // file_uri の答えも同じパスへ戻る。
        let back = Uri::parse(&file_uri(Path::new(&row.path))).expect("parse file_uri");
        assert_eq!(back.path, PathBuf::from(&row.path), "Uri::parse(file_uri({:?})).path", row.path);
    }
}

#[test]
fn ac917_1_file_uri_agrees_with_uri_with_path() {
    let base = Uri::parse("file:///").expect("file:///");
    for row in table() {
        let with = base.with_path(&row.path);
        assert_eq!(with.to_string(), row.app_uri, "Uri::with_path({:?})", row.path);
        assert_eq!(file_uri(Path::new(&row.path)), with.to_string(), "file_uri と Uri::with_path が同じ: {:?}", row.path);
    }
}

// ---------------------------------------------------------------------------
// AC-917-2 本物の `#`・`%`・`?`・空白・日本語入りのフォルダ
// ---------------------------------------------------------------------------

const SHA: &str = "0123456789abcdef0123456789abcdef01234567";

fn write(path: &Path, text: &str) {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).expect("mkdir");
    }
    fs::write(path, text).expect("write");
}

/// 作業木の最上位の名前(`#`・`%`・`?`・空白・日本語・`+`)。
const TOP_NAME: &str = "proj #1 50% off q?r 設計 書+α";
/// 文書(`#`・`?`・`%` 入りの名前)と、日本語・空白の入ったフォルダの下の文書。
const DOC_A: &str = "docs/a#b?c%d.md";
const DOC_B: &str = "docs/メモ 1/x y.md";

/// 一時フォルダ(canonicalize 済み)の下に、`.git` を持つ作業木を作る。戻り=作業木の最上位(実在・canonical)。
fn special_repo(tmp: &Path) -> PathBuf {
    let base = fs::canonicalize(tmp).expect("canonicalize tmp");
    let top = base.join(TOP_NAME);
    let git = top.join(".git");
    write(&git.join("HEAD"), "ref: refs/heads/main\n");
    write(
        &git.join("config"),
        "[core]\n\trepositoryformatversion = 0\n\
         [remote \"origin\"]\n\turl = https://github.com/o/r.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n\
         [branch \"main\"]\n\tremote = origin\n\tmerge = refs/heads/main\n",
    );
    write(&git.join("refs/heads/main"), &format!("{SHA}\n"));
    write(&git.join("refs/remotes/origin/main"), &format!("{SHA}\n"));
    write(&git.join("refs/remotes/origin/HEAD"), "ref: refs/remotes/origin/main\n");
    write(&top.join(DOC_A), "a\n");
    write(&top.join(DOC_B), "b\n");
    write(&top.join("README.md"), "# r\n");
    let top = fs::canonicalize(&top).expect("canonicalize top");
    assert!(top.join(DOC_A).is_file() && top.join(DOC_B).is_file(), "the documents are on disk");
    top
}

/// ページの URL のパスの符号化(unreserved 以外を `%XX`。`/` は区切りとして残す)。
fn encode_page_path(rel: &str) -> String {
    rel.split('/')
        .map(|seg| {
            seg.bytes()
                .map(|b| {
                    if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~') {
                        (b as char).to_string()
                    } else {
                        format!("%{b:02X}")
                    }
                })
                .collect::<String>()
        })
        .collect::<Vec<_>>()
        .join("/")
}

#[test]
fn ac917_2_web_tab_repository_top_is_the_raw_app_uri_of_the_working_tree() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let top = special_repo(tmp.path());
    let root = file_uri(&top);
    assert!(root.contains('#') && root.contains('%') && root.contains('?'), "root は生の形: {root}");

    let repo = web_tab_repository(root.clone()).expect("the root is a repository with a GitHub remote");
    assert_eq!(repo.web_url, "https://github.com/o/r");
    assert_eq!(repo.host, "github");
    assert_eq!(repo.top, file_uri(&top), "top は file_uri(作業木の最上位)= 生の app URI");
    assert_eq!(repo.top, root, "root が最上位そのものなら top は root と同じ文字列(ページの判定が文字列で比べる)");
    assert_eq!(Uri::parse(&repo.top).expect("parse top").path, top, "top は Uri::parse で実在の最上位に戻る");

    // 最上位の下のフォルダを root にしても、top は最上位の生の app URI。
    let sub_root = file_uri(&top.join("docs"));
    let from_sub = web_tab_repository(sub_root).expect("a repository up the chain");
    assert_eq!(from_sub.top, file_uri(&top));
}

#[test]
fn ac917_2_web_tab_local_file_uri_is_the_raw_app_uri_of_the_file_on_disk() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let top = special_repo(tmp.path());
    let root = file_uri(&top);

    for rel in [DOC_A, DOC_B] {
        let page = format!("https://github.com/o/r/blob/main/{}", encode_page_path(rel));
        let local = web_tab_local_file(root.clone(), page.clone())
            .unwrap_or_else(|| panic!("{page} の手元のファイル({rel})がある"));
        let doc = top.join(rel);
        assert_eq!(local.uri, file_uri(&doc), "uri は file_uri(文書のパス)= 生の app URI: {page}");
        assert!(!local.is_dir);
        assert_eq!(local.version, "main");
        assert_eq!(local.notice, None, "HEAD も main なので知らせは無い");
        let back = Uri::parse(&local.uri).expect("parse uri");
        assert_eq!(back.path, doc, "uri は Uri::parse で実在の文書に戻る: {}", local.uri);
        assert!(back.path.is_file());
    }

    // フォルダ(tree)。
    let page = format!("https://github.com/o/r/tree/main/{}", encode_page_path("docs/メモ 1"));
    let local = web_tab_local_file(root.clone(), page).expect("the folder is on disk");
    assert!(local.is_dir);
    assert_eq!(local.uri, file_uri(&top.join("docs/メモ 1")));
    assert!(Uri::parse(&local.uri).expect("parse").path.is_dir());
}

#[test]
fn ac917_2_local_to_web_to_local_comes_back_to_the_same_app_uri() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let top = special_repo(tmp.path());
    let root = file_uri(&top);

    for rel in [DOC_A, DOC_B] {
        let doc_uri = file_uri(&top.join(rel));
        let page = web_tab_page_url(doc_uri.clone(), false).unwrap_or_else(|| panic!("{doc_uri} のページ"));
        assert!(page.url.starts_with("https://github.com/o/r/blob/main/"), "{}", page.url);
        assert!(!page.url.contains('#') && !page.url.contains('?') && !page.url.contains(' '), "ページの URL は符号化されている: {}", page.url);
        let local = web_tab_local_file(root.clone(), page.url.clone()).unwrap_or_else(|| panic!("{} の手元", page.url));
        assert_eq!(local.uri, doc_uri, "手元 → Web → 手元 で同じ生の app URI に戻る");
    }
}

// ---------------------------------------------------------------------------
// AC-917-3 web_tab/mod.rs に手で組んだ file:// が無い
// ---------------------------------------------------------------------------

#[test]
fn ac917_3_web_tab_mod_builds_no_file_uri_by_hand() {
    let src = read_source_or_empty("src/web_tab/mod.rs");
    assert!(!src.is_empty(), "src/web_tab/mod.rs を読める");
    let code = strip_line_comments(&src);
    assert!(
        !code.contains("format!(\"file://"),
        "web_tab/mod.rs は file:// を手で組まない(file_uri を使う)"
    );
    assert!(code.contains("file_uri"), "web_tab/mod.rs は file_uri を使う");
}

#[test]
fn ac917_3_file_uri_lives_in_fs_uri() {
    let code = strip_line_comments(&read_source_or_empty("src/fs/uri.rs"));
    assert!(code.contains("pub fn file_uri("), "src/fs/uri.rs に pub fn file_uri がある");
}
