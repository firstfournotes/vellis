/**
 * 要件94 段階2(ssh のリモートのマシン)の受け入れテスト — 部品 `AgentsWindowView.svelte` の配線の段階2 の分(AC-94-19・AC-94-20。component プロジェクト・JSDOM)。
 * docs/requirements/req-94.md 契約15 (s1)(s4)(s7)(s8)。props と DOM は docs/requirements/req-94-interfaces.md §7.10(implementer はこれに従う)。
 *
 * 判定するもの:
 * - AC-94-20: 帯に `Machines…` があり、押すと `onLoadSshHosts` を呼んでシートが出る。シートは ssh の config の名前をチェックボックスで並べ(選んだもの → 残り)、
 *   チェックの変更・`user@host:port` の追加で `onSetRemoteHosts(新しい一覧)` を呼ぶ(形の悪い入力では呼ばない)。`Filter` で絞れ、`Done` で閉じる
 * - AC-94-19 / AC-94-20: リモートのマシンの見出しに `ssh` の印と状態の文言(`Connecting…` / `Can't connect · as of HH:MM` / `Can't read sessions`)、理由の 1 行。
 *   古い行は `data-stale` で薄く出る。取れて 0 件なら見出しの下に `No Claude Code sessions are running.`(まだ・失敗のときは出さない)
 * - AC-94-20 (s7): リモートの行には `agent-open-*` が無く、押しても `onFocusSession` は呼ばれない(`onMarkRead` と Copy だけ)
 *
 * ## 赤の源
 * 今の部品に `agents-machines` のボタンもシートも `data-remote` も無いので赤(props は省略可なので描画自体は通る)。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';

import AgentsWindowView from './AgentsWindowView.svelte';
import type { AgentRow, AgentsSnapshot, MachineGroup, PlaceGroup, RemoteInfo, RootGroup, SshHostList } from '$lib/agents/snapshot';

const NOW = 1_796_400_000_000;
const AS_OF = NOW - 25 * 60_000;
const clock = (ms: number) => {
	const d = new Date(ms);
	return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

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
		origin: { place: 'tmux', tty: null },
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name: key.split(':').pop() ?? key,
		cwd: '~/projects/x',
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

function vellisRow(key: string, sessionId: number): AgentRow {
	return row(key, {
		origin: { place: 'vellis', session_id: sessionId, label: 'main', root_name: 'work', tab_title: 'Terminal' },
		status: { kind: 'working' },
		display: { symbol: '●', label: 'Working', detail: null },
		name: 'req-94 stage 2',
		cwd: '~/ffn/works/product-vellis',
	});
}

function place(kind: PlaceGroup['kind'], title: string, rows: AgentRow[], waiting: number): PlaceGroup {
	return { kind, title, waiting, rows };
}

function machine(name: string, places: PlaceGroup[], remote: RemoteInfo | null): MachineGroup {
	return { name, places, remote };
}

const remote = (phase: RemoteInfo['phase'], stale = false, as_of_ms: number | null = null): RemoteInfo => ({ phase, stale, as_of_ms });

const hosts: SshHostList = {
	config_hosts: ['github.com', 'mac-mini', 'raspi', 'build-server', 'vps-tokyo', 'nas'],
	selected: ['mac-mini', 'build-server', 'nas'],
	warnings: [],
};

function renderView(snapshot: AgentsSnapshot | null, over: Record<string, unknown> = {}) {
	const onToggleAlwaysOnTop = vi.fn();
	const onFocusSession = vi.fn();
	const onMarkRead = vi.fn();
	const onLoadSshHosts = vi.fn();
	const onSetRemoteHosts = vi.fn();
	const utils = render(AgentsWindowView, {
		props: {
			snapshot,
			alwaysOnTop: false,
			nowMs: NOW,
			onToggleAlwaysOnTop,
			onFocusSession,
			onMarkRead,
			sshHosts: null,
			onLoadSshHosts,
			onSetRemoteHosts,
			...over,
		} as never,
	});
	return { ...utils, onToggleAlwaysOnTop, onFocusSession, onMarkRead, onLoadSshHosts, onSetRemoteHosts };
}

const text = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const machineSections = () => screen.getAllByTestId('agents-machine');
const sectionOf = (name: string) => {
	const section = machineSections().find((s) => s.getAttribute('data-machine') === name);
	if (!section) throw new Error(`no machine section ${name}`);
	return section;
};
const within = (section: Element, testid: string) => section.querySelector(`[data-testid="${testid}"]`);
const entryHosts = () => Array.from(screen.getByTestId('machines-list').querySelectorAll('[data-testid^="machine-entry-"]')).map((e) => e.getAttribute('data-testid')?.replace('machine-entry-', ''));

/** 図1 のマシンたち: This Mac・mac-mini(取れた)・build-server(つながらない・古い行)・nas(つながらない・一度も取れていない)・raspi(読めない)・render(まだ)。 */
function remoteSnapshot(): AgentsSnapshot {
	return emptySnapshot({
		machines: [
			machine('This Mac', [place({ kind: 'vellis' }, 'Vellis', [vellisRow('terminal:1', 1)], 0)], null),
			machine(
				'mac-mini',
				[
					place(
						{ kind: 'tmux' },
						'tmux',
						[
							row('remote:mac-mini:pid:3', {
								status: { kind: 'needs_permission' },
								display: { symbol: '◆', label: 'Needs permission', detail: null },
								name: 'render-farm',
								cwd: '~/projects/render-farm',
								pid: 3,
							}),
							row('remote:mac-mini:pid:4', { name: 'scraper', cwd: '~/projects/scraper', pid: 4 }),
						],
						1
					),
					place({ kind: 'background' }, 'Background', [row('remote:mac-mini:bg:nightly', { origin: { place: 'background', tty: null }, pid: null, name: 'nightly-report' })], 0),
				],
				remote({ kind: 'ok' }, false, NOW - 5_000)
			),
			machine(
				'build-server',
				[place({ kind: 'tmux' }, 'tmux', [row('remote:build-server:pid:7', { status: { kind: 'working' }, display: { symbol: '●', label: 'Working', detail: null }, name: 'ci-fix', cwd: '~/src/ci-fix', pid: 7 })], 0)],
				remote({ kind: 'cant_connect', reason: 'Connection timed out.' }, true, AS_OF)
			),
			machine('nas', [], remote({ kind: 'cant_connect', reason: 'Authentication failed. Add your key to ssh-agent.' })),
			machine('raspi', [], remote({ kind: 'cant_read', reason: 'Claude Code was not found on raspi. Searched: /usr/bin:/bin' })),
			machine('render', [], remote({ kind: 'connecting' })),
		],
		waiting_count: 1,
	});
}

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe('AC-94-20 (s1): Machines… opens the sheet; the sheet lists the ssh config hosts with checkboxes', () => {
	it('the band has Machines… next to the pin; no sheet until it is pressed; pressing asks for the hosts and shows the sheet (loading until they come)', async () => {
		const { onLoadSshHosts, rerender } = renderView(emptySnapshot());
		const button = screen.getByTestId('agents-machines');
		expect(button.tagName).toBe('BUTTON');
		expect(button.textContent).toContain('Machines…');
		expect(screen.getByTestId('agents-pin')).toBeTruthy();
		expect(screen.queryByTestId('machines-sheet')).toBeNull();
		await fireEvent.click(button);
		expect(onLoadSshHosts).toHaveBeenCalledTimes(1);
		const sheet = screen.getByTestId('machines-sheet');
		expect(sheet).toBeTruthy();
		expect(screen.getByTestId('machines-loading')).toBeTruthy();
		expect(screen.queryByTestId('machines-list')).toBeNull();

		await rerender({ sshHosts: hosts });
		expect(screen.queryByTestId('machines-loading')).toBeNull();
		expect(entryHosts()).toEqual(['mac-mini', 'build-server', 'nas', 'github.com', 'raspi', 'vps-tokyo']);
		for (const host of hosts.selected) {
			const check = screen.getByTestId(`machine-check-${host}`) as HTMLInputElement;
			expect(check.type).toBe('checkbox');
			expect(check.checked, `${host} is chosen`).toBe(true);
		}
		for (const host of ['github.com', 'raspi', 'vps-tokyo']) {
			expect((screen.getByTestId(`machine-check-${host}`) as HTMLInputElement).checked, `${host} is not chosen`).toBe(false);
		}
		expect(screen.getByTestId('machines-done').tagName).toBe('BUTTON');
		expect(screen.queryByTestId('machines-warning')).toBeNull();
		expect(screen.getByTestId('agents-window-view').querySelector('input[type="password"]')).toBeNull();
	});

	it('Filter narrows the list (case-insensitive); Done closes the sheet', async () => {
		renderView(emptySnapshot(), { sshHosts: hosts });
		await fireEvent.click(screen.getByTestId('agents-machines'));
		const filter = screen.getByTestId('machines-filter') as HTMLInputElement;
		await fireEvent.input(filter, { target: { value: 'MINI' } });
		expect(entryHosts()).toEqual(['mac-mini']);
		await fireEvent.input(filter, { target: { value: '' } });
		expect(entryHosts()).toHaveLength(6);
		await fireEvent.click(screen.getByTestId('machines-done'));
		expect(screen.queryByTestId('machines-sheet')).toBeNull();
	});

	it('a chosen host not in the config (user@host:port) is listed among the chosen ones; warnings from settings.json are shown', async () => {
		renderView(emptySnapshot(), { sshHosts: { ...hosts, selected: [...hosts.selected, 'user@render:2222'], warnings: ['agents.remoteHosts: dropped 1 element that is not a string'] } });
		await fireEvent.click(screen.getByTestId('agents-machines'));
		expect(entryHosts()).toEqual(['mac-mini', 'build-server', 'nas', 'user@render:2222', 'github.com', 'raspi', 'vps-tokyo']);
		expect((screen.getByTestId('machine-check-user@render:2222') as HTMLInputElement).checked).toBe(true);
		expect(screen.getByTestId('machines-warning').textContent).toContain('agents.remoteHosts');
	});
});

