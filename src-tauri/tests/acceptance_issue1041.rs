//! Issue #1041(2 つの窓の Machines のシートが、それぞれ開いたときの一覧を元に保存すると、先に足したホストが消える)の受け入れテスト — Rust 側。
//! 正本= GitHub Issue #1041 と、洗い出しで決めた直し方(案 Y。JS は変えない)。実機の確かめ= `tests/e2e/specs/issue1041-gate.e2e.ts`。
//!
//! 期待(Issue): どちらの窓で足したホストも残り、消したホストは消える。
//!
//! 直し方(案 Y): `agents_ssh_hosts` が窓(`tauri::Window`)のラベルごとに「その窓が最後に読んだ選択済みの一覧(基準)」を覚え、
//! `agents_set_remote_hosts` は受け取った一覧と基準の差(足したもの・消したもの)を、保存の直前に読んだ settings.json の最新の一覧に
//! 当てて書く。読む・当てる・書くは 1 つのロックの中(プロセス内の Mutex)。
//!
//! 判定するもの:
//! - (a) 純関数 `settings::apply_remote_hosts_change(latest, base, hosts)`: 足す・消す・足して消す・基準と同じなら latest のまま・並び
//!   (latest の並びのまま、消したものを抜き、足したものを hosts の順で末尾)・重ねて足さない・すでに無いものを消すのは何もしない・
//!   latest にだけあるものは残る
//! - (b) `settings::RemoteHostsBases` の `remember` / `forget` / `save` を本物のファイル(tempdir の settings.json)で: 2 つの窓の順次の
//!   保存(Issue の再現。順を入れ替えたもの・同じホスト・片方で消したもの)、同じ窓の 2 回の保存(保存は基準を変えない)、読み直し、
//!   基準の無い窓・forget の後(全体を書く)、書けない・壊れた・JSON でない・上限を超える(Err でファイルはバイトまで同じ)、ほかのキー
//!   とその並び、ファイルが無いとき
//! - (c) 2 本(と 4 本)のスレッドが同時に保存しても、どの窓で足したホストも残る(ロック)
//! - (d) 配線(ソースの走査): command 2 つが `window: Window` を取り、読みが `.remember(`・保存が `normalize_remote_hosts(` →
//!   `.save(` → `remote_hosts_changed(` の順。lib.rs が `RemoteHostsBases` を 1 回 `.manage(` し、窓の `Destroyed` で `forget(` する
//!
//! 利用者の本物の設定ファイルには触れない(ファイルは全部 `tempfile::tempdir()` の中。`default_settings_path` を呼ばない)。
//!
//! ## implementer への契約(名前・署名はこのとおり。中の作りは縛らない)
//! ```text
//! // src-tauri/src/settings.rs
//! pub fn apply_remote_hosts_change(latest: &[String], base: &[String], hosts: &[String]) -> Vec<String>;
//! #[derive(Default)] pub struct RemoteHostsBases { .. }            // Send + Sync(tauri の manage と Arc で使う)
//! impl RemoteHostsBases {
//!     pub fn remember(&self, label: &str, selected: &[String]);   // agents_ssh_hosts の読みだけが呼ぶ
//!     pub fn forget(&self, label: &str);                          // 窓が閉じたら
//!     pub fn save(&self, path: &Path, label: &str, hosts: &[String],
//!                 write: impl FnOnce(&Path, &[String]) -> Result<(), String>) -> Result<Vec<String>, String>;
//! }
//! ```
//! `save`: ロックを取り、path の最新の一覧を読み、基準があれば `apply_remote_hosts_change` で当て、無ければ hosts をそのまま全体とし、
//! `normalize_remote_hosts` で検査し(上限を超えれば今の文言の Err・ファイルは変えない)、`write(path, &merged)` で書いて、書いた一覧を
//! 返す。保存(成功も失敗も)は基準を変えない。既存の `set_remote_hosts`・`read_remote_hosts`・`replace_remote_hosts`・
//! `normalize_remote_hosts` の署名と振る舞いは変えない。新しい型は settings.rs に置く(commands/agents.rs と src/agents/ の下に
//! `read_to_string(`・`fs::write(`・`OpenOptions`・`create_new(` を書かない守りは acceptance_req94_safety・acceptance_req94_remote_wiring・
//! acceptance_req94_relay が見る)。
//!
//! ## 実装の前の赤
//! このファイル全体が、`vellis_lib::settings::{apply_remote_hosts_change, RemoteHostsBases}` が無いためのコンパイルエラーで赤
//! (理由=未実装)。今の「全体を書く」`set_remote_hosts` で 2 つの古い一覧を順に保存すると先に足した方が消えることは、test-writer が
//! コミットしない一時のテストで確かめた(報告に貼った)。
//!
//! ## 判断の記録(test-writer 2026-12-18)
//! - 並べ替え(基準と同じ集合で順だけ違う一覧)は変更として扱わない(「latest の並びのまま」から)。それを期待に書いた
//! - 「保存の失敗の後も基準は変わらない」は、保存の後にほかの窓がファイルを変えた状態で、同じ窓の次の保存がそのほかの窓の分を
//!   消さないことで見る(失敗した保存の一覧を基準にすると、消したと見なして消す)
//! - 上限は、受け取った一覧は上限の内で、基準の差を最新の一覧に当てた結果が上限を超える形で作った。Err の文は
//!   `normalize_remote_hosts` に上限 + 1 件を渡したときの文と同じであること(文言の写しをこのファイルに持たない)
//! - 壊れた JSON・JSON でないものでの Err の文言は縛らない(Err であることと、英語=ASCII であることだけ)
//! - スレッドの試験では、`write` に 2 ms 待ってから `set_remote_hosts` を呼ぶ closure を渡し、読みと書きの間を広げる(ロックが無いと
//!   ほぼ毎回どちらかが消える)。40 回(2 本)と 20 回(4 本)

