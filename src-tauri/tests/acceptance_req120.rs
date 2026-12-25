//! 要件120(リモートのターミナルにファイルを落とすと、そのホストへ送ってリモートのパスを貼る)の受け入れテスト — Rust の純関数とソースの走査。
//! 周回1(Rust 側)。sshd を使うものは acceptance_req120_sshd.rs。フロント(リモートの判定・進みの表示・貼り付け・一覧の行)は周回2。
//!
//! 持ち場: AC-120-2(置き場所の名前・同じ名前の付け直し・危ない名前の置き換え)・AC-120-3 の純関数の部分(許された置き場所の外を断る)・
//! AC-120-6 の判定の部分(片づける名前の形と 7 日)・契約7 の Rust の側(合計の上限)・契約4(sftp の書き込みは新しい 2 つのモジュールだけ・コマンドを動かさない)。
//!
//! ## 実装への契約(test-writer 2026-12-20。implementer はこれに従う。要件121 がこの上に積んで土台を使う)
//! 新しいモジュールを 2 つ足す(`src-tauri/src/fs/mod.rs` に `pub mod ssh_write;`・`pub mod ssh_drop;`)。
//!
//! `vellis_lib::fs::ssh_write`(sftp の書き込みの土台。要件120・121 で共有する):
//! ```ignore
//! /// `target` が `allowed_root` の下(真に下。`allowed_root` そのものは不可)かを文字列の段階で確かめる。どちらも `/` で始まる POSIX の絶対パス。
//! /// `..` の部分を 1 つでも含むもの・NUL を含むもの・絶対でないもの・`allowed_root` の外(`drops-evil` のような前方一致を含む)は
//! /// `Err(FsError::PermissionDenied(_))`。`allowed_root` の末尾の `/` は有っても無くても同じ。
//! pub fn check_within_allowed_root(allowed_root: &str, target: &str) -> Result<(), FsError>;
//! impl SshProvider {   // feature provider-ssh。接続は root と同じプール・同じ鍵の確かめ・同じ認証
//!     /// sftp の realpath(".") で解いたリモートのホームの絶対パス(`~` を解いたもの)。
//!     pub async fn remote_home(&self, authority: &Authority) -> Result<String, FsError>;
//!     /// `check_within_allowed_root(allowed_root, target)` を通ったときだけ書く(通らなければ接続も書き込みもしない)。
//!     /// 無い親のフォルダは 0700 で作る。同じフォルダの一時の名前に書いてから `target` に名前を変える(残った一時のファイルを残さない)。
//!     pub async fn write_file_within(&self, authority: &Authority, allowed_root: &str, target: &str, bytes: &[u8]) -> Result<(), FsError>;
//! }
//! ```
//! `vellis_lib::fs::ssh_drop`(要件120 の送り):
//! ```ignore
//! pub const DROPS_DIR: &str = ".cache/vellis/drops";            // リモートのホームからの置き場所
//! pub const DROP_KEEP_DAYS: i64 = 7;                            // 片づけ(契約8)
//! pub const DROP_MAX_TOTAL_BYTES: u64 = 100 * 1024 * 1024;      // 1 回の合計の上限(契約7)
//! pub fn drops_root(home: &str) -> String;                      // "<home>/.cache/vellis/drops"(home の末尾の / は有っても無くても同じ)
//! pub fn drop_folder_name(now: chrono::NaiveDateTime, random: u32) -> String;   // "YYYYMMDD-HHMMSS-xxxx"(xxxx = [0-9a-z] の 4 文字・random から作る)
//! pub fn is_drop_folder_name(name: &str) -> bool;               // drop_folder_name の形(日時として正しいもの)だけ true
//! pub fn drop_folder_expired(name: &str, now: chrono::NaiveDateTime) -> bool;   // 形が合い、名前の日時が now より 7 日より前のときだけ true
//! pub fn safe_file_name(name: &str) -> String;                  // `/`・制御文字を置き換え、空・"."・".." を別の名前に(1 つのパスの部分になる)
//! pub fn unique_file_names(names: &[String]) -> Vec<String>;    // 2 つ目以降に " (2)"・" (3)" を拡張子の前に付ける。大文字小文字の違いだけも同じ名前とみなす
//! pub fn check_drop_total(sizes: &[u64]) -> Result<(), FsError>; // 合計が DROP_MAX_TOTAL_BYTES を超えたら Err(FsError::FileTooLarge(_))
//! pub struct DropFile { pub name: String, pub bytes: Vec<u8> }
//! pub struct DropFailure { pub name: String, pub reason: String }
//! pub struct DropOutcome { pub folder: String, pub written: Vec<String>, pub failed: Vec<DropFailure> }
//! impl SshProvider {   // feature provider-ssh
//!     /// 合計の上限を先に見る(超えたら接続せず何も書かずに Err(FileTooLarge))。リモートのホームを解き、drops_root の下の
//!     /// 7 日より古い形の合うフォルダを中身ごと消し(失敗しても続ける。リンクの先は消さない)、`<drops_root>/<drop_folder_name(now, random)>` を
//!     /// 0700 で作り(親も無ければ 0700 で)、各ファイルを safe_file_name → unique_file_names の名前で write_file_within で書く。
//!     /// `written` は書けたファイルのリモートの絶対パス(落とした順)・`folder` は日時のフォルダの絶対パス・`failed` は書けなかったもの。
//!     pub async fn send_drop(&self, authority: &Authority, files: Vec<DropFile>, now: chrono::NaiveDateTime, random: u32) -> Result<DropOutcome, FsError>;
//! }
//! ```
//! - sftp の書き込み(作る・書く・名前を変える・消す・属性を変える)は `fs/ssh_write.rs` と `fs/ssh_drop.rs` の中だけ(ほかで russh_sftp を使うファイルには
//!   書き込みの呼び出しが無い)。この 2 つは exec のチャネル・`ExecPool`・`std::process::Command` を使わない(契約4)
//! - ログ(tracing)に送った中身・ファイルの名前・リモートのパスを書かない(契約11。実行時の確かめは acceptance_req120_sshd.rs)
//! - `SshProvider::write_text` は今のまま `FsError::Unsupported`(契約4。acceptance_req48.rs の確かめに、置き場所の下の URI でも断ることを足す)
//!
//! ## 赤の源
//! `vellis_lib::fs::ssh_write`・`vellis_lib::fs::ssh_drop` が無いので、このバイナリはコンパイルで赤(既存の家風: acceptance_req104_remote_read.rs)。
//!
//! ## 判断の記録(test-writer 2026-12-20)
//! - パスの検査は文字列の段階で厳しめにする: 中で解決すれば下に収まる `drops/a/../b` も断る(作る側が `..` を含むパスを作ることは無い。要件121 で
//!   利用者の入れるパスを通すときも、解決してから渡す)。`.` や `//` の扱いは固定しない
//! - 時刻は `chrono::NaiveDateTime` で渡す(どの時計で作るかは呼ぶ側が決め、作るときと片づけるときに同じものを使う)。乱数は `u32` で渡し、
//!   4 文字は `[0-9a-z]`。乱数を本当に使っていることは 1000 通りの乱数で 990 通り以上の名前になることで見る(対応の作り方は固定しない)
//! - 「7 日より古い」は真に古いもの(7 日と 1 秒前は消す・7 日の 1 秒手前は残す)。ちょうど 7 日は固定しない。未来の日時・日時として正しくない名前
//!   (13 月・25 時)は消さない
//! - 同じ名前の付け直しは Finder と同じに拡張子の前(`report (2).pdf`)。Claude Code が拡張子で画像と分かるように。拡張子の無い名前・`.env` は末尾
//!   (`README (2)`・`.env (2)`)。付け直した名前が別の落とした名前とぶつかるときも全部違う名前にする。大文字小文字の違いだけの名前も同じ名前とみなす
//!   (リモートが macOS〔大文字小文字を区別しない〕だと名前を変えるときに上書きになるため。契約には無いが、失うものを作らない側に寄せた)
//! - 上限の 100MB は 100 × 1024 × 1024 バイトにした(ちょうどは送る・1 バイトでも超えたら断る)。和が u64 を溢れても断る
//! - 危ない名前の置き換えの文字(`_` など)は固定しない。固定するのは「1 つのパスの部分になる(`/` を含まない・空・`.`・`..` でない・制御文字を含まない)」
//!   ことと、ふつうの名前(空白・日本語・かっこ・ドット始まり)は変えないこと。`a..b.txt` のように部分の中にある `..` は固定しない

