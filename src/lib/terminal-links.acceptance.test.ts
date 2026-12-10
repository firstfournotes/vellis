/**
 * 要件76(ターミナル)ステージ2 周回1 の受け入れテスト — リンクの純関数(docs/requirements/req-76.md
 * 「## ステージ2 の見直し(2026-12-08・由谷)」の 1〜7・本文「### リンク(契約13)」。unit プロジェクト)
 *
 * 見る AC:
 * - **AC-76-31** パスの拾い方: `findTerminalLinks(line)` が URL に加えてファイルのパスを拾う(引用符 3 種・`../`・行と桁)
 * - **AC-76-32** 開き先: `resolveTerminalLink(target, ctx)` が root の配下 → 同じ窓・root の外 → 新しい窓(Go to Path と同じ規則)・
 *   ssh のターミナル → 同じ接続先の `ssh://`・行と桁の受け渡し・基準のフォルダ(起動したフォルダ/tmux の `pane_current_path`)を返す
 * - **AC-76-34** の純関数の分: `classifyOsc8Link(uri, ctx)` が OSC 8 の行き先を ブラウザ / 手元のパス / 開かない に振り分ける
 *
 * 配線(TerminalView の link provider と `linkHandler`・+page で開く・行へ跳ぶ・tmux の `pane_current_path` を取る)は周回2。
 * URL の既存の挙動(AC-76-19)は `terminal.acceptance.test.ts` と `TerminalView.wiring.test.ts` が無改変で固定している。
 *
 * ## 実装が満たす口(test-writer 決定 2026-12-09)
 *
 * ```ts
 * // --- src/lib/terminal.ts(既存の findTerminalLinks を広げる)
 * // URL のリンクは今の形のまま { start, text } だけ(kind などのフィールドを足さない=AC-76-19 の既存テストが toEqual で固定している)。
 * export interface TerminalUrlLink { start: number; text: string; kind?: undefined }
 * export interface TerminalPathLink {
 *   start: number;          // 下線の始まり(0 始まり・行の UTF-16 の位置)。引用符で囲まれていれば引用符の内側から
 *   text: string;           // 下線を引く文字列(末尾の行の指定 `:12`・`:12:3`・`(12,3)` を含む。引用符・末尾の句読点は含まない)
 *   kind: 'path';
 *   path: string;           // パスだけ(行の指定を除く・`~` も相対もそのまま。解くのは resolveTerminalLink)
 *   line?: number;          // 1 始まり
 *   column?: number;        // 1 始まり
 * }
 * export type TerminalLink = TerminalUrlLink | TerminalPathLink;
 * export function findTerminalLinks(line: string): TerminalLink[];   // 始まりの順に並べる
 *
 * // --- src/lib/terminal-links.ts(新規。xterm.js も Tauri も import しない純関数)
 * export interface TerminalLinkTarget { path: string; line?: number; column?: number }   // TerminalPathLink をそのまま渡せる
 * export interface TerminalLinkContext {
 *   rootUri: string;        // 窓の root(file:// か ssh://)。ssh:// なら ssh のターミナル(パスは接続先のもの)
 *   baseDir: string;        // 相対パスの基準のフォルダ(ターミナルの側の絶対パス)。普通のターミナル=起動したフォルダ・
 *                           // tmux のタブ=クリックしたときの pane_current_path(取れなければ root のパス)。呼ぶ側が決めて渡す
 *   home: string | null;    // `~` の展開先(ターミナルの側の絶対パス)。手元=手元のホーム・ssh=接続先のホーム。分からなければ null
 * }
 * export type TerminalLinkPlan =
 *   // root の配下: 同じ窓。ファイルなら要件92 の開き方(openDocument(ws, uri, 'new-tab', …)=既に開いていれば表に・無ければ今のタブの右)、
 *   // フォルダならツリーでそのフォルダを表示。ファイルかフォルダかはクリックの後に確かめる(周回2 の配線)
 *   | { kind: 'inside'; uri: string; line?: number; column?: number }
 *   // root の外: 新しい窓(要件60 の Go to Path の revealOutside と同じ材料=親を 1 回 list_dir して種類を見る)
 *   | { kind: 'outside'; uri: string; parentUri: string; name: string; line?: number; column?: number }
 *   // 基準が決まらない(ssh のターミナルで接続先のホームが分からない `~/…` など)。要件60 と同じ「見つからない」を出す
 *   | { kind: 'not-found' };
 * export function resolveTerminalLink(target: TerminalLinkTarget, ctx: TerminalLinkContext): TerminalLinkPlan;
 *   // URI は root と同じ scheme・authority で組み、パスは生の字(パーセント符号化しない=アプリの URI の今の形)。
 *   // 配下の判定は Go to Path(resolveGoToInput)と同じ: セグメント境界の前方一致・完全一致 → 大文字小文字を無視。
 *   // 配下の URI は root 側の綴りで組む。`.`・`..`・連続する `/`・末尾の `/` は畳む
 *
 * export type Osc8Target =
 *   | { kind: 'browser'; url: string }                                    // http(s): 既定のブラウザ(URL のリンクと同じ openUrl)
 *   | { kind: 'path'; path: string; line?: number; column?: number }      // 手元扱いのホストの file://: resolveTerminalLink に渡すパス
 *   | { kind: 'ignore' };                                                 // 開かない(何もしない)
 * export function classifyOsc8Link(uri: string, ctx: { localHostName: string }): Osc8Target;
 *   // file:// のホストが 空・localhost・ctx.localHostName(大文字小文字を無視)なら path(パーセント復号・`#L12` と末尾の `:12` を行に)。
 *   // ssh のターミナルでも返すのは同じ path で、接続先のパスとして扱うのは resolveTerminalLink(root が ssh://)の役目
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-09)
 * - URL のリンクの形は変えない(フィールドを足さない)。AC-76-19 の既存テストが `toEqual([{ start, text }])` で固定しているため、
 *   `kind: 'url'` を足すと既存テストが赤になる。種類はパスのリンクにだけ `kind: 'path'` を付けて見分ける
 * - 下線の範囲(`text`)は行の指定を含み、引用符と末尾の句読点を含まない。`path` は行の指定を除いた字面
 * - 拡張子があり区切り `/` の無い名前(`a.ts`)は、行の指定(`:12`・`(12,3)`)が付くときと引用符で囲まれているときだけ拾う
 *   (AC-76-31 が `a.ts(12,3)` と `'my notes.md'` を挙げているため)。行の指定も引用符も無い `README.md` は固定しない(契約13 の字面では拾わない)
 * - `Update(src/lib/a.ts)`(Claude Code の出力の形)は `(` の後からパスとして拾う(由谷の依頼の主な使い方。開き括弧は始まりの区切り)
 * - 開き先の計画は Go to Path の `GoToTarget` に揃え、ファイルかフォルダかはクリックの後に確かめる(契約13「存在を確かめてから下線を
 *   引くことはしない」)。root そのものへのリンクの扱いは固定しない
 * - ssh のターミナルの `~` は、接続先のホームが渡されればそれで解き、`null` なら `not-found`(手元のホームで解かない=別の場所を開かない)
 * - OSC 8 のホストの比べ方は大文字小文字を無視する(ホスト名は大文字小文字を区別しない)。`#L12` 以外のフラグメント(`#intro`)は捨てる
 */
