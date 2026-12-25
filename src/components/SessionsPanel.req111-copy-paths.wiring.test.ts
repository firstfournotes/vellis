/**
 * 要件111 ステージ1 の見直し(/code-review 1 回目の指摘 3)の受け入れテスト — 子の行の Copy Folder Path(component プロジェクト・JSDOM)。
 * 正本= docs/requirements/req-111.md 契約14・Issue #1047 の決まり(`paths`= 行の key → 生の cwd。表示の値と違う行だけ)。
 * Rust の側(`tmux_list` の答えの `paths`)は src-tauri/tests/acceptance_req111g.rs、`agent_panel_list` の `paths` は
 * SessionsPanel.agents-issue1047.wiring.test.ts(変えていない)。
 *
 * 子の行のエージェントは `tmux_list` の行から来る。cwd が root の外のものは `agent_panel_list` の範囲に無く、生のパスは `tmux_list` の `paths` にしか無い。
 *
 * ## 実装への契約(test-writer 2026-12-23。implementer はこれに従う)
 * - エージェントの行の Copy Folder Path は、`agent_panel_list` か `tmux_list` の答えの `paths` に行の key があればその生のパス(`~` は home に戻す)、
 *   どちらにも無ければ今のまま `agent.cwd`。`$lib/tmux-panel` の `TmuxListing` に任意の `paths?: Record<string, string>` を足す
 *
 * ## 赤の源
 * 今の copyAgentFolder は `agentListing.paths` だけを引くので、1・2 が無害化したパスをコピーして赤。3 は最初から緑の見張り。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';

const HOME = '/Users/someone';
const ZWSP = '\u200b';
const RLO = '\u202e';

function child(key: string, cwd: string) {
	return {
		key,
		kind: 'claude',
		origin: { place: 'tmux', tty: 'ttys031', session: 'notes' },
		status: { kind: 'working' },
		display: { symbol: '●', label: 'Working', detail: null },
		name: `agent-${key}`,
		cwd,
		session_id: null,
		pid: Number(key.replace(/\D/g, '')),
		started_at_ms: 1_797_000_000_000,
		changed_at_ms: 1_797_000_000_000,
		msg: null,
		children: [],
		active_children: 0,
		usage: null
	};
}

/** 表示の値(無害化したもの)。`pid:101` は root の下、`pid:102`・`pid:103` は root の外。 */
const IN_ROOT = child('pid:101', '~/w/notes');
const HOME_OUT = child('pid:102', '~/w/myrepo/sub');
const ABS_OUT = child('pid:103', '/srv/rtl-wt');

let tmuxPaths: Record<string, string> | undefined;
const invoke = vi.fn(async (cmd: string, _args?: Record<string, unknown>) => {
	if (cmd === 'agent_panel_list') {
		return {
			rows: [IN_ROOT],
			rootDisplay: '~/w/notes',
			home: HOME,
			remote: false,
			tmuxAvailable: true,
			claudeFound: true,
			codexFound: true,
			failure: null,
			defaultName: 'notes',
			worktrees: {}
		};
	}
	if (cmd === 'tmux_list') {
		return {
			available: true,
			remote: false,
			defaultName: 'notes-2',
			rows: [
				{ id: '$1', name: 'notes', title: 'zsh', folder: '.', opened: 'none', activity: 1_797_000_000, age: '1 min ago', path: `${HOME}/w/notes`, agents: [IN_ROOT, HOME_OUT, ABS_OUT] }
			],
			...(tmuxPaths ? { paths: tmuxPaths } : {})
		};
	}
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn(async () => undefined) }));
vi.mock('$lib/events', () => ({ listen: vi.fn(async () => () => {}) }));

import SessionsPanel from './SessionsPanel.svelte';

const writeText = vi.fn(async (_text: string) => undefined);

/** 子の行を右クリックして Copy Folder Path を押し、コピーした文を返す。 */
async function copyFolderPathOf(key: string): Promise<string> {
	const row = await screen.findByTestId(`agents-row-${key}`);
	expect(row.classList.contains('session-child'), 'test setup: a child row').toBe(true);
	await fireEvent.contextMenu(row);
	const item = [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')].find((el) => el.textContent?.trim() === 'Copy Folder Path');
	expect(item, 'the menu has Copy Folder Path').toBeDefined();
	writeText.mockClear();
	await fireEvent.click(item!);
	await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
	return writeText.mock.calls[0]![0];
}

beforeEach(() => {
	tmuxPaths = { 'pid:102': `~/w/my${ZWSP}repo/sub`, 'pid:103': `/srv/rt${RLO}l-wt` };
	Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
	render(SessionsPanel, { props: { rootUri: 'file:///Users/someone/w/notes', active: true, windowFocused: false } as never });
});

afterEach(() => {
	cleanup();
	localStorage.clear();
});

describe('契約14・#1047: 子の行の Copy Folder Path は `tmux_list` の `paths` の生のパスをコピーする', () => {
	it('root の外のエージェント(`~/…`): 生のパスを home に戻して', async () => {
		expect(await copyFolderPathOf('pid:102')).toBe(`${HOME}/w/my${ZWSP}repo/sub`);
	});

	it('root の外のエージェント(絶対): 生のパスのまま。画面には生の文字を出さない', async () => {
		expect(await copyFolderPathOf('pid:103')).toBe(`/srv/rt${RLO}l-wt`);
		expect(document.body.textContent ?? '').not.toContain(RLO);
	});

	it('`paths` に無い行は今のまま cwd', async () => {
		expect(await copyFolderPathOf('pid:101')).toBe(`${HOME}/w/notes`);
	});
});
