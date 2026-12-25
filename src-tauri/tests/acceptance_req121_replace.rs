//! 要件121 の受け入れテスト — 既存のファイルの置き換えを「退避 → 名前を変える → 成功したら退避を消す・失敗したら戻す」にする(AC-121-5・契約5。
//! 要件120 の 4 回目の /code-review の指摘: 今の ssh_write.rs の `replace` は「古いファイルを消してから名前を変える」ので、名前の変更に失敗すると
//! 古いファイルも新しいファイルも元の名前に無くなる)。
//!
//! 実際の sshd では名前の変更だけを失敗させにくいので、sftp の 3 つの操作を差し替えられる小さな trait の上の純粋な手順として固定する。
//! sshd の上での置き換えの結果(中身・退避と一時の名前が残らない)は acceptance_req121_sshd.rs。
//!
//! ## 実装への契約(test-writer 2026-12-20 要件121 周回1。implementer はこれに従う)
//! `src-tauri/src/fs/ssh_write.rs` に(`provider-ssh` の下でよい):
//! ```ignore
//! /// 置き換えの手順が使う sftp の操作(本物は SftpSession の symlink_metadata・rename・remove_file。テストでは偽物)。
//! #[async_trait::async_trait]
//! pub trait SftpOps: Send + Sync {
//!     /// `path` にあるもの(リンクはたどらない。リンクは ExistingKind::Other)。何も無ければ Ok(None)。
//!     async fn kind_of(&self, path: &str) -> Result<Option<ExistingKind>, OpError>;   // ExistingKind = vellis_lib::fs::ssh_upload::ExistingKind
//!     /// sftp v3 の rename(宛先に何かあれば失敗する)。
//!     async fn rename(&self, from: &str, to: &str) -> Result<(), OpError>;
//!     async fn remove_file(&self, path: &str) -> Result<(), OpError>;
//! }
//!
//! /// 書き終えた一時のファイル `temp` を `target` にする。`backup` は呼ぶ側が決めた、同じフォルダの使われていない名前。
//! /// - target に何も無い → rename(temp, target)
//! /// - target が通常のファイル → rename(target, backup) → rename(temp, target) → 成功したら remove_file(backup)。
//! ///   rename(temp, target) に失敗したら rename(backup, target) で戻してから Err(最初の失敗)
//! /// - target がフォルダ・リンク・ほか → 何もせずに Err(OpError::Failed(FsError::PermissionDenied(_)))
//! /// 一時のファイルを消すのは呼ぶ側(失敗したとき)。
//! pub async fn replace_file<O: SftpOps + ?Sized>(ops: &O, temp: &str, target: &str, backup: &str) -> Result<(), OpError>;
//! ```
//! - ssh_write.rs の `write_file_within`・`write_file_in_made_dir_within`(要件120)と ssh_upload.rs の Replace は、この `replace_file` で置き換える
//!   (本物の SftpSession に `impl SftpOps`)。要件120 の acceptance_req120*.rs は緑のまま
//!
//! ## 赤の源
//! `SftpOps`・`replace_file`・`vellis_lib::fs::ssh_upload` が無いので、コンパイルで赤。
//!
//! ## 判断の記録(test-writer 2026-12-20)
//! - 退避の名前は呼ぶ側が渡す(同じフォルダの一時の名前の作り方は ssh_write.rs・ssh_upload.rs にあるので、手順の側では作らない。テストで決まった名前を見られる)
//! - 「古いファイルがどこにも無い」時がないことを、偽物の操作のたびに確かめる(元の名前か退避の名前のどちらかに古い中身がある。新しい中身が元の名前に
//!   入るまで)。消してから名前を変える作りはこれで赤になる
//! - 退避を消すのに失敗したとき(新しい中身はもう元の名前にある)の戻りの値は固定しない(新しい中身が元の名前にあることだけ見る)
//! - 接続が切れて戻すのにも失敗したときは、古い中身が退避の名前に残るのを避けられないので固定しない

use std::collections::BTreeMap;
use std::sync::Mutex;

