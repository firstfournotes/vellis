/**
 * Issue #1155 — ssh の root の窓の Sessions のパネル(`SessionsPanel.svelte`)で、tmux の行の名前を整えて見せる。
 * component プロジェクト・JSDOM。test-writer 2026-12-24。
 *
 * ## 契約(このファイルが固定するもの)
 * - AC1: ssh の root の窓の tmux の行の名前(`.tmux-row-name`)= `sanitizeUntrustedText(<生の名前>)`(`$lib/untrusted-text`。#1048 の双子)。
 *   向きを変える文字・見えない文字・制御文字は落ち、絵文字をつなぐ ZWJ は残る。行のほかの文字・属性にも生の名前は出ない
 * - AC2: 操作の対象は生の名前のまま。行を押す・Open= `onOpenTmux(<生>, false, <host>)`・Open and Detach Others= `(<生>, true, <host>)`・
 *   End Session…= `tmux_kill_session { session: <生>, remote: true }`
 * - AC3: 整えると同じ見た目になる 2 つのセッションは 2 行とも残り、それぞれ自分の生の名前に当たる
 * - AC4: End Session… のシートの本文= `endSessionMessage(sanitizeUntrustedText(<生>))`
 * - AC5: エージェントの名前(`.session-agent-name`)は、整えて見せているセッション名と同じなら出さない。違えば今のまま出す
 * - AC6: 手元の root の窓は、#1155 では変えない(main の振る舞いのまま)。main では #1080 から、行の名前= `sanitizeUntrustedText(<生>)`・シートの本文=
 *   `endSessionMessage(sanitizeUntrustedText(<生>))`・整えたセッション名と同じエージェントの名前は出さない(違えば出す)。操作の対象は生の名前のまま
 *   (main の取り込みで合わせた 2026-12-25。それまでの期待= #1080 が入る前の土台の「どれも生の名前のまま」)
 *
 * 見えない文字はソースではすべて \u の形で書く。
 *
 * ## 赤/緑の見込み(#1080 が入る前の土台で書いたときのもの)
 * 実装の前は、AC1(印を含む名前)・AC3 の見た目・AC4・AC5(同じ名前)が赤。AC1 の「変わらない名前」・AC2・AC3 の操作・AC5(違う名前)・
 * 子の行・AC6 は今も緑(表示を直すときに、操作の対象と手元の窓まで変えないための見張り)。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';

type AnyRow = Record<string, unknown> & { key: string; name: string };

const NOW = 1_796_900_000_000;

let agentListing: Record<string, unknown>;
let tmuxListing: Record<string, unknown>;
const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];
const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (cmd === 'agent_panel_list') return JSON.parse(JSON.stringify(agentListing));
	if (cmd === 'tmux_list') return JSON.parse(JSON.stringify(tmuxListing));
	if (cmd === 'tmux_kill_session') return null;
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

const dialog = vi.fn(async (_message: string, _options?: Record<string, unknown>): Promise<unknown> => 'Cancel');
vi.mock('@tauri-apps/plugin-dialog', () => ({
	message: (...args: unknown[]) => dialog(...(args as [string, Record<string, unknown>?])),
	ask: vi.fn(async () => true),
	confirm: vi.fn(async () => true),
	open: vi.fn(async () => null),
	save: vi.fn(async () => null),
}));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => undefined), emit: vi.fn(async () => undefined) }));
vi.mock('$lib/events', () => ({ listen: vi.fn(async () => () => undefined) }));

import SessionsPanel from './SessionsPanel.svelte';
import { END_SESSION_BUTTON, END_SESSION_CANCEL, END_SESSION_TITLE, endSessionMessage } from '$lib/tmux-panel';
import { sanitizeUntrustedText } from '$lib/untrusted-text';

const SSH_ROOT = 'ssh://mini/srv/u/vellis';
const LOCAL_ROOT = 'file:///Users/someone/work/vellis';
const HOST = 'mini';

/** 集計<RLO>png: 生のまま出すと別の名前に見える(Issue #1155 の例)。 */
const RLO_RAW = '\u96C6\u8A08\u202Epng';
const RLO_CLEAN = '\u96C6\u8A08png';
/** 整えると同じ `build` になる 2 つの名前。 */
const TWIN_PLAIN = 'build';
const TWIN_ZWSP = 'bu\u200Bild';

