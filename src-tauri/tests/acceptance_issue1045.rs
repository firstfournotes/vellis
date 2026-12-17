//! Issue #1045(type::bug)— tmux のセッションの名前に `#` が残り、tmux が書式として展開する。
//!
//! 起きていること: `sanitize_tmux_session_name`(要件95 契約5 の 2)は `:` `.`・空白・制御文字を `-` にするが、`#` を残す。
//! tmux 3.8a では `new-session -s` と `rename-session` の名前が tmux の書式として展開される(loop-item が実機で確かめた:
//! `c#{pid}d` → `c85668d`、`a#(touch …)b` → `ab`)。Vellis が頼んだ名前と tmux が付けた名前が食い違う。
//!
//! 決めた仕様(Issue #1045 のコメント「判断の記録(2026-12-14・loop-item)」):
//! - `sanitize_tmux_session_name` は `#` も `-` に置き換える(今の規則= `:` `.`・空白・制御文字を `-` にして両端の `-` を除く・
//!   何も残らなければ None、に `#` を足す)
//! - フォルダ名から作る既定の名前 `default_tmux_session_name` も同じ(`#` を含まない)。置き換えたあとで既存と重なれば今の
//!   `-2`・`-3`… の規則
//! - `#` だけ(`#`・`##`・`#:#` など)は None → 既定の名前は `tmux`
//! - 同じ関数を使う道(手で付ける新しいセッションの名前・名前の変更 `rename_session_by_name`・リモートの
//!   `remote_new_session_command`)にも同じく効く
//!
//! 受け入れ基準(このファイルのテストとの対応):
//! - AC-1045-1 `#` を含む名前を sanitize した結果に `#` が無く、値は規則どおり
//!   → `i1045_1_sanitize_replaces_hash_with_dash_exact_values`・`i1045_1_sanitized_names_never_carry_hash`
//! - AC-1045-2 `#` だけの名前は None・`default_tmux_session_name("#", &[])` は `tmux`
//!   → `i1045_2_hash_only_names_sanitize_to_nothing`・`i1045_2_default_name_of_hash_only_folder_is_tmux`
//! - AC-1045-3 既定の名前: `#` を置き換えた名前を返し、既存と重なれば `-2`・`-3`…
//!   → `i1045_3_default_name_replaces_hash`・`i1045_3_default_name_after_replacing_hash_takes_first_free_suffix`
//! - AC-1045-4 リモートの新しいセッションのコマンドの名前に `#` が入らない・`#` だけの名前は Err
//!   → `i1045_4_remote_new_session_command_carries_the_cleaned_name`・`i1045_4_remote_new_session_command_rejects_hash_only_name`
//! - AC-1045-5 実際の tmux(使い捨てのサーバー)で、sanitize した名前で作った・名前を変えたセッションの名前が、頼んだ名前と同じ
//!   → `i1045_5_real_tmux_new_session_keeps_the_requested_name`・`i1045_5_real_tmux_rename_keeps_the_requested_name`
//!
//!
//! 追加の仕様(Issue #1045 のコメント「判断の記録 2」): tmux 3.8a は `new-session -c <cwd>` の開始のフォルダも書式として展開する
//! (実機: `-c '<root>/d#{pid}x'` → session_path が `…/d33807x`・フォルダが無いので pane は $HOME で始まる。`#(...)` は消える)。
//! `##` と書けば `#` になる(`-c '<root>/g##{pid}h'` → `…/g#{pid}h`)。`%Y` は展開されない。
//! - AC-1045-6 `new_session_args(name, cwd)` は `-c` の値で `#` を `##` にする(`#` の無いパス・`%` はそのまま。ほかの引数は今のまま)
//!   → `i1045_6_new_session_args_escapes_hash_in_the_start_folder`・`i1045_6_new_session_args_leaves_paths_without_hash_alone`
//! - AC-1045-7 `remote_new_session_command(name, path, launch)` の `vl_cwd=` の行は `shell_quote(path の # を ## にしたもの)`
//!   → `i1045_7_remote_new_session_command_escapes_hash_in_the_folder`・`i1045_7_remote_new_session_command_keeps_folders_without_hash`
//! - AC-1045-8 実際の tmux(使い捨てのサーバー)で、`d#{pid}x`・`a#(touch <印>)b`・`g##h` のフォルダを cwd にして作ったセッションの
//!   `#{session_path}`・`#{pane_current_path}` が、作ったフォルダと同じ場所(canonicalize で比べる)・印が作られない
//!   → `i1045_8_real_tmux_starts_sessions_in_folders_whose_names_carry_hash`
//! - AC-1045-9 リモートの道: `remote_new_session_command` を `/bin/sh` で動かし(sshd 無し・acceptance_req108.rs の作りにならう)、
//!   ログインシェルの PATH で見つかる tmux を本物の tmux(試験用の `TMUX_TMPDIR` の下のサーバー)にして、tmux が受けた開始の
//!   フォルダが元のパスと同じ・印が作られない
//!   → `i1045_9_remote_new_session_command_run_by_sh_starts_real_tmux_in_the_folder_as_written`
//!
//! **実装の前に赤になる理由**: 今の `sanitize_tmux_session_name` は `#` を残す(`c#{pid}d` → `c#{pid}d`)。AC-1045-1〜4 は期待の
//! 値と食い違って赤。AC-1045-5 は、tmux が `#{pid}` をサーバーの pid に展開するので、list-sessions の名前が頼んだ名前
//! (`#` が残ったもの)と食い違って赤(期待の名前 `c-{pid}d` とも合わない)。AC-1045-6・7 は、今の `new_session_args`・
//! `remote_new_session_command` が開始のフォルダをそのまま渡す(`#` が `##` にならない)ので値が食い違って赤。AC-1045-8・9 は、
//! tmux が `-c` の値を展開するので session_path が `…/d<pid>x`・`…/ab`・`…/g#h` になり、作ったフォルダと食い違って赤
//! (pane も無いフォルダの代わりに $HOME で始まる)。
//!
//! AC-1045-5 は試験用のソケット(`tmux -L issue1045-<pid>-<名前> -f /dev/null`)だけで動かし、終わりに `kill-server` する。
//! 由谷の既定の tmux サーバー(`-L` なし)には触れない。tmux が無いときは、標準エラーに `SKIP` と理由を書いて緑で終える(cargo には
//! 実行時のスキップが無い)。sandbox の下で tmux のソケットを作れないときは test-runner が sandbox を外して走らせる
//! (acceptance_issue991.rs と同じ)。
//!
//! ## 判断の記録(test-writer 2026-12-14)
//! 1. 置き換えのあとの `-` の並び(`a##b` → `a--b`)はまとめない。今の規則が `:` `.`・空白でまとめていない(`mixed: .\tone` のような
//!    名前も並びのまま)のに合わせた。決めた仕様も「今の規則に `#` を足す」だけ
//! 2. 全角の `＃`(U+FF03)は tmux の書式の文字ではないので、置き換えの対象にしない(このファイルでは確かめない。期待を決めない)
//! 3. AC-1045-5 では `#(touch <印>)` も名前に入れ、印のファイルが作られないことも見る(sanitize のあとは `#` が無いので、tmux が
//!    何も動かさないことの確かめ。印は試験ごとの一時フォルダの中)
//! 4. 既存の acceptance_req95.rs の ac95_6_* は `#` を含む入力を持たないので、期待は変わらない(変えていない)
//! 5. AC-1045-6 は `-c` の値だけを見る。`-F` の `#{session_id}` は tmux に展開させるための書式なので `##` にしない(今のまま)・
//!    `-s` の名前は sanitize で `#` が無いので触れない(`#` の無い名前で全体の並びを確かめる)
//! 6. AC-1045-8 の `a#(touch <印>)b` は `/` を含められないので、印は相対の名前(`i1045mark<pid>`)にする。`TmuxClient` は tmux を
//!    試験の今のフォルダ(src-tauri)で動かすので、その道で `#(...)` が動くと印が src-tauri にできてしまう。そこで、この 1 つは
//!    `new_session_args`(直す関数そのもの)を、試験用の一時フォルダを今のフォルダ・HOME にした tmux で動かす(サーバーもこの
//!    呼び出しで、一時フォルダを今のフォルダ・HOME にして始める)。`d#{pid}x`・`g##h` は `TmuxClient::new_session` で作る。印は
//!    一時フォルダ・各フォルダ・試験の今のフォルダ・`$HOME` のどこにも無いことを見る(見つけたら消してから落とす)
//! 7. AC-1045-8 の `g##h` は、隣に `g#h` を作らない(作ると今の振る舞いでも `g#h` が実在して、pane の場所だけでは食い違いが
//!    分からなくなる。session_path の文字の比べでは分かるが、両方で赤になるようにする)
//! 8. 実機の試験(2026-12-14・tmux 3.8a)では、今の振る舞いで `#(touch …)` の印は作られなかった(クライアントがすぐ終わるため)。
//!    印の確かめは直したあとの守りで、赤の理由は session_path・pane の場所の食い違い
//! 9. AC-1045-9 は道具の流用を軽くして実現した: acceptance_req108.rs の偽の tmux(引数を記録するだけ)では「tmux が受けた cwd」が
//!    展開の前の文字(`##` のまま)になり、元のパスとの比べにならない。そこで `$HOME/.local/bin/tmux` を本物の tmux を
//!    `-f /dev/null` で呼ぶ包みにし、`TMUX_TMPDIR` を一時フォルダにして、由谷の既定のサーバーに届かないようにした。
//!    watchdog の秒数は `VELLIS_TMUX_WATCHDOG_SECS=10`(サーバーの起動を待つ)

