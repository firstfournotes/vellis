//! 要件120(リモートのターミナルにファイルを落とすと、そのホストへ送ってリモートのパスを貼る)の受け入れテスト — 周回2 の Rust の側:
//! Tauri の command 2 つと、その下の純関数(ページからの送りの形・行き先のホストの確かめ・手元の一覧の行のファイルを読む)。
//! 周回1 の土台(`SshProvider::send_drop`・置き場所・片づけ)は acceptance_req120.rs と acceptance_req120_sshd.rs。フロントは
//! src/lib/terminal-remote-drop.acceptance.test.ts・src/components/TerminalView.remote-drop.wiring.test.ts・
//! src/lib/layout/terminal-remote-drop.page-wiring.acceptance.test.ts。
//!
//! 持ち場: 契約1 の Rust の側(ページが渡すホストの指定を確かめて Authority にする。別名は SshProvider が `ssh -G` で解く)・
//! 契約2(ページが `DataTransfer.files` から読んだ中身の受け取り)・契約7 の手元の行の側(合計 100MB を超えたら読まずに断る)・
//! 契約9(手元の一覧の行は Rust が手元のファイルから読む。窓の root の外は読まない)・契約11(ログに書かない)・command の登録と呼べる窓。
//!
//! ## 実装への契約(test-writer 2026-12-20 周回2。implementer はこれに従う)
//! 新しいモジュール `src-tauri/src/terminal/remote_drop.rs`(`terminal/mod.rs` に `pub mod remote_drop;`)= 純関数と型:
//! ```ignore
//! pub const DROP_SEND_COMMAND: &str = "terminal_send_drop";            // ページが落としたファイルの中身を送る
//! pub const DROP_SEND_LOCAL_COMMAND: &str = "terminal_send_local_drop"; // 手元の一覧の行(パス)を Rust が読んで送る
//!
//! /// ページからの送り(terminal_send_drop の生の本文。JSON でなく Uint8Array で渡る=100MB を JSON の数の配列にしない):
//! ///   [0..4)   ヘッダーの長さ H(u32・ビッグエンディアン)
//! ///   [4..4+H) ヘッダー= UTF-8 の JSON `{"host":"<[user@]host[:port]>","files":[{"name":"<元の名前>","size":<バイト数>}, …]}`
//! ///   その後ろ  各ファイルの中身を files の順に詰めたもの(size の合計=残りの長さ。ちょうどでなければ Err)
//! /// 形が違う(短い・H が残りより長い・UTF-8/JSON でない・host が文字列でない・files が配列でない・name が文字列でない・
//! /// size が 0 以上の整数でない・合計が残りと合わない)ものは Err(String)。
//! pub struct DropRequest { pub host: String, pub files: Vec<DropFile> }   // DropFile = vellis_lib::fs::ssh_drop::DropFile
//! pub fn decode_drop_request(body: &[u8]) -> Result<DropRequest, String>;
//!
//! /// ページが渡した行き先 `target`(`[user@]host[:port]`)を確かめて Authority にする。通すのは次のどれかと文字どおり同じものだけ:
//! ///   ① 窓の root が `ssh://` なら、その `[user@]host[:port]`(書かれたまま。tmux/remote.rs の ssh_root_target と同じ)
//! ///   ② `registered`(設定の agents.remoteHosts。リモートの tmux のタブの host はこの中か ① と同じ=remote_tmux_host_allowed)
//! ///   ③ `foreground`(この窓のターミナルの前面の ssh の行き先= TerminalManager::ssh_hosts_of)。user があれば `user@host`、無ければ `host`
//! /// それ以外・ssh_config::is_valid_host_target を通らないもの(空・空白・`/`・`-` で始まる・`ssh://`・`@` が 2 つ…)は Err(String)。
//! /// 別名はここでは解かない(SshProvider の接続が `ssh -G` で解く=root と同じ known_hosts・認証)。
//! pub fn drop_host_allowed(target: &str, root_uri: Option<&str>, registered: &[String], foreground: &[SshHost]) -> Result<Authority, String>;
//!
//! /// 手元の一覧の行(契約9): `paths`(絶対パス。ページの treeDropPaths の答え)を、窓の root(`file://`)の下にあるものだけ読む。
//! /// - root が None か `file://` でない → Err(_)(読まない)
//! /// - 実体(シンボリックリンクを解いたもの)が root の実体の下に無い・無い・読めない → `unreadable`(名前=パスの最後の部分)
//! /// - フォルダ → `folders`(名前)。読まない・送らない
//! /// - ファイル → `files`(名前=パスの最後の部分・中身)。順は渡された順
//! /// - 読むファイルの大きさの合計が DROP_MAX_TOTAL_BYTES を超えたら、どれも読まずに Err(FsError::FileTooLarge(_))
//! pub struct LocalDropRead { pub files: Vec<DropFile>, pub folders: Vec<String>, pub unreadable: Vec<String> }
//! pub fn read_local_drop_files(root_uri: Option<&str>, paths: &[String]) -> Result<LocalDropRead, FsError>;
//!
//! /// 2 つの command の答え(ページの DropReport と同じ形の JSON: {"written":[…],"failed":[{"name","reason"}],"folders":[…],"unreadable":[…]})。
//! /// written = 書けたファイルのリモートの絶対パス(落とした順)。folders・unreadable は terminal_send_local_drop だけが埋める(もう一方は空)。
//! #[derive(serde::Serialize)]
//! pub struct DropReport { pub written: Vec<String>, pub failed: Vec<DropFailure>, pub folders: Vec<String>, pub unreadable: Vec<String> }
//! ```
//! 新しいファイル `src-tauri/src/commands/terminal_remote_drop.rs`(`commands/mod.rs` に `pub mod terminal_remote_drop;`)= command 2 つ:
//! ```ignore
//! #[tauri::command] pub async fn terminal_send_drop(request: tauri::ipc::Request<'_>, window: Window, …) -> Result<DropReport, String>;
//! #[tauri::command] pub async fn terminal_send_local_drop(host: String, paths: Vec<String>, window: Window, …) -> Result<DropReport, String>;
//! ```
//! - どちらも最初に呼んだ窓を確かめる(`terminal_allowed(label)`。ほかの ssh の command=terminal_ssh.rs の caller と同じ)。
//!   行き先は drop_host_allowed(窓の root・設定の remoteHosts・`ssh_hosts_of(label)`)で確かめてから送る。送りは共有の SshProvider の
//!   `send_drop`(root と同じ接続のプール。この command で `SshProvider::new` しない)。時刻と乱数はこの command が決めてよい
//! - 失敗(つながらない・認証できない・上限・ホストを通さない)は Err(String) の 1 行(上限は `Files over 100 MB in total cannot be sent.`)
//! - この 2 つのファイル(commands/terminal_remote_drop.rs・terminal/remote_drop.rs)はログ(tracing・log・print)を書かず、
//!   プログラムを動かさない(std::process::Command を使わない。`ssh -G` は SshProvider の中のまま)。commands/terminal_drop.rs は変えない
//! - lib.rs の両方の generate_handler![…] に、`commands::terminal_ssh::terminal_ssh_status` の直後へ
//!   `commands::terminal_remote_drop::terminal_send_drop`・`commands::terminal_remote_drop::terminal_send_local_drop` をこの順で 1 回ずつ
//!   (103 / 102)。Agents の窓・Usage の窓からは呼べない(gate の一覧に足さない)。capability は変えない
//!
//! ## 赤の源
//! `vellis_lib::terminal::remote_drop` が無いので、このバイナリはコンパイルで赤(acceptance_req120.rs と同じ家風)。
//!
//! ## 判断の記録(test-writer 2026-12-20 周回2)
//! - 中身は JSON の数の配列でなく生の本文(Uint8Array → `tauri::ipc::Request` の InvokeBody::Raw)で渡す。100MB を `Array.from` で
//!   JSON にすると数百 MB の文字列になる(waveform.rs が応答の側で避けたのと同じ理由)。名前とホストは本文の先頭の JSON のヘッダーに入れ、
//!   HTTP のヘッダー(ASCII だけ)に日本語の名前を載せない。ページとこの側の形は、同じフィクスチャ(tests/fixtures/req120/drop-request.bin)で
//!   両方から固定する
//! - command は 2 つに分けた(ページの中身を送る/手元のパスを Rust が読む)。1 つにまとめると本文の形が 2 通りになる。並びは
//!   terminal_ssh_status の直後(末尾や terminal_dropped_paths の直後は、既存のテストが並びを固定しているので避けた)
//! - 行き先のホストは Rust の側でも確かめる(契約11 の「安全」を強めに読んだ)。ページが任意のホストを名指しして、手元のファイルを
//!   読ませて送ることができないように。通すのはその窓で実際に見えている行き先(root・登録したマシン・前面の ssh)だけ
//! - 手元の行は窓の root の下だけ読む(シンボリックリンクで外を指すものも読まない)。一覧の行は窓の root の下にしか無いので、
//!   それ以外はページの誤りとして「読めない」にする
//! - 手元の行の上限は大きさ(メタデータ)で先に見て、超えたら何も読まない(契約7「何も送らずに」)

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use vellis_lib::commands::gate::app_command_allowed;
use vellis_lib::errors::FsError;
use vellis_lib::fs::ssh_drop::{DropFailure, DROP_MAX_TOTAL_BYTES};
use vellis_lib::fs::uri::Authority;
use vellis_lib::terminal::remote_drop::{
    decode_drop_request, drop_host_allowed, read_local_drop_files, DropReport, DropRequest, LocalDropRead, DROP_SEND_COMMAND,
    DROP_SEND_LOCAL_COMMAND,
};
use vellis_lib::terminal::ssh_host::SshHost;

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn fixture() -> Vec<u8> {
    std::fs::read(manifest_dir().join("tests/fixtures/req120/drop-request.bin")).expect("tests/fixtures/req120/drop-request.bin")
}

