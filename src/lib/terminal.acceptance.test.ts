/**
 * @vitest-environment node
 *
 * (DOM を使わない。`transformWithEsbuild`(vite 同梱の esbuild)は jsdom の TextEncoder が返す Uint8Array を受け付けず読み込みで落ちるため、
 *  このファイルは node 環境で走らせる=2026-12-01 implementer の報告・オーケストレーターの指示)
 *
 * 要件76(ターミナル)段階1a の受け入れテスト — フロントの純関数とソース走査(docs/requirements/req-76.md)。
 * (AC-76-17 依存・AC-76-18 テーマ・AC-76-19 URL のリンク(純関数の分)・AC-76-23 遅延読み込み・AC-76-25 文言・
 *  契約9 の貼り付けの関数と Karabiner の回避(`isCommandKeyAlone`)・契約10 の定数・契約11 の文字の大きさ・
 *  周回0 で見つかった ES2021 のビルドの基準。部品の配線は `src/components/TerminalView.wiring.test.ts`)
 *
 * ## 確定契約(implementer はこれに従う。名前は試作 `spike/req-76` の `src/lib/terminal.ts` に合わせた)
 *
 * ```ts
 * // --- src/lib/terminal.ts(新規)
 * export const TERMINAL_FONT_FAMILY = '"HackGen35 Console", ui-monospace, "SF Mono", Menlo, monospace';   // 契約10(2026-12-03 改定)
 * export const TERMINAL_FONT_SIZE = 14;            // 倍率 1.0 のときの px(契約10。2026-12-03 に 13 から改めた)
 * export const TERMINAL_SCROLLBACK = 10_000;       // 契約8・(m)
 * export const TERMINAL_START_FAILURE_PREFIX = 'Could not start a terminal: ';   // 契約3(欄の中の 1 行)
 * export function terminalFontSize(zoomPercent: number): number;   // 14 × 倍率(要件#36 の % 表記: 100 = 1.0)。契約11
 * export interface XtermModules { Terminal; FitAddon; SearchAddon; WebglAddon; Unicode11Addon }
 * export async function loadXterm(): Promise<XtermModules>;   // 動的 import(契約8)。版の別名(xterm-beta*)は無い
 * export const TERMINAL_TOKEN_NAMES: readonly string[];       // 21 名の `--color-terminal-*`
 * export function terminalTheme(readVar: (name: string) => string): ITheme;   // 契約10。空の値は入れない
 * export interface TerminalLink { start: number; text: string }
 * export function findTerminalLinks(line: string): TerminalLink[];   // 段階1=http(s) だけ(契約13)
 * export function pasteToTerminal(term: Pick<Terminal, 'paste'>, text: string): void;   // 契約9=xterm の paste(ブラケットペーストは xterm が括る)
 * export function isCommandKeyAlone(event: Pick<KeyboardEvent, 'type' | 'key'>): boolean;   // Command 単独の keydown
 * export function exitLine(code: number): string;   // `[Process exited with code ${code}]`
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-01)
 * - `terminal_env` など Rust 側の契約は `src-tauri/tests/acceptance_req76.rs`。本ファイルは TS 側だけ
 * - 貼り付けの関数は xterm.js の `paste()` に委ねる形で固定した(ブラケットペーストの有効/無効は xterm.js が端末の状態(DECSET 2004)
 *   から判断して括る。自前で括ると xterm.js の判断と二重になる)。ここでは「`paste` を 1 回呼び、直接 `terminal_write` に行かない」を見る
 * - `@xterm/addon-unicode11` の版は 2026-12-01 の `pnpm view` の安定版 0.9.0 を完全一致で固定(由谷承認)
 * - ES2021 の確認は vite.config.js の `build.target` を読み、その target で vite 同梱の esbuild に xterm.js と同じ形の
 *   `||=` を変換させて `||=` が残ることを見る(ES2020 では `void 0||(i={})` に崩れる=周回0 の見つかったこと)
 * - 色のリテラルの検出は要件#7 の `theme.acceptance.test.ts` と同じ(hex・色関数・<style> の名前色)。script 側は hex と色関数だけ
 *   (`'red'` はトークン名の対応表に出るので名前色は見ない)
 *
 * ## 判断の記録(test-writer 2026-12-03)— 要件76 契約10 を改めた(2026-12-03 由谷指示「ターミナルのフォントを iTerm に合わせて」)
 * - フォントのスタックの先頭に `"HackGen35 Console"` を足し、基準の文字の大きさを 13px → 14px に改めた。`terminalFontSize` の期待値も 14 × 倍率に直した
 *   (契約10・契約11 の定数の値だけの改定。関数の形と名前は変えていない)
 * - フォント名は由谷の iTerm2 のプロファイルの表示名(PostScript 名 HackGen35Console-Regular ではなく family 名)で固定した。
 *   CSS の font-family は family 名で引くため。入っていない Mac では次の ui-monospace / SF Mono に落ちる(契約10 の文言どおり)
 * - 行間と文字の間隔(lineHeight 1.0・letterSpacing 0=xterm.js の既定)は定数を新設せず、部品の Terminal のオプションで固定する
 *   (`TerminalView.wiring.test.ts` の契約10 のケース)。ここでは定数の値だけを見る
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { transformWithEsbuild } from 'vite';

import {
	TERMINAL_FONT_FAMILY,
	TERMINAL_FONT_SIZE,
	TERMINAL_SCROLLBACK,
	TERMINAL_START_FAILURE_PREFIX,
	TERMINAL_TOKEN_NAMES,
	exitLine,
	findTerminalLinks,
	isCommandKeyAlone,
	pasteToTerminal,
	terminalFontSize,
	terminalTheme,
} from './terminal';

const REPO_ROOT = resolve(__dirname, '../..');
const read = (rel: string) => readFileSync(resolve(REPO_ROOT, rel), 'utf8');

const TERMINAL_VIEW = 'src/components/TerminalView.svelte';
const TERMINAL_TS = 'src/lib/terminal.ts';

/** 契約10 の 21 名(xterm.js の ITheme の鍵 → トークン名)。 */
const THEME_KEYS: ReadonlyArray<[string, string]> = [
	['background', '--color-terminal-background'],
	['foreground', '--color-terminal-foreground'],
	['cursor', '--color-terminal-cursor'],
	['cursorAccent', '--color-terminal-cursor-accent'],
	['selectionBackground', '--color-terminal-selection'],
	['black', '--color-terminal-black'],
	['red', '--color-terminal-red'],
	['green', '--color-terminal-green'],
	['yellow', '--color-terminal-yellow'],
	['blue', '--color-terminal-blue'],
	['magenta', '--color-terminal-magenta'],
	['cyan', '--color-terminal-cyan'],
	['white', '--color-terminal-white'],
	['brightBlack', '--color-terminal-bright-black'],
	['brightRed', '--color-terminal-bright-red'],
	['brightGreen', '--color-terminal-bright-green'],
	['brightYellow', '--color-terminal-bright-yellow'],
	['brightBlue', '--color-terminal-bright-blue'],
	['brightMagenta', '--color-terminal-bright-magenta'],
	['brightCyan', '--color-terminal-bright-cyan'],
	['brightWhite', '--color-terminal-bright-white'],
];
const TOKEN_NAMES = THEME_KEYS.map(([, token]) => token);

