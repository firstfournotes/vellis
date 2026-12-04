/**
 * @vitest-environment node
 *
 * (DOM を使わない。zsh / bash を子プロセスで呼んで、エスケープした文字列が元のパスに戻ることを見るので node 環境)
 *
 * 要件76(ターミナル)段階1 の追補「ファイルのドラッグ&ドロップ」(2026-12-03・Issue #908)の受け入れテスト — フロントの純関数
 * (docs/requirements/req-76.md「### 段階1 の追補: ファイルのドラッグ&ドロップ(2026-12-03・Issue #908)」)。
 * 部品の配線は `src/components/TerminalView.drop.wiring.test.ts`、Rust の command は `src-tauri/tests/acceptance_req76d.rs`。
 *
 * 契約(要件の文書より): ターミナルのタブにファイル(フォルダも)を落とすと、そのパスがターミナルに入る。複数なら空白で区切り、
 * 最後に空白を 1 つ付ける。シェルの特別な文字は `\` でエスケープする(`[A-Za-z0-9_\-.,/:@%+]` と U+0080 以上はそのまま)。
 * 制御文字(0x00–0x1F・0x7F)を含むパスは `$'…'` で囲む。前のドラッグの中身が残っていることがあるので、`dataTransfer.files` の
 * 名前の集合とパスの名前の集合の一致(NFC にそろえて比べる)を見てから入れる。
 *
 * ## 確定契約(implementer はこれに従う=test-writer 決定 2026-12-03)
 *
 * ```ts
 * // --- src/lib/terminal.ts(追加)
 * /** 1 本のパスを Terminal.app と同じ形でエスケープする。
 *  *  - `[A-Za-z0-9_\-.,/:@%+]` と U+0080 以上(日本語・結合文字・絵文字)はそのまま。ほかの文字(空白・`'"$&;()|<>*?[]{}!#~=^` と
 *  *    バッククォート・`\`)は、その 1 文字の前に `\` を 1 つ付ける
 *  *  - 制御文字(U+0000–U+001F・U+007F)を 1 つでも含むパスは、全体を `$'…'` で囲む。中では TAB → `\t`・LF → `\n`・ほかの制御文字 →
 *  *    `\xNN`(16 進 2 桁)・`\` → `\\`・`'` → `\'`。ほかの文字(空白・`$`・日本語…)はそのまま(`$'…'` の中では展開されない)
 *  *\/
 * export function shellEscapePath(path: string): string;
 * /** ドロップで入れる文字列: 各パスを shellEscapePath し、空白 1 つで区切り、最後に空白を 1 つ付ける。0 本なら ''。改行は付けない *\/
 * export function droppedPathsText(paths: readonly string[]): string;
 * /** dataTransfer.files の名前の集合と、パスの basename(末尾の `/` を除いた最後の区切りの後)の集合が、NFC にそろえて一致するか。
 *  *  どちらかが空なら false(入れるものが無い=何もしない) *\/
 * export function matchesDroppedNames(names: readonly string[], paths: readonly string[]): boolean;
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-03)
 * - `$'…'` の中の `\xNN` の 16 進の大文字・小文字は実装の裁量(zsh・bash のどちらでも通る)。テストは正規表現で両方を通す
 * - `$'…'` の中では `\` と `'` だけを `\\` と `\'` にする(ほかはそのまま)。契約の文言は「`\t` `\n` `\xNN` で書く」だけだが、
 *   `'` を素で入れると `$'…'` が閉じ、`\` を素で入れると次の字がエスケープになるので、どちらも守りに入れた(zsh / bash の往復で確かめる)
 * - 空の集合どうしの照合は false にした(集合の一致としては真だが、「パスが 0 件のときは何もしない」の配線が照合の答えだけで決められる)
 * - 名前の照合は集合の一致(契約どおり)。同名の 2 本(別のフォルダから)は集合では 1 つになるので、本数は見ない
 * - 往復の確認は `/bin/zsh -f -c` と `/bin/bash --norc -c` に `printf '%s\0' <文字列>` を渡して NUL で切る(由谷の環境と CI は macOS。
 *   どちらかの shell が無ければその行は skip)。非対話なので履歴展開は起きないが、`!` の `\` は対話の zsh でも崩れないことを
 *   スパイク(impl-908-spike.md run 4・5)で確かめてある
 * - `src/lib/file-drop-guard.ts` の無改変は内容のハッシュで固定した(「guard は変えない」の契約。変えるときは要件側を直してこの値も直す)
 *
 * ## 赤になる理由(実装前)
 * `src/lib/terminal.ts` に `shellEscapePath` / `droppedPathsText` / `matchesDroppedNames` が無い(import は undefined になり、呼ぶと TypeError)。
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

import * as terminal from './terminal';

const REPO_ROOT = resolve(__dirname, '../..');
const read = (rel: string) => readFileSync(resolve(REPO_ROOT, rel), 'utf8');

type DropFns = {
	shellEscapePath: (path: string) => string;
	droppedPathsText: (paths: readonly string[]) => string;
	matchesDroppedNames: (names: readonly string[], paths: readonly string[]) => boolean;
};

/** 契約の 3 関数(無ければテストごとに「export されていない」で赤)。 */
function fns(): DropFns {
	const mod = terminal as unknown as Partial<DropFns>;
	for (const name of ['shellEscapePath', 'droppedPathsText', 'matchesDroppedNames'] as const) {
		expect(typeof mod[name], `src/lib/terminal.ts は ${name} を export すること(確定契約)`).toBe('function');
	}
	return mod as DropFns;
}

