//! 要件122 ステージ2(ssh のリモートのマシンの行にも、サブエージェントの行を出す)の受け入れテスト — Rust の側。
//! docs/requirements/req-122.md 契約10・AC-122-11(リモートの行で AC-122-1〜9。リモートで動かすのは決まった形のコマンドだけ)。
//! ステージ1(この Mac)のテストは acceptance_req122.rs。判定の純関数(parse_meta・subagent_state・subagent_tree・running_count・
//! attach_subagents)はステージ1 と共通で、ここではリモートの読み取りがそれに同じ材料を渡すことを見る。
//!
//! 判定するもの:
//! - 1 コマンドの形(AC-122-11・契約10): コマンド = 1 行目の代入 `vl_sids='<sessionId を空白で区切ったもの>'` + 定数の本体
//!   `REMOTE_SUBAGENTS_BODY`(どのホスト・どの sessionId でも同じ文字列)。sessionId は `[A-Za-z0-9_-]{1,120}` のものだけを、重ねず、
//!   渡された順に、`REMOTE_MAX_SESSIONS`(256)個まで渡す。形の合わない値(クォート・`;`・`$(`・改行・空白などを含む)はコマンドの
//!   どこにも出ない。渡せる sessionId が 1 つも無ければコマンドを作らない(None=走らせない)。本体は `$HOME/.claude/projects` だけを
//!   名指し、書かない(リダイレクトは /dev/null だけ)・jsonl を読む道具の引数にしない・見張り・上限・道具の確かめを持つ。
//!   静的な検査のため、単引用符の外に `<`・`>` を書かない(比べるのは `-lt`・`-gt`。許すのは `>/dev/null`・`2>/dev/null`・`2>&1`・
//!   `3>&-`・`</dev/null` だけ)。`jsonl` と書いた行には中身を読む道具(cat・head・tr・awk など)の名前を書かない
//! - 2 この Mac の sh で本体を実際に走らせる(HOME は使い捨てのフォルダ。本物の ~/.claude を読まない): 出力を読み手で読んだものが、
//!   同じ HOME をステージ1 の `SubagentReader<RealFs>` で読んだものと同じ(時刻は秒に切り捨てて比べる)。木(subagent_tree)も同じ。
//!   本物と同じ形の meta.json(チームのメンバー= agentType と name が同じ・spawnDepth 0・finished なし / finished:true /
//!   parentAgentId の入れ子 / 整形された複数行の JSON / 長い説明 / 制御文字)・64 KiB 超・FIFO・symlink・JSON でない・名前の形が
//!   違うファイル・501 個以上(500 個まで)。jsonl の中身・セッションの会話・頼んでいないセッションは出力に出ず、HOME の中は変わらない
//! - 3 形の違う行が 1 つでもあれば全部捨てる(Unreadable)・NO_TOOL・見張り(TimedOut)・出力の上限超え → サブエージェントなし
//!   (`remote_subagents_of_run` は空の表を返し、エラーにしない)
//! - 4 Linux 相当(作られた時刻が取れない= `-` か `0`): 終わったものの経過は 0 にならない(`started_at_ms` が None=経過を出さない)。
//!   終わっていないものは meta.json の更新時刻から。この Mac で作られた時刻が取れないときも同じ(同じ関数)
//! - 5 結合(AC-122-9 のリモート版・契約7): リモートの行に children が付く・待機の親が作業中になる・止まっている? は数えない・待ちは
//!   待ちのまま・Codex の行と sessionId の無い行には付けない・失敗しても行は今までどおり・ホストごとに独立。配線(run_once で
//!   メインの run の後に 1 回・apply_remote_result で行に付ける)
//! - 6 安全: `agents/subagents_remote.rs` は書かない・ネットワークに直接出ない・子プロセスを起こさない・ファイルを読まない・
//!   `.claude` は `.claude/projects` としてだけ・`.codex`・資格情報・設定に触れない・文言は英語
//! - 7 リモートのログインシェルが zsh(macOS の既定)・bash でも、本体の出力が sh と同じ(見直しで見つかった不具合: zsh は引用符なしの
//!   `$vl_sids` を分けず、当たらない glob で止まる)。zsh・bash が無い機械では何もせずに通る
//!
//! ## 実装への約束(公開の形。名前はこのテストが決めた。implementer はこれに従う)
//! ```text
//! src-tauri/src/agents/mod.rs:  pub mod subagents_remote;
//! src-tauri/src/agents/subagents_remote.rs(新しいファイル)
//!   pub const REMOTE_SUBAGENTS_BODY: &str;                                   // 本体(全ホスト同じ。sessionId・ホスト名・この Mac のパスを含まない)
//!   pub const REMOTE_SUBAGENTS_MARK_BEGIN: &str = "__VELLIS_SUBAGENTS_BEGIN__";
//!   pub const REMOTE_SUBAGENTS_MARK_END: &str = "__VELLIS_SUBAGENTS_END__";
//!   pub const REMOTE_SUBAGENTS_MARK_NO_TOOL: &str = "__VELLIS_SUBAGENTS_NO_TOOL__";     // `__VELLIS_SUBAGENTS_NO_TOOL__ <道具の名前>`
//!   pub const REMOTE_SUBAGENTS_MARK_TIMED_OUT: &str = "__VELLIS_SUBAGENTS_TIMED_OUT__"; // `__VELLIS_SUBAGENTS_TIMED_OUT__ <秒>`
//!   pub const REMOTE_SUBAGENTS_MARK_DONE: &str = "z";                         // 本体が最後まで走った印(BEGIN と END の間の最後の行・1 回)
//!   pub const REMOTE_SUBAGENTS_WATCHDOG_SECS: u64 = 10;                        // 本体の見張り(`${VELLIS_SUBAGENTS_WATCHDOG_SECS:-10}`)< REMOTE_RUN_TIMEOUT
//!   pub const REMOTE_SUBAGENTS_WATCHDOG_ENV: &str = "VELLIS_SUBAGENTS_WATCHDOG_SECS";
//!   pub fn remote_subagents_command(session_ids: &[&str]) -> Option<String>
//!     // 形の合う id(`[A-Za-z0-9_-]{1,120}`)だけ・重ねず・順のまま・REMOTE_MAX_SESSIONS 個まで。無ければ None。
//!     // = format!("vl_sids='{}'\n{}", ids.join(" "), REMOTE_SUBAGENTS_BODY)
//!   #[derive(Clone, Debug, PartialEq)]
//!   pub enum RemoteSubagentsFailure { NoTool(String), TimedOut, Unreadable(String) }
//!   pub fn parse_remote_subagents_output(stdout: &str, session_ids: &[&str])
//!       -> Result<HashMap<String /* sessionId */, Vec<SubagentFile>>, RemoteSubagentsFailure>
//!   pub fn remote_subagents_of_run(run: Result<String, RemoteFailure>, session_ids: &[&str]) -> HashMap<String, Vec<SubagentFile>>
//!     // run が Err・読み手が Err → 空の表(エラーにしない)。Ok → parse_remote_subagents_output の表
//!   pub fn remote_subagent_session_ids(read: &RemoteRead) -> Vec<String>
//!     // read.sessions のうち、行になるもの(pid が無いか、pid が read.ps にある)の sessionId を、順のまま・重ねず
//!   pub fn attach_remote_subagents(rows: &mut [AgentRow], subagents: &HashMap<String, Vec<SubagentFile>>, now_ms: u64)
//!     // = subagents::attach_subagents(rows, &mut |sid| subagents.get(sid).cloned().unwrap_or_default(), now_ms)
//! src-tauri/src/agents/remote.rs
//!   pub struct RemoteRead { …今まで…, pub subagents: HashMap<String, Vec<SubagentFile>> }   // parse_remote_output は空で作る
//!   run_once: parse_remote_output(REMOTE_COMMAND の出力)が Ok のあとに、remote_subagent_session_ids → remote_subagents_command が
//!     Some のときだけ run_fixed_command をもう 1 回 → remote_subagents_of_run の表を read.subagents に入れる(失敗しても read は Ok のまま)
//! src-tauri/src/agents/state.rs
//!   apply_remote_result: remote_rows_with_facts の直後(状態の時刻を前の回と合わせる tracking.changed.get・sort_rows・
//!     apply_rows の前)に attach_remote_subagents(&mut rows, &read.subagents, now)
//! src-tauri/src/agents/subagents.rs
//!   SubagentRow.started_at_ms: Option<u64>   // meta.json と jsonl の作られた時刻の早い方。どちらも無ければ、終わっていないものは
//!                                            // meta.json の更新時刻、終わったものは None(経過を出さない)。TS の写しは number | null
//! ```
//!
//! ## 出力の形(BEGIN と END の間。1 行も切り詰めない・前後の行=シェルの挨拶は捨てる)
//! ```text
//! a <sid> <id> <meta_size> <meta_mtime> <meta_birth> <log_size> <log_mtime> <log_birth> <meta.json の本文を 1 行にしたもの>
//! ```
//! - 区切りは空白 1 つ。最初の 9 欄のあとの空白 1 つより後ろは全部 meta.json の本文(空白を含んでよい・空でもよい)
//! - `sid` は渡した sessionId のどれか(形が合うもの)。`id` は `[A-Za-z0-9_-]{1,120}`。(sid, id) は 1 回だけ。1 つの sid は
//!   `MAX_SUBAGENTS`(500)行まで
//! - 数は 10 進の数字だけ(16 桁まで)。時刻は秒(読み手が ×1000 して ms にする)。`meta_size` は 65536 以下。本文は 65536 バイト以下
//! - `meta_birth`・`log_birth` は取れなければ `-`(GNU stat の `%W` の `0` も取れないと読む)。jsonl が無い(通常のファイルでない)ときは
//!   `log_size`・`log_mtime`・`log_birth` が 3 つとも `-`
//! - 本文が JSON のオブジェクトでなければ、そのサブエージェントだけを出さない(この Mac で読めない meta.json と同じ。全体は捨てない)
//! - 終わって 3 分を過ぎたもの(`"finished":true` で更新が 3 分より前)の行は出さなくてよい(出しても木には出ない)
//! - 最後の行は `z`(1 回)。NO_TOOL・TIMED_OUT の印の行があればそれぞれの失敗(z の有無を問わない)。NO_TOOL の値は道具の名前
//!   1 語(英小文字。本体が確かめる道具のどれか)で、ほかの値なら形の違う行(Unreadable)
//! - 空の行・タブ・空白 2 つ・数の欄の欠けも形の違う行
//!
//! ## 赤の源
//! `vellis_lib::agents::subagents_remote` が無いので、このファイルはコンパイルで赤(ほかの統合テストのバイナリは巻き込まない)。
//! acceptance_req122.rs も `SubagentRow.started_at_ms` を `Some(…)` と比べるようにしたので、Option に変えるまでコンパイルで赤。
//!
//! ## 判断の記録(test-writer 2026-12-21)
//! - 名前: 新しいファイルは `agents/subagents_remote.rs`(コマンドに `.claude/projects` を含むので、`.claude` を禁じる remote.rs には置かない)
//! - sessionId の渡し方: 本体の前の 1 行の代入(usage_remote の先例)。値は単引用符の中だが、形を確かめて `[A-Za-z0-9_-]` だけにするので、
//!   引用符を閉じる値は来ない。上限は要件94 の `REMOTE_MAX_SESSIONS`(1 回の一覧の上限)と同じ 256
//! - 時刻は秒(BSD の `stat -f`・GNU の `stat -c` のどちらでも取れる単位)。3 分・30 分の判定には足りる。この Mac の読み手との比べは秒に切り捨てて
//! - 作られた時刻が取れないとき(申し送り3・ステージ1 code-review 4): 終わったものは `started_at_ms` = None(経過を出さない)。終わって
//!   いないものは meta.json の更新時刻(ステージ1 の実測: meta.json は終わるときに置き換わるので、動いている間の更新時刻は始まった時刻に近い)。
//!   終わったものに meta の更新時刻を使うと経過がいつも 0 になる(code-review 4 の指摘)ので、経過を出さないほうを選んだ
//! - meta.json の本文は丸ごと 1 行にして送り、決まった項目だけを残すのはこの Mac の `parse_meta`(契約1 の型・長さ・sanitize を同じに効かせるため)
//! - 501 個以上: 本体は 1 セッション 500 行まで(名前順の先頭 500。この Mac の最初の 1 回と同じ選び方)。この Mac の「覚えを使って
//!   長く終わったものを後ろに回す」は、毎回新しく走るリモートでは使えない(試用での確認項目 6 と同じ限界)
//! - 見張りは 10 秒(1 回の上限 `REMOTE_RUN_TIMEOUT` 15 秒の中で終わる)。501 個のテストだけは、負荷の高い機械で落ちないよう見張りを 20 秒にする
//! - 結合は、純関数(remote_subagent_session_ids・remote_subagents_command・remote_subagents_of_run・attach_remote_subagents)を
//!   要件94 の fixture の出力(remote-output-macos.txt)で通して確かめ、run_once・apply_remote_result の配線はソースの順で見る
//!   (AgentsState と ssh を立てずに済ませる。要件94・104 の先例)
//! - リモートの `CLAUDE_CONFIG_DIR` は見ない(sshd は渡さない。usage_remote と同じ `$HOME/.claude/projects`)

