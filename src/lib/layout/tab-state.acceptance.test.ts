/**
 * 要件76(ターミナル)段階1 の受け入れテスト — Window ▸ Move Tab to New Window の灰色(読み替え 4・reviewer P3-1 を受けた
 * オーケストレーターの決定 2026-12-02。unit プロジェクト)
 *
 * タブの右クリックの Move Tab to New Window は terminal で無効(tab-menu)。メニューバーの Window ▸ Move Tab to New Window も、表のタブが
 * terminal の窓が前面のときは灰色にする。やり方は View ▸ Show Audio Spectrum(`spectrum_state`)・Raw Source(`raw_source_state`)と同じ:
 * 窓が「今の状態」をイベントで Rust に知らせ、Rust(`menu.rs` の `listen_tab_state`)が前面の窓の報告だけで `set_enabled` する。
 * Tauri command は足さない。
 *
 * ## 確定契約(公開 API・implementer はこれに従う=test-writer 決定 2026-12-02)
 *
 * ```ts
 * // --- 新規 src/lib/layout/tab-state.ts ---
 * import { getCurrentWindow } from '@tauri-apps/api/window';
 * import { activeTab, planMoveTabToNewWindow, type Workspace } from './tabs';
 * /** 窓 → Rust。menu.rs の `TAB_STATE_EVENT` と同じ綴り。 *\/
 * export const TAB_STATE_EVENT = 'tab_state';
 * export interface TabState { label: string; move_tab_to_new_window: boolean }
 * /** Window ▸ Move Tab to New Window を有効にするか = planMoveTabToNewWindow(ws, 表のタブ, rootUri) !== null(terminal・root 無しで false)。 *\/
 * export function canMoveTabToNewWindow(ws: Workspace, rootUri: string | null): boolean;
 * export function tabState(ws: Workspace, rootUri: string | null, label: string): TabState;
 * /** getCurrentWindow().emit(TAB_STATE_EVENT, tabState(ws, rootUri, win.label))。Tauri の外(jsdom)では黙る。 *\/
 * export async function announceTabState(ws: Workspace, rootUri: string | null): Promise<void>;
 * /** 登録の直後に 1 回報告し、窓が前面になるたび(onFocusChanged の payload が true)に current() を読み直して報告し直す。
 *  *  戻りの関数で購読を外す。Tauri の外では黙る(報告も購読もしない・投げない)。 *\/
 * export async function registerTabStateReporter(current: () => { ws: Workspace; rootUri: string | null }): Promise<() => void>;
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-02)
 * - 有効の判定は `planMoveTabToNewWindow(…) !== null` に一本化した(押したときに何が起きるかと同じ関数)。terminal と root の無い窓で
 *   灰色。空のタブは今どおり有効(right-click の方は documentUriOf で無効=要件92 からある食い違い。ここでは触れない)。
 *   代案=`activeTab(ws).content.kind !== 'terminal'` だけを見る(root の無い窓で有効のまま押しても何も起きない、が残る)
 * - 置き場は新しい `tab-state.ts`。`tab-menu.ts` は Tauri の API を import しない純粋な部品(MainArea が使う)なので、そこに
 *   `getCurrentWindow` を持ち込まない
 * - 前面になったときの報告し直しは `registerTabStateReporter` が `onFocusChanged` で担う(`registerSpectrumVisibilityListeners` と同じ)。
 *   `current` を関数で受けるのは、報告する瞬間の状態を読むため
 */
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const { emitted, focusHandlers, window: fakeWindow } = vi.hoisted(() => {
	const emitted: Array<{ event: string; payload: unknown }> = [];
	const focusHandlers: Array<(e: { payload: boolean }) => void> = [];
	const window = {
		label: 'vellis-1',
		throwOnGet: false,
		emit: async (event: string, payload?: unknown) => {
			emitted.push({ event, payload });
		},
		onFocusChanged: async (handler: (e: { payload: boolean }) => void) => {
			focusHandlers.push(handler);
			return () => {
				const at = focusHandlers.indexOf(handler);
				if (at >= 0) focusHandlers.splice(at, 1);
			};
		},
	};
	return { emitted, focusHandlers, window };
});

vi.mock('@tauri-apps/api/window', () => ({
	getCurrentWindow: () => {
		if (fakeWindow.throwOnGet) throw new Error('outside Tauri');
		return fakeWindow;
	},
}));

import { activateTab, activeTab, emptyWorkspace, newEmptyTab, newTerminalTab, openDocument, type Workspace } from './tabs';
import type { ContentContext } from './tab-content';
import { TAB_STATE_EVENT, announceTabState, canMoveTabToNewWindow, registerTabStateReporter, tabState } from './tab-state';

const clean: ContentContext = { isDirty: () => false };
const ROOT = 'file:///Users/a/notes';
const A = 'file:///Users/a/notes/a.md';

/** [A(文書), terminal] で表は引数の方。 */
function docAndTerminal(active: 'document' | 'terminal'): Workspace {
	const opened = openDocument(emptyWorkspace(), A, 'replace', clean);
	const a = activeTab(opened.workspace).id;
	const made = newTerminalTab(opened.workspace);
	return active === 'terminal' ? made.workspace : activateTab(made.workspace, a);
}

const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
	emitted.length = 0;
	focusHandlers.length = 0;
	fakeWindow.throwOnGet = false;
});

describe('TAB_STATE_EVENT: 値固定で、menu.rs の同名の pub const と同じ綴り', () => {
	test('値固定', () => {
		expect(TAB_STATE_EVENT).toBe('tab_state');
	});

	test('menu.rs に pub const TAB_STATE_EVENT: &str = "tab_state" がある', () => {
		const menu = readFileSync(resolve(__dirname, '../../../src-tauri/src/menu.rs'), 'utf-8');
		expect(menu).toMatch(/pub const TAB_STATE_EVENT: &str = "tab_state";/);
	});
});

