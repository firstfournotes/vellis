//! 要件113 ステージ1(手元の窓)の受け入れテスト — Rename Session… のあとの Claude Code の名前の追従と、名前を付けない・変えない側
//! (docs/requirements/req-113.md 契約3・4・5・6・AC-113-3・4・6)。起動の側(契約1・2)は acceptance_req113a.rs。
//!
//! 実際の tmux は**試験用のソケット**(`tmux -L req113b-<pid>-<名前> -f /dev/null`)だけで動かし、Drop で `kill-server` する。
//! `claude agents --json` は本物を呼ばず、テストが組んだ JSON の文字列を `parse_agents_json` で読んだもの(偽の `claude agents --json`)。
//! ペインの中の `claude`・`codex` は偽の台本で、Claude Code に似た画面(前の発言の `❯` の行・罫線・入力の欄の `❯ `)を出し、
//! 打たれた行を 1 行ずつファイルに書く(本物の Claude Code・由谷の tmux には触れない)。
//!
//! ## 実装への契約(test-writer 2026-12-14。implementer はこれに従う)
//! 新しいモジュール `vellis_lib::tmux::claude_rename`:
//! ```ignore
//! pub fn rename_line(name: &str) -> String;                 // `/rename <name>`(ほかの文字を混ぜない)
//! pub fn prompt_input_is_empty(screen: &str) -> bool;       // 契約3 の ③(下)
//! pub struct ClaudeRenameInput<'a> {
//!     pub sessions: &'a [ClaudeSession],                    // `claude agents --json`(改名の直前か直後に読んだもの)
//!     pub parent_of: &'a dyn Fn(i32) -> Option<i32>,        // プロセスの親(実物= agents::process の facts_of の parent)
//! }
//! pub fn follow_claude_rename(client: &TmuxClient, from: &str, to: &str, input: &ClaudeRenameInput<'_>);  // 戻り値の型は自由
//! ```
//! - `follow_claude_rename`: tmux のセッションが `from` から `to` に改名された**後**に 1 回だけ呼ぶ(`to` = `rename_session_by_name` の答え=
//!   直した名前)。`from == to` なら何もしない。`to` のセッションのペインごとに、次の 4 つがそろったときだけ、そのペインに
//!   `rename_line(to)` を `send-keys -l` で打ち、続けて `Enter` を送る(1 回。送った後に名前を確かめるのはログだけで、やり直さない):
//!   ① そのペインに Claude Code が pid で結び付く= `sessions` の要素の `pid` が、そのペインの `pane_pid` と同じか、`parent_of` で親を
//!      たどって(`agents::process::MAX_WALK_DEPTH` まで)`pane_pid` に着く。Vellis はシェルに `claude --name …` を打つので、
//!      claude はふつうペインのシェルの子
//!   ② その要素が `status` = idle(`SessionStatus::Idle`)で、`waiting_for` が無い
//!   ③ `capture-pane -p`(そのペイン)の画面で、最初の空白でない文字が `❯`(U+276F)の行のうち**最後の行**が、`❯` の後に空白
//!      (`char::is_whitespace`。U+00A0 も)しか無い= `prompt_input_is_empty(<画面>)`。`❯` の行が無い・読めない → 空でないとみなす
//!      (Issue #1071 で読み方を足した〔2026-12-16〕: 画面は `capture-pane -e -p` で読み、`❯` の後の薄い文字〔SGR 2〕は数えない。
//!      判断 6 で、見るのは「最後の `❯` の行」でなく「画面の最後の 2 つの罫線の行の間=入力の欄」になった〔欄の最初の行が `❯` で始まり、
//!      ほかの行は空白だけ〕。契約の正本= acceptance_issue1071.rs の冒頭。下の表と偽の claude の画面には上下の罫線を足した〔空か下書きかの
//!      期待は変えていない〕)
//!   ④(契約5)その要素の `name` が `from`(改名の前の tmux の名前)と同じ= Vellis が `claude --name '<tmux の名前>'` で付けた名前のまま
//!   (要件116 で ④ をなくした=2026-12-16 req-116.md 契約4。手で起動した・利用者が付け直した・名前の無い Claude Code にも送る。
//!    このファイルでは `ac113_5_…` の期待を改めた。新しい契約と送らなかった理由の結果は acceptance_req116a.rs)
//! - 1 つでも欠ければ、そのペインには何も送らない(tmux の名前だけ変わる)。あとで追いかけない(スレッドを残さない・後で送らない)。
//!   入力の欄の下書きを消す(`C-u` など)ことはしない。Codex(`claude agents --json` に出ない)・ほかのセッションのペインには送らない
//! - `commands::tmux::tmux_rename_session` は、`rename_session_by_name(` で改名し、名前が変わったときに `follow_claude_rename(` を呼ぶ
//!   (`sessions` はその時の `claude agents --json`。読めなければ空で呼ぶか呼ばない=何も送らない)。改名の答え(新しい名前)は今のまま
//! - (仕上げ 1 回目の判断 16・19 で足した。2026-12-15)①〜④ に次の 2 つを足す。どちらも欠ければ、そのペインには send-keys を 1 つも送らない:
//!   ⑤(判断 16)そのペインが copy-mode でない= `display-message -p -t <ペイン> '#{pane_in_mode}'` が `1` でない(既存の
//!      `TmuxClient::pane_in_mode` と同じ見方。ペインの id で見る)。capture-pane は copy-mode の下の画面を読むので ③ だけでは防げない
//!   ⑥(判断 19)ペインの端末の前面のプロセスグループが、結び付いた Claude Code(`sessions` の要素の `pid`)のプロセスグループと同じ。
//!      見方は実装の自由(例: `ps -o pgid=,tpgid= -p <pid>` の 2 つが同じ・`#{pane_tty}` を開いて `tcgetpgrp`)。読めないときは送らない。
//!      `ClaudeRenameInput` に欄は足さない(テストは本物のプロセスで見る)
//!   ⑤⑥ の判定は `follow_claude_rename` の中(または、そこから呼ぶ関数)で行う。形(引数・戻り値)は変えない
//! - (仕上げ 2 回目の判断 30 で足した。2026-12-15)⑦ そのペインの窓の synchronize-panes が off = `display-message -p -t <ペイン>
//!   '#{synchronize-panes}'` が `1` でない(ペインの id で読む。⑤ と同じ `display-message` にまとめてよい。例: 書式を
//!   `#{pane_in_mode} #{synchronize-panes} #{pane_tty}` にする)。`1` なら、そのペインには send-keys を 1 つも送らない(tmux は send-keys を
//!   同じ窓のほかのペインにも打つので、①〜⑥ を通っていない隣のペインのシェルで行が実行され得る)。読めないときは送らない。
//!   判定は `follow_claude_rename` の中で行い、形は変えない
//! - 判断 17(答えを待たせない・その場で一覧を読み直す)の契約と受け入れテストは acceptance_req113c.rs
//! - tmux のセッションの名前を変えるのは、今のまま Rename Session…(`tmux_rename_session`)だけ(契約6: エージェントの側の名前に合わせて
//!   tmux の名前を変える処理を足さない)
//!
//! ## 赤の源
//! `vellis_lib::tmux::claude_rename` が無いので、このファイルはコンパイルで赤(全テストが巻き込まれる)。コンパイルが通った後の赤の理由:
//! そろったときに `/rename <新しい名前>` が届かない・`tmux_rename_session` が `follow_claude_rename(` を呼ばない。
//! 送らない側のテスト(`ac113_3_nothing_is_sent_…`・`ac113_5_…`)と、tmux の名前を変える場所の守り(`ac113_4_…`)は、関数ができれば
//! 今の振る舞いで緑(変えないことの守り)。
//!
//! 仕上げ 1 回目の判断 16・19 で足した赤(2026-12-15): `ac113_3_a_pane_in_copy_mode_gets_nothing`(今は copy-mode のペインにも
//! send-keys を送る)・`ac113_3_nothing_is_typed_when_claude_code_is_not_in_the_foreground_of_its_pane`(今は Control + Z で止めたあとの
//! シェルに `/rename …` を打つ)。どちらもコンパイルは通り、実行で赤。
//!
//! 仕上げ 2 回目の判断 30 で足した赤(2026-12-15): `ac113_3_nothing_is_sent_into_a_window_with_synchronize_panes_on`(今は
//! synchronize-panes が on の窓のペインにも send-keys を送り、隣のペインのシェルにも `/rename …` が打たれる)。コンパイルは通り、実行で赤。
//! 同じテストの後半(off なら Claude Code のペインにだけ 1 回送る)は今の振る舞いで緑(守り)。
//!
//! ## 判断の記録(test-writer 2026-12-14)
//! - 契約5 と契約3 の対象の見分け方: 推奨の案どおり「改名の前の Claude Code の `name` が改名の前の tmux の名前(`from`)と同じとき
//!   だけ送る」にした(④)。理由: Vellis が作った Claude Code は `--name '<tmux の名前>'` で起動するので、改名の直前まで名前が一致する。
//!   手で起動した Claude Code(自動の名前)・利用者が /rename で自分の名前を付けたもの・Codex(一覧に出ない)は一致せず、送らない。
//!   作ったかどうかを別に覚える表を持たなくてよく、Vellis を起動し直した後も同じに判定できる。名前がたまたま同じ手動の Claude Code は
//!   送る側に入るが、その名前は tmux の名前と同じなので、変えても利用者の意図に反しにくい
//! - ③ は brief と req-113.md の決めどおり「最後の `❯` の行が `❯` だけ」で固定した。`❯` の行の前の空白は許す(行の頭の字下げ)。
//!   `❯` の行の後ろにある罫線・ステータスの行は見ない。複数行の下書き(最後の `❯` の行は空で、その下の行に文字がある)は周回0 で
//!   未確認のため固定しない(実装がより慎重に「空でない」とみなすのはよい)
//! - ① の結び付けは `pid == pane_pid`(claude がペインのプロセスそのもの)と、親をたどって `pane_pid` に着く(シェルの子)の両方を固定した
//! - 「1 回きり」は、送らなかった後に 1 秒待っても何も届かないこと、送った側も 1 行だけ届くことで見る(関数の中で追いかけない)
//! - (test-writer・仕上げ 1 回目)判断 16・19 の「送らない」は、偽の claude に届かないことに加えて、tmux に send-keys の呼び出しが
//!   無いこと(引数を記録する台本ごしの client)で見る。copy-mode のペインに送られた文字は copy-mode の命令として読まれて claude には
//!   届かないので、届いたかだけでは今の不具合を捕まえられないため
//! - (test-writer・仕上げ 1 回目)判断 19 の場面は「Control + Z で止めてシェルに戻った」にした。シェルのプロンプトを `❯ ` にして、
//!   ①〜⑤ がそろっていることを試験の前提で確かめてから、⑥ だけで止まることを見る。前面で動く今までの送る側のテスト(シェルの子・
//!   ペインそのもの)は、そのまま ⑥ を満たす側の守り
//! - (test-writer・仕上げ 2 回目)判断 30 は `set-option -w synchronize-panes on` の窓(Claude Code のペインと、分けたシェルのペインの 2 つ)
//!   で見る。①〜⑥ がそろっていることを試験の前提で確かめてから、⑦ だけで止まることを、send-keys の呼び出しが 0・隣のシェルの画面に
//!   `/rename` が無い・偽の claude に届かない、で見る。窓が 1 ペインだけのとき・`set-option -p`(ペインの option)のときは固定しない
//!   (`#{synchronize-panes}` をペインの id で読めば、どちらも `1` になり送らない側に入る)
//! - `tmux_rename_session` の中の呼び方は、`rename_session_by_name(` の後に `follow_claude_rename(` があることだけを見る(acceptance_req95c.rs
//!   が `rename_session_by_name(` を固定しているため、改名と追従を 1 つの関数にまとめず 2 つにした)

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use serde_json::{json, Map, Value};

