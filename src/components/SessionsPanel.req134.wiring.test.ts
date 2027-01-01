/**
 * 要件134 契約6・10(AC-134-6・9)— Sessions のパネルの Background の行の印(component プロジェクト・JSDOM)。
 *
 * ## 配線に求める契約(test-writer の推奨)
 * - 印= `src/components/BackgroundMark.svelte`(タブと同じ部品)。`data-testid="background-mark-<行の key>"`(tmux の行の key は
 *   `tmux:<id>`、エージェントの行と子の行は `agent.key`)。対象= `origin.place === 'background'`(`outside_tmux` を問わない)か
 *   `isAttachedBackground(origin)`
 * - 場所の欄に `Background` の文字がある行(自分の行)では、その文字を `<span data-testid="background-word-<key>"
 *   style:color="var(--color-background-session)">` で包み、印をその先頭に置く。場所の欄の文字(textContent)は変えない
 * - tmux の行(先頭のエージェントが付いている Background)と子の行には、場所の欄が無い(要件111 契約4。既存のテストが `Background` の
 *   文字が無いことを固定している)ので、文字は足さず印だけを出す
 *
 * 実装の前に赤になる理由: 印の要素が無い。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/svelte';

const NOW = 1_797_000_000_000;

function row(key: string, origin: Record<string, unknown>, name = 'fix-tests') {
	return {
		key,
		kind: 'claude',
		origin,
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name,
		cwd: '~/work/vellis',
		session_id: null,
		pid: 4101,
		started_at_ms: NOW - 900_000,
		changed_at_ms: NOW - 60_000,
		msg: null,
		children: [],
		active_children: 0,
		usage: null,
	};
}
type Row = ReturnType<typeof row>;
const attached = (key: string, session: string, name?: string) =>
	row(key, { place: 'tmux', tty: 'ttys003', session, background_id: '029608b3', pane_pid: 51234 }, name);
const inTmux = (key: string, session: string, name?: string) => row(key, { place: 'tmux', tty: 'ttys031', session }, name);

const tmuxRow = (id: string, name: string, agents: Row[]) => ({
	id,
	name,
	title: 'zsh',
	folder: '.',
	opened: 'none',
	activity: NOW / 1000,
	age: '1 min ago',
	path: '/Users/someone/work/vellis',
	agents,
});

let agents: Row[] = [];
let tmuxRows: Array<ReturnType<typeof tmuxRow>> = [];
let remote = false;

vi.mock('$lib/ipc', () => ({
	invoke: async (cmd: string) => {
		if (cmd === 'agent_panel_list')
			return {
				rows: agents,
				rootDisplay: '~/work/vellis',
				home: '/Users/someone',
				remote,
				tmuxAvailable: true,
				claudeFound: true,
				codexFound: true,
				failure: null,
				defaultName: 'vellis',
				worktrees: {},
			};
		if (cmd === 'tmux_list') return { available: true, remote, defaultName: 'vellis', rows: tmuxRows };
		return undefined;
	},
}));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn(async () => undefined) }));
vi.mock('$lib/events', () => ({ listen: vi.fn(async () => () => {}) }));

import SessionsPanel from './SessionsPanel.svelte';
import BackgroundMark from './BackgroundMark.svelte';

const PURPLE = /(^|;)\s*color:\s*var\(--color-background-session\)/;
const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const mark = (key: string) => screen.queryByTestId(`background-mark-${key}`);
const word = (key: string) => screen.queryByTestId(`background-word-${key}`);
const marked = () => [...document.querySelectorAll('[data-testid^="background-mark-"]')].map((el) => el.getAttribute('data-testid')!.slice('background-mark-'.length)).sort();

async function mount(shown: string, rootUri = 'file:///Users/someone/work/vellis') {
	render(SessionsPanel, { props: { rootUri, active: true, onOpenTmux: vi.fn(), onOpenAttach: vi.fn() } as never });
	await waitFor(() => expect(screen.getByTestId(shown)).toBeTruthy());
}

beforeEach(() => {
	agents = [];
	tmuxRows = [];
	remote = false;
});
afterEach(cleanup);

describe('AC-134-6: 自分の行(場所の欄に Background の文字がある行)', () => {
	it('付いていない行・付いている行・印の無いリモートの形の行に出て、ほかの行には出ない', async () => {
		agents = [
			row('pid:1', { place: 'background', tty: null, outside_tmux: true }),
			row('pid:2', { place: 'background', tty: null }),
			attached('pid:3', 'vellis-1'),
			inTmux('pid:4', 'coo', 'Background'),
			row('terminal:5', { place: 'vellis', session_id: 7, label: 'main', root_name: 'vellis', tab_title: 'Background' }),
			row('pid:6', { place: 'app', name: 'iTerm', tty: 'ttys004' }),
		];
		await mount('agents-row-pid:1');
		expect(marked()).toEqual(['pid:1', 'pid:2', 'pid:3']);
	});

	it('印は Background の文字のすぐ前で、文字も印も紫。場所の欄の文字は今のまま', async () => {
		agents = [row('pid:1', { place: 'background', tty: null, outside_tmux: true }), attached('pid:3', 'vellis-1')];
		await mount('agents-row-pid:1');
		for (const [key, place] of [['pid:1', 'Background'], ['pid:3', 'tmux: vellis-1 · Background']]) {
			const cell = screen.getByTestId(`agents-row-${key}`).querySelector('.agents-row-place')!;
			expect(text(cell), key).toBe(place);
			const w = word(key)!;
			expect(cell.contains(w), key).toBe(true);
			expect(text(w), key).toBe('Background');
			expect(w.firstElementChild, key).toBe(mark(key));
			expect(text(mark(key)), 'the mark itself holds no text').toBe('');
			expect(w.getAttribute('style') ?? '', key).toMatch(PURPLE);
			expect(mark(key)!.getAttribute('style') ?? '', key).toMatch(PURPLE);
		}
	});

	it('tmux のセッションの名前が Background でも、紫にするのは後ろの語だけ', async () => {
		agents = [attached('pid:3', 'Background', 'nightly')];
		await mount('agents-row-pid:3');
		const cell = screen.getByTestId('agents-row-pid:3').querySelector('.agents-row-place')!;
		const w = word('pid:3')!;
		expect(text(cell)).toBe('tmux: Background · Background');
		expect(text(w)).toBe('Background');
		const before = document.createRange();
		before.setStart(cell, 0);
		before.setEndBefore(w);
		expect(before.toString().replace(/\s+/g, ' ').trim()).toBe('tmux: Background ·');
	});

	it('Outside tmux の札は残り、紫の語の外にある', async () => {
		agents = [row('pid:1', { place: 'background', tty: null, outside_tmux: true })];
		await mount('agents-row-pid:1');
		const tag = screen.getByTestId('agents-outside-tmux-pid:1');
		expect(text(tag)).toBe('Outside tmux');
		expect(word('pid:1')!.contains(tag)).toBe(false);
	});
});

describe('AC-134-6: tmux のセッションの行と子の行(場所の欄が無い → 印だけ)', () => {
	it('先頭のエージェントが付いている Background の行に出る。ふつうの Claude Code・シェルの行には出ない', async () => {
		tmuxRows = [tmuxRow('$1', 'vellis-1', [attached('pid:3', 'vellis-1')]), tmuxRow('$2', 'coo', [inTmux('pid:4', 'coo')]), tmuxRow('$3', 'shell', [])];
		await mount('tmux-row-$1');
		await waitFor(() => expect(marked()).toEqual(['tmux:$1']));
		const el = screen.getByTestId('tmux-row-$1');
		expect(el.contains(mark('tmux:$1'))).toBe(true);
		expect(text(el), 'no new words in the row (requirement 111)').not.toContain('Background');
		expect(text(el.querySelector('.tmux-row-name'))).toBe('vellis-1');
	});

	it('エージェントが 2 つあるセッションでは、Background のほうの子の行に出る', async () => {
		tmuxRows = [tmuxRow('$1', 'mixed', [attached('pid:3', 'mixed', 'nightly'), inTmux('pid:4', 'mixed', 'direct')])];
		await mount('agents-row-pid:3');
		expect(screen.getByTestId('agents-row-pid:3').contains(mark('pid:3'))).toBe(true);
		expect(mark('pid:4')).toBeNull();
	});
});

describe('AC-134-6・9: ssh の root の窓も同じ・説明と絵はタブと同じ', () => {
	it('ssh の root の窓の行にも出る', async () => {
		remote = true;
		agents = [row('remote:mini:pid:1', { place: 'background', tty: null })];
		tmuxRows = [tmuxRow('$1', 'dev', [attached('remote:mini:pid:3', 'dev')])];
		await mount('agents-row-remote:mini:pid:1', 'ssh://mini/home/someone/w');
		await waitFor(() => expect(marked()).toEqual(['remote:mini:pid:1', 'tmux:$1']));
	});

	it('行の印は 12px で、説明・読み上げの名前・線の絵が BackgroundMark と同じ', async () => {
		agents = [row('pid:1', { place: 'background', tty: null })];
		await mount('agents-row-pid:1');
		const el = mark('pid:1')!;
		expect([el.getAttribute('role'), el.getAttribute('aria-label'), el.getAttribute('title')]).toEqual(['img', 'Background session', 'Background session']);
		expect(el.querySelector('svg')!.getAttribute('width')).toBe('12');
		const { container } = render(BackgroundMark, { props: { size: 14 } as never });
		const paths = (root: Element) => [...root.querySelectorAll('svg path')].map((p) => p.getAttribute('d'));
		expect(paths(el).length).toBeGreaterThan(0);
		expect(paths(container)).toEqual(paths(el));
	});
});
