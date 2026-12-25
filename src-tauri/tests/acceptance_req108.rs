//! 要件108 ステージ1(ssh の root の窓の tmux のパネルに、つないでいるマシンの root の下のセッションを出す)の受け入れテスト — Rust 側
//! (docs/requirements/req-108.md 契約1〜10・16 / AC-108-1・2・3・6・7。AC-108-4・5 はページ側=`src/components/TmuxPanel.req108.wiring.test.ts`)。
//!
//! - 純関数(AC-108-1・契約1・3): `ssh_root_target`(窓の root の URI → (ホスト, パス))と `build_remote_rows`(リモートの一覧 →
//!   root の下の行)。パスはリモートの文字列のまま成分ごとに比べる(`/a/notes` に対して `/a/notes-other` は外・`..` は外・`~` はリモートのホーム)
//! - 純関数(AC-108-2・契約4): 窓のホストで `remote_attach_args`(要件98 ステージ2)の引数が `ssh -t <ホスト> <tmux> -u attach-session -t '<ID>'`
//!   になること(偽の ssh と偽の tmux で語を確かめる)。`remote_tmux_host_allowed`(登録したもの か 窓の root のホストと字面で同じもの)
//! - 純関数+ローカルの `/bin/sh`(AC-108-3・契約5・6・16): `remote_new_session_command`・`remote_kill_session_command` の組み立て。
//!   `'`・`;`・`$()`・`` ` ``・空白・改行を含む名前とパスでも、偽の tmux が受ける引数は 1 語ずつのまま・何も別に動かない。起動の語は 3 つだけ
//! - ソース走査(契約1・2・4〜10): `commands/tmux.rs` の配線。ssh の root の道は `check_registered_host` を通らず、窓のホストで
//!   `REMOTE_TMUX_COMMAND` を `run_fixed_command`(15 秒の上限)で回す。Dashboard の `roots`・`host` の道は今のまま(AC-108-7)。
//!   新しい Tauri command は足さない(`generate_handler!` の tmux 系の名前は 8 つのまま)
//!
//! **実装の前に赤になる理由**: `ssh_root_target`・`build_remote_rows`・`remote_new_session_command`・`remote_kill_session_command`・
//! `remote_tmux_host_allowed` が `vellis_lib::tmux::remote` にまだ無い(このファイルはコンパイルで止まる)。配線も無い
//! (`tmux_list` は ssh の root で行を返さない早い return・`tmux_new_session` は ssh の root を `TMUX_REMOTE_ROOT_MESSAGE` で断る・
//! `tmux_kill_session` に `remote` が無い・`open_remote` は `check_registered_host` で登録したホストだけを受ける・`TmuxPanelListing` が無い)。
//!
//! ## implementer への契約(test-writer 決定 2026-12-12・オーケストレーターの作りの方針 1〜9 に合わせた)
//! ```rust
//! // src-tauri/src/tmux/remote.rs
//! pub fn ssh_root_target(root_uri: &str) -> Result<(String, String), String>;
//! pub fn build_remote_rows(read: &RemoteTmuxRead, root_path: &str, show_all: bool, now: i64,
//!                          vellis_clients_by_name: &HashMap<String, u32>) -> Vec<TmuxSessionRow>;
//! pub fn remote_new_session_command(name: &str, path: &str, launch: TmuxLaunch) -> Result<String, String>;
//! pub fn remote_kill_session_command(session_id: &str) -> Result<String, String>;
//! pub fn remote_tmux_host_allowed(host: &str, registered: &[String], window_root_host: Option<&str>) -> Result<(), String>;
//! // src-tauri/src/commands/tmux.rs
//! // TmuxListing は今のまま(欄を足さない=acceptance_req98b.rs の構造体リテラルを壊さない。オーケストレーターの決定 2026-12-12)
//! #[derive(Serialize)] #[serde(rename_all = "camelCase")]
//! pub struct TmuxPanelListing { #[serde(flatten)] pub listing: TmuxListing, #[serde(skip_serializing_if = "Option::is_none")] pub host: Option<String> }
//! pub async fn tmux_list(show_all: bool, roots: Option<Vec<String>>, host: Option<String>, window: Window, …) -> Result<TmuxPanelListing, String>;
//! pub async fn tmux_kill_session(session: String, remote: Option<bool>, window: Window, …) -> Result<(), String>;
//! ```
//! - `ssh_root_target`: `ssh://[user@]host[:port]/path` → (`[user@]host[:port]` を書いたまま=SSH Machines の書き方, パーセントを解いた
//!   絶対パス)。末尾の `/` は付けても付けなくてもよい(成分で比べる)。`ssh://` でない・パスが無い・ホストが空・ユーザーが空・ポートが数でない・
//!   `-` で始まるホスト → Err
//! - `build_remote_rows`: セッションの作ったときのフォルダ(`TmuxSessionInfo.path`)か、どれかのペインの今いるフォルダが root か
//!   その下なら出す(show_all なら全部)。成分ごとの字面の比べ(canonicalize しない)。`..` を含むものは root の下に数えない(両側とも)。
//!   root が `~`・`~/…`・`/~`・`/~/…` なら `read.home` に直してから比べる。1 行は要件95 の `TmuxSessionRow`: 題とフォルダは作業中の
//!   ペイン(無ければ先頭のペイン、ペインが無ければセッションのフォルダ)から。フォルダの欄= root の下なら相対(root そのものは `.`)、
//!   外ならリモートのホームから `~`・`~/…`、それも外なら絶対(書いたまま)。開いている所= `vellis_clients_by_name`(名前で引く)> 0 → Here、
//!   attached > 0 → Elsewhere、ほか None。age は `format_age(now, activity)`。並びは最後の動きの新しい順(同じなら名前の順)
//! - `remote_new_session_command`: 名前は `sanitize_tmux_session_name` で直したもの(空なら Err)。ログインシェルの PATH で tmux を見つけ
//!   (要件98 の `login_path_prelude!` と同じ前置き=`$HOME/.local/bin` も入る)、`new-session -d -P -F '#{session_id}' -s '<名前>' -c '<パス>'`
//!   を走らせ、tmux の答え(`$N`)を標準出力に出す。名前とパスは一重引用(`'` は `'\''`)。起動は `TmuxLaunch` の 3 つだけ
//!   (shell=何も起動しない・claude=`claude`・codex=`codex` の語。打ち込むか new-session の命令にするかは問わない)。ホストは受け取らない
//! - `remote_kill_session_command`: `kill-session -t '<ID>'`(同じ前置きで tmux を見つける)。ID が `$` と数字でなければ Err
//! - `remote_tmux_host_allowed`: host が `-` で始まらず `[user@]host[:port]` の形で、かつ registered に字面で含まれるか window_root_host と
//!   字面で同じなら Ok
//! - 配線(走査): `tmux_list` は `host`(Dashboard のマシン)の道を先に決め(今のまま)、次に `roots` を `dashboard_known_roots(` で読み、
//!   その後で(`known`/`roots` を見て)窓の root が ssh のときの読み(`build_remote_rows(` に届く呼び出し)に分かれ、それはこの Mac の
//!   tmux を探す `client(&window` より前に来る。ssh の root の道(`list_remote` を除いて 3 段で届く範囲)は `check_registered_host(`・
//!   `remote_tmux_host_check(`・`read_remote_hosts(` を通らず、`ssh_root_target(`・`run_fixed_command(`・`REMOTE_TMUX_COMMAND`・
//!   `parse_remote_tmux_output(`・`build_remote_rows(`・`remote_clients_by_name(`・`remote_tmux_phase_of(` に届く
//! - `tmux_new_session`(引数は今のまま `name`・`launch`): ssh の root なら `remote_new_session_command(` を `run_fixed_command(` で回す
//!   (同じ名前があれば `session_exists_message(`)。`TMUX_REMOTE_ROOT_MESSAGE` で断らない
//! - `tmux_kill_session`: `remote: Option<bool>`。Some(true) なら窓の root のホストで一覧を読み(`parse_remote_tmux_output(`)、名前から ID を
//!   引いて `remote_kill_session_command(` を `run_fixed_command(` で回す。無いときは今のまま This Mac の `end_session(`(要件98 (o))
//! - `tmux_open`・`tmux_reveal`: `host` は `remote_tmux_host_allowed(`(登録した一覧は `read_remote_hosts(`・窓の root のホストは
//!   `ssh_root_target(`)で確かめる。`check_registered_host(` を通らない(通ると登録していない窓のホストで開けない・付け直せない)
//! - `tmux_rename_session` は ssh の root を今のまま `TMUX_REMOTE_ROOT_MESSAGE` で断る(要件108 (d) に入っていない)
//!   → 要件113 ステージ2(req-113.md 契約8・AC-113-7)で断らなくなった(2026-12-23)。接続先で改名する形は acceptance_req113s2b.rs
//! - `run_fixed_command` の `command` は `&str` に広げる(組み立てた文字列を回すため。コンパイルで分かるので走査しない)
//!
//! ## 判断の記録(test-writer 2026-12-12)
//! - 「ペインの今いるフォルダが root の下」は作業中のペインに限らず**どれか**のペイン(契約3・要件95 の `session_in_scope` と同じ)。
//!   行のフォルダの欄は作業中のペインのもの(要件95 の `build_rows` と同じ)なので、root の外を指すことがある(その時は `~/…` か絶対)
//! - `..` を含むセッションのフォルダは「全部を出す」のときだけ出し、フォルダの欄は書いたままの絶対パス(要件95 の `folder_label` と同じ)
//! - 開いている所の数は、名前で数えた控え(`TmuxState::remote_clients_by_name`)を名前で引く。ID(`$3`)で引かない
//!   (リモートの ID はローカルの `$3` と取り違えるので=要件98 の判断と同じ)
//! - 作るコマンドの試験は sshd を使わず `/bin/sh -c` で動かす(要件98 の AC-98-13 の試験と同じ作り)。偽の tmux は `$HOME/.local/bin`
//!   に置き、PATH には入れない(ログインシェルの PATH・`$HOME/.local/bin` で見つけること=契約5 を確かめる)。`TMUX_TMPDIR` も一時フォルダ
//! - 作った ID は標準出力に `$N` が出ることだけを見る(印で包むかどうかは問わない。Rust がどう読むかは実装に任せる)
//! - ssh の root の失敗の 1 行・tmux が無いときの案内はページ側で見る(`tmux_list` の答えは Tauri の実行時が要るのでここでは作れない。
//!   答えの JSON の形は `TmuxPanelListing` を直に作って serde_json で見る)