use std::path::{Path, PathBuf};
use std::sync::{Arc, Barrier};

use vellis_lib::agents::remote::normalize_remote_hosts;
use vellis_lib::settings::{
    apply_remote_hosts_change, default_settings_json, read_remote_hosts, set_remote_hosts, RemoteHostsBases,
    MAX_REMOTE_HOSTS, REMOTE_HOSTS_KEY,
};

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

fn s(items: &[&str]) -> Vec<String> {
    items.iter().map(|x| x.to_string()).collect()
}

/// `dir/settings.json` に `{"agents.remoteHosts": hosts}` を書いて、そのパスを返す。
fn settings_with(dir: &Path, hosts: &[&str]) -> PathBuf {
    let path = dir.join("settings.json");
    let text = serde_json::to_string_pretty(&serde_json::json!({ REMOTE_HOSTS_KEY: hosts })).unwrap() + "\n";
    std::fs::write(&path, text).unwrap();
    path
}

/// ファイルの `agents.remoteHosts` そのもの(配列の文字列。読めなければ panic)。
fn hosts_in(path: &Path) -> Vec<String> {
    let text = std::fs::read_to_string(path).unwrap_or_else(|e| panic!("cannot read {}: {e}", path.display()));
    let value: serde_json::Value =
        serde_json::from_str(&text).unwrap_or_else(|e| panic!("{} is not JSON: {e}\n{text}", path.display()));
    value[REMOTE_HOSTS_KEY]
        .as_array()
        .unwrap_or_else(|| panic!("{REMOTE_HOSTS_KEY} is an array: {text}"))
        .iter()
        .map(|h| h.as_str().expect("each host is a string").to_string())
        .collect()
}

/// 窓 `label` の保存(本物の `set_remote_hosts` で書く)。
fn save(bases: &RemoteHostsBases, path: &Path, label: &str, hosts: &[&str]) -> Result<Vec<String>, String> {
    bases.save(path, label, &s(hosts), set_remote_hosts)
}

/// 窓 `label` が今のファイルを読んだ(`agents_ssh_hosts` の読み)。読んだ一覧を返す。
fn read_as(bases: &RemoteHostsBases, path: &Path, label: &str) -> Vec<String> {
    let selected = read_remote_hosts(path).hosts;
    bases.remember(label, &selected);
    selected
}

fn apply(latest: &[&str], base: &[&str], hosts: &[&str]) -> Vec<String> {
    apply_remote_hosts_change(&s(latest), &s(base), &s(hosts))
}

fn hosts_numbered(prefix: &str, n: usize) -> Vec<String> {
    (0..n).map(|i| format!("{prefix}{i}")).collect()
}

// ---------------------------------------------------------------------------
// (a) apply_remote_hosts_change
// ---------------------------------------------------------------------------

/// 足したもの(hosts にあって base に無い)は latest の末尾に足す。
#[test]
fn issue1041_a_added_hosts_go_after_the_latest_list() {
    assert_eq!(apply(&[], &[], &["a"]), s(&["a"]));
    assert_eq!(apply(&["x"], &[], &["a"]), s(&["x", "a"]), "the other window's x stays, a is added");
    assert_eq!(apply(&["x", "y"], &["x"], &["x", "a"]), s(&["x", "y", "a"]));
}

/// 消したもの(base にあって hosts に無い)は latest から抜く。
#[test]
fn issue1041_a_removed_hosts_leave_the_latest_list() {
    assert_eq!(apply(&["a", "b"], &["a", "b"], &["b"]), s(&["b"]));
    assert_eq!(apply(&["a", "b", "z"], &["a", "b"], &["b"]), s(&["b", "z"]), "z (only in latest) stays");
    assert_eq!(apply(&["a"], &["a"], &[]), Vec::<String>::new());
}

/// 足して消す: 両方が同時に当たる。
#[test]
fn issue1041_a_added_and_removed_together() {
    assert_eq!(apply(&["a", "b", "z"], &["a", "b"], &["b", "c"]), s(&["b", "z", "c"]));
    assert_eq!(apply(&["z", "a"], &["a"], &["c", "d"]), s(&["z", "c", "d"]));
}

