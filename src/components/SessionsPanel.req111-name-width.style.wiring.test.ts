/**
 * 要件111 ステージ1 の見直し(/verify 1 回目の NG-1)の受け入れテスト — 行の名前が幅 0 に潰れない(component プロジェクト・JSDOM)。
 * 正本= docs/requirements/req-111.md 契約4 / AC-111-4(1 行の中身に名前がある)。
 *
 * 場面: 既定の幅のパネル(249px)で、1 行目に 種類の語・状態・here / elsewhere・最後の動き(どれも縮まない)と名前が並び、縮むのは名前だけなので、
 * 名前の欄が 0〜2px になって読めない。状態の語が長いと行が右にはみ出し、横のスクロールも出る。
 * 決まった直し方(オーケストレーター 2026-12-23): 名前に最小の幅を持たせ、状態などは 2 行目へ回す(折り返す)。
 *
 * jsdom はレイアウトを計算しない(幅はいつも 0)ので、ここでは「潰れない作り」を、描いた DOM と部品の `<style>` の宣言で見る。
 * 実際の幅は実機のゲート tests/e2e/specs/req111-stage1-gate.e2e.ts の W1(名前の欄の見える幅・はみ出し)が測る(周回では回さない)。
 *
 * ## 判定(どの種類の行でも同じ)
 * - 1 行に収まらないときの逃げ場: 名前から行までの間の flex の入れ物(横並び)は、折り返す(`flex-wrap: wrap`)か、状態・here / elsewhere・
 *   最後の動きを名前と並べない(別の行の要素に置く)。どちらの作りでもよい
 * - 名前の最小の幅: 名前の要素(`.tmux-row-name`・`.agents-row-name`)に、縮んでも残る幅が 48px 以上ある(`min-width`、または縮まない flex-basis /
 *   `flex: none`)。48px= 6〜7 文字。単位は px・em・rem・ch と theme.css の var()。`min(…)` などの中では、% を除いたいちばん小さい長さを見る
 * - 添えるエージェントの名前(`.session-agent-name`)も、折り返す入れ物の中にあるか、同じだけの幅を持つ
 * 値・並び・見た目の釣り合いは決めない(試用で見る)。grid などほかの作りにするなら、この判定を作りに合わせて直す(test-writer へ)
 *
 * ## 赤の源
 * 今の `.session-row-line` は折り返さず、状態などが名前と同じ入れ物にあり、名前に min-width が無い。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/svelte';

const STATE = {
	permission: { status: { kind: 'needs_permission' }, display: { symbol: '◆', label: 'Needs permission', detail: null } },
	answer: { status: { kind: 'needs_answer' }, display: { symbol: '◆', label: 'Needs an answer', detail: null } },
	working: { status: { kind: 'working' }, display: { symbol: '●', label: 'Working', detail: null } }
} as const;

function agent(pid: number, name: string, kind: 'claude' | 'codex', state: keyof typeof STATE, origin: Record<string, unknown>) {
	return {
		key: `pid:${pid}`,
		kind,
		origin,
		...STATE[state],
		name,
		cwd: '~/w/notes',
		session_id: null,
		pid,
		started_at_ms: 1_797_000_000_000,
		changed_at_ms: 1_797_000_000_000,
		msg: null,
		children: [],
		active_children: 0,
		usage: null
	};
}
const inTmux = (session: string) => ({ place: 'tmux', tty: 'ttys031', session });

const ONE = agent(1, 'fix-tests', 'claude', 'permission', inTmux('p102-bg'));
const CODEX = agent(2, 'codexwork', 'codex', 'working', inTmux('codexwork'));
const V_ONE = agent(3, 'v-one', 'claude', 'answer', inTmux('notes'));
const V_TWO = agent(4, 'v-two', 'codex', 'working', inTmux('notes'));
const BACKGROUND = agent(5, 'nightly', 'claude', 'permission', { place: 'background', tty: null, outside_tmux: true });

const tmuxRow = (id: string, name: string, opened: string, agents: unknown[]) => ({
	id,
	name,
	title: 'zsh',
	folder: '.',
	opened,
	activity: 1_797_000_000,
	age: '12 min ago',
	path: '/Users/someone/w/notes',
	...(agents.length > 0 ? { agents } : {})
});

vi.mock('$lib/ipc', () => ({
	invoke: vi.fn(async (cmd: string) => {
		if (cmd === 'agent_panel_list') {
			return {
				rows: [ONE, CODEX, V_ONE, V_TWO, BACKGROUND],
				rootDisplay: '~/w/notes',
				home: '/Users/someone',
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
					tmuxRow('$1', 'p102-bg', 'here', [ONE]),
					tmuxRow('$2', 'codexwork', 'elsewhere', [CODEX]),
					tmuxRow('$3', 'notes', 'here', [V_ONE, V_TWO]),
					tmuxRow('$4', 'shell-only', 'elsewhere', [])
				]
			};
		}
		return undefined;
	})
}));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn(async () => undefined) }));
vi.mock('$lib/events', () => ({ listen: vi.fn(async () => () => {}) }));

import SessionsPanel from './SessionsPanel.svelte';

// ---------------------------------------------------------------------------
// 部品の `<style>` の宣言を読む(入れ子の無い規則だけ。@media などの中は見ない)
// ---------------------------------------------------------------------------

interface Rule {
	selector: string;
	specificity: number;
	decls: Record<string, string>;
}

const REPO = resolve(__dirname, '../..');
const withoutComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');

function componentRules(): Rule[] {
	const source = readFileSync(resolve(REPO, 'src/components/SessionsPanel.svelte'), 'utf8');
	const css = withoutComments(/<style[^>]*>([\s\S]*?)<\/style>/.exec(source)?.[1] ?? '').replace(/@[^{;]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
	const rules: Rule[] = [];
	for (const [, prelude, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
		const decls = Object.fromEntries(
			body!
				.split(';')
				.filter((d) => d.includes(':'))
				.map((d) => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()])
		);
		for (const selector of prelude!.split(',').map((s) => s.trim().replace(/:global\(([^)]*)\)/g, '$1'))) {
			rules.push({ selector, specificity: (selector.match(/[.[]|:(?!:)/g) ?? []).length, decls });
		}
	}
	// The later of the same specificity wins: a stable sort, applied in order.
	return rules.sort((a, b) => a.specificity - b.specificity);
}
const RULES = componentRules();

/** The declarations that apply to `el` at rest (its `style` attribute last). Shorthands stay as written, in order. */
function declared(el: Element): Array<[string, string]> {
	const out: Array<[string, string]> = [];
	for (const rule of RULES) if (!rule.selector.includes('::') && el.matches(rule.selector)) out.push(...Object.entries(rule.decls));
	for (const d of (el.getAttribute('style') ?? '').split(';')) if (d.includes(':')) out.push([d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()]);
	return out;
}
const last = (el: Element, prop: string) => declared(el).filter(([p]) => p === prop).at(-1)?.[1] ?? null;