use vellis_lib::errors::FsError;
use vellis_lib::fs::ssh_pool::OpError;
use vellis_lib::fs::ssh_upload::ExistingKind;
use vellis_lib::fs::ssh_write::{replace_file, SftpOps};

#[derive(Clone, Debug, PartialEq)]
enum Node {
    File(Vec<u8>),
    Dir,
    Link(String),
}

/// 手元の偽物のリモート。sftp v3 と同じく、rename は宛先に何かあれば失敗する。
#[derive(Default)]
struct FakeSftp {
    fs: Mutex<BTreeMap<String, Node>>,
    /// この (from, to) の rename を失敗させる。
    fail_rename: Mutex<Vec<(String, String)>>,
    /// この path の remove_file を失敗させる。
    fail_remove: Mutex<Vec<String>>,
    /// この (from, to) の rename は、ホストでは行われた(fs に反映する)が、要求は時間切れで戻る(`OpError::Disconnected(Io(TimedOut))`。
    /// 本物の Timed::run が時間切れで返す形)。verify 5 の H1 の再現。
    late_timeout_rename: Mutex<Vec<(String, String)>>,
    /// この (from, to) の rename は、ホストに届かずに(fs は変わらない)時間切れで戻る。
    lost_rename: Mutex<Vec<(String, String)>>,
    /// 操作の記録(`rename a -> b`・`remove a`・`kind a`)。
    log: Mutex<Vec<String>>,
    /// kind_of の呼び出しを 1 から数え、この番から先を時間切れ(`OpError::Disconnected`)で失敗させる(接続が止まって見に行けない)。
    /// verify 5 の H2 の守り(test-writer 2026-12-21)。
    fail_kind_from: Mutex<Option<usize>>,
    kind_calls: Mutex<usize>,
    /// 見張り: (target, backup, 古い中身)。操作のたびに、古い中身が target か backup にあるかを見る(新しい中身が target に入るまで)。
    watch: Mutex<Option<(String, String, Vec<u8>, Vec<u8>)>>,
    /// 見張りの違反。
    violations: Mutex<Vec<String>>,
}

impl FakeSftp {
    fn with(entries: &[(&str, Node)]) -> FakeSftp {
        let fake = FakeSftp::default();
        {
            let mut fs = fake.fs.lock().unwrap();
            for (p, n) in entries {
                fs.insert(p.to_string(), n.clone());
            }
        }
        fake
    }

    fn get(&self, path: &str) -> Option<Node> {
        self.fs.lock().unwrap().get(path).cloned()
    }

    fn fail_rename(&self, from: &str, to: &str) {
        self.fail_rename.lock().unwrap().push((from.to_string(), to.to_string()));
    }

    fn late_timeout_rename(&self, from: &str, to: &str) {
        self.late_timeout_rename.lock().unwrap().push((from.to_string(), to.to_string()));
    }

    fn lost_rename(&self, from: &str, to: &str) {
        self.lost_rename.lock().unwrap().push((from.to_string(), to.to_string()));
    }

    fn fail_kind_from(&self, nth: usize) {
        *self.fail_kind_from.lock().unwrap() = Some(nth);
    }

    fn fail_remove(&self, path: &str) {
        self.fail_remove.lock().unwrap().push(path.to_string());
    }

    fn watch_old(&self, target: &str, backup: &str, old: &[u8], new: &[u8]) {
        *self.watch.lock().unwrap() = Some((target.to_string(), backup.to_string(), old.to_vec(), new.to_vec()));
    }

    fn check(&self, after: &str) {
        let watch = self.watch.lock().unwrap();
        let Some((target, backup, old, new)) = watch.as_ref() else { return };
        let fs = self.fs.lock().unwrap();
        let at_target = fs.get(target).cloned();
        if at_target == Some(Node::File(new.clone())) {
            return; // the new contents are in place: the old ones may go
        }
        let old_kept = at_target == Some(Node::File(old.clone())) || fs.get(backup) == Some(&Node::File(old.clone()));
        if !old_kept {
            self.violations.lock().unwrap().push(format!("after `{after}` the old file is neither at the target nor at the backup"));
        }
    }

    fn log(&self) -> Vec<String> {
        self.log.lock().unwrap().clone()
    }

