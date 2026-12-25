/**
 * 要件92 第1段の受け入れテスト(docs/requirements/req-92.md)— AC-92-18 のフロント側(契約21・契約4 の 2・契約6 の 1)
 * (unit プロジェクト・`src/lib/layout/side-layout-menu.ts` と menu.rs の綴りの一致)
 *
 * View ▸ Show Left Sidebar / Show Right Sidebar・View ▸ Panels ▸(各パネルのチェック・Reset Panel Layout)は Rust の
 * menu.rs が項目を持ち、押されたら前面の窓へイベントを送る。窓はイベントを配置の純関数に写し、配置が変わるたびに
 * チェック印の材料(どちらの側が開いているか・どのパネルを出しているか)を Rust に知らせる(`format_toolbar_state` /
 * `spectrum_state` と同じ流儀)。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-11-30)
 * ```ts
 * // src/lib/layout/side-layout-menu.ts
 * export const MENU_SHOW_LEFT_SIDEBAR_EVENT = 'menu_show_left_sidebar';     // Rust → 前面の窓(payload 無し)
 * export const MENU_SHOW_RIGHT_SIDEBAR_EVENT = 'menu_show_right_sidebar';
 * export const MENU_TOGGLE_PANEL_EVENT = 'menu_toggle_panel';               // Rust → 前面の窓(payload = パネルの識別子の文字列)
 * export const MENU_RESET_PANEL_LAYOUT_EVENT = 'menu_reset_panel_layout';
 * export const SIDE_LAYOUT_STATE_EVENT = 'side_layout_state';               // 窓 → Rust { left_shown, right_shown, panels }
 * export interface SideLayoutState { left_shown: boolean; right_shown: boolean; panels: Record<string, boolean> }
 * export function sideLayoutState(layout: SideLayout, registry: PanelDefinition[]): SideLayoutState;
 *   // left_shown / right_shown = !collapsed。panels[id] = 出しているか(hidden に無い)を登録簿の全 id について
 * export function applySideLayoutMenuEvent(layout: SideLayout, event: { name: string; payload?: unknown }, registry): SideLayout;
 *   // MENU_SHOW_*_SIDEBAR → toggleSideCollapsed・MENU_TOGGLE_PANEL(payload が登録簿の id)→ 出していれば hidePanel /
 *   // 隠していれば revealPanel(出す・見出しの畳みを解く・その側を開く=周回 2・reviewer P3-2)・
 *   // MENU_RESET_PANEL_LAYOUT → resetSideLayout(registry)。知らない名前・知らない payload → 変えない
 * export async function announceSideLayoutState(layout: SideLayout, registry: PanelDefinition[]): Promise<void>;
 *   // getCurrentWindow().emit(SIDE_LAYOUT_STATE_EVENT, sideLayoutState(...))。Tauri の外では黙る(本テストでは呼ばない)
 * ```
 * menu.rs の `pub const` と同じ綴り(MENU_SHOW_LEFT_SIDEBAR_EVENT ほか 5 つ)。
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { panelRegistry } from './panel-registry';
import { defaultSideLayout, hidePanel, isPanelShown, revealPanel, setPanelFolded, setSideCollapsed, showPanel, movePanel } from './side-layout';
import {
	MENU_RESET_PANEL_LAYOUT_EVENT,
	MENU_SHOW_LEFT_SIDEBAR_EVENT,
	MENU_SHOW_RIGHT_SIDEBAR_EVENT,
	MENU_TOGGLE_PANEL_EVENT,
	SIDE_LAYOUT_STATE_EVENT,
	applySideLayoutMenuEvent,
	sideLayoutState,
} from './side-layout-menu';

// 要件95 段階1(2026-12-05): 登録簿に tmux(右・既定で表示)が増えたが、このテストは要件92 の 4 行の配置の振る舞いを固定しているので除いて導く。tmux の既定の配置は panel-registry.req95.acceptance.test.ts が見る。
// 要件102 ステージ1(2026-12-10 由谷承認 1): 登録簿に agents(右・既定で表示・tmux の前)が増えたので、tmux と同じく除いて導く。agents の既定の配置は panel-registry.req102.acceptance.test.ts が見る。
const REGISTRY = panelRegistry(() => true).filter((r) => r.id !== 'sessions'); // 要件111(B・期待は同じ): 要件92 の行だけを見る。前= tmux・agents を除く
const REGISTRY_RELEASE = panelRegistry(() => false).filter((r) => r.id !== 'sessions'); // 要件111(B・期待は同じ): 要件92 の行だけを見る。前= tmux・agents を除く
const MENU_RS = resolve(__dirname, '../../../src-tauri/src/menu.rs');

/** menu.rs の `pub const NAME: &str = "…";` の値。 */
function rustConst(name: string): string | null {
	const code = readFileSync(MENU_RS, 'utf-8');
	const m = new RegExp(`pub const ${name}: &str = "([^"]*)";`).exec(code);
	return m ? m[1]! : null;
}

