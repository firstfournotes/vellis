//! Issue #926: 分割したとき、フォーカスしていないグループの Web のタブ(要件93)の**ページの中**をクリックしても、そのグループに
//! フォーカスが移らない(要件92 契約11 の 6「グループのクリック」)— Rust の登録簿と、ページへの知らせ。
//!
//! 原因: `src/components/layout/MainArea.svelte` の kept の枠の `onpointerdowncapture` → `focusFrom` は、本体の HTML への pointer でしか
//! 鳴らない。Web のタブのページは子の WKWebView(`src-tauri/src/web_tab/`)がクリックを取るので届かない。結果、Command + F・ズーム・
//! Move Tab to New Window が前のグループのタブへ向く。直し=子の Web ビューの中でマウスが押されたことをネイティブで拾い、その Web ビューを
//! 持つ窓のページへ知らせる。ページがそのタブのあるグループへフォーカスを移す。
//!
//! 見る AC(この Issue の受け入れ基準):
//! - **AC-926-1** のうち、純粋に判定できる部分: 押されたビュー → Web のタブ(label と持ち主の窓)を引く登録簿・知らせの宛先と payload
//!   (持ち主の窓のページだけ・payload に label)・閉じた / 知らないビューでは送らない・本体の Web ビュー(`main` / `vellis-*`)の押下では送らない
//! - 配線(native.rs が `mouseDown:` を包む・タブを作る / 閉じるときに登録簿へ出し入れする)と **AC-926-3**(守りを緩めない)は、ソースの
//!   走査の acceptance_issue926b.rs。**AC-926-2**(ページ側)は vitest(src/lib/web-tab/pointer-focus.issue926.acceptance.test.ts・
//!   src/lib/web-tab/pointer-focus.page-wiring.issue926.acceptance.test.ts・src/components/WebTabView.issue926.wiring.test.ts)
//!
//! このファイルは新しい口を import するので、実装の前はコンパイルできない(赤。理由=未実装)。
//!
//! ## 実装が満たす口(test-writer 決定 2026-12-07)
//!
//! ```text
//! src-tauri/src/web_tab/(mod.rs か、その下の新しいファイル。`vellis_lib::web_tab::…` で届くこと= mod.rs に置くか `pub use` する)
//!   /// ページへの知らせ(持ち主の窓へ)。payload は `{ "label": "web-<n>" }`。
//!   pub const POINTER_DOWN_EVENT: &str = "web_tab_pointer_down";
//!
//!   /// 押されたビューが指す Web のタブ。
//!   #[derive(Debug, Clone, PartialEq, Eq)]
//!   pub struct PressedTab { pub label: String, pub window: String }
//!
//!   /// 押下を見張る子の Web ビューの登録簿(ビューの識別子= WKWebView のアドレス → label と持ち主の窓)。
//!   /// `Default`・`Send + Sync`(managed state にも static にも置ける)。メソッドは全部 `&self`。アドレスは数として引くだけで、たどらない。
//!   #[derive(Default)]
//!   pub struct PointerWatch { … }
//!   impl PointerWatch {
//!       /// `view` は窓 `window` の Web のタブ `label`。`is_web_tab_label(label)` のときだけ覚えて true。ほかの label(`main`・`vellis-*` など)は
//!       /// 断って false(何も変えない)。同じ `view` をもう一度渡したら、新しい方に替わる(アドレスの使い回し)。
//!       pub fn watch(&self, view: usize, label: &str, window: &str) -> bool
//!       /// タブを閉じた: その label の分を忘れる(知らない label は何もしない)。
//!       pub fn forget(&self, label: &str)
//!       /// 窓が消えた・ページが始まり直した: その窓の分を全部忘れる。
//!       pub fn forget_window(&self, window: &str)
//!       /// `view` が指す Web のタブ。見張っていない(閉じた・知らない・本体の Web ビュー)→ None。引いても消えない。
//!       pub fn pressed(&self, view: usize) -> Option<PressedTab>
//!   }
//!
//!   /// `view` の中でマウスが押された。`watch` にあれば、持ち主の窓(`PressedTab::window`)へだけ `POINTER_DOWN_EVENT` を
//!   /// `emit_to` で送って true(payload の `label` = そのタブの label)。無ければ何も送らず false。
//!   pub fn notify_pointer_down<R: Runtime>(app: &AppHandle<R>, watch: &PointerWatch, view: usize) -> bool
//! ```
//!
//! ## 判断の記録(test-writer 2026-12-07)
//! - 拾うのは **マウスの押下**(first responder の獲得ではない)。子の Web ビューが first responder のまま、キーでグループのフォーカスだけ
//!   別へ移っている場合にも効く(HTML 側の `onpointerdowncapture` と同じ意味)。Issue の本文の案(first responder の獲得)からは替えた
//! - 登録簿は `WebTabs` とは別の型にした(単体で試せる。置き場= `WebTabs` の欄か static かは実装が決める)。鍵は `usize`(アドレス)。
//!   `*mut AnyObject` は `Send` でないので持たない。代案= `TabEntry` にアドレスを持たせる(閉じたら自動で消えるが、単体で試す口が無い)
//! - 本体の Web ビューを送らない守りは 2 重: 登録されない(引けない)ことと、`watch` が `web-` で始まらない label を断ること。包んだ
//!   `mouseDown:` は本体の Web ビューでも呼ばれうる(wry の WKWebView は同じクラス)ので、引けないことが本線
//! - 知らせの宛先は、ページの購読(`src/lib/events.ts` の `listen`= 自分の WebviewWindow を宛先に登録する)と同じ形で確かめる。
//!   `emit`(全部の窓へ)で送る実装は、別の窓のページにも届くので赤になる
//! - 送るのは呼んだその場(同期)でよい。テストは届くのを 2 秒まで待ち、「送らない」は 0.3 秒届かないことで見る
//! - 右ボタン・中ボタンの押下は固定しない(Issue の再現は左クリック。そろえるかどうかは実装の判断)

