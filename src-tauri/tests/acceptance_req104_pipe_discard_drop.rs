//! 要件104 ステージ1 見直し 6 回目(2026-12-14 loop-item が直すと決めた指摘 2・minor)の受け入れテスト(振る舞い)—
//! **時間切れの道では読み捨ての印が立たない**。docs/requirements/req-104.md 契約3 の 1・AC-104-3 の続き
//! (見直し 5 回目は acceptance_req104_pipe_discard.rs)。
//!
//! 起きていたこと: `src-tauri/src/agents/claude_cli.rs` の `PipeReader` の印(`discard`)が立つのは `take_by` の中だけ。
//! `run_with_timeout` が `TimedOut` で戻る道では `take_by` を通らないので、kill_group から逃れた孫(setsid で別の session・
//! group)が pipe を握って書き続けると、読み手のスレッドが誰も読まない共有バッファに書き足し続ける。
//!
//! 決めた直し方: `impl Drop for PipeReader` で、ロックを取って印を立て、バッファを空にする(走査は
//! acceptance_req104_pipe_discard.rs の `ac104_r6_2_dropping_a_pipe_reader_sets_the_mark_and_clears_the_buffer`)。
//!
//! ## テストの形
//! 公開の `run_agents_json` に偽の `claude` を渡す。子は perl の `POSIX::setsid` で新しい session に入った孫を起こし、
//! 自分は眠り続ける(期限 1 秒を越える)。`run_agents_json` は期限で group を kill して `TimedOut` で戻る。孫は別の group なので
//! 生き残り、stdout の pipe を握ったまま、期限のあと(起動から 2.5 秒)に 200 MB を書いてから印のファイルを作る。
//! 孫が書き終わるのを待ってから、このプロセスの最大の常駐の大きさ(`ru_maxrss`)の増えが 64 MB 未満であることを見る。
//! 孫が書き終わる(印のファイルができる)ことは、読み手が読み続けた(pipe を閉じて孫を SIGPIPE で落とさない)ことの確かめ。
//! `ru_maxrss` はプロセス全体の値なので、このファイルにはこのテスト 1 つだけを置く。
//!
//! ## 赤の源
//! 今の作りは `TimedOut` の道で印を立てないので、読み手のスレッドが 200 MB を共有バッファに足し、ru_maxrss が約 200 MB 増える(赤)。
//!
//! ## 判断の記録(test-writer 2026-12-14)
//! - macOS に setsid のコマンドが無いので、perl(/usr/bin/perl)の `POSIX::setsid` で孫を新しい session に入れてから
//!   `exec /bin/sh -c …` する(バックグラウンドの子は group の長でないので setsid できる)。perl が無い機械では
//!   このテストは赤でなく前提の失敗になる(`setsid` の印のファイルができない、で止める)
//! - しきい値は見直し 5 回目の ru_maxrss のテストと同じ(200 MB を書かせて 64 MB 未満)
//! - 読み手の作成の失敗の道は外から起こせないので、振る舞いでは見ない(Drop の走査が両方の道を受け持つ)

use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use vellis_lib::agents::claude_cli::{run_agents_json, AgentsFailure};
use vellis_lib::agents::process::pid_alive;

fn make_executable(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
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

/// 後始末: 別の session に入った孫が残っていれば SIGKILL する。
struct KillGrandchild(PathBuf);

impl Drop for KillGrandchild {
    fn drop(&mut self) {
        if let Some(pid) = read_pid(&self.0, Duration::from_secs(2)) {
            if pid > 1 && pid_alive(pid) {
                // SAFETY: kill(2) on the grandchild the fake claude of this test started (its pid from the file it wrote).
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
/// 孫が時間切れのあとに書く量。
const LATE_BYTES: u64 = 200 * MB;
/// 直した作りで許す常駐の増え。
const ALLOWED_GROWTH: u64 = 64 * MB;

/// 子は setsid した孫を起こして 30 秒眠る(期限 1 秒を越える)→ `TimedOut`。孫は kill_group を逃れ、起動から 2.5 秒後
/// (時間切れのあと)に stdout へ 200 MB を書き、書き終えたら印のファイルを作る。
/// - `run_agents_json` は期限で `TimedOut` を返す
/// - 孫は書き終える(読み手は読み続ける)
/// - そのあいだ、このプロセスの常駐は 64 MB より増えない(時間切れで手放した読み手は読み捨てる)
#[test]
fn ac104_r6_2_after_a_timeout_a_grandchild_outside_the_group_is_read_and_thrown_away() {
    let dir = tempfile::tempdir().unwrap();
    let pid_file = dir.path().join("grandchild.pid");
    let started_file = dir.path().join("grandchild.setsid");
    let done_file = dir.path().join("grandchild.done");
    let script = format!(
        "#!/bin/sh\n\
         /usr/bin/perl -MPOSIX -e 'defined(POSIX::setsid()) or die \"setsid: $!\"; exec @ARGV or die \"exec: $!\"' \
         /bin/sh -c 'echo $$ > \"{pid}\"; echo ok > \"{started}\"; sleep 2.5; head -c {LATE_BYTES} /dev/zero; echo done > \"{done}\"' &\n\
         sleep 30\n",
        pid = pid_file.display(),
        started = started_file.display(),
        done = done_file.display(),
    );
    let fake = dir.path().join("claude");
    std::fs::write(&fake, script).unwrap();
    make_executable(&fake);
    let _cleanup = KillGrandchild(pid_file.clone());

    let before = max_rss_bytes();
    let result = within(Duration::from_secs(15), "run_agents_json with a child past its limit", move || {
        run_agents_json(&fake, Duration::from_secs(1))
    });
    assert_eq!(result, Err(AgentsFailure::TimedOut), "the child slept past the limit of 1 second");
    let setsid_deadline = Instant::now() + Duration::from_secs(5);
    while !started_file.exists() && Instant::now() < setsid_deadline {
        std::thread::sleep(Duration::from_millis(20));
    }
    let grandchild = read_pid(&pid_file, Duration::from_secs(2));
    assert!(
        started_file.exists() && grandchild.is_some_and(pid_alive),
        "premise: the grandchild left the child's process group with POSIX::setsid (perl) and outlived kill_group"
    );

    let deadline = Instant::now() + Duration::from_secs(60);
    while !done_file.exists() && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(50));
    }
    assert!(
        done_file.exists(),
        "the grandchild wrote its {LATE_BYTES} bytes to the end: the reader let go on the TimedOut path keeps reading and \
         throws the bytes away (it does not close the pipe)"
    );
    let after = max_rss_bytes();
    let growth = after.saturating_sub(before);
    assert!(
        growth < ALLOWED_GROWTH,
        "a PipeReader let go on the TimedOut path keeps nothing a grandchild outside the killed group still writes: the \
         process grew by {} MB (< {} MB) while {} MB were written after the timeout",
        growth / MB,
        ALLOWED_GROWTH / MB,
        LATE_BYTES / MB
    );
}
