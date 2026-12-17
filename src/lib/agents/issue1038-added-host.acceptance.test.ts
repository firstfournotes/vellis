/**
 * Issue #1038(SSH Machines のシートの Other host の欄が、日本語などの非 ASCII の文字列をホストとして受け付ける)の受け入れテスト —
 * 手元の判定 `parseAddedHost` と、足せない理由 `addedHostProblem`(unit プロジェクト)。
 * 正本= GitHub Issue #1038 と、由谷の承認(2026-12-13。Issue のコメント「#1038の１、２を承認します」)。Rust の側= `src-tauri/tests/
 * acceptance_issue1038.rs`、シート= `src/components/agents/MachinesSheet.issue1038.wiring.test.ts`。
 *
 * 決まり(承認の 1): **非 ASCII(U+0080 以上)を 1 文字でも含む文字列は、ホストとして足せない**(IDN も足せない。punycode の `xn--…` は
 * ASCII なので足せる)。`parseAddedHost` は null を返し、`addedHostProblem` が欄の下に出す理由を返す。
 *
 * ## implementer への契約(`src/lib/agents/snapshot.ts`。方法は縛らない)
 * ```ts
 * /** 足せない理由(英語・1 行・ASCII)。非 ASCII の文字が 1 つでもあるとき。 *\/
 * export const ADDED_HOST_PROBLEM_NON_ASCII = 'Use only ASCII characters (no Japanese or other non-ASCII text).';
 * /** 足せない理由(英語・1 行・ASCII)。それ以外の形の悪さ(空白・`/` `*` `?` `!`・`user@`・ポートの範囲外・255 文字超など)。 *\/
 * export const ADDED_HOST_PROBLEM_SHAPE = 'Write the host as [user@]host[:port], without spaces or wildcards.';
 * /**
 *  * Other host の欄の文字列が足せないときの理由。空・空白だけ・足せる文字列(`parseAddedHost` が null でない)なら null。
 *  * 非 ASCII の文字が 1 つでもあれば、ほかの形の悪さと重なっていても `ADDED_HOST_PROBLEM_NON_ASCII`。
 *  *\/
 * export function addedHostProblem(text: string): string | null;
 * ```
 * - `parseAddedHost(text)`: 今の決まりに「trim した後の文字列が全部 ASCII」を足す(Rust の `is_valid_host_target` と同じ決まり)。
 *   ASCII の文字の扱いは変えない(許す文字の表にしない)
 * - 文言はテストに写さない(定数を import して比べる)。テストが縛るのは、文字列であること・空でないこと・1 行の ASCII であること・
 *   2 つが違うこと・非 ASCII の理由が `ASCII` の語を、形の理由が `[user@]host[:port]` を含むこと
 * - `addedHostProblem` と `parseAddedHost` は食い違わない: 空白だけでない文字列では、理由が null ⇔ `parseAddedHost` が null でない
 *
 * ## Rust と同じ表
 * 入力と期待は `src-tauri/tests/fixtures/issue1038/host-targets.json`(Rust のテストも同じファイルを読む。片方だけ直すと、直して
 * いない側が赤)。表の文字列は前後に空白を持たない(ここは trim してから見る。Rust の 1 件の検査は trim しない)。
 *
 * ## 実装の前に赤になるテストと、今も緑の守り(直す前のコードで、このファイルを流して確かめた)
 * **赤(理由=未実装)**: describe「#1038 の 1」の全部(今の `parseAddedHost` は空白・制御文字・`/*?!` だけを弾き、`自宅`・`ｈｏｓｔ`・
 * `café`・`ユーザ@host` などをそのまま返す)と、describe「#1038 の 4」「#1038 の 5」の全部(`addedHostProblem` と 2 つの定数が無い。
 * `pnpm check` も、無い export の import で落ちる)。
 * **今も緑(守り)**: describe「#1038 の 2」(今まで通っていた ASCII の形は全部通り、弾いていた形は今も弾く)と「#1038 の 3」(表)。
 *
 * ## 判断の記録(test-writer 2026-12-13)
 * - 前後にだけ非 ASCII の空白(U+3000・U+00A0・U+FEFF)が付いた形(`'\u3000mac-mini'`)は、trim で落として足せるとするか、非 ASCII として
 *   弾くかを縛らない(JavaScript の `trim()` はこの 3 つを落とす)。縛るのは「理由と `parseAddedHost` が食い違わない」ことと、弾くなら
 *   非 ASCII の理由、足すなら `mac-mini` であること(describe「#1038 の 5」)
 * - 表のうち、非 ASCII でも今すでに null になる行がある(`\s` に入る U+00A0・U+3000・U+FEFF、C1 の制御文字、ポートが全角の数字、ほかの
 *   形の悪さと重なるもの)。1 つの一覧で確かめるので、赤の理由は残りの行(日本語・全角・アクセント付き・絵文字・U+200B など)
 * - 255 文字を超える ASCII は形の理由にした(長さは今までも弾く形の悪さの 1 つなので。文言に長さは出ない)
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { ADDED_HOST_PROBLEM_NON_ASCII, ADDED_HOST_PROBLEM_SHAPE, addedHostProblem, parseAddedHost } from './snapshot';

// ---------------------------------------------------------------------------
// 表(Rust と同じ入力)
// ---------------------------------------------------------------------------

interface Row {
	/** 欄に入れる文字列(前後に空白なし)。 */
	text: string;
	/** ホストとして足せるか。 */
	ok: boolean;
	/** 何の形か(失敗の文に出す)。 */
	what: string;
}

