//! 要件116 ステージ1(手元の窓)の受け入れテスト — Rust の側: Rename Session… の追従から条件 ④ をなくす(手で起動した Claude Code にも送る)・
//! 送らなかったペインの理由を追従の結果として返し、ページへ知らせる・Agents の窓から `tmux_rename_session` を呼べる
//! (docs/requirements/req-116.md 契約1・2・4・5・6・7・8 / AC-116-1・3・4・5・6 の Rust の側)。画面の側(メニュー・入力欄・1 行)は vitest
//! (src/lib/agents/agent-rename.req116.acceptance.test.ts の冒頭に画面の契約)。
//!
//! 実際の tmux は**試験用のソケット**(`tmux -L req116a-<pid>-<名前> -f /dev/null`)だけで動かし、Drop で `kill-server` する。
//! `claude agents --json` は本物を呼ばず、テストが組んだ JSON を `parse_agents_json` で読んだもの。ペインの中の `claude`・`codex` は偽の台本
//! (Claude Code に似た画面を出し、打たれた行をファイルに書く)。本物の Claude Code・由谷の tmux・`~/.claude` には触れない。
//! 条件 ③ は今のまま(最後の `❯` の行が `❯` だけ)の場面で書き、#1071(薄い文字の例文)の直しに依らない。
//!
//! ## 実装への契約(test-writer 2026-12-16。implementer はこれに従う)
//!
//! ### 1. `src-tauri/src/tmux/claude_rename.rs`
//! ```ignore
//! #[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
//! #[serde(rename_all = "snake_case")]
//! pub enum ClaudeRenameHoldReason { Busy, Draft, Unconfirmed }        // JSON: "busy" | "draft" | "unconfirmed"
//! #[derive(Clone, Debug, PartialEq, Eq, Serialize)]
//! pub struct ClaudeRenameHeld { pub pane: String, pub reason: ClaudeRenameHoldReason }
//! #[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
//! pub struct ClaudeRenameReport { pub from: String, pub to: String, pub typed: Vec<String>, pub held: Vec<ClaudeRenameHeld> }
//!     // JSON: {"from": …, "to": …, "typed": ["%3", …], "held": [{"pane": "%4", "reason": "busy"}, …]}(src/lib/claude-rename.ts の TmuxClaudeRenameHeld)
//! pub fn follow_claude_rename_report(client: &TmuxClient, from: &str, to: &str, input: &ClaudeRenameInput<'_>) -> ClaudeRenameReport;
//! pub fn follow_claude_rename(client: &TmuxClient, from: &str, to: &str, input: &ClaudeRenameInput<'_>) -> Vec<String>;  // = 上の .typed(形は今のまま)
//! pub fn spawn_follow_claude_rename<F, R>(client: TmuxClient, from: String, to: String, read_sessions: F,
//!                                         parent_of: fn(i32) -> Option<i32>, report: R) -> std::thread::JoinHandle<Vec<String>>
//! where F: FnOnce() -> Option<Vec<ClaudeSession>> + Send + 'static,
//!       R: FnOnce(&ClaudeRenameReport) + Send + 'static;
//! ```
//! - 契約4: 条件 ④(`name` が改名の前の tmux の名前 `from` と同じ)をなくす。`name` が何でも(無くても)、①②③⑤⑥⑦ がそろったペインには
//!   `/rename <to>` を 1 回送る。①②③⑤⑥⑦ の見方・1 回きり・下書きを消さない・send-keys の形(要件113 の判断 16・19・30・最後の `;`)は今のまま
//! - 結び付く(①)Claude Code の無いペイン(シェル・Codex)は `typed` にも `held` にも入れない。結び付くペインは、どれも `typed` か `held` の
//!   ちょうど一方に 1 回入る。`held` の理由:
//!   - `Busy`: 結び付いた要素のどれかが `status` busy・waiting、または `waitingFor` がある(作業中)
//!   - `Unconfirmed`: `status` が無い・知らない値。copy-mode(⑤)・端末の前面でない(⑥)・synchronize-panes(⑦)・`display-message` が読めない・
//!     `capture-pane` が読めない・画面に `❯` の行が無い(入力の欄を確かめられない)・send-keys が失敗した
//!   - `Draft`: 最後の `❯` の行に文字がある(下書き)
//!   - 理由が 2 つ以上当たるときは、② → ⑤⑥⑦ → ③ の今の判定の順で最初に欠けたもの(テストは 1 つだけ欠けた場面で見る)
//! - `from == to`・一覧が空・`to` のセッションが無い・ペインが読めない → `typed` も `held` も空(`from`・`to` は入れる)
//! - `spawn_follow_claude_rename`: 今のまま別のスレッドを立ててすぐ返し、そのスレッドで `read_sessions` を 1 回 → `follow_claude_rename_report` を 1 回 →
//!   `report(&<結果>)` を**ちょうど 1 回**(同じスレッドで)呼ぶ。`read_sessions` が `None` なら空の結果(from・to だけ)で `report` を 1 回。
//!   `JoinHandle` の値は今のまま送ったペインの id(結果の `typed`)
//!
//! ### 2. `src-tauri/src/tmux/mod.rs`
//! - `pub const TMUX_CLAUDE_RENAME_HELD_EVENT: &str = "tmux_claude_rename_held";`(TS の `src/lib/claude-rename.ts` と同じ綴り)
//!
//! ### 3. `src-tauri/src/commands/tmux.rs`(契約6・判断 17 のまま答えを待たない)
//! - `tmux_rename_session` の `spawn_follow_claude_rename(…)` の 6 番目の引数を、結果の `held` が空でないときだけ
//!   `.emit(TMUX_CLAUDE_RENAME_HELD_EVENT, <結果>)` で全部の窓に知らせる closure にする(`emit_to(` は使わない=要件95c。`.join(` しない)。
//!   どの面が改名したかはページが `from` で見分ける
//! - Agents の窓(要件116 契約1)から呼べるようにする: `pub fn rename_session_allowed(label: &str) -> bool`(文書の窓= `terminal_allowed(label)`、
//!   または Agents の窓= `is_agents_window(label)`。ほか〔Usage の窓・印刷の窓・Web のタブ・空〕は false)。`tmux_rename_session` の本文の最初は
//!   `let label = rename_caller(&window)?;`(`fn rename_caller(window: &Window) -> Result<String, String>` は `rename_session_allowed(` で確かめ、
//!   だめなら Err)。ほかの tmux の command は今のまま `caller(&window)`。Agents の窓の root は無い(`Root::None`)ので今の ssh の root の断りに当たらない
//! - 判断の記録 13(2026-12-16。code-review の指摘を直す): 改名が成功して名前が変わったら(`to != session`)、Agents のポーリングをすぐ起こす
//!   (行の名前は Rust のポーリングの一覧から来るので、2 秒の間隔を待たずに新しい名前にする)。`src-tauri/src/agents/`(state.rs)に
//!   `pub fn wake_agents_poller(app: &AppHandle)`(`app.try_state::<AgentsState>()` があれば `.wake(false)`。無ければ何もしない)を作り、
//!   `crate::agents::wake_agents_poller` として出す(`read_claude_sessions_now` と同じ)。`tmux_rename_session` は `rename_session_by_name(` のあとで
//!   `wake_agents_poller(` を呼ぶ。追従のスレッド(`spawn_follow_claude_rename(…)` の引数)の中では呼ばない(追従を待たずに起こす)
//! - `src-tauri/src/commands/gate.rs`: `AGENTS_WINDOW_COMMANDS` の末尾(`usage_limits` の後)に `"tmux_rename_session"` を 1 つ足す。ほかの tmux の
//!   command は足さない。`generate_handler!` は変えない(command を新しく作らない)
//!
//! ## 判断の記録(test-writer 2026-12-16)
//! 1. Agents の窓の改名は、新しい command(`agents_rename_session` に行の key を渡す)ではなく、今の `tmux_rename_session` を Agents の窓にも通す
//!    ことにした。理由: 契約2 が「tmux のパネルと同じ `tmux_rename_session`」と書いている・名前の直し方と追従と全窓への知らせが 1 か所のまま・
//!    `generate_handler!` の一覧を固定する 20 ほどのテストを変えずに済む。gate は Agents の窓に 1 つだけ足す(tmux_list など他の tmux の command は
//!    今のまま通さない=acceptance_req98b.rs の守り)。Agents の窓が渡すのは今の tmux の名前と新しい名前だけで、文書の窓と同じ力
//! 2. 送らなかった理由は Rust が決め(`ClaudeRenameHoldReason`)、1 行の文はページが決める(文は試用で見るので TS の定数 1 か所に置く)
//! 3. `claude agents --json` が読めないとき(`read_sessions` が None)は結び付きが分からないので知らせない(契約6「Claude Code が結び付かない
//!    セッションでは何も出さない」の側に倒した)
//! 4. 画面に `❯` の行が無いとき(入力の欄を確かめられない)は Draft でなく Unconfirmed(「読めない」)にした
//! 5. 追従の結果の受け渡しは `spawn_follow_claude_rename` の 6 番目の引数(closure)にした。`JoinHandle` の値は今のまま(要件113 のテストの
//!    期待を変えない)。そのため acceptance_req113c.rs の呼び出し 6 か所に `|_| {}` を足した(期待を変えない整理)
//!
//! ## 赤の源
//! `ClaudeRenameReport` など・`TMUX_CLAUDE_RENAME_HELD_EVENT`・`rename_session_allowed` が無いので、このファイルはコンパイルで赤。
//! コンパイルが通った後の赤の理由: 手で起動した Claude Code(名前が tmux の名前と違う・無い)に送らない(条件 ④ が残っている)・
//! `tmux_rename_session` が知らせない・Agents の窓の gate に無い。

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::{json, Map, Value};

