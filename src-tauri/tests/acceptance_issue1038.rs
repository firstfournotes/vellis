//! Issue #1038(SSH Machines のシートの Other host の欄が、日本語などの非 ASCII の文字列をホストとして受け付ける)の受け入れテスト — Rust 側(周回1)。
//! 正本= GitHub Issue #1038 と、由谷の承認(2026-12-13。Issue のコメント「#1038の１、２を承認します」)。ページの側= `src/lib/agents/
//! issue1038-added-host.acceptance.test.ts`(`parseAddedHost`・`addedHostProblem`)と `src/components/agents/
//! MachinesSheet.issue1038.wiring.test.ts`(シート)。
//!
//! 決まり(承認の 1): **非 ASCII(U+0080 以上)を 1 文字でも含む文字列は、ホストとして受け付けない**(IDN も受け付けない。punycode の
//! `xn--…` は ASCII なので通る)。この Mac の OpenSSH は、UTF-8 のロケールでは非 ASCII のホスト名・ユーザ名を断り、ロケール無しでは
//! 通す。ロケールで動きが変わる名前は足させない。
//!
//! 判定するもの:
//! - 1 件の検査: `is_selectable_host_name` が非 ASCII を含む名前を false にする。`is_valid_host_target` も false(日本語・全角の英数字と
//!   記号・アクセント付き・絵文字・user の側だけ・host の側だけ・ASCII に 1 文字だけ混ざる形・見えない非 ASCII)
//! - 守り: 今まで通っていた ASCII の形は全部通り、今まで弾いていた形は今も弾く(直しすぎ=ASCII の許す文字を狭めると赤)
//! - TS と同じ表: 入力と期待は `tests/fixtures/issue1038/host-targets.json`(TS のテストも同じファイルを読む。片方だけ直すと、直して
//!   いない側が赤)
//! - config の別名: `Host 自宅 ascii-alias` は ASCII の別名だけが並ぶ(`Include` 先でも・本物のファイルでも)。並んだ名前は保存できる
//! - command が受ける一覧: `normalize_remote_hosts` は非 ASCII の入った一覧を Err にする
//! - 設定の読み込み: 保存済みの非 ASCII のホストは、形の悪いものと同じ扱い(捨てて警告 1 件。**警告の文言は変えない**)
//!
//! ## implementer への契約(方法は縛らない)
//! - `fs::ssh_config::is_selectable_host_name(name)`: 今の決まり(空でない・`*` `?` `!` が無い・255 文字以下)に「全部 ASCII」を足す。
//!   これで、先頭で `is_selectable_host_name` を呼ぶ `is_valid_host_target`、config の別名を並べる `collect_names`、
//!   `normalize_remote_hosts`、`settings::remote_hosts_of` が同じ決まりになる(それぞれに別の検査を足さなくてよい)
//! - 警告・エラーの文言は変えない。`remote_hosts_of` は、非 ASCII のホストに、今の形の悪いものと同じ警告(名前だけ違う)を出す
//! - ASCII の文字の扱いは変えない(許す文字の表にしない。`#` `$` `+` `_` `~` などを含む別名は今までどおり通る)
//!
//! ## 実装の前に赤になるテストと、今も緑の守り(直す前のコードで、このファイルを流して確かめた)
//! **赤(理由=未実装)**: `issue1038_a_host_with_a_character_that_is_not_ascii_is_not_a_host_to_connect_to`・
//! `issue1038_a_name_with_a_character_that_is_not_ascii_is_not_selectable`・`issue1038_the_rule_is_ascii_only_at_any_length`・
//! `issue1038_config_aliases_that_are_not_ascii_are_left_out`・`issue1038_included_files_and_real_files_leave_them_out_too`・
//! `issue1038_normalize_remote_hosts_refuses_a_list_with_a_host_that_is_not_ascii`・
//! `issue1038_saved_hosts_that_are_not_ascii_are_dropped_like_any_host_of_a_bad_shape`。今の `is_selectable_host_name` は
//! 文字の種類を見ないので、`自宅`・`ｈｏｓｔ`・`café`・`ユーザ@host` などがホストとして通る。
//! **今も緑(守り)**: `issue1038_the_table_is_what_both_sides_read`・`issue1038_ascii_hosts_are_taken_as_before`・
//! `issue1038_ascii_shapes_refused_before_are_still_refused`・`issue1038_ascii_config_aliases_and_include_paths_are_read_as_before`・
//! `issue1038_ascii_lists_and_settings_are_read_as_before`。
//!
//! ## 判断の記録(test-writer 2026-12-13)
//! - 表の文字列は、前後に空白を持たないものだけにした(TS の `parseAddedHost` は trim してから見る。Rust の 1 件の検査は trim しない)。
//!   前後にだけ非 ASCII の空白(U+3000・U+00A0・U+FEFF)が付いた形は、trim で落ちるか非 ASCII として弾くかを縛らない
//! - 表のうち、非 ASCII でも今すでに弾かれている行がある(空白の仲間の U+00A0・U+3000、C1 の制御文字 U+0080・U+0085、ポートが全角の
//!   数字、ほかの形の悪さと重なるもの)。`is_valid_host_target` では今も緑だが、`is_selectable_host_name` では赤
//! - `normalize_remote_hosts` の Err の文言は縛らない(Err であることだけ)。設定の警告は「形の悪いものの警告と、名前だけが違う」で縛る
//!   (文言の写しをテストに持たない)
//! - `Host a/b` のように、config に並ぶのに保存できない ASCII の別名は、この Issue の外(今のまま)
//! - ssh の root の窓のホスト(`tmux::remote::is_safe_host`・`agents::remote::authority_of_target`)も `is_valid_host_target` を通るので、
//!   非 ASCII のホストの `ssh://` の root では tmux・Agents のパネルが断るようになる。どちらの向きも、このファイルでは縛らない
//!   (オーケストレーターに報告した)