use std::collections::{BTreeSet, HashMap};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use vellis_lib::agents::table::RemotePhase;
use vellis_lib::commands::tmux::{TmuxListing, TmuxPanelListing};
use vellis_lib::tmux::remote::{
    build_remote_rows, remote_attach_args, remote_kill_session_command, remote_new_session_command, remote_tmux_host_allowed,
    ssh_root_target, RemoteTmuxRead,
};
use vellis_lib::tmux::{format_age, sanitize_tmux_session_name, OpenedWhere, TmuxLaunch, TmuxPaneInfo, TmuxSessionInfo, TmuxSessionRow};

// ===========================================================================
// helpers(ソース走査)— acceptance_req98b.rs と同じ
// ===========================================================================

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

/// 無いファイルは空文字(=その上のアサートが赤になる)。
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

fn commands_tmux_code() -> String {
    strip_line_comments(&read_source_or_empty("src/commands/tmux.rs"))
}

fn remote_rs_code() -> String {
    strip_line_comments(&read_source_or_empty("src/tmux/remote.rs"))
}

fn lib_rs_code() -> String {
    strip_line_comments(&read_source_or_empty("src/lib.rs"))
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

fn squash(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace()).collect()
}

/// `#[tauri::command]` の直後の `fn <name>(` の、引数の括弧の中。
fn command_params(code: &str, name: &str) -> String {
    let needle_fn = format!("fn {name}(");
    let at = code.find(&needle_fn).unwrap_or_else(|| panic!("commands/tmux.rs must define `fn {name}(`"));
    let attr = code[..at].rfind("#[tauri::command]").expect("the fn must follow #[tauri::command]");
    assert!(!code[attr..at].contains("fn "), "{name} must be the fn right after its #[tauri::command] attribute");
    let open = at + needle_fn.len() - 1;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
}

/// `fn <name>(` の引数の括弧の中(command でない関数にも)。
fn fn_params_opt(code: &str, name: &str) -> Option<String> {
    let needle = format!("fn {name}(");
    let at = code.find(&needle)?;
    let open = at + needle.len() - 1;
    let close = matching_close(code, open);
    Some(code[open + 1..close].to_string())
}

fn fn_body_opt(code: &str, name: &str) -> Option<String> {
    let paren = format!("fn {name}(");
    let generic = format!("fn {name}<");
    let start = code.find(&paren).or_else(|| code.find(&generic))?;
    let params_open = code[start..].find('(')? + start;
    let params_close = matching_close(code, params_open);
    let open = code[params_close..].find('{')? + params_close;
    let close = matching_close(code, open);
    Some(code[open + 1..close].to_string())
}

fn fn_body(code: &str, name: &str) -> String {
    fn_body_opt(code, name).unwrap_or_else(|| panic!("source must define `fn {name}`"))
}

fn idents(text: &str) -> Vec<String> {
    text.split(|c: char| !(c.is_alphanumeric() || c == '_'))
        .filter(|w| !w.is_empty() && !w.chars().next().unwrap().is_ascii_digit())
        .map(str::to_string)
        .collect()
}

/// `start`(ある関数の本体)と、そこから呼ぶ同じファイル(と `extra` のファイル)の関数の本体を `depth` 段まで足したもの。
/// `exclude` の名前の関数は辿らない(例: Dashboard のマシンの道 `list_remote`)。関数の分け方を縛らずに、届く名前を確かめるため。
fn expanded_from(code: &str, extra: &[&str], start: &str, start_name: &str, depth: usize, exclude: &[&str]) -> String {
    let mut out = start.to_string();
    let mut frontier = out.clone();
    let mut seen: BTreeSet<String> = BTreeSet::new();
    seen.insert(start_name.to_string());
    for name in exclude {
        seen.insert(name.to_string());
    }
    for _ in 0..depth {
        let mut next = String::new();
        for ident in idents(&frontier) {
            if seen.contains(&ident) {
                continue;
            }
            seen.insert(ident.clone());
            for src in std::iter::once(code).chain(extra.iter().copied()) {
                if let Some(body) = fn_body_opt(src, &ident) {
                    next.push('\n');
                    next.push_str(&body);
                    break;
                }
            }
        }
        if next.is_empty() {
            break;
        }
        out.push_str(&next);
        frontier = next;
    }
    out
}

fn expanded_body(code: &str, extra: &[&str], name: &str, depth: usize, exclude: &[&str]) -> String {
    expanded_from(code, extra, &fn_body(code, name), name, depth, exclude)
}

/// `body` の中で、`needle` に(その関数の本体から `depth` 段で)届く最初の呼び出し `ident(` の位置と名前。
fn first_call_reaching(code: &str, extra: &[&str], body: &str, needle: &str, depth: usize) -> Option<(usize, String)> {
    let bytes = body.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        let c = bytes[i] as char;
        if c.is_ascii_alphabetic() || c == '_' {
            let start = i;
            while i < bytes.len() && ((bytes[i] as char).is_ascii_alphanumeric() || bytes[i] == b'_') {
                i += 1;
            }
            let ident = &body[start..i];
            let mut j = i;
            while j < bytes.len() && (bytes[j] as char).is_whitespace() {
                j += 1;
            }
            if j < bytes.len() && bytes[j] == b'(' {
                if needle.starts_with(&format!("{ident}(")) {
                    return Some((start, ident.to_string()));
                }
                let found = std::iter::once(code)
                    .chain(extra.iter().copied())
                    .find_map(|src| fn_body_opt(src, ident))
                    .map(|b| expanded_from(code, extra, &b, ident, depth, &[]));
                if found.is_some_and(|text| text.contains(needle)) {
                    return Some((start, ident.to_string()));
                }
            }
        } else {
            i += 1;
        }
    }
    None
}