use vellis_lib::agents::claude_cli::{parse_agents_json, ClaudeSession};
use vellis_lib::tmux::claude_rename::{follow_claude_rename, prompt_input_is_empty, rename_line, ClaudeRenameInput};
use vellis_lib::tmux::{send_line_args, tmux_clean_env, TmuxClient, TmuxLaunch, TMUX_FALLBACK_PATHS};

const WAIT: Duration = Duration::from_secs(10);
/// 送らない側を見るときに待つ間(届くならこの間に届く)。
const QUIET: Duration = Duration::from_millis(1500);
const PROMPT: char = '\u{276f}';

// ---------------------------------------------------------------------------
// helpers(試験用の tmux・偽の claude と codex・偽の claude agents --json)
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
fn fake_agent_script(runs: &Path, prog: &str) -> String {
    let template = sh_quote(&runs.join(format!("{prog}.XXXXXX")).to_string_lossy());
    format!(
        "#!/bin/sh\nf=$(/usr/bin/mktemp {template}) || exit 1\nprintf '%s\\n' \"$$\" \"$PWD\" \"$@\" > \"$f\"\n\
         printf '%s\\n' '\u{276f} earlier question' '  an earlier answer'\n\
         while :; do\n  printf '\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\\n\u{276f} \\n\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\\n\\033[2A\\r\\033[2C'\n  IFS= read -r line || exec /bin/sleep 600\n  printf '%s\\n' \"$line\" >> \"$f.got\"\ndone\n"
    )
}

