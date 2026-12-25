//! 要件120 の受け入れテスト — /code-review(2026-12-20・63f0ccfd)の指摘を受けた追加(Rust の側)。フロントの側は
//! src/lib/terminal-remote-drop.review.acceptance.test.ts と src/components/TerminalView.remote-drop.wiring.test.ts の末尾の describe。
//!
//! 持ち場:
//! - (重要) 契約1 ③「前面のプロセスが ssh で **行き先の分かる** タブ」: 接続先を変えるオプション(`-p`・`-l`・`-J`・`-F`・`-i`・`-o`)が
//!   付いた ssh(`ssh -p 2222 dev`)は、Vellis の接続(`ssh -G dev`)では同じ所へ行けるか分からない。送らずに
//!   `Cannot tell which host to send to.` を返す(dev:22 へ誤って送らない)。タブの名前・窓のタイトル(要件107)は今のまま `ssh: dev`
//! - (軽) 窓の root が `file://` の無い生の絶対パスでも、一覧の行を「手元」として読む(window_root_uri の initial_args.root のとき)
//! - (軽) decode_drop_request は、ヘッダーに書かれた大きさの合計が 100MB を超えたら、中身を複製する前に上限の文言で Err
//!
//! ## 実装への契約(test-writer 2026-12-20 周回3。implementer はこれに従う)
//! `vellis_lib::terminal::ssh_host`(SshHost の形・ssh_destination・ssh_host_from_process・ssh_hosts_of は今のまま=要件107 のテストを変えない):
//! ```ignore
//! /// ssh の引数(argv[0] を含む。見ない)に、接続先を変えるオプションがあるか。true のとき:
//! ///   - `-p`・`-l`・`-J`・`-F`・`-i`・`-o` のどれか(値が離れていても `-p 2222`、くっついていても `-p2222`・`-oPort=2222`、
//! ///     値を取らない旗とまとめても `-Ap 2222`)。OpenSSH は接続先のすぐ後ろのオプションも読むので `dev -p 2222` も
//! ///   - 接続先が `ssh://` の形でポートが付いている(`ssh://dev:2222`。ssh_destination はポートを落とす)
//! /// false のとき: 接続先を変えない旗・オプション(`-t`・`-A`・`-v`・`-4`・`-C`・`-L <転送>`・`-c <暗号>` など)だけ、
//! ///   接続先の後ろのコマンドの中の `-l` など(`dev ls -l`)、`--` の後ろ。
//! pub fn ssh_destination_unclear(argv: &[String]) -> bool;
//! ```
//! `vellis_lib::terminal::session::TerminalManager`:
//! ```ignore
//! /// 窓 `owner` のターミナルの前面の ssh(ssh_hosts_of と同じ見方・同じ uid の確かめ)のうち、ssh_destination_unclear が true のものの
//! /// 行き先(ssh_host_from_process と同じに整えた SshHost)。順は決めない。ssh_hosts_of の答えは変えない(タイトルは今のまま出る)。
//! pub fn ssh_unclear_hosts_of(&self, owner: &str) -> Vec<SshHost>;
//! ```
//! `vellis_lib::terminal::remote_drop`:
//! ```ignore
//! pub const UNCLEAR_HOST_MESSAGE: &str = "Cannot tell which host to send to.";   // ページの UNCLEAR_HOST_MESSAGE と同じ
//! /// `target` が、`unclear`(ssh_unclear_hosts_of の答え)のどれかから ③ が作る行き先(user があれば `user@host`、無ければ `host`)と
//! /// 文字どおり同じか。root の `user@host:port`(ポート付き)や別の user のものは同じでない。
//! pub fn drop_host_unclear(target: &str, unclear: &[SshHost]) -> bool;
//! ```
//! - `commands/terminal_remote_drop.rs` の行き先の確かめ(checked_host)は、`ssh_unclear_hosts_of(label)` を `drop_host_unclear` に渡し、
//!   true なら drop_host_allowed より前に `Err(UNCLEAR_HOST_MESSAGE)` を返す(何も読まず・つながない)。ただし、行き先がその窓の
//!   `ssh://` の root(①)か登録のホスト(②)として許されるものなら断らない(acceptance_req120_review2.rs の 5。①② に数えるのは、
//!   ページがそのタブを ①② と示したときだけ= acceptance_req120_review3.rs)
//! - `read_local_drop_files(root_uri, …)`: root が `file://<絶対パス>` のほか、`/` で始まる生の絶対パスでも手元の root として読む
//!   (下にあるものだけ読む決まりは今のまま)。`ssh://`・相対パス・空・None は今のまま Err
//! - `decode_drop_request`: ヘッダーの大きさの合計が DROP_MAX_TOTAL_BYTES を超えたら(中身の長さと合うかを見る前に)
//!   `Err("Files over 100 MB in total cannot be sent.")`(check_drop_total の文言と同じ。ページはこの 1 行をそのまま出す)。ちょうどは通る
//!
//! ## 赤の源
//! `ssh_destination_unclear`・`ssh_unclear_hosts_of`・`drop_host_unclear`・`UNCLEAR_HOST_MESSAGE` が無いので、このバイナリはコンパイルで赤。
//! 生のパスの root と decode の上限は、今の実装ではそれぞれ Err(Unsupported)・Ok / 「合わない」の Err なので赤。
//!
//! ## 判断の記録(test-writer 2026-12-20 周回3)
//! - SshHost に欄を足さない: 要件107 のテストが `SshHost { host, user }` の文字面と JSON の形・`ssh_hosts_of` の答えを固定している。
//!   ドロップ用の別の判定(ssh_destination_unclear・ssh_unclear_hosts_of)にした。ページには新しい知らせの道を作らず(command を足すと
//!   要件107・120 の登録の数のテストが変わる)、Rust が送る前に断り、ページはその 1 行をそのまま出す(進みの表示は一瞬出る)
//! - 同じ窓に `ssh dev`(オプション無し)と `ssh -p 2222 dev` の両方があると、`dev` へは送らない(どちらのタブか Rust には分からない。
//!   誤って送るより断る側)。窓の ssh の root のターミナル自身(Vellis が `ssh -t -p <port> user@host` で動かす)は、root の行き先が
//!   `user@host:port` なので同じにならず、断られない
//! - 「接続先を変える」は指摘に挙がった 6 つ(`-p -l -J -F -i -o`)と URI のポートだけを固定した。`-S`・`-P`・`-B`・`-b` などは固定しない。
//!   `-c`(暗号)・`-L`(転送)は行き先を変えないので false に固定した(テストの偽の ssh が `-c` を bash の旗として使う)
//! - 接続先の後ろのオプション(`dev -p 2222`)は OpenSSH が読む(ssh.c は接続先の後でオプションを読み直す)ので true。コマンドが始まった
//!   後ろ(`dev ls -l`)は false

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use vellis_lib::errors::FsError;
use vellis_lib::fs::ssh_drop::{check_drop_total, DROP_MAX_TOTAL_BYTES};
use vellis_lib::terminal::remote_drop::{decode_drop_request, drop_host_unclear, read_local_drop_files, UNCLEAR_HOST_MESSAGE};
use vellis_lib::terminal::session::{SpawnSpec, TerminalManager};
use vellis_lib::terminal::ssh_host::{ssh_destination, ssh_destination_unclear, ssh_host_from_process, SshHost};
use vellis_lib::terminal::{terminal_env, TerminalEnvContext, FALLBACK_LANG};

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

