//! 要件99(GitHub・GitLab・root の remote のホストの URL は、リンクを押したら Vellis の Web のタブで開く)の受け入れテスト —
//! Rust の側(docs/requirements/req-99.md・2026-12-10)。
//!
//! 見る AC: **AC-99-1** の最後の項目「規則は要件93 の `host_allowed` と同じ答えになる(同じ表で両方を確かめる)」と、
//! **AC-99-6** の「`host_allowed` の許すホストの集合は変わらない」。
//!
//! ## 同じ表を 2 か所で読む(test-writer 決定 2026-12-10・判断の記録 1)
//! 振り分けの表は `tests/fixtures/req99_link_route.tsv` の 1 つだけ。このファイルは、表の各行で要件93 の判定
//! (`host_allowed` と `classify`)が表の答えと同じであることを確かめる。画面の側(`src/lib/external-link.ts` の
//! `linkOpensInWebTab`)は `src/lib/external-link.acceptance.test.ts` が**同じ表**を読んで確かめる。両方が同じ表に合えば、
//! 画面の規則は要件93 の判定と同じ答えになる(req-99.md 判断の記録「同じ表のテストで両方を固定する」)。
//!
//! 表の 1 行の「Web のタブ」の意味(契約1 の 1・2): URL が読めて、scheme が `https`、ホストが `host_allowed(ホスト, extra)`。
//! extra は窓の root の remote(`webRepository.webUrl`)のホスト 1 つ(読めない・null なら空)。利用者が URL の欄に入れたホストは
//! 含めない(契約1 の 2)。
//!
//! ## 実装前の見立て
//! このファイルは今ある関数(要件93)だけを呼ぶので、実装の前から緑の見立て。赤/緑で実装を見るのは TypeScript の側。
//! ここが赤なら、表の行が要件93 の判定と食い違っている(表か要件93 の側の問題で、実装の問題ではない)。

use std::collections::BTreeSet;
use std::fs;
use std::path::PathBuf;

use tauri::Url;
use vellis_lib::web_tab::policy::{classify, host_allowed, Decision, BUILTIN_HOSTS};

#[derive(Debug)]
struct Row {
    line: usize,
    remote: Option<String>,
    url: String,
    web: bool,
}

fn table_path() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/req99_link_route.tsv")
}

fn table() -> Vec<Row> {
    let text = fs::read_to_string(table_path()).expect("tests/fixtures/req99_link_route.tsv");
    let mut rows = Vec::new();
    for (i, raw) in text.lines().enumerate() {
        if raw.trim().is_empty() || raw.starts_with('#') {
            continue;
        }
        let cols: Vec<&str> = raw.split('\t').collect();
        assert!(cols.len() >= 3, "line {}: remote<TAB>url<TAB>expect[<TAB>note]: {raw:?}", i + 1);
        let web = match cols[2] {
            "web" => true,
            "browser" => false,
            other => panic!("line {}: expect is web or browser, not {other:?}", i + 1),
        };
        rows.push(Row {
            line: i + 1,
            remote: if cols[0] == "-" { None } else { Some(cols[0].to_string()) },
            url: cols[1].to_string(),
            web,
        });
    }
    rows
}

/// The window-wide extra host (契約1 の 2 (iii)): the remote web URL's host, when it can be read.
fn extra_of(remote: Option<&str>) -> BTreeSet<String> {
    remote
        .and_then(|r| Url::parse(r).ok())
        .and_then(|u| u.host_str().map(|h| h.to_ascii_lowercase()))
        .into_iter()
        .collect()
}

/// 契約1 の 1 を要件93 の `host_allowed` で読んだもの。
fn opens_in_web_tab_by_host_allowed(url: &str, extra: &BTreeSet<String>) -> bool {
    match Url::parse(url) {
        Ok(u) if u.scheme() == "https" => u.host_str().is_some_and(|h| host_allowed(h, extra)),
        _ => false,
    }
}

