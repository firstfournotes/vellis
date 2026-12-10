//! 要件76(ターミナル)ステージ2 周回1 の受け入れテスト — Rust 側(docs/requirements/req-76.md
//! 「## ステージ2 の見直し(2026-12-08・由谷)」・本文の「### ssh の root(契約6・段階2)」・AC-76-30)。
//!
//! 周回1 の範囲=純関数だけ: ssh の root のターミナルの起動列(`ssh_terminal_launch`・`ssh_shell_args`・`shell_quote`)と、
//! `ssh://` の root での作業ディレクトリの確かめ(`validate_terminal_cwd` を `ssh://` にも広げる)。command・TerminalView・+page への
//! 配線(New Terminal Tab / Open in Terminal が ssh の root で ssh を起動する)は周回2。段階1a の Rust は acceptance_req76.rs、
//! 段階1 は acceptance_req76b.rs、#905 は acceptance_req76c.rs、#908 は acceptance_req76d.rs。
//!
//! 2 種類のテストがある:
//! - 値の固定: 宛先・ポート・リモートのコマンド・`shell_quote` の結果・作業ディレクトリの Ok / Err
//! - シェルに読ませる確かめ: `/bin/sh`(と `/bin/zsh`)に起動列とリモートのコマンドを実際に読ませ、語の切れ目と `cd` の行き先を見る
//!   (ssh そのものは起動しない。`exec ssh` を `printf` に差し替えて引数を数え、リモートのコマンドは `SHELL` を pwd を出すだけの
//!   スクリプトにして手元の sh で走らせる)
//!
//! ## implementer への契約(test-writer 決定 2026-12-09)
//!
//! ```text
//! src-tauri/src/terminal/mod.rs(既存のモジュールに足す。新しい crate は足さない)
//!   #[derive(Debug, Clone, PartialEq, Eq)]
//!   pub struct SshTerminalLaunch {
//!       pub destination: String,      // URI の authority のまま: "alice@host"・"work"(エイリアス)。ポートは入れない
//!       pub port: Option<u16>,        // URI にポートが無ければ None(ssh の既定・~/.ssh/config に任せる)
//!       pub remote_command: String,   // `cd -- <shell_quote(パーセント復号した cwd のパス)> && exec "$SHELL" -l`
//!   }
//!   pub fn ssh_terminal_launch(root_uri: &str, cwd_uri: &str) -> Result<SshTerminalLaunch, String>
//!       // root と cwd はどちらも ssh:// の URI。cwd は validate_terminal_cwd(root, cwd) と同じ規則で確かめる(外・別のホストは Err)
//!       // 宛先(user を含む)が `-` で始まるときは Err(ssh のオプションとして読まれるのを防ぐ=契約16 の考え)
//!       // root が file:// なら Err
//!   pub fn ssh_shell_args(launch: &SshTerminalLaunch) -> Vec<String>
//!       // ローカルのログインシェルに渡す引数=契約6 の `-l -c 'exec ssh -t [-p <port>] <宛先> <リモートのコマンド>'`:
//!       //   ["-l", "-c", "exec ssh -t [-p <port> ]<宛先を引用した語> <リモートのコマンドを引用した語>"]
//!       //   3 つ目の文字列をシェルが読むと、ssh の引数は ["-t", ("-p", "<port>",)? "<宛先>", "<リモートのコマンド>"] のちょうど 4 つか 6 つ
//!       //   (引用の仕方は shell_quote を使う想定。`$SHELL` は手元で展開されず、接続先のシェルが展開する)
//!   pub fn shell_quote(s: &str) -> String
//!       // シングルクォートで囲む。中の `'` は `'\''`。`$`・空白・バッククォート・日本語はそのまま囲む(展開しない)
//!   pub fn validate_terminal_cwd(root: &str, cwd: &str) -> Result<PathBuf, String>   (既存の関数を広げる)
//!       // file:// の挙動は今のまま(AC-76-12 の既存テストが無改変で緑)
//!       // root が ssh:// のとき: cwd も ssh:// で、user・host・port が root と同じ(ポートの有無も同じ)・パスが root そのものか配下だけ Ok。
//!       //   Ok の値は接続先のパス(パーセント復号・末尾の / を落とす)。`..`(%2E%2E も)・前方一致の罠・別のホスト / user / port・scheme の
//!       //   食い違い(ssh の root に file:// の cwd・file の root に ssh の cwd)は Err
//! ```
//!
//! ## 判断の記録(test-writer 2026-12-09)
//! - 戻り値は「宛先・ポート・リモートのコマンドを持つ構造体」と「ローカルのシェルへの引数列を作る関数」に分けた(オーケストレーターの推奨)。
//!   値の固定(AC-76-30 の宛先 `alice@host`・ポート `2222`)は構造体で、引数列は「シェルに読ませたときの語の並び」で見る
//!   (引用の綴りそのものは固定しない=`'alice@host'` と引用するか裸にするかは implementer が決めてよい)
//! - ssh の引数に `--` は入れない形で固定した(契約6 の起動列のまま)。宛先が `-` で始まる URI は起動列を作る前に Err にする
//!   (`ssh://-oProxyCommand=…/srv` のような URI で任意のコマンドを走らせない)
//! - `ssh://` の作業ディレクトリの確かめは、新しい関数でなく `validate_terminal_cwd` を広げる形にした(command は今と同じ 1 か所で
//!   確かめられ、`file://` の root で `ssh://` の cwd を拒む既存の固定とも食い違わない)
//! - ホストの比べ方は字面どおり(`ssh://host` と `ssh://host:22` は別・user の有無も別)。同じ接続先かを ssh の設定で解くことはしない(安全側)
//! - リモートのコマンドが本当にそのフォルダへ移るかは、手元の `/bin/sh` を「接続先のシェル」に見立てて走らせて確かめる
//!   (`'`・`$HOME`・バッククォート・日本語・空白を含むフォルダ名)

