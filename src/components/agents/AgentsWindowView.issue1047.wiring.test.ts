/**
 * Issue #1047 の受け入れテスト — Agents の窓の Copy(AC7 の窓の側。component プロジェクト・JSDOM)。
 * 正本= GitHub Issue #1047 とオーケストレーターの決定(2026-12-14)。Rust の側(照合・JSON の表示の値・`paths`)は
 * src-tauri/tests/acceptance_issue1047.rs、パネルの側は ../AgentSessionsPanel.issue1047.wiring.test.ts。
 *
 * - AC7: スナップショットの一番上の `paths`(行の key → 生の cwd。行の cwd と同じ書き方)に行の key があれば、Copy はその生の cwd
 *   (+ 場所の文字)を書き写す。画面の `agent-cwd-<key>` は表示の値(`row.cwd`)のまま。`paths` が無い・その行の key が無いときは
 *   今までどおり `row.cwd`
 * - 型: `$lib/agents/snapshot` の `AgentsSnapshot` に任意の `paths?: Record<string, string>` を足す(下の `withPaths` がその型で書く)
 *
 * ## 赤の源
 * 今の `copyHints` は `row.cwd` を書き写すので、`paths` のある行の期待(生の cwd)が外れて赤。`paths` の無い行・無いスナップショットの
 * 2 本は今も緑(変えない振る舞いの守り)。型検査(`pnpm check`)は `AgentsSnapshot` に `paths` が無い間は `withPaths` で赤。
 *
 * ## 判断の記録(test-writer 2026-12-14)
 * - 行は root の無い Other / Background の行にした(押しても窓を開かず、選ぶだけで Copy が出る= 既存の issue963 のテストと同じ操作)
 * - リモートの行も `paths` から書き写す(Rust の `paths` はリモートの行も持つ)
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';

import AgentsWindowView from './AgentsWindowView.svelte';
import type { AgentRow, AgentsSnapshot, MachineGroup, PlaceGroup, RemoteInfo } from '$lib/agents/snapshot';

const NOW = 1_797_000_000_000;
const ZWSP = '​';
const RLO = '‮';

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

function row(key: string, cwd: string | null, over: Partial<AgentRow> = {}): AgentRow {
	return {
		key,
		kind: 'claude',
		origin: { place: 'other', tty: 'ttys008' },
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name: key.split(':').pop() ?? key,
		cwd,
		session_id: null,
		pid: null,
		started_at_ms: NOW - 900_000,
		changed_at_ms: NOW - 60_000,
		msg: null,
		children: [],
		active_children: 0,
		usage: null,
		...over,
	};
}

function place(kind: PlaceGroup['kind'], title: string, rows: AgentRow[]): PlaceGroup {
	return { kind, title, waiting: 0, rows };
}

function machine(name: string, places: PlaceGroup[], remote: RemoteInfo | null): MachineGroup {
	return { name, places, remote };
}

/** 行の表示の cwd(Rust が sanitize した値)と、生の cwd。 */
const ZW_SHOWN = '~/work/myrepo/sub';
const ZW_RAW = `~/work/my${ZWSP}repo/sub`;
const RTL_SHOWN = '/srv/rtl/app';
const RTL_RAW = `/srv/rt${RLO}l/app`;
const PLAIN = '~/work/plain';
const REMOTE_SHOWN = '~/projects/myfarm';
const REMOTE_RAW = `~/projects/my${ZWSP}farm`;

function rows() {
	return {
		zw: row('session:sid-zw', ZW_SHOWN, { origin: { place: 'background', tty: null } }),
		rtl: row('pid:4201', RTL_SHOWN, { pid: 4201 }),
		plain: row('pid:4202', PLAIN, { pid: 4202, origin: { place: 'other', tty: 'ttys009' } }),
		bell: row('pid:4203', '~/work/bell', { pid: 4203, origin: { place: 'other', tty: 'ttys010' } }),
		remote: row('remote:mac-mini:bg:farm', REMOTE_SHOWN, { origin: { place: 'background', tty: null } }),
	};
}

function snapshotOf(over: Partial<AgentsSnapshot> = {}): AgentsSnapshot {
	const r = rows();
	return emptySnapshot({
		machines: [
			machine(
				'This Mac',
				[
					place({ kind: 'background' }, 'Background', [r.zw]),
					place({ kind: 'other' }, 'Other', [r.rtl, r.plain, r.bell]),
				],
				null
			),
			machine('mac-mini', [place({ kind: 'background' }, 'Background', [r.remote])], {
				phase: { kind: 'ok' },
				stale: false,
				as_of_ms: NOW - 5_000,
			}),
		],
		...over,
	});
}

