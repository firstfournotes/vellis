/**
 * 要件110 ステージ2(リモートの行の End Session…)の受け入れテスト — 画面の側の共通の関数
 * (docs/requirements/req-110.md 契約9・AC-110-7。Rust の側= src-tauri/tests/acceptance_req110e.rs。部品の側= AgentSessionsPanel.req110.wiring.test.ts・
 * AgentsWindowView.req110.wiring.test.ts の「stage 2」の節)。
 *
 * ## 実装への契約(test-writer 2026-12-19。implementer はこれに従う)
 * - `agentEndState(row, { remote: true })` は `agentEndState(row)` と同じ答え(リモートの行も手元と同じ決まり。tmux・Background は押せる。
 *   tmux の外の対話・アプリ・Vellis の行は手元と同じ理由で灰色。終わらせている途中は END_SESSION_IN_PROGRESS)。
 * - `endAgentRow(row, handlers, { remote: true })` は手元と同じ: 同じシート → End Session のときだけ `invoke('agents_end_session', { key: row.key })`。
 *   ホスト・ペイン・id はページから送らない(ホストは Rust が窓の状態・行のマシンから決める= 契約9)。
 * - `END_SESSION_REMOTE_UNAVAILABLE`('Ending a session on another machine is not available yet.')は廃する(画面のどこにも出さない)。
 *   `options.remote` の引数は残してよい(部品はこれまでどおり渡す)。
 * - 赤の源(実装の前): agent-end.ts がリモートの行を灰色にし(END_SESSION_REMOTE_UNAVAILABLE)、invoke しない。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let respond: (cmd: string, args?: Record<string, unknown>) => unknown = () => ({ action: 'ended' });
const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => respond(cmd, args));
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

const dialog = vi.fn(async (_message: string, _options?: Record<string, unknown>): Promise<unknown> => 'Cancel');
vi.mock('@tauri-apps/plugin-dialog', () => ({
	message: (...args: unknown[]) => dialog(...(args as [string, Record<string, unknown>?])),
	ask: vi.fn(async () => true),
	confirm: vi.fn(async () => true),
	open: vi.fn(async () => null),
	save: vi.fn(async () => null),
}));

import { CANNOT_END_OTHER_MESSAGE, END_AGENT_SESSION_TITLE, END_SESSION_IN_PROGRESS, agentEndState, cannotEndMessage, endAgentRow, endAgentSessionMessage } from './agent-end';
import { agentRowMenuItems } from './agent-row-menu';
import type { AgentRow, Origin } from './snapshot';
import { END_SESSION_BUTTON, END_SESSION_CANCEL } from '$lib/tmux-panel';

const NOW = 1_797_100_000_000;

function row(key: string, origin: Origin, over: Partial<AgentRow> = {}): AgentRow {
	return {
		key,
		kind: 'claude',
		origin,
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name: 'fix-tests',
		cwd: '~/w/proj',
		session_id: null,
		pid: 2380,
		started_at_ms: NOW - 900_000,
		changed_at_ms: NOW - 60_000,
		msg: null,
		children: [],
		active_children: 0,
		usage: null,
		root: { path: '/home/someone/w/proj', display_path: '~/w/proj' },
		...over,
	};
}

// リモートの行(tty は無い)。key は Rust の remote_row_key の形。
const R_TMUX = row('remote:mini:pid:2380', { place: 'tmux', tty: null, session: 'dev' });
const R_TMUX_BG = row('remote:mini:bg:029608b3', { place: 'tmux', tty: null, session: 'vellis-1', background_id: '029608b3', pane_pid: 2360 }, { name: 'nightly', pid: null });
const R_TMUX_BG_VIEW = row(
	'remote:mini:bg:5f1c2d3e',
	{ place: 'tmux', tty: null, session: 'notes', background_id: '5f1c2d3e', pane_pid: 2361, client: 'agent_view' },
	{ name: 'weekly digest', pid: null }
);
const R_BG = row('remote:mini:bg:7a7b7c7d', { place: 'background', tty: null }, { name: 'monthly', pid: null });
const R_BG_OUTSIDE = row('remote:mini:bg:7a7b7c7e', { place: 'background', tty: null, outside_tmux: true }, { name: 'yearly', pid: null });
const R_OTHER = row('remote:mini:pid:2390', { place: 'other', tty: null }, { name: 'elsewhere' });
const R_APP = row('remote:mini:pid:2400', { place: 'app', name: 'iTerm', tty: null }, { name: 'mako' });

const R_ENDABLE = [R_TMUX, R_TMUX_BG, R_TMUX_BG_VIEW, R_BG, R_BG_OUTSIDE];

beforeEach(() => {
	respond = () => ({ action: 'ended' });
	invoke.mockClear();
	dialog.mockReset();
	dialog.mockResolvedValue('Cancel');
});

afterEach(() => vi.useRealTimers());

const endCalls = () => invoke.mock.calls.filter(([cmd]) => cmd === 'agents_end_session');

describe('AC-110-7: rows of another machine are ended by the same rules as rows of this Mac', () => {
	it('tmux, tmux · Background and Background rows of another machine can be ended (no reason)', () => {
		for (const r of R_ENDABLE) expect(agentEndState(r, { remote: true }), r.key).toEqual({ enabled: true, reason: null });
	});

	it('an interactive row outside tmux on another machine is greyed with the same reason as on this Mac', () => {
		expect(agentEndState(R_OTHER, { remote: true })).toEqual({ enabled: false, reason: CANNOT_END_OTHER_MESSAGE });
		expect(agentEndState(R_APP, { remote: true })).toEqual({ enabled: false, reason: cannotEndMessage('iTerm') });
	});

	it('the row menu of another machine’s row: End Session… is enabled (tmux, Background) or greyed with the local reason (outside tmux)', () => {
		for (const r of R_ENDABLE) {
			const end = agentRowMenuItems(r, { remote: true }).find((item) => item.action === 'end');
			expect(end, r.key).toBeDefined();
			expect([end!.enabled, end!.reason], r.key).toEqual([true, null]);
		}
		const other = agentRowMenuItems(R_OTHER, { remote: true }).find((item) => item.action === 'end');
		expect([other!.enabled, other!.reason]).toEqual([false, CANNOT_END_OTHER_MESSAGE]);
	});

	it('End Session on another machine’s row: the same sheet, then only the key goes to Rust (no host, pane or id)', async () => {
		dialog.mockResolvedValue(END_SESSION_BUTTON);
		for (const r of R_ENDABLE) {
			invoke.mockClear();
			dialog.mockClear();
			await endAgentRow(r, {}, { remote: true });
			expect(dialog, r.key).toHaveBeenCalledTimes(1);
			expect(dialog.mock.calls[0]).toEqual([
				endAgentSessionMessage(r),
				{ title: END_AGENT_SESSION_TITLE, kind: 'warning', buttons: { ok: END_SESSION_BUTTON, cancel: END_SESSION_CANCEL } },
			]);
			expect(endCalls(), r.key).toEqual([['agents_end_session', { key: r.key }]]);
		}
	});

	it('Cancel on another machine’s row: nothing is sent', async () => {
		await endAgentRow(R_TMUX, {}, { remote: true });
		expect(dialog).toHaveBeenCalledTimes(1);
		expect(endCalls()).toHaveLength(0);
	});

	it('a row outside tmux on another machine: no sheet, nothing is sent', async () => {
		dialog.mockResolvedValue(END_SESSION_BUTTON);
		await endAgentRow(R_OTHER, {}, { remote: true });
		await endAgentRow(R_APP, {}, { remote: true });
		expect(dialog).not.toHaveBeenCalled();
		expect(endCalls()).toHaveLength(0);
	});

	it('a failure on another machine is one line, and the lists are read again', async () => {
		dialog.mockResolvedValue(END_SESSION_BUTTON);
		respond = () => ({ action: 'notice', text: 'Could not connect to mini.' });
		const onNotice = vi.fn();
		const onRefresh = vi.fn();
		await endAgentRow(R_BG, { onNotice, onRefresh }, { remote: true });
		expect(onNotice.mock.calls).toEqual([['Could not connect to mini.']]);
		expect(onRefresh).toHaveBeenCalledTimes(1);
	});

	it('while another machine’s row is being ended, End Session… is greyed with "Ending this session…"', async () => {
		dialog.mockResolvedValue(END_SESSION_BUTTON);
		let release!: (value: unknown) => void;
		respond = () => new Promise((res) => (release = res));
		const pending = endAgentRow(R_TMUX, {}, { remote: true });
		await vi.waitFor(() => expect(endCalls()).toHaveLength(1));
		expect(agentEndState(R_TMUX, { remote: true })).toEqual({ enabled: false, reason: END_SESSION_IN_PROGRESS });
		release({ action: 'ended' });
		await pending;
		expect(agentEndState(R_TMUX, { remote: true })).toEqual({ enabled: true, reason: null });
	});
});

describe('AC-110-7: the stage 1 words for another machine are gone', () => {
	const SRC = resolve(__dirname, '../..');
	function sources(dir: string): string[] {
		const out: string[] = [];
		for (const name of readdirSync(dir)) {
			const path = join(dir, name);
			if (statSync(path).isDirectory()) out.push(...sources(path));
			else if (/\.(ts|svelte)$/.test(name) && !/\.test\.ts$|\.testkit\.ts$/.test(name)) out.push(path);
		}
		return out;
	}

	it('"Ending a session on another machine is not available yet." is nowhere in the front end, and END_SESSION_REMOTE_UNAVAILABLE is gone', () => {
		const files = sources(SRC);
		expect(files.length).toBeGreaterThan(10);
		for (const file of files) {
			const text = readFileSync(file, 'utf8');
			expect(text.includes('Ending a session on another machine is not available yet.'), relative(SRC, file)).toBe(false);
			expect(text.includes('END_SESSION_REMOTE_UNAVAILABLE'), relative(SRC, file)).toBe(false);
		}
	});
});