use chrono::{Duration as ChronoDuration, NaiveDate, NaiveDateTime};
use std::collections::HashSet;
use std::path::{Path, PathBuf};

use vellis_lib::errors::FsError;
use vellis_lib::fs::provider::FileProvider;
use vellis_lib::fs::ssh::SshProvider;
use vellis_lib::fs::ssh_drop::{
    check_drop_total, drop_folder_expired, drop_folder_name, drops_root, is_drop_folder_name, safe_file_name, unique_file_names,
    DropFailure, DropFile, DropOutcome, DROPS_DIR, DROP_KEEP_DAYS, DROP_MAX_TOTAL_BYTES,
};
use vellis_lib::fs::ssh_write::check_within_allowed_root;

const ROOT: &str = "/home/alice/.cache/vellis/drops";

fn at(y: i32, mo: u32, d: u32, h: u32, mi: u32, s: u32) -> NaiveDateTime {
    NaiveDate::from_ymd_opt(y, mo, d).unwrap().and_hms_opt(h, mi, s).unwrap()
}

fn strings(names: &[&str]) -> Vec<String> {
    names.iter().map(|s| s.to_string()).collect()
}

fn assert_refused(root: &str, target: &str) {
    match check_within_allowed_root(root, target) {
        Err(FsError::PermissionDenied(_)) => {}
        other => panic!("{target:?} must be refused under {root:?} with PermissionDenied, got {other:?}"),
    }
}

