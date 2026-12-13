/**
 * Issue #970 の受け入れテスト — ターミナルだけの配色のフロントの純関数(AC-970-5 色の組・AC-970-4 の同綴り)。
 *
 * 仕様(由谷の決定 2026-12-08): View ▸ Appearance ▸ Terminal ▸ Same as App(既定)/ Light / Dark。Light か Dark を選ぶと
 * アプリの配色とは関係なくターミナルだけその配色になる。変わるのは xterm の色と xterm を囲む地(`--color-terminal-background`)だけ。
 * 新しいデザイントークンは足さない(今ある `--color-terminal-*` 21 名=要件76 契約10 を、テーマの light / dark の組から引く)。
 *
 * 判定:
 * - AC-970-5 `terminalColorOverrides(mode, theme)`: 'app' → 空(アプリの配色に従う)・'light' → `theme.light` の
 *   `color-terminal-*` 21 名を `--color-terminal-*` の鍵で・'dark' → `theme.dark` の同じ 21 名。ほかのトークンは入れない。
 *   theme が null / undefined のときは `themes/default.json`(正本)の light / dark の値。知らない mode は空。アプリのモード
 *   (`<html data-theme>`)に依らない
 * - `terminalThemeMode(theme)`: 解決済みテーマの `terminal` を 'app' / 'light' / 'dark' にする(無い・知らない値・null → 'app')
 * - AC-970-4 同綴り: `TERMINAL_THEMES` が Rust の `settings::TERMINAL_THEMES` と同じ値・同じ順。設定の鍵の名前も同じ
 * - `src/lib/theme.ts` の `ResolvedTheme` 型が `terminal?: 'app' | 'light' | 'dark'` を持つ(下の literal が `pnpm check` を通ること)
 *
 * ## 確定契約(implementer はこれに従う)
 * ```ts
 * // --- src/lib/theme.ts(既存)の型に足す(任意の鍵=既存のテストの literal を壊さない)
 * export type ResolvedTheme = { name; light; dark; code; warnings; terminal?: 'app' | 'light' | 'dark' };
 *
 * // --- 新規 src/lib/terminal-theme.ts
 * export const TERMINAL_THEMES = ['app', 'light', 'dark'] as const;      // Rust settings::TERMINAL_THEMES と同綴り・同順
 * export type TerminalThemeMode = (typeof TERMINAL_THEMES)[number];
 * /** 解決済みテーマの terminal(無い・知らない値・theme が null / undefined → 'app')。 *\/
 * export function terminalThemeMode(theme: { terminal?: unknown } | null | undefined): TerminalThemeMode;
 * /** 'app' → {}・'light' / 'dark' → { '--color-terminal-<name>': 値, … }(21 名。theme の light / dark から。
 *  *  theme が null / undefined → themes/default.json の値)。知らない mode → {}。 *\/
 * export function terminalColorOverrides(mode: string, theme: ResolvedTheme | null | undefined): Record<string, string>;
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-10)
 * - 純関数の置き場は新しい `src/lib/terminal-theme.ts` にした(`theme.ts` は `<style>` を書く役、`terminal.ts` は xterm の役。
 *   ターミナルの配色の選択はその間の小さな役なので分ける。テストのファイル名も Issue の指示の例に合わせた)
 * - 21 名の鍵の集合は `$lib/terminal` の `TERMINAL_TOKEN_NAMES`(xterm が読む名前)と同じであることで見る(名前の一覧を
 *   本ファイルに二重に持たない)
 * - theme の light / dark に terminal の名前が欠けている場合の扱いは仕様に無いので判定しない(Rust は常に全名を入れて送る)
 * - 「アプリのモードに依らない」は、`<html data-theme>` を dark / light に替えても同じ結果になることで見る
 *
 * ## 実装前の見立て(赤の理由)
 * - `./terminal-theme` が無い → import が解決できず、このファイル全体が赤
 * - `ResolvedTheme` に `terminal` が無い → 下の literal の `terminal: 'dark'` で `pnpm check` が赤
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { TERMINAL_TOKEN_NAMES } from './terminal';
import type { ResolvedTheme } from './theme';
import { TERMINAL_THEMES, terminalColorOverrides, terminalThemeMode } from './terminal-theme';

const REPO_ROOT = resolve(__dirname, '../..');
const read = (rel: string) => readFileSync(resolve(REPO_ROOT, rel), 'utf8');

type DefaultJson = { light: Record<string, string>; dark: Record<string, string>; common?: Record<string, string> };
const DEFAULT_JSON = JSON.parse(read('themes/default.json')) as DefaultJson;

/** `--color-terminal-background` → `color-terminal-background`(ResolvedTheme の鍵の形)。 */
const bare = (name: string) => name.replace(/^--/, '');

