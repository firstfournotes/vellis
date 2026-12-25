/**
 * 要件94 段階1(Agents の窓)の受け入れテスト — 部品 `AgentsWindowView.svelte` の配線(AC-94-1・2・5・6・7・8・9・11・14・15。component プロジェクト・JSDOM)。
 * docs/requirements/req-94.md 契約1・4〜9・11・12 と 2026-12-06 の定義の改め(契約4・5・7・14)。props と DOM は docs/requirements/req-94-interfaces.md §4.3(implementer はこれに従う)。
 * 2026-12-06 に、改める前の部品の名前の wiring テストから移して改めた(本要件自身のテスト。要件の改めによる書き直し=req-94.md「作り直しの範囲」。
 * 前の名前はここにも書かない=AC-94-15 の走査がテストも見る)。
 *
 * 判定するもの:
 * - AC-94-14: マシン → 場所の組。`This Mac` の見出しはいつも出る(行が 0 でも)。組は snapshot の順のまま描き、見出しは `placeHeading`(`tmux (2 · 1 waiting)` / `iTerm (1)`)。
 *   画面に `In Vellis` / `Outside Vellis` の文字が無い
 *   → 要件94 段階2b・承認済みの書き換え 1(2026-12-09 由谷の「確認」): 画面の組は場所から root に変わった(契約16)。場所の組を数える検査
 *   (`placeSections` / `headings` を使う 4 か所)を、root の組(`agents-root`・見出し `agents-root-title` = `rootHeading`)の同じ強さの検査に置き換えた
 * - AC-94-7: Vellis の組の行だけ「そのタブへ」のボタン(`agent-open-*`)を持ち、押すと `onFocusSession(session_id)`。ほかの組の行には無く、押しても `onFocusSession` は呼ばれない
 *   → 要件103 で改めた(2026-12-10 由谷承認 1): 「ほかの組の行は押しても飛ばない(`onMarkRead(key)` だけ)」を、「root のある行は、その root の Vellis の窓を
 *   開く・前に出すための `onOpenRoot(key)` を呼び、既読にもする(`onMarkRead(key)`)。root の無い行(Other のカード)は既読だけ」に改めた(要件103 契約1)。
 *   Vellis の組の行の検査は変えていない
 * - 状態は記号 + 文字(+ 詳しさ)。msg はテキストとして描く(`<b>` が要素にならない)。子の数 `+N` を押すと子の行が出る(契約6)
 *   → 要件122 で改めた(2026-12-21・仕様の変更に合わせる): `+N` は無くなり、サブエージェントの行が親の行の下にいつも出る(要件122 契約5)
 * - 使用量の帯: つながっていなければ `Usage is not connected.` と `Connect usage…` → 例と Copy。つながっていれば 5 時間 / 7 日の % と `Estimated $`(全部の組の行の合計)(契約8・9)
 *   → 要件104 で改めた(2026-12-10 由谷承認 1・追補a。区分=仕様の変更に合わせる): 帯は `/cost` と中継の週の棒になり(棒は ./AgentsWindowView.req104.wiring.test.ts)、
 *   5 時間枠と `Estimated` の合計は帯から無くなった(要件104 契約1 の 6・7・#987)。中継の案内は帯から一覧の下に移り、文言は
 *   `Per-session cost and context need the status line relay.` と `Connect…`(要件104 契約4 の 2)。例と Copy の中身・行ごとの数字の検査は変えていない
 * - 失敗の文言と「古い」印は一覧を残したまま出る(契約11)。0 件なら `No Claude Code sessions are running.`(This Mac の見出しの下)
 * - ピン(常に手前)は `aria-pressed` を持ち、押すと `onToggleAlwaysOnTop(!alwaysOnTop)`(契約1)
 *
 * ## 赤の源
 * `./AgentsWindowView.svelte` が無いので import で赤(今の部品は改める前の名前)。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';

import AgentsWindowView from './AgentsWindowView.svelte';
import type { AgentRow, AgentsSnapshot, MachineGroup, PlaceGroup, RootGroup, SubagentRow } from '$lib/agents/snapshot';

const NOW = 1_796_400_000_000;

function emptySnapshot(over: Partial<AgentsSnapshot> = {}): AgentsSnapshot {
	return {
		machines: [{ name: 'This Mac', places: [] }],
		waiting_count: 0,
		usage: { connected: false, five_hour: null, seven_day: null, by_session: {} },
		failure: null,
		stale: false,
		updated_at_ms: NOW - 3_000,
		generated_at_ms: NOW,
		...over,
	};
}

function vellisRow(key: string, sessionId: number, over: Partial<AgentRow> = {}): AgentRow {
	return {
		key,
		kind: 'claude',
		origin: { place: 'vellis', session_id: sessionId, label: 'main', root_name: 'work', tab_title: 'Terminal' },
		status: { kind: 'needs_permission' },
		display: { symbol: '◆', label: 'Needs permission', detail: null },
		name: 'alpha',
		cwd: '~/work/alpha',
		session_id: 'sid-a',
		pid: 1500,
		started_at_ms: NOW - 600_000,
		changed_at_ms: NOW - 12_000,
		msg: 'approve Bash: rm probe-perm.txt',
		children: [],
		active_children: 0,
		usage: null,
		...over,
	};
}

function tmuxRow(key: string, over: Partial<AgentRow> = {}): AgentRow {
	return {
		key,
		kind: 'claude',
		origin: { place: 'tmux', tty: 'ttys003' },
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name: 'beta',
		cwd: '~/work/beta',
		session_id: 'sid-b',
		pid: 4101,
		started_at_ms: NOW - 900_000,
		changed_at_ms: NOW - 180_000,
		msg: null,
		children: [],
		active_children: 0,
		usage: null,
		...over,
	};
}

// 要件122 で改めた(2026-12-21・区分=仕様の変更に合わせる。根拠=要件122 契約1・5・6・(c)(j)): 子の行は OSC 7501 の子の記録(`ChildRow`:
// 状態・title・msg)から、`meta.json` のサブエージェント(`SubagentRow`: 状態の印・種類・説明・モデル・経過)に変わった。
const children: SubagentRow[] = [
	{
		id: 'a9aeeda4f2c9349db',
		state: 'running',
		status: { kind: 'working', detail: null },
		display: { symbol: '●', label: 'Working', detail: null },
		team: null,
		agent_type: 'test-writer',
		description: 'Reply with ok',
		model: 'Opus 5.5',
		started_at_ms: NOW - 120_000,
		finished_at_ms: null,
		children: [],
		more: 0,
	},
	{
		id: 'eu-west',
		state: 'stalled',
		status: { kind: 'unknown', detail: null },
		display: { symbol: '?', label: 'Unknown', detail: null },
		team: null,
		agent_type: 'general-purpose',
		description: 'EU West',
		model: 'Sonnet 5.5',
		started_at_ms: NOW - 3_600_000,
		finished_at_ms: null,
		children: [],
		more: 0,
	},
];

/** 組: 数は rows.length・待ちの数は waiting(Rust が決める。TS は並べ直さない)。 */
function place(kind: PlaceGroup['kind'], title: string, rows: AgentRow[], waiting: number): PlaceGroup {
	return { kind, title, waiting, rows };
}

