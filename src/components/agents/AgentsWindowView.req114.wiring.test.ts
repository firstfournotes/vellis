/**
 * 要件114(Agents の窓で root の組を畳んだとき、root の見出しの横に、組の中のセッションをまとめた状態を出す)の受け入れテスト —
 * 部品 `AgentsWindowView.svelte` の配線(component プロジェクト・JSDOM)。
 * 正本= docs/requirements/req-114.md の契約1〜5 と AC-114-1〜AC-114-5。決め方の純関数は
 * src/lib/agents/root-summary.req114.acceptance.test.ts、実機は tests/e2e/specs/req114-root-summary-gate.e2e.ts。
 *
 * 判定するもの:
 * - AC-114-2(契約1・5): 開いている root の見出しには、まとめた状態(`agents-root-status`)が無い。見出しを押して畳むと、新しい一覧を待たずに出る。
 *   もう一度押して開くと消える。保存された記録で畳んだまま描いた root には、最初から出ている。まとめた状態を押しても見出しを押したのと同じ
 * - AC-114-1(契約2): 畳んだ root に、契約2 の順で決めた状態が 1 つ出る(待ちあり → 並びの先頭の待ちの行・working あり → Working・
 *   error と done → Error・done と idle → Done・全部 idle → Idle・idle と unknown → Idle・全部 unknown → 出ない)。Other の組・リモートの
 *   マシンの組・`roots` の無いマシン(古い形)の組も同じ
 * - AC-114-3(契約3): 文字は代表の行の `display` の `<記号> <語>`(詳細は出さない)。色は行の状態と同じ= 文字を持つ要素の `style` の
 *   `color` が `var(<statusColorToken(status)>)`(行の状態の文字の記号と語と同じ値)
 * - AC-114-4(契約4): `agents-root-title` の文字は、開いていても畳んでいても `rootHeading(group)` のまま。まとめた状態は題の外(題の直後の
 *   別の要素・見出しの button の中)。見出しの `title`(root のパス)と親のフォルダの添え(`agents-root-hint`)も今のまま
 * - AC-114-5(契約5): 畳んだまま、新しい一覧(snapshot の差し替え)で行の状態が変わると、まとめた状態も変わる(出ない → 出る・出る → 出ない も)
 * - 契約6(見張り): 畳む・開くで root の並びも行の並びも変わらない。畳んだ記録(Web Storage の `collapsed-roots`)の形も書く鍵も今のまま
 * - 契約3 の幅(CSS の決まり。部品の `<style>` と要素の `style` を解いて見る):
 *   - まとめた状態は見出しの帯(flex)の子で、縮まない(`flex-shrink: 0`)・折り返さない(`white-space: nowrap`)・幅の上限を持たない
 *   - 数の表示(`(n · k waiting)` を持つ要素)は縮む(`flex-shrink` > 0・内容より狭くなれる・はみ出しを切る・折り返さない)。
 *     root の名前を持つ要素は、縮まない(`flex-shrink: 0`)か、数の表示の 1/100 以下の割合でしか縮まない(= 数の表示が先に詰まる)
 *   - 帯より長い root の名前は切られる(名前の要素が縮んで切れるか、題の要素が切る)。まとめた状態の上に重ならない
 *
 * ## 公開の形(implementer はこれに合わせる)
 * - 決め方: `rootSummary(group)`(`$lib/agents/snapshot`)。色: `statusColorToken(status)`(`$lib/agents/status-color`)
 * - DOM: 畳んだ root(`aria-expanded="false"`)で、まとめた状態があるときだけ、`button[data-testid="agents-root-heading"]` の直下、
 *   `[data-testid="agents-root-title"]` の直後に `<… data-testid="agents-root-status">` を 1 つ描く。文字(空白を詰めたもの)は
 *   `<display.symbol> <display.label>`。文字を持つ要素(その要素自身か、その中の要素)の `style` に `color: var(<トークン>)`
 *   (行の `statusBody` の記号と語と同じ書き方)。開いている root・まとめた状態が無い root(全部 unknown・行が 0)には要素を描かない
 * - `agents-root-title` の中は今のまま: root の名前だけを持つ要素と、数の表示だけを持つ要素(今の `agents-root-name`・`agents-root-count`)
 * - CSS(部品の `<style>`。新しい design token は足さない= Issue #979 の見張り): 上の「契約3 の幅」のとおり。数と名前が別々に縮むよう、
 *   題の要素を flex の箱(`display: flex` / `inline-flex`。自分も `min-width: 0` で縮める)にするか、`display: contents` にする
 *
 * ## 赤の源(実装の前)
 * 部品が `agents-root-status` を描かないので、畳んだときに出ることを見る判定が赤。CSS の判定は要素が無いので赤。
 * 「開いている root には無い」「題の文字は今のまま」の判定は最初から緑(変えないことの見張り)。
 *
 * ## 判断の記録(test-writer 2026-12-13)
 * - 見出しに出すのは記号と語だけ(詳細 ` · <detail>` は出さない。契約3 の「記号・語」。幅も取らない)
 * - 色の判定は、行と同じ書き方(要素の `style` の `color: var(<トークン>)`)で見る(jsdom は部品の `<style>` を当てないので、class での色分けは見えない。
 *   行の状態の文字と同じ値であることを、同じ読み方で比べる)
 * - 幅は jsdom では測れないので、CSS の決まりで見る(実際の幅は実機のゲート `req114` の W で測る)。「数の表示が先に詰まる」は、flex の縮む割合で
 *   機械判定できる形にした(名前が縮まない、または数の表示が名前の 100 倍以上の割合で縮む)
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';

import AgentsWindowView from './AgentsWindowView.svelte';
import { AGENTS_COLLAPSED_ROOTS_KEY } from '$lib/agents/collapsed-roots';
import {
	rootHeading,
	type AgentRow,
	type AgentsSnapshot,
	type MachineGroup,
	type PlaceGroup,
	type RemoteInfo,
	type RootGroup,
	type RowRoot,
	type RowStatus,
	type StatusDisplay,
} from '$lib/agents/snapshot';
import { statusColorToken } from '$lib/agents/status-color';

const NOW = 1_797_100_000_000;
const VIEW_FILE = resolve(__dirname, 'AgentsWindowView.svelte');
const THIS_MAC = 'This Mac';
const REMOTE = 'mac-mini';

interface State {
	status: RowStatus;
	display: StatusDisplay;
}

/** The states as Rust sends them (`status`) with Rust's `display()` of each. */
const ST = {
	permission: { status: { kind: 'needs_permission' }, display: { symbol: '◆', label: 'Needs permission', detail: null } },
	answer: { status: { kind: 'needs_answer' }, display: { symbol: '◆', label: 'Needs an answer', detail: null } },
	signIn: { status: { kind: 'sign_in_required' }, display: { symbol: '◆', label: 'Sign-in required', detail: null } },
	you: { status: { kind: 'needs_you', detail: 'sandbox request' }, display: { symbol: '◆', label: 'Needs you', detail: 'sandbox request' } },
	working: { status: { kind: 'working', detail: 40 }, display: { symbol: '●', label: 'Working', detail: '40%' } },
	done: { status: { kind: 'done' }, display: { symbol: '✓', label: 'Done', detail: null } },
	error: { status: { kind: 'error', detail: 'build failed' }, display: { symbol: '✕', label: 'Error', detail: 'build failed' } },
	idle: { status: { kind: 'idle' }, display: { symbol: '○', label: 'Idle', detail: null } },
	unknown: { status: { kind: 'unknown', detail: 'zzz' }, display: { symbol: '?', label: 'Unknown', detail: 'zzz' } },
} satisfies Record<string, State>;

