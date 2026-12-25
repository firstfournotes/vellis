/**
 * 要件130 の受け入れテスト — 部品 `KeyboardShortcutsView.svelte`(Keyboard Shortcuts のタブの中身。component プロジェクト・JSDOM)
 * (docs/requirements/req-130.md 契約2 の 3〜6・契約3 / AC-130-3・AC-130-4・AC-130-5)
 *
 * 純関数は src/lib/shortcuts/shortcuts.req130.acceptance.test.ts。Tauri の `invoke` は `$lib/ipc` のモック。
 *
 * ## 部品に求める契約(implementer はこれに従う)
 * - 作られたとき `invoke('keyboard_shortcuts')`(引数なし)でメニューの組を取り、画面の中の組(`inAppShortcutGroups()`)を **そのあとに** 並べる
 * - 印(data-testid)
 *   - `keyboard-shortcuts`= 全体・`keyboard-shortcuts-filter`= 絞り込みの欄(`<input>`。名前 `Filter shortcuts`)
 *   - `keyboard-shortcuts-list`= スクロールする所(`tabindex="0"`。Tab で欄からここへ移り、矢印でスクロールする=WebView の標準の動き)
 *   - `shortcut-group`= 1 組・`shortcut-group-title`= 題・`shortcut-row`= 1 行・`shortcut-name` / `shortcut-keys` / `shortcut-note`= 行の中
 *   - `keyboard-shortcuts-empty`= 当たる行が無いときの `No matching shortcuts.`
 * - 行はただの文字(ボタン・リンク・押す役を付けない)。文字を選べる(`user-select: none` にしない)
 * - 絞り込みの欄で Escape → 欄を空に(変換中の Escape は IME のもの)。もともと空なら何もしない
 *
 * ## 判断の記録(test-writer 2026-12-22)
 * - メニューの組を取れなかったとき(invoke が失敗)も、画面の中の組は出す(白い画面にしない)。取れるまでの間に `No matching shortcuts.` は出さない
 * - Tab・矢印のスクロールは JSDOM では動かない。`tabindex="0"` と、keydown で Tab・矢印を横取りしないこと(defaultPrevented でない)まで見る
 *
 * ## 赤の源
 * `./KeyboardShortcutsView.svelte` が無いので import で赤(未実装)。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('$lib/ipc', () => ({ invoke }));

import KeyboardShortcutsView from './KeyboardShortcutsView.svelte';
import { inAppShortcutGroups } from '$lib/shortcuts';

const MENU = [
	{ title: 'File', items: [{ label: 'New Window', accelerator: 'CmdOrCtrl+N' }, { label: 'Duplicate Window', accelerator: 'CmdOrCtrl+Shift+N' }] },
	{ title: 'View', items: [{ label: 'Alerts ▸ Show All Alerts', accelerator: 'CmdOrCtrl+Alt+A' }] },
	{ title: 'Help', items: [{ label: 'Keyboard Shortcuts', accelerator: 'CmdOrCtrl+/' }] },
];

beforeEach(() => {
	invoke.mockReset();
	invoke.mockImplementation(async (command: string) => {
		if (command === 'keyboard_shortcuts') return MENU;
		throw new Error(`unexpected command ${command}`);
	});
});
afterEach(cleanup);

const textOf = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

/** 画面の組と行。 */
function shown() {
	return screen.queryAllByTestId('shortcut-group').map((group) => ({
		title: textOf(within(group).getByTestId('shortcut-group-title')),
		rows: within(group)
			.queryAllByTestId('shortcut-row')
			.map((row) => {
				const note = within(row).queryByTestId('shortcut-note');
				return {
					name: textOf(within(row).getByTestId('shortcut-name')),
					keys: textOf(within(row).getByTestId('shortcut-keys')),
					...(note ? { note: textOf(note) } : {}),
				};
			}),
	}));
}
const filterField = () => screen.getByTestId('keyboard-shortcuts-filter') as HTMLInputElement;
const type = (value: string) => fireEvent.input(filterField(), { target: { value } });

async function mount() {
	render(KeyboardShortcutsView, { props: { active: true } });
	await waitFor(() => expect(shown().map((g) => g.title)).toContain('File'));
}