// 要件129: 使っていた ac108_1(Dashboard の roots の後)の assert を外したので今は使わない(ほかの試験が使うときのために残す)。
#[allow(dead_code)]
fn has_word(text: &str, word: &str) -> bool {
    idents(text).iter().any(|w| w == word)
}

fn generate_handler_lists(code: &str) -> Vec<Vec<String>> {
    let mut out = Vec::new();
    let mut search = 0;
    while let Some(rel) = code[search..].find("generate_handler![") {
        let start = search + rel + "generate_handler!".len();
        let end = matching_close(code, start);
        let names = code[start + 1..end]
            .split(',')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.rsplit("::").next().unwrap_or(s).to_string())
            .collect();
        out.push(names);
        search = end;
    }
    out
}

// ===========================================================================
// helpers(ローカルの /bin/sh で決まったコマンドを動かす)— acceptance_req98b.rs・98c.rs と同じ作り
// ===========================================================================

fn make_executable(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
}

/// 子を動かし、自分で終わるのを待って (終了コード, 標準出力, 標準エラー)。
fn run_to_end(mut command: Command, limit: Duration) -> (Option<i32>, String, String) {
    let mut child = command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().expect("spawn");
    let mut stdout = child.stdout.take().unwrap();
    let mut stderr = child.stderr.take().unwrap();
    let out_reader = std::thread::spawn(move || {
        let mut buf = String::new();
        let _ = stdout.read_to_string(&mut buf);
        buf
    });
    let err_reader = std::thread::spawn(move || {
        let mut buf = String::new();
        let _ = stderr.read_to_string(&mut buf);
        buf
    });
    let deadline = Instant::now() + limit;
    let status = loop {
        if let Some(status) = child.try_wait().unwrap() {
            break status;
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            panic!("the command must finish on its own within {limit:?}");
        }
        std::thread::sleep(Duration::from_millis(20));
    };
    (status.code(), out_reader.join().unwrap(), err_reader.join().unwrap())
}

/// 偽の tmux: 受けた引数を 1 語ずつ NUL で区切って `$HOME/calls` に足し、1 回の終わりに `\x1e` の 1 語を足す。
/// `new-session` には `$42` と答え、`has-session` は「無い」(1)と答える。ほかは何も出さずに 0。
const FAKE_TMUX: &str = r#"#!/bin/sh
for vl_a in "$@"; do printf '%s\0' "$vl_a" >> "$HOME/calls"; done
printf '\036\0' >> "$HOME/calls"
[ "$1" = "-u" ] && shift
case "$1" in
  new-session) printf '%s\n' '$42' ;;
  has-session) exit 1 ;;
esac
exit 0
"#;

struct ShRun {
    stdout: String,
    finished_on_its_own: bool,
    /// 偽の tmux が受けた呼び出し(先頭の `-u` は外す)。
    calls: Vec<Vec<String>>,
    /// `$HOME` に残ったもの(名前)。
    home_entries: Vec<String>,
}

/// `/bin/sh -c <command>` の 1 回(sshd 無し)。偽の tmux は `$HOME/.local/bin`(PATH には入れない。`.profile` で
/// ログインシェルの PATH の先頭)。`TMUX_TMPDIR` も一時フォルダにし、万一本物の tmux が見つかっても既定のサーバーに届かないようにする。
fn run_on_fake_remote(command: &str) -> ShRun {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().canonicalize().unwrap();
    let bin = home.join(".local/bin");
    std::fs::create_dir_all(&bin).unwrap();
    std::fs::write(bin.join("tmux"), FAKE_TMUX).unwrap();
    make_executable(&bin.join("tmux"));
    std::fs::write(home.join(".profile"), "PATH=\"$HOME/.local/bin:$PATH\"\nexport PATH\n").unwrap();
    let sock = home.join("sock");
    std::fs::create_dir_all(&sock).unwrap();
    let mut child: Child = Command::new("/bin/sh")
        .arg("-c")
        .arg(command)
        .env_clear()
        .env("HOME", &home)
        .env("ZDOTDIR", &home)
        .env("SHELL", "/bin/sh")
        .env("PATH", "/usr/bin:/bin")
        .env("TERM", "dumb")
        .env("TMUX_TMPDIR", &sock)
        .current_dir(&home)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .expect("spawn /bin/sh");
    let mut stdout = child.stdout.take().unwrap();
    let (tx, rx) = mpsc::channel::<String>();
    std::thread::spawn(move || {
        let mut buf = String::new();
        let _ = stdout.read_to_string(&mut buf);
        let _ = tx.send(buf);
    });
    let started = Instant::now();
    let deadline = Duration::from_secs(20);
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
    // Reap the child on every path (it has exited, or was just killed): no zombie is left behind.
    let _ = child.wait();
    let stdout = rx.recv_timeout(Duration::from_secs(3)).unwrap_or_default();
    let raw = std::fs::read(home.join("calls")).unwrap_or_default();
    let mut calls: Vec<Vec<String>> = Vec::new();
    let mut current: Vec<String> = Vec::new();
    for word in raw.split(|b| *b == 0) {
        let word = String::from_utf8(word.to_vec()).unwrap();
        if word == "\u{1e}" {
            if current.first().is_some_and(|w| w == "-u") {
                current.remove(0);
            }
            calls.push(std::mem::take(&mut current));
        } else {
            current.push(word);
        }
    }
    // `current` is now the empty word after the last NUL (or nothing): not a call.
    let home_entries = std::fs::read_dir(&home)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    ShRun { stdout, finished_on_its_own, calls, home_entries }
}

/// 呼び出しの中で `flag` の直後の 1 語。
fn arg_after<'a>(call: &'a [String], flag: &str) -> Option<&'a str> {
    call.iter().position(|w| w == flag).and_then(|i| call.get(i + 1)).map(String::as_str)
}

// ===========================================================================
// 材料(リモートの一覧)
// ===========================================================================

fn session(id: &str, name: &str, path: &str, attached: u32, activity: i64) -> TmuxSessionInfo {
    TmuxSessionInfo { id: id.into(), name: name.into(), path: PathBuf::from(path), attached, activity }
}

fn pane(session_id: &str, path: &str, active: bool, title: &str) -> TmuxPaneInfo {
    TmuxPaneInfo { session_id: session_id.into(), current_path: PathBuf::from(path), title: title.into(), active }
}

fn read_of(home: Option<&str>, sessions: Vec<TmuxSessionInfo>, panes: Vec<TmuxPaneInfo>) -> RemoteTmuxRead {
    RemoteTmuxRead { tmux_path: Some("/usr/bin/tmux".into()), home: home.map(str::to_string), sessions, panes }
}

fn names(rows: &[TmuxSessionRow]) -> Vec<&str> {
    rows.iter().map(|r| r.name.as_str()).collect()
}

fn row<'a>(rows: &'a [TmuxSessionRow], name: &str) -> &'a TmuxSessionRow {
    rows.iter().find(|r| r.name == name).unwrap_or_else(|| panic!("a row named {name} in {:?}", names(rows)))
}

fn no_clients() -> HashMap<String, u32> {
    HashMap::new()
}

// ===========================================================================
// AC-108-1(契約1・3): 窓の root の読み取り
// ===========================================================================

/// 契約1: ホストとパスは Rust が窓の root から決める。ホストは SSH Machines の書き方(`[user@]host[:port]`)のまま、パスは解いた絶対パス。
#[test]
fn ac108_1_ssh_root_target_reads_the_host_as_written_and_the_decoded_path() {
    let ok = |uri: &str| ssh_root_target(uri).unwrap_or_else(|e| panic!("{uri} must be read: {e}"));
    assert_eq!(ok("ssh://nas/home/me/notes"), ("nas".to_string(), "/home/me/notes".to_string()));
    assert_eq!(ok("ssh://alice@nas/home/alice/notes"), ("alice@nas".to_string(), "/home/alice/notes".to_string()));
    assert_eq!(ok("ssh://alice@nas:2222/srv/x"), ("alice@nas:2222".to_string(), "/srv/x".to_string()), "the port stays in the host as SSH Machines writes it");
    assert_eq!(ok("ssh://mac-mini.local/Users/me/my%20notes"), ("mac-mini.local".to_string(), "/Users/me/my notes".to_string()), "the path is percent-decoded");
    let (host, path) = ok("ssh://nas/home/me/notes/");
    assert_eq!(host, "nas");
    assert_eq!(Path::new(&path), Path::new("/home/me/notes"), "a trailing slash names the same folder");
    let (host, path) = ok("ssh://nas/");
    assert_eq!((host.as_str(), Path::new(&path)), ("nas", Path::new("/")));
}