use std::path::PathBuf;

use vellis_lib::agents::remote::normalize_remote_hosts;
use vellis_lib::fs::ssh_config::{
    is_selectable_host_name, is_valid_host_target, read_ssh_config_host_names, ssh_config_host_names,
    ssh_config_host_names_with_includes, SSH_CONFIG_FILENAME,
};
use vellis_lib::settings::{parse_remote_hosts, read_remote_hosts, remote_hosts_of, MAX_REMOTE_HOST_LEN, REMOTE_HOSTS_KEY};

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

/// 表の 1 行: 文字列・ホストとして受け付けるか・何の形か。
struct Row {
    text: String,
    ok: bool,
    what: String,
}

impl Row {
    fn is_ascii(&self) -> bool {
        self.text.is_ascii()
    }
}

/// TS のテストと同じ表(`tests/fixtures/issue1038/host-targets.json`)。
fn table() -> Vec<Row> {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/issue1038/host-targets.json");
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("cannot read {}: {e}", path.display()));
    let value: serde_json::Value = serde_json::from_str(&text).unwrap_or_else(|e| panic!("{} is not JSON: {e}", path.display()));
    value["rows"]
        .as_array()
        .expect("rows is an array")
        .iter()
        .map(|row| Row {
            text: row["text"].as_str().expect("text is a string").to_string(),
            ok: row["ok"].as_bool().expect("ok is a boolean"),
            what: row["what"].as_str().expect("what is a string").to_string(),
        })
        .collect()
}

fn non_ascii_rows() -> Vec<Row> {
    table().into_iter().filter(|row| !row.is_ascii()).collect()
}

/// 直す前の `is_selectable_host_name` の決まり(空でない・`*` `?` `!` が無い・255 文字以下)。ASCII の名前の守りに使う。
fn selectable_before(name: &str) -> bool {
    !name.is_empty() && !name.contains(['*', '?', '!']) && name.chars().count() <= MAX_REMOTE_HOST_LEN
}

