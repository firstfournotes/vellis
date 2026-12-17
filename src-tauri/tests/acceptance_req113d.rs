//! 要件113 ステージ1 の受け入れテスト — 仕上げ 2 回目の判断 29(3.2 より前の tmux)。
//! (docs/requirements/req-113.md「仕上げ 2 回目の指摘への判断」29。起動の側の契約1 そのものは acceptance_req113a.rs、判断 30 の
//! synchronize-panes は acceptance_req113b.rs の `ac113_3_nothing_is_sent_into_a_window_with_synchronize_panes_on`)
//!
//! `new-session -e` は tmux 3.2 から。3.2 より前の tmux に `-e VELLIS_CLAUDE_NAME=<名前>` を付けると new-session が失敗し、セッションが
//! 作れなくなる。3.2 より前では `-e` を付けず、今までどおり素の `claude` を打つ(名前は付かないが、セッションは今までどおり作れる)。
//!
//! 本物の tmux は使わない: 偽の tmux(`-V` に決めた版を答え、受けた引数を 1 回ずつ記録するだけの台本)を `TmuxClient` に渡し、
//! `create_session` が tmux に送った呼び出しを見る。由谷の tmux・本物の claude には触れない。
//!
//! ## 実装への契約(test-writer 2026-12-15。implementer はこれに従う)
//! `vellis_lib::tmux` に足す(純関数):
//! ```ignore
//! pub fn new_session_launch(name: &str, cwd: &Path, launch: TmuxLaunch, version_output: &str) -> (Vec<String>, Option<&'static str>);
//! ```
//! - 答え=(new-session の引数, 作ったあとそのシェルに打つ 1 行)。`version_output` は `tmux -V` の答え(`TmuxClient::version()` の値)
//! - `launch == Claude` かつ `tmux_takes_client_features(version_output)`(3.2 以上。今ある見方をそのまま使う)のとき:
//!   `(new_session_args_for(name, cwd, Claude), Claude.launch_line())` = `-e VELLIS_CLAUDE_NAME=<名前>` 付き・固定の
//!   `claude --name "$VELLIS_CLAUDE_NAME"`(判断 15 のまま)
//! - それ以外(3.2 より前・`tmux -V` を読めない・Shell・Codex): `(new_session_args(name, cwd), launch.command_line())`
//!   = `-e` 無し・Claude は素の `claude`・Codex は `codex`・Shell は打たない
//! - `tmux -V` を読めない(空・`tmux master`・形の違う答え)ときは `tmux_takes_client_features` の答え(false)に合わせ、3.2 より前と同じ
//!   (`-e` を付けない・素の `claude`)
//! - `TmuxClient::create_session(name, cwd, launch)` は形を変えず、`new_session_launch(name, cwd, launch, &<その client の tmux -V>)` の
//!   引数で new-session を送り、シェルを待ってから(今の `wait_for_output`)、行があれば `send_line_args(&id, <行>)` を打つ。
//!   `tmux -V` は**呼ぶたびにその client で読む**(`self.version()`。プロセス全体の static などに覚えない: 版の違う tmux を同じプロセスで
//!   使うことがある)。Shell・Codex のときは読まなくてよい。`new_session_args_for`・`launch_argv_after_create`・`launch_line`・
//!   `command_line`・`new_session_args` は今のまま(acceptance_req113a.rs が固定)
//!
//! ## 赤の源
//! `new_session_launch` が無いので、このファイルはコンパイルで赤。コンパイルが通った後の赤の理由: `create_session` が tmux の版を見ずに
//! いつも `-e VELLIS_CLAUDE_NAME=<名前>` を付け、`claude --name "$VELLIS_CLAUDE_NAME"` を打つ(3.1c・3.0a・2.9・読めない版でも)。
//! 3.2 以上の側(`-e` と固定の行)と、Shell・Codex が今のままであることは、今の振る舞いで緑(守り)。
//!
//! ## 判断の記録(test-writer 2026-12-15)
//! - `tmux -V` を読めないときは「3.2 より前と同じ」(`-e` 無し・素の `claude`)にした。理由: 判断 29 が「今ある tmux_takes_client_features
//!   と同じ見方」としており、その関数は読めない答えを false にする。読めない tmux に `-e` を付けて new-session ごと失敗するより、名前が
//!   付かないだけで今までどおりセッションが作れる側に倒す(`tmux master` のような版の名前の無い作りは名前が付かないが、まれ)
//! - 純関数の境界は「版の答えを受けて、new-session の引数と打つ行の 2 つを返す」1 つにした。版の見方(3.2)と、`-e` と行の組を
//!   1 か所で決め、`-e` だけ付いて行が素の `claude`(またはその逆)になる組み違いを作れなくするため
//! - 偽の tmux は socket を付けない client(`TmuxClient::new(<台本>, None)`)で使う。台本は受けた引数を記録して、`-V` に決めた版、
//!   `new-session` に `$7`、`capture-pane` に `$ ` を答える(シェルの待ちがすぐ終わるように)。ほかは何も出さずに 0