import { describe, expect, test } from 'vitest';
import { findTerminalLinks, type TerminalLink } from './terminal';
import { classifyOsc8Link, resolveTerminalLink, type TerminalLinkContext } from './terminal-links';

/** パスのリンクだけ。 */
function pathLinks(line: string): TerminalLink[] {
	return findTerminalLinks(line).filter((link) => (link as { kind?: string }).kind === 'path');
}

/** 期待するパスのリンク(行の指定が無いときは line・column を持たない)。 */
function pathLink(line: string, text: string, path: string, lineNo?: number, column?: number) {
	const start = line.indexOf(text);
	if (start < 0) throw new Error(`fixture: ${text} is not in ${line}`);
	const link: Record<string, unknown> = { start, text, kind: 'path', path };
	if (lineNo !== undefined) link.line = lineNo;
	if (column !== undefined) link.column = column;
	return link;
}

// ---------------------------------------------------------------------------
// AC-76-31 パスの拾い方(契約13・見直し後の 1)
// ---------------------------------------------------------------------------

describe('AC-76-31 findTerminalLinks はファイルのパスも拾う(絶対・~/・./・../・区切りと拡張子のある相対)', () => {
	test('絶対パス /Users/a/n.md', () => {
		const line = '/Users/a/n.md';
		expect(findTerminalLinks(line)).toEqual([pathLink(line, '/Users/a/n.md', '/Users/a/n.md')]);
	});

	test('文の中の ~/n.md・./a.md・../x/b.md(パスは字面のまま。~ と相対を解くのは resolveTerminalLink)', () => {
		for (const [line, path] of [
			['see ~/n.md now', '~/n.md'],
			['wrote ./a.md', './a.md'],
			['moved to ../x/b.md', '../x/b.md'],
			['cat /usr/local/bin', '/usr/local/bin'],
		] as const) {
			expect(findTerminalLinks(line), line).toEqual([pathLink(line, path, path)]);
		}
	});

	test('区切り / を含み拡張子のある相対パス src/lib/a.ts', () => {
		const line = 'M  src/lib/a.ts';
		expect(findTerminalLinks(line)).toEqual([pathLink(line, 'src/lib/a.ts', 'src/lib/a.ts')]);
	});

	test('日本語の名前も拾う(docs/メモ.md)', () => {
		expect(findTerminalLinks('docs/メモ.md')).toEqual([pathLink('docs/メモ.md', 'docs/メモ.md', 'docs/メモ.md')]);
		const line = '編集: docs/メモ.md を更新';
		expect(findTerminalLinks(line)).toEqual([pathLink(line, 'docs/メモ.md', 'docs/メモ.md')]);
	});

	test('1 行に複数・URL と混ざっていれば始まりの順', () => {
		const line = 'M src/a.ts, M src/b.ts';
		expect(findTerminalLinks(line)).toEqual([pathLink(line, 'src/a.ts', 'src/a.ts'), pathLink(line, 'src/b.ts', 'src/b.ts')]);
		const mixed = 'see https://x.test/p and src/a.ts:3';
		expect(findTerminalLinks(mixed)).toEqual([
			{ start: 4, text: 'https://x.test/p' },
			pathLink(mixed, 'src/a.ts:3', 'src/a.ts', 3),
		]);
	});

	test('Claude Code の出力の形 Update(src/lib/a.ts)・Read(/Users/a/n.md) は括弧の内側を拾う', () => {
		const update = '⏺ Update(src/lib/a.ts)';
		expect(findTerminalLinks(update)).toEqual([pathLink(update, 'src/lib/a.ts', 'src/lib/a.ts')]);
		const read = '⏺ Read(/Users/a/n.md)';
		expect(findTerminalLinks(read)).toEqual([pathLink(read, '/Users/a/n.md', '/Users/a/n.md')]);
	});
});