/** 契約3: the colour token of each state (the expected values of Issue #986; not read from the implementation). */
const TOKEN_OF: Readonly<Record<string, string>> = {
	needs_permission: '--color-warning-text',
	needs_answer: '--color-warning-text',
	sign_in_required: '--color-warning-text',
	needs_you: '--color-warning-text',
	working: '--color-success-text',
	done: '--color-accent-text',
	error: '--color-danger-text',
	idle: '--color-text-secondary',
	unknown: '--color-text-secondary',
};

const WAITING_KINDS = ['needs_permission', 'needs_answer', 'sign_in_required', 'needs_you'];

/** What the folded heading shows of a state: the symbol and the words, no detail. */
const head = (d: StatusDisplay) => `${d.symbol} ${d.label}`;
/** What a row shows of a state (unchanged): `◆ Needs you · sandbox request`. */
const full = (d: StatusDisplay) => `${head(d)}${d.detail ? ` · ${d.detail}` : ''}`;

// ---------------------------------------------------------------------------
// the snapshot
// ---------------------------------------------------------------------------

const rr = (path: string, display_path: string): RowRoot => ({ path, display_path });

function row(key: string, root: RowRoot | null, state: State, over: Partial<AgentRow> = {}): AgentRow {
	return {
		key,
		kind: 'claude',
		origin: { place: 'tmux', tty: null },
		status: state.status,
		display: state.display,
		name: key.split(':').pop() ?? key,
		cwd: root ? root.display_path : null,
		session_id: null,
		pid: null,
		started_at_ms: NOW - 900_000,
		changed_at_ms: NOW - 60_000,
		msg: null,
		children: [],
		active_children: 0,
		usage: null,
		root,
		...over,
	};
}

/** A root group of rows in the given states, in the given order; the waiting count as Rust counts it (the rows of rank 0). */
function group(root: RowRoot | null, name: string, keyBase: string, states: readonly State[], parent_hint: string | null = null): RootGroup {
	const rows = states.map((s, i) => row(`${keyBase}${i + 1}`, root, s));
	return {
		path: root?.path ?? null,
		display_path: root?.display_path ?? null,
		name,
		parent_hint,
		waiting: rows.filter((r) => WAITING_KINDS.includes(r.status.kind)).length,
		rows,
	};
}

function machine(name: string, roots: RootGroup[] | undefined, remote: RemoteInfo | null = null, places?: PlaceGroup[]): MachineGroup {
	const m: MachineGroup = {
		name,
		places: places ?? [{ kind: { kind: 'tmux' }, title: 'tmux', waiting: 0, rows: (roots ?? []).flatMap((g) => g.rows) }],
		remote,
	};
	if (roots !== undefined) m.roots = roots;
	return m;
}

function snapshotOf(machines: MachineGroup[]): AgentsSnapshot {
	return {
		machines,
		waiting_count: machines.flatMap((m) => m.roots ?? []).reduce((n, g) => n + g.waiting, 0),
		usage: { connected: false, five_hour: null, seven_day: null, by_session: {} },
		failure: null,
		stale: false,
		updated_at_ms: NOW - 3_000,
		generated_at_ms: NOW,
	};
}

const WAIT = rr('/Users/me/w/wait-root', '~/w/wait-root');
const WORK = rr('/srv/work-root', '/srv/work-root');
const ERROR = rr('/Users/me/w/error-root', '~/w/error-root');
const DONE = rr('/Users/me/w/done-root', '~/w/done-root');
const IDLE = rr('/Users/me/w/idle-root', '~/w/idle-root');
const MIXED = rr('/Users/me/w/mixed-idle', '~/w/mixed-idle');
const UNKNOWN = rr('/Users/me/w/unknown-root', '~/w/unknown-root');

/** The rows of each root of This Mac (契約2's cases); `over` replaces the rows of a root by name. */
function thisMacRoots(over: Record<string, readonly State[]> = {}): RootGroup[] {
	const of = (name: string, states: readonly State[]) => over[name] ?? states;
	return [
		group(WAIT, 'wait-root', 'pid:10', of('wait-root', [ST.answer, ST.permission, ST.working, ST.idle]), '~/w'),
		group(DONE, 'done-root', 'pid:40', of('done-root', [ST.done, ST.idle, ST.unknown])),
		// done before error on purpose: both are rank 2, and Error is shown whichever comes first
		group(ERROR, 'error-root', 'pid:30', of('error-root', [ST.done, ST.error, ST.idle])),
		group(IDLE, 'idle-root', 'pid:50', of('idle-root', [ST.idle, ST.idle])),
		group(MIXED, 'mixed-idle', 'pid:60', of('mixed-idle', [ST.idle, ST.unknown])),
		group(UNKNOWN, 'unknown-root', 'pid:70', of('unknown-root', [ST.unknown, ST.unknown])),
		group(WORK, 'work-root', 'pid:20', of('work-root', [ST.working, ST.error, ST.done, ST.idle])),
		group(null, 'Other', 'pid:80', of('Other', [ST.you])),
	];
}

