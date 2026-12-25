/**
 * 要件125(Agents の窓のマシンの見出しから、新しい窓を開く)の受け入れテスト — Agents の窓の部品 `AgentsWindowView.svelte`
 * (docs/requirements/req-125.md 契約1・5 の 2 / AC-125-1 の画面の分。component プロジェクト・JSDOM)。
 * 値と純関数は src/lib/agents/machine-actions.req125.acceptance.test.ts(公開の形はその冒頭)、ページの配線は ./AgentsWindowPage.req125.wiring.test.ts、
 * Rust の側は src-tauri/tests/acceptance_req125.rs。土台は ./AgentsWindowView.req124.wiring.test.ts と同じ。
 *
 * ## 実装への約束(部品の分。test-writer 2026-12-21)
 * - 新しい prop `onNewWindow?: (machine: string) => void`(マシンの名前だけ。root の文字列は渡さない=契約3 の 2)
 * - すべてのマシンの見出し(`.agents-machine-heading`=`agents-machine-name` の親)の中、名前・ssh の印・注記の後(DOM の順で右)に、
 *   `machineHeadingActions(machine)` の項目ごとにボタンを 1 つ: `data-testid="agents-machine-new-window"`・`type="button"`・
 *   `aria-label={newWindowLabel(machine)}`(This Mac は `New Window`、リモートは `New Window on <host>`)・`title="New Window"`。文字を持たない。
 *   中身は窓のアイコン: sprite の `<use href="#i-window">`(その場合は Agents の窓のページに `i-window` の symbol が要る。ページのテストが見る)か、
 *   部品に直接書いた `<svg viewBox="0 0 24 24">` で `src/routes/+page.svelte` の `i-window` と同じ子(`<rect …>` と `<path d>`。属性も同じ)。
 *   `disabled`・`aria-disabled="true"` を付けない(Connecting… / Can't connect / Can't read sessions のときも押せる=契約1 の 3)。
 *   押すと `onNewWindow(machine.name)`。root の組を畳む・開く・保存しない・行を選ばない
 * - マシンの見出しを右クリックすると、部品の中に `data-testid="agents-machine-menu"`・`role="menu"` を出し、`machineHeadingActions(machine)` の項目ごとに
 *   `role="menuitem"` のボタン(文字= 項目の label=`New Window`)。既定のメニューを止める(`preventDefault`)。選ぶと `onNewWindow(machine.name)` で閉じる。
 *   Escape・メニューの外の押下で閉じる(呼ばない)。メニューは一度に 1 つ(root の見出しのメニュー・行のメニューと同時に出さない)
 * - 見出しの今の文字(名前・ssh の印・注記)は変えない。見出しを押しても(ボタンの外)何も起きない(契約5 の 2)
 *
 * ## 赤の源
 * `$lib/agents/machine-actions` が無いので import で赤。部品にマシンの見出しのボタンとメニューが無い。
 *
 * ## 判断の記録(test-writer 2026-12-21)
 * - マウスを乗せたときの文字(`title`)はどのマシンも `New Window`(契約1 の 1 の「マウスを乗せると `New Window`」の字面)。
 *   `New Window on <host>` は読み上げの名前(`aria-label`)だけとした
 * - アイコンは要件124 の Show Window と同じく、sprite の参照でも、同じ形を直接書いた `<svg>` でもよい(どちらかは実装が決める)
 * - マシンの見出しのメニューの testid は root の見出しのもの(`agents-root-menu`)と分けた(どちらの見出しのメニューかを画面で区別できるように)
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { tick } from 'svelte';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => undefined) }));

import AgentsWindowView from './AgentsWindowView.svelte';
import { NEW_WINDOW_LABEL, machineHeadingActions, newWindowLabel } from '$lib/agents/machine-actions';
import { SSH_BADGE, machineNote } from '$lib/agents/snapshot';
import type { AgentRow, AgentsSnapshot, MachineGroup, Origin, PlaceGroup, RemoteInfo, RootGroup, RowRoot } from '$lib/agents/snapshot';

const NOW = 1_796_900_000_000;
const REPO = resolve(__dirname, '../../..');
const PAGE_SOURCE = readFileSync(resolve(REPO, 'src/routes/+page.svelte'), 'utf8');
const WINDOW_SYMBOL = /<symbol id="i-window"[^>]*>([\s\S]*?)<\/symbol>/.exec(PAGE_SOURCE)?.[1];

function row(key: string, origin: Origin, root: RowRoot | null): AgentRow {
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
	} as AgentRow;
}

const rr = (path: string, display_path: string): RowRoot => ({ path, display_path });
function group(root: RowRoot, name: string, rows: AgentRow[], hasWindow: boolean): RootGroup {
	return { path: root.path, display_path: root.display_path, name, parent_hint: null, waiting: 0, rows, has_window: hasWindow };
}
function machine(name: string, roots: RootGroup[], remote: RemoteInfo | null = null): MachineGroup {
	const rows = roots.flatMap((g) => g.rows);
	const places: PlaceGroup[] = rows.length ? [{ kind: { kind: 'other' }, title: 'Other', waiting: 0, rows }] : [];
	return { name, places, remote, roots };
}
const remote = (phase: Record<string, unknown>, as_of_ms: number | null = null, stale = false): RemoteInfo =>
	({ phase, stale, as_of_ms }) as unknown as RemoteInfo;

const PV = rr('/Users/me/w/product-vellis', '~/w/product-vellis');
const CAD = rr('/Users/me/w/product-ai-cad', '~/w/product-ai-cad');
const RF = rr('/home/me/render-farm', '~/render-farm');
const BOX = rr('/srv/w/site', '/srv/w/site');

const TMUX = row('pid:4102', { place: 'tmux', tty: 'ttys024', session: 'vellis-2' }, PV);
const REMOTE_ROW = row('remote:mac-mini:pid:3', { place: 'tmux', tty: null }, RF);

/** This Mac(行のある組と窓だけの組)・mac-mini(ok)・studio(Connecting…)・build-box(Can't connect)・gpu-1(Can't read sessions)・me@box:2222(登録の無い ssh のホスト=要件124)。 */
const MACHINES: Array<{ name: string; remote: RemoteInfo | null; roots: RootGroup[] }> = [
	{ name: 'This Mac', remote: null, roots: [group(PV, 'product-vellis', [TMUX], true), group(CAD, 'product-ai-cad', [], true)] },
	{ name: 'mac-mini', remote: remote({ kind: 'ok' }, NOW - 5_000), roots: [group(RF, 'render-farm', [REMOTE_ROW], false)] },
	{ name: 'studio', remote: remote({ kind: 'connecting' }), roots: [] },
	{ name: 'build-box', remote: remote({ kind: 'cant_connect', reason: 'ssh: connect to host build-box port 22: Operation timed out' }, NOW - 120_000, true), roots: [] },
	{ name: 'gpu-1', remote: remote({ kind: 'cant_read', reason: 'tmux: command not found' }), roots: [] },
	{ name: 'me@box:2222', remote: remote({ kind: 'windows_only' }), roots: [group(BOX, 'site', [], true)] },
];

