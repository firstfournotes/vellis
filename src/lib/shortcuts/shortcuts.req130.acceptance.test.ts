/**
 * 要件130(ショートカットキーの一覧)の受け入れテスト — 一覧の中身を作る純関数と、画面の中のキーの表
 * (docs/requirements/req-130.md 契約2 の 3・5、契約3 / AC-130-3・AC-130-4・AC-130-5。unit プロジェクト)
 *
 * ## 実装への約束(test-writer が決めた形。implementer はこれに従う)
 * 入口は 1 つ= `$lib/shortcuts`(`src/lib/shortcuts/index.ts`。中のファイルの分け方は自由)。
 * ```ts
 * // Rust の command `keyboard_shortcuts` の答えの 1 組(menu.rs の MenuShortcutGroup)
 * export interface MenuShortcutGroup { title: string; items: { label: string; accelerator: string }[] }
 * // 画面に出す形
 * export interface ShortcutRow { name: string; keys: string; note?: string }
 * export interface ShortcutGroup { title: string; rows: ShortcutRow[] }
 * // 画面の中のキーの表(ここ 1 か所)。keys はアクセラレータと同じ綴り('Control+Tab'・'CmdOrCtrl+K'・'Alt+ArrowUp'・'Enter')で、
 * // 同じ働きの別のキーは並べる(どれを押しても同じ)
 * export interface InAppShortcut { id: string; name: string; keys: readonly string[]; note?: string }
 * export const IN_APP_SHORTCUTS: readonly { title: string; rows: readonly InAppShortcut[] }[];
 *
 * export function formatKeys(accelerator: string): string;                 // 'CmdOrCtrl+Shift+N' → 'Shift + Command + N'
 * export function menuShortcutGroups(menu: readonly MenuShortcutGroup[]): ShortcutGroup[];  // 並びはそのまま
 * export function inAppShortcutGroups(): ShortcutGroup[];                  // IN_APP_SHORTCUTS から。keys は ' / ' でつなぐ
 * export function filterShortcutGroups(groups: readonly ShortcutGroup[], query: string): ShortcutGroup[];
 * // keydown の処理が使う照合。修飾キーは過不足なく一致(event に無い欄は false とみなす)。英字は大文字小文字を区別しない
 * export function isShortcut(event: Pick<KeyboardEvent, 'key'> & Partial<Pick<KeyboardEvent, 'metaKey'|'ctrlKey'|'altKey'|'shiftKey'>>, id: string): boolean;
 * ```
 * (CodeMirror / ProseMirror の keymap には、表の綴りを 'Mod-/'・'Alt-ArrowUp' の形に直す関数を足して使えばよい。名前は自由)
 *
 * ## 判断の記録(test-writer 2026-12-22)
 * - **修飾キーの順**: 契約2 の 5 は「Command + Shift + N のように」と例を書き、同じ文で順を「Control・Option・Shift・Command」と決めている。
 *   例と順が食い違うので、はっきり書いてある **順のほう** を採った(`Shift + Command + N`)。前提の節・docs/usage.md・メニューの macOS の並びも
 *   この順。絞り込みは打つ順を問わないので、`Command + Shift + N` と打っても当たる
 * - キーの名前: Return(Enter)・Escape・Space・Tab・Delete(Backspace=Mac のキーボードの delete)・Forward Delete(Delete)・矢印は ← → ↑ ↓
 *   (プレーヤーの中の一覧=要件105 と同じ字)。記号のキーはその字(`[`・`\`・`` ` ``)
 * - 絞り込みで `+` の前後の空白は問わない
 * - 絞り込みの別名(2026-12-22 に足した仕様): `left`・`right`・`up`・`down` は ← → ↑ ↓、`arrow` はその 4 つ、`enter` は Return、`esc` は Escape の行に
 *   当たる(`+` でつないだ書き方も)。別名は語が丸ごと一致したときだけ見る(打ちかけの `lef`・`arr` は決めない)。名前・キー・組の部分一致は
 *   そのまま残るので、`up` は `Speed Up` や `Page Up` の行にも当たる
 * - Explorer の組は作らない。要件の前提は「Explorer の矢印と Return」と書くが、Explorer に keydown の処理は無い(行は `<button>`)。無いキーは載せない
 *
 * ## 赤の源
 * `src/lib/shortcuts/index.ts` が無いので import で赤(未実装)。
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
	IN_APP_SHORTCUTS,
	filterShortcutGroups,
	formatKeys,
	inAppShortcutGroups,
	isShortcut,
	menuShortcutGroups,
	type ShortcutGroup,
} from '$lib/shortcuts';
import { CJK } from '$lib/cjk.testkit';

const REPO_ROOT = resolve(__dirname, '../../..');

// ---------------------------------------------------------------------------
// AC-130-5 — キーの書き方
// ---------------------------------------------------------------------------

describe('AC-130-5: キーの書き方(キー名を + でつなぐ。修飾キーは Control・Option・Shift・Command の順)', () => {
	test.each([
		['CmdOrCtrl+N', 'Command + N'],
		['Cmd+N', 'Command + N'],
		['CmdOrCtrl+Shift+N', 'Shift + Command + N'],
		['Shift+CmdOrCtrl+N', 'Shift + Command + N'],
		['CmdOrCtrl+Alt+Shift+n', 'Option + Shift + Command + N'],
		['Shift+Alt+Control+CmdOrCtrl+K', 'Control + Option + Shift + Command + K'],
		['Ctrl+Shift+Backquote', 'Control + Shift + `'],
		['Control+Tab', 'Control + Tab'],
		['CmdOrCtrl+Shift+Enter', 'Shift + Command + Return'],
		['CmdOrCtrl+Backslash', 'Command + \\'],
		['CmdOrCtrl+Shift+Period', 'Shift + Command + .'],
		['CmdOrCtrl+,', 'Command + ,'],
		['CmdOrCtrl+/', 'Command + /'],
		['CmdOrCtrl+Slash', 'Command + /'],
		['CmdOrCtrl+=', 'Command + ='],
		['CmdOrCtrl+-', 'Command + -'],
		['CmdOrCtrl+Alt+[', 'Option + Command + ['],
		['CmdOrCtrl+Alt+Left', 'Option + Command + ←'],
		['Alt+ArrowRight', 'Option + →'],
		['ArrowUp', '↑'],
		['Down', '↓'],
		['Space', 'Space'],
		['Escape', 'Escape'],
		['Backspace', 'Delete'],
		['Delete', 'Forward Delete'],
		['CmdOrCtrl+0', 'Command + 0'],
	])('%s → %s', (accelerator, want) => {
		expect(formatKeys(accelerator)).toBe(want);
	});

	test('menu.rs のどのアクセラレータも読める形になる(綴りのまま・記号の ⌘ が残らない)', () => {
		const src = readFileSync(resolve(REPO_ROOT, 'src-tauri/src/menu.rs'), 'utf8').replace(/^\s*\/\/.*$/gm, '');
		const accelerators = [...src.matchAll(/"((?:(?:CmdOrCtrl|Cmd|Command|Ctrl|Control|Alt|Option|Shift|Super)\+)+[^"+\s{}]+)"/g)].map((m) => m[1]!);
		expect(accelerators.length).toBeGreaterThanOrEqual(50);
		for (const accelerator of accelerators) {
			expect(formatKeys(accelerator), accelerator).toMatch(
				/^(Control \+ )?(Option \+ )?(Shift \+ )?(Command \+ )?([A-Z0-9]|[^\sA-Za-z⌘⌥⇧⌃]|Return|Tab|Space|Escape|Delete|Forward Delete|Home|End|Page Up|Page Down)$/,
			);
		}
	});
});

// ---------------------------------------------------------------------------
// AC-130-3 — メニューの組(Rust の答えをそのまま、並びを変えずに)
// ---------------------------------------------------------------------------

describe('AC-130-3: menuShortcutGroups は Rust の答えの組と並びを変えない', () => {
	test('題・項目の名前はそのまま、キーだけ書き方を直す', () => {
		expect(
			menuShortcutGroups([
				{ title: 'View', items: [{ label: 'Zoom In', accelerator: 'CmdOrCtrl+=' }, { label: 'Alerts ▸ Show All Alerts', accelerator: 'CmdOrCtrl+Alt+A' }] },
				{ title: 'File', items: [{ label: 'New Window', accelerator: 'CmdOrCtrl+N' }] },
			]),
		).toEqual([
			{ title: 'View', rows: [{ name: 'Zoom In', keys: 'Command + =' }, { name: 'Alerts ▸ Show All Alerts', keys: 'Option + Command + A' }] },
			{ title: 'File', rows: [{ name: 'New Window', keys: 'Command + N' }] },
		]);
		expect(menuShortcutGroups([])).toEqual([]);
	});
});

// ---------------------------------------------------------------------------
// AC-130-4 — 画面の中のキーの表
// ---------------------------------------------------------------------------

const MODIFIERS: Record<string, 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'> = {
	control: 'ctrlKey', ctrl: 'ctrlKey', alt: 'altKey', option: 'altKey', shift: 'shiftKey', cmdorctrl: 'metaKey', cmd: 'metaKey', command: 'metaKey',
};
const EVENT_KEYS: Record<string, string> = {
	space: ' ', left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown', return: 'Enter', esc: 'Escape', period: '.', comma: ',', slash: '/',
};

/** 表の綴り → keydown のイベントの欄。 */
function eventOf(accelerator: string) {
	const parts = accelerator.split('+');
	const raw = parts.pop()!;
	const event = { key: EVENT_KEYS[raw.toLowerCase()] ?? (raw.length === 1 ? raw.toLowerCase() : raw), ctrlKey: false, altKey: false, shiftKey: false, metaKey: false };
	for (const part of parts) {
		const field = MODIFIERS[part.toLowerCase()];
		if (!field) throw new Error(`unknown modifier ${part} in ${accelerator}`);
		event[field] = true;
	}
	return event;
}