#[test]
fn ac108_1_ssh_root_target_refuses_what_is_not_an_ssh_folder_or_a_host_for_ssh() {
    for uri in [
        "file:///home/me/notes",
        "/home/me/notes",
        "ssh://nas",
        "ssh:///home/me",
        "ssh://@nas/home/me",
        "ssh://nas:abc/home/me",
        "ssh://-oProxyCommand=touch/tmp",
        "ssh://-p/tmp",
    ] {
        assert!(ssh_root_target(uri).is_err(), "{uri:?} must be refused");
    }
}

// ===========================================================================
// AC-108-1(契約3): 範囲と 1 行の中身(純関数)
// ===========================================================================

/// 契約3: root の下か(セッションのフォルダかどれかのペイン)。`/a/notes` に対する `/a/notes-other` は外。`..` は外。新しい順。
#[test]
fn ac108_1_rows_are_the_sessions_under_the_root_by_components_not_by_prefix() {
    let read = read_of(
        Some("/home/me"),
        vec![
            session("$1", "notes", "/a/notes", 0, 100),
            session("$2", "other", "/a/notes-other", 0, 200),
            session("$3", "pane-in", "/tmp", 0, 300),
            session("$4", "far", "/srv/x", 0, 400),
            session("$5", "dotdot", "/a/notes/../notes-other", 0, 500),
            session("$6", "deep", "/a/notes/sub/deep", 0, 50),
        ],
        vec![
            pane("$2", "/a/notes-other", true, "zsh"),
            // 作業中でないペインが root の下にいれば、そのセッションは root の下(契約3「どれかのペイン」)
            pane("$3", "/srv/y", true, "vim"),
            pane("$3", "/a/notes/sub", false, "zsh"),
            pane("$4", "/srv/x", true, "zsh"),
            pane("$6", "/a/notes/sub/deep", true, "✳ claude"),
        ],
    );
    let rows = build_remote_rows(&read, "/a/notes", false, 1000, &no_clients());
    assert_eq!(names(&rows), ["pane-in", "notes", "deep"], "under /a/notes only (not /a/notes-other, not through ..), newest first");

    assert_eq!(row(&rows, "notes").folder, ".", "the root itself reads `.`");
    assert_eq!(row(&rows, "notes").title, None, "no pane, no title");
    assert_eq!(row(&rows, "deep").folder, "sub/deep", "under the root: relative to it");
    assert_eq!(row(&rows, "deep").title.as_deref(), Some("✳ claude"), "the active pane's title");
    assert_eq!(row(&rows, "pane-in").folder, "/srv/y", "the active pane's folder, outside the root and the home: absolute");
    assert_eq!(row(&rows, "pane-in").title.as_deref(), Some("vim"));
    assert_eq!(row(&rows, "pane-in").id, "$3", "the row keeps the remote id");
}

#[test]
fn ac108_1_the_root_is_compared_as_written_with_or_without_a_trailing_slash_and_never_through_dot_dot() {
    let read = read_of(
        Some("/home/me"),
        vec![session("$1", "notes", "/a/notes", 0, 100), session("$2", "sub", "/a/notes/sub", 0, 200), session("$3", "other", "/a/notes-other", 0, 300)],
        vec![],
    );
    assert_eq!(names(&build_remote_rows(&read, "/a/notes/", false, 1000, &no_clients())), ["sub", "notes"], "a trailing slash is the same root");
    assert!(
        build_remote_rows(&read, "/a/x/../notes", false, 1000, &no_clients()).is_empty(),
        "a root with `..` is never matched (the remote's paths are compared as written, not resolved)"
    );
    assert_eq!(names(&build_remote_rows(&read, "/a", false, 1000, &no_clients())), ["other", "sub", "notes"], "a parent root holds them all");
}

/// 契約3: `~` はリモートのホームに直す(ssh の URI のパスは `/~/…` とも書ける)。
#[test]
fn ac108_1_tilde_roots_are_the_remote_home() {
    let read = read_of(
        Some("/home/me"),
        vec![
            session("$1", "proj", "/home/me/notes/proj", 0, 10),
            session("$2", "home", "/home/me", 0, 20),
            session("$3", "elsewhere", "/srv", 0, 30),
        ],
        vec![],
    );
    for root in ["~/notes", "/~/notes"] {
        let rows = build_remote_rows(&read, root, false, 1000, &no_clients());
        assert_eq!(names(&rows), ["proj"], "root {root} is /home/me/notes");
        assert_eq!(rows[0].folder, "proj", "root {root}: relative to /home/me/notes");
    }
    for root in ["~", "/~"] {
        let rows = build_remote_rows(&read, root, false, 1000, &no_clients());
        assert_eq!(names(&rows), ["home", "proj"], "root {root} is /home/me");
        assert_eq!(row(&rows, "home").folder, ".");
        assert_eq!(row(&rows, "proj").folder, "notes/proj");
    }
}

/// 契約3: 「全部を出す」はそのホストの全部。外の行のフォルダはリモートのホームから `~`、それも外なら絶対。同じ時刻なら名前の順。
#[test]
fn ac108_1_show_all_lists_every_session_newest_first_with_folders_from_the_remote_home() {
    let read = read_of(
        Some("/home/me"),
        vec![
            session("$1", "a", "/home/me/w", 0, 100),
            session("$2", "c", "/home/me", 0, 300),
            session("$3", "b", "/srv/x", 0, 300),
            session("$4", "d", "/a/notes/sub", 0, 200),
            session("$5", "e", "/a/notes/../x", 0, 50),
        ],
        vec![],
    );
    let rows = build_remote_rows(&read, "/a/notes", true, 1000, &no_clients());
    assert_eq!(names(&rows), ["b", "c", "d", "a", "e"], "every session, newest first, then by name");
    assert_eq!(row(&rows, "b").folder, "/srv/x", "outside the root and the home: absolute");
    assert_eq!(row(&rows, "c").folder, "~", "the remote home itself");
    assert_eq!(row(&rows, "a").folder, "~/w", "from the remote home");
    assert_eq!(row(&rows, "d").folder, "sub", "under the root: relative to it");
    assert_eq!(row(&rows, "e").folder, "/a/notes/../x", "a path with `..` is written as it is");

    let without = build_remote_rows(&read, "/a/notes", false, 1000, &no_clients());
    assert_eq!(names(&without), ["d"], "without Show All, only the root's");
}

/// 契約3: 開いている所の印は、この Vellis のタブ(リモートのタブの控え=名前で数えたもの)とほかのクライアント。
#[test]
fn ac108_1_opened_comes_from_the_vellis_tabs_by_name_then_the_other_clients_and_age_from_activity() {
    let now = 10_000;
    let read = read_of(
        Some("/home/me"),
        vec![
            session("$1", "mine", "/a/notes", 1, now - 180),
            session("$2", "other", "/a/notes", 2, now - 7200),
            session("$3", "idle", "/a/notes", 0, now - 5),
        ],
        vec![],
    );
    let clients: HashMap<String, u32> = [("mine".to_string(), 1), ("$3".to_string(), 1), ("gone".to_string(), 2)].into_iter().collect();
    let rows = build_remote_rows(&read, "/a/notes", false, now, &clients);
    assert_eq!(row(&rows, "mine").opened, OpenedWhere::Here, "a Vellis tab holds it (by name)");
    assert_eq!(row(&rows, "other").opened, OpenedWhere::Elsewhere, "only some other client");
    assert_eq!(row(&rows, "idle").opened, OpenedWhere::None, "the tabs are counted by name, never by the remote id `$3`");
    for r in &rows {
        assert_eq!(r.age, format_age(now, r.activity), "{}", r.name);
    }
    assert_eq!(row(&rows, "mine").age, "3 min ago");
    assert_eq!(row(&rows, "mine").activity, now - 180);
}

