/**
 * Issue #989(2026-12-10・severity::blocker)の受け入れテスト — OSC 52 のデータ部を読む純関数(unit プロジェクト)
 *
 * 症状(由谷報告): Vellis のターミナル(tmux のタブを含む)で Claude Code(`tui: fullscreen`・マウスの報告 `?1003h ?1006h`)を動かすと、
 * コピーができない。ドラッグの選択は Claude Code が受け、Claude Code は選んだ文字を OSC 52
 * (`ESC ] 52 ; c ; <base64> BEL` または ST `ESC \` 終わり)でクリップボードへ書こうとするが、Vellis は OSC 52 を受けていないので捨てられる。
 *
 * ## 決めたこと(オーケストレーター 2026-12-10)
 * - (A) 書き込みの指示 `52;<sel>;<base64>` は、base64 → UTF-8 に戻した文字をクリップボードへ書く。`<sel>` は空・`c`・`p`・`q`・`s`・
 *   `0`〜`7` と、その並び(`cp` など)のどれでも受ける(どれも一般のクリップボードへ)
 * - (B) 読み出しの問い合わせ(データが `?`)には答えない(何も書かない)
 * - (C) base64 として不正なもの・UTF-8 として不正なものは何もしない。空のデータ(`52;c;`)も何もしない(Ghostty などと同じ。
 *   「クリップボードを空にする」にはしない)
 *
 * ## 実装が満たす口
 * `src/lib/terminal.ts` に
 * ```ts
 * export function decodeOsc52(data: string): string | null
 * ```
 * - `data` は xterm.js の `parser.registerOscHandler(52, cb)` が渡すデータ部(`52;` の後ろ。例 `c;aGVsbG8=`)
 * - 書き込む文字を返す。何もしないとき(`?`・不正な base64・不正な UTF-8・空のデータ・`;` の無い形)は `null`
 * - 例外を投げない(不正な入力も `null`)。改行(`\n`・`\r\n`)・タブはそのまま返す
 *
 * ## 実装前の見立て(赤の理由)
 * `decodeOsc52` が `src/lib/terminal.ts` に無い(未実装)ので、import は `undefined` になり、どの `test` も
 * 「decodeOsc52 is not a function」で赤。
 *
 * ## 判断の記録(test-writer 2026-12-10)
 * 1. 空のデータは推奨どおり「何もしない(null)」。`null` と空の文字 `''` を分けるのは、空で上書きする症状 3 と同じ形を作らないため
 * 2. `;` の無いデータ(`aGVsbG8=` だけ)は OSC 52 の形(`Pc ; Pd`)に合わないので null とした
 * 3. 固定しないもの(解釈が分かれる): `=` の詰めの無い base64(`aGVsbG8`。ブラウザの `atob` は受ける)・base64 の中の空白や改行・
 *    `<sel>` に仕様の外の字(`x` など)があるとき・戻した文字の中の制御文字(ESC など)の扱い・大きさの上限
 * 4. 長い文字(約 60 万バイトの日本語)を 1 件足した。`String.fromCharCode(...bytes)` のような作りは引数の数の上限で落ちるので、
 *    Claude Code で長い出力を写す場面の守り(決めた範囲「日本語(UTF-8 の多バイト)」の中の大きさの確かめ)
 */
import { describe, expect, test } from 'vitest';
import { decodeOsc52 } from './terminal';

/** 文字 → UTF-8 → base64(テストの側の作り方。Node の Buffer)。 */
function b64(text: string): string {
	return Buffer.from(text, 'utf8').toString('base64');
}

/** バイトの並び → base64(不正な UTF-8 を作るため)。 */
function b64Bytes(bytes: number[]): string {
	return Buffer.from(bytes).toString('base64');
}

describe('Issue #989 (A) 書き込みの指示: base64 → UTF-8 に戻した文字を返す', () => {
	test('英数: c;aGVsbG8= → hello(固定の base64 で、テストの側の作り方に頼らない)', () => {
		expect(decodeOsc52('c;aGVsbG8=')).toBe('hello');
	});

	test.each([
		['英数と記号', 'Hello123 _-+=/'],
		['日本語(3 バイトの字)', '日本語のテキストをコピーする'],
		['絵文字(4 バイトの字・修飾つき)', '👍🏽 done ✅'],
		['URL', 'https://example.com/path/to/page?q=1&lang=ja#section-2'],
		['日本語を含む URL', 'https://ja.wikipedia.org/wiki/端末エミュレータ'],
		['改行入り(LF)', 'line 1\nline 2\nline 3\n'],
		['改行入り(CRLF)とタブ', 'col1\tcol2\r\nval1\tval2'],
		['日本語と改行と URL の混ざり', '⏺ 結果:\n  https://example.com/a?b=c\n  完了'],
	])('%s は元の文字のまま返る', (_label, text) => {
		expect(decodeOsc52(`c;${b64(text)}`)).toBe(text);
	});

	test('長い日本語(約 60 万バイト)も落ちずに元の文字のまま返る', () => {
		const text = `${'あいうえお漢字'.repeat(28_000)}\n終わり`;
		expect(decodeOsc52(`c;${b64(text)}`)).toBe(text);
	});

	test.each(['', 'c', 'p', 'q', 's', '0', '1', '2', '3', '4', '5', '6', '7', 'cp', 'sc', 'c0', 'pc7'])(
		'<sel> が %j でも書き込みとして受ける',
		(sel) => {
			expect(decodeOsc52(`${sel};${b64('hello 世界')}`)).toBe('hello 世界');
		}
	);

	test('同じ入力からはいつも同じ答え(純関数)', () => {
		const data = `c;${b64('同じ https://example.com')}`;
		expect(decodeOsc52(data)).toBe(decodeOsc52(data));
		expect(decodeOsc52(data)).toBe('同じ https://example.com');
	});
});