use std::sync::mpsc::{channel, Receiver};
use std::sync::Arc;
use std::time::Duration;

use tauri::test::{mock_app, MockRuntime};
use tauri::{Listener, WebviewWindow, WebviewWindowBuilder};
use vellis_lib::web_tab::{
    is_web_tab_label, notify_pointer_down, PointerWatch, PressedTab, NOTICE_EVENT, OPEN_NEW_EVENT, POINTER_DOWN_EVENT, STATE_EVENT,
};

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

/// ビューの識別子(WKWebView のアドレスの代わり)。登録簿は数として引くだけで、たどらない。
const VIEW_A: usize = 0x7f00_1000;
const VIEW_B: usize = 0x7f00_2000;
const VIEW_C: usize = 0x7f00_3000;
/// 本体の Web ビュー(`main` / `vellis-*`)のつもりのアドレス。見張りには入らない。
const VIEW_APP: usize = 0x7f00_f000;

fn tab(label: &str, window: &str) -> PressedTab {
    PressedTab { label: label.to_string(), window: window.to_string() }
}

/// 窓と、そのページが受けた知らせ(payload の JSON)。
struct Page {
    got: Receiver<serde_json::Value>,
    _window: WebviewWindow<MockRuntime>,
}

/// 窓 `label` を作り、そのページの購読を付ける。ページは `src/lib/events.ts` の `listen` と同じく、自分の WebviewWindow を宛先に登録する。
fn open_window(app: &tauri::App<MockRuntime>, label: &str) -> Page {
    let window = WebviewWindowBuilder::new(app, label, Default::default())
        .build()
        .unwrap_or_else(|e| panic!("mock window {label}: {e}"));
    let (tx, rx) = channel();
    window.listen(POINTER_DOWN_EVENT, move |event| {
        let payload: serde_json::Value = serde_json::from_str(event.payload()).expect("the payload is JSON");
        let _ = tx.send(payload);
    });
    Page { got: rx, _window: window }
}

/// 宛先に関係なく拾う購読(送った回数を数える)。
fn every_emission(app: &tauri::App<MockRuntime>) -> Receiver<serde_json::Value> {
    let (tx, rx) = channel();
    app.listen_any(POINTER_DOWN_EVENT, move |event| {
        let payload = serde_json::from_str(event.payload()).unwrap_or(serde_json::Value::Null);
        let _ = tx.send(payload);
    });
    rx
}

const ARRIVES_WITHIN: Duration = Duration::from_secs(2);
const QUIET_FOR: Duration = Duration::from_millis(300);

fn next(rx: &Receiver<serde_json::Value>) -> Option<serde_json::Value> {
    rx.recv_timeout(ARRIVES_WITHIN).ok()
}

fn nothing(rx: &Receiver<serde_json::Value>) -> bool {
    rx.recv_timeout(QUIET_FOR).is_err()
}

// ---------------------------------------------------------------------------
// AC-926-1 知らせの名前
// ---------------------------------------------------------------------------

#[test]
fn ac926_1_the_press_has_an_event_of_its_own() {
    assert_eq!(POINTER_DOWN_EVENT, "web_tab_pointer_down", "WebTabView.svelte listens to this name");
    for other in [STATE_EVENT, OPEN_NEW_EVENT, NOTICE_EVENT] {
        assert_ne!(POINTER_DOWN_EVENT, other, "the press is not mixed into an existing event");
    }
}

// ---------------------------------------------------------------------------
// AC-926-1 登録簿: 押されたビュー → Web のタブ(label と持ち主の窓)
// ---------------------------------------------------------------------------