use vellis_lib::agents::claude_cli::{parse_agents_json, ClaudeSession};
use vellis_lib::agents::AGENTS_WINDOW_LABEL;
use vellis_lib::commands::gate::{app_command_allowed, AGENTS_WINDOW_COMMANDS};
use vellis_lib::commands::tmux::rename_session_allowed;
use vellis_lib::tmux::claude_rename::{
    follow_claude_rename, follow_claude_rename_report, prompt_input_is_empty, spawn_follow_claude_rename, ClaudeRenameHeld, ClaudeRenameHoldReason, ClaudeRenameInput,
    ClaudeRenameReport,
};
use vellis_lib::tmux::{tmux_clean_env, TmuxClient, TmuxLaunch, TMUX_CLAUDE_RENAME_HELD_EVENT, TMUX_FALLBACK_PATHS};
// Issue #1073 の残り(2026-12-17・期待を変えない整理。根拠= #1073 の判断の記録 6): spawn_follow_claude_rename に 7 番目の引数(ペインのタイトルが
// 変わったときの知らせ)ができたので、ここでの呼び出しには何もしない `|_| {}` を足した。期待は変えない(acceptance_issue1073.rs が見る)。

const WAIT: Duration = Duration::from_secs(10);
const QUIET: Duration = Duration::from_millis(1500);
const PROMPT: char = '\u{276f}';

// ---------------------------------------------------------------------------
// helpers(acceptance_req113b.rs と同じ作り。試験用の tmux・偽の claude と codex・偽の claude agents --json)
// ---------------------------------------------------------------------------