    fn violations(&self) -> Vec<String> {
        self.violations.lock().unwrap().clone()
    }
}

/// 時間切れ(本物の Timed::run が返す形)。
fn timed_out() -> OpError {
    OpError::Disconnected(FsError::Io(std::io::Error::from(std::io::ErrorKind::TimedOut)))
}

fn refused(what: &str) -> OpError {
    OpError::Failed(FsError::Io(std::io::Error::other(format!("fake: {what} failed"))))
}

#[async_trait::async_trait]
impl SftpOps for FakeSftp {
    async fn kind_of(&self, path: &str) -> Result<Option<ExistingKind>, OpError> {
        self.log.lock().unwrap().push(format!("kind {path}"));
        let n = {
            let mut calls = self.kind_calls.lock().unwrap();
            *calls += 1;
            *calls
        };
        if self.fail_kind_from.lock().unwrap().is_some_and(|from| n >= from) {
            return Err(timed_out());
        }
        Ok(self.get(path).map(|n| match n {
            Node::File(_) => ExistingKind::File,
            Node::Dir => ExistingKind::Dir,
            Node::Link(_) => ExistingKind::Other,
        }))
    }

    async fn rename(&self, from: &str, to: &str) -> Result<(), OpError> {
        let line = format!("rename {from} -> {to}");
        self.log.lock().unwrap().push(line.clone());
        if self.fail_rename.lock().unwrap().iter().any(|(f, t)| f == from && t == to) {
            return Err(refused("rename"));
        }
        if self.lost_rename.lock().unwrap().iter().any(|(f, t)| f == from && t == to) {
            return Err(timed_out());
        }
        {
            let mut fs = self.fs.lock().unwrap();
            if fs.contains_key(to) {
                return Err(refused("rename onto an existing name (sftp v3)"));
            }
            let Some(node) = fs.remove(from) else {
                return Err(OpError::Failed(FsError::NotFound("fake: no such file".to_string())));
            };
            fs.insert(to.to_string(), node);
        }
        self.check(&line);
        if self.late_timeout_rename.lock().unwrap().iter().any(|(f, t)| f == from && t == to) {
            return Err(timed_out());
        }
        Ok(())
    }

    async fn remove_file(&self, path: &str) -> Result<(), OpError> {
        let line = format!("remove {path}");
        self.log.lock().unwrap().push(line.clone());
        if self.fail_remove.lock().unwrap().iter().any(|p| p == path) {
            return Err(refused("remove"));
        }
        {
            let mut fs = self.fs.lock().unwrap();
            match fs.get(path) {
                Some(Node::File(_)) | Some(Node::Link(_)) => {
                    fs.remove(path);
                }
                Some(Node::Dir) => return Err(refused("remove_file on a folder")),
                None => return Err(OpError::Failed(FsError::NotFound("fake: no such file".to_string()))),
            }
        }
        self.check(&line);
        Ok(())
    }
}

const DIR: &str = "/home/alice/proj/pics";
const TARGET: &str = "/home/alice/proj/pics/a.png";
const TEMP: &str = "/home/alice/proj/pics/.a.png.vellis-upload-ab12";
const BACKUP: &str = "/home/alice/proj/pics/.a.png.vellis-upload-cd34";
const OLD: &[u8] = b"MARKER-old-contents";
const NEW: &[u8] = b"MARKER-new-contents";

fn file(bytes: &[u8]) -> Node {
    Node::File(bytes.to_vec())
}

/// 1. 同じ名前が無ければ、一時のファイルを元の名前に変えるだけ。退避の名前は使わない。
#[tokio::test]
async fn ac121_5_a_new_name_is_a_plain_rename() {
    let fake = FakeSftp::with(&[(DIR, Node::Dir), (TEMP, file(NEW))]);
    replace_file(&fake, TEMP, TARGET, BACKUP).await.expect("renamed");
    assert_eq!(fake.get(TARGET), Some(file(NEW)));
    assert_eq!(fake.get(TEMP), None, "no temporary name left");
    assert_eq!(fake.get(BACKUP), None, "no backup name used");
    assert!(!fake.log().iter().any(|l| l.contains(BACKUP)), "the backup is not touched: {:?}", fake.log());
}

