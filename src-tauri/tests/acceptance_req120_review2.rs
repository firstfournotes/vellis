//! 要件120 の受け入れテスト — /code-review 2 回目(2026-12-20・79421f90)の指摘を受けた追加(純関数とソースの走査)。
//! 実 sshd で確かめるもの(既存のファイルの置き換え・空の送り)は acceptance_req120_sshd.rs の末尾。
//!
//! 持ち場:
//! - (軽) 契約1 ③: `-S <ctl_path>`(ControlMaster のソケット)も接続先を変える。`ssh -S /tmp/m dev` は行き先が分からない
//! - (軽) 契約2: decode_drop_request は files が空(0 件)を Err にする(空の drops フォルダを作らない・片づけも走らせない)
//! - (軽) 契約7: read_local_drop_files は、大きさを見たあとに伸びたファイルがあっても、読む量の合計が上限を超えない
//! - (軽) 契約1: ①(ssh の root)・②(登録のホスト=tmux のタブ)で許される行き先は、同じ窓の別のタブの分からない ssh があっても断らない
//!   (分からない ssh で断るのは、③ の前面の ssh だけで許されるとき)
//!
//! ## 実装への契約(test-writer 2026-12-20 周回4。implementer はこれに従う)
//! `vellis_lib::terminal::ssh_host::ssh_destination_unclear`: 接続先を変えるオプションに `-S` を足す(値が離れていても `-S /tmp/m`、
//! くっついていても `-S/tmp/m`、まとめた旗 `-AS /tmp/m`、接続先の後ろ `dev -S /tmp/m`)。ほかは今のまま。
//!
//! `vellis_lib::terminal::remote_drop`:
//! ```ignore
//! /// `target` が ①(`root_uri` の ssh の root の `[user@]host[:port]`)か ②(`registered` のどれか)で、この窓に出ている行き先か。
//! /// 前面の ssh(③)は見ない。`drop_host_allowed(target, root_uri, registered, &[]).is_ok()` と同じ答え(危ない名前は false)。
//! pub fn drop_host_of_root_or_registered(target: &str, root_uri: Option<&str>, registered: &[String]) -> bool;
//! ```
//! - `commands/terminal_remote_drop.rs` の checked_host は、drop_host_unclear が true でも drop_host_of_root_or_registered が true なら
//!   断らずに先へ進む(UNCLEAR_HOST_MESSAGE で断るのは、①② のどちらでもなく、③ の分からない ssh と同じ行き先のときだけ)。
//!   acceptance_req120_review.rs の 7(drop_host_unclear( が drop_host_allowed( より前に書かれている)は今のまま満たす
//! - `decode_drop_request`: ヘッダーの files が空の配列なら Err(文言は固定しない)
//! - `read_local_drop_files`: 読む量を上限で打ち切る(大きさを見たあとに伸びたファイルを、上限を超えて読まない)。伸びたファイルを
//!   unreadable に回すか、FileTooLarge で全体を断るかは固定しない(読んだ中身の合計が上限以下であることだけを見る)
//!
//! ## 赤の源
//! `drop_host_of_root_or_registered` が無いので、このバイナリはコンパイルで赤。`-S` は今の実装では false(分かる)、空の files は Ok、
//! checked_host は ①② を見ずに断る、伸びたファイルは上限を超えて読む ので、それぞれ赤。
//!
//! ## 判断の記録(test-writer 2026-12-20 周回4)
//! - checked_host は private で設定のファイル(registered_hosts)と本物のプロセスを読むので、振る舞いでは確かめられない。①② の判定を
//!   純関数 drop_host_of_root_or_registered に出し、その振る舞いと、checked_host の中で UNCLEAR_HOST_MESSAGE の前にそれを見ることを
//!   ソースの走査で固定した。acceptance_req120_review.rs の 7 の決まり(drop_host_unclear( が drop_host_allowed( より前)と両立する形にした
//!   (7 の説明の文「root・remoteHosts に同じ名前があっても送らない」は今回の指摘と食い違うが、7 の判定そのものは変えずに満たせるので
//!   変えない。説明の文を直すかは報告に回した)
//! - `-S none`(制御のソケットを使わない)は固定しない(指摘に挙がったのは `-S <ctl_path>` だけ)
//! - 伸びるファイルは、本物の別のスレッドが書き足して作る(大きさを見たあとに伸びる時機は決められないので、何回か試し、
//!   どの回でも読んだ合計が上限以下であることを見る)。緑の実装ではどの回も通り、今の実装では上限を超えて読む回が出る

use std::fs::OpenOptions;
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use vellis_lib::errors::FsError;
use vellis_lib::fs::ssh_drop::DROP_MAX_TOTAL_BYTES;
use vellis_lib::terminal::remote_drop::{
    decode_drop_request, drop_host_allowed, drop_host_of_root_or_registered, read_local_drop_files,
};
use vellis_lib::terminal::ssh_host::{ssh_destination, ssh_destination_unclear, SshHost};

