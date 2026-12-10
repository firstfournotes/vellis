/**
 * Issue #978(要件76 の試用・2026-12-09)の再現のテスト — リンクの拾い方の純関数(unit プロジェクト)
 *
 * 症状 2「JSON など(Markdown・HTML 以外)のファイルは Vellis のタブで開かない」のうち、拾い方の分。
 * Claude Code は道具の呼び出しを `⏺ Read(package.json)`・`⏺ Update(Cargo.toml)` の形で出す。今の `findTerminalLinks` は、
 * 区切り `/` の無い名前を「行の指定があるとき」と「引用符で囲まれているとき」だけ拾うので(契約13)、この形はリンクにならない。
 *
 * ## 決めたこと(オーケストレーター 2026-12-09・Issue #978 の (B))
 * - `Word(name.ext)`・`Word(name.ext:12)` のように、**かっこの中だけに入った、拡張子のある `/` の無い名前**もパスのリンクにする
 *   (例 `Read(package.json)`・`Update(Cargo.toml)`)
 * - かっこの外の `/` の無い名前の扱いは今のまま(既存のテスト `terminal-links.acceptance.test.ts` の主張を変えない)
 *
 * ## 実装が満たす口(今の形のまま)
 * `findTerminalLinks(line)` が `{ start, text, kind: 'path', path, line?, column? }` を返す(`start` は行の UTF-16 の位置・
 * `text` は下線を引く字=行の指定を含み、かっこは含まない)。
 *
 * ## 実装前の見立て(赤の理由)
 * - 「かっこの中だけに入った名前」の群: 今は `[]` が返る(未実装)→ 赤
 * - 「行の指定つき」と「今のままのもの」の群: 今も緑(守り。(B) を入れても変えてはいけないこと)
 *
 * ## 判断の記録(test-writer 2026-12-09)
 * - 「かっこの中だけ」は字のとおりに取り、かっこの中にほかの語がある形(`Bash(cat package.json)`)は今のまま拾わない、を守りとして固定する
 * - 固定しないもの(決めた範囲の外・解釈が分かれる): 前に語の無いかっこ `(package.json)`・小文字の語 `log(err.message)`・
 *   ドメインの形 `Fetch(example.com)`・`.` 始まりの名前 `Read(.gitignore)`・空白を含む名前 `Read(my notes.md)`・
 *   かっこの内側の空白 `Read( a.json )`・語とかっこの間の空白 `Read (a.json)`
 */
import { describe, expect, test } from 'vitest';
import { findTerminalLinks } from './terminal';

/** 期待するパスのリンク(行の指定が無いときは line・column を持たない)。 */
function pathLink(line: string, text: string, path: string, lineNo?: number, column?: number) {
	const start = line.indexOf(text);
	if (start < 0) throw new Error(`fixture: ${text} is not in ${line}`);
	const link: Record<string, unknown> = { start, text, kind: 'path', path };
	if (lineNo !== undefined) link.line = lineNo;
	if (column !== undefined) link.column = column;
	return link;
}

