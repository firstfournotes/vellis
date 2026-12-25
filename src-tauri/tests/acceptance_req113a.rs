//! 要件113(セッションの名前を、中で動く Claude Code のセッションの名前にも付ける)ステージ1(手元の窓)の受け入れテスト — 起動の側
//! (docs/requirements/req-113.md 契約1・2・4・AC-113-1・2・6)。名前を変えたときの追従(契約3・5・6・AC-113-3・4)は
//! acceptance_req113b.rs、Agents の窓・パネルの出し方(契約7・AC-113-5)は src/lib/agents/agent-panel.req113.acceptance.test.ts と
//! src/components/agents/AgentsWindowView.req113.wiring.test.ts・src/components/AgentSessionsPanel.req113.wiring.test.ts。
//!
//! 実際の tmux は**試験用のソケット**(`tmux -L req113a-<pid>-<名前> -f /dev/null`)だけで動かし、Drop で `kill-server` する。由谷の既定の
//! tmux サーバー・本物の claude・codex・`~/.claude` には触れない(ペインのシェルは PATH=偽の bin:/usr/bin:/bin の偽のシェルで、
//! `claude`・`codex` は「自分の pid・フォルダ・受けた引数を 1 行ずつ `runs/` の新しいファイルに書き、`❯ ` を出して行を読む」だけの台本)。
//!
//! ## 実装への契約(test-writer 2026-12-14。implementer はこれに従う)
//!
//! ### 契約1 起動の語(`tmux`)— 仕上げ 1 回目の判断 15 で改めた(2026-12-14)
//! 名前をシェルの解釈に通さない。名前は tmux のセッションを作るときに環境に入れ、打つ行は名前の文字を含まない固定の 1 行にする。
//! - `pub const CLAUDE_NAME_ENV: &str = "VELLIS_CLAUDE_NAME";`(`vellis_lib::tmux`)
//! - `impl TmuxLaunch { pub fn launch_line(self) -> Option<&'static str> }`: 新しい**手元の**セッションのシェルに打つ 1 行(固定)。
//!   `Shell` → `None`・`Claude` → `claude --name "$VELLIS_CLAUDE_NAME"`(二重引用の中の変数。sh・bash・zsh・fish で同じに 1 語になり、
//!   値はもう一度解釈されない)・`Codex` → `codex`(契約4: 名前を付けない)
//! - `pub fn launch_argv_after_create(id: &str, launch: TmuxLaunch) -> Vec<Vec<String>>`(名前の引数をやめて 2 つに戻す)
//!   = `launch_line()` を `send_line_args(id, …)` で(Shell は空)
//! - `pub fn new_session_args_for(name: &str, cwd: &Path, launch: TmuxLaunch) -> Vec<String>`(新しい): `Claude` のときだけ
//!   `["new-session", "-d", "-P", "-F", "#{session_id}", "-e", "VELLIS_CLAUDE_NAME=<name>", "-s", <name>, "-c", <cwd>]`
//!   (`-e` は `-s` の前)。`Shell`・`Codex` は `new_session_args(name, cwd)` と同じ(`-e` を付けない)
//! - `TmuxClient::create_session(name, cwd, launch)` は形を変えず、`new_session_args_for(name, cwd, launch)` で作り、
//!   `launch_argv_after_create(&id, launch)` を打つ。`new_session_args(name, cwd)`・`TmuxClient::new_session(name, cwd)` は今のまま
//!   (要件95 の ac95_7 が固定。Background に付く道はシェルで作って `claude attach <id>` を打つので `-e` は付かない)
//! - (仕上げ 2 回目の判断 29 で足した。2026-12-15)上の `-e` と固定の行は tmux 3.2 以上のとき。3.2 より前・`tmux -V` を読めないときの
//!   `create_session` は `-e` を付けず素の `claude` を打つ。契約とテストは acceptance_req113d.rs(`new_session_launch`)。このファイルの
//!   本物の tmux(3.2 以上)のテストは今のまま
//! - `TmuxLaunch::command_line(self) -> Option<&'static str>` は今のまま(素の語 `claude`・`codex`。リモートの
//!   `remote_new_session_command` はステージ2 まで今のまま `claude` を起動する。このファイルの `ac113_1_the_remote_…` で固定)
//! - 要件95 の ▾(`tmux_new_session`)・要件102 の「+」(`create_agent_session`)は、どちらも `sanitize_tmux_session_name` を通った名前で
//!   `create_session` を呼ぶので、`--name` に届く名前はそのまま tmux のセッション名と同じ文字列になる
//!
//! ### 契約2 Background に tmux で付くときの名前(`agent_panel::attach_background_in_tmux`)
//! - 形は変えない。名前= `sessions` のうち `id` の Background のセッションの `name`(`claude agents --json` の name)を
//!   `default_tmux_session_name(<その name>, <今ある tmux のセッション名>)` に通したもの(`sanitize_tmux_session_name` で直し、同じ名前があれば
//!   `-2`・`-3`…)。`name` が無い・直したら空になる(`sanitize_tmux_session_name` が `None`)ときだけ、今の既定の名前
//!   (`default_tmux_session_name(<root のフォルダ名>, …)`)。シェルに打つのは今のまま `claude attach <id>`(`--name` は付けない)
//! - (仕上げ 1 回目の判断 18 で足した)Background の名前の `;`・`\`・`#` は、`default_tmux_session_name` に通す**前に** `-` にする
//!   (`name.replace([';', '\\', '#'], "-")`)。この置き換えは Background の名前から作る道だけ(`sanitize_tmux_session_name` は変えない。
//!   要件95 の名前の `;`・`\` は Issue #1050 で別に直す。`#` は Issue #1045 で sanitize がすでに `-` にしている)。そのあとは今の
//!   `default_tmux_session_name` のまま(両端の `-` を取る・直したら空なら root のフォルダ名・重なりは `-2`…)。例: `fix;` → `fix`・
//!   `a\b` → `a-b`・`#{pid}` → `{pid}`・`;` だけ → root のフォルダ名。作った tmux のセッションは名前で引ける(`session_id_by_name`)
//! - `BackgroundTmuxAttaches::attach` の答えも同じ名前(中で `attach_background_in_tmux` を使うので変えなくてよい)
//!
//! ## 赤の源
//! `TmuxLaunch::launch_line` が無く、`launch_argv_after_create` が名前を受けないので、このファイルはコンパイルで赤(全テストが巻き込まれる)。
//! コンパイルが通った後の赤の理由: `create_session`・`create_agent_session` で起動した偽の claude の引数が空(`--name <名前>` が無い)・
//! Background に付くときの名前が root のフォルダ名(`product-vellis`)で、Background の名前(`nightly` など)でない。
//! 今のまま緑のもの(変えないことの守り): Codex の引数が空・リモートの起動の語が `claude`・名前の無い Background の既定の名前。
//!
//! 仕上げ 1 回目の判断 15・18 で足した赤(2026-12-14): `launch_line()`・`launch_argv_after_create` の 2 引数・`new_session_args_for`・
//! `CLAUDE_NAME_ENV` が無いのでコンパイルで赤。通った後の赤の理由: 打つ行に名前の文字が入っている(一重引用)・new-session に
//! `-e VELLIS_CLAUDE_NAME=<名前>` が無い(セッションの環境に名前が無い)・Background の名前の `;`・`\`・`#` がそのまま tmux に渡る
//! (`fix;` で new-session が失敗・`a\b` が名前で引けない)。本物の sh・bash・zsh で名前が 1 語で届くことは、今の一重引用でも緑
//! (守り。fish が入っていれば fish でも見る)。その上で、セッションの環境に名前が無い・打った行が固定の行でない、が赤の理由。
//!
//! ## 判断の記録(test-writer 2026-12-14)
//! - `command_line` は素の語のまま残し、名前付きの 1 行は新しい `launch_line` にした。理由=リモート(ステージ2)が `command_line` を
//!   一重引用して送っており、ステージ1 でリモートを変えないため。ステージ2 では `remote_new_session_command` を `launch_line` に寄せ、
//!   `ac113_1_the_remote_window_still_starts_the_bare_claude_until_stage_2` を書き換える(区分=仕様の変更に合わせる)
//!   → ステージ2(2026-12-23)で `ac113_7_the_remote_window_starts_claude_with_the_same_fixed_line` に書き換えた。リモートの頭の値の行は
//!   `command_line` の語のままで、名前付きにするのは固定の本体(接続先の tmux の版で分ける。acceptance_req113s2a.rs)
//! - (仕上げ 1 回目の判断 15 で改めた)「一重引用で包む」をやめ、打つ行は固定の `claude --name "$VELLIS_CLAUDE_NAME"`・名前は
//!   new-session の `-e` で環境に入れる、を固定した。前の期待(`launch_line(name)` = `claude --name <shell_quote(name)>`)は書き換えた
//! - (test-writer・仕上げ 1 回目)`-e` は Claude Code のときだけ付け、Shell・Codex には付けない(今のままを固定)。理由: Codex には
//!   名前を渡す口が無く(契約4)、要らない環境を足さない。`new_session_args` の形を固定している要件95 のテスト(ac95_7)も変えずに済む
//! - (test-writer・仕上げ 1 回目)本物のシェルでの確かめは sh(/bin/sh)・bash(/bin/bash)・zsh(/bin/zsh)。fish はこの Mac にも CI の
//!   ランナーにも入っていない(2026-12-14 `which fish` で無し)ので、入っていれば回し、無ければ何もせずに通る形にした
//!   (`ac113_1_…_fish_when_installed`)。fish でも `"$VAR"` は 1 語で、値はもう一度解釈されない(fish の文書の Variable expansion)
//! - `claude agents --json` の `name` が tmux の名前と同じになることは、本物の claude を動かさず、偽の claude が `--name <tmux の名前>` を
//!   1 語として受けたことで見る(周回0 で `claude -n <名前>` が `name` にそのまま出ることを実機で確かめた)
//! - (test-writer・仕上げ 1 回目)本物のシェルで送る名前は、要件95 の直し方で変わらないもの(空白・`.`・`:`・`#` を含まない)にした。
//!   最後が `;` の名前は使わない: tmux は引数の最後の `;` を区切りとして読み、`-e VELLIS_CLAUDE_NAME=x;` も `-s x;` と同じに失敗する
//!   (2026-12-15 tmux 3.8a で確かめた。今の `-s x;` の失敗= Issue #1050 と同じ不具合で、判断 15 で増えも減りもしない。#1050 で直す)。
//!   tmux は `-e` の値の `#`・`\` を書式として読まない(同じ日に確かめた: `x#{pid}y`・`a\b` がそのまま環境に入る)
//! - (test-writer・仕上げ 1 回目)判断 18 の例は、今の `sanitize_tmux_session_name` が両端の `-` を取り `#` を `-` にすることに合わせた
//!   (`fix;` → `fix`。`fix-` ではない)
//! - Background の名前が日本語のときはそのまま tmux の名前にする(要件95 の直し方は `:` `.` 空白・制御文字だけを替える)。長さは固定しない

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use vellis_lib::agent_panel::{attach_background_in_tmux, create_agent_session, AgentLaunchKind, BackgroundTmuxAttaches};
use vellis_lib::agents::claude_cli::{BackgroundState, ClaudeSession, SessionKind};
use vellis_lib::tmux::remote::remote_new_session_command;
use vellis_lib::tmux::{
    default_tmux_session_name, launch_argv_after_create, new_session_args, new_session_args_for, sanitize_tmux_session_name, send_line_args,
    tmux_clean_env, TmuxClient, TmuxLaunch, CLAUDE_NAME_ENV, TMUX_FALLBACK_PATHS,
};

