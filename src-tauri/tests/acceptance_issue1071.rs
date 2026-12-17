//! Issue #1071(要件113 の試用: 作ったばかりの Claude Code は入力の欄の例文を下書きとみなし、Rename Session… の `/rename` が送られない)の
//! 受け入れテスト。正本= Issue #1071 の本文「原因」「直し方の見込み」と、コメントの判断の記録 5〜7(a899515c の code-review を受けた
//! 2026-12-16 の決め)、docs/requirements/req-113.md 契約3 の条件 ③。
//!
//! 作ったばかりの Claude Code(2.1.348)は、空の入力の欄に薄い文字(SGR 2。faint)の例文を出す。由谷の Mac の `capture-pane -e` は
//! `ESC[39m❯ ESC[2mTry "how do I log an error?"ESC[0m` だった。条件 ③(最後の `❯` の行が空)は、`capture-pane -p`(属性なし)で
//! 読むと、この例文を下書きとみなして送らない側に倒れる。
//!
//! 本物の Claude Code 2.1.348 での確かめ(専用のソケットの tmux・2026-12-16。記録= scratchpad の 1071-probe.md):
//! - 入力の欄は 2 つの罫線の行の間にある。上の罫線は `──── test-rename ─`(セッションの名前が入る)、下の罫線は `────…`。
//!   下の罫線の下に状態の行(`⏵⏵ auto mode on …`・`Now using usage credits` など)と、スラッシュの命令の候補(`❯ /rename …` の
//!   選択の印を含む)が出る
//! - 空の欄の例文は `❯` の後が SGR 2 の文字だけ(語ごとに `ESC[2m…ESC[0m` のことも、まとめて 1 つのことも、行の終わりで
//!   戻さず下の罫線の頭の `ESC[0m` で戻すこともある)。1 行・複数行の下書き・スラッシュの命令・`# note` はふつうの文字
//! - bash の入力(`!` を打つ)では、欄の最初の行が `❯` でなく `! ` で始まる(空なら `! ` の後に faint の例文)
//! - 複数行の下書きで 1 行目が空のものは、欄が `❯ ` と `  second` の 2 行になる
//! - `/model` などの選ぶ画面では、上の罫線のすぐ下にもう 1 本の罫線が出て、その下に選択の印 `❯ 1. …` の一覧が出る(入力の欄は無い)
//!
//! 実際の tmux は**試験用のソケット**(`tmux -L i1071-<pid>-<名前> -f /dev/null`)だけで動かし、Drop で `kill-server` する。
//! `claude agents --json` は本物を呼ばず、テストが組んだ JSON を `parse_agents_json` で読んだもの。ペインの中の `claude` は偽の台本で、
//! 2 つの罫線の間の入力の欄に faint の例文を出し(`❯ ESC[2mTry "how do I log an error?"ESC[0m`。カーソルは `❯ ` の直後に戻す)、
//! 打たれた行を 1 行ずつファイルに書く(本物の Claude Code・由谷の tmux には触れない)。
//!
//! ## 実装への契約(test-writer 2026-12-16。2 回目=判断 5・6 を入れた。implementer はこれに従う)
//! - 関数は今の `vellis_lib::tmux::claude_rename::prompt_input_is_empty(screen: &str) -> bool` のまま(名前・形を変えない)。受け取る
//!   `screen` は `capture-pane -e -p -t <ペイン>` の出力(エスケープ列を含む)。`follow_claude_rename` は条件 ③ のためにそれで読む
//! - 文字と属性の読み方(a899515c のまま):
//!   - 画面の頭から順に読む。エスケープ列は文字に数えない: CSI(`ESC [` から、終わりの字 0x40〜0x7E まで)と OSC(`ESC ]` から、
//!     `ESC \` か BEL まで)を飛ばす。faint の状態に効かせるのは SGR(終わりの字が `m` の CSI)だけ
//!   - SGR の引数を左から: `2` → faint を付ける。`22`・`0`・空(`ESC[m`。`;` の間の空も 0)→ 外す。`38`・`48`・`58` の後の `5;n`・
//!     `2;r;g;b` は色の指定として読み飛ばす(その中の `2` は faint にしない)。ほかの数は faint を変えない
//!   - faint の状態は行をまたいで続く
//! - 入力の欄の見分け方(判断 6・8):
//!   - 罫線の行= エスケープ列を除いた文字で、**0 桁目(行の頭の字)が `─`**(U+2500)で、空白でない最後の字も `─` の行(間にセッションの
//!     名前などの文字があってよい。`──── test-rename ─` も罫線。行の後ろの空白はよい)。頭に空白のある行(字下げした `  ────`)は
//!     罫線ではない(判断 8: 本物の上下の罫線は 0 桁目から始まり、下書きの続きの行・折り返し・状態の行・候補の一覧は 2 字下げか
//!     `❯ ` で始まる。下書きの中の字下げした `─` の行を上の罫線と読まない)
//!   - 画面の**最後の 2 つの罫線の行**の間の行(1 行以上)を入力の欄とする。罫線の行が 2 つ無い・間に行が無い → 空としない(false)
//!   - 欄の**最初の行**は、空白でない最初の字が `❯`(U+276F)であること。そうでない(`!`・`#`・ほかの字・空白だけ)→ false
//! - 空とみなす中身(判断 5):
//!   - 欄の最初の行の `❯` の後ろは、空白だけか、空白の後に faint の文字のひとかたまりが行の終わりまで続くものだけ。「ひとかたまり」は、
//!     faint でない空白でない文字が 1 つも混ざらないこと(語の間の空白は、どの属性でもよい。本物は語ごとに faint を出し、間の空白は
//!     ふつうの属性)。ふつうの文字の後の faint・faint の間のふつうの文字(`/ren` + faint の `ame` など)は下書き
//!   - 空白= `char::is_whitespace`(U+00A0 も)。どの属性でも数えない
//!   - 欄の 2 行目から後ろは、空白だけ(どの属性でも)。空白でない文字が 1 つでもあれば(faint でも)false。1 行目が空で 2 行目に文字の
//!     ある複数行の下書きもこれで false
//! - 欄の外(上の会話・下の状態の行・候補の一覧)の `❯` の行は見ない
//! - ほかの条件(①②④⑤⑥⑦)・順番・送る行(`/rename <新しい名前>` と Enter を 1 回)・送らないときに何もしないことは今のまま
//! - 判断 7: faint の中の知らない ESC・頭に `?` の付く CSI は tmux が出さないので、扱いを固定しない
//!
//! ## 赤の源(3 回目。a7f6689f に対して)
//! - `issue1071_an_indented_rule_inside_a_draft_is_not_a_rule`: 今は頭に空白のある `─` の行も罫線と数えるので、下書きの中の
//!   `  ────` と `  ❯` を入力の欄と読み、下書きのある欄を空と読む(本物の 2.1.348 の画面 3 つと作り物)
//!
//! ## 赤の源(2 回目。a899515c に対して)
//! - `issue1071_the_input_is_read_only_between_the_last_two_rules`: 今は罫線を見ず「最後の `❯` の行」を見るので、罫線の無い画面・
//!   欄の最初の行が `!`・`#` の画面(上の会話に `❯` + faint の古い行)・罫線の間が空の画面・欄の下の faint の `❯` の行を、空と読む
//! - `issue1071_any_character_that_is_not_faint_makes_a_draft` のうち、欄の 2 行目から後ろに文字がある 3 件(1 行目が空の複数行の
//!   下書き・faint の `❯` の行の下に文字・下書きの行の下に faint の `❯` の行): 今は最後の `❯` の行だけを見て空と読む
//! - `issue1071_a_box_starting_with_bash_mode_gets_nothing`: 今は欄の上の会話の `❯` + faint の古い行を見て `/rename` を送る
//!
//! 守り(a899515c で緑。直した後も緑): `issue1071_an_input_holding_only_faint_text_is_empty`・
//! `issue1071_rename_session_types_slash_rename_into_a_fresh_claude_code_showing_its_faint_example`・
//! `issue1071_a_draft_typed_over_the_faint_example_gets_nothing`、ほかの表の行。
//!
//! ## 判断の記録(test-writer 2026-12-16)
//! - 関数を増やさず、今の `prompt_input_is_empty` が `capture-pane -e` の出力を受ける形にした(エスケープ列の無い画面も、罫線の間に
//!   `❯` の欄があれば今までどおりに判定する)
//! - faint の状態を行をまたいで続ける・OSC を飛ばす・色の指定の中の `2` を faint にしない(1 回目のまま)
//! - (2 回目)判断 5 の「`❯ ` の直後から始まり、行の終わりまで切れずに続くひとかたまり」は、「`❯` の後の空白でない文字がすべて faint」と
//!   同じ意味に読んだ。本物の 2.1.348 は語ごとに faint を出し、語の間の空白はふつうの属性なので、空白で切れるとみなすと本物の例文が
//!   空にならない。`❯` と faint の間の空白の数も問わない(`  ❯   ` を空とする今の表を保つ)
//! - (2 回目)欄の最初の行の `❯` の前の空白は許す(acceptance_req113b.rs の今の表 `  ❯   ` を保つ)。罫線の行の後ろの空白も許す
//! - (3 回目)判断 8 で、罫線の行の**頭の**空白は許さないことにした(2 回目に機械が決めた「前後の空白も許す」を改めた)。表の
//!   「rules and the mark with white space around them」の罫線の頭の空白を取った(`❯` の前の空白・行の後ろの空白は残す)。
//!   security-review が本物の 2.1.348 で再現した画面(下書きの中の字下げした `─` の行と `  ❯` の行。打つ・長い 1 行の折り返し・
//!   2 行の貼り付け)を、空でない側の表に写した
//! - (2 回目)`/model` の選ぶ画面(罫線が 2 本続く)は「間に行が無い」で false にした(本物の画面の形)
//! - 範囲の外: 罫線の字を `─` のほかの字(`━`・`-`)で描く版、欄が画面の高さより大きい場合は固定しない

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use serde_json::{json, Map, Value};

