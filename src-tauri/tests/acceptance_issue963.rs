//! Issue #963(要件94 の試用の直し・dev-req-94-stage2 #2)の受け入れテスト — Agents の窓の tmux の組の行に tmux のセッション名を出す。
//! 由谷の決定(2026-12-08): 場所の欄は `<セッション名> · <tty>`(tty が無ければセッション名だけ・名前が分からなければ今までどおり tty だけ)。
//! 正本= Issue #963 の本文と由谷の決定のコメント・docs/requirements/req-94.md 契約4・契約15 (s5)。画面の側は
//! src/components/agents/AgentsWindowView.issue963.wiring.test.ts。
//!
//! ## 実装が満たすべき公開の API(test-writer が決めた形。implementer はこれに従う)
//! - `vellis_lib::agents::table::Origin::Tmux { tty: Option<String>, session: Option<String> }`
//!   JSON は、session が `Some` なら `{ "place": "tmux", "tty": …, "session": "<名前>" }`、`None` なら **`session` の鍵を出さない**
//!   (`{ "place": "tmux", "tty": … }`=今までの形のまま。`null` も出さない。`session` に `#[serde(skip_serializing_if = "Option::is_none")]`)。
//!   `tty` は今までどおり `None` でも `null` で出す(鍵を省くのは `session` だけ)。`place_kind()` は名前によらず `PlaceKind::Tmux`(組は 1 つ)、`tty()` は今までどおり
//! - `vellis_lib::tmux::PANE_SESSIONS_FORMAT: &str = "#{pane_pid} #{session_name}"`
//! - `vellis_lib::tmux::parse_pane_sessions(out: &str) -> std::collections::HashMap<i32, String>`
//!   各行= pane の pid・空白 1 つ・セッション名。**最初の空白で切る**(名前に空白があってよい)。pid が数でない行・名前の無い行・空の行は捨てる
//! - `vellis_lib::tmux::TmuxClient::list_pane_sessions(&self) -> Result<HashMap<i32, String>, String>`
//!   `list-panes -a -F PANE_SESSIONS_FORMAT` を `TmuxClient` の `output`(`-u` と `tmux_clean_env()`=#933 の手当て)で呼ぶ。サーバーが無い → `Ok(空)`
//! - `vellis_lib::agents::table::attach_tmux_sessions(rows: &mut [AgentRow], parent_of: &dyn Fn(i32) -> Option<i32>, panes: &HashMap<i32, String>)`
//!   `Origin::Tmux` で pid のある行だけ、pid 自身から親をたどって(`process::MAX_WALK_DEPTH` 段まで・pid ≤ 1 か親が分からなければ終わり)最初に
//!   `panes` に当たった pid の名前を `session` に入れる(名前は `sanitize_untrusted_text` を通す)。当たらなければ `session` は今のまま(None)。
//!   tmux 以外の行(Vellis・App・Background・Other)は一切変えない。`MergeInput`・`RemoteRowsInput`・`AgentRow`・`RemoteOutput` には欄を足さない
//!   (既存テストがリテラルを持つ)
//! - This Mac: `state.rs` が既定のソケットの `TmuxClient`(socket = None)で `list_pane_sessions` を呼び、`snapshot` で `merge_rows` の後に
//!   `attach_tmux_sessions` を呼ぶ(tmux が無い・サーバーが無い・失敗 → 空の表=名前なし)
//! - リモート: `vellis_lib::agents::remote::{REMOTE_MARK_TMUX_BEGIN = "__VELLIS_TMUX_BEGIN__", REMOTE_MARK_TMUX_END = "__VELLIS_TMUX_END__"}`。
//!   `REMOTE_COMMAND` は `__VELLIS_PS_END__` の後・`__VELLIS_REMOTE_END__` の前に、この 2 つの印で挟んだ
//!   `tmux -u list-panes -a -F '#{pane_pid} #{session_name}' 2>/dev/null` の出力を出す(tmux は claude と同じ PATH=ログインシェルの PATH と
//!   `~/.local/bin` で探す)。`RemoteRead` に `pub tmux_panes: HashMap<i32, String>` を足し、`parse_remote_output` が節を読んで入れる。
//!   節の無い出力(今までの形)・印の欠けた節 → 空の表(全体は「読めない」にしない)。`state.rs` の `apply_remote_result` が `read.tmux_panes` と
//!   `ps` の親の表で `attach_tmux_sessions` を呼ぶ(呼ぶ場所は `apply_remote_result` か remote.rs の中)
//!
//! ## reviewer の指摘(CHANGES REQUESTED・2026-12-08)の直し — テスト 20〜27。直し方はオーケストレーターの決定
//! - (P1) リモートの tmux の見張り。`vellis_lib::agents::remote::REMOTE_TMUX_WATCHDOG_SECS: u64 = 2` と
//!   `remote::REMOTE_TMUX_WATCHDOG_ENV: &str = "VELLIS_TMUX_WATCHDOG_SECS"`。`REMOTE_COMMAND` は `list-panes` の呼び出しを claude と同じ形の
//!   見張りで包む。上限は `${VELLIS_TMUX_WATCHDOG_SECS:-2}`(定数と同じ数字を手で書く=`format!` で作らない。環境変数はテストが秒数を変える口だけで、
//!   sshd は渡さないので本番はいつも既定)。claude の `VELLIS_WATCHDOG_SECS`・それを持つシェル変数とは別の名前にする(`VELLIS_WATCHDOG_SECS` を
//!   含む名前にもしない=既存の AC-94-22 がその語を 1 回だけと数えている)。上限を超えたら tmux に TERM を送り、節は空で出す(印は 2 つとも出す・
//!   途中まで出た行も出さない)。tmux の時間切れは `TimedOut` にしない(`__VELLIS_TIMED_OUT__` を出さない。セッションは読め、名前だけ無い)。
//!   claude が見張りに打ち切られた実行では tmux を呼ばない。claude の見張り + tmux の見張り < `REMOTE_RUN_TIMEOUT`
//! - (P2) tmux の節の行の上限。`remote::REMOTE_TMUX_MAX_LINE_BYTES: usize = 512`・`remote::REMOTE_TMUX_MAX_LINES: usize = 1024`。
//!   `REMOTE_COMMAND` の tmux の節の行は `cut -b 1-512` と `head -n 1024` を通る(ps と同じ切り方・先頭から 1024 行)
//! - (P3-1) state.rs(この Mac の読み)の形を固定: `.list_pane_sessions(` は別スレッド(`thread::spawn` か `thread::Builder`)に渡すクロージャの
//!   中だけで呼ぶ。`poll_loop` がそのスレッドを起こす。二重に走らない印 `tmux_in_flight: bool`(見てから立て、スレッドが読み終わりに下ろす)。
//!   ポーラーが待つ上限 `const TMUX_READ_WAIT: Duration`(`POLL_INTERVAL_SHOWN` より短い。上限なしの `.recv()`・`.join()` で待たない)
//!
//! ## reviewer の 2 回目の指摘(CHANGES REQUESTED・2026-12-08)の直し — テスト 28〜30。直し方はオーケストレーターの決定
//! - 本物の tmux のクライアントは自分の stdout をサーバーに渡す。サーバーが答えない間は、クライアントを TERM で止めても出力のパイプが閉じず、
//!   取り込み(`$( … )`)が終わらない(22 の偽の tmux=1 つのプロセスは、これを写していなかった)
//! - 直し: tmux の出力を中継(`| cat`)に通す。時間切れのときは、見張りが tmux と中継の両方を、claude の見張りと同じく `pgrep -P` で子孫をたどって
//!   TERM で止める(中継が止まれば取り込みは終わる。握っているサーバーには手が届かなくてよい)。tmux を動かすサブシェルと見張りに `3>&-`
//!   (本来の stdout の写しを渡さない)。`pgrep` の無いリモートの制限は claude の見張りと同じ
//!
//! ## 赤の源
//! `Origin::Tmux` に `session` が無い・`attach_tmux_sessions`・`parse_pane_sessions`・`PANE_SESSIONS_FORMAT`・`list_pane_sessions`・
//! `REMOTE_MARK_TMUX_*`・`RemoteRead::tmux_panes` が無いのでコンパイルで赤。
//! 20〜27 を足した時点: `remote::{REMOTE_TMUX_WATCHDOG_SECS, REMOTE_TMUX_WATCHDOG_ENV, REMOTE_TMUX_MAX_LINE_BYTES, REMOTE_TMUX_MAX_LINES}` が
//! 無いのでコンパイルで赤(このファイルの全テストが巻き込まれる)。定数だけ足した状態では 20・23・27 は緑(23 は「見張りを足しても待たない」の番人・
//! 27 は今の形の固定)、21・22・24・25・26 が赤(見張りが無い・claude の打ち切りの後も tmux を呼ぶ・行を切らない)
//! 28〜30 を足した時点(1 回目の直し=tmux だけを TERM で止める見張りが入った実装): コンパイルは通る。28・29 は赤(握られたパイプが閉じず、
//! コマンドが自分で終わらない)、30 は赤(中継・`pgrep -P`・`3>&-` が tmux の部分に無い)
//!
//! ## 判断の記録(test-writer 2026-12-08)
//! - 名前を当てる関数は `merge_rows` の後で行に付ける別の純関数にした(MergeInput に欄を足すと既存テストのリテラル 6 か所が壊れる=未承認)
//! - pane の pid が claude 自身のとき(`tmux new -s x claude`)も当たるよう、たどりは pid 自身から始める。入れ子のときは近い方の pane が勝つ
//! - リモートの名前も信頼しない入力なので、制御文字と向きを変える見えない文字を除く(This Mac の名前も同じ関数を通る)
//! - リモートの tmux も `-u` を付ける(#933 と同じ。ssh の exec のチャネルにはロケールが無いことが多く、無いと日本語の名前が `_` になる)
//! - 節の印が欠けたら、その節は丸ごと捨てる(名前なし)。行と状態は今までどおり出す(推奨どおり「読めない」にしない)
//! - 本物の tmux は試験用のソケット(`-L vl963-<pid>-<名前> -f /dev/null`)だけで動かし、Drop で kill-server。既定のソケットのサーバーには触れない。
//!   `REMOTE_COMMAND` の実行は `TMUX_TMPDIR` を一時フォルダにして、万一本物の tmux が見つかっても既定のサーバーに届かないようにする
//!
//! ## 判断の記録(test-writer 2026-12-08・reviewer の指摘の直しの分)
//! - 見張りの秒数をテストから変える口は AC-94-22 と同じ作り(環境変数。既定は定数と同じ数字)。名前の定数 `REMOTE_TMUX_WATCHDOG_ENV` を足した
//!   (AC-94-22 の `REMOTE_WATCHDOG_ENV` と同じ持ち方)。答えない tmux のテスト(22)は環境変数を渡さず**既定の 2 秒**で動かす(本番と同じ条件)。
//!   環境変数を使うのは「普通の実行は見張りを待たない」(23)で 8 秒に延ばすときだけ(2 秒のままだと、待った / 待たないを時間で見分けにくい)
//! - 答えない偽の tmux は `exec sleep 40`(子を持たない 1 つのプロセス)。本物の `tmux list-panes` はサーバーを待つクライアント 1 つで子を持たないので、
//!   決定どおり「tmux に TERM」で足りる形にした(claude のように子まで止めることは求めない)
//! - 「節は空で出す」は、時間切れの前に tmux が出した行(偽の tmux が 1 行出してから眠る)も出さないことまで見る。空行だけなら空と数える
//! - 偽の tmux を必ず使わせるため、一時の HOME の `.profile` で `$HOME/.local/bin` をログインシェルの PATH の先頭に置く(16 は本物の tmux が先に
//!   あると (a) を飛ばすが、見張りのテストを飛ばすと確かめる力が無くなる)。`.profile` を読まないシェルで本物が先に来たときだけ飛ばす
//! - (P2) は定数と走査(AC-94-24 の 5 と同じ形)に加えて、実機の 1 本(26)を足した。走査だけでは `cut` が tmux の行に効いているかを確かめられない
//! - (P3-1) の待ちの上限は「定数がある」だけでなく、`POLL_INTERVAL_SHOWN` より短いこと・ポーラーが上限なしで待たないことも見る(上限の意味を固定する)
//!
//! ## 判断の記録(test-writer 2026-12-08・reviewer の 2 回目の指摘の直しの分)
//! - 28 の偽の tmux は指示の例のとおり `( sleep 40 & )` の後に `exec sleep 40`。握る側は stdout のほかに、渡されていれば fd 3 も継ぐ
//!   (`3>&-` が無いと本来の stdout まで握られて EOF が来ない=決定の `3>&-` も実機で見ることになる)。握る側(サーバーの代わり)は、コマンドが
//!   終わった時点でまだ生きていることも見る(プロセスグループごと止めるような直しは、本物のサーバーには届かないので通さない)
//! - 29 の包みは `-L <名前>` でなく `-S <ソケットのパス>`(サーバーに `#{socket_path}` で聞いた実際のパス)。このファイルの実行は
//!   `TMUX_TMPDIR` を一時の HOME に向けている(既定のサーバーに届かせない安全弁)ので、`-L` だと別の場所を探して「サーバーが無い」で
//!   すぐ終わり、テストが空振りする。パスの名前が `vl963-` で始まることを確かめてから使う。サーバーの pid は `#{pid}` で聞く
//! - 29 の後始末: 止める前に番人(Drop)を作る。Drop は SIGCONT → kill-server → 2 秒待って残っていれば SIGKILL → `TestServer` の Drop が
//!   ソケットを消す。テストの間サーバーが止まったままだったこと(`ps` の状態が T)も見る(止まっていなければ確かめたことにならない)
//! - 本物の tmux(3.8)で、止めたサーバーのクライアントは TERM で終わること・その後も出力のパイプが握られたままなことは、試験用のソケットで
//!   手で確かめた(2026-12-08)
//! - 30 の中継の走査は `cat` と決めず、「`list-panes` の行でその出力がパイプで次に渡る」を見る(`pgrep -P` と `3>&-` は字のとおり)
//!
//! ## 要件109 ステージ2 で改めた期待(test-writer 2026-12-18。区分=仕様の変更に合わせる。根拠= req-109.md 契約8・起案時判断 (c)(d)・AC-109-6)
//! リモートの tmux の節の書式が `'#{pane_pid} #{session_name}'`(空白)から `vellis_lib::agents::remote::REMOTE_PANES_FORMAT`
//! (`#{pane_pid}\t#{session_name}\t#{pane_current_path}\t#{pane_title}`=実物の TAB。ペインのタイトルで Background に付いているかを見るため)に
//! 変わる。変えたのは、リモートの節の行の形と書式の名前だけ。読んだ結果(pid → セッション名の表)・印・見張り・`cut`・`head` の期待は同じ。
//! - 12・14: 手で書いた節の行を TAB の形に(期待の表は同じ)
//! - 15: `REMOTE_COMMAND` の `list-panes` の書式 `'{PANE_SESSIONS_FORMAT}'` → `'{REMOTE_PANES_FORMAT}'`(ほかの断言は同じ)
//! - 16 (a)・23: 偽の tmux が答える行を TAB の形に。16 (a) の引数の確かめを `REMOTE_PANES_FORMAT` に(期待の表は同じ)
//! - 26: 偽の tmux の行を `<pid>\t<名前>` の形に(切られた行の頭 `4242 ` → `4242\t`。どちらも 5 バイトで、切る長さ・行数・表の期待は同じ)
//! この Mac の `PANE_SESSIONS_FORMAT`・`parse_pane_sessions`・`list_pane_sessions`(1・2・17)は変えない(手元の読みは変わらない)