const WAIT: Duration = Duration::from_secs(10);

const X_PID: i32 = 311;
const X_ID: &str = "029608b3";
const Y_PID: i32 = 321;
const Y_ID: &str = "7c1d22aa";
const C_PID: i32 = 331;
const C_ID: &str = "a1b2c3d4";

// ---------------------------------------------------------------------------
// helpers(試験用の tmux と偽の claude・codex)
// ---------------------------------------------------------------------------

fn tmux_path() -> PathBuf {
    TMUX_FALLBACK_PATHS
        .iter()
        .map(PathBuf::from)
        .find(|p| p.is_file())
        .expect("tmux is installed at /opt/homebrew/bin/tmux or /usr/local/bin/tmux on this Mac and the CI runner")
}

fn s(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| s.to_string()).collect()
}

fn wait_until(timeout: Duration, mut cond: impl FnMut() -> bool) -> bool {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if cond() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    cond()
}

fn sh_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}

fn write_script(path: &Path, body: &str) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::write(path, body).expect("write script");
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).expect("chmod 755");
}

/// 偽のエージェント(`claude`・`codex`): pid・フォルダ・受けた引数を `runs/<prog>.XXXXXX` に 1 行ずつ書き、Claude Code に似た画面
/// (前の発言の `❯` の行と罫線、最後に入力の欄の `❯ `)を出して、打たれた行を `<同じファイル>.got` に足していく。
fn fake_agent_script(runs: &Path, prog: &str) -> String {
    let template = sh_quote(&runs.join(format!("{prog}.XXXXXX")).to_string_lossy());
    format!(
        "#!/bin/sh\nf=$(/usr/bin/mktemp {template}) || exit 1\nprintf '%s\\n' \"$$\" \"$PWD\" \"$@\" > \"$f\"\n\
         printf '%s\\n' '\u{276f} earlier question' '  an earlier answer' '\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}'\n\
         while :; do\n  printf '\u{276f} '\n  IFS= read -r line || exec /bin/sleep 600\n  printf '%s\\n' \"$line\" >> \"$f.got\"\ndone\n"
    )
}