/// 基準と同じ一覧(何も変えていない)なら latest のまま(ほかの窓が足した・消した分を戻さない)。
#[test]
fn issue1041_a_no_change_keeps_the_latest_list() {
    assert_eq!(apply(&["z", "a"], &["a"], &["a"]), s(&["z", "a"]), "another window added z");
    assert_eq!(apply(&[], &["a"], &["a"]), Vec::<String>::new(), "another window removed a: it is not put back");
    assert_eq!(apply(&["q", "r"], &[], &[]), s(&["q", "r"]));
    assert_eq!(apply(&[], &[], &[]), Vec::<String>::new());
}

/// 並び: latest の並びのまま、足したものは hosts の順で末尾。基準との並べ替えだけの違いは変更ではない。
#[test]
fn issue1041_a_the_order_is_the_latest_then_the_added_in_their_order() {
    assert_eq!(apply(&["c", "b", "a"], &[], &["y", "x"]), s(&["c", "b", "a", "y", "x"]));
    assert_eq!(apply(&["c", "b", "a"], &["a", "b", "c"], &["y", "c", "a", "b", "x"]), s(&["c", "b", "a", "y", "x"]));
    assert_eq!(apply(&["a", "b"], &["a", "b"], &["b", "a"]), s(&["a", "b"]), "a reordering only is not a change");
    assert_eq!(apply(&["m", "a", "n"], &["a"], &["a", "k"]), s(&["m", "a", "n", "k"]), "a kept host keeps its place in latest");
}

/// 重ねて足さない: 足したものがすでに latest にあれば 1 つのまま(その場所のまま)。
#[test]
fn issue1041_a_an_added_host_already_there_is_not_added_twice() {
    assert_eq!(apply(&["a"], &[], &["a"]), s(&["a"]), "the other window added the same host");
    assert_eq!(apply(&["b", "a", "z"], &[], &["a", "c"]), s(&["b", "a", "z", "c"]));
    let out = apply(&["a", "b"], &["b"], &["b", "a"]);
    assert_eq!(out, s(&["a", "b"]));
    assert_eq!(out.iter().filter(|h| *h == "a").count(), 1);
}

/// すでに無いもの(ほかの窓が消した)を消すのは何もしない。
#[test]
fn issue1041_a_removing_a_host_that_is_gone_does_nothing() {
    assert_eq!(apply(&["b"], &["a", "b"], &["b"]), s(&["b"]));
    assert_eq!(apply(&[], &["a"], &[]), Vec::<String>::new());
    assert_eq!(apply(&["z"], &["a", "b"], &[]), s(&["z"]), "both removed, z (only in latest) stays");
}

/// latest にだけあるもの(ほかの窓が足した)は、この窓が何をしても残る(この窓は触っていない)。
#[test]
fn issue1041_a_hosts_only_in_the_latest_list_stay() {
    assert_eq!(apply(&["a", "q"], &["a"], &[]), s(&["q"]));
    assert_eq!(apply(&["q", "a", "r"], &["a"], &["c"]), s(&["q", "r", "c"]));
    assert_eq!(apply(&["q"], &["a"], &["a", "b"]), s(&["q", "b"]), "a removed by another window is not put back; b is added");
}

// ---------------------------------------------------------------------------
// (b) RemoteHostsBases: 2 つの窓・同じ窓・基準の無い窓
// ---------------------------------------------------------------------------

/// Issue の再現: 2 つの窓が同じ空の一覧を読む → main が a を足して保存 → agents(古い一覧)が b を足して保存 → 両方残る。
#[test]
fn issue1041_b_two_windows_add_one_host_each_and_both_stay() {
    let dir = tempfile::tempdir().unwrap();
    let path = settings_with(dir.path(), &[]);
    let bases = RemoteHostsBases::default();
    bases.remember("main", &[]);
    bases.remember("agents", &[]);

    assert_eq!(save(&bases, &path, "main", &["a"]), Ok(s(&["a"])), "the saved list is answered");
    assert_eq!(hosts_in(&path), s(&["a"]));
    assert_eq!(save(&bases, &path, "agents", &["b"]), Ok(s(&["a", "b"])), "the list written is answered");
    assert_eq!(hosts_in(&path), s(&["a", "b"]), "the host added in the other window is not lost");
}

/// 保存の順を入れ替えても両方残る(並びは保存の順)。
#[test]
fn issue1041_b_the_other_order_keeps_both_too() {
    let dir = tempfile::tempdir().unwrap();
    let path = settings_with(dir.path(), &[]);
    let bases = RemoteHostsBases::default();
    bases.remember("main", &[]);
    bases.remember("agents", &[]);

    assert_eq!(save(&bases, &path, "agents", &["b"]), Ok(s(&["b"])));
    assert_eq!(save(&bases, &path, "main", &["a"]), Ok(s(&["b", "a"])));
    assert_eq!(hosts_in(&path), s(&["b", "a"]));
}