const here = fileURLToPath(new URL('.', import.meta.url));
const TABLE_REL = '../../../src-tauri/tests/fixtures/issue1038/host-targets.json';
const table: { rows: Row[] } = JSON.parse(readFileSync(join(here, TABLE_REL), 'utf8'));
const rows = table.rows;

const isAscii = (text: string) => [...text].every((c) => (c.codePointAt(0) ?? 0) < 0x80);
const describeRow = (row: Row) => `${JSON.stringify(row.text)} (${row.what})`;

const okRows = rows.filter((row) => row.ok);
const asciiBadRows = rows.filter((row) => !row.ok && isAscii(row.text));
const nonAsciiRows = rows.filter((row) => !isAscii(row.text));
/** Blank texts: not a host, and no reason shown. */
const BLANKS = ['', ' ', '   ', '\t', ' \t '];
/** The rows whose reason is not `want`, each with the reason it got (empty = all right). */
const wrongReason = (of: readonly Row[], want: string) =>
	of.filter((row) => addedHostProblem(row.text) !== want).map((row) => `${describeRow(row)} → ${JSON.stringify(addedHostProblem(row.text))}`);

/** 長さの境目(255 文字)。 */
const MAX = 255;
const longest = 'h'.repeat(MAX);
const tooLong = 'h'.repeat(MAX + 1);
const oneIn255 = `${'h'.repeat(MAX - 1)}あ`;

/** 前後にだけ非 ASCII の空白が付いた形(どちらに倒すかは縛らない。食い違わないことだけを縛る)。 */
const EDGE_ONLY = ['\u3000mac-mini', 'mac-mini\u00a0', '\ufeffmac-mini', '\u3000mac-mini\u3000'];

// ---------------------------------------------------------------------------
// 1. 非 ASCII を含む文字列は足せない
// ---------------------------------------------------------------------------

describe('#1038 の 1: parseAddedHost — 非 ASCII の文字を 1 つでも含む文字列は null(ホストとして足せない)', () => {
	it('日本語(カタカナ・漢字・ひらがな)は null', () => {
		expect(parseAddedHost('テスト')).toBeNull();
		expect(parseAddedHost('自宅')).toBeNull();
		expect(parseAddedHost('じたく')).toBeNull();
	});

	it('表の非 ASCII の行はどれも null(全角の英数字と記号・アクセント付き・絵文字・user の側だけ・host の側だけ・1 文字だけ混ざる形・見えない非 ASCII)', () => {
		const taken = nonAsciiRows.filter((row) => parseAddedHost(row.text) !== null).map(describeRow);
		expect(taken, 'parseAddedHost took texts with a character that is not ASCII').toEqual([]);
	});

	it('前後に ASCII の空白が付いていても null(trim した後も非 ASCII が残る)', () => {
		for (const text of ['  自宅  ', ' ユーザ@host:22 ', '\tuser@自宅\t', ' café', 'ｈｏｓｔ ']) {
			expect(parseAddedHost(text), JSON.stringify(text)).toBeNull();
		}
	});

	it('長さに関わらず null(255 文字のうち 1 文字だけ非 ASCII・非 ASCII だけの 255 文字・1 文字だけ)', () => {
		expect([...oneIn255].length).toBe(MAX);
		for (const text of [oneIn255, `é${'h'.repeat(MAX - 1)}`, 'あ'.repeat(MAX), 'あ', 'é', '\u00a1', '\u{10ffff}']) {
			expect(parseAddedHost(text), `${JSON.stringify(text.slice(0, 8))}… (${[...text].length} characters)`).toBeNull();
		}
	});
});

// ---------------------------------------------------------------------------
// 2. 守り: ASCII の形は今までどおり
// ---------------------------------------------------------------------------

