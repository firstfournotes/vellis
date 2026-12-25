/**
 * 要件108 ステージ2(ssh の root の窓の Agents のパネル)の受け入れテスト — 純関数・`openAgentRow`・ページの配線(unit プロジェクト)
 * (docs/requirements/req-108.md 契約11〜14・12b・16 / AC-108-8・9・10・12 のページの側)。
 * 部品の描画は components/AgentSessionsPanel.req108.wiring.test.ts。Rust の側は src-tauri/tests/acceptance_req108b.rs。
 *
 * **実装の前に赤になる理由**: `agentPanelLaunchState` は ssh の root を「両方灰色・Agents are not available for remote folders.」にする。
 * `openAgentRow` は答えの `host` を渡さない。`+page.svelte` の `<AgentSessionsPanel onOpenTmux>` と `openRowFromAgentsWindow` の
 * `onOpenTmux` は `openTmuxTab`(2 引数)だけで、host で `openRemoteTmuxTab` に分かれない。`windowFocused` を渡していない。
 *
 * ## 実装への契約(test-writer 決定 2026-12-13)
 * - `$lib/agents/agent-panel`:
 *   - `AgentPanelLaunchInput` に `failure?: string | null`(一覧の答え `AgentPanelListing` はもともと `failure` を持つ)
 *   - `agentPanelLaunchState`: ssh の root(`remote`)で `failure` がある → `{ claude: false, codex: false, notice: failure }`(つながらない・
 *     読めない=「+」は灰色・1 行=契約14)。ssh の root で `failure` が無い → `{ claude: true, codex: true, notice: null }`(リモートの
 *     tmux・claude・codex があるかはここでは分からない。作れないときは作るときの誤り=名前の欄の 1 行)。手元の root は今のまま
 *     (`failure` を見ない)
 *   - `AgentPanelOpenAnswer` の `tmux`・`attach` に `host?: string`(Rust の `AgentPanelOpenAnswer`。ssh の root のときだけ来る)
 * - `$lib/agents/agent-panel-open` の `openAgentRow`: 答えに `host` があれば `onOpenTmux(session, detachOthers, host)`。無ければ今のまま
 *   `onOpenTmux(session, detachOthers)`(**3 つ目の引数を undefined で渡さない**=既存のテストの `toHaveBeenCalledWith('coo', false)` が
 *   引数の数まで見る)。`attach` は今のまま `onOpenAttach(id, name)`(ホストは Rust が窓の root から決める=acceptance_req108b.rs の判断の記録)
 * - `+page.svelte`: `<AgentSessionsPanel onOpenTmux={…}>` と `openRowFromAgentsWindow` の `onOpenTmux` が、host があれば
 *   `openRemoteTmuxTab(host, session, detachOthers)`(要件98・ステージ1 のリモートの tmux のタブ)、無ければ `openTmuxTab(` に渡す
 *   (矢印関数でも、`openTmuxTab` に 3 つ目の引数 host を足して中で分けてもよい)。`<AgentSessionsPanel windowFocused={windowFocused}>`
 *   (5 秒の取り直しは窓が前面のときだけ=契約7・14)
 *
 * ## 判断の記録(test-writer 2026-12-13)
 * - claude-attach のタブの中身に host を足さない: ssh の root の窓のタブは、そのホストにしかつながない(Rust が窓の root から決める)。
 *   窓の root が替わればタブは閉じる(要件102 のまま)
 * - ssh の root の「+」は、リモートの tmux・claude・codex の有無で灰色にしない(パネルの読みで分かるのは claude の一覧だけ)
 */