/// 形の悪いホスト 1 件の警告(`"bad host"` のもの)の、名前を `host` に替えたもの。
fn warning_of_a_bad_shape_for(host: &str) -> String {
    let read = parse_remote_hosts(&serde_json::json!({ REMOTE_HOSTS_KEY: ["bad host"] }).to_string());
    assert_eq!(read.warnings.len(), 1, "fixture: \"bad host\" is dropped with one warning: {:?}", read.warnings);
    assert!(read.warnings[0].contains("\"bad host\""), "fixture: the warning names the host: {}", read.warnings[0]);
    read.warnings[0].replace("\"bad host\"", &format!("\"{host}\""))
}

fn strings(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| s.to_string()).collect()
}

// ---------------------------------------------------------------------------
// 表(TS と同じ入力)
// ---------------------------------------------------------------------------

/// 0. 表そのもの: 行があり、3 つの組(通る ASCII・弾く ASCII・非 ASCII)がそろい、非 ASCII の行はどれも「受け付けない」。前後に空白が無い。
#[test]
fn issue1038_the_table_is_what_both_sides_read() {
    let rows = table();
    assert!(rows.iter().filter(|r| r.ok).count() >= 15, "ASCII hosts that are taken");
    assert!(rows.iter().filter(|r| !r.ok && r.is_ascii()).count() >= 20, "ASCII shapes that are refused");
    assert!(rows.iter().filter(|r| !r.is_ascii()).count() >= 35, "texts with a character that is not ASCII");
    for row in &rows {
        assert!(!row.text.is_empty(), "a row has a text ({})", row.what);
        assert_eq!(row.text.trim(), row.text, "{:?} ({}) has no white space around it", row.text, row.what);
        assert!(!row.text.starts_with('\u{feff}') && !row.text.ends_with('\u{feff}'), "{:?}: no U+FEFF around it (JavaScript trims it)", row.text);
        if !row.is_ascii() {
            assert!(!row.ok, "{:?} ({}) is not ASCII, so the table says it is refused", row.text, row.what);
        }
    }
    // The kinds the Issue names are all there.
    for needle in ["自宅", "テスト", "じたく", "ｈｏｓｔ", "user＠host", "host：22", "café", "ユーザ@host", "user@自宅", "host😀", "ho\u{200b}st", "ho\u{a0}st"] {
        assert!(rows.iter().any(|r| r.text == needle && !r.ok), "the table holds {needle:?} as refused");
    }
    for needle in ["mac-mini", "user@host", "host:22", "user@host:2222", "10.0.0.5", "build.example.com", "u.ser-1@h", "a_b", "a+b"] {
        assert!(rows.iter().any(|r| r.text == needle && r.ok), "the table holds {needle:?} as taken");
    }
    assert!(rows.iter().any(|r| r.text.starts_with("xn--") && r.ok), "punycode is ASCII and is taken");
}

/// 1. 非 ASCII を含む文字列は、ホストとして受け付けない(`is_valid_host_target`)。
#[test]
fn issue1038_a_host_with_a_character_that_is_not_ascii_is_not_a_host_to_connect_to() {
    let taken: Vec<String> = non_ascii_rows()
        .into_iter()
        .filter(|row| is_valid_host_target(&row.text))
        .map(|row| format!("{:?} ({})", row.text, row.what))
        .collect();
    assert!(taken.is_empty(), "is_valid_host_target took hosts with a character that is not ASCII:\n  {}", taken.join("\n  "));
}