use std::path::{Path, PathBuf};
use std::process::Command;

use vellis_lib::terminal::{shell_quote, ssh_shell_args, ssh_terminal_launch, validate_terminal_cwd, SshTerminalLaunch};

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

fn launch(root: &str, cwd: &str) -> SshTerminalLaunch {
    match ssh_terminal_launch(root, cwd) {
        Ok(l) => l,
        Err(e) => panic!("ssh_terminal_launch({root:?}, {cwd:?}) should be Ok, got Err({e:?})"),
    }
}

fn remote_command_for(path: &str) -> String {
    format!("cd -- {path} && exec \"$SHELL\" -l")
}

/// `[A-Za-z0-9/._-]` 以外のバイトを `%XX` にする(URI のパスを作るため)。
fn percent_encode_path(path: &str) -> String {
    let mut out = String::new();
    for b in path.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'/' | b'.' | b'_' | b'-') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// `sh -c <script>` を走らせて標準出力を返す。`SHELL`・`HOME` は手元で展開されたら分かる値にしておく。
fn run_shell(shell: &str, script: &str, shell_env: &str) -> Vec<u8> {
    let out = Command::new(shell)
        .arg("-c")
        .arg(script)
        .env("SHELL", shell_env)
        .env("HOME", "/LOCAL/HOME")
        .output()
        .unwrap_or_else(|e| panic!("run {shell}: {e}"));
    assert!(out.status.success(), "{shell} -c {script:?} failed: {}", String::from_utf8_lossy(&out.stderr));
    out.stdout
}

/// 手元で試せるシェル(`/bin/sh` は必ず・`/bin/zsh` はあれば=ログインシェルの既定)。
fn shells() -> Vec<&'static str> {
    let mut v = vec!["/bin/sh"];
    if Path::new("/bin/zsh").exists() {
        v.push("/bin/zsh");
    }
    v
}

/// 起動列の 3 つ目(`-c` の中身)をシェルに読ませ、`exec ssh` に渡る引数を NUL 区切りで取り出す。
fn ssh_argv_as_parsed(args: &[String], shell: &str) -> Vec<String> {
    assert_eq!(args.len(), 3, "the login shell gets exactly [-l, -c, <command>]: {args:?}");
    assert_eq!(args[0], "-l", "a login shell (契約6: ログインシェル経由で利用者の PATH の ssh を使う)");
    assert_eq!(args[1], "-c");
    let command = &args[2];
    let rest = command
        .strip_prefix("exec ssh ")
        .unwrap_or_else(|| panic!("the command starts with `exec ssh ` (契約6): {command:?}"));
    let probe = format!("printf '%s\\0' {rest}");
    let stdout = run_shell(shell, &probe, "/LOCAL/SHELL");
    let text = String::from_utf8(stdout).expect("utf-8");
    let mut parts: Vec<String> = text.split('\0').map(str::to_string).collect();
    assert_eq!(parts.pop().as_deref(), Some(""), "printf ends each argument with NUL");
    parts
}

