//! 要件120 の受け入れテスト — /code-review 4 回目(2026-12-20・e2cd519a)の指摘 1 と 3(純関数とソースの走査)。
//! 実 sshd の側は acceptance_req120_sshd.rs の 13〜15。
//!
//! ## 1. [重要・要件121 と共有] 既存のファイルの置き換えで、元のファイルを失わない(src-tauri/src/fs/ssh_write.rs の `replace`)
//! 今は「宛先を消してから temp を rename」で、rename が失敗すると元のファイルも temp(put_file が消す)も失う。
//!
//! ### 実装への契約(test-writer 2026-12-20 周回6。implementer はこれに従う)
//! `ssh_write.rs` の `async fn replace(sftp, temp, target)`(名前と引数は今のまま):
//! 1. 今のまま、まず `sftp.symlink_metadata(target)` で宛先を見る。フォルダ・リンク・ほかは触らずに断る(PermissionDenied)。無ければ
//!    `sftp.rename(temp, target)` だけ
//! 2. 通常のファイルなら、同じフォルダの一時の名前(`.vellis-bak-` で始まる。`parent_of(target)` の中。temp と同じく、このプロセスの
//!    ほかの書き込みと重ならない名前。元の名前を含めない=名前の長さに足さない)を `backup` という変数にし、
//!    `sftp.rename(target, backup…)` で退避する(宛先を `remove_file` しない)
//! 3. `sftp.rename(temp, target)`。失敗したら `sftp.rename(backup…, target)` で元に戻してから、その失敗を返す(put_file が temp を消す)
//! 4. 成功したら `sftp.remove_file(backup…)` で退避を消す(消せなくても書き込みは成功として扱ってよい)
//!
//! ## 3. [軽] 長い名前(src-tauri/src/fs/ssh_drop.rs の名前付け)
//! 1 つのパスの部分は 255 バイトまで(Linux の NAME_MAX。macOS の APFS は 255 文字)。今の safe_file_name は長さを見ないので、
//! 長い日本語の名前は sshd 側で `File name too long` になる。
//!
//! ### 実装への契約
//! - `safe_file_name(name)` の答えは 255 バイト以内。長いときは拡張子(`split_extension` の答え。短いもの)を残し、名前の本体を
//!   UTF-8 の文字の境目で後ろから切る(本体は元の本体の先頭の部分のまま)。切っても 200 バイトより短くしない(元が長いとき)。
//!   200 バイト以下の名前は今のまま変えない
//! - send_drop の名前付け(`unique_file_names(&safe_file_name の答え)`)は、` (2)`・` (3)` … を付けても 1 つの部分が 255 バイト以内
//!   (safe_file_name で番号の分を空けておく・unique_file_names で本体を切る、のどちらでもよい)。全部違う名前のまま(大文字小文字の違いだけも同じとみなす)
//! - 一時の名前(`.vellis-tmp-…`)と退避の名前(`.vellis-bak-…`)は元の名前を含めないので、長さはそれで 255 バイトに収まる
//!   (実 sshd に長い名前を送り、置き換えも通ることで確かめる)
//!
//! ## 赤の源
//! - 1: 今の replace は `remove_file(target` をしてから rename し、`.vellis-bak-` も退避の rename も無い(ソースの走査で赤)
//! - 3: 今の safe_file_name は長い名前をそのまま返す(255 バイトを超えて赤)
//!
//! ## 判断の記録(test-writer 2026-12-20 周回6)
//! - 2 つ目の rename(temp → 宛先)だけを実 sshd で確実に失敗させる方法が無い(同じフォルダの rename どうしで、退避は通り宛先への
//!   rename だけ落ちる条件を外から作れない。`chflags uchg` は 1 つ目の rename を止める)。なので「退避 → rename → 退避を消す・失敗したら戻す」
//!   の順はソースの走査で固定し、実 sshd では「成功のあとに退避も temp も残らない」「1 つ目で失敗したら元のファイルが残る」を確かめる
//! - ソースの走査は、変数の名前(`temp`・`target`・`backup`)と russh-sftp の `rename(from, to)`・`remove_file(path)` の形に頼る。
//!   空白と `&` は取り除いてから探す
//! - 長さの上限は「send_drop が書く名前」(safe_file_name → unique_file_names の答え)で見る。unique_file_names に 255 バイトちょうどの
//!   名前を直接渡したときの長さは固定しない(send_drop は必ず safe_file_name を通す)
//! - 「切りすぎない」の下限を 200 バイト、「変えない」の上限を 200 バイトにした(番号の ` (n)` と UTF-8 の 1 文字の分の余裕を残せる幅)