/// 偽のエージェントが動いた 1 回。
#[derive(Clone, Debug)]
struct Agent {
    pid: i32,
    file: PathBuf,
}

impl Agent {
    /// このエージェントに打たれて届いた行。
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
        let socket = format!("req113b-{}-{}", std::process::id(), name);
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

    /// 書き終わった回のファイル(`<prog>.XXXXXX`)。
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

    /// `target` のペインのシェルに `line` を打って偽のエージェントを起こし、その回(pid とファイル)を返す。画面に入力の欄が出るまで待つ。
    fn start_agent(&self, target: &str, line: &str) -> Agent {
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
        assert!(wait_until(WAIT, || self.last_prompt_line(target).as_deref() == Some("\u{276f}")), "test setup: the input of {target} is drawn");
        Agent { pid, file }
    }

    /// `target` のペインの画面で、最後の `❯` の行(前後の空白を取る)。
    fn last_prompt_line(&self, target: &str) -> Option<String> {
        let screen = self.raw(&["capture-pane", "-p", "-t", target]);
        screen.lines().map(str::trim).filter(|l| l.starts_with(PROMPT)).last().map(str::to_string)
    }

    /// 新しいセッション `name`(シェルのペイン 1 つ)の、そのペインの id。
    fn session(&self, name: &str) -> String {
        let id = self.client.create_session(name, &self.root(), TmuxLaunch::Shell).expect("new-session");
        self.raw(&["display-message", "-p", "-t", &id, "#{pane_id}"])
    }

    /// `target` のペインを分けた新しいペインの id。
    fn split(&self, target: &str) -> String {
        let pane = self.raw(&["split-window", "-d", "-P", "-F", "#{pane_id}", "-t", target]);
        assert!(wait_until(WAIT, || self.raw(&["capture-pane", "-p", "-t", &pane]).contains('$')), "test setup: the shell of {pane} is ready");
        pane
    }

    fn pane_pid(&self, pane: &str) -> i32 {
        self.raw(&["display-message", "-p", "-t", pane, "#{pane_pid}"]).parse().expect("a pane pid")
    }

    fn session_of_pane(&self, pane: &str) -> String {
        self.raw(&["display-message", "-p", "-t", pane, "#{session_name}"])
    }

    /// 改名(Rename Session… と同じ口)の後に追従を 1 回。答えは新しい名前。
    fn rename_and_follow(&self, from: &str, requested: &str, sessions: &[ClaudeSession]) -> String {
        let to = self.client.rename_session_by_name(from, requested).expect("rename-session");
        let input = ClaudeRenameInput { sessions, parent_of: &parent_of };
        let _ = follow_claude_rename(&self.client, from, &to, &input);
        to
    }
}

impl Drop for FakeTmux {
    fn drop(&mut self) {
        let _ = self.client.kill_server();
        assert!(self.socket.starts_with("req113b-") && self.socket != "default");
        let uid = unsafe { libc::getuid() };
        let base = std::env::var_os("TMUX_TMPDIR").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/tmp"));
        let _ = std::fs::remove_file(base.join(format!("tmux-{uid}")).join(&self.socket));
        if let Ok(private) = Path::new("/private/tmp").join(format!("tmux-{uid}")).join(&self.socket).canonicalize() {
            let _ = std::fs::remove_file(private);
        }
    }
}