const THEME = withoutComments(readFileSync(resolve(REPO, 'src/styles/theme.css'), 'utf8'));
/** The px of the shortest length written in `value` (percentages aside), or 0 when none is. 1em = the panel's 13px. */
function shortestLengthPx(value: string | null): number {
	if (value === null) return 0;
	const text = value.replace(/var\((--[\w-]+)[^)]*\)/g, (_, name: string) => new RegExp(`${name}:\\s*([^;]+);`).exec(THEME)?.[1] ?? '0px');
	const unit: Record<string, number> = { px: 1, em: 13, rem: 16, ch: 7 };
	const lengths = [...text.matchAll(/(\d*\.?\d+)(px|rem|em|ch)\b/g)].map(([, n, u]) => Number(n) * unit[u!]!);
	return lengths.length > 0 ? Math.min(...lengths) : 0;
}

/** The width `el` keeps when its line is too short: its min-width, or its basis when it does not shrink. */
function keptWidthPx(el: Element): number {
	let shrink = 1;
	let basis = 'auto';
	for (const [prop, value] of declared(el)) {
		if (prop === 'flex-shrink') shrink = Number(value);
		else if (prop === 'flex-basis') basis = value;
		else if (prop === 'flex') {
			const parts = value.match(/[\w-]+\((?:[^()]|\([^()]*\))*\)|[^\s]+/g) ?? [];
			const isNumber = (v: string) => /^\d*\.?\d+$/.test(v);
			shrink = value === 'none' ? 0 : Number(parts.filter(isNumber)[1] ?? 1);
			basis = value === 'none' || value === 'auto' ? 'auto' : (parts.find((v) => !isNumber(v)) ?? '0');
		}
	}
	const kept = shrink !== 0 ? 0 : basis === 'auto' ? Infinity : shortestLengthPx(basis);
	return Math.max(shortestLengthPx(last(el, 'min-width')), kept);
}