use std::collections::{BTreeMap, BTreeSet};
use std::ffi::CString;
use std::io::Read;
use std::os::unix::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant, UNIX_EPOCH};

use vellis_lib::agents::claude_cli::ClaudeSession;
use vellis_lib::agents::remote::{parse_remote_output, remote_rows, RemoteFailure, RemoteRead, RemoteRowsInput};
use vellis_lib::agents::subagents::{
    parse_meta, subagent_tree, FileStat, RealFs, SubagentFile, SubagentReader, SubagentRow, SubagentState, FINISHED_SHOWN_MS, MAX_SUBAGENTS,
    STALLED_AFTER_MS,
};
use vellis_lib::agents::subagents_remote::{
    attach_remote_subagents, parse_remote_subagents_output, remote_subagent_session_ids, remote_subagents_command, remote_subagents_of_run,
    RemoteSubagentsFailure, REMOTE_SUBAGENTS_BODY, REMOTE_SUBAGENTS_MARK_BEGIN, REMOTE_SUBAGENTS_MARK_DONE, REMOTE_SUBAGENTS_MARK_END,
    REMOTE_SUBAGENTS_MARK_NO_TOOL, REMOTE_SUBAGENTS_MARK_TIMED_OUT, REMOTE_SUBAGENTS_WATCHDOG_ENV, REMOTE_SUBAGENTS_WATCHDOG_SECS,
};
use vellis_lib::agents::table::{display, AgentRow, Origin, RowStatus};
use vellis_lib::agents::{REMOTE_MAX_SESSIONS, REMOTE_OUTPUT_MAX_BYTES, REMOTE_RUN_TIMEOUT};

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

/// 作り物の sessionId(UUID の形。本物ではない)。
const SID1: &str = "5f0e8c2a-7b1d-4e3f-9a6c-0d1e2f3a4b5c";
/// 頼まないセッション(サブエージェントはあるが、コマンドに渡さない)。
const SID2: &str = "6a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
/// 頼むが subagents/ の無いセッション。
const SID3: &str = "7b2c3d4e-5f6a-4b7c-9d8e-0f1a2b3c4d5e";
const PROJECT: &str = "-Users-someone-work-demo";
const OTHER_PROJECT: &str = "-Users-someone-work-other";

// 作り物の agent id(17 文字の 16 進の形。本物ではない)
const T_TEAM: &str = "a1000000000000001";
const W_WRITER: &str = "a1000000000000002";
const E_EXPLORE: &str = "a1000000000000003";
const L_LONG: &str = "a1000000000000004";
const C_CONTROL: &str = "a1000000000000005";
const S_STALLED: &str = "a1000000000000006";
const O_OLD: &str = "a1000000000000007";
const BIG: &str = "a1000000000000008";
const FIFO: &str = "a1000000000000009";
const LINK: &str = "a100000000000000a";
const NOLOG: &str = "a100000000000000b";
const LOGLINK: &str = "a100000000000000c";
const NOTJSON: &str = "a100000000000000d";

/// 出力に出てはいけない目印。
const SECRET_LOG: &str = "SECRET-SUBAGENT-CONVERSATION-7Q";
const SECRET_SESSION: &str = "SECRET-SESSION-CONVERSATION-7Q";
const NOT_ASKED: &str = "NOT-ASKED-SESSION-MARK-7Q";
const OVERSIZE: &str = "OVERSIZE-META-MARK-7Q";
const LINK_TARGET: &str = "LINK-TARGET-META-MARK-7Q";

const SEC: u64 = 1000;
const MIN: u64 = 60 * SEC;

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as u64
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
    strip_line_comments(&std::fs::read_to_string(manifest_dir().join(rel)).unwrap_or_default())
}

/// `fn <name>(` の本体(`{` から対応する `}` まで)。
fn fn_body(code: &str, name: &str) -> String {
    let needle = format!("fn {name}(");
    let Some(start) = code.find(&needle) else {
        panic!("no `{needle}` in the source");
    };
    let open = code[start..].find('{').expect("fn body opens") + start;
    let mut depth = 0usize;
    for (i, c) in code[open..].char_indices() {
        match c {
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    return code[open..=open + i].to_string();
                }
            }
            _ => {}
        }
    }
    panic!("unbalanced fn body for {name}");
}

fn subagents_dir(home: &Path, project: &str, sid: &str) -> PathBuf {
    home.join(".claude").join("projects").join(project).join(sid).join("subagents")
}

fn set_mtime(path: &Path, at_ms: u64) {
    let file = std::fs::File::options().write(true).open(path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    file.set_modified(UNIX_EPOCH + Duration::from_millis(at_ms)).unwrap();
}

/// 通常のファイルを書き、更新時刻を `mtime_ms` にする。
fn put(path: &Path, bytes: &[u8], mtime_ms: u64) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, bytes).unwrap();
    set_mtime(path, mtime_ms);
}

fn mkfifo(path: &Path) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    let c = CString::new(path.as_os_str().as_bytes()).unwrap();
    assert_eq!(unsafe { libc::mkfifo(c.as_ptr(), 0o644) }, 0, "mkfifo {}", path.display());
}

fn meta_path(dir: &Path, id: &str) -> PathBuf {
    dir.join(format!("agent-{id}.meta.json"))
}

fn log_path(dir: &Path, id: &str) -> PathBuf {
    dir.join(format!("agent-{id}.jsonl"))
}

/// 会話の記録(中身は目印。読まれれば出力に出る)。
fn conversation() -> Vec<u8> {
    format!("{{\"type\":\"user\",\"message\":{{\"content\":\"{SECRET_LOG}\"}},\"timestamp\":\"2026-12-21T00:00:00.000Z\"}}\n").into_bytes()
}

/// HOME の中の全部(隠れたものも)の (道, 種類と大きさと mtime)。開かずに見る。
fn tree_snapshot(dir: &Path) -> BTreeMap<PathBuf, String> {
    fn walk(dir: &Path, out: &mut BTreeMap<PathBuf, String>) {
        for entry in std::fs::read_dir(dir).unwrap().flatten() {
            let path = entry.path();
            let meta = std::fs::symlink_metadata(&path).unwrap();
            let mtime = meta.modified().unwrap().duration_since(UNIX_EPOCH).unwrap().as_nanos();
            out.insert(path.clone(), format!("{:?} {} {mtime}", meta.file_type(), meta.len()));
            if meta.is_dir() {
                walk(&path, out);
            }
        }
    }
    let mut out = BTreeMap::new();
    walk(dir, &mut out);
    out
}

/// 1 回の実行の結果。`stdout` は EOF まで読めたときだけ。
struct ShRun {
    stdout: Option<String>,
    elapsed: Duration,
    finished_on_its_own: bool,
}