/** [何を含むか, 生の名前, 画面に出る名前] */
const MARKED: Array<[string, string, string]> = [
	['a right-to-left override (U+202E)', RLO_RAW, RLO_CLEAN],
	['isolates (U+2066, U+2069)', '\u2066main\u2069-1', 'main-1'],
	['LRM, RLM and ALM', 'a\u200Eb\u200Fc\u061Cd', 'abcd'],
	['a zero-width space (U+200B)', TWIN_ZWSP, 'build'],
	['a BOM, a word joiner and a soft hyphen', '\uFEFFre\u2060lea\u00ADse', 'release'],
	['a ZWNJ and a ZWJ between Latin letters', 'no\u200Ct\u200Des', 'notes'],
	['control characters (ESC, BEL, DEL, C1)', 'de\u001B[31mp\u0007l\u007Fo\u009By', 'de[31mploy'],
];

const UNCHANGED: Array<[string, string]> = [
	['ASCII', 'vellis-2'],
	['Japanese with a space', '\u96C6\u8A08 \u30E1\u30E2'],
	['an emoji joined by a ZWJ', '\u{1F469}\u200D\u{1F4BB} work'],
];

function agent(key: string, session: string, name: string, over: Record<string, unknown> = {}): AnyRow {
	return {
		key,
		kind: 'claude',
		origin: { place: 'tmux', tty: null, session },
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name,
		cwd: '/srv/u/vellis',
		session_id: null,
		pid: 5101,
		started_at_ms: NOW - 900_000,
		changed_at_ms: NOW - 60_000,
		msg: null,
		children: [],
		active_children: 0,
		usage: null,
		...over,
	};
}

function tmuxRow(id: string, name: string, agents: AnyRow[] = [], over: Record<string, unknown> = {}) {
	return {
		id,
		name,
		title: agents.length === 0 ? 'zsh' : null,
		folder: '.',
		opened: 'none',
		activity: 1_796_899_990,
		age: '1 min ago',
		path: '/srv/u/vellis',
		agents,
		...over,
	};
}

type TmuxRow = ReturnType<typeof tmuxRow>;

function useLists(where: 'remote' | 'local', rows: TmuxRow[]) {
	const remote = where === 'remote';
	agentListing = {
		rows: rows.flatMap((row) => row.agents),
		rootDisplay: remote ? '/srv/u/vellis' : '~/work/vellis',
		home: remote ? '/home/u' : '/Users/someone',
		remote,
		tmuxAvailable: true,
		claudeFound: true,
		codexFound: true,
		failure: null,
		defaultName: 'vellis',
		worktrees: {},
	};
	tmuxListing = remote
		? { available: true, remote: true, host: HOST, home: '/home/u', defaultName: 'vellis', rows }
		: { available: true, remote: false, defaultName: 'vellis', rows };
}

async function settled() {
	for (let i = 0; i < 4; i++) {
		await tick();
		await Promise.resolve();
	}
}

/** The panel of a window with these tmux rows, after its first read. windowFocused: false = no periodic read. */
async function mount(where: 'remote' | 'local', rows: TmuxRow[]) {
	useLists(where, rows);
	const onOpenTmux = vi.fn();
	render(SessionsPanel, {
		props: { rootUri: where === 'remote' ? SSH_ROOT : LOCAL_ROOT, active: true, windowFocused: false, onOpenTmux, onOpenAttach: vi.fn() } as never,
	});
	for (const row of rows) await waitFor(() => expect(screen.getByTestId(`tmux-row-${row.id}`)).toBeTruthy());
	await settled();
	return { onOpenTmux };
}

const rowEl = (id: string) => screen.getByTestId(`tmux-row-${id}`);
/** The exact text (not trimmed: a leftover mark must not hide). */
const shownName = (id: string) => rowEl(id).querySelector('.tmux-row-name')?.textContent;
const shownAgentName = (id: string) => rowEl(id).querySelector('.session-agent-name')?.textContent ?? null;

