//! 要件94 追補(Issue #932)の受け入れテスト — Agents の窓が `claude` を見つけられない(`~/.zshrc` の PATH を読まない)。
//! docs/requirements/req-94.md 契約2(ログインシェルの PATH から探す)・契約11(「Searched:」に探した場所)。
//! 公開の形は docs/requirements/req-94-interfaces.md §1.2(implementer はこれに従う)。
//!
//! 判定するもの:
//! - `path_from_shell_output`: 印(`SHELL_PATH_BEGIN` / `SHELL_PATH_END`)で挟んだ PATH を、rc の出力が前後に混ざっていても取り出す。
//!   印が 2 回出れば最後のもの。印が無い・END が無い・中身が空(空白だけ)→ None
//! - `with_install_dirs`: `<home>/.local/bin` だけを、まだ無いときだけ末尾に足す(2026-12-05 オーケストレーター決定: 2 つ目の置き場は足さない)。空の PATH・home 無し・似た名前の別ディレクトリ
//! - `shell_path_command`: 実際の `/bin/sh -c` と `/bin/zsh -ilc`(一時の HOME / ZDOTDIR と、そこに置いた `.zshrc`)で動かし、
//!   対話で読む rc の PATH が取れ、rc の出力(`hello-from-rc`)が混ざらないこと。`-lc` だけでは rc の PATH が入らない(対照)
//! - 走査: `login_shell_path` の本体に `-ilc` と `-lc` の両方があり `-ilc` が先。`state.rs` が `with_install_dirs` で探す場所を足す
//!
//! ## 赤の源
//! `vellis_lib::agents::claude_cli` に `SHELL_PATH_BEGIN` / `SHELL_PATH_END` / `shell_path_command` / `path_from_shell_output` /
//! `with_install_dirs` が無いので、このバイナリはコンパイルで赤。ほかの統合テストのバイナリは巻き込まない(ファイルを分けている)。
//! 走査の 2 本は、今の `login_shell_path` が `-lc` だけで `state.rs` が `with_install_dirs` を呼ばないので、コンパイルが通っても赤。
//!
//! ## 判断の記録(test-writer 2026-12-05)
//! - 「最後の BEGIN」の後ろに END が無いときは、前に完全な組があっても None にした(指示の文言どおり。rc が命令の文字列をそのまま echo する
//!   場合、その echo は命令の実行より前に出るので、最後の組が本物。後ろに不完全な印が出る形は想定しない)。代案=最後の完全な組を取る
//! - `-ilc` の実機は `/bin/zsh` に固定(無ければ飛ばす)。`login_shell_path()` 自体はこの機械のログインシェルと rc に依るので、
//!   `-ilc → -lc` の順は実行でなく走査で固定し、取り出しの純関数と `shell_path_command` の実機で挟む
//! - 子プロセスは `HOME` と `ZDOTDIR` を一時ディレクトリに向け、`PATH` を `/usr/bin:/bin` に固定する(利用者の本物の rc を読まない。
//!   macOS の `/etc/zprofile`(path_helper)が足すシステムの PATH は入ってよい)。標準エラー(`no job control` など)は見ない
//! - 契約11 の「Searched:」が足した後の PATH を出すことは、`AgentsState` が Tauri の中にあるので `state.rs` の走査(`with_install_dirs(` の呼び出し)で代える
//! - `with_install_dirs` は `path_env` をそのまま先頭に残すこと(要素を並べ替えない・重複を消さない)も固定する(探す順を変えないため)

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use vellis_lib::agents::claude_cli::{
    path_from_shell_output, shell_path_command, with_install_dirs, SHELL_PATH_BEGIN, SHELL_PATH_END,
};

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn source(rel: &str) -> String {
    let path = manifest_dir().join(rel);
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("cannot read {}: {e}", path.display()))
}

/// `BEGIN<inner>END`.
fn wrapped(inner: &str) -> String {
    format!("{SHELL_PATH_BEGIN}{inner}{SHELL_PATH_END}")
}