/// `command` を `/bin/sh -c` で動かす(環境は空にして HOME・PATH・extra だけ。cwd は `cwd`)。`deadline` を過ぎたら止めて帰る。
fn run_sh_in(command: &str, cwd: &Path, home: Option<&std::ffi::OsStr>, path: &str, extra_env: &[(&str, String)], deadline: Duration) -> ShRun {
    let mut cmd = Command::new("/bin/sh");
    cmd.arg("-c").arg(command).env_clear();
    if let Some(home) = home {
        cmd.env("HOME", home);
    }
    cmd.env("PATH", path).current_dir(cwd).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    for (key, value) in extra_env {
        cmd.env(key, value);
    }
    let started = Instant::now();
    let mut child = cmd.spawn().expect("spawn /bin/sh");
    let mut stdout = child.stdout.take().unwrap();
    let mut stderr = child.stderr.take().unwrap();
    let (tx, rx) = mpsc::channel::<String>();
    std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stdout.read_to_end(&mut buf);
        let _ = tx.send(String::from_utf8_lossy(&buf).into_owned());
    });
    std::thread::spawn(move || {
        let mut sink = Vec::new();
        let _ = stderr.read_to_end(&mut sink);
    });
    let mut finished_on_its_own = false;
    while started.elapsed() < deadline {
        if child.try_wait().unwrap().is_some() {
            finished_on_its_own = true;
            break;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    if !finished_on_its_own {
        let _ = child.kill();
    }
    let _ = child.wait();
    let remaining = deadline.saturating_sub(started.elapsed()).max(Duration::from_secs(3));
    let stdout = rx.recv_timeout(remaining).ok();
    ShRun { stdout, elapsed: started.elapsed(), finished_on_its_own }
}

fn run_sh(command: &str, home: &Path, path: &str, extra_env: &[(&str, String)], deadline: Duration) -> ShRun {
    run_sh_in(command, home, Some(home.as_os_str()), path, extra_env, deadline)
}

/// 中身を読む道具(jsonl を引数に取ってはいけないもの)。
const READERS: [&str; 26] = [
    "cat", "head", "tail", "grep", "egrep", "fgrep", "awk", "sed", "tr", "dd", "od", "hexdump", "xxd", "cut", "wc", "sort", "uniq", "strings",
    "less", "more", "base64", "tee", "paste", "nl", "fold", "rev",
];

fn real_tool(name: &str) -> Option<PathBuf> {
    ["/usr/bin", "/bin"].iter().map(|d| Path::new(d).join(name)).find(|p| p.exists())
}

/// 中身を読む道具を、引数を `log` に書いてから本物を動かす包みに替えた PATH(包みのフォルダが先頭)。
fn arg_logging_path(wrap: &Path, log: &Path) -> String {
    for tool in READERS {
        let Some(real) = real_tool(tool) else { continue };
        let script = wrap.join(tool);
        std::fs::write(&script, format!("#!/bin/sh\nprintf '%s\\n' \"$*\" >> '{}'\nexec '{}' \"$@\"\n", log.display(), real.display())).unwrap();
        std::fs::set_permissions(&script, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    }
    format!("{}:/usr/bin:/bin", wrap.display())
}

/// /usr/bin と /bin のすべて(`missing` を除く)への symlink を置いた PATH。
fn path_without(bin: &Path, missing: &str) -> String {
    for dir in ["/usr/bin", "/bin"] {
        for entry in std::fs::read_dir(dir).unwrap().flatten() {
            let name = entry.file_name();
            if name.to_string_lossy() == missing {
                continue;
            }
            let link = bin.join(&name);
            if !link.exists() && std::fs::symlink_metadata(&link).is_err() {
                std::os::unix::fs::symlink(entry.path(), &link).unwrap();
            }
        }
    }
    bin.to_string_lossy().into_owned()
}

fn alive(pid: i32) -> bool {
    unsafe { libc::kill(pid, 0) == 0 }
}

fn gone_within(pid: i32, grace: Duration) -> bool {
    let until = Instant::now() + grace;
    while Instant::now() < until {
        if !alive(pid) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    !alive(pid)
}

/// 単引用符で囲んだ部分を `''` にしたもの(シェルの文法の部分だけを見るため)。
fn shell_outside_single_quotes(command: &str) -> String {
    let mut out = String::new();
    let mut inside = false;
    for c in command.chars() {
        if c == '\'' {
            inside = !inside;
            out.push('\'');
        } else if !inside {
            out.push(c);
        }
    }
    assert!(!inside, "the single quotes of the body are balanced");
    out
}

fn words(text: &str) -> Vec<&str> {
    text.split(|c: char| !(c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '.')).filter(|w| !w.is_empty()).collect()
}

fn floor_s(ms: u64) -> u64 {
    ms / 1000 * 1000
}

/// この Mac で読んだものを秒に切り捨てたもの(リモートは秒で送る)。
fn floored(f: &SubagentFile) -> SubagentFile {
    let fl = |s: FileStat| FileStat { len: s.len, modified_ms: floor_s(s.modified_ms), created_ms: s.created_ms.map(floor_s) };
    SubagentFile { id: f.id.clone(), meta: f.meta.clone(), meta_stat: fl(f.meta_stat), log_stat: f.log_stat.map(fl) }
}

fn by_id(files: &[SubagentFile]) -> BTreeMap<String, SubagentFile> {
    let mut out = BTreeMap::new();
    for f in files {
        assert!(out.insert(f.id.clone(), f.clone()).is_none(), "{} twice", f.id);
    }
    out
}

fn find<'a>(rows: &'a [SubagentRow], id: &str) -> Option<&'a SubagentRow> {
    for r in rows {
        if r.id == id {
            return Some(r);
        }
        if let Some(found) = find(&r.children, id) {
            return Some(found);
        }
    }
    None
}

fn all_ids(rows: &[SubagentRow]) -> BTreeSet<String> {
    rows.iter().flat_map(|r| std::iter::once(r.id.clone()).chain(all_ids(&r.children))).collect()
}

/// 本物と同じ形の HOME を作る(`base` は秒にそろえた今)。SID1 にサブエージェント、SID2 は頼まないもの。
fn write_fixture_home(home: &Path, outside: &Path, base: u64) {
    let dir = subagents_dir(home, PROJECT, SID1);
    std::fs::create_dir_all(&dir).unwrap();
    // チームのメンバー(本物の形: agentType と name が同じ値・spawnDepth 0・finished なし・役の名前は customAgentType)
    put(
        &meta_path(&dir, T_TEAM),
        &serde_json::to_vec(&serde_json::json!({
            "agentType": "loop-item", "name": "loop-item", "teamName": "loop-team", "color": "blue", "spawnDepth": 0,
            "taskKind": "in_process_teammate", "customAgentType": "loop-item", "spawnedAgentType": "loop-item",
            "description": "要件の実装を進める", "model": "claude-sonnet-5-5"
        }))
        .unwrap(),
        base - 20 * MIN,
    );
    put(&log_path(&dir, T_TEAM), &conversation(), base - 20 * SEC);
    // T の下の test-writer(整形された複数行の JSON)
    put(
        &meta_path(&dir, W_WRITER),
        &serde_json::to_vec_pretty(&serde_json::json!({
            "agentType": "test-writer", "description": "受け入れのテストを書く", "model": "claude-opus-5-5", "spawnDepth": 2,
            "parentAgentId": T_TEAM, "requestShape": "background", "toolUseId": "toolu_fake_0001", "isBuiltIn": false,
            "inheritedWorktreePath": "/Users/someone/work/demo/.claude/worktrees/x"
        }))
        .unwrap(),
        base - 8 * MIN,
    );
    put(&log_path(&dir, W_WRITER), &conversation(), base - 5 * SEC);
    // W の下の Explore(終わって 1 分)
    put(
        &meta_path(&dir, E_EXPLORE),
        &serde_json::to_vec(&serde_json::json!({
            "agentType": "Explore", "description": "置き場を探す", "model": "claude-haiku-5-5", "spawnDepth": 3,
            "parentAgentId": W_WRITER, "finished": true
        }))
        .unwrap(),
        base - MIN,
    );
    put(&log_path(&dir, E_EXPLORE), &conversation(), base - MIN - 2 * SEC);
    // 長い説明(201 文字以上 → 捨てる)・親が見つからない(セッションの直下)
    put(
        &meta_path(&dir, L_LONG),
        &serde_json::to_vec(&serde_json::json!({
            "agentType": "general-purpose", "description": "x".repeat(250), "model": "opus", "spawnDepth": 2, "parentAgentId": "a9999999999999999"
        }))
        .unwrap(),
        base - 3 * MIN,
    );
    put(&log_path(&dir, L_LONG), &conversation(), base - 10 * SEC);
    // 制御文字・見えない文字
    put(
        &meta_path(&dir, C_CONTROL),
        &serde_json::to_vec(&serde_json::json!({
            "agentType": "general\tpurpose", "description": "line1\nline2\u{0007}\u{202E}end", "model": "claude-fable-5-2", "spawnDepth": 1
        }))
        .unwrap(),
        base - 2 * MIN,
    );
    put(&log_path(&dir, C_CONTROL), &conversation(), base - 30 * SEC);
    // 止まっている?(会話の記録が 40 分前)
    put(
        &meta_path(&dir, S_STALLED),
        &serde_json::to_vec(&serde_json::json!({"agentType": "implementer", "description": "実装する", "model": "claude-opus-5-5", "spawnDepth": 1}))
            .unwrap(),
        base - 60 * MIN,
    );
    put(&log_path(&dir, S_STALLED), &conversation(), base - 40 * MIN);
    // 終わって 10 分(木には出ない。行は出しても出さなくてもよい)
    put(
        &meta_path(&dir, O_OLD),
        &serde_json::to_vec(&serde_json::json!({"agentType": "test-runner", "description": "回す", "model": "claude-sonnet-5-5", "spawnDepth": 1, "finished": true}))
            .unwrap(),
        base - 10 * MIN,
    );
    put(&log_path(&dir, O_OLD), &conversation(), base - 10 * MIN - SEC);
    // 64 KiB を超える meta.json(読まない・出さない)
    let big = serde_json::to_vec(&serde_json::json!({"agentType": "Explore", "description": OVERSIZE, "pad": "y".repeat(70_000)})).unwrap();
    put(&meta_path(&dir, BIG), &big, base - MIN);
    put(&log_path(&dir, BIG), &conversation(), base - MIN);
    // FIFO の meta.json(開かない・止まらない)
    mkfifo(&meta_path(&dir, FIFO));
    put(&log_path(&dir, FIFO), &conversation(), base - MIN);
    // symlink の meta.json(辿らない)
    let target = outside.join("target.meta.json");
    put(&target, &serde_json::to_vec(&serde_json::json!({"agentType": "Explore", "description": LINK_TARGET})).unwrap(), base - MIN);
    std::os::unix::fs::symlink(&target, meta_path(&dir, LINK)).unwrap();
    // jsonl の無いもの(30 秒前に作られた meta.json)
    put(
        &meta_path(&dir, NOLOG),
        &serde_json::to_vec(&serde_json::json!({"agentType": "Plan", "description": "計画", "model": "claude-opus-5-5", "spawnDepth": 1})).unwrap(),
        base - 30 * SEC,
    );
    // jsonl が symlink のもの(jsonl の時刻は無いものと同じ)
    put(
        &meta_path(&dir, LOGLINK),
        &serde_json::to_vec(&serde_json::json!({"agentType": "Explore", "description": "辿らない", "model": "claude-haiku-5-5", "spawnDepth": 1})).unwrap(),
        base - 45 * SEC,
    );
    let log_target = outside.join("target.jsonl");
    put(&log_target, &conversation(), base - 5 * SEC);
    std::os::unix::fs::symlink(&log_target, log_path(&dir, LOGLINK)).unwrap();
    // JSON のオブジェクトでない meta.json(この Mac と同じく出さない)
    put(&meta_path(&dir, NOTJSON), b"[1,2]", base - MIN);
    // 名前の形が違うもの(読まない。名前のとおりにシェルで動いてはいけない)
    for name in ["agent-bad;id.meta.json", "agent-$(touch PWNED).meta.json", "agent-x y.meta.json", "agent-.meta.json"] {
        put(&dir.join(name), &serde_json::to_vec(&serde_json::json!({"agentType": "Explore"})).unwrap(), base - MIN);
    }
    // 関係の無いファイル・meta の無い jsonl
    put(&dir.join("README.md"), b"not a meta", base - MIN);
    put(&log_path(&dir, "a1fffffffffffffff"), &conversation(), base - MIN);
    // セッションの会話(読まない)
    put(&home.join(".claude/projects").join(PROJECT).join(format!("{SID1}.jsonl")), SECRET_SESSION.as_bytes(), base - MIN);
    // 頼まないセッション
    let other = subagents_dir(home, OTHER_PROJECT, SID2);
    put(
        &meta_path(&other, "a2000000000000001"),
        &serde_json::to_vec(&serde_json::json!({"agentType": "Explore", "description": NOT_ASKED})).unwrap(),
        base - MIN,
    );
}

/// 本体の BEGIN と END の間の行。
fn between_marks(stdout: &str) -> Vec<&str> {
    stdout.split('\n').skip_while(|l| *l != REMOTE_SUBAGENTS_MARK_BEGIN).skip(1).take_while(|l| *l != REMOTE_SUBAGENTS_MARK_END).collect()
}

// ---------------------------------------------------------------------------
// 1 コマンドの形
// ---------------------------------------------------------------------------

/// 1-1. コマンド = 1 行目の `vl_sids='…'` + 定数の本体。どの sessionId の組でも本体は同じ。渡す順は渡された順・重ねない。
#[test]
fn ac122_11_the_command_is_one_assignment_and_the_fixed_body() {
    assert!(!REMOTE_SUBAGENTS_BODY.trim().is_empty(), "the body exists");
    let mut bodies = BTreeSet::new();
    for ids in [vec![SID1], vec![SID1, SID3], vec![SID3, SID1, SID3, "abc_DEF-123"]] {
        let command = remote_subagents_command(&ids).expect("a command for good session ids");
        let (first, body) = command.split_once('\n').expect("two parts");
        let mut want: Vec<&str> = Vec::new();
        for id in &ids {
            if !want.contains(id) {
                want.push(id);
            }
        }
        assert_eq!(first, format!("vl_sids='{}'", want.join(" ")), "the first line holds the session ids only, in order, each once");
        assert_eq!(body, REMOTE_SUBAGENTS_BODY, "the rest is the fixed body");
        assert_eq!(remote_subagents_command(&ids), Some(command.clone()), "the same ids give the same string (any host)");
        bodies.insert(body.to_string());
    }
    assert_eq!(bodies.len(), 1, "one body for every host and every set of sessions");
    for id in [SID1, SID3] {
        assert!(!REMOTE_SUBAGENTS_BODY.contains(id), "no session id inside the body");
    }
}

/// 1-2. 形の合わない sessionId は渡らない(コマンドのどこにも出ない)。合うものだけなら作り、1 つも無ければ None(走らせない)。
#[test]
fn ac122_11_a_session_id_of_another_form_never_reaches_the_command() {
    let long_ok = "a".repeat(120);
    let too_long = format!("q{}", "z".repeat(120));
    let bad: Vec<String> = vec![
        String::new(),
        "zq;rm -rf x".into(),
        "zq'x".into(),
        "zq$(id)".into(),
        "zq`id`".into(),
        "zq\nx".into(),
        "zq x".into(),
        "zq\tx".into(),
        "zq/../x".into(),
        "zq*".into(),
        "zq?".into(),
        "zq\"x".into(),
        "zq|x".into(),
        "zq&x".into(),
        "zq>x".into(),
        "zq<x".into(),
        "zq\\x".into(),
        "zq.x".into(),
        "zq:x".into(),
        "zq$x".into(),
        "zq{x}".into(),
        "ＺＱ".into(),
        "zq\u{0}x".into(),
        too_long.clone(),
    ];
    for b in &bad {
        assert_eq!(remote_subagents_command(&[b.as_str()]), None, "{b:?} alone: no command (nothing to ask)");
    }
    assert_eq!(remote_subagents_command(&[]), None, "no session id: no command");
    let mut mixed: Vec<&str> = bad.iter().map(String::as_str).collect();
    mixed.insert(3, SID1);
    mixed.push(long_ok.as_str());
    let command = remote_subagents_command(&mixed).expect("the good ones still make a command");
    let first = command.split('\n').next().unwrap();
    assert_eq!(first, format!("vl_sids='{SID1} {long_ok}'"), "only the ids of the agreed form (120 characters is still one)");
    for b in bad.iter().filter(|b| !b.is_empty()) {
        assert!(!command.contains(b.as_str()), "{b:?} must not appear anywhere in the command");
    }
    assert!(
        first.chars().all(|c| c.is_ascii_alphanumeric() || "_-' =".contains(c)),
        "the first line is letters, digits, '_', '-', spaces and the quotes only: {first:?}"
    );
}

/// 1-3. 数の上限: REMOTE_MAX_SESSIONS(256)個まで(先頭から)。
#[test]
fn ac122_11_at_most_the_session_limit_is_passed() {
    assert_eq!(REMOTE_MAX_SESSIONS, 256);
    let ids: Vec<String> = (0..300).map(|i| format!("s{i:04}")).collect();
    let refs: Vec<&str> = ids.iter().map(String::as_str).collect();
    let command = remote_subagents_command(&refs).unwrap();
    let first = command.split('\n').next().unwrap();
    let passed: Vec<&str> = first.trim_start_matches("vl_sids='").trim_end_matches('\'').split(' ').collect();
    assert_eq!(passed.len(), REMOTE_MAX_SESSIONS);
    assert_eq!(passed, refs[..REMOTE_MAX_SESSIONS].to_vec(), "the first ones, in order");
}

/// 1-4. 本体の走査: 読むのは `$HOME/.claude/projects` の下だけ。設定・資格情報・履歴・`.ssh`・`.codex` に触れない。書かない(リダイレクトは
///      /dev/null だけ・入力のリダイレクトも /dev/null だけ)。書く・外へ出る・ほかの言語の道具を使わない。jsonl の行に中身を読む道具が無い。
#[test]
fn ac122_11_the_body_reads_only_the_projects_and_writes_nothing() {
    let body = REMOTE_SUBAGENTS_BODY;
    let lower = body.to_lowercase();
    for needle in [
        "settings", "credentials", ".ssh", "history", "todos", "auth", "keychain", "/etc/", "statsig", "shell-snapshots", ".codex", "oauth", "of=",
        "$shell", "claude_config_dir",
    ] {
        assert!(!lower.contains(needle), "the body must not name {needle:?}");
    }
    for word in words(body) {
        assert!(
            ![
                "rm", "mv", "cp", "ln", "tee", "touch", "mkdir", "chmod", "chown", "mkfifo", "truncate", "install", "curl", "wget", "nc", "ssh", "scp",
                "python", "python3", "perl", "ruby", "node", "jq", "eval", "sudo", "base64", "exec", "source",
            ]
            .contains(&word),
            "the body must not use {word:?}"
        );
    }
    let dots = body.matches(".claude").count();
    assert!(dots > 0, "the body reads the remote's .claude/projects");
    assert_eq!(body.matches(".claude/projects").count(), dots, ".claude only as .claude/projects");
    assert!(body.contains("HOME"), "the remote's own $HOME");

    let shell = shell_outside_single_quotes(body);
    let mut rest = shell.clone();
    for allowed in ["2>/dev/null", ">/dev/null", "2>&1", "3>&-", "</dev/null"] {
        rest = rest.replace(allowed, "");
    }
    assert!(!rest.contains('>'), "the shell part redirects its output only to /dev/null:\n{shell}");
    assert!(!rest.contains('<'), "the shell part reads no file by redirection (only /dev/null):\n{shell}");
    for line in body.lines().filter(|l| l.contains("jsonl")) {
        for tool in words(line) {
            assert!(!READERS.contains(&tool), "a line with jsonl uses no tool that reads its content ({tool}): {line}");
        }
    }
}

/// 1-5. 見張り・上限・印: `${VELLIS_SUBAGENTS_WATCHDOG_SECS:-10}` で孫まで TERM・1 回の上限(15 秒)より短い・1 セッション 500・64 KiB・
///      ロケールは C・印は決まった綴り。
#[test]
fn ac122_11_the_watchdog_the_limits_and_the_marks() {
    let body = REMOTE_SUBAGENTS_BODY;
    assert_eq!(REMOTE_SUBAGENTS_WATCHDOG_SECS, 10);
    assert_eq!(REMOTE_SUBAGENTS_WATCHDOG_ENV, "VELLIS_SUBAGENTS_WATCHDOG_SECS");
    assert!(
        body.contains(&format!("${{{REMOTE_SUBAGENTS_WATCHDOG_ENV}:-{REMOTE_SUBAGENTS_WATCHDOG_SECS}}}")),
        "the watchdog's default is written in the body"
    );
    assert_eq!(REMOTE_RUN_TIMEOUT, Duration::from_secs(15), "the Agents window's limit is unchanged");
    assert!(REMOTE_SUBAGENTS_WATCHDOG_SECS < REMOTE_RUN_TIMEOUT.as_secs(), "the watchdog ends the run before the connection is cut");
    for needle in ["pgrep -P", "kill -TERM", "</dev/null", "LC_ALL=C"] {
        assert!(body.contains(needle), "the body has {needle:?}");
    }
    assert_eq!(MAX_SUBAGENTS, 500);
    assert!(body.contains("500"), "at most 500 meta.json of a session (the digits written by hand)");
    assert!(body.contains("65536"), "a meta.json over 64 KiB is not sent (the digits written by hand)");
    assert_eq!(REMOTE_SUBAGENTS_MARK_BEGIN, "__VELLIS_SUBAGENTS_BEGIN__");
    assert_eq!(REMOTE_SUBAGENTS_MARK_END, "__VELLIS_SUBAGENTS_END__");
    assert_eq!(REMOTE_SUBAGENTS_MARK_NO_TOOL, "__VELLIS_SUBAGENTS_NO_TOOL__");
    assert_eq!(REMOTE_SUBAGENTS_MARK_TIMED_OUT, "__VELLIS_SUBAGENTS_TIMED_OUT__");
    assert_eq!(REMOTE_SUBAGENTS_MARK_DONE, "z");
    for mark in [REMOTE_SUBAGENTS_MARK_BEGIN, REMOTE_SUBAGENTS_MARK_END, REMOTE_SUBAGENTS_MARK_NO_TOOL, REMOTE_SUBAGENTS_MARK_TIMED_OUT] {
        assert!(body.contains(mark), "the body writes {mark}");
    }
    assert!(REMOTE_OUTPUT_MAX_BYTES == 1024 * 1024, "the output limit of 要件94");
}

// ---------------------------------------------------------------------------
// 2 実際に sh で走らせる(本物と同じ形の HOME)
// ---------------------------------------------------------------------------

/// 2-1. 本物と同じ形の HOME で本体を走らせると、読み手の結果が、同じ HOME をこの Mac の読み手(ステージ1)で読んだものと同じ(秒に切り捨て)。
///      木も同じ。jsonl・セッションの会話・頼まないセッション・64 KiB 超・symlink の先は出力に出ない。中身を読む道具は jsonl を引数に取らない。
///      HOME の中は変わらない(名前に `$(…)` のあるファイルでもシェルの命令にならない)。
#[test]
fn ac122_11_the_body_on_this_mac_gives_what_the_local_reader_reads() {
    let home = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    let base = now_ms() / 1000 * 1000;
    write_fixture_home(home.path(), outside.path(), base);
    let wrap = tempfile::tempdir().unwrap();
    let args_log = outside.path().join("args.log");
    let path = arg_logging_path(wrap.path(), &args_log);

    let asked = [SID1, SID3];
    let command = remote_subagents_command(&asked).unwrap();
    let before = tree_snapshot(home.path());
    let run = run_sh(&command, home.path(), &path, &[], Duration::from_secs(30));
    let after = tree_snapshot(home.path());
    assert!(run.finished_on_its_own, "the command ends on its own (a FIFO does not hold it): {:?}", run.elapsed);
    let stdout = run.stdout.expect("stdout");
    assert_eq!(before, after, "the command writes nothing in the home (no PWNED, sizes and times the same)");
    for secret in [SECRET_LOG, SECRET_SESSION, NOT_ASKED, OVERSIZE, LINK_TARGET] {
        assert!(!stdout.contains(secret), "{secret} must not come back\n{stdout}");
    }
    let args = std::fs::read_to_string(&args_log).unwrap_or_default();
    for line in args.lines() {
        assert!(!line.contains(".jsonl"), "a tool that reads content was given a jsonl: {line}");
    }
    assert_eq!(between_marks(&stdout).last(), Some(&REMOTE_SUBAGENTS_MARK_DONE), "the done mark ends the lines\n{stdout}");

    let map = parse_remote_subagents_output(&stdout, &asked).unwrap_or_else(|e| panic!("the body's own output reads: {e:?}\n{stdout}"));
    assert!(map.keys().all(|k| k == SID1), "only the session that has subagents: {:?}", map.keys().collect::<Vec<_>>());
    let remote = by_id(map.get(SID1).map(Vec::as_slice).unwrap_or(&[]));

    let mut reader = SubagentReader::new(RealFs, home.path().join(".claude").join("projects"));
    let local_files: Vec<SubagentFile> = reader.scan(SID1).iter().map(floored).collect();
    let local = by_id(&local_files);
    let now = base + SEC;
    let long_finished: BTreeSet<&String> =
        local.iter().filter(|(_, f)| f.meta.finished && now.saturating_sub(f.meta_stat.modified_ms) > FINISHED_SHOWN_MS).map(|(id, _)| id).collect();
    for (id, f) in &remote {
        assert_eq!(Some(f), local.get(id), "{id}: the remote reads what this Mac reads");
    }
    for id in local.keys() {
        if !long_finished.contains(id) {
            assert!(remote.contains_key(id), "{id}: read on this Mac, so it comes back from the remote too");
        }
    }
    for gone in [BIG, FIFO, LINK, NOTJSON] {
        assert!(!remote.contains_key(gone), "{gone}: not a meta.json to read (over 64 KiB / FIFO / link / not an object)");
    }
    assert!(remote.keys().all(|id| id.starts_with("a1")), "no file of another name form: {:?}", remote.keys().collect::<Vec<_>>());
    assert_eq!(remote[NOLOG].log_stat, None, "no jsonl: no times of it");
    assert_eq!(remote[LOGLINK].log_stat, None, "a linked jsonl is not followed");
    assert!(remote[S_STALLED].log_stat.is_some());

    // 木(判定の純関数は共通)
    let remote_vec: Vec<SubagentFile> = remote.values().cloned().collect();
    let remote_tree = subagent_tree(&remote_vec, now);
    assert_eq!(remote_tree, subagent_tree(&local_files, now), "the same rows as this Mac");
    let t = find(&remote_tree, T_TEAM).expect("the team member");
    assert_eq!((t.team.as_deref(), t.agent_type.as_deref()), (Some("loop-item"), Some("loop-item")), "a team member: the same word twice");
    assert_eq!(t.state, SubagentState::Running);
    assert_eq!(t.model.as_deref(), Some("Sonnet 5.5"));
    let w = t.children.iter().find(|r| r.id == W_WRITER).expect("the test-writer under the team member (a pretty-printed meta.json)");
    assert_eq!(w.description.as_deref(), Some("受け入れのテストを書く"));
    assert_eq!(w.model.as_deref(), Some("Opus 5.5"));
    let e = w.children.iter().find(|r| r.id == E_EXPLORE).expect("Explore under the test-writer");
    assert_eq!(e.state, SubagentState::Finished);
    let l = remote_tree.iter().find(|r| r.id == L_LONG).expect("a parent not found: at the top");
    assert_eq!(l.description, None, "a description over 200 characters is dropped");
    let c = find(&remote_tree, C_CONTROL).unwrap();
    let desc = c.description.as_deref().unwrap_or("");
    assert!(!desc.chars().any(|ch| ch.is_control() || ch == '\u{202E}'), "cleaned: {desc:?}");
    assert!(desc.contains("line1") && desc.contains("end"), "{desc:?}");
    assert_eq!(find(&remote_tree, S_STALLED).unwrap().state, SubagentState::Stalled);
    assert!(find(&remote_tree, O_OLD).is_none(), "finished 10 minutes ago: not shown");
    assert!(STALLED_AFTER_MS < 40 * MIN);
}

/// 2-2. 501 個以上: 1 セッションから送るのは 500 個まで(名前順の先頭 500 = この Mac の最初の読み取りと同じ)。行の数の上限を越えない。
#[test]
fn ac122_11_at_most_500_subagents_of_a_session_come_back() {
    let home = tempfile::tempdir().unwrap();
    let base = now_ms() / 1000 * 1000;
    let dir = subagents_dir(home.path(), PROJECT, SID1);
    let ids: Vec<String> = (0..MAX_SUBAGENTS + 7).map(|i| format!("a{:016x}", i * 7919)).collect();
    for id in &ids {
        put(&meta_path(&dir, id), br#"{"agentType":"Explore","description":"d","model":"opus","spawnDepth":1}"#, base - 10 * SEC);
    }
    let command = remote_subagents_command(&[SID1]).unwrap();
    // 負荷の高い機械でも落ちないよう、この 1 本だけ見張りを 20 秒に(本体の既定は 10 秒)
    let env = [(REMOTE_SUBAGENTS_WATCHDOG_ENV, "20".to_string())];
    let run = run_sh(&command, home.path(), "/usr/bin:/bin", &env, Duration::from_secs(40));
    assert!(run.finished_on_its_own, "{:?}", run.elapsed);
    let stdout = run.stdout.expect("stdout");
    let lines = between_marks(&stdout);
    assert_eq!(lines.iter().filter(|l| l.starts_with("a ")).count(), MAX_SUBAGENTS, "500 lines of the session, not more");
    let map = parse_remote_subagents_output(&stdout, &[SID1]).unwrap_or_else(|e| panic!("{e:?}"));
    let got: BTreeSet<String> = map[SID1].iter().map(|f| f.id.clone()).collect();
    let mut sorted = ids.clone();
    sorted.sort();
    let want: BTreeSet<String> = sorted.into_iter().take(MAX_SUBAGENTS).collect();
    assert_eq!(got, want, "the first 500 in name order (the same as this Mac's first read)");
    let local: BTreeSet<String> =
        SubagentReader::new(RealFs, home.path().join(".claude/projects")).scan(SID1).into_iter().map(|f| f.id).collect();
    assert_eq!(got, local, "the same 500 as this Mac's first read");
}

/// 2-3. HOME が空・無い・頼んだセッションに subagents/ が無い: 何も読まず、完了の印で終わる。読み手は空(Ok)。
#[test]
fn ac122_11_no_home_or_no_folder_is_an_empty_answer() {
    let cwd = tempfile::tempdir().unwrap();
    let command = remote_subagents_command(&[SID3]).unwrap();
    for (what, home) in [("no HOME", None), ("an empty HOME", Some(std::ffi::OsStr::new("")))] {
        let run = run_sh_in(&command, cwd.path(), home, "/usr/bin:/bin", &[], Duration::from_secs(20));
        assert!(run.finished_on_its_own, "{what}");
        let stdout = run.stdout.expect("stdout");
        let map = parse_remote_subagents_output(&stdout, &[SID3]).unwrap_or_else(|e| panic!("{what}: {e:?}\n{stdout}"));
        assert!(map.values().all(Vec::is_empty), "{what}: nothing");
    }
    let home = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(home.path().join(".claude/projects").join(PROJECT)).unwrap();
    let run = run_sh(&command, home.path(), "/usr/bin:/bin", &[], Duration::from_secs(20));
    let stdout = run.stdout.expect("stdout");
    let map = parse_remote_subagents_output(&stdout, &[SID3]).unwrap_or_else(|e| panic!("{e:?}\n{stdout}"));
    assert!(map.get(SID3).is_none_or(Vec::is_empty), "no subagents/ folder: none");
}

// ---------------------------------------------------------------------------
// 3 形の違う出力・道具が無い・見張り・上限 → サブエージェントなし
// ---------------------------------------------------------------------------

const T0: u64 = 1_796_400_000; // 秒

fn line(sid: &str, id: &str, meta: [&str; 3], log: [&str; 3], json: &str) -> String {
    format!("a {sid} {id} {} {} {} {} {} {} {json}", meta[0], meta[1], meta[2], log[0], log[1], log[2])
}

fn good_line(sid: &str, id: &str, json: &str) -> String {
    let m = (T0 - 120).to_string();
    let b = (T0 - 600).to_string();
    let lm = (T0 - 5).to_string();
    line(sid, id, [&json.len().to_string(), &m, &b], ["4000", &lm, &b], json)
}

fn output_of(lines: &[String]) -> String {
    let mut s = String::from("Last login: Sun Dec 21 09:00:00 on ttys004\n");
    s.push_str(REMOTE_SUBAGENTS_MARK_BEGIN);
    s.push('\n');
    for l in lines {
        s.push_str(l);
        s.push('\n');
    }
    s.push_str(REMOTE_SUBAGENTS_MARK_DONE);
    s.push('\n');
    s.push_str(REMOTE_SUBAGENTS_MARK_END);
    s.push_str("\nConnection to mini closed.\n");
    s
}

const J_RUN: &str = r#"{"agentType":"test-writer","description":"テストを書く","model":"claude-opus-5-5","spawnDepth":1}"#;

/// 3-1. 決まった形の行の読み方: 数は秒 → ms・作られた時刻・jsonl の 3 欄・本文は parse_meta(空白を含んでよい)。シェルの挨拶は捨てる。
#[test]
fn ac122_11_the_agreed_lines_are_read() {
    let spaced = r#"{"agentType": "Explore", "description": "two words here", "model": "opus", "spawnDepth": 2, "parentAgentId": "a1"}"#;
    let out = output_of(&[
        good_line(SID1, "a1", J_RUN),
        line(SID1, "a2", [&spaced.len().to_string(), &T0.to_string(), "-"], ["-", "-", "-"], spaced),
        good_line(SID3, "a3", r#"{"agentType":"Plan","finished":true}"#),
        good_line(SID1, "a4", "[1,2]"),
    ]);
    let map = parse_remote_subagents_output(&out, &[SID1, SID3]).unwrap_or_else(|e| panic!("{e:?}"));
    let one = by_id(&map[SID1]);
    assert_eq!(one.keys().map(String::as_str).collect::<Vec<_>>(), vec!["a1", "a2"], "a4 is not a JSON object: left out, like this Mac");
    assert_eq!(one["a1"].meta, parse_meta(J_RUN.as_bytes()).unwrap());
    assert_eq!(
        one["a1"].meta_stat,
        FileStat { len: J_RUN.len() as u64, modified_ms: (T0 - 120) * 1000, created_ms: Some((T0 - 600) * 1000) }
    );
    assert_eq!(one["a1"].log_stat, Some(FileStat { len: 4000, modified_ms: (T0 - 5) * 1000, created_ms: Some((T0 - 600) * 1000) }));
    assert_eq!(one["a2"].meta, parse_meta(spaced.as_bytes()).unwrap(), "the rest of the line is the meta.json, spaces and all");
    assert_eq!(one["a2"].meta_stat.created_ms, None, "`-`: no creation time");
    assert_eq!(one["a2"].log_stat, None, "no jsonl");
    assert!(map[SID3][0].meta.finished);
}

/// 3-2. 形の違う行が 1 つでもあれば全部捨てる(Unreadable。理由は ASCII で、行の中身を繰り返さない)。
#[test]
fn ac122_11_one_line_of_another_form_throws_the_whole_output_away() {
    let base = vec![good_line(SID1, "a1", J_RUN), good_line(SID1, "a2", J_RUN)];
    let big_json = format!(r#"{{"agentType":"Explore","pad":"{}"}}"#, "p".repeat(65_536));
    let n = (T0).to_string();
    let bad: Vec<(&str, String)> = vec![
        ("another kind", format!("x {SID1} a9 10 {n} {n} 10 {n} {n} {{}}")),
        ("a session not asked", good_line(SID2, "a9", J_RUN)),
        ("a session id of another form", good_line("BADSID;x", "a9", J_RUN)),
        ("an agent id of another form", good_line(SID1, "a9;x", J_RUN)),
        ("an agent id of 121 characters", good_line(SID1, &"b".repeat(121), J_RUN)),
        ("not a number", line(SID1, "a9", ["1x", &n, &n], ["1", &n, &n], J_RUN)),
        ("a negative number", line(SID1, "a9", ["-1", &n, &n], ["1", &n, &n], J_RUN)),
        ("a fraction", line(SID1, "a9", ["1", "1796400000.5", &n], ["1", &n, &n], J_RUN)),
        ("17 digits", line(SID1, "a9", ["1", "17964000001234567", &n], ["1", &n, &n], J_RUN)),
        ("the meta time missing", line(SID1, "a9", ["1", "-", &n], ["1", &n, &n], J_RUN)),
        ("half of the jsonl fields", line(SID1, "a9", ["1", &n, &n], ["-", &n, "-"], J_RUN)),
        ("the jsonl time missing alone", line(SID1, "a9", ["1", &n, &n], ["10", "-", "-"], J_RUN)),
        ("a meta.json over 64 KiB", line(SID1, "a9", ["65537", &n, &n], ["1", &n, &n], J_RUN)),
        ("a body over 64 KiB", line(SID1, "a9", ["10", &n, &n], ["1", &n, &n], &big_json)),
        ("too few fields", format!("a {SID1} a9 10 {n} {n} 10 {n}")),
        ("a tab", good_line(SID1, "a9", J_RUN).replacen(' ', "\t", 1)),
        ("two spaces", good_line(SID1, "a9", J_RUN).replacen(' ', "  ", 1)),
        ("the same subagent twice", good_line(SID1, "a1", J_RUN)),
        ("an empty line", String::new()),
        ("a NO_TOOL mark of no known tool", format!("{REMOTE_SUBAGENTS_MARK_NO_TOOL} rm -rf")),
    ];
    for (what, l) in &bad {
        let mut lines = base.clone();
        lines.insert(1, l.clone());
        let out = output_of(&lines);
        match parse_remote_subagents_output(&out, &[SID1, SID3]) {
            Err(RemoteSubagentsFailure::Unreadable(reason)) => {
                assert!(reason.is_ascii(), "{what}: {reason}");
                assert!(!reason.contains("BADSID") && !reason.contains("a9;x"), "{what}: the reason does not repeat the line: {reason}");
            }
            other => panic!("{what}: the whole output is thrown away, got {other:?}"),
        }
        assert!(remote_subagents_of_run(Ok(out), &[SID1, SID3]).is_empty(), "{what}: no subagents at all");
    }
    // 印の欠け・重なり
    let good = output_of(&base);
    assert!(parse_remote_subagents_output(&good, &[SID1]).is_ok(), "the base output reads");
    let cases: Vec<(&str, String)> = vec![
        ("no begin mark", good.replace(REMOTE_SUBAGENTS_MARK_BEGIN, "")),
        ("no end mark", good.replace(REMOTE_SUBAGENTS_MARK_END, "")),
        ("no done mark", good.replace("\nz\n", "\n")),
        ("the done mark twice", good.replace("\nz\n", "\nz\nz\n")),
        ("the done mark not last", good.replace(&format!("{}\nz\n", base[1]), &format!("z\n{}\n", base[1]))),
    ];
    for (what, out) in cases {
        assert!(matches!(parse_remote_subagents_output(&out, &[SID1]), Err(RemoteSubagentsFailure::Unreadable(_))), "{what}");
        assert!(remote_subagents_of_run(Ok(out), &[SID1]).is_empty(), "{what}");
    }
}

/// 3-3. 1 つのセッションに 501 行 → 行の数の上限を越えたので全部捨てる。出力の大きさが REMOTE_OUTPUT_MAX_BYTES を越える → 全部捨てる。
#[test]
fn ac122_11_over_the_limits_nothing_is_used() {
    let lines: Vec<String> = (0..=MAX_SUBAGENTS).map(|i| good_line(SID1, &format!("a{i:05}"), J_RUN)).collect();
    let out = output_of(&lines);
    assert!(matches!(parse_remote_subagents_output(&out, &[SID1]), Err(RemoteSubagentsFailure::Unreadable(_))), "501 lines of a session");
    let ok: Vec<String> = lines[..MAX_SUBAGENTS].to_vec();
    assert_eq!(parse_remote_subagents_output(&output_of(&ok), &[SID1]).unwrap()[SID1].len(), MAX_SUBAGENTS, "500 lines read");

    let pad = format!(r#"{{"agentType":"Explore","description":"d","pad":"{}"}}"#, "p".repeat(2_000));
    let mut big = Vec::new();
    for sid in [SID1, SID3] {
        for i in 0..300 {
            big.push(good_line(sid, &format!("b{i:05}"), &pad));
        }
    }
    let out = output_of(&big);
    assert!(out.len() > REMOTE_OUTPUT_MAX_BYTES, "the fixture is over the limit: {}", out.len());
    assert!(matches!(parse_remote_subagents_output(&out, &[SID1, SID3]), Err(RemoteSubagentsFailure::Unreadable(_))));
    assert!(remote_subagents_of_run(Ok(out), &[SID1, SID3]).is_empty());
}

/// 3-4. NO_TOOL・TIMED_OUT の印(z の有無を問わない)・接続の失敗 → それぞれの失敗。remote_subagents_of_run は空(エラーにしない)。
#[test]
fn ac122_11_marks_and_run_failures_give_no_subagents() {
    let lines = vec![good_line(SID1, "a1", J_RUN)];
    let no_tool = output_of(&lines).replace("\nz\n", &format!("\n{REMOTE_SUBAGENTS_MARK_NO_TOOL} stat\n"));
    assert_eq!(parse_remote_subagents_output(&no_tool, &[SID1]), Err(RemoteSubagentsFailure::NoTool("stat".into())));
    let timed = output_of(&lines).replace("\nz\n", &format!("\n{REMOTE_SUBAGENTS_MARK_TIMED_OUT} 10\n"));
    assert_eq!(parse_remote_subagents_output(&timed, &[SID1]), Err(RemoteSubagentsFailure::TimedOut));
    let timed_done = output_of(&lines).replace("\nz\n", &format!("\nz\n{REMOTE_SUBAGENTS_MARK_TIMED_OUT} 10\n"));
    assert_eq!(parse_remote_subagents_output(&timed_done, &[SID1]), Err(RemoteSubagentsFailure::TimedOut));
    for out in [no_tool, timed, timed_done, "garbage".to_string(), String::new()] {
        assert!(remote_subagents_of_run(Ok(out), &[SID1]).is_empty());
    }
    for failure in [
        RemoteFailure::TimedOut,
        RemoteFailure::ConnectTimedOut,
        RemoteFailure::AuthFailed,
        RemoteFailure::Unreachable("no route".into()),
        RemoteFailure::Unreadable("The output is larger than 1048576 bytes.".into()),
    ] {
        assert!(remote_subagents_of_run(Err(failure.clone()), &[SID1]).is_empty(), "{failure:?}: no subagents, no error");
    }
    let good = remote_subagents_of_run(Ok(output_of(&lines)), &[SID1]);
    assert_eq!(good[SID1].len(), 1, "a good run gives its subagents");
}

/// 3-5. 実機(sshd 無し): stat の無い PATH・pgrep の無い PATH では `__VELLIS_SUBAGENTS_NO_TOOL__ <名前>` で終わり、読み手は NoTool。
#[test]
fn ac122_11_a_missing_tool_is_named() {
    let home = tempfile::tempdir().unwrap();
    let base = now_ms() / 1000 * 1000;
    put(&meta_path(&subagents_dir(home.path(), PROJECT, SID1), "a1"), J_RUN.as_bytes(), base - MIN);
    let command = remote_subagents_command(&[SID1]).unwrap();
    for tool in ["stat", "pgrep"] {
        let bin = tempfile::tempdir().unwrap();
        let path = path_without(bin.path(), tool);
        let run = run_sh(&command, home.path(), &path, &[], Duration::from_secs(20));
        assert!(run.finished_on_its_own, "{tool}: the command ends on its own");
        let stdout = run.stdout.expect("stdout");
        assert!(stdout.lines().any(|l| l == format!("{REMOTE_SUBAGENTS_MARK_NO_TOOL} {tool}")), "{tool}\n{stdout}");
        assert_eq!(parse_remote_subagents_output(&stdout, &[SID1]), Err(RemoteSubagentsFailure::NoTool(tool.to_string())));
        assert!(remote_subagents_of_run(Ok(stdout), &[SID1]).is_empty());
    }
}

/// 3-6. 見張り: 遅い偽の stat(PATH の先頭)と `VELLIS_SUBAGENTS_WATCHDOG_SECS=1` → 数秒で TIMED_OUT の印で終わり、読み手は TimedOut。
///      偽の stat とその子(sleep)が残らない。
#[test]
fn ac122_11_the_watchdog_stops_a_slow_run_and_leaves_nothing() {
    let home = tempfile::tempdir().unwrap();
    let base = now_ms() / 1000 * 1000;
    let dir = subagents_dir(home.path(), PROJECT, SID1);
    put(&meta_path(&dir, "a1"), J_RUN.as_bytes(), base - MIN);
    put(&log_path(&dir, "a1"), &conversation(), base - SEC);
    let fake = tempfile::tempdir().unwrap();
    let pids = fake.path().join("pids");
    let stat = fake.path().join("stat");
    std::fs::write(&stat, "#!/bin/sh\necho $$ >> \"$VL_TEST_PIDS\"\nsleep 30 &\necho $! >> \"$VL_TEST_PIDS\"\nwait\n").unwrap();
    std::fs::set_permissions(&stat, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();

    let path = format!("{}:/usr/bin:/bin", fake.path().display());
    let env = [(REMOTE_SUBAGENTS_WATCHDOG_ENV, "1".to_string()), ("VL_TEST_PIDS", pids.to_string_lossy().into_owned())];
    let run = run_sh(&remote_subagents_command(&[SID1]).unwrap(), home.path(), &path, &env, Duration::from_secs(20));

    let recorded: Vec<i32> = std::fs::read_to_string(&pids).unwrap_or_default().lines().filter_map(|l| l.trim().parse().ok()).collect();
    let leftovers: Vec<i32> = recorded.iter().copied().filter(|pid| !gone_within(*pid, Duration::from_secs(3))).collect();
    for pid in &leftovers {
        unsafe {
            libc::kill(*pid, libc::SIGKILL);
        }
    }
    assert!(recorded.len() >= 2, "the fake stat ran and started its sleep: {recorded:?}");
    assert!(run.finished_on_its_own, "the command ends on its own (not cut off by the test)");
    assert!(run.elapsed < Duration::from_secs(10), "a few seconds, not the 30 s of the fake stat: {:?}", run.elapsed);
    let stdout = run.stdout.expect("the output ends (nothing left holds it open)");
    assert!(stdout.lines().any(|l| l == format!("{REMOTE_SUBAGENTS_MARK_TIMED_OUT} 1")), "{stdout}");
    assert!(stdout.lines().any(|l| l == REMOTE_SUBAGENTS_MARK_END), "{stdout}");
    assert_eq!(parse_remote_subagents_output(&stdout, &[SID1]), Err(RemoteSubagentsFailure::TimedOut));
    assert!(remote_subagents_of_run(Ok(stdout), &[SID1]).is_empty());
    assert!(leftovers.is_empty(), "the fake stat and its sleep are gone: {leftovers:?}");
}

// ---------------------------------------------------------------------------
// 4 Linux 相当: 作られた時刻が取れない
// ---------------------------------------------------------------------------

/// 4-1. 作られた時刻が `-`(GNU stat の `%W` の `0` も)のとき: 終わったものは started_at_ms が None(経過を出さない。0 にしない)・
///      終わっていないものは meta.json の更新時刻から。この Mac で作られた時刻が取れないときも同じ(同じ関数)。JSON は null。
#[test]
fn ac122_11_without_creation_times_a_finished_one_shows_no_elapsed_time() {
    let now = (T0 + 30) * 1000;
    let fin = r#"{"agentType":"test-runner","description":"回す","model":"claude-sonnet-5-5","spawnDepth":1,"finished":true}"#;
    let out = output_of(&[
        line(SID1, "r1", ["90", &(T0 - 300).to_string(), "-"], ["800", &(T0 - 2).to_string(), "-"], J_RUN),
        line(SID1, "f1", [&fin.len().to_string(), &(T0 - 60).to_string(), "0"], ["900", &(T0 - 61).to_string(), "-"], fin),
        line(SID1, "f2", [&fin.len().to_string(), &(T0 - 40).to_string(), "-"], ["-", "-", "-"], fin),
    ]);
    let map = parse_remote_subagents_output(&out, &[SID1]).unwrap_or_else(|e| panic!("{e:?}"));
    let files = by_id(&map[SID1]);
    for (id, f) in &files {
        assert_eq!(f.meta_stat.created_ms, None, "{id}: `-` and `0` are no creation time");
        if let Some(log) = f.log_stat {
            assert_eq!(log.created_ms, None, "{id}");
        }
    }
    let tree = subagent_tree(&map[SID1], now);
    let r1 = find(&tree, "r1").unwrap();
    assert_eq!(r1.state, SubagentState::Running);
    assert_eq!(r1.started_at_ms, Some((T0 - 300) * 1000), "running: since the meta.json's time");
    for id in ["f1", "f2"] {
        let f = find(&tree, id).unwrap();
        assert_eq!(f.state, SubagentState::Finished);
        assert_eq!(f.started_at_ms, None, "{id}: finished without a creation time: no elapsed time (never 0)");
        assert!(f.finished_at_ms.is_some(), "{id}: still finished, faded");
    }
    let json = serde_json::to_value(find(&tree, "f1").unwrap()).unwrap();
    assert_eq!(json["started_at_ms"], serde_json::Value::Null, "the window gets null");

    // この Mac で作られた時刻が取れないとき(RealFs の created が None)も同じ関数
    let local: Vec<SubagentFile> = files.values().cloned().collect();
    assert_eq!(subagent_tree(&local, now), tree);
    // 作られた時刻があれば今までどおり(早い方)
    let mut with_birth = files["f1"].clone();
    with_birth.log_stat = Some(FileStat { len: 900, modified_ms: (T0 - 61) * 1000, created_ms: Some((T0 - 200) * 1000) });
    assert_eq!(subagent_tree(&[with_birth], now)[0].started_at_ms, Some((T0 - 200) * 1000));
}

// ---------------------------------------------------------------------------
// 5 結合: リモートの行
// ---------------------------------------------------------------------------

const NOW: u64 = 1_796_328_999_000;
const S_M1: &str = "11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa"; // idle
const S_M2: &str = "22222222-bbbb-4bbb-8bbb-bbbbbbbbbbbb"; // waiting
const S_M3: &str = "33333333-cccc-4ccc-8ccc-cccccccccccc"; // busy
const S_M4: &str = "44444444-dddd-4ddd-8ddd-dddddddddddd"; // background, working
const S_M5: &str = "55555555-eeee-4eee-8eee-eeeeeeeeeeee"; // pid not in ps (no row)
const S_M6: &str = "66666666-ffff-4fff-8fff-ffffffffffff"; // background, no pid, done → idle

fn fixture(name: &str) -> String {
    let path = manifest_dir().join("tests/fixtures/req94").join(name);
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("cannot read {}: {e}", path.display()))
}

/// 要件94 の fixture に、sessionId の無いセッション(生きている pid)を 1 つ足した出力。
fn remote_read() -> RemoteRead {
    let text = fixture("remote-output-macos.txt").replace(
        "\"state\": \"done\"}\n]",
        "\"state\": \"done\"},\n  {\"id\": \"m7\", \"pid\": 6601, \"cwd\": \"/Users/someone/nosid\", \"kind\": \"interactive\", \"startedAt\": 1796328600000, \"name\": \"nosid\", \"status\": \"idle\"}\n]",
    );
    assert!(text.contains("\"m7\""), "the fixture got the session without a sessionId");
    parse_remote_output(&text).unwrap_or_else(|e| panic!("the fixture must parse: {e:?}"))
}

fn never(_: &ClaudeSession) -> bool {
    false
}

fn rows_of(host: &str, read: &RemoteRead) -> Vec<AgentRow> {
    remote_rows(&RemoteRowsInput { host, sessions: &read.sessions, ps: &read.ps, completed_unread: &never, home: read.home.as_deref(), now_ms: NOW })
}

fn row_of<'a>(rows: &'a [AgentRow], sid: &str) -> &'a AgentRow {
    rows.iter().find(|r| r.session_id.as_deref() == Some(sid)).unwrap_or_else(|| panic!("no row for {sid}"))
}

/// 動いている・止まっている?・終わった(秒の時刻。NOW から)。
fn run_line(sid: &str, id: &str, parent: Option<&str>) -> String {
    let json = match parent {
        Some(p) => format!(r#"{{"agentType":"Explore","description":"look {id}","model":"claude-haiku-5-5","spawnDepth":2,"parentAgentId":"{p}"}}"#),
        None => format!(r#"{{"agentType":"general-purpose","description":"work {id}","model":"claude-opus-5-5","spawnDepth":1}}"#),
    };
    let s = NOW / 1000;
    line(sid, id, [&json.len().to_string(), &(s - 300).to_string(), &(s - 300).to_string()], ["100", &(s - 3).to_string(), &(s - 300).to_string()], &json)
}

fn stalled_line(sid: &str, id: &str) -> String {
    let json = r#"{"agentType":"implementer","description":"stuck","model":"claude-opus-5-5","spawnDepth":1}"#;
    let s = NOW / 1000;
    line(sid, id, [&json.len().to_string(), &(s - 3600).to_string(), &(s - 3600).to_string()], ["100", &(s - 31 * 60).to_string(), &(s - 3600).to_string()], json)
}

fn finished_line(sid: &str, id: &str) -> String {
    let json = r#"{"agentType":"test-runner","description":"ran","model":"claude-sonnet-5-5","spawnDepth":1,"finished":true}"#;
    let s = NOW / 1000;
    line(sid, id, [&json.len().to_string(), &(s - 60).to_string(), &(s - 60).to_string()], ["100", &(s - 61).to_string(), &(s - 400).to_string()], json)
}

/// 5-1. 渡す sessionId: 行になるセッション(pid が ps にある・pid の無い Background)の sessionId だけ。行にならないもの(pid が ps に無い)・
///      sessionId の無いものは渡らない。parse_remote_output はサブエージェントを空で作る(読むのは別の 1 回)。
#[test]
fn ac122_11_the_session_ids_of_the_rows_are_asked_for() {
    let read = remote_read();
    assert!(read.subagents.is_empty(), "the main run reads no subagents");
    let ids = remote_subagent_session_ids(&read);
    assert_eq!(ids, vec![S_M1, S_M2, S_M3, S_M4, S_M6], "the rows' session ids, in order; not the ended one (m5), not the one without (m7)");
    let rows = rows_of("mac-mini", &read);
    let row_sids: BTreeSet<&str> = rows.iter().filter_map(|r| r.session_id.as_deref()).collect();
    assert_eq!(ids.iter().map(String::as_str).collect::<BTreeSet<_>>(), row_sids, "the same set as the rows with a session id");
    assert!(rows.iter().any(|r| r.name == "nosid" && r.session_id.is_none()), "the row without a session id is still a row");
    let refs: Vec<&str> = ids.iter().map(String::as_str).collect();
    let command = remote_subagents_command(&refs).unwrap();
    assert!(!command.contains(S_M5));
}

/// 5-2. リモートの行に付く(AC-122-9 のリモート版・契約7): 待機の親は動いているサブエージェントで作業中・止まっている? だけなら待機のまま・
///      待ちは待ちのまま・終わったものだけなら数に入らない。入れ子・木はこの Mac と同じ。サブエージェントの無い行・sessionId の無い行は今までどおり。
#[test]
fn ac122_11_remote_rows_get_their_subagents() {
    let mut read = remote_read();
    let ids = remote_subagent_session_ids(&read);
    let refs: Vec<&str> = ids.iter().map(String::as_str).collect();
    let out = output_of(&[
        run_line(S_M1, "a1", None),
        run_line(S_M1, "a2", Some("a1")),
        stalled_line(S_M1, "a3"),
        stalled_line(S_M6, "a4"),
        run_line(S_M2, "a5", None),
        finished_line(S_M4, "a6"),
    ]);
    read.subagents = remote_subagents_of_run(Ok(out), &refs);
    let before = rows_of("mac-mini", &read);
    let mut rows = before.clone();
    attach_remote_subagents(&mut rows, &read.subagents, NOW);

    let m1 = row_of(&rows, S_M1);
    assert_eq!(m1.status, RowStatus::Working(None), "an idle parent with a running subagent is working (契約7)");
    assert_eq!(m1.display, display(&RowStatus::Working(None)));
    assert_eq!(m1.active_children, 2, "a1 and a2 run; the stalled a3 is not counted");
    assert_eq!(
        m1.children.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(),
        vec!["a3", "a1"],
        "at the top: the running and the stalled ones together, oldest first (as on this Mac)"
    );
    let a1 = m1.children.iter().find(|r| r.id == "a1").unwrap();
    assert_eq!(a1.children.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(), vec!["a2"], "nested by parentAgentId");
    assert_eq!(m1.children, subagent_tree(&read.subagents[S_M1], NOW), "the same tree as this Mac's function");

    let m6 = row_of(&rows, S_M6);
    assert_eq!(m6.status, RowStatus::Idle, "only a stalled one: still idle");
    assert_eq!((m6.active_children, m6.children.len()), (0, 1));
    assert_eq!(m6.children[0].state, SubagentState::Stalled);

    let m2 = row_of(&rows, S_M2);
    assert_eq!(m2.status, row_of(&before, S_M2).status, "waiting stays waiting");
    assert_eq!(m2.active_children, 1);

    let m4 = row_of(&rows, S_M4);
    assert_eq!(m4.active_children, 0, "a finished one is not counted");
    assert_eq!(m4.children.len(), 1);
    assert_eq!(m4.children[0].state, SubagentState::Finished);
    assert_eq!(m4.status, row_of(&before, S_M4).status);

    let m3 = row_of(&rows, S_M3);
    assert_eq!(m3, row_of(&before, S_M3), "no subagents: the row as it was");
    let nosid = rows.iter().find(|r| r.name == "nosid").unwrap();
    assert_eq!(nosid, before.iter().find(|r| r.name == "nosid").unwrap(), "no session id: the row as it was");
    assert_eq!(rows.len(), before.len(), "no row is added or taken away");
    assert!(rows.iter().all(|r| r.key.starts_with("remote:mac-mini:")), "still the remote's rows");
}

/// 5-3. 失敗しても行は今までどおり: 走らせられない・読めない・時間切れ → サブエージェントなしで、行は付ける前と同じ(消えない・エラーにしない)。
#[test]
fn ac122_11_a_failed_run_leaves_the_rows_as_they_were() {
    let read = remote_read();
    let ids = remote_subagent_session_ids(&read);
    let refs: Vec<&str> = ids.iter().map(String::as_str).collect();
    let before = rows_of("mac-mini", &read);
    for run in [
        Err(RemoteFailure::TimedOut),
        Err(RemoteFailure::Unreachable("Connection reset".into())),
        Ok(format!("{REMOTE_SUBAGENTS_MARK_BEGIN}\n{REMOTE_SUBAGENTS_MARK_NO_TOOL} pgrep\n{REMOTE_SUBAGENTS_MARK_END}\n")),
        Ok(output_of(&[run_line(S_M1, "a1", None), "broken line".to_string()])),
    ] {
        let map = remote_subagents_of_run(run.clone(), &refs);
        assert!(map.is_empty(), "{run:?}");
        let mut rows = before.clone();
        attach_remote_subagents(&mut rows, &map, NOW);
        assert_eq!(rows, before, "{run:?}: the rows as they were");
    }
}

/// 5-4. Codex の行・sessionId の無い行には付けない(表に同じ sessionId があっても)。
#[test]
fn ac122_11_codex_rows_and_rows_without_a_session_id_get_none() {
    let map = remote_subagents_of_run(Ok(output_of(&[run_line(S_M1, "a1", None)])), &[S_M1]);
    assert_eq!(map[S_M1].len(), 1);
    let plain = |key: &str, kind: &'static str, sid: Option<&str>| AgentRow {
        key: key.to_string(),
        kind,
        origin: Origin::Tmux { tty: None, session: None },
        display: display(&RowStatus::Idle),
        status: RowStatus::Idle,
        name: key.to_string(),
        cwd: None,
        session_id: sid.map(str::to_string),
        pid: Some(4100),
        started_at_ms: None,
        changed_at_ms: NOW,
        msg: None,
        children: Vec::new(),
        active_children: 0,
        usage: None,
        root: None,
    };
    let before = vec![plain("remote:h:pid:1", "codex", Some(S_M1)), plain("remote:h:pid:2", "claude", None)];
    let mut rows = before.clone();
    attach_remote_subagents(&mut rows, &map, NOW);
    assert_eq!(rows, before, "a Codex row and a row without a session id stay as they were");
    let mut claude = vec![plain("remote:h:pid:3", "claude", Some(S_M1))];
    attach_remote_subagents(&mut claude, &map, NOW);
    assert_eq!(claude[0].children.len(), 1, "a Claude Code row with the session id gets them");
    assert_eq!(claude[0].status, RowStatus::Working(None));
}

/// 5-5. ホストごとに独立: 同じ sessionId でも、ホストの表はそのホストの run のもの。1 つのホストの失敗はほかのホストの行に効かない。
#[test]
fn ac122_11_each_host_has_its_own_subagents() {
    let read_a = remote_read();
    let read_b = remote_read();
    let ids = remote_subagent_session_ids(&read_a);
    let refs: Vec<&str> = ids.iter().map(String::as_str).collect();
    let map_a = remote_subagents_of_run(Ok(output_of(&[run_line(S_M1, "a1", None)])), &refs);
    let map_b = remote_subagents_of_run(Err(RemoteFailure::TimedOut), &refs);
    let map_c = remote_subagents_of_run(Ok(output_of(&[stalled_line(S_M1, "c1"), stalled_line(S_M1, "c2")])), &refs);
    let mut a = rows_of("host-a", &read_a);
    let mut b = rows_of("host-b", &read_b);
    let mut c = rows_of("host-c", &read_b);
    attach_remote_subagents(&mut a, &map_a, NOW);
    attach_remote_subagents(&mut b, &map_b, NOW);
    attach_remote_subagents(&mut c, &map_c, NOW);
    assert_eq!(all_ids(&row_of(&a, S_M1).children), ["a1".to_string()].into_iter().collect::<BTreeSet<String>>());
    assert!(row_of(&b, S_M1).children.is_empty(), "host-b failed: none there, and host-a keeps its own");
    assert_eq!(all_ids(&row_of(&c, S_M1).children), ["c1".to_string(), "c2".to_string()].into_iter().collect::<BTreeSet<String>>());
    assert_eq!(row_of(&a, S_M1).status, RowStatus::Working(None));
    assert_eq!(row_of(&c, S_M1).status, RowStatus::Idle);
}

/// 5-6. 配線: mod.rs が subagents_remote を出す。RemoteRead が subagents を持ち、run_once は REMOTE_COMMAND の出力を読んでから、
///      行の sessionId でコマンドを作り(Some のときだけ)もう 1 回走らせて read.subagents に入れる。apply_remote_result は行を作った後・
///      状態の時刻を前の回と合わせる(tracking.changed.get)前・sort_rows の前・apply_rows の前に attach_remote_subagents を呼ぶ
///      (契約7 で変わった状態で時刻を合わせないと、作業中の行の時刻が毎回リセットされる)。
#[test]
fn ac122_11_wiring_run_once_and_apply_remote_result() {
    assert!(code_of("src/agents/mod.rs").contains("pub mod subagents_remote;"), "agents/mod.rs: pub mod subagents_remote;");
    let remote = code_of("src/agents/remote.rs");
    let read_struct = {
        let at = remote.find("pub struct RemoteRead").expect("RemoteRead");
        let end = remote[at..].find("\n}").unwrap() + at;
        remote[at..end].to_string()
    };
    assert!(read_struct.contains("pub subagents:"), "RemoteRead has pub subagents");
    let run_once = fn_body(&remote, "run_once");
    let at = |needle: &str| run_once.find(needle).unwrap_or_else(|| panic!("run_once: no {needle} — {run_once}"));
    let parse = at("parse_remote_output(");
    let ids = at("remote_subagent_session_ids(");
    let command = at("remote_subagents_command(");
    let of_run = at("remote_subagents_of_run(");
    assert!(parse < ids && ids < command && command < of_run, "the main run is read first, then the session ids, the command, its run");
    assert_eq!(run_once.matches("run_fixed_command(").count(), 2, "two runs over the shared connection: the list, then the subagents");
    let second = run_once.rfind("run_fixed_command(").unwrap();
    assert!(command < second && second < of_run, "the second run is of the subagents' command");
    assert!(run_once.contains("REMOTE_COMMAND"), "the first run is still REMOTE_COMMAND");

    let state = code_of("src/agents/state.rs");
    let apply = fn_body(&state, "apply_remote_result");
    let at = |needle: &str| apply.find(needle).unwrap_or_else(|| panic!("apply_remote_result: no {needle} — {apply}"));
    let rows = at("remote_rows_with_facts(");
    let attach = at("attach_remote_subagents(");
    assert!(rows < attach, "after the rows are made");
    assert!(
        attach < at("tracking.changed.get("),
        "before a row's state is matched with the last one (the state includes 契約7, so its time is not reset every run)"
    );
    assert!(attach < at("sort_rows("), "before the rows are ordered by their state");
    assert!(attach < at("tracking.changed ="), "before the state's times are kept");
    assert!(attach < at("apply_rows("), "before the rows are kept");
    assert!(apply[attach..].contains("read.subagents"), "with the run's own subagents (never this Mac's files)");
}

// ---------------------------------------------------------------------------
// 6 安全
// ---------------------------------------------------------------------------

const SUBAGENTS_REMOTE_RS: &str = "src/agents/subagents_remote.rs";

/// 6-1. subagents_remote.rs: 書かない・ネットワークに直接出ない・子プロセスを起こさない・ファイルを読まない(リモートの出力を読むだけ)。
///      `.claude` は `.claude/projects` としてだけ。`.codex`・資格情報・設定・キーチェーンに触れない。文言は英語。
#[test]
fn ac122_11_safety_the_remote_module_names_only_the_projects_and_touches_nothing() {
    let code = code_of(SUBAGENTS_REMOTE_RS);
    assert!(!code.trim().is_empty(), "src-tauri/{SUBAGENTS_REMOTE_RS} must exist");
    for needle in [
        "fs::write(",
        "File::create(",
        "File::open(",
        "OpenOptions",
        "read_to_string(",
        "fs::read(",
        "read_dir(",
        "create_dir",
        "remove_file(",
        "remove_dir",
        "fs::rename(",
        "fs::copy(",
        "set_permissions(",
        "reqwest",
        "TcpStream",
        "TcpListener",
        "UdpSocket",
        "http://",
        "https://",
        "Command::new(",
        "std::process",
        ".codex",
        ".credentials",
        "credentials",
        "settings.json",
        "oauth",
        "api.anthropic.com",
        "keychain",
        "Keychain",
        "home_dir(",
    ] {
        assert!(!code.contains(needle), "{SUBAGENTS_REMOTE_RS}: must not contain {needle:?}");
    }
    let dots = code.matches(".claude").count();
    assert!(dots > 0, "{SUBAGENTS_REMOTE_RS} reads the remote's .claude/projects");
    assert_eq!(code.matches(".claude/projects").count(), dots, "{SUBAGENTS_REMOTE_RS}: .claude only as .claude/projects");
    let cjk = |c: char| matches!(c as u32, 0x3040..=0x30FF | 0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xFF00..=0xFFEF);
    assert!(!code.chars().any(cjk), "{SUBAGENTS_REMOTE_RS}: English only (要件35)");
    // remote.rs と state.rs は今までどおり ~/.claude を名指さない(コマンドは subagents_remote.rs にある)
    for rel in ["src/agents/remote.rs", "src/agents/state.rs", "src/agents/mod.rs"] {
        assert!(!code_of(rel).contains(".claude"), "{rel} names no .claude");
    }
}

// ---------------------------------------------------------------------------
// 7 リモートのログインシェルが zsh・bash でも sh と同じ(見直しで見つかった不具合)
// ---------------------------------------------------------------------------
//
// ssh の exec では、リモートのログインシェルがコマンドをそのまま読む(macOS の既定は zsh)。zsh は (a) 引用符なしの `$vl_sids` を
// 単語に分けない (b) 当たらない glob(`agent-*.meta.json`・`projects/*/<sid>/subagents`)で `no matches found` となり本体が止まる。
// そのため、同じ HOME で sh は行を出すのに zsh では行が 0 件・`z` が出ない(全体が Unreadable)。ここでは、2 の fixtures を
// zsh(と bash)の `-c` でも走らせ、sh と同じ出力(BEGIN と END の間の同じ行の集合・最後の `z`・END)になることを見る。
// zsh・bash が無い機械では何もせずに通る(`#[ignore]` にしない)。

/// 頼むが subagents/ が空のセッション。
const SID_EMPTY: &str = "8c3d4e5f-6a7b-4c8d-ae9f-1a2b3c4d5e6f";
/// 頼むが subagents/ に meta.json が無い(jsonl と関係の無いファイルだけ)セッション。
const SID_NOMETA: &str = "9d4e5f6a-7b8c-4d9e-bfa0-2b3c4d5e6f7a";
/// 頼む、別のプロジェクトのセッション(サブエージェントあり)。
const SID4: &str = "0e5f6a7b-8c9d-4eaf-80b1-3c4d5e6f7a8b";

/// PATH の上のシェル(`command -v <name>`)。無ければ None。
fn shell_on_path(name: &str) -> Option<PathBuf> {
    let out = Command::new("/bin/sh").arg("-c").arg(format!("command -v {name}")).stdin(Stdio::null()).output().ok()?;
    if !out.status.success() {
        return None;
    }
    let path = String::from_utf8_lossy(&out.stdout).trim().to_string();
    (!path.is_empty() && Path::new(&path).is_absolute()).then(|| PathBuf::from(path))
}

/// 単引用符で囲む(中の `'` は `'\''`)。
fn single_quoted(text: &str) -> String {
    format!("'{}'", text.replace('\'', r"'\''"))
}

/// `command` を `<shell> -c` で動かす(sshd がログインシェルにさせるのと同じ形)。環境・cwd・見張りは run_sh と同じ
/// (外側の /bin/sh は `exec` するだけ)。
fn run_under(shell: &Path, command: &str, home: &Path, deadline: Duration) -> ShRun {
    let wrapped = format!("exec {} -c {}", single_quoted(&shell.to_string_lossy()), single_quoted(command));
    run_sh(&wrapped, home, "/usr/bin:/bin", &[], deadline)
}

/// sh の出力とシェル `shell` の出力が同じ: BEGIN と END の間の行の集合(数も)が同じ・最後の行は `z`・END がある・読み手の結果も同じ。
/// sh の結果(セッションごとの id の集合)を返す。
fn assert_same_as_sh(shell: &Path, command: &str, asked: &[&str], home: &Path, what: &str) -> BTreeMap<String, BTreeSet<String>> {
    let sh = run_under(Path::new("/bin/sh"), command, home, Duration::from_secs(30));
    assert!(sh.finished_on_its_own, "{what}: sh ends on its own: {:?}", sh.elapsed);
    let sh_out = sh.stdout.expect("sh stdout");
    let before = tree_snapshot(home);
    let other = run_under(shell, command, home, Duration::from_secs(30));
    let after = tree_snapshot(home);
    let name = shell.display().to_string();
    assert!(other.finished_on_its_own, "{what}: {name} ends on its own: {:?}", other.elapsed);
    let other_out = other.stdout.expect("stdout");
    assert_eq!(before, after, "{what}: {name} writes nothing in the home");

    for (who, out) in [("sh", &sh_out), (name.as_str(), &other_out)] {
        assert!(out.split('\n').any(|l| l == REMOTE_SUBAGENTS_MARK_END), "{what}: {who} writes the end mark\n{out}");
        assert_eq!(between_marks(out).last(), Some(&REMOTE_SUBAGENTS_MARK_DONE), "{what}: {who} ends the lines with the done mark\n{out}");
        assert!(!out.contains(REMOTE_SUBAGENTS_MARK_TIMED_OUT), "{what}: {who} is not stopped by the watchdog\n{out}");
    }
    let mut sh_lines: Vec<&str> = between_marks(&sh_out);
    let mut other_lines: Vec<&str> = between_marks(&other_out);
    sh_lines.sort();
    other_lines.sort();
    assert_eq!(other_lines, sh_lines, "{what}: {name} gives the same lines as sh\n--- sh ---\n{sh_out}\n--- {name} ---\n{other_out}");

    let sh_map = parse_remote_subagents_output(&sh_out, asked).unwrap_or_else(|e| panic!("{what}: sh's output reads: {e:?}\n{sh_out}"));
    let other_map =
        parse_remote_subagents_output(&other_out, asked).unwrap_or_else(|e| panic!("{what}: {name}'s output reads: {e:?}\n{other_out}"));
    let by_session = |map: &std::collections::HashMap<String, Vec<SubagentFile>>| -> BTreeMap<String, BTreeMap<String, SubagentFile>> {
        map.iter().map(|(sid, files)| (sid.clone(), by_id(files))).collect()
    };
    assert_eq!(by_session(&other_map), by_session(&sh_map), "{what}: {name} reads to the same subagents as sh");
    sh_map.iter().map(|(sid, files)| (sid.clone(), files.iter().map(|f| f.id.clone()).collect())).collect()
}

/// 複数のセッション: SID1(サブエージェント 2 つ)・SID4(別のプロジェクト・1 つ)・SID_EMPTY(subagents/ が空)・
/// SID_NOMETA(subagents/ に meta.json が無い)・SID3(subagents/ が無い)・SID2(頼まない)。
fn write_several_sessions_home(home: &Path, base: u64) {
    let one = subagents_dir(home, PROJECT, SID1);
    put(
        &meta_path(&one, "a3000000000000001"),
        r#"{"agentType":"implementer","description":"実装する","model":"claude-opus-5-5","spawnDepth":1}"#.as_bytes(),
        base - 2 * MIN,
    );
    put(&log_path(&one, "a3000000000000001"), &conversation(), base - 10 * SEC);
    put(
        &meta_path(&one, "a3000000000000002"),
        r#"{"agentType":"Explore","description":"探す","model":"claude-haiku-5-5","spawnDepth":2,"parentAgentId":"a3000000000000001","finished":true}"#.as_bytes(),
        base - MIN,
    );
    put(&log_path(&one, "a3000000000000002"), &conversation(), base - MIN - SEC);
    let four = subagents_dir(home, OTHER_PROJECT, SID4);
    put(
        &meta_path(&four, "a4000000000000001"),
        r#"{"agentType":"test-writer","description":"書く","model":"claude-opus-5-5","spawnDepth":1}"#.as_bytes(),
        base - 3 * MIN,
    );
    std::fs::create_dir_all(subagents_dir(home, PROJECT, SID_EMPTY)).unwrap();
    let nometa = subagents_dir(home, OTHER_PROJECT, SID_NOMETA);
    put(&log_path(&nometa, "a5000000000000001"), &conversation(), base - MIN);
    put(&nometa.join("README.md"), b"not a meta", base - MIN);
    put(&home.join(".claude/projects").join(PROJECT).join(format!("{SID3}.jsonl")), SECRET_SESSION.as_bytes(), base - MIN);
    put(
        &meta_path(&subagents_dir(home, OTHER_PROJECT, SID2), "a2000000000000001"),
        &serde_json::to_vec(&serde_json::json!({"agentType": "Explore", "description": NOT_ASKED})).unwrap(),
        base - MIN,
    );
}

/// `shell` で 2 つの fixtures を走らせ、sh と同じになることを見る(7-1・7-2 の本体)。
fn the_body_under(shell: &Path) {
    // 2-1 と同じ本物の形の HOME(SID1 にサブエージェント・SID3 は subagents/ が無い・頼む sessionId は 2 つ)
    let home = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    let base = now_ms() / 1000 * 1000;
    write_fixture_home(home.path(), outside.path(), base);
    let asked = [SID1, SID3];
    let command = remote_subagents_command(&asked).unwrap();
    let got = assert_same_as_sh(shell, &command, &asked, home.path(), "the fixture of 2-1");
    assert_eq!(got.keys().map(String::as_str).collect::<Vec<_>>(), vec![SID1], "sh reads SID1's subagents (the comparison is not empty)");
    assert!(got[SID1].contains(T_TEAM) && got[SID1].contains(W_WRITER), "{got:?}");

    // 複数のセッション(空の subagents/ と meta.json の無い subagents/ を先に置く。そこで止まれば後ろのセッションの行も出ない)
    let home = tempfile::tempdir().unwrap();
    write_several_sessions_home(home.path(), base);
    let asked = [SID_EMPTY, SID_NOMETA, SID1, SID3, SID4];
    let command = remote_subagents_command(&asked).unwrap();
    assert!(command.starts_with(&format!("vl_sids='{}'\n", asked.join(" "))), "five session ids on the first line");
    let got = assert_same_as_sh(shell, &command, &asked, home.path(), "several sessions");
    let want: BTreeMap<String, BTreeSet<String>> = [
        (SID1.to_string(), ["a3000000000000001", "a3000000000000002"].iter().map(|s| s.to_string()).collect()),
        (SID4.to_string(), ["a4000000000000001"].iter().map(|s| s.to_string()).collect()),
    ]
    .into_iter()
    .collect();
    assert_eq!(got, want, "the subagents of every asked session that has them; none of the empty, meta-less or missing folders, none not asked");

    // 頼んだセッションのうち、サブエージェントのあるものが 1 つも無い(どれも空の subagents/ か meta.json が無いか subagents/ が無い)
    let asked = [SID_EMPTY, SID_NOMETA, SID3];
    let command = remote_subagents_command(&asked).unwrap();
    let got = assert_same_as_sh(shell, &command, &asked, home.path(), "no session with a subagent");
    assert!(got.values().all(BTreeSet::is_empty), "nothing, and the run still finishes: {got:?}");
}

/// 7-1. リモートのログインシェルが zsh(macOS の既定): 2-1 の HOME・複数のセッション(空の subagents/・meta.json の無い subagents/・
///      subagents/ の無いセッションを含み、sessionId が 2 つ以上)で、`zsh -c` の出力が sh と同じ(同じ行の集合・`z`・END)。
///      zsh が無い機械では何もしない。
#[test]
fn ac122_11_the_body_under_zsh_gives_what_sh_gives() {
    let Some(zsh) = shell_on_path("zsh") else {
        eprintln!("zsh is not on this machine: nothing to check");
        return;
    };
    the_body_under(&zsh);
}

/// 7-2. リモートのログインシェルが bash: 7-1 と同じ。bash が無い機械では何もしない。
#[test]
fn ac122_11_the_body_under_bash_gives_what_sh_gives() {
    let Some(bash) = shell_on_path("bash") else {
        eprintln!("bash is not on this machine: nothing to check");
        return;
    };
    the_body_under(&bash);
}