describe('AC-76-31 行と桁: 末尾の :行・:行:桁・(行,桁)', () => {
	test('src/lib/a.ts:12:3 → 行 12・桁 3(下線は :12:3 まで・path は除く)', () => {
		const line = 'src/lib/a.ts:12:3';
		expect(findTerminalLinks(line)).toEqual([pathLink(line, 'src/lib/a.ts:12:3', 'src/lib/a.ts', 12, 3)]);
	});

	test('src/lib/a.ts:12 → 行 12・桁なし', () => {
		const [link] = pathLinks('error at src/lib/a.ts:12');
		expect(link).toEqual(pathLink('error at src/lib/a.ts:12', 'src/lib/a.ts:12', 'src/lib/a.ts', 12));
		expect((link as { column?: number }).column).toBeUndefined();
	});

	test('a.ts(12,3) → 行 12・桁 3(TypeScript の形。区切りの無い名前でも行の指定があれば拾う)', () => {
		const line = 'a.ts(12,3): error TS2322';
		expect(findTerminalLinks(line)).toEqual([pathLink(line, 'a.ts(12,3)', 'a.ts', 12, 3)]);
		const nested = 'src/lib/a.ts(7,1)';
		expect(findTerminalLinks(nested)).toEqual([pathLink(nested, 'src/lib/a.ts(7,1)', 'src/lib/a.ts', 7, 1)]);
	});

	test('区切りの無い名前でも :行 があれば拾う(main.rs:42)', () => {
		const line = '--> main.rs:42:5';
		expect(findTerminalLinks(line)).toEqual([pathLink(line, 'main.rs:42:5', 'main.rs', 42, 5)]);
	});

	test('行の指定の後の句読点も外す(src/lib/a.ts:12:3. → 行 12・桁 3)', () => {
		const line = 'see src/lib/a.ts:12:3.';
		expect(findTerminalLinks(line)).toEqual([pathLink(line, 'src/lib/a.ts:12:3', 'src/lib/a.ts', 12, 3)]);
	});
});