use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use vellis_lib::agents::claude_cli::ClaudeSession;
use vellis_lib::agents::remote::{
    facts_from_ps, parse_remote_output, remote_rows, split_remote_output, RemoteFailure, RemoteRead, RemoteRowsInput,
    REMOTE_COMMAND, REMOTE_MARK_END, REMOTE_MARK_PS_END, REMOTE_MARK_SEARCHED, REMOTE_MARK_TIMED_OUT, REMOTE_MARK_TMUX_BEGIN,
    REMOTE_MARK_TMUX_END,
};
// 要件109 ステージ2(2026-12-18): リモートの節の書式(実物の TAB。pid・セッション名・ペインのフォルダ・タイトル)。
use vellis_lib::agents::remote::REMOTE_PANES_FORMAT;
// reviewer の指摘の直し(P1・P2)で足す定数。無い間はここでコンパイルが止まる(赤の源)。
use vellis_lib::agents::remote::{
    REMOTE_TMUX_MAX_LINES, REMOTE_TMUX_MAX_LINE_BYTES, REMOTE_TMUX_WATCHDOG_ENV, REMOTE_TMUX_WATCHDOG_SECS,
};
use vellis_lib::agents::table::{attach_tmux_sessions, display, group_by_place, AgentRow, Origin, PlaceKind, RowStatus};
use vellis_lib::agents::{
    POLL_INTERVAL_SHOWN, REMOTE_OUTPUT_MAX_BYTES, REMOTE_RUN_TIMEOUT, REMOTE_WATCHDOG_ENV, REMOTE_WATCHDOG_SECS,
};
use vellis_lib::tmux::{parse_pane_sessions, TmuxClient, PANE_SESSIONS_FORMAT, TMUX_FALLBACK_PATHS};

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const NOW: u64 = 1_796_500_000_000;

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn fixture(name: &str) -> String {
    let path = manifest_dir().join("tests/fixtures/req94").join(name);
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("cannot read {}: {e}", path.display()))
}

fn source(rel: &str) -> String {
    let path = manifest_dir().join("src").join(rel);
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("cannot read {}: {e}", path.display()))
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

/// コメントを除いたソース。`#[cfg(test)]` の後ろ(単体テスト)は見ない。
fn code(rel: &str) -> String {
    let stripped = strip_line_comments(&source(rel));
    match stripped.find("#[cfg(test)]") {
        Some(at) => stripped[..at].to_string(),
        None => stripped,
    }
}

fn no_ws(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace()).collect()
}

/// `fn name` の本体(最初の `{` から釣り合う `}` まで)。
fn fn_body(code: &str, name: &str) -> String {
    let needle = format!("fn {name}(");
    let start = code.find(&needle).unwrap_or_else(|| panic!("no `{needle}` in the source"));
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

/// `text` の中の `open_at`(`(` の位置)から釣り合う `)` までの中身。
fn paren_args(text: &str, open_at: usize) -> String {
    let mut depth = 0usize;
    for (i, c) in text[open_at..].char_indices() {
        match c {
            '(' => depth += 1,
            ')' => {
                depth -= 1;
                if depth == 0 {
                    return text[open_at + 1..open_at + i].to_string();
                }
            }
            _ => {}
        }
    }
    panic!("unbalanced parentheses");
}

fn row(key: &str, pid: Option<i32>, origin: Origin) -> AgentRow {
    let status = RowStatus::Idle;
    AgentRow {
        key: key.to_string(),
        kind: "claude",
        origin,
        display: display(&status),
        status,
        name: key.to_string(),
        cwd: Some("~/work".into()),
        session_id: None,
        pid,
        started_at_ms: None,
        changed_at_ms: NOW,
        msg: None,
        children: Vec::new(),
        active_children: 0,
        usage: None,
        // 要件94 段階2b(由谷 2026-12-09 承認・書き換えの一覧 6): root の欄を足すだけ。
        root: None,
    }
}

fn tmux(tty: Option<&str>) -> Origin {
    Origin::Tmux { tty: tty.map(str::to_string), session: None }
}

fn tmux_with(tty: Option<&str>, session: &str) -> Origin {
    Origin::Tmux { tty: tty.map(str::to_string), session: Some(session.to_string()) }
}

fn panes(pairs: &[(i32, &str)]) -> HashMap<i32, String> {
    pairs.iter().map(|(pid, name)| (*pid, name.to_string())).collect()
}

/// 子 → 親の表から parent_of を作る。
fn parents(pairs: &[(i32, i32)]) -> HashMap<i32, i32> {
    pairs.iter().copied().collect()
}

fn by_key<'a>(rows: &'a [AgentRow], key: &str) -> &'a AgentRow {
    rows.iter()
        .find(|r| r.key == key)
        .unwrap_or_else(|| panic!("no row {key}: {:?}", rows.iter().map(|r| &r.key).collect::<Vec<_>>()))
}

fn by_pid(rows: &[AgentRow], pid: i32) -> &AgentRow {
    rows.iter()
        .find(|r| r.pid == Some(pid))
        .unwrap_or_else(|| panic!("no row for pid {pid}: {:?}", rows.iter().map(|r| &r.key).collect::<Vec<_>>()))
}

fn never_completed(_: &ClaudeSession) -> bool {
    false
}

/// `__VELLIS_REMOTE_END__` の行の前に `extra` を差し込む(今までの出力の見本に tmux の節を足す)。
fn insert_before_end(output: &str, extra: &str) -> String {
    let at = output.find(&format!("{REMOTE_MARK_END}\n")).expect("the sample has the end mark");
    format!("{}{}{}", &output[..at], extra, &output[at..])
}

fn tmux_section(lines: &str) -> String {
    format!("{REMOTE_MARK_TMUX_BEGIN}\n{lines}\n{REMOTE_MARK_TMUX_END}\n")
}

/// リモートの 1 回の出力 → 行(ps の親の表で tmux のセッション名を付けた後)。
fn remote_rows_with_sessions(host: &str, read: &RemoteRead) -> Vec<AgentRow> {
    let mut rows = remote_rows(&RemoteRowsInput {
        host,
        sessions: &read.sessions,
        ps: &read.ps,
        completed_unread: &never_completed,
        home: read.home.as_deref(),
        now_ms: NOW,
    });
    let facts = facts_from_ps(&read.ps);
    let parent_of = |pid: i32| facts.get(&pid).map(|f| f.parent);
    attach_tmux_sessions(&mut rows, &parent_of, &read.tmux_panes);
    rows
}

// ---------------------------------------------------------------------------
// 1. list-panes の出力を読む(純関数)
// ---------------------------------------------------------------------------

/// 1. 書式は `#{pane_pid} #{session_name}`(pid・空白 1 つ・名前)。
#[test]
fn issue963_pane_sessions_format_is_pid_space_name() {
    assert_eq!(PANE_SESSIONS_FORMAT, "#{pane_pid} #{session_name}");
}

/// 2. 各行を最初の空白で切る: 名前に空白・日本語があってもそのまま。読めない行(数でない pid・名前なし・空行)は捨てる。空の出力は空の表。
#[test]
fn issue963_parse_pane_sessions_splits_at_the_first_space_and_drops_bad_lines() {
    let out = "4242 coo\n4243 my session name\n4244 日本 語 の 名前\n";
    assert_eq!(
        parse_pane_sessions(out),
        panes(&[(4242, "coo"), (4243, "my session name"), (4244, "日本 語 の 名前")]),
        "the name is everything after the first space"
    );

    let messy = "\n   \nabc coo\n4245\n4246 \n12x broken\nno server running on /tmp/tmux-501/default\n4247 kept\n";
    assert_eq!(parse_pane_sessions(messy), panes(&[(4247, "kept")]), "only the readable line is kept");

    assert!(parse_pane_sessions("").is_empty(), "no output → no panes");
    assert!(parse_pane_sessions("\n\n").is_empty());

    // tmux の最後の行に改行が無くても読む。
    assert_eq!(parse_pane_sessions("5000 last"), panes(&[(5000, "last")]));
}

// ---------------------------------------------------------------------------
// 2. 親の表 + pane の表 → 行に session が付く(純関数)
// ---------------------------------------------------------------------------

/// 3. claude ← シェル(pane)← tmux のサーバー: pane のセッション名が付き、tty はそのまま。
#[test]
fn issue963_attach_sets_the_session_of_the_pane_up_the_parents() {
    let table = parents(&[(900, 800), (800, 700), (700, 1)]);
    let parent_of = |pid: i32| table.get(&pid).copied();
    let mut rows = vec![row("pid:900", Some(900), tmux(Some("ttys003")))];
    attach_tmux_sessions(&mut rows, &parent_of, &panes(&[(800, "coo"), (5555, "other")]));
    assert_eq!(rows[0].origin, tmux_with(Some("ttys003"), "coo"));
    assert_eq!(rows[0].origin.tty(), Some("ttys003"), "the tty stays");
    assert_eq!(rows[0].origin.place_kind(), PlaceKind::Tmux);
}