#[test]
fn ac926_1_a_watched_view_answers_with_its_label_and_its_window() {
    let watch = PointerWatch::default();
    assert!(watch.watch(VIEW_A, "web-1", "main"), "a Web tab's view is taken");
    assert!(watch.watch(VIEW_B, "web-2", "vellis-2"));
    assert!(watch.watch(VIEW_C, "web-3", "main"), "two Web tabs of one window (split groups)");

    assert_eq!(watch.pressed(VIEW_A), Some(tab("web-1", "main")));
    assert_eq!(watch.pressed(VIEW_B), Some(tab("web-2", "vellis-2")));
    assert_eq!(watch.pressed(VIEW_C), Some(tab("web-3", "main")));
    // 引いても消えない(同じタブを何度押しても答える)。
    assert_eq!(watch.pressed(VIEW_A), Some(tab("web-1", "main")));
}

#[test]
fn ac926_1_an_unknown_view_is_no_web_tab() {
    let watch = PointerWatch::default();
    assert_eq!(watch.pressed(VIEW_A), None, "nothing is watched at first");
    assert!(watch.watch(VIEW_A, "web-1", "main"));
    assert_eq!(watch.pressed(VIEW_B), None, "another view is not the watched one");
    assert_eq!(watch.pressed(VIEW_APP), None, "the app's own webview was never watched");
    assert_eq!(watch.pressed(VIEW_A + 1), None, "a view is matched exactly, not by a range");
}

#[test]
fn ac926_1_only_web_tab_labels_are_watched() {
    let watch = PointerWatch::default();
    // 本体の Web ビュー(main / vellis-*)と、web- で始まらないもの全部。
    for label in ["main", "vellis-2", "vellis-web-1", "print-3", "web", "Web-1", ""] {
        assert!(!is_web_tab_label(label), "{label:?} is not a Web tab's label");
        assert!(!watch.watch(VIEW_APP, label, "main"), "{label:?} must be refused");
        assert_eq!(watch.pressed(VIEW_APP), None, "{label:?}: nothing is kept for a refused view");
    }
    for label in ["web-1", "web-27"] {
        assert!(is_web_tab_label(label));
        assert!(watch.watch(VIEW_A, label, "main"), "{label:?} is taken");
        assert_eq!(watch.pressed(VIEW_A), Some(tab(label, "main")));
    }
    // 断られた登録は、すでにある登録を変えない。
    assert!(!watch.watch(VIEW_A, "main", "main"));
    assert_eq!(watch.pressed(VIEW_A), Some(tab("web-27", "main")));
}

#[test]
fn ac926_1_a_closed_tab_is_forgotten() {
    let watch = PointerWatch::default();
    assert!(watch.watch(VIEW_A, "web-1", "main"));
    assert!(watch.watch(VIEW_C, "web-3", "main"));

    watch.forget("web-1");
    assert_eq!(watch.pressed(VIEW_A), None, "the closed tab's view is no longer a Web tab");
    assert_eq!(watch.pressed(VIEW_C), Some(tab("web-3", "main")), "the other tab of the window stays");

    // 知らない label・もう忘れた label は何もしない。
    watch.forget("web-1");
    watch.forget("web-999");
    watch.forget("main");
    assert_eq!(watch.pressed(VIEW_C), Some(tab("web-3", "main")));
}

#[test]
fn ac926_1_a_window_that_is_gone_takes_its_web_tabs_with_it() {
    let watch = PointerWatch::default();
    assert!(watch.watch(VIEW_A, "web-1", "main"));
    assert!(watch.watch(VIEW_B, "web-2", "vellis-2"));
    assert!(watch.watch(VIEW_C, "web-3", "main"));

    watch.forget_window("main");
    assert_eq!(watch.pressed(VIEW_A), None);
    assert_eq!(watch.pressed(VIEW_C), None);
    assert_eq!(watch.pressed(VIEW_B), Some(tab("web-2", "vellis-2")), "the other window's tab stays");

    watch.forget_window("vellis-9");
    assert_eq!(watch.pressed(VIEW_B), Some(tab("web-2", "vellis-2")), "an unknown window changes nothing");
}

#[test]
fn ac926_1_a_reused_address_belongs_to_the_newest_tab() {
    let watch = PointerWatch::default();
    assert!(watch.watch(VIEW_A, "web-1", "main"));
    // 前のビューが壊れた後、同じアドレスに別の窓の新しいタブのビューができた。
    assert!(watch.watch(VIEW_A, "web-5", "vellis-2"));
    assert_eq!(watch.pressed(VIEW_A), Some(tab("web-5", "vellis-2")), "the newest registration wins");

    // 前のタブを忘れても、今そのアドレスにいるタブは消えない。
    watch.forget("web-1");
    assert_eq!(watch.pressed(VIEW_A), Some(tab("web-5", "vellis-2")));
    watch.forget_window("main");
    assert_eq!(watch.pressed(VIEW_A), Some(tab("web-5", "vellis-2")));
}