/// 2. 非 ASCII を含む名前は、並べる名前にもならない(`is_selectable_host_name`。1 文字でも U+0080 以上があれば false)。
#[test]
fn issue1038_a_name_with_a_character_that_is_not_ascii_is_not_selectable() {
    let offered: Vec<String> = non_ascii_rows()
        .into_iter()
        .filter(|row| is_selectable_host_name(&row.text))
        .map(|row| format!("{:?} ({})", row.text, row.what))
        .collect();
    assert!(offered.is_empty(), "is_selectable_host_name took names with a character that is not ASCII:\n  {}", offered.join("\n  "));
}

/// 3. 長さに関わらず同じ: 255 文字のうち 1 文字だけ非 ASCII・短い非 ASCII・非 ASCII だけの 255 文字。境目は U+0080(U+007E は通る)。
#[test]
fn issue1038_the_rule_is_ascii_only_at_any_length() {
    let one_in_255 = format!("{}あ", "h".repeat(MAX_REMOTE_HOST_LEN - 1));
    assert_eq!(one_in_255.chars().count(), MAX_REMOTE_HOST_LEN);
    let first_in_255 = format!("é{}", "h".repeat(MAX_REMOTE_HOST_LEN - 1));
    let all_255 = "あ".repeat(MAX_REMOTE_HOST_LEN);
    for bad in [one_in_255.as_str(), first_in_255.as_str(), all_255.as_str(), "あ", "é", "\u{80}", "\u{a1}", "\u{10ffff}"] {
        assert!(!is_selectable_host_name(bad), "{:?}… ({} characters) is not selectable", bad.chars().take(8).collect::<String>(), bad.chars().count());
        assert!(!is_valid_host_target(bad), "{:?}… ({} characters) is not a host to connect to", bad.chars().take(8).collect::<String>(), bad.chars().count());
    }
    // The last ASCII characters before the line: `~` (U+007E) is taken as before.
    assert!(is_selectable_host_name("a~b") && is_valid_host_target("a~b"), "U+007E is ASCII");
    assert!(is_selectable_host_name(&"h".repeat(MAX_REMOTE_HOST_LEN)) && is_valid_host_target(&"h".repeat(MAX_REMOTE_HOST_LEN)), "255 ASCII characters are taken");
}

/// 4. 守り: 今まで通っていた ASCII の形は全部通る(`xn--` の punycode・`_` や `+` を含む別名・印の付いた別名・255 文字)。
#[test]
fn issue1038_ascii_hosts_are_taken_as_before() {
    for row in table().iter().filter(|row| row.ok) {
        assert!(row.is_ascii(), "{:?} ({}): the table's ok rows are ASCII", row.text, row.what);
        assert!(is_valid_host_target(&row.text), "{:?} ({}) is still a host to connect to", row.text, row.what);
        assert!(is_selectable_host_name(&row.text), "{:?} ({}) is still selectable", row.text, row.what);
    }
    let longest = "h".repeat(MAX_REMOTE_HOST_LEN);
    assert!(is_valid_host_target(&longest) && is_selectable_host_name(&longest), "255 characters");
    // Every printable ASCII character is treated as before: `/` `*` `?` `!` are refused, `a@b` is user@host, and `a:b` has a
    // port that is not a number.
    for c in '!'..='~' {
        let name = format!("a{c}b");
        let before = !matches!(c, '/' | '*' | '?' | '!' | ':');
        assert_eq!(is_valid_host_target(&name), before, "{name:?}: a host to connect to as before");
        assert_eq!(is_selectable_host_name(&name), selectable_before(&name), "{name:?}: selectable as before");
    }
}

