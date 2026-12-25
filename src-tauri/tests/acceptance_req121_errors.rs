//! 要件121 の受け入れテスト — 送りのエラーの文(窓の進みの行の `Could not upload to <host>: <理由>` の <理由>)に、サーバーが返した文を
//! そのまま出さない(契約11: 名前・パスを出さない。security-review 1 回目の所見 2 を直すもの・test-writer 2026-12-20 仕上げ)。
//!
//! ## 実装への契約(implementer はこれに従う)
//! `src-tauri/src/commands/explorer_upload.rs` の `upload_error` を純関数として外から呼べるようにする:
//! ```ignore
//! pub fn upload_error(e: FsError) -> String;
//! ```
//! - `FsError::PermissionDenied(message)` は、今のまま `message` を返す(Vellis 自身の断りの文= OVER_LIMIT_MESSAGE など)
//! - それ以外は、中身(サーバーが返す文・io のエラーの文)を使わず、種類ごとの固定の 1 行にする:
//!   - 接続: `FsError::Io` で、種類が TimedOut・ConnectionRefused・ConnectionReset・ConnectionAborted・NotConnected・BrokenPipe・
//!     UnexpectedEof・HostUnreachable・NetworkUnreachable・NetworkDown
//!   - 容量: `FsError::FileTooLarge`、`FsError::Io` で種類が StorageFull・QuotaExceeded・FileTooLarge
//!   - 見つからない: `FsError::NotFound`、`FsError::Io` で種類が NotFound
//!   - その他: 上のどれでもないもの(`FsError::Io` の Other など・InvalidUtf8・Unsupported・UnsupportedScheme・NotAFile)
//! - 文の言い回しは固定しない(英語の 1 文でよい)。固定するのは: 種類が同じなら中身によらず同じ文・4 つの種類は互いに違う文・
//!   空でない 1 行・サーバーの文(パスらしい `/…` や名前)が入らないこと
//!
//! ## 赤の源
//! `upload_error` が `pub` でない(外から呼べない)ので、このファイルはコンパイルで赤。`pub` にしただけでは、FileTooLarge は中身を
//! そのまま返し、ほかは `to_string()` の 1 行目(サーバーの文を含む)を返すので赤。
//!
//! ## 判断の記録(test-writer 2026-12-20 仕上げ)
//! - 認証の失敗は、今の SshProvider では `FsError::PermissionDenied`(「ssh-agent auth: …」「no key accepted by …」)で届き、権限の断りと
//!   型では分けられない。PermissionDenied は今のまま中身を返す(指示のとおり)ので、認証と権限の固定文はここでは固定しない
//!   (PermissionDenied の中身に手元の鍵のパス=「identity file <パス> auth」が入りうる点は報告に回す)
//! - 切れた接続の多くは russh_sftp の文で `FsError::Io`(種類 Other)として届く(ssh.rs の sftp_to_fs)。種類だけでは接続と分けられない
//!   ので「その他」にした(種類で分かるものだけを「接続」にする)

use std::io::{Error as IoError, ErrorKind};

use vellis_lib::commands::explorer_upload::upload_error;
use vellis_lib::errors::FsError;
use vellis_lib::fs::ssh_upload::OVER_LIMIT_MESSAGE;

/// サーバーが返しうる、パスと名前の入った文。
const SERVER_TEXTS: [&str; 2] = [
    "/srv/data/secret-dir/secret-name.txt: No such file or directory",
    "write failed for '/home/alice/proj/秘密の名前.png' (quota of alice exceeded)",
];

fn io(kind: ErrorKind, text: &str) -> FsError {
    FsError::Io(IoError::new(kind, text.to_string()))
}

const CONNECTION_KINDS: [ErrorKind; 10] = [
    ErrorKind::TimedOut,
    ErrorKind::ConnectionRefused,
    ErrorKind::ConnectionReset,
    ErrorKind::ConnectionAborted,
    ErrorKind::NotConnected,
    ErrorKind::BrokenPipe,
    ErrorKind::UnexpectedEof,
    ErrorKind::HostUnreachable,
    ErrorKind::NetworkUnreachable,
    ErrorKind::NetworkDown,
];