use vellis_lib::agents::claude_cli::{parse_agents_json, ClaudeSession};
use vellis_lib::tmux::claude_rename::{follow_claude_rename, prompt_input_is_empty, ClaudeRenameInput};
use vellis_lib::tmux::{tmux_clean_env, TmuxClient, TmuxLaunch, TMUX_FALLBACK_PATHS};

const WAIT: Duration = Duration::from_secs(10);
/// 送らない側を見るときに待つ間(届くならこの間に届く)。
const QUIET: Duration = Duration::from_millis(1500);
const PROMPT: char = '\u{276f}';
/// 偽の claude が空の欄に出す例文(由谷の Mac と同じ文)。
const EXAMPLE: &str = "Try \"how do I log an error?\"";

// ---------------------------------------------------------------------------
// 純関数: capture-pane -e の文字から「入力の欄が空か」
// ---------------------------------------------------------------------------

/// 本物の 2.1.348 の上の罫線(セッションの名前入り)。
const TOP: &str = "\u{1b}[38;5;244m\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{1b}[39m \u{1b}[38;5;244mtest-rename\u{1b}[39m \u{1b}[38;5;244m\u{2500}";
/// 本物の 2.1.348 の下の罫線(頭で属性を戻す)。
const BOTTOM: &str = "\u{1b}[0m\u{1b}[38;5;244m\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}";
/// 本物の 2.1.348 の下の罫線の下の状態の行。
const STATUS: &str = "\u{1b}[39m  \u{1b}[38;5;220m\u{23f5}\u{23f5} auto mode on\u{1b}[38;5;248m (shift+tab to cycle)\u{1b}[39m                    \u{1b}[38;5;248mNow using usage credits\u{1b}[39m";

/// 入力の欄の行 `input`(`\n` で複数行)を、上の罫線・下の罫線・状態の行で囲んだ画面。
fn boxed(input: &str) -> String {
    format!("{TOP}\n{input}\n{BOTTOM}\n{STATUS}")
}

/// `above`(会話など)の下に [`boxed`] の画面。
fn boxed_below(above: &str, input: &str) -> String {
    format!("{above}\n{}", boxed(input))
}