fn temp_dir(name: &str) -> tempfile::TempDir {
    tempfile::Builder::new().prefix(name).tempdir().expect("tempdir")
}

// ---------------------------------------------------------------------------
// AC-76-30 ssh の起動列(契約6)— 値の固定
// ---------------------------------------------------------------------------

#[test]
fn ac76_30_launch_user_host_port_and_remote_command() {
    let l = launch("ssh://alice@host:2222/srv/my%20notes", "ssh://alice@host:2222/srv/my%20notes");
    assert_eq!(l.destination, "alice@host", "宛先は authority の user@host(ポートは別)");
    assert_eq!(l.port, Some(2222));
    assert_eq!(l.remote_command, r#"cd -- '/srv/my notes' && exec "$SHELL" -l"#);
}

#[test]
fn ac76_30_launch_without_port_has_no_port() {
    let l = launch("ssh://alice@host/srv/notes", "ssh://alice@host/srv/notes");
    assert_eq!(l.destination, "alice@host");
    assert_eq!(l.port, None, "ポートの無い URI ではポートを付けない");
    assert_eq!(l.remote_command, remote_command_for("'/srv/notes'"));
}

#[test]
fn ac76_30_alias_is_the_destination_as_is() {
    let l = launch("ssh://work/srv", "ssh://work/srv");
    assert_eq!(l.destination, "work", "エイリアスはそのまま宛先(~/.ssh/config は ssh が解く)");
    assert_eq!(l.port, None);
    assert_eq!(l.remote_command, remote_command_for("'/srv'"));
}

#[test]
fn ac76_30_launch_moves_to_the_cwd_under_the_root() {
    // Open in Terminal(契約2・5): 右クリックしたフォルダが cwd。root の配下ならそこへ移る。
    let l = launch("ssh://alice@host:2222/srv/notes", "ssh://alice@host:2222/srv/notes/sub%20dir");
    assert_eq!(l.destination, "alice@host");
    assert_eq!(l.port, Some(2222));
    assert_eq!(l.remote_command, remote_command_for("'/srv/notes/sub dir'"));
    // 末尾のスラッシュは同じもの
    let l = launch("ssh://alice@host:2222/srv/notes/", "ssh://alice@host:2222/srv/notes/sub/");
    assert_eq!(l.remote_command, remote_command_for("'/srv/notes/sub'"));
}

#[test]
fn ac76_30_remote_command_decodes_then_quotes_the_path() {
    // パスはパーセント復号してからシングルクォートで囲む(契約6)。`'` は `'\''`・`$` は展開しない・日本語はそのまま。
    let l = launch("ssh://host/srv/it's", "ssh://host/srv/it's");
    assert_eq!(l.remote_command, remote_command_for(r"'/srv/it'\''s'"));
    let l = launch("ssh://host/srv/it%27s", "ssh://host/srv/it%27s");
    assert_eq!(l.remote_command, remote_command_for(r"'/srv/it'\''s'"), "%27 も ' として扱う");
    let l = launch("ssh://host/srv/%24HOME", "ssh://host/srv/%24HOME");
    assert_eq!(l.remote_command, remote_command_for("'/srv/$HOME'"));
    let l = launch("ssh://host/srv/%E3%83%A1%E3%83%A2", "ssh://host/srv/%E3%83%A1%E3%83%A2");
    assert_eq!(l.remote_command, remote_command_for("'/srv/メモ'"));
}

#[test]
fn ac76_30_shell_quote_values() {
    assert_eq!(shell_quote("it's"), r"'it'\''s'");
    assert_eq!(shell_quote("$HOME"), "'$HOME'", "展開しない");
    assert_eq!(shell_quote("メモ"), "'メモ'", "日本語はそのまま囲む");
    assert_eq!(shell_quote("/srv/my notes"), "'/srv/my notes'");
}

#[test]
fn ac76_30_shell_quote_round_trips_through_the_shell() {
    let samples = [
        "",
        "plain",
        "it's",
        "''",
        "$HOME",
        "${HOME}",
        "`date`",
        "$(echo pwned)",
        "a\"b",
        r"back\slash",
        "a b  c",
        "tab\there",
        "line\nbreak",
        "*?[a]",
        "-n",
        "~",
        "!event",
        "メモ ノート",
        "/srv/it's $HOME `x` メモ",
    ];
    for shell in shells() {
        for s in samples {
            let script = format!("printf '%s' {}", shell_quote(s));
            let out = run_shell(shell, &script, "/LOCAL/SHELL");
            assert_eq!(String::from_utf8(out).expect("utf-8"), s, "{shell}: shell_quote({s:?}) = {}", shell_quote(s));
        }
    }
}

// ---------------------------------------------------------------------------
// AC-76-30 ローカルのシェルへの引数列(契約6)— シェルに読ませて語の並びを見る
// ---------------------------------------------------------------------------

#[test]
fn ac76_30_shell_args_with_port() {
    let l = launch("ssh://alice@host:2222/srv/my%20notes", "ssh://alice@host:2222/srv/my%20notes");
    let args = ssh_shell_args(&l);
    for shell in shells() {
        assert_eq!(
            ssh_argv_as_parsed(&args, shell),
            vec![
                "-t".to_string(),
                "-p".to_string(),
                "2222".to_string(),
                "alice@host".to_string(),
                r#"cd -- '/srv/my notes' && exec "$SHELL" -l"#.to_string(),
            ],
            "{shell}: ssh gets -t -p 2222 <宛先> <リモートのコマンド 1 語>; $SHELL is not expanded locally"
        );
    }
}

#[test]
fn ac76_30_shell_args_without_port() {
    let l = launch("ssh://work/srv/it's", "ssh://work/srv/it's");
    let args = ssh_shell_args(&l);
    for shell in shells() {
        assert_eq!(
            ssh_argv_as_parsed(&args, shell),
            vec!["-t".to_string(), "work".to_string(), remote_command_for(r"'/srv/it'\''s'")],
            "{shell}: no -p without a port"
        );
    }
}

#[test]
fn ac76_30_remote_command_runs_in_that_folder() {
    // 接続先のシェルに見立てた手元の /bin/sh でリモートのコマンドを走らせ、そのフォルダへ移ってから $SHELL を exec することを見る。
    let base = temp_dir("vellis-req76e-");
    let dir = base.path().join("it's $HOME `date` メモ ノート");
    std::fs::create_dir(&dir).expect("mkdir");
    let dir = std::fs::canonicalize(&dir).expect("canonicalize");
    let script = base.path().join("fake-remote-shell");
    std::fs::write(&script, "#!/bin/sh\npwd -P\n").expect("write script");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).expect("chmod");
    }
    let uri = format!("ssh://alice@host:2222{}", percent_encode_path(dir.to_str().expect("utf-8 path")));
    let l = launch(&uri, &uri);
    let out = run_shell("/bin/sh", &l.remote_command, script.to_str().expect("utf-8 path"));
    assert_eq!(
        String::from_utf8(out).expect("utf-8").trim_end_matches('\n'),
        dir.to_str().unwrap(),
        "the remote command cds into the folder and runs $SHELL there: {:?}",
        l.remote_command
    );
}

