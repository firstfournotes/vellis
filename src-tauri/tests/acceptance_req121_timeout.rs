//! 要件121 の受け入れテスト — 仕上げの検査(code-review の 3 回目)の重要な指摘(T1)を、ソースの走査で固定する。
//! 止まった接続でチャンクが時間切れになること(動き)は acceptance_req121_sshd.rs の 22・23。ここは、本番の既定(60 秒)と、
//! command の側で Stop(explorer_upload_abort)がロックを待ち続けないこと。
//!
//! 持ち場: AC-121-5(Stop で止められる・接続が切れたとき)・契約6(続けて送る= Stop が返らないと、その窓の待ち行列が止まる)・契約8。
//!
//! ## 実装への約束(test-writer 2026-12-21)
//! - `src-tauri/src/fs/ssh_upload.rs`: 定数 `CHUNK_TIMEOUT: Duration = Duration::from_secs(60)`(`pub` は問わない)を、`UploadWriter` の
//!   チャンク 1 回の既定の時間切れにする。`write_chunk` の書き込みを `timeout(…)` で包む。テスト用の口
//!   `pub fn set_chunk_timeout(&mut self, timeout: Duration)`(acceptance_req121_sshd.rs が使う)
//! - `src-tauri/src/commands/explorer_upload.rs`: 定数 `CLOSE_LOCK_TIMEOUT: Duration`(1 秒から 60 秒まで)。`close()`(または
//!   `explorer_upload_abort`)のロック待ちを `timeout(CLOSE_LOCK_TIMEOUT, …lock…)` で包む。上限を超えたら、その送りを捨てて `Ok(())` で返る
//!   (Err にしない。送りの表からはもう外してあり、ロックを持つ command が離したとき UploadWriter の Drop が一時の名前を消す)
//!
//! ## 赤の源
//! どちらの定数も `timeout(` の包みも無いので赤。
//!
//! ## 判断の記録(test-writer 2026-12-21)
//! - ロック待ちの上限の値は固定しない(1〜60 秒の範囲だけ)。チャンクの時間切れ(60 秒)があるので、ロックはいずれ戻るが、Stop を押してから
//!   1 分待たせないための上限として置く(指摘の直し方の 2 つを両方とる)
//! - 「上限を超えたらセッションを捨てて返る(Err にしない)」は、ソースの文字面では確かに見られないので固定しない(上の約束に書いた)
//! - タイムアウトの場所は close() と explorer_upload_abort のどちらでもよい(close に置けば、窓を閉じたとき=forget も同じ守りになる)

use std::path::PathBuf;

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
    let path = manifest_dir().join(rel);
    strip_line_comments(&std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display())))
}

fn squash(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace()).collect()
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
    panic!("unbalanced brackets from {open}");
}

/// The body of `fn <name>(…) … { … }` (the first one in `code`).
fn fn_body(code: &str, name: &str) -> String {
    let at = code.find(&format!("fn {name}(")).unwrap_or_else(|| panic!("fn {name}( is in the file"));
    let open = at + code[at..].find('{').expect("a body");
    code[open..=matching_close(code, open)].to_string()
}

/// The milliseconds of `<NAME>: Duration = Duration::from_secs(N)` / `from_millis(N)` (whitespace ignored), if defined so.
fn duration_const_ms(code: &str, name: &str) -> Option<u64> {
    let sq = squash(code);
    let rest = &sq[sq.find(&format!("{name}:Duration=Duration::from_"))? + name.len() + ":Duration=Duration::from_".len()..];
    let (unit, scale) = if rest.starts_with("secs(") {
        ("secs(", 1000)
    } else if rest.starts_with("millis(") {
        ("millis(", 1)
    } else {
        return None;
    };
    let digits: String = rest[unit.len()..].chars().take_while(|c| c.is_ascii_digit() || *c == '_').filter(|c| *c != '_').collect();
    Some(digits.parse::<u64>().ok()? * scale)
}

const UPLOAD_FILE: &str = "src/fs/ssh_upload.rs";
const COMMAND_FILE: &str = "src/commands/explorer_upload.rs";

