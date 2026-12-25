/**
 * 要件92 第1段の受け入れテスト(docs/requirements/req-92.md)— 配置の純関数
 * (unit プロジェクト・`src/lib/layout/side-layout.ts`)
 *
 * - AC-92-2(契約4): 移す・上下・隠す・出す・既定に戻す のあとも「各パネルがちょうど一方に 1 回」。
 *   知らない識別子は捨て、足りないパネルは既定の置き場の末尾に補う(normalize)
 * - AC-92-4(契約1 の 3・契約6 の 2): 幅= 200 px〜窓の 40 %・中央 400 px を守る(あとから広げた側を止める)
 * - AC-92-5(契約5): 縦に積む高さ= 開いているパネルの和を領域の高さに合わせ、1 つだけなら全部
 * - 契約6 の 4: 初回の既定= 左は開いて 250 px・右は表示するパネルが無いので畳む
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-11-30・設計記録 §3.2 の型)
 * ```ts
 * // src/lib/layout/side-layout.ts
 * export interface SideState { panels: PanelId[]; collapsed: boolean; width: number }
 * export interface SideLayout {
 *   version: 1;
 *   sides: Record<Side, SideState>;        // 登録簿の全パネルが左右どちらかに 1 回(隠しているものも含む)
 *   hidden: PanelId[];                      // 出していないパネル(置き場と順は sides に残す=出し直すと同じ場所)
 *   heights: Partial<Record<PanelId, number>>; // 使いたい高さ(px)。無ければ等分
 *   folded: PanelId[];                      // 見出しで畳んだパネル
 * }
 * export const SIDE_LAYOUT_VERSION = 1;
 * export const MIN_SIDE_WIDTH = 200;  export const MAX_SIDE_WIDTH_RATIO = 0.4;
 * export const DEFAULT_SIDE_WIDTH = 250;  export const MIN_MAIN_WIDTH = 400;
 * export const PANEL_HEADER_HEIGHT = 28;  export const MIN_PANEL_HEIGHT: number; // > PANEL_HEADER_HEIGHT
 * export const SIDEBAR_EMPTY_MESSAGE = 'No panels. Use View ▸ Panels to add one.';
 *
 * export function defaultSideLayout(registry: PanelDefinition[]): SideLayout;
 *   // 各サイドの panels = registry の defaultSide がその側の行(表の順)。hidden = defaultVisible が偽の行。
 *   // heights {}・folded []。width は両側 250。collapsed = その側に表示するパネルが無いとき真(初回=左 偽・右 真)
 * export function resetSideLayout(registry: PanelDefinition[]): SideLayout;  // = defaultSideLayout
 * export function normalizeSideLayout(input: unknown, registry: PanelDefinition[]): SideLayout;
 *   // 形が違う・version が 1 でない → 既定。登録簿に無い id・重複は捨て(先に出た方を残す)、足りない id は
 *   // 既定の置き場の末尾へ(defaultVisible が偽なら hidden にも)。collapsed は boolean 以外→既定。width は
 *   // 有限数で 200 以上はそのまま・200 未満は 200・それ以外は 250。heights は登録簿の id の正の有限数だけ。
 *   // 正しい値は変えない(往復で一致)
 * export function visiblePanels(layout, side): PanelId[];           // その側の panels から hidden を除いた順
 * export function sideOf(layout, id): Side | null;
 * export function isPanelShown(layout, id): boolean;  // 側があり・hidden でなく・folded でなく・その側が collapsed でない
 * export function movePanel(layout, id, side): SideLayout;   // 移った先の末尾へ(契約4 の 4)。hidden から外す。
 *   // 移った先の collapsed を偽に。元の側に表示するパネルが残らなければ元の側の collapsed を真に
 * export function movePanelUp(layout, id): SideLayout;  export function movePanelDown(layout, id): SideLayout;
 *   // 同じ側の隣の「表示している」パネルと位置を入れ替える。端なら変えない
 * export function hidePanel(layout, id): SideLayout;    // hidden に足す。その側に表示するパネルが残らなければ collapsed を真に
 * export function showPanel(layout, id): SideLayout;    // hidden から外す。その側の collapsed を偽に
 * export function setPanelVisible(layout, id, visible: boolean): SideLayout;
 * export function setPanelFolded(layout, id, folded: boolean): SideLayout;  export function togglePanelFolded(layout, id): SideLayout;
 * export function setSideCollapsed(layout, side, collapsed: boolean): SideLayout;  export function toggleSideCollapsed(layout, side): SideLayout;
 * export function setSideWidth(layout, side, width: number): SideLayout;   // 有限数なら max(200, width)。非有限は変えない
 * export function clampSideWidth(width: number, windowWidth: number): number;  // max(200, min(width, 0.4 × 窓))。矛盾は 200 が勝つ
 * export function dragSideWidth(input: { proposed: number; windowWidth: number; otherWidth: number }): number;
 *   // clampSideWidth した上で、窓 − 反対側 − 400 を超えない(中央 400 を守る=仕切りが止まる)。200 を割らない
 * export function fitSideWidths(input: {
 *   windowWidth: number;
 *   left: { width: number; shown: boolean }; right: { width: number; shown: boolean };
 *   lastResized: Side | null;        // あとから広げた側。null は 'right' と同じ扱い
 * }): { left: number; right: number; main: number };
 *   // 表示していない側は 0。各側を clampSideWidth。中央が 400 を割れば lastResized の側を 200 まで縮め、まだ足りなければ反対側
 * export function stackPanelHeights(input: { areaHeight: number; panels: { id: PanelId; folded: boolean; height?: number }[] }): number[];
 *   // 畳んだパネル= PANEL_HEADER_HEIGHT。開いているパネルは残り(areaHeight − 畳んだ分)を heights の比で分け、
 *   // height の無いものは等分の 1 つ分の重み。1 つだけ開いていればそれが残り全部。入力の順で返す
 * export function resizePanelBoundary(heights: number[], index: number, delta: number, minHeight?: number): number[];
 *   // index と index+1 の境目を delta(正=上のパネルが高く)動かす。和は変えない。どちらも minHeight(既定 MIN_PANEL_HEIGHT)を割らない
 * ```
 * すべて純関数(入力の配列・オブジェクトを変えない・新しい値を返す)。
 *
 * ## 判断の記録(test-writer 2026-11-30)
 * - hidden のパネルは sides の中に置き場と順を残す(契約4 の 1「各パネルは左か右の一方に属する」を隠している間も保ち、
 *   View ▸ Panels で出し直すと同じ場所に戻る=VS Code のビューの Hide / Show と同じ)。不変条件は「登録簿の各 id が
 *   sides の panels 全体にちょうど 1 回」+「hidden / folded は重複なし・登録簿の id だけ」
 * - 契約5 の 4「表示するパネルが無いサイド領域は畳んだのと同じ」と「Show で開いたときは空の札」を両立するため、最後の
 *   表示パネルを隠す・移すとその側は collapsed になり、出す・移し入れると collapsed が解ける(Show で開いた空の側は札)
 * - 契約1 の 3 の「あとから広げた側」は呼ぶ側が lastResized で渡す。無いとき(起動直後)は右を先に縮める(左が主の側)
 * - 幅の 40 % は窓の幅を知る表示側(clampSideWidth / fitSideWidths)で丸め、保存値の正規化(normalize)は 200 未満だけ丸める
 *   (要件9 追補a=保存値は利用者が選んだ幅で、窓の都合で書き換えない)
 * - Reset Panel Layout は配置だけでなく幅・畳みも既定に戻す(契約4 の 6「既定(契約3 の表)に戻す」の最も単純な読み)
 */