fn argv(words: &[&str]) -> Vec<String> {
    words.iter().map(|w| w.to_string()).collect()
}

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

// ---------------------------------------------------------------------------
// (軽) 契約1 ③ — `-S <ctl_path>` も行き先が分からない
// ---------------------------------------------------------------------------

/// 1. `-S`(離れた値・くっついた値・まとめた旗・接続先の後ろ)は「分からない」。行き先(タブの名前)は今のまま dev。
#[test]
fn ac120_1_ssh_with_a_control_path_is_unclear() {
    let unclear: &[&[&str]] = &[
        &["ssh", "-S", "/tmp/m", "dev"],
        &["ssh", "-S/tmp/m", "dev"],
        &["ssh", "-AS", "/tmp/m", "dev"],
        &["ssh", "-t", "-S", "~/.ssh/cm-%r@%h:%p", "alice@dev"],
        &["ssh", "dev", "-S", "/tmp/m"],
    ];
    for words in unclear {
        let words = argv(words);
        assert!(ssh_destination_unclear(&words), "{words:?}: a control socket may lead to another host");
        assert_eq!(ssh_destination(&words).map(|h| h.host), Some("dev".to_string()), "{words:?}: the tab still shows dev");
    }
    // The command after the destination is not an option.
    assert!(!ssh_destination_unclear(&argv(&["ssh", "dev", "ls", "-S"])), "a -S in the command is not ssh's");
}

// ---------------------------------------------------------------------------
// (軽) 契約2 — files が空の送りは Err
// ---------------------------------------------------------------------------

fn body_of(header: &str, contents: &[u8]) -> Vec<u8> {
    let mut out = (header.len() as u32).to_be_bytes().to_vec();
    out.extend_from_slice(header.as_bytes());
    out.extend_from_slice(contents);
    out
}