/// 2. 同じ名前の通常のファイルは「退避 → 一時を元の名前に → 退避を消す」で置き換わる。古い中身はどの時点でもどこかに残っている
///    (消してから名前を変えない)。終わったら一時の名前も退避の名前も残らない。
#[tokio::test]
async fn ac121_5_an_existing_file_is_moved_aside_then_replaced_then_the_backup_removed() {
    let fake = FakeSftp::with(&[(DIR, Node::Dir), (TARGET, file(OLD)), (TEMP, file(NEW))]);
    fake.watch_old(TARGET, BACKUP, OLD, NEW);
    replace_file(&fake, TEMP, TARGET, BACKUP).await.expect("replaced");
    assert_eq!(fake.get(TARGET), Some(file(NEW)), "the new contents are under the name");
    assert_eq!(fake.get(TEMP), None, "no temporary name left");
    assert_eq!(fake.get(BACKUP), None, "no backup name left");
    assert_eq!(fake.violations(), Vec::<String>::new(), "the old file is never gone before the new one is in place: {:?}", fake.log());
    let mutating: Vec<String> = fake.log().into_iter().filter(|l| !l.starts_with("kind ")).collect();
    assert_eq!(
        mutating,
        vec![format!("rename {TARGET} -> {BACKUP}"), format!("rename {TEMP} -> {TARGET}"), format!("remove {BACKUP}")],
        "moved aside, renamed in, the backup removed — in this order"
    );
}

/// 3. 一時のファイルを元の名前に変えるのに失敗したら、退避を元の名前に戻して Err。古いファイルは元の名前に元の中身で残り、退避の名前は残らない。
#[tokio::test]
async fn ac121_5_when_the_rename_fails_the_old_file_is_put_back() {
    let fake = FakeSftp::with(&[(DIR, Node::Dir), (TARGET, file(OLD)), (TEMP, file(NEW))]);
    fake.watch_old(TARGET, BACKUP, OLD, NEW);
    fake.fail_rename(TEMP, TARGET);
    let result = replace_file(&fake, TEMP, TARGET, BACKUP).await;
    assert!(result.is_err(), "the failure is told: {:?}", fake.log());
    assert_eq!(fake.get(TARGET), Some(file(OLD)), "the old file is back under its name with its contents");
    assert_eq!(fake.get(BACKUP), None, "no backup name left");
    assert_eq!(fake.violations(), Vec::<String>::new(), "the old file is never gone: {:?}", fake.log());
    assert!(fake.log().contains(&format!("rename {BACKUP} -> {TARGET}")), "the backup is renamed back: {:?}", fake.log());
}

/// 4. 古いファイルを退避の名前に変えるのに失敗したら、何も置き換えずに Err。古いファイルはそのまま、退避の名前は作られない。
#[tokio::test]
async fn ac121_5_when_moving_aside_fails_nothing_is_replaced() {
    let fake = FakeSftp::with(&[(DIR, Node::Dir), (TARGET, file(OLD)), (TEMP, file(NEW))]);
    fake.watch_old(TARGET, BACKUP, OLD, NEW);
    fake.fail_rename(TARGET, BACKUP);
    let result = replace_file(&fake, TEMP, TARGET, BACKUP).await;
    assert!(result.is_err(), "the failure is told");
    assert_eq!(fake.get(TARGET), Some(file(OLD)), "the old file stays");
    assert_eq!(fake.get(BACKUP), None, "no backup name");
    assert!(!fake.log().iter().any(|l| l.starts_with("remove ")), "nothing is removed: {:?}", fake.log());
    assert!(!fake.log().contains(&format!("rename {TEMP} -> {TARGET}")), "the temporary file is not renamed in: {:?}", fake.log());
}