describe('AC-92-18: イベント名は値固定で、menu.rs の同名の pub const と同じ綴り', () => {
	test('値固定', () => {
		expect(MENU_SHOW_LEFT_SIDEBAR_EVENT).toBe('menu_show_left_sidebar');
		expect(MENU_SHOW_RIGHT_SIDEBAR_EVENT).toBe('menu_show_right_sidebar');
		expect(MENU_TOGGLE_PANEL_EVENT).toBe('menu_toggle_panel');
		expect(MENU_RESET_PANEL_LAYOUT_EVENT).toBe('menu_reset_panel_layout');
		expect(SIDE_LAYOUT_STATE_EVENT).toBe('side_layout_state');
	});

	test('menu.rs に同じ綴りの pub const がある', () => {
		expect(rustConst('MENU_SHOW_LEFT_SIDEBAR_EVENT')).toBe(MENU_SHOW_LEFT_SIDEBAR_EVENT);
		expect(rustConst('MENU_SHOW_RIGHT_SIDEBAR_EVENT')).toBe(MENU_SHOW_RIGHT_SIDEBAR_EVENT);
		expect(rustConst('MENU_TOGGLE_PANEL_EVENT')).toBe(MENU_TOGGLE_PANEL_EVENT);
		expect(rustConst('MENU_RESET_PANEL_LAYOUT_EVENT')).toBe(MENU_RESET_PANEL_LAYOUT_EVENT);
		expect(rustConst('SIDE_LAYOUT_STATE_EVENT')).toBe(SIDE_LAYOUT_STATE_EVENT);
	});

	test('5 つは互いに別の名前で、既存のメニューのイベント名と重ならない', () => {
		const names = [MENU_SHOW_LEFT_SIDEBAR_EVENT, MENU_SHOW_RIGHT_SIDEBAR_EVENT, MENU_TOGGLE_PANEL_EVENT, MENU_RESET_PANEL_LAYOUT_EVENT, SIDE_LAYOUT_STATE_EVENT];
		expect(new Set(names).size).toBe(5);
		for (const existing of ['menu_find_in_folder', 'menu_recent_files', 'menu_show_format_toolbar', 'menu_show_spectrum', 'show_marks']) {
			expect(names).not.toContain(existing);
		}
	});
});

describe('契約21・契約6 の 1: sideLayoutState — チェック印の材料', () => {
	test('既定: 左は開いている・右は畳んでいる。explorer / recent-files は出している・find-in-folder / marks は出していない', () => {
		expect(sideLayoutState(defaultSideLayout(REGISTRY), REGISTRY)).toEqual({
			left_shown: true,
			right_shown: false,
			panels: { explorer: true, 'recent-files': true, 'find-in-folder': false, marks: false },
		});
	});

	test('左を畳む・右を開く・find-in-folder を出す → そのとおりに映る', () => {
		let l = defaultSideLayout(REGISTRY);
		l = setSideCollapsed(l, 'left', true);
		l = setSideCollapsed(l, 'right', false);
		l = showPanel(l, 'find-in-folder');
		expect(sideLayoutState(l, REGISTRY)).toEqual({
			left_shown: false,
			right_shown: true,
			panels: { explorer: true, 'recent-files': true, 'find-in-folder': true, marks: false },
		});
	});

	test('配布版の登録簿では panels に marks が無い', () => {
		const s = sideLayoutState(defaultSideLayout(REGISTRY_RELEASE), REGISTRY_RELEASE);
		expect(Object.keys(s.panels).sort()).toEqual(['explorer', 'find-in-folder', 'recent-files']);
	});

	test('出しているか(hidden)だけを見る。畳んだ(folded)側の側のパネルも「出している」', () => {
		const l = setSideCollapsed(defaultSideLayout(REGISTRY), 'left', true);
		expect(sideLayoutState(l, REGISTRY).panels.explorer).toBe(true);
	});
});