// ---------------------------------------------------------------------------
// AC-120-3 — 許された置き場所の外を断る(純関数・文字列の段階)
// ---------------------------------------------------------------------------

/// 1. 置き場所の下(深さを問わない)は通る。置き場所の末尾の `/` は有っても無くても同じ。
#[test]
fn ac120_3_a_path_under_the_allowed_root_passes() {
    for root in [ROOT, "/home/alice/.cache/vellis/drops/"] {
        for target in [
            format!("{ROOT}/20261218-090507-ab12/shot.png"),
            format!("{ROOT}/20261218-090507-ab12/screen shot 1.png"),
            format!("{ROOT}/20261218-090507-ab12/画面の写し.png"),
            format!("{ROOT}/x"),
            format!("{ROOT}/a/b/c/d.txt"),
        ] {
            assert!(check_within_allowed_root(root, &target).is_ok(), "{target:?} is under {root:?}");
        }
    }
}

/// 2. `..` の部分を含むものは、外へ出るものも中に収まるものも断る(`drops/../x`・`drops/a/../../x`・`drops/a/../b`・末尾の `..`)。
#[test]
fn ac120_3_any_parent_component_is_refused() {
    for target in [
        format!("{ROOT}/../x"),
        format!("{ROOT}/../../../.ssh/authorized_keys"),
        format!("{ROOT}/20261218-090507-ab12/../../x"),
        format!("{ROOT}/a/../b"),
        format!("{ROOT}/a/.."),
        format!("{ROOT}/.."),
    ] {
        assert_refused(ROOT, &target);
    }
}