fn argv(words: &[&str]) -> Vec<String> {
    words.iter().map(|w| w.to_string()).collect()
}

fn host(name: &str, user: Option<&str>) -> SshHost {
    SshHost { host: name.to_string(), user: user.map(str::to_string) }
}

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

const TOO_LARGE: &str = "Files over 100 MB in total cannot be sent.";

// ---------------------------------------------------------------------------
// (重要) 契約1 ③ — 接続先を変えるオプションの付いた ssh は行き先が分からない
// ---------------------------------------------------------------------------

/// 1. `-p -l -J -F -i -o`(離れた値・くっついた値・まとめた旗)と、接続先の後ろのオプション・URI のポートは「分からない」。
#[test]
fn ac120_1_ssh_with_options_that_change_the_connection_is_unclear() {
    let unclear: &[&[&str]] = &[
        &["ssh", "-p", "2222", "dev"],
        &["ssh", "-p2222", "dev"],
        &["ssh", "-l", "bob", "dev"],
        &["ssh", "-lbob", "dev"],
        &["ssh", "-J", "jump", "dev"],
        &["ssh", "-F", "/tmp/other_config", "dev"],
        &["ssh", "-i", "~/.ssh/other_key", "dev"],
        &["ssh", "-o", "Port=2222", "dev"],
        &["ssh", "-oPort=2222", "dev"],
        &["ssh", "-o", "ServerAliveInterval=30", "dev"],
        &["ssh", "-Ap", "2222", "dev"],
        &["ssh", "-t", "-v", "-p", "2222", "alice@dev"],
        &["/usr/bin/ssh", "-i", "key", "alice@dev", "tmux", "attach"],
        &["ssh", "dev", "-p", "2222"],
        &["ssh", "alice@dev", "-l", "bob"],
        &["ssh", "ssh://dev:2222"],
        &["ssh", "ssh://alice@dev:2222/"],
    ];
    for words in unclear {
        assert!(ssh_destination_unclear(&argv(words)), "{words:?}: where it connects cannot be told from the destination alone");
    }
}