/// A home with a `.zshrc` that only an interactive zsh reads: it puts
/// `$HOME/marker-dir` first on PATH and prints a line (the noise #932 has to
/// survive).
fn fake_zsh_home() -> tempfile::TempDir {
    let home = tempfile::TempDir::new().unwrap();
    std::fs::write(
        home.path().join(".zshrc"),
        "export PATH=\"$HOME/marker-dir:$PATH\"\necho hello-from-rc\n",
    )
    .unwrap();
    home
}

/// Run `shell flags <shell_path_command()>` with HOME / ZDOTDIR pointed at
/// `home` and a short, fixed PATH; return stdout as text.
fn run_shell(shell: &str, flags: &str, home: &Path) -> String {
    let output = Command::new(shell)
        .arg(flags)
        .arg(shell_path_command())
        .env("HOME", home)
        .env("ZDOTDIR", home)
        .env("PATH", "/usr/bin:/bin")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .unwrap_or_else(|e| panic!("cannot run {shell} {flags}: {e}"));
    assert!(output.status.success(), "{shell} {flags} exited with {:?}", output.status.code());
    String::from_utf8_lossy(&output.stdout).into_owned()
}

// ---------------------------------------------------------------------------
// SHELL_PATH_BEGIN / SHELL_PATH_END / shell_path_command
// ---------------------------------------------------------------------------

/// 1. 印は決まった文字列で、互いに違い、`shell_path_command` は印で `$PATH` を挟む 1 行(改行無し)。
#[test]
fn ac94_issue932_shell_path_command_wraps_path_in_the_markers() {
    assert_eq!(SHELL_PATH_BEGIN, "__VELLIS_PATH_BEGIN__");
    assert_eq!(SHELL_PATH_END, "__VELLIS_PATH_END__");
    assert_ne!(SHELL_PATH_BEGIN, SHELL_PATH_END);

    let command = shell_path_command();
    assert!(!command.contains('\n'), "one line for `-c`: {command:?}");
    assert!(command.contains(SHELL_PATH_BEGIN), "{command}");
    assert!(command.contains(SHELL_PATH_END), "{command}");
    assert!(command.contains("\"$PATH\""), "expands PATH quoted: {command}");
    assert!(command.starts_with("printf "), "{command}");
    let begin = command.find(SHELL_PATH_BEGIN).unwrap();
    let end = command.find(SHELL_PATH_END).unwrap();
    assert!(begin < end, "BEGIN before END: {command}");
}

/// 2. `/bin/sh -c` で動かすと、出力は `BEGIN<PATH>END` そのもので、取り出すと PATH が戻る。
#[test]
fn ac94_issue932_shell_path_command_runs_under_sh() {
    let output = Command::new("/bin/sh")
        .arg("-c")
        .arg(shell_path_command())
        .env("PATH", "/alpha/bin:/beta/bin")
        .stdin(Stdio::null())
        .output()
        .expect("/bin/sh runs");
    assert!(output.status.success());
    let stdout = String::from_utf8_lossy(&output.stdout).into_owned();
    assert_eq!(stdout, wrapped("/alpha/bin:/beta/bin"));
    assert_eq!(path_from_shell_output(&stdout), Some("/alpha/bin:/beta/bin".to_string()));
}

// ---------------------------------------------------------------------------
// path_from_shell_output(純関数)
// ---------------------------------------------------------------------------

/// 3. 素の形: 印の間の文字列を返す。
#[test]
fn ac94_issue932_path_from_shell_output_plain() {
    assert_eq!(
        path_from_shell_output(&wrapped("/opt/homebrew/bin:/usr/bin:/bin")),
        Some("/opt/homebrew/bin:/usr/bin:/bin".to_string())
    );
    // 末尾の改行や前後の空白は落とす。
    assert_eq!(
        path_from_shell_output(&format!("{}\n", wrapped("  /usr/bin:/bin \n"))),
        Some("/usr/bin:/bin".to_string())
    );
}