describe('AC-76-31 末尾の . , : ) ] を外す', () => {
	test.each(['.', ',', ':', ')', ']', ').', '),', '].'])('src/a.ts%s → src/a.ts', (tail) => {
		const line = `see src/a.ts${tail}`;
		expect(findTerminalLinks(line)).toEqual([pathLink(line, 'src/a.ts', 'src/a.ts')]);
	});

	test('絶対パス・~/ でも同じ((/Users/a/n.md)・[./a.md]・~/n.md.)', () => {
		expect(findTerminalLinks('(/Users/a/n.md)')).toEqual([pathLink('(/Users/a/n.md)', '/Users/a/n.md', '/Users/a/n.md')]);
		expect(findTerminalLinks('[./a.md]')).toEqual([pathLink('[./a.md]', './a.md', './a.md')]);
		expect(findTerminalLinks('see ~/n.md.')).toEqual([pathLink('see ~/n.md.', '~/n.md', '~/n.md')]);
	});
});

describe("AC-76-31 引用符(' \" `)で囲まれていれば空白を含む名前も拾う", () => {
	test.each([
		["'my notes.md'", 'my notes.md'],
		['"my notes.md"', 'my notes.md'],
		['`my notes.md`', 'my notes.md'],
	])('%s → %s(下線は引用符の内側)', (quoted, path) => {
		const line = `open ${quoted} now`;
		expect(findTerminalLinks(line)).toEqual([pathLink(line, path, path)]);
	});

	test('引用符の中の絶対パス・区切りのある相対パス・日本語', () => {
		for (const [line, path] of [
			["cat '/Users/a/my notes.md'", '/Users/a/my notes.md'],
			['edit "docs/my notes.md"', 'docs/my notes.md'],
			['`docs/メモ 2.md` を作った', 'docs/メモ 2.md'],
		] as const) {
			expect(findTerminalLinks(line), line).toEqual([pathLink(line, path, path)]);
		}
	});

	test('引用符の中の URL は URL のまま(パスとしては拾わない)', () => {
		expect(findTerminalLinks('"https://x.test/a.md"')).toEqual([{ start: 1, text: 'https://x.test/a.md' }]);
	});
});

describe('AC-76-31 拾わないもの', () => {
	test.each(['and/or', '1/2', 'foo', 'a / b', 'this and/or that, 1/2 cup of foo', 'TCP/IP', 'example.com/path', '$ ls -la', ''])(
		'%s → なし',
		(line) => {
			expect(findTerminalLinks(line)).toEqual([]);
		}
	);

	test("引用符で囲まれていても拡張子も区切りも無い語は拾わない('foo'・\"hello world\")", () => {
		expect(findTerminalLinks("echo 'foo'")).toEqual([]);
		expect(findTerminalLinks('say "hello world"')).toEqual([]);
	});

	test('file:・javascript:・ftp: の URL の中のパスも拾わない(AC-76-19 のまま)', () => {
		for (const line of ['file:///x', 'open file:///Users/a/n.md now', 'javascript:alert(1)', 'ftp://x.test/f.md', 'https:// not a url']) {
			expect(findTerminalLinks(line), line).toEqual([]);
		}
	});

	test('http(s) の URL の中のパス(/a.md・/パス)はパスとして重ねない', () => {
		expect(findTerminalLinks('see https://x.test/docs/a.md')).toEqual([{ start: 4, text: 'https://x.test/docs/a.md' }]);
		expect(findTerminalLinks('日本語の行 https://例え.テスト/パス')).toEqual([{ start: 6, text: 'https://例え.テスト/パス' }]);
	});
});

// ---------------------------------------------------------------------------
// AC-76-32 開き先(契約13・見直し後の 3・4)
// ---------------------------------------------------------------------------

const LOCAL: TerminalLinkContext = { rootUri: 'file:///Users/a/notes', baseDir: '/Users/a/notes', home: '/Users/a' };
const SSH: TerminalLinkContext = { rootUri: 'ssh://alice@host:2222/srv/notes', baseDir: '/srv/notes', home: '/home/alice' };