/// 5. 守り: 今まで弾いていた ASCII の形は今も弾く。並べる名前の決まりも、ASCII の名前では変わらない。
#[test]
fn issue1038_ascii_shapes_refused_before_are_still_refused() {
    for row in table().iter().filter(|row| !row.ok && row.is_ascii()) {
        assert!(!is_valid_host_target(&row.text), "{:?} ({}) is still not a host to connect to", row.text, row.what);
    }
    let too_long = "h".repeat(MAX_REMOTE_HOST_LEN + 1);
    for bad in ["", " ", too_long.as_str()] {
        assert!(!is_valid_host_target(bad), "{:?}…: empty, blank or too long", bad.chars().take(8).collect::<String>());
    }
    for row in table().iter().filter(|row| row.is_ascii()) {
        assert_eq!(is_selectable_host_name(&row.text), selectable_before(&row.text), "{:?} ({}): selectable as before", row.text, row.what);
    }
    assert!(!is_selectable_host_name("") && !is_selectable_host_name(&too_long));
}

// ---------------------------------------------------------------------------
// config の別名(`Host 自宅 ascii-alias`)
// ---------------------------------------------------------------------------

const MIXED_CONFIG: &str = "\
Host 自宅 ascii-alias
  HostName 192.168.1.10
  User 太郎
Host \"書斎\" \"quoted-ok\"
Host ｈｏｓｔ café xn--eckwd4c7cu47r2wf.jp web_01+blue
Host mac\u{2010}mini mac-mini
Host ho\u{200b}st plain
Host テスト
  HostName test.example.com
Host=studio サーバ
host ユーザ@build user@build:2222
Host * !自宅 raspi?
Host ascii-alias 自宅
Host last
";

/// 6. 1 行に非 ASCII の別名と ASCII の別名が並ぶとき、ASCII の別名だけが並ぶ(順はそのまま・重複は 1 つ)。非 ASCII の別名だけの行は
///    何も足さない(その `HostName` も並ばない)。並んだ名前は、どれも保存できる(並ぶのに保存できない食い違いを作らない)。
#[test]
fn issue1038_config_aliases_that_are_not_ascii_are_left_out() {
    let names = ssh_config_host_names(MIXED_CONFIG);
    assert_eq!(
        names,
        ["ascii-alias", "quoted-ok", "xn--eckwd4c7cu47r2wf.jp", "web_01+blue", "mac-mini", "plain", "studio", "user@build:2222", "last"],
        "only the ASCII aliases, in the order they appear, each once"
    );
    for name in &names {
        assert!(name.is_ascii(), "{name:?} is ASCII");
        assert!(is_valid_host_target(name), "{name:?} is offered, so it can be saved");
    }
    assert!(normalize_remote_hosts(&names).is_ok(), "the whole list that is offered can be saved");

    assert!(ssh_config_host_names("Host 自宅\n  HostName home.example.com\nHost ｈｏｓｔ café\n").is_empty(), "no ASCII alias: no name (HostName is not Host)");
    assert_eq!(ssh_config_host_names("Host 自宅 nas\nHost nas 書斎\n"), ["nas"], "the ASCII alias once");
}

/// 7. `Include` の先でも同じ(呼ぶ側の解決で挟む純関数・本物のファイル)。
#[test]
fn issue1038_included_files_and_real_files_leave_them_out_too() {
    let config = "Host 入口 gate\nInclude conf.d/*\nHost 出口 exit\n";
    let resolve = |token: &str| -> Vec<String> {
        match token {
            "conf.d/*" => vec!["Host 会社 work-vpn\nInclude nested\n".to_string(), "Host ラボ\n  HostName lab.example.com\n".to_string()],
            "nested" => vec!["Host 奥 deep\nHost ｄｅｅｐ\n".to_string()],
            _ => vec![],
        }
    };
    assert_eq!(
        ssh_config_host_names_with_includes(config, &resolve),
        ["gate", "work-vpn", "deep", "exit"],
        "the ASCII aliases of the included texts, where the Include line stands"
    );

    let dir = tempfile::tempdir().unwrap();
    let ssh_dir = dir.path().join("dot-ssh");
    std::fs::create_dir_all(ssh_dir.join("conf.d")).unwrap();
    std::fs::write(ssh_dir.join("conf.d/a.conf"), "Host 会社 work-vpn\n  HostName vpn.example.com\n").unwrap();
    std::fs::write(ssh_dir.join("conf.d/b.conf"), "Host ラボ\nHost café bistro\n").unwrap();
    std::fs::write(ssh_dir.join(SSH_CONFIG_FILENAME), "Host 自宅 ascii-alias\nInclude conf.d/*.conf\nHost テスト\nHost last\n").unwrap();
    let names = read_ssh_config_host_names(&ssh_dir);
    assert_eq!(names, ["ascii-alias", "work-vpn", "bistro", "last"], "the files on disk: only the ASCII aliases");
    for name in &names {
        assert!(is_valid_host_target(name), "{name:?} is offered, so it can be saved");
    }
}