/// プロセスの親(本物の ps で)。
fn parent_of(pid: i32) -> Option<i32> {
    let out = Command::new("/bin/ps").args(["-o", "ppid=", "-p", &pid.to_string()]).output().ok()?;
    String::from_utf8_lossy(&out.stdout).trim().parse().ok()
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

/// 偽の `claude agents --json` の標準出力を、本物と同じ読み方(`parse_agents_json`)で読む。
fn agents_json(items: Vec<Value>) -> Vec<ClaudeSession> {
    parse_agents_json(&serde_json::to_string(&Value::Array(items)).unwrap()).expect("the fake `claude agents --json` reads")
}

/// 送らない側の待ち: QUIET の間に何も届かないこと。
fn assert_nothing_typed(agents: &[(&str, &Agent)]) {
    std::thread::sleep(QUIET);
    for (label, agent) in agents {
        assert_eq!(agent.got(), Vec::<String>::new(), "{label}: nothing was typed into it");
    }
}

// ---------------------------------------------------------------------------
// AC-113-3 純関数
// ---------------------------------------------------------------------------

#[test]
fn ac113_3_the_line_is_slash_rename_and_the_tmux_name_only() {
    assert_eq!(rename_line("vellis-2"), "/rename vellis-2");
    assert_eq!(rename_line("Fix--it's-$HOME;done"), "/rename Fix--it's-$HOME;done", "the name as it is, nothing else");
    assert_eq!(rename_line("開発ルール"), "/rename 開発ルール");
}

#[test]
fn ac113_3_the_input_is_empty_only_when_the_last_prompt_line_has_the_mark_alone() {
    // (Issue #1071 の判断 6 で、入力の欄=画面の最後の 2 つの罫線の行の間になった。2026-12-16 各行に上下の罫線を足した。空か下書きかの期待は同じ)
    let empty = [
        "\u{2500}\u{2500}\u{2500}\n\u{276f}\n\u{2500}\u{2500}\u{2500}",
        "\u{2500}\u{2500}\u{2500}\n\u{276f} \n\u{2500}\u{2500}\u{2500}",
        "\u{2500}\u{2500}\u{2500}\n\u{276f}\u{a0}\n\u{2500}\u{2500}\u{2500}",
        "\u{2500}\u{2500}\u{2500}\n  \u{276f}   \n\u{2500}\u{2500}\u{2500}",
        "\u{276f} earlier question\n  an earlier answer\n\u{2500}\u{2500}\u{2500}\n\u{276f} \n\u{2500}\u{2500}\u{2500}\n",
        "\u{276f} earlier question\n\u{2500}\u{2500}\u{2500}\n\u{276f} \n\u{2500}\u{2500}\u{2500}\n  \u{23f5}\u{23f5} auto mode on (shift+tab to cycle)\n\n",
    ];
    for screen in empty {
        assert!(prompt_input_is_empty(screen), "empty: {screen:?}");
    }
    let not_empty = [
        "\u{2500}\u{2500}\u{2500}\n\u{276f} draft text\n\u{2500}\u{2500}\u{2500}",
        "\u{2500}\u{2500}\u{2500}\n\u{276f}draft\n\u{2500}\u{2500}\u{2500}",
        "\u{2500}\u{2500}\u{2500}\n\u{276f} \n\u{2500}\u{2500}\u{2500}\n\u{276f} draft text\n\u{2500}\u{2500}\u{2500}",
        "\u{276f} earlier question\n  an earlier answer\n\u{2500}\u{2500}\u{2500}\n\u{276f} /rena\n\u{2500}\u{2500}\u{2500}",
        "\u{2500}\u{2500}\u{2500}\n  \u{276f} draft  \n\u{2500}\u{2500}\u{2500}\n  status line",
        // `❯` の行が無い・画面が読めない → 空と言えない。
        "",
        "$ ",
        "no prompt here\n  status line",
        "> draft",
    ];
    for screen in not_empty {
        assert!(!prompt_input_is_empty(screen), "not empty: {screen:?}");
    }
}

// ---------------------------------------------------------------------------
// AC-113-3 送るとき(3 つがそろい、Vellis が付けた名前のまま)
// ---------------------------------------------------------------------------

#[test]
fn ac113_3_an_idle_vellis_named_claude_with_an_empty_input_gets_slash_rename_once() {
    let server = FakeTmux::start("send");
    let pane = server.session("s-ok");
    let claude = server.start_agent(&pane, "claude --name 's-ok'");
    assert_eq!(parent_of(claude.pid), Some(server.pane_pid(&pane)), "test setup: claude runs under the pane's shell");
    let sessions = agents_json(vec![interactive(Some(claude.pid), Some("s-ok"), Some("idle"), None)]);

    let to = server.rename_and_follow("s-ok", "s-ok renamed:2", &sessions);
    assert_eq!(to, "s-ok-renamed-2", "the tmux name is cleaned as before");
    assert_eq!(server.session_of_pane(&pane), to);
    assert!(wait_until(WAIT, || !claude.got().is_empty()), "something was typed into Claude Code");
    std::thread::sleep(QUIET);
    assert_eq!(claude.got(), vec![format!("/rename {to}")], "`/rename <the new tmux name>` once, then Enter — nothing else");
    assert_eq!(server.last_prompt_line(&pane).as_deref(), Some("\u{276f}"), "the input is left empty");
}

#[test]
fn ac113_3_the_name_sent_is_the_cleaned_tmux_name_with_nothing_mixed_in() {
    let server = FakeTmux::start("send-odd");
    let pane = server.session("s-odd");
    let claude = server.start_agent(&pane, "claude --name 's-odd'");
    let sessions = agents_json(vec![interactive(Some(claude.pid), Some("s-odd"), Some("idle"), None)]);

    let to = server.rename_and_follow("s-odd", " Fix: it's $HOME;done ", &sessions);
    assert_eq!(to, "Fix--it's-$HOME;done", "test setup: the tmux name");
    assert!(wait_until(WAIT, || !claude.got().is_empty()), "typed");
    std::thread::sleep(QUIET);
    assert_eq!(claude.got(), vec!["/rename Fix--it's-$HOME;done".to_string()], "typed literally (send-keys -l): no key names, no shell");
}

#[test]
fn ac113_3_claude_running_as_the_pane_itself_is_tied_by_its_pid() {
    // 周回0: `tmux new-session … "claude …"` では claude の pid がペインの pane_pid と同じ。
    let server = FakeTmux::start("direct");
    let bin = server.base().join("bin").join("claude");
    let before = server.run_files();
    let root = server.root().to_string_lossy().into_owned();
    server.raw(&["new-session", "-d", "-s", "s-direct", "-c", &root, &format!("exec {} --name s-direct", sh_quote(&bin.to_string_lossy()))]);
    let pane = server.raw(&["display-message", "-p", "-t", "s-direct", "#{pane_id}"]);
    assert!(wait_until(WAIT, || server.run_files().len() > before.len()), "test setup: claude started");
    let file = server.run_files().into_iter().find(|f| !before.contains(f)).unwrap();
    let pid: i32 = std::fs::read_to_string(&file).unwrap().lines().next().unwrap().parse().unwrap();
    assert_eq!(pid, server.pane_pid(&pane), "test setup: claude is the pane's process");
    assert!(wait_until(WAIT, || server.last_prompt_line(&pane).as_deref() == Some("\u{276f}")), "test setup: the input is drawn");
    let claude = Agent { pid, file };
    let sessions = agents_json(vec![interactive(Some(pid), Some("s-direct"), Some("idle"), None)]);

    let to = server.rename_and_follow("s-direct", "direct-2", &sessions);
    assert!(wait_until(WAIT, || !claude.got().is_empty()), "typed");
    std::thread::sleep(QUIET);
    assert_eq!(claude.got(), vec![format!("/rename {to}")]);
}

#[test]
fn ac113_3_each_tied_pane_of_the_session_is_judged_on_its_own() {
    let server = FakeTmux::start("panes");
    let p1 = server.session("s-multi");
    let p2 = server.split(&p1);
    let p3 = server.split(&p1);
    let p4 = server.split(&p1);
    // 4 つのペインに同じ高さを(入力の欄〔上下の罫線と `❯` の行〕が、どのペインにも収まるように。Issue #1071 の判断 6)。
    server.raw(&["select-layout", "-t", &p1, "tiled"]);
    let c1 = server.start_agent(&p1, "claude --name 's-multi'");
    let c2 = server.start_agent(&p2, "claude --name 's-multi'");
    let c3 = server.start_agent(&p3, "claude --name 's-multi'");
    let codex = server.start_agent(&p4, "codex");
    // p3 には下書きがある。
    server.raw(&["send-keys", "-t", &p3, "-l", "draft text"]);
    assert!(wait_until(WAIT, || server.last_prompt_line(&p3).as_deref() == Some("\u{276f} draft text")), "test setup: a draft in p3");
    // Codex は `claude agents --json` に出ない。
    let sessions = agents_json(vec![
        interactive(Some(c1.pid), Some("s-multi"), Some("idle"), None),
        interactive(Some(c2.pid), Some("s-multi"), Some("idle"), None),
        interactive(Some(c3.pid), Some("s-multi"), Some("idle"), None),
    ]);

    let to = server.rename_and_follow("s-multi", "multi-2", &sessions);
    assert!(wait_until(WAIT, || !c1.got().is_empty() && !c2.got().is_empty()), "typed into both idle, empty panes");
    std::thread::sleep(QUIET);
    assert_eq!(c1.got(), vec![format!("/rename {to}")], "p1 once");
    assert_eq!(c2.got(), vec![format!("/rename {to}")], "p2 once");
    assert_eq!(c3.got(), Vec::<String>::new(), "p3 has a draft: nothing");
    assert_eq!(codex.got(), Vec::<String>::new(), "Codex: nothing (契約4)");
    assert_eq!(server.last_prompt_line(&p3).as_deref(), Some("\u{276f} draft text"), "the draft is left as it was");
}

// ---------------------------------------------------------------------------
// AC-113-3 名前の最後の `;`(追補 2026-12-14)
// tmux は引数の最後の `;` をコマンドの区切りとして消す(`\;` なら `;` を残す)。`/rename <名前>` の行に限って、最後の `;` を `\;` にして
// 送ること(src/tmux/claude_rename.rs)と、ほかの道の `send_line_args` は今のまま(`;` に手を加えない)であることを見る。
// ---------------------------------------------------------------------------

impl FakeTmux {
    /// 同じソケットの tmux を、引数を 1 回ずつ記録してから本物に渡す台本ごしに使う client。(client, 記録のファイル)。
    fn recording_client(&self) -> (TmuxClient, PathBuf) {
        let log = self.base().join("tmux-argv.log");
        let wrapper = self.base().join("tmux-recording");
        write_script(
            &wrapper,
            &format!(
                "#!/bin/sh\n{{ for a in \"$@\"; do printf '%s\\037' \"$a\"; done; printf '\\036'; }} >> {}\nexec {} \"$@\"\n",
                sh_quote(&log.to_string_lossy()),
                sh_quote(&tmux_path().to_string_lossy())
            ),
        );
        (TmuxClient::new(wrapper, Some(self.socket.clone())), log)
    }
}

/// 記録した tmux の呼び出しのうち `send-keys` のもの(前に付く `-u -L <socket> -f /dev/null` を除いた引数)。
fn recorded_send_keys(log: &Path) -> Vec<Vec<String>> {
    let text = std::fs::read_to_string(log).unwrap_or_default();
    text.split('\u{1e}')
        .filter(|rec| !rec.is_empty())
        .map(|rec| rec.split('\u{1f}').filter(|a| !a.is_empty()).map(str::to_string).collect::<Vec<String>>())
        .filter_map(|argv| argv.iter().position(|a| a == "send-keys").map(|at| argv[at..].to_vec()))
        .collect()
}

fn argv(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| s.to_string()).collect()
}