/// 4. 深い子孫(claude の下の下ではなく、pane の下に何段もある claude)でも当たる。pane の pid が claude 自身でも当たる。
#[test]
fn issue963_attach_finds_a_deep_descendant_and_the_pane_itself() {
    // 920(pane) ← 919 ← … ← 901 ← 900(claude)
    let mut pairs: Vec<(i32, i32)> = (900..920).map(|pid| (pid, pid + 1)).collect();
    pairs.push((920, 1000));
    pairs.push((1000, 1));
    let table = parents(&pairs);
    let parent_of = |pid: i32| table.get(&pid).copied();
    let mut rows = vec![row("pid:900", Some(900), tmux(Some("ttys010")))];
    attach_tmux_sessions(&mut rows, &parent_of, &panes(&[(920, "deep work")]));
    assert_eq!(rows[0].origin, tmux_with(Some("ttys010"), "deep work"), "20 steps up");

    // `tmux new -s solo claude`: the pane's process is claude itself.
    let table = parents(&[(3000, 2999), (2999, 1)]);
    let parent_of = |pid: i32| table.get(&pid).copied();
    let mut rows = vec![row("pid:3000", Some(3000), tmux(None))];
    attach_tmux_sessions(&mut rows, &parent_of, &panes(&[(3000, "solo")]));
    assert_eq!(rows[0].origin, tmux_with(None, "solo"));
}

/// 5. 入れ子: 近い方の pane が勝つ(最初に当たったもの)。
#[test]
fn issue963_attach_takes_the_nearest_pane() {
    let table = parents(&[(900, 800), (800, 700), (700, 600), (600, 500), (500, 1)]);
    let parent_of = |pid: i32| table.get(&pid).copied();
    let mut rows = vec![row("pid:900", Some(900), tmux(Some("ttys004")))];
    attach_tmux_sessions(&mut rows, &parent_of, &panes(&[(600, "outer"), (800, "inner")]));
    assert_eq!(rows[0].origin, tmux_with(Some("ttys004"), "inner"));
}

/// 6. 当たらない: session は None のまま(tty だけの今までの表示)。親の輪でも止まる。pid の無い行・空の表でも変わらない。
#[test]
fn issue963_attach_leaves_no_session_when_nothing_matches() {
    let table = parents(&[(900, 800), (800, 700), (700, 1)]);
    let parent_of = |pid: i32| table.get(&pid).copied();
    let mut rows = vec![
        row("pid:900", Some(900), tmux(Some("ttys003"))),
        row("session:x", None, tmux(None)),
    ];
    let before = rows.clone();
    attach_tmux_sessions(&mut rows, &parent_of, &panes(&[(4242, "elsewhere")]));
    assert_eq!(rows, before, "no pane up the parents → unchanged");
    attach_tmux_sessions(&mut rows, &parent_of, &HashMap::new());
    assert_eq!(rows, before, "no panes at all (tmux missing / no server) → unchanged");

    // A cycle in the parents (a broken table) ends.
    let cycle = parents(&[(900, 901), (901, 900)]);
    let parent_of = |pid: i32| cycle.get(&pid).copied();
    let mut rows = vec![row("pid:900", Some(900), tmux(Some("ttys003")))];
    attach_tmux_sessions(&mut rows, &parent_of, &panes(&[(4242, "elsewhere")]));
    assert_eq!(rows[0].origin, tmux(Some("ttys003")));

    // An unknown parent ends the walk.
    let parent_of = |_pid: i32| None;
    let mut rows = vec![row("pid:900", Some(900), tmux(Some("ttys003")))];
    attach_tmux_sessions(&mut rows, &parent_of, &panes(&[(800, "coo")]));
    assert_eq!(rows[0].origin, tmux(Some("ttys003")));
}

/// 7. tmux 以外の組の行(Vellis・App・Background・Other)は、先祖に pane があっても一切変えない。
#[test]
fn issue963_attach_touches_only_tmux_rows() {
    // Every row's pid has the pane 800 up its parents.
    let table = parents(&[(901, 800), (902, 800), (903, 800), (904, 800), (905, 800), (800, 700), (700, 1)]);
    let parent_of = |pid: i32| table.get(&pid).copied();
    let mut rows = vec![
        row(
            "terminal:1",
            Some(901),
            Origin::Vellis { session_id: 1, label: "main".into(), root_name: "work".into(), tab_title: "Terminal".into() },
        ),
        row("pid:902", Some(902), Origin::App { name: "iTerm".into(), tty: Some("ttys005".into()) }),
        row("pid:903", Some(903), Origin::Background { tty: None }),
        row("pid:904", Some(904), Origin::Other { tty: Some("ttys006".into()) }),
        row("pid:905", Some(905), tmux(Some("ttys007"))),
    ];
    let before = rows.clone();
    attach_tmux_sessions(&mut rows, &parent_of, &panes(&[(800, "coo")]));
    for key in ["terminal:1", "pid:902", "pid:903", "pid:904"] {
        assert_eq!(by_key(&rows, key), by_key(&before, key), "{key} is not a tmux row: unchanged");
    }
    assert_eq!(by_key(&rows, "pid:905").origin, tmux_with(Some("ttys007"), "coo"));
    assert_eq!(rows.len(), before.len());
    let keys: Vec<&str> = rows.iter().map(|r| r.key.as_str()).collect();
    let keys_before: Vec<&str> = before.iter().map(|r| r.key.as_str()).collect();
    assert_eq!(keys, keys_before, "the order of the rows stays");
}

/// 8. 名前は信頼しない入力: 制御文字と向きを変える見えない文字は除く。
#[test]
fn issue963_attach_cleans_the_session_name() {
    let table = parents(&[(900, 800), (800, 1)]);
    let parent_of = |pid: i32| table.get(&pid).copied();
    let mut rows = vec![row("pid:900", Some(900), tmux(None))];
    attach_tmux_sessions(&mut rows, &parent_of, &panes(&[(800, "ev\u{202E}il\u{7}\u{1b}name")]));
    assert_eq!(rows[0].origin, tmux_with(None, "evilname"));
}

/// 9. 名前の違う tmux の行も 1 つの `tmux` の組に入る(組の鍵に名前は入らない)。
#[test]
fn issue963_rows_of_different_sessions_stay_in_one_tmux_group() {
    let rows = vec![
        row("pid:1", Some(1001), tmux_with(Some("ttys001"), "coo")),
        row("pid:2", Some(1002), tmux_with(Some("ttys002"), "alis")),
        row("pid:3", Some(1003), tmux(Some("ttys003"))),
    ];
    let groups = group_by_place(rows);
    assert_eq!(groups.len(), 1);
    assert_eq!(groups[0].kind, PlaceKind::Tmux);
    assert_eq!(groups[0].title, "tmux");
    assert_eq!(groups[0].rows.len(), 3);
}

/// 10. JSON の形: session が分かる(Some)→ `{ place: 'tmux', tty, session: '<名前>' }`。分からない(None)→ `session` の鍵を出さない
/// (`{ place: 'tmux', tty }`=今までの形のまま・`null` も出さない)。`tty` は None でも今までどおり `null` で出す。
/// (None の形は既存の `ac94_14_snapshot_json_shape_matches_the_frontend_copy` が求める形と同じ。)
#[test]
fn issue963_tmux_origin_json_shape() {
    // Some → the key is there, with the name.
    assert_eq!(
        serde_json::to_value(tmux_with(Some("ttys003"), "coo")).unwrap(),
        serde_json::json!({ "place": "tmux", "tty": "ttys003", "session": "coo" })
    );
    assert_eq!(
        serde_json::to_value(tmux_with(None, "coo")).unwrap(),
        serde_json::json!({ "place": "tmux", "tty": null, "session": "coo" })
    );
    // None → no `session` key at all (not `null`): exactly the shape of before.
    let unnamed = serde_json::to_value(tmux(Some("ttys003"))).unwrap();
    assert_eq!(unnamed, serde_json::json!({ "place": "tmux", "tty": "ttys003" }));
    assert!(
        !unnamed.as_object().expect("an object").contains_key("session"),
        "session: None leaves the key out, it is not null: {unnamed}"
    );
    // Only `session` is left out: a missing tty is still `null`.
    let bare = serde_json::to_value(tmux(None)).unwrap();
    assert_eq!(bare, serde_json::json!({ "place": "tmux", "tty": null }));
    assert!(!bare.as_object().expect("an object").contains_key("session"), "{bare}");
    // The other places keep their shape (no `session`).
    assert_eq!(
        serde_json::to_value(Origin::Other { tty: Some("ttys006".into()) }).unwrap(),
        serde_json::json!({ "place": "other", "tty": "ttys006" })
    );
}

// ---------------------------------------------------------------------------
// 3. リモートの 1 回の出力(純関数)
// ---------------------------------------------------------------------------

/// 11. 印の名前。
#[test]
fn issue963_remote_tmux_marks() {
    assert_eq!(REMOTE_MARK_TMUX_BEGIN, "__VELLIS_TMUX_BEGIN__");
    assert_eq!(REMOTE_MARK_TMUX_END, "__VELLIS_TMUX_END__");
}

/// 12. 今までの形の出力 + tmux の節 → tmux の行に session が付く(tty は無いまま)。ほかの行・セッション・ps は今までどおり。
#[test]
fn issue963_remote_output_with_a_tmux_section_names_the_tmux_rows() {
    let base = fixture("remote-output-macos.txt");
    // 6600(claude)← 6500(-zsh = pane of "alis")← 6421(tmux)
    // 要件109 ステージ2: 節の行は REMOTE_PANES_FORMAT の形(実物の TAB)。
    let text = insert_before_end(
        &base,
        &tmux_section("6500\talis\t/home/someone\t\n7777\tother one\t/tmp\ta title\n7778\t__VELLIS_REMOTE_END__\t/tmp\tt"),
    );
    let read = parse_remote_output(&text).unwrap_or_else(|e| panic!("must parse: {e:?}"));
    assert_eq!(
        read.tmux_panes,
        panes(&[(6500, "alis"), (7777, "other one"), (7778, "__VELLIS_REMOTE_END__")]),
        "the section's lines: the pid and the session's name (要件109 ステージ2: split at the TABs)"
    );
    let plain = parse_remote_output(&base).unwrap();
    assert_eq!(read.sessions, plain.sessions, "the sessions are read as before");
    assert_eq!(read.ps, plain.ps, "no pane line leaks into ps");
    assert_eq!(read.home, plain.home);
    let split = split_remote_output(&text).unwrap();
    assert!(!split.ps.contains("alis\n7777") && !split.ps.contains(REMOTE_MARK_TMUX_BEGIN), "the section is not part of ps");

    let rows = remote_rows_with_sessions("mac-mini", &read);
    assert_eq!(by_pid(&rows, 6600).origin, tmux_with(None, "alis"));
    assert_eq!(by_pid(&rows, 6600).origin.tty(), None, "a remote row has no tty");
    assert_eq!(by_pid(&rows, 630).origin, Origin::Other { tty: None });
    assert_eq!(by_pid(&rows, 18700).origin, Origin::App { name: "Claude".into(), tty: None });
    assert_eq!(by_pid(&rows, 66150).origin, Origin::Background { tty: None });
    assert_eq!(rows.len(), 5, "the same rows as before");
}

/// 13. 節の無い出力(今までの形の見本 2 つ)→ 空の表・session なし。
#[test]
fn issue963_remote_output_without_the_section_has_no_session() {
    for name in ["remote-output-macos.txt", "remote-output-linux.txt"] {
        let read = parse_remote_output(&fixture(name)).unwrap_or_else(|e| panic!("{name} must parse: {e:?}"));
        assert!(read.tmux_panes.is_empty(), "{name}: no section → no panes");
        let rows = remote_rows_with_sessions("h", &read);
        for r in &rows {
            if let Origin::Tmux { session, .. } = &r.origin {
                assert_eq!(session, &None, "{name}: {} has no session", r.key);
            }
        }
        assert!(rows.iter().any(|r| matches!(r.origin, Origin::Tmux { .. })), "{name} has tmux rows");
    }
}

