//! 要件104 ステージ1 見直し 5 回目(2026-12-14 loop-item が直すと決めた指摘 2・minor)の受け入れテスト —
//! **猶予のあとも読み手が共有バッファに書き足し続ける**と、**読み手のスレッドの作成の失敗で panic する**。
//! docs/requirements/req-104.md 契約3 の 1・AC-104-3 の続き(見直し 3・4 回目は acceptance_req104_pipe_hold.rs)。
//!
//! 起きていたこと: `src-tauri/src/agents/claude_cli.rs` の `run_with_timeout` / `PipeReader` で、子が期限内に終わり孫が pipe を
//! 握ったまま残ると、読み手のスレッドが残り、`take_by` で取った後も、空にした共有バッファに書き足し続ける(孫が書き続ける限り
//! メモリが増える)。また `std::thread::spawn` はスレッドを作れないと panic する。
//!
//! ## 決めた直し方(2026-12-14 loop-item。implementer はこれに従う)
//! (a) 猶予を過ぎて取り出したら「以後は読み捨てる」印(`AtomicBool`)を立て、バッファを増やさない。読み手は読むのはやめない
//!     (やめて pipe を閉じると、書き続ける孫が SIGPIPE で落ちる。孫は利用者の rc やフックが起こした背景の処理)
//! (c) 読み手のスレッドは `std::thread::Builder` で作り、作れなければ `RunError::Spawn`(既存の種類)にして panic しない
//!
//! ## テストの形
//! - (a) の振る舞い: 公開の `run_agents_json`(`run_with_timeout` を通る)に偽の `claude` を渡す。子は `[]` を出してすぐ終わり、
//!   pipe を受け継いだ孫が猶予(1 秒)のあとに 200 MB を stdout に書いてから印のファイルを作る。孫が書き終わるのを待ってから、
//!   このプロセスの最大の常駐の大きさ(`getrusage` の `ru_maxrss`)の増えが 64 MB 未満であることを見る。今の作りは取ったあとの
//!   共有バッファに 200 MB を足すので赤。孫が書き終わる(印のファイルができる)ことは、読み手が読み続けた(読み捨てた)ことの確かめ
//!   (読むのをやめて pipe を閉じる作りでは孫が SIGPIPE で落ちて印ができない)。
//!   `ru_maxrss` はプロセス全体の値なので、このファイルには大きいメモリを使うテストをほかに置かない(ソースの走査だけ)
//! - (a) の作り・(c): スレッドの作成の失敗は外から起こせないので、ソースの走査で見る
//!
//! ## 赤の源
//! (a) 振る舞い=今の作りは取ったあとも書き足すので ru_maxrss が約 200 MB 増える(赤)。走査= `PipeReader` に `AtomicBool` が無い(赤)。
//! (c) 走査= `std::thread::spawn(` を使い `Builder` が無い(赤)。
//!
//! ## 判断の記録(test-writer 2026-12-14)
//! - (a) の振る舞いを `ru_maxrss` で見ることにした(公開の関数から共有バッファは見えない。依存は足さず、既存の依存の `libc` の
//!   `getrusage` を使う)。macOS の `ru_maxrss` はバイト(Linux は KB)。書く量 200 MB に対し、しきい値を 64 MB にした
//!   (今の作りの増えは Vec の伸ばし方で 200〜256 MB・直した作りの増えは読み手の 8 KB の塊ほど)
//! - 孫は子の終わりの 1.8 秒後に書き始める(猶予 1 秒のあと。重い機械で子の起動が遅れても、取り出しより後になる側にずれる)
//! - (a) の走査は「`PipeReader` の定義に `AtomicBool`」「読み手のスレッドの本体に `.load(`(書き足す前に見る)」「取り出す関数
//!   (`take_by`)に `.store(true`」を見る。印の名前・Arc での持ち方は任意
//! - (c) の走査は「claude_cli.rs に `thread::spawn(` が無い」「`Builder::new()` がある」「Builder の `.spawn(…)` の結果を
//!   `.unwrap()` / `.expect(` しない」「`RunError::Spawn(…)` を作る所が 2 か所以上(子の起動の失敗と、読み手のスレッドの作成の失敗。
//!   match の型 `RunError::Spawn(message) =>` は数えない)」を見る。
//!   スレッドの作成に失敗したときに、もう起こした子の process group をどうするかは指示に無いので固定しない(報告で触れる)