import { describe, expect, test } from 'vitest';
import { PANEL_TABLE, panelRegistry, type PanelDefinition, type PanelId, type Side } from './panel-registry';
import {
	DEFAULT_SIDE_WIDTH,
	MAX_SIDE_WIDTH_RATIO,
	MIN_MAIN_WIDTH,
	MIN_PANEL_HEIGHT,
	MIN_SIDE_WIDTH,
	PANEL_HEADER_HEIGHT,
	SIDEBAR_EMPTY_MESSAGE,
	SIDE_LAYOUT_VERSION,
	clampSideWidth,
	defaultSideLayout,
	dragSideWidth,
	fitSideWidths,
	hidePanel,
	isPanelShown,
	isSideShown,
	movePanel,
	movePanelDown,
	movePanelUp,
	normalizeSideLayout,
	resetSideLayout,
	resizePanelBoundary,
	revealPanel,
	setPanelFolded,
	setPanelVisible,
	setSideCollapsed,
	setSideWidth,
	showPanel,
	sideOf,
	stackPanelHeights,
	togglePanelFolded,
	toggleSideCollapsed,
	visiblePanels,
	type SideLayout,
} from './side-layout';

// 要件95 段階1(2026-12-05): 登録簿に tmux(右・既定で表示)が増えたが、このテストは要件92 の 4 行の配置の振る舞いを固定しているので除いて導く。tmux の既定の配置は panel-registry.req95.acceptance.test.ts が見る。
// 要件102 ステージ1(2026-12-10 由谷承認 1): 登録簿に agents(右・既定で表示・tmux の前)が増えたので、tmux と同じく除いて導く。agents の既定の配置は panel-registry.req102.acceptance.test.ts が見る。
const REGISTRY_DEV = panelRegistry(() => true).filter((r) => r.id !== 'sessions'); // 要件111(B・期待は同じ): 要件92 の行だけを見る。前= tmux・agents を除く // 4 行
const REGISTRY_RELEASE = panelRegistry(() => false).filter((r) => r.id !== 'sessions'); // 要件111(B・期待は同じ): 要件92 の行だけを見る。前= tmux・agents を除く // 3 行(marks 無し)
const SIDES: Side[] = ['left', 'right'];

function clone<T>(v: T): T {
	return JSON.parse(JSON.stringify(v)) as T;
}

/** 不変条件(契約4 の 1): 登録簿の各 id が左右の panels 全体にちょうど 1 回。hidden / folded は重複なし・登録簿の id だけ。 */
function expectInvariants(layout: SideLayout, registry: PanelDefinition[], label = '') {
	const all = [...layout.sides.left.panels, ...layout.sides.right.panels];
	const ids = registry.map((r) => r.id);
	expect(all.length, `${label} every panel exactly once (${all.join(',')})`).toBe(ids.length);
	expect(new Set(all).size, `${label} no duplicates`).toBe(all.length);
	for (const id of ids) expect(all, `${label} ${id} is placed`).toContain(id);
	for (const id of all) expect(ids, `${label} ${id} is a registry panel`).toContain(id);
	expect(new Set(layout.hidden).size, `${label} hidden has no duplicates`).toBe(layout.hidden.length);
	expect(new Set(layout.folded).size, `${label} folded has no duplicates`).toBe(layout.folded.length);
	for (const id of layout.hidden) expect(ids).toContain(id);
	for (const id of layout.folded) expect(ids).toContain(id);
	for (const id of Object.keys(layout.heights)) expect(ids).toContain(id);
	expect(layout.version).toBe(1);
	for (const side of SIDES) {
		expect(typeof layout.sides[side].collapsed).toBe('boolean');
		expect(layout.sides[side].width).toBeGreaterThanOrEqual(MIN_SIDE_WIDTH);
	}
}

// ---------------------------------------------------------------------------
// 定数
// ---------------------------------------------------------------------------

describe('定数(契約6 の 2・4、契約1 の 3、契約5 の 4)', () => {
	test('値固定', () => {
		expect(SIDE_LAYOUT_VERSION).toBe(1);
		expect(MIN_SIDE_WIDTH).toBe(200);
		expect(MAX_SIDE_WIDTH_RATIO).toBe(0.4);
		expect(DEFAULT_SIDE_WIDTH).toBe(250);
		expect(MIN_MAIN_WIDTH).toBe(400);
		expect(PANEL_HEADER_HEIGHT).toBe(28);
		expect(MIN_PANEL_HEIGHT).toBeGreaterThan(PANEL_HEADER_HEIGHT);
		expect(SIDEBAR_EMPTY_MESSAGE).toBe('No panels. Use View ▸ Panels to add one.');
	});
});

// ---------------------------------------------------------------------------
// 契約6 の 4・契約3 — 初回の既定
// ---------------------------------------------------------------------------

describe('defaultSideLayout: 初回の既定(契約3 の表・契約6 の 4)', () => {
	test('開発用(4 行): 左= explorer, recent-files, find-in-folder・右= marks。hidden= find-in-folder, marks', () => {
		const layout = defaultSideLayout(REGISTRY_DEV);
		expectInvariants(layout, REGISTRY_DEV);
		expect(layout.sides.left.panels).toEqual(['explorer', 'recent-files', 'find-in-folder']);
		expect(layout.sides.right.panels).toEqual(['marks']);
		expect([...layout.hidden].sort()).toEqual(['find-in-folder', 'marks']);
		expect(layout.folded).toEqual([]);
		expect(layout.heights).toEqual({});
	});

	test('左は開いて 250 px・右は表示するパネルが無いので畳む(幅は 250)', () => {
		for (const registry of [REGISTRY_DEV, REGISTRY_RELEASE]) {
			const layout = defaultSideLayout(registry);
			expect(layout.sides.left.collapsed).toBe(false);
			expect(layout.sides.left.width).toBe(DEFAULT_SIDE_WIDTH);
			expect(layout.sides.right.collapsed).toBe(true);
			expect(layout.sides.right.width).toBe(DEFAULT_SIDE_WIDTH);
			expect(visiblePanels(layout, 'left')).toEqual(['explorer', 'recent-files']);
			expect(visiblePanels(layout, 'right')).toEqual([]);
		}
	});

	test('配布版(3 行): 右は空・marks はどこにも無い', () => {
		const layout = defaultSideLayout(REGISTRY_RELEASE);
		expectInvariants(layout, REGISTRY_RELEASE);
		expect(layout.sides.right.panels).toEqual([]);
		expect(sideOf(layout, 'marks')).toBeNull();
	});

	test('既定で表示するパネル(explorer・recent-files)は shown・find-in-folder と marks は shown でない', () => {
		const layout = defaultSideLayout(REGISTRY_DEV);
		expect(isPanelShown(layout, 'explorer')).toBe(true);
		expect(isPanelShown(layout, 'recent-files')).toBe(true);
		expect(isPanelShown(layout, 'find-in-folder')).toBe(false);
		expect(isPanelShown(layout, 'marks')).toBe(false);
	});

	test('resetSideLayout は defaultSideLayout と同じ値(契約4 の 6)', () => {
		expect(resetSideLayout(REGISTRY_DEV)).toEqual(defaultSideLayout(REGISTRY_DEV));
		expect(resetSideLayout(REGISTRY_RELEASE)).toEqual(defaultSideLayout(REGISTRY_RELEASE));
	});

	test('呼ぶたびに新しいオブジェクト(共有して書き換えられない)', () => {
		const a = defaultSideLayout(REGISTRY_DEV);
		const b = defaultSideLayout(REGISTRY_DEV);
		expect(a).not.toBe(b);
		expect(a.sides.left.panels).not.toBe(b.sides.left.panels);
	});
});