use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::time::{Duration, Instant};

use vellis_lib::terminal::shell_quote;
use vellis_lib::tmux::remote::{parse_remote_tmux_run, remote_new_session_command, RemoteTmuxRun};
use vellis_lib::tmux::{
    default_tmux_session_name, new_session_args, sanitize_tmux_session_name, tmux_clean_env, TmuxClient, TmuxLaunch,
    TMUX_EMPTY_NAME_MESSAGE, TMUX_FALLBACK_PATHS,
};

fn some(s: &str) -> Option<String> {
    Some(s.to_string())
}

// ---------------------------------------------------------------------------
// AC-1045-1 sanitize は `#` を `-` にする(純関数)
// ---------------------------------------------------------------------------

#[test]
fn i1045_1_sanitize_replaces_hash_with_dash_exact_values() {
    // tmux の書式の形(#(…) のコマンド・#{…} の変数・#[…] のスタイル・## の `#`)
    assert_eq!(sanitize_tmux_session_name("a#(touch x)b"), some("a-(touch-x)b"));
    assert_eq!(sanitize_tmux_session_name("c#{pid}d"), some("c-{pid}d"));
    assert_eq!(sanitize_tmux_session_name("#{session_name}"), some("{session_name}"));
    assert_eq!(sanitize_tmux_session_name("#[fg=red]x"), some("[fg=red]x"));
    assert_eq!(sanitize_tmux_session_name("a##b"), some("a--b"));
    // 両端の `#` は `-` になって除かれる
    assert_eq!(sanitize_tmux_session_name("#vellis#"), some("vellis"));
    assert_eq!(sanitize_tmux_session_name("##notes"), some("notes"));
    // ふつうのフォルダ名に混じる `#`
    assert_eq!(sanitize_tmux_session_name("issue#1045"), some("issue-1045"));
    assert_eq!(sanitize_tmux_session_name("C# project"), some("C--project"));
    // 今の規則(`:` `.`・空白・制御文字)と一緒に
    assert_eq!(sanitize_tmux_session_name("x#:y.z"), some("x--y-z"));
    assert_eq!(sanitize_tmux_session_name(" #a# "), some("a"));
    // `#` の無い名前は変わらない(今の規則のまま)
    assert_eq!(sanitize_tmux_session_name("product-vellis"), some("product-vellis"));
}