/// 2. 接続先を変えない旗・オプションだけ、コマンドの中の `-l`、`--` の後ろ、ポートの無い URI は「分かる」(今のまま送る)。
#[test]
fn ac120_1_ssh_without_such_options_is_clear() {
    let clear: &[&[&str]] = &[
        &["ssh", "dev"],
        &["ssh", "alice@dev"],
        &["ssh", "-t", "dev"],
        &["ssh", "-tt", "dev"],
        &["ssh", "-A", "-v", "-4", "-C", "dev"],
        &["ssh", "-L", "8080:localhost:80", "dev"],
        &["ssh", "-c", "aes128-ctr", "dev"],
        &["ssh", "dev", "ls", "-l"],
        &["ssh", "-t", "dev", "tmux", "attach", "-t", "work"],
        &["ssh", "--", "dev"],
        &["ssh", "ssh://dev"],
        &["ssh", "ssh://alice@dev/"],
    ];
    for words in clear {
        assert!(!ssh_destination_unclear(&argv(words)), "{words:?}: the destination tells where it connects");
    }
}

/// 3. 要件107 の行き先とタイトルは今のまま(オプションが付いていてもタブは `ssh: dev`)。分からないかどうかは別の判定。
#[test]
fn ac120_1_the_tab_still_shows_the_host_of_an_unclear_ssh() {
    let words = argv(&["ssh", "-p", "2222", "alice@dev"]);
    assert_eq!(ssh_destination(&words), Some(host("dev", Some("alice"))));
    assert_eq!(ssh_host_from_process("ssh", &words), Some(host("dev", Some("alice"))));
    assert!(ssh_destination_unclear(&words));
}

/// 4. drop_host_unclear: ③ がそのタブから作る行き先(`user@host` / `host`)と同じときだけ true。root のポート付き・別の user は false。
#[test]
fn ac120_1_a_target_from_an_unclear_ssh_is_recognised() {
    let p_dev = [host("dev", None)];
    let p_alice = [host("dev", Some("alice"))];
    assert!(drop_host_unclear("dev", &p_dev), "`ssh -p 2222 dev` / `ssh -l bob dev` → ③ would send to `dev`");
    assert!(drop_host_unclear("alice@dev", &p_alice), "`ssh -p 2222 alice@dev` → ③ would send to `alice@dev`");
    assert!(drop_host_unclear("dev", &[host("other", None), host("dev", None)]), "any of them");
    assert!(!drop_host_unclear("dev", &p_alice), "another destination as typed (e.g. a tmux tab's `dev`)");
    assert!(!drop_host_unclear("alice@dev", &p_dev), "another destination as typed");
    assert!(!drop_host_unclear("alice@dev:2222", &p_alice), "the ssh root's own terminal (`ssh -t -p 2222 alice@dev`): the root's target has the port");
    assert!(!drop_host_unclear("dev:2222", &p_dev), "with the port written, it is the root's or a registered machine's");
    assert!(!drop_host_unclear("dev", &[]), "no unclear ssh");
}