// ---------------------------------------------------------------------------
// AC-92-2 — 配置の操作(契約4)
// ---------------------------------------------------------------------------

describe('AC-92-2: movePanel — 移った先の末尾へ(契約4 の 4)・出す・畳みの連動', () => {
	const base = defaultSideLayout(REGISTRY_DEV);

	test('explorer を右へ → 右の末尾(marks の後)。左から消える。右の collapsed が解ける', () => {
		const next = movePanel(base, 'explorer', 'right');
		expectInvariants(next, REGISTRY_DEV);
		expect(next.sides.left.panels).toEqual(['recent-files', 'find-in-folder']);
		expect(next.sides.right.panels).toEqual(['marks', 'explorer']);
		expect(next.sides.right.collapsed).toBe(false);
		expect(visiblePanels(next, 'right')).toEqual(['explorer']);
	});

	test('隠している find-in-folder を右へ → hidden から外れて右の末尾に出る', () => {
		const next = movePanel(base, 'find-in-folder', 'right');
		expectInvariants(next, REGISTRY_DEV);
		expect(next.hidden).not.toContain('find-in-folder');
		expect(next.sides.right.panels.at(-1)).toBe('find-in-folder');
		expect(isPanelShown(next, 'find-in-folder')).toBe(true);
	});

	test('同じ側へ移す → その側の末尾へ(explorer を左へ → recent-files, find-in-folder, explorer)', () => {
		const next = movePanel(base, 'explorer', 'left');
		expectInvariants(next, REGISTRY_DEV);
		expect(next.sides.left.panels).toEqual(['recent-files', 'find-in-folder', 'explorer']);
	});

	test('左の表示パネルを全部右へ移すと、左は表示するものが無くなるので collapsed(契約5 の 4)', () => {
		const next = movePanel(movePanel(base, 'explorer', 'right'), 'recent-files', 'right');
		expectInvariants(next, REGISTRY_DEV);
		expect(visiblePanels(next, 'left')).toEqual([]);
		expect(next.sides.left.collapsed).toBe(true);
		expect(next.sides.right.collapsed).toBe(false);
		expect(visiblePanels(next, 'right')).toEqual(['explorer', 'recent-files']);
	});

	test('入力は変えない(純関数)', () => {
		const before = clone(base);
		movePanel(base, 'explorer', 'right');
		expect(base).toEqual(before);
	});
});

describe('AC-92-2: movePanelUp / movePanelDown — 表示している隣と入れ替える・端では変えない', () => {
	const base = defaultSideLayout(REGISTRY_DEV); // 左= explorer, recent-files, (find-in-folder hidden)

	test('recent-files を上へ → recent-files, explorer', () => {
		const next = movePanelUp(base, 'recent-files');
		expectInvariants(next, REGISTRY_DEV);
		expect(visiblePanels(next, 'left')).toEqual(['recent-files', 'explorer']);
	});

	test('explorer を下へ → recent-files, explorer(上へ戻すと元に戻る)', () => {
		const down = movePanelDown(base, 'explorer');
		expect(visiblePanels(down, 'left')).toEqual(['recent-files', 'explorer']);
		expect(visiblePanels(movePanelUp(down, 'explorer'), 'left')).toEqual(['explorer', 'recent-files']);
	});

	test('一番上の explorer を上へ・表示の一番下の recent-files を下へ → 変わらない(隠した find-in-folder を飛び越えない)', () => {
		expect(movePanelUp(base, 'explorer')).toEqual(base);
		expect(movePanelDown(base, 'recent-files')).toEqual(base);
		expect(movePanelDown(base, 'recent-files').sides.left.panels).toEqual(['explorer', 'recent-files', 'find-in-folder']);
	});

	test('隠しているパネルを挟んでも、表示している隣と入れ替わる(find-in-folder を出すと順が [a, h, b] の形)', () => {
		// 左= explorer, recent-files(hidden), find-in-folder(shown)
		const shown = hidePanel(showPanel(base, 'find-in-folder'), 'recent-files');
		expect(visiblePanels(shown, 'left')).toEqual(['explorer', 'find-in-folder']);
		const next = movePanelUp(shown, 'find-in-folder');
		expectInvariants(next, REGISTRY_DEV);
		expect(visiblePanels(next, 'left')).toEqual(['find-in-folder', 'explorer']);
		expect(next.sides.left.panels).toContain('recent-files');
	});

	test('知らない id・置かれていない id は変えない', () => {
		expect(movePanelUp(base, 'outline' as PanelId)).toEqual(base);
		expect(movePanelDown(defaultSideLayout(REGISTRY_RELEASE), 'marks')).toEqual(defaultSideLayout(REGISTRY_RELEASE));
	});
});

describe('AC-92-2: hidePanel / showPanel / setPanelVisible — 置き場は残し hidden を出し入れ・畳みの連動', () => {
	const base = defaultSideLayout(REGISTRY_DEV);

	test('explorer を隠す → hidden に入り、左の panels には残る(順も)。もう一度隠しても重複しない', () => {
		const once = hidePanel(base, 'explorer');
		expectInvariants(once, REGISTRY_DEV);
		expect(once.hidden).toContain('explorer');
		expect(once.sides.left.panels).toEqual(['explorer', 'recent-files', 'find-in-folder']);
		expect(visiblePanels(once, 'left')).toEqual(['recent-files']);
		const twice = hidePanel(once, 'explorer');
		expectInvariants(twice, REGISTRY_DEV);
		expect(twice.hidden.filter((id) => id === 'explorer')).toHaveLength(1);
	});

	test('隠したものを出す → 同じ場所に戻る(explorer を隠して出すと左の先頭のまま)', () => {
		const back = showPanel(hidePanel(base, 'explorer'), 'explorer');
		expectInvariants(back, REGISTRY_DEV);
		expect(back.hidden).not.toContain('explorer');
		expect(visiblePanels(back, 'left')).toEqual(['explorer', 'recent-files']);
	});

	test('左の表示パネルを全部隠すと左は collapsed・1 つ出すと解ける(契約5 の 4)', () => {
		const empty = hidePanel(hidePanel(base, 'explorer'), 'recent-files');
		expect(visiblePanels(empty, 'left')).toEqual([]);
		expect(empty.sides.left.collapsed).toBe(true);
		const one = showPanel(empty, 'recent-files');
		expect(one.sides.left.collapsed).toBe(false);
		expect(visiblePanels(one, 'left')).toEqual(['recent-files']);
	});

	test('畳んだ右の marks を出す → 右の collapsed が解けて marks が shown', () => {
		const next = showPanel(base, 'marks');
		expect(next.sides.right.collapsed).toBe(false);
		expect(isPanelShown(next, 'marks')).toBe(true);
	});

	test('setPanelVisible(id, false) は hidePanel・(id, true) は showPanel と同じ', () => {
		expect(setPanelVisible(base, 'explorer', false)).toEqual(hidePanel(base, 'explorer'));
		expect(setPanelVisible(base, 'find-in-folder', true)).toEqual(showPanel(base, 'find-in-folder'));
	});

	test('知らない id は変えない', () => {
		expect(hidePanel(base, 'outline' as PanelId)).toEqual(base);
		expect(showPanel(base, 'outline' as PanelId)).toEqual(base);
	});
});