const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];

async function chooseInMenu(id: string, label: string) {
	await fireEvent.contextMenu(rowEl(id));
	await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(3));
	const item = menuItems().find((el) => el.textContent?.trim() === label);
	expect(item, `menu item ${label}`).toBeDefined();
	await fireEvent.click(item!);
	await settled();
}

const kills = () => calls.filter((c) => c.cmd === 'tmux_kill_session').map((c) => c.args);

beforeEach(() => {
	localStorage.clear();
	calls.length = 0;
	invoke.mockClear();
	dialog.mockReset();
	dialog.mockResolvedValue('Cancel');
});

afterEach(() => cleanup());

describe('Issue #1155 AC1: an ssh root window — a tmux row shows its name through sanitizeUntrustedText', () => {
	it.each(MARKED)('%s: the marks are not shown', async (_label, raw, clean) => {
		expect(sanitizeUntrustedText(raw), 'the expectation is what sanitizeUntrustedText answers').toBe(clean);
		await mount('remote', [tmuxRow('$1', raw)]);
		expect(shownName('$1')).toBe(clean);
		expect(rowEl('$1').outerHTML, 'the raw name is nowhere in the row (text or attribute)').not.toContain(raw);
	});

	it.each(UNCHANGED)('%s: shown as it is', async (_label, raw) => {
		expect(sanitizeUntrustedText(raw)).toBe(raw);
		await mount('remote', [tmuxRow('$1', raw)]);
		expect(shownName('$1')).toBe(raw);
	});

	it('a session that holds agents (one, and two with child rows) too; the child rows keep their agents’ names', async () => {
		const solo = agent('remote:mini:pid:5101', RLO_RAW, 'fix-login');
		const a = agent('remote:mini:pid:5201', TWIN_ZWSP, 'pair-a', { pid: 5201 });
		const b = agent('remote:mini:pid:5301', TWIN_ZWSP, 'pair-b', { pid: 5301 });
		await mount('remote', [tmuxRow('$1', RLO_RAW, [solo]), tmuxRow('$2', TWIN_ZWSP, [a, b])]);
		expect(shownName('$1')).toBe(RLO_CLEAN);
		expect(shownName('$2')).toBe('build');
		for (const child of [a, b]) {
			expect(screen.getByTestId(`agents-row-${child.key}`).querySelector('.agents-row-name')?.textContent).toBe(child.name);
		}
	});
});

describe('Issue #1155 AC2: an ssh root window — what is acted on is the raw name', () => {
	it.each(MARKED)('%s: a press, Open, Open and Detach Others and End Session…', async (_label, raw) => {
		dialog.mockResolvedValue(END_SESSION_BUTTON);
		const { onOpenTmux } = await mount('remote', [tmuxRow('$1', raw)]);

		await fireEvent.click(rowEl('$1'));
		await settled();
		await chooseInMenu('$1', 'Open');
		await chooseInMenu('$1', 'Open and Detach Others');
		expect(onOpenTmux.mock.calls).toEqual([
			[raw, false, HOST],
			[raw, false, HOST],
			[raw, true, HOST],
		]);

		await chooseInMenu('$1', 'End Session…');
		await waitFor(() => expect(kills()).toEqual([{ session: raw, remote: true }]));
	});
});

describe('Issue #1155 AC3: two sessions that look the same once sanitized', () => {
	const twins = () => [tmuxRow('$1', TWIN_PLAIN), tmuxRow('$2', TWIN_ZWSP)];

	it('both rows stay, with the same shown name', async () => {
		await mount('remote', twins());
		expect(document.querySelectorAll('[data-testid^="tmux-row-$"]')).toHaveLength(2);
		expect([shownName('$1'), shownName('$2')]).toEqual(['build', 'build']);
	});

	it('each row opens and ends its own session', async () => {
		dialog.mockResolvedValue(END_SESSION_BUTTON);
		const { onOpenTmux } = await mount('remote', twins());
		for (const id of ['$1', '$2']) {
			await fireEvent.click(rowEl(id));
			await settled();
		}
		expect(onOpenTmux.mock.calls).toEqual([
			[TWIN_PLAIN, false, HOST],
			[TWIN_ZWSP, false, HOST],
		]);
		await chooseInMenu('$2', 'End Session…');
		await waitFor(() => expect(kills()).toEqual([{ session: TWIN_ZWSP, remote: true }]));
		await chooseInMenu('$1', 'End Session…');
		await waitFor(() =>
			expect(kills()).toEqual([
				{ session: TWIN_ZWSP, remote: true },
				{ session: TWIN_PLAIN, remote: true },
			])
		);
	});
});

