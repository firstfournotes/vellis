/**
 * 要件94 段階2b(root ごとの組・契約16)の受け入れテスト — 部品 `AgentsWindowView.svelte` の配線(AC-94-28。component プロジェクト・JSDOM)。
 * docs/requirements/req-94.md「段階2b: root ごとの組(契約16)」の「一覧の形」「見出し(t6)」「畳む(t7)」「行の場所の欄(t3)」。
 * 純関数は src/lib/agents/roots-screen.acceptance.test.ts(場所の欄の文字・roots の無いマシン)と ./collapsed-roots.acceptance.test.ts(畳んだ記録)。
 *
 * 判定するもの:
 * - マシンの下に root の組(`agents-root`)が `machine.roots` の順のまま並び(部品は並べ直さない)、見出しの文字は `rootHeading`
 *   (`product-vellis (3 · 2 waiting)` / `alpha-tools (1)` / `Other (2)`)。組の中の行も Rust の順のまま。場所の組
 *   (`agents-place`・`agents-place-heading`)は画面から無くなり、`In Vellis` / `Outside Vellis` の文字も無い
 * - 見出しにマウスを乗せると root のパス(`title` = `display_path`。Other は title なし)。同じ名前の root には `parent_hint` を
 *   別の要素(`agents-root-hint`)で添え、見出しの文字(`agents-root-title`)には入れない
 * - 見出し(`agents-root-heading`・button)を押すと、その root の行を畳む / 開く(`aria-expanded`)。畳んでも見出しの数と待ちの数は出る。
 *   ほかの root・ほかのマシンの同じパスの root は畳まれない。見出しを押しても onMarkRead / onFocusSession は呼ばない
 * - 畳んだ状態は `storage` の prop(Agents の窓の Web Storage)に `AGENTS_COLLAPSED_ROOTS_KEY` で書き、mount のときに読む(作り直しても畳まれたまま)。
 *   壊れた値は全部開いたまま。`storage` が無くても畳む / 開くは動く
 * - 行の場所の欄の先頭に場所の名前(`Vellis · product-vellis › Terminal`・`tmux · coo · ttys003`・`iTerm · ttys004`・`Claude app`・`Background`・
 *   `Other · ttys008`)。リモートの行も同じ(tty が無い → 場所の名前と tmux のセッション名だけ)。Copy の文の場所の行も同じ文字
 * - つながらないマシンの薄い行(`data-stale`)も、そのマシンの root の組の中に出る
 * - `roots` の無い MachineGroup(古い形)でも、行の root から組を作って描く
 *
 * ## 公開の形(implementer はこれに合わせる)
 * - props に `storage?: Pick<Storage, 'getItem' | 'setItem'> | null`(省略可。無ければ畳んだ状態は覚えない)。`routes/agents/+page.svelte` が
 *   窓の Web Storage を渡す(走査は roots-screen.acceptance.test.ts)
 * - DOM: `<section data-testid="agents-root">`(マシンの `agents-machine` の中)→ `<button data-testid="agents-root-heading" aria-expanded title=…>`
 *   の中に `<span data-testid="agents-root-title">{rootHeading}</span>` と、ある時だけ `<span data-testid="agents-root-hint">{parent_hint}</span>`。
 *   行(`agent-row-<key>`)は開いている組の section の中。畳んだ組の行は描かない
 *
 * ## 赤の源
 * 今の部品は場所の組を描き、`agents-root` も畳む見出しも無く、場所の欄に場所の名前が付かないので赤(描画自体は通る)。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';

import AgentsWindowView from './AgentsWindowView.svelte';
import { AGENTS_COLLAPSED_ROOTS_KEY } from '$lib/agents/collapsed-roots';
import type { AgentRow, AgentsSnapshot, MachineGroup, Origin, PlaceGroup, RemoteInfo, RootGroup, RowRoot } from '$lib/agents/snapshot';

const NOW = 1_796_600_000_000;
const DOT = '·';

const WAITING = { status: { kind: 'needs_permission' }, display: { symbol: '◆', label: 'Needs permission', detail: null } } as const;
const WORKING = { status: { kind: 'working' }, display: { symbol: '●', label: 'Working', detail: null } } as const;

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

function group(root: RowRoot | null, name: string, rows: AgentRow[], waiting: number, parent_hint: string | null = null): RootGroup {
	return { path: root?.path ?? null, display_path: root?.display_path ?? null, name, parent_hint, waiting, rows };
}

/** The place groups Rust still sends next to the roots (data only; the screen does not draw them). */
function placesOf(rows: AgentRow[]): PlaceGroup[] {
	return [{ kind: { kind: 'other' }, title: 'Other', waiting: 0, rows }];
}

