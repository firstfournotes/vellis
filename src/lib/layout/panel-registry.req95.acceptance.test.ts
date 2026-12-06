/**
 * 要件95(tmux のパネル)段階1 の受け入れテスト — AC-95-1: パネルの登録簿の 5 行目 `tmux`(契約1。unit プロジェクト)
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-05)
 * ```ts
 * // src/lib/layout/panel-registry.ts
 * export type PanelId = 'explorer' | 'recent-files' | 'find-in-folder' | 'marks' | 'tmux';
 * PANEL_TABLE[4] = { id: 'tmux', title: 'TMUX', defaultSide: 'right', defaultVisible: true }   // フラグなし(配布版にも載る)
 * ```
 * 既定の配置(side-layout.ts の defaultSideLayout)は表から導かれるので、右に tmux が出て右は畳まれない。
 */
import { describe, expect, test } from 'vitest';
import { PANEL_IDS, PANEL_TABLE, isPanelId, panelRegistry } from './panel-registry';
import { defaultSideLayout, isPanelShown, isSideShown, sideOf, visiblePanels } from './side-layout';

describe('AC-95-1: PANEL_TABLE に tmux(TMUX・right・既定で表示・フラグなし)が今の 4 行の後にある', () => {
	test('5 行目が tmux', () => {
		expect(PANEL_TABLE).toHaveLength(5);
		const row = PANEL_TABLE[4];
		expect({ id: row.id, title: row.title, defaultSide: row.defaultSide, defaultVisible: row.defaultVisible }).toEqual({
			id: 'tmux',
			title: 'TMUX',
			defaultSide: 'right',
			defaultVisible: true,
		});
		expect(row.flag).toBeUndefined();
	});

	test('今の 4 行は変わらない(順も)', () => {
		expect(PANEL_TABLE.slice(0, 4).map((r) => r.id)).toEqual(['explorer', 'recent-files', 'find-in-folder', 'marks']);
		expect([...PANEL_IDS]).toEqual(['explorer', 'recent-files', 'find-in-folder', 'marks', 'tmux']);
	});

	test('isPanelId と panelRegistry: tmux はフラグに関係なく登録簿に載る(配布版にも)', () => {
		expect(isPanelId('tmux')).toBe(true);
		expect(panelRegistry(() => false).map((r) => r.id)).toEqual(['explorer', 'recent-files', 'find-in-folder', 'tmux']);
		expect(panelRegistry(() => true).map((r) => r.id)).toEqual(['explorer', 'recent-files', 'find-in-folder', 'marks', 'tmux']);
	});
});

describe('AC-95-1: 既定の配置で tmux は右に出ていて、右のサイド領域は畳まれない', () => {
	test('開発用(marks あり): 右= marks, tmux。hidden に tmux は無い', () => {
		const layout = defaultSideLayout(panelRegistry(() => true));
		expect(layout.sides.right.panels).toEqual(['marks', 'tmux']);
		expect(layout.hidden).not.toContain('tmux');
		expect(layout.sides.right.collapsed).toBe(false);
		expect(visiblePanels(layout, 'right')).toEqual(['tmux']);
		expect(isPanelShown(layout, 'tmux')).toBe(true);
		expect(isSideShown(layout, 'right')).toBe(true);
		expect(sideOf(layout, 'tmux')).toBe('right');
		// 左は今までどおり
		expect(visiblePanels(layout, 'left')).toEqual(['explorer', 'recent-files']);
	});

	test('配布版(marks なし): 右= tmux だけ', () => {
		const layout = defaultSideLayout(panelRegistry(() => false));
		expect(layout.sides.right.panels).toEqual(['tmux']);
		expect(layout.sides.right.collapsed).toBe(false);
		expect(isPanelShown(layout, 'tmux')).toBe(true);
	});
});