fn strings(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| s.to_string()).collect()
}

fn auth(user: Option<&str>, host: &str, port: Option<u16>) -> Authority {
    Authority { user: user.map(str::to_string), host: host.to_string(), port }
}

fn ssh_host(host: &str, user: Option<&str>) -> SshHost {
    SshHost { host: host.to_string(), user: user.map(str::to_string) }
}

/// 本文を組み立てる(フィクスチャと同じ形。壊れた本文を作るのにも使う)。
fn body_of(header: &str, contents: &[&[u8]]) -> Vec<u8> {
    let mut out = (header.len() as u32).to_be_bytes().to_vec();
    out.extend_from_slice(header.as_bytes());
    for c in contents {
        out.extend_from_slice(c);
    }
    out
}

// ---------------------------------------------------------------------------
// 契約2 — ページからの送りの形(生の本文)
// ---------------------------------------------------------------------------

/// 1. フィクスチャ(ページの encodeDropRequest が作るのと同じバイト列)を読むと、ホスト・名前(空白・日本語)・中身(空のファイルも)が順に戻る。
#[test]
fn ac120_4_the_page_s_request_decodes_to_the_host_and_the_files_in_order() {
    let req: DropRequest = decode_drop_request(&fixture()).expect("the fixture decodes");
    let (host, files) = (req.host, req.files);
    assert_eq!(host, "alice@devbox:2222");
    let names: Vec<&str> = files.iter().map(|f| f.name.as_str()).collect();
    assert_eq!(names, vec!["screen shot 1.png", "メモ.txt", "empty"]);
    assert_eq!(files[0].bytes, vec![0x89, 0x50, 0x4e, 0x47]);
    assert_eq!(files[1].bytes, "こんにちは\n".as_bytes().to_vec());
    assert!(files[2].bytes.is_empty());
}

