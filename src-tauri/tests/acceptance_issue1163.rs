//! Issue #1163(`print_pdf` が、窓で開いているホストかを確かめずに ssh の PDF を読む)の受け入れテスト。
//!
//! 守りの決まりは #728(要件27 追補b 契約1・`vellis-asset` の配信)と同じ。新しい決まりは作らない:
//! - ssh は、呼んだ窓の root か、タブで開いている文書の authority と一致するホストだけ通す
//!   (値どうしの一致。別名・ポートの省略・ユーザーの省略は同一視しない)
//! - 印刷窓は、印刷を頼んだ窓の許しで決める。知らない label の窓には許しが無い
//! - 手元のファイル(`file://`)は label を見ずに通す
//!
//! ## 実装者への契約
//!
//! ```ignore
//! // src-tauri/src/commands/print.rs
//! /// `label` の窓が `uri` の PDF を印刷のために読んでよいか。つなぎに行かずに決める。
//! /// 断るときは Err("ssh host not open in this window")(この文だけ。前後に足さない)。
//! /// 許されたホストの一覧は commands/asset.rs の `allowed_ssh_authorities` で得る(写しを作らない。
//! /// 直に呼んでも、asset.rs の関数を通してもよい。見える範囲を広げるのは可・中身は変えない)。
//! pub async fn ensure_pdf_host_open(state: &AppState, label: &str, uri: &Uri) -> Result<(), String>;
//!
//! // print_pdf の本体の中(条件の中に入れず、本体の直下で 1 回。resolve より前):
//! //   ensure_pdf_host_open(&state, window.label(), &parsed).await?;
//! // "file" の経路の前でも後でもよい(手元の PDF は確かめを通る)。
//! // acceptance_req38k.rs の走査("file" のリテラルは本体に 1 回・各呼び出しは 1 回ずつ)はそのまま守る。
//! ```
//!
//! ## 確かめ方
//! - 振る舞い: `ssh` のプロバイダを、呼ばれた回数を数える偽物に差し替えて関数を呼ぶ。ネットワークへは出ない
//! - `print_pdf` は本物の窓(`tauri::Window`)が要るので直接は呼べない。確かめを読み込みの前に呼ぶことは
//!   ソースの走査で見る
//! - タブで開いている文書のホスト: `DocumentSession`(Wry)は本物のアプリなしでは作れないので、
//!   `allowed_ssh_authorities` を使うことを走査で見る(それが窓の全文書を読むことは acceptance_req92b.rs の 21)
//! - 手元の PDF の経路が今のままであることは、既存の acceptance_req38k.rs の 7〜10 が見る

use std::collections::{BTreeSet, HashMap};
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

use async_trait::async_trait;
use tokio::sync::mpsc;

use vellis_lib::commands::asset::handle_asset_for_window;
use vellis_lib::commands::print::ensure_pdf_host_open;
use vellis_lib::commands::AppState;
use vellis_lib::errors::FsError;
use vellis_lib::fs::entry::Entry;
use vellis_lib::fs::provider::{FileProvider, WatchEvent, WatchHandle};
use vellis_lib::fs::registry::FileProviderRegistry;
use vellis_lib::fs::uri::Uri;
use vellis_lib::watch::hub::DocumentCoordinator;
use vellis_lib::window::manager::{WindowArgs, WindowManager};

/// 断る文(#728 の 403 の本文と同じ)。
const REFUSED: &str = "ssh host not open in this window";

const WIN_1: &str = "vellis-1";
const WIN_2: &str = "vellis-2";
/// 印刷窓の label(`print-` + ULID)。
const PRINT_A: &str = "print-01J9Q3XK0F8V2T6H4N1M5A7B9C";

const LOCAL_ROOT: &str = "file:///Users/probe/notes";
const SSH_ROOT: &str = "ssh://probe@host.invalid:2222/home/probe";
const SAME_HOST: &str = "probe@host.invalid:2222";