#[test]
fn ac926_1_the_watch_is_shared_between_the_native_hook_and_the_commands() {
    fn shared<T: Default + Send + Sync + 'static>() {}
    shared::<PointerWatch>();

    let watch = Arc::new(PointerWatch::default());
    let other = Arc::clone(&watch);
    std::thread::spawn(move || assert!(other.watch(VIEW_A, "web-1", "main")))
        .join()
        .expect("watch(…) through a shared reference on another thread");
    assert_eq!(watch.pressed(VIEW_A), Some(tab("web-1", "main")));
}

// ---------------------------------------------------------------------------
// AC-926-1 知らせ: 持ち主の窓のページへだけ・payload に label
// ---------------------------------------------------------------------------

#[test]
fn ac926_1_a_press_is_told_only_to_the_page_of_the_window_that_owns_the_tab() {
    let app = mock_app();
    let main = open_window(&app, "main");
    let second = open_window(&app, "vellis-2");
    let all = every_emission(&app);
    let watch = PointerWatch::default();
    assert!(watch.watch(VIEW_A, "web-1", "main"));
    assert!(watch.watch(VIEW_B, "web-2", "vellis-2"));
    assert!(watch.watch(VIEW_C, "web-3", "main"));

    // main の Web のタブ web-1 の中が押された。
    assert!(notify_pointer_down(app.handle(), &watch, VIEW_A), "a press in a watched view is sent");
    let payload = next(&main.got).expect("the page of `main` is told about the press in its Web tab");
    assert!(payload.is_object(), "the payload is an object: {payload}");
    assert_eq!(payload["label"], "web-1", "the payload carries the label of the pressed Web tab: {payload}");
    assert!(nothing(&second.got), "the page of the other window is not told");
    assert!(next(&all).is_some(), "the event was emitted");
    assert!(nothing(&all), "one press = one event");

    // 同じ窓のもう 1 つの Web のタブ(別のグループ)。
    assert!(notify_pointer_down(app.handle(), &watch, VIEW_C));
    let payload = next(&main.got).expect("the page of `main` is told about web-3");
    assert_eq!(payload["label"], "web-3", "{payload}");
    assert!(nothing(&second.got));
    assert!(next(&all).is_some() && nothing(&all), "one press = one event");

    // 別の窓の Web のタブ。
    assert!(notify_pointer_down(app.handle(), &watch, VIEW_B));
    let payload = next(&second.got).expect("the page of `vellis-2` is told about the press in its Web tab");
    assert_eq!(payload["label"], "web-2", "{payload}");
    assert!(nothing(&main.got), "`main` is not told about another window's tab");
    assert!(next(&all).is_some() && nothing(&all), "one press = one event");
}

#[test]
fn ac926_1_a_press_in_a_closed_an_unknown_or_the_apps_own_view_sends_nothing() {
    let app = mock_app();
    let main = open_window(&app, "main");
    let second = open_window(&app, "vellis-2");
    let all = every_emission(&app);
    let watch = PointerWatch::default();

    // 知らないビュー(何も見張っていない)。
    assert!(!notify_pointer_down(app.handle(), &watch, VIEW_A), "an unknown view sends nothing");

    // 本体の Web ビュー(main / vellis-*): 見張りに入らないので、押しても送らない。
    assert!(!watch.watch(VIEW_APP, "main", "main"));
    assert!(!watch.watch(VIEW_APP, "vellis-2", "vellis-2"));
    assert!(!notify_pointer_down(app.handle(), &watch, VIEW_APP), "a press in the app's own webview sends nothing");

    // 閉じたタブ。
    assert!(watch.watch(VIEW_A, "web-1", "main"));
    watch.forget("web-1");
    assert!(!notify_pointer_down(app.handle(), &watch, VIEW_A), "a closed tab sends nothing");

    // 消えた窓・始まり直したページのタブ。
    assert!(watch.watch(VIEW_B, "web-2", "vellis-2"));
    watch.forget_window("vellis-2");
    assert!(!notify_pointer_down(app.handle(), &watch, VIEW_B), "a tab of a window that is gone sends nothing");

    assert!(nothing(&all), "nothing was emitted to anyone");
    assert!(nothing(&main.got) && nothing(&second.got));

    // このテストの購読が生きていること: 見張っているビューなら届く。
    assert!(watch.watch(VIEW_C, "web-3", "main"));
    assert!(notify_pointer_down(app.handle(), &watch, VIEW_C));
    let payload = next(&main.got).expect("a watched view is still told to its window");
    assert_eq!(payload["label"], "web-3", "{payload}");
}