/** This Mac, and a remote machine with a root of the same path as This Mac's work-root. */
function everything(over: Record<string, readonly State[]> = {}): AgentsSnapshot {
	return snapshotOf([
		machine(THIS_MAC, thisMacRoots(over)),
		machine(REMOTE, [group(WORK, 'work-root', `remote:${REMOTE}:pid:90`, [ST.done, ST.idle])], { phase: { kind: 'ok' }, stale: false, as_of_ms: NOW - 5_000 }),
	]);
}

/** [root, machine, the state the folded heading shows (null = nothing)] — 契約2. */
const CASES: [root: string, machineName: string, want: State | null][] = [
	['wait-root', THIS_MAC, ST.answer],
	['work-root', THIS_MAC, ST.working],
	['error-root', THIS_MAC, ST.error],
	['done-root', THIS_MAC, ST.done],
	['idle-root', THIS_MAC, ST.idle],
	['mixed-idle', THIS_MAC, ST.idle],
	['unknown-root', THIS_MAC, null],
	['Other', THIS_MAC, ST.you],
	['work-root', REMOTE, ST.done],
];

/** AC-114-4: the titles as they are today (`rootHeading`), written out. */
const TITLES: Readonly<Record<string, string>> = {
	'wait-root': 'wait-root (4 · 2 waiting)',
	'done-root': 'done-root (3)',
	'error-root': 'error-root (3)',
	'idle-root': 'idle-root (2)',
	'mixed-idle': 'mixed-idle (2)',
	'unknown-root': 'unknown-root (2)',
	'work-root': 'work-root (4)',
	Other: 'Other (1 · 1 waiting)',
};

// ---------------------------------------------------------------------------
// rendering and reading
// ---------------------------------------------------------------------------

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
	const props = {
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
	};
	const utils = render(AgentsWindowView, { props: props as never });
	return { ...utils, props, onMarkRead, onFocusSession };
}

const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const machineSection = (name: string) => {
	const section = screen.getAllByTestId('agents-machine').find((s) => s.getAttribute('data-machine') === name);
	if (!section) throw new Error(`no machine section ${name}`);
	return section;
};
const rootSections = (machineName = THIS_MAC) => Array.from(machineSection(machineName).querySelectorAll('[data-testid="agents-root"]'));
const headingOf = (section: Element) => section.querySelector('[data-testid="agents-root-heading"]') as HTMLElement;
const titleEl = (section: Element) => section.querySelector('[data-testid="agents-root-title"]') as HTMLElement;
const titleOf = (section: Element) => text(titleEl(section));
const statusEl = (section: Element) => section.querySelector('[data-testid="agents-root-status"]') as HTMLElement | null;
const allStatuses = () => screen.queryAllByTestId('agents-root-status');
const rowsIn = (section: Element) => Array.from(section.querySelectorAll('[data-testid^="agent-row-"]'));
const sectionNamed = (name: string, machineName = THIS_MAC) => {
	const section = rootSections(machineName).find((s) => titleOf(s).startsWith(`${name} (`));
	if (!section) throw new Error(`no root section ${name} under ${machineName}`);
	return section;
};
const expanded = (name: string, machineName = THIS_MAC) => headingOf(sectionNamed(name, machineName)).getAttribute('aria-expanded');
const press = (name: string, machineName = THIS_MAC) => fireEvent.click(headingOf(sectionNamed(name, machineName)));
const statusText = (name: string, machineName = THIS_MAC) => {
	const el = statusEl(sectionNamed(name, machineName));
	return el ? text(el) : null;
};

/** The `color` of an element's `style` attribute, without white space (`var(--color-warning-text)`); null when it has none. */
function inlineColor(el: Element): string | null {
	const m = /(?:^|;)\s*color\s*:\s*([^;]+)/i.exec(el.getAttribute('style') ?? '');
	return m ? m[1]!.replace(/\s+/g, '').replace(/!important$/i, '') : null;
}

/**
 * The text pieces of `el`, each with the inline colour it is drawn in: that of the nearest element from the text up to
 * `el` (included) whose `style` sets a colour; '' when none does.
 */
function pieces(el: Element): { text: string; color: string }[] {
	const out: { text: string; color: string }[] = [];
	const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
	for (let n = walker.nextNode(); n; n = walker.nextNode()) {
		const piece = (n.textContent ?? '').replace(/\s+/g, ' ').trim();
		if (piece === '') continue;
		let color = '';
		for (let e: Element | null = n.parentElement; e; e = e.parentElement) {
			const c = inlineColor(e);
			if (c !== null) {
				color = c;
				break;
			}
			if (e === el) break;
		}
		out.push({ text: piece, color });
	}
	return out;
}

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// AC-114-2 — 畳んだときだけ出る・畳む/開くの直後に変わる
// ---------------------------------------------------------------------------