// ---------------------------------------------------------------------------
// AC-76-30 起動列を作らない URI(契約6・16)
// ---------------------------------------------------------------------------

#[test]
fn ac76_30_rejects_destinations_that_look_like_options() {
    // 宛先が `-` で始まると ssh がオプションとして読む(`-oProxyCommand=…` で任意のコマンド)。起動列を作らない。
    for uri in ["ssh://-oProxyCommand=evil/srv", "ssh://-oProxyCommand=evil@host/srv", "ssh://-p/srv"] {
        assert!(ssh_terminal_launch(uri, uri).is_err(), "{uri} must be Err");
    }
}

#[test]
fn ac76_30_rejects_non_ssh_roots_and_foreign_cwds() {
    assert!(ssh_terminal_launch("file:///a/notes", "file:///a/notes").is_err(), "file:// の root は ssh で開かない");
    let root = "ssh://alice@host:2222/srv/notes";
    for cwd in [
        "ssh://alice@host:2222/srv/notes-other",
        "ssh://alice@host:2222/srv/notes/../x",
        "ssh://alice@host:2222/etc",
        "ssh://alice@other:2222/srv/notes",
        "ssh://bob@host:2222/srv/notes",
        "ssh://alice@host:22/srv/notes",
        "file:///srv/notes",
    ] {
        assert!(ssh_terminal_launch(root, cwd).is_err(), "cwd {cwd} must be Err under {root}");
    }
}

// ---------------------------------------------------------------------------
// AC-76-30(見直し後)ssh:// の root での作業ディレクトリの確かめ(契約5・16-4)
// ---------------------------------------------------------------------------