describe('AC-94-20 (s1): changing a check or adding a host writes the setting through onSetRemoteHosts', () => {
	it('unchecking removes the host; checking appends it (the order of the others is kept)', async () => {
		const { onSetRemoteHosts } = renderView(emptySnapshot(), { sshHosts: hosts });
		await fireEvent.click(screen.getByTestId('agents-machines'));
		await fireEvent.click(screen.getByTestId('machine-check-mac-mini'));
		expect(onSetRemoteHosts).toHaveBeenLastCalledWith(['build-server', 'nas']);
		await fireEvent.click(screen.getByTestId('machine-check-github.com'));
		expect(onSetRemoteHosts).toHaveBeenLastCalledWith(['mac-mini', 'build-server', 'nas', 'github.com']);
		expect(onSetRemoteHosts).toHaveBeenCalledTimes(2);
	});

	it('Add: disabled for a bad target and nothing is written; a good user@host:port is appended and the input is cleared', async () => {
		const { onSetRemoteHosts } = renderView(emptySnapshot(), { sshHosts: hosts });
		await fireEvent.click(screen.getByTestId('agents-machines'));
		const input = screen.getByTestId('machines-add-input') as HTMLInputElement;
		const add = screen.getByTestId('machines-add') as HTMLButtonElement;
		expect(add.tagName).toBe('BUTTON');
		expect(add.disabled, 'empty: nothing to add').toBe(true);
		await fireEvent.input(input, { target: { value: 'bad host' } });
		expect(add.disabled).toBe(true);
		await fireEvent.click(add);
		expect(onSetRemoteHosts).not.toHaveBeenCalled();
		await fireEvent.input(input, { target: { value: 'a*b' } });
		expect(add.disabled).toBe(true);

		await fireEvent.input(input, { target: { value: '  someone@vps-tokyo:2222 ' } });
		expect(add.disabled).toBe(false);
		await fireEvent.click(add);
		expect(onSetRemoteHosts).toHaveBeenCalledTimes(1);
		expect(onSetRemoteHosts).toHaveBeenCalledWith(['mac-mini', 'build-server', 'nas', 'someone@vps-tokyo:2222']);
		expect(input.value).toBe('');
	});
});