describe('AC-76-32 resolveTerminalLink: root の配下 → 同じ窓(inside)', () => {
	test('絶対パス・./・区切りのある相対パスは root の配下なら inside(URI は root と同じ scheme)', () => {
		expect(resolveTerminalLink({ path: '/Users/a/notes/n.md' }, LOCAL)).toEqual({ kind: 'inside', uri: 'file:///Users/a/notes/n.md' });
		expect(resolveTerminalLink({ path: './sub/a.md' }, LOCAL)).toEqual({ kind: 'inside', uri: 'file:///Users/a/notes/sub/a.md' });
		expect(resolveTerminalLink({ path: 'docs/メモ.md' }, LOCAL)).toEqual({ kind: 'inside', uri: 'file:///Users/a/notes/docs/メモ.md' });
		expect(resolveTerminalLink({ path: 'my notes.md' }, LOCAL)).toEqual({ kind: 'inside', uri: 'file:///Users/a/notes/my notes.md' });
	});

	test('行と桁をそのまま渡す', () => {
		expect(resolveTerminalLink({ path: 'src/lib/a.ts', line: 12, column: 3 }, LOCAL)).toEqual({
			kind: 'inside',
			uri: 'file:///Users/a/notes/src/lib/a.ts',
			line: 12,
			column: 3,
		});
		const plan = resolveTerminalLink({ path: 'src/lib/a.ts', line: 7 }, LOCAL);
		expect(plan).toEqual({ kind: 'inside', uri: 'file:///Users/a/notes/src/lib/a.ts', line: 7 });
		expect((plan as { column?: number }).column).toBeUndefined();
	});

	test('findTerminalLinks のパスのリンクをそのまま渡せる', () => {
		const [link] = pathLinks('src/lib/a.ts:12:3');
		expect(resolveTerminalLink(link as never, LOCAL)).toEqual({ kind: 'inside', uri: 'file:///Users/a/notes/src/lib/a.ts', line: 12, column: 3 });
	});

	test('フォルダのパス(末尾の / は落とす)も inside。ファイルかフォルダかはクリックの後に確かめる', () => {
		expect(resolveTerminalLink({ path: '/Users/a/notes/sub/' }, LOCAL)).toEqual({ kind: 'inside', uri: 'file:///Users/a/notes/sub' });
		expect(resolveTerminalLink({ path: './sub' }, LOCAL)).toEqual({ kind: 'inside', uri: 'file:///Users/a/notes/sub' });
	});

	test('. と .. と連続する / を畳む', () => {
		expect(resolveTerminalLink({ path: './sub/../a.md' }, LOCAL)).toEqual({ kind: 'inside', uri: 'file:///Users/a/notes/a.md' });
		expect(resolveTerminalLink({ path: 'src//./lib/a.ts' }, LOCAL)).toEqual({ kind: 'inside', uri: 'file:///Users/a/notes/src/lib/a.ts' });
	});

	test('root の末尾の / は同じもの', () => {
		expect(resolveTerminalLink({ path: 'a.md' }, { ...LOCAL, rootUri: 'file:///Users/a/notes/' })).toEqual({
			kind: 'inside',
			uri: 'file:///Users/a/notes/a.md',
		});
	});

	test('配下の判定は Go to Path と同じ(大文字小文字の違いは配下・URI は root 側の綴り)', () => {
		const ctx: TerminalLinkContext = { rootUri: 'file:///Users/a/Notes', baseDir: '/Users/a/Notes', home: '/Users/a' };
		expect(resolveTerminalLink({ path: '/users/a/notes/x.md' }, ctx)).toEqual({ kind: 'inside', uri: 'file:///Users/a/Notes/x.md' });
	});
});

describe('AC-76-32 resolveTerminalLink: root の外 → 新しい窓(outside。Go to Path と同じ材料)', () => {
	test('絶対パス・../ で root の外へ出るもの', () => {
		expect(resolveTerminalLink({ path: '/etc/hosts' }, LOCAL)).toEqual({
			kind: 'outside',
			uri: 'file:///etc/hosts',
			parentUri: 'file:///etc',
			name: 'hosts',
		});
		expect(resolveTerminalLink({ path: '../other/x.md', line: 4 }, LOCAL)).toEqual({
			kind: 'outside',
			uri: 'file:///Users/a/other/x.md',
			parentUri: 'file:///Users/a/other',
			name: 'x.md',
			line: 4,
		});
	});

	test('前方一致の罠(/Users/a/notes-other)は外', () => {
		expect(resolveTerminalLink({ path: '/Users/a/notes-other/x.md' }, LOCAL)).toEqual({
			kind: 'outside',
			uri: 'file:///Users/a/notes-other/x.md',
			parentUri: 'file:///Users/a/notes-other',
			name: 'x.md',
		});
	});
});

