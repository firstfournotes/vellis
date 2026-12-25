//! 要件113 ステージ2(ssh の root の窓)の受け入れテスト(`acceptance_req113s2a.rs`・`s2b.rs`・`s2c.rs`)が共に使う、接続先の代わり。
//! test-writer 2026-12-23。
//!
//! sshd は使わない。一時の HOME(`Remote`)で、決まった形のコマンドを `<シェル> -c <コマンド>`(sshd が利用者のログインシェルにさせるのと
//! 同じ形)で本当に動かす。
//! - `$HOME/.local/bin/tmux`= 本物の tmux を包んだ台本。受けた引数を `$HOME/calls` に書いてから、`TMUX_TMPDIR=$HOME/s`・`TMUX` なし・
//!   `-f $HOME/tmux.conf` で本物へ渡す。**利用者の tmux のサーバーには決して届かない**(ソケットは一時の HOME の下だけ)。Drop で
//!   このサーバーだけを `kill-server` する
//! - `$HOME/.local/bin/claude`・`codex`= 偽のエージェント。`claude agents --json` は `$HOME/agents.json` を出す。ほかは Claude Code に
//!   似た画面(2 本の罫線の間の入力の欄)を出し、打たれて届いた行を書き留める
//! - ペインのシェル(default-shell)は `env -i` の台本。PATH は偽の bin が先・由谷の設定を読まない
//! - 印のファイル: `tmux-version`(`tmux -V` の答えを替える)・`tmux-version-fails`(`-V` が失敗する)・`tmux-hangs`(その中に書いた
//!   サブコマンドに答えない)・`tmux-stub`(本物へ渡さず、`new-session` に `$7`・`capture-pane` に変わらないプロンプトを答える)・
//!   `agents-fails`(`claude agents` が失敗する)・`faint`(入力の欄に薄い例文を出す)・`linux`(端末の名前を Linux の形 `pts/N` で答える)
#![allow(dead_code)]

use std::cell::RefCell;
use std::future::{ready, Future, Ready};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use serde_json::{json, Map, Value};

use vellis_lib::agents::remote::RemoteFailure;
use vellis_lib::tmux::{tmux_clean_env, TMUX_FALLBACK_PATHS};

pub const WAIT: Duration = Duration::from_secs(10);
/// 送らない側を見るときに待つ間(届くならこの間に届く)。
pub const QUIET: Duration = Duration::from_millis(1500);
pub const PROMPT: char = '\u{276f}';
/// 窓の root のホスト。コマンドの中に出てはいけない(接続の行き先だけに使う)。
pub const HOST: &str = "alice@nas113:2222";
/// 決まった 1 行(手元のステージ1 と同じ。名前は入らない)。
pub const CLAUDE_LINE: &str = "claude --name \"$VELLIS_CLAUDE_NAME\"";

/// シェルに解釈されたら `pwned` というファイルができる名前(acceptance_req113a.rs の SHELL_NAMES と同じ。要件95 の直し方で変わらない。
/// 最後の `;` は tmux が区切りとして読む不具合 #1050 があるので使わない)。
pub const SHELL_NAMES: [&str; 12] = [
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

pub const SH_PANES: &str = "PS1='$ ' /bin/sh -i";
pub const BASH_PANES: &str = "PS1='$ ' /bin/bash --norc --noprofile -i";
pub const ZSH_PANES: &str = "PS1='$ ' /bin/zsh -f -i";

pub fn real_tmux() -> PathBuf {
    TMUX_FALLBACK_PATHS
        .iter()
        .map(PathBuf::from)
        .find(|p| p.is_file())
        .expect("tmux is installed at /opt/homebrew/bin/tmux or /usr/local/bin/tmux on this Mac and the CI runner")
}

pub fn wait_until(timeout: Duration, mut cond: impl FnMut() -> bool) -> bool {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if cond() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    cond()
}

pub fn sh_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}