describe('契約5 の 1・契約6 の 1: 畳む(パネルの見出し・サイド領域)と幅', () => {
	const base = defaultSideLayout(REGISTRY_DEV);

	test('setPanelFolded / togglePanelFolded — folded の出し入れ(重複なし)。shown でなくなる', () => {
		const folded = setPanelFolded(base, 'recent-files', true);
		expect(folded.folded).toEqual(['recent-files']);
		expect(isPanelShown(folded, 'recent-files')).toBe(false);
		expect(setPanelFolded(folded, 'recent-files', true).folded).toEqual(['recent-files']);
		expect(togglePanelFolded(folded, 'recent-files').folded).toEqual([]);
		expect(togglePanelFolded(base, 'explorer').folded).toEqual(['explorer']);
		expectInvariants(togglePanelFolded(folded, 'explorer'), REGISTRY_DEV);
	});

	test('setSideCollapsed / toggleSideCollapsed — その側だけ変わる。畳むとその側のパネルは shown でなくなる', () => {
		const left = setSideCollapsed(base, 'left', true);
		expect(left.sides.left.collapsed).toBe(true);
		expect(left.sides.right.collapsed).toBe(true);
		expect(isPanelShown(left, 'explorer')).toBe(false);
		expect(toggleSideCollapsed(left, 'left').sides.left.collapsed).toBe(false);
		expect(toggleSideCollapsed(base, 'right').sides.right.collapsed).toBe(false);
	});

	test('setSideWidth — 有限数は max(200, width)。非有限は変えない。反対側は変わらない', () => {
		expect(setSideWidth(base, 'left', 320).sides.left.width).toBe(320);
		expect(setSideWidth(base, 'left', 320).sides.right.width).toBe(DEFAULT_SIDE_WIDTH);
		expect(setSideWidth(base, 'right', 120).sides.right.width).toBe(MIN_SIDE_WIDTH);
		expect(setSideWidth(base, 'left', Number.NaN)).toEqual(base);
		expect(setSideWidth(base, 'left', Number.POSITIVE_INFINITY)).toEqual(base);
	});
});

// ---------------------------------------------------------------------------
// 周回 2(reviewer P3-1 / P3-2・2026-11-30): revealPanel と isSideShown
// ---------------------------------------------------------------------------

/**
 * 配線に求める契約(test-writer 決定 2026-11-30・周回 2):
 * - `export function revealPanel(layout, id): SideLayout` = パネルを確かに見せる: hidden から外し・folded から外し・その側の
 *   collapsed を偽に(置き場と順は変えない)。知らない id・置かれていない id は変えない。+page.svelte の Find in Folder /
 *   Recent Files / --marks の受け口と、View ▸ Panels でパネルを「出す」側(P3-2)・Go to の行の表示(P2-2)が使う
 * - `export function isSideShown(layout, side): boolean` = その側が描かれているか(collapsed でなく、表示するパネルが 1 つ以上)。
 *   ズームの対象の判別「ポインタがサイド領域の上ならパネル側」(契約15 の 4・P3-1)の材料
 */
describe('revealPanel — 出して・畳みを解き・その側を開く(契約4 の 2・契約5・契約6 の読み直し=周回 2)', () => {
	const base = defaultSideLayout(REGISTRY_DEV);

	test('人が畳んだ左で、隠れていて畳んであった SEARCH を reveal → 出る・畳みが解ける・左が開く。置き場と順は変わらない', () => {
		let l = setSideCollapsed(base, 'left', true);
		l = setPanelFolded(l, 'find-in-folder', true);
		const next = revealPanel(l, 'find-in-folder');
		expectInvariants(next, REGISTRY_DEV);
		expect(next.hidden).not.toContain('find-in-folder');
		expect(next.folded).not.toContain('find-in-folder');
		expect(next.sides.left.collapsed).toBe(false);
		expect(isPanelShown(next, 'find-in-folder')).toBe(true);
		expect(next.sides.left.panels).toEqual(base.sides.left.panels);
		expect(next.sides.right).toEqual(base.sides.right);
	});

	test('畳んだ(folded)だけの explorer を reveal → 畳みが解けるだけ(他は同じ)', () => {
		const folded = setPanelFolded(base, 'explorer', true);
		expect(revealPanel(folded, 'explorer')).toEqual(base);
	});

	test('既に出ている explorer を reveal → 変わらない(同じ値)', () => {
		expect(revealPanel(base, 'explorer')).toEqual(base);
	});

	test('右の marks を reveal → marks が出て右が開く(他の folded / hidden はそのまま)', () => {
		const l = setPanelFolded(base, 'recent-files', true);
		const next = revealPanel(l, 'marks');
		expect(isPanelShown(next, 'marks')).toBe(true);
		expect(next.sides.right.collapsed).toBe(false);
		expect(next.folded).toEqual(['recent-files']);
		expect(next.hidden).toEqual(['find-in-folder']);
	});

	test('知らない id・置かれていない id は変えない。入力は変えない(純関数)', () => {
		expect(revealPanel(base, 'outline' as PanelId)).toEqual(base);
		const release = defaultSideLayout(REGISTRY_RELEASE);
		expect(revealPanel(release, 'marks')).toEqual(release);
		const before = clone(base);
		revealPanel(setSideCollapsed(base, 'left', true), 'find-in-folder');
		expect(base).toEqual(before);
	});

	test('reveal のあとは isPanelShown が真(どの id・どの前状態でも)', () => {
		const rnd = lcg(11);
		const ops = opsFor(REGISTRY_DEV);
		let l = base;
		for (let i = 0; i < 100; i++) {
			l = ops[Math.floor(rnd() * ops.length)]!(l);
			const id = IDS_FIXTURE[Math.floor(rnd() * IDS_FIXTURE.length)]!;
			const next = revealPanel(l, id);
			expectInvariants(next, REGISTRY_DEV, `reveal ${id} at step ${i}`);
			expect(isPanelShown(next, id), `${id} shown after reveal (step ${i})`).toBe(true);
		}
	});
});