describe('AC-94-19 / AC-94-20 (s4): remote machine headings, reasons, faded rows and the empty message', () => {
	it('machines come in the snapshot order with This Mac first; remotes carry the ssh badge and their note', () => {
		renderView(remoteSnapshot());
		const names = machineSections().map((s) => s.getAttribute('data-machine'));
		expect(names).toEqual(['This Mac', 'mac-mini', 'build-server', 'nas', 'raspi', 'render']);
		const thisMac = sectionOf('This Mac');
		expect(thisMac.getAttribute('data-remote')).toBe('false');
		expect(within(thisMac, 'agents-machine-ssh')).toBeNull();
		expect(within(thisMac, 'agents-machine-note')).toBeNull();
		expect(within(thisMac, 'agents-machine-reason')).toBeNull();
		expect(text(within(thisMac, 'agents-machine-name'))).toBe('This Mac');

		for (const name of ['mac-mini', 'build-server', 'nas', 'raspi', 'render']) {
			const section = sectionOf(name);
			expect(section.getAttribute('data-remote'), name).toBe('true');
			expect(text(within(section, 'agents-machine-name')), name).toBe(name);
			expect(text(within(section, 'agents-machine-ssh')), name).toBe('ssh');
		}
		expect(within(sectionOf('mac-mini'), 'agents-machine-note')).toBeNull();
		expect(within(sectionOf('mac-mini'), 'agents-machine-reason')).toBeNull();
		expect(text(within(sectionOf('build-server'), 'agents-machine-note'))).toBe(`(Can't connect · as of ${clock(AS_OF)})`);
		expect(text(within(sectionOf('build-server'), 'agents-machine-reason'))).toBe('Connection timed out.');
		expect(text(within(sectionOf('nas'), 'agents-machine-note'))).toBe("(Can't connect)");
		expect(text(within(sectionOf('nas'), 'agents-machine-reason'))).toBe('Authentication failed. Add your key to ssh-agent.');
		expect(text(within(sectionOf('raspi'), 'agents-machine-note'))).toBe("(Can't read sessions)");
		expect(text(within(sectionOf('raspi'), 'agents-machine-reason'))).toContain('Claude Code was not found on raspi.');
		expect(text(within(sectionOf('render'), 'agents-machine-note'))).toBe('(Connecting…)');
		expect(within(sectionOf('render'), 'agents-machine-reason')).toBeNull();
	});

	// 要件94 段階2b・承認済みの書き換え 2(2026-12-09 由谷の「確認」): 「place groups under a remote keep the 段階1 shape …」を root の組に置き換えた(契約16)。
	// リモートの下の組の見出し(数と待ちの数・順)を root の組で同じ強さで見る。薄い行の検査はそのまま。
	it('root groups under a remote (heading with count and waiting, in the given order); rows of a failing machine are faded (data-stale) inside its root group, others are not', () => {
		const snap = remoteSnapshot();
		const rowsOf = (m: MachineGroup) => m.places.flatMap((p) => p.rows);
		const find = (m: MachineGroup, key: string) => rowsOf(m).find((r) => r.key === key) as AgentRow;
		const [, mini, build] = snap.machines;
		const rootGroup = (path: string, name: string, rows: AgentRow[], waiting: number): RootGroup => ({
			path,
			display_path: path.replace('/home/me', '~'),
			name,
			parent_hint: null,
			waiting,
			rows,
		});
		mini.roots = [
			rootGroup('/home/me/projects/render-farm', 'render-farm', [find(mini, 'remote:mac-mini:pid:3')], 1),
			rootGroup('/home/me/projects/scraper', 'scraper', [find(mini, 'remote:mac-mini:pid:4')], 0),
			rootGroup('/home/me/projects/x', 'x', [find(mini, 'remote:mac-mini:bg:nightly')], 0),
		];
		build.roots = [rootGroup('/home/me/src/ci-fix', 'ci-fix', [find(build, 'remote:build-server:pid:7')], 0)];
		renderView(snap);
		const titlesOf = (section: Element) => Array.from(section.querySelectorAll('[data-testid="agents-root-title"]')).map((h) => text(h));
		expect(titlesOf(sectionOf('mac-mini'))).toEqual(['render-farm (1 · 1 waiting)', 'scraper (1)', 'x (1)']);
		expect(titlesOf(sectionOf('build-server'))).toEqual(['ci-fix (1)']);
		for (const key of ['remote:mac-mini:pid:3', 'remote:mac-mini:pid:4', 'remote:mac-mini:bg:nightly']) {
			const li = screen.getByTestId(`agent-row-${key}`);
			expect(li.getAttribute('data-stale'), `${key} is fresh`).toBeNull();
		}
		const stale = screen.getByTestId('agent-row-remote:build-server:pid:7');
		expect(stale.getAttribute('data-stale')).toBe('true');
		expect(sectionOf('build-server').contains(stale)).toBe(true);
		const ciFix = sectionOf('build-server').querySelector('[data-testid="agents-root"]');
		expect(ciFix?.contains(stale), 'the faded row sits in its root group').toBe(true);
		expect(text(screen.getByTestId('agent-status-remote:build-server:pid:7'))).toBe('● Working');
		expect(screen.getByTestId('agent-row-terminal:1').getAttribute('data-stale')).toBeNull();
	});

	it('the empty message: under a remote only when it was read and has no rows; never while connecting or failing; This Mac as before', () => {
		renderView(
			emptySnapshot({
				machines: [
					machine('This Mac', [], null),
					machine('mac-mini', [], remote({ kind: 'ok' }, false, NOW - 1_000)),
					machine('nas', [], remote({ kind: 'cant_connect', reason: 'Connection timed out.' })),
					machine('raspi', [], remote({ kind: 'cant_read', reason: 'x' })),
					machine('render', [], remote({ kind: 'connecting' })),
				],
			})
		);
		expect(within(sectionOf('This Mac'), 'agents-empty')).toBeTruthy();
		expect(text(within(sectionOf('mac-mini'), 'agents-empty'))).toBe('No Claude Code sessions are running.');
		expect(within(sectionOf('nas'), 'agents-empty')).toBeNull();
		expect(within(sectionOf('raspi'), 'agents-empty')).toBeNull();
		expect(within(sectionOf('render'), 'agents-empty')).toBeNull();
		expect(screen.getAllByTestId('agents-empty')).toHaveLength(2);
	});

	it('This Mac failing does not hide a remote machine\'s empty message (each machine speaks for itself)', () => {
		renderView(
			emptySnapshot({
				machines: [machine('This Mac', [], null), machine('mac-mini', [], remote({ kind: 'ok' }, false, NOW - 1_000))],
				failure: 'Claude Code was not found. Searched: /usr/bin',
			})
		);
		expect(within(sectionOf('This Mac'), 'agents-empty')).toBeNull();
		expect(within(sectionOf('mac-mini'), 'agents-empty')).toBeTruthy();
		expect(screen.getByTestId('agents-failure').textContent).toContain('Claude Code was not found.');
	});
});