function machine(name: string, roots: RootGroup[] | undefined, remote: RemoteInfo | null = null, places?: PlaceGroup[]): MachineGroup {
	const m: MachineGroup = { name, places: places ?? placesOf((roots ?? []).flatMap((g) => g.rows)), remote };
	if (roots !== undefined) m.roots = roots;
	return m;
}

function snapshotOf(machines: MachineGroup[]): AgentsSnapshot {
	return {
		machines,
		waiting_count: 0,
		usage: { connected: false, five_hour: null, seven_day: null, by_session: {} },
		failure: null,
		stale: false,
		updated_at_ms: NOW - 3_000,
		generated_at_ms: NOW,
	};
}

// This Mac: the roots of 契約16's picture, in the order Rust gave them (zeta before alpha on purpose: the screen must not sort).
const PV = rr('/Users/me/ffn/works/product-vellis', '~/ffn/works/product-vellis');
const ZETA = rr('/Users/me/zeta-notes', '~/zeta-notes');
const ALPHA = rr('/Users/me/alpha-tools', '~/alpha-tools');

const tmuxWaiting = row('pid:4102', { place: 'tmux', tty: 'ttys024', session: 'vellis-2' } as Origin, PV, { ...WAITING, name: 'fix-tests' });
const vellisWaiting = row('terminal:1', { place: 'vellis', session_id: 1, label: 'main', root_name: 'product-vellis', tab_title: 'Terminal' }, PV, {
	...WAITING,
	name: 'main',
});
const vellisWorking = row('terminal:2', { place: 'vellis', session_id: 2, label: 'main', root_name: 'product-vellis', tab_title: 'Build' }, PV, {
	...WORKING,
	name: 'build',
});
const itermRow = row('pid:630', { place: 'app', name: 'iTerm', tty: 'ttys004' }, ZETA);
const tmuxPlain = row('pid:4101', { place: 'tmux', tty: 'ttys005' }, ALPHA);
const claudeApp = row('pid:720', { place: 'app', name: 'Claude', tty: null }, null);
const bgRow = row('bg:nightly', { place: 'background', tty: null }, null, { pid: null });

function thisMacRoots(): RootGroup[] {
	return [
		group(PV, 'product-vellis', [tmuxWaiting, vellisWaiting, vellisWorking], 2),
		group(ZETA, 'zeta-notes', [itermRow], 0),
		group(ALPHA, 'alpha-tools', [tmuxPlain], 0),
		group(null, 'Other', [claudeApp, bgRow], 0),
	];
}

const thisMacSnapshot = () => snapshotOf([machine('This Mac', thisMacRoots())]);

/** A Map-backed stand-in for the window's Web Storage. */
function memoryStorage(initial: Record<string, string> = {}) {
	const map = new Map(Object.entries(initial));
	return {
		map,
		getItem: vi.fn((key: string) => (map.has(key) ? (map.get(key) as string) : null)),
		setItem: vi.fn((key: string, value: string) => {
			map.set(key, String(value));
		}),
	};
}

function renderView(snapshot: AgentsSnapshot, over: Record<string, unknown> = {}) {
	const onMarkRead = vi.fn();
	const onFocusSession = vi.fn();
	const utils = render(AgentsWindowView, {
		props: {
			snapshot,
			alwaysOnTop: false,
			nowMs: NOW,
			onToggleAlwaysOnTop: vi.fn(),
			onFocusSession,
			onMarkRead,
			sshHosts: null,
			onLoadSshHosts: vi.fn(),
			onSetRemoteHosts: vi.fn(),
			...over,
		} as never,
	});
	return { ...utils, onMarkRead, onFocusSession };
}