/// 5. 同じ名前がフォルダ・リンクなら、何もせずに PermissionDenied(要件120 のまま。要件121 では付け直しの側が先に名前を変える)。
#[tokio::test]
async fn ac121_5_a_folder_or_a_link_under_the_name_is_refused_untouched() {
    for node in [Node::Dir, Node::Link("/etc/passwd".to_string())] {
        let fake = FakeSftp::with(&[(DIR, Node::Dir), (TARGET, node.clone()), (TEMP, file(NEW))]);
        match replace_file(&fake, TEMP, TARGET, BACKUP).await {
            Err(OpError::Failed(FsError::PermissionDenied(_))) => {}
            other => panic!("{node:?} under the name must be refused with PermissionDenied, got {:?}", other.map_err(|e| e.into_fs())),
        }
        assert_eq!(fake.get(TARGET), Some(node.clone()), "{node:?} stays as it was");
        assert_eq!(fake.get(TEMP), Some(file(NEW)), "the temporary file is left for the caller to remove");
        assert!(!fake.log().iter().any(|l| l.starts_with("rename ") || l.starts_with("remove ")), "nothing is changed: {:?}", fake.log());
    }
}

/// 6. 退避を消すのに失敗しても、新しい中身は元の名前にある(戻りの値は固定しない)。
#[tokio::test]
async fn ac121_5_a_backup_that_cannot_be_removed_does_not_undo_the_replace() {
    let fake = FakeSftp::with(&[(DIR, Node::Dir), (TARGET, file(OLD)), (TEMP, file(NEW))]);
    fake.fail_remove(BACKUP);
    let _ = replace_file(&fake, TEMP, TARGET, BACKUP).await;
    assert_eq!(fake.get(TARGET), Some(file(NEW)), "the new contents stay under the name");
}

// ---------------------------------------------------------------------------
// 仕上げの検査(verify の 5 回目の H1)の穴を直すもの(test-writer 2026-12-21・既存のテストの期待は変えない)
//
// - H1: Replace で古いファイルを退避の名前に変える rename(target → backup) が、ホストでは行われたのに要求は時間切れ
//   (`OpError::Disconnected`)で戻ると、今の replace_file は `?` で抜けて戻さない。古い中身は隠しの退避の名前にだけ残り、元の名前から
//   消える(誰も戻さない)。rename(target → backup) が Disconnected で終わったら、replace_file は rename(backup → target) で戻しを試みる
//   (sftp v3 の rename は行き先に何かあれば失敗するので、rename が行われていなかったときも安全。戻しの失敗は無視)
//
// ## 実装への約束(新しい公開の名前は無い。`replace_file` の手順だけ)
// - `replace_file`: target が通常のファイルのとき、`rename(target, backup)` が
//   - `Err(OpError::Disconnected(_))` → `rename(backup, target)` を 1 度試み(結果は無視)、最初の失敗(Disconnected のまま)を返す。
//     一時のファイル temp には触らない(消すのは呼ぶ側。finish_file は時間切れのとき背景で消す)
//   - `Err(OpError::Failed(_))` → 今のまま(何も動いていないので戻さない・temp を名前に入れない)
//
// ## 赤の源
// - 8: 今は戻さないので、元の名前に何も無く(古い中身は退避の名前)赤
// - 9・10 は今の振る舞いの守り(最初から緑。戻しを足すときに、届かなかった rename・普通の失敗で壊さないことを固定する)
//
// ## 判断の記録(test-writer 2026-12-21)
// - 戻しのあとで temp → target に進むことはしない(元の名前に古い中身が戻っていることを見る)。時間切れの接続は止まっているかもしれず、
//   続けると新旧が混ざるおそれがある(code-review 5 の nit 2)。Err は最初の失敗のまま Disconnected(呼ぶ側が時間切れとして扱える)
// - rename(temp → target) が完了後に時間切れになる形(verify 5 の H2)は、今回の依頼の外なのでテストにしない
// ---------------------------------------------------------------------------