// ---------------------------------------------------------------------------
// helpers(ソース走査)
// ---------------------------------------------------------------------------

function walk(dir: string, out: string[] = []): string[] {
	for (const name of readdirSync(dir)) {
		const p = join(dir, name);
		if (statSync(p).isDirectory()) walk(p, out);
		else out.push(p);
	}
	return out;
}

function sourceFiles(): string[] {
	return walk(resolve(REPO_ROOT, 'src'))
		.filter((p) => /\.(ts|svelte|js)$/.test(p))
		.filter((p) => !/\.(test|spec)\.ts$/.test(p) && !p.includes('__fixtures__') && !p.endsWith('.d.ts'))
		.map((p) => p.slice(REPO_ROOT.length + 1));
}

function stripCssComments(css: string): string {
	return css.replace(/\/\*[\s\S]*?\*\//g, ' ');
}

function stripJsComments(code: string): string {
	return code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');
}

function styleBlockOf(source: string): string {
	const m = source.match(/<style[^>]*>([\s\S]*?)<\/style>/);
	return m ? stripCssComments(m[1]) : '';
}

function scriptBlockOf(source: string): string {
	const m = source.match(/<script[^>]*>([\s\S]*?)<\/script>/);
	return m ? stripJsComments(m[1]) : '';
}

function markupOf(source: string): string {
	return source
		.replace(/<script[^>]*>[\s\S]*?<\/script>/g, '')
		.replace(/<style[^>]*>[\s\S]*?<\/style>/g, '')
		.replace(/<!--[\s\S]*?-->/g, '');
}

type Decl = { prop: string; value: string };

function declarationsOf(css: string): Decl[] {
	const out: Decl[] = [];
	const re = /([-\w]+)\s*:\s*([^{};]+)(?=[;}])/g;
	for (let m = re.exec(css); m !== null; m = re.exec(css)) out.push({ prop: m[1], value: m[2].trim() });
	return out;
}