describe('canMoveTabToNewWindow: 表のタブが移せるか(planMoveTabToNewWindow と同じ答え)', () => {
	test('文書のタブが表 → true', () => {
		expect(canMoveTabToNewWindow(docAndTerminal('document'), ROOT)).toBe(true);
	});

	test('terminal のタブが表 → false(読み替え 4)', () => {
		expect(canMoveTabToNewWindow(docAndTerminal('terminal'), ROOT)).toBe(false);
	});

	test('空のタブが表 → true(root だけの新しい窓=要件92 契約17 の 3 の今どおり)', () => {
		expect(canMoveTabToNewWindow(emptyWorkspace(), ROOT)).toBe(true);
		const made = newEmptyTab(docAndTerminal('terminal'));
		expect(canMoveTabToNewWindow(made.workspace, ROOT)).toBe(true);
	});

	test('root の無い窓(null・空文字)→ false(押しても何も起きない窓では灰色)', () => {
		expect(canMoveTabToNewWindow(docAndTerminal('document'), null)).toBe(false);
		expect(canMoveTabToNewWindow(docAndTerminal('document'), '')).toBe(false);
	});

	test('入力を変えない(純関数)', () => {
		const ws = docAndTerminal('terminal');
		const before = JSON.stringify(ws);
		canMoveTabToNewWindow(ws, ROOT);
		expect(JSON.stringify(ws)).toBe(before);
	});
});

// 要件92 第3段a で改めた(2026-11-30 由谷承認・契約11 の 3): 報告に split_right / split_down が入る(大きさを知らない=area 無しなら true)。
// 要件92 第4段で改めた(2026-11-30 由谷承認・契約21): 報告に maximize_group が入る(View ▸ Maximize Group の灰色。グループが 1 つなら false)。
// 値の判定は tab-menu.stage3.acceptance.test.ts。
describe('tabState: Rust へ渡す形は { label, move_tab_to_new_window, split_right, split_down, maximize_group }', () => {
	test('文書が表', () => {
		expect(tabState(docAndTerminal('document'), ROOT, 'vellis-2')).toEqual({ label: 'vellis-2', move_tab_to_new_window: true, split_right: true, split_down: true, maximize_group: false });
	});

	test('terminal が表', () => {
		expect(tabState(docAndTerminal('terminal'), ROOT, 'main')).toEqual({ label: 'main', move_tab_to_new_window: false, split_right: true, split_down: true, maximize_group: false });
	});
});

describe('announceTabState: getCurrentWindow().emit(TAB_STATE_EVENT, { label, move_tab_to_new_window, split_right, split_down, maximize_group })', () => {
	test('窓の label を付けて 1 回 emit する', async () => {
		await announceTabState(docAndTerminal('terminal'), ROOT);
		expect(emitted).toEqual([{ event: 'tab_state', payload: { label: 'vellis-1', move_tab_to_new_window: false, split_right: true, split_down: true, maximize_group: false } }]);
	});

	test('表が文書なら true を報告する', async () => {
		await announceTabState(docAndTerminal('document'), ROOT);
		expect(emitted).toEqual([{ event: 'tab_state', payload: { label: 'vellis-1', move_tab_to_new_window: true, split_right: true, split_down: true, maximize_group: false } }]);
	});

	test('Tauri の外(getCurrentWindow が投げる)では黙る(投げない・emit しない)', async () => {
		fakeWindow.throwOnGet = true;
		await expect(announceTabState(docAndTerminal('document'), ROOT)).resolves.toBeUndefined();
		expect(emitted).toEqual([]);
	});
});

describe('registerTabStateReporter: 登録の直後に 1 回、前面になるたびに current() を読み直して報告する', () => {
	test('登録で 1 回報告し、onFocusChanged を 1 つ購読する', async () => {
		const off = await registerTabStateReporter(() => ({ ws: docAndTerminal('terminal'), rootUri: ROOT }));
		await settle();
		expect(emitted).toEqual([{ event: 'tab_state', payload: { label: 'vellis-1', move_tab_to_new_window: false, split_right: true, split_down: true, maximize_group: false } }]);
		expect(focusHandlers).toHaveLength(1);
		off();
	});

	test('前面になった(payload true)→ そのときの current() で報告し直す。前面でなくなった(false)→ 報告しない', async () => {
		let state = docAndTerminal('terminal');
		const off = await registerTabStateReporter(() => ({ ws: state, rootUri: ROOT }));
		await settle();
		emitted.length = 0;
		state = docAndTerminal('document');
		focusHandlers[0]({ payload: true });
		await settle();
		expect(emitted).toEqual([{ event: 'tab_state', payload: { label: 'vellis-1', move_tab_to_new_window: true, split_right: true, split_down: true, maximize_group: false } }]);
		emitted.length = 0;
		focusHandlers[0]({ payload: false });
		await settle();
		expect(emitted).toEqual([]);
		off();
	});

	test('戻りの関数で購読を外す', async () => {
		const off = await registerTabStateReporter(() => ({ ws: emptyWorkspace(), rootUri: ROOT }));
		await settle();
		expect(focusHandlers).toHaveLength(1);
		off();
		expect(focusHandlers).toHaveLength(0);
	});

	test('Tauri の外では黙る(投げない・報告も購読もしない)', async () => {
		fakeWindow.throwOnGet = true;
		const off = await registerTabStateReporter(() => ({ ws: emptyWorkspace(), rootUri: ROOT }));
		await settle();
		expect(emitted).toEqual([]);
		expect(focusHandlers).toHaveLength(0);
		expect(() => off()).not.toThrow();
	});
});