/// 4. 前後に rc の出力(挨拶の行・エスケープ・別の行)が混ざっていても中身だけ。
#[test]
fn ac94_issue932_path_from_shell_output_ignores_rc_noise_around_the_markers() {
    let noisy = format!(
        "Welcome back!\n\x1b]0;title\x07\x1b[32mprompt\x1b[0m\nhello-from-rc\n{}\nbye\n\x1b]7;file:///tmp\x1b\\",
        wrapped("/Users/u/.local/bin:/usr/bin")
    );
    assert_eq!(path_from_shell_output(&noisy), Some("/Users/u/.local/bin:/usr/bin".to_string()));

    // 印と同じ行に rc の出力が続いていても同じ。
    let same_line = format!("rc says hi {} and more", wrapped("/a:/b"));
    assert_eq!(path_from_shell_output(&same_line), Some("/a:/b".to_string()));
}

/// 5. 印が 2 回出る(rc が命令の文字列を echo した、など)ときは最後の組。
#[test]
fn ac94_issue932_path_from_shell_output_takes_the_last_pair() {
    let twice = format!("{}\n{}\n", wrapped("%s"), wrapped("/real/bin:/usr/bin"));
    assert_eq!(path_from_shell_output(&twice), Some("/real/bin:/usr/bin".to_string()));

    let twice_real = format!("{}{}", wrapped("/first"), wrapped("/second"));
    assert_eq!(path_from_shell_output(&twice_real), Some("/second".to_string()));
}

/// 6. END が無い(途中で切れた)→ None。最後の BEGIN の後ろに END が無ければ、前に組があっても None。
#[test]
fn ac94_issue932_path_from_shell_output_without_end_is_none() {
    assert_eq!(path_from_shell_output(&format!("{SHELL_PATH_BEGIN}/usr/bin:/bin")), None);
    assert_eq!(path_from_shell_output(&format!("noise\n{SHELL_PATH_BEGIN}/usr/bin\nmore noise")), None);
    assert_eq!(path_from_shell_output(&format!("{}{SHELL_PATH_BEGIN}/cut", wrapped("/complete"))), None);
    // END だけ(BEGIN が無い)も None。
    assert_eq!(path_from_shell_output(&format!("/usr/bin{SHELL_PATH_END}")), None);
}

/// 7. 印が無い(rc の出力だけ・空)→ None。
#[test]
fn ac94_issue932_path_from_shell_output_without_markers_is_none() {
    assert_eq!(path_from_shell_output(""), None);
    assert_eq!(path_from_shell_output("/opt/homebrew/bin:/usr/bin:/bin"), None);
    assert_eq!(path_from_shell_output("hello-from-rc\nzsh: no job control in this shell\n"), None);
}

/// 8. 中身が空・空白だけ → None。
#[test]
fn ac94_issue932_path_from_shell_output_empty_inside_is_none() {
    assert_eq!(path_from_shell_output(&wrapped("")), None);
    assert_eq!(path_from_shell_output(&wrapped("   ")), None);
    assert_eq!(path_from_shell_output(&wrapped("\n\t\n")), None);
    assert_eq!(path_from_shell_output(&format!("noise\n{}\nnoise", wrapped(""))), None);
}

// ---------------------------------------------------------------------------
// with_install_dirs(純関数)
// ---------------------------------------------------------------------------

/// 9. 足されるもの: 末尾に `<home>/.local/bin` だけ(ネイティブのインストーラーの置き場)。元の PATH は先頭にそのまま残る。
#[test]
fn ac94_issue932_with_install_dirs_appends_local_bin() {
    let home = Path::new("/Users/u");
    assert_eq!(
        with_install_dirs("/opt/homebrew/bin:/usr/bin:/bin", Some(home)),
        "/opt/homebrew/bin:/usr/bin:/bin:/Users/u/.local/bin"
    );
    // 元の並び・重複は触らない(探す順を変えない)。
    assert_eq!(with_install_dirs("/b:/a:/b", Some(home)), "/b:/a:/b:/Users/u/.local/bin");
    // 足すのは 1 つだけ(`:` で区切った要素が 1 つ増える)。
    let widened = with_install_dirs("/usr/bin", Some(home));
    assert_eq!(widened.split(':').count(), 2, "{widened}");
}