const isRowFlex = (el: Element) => /^(inline-)?flex$/.test(last(el, 'display') ?? '') && !/column/.test(`${last(el, 'flex-direction')} ${last(el, 'flex-flow')}`);
const wraps = (el: Element) => /\bwrap(-reverse)?\b/.test((last(el, 'flex-wrap') ?? last(el, 'flex-flow') ?? 'nowrap').replace('nowrap', ''));

const MIN_NAME_PX = 48;
/** What does not shrink beside a name: the state, here / elsewhere, the last activity. */
const BESIDE = '[data-testid^="session-status-"], .agents-row-status, .tmux-row-opened, .tmux-row-age';

/** The side-by-side containers from `el` up to its row, each with its part that holds `el`. */
function linesOf(el: Element): Array<{ line: Element; part: Element }> {
	const lines: Array<{ line: Element; part: Element }> = [];
	for (let part = el; part.parentElement && !part.classList.contains('session-row'); part = part.parentElement) {
		if (isRowFlex(part.parentElement)) lines.push({ line: part.parentElement, part });
	}
	return lines;
}

const ROWS: Array<[string, string, string, string]> = [
	['tmux のセッション(Claude Code・Needs permission・here)', 'tmux-row-$1', '.tmux-row-name', 'p102-bg'],
	['tmux のセッション(Codex・Working・elsewhere)', 'tmux-row-$2', '.tmux-row-name', 'codexwork'],
	['子の行がある親の行(Needs an answer・here)', 'tmux-row-$3', '.tmux-row-name', 'notes'],
	['Terminal のセッション', 'tmux-row-$4', '.tmux-row-name', 'shell-only'],
	['子の行', 'agents-row-pid:4', '.agents-row-name', 'v-two'],
	['tmux の外の行(Background)', 'agents-row-pid:5', '.agents-row-name', 'nightly']
];

async function nameIn(testid: string, selector: string, name: string): Promise<Element> {
	const row = await screen.findByTestId(testid);
	const el = row.querySelector(selector);
	expect(el?.textContent, `test setup: ${testid} shows its name`).toBe(name);
	return el!;
}

beforeEach(() => {
	render(SessionsPanel, { props: { rootUri: 'file:///Users/someone/w/notes', active: true, windowFocused: false } as never });
});
afterEach(() => {
	cleanup();
	localStorage.clear();
});

describe('AC-111-4: 行の名前は、幅が足りなくても読める幅で残る', () => {
	it.each(ROWS)('%s: 状態・here / elsewhere・最後の動きは、名前の行に収まらなければ次の行へ回る', async (_what, testid, selector, name) => {
		const lines = linesOf(await nameIn(testid, selector, name));
		expect(lines.length, 'the name is in a flex line (another layout: change this test with it)').toBeGreaterThan(0);
		for (const { line, part } of lines) {
			const beside = [...line.querySelectorAll(BESIDE)].filter((el) => !part.contains(el)).map((el) => el.textContent?.trim());
			expect(wraps(line) ? [] : beside, `beside the name “${name}” in a line that does not wrap (.${line.className.split(' ')[0]})`).toEqual([]);
		}
	});

	it.each(ROWS)(`%s: 名前に ${MIN_NAME_PX}px 以上の最小の幅がある`, async (_what, testid, selector, name) => {
		expect(keptWidthPx(await nameIn(testid, selector, name)), `the width “${name}” keeps (px)`).toBeGreaterThanOrEqual(MIN_NAME_PX);
	});

	it('添えるエージェントの名前も潰れない(折り返す行の中にあるか、最小の幅がある)', async () => {
		const el = await nameIn('tmux-row-$1', '.session-agent-name', 'fix-tests');
		const lines = linesOf(el);
		expect(lines.length).toBeGreaterThan(0);
		expect(lines.every(({ line }) => wraps(line)) || keptWidthPx(el) >= MIN_NAME_PX, '“fix-tests” beside the session name').toBe(true);
	});
});