function thisMac(places: PlaceGroup[]): MachineGroup {
	return { name: 'This Mac', places };
}

function renderView(snapshot: AgentsSnapshot | null, over: Record<string, unknown> = {}) {
	const onToggleAlwaysOnTop = vi.fn();
	const onFocusSession = vi.fn();
	const onMarkRead = vi.fn();
	const utils = render(AgentsWindowView, {
		props: { snapshot, alwaysOnTop: false, nowMs: NOW, onToggleAlwaysOnTop, onFocusSession, onMarkRead, ...over } as never,
	});
	return { ...utils, onToggleAlwaysOnTop, onFocusSession, onMarkRead };
}

const text = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
// 要件94 段階2b・承認済みの書き換え 1: 場所の組(`agents-place` / `agents-place-heading`)を数える補助を、root の組を数える補助に置き換えた(契約16)。
const rootSections = () => Array.from(screen.getByTestId('agents-machine').querySelectorAll('[data-testid="agents-root"]'));
const rootTitles = () => rootSections().map((s) => text(s.querySelector('[data-testid="agents-root-title"]')));
/** 段階2b: Rust が JSON に付ける root の組(`MachineGroup.roots`)。数は rows.length・待ちの数は waiting(Rust が決める。TS は並べ直さない)。 */
function rootGroup(path: string | null, name: string, rows: AgentRow[], waiting: number): RootGroup {
	return { path, display_path: path === null ? null : path.replace('/Users/me', '~'), name, parent_hint: null, waiting, rows };
}
const rowIds = (section: Element) => Array.from(section.querySelectorAll('[data-testid^="agent-row-"]')).map((e) => e.getAttribute('data-testid'));

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe('AC-94-14 / AC-94-11 / AC-94-9: an empty list under This Mac, and usage not connected', () => {
	it('shows This Mac with the no-sessions message, no place groups, and the way to connect usage', async () => {
		const writeText = vi.fn(async (_text: string) => {});
		Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
		renderView(emptySnapshot());
		expect(screen.getByTestId('agents-window-view')).toBeTruthy();
		const machine = screen.getByTestId('agents-machine');
		expect(machine.getAttribute('data-machine')).toBe('This Mac');
		expect(text(screen.getByTestId('agents-machine-name'))).toBe('This Mac');
		// 要件94 段階2b・承認済みの書き換え 1: 場所の組 → root の組(行が 0 なら組は 0)
		expect(rootSections()).toHaveLength(0);
		const empty = screen.getByTestId('agents-empty');
		expect(empty.textContent).toContain('No Claude Code sessions are running.');
		expect(machine.contains(empty)).toBe(true);
		expect(screen.queryByTestId('agents-failure')).toBeNull();
		expect(screen.queryByTestId('agents-stale')).toBeNull();

		// 要件104 で改めた(承認 1): 案内は帯でなく一覧の下(`usage-relay-note`)。文言は要件104 契約4 の 2
		const band = screen.getByTestId('usage-band');
		expect(band.textContent).not.toContain('Usage is not connected.');
		const note = screen.getByTestId('usage-relay-note');
		expect(note.textContent).toContain('Per-session cost and context need the status line relay.');
		expect(band.contains(note)).toBe(false);
		expect(machine.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING, 'the note comes after the list').toBeTruthy();
		expect(screen.queryByTestId('usage-five-hour')).toBeNull();
		expect(screen.queryByTestId('usage-relay-example')).toBeNull();
		const connect = screen.getByTestId('connect-usage');
		expect(note.contains(connect)).toBe(true);
		expect(connect.tagName).toBe('BUTTON');
		expect(connect.textContent).toContain('Connect…');
		await fireEvent.click(connect);
		const example = screen.getByTestId('usage-relay-example');
		expect(example.textContent).toBe('vellis --statusline-relay -- <your current command>');
		await fireEvent.click(screen.getByTestId('copy-usage-example'));
		expect(writeText).toHaveBeenCalledWith('vellis --statusline-relay -- <your current command>');
	});

	it('renders without a snapshot yet (null): no machine, no groups, no open button', () => {
		renderView(null);
		expect(screen.getByTestId('agents-window-view')).toBeTruthy();
		expect(screen.queryByTestId('agents-machine')).toBeNull();
		expect(screen.queryByTestId('agents-place')).toBeNull();
		expect(screen.queryByTestId('agent-open-terminal:1')).toBeNull();
	});
});

