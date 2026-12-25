/**
 * 要件124(Agents の窓に、エージェントの動いていない Vellis の窓の root も出す)の受け入れテスト — Agents の窓の部品 `AgentsWindowView.svelte`
 * (docs/requirements/req-124.md 契約1 の 3・契約2・3 / AC-124-4・AC-124-5 の画面の分。component プロジェクト・JSDOM)。
 * 値と純関数は src/lib/agents/root-actions.req124.acceptance.test.ts(公開の形はその冒頭)、ページの配線は ./AgentsWindowPage.req124.wiring.test.ts。
 *
 * ## 実装への約束(部品の分。test-writer 2026-12-21)
 * - 新しい prop `onShowRootWindow?: (machine: string, root: string) => void`(マシンの名前と組の root のパス。窓のラベルは渡さない=契約3 の 4)
 * - 窓だけの組(`has_window: true`・`rows: []`)も今の組と同じ `<section data-testid="agents-root">` に描く。見出しの文字は `rootHeading(group)`(`<名前> (0)`)
 * - 畳んでいない窓だけの組の中に、`data-testid="agents-root-empty"` の 1 行で `No agents`(`NO_AGENTS_LABEL`)。押せる部品にしない
 *   (`<button>`・`<a>`・`role="button"`・`tabindex` を付けない)。薄い文字= その要素の class の CSS の規則に `--color-text-muted`・
 *   `--color-text-secondary`・`--color-text-placeholder` のどれかの色か `opacity`。行のある組には出さない
 * - 窓のある組(`rootHeadingActions(group)` が空でない組)の見出しの右に、項目ごとにボタンを 1 つ: `data-testid="agents-root-show-window"`・
 *   `aria-label="Show Window"`・`title="Show Window"`・`type="button"`。見出しのボタン(`agents-root-heading`)の中に入れない(ボタンの入れ子にしない)。
 *   中身は矢印のアイコン: sprite の `<use href="#i-arrow-r">`(その場合は Agents の窓のページに `i-arrow-r` の symbol が要る。ページのテストが見る)か、
 *   部品に直接書いた `<svg>` で `src/routes/+page.svelte` の `i-arrow-r` と同じ `<path d>`。文字を持たない。
 *   押すと `onShowRootWindow(machine.name, group.path)`。畳む・開くは起きない(保存もしない)・行を選ばない
 * - 見出し(`agents-root-heading`)を右クリックすると、窓のある組だけ、部品の中に `data-testid="agents-root-menu"`・`role="menu"` を出し、
 *   `rootHeadingActions(group)` の項目ごとに `role="menuitem"` のボタン(文字= 項目の label)。選ぶと `onShowRootWindow(machine.name, group.path)` で閉じる。
 *   Escape で閉じる。右クリックは畳む・開くにしない。窓の無い組の右クリックではメニューを出さない
 * - 登録の無い ssh のホストのマシン(`remote.phase.kind === 'windows_only'`)は、見出しに ssh の印(`agents-machine-ssh`)を出し、
 *   添え書き(`agents-machine-note`)・理由の行(`agents-machine-reason`)・`No Claude Code sessions are running.`(`agents-empty`)を出さない
 *
 * ## 赤の源
 * `$lib/agents/root-actions` が無いので import で赤。部品に Show Window・`No agents`・見出しのメニューが無い。
 *
 * ## 判断の記録(test-writer 2026-12-21)
 * - アイコンは sprite が文書の窓のページ(`src/routes/+page.svelte`)にしかなく、sprite は 1 か所に限られている(ui-invariants-stage2)ので、
 *   直接書いた同じ形の `<svg>` でもよいことにした(要件106 の worktree の印と同じ先例)。どちらかは実装が決める
 * - 「見出しの右」は DOM の順で見出しのボタンの後(同じ見出しの行の中)とした。位置の細かい見た目は試用での確認項目
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { tick } from 'svelte';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => undefined) }));

import AgentsWindowView from './AgentsWindowView.svelte';
import { AGENTS_COLLAPSED_ROOTS_KEY } from '$lib/agents/collapsed-roots';
import { NO_AGENTS_LABEL, SHOW_WINDOW_LABEL, rootHeadingActions } from '$lib/agents/root-actions';
import type { AgentRow, AgentsSnapshot, MachineGroup, Origin, PlaceGroup, RemoteInfo, RootGroup, RowRoot } from '$lib/agents/snapshot';

const NOW = 1_796_900_000_000;
const REPO = resolve(__dirname, '../../..');
const VIEW_SOURCE = readFileSync(resolve(__dirname, 'AgentsWindowView.svelte'), 'utf8');
const ARROW_PATH = /<symbol id="i-arrow-r"[^>]*><path d="([^"]+)"\s*\/><\/symbol>/.exec(readFileSync(resolve(REPO, 'src/routes/+page.svelte'), 'utf8'))?.[1];

function row(key: string, origin: Origin, root: RowRoot | null, over: Partial<AgentRow> = {}): AgentRow {
	return {
		key,
		kind: 'claude',
		origin,
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name: key.split(':').pop() ?? key,
		cwd: root ? root.display_path : null,
		session_id: null,
		pid: 4100,
		started_at_ms: NOW - 900_000,
		changed_at_ms: NOW - 60_000,
		msg: null,
		children: [],
		active_children: 0,
		usage: null,
		root,
		...over,
	} as AgentRow;
}

const rr = (path: string, display_path: string): RowRoot => ({ path, display_path });
function group(root: RowRoot | null, name: string, rows: AgentRow[], hasWindow: boolean): RootGroup {
	return { path: root?.path ?? null, display_path: root?.display_path ?? null, name, parent_hint: null, waiting: 0, rows, has_window: hasWindow };
}
function machine(name: string, roots: RootGroup[], remote: RemoteInfo | null = null): MachineGroup {
	const rows = roots.flatMap((g) => g.rows);
	const places: PlaceGroup[] = rows.length ? [{ kind: { kind: 'other' }, title: 'Other', waiting: 0, rows }] : [];
	return { name, places, remote, roots };
}

const PV = rr('/Users/me/w/product-vellis', '~/w/product-vellis');
const NOTES = rr('/Users/me/notes', '~/notes');
const CAD = rr('/Users/me/w/product-ai-cad', '~/w/product-ai-cad');
const RF = rr('/home/me/render-farm', '~/render-farm');
const BOX = rr('/srv/w/site', '/srv/w/site');

const TMUX = row('pid:4102', { place: 'tmux', tty: 'ttys024', session: 'vellis-2' }, PV);
const ITERM = row('pid:630', { place: 'app', name: 'iTerm', tty: 'ttys004' }, NOTES);
const NO_ROOT = row('pid:999', { place: 'other', tty: null }, null);
const REMOTE = row('remote:mac-mini:pid:3', { place: 'tmux', tty: null }, RF);

const WINDOWS_ONLY = { phase: { kind: 'windows_only' }, stale: false, as_of_ms: null } as unknown as RemoteInfo;

/** This Mac: 窓のあるエージェントの組・窓の無いエージェントの組・窓だけの組・Other。mac-mini(登録あり): 窓のある組。build-box: 登録の無い ssh のホスト。 */
function snapshot(): AgentsSnapshot {
	return {
		machines: [
			machine('This Mac', [
				group(PV, 'product-vellis', [TMUX], true),
				group(NOTES, 'notes', [ITERM], false),
				group(CAD, 'product-ai-cad', [], true),
				group(null, 'Other', [NO_ROOT], false),
			]),
			machine('mac-mini', [group(RF, 'render-farm', [REMOTE], true)], { phase: { kind: 'ok' }, stale: false, as_of_ms: NOW - 5_000 }),
			machine('build-box', [group(BOX, 'site', [], true)], WINDOWS_ONLY),
		],
		waiting_count: 0,
		usage: { connected: false, five_hour: null, seven_day: null, by_session: {} },
		failure: null,
		stale: false,
		updated_at_ms: NOW - 3_000,
		generated_at_ms: NOW,
	};
}

