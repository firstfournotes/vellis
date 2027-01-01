/**
 * Issue #1048: 名前(root のフォルダ名・ssh のホスト)を画面に出す前に、制御文字・向きを変える文字・見えない文字を落とす。
 *
 * Rust の `agents::table::sanitize_untrusted_text`(src-tauri/src/agents/table.rs)の双子。範囲は table.rs の
 * `is_direction_mark`・`is_invisible_mark`・`is_joiner`・`is_emoji_for_joiner`・`is_joining_script` と同じにする。
 * どちらかを直すときは、もう一方も直す(両方を同じ fixture `src-tauri/tests/fixtures/issue1048/`・`issue1222/` で確かめている)。
 *
 * 表示にだけ使う。照合と開くパス(windowState.root など)は生のまま。
 */

type Range = readonly [number, number];

const inRanges = (ranges: readonly Range[], cp: number) => ranges.some(([lo, hi]) => lo <= cp && cp <= hi);

/** 制御文字(Unicode の Cc。Rust の `char::is_control`)。 */
const isControl = (cp: number) => cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f);

/** 向きを変える文字(table.rs の is_direction_mark)。 */
const DIRECTION_MARKS: readonly Range[] = [
	[0x061c, 0x061c],
	[0x200e, 0x200f],
	[0x202a, 0x202e],
	[0x2066, 0x2069]
];

/**
 * 見えない文字(table.rs の is_invisible_mark): ZWSP・BOM・ソフトハイフン・行と段落の区切り・word joiner と、続く見えない演算子
 * (U+2061〜U+2064)・モンゴル語の母音の区切り(U+180E)・タグ文字の全部(U+E0000〜U+E007F。地域の旗は黒い旗になる。Issue #1222)。
 */
const INVISIBLE_MARKS: readonly Range[] = [
	[0x200b, 0x200b],
	[0xfeff, 0xfeff],
	[0x00ad, 0x00ad],
	[0x2028, 0x2029],
	[0x2060, 0x2064],
	[0x180e, 0x180e],
	[0xe0000, 0xe007f]
];

/** ZWNJ(U+200C)と ZWJ(U+200D)(table.rs の is_joiner)。 */
const isJoiner = (cp: number) => cp === 0x200c || cp === 0x200d;

/** ZWJ の並びがつなぐ絵文字と記号(U+FE0F を含む。table.rs の is_emoji_for_joiner)。 */
const EMOJI_FOR_JOINER: readonly Range[] = [
	[0x1f000, 0x1faff],
	[0x2600, 0x27bf],
	[0x2300, 0x23ff],
	[0x2b00, 0x2bff],
	[0xfe0f, 0xfe0f],
	[0x00a9, 0x00a9],
	[0x00ae, 0x00ae],
	[0x203c, 0x203c],
	[0x2049, 0x2049],
	[0x2122, 0x2122],
	[0x2139, 0x2139],
	[0x2194, 0x2199],
	[0x21a9, 0x21aa],
	[0x3030, 0x3030],
	[0x303d, 0x303d],
	[0x3297, 0x3297],
	[0x3299, 0x3299]
];

/** joiner を使う文字体系(table.rs の is_joining_script): アラビア・シリア・NKo・マンダ・インド系・チベット・ミャンマー・クメール・モンゴル。 */
const JOINING_SCRIPTS: readonly Range[] = [
	[0x0600, 0x06ff],
	[0x0750, 0x077f],
	[0x0870, 0x08ff],
	[0xfb50, 0xfdff],
	[0xfe70, 0xfefe],
	[0x0700, 0x074f],
	[0x07c0, 0x07ff],
	[0x0840, 0x085f],
	[0x0900, 0x0dff],
	[0x0f00, 0x0fff],
	[0x1000, 0x109f],
	[0x1780, 0x17ff],
	[0x1800, 0x18af]
];

/** joiner の隣にあってよい文字(table.rs の may_be_joined)。 */
const mayBeJoined = (cp: number | undefined) =>
	cp !== undefined && (inRanges(EMOJI_FOR_JOINER, cp) || inRanges(JOINING_SCRIPTS, cp));

/**
 * 信頼できない文字(フォルダ名・ホストなど)から、制御文字・向きを変える文字・見えない文字を落とす。joiner(U+200C・U+200D)は、
 * ほかの文字を落としたあとで、すぐ前とすぐ後の文字がどちらも絵文字か joiner を使う文字体系のときだけ残す(端・連続の joiner は落ちる)。
 * 文字は符号位置で数える(サロゲートペアは 1 文字)。2 回通しても同じ答え。
 */
export function sanitizeUntrustedText(text: string): string {
	const kept: number[] = [];
	for (const ch of text) {
		const cp = ch.codePointAt(0)!;
		if (isControl(cp) || inRanges(DIRECTION_MARKS, cp) || inRanges(INVISIBLE_MARKS, cp)) continue;
		kept.push(cp);
	}
	let out = '';
	for (let i = 0; i < kept.length; i++) {
		const cp = kept[i];
		if (isJoiner(cp) && !(mayBeJoined(kept[i - 1]) && mayBeJoined(kept[i + 1]))) continue;
		out += String.fromCodePoint(cp);
	}
	return out;
}

/**
 * Issue #1080: 複数行になりうる文(tmux のエラーなど)を 1 行で見せるとき。改行・タブの並びを空白 1 つにしてから
 * sanitizeUntrustedText に通す(そのまま通すと改行が落ち、前後の語がくっつく)。名前には使わない。
 */
export function sanitizeUntrustedMessage(message: string): string {
	return sanitizeUntrustedText(message.replace(/[\r\n\t]+/g, ' '));
}