use std::collections::HashSet;
use std::path::PathBuf;

use vellis_lib::fs::ssh_drop::{safe_file_name, unique_file_names};

const NAME_MAX: usize = 255;

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

/// `name` split before its extension, as ssh_drop's `split_extension` (a leading dot only: all stem).
fn split_ext(name: &str) -> (&str, &str) {
    match name.rfind('.') {
        Some(i) if i > 0 => name.split_at(i),
        _ => (name, ""),
    }
}

fn assert_component(input: &str, out: &str) {
    assert!(!out.is_empty() && out != "." && out != "..", "{input:?} → {out:?}: a real name");
    assert!(!out.contains('/') && !out.chars().any(char::is_control), "{input:?} → {out:?}: one path component");
}

// ---------------------------------------------------------------------------
// 3. 長い名前
// ---------------------------------------------------------------------------

/// 長い名前の見本: (名前, 残すはずの拡張子)。
fn long_names() -> Vec<(String, &'static str)> {
    vec![
        (format!("{}.png", "長い名前の画面の写し".repeat(30)), ".png"), // 900 bytes of 3-byte characters
        (format!("{}.pdf", "a".repeat(1000)), ".pdf"),
        (format!("{}.txt", "x".repeat(254)), ".txt"), // 258 bytes: just over
        (format!("{}.md", "😀".repeat(100)), ".md"),  // 4-byte characters
        (format!("{}.jpg", "aあ😀".repeat(60)), ".jpg"), // 1・3・4 bytes mixed
        ("日本語の長い名前".repeat(20), ""),           // no extension
        (format!(".{}", "隠し".repeat(100)), ""),       // a leading dot only: all stem
    ]
}

/// 13. safe_file_name は 255 バイト以内。拡張子を残し、本体は元の本体の先頭の部分(UTF-8 の文字の境目で切る)。切りすぎない(200 バイト以上)。
#[test]
fn ac120_2_a_long_name_is_cut_to_255_bytes_keeping_the_extension() {
    for (name, ext) in long_names() {
        assert!(name.len() > NAME_MAX, "test setup: {} bytes", name.len());
        let out = safe_file_name(&name);
        assert_component(&name, &out);
        assert!(out.len() <= NAME_MAX, "{} bytes → {} bytes: one path component is at most 255 bytes", name.len(), out.len());
        assert!(out.len() >= 200, "{} bytes → {} bytes: not cut further than needed", name.len(), out.len());
        if ext.is_empty() {
            assert!(name.starts_with(&out), "no extension: the start of the name is kept ({out:?})");
        } else {
            assert!(out.ends_with(ext), "{out:?} keeps the extension {ext}");
            let (stem, _) = split_ext(&name);
            let out_stem = &out[..out.len() - ext.len()];
            assert!(!out_stem.is_empty() && stem.starts_with(out_stem), "the stem is the start of the original stem ({out_stem:?})");
        }
    }
}

/// 14. 200 バイト以下の名前はそのまま(日本語・拡張子付き・拡張子無し・先頭の点)。
#[test]
fn ac120_2_a_name_up_to_200_bytes_stays_as_it_is() {
    let names = [
        format!("{}.png", "あ".repeat(65)), // 199 bytes
        "a".repeat(200),
        format!("{}.tar.gz", "b".repeat(193)), // 200 bytes
        format!(".{}", "c".repeat(199)),
    ];
    for name in names {
        assert!(name.len() <= 200, "test setup: {} bytes", name.len());
        assert_eq!(safe_file_name(&name), name);
    }
}