#[test]
fn ac113_3_send_line_args_of_the_other_paths_keep_a_trailing_semicolon_as_it_is() {
    // `/rename` の行だけが最後の `;` を `\;` にする。ほかの道(起動の語・要件102 などの send_line_args)は今のまま。
    assert_eq!(
        send_line_args("%3", "echo a;"),
        vec![argv(&["send-keys", "-t", "%3", "-l", "echo a;"]), argv(&["send-keys", "-t", "%3", "Enter"])]
    );
    assert_eq!(
        send_line_args("%3", "echo a\\;"),
        vec![argv(&["send-keys", "-t", "%3", "-l", "echo a\\;"]), argv(&["send-keys", "-t", "%3", "Enter"])]
    );
    assert_eq!(rename_line("foo;"), "/rename foo;", "the line itself carries the name as it is (the escape is only tmux's argument)");
}

#[test]
fn ac113_3_a_name_ending_in_a_semicolon_reaches_claude_code_whole() {
    let server = FakeTmux::start("semi");
    let (recording, log) = server.recording_client();
    // (tmux の名前, 改名に使う tmux の引数, `-l` で送られる引数)。最後の `;` だけを `\;` にする(途中の `;` はそのまま)。
    // `\` を含む名前は使わない: tmux 3.8a は `#{session_name}` の出力で `\` を `\\` に書くため、名前で引く道(session_id_by_name)が
    // 別の理由で当たらない(この追補の範囲の外。報告に書いた)。
    let cases = [
        ("foo;", "foo\\;", "/rename foo\\;"),
        ("a;b", "a;b", "/rename a;b"),
        ("foo;;", "foo;\\;", "/rename foo;\\;"),
    ];
    for (i, (to, rename_arg, sent_arg)) in cases.into_iter().enumerate() {
        let from = format!("s-semi-{i}");
        let pane = server.session(&from);
        let claude = server.start_agent(&pane, &format!("claude --name '{from}'"));
        // 試験の前提: tmux のセッションの名前を、本当に `to` にする(エスケープした引数で直に改名)。
        server.raw(&["rename-session", "-t", &from, rename_arg]);
        assert_eq!(server.session_of_pane(&pane), to, "test setup: the tmux session is named {to:?}");
        let sessions = agents_json(vec![interactive(Some(claude.pid), Some(&from), Some("idle"), None)]);
        let _ = std::fs::remove_file(&log);

        let _ = follow_claude_rename(&recording, &from, to, &ClaudeRenameInput { sessions: &sessions, parent_of: &parent_of });
        assert!(wait_until(WAIT, || !claude.got().is_empty()), "{to:?}: something was typed into Claude Code");
        std::thread::sleep(QUIET);
        assert_eq!(claude.got(), vec![format!("/rename {to}")], "{to:?}: Claude Code gets `/rename {to}` whole, once");
        assert_eq!(
            recorded_send_keys(&log),
            vec![argv(&["send-keys", "-t", &pane, "-l", sent_arg]), argv(&["send-keys", "-t", &pane, "Enter"])],
            "{to:?}: the arguments given to tmux (only a trailing `;` becomes `\\;`)"
        );
        assert_eq!(server.last_prompt_line(&pane).as_deref(), Some("\u{276f}"), "{to:?}: the input is left empty");
    }
}

// ---------------------------------------------------------------------------
// AC-113-3 送らないとき(1 つでも欠ければ tmux の名前だけ・1 回きり・下書きを消さない)
// ---------------------------------------------------------------------------