describe('AC-114-2 (契約1・5): the summary is shown only while the root is folded', () => {
	it('open roots carry no summary (every root open at the start)', () => {
		renderView(everything());
		for (const machineName of [THIS_MAC, REMOTE]) {
			for (const section of rootSections(machineName)) {
				expect(headingOf(section).getAttribute('aria-expanded')).toBe('true');
				expect(statusEl(section), `${titleOf(section)} is open: no agents-root-status`).toBeNull();
			}
		}
		expect(allStatuses()).toHaveLength(0);
	});

	it('pressing the heading folds the root and the summary is there at once; pressing again opens it and the summary is gone at once', async () => {
		const { onMarkRead, onFocusSession } = renderView(everything());
		await press('work-root');
		expect(expanded('work-root')).toBe('false');
		expect(statusText('work-root'), 'folded: the summary, without a new list').toBe('● Working');
		expect(rowsIn(sectionNamed('work-root'))).toHaveLength(0);
		expect(allStatuses(), 'only the folded root has one').toHaveLength(1);

		await press('work-root');
		expect(expanded('work-root')).toBe('true');
		expect(statusEl(sectionNamed('work-root')), 'opened: the summary is gone').toBeNull();
		expect(allStatuses()).toHaveLength(0);
		expect(rowsIn(sectionNamed('work-root'))).toHaveLength(4);

		await press('work-root');
		expect(statusText('work-root'), 'folded again: back').toBe('● Working');
		expect(onMarkRead).not.toHaveBeenCalled();
		expect(onFocusSession).not.toHaveBeenCalled();
	});

	it('a root folded by the remembered record shows its summary from the first paint', () => {
		const storage = memoryStorage({ [AGENTS_COLLAPSED_ROOTS_KEY]: JSON.stringify([[THIS_MAC, ERROR.path]]) });
		renderView(everything(), { storage });
		expect(expanded('error-root')).toBe('false');
		expect(statusText('error-root')).toBe('✕ Error');
		expect(allStatuses()).toHaveLength(1);
		expect(expanded('done-root')).toBe('true');
		expect(statusEl(sectionNamed('done-root'))).toBeNull();
	});

	it('the summary is part of the band: pressing it (or the text in it) opens the root, as pressing the heading does', async () => {
		renderView(everything());
		await press('done-root');
		const status = statusEl(sectionNamed('done-root'));
		expect(status, 'folded: the summary is there').not.toBeNull();
		await fireEvent.click(status!);
		expect(expanded('done-root'), 'pressing the summary opens the root').toBe('true');
		expect(statusEl(sectionNamed('done-root'))).toBeNull();

		await press('done-root');
		const inner = statusEl(sectionNamed('done-root'))?.querySelector('*') ?? statusEl(sectionNamed('done-root'));
		expect(inner).not.toBeNull();
		await fireEvent.click(inner!);
		expect(expanded('done-root'), 'pressing the text in the summary opens the root').toBe('true');
	});

	it('the same root path on two machines: only the folded machine’s root shows a summary', async () => {
		renderView(everything());
		await press('work-root', REMOTE);
		expect(expanded('work-root', REMOTE)).toBe('false');
		expect(statusText('work-root', REMOTE)).toBe('✓ Done');
		expect(expanded('work-root', THIS_MAC)).toBe('true');
		expect(statusEl(sectionNamed('work-root', THIS_MAC))).toBeNull();
		expect(allStatuses()).toHaveLength(1);
	});
});

// ---------------------------------------------------------------------------
// AC-114-1 — 契約2 の順で決めた状態が 1 つ出る
// ---------------------------------------------------------------------------

describe('AC-114-1 (契約2): a folded root shows the one state decided from its rows', () => {
	it.each(CASES)('%s (%s) folded alone', async (name, machineName, want) => {
		renderView(everything());
		await press(name, machineName);
		const section = sectionNamed(name, machineName);
		expect(headingOf(section).getAttribute('aria-expanded')).toBe('false');
		if (want === null) {
			expect(statusEl(section), 'every row unknown: nothing is shown').toBeNull();
			expect(allStatuses()).toHaveLength(0);
			return;
		}
		expect(section.querySelectorAll('[data-testid="agents-root-status"]'), 'one summary').toHaveLength(1);
		expect(text(statusEl(section))).toBe(head(want.display));
		expect(allStatuses(), 'the open roots show none').toHaveLength(1);
	});

	it('every root folded: one summary per root that has one; the root of unknown rows has none', async () => {
		renderView(everything());
		for (const [name, machineName] of CASES) await press(name, machineName);
		for (const [name, machineName, want] of CASES) {
			expect(expanded(name, machineName)).toBe('false');
			expect(statusText(name, machineName), `${name} (${machineName})`).toBe(want ? head(want.display) : null);
		}
		expect(allStatuses()).toHaveLength(CASES.filter(([, , want]) => want !== null).length);
		expect(screen.queryAllByTestId(/^agent-row-/), 'no row is drawn while every root is folded').toHaveLength(0);
	});

	it('two kinds of waiting: the kind of the first waiting row in the group’s order', async () => {
		renderView(everything({ 'wait-root': [ST.permission, ST.answer, ST.you, ST.working] }));
		await press('wait-root');
		expect(statusText('wait-root')).toBe('◆ Needs permission');
		cleanup();
		renderView(everything({ 'wait-root': [ST.signIn, ST.permission, ST.idle] }));
		await press('wait-root');
		expect(statusText('wait-root')).toBe('◆ Sign-in required');
	});

	it('a root with no row left, folded: nothing', async () => {
		const storage = memoryStorage({ [AGENTS_COLLAPSED_ROOTS_KEY]: JSON.stringify([[THIS_MAC, IDLE.path]]) });
		renderView(everything({ 'idle-root': [] }), { storage });
		expect(titleOf(sectionNamed('idle-root'))).toBe('idle-root (0)');
		expect(expanded('idle-root')).toBe('false');
		expect(statusEl(sectionNamed('idle-root'))).toBeNull();
	});

	it('a machine without roots (the older shape): the groups built from the places show their summary too, by the rows’ given order', async () => {
		const legacy = rr('/Users/me/w/legacy', '~/w/legacy');
		const quiet = rr('/Users/me/w/quiet', '~/w/quiet');
		const places: PlaceGroup[] = [
			{
				kind: { kind: 'tmux' },
				title: 'tmux',
				waiting: 2,
				rows: [row('pid:1', legacy, ST.idle), row('pid:2', legacy, ST.working), row('pid:3', legacy, ST.you), row('pid:4', legacy, ST.permission)],
			},
			{ kind: { kind: 'other' }, title: 'Other', waiting: 0, rows: [row('pid:5', quiet, ST.unknown), row('pid:6', quiet, ST.done)] },
		];
		renderView(snapshotOf([machine(THIS_MAC, undefined, null, places)]));
		await press('legacy');
		await press('quiet');
		expect(titleOf(sectionNamed('legacy'))).toBe('legacy (4 · 2 waiting)');
		expect(statusText('legacy')).toBe('◆ Needs you');
		expect(statusText('quiet')).toBe('✓ Done');
	});
});

// ---------------------------------------------------------------------------
// AC-114-3 — 記号・語・色が行の状態と同じ
// ---------------------------------------------------------------------------