/// 15. 拡張子にあたる部分がとても長い名前・点ばかりの名前・`/` や制御文字を含む長い名前も、255 バイト以内の 1 つのパスの部分になる。
#[test]
fn ac120_2_odd_long_names_are_still_one_component_within_255_bytes() {
    let names = [
        format!("a.{}", "b".repeat(400)),
        ".".repeat(300),
        format!("{}.png", "../".repeat(120)),
        format!("{}\n{}.png", "改".repeat(60), "行".repeat(60)),
        format!("{}.{}", "名".repeat(100), "拡".repeat(100)),
    ];
    for name in names {
        let out = safe_file_name(&name);
        assert_component(&name, &out);
        assert!(out.len() <= NAME_MAX, "{} bytes → {} bytes", name.len(), out.len());
    }
}

/// 16. send_drop の名前付け(safe_file_name → unique_file_names): 同じ長い名前を 120 個落としても、番号を付けた名前まで全部 255 バイト以内で、
///     全部違い(大文字小文字の違いだけも同じとみなす)、拡張子は残る。2 つ目からは ` (n)` が拡張子の前に付く。
#[test]
fn ac120_2_numbered_long_names_stay_within_255_bytes() {
    for (name, ext) in long_names() {
        let names: Vec<String> = vec![name.clone(); 120];
        let safe: Vec<String> = names.iter().map(|n| safe_file_name(n)).collect();
        let out = unique_file_names(&safe);
        assert_eq!(out.len(), names.len());
        let lower: HashSet<String> = out.iter().map(|s| s.to_lowercase()).collect();
        assert_eq!(lower.len(), out.len(), "all different (case ignored)");
        for (i, got) in out.iter().enumerate() {
            assert_component(&name, got);
            assert!(got.len() <= NAME_MAX, "#{}: {} bytes (with the number)", i + 1, got.len());
            if !ext.is_empty() {
                assert!(got.ends_with(ext), "#{}: {got:?} keeps {ext}", i + 1);
            }
            if i > 0 {
                let mark = format!(" ({}){ext}", i + 1);
                assert!(got.ends_with(&mark), "#{}: {got:?} ends with {mark:?}", i + 1);
            }
        }
    }
}

/// 17. 先頭の 300 バイトが同じで後ろだけ違う 2 つの長い名前・大文字小文字だけ違う長い名前も、切ったあと全部違う名前になる(255 バイト以内)。
#[test]
fn ac120_2_long_names_that_differ_only_after_the_cut_stay_distinct() {
    let head = "同じ始まりの長い名前".repeat(10); // 300 bytes
    let names = vec![
        format!("{head}-1.png"),
        format!("{head}-2.png"),
        format!("{}.png", "Shot".repeat(80)),
        format!("{}.png", "shot".repeat(80)),
        format!("{}.PNG", "SHOT".repeat(80)),
    ];
    let safe: Vec<String> = names.iter().map(|n| safe_file_name(n)).collect();
    let out = unique_file_names(&safe);
    let lower: HashSet<String> = out.iter().map(|s| s.to_lowercase()).collect();
    assert_eq!(lower.len(), out.len(), "{out:?}: all different (case ignored)");
    for (input, got) in names.iter().zip(&out) {
        assert_component(input, got);
        assert!(got.len() <= NAME_MAX, "{} bytes", got.len());
    }
}

// ---------------------------------------------------------------------------
// 1. 置き換えの順(ソースの走査)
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

/// The body of `fn <name>(` (from its `{` to the matching `}`), with every whitespace and `&` removed
/// (`rename(&backup, target)` and `rename(backup.as_str(), target)` both read `rename(backup…,target)`).
fn fn_body_compact(code: &str, name: &str) -> String {
    let start = code.find(&format!("fn {name}(")).unwrap_or_else(|| panic!("fn {name} is in ssh_write.rs"));
    let rest = &code[start..];
    let open = rest.find('{').expect("a body");
    let mut depth = 0usize;
    let mut end = rest.len();
    for (i, c) in rest[open..].char_indices() {
        match c {
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    end = open + i + 1;
                    break;
                }
            }
            _ => {}
        }
    }
    rest[open..end].chars().filter(|c| !c.is_whitespace() && *c != '&').collect()
}