/// 両方の窓で同じホストを足すと 1 つだけ。
#[test]
fn issue1041_b_the_same_host_added_in_both_windows_is_there_once() {
    let dir = tempfile::tempdir().unwrap();
    let path = settings_with(dir.path(), &["z"]);
    let bases = RemoteHostsBases::default();
    read_as(&bases, &path, "main");
    read_as(&bases, &path, "agents");

    assert_eq!(save(&bases, &path, "main", &["z", "a"]), Ok(s(&["z", "a"])));
    assert_eq!(save(&bases, &path, "agents", &["z", "a"]), Ok(s(&["z", "a"])));
    assert_eq!(hosts_in(&path), s(&["z", "a"]));
}

/// 片方で消し、もう片方(古い一覧)で別のホストを足す: 消したものは消え、足したものは残る。
#[test]
fn issue1041_b_a_host_removed_in_one_window_stays_removed_when_the_other_adds() {
    let dir = tempfile::tempdir().unwrap();
    let path = settings_with(dir.path(), &["a", "b"]);
    let bases = RemoteHostsBases::default();
    assert_eq!(read_as(&bases, &path, "main"), s(&["a", "b"]));
    assert_eq!(read_as(&bases, &path, "agents"), s(&["a", "b"]));

    assert_eq!(save(&bases, &path, "main", &["b"]), Ok(s(&["b"])), "main unchecks a");
    assert_eq!(save(&bases, &path, "agents", &["a", "b", "c"]), Ok(s(&["b", "c"])), "agents adds c to its old list");
    assert_eq!(hosts_in(&path), s(&["b", "c"]), "a stays removed, c is added");
}

/// 同じ窓が読み直す前に 2 回保存しても、1 回目に足したものは残る(保存は基準を変えない)。読み直した後は新しい基準で差が出る。
#[test]
fn issue1041_b_saves_do_not_move_the_base_a_read_does() {
    let dir = tempfile::tempdir().unwrap();
    let path = settings_with(dir.path(), &[]);
    let bases = RemoteHostsBases::default();
    bases.remember("w", &[]);

    assert_eq!(save(&bases, &path, "w", &["a"]), Ok(s(&["a"])));
    assert_eq!(save(&bases, &path, "w", &["b"]), Ok(s(&["a", "b"])), "not read again: the base is still the empty list");
    assert_eq!(hosts_in(&path), s(&["a", "b"]));

    // Read again: the base is now [a, b], so leaving a out removes it.
    assert_eq!(read_as(&bases, &path, "w"), s(&["a", "b"]));
    assert_eq!(save(&bases, &path, "w", &["b"]), Ok(s(&["b"])));
    assert_eq!(hosts_in(&path), s(&["b"]));

    // Read again: the base is [b]; an empty list removes b.
    read_as(&bases, &path, "w");
    assert_eq!(save(&bases, &path, "w", &[]), Ok(Vec::new()));
    assert_eq!(hosts_in(&path), Vec::<String>::new());
}

/// 読み直し(基準が新しくなる)のあとは、古い基準なら「何もしない」だった一覧で消える。
#[test]
fn issue1041_b_a_read_again_gives_the_new_base() {
    let dir = tempfile::tempdir().unwrap();
    let path = settings_with(dir.path(), &[]);
    let bases = RemoteHostsBases::default();
    bases.remember("w", &[]);
    assert_eq!(save(&bases, &path, "w", &["a"]), Ok(s(&["a"])));

    assert_eq!(read_as(&bases, &path, "w"), s(&["a"]));
    assert_eq!(save(&bases, &path, "w", &[]), Ok(Vec::new()), "with the new base [a], an empty list removes a");
    assert_eq!(hosts_in(&path), Vec::<String>::new());
}

/// 基準は窓ごと: ほかの窓の読みは、この窓の基準を変えない。
#[test]
fn issue1041_b_each_window_has_its_own_base() {
    let dir = tempfile::tempdir().unwrap();
    let path = settings_with(dir.path(), &["a"]);
    let bases = RemoteHostsBases::default();
    read_as(&bases, &path, "main"); // [a]
    set_remote_hosts(&path, &s(&["a", "z"])).unwrap(); // another writer added z
    read_as(&bases, &path, "agents"); // [a, z]

    // main still has the base [a]: its unchanged [a] plus b leaves z alone.
    assert_eq!(save(&bases, &path, "main", &["a", "b"]), Ok(s(&["a", "z", "b"])));
    // agents has the base [a, z]: leaving z out removes it.
    assert_eq!(save(&bases, &path, "agents", &["a"]), Ok(s(&["a", "b"])));
    assert_eq!(hosts_in(&path), s(&["a", "b"]));
}

/// 基準の無い窓(一度も読んでいない)は、今までどおり受け取った一覧を全体として書く。
#[test]
fn issue1041_b_a_window_without_a_base_writes_the_whole_list() {
    let dir = tempfile::tempdir().unwrap();
    let path = settings_with(dir.path(), &["z"]);
    let bases = RemoteHostsBases::default();
    bases.remember("other", &s(&["z"]));

    assert_eq!(save(&bases, &path, "never-read", &["b"]), Ok(s(&["b"])), "as before #1041: the whole list");
    assert_eq!(hosts_in(&path), s(&["b"]));
    assert_eq!(save(&bases, &path, "never-read", &[]), Ok(Vec::new()));
    assert_eq!(hosts_in(&path), Vec::<String>::new());
}