/// 8. 守り: ASCII の別名だけの config は今までどおり。`Include` の語(パス)は別名ではないので、非 ASCII のフォルダやファイルの名前でも
///    今までどおり読む(直しすぎ=行の語をまとめて ASCII に絞ると赤)。
#[test]
fn issue1038_ascii_config_aliases_and_include_paths_are_read_as_before() {
    let config = "Host mac-mini build-server\nHost \"nas\"\nHost *.example.com !nas raspi?\nHost web_01+blue xn--zckzah user@build:2222\n";
    assert_eq!(ssh_config_host_names(config), ["mac-mini", "build-server", "nas", "web_01+blue", "xn--zckzah", "user@build:2222"]);

    let asked = std::cell::RefCell::new(Vec::new());
    let resolve = |token: &str| -> Vec<String> {
        asked.borrow_mut().push(token.to_string());
        if token == "設定.d/*.conf" { vec!["Host inner\n".to_string()] } else { vec![] }
    };
    assert_eq!(ssh_config_host_names_with_includes("Host first\nInclude 設定.d/*.conf\nHost last\n", &resolve), ["first", "inner", "last"]);
    assert_eq!(asked.borrow().as_slice(), ["設定.d/*.conf"], "the Include token is handed over as it is written");

    let dir = tempfile::tempdir().unwrap();
    let ssh_dir = dir.path().join("dot-ssh");
    std::fs::create_dir_all(ssh_dir.join("設定.d")).unwrap();
    std::fs::write(ssh_dir.join("設定.d/自宅.conf"), "Host home-nas\n").unwrap();
    std::fs::write(ssh_dir.join("設定.d/会社.conf"), "Host work-vpn\n").unwrap();
    std::fs::write(ssh_dir.join(SSH_CONFIG_FILENAME), "Host top\nInclude 設定.d/*.conf\nHost last\n").unwrap();
    let mut names = read_ssh_config_host_names(&ssh_dir);
    assert_eq!(names.first().map(String::as_str), Some("top"));
    assert_eq!(names.last().map(String::as_str), Some("last"));
    names.sort();
    assert_eq!(names, ["home-nas", "last", "top", "work-vpn"], "files under a folder whose name is not ASCII are still read");
}

// ---------------------------------------------------------------------------
// command が受ける一覧・設定の読み込み
// ---------------------------------------------------------------------------

/// 9. `normalize_remote_hosts`: 非 ASCII のホストが 1 つでも入った一覧は Err(何も保存させない)。前後の空白を落とした後で見る。
#[test]
fn issue1038_normalize_remote_hosts_refuses_a_list_with_a_host_that_is_not_ascii() {
    let saved: Vec<String> = non_ascii_rows()
        .into_iter()
        .filter(|row| normalize_remote_hosts(&strings(&["mac-mini", &row.text, "nas"])).is_ok())
        .map(|row| format!("{:?} ({})", row.text, row.what))
        .collect();
    assert!(saved.is_empty(), "normalize_remote_hosts took lists with a host that is not ASCII:\n  {}", saved.join("\n  "));

    for list in [&[" 自宅 "][..], &["自宅"], &["ｈｏｓｔ"], &["user@自宅:2222"], &["ユーザ@host"], &["mac-mini", "café"]] {
        assert!(normalize_remote_hosts(&strings(list)).is_err(), "{list:?} is refused");
    }
}