/// 8. H1: 退避の名前に変える rename が、ホストでは行われたのに時間切れで戻ったら、退避を元の名前に戻してから Err(Disconnected)。
///    古いファイルは元の名前に元の中身で残り、退避の名前は残らない。一時のファイルは呼ぶ側に残す。
#[tokio::test]
async fn ac121_5_when_moving_aside_times_out_after_it_happened_the_old_file_is_put_back() {
    let fake = FakeSftp::with(&[(DIR, Node::Dir), (TARGET, file(OLD)), (TEMP, file(NEW))]);
    fake.watch_old(TARGET, BACKUP, OLD, NEW);
    fake.late_timeout_rename(TARGET, BACKUP);
    let result = replace_file(&fake, TEMP, TARGET, BACKUP).await;
    match &result {
        Err(e) if e.is_disconnected() => {}
        other => panic!("the time-out is told as a lost connection: {:?} ({:?})", other.as_ref().map_err(|_| "Err(Failed)"), fake.log()),
    }
    assert_eq!(fake.get(TARGET), Some(file(OLD)), "the old file is back under its name with its contents: {:?}", fake.log());
    assert_eq!(fake.get(BACKUP), None, "no backup name left: {:?}", fake.log());
    assert_eq!(fake.get(TEMP), Some(file(NEW)), "the temporary file is left for the caller to remove: {:?}", fake.log());
    assert!(fake.log().contains(&format!("rename {BACKUP} -> {TARGET}")), "the backup is renamed back: {:?}", fake.log());
    assert_eq!(fake.violations(), Vec::<String>::new(), "the old file is never gone: {:?}", fake.log());
}

/// 9. H1 の守り: 退避の名前に変える rename がホストに届かずに時間切れで戻ったときも、古いファイルは元の名前のまま(戻しの rename は
///    退避の名前が無いので失敗し、無視される)。Err(Disconnected)。一時のファイルは名前に入らない。
#[tokio::test]
async fn ac121_5_when_moving_aside_times_out_before_it_happened_the_old_file_stays() {
    let fake = FakeSftp::with(&[(DIR, Node::Dir), (TARGET, file(OLD)), (TEMP, file(NEW))]);
    fake.watch_old(TARGET, BACKUP, OLD, NEW);
    fake.lost_rename(TARGET, BACKUP);
    let result = replace_file(&fake, TEMP, TARGET, BACKUP).await;
    assert!(matches!(&result, Err(e) if e.is_disconnected()), "the time-out is told as a lost connection: {:?}", fake.log());
    assert_eq!(fake.get(TARGET), Some(file(OLD)), "the old file stays: {:?}", fake.log());
    assert_eq!(fake.get(BACKUP), None, "no backup name: {:?}", fake.log());
    assert_eq!(fake.get(TEMP), Some(file(NEW)), "the temporary file is left for the caller to remove: {:?}", fake.log());
    assert!(!fake.log().iter().any(|l| l.starts_with("remove ")), "nothing is removed: {:?}", fake.log());
    assert_eq!(fake.violations(), Vec::<String>::new(), "the old file is never gone: {:?}", fake.log());
}

/// 10. H1 の守り: 退避の名前に変える rename が普通に失敗した(`OpError::Failed`。何も動いていない)ときは、今のまま戻しを試みない。
#[tokio::test]
async fn ac121_5_when_moving_aside_is_refused_nothing_is_put_back() {
    let fake = FakeSftp::with(&[(DIR, Node::Dir), (TARGET, file(OLD)), (TEMP, file(NEW))]);
    fake.fail_rename(TARGET, BACKUP);
    let result = replace_file(&fake, TEMP, TARGET, BACKUP).await;
    assert!(matches!(&result, Err(OpError::Failed(_))), "the refusal is told as it was: {:?}", fake.log());
    assert_eq!(fake.get(TARGET), Some(file(OLD)), "the old file stays");
    let mutating: Vec<String> = fake.log().into_iter().filter(|l| !l.starts_with("kind ")).collect();
    assert_eq!(mutating, vec![format!("rename {TARGET} -> {BACKUP}")], "only the refused rename is tried; nothing is put back");
}

