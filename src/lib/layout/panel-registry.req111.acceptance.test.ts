/**
 * 要件111(Sessions のパネル)ステージ1 第2周a の受け入れテスト — AC-111-1: パネルの登録簿は `sessions` 1 つで、前の
 * `agents`(無ければ `tmux`)の置き場・表示・畳み・高さの控えを引き継ぐ(docs/requirements/req-111.md (a)・契約1。unit プロジェクト)
 * Rust の側(PANEL_IDS・View ▸ Panels)は src-tauri/tests/acceptance_req111b.rs。Show All の控え(キー `vellis.tmux-panel` を
 * 使い続ける)は src/lib/tmux-panel.req95.acceptance.test.ts「AC-95-3」と SessionsPanel.tmux-req95.wiring.test.ts。
 *
 * 要件95・102 の登録簿のテスト(panel-registry.req95・req102.acceptance.test.ts)は、tmux・agents の行が契約1 で無くなったので
 * 消し、ここに替えた(要件111 第2周a・2026-12-18)。
 *
 * ## 実装への契約(test-writer 決定 2026-12-18)
 * ```ts
 * // src/lib/layout/panel-registry.ts
 * export type PanelId = 'explorer' | 'recent-files' | 'find-in-folder' | 'marks' | 'sessions';
 * PANEL_TABLE[4] = { id: 'sessions', title: 'SESSIONS', defaultSide: 'right', defaultVisible: true }   // フラグなし(配布版にも載る)
 *
 * // src/lib/layout/side-layout.ts
 * export function migrateSessionsPanel(input: unknown): unknown;
 *   // 保存してあった配置(形を確かめる前の値)の `agents`(sides.*.panels のどちらにも無ければ `tmux`)を、同じ側・同じ位置で
 *   // `sessions` に替え、もう片方を panels から外す。hidden・folded に元の id があれば `sessions` を入れ、heights の元の id の値を
 *   // `sessions` に移す。panels にもう `sessions` がある・agents も tmux も無い・形が違う値は、そのまま返す。入力は変えない
 * normalizeSideLayout(input, registry) は最初に migrateSessionsPanel(input) を通す
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-18)
 * - 「agents の控えが無ければ tmux のもの」(契約1)の「控えがある」= 保存した配置の panels(左右どちらか)に `agents` があること。
 *   置き場は必ず panels にあり(不変条件)、hidden・folded・heights は置き場に付いて回るので、置き場の有無で決める
 * - hidden・folded は元の id があるときだけ `sessions` を入れる(元の id が表示・開いていたなら sessions も表示・開いている)
 * - 移したあとの agents・tmux の id は normalizeSideLayout が知らない id として捨てる(ここでは panels から外すことだけを見る)
 *
 * ## 赤の源
 * 今の表は agents・tmux の 2 行で sessions が無く、migrateSessionsPanel も無い。
 */
import { describe, expect, test } from 'vitest';
import { PANEL_IDS, PANEL_TABLE, isPanelId, panelRegistry, type PanelId } from './panel-registry';
import * as sideLayout from './side-layout';
import { SIDE_LAYOUT_VERSION, defaultSideLayout, isPanelShown, isSideShown, normalizeSideLayout, sideOf, visiblePanels } from './side-layout';

type Migrate = (input: unknown) => unknown;
const migrate = (input: unknown): unknown => {
	const fn = (sideLayout as unknown as { migrateSessionsPanel?: Migrate }).migrateSessionsPanel;
	expect(typeof fn, 'side-layout.ts exports migrateSessionsPanel').toBe('function');
	return (fn as Migrate)(input);
};

const DEV = () => panelRegistry(() => true);
const RELEASE = () => panelRegistry(() => false);

/** 要件102・95 のころに保存した配置(右= marks・agents・tmux)。 */
function savedLayout(over: Partial<{
	left: string[];
	right: string[];
	hidden: string[];
	folded: string[];
	heights: Record<string, number>;
	rightCollapsed: boolean;
}> = {}) {
	return {
		version: SIDE_LAYOUT_VERSION,
		sides: {
			left: { panels: over.left ?? ['explorer', 'recent-files', 'find-in-folder'], collapsed: false, width: 260 },
			right: { panels: over.right ?? ['marks', 'agents', 'tmux'], collapsed: over.rightCollapsed ?? false, width: 300 }
		},
		hidden: over.hidden ?? ['find-in-folder', 'marks'],
		heights: over.heights ?? {},
		folded: over.folded ?? []
	};
}