#[test]
fn ac99_1_every_row_of_the_table_is_what_host_allowed_answers() {
    let rows = table();
    assert!(rows.len() >= 14, "the table has the 14 rows of AC-99-1 at least ({} rows)", rows.len());
    let mut wrong = Vec::new();
    for row in &rows {
        let extra = extra_of(row.remote.as_deref());
        let got = opens_in_web_tab_by_host_allowed(&row.url, &extra);
        if got != row.web {
            wrong.push(format!("line {}: {} (remote {:?}) → host_allowed says {}, the table says {}", row.line, row.url, row.remote, got, row.web));
        }
    }
    assert!(wrong.is_empty(), "the table and 要件93's host_allowed disagree:\n{}", wrong.join("\n"));
}

#[test]
fn ac99_1_every_row_is_what_classify_answers_for_main_frame_navigations() {
    // 同じ表で、Web のタブの中の移動の判定(要件93 契約4 の 2)も同じ答え: Web のタブ ⇔ classify が InTab。
    let mut wrong = Vec::new();
    for row in table() {
        let extra = extra_of(row.remote.as_deref());
        let in_tab = Url::parse(&row.url).map(|u| classify(&u, &extra) == Decision::InTab).unwrap_or(false);
        if in_tab != row.web {
            wrong.push(format!("line {}: {} (remote {:?}) → classify InTab = {}, the table says {}", row.line, row.url, row.remote, in_tab, row.web));
        }
    }
    assert!(wrong.is_empty(), "the table and 要件93's classify disagree:\n{}", wrong.join("\n"));
}

#[test]
fn ac99_1_the_table_holds_every_row_of_the_acceptance_criteria() {
    // 表から AC-99-1 の行が消えると、両方のテストが弱まる。AC の行がそのままあることを固定する。
    const R1: &str = "https://github.com/firstfournotes/product-vellis";
    const R2: &str = "https://gitlab.example.co.jp/grp/repo";
    let ac: [(Option<&str>, &str, bool); 14] = [
        (Some(R1), "https://github.com/firstfournotes/product-vellis/issues/978", true),
        (Some(R1), "https://github.com/anthropics/claude-code/pull/1", true),
        (Some(R1), "https://GitHub.com/x", true),
        (Some(R1), "https://gist.github.com/someone/1", true),
        (Some(R1), "https://gitlab.com/grp/sub/repo", true),
        (Some(R1), "http://github.com/firstfournotes/x", false),
        (Some(R1), "https://raw.githubusercontent.com/firstfournotes/x/main/a.md", false),
        (Some(R1), "https://someone.github.io/", false),
        (Some(R1), "https://github.com.evil.example/x", false),
        (Some(R1), "https://evilgithub.com/x", false),
        (Some(R1), "https://example.com/", false),
        (Some(R1), "mailto:a@example.com", false),
        (Some(R2), "https://gitlab.example.co.jp/other/x", true),
        (None, "https://gitlab.example.co.jp/other/x", false),
    ];
    let rows = table();
    for (remote, url, web) in ac {
        assert!(
            rows.iter().any(|r| r.remote.as_deref() == remote && r.url == url && r.web == web),
            "the table lacks the AC-99-1 row remote={remote:?} url={url} expect={}",
            if web { "web" } else { "browser" }
        );
    }
}

#[test]
fn ac99_6_the_builtin_hosts_of_host_allowed_are_unchanged() {
    // 契約4: 本要件は Web のタブの入口を増やすだけで、許すホストの範囲を変えない。
    assert_eq!(BUILTIN_HOSTS, ["github.com", "gitlab.com"]);
    let none = BTreeSet::new();
    assert!(host_allowed("github.com", &none));
    assert!(host_allowed("gist.github.com", &none));
    assert!(host_allowed("gitlab.com", &none));
    assert!(!host_allowed("raw.githubusercontent.com", &none));
    assert!(!host_allowed("someone.github.io", &none));
    assert!(!host_allowed("example.com", &none));
}
