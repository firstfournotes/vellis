//! 要件121(ssh の root の窓の Explorer に OS から落としたファイルやフォルダを、リモートのそのフォルダへ送る)の受け入れテスト — Rust の純関数・型・ソースの走査。
//! 実際の書き込み(テスト用の sshd)は acceptance_req121_sshd.rs、置き換えの退避の順は acceptance_req121_replace.rs、Tauri の command は
//! acceptance_req121_command.rs。
//!
//! 持ち場: AC-121-2 の文字列の段階(行き先は root の下か root そのもの・手元の root は断る・窓の root と違うものは断る)・AC-121-4 の名前の付け直し
//! (`名前 2.png`)・AC-121-6 の上限(合計 1GiB)と危ない名前・契約10(sftp の書き込みは要件120 とこの機能のモジュールだけ・コマンドを動かさない)・
//! 契約11(新しいモジュールはログを書かない)・ページとの受け渡しの形(JSON)。
//!
//! ## 実装への契約(test-writer 2026-12-20 要件121 周回1。共通の設計= req121-brief-common.md の「Rust」に沿う。implementer はこれに従う)
//! 新しいモジュール `src-tauri/src/fs/ssh_upload.rs`(`fs/mod.rs` に `pub mod ssh_upload;`。純関数と型はフィーチャーに関係なく公開し、sftp を使う
//! 部分だけ `provider-ssh` の下に置く=ssh_write.rs と同じ形):
//! ```ignore
//! pub const UPLOAD_MAX_TOTAL_BYTES: u64 = 1024 * 1024 * 1024;           // 1 回の送りの合計の上限(ちょうどは通る)
//!
//! #[derive(Clone, Debug, PartialEq, serde::Deserialize)] #[serde(rename_all = "camelCase")]
//! pub struct UploadItem { pub rel_path: String, #[serde(flatten)] pub kind: UploadKind }
//! #[derive(Clone, Debug, PartialEq, serde::Deserialize)] #[serde(tag = "kind", rename_all = "camelCase")]
//! pub enum UploadKind { Dir, File { size: u64 } }
//! //   ページからの JSON: {"relPath":"pics","kind":"dir"} / {"relPath":"pics/a.png","kind":"file","size":12}
//!
//! #[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)] #[serde(rename_all = "camelCase")]
//! pub enum ExistingKind { File, Dir, Other }                            // Other = シンボリックリンクなど(リンクはたどらずに見る)
//! #[derive(Clone, Debug, PartialEq, serde::Serialize)] #[serde(rename_all = "camelCase")]
//! pub struct Conflict { pub rel_path: String, pub existing: ExistingKind }
//! //   ページへの JSON: {"relPath":"a.png","existing":"file"}
//!
//! #[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize)] #[serde(rename_all = "camelCase")]
//! pub enum Resolution { Replace, KeepBoth }                             // ページからの JSON: "replace" / "keepBoth"
//!
//! /// KeepBoth の付け直しの名前: 拡張子(最後の `.` から後ろ)の前に ` n`。拡張子の無い名前・先頭の `.` のほかに `.` の無い名前は末尾に ` n`。
//! pub fn keep_both_name(name: &str, n: u32) -> String;
//!
//! /// command が受けた root と行き先(どちらも `ssh://[user@]host[:port]/path` の URI)を確かめる。
//! /// - root が ssh:// でない(手元の root・file://・生のパス)→ Err
//! /// - window_root(呼んだ窓が今持っている root)が None か、root と書かれたまま同じでない → Err
//! /// - dest_dir が ssh:// でない・root と authority(user・host・port。書かれたまま)が違う → Err
//! /// - dest_dir のパスが root のパスそのものでも、その下でもない(`..` を含むものは下に収まっても断る)→ Err
//! /// 通れば authority と root のパス・行き先のパス(どちらも絶対パス)。エラーの文に名前・パスを入れない
//! pub struct UploadDestination { pub authority: Authority, pub root_path: String, pub dest_path: String }
//! pub fn upload_destination(root: &str, window_root: Option<&str>, dest_dir: &str) -> Result<UploadDestination, String>;
//!
//! impl SshProvider {  // provider-ssh
//!     pub async fn upload_conflicts(&self, authority: &Authority, allowed_root: &str, dest_dir: &str, items: &[UploadItem]) -> Result<Vec<Conflict>, FsError>;
//!     pub async fn upload_begin(&self, authority: &Authority, allowed_root: &str, dest_dir: &str, resolution: Resolution, total_bytes: u64) -> Result<UploadWriter, FsError>;
//! }
//! impl UploadWriter {  // provider-ssh。すべて async
//!     pub async fn make_dir(&mut self, rel_path: &str) -> Result<String, FsError>;
//!     pub async fn start_file(&mut self, rel_path: &str) -> Result<(), FsError>;
//!     pub async fn write_chunk(&mut self, bytes: &[u8]) -> Result<(), FsError>;
//!     pub async fn finish_file(&mut self) -> Result<String, FsError>;
//!     pub async fn abort_file(&mut self);                               // 接続が切れていても失敗にしない(戻りは ())
//!     pub async fn finish(self) -> Result<(), FsError>;
//! }
//! ```
//! - sftp の書き込みは `fs/ssh_write.rs`・`fs/ssh_drop.rs`・`fs/ssh_upload.rs` の中だけ(acceptance_req120.rs の走査を要件121 の契約10 に合わせて
//!   3 つにした)。ssh_upload.rs はプログラムを動かさない(exec のチャネル・ExecPool・std::process::Command を使わない)
//! - ssh_upload.rs と commands/explorer_upload.rs はログ(tracing・log・print)を書かない(契約11: 中身・名前・パスをログに書かない)
//!
//! ## 赤の源
//! `vellis_lib::fs::ssh_upload` が無いので、このバイナリはコンパイルで赤(要件120 の acceptance_req120.rs と同じ家風)。
//!
//! ## 判断の記録(test-writer 2026-12-20)
//! - 付け直しの名前の作り方を純関数 `keep_both_name` にした(実機の sshd の確かめと別に、拡張子・ドット始まり・日本語の境目を速く固定するため)。
//!   拡張子は最後の `.` から後ろ(`archive.tar.gz` は固定しない)。Finder と同じく番号は 2 から(1 は元の名前)
//! - 行き先の確かめ(窓の root と同じか・root の下か・手元の root を断る)を純関数 `upload_destination` にした。設計の「ホストの確かめは要件120 の
//!   drop_host_allowed と同じ守り」を、Explorer では「呼んだ窓の root と書かれたまま同じ ssh の root で、行き先はその下か root そのもの」と読んだ
//!   (Explorer の行き先は窓の root の一覧の行から決まるので、ほかのホストは通さない)
//! - ページとの JSON の形(`relPath`・`kind`・`size`・`existing`・`"keepBoth"`)をこのテストで決めた。フロントの test-writer の形と食い違えば、
//!   オーケストレーターがどちらかに合わせる
//! - 上限の 1GiB は 1024^3 バイト(設計どおり)。ちょうどは通る