const text = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const machineSection = (name: string) => {
	const section = screen.getAllByTestId('agents-machine').find((s) => s.getAttribute('data-machine') === name);
	if (!section) throw new Error(`no machine section ${name}`);
	return section;
};
const rootSections = (machineName = 'This Mac') => Array.from(machineSection(machineName).querySelectorAll('[data-testid="agents-root"]'));
const headingOf = (section: Element) => section.querySelector('[data-testid="agents-root-heading"]') as HTMLElement;
const titleOf = (section: Element) => text(section.querySelector('[data-testid="agents-root-title"]'));
const rootTitles = (machineName = 'This Mac') => rootSections(machineName).map(titleOf);
const rowIds = (section: Element) => Array.from(section.querySelectorAll('[data-testid^="agent-row-"]')).map((e) => e.getAttribute('data-testid'));
const sectionTitled = (title: string, machineName = 'This Mac') => {
	const section = rootSections(machineName).find((s) => titleOf(s).startsWith(title));
	if (!section) throw new Error(`no root section ${title} under ${machineName}`);
	return section;
};
const placeOf = (key: string) => text(screen.getByTestId(`agent-place-${key}`));

function mockClipboard() {
	const writeText = vi.fn(async (_text: string) => {});
	Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
	return writeText;
}

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// 一覧の形・見出し
// ---------------------------------------------------------------------------