fn tmux_path() -> PathBuf {
    TMUX_FALLBACK_PATHS
        .iter()
        .map(PathBuf::from)
        .find(|p| p.is_file())
        .expect("tmux is installed at /opt/homebrew/bin/tmux or /usr/local/bin/tmux on this Mac and the CI runner")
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

/// 偽のエージェント: pid・フォルダ・引数を `runs/<prog>.XXXXXX` に書き、Claude Code に似た画面を出して、打たれた行を `<そのファイル>.got` に足す。
/// #1071 の直しを取り込んだので(2026-12-16・期待を変えない整理。根拠= #1071 の判断 6)、入力の欄は Claude Code と同じく上の罫線・`❯ `・下の罫線で出し、
/// カーソルを `❯ ` の直後に戻す(acceptance_req113b.rs と同じ形)。前=罫線 1 本のあとに `❯ ` だけ。
fn fake_agent_script(runs: &Path, prog: &str) -> String {
    let template = sh_quote(&runs.join(format!("{prog}.XXXXXX")).to_string_lossy());
    format!(
        "#!/bin/sh\nf=$(/usr/bin/mktemp {template}) || exit 1\nprintf '%s\\n' \"$$\" \"$PWD\" \"$@\" > \"$f\"\n\
         printf '%s\\n' '\u{276f} earlier question' '  an earlier answer'\n\
         while :; do\n  printf '\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\\n\u{276f} \\n\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\\n\\033[2A\\r\\033[2C'\n  IFS= read -r line || exec /bin/sleep 600\n  printf '%s\\n' \"$line\" >> \"$f.got\"\ndone\n"
    )
}

/// 画面に `❯` を出さない偽の claude(入力の欄を確かめられない場面): pid を書いて、そのまま待つ。
fn fake_quiet_script(runs: &Path) -> String {
    let template = sh_quote(&runs.join("quiet.XXXXXX").to_string_lossy());
    format!("#!/bin/sh\nf=$(/usr/bin/mktemp {template}) || exit 1\nprintf '%s\\n' \"$$\" \"$PWD\" > \"$f\"\nprintf 'starting up\\n'\nexec /bin/sleep 600\n")
}

#[derive(Clone, Debug)]
struct Agent {
    pid: i32,
    file: PathBuf,
}

impl Agent {
    fn got(&self) -> Vec<String> {
        let mut got = self.file.as_os_str().to_owned();
        got.push(".got");
        std::fs::read_to_string(PathBuf::from(got)).map(|t| t.lines().map(str::to_string).collect()).unwrap_or_default()
    }
}

struct FakeTmux {
    client: TmuxClient,
    socket: String,
    dir: tempfile::TempDir,
}

impl FakeTmux {
    fn start(name: &str) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().canonicalize().unwrap();
        let (bin, runs, home, root) = (base.join("bin"), base.join("runs"), base.join("home"), base.join("proj"));
        for d in [&bin, &runs, &home, &root] {
            std::fs::create_dir_all(d).unwrap();
        }
        for prog in ["claude", "codex"] {
            write_script(&bin.join(prog), &fake_agent_script(&runs, prog));
        }
        write_script(&bin.join("claude-quiet"), &fake_quiet_script(&runs));
        let path = sh_quote(&format!("{}:/usr/bin:/bin", bin.display()));
        let home_q = sh_quote(&home.to_string_lossy());
        let shell = base.join("fake-shell");
        write_script(
            &shell,
            &format!(
                "#!/bin/sh\nif [ \"$1\" = \"-c\" ]; then exec /usr/bin/env -i PATH={path} HOME={home_q} TERM=\"${{TERM:-xterm-256color}}\" /bin/sh -c \"$2\"; fi\n\
                 exec /usr/bin/env -i PATH={path} HOME={home_q} TERM=\"${{TERM:-xterm-256color}}\" PS1='$ ' /bin/sh -i\n"
            ),
        );
        let socket = format!("req116a-{}-{}", std::process::id(), name);
        let client = TmuxClient::new(tmux_path(), Some(socket.clone()));
        let me = Self { client, socket, dir };
        let shell_s = shell.to_string_lossy().into_owned();
        me.raw(&["start-server", ";", "set-option", "-g", "default-shell", &shell_s, ";", "new-session", "-d", "-s", "boot"]);
        me
    }

    fn base(&self) -> PathBuf {
        self.dir.path().canonicalize().unwrap()
    }

    fn root(&self) -> PathBuf {
        self.base().join("proj")
    }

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

    fn run_files(&self) -> Vec<PathBuf> {
        let Ok(entries) = std::fs::read_dir(self.base().join("runs")) else { return Vec::new() };
        entries
            .flatten()
            .filter(|e| {
                let name = e.file_name().to_string_lossy().into_owned();
                name.split_once('.').is_some_and(|(_, rest)| !rest.contains('.'))
            })
            .filter(|e| std::fs::read_to_string(e.path()).is_ok_and(|t| t.lines().count() >= 2))
            .map(|e| e.path())
            .collect()
    }

    /// `target` のシェルに `line` を打ってプログラムを起こし、その回を返す。`prompt` なら入力の欄(`❯`)が出るまで待つ。
    fn launch(&self, target: &str, line: &str, prompt: bool) -> Agent {
        let before = self.run_files();
        self.raw(&["send-keys", "-t", target, "-l", line]);
        self.raw(&["send-keys", "-t", target, "Enter"]);
        let mut found: Option<PathBuf> = None;
        assert!(
            wait_until(WAIT, || {
                found = self.run_files().into_iter().find(|f| !before.contains(f));
                found.is_some()
            }),
            "test setup: `{line}` started in {target}"
        );
        let file = found.unwrap();
        let pid = std::fs::read_to_string(&file).unwrap().lines().next().unwrap().parse().expect("a pid");
        if prompt {
            assert!(wait_until(WAIT, || self.last_prompt_line(target).as_deref() == Some("\u{276f}")), "test setup: the input of {target} is drawn");
        }
        Agent { pid, file }
    }

    fn start_agent(&self, target: &str, line: &str) -> Agent {
        self.launch(target, line, true)
    }

    fn last_prompt_line(&self, target: &str) -> Option<String> {
        let screen = self.raw(&["capture-pane", "-p", "-t", target]);
        screen.lines().map(str::trim).filter(|l| l.starts_with(PROMPT)).last().map(str::to_string)
    }

    fn session(&self, name: &str) -> String {
        let id = self.client.create_session(name, &self.root(), TmuxLaunch::Shell).expect("new-session");
        self.raw(&["display-message", "-p", "-t", &id, "#{pane_id}"])
    }

    /// `target` を上下に分けた新しいペイン。
    fn split(&self, target: &str) -> String {
        self.split_with(target, "-v")
    }

    /// `target` を左右に分けた新しいペイン(80×24 の窓で 4 つ以上のペインを作るとき、上下だけに分けると低くなりすぎる)。
    fn split_h(&self, target: &str) -> String {
        self.split_with(target, "-h")
    }

    fn split_with(&self, target: &str, how: &str) -> String {
        let pane = self.raw(&["split-window", how, "-d", "-P", "-F", "#{pane_id}", "-t", target]);
        assert!(wait_until(WAIT, || self.raw(&["capture-pane", "-p", "-t", &pane]).contains('$')), "test setup: the shell of {pane} is ready");
        pane
    }

    fn pane_pid(&self, pane: &str) -> i32 {
        self.raw(&["display-message", "-p", "-t", pane, "#{pane_pid}"]).parse().expect("a pane pid")
    }

    fn session_of_pane(&self, pane: &str) -> String {
        self.raw(&["display-message", "-p", "-t", pane, "#{session_name}"])
    }

    fn in_mode(&self, pane: &str) -> String {
        self.raw(&["display-message", "-p", "-t", pane, "#{pane_in_mode}"])
    }

    fn synchronized(&self, pane: &str) -> String {
        self.raw(&["display-message", "-p", "-t", pane, "#{synchronize-panes}"])
    }

    /// 改名(Rename Session… と同じ口)のあとに追従を 1 回。(新しい名前, 追従の結果)。
    fn rename_and_report(&self, from: &str, requested: &str, sessions: &[ClaudeSession]) -> (String, ClaudeRenameReport) {
        let to = self.client.rename_session_by_name(from, requested).expect("rename-session");
        let report = follow_claude_rename_report(&self.client, from, &to, &ClaudeRenameInput { sessions, parent_of: &parent_of });
        (to, report)
    }

    /// 新しいセッション `name` の、プロンプトが `❯ ` のシェルのペイン(Claude Code の入力の欄と同じ見た目のシェル)。
    /// #1071 の取り込みで(期待を変えない整理)、プロンプトを上の罫線・`❯ `・下の罫線にした(acceptance_req113b.rs と同じ)。前= `❯ ` だけ。
    fn session_with_arrow_prompt(&self, name: &str) -> String {
        let base = self.base();
        let path = sh_quote(&format!("{}:/usr/bin:/bin", base.join("bin").display()));
        let home_q = sh_quote(&base.join("home").to_string_lossy());
        let shell = base.join("fake-shell-arrow");
        write_script(
            &shell,
            &format!(
                "#!/bin/sh\nexec /usr/bin/env -i PATH={path} HOME={home_q} LANG=en_US.UTF-8 TERM=\"${{TERM:-xterm-256color}}\" PS1='\u{2500}\u{2500}\u{2500}\\n\u{276f} \\n\u{2500}\u{2500}\u{2500}\\n' /bin/sh -i\n"
            ),
        );
        let root = self.root().to_string_lossy().into_owned();
        let pane = self.raw(&["new-session", "-d", "-P", "-F", "#{pane_id}", "-s", name, "-c", &root, &shell.to_string_lossy()]);
        assert!(wait_until(WAIT, || self.last_prompt_line(&pane).as_deref() == Some("\u{276f}")), "test setup: the shell's `❯ ` prompt in {pane}");
        pane
    }
}

impl Drop for FakeTmux {
    fn drop(&mut self) {
        let _ = self.client.kill_server();
        assert!(self.socket.starts_with("req116a-") && self.socket != "default");
        let uid = unsafe { libc::getuid() };
        let base = std::env::var_os("TMUX_TMPDIR").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/tmp"));
        let _ = std::fs::remove_file(base.join(format!("tmux-{uid}")).join(&self.socket));
        if let Ok(private) = Path::new("/private/tmp").join(format!("tmux-{uid}")).join(&self.socket).canonicalize() {
            let _ = std::fs::remove_file(private);
        }
    }
}

fn parent_of(pid: i32) -> Option<i32> {
    let out = Command::new("/bin/ps").args(["-o", "ppid=", "-p", &pid.to_string()]).output().ok()?;
    String::from_utf8_lossy(&out.stdout).trim().parse().ok()
}