describe('AC-94-14 / AC-94-5 / AC-94-6 / AC-94-7: machine → place groups, their rows and what a click does', () => {
	const claudeRow = tmuxRow('pid:720', {
		name: 'claude',
		origin: { place: 'app', name: 'Claude', tty: null },
		status: { kind: 'unknown' },
		display: { symbol: '?', label: 'Unknown', detail: null },
		cwd: '~/work/app',
		session_id: null,
		pid: 720,
		changed_at_ms: NOW,
	});
	const itermRow = tmuxRow('pid:630', {
		name: 'u-music2',
		origin: { place: 'app', name: 'iTerm', tty: 'ttys004' },
		session_id: 'sid-i',
		pid: 630,
		changed_at_ms: NOW - 25 * 60_000,
	});
	const bgRow = tmuxRow('bg:gamma-bg', {
		name: 'gamma-bg',
		origin: { place: 'background', tty: null },
		status: { kind: 'unknown', detail: 'levitating' },
		display: { symbol: '?', label: 'Unknown', detail: 'levitating' },
		session_id: null,
		pid: null,
	});
	const snapshot = () =>
		emptySnapshot({
			machines: [
				thisMac([
					place(
						{ kind: 'vellis' },
						'Vellis',
						[
							vellisRow('terminal:1', 1, { children, active_children: 1 }),
							vellisRow('terminal:2', 2, {
								name: 'gamma',
								status: { kind: 'working', detail: 40 },
								display: { symbol: '●', label: 'Working', detail: '40%' },
								msg: '<b>Pushing</b> image',
								session_id: 'sid-c',
							}),
						],
						1
					),
					place({ kind: 'app', name: 'Claude' }, 'Claude app', [claudeRow], 0),
					place({ kind: 'app', name: 'iTerm' }, 'iTerm', [itermRow], 0),
					place(
						{ kind: 'tmux' },
						'tmux',
						[
							tmuxRow('pid:4102', {
								name: 'product-ai-cad',
								status: { kind: 'needs_answer' },
								display: { symbol: '◆', label: 'Needs an answer', detail: null },
								pid: 4102,
								session_id: 'sid-d',
								changed_at_ms: NOW - 40_000,
							}),
							tmuxRow('pid:4101'),
						],
						1
					),
					place({ kind: 'background' }, 'Background', [bgRow], 0),
				]),
			],
			waiting_count: 2,
			usage: {
				connected: true,
				five_hour: { used_percentage: 37.5, resets_at: NOW / 1000 + 2 * 3600 + 5 * 60 },
				seven_day: { used_percentage: 12, resets_at: NOW / 1000 + 5 * 24 * 3600 },
				by_session: {
					'sid-a': { model: 'Haiku 5.5', context_used_percentage: 6.4, cost_usd: 0.0421, received_at_ms: NOW - 1000 },
					'sid-b': { model: 'Opus 5.5', context_used_percentage: 50, cost_usd: 1.0, received_at_ms: NOW - 1000 },
					'sid-i': { model: 'Opus 5.5', context_used_percentage: 10, cost_usd: 0.5, received_at_ms: NOW - 1000 },
					'sid-gone': { model: null, context_used_percentage: null, cost_usd: 99, received_at_ms: NOW - 1000 },
				},
			},
		});

	// 要件94 段階2b・承認済みの書き換え 1: 「This Mac → place groups in the given order …」を root の組の検査に置き換えた(契約16)。
	// 組の順(snapshot の roots の順のまま)・見出しの数と待ちの数・組ごとの行の順・In Vellis / Outside Vellis が無いことを、場所の組のときと同じ強さで見る。
	it('This Mac → root groups in the given order, with count and waiting in each heading; no place groups; no In Vellis / Outside Vellis anywhere', () => {
		const snap = snapshot();
		const mac = snap.machines[0];
		const rowsOf = (...keys: string[]) => keys.map((k) => mac.places.flatMap((p) => p.rows).find((r) => r.key === k) as AgentRow);
		mac.roots = [
			rootGroup('/Users/me/work', 'work', rowsOf('terminal:1', 'pid:4102', 'terminal:2', 'pid:4101'), 2),
			rootGroup('/Users/me/work/app', 'app', rowsOf('pid:720', 'pid:630'), 0),
			rootGroup(null, 'Other', rowsOf('bg:gamma-bg'), 0),
		];
		renderView(snap);
		expect(screen.queryByTestId('agents-empty')).toBeNull();
		expect(text(screen.getByTestId('agents-machine-name'))).toBe('This Mac');
		const sections = rootSections();
		expect(rootTitles()).toEqual(['work (4 · 2 waiting)', 'app (2)', 'Other (1)']);
		expect(rowIds(sections[0])).toEqual(['agent-row-terminal:1', 'agent-row-pid:4102', 'agent-row-terminal:2', 'agent-row-pid:4101']);
		expect(rowIds(sections[1])).toEqual(['agent-row-pid:720', 'agent-row-pid:630']);
		expect(rowIds(sections[2])).toEqual(['agent-row-bg:gamma-bg']);
		expect(screen.queryAllByTestId('agents-place-heading')).toHaveLength(0);

		const whole = screen.getByTestId('agents-window-view').textContent ?? '';
		expect(whole).not.toContain('In Vellis');
		expect(whole).not.toContain('Outside Vellis');
		expect(whole).not.toContain('Outside');
		expect(whole).toContain('This Mac');
	});

	it('rows: status as symbol + label (+ detail), name, cwd, place (Vellis = root › tab; others = tty), age', () => {
		renderView(snapshot());
		expect(text(screen.getByTestId('agent-status-terminal:1'))).toBe('◆ Needs permission');
		expect(text(screen.getByTestId('agent-status-terminal:2'))).toBe('● Working · 40%');
		expect(text(screen.getByTestId('agent-status-pid:4101'))).toBe('○ Idle');
		expect(text(screen.getByTestId('agent-status-pid:720'))).toBe('? Unknown');
		expect(text(screen.getByTestId('agent-status-bg:gamma-bg'))).toBe('? Unknown · levitating');

		expect(screen.getByTestId('agent-name-terminal:1').textContent).toContain('alpha');
		expect(screen.getByTestId('agent-name-pid:720').textContent).toContain('claude');
		expect(screen.getByTestId('agent-cwd-terminal:1').textContent).toContain('~/work/alpha');
		expect(screen.getByTestId('agent-cwd-pid:720').textContent).toContain('~/work/app');
		expect(text(screen.getByTestId('agent-place-terminal:1'))).toContain('work › Terminal');
		expect(screen.getByTestId('agent-place-pid:4101').textContent).toContain('ttys003');
		expect(screen.getByTestId('agent-place-pid:630').textContent).toContain('ttys004');
		expect(screen.getByTestId('agent-age-terminal:1').textContent).toContain('12 s');
		expect(screen.getByTestId('agent-age-pid:4101').textContent).toContain('3 min');
		expect(screen.getByTestId('agent-age-pid:630').textContent).toContain('25 min');
	});

	it('msg is text, never markup', () => {
		renderView(snapshot());
		const msg = screen.getByTestId('agent-msg-terminal:2');
		expect(msg.textContent).toBe('<b>Pushing</b> image');
		expect(msg.querySelector('b')).toBeNull();
		expect(screen.getByTestId('agent-msg-terminal:1').textContent).toBe('approve Bash: rm probe-perm.txt');
		expect(screen.queryByTestId('agent-msg-pid:4101')).toBeNull();
	});

	it('AC-94-7: only the rows of the Vellis group have the open button; it calls onFocusSession with the terminal session id', async () => {
		const { onFocusSession, onMarkRead } = renderView(snapshot());
		expect(screen.getByTestId('agent-open-terminal:1').tagName).toBe('BUTTON');
		expect(screen.getByTestId('agent-open-terminal:2')).toBeTruthy();
		for (const key of ['pid:720', 'pid:630', 'pid:4101', 'pid:4102', 'bg:gamma-bg']) {
			expect(screen.queryByTestId(`agent-open-${key}`), `${key} is not in the Vellis group`).toBeNull();
		}
		await fireEvent.click(screen.getByTestId('agent-open-terminal:2'));
		expect(onFocusSession).toHaveBeenCalledWith(2);
		expect(onFocusSession).toHaveBeenCalledTimes(1);
		expect(onMarkRead).not.toHaveBeenCalled();
	});

	// 要件103 で改めた(2026-12-10 由谷承認 1): 「ほかの組の行は押しても飛ばない(`onMarkRead` だけ)」を、root の有無で 2 つに分けた(要件103 契約1)。
	// この 1 本目は root の無い行(このフィクスチャの行は root を持たず、全部 Other のカードに入る)。前からの検査(既読・`onFocusSession` を呼ばない・Copy)は
	// そのまま残し、root の窓を開く `onOpenRoot` が呼ばれないことを足した。root のある行は直後の 2 本目。
	it('AC-94-7: pressing a row of another group never focuses a session; a row without a root is only marked read and offers Copy (cwd + tty)', async () => {
		const writeText = vi.fn(async (_text: string) => {});
		Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
		const onOpenRoot = vi.fn();
		const { onMarkRead, onFocusSession } = renderView(snapshot(), { onOpenRoot });
		expect(screen.queryByTestId('agent-copy-pid:4101')).toBeNull();
		for (const key of ['pid:4101', 'pid:720', 'pid:630', 'bg:gamma-bg']) {
			await fireEvent.click(screen.getByTestId(`agent-row-${key}`));
			expect(onMarkRead).toHaveBeenCalledWith(key);
		}
		expect(onFocusSession).not.toHaveBeenCalled();
		expect(onOpenRoot, 'a row without a root opens no window').not.toHaveBeenCalled();
		await fireEvent.click(screen.getByTestId('agent-row-pid:4101'));
		await fireEvent.click(screen.getByTestId('agent-copy-pid:4101'));
		expect(writeText).toHaveBeenCalledTimes(1);
		const copied = writeText.mock.calls[0][0];
		expect(copied).toContain('~/work/beta');
		expect(copied).toContain('ttys003');
		expect(onOpenRoot).not.toHaveBeenCalled();
	});

	// 要件103 で改めた(2026-12-10 由谷承認 1): root のある行は、既読にしたうえで root の窓を開く・前に出す(`onOpenRoot(key)`。渡すのは行の key だけ)。
	// `onFocusSession` は今までどおり呼ばれない。同じ一覧の root の無い行(Other のカード)は既読だけ。
	it('AC-94-7: pressing a row of another group that has a root marks it read and asks for its root window (onOpenRoot with the row key); it never focuses a session', async () => {
		const snap = snapshot();
		const mac = snap.machines[0];
		const find = (key: string) => mac.places.flatMap((p) => p.rows).find((r) => r.key === key) as AgentRow;
		const inRoot = (path: string | null, ...keys: string[]) =>
			keys.map((key) => {
				const found = find(key);
				found.root = path === null ? null : { path, display_path: path.replace('/Users/me', '~') };
				return found;
			});
		mac.roots = [
			rootGroup('/Users/me/work', 'work', inRoot('/Users/me/work', 'terminal:1', 'pid:4102', 'terminal:2', 'pid:4101'), 2),
			rootGroup('/Users/me/work/app', 'app', inRoot('/Users/me/work/app', 'pid:720', 'pid:630'), 0),
			rootGroup(null, 'Other', inRoot(null, 'bg:gamma-bg'), 0),
		];
		const onOpenRoot = vi.fn();
		const { onMarkRead, onFocusSession } = renderView(snap, { onOpenRoot });
		const rooted = ['pid:4102', 'pid:4101', 'pid:720', 'pid:630'];
		for (const key of rooted) {
			expect(screen.queryByTestId(`agent-open-${key}`), `${key} is not in the Vellis group`).toBeNull();
			await fireEvent.click(screen.getByTestId(`agent-row-${key}`));
			expect(onMarkRead).toHaveBeenLastCalledWith(key);
			expect(onOpenRoot).toHaveBeenLastCalledWith(key);
		}
		expect(onMarkRead).toHaveBeenCalledTimes(rooted.length);
		expect(onOpenRoot.mock.calls).toEqual(rooted.map((key) => [key]));
		expect(screen.getByTestId('agent-copy-pid:630')).toBeTruthy();

		await fireEvent.click(screen.getByTestId('agent-row-bg:gamma-bg'));
		expect(onMarkRead).toHaveBeenLastCalledWith('bg:gamma-bg');
		expect(onOpenRoot, 'the row without a root is only marked read').toHaveBeenCalledTimes(rooted.length);
		expect(onFocusSession).not.toHaveBeenCalled();
	});

	// 要件122 で改めた(2026-12-21・区分=仕様の変更に合わせる。根拠=要件122 契約5・6・起案時判断 (c)(j)・AC-122-5): 前の期待= `+N` のボタン
	// (`agent-children-terminal:1`・文字 `+2`)があり、押すまで子の一覧(`agent-children-list-terminal:1`)は無く、押すと 7501 の子の title と
	// 状態の文字(`Reply with ok`・`EU West`・`Needs permission`)が出る。子の無い行に `+N` は無い。
	// 後の期待= `+N` のボタンは無く、押さなくても親の行の下にサブエージェントの行(`agent-subagents-terminal:1`)がいつも出て、種類・説明と状態の印が
	// 読める。子の無い行(terminal:2)には一覧も開閉の印も無い。開閉と 1 行の中身の細かい検査は ./AgentsWindowView.req122.wiring.test.ts。
	it('children: the subagent rows are always shown under their row (no "+N")', () => {
		renderView(snapshot());
		expect(screen.queryByTestId('agent-children-terminal:1')).toBeNull();
		expect(screen.queryByTestId('agent-children-list-terminal:1')).toBeNull();
		expect(screen.queryByTestId('agent-subagents-terminal:2')).toBeNull();
		expect(screen.queryByTestId('agent-twisty-terminal:2')).toBeNull();
		const list = screen.getByTestId('agent-subagents-terminal:1');
		expect(list.textContent).toContain('Reply with ok');
		expect(list.textContent).toContain('test-writer');
		expect(list.textContent).toContain('EU West');
		expect(list.textContent).toContain('●');
		expect(list.textContent).toContain('?');
	});

	// 要件104 で改めた(2026-12-10 由谷承認 1・区分=仕様の変更に合わせる): 帯の 5 時間 / 7 日の % と Estimated の合計の検査を、
	// 「帯に 5 時間枠も Estimated の合計も無い・つながっていれば案内も無い」に置き換えた(要件104 契約1 の 6・7・#987)。週の棒は
	// ./AgentsWindowView.req104.wiring.test.ts が見る(中継の seven_day は `usage_limits` の答えで部品に来る)。行ごとの数字の検査は変えていない。
	it('usage band when connected: no five-hour limit, no Estimated total, no relay note; per-row usage', () => {
		renderView(snapshot());
		expect(screen.queryByTestId('connect-usage')).toBeNull();
		expect(screen.queryByTestId('usage-relay-note')).toBeNull();
		expect(screen.queryByTestId('usage-five-hour')).toBeNull();
		expect(screen.queryByTestId('usage-seven-day')).toBeNull();
		expect(screen.queryByTestId('usage-cost')).toBeNull();
		const band = screen.getByTestId('usage-band').textContent ?? '';
		expect(band).not.toContain('5-hour');
		expect(band).not.toContain('Estimated');
		expect(screen.getByTestId('agent-usage-terminal:1').textContent).toContain('Haiku 5.5');
		expect(screen.getByTestId('agent-usage-terminal:1').textContent).toContain('$0.04');
		expect(screen.getByTestId('agent-usage-pid:630').textContent).toContain('$0.50');
		expect(screen.queryByTestId('agent-usage-terminal:2')).toBeNull();
		expect(screen.queryByTestId('agent-usage-pid:720')).toBeNull();
	});

	// 要件94 段階2b・承認済みの書き換え 1: 「fewer places」の見出しの検査を root の組に置き換えた(契約16)。
	it('AC-94-14: a snapshot with fewer roots draws only those groups, in the given order, with This Mac still on top', () => {
		const scratch = tmuxRow('pid:4101');
		const mac = thisMac([place({ kind: 'tmux' }, 'tmux', [scratch], 0), place({ kind: 'background' }, 'Background', [bgRow], 0)]);
		mac.roots = [rootGroup('/Users/me/work/beta', 'beta', [scratch], 0), rootGroup(null, 'Other', [bgRow], 0)];
		renderView(emptySnapshot({ machines: [mac] }));
		expect(text(screen.getByTestId('agents-machine-name'))).toBe('This Mac');
		expect(rootTitles()).toEqual(['beta (1)', 'Other (1)']);
		expect(screen.queryByTestId('agents-empty')).toBeNull();
		expect(screen.queryByTestId('agent-open-pid:4101')).toBeNull();
	});
});

