//! #933: Finder から起動した Vellis(ロケールが無い)で tmux のパネルにセッションが出ない。
//!
//! tmux は UTF-8 でない端末とみなすと `-F` の出力のタブを `_` に置き換えるので、一覧の解析が全行を捨てていた。
//! 直し=`TmuxClient` はいつも `-u` で起動する・tmux に渡す環境にロケールが無ければ `LANG` を足す(要件76 契約4 と同じ)。
//!
//! 実際の tmux は試験用のソケット(`-L issue933-<pid>`)だけで動かし、終わりに `kill-server` する。
//! このファイルはプロセスの環境変数を書き換えるテストを 1 本だけ持つ(別のテストバイナリにして、ほかのテストと競合させない)。

use std::path::PathBuf;

use vellis_lib::tmux::{tmux_env, TmuxClient, TMUX_FALLBACK_PATHS};

fn tmux_path() -> PathBuf {
    TMUX_FALLBACK_PATHS
        .iter()
        .map(PathBuf::from)
        .find(|p| p.is_file())
        .expect("tmux is installed at /opt/homebrew/bin/tmux or /usr/local/bin/tmux")
}

fn pairs(items: &[(&str, &str)]) -> Vec<(String, String)> {
    items.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
}

fn value<'a>(env: &'a [(String, String)], key: &str) -> Option<&'a str> {
    env.iter().find(|(k, _)| k == key).map(|(_, v)| v.as_str())
}

#[test]
fn tmux_env_adds_lang_only_when_the_app_has_no_locale() {
    let env = tmux_env(pairs(&[("HOME", "/Users/x"), ("TMUX", "/tmp/s,1,0")]), || "ja_JP.UTF-8".to_string());
    assert_eq!(value(&env, "LANG"), Some("ja_JP.UTF-8"), "no locale → LANG is added");
    assert_eq!(value(&env, "TMUX"), None, "the marks of the starting terminal are still stripped");
    assert_eq!(value(&env, "HOME"), Some("/Users/x"));

    let env = tmux_env(pairs(&[("LC_ALL", "en_US.UTF-8")]), || panic!("not asked when a locale is there"));
    assert_eq!(value(&env, "LANG"), None);
    assert_eq!(value(&env, "LC_ALL"), Some("en_US.UTF-8"));
}

struct Server(TmuxClient);

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.0.kill_server();
    }
}

#[test]
fn sessions_and_panes_are_listed_even_when_the_locale_is_not_utf8() {
    // Finder から起動したアプリ相当: UTF-8 のロケールが無い(LANG=C は ensure_lang でも上書きされない=`-u` が要る)。
    std::env::set_var("LANG", "C");
    std::env::remove_var("LC_ALL");
    std::env::remove_var("LC_CTYPE");

    let socket = format!("issue933-{}", std::process::id());
    let server = Server(TmuxClient::new(tmux_path(), Some(socket)));
    let dir = tempfile::tempdir().expect("temp dir");
    let id = server.0.new_session("issue933", dir.path()).expect("new session");

    let sessions = server.0.list_sessions().expect("list-sessions");
    assert!(
        sessions.iter().any(|s| s.id == id && s.name == "issue933"),
        "the session is parsed (tabs are not written as _): {sessions:?}"
    );
    let panes = server.0.list_panes().expect("list-panes");
    assert!(panes.iter().any(|p| p.session_id == id), "the pane is parsed: {panes:?}");
}