// ---------------------------------------------------------------------------
// 道具
// ---------------------------------------------------------------------------

/// 呼ばれた回数だけを数える `ssh` のプロバイダ。どのファイルも「無い」と答える。
struct CountingSsh(Arc<AtomicUsize>);

impl CountingSsh {
    fn hit<T>(&self, uri: &Uri) -> Result<T, FsError> {
        self.0.fetch_add(1, Ordering::SeqCst);
        Err(FsError::NotFound(uri.raw.clone()))
    }
}

#[async_trait]
impl FileProvider for CountingSsh {
    fn scheme(&self) -> &'static str {
        "ssh"
    }
    async fn list(&self, uri: &Uri) -> Result<Vec<Entry>, FsError> {
        self.hit(uri)
    }
    async fn stat(&self, uri: &Uri) -> Result<Entry, FsError> {
        self.hit(uri)
    }
    async fn read_bytes(&self, uri: &Uri) -> Result<Vec<u8>, FsError> {
        self.hit(uri)
    }
    async fn watch(&self, uri: &Uri, _tx: mpsc::Sender<WatchEvent>) -> Result<WatchHandle, FsError> {
        self.hit(uri)
    }
}

struct Fixture {
    state: AppState,
    ssh_calls: Arc<AtomicUsize>,
}

impl Fixture {
    /// 窓 `(label, root)` を登録した AppState。`root` が `None` の窓は root を持たない。
    async fn new(windows: &[(&str, Option<&str>)]) -> Fixture {
        let ssh_calls = Arc::new(AtomicUsize::new(0));
        let mut registry = FileProviderRegistry::new();
        registry.register(Arc::new(CountingSsh(ssh_calls.clone())));
        let registry = Arc::new(registry);
        let state = AppState {
            fs_registry: registry.clone(),
            coordinator: Arc::new(DocumentCoordinator::new(registry)),
            window_manager: Arc::new(tokio::sync::Mutex::new(WindowManager::new())),
            annotation_stores: Arc::new(std::sync::Mutex::new(HashMap::new())),
        };
        {
            let mut wm = state.window_manager.lock().await;
            for (label, root) in windows {
                wm.register_window(label.to_string(), WindowArgs::default());
                wm.get_mut(label).expect("just registered").root_uri =
                    root.map(|root| Uri::parse(root).expect("root uri parses"));
            }
        }
        Fixture { state, ssh_calls }
    }

    async fn set_print_owner(&self, owner: &str) {
        let mut wm = self.state.window_manager.lock().await;
        wm.set_print_owner(PRINT_A.to_string(), owner.to_string());
    }

    /// 確かめを呼ぶ。通すときも断るときも、ssh のプロバイダには一度も触れない。
    async fn check(&self, label: &str, uri: &Uri) -> Result<(), String> {
        let before = self.ssh_calls.load(Ordering::SeqCst);
        let verdict: Result<(), String> = ensure_pdf_host_open(&self.state, label, uri).await;
        assert_eq!(
            self.ssh_calls.load(Ordering::SeqCst),
            before,
            "the check must be decided without going to the ssh host (label {label:?}, {})",
            uri.raw
        );
        verdict
    }

    async fn assert_passes(&self, label: &str, uri: &str, ctx: &str) {
        assert_eq!(self.check(label, &parse(uri)).await, Ok(()), "{ctx}: {uri} from {label:?} must pass");
    }

    async fn assert_refused(&self, label: &str, uri: &str, ctx: &str) {
        assert_eq!(
            self.check(label, &parse(uri)).await,
            Err(REFUSED.to_string()),
            "{ctx}: {uri} from {label:?} must be refused"
        );
    }
}

fn parse(uri: &str) -> Uri {
    Uri::parse(uri).expect("test uri parses")
}

/// `authority` のホストにある PDF の URI。
fn pdf_on(authority: &str) -> String {
    format!("ssh://{authority}/srv/papers/a.pdf")
}