fn pgid_and_tpgid(pid: i32) -> Option<(i32, i32)> {
    let out = Command::new("/bin/ps").args(["-o", "pgid=,tpgid=", "-p", &pid.to_string()]).output().ok()?;
    let text = String::from_utf8_lossy(&out.stdout);
    let mut it = text.split_whitespace().map(|v| v.parse::<i32>().ok());
    Some((it.next()??, it.next()??))
}

fn process_state(pid: i32) -> String {
    Command::new("/bin/ps")
        .args(["-o", "stat=", "-p", &pid.to_string()])
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default()
}

/// `claude agents --json` の対話のセッション 1 つ。`None` の欄は JSON に書かない。
fn interactive(pid: Option<i32>, name: Option<&str>, status: Option<&str>, waiting_for: Option<&str>) -> Value {
    let mut obj = Map::new();
    obj.insert("kind".into(), json!("interactive"));
    if let Some(pid) = pid {
        obj.insert("pid".into(), json!(pid));
        obj.insert("sessionId".into(), json!(format!("{pid:08}-1111-4111-8111-111111111111")));
    }
    obj.insert("cwd".into(), json!("/Users/someone/work/proj"));
    obj.insert("startedAt".into(), json!(1_796_600_000_000u64));
    if let Some(name) = name {
        obj.insert("name".into(), json!(name));
    }
    if let Some(status) = status {
        obj.insert("status".into(), json!(status));
    }
    if let Some(w) = waiting_for {
        obj.insert("waitingFor".into(), json!(w));
    }
    Value::Object(obj)
}

fn agents_json(items: Vec<Value>) -> Vec<ClaudeSession> {
    parse_agents_json(&serde_json::to_string(&Value::Array(items)).unwrap()).expect("the fake `claude agents --json` reads")
}

fn assert_nothing_typed(agents: &[(&str, &Agent)]) {
    std::thread::sleep(QUIET);
    for (label, agent) in agents {
        assert_eq!(agent.got(), Vec::<String>::new(), "{label}: nothing was typed into it");
    }
}

/// 結果の `held` を ペイン → 理由 にしたもの(同じペインが 2 度入らないことも見る)。
fn held_of(report: &ClaudeRenameReport) -> BTreeMap<String, ClaudeRenameHoldReason> {
    let map: BTreeMap<String, ClaudeRenameHoldReason> = report.held.iter().map(|h| (h.pane.clone(), h.reason)).collect();
    assert_eq!(map.len(), report.held.len(), "each pane is held once: {report:?}");
    map
}

fn typed_of(report: &ClaudeRenameReport) -> BTreeSet<String> {
    let set: BTreeSet<String> = report.typed.iter().cloned().collect();
    assert_eq!(set.len(), report.typed.len(), "each pane is typed into once: {report:?}");
    set
}

fn set<S: AsRef<str>>(items: &[S]) -> BTreeSet<String> {
    items.iter().map(|s| s.as_ref().to_string()).collect()
}

// ---------------------------------------------------------------------------
// AC-116-3 手で起動した Claude Code にも届く(条件 ④ をなくす)
// ---------------------------------------------------------------------------

#[test]
fn ac116_3_a_claude_code_started_by_hand_gets_slash_rename_once() {
    let server = FakeTmux::start("manual");
    let pane = server.session("vellis-dev-loop");
    // 手で `claude` と打った(名前は会話から自動で付いた)。
    let manual = server.start_agent(&pane, "claude");
    assert_eq!(parent_of(manual.pid), Some(server.pane_pid(&pane)), "test setup: claude runs under the pane's shell");
    let sessions = agents_json(vec![interactive(Some(manual.pid), Some("リポジトリの最新化"), Some("idle"), None)]);

    let (to, report) = server.rename_and_report("vellis-dev-loop", "dev-loop", &sessions);
    assert_eq!(to, "dev-loop");
    assert_eq!(server.session_of_pane(&pane), "dev-loop", "the tmux name changes");
    assert!(wait_until(WAIT, || !manual.got().is_empty()), "something was typed into the Claude Code started by hand");
    std::thread::sleep(QUIET);
    assert_eq!(manual.got(), vec!["/rename dev-loop".to_string()], "`/rename <the new tmux name>` once, then Enter — nothing else");
    assert_eq!(server.last_prompt_line(&pane).as_deref(), Some("\u{276f}"), "the input is left empty");
    assert_eq!(typed_of(&report), set(&[&pane]), "the report names the pane typed into");
    assert!(report.held.is_empty(), "nothing held: {report:?}");
    assert_eq!((report.from.as_str(), report.to.as_str()), ("vellis-dev-loop", "dev-loop"));
}

#[test]
fn ac116_3_a_claude_code_the_user_renamed_or_left_without_a_name_gets_it_too() {
    let server = FakeTmux::start("own");
    // 利用者が /rename で付け直した(Vellis が付けた名前ではない)。
    let own_pane = server.session("s-own");
    let own = server.start_agent(&own_pane, "claude --name 's-own'");
    // 一覧に名前が無い。
    let unnamed_pane = server.session("s-unnamed");
    let unnamed = server.start_agent(&unnamed_pane, "claude");
    // Vellis が付けた名前のまま(今までどおり送る)。
    let vellis_pane = server.session("s-vellis");
    let vellis = server.start_agent(&vellis_pane, "claude --name 's-vellis'");
    let sessions = agents_json(vec![
        interactive(Some(own.pid), Some("my own name"), Some("idle"), None),
        interactive(Some(unnamed.pid), None, Some("idle"), None),
        interactive(Some(vellis.pid), Some("s-vellis"), Some("idle"), None),
    ]);

    let (_, own_report) = server.rename_and_report("s-own", "own-2", &sessions);
    let (_, unnamed_report) = server.rename_and_report("s-unnamed", "unnamed-2", &sessions);
    let (_, vellis_report) = server.rename_and_report("s-vellis", "vellis-2", &sessions);
    assert!(wait_until(WAIT, || !own.got().is_empty() && !unnamed.got().is_empty() && !vellis.got().is_empty()), "typed into all three");
    std::thread::sleep(QUIET);
    assert_eq!(own.got(), vec!["/rename own-2".to_string()], "the user's own name is replaced (起案時判断 (c))");
    assert_eq!(unnamed.got(), vec!["/rename unnamed-2".to_string()], "a Claude Code without a name gets one");
    assert_eq!(vellis.got(), vec!["/rename vellis-2".to_string()], "the name Vellis gave: as before");
    for (pane, report) in [(&own_pane, &own_report), (&unnamed_pane, &unnamed_report), (&vellis_pane, &vellis_report)] {
        assert_eq!(typed_of(report), set(&[pane]), "{report:?}");
        assert!(report.held.is_empty(), "{report:?}");
    }
}