/// 5. 知らせの文言(ページの UNCLEAR_HOST_MESSAGE と同じ)。
#[test]
fn ac120_1_the_unclear_message() {
    assert_eq!(UNCLEAR_HOST_MESSAGE, "Cannot tell which host to send to.");
}

// --- 前面のプロセス(PTY の上で本当に動かす。acceptance_req107.rs と同じ作り) ---

const PROMPT_TIMEOUT: Duration = Duration::from_secs(10);
const WAIT: Duration = Duration::from_secs(8);

struct Capture {
    out: Arc<Mutex<Vec<u8>>>,
    _exit: mpsc::Receiver<i32>,
}

impl Capture {
    fn text(&self) -> String {
        String::from_utf8_lossy(&self.out.lock().unwrap()).into_owned()
    }
}

fn wait_until(timeout: Duration, mut f: impl FnMut() -> bool) -> bool {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if f() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    f()
}

fn sh_env(cwd: &Path) -> Vec<(String, String)> {
    let cwd = cwd.to_string_lossy().into_owned();
    let base = std::env::vars().filter(|(k, _)| k != "PS1").chain(std::iter::once(("PS1".to_string(), "$ ".to_string())));
    terminal_env(base, &TerminalEnvContext { cwd: &cwd, app_version: "test" }, || FALLBACK_LANG.to_string())
}

fn spawn_sh(mgr: &TerminalManager, owner: &str, cwd: &Path) -> (u32, Capture) {
    let out = Arc::new(Mutex::new(Vec::new()));
    let sink = out.clone();
    let (tx, rx) = mpsc::channel();
    let id = mgr
        .spawn(
            owner,
            SpawnSpec { program: PathBuf::from("/bin/sh"), args: Vec::new(), cwd: cwd.to_path_buf(), env: sh_env(cwd), cols: 80, rows: 24 },
            Box::new(move |bytes| sink.lock().unwrap().extend_from_slice(&bytes)),
            Box::new(move |code| {
                let _ = tx.send(code);
            }),
        )
        .expect("spawn on a PTY");
    let cap = Capture { out, _exit: rx };
    assert!(wait_until(PROMPT_TIMEOUT, || cap.text().contains("$ ")), "the prompt appears: {:?}", cap.text());
    (id, cap)
}

/// `ssh` という名のシンボリックリンク(先は /bin/bash。ネットワークにはつながない)。bash には `-c` が旗(後ろはコマンドの文字と $0…)、
/// ssh の読み方では `-c` が値を取るので、`-c 'sleep 30; :' -p 2222 alice@mini` の接続先は alice@mini で `-p` が付く。
fn fake_ssh(dir: &Path) -> PathBuf {
    let link = dir.join("ssh");
    std::os::unix::fs::symlink("/bin/bash", &link).expect("symlink ssh -> /bin/bash");
    link
}