/// forget の後は基準が無い扱い(全体を書く)。ほかの窓の基準は残る。
#[test]
fn issue1041_b_after_forget_the_window_has_no_base() {
    let dir = tempfile::tempdir().unwrap();
    let path = settings_with(dir.path(), &["a"]);
    let bases = RemoteHostsBases::default();
    read_as(&bases, &path, "w"); // [a]
    read_as(&bases, &path, "keep"); // [a]
    set_remote_hosts(&path, &s(&["a", "z"])).unwrap(); // another writer added z

    bases.forget("w");
    assert_eq!(save(&bases, &path, "w", &["a", "b"]), Ok(s(&["a", "b"])), "no base after forget: the whole list (z is not kept)");
    assert_eq!(hosts_in(&path), s(&["a", "b"]));

    // "keep" was not forgotten: its base [a] still applies.
    set_remote_hosts(&path, &s(&["a", "b", "z"])).unwrap();
    assert_eq!(save(&bases, &path, "keep", &["a", "c"]), Ok(s(&["a", "b", "z", "c"])));

    // Forgetting a window that never read is nothing.
    bases.forget("never-read");
    assert_eq!(hosts_in(&path), s(&["a", "b", "z", "c"]));
}

// ---------------------------------------------------------------------------
// (b) 失敗: 書けない・壊れた・JSON でない・上限・検査
// ---------------------------------------------------------------------------

/// 書けない settings.json(0444): Err(`Settings file could not be written`)でバイトまで同じ。基準は変わらず、書けるようにした後の
/// 保存は、その窓の基準のとおりに当たる。
#[cfg(unix)]
#[test]
fn issue1041_b_a_failed_write_changes_nothing_and_keeps_the_base() {
    use std::os::unix::fs::PermissionsExt;

    let dir = tempfile::tempdir().unwrap();
    let path = settings_with(dir.path(), &["a"]);
    let bases = RemoteHostsBases::default();
    assert_eq!(read_as(&bases, &path, "w"), s(&["a"]));
    let before = std::fs::read(&path).unwrap();

    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o444)).unwrap();
    if std::fs::OpenOptions::new().write(true).open(&path).is_ok() {
        // root can write a 0444 file: the failure cannot be made here.
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();
        eprintln!("skipped: this user can write a 0444 file");
        return;
    }
    let err = save(&bases, &path, "w", &["a", "b"]).expect_err("a read-only settings.json is not written");
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();
    assert!(err.contains("Settings file could not be written"), "the write error of set_remote_hosts: {err}");
    assert_eq!(std::fs::read(&path).unwrap(), before, "byte for byte as it was");

    // Another window adds b meanwhile. If the failed save had made [a, b] this window's base, the next save of [a]
    // would remove b; the base is still [a], so [a] is no change and b stays.
    set_remote_hosts(&path, &s(&["a", "b"])).unwrap();
    assert_eq!(save(&bases, &path, "w", &["a"]), Ok(s(&["a", "b"])), "the base is still what the window read");
    assert_eq!(save(&bases, &path, "w", &["a", "c"]), Ok(s(&["a", "b", "c"])));
    assert_eq!(hosts_in(&path), s(&["a", "b", "c"]));
}

/// 壊れた JSON・JSON のオブジェクトでないもの: Err(英語)で、ファイルはバイトまで同じ。基準があってもなくても。
#[test]
fn issue1041_b_a_broken_or_not_object_settings_file_is_never_rewritten() {
    for text in ["{ broken", "[1, 2]\n", "hello", "\"agents.remoteHosts\"", ""] {
        for label in ["with-base", "no-base"] {
            let dir = tempfile::tempdir().unwrap();
            let path = dir.path().join("settings.json");
            std::fs::write(&path, text).unwrap();
            let bases = RemoteHostsBases::default();
            bases.remember("with-base", &[]);
            let err = save(&bases, &path, label, &["a"]).expect_err("a settings file that is not a JSON object is refused");
            assert!(err.is_ascii(), "English: {err}");
            assert_eq!(std::fs::read_to_string(&path).unwrap(), text, "{text:?} ({label}) is byte for byte as it was");
        }
    }
}

