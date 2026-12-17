//! 要件104 ステージ1 見直し 3 回目・4 回目(2026-12-14 loop-item が直すと決めた指摘)の受け入れテスト —
//! **子が終わっても、pipe を受け継いだ孫が残ると読み終わりを待ち続ける**(3 回目)と、
//! **その直し(68607426)が、期限の内に正常に終わった実行まで TimedOut にして孫を kill する**(4 回目)。
//!
//! docs/requirements/req-104.md 契約3 の 1(上限 20 秒・上限を超えたら process group ごと終わらせて TimedOut)。AC-104-3 の続き。
//!
//! ## 4 回目の指摘(68607426 の作り)
//! 1. 子が期限の直前に終わると、読み手を待つ `recv_timeout` が期限の残り(ほぼ 0 ms)になり、正常に終わった実行が
//!    `TimedOut` になって group も kill される
//! 2. 子が終わったあとも孫が pipe を握ると、読めた分を捨てて `TimedOut` にし、同じ group の孫(利用者の rc やフックが起こした
//!    背景の処理)を SIGKILL する。`login_shell_path` では PATH の印まで読めているのに捨てて、nvm 経由の claude が NotFound になりうる
//!
//! ## 決めた直し方(2026-12-14 loop-item。implementer はこれに従う)
//! - **子そのものが期限を越えたとき**は今までどおり process group を kill して `TimedOut`(孫も消える)
//! - **子が期限の内に終わったとき**は、
//!   (a) 読み手を、全体の期限の残りではなく**固定の短い猶予** `claude_cli::PIPE_DRAIN_GRACE`(= 1 秒。pub const)だけ待つ
//!   (b) 猶予のうちに閉じなかった pipe は、それまでに読めた分を使って Finished を返す(終了コードどおり Ok / Failed)
//!   (c) group を kill しない(孫は残す)
//! - 読み手が「それまでに読んだ分」を取り出せる形は実装の任意
//! - `cost.rs` の `COST_WAIT_LIMIT`(20 + 2 × 5 + 5 秒)は変えない(acceptance_req104_pipe_drain_grace.rs が猶予を足しても収まることを見る)
//!
//! ## テストの形
//! 公開の `run_cost_json` / `run_agents_json`(どちらも `run_with_timeout` を通る。既存の acceptance_req104.rs・
//! acceptance_req94_status.rs と同じ呼び方)に偽の `claude`(シェルスクリプト)を渡す。今の実装が長く待っても終わるよう、
//! 呼び出しは別のスレッドで走らせ、テストの側で全体の時間に上限を付ける(`recv_timeout`)。
//! 残った孫の `sleep` は後始末(Drop)で SIGKILL する。
//! `PIPE_DRAIN_GRACE` の名前と値は別のファイル(acceptance_req104_pipe_drain_grace.rs)で見る。ここでは同じ値の 1 秒を
//! ローカルの定数にする(名前が無い今の実装でも、このファイルの振る舞いの赤が見えるように)。
//!
//! ## 赤の源(4 回目)
//! 1・2a・2b・7・8・9 は、今の実装が猶予でなく全体の期限まで待って `TimedOut` を返し孫を kill するので赤(未実装)。
//! 3〜6 は守りのテストで今も緑。
//!
//! ## テストの変更(4 回目。このブランチで 3 回目に足したテストの書き換え。main の既存のテストではない)
//! 区分=このループで決めた作りの改め(見直しの指摘による。人の仕様の変更ではない)。根拠=見直し 4 回目の指摘 1・2 と決めた直し方
//! - 1 `ac104_3_a_grandchild_holding_the_pipes_does_not_keep_run_cost_json_waiting`:
//!   前=上限 1 秒で `Err(TimedOut)`・4 秒未満・孫が group ごと消える →
//!   後=上限 10 秒・JSON を出して exit 0 し孫が pipe を握る子で `Ok(読めた JSON)` が猶予+2 秒(3 秒)未満で返る・孫は生きている
//! - 2 `ac104_3_the_deadline_counts_from_the_start_also_for_the_reading_of_the_pipes` →
//!   `ac104_3_a_child_ending_just_before_the_deadline_is_not_timed_out` に改名:
//!   前=子が 1.2 秒で終わり孫が pipe を握る・上限 2 秒で `TimedOut`・1.9〜3.1 秒・孫も消える →
//!   後=子が 1.4 秒で終わる(上限 2 秒の手前)と `Ok(出力)`・孫は生きている。孫が子の終わりの 0.75 秒後(期限の後・猶予の内)に
//!   閉じる場合も全部の出力で `Ok`(見直し 4 回目の直しのあとに数字を 1.75 秒・0.5 秒から改めた。判断の記録)
//! - 6 `ac104_3_a_child_running_past_the_limit_is_still_timed_out`: 期待は同じ(`TimedOut`・4 秒未満)。孫を持つ子が期限を越えた
//!   場合に孫も消えることを足した(期待を変えない足し)
//! - 3・4・5 はそのまま
//!
//! ## テストの変更(2026-12-14 時間の幅の直し。このブランチで足したテストの整理=期待を変えない)
//! 根拠=全テストの通しで負荷平均 40 のとき、2 の (a) が `Err(TimedOut)` で落ちた(上限 2 秒・子 1.4 秒で余裕 0.6 秒。
//! 子そのものが負荷で期限を越えた。単独では 3 回とも緑)。直し方= 2026-12-14 loop-item の指示
//! - 2 `ac104_3_a_child_ending_just_before_the_deadline_is_not_timed_out` を 2a と 2b に分けた
//! - 2a `ac104_3_a_child_ending_after_a_while_with_a_grandchild_holding_the_pipes_is_not_timed_out`(新しい名前。もとの (a)):
//!   前=上限 2 秒・子 1.4 秒・孫が pipe を握る → `Ok("[]\n")`・1.4 秒以上・呼んでから 1.4 + 猶予 + 余裕(4.4 秒)未満・孫は生きている →
//!   後=上限 10 秒(子 1.4 秒・孫が pipe を握るのは同じ)→ `Ok("[]\n")`・1.4 秒以上・**子の終わり(子が exit の直前に書く印
//!   `$0.ended` の時刻)から**猶予 + 余裕(3 秒)未満で返る・孫は生きている。期待(Ok・孫は生きる・子の終わり+猶予+余裕の内)は同じ
//! - 2b `ac104_3_a_child_ending_just_before_the_deadline_is_not_timed_out`(もとの (b)。名前はそのまま): 数字(上限 2 秒・子 1.4 秒・
//!   孫は子の終わりの 0.75 秒後に `late`)と期待(`Ok("early\nlate\n")`・呼んでから 4.4 秒未満)はそのまま。子と孫に印
//!   (`$0.ended`・`$0.late`)を書かせ、負荷で前提が崩れた回(子の終わりが期限の 0.1 秒前以後か印が無い・孫の `late` が子の終わりから
//!   0.95 秒以後)は判定せずに 1 秒おいて試し直す(最大 3 回。3 回とも崩れたら「前提が崩れた」と書いて落とす)。測る前に偽の claude を
//!   `--warm-up` で一度走らせ、最初の exec の遅れ(macOS の検査)を測る呼び出しから外す
//! - 6 `ac104_3_a_child_running_past_the_limit_is_still_timed_out` の後半: 偽の claude を測る前に `--warm-up` で一度走らせるだけ
//!   (上限 1 秒の内に孫の pid を書く前提を守る)。期待はそのまま
//!
//! ## 判断の記録(test-writer 2026-12-14)
//! - 「猶予+余裕」の上限は、猶予(1 秒)+ 2 秒とした。子の終わりがほぼ 0 秒の 1 では 3 秒未満、1.4 秒で終わる 2 では 3.4 秒未満
//!   (例の「3 秒未満」に、子の動いた時間を足した)。重い機械でも落ちないよう、下限は 2 の「子の終わり以後」だけを見る
//! - 2 の数字(2026-12-14 改め): 上限 2 秒・子は `sleep 1.4`・(b) の孫は子の終わりの 0.75 秒後に `late` を書いて閉じる。
//!   はじめは子 1.75 秒・孫 0.5 秒(例は 1.8 秒)だったが、同じ Mac で他の件が並ぶ(負荷平均 5〜10)と子の起動に 50〜400 ms
//!   かかり、子そのものが 2 秒を越えて本当の `TimedOut` になった(単独 8 回で 5 回・ファイル全体で 3 回とも落ちた)。
//!   3 つの幅の和は猶予の 1 秒に決まる(子が期限の内に終わる余裕 2 − 子 + 孫が期限の後に書く幅 子 + 孫 − 2 + 孫が猶予の内に
//!   書く余裕 1 − 孫 = 1)ので、落ちる側の 2 つ(起動の遅れを受ける子の余裕 0.6 秒・fork と sleep の exec の遅れを受ける猶予の
//!   余裕 0.25 秒。子の起動は sh と sleep の 2 回の exec、孫は fork と 1 回の exec なので子に多く配った)に寄せ、残りの
//!   0.15 秒を「期限の後」の側にした。「期限の後」の側は負荷で狭まらない(sleep は早く終わらず、子の起動の遅れはそのまま
//!   孫の書く時刻を遅らせる)ので、赤の理屈だけに使えば足りる
//! - 古い実装(68607426。子が終わったら期限の残りだけ読み手を待ち、閉じなければ `TimedOut`)で 2a・2b が赤になる理屈:
//!   2a 子は約 1.4 秒で終わり、上限 10 秒の残り約 8.6 秒を待っても孫(`sleep 30`)は pipe を握ったままなので `TimedOut`
//!   (`Ok("[]\n")` と食い違う。テストの側の上限 15 秒の内に返るので、ハングでなく食い違いで赤)。
//!   2b 孫が書くのは早くても 1.4 + 0.75 = 2.15 秒(子の起動の分だけさらに遅い)で期限の 2 秒の後なので、同じく `TimedOut`。
//!   古い実装では子は約 1.4 秒で終わり孫の印も 0.75 秒後(または group ごと kill されて印が無い)なので前提は保たれ、試し直さずに赤
//! - 2a の上限(2026-12-14 時間の幅の直し): 2a は「猶予を子の終わりから数える(期限の残りで待たない)」を見るので、期限の直前で
//!   ある必要はない。上限を 10 秒にして、負荷で子の起動が遅れても子そのものが期限を越えないようにした(余裕 0.6 秒 → 8.6 秒)。
//!   返る時刻の上限は、呼んでからでなく子の終わりの印から数える(子の起動の遅れを幅に入れない。「子の終わり+猶予+余裕」そのもの)
//! - 2b の試し直し(同): 2b は「期限の後・猶予の内に閉じた pipe も読む」を見るので「期限 − 子の終わり < 猶予」が要り、上限を大きくできない。
//!   前提の崩れ(機械の負荷)と実装の誤りを分けるため、印の時刻で前提を確かめ、崩れた回だけ試し直す。前提の閾値の 0.1 秒
//!   (子の印から exit まで)と 0.05 秒(孫の印から読み手が読むまで)は、前提が保たれたと見なす側を狭める向き(判定する回を厳しく選ぶ)。
//!   印は `: >`(シェルの組み込み。exec しない)で書き、時刻はファイルの更新時刻(APFS はナノ秒)で読む
//! - 2b の下ごしらえ(同): 作ったばかりのスクリプトの最初の exec は macOS の検査で遅い(同じ Mac で測ると 0.02〜1.05 秒・2 回目からは
//!   約 5 ms)。試し直しだけでは、負荷の続く間 3 回とも子の起動が 0.6 秒を越えて崩れた(ファイル 5 回の通しの 2 回)ので、測る前に
//!   偽の claude を `--warm-up` で一度走らせる(すぐ exit 0 し、印も書かない)。測る呼び出しの中身・数字・期待は変えない
//! - 6 の後半(孫を持つ子が上限 1 秒を越える)にも同じ下ごしらえを足した(同): 5 回の通しの 1 回で、最初の exec の遅れが 1 秒を越え、
//!   子が孫の pid を書く前に kill されて `read_pid` が None になった。期待(`TimedOut`・4 秒未満・孫も消える)は変えない
//! - `login_shell_path` は偽のシェルで呼べない(アカウントのシェル= getpwuid を先に使う)ので、同じ `run_with_timeout` を通る
//!   `run_agents_json` に「rc が背景の処理を起こしてから PATH を印で囲んで出すシェル」を渡し、出力から `path_from_shell_output`
//!   で PATH が取れることを見る(9)
//! - 孫が「生きている」は、戻ったあと 200 ms 待ってから `pid_alive` で見る(kill_group の SIGKILL は即時に届くので、kill されて
//!   いれば 200 ms 後には消えている。wait_until_gone と同じ見方)

