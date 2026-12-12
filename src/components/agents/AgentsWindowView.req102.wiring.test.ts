/**
 * 要件102 ステージ1 周回1 の受け入れテスト — AC-102-12「Codex の行は Agents の窓にも出る(種類 Codex)」の画面の側(component プロジェクト・JSDOM)。
 * 正本= docs/requirements/req-102.md 契約5 の 5・契約12 の 3(Agents の窓は Codex の行が加わることのほかは変えない)。
 * Rust の側(Codex の行がスナップショットに入る)は src-tauri/tests/acceptance_req102.rs。
 *
 * ## 実装への契約(test-writer 決定 2026-12-10)
 * - `AgentsWindowView.svelte` は `kind === 'codex'` の行にだけ、種類の印 `<… data-testid="agent-kind-{row.key}">Codex</…>` を出す
 *   (名前の欄 `agent-name-<key>` の隣。文字は `$lib/agents/agent-panel` の `agentKindLabel` と同じ `Codex`)
 * - Claude Code の行には種類の印を出さない(今の行の表示を変えない=brief の「種類の表示は Codex の行にだけ出す」)
 *
 * ## 赤の源
 * 今の部品に `agent-kind-<key>` が無いので Codex の行の検査が赤(描画自体は通る)。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/svelte';

import AgentsWindowView from './AgentsWindowView.svelte';
import type { AgentRow, AgentsSnapshot, PlaceGroup } from '$lib/agents/snapshot';

const NOW = 1_796_500_000_000;

function row(key: string, over: Partial<AgentRow> = {}): AgentRow {
	return {
		key,
		kind: 'claude',
		origin: { place: 'tmux', tty: 'ttys003', session: 'coo' } as AgentRow['origin'],
		status: { kind: 'unknown', detail: null },
		display: { symbol: '?', label: 'Unknown', detail: null },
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

function snapshot(rows: AgentRow[]): AgentsSnapshot {
	const tmux: PlaceGroup = { kind: { kind: 'tmux' }, title: 'tmux', waiting: 0, rows };
	return {
		machines: [{ name: 'This Mac', places: [tmux], remote: null }],
		waiting_count: 0,
		usage: { connected: false, five_hour: null, seven_day: null, by_session: {} },
		failure: null,
		stale: false,
		updated_at_ms: NOW - 3_000,
		generated_at_ms: NOW,
	};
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
			sshHosts: null,
			onLoadSshHosts: vi.fn(),
			onSetRemoteHosts: vi.fn(),
		} as never,
	});
}

const text = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe('AC-102-12: Codex の行は Agents の窓にも出て、種類 Codex が付く', () => {
	it('Codex の行: 名前 codex・? Unknown・種類 Codex', () => {
		renderView(snapshot([row('pid:7100', { kind: 'codex', name: 'codex', pid: 7100 }), row('pid:4101')]));
		expect(screen.getByTestId('agent-row-pid:7100')).toBeTruthy();
		expect(text(screen.getByTestId('agent-name-pid:7100'))).toBe('codex');
		expect(text(screen.getByTestId('agent-status-pid:7100'))).toContain('Unknown');
		expect(text(screen.getByTestId('agent-kind-pid:7100'))).toBe('Codex');
	});

	it('Claude Code の行には種類の印を出さない(今の表示のまま)', () => {
		renderView(snapshot([row('pid:7100', { kind: 'codex', name: 'codex', pid: 7100 }), row('pid:4101')]));
		expect(screen.getByTestId('agent-row-pid:4101')).toBeTruthy();
		expect(screen.queryByTestId('agent-kind-pid:4101')).toBeNull();
		expect(text(screen.getByTestId('agent-row-pid:4101'))).not.toContain('Claude Code');
	});
});