/// 上限: 受け取った一覧は上限の内でも、最新の一覧に当てた結果が上限を超えれば Err(今の文言)で、ファイルは変わらない。
#[test]
fn issue1041_b_more_than_the_limit_after_the_change_is_refused() {
    let limit_error = normalize_remote_hosts(&hosts_numbered("h", MAX_REMOTE_HOSTS + 1)).expect_err("over the limit");

    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("settings.json");
    let full = hosts_numbered("h", MAX_REMOTE_HOSTS);
    set_remote_hosts(&path, &full).unwrap();
    let bases = RemoteHostsBases::default();
    bases.remember("w", &[]); // the window read the list while it was empty
    let before = std::fs::read(&path).unwrap();

    let err = save(&bases, &path, "w", &["extra"]).expect_err("32 in the file + 1 added is over the limit");
    assert_eq!(err, limit_error, "the wording of normalize_remote_hosts");
    assert_eq!(std::fs::read(&path).unwrap(), before, "byte for byte as it was");

    // Removing one in the same save makes room: exactly the limit is written.
    bases.remember("w", &full);
    let mut hosts: Vec<&str> = full.iter().skip(1).map(String::as_str).collect();
    hosts.push("extra");
    let saved = save(&bases, &path, "w", &hosts).expect("exactly the limit");
    assert_eq!(saved.len(), MAX_REMOTE_HOSTS);
    assert_eq!(saved.last().map(String::as_str), Some("extra"));
    assert!(!saved.contains(&"h0".to_string()));
    assert_eq!(hosts_in(&path), saved);
}

/// 基準の無い窓で上限を超える一覧・ホストでない文字列も、今までどおり Err で、ファイルは変わらない(`save` の中でも検査する)。
#[test]
fn issue1041_b_the_merged_list_is_checked_before_it_is_written() {
    let dir = tempfile::tempdir().unwrap();
    let path = settings_with(dir.path(), &["a"]);
    let bases = RemoteHostsBases::default();
    let before = std::fs::read(&path).unwrap();

    let too_many = hosts_numbered("h", MAX_REMOTE_HOSTS + 1);
    let err = bases.save(&path, "no-base", &too_many, set_remote_hosts).expect_err("over the limit");
    assert_eq!(Err::<Vec<String>, String>(err), normalize_remote_hosts(&too_many));
    assert!(save(&bases, &path, "no-base", &["bad host"]).is_err(), "not a host to connect to");
    bases.remember("w", &s(&["a"]));
    assert!(save(&bases, &path, "w", &["a", "bad host"]).is_err(), "not a host to connect to (with a base)");
    assert_eq!(std::fs::read(&path).unwrap(), before, "byte for byte as it was");

    // write is not called when the check fails.
    let mut called = false;
    let _ = bases.save(&path, "w", &s(&["a", "bad host"]), |_, _| {
        called = true;
        Ok(())
    });
    assert!(!called, "a list that fails the check is never handed to write");
}

/// ほかのキーとその並びは保たれる(`set_remote_hosts` で書く)。ファイルが無ければ作られる(雛形 + キー)。
#[test]
fn issue1041_b_other_keys_keep_their_order_and_a_missing_file_is_created() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("settings.json");
    std::fs::write(
        &path,
        "{\n  \"appearance.theme\": \"forest\",\n  \"agents.remoteHosts\": [\"a\"],\n  \"search.exclude\": {}\n}\n",
    )
    .unwrap();
    let bases = RemoteHostsBases::default();
    read_as(&bases, &path, "w");
    assert_eq!(save(&bases, &path, "w", &["a", "b"]), Ok(s(&["a", "b"])));
    let value: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
    assert_eq!(
        value.as_object().unwrap().keys().collect::<Vec<_>>(),
        vec!["appearance.theme", "agents.remoteHosts", "search.exclude"]
    );
    assert_eq!(value["appearance.theme"], "forest");
    assert_eq!(hosts_in(&path), s(&["a", "b"]));

    // A missing file (and folder): created with the template of Settings… and the key last.
    for (label, base) in [("read-empty", Some(Vec::<String>::new())), ("never-read", None)] {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("vellis").join("settings.json");
        let bases = RemoteHostsBases::default();
        if let Some(base) = base {
            bases.remember(label, &base);
        }
        assert_eq!(save(&bases, &path, label, &["a"]), Ok(s(&["a"])), "{label}");
        let text = std::fs::read_to_string(&path).unwrap();
        let template_keys: Vec<String> = serde_json::from_str::<serde_json::Value>(&default_settings_json())
            .unwrap()
            .as_object()
            .unwrap()
            .keys()
            .cloned()
            .collect();
        let keys: Vec<String> =
            serde_json::from_str::<serde_json::Value>(&text).unwrap().as_object().unwrap().keys().cloned().collect();
        assert_eq!(&keys[..template_keys.len()], &template_keys[..], "{label}: the template's keys first, in their order");
        assert_eq!(keys.last().map(String::as_str), Some(REMOTE_HOSTS_KEY), "{label}");
        assert_eq!(hosts_in(&path), s(&["a"]), "{label}");
    }
}

