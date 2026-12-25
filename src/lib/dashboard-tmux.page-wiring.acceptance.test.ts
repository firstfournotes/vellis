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
 * ## 要件129 で改めた(2026-12-22・仕様の変更に合わせる=機能を削った。根拠= req-129.md 契約3 の 1・3)
 * Dashboard の区画 TMUX を外したので、`tmuxActive`・区画の定数・`onOpenTmux`・`onRevealLocalTmux` の試験を外した。残すのは
 * `onOpened` の受け口と `TMUX_REVEAL_TAB_EVENT` の受け口の 2 件。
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

// 要件129 で外した(2026-12-22・仕様の変更に合わせる=機能を削った。根拠= req-129.md 契約3 の 1・3): 「契約6: Dashboard は窓が前面の間だけ
// 取り直す(tmuxActive)」の 2 件と「契約2: 区画の 1 行の英語は $lib/tmux-panel の定数」。前= <Dashboard tmuxActive={…windowFocused…}>・
// Dashboard.svelte が TMUX_REFRESH_INTERVAL_MS・TMUX_NOT_INSTALLED_MESSAGE・TMUX_EMPTY_MESSAGE を使う・後= 区画も取り直しも無い
// (req129.page-wiring.acceptance.test.ts と Dashboard.req129.wiring.test.ts が固定する)。

describe('契約7・AC-98-4: Dashboard と tmux のタブ', () => {
	// 要件129 で外した(同上): 「<Dashboard onOpenTmux={…}> の受け口が openTmuxTab を呼ぶ」。前= 区画の行で root を替えた後に tmux の
	// タブを作る・後= Dashboard に tmux の行が無い。onOpened の受け口と TMUX_REVEAL_TAB_EVENT の受け口(Agents のパネル・ほかの窓から
	// 表にするとき)は残すので、その 2 件は残す。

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

// 要件129 で外した(同上): 「指摘5・契約7 の 1: この窓のタブで開いていれば root を替えずにそのタブを表にする(onRevealLocalTmux)」。
// 前= <Dashboard onRevealLocalTmux={…}> が findTmuxTab で探して閉じてから表にする・後= Dashboard に tmux の行が無い。