/// 3. 外の絶対パス・前方一致だけのすり抜け(`drops-evil`・`dropsx`)・置き場所そのもの・置き場所の親は断る。
#[test]
fn ac120_3_absolute_paths_outside_and_prefix_lookalikes_are_refused() {
    for target in [
        "/etc/passwd".to_string(),
        "/home/alice/.ssh/authorized_keys".to_string(),
        "/home/alice/.cache/vellis/x".to_string(),
        "/home/alice/.cache/vellis/drops-evil/x".to_string(),
        "/home/alice/.cache/vellis/dropsx".to_string(),
        "/home/alice/.cache/vellis/drops".to_string(),
        "/home/alice/.cache/vellis/drops/".to_string(),
        "/home/alice/.cache/vellis".to_string(),
        "/".to_string(),
    ] {
        assert_refused(ROOT, &target);
    }
}

/// 4. 絶対でないもの(相対・`~` のまま・空)・NUL を含むものは断る。置き場所の側が絶対でない・`..` を含むときも断る。
#[test]
fn ac120_3_relative_tilde_empty_and_nul_are_refused() {
    for target in [
        "".to_string(),
        "x".to_string(),
        "drops/x".to_string(),
        "20261218-090507-ab12/shot.png".to_string(),
        "~/.cache/vellis/drops/x".to_string(),
        format!("{ROOT}/a\0b"),
        format!("{ROOT}/x\0/../../../etc/passwd"),
    ] {
        assert_refused(ROOT, &target);
    }
    assert_refused("home/alice/.cache/vellis/drops", "home/alice/.cache/vellis/drops/x");
    assert_refused("~/.cache/vellis/drops", "~/.cache/vellis/drops/x");
    assert_refused("/home/alice/../bob/.cache/vellis/drops", "/home/alice/../bob/.cache/vellis/drops/x");
    assert_refused("", "/x");
}

// ---------------------------------------------------------------------------
// AC-120-2 — 置き場所と日時のフォルダの名前
// ---------------------------------------------------------------------------

/// 5. 置き場所はホームの下の `.cache/vellis/drops`(契約3)。
#[test]
fn ac120_2_drops_root_is_under_the_remote_home() {
    assert_eq!(DROPS_DIR, ".cache/vellis/drops");
    assert_eq!(drops_root("/home/alice"), "/home/alice/.cache/vellis/drops");
    assert_eq!(drops_root("/home/alice/"), "/home/alice/.cache/vellis/drops");
    assert_eq!(drops_root("/Users/someone san"), "/Users/someone san/.cache/vellis/drops");
}

/// 6. 日時のフォルダの名前は `YYYYMMDD-HHMMSS-xxxx`(xxxx = [0-9a-z] の 4 文字)。同じ引数なら同じ名前(時刻と乱数は引数だけで決まる)。
#[test]
fn ac120_2_drop_folder_name_is_date_time_and_four_characters() {
    let now = at(2026, 12, 18, 9, 5, 7);
    for random in [0u32, 1, 35, 36, 1295, 1296, 0xdead_beef, u32::MAX] {
        let name = drop_folder_name(now, random);
        assert_eq!(name.len(), 20, "{name:?}");
        assert!(name.starts_with("20261218-090507-"), "{name:?}");
        let suffix = &name[16..];
        assert!(
            suffix.chars().all(|c| c.is_ascii_digit() || c.is_ascii_lowercase()),
            "{name:?}: the 4 characters are [0-9a-z]"
        );
        assert_eq!(drop_folder_name(now, random), name, "pure: the same arguments make the same name");
        assert!(is_drop_folder_name(&name), "{name:?} is the shape it makes");
        assert!(check_within_allowed_root(ROOT, &format!("{ROOT}/{name}/x.png")).is_ok());
    }
    assert_eq!(&drop_folder_name(at(2027, 1, 2, 23, 59, 58), 7)[..16], "20270102-235958-");
}