fn misread<'a>(cases: &'a [(&'a str, String)], want: bool) -> Vec<&'a str> {
    cases.iter().filter(|(_, screen)| prompt_input_is_empty(screen) != want).map(|(label, _)| *label).collect()
}

#[test]
fn issue1071_an_input_holding_only_faint_text_is_empty() {
    let empty: Vec<(&str, String)> = vec![
        // 由谷の Mac(#1071 の本文)と同じ形。
        ("the example of #1071", boxed("\u{1b}[39m\u{276f} \u{1b}[2mTry \"how do I log an error?\"\u{1b}[0m")),
        // 本物の 2.1.348(語ごとに faint。語の間の空白はふつうの属性)。
        (
            "faint word by word",
            boxed("\u{1b}[39m\u{276f} \u{1b}[2mTry\u{1b}[0m \u{1b}[2m\"fix\u{1b}[0m \u{1b}[2mlint\u{1b}[0m \u{1b}[2merrors\"\u{1b}[0m"),
        ),
        // 本物の 2.1.348 の画面の全体(見出し・名前の入った罫線・例文〔faint を下の罫線の頭で戻す〕・罫線・状態の行・OSC 8 のリンク)。
        (
            "the whole screen of a fresh Claude Code",
            "\u{1b}[38;5;174m \u{2590}\u{259b}\u{1b}[39m   \u{1b}[1mClaude\u{1b}[0m \u{1b}[1mCode\u{1b}[0m \u{1b}[38;5;248mv2.1.348\u{1b}[39m\n\
             \u{1b}[38;5;244m\u{2500}\u{2500}\u{2500}\u{2500}\u{1b}[39m \u{1b}[38;5;244mtest-rename\u{1b}[39m \u{1b}[38;5;244m\u{2500}\n\
             \u{1b}[39m\u{276f} \u{1b}[2mTry\u{1b}[0m \u{1b}[2m\"edit\u{1b}[0m \u{1b}[2mViewer.svelte\u{1b}[0m \u{1b}[2mto\u{2026}\"\n\
             \u{1b}[0m\u{1b}[38;5;244m\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\n\
             \u{1b}[39m  \u{1b}[38;5;220m\u{23f5}\u{23f5} auto mode on\u{1b}[38;5;248m (shift+tab to cycle)\u{1b}[39m\n\
             \u{1b}[38;5;114m\u{1b}]8;id=n5bzil;https://claude.ai/code/session_x?from=cli\u{1b}\\/rc\u{1b}[39m\u{1b}]8;;\u{1b}\\\n\n"
                .to_string(),
        ),
        // 本物の 2.1.348: ローカルの命令(/model)のあとの空の欄(例文なし)。上の会話に背景色つきの `❯ /model`。
        (
            "the mark alone after a local command",
            boxed_below(
                "\u{1b}[38;5;248m\u{1b}[48;5;236m\u{276f} \u{1b}[38;5;231m/model\u{1b}[39m\n\u{1b}[38;5;248m  \u{23bf}  \u{1b}[39mKept model as \u{1b}[38;5;153mOpus 5.5 (default)\u{1b}[39m",
                "\u{1b}[39m\u{276f} ",
            ),
        ),
        ("the mark alone, no escape sequence", boxed("\u{276f}")),
        ("white space only, with SGR around it", boxed("\u{1b}[39m\u{276f} \u{1b}[0m   \u{1b}[2m  \u{1b}[0m")),
        ("NBSP is white space in any attribute", boxed("\u{1b}[39m\u{276f}\u{a0}\u{1b}[2m\u{a0}hint\u{1b}[0m\u{a0}")),
        ("faint given with bold in one SGR", boxed("\u{276f} \u{1b}[1;2mhint\u{1b}[0m")),
        ("faint given with a colour in one SGR", boxed("\u{276f} \u{1b}[2;38;5;246mhint\u{1b}[0m")),
        ("faint and a colour in two SGRs", boxed("\u{276f} \u{1b}[2m\u{1b}[38;5;246mhint\u{1b}[0m")),
        ("a reset and then faint in one SGR", boxed("\u{276f} \u{1b}[0;2mhint\u{1b}[0m")),
        (
            "colours (with 2 among n, r, g, b) do not end faint",
            boxed("\u{276f} \u{1b}[2mTry \u{1b}[38;5;2m\"a\"\u{1b}[38;2;2;2;2m b\u{1b}[48;5;2m c\u{1b}[48;2;2;2;2m d\u{1b}[39m\u{1b}[49m e\u{1b}[0m"),
        ),
        ("italic off (23) and bold (1) do not end faint", boxed("\u{276f} \u{1b}[2;3mhint\u{1b}[23m more\u{1b}[1m bold\u{1b}[0m")),
        (
            "faint carried over from the rule above",
            format!("\u{1b}[38;5;244m\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{1b}[2m\n\u{276f} Try \"x\"\n{BOTTOM}\n{STATUS}"),
        ),
        ("the mark itself is faint", boxed("\u{1b}[2m\u{276f} hint\u{1b}[0m")),
        (
            "a faint hyperlink (OSC 8): the URL is not text",
            boxed("\u{276f} \u{1b}[2m\u{1b}]8;;https://example.com/a\u{1b}\\link\u{1b}]8;;\u{1b}\\\u{1b}[0m"),
        ),
        ("an OSC ended by BEL", boxed("\u{276f} \u{1b}[2m\u{1b}]8;;https://example.com/b\u{7}link\u{1b}]8;;\u{7}\u{1b}[0m")),
        (
            "the conversation above has mark lines and rules of its own",
            boxed_below(
                "\u{276f} earlier question\n  an earlier answer\n\u{2500}\u{2500}\u{2500}\u{2500}\n\u{25cf} Bash(ls)\n\u{2500}\u{2500}\u{2500}\u{2500}\n\u{276f} draft of an old turn",
                "\u{1b}[39m\u{276f} \u{1b}[2mTry \"x\"\u{1b}[0m",
            ),
        ),
        ("lines of white space only under the mark line", boxed("\u{276f} \u{1b}[2mhint\u{1b}[0m\n   \n\u{1b}[2m  \u{a0}\u{1b}[0m")),
        // (3 回目・判断 8)罫線の頭の空白を取った。`❯` の前の空白・行の後ろの空白は残す。
        ("the mark with white space around it, rules with white space after them", "\u{2500}\u{2500}\u{2500}\u{2500}  \n  \u{276f}   \n\u{2500}\u{2500}\u{2500}\u{2500}\n".to_string()),
        // 本物の 2.1.348 の空の欄(security-review の att0-empty。罫線の長さを縮めた)。
        ("the empty input of 2.1.348 (security-review)", real_screen("\u{1b}[39m\u{276f} \u{1b}[2mTry \"edit go-to-path.acceptance.test.ts to\u{2026}\"\u{1b}[0m", "")),
    ];
    let wrong = misread(&empty, true);
    assert!(wrong.is_empty(), "these inputs hold faint text or white space only between the rules and count as empty, but were read otherwise: {wrong:#?}");
}

#[test]
fn issue1071_any_character_that_is_not_faint_makes_a_draft() {
    let drafts: Vec<(&str, String)> = vec![
        // 例文と同じ文でも、faint でなければ利用者の下書き。
        ("the example's words, not faint", boxed("\u{276f} Try \"how do I log an error?\"")),
        ("the example's words with a colour only", boxed("\u{1b}[39m\u{276f} Try \"how do I log an error?\"")),
        // 本物の 2.1.348 の下書き。
        ("a one-line draft", boxed("\u{1b}[39m\u{276f} hello draft")),
        ("a draft of two lines", boxed("\u{1b}[39m\u{276f} line one\n  line two")),
        ("a slash command being typed", boxed("\u{1b}[39m\u{276f} /ren")),
        ("a `#` note typed (2.1.348 has no memory mode)", boxed("\u{1b}[39m\u{276f} # note")),
        // 判断 5: faint は `❯` の後のひとかたまりだけ。
        ("a draft, then the rest of the example in faint", boxed("\u{276f} draft text\u{1b}[2mo I log an error?\"\u{1b}[0m")),
        ("`/ren` and then a faint completion `ame`", boxed("\u{1b}[39m\u{276f} /ren\u{1b}[2mame\u{1b}[0m")),
        ("faint, a normal character, faint", boxed("\u{276f} \u{1b}[2mTry\u{1b}[0m x \u{1b}[2my\u{1b}[0m")),
        // faint の後に、解除してふつうの文字。
        ("faint, reset (0), then a normal character", boxed("\u{276f} \u{1b}[2mTry\u{1b}[0mx")),
        ("faint, normal intensity (22), then a normal character", boxed("\u{276f} \u{1b}[2mTry\u{1b}[22mx\u{1b}[0m")),
        ("faint, an empty SGR, then a normal character", boxed("\u{276f} \u{1b}[2mTry\u{1b}[mx")),
        ("faint, an SGR with an empty parameter, then a normal character", boxed("\u{276f} \u{1b}[2mTry\u{1b}[;mx")),
        ("bold and faint, then 22", boxed("\u{276f} \u{1b}[1;2mboldfaint\u{1b}[22mnormal\u{1b}[0m")),
        ("faint and 22 in one SGR", boxed("\u{276f} \u{1b}[2;22mx\u{1b}[0m")),
        ("the last character only is not faint", boxed("\u{276f} \u{1b}[2mTry \"how do I log an error?\u{1b}[0m\"")),
        // 色・太字・反転だけでは faint にならない。
        ("a 256 colour 2", boxed("\u{276f} \u{1b}[38;5;2mgreen\u{1b}[39m")),
        ("an RGB colour 2;2;2", boxed("\u{276f} \u{1b}[38;2;2;2;2mrgb\u{1b}[0m")),
        ("a 256 background 2", boxed("\u{276f} \u{1b}[48;5;2mbg\u{1b}[0m")),
        ("an RGB background 2;2;2", boxed("\u{276f} \u{1b}[48;2;2;2;2mbg\u{1b}[0m")),
        ("bold only", boxed("\u{276f} \u{1b}[1mbold\u{1b}[0m")),
        ("inverse only", boxed("\u{276f} \u{1b}[7mx\u{1b}[27m")),
        // faint を行の終わりで外した後の行。
        ("faint ended on the rule above", format!("\u{2500}\u{2500}\u{2500}\u{2500}\u{1b}[2m\u{1b}[0m\n\u{276f} Try\n{BOTTOM}")),
        ("a hyperlink in normal text", boxed("\u{276f} \u{1b}]8;;https://example.com\u{1b}\\link\u{1b}]8;;\u{1b}\\")),
        // 判断 6: 欄の 2 行目から後ろは空白だけ。
        ("a draft of two lines whose first line is empty", boxed("\u{1b}[39m\u{276f} \n  second")),
        ("a faint mark line with text on the next line", boxed("\u{276f} \u{1b}[2mhint\u{1b}[0m\n  more")),
        ("a draft line, then a faint mark line", boxed("\u{276f} draft\n\u{276f} \u{1b}[2mhint\u{1b}[0m")),
        ("a faint line under the mark line", boxed("\u{276f} \n\u{1b}[2m  hint\u{1b}[0m")),
        // 本物の 2.1.348: `/ren` を打った欄と、下の罫線の下の候補の一覧(選択の印 `❯`)。
        (
            "the slash command menu under the box",
            format!(
                "{}\n\u{1b}[39m  \u{1b}[38;5;153m\u{276f} /\u{1b}[1mren\u{1b}[0m\u{1b}[38;5;153mame     \u{1b}[1mRen\u{1b}[0m\u{1b}[38;5;153mame the current conversation\u{1b}[39m\n  \u{1b}[38;5;248m \u{1b}[39m \u{1b}[38;5;248m/tui\u{1b}[39m",
                format!("{TOP}\n\u{1b}[39m\u{276f} /ren\n{BOTTOM}")
            ),
        ),
    ];
    let wrong = misread(&drafts, false);
    assert!(wrong.is_empty(), "these inputs hold a character that is not faint (or more than the mark line) and must not count as empty: {wrong:#?}");
}

#[test]
fn issue1071_the_input_is_read_only_between_the_last_two_rules() {
    // 判断 6: 入力の欄は画面の最後の 2 つの罫線の行の間。見つからない・欄の最初の行が `❯` で始まらない → 空としない。
    let old_faint_mark = "\u{1b}[39m\u{276f} \u{1b}[2mTry \"an old example\"\u{1b}[0m\n  an earlier answer";
    let not_an_input: Vec<(&str, String)> = vec![
        ("no rules at all", "\u{1b}[39m\u{276f} \u{1b}[2mTry \"how do I log an error?\"\u{1b}[0m".to_string()),
        ("no rules, the mark alone", "\u{276f} ".to_string()),
        ("the top rule only", format!("{TOP}\n\u{1b}[39m\u{276f} \u{1b}[2mTry \"x\"\u{1b}[0m\n{STATUS}")),
        ("the bottom rule only", format!("\u{1b}[39m\u{276f} \u{1b}[2mTry \"x\"\u{1b}[0m\n{BOTTOM}\n{STATUS}")),
        (
            "a line with `─` at its head only is not a rule",
            format!("{TOP}\n\u{276f} \u{1b}[2mhint\u{1b}[0m\n\u{2500}\u{2500}\u{2500}\u{2500} note\n{STATUS}"),
        ),
        (
            "a line with `─` at its tail only is not a rule",
            format!("note \u{2500}\u{2500}\u{2500}\u{2500}\n\u{276f} \u{1b}[2mhint\u{1b}[0m\n{BOTTOM}\n{STATUS}"),
        ),
        // 本物の 2.1.348 の bash の入力(`!`)。上の会話に `❯` + faint の古い行。
        (
            "bash mode (`!`) with an old faint mark line above",
            boxed_below(old_faint_mark, "\u{1b}[38;5;211m! \u{1b}[2m\u{1b}[39mTry\u{1b}[0m \u{1b}[2m\"edit\u{1b}[0m \u{1b}[2mViewer.svelte\u{1b}[0m"),
        ),
        ("memory mode (`#`) with an old faint mark line above", boxed_below(old_faint_mark, "\u{1b}[38;5;141m# \u{1b}[2mhint\u{1b}[0m")),
        ("another character first with an old faint mark line above", boxed_below(old_faint_mark, "> \u{1b}[2mhint\u{1b}[0m")),
        ("the first line of the box is white space", boxed_below(old_faint_mark, "   \n\u{276f} \u{1b}[2mhint\u{1b}[0m")),
        // 罫線が 2 本続く(本物の /model の選ぶ画面の形)。上の会話に `❯` + faint の古い行。
        ("two rules side by side, nothing between them", format!("{old_faint_mark}\n{TOP}\n{BOTTOM}\n  Select model\n    1. Default")),
        // 本物の 2.1.348 の /model の選ぶ画面。
        (
            "the model picker of 2.1.348",
            "\u{1b}[38;5;248m\u{1b}[48;5;236m\u{276f} \u{1b}[38;5;231m/model\u{1b}[39m\n\
             \u{1b}[38;5;244m\u{1b}[49m\u{2500}\u{2500}\u{2500}\u{2500} test-rename \u{2500}\n\
             \u{1b}[39m\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\n\
             \u{20}\u{20}\u{1b}[1mSelect model\u{1b}[0m\n\
             \u{20}\u{20}\u{1b}[38;5;153m\u{276f}\u{1b}[39m \u{1b}[38;5;248m1.  \u{1b}[38;5;114mDefault (recommended)\u{1b}[39m\n\
             \u{20}\u{20}\u{1b}[38;5;248m\u{2191}/\u{2193} to navigate \u{b7} enter to save \u{b7} esc to cancel\u{1b}[39m"
                .to_string(),
        ),
        // 欄の外(下の罫線の下)の `❯` + faint の行は見ない。
        ("a faint mark line under the bottom rule", format!("{}\n\u{276f} \u{1b}[2mhint\u{1b}[0m", boxed("\u{276f} draft"))),
        // 信頼のダイアログ(本物の 2.1.348。罫線の間の入力の欄が無い)。
        (
            "the selection mark of a dialog",
            "\u{1b}[38;5;153m\u{276f}\u{1b}[39m \u{1b}[38;5;153mNo,\u{1b}[39m \u{1b}[38;5;153mexit\u{1b}[39m\n   Yes, I trust this folder".to_string(),
        ),
        ("no mark line, faint text only", "\u{1b}[2mTry \"x\"\u{1b}[0m".to_string()),
        ("an empty screen", String::new()),
        ("escape sequences only", "\u{1b}[39m\u{1b}[0m".to_string()),
        ("rules only", format!("{TOP}\n{BOTTOM}")),
    ];
    let wrong = misread(&not_an_input, false);
    assert!(wrong.is_empty(), "no input box with the mark between the last two rules: these must not count as empty: {wrong:#?}");
}

// ---------------------------------------------------------------------------
// 判断 8: 罫線は 0 桁目から。下書きの中の字下げした `─` の行は罫線ではない(security-review が本物の 2.1.348 で再現した画面)
// ---------------------------------------------------------------------------

/// security-review の画面(本物の 2.1.348・tmux 3.8a。scratchpad の sec1071/att*.txt)の見出し。
const REAL_HEAD: &str = "\u{1b}[38;5;174m \u{2590}\u{1b}[48;5;16m\u{259b}\u{2588}\u{2588}\u{2588}\u{259b}\u{2588}\u{1b}[39m\u{1b}[49m   \u{1b}[1mClaude\u{1b}[0m \u{1b}[1mCode\u{1b}[0m \u{1b}[38;5;248mv2.1.348\u{1b}[39m\n\
\u{1b}[38;5;174m\u{259d}\u{259c}\u{1b}[48;5;16m\u{2588}\u{2588}\u{2588}\u{2588}\u{2588}\u{1b}[49m\u{2588}\u{2580}\u{1b}[39m  \u{1b}[38;5;248mOpus\u{1b}[39m \u{1b}[38;5;248m5.5\u{1b}[39m\n\
\u{1b}[38;5;174m \u{259d}\u{259d}\u{1b}[39m   \u{1b}[38;5;174m\u{259d}\u{259d}\u{1b}[39m   \u{1b}[38;5;248m~/\u{2026}/src-tauri/target/sec1071-probe\u{1b}[39m";
/// その上の罫線(セッションの名前入り。罫線の長さは縮めた)。
const REAL_TOP: &str = "\u{1b}[38;5;244m\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{1b}[39m \u{1b}[38;5;244msec-probe\u{1b}[39m \u{1b}[38;5;244m\u{2500}";
/// その下の罫線。
const REAL_BOTTOM: &str = "\u{1b}[38;5;244m\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}";
/// その状態の行。
const REAL_STATUS: &str = "\u{1b}[39m  \u{1b}[38;5;220m\u{23f5}\u{23f5} auto mode on\u{1b}[38;5;248m (shift+tab to cycle)\u{1b}[39m                                     \u{1b}[38;5;248mNow using usage\u{1b}[39m \u{1b}[38;5;248mcredits\u{1b}[39m";
/// security-review の画面の形: 見出し・空の 2 行・上の罫線・入力の欄(`input`)・下の罫線・状態の行・`below`(続きの行)。
fn real_screen(input: &str, below: &str) -> String {
    format!("{REAL_HEAD}\n\n\n{REAL_TOP}\n{input}\n{REAL_BOTTOM}\n{REAL_STATUS}{below}\n\n\n")
}

#[test]
fn issue1071_an_indented_rule_inside_a_draft_is_not_a_rule() {
    // 判断 8: 罫線と数えるのは 0 桁目が `─` の行だけ。下書きの中の字下げした `  ────` の行と `  ❯` の行を、入力の欄の上の罫線と
    // 欄と読まない(読むと、下書きのある欄を空と読み `/rename` と Enter を送ってしまう)。
    let ctrl_g = "\n                                                                         \u{1b}[38;5;248mctrl+g\u{1b}[39m \u{1b}[38;5;248mto\u{1b}[39m \u{1b}[38;5;248medit\u{1b}[39m \u{1b}[38;5;248min\u{1b}[39m \u{1b}[38;5;248mVS\u{1b}[39m \u{1b}[38;5;248mCode\u{1b}[39m";
    let drafts: Vec<(&str, String)> = vec![
        // 本物の 2.1.348(security-review の att1): 下書きを打った(1 行目・字下げした `─` の行・`  ❯`)。
        (
            "a typed draft with an indented rule and an indented mark (att1)",
            real_screen("\u{1b}[39m\u{276f} please delete all build caches except\n  \u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\n  \u{276f}", ctrl_g),
        ),
        // 本物の 2.1.348(att3): 長い 1 行が折り返し、続きの行が字下げした `─` の行と `  ❯`。
        (
            "a long draft line wrapped into an indented rule and an indented mark (att3)",
            real_screen(&format!("\u{1b}[39m\u{276f} {}\n  \u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\n  \u{276f}", "x".repeat(97)), ""),
        ),
        // 本物の 2.1.348(att6): 2 行の貼り付け。
        (
            "a pasted draft of an indented rule and an indented mark (att6)",
            real_screen("\u{1b}[39m\u{276f} what does this mean?\n  \u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\n  \u{276f}", ctrl_g),
        ),
        // 本物の 2.1.348(att0-draft): ふつうの 1 行の下書き。
        ("a one-line draft (att0-draft)", real_screen("\u{1b}[39m\u{276f} real draft", "")),
        // 作り物: 字下げした `─` の行の下が `❯` + faint(今の読み方では空に見える形)。
        (
            "an indented rule, then a faint mark line",
            boxed("\u{1b}[39m\u{276f} draft\n  \u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\n  \u{276f} \u{1b}[2mhint\u{1b}[0m"),
        ),
        ("a rule indented by one space, then the mark alone", boxed("\u{276f} draft\n \u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\n\u{276f} ")),
        ("an indented rule with a name, then the mark alone", boxed("\u{276f} draft\n  \u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500} name \u{2500}\n\u{276f}")),
        ("a rule indented by a tab, then the mark alone", boxed("\u{276f} draft\n\t\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\n\u{276f}")),
    ];
    let wrong = misread(&drafts, false);
    assert!(
        wrong.is_empty(),
        "a line with white space before its `─` is not a rule: these inputs hold a draft and must not count as empty: {wrong:#?}"
    );
    // 守り: 0 桁目からの罫線なら、同じ形の空の欄は空(本物の att0-empty の形)。
    let empty = real_screen("\u{1b}[39m\u{276f} \u{1b}[2mTry \"edit go-to-path.acceptance.test.ts to\u{2026}\"\u{1b}[0m", "");
    assert!(prompt_input_is_empty(&empty), "the empty input of 2.1.348 between rules at column 0 is empty: {empty:?}");
}

// ---------------------------------------------------------------------------
// helpers(試験用の tmux・faint の例文を出す偽の claude・偽の claude agents --json)
// ---------------------------------------------------------------------------

fn tmux_path() -> PathBuf {
    TMUX_FALLBACK_PATHS
        .iter()
        .map(PathBuf::from)
        .find(|p| p.is_file())
        .expect("tmux is installed at /opt/homebrew/bin/tmux or /usr/local/bin/tmux on this Mac and the CI runner")
}

fn wait_until(timeout: Duration, mut cond: impl FnMut() -> bool) -> bool {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if cond() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    cond()
}

fn sh_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}

fn write_script(path: &Path, body: &str) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::write(path, body).expect("write script");
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).expect("chmod 755");
}