describe('AC-76-32 resolveTerminalLink: 基準のフォルダ(起動したフォルダ/tmux の pane_current_path)と ~', () => {
	test('相対パスは baseDir を基準にする(Open in Terminal のフォルダ・tmux の今のフォルダ)', () => {
		const sub: TerminalLinkContext = { ...LOCAL, baseDir: '/Users/a/notes/sub' };
		expect(resolveTerminalLink({ path: 'a.md' }, sub)).toEqual({ kind: 'inside', uri: 'file:///Users/a/notes/sub/a.md' });
		expect(resolveTerminalLink({ path: './b/c.md' }, sub)).toEqual({ kind: 'inside', uri: 'file:///Users/a/notes/sub/b/c.md' });
		const pane: TerminalLinkContext = { ...LOCAL, baseDir: '/Users/a/notes/deep/er' };
		expect(resolveTerminalLink({ path: '../x.md' }, pane)).toEqual({ kind: 'inside', uri: 'file:///Users/a/notes/deep/x.md' });
		// tmux のペインが root の外にいれば、相対パスも root の外
		const outsidePane: TerminalLinkContext = { ...LOCAL, baseDir: '/tmp/work' };
		expect(resolveTerminalLink({ path: 'src/a.ts' }, outsidePane)).toEqual({
			kind: 'outside',
			uri: 'file:///tmp/work/src/a.ts',
			parentUri: 'file:///tmp/work/src',
			name: 'a.ts',
		});
	});

	test('絶対パスは baseDir に左右されない', () => {
		const sub: TerminalLinkContext = { ...LOCAL, baseDir: '/Users/a/notes/sub' };
		expect(resolveTerminalLink({ path: '/Users/a/notes/n.md' }, sub)).toEqual({ kind: 'inside', uri: 'file:///Users/a/notes/n.md' });
	});

	test('手元のターミナルの ~/ は手元のホーム', () => {
		expect(resolveTerminalLink({ path: '~/notes/n.md' }, LOCAL)).toEqual({ kind: 'inside', uri: 'file:///Users/a/notes/n.md' });
		expect(resolveTerminalLink({ path: '~/n.md' }, LOCAL)).toEqual({
			kind: 'outside',
			uri: 'file:///Users/a/n.md',
			parentUri: 'file:///Users/a',
			name: 'n.md',
		});
	});
});

describe('AC-76-32 resolveTerminalLink: ssh のターミナル → 同じ接続先の ssh:// URI', () => {
	test('配下は同じ接続先の ssh:// で inside(user・port もそのまま)', () => {
		expect(resolveTerminalLink({ path: '/srv/notes/a.md' }, SSH)).toEqual({ kind: 'inside', uri: 'ssh://alice@host:2222/srv/notes/a.md' });
		expect(resolveTerminalLink({ path: 'docs/b.md', line: 7 }, SSH)).toEqual({
			kind: 'inside',
			uri: 'ssh://alice@host:2222/srv/notes/docs/b.md',
			line: 7,
		});
	});

	test('外は同じ接続先の ssh:// で outside', () => {
		expect(resolveTerminalLink({ path: '/etc/hosts' }, SSH)).toEqual({
			kind: 'outside',
			uri: 'ssh://alice@host:2222/etc/hosts',
			parentUri: 'ssh://alice@host:2222/etc',
			name: 'hosts',
		});
	});

	test('~/ は接続先のホーム。分からなければ(null)not-found(手元のホームで解かない)', () => {
		expect(resolveTerminalLink({ path: '~/x.md' }, SSH)).toEqual({
			kind: 'outside',
			uri: 'ssh://alice@host:2222/home/alice/x.md',
			parentUri: 'ssh://alice@host:2222/home/alice',
			name: 'x.md',
		});
		expect(resolveTerminalLink({ path: '~/x.md' }, { ...SSH, home: null })).toEqual({ kind: 'not-found' });
	});

	test('エイリアスの root(ssh://work/srv)でも同じ接続先', () => {
		const ctx: TerminalLinkContext = { rootUri: 'ssh://work/srv', baseDir: '/srv', home: null };
		expect(resolveTerminalLink({ path: 'a.md' }, ctx)).toEqual({ kind: 'inside', uri: 'ssh://work/srv/a.md' });
	});
});