#[test]
fn ac116_3_a_claude_code_in_another_session_gets_nothing() {
    let server = FakeTmux::start("elsewhere");
    // 改名するセッション(シェルだけ)と、改名しない別のセッションの Claude Code(名前は改名する側の前の名前と同じ・手で起動したもの)。
    let target_pane = server.session("s-target");
    let other_pane = server.session("s-elsewhere");
    let same_name = server.start_agent(&other_pane, "claude --name 's-target'");
    let other_pane2 = server.split(&other_pane);
    let manual = server.start_agent(&other_pane2, "claude");
    let sessions = agents_json(vec![
        interactive(Some(same_name.pid), Some("s-target"), Some("idle"), None),
        interactive(Some(manual.pid), Some("前回のループコマンド"), Some("idle"), None),
    ]);

    let (to, report) = server.rename_and_report("s-target", "target-2", &sessions);
    assert_eq!(server.session_of_pane(&target_pane), to, "test setup: renamed");
    assert_eq!(server.session_of_pane(&other_pane), "s-elsewhere", "the other session keeps its name");
    let target_screen = server.raw(&["capture-pane", "-p", "-t", &target_pane]);
    assert!(!target_screen.contains("/rename"), "nothing is typed into a pane without Claude Code: {target_screen:?}");
    assert_nothing_typed(&[("a Claude Code in a session not renamed (same name)", &same_name), ("a Claude Code by hand in a session not renamed", &manual)]);
    assert!(report.typed.is_empty() && report.held.is_empty(), "no Claude Code is tied to the renamed session: {report:?}");
}

#[test]
fn ac116_3_the_follow_that_tmux_rename_session_starts_types_into_a_claude_code_started_by_hand() {
    // tmux のパネル・Agents のパネル・Agents の窓のどれから改名しても、Rust は同じ tmux_rename_session → spawn_follow_claude_rename を通る。
    let server = FakeTmux::start("spawn");
    let pane = server.session("s-spawn");
    let manual = server.start_agent(&pane, "claude");
    let sessions = agents_json(vec![interactive(Some(manual.pid), Some("auto title"), Some("idle"), None)]);
    let to = server.client.rename_session_by_name("s-spawn", "spawn-2").expect("rename-session");
    let typed = spawn_follow_claude_rename(server.client.clone(), "s-spawn".into(), to.clone(), move || Some(sessions), parent_of, |_| {}, |_| {})
        .join()
        .expect("the follow's thread ends");
    assert_eq!(typed, vec![pane.clone()], "the answer is the panes typed into");
    assert!(wait_until(WAIT, || !manual.got().is_empty()), "typed");
    std::thread::sleep(QUIET);
    assert_eq!(manual.got(), vec![format!("/rename {to}")]);
}

// ---------------------------------------------------------------------------
// AC-116-4 複数のペインのそれぞれに 1 回ずつ
// ---------------------------------------------------------------------------

#[test]
fn ac116_4_every_pane_of_the_session_whose_claude_code_is_ready_gets_it_once() {
    let server = FakeTmux::start("panes");
    let p1 = server.session("s-multi");
    let p2 = server.split(&p1);
    let p3 = server.split_h(&p1);
    let p4 = server.split_h(&p2);
    let p5 = server.split(&p3);
    // 名前はばらばら(手で起動したもの・利用者が付けたもの・Vellis が付けたもの)。
    let c1 = server.start_agent(&p1, "claude");
    let c2 = server.start_agent(&p2, "claude --name 'mine'");
    let c3 = server.start_agent(&p3, "claude --name 's-multi'");
    let c4 = server.start_agent(&p4, "claude");
    let codex = server.start_agent(&p5, "codex");
    // p4 には下書きがある(そのペインだけ送らない)。
    server.raw(&["send-keys", "-t", &p4, "-l", "draft text"]);
    assert!(wait_until(WAIT, || server.last_prompt_line(&p4).as_deref() == Some("\u{276f} draft text")), "test setup: a draft in p4");
    let sessions = agents_json(vec![
        interactive(Some(c1.pid), Some("auto one"), Some("idle"), None),
        interactive(Some(c2.pid), Some("mine"), Some("idle"), None),
        interactive(Some(c3.pid), Some("s-multi"), Some("idle"), None),
        interactive(Some(c4.pid), Some("auto four"), Some("idle"), None),
    ]);

    let (to, report) = server.rename_and_report("s-multi", "multi-2", &sessions);
    assert!(wait_until(WAIT, || [&c1, &c2, &c3].iter().all(|c| !c.got().is_empty())), "typed into the three ready panes");
    std::thread::sleep(QUIET);
    for (label, c) in [("p1 (by hand)", &c1), ("p2 (the user's name)", &c2), ("p3 (Vellis's name)", &c3)] {
        assert_eq!(c.got(), vec![format!("/rename {to}")], "{label}: once");
    }
    assert_eq!(c4.got(), Vec::<String>::new(), "p4 has a draft: nothing");
    assert_eq!(codex.got(), Vec::<String>::new(), "Codex: nothing (契約7)");
    assert_eq!(server.last_prompt_line(&p4).as_deref(), Some("\u{276f} draft text"), "the draft is left as it was");
    assert_eq!(typed_of(&report), set(&[&p1, &p2, &p3]));
    assert_eq!(held_of(&report), BTreeMap::from([(p4.clone(), ClaudeRenameHoldReason::Draft)]), "Codex's pane is neither typed nor held");
}

// ---------------------------------------------------------------------------
// AC-116-5 送らなかったペインの理由(追従の結果)
// ---------------------------------------------------------------------------

#[test]
fn ac116_5_the_report_says_why_each_pane_got_nothing() {
    let server = FakeTmux::start("why");
    // 1 つ目のセッション: 送る・作業中・下書き・知らない状態。2 つ目: 許可を待つ・idle で waitingFor・状態が無い。
    let ok = server.session("s-why");
    let busy = server.split(&ok);
    let draft = server.split_h(&ok);
    let unknown = server.split_h(&busy);
    let perm = server.session("s-why-b");
    let odd = server.split(&perm);
    let nostatus = server.split_h(&perm);
    let a_ok = server.start_agent(&ok, "claude");
    let a_busy = server.start_agent(&busy, "claude");
    let a_perm = server.start_agent(&perm, "claude");
    let a_odd = server.start_agent(&odd, "claude");
    let a_draft = server.start_agent(&draft, "claude");
    let a_unknown = server.start_agent(&unknown, "claude");
    let a_nostatus = server.start_agent(&nostatus, "claude");
    server.raw(&["send-keys", "-t", &draft, "-l", "half a question"]);
    assert!(wait_until(WAIT, || server.last_prompt_line(&draft).as_deref() == Some("\u{276f} half a question")), "test setup: a draft");
    let sessions = agents_json(vec![
        interactive(Some(a_ok.pid), Some("ok"), Some("idle"), None),
        interactive(Some(a_busy.pid), Some("busy"), Some("busy"), None),
        interactive(Some(a_perm.pid), Some("perm"), Some("waiting"), Some("permission prompt")),
        interactive(Some(a_odd.pid), Some("odd"), Some("idle"), Some("dialog open")),
        interactive(Some(a_draft.pid), Some("draft"), Some("idle"), None),
        interactive(Some(a_unknown.pid), Some("unknown"), Some("starting"), None),
        interactive(Some(a_nostatus.pid), Some("nostatus"), None, None),
    ]);

    let (to, report) = server.rename_and_report("s-why", "why-2", &sessions);
    let (_, report_b) = server.rename_and_report("s-why-b", "why-b-2", &sessions);
    assert!(wait_until(WAIT, || !a_ok.got().is_empty()), "typed into the ready pane");
    std::thread::sleep(QUIET);
    assert_eq!(a_ok.got(), vec![format!("/rename {to}")]);
    assert_nothing_typed(&[
        ("busy", &a_busy),
        ("waiting for a permission", &a_perm),
        ("idle but waitingFor", &a_odd),
        ("a draft", &a_draft),
        ("an unknown status", &a_unknown),
        ("no status", &a_nostatus),
    ]);
    assert_eq!(typed_of(&report), set(&[&ok]));
    assert_eq!(
        held_of(&report),
        BTreeMap::from([
            (busy.clone(), ClaudeRenameHoldReason::Busy),
            (draft.clone(), ClaudeRenameHoldReason::Draft),
            (unknown.clone(), ClaudeRenameHoldReason::Unconfirmed),
        ]),
        "working → busy; a draft → draft; a status that cannot be told → unconfirmed"
    );
    assert!(report_b.typed.is_empty(), "{report_b:?}");
    assert_eq!(
        held_of(&report_b),
        BTreeMap::from([
            (perm.clone(), ClaudeRenameHoldReason::Busy),
            (odd.clone(), ClaudeRenameHoldReason::Busy),
            (nostatus.clone(), ClaudeRenameHoldReason::Unconfirmed),
        ]),
        "waiting for something (waitingFor) → busy; no status → unconfirmed"
    );
    assert_eq!(server.last_prompt_line(&draft).as_deref(), Some("\u{276f} half a question"), "the draft is left as it was");
}