function memoryStorage(initial: Record<string, string> = {}) {
	const data = new Map(Object.entries(initial));
	return {
		data,
		getItem: vi.fn((key: string) => data.get(key) ?? null),
		setItem: vi.fn((key: string, value: string) => void data.set(key, value)),
	};
}

function renderView(over: Record<string, unknown> = {}) {
	const handlers = {
		onShowRootWindow: vi.fn(),
		onFocusSession: vi.fn(),
		onMarkRead: vi.fn(),
		onOpenRoot: vi.fn(),
		onToggleAlwaysOnTop: vi.fn(),
	};
	const storage = (over.storage as ReturnType<typeof memoryStorage> | undefined) ?? memoryStorage();
	render(AgentsWindowView, { props: { snapshot: snapshot(), alwaysOnTop: false, nowMs: NOW, storage, ...handlers, ...over } as never });
	return { ...handlers, storage };
}

const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const machineEl = (name: string) => {
	const el = screen.getAllByTestId('agents-machine').find((m) => m.getAttribute('data-machine') === name);
	expect(el, `machine ${name}`).toBeDefined();
	return el!;
};
const rootIn = (machineName: string, rootName: string) => {
	const el = within(machineEl(machineName))
		.getAllByTestId('agents-root')
		.find((s) => text(s.querySelector('[data-testid="agents-root-title"] .agents-root-name')) === rootName || text(s.querySelector('[data-testid="agents-root-title"]')).startsWith(`${rootName} (`));
	expect(el, `${machineName} / ${rootName}`).toBeDefined();
	return el!;
};
const headingOf = (section: HTMLElement) => section.querySelector<HTMLButtonElement>('[data-testid="agents-root-heading"]')!;
const showButtonOf = (section: HTMLElement) => section.querySelector<HTMLButtonElement>('[data-testid="agents-root-show-window"]');
const rootMenu = () => document.querySelector<HTMLElement>('[data-testid="agents-root-menu"]');
const rootMenuItems = () => [...(rootMenu()?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];

async function settled() {
	for (let i = 0; i < 4; i++) {
		await tick();
		await Promise.resolve();
	}
}

beforeEach(() => {
	expect(ARROW_PATH, 'src/routes/+page.svelte has the arrow-r symbol').toBeTruthy();
});

afterEach(() => {
	cleanup();
});

// ---------------------------------------------------------------------------
// AC-124-4 — 窓だけの組
// ---------------------------------------------------------------------------

describe('AC-124-4 (契約2): a group with a window and no agents', () => {
	it('its heading is "<name> (0)" and inside is one faded, inert line "No agents"', async () => {
		const handlers = renderView();
		const cad = rootIn('This Mac', 'product-ai-cad');
		expect(text(cad.querySelector('[data-testid="agents-root-title"]'))).toBe('product-ai-cad (0)');
		expect(headingOf(cad).getAttribute('aria-expanded')).toBe('true');
		const empties = cad.querySelectorAll<HTMLElement>('[data-testid="agents-root-empty"]');
		expect(empties).toHaveLength(1);
		const empty = empties[0]!;
		expect(text(empty)).toBe(NO_AGENTS_LABEL);
		expect(text(empty)).toBe('No agents');
		expect(cad.querySelectorAll('[data-testid^="agent-row-"]'), 'no rows').toHaveLength(0);
		// not a control
		expect(empty.closest('button, a, [role="button"], [tabindex]'), 'No agents is not a control').toBeNull();
		expect(empty.querySelector('button, a, [role="button"], [tabindex]')).toBeNull();
		await fireEvent.click(empty);
		await settled();
		expect(headingOf(cad).getAttribute('aria-expanded'), 'a press on No agents does nothing').toBe('true');
		for (const fn of [handlers.onShowRootWindow, handlers.onFocusSession, handlers.onMarkRead, handlers.onOpenRoot]) expect(fn).not.toHaveBeenCalled();
		// faded: the CSS rule of its class uses a muted text token or opacity
		const rules = [...empty.classList].map((cls) => new RegExp(`\\.${cls.replace(/[-]/g, '\\-')}\\s*\\{([^}]*)\\}`).exec(VIEW_SOURCE)?.[1] ?? '').join('\n');
		expect(rules, `the rule of .${[...empty.classList].join('.')} fades the words`).toMatch(/var\(--color-text-(muted|secondary|placeholder)\)|opacity\s*:/);
	});

	it('a group with rows has no "No agents" line', () => {
		renderView();
		for (const [m, r] of [['This Mac', 'product-vellis'], ['This Mac', 'notes'], ['This Mac', 'Other'], ['mac-mini', 'render-farm']] as const) {
			expect(rootIn(m, r).querySelector('[data-testid="agents-root-empty"]'), `${m} / ${r}`).toBeNull();
		}
	});

	it('it folds and opens; the folded state is saved and comes back; a folded one shows no state mark', async () => {
		const storage = memoryStorage();
		renderView({ storage });
		const cad = rootIn('This Mac', 'product-ai-cad');
		await fireEvent.click(headingOf(cad));
		await settled();
		expect(headingOf(cad).getAttribute('aria-expanded')).toBe('false');
		expect(cad.querySelector('[data-testid="agents-root-empty"]'), 'folded: No agents is hidden').toBeNull();
		expect(cad.querySelector('[data-testid="agents-root-status"]'), 'folded: no state mark (要件114 の印はセッションの状態)').toBeNull();
		expect(storage.setItem).toHaveBeenCalled();
		const saved = JSON.parse(storage.data.get(AGENTS_COLLAPSED_ROOTS_KEY) ?? '[]');
		expect(saved).toContainEqual(['This Mac', CAD.path]);

		cleanup();
		renderView({ storage });
		const again = rootIn('This Mac', 'product-ai-cad');
		expect(headingOf(again).getAttribute('aria-expanded'), 'the folded state comes back').toBe('false');
		expect(again.querySelector('[data-testid="agents-root-status"]')).toBeNull();
		await fireEvent.click(headingOf(again));
		await settled();
		expect(headingOf(again).getAttribute('aria-expanded')).toBe('true');
		expect(text(again.querySelector('[data-testid="agents-root-empty"]'))).toBe('No agents');
		expect(JSON.parse(storage.data.get(AGENTS_COLLAPSED_ROOTS_KEY) ?? '[]')).not.toContainEqual(['This Mac', CAD.path]);
	});

	it('a window-only group comes in the order Rust gave (after the agent groups, before Other)', () => {
		renderView();
		const titles = within(machineEl('This Mac'))
			.getAllByTestId('agents-root-title')
			.map((t) => text(t));
		expect(titles).toEqual(['product-vellis (1)', 'notes (1)', 'product-ai-cad (0)', 'Other (1)']);
	});
});

// ---------------------------------------------------------------------------
// AC-124-5 — Show Window
// ---------------------------------------------------------------------------

describe('AC-124-5 (契約3 の 1): the Show Window button', () => {
	it('every group with a window has one; a group without one and Other have none', () => {
		renderView();
		for (const [m, r] of [['This Mac', 'product-vellis'], ['This Mac', 'product-ai-cad'], ['mac-mini', 'render-farm'], ['build-box', 'site']] as const) {
			const section = rootIn(m, r);
			expect(section.querySelectorAll('[data-testid="agents-root-show-window"]'), `${m} / ${r}`).toHaveLength(1);
		}
		for (const [m, r] of [['This Mac', 'notes'], ['This Mac', 'Other']] as const) {
			expect(showButtonOf(rootIn(m, r)), `${m} / ${r}`).toBeNull();
		}
		expect(document.querySelectorAll('[data-testid="agents-root-show-window"]')).toHaveLength(4);
	});

	it('is a button named Show Window, after the heading button and not inside it, drawn with the arrow-r icon and no words', () => {
		renderView();
		const cad = rootIn('This Mac', 'product-ai-cad');
		const button = showButtonOf(cad)!;
		expect(button.tagName).toBe('BUTTON');
		expect(button.getAttribute('type')).toBe('button');
		expect(button.getAttribute('aria-label')).toBe(SHOW_WINDOW_LABEL);
		expect(button.getAttribute('title')).toBe('Show Window');
		expect(text(button), 'the icon only').toBe('');
		const heading = headingOf(cad);
		expect(heading.contains(button), 'not inside the heading button').toBe(false);
		expect(button.closest('button'), 'no button around it').toBe(button);
		expect(heading.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING, 'to the right of (after) the heading').toBeTruthy();
		const svg = button.querySelector('svg');
		expect(svg, 'an icon').not.toBeNull();
		const use = svg!.querySelector('use');
		if (use) {
			expect(use.getAttribute('href') ?? use.getAttribute('xlink:href')).toBe('#i-arrow-r');
		} else {
			const ds = [...svg!.querySelectorAll('path')].map((p) => p.getAttribute('d'));
			expect(ds, 'drawn here: the same shape as the sprite arrow-r').toEqual([ARROW_PATH]);
			expect(svg!.getAttribute('viewBox')).toBe('0 0 24 24');
		}
	});

	it('a press calls onShowRootWindow(machine, root) and neither folds nor opens a row', async () => {
		const handlers = renderView();
		for (const [m, r, path] of [
			['This Mac', 'product-ai-cad', CAD.path],
			['This Mac', 'product-vellis', PV.path],
			['mac-mini', 'render-farm', RF.path],
			['build-box', 'site', BOX.path],
		] as const) {
			handlers.onShowRootWindow.mockClear();
			handlers.storage.setItem.mockClear();
			const section = rootIn(m, r);
			await fireEvent.click(showButtonOf(section)!);
			await settled();
			expect(handlers.onShowRootWindow.mock.calls, `${m} / ${r}`).toEqual([[m, path]]);
			expect(headingOf(section).getAttribute('aria-expanded'), `${m} / ${r}: not folded`).toBe('true');
			expect(handlers.storage.setItem, 'nothing is saved').not.toHaveBeenCalled();
		}
		for (const fn of [handlers.onFocusSession, handlers.onMarkRead, handlers.onOpenRoot]) expect(fn).not.toHaveBeenCalled();
	});

	it('the button is there while the group is folded, too', async () => {
		const handlers = renderView();
		const cad = rootIn('This Mac', 'product-ai-cad');
		await fireEvent.click(headingOf(cad));
		await settled();
		expect(headingOf(cad).getAttribute('aria-expanded')).toBe('false');
		await fireEvent.click(showButtonOf(cad)!);
		expect(handlers.onShowRootWindow.mock.calls).toEqual([['This Mac', CAD.path]]);
		expect(headingOf(cad).getAttribute('aria-expanded'), 'still folded').toBe('false');
	});
});

describe('AC-124-5 (契約3 の 2): Show Window in the heading’s right-click menu', () => {
	it('a group with a window: a menu with the items of rootHeadingActions; choosing Show Window calls onShowRootWindow and closes it', async () => {
		const handlers = renderView();
		const cad = rootIn('This Mac', 'product-ai-cad');
		await fireEvent.contextMenu(headingOf(cad), { clientX: 40, clientY: 60 });
		await waitFor(() => expect(rootMenu()).not.toBeNull());
		expect(rootMenu()!.getAttribute('role')).toBe('menu');
		expect(rootMenuItems().map((el) => text(el))).toEqual(rootHeadingActions(snapshot().machines[0]!.roots![2]!).map((a) => a.label));
		expect(rootMenuItems().map((el) => text(el))).toEqual(['Show Window']);
		expect(headingOf(cad).getAttribute('aria-expanded'), 'a right-click does not fold').toBe('true');
		expect(handlers.storage.setItem).not.toHaveBeenCalled();
		await fireEvent.click(rootMenuItems()[0]!);
		await settled();
		expect(handlers.onShowRootWindow.mock.calls).toEqual([['This Mac', CAD.path]]);
		expect(rootMenu(), 'closed after choosing').toBeNull();
		expect(headingOf(cad).getAttribute('aria-expanded')).toBe('true');
	});

	it('an agent group with a window and a remote group get the same menu; the machine’s name goes with the root', async () => {
		const handlers = renderView();
		for (const [m, r, path] of [
			['This Mac', 'product-vellis', PV.path],
			['mac-mini', 'render-farm', RF.path],
			['build-box', 'site', BOX.path],
		] as const) {
			handlers.onShowRootWindow.mockClear();
			await fireEvent.contextMenu(headingOf(rootIn(m, r)));
			await waitFor(() => expect(rootMenu(), `${m} / ${r}`).not.toBeNull());
			const item = rootMenuItems().find((el) => text(el) === 'Show Window');
			expect(item, `${m} / ${r}`).toBeDefined();
			await fireEvent.click(item!);
			await settled();
			expect(handlers.onShowRootWindow.mock.calls).toEqual([[m, path]]);
		}
	});

	it('Escape closes it without a call', async () => {
		const handlers = renderView();
		await fireEvent.contextMenu(headingOf(rootIn('This Mac', 'product-ai-cad')));
		await waitFor(() => expect(rootMenu()).not.toBeNull());
		await fireEvent.keyDown(window, { key: 'Escape' });
		await settled();
		expect(rootMenu()).toBeNull();
		expect(handlers.onShowRootWindow).not.toHaveBeenCalled();
	});

	it('a group without a window and Other: no Show Window menu, and the right-click does not fold', async () => {
		const handlers = renderView();
		for (const r of ['notes', 'Other']) {
			const section = rootIn('This Mac', r);
			await fireEvent.contextMenu(headingOf(section));
			await settled();
			expect(rootMenu(), r).toBeNull();
			expect([...document.querySelectorAll('[role="menuitem"]')].map((el) => text(el)), r).not.toContain('Show Window');
			expect(headingOf(section).getAttribute('aria-expanded')).toBe('true');
		}
		expect(handlers.onShowRootWindow).not.toHaveBeenCalled();
	});
});

// ---------------------------------------------------------------------------
// 契約1 の 3 — 登録の無い ssh のホスト
// ---------------------------------------------------------------------------

describe('契約1 の 3: a machine for an ssh host that is not in Machines', () => {
	it('shows its name and the ssh mark, no note, no reason and no "No Claude Code sessions" line', () => {
		renderView();
		const box = machineEl('build-box');
		expect(text(within(box).getByTestId('agents-machine-name'))).toBe('build-box');
		expect(within(box).queryByTestId('agents-machine-ssh')).not.toBeNull();
		expect(within(box).queryByTestId('agents-machine-note'), 'no Connecting… / Can’t connect').toBeNull();
		expect(within(box).queryByTestId('agents-machine-reason')).toBeNull();
		expect(within(box).queryByTestId('agents-empty')).toBeNull();
		const site = rootIn('build-box', 'site');
		expect(text(site.querySelector('[data-testid="agents-root-title"]'))).toBe('site (0)');
		expect(text(site.querySelector('[data-testid="agents-root-empty"]'))).toBe('No agents');
	});
});