describe('契約21・契約4 の 2・契約6 の 1: applySideLayoutMenuEvent — メニューのイベントを配置に写す', () => {
	const base = defaultSideLayout(REGISTRY);

	test('Show Left Sidebar → 左の collapsed を反転(2 回で戻る)', () => {
		const once = applySideLayoutMenuEvent(base, { name: MENU_SHOW_LEFT_SIDEBAR_EVENT }, REGISTRY);
		expect(once.sides.left.collapsed).toBe(true);
		expect(once.sides.right.collapsed).toBe(true);
		expect(applySideLayoutMenuEvent(once, { name: MENU_SHOW_LEFT_SIDEBAR_EVENT }, REGISTRY)).toEqual(base);
	});

	test('Show Right Sidebar → 右の collapsed を反転(空の右を開く=札を出す側の状態)', () => {
		const once = applySideLayoutMenuEvent(base, { name: MENU_SHOW_RIGHT_SIDEBAR_EVENT }, REGISTRY);
		expect(once.sides.right.collapsed).toBe(false);
		expect(once.sides.left.collapsed).toBe(false);
	});

	// 要件92 第1段で改めた(2026-11-30 由谷承認・周回 2・reviewer P3-2): メニューで「出す」側は見えるようにする=revealPanel
	//(出す・見出しの畳みを解く・その側を開く)。隠す側は今どおり hidePanel。
	test('Panels ▸ Search(payload find-in-folder)→ revealPanel(出す)。もう一度 → hidePanel(隠す)', () => {
		const shown = applySideLayoutMenuEvent(base, { name: MENU_TOGGLE_PANEL_EVENT, payload: 'find-in-folder' }, REGISTRY);
		expect(shown).toEqual(revealPanel(base, 'find-in-folder'));
		expect(shown.hidden).not.toContain('find-in-folder');
		expect(isPanelShown(shown, 'find-in-folder')).toBe(true);
		const hidden = applySideLayoutMenuEvent(shown, { name: MENU_TOGGLE_PANEL_EVENT, payload: 'find-in-folder' }, REGISTRY);
		expect(hidden).toEqual(hidePanel(shown, 'find-in-folder'));
	});

	test('人が畳んだ左で、畳んであった SEARCH を Panels ▸ Search で出す → 左が開き・畳みも解け・見える(P3-2)', () => {
		let l = setSideCollapsed(base, 'left', true);
		l = setPanelFolded(l, 'find-in-folder', true);
		const shown = applySideLayoutMenuEvent(l, { name: MENU_TOGGLE_PANEL_EVENT, payload: 'find-in-folder' }, REGISTRY);
		expect(shown).toEqual(revealPanel(l, 'find-in-folder'));
		expect(shown.sides.left.collapsed).toBe(false);
		expect(shown.folded).not.toContain('find-in-folder');
		expect(isPanelShown(shown, 'find-in-folder')).toBe(true);
	});

	test('隠す側は側の畳みに触れない(explorer を隠しても左は開いたまま・畳んだ recent-files はそのまま)', () => {
		const l = setPanelFolded(base, 'recent-files', true);
		const hidden = applySideLayoutMenuEvent(l, { name: MENU_TOGGLE_PANEL_EVENT, payload: 'explorer' }, REGISTRY);
		expect(hidden).toEqual(hidePanel(l, 'explorer'));
		expect(hidden.sides.left.collapsed).toBe(false);
		expect(hidden.folded).toEqual(['recent-files']);
	});

	test('Panels ▸ Marks(右・畳んである)→ marks が出て右の collapsed が解ける', () => {
		const next = applySideLayoutMenuEvent(base, { name: MENU_TOGGLE_PANEL_EVENT, payload: 'marks' }, REGISTRY);
		expect(next.hidden).not.toContain('marks');
		expect(next.sides.right.collapsed).toBe(false);
	});

	test('知らない payload(outline・数値・無し)・配布版の marks → 変えない', () => {
		expect(applySideLayoutMenuEvent(base, { name: MENU_TOGGLE_PANEL_EVENT, payload: 'outline' }, REGISTRY)).toEqual(base);
		expect(applySideLayoutMenuEvent(base, { name: MENU_TOGGLE_PANEL_EVENT, payload: 1 }, REGISTRY)).toEqual(base);
		expect(applySideLayoutMenuEvent(base, { name: MENU_TOGGLE_PANEL_EVENT }, REGISTRY)).toEqual(base);
		const release = defaultSideLayout(REGISTRY_RELEASE);
		expect(applySideLayoutMenuEvent(release, { name: MENU_TOGGLE_PANEL_EVENT, payload: 'marks' }, REGISTRY_RELEASE)).toEqual(release);
	});

	test('Reset Panel Layout → 既定(契約4 の 6)', () => {
		let l = movePanel(base, 'explorer', 'right');
		l = setSideCollapsed(l, 'left', true);
		expect(applySideLayoutMenuEvent(l, { name: MENU_RESET_PANEL_LAYOUT_EVENT }, REGISTRY)).toEqual(defaultSideLayout(REGISTRY));
	});

	test('知らないイベント名 → 変えない', () => {
		expect(applySideLayoutMenuEvent(base, { name: 'menu_zoom_in' }, REGISTRY)).toEqual(base);
	});

	test('入力を変えない(純関数)', () => {
		const before = JSON.parse(JSON.stringify(base));
		applySideLayoutMenuEvent(base, { name: MENU_SHOW_LEFT_SIDEBAR_EVENT }, REGISTRY);
		applySideLayoutMenuEvent(base, { name: MENU_TOGGLE_PANEL_EVENT, payload: 'marks' }, REGISTRY);
		expect(base).toEqual(before);
	});
});