use std::path::{Path, PathBuf};

use vellis_lib::fs::ssh_upload::{
    keep_both_name, upload_destination, Conflict, ExistingKind, Resolution, UploadDestination, UploadItem, UploadKind, UPLOAD_MAX_TOTAL_BYTES,
};
use vellis_lib::fs::uri::Authority;

fn auth(user: Option<&str>, host: &str, port: Option<u16>) -> Authority {
    Authority { user: user.map(str::to_string), host: host.to_string(), port }
}

// ---------------------------------------------------------------------------
// AC-121-6 — 上限(合計 1GiB)
// ---------------------------------------------------------------------------

/// 1. 上限は 1024^3 バイト(要件120 の 100MB とは別の数)。
#[test]
fn ac121_6_the_limit_is_one_gibibyte() {
    assert_eq!(UPLOAD_MAX_TOTAL_BYTES, 1024 * 1024 * 1024);
}

// ---------------------------------------------------------------------------
// AC-121-4 — Keep Both の名前(`名前 2.png`・`名前 3.png`)
// ---------------------------------------------------------------------------

/// 2. 拡張子の前に ` n`(番号は 2 から続く)。日本語・空白の名前でも文字の境目で切る。
#[test]
fn ac121_4_keep_both_puts_the_number_before_the_extension() {
    assert_eq!(keep_both_name("photo.png", 2), "photo 2.png");
    assert_eq!(keep_both_name("photo.png", 3), "photo 3.png");
    assert_eq!(keep_both_name("photo.png", 12), "photo 12.png");
    assert_eq!(keep_both_name("画面の写し.png", 2), "画面の写し 2.png");
    assert_eq!(keep_both_name("screen shot 1.PNG", 2), "screen shot 1 2.PNG");
    assert_eq!(keep_both_name("メモ.txt", 4), "メモ 4.txt");
}