describe('Issue #989 (B) 読み出しの問い合わせ(?)には答えない: null', () => {
	test.each(['c', '', 'p', 's', '0', 'cp'])('<sel> = %j で データが ? なら null', (sel) => {
		expect(decodeOsc52(`${sel};?`)).toBeNull();
	});
});

describe('Issue #989 (C) 不正なもの・空のものは何もしない: null(例外を投げない)', () => {
	test.each([
		['base64 の字でないもの', 'c;@@@@'],
		['base64 の字でない日本語', 'c;日本語'],
		['途中に ; が入ったもの', 'c;aGVs;bG8='],
		['詰めの = の後ろに続きがあるもの', 'c;aGVsbG8=aGVs'],
		['詰めの = が多すぎるもの', 'c;aGVsbG8==='],
		['長さが 4 で割って 1 余るもの(1 字)', 'c;a'],
		['長さが 4 で割って 1 余るもの(5 字)', 'c;aGVsb'],
		['= だけ', 'c;='],
	])('不正な base64(%s)は null', (_label, data) => {
		expect(() => decodeOsc52(data)).not.toThrow();
		expect(decodeOsc52(data)).toBeNull();
	});

	test.each([
		['0xFF(UTF-8 に現れないバイト)', [0xff]],
		['0xFF 0xFE(BOM の形の UTF-16)', [0xff, 0xfe]],
		['途中で切れた 2 バイトの字', [0x68, 0x69, 0xc3]],
		['途中で切れた 3 バイトの字(「日」の頭 2 バイト)', [0xe6, 0x97]],
		['サロゲートを UTF-8 にしたもの(CESU)', [0xed, 0xa0, 0x80]],
		['冗長な符号化(0xC0 0xAF = /)', [0xc0, 0xaf]],
		['正しい字の後ろに不正なバイト', [0x6f, 0x6b, 0x20, 0xff]],
	])('不正な UTF-8(%s)は null(置き換えの字 U+FFFD で埋めて返さない)', (_label, bytes) => {
		const data = `c;${b64Bytes(bytes)}`;
		expect(() => decodeOsc52(data)).not.toThrow();
		expect(decodeOsc52(data)).toBeNull();
	});

	test.each([
		['52;c; の空のデータ', 'c;'],
		['<sel> も空', ';'],
		['p の空のデータ', 'p;'],
	])('空のデータ(%s)は null(クリップボードを空にしない)', (_label, data) => {
		expect(decodeOsc52(data)).toBeNull();
	});

	test.each([
		['データ部が空', ''],
		['; の無い base64 だけ', 'aGVsbG8='],
		['; の無い c だけ', 'c'],
	])('OSC 52 の形(<sel>;<data>)でないもの(%s)は null', (_label, data) => {
		expect(() => decodeOsc52(data)).not.toThrow();
		expect(decodeOsc52(data)).toBeNull();
	});
});

/*
 * /code-review の指摘 2(2026-12-11): 大きな OSC 52 で base64 の確かめが失敗する
 *
 * 今の作りの base64 の確かめ(`OSC52_BASE64` の正規表現 `(?:[A-Za-z0-9+/]{4})*…`)はバックトラックし、try の外にある。V8(Node)では
 * 約 600 万字から `RangeError: Maximum call stack size exceeded` を投げ(手元の確かめ: 400 万字は通り、600 万字で投げる)、
 * JavaScriptCore(WKWebView)では約 800 万字で false を返して正しい書き込みを黙って捨てる。xterm.js は OSC の中身を 10,000,000 字まで受ける。
 *
 * 期待(オーケストレーター 2026-12-11): 正しい base64 なら大きさに依らず(少なくとも xterm.js の上限に近い 900 万字前後まで)元の文字を
 * 返す。例外を投げない(「Never throws」)。不正な base64 は今と同じく null。
 *
 * 赤の理由(実装前の見立て): 900 万字の base64 で正規表現が RangeError を投げ、`decodeOsc52` が例外で落ちる。
 *
 * 判断の記録(test-writer 2026-12-11):
 * 1. 大きさは 900 万字(指示の「9,000,000 字前後」)と、xterm.js の上限 10,000,000 字から `c;` の 2 字を引いた内の 4 の倍数
 *    9,999,996 字の 2 つ。どちらも V8 の失敗の境(約 600 万字)より上
 * 2. 詰めの有無(`==`・`=`・詰めなしの短い最後の組)の 3 形を大きな字でも見る。正規表現を別の書き方に替えたときに、最後の組の扱いが
 *    崩れないことの確かめ
 * 3. 不正な base64 は、大きな字の最後・真ん中に不正な字を 1 つ置いたもの・真ん中に `=` を置いたもの・長さが 4 で割って 1 余るもので見る
 *    (先頭だけで判る形にしないため、不正な所を後ろに置く)
 * 4. 時間: 900 万字の base64 の作成・戻し・比べは、手元で 1 件あたり数十〜百ミリ秒。数秒以内に収まる見込み。test ごとの上限は既定のまま
 */