// ===========================================================================
// AC-108-1(契約1・2・10): tmux_list の配線(走査)
// ===========================================================================

/// 契約1・2: ssh の root の窓は、窓のホストを登録なしで、要件98 の決まったコマンドで読む(Dashboard のマシンの道 `list_remote` を除いて見る)。
#[test]
fn ac108_1_tmux_list_reads_the_windows_ssh_host_without_the_registration() {
    let code = commands_tmux_code();
    let remote = remote_rs_code();
    let text = expanded_body(&code, &[&remote], "tmux_list", 3, &["list_remote"]);
    for needle in [
        "ssh_root_target(",
        "REMOTE_TMUX_COMMAND",
        "run_fixed_command(",
        "parse_remote_tmux_output(",
        "build_remote_rows(",
        "remote_clients_by_name(",
        "remote_tmux_phase_of(",
        "default_tmux_session_name(",
    ] {
        assert!(text.contains(needle), "tmux_list on an ssh root reaches `{needle}`");
    }
    for forbidden in ["check_registered_host(", "remote_tmux_host_check(", "read_remote_hosts("] {
        assert!(
            !text.contains(forbidden),
            "the window's own host needs no entry in agents.remoteHosts (契約1・起案時判断 (b)): the ssh root's way must not reach `{forbidden}`"
        );
    }
}

/// 契約1: tmux_list の答えは `TmuxPanelListing`(`TmuxListing` を平らに入れ、ssh の root のときだけ窓のホスト `host` を足す)。
/// ページはそれで開く・作る・終わらせるの行き先を知る(パスは送らない)。手元の root の答えの JSON は今のまま。
/// (オーケストレーターの決定 2026-12-12: `TmuxListing` に欄を足すと acceptance_req98b.rs の構造体リテラルがコンパイルできない
///  ため、包みの型にする)
#[test]
fn ac108_1_the_panel_listing_flattens_the_listing_and_adds_the_windows_host() {
    let keys_of = |json: &serde_json::Value| -> BTreeSet<String> { json.as_object().expect("an object").keys().cloned().collect() };
    let set = |keys: &[&str]| -> BTreeSet<String> { keys.iter().map(|k| k.to_string()).collect() };

    // 手元の root: host の鍵は無く、TmuxListing の鍵がそのまま平らに並ぶ(今の答えと同じ JSON)。
    let local = TmuxPanelListing {
        listing: TmuxListing { available: true, remote: false, default_name: "notes".into(), ..Default::default() },
        host: None,
    };
    let json = serde_json::to_value(&local).unwrap();
    assert_eq!(keys_of(&json), set(&["available", "remote", "defaultName", "rows"]), "a local root's answer is unchanged: {json}");
    assert_eq!(json, serde_json::to_value(&local.listing).unwrap(), "exactly the TmuxListing's JSON, flat (no `listing` key)");

    // ssh の root: TmuxListing の鍵に host が足される。
    let ssh = TmuxPanelListing {
        listing: TmuxListing {
            available: true,
            remote: true,
            default_name: "notes".into(),
            home: Some("/home/alice".into()),
            ..Default::default()
        },
        host: Some("alice@nas:2222".into()),
    };
    let json = serde_json::to_value(&ssh).unwrap();
    assert_eq!(keys_of(&json), set(&["available", "remote", "defaultName", "rows", "home", "host"]), "{json}");
    assert_eq!(json["host"], "alice@nas:2222");
    assert_eq!(json["remote"], true);
    assert_eq!(json["home"], "/home/alice");

    // ssh の root で読めない: remoteFailure と host の両方。
    let failing = TmuxPanelListing {
        listing: TmuxListing {
            available: true,
            remote: true,
            remote_failure: Some(RemotePhase::CantConnect { reason: "Can't connect to alice@nas:2222.".into() }),
            ..Default::default()
        },
        host: Some("alice@nas:2222".into()),
    };
    let json = serde_json::to_value(&failing).unwrap();
    assert_eq!(keys_of(&json), set(&["available", "remote", "defaultName", "rows", "remoteFailure", "host"]), "{json}");
    assert_eq!(json["remoteFailure"]["kind"], "cant_connect");
    assert_eq!(json["host"], "alice@nas:2222");
}

/// 契約1: `tmux_list` の戻り値は `TmuxPanelListing`。引数は今のまま(パスも root もページから受けない)。
#[test]
fn ac108_1_tmux_list_answers_the_panel_listing() {
    let code = commands_tmux_code();
    let at = code.find("fn tmux_list(").expect("commands/tmux.rs defines tmux_list");
    let open = at + "fn tmux_list".len();
    let close = matching_close(&code, open);
    let after = &code[close + 1..];
    let ret = squash(&after[..after.find('{').expect("tmux_list has a body")]);
    assert_eq!(ret, "->Result<TmuxPanelListing,String>", "tmux_list returns TmuxPanelListing");
    let params = squash(&command_params(&code, "tmux_list"));
    // 要件129 で改めた(2026-12-22・仕様の変更に合わせる=機能を削った。根拠= req-129.md 契約3 の 1・3): Dashboard の区画が送っていた
    // `roots`・`host` を外した。前= show_all・roots・host の 3 つが残る・後= show_all だけ(パスも root もページから受けないのは今のまま)。
    assert!(params.contains("show_all:bool"), "show_all stays: {params}");
    assert!(!params.contains("roots:") && !params.contains("host:"), "the Dashboard's roots and host are gone (要件129): {params}");
    assert!(!params.contains("path:") && !params.contains("root:"), "the page sends no path or root (契約1・16): {params}");
}

/// 契約2・10: ssh の root の読みは、この Mac の tmux を探す前(この Mac に tmux が無くてもリモートを読む)。
/// 要件129 で改めた(2026-12-22・仕様の変更に合わせる=機能を削った。根拠= req-129.md 契約3 の 1・3): 前= Dashboard の `roots` を
/// `dashboard_known_roots(` で読んだ後で、`known`/`roots` を見てから ssh の root を読む・後= Dashboard の `roots` は無いので、その 2 つの
/// assert を外し、「この Mac の tmux を探す前」だけを残す(テストの名前も合わせた)。
#[test]
fn ac108_1_the_ssh_root_read_comes_before_this_macs_tmux() {
    let code = commands_tmux_code();
    let remote = remote_rs_code();
    let body = fn_body(&code, "tmux_list");
    let (read_at, via) = first_call_reaching(&code, &[&remote], &body, "build_remote_rows(", 3)
        .expect("tmux_list reads the window's ssh host (a call reaching build_remote_rows)");
    assert!(!body.contains("dashboard_known_roots("), "the Dashboard's roots are gone (要件129)");
    let client_at = body.find("client(&window").expect("tmux_list still finds this Mac's tmux for a local root");
    assert!(read_at < client_at, "the ssh root's read (`{via}`) comes before this Mac's tmux is looked for");
}

// ===========================================================================
// AC-108-2(契約4): 開く
// ===========================================================================

fn ssh_args_of(args: &[String], dir: &Path) -> Vec<String> {
    assert_eq!(args.len(), 3, "the login shell's arguments: -l -c <line>: {args:?}");
    assert_eq!(&args[..2], ["-l", "-c"], "{args:?}");
    let line = &args[2];
    assert!(line.starts_with("exec ssh "), "the line runs ssh from the login shell's PATH (`exec ssh -t …`): {line}");
    let bin = dir.join("ssh-bin");
    std::fs::create_dir_all(&bin).unwrap();
    std::fs::write(bin.join("ssh"), "#!/bin/sh\nprintf '%s\\0' \"$@\" > \"$VL_SSH_ARGS\"\n").unwrap();
    make_executable(&bin.join("ssh"));
    let record = dir.join("ssh-args");
    let _ = std::fs::remove_file(&record);
    let mut command = Command::new("/bin/sh");
    command.arg("-c").arg(line).env_clear().env("PATH", &bin).env("VL_SSH_ARGS", &record);
    let (code, _, stderr) = run_to_end(command, Duration::from_secs(10));
    assert_eq!(code, Some(0), "the line ran the fake ssh: {stderr}");
    let raw = std::fs::read(&record).expect("the fake ssh recorded its arguments");
    let mut words: Vec<String> = raw.split(|b| *b == 0).map(|w| String::from_utf8(w.to_vec()).unwrap()).collect();
    if words.last().is_some_and(|w| w.is_empty()) {
        words.pop();
    }
    words
}