/// 10. 既にあるものは足さない: 先頭・途中・末尾のどこにあっても。
#[test]
fn ac94_issue932_with_install_dirs_skips_dirs_already_present() {
    let home = Path::new("/Users/u");
    for present in ["/Users/u/.local/bin:/usr/bin", "/usr/bin:/Users/u/.local/bin:/bin", "/usr/bin:/Users/u/.local/bin"] {
        assert_eq!(with_install_dirs(present, Some(home)), present, "already there: {present}");
    }
    // 一度足したものにもう一度かけても変わらない(冪等)。
    let once = with_install_dirs("/opt/homebrew/bin:/usr/bin", Some(home));
    assert_eq!(with_install_dirs(&once, Some(home)), once);
}

/// 11. 空の PATH → `<home>/.local/bin` だけ(先頭に `:` を付けない)。
#[test]
fn ac94_issue932_with_install_dirs_on_an_empty_path() {
    assert_eq!(with_install_dirs("", Some(Path::new("/Users/u"))), "/Users/u/.local/bin");
}

/// 12. home が None → PATH をそのまま返す(空も空のまま)。
#[test]
fn ac94_issue932_with_install_dirs_without_home_is_identity() {
    assert_eq!(with_install_dirs("/usr/bin:/bin", None), "/usr/bin:/bin");
    assert_eq!(with_install_dirs("", None), "");
}

/// 13. 似た名前の別ディレクトリは「既にある」と見ない(要素の完全一致)。
#[test]
fn ac94_issue932_with_install_dirs_matches_whole_elements_only() {
    let home = Path::new("/x");
    // 前方一致・後方一致・部分一致のどれでも足す。
    assert_eq!(
        with_install_dirs("/x/.local/bin2:/y/x/.local/bin:/x/.local/binary:/x/.local", Some(home)),
        "/x/.local/bin2:/y/x/.local/bin:/x/.local/binary:/x/.local:/x/.local/bin"
    );
    // 別の home の同名は別物。
    assert_eq!(with_install_dirs("/other/.local/bin", Some(home)), "/other/.local/bin:/x/.local/bin");
    // 大文字小文字も区別する(要素の完全一致)。
    assert_eq!(with_install_dirs("/x/.Local/bin", Some(home)), "/x/.Local/bin:/x/.local/bin");
}

// ---------------------------------------------------------------------------
// 実機: /bin/zsh -ilc と -lc(一時の HOME / ZDOTDIR)
// ---------------------------------------------------------------------------

/// 14. `/bin/zsh -ilc <shell_path_command()>` は `.zshrc` を読む: 取り出した PATH に `marker-dir` が入り、
///     rc の出力 `hello-from-rc` は混ざらない(標準出力には出ているのに)。zsh が無ければ飛ばす。
#[test]
fn ac94_issue932_interactive_login_zsh_reads_zshrc_and_the_markers_drop_its_output() {
    if !Path::new("/bin/zsh").exists() {
        eprintln!("skipped: /bin/zsh is not here");
        return;
    }
    let home = fake_zsh_home();
    let stdout = run_shell("/bin/zsh", "-ilc", home.path());
    assert!(stdout.contains("hello-from-rc"), "the rc did run and print (raw stdout): {stdout:?}");

    let path = path_from_shell_output(&stdout).unwrap_or_else(|| panic!("no PATH between the markers in {stdout:?}"));
    let marker = home.path().join("marker-dir");
    let marker = marker.to_string_lossy();
    assert!(
        path.split(':').any(|dir| Path::new(dir) == Path::new(marker.as_ref())),
        "PATH from -ilc holds {marker} (from .zshrc): {path}"
    );
    assert!(!path.contains("hello-from-rc"), "the rc's output is not part of the PATH: {path}");
    assert!(!path.contains(SHELL_PATH_BEGIN) && !path.contains(SHELL_PATH_END), "{path}");
    assert!(path.split(':').any(|dir| dir == "/usr/bin"), "the PATH given to the shell survives: {path}");
}