#[test]
fn ac113_3_nothing_is_sent_unless_all_three_hold_and_nothing_is_sent_later() {
    let server = FakeTmux::start("hold");
    // (セッション名, JSON の状態, JSON の waitingFor, 一覧での pid の扱い)
    struct Case {
        label: &'static str,
        session: &'static str,
        status: Option<&'static str>,
        waiting_for: Option<&'static str>,
        /// false: 一覧の pid がこのペインに結び付かない(テストのプロセスの pid)
        tied: bool,
        /// 一覧に pid が無い
        no_pid: bool,
    }
    let cases = [
        Case { label: "busy (応答の生成中)", session: "s-busy", status: Some("busy"), waiting_for: None, tied: true, no_pid: false },
        Case { label: "waiting for a permission", session: "s-perm", status: Some("waiting"), waiting_for: Some("permission prompt"), tied: true, no_pid: false },
        Case { label: "waiting for an answer", session: "s-ask", status: Some("waiting"), waiting_for: Some("input needed"), tied: true, no_pid: false },
        Case { label: "idle but waitingFor", session: "s-odd", status: Some("idle"), waiting_for: Some("dialog open"), tied: true, no_pid: false },
        Case { label: "an unknown status", session: "s-unk", status: Some("starting"), waiting_for: None, tied: true, no_pid: false },
        Case { label: "no status", session: "s-none", status: None, waiting_for: None, tied: true, no_pid: false },
        Case { label: "the listed pid is not this pane's", session: "s-far", status: Some("idle"), waiting_for: None, tied: false, no_pid: false },
        Case { label: "no pid in the list", session: "s-nopid", status: Some("idle"), waiting_for: None, tied: true, no_pid: true },
    ];
    let mut started = Vec::new();
    let mut items = Vec::new();
    for case in &cases {
        let pane = server.session(case.session);
        let agent = server.start_agent(&pane, &format!("claude --name '{}'", case.session));
        let pid = if case.no_pid {
            None
        } else if case.tied {
            Some(agent.pid)
        } else {
            Some(std::process::id() as i32)
        };
        items.push(interactive(pid, Some(case.session), case.status, case.waiting_for));
        started.push((case, pane, agent));
    }
    // 下書きがある(ほかの 3 つはそろっている)。
    let draft_pane = server.session("s-draft");
    let draft = server.start_agent(&draft_pane, "claude --name 's-draft'");
    server.raw(&["send-keys", "-t", &draft_pane, "-l", "draft text"]);
    assert!(wait_until(WAIT, || server.last_prompt_line(&draft_pane).as_deref() == Some("\u{276f} draft text")), "test setup: a draft");
    items.push(interactive(Some(draft.pid), Some("s-draft"), Some("idle"), None));
    let sessions = agents_json(items);

    for (case, pane, _) in &started {
        let to = server.rename_and_follow(case.session, &format!("{}-renamed", case.session), &sessions);
        assert_eq!(server.session_of_pane(pane), to, "{}: the tmux name changes all the same", case.label);
    }
    let to = server.rename_and_follow("s-draft", "s-draft-renamed", &sessions);
    assert_eq!(server.session_of_pane(&draft_pane), to);

    let mut all: Vec<(&str, &Agent)> = started.iter().map(|(case, _, agent)| (case.label, agent)).collect();
    all.push(("a draft in the input", &draft));
    assert_nothing_typed(&all);
    // 1 回きり: もう少し待っても届かない(後で追いかけない)。
    assert_nothing_typed(&all);

    // 下書きは消されていない(C-u などを送っていない): 利用者が Enter を押すと、下書きだけがそのまま届く。
    assert_eq!(server.last_prompt_line(&draft_pane).as_deref(), Some("\u{276f} draft text"), "the draft is left as it was");
    server.raw(&["send-keys", "-t", &draft_pane, "Enter"]);
    assert!(wait_until(WAIT, || !draft.got().is_empty()), "test setup: the user's Enter");
    assert_eq!(draft.got(), vec!["draft text".to_string()], "the draft alone, untouched and with nothing mixed in");
}

#[test]
fn ac113_3_a_rename_to_the_same_name_sends_nothing() {
    let server = FakeTmux::start("same");
    let pane = server.session("s-same");
    let claude = server.start_agent(&pane, "claude --name 's-same'");
    let sessions = agents_json(vec![interactive(Some(claude.pid), Some("s-same"), Some("idle"), None)]);
    // 直すと今の名前と同じ → tmux には何も送らない(要件95 契約14)。追従も無い。
    let to = server.rename_and_follow("s-same", " s-same ", &sessions);
    assert_eq!(to, "s-same");
    assert_nothing_typed(&[("the same name", &claude)]);
}

// ---------------------------------------------------------------------------
// AC-113-3 仕上げ 1 回目の判断 16(copy-mode)・19(端末の前面のプロセスグループ)
// ---------------------------------------------------------------------------

impl FakeTmux {
    /// 新しいセッション `name` の、プロンプトが `❯ ` のシェルのペインの id(Claude Code の入力の欄と同じ見た目のシェル)。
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

    fn in_mode(&self, pane: &str) -> String {
        self.raw(&["display-message", "-p", "-t", pane, "#{pane_in_mode}"])
    }
}

/// (プロセスグループ, その端末の前面のプロセスグループ)。本物の ps で。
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

#[test]
fn ac113_3_a_pane_in_copy_mode_gets_nothing() {
    // 判断 16: copy-mode のペイン(`#{pane_in_mode}` が 1)には送らない。capture-pane は copy-mode の下の画面を読むので、③ は通ってしまう。
    let server = FakeTmux::start("copy");
    let (recording, log) = server.recording_client();
    let pane = server.session("s-copy");
    let claude = server.start_agent(&pane, "claude --name 's-copy'");
    server.raw(&["copy-mode", "-t", &pane]);
    assert_eq!(server.in_mode(&pane), "1", "test setup: the pane is in copy-mode");
    assert_eq!(server.last_prompt_line(&pane).as_deref(), Some("\u{276f}"), "test setup: the screen under copy-mode shows an empty input");
    let sessions = agents_json(vec![interactive(Some(claude.pid), Some("s-copy"), Some("idle"), None)]);

    let to = server.client.rename_session_by_name("s-copy", "copy-2").expect("rename-session");
    let _ = follow_claude_rename(&recording, "s-copy", &to, &ClaudeRenameInput { sessions: &sessions, parent_of: &parent_of });
    std::thread::sleep(QUIET);
    assert_eq!(recorded_send_keys(&log), Vec::<Vec<String>>::new(), "no keys are sent to a pane in copy-mode");
    assert_eq!(server.in_mode(&pane), "1", "the pane is still in copy-mode (no keys were read as copy-mode commands)");
    assert_eq!(server.session_of_pane(&pane), "copy-2", "the tmux name changes all the same");
    // copy-mode を出ても、あとから届かない(1 回きり)。
    server.raw(&["send-keys", "-t", &pane, "-X", "cancel"]);
    assert!(wait_until(WAIT, || server.in_mode(&pane) == "0"), "test setup: out of copy-mode");
    assert_nothing_typed(&[("Claude Code behind copy-mode", &claude)]);

    // 守り: copy-mode でなければ、同じペインに送る(このテストが ③ などほかの理由で送らないのではないこと)。
    let _ = std::fs::remove_file(&log);
    let sessions = agents_json(vec![interactive(Some(claude.pid), Some("copy-2"), Some("idle"), None)]);
    let to = server.client.rename_session_by_name("copy-2", "copy-3").expect("rename-session");
    let _ = follow_claude_rename(&recording, "copy-2", &to, &ClaudeRenameInput { sessions: &sessions, parent_of: &parent_of });
    assert!(wait_until(WAIT, || !claude.got().is_empty()), "out of copy-mode: typed");
    std::thread::sleep(QUIET);
    assert_eq!(claude.got(), vec!["/rename copy-3".to_string()]);
}