use std::path::{Path, PathBuf};

use vellis_lib::tmux::{
    new_session_args, new_session_args_for, new_session_launch, send_line_args, tmux_takes_client_features, TmuxClient, TmuxLaunch,
};

const NEW_ID: &str = "$7";
const CLAUDE_LINE: &str = "claude --name \"$VELLIS_CLAUDE_NAME\"";

fn s(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| s.to_string()).collect()
}

fn sh_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}

fn write_script(path: &Path, body: &str) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::write(path, body).expect("write script");
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).expect("chmod 755");
}

/// 偽の tmux。`version`: `Some(<-V の答え>)`・`None` = `-V` に何も答えず 1 で終わる(読めない)。
struct FakeTmux {
    client: TmuxClient,
    log: PathBuf,
    _dir: tempfile::TempDir,
}

impl FakeTmux {
    fn new(version: Option<&str>) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().canonicalize().unwrap();
        let log = base.join("tmux-argv.log");
        let script = base.join("tmux");
        let answer_v = match version {
            Some(v) => format!("printf '%s\\n' {}; exit 0", sh_quote(v)),
            None => "exit 1".to_string(),
        };
        write_script(
            &script,
            &format!(
                "#!/bin/sh\n{{ for a in \"$@\"; do printf '%s\\037' \"$a\"; done; printf '\\036'; }} >> {log}\n\
                 [ \"$1\" = \"-u\" ] && shift\n\
                 case \"$1\" in\n  -V) {answer_v} ;;\n  new-session) printf '%s\\n' {id} ;;\n  capture-pane) printf '%s\\n' '$ ' ;;\nesac\nexit 0\n",
                log = sh_quote(&log.to_string_lossy()),
                id = sh_quote(NEW_ID),
            ),
        );
        Self { client: TmuxClient::new(script, None), log, _dir: dir }
    }

    /// 偽の tmux が受けた呼び出し(先頭の `-u` は外す)。
    fn calls(&self) -> Vec<Vec<String>> {
        let text = std::fs::read_to_string(&self.log).unwrap_or_default();
        text.split('\u{1e}')
            .filter(|rec| !rec.is_empty())
            .map(|rec| {
                let mut argv: Vec<String> = rec.split('\u{1f}').filter(|a| !a.is_empty()).map(str::to_string).collect();
                if argv.first().map(String::as_str) == Some("-u") {
                    argv.remove(0);
                }
                argv
            })
            .collect()
    }

    fn new_sessions(&self) -> Vec<Vec<String>> {
        self.calls().into_iter().filter(|c| c.first().map(String::as_str) == Some("new-session")).collect()
    }

    fn send_keys(&self) -> Vec<Vec<String>> {
        self.calls().into_iter().filter(|c| c.first().map(String::as_str) == Some("send-keys")).collect()
    }
}

/// `create_session(name, cwd, launch)` を偽の tmux(版= `version`)で 1 回。(new-session の呼び出し, send-keys の呼び出し)。
fn create_with(version: Option<&str>, name: &str, cwd: &Path, launch: TmuxLaunch) -> (Vec<Vec<String>>, Vec<Vec<String>>) {
    let tmux = FakeTmux::new(version);
    let id = tmux.client.create_session(name, cwd, launch).unwrap_or_else(|e| panic!("{version:?} {launch:?}: {e}"));
    assert_eq!(id, NEW_ID, "{version:?} {launch:?}: the id tmux answered");
    (tmux.new_sessions(), tmux.send_keys())
}

const OLD_VERSIONS: [&str; 5] = ["tmux 3.1c", "tmux 3.1", "tmux 3.0a", "tmux 2.9", "tmux 2.6"];
const NEW_VERSIONS: [&str; 6] = ["tmux 3.2", "tmux 3.2a", "tmux 3.3a", "tmux 3.8a", "tmux next-3.6", "tmux 4.0"];
/// 読めない `tmux -V` の答え(`None` = 何も答えず失敗)。
const UNREADABLE: [Option<&str>; 4] = [None, Some(""), Some("tmux master"), Some("something else")];

// ---------------------------------------------------------------------------
// 判断 29 純関数(new_session_launch)
// ---------------------------------------------------------------------------