const FX = '/Users/alice/Downloads/fx';

/** スパイク(impl-908-spike.md run 4 C)で使った 8 本 + 追加。`$'…'` が要らないもの。 */
const PLAIN_CASES: ReadonlyArray<[name: string, path: string, escaped: string]> = [
	['記号なし', `${FX}/plain.txt`, `${FX}/plain.txt`],
	['先頭が -', `${FX}/-dash.txt`, `${FX}/-dash.txt`],
	['許される記号 _ - . , / : @ % + はそのまま', `${FX}/a_b-c.d,e:f@g%h+i.txt`, `${FX}/a_b-c.d,e:f@g%h+i.txt`],
	['空白', `${FX}/with space.md`, `${FX}/with\\ space.md`],
	['フォルダ(空白つき)', `${FX}/dir with space`, `${FX}/dir\\ with\\ space`],
	['バックスラッシュ', `${FX}/back\\slash.txt`, `${FX}/back\\\\slash.txt`],
	[
		'シェルの特別な文字 \' " $ & ; ( ) | < > * ? [ ] { } ! # ~ = ^ `',
		`${FX}/q'uo"te $HOME &;()|<>*?[]{}!#~=^\`.txt`,
		`${FX}/q\\'uo\\"te\\ \\$HOME\\ \\&\\;\\(\\)\\|\\<\\>\\*\\?\\[\\]\\{\\}\\!\\#\\~\\=\\^\\\`.txt`,
	],
	['日本語(NFC)', `${FX}/ダウンロード済み.txt`, `${FX}/ダウンロード済み.txt`],
	['日本語と空白', `${FX}/日本語 ファイル.txt`, `${FX}/日本語\\ ファイル.txt`],
	['濁点が結合文字(NFD の「で」= て + U+3099)', `${FX}/でーた.txt`, `${FX}/でーた.txt`],
	['絵文字(サロゲートペア)', `${FX}/📁 memo.txt`, `${FX}/📁\\ memo.txt`],
	['先頭の ~ と =(zsh の展開を止める)', `/tmp/~user/=cmd.txt`, `/tmp/\\~user/\\=cmd.txt`],
	['数字だけの名前', `/tmp/2026-12-03`, `/tmp/2026-12-03`],
	['ルート直下', `/a`, `/a`],
];