#[test]
fn ac113_3_nothing_is_typed_when_claude_code_is_not_in_the_foreground_of_its_pane() {
    // 判断 19: ペインの端末の前面のプロセスグループが、結び付いた Claude Code のプロセスグループと同じときだけ送る。
    // Control + Z で止めてシェルに戻ると、一覧(古い)は idle・pid はペインのシェルの子・画面の最後の `❯` の行は空(シェルのプロンプト)で、
    // ①〜④ はそろう。打てばシェルが `/rename …` を実行してしまう。
    let server = FakeTmux::start("fg");
    let (recording, log) = server.recording_client();
    let pane = server.session_with_arrow_prompt("s-tstp");
    let claude = server.start_agent(&pane, "claude --name 's-tstp'");
    assert_eq!(parent_of(claude.pid), Some(server.pane_pid(&pane)), "test setup: claude runs under the pane's shell");
    let (pgid, tpgid) = pgid_and_tpgid(claude.pid).expect("ps");
    assert_eq!(pgid, tpgid, "test setup: claude is in the foreground of its terminal at first");

    server.raw(&["send-keys", "-t", &pane, "C-z"]);
    assert!(
        wait_until(WAIT, || {
            process_state(claude.pid).starts_with('T')
                && pgid_and_tpgid(claude.pid).is_some_and(|(pg, tpg)| pg != tpg)
                && server.raw(&["capture-pane", "-p", "-t", &pane]).contains("Stopped")
                && prompt_input_is_empty(&server.raw(&["capture-pane", "-e", "-p", "-t", &pane]))
        }),
        "test setup: claude is stopped and the shell's `❯` prompt (an empty input box between two rules) is back: {:?} {:?}\n{}",
        process_state(claude.pid),
        pgid_and_tpgid(claude.pid),
        server.raw(&["capture-pane", "-p", "-t", &pane])
    );
    assert_eq!(server.last_prompt_line(&pane).as_deref(), Some("\u{276f}"), "test setup: ③ holds (the shell's prompt is empty)");
    assert_eq!(server.in_mode(&pane), "0", "test setup: not in copy-mode");
    let sessions = agents_json(vec![interactive(Some(claude.pid), Some("s-tstp"), Some("idle"), None)]);

    let to = server.client.rename_session_by_name("s-tstp", "tstp-2").expect("rename-session");
    let _ = follow_claude_rename(&recording, "s-tstp", &to, &ClaudeRenameInput { sessions: &sessions, parent_of: &parent_of });
    std::thread::sleep(QUIET);
    let screen = server.raw(&["capture-pane", "-p", "-t", &pane]);
    let sent = recorded_send_keys(&log);
    // 止めた偽の claude を先に終わらせる(赤のときも残さない)。
    unsafe {
        libc::kill(claude.pid, libc::SIGKILL);
    }
    assert_eq!(sent, Vec::<Vec<String>>::new(), "no keys are sent while the shell holds the terminal: {screen}");
    assert!(!screen.contains("/rename"), "nothing was typed into the shell: {screen}");
    assert_eq!(server.session_of_pane(&pane), "tstp-2", "the tmux name changes all the same");
    assert_eq!(claude.got(), Vec::<String>::new());
}

// ---------------------------------------------------------------------------
// AC-113-3 仕上げ 2 回目の判断 30(synchronize-panes)
// ---------------------------------------------------------------------------

impl FakeTmux {
    fn synchronized(&self, pane: &str) -> String {
        self.raw(&["display-message", "-p", "-t", pane, "#{synchronize-panes}"])
    }
}

#[test]
fn ac113_3_nothing_is_sent_into_a_window_with_synchronize_panes_on() {
    // 判断 30(条件⑦): ペインの窓の `#{synchronize-panes}` が 1 なら送らない。tmux は send-keys を同じ窓のほかのペインにも打つので、
    // ①〜⑥ を通っていない隣のペイン(ここではシェル)で `/rename …` が実行され得る。
    let server = FakeTmux::start("sync");
    let (recording, log) = server.recording_client();
    let pane = server.session("s-sync");
    let claude = server.start_agent(&pane, "claude --name 's-sync'");
    let neighbour = server.split(&pane);
    server.raw(&["set-option", "-w", "-t", &pane, "synchronize-panes", "on"]);
    assert_eq!(server.synchronized(&pane), "1", "test setup: the window of the Claude Code pane has synchronize-panes on");
    assert_eq!(server.synchronized(&neighbour), "1", "test setup: the neighbour is in the same window");
    // ①〜⑥ はそろっている(このテストが ⑦ のほかの理由で送らないのではないこと)。
    assert_eq!(parent_of(claude.pid), Some(server.pane_pid(&pane)), "test setup: ① claude runs under the pane's shell");
    assert_eq!(server.last_prompt_line(&pane).as_deref(), Some("\u{276f}"), "test setup: ③ the input is empty");
    assert_eq!(server.in_mode(&pane), "0", "test setup: ⑤ not in copy-mode");
    let (pgid, tpgid) = pgid_and_tpgid(claude.pid).expect("ps");
    assert_eq!(pgid, tpgid, "test setup: ⑥ claude holds the foreground of its terminal");
    let sessions = agents_json(vec![interactive(Some(claude.pid), Some("s-sync"), Some("idle"), None)]);

    let to = server.client.rename_session_by_name("s-sync", "sync-2").expect("rename-session");
    let _ = follow_claude_rename(&recording, "s-sync", &to, &ClaudeRenameInput { sessions: &sessions, parent_of: &parent_of });
    std::thread::sleep(QUIET);
    let neighbour_screen = server.raw(&["capture-pane", "-p", "-t", &neighbour]);
    assert_eq!(recorded_send_keys(&log), Vec::<Vec<String>>::new(), "no send-keys into a window with synchronize-panes on");
    assert!(!neighbour_screen.contains("/rename"), "nothing reached the neighbour's shell: {neighbour_screen}");
    assert_eq!(claude.got(), Vec::<String>::new(), "nothing reached Claude Code");
    assert_eq!(server.session_of_pane(&pane), "sync-2", "the tmux name changes all the same");

    // 守り: synchronize-panes が off なら、Claude Code のペインにだけ送る(1 回)。
    server.raw(&["set-option", "-w", "-t", &pane, "synchronize-panes", "off"]);
    assert_eq!(server.synchronized(&pane), "0", "test setup: synchronize-panes off");
    let _ = std::fs::remove_file(&log);
    let sessions = agents_json(vec![interactive(Some(claude.pid), Some("sync-2"), Some("idle"), None)]);
    let to = server.client.rename_session_by_name("sync-2", "sync-3").expect("rename-session");
    let _ = follow_claude_rename(&recording, "sync-2", &to, &ClaudeRenameInput { sessions: &sessions, parent_of: &parent_of });
    assert!(wait_until(WAIT, || !claude.got().is_empty()), "synchronize-panes off: typed");
    std::thread::sleep(QUIET);
    assert_eq!(claude.got(), vec!["/rename sync-3".to_string()]);
    let neighbour_screen = server.raw(&["capture-pane", "-p", "-t", &neighbour]);
    assert!(!neighbour_screen.contains("/rename"), "only the Claude Code pane got it: {neighbour_screen}");
    let sent = recorded_send_keys(&log);
    assert!(!sent.is_empty() && sent.iter().all(|argv| argv.get(2).map(String::as_str) == Some(pane.as_str())), "send-keys -t <the Claude Code pane> only: {sent:?}");
}