import { beforeEach, describe, expect, it, test, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

let answer: unknown = { action: 'shown' };
const invoke = vi.fn(async (_cmd: string, _args?: Record<string, unknown>) => answer);
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

import { AGENTS_PANEL_REMOTE_MESSAGE, agentPanelLaunchState, type AgentPanelLaunchInput } from './agent-panel';
import { openAgentRow } from './agent-panel-open';

// ---------------------------------------------------------------------------
// 契約13・14: 「+」の項目と 1 行
// ---------------------------------------------------------------------------

describe('AC-108-10・契約14: ssh の root の「+」', () => {
	const all = { remote: false, tmuxAvailable: true, claudeFound: true, codexFound: true };

	it('ssh の root で読めた → 両方押せる・1 行は無い(リモートの有無はここでは見ない)', () => {
		expect(agentPanelLaunchState({ ...all, remote: true, failure: null } as AgentPanelLaunchInput)).toEqual({ claude: true, codex: true, notice: null });
		expect(agentPanelLaunchState({ ...all, remote: true } as AgentPanelLaunchInput)).toEqual({ claude: true, codex: true, notice: null });
		expect(
			agentPanelLaunchState({ remote: true, tmuxAvailable: false, claudeFound: false, codexFound: false, failure: null } as AgentPanelLaunchInput)
		).toEqual({ claude: true, codex: true, notice: null });
	});

	it('ssh の root でつながらない・読めない → 両方灰色・その 1 行(要件94 の 1 行)', () => {
		const failure = 'Could not connect to mini: Connection refused';
		expect(agentPanelLaunchState({ ...all, remote: true, failure } as AgentPanelLaunchInput)).toEqual({ claude: false, codex: false, notice: failure });
		expect(agentPanelLaunchState({ ...all, remote: true, failure } as AgentPanelLaunchInput).notice).not.toBe(AGENTS_PANEL_REMOTE_MESSAGE);
	});

	it('手元の root は今のまま(failure を見ない)', () => {
		const failure = 'Could not read the agents: timed out';
		expect(agentPanelLaunchState({ ...all, failure } as AgentPanelLaunchInput)).toEqual({ claude: true, codex: true, notice: null });
		expect(agentPanelLaunchState({ ...all, tmuxAvailable: false, failure } as AgentPanelLaunchInput)).toEqual({
			claude: false,
			codex: false,
			notice: 'tmux is not installed.',
		});
		expect(agentPanelLaunchState({ ...all, claudeFound: false, failure } as AgentPanelLaunchInput)).toEqual({
			claude: false,
			codex: true,
			notice: 'Claude Code was not found.',
		});
	});
});

// ---------------------------------------------------------------------------
// 契約12・12b: 押したとき(openAgentRow は答えの host を渡す)
// ---------------------------------------------------------------------------

describe('AC-108-9・AC-108-12: openAgentRow は ssh の root の答えの host を onOpenTmux に渡す', () => {
	beforeEach(() => {
		invoke.mockClear();
		answer = { action: 'shown' };
	});

	async function press(detachOthers = false) {
		const onOpenTmux = vi.fn();
		const onOpenAttach = vi.fn();
		const onNotice = vi.fn();
		const onNothing = vi.fn();
		await openAgentRow('remote:mini:pid:700', detachOthers, { onOpenTmux, onOpenAttach, onNotice, onNothing });
		return { onOpenTmux, onOpenAttach, onNotice, onNothing };
	}

	it('tmux + host → onOpenTmux(session, detachOthers, host)。送るのは key だけ', async () => {
		answer = { action: 'tmux', session: 'coo', host: 'alice@mini:2222' };
		const { onOpenTmux, onOpenAttach } = await press();
		expect(onOpenTmux).toHaveBeenCalledTimes(1);
		expect(onOpenTmux).toHaveBeenCalledWith('coo', false, 'alice@mini:2222');
		expect(onOpenAttach).not.toHaveBeenCalled();
		expect(invoke).toHaveBeenCalledWith('agent_panel_open', { key: 'remote:mini:pid:700' });

		const again = await press(true);
		expect(again.onOpenTmux).toHaveBeenCalledWith('coo', true, 'alice@mini:2222');
	});

	it('tmux で host が無い(手元の root)→ 今のまま 2 つの引数だけ', async () => {
		answer = { action: 'tmux', session: 'coo' };
		const { onOpenTmux } = await press();
		expect(onOpenTmux).toHaveBeenCalledWith('coo', false);
		expect(onOpenTmux.mock.calls[0]).toHaveLength(2);
	});

	it('attach + host → onOpenAttach(id, name)(ホストは Rust が窓の root で決める)', async () => {
		answer = { action: 'attach', id: 'd14cba8b', name: 'nightly', host: 'mini' };
		const { onOpenAttach, onOpenTmux } = await press();
		expect(onOpenAttach).toHaveBeenCalledWith('d14cba8b', 'nightly');
		expect(onOpenTmux).not.toHaveBeenCalled();
	});

	it('notice は今のまま 1 行', async () => {
		answer = { action: 'notice', text: 'Running in Other — it can’t be shown here.' };
		const { onNotice } = await press();
		expect(onNotice).toHaveBeenCalledWith('Running in Other — it can’t be shown here.');
	});
});

// ---------------------------------------------------------------------------
// 配線(+page.svelte。ソース走査)
// ---------------------------------------------------------------------------

const SRC = resolve(__dirname, '..', '..');
const read = (rel: string) => readFileSync(resolve(SRC, rel), 'utf-8');

function withoutComments(src: string): string {
	return src
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/(^|[^:'"`])\/\/[^\n]*/gm, '$1');
}

function balanced(src: string, from: number, open = '(', close = ')'): string {
	const at = src.indexOf(open, from);
	let depth = 0;
	for (let i = at; i < src.length; i++) {
		const c = src[i];
		if (c === open) depth++;
		else if (c === close) {
			depth--;
			if (depth === 0) return src.slice(at, i + 1);
		}
	}
	throw new Error(`unbalanced ${open} at ${from}`);
}

function functionBody(src: string, name: string): string | null {
	const at = src.search(new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`));
	if (at < 0) return null;
	const paren = src.indexOf('(', at);
	const params = balanced(src, paren);
	const brace = src.indexOf('{', paren + params.length);
	return balanced(src, brace, '{', '}');
}

function openingTag(src: string, tag: string): string {
	const at = src.indexOf(`<${tag}`);
	expect(at, `+page.svelte must render <${tag}`).toBeGreaterThanOrEqual(0);
	let depth = 0;
	for (let i = at; i < src.length; i++) {
		const c = src[i];
		if (c === '{') depth++;
		else if (c === '}') depth--;
		else if (c === '>' && depth === 0) return src.slice(at, i + 1);
	}
	throw new Error(`unterminated <${tag}`);
}

function attrExpr(tag: string, name: string): string {
	const at = tag.indexOf(`${name}={`);
	expect(at, `${name}={…} on ${tag.slice(0, 40)}`).toBeGreaterThanOrEqual(0);
	return balanced(tag, at + name.length + 1, '{', '}');
}

/** 式の文字面と、その式が名指す・呼ぶ関数の本体(2 段まで)。 */
function handlerText(src: string, expr: string): string {
	let text = expr;
	let frontier = expr;
	const seen = new Set<string>();
	for (let depth = 0; depth < 2; depth++) {
		let next = '';
		for (const m of frontier.matchAll(/\b([a-zA-Z_]\w*)\b/g)) {
			if (seen.has(m[1])) continue;
			seen.add(m[1]);
			const body = functionBody(src, m[1]);
			if (body) next += `\n${body}`;
		}
		text += next;
		frontier = next;
	}
	return text;
}

/** `openRemoteTmuxTab(` の呼び出しが 3 つの引数(host, session, detachOthers)であること。 */
function expectRemoteTmuxCall(text: string, where: string) {
	const at = text.search(/\bopenRemoteTmuxTab\s*\(/);
	expect(at, `${where}: a host opens the remote tmux tab (openRemoteTmuxTab)`).toBeGreaterThanOrEqual(0);
	const args = balanced(text, at);
	expect(args.split(',').length, `openRemoteTmuxTab(host, session, detachOthers): ${args}`).toBe(3);
	expect(text, `${where}: no host → openTmuxTab as before`).toMatch(/\bopenTmuxTab\b/);
}

describe('AC-108-9・AC-108-10・AC-108-12: +page.svelte は host でリモートの tmux のタブを開く', () => {
	// 要件111 で改めた(B・期待は同じ。2026-12-18): Agents のパネル(AgentSessionsPanel)は Sessions のパネル(SessionsPanel)に替わった(契約1)。
	test('<SessionsPanel onOpenTmux={…}>: host があれば openRemoteTmuxTab', () => {
		const p = withoutComments(read('routes/+page.svelte'));
		const tag = openingTag(p, 'SessionsPanel');
		expectRemoteTmuxCall(handlerText(p, attrExpr(tag, 'onOpenTmux')), '<SessionsPanel onOpenTmux>');
	});

	test('openRowFromAgentsWindow の onOpenTmux も同じ(Agents の窓のリモートの行=契約12b)', () => {
		const p = withoutComments(read('routes/+page.svelte'));
		const body = functionBody(p, 'openRowFromAgentsWindow');
		expect(body, '+page.svelte defines openRowFromAgentsWindow').not.toBeNull();
		const at = body!.search(/\bopenAgentRow\s*\(/);
		const args = balanced(body!, at);
		const handler = args.slice(args.search(/\bonOpenTmux\s*:/));
		const end = handler.search(/,\s*on(OpenAttach|Notice|Nothing)\s*:/);
		const expr = end >= 0 ? handler.slice(0, end) : handler;
		expectRemoteTmuxCall(handlerText(p, expr), 'openRowFromAgentsWindow');
	});

	test('<SessionsPanel windowFocused={windowFocused}>(5 秒の取り直しは窓が前面のときだけ)', () => {
		const p = withoutComments(read('routes/+page.svelte'));
		const tag = openingTag(p, 'SessionsPanel');
		expect(attrExpr(tag, 'windowFocused')).toMatch(/\bwindowFocused\b/);
		// active は今のまま(パネルが表に出ているか。Rust の 2 秒の読みの合図=要件102 契約3 の 2)
		expect(attrExpr(tag, 'active')).toContain('isPanelShown(');
	});

	test('SessionsPanel は 5 秒を $lib/tmux-panel の TMUX_REMOTE_REFRESH_INTERVAL_MS から読む(数を書かない)', () => {
		const panel = withoutComments(read('components/SessionsPanel.svelte'));
		expect(panel.length, 'SessionsPanel.svelte exists').toBeGreaterThan(0);
		expect(panel).toMatch(/import\s*\{[^}]*\bTMUX_REMOTE_REFRESH_INTERVAL_MS\b[^}]*\}\s*from\s*'\$lib\/tmux-panel'/);
		expect(panel).not.toMatch(/\b5000\b/);
	});
});