/// `SAME_HOST` と一致しない authority(ホスト・ユーザー・ポートの違いと、省略)。
fn other_authorities() -> [&'static str; 6] {
    [
        "probe@other.invalid:2222",
        "someone@host.invalid:2222",
        "probe@host.invalid:22",
        "probe@host.invalid",
        "host.invalid:2222",
        "host.invalid",
    ]
}

// ---------------------------------------------------------------------------
// ① 窓で開いているホストは通る
// ---------------------------------------------------------------------------

/// 1. root と同じホストの PDF は通る。root の外のパスでもホストが同じなら通る(#728 と同じ=ホストで決める)。
#[tokio::test]
async fn pdf_on_the_roots_host_passes() {
    let f = Fixture::new(&[(WIN_1, Some(SSH_ROOT))]).await;

    f.assert_passes(WIN_1, &format!("{SSH_ROOT}/a.pdf"), "inside the root").await;
    f.assert_passes(WIN_1, &pdf_on(SAME_HOST), "same host, outside the root").await;
}

/// 2. ユーザーもポートも書かない root(`ssh://host/…`)でも、同じ書き方の PDF は通る。
#[tokio::test]
async fn pdf_passes_when_the_root_names_only_the_host() {
    let f = Fixture::new(&[(WIN_1, Some("ssh://host.invalid/home/probe"))]).await;

    f.assert_passes(WIN_1, &pdf_on("host.invalid"), "host only").await;
    f.assert_refused(WIN_1, &pdf_on(SAME_HOST), "user and port added").await;
}

/// 3. 印刷窓は、印刷を頼んだ窓の許しで決まる。頼んだ窓が分からない・閉じたあとは断る。
#[tokio::test]
async fn print_window_uses_its_owners_hosts() {
    let f = Fixture::new(&[(WIN_1, Some(SSH_ROOT)), (WIN_2, Some(LOCAL_ROOT))]).await;
    let same = pdf_on(SAME_HOST);

    f.assert_refused(PRINT_A, &same, "no owner recorded").await;

    f.set_print_owner(WIN_1).await;
    f.assert_passes(PRINT_A, &same, "the owner has the host open").await;
    f.assert_refused(PRINT_A, &pdf_on("probe@other.invalid:2222"), "not a host of the owner").await;

    f.state.window_manager.lock().await.unregister_window(WIN_1);
    f.assert_refused(PRINT_A, &same, "the owner has closed").await;

    f.set_print_owner(WIN_2).await;
    f.assert_refused(PRINT_A, &same, "the owner is a local window").await;
}

// ---------------------------------------------------------------------------
// ② 窓で開いていないホストは断る(ssh で読みに行かない)
// ---------------------------------------------------------------------------

/// 4. root のホストと authority が違えば断る(ホスト違い・ユーザー違い・ポート違い・省略)。
#[tokio::test]
async fn pdf_on_another_host_is_refused() {
    let f = Fixture::new(&[(WIN_1, Some(SSH_ROOT))]).await;

    for authority in other_authorities() {
        f.assert_refused(WIN_1, &pdf_on(authority), "different authority").await;
    }
}

/// 5. 手元の root の窓・root の無い窓からは、どの ssh のホストも断る。
#[tokio::test]
async fn window_without_an_ssh_host_is_refused() {
    let f = Fixture::new(&[(WIN_1, Some(LOCAL_ROOT)), (WIN_2, None)]).await;

    f.assert_refused(WIN_1, &pdf_on(SAME_HOST), "local root").await;
    f.assert_refused(WIN_2, &pdf_on(SAME_HOST), "no root").await;
}

/// 6. ほかの窓が開いているホストは、この窓では断る。
#[tokio::test]
async fn another_windows_host_is_refused() {
    let f = Fixture::new(&[(WIN_1, Some(SSH_ROOT)), (WIN_2, Some("ssh://other.invalid/srv"))]).await;

    f.assert_refused(WIN_2, &pdf_on(SAME_HOST), "opened only in the other window").await;
    f.assert_passes(WIN_1, &pdf_on(SAME_HOST), "opened in this window").await;
}