describe('#908 shellEscapePath: Terminal.app と同じ形(許される字はそのまま・ほかは \\ を前に・U+0080 以上はそのまま)', () => {
	test.each(PLAIN_CASES)('%s', (_name, path, escaped) => {
		expect(fns().shellEscapePath(path)).toBe(escaped);
	});

	test('ASCII の記号を 1 文字ずつ: 許される集合の外は必ず \\ が付き、集合の中は付かない', () => {
		const { shellEscapePath } = fns();
		const allowed = new Set('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-.,/:@%+');
		for (let code = 0x20; code < 0x7f; code++) {
			const ch = String.fromCharCode(code);
			const out = shellEscapePath(`/x/${ch}`);
			if (allowed.has(ch)) expect(out, `U+${code.toString(16)} (${ch}) はそのまま`).toBe(`/x/${ch}`);
			else expect(out, `U+${code.toString(16)} (${ch}) は \\ を前に`).toBe(`/x/\\${ch}`);
		}
	});

	test('U+0080 以上はどれもそのまま(ラテン拡張・ひらがな・漢字・結合文字・絵文字・全角空白)', () => {
		const { shellEscapePath } = fns();
		for (const ch of ['é', 'ß', 'あ', '漢', '゙', '́', '😀', '　', 'Ω']) {
			expect(shellEscapePath(`/x/${ch}y`), `U+${ch.codePointAt(0)!.toString(16)}`).toBe(`/x/${ch}y`);
		}
	});

	test('空の文字列は空のまま', () => {
		expect(fns().shellEscapePath('')).toBe('');
	});
});

describe("#908 shellEscapePath: 制御文字(0x00–0x1F・0x7F)を含むパスは全体を $'…' で囲む", () => {
	test("タブ → \\t・改行 → \\n(ほかの文字は $'…' の中ではそのまま。空白も $ も)", () => {
		const { shellEscapePath } = fns();
		expect(shellEscapePath('/tmp/a\tb.txt')).toBe("$'/tmp/a\\tb.txt'");
		expect(shellEscapePath('/tmp/line\nbreak.txt')).toBe("$'/tmp/line\\nbreak.txt'");
		expect(shellEscapePath('/tmp/a b\t$HOME.txt')).toBe("$'/tmp/a b\\t$HOME.txt'");
	});

	test('ほかの制御文字は \\xNN(16 進 2 桁。大文字・小文字は実装の裁量)', () => {
		const { shellEscapePath } = fns();
		expect(shellEscapePath('/tmp/a\u0001b\u007f.txt')).toMatch(/^\$'\/tmp\/a\\x01b\\x7[fF]\.txt'$/);
		expect(shellEscapePath('/tmp/cr\rx')).toMatch(/^\$'\/tmp\/cr\\x0[dD]x'$/);
		expect(shellEscapePath('/tmp/esc\u001bx')).toMatch(/^\$'\/tmp\/esc\\x1[bB]x'$/);
	});

	test("$'…' の中では ' → \\' と \\ → \\\\(囲みが崩れない)", () => {
		const { shellEscapePath } = fns();
		expect(shellEscapePath("/tmp/it's\ta.txt")).toBe("$'/tmp/it\\'s\\ta.txt'");
		expect(shellEscapePath('/tmp/back\\slash\tx')).toBe("$'/tmp/back\\\\slash\\tx'");
	});

	test("日本語と制御文字: 日本語はそのまま $'…' の中に入る", () => {
		expect(fns().shellEscapePath('/tmp/日本語\tメモ.txt')).toBe("$'/tmp/日本語\\tメモ.txt'");
	});

	test("制御文字が無ければ $'…' にしない(\\ の形のまま)", () => {
		const out = fns().shellEscapePath(`${FX}/with space.md`);
		expect(out.startsWith("$'")).toBe(false);
	});
});