/// 15. 対照: `/bin/zsh -lc` は `.zshrc` を読まないので `marker-dir` が入らない(= `-ilc` にする意味がある)。
#[test]
fn ac94_issue932_login_only_zsh_does_not_read_zshrc() {
    if !Path::new("/bin/zsh").exists() {
        eprintln!("skipped: /bin/zsh is not here");
        return;
    }
    let home = fake_zsh_home();
    let stdout = run_shell("/bin/zsh", "-lc", home.path());
    assert!(!stdout.contains("hello-from-rc"), "-lc does not run .zshrc: {stdout:?}");
    let path = path_from_shell_output(&stdout).unwrap_or_else(|| panic!("no PATH between the markers in {stdout:?}"));
    assert!(!path.contains("marker-dir"), "-lc alone misses the PATH .zshrc adds: {path}");
    assert!(path.split(':').any(|dir| dir == "/usr/bin"), "{path}");
}

// ---------------------------------------------------------------------------
// 走査
// ---------------------------------------------------------------------------

/// `pub fn login_shell_path` の本体(関数の始まりから、列 0 の `}` まで)。
fn login_shell_path_body() -> String {
    let src = source("src/agents/claude_cli.rs");
    let start = src.find("pub fn login_shell_path(").expect("claude_cli.rs defines `pub fn login_shell_path(`");
    let rest = &src[start..];
    let end = rest.find("\n}\n").map(|i| i + 3).unwrap_or(rest.len());
    rest[..end].to_string()
}

/// 16. `login_shell_path` は `-ilc`(対話のログインシェル)を先に、取れなければ `-lc` を試し、どちらも印で取り出す。
#[test]
fn ac94_issue932_login_shell_path_tries_interactive_login_first_then_login() {
    let body = login_shell_path_body();
    let ilc = body.find("\"-ilc\"").unwrap_or_else(|| panic!("login_shell_path runs the shell with \"-ilc\":\n{body}"));
    let lc = body.find("\"-lc\"").unwrap_or_else(|| panic!("login_shell_path falls back to \"-lc\":\n{body}"));
    assert!(ilc < lc, "\"-ilc\" is tried before \"-lc\":\n{body}");
    assert!(body.contains("shell_path_command()"), "the command comes from shell_path_command():\n{body}");
    assert!(body.contains("path_from_shell_output("), "the PATH is read between the markers:\n{body}");
}

/// 17. `AgentsState` は `with_install_dirs` で足した PATH を探す(契約11 の「Searched:」はこの PATH)。
#[test]
fn ac94_issue932_state_searches_the_path_with_install_dirs() {
    let src = source("src/agents/state.rs");
    assert!(src.contains("with_install_dirs("), "state.rs widens the PATH with with_install_dirs(...)");
    // 探す PATH と「Searched:」に載せる PATH は同じ値(`searched` に足した後のものが入る)。
    let ensure = src
        .find("fn ensure_claude(")
        .map(|i| &src[i..])
        .expect("state.rs keeps ensure_claude");
    let ensure_end = ensure.find("\n    }\n").map(|i| i + 7).unwrap_or(ensure.len());
    let ensure = &ensure[..ensure_end];
    assert!(ensure.contains("with_install_dirs("), "ensure_claude widens the PATH before find_in_path:\n{ensure}");
    let widen = ensure.find("with_install_dirs(").unwrap();
    let find = ensure.find("find_in_path(").expect("ensure_claude still calls find_in_path");
    assert!(widen < find, "the PATH is widened before it is searched:\n{ensure}");
}
