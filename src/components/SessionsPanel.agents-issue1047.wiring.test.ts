/**
 * 要件111 第2周a で AgentSessionsPanel.issue1047.wiring.test.ts から移した(2026-12-18)。部品は `SessionsPanel.svelte`
 * (決まり= docs/requirements/req-111.md 判断の記録「ステージ1」の 1(C-1)・5(C-3)。TmuxPanel.svelte と AgentSessionsPanel.svelte を置き換える)。
 * A で変えた所: なし(期待はすべて今のまま)。
 * 不変(移す)で直したのは: import 先・invoke の偽物に tmux_list の答え(tmux があり、tmux のセッションは無い= エージェントの行はどれも自分の行)を
 * 足したこと・`$lib/events` のモック。
 *
 * --- 以下は移す前の頭のコメント(Issue #1047) ---
 *
 * Issue #1047 の受け入れテスト — Agents のパネルの Copy Folder Path(AC7 のパネルの側。component プロジェクト・JSDOM)。
 * 正本= GitHub Issue #1047 とオーケストレーターの決定(2026-12-14)。Rust の側(照合・JSON の表示の値・`paths`)は
 * src-tauri/tests/acceptance_issue1047.rs、Agents の窓の側は ./agents/AgentsWindowView.issue1047.wiring.test.ts。
 *
 * - AC7: `agent_panel_list` の答えの一番上の `paths`(行の key → 生の cwd。行の cwd と同じ書き方= `~/…` か絶対)に行の key があれば、
 *   Copy Folder Path は `agentPanelFolderPath(listing.paths[row.key], listing.home)`(`~` は home に戻す)を書き写す。無ければ今までどおり
 *   `agentPanelFolderPath(row.cwd, listing.home)`。フォルダの欄(`.agents-row-folder`)は表示の値(`row.cwd`・`rootDisplay`)のまま
 * - 型: `$lib/agents/agent-panel` の `AgentPanelListing` に任意の `paths?: Record<string, string>` を足す(下の `typedPaths` がその型で書く)
 *
 * ## 赤の源
 * 今の `copyFolderPath` は `row.cwd` を書き写すので、`paths` のある行の期待(生のパス)が外れて赤。`paths` の無い行・無い答えの
 * 2 本は今も緑(変えない振る舞いの守り)。型検査(`pnpm check`)は `AgentPanelListing` に `paths` が無い間は `typedPaths` で赤。
 *
 * ## 判断の記録(test-writer 2026-12-14)
 * - 作り物の答えと部品のつなぎ方は ./AgentSessionsPanel.req106.wiring.test.ts と同じ(`$lib/ipc` の invoke と `@tauri-apps/api/event` を差し替える)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';

import type { AgentPanelListing } from '$lib/agents/agent-panel';

type AnyRow = Record<string, unknown> & { key: string; cwd: string | null };
type Listing = {
	rows: AnyRow[];
	rootDisplay: string;
	home: string;
	remote: boolean;
	tmuxAvailable: boolean;
	claudeFound: boolean;
	codexFound: boolean;
	failure: string | null;
	defaultName: string;
	worktrees?: Record<string, string>;
	paths?: Record<string, string>;
};

const NOW = 1_797_000_000_000;
const HOME = '/Users/someone';
const ZWSP = '​';
const RLO = '‮';
/** 窓の root(表示の値)。生の root は `~/w/my​repo`。 */
const ROOT_DISPLAY = '~/w/myrepo';
const ZW_SHOWN = '~/w/myrepo/sub';
const ZW_RAW = `~/w/my${ZWSP}repo/sub`;
const WT_SHOWN = '/srv/rtl-wt';
const WT_RAW = `/srv/rt${RLO}l-wt`;