#[test]
fn ac116_5_a_screen_without_the_input_mark_is_unconfirmed() {
    // 入力の欄(`❯` の行)が画面に無い → 下書きかどうかを確かめられない(読めない)。
    let server = FakeTmux::start("noinput");
    let pane = server.session("s-noinput");
    let quiet = server.launch(&pane, "claude-quiet", false);
    assert_eq!(parent_of(quiet.pid), Some(server.pane_pid(&pane)), "test setup: tied to the pane");
    assert!(wait_until(WAIT, || server.raw(&["capture-pane", "-p", "-t", &pane]).contains("starting up")), "test setup: its screen");
    assert_eq!(server.last_prompt_line(&pane), None, "test setup: no `❯` line on the screen");
    let sessions = agents_json(vec![interactive(Some(quiet.pid), Some("auto"), Some("idle"), None)]);
    let (_, report) = server.rename_and_report("s-noinput", "noinput-2", &sessions);
    std::thread::sleep(QUIET);
    assert!(!server.raw(&["capture-pane", "-p", "-t", &pane]).contains("/rename"), "nothing typed");
    assert!(report.typed.is_empty(), "{report:?}");
    assert_eq!(held_of(&report), BTreeMap::from([(pane.clone(), ClaudeRenameHoldReason::Unconfirmed)]));
}

#[test]
fn ac116_5_copy_mode_and_synchronize_panes_are_unconfirmed() {
    let server = FakeTmux::start("unsure");
    // copy-mode(⑤)
    let copy = server.session("s-copy");
    let a_copy = server.start_agent(&copy, "claude");
    server.raw(&["copy-mode", "-t", &copy]);
    assert_eq!(server.in_mode(&copy), "1", "test setup: copy-mode");
    // synchronize-panes(⑦)
    let sync = server.session("s-sync");
    let a_sync = server.start_agent(&sync, "claude");
    let _neighbour = server.split(&sync);
    server.raw(&["set-option", "-w", "-t", &sync, "synchronize-panes", "on"]);
    assert_eq!(server.synchronized(&sync), "1", "test setup: synchronize-panes on");
    let sessions = agents_json(vec![
        interactive(Some(a_copy.pid), Some("auto copy"), Some("idle"), None),
        interactive(Some(a_sync.pid), Some("auto sync"), Some("idle"), None),
    ]);

    let (_, copy_report) = server.rename_and_report("s-copy", "copy-2", &sessions);
    let (_, sync_report) = server.rename_and_report("s-sync", "sync-2", &sessions);
    assert_nothing_typed(&[("copy-mode", &a_copy), ("synchronize-panes", &a_sync)]);
    assert!(copy_report.typed.is_empty() && sync_report.typed.is_empty());
    assert_eq!(held_of(&copy_report), BTreeMap::from([(copy.clone(), ClaudeRenameHoldReason::Unconfirmed)]));
    assert_eq!(held_of(&sync_report), BTreeMap::from([(sync.clone(), ClaudeRenameHoldReason::Unconfirmed)]));
}

#[test]
fn ac116_5_claude_code_not_in_the_foreground_of_its_pane_is_unconfirmed() {
    // ⑥: Control + Z で止めてシェルに戻った。①②③⑤⑦ はそろっている。
    let server = FakeTmux::start("fg");
    let pane = server.session_with_arrow_prompt("s-tstp");
    let claude = server.start_agent(&pane, "claude");
    let (pgid, tpgid) = pgid_and_tpgid(claude.pid).expect("ps");
    assert_eq!(pgid, tpgid, "test setup: in the foreground at first");
    server.raw(&["send-keys", "-t", &pane, "C-z"]);
    assert!(
        wait_until(WAIT, || {
            process_state(claude.pid).starts_with('T')
                && pgid_and_tpgid(claude.pid).is_some_and(|(pg, tpg)| pg != tpg)
                && server.raw(&["capture-pane", "-p", "-t", &pane]).contains("Stopped")
                && prompt_input_is_empty(&server.raw(&["capture-pane", "-e", "-p", "-t", &pane]))
        }),
        "test setup: claude is stopped and the shell's `❯` prompt (an empty input box between two rules) is back"
    );
    assert_eq!(server.last_prompt_line(&pane).as_deref(), Some("\u{276f}"), "test setup: ③ holds (the shell's prompt is empty)");
    let sessions = agents_json(vec![interactive(Some(claude.pid), Some("auto"), Some("idle"), None)]);
    let (_, report) = server.rename_and_report("s-tstp", "tstp-2", &sessions);
    std::thread::sleep(QUIET);
    let screen = server.raw(&["capture-pane", "-p", "-t", &pane]);
    unsafe {
        libc::kill(claude.pid, libc::SIGKILL);
    }
    assert!(!screen.contains("/rename"), "nothing was typed into the shell: {screen}");
    assert!(report.typed.is_empty(), "{report:?}");
    assert_eq!(held_of(&report), BTreeMap::from([(pane.clone(), ClaudeRenameHoldReason::Unconfirmed)]));
}

#[test]
fn ac116_5_a_session_without_claude_code_holds_nothing() {
    let server = FakeTmux::start("none");
    let shell = server.session("s-shell");
    let codex_pane = server.session("s-codex");
    let codex = server.start_agent(&codex_pane, "codex");
    let busy_elsewhere_pane = server.session("s-busy-elsewhere");
    let busy_elsewhere = server.start_agent(&busy_elsewhere_pane, "claude");
    // 一覧にあるのは別のセッションの作業中の Claude Code だけ。
    let sessions = agents_json(vec![interactive(Some(busy_elsewhere.pid), Some("s-shell"), Some("busy"), None)]);

    let (_, shell_report) = server.rename_and_report("s-shell", "shell-2", &sessions);
    let (_, codex_report) = server.rename_and_report("s-codex", "codex-2", &sessions);
    assert_nothing_typed(&[("Codex", &codex), ("a Claude Code in another session", &busy_elsewhere)]);
    assert!(!server.raw(&["capture-pane", "-p", "-t", &shell]).contains("/rename"));
    for report in [&shell_report, &codex_report] {
        assert!(report.typed.is_empty() && report.held.is_empty(), "a shell only / Codex only: no line (契約6・7): {report:?}");
    }
    // 同じ名前への改名・空の一覧も、何も持たない。
    let (same, same_report) = server.rename_and_report("shell-2", " shell-2 ", &sessions);
    assert_eq!(same, "shell-2");
    assert!(same_report.typed.is_empty() && same_report.held.is_empty(), "{same_report:?}");
    let (_, empty_report) = server.rename_and_report("codex-2", "codex-3", &[]);
    assert!(empty_report.typed.is_empty() && empty_report.held.is_empty(), "{empty_report:?}");
    assert_eq!((empty_report.from.as_str(), empty_report.to.as_str()), ("codex-2", "codex-3"));
}