/** Rust が送る形: 生の cwd が表示の cwd と違い、制御文字の無い行だけが `paths` に入る(`pid:4203` の生の cwd は制御文字入りなので無い)。 */
function withPaths(): AgentsSnapshot {
	const snap: AgentsSnapshot = {
		...snapshotOf(),
		paths: {
			'session:sid-zw': ZW_RAW,
			'pid:4201': RTL_RAW,
			'remote:mac-mini:bg:farm': REMOTE_RAW,
		},
	};
	return snap;
}

function renderView(snap: AgentsSnapshot) {
	return render(AgentsWindowView, {
		props: {
			snapshot: snap,
			alwaysOnTop: false,
			nowMs: NOW,
			onToggleAlwaysOnTop: vi.fn(),
			onFocusSession: vi.fn(),
			onMarkRead: vi.fn(),
			onOpenRoot: vi.fn(),
			sshHosts: null,
			onLoadSshHosts: vi.fn(),
			onSetRemoteHosts: vi.fn(),
		} as never,
	});
}

function mockClipboard() {
	const writeText = vi.fn(async (_text: string) => {});
	Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
	return writeText;
}

const text = (el: Element | null) => el?.textContent?.trim() ?? '';

/** 行を選んで Copy を押し、書き写した文を返す。 */
async function copyOf(key: string, writeText: ReturnType<typeof mockClipboard>): Promise<string> {
	const before = writeText.mock.calls.length;
	await fireEvent.click(screen.getByTestId(`agent-row-${key}`));
	await fireEvent.click(screen.getByTestId(`agent-copy-${key}`));
	expect(writeText).toHaveBeenCalledTimes(before + 1);
	return writeText.mock.calls[before][0];
}

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe('Issue #1047 AC7: Copy in the Agents window writes the raw cwd from `paths`', () => {
	it('a row in `paths`: Copy writes its raw cwd on the first line; the row still shows the sanitized cwd', async () => {
		const writeText = mockClipboard();
		renderView(withPaths());
		expect(text(screen.getByTestId('agent-cwd-session:sid-zw'))).toBe(ZW_SHOWN);
		expect(text(screen.getByTestId('agent-cwd-pid:4201'))).toBe(RTL_SHOWN);

		const zw = await copyOf('session:sid-zw', writeText);
		expect(zw.split('\n')[0]).toBe(ZW_RAW);
		expect(zw).toContain(ZWSP);
		expect(zw.split('\n').length, 'the cwd line and the place line').toBe(2);

		const rtl = await copyOf('pid:4201', writeText);
		expect(rtl.split('\n')[0]).toBe(RTL_RAW);
		expect(rtl.split('\n')[1], 'the place text is copied as before').toContain('ttys008');

		// 画面の表示は変わらない(生の値は画面に出ない)。
		expect(text(screen.getByTestId('agent-cwd-session:sid-zw'))).toBe(ZW_SHOWN);
		expect(document.body.textContent ?? '').not.toContain(ZWSP);
		expect(document.body.textContent ?? '').not.toContain(RLO);
	});

	it('a remote row in `paths` is copied raw too', async () => {
		const writeText = mockClipboard();
		renderView(withPaths());
		const copied = await copyOf('remote:mac-mini:bg:farm', writeText);
		expect(copied.split('\n')[0]).toBe(REMOTE_RAW);
		expect(text(screen.getByTestId('agent-cwd-remote:mac-mini:bg:farm'))).toBe(REMOTE_SHOWN);
	});

	it('a row whose key is not in `paths` (an ordinary cwd, or one with a control character) copies row.cwd as before', async () => {
		const writeText = mockClipboard();
		renderView(withPaths());
		expect((await copyOf('pid:4202', writeText)).split('\n')[0]).toBe(PLAIN);
		expect((await copyOf('pid:4203', writeText)).split('\n')[0]).toBe('~/work/bell');
	});

	it('a snapshot without `paths` (the JSON for ordinary cwds) copies row.cwd as before', async () => {
		const writeText = mockClipboard();
		const snap = snapshotOf();
		expect('paths' in snap, 'test setup: no paths key').toBe(false);
		renderView(snap);
		expect((await copyOf('session:sid-zw', writeText)).split('\n')[0]).toBe(ZW_SHOWN);
		expect((await copyOf('pid:4202', writeText)).split('\n')[0]).toBe(PLAIN);
	});
});