/// 2. `"files":[]` は(中身が無くても)Err。1 件なら今のまま通る。
#[test]
fn ac120_2_a_drop_request_without_files_is_refused() {
    let empty = body_of(r#"{"host":"dev","files":[]}"#, &[]);
    assert!(decode_drop_request(&empty).is_err(), "no files: nothing to send (no empty drops folder, no cleanup)");
    let one = body_of(r#"{"host":"dev","files":[{"name":"a.txt","size":3}]}"#, b"abc");
    let req = decode_drop_request(&one).expect("one file decodes as before");
    assert_eq!(req.host, "dev");
    assert_eq!(req.files.len(), 1);
    assert_eq!(req.files[0].bytes, b"abc");
}

// ---------------------------------------------------------------------------
// (軽) 契約7 — 大きさを見たあとに伸びたファイルも、上限を超えて読まない
// ---------------------------------------------------------------------------

/// 3. 上限の 4MB 手前のファイルを置き、読み始めたすぐあとに別のスレッドが 8MB 書き足す。Ok なら読んだ中身の合計は上限以下
///    (伸びたファイルを unreadable に回すか、FileTooLarge で断るかは固定しない)。何回か試して、どの回でも超えない。
#[test]
fn ac120_7_a_file_that_grows_after_its_size_is_looked_at_is_not_read_past_the_limit() {
    const HEADROOM: u64 = 4 * 1024 * 1024;
    const GROWTH: usize = 8 * 1024 * 1024;
    const CHUNK: usize = 256 * 1024;
    let base = PathBuf::from(env!("CARGO_TARGET_TMPDIR"));
    std::fs::create_dir_all(&base).unwrap();
    let mut over = Vec::new();
    let mut ok_runs = 0;
    for attempt in 0..5 {
        let dir = tempfile::Builder::new().prefix("req120-grow-").tempdir_in(&base).unwrap();
        let root = dir.path().join("proj");
        std::fs::create_dir_all(&root).unwrap();
        let path = root.join("growing.log");
        let file = std::fs::File::create(&path).unwrap();
        file.set_len(DROP_MAX_TOTAL_BYTES - HEADROOM).unwrap();
        drop(file);

        let stop = Arc::new(AtomicBool::new(false));
        let writer = {
            let path = path.clone();
            let stop = stop.clone();
            std::thread::spawn(move || {
                // After the sizes are looked at (tens of microseconds), while ~96 MB are being read (milliseconds).
                // Should the size be looked at after the growth, it is FileTooLarge (fine): the next attempt tries again.
                std::thread::sleep(Duration::from_micros(300));
                let mut f = OpenOptions::new().append(true).open(&path).unwrap();
                let chunk = vec![b'x'; CHUNK];
                let mut done = 0;
                while done < GROWTH && !stop.load(Ordering::Relaxed) {
                    f.write_all(&chunk).unwrap();
                    done += CHUNK;
                }
                f.flush().unwrap();
            })
        };
        let root_uri = format!("file://{}", root.display());
        let result = read_local_drop_files(Some(root_uri.as_str()), &[path.to_string_lossy().into_owned()]);
        stop.store(true, Ordering::Relaxed);
        writer.join().unwrap();
        match result {
            Ok(read) => {
                ok_runs += 1;
                let total: u64 = read.files.iter().map(|f| f.bytes.len() as u64).sum();
                if total > DROP_MAX_TOTAL_BYTES {
                    over.push((attempt, total));
                }
            }
            Err(FsError::FileTooLarge(_)) => {}
            Err(e) => panic!("attempt {attempt}: an unexpected error: {e}"),
        }
    }
    assert!(over.is_empty(), "read past the 100 MB limit ({DROP_MAX_TOTAL_BYTES} bytes) in (attempt, bytes): {over:?} (Ok runs: {ok_runs})");
}

// ---------------------------------------------------------------------------
// (軽) 契約1 — ①② で許される行き先は、別のタブの分からない ssh があっても断らない
// ---------------------------------------------------------------------------

fn registered(names: &[&str]) -> Vec<String> {
    names.iter().map(|s| s.to_string()).collect()
}

/// 4. drop_host_of_root_or_registered: ① root の `[user@]host[:port]`・② 登録のホストなら true。③ の前面の ssh だけ・危ない名前・別の名前は false。
///    drop_host_allowed(…, &[]) が Ok かどうかと同じ答え。
#[test]
fn ac120_1_root_or_registered_targets_are_told_apart_from_foreground_ones() {
    let root = Some("ssh://alice@devbox:2222/home/alice/proj");
    let reg = registered(&["dev", "bob@mini"]);
    let cases: &[(&str, Option<&str>, bool)] = &[
        ("alice@devbox:2222", root, true),
        ("dev", root, true),
        ("bob@mini", None, true),
        ("dev", None, true),
        ("devbox", root, false),
        ("alice@devbox", root, false),
        ("mini", None, false),
        ("work", None, false),
        ("-oProxyCommand=x", None, false),
        ("", None, false),
    ];
    for (target, root_uri, expected) in cases {
        assert_eq!(drop_host_of_root_or_registered(target, *root_uri, &reg), *expected, "{target:?} with root {root_uri:?}");
        assert_eq!(
            drop_host_allowed(target, *root_uri, &reg, &[]).is_ok(),
            *expected,
            "{target:?}: the same answer as drop_host_allowed without the foreground ssh"
        );
    }
    // A foreground ssh alone does not count here.
    let foreground = [SshHost { host: "work".to_string(), user: None }];
    assert!(drop_host_allowed("work", None, &reg, &foreground).is_ok(), "test setup: ③ allows work");
    assert!(!drop_host_of_root_or_registered("work", None, &reg), "③ alone is not ①②");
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

/// The body of `fn <name>` in `code` (from the signature to the next top-level `fn` / `async fn` / `#[` line).
fn fn_body<'a>(code: &'a str, name: &str) -> &'a str {
    let start = code.find(&format!("fn {name}(")).unwrap_or_else(|| panic!("fn {name} is in the file"));
    let rest = &code[start..];
    let end = ["\nfn ", "\nasync fn ", "\npub fn ", "\npub async fn ", "\n#["]
        .iter()
        .filter_map(|m| rest[1..].find(m).map(|i| i + 1))
        .min()
        .unwrap_or(rest.len());
    &rest[..end]
}

/// 5. checked_host は、分からない ssh で断る前に ①② を見る(drop_host_of_root_or_registered を UNCLEAR_HOST_MESSAGE より前に呼ぶ)。
///    分からない ssh の判定(drop_host_unclear・ssh_unclear_hosts_of)は残る。
#[test]
fn ac120_1_checked_host_lets_root_and_registered_targets_through_an_unclear_tab() {
    let code = strip_line_comments(&std::fs::read_to_string(manifest_dir().join("src/commands/terminal_remote_drop.rs")).unwrap());
    let body = fn_body(&code, "checked_host");
    for needle in ["drop_host_unclear(", "ssh_unclear_hosts_of(", "UNCLEAR_HOST_MESSAGE", "drop_host_of_root_or_registered(", "drop_host_allowed("] {
        assert!(body.contains(needle), "checked_host uses {needle}:\n{body}");
    }
    let of_root = body.find("drop_host_of_root_or_registered(").unwrap();
    let refused = body.find("UNCLEAR_HOST_MESSAGE").unwrap();
    assert!(
        of_root < refused,
        "①② are looked at before refusing as unclear (a root / registered target is sent although another tab's ssh is unclear):\n{body}"
    );
}