/** テスト用の解決済みテーマ: terminal の 21 名は light / dark で別の値、ほかのトークンも少し持つ。 */
function sampleTheme(terminal?: 'app' | 'light' | 'dark'): ResolvedTheme {
	const light: Record<string, string> = { 'color-bg-base': '#fafafa', 'color-accent': '#3f51b5' };
	const dark: Record<string, string> = { 'color-bg-base': '#101010', 'color-accent': '#8c9eff' };
	TERMINAL_TOKEN_NAMES.forEach((name, i) => {
		light[bare(name)] = `rgb(200, ${i}, 1)`;
		dark[bare(name)] = `rgb(30, ${i}, 2)`;
	});
	const theme: ResolvedTheme = {
		name: 'forest',
		light,
		dark,
		code: ['github-light', 'github-dark'],
		warnings: [],
	};
	if (terminal !== undefined) theme.terminal = terminal;
	return theme;
}

/** `values` の color-terminal-* を `--color-terminal-*` の鍵の組にしたもの(期待値)。 */
function expectedFrom(values: Record<string, string>): Record<string, string> {
	return Object.fromEntries(TERMINAL_TOKEN_NAMES.map((name) => [name, values[bare(name)]]));
}

afterEach(() => {
	document.documentElement.removeAttribute('data-theme');
});

// ---------------------------------------------------------------------------
// AC-970-4 — 値の同綴り(Rust と同じ)・ResolvedTheme の型
// ---------------------------------------------------------------------------

describe('Issue #970 AC-970-4: 値は Rust と同綴り・同順', () => {
	test("TERMINAL_THEMES は ['app', 'light', 'dark']", () => {
		expect([...TERMINAL_THEMES]).toEqual(['app', 'light', 'dark']);
	});

	test('Rust の settings::TERMINAL_THEMES と設定の鍵の名前が同じ', () => {
		const settingsRs = read('src-tauri/src/settings.rs');
		const rust = settingsRs.match(/pub const TERMINAL_THEMES: \[&str; 3\] = \[([^\]]*)\];/);
		expect(rust, 'settings.rs must declare `pub const TERMINAL_THEMES: [&str; 3] = [...]`').not.toBeNull();
		const values = [...rust![1].matchAll(/"([^"]*)"/g)].map((m) => m[1]);
		expect(values).toEqual([...TERMINAL_THEMES]);
		expect(settingsRs).toMatch(/pub const APPEARANCE_TERMINAL_THEME_KEY: &str = "appearance\.terminalTheme";/);
	});

	test('ResolvedTheme は terminal を持てる(任意の鍵。無くても型が通る)', () => {
		const withTerminal: ResolvedTheme = { ...sampleTheme(), terminal: 'dark' };
		const without: ResolvedTheme = sampleTheme();
		expect(withTerminal.terminal).toBe('dark');
		expect(without.terminal).toBeUndefined();
	});
});

// ---------------------------------------------------------------------------
// terminalThemeMode — 解決済みテーマの terminal を 3 つのどれかにする
// ---------------------------------------------------------------------------

describe('Issue #970: terminalThemeMode(theme)', () => {
	test("'app' / 'light' / 'dark' はそのまま", () => {
		expect(terminalThemeMode(sampleTheme('app'))).toBe('app');
		expect(terminalThemeMode(sampleTheme('light'))).toBe('light');
		expect(terminalThemeMode(sampleTheme('dark'))).toBe('dark');
	});

	test("terminal が無い・theme が null / undefined → 'app'(今の動き)", () => {
		expect(terminalThemeMode(sampleTheme())).toBe('app');
		expect(terminalThemeMode(null)).toBe('app');
		expect(terminalThemeMode(undefined)).toBe('app');
	});

	test("知らない値・型違い → 'app'(大文字小文字を区別)", () => {
		for (const terminal of ['Dark', 'LIGHT', 'system', '', 42, null, ['dark']]) {
			expect(terminalThemeMode({ terminal } as unknown as ResolvedTheme), JSON.stringify(terminal)).toBe('app');
		}
	});
});

