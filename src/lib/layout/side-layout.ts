/**
 * サイド領域の配置の純関数(要件92 契約1 の 3・契約4・5・6。設計記録 docs/layout-architecture.md §3.2)。
 *
 * - 配置(SideLayout)はアプリ全体で 1 つの JSON にできる値。部品はこれを描くだけで、操作はここの純関数が
 *   新しい値を返す(入力は変えない)
 * - 不変条件: 登録簿の各パネルが左右の `panels` 全体にちょうど 1 回(隠しているものも置き場と順を残す=出し直すと
 *   同じ場所)。`hidden` / `folded` は重複なし・登録簿の id だけ
 * - 最後の表示パネルを隠す・移すとその側は畳み(collapsed)、出す・移し入れると畳みが解ける(契約5 の 4)
 * - 幅の 40 % は窓を知る表示側(clampSideWidth / fitSideWidths)で丸め、保存値の正規化は 200 未満だけ丸める
 *   (要件9 追補a=保存値は利用者が選んだ幅)
 */
import type { PanelDefinition, PanelId, Side } from './panel-registry';

export interface SideState {
	panels: PanelId[];
	collapsed: boolean;
	width: number;
}

export interface SideLayout {
	version: 1;
	/** 登録簿の全パネルが左右どちらかに 1 回(隠しているものも含む)。 */
	sides: Record<Side, SideState>;
	/** 出していないパネル(置き場と順は sides に残す)。 */
	hidden: PanelId[];
	/** 使いたい高さ(px)。無ければ等分。 */
	heights: Partial<Record<PanelId, number>>;
	/** 見出しで畳んだパネル。 */
	folded: PanelId[];
}

export const SIDE_LAYOUT_VERSION = 1;
export const MIN_SIDE_WIDTH = 200;
export const MAX_SIDE_WIDTH_RATIO = 0.4;
export const DEFAULT_SIDE_WIDTH = 250;
export const MIN_MAIN_WIDTH = 400;
/** パネルの見出しの行の高さ(px)。畳んだパネルはこの高さだけを使う。 */
export const PANEL_HEADER_HEIGHT = 28;
/** 開いているパネルの最小の高さ(px)。見出しと一覧の 2 行が見える高さ。 */
export const MIN_PANEL_HEIGHT = 80;
export const SIDEBAR_EMPTY_MESSAGE = 'No panels. Use View ▸ Panels to add one.';

const SIDES: readonly Side[] = ['left', 'right'];

// ---------------------------------------------------------------------------
// 既定
// ---------------------------------------------------------------------------

/** 初回の既定(契約3 の表・契約6 の 4)。表示するパネルが無い側は畳む(初回=左 開く・右 畳む)。 */
export function defaultSideLayout(registry: PanelDefinition[]): SideLayout {
	const panelsOf = (side: Side) => registry.filter((row) => row.defaultSide === side).map((row) => row.id);
	const hidden = registry.filter((row) => !row.defaultVisible).map((row) => row.id);
	const sideState = (side: Side): SideState => {
		const panels = panelsOf(side);
		return {
			panels,
			collapsed: !panels.some((id) => !hidden.includes(id)),
			width: DEFAULT_SIDE_WIDTH
		};
	};
	return {
		version: SIDE_LAYOUT_VERSION,
		sides: { left: sideState('left'), right: sideState('right') },
		hidden,
		heights: {},
		folded: []
	};
}

/** View ▸ Panels ▸ Reset Panel Layout(契約4 の 6)。配置・幅・畳みを全部既定に戻す。 */
export function resetSideLayout(registry: PanelDefinition[]): SideLayout {
	return defaultSideLayout(registry);
}

