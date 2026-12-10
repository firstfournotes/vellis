/**
 * Issue #963(要件94 の試用の直し)の受け入れテスト — Agents の窓の tmux の組の行の場所の欄に tmux のセッション名を出す(component プロジェクト・JSDOM)。
 * 由谷の決定(2026-12-08): 表示は `<セッション名> · <tty>`(例 `coo · ttys003`)。tty が無ければ `coo` だけ(リモート)。セッション名が分からなければ
 * 今までどおり tty だけ。Copy の文(cwd + 場所)にもセッション名が入る。Rust の側は src-tauri/tests/acceptance_issue963.rs。
 *
 * ## 実装が満たすべき形
 * - `$lib/agents/snapshot` の `Origin` の tmux は `{ place: 'tmux'; tty: string | null; session?: string | null }`
 *   (Rust の JSON は、名前が分からない(None)とき `session` の鍵を出さない=`{ place: 'tmux', tty }` のまま。分かるときだけ
 *   `session: '<名前>'` が付く。だから TS の型は省略可。部品は鍵が無い(undefined)ときも `null` のときも「名前なし」として扱う)
 * - `AgentsWindowView.svelte` の場所の文字(`agent-place-<key>`)と Copy の文が、上の決まりで session を出す。区切りは ` · `(U+00B7 の前後に空白)
 * - Vellis の組・ほかの組(App・Background・Other)の行の表示は変えない
 *
 * 要件94 段階2b・承認済みの書き換え 3(2026-12-09 由谷の「確認」): 行の場所の欄の先頭に場所の名前が付く(契約16 (t3))。場所の欄を完全一致で
 * 見ている検査を `tmux · coo · ttys003`・`Vellis · work › Terminal`・`iTerm · ttys006`・`Other · ttys008` の形に直した(セッション名の決まりは変えない)。
 * Copy の文に区切り ` · ` が無いことを見ていた 2 か所は、場所の名前の後にも ` · ` が入るため、場所の行が `tmux · <tty>` と完全一致することで
 * 「セッション名が入らない」を見る形にした。
 *
 * ## 赤の源
 * 今の部品は tmux の行に tty だけを出すので、`coo · ttys003`・`coo` の期待が外れて赤(描画自体は通る)。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';

import AgentsWindowView from './AgentsWindowView.svelte';
import type { AgentRow, AgentsSnapshot, MachineGroup, PlaceGroup, RemoteInfo } from '$lib/agents/snapshot';

const NOW = 1_796_500_000_000;
const DOT = '·';

function emptySnapshot(over: Partial<AgentsSnapshot> = {}): AgentsSnapshot {
	return {
		machines: [{ name: 'This Mac', places: [], remote: null }],
		waiting_count: 0,
		usage: { connected: false, five_hour: null, seven_day: null, by_session: {} },
		failure: null,
		stale: false,
		updated_at_ms: NOW - 3_000,
		generated_at_ms: NOW,
		...over,
	};
}

function row(key: string, over: Partial<AgentRow> = {}): AgentRow {
	return {
		key,
		kind: 'claude',
		origin: { place: 'tmux', tty: 'ttys003', session: 'coo' } as AgentRow['origin'],
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name: key.split(':').pop() ?? key,
		cwd: '~/work/beta',
		session_id: null,
		pid: 4101,
		started_at_ms: NOW - 900_000,
		changed_at_ms: NOW - 60_000,
		msg: null,
		children: [],
		active_children: 0,
		usage: null,
		...over,
	};
}

const tmuxOrigin = (tty: string | null, session?: string | null) =>
	(session === undefined ? { place: 'tmux', tty } : { place: 'tmux', tty, session }) as AgentRow['origin'];

function place(kind: PlaceGroup['kind'], title: string, rows: AgentRow[], waiting = 0): PlaceGroup {
	return { kind, title, waiting, rows };
}

function machine(name: string, places: PlaceGroup[], remote: RemoteInfo | null): MachineGroup {
	return { name, places, remote };
}

function snapshot(): AgentsSnapshot {
	return emptySnapshot({
		machines: [
			machine(
				'This Mac',
				[
					place({ kind: 'vellis' }, 'Vellis', [
						row('terminal:1', {
							origin: { place: 'vellis', session_id: 1, label: 'main', root_name: 'work', tab_title: 'Terminal' },
							pid: 1500,
						}),
					]),
					place({ kind: 'app', name: 'iTerm' }, 'iTerm', [row('pid:630', { origin: { place: 'app', name: 'iTerm', tty: 'ttys006' }, pid: 630 })]),
					place({ kind: 'tmux' }, 'tmux', [
						row('pid:4101', { origin: tmuxOrigin('ttys003', 'coo'), pid: 4101 }),
						row('pid:4102', { origin: tmuxOrigin('ttys004', null), pid: 4102, cwd: '~/work/gamma' }),
						row('pid:4103', { origin: tmuxOrigin('ttys005'), pid: 4103, cwd: '~/work/delta' }),
						row('pid:4104', { origin: tmuxOrigin(null, 'my session'), pid: 4104, cwd: '~/work/epsilon' }),
					]),
					place({ kind: 'other' }, 'Other', [row('pid:700', { origin: { place: 'other', tty: 'ttys008' }, pid: 700 })]),
				],
				null
			),
			machine(
				'mac-mini',
				[
					place({ kind: 'tmux' }, 'tmux', [
						row('remote:mac-mini:pid:6600', { origin: tmuxOrigin(null, 'coo'), pid: 6600, cwd: '~/projects/render-farm' }),
						row('remote:mac-mini:pid:6601', { origin: tmuxOrigin(null, null), pid: 6601, cwd: '~/projects/scraper' }),
					]),
				],
				{ phase: { kind: 'ok' }, stale: false, as_of_ms: NOW - 5_000 }
			),
		],
	});
}

function renderView(snap: AgentsSnapshot) {
	const onMarkRead = vi.fn();
	const onFocusSession = vi.fn();
	const utils = render(AgentsWindowView, {
		props: {
			snapshot: snap,
			alwaysOnTop: false,
			nowMs: NOW,
			onToggleAlwaysOnTop: vi.fn(),
			onFocusSession,
			onMarkRead,
			sshHosts: null,
			onLoadSshHosts: vi.fn(),
			onSetRemoteHosts: vi.fn(),
		} as never,
	});
	return { ...utils, onMarkRead, onFocusSession };
}

const text = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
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

describe('Issue #963: a tmux row shows its tmux session name in the place column', () => {
	it('This Mac: "<session> · <tty>"; no session → the tty as before; no tty → the session alone', () => {
		renderView(snapshot());
		// 要件94 段階2b・承認済みの書き換え 3: 先頭に場所の名前 `tmux · `
		expect(placeOf('pid:4101')).toBe(`tmux ${DOT} coo ${DOT} ttys003`);
		expect(placeOf('pid:4102')).toBe(`tmux ${DOT} ttys004`);
		expect(placeOf('pid:4103')).toBe(`tmux ${DOT} ttys005`);
		expect(placeOf('pid:4104')).toBe(`tmux ${DOT} my session`);
	});

	// 要件94 段階2b・承認済みの書き換え 3: リモートの行も先頭に場所の名前(tty は無い → セッション名だけ・無ければ場所の名前だけ)
	it('a remote tmux row (no tty) shows the place name and the session; without one only the place name', () => {
		renderView(snapshot());
		expect(placeOf('remote:mac-mini:pid:6600')).toBe(`tmux ${DOT} coo`);
		expect(placeOf('remote:mac-mini:pid:6601')).toBe('tmux');
	});

	it('the other places do not change: Vellis shows its root › tab, the others their tty', () => {
		renderView(snapshot());
		// 要件94 段階2b・承認済みの書き換え 3: 先頭に場所の名前(`Vellis · ` / `iTerm · ` / `Other · `)
		expect(placeOf('terminal:1')).toBe(`Vellis ${DOT} work › Terminal`);
		expect(placeOf('pid:630')).toBe(`iTerm ${DOT} ttys006`);
		expect(placeOf('pid:700')).toBe(`Other ${DOT} ttys008`);
		for (const key of ['terminal:1', 'pid:630', 'pid:700']) {
			expect(placeOf(key), `${key} has no session name`).not.toContain('coo');
		}
	});
});

describe('Issue #963: Copy holds the session name too (cwd + place)', () => {
	it('This Mac tmux row: the copied text has the cwd and "coo · ttys003"', async () => {
		const writeText = mockClipboard();
		const { onFocusSession } = renderView(snapshot());
		await fireEvent.click(screen.getByTestId('agent-row-pid:4101'));
		await fireEvent.click(screen.getByTestId('agent-copy-pid:4101'));
		expect(writeText).toHaveBeenCalledTimes(1);
		const copied = writeText.mock.calls[0][0];
		expect(copied).toContain('~/work/beta');
		expect(copied).toContain(`tmux ${DOT} coo ${DOT} ttys003`);
		expect(onFocusSession).not.toHaveBeenCalled();
	});

	it('remote tmux row: the copied text has the cwd and the session name', async () => {
		const writeText = mockClipboard();
		renderView(snapshot());
		await fireEvent.click(screen.getByTestId('agent-row-remote:mac-mini:pid:6600'));
		await fireEvent.click(screen.getByTestId('agent-copy-remote:mac-mini:pid:6600'));
		expect(writeText).toHaveBeenCalledTimes(1);
		const copied = writeText.mock.calls[0][0];
		expect(copied).toContain('~/projects/render-farm');
		expect(copied).toContain('coo');
	});

	it('a tmux row without a session copies the tty as before', async () => {
		const writeText = mockClipboard();
		renderView(snapshot());
		await fireEvent.click(screen.getByTestId('agent-row-pid:4102'));
		await fireEvent.click(screen.getByTestId('agent-copy-pid:4102'));
		const copied = writeText.mock.calls[0][0];
		expect(copied).toContain('~/work/gamma');
		// 要件94 段階2b・承認済みの書き換え 3: 場所の名前の後にも ` · ` が入るので、「区切りが無い」でなく「場所の行が `tmux · ttys004` そのもの」で見る
		expect(copied.split('\n')).toContain(`tmux ${DOT} ttys004`);
		expect(copied).not.toContain('null');
	});

	it('a tmux row whose origin has no session key (the JSON Rust sends for an unknown name) copies the tty as before', async () => {
		const writeText = mockClipboard();
		const snap = snapshot();
		const origin = snap.machines
			.flatMap((m) => m.places)
			.flatMap((p) => p.rows)
			.find((r) => r.key === 'pid:4103')?.origin;
		expect(origin, 'the fixture row is a tmux row').toEqual({ place: 'tmux', tty: 'ttys005' });
		expect(Object.keys(origin ?? {}), 'and it has no session key at all (not null, not undefined)').not.toContain('session');
		renderView(snap);
		await fireEvent.click(screen.getByTestId('agent-row-pid:4103'));
		await fireEvent.click(screen.getByTestId('agent-copy-pid:4103'));
		expect(writeText).toHaveBeenCalledTimes(1);
		const copied = writeText.mock.calls[0][0];
		expect(copied).toContain('~/work/delta');
		// 要件94 段階2b・承認済みの書き換え 3: 同上(場所の行が `tmux · ttys005` そのもの)
		expect(copied.split('\n')).toContain(`tmux ${DOT} ttys005`);
		expect(copied).not.toContain('undefined');
		expect(copied).not.toContain('null');
	});
});