describe('#1038 の 2(守り): parseAddedHost — 今まで通っていた ASCII の形は全部通り、今まで弾いていた形は今も弾く', () => {
	it('表の足せる行(alias・user@host・host:port・IPv4・ドメイン名・punycode・_ や + を含む別名・印の付いた別名)は、その文字列を返す', () => {
		for (const row of okRows) {
			expect(isAscii(row.text), `${describeRow(row)}: the table's ok rows are ASCII`).toBe(true);
			expect(parseAddedHost(row.text), describeRow(row)).toBe(row.text);
		}
	});

	it('前後の空白は今までどおり落として返す', () => {
		expect(parseAddedHost('  user@host:2222  ')).toBe('user@host:2222');
		expect(parseAddedHost('\tmac-mini\n')).toBe('mac-mini');
		for (const row of okRows) expect(parseAddedHost(`  ${row.text} `), describeRow(row)).toBe(row.text);
	});

	it('255 文字の ASCII は通り、256 文字は null', () => {
		expect(parseAddedHost(longest)).toBe(longest);
		expect(parseAddedHost(tooLong)).toBeNull();
	});

	it('表の弾く ASCII の行(空白・ワイルドカード・user@・ポートの範囲外・2 つの @ や :・/・制御文字)は今も null。空・空白だけも null', () => {
		for (const row of asciiBadRows) expect(parseAddedHost(row.text), describeRow(row)).toBeNull();
		for (const blank of BLANKS) expect(parseAddedHost(blank), JSON.stringify(blank)).toBeNull();
	});

	it('印字できる ASCII の文字はどれも今までどおり(弾くのは / * ? ! だけ。a@b は user@host、a:b はポートが数でないので null)', () => {
		for (let code = 0x21; code <= 0x7e; code++) {
			const c = String.fromCharCode(code);
			const name = `a${c}b`;
			const before = !['/', '*', '?', '!', ':'].includes(c);
			expect(parseAddedHost(name), JSON.stringify(name)).toBe(before ? name : null);
		}
	});
});

// ---------------------------------------------------------------------------
// 3. Rust と同じ表
// ---------------------------------------------------------------------------

describe('#1038 の 3: 表は Rust のテストと同じファイル(片方だけ直すと、直していない側が赤)', () => {
	it('3 つの組(足せる ASCII・弾く ASCII・非 ASCII)がそろい、非 ASCII の行はどれも「足せない」。前後に空白が無い', () => {
		expect(okRows.length).toBeGreaterThanOrEqual(15);
		expect(asciiBadRows.length).toBeGreaterThanOrEqual(20);
		expect(nonAsciiRows.length).toBeGreaterThanOrEqual(35);
		for (const row of rows) {
			expect(row.text, row.what).not.toBe('');
			expect(row.text.trim(), `${describeRow(row)} has no white space around it`).toBe(row.text);
			if (!isAscii(row.text)) expect(row.ok, `${describeRow(row)} is not ASCII, so the table says it cannot be added`).toBe(false);
		}
		const texts = rows.map((row) => row.text);
		for (const needle of ['自宅', 'テスト', 'じたく', 'ｈｏｓｔ', 'user＠host', 'host：22', 'café', 'ユーザ@host', 'user@自宅', 'host😀', 'ho\u200bst', 'ho\u00a0st']) {
			expect(texts, `the table holds ${JSON.stringify(needle)}`).toContain(needle);
		}
		for (const needle of ['mac-mini', 'user@host', 'host:22', 'user@host:2222', '10.0.0.5', 'build.example.com', 'u.ser-1@h', 'a_b', 'a+b']) {
			expect(okRows.map((row) => row.text), `the table holds ${needle} as a host that can be added`).toContain(needle);
		}
		expect(okRows.some((row) => row.text.startsWith('xn--')), 'punycode is ASCII and can be added').toBe(true);
	});

	it('Rust のテスト(src-tauri/tests/acceptance_issue1038.rs)が同じファイルを読む', () => {
		const rust = readFileSync(join(here, '../../../src-tauri/tests/acceptance_issue1038.rs'), 'utf8');
		expect(rust).toContain('tests/fixtures/issue1038/host-targets.json');
		expect(rust).toContain('is_valid_host_target');
	});
});

// ---------------------------------------------------------------------------
// 4. 足せない理由
// ---------------------------------------------------------------------------