const isKey = (accelerator: string) => !/scroll|click|drag/i.test(accelerator);

describe('AC-130-4: 画面の中のキーの表(IN_APP_SHORTCUTS)', () => {
	/** 今あるキー(2026-12-22 に keydown の処理を棚卸しした)。組の名前と、その組に要るキー。 */
	const REQUIRED: [string, string[]][] = [
		['Tabs', ['Control + Tab', 'Control + Shift + Tab']],
		[
			'Dashboard',
			['←', '→', '↑', '↓', 'Option + ←', 'Option + →', 'Option + ↑', 'Option + ↓', 'Delete', 'Forward Delete', 'Escape', 'Return', 'Command + ↑'],
		],
		['Editor', ['Tab', 'Shift + Tab', 'Option + ↑', 'Option + ↓', 'Command + /', 'Shift + Return', 'Control + Return']],
		['Find', ['Return', 'Shift + Return', 'Command + G', 'Escape']],
		['Terminal', ['Command + K', 'Command + F']],
		['Audio and Video', ['Space', '←', '→', 'Shift + ←', 'Shift + →', 'Shift + .', 'Shift + ,']],
	];

	test('組は Tabs・Dashboard・Editor・Find・Terminal・Audio and Video の順(ほかの組が間に入ってもよい)', () => {
		const titles = IN_APP_SHORTCUTS.map((g) => g.title);
		expect(titles.filter((t) => REQUIRED.some(([title]) => title === t))).toEqual(REQUIRED.map(([title]) => title));
		expect(new Set(titles).size).toBe(titles.length);
	});

	test.each(REQUIRED)('%s の組に、今あるキーがすべてある', (title, keys) => {
		const group = IN_APP_SHORTCUTS.find((g) => g.title === title);
		const have = group!.rows.flatMap((row) => row.keys.map(formatKeys));
		expect(keys.filter((k) => !have.includes(k)), `${title} の組に無いキー`).toEqual([]);
	});

	test('行は id・英語の名前・1 つ以上のキーを持ち、id は重ならない', () => {
		const rows = IN_APP_SHORTCUTS.flatMap((g) => g.rows);
		for (const row of rows) {
			expect(row.id, row.name).toMatch(/\S/);
			expect(row.name, row.id).toMatch(/\S/);
			expect(row.keys.length, row.id).toBeGreaterThan(0);
			for (const text of [row.name, row.note ?? '']) expect(text, row.id).not.toMatch(CJK);
		}
		expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
	});

	test('同じキーが同じ組に 2 度あるときは、違いが注記で分かる(契約3 の 4)', () => {
		for (const group of IN_APP_SHORTCUTS) {
			const seen = new Map<string, string[]>();
			for (const row of group.rows) for (const key of row.keys) seen.set(formatKeys(key), [...(seen.get(formatKeys(key)) ?? []), row.note ?? '']);
			for (const [key, notes] of seen) expect(new Set(notes).size, `${group.title}: ${key} の注記 ${JSON.stringify(notes)}`).toBe(notes.length);
		}
	});

	test('Command + / の行には、コードの中だけで効くことの注記がある(ほかでは Help ▸ Keyboard Shortcuts)', () => {
		const row = IN_APP_SHORTCUTS.find((g) => g.title === 'Editor')!.rows.find((r) => r.keys.some((k) => formatKeys(k) === 'Command + /'));
		expect(row!.note).toMatch(/\bcode\b/i);
	});

	test('inAppShortcutGroups は表のとおり(組・行の並び・名前・注記。キーは書き方を直して " / " でつなぐ)', () => {
		expect(inAppShortcutGroups()).toEqual(
			IN_APP_SHORTCUTS.map((g) => ({
				title: g.title,
				rows: g.rows.map((r) => ({ name: r.name, keys: r.keys.map(formatKeys).join(' / '), ...(r.note === undefined ? {} : { note: r.note }) })),
			})),
		);
	});
});