describe('AC-94-11: a failure keeps the list and says what went wrong', () => {
	it('shows the failure text and the stale marker next to the kept rows', () => {
		// 要件94 段階2b・承認済みの書き換え 1: 残した行の組の見出しを root の組で見る(Rust が付ける roots を足した)
		const kept = tmuxRow('pid:4101');
		const mac = thisMac([place({ kind: 'tmux' }, 'tmux', [kept], 0)]);
		mac.roots = [rootGroup('/Users/me/work/beta', 'beta', [kept], 0)];
		renderView(
			emptySnapshot({
				machines: [mac],
				failure: 'Could not read Claude Code sessions. claude exited with exit code 1: error: unknown command agents',
				stale: true,
				updated_at_ms: NOW - 3 * 60_000,
			})
		);
		expect(screen.getByTestId('agents-failure').textContent).toContain('Could not read Claude Code sessions.');
		expect(screen.getByTestId('agents-failure').textContent).toContain('exit code 1');
		expect(screen.getByTestId('agents-stale').textContent).toContain('Last updated 3 min ago');
		expect(screen.getByTestId('agent-row-pid:4101')).toBeTruthy();
		expect(rootTitles()).toEqual(['beta (1)']);
		expect(screen.queryByTestId('agents-empty')).toBeNull();
	});

	it('claude not found: the message is shown with nothing made up (no empty message either)', () => {
		renderView(emptySnapshot({ failure: 'Claude Code was not found. Searched PATH: /opt/homebrew/bin:/usr/bin', stale: false }));
		expect(screen.getByTestId('agents-failure').textContent).toContain('Claude Code was not found.');
		expect(screen.getByTestId('agents-failure').textContent).toContain('/opt/homebrew/bin');
		expect(screen.queryByTestId('agents-stale')).toBeNull();
		expect(screen.queryByTestId('agents-empty')).toBeNull();
	});
});

describe('AC-94-2: always on top', () => {
	it('the pin reflects alwaysOnTop and asks for the opposite when pressed', async () => {
		const { onToggleAlwaysOnTop } = renderView(emptySnapshot());
		const pin = screen.getByTestId('agents-pin');
		expect(pin.tagName).toBe('BUTTON');
		expect(pin.getAttribute('aria-label')).toBe('Always on Top');
		expect(pin.getAttribute('aria-pressed')).toBe('false');
		await fireEvent.click(pin);
		expect(onToggleAlwaysOnTop).toHaveBeenCalledWith(true);
	});

	it('pressed when alwaysOnTop is true; pressing asks to turn it off', async () => {
		const { onToggleAlwaysOnTop } = renderView(emptySnapshot(), { alwaysOnTop: true });
		const pin = screen.getByTestId('agents-pin');
		expect(pin.getAttribute('aria-pressed')).toBe('true');
		await fireEvent.click(pin);
		expect(onToggleAlwaysOnTop).toHaveBeenCalledWith(false);
	});
});