function snapshot(): AgentsSnapshot {
	return {
		machines: MACHINES.map((m) => machine(m.name, m.roots, m.remote)),
		waiting_count: 0,
		usage: { connected: false, five_hour: null, seven_day: null, by_session: {} },
		failure: null,
		stale: false,
		updated_at_ms: NOW - 3_000,
		generated_at_ms: NOW,
	};
}

function memoryStorage() {
	const data = new Map<string, string>();
	return {
		data,
		getItem: vi.fn((key: string) => data.get(key) ?? null),
		setItem: vi.fn((key: string, value: string) => void data.set(key, value)),
	};
}

function renderView(over: Record<string, unknown> = {}) {
	const handlers = {
		onNewWindow: vi.fn(),
		onShowRootWindow: vi.fn(),
		onFocusSession: vi.fn(),
		onMarkRead: vi.fn(),
		onOpenRoot: vi.fn(),
		onToggleAlwaysOnTop: vi.fn(),
	};
	const storage = memoryStorage();
	render(AgentsWindowView, { props: { snapshot: snapshot(), alwaysOnTop: false, nowMs: NOW, storage, ...handlers, ...over } as never });
	return { ...handlers, storage };
}

const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const bare = (s: string) => s.replace(/\s+/g, '');
const machineEl = (name: string) => {
	const el = screen.getAllByTestId('agents-machine').find((m) => m.getAttribute('data-machine') === name);
	expect(el, `machine ${name}`).toBeDefined();
	return el!;
};
const nameOf = (name: string) => within(machineEl(name)).getByTestId('agents-machine-name');
const headingOf = (name: string) => {
	const heading = nameOf(name).parentElement!;
	expect(heading.classList.contains('agents-machine-heading'), `${name}: the name sits in .agents-machine-heading`).toBe(true);
	return heading;
};
const newButtonsOf = (name: string) => [...machineEl(name).querySelectorAll<HTMLButtonElement>('[data-testid="agents-machine-new-window"]')];
const machineMenu = () => document.querySelector<HTMLElement>('[data-testid="agents-machine-menu"]');
const machineMenuItems = () => [...(machineMenu()?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
const rootSection = (machineName: string, title: string) => {
	const s = within(machineEl(machineName))
		.getAllByTestId('agents-root')
		.find((el) => text(el.querySelector('[data-testid="agents-root-title"]')) === title);
	expect(s, `${machineName} / ${title}`).toBeDefined();
	return s!;
};
const rootHeading = (s: HTMLElement) => s.querySelector<HTMLButtonElement>('[data-testid="agents-root-heading"]')!;
const expandedStates = () => [...document.querySelectorAll('[data-testid="agents-root-heading"]')].map((h) => h.getAttribute('aria-expanded'));

async function settled() {
	for (let i = 0; i < 4; i++) {
		await tick();
		await Promise.resolve();
	}
}

/** 要素の名前と属性(並べ替え)の並び。sprite と直接書いた svg の形を比べる。 */
function shapeOf(nodes: Iterable<Element>): string[] {
	return [...nodes].map((el) => {
		const attrs = [...el.attributes].map((a) => `${a.name}=${a.value}`).sort();
		return `${el.tagName.toLowerCase()}[${attrs.join(' ')}]`;
	});
}
function windowSymbolShape(): string[] {
	const doc = new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg">${WINDOW_SYMBOL}</svg>`, 'image/svg+xml');
	return shapeOf(doc.documentElement.children);
}

beforeEach(() => {
	expect(WINDOW_SYMBOL, 'src/routes/+page.svelte has the window symbol').toBeTruthy();
});

afterEach(() => {
	cleanup();
});

// ---------------------------------------------------------------------------
// AC-125-1 — ボタン(契約1 の 1・3・4)
// ---------------------------------------------------------------------------

describe('AC-125-1 (契約1 の 1・3・4): the New Window button on every machine’s heading', () => {
	it('every machine (This Mac, ok, Connecting…, Can’t connect, Can’t read sessions, a host not in Machines) has exactly one, inside its heading', () => {
		renderView();
		for (const { name } of MACHINES) {
			const buttons = newButtonsOf(name);
			expect(buttons, name).toHaveLength(1);
			expect(headingOf(name).contains(buttons[0]!), `${name}: the button sits in the machine’s heading`).toBe(true);
		}
		expect(document.querySelectorAll('[data-testid="agents-machine-new-window"]')).toHaveLength(MACHINES.length);
	});

	it('is a button named New Window (New Window on <host> for a remote one), hovering New Window, with no words', () => {
		const snap = snapshot();
		renderView();
		for (const m of snap.machines) {
			const button = newButtonsOf(m.name)[0]!;
			expect(button.tagName, m.name).toBe('BUTTON');
			expect(button.getAttribute('type'), m.name).toBe('button');
			expect(button.getAttribute('aria-label'), m.name).toBe(newWindowLabel(m));
			expect(button.getAttribute('aria-label'), m.name).toBe(m.remote ? `New Window on ${m.name}` : 'New Window');
			expect(button.getAttribute('title'), m.name).toBe(NEW_WINDOW_LABEL);
			expect(button.getAttribute('title'), m.name).toBe('New Window');
			expect(text(button), `${m.name}: the icon only`).toBe('');
		}
	});

	it('can be pressed in every state: no disabled, no aria-disabled (契約1 の 3)', () => {
		renderView();
		for (const { name } of MACHINES) {
			const button = newButtonsOf(name)[0]!;
			expect(button.disabled, name).toBe(false);
			expect(button.hasAttribute('disabled'), name).toBe(false);
			expect(button.getAttribute('aria-disabled'), name).not.toBe('true');
		}
	});

	it('comes to the right of the name, the ssh mark and the note (after them in the heading)', () => {
		renderView();
		for (const { name } of MACHINES) {
			const button = newButtonsOf(name)[0]!;
			const machine = machineEl(name);
			for (const id of ['agents-machine-name', 'agents-machine-ssh', 'agents-machine-note']) {
				const el = machine.querySelector(`[data-testid="${id}"]`);
				if (!el) continue;
				expect(el.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING, `${name}: after ${id}`).toBeTruthy();
				expect(el.contains(button), `${name}: not inside ${id}`).toBe(false);
			}
			expect(button.closest('button'), `${name}: no button around it`).toBe(button);
		}
	});

	it('is drawn with the window icon (the sprite’s i-window, or the same shape in place)', () => {
		renderView();
		for (const { name } of MACHINES) {
			const svg = newButtonsOf(name)[0]!.querySelector('svg');
			expect(svg, `${name}: an icon`).not.toBeNull();
			const use = svg!.querySelector('use');
			if (use) {
				expect(use.getAttribute('href') ?? use.getAttribute('xlink:href'), name).toBe('#i-window');
			} else {
				expect(svg!.getAttribute('viewBox'), name).toBe('0 0 24 24');
				expect(shapeOf(svg!.children), `${name}: the same shape as the sprite window`).toEqual(windowSymbolShape());
			}
			// not the arrow of Show Window (要件124 → 要件125 (e))
			expect(svg!.innerHTML, name).not.toContain('M5 12h14M13 6l6 6-6 6');
		}
	});

	it('a press calls onNewWindow(machine) only — nothing folds, nothing is saved, no row is opened', async () => {
		const handlers = renderView();
		const before = expandedStates();
		for (const { name } of MACHINES) {
			handlers.onNewWindow.mockClear();
			await fireEvent.click(newButtonsOf(name)[0]!);
			await settled();
			expect(handlers.onNewWindow.mock.calls, name).toEqual([[name]]);
		}
		expect(expandedStates(), 'no root folded or opened').toEqual(before);
		expect(handlers.storage.setItem, 'nothing is saved').not.toHaveBeenCalled();
		for (const fn of [handlers.onShowRootWindow, handlers.onFocusSession, handlers.onMarkRead, handlers.onOpenRoot, handlers.onToggleAlwaysOnTop]) {
			expect(fn).not.toHaveBeenCalled();
		}
		expect(machineMenu(), 'a press opens no menu').toBeNull();
	});

	it('the items of the button come from machineHeadingActions', () => {
		const snap = snapshot();
		renderView();
		for (const m of snap.machines) {
			expect(newButtonsOf(m.name)).toHaveLength(machineHeadingActions(m).length);
			expect(machineHeadingActions(m).map((a) => a.action)).toEqual(['new-window']);
		}
	});
});

// ---------------------------------------------------------------------------
// AC-125-1 — 見出しの今の文字は変わらない(契約1・5 の 2)
// ---------------------------------------------------------------------------

describe('AC-125-1 / 契約5 の 2: the heading’s words do not change', () => {
	it('the name, the ssh mark and the note are as before, and the heading says nothing more', () => {
		const snap = snapshot();
		renderView();
		for (const m of snap.machines) {
			const machine = machineEl(m.name);
			expect(text(nameOf(m.name)), m.name).toBe(m.name);
			const ssh = within(machine).queryByTestId('agents-machine-ssh');
			const note = within(machine).queryByTestId('agents-machine-note');
			const expectedNote = machineNote(m.remote);
			if (m.remote) expect(text(ssh), m.name).toBe(SSH_BADGE);
			else expect(ssh, m.name).toBeNull();
			if (expectedNote) expect(text(note), m.name).toBe(`(${expectedNote})`);
			else expect(note, m.name).toBeNull();
			const expected = [m.name, m.remote ? SSH_BADGE : '', expectedNote ? `(${expectedNote})` : ''].join('');
			expect(bare(text(headingOf(m.name))), `${m.name}: the heading’s words are the name, the mark and the note only`).toBe(bare(expected));
		}
		// the notes of the three failing / waiting states, word for word
		expect(text(within(machineEl('studio')).getByTestId('agents-machine-note'))).toBe('(Connecting…)');
		expect(text(within(machineEl('build-box')).getByTestId('agents-machine-note'))).toMatch(/^\(Can't connect · as of .+\)$/);
		expect(text(within(machineEl('gpu-1')).getByTestId('agents-machine-note'))).toBe("(Can't read sessions)");
	});

	it('a press on the heading outside the button does nothing (no call, no menu, no fold)', async () => {
		const handlers = renderView();
		const before = expandedStates();
		for (const { name } of MACHINES) {
			await fireEvent.click(nameOf(name));
			await fireEvent.click(headingOf(name));
			const note = within(machineEl(name)).queryByTestId('agents-machine-note');
			if (note) await fireEvent.click(note);
		}
		await settled();
		expect(handlers.onNewWindow).not.toHaveBeenCalled();
		expect(machineMenu()).toBeNull();
		expect(expandedStates()).toEqual(before);
		expect(handlers.storage.setItem).not.toHaveBeenCalled();
	});
});

// ---------------------------------------------------------------------------
// AC-125-1 — 右クリックのメニュー(契約1 の 2)
// ---------------------------------------------------------------------------

describe('AC-125-1 (契約1 の 2): New Window in the machine heading’s right-click menu', () => {
	it('This Mac: a menu with the items of machineHeadingActions; choosing New Window calls onNewWindow and closes it', async () => {
		const handlers = renderView();
		const notPrevented = await fireEvent.contextMenu(headingOf('This Mac'), { clientX: 40, clientY: 30 });
		expect(notPrevented, 'the system menu does not open').toBe(false);
		await waitFor(() => expect(machineMenu()).not.toBeNull());
		expect(machineMenu()!.getAttribute('role')).toBe('menu');
		expect(machineMenuItems().map((el) => text(el))).toEqual(machineHeadingActions(snapshot().machines[0]!).map((a) => a.label));
		expect(machineMenuItems().map((el) => text(el))).toEqual(['New Window']);
		expect(handlers.onNewWindow, 'opening the menu calls nothing').not.toHaveBeenCalled();
		await fireEvent.click(machineMenuItems()[0]!);
		await settled();
		expect(handlers.onNewWindow.mock.calls).toEqual([['This Mac']]);
		expect(machineMenu(), 'closed after choosing').toBeNull();
	});

	it('every machine, in every state, gets the same menu with its own name (a right-click on the name, the mark or the note too)', async () => {
		const handlers = renderView();
		for (const { name } of MACHINES) {
			const machine = machineEl(name);
			const targets = [headingOf(name), nameOf(name), within(machine).queryByTestId('agents-machine-ssh'), within(machine).queryByTestId('agents-machine-note')].filter(
				(el): el is HTMLElement => el !== null,
			);
			for (const target of targets) {
				handlers.onNewWindow.mockClear();
				await fireEvent.contextMenu(target);
				await waitFor(() => expect(machineMenu(), `${name}: ${target.className}`).not.toBeNull());
				const items = machineMenuItems();
				expect(items.map((el) => text(el)), name).toEqual(['New Window']);
				await fireEvent.click(items[0]!);
				await settled();
				expect(handlers.onNewWindow.mock.calls, `${name}: ${target.className}`).toEqual([[name]]);
				expect(machineMenu()).toBeNull();
			}
		}
		for (const fn of [handlers.onShowRootWindow, handlers.onFocusSession, handlers.onMarkRead, handlers.onOpenRoot]) expect(fn).not.toHaveBeenCalled();
	});

	it('Escape closes it without a call', async () => {
		const handlers = renderView();
		await fireEvent.contextMenu(headingOf('mac-mini'));
		await waitFor(() => expect(machineMenu()).not.toBeNull());
		await fireEvent.keyDown(window, { key: 'Escape' });
		await settled();
		expect(machineMenu()).toBeNull();
		expect(handlers.onNewWindow).not.toHaveBeenCalled();
	});

	it('a press outside the menu closes it without a call', async () => {
		const handlers = renderView();
		await fireEvent.contextMenu(headingOf('studio'));
		await waitFor(() => expect(machineMenu()).not.toBeNull());
		await fireEvent.pointerDown(document.body);
		await settled();
		expect(machineMenu()).toBeNull();
		expect(handlers.onNewWindow).not.toHaveBeenCalled();
	});

	it('one menu at a time: the machine’s menu and a root heading’s menu (要件124) do not stay open together', async () => {
		const handlers = renderView();
		const cad = rootSection('This Mac', 'product-ai-cad (0)');
		await fireEvent.contextMenu(rootHeading(cad));
		await waitFor(() => expect(document.querySelector('[data-testid="agents-root-menu"]')).not.toBeNull());
		expect(machineMenu(), 'a root heading’s right-click is not the machine’s').toBeNull();

		await fireEvent.contextMenu(headingOf('This Mac'));
		await waitFor(() => expect(machineMenu()).not.toBeNull());
		expect(document.querySelector('[data-testid="agents-root-menu"]'), 'the root menu closed').toBeNull();

		await fireEvent.contextMenu(rootHeading(cad));
		await waitFor(() => expect(document.querySelector('[data-testid="agents-root-menu"]')).not.toBeNull());
		expect(machineMenu(), 'the machine menu closed').toBeNull();
		expect(handlers.onNewWindow).not.toHaveBeenCalled();
		expect(handlers.onShowRootWindow).not.toHaveBeenCalled();
	});

	it('the right-click on a root heading or a row still opens its own menu, not New Window', async () => {
		renderView();
		await fireEvent.contextMenu(rootHeading(rootSection('This Mac', 'product-ai-cad (0)')));
		await waitFor(() => expect(document.querySelector('[data-testid="agents-root-menu"]')).not.toBeNull());
		const rootItems = [...document.querySelectorAll('[data-testid="agents-root-menu"] [role="menuitem"]')].map((el) => text(el));
		expect(rootItems).toEqual(['Show Window']);
		await fireEvent.keyDown(window, { key: 'Escape' });
		await settled();
		await fireEvent.contextMenu(screen.getByTestId('agent-row-pid:4102'));
		await waitFor(() => expect(document.querySelector('[data-testid="agents-row-menu"]')).not.toBeNull());
		expect(machineMenu()).toBeNull();
		const rowItems = [...document.querySelectorAll('[data-testid="agents-row-menu"] [role="menuitem"]')].map((el) => text(el));
		expect(rowItems).not.toContain('New Window');
	});
});