describe('Issue #978 (B): Word(name.ext) のかっこの中だけに入った、拡張子のある / の無い名前はパスのリンク', () => {
	test.each([
		['⏺ Read(package.json)', 'package.json'],
		['⏺ Update(Cargo.toml)', 'Cargo.toml'],
		['⏺ Write(README.md)', 'README.md'],
		['⏺ Edit(tsconfig.json)', 'tsconfig.json'],
		['⏺ Read(index.html)', 'index.html'],
	])('%s → %s(下線はかっこの内側・path は字面のまま)', (line, name) => {
		expect(findTerminalLinks(line)).toEqual([pathLink(line, name, name)]);
	});

	test('名前に . が複数あっても最後の拡張子で拾う(vite.config.ts・tauri.conf.json)', () => {
		for (const [line, name] of [
			['⏺ Read(vite.config.ts)', 'vite.config.ts'],
			['⏺ Update(tauri.conf.json)', 'tauri.conf.json'],
		] as const) {
			expect(findTerminalLinks(line), line).toEqual([pathLink(line, name, name)]);
		}
	});

	test('行の頭の印や字下げが無くても・あっても拾う(Read(package.json)・字下げ)', () => {
		expect(findTerminalLinks('Read(package.json)')).toEqual([pathLink('Read(package.json)', 'package.json', 'package.json')]);
		const indented = '    ⏺ Update(Cargo.toml)';
		expect(findTerminalLinks(indented)).toEqual([pathLink(indented, 'Cargo.toml', 'Cargo.toml')]);
	});

	test('日本語の名前も拾う(Read(メモ.md))', () => {
		const line = '⏺ Read(メモ.md)';
		expect(findTerminalLinks(line)).toEqual([pathLink(line, 'メモ.md', 'メモ.md')]);
	});

	test('かっこの後ろに字が続いても、かっこの中の名前だけを拾う', () => {
		const line = '⏺ Read(package.json) (ctrl+o to expand)';
		expect(findTerminalLinks(line)).toEqual([pathLink(line, 'package.json', 'package.json')]);
	});
});

describe('Issue #978 (B): Word(name.ext:12) の行の指定はそのまま行と桁になる(今も緑=守り)', () => {
	test('Read(package.json:12) → 行 12(下線は :12 まで)', () => {
		const line = '⏺ Read(package.json:12)';
		expect(findTerminalLinks(line)).toEqual([pathLink(line, 'package.json:12', 'package.json', 12)]);
	});

	test('Update(main.rs:42:5) → 行 42・桁 5', () => {
		const line = '⏺ Update(main.rs:42:5)';
		expect(findTerminalLinks(line)).toEqual([pathLink(line, 'main.rs:42:5', 'main.rs', 42, 5)]);
	});
});

describe('Issue #978 (B): 今のままのもの(守り。かっこの外の / の無い名前・拡張子の無い語・かっこの中のほかの語)', () => {
	test.each([
		'edited package.json and Cargo.toml',
		'package.json',
		'README.md を更新しました',
		'see package.json.',
	])('かっこの外の / の無い名前は拾わない: %s', (line) => {
		expect(findTerminalLinks(line)).toEqual([]);
	});

	test.each(['⏺ Read(foo)', '⏺ Bash(npm run build)', '⏺ Task(explore)', 'fn(1.5)', 'call()'])(
		'かっこの中でも拡張子の無い語は拾わない: %s',
		(line) => {
			expect(findTerminalLinks(line)).toEqual([]);
		}
	);

	test('かっこの中にほかの語があれば、/ の無い名前は拾わない(Bash(cat package.json))', () => {
		expect(findTerminalLinks('⏺ Bash(cat package.json)')).toEqual([]);
		expect(findTerminalLinks('⏺ Bash(cp package.json backup.json)')).toEqual([]);
	});

	test('かっこの中の / のあるパス・絶対パスは今までどおり(Update(src/lib/a.ts)・Read(/Users/a/n.md))', () => {
		const update = '⏺ Update(src/lib/a.ts)';
		expect(findTerminalLinks(update)).toEqual([pathLink(update, 'src/lib/a.ts', 'src/lib/a.ts')]);
		const read = '⏺ Read(/Users/a/n.md)';
		expect(findTerminalLinks(read)).toEqual([pathLink(read, '/Users/a/n.md', '/Users/a/n.md')]);
	});

	test('TypeScript の形 a.ts(12,3) は今までどおり a.ts の行 12・桁 3(かっこの中の 12,3 を名前にしない)', () => {
		const line = 'a.ts(12,3): error TS2322';
		expect(findTerminalLinks(line)).toEqual([pathLink(line, 'a.ts(12,3)', 'a.ts', 12, 3)]);
	});

	test('かっこの中の URL は URL のまま(中の名前をパスとして重ねない)', () => {
		const line = '⏺ Fetch(https://example.com/data/a.json)';
		expect(findTerminalLinks(line)).toEqual([{ start: line.indexOf('https://'), text: 'https://example.com/data/a.json' }]);
	});
});