/// 1. T1: チャンク 1 回の時間切れの既定は 60 秒(`CHUNK_TIMEOUT`)。write_chunk の書き込みは `timeout(` で包まれ、既定は CHUNK_TIMEOUT から
///    とる。テスト用に `pub fn set_chunk_timeout(&mut self, …: Duration)` がある。
#[test]
fn ac121_5_a_chunk_has_a_time_limit_of_sixty_seconds_by_default() {
    let code = code_of(UPLOAD_FILE);
    assert_eq!(duration_const_ms(&code, "CHUNK_TIMEOUT"), Some(60_000), "{UPLOAD_FILE} defines `const CHUNK_TIMEOUT: Duration = Duration::from_secs(60)`");
    assert!(code.matches("CHUNK_TIMEOUT").count() >= 2, "CHUNK_TIMEOUT is used (as the default of an upload), not only defined");
    let body = fn_body(&code, "write_chunk");
    assert!(body.contains("timeout("), "write_chunk bounds its write with a timeout: {body}");
    let sq = squash(&code);
    assert!(sq.contains("pubfnset_chunk_timeout(&mutself,"), "UploadWriter has `pub fn set_chunk_timeout(&mut self, timeout: Duration)`");
}

/// 2. T1: Stop(explorer_upload_abort)は、送りを持ったままの command(止まった接続で書いているチャンク)のロックを待ち続けない。
///    `CLOSE_LOCK_TIMEOUT`(1〜60 秒)があり、close() か explorer_upload_abort のロック待ちが `timeout(` で包まれている。
#[test]
fn ac121_5_stop_does_not_wait_for_ever_on_the_upload_s_lock() {
    let code = code_of(COMMAND_FILE);
    let ms = duration_const_ms(&code, "CLOSE_LOCK_TIMEOUT")
        .unwrap_or_else(|| panic!("{COMMAND_FILE} defines `const CLOSE_LOCK_TIMEOUT: Duration = Duration::from_secs(N)` (or from_millis)"));
    assert!((1_000..=60_000).contains(&ms), "CLOSE_LOCK_TIMEOUT is between 1 and 60 seconds: {ms} ms");
    let bounded: Vec<&str> = ["close", "explorer_upload_abort"]
        .into_iter()
        .filter(|name| {
            let body = fn_body(&code, name);
            body.contains("timeout(") && body.contains("CLOSE_LOCK_TIMEOUT") && body.contains("lock")
        })
        .collect();
    assert!(
        !bounded.is_empty(),
        "close() or explorer_upload_abort waits for the upload's lock within `timeout(CLOSE_LOCK_TIMEOUT, …lock…)`:\n{}",
        fn_body(&code, "close")
    );
}

// ---------------------------------------------------------------------------
// 仕上げの検査(code-review の 4 回目の 3)の穴を直すもの(test-writer 2026-12-21・既存のテストは変えない)
//
// close() のロック待ちが CLOSE_LOCK_TIMEOUT で時間切れになると、今は Ok を返すだけで、一時の名前の後始末を UploadWriter の Drop に任せている。
// 窓が閉じる・アプリが終わるのが、止まった command がロックを離すより先だと Drop の task が走らず、一時のファイルがホストに残る。
// 時間切れの腕では、背景のタスク(spawn)で、上限なしにロックが空くのを待って abort_file を呼ぶ。
//
// ## 実装への約束
// - `src-tauri/src/commands/explorer_upload.rs` の `close()` の中で、時間切れの腕が `spawn(…)`(tauri::async_runtime::spawn でも tokio::spawn でも
//   よい)を呼び、その引数(async ブロック)の中で、ロックを取って `abort_file` を呼ぶ。その待ちには時間切れを付けない(`timeout(` を書かない)
//
// ## 赤の源
// 今の close() には `spawn(` が無いので赤。
//
// ## 判断の記録(test-writer 2026-12-21)
// - close() は commands の中の私的な関数で、外のテストから呼べず(tauri の State と Window が要る)、止まった command がロックを持つ状態を
//   テストの中で作れないので、動きでなくソースの走査で固定する。語は `spawn(` と `abort_file` だけを見る(ロックの取り方・spawn の種類は固定しない)
// - 「上限なし」は、spawn の引数に `timeout(` が無いことで見る(abort_file の中の後始末の時間切れは abort_file の側にあるので数えない)
// ---------------------------------------------------------------------------

/// 3. T3: close() のロック待ちが時間切れになったとき、背景のタスクでロックが空くのを(上限なしで)待って abort_file を呼ぶ。
///    close() の本体に `spawn(` があり、その引数の中で `abort_file` が呼ばれ、`timeout(` で区切られていない。
#[test]
fn ac121_5_stop_that_gave_up_on_the_lock_still_removes_the_temporary_file_in_the_background() {
    let code = code_of(COMMAND_FILE);
    let body = fn_body(&code, "close");
    let at = body.find("spawn(").unwrap_or_else(|| panic!("close() spawns a task that stops the file once the lock is free:\n{body}"));
    let open = at + "spawn".len();
    let task = &body[open..=matching_close(&body, open)];
    assert!(task.contains("abort_file"), "the task close() spawns calls abort_file:\n{task}");
    assert!(!task.contains("timeout("), "the task waits for the lock with no time limit:\n{task}");
}
