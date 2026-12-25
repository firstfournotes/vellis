/**
 * 要件102(Agents のパネル)ステージ1 周回1 の受け入れテスト — File ▸ New Agent Session… の Web の受け口(AC-102-2)と、
 * パネルが自分で `claude agents --json` を呼ばないこと(AC-102-5 の Web の側)。ソース走査と純関数(unit プロジェクト)。
 * Rust の側(メニューの項目・定数・lib.rs の配り)は src-tauri/tests/acceptance_req102.rs。
 *
 * ## 実装への契約(test-writer 決定 2026-12-10。要件95 の New tmux Session と同じ形)
 * - `src/lib/layout/tab-menu.ts`: `export const MENU_NEW_AGENT_SESSION_EVENT = 'menu_new_agent_session';`(menu.rs と同じ綴り)
 * - 部品の名前は AgentSessionsPanel(要件94 の旧名は AC-94-15 が src/ に無いことを固定しているので当たらない名前に改めた。2026-12-10)
 * - `src/components/AgentSessionsPanel.svelte`(新しい部品。`STAGE2_COMPONENT_FILES` に足した=承認不要の扱い): 種類のメニュー
 *   (Claude Code / Codex)を開く `export function openLaunchMenu()` を持つ。中身の配線(一覧・クリック・「+」)は周回2
 * - `src/routes/+page.svelte`:
 *   - `import AgentSessionsPanel from '../components/AgentSessionsPanel.svelte'`・`let agentsPanel = $state<ReturnType<typeof AgentSessionsPanel> | undefined>(undefined)`
 *   - `sidePanel` snippet の `id === 'agents'` で `<AgentSessionsPanel bind:this={agentsPanel} … />`
 *   - `listen(MENU_NEW_AGENT_SESSION_EVENT, …)`(`$lib/layout/tab-menu` から import)。受け口は root の無い窓(`windowState.root` が無い・
 *     Dashboard=`rootPicker.open`)では何もせず、`revealPanel('agents')`(隠していれば出す・畳んでいれば開く)の後に `agentsPanel?.openLaunchMenu()`
 *
 * ## 判断の記録(test-writer 2026-12-10)
 * - +page.svelte を JSDOM にマウントする土台が無いので文字面で固定する(要件95 の tmux-tabs.page-wiring と同じ流儀)
 * - 「パネルが表に出る」は side-layout の `revealPanel` の純関数で確かめる(隠す・畳む・側を畳むの 3 つを戻す)
 *
 * ## 赤の源
 * tab-menu.ts に MENU_NEW_AGENT_SESSION_EVENT が無い・AgentSessionsPanel.svelte が無い・+page.svelte に受け口が無いので赤。
 */
import { describe, expect, test } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SRC = resolve(__dirname, '../..');
const read = (rel: string) => (existsSync(resolve(SRC, rel)) ? readFileSync(resolve(SRC, rel), 'utf-8') : '');
const page = () => withoutComments(read('routes/+page.svelte'));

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

function listenArgs(src: string, event: string): string {
	const at = src.search(new RegExp(`listen(<[^>]*>)?\\(\\s*${event}\\s*,`));
	expect(at, `+page.svelte must listen(${event}, …)`).toBeGreaterThanOrEqual(0);
	return balanced(src, at);
}

/** 受け口の文字面と、その中から呼ばれる関数(1 段)の本体。 */
function handlerText(src: string, args: string): string {
	let text = args;
	for (const m of args.matchAll(/\b([a-zA-Z_]\w*)\s*\(/g)) {
		const body = functionBody(src, m[1]);
		if (body) text += '\n' + body;
	}
	return text;
}

// 要件111 ステージ1 第2周a で消した(2026-12-18・仕様の変更に合わせる。根拠= req-111.md (a)(e)・契約1・7・AC-111-6): File ▸ New Agent
// Session… と Agents のパネル(sidePanel の agents)は無くなった。前= AC-102-2 の 5 件(tab-menu.ts の MENU_NEW_AGENT_SESSION_EVENT・
// AgentSessionsPanel.svelte の openLaunchMenu・+page の agents の分岐と agentsPanel・受け口が revealPanel('agents') → openLaunchMenu・
// revealPanel('agents') の純関数)・後= sessions-panel.page-wiring.req111.acceptance.test.ts の「AC-111-6: File ▸ New Session…」
// (MENU_NEW_SESSION_EVENT・SessionsPanel の openLaunchMenu・+page の sessions の分岐と sessionsPanel・受け口が root の無い窓では何もせず
// revealPanel('sessions') → openLaunchMenu・revealPanel('sessions') の純関数)。

describe('AC-102-5: パネルは自分で claude agents --json を呼ばない(Web の側)', () => {
	// 要件111 で改めた(B・期待は同じ): Agents のパネルは Sessions のパネル(SessionsPanel.svelte)に替わった(契約1)。
	test('SessionsPanel.svelte と agent-panel.ts に claude を走らせる口が無い', () => {
		for (const rel of ['components/SessionsPanel.svelte', 'lib/agents/agent-panel.ts']) {
			const src = withoutComments(read(rel));
			expect(src, `${rel} exists`).not.toBe('');
			expect(src).not.toContain('--json');
			expect(src).not.toMatch(/claude\s+agents/);
			expect(src).not.toContain('plugin-shell');
		}
	});
});