// ---------------------------------------------------------------------------
// 仕上げの検査(verify の 5 回目の H2)の穴を直すもの(test-writer 2026-12-21 2 回目・既存のテストの期待は変えない)
//
// - H2: Replace で一時のファイルを元の名前に変える rename(temp → target) が、ホストでは行われたのに要求は時間切れ
//   (`OpError::Disconnected`)で戻ると、今の replace_file は戻し(rename(backup → target))を試み、行き先に新しい中身があるので
//   失敗して無視し、Err を返す。新しい中身は入っているのに失敗と報告され、隠しの退避の名前が残る(契約5「退避は残らない」に反する)
//   (上の判断の記録の「H2 は依頼の外」は、この 2 回目で依頼に入った)
//
// ## 実装への約束(新しい公開の名前は無い。`replace_file` の手順だけ)
// - `replace_file`: target が通常のファイルで、rename(target → backup) は済み、`rename(temp, target)` が `Err(OpError::Disconnected(_))` のとき、
//   ops.kind_of で target・temp・backup を見て合わせる:
//   - target がある・temp が無い・backup がある → 置き換えは済んでいる: `remove_file(backup)` で退避を消して `Ok(())`
//     (backup を target へ rename しない。行き先を上書きする rename のホストで新しい中身を壊さない)
//   - target が無い・backup がある → 今のまま rename(backup → target) で戻して Err(最初の失敗=Disconnected のまま)
//   - 見に行く操作(kind_of)が失敗した → 今のまま(戻しを試みてよい)Err(最初の失敗)。退避は消さない
//   - 退避を消すのは「置き換えは済んでいる」と見えた場合だけ
// - `rename(temp, target)` が `Err(OpError::Failed(_))`(ホストが断った・何も動いていない)のときは今のまま(戻して Err。テスト 3)
//
// ## 赤の源
// - 11: 今は Disconnected で戻しを試みて Err を返し、退避が残るので赤
// - 12・13 は今の振る舞いの守り(最初から緑。状態を見る作りを足すときに、届かなかった rename・見に行けないときに退避を消さないことを固定する)
//
// ## 判断の記録(test-writer 2026-12-21 2 回目)
// - 見に行く 3 つ(target・temp・backup)の順と回数は固定しない(偽物の kind_of は何番目からでも失敗させられる)
// - 「済んでいる」と見えたときに backup → target の rename を試みないことを固定した(sftp v3 では失敗するだけだが、
//   posix-rename の拡張や上書きする rename のホストでは新しい中身が古い中身で上書きされる)
// - KeepBoth・同じ名前が無いときの rename(temp → target) の完了後の時間切れ(verify 5 の H2 の後半)は、今回の依頼の外なので固定しない
// ---------------------------------------------------------------------------

/// 11. H2: 一時のファイルを元の名前に変える rename が、ホストでは行われたのに時間切れで戻ったら、状態を見て「置き換えは済んでいる」とし、
///     退避を消して Ok。元の名前に新しい中身・一時の名前も退避の名前も残らない。退避を元の名前へ戻す rename は試みない。
#[tokio::test]
async fn ac121_5_when_the_rename_in_times_out_after_it_happened_the_replace_is_done_and_the_backup_removed() {
    let fake = FakeSftp::with(&[(DIR, Node::Dir), (TARGET, file(OLD)), (TEMP, file(NEW))]);
    fake.watch_old(TARGET, BACKUP, OLD, NEW);
    fake.late_timeout_rename(TEMP, TARGET);
    let result = replace_file(&fake, TEMP, TARGET, BACKUP).await;
    assert!(result.is_ok(), "the replace happened on the host, so it is told as done: {:?} ({:?})", result.as_ref().err().map(|e| e.is_disconnected()), fake.log());
    assert_eq!(fake.get(TARGET), Some(file(NEW)), "the new contents are under the name: {:?}", fake.log());
    assert_eq!(fake.get(TEMP), None, "no temporary name left: {:?}", fake.log());
    assert_eq!(fake.get(BACKUP), None, "no backup name left (契約5): {:?}", fake.log());
    assert!(fake.log().contains(&format!("remove {BACKUP}")), "the backup is removed: {:?}", fake.log());
    assert!(!fake.log().contains(&format!("rename {BACKUP} -> {TARGET}")), "the backup is not renamed onto the new file: {:?}", fake.log());
    assert_eq!(fake.violations(), Vec::<String>::new(), "the old file is never gone before the new one is in place: {:?}", fake.log());
}