fn ssh_write_code() -> String {
    strip_line_comments(&std::fs::read_to_string(manifest_dir().join("src/fs/ssh_write.rs")).unwrap())
}

/// The call `<callee>(…)` in a compacted body, from its name to the matching `)`.
fn call_compact<'a>(body: &'a str, callee: &str) -> &'a str {
    let start = body.find(&format!("{callee}(")).unwrap_or_else(|| panic!("{callee}( is called:\n{body}"));
    let mut depth = 0usize;
    for (i, c) in body[start..].char_indices() {
        match c {
            '(' => depth += 1,
            ')' => {
                depth -= 1;
                if depth == 0 {
                    return &body[start..start + i + 1];
                }
            }
            _ => {}
        }
    }
    &body[start..]
}

/// 18. 置き換えは宛先を消さない: 宛先を見る → 同じフォルダの `.vellis-bak-…` へ退避(rename)→ temp を宛先へ rename →
///     失敗したら退避を宛先へ戻す・成功したら退避を消す。
///
/// テストの変更(2026-12-21・要件121 の取り込み・区分=期待を変えない整理): 置き換えの実装が要件121 の `replace_file`
/// (`SftpOps` 越し。振る舞いは acceptance_req121_replace.rs が偽のリモートで固定)の 1 つになったので、走査先を
/// `fn replace(` から `fn replace_file(` に移し、`symlink_metadata(target)` を同じ意味の `kind_of(target)` に合わせた。
/// 退避の名前を選ぶのは呼ぶ側(`put_file`)になったので、「`.vellis-bak-` で始まる名前を宛先と同じフォルダ
/// (`parent_of(target)`)に作る」は put_file の `replace_file(…)` の呼び出しで見る。順序・戻す・フォルダとリンクを断る・
/// 退避の名前の形の期待は変えていない。
#[test]
fn ac120_4_replace_moves_the_old_file_aside_and_puts_it_back_on_failure() {
    let code = ssh_write_code();
    assert!(code.contains(".vellis-bak-"), "the backup has a temporary name starting with .vellis-bak-");

    // The backup's name is chosen by put_file: `.vellis-bak-…` in the target's own folder.
    let put_file = fn_body_compact(&code, "put_file");
    let call = call_compact(&put_file, "replace_file");
    assert!(call.contains("\".vellis-bak-\""), "put_file hands replace_file a backup named .vellis-bak-…:\n{call}");
    assert!(call.contains("parent_of(target)"), "the backup is in the target's own folder:\n{call}");

    let body = fn_body_compact(&code, "replace_file");
    assert!(!body.contains("remove_file(target"), "the old file is never removed before the new one is in place:\n{body}");

    let at = |needle: &str| body.find(needle).unwrap_or_else(|| panic!("replace_file has {needle}:\n{body}"));
    let looked = at("kind_of(target)");
    assert!(body.contains("PermissionDenied"), "a folder or a link at the target is still refused:\n{body}");
    let aside = at("rename(target,backup");
    assert!(looked < aside, "the target is looked at before anything is moved:\n{body}");
    let put = aside
        + body[aside..]
            .find("rename(temp,target)")
            .unwrap_or_else(|| panic!("after moving the old file aside, the new one is renamed in (rename(temp, target)):\n{body}"));

    let after = &body[put..];
    let restore = after.find("rename(backup").unwrap_or_else(|| panic!("when the rename fails, the backup is put back:\n{body}"));
    let restore_call = &after[restore..after[restore..].find(';').map_or(after.len(), |i| restore + i)];
    assert!(restore_call.contains(",target"), "the backup is put back under the target's name ({restore_call}):\n{body}");
    assert!(after.contains("remove_file(backup"), "after the rename, the backup is removed:\n{body}");
}