/// ペインのシェル(tmux の default-shell)の台本: 由谷の環境を持ち込まない(`env -i`)。PATH は偽の bin が先・HOME と ZDOTDIR は試験用の
/// フォルダ。`VELLIS_CLAUDE_NAME` はセッションの環境にある時だけ、そのまま 1 語で渡す(無い時は渡さない)。`interactive` は対話のシェルの起動。
fn fake_shell_script(base: &Path, interactive: &str) -> String {
    let path = sh_quote(&format!("{}:/usr/bin:/bin", base.join("bin").display()));
    let home_q = sh_quote(&base.join("home").to_string_lossy());
    let env = format!(
        "/usr/bin/env -i PATH={path} HOME={home_q} ZDOTDIR={home_q} LANG=en_US.UTF-8 TERM=\"${{TERM:-xterm-256color}}\" \
         ${{{CLAUDE_NAME_ENV}+\"{CLAUDE_NAME_ENV}=${CLAUDE_NAME_ENV}\"}}"
    );
    format!("#!/bin/sh\nif [ \"$1\" = \"-c\" ]; then exec {env} /bin/sh -c \"$2\"; fi\nexec {env} {interactive}\n")
}

/// 偽のエージェントが動いた 1 回。
#[derive(Clone, Debug, PartialEq, Eq)]
struct Run {
    prog: String,
    pid: i32,
    cwd: String,
    args: Vec<String>,
}

/// 試験用のサーバー(`-L req113a-<pid>-<名前> -f /dev/null`)。Drop で kill-server と自分のソケットのファイルの削除(既定のサーバーには触れない)。
struct FakeTmux {
    client: TmuxClient,
    socket: String,
    dir: tempfile::TempDir,
}

impl FakeTmux {
    fn start(name: &str) -> Self {
        Self::start_with_shell(name, "PS1='$ ' /bin/sh -i")
    }