const HEX_RE = /#[0-9a-fA-F]{3,8}\b/;
const COLOR_FUNCTION_RE = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)\s*\(/i;
/** 要件#7 の禁止リストから、CSS でよく使われる名前色(短い抜粋。全リストは theme.acceptance.test.ts)。 */
const NAMED_COLORS = new Set([
	'black', 'white', 'red', 'green', 'blue', 'yellow', 'magenta', 'cyan', 'gray', 'grey', 'silver', 'orange', 'purple',
	'navy', 'teal', 'maroon', 'olive', 'lime', 'aqua', 'fuchsia', 'whitesmoke', 'gainsboro', 'lightgray', 'lightgrey',
	'darkgray', 'darkgrey', 'dimgray', 'dimgrey', 'crimson', 'tomato', 'gold', 'khaki', 'ivory', 'snow', 'linen', 'beige',
]);

function valueTokens(value: string): string[] {
	return value.split(/[\s,()/'"]+/).filter((t) => t.length > 0);
}

function hasCjk(s: string): boolean {
	return /[぀-ヿ㐀-䶿一-鿿＀-￯]/.test(s);
}

/** theme.css の最初の `:root { … }`(ライトの値)の宣言。 */
function rootDeclarations(css: string): Map<string, string> {
	const stripped = stripCssComments(css);
	const m = stripped.match(/:root\s*\{([^}]*)\}/);
	const out = new Map<string, string>();
	for (const d of declarationsOf(m ? m[1] : '')) out.set(d.prop, d.value);
	return out;
}

// ---------------------------------------------------------------------------
// AC-76-17 依存(契約17)
// ---------------------------------------------------------------------------

/** 段階1a の前(main 08f10f6・2026-12-01)の dependencies の 35 名。 */
const DEPENDENCIES_BEFORE_REQ76 = [
	'@codemirror/commands', '@codemirror/language', '@codemirror/language-data', '@codemirror/state', '@codemirror/view',
	'@lezer/highlight', '@shikijs/rehype', '@tauri-apps/api', '@tauri-apps/plugin-dialog', '@tauri-apps/plugin-opener',
	'mdast-util-to-markdown', 'mdast-util-to-string', 'mermaid',
	'prosemirror-commands', 'prosemirror-dropcursor', 'prosemirror-gapcursor', 'prosemirror-history', 'prosemirror-inputrules',
	'prosemirror-keymap', 'prosemirror-model', 'prosemirror-schema-list', 'prosemirror-state', 'prosemirror-tables',
	'prosemirror-transform', 'prosemirror-view',
	'rehype-parse', 'rehype-raw', 'rehype-sanitize', 'rehype-stringify', 'remark-gfm', 'remark-parse', 'remark-rehype',
	'three', 'unified', 'unist-util-visit',
];
/** 要件76 の 5 つ(由谷決定 2026-12-01・完全一致の版)。 */
const XTERM_DEPENDENCIES: Record<string, string> = {
	'@xterm/xterm': '6.0.0',
	'@xterm/addon-fit': '0.11.0',
	'@xterm/addon-search': '0.16.0',
	'@xterm/addon-webgl': '0.19.0',
	'@xterm/addon-unicode11': '0.9.0',
};
const DEV_DEPENDENCIES_BEFORE_REQ76 = [
	'@sveltejs/adapter-static', '@sveltejs/kit', '@sveltejs/vite-plugin-svelte', '@tauri-apps/cli', '@testing-library/svelte',
	'@testing-library/user-event', '@types/hast', '@types/mdast', '@types/node', '@types/three', '@wdio/cli', '@wdio/globals',
	'@wdio/local-runner', '@wdio/mocha-framework', '@wdio/spec-reporter', 'expect-webdriverio', 'happy-dom', 'jsdom', 'shiki',
	'svelte', 'svelte-check', 'tsx', 'typescript', 'vite', 'vitest', 'webdriverio',
];

describe('AC-76-17 依存(契約17): package.json の dependencies = 登録時点 + xterm.js の 5 つ(完全一致の版)', () => {
	const pkg = JSON.parse(read('package.json')) as { dependencies: Record<string, string>; devDependencies: Record<string, string> };

	test('dependencies のキー= 35 + 5 = 40', () => {
		expect(Object.keys(pkg.dependencies).sort()).toEqual([...DEPENDENCIES_BEFORE_REQ76, ...Object.keys(XTERM_DEPENDENCIES)].sort());
	});

	test('5 つの版は ^ や ~ の無い完全一致(6.0.0 / 0.11.0 / 0.16.0 / 0.19.0 / 0.9.0)', () => {
		for (const [name, version] of Object.entries(XTERM_DEPENDENCIES)) {
			expect(pkg.dependencies[name], name).toBe(version);
			expect(pkg.dependencies[name], `${name} is pinned exactly`).toMatch(/^\d+\.\d+\.\d+$/);
		}
	});

	test('devDependencies は不変', () => {
		expect(Object.keys(pkg.devDependencies).sort()).toEqual([...DEV_DEPENDENCIES_BEFORE_REQ76].sort());
	});

	test('足さないもの(契約17): web-links・clipboard(OSC 52)・serialize・試作だけの別名 xterm-beta*', () => {
		const all = { ...pkg.dependencies, ...pkg.devDependencies };
		for (const name of ['@xterm/addon-web-links', '@xterm/addon-clipboard', '@xterm/addon-serialize', '@xterm/addon-image', '@xterm/addon-attach']) {
			expect(all[name], name).toBeUndefined();
		}
		expect(Object.keys(all).filter((n) => n.startsWith('xterm-beta'))).toEqual([]);
		expect(Object.values(all).filter((v) => v.includes('beta'))).toEqual([]);
		expect(existsSync(resolve(REPO_ROOT, 'src/lib/xterm-beta.d.ts')), 'the spike\'s alias typings are gone').toBe(false);
	});
});

// ---------------------------------------------------------------------------
// ビルドの基準(周回0 の見つかったこと・2026-12-01 由谷承認): ES2021
// ---------------------------------------------------------------------------

describe('ビルドの基準(周回0・由谷承認): vite.config.js の build.target は ES2021 以上で、esbuild が xterm.js の ||= を壊さない', () => {
	const config = read('vite.config.js');

	function configuredTarget(): string[] {
		const m = config.match(/build\s*:\s*\{[\s\S]*?target\s*:\s*(\[[^\]]*\]|['"][^'"]+['"])/);
		expect(m, 'vite.config.js has build.target').not.toBeNull();
		const raw = m![1].trim();
		if (raw.startsWith('[')) return JSON.parse(raw.replace(/'/g, '"').replace(/,\s*]/, ']')) as string[];
		return [raw.replace(/['"]/g, '')];
	}

	test('build.target に es2021(以上)がある', () => {
		const target = configuredTarget().map((t) => t.toLowerCase());
		const es = target.find((t) => /^es(\d{4}|next)$/.test(t));
		expect(es, `an ES baseline in ${JSON.stringify(target)}`).toBeDefined();
		expect(es === 'esnext' || Number(es!.slice(2)) >= 2021, `${es} keeps logical assignment`).toBe(true);
	});

	test('設定の target で esbuild に通すと `||=` が残る(ES2020 なら崩れる=周回0 の症状)', async () => {
		// xterm.js の TypeScript の enum がコンパイルされた形
		const source = 'let r;\n(P=>{P[P.A=0]="A";P[P.B=1]="B"})(r||={});\nexport const E = r;\n';
		const kept = await transformWithEsbuild(source, 'xterm-enum.js', { target: configuredTarget(), minify: false });
		expect(kept.code).toContain('||=');
		expect(kept.code).not.toContain('void 0');
		const lowered = await transformWithEsbuild(source, 'xterm-enum.js', { target: 'es2020', minify: false });
		expect(lowered.code, 'the control: es2020 lowers it').not.toContain('||=');
	});
});

// ---------------------------------------------------------------------------
// AC-76-18 テーマ(契約10)
// ---------------------------------------------------------------------------

describe('AC-76-18 テーマ(契約10): 色は --color-terminal-* のトークンから読む・部品と terminal.ts に色のリテラルを書かない', () => {
	test('TERMINAL_TOKEN_NAMES は 21 名(背景・文字・カーソル 2・選択・ANSI 16)', () => {
		expect([...TERMINAL_TOKEN_NAMES].sort()).toEqual([...TOKEN_NAMES].sort());
		expect(new Set(TERMINAL_TOKEN_NAMES).size).toBe(21);
	});

	test('21 名すべてが theme.css の最初の :root(ライト)に定義され、ダークの組にもある', () => {
		const css = read('src/styles/theme.css');
		const root = rootDeclarations(css);
		for (const token of TOKEN_NAMES) {
			expect(root.has(token), `${token} in :root`).toBe(true);
			expect(root.get(token)!.trim().length, `${token} has a value`).toBeGreaterThan(0);
			const declared = stripCssComments(css).match(new RegExp(`${token.replace(/[-]/g, '\\-')}\\s*:`, 'g')) ?? [];
			expect(declared.length, `${token} is declared for light and dark (and print)`).toBeGreaterThanOrEqual(3);
		}
	});

	test('themes/default.json の light と dark に 21 名(-- 無し)の値がある', () => {
		const json = JSON.parse(read('themes/default.json')) as { light: Record<string, string>; dark: Record<string, string>; common?: Record<string, string> };
		for (const token of TOKEN_NAMES) {
			const key = token.replace(/^--/, '');
			const light = json.light[key] ?? json.common?.[key];
			const dark = json.dark[key] ?? json.common?.[key];
			expect(light, `${key} light`).toBeTruthy();
			expect(dark, `${key} dark`).toBeTruthy();
		}
	});

	test('terminalTheme(readVar) は 21 の鍵をトークンから埋める(値はそのまま・前後の空白は落とす)', () => {
		const vars = new Map(TOKEN_NAMES.map((t, i) => [t, ` rgb(${i}, ${i + 1}, ${i + 2}) `]));
		const asked: string[] = [];
		const theme = terminalTheme((name) => {
			asked.push(name);
			return vars.get(name) ?? '';
		}) as Record<string, string>;
		for (const [key, token] of THEME_KEYS) {
			expect(theme[key], key).toBe(vars.get(token)!.trim());
		}
		expect(Object.keys(theme).sort()).toEqual(THEME_KEYS.map(([k]) => k).sort());
		expect([...new Set(asked)].sort()).toEqual([...TOKEN_NAMES].sort());
	});

	test('terminalTheme は空のトークンを鍵ごと省く(xterm.js の既定に任せる)', () => {
		const theme = terminalTheme((name) => (name === '--color-terminal-background' ? '#fff' : '')) as Record<string, string>;
		expect(theme).toEqual({ background: '#fff' });
	});

	test('TerminalView.svelte の <style> に hex・色関数・名前色の直書きが無い(全部 var(--…))', () => {
		const style = styleBlockOf(read(TERMINAL_VIEW));
		expect(style.length, 'the component has a <style>').toBeGreaterThan(0);
		const decls = declarationsOf(style);
		expect(decls.filter((d) => HEX_RE.test(d.value)).map((d) => `${d.prop}: ${d.value}`), 'hex').toEqual([]);
		expect(decls.filter((d) => COLOR_FUNCTION_RE.test(d.value)).map((d) => `${d.prop}: ${d.value}`), 'rgb()/hsl()').toEqual([]);
		expect(
			decls.filter((d) => valueTokens(d.value).some((t) => NAMED_COLORS.has(t.toLowerCase()))).map((d) => `${d.prop}: ${d.value}`),
			'named colours'
		).toEqual([]);
		expect(style).toMatch(/var\(--color-terminal-background\)/);
	});

	test('TerminalView.svelte の script と markup・terminal.ts に hex と色関数のリテラルが無い', () => {
		const view = read(TERMINAL_VIEW);
		for (const [label, code] of [
			['TerminalView <script>', scriptBlockOf(view)],
			['TerminalView markup', markupOf(view)],
			['terminal.ts', stripJsComments(read(TERMINAL_TS))],
		] as const) {
			const codeWithoutDirectives = code.replace(/\{[#:/@][a-z]+/g, ' ');
			expect(codeWithoutDirectives.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [], `${label}: hex`).toEqual([]);
			expect(codeWithoutDirectives.match(/\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color-mix|light-dark)\s*\(/g) ?? [], `${label}: colour functions`).toEqual([]);
		}
	});

	// 要件76 契約10 を改めた(2026-12-03 由谷指示): HackGen35 Console を先頭に・13px → 14px
	test('契約10 の定数: 等幅のスタック(先頭は HackGen35 Console)・14px・スクロールバック 10,000', () => {
		expect(TERMINAL_FONT_FAMILY).toBe('"HackGen35 Console", ui-monospace, "SF Mono", Menlo, monospace');
		expect(TERMINAL_FONT_SIZE).toBe(14);
		expect(TERMINAL_SCROLLBACK).toBe(10_000);
	});

	// 要件76 契約10 を改めた(2026-12-03 由谷指示): Web フォントは足さない(Mac に入っているフォントを名前で呼ぶだけ)
	test('契約10: HackGen35 Console は名前で呼ぶだけで、Web フォント(@font-face の規則・フォントのファイル)を足さない', () => {
		const all = walk(resolve(REPO_ROOT, 'src')).map((p) => p.slice(REPO_ROOT.length + 1));
		const fontFiles = all.filter((p) => /\.(woff2?|ttf|otf)$/i.test(p));
		const fontFaces = all
			.filter((p) => /\.(css|svelte|ts|js)$/.test(p) && !/\.(test|spec)\.ts$/.test(p))
			.filter((p) => /@font-face\s*\{/.test(stripCssComments(stripJsComments(read(p)))));
		expect(fontFiles, 'フォントのファイルを src/ に置かない').toEqual([]);
		expect(fontFaces, '@font-face の規則で HackGen を定義しない').toEqual([]);
	});
});

// ---------------------------------------------------------------------------
// AC-76-22 拡大縮小(契約11)— 純関数の分
// ---------------------------------------------------------------------------

// 要件76 契約10 を改めた(2026-12-03 由谷指示): 基準が 13px → 14px になったので期待値は 14 × 倍率
describe('AC-76-22 拡大縮小(契約11): 文字の大きさ = 14 × 本文の倍率', () => {
	test('terminalFontSize(100) = 14・(150) = 21・(50) = 7・(300) = 42・(110) = 15.4', () => {
		expect(terminalFontSize(100)).toBe(14);
		expect(terminalFontSize(150)).toBe(21);
		expect(terminalFontSize(50)).toBe(7);
		expect(terminalFontSize(300)).toBe(42);
		expect(terminalFontSize(110)).toBeCloseTo(15.4, 5);
	});

	test('terminalFontSize(100) は TERMINAL_FONT_SIZE そのもの(基準の定数と関数がずれない)', () => {
		expect(terminalFontSize(100)).toBe(TERMINAL_FONT_SIZE);
	});
});

// ---------------------------------------------------------------------------
// AC-76-19 URL のリンク(契約13・段階1)— 純関数の分
// ---------------------------------------------------------------------------

describe('AC-76-19 URL のリンク(契約13・段階1): findTerminalLinks は http(s) だけを拾い、末尾の句読点を外す', () => {
	test('`see https://example.com/a?b=1).` → https://example.com/a?b=1(末尾の `)` と `.` を外す)', () => {
		expect(findTerminalLinks('see https://example.com/a?b=1).')).toEqual([{ start: 4, text: 'https://example.com/a?b=1' }]);
	});

	test('http:// も拾う・1 行に複数', () => {
		const links = findTerminalLinks('a http://x.test/p, then https://y.test:8443/q#frag;');
		expect(links.map((l) => l.text)).toEqual(['http://x.test/p', 'https://y.test:8443/q#frag']);
		expect(links.map((l) => l.start)).toEqual([2, 24]);
	});

	test('括弧が釣り合っているときは `)` を残す(Wikipedia 型)', () => {
		expect(findTerminalLinks('https://en.wikipedia.org/wiki/Foo_(bar)').map((l) => l.text)).toEqual(['https://en.wikipedia.org/wiki/Foo_(bar)']);
		expect(findTerminalLinks('(https://example.com/x)').map((l) => l.text)).toEqual(['https://example.com/x']);
	});

	test('末尾の `,` `:` `;` `]` `\'` `!` `?` も外す', () => {
		for (const tail of [',', ':', ';', ']', "'", '!', '?', '.)', ').', '",']) {
			expect(findTerminalLinks(`see https://example.com/a${tail}`).map((l) => l.text), tail).toEqual(['https://example.com/a']);
		}
	});

	test('file:・javascript:・ftp:・mailto:・裸のドメインは拾わない', () => {
		for (const line of ['file:///x', 'open file:///Users/a/n.md now', 'javascript:alert(1)', 'ftp://x.test/f', 'mailto:a@b.test', 'example.com/path', 'www.example.com', 'https:// not a url', 'https://']) {
			expect(findTerminalLinks(line), line).toEqual([]);
		}
	});

	test('空行・URL の無い行は空', () => {
		expect(findTerminalLinks('')).toEqual([]);
		expect(findTerminalLinks('$ ls -la')).toEqual([]);
		expect(findTerminalLinks('日本語の行 https://例え.テスト/パス')).toEqual([{ start: 6, text: 'https://例え.テスト/パス' }]);
	});
});

// ---------------------------------------------------------------------------
// 契約9 貼り付けの関数・Karabiner の回避(isCommandKeyAlone)
// ---------------------------------------------------------------------------

describe('契約9: pasteToTerminal は xterm.js の paste を 1 回呼ぶ(ブラケットペーストは xterm.js が括る)', () => {
	test('paste(text) が 1 回・text はそのまま・write には行かない', () => {
		const term = { paste: vi.fn(), write: vi.fn(), input: vi.fn() };
		pasteToTerminal(term, 'echo "hi"\nls\n');
		expect(term.paste).toHaveBeenCalledTimes(1);
		expect(term.paste).toHaveBeenCalledWith('echo "hi"\nls\n');
		expect(term.write).not.toHaveBeenCalled();
		expect(term.input).not.toHaveBeenCalled();
	});

	test('空文字でも paste を呼ぶ(判断は xterm.js に任せる)・日本語と制御文字は変えない', () => {
		const term = { paste: vi.fn() };
		pasteToTerminal(term, '');
		pasteToTerminal(term, 'メモ\t\x1b[200~x');
		expect(term.paste.mock.calls).toEqual([[''], ['メモ\t\x1b[200~x']]);
	});
});

describe('契約9・周回0 の回帰: isCommandKeyAlone は Command 単独の keydown だけ(Karabiner の英数で二重に入らない)', () => {
	test('keydown Meta(左右・変換中・変換中でない)→ true', () => {
		expect(isCommandKeyAlone({ type: 'keydown', key: 'Meta' })).toBe(true);
		expect(isCommandKeyAlone({ type: 'keydown', key: 'Meta', code: 'MetaLeft', keyCode: 91, metaKey: true, isComposing: true } as KeyboardEvent)).toBe(true);
		expect(isCommandKeyAlone({ type: 'keydown', key: 'Meta', code: 'MetaRight', keyCode: 93, metaKey: true, isComposing: false } as KeyboardEvent)).toBe(true);
	});

	test('keyup Meta・keypress・Command + 文字・Shift / Control / Option 単独・Process(229)→ false', () => {
		expect(isCommandKeyAlone({ type: 'keyup', key: 'Meta' })).toBe(false);
		expect(isCommandKeyAlone({ type: 'keypress', key: 'Meta' })).toBe(false);
		expect(isCommandKeyAlone({ type: 'keydown', key: 'k', metaKey: true } as KeyboardEvent)).toBe(false);
		expect(isCommandKeyAlone({ type: 'keydown', key: 'v', metaKey: true } as KeyboardEvent)).toBe(false);
		expect(isCommandKeyAlone({ type: 'keydown', key: 'Shift' })).toBe(false);
		expect(isCommandKeyAlone({ type: 'keydown', key: 'Control' })).toBe(false);
		expect(isCommandKeyAlone({ type: 'keydown', key: 'Alt' })).toBe(false);
		expect(isCommandKeyAlone({ type: 'keydown', key: 'Process', keyCode: 229, isComposing: true } as KeyboardEvent)).toBe(false);
		expect(isCommandKeyAlone({ type: 'keydown', key: 'a', isComposing: true } as KeyboardEvent)).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// AC-76-25 文言(契約3・7・要件#51)— TS 側
// ---------------------------------------------------------------------------

describe('AC-76-25 文言(英語・値で固定)', () => {
	test('終了の 1 行 `[Process exited with code N]`', () => {
		expect(exitLine(3)).toBe('[Process exited with code 3]');
		expect(exitLine(255)).toBe('[Process exited with code 255]');
		expect(exitLine(1)).toBe('[Process exited with code 1]');
	});

	test('起動の失敗の接頭辞 `Could not start a terminal: `', () => {
		expect(TERMINAL_START_FAILURE_PREFIX).toBe('Could not start a terminal: ');
	});

	test('AC-51-1: TerminalView.svelte と terminal.ts のコード行(コメントの外)に CJK が無い', () => {
		for (const rel of [TERMINAL_VIEW, TERMINAL_TS]) {
			const source = read(rel);
			const code = rel.endsWith('.svelte') ? `${scriptBlockOf(source)}\n${markupOf(source)}\n${styleBlockOf(source)}` : stripJsComments(source);
			const offenders = code.split('\n').filter((l) => hasCjk(l));
			expect(offenders, `${rel}: CJK outside comments`).toEqual([]);
		}
	});
});

// ---------------------------------------------------------------------------
// AC-76-23 遅延読み込み(契約8)・試作だけの仕込みの不在・OSC 52(契約16-7)
// ---------------------------------------------------------------------------

describe('AC-76-23 遅延読み込み(契約8): @xterm/ を import するのはターミナルの部品と src/lib/terminal*.ts だけ・読み込みは動的 import', () => {
	const allowed = (rel: string) => rel === TERMINAL_VIEW || /^src\/lib\/terminal[^/]*\.ts$/.test(rel);

	test('@xterm/ の import(型だけの import を含む)は許された 2 か所だけ', () => {
		const offenders = sourceFiles().filter((rel) => !allowed(rel) && /['"]@xterm\//.test(stripJsComments(read(rel))));
		expect(offenders).toEqual([]);
		expect(existsSync(resolve(REPO_ROOT, TERMINAL_VIEW)), `${TERMINAL_VIEW} exists`).toBe(true);
		expect(read(TERMINAL_TS)).toMatch(/['"]@xterm\/xterm['"]/);
	});

	test('terminal.ts は @xterm/* を静的な値の import で読まない(import type と import() だけ)。5 つのパッケージを import() する', () => {
		const code = stripJsComments(read(TERMINAL_TS));
		const staticValueImports = code.split('\n').filter((l) => /^\s*import\s+(?!type\b)[^;]*from\s+['"]@xterm\//.test(l));
		expect(staticValueImports).toEqual([]);
		for (const pkg of ['@xterm/xterm', '@xterm/addon-fit', '@xterm/addon-search', '@xterm/addon-webgl', '@xterm/addon-unicode11']) {
			expect(code, `import('${pkg}')`).toMatch(new RegExp(`import\\(\\s*['"]${pkg.replace('/', '\\/')}['"]\\s*\\)`));
		}
		expect(code).toMatch(/import\(\s*['"]@xterm\/xterm\/css\/xterm\.css['"]\s*\)/);
	});

	test('TerminalView.svelte も @xterm/* を静的な値の import で読まない', () => {
		const script = scriptBlockOf(read(TERMINAL_VIEW));
		const staticValueImports = script.split('\n').filter((l) => /^\s*import\s+(?!type\b)[^;]*from\s+['"]@xterm\//.test(l));
		expect(staticValueImports).toEqual([]);
	});

	test('+page.svelte に TerminalView と @xterm の静的な import が無い(段階1a では組み込まない)', () => {
		const page = scriptBlockOf(read('src/routes/+page.svelte'));
		expect(page.split('\n').filter((l) => /^\s*import\b.*(TerminalView|@xterm\/)/.test(l))).toEqual([]);
	});
});

describe('試作だけの仕込みは本番に入れない(周回0 の結果)・OSC 52 を使わない(契約16-7)', () => {
	test('__vellisTerminal・__vellisTerminalStats・vellis.spike・xterm-beta・terminal_window_variant・版の表示・localStorage が無い', () => {
		for (const rel of [TERMINAL_VIEW, TERMINAL_TS]) {
			const code = read(rel);
			for (const spike of ['__vellisTerminal', '__vellisTerminalStats', 'vellis.spike', 'xterm-beta', 'terminal_window_variant', 'TerminalVariant', 'localStorage', 'terminal-badge', 'loadedVersion', 'XTERM_VERSIONS']) {
				expect(code.includes(spike), `${rel} contains the spike's "${spike}"`).toBe(false);
			}
		}
	});

	test('どの src にも xterm-beta と terminal_window_variant が無い', () => {
		const offenders = sourceFiles().filter((rel) => /xterm-beta|terminal_window_variant/.test(read(rel)));
		expect(offenders).toEqual([]);
	});

	test('OSC 52(ClipboardAddon・addon-clipboard)を使わない', () => {
		const offenders = sourceFiles().filter((rel) => /ClipboardAddon|addon-clipboard|\\x1b\]52;|\\u001b\]52;/.test(read(rel)));
		expect(offenders).toEqual([]);
	});
});