// ---------------------------------------------------------------------------
// AC-970-5 — terminalColorOverrides(mode, theme)
// ---------------------------------------------------------------------------

describe('Issue #970 AC-970-5: terminalColorOverrides(mode, theme)', () => {
	test("'app' → 空(上書きしない=アプリの配色に従う)", () => {
		expect(terminalColorOverrides('app', sampleTheme())).toEqual({});
		expect(terminalColorOverrides('app', null)).toEqual({});
	});

	test("'light' → theme.light の color-terminal-* 21 名を --color-terminal-* の鍵で", () => {
		const theme = sampleTheme();
		const out = terminalColorOverrides('light', theme);
		expect(Object.keys(out).sort()).toEqual([...TERMINAL_TOKEN_NAMES].sort());
		expect(Object.keys(out)).toHaveLength(21);
		expect(out).toEqual(expectedFrom(theme.light));
		expect(out['--color-terminal-background']).toBe(theme.light['color-terminal-background']);
		expect(out['--color-terminal-bright-white']).toBe(theme.light['color-terminal-bright-white']);
	});

	test("'dark' → theme.dark の color-terminal-* 21 名を --color-terminal-* の鍵で", () => {
		const theme = sampleTheme();
		const out = terminalColorOverrides('dark', theme);
		expect(Object.keys(out).sort()).toEqual([...TERMINAL_TOKEN_NAMES].sort());
		expect(out).toEqual(expectedFrom(theme.dark));
		expect(out['--color-terminal-background']).toBe(theme.dark['color-terminal-background']);
		expect(out['--color-terminal-selection']).toBe(theme.dark['color-terminal-selection']);
	});

	test('ターミナルのトークンのほかは入れない(新しいデザイントークンも足さない)', () => {
		for (const mode of ['light', 'dark']) {
			const out = terminalColorOverrides(mode, sampleTheme());
			for (const key of Object.keys(out)) {
				expect(key, `${mode}: only --color-terminal-* (${key})`).toMatch(/^--color-terminal-/);
				expect(TERMINAL_TOKEN_NAMES, `${mode}: ${key} is one of the 21 existing names`).toContain(key);
			}
			expect(out).not.toHaveProperty('--color-bg-base');
			expect(out).not.toHaveProperty('--color-accent');
		}
	});

	test('theme が null / undefined → themes/default.json の light / dark の値', () => {
		const light = terminalColorOverrides('light', null);
		const dark = terminalColorOverrides('dark', undefined);
		expect(light).toEqual(expectedFrom(DEFAULT_JSON.light));
		expect(dark).toEqual(expectedFrom(DEFAULT_JSON.dark));
		expect(Object.keys(light)).toHaveLength(21);
		expect(Object.keys(dark)).toHaveLength(21);
		// 正本の値そのもの(ライトの地は白・ダークの地は暗い)
		expect(light['--color-terminal-background']).toBe(DEFAULT_JSON.light['color-terminal-background']);
		expect(dark['--color-terminal-background']).toBe(DEFAULT_JSON.dark['color-terminal-background']);
		expect(light['--color-terminal-background']).not.toBe(dark['--color-terminal-background']);
	});

	test('知らない mode → 空(アプリの配色のまま)', () => {
		for (const mode of ['Dark', 'system', '', 'sepia']) {
			expect(terminalColorOverrides(mode, sampleTheme()), mode).toEqual({});
		}
	});

	test('アプリのモード(<html data-theme>)に依らない', () => {
		const theme = sampleTheme();
		document.documentElement.setAttribute('data-theme', 'dark');
		const lightUnderDarkApp = terminalColorOverrides('light', theme);
		const darkUnderDarkApp = terminalColorOverrides('dark', theme);
		document.documentElement.setAttribute('data-theme', 'light');
		const lightUnderLightApp = terminalColorOverrides('light', theme);
		const darkUnderLightApp = terminalColorOverrides('dark', theme);
		document.documentElement.removeAttribute('data-theme');
		expect(lightUnderDarkApp).toEqual(expectedFrom(theme.light));
		expect(lightUnderLightApp).toEqual(lightUnderDarkApp);
		expect(darkUnderLightApp).toEqual(expectedFrom(theme.dark));
		expect(darkUnderDarkApp).toEqual(darkUnderLightApp);
	});
});