describe('#908 droppedPathsText: 空白 1 つで区切り、最後に空白を 1 つ。0 本なら空。改行は付けない', () => {
	test('1 本 → エスケープ + 空白', () => {
		expect(fns().droppedPathsText([`${FX}/plain.txt`])).toBe(`${FX}/plain.txt `);
	});

	test('スパイクの 8 本(run 4 C)の並びと同じ文字列になる', () => {
		const paths = [
			`${FX}/-dash.txt`,
			`${FX}/back\\slash.txt`,
			`${FX}/dir with space`,
			`${FX}/plain.txt`,
			`${FX}/q'uo"te $HOME &;()|<>*?[]{}!#~=^\`.txt`,
			`${FX}/with space.md`,
			`${FX}/ダウンロード済み.txt`,
			`${FX}/日本語 ファイル.txt`,
		];
		expect(fns().droppedPathsText(paths)).toBe(
			`${FX}/-dash.txt ${FX}/back\\\\slash.txt ${FX}/dir\\ with\\ space ${FX}/plain.txt ` +
				`${FX}/q\\'uo\\"te\\ \\$HOME\\ \\&\\;\\(\\)\\|\\<\\>\\*\\?\\[\\]\\{\\}\\!\\#\\~\\=\\^\\\`.txt ` +
				`${FX}/with\\ space.md ${FX}/ダウンロード済み.txt ${FX}/日本語\\ ファイル.txt `
		);
	});

	test("\\ の形と $'…' の形が混じっても空白 1 つで区切る", () => {
		expect(fns().droppedPathsText(['/a b', '/c\td'])).toBe("/a\\ b $'/c\\td' ");
	});

	test('0 本なら空の文字列', () => {
		expect(fns().droppedPathsText([])).toBe('');
	});

	test('改行(\\n・\\r)を含まない・末尾は空白ちょうど 1 つ', () => {
		const out = fns().droppedPathsText([`${FX}/a`, `${FX}/b c`]);
		expect(out).not.toMatch(/[\r\n]/);
		expect(out.endsWith(' ')).toBe(true);
		expect(out.endsWith('  ')).toBe(false);
		expect(out.split(' ').filter(Boolean)).toHaveLength(3);
	});

	test('入力の並びを保つ(並べ替えない)', () => {
		expect(fns().droppedPathsText(['/z', '/a', '/m'])).toBe('/z /a /m ');
	});
});

// ---------------------------------------------------------------------------
// 往復: zsh / bash に printf で渡すと元のパスに戻る(エスケープが本物のシェルで正しいこと)
// ---------------------------------------------------------------------------

const SHELLS: ReadonlyArray<[name: string, bin: string, args: string[]]> = [
	['zsh', '/bin/zsh', ['-f', '-c']],
	['bash', '/bin/bash', ['--norc', '-c']],
];