/// 7. 4 文字は乱数から作る: 1000 通りの乱数で 990 通り以上の名前になる。
#[test]
fn ac120_2_the_four_characters_come_from_the_random_number() {
    let now = at(2026, 12, 18, 9, 5, 7);
    let names: HashSet<String> = (0u32..1000).map(|r| drop_folder_name(now, r.wrapping_mul(2_654_435_761))).collect();
    assert!(names.len() >= 990, "only {} distinct names out of 1000 random numbers", names.len());
}

// ---------------------------------------------------------------------------
// AC-120-2 — 危ない名前の置き換え・同じ名前の付け直し
// ---------------------------------------------------------------------------

fn assert_one_component(input: &str, out: &str) {
    assert!(!out.is_empty(), "{input:?} → {out:?}: not empty");
    assert!(out != "." && out != "..", "{input:?} → {out:?}: not . or ..");
    assert!(!out.contains('/'), "{input:?} → {out:?}: no /");
    assert!(!out.contains('\0'), "{input:?} → {out:?}: no NUL");
    assert!(!out.chars().any(|c| c.is_control()), "{input:?} → {out:?}: no control characters");
    let folder = "20261218-090507-ab12";
    assert!(
        check_within_allowed_root(ROOT, &format!("{ROOT}/{folder}/{out}")).is_ok(),
        "{input:?} → {out:?}: stays inside the drops folder"
    );
}

/// 8. ふつうの名前(空白・日本語・かっこ・ドット始まり・ドットが多い)は変えない。
#[test]
fn ac120_2_ordinary_names_are_kept() {
    for name in [
        "report.pdf",
        "screen shot 1.png",
        "画面の写し 2026-12-18 9.05.07.png",
        "my file (1).txt",
        ".env",
        "a.b.c",
        "Capture d’écran.png",
    ] {
        assert_eq!(safe_file_name(name), name);
    }
}

/// 9. `/`・`..`・`.`・空・制御文字(NUL・改行・タブ・ESC・DEL・C1)は置き換え、1 つのパスの部分になる(置き場所の外を指さない)。
#[test]
fn ac120_2_dangerous_names_become_one_path_component() {
    for name in [
        "",
        ".",
        "..",
        "/",
        "a/b.png",
        "../../etc/passwd",
        "../x",
        "/etc/passwd",
        "line\nbreak.txt",
        "tab\there.txt",
        "nul\0x.txt",
        "esc\x1b[31mred.txt",
        "del\x7f.txt",
        "nel\u{0085}.txt",
        "\r",
    ] {
        let out = safe_file_name(name);
        assert_one_component(name, &out);
    }
}

/// 10. 同じ名前の 2 つ目以降は拡張子の前に ` (2)`・` (3)`。拡張子の無い名前・`.env` は末尾。1 つ目と違う名前はそのまま・順はそのまま。
#[test]
fn ac120_2_duplicate_names_get_a_number_before_the_extension() {
    assert_eq!(
        unique_file_names(&strings(&["a.png", "a.png", "a.png"])),
        strings(&["a.png", "a (2).png", "a (3).png"])
    );
    assert_eq!(unique_file_names(&strings(&["README", "README"])), strings(&["README", "README (2)"]));
    assert_eq!(unique_file_names(&strings(&[".env", ".env"])), strings(&[".env", ".env (2)"]));
    assert_eq!(
        unique_file_names(&strings(&["report.pdf", "shot.png", "report.pdf"])),
        strings(&["report.pdf", "shot.png", "report (2).pdf"])
    );
    assert_eq!(unique_file_names(&strings(&["a.png", "b.png"])), strings(&["a.png", "b.png"]));
    assert_eq!(unique_file_names(&[]), Vec::<String>::new());
    assert_eq!(
        unique_file_names(&strings(&["画面の写し.png", "画面の写し.png"])),
        strings(&["画面の写し.png", "画面の写し (2).png"])
    );
}