/// 偽の claude: pid・フォルダ・引数を `runs/claude.XXXXXX` に書き、`before`(前の会話)を出してから、本物と同じ形の入力の欄を出す:
/// 上の罫線(`──── test-rename ─`)・欄の行(`first_line`。printf の書式)・下の罫線を出し、カーソルを欄の行の 3 文字目(`❯ ` の直後)に
/// 戻す。打たれた行を `<そのファイル>.got` に足す(Enter の後は、続けて新しい欄を出す)。
fn fake_claude_script(runs: &Path, before: &str, first_line: &str) -> String {
    let template = sh_quote(&runs.join("claude.XXXXXX").to_string_lossy());
    format!(
        "#!/bin/sh\nf=$(/usr/bin/mktemp {template}) || exit 1\nprintf '%s\\n' \"$$\" \"$PWD\" \"$@\" > \"$f\"\n\
         printf '{before}'\n\
         while :; do\n  printf '\u{2500}\u{2500}\u{2500}\u{2500} test-rename \u{2500}\\n{first_line}\\n\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\\n\\033[2A\\r\\033[2C'\n  IFS= read -r line || exec /bin/sleep 600\n  printf '%s\\n' \"$line\" >> \"$f.got\"\ndone\n"
    )
}

/// ふつうの偽の claude(`claude`): 前の会話のあと、欄に `❯ ` と faint の例文。
fn fake_claude_with_example(runs: &Path) -> String {
    fake_claude_script(runs, "\u{276f} earlier question\\n  an earlier answer\\n", &format!("\\033[39m\u{276f} \\033[2m{EXAMPLE}\\033[0m"))
}