// ---------------------------------------------------------------------------
// AC-113-4・契約5 ほかのセッション・Codex には送らない
// 要件116 で改めた(2026-12-16・仕様の変更に合わせる。根拠= req-116.md 起案時判断 (c)・契約4・AC-116-3): 条件 ④ をなくす。
// 前=「Vellis が付けていない名前(手で起動した・名前が無い・利用者が付け直した)の Claude Code には送らない」。
// 後=「その 3 つにも `/rename <新しい名前>` が 1 回届く」。別のセッションの Claude Code・Codex に送らないことは変えない。
// 関数の名前も前の `ac113_5_claude_code_not_named_by_vellis_or_in_another_session_is_left_alone` から改めた。
// ---------------------------------------------------------------------------

#[test]
fn ac113_5_claude_code_in_another_session_or_codex_is_left_alone_and_one_started_by_hand_is_renamed_too() {
    let server = FakeTmux::start("manual");
    // 手で起動した Claude Code(名前は会話から自動で付いたもの)。
    let manual_pane = server.session("vellis-dev-loop");
    let manual = server.start_agent(&manual_pane, "claude");
    // 名前の無い要素。
    let unnamed_pane = server.session("s-unnamed");
    let unnamed = server.start_agent(&unnamed_pane, "claude");
    // 利用者が /rename で付け直した(tmux の名前と違う)もの。
    let own_pane = server.session("s-own");
    let own = server.start_agent(&own_pane, "claude --name 's-own'");
    // 改名しない別のセッションの Claude Code(名前は改名する側の前の名前と同じ)。
    let target_pane = server.session("s-target");
    let other_pane = server.session("s-elsewhere");
    let elsewhere = server.start_agent(&other_pane, "claude --name 's-target'");
    // Codex だけのセッション。
    let codex_pane = server.session("s-codex");
    let codex = server.start_agent(&codex_pane, "codex");
    let sessions = agents_json(vec![
        interactive(Some(manual.pid), Some("前回のループコマンド"), Some("idle"), None),
        interactive(Some(unnamed.pid), None, Some("idle"), None),
        interactive(Some(own.pid), Some("my own name"), Some("idle"), None),
        interactive(Some(elsewhere.pid), Some("s-target"), Some("idle"), None),
    ]);

    server.rename_and_follow("vellis-dev-loop", "dev-loop", &sessions);
    server.rename_and_follow("s-unnamed", "unnamed-2", &sessions);
    server.rename_and_follow("s-own", "own-2", &sessions);
    server.rename_and_follow("s-target", "target-2", &sessions);
    server.rename_and_follow("s-codex", "codex-2", &sessions);
    assert_eq!(server.session_of_pane(&target_pane), "target-2", "test setup: renamed");
    assert_eq!(server.session_of_pane(&other_pane), "s-elsewhere", "the other session keeps its name");
    // 要件116 契約4: 手で起動した・名前の無い・利用者が付け直した Claude Code にも、ほかの条件がそろえば 1 回届く。
    assert!(
        wait_until(WAIT, || !manual.got().is_empty() && !unnamed.got().is_empty() && !own.got().is_empty()),
        "typed into the Claude Codes Vellis did not name (要件116)"
    );
    std::thread::sleep(QUIET);
    assert_eq!(manual.got(), vec!["/rename dev-loop".to_string()], "a Claude Code started by hand (its own automatic name): once");
    assert_eq!(unnamed.got(), vec!["/rename unnamed-2".to_string()], "a Claude Code with no name: once");
    assert_eq!(own.got(), vec!["/rename own-2".to_string()], "a Claude Code the user renamed: once");
    let target_screen = server.raw(&["capture-pane", "-p", "-t", &target_pane]);
    assert!(!target_screen.contains("/rename"), "nothing is typed into a pane without Claude Code: {target_screen:?}");
    assert_nothing_typed(&[
        ("a Claude Code in a session not renamed", &elsewhere),
        ("Codex (not in `claude agents --json`; 契約4)", &codex),
    ]);
}

// ---------------------------------------------------------------------------
// 配線(ソース走査)
// ---------------------------------------------------------------------------

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn read_source_or_empty(rel: &str) -> String {
    std::fs::read_to_string(manifest_dir().join(rel)).unwrap_or_default()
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
    strip_line_comments(&read_source_or_empty(rel))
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

fn rust_sources(dir: &Path, out: &mut Vec<PathBuf>) {
    for entry in std::fs::read_dir(dir).expect("read src").flatten() {
        let path = entry.path();
        if path.is_dir() {
            rust_sources(&path, out);
        } else if path.extension().is_some_and(|e| e == "rs") {
            out.push(path);
        }
    }
}

#[test]
fn ac113_3_the_rename_command_follows_in_claude_code_after_renaming() {
    let code = code_of("src/commands/tmux.rs");
    let body = fn_body(&code, "tmux_rename_session");
    let rename = body.find("rename_session_by_name(").expect("the rename stays in TmuxClient::rename_session_by_name (要件95 契約14)");
    let follow = body.find("follow_claude_rename(").unwrap_or_else(|| panic!("the rename command follows in Claude Code (契約3): {body}"));
    assert!(rename < follow, "after the tmux session is renamed: {body}");
    let module = code_of("src/tmux/claude_rename.rs");
    assert!(module.contains("fn follow_claude_rename("), "src/tmux/claude_rename.rs defines follow_claude_rename");
    for code in [&module, &body] {
        assert!(!code.contains("\"C-u\""), "the user's draft is never cleared (C-u)");
    }
}

#[test]
fn ac113_4_a_tmux_session_is_renamed_only_through_rename_session() {
    // 契約6: エージェントの側の名前が変わっても tmux の名前を変えない(その処理を足さない)。tmux の改名を組む・呼ぶのは、今の
    // Rename Session…(要件95 契約14)の 2 か所だけ。
    let src = manifest_dir().join("src");
    let mut files = Vec::new();
    rust_sources(&src, &mut files);
    let mut found: Vec<String> = files
        .iter()
        .filter(|path| {
            let code = strip_line_comments(&std::fs::read_to_string(path).unwrap_or_default());
            code.contains("rename_session(") || code.contains("rename_session_by_name(") || code.contains("\"rename-session\"")
        })
        .map(|path| path.strip_prefix(&src).unwrap().to_string_lossy().into_owned())
        .collect();
    found.sort();
    assert_eq!(found, vec!["commands/tmux.rs".to_string(), "tmux/mod.rs".to_string()], "where a tmux session is renamed");
}