pub fn s(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| s.to_string()).collect()
}

pub fn write_script(path: &Path, body: &str) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::write(path, body).expect("write script");
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).expect("chmod 755");
}

pub fn arg_after<'a>(call: &'a [String], flag: &str) -> Option<&'a str> {
    call.iter().position(|w| w == flag).and_then(|at| call.get(at + 1)).map(String::as_str)
}

/// コマンドの頭の `vl_…='…'` の行(値)と、その後の本体(固定の部分)。
pub fn head_and_body(command: &str) -> (Vec<String>, String) {
    let is_value = |line: &str| {
        line.split_once('=').is_some_and(|(var, value)| {
            var.starts_with("vl_")
                && var.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
                && value.starts_with('\'')
                && value.ends_with('\'')
                && value.len() >= 2
        })
    };
    let head: Vec<String> = command.lines().take_while(|l| is_value(l)).map(str::to_string).collect();
    let body = command.lines().skip(head.len()).collect::<Vec<_>>().join("\n");
    (head, body)
}

pub fn block_on<F: Future>(future: F) -> F::Output {
    tokio::runtime::Builder::new_current_thread().enable_all().build().expect("a runtime").block_on(future)
}

/// 偽のエージェントが動いた 1 回。
#[derive(Clone, Debug)]
pub struct Agent {
    pub prog: String,
    pub pid: i32,
    pub cwd: String,
    pub args: Vec<String>,
    file: PathBuf,
}

impl Agent {
    /// このエージェントに打たれて届いた行。
    pub fn got(&self) -> Vec<String> {
        let mut got = self.file.as_os_str().to_owned();
        got.push(".got");
        std::fs::read_to_string(PathBuf::from(got)).map(|t| t.lines().map(str::to_string).collect()).unwrap_or_default()
    }
}

pub struct Remote {
    _dir: tempfile::TempDir,
    pub home: PathBuf,
    /// sshd がコマンドを動かすシェル(利用者のログインシェル)。
    pub shell: &'static str,
    pub watchdog_secs: &'static str,
}

impl Remote {
    pub fn new() -> Self {
        Self::with("/bin/sh", SH_PANES)
    }