describe('AC-94-28: machine → root → rows', () => {
	it('root groups come in machine.roots order (not sorted again) with rootHeading; rows in the given order inside their group', () => {
		renderView(thisMacSnapshot());
		const sections = rootSections();
		expect(sections).toHaveLength(4);
		expect(rootTitles()).toEqual(['product-vellis (3 · 2 waiting)', 'zeta-notes (1)', 'alpha-tools (1)', 'Other (2)']);
		expect(rowIds(sections[0])).toEqual(['agent-row-pid:4102', 'agent-row-terminal:1', 'agent-row-terminal:2']);
		expect(rowIds(sections[1])).toEqual(['agent-row-pid:630']);
		expect(rowIds(sections[2])).toEqual(['agent-row-pid:4101']);
		expect(rowIds(sections[3])).toEqual(['agent-row-pid:720', 'agent-row-bg:nightly']);
		for (const section of sections) {
			const heading = headingOf(section);
			expect(heading.tagName, 'the heading is a button (keyboard)').toBe('BUTTON');
			expect(heading.getAttribute('aria-expanded')).toBe('true');
			expect(machineSection('This Mac').contains(section)).toBe(true);
		}
		expect(screen.queryByTestId('agents-empty')).toBeNull();
	});

	it('the place groups are gone from the screen: no place section, no place heading, no In Vellis / Outside Vellis', () => {
		renderView(thisMacSnapshot());
		expect(screen.queryAllByTestId('agents-place')).toHaveLength(0);
		expect(screen.queryAllByTestId('agents-place-heading')).toHaveLength(0);
		const whole = screen.getByTestId('agents-window-view').textContent ?? '';
		expect(whole).not.toContain('In Vellis');
		expect(whole).not.toContain('Outside Vellis');
		expect(whole).toContain('This Mac');
	});

	it('what a row does is unchanged: a Vellis row still opens its tab; another row is marked read', async () => {
		const { onFocusSession, onMarkRead } = renderView(thisMacSnapshot());
		await fireEvent.click(screen.getByTestId('agent-open-terminal:2'));
		expect(onFocusSession).toHaveBeenCalledWith(2);
		expect(screen.queryByTestId('agent-open-pid:4102')).toBeNull();
		await fireEvent.click(screen.getByTestId('agent-row-pid:4102'));
		expect(onMarkRead).toHaveBeenCalledWith('pid:4102');
	});

	it('hovering a heading shows the root path (Other has none); a shared name gets the parent folder in its own element, not in the heading text', () => {
		const main = rr('/Users/me/w/vellis', '~/w/vellis');
		const old = rr('/Users/me/old/vellis', '~/old/vellis');
		const notes = rr('/Users/me/notes', '~/notes');
		renderView(
			snapshotOf([
				machine('This Mac', [
					group(main, 'vellis', [row('pid:1', { place: 'tmux', tty: 'ttys001' }, main)], 0, '~/w'),
					group(notes, 'notes', [row('pid:2', { place: 'tmux', tty: 'ttys002' }, notes)], 0),
					group(old, 'vellis', [row('pid:3', { place: 'tmux', tty: 'ttys003' }, old)], 0, '~/old'),
					group(null, 'Other', [row('pid:4', { place: 'other', tty: null }, null)], 0),
				]),
			])
		);
		const sections = rootSections();
		expect(sections.map((s) => headingOf(s).getAttribute('title'))).toEqual(['~/w/vellis', '~/notes', '~/old/vellis', null]);
		expect(sections.map(titleOf)).toEqual(['vellis (1)', 'notes (1)', 'vellis (1)', 'Other (1)']);
		const hints = sections.map((s) => s.querySelector('[data-testid="agents-root-hint"]'));
		expect(text(hints[0])).toBe('~/w');
		expect(hints[1]).toBeNull();
		expect(text(hints[2])).toBe('~/old');
		expect(hints[3]).toBeNull();
		expect(headingOf(sections[0]).contains(hints[0])).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// 畳む・覚える
// ---------------------------------------------------------------------------

describe('AC-94-28: pressing a root heading folds and opens its rows', () => {
	it('folds: rows gone, aria-expanded false, the count and waiting stay; the other roots stay open; pressing again opens it', async () => {
		const { onMarkRead, onFocusSession } = renderView(thisMacSnapshot());
		await fireEvent.click(headingOf(sectionTitled('product-vellis')));
		const pv = sectionTitled('product-vellis');
		expect(headingOf(pv).getAttribute('aria-expanded')).toBe('false');
		expect(titleOf(pv)).toBe('product-vellis (3 · 2 waiting)');
		for (const key of ['pid:4102', 'terminal:1', 'terminal:2']) expect(screen.queryByTestId(`agent-row-${key}`), `${key} is folded`).toBeNull();
		expect(screen.getByTestId('agent-row-pid:630')).toBeTruthy();
		expect(screen.getByTestId('agent-row-pid:4101')).toBeTruthy();
		expect(headingOf(sectionTitled('zeta-notes')).getAttribute('aria-expanded')).toBe('true');
		expect(rootTitles()).toEqual(['product-vellis (3 · 2 waiting)', 'zeta-notes (1)', 'alpha-tools (1)', 'Other (2)']);
		expect(onMarkRead).not.toHaveBeenCalled();
		expect(onFocusSession).not.toHaveBeenCalled();

		await fireEvent.click(headingOf(sectionTitled('product-vellis')));
		expect(headingOf(sectionTitled('product-vellis')).getAttribute('aria-expanded')).toBe('true');
		expect(rowIds(sectionTitled('product-vellis'))).toEqual(['agent-row-pid:4102', 'agent-row-terminal:1', 'agent-row-terminal:2']);
	});

	it('Other folds too', async () => {
		renderView(thisMacSnapshot());
		await fireEvent.click(headingOf(sectionTitled('Other')));
		expect(headingOf(sectionTitled('Other')).getAttribute('aria-expanded')).toBe('false');
		expect(titleOf(sectionTitled('Other'))).toBe('Other (2)');
		expect(screen.queryByTestId('agent-row-pid:720')).toBeNull();
		expect(screen.queryByTestId('agent-row-bg:nightly')).toBeNull();
	});

	it('the same root path on two machines folds on one machine only', async () => {
		const app = rr('/srv/app', '/srv/app');
		renderView(
			snapshotOf([
				machine('This Mac', [group(app, 'app', [row('pid:1', { place: 'tmux', tty: 'ttys001' }, app)], 0)]),
				machine('mac-mini', [group(app, 'app', [row('remote:mac-mini:pid:1', { place: 'tmux', tty: null }, app)], 0)], {
					phase: { kind: 'ok' },
					stale: false,
					as_of_ms: NOW - 1_000,
				}),
			])
		);
		await fireEvent.click(headingOf(sectionTitled('app', 'mac-mini')));
		expect(headingOf(sectionTitled('app', 'mac-mini')).getAttribute('aria-expanded')).toBe('false');
		expect(screen.queryByTestId('agent-row-remote:mac-mini:pid:1')).toBeNull();
		expect(headingOf(sectionTitled('app', 'This Mac')).getAttribute('aria-expanded')).toBe('true');
		expect(screen.getByTestId('agent-row-pid:1')).toBeTruthy();
	});
});

describe('AC-94-28: the folded roots are saved and come back', () => {
	it('folding writes (machine, root path | null for Other) to the storage; a new mount reads it and the roots stay folded', async () => {
		const storage = memoryStorage();
		renderView(thisMacSnapshot(), { storage });
		await fireEvent.click(headingOf(sectionTitled('product-vellis')));
		await fireEvent.click(headingOf(sectionTitled('Other')));
		expect(storage.setItem).toHaveBeenCalled();
		expect(storage.setItem.mock.calls.every(([key]) => key === AGENTS_COLLAPSED_ROOTS_KEY)).toBe(true);
		expect(JSON.parse(storage.map.get(AGENTS_COLLAPSED_ROOTS_KEY) as string)).toEqual([
			['This Mac', '/Users/me/ffn/works/product-vellis'],
			['This Mac', null],
		]);

		cleanup();
		renderView(thisMacSnapshot(), { storage });
		expect(headingOf(sectionTitled('product-vellis')).getAttribute('aria-expanded')).toBe('false');
		expect(headingOf(sectionTitled('Other')).getAttribute('aria-expanded')).toBe('false');
		expect(headingOf(sectionTitled('zeta-notes')).getAttribute('aria-expanded')).toBe('true');
		expect(screen.queryByTestId('agent-row-terminal:1')).toBeNull();
		expect(screen.queryByTestId('agent-row-pid:720')).toBeNull();
		expect(screen.getByTestId('agent-row-pid:630')).toBeTruthy();
		expect(titleOf(sectionTitled('product-vellis'))).toBe('product-vellis (3 · 2 waiting)');

		await fireEvent.click(headingOf(sectionTitled('product-vellis')));
		expect(JSON.parse(storage.map.get(AGENTS_COLLAPSED_ROOTS_KEY) as string)).toEqual([['This Mac', null]]);
		expect(screen.getByTestId('agent-row-terminal:1')).toBeTruthy();
	});

	it('a record written before the mount is read at mount; it names the machine, so the same path elsewhere stays open', () => {
		const app = rr('/srv/app', '/srv/app');
		const storage = memoryStorage({ [AGENTS_COLLAPSED_ROOTS_KEY]: JSON.stringify([['mac-mini', '/srv/app']]) });
		renderView(
			snapshotOf([
				machine('This Mac', [group(app, 'app', [row('pid:1', { place: 'tmux', tty: 'ttys001' }, app)], 0)]),
				machine('mac-mini', [group(app, 'app', [row('remote:mac-mini:pid:1', { place: 'tmux', tty: null }, app)], 0)], {
					phase: { kind: 'ok' },
					stale: false,
					as_of_ms: NOW - 1_000,
				}),
			]),
			{ storage }
		);
		expect(storage.getItem).toHaveBeenCalledWith(AGENTS_COLLAPSED_ROOTS_KEY);
		expect(headingOf(sectionTitled('app', 'mac-mini')).getAttribute('aria-expanded')).toBe('false');
		expect(screen.queryByTestId('agent-row-remote:mac-mini:pid:1')).toBeNull();
		expect(headingOf(sectionTitled('app', 'This Mac')).getAttribute('aria-expanded')).toBe('true');
		expect(screen.getByTestId('agent-row-pid:1')).toBeTruthy();
	});

	it('a broken record: everything open, nothing thrown', () => {
		const storage = memoryStorage({ [AGENTS_COLLAPSED_ROOTS_KEY]: '{not json' });
		renderView(thisMacSnapshot(), { storage });
		expect(rootSections().map((s) => headingOf(s).getAttribute('aria-expanded'))).toEqual(['true', 'true', 'true', 'true']);
		expect(screen.getByTestId('agent-row-terminal:1')).toBeTruthy();
	});
});

// ---------------------------------------------------------------------------
// 行の場所の欄・Copy
// ---------------------------------------------------------------------------

describe('AC-94-28: the place column starts with the place name', () => {
	const remoteRoot = rr('/home/me/projects/render-farm', '~/projects/render-farm');
	const remoteSnapshot = () =>
		snapshotOf([
			machine('This Mac', [
				group(
					PV,
					'product-vellis',
					[
						vellisWaiting,
						row('pid:4103', { place: 'tmux', tty: 'ttys003', session: 'coo' } as Origin, PV),
						tmuxPlain,
						itermRow,
						claudeApp,
						bgRow,
						row('pid:700', { place: 'other', tty: 'ttys008' }, PV),
					],
					1
				),
			]),
			machine(
				'mac-mini',
				[
					group(
						remoteRoot,
						'render-farm',
						[
							row('remote:mac-mini:pid:6600', { place: 'tmux', tty: null, session: 'coo' } as Origin, remoteRoot),
							row('remote:mac-mini:pid:6601', { place: 'tmux', tty: null }, remoteRoot),
							row('remote:mac-mini:bg:nightly', { place: 'background', tty: null }, remoteRoot, { pid: null }),
							row('remote:mac-mini:pid:6602', { place: 'other', tty: null }, remoteRoot),
						],
						0
					),
				],
				{ phase: { kind: 'ok' }, stale: false, as_of_ms: NOW - 5_000 }
			),
		]);

	it('This Mac: Vellis · root › tab, tmux · session · tty, tmux · tty, iTerm · tty, Claude app, Background, Other · tty', () => {
		renderView(remoteSnapshot());
		expect(placeOf('terminal:1')).toBe(`Vellis ${DOT} product-vellis › Terminal`);
		expect(placeOf('pid:4103')).toBe(`tmux ${DOT} coo ${DOT} ttys003`);
		expect(placeOf('pid:4101')).toBe(`tmux ${DOT} ttys005`);
		expect(placeOf('pid:630')).toBe(`iTerm ${DOT} ttys004`);
		expect(placeOf('pid:720')).toBe('Claude app');
		expect(placeOf('bg:nightly')).toBe('Background');
		expect(placeOf('pid:700')).toBe(`Other ${DOT} ttys008`);
	});

	it('a remote row (no tty): the place name, and the tmux session when known', () => {
		renderView(remoteSnapshot());
		expect(placeOf('remote:mac-mini:pid:6600')).toBe(`tmux ${DOT} coo`);
		expect(placeOf('remote:mac-mini:pid:6601')).toBe('tmux');
		expect(placeOf('remote:mac-mini:bg:nightly')).toBe('Background');
		expect(placeOf('remote:mac-mini:pid:6602')).toBe('Other');
	});

	it('Copy holds the cwd and the same place text as the column', async () => {
		const writeText = mockClipboard();
		renderView(remoteSnapshot());
		await fireEvent.click(screen.getByTestId('agent-row-pid:4103'));
		await fireEvent.click(screen.getByTestId('agent-copy-pid:4103'));
		await fireEvent.click(screen.getByTestId('agent-row-remote:mac-mini:pid:6600'));
		await fireEvent.click(screen.getByTestId('agent-copy-remote:mac-mini:pid:6600'));
		await fireEvent.click(screen.getByTestId('agent-row-pid:720'));
		await fireEvent.click(screen.getByTestId('agent-copy-pid:720'));
		expect(writeText).toHaveBeenCalledTimes(3);
		const lines = writeText.mock.calls.map(([copied]) => copied.split('\n'));
		expect(lines[0]).toContain('~/ffn/works/product-vellis');
		expect(lines[0]).toContain(`tmux ${DOT} coo ${DOT} ttys003`);
		expect(lines[1]).toContain('~/projects/render-farm');
		expect(lines[1]).toContain(`tmux ${DOT} coo`);
		expect(lines[2]).toContain('Claude app');
	});
});

// ---------------------------------------------------------------------------
// つながらないマシンの薄い行
// ---------------------------------------------------------------------------

describe('AC-94-28: the faded rows of a machine that cannot connect sit in its root groups', () => {
	it('build-server (stale): its root heading and its rows, faded; mac-mini (fresh) rows are not faded; a faded root folds too', async () => {
		const ci = rr('/home/ci/src/ci-fix', '~/src/ci-fix');
		const farm = rr('/home/me/projects/render-farm', '~/projects/render-farm');
		renderView(
			snapshotOf([
				machine('This Mac', []),
				machine('mac-mini', [group(farm, 'render-farm', [row('remote:mac-mini:pid:3', { place: 'tmux', tty: null }, farm, { ...WAITING })], 1)], {
					phase: { kind: 'ok' },
					stale: false,
					as_of_ms: NOW - 5_000,
				}),
				machine(
					'build-server',
					[
						group(ci, 'ci-fix', [row('remote:build-server:pid:7', { place: 'tmux', tty: null }, ci, { ...WORKING })], 0),
						group(null, 'Other', [row('remote:build-server:pid:8', { place: 'other', tty: null }, null)], 0),
					],
					{ phase: { kind: 'cant_connect', reason: 'Connection timed out.' }, stale: true, as_of_ms: NOW - 25 * 60_000 }
				),
			])
		);
		expect(rootTitles('mac-mini')).toEqual(['render-farm (1 · 1 waiting)']);
		expect(rootTitles('build-server')).toEqual(['ci-fix (1)', 'Other (1)']);
		const ciSection = sectionTitled('ci-fix', 'build-server');
		const stale = screen.getByTestId('agent-row-remote:build-server:pid:7');
		expect(ciSection.contains(stale)).toBe(true);
		expect(stale.getAttribute('data-stale')).toBe('true');
		expect(screen.getByTestId('agent-row-remote:build-server:pid:8').getAttribute('data-stale')).toBe('true');
		expect(screen.getByTestId('agent-row-remote:mac-mini:pid:3').getAttribute('data-stale')).toBeNull();

		await fireEvent.click(headingOf(ciSection));
		expect(headingOf(sectionTitled('ci-fix', 'build-server')).getAttribute('aria-expanded')).toBe('false');
		expect(screen.queryByTestId('agent-row-remote:build-server:pid:7')).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// roots の無い MachineGroup
// ---------------------------------------------------------------------------

describe('AC-94-28: a machine without roots (the older shape) is drawn by the rows\' roots', () => {
	it('groups the place rows by their root: waiting first, then by name, Other last', () => {
		const notes = rr('/Users/me/notes', '~/notes');
		const work = rr('/Users/me/work', '~/work');
		const places: PlaceGroup[] = [
			{ kind: { kind: 'vellis' }, title: 'Vellis', waiting: 0, rows: [row('terminal:5', { place: 'vellis', session_id: 5, label: 'main', root_name: 'notes', tab_title: 'Terminal' }, notes)] },
			{
				kind: { kind: 'tmux' },
				title: 'tmux',
				waiting: 1,
				rows: [row('pid:11', { place: 'tmux', tty: 'ttys011' }, work, { ...WAITING }), row('pid:12', { place: 'tmux', tty: 'ttys012' }, null)],
			},
		];
		renderView(snapshotOf([machine('This Mac', undefined, null, places)]));
		expect(rootTitles()).toEqual(['work (1 · 1 waiting)', 'notes (1)', 'Other (1)']);
		expect(rowIds(sectionTitled('work'))).toEqual(['agent-row-pid:11']);
		expect(rowIds(sectionTitled('notes'))).toEqual(['agent-row-terminal:5']);
		expect(rowIds(sectionTitled('Other'))).toEqual(['agent-row-pid:12']);
		expect(headingOf(sectionTitled('work')).getAttribute('title')).toBe('~/work');
	});
});