describe('AC-130-3・AC-130-4: 一覧の中身と並び', () => {
	it('メニューの組をメニューの順に、そのあとに画面の中の組を出す。行は名前とキー(「Command + N」の形)と注記', async () => {
		await mount();
		expect(shown()).toEqual([
			{ title: 'File', rows: [{ name: 'New Window', keys: 'Command + N' }, { name: 'Duplicate Window', keys: 'Shift + Command + N' }] },
			{ title: 'View', rows: [{ name: 'Alerts ▸ Show All Alerts', keys: 'Option + Command + A' }] },
			{ title: 'Help', rows: [{ name: 'Keyboard Shortcuts', keys: 'Command + /' }] },
			...inAppShortcutGroups(),
		]);
		expect(invoke.mock.calls.map((c) => c[0])).toEqual(['keyboard_shortcuts']);
	});

	it('メニューの組を取れなくても、画面の中の組は出る', async () => {
		invoke.mockRejectedValue('no menu');
		render(KeyboardShortcutsView, { props: { active: true } });
		await waitFor(() => expect(shown()).toEqual(inAppShortcutGroups()));
		expect(screen.queryByTestId('keyboard-shortcuts-empty')).toBeNull();
	});
});

describe('AC-130-5: 絞り込み', () => {
	it('打つたびに行が絞られ、当たる行の無い組は消える。消すと全部に戻る', async () => {
		await mount();
		const all = shown();
		await type('new win');
		expect(shown()).toEqual([{ title: 'File', rows: [{ name: 'New Window', keys: 'Command + N' }] }]);
		await type('cmd+shift+n');
		expect(shown()).toEqual([{ title: 'File', rows: [{ name: 'Duplicate Window', keys: 'Shift + Command + N' }] }]);
		await type('');
		expect(shown()).toEqual(all);
	});

	it('`tab` で Tabs の組の行が残る', async () => {
		await mount();
		const tabs = shown().find((g) => g.title === 'Tabs');
		await type('tab');
		expect(shown().find((g) => g.title === 'Tabs')).toEqual(tabs);
	});

	it('当たる行が無いと `No matching shortcuts.` だけ。当たる行があれば出ない', async () => {
		await mount();
		expect(screen.queryByTestId('keyboard-shortcuts-empty')).toBeNull();
		await type('zzz');
		expect(shown()).toEqual([]);
		expect(textOf(screen.getByTestId('keyboard-shortcuts-empty'))).toBe('No matching shortcuts.');
		await type('window');
		expect(screen.queryByTestId('keyboard-shortcuts-empty')).toBeNull();
	});

	it('Escape で空に戻る。変換中の Escape では戻さない', async () => {
		await mount();
		const all = shown();
		await type('zzz');
		await fireEvent.keyDown(filterField(), { key: 'Escape', isComposing: true });
		expect(filterField().value).toBe('zzz');
		await fireEvent.keyDown(filterField(), { key: 'Escape' });
		expect(filterField().value).toBe('');
		expect(shown()).toEqual(all);
	});
});

describe('契約2 の 4・6: 見るだけ・文字を選べる・キーボードで動ける', () => {
	it('絞り込みの欄には名前があり、一覧は Tab で移れる(tabindex=0)。Tab と矢印は横取りしない', async () => {
		await mount();
		expect(filterField().getAttribute('aria-label')).toBe('Filter shortcuts');
		const list = screen.getByTestId('keyboard-shortcuts-list');
		expect(list.getAttribute('tabindex')).toBe('0');
		expect(filterField().compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING, '欄が上・一覧が下').toBeTruthy();
		for (const [el, key] of [[filterField(), 'Tab'], [list, 'Tab'], [list, 'ArrowDown'], [list, 'ArrowUp'], [list, 'PageDown']] as const) {
			expect(await fireEvent.keyDown(el, { key }), `${key} は標準の動きに任せる`).toBe(true);
		}
	});

	it('行はただの文字(押す役・リンク・ボタンが無い)。押しても何も起きない', async () => {
		await mount();
		const root = screen.getByTestId('keyboard-shortcuts');
		expect(root.querySelectorAll('[data-testid="shortcut-group"] :is(button, a, input, [role="button"], [onclick], [tabindex])')).toHaveLength(0);
		const before = root.innerHTML;
		invoke.mockClear();
		for (const row of screen.getAllByTestId('shortcut-row').slice(0, 5)) {
			await fireEvent.click(row);
			await fireEvent.dblClick(row);
		}
		expect(invoke).not.toHaveBeenCalled();
		expect(root.innerHTML).toBe(before);
	});

	it('文字を選べる(部品のスタイルに user-select: none が無い)', () => {
		const source = readFileSync(resolve(__dirname, 'KeyboardShortcutsView.svelte'), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '');
		expect(source).not.toMatch(/user-select:\s*none/);
	});
});