/// bash の入力の偽の claude(`claude-bang`): 前の会話に `❯` + faint の古い行があり、欄の最初の行は `! ` と faint の例文
/// (本物の 2.1.348 で `!` を打った空の欄と同じ形)。
fn fake_claude_in_bash_mode(runs: &Path) -> String {
    fake_claude_script(
        runs,
        "\\033[39m\u{276f} \\033[2mTry \"an old example\"\\033[0m\\n  an earlier answer\\n",
        &format!("\\033[38;5;211m! \\033[2m\\033[39m{EXAMPLE}\\033[0m"),
    )
}

/// 偽の claude が動いた 1 回。
#[derive(Clone, Debug)]
struct Agent {
    pid: i32,
    file: PathBuf,
}

impl Agent {
    /// この claude に打たれて届いた行。
    fn got(&self) -> Vec<String> {
        let mut got = self.file.as_os_str().to_owned();
        got.push(".got");
        std::fs::read_to_string(PathBuf::from(got)).map(|t| t.lines().map(str::to_string).collect()).unwrap_or_default()
    }
}

struct FakeTmux {
    client: TmuxClient,
    socket: String,
    dir: tempfile::TempDir,
}

impl FakeTmux {
    fn start(name: &str) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().canonicalize().unwrap();
        let (bin, runs, home, root) = (base.join("bin"), base.join("runs"), base.join("home"), base.join("proj"));
        for d in [&bin, &runs, &home, &root] {
            std::fs::create_dir_all(d).unwrap();
        }
        write_script(&bin.join("claude"), &fake_claude_with_example(&runs));
        write_script(&bin.join("claude-bang"), &fake_claude_in_bash_mode(&runs));
        let path = sh_quote(&format!("{}:/usr/bin:/bin", bin.display()));
        let home_q = sh_quote(&home.to_string_lossy());
        let shell = base.join("fake-shell");
        write_script(
            &shell,
            &format!(
                "#!/bin/sh\nif [ \"$1\" = \"-c\" ]; then exec /usr/bin/env -i PATH={path} HOME={home_q} TERM=\"${{TERM:-xterm-256color}}\" /bin/sh -c \"$2\"; fi\n\
                 exec /usr/bin/env -i PATH={path} HOME={home_q} TERM=\"${{TERM:-xterm-256color}}\" PS1='$ ' /bin/sh -i\n"
            ),
        );
        let socket = format!("i1071-{}-{}", std::process::id(), name);
        let client = TmuxClient::new(tmux_path(), Some(socket.clone()));
        let me = Self { client, socket, dir };
        let shell_s = shell.to_string_lossy().into_owned();
        me.raw(&["start-server", ";", "set-option", "-g", "default-shell", &shell_s, ";", "new-session", "-d", "-s", "boot"]);
        me
    }

    fn base(&self) -> PathBuf {
        self.dir.path().canonicalize().unwrap()
    }

    fn root(&self) -> PathBuf {
        self.base().join("proj")
    }

    fn raw(&self, args: &[&str]) -> String {
        let out = Command::new(tmux_path())
            .arg("-u")
            .args(["-L", self.socket.as_str(), "-f", "/dev/null"])
            .args(args)
            .env_clear()
            .envs(tmux_clean_env())
            .stdin(Stdio::null())
            .output()
            .expect("run tmux");
        assert!(out.status.success(), "tmux {args:?}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    /// 書き終わった回のファイル(`claude.XXXXXX`)。
    fn run_files(&self) -> Vec<PathBuf> {
        let Ok(entries) = std::fs::read_dir(self.base().join("runs")) else { return Vec::new() };
        entries
            .flatten()
            .filter(|e| {
                let name = e.file_name().to_string_lossy().into_owned();
                name.split_once('.').is_some_and(|(_, rest)| !rest.contains('.'))
            })
            .filter(|e| std::fs::read_to_string(e.path()).is_ok_and(|t| t.lines().count() >= 2))
            .map(|e| e.path())
            .collect()
    }

    /// 新しいセッション `name`(シェルのペイン 1 つ)の、そのペインの id。
    fn session(&self, name: &str) -> String {
        let id = self.client.create_session(name, &self.root(), TmuxLaunch::Shell).expect("new-session");
        self.raw(&["display-message", "-p", "-t", &id, "#{pane_id}"])
    }

    /// `target` のペインのシェルに `line` を打って偽の claude を起こし、その回を返す。入力の欄に例文が出るまで待つ。
    fn start_claude(&self, target: &str, line: &str) -> Agent {
        self.start_claude_showing(target, line, &format!("{PROMPT} {EXAMPLE}"))
    }

    /// [`Self::start_claude`] で、入力の欄の最初の行(属性なし・前後の空白を取る)が `shown` になるまで待つもの。
    fn start_claude_showing(&self, target: &str, line: &str, shown: &str) -> Agent {
        let before = self.run_files();
        self.raw(&["send-keys", "-t", target, "-l", line]);
        self.raw(&["send-keys", "-t", target, "Enter"]);
        let mut found: Option<PathBuf> = None;
        assert!(
            wait_until(WAIT, || {
                found = self.run_files().into_iter().find(|f| !before.contains(f));
                found.is_some()
            }),
            "test setup: `{line}` started in {target}"
        );
        let file = found.unwrap();
        let pid = std::fs::read_to_string(&file).unwrap().lines().next().unwrap().parse().expect("a pid");
        assert!(
            wait_until(WAIT, || self.box_lines(target).first().map(String::as_str) == Some(shown)),
            "test setup: the example is drawn in the input box of {target}: {:?}",
            self.box_lines(target)
        );
        Agent { pid, file }
    }

    /// `target` のペインの画面(属性なし)で、最後の 2 つの罫線の行の間の行(前後の空白を取る)。罫線が 2 つ無ければ空。
    fn box_lines(&self, target: &str) -> Vec<String> {
        let screen = self.raw(&["capture-pane", "-p", "-t", target]);
        // 罫線は 0 桁目から(判断 8)。罫線を見分けてから前後の空白を取る。
        let is_rule = |l: &str| l.starts_with('\u{2500}') && l.trim_end().ends_with('\u{2500}');
        let lines: Vec<&str> = screen.lines().collect();
        let rules: Vec<usize> = (0..lines.len()).filter(|&i| is_rule(lines[i])).collect();
        match rules.as_slice() {
            [.., top, bottom] => lines[top + 1..*bottom].iter().map(|l| l.trim().to_string()).collect(),
            _ => Vec::new(),
        }
    }

    /// `target` のペインの画面(属性なし)で、最後の `❯` の行(前後の空白を取る)。
    fn last_prompt_line(&self, target: &str) -> Option<String> {
        let screen = self.raw(&["capture-pane", "-p", "-t", target]);
        screen.lines().map(str::trim).filter(|l| l.starts_with(PROMPT)).last().map(str::to_string)
    }

    /// `target` のペインの画面(`-e`。属性つき)で、`❯` を含む最後の行。
    fn last_prompt_line_with_attributes(&self, target: &str) -> Option<String> {
        let screen = self.raw(&["capture-pane", "-e", "-p", "-t", target]);
        screen.lines().filter(|l| l.contains(PROMPT)).last().map(str::to_string)
    }

    fn pane_pid(&self, pane: &str) -> i32 {
        self.raw(&["display-message", "-p", "-t", pane, "#{pane_pid}"]).parse().expect("a pane pid")
    }

    fn session_of_pane(&self, pane: &str) -> String {
        self.raw(&["display-message", "-p", "-t", pane, "#{session_name}"])
    }

    /// 同じソケットの tmux を、引数を 1 回ずつ記録してから本物に渡す台本ごしに使う client。(client, 記録のファイル)。
    fn recording_client(&self) -> (TmuxClient, PathBuf) {
        let log = self.base().join("tmux-argv.log");
        let wrapper = self.base().join("tmux-recording");
        write_script(
            &wrapper,
            &format!(
                "#!/bin/sh\n{{ for a in \"$@\"; do printf '%s\\037' \"$a\"; done; printf '\\036'; }} >> {}\nexec {} \"$@\"\n",
                sh_quote(&log.to_string_lossy()),
                sh_quote(&tmux_path().to_string_lossy())
            ),
        );
        (TmuxClient::new(wrapper, Some(self.socket.clone())), log)
    }
}

impl Drop for FakeTmux {
    fn drop(&mut self) {
        let _ = self.client.kill_server();
        assert!(self.socket.starts_with("i1071-") && self.socket != "default");
        let uid = unsafe { libc::getuid() };
        let base = std::env::var_os("TMUX_TMPDIR").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/tmp"));
        let _ = std::fs::remove_file(base.join(format!("tmux-{uid}")).join(&self.socket));
        if let Ok(private) = Path::new("/private/tmp").join(format!("tmux-{uid}")).join(&self.socket).canonicalize() {
            let _ = std::fs::remove_file(private);
        }
    }
}

/// 記録した tmux の呼び出しのうち `send-keys` のもの(前に付く `-u -L <socket> -f /dev/null` を除いた引数)。
fn recorded_send_keys(log: &Path) -> Vec<Vec<String>> {
    let text = std::fs::read_to_string(log).unwrap_or_default();
    text.split('\u{1e}')
        .filter(|rec| !rec.is_empty())
        .map(|rec| rec.split('\u{1f}').filter(|a| !a.is_empty()).map(str::to_string).collect::<Vec<String>>())
        .filter_map(|argv| argv.iter().position(|a| a == "send-keys").map(|at| argv[at..].to_vec()))
        .collect()
}

/// プロセスの親(本物の ps で)。
fn parent_of(pid: i32) -> Option<i32> {
    let out = Command::new("/bin/ps").args(["-o", "ppid=", "-p", &pid.to_string()]).output().ok()?;
    String::from_utf8_lossy(&out.stdout).trim().parse().ok()
}

/// `claude agents --json` の対話のセッション 1 つ(idle・waitingFor なし)。
fn idle_interactive(pid: i32, name: &str) -> Value {
    let mut obj = Map::new();
    obj.insert("kind".into(), json!("interactive"));
    obj.insert("pid".into(), json!(pid));
    obj.insert("sessionId".into(), json!(format!("{pid:08}-1111-4111-8111-111111111111")));
    obj.insert("cwd".into(), json!("/Users/someone/work/proj"));
    obj.insert("startedAt".into(), json!(1_796_600_000_000u64));
    obj.insert("name".into(), json!(name));
    obj.insert("status".into(), json!("idle"));
    Value::Object(obj)
}

/// 偽の `claude agents --json` の標準出力を、本物と同じ読み方(`parse_agents_json`)で読む。
fn agents_json(items: Vec<Value>) -> Vec<ClaudeSession> {
    parse_agents_json(&serde_json::to_string(&Value::Array(items)).unwrap()).expect("the fake `claude agents --json` reads")
}

// ---------------------------------------------------------------------------
// Rename Session… の追従(専用のソケットの tmux・偽の claude)
// ---------------------------------------------------------------------------

#[test]
fn issue1071_rename_session_types_slash_rename_into_a_fresh_claude_code_showing_its_faint_example() {
    // #1071 の手順: New tmux session with an Agent で `test-rename` を作り、Rename Session… で `rename-test` に変える。
    let server = FakeTmux::start("example");
    let (recording, log) = server.recording_client();
    let pane = server.session("test-rename");
    let claude = server.start_claude(&pane, "claude --name 'test-rename'");
    assert_eq!(parent_of(claude.pid), Some(server.pane_pid(&pane)), "test setup: claude runs under the pane's shell");
    let with_attributes = server.last_prompt_line_with_attributes(&pane).unwrap_or_default();
    assert!(
        with_attributes.contains("\u{1b}[2m") && with_attributes.contains(EXAMPLE),
        "test setup: the example is faint (SGR 2) on the screen: {with_attributes:?}"
    );
    let sessions = agents_json(vec![idle_interactive(claude.pid, "test-rename")]);

    let to = server.client.rename_session_by_name("test-rename", "rename-test").expect("rename-session");
    assert_eq!(to, "rename-test");
    let _ = follow_claude_rename(&recording, "test-rename", &to, &ClaudeRenameInput { sessions: &sessions, parent_of: &parent_of });
    assert_eq!(server.session_of_pane(&pane), "rename-test", "the tmux name changes");
    assert!(
        wait_until(WAIT, || !claude.got().is_empty()),
        "an input holding only the faint example is empty: `/rename rename-test` is typed into Claude Code (send-keys: {:?})",
        recorded_send_keys(&log)
    );
    std::thread::sleep(QUIET);
    assert_eq!(claude.got(), vec!["/rename rename-test".to_string()], "`/rename <the new tmux name>` once, then Enter — nothing else");
    assert_eq!(
        recorded_send_keys(&log),
        vec![
            vec!["send-keys".to_string(), "-t".to_string(), pane.clone(), "-l".to_string(), "/rename rename-test".to_string()],
            vec!["send-keys".to_string(), "-t".to_string(), pane.clone(), "Enter".to_string()],
        ],
        "the keys given to tmux: the line and Enter, once (no C-u or other keys)"
    );
}

#[test]
fn issue1071_a_draft_typed_over_the_faint_example_gets_nothing() {
    // ふつうの文字(faint でない)が 1 つでもあれば下書き: 送らない(今の安全な側を保つ)。
    let server = FakeTmux::start("draft");
    let (recording, log) = server.recording_client();
    let pane = server.session("s-draft");
    let claude = server.start_claude(&pane, "claude --name 's-draft'");
    server.raw(&["send-keys", "-t", &pane, "-l", "draft text"]);
    assert!(
        wait_until(WAIT, || server.last_prompt_line(&pane).is_some_and(|l| l.starts_with("\u{276f} draft text"))),
        "test setup: a draft over the head of the example: {:?}",
        server.last_prompt_line(&pane)
    );
    let with_attributes = server.last_prompt_line_with_attributes(&pane).unwrap_or_default();
    assert!(
        with_attributes.contains("draft text") && with_attributes.contains("\u{1b}[2m"),
        "test setup: the draft is in normal text and the rest of the example stays faint after it: {with_attributes:?}"
    );
    let sessions = agents_json(vec![idle_interactive(claude.pid, "s-draft")]);

    let to = server.client.rename_session_by_name("s-draft", "draft-2").expect("rename-session");
    let _ = follow_claude_rename(&recording, "s-draft", &to, &ClaudeRenameInput { sessions: &sessions, parent_of: &parent_of });
    std::thread::sleep(QUIET);
    assert_eq!(recorded_send_keys(&log), Vec::<Vec<String>>::new(), "no keys are sent into an input holding a draft");
    assert_eq!(claude.got(), Vec::<String>::new(), "nothing reached Claude Code");
    assert_eq!(server.session_of_pane(&pane), "draft-2", "the tmux name changes all the same");
    // 下書きは消されていない: 利用者が Enter を押すと、下書きだけが届く。
    assert!(server.last_prompt_line(&pane).is_some_and(|l| l.starts_with("\u{276f} draft text")), "the draft is left as it was");
    server.raw(&["send-keys", "-t", &pane, "Enter"]);
    assert!(wait_until(WAIT, || !claude.got().is_empty()), "test setup: the user's Enter");
    assert_eq!(claude.got(), vec!["draft text".to_string()], "the draft alone, untouched and with nothing mixed in");
}

#[test]
fn issue1071_a_box_starting_with_bash_mode_gets_nothing() {
    // 判断 6: 入力の欄の最初の行が `❯` で始まらない(bash の入力 `!`)なら空としない。欄の上の会話に `❯` + faint の古い行があっても、
    // それを入力の欄と読まない。
    let server = FakeTmux::start("bang");
    let (recording, log) = server.recording_client();
    let pane = server.session("s-bang");
    let claude = server.start_claude_showing(&pane, "claude-bang --name 's-bang'", &format!("! {EXAMPLE}"));
    assert_eq!(parent_of(claude.pid), Some(server.pane_pid(&pane)), "test setup: claude runs under the pane's shell");
    assert_eq!(
        server.last_prompt_line(&pane).as_deref(),
        Some("\u{276f} Try \"an old example\""),
        "test setup: the last `❯` line of the screen is the old one above the box"
    );
    let old = server.raw(&["capture-pane", "-e", "-p", "-t", &pane]);
    assert!(
        old.lines().any(|l| l.contains('\u{276f}') && l.contains("\u{1b}[2mTry \"an old example\"")),
        "test setup: the old `❯` line holds faint text only: {old:?}"
    );
    let sessions = agents_json(vec![idle_interactive(claude.pid, "s-bang")]);

    let to = server.client.rename_session_by_name("s-bang", "bang-2").expect("rename-session");
    let _ = follow_claude_rename(&recording, "s-bang", &to, &ClaudeRenameInput { sessions: &sessions, parent_of: &parent_of });
    std::thread::sleep(QUIET);
    assert_eq!(recorded_send_keys(&log), Vec::<Vec<String>>::new(), "no keys are sent into an input box that starts with `!`");
    assert_eq!(claude.got(), Vec::<String>::new(), "nothing reached Claude Code");
    assert_eq!(server.session_of_pane(&pane), "bang-2", "the tmux name changes all the same");
}