/// `save` は書いた一覧を答え、それはファイルの一覧と同じ。`write` には当てた後の一覧と同じパスが渡る。
#[test]
fn issue1041_b_save_hands_the_merged_list_to_write_and_answers_it() {
    let dir = tempfile::tempdir().unwrap();
    let path = settings_with(dir.path(), &["z", "a"]);
    let bases = RemoteHostsBases::default();
    bases.remember("w", &s(&["a"]));
    let mut seen: Option<(PathBuf, Vec<String>)> = None;
    let saved = bases
        .save(&path, "w", &s(&["c"]), |p, hosts| {
            seen = Some((p.to_path_buf(), hosts.to_vec()));
            set_remote_hosts(p, hosts)
        })
        .expect("saved");
    assert_eq!(saved, s(&["z", "c"]));
    assert_eq!(seen, Some((path.clone(), s(&["z", "c"]))));
    assert_eq!(hosts_in(&path), saved);

    // An Err from write is the Err of save.
    let err = bases.save(&path, "w", &s(&["d"]), |_, _| Err("Settings file could not be written (test)".to_string()));
    assert_eq!(err, Err("Settings file could not be written (test)".to_string()));
    assert_eq!(hosts_in(&path), s(&["z", "c"]));
}

// ---------------------------------------------------------------------------
// (c) 同時の保存
// ---------------------------------------------------------------------------

fn assert_send_sync<T: Send + Sync + 'static>() {}

/// 窓の数だけのスレッドが、同じ基準(空)から別々のホストを同時に足す。繰り返しても毎回すべて残る。
fn concurrent_saves(windows: usize, rounds: usize) {
    for round in 0..rounds {
        let dir = tempfile::tempdir().unwrap();
        let path = settings_with(dir.path(), &[]);
        let bases = Arc::new(RemoteHostsBases::default());
        for w in 0..windows {
            bases.remember(&format!("w{w}"), &[]);
        }
        let barrier = Arc::new(Barrier::new(windows));
        let threads: Vec<_> = (0..windows)
            .map(|w| {
                let bases = Arc::clone(&bases);
                let barrier = Arc::clone(&barrier);
                let path = path.clone();
                std::thread::spawn(move || {
                    barrier.wait();
                    bases.save(&path, &format!("w{w}"), &[format!("host{w}")], |p, hosts| {
                        // Widen the gap between the read and the write: without the lock the other save reads in it.
                        std::thread::sleep(std::time::Duration::from_millis(2));
                        set_remote_hosts(p, hosts)
                    })
                })
            })
            .collect();
        for t in threads {
            t.join().expect("no panic").expect("each save succeeds");
        }
        let mut got = hosts_in(&path);
        got.sort();
        let mut want: Vec<String> = (0..windows).map(|w| format!("host{w}")).collect();
        want.sort();
        assert_eq!(got, want, "round {round}: every window's host stays");
    }
}

#[test]
fn issue1041_c_two_windows_saving_at_once_keep_both_hosts() {
    assert_send_sync::<RemoteHostsBases>();
    concurrent_saves(2, 40);
}

#[test]
fn issue1041_c_four_windows_saving_at_once_keep_all_hosts() {
    concurrent_saves(4, 20);
}