/// 2. 自分で組んだ本文も同じに読める(ヘッダーの鍵の順・空白は問わない JSON として読む)。
#[test]
fn ac120_4_any_json_header_of_the_shape_decodes() {
    let body = body_of(r#"{ "files": [ {"size": 3, "name": "a.bin"}, {"name": "b", "size": 1} ], "host": "devbox" }"#, &[b"xyz", b"!"]);
    let req = decode_drop_request(&body).expect("decodes");
    assert_eq!(req.host, "devbox");
    assert_eq!(req.files.len(), 2);
    assert_eq!((req.files[0].name.as_str(), req.files[0].bytes.as_slice()), ("a.bin", &b"xyz"[..]));
    assert_eq!((req.files[1].name.as_str(), req.files[1].bytes.as_slice()), ("b", &b"!"[..]));
}

/// 3. 形が違う本文は Err(落ちない・一部だけ読まない)。
#[test]
fn ac120_4_malformed_requests_are_refused() {
    let good = r#"{"host":"devbox","files":[{"name":"a","size":2}]}"#;
    let mut too_long_header = (u32::MAX).to_be_bytes().to_vec();
    too_long_header.extend_from_slice(b"{}");
    let mut not_utf8 = 3u32.to_be_bytes().to_vec();
    not_utf8.extend_from_slice(&[0xff, 0xfe, 0xfd]);
    let cases: Vec<(&str, Vec<u8>)> = vec![
        ("empty", vec![]),
        ("shorter than the length", vec![0, 0, 0]),
        ("the header is longer than the body", too_long_header),
        ("not UTF-8", not_utf8),
        ("not JSON", body_of("host=devbox", &[])),
        ("not an object", body_of("[1,2]", &[])),
        ("no host", body_of(r#"{"files":[]}"#, &[])),
        ("host not a string", body_of(r#"{"host":7,"files":[]}"#, &[])),
        ("no files", body_of(r#"{"host":"devbox"}"#, &[])),
        ("files not an array", body_of(r#"{"host":"devbox","files":{}}"#, &[])),
        ("name not a string", body_of(r#"{"host":"devbox","files":[{"name":1,"size":0}]}"#, &[])),
        ("no size", body_of(r#"{"host":"devbox","files":[{"name":"a"}]}"#, &[])),
        ("negative size", body_of(r#"{"host":"devbox","files":[{"name":"a","size":-1}]}"#, &[b"x"])),
        ("fractional size", body_of(r#"{"host":"devbox","files":[{"name":"a","size":1.5}]}"#, &[b"xy"])),
        ("contents shorter than the sizes", body_of(good, &[b"x"])),
        ("contents longer than the sizes", body_of(good, &[b"xyz"])),
        (
            "sizes that overflow",
            body_of(r#"{"host":"devbox","files":[{"name":"a","size":18446744073709551615},{"name":"b","size":2}]}"#, &[b"x"]),
        ),
    ];
    for (why, body) in cases {
        assert!(decode_drop_request(&body).is_err(), "{why}: must be Err");
    }
    assert!(decode_drop_request(&body_of(good, &[b"xy"])).is_ok(), "the same shape with the right contents decodes");
}

// ---------------------------------------------------------------------------
// 契約1・11 — 行き先のホストを Rust の側で確かめる
// ---------------------------------------------------------------------------

const ROOT: &str = "ssh://alice@devbox:2222/home/alice/proj";

/// 4. ① 窓の root が ssh なら、その `[user@]host[:port]`(書かれたまま)を通す。user・port の無い root も。
#[test]
fn ac120_1_the_ssh_root_s_host_is_allowed() {
    assert_eq!(drop_host_allowed("alice@devbox:2222", Some(ROOT), &[], &[]), Ok(auth(Some("alice"), "devbox", Some(2222))));
    assert_eq!(drop_host_allowed("devbox", Some("ssh://devbox/srv/notes"), &[], &[]), Ok(auth(None, "devbox", None)));
    // 書かれたままで比べる: 同じ機械でも別の書き方は ① では通らない
    for other in ["devbox", "alice@devbox", "devbox:2222", "bob@devbox:2222", "alice@devbox:22"] {
        assert!(drop_host_allowed(other, Some(ROOT), &[], &[]).is_err(), "{other} is not the root's host as written");
    }
    // 手元の root・root の無い窓(履歴の選び)には ① が無い
    assert!(drop_host_allowed("devbox", Some("file:///Users/a/proj"), &[], &[]).is_err());
    assert!(drop_host_allowed("devbox", None, &[], &[]).is_err());
}

/// 5. ② 登録したマシン(リモートの tmux のタブの host)を通す。
#[test]
fn ac120_1_a_registered_machine_is_allowed() {
    let registered = strings(&["build-1", "bob@ci:22"]);
    assert_eq!(drop_host_allowed("bob@ci:22", None, &registered, &[]), Ok(auth(Some("bob"), "ci", Some(22))));
    assert_eq!(drop_host_allowed("build-1", Some("file:///Users/a"), &registered, &[]), Ok(auth(None, "build-1", None)));
    assert!(drop_host_allowed("ci", None, &registered, &[]).is_err(), "only as registered");
}

/// 6. ③ 前面の ssh の行き先(打ったままの別名)を通す。user を打ったときは `user@host` だけ。
#[test]
fn ac120_1_a_foreground_ssh_destination_is_allowed() {
    let fg = vec![ssh_host("mybox", None), ssh_host("work", Some("carol"))];
    assert_eq!(drop_host_allowed("mybox", None, &[], &fg), Ok(auth(None, "mybox", None)));
    assert_eq!(drop_host_allowed("carol@work", None, &[], &fg), Ok(auth(Some("carol"), "work", None)));
    assert!(drop_host_allowed("work", None, &[], &fg).is_err(), "carol@work was typed, not work");
    assert!(drop_host_allowed("dave@mybox", None, &[], &fg).is_err());
    assert!(drop_host_allowed("elsewhere", Some(ROOT), &strings(&["build-1"]), &fg).is_err(), "a host the window does not show is refused");
}

/// 7. 接続先として正しくない指定は、どこに書いてあっても断る(ssh のオプションに見えるもの・空白・`/`・URI・`@` が 2 つ・空)。
#[test]
fn ac120_1_invalid_targets_are_refused_even_when_listed() {
    let bad = ["", " ", "-oProxyCommand=touch /tmp/x", "a b", "host/path", "ssh://devbox", "a@b@c", "@devbox", "devbox:", "devbox:notaport", "devbox:70000", "dev\nbox"];
    let registered: Vec<String> = bad.iter().map(|s| s.to_string()).collect();
    let fg: Vec<SshHost> = bad.iter().map(|s| ssh_host(s, None)).collect();
    for target in bad {
        assert!(drop_host_allowed(target, None, &registered, &fg).is_err(), "{target:?} must be refused");
    }
}

// ---------------------------------------------------------------------------
// 契約9・7 — 手元の一覧の行は Rust が手元のファイルから読む(窓の root の下だけ)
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
    std::fs::create_dir_all(root.join("sub dir")).unwrap();
    std::fs::create_dir_all(&outside).unwrap();
    std::fs::write(root.join("a b.png"), [1u8, 2, 3]).unwrap();
    std::fs::write(root.join("メモ.txt"), "こんにちは").unwrap();
    std::fs::write(root.join("sub dir/inner.md"), "# x").unwrap();
    std::fs::write(outside.join("secret.txt"), "secret").unwrap();
    std::os::unix::fs::symlink(outside.join("secret.txt"), root.join("link-out.txt")).unwrap();
    std::os::unix::fs::symlink(root.join("メモ.txt"), root.join("link-in.txt")).unwrap();
    Tree { _dir: dir, root, outside }
}

fn root_uri(root: &Path) -> String {
    format!("file://{}", root.display())
}

fn p(path: PathBuf) -> String {
    path.to_string_lossy().into_owned()
}

/// 8. root の下のファイルは中身ごと・渡した順に読み、フォルダは folders、無いもの・外のもの(リンクで外を指すものも)は unreadable。
#[test]
fn ac120_7_local_rows_are_read_under_the_root_only() {
    let t = tree();
    let paths = vec![
        p(t.root.join("メモ.txt")),
        p(t.root.join("sub dir")),
        p(t.root.join("a b.png")),
        p(t.root.join("missing.txt")),
        p(t.outside.join("secret.txt")),
        p(t.root.join("link-out.txt")),
        p(t.root.join("sub dir/../../outside/secret.txt")),
        p(t.root.join("link-in.txt")),
        p(t.root.join("sub dir/inner.md")),
    ];
    let read: LocalDropRead = read_local_drop_files(Some(root_uri(&t.root).as_str()), &paths).expect("reads");
    let (files, folders, unreadable) = (read.files, read.folders, read.unreadable);
    let got: Vec<(&str, &[u8])> = files.iter().map(|f| (f.name.as_str(), f.bytes.as_slice())).collect();
    assert_eq!(
        got,
        vec![
            ("メモ.txt", "こんにちは".as_bytes()),
            ("a b.png", &[1u8, 2, 3][..]),
            ("link-in.txt", "こんにちは".as_bytes()),
            ("inner.md", &b"# x"[..]),
        ],
        "files under the root, in the order given (a link that stays inside is read)"
    );
    assert_eq!(folders, strings(&["sub dir"]));
    let unreadable: HashSet<String> = unreadable.into_iter().collect();
    assert_eq!(
        unreadable,
        ["missing.txt", "secret.txt", "link-out.txt"].iter().map(|s| s.to_string()).collect::<HashSet<_>>(),
        "missing, outside the root and a link to the outside are not read"
    );
    for f in &files {
        assert_ne!(f.bytes, b"secret".to_vec(), "nothing outside the root is read");
    }
}

/// 9. root が手元でない(ssh・無い)ときは何も読まない。
#[test]
fn ac120_7_local_rows_need_a_local_root() {
    let t = tree();
    let paths = vec![p(t.root.join("a b.png"))];
    assert!(read_local_drop_files(Some("ssh://alice@devbox/home/alice"), &paths).is_err(), "an ssh root has no local rows");
    assert!(read_local_drop_files(None, &paths).is_err(), "no root, no rows");
}

/// 10. 読めない(権限の無い)ファイルは unreadable にし、ほかは読む。
#[test]
fn ac120_5_a_file_that_cannot_be_read_is_reported() {
    use std::os::unix::fs::PermissionsExt;
    let t = tree();
    let locked = t.root.join("locked.bin");
    std::fs::write(&locked, b"zzz").unwrap();
    std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o000)).unwrap();
    if std::fs::read(&locked).is_ok() {
        // root で動いているときは権限で読めなくならない(この確かめは成り立たない)
        std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o600)).unwrap();
        return;
    }
    let read = read_local_drop_files(Some(root_uri(&t.root).as_str()), &[p(locked.clone()), p(t.root.join("a b.png"))]).expect("reads the rest");
    std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o600)).unwrap();
    assert_eq!(read.unreadable, strings(&["locked.bin"]));
    assert_eq!(read.files.iter().map(|f| f.name.as_str()).collect::<Vec<_>>(), vec!["a b.png"]);
}

/// 11. 読むファイルの合計が 100MB を超えたら、どれも読まずに FileTooLarge(ちょうどは通る)。大きさは疎なファイルで作る。
#[test]
fn ac120_5_local_rows_over_100_mb_in_total_are_refused() {
    let t = tree();
    let big = t.root.join("big.bin");
    std::fs::File::create(&big).unwrap().set_len(DROP_MAX_TOTAL_BYTES - 3).unwrap();
    let exact = vec![p(big.clone()), p(t.root.join("a b.png"))];
    let read = read_local_drop_files(Some(root_uri(&t.root).as_str()), &exact).expect("exactly 100 MB is sent");
    assert_eq!(read.files.len(), 2);
    let over = vec![p(big), p(t.root.join("a b.png")), p(t.root.join("メモ.txt"))];
    match read_local_drop_files(Some(root_uri(&t.root).as_str()), &over) {
        Err(FsError::FileTooLarge(_)) => {}
        Err(other) => panic!("over 100 MB must be FileTooLarge, got {other:?}"),
        Ok(r) => panic!("over 100 MB must be refused, read {} files", r.files.len()),
    }
}

// ---------------------------------------------------------------------------
// 答えの形(ページの DropReport と同じ JSON)
// ---------------------------------------------------------------------------

/// 12. DropReport は {written, failed:[{name, reason}], folders, unreadable} の JSON になる。
#[test]
fn ac120_5_the_report_serializes_as_the_page_reads_it() {
    let report = DropReport {
        written: strings(&["/home/alice/.cache/vellis/drops/20261220-120000-ab12/a b.png"]),
        failed: vec![DropFailure { name: "b.png".to_string(), reason: "permission denied".to_string() }],
        folders: strings(&["sub dir"]),
        unreadable: strings(&["missing.txt"]),
    };
    assert_eq!(
        serde_json::to_value(&report).unwrap(),
        serde_json::json!({
            "written": ["/home/alice/.cache/vellis/drops/20261220-120000-ab12/a b.png"],
            "failed": [{ "name": "b.png", "reason": "permission denied" }],
            "folders": ["sub dir"],
            "unreadable": ["missing.txt"]
        })
    );
}

// ---------------------------------------------------------------------------
// command の形・登録・呼べる窓(ソースの走査)
// ---------------------------------------------------------------------------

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

/// `#[tauri::command]` の直後の `fn <name>(…)` の引数の文字面。
fn command_params(code: &str, name: &str) -> String {
    let needle = format!("fn {name}(");
    let at = code.find(&needle).unwrap_or_else(|| panic!("{COMMAND_FILE} must define `fn {name}(`"));
    let attr = code[..at].rfind("#[tauri::command]").unwrap_or_else(|| panic!("{name} must follow #[tauri::command]"));
    assert!(!code[attr..at].contains("fn "), "{name} must be the fn right after its #[tauri::command]");
    let decl = squash(&code[attr..at]);
    assert!(decl.ends_with("pubasync"), "{name} is `pub async fn`: {decl}");
    let open = at + needle.len() - 1;
    code[open + 1..matching_close(code, open)].to_string()
}

fn generate_handler_lists(code: &str) -> Vec<Vec<String>> {
    let mut out = Vec::new();
    let mut search = 0;
    while let Some(rel) = code[search..].find("generate_handler![") {
        let start = search + rel + "generate_handler!".len();
        let end = matching_close(code, start);
        out.push(
            code[start + 1..end]
                .split(',')
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| s.rsplit("::").next().unwrap_or(s).to_string())
                .collect(),
        );
        search = end;
    }
    out
}

const COMMAND_FILE: &str = "src/commands/terminal_remote_drop.rs";
const PURE_FILE: &str = "src/terminal/remote_drop.rs";
const NEW_COMMANDS: [&str; 2] = ["terminal_send_drop", "terminal_send_local_drop"];

/// 13. 名前の定数と、2 つのファイル・モジュールの宣言。
#[test]
fn ac120_4_the_command_names_and_modules() {
    assert_eq!(DROP_SEND_COMMAND, "terminal_send_drop");
    assert_eq!(DROP_SEND_LOCAL_COMMAND, "terminal_send_local_drop");
    assert!(code_of("src/terminal/mod.rs").contains("pub mod remote_drop;"), "terminal/mod.rs declares `pub mod remote_drop;`");
    assert!(code_of("src/commands/mod.rs").contains("pub mod terminal_remote_drop;"), "commands/mod.rs declares `pub mod terminal_remote_drop;`");
    let code = code_of(COMMAND_FILE);
    assert!(!code.is_empty(), "{COMMAND_FILE} exists");
    assert_eq!(code.matches("#[tauri::command]").count(), 2, "{COMMAND_FILE} holds the two commands only");
    for cmd in NEW_COMMANDS {
        let everywhere: Vec<String> = rust_sources().into_iter().filter(|(_, c)| c.contains(&format!("fn {cmd}("))).map(|(r, _)| r).collect();
        assert_eq!(everywhere, vec!["commands/terminal_remote_drop.rs".to_string()], "fn {cmd}( is defined only in {COMMAND_FILE}");
    }
}

/// 14. terminal_send_drop は生の本文(Request)と呼んだ窓を受ける。terminal_send_local_drop は host・paths と窓を受ける。
#[test]
fn ac120_4_the_command_signatures() {
    let code = code_of(COMMAND_FILE);
    let send = squash(&command_params(&code, "terminal_send_drop"));
    assert!(send.contains("Request<'_>"), "terminal_send_drop takes the raw body (tauri::ipc::Request<'_>): {send}");
    assert!(send.contains(":Window"), "terminal_send_drop takes the calling window: {send}");
    assert!(!send.contains("Vec<u8>") && !send.contains("bytes:"), "the contents come in the raw body, not as a JSON array: {send}");
    let local = squash(&command_params(&code, "terminal_send_local_drop"));
    assert!(local.contains("host:String"), "terminal_send_local_drop takes host: String: {local}");
    assert!(local.contains("paths:Vec<String>"), "terminal_send_local_drop takes paths: Vec<String>: {local}");
    assert!(local.contains(":Window"), "terminal_send_local_drop takes the calling window: {local}");
    let flat = squash(&code);
    for cmd in NEW_COMMANDS {
        assert!(flat.contains(&format!("pubasyncfn{cmd}(")), "{cmd} is pub async");
    }
    assert!(flat.contains("Result<DropReport,String>"), "the commands answer Result<DropReport, String>");
}

/// 15. 窓を確かめ・ホストを確かめ・共有の SshProvider の send_drop で送る。中身の受け取りと手元の読みは純関数を通す。
#[test]
fn ac120_4_the_commands_check_the_window_and_the_host_then_send() {
    let code = code_of(COMMAND_FILE);
    for needle in ["terminal_allowed(", "drop_host_allowed(", "ssh_hosts_of(", ".send_drop(", "decode_drop_request(", "read_local_drop_files("] {
        assert!(code.contains(needle), "{COMMAND_FILE} uses {needle}");
    }
    assert!(!code.contains("SshProvider::new(") && !code.contains("with_connect_timeout("), "the shared SshProvider (the root's pool, known_hosts and keys) is used, not a new one");
}

/// 16. 新しい 2 つのファイルはログを書かず(中身・名前・パスを書かない=契約11)、プログラムを動かさない(契約4)。terminal_drop.rs には足さない。
#[test]
fn ac120_11_the_new_files_log_nothing_and_run_no_programs() {
    for rel in [COMMAND_FILE, PURE_FILE] {
        let code = code_of(rel);
        assert!(!code.is_empty(), "{rel} exists");
        for needle in ["tracing::", "log::", "info!(", "warn!(", "error!(", "debug!(", "trace!(", "println!", "eprintln!", "dbg!", "print!("] {
            assert!(!code.contains(needle), "{rel} must not log ({needle}) — no contents, names or paths in the logs (契約11)");
        }
        for needle in ["Command::new", "process::Command", "ExecPool", "run_exec", ".exec("] {
            assert!(!code.contains(needle), "{rel} must not run programs ({needle})");
        }
    }
    let drop_rs = code_of("src/commands/terminal_drop.rs");
    for cmd in NEW_COMMANDS {
        assert!(!drop_rs.contains(cmd), "commands/terminal_drop.rs stays as it is (#908); {cmd} lives in {COMMAND_FILE}");
    }
}

/// 17. 両方の generate_handler! に 1 回ずつ、terminal_ssh_status の直後にこの順。103 / 102。末尾は今のまま。
#[test]
fn ac120_4_the_commands_are_registered_after_terminal_ssh_status() {
    let lib = code_of("src/lib.rs");
    let lists = generate_handler_lists(&lib);
    assert_eq!(lists.len(), 2, "lib.rs builds the invoke handler twice (webdriver / not)");
    for (which, list) in [("webdriver", &lists[0]), ("default", &lists[1])] {
        for cmd in NEW_COMMANDS {
            assert_eq!(list.iter().filter(|n| *n == cmd).count(), 1, "{which}: {cmd} registered once: {list:?}");
        }
        let anchor = list.iter().position(|n| n == "terminal_ssh_status").expect("terminal_ssh_status");
        assert_eq!(list.get(anchor + 1..anchor + 3), Some(&NEW_COMMANDS.map(String::from)[..]), "{which}: the two follow terminal_ssh_status in this order");
    }
    // 要件121 で改めた(2026-12-20・仕様の変更に合わせる。根拠= req-121.md 契約3・5・6): Explorer の送りの command 8 つ(explorer_upload_conflicts・begin・make_dir・file_start・chunk・file_end・abort・finish)を両方の一覧の terminal_send_local_drop の直後に足して 111 / 110(並び・名前のほかの assert は変えない)。
    // 取り込み(2026-12-22・仕様の変更に合わせる。根拠= req-124.md 契約3 の 5): 要件124 の agents_show_root_window が agents_end_session の直後(末尾)に入り 112 / 111。
    // 取り込み(2026-12-22・仕様の変更に合わせる。根拠= req-125.md): 要件125 の agents_new_window が agents_show_root_window の直後(末尾)に入り 113 / 112。
    // 取り込み(2026-12-22・仕様の変更に合わせる。根拠= req-129.md 契約2 の 5): 要件129 の list_remote_folders が list_dir の直後に入り 114 / 113(末尾は今のまま)。
    // 要件130 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-130.md 契約3 の 1): メニューの一覧を返す command(keyboard_shortcuts)が get_theme の直後に入り 115 / 114。
    assert_eq!((lists[0].len(), lists[1].len()), (115, 114), "two commands are added (要件120), then eight (要件121) + keyboard_shortcuts (要件130)");
    assert_eq!(lists[0].last().map(String::as_str), Some("__test_list_windows"), "the webdriver helper stays last");
    assert_eq!(&lists[1][lists[1].len() - 3..], &["agents_end_session", "agents_show_root_window", "agents_new_window"].map(String::from), "the default list still ends with 要件110's command, then 要件124's, then 要件125's");
    for cmd in NEW_COMMANDS {
        assert_eq!(squash(&lib).matches(&format!("commands::terminal_remote_drop::{cmd},")).count(), 2, "both lists register commands::terminal_remote_drop::{cmd}");
    }
}

/// 18. Agents の窓・Usage の窓からは呼べない。文書の窓からは呼べる。
#[test]
fn ac120_4_only_document_windows_may_call_them() {
    for cmd in NEW_COMMANDS {
        assert!(!app_command_allowed(vellis_lib::agents::AGENTS_WINDOW_LABEL, cmd), "the Agents window may not call {cmd}");
        assert!(!app_command_allowed(vellis_lib::agents::USAGE_WINDOW_LABEL, cmd), "the Usage window may not call {cmd}");
        assert!(app_command_allowed("main", cmd) && app_command_allowed("vellis-3", cmd), "document windows may call {cmd}");
    }
}

fn rust_sources() -> Vec<(String, String)> {
    fn walk(dir: &Path, base: &Path, out: &mut Vec<(String, String)>) {
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                walk(&path, base, out);
            } else if path.extension().is_some_and(|e| e == "rs") {
                let rel = path.strip_prefix(base).unwrap().to_string_lossy().replace('\\', "/");
                out.push((rel, strip_line_comments(&std::fs::read_to_string(&path).unwrap())));
            }
        }
    }
    let base = manifest_dir().join("src");
    let mut out = Vec::new();
    walk(&base, &base, &mut out);
    out
}