describe('#1038 の 4: addedHostProblem — 足せない理由(非 ASCII が 1 文字でもあれば非 ASCII の理由・それ以外は形の理由・足せるか空なら null)', () => {
	it('2 つの理由は、空でない 1 行の ASCII の文字列で、互いに違う。非 ASCII の理由は ASCII の語を、形の理由は [user@]host[:port] を含む', () => {
		for (const reason of [ADDED_HOST_PROBLEM_NON_ASCII, ADDED_HOST_PROBLEM_SHAPE]) {
			expect(typeof reason).toBe('string');
			expect(reason.trim()).toBe(reason);
			expect(reason).not.toBe('');
			expect(isAscii(reason), `English, plain ASCII: ${reason}`).toBe(true);
			expect(reason).not.toMatch(/[\r\n]/);
		}
		expect(ADDED_HOST_PROBLEM_NON_ASCII).not.toBe(ADDED_HOST_PROBLEM_SHAPE);
		expect(ADDED_HOST_PROBLEM_NON_ASCII).toContain('ASCII');
		expect(ADDED_HOST_PROBLEM_SHAPE).toContain('[user@]host[:port]');
	});

	it('空・空白だけは null(理由を出さない)', () => {
		for (const blank of BLANKS) expect(addedHostProblem(blank), JSON.stringify(blank)).toBeNull();
	});

	it('足せる文字列は null(前後に空白が付いていても・255 文字でも)', () => {
		for (const row of okRows) {
			expect(addedHostProblem(row.text), describeRow(row)).toBeNull();
			expect(addedHostProblem(`  ${row.text} `), describeRow(row)).toBeNull();
		}
		expect(addedHostProblem(longest)).toBeNull();
	});

	it('日本語は非 ASCII の理由', () => {
		expect(addedHostProblem('テスト')).toBe(ADDED_HOST_PROBLEM_NON_ASCII);
		expect(addedHostProblem('自宅')).toBe(ADDED_HOST_PROBLEM_NON_ASCII);
		expect(addedHostProblem('  じたく  ')).toBe(ADDED_HOST_PROBLEM_NON_ASCII);
	});

	it('表の非 ASCII の行はどれも非 ASCII の理由(空白・user@・ポートの範囲外・ワイルドカードと重なっていても、非 ASCII の理由を優先する)', () => {
		expect(typeof ADDED_HOST_PROBLEM_NON_ASCII).toBe('string');
		const wrong = wrongReason(nonAsciiRows, ADDED_HOST_PROBLEM_NON_ASCII);
		expect(wrong, 'texts with a character that is not ASCII get the non-ASCII reason').toEqual([]);
		for (const text of ['自宅 サーバ', 'ユーザ@', '自宅:99999', '自宅*', 'a b あ', `あ${tooLong}`, 'あ'.repeat(300), oneIn255]) {
			expect(addedHostProblem(text), JSON.stringify(text.slice(0, 12))).toBe(ADDED_HOST_PROBLEM_NON_ASCII);
		}
	});

	it('表の弾く ASCII の行はどれも形の理由(256 文字の ASCII も)', () => {
		expect(typeof ADDED_HOST_PROBLEM_SHAPE).toBe('string');
		const wrong = wrongReason(asciiBadRows, ADDED_HOST_PROBLEM_SHAPE);
		expect(wrong, 'ASCII texts of a bad shape get the shape reason').toEqual([]);
		expect(addedHostProblem(tooLong)).toBe(ADDED_HOST_PROBLEM_SHAPE);
		expect(addedHostProblem('  a b  ')).toBe(ADDED_HOST_PROBLEM_SHAPE);
	});
});

// ---------------------------------------------------------------------------
// 5. 理由と判定が食い違わない
// ---------------------------------------------------------------------------

describe('#1038 の 5: addedHostProblem と parseAddedHost は食い違わない(理由が null ⇔ 足せる。空白だけでない文字列で)', () => {
	it('表の全部の行・長さの境目・前後に空白の付いた形で、理由が null のときだけ parseAddedHost が文字列を返す', () => {
		const texts = [...rows.map((row) => row.text), ...rows.map((row) => ` ${row.text}  `), longest, tooLong, oneIn255, ...EDGE_ONLY];
		const wrong = texts
			.filter((text) => (addedHostProblem(text) === null) !== (parseAddedHost(text) !== null))
			.map((text) => `${JSON.stringify(text.slice(0, 24))}: problem ${JSON.stringify(addedHostProblem(text))}, parsed ${JSON.stringify(parseAddedHost(text))}`);
		expect(wrong, 'a reason is given exactly when the text cannot be added').toEqual([]);
	});

	it('前後にだけ非 ASCII の空白が付いた形: 足すなら mac-mini(理由は null)、弾くなら非 ASCII の理由(どちらかに決まり、混ざらない)', () => {
		for (const text of EDGE_ONLY) {
			const parsed = parseAddedHost(text);
			const problem = addedHostProblem(text);
			if (parsed !== null) {
				expect(parsed, JSON.stringify(text)).toBe('mac-mini');
				expect(problem, JSON.stringify(text)).toBeNull();
			} else {
				expect(problem, JSON.stringify(text)).toBe(ADDED_HOST_PROBLEM_NON_ASCII);
			}
		}
	});
});