#[test]
fn i1045_1_sanitized_names_never_carry_hash() {
    let inputs = [
        "#",
        "a#b",
        "#(touch /tmp/x)",
        "a#(touch x)b",
        "c#{pid}d",
        "#{host}#{pid}",
        "#[fg=red]",
        "##",
        "###x###",
        "#{?pane_in_mode,a,b}",
        "q#Dq",
        "日本語#メモ",
        "tab\t#here",
    ];
    for raw in inputs {
        if let Some(name) = sanitize_tmux_session_name(raw) {
            assert!(!name.contains('#'), "{raw:?} → {name:?}: no `#` may reach tmux");
            assert!(!name.is_empty());
            assert!(!name.starts_with('-') && !name.ends_with('-'), "{raw:?} → {name:?}");
            assert!(!name.contains([':', '.']), "{raw:?} → {name:?}");
            // もう一度通しても同じ(作った名前を名前の変更でそのまま頼んでも変わらない)
            assert_eq!(sanitize_tmux_session_name(&name), Some(name.clone()), "{raw:?} → {name:?} is stable");
        }
    }
}

// ---------------------------------------------------------------------------
// AC-1045-2 `#` だけの名前
// ---------------------------------------------------------------------------

#[test]
fn i1045_2_hash_only_names_sanitize_to_nothing() {
    for raw in ["#", "##", "###", "#:#", "# #", "#.#", "-#-", "\t#\t", "#\u{7}#"] {
        assert_eq!(sanitize_tmux_session_name(raw), None, "{raw:?} sanitizes to nothing");
    }
}

