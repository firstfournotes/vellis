/**
 * 要件102(Agents のパネル)ステージ1 周回1 の受け入れテスト — AC-102-1: パネルの登録簿に `agents`(契約1。unit プロジェクト)
 * Rust の側(PANEL_IDS・View ▸ Panels)は src-tauri/tests/acceptance_req102.rs。
 *
 * ## 実装への契約(test-writer 決定 2026-12-10)
 * ```ts
 * // src/lib/layout/panel-registry.ts
 * export type PanelId = 'explorer' | 'recent-files' | 'find-in-folder' | 'marks' | 'agents' | 'tmux';
 * PANEL_TABLE[4] = { id: 'agents', title: 'AGENTS', defaultSide: 'right', defaultVisible: true }   // フラグなし(配布版にも載る)
 * PANEL_TABLE[5] = tmux の行(要件95 のまま)
 * ```
 * 既定の配置(side-layout.ts の defaultSideLayout)は表から導かれるので、右は開発版 marks・agents・tmux / 配布版 agents・tmux。
 *
 * ## 赤の源
 * 今の表に agents の行が無い(5 行)ので赤。
 */
import { describe, expect, test } from 'vitest';
import { PANEL_IDS, PANEL_TABLE, isPanelId, panelRegistry } from './panel-registry';
import { defaultSideLayout, isPanelShown, isSideShown, sideOf, visiblePanels } from './side-layout';

describe('AC-102-1: PANEL_TABLE に agents(AGENTS・right・既定で表示・フラグなし)が marks の後・tmux の前にある', () => {
	test('6 行で、5 行目が agents・6 行目が tmux', () => {
		expect(PANEL_TABLE).toHaveLength(6);
		const row = PANEL_TABLE[4];
		expect({ id: row.id, title: row.title, defaultSide: row.defaultSide, defaultVisible: row.defaultVisible }).toEqual({
			id: 'agents',
			title: 'AGENTS',
			defaultSide: 'right',
			defaultVisible: true,
		});
		expect(row.flag).toBeUndefined();
		const tmux = PANEL_TABLE[5];
		expect({ id: tmux.id, title: tmux.title, defaultSide: tmux.defaultSide, defaultVisible: tmux.defaultVisible, flag: tmux.flag }).toEqual({
			id: 'tmux',
			title: 'TMUX',
			defaultSide: 'right',
			defaultVisible: true,
			flag: undefined,
		});
	});

	test('PANEL_IDS と isPanelId', () => {
		expect([...PANEL_IDS]).toEqual(['explorer', 'recent-files', 'find-in-folder', 'marks', 'agents', 'tmux']);
		expect(isPanelId('agents')).toBe(true);
		expect(isPanelId('Agents')).toBe(false);
		expect(isPanelId('agent')).toBe(false);
	});

	test('panelRegistry: agents はフラグに関係なく載る(配布版にも)', () => {
		expect(panelRegistry(() => false).map((r) => r.id)).toEqual(['explorer', 'recent-files', 'find-in-folder', 'agents', 'tmux']);
		expect(panelRegistry(() => true).map((r) => r.id)).toEqual(['explorer', 'recent-files', 'find-in-folder', 'marks', 'agents', 'tmux']);
	});
});

describe('AC-102-1: 既定の配置で右= 開発版 marks・agents・tmux / 配布版 agents・tmux(agents は tmux の上)', () => {
	test('開発用(marks あり)', () => {
		const layout = defaultSideLayout(panelRegistry(() => true));
		expect(layout.sides.right.panels).toEqual(['marks', 'agents', 'tmux']);
		expect(visiblePanels(layout, 'right')).toEqual(['agents', 'tmux']);
		expect(layout.hidden).not.toContain('agents');
		expect(layout.sides.right.collapsed).toBe(false);
		expect(isPanelShown(layout, 'agents')).toBe(true);
		expect(isSideShown(layout, 'right')).toBe(true);
		expect(sideOf(layout, 'agents')).toBe('right');
		// 左は今までどおり
		expect(visiblePanels(layout, 'left')).toEqual(['explorer', 'recent-files']);
	});

	test('配布版(marks なし)', () => {
		const layout = defaultSideLayout(panelRegistry(() => false));
		expect(layout.sides.right.panels).toEqual(['agents', 'tmux']);
		expect(visiblePanels(layout, 'right')).toEqual(['agents', 'tmux']);
		expect(layout.sides.right.collapsed).toBe(false);
		expect(isPanelShown(layout, 'agents')).toBe(true);
		expect(isPanelShown(layout, 'tmux')).toBe(true);
	});
});