/// 6. 前面の ssh に `-p` が付いたセッションだけが ssh_unclear_hosts_of に出る(付いていないものは出ない)。ssh_hosts_of(タイトル)は両方とも今のまま。
#[test]
fn ac120_1_the_window_s_unclear_ssh_destinations_are_found() {
    let dir = tempfile::Builder::new().prefix("vellis-req120-unclear").tempdir().expect("tempdir");
    let ssh = fake_ssh(dir.path());
    let mgr = TerminalManager::new();
    let (with_port, cap1) = spawn_sh(&mgr, "main", dir.path());
    let (plain, cap2) = spawn_sh(&mgr, "main", dir.path());
    assert!(mgr.ssh_unclear_hosts_of("main").is_empty(), "waiting shells are not ssh");

    mgr.write("main", with_port, format!("'{}' -c 'sleep 30; :' -p 2222 alice@mini\n", ssh.display()).as_bytes()).expect("type");
    mgr.write("main", plain, format!("'{}' -c 'sleep 30; :' work\n", ssh.display()).as_bytes()).expect("type");
    let both = |m: &TerminalManager| m.ssh_hosts_of("main").len() == 2;
    assert!(
        wait_until(WAIT, || both(&mgr)),
        "both foreground ssh are found for the titles (要件107 のまま): {:?} / {:?} / {:?}",
        mgr.ssh_hosts_of("main"),
        cap1.text(),
        cap2.text()
    );
    assert_eq!(mgr.ssh_hosts_of("main").get(&with_port), Some(&host("mini", Some("alice"))), "the tab is still `ssh: mini`");
    assert_eq!(mgr.ssh_hosts_of("main").get(&plain), Some(&host("work", None)));

    let unclear: HashSet<(String, Option<String>)> = mgr.ssh_unclear_hosts_of("main").into_iter().map(|h| (h.host, h.user)).collect();
    assert_eq!(
        unclear,
        HashSet::from([("mini".to_string(), Some("alice".to_string()))]),
        "only the ssh with -p is unclear (the plain one is not)"
    );
    assert!(mgr.ssh_unclear_hosts_of("vellis-2").is_empty(), "another window does not see this window's sessions");

    mgr.write("main", with_port, b"\x03").expect("Control + C");
    mgr.write("main", plain, b"\x03").expect("Control + C");
    assert!(wait_until(WAIT, || mgr.ssh_unclear_hosts_of("main").is_empty()), "gone once ssh ends: {:?}", mgr.ssh_unclear_hosts_of("main"));
}

// --- command の配線(ソースの走査。acceptance_req120_command.rs と同じ作り) ---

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

/// 7. command は窓の分からない ssh の行き先を ssh_unclear_hosts_of で取り、drop_host_unclear が true なら drop_host_allowed より前に
///    UNCLEAR_HOST_MESSAGE で断る。ただし行き先がその窓の ssh:// の root(①)か登録のホスト(②)なら断らない
///    (acceptance_req120_review2.rs の 5。①② に数えるのはページがそのタブを ①② と示したときだけ= acceptance_req120_review3.rs)。
#[test]
fn ac120_1_the_commands_refuse_an_unclear_target_before_allowing_it() {
    let code = code_of("src/commands/terminal_remote_drop.rs");
    assert!(!code.is_empty(), "src/commands/terminal_remote_drop.rs exists");
    for needle in ["ssh_unclear_hosts_of(", "drop_host_unclear(", "UNCLEAR_HOST_MESSAGE"] {
        assert!(code.contains(needle), "src/commands/terminal_remote_drop.rs uses {needle}");
    }
    let unclear = code.find("drop_host_unclear(").unwrap();
    let allowed = code.find("drop_host_allowed(").expect("drop_host_allowed( is still called");
    assert!(unclear < allowed, "the unclear check comes before drop_host_allowed (only the window's own root / a registered host, for a tab the page names as such, lets it through)");
}

// ---------------------------------------------------------------------------
// (軽) 窓の root が file:// の無い生の絶対パスでも、一覧の行は手元として読む
// ---------------------------------------------------------------------------

struct Tree {
    _dir: tempfile::TempDir,
    root: PathBuf,
    outside: PathBuf,
}

fn tree() -> Tree {
    let dir = tempfile::tempdir().expect("tempdir");
    let root = dir.path().join("proj");
    let outside = dir.path().join("outside");
    std::fs::create_dir_all(root.join("sub")).unwrap();
    std::fs::create_dir_all(&outside).unwrap();
    std::fs::write(root.join("a b.png"), [1u8, 2, 3]).unwrap();
    std::fs::write(outside.join("secret.txt"), "secret").unwrap();
    Tree { _dir: dir, root, outside }
}

fn p(path: PathBuf) -> String {
    path.to_string_lossy().into_owned()
}