#[test]
fn i1045_2_default_name_of_hash_only_folder_is_tmux() {
    assert_eq!(default_tmux_session_name("#", &[]), "tmux");
    assert_eq!(default_tmux_session_name("##", &[]), "tmux");
    assert_eq!(default_tmux_session_name("#:#", &[]), "tmux");
    assert_eq!(default_tmux_session_name("#", &["tmux"]), "tmux-2");
    assert_eq!(default_tmux_session_name("##", &["tmux", "tmux-2"]), "tmux-3");
}

// ---------------------------------------------------------------------------
// AC-1045-3 既定の名前(フォルダ名から)
// ---------------------------------------------------------------------------

#[test]
fn i1045_3_default_name_replaces_hash() {
    assert_eq!(default_tmux_session_name("c#{pid}d", &[]), "c-{pid}d");
    assert_eq!(default_tmux_session_name("a#(touch x)b", &[]), "a-(touch-x)b");
    assert_eq!(default_tmux_session_name("#vellis#", &[]), "vellis");
    assert_eq!(default_tmux_session_name("issue#1045", &[]), "issue-1045");
    for folder in ["c#{pid}d", "#[fg=red]x", "a##b", "x#y#z"] {
        let name = default_tmux_session_name(folder, &["other"]);
        assert!(!name.contains('#'), "{folder:?} → {name:?}");
    }
}

#[test]
fn i1045_3_default_name_after_replacing_hash_takes_first_free_suffix() {
    // 置き換えたあとの名前が既存と重なる → -2
    assert_eq!(default_tmux_session_name("proj#1", &["proj-1"]), "proj-1-2");
    assert_eq!(default_tmux_session_name("c#{pid}d", &["c-{pid}d"]), "c-{pid}d-2");
    assert_eq!(default_tmux_session_name("#vellis#", &["vellis"]), "vellis-2");
    // -2 も使われていれば -3
    assert_eq!(default_tmux_session_name("a#b", &["a-b", "a-b-2"]), "a-b-3");
    // 置き換える前の名前(`#` の残ったもの)は重なりの相手にならない
    assert_eq!(default_tmux_session_name("a#b", &["a#b"]), "a-b");
}

// ---------------------------------------------------------------------------
// AC-1045-4 リモートの新しいセッションのコマンド
// ---------------------------------------------------------------------------

/// コマンドの 1 行目(`vl_name=<クォートした名前>`)。
fn name_line(command: &str) -> &str {
    command.lines().next().expect("the command has lines")
}

#[test]
fn i1045_4_remote_new_session_command_carries_the_cleaned_name() {
    let cases = [
        ("c#{pid}d", "c-{pid}d"),
        ("a#(touch x)b", "a-(touch-x)b"),
        ("#vellis#", "vellis"),
        ("#[fg=red]x", "[fg=red]x"),
    ];
    for (raw, cleaned) in cases {
        for launch in [TmuxLaunch::Shell, TmuxLaunch::Claude, TmuxLaunch::Codex] {
            let command = remote_new_session_command(raw, "/srv/proj", launch).expect("a name is left");
            let line = name_line(&command);
            assert_eq!(line, format!("vl_name={}", shell_quote(cleaned)), "{raw:?} ({launch:?})");
            assert!(!line.contains('#'), "{raw:?} → {line:?}: no `#` in the name tmux gets");
        }
    }
}

#[test]
fn i1045_4_remote_new_session_command_rejects_hash_only_name() {
    for raw in ["#", "##", "#:#"] {
        assert_eq!(
            remote_new_session_command(raw, "/srv/proj", TmuxLaunch::Shell),
            Err(TMUX_EMPTY_NAME_MESSAGE.to_string()),
            "{raw:?}"
        );
    }
}

// ---------------------------------------------------------------------------
// AC-1045-5 実際の tmux(使い捨てのサーバー)
// ---------------------------------------------------------------------------

fn tmux_path() -> Option<PathBuf> {
    TMUX_FALLBACK_PATHS.iter().map(PathBuf::from).find(|p| p.is_file())
}

/// 試験用のサーバーと一時フォルダ。Drop で kill-server・自分のソケットのファイルと一時フォルダの削除
/// (由谷の既定のサーバー・既定のソケット `default` には触れない)。
struct TestServer {
    client: TmuxClient,
    socket: String,
    dir: PathBuf,
}