use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::{Duration, Instant, SystemTime};

use vellis_lib::agents::claude_cli::{
    path_from_shell_output, run_agents_json, run_cost_json, AgentsFailure, SHELL_PATH_BEGIN, SHELL_PATH_END,
};
use vellis_lib::agents::process::pid_alive;

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

fn make_executable(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
}

/// `body` を本体にした偽の `claude` を `dir` に作る。
fn fake_claude(dir: &Path, body: &str) -> PathBuf {
    let fake = dir.join("claude");
    std::fs::write(&fake, format!("#!/bin/sh\n{body}")).unwrap();
    make_executable(&fake);
    fake
}

/// `f` を別のスレッドで走らせ、`limit` までに返ればその値と経過時間を返す。返らなければ panic(今の実装のハング=未実装)。
fn within<T: Send + 'static>(limit: Duration, what: &str, f: impl FnOnce() -> T + Send + 'static) -> (T, Duration) {
    let (tx, rx) = mpsc::channel();
    let started = Instant::now();
    std::thread::spawn(move || {
        let _ = tx.send(f());
    });
    match rx.recv_timeout(limit) {
        Ok(value) => (value, started.elapsed()),
        Err(_) => panic!(
            "{what}: did not return within {limit:?} — the reading of the pipes kept waiting for a grandchild that holds them (未実装)"
        ),
    }
}