#[test]
fn ac76_30_validate_ssh_cwd_inside_root_is_ok() {
    let root = "ssh://alice@host:2222/srv/notes";
    assert_eq!(validate_terminal_cwd(root, root).unwrap(), PathBuf::from("/srv/notes"));
    assert_eq!(validate_terminal_cwd(root, "ssh://alice@host:2222/srv/notes/sub").unwrap(), PathBuf::from("/srv/notes/sub"));
    assert_eq!(validate_terminal_cwd(root, "ssh://alice@host:2222/srv/notes/sub/deeper").unwrap(), PathBuf::from("/srv/notes/sub/deeper"));
    assert_eq!(validate_terminal_cwd("ssh://work/srv", "ssh://work/srv/a").unwrap(), PathBuf::from("/srv/a"), "エイリアス・ポートなし");
    assert_eq!(validate_terminal_cwd("ssh://host/", "ssh://host/srv").unwrap(), PathBuf::from("/srv"), "root が / なら全部が配下");
}

#[test]
fn ac76_30_validate_ssh_cwd_trailing_slash_and_percent_encoding_are_the_same() {
    assert_eq!(validate_terminal_cwd("ssh://alice@host:2222/srv/notes/", "ssh://alice@host:2222/srv/notes").unwrap(), PathBuf::from("/srv/notes"));
    assert_eq!(validate_terminal_cwd("ssh://alice@host:2222/srv/notes", "ssh://alice@host:2222/srv/notes/").unwrap(), PathBuf::from("/srv/notes"));
    assert_eq!(
        validate_terminal_cwd("ssh://alice@host:2222/srv/my%20notes", "ssh://alice@host:2222/srv/my%20notes/sub").unwrap(),
        PathBuf::from("/srv/my notes/sub")
    );
    assert_eq!(
        validate_terminal_cwd("ssh://alice@host:2222/srv/my%20notes/", "ssh://alice@host:2222/srv/my notes/sub").unwrap(),
        PathBuf::from("/srv/my notes/sub"),
        "エンコードした root と生の cwd は同じもの"
    );
    assert_eq!(
        validate_terminal_cwd("ssh://host/srv/%E3%83%A1%E3%83%A2", "ssh://host/srv/%E3%83%A1%E3%83%A2/x").unwrap(),
        PathBuf::from("/srv/メモ/x"),
        "日本語のフォルダ名"
    );
}

#[test]
fn ac76_30_validate_ssh_cwd_outside_or_elsewhere_is_err() {
    let root = "ssh://alice@host:2222/srv/notes";
    for (cwd, why) in [
        ("ssh://alice@host:2222/srv/notes/../x", ".."),
        ("ssh://alice@host:2222/srv/notes/sub/../../x", "nested .."),
        ("ssh://alice@host:2222/srv/notes/%2E%2E/x", "encoded .."),
        ("ssh://alice@host:2222/srv/notes-other", "prefix trap"),
        ("ssh://alice@host:2222/srv/notes-other/sub", "prefix trap, deeper"),
        ("ssh://alice@host:2222/srv", "the parent of the root"),
        ("ssh://alice@host:2222/etc", "outside"),
        ("ssh://alice@other:2222/srv/notes", "another host"),
        ("ssh://bob@host:2222/srv/notes", "another user"),
        ("ssh://host:2222/srv/notes", "no user vs alice"),
        ("ssh://alice@host:22/srv/notes", "another port"),
        ("ssh://alice@host/srv/notes", "no port vs 2222"),
        ("file:///srv/notes", "a local folder under an ssh root"),
        ("/srv/notes", "not a URI"),
    ] {
        assert!(validate_terminal_cwd(root, cwd).is_err(), "{why}: {cwd} must be Err under {root}");
    }
    assert!(
        validate_terminal_cwd("ssh://host/srv/my%20notes", "ssh://host/srv/my%20notes-other").is_err(),
        "prefix trap after decoding"
    );
}

#[test]
fn ac76_30_validate_file_root_still_refuses_ssh_cwd() {
    // file:// の root の挙動は今のまま(AC-76-12)。scheme の食い違いはどちら向きも Err。
    assert!(validate_terminal_cwd("file:///srv/notes", "ssh://host/srv/notes").is_err());
    assert_eq!(validate_terminal_cwd("file:///a/notes", "file:///a/notes/sub").unwrap(), PathBuf::from("/a/notes/sub"));
}