function row(key: string, over: Record<string, unknown> = {}): AnyRow {
	return {
		key,
		kind: 'claude',
		origin: { place: 'background', tty: null },
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name: key,
		cwd: ROOT_DISPLAY,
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

const ZW = row('pid:101', { cwd: ZW_SHOWN, started_at_ms: NOW - 100_000 });
const WT = row('pid:102', { cwd: WT_SHOWN, started_at_ms: NOW - 200_000 });
const PLAIN = row('pid:103', { cwd: `${ROOT_DISPLAY}/plain`, started_at_ms: NOW - 300_000 });
const BELL = row('pid:104', { cwd: `${ROOT_DISPLAY}/bell`, started_at_ms: NOW - 400_000 });

/** Rust が送る形: 生の cwd が表示の cwd と違い、制御文字の無い行だけ(`pid:104` は生の cwd が制御文字入りなので無い)。 */
const typedPaths: Pick<AgentPanelListing, 'paths'> = { paths: { 'pid:101': ZW_RAW, 'pid:102': WT_RAW } };

let listing: Listing;
const invoke = vi.fn(async (cmd: string, _args?: Record<string, unknown>) => {
	if (cmd === 'agent_panel_list') return JSON.parse(JSON.stringify(listing));
	if (cmd === 'agent_panel_open') return { action: 'shown' };
	if (cmd === 'tmux_list') return { available: true, remote: false, defaultName: 'myrepo', rows: [] };
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));
vi.mock('@tauri-apps/api/event', () => ({
	listen: vi.fn(async () => () => {}),
	emit: vi.fn(async () => undefined),
}));
vi.mock('$lib/events', () => ({ listen: vi.fn(async () => () => {}) }));

import SessionsPanel from './SessionsPanel.svelte';

const ROOT_URI = 'file:///Users/someone/w/myrepo';
const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
const menuItem = (label: string) => {
	const item = menuItems().find((el) => el.textContent?.trim() === label);
	expect(item, `menu item ${label} (found: ${menuItems().map((e) => e.textContent?.trim()).join(', ')})`).toBeDefined();
	return item!;
};
const rowEl = (key: string) => screen.getByTestId(`agents-row-${key}`);
const folderText = (key: string) => text(rowEl(key).querySelector('.agents-row-folder'));

function mount() {
	return render(SessionsPanel, { props: { rootUri: ROOT_URI, active: true, onOpenTmux: vi.fn(), onOpenAttach: vi.fn() } as never });
}

async function drawn(key = 'pid:101') {
	await waitFor(() => expect(screen.getByTestId(`agents-row-${key}`)).toBeTruthy());
	await tick();
	await Promise.resolve();
	await tick();
}

function mockClipboard() {
	const writeText = vi.fn(async (_text: string) => undefined);
	Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
	return writeText;
}

/** 行を右クリックして Copy Folder Path を押し、書き写した文を返す。 */
async function copyFolderPathOf(key: string, writeText: ReturnType<typeof mockClipboard>): Promise<string> {
	const before = writeText.mock.calls.length;
	await fireEvent.contextMenu(rowEl(key));
	await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(2));
	await fireEvent.click(menuItem('Copy Folder Path'));
	await waitFor(() => expect(writeText).toHaveBeenCalledTimes(before + 1));
	return writeText.mock.calls[before][0];
}

beforeEach(() => {
	listing = {
		rows: [ZW, WT, PLAIN, BELL],
		rootDisplay: ROOT_DISPLAY,
		home: HOME,
		remote: false,
		tmuxAvailable: true,
		claudeFound: true,
		codexFound: true,
		failure: null,
		defaultName: 'myrepo',
		worktrees: {},
		...typedPaths,
	};
	invoke.mockClear();
});

afterEach(() => {
	cleanup();
});

describe('Issue #1047 AC7: Copy Folder Path writes the raw path from `paths`', () => {
	it('a row in `paths` written with ~: the raw path with ~ turned back into the home', async () => {
		const writeText = mockClipboard();
		mount();
		await drawn();
		const copied = await copyFolderPathOf('pid:101', writeText);
		expect(copied).toBe(`${HOME}/w/my${ZWSP}repo/sub`);
	});

	it('a row in `paths` written absolute: the raw absolute path', async () => {
		const writeText = mockClipboard();
		mount();
		await drawn();
		expect(await copyFolderPathOf('pid:102', writeText)).toBe(WT_RAW);
	});

	it('the folder column still shows the sanitized values (row.cwd against rootDisplay)', async () => {
		mount();
		await drawn();
		expect(folderText('pid:101')).toBe('sub');
		expect(folderText('pid:102')).toBe(WT_SHOWN);
		expect(document.body.textContent ?? '').not.toContain(ZWSP);
		expect(document.body.textContent ?? '').not.toContain(RLO);
	});

	it('a row whose key is not in `paths` (an ordinary cwd, or one with a control character) copies row.cwd as before', async () => {
		const writeText = mockClipboard();
		mount();
		await drawn();
		expect(await copyFolderPathOf('pid:103', writeText)).toBe(`${HOME}/w/myrepo/plain`);
		expect(await copyFolderPathOf('pid:104', writeText)).toBe(`${HOME}/w/myrepo/bell`);
	});

	it('an answer without `paths` (the JSON for ordinary cwds) copies row.cwd as before', async () => {
		delete listing.paths;
		expect('paths' in listing, 'test setup: no paths key').toBe(false);
		const writeText = mockClipboard();
		mount();
		await drawn();
		expect(await copyFolderPathOf('pid:101', writeText)).toBe(`${HOME}/w/myrepo/sub`);
	});
});