describe('AC-111-1: PANEL_TABLE は sessions(SESSIONS・right・既定で表示・フラグなし)1 つで、tmux と agents は無い', () => {
	test('5 行で、最後(5 行目)が sessions', () => {
		expect(PANEL_TABLE).toHaveLength(5);
		const row = PANEL_TABLE[4];
		expect({ id: row.id, title: row.title, defaultSide: row.defaultSide, defaultVisible: row.defaultVisible, flag: row.flag }).toEqual({
			id: 'sessions',
			title: 'SESSIONS',
			defaultSide: 'right',
			defaultVisible: true,
			flag: undefined
		});
		expect(PANEL_TABLE.map((r) => r.id)).not.toContain('tmux');
		expect(PANEL_TABLE.map((r) => r.id)).not.toContain('agents');
	});

	test('PANEL_IDS と isPanelId', () => {
		expect([...PANEL_IDS]).toEqual(['explorer', 'recent-files', 'find-in-folder', 'marks', 'sessions']);
		expect(isPanelId('sessions')).toBe(true);
		expect(isPanelId('tmux')).toBe(false);
		expect(isPanelId('agents')).toBe(false);
		expect(isPanelId('Sessions')).toBe(false);
	});

	test('panelRegistry: sessions はフラグに関係なく載る(配布版にも)', () => {
		expect(RELEASE().map((r) => r.id)).toEqual(['explorer', 'recent-files', 'find-in-folder', 'sessions']);
		expect(DEV().map((r) => r.id)).toEqual(['explorer', 'recent-files', 'find-in-folder', 'marks', 'sessions']);
	});
});

describe('AC-111-1: 既定の配置で右= 開発版 marks・sessions / 配布版 sessions(sessions は出ていて右は畳まれない)', () => {
	test('開発用(marks あり)', () => {
		const layout = defaultSideLayout(DEV());
		expect(layout.sides.right.panels).toEqual(['marks', 'sessions']);
		expect(visiblePanels(layout, 'right')).toEqual(['sessions']);
		expect(layout.hidden).not.toContain('sessions');
		expect(layout.sides.right.collapsed).toBe(false);
		expect(isPanelShown(layout, 'sessions')).toBe(true);
		expect(isSideShown(layout, 'right')).toBe(true);
		expect(sideOf(layout, 'sessions')).toBe('right');
		expect(visiblePanels(layout, 'left')).toEqual(['explorer', 'recent-files']);
	});

	test('配布版(marks なし)', () => {
		const layout = defaultSideLayout(RELEASE());
		expect(layout.sides.right.panels).toEqual(['sessions']);
		expect(layout.sides.right.collapsed).toBe(false);
		expect(isPanelShown(layout, 'sessions')).toBe(true);
	});
});