describe('AC-130-4: isShortcut は表のキーで照合する', () => {
	const keyRows = () => IN_APP_SHORTCUTS.flatMap((g) => g.rows).filter((r) => r.keys.every(isKey));

	test('どの行も、書いてあるどのキーでも真。余分な修飾キーが付くと偽', () => {
		expect(keyRows().length).toBeGreaterThan(0);
		for (const row of keyRows()) {
			const all = row.keys.map(eventOf);
			for (const event of all) {
				// Shift + . は US / JIS の配列で event.key が '>' になる(playback-speed が字で見る)ので、ここでは見ない
				if (event.shiftKey && /^[^\w\s]$/.test(event.key)) continue;
				expect(isShortcut(event, row.id), `${row.id}: ${JSON.stringify(event)}`).toBe(true);
				for (const extra of ['ctrlKey', 'altKey', 'metaKey', 'shiftKey'] as const) {
					if (event[extra]) continue;
					const more = { ...event, [extra]: true };
					if (all.some((e) => JSON.stringify(e) === JSON.stringify(more))) continue;
					expect(isShortcut(more, row.id), `${row.id}: ${JSON.stringify(more)}`).toBe(false);
				}
			}
			expect(isShortcut({ key: 'F19' }, row.id)).toBe(false);
		}
	});

	test('event に無い修飾の欄は「押していない」とみなす。英字は大文字でも当たる(Caps Lock)', () => {
		const tabs = IN_APP_SHORTCUTS.find((g) => g.title === 'Tabs')!.rows;
		const next = tabs.find((r) => r.keys.some((k) => formatKeys(k) === 'Control + Tab'))!;
		expect(isShortcut({ key: 'Tab', ctrlKey: true }, next.id)).toBe(true);
		expect(isShortcut({ key: 'Tab' }, next.id)).toBe(false);
		const clear = IN_APP_SHORTCUTS.find((g) => g.title === 'Terminal')!.rows.find((r) => r.keys.some((k) => formatKeys(k) === 'Command + K'))!;
		expect(isShortcut({ key: 'K', metaKey: true }, clear.id)).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// AC-130-5 — 絞り込み
// ---------------------------------------------------------------------------

describe('AC-130-5: 絞り込み(名前・キー・組の名前の部分一致)', () => {
	const GROUPS: ShortcutGroup[] = [
		{
			title: 'File',
			rows: [
				{ name: 'New Window', keys: 'Command + N' },
				{ name: 'Duplicate Window', keys: 'Shift + Command + N' },
				{ name: 'New tmux Session', keys: 'Control + Shift + T' },
				{ name: 'Save As…', keys: 'Shift + Command + S' },
			],
		},
		{ title: 'Format', rows: [{ name: 'Heading 1', keys: 'Option + Command + 1' }, { name: 'Link…', keys: 'Command + K' }] },
		{ title: 'Tabs', rows: [{ name: 'Next', keys: 'Control + Tab' }, { name: 'Previous', keys: 'Control + Shift + Tab', note: 'not in the Dashboard' }] },
	];
	const names = (query: string) => filterShortcutGroups(GROUPS, query).map((g) => `${g.title}: ${g.rows.map((r) => r.name).join(', ')}`);

	test('空(空白だけも)なら全部。元の組は書き換えない', () => {
		const before = JSON.stringify(GROUPS);
		expect(filterShortcutGroups(GROUPS, '')).toEqual(GROUPS);
		expect(filterShortcutGroups(GROUPS, '   ')).toEqual(GROUPS);
		filterShortcutGroups(GROUPS, 'window');
		expect(JSON.stringify(GROUPS)).toBe(before);
	});

	test('名前の部分一致(大文字小文字なし)。当たる行の無い組は消える・並びは変わらない・前後の空白は無視', () => {
		expect(names('window')).toEqual(['File: New Window, Duplicate Window']);
		expect(names('  WINDOW ')).toEqual(['File: New Window, Duplicate Window']);
		expect(names('e')).toEqual(filterShortcutGroups(GROUPS, 'E').map((g) => `${g.title}: ${g.rows.map((r) => r.name).join(', ')}`));
	});

	test('組の名前に当たれば、その組の行は全部残る', () => {
		expect(names('format')).toEqual(['Format: Heading 1, Link…']);
		expect(names('tabs')).toEqual(['Tabs: Next, Previous']);
	});

	test('キーの部分一致。cmd・ctrl・opt の略でも当たる', () => {
		expect(names('option')).toEqual(['Format: Heading 1']);
		expect(names('opt')).toEqual(['Format: Heading 1']);
		expect(names('ctrl')).toEqual(['File: New tmux Session', 'Tabs: Next, Previous']);
		expect(names('Ctrl')).toEqual(names('control'));
		expect(names('cmd')).toEqual(['File: New Window, Duplicate Window, Save As…', 'Format: Heading 1, Link…']);
		expect(names('cmd')).toEqual(names('command'));
		expect(names('Command + K')).toEqual(['Format: Link…']);
	});

	test('+ でつないだキーは、略・空白の有無・修飾キーの順を問わない', () => {
		for (const query of ['Shift + Command + N', 'Command + Shift + N', 'cmd+shift+n', 'shift+cmd+n', 'CMD + SHIFT + N']) {
			expect(names(query), query).toEqual(['File: Duplicate Window']);
		}
		expect(names('ctrl+tab').join()).toContain('Tabs: Next');
		expect(names('opt+cmd+1')).toEqual(['Format: Heading 1']);
	});

	test('当たる行が無ければ空の配列', () => {
		expect(filterShortcutGroups(GROUPS, 'zzz')).toEqual([]);
		expect(filterShortcutGroups(GROUPS, 'ctrl+zzz')).toEqual([]);
	});

	test('画面の中の組: `tab` で Tabs の組の行が全部残る(AC-130-6 の絞り込み)', () => {
		const all = inAppShortcutGroups();
		const tabs = filterShortcutGroups(all, 'tab').find((g) => g.title === 'Tabs');
		expect(tabs).toEqual(all.find((g) => g.title === 'Tabs'));
	});
});

describe('AC-130-5: 絞り込みの別名(left・right・up・down・arrow・enter・esc)', () => {
	const GROUPS: ShortcutGroup[] = [
		{
			title: 'Go',
			rows: [
				{ name: 'Move', keys: '← / → / ↑ / ↓' },
				{ name: 'Parent', keys: 'Command + ↑' },
				{ name: 'Back', keys: 'Shift + ←' },
				{ name: 'Focus', keys: 'Option + Command + ←' },
				{ name: 'Fwd', keys: 'Option + →' },
				{ name: 'Lower', keys: 'Option + ↓' },
				{ name: 'Reorder', keys: 'Option + ← / Option + → / Option + ↑ / Option + ↓' },
				{ name: 'Mixed', keys: 'Shift + ↑ / Command + K' },
			],
		},
		{
			title: 'Other',
			rows: [
				{ name: 'Show Left Sidebar', keys: 'Command + 0' },
				{ name: 'Speed Up', keys: 'Shift + .' },
				{ name: 'Top', keys: 'Page Up' },
				{ name: 'Line Break', keys: 'Shift + Return' },
				{ name: 'Close', keys: 'Escape' },
				{ name: 'Return to Start', keys: 'Command + R' },
				{ name: 'Center', keys: 'Command + E' },
				{ name: 'Plain', keys: 'Command + L' },
				{ name: 'Utility', keys: 'Command + U' },
			],
		},
	];
	const names = (query: string) => filterShortcutGroups(GROUPS, query).flatMap((g) => g.rows.map((r) => r.name));

	// 名前・キーの部分一致でもともと当たる行(Show Left Sidebar・Speed Up・Page Up の Top・Center)のほかは、そのキーの行だけ
	test.each([
		['left', ['Move', 'Back', 'Focus', 'Reorder', 'Show Left Sidebar']],
		['right', ['Move', 'Fwd', 'Reorder']],
		['up', ['Move', 'Parent', 'Reorder', 'Mixed', 'Speed Up', 'Top']],
		['down', ['Move', 'Lower', 'Reorder']],
		['arrow', ['Move', 'Parent', 'Back', 'Focus', 'Fwd', 'Lower', 'Reorder', 'Mixed']],
		['enter', ['Line Break', 'Center']],
		['esc', ['Close']],
	])('`%s` は、そのキーの行と、もともと当たる行だけ(大文字小文字なし・前後の空白は無視)', (query, want) => {
		expect(names(query)).toEqual(want);
		expect(names(query.toUpperCase())).toEqual(want);
		expect(names(` ${query[0]!.toUpperCase()}${query.slice(1)} `)).toEqual(want);
	});

	test.each([
		['cmd+left', ['Focus']],
		['option+up', ['Reorder']],
		['opt+right', ['Fwd', 'Reorder']],
		['option+down', ['Lower', 'Reorder']],
		['shift+left', ['Back']],
		['cmd+up', ['Parent']],
		['cmd+arrow', ['Parent', 'Focus']],
		['shift+enter', ['Line Break']],
	])('`%s` は、1 つの組み合わせに全部当たる行だけ(大文字小文字・空白・順を問わない)', (query, want) => {
		expect(names(query)).toEqual(want);
		expect(names(query.toUpperCase().replace('+', ' + '))).toEqual(want);
		expect(names(query.split('+').reverse().join('+'))).toEqual(want);
	});

	test('別名は広く拾わない: 当たるキーの無い組み合わせは空・1 文字の語は矢印や Return に当たらない', () => {
		for (const query of ['cmd+down', 'ctrl+arrow', 'cmd+enter', 'cmd+esc']) expect(names(query), query).toEqual([]);
		expect(names('cmd+l')).toEqual(['Plain']);
		expect(names('cmd+u')).toEqual(['Utility']);
		expect(names('cmd+r')).toEqual(['Return to Start']);
		expect(names('cmd+e')).toEqual(['Center']);
	});

	test.each([
		['left', ['←']],
		['right', ['→']],
		['up', ['↑']],
		['down', ['↓']],
		['arrow', ['←', '→', '↑', '↓']],
		['enter', ['Return']],
		['esc', ['Escape']],
	])('画面の中の表: `%s` で残るのは、そのキーの行と、名前・キー・組の部分一致の行だけ', (query, keys) => {
		const hasKey = (row: { keys: string }) => row.keys.split(' / ').some((chord) => keys.includes(chord.split(' + ').at(-1)!));
		const has = (text: string) => text.toLowerCase().includes(query);
		const all = inAppShortcutGroups();
		expect(all.some((g) => g.rows.some(hasKey))).toBe(true);
		expect(filterShortcutGroups(all, query)).toEqual(
			all.map((g) => ({ ...g, rows: g.rows.filter((r) => has(g.title) || has(r.name) || has(r.keys) || hasKey(r)) })).filter((g) => g.rows.length > 0),
		);
	});
});