/// 10. 設定の読み込み: 保存済みの非 ASCII のホストは、形の悪いものと同じ扱い(捨てて、同じ文言の警告を 1 件ずつ。名前だけが違う)。
///     2 回書いてあれば 2 件(「2 つ目」の警告にはならない。そもそもホストではないので)。ASCII のものは並びのまま残る。
#[test]
fn issue1038_saved_hosts_that_are_not_ascii_are_dropped_like_any_host_of_a_bad_shape() {
    let saved = ["mac-mini", "自宅", "user@自宅:2222", "ｈｏｓｔ", "café", "bad host", "nas", "ho\u{200b}st", "xn--zckzah", "ユーザ@build", "host😀", "自宅"];
    let text = serde_json::json!({ "appearance.theme": "default", REMOTE_HOSTS_KEY: saved }).to_string();
    let read = parse_remote_hosts(&text);
    assert_eq!(read.hosts, ["mac-mini", "nas", "xn--zckzah"], "the ASCII hosts, in the array's order");

    let dropped: Vec<&str> = saved.iter().copied().filter(|host| !["mac-mini", "nas", "xn--zckzah"].contains(host)).collect();
    // 警告の名前は sanitize_untrusted_text を通る(#1042)ので、U+200B は落ちて "host" と引用される(#1046・2026-12-15 由谷の承認)。
    let expected: Vec<String> = dropped
        .iter()
        .map(|host| warning_of_a_bad_shape_for(if *host == "ho\u{200b}st" { "host" } else { host }))
        .collect();
    assert_eq!(read.warnings, expected, "one warning for each dropped host, worded as for \"bad host\" (only the name differs), in the array's order");

    // The same reading from an already parsed object and from the file.
    let value: serde_json::Value = serde_json::from_str(&text).unwrap();
    assert_eq!(remote_hosts_of(value.as_object().unwrap()), read);
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("settings.json");
    std::fs::write(&path, &text).unwrap();
    assert_eq!(read_remote_hosts(&path), read);

    // Only hosts that are not ASCII: nothing is left, one warning each.
    let only = parse_remote_hosts(&serde_json::json!({ REMOTE_HOSTS_KEY: ["自宅", "テスト"] }).to_string());
    assert!(only.hosts.is_empty(), "no host is left: {:?}", only.hosts);
    assert_eq!(only.warnings, [warning_of_a_bad_shape_for("自宅"), warning_of_a_bad_shape_for("テスト")]);
}

/// 11. 守り: ASCII の一覧と設定は今までどおり(trim・重複は先のものを残す・並び・警告なし)。
#[test]
fn issue1038_ascii_lists_and_settings_are_read_as_before() {
    let ok = normalize_remote_hosts(&strings(&[" mac-mini ", "nas", "mac-mini", "user@build:2222", "xn--zckzah", "web_01+blue"])).unwrap();
    assert_eq!(ok, ["mac-mini", "nas", "user@build:2222", "xn--zckzah", "web_01+blue"], "trimmed, the first of a repeat kept, the order kept");
    let every_ok: Vec<String> = table().into_iter().filter(|row| row.ok).map(|row| row.text).collect();
    assert_eq!(normalize_remote_hosts(&every_ok).unwrap(), every_ok, "every ASCII host of the table is saved as it is");
    assert!(normalize_remote_hosts(&strings(&["mac-mini", "a*b"])).is_err(), "a wildcard is refused as before");

    let read = parse_remote_hosts(&serde_json::json!({ REMOTE_HOSTS_KEY: every_ok }).to_string());
    assert_eq!(read.hosts, every_ok, "every ASCII host of the table is read back");
    assert!(read.warnings.is_empty(), "no warning: {:?}", read.warnings);
}