/// 種類ごとの、サーバーの文 `text` を持つエラー。
fn kinds(text: &str) -> Vec<(&'static str, FsError)> {
    let mut out: Vec<(&'static str, FsError)> = Vec::new();
    for kind in CONNECTION_KINDS {
        out.push(("connection", io(kind, text)));
    }
    out.push(("space", FsError::FileTooLarge(text.to_string())));
    for kind in [ErrorKind::StorageFull, ErrorKind::QuotaExceeded, ErrorKind::FileTooLarge] {
        out.push(("space", io(kind, text)));
    }
    out.push(("not-found", FsError::NotFound(text.to_string())));
    out.push(("not-found", io(ErrorKind::NotFound, text)));
    out.push(("other", io(ErrorKind::Other, text)));
    out.push(("other", FsError::Unsupported(text.to_string())));
    out.push(("other", FsError::UnsupportedScheme(text.to_string())));
    out.push(("other", FsError::NotAFile(text.to_string())));
    out.push(("other", FsError::InvalidUtf8));
    out
}

fn assert_carries_nothing_of_the_server(shown: &str, what: &str) {
    for secret in ["/srv", "/home", "secret", "秘密", "alice", "proj", "No such file", "quota", ".txt", ".png"] {
        assert!(!shown.contains(secret), "{what}: the shown text must not carry {secret:?} from the server: {shown:?}");
    }
    assert!(!shown.trim().is_empty(), "{what}: a reason is shown");
    assert!(!shown.contains('\n') && !shown.contains('\r'), "{what}: one line: {shown:?}");
}

/// 1. PermissionDenied 以外は、サーバーの文(パス・名前)を窓に出さない。空でない 1 行。
#[test]
fn ac121_11_upload_errors_other_than_refusals_carry_no_server_text() {
    for text in SERVER_TEXTS {
        for (kind, e) in kinds(text) {
            let what = format!("{kind} {e:?}");
            assert_carries_nothing_of_the_server(&upload_error(e), &what);
        }
    }
}

/// 2. 種類が同じなら、サーバーの文によらず同じ固定の文。接続・容量・見つからない・その他の 4 つは互いに違う文。
#[test]
fn ac121_8_upload_errors_are_one_fixed_text_per_kind() {
    let mut by_kind: std::collections::BTreeMap<&'static str, std::collections::BTreeSet<String>> = Default::default();
    for text in SERVER_TEXTS.iter().copied().chain(["", "Failure", "channel closed"]) {
        for (kind, e) in kinds(text) {
            by_kind.entry(kind).or_default().insert(upload_error(e));
        }
    }
    for (kind, texts) in &by_kind {
        assert_eq!(texts.len(), 1, "{kind}: one fixed text whatever the server said: {texts:?}");
    }
    let shown: std::collections::BTreeSet<&String> = by_kind.values().flat_map(|t| t.iter()).collect();
    assert_eq!(shown.len(), 4, "connection, space, not found and other are told apart: {by_kind:?}");
}

/// 3. PermissionDenied は今のまま中身を返す(Vellis 自身の断りの文。1GB の上限の文もそのまま)。
#[test]
fn ac121_7_refusals_keep_their_own_words() {
    assert_eq!(upload_error(FsError::PermissionDenied(OVER_LIMIT_MESSAGE.to_string())), OVER_LIMIT_MESSAGE);
    assert_eq!(upload_error(FsError::PermissionDenied("a name cannot be written".to_string())), "a name cannot be written");
    let fixed: std::collections::BTreeSet<String> = kinds("x").into_iter().map(|(_, e)| upload_error(e)).collect();
    assert!(!fixed.contains(OVER_LIMIT_MESSAGE), "the limit's words are not one of the fixed texts");
}