/// 14. 節の印が欠けても全体は読める(「読めない」にしない): その節は捨てて名前なし。節の外の pane らしい行は読まない。
#[test]
fn issue963_a_broken_tmux_section_does_not_make_the_run_unreadable() {
    let base = fixture("remote-output-macos.txt");
    let plain = parse_remote_output(&base).unwrap();
    let cases = [
        ("begin without end", format!("{REMOTE_MARK_TMUX_BEGIN}\n6500 alis\n")),
        ("end without begin", format!("6500 alis\n{REMOTE_MARK_TMUX_END}\n")),
        ("pane lines without marks", "6500 alis\n".to_string()),
    ];
    for (what, extra) in cases {
        let text = insert_before_end(&base, &extra);
        let read = parse_remote_output(&text).unwrap_or_else(|e| panic!("{what}: still readable, got {e:?}"));
        assert_eq!(read.sessions, plain.sessions, "{what}: the sessions are read");
        assert_eq!(read.ps, plain.ps, "{what}: ps is read");
        assert!(read.tmux_panes.is_empty(), "{what}: no names: {:?}", read.tmux_panes);
        let rows = remote_rows_with_sessions("mac-mini", &read);
        assert_eq!(by_pid(&rows, 6600).origin, tmux(None), "{what}: the tmux row shows as before");
    }

    // Unreadable lines inside a good section are dropped, the rest kept (要件109 ステージ2: the lines are by TABs).
    let text = insert_before_end(&base, &tmux_section("garbage\n\n6500\talis\t/home/someone\tt\nx1\ty\t/\tt"));
    let read = parse_remote_output(&text).unwrap();
    assert_eq!(read.tmux_panes, panes(&[(6500, "alis")]));
    // An empty section (tmux printed nothing: no server, no tmux).
    let text = insert_before_end(&base, &format!("{REMOTE_MARK_TMUX_BEGIN}\n{REMOTE_MARK_TMUX_END}\n"));
    let read = parse_remote_output(&text).unwrap();
    assert!(read.tmux_panes.is_empty());
    assert_eq!(read.sessions, plain.sessions);
}

// ---------------------------------------------------------------------------
// 4. REMOTE_COMMAND の走査と実行(sshd 無し)
// ---------------------------------------------------------------------------

/// 15. `REMOTE_COMMAND` は ps の節の後・終わりの印の前に、印で挟んだ `tmux -u list-panes -a -F '<REMOTE_PANES_FORMAT>'` を持つ
///     (要件109 ステージ2 で `'#{pane_pid} #{session_name}'` から改めた)。
///     tmux が無くても失敗にしない(標準エラーを捨てる)。既定のソケット(`-L` / `-S` を付けない)。
#[test]
fn issue963_remote_command_lists_tmux_panes_between_marks() {
    let cmd = REMOTE_COMMAND;
    let pos = |needle: &str| cmd.find(needle).unwrap_or_else(|| panic!("REMOTE_COMMAND has no {needle}"));
    let ps_end = pos(REMOTE_MARK_PS_END);
    let begin = pos(REMOTE_MARK_TMUX_BEGIN);
    let list = pos("list-panes");
    let end = pos(REMOTE_MARK_TMUX_END);
    let remote_end = pos(REMOTE_MARK_END);
    assert!(ps_end < begin && begin < list && list < end && end < remote_end, "PS_END < TMUX_BEGIN < list-panes < TMUX_END < REMOTE_END");
    assert_eq!(cmd.matches(REMOTE_MARK_TMUX_BEGIN).count(), 1);
    assert_eq!(cmd.matches(REMOTE_MARK_TMUX_END).count(), 1);

    let line = cmd.lines().find(|l| l.contains("list-panes")).unwrap();
    assert!(line.contains("tmux"), "{line}");
    assert!(line.contains(" -u"), "UTF-8 whatever the remote locale (#933): {line}");
    assert!(line.contains(" -a"), "every session's panes: {line}");
    assert!(line.contains(&format!("'{REMOTE_PANES_FORMAT}'")), "the format, quoted: {line}");
    assert!(line.contains("2>/dev/null"), "a missing tmux / no server says nothing: {line}");
    assert!(!line.contains(" -L") && !line.contains(" -S"), "the default server: {line}");
    assert!(!no_ws(line).contains("&&exit") && !no_ws(line).contains("||exit"), "a failing tmux does not end the command: {line}");
}

fn run_remote_command(home: &Path) -> String {
    let mut child = Command::new("/bin/sh")
        .arg("-c")
        .arg(REMOTE_COMMAND)
        .env_clear()
        .env("HOME", home)
        .env("ZDOTDIR", home)
        .env("SHELL", "/bin/sh")
        .env("PATH", "/usr/bin:/bin")
        .env("TERM", "dumb")
        // A real tmux, if one is found, looks for its server here (none): the default server is never reached.
        .env("TMUX_TMPDIR", home)
        .current_dir(home)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn /bin/sh");
    let mut stdout = child.stdout.take().unwrap();
    let reader = std::thread::spawn(move || {
        let mut buf = String::new();
        stdout.read_to_string(&mut buf).unwrap();
        buf
    });
    let deadline = Instant::now() + Duration::from_secs(30);
    loop {
        if child.try_wait().unwrap().is_some() {
            break;
        }
        assert!(Instant::now() < deadline, "the remote command must finish on its own");
        std::thread::sleep(Duration::from_millis(20));
    }
    reader.join().unwrap()
}

fn make_executable(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
}

/// 一時の HOME に偽の claude(見本の一覧を返す)を置く。
fn home_with_fake_claude() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    let bin = home.join(".local/bin");
    std::fs::create_dir_all(&bin).unwrap();
    let copy = home.join("agents.json");
    std::fs::write(&copy, fixture("remote-agents-linux.json")).unwrap();
    std::fs::write(
        bin.join("claude"),
        format!(
            "#!/bin/sh\nif [ \"$1\" = \"agents\" ] && [ \"$2\" = \"--json\" ]; then cat '{}'; exit 0; fi\nif [ \"$1\" = \"--version\" ]; then echo '2.1.337 (Claude Code)'; exit 0; fi\nexit 1\n",
            copy.display()
        ),
    )
    .unwrap();
    make_executable(&bin.join("claude"));
    dir
}

/// 探した PATH の中で、`$HOME/.local/bin` より前に本物の tmux があるか(あれば偽の tmux は使われない)。
fn real_tmux_before_local_bin(searched: &str, home: &Path) -> Option<PathBuf> {
    let local = home.join(".local/bin");
    for dir in searched.split(':').filter(|d| !d.is_empty()) {
        if Path::new(dir) == local {
            return None;
        }
        let candidate = Path::new(dir).join("tmux");
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

/// 16. 実機(sshd 無し): `REMOTE_COMMAND` を `/bin/sh -c` で動かす。
///     (a) `$HOME/.local/bin` の偽の tmux(claude と同じ PATH で探す)が答えた pane の表が `tmux_panes` に入り、`-u list-panes -a -F <書式>` で呼ばれる
///     (b) tmux が失敗する(サーバーが無い)→ 読める・名前なし (c) tmux が無い → 読める・名前なし
#[test]
fn issue963_the_remote_command_reads_tmux_panes_and_survives_without_tmux() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }

    // (a) a fake tmux that answers list-panes.
    let dir = home_with_fake_claude();
    let home = dir.path();
    let args_file = home.join("tmux-args.txt");
    std::fs::write(
        home.join(".local/bin/tmux"),
        format!(
            // 要件109 ステージ2: REMOTE_PANES_FORMAT の形(実物の TAB)で答える。
            "#!/bin/sh\nprintf '%s\\n' \"$@\" > '{}'\nfor a in \"$@\"; do\n  if [ \"$a\" = list-panes ]; then printf '4242\\tcoo pane\\t/w\\tt1\\n4243\\t二つ目\\t/w\\t\\n'; exit 0; fi\ndone\nexit 1\n",
            args_file.display()
        ),
    )
    .unwrap();
    make_executable(&home.join(".local/bin/tmux"));
    let stdout = run_remote_command(home);
    let read = parse_remote_output(&stdout).unwrap_or_else(|e| panic!("{e:?}\n--- stdout ---\n{stdout}"));
    let split = split_remote_output(&stdout).unwrap();
    match real_tmux_before_local_bin(&split.searched, home) {
        Some(real) => eprintln!("skipped (a): a real tmux comes first on the searched PATH: {}", real.display()),
        None => {
            assert_eq!(read.tmux_panes, panes(&[(4242, "coo pane"), (4243, "二つ目")]), "--- stdout ---\n{stdout}");
            let args: Vec<String> = std::fs::read_to_string(&args_file)
                .unwrap_or_else(|e| panic!("the fake tmux was not run ({e})\n--- stdout ---\n{stdout}"))
                .lines()
                .map(str::to_string)
                .collect();
            for want in ["-u", "list-panes", "-a", "-F", REMOTE_PANES_FORMAT] {
                assert!(args.iter().any(|a| a == want), "tmux got {want}: {args:?}");
            }
            assert!(!args.iter().any(|a| a == "-L" || a == "-S"), "the default server: {args:?}");
        }
    }
    assert!(!read.sessions.is_empty(), "the sessions are read too");

    // (b) a tmux that fails like a machine with no server.
    let dir = home_with_fake_claude();
    let home = dir.path();
    std::fs::write(
        home.join(".local/bin/tmux"),
        "#!/bin/sh\necho 'no server running on /tmp/tmux-1000/default' >&2\nexit 1\n",
    )
    .unwrap();
    make_executable(&home.join(".local/bin/tmux"));
    let stdout = run_remote_command(home);
    let read = parse_remote_output(&stdout).unwrap_or_else(|e| panic!("a failing tmux is not a failed run: {e:?}\n--- stdout ---\n{stdout}"));
    assert!(read.tmux_panes.is_empty(), "{:?}", read.tmux_panes);
    assert!(!read.sessions.is_empty());
    assert!(!stdout.contains("no server running"), "tmux's error is not in the output");

    // (c) no tmux on the host (only /usr/bin:/bin and $HOME/.local/bin; a real tmux elsewhere has no server under TMUX_TMPDIR).
    let dir = home_with_fake_claude();
    let stdout = run_remote_command(dir.path());
    let read = parse_remote_output(&stdout).unwrap_or_else(|e| panic!("no tmux is not a failed run: {e:?}\n--- stdout ---\n{stdout}"));
    assert!(read.tmux_panes.is_empty(), "{:?}", read.tmux_panes);
    assert!(!read.sessions.is_empty());
}

// ---------------------------------------------------------------------------
// 5. この Mac: 既定のソケットの tmux を `-u` で読み、行に付ける(走査)
// ---------------------------------------------------------------------------

/// 17. `TmuxClient::list_pane_sessions` は `list-panes -a -F PANE_SESSIONS_FORMAT` を `output`(`-u`・#933 の環境)で呼ぶ。
#[test]
fn issue963_list_pane_sessions_goes_through_the_u_flag_and_the_clean_env() {
    let tmux = code("tmux/mod.rs");
    let body = fn_body(&tmux, "list_pane_sessions");
    assert!(body.contains("self.output("), "through TmuxClient::output (-u, tmux_clean_env, no-server check): {body}");
    assert!(body.contains("\"list-panes\""), "{body}");
    assert!(body.contains("\"-a\""), "{body}");
    assert!(body.contains("PANE_SESSIONS_FORMAT"), "{body}");
    assert!(body.contains("parse_pane_sessions("), "{body}");
    let output = fn_body(&tmux, "output");
    assert!(output.contains("\"-u\""), "TmuxClient::output passes -u (#933)");
    assert!(output.contains("tmux_clean_env()"), "TmuxClient::output sets the clean environment with LANG (#933)");
}