impl TestServer {
    fn new(path: &Path, name: &str) -> Self {
        let socket = format!("issue1045-{}-{}", std::process::id(), name);
        let client = TmuxClient::new(path.to_path_buf(), Some(socket.clone()));
        assert_eq!(client.socket(), Some(socket.as_str()));
        let dir = std::env::temp_dir().join(format!("vellis-issue1045-{}-{}", std::process::id(), name));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("make the test folder");
        Self { client, socket, dir }
    }

    /// list-sessions の名前のすべて。
    fn names(&self) -> Vec<String> {
        self.client.list_sessions().expect("list sessions on the test socket").into_iter().map(|s| s.name).collect()
    }
}

impl Drop for TestServer {
    fn drop(&mut self) {
        let _ = self.client.kill_server();
        assert!(self.socket.starts_with("issue1045-") && self.socket != "default");
        let uid = unsafe { libc::getuid() };
        let base = std::env::var_os("TMUX_TMPDIR").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/tmp"));
        let _ = std::fs::remove_file(base.join(format!("tmux-{uid}")).join(&self.socket));
        if let Ok(private) = Path::new("/private/tmp").join(format!("tmux-{uid}")).join(&self.socket).canonicalize() {
            let _ = std::fs::remove_file(private);
        }
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn tmux_or_skip(test: &str) -> Option<PathBuf> {
    let Some(path) = tmux_path() else {
        eprintln!("SKIP {test}: tmux is not installed ({TMUX_FALLBACK_PATHS:?})");
        return None;
    };
    // `tmux -V` はサーバーに触れない(前提の確かめ: 動く tmux であること)
    let ok = Command::new(&path).arg("-V").stdin(Stdio::null()).output().is_ok_and(|o| o.status.success());
    if !ok {
        eprintln!("SKIP {test}: tmux -V does not run");
        return None;
    }
    Some(path)
}

#[test]
fn i1045_5_real_tmux_new_session_keeps_the_requested_name() {
    let Some(path) = tmux_or_skip("i1045_5_real_tmux_new_session_keeps_the_requested_name") else { return };
    let server = TestServer::new(&path, "new");
    let marker = server.dir.join("ran");
    let marker_cmd = format!("a#(touch {})b", marker.display());
    let folders = ["c#{pid}d", "#{host}x", &marker_cmd, "#[fg=red]y"];
    for folder in folders {
        let requested = sanitize_tmux_session_name(folder).expect("a name is left");
        let id = server.client.new_session(&requested, &server.dir).expect("tmux makes the session");
        let made = server
            .client
            .list_sessions()
            .expect("list sessions")
            .into_iter()
            .find(|s| s.id == id)
            .map(|s| s.name)
            .expect("the new session is listed");
        assert_eq!(made, requested, "folder {folder:?}: tmux named the session as Vellis asked (all: {:?})", server.names());
        assert!(!made.contains('#'), "{folder:?} → {made:?}");
        assert_eq!(
            server.client.session_id_by_name(&requested).expect("look the name up"),
            Some(id.clone()),
            "folder {folder:?}: the session is found again by the name Vellis asked for"
        );
    }
    std::thread::sleep(std::time::Duration::from_millis(300));
    assert!(!marker.exists(), "nothing in a session name ran as a command");
}

#[test]
fn i1045_5_real_tmux_rename_keeps_the_requested_name() {
    let Some(path) = tmux_or_skip("i1045_5_real_tmux_rename_keeps_the_requested_name") else { return };
    let server = TestServer::new(&path, "rename");
    let marker = server.dir.join("ran");
    server.client.new_session("keep", &server.dir).expect("tmux makes the session");

    let to = server.client.rename_session_by_name("keep", "r#{pid}s").expect("rename");
    assert_eq!(to, "r-{pid}s", "the name Vellis gives back is the cleaned one");
    assert_eq!(server.names(), vec!["r-{pid}s".to_string()], "tmux holds the same name");

    let request = format!("q#(touch {})w", marker.display());
    let to = server.client.rename_session_by_name("r-{pid}s", &request).expect("rename again");
    assert!(!to.contains('#'), "{request:?} → {to:?}");
    assert_eq!(to, sanitize_tmux_session_name(&request).unwrap());
    assert_eq!(server.names(), vec![to.clone()], "tmux holds the same name");

    // `#` だけの名前は tmux に何も送らない(空の名前と同じ答え)
    assert_eq!(server.client.rename_session_by_name(&to, "##"), Err(TMUX_EMPTY_NAME_MESSAGE.to_string()));
    assert_eq!(server.names(), vec![to.clone()]);

    std::thread::sleep(std::time::Duration::from_millis(300));
    assert!(!marker.exists(), "nothing in a session name ran as a command");
}

// ---------------------------------------------------------------------------
// AC-1045-6 new_session_args は開始のフォルダの `#` を `##` にする(純関数)
// ---------------------------------------------------------------------------

/// `new-session -d -P -F '#{session_id}' -s <name> -c <cwd>` の期待の並び。
fn expected_new_session_args(name: &str, cwd: &str) -> Vec<String> {
    ["new-session", "-d", "-P", "-F", "#{session_id}", "-s", name, "-c", cwd].iter().map(|s| s.to_string()).collect()
}

#[test]
fn i1045_6_new_session_args_escapes_hash_in_the_start_folder() {
    let cases = [
        ("/r/a#(touch x)b", "/r/a##(touch x)b"),
        ("/r/d#{pid}x", "/r/d##{pid}x"),
        ("/r/g##h", "/r/g####h"),
        ("/r/#[fg=red]", "/r/##[fg=red]"),
        ("/r/#", "/r/##"),
        ("/r/issue#1045/notes", "/r/issue##1045/notes"),
        ("/r/p%Y#q", "/r/p%Y##q"),
    ];
    for (cwd, escaped) in cases {
        assert_eq!(
            new_session_args("work", Path::new(cwd)),
            expected_new_session_args("work", escaped),
            "{cwd:?}: tmux reads `-c` as a format, so each `#` goes as `##`"
        );
    }
}

#[test]
fn i1045_6_new_session_args_leaves_paths_without_hash_alone() {
    for cwd in ["/r/p%Yq", "/r/100%", "/srv/proj", "/Users/me/日本語 メモ", "/r/{pid}", "/r/it's"] {
        assert_eq!(new_session_args("work", Path::new(cwd)), expected_new_session_args("work", cwd), "{cwd:?}");
    }
}

// ---------------------------------------------------------------------------
// AC-1045-7 remote_new_session_command の vl_cwd
// ---------------------------------------------------------------------------

/// コマンドの 2 行目(`vl_cwd=<クォートしたフォルダ>`)。
fn cwd_line(command: &str) -> &str {
    let line = command.lines().nth(1).expect("the command has a second line");
    assert!(line.starts_with("vl_cwd="), "the second line sets vl_cwd: {line:?}");
    line
}

#[test]
fn i1045_7_remote_new_session_command_escapes_hash_in_the_folder() {
    let cases = [
        ("/r/a#(touch x)b", "/r/a##(touch x)b"),
        ("/r/d#{pid}x", "/r/d##{pid}x"),
        ("/r/g##h", "/r/g####h"),
        ("/home/me/it's#1", "/home/me/it's##1"),
        ("~/notes#2", "~/notes##2"),
    ];
    for (path, escaped) in cases {
        for launch in [TmuxLaunch::Shell, TmuxLaunch::Claude, TmuxLaunch::Codex] {
            let command = remote_new_session_command("work", path, launch).expect("a name and a folder");
            assert_eq!(cwd_line(&command), format!("vl_cwd={}", shell_quote(escaped)), "{path:?} ({launch:?})");
            assert_eq!(name_line(&command), format!("vl_name={}", shell_quote("work")), "the name line is unchanged");
        }
    }
}

#[test]
fn i1045_7_remote_new_session_command_keeps_folders_without_hash() {
    for path in ["/srv/proj", "/r/p%Yq", "/home/me/it's", "~", "/r/{pid}"] {
        let command = remote_new_session_command("work", path, TmuxLaunch::Shell).expect("a name and a folder");
        assert_eq!(cwd_line(&command), format!("vl_cwd={}", shell_quote(path)), "{path:?}");
    }
}

// ---------------------------------------------------------------------------
// AC-1045-8 実際の tmux: `#` を含むフォルダで始まるセッション
// ---------------------------------------------------------------------------

/// 存在すれば canonicalize したもの、無ければ書いたまま(/tmp と /private/tmp・/var と /private/var の違いを吸収する)。
fn place(path: &Path) -> PathBuf {
    path.canonicalize().unwrap_or_else(|_| path.to_path_buf())
}

impl TestServer {
    /// 同じ試験用のサーバーへ、一時フォルダを今のフォルダ・HOME にして tmux を動かす(`TmuxClient` と同じ `-u -L <socket> -f /dev/null`)。
    fn run_in_dir(&self, args: &[String]) -> Output {
        Command::new(self.client.path())
            .arg("-u")
            .args(["-L", self.socket.as_str(), "-f", "/dev/null"])
            .args(args)
            .env_clear()
            .envs(tmux_clean_env())
            .env("HOME", &self.dir)
            .current_dir(&self.dir)
            .stdin(Stdio::null())
            .output()
            .expect("run tmux")
    }

    /// `display-message -p -t <id> <format>` の答え。
    fn show(&self, id: &str, format: &str) -> String {
        let args: Vec<String> = ["display-message", "-p", "-t", id, format].iter().map(|s| s.to_string()).collect();
        let out = self.run_in_dir(&args);
        assert!(out.status.success(), "display-message: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).trim_end_matches('\n').to_string()
    }

    /// pane の今のフォルダ(空のあいだは少し待つ)。
    fn pane_path(&self, id: &str) -> String {
        let deadline = Instant::now() + Duration::from_secs(3);
        loop {
            let path = self.show(id, "#{pane_current_path}");
            if !path.is_empty() || Instant::now() >= deadline {
                return path;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    }
}

/// 印のファイルが `places` のどこかにあれば、消してから落とす。
fn assert_no_marker(marker: &str, places: &[PathBuf]) {
    std::thread::sleep(Duration::from_millis(300));
    let mut found = Vec::new();
    for dir in places {
        let file = dir.join(marker);
        if file.exists() {
            let _ = std::fs::remove_file(&file);
            found.push(file);
        }
    }
    assert!(found.is_empty(), "nothing in a start folder ran as a command (found {found:?})");
}

#[test]
fn i1045_8_real_tmux_starts_sessions_in_folders_whose_names_carry_hash() {
    let Some(path) = tmux_or_skip("i1045_8_real_tmux_starts_sessions_in_folders_whose_names_carry_hash") else { return };
    let server = TestServer::new(&path, "cwd");
    let marker = format!("i1045mark{}", std::process::id());
    let command_folder = server.dir.join(format!("a#(touch {marker})b"));
    let pid_folder = server.dir.join("d#{pid}x");
    let hash_hash_folder = server.dir.join("g##h");
    for folder in [&command_folder, &pid_folder, &hash_hash_folder] {
        std::fs::create_dir_all(folder).expect("make the folder");
    }

    // `#(...)` の 1 つは、直す関数 `new_session_args` を一時フォルダの中で動かす(サーバーもここで始まる。判断の記録 6)
    let out = server.run_in_dir(&new_session_args("cwd-a", &command_folder));
    assert!(out.status.success(), "tmux makes the session: {}", String::from_utf8_lossy(&out.stderr));
    let command_id = String::from_utf8_lossy(&out.stdout).trim().to_string();
    // ほかは TmuxClient の道で
    let pid_id = server.client.new_session("cwd-d", &pid_folder).expect("tmux makes the session");
    let hash_hash_id = server.client.new_session("cwd-g", &hash_hash_folder).expect("tmux makes the session");

    for (id, folder) in [(&command_id, &command_folder), (&pid_id, &pid_folder), (&hash_hash_id, &hash_hash_folder)] {
        let session_path = server.show(id, "#{session_path}");
        assert_eq!(
            place(Path::new(&session_path)),
            place(folder),
            "{folder:?}: tmux keeps the start folder as written (session_path {session_path:?})"
        );
        let pane_path = server.pane_path(id);
        assert_eq!(
            place(Path::new(&pane_path)),
            place(folder),
            "{folder:?}: the pane starts in that folder (pane_current_path {pane_path:?})"
        );
    }

    let mut places = vec![server.dir.clone(), command_folder.clone(), pid_folder.clone(), hash_hash_folder.clone()];
    places.extend(std::env::current_dir().ok());
    places.extend(std::env::var_os("HOME").map(PathBuf::from));
    assert_no_marker(&marker, &places);
}

// ---------------------------------------------------------------------------
// AC-1045-9 リモートの道(`/bin/sh` で動かす・本物の tmux を試験用の TMUX_TMPDIR で)
// ---------------------------------------------------------------------------

/// リモートの代わりの一時の HOME。`$HOME/.local/bin/tmux` は本物の tmux を `-f /dev/null` で呼ぶ包み(PATH には入れない。
/// `.profile` でログインシェルの PATH の先頭)。`TMUX_TMPDIR` は `$HOME/s` なので、由谷の既定のサーバーに届かない。
/// Drop で kill-server(この TMUX_TMPDIR の下のサーバーだけ)と一時フォルダの削除。
struct FakeRemote {
    tmux: PathBuf,
    home: PathBuf,
    sock: PathBuf,
    _dir: tempfile::TempDir,
}

impl FakeRemote {
    fn new(tmux: &Path) -> Self {
        // ソケットのパスが長くなりすぎないよう、短い名前で
        let dir = tempfile::Builder::new().prefix("v1045").tempdir().expect("make the remote's home");
        let home = dir.path().canonicalize().unwrap();
        let bin = home.join(".local/bin");
        std::fs::create_dir_all(&bin).unwrap();
        let wrapper = format!("#!/bin/sh\nexec {} -f /dev/null \"$@\"\n", shell_quote(&tmux.to_string_lossy()));
        std::fs::write(bin.join("tmux"), wrapper).unwrap();
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(bin.join("tmux"), std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        std::fs::write(home.join(".profile"), "PATH=\"$HOME/.local/bin:$PATH\"\nexport PATH\n").unwrap();
        let sock = home.join("s");
        std::fs::create_dir_all(&sock).unwrap();
        Self { tmux: tmux.to_path_buf(), home, sock, _dir: dir }
    }

    /// この TMUX_TMPDIR のサーバーへ本物の tmux を直に。
    fn tmux(&self, args: &[&str]) -> Output {
        Command::new(&self.tmux)
            .args(["-u", "-f", "/dev/null"])
            .args(args)
            .env_clear()
            .env("HOME", &self.home)
            .env("PATH", "/usr/bin:/bin")
            .env("TMUX_TMPDIR", &self.sock)
            .current_dir(&self.home)
            .stdin(Stdio::null())
            .output()
            .expect("run tmux")
    }

    /// `/bin/sh -c <command>` の 1 回(sshd 無し)の標準出力。自分で終わらなければ落とす。
    fn run(&self, command: &str) -> String {
        let mut child = Command::new("/bin/sh")
            .arg("-c")
            .arg(command)
            .env_clear()
            .env("HOME", &self.home)
            .env("ZDOTDIR", &self.home)
            .env("SHELL", "/bin/sh")
            .env("PATH", "/usr/bin:/bin")
            .env("TERM", "dumb")
            .env("TMUX_TMPDIR", &self.sock)
            .env("VELLIS_TMUX_WATCHDOG_SECS", "10")
            .current_dir(&self.home)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn /bin/sh");
        let mut stdout = child.stdout.take().unwrap();
        let reader = std::thread::spawn(move || {
            let mut buf = String::new();
            let _ = stdout.read_to_string(&mut buf);
            buf
        });
        let deadline = Instant::now() + Duration::from_secs(30);
        let finished = loop {
            if child.try_wait().unwrap().is_some() {
                break true;
            }
            if Instant::now() >= deadline {
                let _ = child.kill();
                break false;
            }
            std::thread::sleep(Duration::from_millis(20));
        };
        let _ = child.wait();
        assert!(finished, "the command must finish on its own");
        reader.join().unwrap()
    }

    fn show(&self, id: &str, format: &str) -> String {
        let out = self.tmux(&["display-message", "-p", "-t", id, format]);
        assert!(out.status.success(), "display-message: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).trim_end_matches('\n').to_string()
    }
}

impl Drop for FakeRemote {
    fn drop(&mut self) {
        let _ = self.tmux(&["kill-server"]);
    }
}

#[test]
fn i1045_9_remote_new_session_command_run_by_sh_starts_real_tmux_in_the_folder_as_written() {
    let Some(path) =
        tmux_or_skip("i1045_9_remote_new_session_command_run_by_sh_starts_real_tmux_in_the_folder_as_written")
    else {
        return;
    };
    let remote = FakeRemote::new(&path);
    let marker = format!("i1045mark{}", std::process::id());
    let folders = [
        remote.home.join(format!("a#(touch {marker})b")),
        remote.home.join("d#{pid}x"),
        remote.home.join("g##h"),
    ];
    for (n, folder) in folders.iter().enumerate() {
        std::fs::create_dir_all(folder).expect("make the folder");
        let written = folder.to_str().expect("a UTF-8 path");
        let command = remote_new_session_command(&format!("r{n}"), written, TmuxLaunch::Shell).expect("a command");
        let stdout = remote.run(&command);
        let id = match parse_remote_tmux_run(&stdout) {
            Ok(RemoteTmuxRun::Done { session: Some(id) }) => id,
            other => panic!("{written:?}: tmux makes the session ({other:?}; stdout {stdout:?})"),
        };
        let session_path = remote.show(&id, "#{session_path}");
        assert_eq!(session_path, written, "{written:?}: tmux got the start folder as written");
        assert_eq!(place(Path::new(&session_path)), place(folder));
    }
    let mut places = vec![remote.home.clone()];
    places.extend(folders.iter().cloned());
    assert_no_marker(&marker, &places);
}