/// 11. 付け直した名前が別の落とした名前とぶつかっても、大文字小文字の違いだけでも、全部違う名前になる(1 つ目はそのまま)。
#[test]
fn ac120_2_renamed_names_never_collide() {
    for names in [
        strings(&["a.png", "a.png", "a (2).png"]),
        strings(&["a (2).png", "a.png", "a.png"]),
        strings(&["Shot.png", "shot.png", "SHOT.PNG"]),
        strings(&["x", "x", "x (2)", "x (2)", "x (3)"]),
    ] {
        let out = unique_file_names(&names);
        assert_eq!(out.len(), names.len(), "{names:?}");
        assert_eq!(out[0], names[0], "{names:?}: the first is kept");
        let lower: HashSet<String> = out.iter().map(|s| s.to_lowercase()).collect();
        assert_eq!(lower.len(), out.len(), "{names:?} → {out:?}: all different (case ignored)");
    }
}

/// 12. 置き換えてから付け直すと、ぶつかる名前(`a/b` と `a_b` など)も全部違う 1 つのパスの部分になる。
#[test]
fn ac120_2_sanitized_then_deduplicated_names_are_distinct_components() {
    let names = ["a/b.png", "a\nb.png", "a\tb.png", "..", ".", "", "", "a?b.png"];
    let safe: Vec<String> = names.iter().map(|n| safe_file_name(n)).collect();
    let out = unique_file_names(&safe);
    let lower: HashSet<String> = out.iter().map(|s| s.to_lowercase()).collect();
    assert_eq!(lower.len(), out.len(), "{out:?}");
    for (input, name) in names.iter().zip(&out) {
        assert_one_component(input, name);
    }
}

// ---------------------------------------------------------------------------
// AC-120-6 — 片づけの判定(形と 7 日)
// ---------------------------------------------------------------------------

/// 13. 形の合う名前だけを片づけの対象とみなす。
#[test]
fn ac120_6_only_the_drop_folder_shape_is_recognized() {
    for name in ["20261218-090507-ab12", "20261218-090507-0000", "20000101-000000-zzzz", "20261231-235959-a1b2"] {
        assert!(is_drop_folder_name(name), "{name:?}");
    }
    for name in [
        "",
        "notes",
        "20261218-090507",
        "20261218-090507-",
        "20261218-090507-ab1",
        "20261218-090507-ab123",
        "20261218-090507-AB12",
        "20261218-090507-ab_2",
        "20261218-090507-ab 2",
        "x20261218-090507-ab12",
        "20261218-090507-ab12 ",
        " 20261218-090507-ab12",
        "20261218-090507-ab12.png",
        "20261218-090507-ab12 (2)",
        "2026-12-18-090507-ab12",
        "20261218_090507_ab12",
        "20261318-090507-ab12",
        "20261232-090507-ab12",
        "20261218-250507-ab12",
        "20261218-096007-ab12",
        "２0261218-090507-ab12",
    ] {
        assert!(!is_drop_folder_name(name), "{name:?} is not a folder Vellis made");
    }
}

/// 14. 7 日より古い(真に古い)形の合うフォルダだけ消す。6 日前・7 日の 1 秒手前・未来は残す。
#[test]
fn ac120_6_only_folders_older_than_seven_days_expire() {
    assert_eq!(DROP_KEEP_DAYS, 7);
    let now = at(2026, 12, 20, 12, 0, 0);
    let name_at = |t: NaiveDateTime| drop_folder_name(t, 42);
    assert!(drop_folder_expired(&name_at(now - ChronoDuration::days(8)), now), "8 days old");
    assert!(drop_folder_expired(&name_at(now - ChronoDuration::days(7) - ChronoDuration::seconds(1)), now), "7 days and a second");
    assert!(drop_folder_expired("20000101-000000-zzzz", now), "very old");
    assert!(!drop_folder_expired(&name_at(now - ChronoDuration::days(6)), now), "6 days old");
    assert!(!drop_folder_expired(&name_at(now - ChronoDuration::days(7) + ChronoDuration::seconds(1)), now), "a second short of 7 days");
    assert!(!drop_folder_expired(&name_at(now), now), "just made");
    assert!(!drop_folder_expired(&name_at(now + ChronoDuration::days(1)), now), "in the future");
}