/// 18. state.rs: 既定のソケットの `TmuxClient` で pane の表を読み、`snapshot` で `merge_rows` の後に `attach_tmux_sessions` を呼ぶ。
///     リモートの行にも `read.tmux_panes` で付ける。
#[test]
fn issue963_state_reads_the_default_server_and_attaches_sessions() {
    let state = code("agents/state.rs");
    assert!(state.contains(".list_pane_sessions("), "state.rs reads this Mac's tmux panes");
    assert!(!state.contains("\"-L\"") && !state.contains("\"-S\""), "never a socket of its own: the default server");
    let compact = no_ws(&state);
    let mut from = 0;
    while let Some(at) = compact[from..].find("TmuxClient::new(") {
        let open = from + at + "TmuxClient::new".len();
        let args = paren_args(&compact, open);
        assert!(args.ends_with(",None"), "TmuxClient::new({args}): the default socket (None)");
        from = open + 1;
    }

    let snapshot = fn_body(&state, "snapshot");
    let merged = snapshot.find("merge_rows(").expect("snapshot calls merge_rows");
    let attached = snapshot.find("attach_tmux_sessions(").expect("snapshot calls attach_tmux_sessions");
    assert!(merged < attached, "the names are put on the rows merge_rows made");

    let apply = fn_body(&state, "apply_remote_result");
    assert!(apply.contains("tmux_panes"), "a remote run's panes are used: {apply}");
    let remote = code("agents/remote.rs");
    assert!(
        apply.contains("attach_tmux_sessions(") || remote.contains("attach_tmux_sessions("),
        "the remote rows get their names with the same function"
    );
}

// ---------------------------------------------------------------------------
// 6. 実機: 試験用のソケットの tmux(既定のサーバーには触れない)
// ---------------------------------------------------------------------------

extern "C" {
    #[link_name = "getuid"]
    fn libc_getuid() -> u32;
}

fn tmux_path() -> Option<PathBuf> {
    TMUX_FALLBACK_PATHS.iter().map(PathBuf::from).find(|p| p.is_file())
}

/// 試験用のサーバー。Drop で kill-server と自分のソケットのファイルの削除(既定のソケット `default` には触れない)。
struct TestServer {
    client: TmuxClient,
    socket: String,
}

impl TestServer {
    fn new(path: PathBuf, name: &str) -> Self {
        let socket = format!("vl963-{}-{}", std::process::id(), name);
        let client = TmuxClient::new(path, Some(socket.clone()));
        Self { client, socket }
    }
}

impl Drop for TestServer {
    fn drop(&mut self) {
        let _ = self.client.kill_server();
        assert!(self.socket.starts_with("vl963-") && self.socket != "default");
        let uid = unsafe { libc_getuid() };
        let base = std::env::var_os("TMUX_TMPDIR").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/tmp"));
        let _ = std::fs::remove_file(base.join(format!("tmux-{uid}")).join(&self.socket));
        if let Ok(private) = Path::new("/private/tmp").join(format!("tmux-{uid}")).join(&self.socket).canonicalize() {
            let _ = std::fs::remove_file(private);
        }
    }
}

/// 19. 試験用のソケットの tmux: サーバーが無ければ空。セッションを 2 つ作ると、それぞれの pane の pid → セッション名(空白・日本語のまま)が返る。
#[test]
fn issue963_list_pane_sessions_on_a_private_tmux_server() {
    let Some(path) = tmux_path() else {
        eprintln!("skipped: no tmux at {TMUX_FALLBACK_PATHS:?}");
        return;
    };
    let empty = TestServer::new(path.clone(), "none");
    assert_eq!(empty.client.list_pane_sessions(), Ok(HashMap::new()), "no server → no panes, not an error");

    let server = TestServer::new(path, "two");
    let cwd = tempfile::tempdir().unwrap();
    let first = server.client.new_session("coo pane 日本", cwd.path()).expect("new-session 1");
    let second = server.client.new_session("second", cwd.path()).expect("new-session 2");
    let pane_pid = |id: &str| -> i32 {
        server.client.display(id, "#{pane_pid}").expect("pane_pid").trim().parse().expect("a pid")
    };
    let want = panes(&[(pane_pid(&first), "coo pane 日本"), (pane_pid(&second), "second")]);
    let got = server.client.list_pane_sessions().expect("list-panes");
    assert_eq!(got, want);
    let names: HashSet<&str> = got.values().map(String::as_str).collect();
    assert!(names.contains("coo pane 日本"), "-u keeps the non-ASCII name and the spaces");
}

// ---------------------------------------------------------------------------
// 7. reviewer の指摘の直し: リモートの tmux の見張り(P1)・節の行の上限(P2)・この Mac の読みの形(P3-1)
// ---------------------------------------------------------------------------

/// `REMOTE_COMMAND` の tmux の部分(始まりの印から終わりの印の手前まで)。
fn tmux_part_of_command() -> &'static str {
    let cmd: &'static str = REMOTE_COMMAND;
    let begin = cmd.find(REMOTE_MARK_TMUX_BEGIN).expect("REMOTE_COMMAND prints the tmux begin mark");
    let end = cmd.find(REMOTE_MARK_TMUX_END).expect("REMOTE_COMMAND prints the tmux end mark");
    assert!(begin < end, "the begin mark comes before the end mark");
    &cmd[begin..end]
}

fn is_ident_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
}

/// `name="${ENV:-N}"` の行があれば、その値を持つシェル変数の名前(無ければ、その式をじかに使っている)。
fn shell_var_holding(cmd: &str, default_expr: &str) -> Option<String> {
    cmd.lines().find_map(|line| {
        let (name, value) = line.trim().split_once('=')?;
        let is_name = !name.is_empty() && name.chars().all(is_ident_char);
        (is_name && value.trim_matches('"') == default_expr).then(|| name.to_string())
    })
}

/// `text` がシェル変数 `name` を読んでいる(`$name` か `${name…}`。`$name_more` は別の変数)。
fn uses_var(text: &str, name: &str) -> bool {
    for form in [format!("${name}"), format!("${{{name}")] {
        let mut from = 0;
        while let Some(rel) = text[from..].find(&form) {
            let after = from + rel + form.len();
            if !text[after..].chars().next().is_some_and(is_ident_char) {
                return true;
            }
            from = after;
        }
    }
    false
}

/// 空白を除いた `compact` の中に `prefix` + `n` があり、その後ろが数字でない(`512` を `5120` と取り違えない)。
fn has_exact_number(compact: &str, prefix: &str, n: usize) -> bool {
    let needle = format!("{prefix}{n}");
    let mut from = 0;
    while let Some(rel) = compact[from..].find(&needle) {
        let after = from + rel + needle.len();
        if !compact[after..].chars().next().is_some_and(|c| c.is_ascii_digit()) {
            return true;
        }
        from = after;
    }
    false
}

/// 偽の tmux を `<home>/.local/bin/tmux` に置き、ログインシェル(`/bin/sh -l`)が読む `$HOME/.profile` で `$HOME/.local/bin` を
/// PATH の先頭に置く。本物の tmux がどこにあっても、`REMOTE_COMMAND` が見つけるのは偽の方になる。
fn install_fake_tmux(home: &Path, script: &str) {
    let bin = home.join(".local/bin");
    std::fs::create_dir_all(&bin).unwrap();
    std::fs::write(bin.join("tmux"), script).unwrap();
    make_executable(&bin.join("tmux"));
    std::fs::write(home.join(".profile"), "PATH=\"$HOME/.local/bin:$PATH\"\nexport PATH\n").unwrap();
}

/// 1 回の実行の結果。`stdout` は EOF まで読めたときだけ(残ったプロセスがパイプを握っていると None)。`elapsed` は EOF までの時間。
struct ShRun {
    stdout: Option<String>,
    elapsed: Duration,
    finished_on_its_own: bool,
}

/// `run_remote_command` と同じ環境で `REMOTE_COMMAND` を 1 回動かすが、`deadline` を過ぎたら sh を止めて帰る
/// (acceptance_req94_remote_hardening.rs の AC-94-22 の 3 と同じ作り)。`extra_env` は見張りの秒数を変える口。
fn run_remote_command_within(home: &Path, extra_env: &[(&str, &str)], deadline: Duration) -> ShRun {
    let mut command = Command::new("/bin/sh");
    command
        .arg("-c")
        .arg(REMOTE_COMMAND)
        .env_clear()
        .env("HOME", home)
        .env("ZDOTDIR", home)
        .env("SHELL", "/bin/sh")
        .env("PATH", "/usr/bin:/bin")
        .env("TERM", "dumb")
        // A real tmux, if one is found, looks for its server here (none): the default server is never reached.
        .env("TMUX_TMPDIR", home)
        .current_dir(home)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    for (key, value) in extra_env {
        command.env(key, value);
    }
    let started = Instant::now();
    let mut child = command.spawn().expect("spawn /bin/sh");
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
        let _ = child.wait();
    }
    let remaining = deadline.saturating_sub(started.elapsed()).max(Duration::from_secs(3));
    let stdout = rx.recv_timeout(remaining).ok();
    ShRun { stdout, elapsed: started.elapsed(), finished_on_its_own }
}

/// `kill -0`: その pid のプロセスがまだいる(ゾンビを含む)。
fn alive(pid: i32) -> bool {
    unsafe { libc::kill(pid, 0) == 0 }
}

/// `grace` の間に消えたら true。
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

/// テストが立てた偽のプロセスの後始末(残っていたときだけ)。
fn kill_hard(pid: i32) {
    unsafe {
        libc::kill(pid, libc::SIGKILL);
    }
}

fn read_pid_file(path: &Path) -> Option<i32> {
    std::fs::read_to_string(path).ok()?.trim().parse().ok()
}

/// 出力の `__VELLIS_SEARCHED__` の行(探した PATH)。打ち切られた実行の出力でも読める。
fn searched_of(stdout: &str) -> Option<&str> {
    stdout.lines().find_map(|line| line.strip_prefix(REMOTE_MARK_SEARCHED)).map(str::trim)
}

/// 偽の tmux が使われない並び(本物の tmux が `$HOME/.local/bin` より前)なら、その本物の場所。
fn real_tmux_wins(stdout: &str, home: &Path) -> Option<PathBuf> {
    searched_of(stdout).and_then(|searched| real_tmux_before_local_bin(searched, home))
}

/// 出力の中の tmux の節の行(印の行は含まない)。印が 2 つそろっていなければ None。
fn tmux_lines_of_output(stdout: &str) -> Option<Vec<&str>> {
    let lines: Vec<&str> = stdout.lines().collect();
    let begin = lines.iter().position(|line| *line == REMOTE_MARK_TMUX_BEGIN)?;
    let end = begin + 1 + lines[begin + 1..].iter().position(|line| *line == REMOTE_MARK_TMUX_END)?;
    Some(lines[begin + 1..end].to_vec())
}

/// 20. (P1) 定数: tmux の見張りは 2 秒。claude の見張り(12 秒)と足しても実行の上限(15 秒)より短い。環境変数の名前は claude のものと別で、
///     claude の名前を含まない(既存の AC-94-22 が `VELLIS_WATCHDOG_SECS` を 1 回だけと数えている)。
#[test]
fn issue963_the_tmux_watchdog_is_a_constant_that_fits_inside_the_run_timeout() {
    assert_eq!(REMOTE_TMUX_WATCHDOG_SECS, 2, "2 s: a tmux server that does not answer is given up quickly");
    assert!(
        REMOTE_WATCHDOG_SECS + REMOTE_TMUX_WATCHDOG_SECS < REMOTE_RUN_TIMEOUT.as_secs(),
        "claude's watchdog ({REMOTE_WATCHDOG_SECS} s) and then tmux's ({REMOTE_TMUX_WATCHDOG_SECS} s) both end before the run is cut ({} s)",
        REMOTE_RUN_TIMEOUT.as_secs()
    );
    assert_eq!(REMOTE_TMUX_WATCHDOG_ENV, "VELLIS_TMUX_WATCHDOG_SECS");
    assert_ne!(REMOTE_TMUX_WATCHDOG_ENV, REMOTE_WATCHDOG_ENV, "not claude's variable");
    assert!(
        !REMOTE_TMUX_WATCHDOG_ENV.contains(REMOTE_WATCHDOG_ENV),
        "the name does not hold claude's name either: AC-94-22 counts `{REMOTE_WATCHDOG_ENV}` once in the command"
    );
}