// ---------------------------------------------------------------------------
// 正規化(保存値・他の窓から届いた値を読むとき)
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPositiveFinite(value: unknown): value is number {
	return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/** 保存値の幅: 正の有限数なら下限 200 を当てる(上限は表示側)。それ以外は既定。 */
function normalizeWidth(value: unknown): number {
	return isPositiveFinite(value) ? Math.max(MIN_SIDE_WIDTH, value) : DEFAULT_SIDE_WIDTH;
}

/** 登録簿の id だけ・重複なし(先に出た方を残す)。配列でなければ空。 */
function knownIds(value: unknown, known: ReadonlySet<PanelId>, seen?: Set<PanelId>): PanelId[] {
	if (!Array.isArray(value)) return [];
	const out: PanelId[] = [];
	const used = seen ?? new Set<PanelId>();
	for (const item of value) {
		if (typeof item !== 'string' || !known.has(item as PanelId)) continue;
		const id = item as PanelId;
		if (used.has(id)) continue;
		used.add(id);
		out.push(id);
	}
	return out;
}

/** 要件111 契約1: Sessions のパネルになった 2 つのパネル(前に控えた配置の id)。先にある方の控えを引き継ぐ。 */
const MERGED_INTO_SESSIONS = ['agents', 'tmux'] as const;

/**
 * 要件111 契約1: 前に控えた配置(形を確かめる前の値)の `agents`(左右どちらの panels にも無ければ `tmux`)を、同じ側・同じ
 * 位置で `sessions` に替え、もう片方を panels から外す。hidden・folded に元の id があれば `sessions` を入れ、heights の元の id の
 * 値を `sessions` に移す(agents・tmux は hidden・folded・heights からも外す)。panels にもう `sessions` がある・agents も tmux も
 * 無い・形が違う値は、そのまま返す。入力は変えない。
 */
export function migrateSessionsPanel(input: unknown): unknown {
	if (!isRecord(input) || !isRecord(input.sides)) return input;
	const sides = input.sides;
	const panelsOf = (side: Side): unknown[] => {
		const raw = sides[side];
		return isRecord(raw) && Array.isArray(raw.panels) ? raw.panels : [];
	};
	const all = SIDES.flatMap(panelsOf);
	if (all.includes('sessions')) return input;
	const from = MERGED_INTO_SESSIONS.find((id) => all.includes(id));
	if (from === undefined) return input;
	const merged = (id: unknown) => (MERGED_INTO_SESSIONS as readonly unknown[]).includes(id);

	const nextSides: Record<string, unknown> = { ...sides };
	for (const side of SIDES) {
		const raw = sides[side];
		if (!isRecord(raw) || !Array.isArray(raw.panels)) continue;
		const panels = raw.panels.flatMap((id: unknown) => (id === from ? ['sessions'] : merged(id) ? [] : [id]));
		nextSides[side] = { ...raw, panels };
	}
	const carry = (list: unknown): unknown => {
		if (!Array.isArray(list)) return list;
		const kept = list.filter((id) => !merged(id));
		return list.includes(from) ? [...kept, 'sessions'] : kept;
	};
	let heights: unknown = input.heights;
	if (isRecord(input.heights)) {
		const next: Record<string, unknown> = {};
		for (const [id, value] of Object.entries(input.heights)) if (!merged(id)) next[id] = value;
		if (input.heights[from] !== undefined) next.sessions = input.heights[from];
		heights = next;
	}
	return { ...input, sides: nextSides, hidden: carry(input.hidden), folded: carry(input.folded), heights };
}

/**
 * 保存値などの知らない値を配置に正す(契約2・AC-92-2・AC-92-3)。形が違う・版が違う → 既定。登録簿に無い id・
 * 重複は捨て、足りない id は既定の置き場の末尾へ(既定で表示しないものは hidden にも)。正しい値は変えない。
 */
export function normalizeSideLayout(raw: unknown, registry: PanelDefinition[]): SideLayout {
	const input = migrateSessionsPanel(raw);
	if (!isRecord(input) || input.version !== SIDE_LAYOUT_VERSION || !isRecord(input.sides)) {
		return defaultSideLayout(registry);
	}
	const known = new Set<PanelId>(registry.map((row) => row.id));
	const rawSides = input.sides;
	const placed = new Set<PanelId>();
	const rawSide = (side: Side) => (isRecord(rawSides[side]) ? (rawSides[side] as Record<string, unknown>) : {});
	const panels: Record<Side, PanelId[]> = {
		left: knownIds(rawSide('left').panels, known, placed),
		right: knownIds(rawSide('right').panels, known, placed)
	};
	const hidden = knownIds(input.hidden, known);
	for (const row of registry) {
		if (placed.has(row.id)) continue;
		placed.add(row.id);
		panels[row.defaultSide].push(row.id);
		if (!row.defaultVisible && !hidden.includes(row.id)) hidden.push(row.id);
	}
	const folded = knownIds(input.folded, known);
	const heights: Partial<Record<PanelId, number>> = {};
	if (isRecord(input.heights)) {
		for (const [id, value] of Object.entries(input.heights)) {
			if (known.has(id as PanelId) && isPositiveFinite(value)) heights[id as PanelId] = value;
		}
	}
	const sideState = (side: Side): SideState => {
		const raw = rawSide(side);
		const collapsed =
			typeof raw.collapsed === 'boolean'
				? raw.collapsed
				: !panels[side].some((id) => !hidden.includes(id));
		return { panels: panels[side], collapsed, width: normalizeWidth(raw.width) };
	};
	return {
		version: SIDE_LAYOUT_VERSION,
		sides: { left: sideState('left'), right: sideState('right') },
		hidden,
		heights,
		folded
	};
}

// ---------------------------------------------------------------------------
// 問い合わせ
// ---------------------------------------------------------------------------

/** その側の panels から hidden を除いた順(描く順)。 */
export function visiblePanels(layout: SideLayout, side: Side): PanelId[] {
	return layout.sides[side].panels.filter((id) => !layout.hidden.includes(id));
}

/** そのパネルがどちらの側にあるか。置かれていなければ null。 */
export function sideOf(layout: SideLayout, id: PanelId): Side | null {
	for (const side of SIDES) if (layout.sides[side].panels.includes(id)) return side;
	return null;
}

/** 中身が画面に出ているか: 側があり・hidden でなく・folded でなく・その側が畳まれていない。 */
export function isPanelShown(layout: SideLayout, id: PanelId): boolean {
	const side = sideOf(layout, id);
	if (side === null) return false;
	return !layout.hidden.includes(id) && !layout.folded.includes(id) && !layout.sides[side].collapsed;
}

// ---------------------------------------------------------------------------
// 操作(すべて新しい値を返す)
// ---------------------------------------------------------------------------

function cloneLayout(layout: SideLayout): SideLayout {
	return {
		version: SIDE_LAYOUT_VERSION,
		sides: {
			left: { ...layout.sides.left, panels: [...layout.sides.left.panels] },
			right: { ...layout.sides.right, panels: [...layout.sides.right.panels] }
		},
		hidden: [...layout.hidden],
		heights: { ...layout.heights },
		folded: [...layout.folded]
	};
}

/** 表示するパネルが残っていない側を畳む(契約5 の 4)。 */
function collapseIfEmpty(layout: SideLayout, side: Side): void {
	if (visiblePanels(layout, side).length === 0) layout.sides[side].collapsed = true;
}

/** 移った先の末尾へ(契約4 の 4)。hidden から外し、移った先の畳みを解く。元の側が空になれば畳む。 */
export function movePanel(layout: SideLayout, id: PanelId, side: Side): SideLayout {
	const from = sideOf(layout, id);
	if (from === null) return layout;
	const next = cloneLayout(layout);
	next.sides[from].panels = next.sides[from].panels.filter((p) => p !== id);
	next.sides[side].panels.push(id);
	next.hidden = next.hidden.filter((p) => p !== id);
	next.sides[side].collapsed = false;
	if (from !== side) collapseIfEmpty(next, from);
	return next;
}

/**
 * 契約4 の 3(第4段・見出しのドラッグ): その側の表示中のパネルの並び(visiblePanels)の index の位置に差し込む。index は落とす前の
 * 並びでの位置(0..表示中の数)で、同じ側なら並べ替え(自分の前後は変わらない=同じ参照)。hidden から外し、移った先の畳みを解き、
 * 元の側が空になれば畳む(movePanel と同じ後片付け)。置かれていない id → 同じ参照。
 */
export function movePanelTo(layout: SideLayout, id: PanelId, side: Side, index: number): SideLayout {
	const from = sideOf(layout, id);
	if (from === null) return layout;
	const visibleBefore = visiblePanels(layout, side);
	let position = Math.min(Math.max(Math.trunc(Number.isFinite(index) ? index : 0), 0), visibleBefore.length);
	const at = visibleBefore.indexOf(id);
	if (at >= 0) {
		if (position === at || position === at + 1) {
			if (!layout.sides[side].collapsed) return layout;
		}
		if (position > at) position -= 1;
	}
	const next = cloneLayout(layout);
	next.sides[from].panels = next.sides[from].panels.filter((p) => p !== id);
	next.hidden = next.hidden.filter((p) => p !== id);
	const others = visibleBefore.filter((p) => p !== id);
	const panels = next.sides[side].panels;
	const before = others[position];
	const insertAt = before === undefined ? panels.length : panels.indexOf(before);
	panels.splice(insertAt, 0, id);
	next.sides[side].collapsed = false;
	if (from !== side) collapseIfEmpty(next, from);
	return next;
}

/** 同じ側の隣の「表示している」パネルと位置を入れ替える。端・置かれていない・隠しているなら変えない。 */
function swapWithVisibleNeighbour(layout: SideLayout, id: PanelId, step: -1 | 1): SideLayout {
	const side = sideOf(layout, id);
	if (side === null || layout.hidden.includes(id)) return layout;
	const visible = visiblePanels(layout, side);
	const at = visible.indexOf(id);
	const neighbour = visible[at + step];
	if (neighbour === undefined) return layout;
	const next = cloneLayout(layout);
	const panels = next.sides[side].panels;
	const i = panels.indexOf(id);
	const j = panels.indexOf(neighbour);
	panels[i] = neighbour;
	panels[j] = id;
	return next;
}

export function movePanelUp(layout: SideLayout, id: PanelId): SideLayout {
	return swapWithVisibleNeighbour(layout, id, -1);
}

export function movePanelDown(layout: SideLayout, id: PanelId): SideLayout {
	return swapWithVisibleNeighbour(layout, id, 1);
}

/** hidden に足す(置き場は残す)。その側に表示するパネルが残らなければ畳む。 */
export function hidePanel(layout: SideLayout, id: PanelId): SideLayout {
	const side = sideOf(layout, id);
	if (side === null) return layout;
	const next = cloneLayout(layout);
	if (!next.hidden.includes(id)) next.hidden.push(id);
	collapseIfEmpty(next, side);
	return next;
}

/**
 * hidden から外す(同じ場所に戻る)。その側に表示するパネルが無かった(空なので畳まれていた)ときは畳みを解く。
 * 表示するパネルがあるのに人が畳んだ側は、畳んだまま(View ▸ Show … Sidebar で開ける)。
 */
export function showPanel(layout: SideLayout, id: PanelId): SideLayout {
	const side = sideOf(layout, id);
	if (side === null) return layout;
	const wasEmpty = visiblePanels(layout, side).length === 0;
	const next = cloneLayout(layout);
	next.hidden = next.hidden.filter((p) => p !== id);
	if (wasEmpty) next.sides[side].collapsed = false;
	return next;
}

/**
 * パネルを確かに見せる: hidden から外し・見出しの畳み(folded)を解き・その側を開く。置き場と順は変えない。
 * メニューの Find in Folder / Recent Files / --marks・View ▸ Panels で「出す」側・Go to の行の表示が使う。
 */
export function revealPanel(layout: SideLayout, id: PanelId): SideLayout {
	const side = sideOf(layout, id);
	if (side === null) return layout;
	const next = cloneLayout(layout);
	next.hidden = next.hidden.filter((p) => p !== id);
	next.folded = next.folded.filter((p) => p !== id);
	next.sides[side].collapsed = false;
	return next;
}

/** その側が描かれているか(畳んでいなくて、表示するパネルが 1 つ以上)。ズームの対象の判別の材料(契約15 の 4)。 */
export function isSideShown(layout: SideLayout, side: Side): boolean {
	return !layout.sides[side].collapsed && visiblePanels(layout, side).length > 0;
}

export function setPanelVisible(layout: SideLayout, id: PanelId, visible: boolean): SideLayout {
	return visible ? showPanel(layout, id) : hidePanel(layout, id);
}

/** 見出しで畳む / 開く(契約5 の 1)。 */
export function setPanelFolded(layout: SideLayout, id: PanelId, folded: boolean): SideLayout {
	if (sideOf(layout, id) === null) return layout;
	const next = cloneLayout(layout);
	next.folded = next.folded.filter((p) => p !== id);
	if (folded) next.folded.push(id);
	return next;
}

export function togglePanelFolded(layout: SideLayout, id: PanelId): SideLayout {
	return setPanelFolded(layout, id, !layout.folded.includes(id));
}

/** サイド領域を丸ごと畳む / 開く(契約6 の 1)。 */
export function setSideCollapsed(layout: SideLayout, side: Side, collapsed: boolean): SideLayout {
	const next = cloneLayout(layout);
	next.sides[side].collapsed = collapsed;
	return next;
}

export function toggleSideCollapsed(layout: SideLayout, side: Side): SideLayout {
	return setSideCollapsed(layout, side, !layout.sides[side].collapsed);
}

/** 利用者が選んだ幅を覚える(下限だけ当てる)。有限数でなければ変えない。 */
export function setSideWidth(layout: SideLayout, side: Side, width: number): SideLayout {
	if (!Number.isFinite(width)) return layout;
	const next = cloneLayout(layout);
	next.sides[side].width = Math.max(MIN_SIDE_WIDTH, width);
	return next;
}

// ---------------------------------------------------------------------------
// 幅(契約6 の 2)と中央領域(契約1 の 3)
// ---------------------------------------------------------------------------

/** 200 px〜窓の 40 %。矛盾するときは 200 が勝つ(CSS の min-width が max-width に勝つのと同じ)。 */
export function clampSideWidth(width: number, windowWidth: number): number {
	return Math.max(MIN_SIDE_WIDTH, Math.min(width, windowWidth * MAX_SIDE_WIDTH_RATIO));
}

/**
 * 仕切りのドラッグ: clampSideWidth した上で、反対側が開いていれば中央 400 px を割る手前で止める(200 は割らない)。
 * 反対側が畳んであれば(0)窓の 40 % まで(片側だけなら中央は窓の 60 % 以上残る=fitSideWidths と同じ読み)。
 */
export function dragSideWidth(input: { proposed: number; windowWidth: number; otherWidth: number }): number {
	const clamped = clampSideWidth(input.proposed, input.windowWidth);
	if (input.otherWidth <= 0) return clamped;
	const room = input.windowWidth - input.otherWidth - MIN_MAIN_WIDTH;
	return Math.max(MIN_SIDE_WIDTH, Math.min(clamped, room));
}

/**
 * 表示する左右の幅と中央の幅。表示していない側は 0・各側は clampSideWidth。両側とも表示していて中央が 400 を割れば、
 * あとから広げた側(lastResized・無ければ右)を 200 まで縮め、まだ足りなければ反対側も縮める。片側だけのときは
 * 40 % の上限だけ(「あとから広げた方を止める」は左右の取り合いの規則。要件9 追補a の 600 px の窓で 240 を保つ)。
 */
export function fitSideWidths(input: {
	windowWidth: number;
	left: { width: number; shown: boolean };
	right: { width: number; shown: boolean };
	lastResized: Side | null;
}): { left: number; right: number; main: number } {
	const widths: Record<Side, number> = {
		left: input.left.shown ? clampSideWidth(input.left.width, input.windowWidth) : 0,
		right: input.right.shown ? clampSideWidth(input.right.width, input.windowWidth) : 0
	};
	const first: Side = input.lastResized ?? 'right';
	const second: Side = first === 'left' ? 'right' : 'left';
	const bothShown = widths.left > 0 && widths.right > 0;
	for (const side of bothShown ? [first, second] : []) {
		const deficit = MIN_MAIN_WIDTH - (input.windowWidth - widths.left - widths.right);
		if (deficit <= 0) break;
		widths[side] = Math.max(MIN_SIDE_WIDTH, widths[side] - deficit);
	}
	return { left: widths.left, right: widths.right, main: input.windowWidth - widths.left - widths.right };
}

// ---------------------------------------------------------------------------
// 縦に積む高さ(契約5)
// ---------------------------------------------------------------------------

/**
 * 各パネルの高さ(入力の順)。畳んだパネル= PANEL_HEADER_HEIGHT。開いているパネルは残り(領域 − 畳んだ分)を
 * height の比で分け、height の無いものは「残りの等分の 1 つ分」の重み。1 つだけ開いていればそれが残り全部。
 */
export function stackPanelHeights(input: {
	areaHeight: number;
	panels: { id: PanelId; folded: boolean; height?: number }[];
}): number[] {
	const open = input.panels.filter((p) => !p.folded);
	const foldedSum = (input.panels.length - open.length) * PANEL_HEADER_HEIGHT;
	const remaining = Math.max(0, input.areaHeight - foldedSum);
	const equalShare = open.length > 0 ? remaining / open.length : 0;
	const weightOf = (p: { height?: number }) => (isPositiveFinite(p.height) ? p.height : equalShare);
	const total = open.reduce((sum, p) => sum + weightOf(p), 0);
	return input.panels.map((p) => {
		if (p.folded) return PANEL_HEADER_HEIGHT;
		if (total <= 0) return equalShare;
		return (remaining * weightOf(p)) / total;
	});
}

/**
 * パネルの境目のドラッグ(契約5 の 2): index と index+1 の境目を delta(正=上のパネルが高く)動かす。和は変えず、
 * どちらも minHeight を割らない。index が範囲外ならコピーを返す。
 */
export function resizePanelBoundary(
	heights: number[],
	index: number,
	delta: number,
	minHeight: number = MIN_PANEL_HEIGHT
): number[] {
	const next = [...heights];
	if (!Number.isInteger(index) || index < 0 || index + 1 >= heights.length || !Number.isFinite(delta)) return next;
	const above = heights[index]!;
	const below = heights[index + 1]!;
	const lo = Math.min(0, minHeight - above);
	const hi = Math.max(0, below - minHeight);
	const d = Math.min(Math.max(delta, lo), hi);
	next[index] = above + d;
	next[index + 1] = below - d;
	return next;
}