/// 15. 形の違う名前は、古い日時が入っていても消さない。
#[test]
fn ac120_6_other_names_never_expire() {
    let now = at(2026, 12, 20, 12, 0, 0);
    for name in [
        "notes",
        "20201218-090507",
        "old-20201218-090507-ab12",
        "20201218-090507-ab12.bak",
        "20201218-090507-AB12",
        "20201318-090507-ab12",
        "",
        ".",
        "..",
    ] {
        assert!(!drop_folder_expired(name, now), "{name:?}");
    }
}

// ---------------------------------------------------------------------------
// 契約7 の Rust の側 — 1 回の合計の上限
// ---------------------------------------------------------------------------

/// 16. 合計がちょうど 100MB までは通り、1 バイトでも超えたら FileTooLarge。和が溢れても断る。
#[test]
fn ac120_7_the_total_over_100_mb_is_refused() {
    assert_eq!(DROP_MAX_TOTAL_BYTES, 100 * 1024 * 1024);
    assert!(check_drop_total(&[]).is_ok());
    assert!(check_drop_total(&[DROP_MAX_TOTAL_BYTES]).is_ok());
    assert!(check_drop_total(&[DROP_MAX_TOTAL_BYTES / 2, DROP_MAX_TOTAL_BYTES / 2]).is_ok());
    assert!(check_drop_total(&[1; 1000]).is_ok());
    for sizes in [
        vec![DROP_MAX_TOTAL_BYTES + 1],
        vec![DROP_MAX_TOTAL_BYTES - 10, 11],
        vec![DROP_MAX_TOTAL_BYTES, 1],
        vec![u64::MAX, 2],
        vec![u64::MAX / 2 + 1, u64::MAX / 2 + 1],
    ] {
        match check_drop_total(&sizes) {
            Err(FsError::FileTooLarge(_)) => {}
            other => panic!("{sizes:?} must be FileTooLarge, got {other:?}"),
        }
    }
}

/// 17. 送りの型(DropFile・DropOutcome・DropFailure)の形。
#[test]
fn ac120_4_the_drop_types() {
    let file = DropFile { name: "shot.png".to_string(), bytes: vec![1, 2, 3] };
    assert_eq!(file.name, "shot.png");
    assert_eq!(file.bytes, vec![1, 2, 3]);
    let outcome = DropOutcome {
        folder: format!("{ROOT}/20261218-090507-ab12"),
        written: vec![format!("{ROOT}/20261218-090507-ab12/shot.png")],
        failed: vec![DropFailure { name: "big.bin".to_string(), reason: "permission denied".to_string() }],
    };
    assert_eq!(outcome.written.len(), 1);
    assert_eq!(outcome.failed[0].name, "big.bin");
    assert!(!outcome.folder.is_empty() && !outcome.failed[0].reason.is_empty());
}

// ---------------------------------------------------------------------------
// AC-120-3 — ssh の root の文書の保存は今のまま断る
// ---------------------------------------------------------------------------

/// 18. 置き場所の下を指す ssh の URI でも、`write_text` は接続せずに Unsupported(要件120 は write_text を開けない)。
#[tokio::test]
async fn ac120_3_write_text_on_ssh_stays_unsupported_even_under_drops() {
    let provider = SshProvider::new();
    for uri in [
        "ssh://alice@host.invalid/home/alice/.cache/vellis/drops/20261218-090507-ab12/x.md",
        "ssh://host.invalid/home/alice/notes/memo.md",
    ] {
        match provider.write_text(uri, "content").await {
            Err(FsError::Unsupported(_)) => {}
            other => panic!("{uri}: write_text must stay Unsupported, got {other:?}"),
        }
    }
}

// ---------------------------------------------------------------------------
// 契約4 — sftp の書き込みは新しい 2 つのモジュールだけ・コマンドを新しく動かさない(ソースの走査)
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