/** ASCII の `bytes` バイトの文字(同じ字の繰り返しにしない: 位置で変わる字)。 */
function asciiOfLength(bytes: number): string {
	const unit = 'The quick brown fox jumps over the lazy dog 0123456789\n';
	return unit.repeat(Math.ceil(bytes / unit.length)).slice(0, bytes);
}

describe('Issue #989 指摘 2: 大きな OSC 52(xterm.js の上限 10,000,000 字に近い base64)も、例外を投げずに元の文字を返す', () => {
	test('900 万字の base64(ASCII 675 万バイト・詰めなしで割り切れる)→ 元の文字(例外を投げない)', () => {
		const text = asciiOfLength(6_750_000);
		const payload = b64(text);
		expect(payload.length, '仕立て: base64 は 900 万字').toBe(9_000_000);
		let result: string | null | undefined;
		expect(() => {
			result = decodeOsc52(`c;${payload}`);
		}).not.toThrow();
		expect(result === text, '元の文字と同じ(大きいので === で比べる)').toBe(true);
	});

	test('xterm.js の上限に近い 9,999,996 字の base64(sel = c で OSC の中身 9,999,998 字)→ 元の文字', () => {
		const text = asciiOfLength(7_499_997);
		const payload = b64(text);
		expect(payload.length, '仕立て: base64 は 9,999,996 字').toBe(9_999_996);
		let result: string | null | undefined;
		expect(() => {
			result = decodeOsc52(`c;${payload}`);
		}).not.toThrow();
		expect(result === text).toBe(true);
	});

	test.each([
		['最後の組が == で詰めたもの', 6_750_001, '=='],
		['最後の組が = で詰めたもの', 6_750_002, '='],
	])('大きな字(%s)も元の文字', (_label, bytes, padding) => {
		const text = asciiOfLength(bytes);
		const payload = b64(text);
		expect(payload.endsWith(padding) && !payload.endsWith(`=${padding}`), `仕立て: 終わりが ${padding}`).toBe(true);
		let result: string | null | undefined;
		expect(() => {
			result = decodeOsc52(`c;${payload}`);
		}).not.toThrow();
		expect(result === text).toBe(true);
	});

	test('大きな字の詰めなしの短い最後の組(2 字・3 字)も、今と同じく元の文字', () => {
		for (const bytes of [6_750_001, 6_750_002]) {
			const text = asciiOfLength(bytes);
			const payload = b64(text).replace(/=+$/, '');
			expect(payload.length % 4, '仕立て: 詰めを外した短い最後の組').not.toBe(0);
			let result: string | null | undefined;
			expect(() => {
				result = decodeOsc52(`c;${payload}`);
			}).not.toThrow();
			expect(result === text, `${bytes} バイト`).toBe(true);
		}
	});

	test('大きな日本語(UTF-8 の多バイト・base64 で約 900 万字)→ 元の文字', () => {
		const text = `${'日本語のテキスト https://example.com/端末\n'.repeat(131_000)}終わり`;
		const payload = b64(text);
		expect(payload.length, '仕立て: base64 は 850 万字より多い').toBeGreaterThan(8_500_000);
		expect(payload.length, '仕立て: xterm.js の上限の内').toBeLessThan(10_000_000);
		let result: string | null | undefined;
		expect(() => {
			result = decodeOsc52(`c;${payload}`);
		}).not.toThrow();
		expect(result === text).toBe(true);
	});

	test.each([
		['最後の字が base64 の字でない', (p: string) => `${p.slice(0, -1)}@`],
		['真ん中に base64 の字でない字', (p: string) => `${p.slice(0, 4_500_000)}!${p.slice(4_500_001)}`],
		['真ん中に詰めの =', (p: string) => `${p.slice(0, 4_500_000)}=${p.slice(4_500_001)}`],
		['真ん中に ;', (p: string) => `${p.slice(0, 4_500_000)};${p.slice(4_500_001)}`],
		['長さが 4 で割って 1 余る(最後に 1 字足した)', (p: string) => `${p}Q`],
	])('大きな不正な base64(%s)は、例外を投げずに null', (_label, spoil) => {
		const payload = spoil(b64(asciiOfLength(6_750_000)));
		let result: string | null | undefined = 'not called';
		expect(() => {
			result = decodeOsc52(`c;${payload}`);
		}).not.toThrow();
		expect(result).toBeNull();
	});
});