/// 21. (P1) 走査: `list-panes` の呼び出しは見張りで包まれている(tmux の部分に、上限だけ眠る `sleep` と `kill`)。上限は
///     `${VELLIS_TMUX_WATCHDOG_SECS:-2}`(定数と同じ数字)で 1 回だけ読む。claude の見張りの変数(環境変数も、それを持つシェル変数も)は tmux の部分で使わない。
#[test]
fn issue963_remote_command_wraps_list_panes_in_a_watchdog_of_its_own() {
    let cmd: &'static str = REMOTE_COMMAND;
    assert!(cmd.is_ascii(), "plain sh");
    let tmux_default = format!("${{{REMOTE_TMUX_WATCHDOG_ENV}:-{REMOTE_TMUX_WATCHDOG_SECS}}}");
    let claude_default = format!("${{{REMOTE_WATCHDOG_ENV}:-{REMOTE_WATCHDOG_SECS}}}");
    assert_eq!(
        cmd.matches(&tmux_default).count(),
        1,
        "the command reads `{tmux_default}` once: the constant's digits are the default, the env var only lets a test change it"
    );
    assert_eq!(cmd.matches(REMOTE_TMUX_WATCHDOG_ENV).count(), 1, "the env var is read once (then held in a variable)");
    assert_eq!(cmd.matches(&claude_default).count(), 1, "claude's watchdog is as before");
    assert_eq!(cmd.matches(REMOTE_WATCHDOG_ENV).count(), 1, "claude's env var is still read once, for claude only (AC-94-22)");

    let part = tmux_part_of_command();
    assert!(part.contains("list-panes"), "tmux is asked between the marks:\n{part}");
    let sleeps: Vec<&str> = part.lines().filter(|line| line.contains("sleep")).collect();
    assert!(!sleeps.is_empty(), "the tmux part has a watchdog of its own (a sleep of the limit):\n{part}");
    let tmux_var = shell_var_holding(cmd, &tmux_default);
    match &tmux_var {
        Some(var) => assert!(sleeps.iter().any(|line| uses_var(line, var)), "the watchdog sleeps `${var}` (= {tmux_default}):\n{part}"),
        None => assert!(sleeps.iter().any(|line| line.contains(&tmux_default)), "the watchdog sleeps {tmux_default}:\n{part}"),
    }
    assert!(part.contains("kill"), "past the limit tmux gets a signal:\n{part}");

    // Claude's limit (12 s) is not tmux's: neither its env var nor the shell variable that holds it is read in the tmux part.
    assert!(!part.contains(REMOTE_WATCHDOG_ENV), "the tmux part does not read {REMOTE_WATCHDOG_ENV}:\n{part}");
    if let Some(claude_var) = shell_var_holding(cmd, &claude_default) {
        assert!(!uses_var(part, &claude_var), "the tmux part does not use claude's `${claude_var}`:\n{part}");
        assert_ne!(tmux_var.as_deref(), Some(claude_var.as_str()), "two variables, two names");
    }
}

/// 22. (P1) 実機(sshd 無し): 答えない tmux(1 行だけ出して 40 秒眠る偽の tmux)を、見張りの既定(2 秒・環境変数なし)が止める。
///     (a) コマンドが自分で終わり、stdout の EOF が実行の上限(15 秒)より前に来る (b) 偽の tmux が残らない
///     (c) `TimedOut` にしない: 出力は読め、セッションは今までどおり (d) 節は空(印は 2 つとも出る・途中まで出た行も出さない)
#[test]
fn issue963_a_tmux_that_does_not_answer_is_cut_and_the_run_still_reads() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }
    let dir = home_with_fake_claude();
    let home = dir.path();
    let pid_file = home.join("tmux.pid");
    // One process, like the real client waiting for its server: it prints a line, then execs into `sleep` (same pid).
    install_fake_tmux(
        home,
        &format!("#!/bin/sh\necho $$ > '{}'\nprintf '4242 half told\\n'\nexec sleep 40\n", pid_file.display()),
    );
    let deadline = REMOTE_RUN_TIMEOUT + Duration::from_secs(5);
    let run = run_remote_command_within(home, &[], deadline);
    let Some(tmux_pid) = read_pid_file(&pid_file) else {
        let stdout = run.stdout.as_deref().unwrap_or_default();
        match real_tmux_wins(stdout, home) {
            Some(real) => {
                eprintln!("skipped: a real tmux comes first on the searched PATH: {}", real.display());
                return;
            }
            None => panic!("the fake tmux was not run\n--- stdout ---\n{stdout}"),
        }
    };

    let mut problems: Vec<String> = Vec::new();
    if !run.finished_on_its_own {
        problems.push(format!(
            "the command did not finish on its own within {} s (the fake tmux sleeps 40 s; its watchdog is {REMOTE_TMUX_WATCHDOG_SECS} s)",
            deadline.as_secs()
        ));
    }
    if run.elapsed >= REMOTE_RUN_TIMEOUT {
        problems.push(format!(
            "stdout's EOF took {:?}: on a real host the run is cut at {} s and reads as TimedOut",
            run.elapsed,
            REMOTE_RUN_TIMEOUT.as_secs()
        ));
    }
    if !gone_within(tmux_pid, Duration::from_secs(3)) {
        problems.push(format!("the fake tmux (pid {tmux_pid}) is still alive after the run: the watchdog must send it TERM"));
        kill_hard(tmux_pid);
    }
    match &run.stdout {
        None => problems.push("no stdout (EOF never came: something still holds the pipe)".into()),
        Some(stdout) => {
            if stdout.contains(REMOTE_MARK_TIMED_OUT) {
                problems.push(format!("a tmux that timed out must not print {REMOTE_MARK_TIMED_OUT} (that mark is claude's)"));
            }
            match parse_remote_output(stdout) {
                Ok(read) => {
                    if read.sessions.is_empty() {
                        problems.push("the sessions must still be read".into());
                    }
                    if !read.tmux_panes.is_empty() {
                        problems.push(format!("a cut tmux gives no names, got {:?}", read.tmux_panes));
                    }
                }
                Err(e) => problems.push(format!("a tmux that timed out is not a failed run: {e:?}")),
            }
            match tmux_lines_of_output(stdout) {
                None => problems.push("both tmux marks must still be printed, in order".into()),
                Some(lines) => {
                    if lines.iter().any(|line| !line.trim().is_empty()) {
                        problems.push(format!("the section of a cut tmux is empty (what it printed before the cut is dropped), got {lines:?}"));
                    }
                }
            }
            if !problems.is_empty() {
                problems.push(format!("--- stdout ---\n{stdout}"));
            }
        }
    }
    assert!(problems.is_empty(), "{}", problems.join("\n"));
}

/// 23. (P1) 普通の実行は見張りを待たない: すぐ答える tmux・上限を 8 秒に延ばす(環境変数)→ 8 秒よりずっと前に stdout の EOF が来て
///     (見張りの `sleep` がパイプを握って残らない)、pane の表が読め、`TimedOut` でもない。
#[test]
fn issue963_a_tmux_that_answers_does_not_wait_for_its_watchdog() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }
    let dir = home_with_fake_claude();
    let home = dir.path();
    install_fake_tmux(
        home,
        // 要件109 ステージ2: REMOTE_PANES_FORMAT の形(実物の TAB)で答える。
        "#!/bin/sh\nfor a in \"$@\"; do\n  if [ \"$a\" = list-panes ]; then printf '4242\\tcoo pane\\t/w\\tt\\n4243\\ttwo\\t/w\\tt\\n'; exit 0; fi\ndone\nexit 1\n",
    );
    let run = run_remote_command_within(home, &[(REMOTE_TMUX_WATCHDOG_ENV, "8")], Duration::from_secs(25));
    assert!(run.finished_on_its_own, "a normal run finishes");
    assert!(
        run.elapsed < Duration::from_secs(6),
        "stdout's EOF came after {:?}: the watchdog's own sleep must not hold the pipe for 8 s",
        run.elapsed
    );
    let stdout = run.stdout.expect("stdout (EOF)");
    let read = parse_remote_output(&stdout).unwrap_or_else(|e| panic!("a normal run reads: {e:?}\n--- stdout ---\n{stdout}"));
    assert!(!stdout.contains(REMOTE_MARK_TIMED_OUT), "nothing was cut\n--- stdout ---\n{stdout}");
    assert!(!read.sessions.is_empty(), "the sessions are read");
    match real_tmux_wins(&stdout, home) {
        Some(real) => eprintln!("skipped the pane table: a real tmux comes first on the searched PATH: {}", real.display()),
        None => assert_eq!(read.tmux_panes, panes(&[(4242, "coo pane"), (4243, "two")]), "--- stdout ---\n{stdout}"),
    }
}

/// 24. (P1) claude が見張りに打ち切られた実行では tmux を呼ばない(その実行は `TimedOut`。tmux の分の時間を足さない)。
#[test]
fn issue963_tmux_is_not_asked_when_claude_was_cut() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    let bin = home.join(".local/bin");
    std::fs::create_dir_all(&bin).unwrap();
    let claude_pid_file = home.join("claude.pid");
    std::fs::write(
        bin.join("claude"),
        format!(
            "#!/bin/sh\nif [ \"$1\" = \"agents\" ] && [ \"$2\" = \"--json\" ]; then\n  echo $$ > '{}'\n  exec sleep 40\nfi\nif [ \"$1\" = \"--version\" ]; then echo '2.1.337 (Claude Code)'; exit 0; fi\nexit 1\n",
            claude_pid_file.display()
        ),
    )
    .unwrap();
    make_executable(&bin.join("claude"));
    let called = home.join("tmux-called");
    install_fake_tmux(home, &format!("#!/bin/sh\necho called >> '{}'\nprintf '4242 coo\\n'\nexit 0\n", called.display()));

    // Claude's watchdog shortened to 2 s (AC-94-22's own env var); tmux's is left at its default.
    let run = run_remote_command_within(home, &[(REMOTE_WATCHDOG_ENV, "2")], Duration::from_secs(20));
    let claude_pid = read_pid_file(&claude_pid_file);
    if let Some(pid) = claude_pid {
        if !gone_within(pid, Duration::from_secs(3)) {
            kill_hard(pid);
        }
    }
    assert!(claude_pid.is_some(), "the fake claude was run");
    assert!(run.finished_on_its_own, "the command finishes on its own after claude's watchdog");
    let stdout = run.stdout.expect("stdout (EOF)");
    if let Some(real) = real_tmux_wins(&stdout, home) {
        eprintln!("skipped: a real tmux comes first on the searched PATH: {}", real.display());
        return;
    }
    assert_eq!(
        parse_remote_output(&stdout).map(|_| ()),
        Err(RemoteFailure::TimedOut),
        "claude was cut: the run reads as TimedOut\n--- stdout ---\n{stdout}"
    );
    assert!(!called.exists(), "tmux must not be run in a run whose claude was cut\n--- stdout ---\n{stdout}");
}

/// 25. (P2) 定数と走査(AC-94-24 の 5 と同じ形): tmux の節の 1 行は 512 バイトまで・1024 行まで。`REMOTE_COMMAND` の tmux の部分は、
///     その数字の `cut -b 1-512` と `head -n 1024` にパイプで渡す。
#[test]
fn issue963_tmux_lines_are_cut_and_capped_on_the_remote_by_constants() {
    assert_eq!(REMOTE_TMUX_MAX_LINE_BYTES, 512, "the same cut as a ps line");
    assert_eq!(REMOTE_TMUX_MAX_LINES, 1024);
    assert!(
        REMOTE_TMUX_MAX_LINE_BYTES * REMOTE_TMUX_MAX_LINES < REMOTE_OUTPUT_MAX_BYTES,
        "the longest section alone stays under the 1 MiB of one run"
    );
    let part = tmux_part_of_command();
    let compact = no_ws(part);
    assert!(
        has_exact_number(&compact, "|cut-b1-", REMOTE_TMUX_MAX_LINE_BYTES),
        "the tmux lines are piped into `cut -b 1-{REMOTE_TMUX_MAX_LINE_BYTES}`:\n{part}"
    );
    assert!(
        has_exact_number(&compact, "|head-n", REMOTE_TMUX_MAX_LINES),
        "the tmux lines are piped into `head -n {REMOTE_TMUX_MAX_LINES}`:\n{part}"
    );
}