/// 8. root が `/…` の生のパス(initial_args.root)でも、下のファイルは読み・フォルダは folders・外のものは unreadable(今の決まりのまま)。
#[test]
fn ac120_7_a_raw_absolute_root_is_a_local_root() {
    let t = tree();
    let raw_root = p(t.root.clone());
    assert!(raw_root.starts_with('/'), "a raw absolute path: {raw_root}");
    let paths = vec![p(t.root.join("a b.png")), p(t.root.join("sub")), p(t.outside.join("secret.txt"))];
    let read = read_local_drop_files(Some(raw_root.as_str()), &paths).expect("a raw absolute root is local");
    assert_eq!(read.files.iter().map(|f| (f.name.as_str(), f.bytes.as_slice())).collect::<Vec<_>>(), vec![("a b.png", &[1u8, 2, 3][..])]);
    assert_eq!(read.folders, vec!["sub".to_string()]);
    assert_eq!(read.unreadable, vec!["secret.txt".to_string()], "outside the root is still not read");
    let with_slash = format!("{raw_root}/");
    assert!(read_local_drop_files(Some(with_slash.as_str()), &[p(t.root.join("a b.png"))]).is_ok(), "a trailing / makes no difference");
}

/// 9. 相対パス・空の root・ssh の root は今のまま読まない。
#[test]
fn ac120_7_other_roots_are_still_not_local() {
    let t = tree();
    let paths = vec![p(t.root.join("a b.png"))];
    for root in ["proj", "", "ssh://alice@devbox/home/alice", "relative/proj"] {
        assert!(read_local_drop_files(Some(root), &paths).is_err(), "{root:?} is not a local root");
    }
}

// ---------------------------------------------------------------------------
// (軽) decode_drop_request — 書かれた大きさの合計が 100MB を超えたら、中身を複製する前に上限の文言で断る
// ---------------------------------------------------------------------------

fn header_body(header: &str, contents_len: usize) -> Vec<u8> {
    let mut out = (header.len() as u32).to_be_bytes().to_vec();
    out.extend_from_slice(header.as_bytes());
    out.resize(out.len() + contents_len, 0);
    out
}

/// 10. 書かれた合計が上限を超えたら、中身が付いていなくても(長さが合わなくても)上限の文言で Err。
#[test]
fn ac120_5_a_declared_total_over_100_mb_is_refused_with_the_limit_s_words() {
    let over = DROP_MAX_TOTAL_BYTES + 1;
    let half = DROP_MAX_TOTAL_BYTES / 2 + 1;
    let cases = [
        format!(r#"{{"host":"dev","files":[{{"name":"big.mov","size":{over}}}]}}"#),
        format!(r#"{{"host":"dev","files":[{{"name":"a","size":{half}}},{{"name":"b","size":{half}}}]}}"#),
        format!(r#"{{"host":"dev","files":[{{"name":"a","size":{}}},{{"name":"b","size":{}}}]}}"#, u64::MAX, 1),
    ];
    for header in &cases {
        match decode_drop_request(&header_body(header, 0)) {
            Err(e) => assert_eq!(e, TOO_LARGE, "{header}: the limit's words (the page shows this line as it is)"),
            Ok(_) => panic!("{header}: must be refused"),
        }
    }
    match check_drop_total(&[over]) {
        Err(FsError::FileTooLarge(m)) => assert_eq!(m, TOO_LARGE, "the same words as check_drop_total"),
        other => panic!("check_drop_total over the limit: {other:?}"),
    }
}

/// 11. 中身が本当に付いていても、超えたら Err(上限の文言)。ちょうど 100MB は通る。
#[test]
fn ac120_5_a_full_body_over_100_mb_is_refused_and_exactly_100_mb_decodes() {
    let exact = DROP_MAX_TOTAL_BYTES;
    let header_exact = format!(r#"{{"host":"dev","files":[{{"name":"big.bin","size":{exact}}}]}}"#);
    let header_over = format!(r#"{{"host":"dev","files":[{{"name":"big.bin","size":{}}}]}}"#, exact + 1);
    assert_eq!(header_exact.len(), header_over.len(), "the same header length (so one body is reused)");
    let mut body = header_body(&header_exact, exact as usize);
    {
        let req = decode_drop_request(&body).expect("exactly 100 MB decodes");
        assert_eq!(req.files.len(), 1);
        assert_eq!(req.files[0].bytes.len() as u64, exact);
    }
    body[4..4 + header_over.len()].copy_from_slice(header_over.as_bytes());
    body.push(0);
    match decode_drop_request(&body) {
        Err(e) => assert_eq!(e, TOO_LARGE),
        Ok(req) => panic!("over 100 MB must be refused, decoded {} files", req.files.len()),
    }
}