#[test]
fn ac116_5_the_follow_thread_hands_its_report_once_after_returning_at_once() {
    let server = FakeTmux::start("report");
    let pane = server.session("s-report");
    let a = server.start_agent(&pane, "claude");
    server.raw(&["send-keys", "-t", &pane, "-l", "draft"]);
    assert!(wait_until(WAIT, || server.last_prompt_line(&pane).as_deref() == Some("\u{276f} draft")), "test setup: a draft");
    let sessions = agents_json(vec![interactive(Some(a.pid), Some("auto"), Some("idle"), None)]);
    let to = server.client.rename_session_by_name("s-report", "report-2").expect("rename-session");

    let caller = std::thread::current().id();
    let reports: Arc<Mutex<Vec<(ClaudeRenameReport, std::thread::ThreadId)>>> = Arc::new(Mutex::new(Vec::new()));
    let sink = reports.clone();
    let slow_reader = move || {
        std::thread::sleep(Duration::from_millis(1000));
        Some(sessions)
    };
    let t0 = Instant::now();
    let handle = spawn_follow_claude_rename(
        server.client.clone(),
        "s-report".into(),
        to.clone(),
        slow_reader,
        parent_of,
        move |report| {
            sink.lock().unwrap().push((report.clone(), std::thread::current().id()));
        },
        |_| {},
    );
    assert!(t0.elapsed() < Duration::from_millis(500), "it returns at once (判断 17 のまま)");
    assert!(reports.lock().unwrap().is_empty(), "no report before the follow ran");
    let typed = handle.join().expect("the follow's thread ends");
    assert_eq!(typed, Vec::<String>::new());
    let got = reports.lock().unwrap().clone();
    assert_eq!(got.len(), 1, "the report is handed exactly once: {got:?}");
    let (report, thread) = &got[0];
    assert_ne!(*thread, caller, "on the follow's own thread");
    assert_eq!(report.from, "s-report");
    assert_eq!(report.to, to);
    assert!(report.typed.is_empty());
    assert_eq!(held_of(report), BTreeMap::from([(pane.clone(), ClaudeRenameHoldReason::Draft)]));

    // 一覧が読めない → 何も送らず、空の結果を 1 回(結び付きが分からないので知らせない)。
    let none: Arc<Mutex<Vec<ClaudeRenameReport>>> = Arc::new(Mutex::new(Vec::new()));
    let sink = none.clone();
    let to3 = server.client.rename_session_by_name(&to, "report-3").expect("rename-session");
    let typed = spawn_follow_claude_rename(
        server.client.clone(),
        to.clone(),
        to3.clone(),
        || None,
        parent_of,
        move |report| {
            sink.lock().unwrap().push(report.clone());
        },
        |_| {},
    )
    .join()
    .expect("ends");
    assert_eq!(typed, Vec::<String>::new());
    let got = none.lock().unwrap().clone();
    assert_eq!(got.len(), 1, "{got:?}");
    assert!(got[0].typed.is_empty() && got[0].held.is_empty(), "{got:?}");
    assert_eq!(a.got(), Vec::<String>::new());
}

#[test]
fn ac116_5_the_report_is_sent_to_the_page_in_this_shape() {
    let report = ClaudeRenameReport {
        from: "coo".into(),
        to: "coo-2".into(),
        typed: vec!["%3".into()],
        held: vec![
            ClaudeRenameHeld { pane: "%4".into(), reason: ClaudeRenameHoldReason::Busy },
            ClaudeRenameHeld { pane: "%5".into(), reason: ClaudeRenameHoldReason::Draft },
            ClaudeRenameHeld { pane: "%6".into(), reason: ClaudeRenameHoldReason::Unconfirmed },
        ],
    };
    assert_eq!(
        serde_json::to_value(&report).unwrap(),
        json!({
            "from": "coo",
            "to": "coo-2",
            "typed": ["%3"],
            "held": [
                { "pane": "%4", "reason": "busy" },
                { "pane": "%5", "reason": "draft" },
                { "pane": "%6", "reason": "unconfirmed" }
            ]
        }),
        "the payload of TMUX_CLAUDE_RENAME_HELD_EVENT (src/lib/claude-rename.ts TmuxClaudeRenameHeld)"
    );
    assert_eq!(TMUX_CLAUDE_RENAME_HELD_EVENT, "tmux_claude_rename_held");
    let ts = std::fs::read_to_string(manifest_dir().join("../src/lib/claude-rename.ts")).unwrap_or_default();
    assert!(ts.contains("'tmux_claude_rename_held'") || ts.contains("\"tmux_claude_rename_held\""), "the TS side has the same event name");
    assert_eq!(ClaudeRenameReport::default().typed, Vec::<String>::new());
}

// ---------------------------------------------------------------------------
// AC-116-6 Codex には送らず知らせない・Claude Code の側の名前で tmux の名前を変えない
// ---------------------------------------------------------------------------

#[test]
fn ac116_6_codex_beside_claude_code_gets_nothing_and_is_not_in_the_report() {
    let server = FakeTmux::start("codex");
    let p1 = server.session("s-mixed");
    let p2 = server.split(&p1);
    let claude = server.start_agent(&p1, "claude");
    let codex = server.start_agent(&p2, "codex");
    let sessions = agents_json(vec![interactive(Some(claude.pid), Some("auto"), Some("busy"), None)]);
    let (_, report) = server.rename_and_report("s-mixed", "mixed-2", &sessions);
    assert_nothing_typed(&[("Claude Code (busy)", &claude), ("Codex", &codex)]);
    assert_eq!(held_of(&report), BTreeMap::from([(p1.clone(), ClaudeRenameHoldReason::Busy)]), "Codex's pane is not held: {report:?}");
    assert!(report.typed.is_empty());
}

#[test]
fn ac116_6_the_tmux_name_stays_what_was_asked_after_claude_code_takes_another_name() {
    // 契約8: Claude Code の側の名前(一覧の name)が何であっても、tmux の名前は改名で決めたまま(合わせない)。tmux の改名を組む場所が
    // Rename Session… だけであることは acceptance_req113b.rs の `ac113_4_a_tmux_session_is_renamed_only_through_rename_session`(そのまま)。
    let server = FakeTmux::start("keep");
    let pane = server.session("s-keep");
    let claude = server.start_agent(&pane, "claude");
    let sessions = agents_json(vec![interactive(Some(claude.pid), Some("a very different name"), Some("idle"), None)]);
    let (to, _) = server.rename_and_report("s-keep", "keep-2", &sessions);
    assert!(wait_until(WAIT, || !claude.got().is_empty()), "typed");
    std::thread::sleep(QUIET);
    assert_eq!(server.session_of_pane(&pane), to, "the tmux name is the one asked for, not Claude Code's");
    let after = agents_json(vec![interactive(Some(claude.pid), Some("renamed by the user again"), Some("idle"), None)]);
    let report = follow_claude_rename(&server.client, &to, &to, &ClaudeRenameInput { sessions: &after, parent_of: &parent_of });
    assert!(report.is_empty(), "a follow with the same name does nothing");
    assert_eq!(server.session_of_pane(&pane), to);
}