/// 12. H2 の守り: 一時のファイルを元の名前に変える rename がホストに届かずに時間切れで戻ったら(元の名前が無く退避がある)、今のまま
///     退避を元の名前に戻して Err(Disconnected)。退避は消さない(古い中身は元の名前に戻る)。一時のファイルは呼ぶ側に残す。
#[tokio::test]
async fn ac121_5_when_the_rename_in_times_out_before_it_happened_the_old_file_is_put_back() {
    let fake = FakeSftp::with(&[(DIR, Node::Dir), (TARGET, file(OLD)), (TEMP, file(NEW))]);
    fake.watch_old(TARGET, BACKUP, OLD, NEW);
    fake.lost_rename(TEMP, TARGET);
    let result = replace_file(&fake, TEMP, TARGET, BACKUP).await;
    assert!(matches!(&result, Err(e) if e.is_disconnected()), "the time-out is told as a lost connection: {:?}", fake.log());
    assert_eq!(fake.get(TARGET), Some(file(OLD)), "the old file is back under its name with its contents: {:?}", fake.log());
    assert_eq!(fake.get(BACKUP), None, "no backup name left: {:?}", fake.log());
    assert_eq!(fake.get(TEMP), Some(file(NEW)), "the temporary file is left for the caller to remove: {:?}", fake.log());
    assert!(fake.log().contains(&format!("rename {BACKUP} -> {TARGET}")), "the backup is renamed back: {:?}", fake.log());
    assert!(!fake.log().contains(&format!("remove {BACKUP}")), "the backup (the old contents) is never removed here: {:?}", fake.log());
    assert_eq!(fake.violations(), Vec::<String>::new(), "the old file is never gone: {:?}", fake.log());
}

/// 13. H2 の守り: 一時のファイルを元の名前に変える rename が完了後に時間切れで戻り、そのあと見に行く操作(kind_of)も失敗する
///     (接続が止まったまま)なら、今のまま Err(Disconnected)。退避(古い中身)は消さない。
#[tokio::test]
async fn ac121_5_when_the_state_cannot_be_looked_at_after_the_time_out_the_backup_is_kept() {
    let fake = FakeSftp::with(&[(DIR, Node::Dir), (TARGET, file(OLD)), (TEMP, file(NEW))]);
    fake.late_timeout_rename(TEMP, TARGET);
    // 最初の kind_of(target が何かを見る)は通し、2 回目から先を失敗させる
    fake.fail_kind_from(2);
    let result = replace_file(&fake, TEMP, TARGET, BACKUP).await;
    assert!(matches!(&result, Err(e) if e.is_disconnected()), "the first failure (the time-out) is told: {:?}", fake.log());
    assert_eq!(fake.get(BACKUP), Some(file(OLD)), "the backup (the old contents) is kept when the state cannot be seen: {:?}", fake.log());
    assert!(!fake.log().contains(&format!("remove {BACKUP}")), "the backup is not removed: {:?}", fake.log());
    assert_eq!(fake.get(TARGET), Some(file(NEW)), "the new contents stay under the name: {:?}", fake.log());
}

// ---------------------------------------------------------------------------
// 本物の書き込みがこの手順を通る(ソースの走査)
// ---------------------------------------------------------------------------

fn code_of(rel: &str) -> String {
    let text = std::fs::read_to_string(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src").join(rel))
        .unwrap_or_else(|e| panic!("src/{rel}: {e}"));
    text.lines()
        .map(|l| match l.find("//") {
            Some(i) if !l[..i].ends_with(':') => &l[..i],
            _ => l,
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// 7. ssh_write.rs は本物の sftp に SftpOps を実装し、要件120 の書き込みも replace_file で置き換える。ssh_upload.rs の Replace も replace_file を通る。
#[test]
fn ac121_5_the_real_writes_go_through_replace_file() {
    let write_rs = code_of("fs/ssh_write.rs");
    assert!(write_rs.contains("impl SftpOps for"), "ssh_write.rs implements SftpOps for the real SFTP session");
    assert!(write_rs.matches("replace_file(").count() >= 2, "ssh_write.rs defines replace_file and its writes call it");
    let upload_rs = code_of("fs/ssh_upload.rs");
    assert!(upload_rs.contains("replace_file("), "ssh_upload.rs replaces an existing file through replace_file");
}