#[test]
fn ac113_1_new_session_launch_adds_dash_e_and_the_named_line_only_from_tmux_3_2() {
    let cwd = Path::new("/Users/me/work/proj");
    for version in OLD_VERSIONS {
        assert_eq!(
            new_session_launch("vellis-2", cwd, TmuxLaunch::Claude, version),
            (new_session_args("vellis-2", cwd), Some("claude")),
            "{version}: no -e, the bare `claude`"
        );
    }
    for version in UNREADABLE.iter().map(|v| v.unwrap_or("")) {
        assert_eq!(
            new_session_launch("vellis-2", cwd, TmuxLaunch::Claude, version),
            (new_session_args("vellis-2", cwd), Some("claude")),
            "{version:?} cannot be read: as before 3.2"
        );
    }
    for version in NEW_VERSIONS {
        assert_eq!(
            new_session_launch("vellis-2", cwd, TmuxLaunch::Claude, version),
            (new_session_args_for("vellis-2", cwd, TmuxLaunch::Claude), Some(CLAUDE_LINE)),
            "{version}: -e VELLIS_CLAUDE_NAME=<name> and the fixed line"
        );
    }
    // 名前は 1 つの引数のまま(判断 15)。始めのフォルダの `#` は `##`(Issue #1045)。
    let odd = Path::new("/Users/me/a#{pid}");
    assert_eq!(
        new_session_launch("it's;$(x)", odd, TmuxLaunch::Claude, "tmux 3.8a").0,
        s(&["new-session", "-d", "-P", "-F", "#{session_id}", "-e", "VELLIS_CLAUDE_NAME=it's;$(x)", "-s", "it's;$(x)", "-c", "/Users/me/a##{pid}"])
    );
    assert_eq!(
        new_session_launch("it's;$(x)", odd, TmuxLaunch::Claude, "tmux 3.1c").0,
        s(&["new-session", "-d", "-P", "-F", "#{session_id}", "-s", "it's;$(x)", "-c", "/Users/me/a##{pid}"])
    );
}

#[test]
fn ac113_1_new_session_launch_follows_tmux_takes_client_features() {
    // 判断 29: 「3.2 から」の見方は tmux_takes_client_features と同じ(別の見方を作らない)。
    let cwd = Path::new("/p");
    let answers = OLD_VERSIONS.iter().chain(NEW_VERSIONS.iter()).copied().chain(["", "tmux master", "tmux 3", "tmux 3.x", "tmux next-3.1", "tmux 10.0"]);
    for version in answers {
        let (args, line) = new_session_launch("n", cwd, TmuxLaunch::Claude, version);
        let named = args.iter().any(|a| a == "-e");
        assert_eq!(named, tmux_takes_client_features(version), "{version:?}: {args:?}");
        assert_eq!(line, Some(if named { CLAUDE_LINE } else { "claude" }), "{version:?}: -e and the named line go together");
    }
}

#[test]
fn ac113_6_new_session_launch_leaves_the_shell_and_codex_as_they_are() {
    let cwd = Path::new("/Users/me/work/proj");
    for version in OLD_VERSIONS.iter().chain(NEW_VERSIONS.iter()).copied().chain([""]) {
        assert_eq!(new_session_launch("w", cwd, TmuxLaunch::Codex, version), (new_session_args("w", cwd), Some("codex")), "{version:?}");
        assert_eq!(new_session_launch("w", cwd, TmuxLaunch::Shell, version), (new_session_args("w", cwd), None), "{version:?}");
    }
}

// ---------------------------------------------------------------------------
// 判断 29 create_session(偽の tmux)
// ---------------------------------------------------------------------------

#[test]
fn ac113_1_before_tmux_3_2_claude_is_started_bare_without_dash_e() {
    let cwd = Path::new("/Users/me/work/proj");
    for version in OLD_VERSIONS {
        assert!(!tmux_takes_client_features(version), "test setup: {version} is before 3.2");
        let (new_sessions, send_keys) = create_with(Some(version), "vellis-2", cwd, TmuxLaunch::Claude);
        assert_eq!(new_sessions, vec![new_session_args("vellis-2", cwd)], "{version}: new-session without -e (3.2 より前の tmux は -e を知らない)");
        assert!(
            new_sessions.iter().flatten().all(|a| !a.contains("VELLIS_CLAUDE_NAME")),
            "{version}: no VELLIS_CLAUDE_NAME is given to tmux: {new_sessions:?}"
        );
        assert_eq!(send_keys, send_line_args(NEW_ID, "claude"), "{version}: the bare `claude` is typed, as before 要件113");
    }
}