fn rust_sources() -> Vec<(String, String)> {
    fn walk(dir: &Path, base: &Path, out: &mut Vec<(String, String)>) {
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                walk(&path, base, out);
            } else if path.extension().is_some_and(|e| e == "rs") {
                let rel = path.strip_prefix(base).unwrap().to_string_lossy().replace('\\', "/");
                out.push((rel, std::fs::read_to_string(&path).unwrap()));
            }
        }
    }
    let mut out = Vec::new();
    walk(&src_dir(), &src_dir(), &mut out);
    out
}

// 要件121 で改めた(2026-12-20・仕様の変更に合わせる。根拠= req-121.md 契約10「sftp の書き込みを使うのは要件120 とこの機能だけ」): Explorer の送りの
// モジュール fs/ssh_upload.rs を書いてよいモジュールに足す(3 つ。ほかのファイルで書かないこと・3 つがプログラムを動かさないことは変えない)。
const WRITE_MODULES: [&str; 3] = ["fs/ssh_write.rs", "fs/ssh_drop.rs", "fs/ssh_upload.rs"];

/// sftp の書き込みの呼び出し(russh_sftp の `SftpSession` の書く・作る・名前を変える・消す・属性を変える)。
const SFTP_WRITE_CALLS: [&str; 14] = [
    "OpenFlags::WRITE",
    "OpenFlags::CREATE",
    "OpenFlags::TRUNCATE",
    "OpenFlags::APPEND",
    ".create(",
    ".create_dir(",
    ".write(",
    ".rename(",
    ".remove_file(",
    ".remove_dir(",
    ".set_metadata(",
    ".symlink(",
    ".hardlink(",
    ".mkdir(",
];

/// 19. 新しい 2 つのモジュールがあり、fs/mod.rs が公開している。
#[test]
fn ac120_4_the_two_write_modules_exist() {
    let mod_rs = std::fs::read_to_string(src_dir().join("fs/mod.rs")).unwrap();
    assert!(mod_rs.contains("pub mod ssh_write;"), "fs/mod.rs declares pub mod ssh_write;");
    assert!(mod_rs.contains("pub mod ssh_drop;"), "fs/mod.rs declares pub mod ssh_drop;");
    for rel in WRITE_MODULES {
        assert!(src_dir().join(rel).is_file(), "src/{rel} exists");
    }
}

/// 20. ほかで russh_sftp を使うファイル(今は fs/ssh.rs)には sftp の書き込みの呼び出しが無い(書くのは新しい 2 つのモジュールだけ)。
#[test]
fn ac120_4_sftp_writes_live_only_in_the_two_modules() {
    let mut checked = 0;
    for (rel, text) in rust_sources() {
        if WRITE_MODULES.contains(&rel.as_str()) {
            continue;
        }
        let code = strip_line_comments(&text);
        if !(code.contains("russh_sftp") || code.contains("SftpSession")) {
            continue;
        }
        checked += 1;
        for call in SFTP_WRITE_CALLS {
            assert!(!code.contains(call), "src/{rel} uses sftp {call} — sftp writes belong in {WRITE_MODULES:?} only (契約4)");
        }
    }
    assert!(checked >= 1, "fs/ssh.rs uses russh_sftp, so at least one file is checked");
}

/// 21. 新しい 2 つのモジュールはコマンドを動かさない(exec のチャネル・ExecPool・std::process::Command を使わない)。
#[test]
fn ac120_4_the_write_modules_run_no_commands() {
    for rel in WRITE_MODULES {
        let text = std::fs::read_to_string(src_dir().join(rel)).unwrap_or_else(|e| panic!("src/{rel}: {e}"));
        let code = strip_line_comments(&text);
        for needle in ["ExecPool", "run_exec", ".exec(", "Command::new", "process::Command", "channel_open_session", "connect_handle"] {
            assert!(!code.contains(needle), "src/{rel} must not use {needle} (sftp only, 契約4)");
        }
    }
}