// ---------------------------------------------------------------------------
// 配線(ソース走査・gate)
// ---------------------------------------------------------------------------

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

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

fn code_of(rel: &str) -> String {
    strip_line_comments(&std::fs::read_to_string(manifest_dir().join(rel)).unwrap_or_default())
}

fn matching_close(code: &str, open: usize) -> usize {
    let mut depth = 0usize;
    for (i, c) in code[open..].char_indices() {
        match c {
            '(' | '[' | '{' => depth += 1,
            ')' | ']' | '}' => {
                depth -= 1;
                if depth == 0 {
                    return open + i;
                }
            }
            _ => {}
        }
    }
    panic!("unbalanced bracket starting at byte {open}");
}

fn fn_body(code: &str, name: &str) -> String {
    let start = code.find(&format!("fn {name}(")).unwrap_or_else(|| panic!("source must define `fn {name}`"));
    let params_open = code[start..].find('(').expect("fn must take parameters") + start;
    let params_close = matching_close(code, params_open);
    let open = code[params_close..].find('{').expect("fn must have a body") + params_close;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
}

#[test]
fn ac116_5_tmux_rename_session_tells_every_window_what_was_held_without_waiting() {
    let code = code_of("src/commands/tmux.rs");
    let body = fn_body(&code, "tmux_rename_session");
    let spawn = body.find("spawn_follow_claude_rename(").unwrap_or_else(|| panic!("the follow still runs on its own thread: {body}"));
    let args_open = spawn + "spawn_follow_claude_rename".len();
    let args = &body[args_open..=matching_close(&body, args_open)];
    assert!(args.contains("read_claude_sessions_now("), "the list is read anew on the follow's thread (判断 17): {args}");
    assert!(args.contains("TMUX_CLAUDE_RENAME_HELD_EVENT"), "the report goes to the page through the event: {args}");
    assert!(args.contains(".emit("), "to every window (the page tells which surface renamed by `from`): {args}");
    assert!(args.contains("held.is_empty()"), "only when a pane was held: {args}");
    assert!(!body.contains("emit_to("), "a broadcast, not emit_to (要件95c)");
    assert!(!body.contains(".join("), "the answer does not wait for the follow: {body}");
    assert!(body.contains("TMUX_SESSION_RENAMED_EVENT"), "the rename itself is told as before");
    let module = code_of("src/tmux/mod.rs");
    assert!(module.contains("pub const TMUX_CLAUDE_RENAME_HELD_EVENT"), "src/tmux/mod.rs defines the event name");
}

#[test]
fn ac116_1_the_agents_window_may_rename_a_tmux_session_and_nothing_more_of_tmux() {
    // Agents の窓の Rename Session… は、Agents のパネル・tmux のパネルと同じ tmux_rename_session を呼ぶ(契約1・2)。
    assert!(app_command_allowed(AGENTS_WINDOW_LABEL, "tmux_rename_session"), "the gate lets the Agents window rename");
    assert_eq!(AGENTS_WINDOW_COMMANDS.iter().filter(|c| **c == "tmux_rename_session").count(), 1, "listed once");
    assert_eq!(AGENTS_WINDOW_COMMANDS.last(), Some(&"tmux_rename_session"), "added at the end");
    for cmd in ["tmux_list", "tmux_open", "tmux_new_session", "tmux_kill_session", "tmux_scroll", "tmux_reveal", "tmux_pane_path", "terminal_spawn"] {
        assert!(!app_command_allowed(AGENTS_WINDOW_LABEL, cmd), "{cmd} stays closed to the Agents window");
    }
    for label in [AGENTS_WINDOW_LABEL, "main", "vellis-1", "vellis-42"] {
        assert!(rename_session_allowed(label), "{label} may call tmux_rename_session");
    }
    for label in ["usage", "print-1", "web-1", "vellis-", "", "agents-2"] {
        assert!(!rename_session_allowed(label), "{label:?} may not");
    }
    let code = code_of("src/commands/tmux.rs");
    let body = fn_body(&code, "tmux_rename_session");
    let first = body.trim_start_matches('{').trim_start();
    assert!(first.starts_with("let label = rename_caller(&window)?"), "tmux_rename_session checks its caller first, the Agents window allowed: {first:.80}");
    let caller = fn_body(&code, "rename_caller");
    assert!(caller.contains("rename_session_allowed("), "rename_caller decides with rename_session_allowed: {caller}");
    let allowed = fn_body(&code, "rename_session_allowed");
    assert!(allowed.contains("terminal_allowed(") && allowed.contains("is_agents_window("), "the document windows and the Agents window: {allowed}");
    // 要件113 ステージ2 で改めた(2026-12-23・仕様の変更に合わせる。根拠= req-113.md 契約8・AC-113-7、req-116.md (g)「リモートは要件113 の
    // ステージ2 で」)。前= ssh の root の窓を `TMUX_REMOTE_ROOT_MESSAGE` で断る・後= 断らず、窓の root の接続先で改名する。
    assert!(!body.contains("TMUX_REMOTE_ROOT_MESSAGE"), "an ssh root's window renames on its machine (要件113 ステージ2)");
}

#[test]
fn decision13_a_rename_wakes_the_agents_poller_without_waiting_for_the_follow() {
    // 判断の記録 13 ①: 行の名前は Agents のポーリングがためた一覧から来る。改名のあとすぐ読み直させて、新しい名前の行を早く出す。
    let code = code_of("src/commands/tmux.rs");
    let body = fn_body(&code, "tmux_rename_session");
    let renamed = body.find("rename_session_by_name(").expect("the rename itself");
    let wake = body.find("wake_agents_poller(").unwrap_or_else(|| panic!("tmux_rename_session wakes the Agents poller: {body}"));
    assert!(wake > renamed, "after the rename: {body}");
    assert_eq!(body.matches("wake_agents_poller(").count(), 1, "once");
    let spawn = body.find("spawn_follow_claude_rename(").expect("the follow");
    let args_open = spawn + "spawn_follow_claude_rename".len();
    let args_close = matching_close(&body, args_open);
    assert!(!(args_open..args_close).contains(&wake), "not on the follow's thread (the wake does not wait for the follow): {body}");
    assert!(!body.contains(".join("), "the answer still does not wait for the follow");

    let agents_mod = code_of("src/agents/mod.rs");
    assert!(
        agents_mod.lines().any(|l| l.trim_start().starts_with("pub use") && l.contains("wake_agents_poller")),
        "crate::agents::wake_agents_poller is there (like read_claude_sessions_now)"
    );
    let dir = manifest_dir().join("src/agents");
    let defined: Vec<String> = std::fs::read_dir(&dir)
        .expect("src/agents")
        .flatten()
        .filter(|e| e.path().extension().is_some_and(|x| x == "rs"))
        .map(|e| strip_line_comments(&std::fs::read_to_string(e.path()).unwrap_or_default()))
        .filter(|c| c.contains("pub fn wake_agents_poller("))
        .collect();
    assert_eq!(defined.len(), 1, "wake_agents_poller is defined once under src/agents");
    let wake_body = fn_body(&defined[0], "wake_agents_poller");
    assert!(wake_body.contains("try_state::<AgentsState>()"), "without the Agents state (tests, early start) it does nothing: {wake_body}");
    assert!(wake_body.contains(".wake(false)"), "it wakes the poller (not as the Agents window shown): {wake_body}");
}