    /// ペインのシェルを `interactive`(対話のシェルの起動の語)にしたサーバー。
    fn start_with_shell(name: &str, interactive: &str) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().canonicalize().unwrap();
        let (bin, runs, home) = (base.join("bin"), base.join("runs"), base.join("home"));
        for d in [&bin, &runs, &home] {
            std::fs::create_dir_all(d).unwrap();
        }
        for prog in ["claude", "codex"] {
            write_script(&bin.join(prog), &fake_agent_script(&runs, prog));
        }
        // LANG: 日本語の名前を打つため(C のロケールのシェルは多バイトの入力を崩す)。
        // 仕上げ 1 回目の判断 15: new-session の `-e` で入る VELLIS_CLAUDE_NAME は、ある時だけそのまま渡す(`env -i` で消さない)。
        let shell = base.join("fake-shell");
        write_script(&shell, &fake_shell_script(&base, interactive));
        let socket = format!("req113a-{}-{}", std::process::id(), name);
        let client = TmuxClient::new(tmux_path(), Some(socket.clone()));
        let me = Self { client, socket, dir };
        let shell_s = shell.to_string_lossy().into_owned();
        me.raw(&["start-server", ";", "set-option", "-g", "default-shell", &shell_s, ";", "new-session", "-d", "-s", "boot"]);
        me
    }

    fn base(&self) -> PathBuf {
        self.dir.path().canonicalize().unwrap()
    }

    /// root にするフォルダ(試験用の一時のフォルダの下)。
    fn root(&self, folder: &str) -> PathBuf {
        let root = self.base().join(folder);
        std::fs::create_dir_all(&root).unwrap();
        root
    }

    /// このサーバーにだけ tmux を直に送る(試験の用意と観察だけに使う)。
    fn raw(&self, args: &[&str]) -> String {
        let out = Command::new(tmux_path())
            .arg("-u")
            .args(["-L", self.socket.as_str(), "-f", "/dev/null"])
            .args(args)
            .env_clear()
            .envs(tmux_clean_env())
            .stdin(Stdio::null())
            .output()
            .expect("run tmux");
        assert!(out.status.success(), "tmux {args:?}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    /// 偽のエージェントが動いた回(書き終わっていない回は入れない)。pid の順。
    fn runs(&self) -> Vec<Run> {
        let Ok(entries) = std::fs::read_dir(self.base().join("runs")) else { return Vec::new() };
        let mut runs: Vec<Run> = entries
            .flatten()
            .filter_map(|entry| {
                let file = entry.file_name().to_string_lossy().into_owned();
                let (prog, rest) = file.split_once('.')?;
                if rest.contains('.') {
                    return None; // `<run>.got`
                }
                let text = std::fs::read_to_string(entry.path()).ok()?;
                let mut lines = text.lines().map(str::to_string);
                let pid = lines.next()?.parse().ok()?;
                let cwd = lines.next()?;
                Some(Run { prog: prog.to_string(), pid, cwd, args: lines.collect() })
            })
            .collect();
        runs.sort_by_key(|r| r.pid);
        runs
    }

    fn runs_of(&self, prog: &str) -> Vec<Run> {
        self.runs().into_iter().filter(|r| r.prog == prog).collect()
    }

    /// セッションの環境(`show-environment -t <id>` の行。無いときは空)。
    fn session_env(&self, id: &str) -> Vec<String> {
        let out = Command::new(tmux_path())
            .arg("-u")
            .args(["-L", self.socket.as_str(), "-f", "/dev/null", "show-environment", "-t", id])
            .env_clear()
            .envs(tmux_clean_env())
            .stdin(Stdio::null())
            .output()
            .expect("run tmux");
        String::from_utf8_lossy(&out.stdout).lines().map(str::to_string).collect()
    }

    /// ペインに出た行の全部(履歴も)。
    fn history(&self, id: &str) -> String {
        self.raw(&["capture-pane", "-p", "-J", "-S", "-", "-t", id])
    }

    fn session_names(&self) -> BTreeSet<String> {
        self.client.list_sessions().expect("list-sessions").into_iter().map(|s| s.name).collect()
    }
}

impl Drop for FakeTmux {
    fn drop(&mut self) {
        let _ = self.client.kill_server();
        assert!(self.socket.starts_with("req113a-") && self.socket != "default");
        let uid = unsafe { libc::getuid() };
        let base = std::env::var_os("TMUX_TMPDIR").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/tmp"));
        let _ = std::fs::remove_file(base.join(format!("tmux-{uid}")).join(&self.socket));
        if let Ok(private) = Path::new("/private/tmp").join(format!("tmux-{uid}")).join(&self.socket).canonicalize() {
            let _ = std::fs::remove_file(private);
        }
    }
}

/// `claude agents --json` の Background のセッション 1 つ(名前は `name`)。
fn listed(pid: i32, id: &str, name: Option<&str>, cwd: &Path) -> ClaudeSession {
    ClaudeSession {
        id: Some(id.to_string()),
        session_id: Some(format!("{id}-0000-4000-8000-000000000000")),
        pid: Some(pid),
        cwd: Some(cwd.to_string_lossy().into_owned()),
        kind: Some(SessionKind::Background),
        name: name.map(str::to_string),
        state: Some(BackgroundState::Done),
        ..Default::default()
    }
}

// ---------------------------------------------------------------------------
// AC-113-1 契約1 起動の語(純関数)
// ---------------------------------------------------------------------------

#[test]
fn ac113_1_the_claude_launch_line_is_fixed_and_takes_the_name_from_the_environment() {
    // 仕上げ 1 回目の判断 15(仕様の変更に合わせて書き換えた。前= `launch_line(name)` が `claude --name <shell_quote(name)>`)。
    // 打つ行に名前の文字は入らない: 名前は new-session の `-e` でセッションの環境に入り、シェルは変数を 1 語として渡すだけ。
    assert_eq!(CLAUDE_NAME_ENV, "VELLIS_CLAUDE_NAME");
    assert_eq!(TmuxLaunch::Claude.launch_line(), Some("claude --name \"$VELLIS_CLAUDE_NAME\""));
    assert_eq!(TmuxLaunch::Claude.launch_line(), Some(format!("claude --name \"${CLAUDE_NAME_ENV}\"").as_str()), "the same variable as the -e");
}

#[test]
fn ac113_1_the_line_typed_after_new_session_is_the_fixed_claude_line_and_enter() {
    // 仕上げ 1 回目の判断 15(仕様の変更に合わせて書き換えた。前= `launch_argv_after_create(id, Claude, name)` が
    // `send_line_args(id, "claude --name '<name>'")`)。名前の引数は無くなり、どのセッションにも同じ 1 行。
    let line = "claude --name \"$VELLIS_CLAUDE_NAME\"";
    assert_eq!(launch_argv_after_create("$4", TmuxLaunch::Claude), send_line_args("$4", line));
    assert_eq!(
        launch_argv_after_create("$4", TmuxLaunch::Claude),
        vec![s(&["send-keys", "-t", "$4", "-l", line]), s(&["send-keys", "-t", "$4", "Enter"])],
        "typed literally (-l), then Enter"
    );
    assert_eq!(launch_argv_after_create("$9", TmuxLaunch::Claude), send_line_args("$9", line), "no name in what is typed");
}

#[test]
fn ac113_1_new_session_for_claude_puts_the_name_in_the_session_environment() {
    // 仕上げ 1 回目の判断 15: Claude のときだけ `-e VELLIS_CLAUDE_NAME=<名前>`(`-s` の前)。名前は 1 つの引数のまま(シェルを通らない)。
    let cwd = Path::new("/Users/me/work/proj");
    for name in ["vellis-2", "it's", "$(touch pwned)", "`touch pwned`", "a;b|c&d", "\"dq\"", "back\\slash", "f\\';x;'", "開発ルール更新", "$HOME", "-x"] {
        assert_eq!(
            new_session_args_for(name, cwd, TmuxLaunch::Claude),
            s(&["new-session", "-d", "-P", "-F", "#{session_id}", "-e", &format!("VELLIS_CLAUDE_NAME={name}"), "-s", name, "-c", "/Users/me/work/proj"]),
            "{name:?}"
        );
    }
    // 始めのフォルダは new_session_args と同じに `#` を `##` にする(Issue #1045)。
    let odd = Path::new("/Users/me/a#{pid}");
    assert_eq!(
        new_session_args_for("w", odd, TmuxLaunch::Claude),
        s(&["new-session", "-d", "-P", "-F", "#{session_id}", "-e", "VELLIS_CLAUDE_NAME=w", "-s", "w", "-c", "/Users/me/a##{pid}"])
    );
}

#[test]
fn ac113_6_codex_and_the_shell_get_no_name() {
    // 契約4(周回0: Codex には起動のときに名前を付ける CLI のオプションが無い)。Codex は今のまま `codex`、シェルは何も打たない。
    // 仕上げ 1 回目の判断 15(期待を変えない整理: 引数の形だけ 2 つに)。new-session にも `-e` を付けない(今の new_session_args のまま)。
    assert_eq!(TmuxLaunch::Codex.launch_line(), Some("codex"));
    assert_eq!(TmuxLaunch::Shell.launch_line(), None);
    assert_eq!(launch_argv_after_create("$4", TmuxLaunch::Codex), send_line_args("$4", "codex"));
    assert_eq!(launch_argv_after_create("$4", TmuxLaunch::Shell), Vec::<Vec<String>>::new());
    let cwd = Path::new("/Users/me/work/proj");
    for launch in [TmuxLaunch::Codex, TmuxLaunch::Shell] {
        assert_eq!(new_session_args_for("vellis-2", cwd, launch), new_session_args("vellis-2", cwd), "{launch:?}: no -e");
    }
}

/// 要件113 ステージ2 で改めた(2026-12-23・仕様の変更に合わせる。根拠= req-113.md 契約8・AC-113-7)。
/// 前: `ac113_1_the_remote_window_still_starts_the_bare_claude_until_stage_2`= リモートのコマンドに `--name` が無い(素の `claude`)。
/// 後: 固定の本体に、手元と同じ固定の行 `claude --name "$VELLIS_CLAUDE_NAME"` がある(接続先の tmux が 3.2 以上のとき打つ)。頭の値の行は
/// `vl_launch='claude'` のまま・Codex は `vl_launch='codex'` のまま。動かして見るテストは acceptance_req113s2a.rs。
#[test]
fn ac113_7_the_remote_window_starts_claude_with_the_same_fixed_line() {
    let claude = remote_new_session_command("work", "/home/me/notes", TmuxLaunch::Claude).expect("a command");
    assert!(claude.contains("vl_launch='claude'\n"), "the head still says `claude`: {claude}");
    assert!(claude.contains(TmuxLaunch::Claude.launch_line().unwrap()), "the fixed line of this Mac's: {claude}");
    assert!(!claude.contains("--name work") && !claude.contains("--name 'work'"), "never the name in the line typed: {claude}");
    let codex = remote_new_session_command("work", "/home/me/notes", TmuxLaunch::Codex).expect("a command");
    assert!(codex.contains("vl_launch='codex'\n"), "{codex}");
}

// ---------------------------------------------------------------------------
// AC-113-1 契約1 起動の語(試験用の tmux と偽の claude)
// ---------------------------------------------------------------------------

#[test]
fn ac113_1_a_session_made_for_claude_starts_claude_named_after_the_tmux_session() {
    // 要件95 の ▾(`tmux_new_session` → `create_session(<直した名前>, root, Claude)`)の道。
    let server = FakeTmux::start("create");
    let root = server.root("product-vellis");
    let id = server.client.create_session("vellis-2", &root, TmuxLaunch::Claude).expect("new-session");
    assert!(id.starts_with('$'), "{id}");
    assert!(wait_until(WAIT, || !server.runs_of("claude").is_empty()), "claude was started in the new session");
    let runs = server.runs_of("claude");
    assert_eq!(runs.len(), 1, "{runs:?}");
    assert_eq!(runs[0].args, s(&["--name", "vellis-2"]), "`claude --name <the tmux name>`: the name arrives as one word");
    assert_eq!(runs[0].cwd, root.to_string_lossy(), "in the root");
    assert_eq!(server.raw(&["display-message", "-p", "-t", &id, "#{session_name}"]), "vellis-2", "the same string as the tmux session's name");
}

#[test]
fn ac113_1_the_agents_panel_new_session_names_claude_with_the_cleaned_tmux_name() {
    // 要件102 の「+」(`create_agent_session`)の道。ページから渡るのは種類と名前だけ(名前は Rust が直す)。
    let server = FakeTmux::start("panel");
    let root = server.root("notes");
    let raw = "my proj:2.x";
    let clean = sanitize_tmux_session_name(raw).expect("a usable name");
    assert_eq!(clean, "my-proj-2-x", "test setup: 要件95 契約5 の 2");
    let (id, name) = create_agent_session(&server.client, raw, &root, AgentLaunchKind::Claude).expect("create");
    assert_eq!(name, clean);
    assert!(wait_until(WAIT, || !server.runs_of("claude").is_empty()), "claude was started");
    assert_eq!(server.runs_of("claude")[0].args, s(&["--name", &clean]), "the cleaned name, the same as the tmux session's");
    assert_eq!(server.raw(&["display-message", "-p", "-t", &id, "#{session_name}"]), clean);
}

#[test]
fn ac113_1_a_name_with_shell_characters_reaches_claude_as_one_word_and_runs_nothing() {
    let server = FakeTmux::start("quote");
    let root = server.root("proj");
    // 空白は `-` に直るので、空白なしで動くもの(`>pwned` はファイルを作る)で、シェルに展開されたら分かるようにする。
    // `\` は tmux の書式の出力で `\\` に書かれるので、ここでは使わない(純関数のテストで見る)。
    let raws = ["it's", "$(>pwned)", "`>pwned`", "a;>pwned", "b|>pwned", "c&>pwned", "\"dq\"", "開発ルール更新", "$HOME"];
    let mut expected: Vec<Vec<String>> = Vec::new();
    for raw in raws {
        let clean = sanitize_tmux_session_name(raw).expect("a usable name");
        let (id, name) = create_agent_session(&server.client, raw, &root, AgentLaunchKind::Claude).unwrap_or_else(|e| panic!("{raw:?}: {e}"));
        assert_eq!(name, clean, "{raw:?}");
        assert_eq!(server.raw(&["display-message", "-p", "-t", &id, "#{session_name}"]), clean, "{raw:?}: the tmux name");
        expected.push(s(&["--name", &clean]));
    }
    assert!(wait_until(WAIT, || server.runs_of("claude").len() == raws.len()), "claude ran once per session: {:?}", server.runs_of("claude"));
    let mut got: Vec<Vec<String>> = server.runs_of("claude").into_iter().map(|r| r.args).collect();
    got.sort();
    expected.sort();
    assert_eq!(got, expected, "each name arrives whole, as the single word after --name");
    std::thread::sleep(Duration::from_millis(300));
    for dir in [root.clone(), server.base(), server.base().join("home")] {
        assert!(!dir.join("pwned").exists(), "nothing in a name was run ({})", dir.display());
    }
}

#[test]
fn ac113_6_a_session_made_for_codex_starts_codex_without_a_name() {
    let server = FakeTmux::start("codex");
    let root = server.root("notes");
    let (_, name) = create_agent_session(&server.client, "notes", &root, AgentLaunchKind::Codex).expect("create codex");
    assert_eq!(name, "notes");
    assert!(wait_until(WAIT, || !server.runs_of("codex").is_empty()), "codex was started");
    assert_eq!(server.runs_of("codex")[0].args, Vec::<String>::new(), "`codex` as before (契約4)");
    assert!(server.runs_of("claude").is_empty());
}

/// 名前に入れると、シェルに解釈されたら `pwned` というファイルができる(空白は `-` に直るので、空白なしで動くもの)。
/// `'`・`\`・`$(...)`・`` ` ``・`;`・`|`・`&`・`"`・fish の `\'`。最後の `;` は tmux が区切りとして読む(#1050。この要件の外)ので途中だけ。
const SHELL_NAMES: [&str; 12] = [
    "it's",
    "$(>pwned)",
    "`>pwned`",
    "a;>pwned",
    "b|>pwned",
    "c&>pwned",
    "\"dq\">pwned",
    "back\\slash>pwned",
    "f\\';>pwned;'",
    "'$(>pwned)'",
    "開発ルール更新",
    "$HOME",
];

/// `server` で、名前ごとに Claude Code のセッションを `create_session` で作り、偽の claude が `--name <名前>` を 1 語で受けたこと・
/// 打った行が固定の 1 行であること・何も実行されていないことを見る。
fn assert_names_reach_claude_whole(server: &FakeTmux, shell_label: &str) {
    let root = server.root("proj");
    let mut expected: Vec<Vec<String>> = Vec::new();
    let mut ids = Vec::new();
    for (i, name) in SHELL_NAMES.iter().enumerate() {
        assert_eq!(sanitize_tmux_session_name(name).as_deref(), Some(*name), "test setup: {name:?} is a name the ▾ and the + keep as it is");
        let id = server.client.create_session(name, &root, TmuxLaunch::Claude).unwrap_or_else(|e| panic!("{shell_label} {i} {name:?}: {e}"));
        assert!(
            server.session_env(&id).contains(&format!("{CLAUDE_NAME_ENV}={name}")),
            "{shell_label} {name:?}: the session's environment holds the name (new-session -e): {:?}",
            server.session_env(&id)
        );
        expected.push(s(&["--name", name]));
        ids.push(id);
    }
    assert!(
        wait_until(WAIT, || server.runs_of("claude").len() == SHELL_NAMES.len()),
        "{shell_label}: claude ran once per session: {:?}",
        server.runs_of("claude")
    );
    let mut got: Vec<Vec<String>> = server.runs_of("claude").into_iter().map(|r| r.args).collect();
    got.sort();
    expected.sort();
    assert_eq!(got, expected, "{shell_label}: each name arrives whole, as the single word after --name");
    for id in &ids {
        let typed = server.history(id);
        assert!(typed.contains("claude --name \"$VELLIS_CLAUDE_NAME\""), "{shell_label}: the fixed line is what is typed: {typed:?}");
    }
    std::thread::sleep(Duration::from_millis(300));
    for dir in [root.clone(), server.base(), server.base().join("home")] {
        assert!(!dir.join("pwned").exists(), "{shell_label}: nothing in a name was run ({})", dir.display());
    }
}

#[test]
fn ac113_1_the_name_goes_through_the_session_environment_not_the_typed_line() {
    // 仕上げ 1 回目の判断 15: 名前はセッションの環境に入り、打つ行には名前の文字が無い。
    let server = FakeTmux::start("env");
    let root = server.root("proj");
    let id = server.client.create_session("vellis-2", &root, TmuxLaunch::Claude).expect("new-session");
    assert!(server.session_env(&id).contains(&"VELLIS_CLAUDE_NAME=vellis-2".to_string()), "-e: {:?}", server.session_env(&id));
    assert!(wait_until(WAIT, || !server.runs_of("claude").is_empty()), "claude was started");
    assert_eq!(server.runs_of("claude")[0].args, s(&["--name", "vellis-2"]));
    let typed = server.history(&id);
    assert!(typed.contains("claude --name \"$VELLIS_CLAUDE_NAME\""), "the fixed line: {typed:?}");
    assert!(!typed.contains("'vellis-2'"), "the name is not typed into the shell: {typed:?}");

    // Codex・シェルのセッションには名前の環境を入れない(契約4・今のまま)。
    let codex = server.client.create_session("c-1", &root, TmuxLaunch::Codex).expect("new-session codex");
    let shell = server.client.create_session("sh-1", &root, TmuxLaunch::Shell).expect("new-session shell");
    for id in [&codex, &shell] {
        assert!(!server.session_env(id).iter().any(|l| l.starts_with(CLAUDE_NAME_ENV)), "{id}: no name in its environment: {:?}", server.session_env(id));
    }
}

#[test]
fn ac113_1_names_reach_claude_whole_under_the_real_sh() {
    let server = FakeTmux::start_with_shell("sh", "PS1='$ ' /bin/sh -i");
    assert_names_reach_claude_whole(&server, "sh");
}

#[test]
fn ac113_1_names_reach_claude_whole_under_the_real_bash() {
    let server = FakeTmux::start_with_shell("bash", "PS1='$ ' /bin/bash --norc --noprofile -i");
    assert_names_reach_claude_whole(&server, "bash");
}

#[test]
fn ac113_1_names_reach_claude_whole_under_the_real_zsh() {
    let server = FakeTmux::start_with_shell("zsh", "PS1='$ ' /bin/zsh -f -i");
    assert_names_reach_claude_whole(&server, "zsh");
}

#[test]
fn ac113_1_names_reach_claude_whole_under_fish_when_installed() {
    // fish はこの Mac にも CI のランナーにも入っていない(2026-12-14・12-15 に確かめた)。入っていれば回し、無ければ何もしない。
    let Some(fish) = ["/opt/homebrew/bin/fish", "/usr/local/bin/fish", "/usr/bin/fish"].into_iter().find(|p| Path::new(p).is_file()) else {
        eprintln!("fish is not installed: skipped");
        return;
    };
    let server = FakeTmux::start_with_shell("fish", &format!("{fish} --no-config -i"));
    assert_names_reach_claude_whole(&server, "fish");
}

// ---------------------------------------------------------------------------
// AC-113-2 契約2 Background に tmux で付くときの名前
// ---------------------------------------------------------------------------

#[test]
fn ac113_2_a_background_session_attached_in_tmux_gets_a_tmux_session_named_after_it() {
    let server = FakeTmux::start("bg-name");
    let root = server.root("product-vellis");
    let sessions = vec![listed(Y_PID, Y_ID, Some("nightly"), &root)];
    let (id, name) = attach_background_in_tmux(&server.client, &root, Y_ID, &sessions).expect("attach in tmux");
    assert_eq!(name, "nightly", "the background session's name (`claude agents --json` の name), not the root's folder name");
    assert_eq!(server.raw(&["display-message", "-p", "-t", &id, "#{session_name}|#{session_path}"]), format!("nightly|{}", root.display()));
    assert_eq!(server.session_names(), ["boot", "nightly"].into_iter().map(str::to_string).collect::<BTreeSet<_>>());
    assert!(wait_until(WAIT, || !server.runs_of("claude").is_empty()), "claude attach ran");
    assert_eq!(server.runs_of("claude")[0].args, s(&["attach", Y_ID]), "`claude attach <id>` as before (no --name)");
}

#[test]
fn ac113_2_the_name_is_the_one_of_the_pressed_id() {
    let server = FakeTmux::start("bg-which");
    let root = server.root("product-vellis");
    let sessions = vec![listed(X_PID, X_ID, Some("alpha"), &root), listed(Y_PID, Y_ID, Some("beta"), &root)];
    let (_, name) = attach_background_in_tmux(&server.client, &root, Y_ID, &sessions).expect("attach Y");
    assert_eq!(name, "beta", "Y's name");
    let (_, name) = attach_background_in_tmux(&server.client, &root, X_ID, &sessions).expect("attach X");
    assert_eq!(name, "alpha", "X's name");
}

#[test]
fn ac113_2_the_background_name_is_cleaned_and_numbered_with_the_function_of_req95() {
    let server = FakeTmux::start("bg-clean");
    let root = server.root("product-vellis");
    let raw = "fix: login.page v2";
    let clean = sanitize_tmux_session_name(raw).expect("a usable name");
    assert_eq!(clean, "fix--login-page-v2", "test setup: 要件95 契約5 の 2");
    let sessions = vec![listed(X_PID, X_ID, Some(raw), &root), listed(Y_PID, Y_ID, Some(raw), &root), listed(C_PID, C_ID, Some(raw), &root)];

    let (_, first) = attach_background_in_tmux(&server.client, &root, X_ID, &sessions).expect("first");
    assert_eq!(first, clean, "cleaned by 要件95's rules");
    let (_, second) = attach_background_in_tmux(&server.client, &root, Y_ID, &sessions).expect("second");
    assert_eq!(second, format!("{clean}-2"), "the name is taken: -2");
    // ほかで作られたセッションの名前も数える。
    server.client.new_session(&format!("{clean}-3"), &root).expect("new-session");
    let taken = [clean.clone(), format!("{clean}-2"), format!("{clean}-3"), "boot".to_string()];
    let taken: Vec<&str> = taken.iter().map(String::as_str).collect();
    let (_, third) = attach_background_in_tmux(&server.client, &root, C_ID, &sessions).expect("third");
    assert_eq!(third, format!("{clean}-4"), "the first free number");
    assert_eq!(third, default_tmux_session_name(raw, &taken), "the same function as 要件95 契約5 の 1, given the background's name");

    assert!(wait_until(WAIT, || server.runs_of("claude").len() == 3), "claude attach ran in each: {:?}", server.runs_of("claude"));
    let mut got: Vec<Vec<String>> = server.runs_of("claude").into_iter().map(|r| r.args).collect();
    got.sort();
    let mut expected = vec![s(&["attach", X_ID]), s(&["attach", Y_ID]), s(&["attach", C_ID])];
    expected.sort();
    assert_eq!(got, expected, "each session attaches its own id");
}

#[test]
fn ac113_2_a_japanese_background_name_is_kept() {
    let server = FakeTmux::start("bg-ja");
    let root = server.root("product-vellis");
    let raw = "開発ルール更新のPRマージ";
    let sessions = vec![listed(X_PID, X_ID, Some(raw), &root)];
    let (id, name) = attach_background_in_tmux(&server.client, &root, X_ID, &sessions).expect("attach");
    assert_eq!(name, raw, "nothing to clean");
    assert_eq!(server.raw(&["display-message", "-p", "-t", &id, "#{session_name}"]), raw);
}

#[test]
fn ac113_2_without_a_usable_name_the_default_name_of_the_root_is_used() {
    // 名前が無い・直したら空になる → 今の既定の名前(root のフォルダ名を直したもの・重なれば -2…)。
    let server = FakeTmux::start("bg-default");
    let root = server.root("my.proj v2");
    let folder = sanitize_tmux_session_name("my.proj v2").expect("a usable name");
    assert_eq!(folder, "my-proj-v2", "test setup");
    let sessions = vec![listed(X_PID, X_ID, None, &root), listed(Y_PID, Y_ID, Some(""), &root), listed(C_PID, C_ID, Some(" .: \t"), &root)];
    assert_eq!(sanitize_tmux_session_name(" .: \t"), None, "test setup: cleans to nothing");

    let (_, first) = attach_background_in_tmux(&server.client, &root, X_ID, &sessions).expect("no name");
    assert_eq!(first, folder, "no name: the root's folder name");
    let (_, second) = attach_background_in_tmux(&server.client, &root, Y_ID, &sessions).expect("an empty name");
    assert_eq!(second, format!("{folder}-2"), "an empty name: the default, numbered");
    let (_, third) = attach_background_in_tmux(&server.client, &root, C_ID, &sessions).expect("a name that cleans to nothing");
    assert_eq!(third, format!("{folder}-3"), "a name that cleans to nothing: the default, numbered");
}

#[test]
fn ac113_2_a_press_on_the_row_opens_the_session_named_after_the_background() {
    let server = FakeTmux::start("bg-press");
    let root = server.root("product-vellis");
    let sessions = vec![listed(Y_PID, Y_ID, Some("nightly"), &root)];
    let attaches = BackgroundTmuxAttaches::default();
    let t0 = Instant::now();
    assert_eq!(attaches.attach(&server.client, &root, Y_ID, &sessions, None, t0), Ok("nightly".to_string()), "the session to open");
    assert_eq!(
        attaches.attach(&server.client, &root, Y_ID, &sessions, None, t0 + Duration::from_millis(300)),
        Ok("nightly".to_string()),
        "a double click: the same session"
    );
    assert_eq!(server.session_names(), ["boot", "nightly"].into_iter().map(str::to_string).collect::<BTreeSet<_>>());
}

// ---------------------------------------------------------------------------
// AC-113-2 契約2 仕上げ 1 回目の判断 18: Background の名前の `;`・`\`・`#` は `-` にしてから
// ---------------------------------------------------------------------------

#[test]
fn ac113_2_semicolons_backslashes_and_hashes_of_a_background_name_become_dashes() {
    let server = FakeTmux::start("bg-odd");
    let root = server.root("product-vellis");
    // (Background の名前, tmux のセッションの名前)。`;`・`\`・`#` を `-` にしてから default_tmux_session_name(直し方・両端の `-` を取る・
    // 重なりの番号は今のまま)。`#` は要件95 の直し方でも `-` になる(Issue #1045)。
    let cases: [(&str, i32, &str, &str); 6] = [
        ("fix;", 401, "b0000001", "fix"),
        ("a\\b", 402, "b0000002", "a-b"),
        ("x#H", 403, "b0000003", "x-H"),
        ("#{pid}", 404, "b0000004", "{pid}"),
        ("run: a;b\\c#d", 405, "b0000005", "run--a-b-c-d"),
        ("a;b", 406, "b0000006", "a-b-2"),
    ];
    let sessions: Vec<ClaudeSession> = cases.iter().map(|(name, pid, id, _)| listed(*pid, id, Some(name), &root)).collect();
    for (raw, _, bg_id, expected) in cases {
        let (id, name) = attach_background_in_tmux(&server.client, &root, bg_id, &sessions).unwrap_or_else(|e| panic!("{raw:?}: {e}"));
        assert_eq!(name, expected, "{raw:?}: `;` `\\` `#` → `-`, then 要件95's rules and numbers");
        assert_eq!(server.raw(&["display-message", "-p", "-t", &id, "#{session_name}"]), expected, "{raw:?}: the tmux session holds that name");
        assert_eq!(server.client.session_id_by_name(&name).expect("list-sessions"), Some(id.clone()), "{raw:?}: the session is found by its name");
    }
    let expected: BTreeSet<String> = ["boot", "fix", "a-b", "x-H", "{pid}", "run--a-b-c-d", "a-b-2"].into_iter().map(str::to_string).collect();
    assert_eq!(server.session_names(), expected);
    assert!(wait_until(WAIT, || server.runs_of("claude").len() == cases.len()), "claude attach ran in each: {:?}", server.runs_of("claude"));
    let mut got: Vec<Vec<String>> = server.runs_of("claude").into_iter().map(|r| r.args).collect();
    got.sort();
    let mut want: Vec<Vec<String>> = cases.iter().map(|(_, _, id, _)| s(&["attach", id])).collect();
    want.sort();
    assert_eq!(got, want, "`claude attach <id>` as before");
}

#[test]
fn ac113_2_the_dash_rule_is_for_background_names_only() {
    // 判断 18: sanitize_tmux_session_name(要件95 の ▾・要件102 の「+」の直し方)は変えない(#1050 で別に直す)。
    for name in ["a;b", "a\\b", "fix;"] {
        assert_eq!(sanitize_tmux_session_name(name).as_deref(), Some(name), "{name:?}: 要件95's rules are unchanged");
    }
    // `-` にしたあと直したら空になる名前(`;` だけ・`\` と `#` だけ)は、今の既定の名前(root のフォルダ名・重なれば -2…)。
    let server = FakeTmux::start("bg-odd-default");
    let root = server.root("notes");
    let sessions = vec![listed(X_PID, X_ID, Some(";"), &root), listed(Y_PID, Y_ID, Some("\\#;"), &root)];
    let (_, semi) = attach_background_in_tmux(&server.client, &root, X_ID, &sessions).expect("a lone `;`");
    assert_eq!(semi, "notes", "a lone `;` cleans to nothing: the root's folder name");
    let (_, odd) = attach_background_in_tmux(&server.client, &root, Y_ID, &sessions).expect("`\\#;`");
    assert_eq!(odd, "notes-2", "`\\#;` cleans to nothing too: the default, numbered");
}