#[test]
fn ac113_1_when_tmux_v_cannot_be_read_claude_is_started_bare_without_dash_e() {
    // `tmux -V` を読めない(失敗・空・版の数の無い答え)ときは tmux_takes_client_features と同じに false = 3.2 より前と同じ。
    let cwd = Path::new("/Users/me/work/proj");
    for version in UNREADABLE {
        if let Some(v) = version {
            assert!(!tmux_takes_client_features(v), "test setup: {v:?} cannot be read");
        }
        let (new_sessions, send_keys) = create_with(version, "vellis-2", cwd, TmuxLaunch::Claude);
        assert_eq!(new_sessions, vec![new_session_args("vellis-2", cwd)], "{version:?}: new-session without -e");
        assert_eq!(send_keys, send_line_args(NEW_ID, "claude"), "{version:?}: the bare `claude`");
    }
}

#[test]
fn ac113_1_from_tmux_3_2_claude_gets_its_name_through_dash_e_as_before() {
    // 守り(今の振る舞い。判断 15): 3.2 以上は `-e VELLIS_CLAUDE_NAME=<名前>` と固定の行。
    let cwd = Path::new("/Users/me/work/proj");
    for version in NEW_VERSIONS {
        assert!(tmux_takes_client_features(version), "test setup: {version} is 3.2 or later");
        let (new_sessions, send_keys) = create_with(Some(version), "vellis-2", cwd, TmuxLaunch::Claude);
        assert_eq!(new_sessions, vec![new_session_args_for("vellis-2", cwd, TmuxLaunch::Claude)], "{version}: new-session with -e");
        assert!(new_sessions[0].contains(&"VELLIS_CLAUDE_NAME=vellis-2".to_string()), "{version}: {new_sessions:?}");
        assert_eq!(send_keys, send_line_args(NEW_ID, CLAUDE_LINE), "{version}: the fixed line");
    }
}

#[test]
fn ac113_6_the_shell_and_codex_are_started_as_before_whatever_the_tmux_version() {
    // 守り(契約4): Shell・Codex は版によらず今のまま(`-e` 無し・Codex は `codex`・Shell は何も打たない)。
    let cwd = Path::new("/Users/me/work/proj");
    let versions: Vec<Option<&str>> = OLD_VERSIONS.iter().chain(NEW_VERSIONS.iter()).map(|v| Some(*v)).chain([None]).collect();
    for version in versions {
        let (new_sessions, send_keys) = create_with(version, "w", cwd, TmuxLaunch::Codex);
        assert_eq!(new_sessions, vec![new_session_args("w", cwd)], "{version:?} Codex");
        assert_eq!(send_keys, send_line_args(NEW_ID, "codex"), "{version:?} Codex");
        let (new_sessions, send_keys) = create_with(version, "w", cwd, TmuxLaunch::Shell);
        assert_eq!(new_sessions, vec![new_session_args("w", cwd)], "{version:?} Shell");
        assert_eq!(send_keys, Vec::<Vec<String>>::new(), "{version:?} Shell: nothing typed");
    }
}

#[test]
fn ac113_1_the_version_is_read_from_the_client_each_time() {
    // 版はその client の `tmux -V` から呼ぶたびに読む(プロセス全体で覚えない)。同じプロセスで 3.8a → 3.1c → 3.8a の順に作る。
    let cwd = Path::new("/Users/me/work/proj");
    for (version, with_e) in [("tmux 3.8a", true), ("tmux 3.1c", false), ("tmux 3.8a", true), ("tmux 3.0a", false)] {
        let (new_sessions, send_keys) = create_with(Some(version), "n", cwd, TmuxLaunch::Claude);
        let expected = if with_e { new_session_args_for("n", cwd, TmuxLaunch::Claude) } else { new_session_args("n", cwd) };
        assert_eq!(new_sessions, vec![expected], "{version}");
        assert_eq!(send_keys, send_line_args(NEW_ID, if with_e { CLAUDE_LINE } else { "claude" }), "{version}");
    }
}

#[test]
fn ac113_1_the_fake_tmux_records_calls() {
    // 試験の道具の確かめ(赤の理由が道具でないこと): 偽の tmux に送った呼び出しが記録され、`-u` が外れる。
    let tmux = FakeTmux::new(Some("tmux 3.1c"));
    assert_eq!(tmux.client.version(), "tmux 3.1c");
    let _ = tmux.client.create_session("x", Path::new("/tmp"), TmuxLaunch::Shell).expect("new-session");
    let calls = tmux.calls();
    assert!(calls.contains(&s(&["-V"])), "{calls:?}");
    assert_eq!(tmux.new_sessions(), vec![new_session_args("x", Path::new("/tmp"))], "{calls:?}");
}