/// 26. (P2) 実機(sshd 無し): 3000 バイトの名前の行 1 つを先頭に、全部で 3000 行を答える偽の tmux → 節の行はどれも 512 バイト以下で、
///     先頭から 1024 行ちょうど。切った行の pid と名前の頭は残る。ほかの出力(セッション)は今までどおり読める。
#[test]
fn issue963_the_remote_command_cuts_and_caps_what_tmux_prints() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }
    let dir = home_with_fake_claude();
    let home = dir.path();
    let total = 3000usize;
    assert!(total > REMOTE_TMUX_MAX_LINES, "the fake prints more lines than the cap");
    // 要件109 ステージ2: 行は REMOTE_PANES_FORMAT の形(`<pid>\t<名前>…`)。ここでは pid と名前だけ(フォルダとタイトルは cut で切れた形)。
    let mut answer = format!("4242\t{}\n", "x".repeat(3000));
    for n in 2..=total {
        answer.push_str(&format!("{}\ts{n}\n", 10_000 + n));
    }
    let answer_file = home.join("panes.txt");
    std::fs::write(&answer_file, &answer).unwrap();
    install_fake_tmux(
        home,
        &format!(
            "#!/bin/sh\nfor a in \"$@\"; do\n  if [ \"$a\" = list-panes ]; then cat '{}'; exit 0; fi\ndone\nexit 1\n",
            answer_file.display()
        ),
    );
    let run = run_remote_command_within(home, &[], Duration::from_secs(30));
    assert!(run.finished_on_its_own, "the remote command must finish on its own");
    let stdout = run.stdout.expect("stdout (EOF)");
    if let Some(real) = real_tmux_wins(&stdout, home) {
        eprintln!("skipped: a real tmux comes first on the searched PATH: {}", real.display());
        return;
    }
    let lines = tmux_lines_of_output(&stdout).unwrap_or_else(|| panic!("both tmux marks are printed\n--- stdout ---\n{stdout}"));
    let longest = lines.iter().map(|line| line.len()).max().unwrap_or(0);
    assert!(longest <= REMOTE_TMUX_MAX_LINE_BYTES, "a tmux line of {longest} bytes came through; the limit is {REMOTE_TMUX_MAX_LINE_BYTES}");
    assert_eq!(lines.len(), REMOTE_TMUX_MAX_LINES, "the fake printed {total} lines; the first {REMOTE_TMUX_MAX_LINES} come through");
    let head = "4242\t";
    assert_eq!(
        lines[0],
        format!("{head}{}", "x".repeat(REMOTE_TMUX_MAX_LINE_BYTES - head.len())),
        "the long line is cut at {REMOTE_TMUX_MAX_LINE_BYTES} bytes; its pid and the start of the name stay"
    );
    assert_eq!(lines[1], "10002\ts2", "the lines come in tmux's order");
    assert_eq!(
        lines[REMOTE_TMUX_MAX_LINES - 1],
        format!("{}\ts{}", 10_000 + REMOTE_TMUX_MAX_LINES, REMOTE_TMUX_MAX_LINES),
        "the last line kept is tmux's line {REMOTE_TMUX_MAX_LINES}"
    );

    let read = parse_remote_output(&stdout).unwrap_or_else(|e| panic!("{e:?}\n--- stdout ---\n{stdout}"));
    assert_eq!(read.tmux_panes.len(), REMOTE_TMUX_MAX_LINES);
    assert_eq!(
        read.tmux_panes.get(&4242).map(String::len),
        Some(REMOTE_TMUX_MAX_LINE_BYTES - head.len()),
        "the cut line still reads as pid + name"
    );
    let last_kept = (10_000 + REMOTE_TMUX_MAX_LINES) as i32;
    assert!(read.tmux_panes.contains_key(&last_kept), "line {REMOTE_TMUX_MAX_LINES} is kept");
    assert!(!read.tmux_panes.contains_key(&(last_kept + 1)), "line {} is dropped", REMOTE_TMUX_MAX_LINES + 1);
    assert!(!read.sessions.is_empty(), "the rest of the output is read as before");
}

/// `open` の位置の `{` から釣り合う `}` まで。
fn braces_from(code: &str, open: usize) -> String {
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
    panic!("unbalanced braces");
}

/// state.rs の関数 1 つ: 名前・スレッドに渡すクロージャ(`spawn(` の引数)の外・その中・本体の全部。
struct FnParts {
    name: String,
    outside: String,
    inside: String,
    body: String,
}

/// ソースの中の関数(メソッドも)。総称の引数(`fn f<R: Runtime>(…)`)があってもよい。本体の無い宣言は飛ばす。
fn functions(code: &str) -> Vec<FnParts> {
    let mut out = Vec::new();
    let mut from = 0;
    while let Some(rel) = code[from..].find("fn ") {
        let at = from + rel;
        from = at + "fn ".len();
        if code[..at].chars().next_back().is_some_and(is_ident_char) {
            continue;
        }
        let name: String = code[from..].chars().take_while(|c| is_ident_char(*c)).collect();
        if name.is_empty() {
            continue;
        }
        let Some(open) = code[from..].find('{').map(|i| from + i) else {
            continue;
        };
        if code[from..open].contains(';') {
            continue;
        }
        let body = braces_from(code, open);
        let (outside, inside) = split_at_spawns(&body);
        out.push(FnParts { name, outside, inside, body });
    }
    out
}

/// `text` が関数 `name` を呼んでいる(`name(`。`other_name(` は別の関数)。
fn calls(text: &str, name: &str) -> bool {
    let needle = format!("{name}(");
    let mut from = 0;
    while let Some(rel) = text[from..].find(&needle) {
        let at = from + rel;
        if !text[..at].chars().next_back().is_some_and(is_ident_char) {
            return true;
        }
        from = at + needle.len();
    }
    false
}

/// 本体を、スレッドに渡すクロージャ(`spawn(` の引数)の外と中に分ける。
fn split_at_spawns(body: &str) -> (String, String) {
    let (mut outside, mut inside) = (String::new(), String::new());
    let mut from = 0;
    while let Some(rel) = body[from..].find("spawn(") {
        let open = from + rel + "spawn".len();
        let args = paren_args(body, open);
        outside.push_str(&body[from..=open]);
        inside.push_str(&args);
        inside.push('\n');
        from = open + 1 + args.len();
    }
    outside.push_str(&body[from..]);
    (outside, inside)
}

/// `const X: Duration = Duration::from_millis(N);` / `from_secs(N)` の行 → その長さ。
fn duration_of(declaration: &str) -> Option<Duration> {
    let makers: [(&str, fn(u64) -> Duration); 2] = [("from_millis(", Duration::from_millis), ("from_secs(", Duration::from_secs)];
    for (unit, make) in makers {
        if let Some(at) = declaration.find(unit) {
            let digits: String = declaration[at + unit.len()..]
                .chars()
                .take_while(|c| c.is_ascii_digit() || *c == '_')
                .filter(|c| *c != '_')
                .collect();
            return digits.parse().ok().map(make);
        }
    }
    None
}

/// 27. (P3-1) state.rs(この Mac の読み)の形: `.list_pane_sessions(` は別スレッド(`thread::spawn` か `thread::Builder`)に渡すクロージャの
///     中だけで呼ばれ、`poll_loop` がそのスレッドを起こす(一覧のスレッドも、ロックを持つ `snapshot` も、tmux を待たない)。
///     二重に走らない印 `tmux_in_flight`(見てから立て、スレッドが読み終わりに下ろす)。ポーラーが待つのは `TMUX_READ_WAIT` まで(一覧の間隔より短い)。
#[test]
fn issue963_state_reads_tmux_on_a_thread_of_its_own_one_at_a_time_and_waits_a_bounded_time() {
    const CALL: &str = ".list_pane_sessions(";
    let state = code("agents/state.rs");
    let fns = functions(&state);
    assert!(state.contains(CALL), "state.rs reads this Mac's tmux panes");

    // The functions that wait for tmux when called: they call it outside a thread's closure, or call one that does.
    let mut blocking: Vec<&str> = Vec::new();
    loop {
        let before = blocking.len();
        for f in &fns {
            if !blocking.contains(&f.name.as_str()) && (f.outside.contains(CALL) || blocking.iter().any(|b| calls(&f.outside, b))) {
                blocking.push(&f.name);
            }
        }
        if blocking.len() == before {
            break;
        }
    }
    for name in ["poll_loop", "snapshot"] {
        assert!(fns.iter().any(|f| f.name == name), "state.rs has `fn {name}`");
    }
    for name in ["poll_loop", "snapshot", "publish"] {
        assert!(!blocking.contains(&name), "`{name}` must not wait for tmux itself (the functions that do: {blocking:?})");
    }

    // The read runs in a closure handed to a thread (thread::spawn or thread::Builder), and poll_loop starts it.
    let starters: Vec<&FnParts> = fns
        .iter()
        .filter(|f| f.body.contains("thread::") && (f.inside.contains(CALL) || blocking.iter().any(|b| calls(&f.inside, b))))
        .collect();
    let starter_names: Vec<&str> = starters.iter().map(|f| f.name.as_str()).collect();
    assert!(!starters.is_empty(), "list_pane_sessions is called from a thread of its own (thread::spawn / thread::Builder)");
    let poll_loop: String = fns.iter().filter(|f| f.name == "poll_loop").map(|f| f.body.as_str()).collect::<Vec<_>>().join("\n");
    let starter = starters
        .iter()
        .find(|f| f.name == "poll_loop" || calls(&poll_loop, &f.name))
        .unwrap_or_else(|| panic!("poll_loop starts the read (the functions that read on a thread: {starter_names:?})"));

    // Never two reads at once: the mark is looked at, then set before the thread starts, and the thread clears it when the read ends.
    assert!(no_ws(&state).contains("tmux_in_flight:bool"), "the mark `tmux_in_flight` is a field of the state");
    let compact = no_ws(&starter.body);
    let set = compact.find("tmux_in_flight=true").unwrap_or_else(|| panic!("`{}` sets tmux_in_flight", starter.name));
    let first = compact.find("tmux_in_flight").expect("the mark is named");
    assert!(first < set, "`{}` looks at the mark before setting it (a read still running → no second one)", starter.name);
    let spawn_at = compact.find("spawn(").expect("the starter spawns");
    assert!(set < spawn_at, "the mark is set before the thread starts");
    assert!(no_ws(&starter.inside).contains("tmux_in_flight=false"), "the thread clears the mark when its read ends");
    if starter.body.contains("Builder") {
        assert!(
            no_ws(&starter.outside).contains("tmux_in_flight=false"),
            "a thread that could not start clears the mark too (or no read would ever run again)"
        );
    }

    // The poller waits for the read no longer than TMUX_READ_WAIT, which is shorter than the interval of the list.
    let declaration = state
        .lines()
        .find(|line| line.contains("const TMUX_READ_WAIT"))
        .expect("state.rs has the constant TMUX_READ_WAIT");
    assert!(declaration.contains("Duration"), "{declaration}");
    let wait = duration_of(declaration).unwrap_or_else(|| panic!("TMUX_READ_WAIT is a Duration::from_millis / from_secs: {declaration}"));
    assert!(
        wait > Duration::ZERO && wait < POLL_INTERVAL_SHOWN,
        "TMUX_READ_WAIT ({wait:?}) is shorter than the list's interval ({POLL_INTERVAL_SHOWN:?})"
    );
    assert!(poll_loop.contains("TMUX_READ_WAIT"), "poll_loop waits for the read at most TMUX_READ_WAIT");
    let poll_compact = no_ws(&poll_loop);
    assert!(!poll_compact.contains(".recv()") && !poll_compact.contains(".join()"), "poll_loop never waits for a thread without a limit");
}

// ---------------------------------------------------------------------------
// 8. reviewer の 2 回目の指摘の直し: サーバーが握ったままの出力(中継・子孫をたどって止める・`3>&-`)
// ---------------------------------------------------------------------------

/// 偽のスクリプトが pid を書いたファイル。テストがどう終わっても、そのプロセスが残っていれば止める。
struct KillPidFilesOnDrop(Vec<PathBuf>);

impl Drop for KillPidFilesOnDrop {
    fn drop(&mut self) {
        for file in &self.0 {
            if let Some(pid) = read_pid_file(file) {
                if pid > 1 && alive(pid) {
                    kill_hard(pid);
                }
            }
        }
    }
}

