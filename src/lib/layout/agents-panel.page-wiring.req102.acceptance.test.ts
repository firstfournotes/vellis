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
import * as tabMenu from './tab-menu';
import { panelRegistry } from './panel-registry';
import { defaultSideLayout, hidePanel, isPanelShown, revealPanel, setPanelFolded, setSideCollapsed } from './side-layout';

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

describe('AC-102-2: File ▸ New Agent Session… の Web の受け口', () => {
	test('tab-menu.ts のイベント名は menu.rs と同じ綴り', () => {
		expect((tabMenu as Record<string, unknown>).MENU_NEW_AGENT_SESSION_EVENT).toBe('menu_new_agent_session');
	});

	test('AgentSessionsPanel.svelte があり、種類のメニューを開く openLaunchMenu を外に出す', () => {
		const panel = withoutComments(read('components/AgentSessionsPanel.svelte'));
		expect(panel, 'src/components/AgentSessionsPanel.svelte exists').not.toBe('');
		expect(panel).toMatch(/export\s+function\s+openLaunchMenu\s*\(/);
	});

	test('+page.svelte は AgentSessionsPanel を sidePanel の agents に置き、bind:this で持つ', () => {
		const p = page();
		expect(p).toMatch(/import\s+AgentSessionsPanel\s+from\s+'\.\.\/components\/AgentSessionsPanel\.svelte'/);
		expect(p).toMatch(/let\s+agentsPanel\s*=\s*\$state</);
		const at = p.search(/id\s*===\s*'agents'/);
		expect(at, "the sidePanel snippet has an `id === 'agents'` branch").toBeGreaterThanOrEqual(0);
		const tag = p.indexOf('<AgentSessionsPanel', at);
		expect(tag, 'the agents branch renders <AgentSessionsPanel').toBeGreaterThan(at);
		expect(p.slice(tag, p.indexOf('/>', tag))).toMatch(/bind:this=\{agentsPanel\}/);
	});

	test('MENU_NEW_AGENT_SESSION_EVENT の受け口: root の無い窓では何もせず、パネルを出して種類のメニューを開く', () => {
		const p = page();
		expect(p).toMatch(/import\s*\{[^}]*\bMENU_NEW_AGENT_SESSION_EVENT\b[^}]*\}\s*from\s*'\$lib\/layout\/tab-menu'/);
		const text = handlerText(p, listenArgs(p, 'MENU_NEW_AGENT_SESSION_EVENT'));
		expect(text).toContain('windowState.root');
		expect(text).toContain('rootPicker.open');
		expect(text).toMatch(/revealPanel\(\s*'agents'\s*\)/);
		expect(text).toMatch(/agentsPanel\??\.openLaunchMenu\(\)/);
		// root を見てから出す(root の無い窓ではパネルも出さない)
		expect(text.indexOf('windowState.root')).toBeLessThan(text.search(/revealPanel\(\s*'agents'\s*\)/));
		expect(text.search(/revealPanel\(\s*'agents'\s*\)/)).toBeLessThan(text.search(/openLaunchMenu\(\)/));
		// New tmux Session の受け口と取り違えない
		expect(text).not.toMatch(/revealPanel\(\s*'tmux'\s*\)/);
		expect(text).not.toContain('openNameInput');
	});

	test('revealPanel(agents): 隠していれば出し、畳んでいれば開き、右の側を畳んでいれば開く', () => {
		const registry = panelRegistry(() => false);
		let layout = defaultSideLayout(registry);
		layout = hidePanel(layout, 'agents');
		layout = setPanelFolded(layout, 'agents', true);
		layout = setSideCollapsed(layout, 'right', true);
		expect(isPanelShown(layout, 'agents')).toBe(false);
		const shown = revealPanel(layout, 'agents');
		expect(shown.hidden).not.toContain('agents');
		expect(shown.folded).not.toContain('agents');
		expect(shown.sides.right.collapsed).toBe(false);
		expect(isPanelShown(shown, 'agents')).toBe(true);
	});
});

describe('AC-102-5: パネルは自分で claude agents --json を呼ばない(Web の側)', () => {
	test('AgentSessionsPanel.svelte と agent-panel.ts に claude を走らせる口が無い', () => {
		for (const rel of ['components/AgentSessionsPanel.svelte', 'lib/agents/agent-panel.ts']) {
			const src = withoutComments(read(rel));
			expect(src, `${rel} exists`).not.toBe('');
			expect(src).not.toContain('--json');
			expect(src).not.toMatch(/claude\s+agents/);
			expect(src).not.toContain('plugin-shell');
		}
	});
});