/** `printf '%s\0' <text>` を shell に渡し、NUL で切った引数の列を返す。 */
function roundTrip(bin: string, args: string[], text: string): string[] {
	const out = execFileSync(bin, [...args, `printf '%s\\0' ${text}`], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin', HOME: '/tmp', LANG: 'en_US.UTF-8' } });
	const parts = out.split('\0');
	expect(parts.at(-1), '最後は NUL で終わる').toBe('');
	return parts.slice(0, -1);
}

describe.each(SHELLS)('#908 往復: %s に printf で渡すと元のパスに戻る', (_name, bin, args) => {
	const present = existsSync(bin);

	test.skipIf(!present).each(PLAIN_CASES)('%s', (_label, path) => {
		expect(roundTrip(bin, args, fns().droppedPathsText([path]))).toEqual([path]);
	});

	test.skipIf(!present)('8 本をまとめて(空白区切り・末尾の空白)でも本数と中身が一致', () => {
		const paths = PLAIN_CASES.map(([, p]) => p);
		expect(roundTrip(bin, args, fns().droppedPathsText(paths))).toEqual(paths);
	});

	test.skipIf(!present).each([
		['タブ', '/tmp/a\tb.txt'],
		['改行', '/tmp/line\nbreak.txt'],
		['ほかの制御文字(0x01・0x7F・CR・ESC)', '/tmp/a\u0001b\u007f\r\u001b.txt'],
		["' と \\ とタブ", "/tmp/it's\\back\tslash.txt"],
		['日本語とタブと $', '/tmp/日本語\t$HOME.txt'],
	])("$'…' の形: %s", (_label, path) => {
		expect(roundTrip(bin, args, fns().droppedPathsText([path]))).toEqual([path]);
	});

	test.skipIf(!present)("\\ の形と $'…' の形が混じった 3 本", () => {
		const paths = ['/a b', '/c\td', `${FX}/q'uo"te $HOME.txt`];
		expect(roundTrip(bin, args, fns().droppedPathsText(paths))).toEqual(paths);
	});
});

// ---------------------------------------------------------------------------
// 名前の照合
// ---------------------------------------------------------------------------

describe('#908 matchesDroppedNames: dataTransfer.files の名前の集合とパスの basename の集合が NFC にそろえて一致', () => {
	test('1 本の一致・不一致', () => {
		const { matchesDroppedNames } = fns();
		expect(matchesDroppedNames(['plain.txt'], [`${FX}/plain.txt`])).toBe(true);
		expect(matchesDroppedNames(['plain.txt'], [`${FX}/other.txt`])).toBe(false);
		expect(matchesDroppedNames(['plain.txt'], [`${FX}/sub/plain.txt`]), 'basename だけを見る(フォルダは問わない)').toBe(true);
	});

	test('複数(順番が違っても一致。Finder の並びと掴んだ順は違う)', () => {
		const { matchesDroppedNames } = fns();
		const names = ['日本語 ファイル.txt', 'dir with space', 'plain.txt'];
		const paths = [`${FX}/plain.txt`, `${FX}/dir with space`, `${FX}/日本語 ファイル.txt`];
		expect(matchesDroppedNames(names, paths)).toBe(true);
	});

	test('前のドラッグの中身が残っている形(パスの側が多い・少ない・別の名前)は false', () => {
		const { matchesDroppedNames } = fns();
		expect(matchesDroppedNames(['a.txt'], [`${FX}/a.txt`, `${FX}/old.txt`]), 'パスが多い').toBe(false);
		expect(matchesDroppedNames(['a.txt', 'b.txt'], [`${FX}/a.txt`]), 'パスが少ない').toBe(false);
		expect(matchesDroppedNames(['a.txt'], [`${FX}/b.txt`]), '名前が違う').toBe(false);
		expect(matchesDroppedNames(['a.txt'], [`${FX}/A.txt`]), '大文字・小文字は区別する').toBe(false);
	});

	test('NFC と NFD の違いは一致とみなす(どちらの側が NFD でも)', () => {
		const { matchesDroppedNames } = fns();
		const nfc = 'ダウンロード済み.txt'.normalize('NFC');
		const nfd = 'ダウンロード済み.txt'.normalize('NFD');
		expect(nfc).not.toBe(nfd);
		expect(matchesDroppedNames([nfd], [`${FX}/${nfc}`])).toBe(true);
		expect(matchesDroppedNames([nfc], [`${FX}/${nfd}`])).toBe(true);
		expect(matchesDroppedNames(['でーた.txt'], [`${FX}/でーた.txt`])).toBe(true);
	});

	test('フォルダのパスの末尾に / があっても basename は同じ', () => {
		expect(fns().matchesDroppedNames(['dir with space'], [`${FX}/dir with space/`])).toBe(true);
	});

	test('どちらかが空なら false(入れるものが無い)', () => {
		const { matchesDroppedNames } = fns();
		expect(matchesDroppedNames([], [])).toBe(false);
		expect(matchesDroppedNames(['a.txt'], [])).toBe(false);
		expect(matchesDroppedNames([], [`${FX}/a.txt`])).toBe(false);
	});

	test('同じ名前の 2 本(別のフォルダ)は集合として一致', () => {
		expect(fns().matchesDroppedNames(['memo.md', 'memo.md'], ['/a/memo.md', '/b/memo.md'])).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// ターミナル以外の場所のドロップは今のまま: file-drop-guard は変えない(ソースの固定)
// ---------------------------------------------------------------------------

describe('#908 file-drop-guard は変えない(ターミナル以外の場所のドロップは今のまま)', () => {
	test('src/lib/file-drop-guard.ts の内容は 2026-12-03 のまま(SHA-256 で固定)', () => {
		const hash = createHash('sha256').update(read('src/lib/file-drop-guard.ts')).digest('hex');
		expect(hash).toBe('8fd2c11674969805d9f882f6c094fe55346ef358b4a8aa9571f80c5522b20330');
	});

	test('guard は capture で preventDefault するだけで stopPropagation しない(ターミナルの listener にも drop が届く)', () => {
		const code = read('src/lib/file-drop-guard.ts').replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1');
		expect(code).not.toMatch(/stopPropagation|stopImmediatePropagation/);
		expect(code).toMatch(/addEventListener\(type, cancelFileDrag, true\)/);
		expect(code).not.toMatch(/terminal/i);
	});
});