/** One root per state, one row each. */
const EACH_STATE: State[] = [ST.permission, ST.answer, ST.signIn, ST.you, ST.working, ST.done, ST.error, ST.idle];
const stateRoot = (s: State) => `st-${s.status.kind}`;
const stateKey = (s: State) => `st:${s.status.kind}:1`;
function eachStateSnapshot(): AgentsSnapshot {
	return snapshotOf([
		machine(
			THIS_MAC,
			EACH_STATE.map((s) => {
				const name = stateRoot(s);
				return group(rr(`/Users/me/st/${name}`, `~/st/${name}`), name, `st:${s.status.kind}:`, [s]);
			}),
		),
	]);
}

describe('AC-114-3 (契約3): the symbol, the words and the colour are the representative row’s', () => {
	it('the text is "<symbol> <label>" of the row’s display; the detail is not shown', async () => {
		renderView(everything());
		await press('work-root');
		await press('Other');
		await press('error-root');
		expect(statusText('work-root'), 'Working 40%: no " · 40%"').toBe('● Working');
		expect(statusText('Other'), 'Needs you · sandbox request: no detail').toBe('◆ Needs you');
		expect(statusText('error-root'), 'Error · build failed: no detail').toBe('✕ Error');
		for (const el of allStatuses()) {
			expect(text(el)).not.toContain('·');
			expect(text(el)).not.toMatch(/40%|sandbox request|build failed/);
		}
	});

	it('the symbol and the words come from the row’s display as sent (not rebuilt from the kind)', async () => {
		const made: State = { status: { kind: 'working', detail: null }, display: { symbol: '※', label: 'Travaille', detail: null } };
		renderView(everything({ 'idle-root': [made, ST.idle] }));
		await press('idle-root');
		expect(statusText('idle-root')).toBe('※ Travaille');
	});

	it('not colour alone: the symbol and the words are both written, for every state that can be shown', async () => {
		renderView(eachStateSnapshot());
		for (const s of EACH_STATE) await press(stateRoot(s));
		for (const s of EACH_STATE) {
			expect(statusText(stateRoot(s)), s.status.kind).toBe(`${s.display.symbol} ${s.display.label}`);
		}
	});

	it('the colour is the state’s token (statusColorToken), on every text piece — the same as the row’s symbol and words', async () => {
		renderView(eachStateSnapshot());
		const problems: string[] = [];
		for (const s of EACH_STATE) {
			const kind = s.status.kind;
			const want = `var(${TOKEN_OF[kind]})`;
			expect(statusColorToken(s.status), `the expected token of ${kind}`).toBe(TOKEN_OF[kind]);
			// open: the row's own status text, its symbol + words piece
			const rowStatus = screen.getByTestId(`agent-status-${stateKey(s)}`);
			expect(text(rowStatus)).toBe(full(s.display));
			const rowHead = pieces(rowStatus)[0];
			if (rowHead?.color !== want) problems.push(`row [${kind}]: its symbol / words are ${rowHead?.color || 'not coloured inline'}, want ${want}`);
			// folded: the summary
			await press(stateRoot(s));
			const status = statusEl(sectionNamed(stateRoot(s)));
			if (!status) {
				problems.push(`[${kind}]: no agents-root-status when folded`);
				continue;
			}
			const got = pieces(status);
			if (got.length === 0) problems.push(`[${kind}]: the summary has no text`);
			for (const p of got) {
				if (p.color !== want) problems.push(`[${kind}]: "${p.text}" is ${p.color || 'not coloured inline'}, want ${want}`);
				if (p.color !== rowHead?.color) problems.push(`[${kind}]: "${p.text}" is ${p.color || 'not coloured inline'}, the row’s status is ${rowHead?.color || 'not coloured inline'}`);
			}
		}
		expect(problems).toEqual([]);
	});
});

// ---------------------------------------------------------------------------
// AC-114-4 — 数の表示は今のまま
// ---------------------------------------------------------------------------

describe('AC-114-4 (契約4): the heading’s name and counts are what they were, open and folded', () => {
	const groups = thisMacRoots();

	it('the fixture: rootHeading gives the titles written out here', () => {
		for (const g of groups) expect(rootHeading(g)).toBe(TITLES[g.name]);
	});

	it('agents-root-title reads rootHeading(group) while open and while folded; the summary is not part of it', async () => {
		renderView(everything());
		for (const g of groups) expect(titleOf(sectionNamed(g.name)), `${g.name} open`).toBe(TITLES[g.name]);
		for (const g of groups) await press(g.name);
		for (const g of groups) {
			const section = sectionNamed(g.name);
			expect(headingOf(section).getAttribute('aria-expanded')).toBe('false');
			expect(titleOf(section), `${g.name} folded`).toBe(TITLES[g.name]);
			expect(titleOf(section)).toBe(rootHeading(g));
			const status = statusEl(section);
			if (status) expect(titleEl(section).contains(status), `${g.name}: the summary is outside agents-root-title`).toBe(false);
		}
		for (const g of groups) await press(g.name);
		for (const g of groups) expect(titleOf(sectionNamed(g.name)), `${g.name} open again`).toBe(TITLES[g.name]);
	});

	it('the summary is its own element inside the heading button, right after the title; the path on hover and the parent hint stay', async () => {
		renderView(everything());
		const before = rootSections().map((s) => headingOf(s).getAttribute('title'));
		await press('wait-root');
		await press('Other');
		for (const name of ['wait-root', 'Other']) {
			const section = sectionNamed(name);
			const heading = headingOf(section);
			const status = statusEl(section);
			expect(status, `${name}: the summary`).not.toBeNull();
			expect(heading.tagName).toBe('BUTTON');
			expect(status!.parentElement, `${name}: a child of the heading button`).toBe(heading);
			expect(titleEl(section).nextElementSibling, `${name}: right after agents-root-title`).toBe(status);
			expect(status!.querySelector('button, a, input'), 'nothing to press of its own inside it').toBeNull();
		}
		expect(rootSections().map((s) => headingOf(s).getAttribute('title')), 'title (hover) unchanged').toEqual(before);
		expect(headingOf(sectionNamed('wait-root')).getAttribute('title')).toBe('~/w/wait-root');
		expect(headingOf(sectionNamed('Other')).getAttribute('title')).toBeNull();
		const hint = sectionNamed('wait-root').querySelector('[data-testid="agents-root-hint"]');
		expect(text(hint), 'the parent hint is still there, with its own text').toBe('~/w');
		expect(headingOf(sectionNamed('wait-root')).contains(hint)).toBe(true);
		expect(text(statusEl(sectionNamed('wait-root')))).toBe('◆ Needs an answer');
	});
});