    /// コマンドを動かすシェルと、ペインの対話のシェルの起動の語。
    pub fn with(shell: &'static str, panes: &str) -> Self {
        // ソケットのパスの長さの上限(104)に収まるよう /tmp の下の短い名前。
        let dir = tempfile::Builder::new().prefix("v113").tempdir_in("/tmp").expect("the remote's home");
        let home = dir.path().canonicalize().unwrap();
        let bin = home.join(".local/bin");
        for d in [bin.clone(), home.join("s"), home.join("runs"), home.join("w")] {
            std::fs::create_dir_all(d).unwrap();
        }
        let h = sh_quote(&home.to_string_lossy());
        write_script(
            &bin.join("tmux"),
            &format!(
                r#"#!/bin/sh
H={h}
for a in "$@"; do printf '%s\0' "$a" >> "$H/calls"; done
printf '\036\0' >> "$H/calls"
sub=$1
[ "$sub" = "-u" ] && sub=$2
if [ -f "$H/tmux-hangs" ] && [ "$(cat "$H/tmux-hangs")" = "$sub" ]; then exec /bin/sleep 60; fi
if [ "$sub" = "-V" ]; then
  if [ -f "$H/tmux-version-fails" ]; then echo "tmux: unknown option -- V" >&2; exit 1; fi
  if [ -f "$H/tmux-version" ]; then cat "$H/tmux-version"; exit 0; fi
fi
if [ -f "$H/tmux-stub" ]; then
  case "$sub" in
    new-session) printf '$7\n' ;;
    capture-pane) printf 'g113$ \n' ;;
  esac
  exit 0
fi
unset TMUX TMUX_PANE
TMUX_TMPDIR="$H/s"
export TMUX_TMPDIR
if [ -f "$H/linux" ]; then
  case "$*" in
    *pane_tty*) {tmux} -f "$H/tmux.conf" "$@" | /usr/bin/sed 's#ttys0*\([0-9]\)#pts/\1#g'; exit 0 ;;
  esac
fi
exec {tmux} -f "$H/tmux.conf" "$@"
"#,
                tmux = sh_quote(&real_tmux().to_string_lossy())
            ),
        );
        for prog in ["claude", "codex"] {
            write_script(
                &bin.join(prog),
                &format!(
                    r#"#!/bin/sh
H={h}
if [ "{prog}" = claude ] && [ "$1" = agents ]; then
  if [ -f "$H/agents-fails" ]; then echo "error: could not read" >&2; exit 1; fi
  if [ -f "$H/agents.json" ]; then cat "$H/agents.json"; else printf '[]\n'; fi
  exit 0
fi
if [ "$1" = "--version" ]; then echo "2.1.200 (Claude Code)"; exit 0; fi
f=$(/usr/bin/mktemp "$H/runs/{prog}.XXXXXX") || exit 1
printf '%s\n' "$$" "$PWD" "$@" > "$f.new" && /bin/mv "$f.new" "$f"
r='──────'
e=''
[ -f "$H/faint" ] && e=$(printf '\033[2mTry "fix lint errors"\033[22m')
printf '%s\n' '❯ earlier question' '  an earlier answer'
while :; do
  printf '%s\n❯ %s\n%s\n\033[2A\r\033[2C' "$r" "$e" "$r"
  IFS= read -r line || exec /bin/sleep 600
  printf '%s\n' "$line" >> "$f.got"
done
"#
                ),
            );
        }
        std::fs::write(home.join(".profile"), "PATH=\"$HOME/.local/bin:$PATH\"\nexport PATH\n").unwrap();
        let pane_shell = home.join("pane-shell");
        let env = format!(
            "/usr/bin/env -i PATH={h}/.local/bin:/usr/bin:/bin HOME={h} ZDOTDIR={h} LANG=en_US.UTF-8 TERM=\"${{TERM:-xterm-256color}}\" \
             ${{VELLIS_CLAUDE_NAME+\"VELLIS_CLAUDE_NAME=$VELLIS_CLAUDE_NAME\"}}"
        );
        write_script(&pane_shell, &format!("#!/bin/sh\nif [ \"$1\" = \"-c\" ]; then exec {env} /bin/sh -c \"$2\"; fi\nexec {env} {panes}\n"));
        std::fs::write(
            home.join("tmux.conf"),
            format!("set -g default-shell {h}/pane-shell\nset -g default-size 160x60\n"),
        )
        .unwrap();
        Remote { _dir: dir, home, shell, watchdog_secs: "10" }
    }

    // ---- 印のファイル ----

    pub fn mark(&self, name: &str, text: &str) {
        std::fs::write(self.home.join(name), text).unwrap();
    }

    pub fn unmark(&self, name: &str) {
        let _ = std::fs::remove_file(self.home.join(name));
    }

    /// 接続先が Linux のときの端末の名前(`#{pane_tty}`= `/dev/pts/N`・`ps`= `pts/N`)にする。
    pub fn like_linux(&self) {
        self.mark("linux", "");
        write_script(
            &self.home.join(".local/bin/ps"),
            "#!/bin/sh\n/bin/ps \"$@\" | /usr/bin/sed 's#ttys0*\\([0-9]\\)#pts/\\1#g'\n",
        );
    }

    pub fn folder(&self, name: &str) -> String {
        let path = self.home.join("w").join(name);
        std::fs::create_dir_all(&path).unwrap();
        path.to_str().unwrap().to_string()
    }

    /// 名前や値がコマンドとして動いた跡(`pwned…` のファイル)。
    pub fn pwned(&self) -> Vec<String> {
        let mut dirs = vec![self.home.clone(), self.home.join("w")];
        dirs.extend(std::fs::read_dir(self.home.join("w")).unwrap().flatten().map(|e| e.path()).filter(|p| p.is_dir()));
        dirs.iter()
            .flat_map(|dir| std::fs::read_dir(dir).unwrap())
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|name| name.starts_with("pwned"))
            .collect()
    }

    // ---- 決まった形のコマンドを動かす ----

    /// `<shell> -c <command>` の 1 回の標準出力。
    pub fn sh(&self, command: &str) -> String {
        let mut child = Command::new(self.shell)
            .arg("-c")
            .arg(command)
            .env_clear()
            .env("HOME", &self.home)
            .env("ZDOTDIR", &self.home)
            .env("SHELL", "/bin/sh")
            .env("PATH", "/usr/bin:/bin")
            .env("LANG", "en_US.UTF-8")
            .env("TERM", "dumb")
            .env("TMUX_TMPDIR", self.home.join("s"))
            .env("VELLIS_TMUX_WATCHDOG_SECS", self.watchdog_secs)
            .current_dir(&self.home)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn the shell");
        let mut out = child.stdout.take().unwrap();
        let (tx, rx) = mpsc::channel::<Vec<u8>>();
        std::thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = out.read_to_end(&mut buf);
            let _ = tx.send(buf);
        });
        let started = Instant::now();
        let mut finished = false;
        while started.elapsed() < Duration::from_secs(40) {
            if child.try_wait().unwrap().is_some() {
                finished = true;
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        if !finished {
            let _ = child.kill();
        }
        let _ = child.wait();
        assert!(finished, "{}: the fixed command finishes on its own", self.shell);
        String::from_utf8_lossy(&rx.recv_timeout(Duration::from_secs(5)).unwrap_or_default()).into_owned()
    }

    /// 包みの tmux が受けた呼び出し(先頭の `-u` は外す)。
    pub fn calls(&self) -> Vec<Vec<String>> {
        let raw = std::fs::read(self.home.join("calls")).unwrap_or_default();
        let mut calls: Vec<Vec<String>> = Vec::new();
        let mut current: Vec<String> = Vec::new();
        for word in raw.split(|b| *b == 0) {
            let word = String::from_utf8_lossy(word).into_owned();
            if word == "\u{1e}" {
                if current.first().is_some_and(|w| w == "-u") {
                    current.remove(0);
                }
                calls.push(std::mem::take(&mut current));
            } else {
                current.push(word);
            }
        }
        calls
    }

    pub fn calls_of(&self, sub: &str) -> Vec<Vec<String>> {
        self.calls().into_iter().filter(|c| c.first().is_some_and(|w| w == sub)).collect()
    }

    pub fn forget_calls(&self) {
        self.unmark("calls");
    }

    // ---- 試験の用意と観察(この接続先のサーバーにだけ、本物の tmux を直に) ----

    pub fn try_tmux(&self, args: &[&str]) -> Output {
        Command::new(real_tmux())
            .arg("-u")
            .arg("-f")
            .arg(self.home.join("tmux.conf"))
            .args(args)
            .env_clear()
            .envs(tmux_clean_env())
            .env("HOME", &self.home)
            .env("TMUX_TMPDIR", self.home.join("s"))
            .env_remove("TMUX")
            .current_dir(&self.home)
            .stdin(Stdio::null())
            .output()
            .expect("run tmux")
    }

    pub fn tmux(&self, args: &[&str]) -> String {
        let out = self.try_tmux(args);
        assert!(out.status.success(), "tmux {args:?}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).trim_end_matches('\n').to_string()
    }

    /// 新しいセッション `name`(シェルのペイン 1 つ)の (セッションの id, ペインの id)。
    pub fn session(&self, name: &str) -> (String, String) {
        let ids = self.tmux(&["new-session", "-d", "-P", "-F", "#{session_id} #{pane_id}", "-s", name, "-c", &self.folder("proj")]);
        let (session, pane) = ids.split_once(' ').expect("two ids");
        assert!(wait_until(WAIT, || self.screen(pane).contains('$')), "test setup: the shell of {name} is ready");
        (session.to_string(), pane.to_string())
    }

    pub fn split(&self, target: &str) -> String {
        let pane = self.tmux(&["split-window", "-d", "-P", "-F", "#{pane_id}", "-t", target]);
        assert!(wait_until(WAIT, || self.screen(&pane).contains('$')), "test setup: the shell of {pane} is ready");
        pane
    }

    pub fn screen(&self, target: &str) -> String {
        self.tmux(&["capture-pane", "-p", "-t", target])
    }

    pub fn show(&self, target: &str, format: &str) -> String {
        self.tmux(&["display-message", "-p", "-t", target, format])
    }

    pub fn session_names(&self) -> Vec<String> {
        let mut names: Vec<String> = self.tmux(&["list-sessions", "-F", "#{session_name}"]).lines().map(str::to_string).collect();
        names.sort();
        names
    }

    /// 画面で最後の `❯` の行(前後の空白を取る)。
    pub fn last_prompt_line(&self, target: &str) -> Option<String> {
        self.screen(target).lines().map(str::trim).filter(|l| l.starts_with(PROMPT)).last().map(str::to_string)
    }

    /// 偽のエージェントが動いた回。
    pub fn runs(&self) -> Vec<Agent> {
        let mut runs: Vec<Agent> = std::fs::read_dir(self.home.join("runs"))
            .unwrap()
            .flatten()
            .filter_map(|entry| {
                let file = entry.file_name().to_string_lossy().into_owned();
                let (prog, rest) = file.split_once('.')?;
                if rest.contains('.') {
                    return None; // `<run>.got`・`<run>.new`
                }
                let text = std::fs::read_to_string(entry.path()).ok()?;
                let mut lines = text.lines().map(str::to_string);
                let pid = lines.next()?.parse().ok()?;
                let cwd = lines.next()?;
                Some(Agent { prog: prog.to_string(), pid, cwd, args: lines.collect(), file: entry.path() })
            })
            .collect();
        runs.sort_by_key(|r| r.pid);
        runs
    }

    pub fn runs_of(&self, prog: &str) -> Vec<Agent> {
        self.runs().into_iter().filter(|r| r.prog == prog).collect()
    }

    /// `target` のペインのシェルに `line` を打って偽のエージェントを起こす。画面に入力の欄が出るまで待つ。
    pub fn start_agent(&self, target: &str, line: &str) -> Agent {
        let before: Vec<PathBuf> = self.runs().into_iter().map(|r| r.file).collect();
        self.tmux(&["send-keys", "-t", target, "-l", line]);
        self.tmux(&["send-keys", "-t", target, "Enter"]);
        let agent = self.new_run(&before, line);
        self.wait_for_input(target);
        agent
    }

    pub fn new_run(&self, before: &[PathBuf], label: &str) -> Agent {
        let mut found: Option<Agent> = None;
        assert!(
            wait_until(WAIT, || {
                found = self.runs().into_iter().find(|r| !before.contains(&r.file));
                found.is_some()
            }),
            "test setup: `{label}` started"
        );
        found.unwrap()
    }

    pub fn wait_for_input(&self, target: &str) {
        assert!(
            wait_until(WAIT, || {
                let screen = self.screen(target);
                let lines: Vec<&str> = screen.lines().map(str::trim_end).filter(|l| !l.is_empty()).collect();
                lines.len() >= 3 && lines[lines.len() - 1].starts_with('\u{2500}') && lines[lines.len() - 2].starts_with(PROMPT)
            }),
            "test setup: the input box of {target} is drawn: {}",
            self.screen(target)
        );
    }

    /// 接続先の `claude agents --json` の答え。
    pub fn list_agents(&self, items: Vec<Value>) {
        self.mark("agents.json", &serde_json::to_string(&Value::Array(items)).unwrap());
    }

    /// ペインに下書きを打つ(Enter なし)。
    pub fn draft(&self, target: &str, text: &str) {
        self.tmux(&["send-keys", "-t", target, "-l", text]);
        assert!(
            wait_until(WAIT, || self.last_prompt_line(target).is_some_and(|l| l == format!("{PROMPT} {text}"))),
            "test setup: a draft: {}",
            self.screen(target)
        );
    }
}

impl Drop for Remote {
    fn drop(&mut self) {
        // この接続先のサーバーだけ(ソケットは一時の HOME の下)。
        assert!(self.home.starts_with("/private/tmp") || self.home.starts_with("/tmp"));
        let _ = self.try_tmux(&["kill-server"]);
    }
}

/// `claude agents --json` の対話のセッション 1 つ。`None` の欄は JSON に書かない。
pub fn interactive(pid: Option<i32>, name: Option<&str>, status: Option<&str>, waiting_for: Option<&str>) -> Value {
    let mut obj = Map::new();
    obj.insert("kind".into(), json!("interactive"));
    if let Some(pid) = pid {
        obj.insert("pid".into(), json!(pid));
        obj.insert("sessionId".into(), json!(format!("{pid:08}-1111-4111-8111-111111111111")));
    }
    obj.insert("cwd".into(), json!("/srv/alice/proj"));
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

pub fn idle(agent: &Agent, name: &str) -> Value {
    interactive(Some(agent.pid), Some(name), Some("idle"), None)
}

// ---------------------------------------------------------------------------
// 接続の代わり(`run`): コマンドを書き留めて、接続先で動かす
// ---------------------------------------------------------------------------

type Hook<'a> = Box<dyn Fn(&Remote) + 'a>;
type Break<'a> = Box<dyn Fn(&str) -> Option<RemoteFailure> + 'a>;

/// 製品の `run_remote(host, command)` の代わり。`before(needle, hook)` は、`needle` を含むコマンドが届いたとき、動かす直前に 1 回だけ
/// 接続先の状態を変える。`failing` は、答えが Some のコマンドを動かさずに接続の失敗にする。
pub struct Connection<'a> {
    pub remote: &'a Remote,
    pub commands: RefCell<Vec<String>>,
    hook: RefCell<Option<(String, Hook<'a>)>>,
    fail: Option<Break<'a>>,
}

impl<'a> Connection<'a> {
    pub fn new(remote: &'a Remote) -> Self {
        Connection { remote, commands: RefCell::new(Vec::new()), hook: RefCell::new(None), fail: None }
    }

    pub fn before(self, needle: &str, hook: impl Fn(&Remote) + 'a) -> Self {
        *self.hook.borrow_mut() = Some((needle.to_string(), Box::new(hook)));
        self
    }

    pub fn failing(mut self, fail: impl Fn(&str) -> Option<RemoteFailure> + 'a) -> Self {
        self.fail = Some(Box::new(fail));
        self
    }

    /// 1 回の接続の答え。頭に接続先のあいさつの行を足す(rc ファイルの出力が混ざっても読めること)。
    pub fn run(&self, command: String) -> Ready<Result<String, RemoteFailure>> {
        self.commands.borrow_mut().push(command.clone());
        if let Some(failure) = self.fail.as_ref().and_then(|f| f(&command)) {
            return ready(Err(failure));
        }
        let due = self.hook.borrow().as_ref().is_some_and(|(needle, _)| command.contains(needle.as_str()));
        if due {
            let (_, hook) = self.hook.borrow_mut().take().unwrap();
            hook(self.remote);
        }
        ready(Ok(format!("Welcome to nas113\n{}", self.remote.sh(&command))))
    }

    /// `before` の仕掛けがまだ動いていない(= そのコマンドが届かなかった)。
    pub fn hook_left(&self) -> bool {
        self.hook.borrow().is_some()
    }

    pub fn commands_with(&self, needle: &str) -> Vec<String> {
        self.commands.borrow().iter().filter(|c| c.contains(needle)).cloned().collect()
    }

    /// ホストの名前がどのコマンドにも入っていない(接続の行き先だけに使う)。
    pub fn assert_no_host(&self) {
        for command in self.commands.borrow().iter() {
            assert!(!command.contains("nas113") && !command.contains("alice"), "the host never goes into a command: {command}");
        }
    }
}

// ---------------------------------------------------------------------------
// ソースの走査
// ---------------------------------------------------------------------------

pub fn src_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("src")
}

pub fn strip_line_comments(src: &str) -> String {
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

/// `open` の括弧を閉じる位置(閉じていなければ None)。
fn matching_close(code: &str, open: usize) -> Option<usize> {
    let mut depth = 0usize;
    for (i, c) in code[open..].char_indices() {
        match c {
            '(' | '[' | '{' => depth += 1,
            ')' | ']' | '}' => {
                depth = depth.checked_sub(1)?;
                if depth == 0 {
                    return Some(open + i);
                }
            }
            _ => {}
        }
    }
    None
}

/// コードにある関数 1 つ。
#[derive(Clone, Debug)]
pub struct Func {
    pub name: String,
    pub params: String,
    pub body: String,
}

pub fn functions(code: &str) -> Vec<Func> {
    let mut out = Vec::new();
    for (at, _) in code.match_indices("fn ") {
        if code[..at].chars().next_back().is_some_and(|c| c.is_alphanumeric() || c == '_') {
            continue;
        }
        let name: String = code[at + 3..].chars().take_while(|c| c.is_alphanumeric() || *c == '_').collect();
        if name.is_empty() {
            continue;
        }
        let Some(open) = code[at..].find('(').map(|i| at + i) else { continue };
        let Some(close) = matching_close(code, open) else { continue };
        let rest = &code[close..];
        let Some(brace) = rest.find('{') else { continue };
        if rest.find(';').is_some_and(|semi| semi < brace) {
            continue;
        }
        let brace = close + brace;
        let Some(end) = matching_close(code, brace) else { continue };
        out.push(Func { name, params: code[open + 1..close].to_string(), body: code[brace + 1..end].to_string() });
    }
    out
}

pub fn function(code: &str, name: &str) -> Func {
    functions(code).into_iter().find(|f| f.name == name).unwrap_or_else(|| panic!("source must define `fn {name}`"))
}

/// `name` の本体に、同じファイルの中で呼んでいる関数の本体を `depth` 段まで足したもの。
pub fn expanded(code: &str, name: &str, depth: usize) -> String {
    let all = functions(code);
    let mut seen = vec![name.to_string()];
    let mut text = function(code, name).body;
    for _ in 0..depth {
        let next: Vec<Func> = all.iter().filter(|f| !seen.contains(&f.name) && calls(&text, &f.name)).cloned().collect();
        if next.is_empty() {
            break;
        }
        for f in next {
            seen.push(f.name);
            text.push('\n');
            text.push_str(&f.body);
        }
    }
    text
}

/// `text` の中で `name(` を呼んでいる(`other_name(` は数えない)。
pub fn calls(text: &str, name: &str) -> bool {
    text.match_indices(&format!("{name}(")).any(|(at, _)| !text[..at].chars().next_back().is_some_and(|c| c.is_alphanumeric() || c == '_'))
}

pub fn rust_files(dir: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    for entry in std::fs::read_dir(dir).expect("read src").flatten() {
        let path = entry.path();
        if path.is_dir() {
            out.extend(rust_files(&path));
        } else if path.extension().is_some_and(|e| e == "rs") {
            out.push(path);
        }
    }
    out
}

pub fn code_of(rel: &str) -> String {
    strip_line_comments(&std::fs::read_to_string(src_dir().join(rel)).unwrap_or_default())
}