/// 3. 拡張子の無い名前・先頭が `.` の名前(ほかに `.` が無い)・フォルダの名前は末尾に ` n`。
#[test]
fn ac121_4_keep_both_appends_the_number_without_an_extension() {
    assert_eq!(keep_both_name("README", 2), "README 2");
    assert_eq!(keep_both_name(".hidden", 2), ".hidden 2");
    assert_eq!(keep_both_name(".env", 3), ".env 3");
    assert_eq!(keep_both_name("dir", 2), "dir 2");
    assert_eq!(keep_both_name("フォルダ", 2), "フォルダ 2");
}

// ---------------------------------------------------------------------------
// AC-121-2 — 行き先は窓の ssh の root の下(か root そのもの)だけ(文字列の段階)
// ---------------------------------------------------------------------------

const ROOT: &str = "ssh://alice@devbox:2222/home/alice/proj";

/// 4. 行き先が root そのもの・root の下(深さを問わない。空白・日本語)なら通り、authority と 2 つの絶対パスになる。
#[test]
fn ac121_2_a_destination_at_or_under_the_root_passes() {
    let d: UploadDestination = upload_destination(ROOT, Some(ROOT), ROOT).expect("the root itself is a destination");
    assert_eq!(d.authority, auth(Some("alice"), "devbox", Some(2222)));
    assert_eq!(d.root_path, "/home/alice/proj");
    assert_eq!(d.dest_path, "/home/alice/proj");

    let d = upload_destination(ROOT, Some(ROOT), "ssh://alice@devbox:2222/home/alice/proj/sub dir/写真").expect("under the root");
    assert_eq!(d.root_path, "/home/alice/proj");
    assert_eq!(d.dest_path, "/home/alice/proj/sub dir/写真");

    let plain = "ssh://devbox/srv/notes";
    let d = upload_destination(plain, Some(plain), "ssh://devbox/srv/notes/a").expect("a root without user and port");
    assert_eq!(d.authority, auth(None, "devbox", None));
    assert_eq!(d.dest_path, "/srv/notes/a");
}

/// 5. 行き先が root の外(上・横の似た名前・`..` を含むもの〔下に収まるものも〕・別の場所)なら断る。
#[test]
fn ac121_2_a_destination_outside_the_root_is_refused() {
    for dest in [
        "ssh://alice@devbox:2222/home/alice",
        "ssh://alice@devbox:2222/home",
        "ssh://alice@devbox:2222/",
        "ssh://alice@devbox:2222/home/alice/proj-evil",
        "ssh://alice@devbox:2222/home/alice/projects/x",
        "ssh://alice@devbox:2222/home/alice/proj/..",
        "ssh://alice@devbox:2222/home/alice/proj/../other",
        "ssh://alice@devbox:2222/home/alice/proj/a/../../other",
        "ssh://alice@devbox:2222/home/alice/proj/a/../b",
        "ssh://alice@devbox:2222/etc",
        "ssh://alice@devbox:2222/tmp/proj",
    ] {
        assert!(upload_destination(ROOT, Some(ROOT), dest).is_err(), "{dest} must be refused");
    }
}

/// 6. 行き先のホスト(authority)が root と書かれたまま同じでなければ断る(別のホスト・user・port)。手元の URI・生のパスも断る。
#[test]
fn ac121_2_a_destination_on_another_host_is_refused() {
    for dest in [
        "ssh://devbox/home/alice/proj",
        "ssh://alice@devbox/home/alice/proj",
        "ssh://devbox:2222/home/alice/proj",
        "ssh://bob@devbox:2222/home/alice/proj",
        "ssh://alice@devbox:22/home/alice/proj",
        "ssh://alice@other:2222/home/alice/proj",
        "file:///home/alice/proj",
        "/home/alice/proj",
        "home/alice/proj",
        "",
    ] {
        assert!(upload_destination(ROOT, Some(ROOT), dest).is_err(), "{dest:?} must be refused");
    }
}