// ---------------------------------------------------------------------------
// AC-114-5 — 一覧の取り直しで変わる
// ---------------------------------------------------------------------------

describe('AC-114-5 (契約5): a new list changes the summary of a folded root', () => {
	it('Working → Done → Idle → nothing → waiting → Error, folded all the way; the counts follow the rows', async () => {
		const { rerender, props } = renderView(everything());
		await press('work-root');
		expect(statusText('work-root')).toBe('● Working');
		expect(titleOf(sectionNamed('work-root'))).toBe('work-root (4)');

		const steps: [rows: State[], status: string | null, title: string][] = [
			[[ST.done, ST.idle], '✓ Done', 'work-root (2)'],
			[[ST.idle, ST.idle, ST.idle], '○ Idle', 'work-root (3)'],
			[[ST.unknown], null, 'work-root (1)'],
			[[ST.permission, ST.idle], '◆ Needs permission', 'work-root (2 · 1 waiting)'],
			[[ST.answer, ST.permission, ST.working], '◆ Needs an answer', 'work-root (3 · 2 waiting)'],
			[[ST.error, ST.done], '✕ Error', 'work-root (2)'],
			[[ST.working, ST.error, ST.done, ST.idle], '● Working', 'work-root (4)'],
		];
		for (const [rows, status, title] of steps) {
			await rerender({ ...props, snapshot: everything({ 'work-root': rows }) } as never);
			expect(expanded('work-root'), `${title}: still folded`).toBe('false');
			expect(statusText('work-root'), title).toBe(status);
			expect(titleOf(sectionNamed('work-root'))).toBe(title);
			expect(rowsIn(sectionNamed('work-root'))).toHaveLength(0);
			expect(allStatuses(), 'the open roots still show none').toHaveLength(status === null ? 0 : 1);
		}
	});

	it('the colour follows the new state', async () => {
		const { rerender, props } = renderView(everything());
		await press('work-root');
		const colors = () => {
			const status = statusEl(sectionNamed('work-root'));
			expect(status, 'folded: agents-root-status is there').not.toBeNull();
			return pieces(status!).map((p) => p.color);
		};
		expect(colors().length).toBeGreaterThan(0);
		expect(colors().every((c) => c === 'var(--color-success-text)'), `Working: ${colors().join(' ')}`).toBe(true);
		await rerender({ ...props, snapshot: everything({ 'work-root': [ST.error, ST.idle] }) } as never);
		expect(colors().length).toBeGreaterThan(0);
		expect(colors().every((c) => c === 'var(--color-danger-text)'), `Error: ${colors().join(' ')}`).toBe(true);
		await rerender({ ...props, snapshot: everything({ 'work-root': [ST.idle] }) } as never);
		expect(colors().every((c) => c === 'var(--color-text-secondary)'), `Idle: ${colors().join(' ')}`).toBe(true);
	});

	it('a root that is open keeps showing none whatever the list says; folded afterwards it shows the latest', async () => {
		const { rerender, props } = renderView(everything());
		await rerender({ ...props, snapshot: everything({ 'idle-root': [ST.you, ST.idle] }) } as never);
		expect(statusEl(sectionNamed('idle-root'))).toBeNull();
		expect(allStatuses()).toHaveLength(0);
		await press('idle-root');
		expect(statusText('idle-root')).toBe('◆ Needs you');
	});
});

// ---------------------------------------------------------------------------
// 契約6 — 並び・畳む操作と覚え方は変えない
// ---------------------------------------------------------------------------

describe('契約6: the order of the roots and of the rows, the fold and its record are what they were', () => {
	const order = (machineName = THIS_MAC) => rootSections(machineName).map((s) => titleOf(s));
	const rowOrder = (name: string) => rowsIn(sectionNamed(name)).map((li) => li.getAttribute('data-testid'));

	it('folding and opening roots (with a summary shown) moves no root and no row', async () => {
		renderView(everything());
		const roots0 = order();
		const remote0 = order(REMOTE);
		const rows0 = Object.fromEntries(thisMacRoots().map((g) => [g.name, rowOrder(g.name)]));
		expect(roots0, 'the order Rust gave (the fixture order)').toEqual(thisMacRoots().map((g) => TITLES[g.name]));
		for (const [name, machineName] of CASES) await press(name, machineName);
		expect(order(), 'every root folded: the same order').toEqual(roots0);
		expect(order(REMOTE)).toEqual(remote0);
		for (const [name, machineName] of CASES) await press(name, machineName);
		expect(order(), 'every root open again: the same order').toEqual(roots0);
		for (const g of thisMacRoots()) expect(rowOrder(g.name), `${g.name}: the rows in the same order`).toEqual(rows0[g.name]);
	});

	it('the fold is written to the window storage as before ([machine, root path], Other = null); the summary adds nothing to it', async () => {
		const storage = memoryStorage();
		renderView(everything(), { storage });
		await press('wait-root');
		await press('Other');
		await press('work-root', REMOTE);
		expect(JSON.parse(storage.map.get(AGENTS_COLLAPSED_ROOTS_KEY) ?? 'null')).toEqual([
			[THIS_MAC, WAIT.path],
			[THIS_MAC, null],
			[REMOTE, WORK.path],
		]);
		expect(Array.from(storage.map.keys()), 'no other key is written').toEqual([AGENTS_COLLAPSED_ROOTS_KEY]);
		await press('Other');
		expect(JSON.parse(storage.map.get(AGENTS_COLLAPSED_ROOTS_KEY) ?? 'null')).toEqual([
			[THIS_MAC, WAIT.path],
			[REMOTE, WORK.path],
		]);
	});
});

// ---------------------------------------------------------------------------
// 契約3 の幅 — CSS の決まり
// ---------------------------------------------------------------------------

interface Decl {
	prop: string;
	value: string;
	important: boolean;
}
interface Rule {
	selectors: string[];
	decls: Decl[];
	order: number;
}