/// ssh の後ろの語をリモートと同じく空白でつなぎ、/bin/sh -c に読ませて、偽の tmux が受けた引数を返す(先頭の `-u` は外す)。
fn remote_tmux_args_of(remote_words: &[String], dir: &Path) -> Vec<String> {
    let joined = remote_words.join(" ");
    let record = dir.join("tmux-args");
    let _ = std::fs::remove_file(&record);
    let mut command = Command::new("/bin/sh");
    command.arg("-c").arg(&joined).env_clear().env("PATH", "/usr/bin:/bin").env("VL_TMUX_ARGS", &record);
    let (code, _, stderr) = run_to_end(command, Duration::from_secs(10));
    assert_eq!(code, Some(0), "the remote shell ran the fake tmux: {joined}: {stderr}");
    let raw = std::fs::read(&record).expect("the fake tmux recorded its arguments");
    let mut words: Vec<String> = raw.split(|b| *b == 0).map(|w| String::from_utf8(w.to_vec()).unwrap()).collect();
    if words.last().is_some_and(|w| w.is_empty()) {
        words.pop();
    }
    if words.first().is_some_and(|w| w == "-u") {
        words.remove(0);
    }
    words
}

fn fake_attach_tmux(dir: &Path) -> String {
    let odd = dir.join("bin dir 'q' $HOME");
    std::fs::create_dir_all(&odd).unwrap();
    let tmux = odd.join("tmux");
    std::fs::write(&tmux, "#!/bin/sh\nprintf '%s\\0' \"$@\" > \"$VL_TMUX_ARGS\"\n").unwrap();
    make_executable(&tmux);
    tmux.to_str().unwrap().to_string()
}

/// 契約4: 窓の root のホスト(SSH Machines に登録していなくても)で `ssh -t <ホスト> <tmux> attach-session -t '<ID>'`。
#[test]
fn ac108_2_the_attach_of_a_window_host_runs_ssh_t_host_and_tmux_attach_with_the_id() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let tmux = fake_attach_tmux(dir.path());
    for (uri, prefix) in [
        ("ssh://nas/home/me/notes", vec!["-t", "nas"]),
        ("ssh://alice@nas:2222/home/alice/notes", vec!["-t", "-p", "2222", "alice@nas"]),
    ] {
        let (host, _) = ssh_root_target(uri).unwrap_or_else(|e| panic!("{uri}: {e}"));
        let args = remote_attach_args(&host, &tmux, "$4", false).unwrap_or_else(|e| panic!("{uri}: {e}"));
        let ssh = ssh_args_of(&args, dir.path());
        assert!(ssh.len() > prefix.len(), "ssh got a remote command: {ssh:?}");
        assert_eq!(&ssh[..prefix.len()], prefix.as_slice(), "{uri}: ssh's options and destination");
        let remote = ssh[prefix.len()..].to_vec();
        assert!(remote.join(" ").contains("'$4'"), "the id is single-quoted for the remote shell: {remote:?}");
        assert_eq!(remote_tmux_args_of(&remote, dir.path()), ["attach-session", "-t", "$4"], "{uri}");

        let args = remote_attach_args(&host, &tmux, "$4", true).unwrap();
        let remote = ssh_args_of(&args, dir.path())[prefix.len()..].to_vec();
        assert_eq!(remote_tmux_args_of(&remote, dir.path()), ["attach-session", "-d", "-t", "$4"], "{uri}: Open and Detach Others → -d");
    }
}

/// 契約1・4・16: 登録したホストか、呼んだ窓の root のホストと字面で同じもの。ssh がオプションに読む `-…` は決して通さない。
#[test]
fn ac108_2_the_windows_own_host_passes_without_the_registration() {
    let none: Vec<String> = Vec::new();
    let registered: Vec<String> = ["work".to_string(), "-oProxyCommand=touch".to_string()].into();
    assert!(remote_tmux_host_allowed("nas", &none, Some("nas")).is_ok(), "the window's own host, not registered");
    assert!(remote_tmux_host_allowed("alice@nas:2222", &none, Some("alice@nas:2222")).is_ok());
    assert!(remote_tmux_host_allowed("work", &registered, None).is_ok(), "a registered host (the Dashboard) still passes");
    assert!(remote_tmux_host_allowed("work", &registered, Some("nas")).is_ok());
    assert!(remote_tmux_host_allowed("other", &registered, Some("nas")).is_err(), "neither registered nor the window's host");
    assert!(remote_tmux_host_allowed("nas", &none, None).is_err(), "a local root's window has no host of its own");
    assert!(remote_tmux_host_allowed("alice@nas", &none, Some("alice@nas:2222")).is_err(), "the host as written, not a cousin of it");
    assert!(remote_tmux_host_allowed("-oProxyCommand=touch", &registered, None).is_err(), "`-…` never passes, even registered");
    assert!(remote_tmux_host_allowed("-oProxyCommand=touch", &none, Some("-oProxyCommand=touch")).is_err(), "`-…` never passes, even as the window's host");
    assert!(remote_tmux_host_allowed("a b", &none, Some("a b")).is_err(), "not a host to hand to ssh");
}

/// 契約4: 開く(`tmux_open` の host)と表に出す(`tmux_reveal` の host)は、窓の root のホストを登録なしで受ける。
#[test]
fn ac108_2_tmux_open_and_reveal_take_the_windows_host() {
    let code = commands_tmux_code();
    let remote = remote_rs_code();
    let open = expanded_body(&code, &[&remote], "tmux_open", 3, &[]);
    assert!(open.contains("remote_tmux_host_allowed("), "tmux_open checks the host with remote_tmux_host_allowed");
    assert!(open.contains("ssh_root_target("), "with the window's own ssh host (from its root, in Rust)");
    assert!(open.contains("read_remote_hosts("), "and the registered hosts (the Dashboard's tabs)");
    assert!(open.contains("remote_attach_args(") && open.contains("register_remote("), "the attach is 要件98's");
    assert!(!open.contains("check_registered_host("), "registration only would refuse the window's own host: tmux_open must not reach check_registered_host");
    let reveal = expanded_body(&code, &[&remote], "tmux_reveal", 3, &[]);
    assert!(reveal.contains("locate_remote("), "a tab of this Vellis holding it is brought to the front");
    assert!(!reveal.contains("check_registered_host("), "tmux_reveal must not refuse the window's own host");
}

// ===========================================================================
// AC-108-3(契約5・6・16): 作る・終わらせるの決まった形のコマンド
// ===========================================================================

/// 契約5: 名前は要件95 契約5 の 2 で直したもの、名前とパスは一重引用。
#[test]
fn ac108_3_new_session_command_quotes_the_cleaned_name_and_the_path() {
    let cmd = remote_new_session_command("my work", "/home/me/notes", TmuxLaunch::Shell).expect("a name and a path");
    assert!(cmd.contains("new-session"), "{cmd}");
    assert!(cmd.contains("'my-work'"), "the cleaned name, single-quoted: {cmd}");
    assert!(!cmd.contains("my work"), "never the name as typed: {cmd}");
    assert!(cmd.contains("'/home/me/notes'"), "the path, single-quoted: {cmd}");

    let cmd = remote_new_session_command("it's", "/home/me/it's here", TmuxLaunch::Shell).unwrap();
    assert!(cmd.contains(r"'it'\''s'"), "`'` inside the quotes is written '\\'': {cmd}");
    assert!(cmd.contains(r"'/home/me/it'\''s here'"), "{cmd}");
}