describe('AC-94-20 (s7): a remote row is read and copied, never jumped to', () => {
	it('no open button on remote rows; pressing one calls onMarkRead with its key, never onFocusSession; Copy holds the cwd', async () => {
		const writeText = vi.fn(async (_text: string) => {});
		Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
		const { onMarkRead, onFocusSession } = renderView(remoteSnapshot());
		expect(screen.getByTestId('agent-open-terminal:1')).toBeTruthy();
		for (const key of ['remote:mac-mini:pid:3', 'remote:mac-mini:pid:4', 'remote:mac-mini:bg:nightly', 'remote:build-server:pid:7']) {
			expect(screen.queryByTestId(`agent-open-${key}`), `${key} has no jump`).toBeNull();
			await fireEvent.click(screen.getByTestId(`agent-row-${key}`));
			expect(onMarkRead).toHaveBeenLastCalledWith(key);
		}
		expect(onFocusSession).not.toHaveBeenCalled();
		await fireEvent.click(screen.getByTestId('agent-row-remote:mac-mini:pid:3'));
		await fireEvent.click(screen.getByTestId('agent-copy-remote:mac-mini:pid:3'));
		expect(writeText).toHaveBeenCalledTimes(1);
		expect(writeText.mock.calls[0][0]).toContain('~/projects/render-farm');
		// A faded row can still be selected and copied (s4).
		await fireEvent.click(screen.getByTestId('agent-row-remote:build-server:pid:7'));
		expect(screen.getByTestId('agent-copy-remote:build-server:pid:7')).toBeTruthy();
	});
});
