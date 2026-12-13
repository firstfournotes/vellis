/**
 * 要件98 ステージ1 の受け入れテスト — `+page.svelte` と `Dashboard.svelte` のつなぎ方(ソース走査。unit プロジェクト)
 * (docs/requirements/req-98.md 契約2・6・7 / AC-98-4・AC-98-5 のページ側)。
 *
 * 部品の振る舞いは `src/components/Dashboard.req98-tmux.wiring.test.ts`。ここは +page を JSDOM にマウントする土台が無いので
 * (terminal-open-link.page-wiring.acceptance.test.ts と同じ流儀)、ページの文字面を固定する。
 *
 * **実装の前に赤になる理由**: `<Dashboard>` に `tmuxActive` と `onOpenTmux` を渡していない・`TMUX_REVEAL_TAB_EVENT` の受け口が
 * Dashboard を閉じない・Dashboard.svelte が `$lib/tmux-panel` の定数を使っていない。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-10)
 * - `<Dashboard … tmuxActive={…windowFocused…} onOpenTmux={…}>`:
 *   - `tmuxActive` は窓が前面か(契約6。Dashboard が隠れているときは部品ごと無い=マウントされない)
 *   - `onOpenTmux(session, detachOthers)` の受け口は、既存の `openTmuxTab(session, detachOthers)` を呼ぶ(Dashboard は `onOpened`
 *     の後にこれを呼ぶ=root が替わり Dashboard が閉じた後。`openTmuxTab` は Dashboard の間は何もしないので順が要る)
 * - `TMUX_REVEAL_TAB_EVENT` の受け口: Dashboard が開いていれば(`rootPicker.open`)閉じてから(`closeDashboard()`)そのタブを表にする
 *   (この窓のタブで開いているセッションを Dashboard から押したとき、Rust の `tmux_reveal` がこの窓に合図を送る)
 * - `Dashboard.svelte` は `$lib/tmux-panel` の `TMUX_REFRESH_INTERVAL_MS`・`TMUX_NOT_INSTALLED_MESSAGE`・`TMUX_EMPTY_MESSAGE` を使い回す
 *
 * ## 判断の記録(test-writer 2026-12-10)
 * - 受け口の文字面は、属性の式と、そこから名指しする関数の本体(2 段まで)を合わせて見る(関数の分け方は縛らない)
 * - Dashboard を閉じる口は `closeDashboard(` か `handleDashboardTrigger(` のどちらでもよい
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SRC = resolve(__dirname, '..');
const read = (rel: string) => readFileSync(resolve(SRC, rel), 'utf-8');
const page = () => withoutComments(read('routes/+page.svelte'));
const dashboard = () => withoutComments(read('components/Dashboard.svelte'));

/** コメント(`//`・`/* … *\/`・`<!-- … -->`)を落とす。URL の `://` は残す。 */
function withoutComments(src: string): string {
	return src
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/(^|[^:'"`])\/\/[^\n]*/gm, '$1');
}

/** `from` の位置以降の最初の `open` に対応する閉じ括弧まで。 */
function balanced(src: string, from: number, open = '(', close = ')'): string {
	const at = src.indexOf(open, from);
	if (at === -1) throw new Error(`no ${open} after ${from}`);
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

/** `function name(` / `async function name(` / `const name = (…) =>` の本体。無ければ null。 */
function functionBody(src: string, name: string): string | null {
	const decl = src.search(new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`));
	if (decl >= 0) {
		const paren = src.indexOf('(', decl);
		const params = balanced(src, paren);
		const brace = src.indexOf('{', paren + params.length);
		return balanced(src, brace, '{', '}');
	}
	const arrow = src.search(new RegExp(`(?:const|let)\\s+${name}\\s*=\\s*(?:async\\s*)?\\(`));
	if (arrow >= 0) {
		const paren = src.indexOf('(', arrow);
		const params = balanced(src, paren);
		const rest = src.slice(paren + params.length);
		const m = /^\s*(?::[^=]*)?=>\s*/.exec(rest);
		if (!m) return null;
		const bodyAt = paren + params.length + m[0].length;
		if (src[bodyAt] === '{') return balanced(src, bodyAt, '{', '}');
		return src.slice(bodyAt, src.indexOf('\n', bodyAt));
	}
	return null;
}

const SKIP = new Set(['listen', 'void', 'await', 'if', 'for', 'while', 'invoke', 'return', 'async', 'function', 'const', 'let', 'new', 'tick', 'alert', 'event']);

/** 式の文字面と、そこから名指しする関数の本体(`depth` 段まで)。 */
function expand(src: string, text: string, depth = 2): string {
	let out = text;
	let frontier = text;
	const seen = new Set<string>();
	for (let d = 0; d < depth; d++) {
		let next = '';
		for (const m of frontier.matchAll(/\b([A-Za-z_$][\w$]*)\b/g)) {
			const name = m[1] as string;
			if (SKIP.has(name) || seen.has(name)) continue;
			seen.add(name);
			const body = functionBody(src, name);
			if (body) next += `\n${body}`;
		}
		if (!next) break;
		out += next;
		frontier = next;
	}
	return out;
}

/** `<Dashboard … />` の開きタグ(1 つ)。 */
function dashboardTag(src: string): string {
	const at = src.search(/<Dashboard\b/);
	expect(at, '+page.svelte renders <Dashboard').toBeGreaterThanOrEqual(0);
	const end = src.indexOf('/>', at);
	return src.slice(at, end + 2);
}

/** 開きタグの属性 `name={…}` の式(波括弧の中)。無ければ null。 */
function attribute(tag: string, name: string): string | null {
	const at = tag.search(new RegExp(`\\b${name}=\\{`));
	if (at === -1) return null;
	const body = balanced(tag, at, '{', '}');
	return body.slice(1, -1);
}

describe('契約6: Dashboard は窓が前面の間だけ取り直す(tmuxActive)', () => {
	test('<Dashboard tmuxActive={…windowFocused…}>', () => {
		const expr = attribute(dashboardTag(page()), 'tmuxActive');
		expect(expr, '<Dashboard> gets tmuxActive').not.toBeNull();
		expect(expr!).toMatch(/\bwindowFocused\b/);
	});

	test('Dashboard.svelte は取り直しの間隔に $lib/tmux-panel の TMUX_REFRESH_INTERVAL_MS を使う', () => {
		const src = dashboard();
		expect(src).toMatch(/import\s*\{[^}]*\bTMUX_REFRESH_INTERVAL_MS\b[^}]*\}\s*from\s*'\$lib\/tmux-panel'/);
		const importEnd = src.indexOf("'$lib/tmux-panel'");
		expect(src.indexOf('TMUX_REFRESH_INTERVAL_MS', importEnd), 'used outside the import').toBeGreaterThan(-1);
	});
});

describe('契約2: 区画の 1 行の英語は $lib/tmux-panel の定数', () => {
	test('Dashboard.svelte が TMUX_NOT_INSTALLED_MESSAGE と TMUX_EMPTY_MESSAGE を import して使う', () => {
		const src = dashboard();
		for (const name of ['TMUX_NOT_INSTALLED_MESSAGE', 'TMUX_EMPTY_MESSAGE']) {
			expect(src).toMatch(new RegExp(`import\\s*\\{[^}]*\\b${name}\\b[^}]*\\}\\s*from\\s*'\\$lib/tmux-panel'`));
		}
		expect(src).not.toMatch(/['"`]tmux is not installed\.['"`]/);
		expect(src).not.toMatch(/['"`]No tmux sessions\.['"`]/);
	});
});

describe('契約7・AC-98-4: 押したら root を替えた後に tmux のタブを作る(onOpenTmux → openTmuxTab)', () => {
	test('<Dashboard onOpenTmux={…}> の受け口が openTmuxTab を呼ぶ', () => {
		const src = page();
		const expr = attribute(dashboardTag(src), 'onOpenTmux');
		expect(expr, '<Dashboard> gets onOpenTmux').not.toBeNull();
		expect(expand(src, expr!)).toContain('openTmuxTab(');
	});

	test('onOpened の受け口は今のまま(handleDashboardOpened)', () => {
		expect(attribute(dashboardTag(page()), 'onOpened')).toBe('handleDashboardOpened');
	});

	test('TMUX_REVEAL_TAB_EVENT の受け口は、Dashboard が開いていれば閉じてからタブを表にする', () => {
		const src = page();
		const at = src.search(/listen(?:<[^>]*>)?\(\s*TMUX_REVEAL_TAB_EVENT\b/);
		expect(at, 'the page listens to TMUX_REVEAL_TAB_EVENT').toBeGreaterThanOrEqual(0);
		const call = balanced(src, at);
		const text = expand(src, call);
		expect(text).toMatch(/\brootPicker\.open\b/);
		expect(text).toMatch(/\b(?:closeDashboard|handleDashboardTrigger)\(/);
		expect(text).toMatch(/workspace\.activate\(/);
		// 閉じる口は表にする口より前
		const close = text.search(/\b(?:closeDashboard|handleDashboardTrigger)\(/);
		const activate = text.search(/workspace\.activate\(/);
		expect(close).toBeLessThan(activate);
	});
});

// ---------------------------------------------------------------------------
// 仕上げのレビュー(コミット d68d12f9)の指摘5 に対応する追加(test-writer 2026-12-10)
//
// 契約7 の 1「この Vellis のどこかのタブで既に開いていればそのタブを表にする」(root は替えない)。この窓のまだ attach して
// いない tmux のタブ(立ち上げ直して戻したまま一度も表にしていないタブ)は Rust の TmuxState に無いので、`tmux_reveal` では
// 見つからない。ページがこの窓のタブ(`findTmuxTab(workspace.state, session)`)を見て答える受け口を Dashboard に渡す。
// - `<Dashboard … onRevealLocalTmux={…}>`: 見つかれば `closeDashboard()` してから `workspace.activate(tab)` して true、
//   無ければ false。窓に root が無い(起動の Dashboard)ときは false でよい(縛らない)
// ---------------------------------------------------------------------------

describe('指摘5・契約7 の 1: この窓のタブで開いていれば root を替えずにそのタブを表にする(onRevealLocalTmux)', () => {
	test('<Dashboard onRevealLocalTmux={…}> の受け口が findTmuxTab(workspace.state, …) で探し、閉じてから表にする', () => {
		const src = page();
		const expr = attribute(dashboardTag(src), 'onRevealLocalTmux');
		expect(expr, '<Dashboard> gets onRevealLocalTmux').not.toBeNull();
		const text = expand(src, expr!);
		const find = text.search(/\bfindTmuxTab\(\s*workspace\.state\s*,/);
		const close = text.search(/\bcloseDashboard\(/);
		const activate = text.search(/\bworkspace\.activate\(/);
		expect(find, 'looks in this window: findTmuxTab(workspace.state, session)').toBeGreaterThanOrEqual(0);
		expect(close, 'closes the Dashboard (closeDashboard)').toBeGreaterThanOrEqual(0);
		expect(activate, 'brings the tab to the front (workspace.activate)').toBeGreaterThanOrEqual(0);
		expect(find).toBeLessThan(close);
		expect(close, 'the Dashboard closes before the tab comes to the front').toBeLessThan(activate);
		expect(text, 'answers true when it found the tab').toMatch(/\btrue\b/);
		expect(text, 'answers false when it did not').toMatch(/\bfalse\b/);
		expect(text, 'the root is not changed here').not.toMatch(/\bset_root\b|\bapplyRoot\(/);
	});
});