describe('Issue #1155 AC4: an ssh root window — the sheet of End Session…', () => {
	it.each(MARKED)('%s: the sheet names the sanitized name, the raw one is ended', async (_label, raw, clean) => {
		dialog.mockResolvedValue(END_SESSION_BUTTON);
		await mount('remote', [tmuxRow('$1', raw)]);
		await chooseInMenu('$1', 'End Session…');
		await waitFor(() => expect(dialog).toHaveBeenCalledTimes(1));
		const [text, options] = dialog.mock.calls[0]!;
		expect(text).toBe(endSessionMessage(clean));
		expect(options).toEqual({ title: END_SESSION_TITLE, kind: 'warning', buttons: { ok: END_SESSION_BUTTON, cancel: END_SESSION_CANCEL } });
		await waitFor(() => expect(kills()).toEqual([{ session: raw, remote: true }]));
	});
});

describe('Issue #1155 AC5: an ssh root window — the agent’s name beside the session’s', () => {
	it('is not shown when it is the shown (sanitized) session name', async () => {
		await mount('remote', [
			tmuxRow('$1', RLO_RAW, [agent('remote:mini:pid:5101', RLO_RAW, RLO_CLEAN)]),
			tmuxRow('$2', TWIN_ZWSP, [
				agent('remote:mini:pid:5201', TWIN_ZWSP, 'build', { pid: 5201, started_at_ms: NOW }),
				agent('remote:mini:pid:5301', TWIN_ZWSP, 'other', { pid: 5301 }),
			]),
		]);
		expect(shownAgentName('$1'), 'one agent').toBeNull();
		expect(shownAgentName('$2'), 'two agents: the leading one').toBeNull();
	});

	it('is still shown when it differs from the shown session name', async () => {
		await mount('remote', [tmuxRow('$1', RLO_RAW, [agent('remote:mini:pid:5101', RLO_RAW, 'fix-login')])]);
		expect(shownAgentName('$1')).toBe('fix-login');
	});
});

describe('Issue #1155 AC6: this Mac’s window stays as Issue #1080 made it (sanitized to show, raw to act on)', () => {
	it.each(MARKED)('%s: the row and the sheet have the sanitized name, the actions the raw one', async (_label, raw, clean) => {
		dialog.mockResolvedValue(END_SESSION_BUTTON);
		const { onOpenTmux } = await mount('local', [tmuxRow('$1', raw)]);
		expect(shownName('$1')).toBe(clean);
		await fireEvent.click(rowEl('$1'));
		expect(onOpenTmux.mock.calls).toEqual([[raw, false]]);
		await chooseInMenu('$1', 'End Session…');
		await waitFor(() => expect(kills()).toEqual([{ session: raw }]));
		expect(dialog.mock.calls[0]![0]).toBe(endSessionMessage(clean));
	});

	it('an agent’s name that is the shown (sanitized) session name is not shown', async () => {
		await mount('local', [tmuxRow('$1', RLO_RAW, [agent('pid:5101', RLO_RAW, RLO_CLEAN)])]);
		expect(shownName('$1')).toBe(RLO_CLEAN);
		expect(shownAgentName('$1')).toBeNull();
	});

	it('an agent’s name that differs from the shown session name is still shown', async () => {
		await mount('local', [tmuxRow('$1', RLO_RAW, [agent('pid:5101', RLO_RAW, 'fix-login')])]);
		expect(shownName('$1')).toBe(RLO_CLEAN);
		expect(shownAgentName('$1')).toBe('fix-login');
	});
});