describe('AC-111-1: migrateSessionsPanel — agents(無ければ tmux)の置き場・表示・畳み・高さを sessions に引き継ぐ', () => {
	test('agents と tmux の両方がある: agents の位置に sessions、tmux は外れる', () => {
		const out = migrate(savedLayout()) as ReturnType<typeof savedLayout>;
		expect(out.sides.right.panels).toEqual(['marks', 'sessions']);
		expect(out.sides.left.panels).toEqual(['explorer', 'recent-files', 'find-in-folder']);
	});

	test('agents が tmux の後ろにあっても、agents の位置に sessions', () => {
		const out = migrate(savedLayout({ right: ['tmux', 'marks', 'agents'] })) as ReturnType<typeof savedLayout>;
		expect(out.sides.right.panels).toEqual(['marks', 'sessions']);
	});

	test('agents が左・tmux が右: 左の agents の位置に sessions、右の tmux は外れる', () => {
		const out = migrate(
			savedLayout({ left: ['explorer', 'agents', 'recent-files', 'find-in-folder'], right: ['marks', 'tmux'] })
		) as ReturnType<typeof savedLayout>;
		expect(out.sides.left.panels).toEqual(['explorer', 'sessions', 'recent-files', 'find-in-folder']);
		expect(out.sides.right.panels).toEqual(['marks']);
	});

	test('agents が無い(要件102 の前の控え): tmux の位置に sessions', () => {
		const out = migrate(savedLayout({ left: ['explorer', 'tmux', 'recent-files', 'find-in-folder'], right: ['marks'] })) as ReturnType<
			typeof savedLayout
		>;
		expect(out.sides.left.panels).toEqual(['explorer', 'sessions', 'recent-files', 'find-in-folder']);
		expect(out.sides.right.panels).toEqual(['marks']);
	});

	test('表示: agents を隠していれば sessions も隠す(tmux を隠していても agents の控えに従う)', () => {
		const hiddenAgents = migrate(savedLayout({ hidden: ['find-in-folder', 'marks', 'agents'] })) as ReturnType<typeof savedLayout>;
		expect(hiddenAgents.hidden).toContain('sessions');
		const hiddenTmux = migrate(savedLayout({ hidden: ['find-in-folder', 'marks', 'tmux'] })) as ReturnType<typeof savedLayout>;
		expect(hiddenTmux.hidden).not.toContain('sessions');
	});

	test('表示: agents が無ければ tmux の控え(隠していれば sessions も隠す)', () => {
		const out = migrate(savedLayout({ right: ['marks', 'tmux'], hidden: ['find-in-folder', 'marks', 'tmux'] })) as ReturnType<
			typeof savedLayout
		>;
		expect(out.hidden).toContain('sessions');
	});

	test('畳み: agents を見出しで畳んでいれば sessions も畳む・tmux だけなら畳まない', () => {
		expect((migrate(savedLayout({ folded: ['agents'] })) as ReturnType<typeof savedLayout>).folded).toContain('sessions');
		expect((migrate(savedLayout({ folded: ['tmux'] })) as ReturnType<typeof savedLayout>).folded).not.toContain('sessions');
		expect(
			(migrate(savedLayout({ right: ['marks', 'tmux'], folded: ['tmux'] })) as ReturnType<typeof savedLayout>).folded
		).toContain('sessions');
	});

	test('高さ: agents の高さを sessions に(agents が無ければ tmux の高さ)', () => {
		const both = migrate(savedLayout({ heights: { agents: 240, tmux: 180 } })) as ReturnType<typeof savedLayout>;
		expect(both.heights.sessions).toBe(240);
		const tmuxOnly = migrate(savedLayout({ right: ['marks', 'tmux'], heights: { tmux: 180 } })) as ReturnType<typeof savedLayout>;
		expect(tmuxOnly.heights.sessions).toBe(180);
		const none = migrate(savedLayout({ heights: { tmux: 180 } })) as ReturnType<typeof savedLayout>;
		expect(none.heights.sessions).toBeUndefined();
	});

	test('もう sessions がある・agents も tmux も無い・形が違う値は、そのまま返す', () => {
		const already = savedLayout({ right: ['marks', 'sessions'], hidden: ['marks'] });
		expect(migrate(already)).toEqual(already);
		const neither = savedLayout({ right: ['marks'] });
		expect(migrate(neither)).toEqual(neither);
		for (const odd of [null, undefined, 1, 'x', [], { version: SIDE_LAYOUT_VERSION }, { version: SIDE_LAYOUT_VERSION, sides: 3 }]) {
			expect(migrate(odd)).toEqual(odd);
		}
	});

	test('入力は変えない', () => {
		const input = savedLayout({ hidden: ['agents'], folded: ['agents'], heights: { agents: 240 } });
		const copy = JSON.parse(JSON.stringify(input));
		migrate(input);
		expect(input).toEqual(copy);
	});
});

describe('AC-111-1: normalizeSideLayout は保存してあった agents・tmux の控えを sessions に引き継ぐ', () => {
	test('開発版: 右= marks・sessions(sessions は agents の位置)、hidden に agents・tmux は残らない', () => {
		const out = normalizeSideLayout(savedLayout(), DEV());
		expect(out.sides.right.panels).toEqual(['marks', 'sessions']);
		expect(out.sides.right.width).toBe(300);
		expect(out.hidden).toEqual(['find-in-folder', 'marks']);
		expect(isPanelShown(out, 'sessions')).toBe(true);
	});

	test('隠していた agents → sessions も隠したまま(右に表示するものが無ければ右は保存どおり)', () => {
		const out = normalizeSideLayout(savedLayout({ hidden: ['find-in-folder', 'marks', 'agents'] }), DEV());
		expect(out.hidden).toContain('sessions');
		expect(isPanelShown(out, 'sessions')).toBe(false);
	});

	test('左に移していた agents → sessions は左の同じ位置', () => {
		const out = normalizeSideLayout(
			savedLayout({ left: ['agents', 'explorer', 'recent-files', 'find-in-folder'], right: ['marks', 'tmux'] }),
			DEV()
		);
		expect(out.sides.left.panels).toEqual(['sessions', 'explorer', 'recent-files', 'find-in-folder']);
		expect(out.sides.right.panels).toEqual(['marks']);
		expect(sideOf(out, 'sessions')).toBe('left');
	});

	test('畳み・高さも引き継ぐ', () => {
		const out = normalizeSideLayout(savedLayout({ folded: ['agents'], heights: { agents: 240, tmux: 120 } }), DEV());
		expect(out.folded).toEqual(['sessions' as PanelId]);
		expect(out.heights).toEqual({ sessions: 240 });
	});

	test('配布版(marks なし)でも同じ', () => {
		const out = normalizeSideLayout(savedLayout({ right: ['agents', 'tmux'], hidden: ['find-in-folder'] }), RELEASE());
		expect(out.sides.right.panels).toEqual(['sessions']);
		expect(isPanelShown(out, 'sessions')).toBe(true);
	});
});