/// 偽の claude が書いた孫の pid(`$0.grandchild`)。書かれて数になるまで最大 `wait` 待つ。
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

/// 偽の claude の本体の先頭に置く行: `--warm-up` で呼ばれたら何もせず exit 0(run_agents_json・run_cost_json の引数とは別)。
const WARM_UP_EXIT: &str = "[ \"$1\" = --warm-up ] && exit 0\n";

/// 作ったばかりのスクリプトの最初の exec は macOS の検査で遅い(同じ Mac で 0.02〜1.05 秒。2 回目からは約 5 ms)。
/// 短い期限で測る前に、`WARM_UP_EXIT` を先頭に置いた偽の claude を一度走らせて、その遅れを測る呼び出しから外す。
fn warm_up(fake: &Path) {
    let status = std::process::Command::new(fake).arg("--warm-up").status().expect("the fake claude runs");
    assert!(status.success(), "the warm-up run of the fake claude exits 0");
}

/// 偽の claude が `: > 印` で書いた印のファイルの時刻(書かれた時)。現れるまで最大 `wait` 待つ。
fn mark_time(file: &Path, wait: Duration) -> Option<SystemTime> {
    let deadline = Instant::now() + wait;
    loop {
        if let Some(at) = std::fs::metadata(file).ok().and_then(|m| m.modified().ok()) {
            return Some(at);
        }
        if Instant::now() >= deadline {
            return None;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// 後始末: 孫の `sleep` が残っていれば SIGKILL する(テストが落ちても、ハングしたスレッドの pipe を閉じさせる)。
struct KillGrandchild(PathBuf);

impl Drop for KillGrandchild {
    fn drop(&mut self) {
        if let Some(pid) = read_pid(&self.0, Duration::from_secs(2)) {
            if pid > 1 && pid_alive(pid) {
                // SAFETY: kill(2) on the `sleep` the fake claude of this test started (its pid from the file it wrote).
                unsafe {
                    libc::kill(pid, libc::SIGKILL);
                }
            }
        }
    }
}

fn wait_until_gone(pid: i32, wait: Duration) -> bool {
    let deadline = Instant::now() + wait;
    while pid_alive(pid) && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(20));
    }
    !pid_alive(pid)
}

/// 猶予(`claude_cli::PIPE_DRAIN_GRACE` と同じ 1 秒。名前と値は acceptance_req104_pipe_drain_grace.rs で見る)。
const GRACE: Duration = Duration::from_secs(1);
/// 猶予のあとの余裕(重い機械でも落ちないように)。
const MARGIN: Duration = Duration::from_secs(2);

/// 戻ったあと少し待っても、孫がまだ生きていること(group を kill していない)。
fn assert_still_alive(pid_file: &Path, what: &str) {
    let grandchild = read_pid(pid_file, Duration::from_secs(2)).expect("the fake claude wrote its grandchild's pid");
    std::thread::sleep(Duration::from_millis(200));
    assert!(
        pid_alive(grandchild),
        "{what}: the child ended within the limit, so its process group is not killed — the grandchild (pid {grandchild}) lives on"
    );
}

// ---------------------------------------------------------------------------
// 子が期限の内に終われば、pipe を握る孫が残っても猶予だけ待って読めた分で返す(赤=未実装)
// ---------------------------------------------------------------------------

/// 1. `/cost` の子は JSON を出してすぐ exit 0 するが、背景の孫 `sleep 30` が stdout と stderr を持ったまま残る。
///    上限 10 秒で渡すと、子の終わり+猶予+余裕(3 秒)の内に、読めた JSON で `Ok` が返る(`TimedOut` にしない・全体の期限まで待たない)。
///    孫は kill されず生きている(後始末で消す)。
#[test]
fn ac104_3_a_grandchild_holding_the_pipes_does_not_keep_run_cost_json_waiting() {
    let dir = tempfile::tempdir().unwrap();
    let fake = fake_claude(dir.path(), "sleep 30 &\necho $! > \"$0.grandchild\"\necho '{\"result\":\"hi\"}'\nexit 0\n");
    let pid_file = dir.path().join("claude.grandchild");
    let _cleanup = KillGrandchild(pid_file.clone());

    let cwd = dir.path().to_path_buf();
    let (result, elapsed) = within(Duration::from_secs(15), "run_cost_json with a grandchild holding stdout", move || {
        run_cost_json(&fake, &cwd, Duration::from_secs(10), None)
    });
    assert_eq!(
        result,
        Ok("{\"result\":\"hi\"}\n".to_string()),
        "the child exited 0 within the limit: what was read before the grace ran out is the output (not TimedOut)"
    );
    assert!(
        elapsed < GRACE + MARGIN,
        "waits only the grace after the child's end, not the whole 10 s limit nor the grandchild's 30 s: {elapsed:?}"
    );
    assert_still_alive(&pid_file, "run_cost_json");
}

/// 2a. 子が 1.4 秒ほど動いてから終わっても、猶予は子の終わりから数える(全体の期限の残りまで待たない・`TimedOut` にしない)。
///     子は 1.4 秒動いてから孫に pipe を持たせたまま `[]` を出し、終わりの印を書いて exit 0。上限 10 秒で `Ok("[]\n")`・孫は生きている。
///     返るのは子の終わり(印の時刻)から猶予+余裕(3 秒)の内。`run_agents_json`(Agents の窓の一覧・同じ run_with_timeout)で見る。
#[test]
fn ac104_3_a_child_ending_after_a_while_with_a_grandchild_holding_the_pipes_is_not_timed_out() {
    let dir = tempfile::tempdir().unwrap();
    let fake = fake_claude(
        dir.path(),
        "sleep 1.4\nsleep 30 &\necho $! > \"$0.grandchild\"\necho '[]'\n: > \"$0.ended\"\nexit 0\n",
    );
    let pid_file = dir.path().join("claude.grandchild");
    let ended_file = dir.path().join("claude.ended");
    let _cleanup = KillGrandchild(pid_file.clone());

    let ((result, returned_at), elapsed) =
        within(Duration::from_secs(15), "run_agents_json of a child ending after 1.4 s", move || {
            let result = run_agents_json(&fake, Duration::from_secs(10));
            (result, SystemTime::now())
        });
    assert_eq!(result, Ok("[]\n".to_string()), "the child ended within the 10 s limit: not TimedOut, the output read is kept");
    assert!(elapsed >= Duration::from_millis(1400), "the child itself ran 1.4 s: {elapsed:?}");
    let ended = mark_time(&ended_file, Duration::from_secs(2)).expect("the fake claude wrote its end mark");
    let after_end = returned_at.duration_since(ended).unwrap_or_default();
    assert!(
        after_end < GRACE + MARGIN,
        "waits only the grace after the child's end, not the rest of the 10 s limit: returned {after_end:?} after the child's end ({elapsed:?} in all)"
    );
    assert_still_alive(&pid_file, "run_agents_json");
}

/// 2b. 子が期限(2 秒)の直前に終わり、孫が子の終わりの 0.75 秒後(早くても 2.15 秒=期限の後・猶予 1 秒の内)に `late` を書いて
///     pipe を閉じる。出力の全部で `Ok("early\nlate\n")`(期限の後に閉じた pipe も、猶予の内なら読む)。
///     この形は「期限 − 子の終わり < 猶予」が要るので上限は 2 秒のまま。子と孫は終わりの印(`$0.ended`・`$0.late`)を書き、
///     機械の負荷で前提(子の終わりが期限の 0.1 秒前より前・孫が書いたのが子の終わりから 0.95 秒より前)が崩れた回は、
///     判定せずに 1 秒おいて試し直す(最大 3 回。3 回とも前提が崩れたら落とす)。前提が保たれた回の期待はゆるめない。
///     測る前に偽の claude を `--warm-up` で一度走らせ、作ったばかりのスクリプトの最初の exec の遅れを外す。
#[test]
fn ac104_3_a_child_ending_just_before_the_deadline_is_not_timed_out() {
    const LIMIT: Duration = Duration::from_secs(2);
    /// 子の終わりの印から exit までの遅れの分(印が期限のこれより前なら、子は期限の内に終わった)。
    const EXIT_SLACK: Duration = Duration::from_millis(100);
    /// 孫の印から読み手が読み終えるまでの遅れの分(孫の印が子の終わりから猶予のこれより前なら、猶予の内に閉じた)。
    const READ_SLACK: Duration = Duration::from_millis(50);
    const TRIES: usize = 3;

    let mut broken = Vec::new();
    for attempt in 1..=TRIES {
        let dir = tempfile::tempdir().unwrap();
        let fake = fake_claude(
            dir.path(),
            &format!(
                "{WARM_UP_EXIT}: > \"$0.started\"\nsleep 1.4\n(sleep 0.75; echo late; : > \"$0.late\") &\necho early\n: > \"$0.ended\"\nexit 0\n"
            ),
        );
        // 期限の内に子を終わらせる前提を、最初の exec の遅れで崩さない
        warm_up(&fake);
        let started_file = dir.path().join("claude.started");
        let ended_file = dir.path().join("claude.ended");
        let late_file = dir.path().join("claude.late");
        let ((result, called_at), elapsed) =
            within(Duration::from_secs(8), "run_agents_json with a grandchild closing after the limit", move || {
                let called_at = SystemTime::now();
                (run_agents_json(&fake, LIMIT), called_at)
            });

        // 前提 1: 子そのものが期限の内に終わった(負荷で子の起動が遅れ、期限を越えたら本当の TimedOut で、この回は判定しない)。
        // 終わりの印が無いのは、子が印を書く前に期限を越えて group ごと kill されたとき
        let Some(ended) = mark_time(&ended_file, Duration::from_secs(2)) else {
            let started = mark_time(&started_file, Duration::ZERO).and_then(|t| t.duration_since(called_at).ok());
            broken.push(format!(
                "try {attempt}: the child wrote no end mark (killed past the {LIMIT:?} limit; it started {started:?} after the call); result {result:?}"
            ));
            std::thread::sleep(Duration::from_secs(1));
            continue;
        };
        let child_end = ended.duration_since(called_at).unwrap_or_default();
        if child_end + EXIT_SLACK >= LIMIT {
            broken.push(format!("try {attempt}: the child itself ended {child_end:?} after the call (limit {LIMIT:?}); result {result:?}"));
            std::thread::sleep(Duration::from_secs(1));
            continue;
        }
        // 前提 2: 孫が `late` を書いたのが、子の終わりから猶予の内(負荷で fork や sleep の exec が遅れたら、この回は判定しない)。
        // 印が無い(group ごと kill された)ときは前提の崩れではないので、そのまま判定する
        if let Some(late) = mark_time(&late_file, Duration::from_secs(3)) {
            let late_after_end = late.duration_since(ended).unwrap_or_default();
            if late_after_end + READ_SLACK >= GRACE {
                broken.push(format!(
                    "try {attempt}: the grandchild wrote `late` {late_after_end:?} after the child's end (grace {GRACE:?}); result {result:?}"
                ));
                std::thread::sleep(Duration::from_secs(1));
                continue;
            }
        }

        assert_eq!(
            result,
            Ok("early\nlate\n".to_string()),
            "the child ended {child_end:?} after the call, within the {LIMIT:?} limit, and the pipes closed within the grace after its end \
             (past the limit): the whole output and success"
        );
        assert!(elapsed < Duration::from_millis(1400) + GRACE + MARGIN, "{elapsed:?}");
        return;
    }
    panic!("the premise of this test broke in all {TRIES} tries (the machine is too loaded to time it): {broken:#?}");
}

/// 7. stdout だけ閉じて stderr を孫が握る子(`cmd >/dev/null &` で stderr を受け継ぐ形)。stdout の中身で `Ok` が猶予+余裕の内に返り、
///    孫は生きている。
#[test]
fn ac104_3_a_grandchild_holding_only_stderr_does_not_lose_stdout() {
    let dir = tempfile::tempdir().unwrap();
    let fake = fake_claude(dir.path(), "sleep 30 >/dev/null &\necho $! > \"$0.grandchild\"\necho hi\nexit 0\n");
    let pid_file = dir.path().join("claude.grandchild");
    let _cleanup = KillGrandchild(pid_file.clone());

    let cwd = dir.path().to_path_buf();
    let (result, elapsed) = within(Duration::from_secs(15), "run_cost_json with a grandchild holding stderr", move || {
        run_cost_json(&fake, &cwd, Duration::from_secs(10), None)
    });
    assert_eq!(result, Ok("hi\n".to_string()), "stdout closed and was read whole; stderr held by the grandchild does not undo it");
    assert!(elapsed < GRACE + MARGIN, "{elapsed:?}");
    assert_still_alive(&pid_file, "run_cost_json (stderr held)");
}

/// 8. 失敗の終了コードも同じ: 孫が pipe を握っていても、読めた標準エラーの先頭 1 行と終了コードで `Failed` が猶予+余裕の内に返る
///    (`TimedOut` にしない)。孫は生きている。
#[test]
fn ac104_3_a_failing_child_with_a_grandchild_holding_the_pipes_is_failed_not_timed_out() {
    let dir = tempfile::tempdir().unwrap();
    let fake = fake_claude(
        dir.path(),
        "sleep 30 &\necho $! > \"$0.grandchild\"\necho 'error: not logged in' >&2\nexit 3\n",
    );
    let pid_file = dir.path().join("claude.grandchild");
    let _cleanup = KillGrandchild(pid_file.clone());

    let cwd = dir.path().to_path_buf();
    let (result, elapsed) = within(Duration::from_secs(15), "run_cost_json of a failing child with a grandchild", move || {
        run_cost_json(&fake, &cwd, Duration::from_secs(10), None)
    });
    assert_eq!(
        result,
        Err(AgentsFailure::Failed { exit_code: Some(3), stderr_first_line: "error: not logged in".into() }),
        "the exit code as it is, with the stderr read before the grace ran out"
    );
    assert!(elapsed < GRACE + MARGIN, "{elapsed:?}");
    assert_still_alive(&pid_file, "run_cost_json (failing)");
}

/// 9. ログインシェルの PATH を読む形(`login_shell_path` と同じ run_with_timeout・同じ印): rc が背景の処理を起こし、その孫が pipe を
///    握ったまま残っても、シェルが出した印の間の PATH が取れる(読めた分を捨てない)。
///    `login_shell_path` 自体はアカウントのシェル(getpwuid)を先に使い偽のシェルで呼べないので、`run_agents_json` に偽のシェルを渡す。
#[test]
fn ac104_3_the_path_marks_are_read_even_when_an_rc_leaves_a_grandchild_holding_the_pipes() {
    let dir = tempfile::tempdir().unwrap();
    let path = "/Users/someone/.nvm/versions/node/v22.0.0/bin:/usr/bin:/bin";
    let fake = fake_claude(
        dir.path(),
        &format!(
            "sleep 30 &\necho $! > \"$0.grandchild\"\necho 'rc: started a background job'\nprintf '{SHELL_PATH_BEGIN}%s{SHELL_PATH_END}' '{path}'\nexit 0\n"
        ),
    );
    let pid_file = dir.path().join("claude.grandchild");
    let _cleanup = KillGrandchild(pid_file.clone());

    let (result, elapsed) = within(Duration::from_secs(10), "a shell printing its PATH with a grandchild left", move || {
        run_agents_json(&fake, Duration::from_secs(5))
    });
    let out = result.expect("the shell exited 0 within the limit: its output, not TimedOut");
    assert_eq!(path_from_shell_output(&out).as_deref(), Some(path), "the PATH between the marks is taken: {out:?}");
    assert!(elapsed < GRACE + MARGIN, "{elapsed:?}");
    assert_still_alive(&pid_file, "the login shell's PATH");
}

// ---------------------------------------------------------------------------
// 守り: 子が普通に終わり pipe も閉じる場合は今までどおり
// ---------------------------------------------------------------------------

/// 3. ふつうに終わる子(`echo hi`)の出力と成功はそのまま。
#[test]
fn ac104_3_a_normal_child_still_returns_its_output() {
    let dir = tempfile::tempdir().unwrap();
    let fake = fake_claude(dir.path(), "echo hi\n");
    let cwd = dir.path().to_path_buf();
    let (result, elapsed) =
        within(Duration::from_secs(10), "run_cost_json of `echo hi`", move || run_cost_json(&fake, &cwd, Duration::from_secs(5), None));
    assert_eq!(result, Ok("hi\n".to_string()));
    assert!(elapsed < Duration::from_secs(4), "a normal run does not wait for the limit: {elapsed:?}");
}

/// 4. 失敗の終了コードと標準エラーの先頭 1 行もそのまま。大きな出力(pipe の詰まりの大きさを超える 256 KiB)も全部読む。
#[test]
fn ac104_3_exit_codes_and_large_outputs_are_kept() {
    let dir = tempfile::tempdir().unwrap();
    let fake = fake_claude(dir.path(), "echo 'error: not logged in' >&2\nexit 3\n");
    let cwd = dir.path().to_path_buf();
    let (result, _) =
        within(Duration::from_secs(10), "run_cost_json of a failing child", move || run_cost_json(&fake, &cwd, Duration::from_secs(5), None));
    assert_eq!(result, Err(AgentsFailure::Failed { exit_code: Some(3), stderr_first_line: "error: not logged in".into() }));

    let dir = tempfile::tempdir().unwrap();
    let fake = fake_claude(dir.path(), "i=0\nwhile [ $i -lt 4096 ]; do printf '%063d\\n' $i; i=$((i+1)); done\n");
    let cwd = dir.path().to_path_buf();
    let (result, _) =
        within(Duration::from_secs(20), "run_cost_json of a large output", move || run_cost_json(&fake, &cwd, Duration::from_secs(15), None));
    let out = result.expect("exit 0");
    assert_eq!(out.len(), 4096 * 64, "every byte of the output is read");
    assert!(out.ends_with(&format!("{:063}\n", 4095)));
}

/// 5. 子が普通に終わり pipe も閉じれば、いつも group を kill することはしない: pipe を持たない孫(`>/dev/null`)は生きたまま。
///    孫が少し遅れて pipe を閉じる場合も、上限の内なら出力と成功が返る(TimedOut にしない)。
#[test]
fn ac104_3_a_normal_end_does_not_kill_the_group_and_a_late_close_within_the_limit_is_fine() {
    // pipe を持たない孫
    let dir = tempfile::tempdir().unwrap();
    let fake = fake_claude(dir.path(), "sleep 30 >/dev/null 2>&1 &\necho $! > \"$0.grandchild\"\necho hi\n");
    let pid_file = dir.path().join("claude.grandchild");
    let _cleanup = KillGrandchild(pid_file.clone());
    let cwd = dir.path().to_path_buf();
    let (result, elapsed) =
        within(Duration::from_secs(10), "run_cost_json with a detached grandchild", move || run_cost_json(&fake, &cwd, Duration::from_secs(5), None));
    assert_eq!(result, Ok("hi\n".to_string()));
    assert!(elapsed < Duration::from_secs(4), "{elapsed:?}");
    let grandchild = read_pid(&pid_file, Duration::from_secs(2)).expect("the fake claude wrote its grandchild's pid");
    std::thread::sleep(Duration::from_millis(200));
    assert!(pid_alive(grandchild), "after a normal end the group is not killed (the grandchild without the pipes lives on)");

    // 0.5 秒後に pipe を閉じる孫(上限 5 秒の内)
    let dir = tempfile::tempdir().unwrap();
    let fake = fake_claude(dir.path(), "(sleep 0.5; echo late) &\necho early\n");
    let cwd = dir.path().to_path_buf();
    let (result, elapsed) =
        within(Duration::from_secs(10), "run_cost_json with a grandchild closing late", move || run_cost_json(&fake, &cwd, Duration::from_secs(5), None));
    assert_eq!(result, Ok("early\nlate\n".to_string()), "the pipes closed within the limit: the whole output and success");
    assert!(elapsed < Duration::from_secs(4), "{elapsed:?}");
}

/// 6. 子が上限を超えて動き続ける場合(既存の 18 と同じ)も TimedOut のまま。
///    孫を持つ子が上限を超えた場合は、孫も process group ごと消える(子そのものの期限切れは今までどおり kill_group)。
#[test]
fn ac104_3_a_child_running_past_the_limit_is_still_timed_out() {
    let dir = tempfile::tempdir().unwrap();
    let fake = fake_claude(dir.path(), "sleep 5\necho '{}'\n");
    let cwd = dir.path().to_path_buf();
    let (result, elapsed) =
        within(Duration::from_secs(8), "run_cost_json of a slow child", move || run_cost_json(&fake, &cwd, Duration::from_secs(1), None));
    assert_eq!(result, Err(AgentsFailure::TimedOut));
    assert!(elapsed < Duration::from_secs(4), "{elapsed:?}");

    // 孫を持つ子が上限を超える
    let dir = tempfile::tempdir().unwrap();
    let fake = fake_claude(dir.path(), &format!("{WARM_UP_EXIT}sleep 30 &\necho $! > \"$0.grandchild\"\nsleep 5\necho '{{}}'\n"));
    let pid_file = dir.path().join("claude.grandchild");
    let _cleanup = KillGrandchild(pid_file.clone());
    // 上限 1 秒の内に孫を起こして pid を書く前提を、最初の exec の遅れで崩さない(2026-12-14 通しで 1 回、pid が書かれずに落ちた)
    warm_up(&fake);
    let cwd = dir.path().to_path_buf();
    let (result, elapsed) = within(Duration::from_secs(8), "run_cost_json of a slow child with a grandchild", move || {
        run_cost_json(&fake, &cwd, Duration::from_secs(1), None)
    });
    assert_eq!(result, Err(AgentsFailure::TimedOut), "the child itself ran past the limit");
    assert!(elapsed < Duration::from_secs(4), "{elapsed:?}");
    let grandchild = read_pid(&pid_file, Duration::from_secs(2)).expect("the fake claude wrote its grandchild's pid");
    assert!(
        wait_until_gone(grandchild, Duration::from_secs(2)),
        "past the limit the whole process group is killed, the grandchild with it (pid {grandchild})"
    );
}