/// 偽の tmux(か、本物に替わる包み)が書いた pid。書かれていなければ使われていない: 本物の tmux が PATH の先にあるなら飛ばし(None)、
/// そうでなければ失敗。
fn tmux_pid_or_skip(run: &ShRun, pid_file: &Path, home: &Path) -> Option<i32> {
    if let Some(pid) = read_pid_file(pid_file) {
        return Some(pid);
    }
    let stdout = run.stdout.as_deref().unwrap_or_default();
    match real_tmux_wins(stdout, home) {
        Some(real) => {
            eprintln!("skipped: a real tmux comes first on the searched PATH: {}", real.display());
            None
        }
        None => panic!("the tmux in $HOME/.local/bin was not run\n--- stdout ---\n{stdout}"),
    }
}

/// 答えない tmux を見張りが切った実行に求めること(満たさない点の一覧を返す):
/// (a) コマンドが自分で終わり、stdout の EOF が実行の上限(15 秒)より前に来る (b) tmux のクライアントが残らない
/// (c) `TimedOut` にせず、セッションは読める (d) `tmux_panes` は空・印は 2 つとも出て節は空
fn problems_of_a_cut_tmux_run(run: &ShRun, deadline: Duration, tmux_pid: i32) -> Vec<String> {
    let mut problems: Vec<String> = Vec::new();
    if !run.finished_on_its_own {
        problems.push(format!(
            "the command did not finish on its own within {} s (tmux does not answer; its watchdog is {REMOTE_TMUX_WATCHDOG_SECS} s)",
            deadline.as_secs()
        ));
    }
    if run.elapsed >= REMOTE_RUN_TIMEOUT {
        problems.push(format!(
            "stdout's EOF took {:?}: on a real host the run is cut at {} s and reads as TimedOut",
            run.elapsed,
            REMOTE_RUN_TIMEOUT.as_secs()
        ));
    }
    if !gone_within(tmux_pid, Duration::from_secs(3)) {
        problems.push(format!("the tmux client (pid {tmux_pid}) is still alive after the run: the watchdog must send it TERM"));
        kill_hard(tmux_pid);
    }
    match &run.stdout {
        None => problems.push("no stdout (EOF never came: something still holds the command's own stdout)".into()),
        Some(stdout) => {
            if stdout.contains(REMOTE_MARK_TIMED_OUT) {
                problems.push(format!("a tmux that timed out must not print {REMOTE_MARK_TIMED_OUT} (that mark is claude's)"));
            }
            match parse_remote_output(stdout) {
                Ok(read) => {
                    if read.sessions.is_empty() {
                        problems.push("the sessions must still be read".into());
                    }
                    if !read.tmux_panes.is_empty() {
                        problems.push(format!("a cut tmux gives no names, got {:?}", read.tmux_panes));
                    }
                }
                Err(e) => problems.push(format!("a tmux that timed out is not a failed run: {e:?}")),
            }
            match tmux_lines_of_output(stdout) {
                None => problems.push("both tmux marks must still be printed, in order".into()),
                Some(lines) => {
                    if lines.iter().any(|line| !line.trim().is_empty()) {
                        problems.push(format!("the section of a cut tmux is empty, got {lines:?}"));
                    }
                }
            }
            if !problems.is_empty() {
                problems.push(format!("--- stdout ---\n{stdout}"));
            }
        }
    }
    problems
}

/// 28. (P1・2 回目) 実機(sshd 無し): 本物の tmux のクライアントは stdout をサーバーに渡すので、サーバーが答えない間はクライアントを止めても
///     出力のパイプが閉じない。それを写した偽の tmux(子孫でないプロセス `( sleep 40 & )` に stdout を握らせてから `exec sleep 40`)を、
///     見張りの既定(2 秒・環境変数なし)が切る。(a) コマンドが自分で終わり、stdout の EOF が 15 秒より前に来る (b) 偽の tmux 自身は残らない
///     (c) `TimedOut` にせず、セッションは読める (d) `tmux_panes` は空・印は 2 つとも出て節は空
///     (e) 握っているプロセス(サーバーの代わり)はそのまま=止めなくても終わる
#[test]
fn issue963_a_tmux_whose_output_is_held_by_another_process_is_cut_and_the_run_still_reads() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }
    let dir = home_with_fake_claude();
    let home = dir.path();
    let tmux_pid_file = home.join("tmux.pid");
    let holder_pid_file = home.join("holder.pid");
    // Whatever happens below, neither the fake tmux nor the process holding its stdout outlives the test.
    let _cleanup = KillPidFilesOnDrop(vec![tmux_pid_file.clone(), holder_pid_file.clone()]);
    // `( sleep 40 & … )`: the subshell ends at once, so the sleep is nobody's child here (as a tmux server is not the client's child)
    // and keeps every file the fake tmux was given open. Then the fake itself waits, like a client whose server does not answer.
    install_fake_tmux(
        home,
        &format!(
            "#!/bin/sh\necho $$ > '{}'\n( sleep 40 & echo $! > '{}' )\nprintf '4242 half told\\n'\nexec sleep 40\n",
            tmux_pid_file.display(),
            holder_pid_file.display()
        ),
    );
    let deadline = REMOTE_RUN_TIMEOUT + Duration::from_secs(5);
    let run = run_remote_command_within(home, &[], deadline);
    let Some(tmux_pid) = tmux_pid_or_skip(&run, &tmux_pid_file, home) else {
        return;
    };
    let holder_pid = read_pid_file(&holder_pid_file).expect("the fake tmux wrote the pid of the process that holds its stdout");
    let mut problems = problems_of_a_cut_tmux_run(&run, deadline, tmux_pid);
    if !alive(holder_pid) {
        problems.push(format!(
            "the process holding tmux's stdout (pid {holder_pid}, the stand-in for the tmux server) is gone: the command has to end without stopping it — a real server is out of its reach"
        ));
    }
    assert!(problems.is_empty(), "{}", problems.join("\n"));
}

/// 止めた(SIGSTOP)試験用のサーバー。Drop で動かし直し(SIGCONT)、kill-server で終わらせる(残っていれば SIGKILL)。
/// その後 `TestServer` の Drop がソケットのファイルを消す。既定のサーバーには触れない(pid もソケットも試験用のサーバーに聞いたもの)。
struct PausedServer {
    server: TestServer,
    pid: i32,
}

impl PausedServer {
    /// 番人を先に作ってから止める(止めた後にテストが落ちても、Drop が必ず動かし直す)。
    fn pause(server: TestServer, pid: i32) -> Self {
        assert!(pid > 1, "a real server pid: {pid}");
        let paused = Self { server, pid };
        unsafe {
            libc::kill(pid, libc::SIGSTOP);
        }
        paused
    }

    /// `ps` の状態が T(止まっている)。
    fn is_paused(&self) -> bool {
        let out = Command::new("ps").args(["-o", "state=", "-p", &self.pid.to_string()]).env("PATH", "/usr/bin:/bin").output();
        out.is_ok_and(|o| String::from_utf8_lossy(&o.stdout).trim().starts_with('T'))
    }
}

impl Drop for PausedServer {
    fn drop(&mut self) {
        unsafe {
            libc::kill(self.pid, libc::SIGCONT);
        }
        let _ = self.server.client.kill_server();
        if !gone_within(self.pid, Duration::from_secs(2)) {
            kill_hard(self.pid);
        }
    }
}

/// 29. (P1・2 回目) 実機・本物の tmux: 試験用のソケット(19 と同じ `-L vl963-…`・`-f /dev/null`)のサーバーを SIGSTOP で止め、
///     `exec` で本物の tmux に替わる包み(そのソケットを指す `-S` を足す)を一時の HOME の `~/.local/bin/tmux` に置いて `REMOTE_COMMAND` を動かす。
///     期待は 28 と同じ: 既定の 2 秒で切られ、コマンドが自分で 15 秒より前に終わる・EOF が来る・クライアントが残らない・`TimedOut` にせず
///     セッションは読める・`tmux_panes` は空・印は 2 つとも出る。既定のサーバーには触れない。tmux が無ければ飛ばす。
#[test]
fn issue963_a_real_tmux_whose_server_does_not_answer_is_cut_and_the_run_still_reads() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }
    let Some(tmux) = tmux_path() else {
        eprintln!("skipped: no tmux at {TMUX_FALLBACK_PATHS:?}");
        return;
    };
    let dir = home_with_fake_claude();
    let home = dir.path();
    let cwd = tempfile::tempdir().unwrap();

    // A server of this test's own, with one session; it tells its pid and where its socket is.
    let server = TestServer::new(tmux.clone(), "paused");
    let id = server.client.new_session("held", cwd.path()).expect("new-session");
    let server_pid: i32 = server.client.display(&id, "#{pid}").expect("the server's pid").trim().parse().expect("a pid");
    let socket_path = server.client.display(&id, "#{socket_path}").expect("the server's socket").trim().to_string();
    let socket_name = Path::new(&socket_path).file_name().and_then(|name| name.to_str()).unwrap_or_default().to_string();
    assert_eq!(socket_name, server.socket, "the socket of this test's own server: {socket_path}");
    assert!(socket_name.starts_with("vl963-") && socket_name != "default", "never the default server: {socket_path}");
    assert!(!socket_path.contains('\''), "the path goes into single quotes: {socket_path}");

    // `$HOME/.local/bin/tmux`: becomes the real tmux (same pid), always pointed at that socket.
    let client_pid_file = home.join("tmux.pid");
    let _cleanup = KillPidFilesOnDrop(vec![client_pid_file.clone()]);
    install_fake_tmux(
        home,
        &format!(
            "#!/bin/sh\necho $$ > '{}'\nexec '{}' -S '{}' -f /dev/null \"$@\"\n",
            client_pid_file.display(),
            tmux.display(),
            socket_path
        ),
    );

    // From here on the server answers nobody (the guard lets it go on and ends it, however the test ends).
    let paused = PausedServer::pause(server, server_pid);
    let stopped = (0..40).any(|_| {
        let now = paused.is_paused();
        if !now {
            std::thread::sleep(Duration::from_millis(50));
        }
        now
    });
    assert!(stopped, "the server (pid {server_pid}) is stopped");
    let deadline = REMOTE_RUN_TIMEOUT + Duration::from_secs(5);
    let run = run_remote_command_within(home, &[], deadline);
    let Some(client_pid) = tmux_pid_or_skip(&run, &client_pid_file, home) else {
        return;
    };
    let mut problems = problems_of_a_cut_tmux_run(&run, deadline, client_pid);
    if !paused.is_paused() {
        problems.push(format!("the server (pid {server_pid}) did not stay stopped through the run: nothing was proven"));
    }
    assert!(problems.is_empty(), "{}", problems.join("\n"));
}

/// `text` の中に、`||` でない 1 本のパイプ `|` がある。
fn has_a_pipe(text: &str) -> bool {
    let bytes = text.as_bytes();
    (0..bytes.len()).any(|i| bytes[i] == b'|' && (i == 0 || bytes[i - 1] != b'|') && bytes.get(i + 1) != Some(&b'|'))
}

/// 30. (P1・2 回目) 走査: tmux の印の間に (a) 中継がある=`list-panes` の出力はパイプで次(`| cat` など)に渡り、tmux の stdout がじかに
///     取り込みのパイプにならない (b) `pgrep -P` の子孫たどり (c) `3>&-` が 2 か所以上(tmux を動かす側と見張り)。
#[test]
fn issue963_remote_command_relays_tmux_output_and_walks_the_children_to_cut_it() {
    let part = tmux_part_of_command();
    // (a) the relay
    let joined = part.replace("\\\n", " ");
    let line = joined
        .lines()
        .find(|line| line.contains("list-panes"))
        .unwrap_or_else(|| panic!("tmux is asked between the marks:\n{part}"));
    let after_call = &line[line.find("list-panes").expect("the line has list-panes")..];
    assert!(
        has_a_pipe(after_call),
        "tmux's output goes through a relay (`… list-panes … | cat`): the server holds what tmux writes to, so that must not be the capture itself: {line}"
    );
    // (b) past the limit, tmux and the relay are found as children and stopped, as claude is
    assert!(no_ws(part).contains("pgrep-P"), "the tmux watchdog walks the children with `pgrep -P`:\n{part}");
    // (c) neither side is handed the copy of the command's own stdout
    let closed = part.matches("3>&-").count();
    assert!(closed >= 2, "`3>&-` on the side that runs tmux and on the watchdog (found {closed}):\n{part}");
}