/// 7. 知らない label の窓からは断る。
#[tokio::test]
async fn unknown_window_is_refused() {
    let f = Fixture::new(&[(WIN_1, Some(SSH_ROOT))]).await;

    for label in ["vellis-99", "main", ""] {
        f.assert_refused(label, &pdf_on(SAME_HOST), "unknown label").await;
    }
}

/// 8. authority の無い ssh の URI は、どの窓からも断る。
#[tokio::test]
async fn ssh_uri_without_an_authority_is_refused() {
    let f = Fixture::new(&[(WIN_1, Some(SSH_ROOT))]).await;
    let uri = Uri {
        scheme: "ssh".into(),
        authority: None,
        path: PathBuf::from("/srv/papers/a.pdf"),
        raw: "ssh:///srv/papers/a.pdf".into(),
    };

    assert_eq!(f.check(WIN_1, &uri).await, Err(REFUSED.to_string()));
}

// ---------------------------------------------------------------------------
// ③ 手元の PDF は変わらない
// ---------------------------------------------------------------------------

/// 9. `file://` の PDF は、どの窓からでも(知らない label・印刷窓・ssh の root の窓でも)通る。
///    root の外でも、ファイルが無くても、ここでは断らない(開けないことは今までどおり PDFKit の側で分かる)。
#[tokio::test]
async fn local_pdf_passes_from_any_window() {
    let f = Fixture::new(&[(WIN_1, Some(LOCAL_ROOT)), (WIN_2, Some(SSH_ROOT))]).await;

    for label in [WIN_1, WIN_2, PRINT_A, "vellis-99", ""] {
        f.assert_passes(label, "file:///Users/probe/notes/a.pdf", "local pdf").await;
        f.assert_passes(label, "file:///no/such/folder/a.pdf", "local pdf outside the root").await;
    }
}

// ---------------------------------------------------------------------------
// #728 の守りと同じ決まり
// ---------------------------------------------------------------------------

/// 10. どの窓とホストの組でも、`vellis-asset` の配信(`handle_asset_for_window`)が 403 にするときだけ断り、
///     断る文は 403 の本文と同じ。
#[tokio::test]
async fn verdict_matches_the_asset_guard() {
    let f = Fixture::new(&[(WIN_1, Some(SSH_ROOT)), (WIN_2, Some(LOCAL_ROOT))]).await;
    f.set_print_owner(WIN_1).await;

    let mut passed = 0;
    for label in [WIN_1, WIN_2, PRINT_A, "vellis-99"] {
        for authority in other_authorities().into_iter().chain([SAME_HOST]) {
            let request = http::Request::builder()
                .uri(format!("vellis-asset://ssh/{authority}/srv/papers/a.pdf"))
                .body(Vec::new())
                .unwrap();
            let response = handle_asset_for_window(&f.state, label, request).await;
            let expected = if response.status().as_u16() == 403 {
                Err(String::from_utf8(response.body().clone()).unwrap())
            } else {
                passed += 1;
                Ok(())
            };

            assert_eq!(
                f.check(label, &parse(&pdf_on(authority))).await,
                expected,
                "label {label:?}, host {authority}: printing must follow the vellis-asset guard"
            );
        }
    }
    assert_eq!(passed, 2, "the asset guard lets the window and its print window through (前提)");
}

// ---------------------------------------------------------------------------
// ソースの走査
// ---------------------------------------------------------------------------