#[test]
fn ac108_3_new_session_command_refuses_a_name_that_cleans_to_nothing() {
    for raw in ["", "   ", "...", ":.:", "-\n-"] {
        assert!(sanitize_tmux_session_name(raw).is_none(), "fixture: {raw:?} cleans to nothing");
        assert!(remote_new_session_command(raw, "/home/me/notes", TmuxLaunch::Shell).is_err(), "{raw:?} must be refused");
    }
}

/// 接続先に在る作業のフォルダ(一時フォルダの下の `rest`)。要件111 契約8・19 の後、作るコマンドは無いフォルダを断るので、
/// 動かして見るテストは本当に在るフォルダを渡す(期待は変えていない)。
fn existing_folder(base: &Path, rest: &str) -> String {
    let folder = base.join(rest);
    std::fs::create_dir_all(&folder).unwrap();
    folder.to_str().unwrap().to_string()
}

/// 契約5・16: `'`・`;`・`$()`・`` ` ``・空白・改行を含む名前やパスでも、リモートのシェルが読んだ後に tmux が受けるのは 1 語ずつ。
/// ほかには何も動かない(`touch` の跡が残らない)。tmux はログインシェルの PATH で見つける。作った ID を出す。
#[test]
fn ac108_3_new_session_command_run_by_sh_gives_tmux_the_name_and_the_path_as_one_word_each() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }
    let cases: [(&str, &str); 7] = [
        ("it's", "it's here"),
        ("a;touch${IFS}pwned1", "a;touch pwned2"),
        ("$(touch${IFS}pwned3)", "$(touch pwned4)"),
        ("`touch${IFS}pwned5`", "`touch pwned6`"),
        ("x'$(touch${IFS}pwned7)'", "x'$(touch pwned8)'"),
        ("\";touch${IFS}pwned9;\"", "line\nbreak"),
        ("メモ", "space dir/メモ"),
    ];
    let folders = tempfile::tempdir().unwrap();
    let mut problems: Vec<String> = Vec::new();
    for (raw, rest) in cases {
        let path = existing_folder(folders.path(), rest);
        let path = path.as_str();
        let clean = sanitize_tmux_session_name(raw).expect("fixture: the name keeps something");
        let cmd: String = match remote_new_session_command(raw, path, TmuxLaunch::Shell) {
            Ok(cmd) => cmd,
            Err(e) => {
                problems.push(format!("{raw:?} / {path:?}: refused: {e}"));
                continue;
            }
        };
        let run = run_on_fake_remote(&cmd);
        if !run.finished_on_its_own {
            problems.push(format!("{raw:?}: the command did not finish on its own"));
        }
        let news: Vec<&Vec<String>> = run.calls.iter().filter(|c| c.first().is_some_and(|w| w == "new-session")).collect();
        if news.len() != 1 {
            problems.push(format!("{raw:?}: one new-session call, got {:?}", run.calls));
            continue;
        }
        let call = news[0];
        if !call.iter().any(|w| w == "-d") {
            problems.push(format!("{raw:?}: the session is made detached (-d): {call:?}"));
        }
        if arg_after(call, "-s") != Some(clean.as_str()) {
            problems.push(format!("{raw:?}: tmux gets the cleaned name {clean:?} as one word after -s: {call:?}"));
        }
        if arg_after(call, "-c") != Some(path) {
            problems.push(format!("{raw:?}: tmux gets the path {path:?} as one word after -c: {call:?}"));
        }
        if !(arg_after(call, "-F") == Some("#{session_id}") && call.iter().any(|w| w == "-P")) {
            problems.push(format!("{raw:?}: the session's id is printed (-P -F '#{{session_id}}'): {call:?}"));
        }
        if !run.stdout.contains("$42") {
            problems.push(format!("{raw:?}: the id tmux answered ($42) is in the output: {:?}", run.stdout));
        }
        let pwned: Vec<&String> = run.home_entries.iter().filter(|e| e.contains("pwned")).collect();
        if !pwned.is_empty() {
            problems.push(format!("{raw:?} / {path:?}: something else ran on the remote: {pwned:?}"));
        }
    }
    assert!(problems.is_empty(), "{}", problems.join("\n"));
}

/// 契約5・16: 起動するのは `TmuxLaunch` の 3 つだけ(shell は何も起動しない・claude は `claude`・codex は `codex` の語)。
#[test]
fn ac108_3_only_the_three_launch_words_start_anything() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }
    let words = |run: &ShRun| -> BTreeSet<String> { run.calls.iter().flatten().cloned().collect() };
    let folders = tempfile::tempdir().unwrap();
    let notes = existing_folder(folders.path(), "notes");
    let shell = run_on_fake_remote(&remote_new_session_command("work", &notes, TmuxLaunch::Shell).unwrap());
    let shell_words = words(&shell);
    assert!(!shell_words.contains("claude") && !shell_words.contains("codex"), "a shell session starts nothing: {:?}", shell.calls);
    assert!(
        !shell.calls.iter().any(|c| c.first().is_some_and(|w| w == "send-keys")),
        "nothing is typed into a shell session: {:?}",
        shell.calls
    );

    let claude = run_on_fake_remote(&remote_new_session_command("work", &notes, TmuxLaunch::Claude).unwrap());
    assert!(words(&claude).contains("claude"), "Claude Code starts with the word `claude`: {:?}", claude.calls);
    assert!(!words(&claude).contains("codex"), "{:?}", claude.calls);

    let codex = run_on_fake_remote(&remote_new_session_command("work", &notes, TmuxLaunch::Codex).unwrap());
    assert!(words(&codex).contains("codex"), "Codex starts with the word `codex`: {:?}", codex.calls);
    assert!(!words(&codex).contains("claude"), "{:?}", codex.calls);

    for (label, run) in [("shell", &shell), ("claude", &claude), ("codex", &codex)] {
        assert!(run.finished_on_its_own, "{label}: the command finishes on its own");
        let news = run.calls.iter().filter(|c| c.first().is_some_and(|w| w == "new-session")).count();
        assert_eq!(news, 1, "{label}: one new session: {:?}", run.calls);
    }
}

/// 契約6: `kill-session -t '<ID>'`。ID の形でなければ組まない。
#[test]
fn ac108_3_kill_session_command_targets_a_quoted_id_and_refuses_anything_else() {
    let cmd = remote_kill_session_command("$4").expect("an id");
    assert!(cmd.contains("kill-session"), "{cmd}");
    assert!(cmd.contains("'$4'"), "the id, single-quoted (`$4` would be a positional parameter): {cmd}");
    for id in ["", "$", "4", "$4x", "$4; rm -rf ~", "'$4'", "main", "$(touch x)", "-t"] {
        assert!(remote_kill_session_command(id).is_err(), "{id:?} must be refused (an id only)");
    }
}

#[test]
fn ac108_3_kill_session_command_run_by_sh_ends_exactly_that_id() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }
    let run = run_on_fake_remote(&remote_kill_session_command("$12").unwrap());
    assert!(run.finished_on_its_own);
    let kills: Vec<&Vec<String>> = run.calls.iter().filter(|c| c.first().is_some_and(|w| w == "kill-session")).collect();
    assert_eq!(kills.len(), 1, "one kill-session call: {:?}", run.calls);
    assert_eq!(*kills[0], ["kill-session", "-t", "$12"],"tmux gets the id as is (found on the login shell's PATH)");
}

/// 契約2・16: 組み立てる関数はホストを受け取らない(ホストは接続の行き先で、コマンドの中には入らない)。
#[test]
fn ac108_3_the_commands_take_no_host() {
    let remote = remote_rs_code();
    let new_params = squash(&fn_params_opt(&remote, "remote_new_session_command").expect("remote.rs defines remote_new_session_command"));
    assert_eq!(new_params.split(',').filter(|p| !p.is_empty()).count(), 3, "name, path, launch only: {new_params}");
    assert!(new_params.contains(":TmuxLaunch"), "the launch is the 3-value enum: {new_params}");
    let kill_params = squash(&fn_params_opt(&remote, "remote_kill_session_command").expect("remote.rs defines remote_kill_session_command"));
    assert_eq!(kill_params.split(',').filter(|p| !p.is_empty()).count(), 1, "the session id only: {kill_params}");
    for params in [&new_params, &kill_params] {
        assert!(!params.contains("host"), "no host goes into the command: {params}");
    }
}