// ---------------------------------------------------------------------------
// (d) 配線(ソースの走査)
// ---------------------------------------------------------------------------

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn strip_line_comments(src: &str) -> String {
    src.lines()
        .map(|line| match line.find("//") {
            Some(i) if i == 0 || !line[..i].ends_with(':') => &line[..i],
            _ => line,
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn code_of(rel: &str) -> String {
    let path = manifest_dir().join(rel);
    strip_line_comments(&std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("cannot read {}: {e}", path.display())))
}

fn no_ws(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace()).collect()
}

/// `open` の位置の開き括弧から、釣り合う閉じ括弧までの文字列(両端を含む)。
fn balanced(code: &str, open: usize, left: char, right: char) -> String {
    let mut depth = 0usize;
    for (i, c) in code[open..].char_indices() {
        if c == left {
            depth += 1;
        } else if c == right {
            depth -= 1;
            if depth == 0 {
                return code[open..=open + i].to_string();
            }
        }
    }
    panic!("unbalanced {left}{right} at {open}");
}

/// `fn name` の本体(最初の `{` から釣り合う `}` まで)。
fn fn_body(code: &str, name: &str) -> String {
    let needle = format!("fn {name}(");
    let start = code.find(&needle).unwrap_or_else(|| panic!("no `{needle}` in the source"));
    let open = code[start..].find('{').expect("fn body opens") + start;
    balanced(code, open, '{', '}')
}

/// `#[tauri::command]` から本体の `{` の前まで(属性・引数・返り値)。
fn fn_decl(code: &str, name: &str) -> String {
    let needle = format!("fn {name}(");
    let start = code.find(&needle).unwrap_or_else(|| panic!("no `{needle}` in the source"));
    let decl_start = code[..start].rfind("#[tauri::command]").unwrap_or(start);
    let open = code[start..].find('{').map(|i| i + start).unwrap_or(code.len());
    code[decl_start..open].to_string()
}

fn takes_the_window(decl: &str) -> bool {
    let flat = no_ws(decl);
    flat.contains("window:Window") || flat.contains("window:tauri::Window")
}

/// `agents_ssh_hosts`: 同期の `pub fn` のまま `window: Window` を取り、settings.json を読んだ後、その窓のラベルで基準を覚える。
#[test]
fn issue1041_d_agents_ssh_hosts_remembers_what_the_window_read() {
    let commands = code_of("src/commands/agents.rs");
    let decl = fn_decl(&commands, "agents_ssh_hosts");
    assert!(decl.contains("#[tauri::command]"), "{decl}");
    assert!(decl.contains("pub fn agents_ssh_hosts("), "still a sync pub fn: {decl}");
    assert!(!decl.contains("async"), "not async: {decl}");
    assert!(takes_the_window(&decl), "takes `window: Window` (tauri::Window, the window that asked): {decl}");
    assert!(decl.contains("SshHostList"), "still answers SshHostList: {decl}");

    let body = fn_body(&commands, "agents_ssh_hosts");
    assert!(decl.contains("RemoteHostsBases") || body.contains("RemoteHostsBases"), "uses the managed RemoteHostsBases: {decl}{body}");
    assert!(body.contains(".remember("), "remembers the list read as the window's base: {body}");
    assert!(body.contains(".label()"), "by the window's label: {body}");
    let read = body.find("read_remote_hosts(").expect("still reads settings.json with read_remote_hosts");
    let remember = body.find(".remember(").unwrap();
    assert!(read < remember, "remembers what it read (after reading): {body}");
    assert!(body.contains("read_ssh_config_host_names("), "still lists the Host names of ~/.ssh/config: {body}");
}

/// `agents_set_remote_hosts`: 同期の `pub fn` のまま `window: Window` と `hosts: Vec<String>` を取り、検査 → 基準の差で保存
/// (`.save(`。書くのは `set_remote_hosts(`)→ 調べ始める、の順。
#[test]
fn issue1041_d_agents_set_remote_hosts_saves_the_change_through_the_bases() {
    let commands = code_of("src/commands/agents.rs");
    let decl = fn_decl(&commands, "agents_set_remote_hosts");
    assert!(decl.contains("#[tauri::command]"), "{decl}");
    assert!(decl.contains("pub fn agents_set_remote_hosts("), "still a sync pub fn: {decl}");
    assert!(!decl.contains("async"), "not async: {decl}");
    assert!(takes_the_window(&decl), "takes `window: Window` (tauri::Window, the window that saves): {decl}");
    assert!(decl.contains("hosts: Vec<String>"), "{decl}");
    assert!(decl.contains("Result<Vec<String>, String>"), "{decl}");

    let body = fn_body(&commands, "agents_set_remote_hosts");
    assert!(decl.contains("RemoteHostsBases") || body.contains("RemoteHostsBases"), "uses the managed RemoteHostsBases: {decl}{body}");
    assert!(body.contains(".label()"), "by the window's label: {body}");
    let normalize = body.find("normalize_remote_hosts(").expect("checks the IPC value first (契約12)");
    let save = body.find(".save(").expect("saves through RemoteHostsBases::save");
    let changed = body.find("remote_hosts_changed(").expect("the pollers follow the new list at once");
    assert!(normalize < save && save < changed, "normalize_remote_hosts( → .save( → remote_hosts_changed(: {body}");
    let write = body.find("set_remote_hosts(").expect("writes with set_remote_hosts (handed to save in a closure)");
    assert!(save < write && write < changed, "set_remote_hosts( is inside the .save( call: {body}");
}

/// lib.rs: `RemoteHostsBases` を 1 回だけ `.manage(` する。
#[test]
fn issue1041_d_lib_manages_one_remote_hosts_bases() {
    let lib = code_of("src/lib.rs");
    let manages: Vec<String> = lib
        .match_indices(".manage(")
        .map(|(at, needle)| balanced(&lib, at + needle.len() - 1, '(', ')'))
        .filter(|args| args.contains("RemoteHostsBases"))
        .collect();
    assert_eq!(manages.len(), 1, "RemoteHostsBases is managed once: {manages:?}");
}

/// lib.rs: 窓の `Destroyed` の分岐で、その窓の基準を忘れる(`RemoteHostsBases` の `forget(`)。
#[test]
fn issue1041_d_a_closed_window_forgets_its_base() {
    let lib = code_of("src/lib.rs");
    let blocks: Vec<String> = lib
        .match_indices("WindowEvent::Destroyed")
        .filter_map(|(at, _)| lib[at..].find('{').map(|i| balanced(&lib, at + i, '{', '}')))
        .collect();
    assert!(!blocks.is_empty(), "lib.rs has a WindowEvent::Destroyed branch");
    let forgets = blocks.iter().any(|block| {
        block.match_indices("RemoteHostsBases").any(|(at, _)| {
            let rest = &block[at..];
            let next_state = rest[1..].find("try_state").map(|i| i + 1).unwrap_or(rest.len());
            rest[..next_state].contains(".forget(") && rest[..next_state].contains(".label()")
        })
    });
    assert!(forgets, "the Destroyed branch calls RemoteHostsBases's forget( with the window's label: {blocks:?}");
}