/** Split at `sep` outside parentheses and brackets. */
function splitTop(s: string, sep: string): string[] {
	const parts: string[] = [];
	let depth = 0;
	let cur = '';
	for (const ch of s) {
		if (ch === '(' || ch === '[') depth++;
		else if (ch === ')' || ch === ']') depth--;
		if (depth === 0 && ch === sep) {
			parts.push(cur);
			cur = '';
		} else {
			cur += ch;
		}
	}
	parts.push(cur);
	return parts;
}

function parseDecls(body: string): Decl[] {
	return splitTop(body, ';')
		.map((d) => d.trim())
		.filter((d) => d.includes(':'))
		.map((d) => {
			const at = d.indexOf(':');
			const raw = d.slice(at + 1).trim();
			const important = /!\s*important\s*$/i.test(raw);
			return { prop: d.slice(0, at).trim().toLowerCase(), value: raw.replace(/!\s*important\s*$/i, '').trim().toLowerCase(), important };
		});
}

/** The rules of the component's `<style>` at the top level (the resting screen state: nothing inside an at-rule). */
function viewRules(): Rule[] {
	const src = readFileSync(VIEW_FILE, 'utf8');
	const css = (/<style[^>]*>([\s\S]*?)<\/style>/.exec(src)?.[1] ?? '').replace(/\/\*[\s\S]*?\*\//g, '');
	const out: Rule[] = [];
	let i = 0;
	while (i < css.length) {
		const open = css.indexOf('{', i);
		if (open < 0) break;
		let depth = 1;
		let j = open + 1;
		while (j < css.length && depth > 0) {
			if (css[j] === '{') depth++;
			else if (css[j] === '}') depth--;
			j++;
		}
		const prelude = css.slice(i, open).trim();
		if (!prelude.startsWith('@')) {
			out.push({
				// `:global(x)` is `x` for the browser
				selectors: splitTop(prelude, ',').map((s) => s.trim().replace(/:global\(([^()]*)\)/g, '$1')).filter(Boolean),
				decls: parseDecls(css.slice(open + 1, j - 1)),
				order: out.length,
			});
		}
		i = j;
	}
	return out;
}

function specificity(selector: string): [number, number, number] {
	let s = selector.replace(/\[[^\]]*\]/g, () => '[]');
	const attrs = (s.match(/\[\]/g) ?? []).length;
	s = s.replace(/\[\]/g, ' ');
	const ids = (s.match(/#[\w-]+/g) ?? []).length;
	const classes = (s.match(/\.[\w-]+/g) ?? []).length;
	const pseudoCls = (s.match(/:(?!not\(|is\(|where\(|has\()[\w-]+/g) ?? []).length;
	s = s.replace(/#[\w-]+|\.[\w-]+|:[\w-]+(\([^)]*\))?/g, ' ');
	const types = (s.match(/(^|[\s>+~(])[a-zA-Z][\w-]*/g) ?? []).length;
	return [ids, classes + attrs + pseudoCls, types];
}

/** The longhands this test reads, out of one declaration. */
function longhands(prop: string, value: string): Record<string, string> {
	if (prop === 'flex') {
		if (value === 'none') return { 'flex-shrink': '0' };
		if (value === 'auto' || value === 'initial') return { 'flex-shrink': '1' };
		// "<grow> [<shrink>] [<basis>]": the second bare number is the shrink factor; without one it is 1
		const numbers = value.split(/\s+/).filter((p) => /^\d*\.?\d+$/.test(p));
		return { 'flex-shrink': numbers.length >= 2 ? numbers[1]! : '1' };
	}
	if (prop === 'overflow') return { 'overflow-x': value.split(/\s+/)[0]! };
	if (prop === 'min-inline-size') return { 'min-width': value };
	if (prop === 'max-inline-size') return { 'max-width': value };
	if (prop === 'inline-size') return { width: value };
	return { [prop]: value };
}

const later = (a: readonly number[], b: readonly number[]) => {
	for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! > b[i]!;
	return true;
};

/**
 * The declared value of `prop` on `el`: the winner among the component's rules that apply to it (jsdom's
 * `Element.matches`; `:hover` and the like do not apply = the resting state) and its `style` attribute. null when
 * nothing declares it.
 */
function declared(rules: readonly Rule[], el: Element, prop: string): string | null {
	const found: { key: number[]; value: string }[] = [];
	for (const rule of rules) {
		const matched = rule.selectors.filter((sel) => {
			if (sel.includes('::')) return false;
			try {
				return el.matches(sel);
			} catch {
				return false;
			}
		});
		if (matched.length === 0) continue;
		const spec = matched.map(specificity).reduce((m, s) => (later(s, m) ? s : m));
		rule.decls.forEach((d, i) => {
			const v = longhands(d.prop, d.value)[prop];
			if (v !== undefined) found.push({ key: [d.important ? 1 : 0, 0, ...spec, rule.order, i], value: v });
		});
	}
	parseDecls(el.getAttribute('style') ?? '').forEach((d, i) => {
		const v = longhands(d.prop, d.value)[prop];
		if (v !== undefined) found.push({ key: [d.important ? 1 : 0, 1, 0, 0, 0, 0, i], value: v });
	});
	if (found.length === 0) return null;
	return found.reduce((m, f) => (later(f.key, m.key) ? f : m)).value;
}

/** An inherited property: the nearest declared value from `el` up. */
function inherited(rules: readonly Rule[], el: Element, prop: string): string | null {
	for (let e: Element | null = el; e; e = e.parentElement) {
		const v = declared(rules, e, prop);
		if (v !== null && v !== 'inherit') return v;
	}
	return null;
}

/** The element that holds only the root name, and the one that holds only the count, inside the title. */
function titleParts(title: Element, name: string): { nameEl: Element; countEl: Element } {
	let nameEl: Element | null = null;
	let countEl: Element | null = null;
	const walker = document.createTreeWalker(title, NodeFilter.SHOW_TEXT);
	for (let n = walker.nextNode(); n; n = walker.nextNode()) {
		const piece = (n.textContent ?? '').replace(/\s+/g, ' ').trim();
		if (piece === '') continue;
		if (piece === name) nameEl = n.parentElement;
		else if (/^\(\d+( · \d+ waiting)?\)$/.test(piece)) countEl = n.parentElement;
	}
	if (!nameEl || !countEl || nameEl === countEl || nameEl === title || countEl === title) {
		throw new Error(`agents-root-title of ${name}: the root name and the count are not each in an element of their own`);
	}
	return { nameEl, countEl };
}

describe('契約3 (width): the summary is never squeezed; the count gives way before the root name (the CSS rules)', () => {
	const rules = viewRules();
	const get = (el: Element, prop: string) => declared(rules, el, prop);
	const shrinkOf = (el: Element) => Number(get(el, 'flex-shrink') ?? '1');
	const displayOf = (el: Element) => get(el, 'display') ?? 'inline';
	const isFlexBox = (el: Element) => ['flex', 'inline-flex'].includes(displayOf(el));
	const overflowX = (el: Element) => get(el, 'overflow-x') ?? 'visible';
	const cuts = (el: Element) => ['hidden', 'clip'].includes(overflowX(el));
	/** A flex item goes under its content's width with `min-width: 0`, or once its overflow is not visible (min-width: auto is then 0). */
	const goesUnderContent = (el: Element) => /^0(px|em|rem|ch|%)?$/.test(get(el, 'min-width') ?? '') || overflowX(el) !== 'visible';
	const oneLine = (el: Element) => inherited(rules, el, 'white-space') === 'nowrap' || inherited(rules, el, 'text-wrap') === 'nowrap' || inherited(rules, el, 'text-wrap-mode') === 'nowrap';

	/** The folded roots looked at: one with a parent hint, Other, and a remote machine's. */
	const TARGETS: [root: string, machineName: string][] = [
		['wait-root', THIS_MAC],
		['Other', THIS_MAC],
		['work-root', REMOTE],
	];

	async function folded(name: string, machineName: string) {
		renderView(everything());
		await press(name, machineName);
		const section = sectionNamed(name, machineName);
		const heading = headingOf(section);
		const title = titleEl(section);
		const status = statusEl(section);
		if (!status) throw new Error(`${name} (${machineName}) folded: no agents-root-status`);
		return { heading, title, status, ...titleParts(title, name) };
	}

	it('the component has style rules to read', () => {
		expect(rules.length).toBeGreaterThan(10);
		expect(rules.some((r) => r.selectors.includes('.agents-root-heading'))).toBe(true);
	});

	it.each(TARGETS)('%s (%s): the summary is a flex item of the band that does not shrink, stays on one line and has no width limit', async (name, machineName) => {
		const { heading, status } = await folded(name, machineName);
		expect(isFlexBox(heading), `the band is a flex box (display: ${displayOf(heading)})`).toBe(true);
		expect(status.parentElement, 'the summary is a flex item of the band').toBe(heading);
		expect(displayOf(status), 'the summary is drawn').not.toBe('none');
		expect(shrinkOf(status), `the summary's flex-shrink (${get(status, 'flex-shrink') ?? 'not declared = 1'})`).toBe(0);
		expect(oneLine(status), `the summary's white-space is nowrap (${inherited(rules, status, 'white-space') ?? 'not declared'})`).toBe(true);
		expect([null, 'none'], `the summary's max-width (${get(status, 'max-width')})`).toContain(get(status, 'max-width'));
		expect([null, 'auto', 'max-content', 'fit-content'], `the summary's width (${get(status, 'width')})`).toContain(get(status, 'width'));
	});

	it.each(TARGETS)('%s (%s): the count shrinks, cut on one line, before the root name does', async (name, machineName) => {
		const { heading, title, nameEl, countEl } = await folded(name, machineName);
		// the box in which the name and the count shrink apart: the title as a flex box of its own, or the band (title = contents)
		const titleDisplay = displayOf(title);
		expect(['flex', 'inline-flex', 'contents'], `agents-root-title's display (${titleDisplay}): a flex box, or contents`).toContain(titleDisplay);
		expect(nameEl.parentElement, 'the root name is a child of the title').toBe(title);
		expect(countEl.parentElement, 'the count is a child of the title').toBe(title);
		if (titleDisplay !== 'contents') {
			expect(title.parentElement).toBe(heading);
			expect(shrinkOf(title), 'the title shrinks inside the band').toBeGreaterThan(0);
			expect(goesUnderContent(title), `the title goes under its content's width (min-width: ${get(title, 'min-width')}, overflow-x: ${overflowX(title)})`).toBe(true);
		}
		const countShrink = shrinkOf(countEl);
		const nameShrink = shrinkOf(nameEl);
		expect(countShrink, `the count's flex-shrink (${countShrink})`).toBeGreaterThan(0);
		expect(goesUnderContent(countEl), `the count goes under its content's width (min-width: ${get(countEl, 'min-width')}, overflow-x: ${overflowX(countEl)})`).toBe(true);
		expect(cuts(countEl), `the squeezed count is cut, not drawn over what follows (overflow-x: ${overflowX(countEl)})`).toBe(true);
		expect(oneLine(countEl), 'the count stays on one line').toBe(true);
		expect(oneLine(nameEl), 'the root name stays on one line').toBe(true);
		expect(
			nameShrink === 0 || countShrink >= 100 * nameShrink,
			`the count gives way first: the name's flex-shrink is 0, or the count's (${countShrink}) is at least 100 times the name's (${nameShrink})`,
		).toBe(true);
	});

	it.each(TARGETS)('%s (%s): a root name longer than the band is cut; it is not drawn over the summary', async (name, machineName) => {
		const { title, nameEl } = await folded(name, machineName);
		const nameIsCut = shrinkOf(nameEl) > 0 && goesUnderContent(nameEl) && cuts(nameEl);
		const titleCuts = displayOf(title) !== 'contents' && shrinkOf(title) > 0 && goesUnderContent(title) && cuts(title);
		expect(
			nameIsCut || titleCuts,
			`the name shrinks and is cut (flex-shrink ${shrinkOf(nameEl)}, min-width ${get(nameEl, 'min-width')}, overflow-x ${overflowX(nameEl)}), or the title cuts it (display ${displayOf(title)}, overflow-x ${overflowX(title)})`,
		).toBe(true);
	});
});