/// 11. `print_pdf` は、プロバイダを取って読むより前に、本体の直下で 1 回、呼んだ窓の label と読む URI で
///     確かめを呼び、断られたらその場で返す。
#[test]
fn print_pdf_checks_the_host_before_reading() {
    let code = code_of(include_str!("../src/commands/print.rs"));
    let body: String = fn_body(&code, "print_pdf").split_whitespace().collect();

    const CALL: &str = "ensure_pdf_host_open(";
    assert_eq!(body.matches(CALL).count(), 1, "print_pdf must call the check exactly once:\n{body}");
    let at = body.find(CALL).unwrap();
    assert!(
        body[at..].starts_with("ensure_pdf_host_open(&state,window.label(),&parsed).await?;"),
        "print_pdf must check the calling window and the uri it reads, and return the refusal (`.await?;`):\n{body}"
    );
    let depth = body[..at].matches('{').count() - body[..at].matches('}').count();
    assert_eq!(depth, 1, "the check must not sit inside a condition or another block:\n{body}");
    assert!(
        body[..at].ends_with([';', '}', '{']),
        "the check must be a statement of its own (its refusal is not swallowed):\n{body}"
    );
    for later in [".resolve(", ".read_bytes("] {
        let read_at = body.find(later).unwrap_or_else(|| panic!("print_pdf must still call {later}:\n{body}"));
        assert!(at < read_at, "the check must come before {later}:\n{body}");
    }
}

/// 12. 確かめは `allowed_ssh_authorities`(窓の root と、タブで開いている文書のホスト)で決める。
///     自分で窓の root や文書を読んで一覧を作り直さない。
#[test]
fn check_uses_the_asset_guards_host_list() {
    let print = code_of(include_str!("../src/commands/print.rs"));
    let asset = code_of(include_str!("../src/commands/asset.rs"));
    let body = fn_body(&print, "ensure_pdf_host_open");

    assert!(
        reaches(body, "allowed_ssh_authorities", &format!("{print}\n{asset}")),
        "the check must take the hosts from allowed_ssh_authorities (commands/asset.rs):\n{body}"
    );
    for copied in ["root_uri", "sessions", "print_owner"] {
        assert!(!body.contains(copied), "the check must not build its own host list (`{copied}`):\n{body}");
    }
}

/// 行コメント(行の頭と、空白のあとの `//`)と、`#[cfg(test)]` より後ろを落とす。
fn code_of(src: &str) -> String {
    src.split("#[cfg(test)]")
        .next()
        .unwrap()
        .lines()
        .map(|line| {
            let cut = if line.trim_start().starts_with("//") { Some(0) } else { line.find(" //") };
            &line[..cut.unwrap_or(line.len())]
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// `fn <name>(` の本体(外側の `{ … }` を含む)。
fn fn_body<'a>(code: &'a str, name: &str) -> &'a str {
    let start = code.find(&format!("fn {name}(")).unwrap_or_else(|| panic!("{name} must be defined"));
    let open = start + code[start..].find('{').expect("a function has a body");
    let mut depth = 0usize;
    for (i, c) in code[open..].char_indices() {
        match c {
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    return &code[open..open + i + 1];
                }
            }
            _ => {}
        }
    }
    panic!("the body of {name} never closes");
}

/// `text` の中で `<名前>(` の形で呼ばれている名前。
fn called_names(text: &str) -> BTreeSet<String> {
    text.match_indices('(')
        .map(|(at, _)| {
            let head = &text[..at];
            let start = head.rfind(|c: char| !(c.is_alphanumeric() || c == '_')).map_or(0, |i| {
                i + head[i..].chars().next().map_or(0, char::len_utf8)
            });
            head[start..].to_string()
        })
        .filter(|name| !name.is_empty())
        .collect()
}

/// `body` から、`code` で定義された関数をたどって `target` の呼び出しに届くか。
fn reaches(body: &str, target: &str, code: &str) -> bool {
    let mut seen = BTreeSet::new();
    let mut queue: Vec<String> = called_names(body).into_iter().collect();
    while let Some(name) = queue.pop() {
        if name == target {
            return true;
        }
        if seen.insert(name.clone()) && code.contains(&format!("fn {name}(")) {
            queue.extend(called_names(fn_body(code, &name)));
        }
    }
    false
}