/// 7. 手元の root の窓(file://・生のパス)は何もしない=断る(契約1)。
#[test]
fn ac121_2_a_local_root_is_refused() {
    for root in ["file:///Users/alice/proj", "/Users/alice/proj"] {
        assert!(upload_destination(root, Some(root), root).is_err(), "{root}: a local root never uploads");
        assert!(upload_destination(root, Some(root), &format!("{root}/sub")).is_err(), "{root}/sub: a local root never uploads");
    }
}

/// 8. ページが渡した root が、呼んだ窓の今の root と書かれたまま同じでなければ断る(窓が示していないホスト・パスには書かない)。
#[test]
fn ac121_2_the_root_must_be_the_calling_window_s_root() {
    assert!(upload_destination(ROOT, None, ROOT).is_err(), "a window without a root (the history picker) uploads nothing");
    for window_root in [
        "ssh://alice@devbox:2222/home/alice",
        "ssh://alice@devbox:2222/home/alice/proj/sub",
        "ssh://other/home/alice/proj",
        "ssh://devbox/home/alice/proj",
        "file:///home/alice/proj",
    ] {
        assert!(upload_destination(ROOT, Some(window_root), ROOT).is_err(), "the window shows {window_root}, not {ROOT}");
    }
}

/// 9. 断るときの文に、パス・名前を入れない(契約11)。
#[test]
fn ac121_11_refusals_carry_no_paths() {
    let cases = [
        (ROOT, Some(ROOT), "ssh://alice@devbox:2222/home/alice/secret-place"),
        (ROOT, Some("ssh://alice@devbox:2222/home/alice/secret-window"), ROOT),
        ("file:///Users/alice/secret-local", Some("file:///Users/alice/secret-local"), "file:///Users/alice/secret-local"),
        (ROOT, Some(ROOT), "ssh://alice@devbox:2222/home/alice/proj/../secret-dots"),
    ];
    for (root, window_root, dest) in cases {
        let e = upload_destination(root, window_root, dest).expect_err("refused");
        assert!(!e.is_empty(), "a reason is given");
        for secret in ["secret-", "/home/alice", "/Users/alice"] {
            assert!(!e.contains(secret), "the refusal must not carry {secret:?}: {e}");
        }
    }
}

// ---------------------------------------------------------------------------
// ページとの受け渡しの形(JSON)
// ---------------------------------------------------------------------------

/// 10. UploadItem はページの `{relPath, kind: "dir"}` / `{relPath, kind: "file", size}` から読める。形の違うものは読めない。
#[test]
fn ac121_3_upload_items_read_the_page_s_json() {
    let items: Vec<UploadItem> = serde_json::from_value(serde_json::json!([
        { "relPath": "pics", "kind": "dir" },
        { "relPath": "pics/画面 1.png", "kind": "file", "size": 12 },
        { "relPath": "empty.txt", "kind": "file", "size": 0 },
    ]))
    .expect("the page's items");
    assert_eq!(
        items,
        vec![
            UploadItem { rel_path: "pics".to_string(), kind: UploadKind::Dir },
            UploadItem { rel_path: "pics/画面 1.png".to_string(), kind: UploadKind::File { size: 12 } },
            UploadItem { rel_path: "empty.txt".to_string(), kind: UploadKind::File { size: 0 } },
        ]
    );
    for bad in [
        serde_json::json!({ "relPath": "a", "kind": "file" }),
        serde_json::json!({ "relPath": "a", "kind": "file", "size": -1 }),
        serde_json::json!({ "relPath": "a", "kind": "link" }),
        serde_json::json!({ "kind": "dir" }),
        serde_json::json!({ "relPath": 1, "kind": "dir" }),
    ] {
        assert!(serde_json::from_value::<UploadItem>(bad.clone()).is_err(), "{bad}: not an upload item");
    }
}