describe('isSideShown — その側が描かれているか(collapsed でなく、表示するパネルがある)(契約15 の 4 の材料=周回 2)', () => {
	const base = defaultSideLayout(REGISTRY_DEV);

	test('既定: 左は真・右は偽', () => {
		expect(isSideShown(base, 'left')).toBe(true);
		expect(isSideShown(base, 'right')).toBe(false);
	});

	test('左を畳む → 偽。開き直す → 真', () => {
		const collapsed = setSideCollapsed(base, 'left', true);
		expect(isSideShown(collapsed, 'left')).toBe(false);
		expect(isSideShown(setSideCollapsed(collapsed, 'left', false), 'left')).toBe(true);
	});

	test('Explorer を隠して RECENT FILES だけでも真(ポインタがサイド領域の上ならパネル側)', () => {
		const l = hidePanel(base, 'explorer');
		expect(isPanelShown(l, 'explorer')).toBe(false);
		expect(isSideShown(l, 'left')).toBe(true);
	});

	test('表示パネルを全部畳んで(folded)も側は描かれているので真', () => {
		const l = setPanelFolded(setPanelFolded(base, 'explorer', true), 'recent-files', true);
		expect(isSideShown(l, 'left')).toBe(true);
	});

	test('開いているが表示パネルが無い側(札だけ)は偽・marks を出した右は真', () => {
		expect(isSideShown(setSideCollapsed(base, 'right', false), 'right')).toBe(false);
		expect(isSideShown(showPanel(base, 'marks'), 'right')).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// AC-92-2 — 操作列の不変条件(手書きの列と小さな擬似乱数)
// ---------------------------------------------------------------------------

type Op = (layout: SideLayout) => SideLayout;

// 要件95 段階1(2026-12-05 由谷承認 1): 登録簿の id の列そのものなので tmux を足す(上のフィクスチャ REGISTRY_* は要件92 の 4 行の振る舞いを見るので除いたまま)。
// 要件102 ステージ1(2026-12-10 由谷承認 1): 登録簿の id の列なので agents を tmux の前に足す。
// 要件111 ステージ1(2026-12-18・仕様の変更に合わせる。根拠= req-111.md 契約1): 登録簿の id の列なので agents・tmux を sessions 1 つに。前= …marks, agents, tmux・後= …marks, sessions。
const IDS_DEV: PanelId[] = ['explorer', 'recent-files', 'find-in-folder', 'marks', 'sessions'];
/** フィクスチャ REGISTRY_DEV が持つ id(tmux を除いた 4 つ)。REGISTRY_DEV から作った配置に対する操作はこちらで回す。 */
const IDS_FIXTURE: PanelId[] = REGISTRY_DEV.map((r) => r.id);

function opsFor(registry: PanelDefinition[], options: { withSideToggle: boolean } = { withSideToggle: true }): Op[] {
	const ids = registry.map((r) => r.id);
	const ops: Op[] = [];
	for (const id of ids) {
		for (const side of SIDES) ops.push((l) => movePanel(l, id, side));
		ops.push((l) => movePanelUp(l, id));
		ops.push((l) => movePanelDown(l, id));
		ops.push((l) => hidePanel(l, id));
		ops.push((l) => showPanel(l, id));
		ops.push((l) => togglePanelFolded(l, id));
	}
	for (const side of SIDES) {
		if (options.withSideToggle) ops.push((l) => toggleSideCollapsed(l, side));
		ops.push((l) => setSideWidth(l, side, 180 + ((l.sides[side].width * 7) % 400)));
	}
	ops.push(() => resetSideLayout(registry));
	return ops;
}

/** 小さな線形合同法(依存を足さない)。 */
function lcg(seed: number): () => number {
	let s = seed >>> 0;
	return () => {
		s = (s * 1664525 + 1013904223) >>> 0;
		return s / 0x1_0000_0000;
	};
}

describe('AC-92-2: どの操作列のあとも「各パネルがちょうど一方に 1 回」(契約4 の 1)', () => {
	test('手書きの列: 右へ・上・隠す・出す・左へ・下・既定に戻す', () => {
		let l = defaultSideLayout(REGISTRY_DEV);
		const steps: [string, Op][] = [
			['explorer → right', (x) => movePanel(x, 'explorer', 'right')],
			['marks up', (x) => movePanelUp(x, 'marks')],
			['hide recent-files', (x) => hidePanel(x, 'recent-files')],
			['show find-in-folder', (x) => showPanel(x, 'find-in-folder')],
			['explorer → left', (x) => movePanel(x, 'explorer', 'left')],
			['find-in-folder down', (x) => movePanelDown(x, 'find-in-folder')],
			['show marks', (x) => showPanel(x, 'marks')],
			['marks → left', (x) => movePanel(x, 'marks', 'left')],
			['hide explorer', (x) => hidePanel(x, 'explorer')],
			['toggle left', (x) => toggleSideCollapsed(x, 'left')],
			['reset', () => resetSideLayout(REGISTRY_DEV)],
		];
		for (const [name, op] of steps) {
			l = op(l);
			expectInvariants(l, REGISTRY_DEV, name);
		}
		expect(l).toEqual(defaultSideLayout(REGISTRY_DEV));
	});

	test('右へ全部移してから左へ全部戻す → 全部が左に・右は空で collapsed', () => {
		let l = defaultSideLayout(REGISTRY_DEV);
		for (const id of IDS_FIXTURE) l = movePanel(l, id, 'right');
		expectInvariants(l, REGISTRY_DEV, 'all right');
		expect(l.sides.left.panels).toEqual([]);
		expect(l.sides.left.collapsed).toBe(true);
		expect(l.sides.right.panels).toEqual(IDS_FIXTURE);
		for (const id of IDS_FIXTURE) l = movePanel(l, id, 'left');
		expectInvariants(l, REGISTRY_DEV, 'all left');
		expect(l.sides.right.panels).toEqual([]);
		expect(l.sides.right.collapsed).toBe(true);
		expect(l.sides.left.collapsed).toBe(false);
		expect(l.hidden).toEqual([]);
	});

	test('擬似乱数の列(4 行の登録簿・3 つの種・各 200 手)', () => {
		const ops = opsFor(REGISTRY_DEV);
		for (const seed of [1, 42, 20261130]) {
			const rnd = lcg(seed);
			let l = defaultSideLayout(REGISTRY_DEV);
			for (let i = 0; i < 200; i++) {
				const before = clone(l);
				const k = Math.floor(rnd() * ops.length);
				const next = ops[k]!(l);
				expect(l, `seed ${seed} step ${i}: input must not be mutated`).toEqual(before);
				expectInvariants(next, REGISTRY_DEV, `seed ${seed} step ${i} op ${k}`);
				l = next;
			}
		}
	});

	test('擬似乱数の列(3 行の登録簿=配布版)', () => {
		const ops = opsFor(REGISTRY_RELEASE);
		const rnd = lcg(7);
		let l = defaultSideLayout(REGISTRY_RELEASE);
		for (let i = 0; i < 200; i++) {
			l = ops[Math.floor(rnd() * ops.length)]!(l);
			expectInvariants(l, REGISTRY_RELEASE, `release step ${i}`);
		}
	});

	test('どの状態でも、表示するパネルが無い側は collapsed(隠す・移す経由。契約5 の 4)', () => {
		// toggleSideCollapsed を除く(View ▸ Show … Sidebar で人が開けた空の側は札を出す=契約5 の 4 の後段)。
		const ops = opsFor(REGISTRY_DEV, { withSideToggle: false });
		const rnd = lcg(99);
		let l = defaultSideLayout(REGISTRY_DEV);
		for (let i = 0; i < 300; i++) {
			l = ops[Math.floor(rnd() * ops.length)]!(l);
			for (const side of SIDES) {
				if (visiblePanels(l, side).length === 0) {
					expect(l.sides[side].collapsed, `step ${i}: empty ${side} must be collapsed`).toBe(true);
				}
			}
		}
	});
});

// ---------------------------------------------------------------------------
// AC-92-2 — normalize(知らない識別子を捨て・足りないものを既定の置き場の末尾に補う)
// ---------------------------------------------------------------------------

describe('AC-92-2: normalizeSideLayout — 正しい値はそのまま・知らない id は捨てる・足りない id は既定の置き場の末尾へ', () => {
	test('既定の配置はそのまま(往復で一致)', () => {
		for (const registry of [REGISTRY_DEV, REGISTRY_RELEASE]) {
			const layout = defaultSideLayout(registry);
			expect(normalizeSideLayout(clone(layout), registry)).toEqual(layout);
		}
	});

	test('操作した配置もそのまま(往復で一致)', () => {
		let l = defaultSideLayout(REGISTRY_DEV);
		l = movePanel(l, 'explorer', 'right');
		l = setPanelFolded(l, 'recent-files', true);
		l = setSideWidth(l, 'left', 333);
		l = { ...l, heights: { explorer: 240, 'recent-files': 180 } };
		expect(normalizeSideLayout(clone(l), REGISTRY_DEV)).toEqual(l);
	});

	test('知らない識別子(outline・大文字)は sides / hidden / folded / heights から捨てる', () => {
		const dirty = clone(defaultSideLayout(REGISTRY_DEV)) as unknown as {
			sides: { left: { panels: string[] }; right: { panels: string[] } };
			hidden: string[];
			folded: string[];
			heights: Record<string, number>;
		};
		dirty.sides.left.panels.splice(1, 0, 'outline');
		dirty.sides.right.panels.push('Explorer');
		dirty.hidden.push('bookmarks');
		dirty.folded.push('git-history');
		dirty.heights.outline = 100;
		const next = normalizeSideLayout(dirty, REGISTRY_DEV);
		expectInvariants(next, REGISTRY_DEV);
		expect(next).toEqual(defaultSideLayout(REGISTRY_DEV));
	});

	test('登録簿に無いパネル(marks を配布版で読む)は捨てる', () => {
		const dev = defaultSideLayout(REGISTRY_DEV);
		const next = normalizeSideLayout(clone(dev), REGISTRY_RELEASE);
		expectInvariants(next, REGISTRY_RELEASE);
		expect(sideOf(next, 'marks')).toBeNull();
		expect(next.hidden).not.toContain('marks');
	});

	test('足りないパネルは既定の置き場の末尾へ補い、既定で表示しないものは hidden にも入る(配布版の保存値を開発用で読む)', () => {
		const release = defaultSideLayout(REGISTRY_RELEASE);
		const next = normalizeSideLayout(clone(release), REGISTRY_DEV);
		expectInvariants(next, REGISTRY_DEV);
		expect(next.sides.right.panels).toEqual(['marks']);
		expect(next.hidden).toContain('marks');
	});

	test('左から explorer が消えた保存値 → 左の末尾に補う(表示する)。右の marks が消えた → 右の末尾(隠す)', () => {
		const l = clone(defaultSideLayout(REGISTRY_DEV));
		l.sides.left.panels = ['recent-files', 'find-in-folder'];
		l.sides.right.panels = [];
		const next = normalizeSideLayout(l, REGISTRY_DEV);
		expectInvariants(next, REGISTRY_DEV);
		expect(next.sides.left.panels).toEqual(['recent-files', 'find-in-folder', 'explorer']);
		expect(next.sides.right.panels).toEqual(['marks']);
		expect(next.hidden).not.toContain('explorer');
		expect(next.hidden).toContain('marks');
	});

	test('同じ id が両側・同じ側に重なる → 先に出た方だけ残す', () => {
		const l = clone(defaultSideLayout(REGISTRY_DEV));
		l.sides.left.panels = ['explorer', 'recent-files', 'explorer', 'find-in-folder'];
		l.sides.right.panels = ['marks', 'recent-files'];
		l.hidden = ['find-in-folder', 'find-in-folder', 'marks'];
		const next = normalizeSideLayout(l, REGISTRY_DEV);
		expectInvariants(next, REGISTRY_DEV);
		expect(next.sides.left.panels).toEqual(['explorer', 'recent-files', 'find-in-folder']);
		expect(next.sides.right.panels).toEqual(['marks']);
		expect(next.hidden).toEqual(['find-in-folder', 'marks']);
	});

	test('形が違う(null・数値・配列・version 違い・sides 無し)→ 既定', () => {
		for (const bad of [null, undefined, 1, 'x', [], {}, { version: 2 }, { version: 1 }, { version: 1, sides: null }, { version: '1', sides: {} }]) {
			expect(normalizeSideLayout(bad, REGISTRY_DEV), JSON.stringify(bad)).toEqual(defaultSideLayout(REGISTRY_DEV));
		}
	});

	test('型違い: collapsed が文字列 → 既定の値・width が文字列 / NaN / 負 → 250・200 未満 → 200・200 以上は保つ', () => {
		const l = clone(defaultSideLayout(REGISTRY_DEV)) as unknown as {
			sides: { left: { collapsed: unknown; width: unknown }; right: { collapsed: unknown; width: unknown } };
		};
		l.sides.left.collapsed = 'yes';
		l.sides.left.width = '300';
		l.sides.right.collapsed = 0;
		l.sides.right.width = 120;
		const next = normalizeSideLayout(l, REGISTRY_DEV);
		expect(next.sides.left.collapsed).toBe(false);
		expect(next.sides.left.width).toBe(DEFAULT_SIDE_WIDTH);
		expect(next.sides.right.collapsed).toBe(true);
		expect(next.sides.right.width).toBe(MIN_SIDE_WIDTH);
		for (const [raw, expected] of [
			[Number.NaN, DEFAULT_SIDE_WIDTH],
			[-5, DEFAULT_SIDE_WIDTH],
			[Number.POSITIVE_INFINITY, DEFAULT_SIDE_WIDTH],
			[199.9, MIN_SIDE_WIDTH],
			[200, 200],
			[640, 640],
			[5000, 5000],
		] as const) {
			const m = clone(defaultSideLayout(REGISTRY_DEV)) as unknown as { sides: { left: { width: unknown } } };
			m.sides.left.width = raw;
			expect(normalizeSideLayout(m, REGISTRY_DEV).sides.left.width, String(raw)).toBe(expected);
		}
	});

	test('heights: 正の有限数だけ残す(負・0・NaN・文字列は捨てる)。hidden / folded が配列でなければ空', () => {
		const l = clone(defaultSideLayout(REGISTRY_DEV)) as unknown as {
			heights: Record<string, unknown>;
			hidden: unknown;
			folded: unknown;
		};
		l.heights = { explorer: 240, 'recent-files': -1, 'find-in-folder': 0, marks: '200' };
		l.hidden = 'find-in-folder';
		l.folded = null;
		const next = normalizeSideLayout(l, REGISTRY_DEV);
		expect(next.heights).toEqual({ explorer: 240 });
		expect(next.hidden).toEqual([]);
		expect(next.folded).toEqual([]);
		expectInvariants(next, REGISTRY_DEV);
	});

	test('入力を変えない(純関数)', () => {
		const l = clone(defaultSideLayout(REGISTRY_DEV)) as unknown as { sides: { left: { panels: string[] } } };
		l.sides.left.panels.push('outline');
		const before = clone(l);
		normalizeSideLayout(l, REGISTRY_DEV);
		expect(l).toEqual(before);
	});
});

// ---------------------------------------------------------------------------
// AC-92-4 — 幅(契約6 の 2)と中央領域(契約1 の 3)
// ---------------------------------------------------------------------------

describe('AC-92-4: clampSideWidth — 200 px〜窓の 40 %(矛盾は 200 が勝つ)', () => {
	test('範囲内はそのまま・下限・上限', () => {
		expect(clampSideWidth(300, 1000)).toBe(300);
		expect(clampSideWidth(100, 1000)).toBe(200);
		expect(clampSideWidth(200, 1000)).toBe(200);
		expect(clampSideWidth(400, 1000)).toBe(400);
		expect(clampSideWidth(401, 1000)).toBe(400);
		expect(clampSideWidth(900, 1000)).toBe(400);
	});

	test('40 % が 200 を下回る狭い窓では 200(CSS の min-width が max-width に勝つ規則と同じ)', () => {
		expect(clampSideWidth(300, 400)).toBe(200);
		expect(clampSideWidth(100, 100)).toBe(200);
	});

	test('窓の幅が無限なら下限だけ(保存値を窓で縮めずに読む=要件9 追補a)', () => {
		expect(clampSideWidth(640, Number.POSITIVE_INFINITY)).toBe(640);
		expect(clampSideWidth(50, Number.POSITIVE_INFINITY)).toBe(200);
	});
});

describe('AC-92-4: dragSideWidth — 仕切りは中央 400 px を割る手前で止まる(契約1 の 3)', () => {
	test('余裕があるときは clampSideWidth と同じ', () => {
		expect(dragSideWidth({ proposed: 300, windowWidth: 1600, otherWidth: 0 })).toBe(300);
		expect(dragSideWidth({ proposed: 100, windowWidth: 1600, otherWidth: 0 })).toBe(200);
		expect(dragSideWidth({ proposed: 900, windowWidth: 1600, otherWidth: 0 })).toBe(640);
	});

	test('反対側が開いていると、窓 − 反対側 − 400 で止まる', () => {
		// 1000 − 300 − 400 = 300 まで
		expect(dragSideWidth({ proposed: 350, windowWidth: 1000, otherWidth: 300 })).toBe(300);
		expect(dragSideWidth({ proposed: 250, windowWidth: 1000, otherWidth: 300 })).toBe(250);
		// 40 %(400)より中央の制約(300)が先に効く
		expect(dragSideWidth({ proposed: 400, windowWidth: 1000, otherWidth: 300 })).toBe(300);
	});

	test('反対側が畳んであれば(0)、40 % まで広げられる', () => {
		expect(dragSideWidth({ proposed: 400, windowWidth: 1000, otherWidth: 0 })).toBe(400);
	});

	test('どれだけ狭くても 200 は守る(中央より下限が勝つ)', () => {
		expect(dragSideWidth({ proposed: 300, windowWidth: 700, otherWidth: 200 })).toBe(200);
		expect(dragSideWidth({ proposed: 50, windowWidth: 500, otherWidth: 0 })).toBe(200);
	});
});

describe('AC-92-4: fitSideWidths — 窓の幅・左右の幅・畳みから中央領域の幅が決まる(中央 400 を守る)', () => {
	test('両側とも表示・余裕あり → そのまま。中央 = 窓 − 左 − 右', () => {
		const r = fitSideWidths({ windowWidth: 2000, left: { width: 300, shown: true }, right: { width: 250, shown: true }, lastResized: null });
		expect(r).toEqual({ left: 300, right: 250, main: 1450 });
	});

	test('表示していない側は 0(畳んだ側は中央に広がる)', () => {
		expect(fitSideWidths({ windowWidth: 1000, left: { width: 300, shown: true }, right: { width: 250, shown: false }, lastResized: null })).toEqual({
			left: 300,
			right: 0,
			main: 700,
		});
		expect(fitSideWidths({ windowWidth: 1000, left: { width: 300, shown: false }, right: { width: 250, shown: false }, lastResized: null })).toEqual({
			left: 0,
			right: 0,
			main: 1000,
		});
	});

	test('各側は 40 % で丸める(保存値 640 を窓 1000 で読むと 400)', () => {
		const r = fitSideWidths({ windowWidth: 1000, left: { width: 640, shown: true }, right: { width: 250, shown: false }, lastResized: null });
		expect(r).toEqual({ left: 400, right: 0, main: 600 });
	});

	test('中央が 400 を割るときは、あとから広げた側(lastResized)を縮める', () => {
		// 900 − 300 − 300 = 300 < 400 → right を 200 に(900 − 300 − 200 = 400)
		expect(fitSideWidths({ windowWidth: 900, left: { width: 300, shown: true }, right: { width: 300, shown: true }, lastResized: 'right' })).toEqual({
			left: 300,
			right: 200,
			main: 400,
		});
		expect(fitSideWidths({ windowWidth: 900, left: { width: 300, shown: true }, right: { width: 300, shown: true }, lastResized: 'left' })).toEqual({
			left: 200,
			right: 300,
			main: 400,
		});
	});

	test('lastResized が無ければ右を先に縮める', () => {
		expect(fitSideWidths({ windowWidth: 900, left: { width: 300, shown: true }, right: { width: 300, shown: true }, lastResized: null })).toEqual({
			left: 300,
			right: 200,
			main: 400,
		});
	});

	test('片側を 200 まで縮めても足りなければ反対側も縮める', () => {
		// 850 − 300 − 300 = 250 → right 200 → 350 → left 250 → 400
		expect(fitSideWidths({ windowWidth: 850, left: { width: 300, shown: true }, right: { width: 300, shown: true }, lastResized: 'right' })).toEqual({
			left: 250,
			right: 200,
			main: 400,
		});
	});

	test('両側を 200 にしても足りない狭い窓では 200 + 200 が勝ち、中央は 400 を割る', () => {
		const r = fitSideWidths({ windowWidth: 700, left: { width: 300, shown: true }, right: { width: 300, shown: true }, lastResized: 'left' });
		expect(r).toEqual({ left: 200, right: 200, main: 300 });
	});

	test('縮めるのは表示している側だけ(畳んだ側は 0 のまま)', () => {
		expect(fitSideWidths({ windowWidth: 500, left: { width: 300, shown: true }, right: { width: 300, shown: false }, lastResized: 'right' })).toEqual({
			left: 200,
			right: 0,
			main: 300,
		});
	});

	test('入力を変えない(純関数)', () => {
		const input = { windowWidth: 900, left: { width: 300, shown: true }, right: { width: 300, shown: true }, lastResized: 'right' as const };
		const before = clone(input);
		fitSideWidths(input);
		expect(input).toEqual(before);
	});
});

// ---------------------------------------------------------------------------
// AC-92-5 — 縦に積む高さ(契約5)
// ---------------------------------------------------------------------------

describe('AC-92-5: stackPanelHeights — 開いているパネルの高さの和を領域の高さに合わせる', () => {
	const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

	test('1 つだけ開いていれば、そのパネルが領域の高さを全部使う', () => {
		expect(stackPanelHeights({ areaHeight: 600, panels: [{ id: 'explorer', folded: false }] })).toEqual([600]);
	});

	test('畳んだパネルは見出しの高さだけ。残りを開いている 1 つが全部使う', () => {
		const r = stackPanelHeights({
			areaHeight: 600,
			panels: [
				{ id: 'explorer', folded: false },
				{ id: 'recent-files', folded: true },
			],
		});
		expect(r).toEqual([600 - PANEL_HEADER_HEIGHT, PANEL_HEADER_HEIGHT]);
	});

	test('高さの指定が無い 2 つは等分。和は領域の高さ', () => {
		const r = stackPanelHeights({
			areaHeight: 600,
			panels: [
				{ id: 'explorer', folded: false },
				{ id: 'recent-files', folded: false },
			],
		});
		expect(r).toEqual([300, 300]);
		expect(sum(r)).toBe(600);
	});

	test('高さの指定は比として効き、和は領域の高さに合う(400 : 200 を 600 に → 400 : 200・900 に → 600 : 300)', () => {
		const panels = [
			{ id: 'explorer' as PanelId, folded: false, height: 400 },
			{ id: 'recent-files' as PanelId, folded: false, height: 200 },
		];
		expect(stackPanelHeights({ areaHeight: 600, panels })).toEqual([400, 200]);
		expect(stackPanelHeights({ areaHeight: 900, panels })).toEqual([600, 300]);
	});

	test('指定の無いパネルは等分の 1 つ分の重み(200 : 100 : 無し を 600 に → 240 : 120 : 240)', () => {
		const r = stackPanelHeights({
			areaHeight: 600,
			panels: [
				{ id: 'explorer', folded: false, height: 200 },
				{ id: 'recent-files', folded: false, height: 100 },
				{ id: 'find-in-folder', folded: false },
			],
		});
		expect(r.map((x) => Math.round(x * 1000) / 1000)).toEqual([240, 120, 240]);
		expect(sum(r)).toBeCloseTo(600, 6);
	});

	test('畳んだものを挟んでも、開いているものの和= 領域 − 畳んだ見出しの和', () => {
		const r = stackPanelHeights({
			areaHeight: 700,
			panels: [
				{ id: 'explorer', folded: false, height: 300 },
				{ id: 'recent-files', folded: true, height: 999 },
				{ id: 'find-in-folder', folded: false, height: 100 },
				{ id: 'marks', folded: true },
			],
		});
		expect(r[1]).toBe(PANEL_HEADER_HEIGHT);
		expect(r[3]).toBe(PANEL_HEADER_HEIGHT);
		expect(r[0] + r[2]).toBeCloseTo(700 - 2 * PANEL_HEADER_HEIGHT, 6);
		expect(r[0] / r[2]).toBeCloseTo(3, 6);
		expect(sum(r)).toBeCloseTo(700, 6);
	});

	test('全部畳んであれば見出しの高さの列。空なら空', () => {
		expect(
			stackPanelHeights({
				areaHeight: 600,
				panels: [
					{ id: 'explorer', folded: true },
					{ id: 'recent-files', folded: true },
				],
			})
		).toEqual([PANEL_HEADER_HEIGHT, PANEL_HEADER_HEIGHT]);
		expect(stackPanelHeights({ areaHeight: 600, panels: [] })).toEqual([]);
	});

	test('どの入力でも、開いているものの和は領域 − 畳んだ見出し(擬似乱数)', () => {
		const rnd = lcg(5);
		for (let i = 0; i < 50; i++) {
			const n = 1 + Math.floor(rnd() * 4);
			const panels = IDS_DEV.slice(0, n).map((id) => ({
				id,
				folded: rnd() < 0.3,
				height: rnd() < 0.5 ? 50 + Math.floor(rnd() * 500) : undefined,
			}));
			const areaHeight = 300 + Math.floor(rnd() * 900);
			const r = stackPanelHeights({ areaHeight, panels });
			expect(r).toHaveLength(n);
			const foldedSum = panels.filter((p) => p.folded).length * PANEL_HEADER_HEIGHT;
			const open = r.filter((_, k) => !panels[k]!.folded);
			if (open.length > 0) expect(sum(open)).toBeCloseTo(areaHeight - foldedSum, 6);
			for (const [k, p] of panels.entries()) if (p.folded) expect(r[k]).toBe(PANEL_HEADER_HEIGHT);
			for (const h of r) expect(h).toBeGreaterThanOrEqual(0);
		}
	});

	test('入力を変えない(純関数)', () => {
		const input = { areaHeight: 600, panels: [{ id: 'explorer' as PanelId, folded: false, height: 100 }, { id: 'marks' as PanelId, folded: false }] };
		const before = clone(input);
		stackPanelHeights(input);
		expect(input).toEqual(before);
	});
});

describe('AC-92-5: resizePanelBoundary — 境目のドラッグは和を変えず、どちらも最小を割らない(契約5 の 2)', () => {
	test('下へ 40 → 上が +40・下が −40。和は同じ', () => {
		expect(resizePanelBoundary([300, 300], 0, 40, 50)).toEqual([340, 260]);
		expect(resizePanelBoundary([300, 300], 0, -40, 50)).toEqual([260, 340]);
	});

	test('最小を割る分は切られる(上限で止まる)', () => {
		expect(resizePanelBoundary([300, 300], 0, 1000, 50)).toEqual([550, 50]);
		expect(resizePanelBoundary([300, 300], 0, -1000, 50)).toEqual([50, 550]);
	});

	test('3 つのうち真ん中の境目だけが動く', () => {
		expect(resizePanelBoundary([100, 200, 300], 1, 30, 50)).toEqual([100, 230, 270]);
	});

	test('最後の境目(index が末尾)・範囲外は変えない(コピーを返す)', () => {
		const h = [300, 300];
		expect(resizePanelBoundary(h, 1, 40, 50)).toEqual([300, 300]);
		expect(resizePanelBoundary(h, -1, 40, 50)).toEqual([300, 300]);
		expect(resizePanelBoundary(h, 5, 40, 50)).toEqual([300, 300]);
		expect(resizePanelBoundary(h, 1, 40, 50)).not.toBe(h);
	});

	test('minHeight を省くと MIN_PANEL_HEIGHT', () => {
		const r = resizePanelBoundary([300, 300], 0, 1000);
		expect(r).toEqual([600 - MIN_PANEL_HEIGHT, MIN_PANEL_HEIGHT]);
	});

	test('入力を変えない(純関数)', () => {
		const h = [300, 300];
		resizePanelBoundary(h, 0, 40, 50);
		expect(h).toEqual([300, 300]);
	});
});

// 登録簿の表はここでも読む(登録簿の変更がこのテストの前提を壊したときに気づくため)。
describe('前提: 登録簿は 5 行(要件92 の 4 行 + 要件95 の tmux)', () => {
	test('PANEL_TABLE の id は IDS_DEV', () => {
		expect(PANEL_TABLE.map((r) => r.id)).toEqual(IDS_DEV);
	});
});