// ---------------------------------------------------------------------------
// AC-76-34 OSC 8 の行き先(見直し後の 7)— 純関数の分
// ---------------------------------------------------------------------------

const HOST = { localHostName: 'yutani-mac.local' };

describe('AC-76-34 classifyOsc8Link: http(s) → ブラウザ', () => {
	test.each(['https://example.com/a?b=1#c', 'http://x.test/'])('%s', (uri) => {
		expect(classifyOsc8Link(uri, HOST)).toEqual({ kind: 'browser', url: uri });
	});
});

describe('AC-76-34 classifyOsc8Link: 手元扱いのホストの file:// → パス', () => {
	test('ホストが空・localhost・この Mac のホスト名', () => {
		expect(classifyOsc8Link('file:///Users/a/n.md', HOST)).toEqual({ kind: 'path', path: '/Users/a/n.md' });
		expect(classifyOsc8Link('file://localhost/Users/a/n.md', HOST)).toEqual({ kind: 'path', path: '/Users/a/n.md' });
		expect(classifyOsc8Link('file://yutani-mac.local/Users/a/n.md', HOST)).toEqual({ kind: 'path', path: '/Users/a/n.md' });
	});

	test('ホスト名は大文字小文字を区別しない', () => {
		expect(classifyOsc8Link('file://Yutani-Mac.local/Users/a/n.md', HOST)).toEqual({ kind: 'path', path: '/Users/a/n.md' });
		expect(classifyOsc8Link('file://LOCALHOST/Users/a/n.md', HOST)).toEqual({ kind: 'path', path: '/Users/a/n.md' });
	});

	test('パーセント復号する(空白・日本語)', () => {
		expect(classifyOsc8Link('file:///Users/a/my%20notes/%E3%83%A1%E3%83%A2.md', HOST)).toEqual({
			kind: 'path',
			path: '/Users/a/my notes/メモ.md',
		});
	});

	test('#L12 と末尾の :12 を行にする。ほかのフラグメントは捨てる', () => {
		expect(classifyOsc8Link('file:///Users/a/n.md#L12', HOST)).toEqual({ kind: 'path', path: '/Users/a/n.md', line: 12 });
		expect(classifyOsc8Link('file:///Users/a/n.md:12', HOST)).toEqual({ kind: 'path', path: '/Users/a/n.md', line: 12 });
		expect(classifyOsc8Link('file:///Users/a/my%20notes.md#L3', HOST)).toEqual({ kind: 'path', path: '/Users/a/my notes.md', line: 3 });
		const plain = classifyOsc8Link('file:///Users/a/n.md#intro', HOST);
		expect(plain).toEqual({ kind: 'path', path: '/Users/a/n.md' });
		expect((plain as { line?: number }).line).toBeUndefined();
	});

	test('この Mac のホスト名は引数で決まる(環境に依らない)', () => {
		expect(classifyOsc8Link('file://other-mac.local/Users/a/n.md', { localHostName: 'other-mac.local' })).toEqual({
			kind: 'path',
			path: '/Users/a/n.md',
		});
		expect(classifyOsc8Link('file://yutani-mac.local/Users/a/n.md', { localHostName: 'other-mac.local' })).toEqual({ kind: 'ignore' });
	});

	test('ssh のターミナルでは、返したパスを接続先のパスとして開く(resolveTerminalLink と組み合わせ)', () => {
		const target = classifyOsc8Link('file://localhost/srv/notes/a.md#L5', HOST);
		expect(target).toEqual({ kind: 'path', path: '/srv/notes/a.md', line: 5 });
		expect(resolveTerminalLink(target as never, SSH)).toEqual({ kind: 'inside', uri: 'ssh://alice@host:2222/srv/notes/a.md', line: 5 });
	});
});

describe('AC-76-34 classifyOsc8Link: ほかは開かない', () => {
	test.each([
		'file://other-host/Users/a/n.md',
		'javascript:alert(1)',
		'JavaScript:alert(1)',
		'data:text/html,<script>alert(1)</script>',
		'vscode://file/Users/a/n.md',
		'ftp://x.test/f',
		'mailto:a@b.test',
		'ssh://host/srv/a.md',
		'',
		'not a uri',
	])('%s → ignore', (uri) => {
		expect(classifyOsc8Link(uri, HOST)).toEqual({ kind: 'ignore' });
	});
});