/// 11. Resolution は `"replace"` / `"keepBoth"`(Stop はページの側で何も送らないので Rust には来ない)。
#[test]
fn ac121_4_resolutions_read_the_page_s_json() {
    assert_eq!(serde_json::from_value::<Resolution>(serde_json::json!("replace")).unwrap(), Resolution::Replace);
    assert_eq!(serde_json::from_value::<Resolution>(serde_json::json!("keepBoth")).unwrap(), Resolution::KeepBoth);
    for bad in ["stop", "Replace", "keep_both", ""] {
        assert!(serde_json::from_value::<Resolution>(serde_json::json!(bad)).is_err(), "{bad:?} is not a resolution");
    }
}

/// 12. Conflict はページへ `{relPath, existing: "file" | "dir" | "other"}` で渡る。
#[test]
fn ac121_4_conflicts_serialize_as_the_page_reads_them() {
    let conflicts = vec![
        Conflict { rel_path: "a.png".to_string(), existing: ExistingKind::File },
        Conflict { rel_path: "pics".to_string(), existing: ExistingKind::Dir },
        Conflict { rel_path: "pics/link".to_string(), existing: ExistingKind::Other },
    ];
    assert_eq!(
        serde_json::to_value(&conflicts).unwrap(),
        serde_json::json!([
            { "relPath": "a.png", "existing": "file" },
            { "relPath": "pics", "existing": "dir" },
            { "relPath": "pics/link", "existing": "other" },
        ])
    );
}

// ---------------------------------------------------------------------------
// 契約10・11 — sftp の書き込みは 3 つのモジュールだけ・コマンドを動かさない・ログを書かない(ソースの走査)
// ---------------------------------------------------------------------------

fn src_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("src")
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
    let text = std::fs::read_to_string(src_dir().join(rel)).unwrap_or_else(|e| panic!("src/{rel}: {e}"));
    strip_line_comments(&text)
}

/// 13. 新しいモジュールがあり、fs/mod.rs が公開している。
#[test]
fn ac121_10_the_upload_module_exists() {
    let mod_rs = code_of("fs/mod.rs");
    assert!(mod_rs.contains("pub mod ssh_upload;"), "fs/mod.rs declares pub mod ssh_upload;");
    assert!(src_dir().join("fs/ssh_upload.rs").is_file(), "src/fs/ssh_upload.rs exists");
}

/// 14. ssh_upload.rs はプログラムを動かさない(sftp だけ。契約10)。
#[test]
fn ac121_10_the_upload_module_runs_no_commands() {
    let code = code_of("fs/ssh_upload.rs");
    for needle in ["ExecPool", "run_exec", ".exec(", "Command::new", "process::Command", "channel_open_session", "connect_handle"] {
        assert!(!code.contains(needle), "src/fs/ssh_upload.rs must not use {needle} (sftp only, 契約10)");
    }
}

/// 15. ssh_upload.rs と commands/explorer_upload.rs はログを書かない(中身・名前・パスをログに出さない。契約11)。
#[test]
fn ac121_11_the_new_files_log_nothing() {
    for rel in ["fs/ssh_upload.rs", "commands/explorer_upload.rs"] {
        let code = code_of(rel);
        for needle in ["tracing::", "log::", "info!(", "warn!(", "error!(", "debug!(", "trace!(", "println!", "eprintln!", "dbg!", "print!("] {
            assert!(!code.contains(needle), "src/{rel} must not log ({needle}) — no contents, names or paths in the logs (契約11)");
        }
    }
}

/// 16. ssh の root の文書の保存(write_text)は今のまま断る: ssh.rs の write_text は Unsupported を返すだけ(要件121 で開けない)。
#[test]
fn ac121_2_write_text_on_ssh_is_still_refused_in_the_source() {
    let code = code_of("fs/ssh.rs");
    let at = code.find("async fn write_text(").expect("SshProvider::write_text");
    let body = &code[at..at + code[at..].find("\n    }").expect("the end of write_text")];
    assert!(body.contains("FsError::Unsupported"), "write_text still refuses: {body}");
    for needle in ["upload", "run_sftp", "write_file_within", "UploadWriter"] {
        assert!(!body.contains(needle), "write_text must not write ({needle}): {body}");
    }
}
