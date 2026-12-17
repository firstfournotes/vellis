/**
 * 要件102(Agents のパネル)ステージ1 周回2 の受け入れテスト — 部品 `AgentSessionsPanel.svelte` の配線
 * (docs/requirements/req-102.md 契約3 の 2・契約6・契約7・契約9・契約10・契約11 の 1 / AC-102-4・5・7・8・9・11・13・14 の部品の側。
 * component プロジェクト・JSDOM)。Rust の側は src-tauri/tests/acceptance_req102b.rs。
 *
 * ## 実装への契約(test-writer 2026-12-10 周回2。implementer はこれに従う)
 * props:
 * ```ts
 * rootUri?: string | null;                                    // 窓の root(変わったら一覧を取り直す)
 * active?: boolean;                                           // パネルが表に出ているか(既定 true)
 * onOpenTmux?: (session: string, detachOthers: boolean) => void;   // +page の openTmuxTab(要件95 契約6 の形で開く)
 * onOpenAttach?: (sessionId: string, name: string) => void;        // +page の openClaudeAttachTab
 * onLaunch?: (kind: 'claude' | 'codex') => void;              // 周回1 のまま(任意)
 * export function openLaunchMenu(): void;                     // 周回1 のまま
 * ```
 * Rust との口(引数はこれだけ。契約11 の 1):
 * - `invoke('agent_panel_set_shown', { shown })`: mount で active の値・active が変わるたび・表に出たまま消えるとき false(契約3 の 2)
 * - `invoke('agent_panel_list')` → `AgentPanelListing`(acceptance_req102b.rs と同じ camelCase): mount で 1 回・
 *   `AGENTS_SNAPSHOT_EVENT`(`$lib/agents/snapshot`)を受けるたび・rootUri が変わったとき
 * - `invoke('agent_panel_open', { key })` → `{ action: 'shown' } | { action: 'tmux', session } | { action: 'attach', id, name } |
 *   { action: 'notice', text } | { action: 'nothing' }`。tmux → `onOpenTmux(session, detachOthers)`・attach → `onOpenAttach(id, name)`・
 *   notice → `data-testid="agents-click-notice"` に 1 行(`AGENTS_PANEL_NOTICE_MS` で消える)
 * - `invoke('agent_panel_new_session', { kind, name })` → `{ id, name }` → `onOpenTmux(name, false)`
 * DOM:
 * - 行 `data-testid="agents-row-<key>"`(`sortAgentPanelRows` の順・中身は `agentPanelRowView`)。状態の記号と文字は
 *   `data-testid="agents-status-<key>"` で、色は `style:color="var(<statusColorToken>)"`(Agents の窓と同じ)
 * - 行が無い → `agents-empty`(`No agents in this folder.`)。ssh の root → 要件108 ステージ2 で改め(R3): そのマシンの root の下の行を
 *   出し、「+」も押せる(もとは `agents-notice` に `AGENTS_PANEL_REMOTE_MESSAGE`・「+」が disabled・行も空の文言も出さない)
 * - `agentPanelLaunchState(listing)` の notice は `agents-notice`・灰色の項目は「+」のメニューの `role="menuitem"` が disabled
 * - 一覧の取得の失敗(`listing.failure`)は `agents-failure` に 1 行(行はそのまま出す)
 * - 種類を選ぶと名前の欄 `agents-name-input`(既定値= `listing.defaultName`)。Enter で作る・Escape でやめる。誤りは `agents-name-error`
 * - 右クリック → `role="menu"` の `Open`・`Copy Folder Path`(tmux の行には `Open and Detach Others` を Open の直後に)。
 *   Copy Folder Path は `navigator.clipboard.writeText(agentPanelFolderPath(row.cwd, listing.home))`
 * - `$lib/agents/agent-panel` に `export const AGENTS_PANEL_NOTICE_MS = 4000`・
 *   `export function agentPanelFolderPath(cwd: string | null, home: string): string | null`(`~` と `~/…` を home で戻す。無い・相対 → null)
 *
 * ## 判断の記録(test-writer 2026-12-10 周回2)
 * - 一覧の範囲は Rust が実際のパスで決める(周回1 の panel_rows)ので、パネルは AGENTS_SNAPSHOT_EVENT を合図に agent_panel_list を
 *   取り直す(スナップショットの中身を自分で絞らない)
 * - 「数秒で消える」は 4 秒に決めた(AGENTS_PANEL_NOTICE_MS)
 * - tmux の行かどうかは行の `origin.place === 'tmux'` で決める(Open and Detach Others を出すか)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';

type AnyRow = Record<string, unknown> & { key: string };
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
};
type OpenAnswer =
	| { action: 'shown' }
	| { action: 'tmux'; session: string }
	| { action: 'attach'; id: string; name: string }
	| { action: 'notice'; text: string }
	| { action: 'nothing' };

const NOW = 1_796_500_000_000;

function row(key: string, over: Record<string, unknown> = {}): AnyRow {
	return {
		key,
		kind: 'claude',
		origin: { place: 'vellis', session_id: 7, label: 'main', root_name: 'vellis', tab_title: 'Terminal' },
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name: 'fix-tests',
		cwd: '~/work/vellis',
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

const VELLIS_DONE = row('terminal:7', {
	status: { kind: 'done' },
	display: { symbol: '✓', label: 'Done', detail: null },
	name: 'release-notes',
	cwd: '~/work/vellis/docs',
	started_at_ms: NOW - 100_000,
});
const TMUX_WORKING = row('pid:4101', {
	origin: { place: 'tmux', tty: 'ttys031', session: 'coo' },
	status: { kind: 'working', progress: 40 },
	display: { symbol: '●', label: 'Working', detail: '40%' },
	name: 'fix-tests',
	cwd: '~/work/vellis',
	children: [{ id: 'a' }, { id: 'b' }],
});
const BG_IDLE = row('pid:45898', { origin: { place: 'background', tty: null }, name: 'nightly', kind: 'claude', started_at_ms: NOW - 50_000 });
const CODEX_ITERM = row('pid:5200', {
	kind: 'codex',
	origin: { place: 'app', name: 'iTerm', tty: 'ttys004' },
	status: { kind: 'unknown' },
	display: { symbol: '?', label: 'Unknown', detail: null },
	name: '—',
	cwd: '~/work/vellis/src',
});

let listing: Listing;
let openAnswer: OpenAnswer = { action: 'shown' };
let newSessionError: string | null = null;
const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];
const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (cmd === 'agent_panel_list') return JSON.parse(JSON.stringify(listing));
	if (cmd === 'agent_panel_open') return openAnswer;
	if (cmd === 'agent_panel_new_session') {
		if (newSessionError) throw newSessionError;
		return { id: '$12', name: String(args?.name) };
	}
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

const handlers = new Map<string, Array<(event: { payload: unknown }) => void>>();
vi.mock('@tauri-apps/api/event', () => ({
	listen: vi.fn(async (event: string, cb: (event: { payload: unknown }) => void) => {
		const list = handlers.get(event) ?? [];
		list.push(cb);
		handlers.set(event, list);
		return () => {
			const now = handlers.get(event) ?? [];
			handlers.set(
				event,
				now.filter((h) => h !== cb)
			);
		};
	}),
	emit: vi.fn(async () => undefined),
}));

import AgentSessionsPanel from './AgentSessionsPanel.svelte';
import {
	AGENTS_PANEL_EMPTY_MESSAGE,
	AGENTS_PANEL_NOTICE_MS,
	AGENTS_PANEL_REMOTE_MESSAGE,
	agentPanelFolderPath,
	agentPanelRowView,
	sortAgentPanelRows,
} from '$lib/agents/agent-panel';
import { AGENTS_SNAPSHOT_EVENT, type AgentRow } from '$lib/agents/snapshot';
import { statusColorToken } from '$lib/agents/status-color';
import { CJK } from '$lib/cjk.testkit';

const ROOT = 'file:///Users/someone/work/vellis';
const of = (cmd: string) => calls.filter((c) => c.cmd === cmd);
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
const menuItem = (text: string) => {
	const item = menuItems().find((el) => el.textContent?.trim() === text);
	expect(item, `menu item ${text} (found: ${menuItems().map((e) => e.textContent?.trim()).join(', ')})`).toBeDefined();
	return item!;
};
const text = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

type Props = Partial<{
	rootUri: string | null;
	active: boolean;
	onOpenTmux: (session: string, detachOthers: boolean) => void;
	onOpenAttach: (sessionId: string, name: string) => void;
}>;

function mount(props: Props = {}) {
	const onOpenTmux = props.onOpenTmux ?? vi.fn();
	const onOpenAttach = props.onOpenAttach ?? vi.fn();
	const result = render(AgentSessionsPanel, { props: { rootUri: ROOT, active: true, onOpenTmux, onOpenAttach, ...props } as never });
	return { ...result, onOpenTmux, onOpenAttach };
}

async function settled() {
	await tick();
	await Promise.resolve();
	await tick();
}

function emitSnapshot() {
	for (const h of handlers.get(AGENTS_SNAPSHOT_EVENT) ?? []) h({ payload: { machines: [] } });
}

beforeEach(() => {
	listing = {
		rows: [BG_IDLE, CODEX_ITERM, VELLIS_DONE, TMUX_WORKING],
		rootDisplay: '~/work/vellis',
		home: '/Users/someone',
		remote: false,
		tmuxAvailable: true,
		claudeFound: true,
		codexFound: true,
		failure: null,
		defaultName: 'vellis',
	};
	openAnswer = { action: 'shown' };
	newSessionError = null;
	calls.length = 0;
	invoke.mockClear();
	handlers.clear();
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// AC-102-5 表に出ていることを Rust に知らせる
// ---------------------------------------------------------------------------

describe('AC-102-5: パネルが表に出ている間は 2 秒の間隔(agent_panel_set_shown)', () => {
	it('mount で { shown: true }・active=false で { shown: false }・戻すと true・表のまま消えると false', async () => {
		const { rerender, unmount } = mount({ active: true });
		await waitFor(() => expect(of('agent_panel_set_shown').at(-1)?.args).toEqual({ shown: true }));
		await rerender({ active: false } as never);
		await waitFor(() => expect(of('agent_panel_set_shown').at(-1)?.args).toEqual({ shown: false }));
		await rerender({ active: true } as never);
		await waitFor(() => expect(of('agent_panel_set_shown').at(-1)?.args).toEqual({ shown: true }));
		unmount();
		await settled();
		expect(of('agent_panel_set_shown').at(-1)?.args).toEqual({ shown: false });
	});

	it('隠れたまま mount → { shown: false }(true は送らない)', async () => {
		mount({ active: false });
		await waitFor(() => expect(of('agent_panel_set_shown').at(-1)?.args).toEqual({ shown: false }));
		await settled();
		expect(of('agent_panel_set_shown').some((c) => c.args?.shown === true)).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// AC-102-4 一覧の描画
// ---------------------------------------------------------------------------

describe('AC-102-4: 一覧(agent_panel_list の行を rank → 新しい順に・1 行の中身は agentPanelRowView)', () => {
	it('mount で agent_panel_list を引数なしで呼び、並べて描く', async () => {
		mount();
		await waitFor(() => expect(screen.getByTestId('agents-row-terminal:7')).toBeTruthy());
		expect(of('agent_panel_list')[0].args ?? {}).toEqual({});
		const order = [...document.querySelectorAll<HTMLElement>('[data-testid^="agents-row-"]')].map((el) =>
			el.getAttribute('data-testid')!.slice('agents-row-'.length)
		);
		expect(order).toEqual(sortAgentPanelRows(listing.rows as unknown as AgentRow[]).map((r) => r.key));
		expect(order).toEqual(['pid:4101', 'terminal:7', 'pid:45898', 'pid:5200']);
	});

	it('1 行に状態の記号と文字・名前・種類・フォルダ・場所・サブエージェントの数。色は状態の色のトークン', async () => {
		mount();
		await waitFor(() => expect(screen.getByTestId('agents-row-pid:4101')).toBeTruthy());
		for (const r of listing.rows) {
			const view = agentPanelRowView(r as unknown as AgentRow, listing.rootDisplay);
			const line = text(screen.getByTestId(`agents-row-${r.key}`));
			for (const part of [view.symbol, view.label, view.name, view.kind, view.place]) expect(line).toContain(part);
			if (view.folder !== '') expect(line).toContain(view.folder);
			if (view.detail) expect(line).toContain(view.detail);
			if (view.subagents) expect(line).toContain(view.subagents);
			const status = screen.getByTestId(`agents-status-${r.key}`);
			expect(text(status)).toContain(view.symbol);
			expect(text(status)).toContain(view.label);
			expect(status.getAttribute('style') ?? '').toContain(`var(${statusColorToken((r as unknown as AgentRow).status)})`);
		}
		const tmux = text(screen.getByTestId('agents-row-pid:4101'));
		expect(tmux).toContain('tmux: coo');
		expect(tmux).toContain('2 subagents');
		expect(text(screen.getByTestId('agents-row-pid:5200'))).toContain('Codex');
		expect(text(screen.getByTestId('agents-row-terminal:7'))).toContain('docs');
	});

	it('AGENTS_SNAPSHOT_EVENT を受けるたびに取り直す(スナップショットは 1 つ=契約3 の 1)', async () => {
		mount();
		await waitFor(() => expect(of('agent_panel_list')).toHaveLength(1));
		await waitFor(() => expect(handlers.get(AGENTS_SNAPSHOT_EVENT)?.length ?? 0).toBeGreaterThan(0));
		listing = { ...listing, rows: [VELLIS_DONE] };
		emitSnapshot();
		await waitFor(() => expect(of('agent_panel_list')).toHaveLength(2));
		await waitFor(() => expect(screen.queryByTestId('agents-row-pid:4101')).toBeNull());
		expect(screen.getByTestId('agents-row-terminal:7')).toBeTruthy();
	});

	it('行が無ければ No agents in this folder.', async () => {
		listing = { ...listing, rows: [] };
		mount();
		await waitFor(() => expect(of('agent_panel_list')).toHaveLength(1));
		await settled();
		await waitFor(() => expect(text(screen.getByTestId('agents-empty'))).toBe(AGENTS_PANEL_EMPTY_MESSAGE));
		expect(AGENTS_PANEL_EMPTY_MESSAGE).toBe('No agents in this folder.');
	});

	it('行があれば空の文言は出さない', async () => {
		mount();
		await waitFor(() => expect(screen.getByTestId('agents-row-terminal:7')).toBeTruthy());
		expect(screen.queryByTestId('agents-empty')).toBeNull();
	});

	it('取得の失敗(failure)は 1 行で出し、行はそのまま', async () => {
		listing = { ...listing, failure: 'Could not read the agents list.' };
		mount();
		await waitFor(() => expect(text(screen.getByTestId('agents-failure'))).toBe('Could not read the agents list.'));
		expect(screen.getByTestId('agents-row-terminal:7')).toBeTruthy();
	});
});

// ---------------------------------------------------------------------------
// AC-102-13 見つからないとき・ssh の root
// ---------------------------------------------------------------------------

describe('AC-102-13: 「+」の灰色と 1 行(契約10)', () => {
	async function openPlus() {
		await waitFor(() => expect(of('agent_panel_list').length).toBeGreaterThan(0));
		await settled();
		await fireEvent.click(screen.getByTestId('agents-new'));
		await waitFor(() => expect(menuItems()).toHaveLength(2));
	}
	const disabled = (label: string) => (menuItem(label) as HTMLButtonElement).disabled;

	it('全部あれば 2 つとも押せる', async () => {
		mount();
		await openPlus();
		expect(disabled('Claude Code')).toBe(false);
		expect(disabled('Codex')).toBe(false);
		expect(screen.queryByTestId('agents-notice')).toBeNull();
	});

	it('tmux が無い → 2 つとも灰色・tmux is not installed.(一覧は出す)', async () => {
		listing = { ...listing, tmuxAvailable: false };
		mount();
		await openPlus();
		expect(disabled('Claude Code')).toBe(true);
		expect(disabled('Codex')).toBe(true);
		expect(text(screen.getByTestId('agents-notice'))).toBe('tmux is not installed.');
		expect(screen.getByTestId('agents-row-terminal:7')).toBeTruthy();
	});

	it('claude が無い → Claude Code だけ灰色・Claude Code was not found.', async () => {
		listing = { ...listing, claudeFound: false };
		mount();
		await openPlus();
		expect(disabled('Claude Code')).toBe(true);
		expect(disabled('Codex')).toBe(false);
		expect(text(document.querySelector('.agents-panel'))).toContain('Claude Code was not found.');
	});

	it('codex が無い → Codex だけ灰色', async () => {
		listing = { ...listing, codexFound: false };
		mount();
		await openPlus();
		expect(disabled('Claude Code')).toBe(false);
		expect(disabled('Codex')).toBe(true);
	});

	it('灰色の項目を押しても agent_panel_new_session を送らず、名前の欄も開かない', async () => {
		listing = { ...listing, codexFound: false };
		mount();
		await openPlus();
		await fireEvent.click(menuItem('Codex'));
		await settled();
		expect(screen.queryByTestId('agents-name-input')).toBeNull();
		expect(of('agent_panel_new_session')).toHaveLength(0);
	});

	// 要件108 ステージ2 で改め(承認済みの書き換え R3・2026-12-12 由谷): ssh の root はそのマシンの root の下の行を出し、「+」で作れる(契約11・13)
	it('ssh の root → 行を出す・Agents are not available for remote folders. は出さない・「+」は押せる(要件108 契約11・13)', async () => {
		listing = { ...listing, remote: true };
		mount({ rootUri: 'ssh://mini/Users/someone/work' });
		await waitFor(() => expect(screen.getByTestId('agents-row-pid:4101')).toBeTruthy());
		expect(AGENTS_PANEL_REMOTE_MESSAGE).toBe('Agents are not available for remote folders.');
		expect(screen.queryByTestId('agents-notice')).toBeNull();
		expect((screen.getByTestId('agents-new') as HTMLButtonElement).disabled).toBe(false);
		expect(screen.queryByTestId('agents-empty')).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// AC-102-7・8・9 クリック
// ---------------------------------------------------------------------------

describe('AC-102-7・8・9・14: 行を押す → agent_panel_open({ key }) の答えで開く', () => {
	async function press(key: string) {
		await waitFor(() => expect(screen.getByTestId(`agents-row-${key}`)).toBeTruthy());
		await fireEvent.click(screen.getByTestId(`agents-row-${key}`));
		await waitFor(() => expect(of('agent_panel_open').length).toBeGreaterThan(0));
		await settled();
	}

	it('渡すのは行の識別子だけ(pid・tty・場所・名前を渡さない=契約11 の 1)', async () => {
		mount();
		await press('pid:4101');
		const args = of('agent_panel_open')[0].args!;
		expect(Object.keys(args)).toEqual(['key']);
		expect(args.key).toBe('pid:4101');
	});

	it('Vellis の行(shown)→ 親は何もしない(Rust がそのタブを表にした)', async () => {
		const { onOpenTmux, onOpenAttach } = mount();
		openAnswer = { action: 'shown' };
		await press('terminal:7');
		expect(of('agent_panel_open')[0].args).toEqual({ key: 'terminal:7' });
		expect(onOpenTmux).not.toHaveBeenCalled();
		expect(onOpenAttach).not.toHaveBeenCalled();
		expect(screen.queryByTestId('agents-click-notice')).toBeNull();
	});

	it('tmux の行(tmux)→ onOpenTmux(session, false)', async () => {
		const { onOpenTmux } = mount();
		openAnswer = { action: 'tmux', session: 'coo' };
		await press('pid:4101');
		expect(onOpenTmux).toHaveBeenCalledWith('coo', false);
	});

	it('Background の行(attach)→ onOpenAttach(id, name)', async () => {
		const { onOpenAttach } = mount();
		openAnswer = { action: 'attach', id: 'd14cba8b', name: 'nightly' };
		await press('pid:45898');
		expect(onOpenAttach).toHaveBeenCalledWith('d14cba8b', 'nightly');
	});

	it('ペインが引けない・ほかの場所(notice)→ 開かずに 1 行。AGENTS_PANEL_NOTICE_MS で消える', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		const { onOpenTmux, onOpenAttach } = mount();
		openAnswer = { action: 'notice', text: "Running in iTerm — it can't be shown here." };
		await press('pid:5200');
		await waitFor(() => expect(text(screen.getByTestId('agents-click-notice'))).toBe("Running in iTerm — it can't be shown here."));
		expect(onOpenTmux).not.toHaveBeenCalled();
		expect(onOpenAttach).not.toHaveBeenCalled();
		expect(AGENTS_PANEL_NOTICE_MS).toBeGreaterThanOrEqual(2000);
		expect(AGENTS_PANEL_NOTICE_MS).toBeLessThanOrEqual(10000);
		vi.advanceTimersByTime(AGENTS_PANEL_NOTICE_MS + 50);
		await settled();
		await waitFor(() => expect(screen.queryByTestId('agents-click-notice')).toBeNull());
	});

	it('スナップショットに無い行(nothing)→ 何もしない', async () => {
		const { onOpenTmux, onOpenAttach } = mount();
		openAnswer = { action: 'nothing' };
		await press('terminal:7');
		expect(onOpenTmux).not.toHaveBeenCalled();
		expect(onOpenAttach).not.toHaveBeenCalled();
		expect(screen.queryByTestId('agents-click-notice')).toBeNull();
	});
});

describe('AC-102-8・9: 右クリックのメニュー(契約7 の 5)', () => {
	async function rightClick(key: string) {
		await waitFor(() => expect(screen.getByTestId(`agents-row-${key}`)).toBeTruthy());
		await fireEvent.contextMenu(screen.getByTestId(`agents-row-${key}`));
		await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(2));
	}

	it('tmux の行: Open・Open and Detach Others・Copy Folder Path。Open and Detach Others → onOpenTmux(session, true)', async () => {
		const { onOpenTmux } = mount();
		openAnswer = { action: 'tmux', session: 'coo' };
		await rightClick('pid:4101');
		// 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1・AC-110-1): 右クリックのメニューの末尾(Copy Folder Path の後)に End Session… を足す。
		// 要件116 で改めた(2026-12-16・仕様の変更に合わせる。根拠= req-116.md 起案時判断 (a)(f)・契約1): Copy Folder Path の後・End Session… の前に Rename Session… が入る。
		expect(menuItems().map((el) => el.textContent?.trim())).toEqual(['Open', 'Open and Detach Others', 'Copy Folder Path', 'Rename Session…', 'End Session…']);
		for (const el of menuItems()) expect(CJK.test(el.textContent ?? '')).toBe(false);
		await fireEvent.click(menuItem('Open and Detach Others'));
		await waitFor(() => expect(onOpenTmux).toHaveBeenCalledWith('coo', true));
		expect(of('agent_panel_open').at(-1)!.args).toEqual({ key: 'pid:4101' });

		await rightClick('pid:4101');
		await fireEvent.click(menuItem('Open'));
		await waitFor(() => expect(onOpenTmux).toHaveBeenLastCalledWith('coo', false));
	});

	it('tmux でない行: Open・Copy Folder Path だけ', async () => {
		mount();
		await rightClick('terminal:7');
		// 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1・AC-110-1): 右クリックのメニューの末尾(Copy Folder Path の後)に End Session… を足す。
		// 要件116 で改めた(2026-12-16・仕様の変更に合わせる。根拠= req-116.md 起案時判断 (a)(f)・契約1): Copy Folder Path の後・End Session… の前に Rename Session… が入る。
		expect(menuItems().map((el) => el.textContent?.trim())).toEqual(['Open', 'Copy Folder Path', 'Rename Session…', 'End Session…']);
		await fireEvent.click(menuItem('Open'));
		await waitFor(() => expect(of('agent_panel_open').at(-1)!.args).toEqual({ key: 'terminal:7' }));
	});

	it('Copy Folder Path は cwd の絶対パスを書き写す(~ は home に戻す)', async () => {
		const writeText = vi.fn(async () => undefined);
		Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
		mount();
		await rightClick('terminal:7');
		await fireEvent.click(menuItem('Copy Folder Path'));
		await waitFor(() => expect(writeText).toHaveBeenCalledWith('/Users/someone/work/vellis/docs'));
		expect(of('agent_panel_open')).toHaveLength(0);
	});

	it('agentPanelFolderPath: ~ と ~/… を home で戻す・絶対パスはそのまま・無い・相対は null', () => {
		expect(agentPanelFolderPath('~/work/vellis', '/Users/someone')).toBe('/Users/someone/work/vellis');
		expect(agentPanelFolderPath('~', '/Users/someone/')).toBe('/Users/someone');
		expect(agentPanelFolderPath('/opt/work', '/Users/someone')).toBe('/opt/work');
		expect(agentPanelFolderPath(null, '/Users/someone')).toBeNull();
		expect(agentPanelFolderPath('', '/Users/someone')).toBeNull();
		expect(agentPanelFolderPath('work/x', '/Users/someone')).toBeNull();
		expect(agentPanelFolderPath('~/x', '')).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// AC-102-11 新しいセッション
// ---------------------------------------------------------------------------

describe('AC-102-11: 新しいセッション(種類 → 名前 → agent_panel_new_session → tmux のタブ)', () => {
	async function chooseKind(label: string) {
		await waitFor(() => expect(of('agent_panel_list').length).toBeGreaterThan(0));
		await settled();
		await fireEvent.click(screen.getByTestId('agents-new'));
		await waitFor(() => expect(menuItems()).toHaveLength(2));
		await fireEvent.click(menuItem(label));
		await waitFor(() => expect(screen.getByTestId('agents-name-input')).toBeTruthy());
	}

	it('名前の欄の既定値は defaultName(要件95 の関数で Rust が決めた名前)。Enter → { kind, name } だけを送り、onOpenTmux(name, false)', async () => {
		listing = { ...listing, defaultName: 'vellis-2' };
		const { onOpenTmux } = mount();
		await chooseKind('Claude Code');
		const input = screen.getByTestId('agents-name-input') as HTMLInputElement;
		expect(input.value).toBe('vellis-2');
		await fireEvent.keyDown(input, { key: 'Enter' });
		await waitFor(() => expect(of('agent_panel_new_session')).toHaveLength(1));
		const args = of('agent_panel_new_session')[0].args!;
		expect(Object.keys(args).sort()).toEqual(['kind', 'name']);
		expect(args).toEqual({ kind: 'claude', name: 'vellis-2' });
		await waitFor(() => expect(onOpenTmux).toHaveBeenCalledWith('vellis-2', false));
		await waitFor(() => expect(screen.queryByTestId('agents-name-input')).toBeNull());
	});

	it('Codex を選んで名前を変える → { kind: codex, name }', async () => {
		const { onOpenTmux } = mount();
		await chooseKind('Codex');
		const input = screen.getByTestId('agents-name-input') as HTMLInputElement;
		await fireEvent.input(input, { target: { value: 'review' } });
		await fireEvent.keyDown(input, { key: 'Enter' });
		await waitFor(() => expect(of('agent_panel_new_session')[0]?.args).toEqual({ kind: 'codex', name: 'review' }));
		await waitFor(() => expect(onOpenTmux).toHaveBeenCalledWith('review', false));
	});

	it('Escape でやめる(送らない)', async () => {
		mount();
		await chooseKind('Claude Code');
		await fireEvent.keyDown(screen.getByTestId('agents-name-input'), { key: 'Escape' });
		await waitFor(() => expect(screen.queryByTestId('agents-name-input')).toBeNull());
		expect(of('agent_panel_new_session')).toHaveLength(0);
	});

	it('誤り(要件95 の文言)は名前の欄の下に出し、欄は残す・タブは開かない', async () => {
		newSessionError = 'A tmux session named vellis already exists.';
		const { onOpenTmux } = mount();
		await chooseKind('Claude Code');
		await fireEvent.keyDown(screen.getByTestId('agents-name-input'), { key: 'Enter' });
		await waitFor(() => expect(text(screen.getByTestId('agents-name-error'))).toBe('A tmux session named vellis already exists.'));
		expect(screen.getByTestId('agents-name-input')).toBeTruthy();
		expect(onOpenTmux).not.toHaveBeenCalled();
	});

	it('File ▸ New Agent Session… の openLaunchMenu は周回1 のまま種類のメニューを開く', async () => {
		const { component } = mount();
		await waitFor(() => expect(of('agent_panel_list').length).toBeGreaterThan(0));
		(component as unknown as { openLaunchMenu: () => void }).openLaunchMenu();
		await waitFor(() => expect(menuItems().map((el) => el.textContent?.trim())).toEqual(['Claude Code', 'Codex']));
	});
});

// ---------------------------------------------------------------------------
// 2026-12-10 直し 1(reviewer 3): File ▸ New Agent Session… は ssh の root と tmux が無いときはパネルを出すだけ(契約10 の 1・4)
// 実装への契約: `openLaunchMenu()` は、読めた一覧が `remote` か `tmuxAvailable === false` のとき種類のメニューを開かない
// (「+」は今のまま灰色・notice の 1 行も今のまま)。それ以外は周回1 のまま開く。
// ---------------------------------------------------------------------------

describe('reviewer 3: File ▸ New Agent Session… は、ssh の root と tmux が無いときは種類のメニューを開かない', () => {
	it('tmux が無い → openLaunchMenu を呼んでもメニューは出ない(tmux is not installed. と行はそのまま)', async () => {
		listing = { ...listing, tmuxAvailable: false };
		const { component } = mount();
		await waitFor(() => expect(text(screen.getByTestId('agents-notice'))).toBe('tmux is not installed.'));
		(component as unknown as { openLaunchMenu: () => void }).openLaunchMenu();
		await settled();
		expect(menuItems()).toHaveLength(0);
		expect(document.querySelector('.agents-menu-launch')).toBeNull();
		expect(text(screen.getByTestId('agents-notice'))).toBe('tmux is not installed.');
		expect(screen.getByTestId('agents-row-terminal:7')).toBeTruthy();
	});

	// 要件108 ステージ2 で改め(承認済みの書き換え R3・2026-12-12 由谷): ssh の root でも「+」のメニューが出る(契約13)
	it('ssh の root → openLaunchMenu でメニューが出る(要件108 契約13・remote の 1 行は出さない)', async () => {
		listing = { ...listing, remote: true, rows: [] };
		const { component } = mount({ rootUri: 'ssh://mini/Users/someone/work' });
		await waitFor(() => expect(screen.getByTestId('agents-empty')).toBeTruthy());
		(component as unknown as { openLaunchMenu: () => void }).openLaunchMenu();
		await waitFor(() => expect(menuItems().map((el) => el.textContent?.trim())).toEqual(['Claude Code', 'Codex']));
		expect(document.querySelector('.agents-menu-launch')).not.toBeNull();
		expect(screen.queryByTestId('agents-notice')).toBeNull();
	});

	it('tmux があり ssh でない → 今までどおり開く(claude が無くても、灰色の項目つきで開く)', async () => {
		listing = { ...listing, claudeFound: false };
		const { component } = mount();
		await waitFor(() => expect(of('agent_panel_list').length).toBeGreaterThan(0));
		await settled();
		(component as unknown as { openLaunchMenu: () => void }).openLaunchMenu();
		await waitFor(() => expect(menuItems().map((el) => el.textContent?.trim())).toEqual(['Claude Code', 'Codex']));
		expect((menuItem('Claude Code') as HTMLButtonElement).disabled).toBe(true);
	});
});