use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use vellis_lib::agents::claude_cli::run_agents_json;
use vellis_lib::agents::process::pid_alive;

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

fn make_executable(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
}

fn fake_claude(dir: &Path, body: &str) -> PathBuf {
    let fake = dir.join("claude");
    std::fs::write(&fake, format!("#!/bin/sh\n{body}")).unwrap();
    make_executable(&fake);
    fake
}

fn within<T: Send + 'static>(limit: Duration, what: &str, f: impl FnOnce() -> T + Send + 'static) -> T {
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(f());
    });
    rx.recv_timeout(limit).unwrap_or_else(|_| panic!("{what}: did not return within {limit:?}"))
}

fn read_pid(file: &Path, wait: Duration) -> Option<i32> {
    let deadline = Instant::now() + wait;
    loop {
        if let Some(pid) = std::fs::read_to_string(file).ok().and_then(|t| t.trim().parse::<i32>().ok()) {
            return Some(pid);
        }
        if Instant::now() >= deadline {
            return None;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// 後始末: 孫(サブシェル)が残っていれば SIGKILL する。
struct KillGrandchild(PathBuf);

impl Drop for KillGrandchild {
    fn drop(&mut self) {
        if let Some(pid) = read_pid(&self.0, Duration::from_secs(2)) {
            if pid > 1 && pid_alive(pid) {
                // SAFETY: kill(2) on the subshell the fake claude of this test started (its pid from the file it wrote).
                unsafe {
                    libc::kill(pid, libc::SIGKILL);
                }
            }
        }
    }
}

/// このプロセスの最大の常駐の大きさ(バイト)。
fn max_rss_bytes() -> u64 {
    // SAFETY: getrusage(2) fills the zeroed struct we own.
    let mut usage: libc::rusage = unsafe { std::mem::zeroed() };
    let rc = unsafe { libc::getrusage(libc::RUSAGE_SELF, &mut usage) };
    assert_eq!(rc, 0, "getrusage");
    let raw = usage.ru_maxrss as u64;
    if cfg!(target_os = "macos") {
        raw
    } else {
        raw * 1024
    }
}

const MB: u64 = 1024 * 1024;
/// 孫が猶予のあとに書く量。
const LATE_BYTES: u64 = 200 * MB;
/// 直した作りで許す常駐の増え。
const ALLOWED_GROWTH: u64 = 64 * MB;

// ---------------------------------------------------------------------------
// (a) 振る舞い — 取り出したあとに孫が書いた分はバッファに溜めない(読み捨てる)(赤=未実装)
// ---------------------------------------------------------------------------

/// 子は `[]` を出してすぐ exit 0。pipe を受け継いだ孫(サブシェル)は 1.8 秒眠ってから(猶予 1 秒のあと=取り出しのあと)
/// stdout に 200 MB を書き、書き終えたら印のファイルを作る。
/// - `run_agents_json` は猶予のうちに `Ok("[]\n")` で戻る(見直し 4 回目のまま)
/// - 孫は書き終える(読み手は読み続ける。pipe を閉じて孫を SIGPIPE で落とさない)
/// - そのあいだ、このプロセスの常駐は 64 MB より増えない(取り出したあとの分を溜めない)
#[test]
fn ac104_r5_2_after_the_grace_a_grandchild_s_output_is_read_and_thrown_away() {
    let dir = tempfile::tempdir().unwrap();
    let body = format!(
        "( sleep 1.8; head -c {LATE_BYTES} /dev/zero; echo done > \"$0.done\" ) &\n\
         echo $! > \"$0.grandchild\"\n\
         echo '[]'\n\
         exit 0\n"
    );
    let fake = fake_claude(dir.path(), &body);
    let pid_file = dir.path().join("claude.grandchild");
    let done_file = dir.path().join("claude.done");
    let _cleanup = KillGrandchild(pid_file.clone());

    let before = max_rss_bytes();
    let result = within(Duration::from_secs(15), "run_agents_json with a grandchild holding stdout", move || {
        run_agents_json(&fake, Duration::from_secs(10))
    });
    assert_eq!(result, Ok("[]\n".to_string()), "the child exited 0 within the limit: what was read by the grace is the output");

    let deadline = Instant::now() + Duration::from_secs(60);
    while !done_file.exists() && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(50));
    }
    assert!(
        done_file.exists(),
        "the grandchild wrote its {LATE_BYTES} bytes to the end: after the grace the reader keeps reading and throws the bytes \
         away (it does not close the pipe, which would kill a grandchild that writes with SIGPIPE)"
    );
    let after = max_rss_bytes();
    let growth = after.saturating_sub(before);
    assert!(
        growth < ALLOWED_GROWTH,
        "after the output was taken, what a grandchild still writes is not kept: the process grew by {} MB (< {} MB) while \
         {} MB were written after the grace",
        growth / MB,
        ALLOWED_GROWTH / MB,
        LATE_BYTES / MB
    );
}

// ---------------------------------------------------------------------------
// ソースの走査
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

fn cli_code() -> String {
    strip_line_comments(
        &std::fs::read_to_string(manifest_dir().join("src/agents/claude_cli.rs")).expect("src/agents/claude_cli.rs"),
    )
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

/// `needle` の後の最初の `{` から対応する `}` まで。
fn block_after(code: &str, needle: &str) -> String {
    let at = code.find(needle).unwrap_or_else(|| panic!("claude_cli.rs must have `{needle}`"));
    let open = code[at..].find('{').unwrap() + at;
    code[open..=matching_close(code, open)].to_string()
}

fn fn_body(code: &str, name: &str) -> String {
    let at = [format!("fn {name}("), format!("fn {name}<")]
        .iter()
        .filter_map(|needle| code.find(needle.as_str()))
        .min()
        .unwrap_or_else(|| panic!("claude_cli.rs must define `fn {name}`"));
    let params_open = code[at..].find('(').unwrap() + at;
    let params_close = matching_close(code, params_open);
    let open = code[params_close..].find('{').expect("fn must have a body") + params_close;
    code[open..=matching_close(code, open)].to_string()
}

/// (a) `PipeReader` は「以後は読み捨てる」印(`AtomicBool`)を読み手のスレッドと分け持つ。
#[test]
fn ac104_r5_2_the_pipe_reader_has_a_discard_mark() {
    let code = cli_code();
    let def = block_after(&code, "struct PipeReader");
    assert!(def.contains("AtomicBool"), "PipeReader keeps a mark (AtomicBool) that tells its thread to throw bytes away: {def}");
}

/// (a) 取り出す側(`take_by`)が印を立て、読み手のスレッドは書き足す前に印を見る。
#[test]
fn ac104_r5_2_taking_sets_the_mark_and_the_reader_checks_it_before_adding() {
    let code = cli_code();
    let take = fn_body(&code, "take_by");
    assert!(take.contains(".store(true"), "take_by sets the mark when it takes what was read: {take}");

    let reader = block_after(&code, "impl PipeReader");
    let load = reader.find(".load(").unwrap_or_else(|| panic!("the reader's thread checks the mark (.load(…)): {reader}"));
    let extend = reader.find("extend_from_slice(").or_else(|| reader.find(".extend(")).unwrap_or_else(|| {
        panic!("the reader still adds what it reads before the output is taken: {reader}")
    });
    assert!(load < extend, "the mark is checked before a chunk is added to the shared buffer: {reader}");
}

/// (c) 読み手のスレッドは `std::thread::Builder` で作り、失敗を `RunError::Spawn` にする(panic しない)。
#[test]
fn ac104_r5_2_reader_threads_are_made_with_a_builder_and_a_failure_is_an_error() {
    let code = cli_code();
    assert!(
        !code.contains("thread::spawn("),
        "std::thread::spawn panics when no thread can be made: the readers are made with thread::Builder"
    );
    let at = code.find("Builder::new()").expect("the readers' threads are made with std::thread::Builder::new()");
    let spawn = code[at..].find(".spawn(").expect("Builder::new()…spawn(…)") + at;
    let open = spawn + ".spawn".len();
    let close = matching_close(&code, open);
    let after: String = code[close + 1..].chars().filter(|c| !c.is_whitespace()).take(12).collect();
    assert!(
        !after.starts_with(".unwrap()") && !after.starts_with(".expect("),
        "the failure of Builder::spawn is not unwrapped (no panic): …{after}"
    );
    // 作る所だけを数える(`RunError::Spawn(message) =>` のような match の型は数えない)。
    let spawn_errors = code
        .match_indices("RunError::Spawn(")
        .filter(|(at, needle)| {
            let open = at + needle.len() - 1;
            let close = matching_close(&code, open);
            !code[close + 1..].trim_start().starts_with("=>")
        })
        .count();
    assert!(
        spawn_errors >= 2,
        "a reader's thread that cannot be made ends the run as RunError::Spawn (besides the child that cannot be started): \
         {spawn_errors} RunError::Spawn("
    );
}

// ---------------------------------------------------------------------------
// 見直し 6 回目(2026-12-14 loop-item が直すと決めた指摘 2・minor)— 時間切れと読み手を作れなかった道でも読み捨ての印を立てる
// ---------------------------------------------------------------------------
//
// 起きていたこと: 印(`discard`)が立つのは `take_by` の中だけ。`run_with_timeout` が `TimedOut` で戻る道と、
// `PipeReader::spawn` の 2 つ目が失敗した道(先に作った stdout の読み手)では `take_by` を通らないので印が立たず、
// kill_group から逃れた孫(setsid などで別の group)が pipe を握って書き続けると、誰も読まない共有バッファが増え続ける。
//
// 決めた直し方: `impl Drop for PipeReader` を足し、ロックを取って `discard.store(true, …)` とバッファの clear を行う
// (どの道で `PipeReader` を手放しても印が立つ)。
//
// 振る舞いの確かめ(setsid で group を抜けた孫が時間切れのあとに 200 MB を書く・ru_maxrss の増え)は、このファイルの
// ru_maxrss のテストとぶつからないよう別のファイル acceptance_req104_pipe_discard_drop.rs に置く。
//
// 赤の源: claude_cli.rs に `impl Drop for PipeReader` が無い(block_after が panic)。
//
// 判断の記録(test-writer 2026-12-14): 走査は「`impl Drop for PipeReader` の本文に `.lock(`・`.store(true`・
// clear(`.clear()` か `mem::take(`)があり、`.store(true` が clear より前」を見る(印を先に立てれば、読み手は印を
// ロックの中で見るので、clear のあとに塊が足されない)。印の名前・Ordering は任意。

/// 見直し 6 回目の 2. `PipeReader` を手放したら(時間切れ・読み手の作成の失敗・取り出しのあと)、ロックを取って印を立て、
/// バッファを空にする(`impl Drop for PipeReader`)。
#[test]
fn ac104_r6_2_dropping_a_pipe_reader_sets_the_mark_and_clears_the_buffer() {
    let code = cli_code();
    let drop_impl = block_after(&code, "impl Drop for PipeReader");
    let body = block_after(&drop_impl, "fn drop(");
    assert!(
        body.contains(".lock("),
        "drop takes the buffer's lock (the reader checks the mark under it): {body}"
    );
    let store = body.find(".store(true").unwrap_or_else(|| {
        panic!(
            "drop sets the mark: a reader whose PipeReader was let go on the TimedOut path or when the other reader could \
             not be made throws away what a grandchild outside the killed group still writes: {body}"
        )
    });
    let clear = body
        .find(".clear()")
        .or_else(|| body.find("mem::take("))
        .unwrap_or_else(|| panic!("drop empties the shared buffer (.clear() or mem::take): {body}"));
    assert!(store < clear, "the mark is set before the buffer is emptied (nothing is added after it): {body}");
}