/// 契約5・6・7: ssh の root の窓の作る・終わらせるは、窓のホストで決まった形のコマンドを 15 秒の上限(`run_fixed_command`)で回す。
#[test]
fn ac108_3_tmux_new_session_and_kill_session_run_the_fixed_commands_on_the_windows_host() {
    let code = commands_tmux_code();
    let remote = remote_rs_code();

    let new_params = squash(&command_params(&code, "tmux_new_session"));
    assert!(new_params.contains("name:String") && new_params.contains("launch:TmuxLaunch"), "{new_params}");
    for forbidden in ["host:", "path:", "root:", "remote:"] {
        assert!(!new_params.contains(forbidden), "tmux_new_session decides the host and the path in Rust (契約5・16): {new_params}");
    }
    let new_text = expanded_body(&code, &[&remote], "tmux_new_session", 3, &[]);
    for needle in ["ssh_root_target(", "remote_new_session_command(", "run_fixed_command(", "session_exists_message("] {
        assert!(new_text.contains(needle), "tmux_new_session on an ssh root reaches `{needle}`");
    }
    assert!(!new_text.contains("check_registered_host("), "the window's own host needs no registration");
    assert!(
        !fn_body(&code, "tmux_new_session").contains("TMUX_REMOTE_ROOT_MESSAGE"),
        "an ssh root's window makes the session on its machine (no longer refused)"
    );

    let kill_params = squash(&command_params(&code, "tmux_kill_session"));
    assert!(kill_params.contains("session:String"), "{kill_params}");
    assert!(kill_params.contains("remote:Option<bool>"), "tmux_kill_session takes `remote: Option<bool>` (the panel of an ssh root): {kill_params}");
    for forbidden in ["host:", "path:", "id:"] {
        assert!(!kill_params.contains(forbidden), "the page sends the name and a boolean only (契約16): {kill_params}");
    }
    let kill_text = expanded_body(&code, &[&remote], "tmux_kill_session", 3, &[]);
    for needle in ["ssh_root_target(", "parse_remote_tmux_output(", "remote_kill_session_command(", "run_fixed_command(", "end_session("] {
        assert!(kill_text.contains(needle), "tmux_kill_session reaches `{needle}`");
    }
    assert!(!kill_text.contains("check_registered_host("), "the window's own host needs no registration");
}

/// 要件113 ステージ2 で改めた(2026-12-23・仕様の変更に合わせる=後回しにしていた機能を足した。根拠= req-113.md 契約8・AC-113-7、
/// req-116.md (g))。
/// 前: `ac108_3_renaming_stays_refused_for_an_ssh_root`= ssh の root では `TMUX_REMOTE_ROOT_MESSAGE` で断る。
/// 後: 断らず、窓の root のホスト(`ssh_root_target(`)で決まった形のコマンドを回して改名する。ホストの登録は要らず、ページから host を
/// 受けないこと(契約16)は、作る・終わらせると同じ。
#[test]
fn ac108_3_renaming_runs_on_the_machine_of_an_ssh_root() {
    let code = commands_tmux_code();
    let remote = remote_rs_code();
    assert!(
        !fn_body(&code, "tmux_rename_session").contains("TMUX_REMOTE_ROOT_MESSAGE"),
        "tmux_rename_session no longer refuses an ssh root"
    );
    let text = expanded_body(&code, &[&remote], "tmux_rename_session", 3, &[]);
    for needle in ["ssh_root_target(", "run_fixed_command("] {
        assert!(text.contains(needle), "tmux_rename_session on an ssh root reaches `{needle}`");
    }
    assert!(!text.contains("check_registered_host("), "the window's own host needs no registration");
    let params = squash(&command_params(&code, "tmux_rename_session"));
    for forbidden in ["host:", "path:", "id:", "remote:"] {
        assert!(!params.contains(forbidden), "the page sends the two names only (契約16): {params}");
    }
}

// ===========================================================================
// AC-108-6(契約9): 起動し直し・reload の付け直し
// ===========================================================================

/// 契約9: リモートの tmux のタブ(中身に host)は `tmux_open` の host で付け直す。窓の root のホストなら登録なしで付き、
/// 無くなっていれば要件95 契約8 と同じ 1 行(`session_gone_message`)で空のタブに戻る。
#[test]
fn ac108_6_reattaching_a_remote_tab_of_an_ssh_root_window_needs_no_registration() {
    let code = commands_tmux_code();
    let remote = remote_rs_code();
    let params = squash(&command_params(&code, "tmux_open"));
    assert!(params.contains("host:Option<String>"), "the tab sends its host back: {params}");
    let text = expanded_body(&code, &[&remote], "tmux_open", 3, &[]);
    assert!(text.contains("remote_tmux_host_allowed(") && text.contains("ssh_root_target("), "the window's own host passes");
    assert!(!text.contains("check_registered_host("), "registration only would leave the tab of an unregistered window host empty");
    assert!(text.contains("session_gone_message("), "a session gone reads the fixed line (the tab becomes empty)");
    assert!(text.contains("REMOTE_TMUX_NOT_INSTALLED_MESSAGE"), "no tmux on that machine reads the fixed line");
    assert!(text.contains("remote_tmux_failure_message("), "can't connect: 要件98's line (the tab is kept and tried again)");
}

// ===========================================================================
// AC-108-7(契約10): Dashboard の道と command の一覧は変えない
// ===========================================================================

/// 契約10: Dashboard の SSH のマシン(`host`)は今のまま登録したものだけ・この Mac の組(`roots`)も今のまま。
/// 要件129 で改めた(2026-12-22・仕様の変更に合わせる=機能を削った。根拠= req-129.md 契約3 の 1・3): Dashboard の区画を外したので、
/// 前= `tmux_list` が `list_remote(`(登録したマシンを `check_registered_host(` で確かめ `build_remote_dashboard_groups(` で組にする)を
/// 窓の root より先に決め、`build_dashboard_groups(` でこの Mac の組を作る・後= その道が無く(`list_remote(`・`build_dashboard_groups(`・
/// `build_remote_dashboard_groups(` に届かない)、窓の root を読んでパネルの行を作る道(`window_root(`・`build_rows(`)は今のまま。
#[test]
fn ac108_7_the_panels_way_stays_and_the_dashboards_way_is_gone() {
    let code = commands_tmux_code();
    let body = fn_body(&code, "tmux_list");
    for gone in ["list_remote(", "build_dashboard_groups(", "build_remote_dashboard_groups(", "dashboard_known_roots("] {
        assert!(!body.contains(gone), "tmux_list no longer answers the Dashboard (要件129): {gone}");
    }
    assert!(body.contains("window_root("), "tmux_list still reads the window's root");
    assert!(body.contains("build_rows("), "a local root's panel rows are unchanged");
}

/// lessons.md「Tauri command を足す要件は generate_handler! の一覧を固定するテストを棚卸し」: 新しい command は足さない。
#[test]
fn ac108_7_no_new_command_is_registered() {
    let lists = generate_handler_lists(&lib_rs_code());
    assert_eq!(lists.len(), 2, "the two handler lists of lib.rs");
    let expected: BTreeSet<&str> =
        ["tmux_list", "tmux_new_session", "tmux_open", "tmux_kill_session", "tmux_scroll", "tmux_reveal", "tmux_rename_session", "tmux_pane_path"]
            .into_iter()
            .collect();
    for list in &lists {
        let tmux: BTreeSet<&str> = list.iter().map(String::as_str).filter(|n| n.starts_with("tmux_")).collect();
        assert_eq!(tmux, expected, "the tmux commands stay the same 8: {list:?}");
        for name in &expected {
            assert_eq!(list.iter().filter(|n| n.as_str() == *name).count(), 1, "{name} once");
        }
    }
}
