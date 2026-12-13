/**
 * 要件98 ステージ2 周回3(仕上げのレビューの直し)の受け入れテスト — ページのつなぎ方(ソース走査。unit プロジェクト)。
 * 部品の振る舞いは `MachinesSheet.req98c.wiring.test.ts`・`Dashboard.req98-remote.wiring.test.ts`(周回3 の節)・
 * `TerminalView.req98-remote.wiring.test.ts`(周回3 の節)・`AgentsWindowView.req98c.wiring.test.ts`、純関数は
 * `layout/tmux-remote-tabs.req98c.acceptance.test.ts`、Rust は `acceptance_req98b.rs`(ac98_14)・`acceptance_req98c.rs`。
 * 手助けの関数は `dashboard-tmux-remote.page-wiring.acceptance.test.ts` の写し。
 *
 * **実装の前に赤になる理由**: `<Dashboard>` に `sheetOpen` が無い・`tmuxAttachFailed` が失敗の種類を見ずに空に戻す・
 * `TMUX_REMOTE_SESSION_RENAMED_EVENT` を聞いていない・Agents の窓のページが `MENU_SSH_MACHINES_EVENT` を聞いていない。
 *
 * ## 配線に求める契約(test-writer 決定 2026-12-10)
 * - code-review 1: `<Dashboard sheetOpen={X}>` の X は、`<MachinesSheet` を囲む `{#if X}` と同じ式(空白を除いて同じ)
 * - code-review 2: TerminalView の `onTmuxFailed` から辿った先で、`tmuxFailureEmptiesTab(<message>, <session>, <host>)`(3 つ。
 *   `$lib/layout/tmux-tabs` から import)を見て、そのあとで `resetTmuxTab(` する(空に戻さないときも 1 行の知らせはタブに出る=
 *   TerminalView が書く)
 * - code-review 追記 3: `listen(TMUX_REMOTE_SESSION_RENAMED_EVENT, …)`(`$lib/tmux-panel` から import)の中で
 *   `renameRemoteTmuxTabs(<ws>, <payload>.host, <payload>.from, <payload>.to)`(`$lib/layout/tmux-tabs` から import)。この Mac の
 *   `listen(TMUX_SESSION_RENAMED_EVENT, …)` → `renameTmuxTabs(` は今のまま
 * - code-review 3: `src/routes/agents/+page.svelte` は `$lib/dashboard-tmux` の `MENU_SSH_MACHINES_EVENT` を `listen` し、
 *   `<AgentsWindowView openMachinesSignal={X}>` の X を増やす(聞く口の中に X が出る)
 */
import { describe, expect, test } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const SRC = resolve(__dirname, '..');
const read = (rel: string) => {
	try {
		return readFileSync(resolve(SRC, rel), 'utf-8');
	} catch {
		return '';
	}
};
const page = () => withoutComments(read('routes/+page.svelte'));
const dashboard = () => withoutComments(read('components/Dashboard.svelte'));

function withoutComments(src: string): string {
	return src
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/(^|[^:'"`])\/\/[^\n]*/gm, '$1');
}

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

function expand(src: string, text: string, depth = 3): string {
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

function openTag(src: string, component: string): string {
	const at = src.search(new RegExp(`<${component}\\b`));
	expect(at, `renders <${component}`).toBeGreaterThanOrEqual(0);
	let depth = 0;
	for (let i = at; i < src.length; i++) {
		const c = src[i];
		if (c === '{') depth++;
		else if (c === '}') depth--;
		else if (c === '>' && depth === 0) return src.slice(at, i + 1);
	}
	throw new Error(`unterminated <${component}`);
}

function attribute(tag: string, name: string): string | null {
	const at = tag.search(new RegExp(`\\b${name}=\\{`));
	if (at === -1) return null;
	const body = balanced(tag, at, '{', '}');
	return body.slice(1, -1);
}

const importsFrom = (src: string, name: string, from: string) =>
	new RegExp(`import\\s*\\{[^}]*\\b${name}\\b[^}]*\\}\\s*from\\s*'${from.replace(/[$/.]/g, (c) => `\\${c}`)}'`).test(src);


const agentsPage = () => withoutComments(read('routes/agents/+page.svelte'));
const squashed = (s: string) => s.replace(/\s+/g, '');

/** `<Tag … name={expr}>` の expr。`{name}` の省略形も見る。 */
function propExpr(tag: string, name: string): string | null {
	const full = attribute(tag, name);
	if (full !== null) return full.trim();
	return new RegExp(`\\{\\s*${name}\\s*\\}`).test(tag) ? name : null;
}

/** `listen(EVENT, …)` の呼び出しの全体。 */
function listenCall(src: string, event: string): string {
	const at = src.search(new RegExp(`listen(?:<[^>]*>)?\\(\\s*${event}\\s*,`));
	expect(at, `listen(${event}, …)`).toBeGreaterThanOrEqual(0);
	return balanced(src, at);
}

describe('code-review 1: シートが開いている間、Dashboard は Escape で閉じない', () => {
	test('<Dashboard sheetOpen={X}> の X は <MachinesSheet> を囲む {#if X} と同じ', () => {
		const src = page();
		const given = propExpr(openTag(src, 'Dashboard'), 'sheetOpen');
		expect(given, '<Dashboard sheetOpen={…}>').not.toBeNull();
		const sheetAt = src.search(/<MachinesSheet\b/);
		expect(sheetAt).toBeGreaterThanOrEqual(0);
		const ifs = [...src.slice(0, sheetAt).matchAll(/\{#if\s+([^}]+)\}/g)];
		expect(ifs.length, 'the sheet is drawn under an {#if …}').toBeGreaterThan(0);
		const condition = ifs.at(-1)![1]!;
		expect(squashed(given!)).toBe(squashed(condition));
	});
});

describe('code-review 2: リモートのタブを空に戻すのは、セッションが無い・tmux が無いときだけ', () => {
	test('onTmuxFailed → tmuxFailureEmptiesTab(message, session, host) を見てから resetTmuxTab', () => {
		const src = page();
		expect(importsFrom(src, 'tmuxFailureEmptiesTab', '$lib/layout/tmux-tabs')).toBe(true);
		const at = src.search(/\bonTmuxFailed=\{/);
		expect(at, 'TerminalView gets onTmuxFailed').toBeGreaterThanOrEqual(0);
		const text = expand(src, balanced(src, at, '{', '}'));
		const check = text.search(/\btmuxFailureEmptiesTab\(\s*[^,()]+,\s*[^,()]+,\s*[^,()]+\)/);
		expect(check, `tmuxFailureEmptiesTab(<message>, <session>, <host>) in:\n${text}`).toBeGreaterThanOrEqual(0);
		const reset = text.indexOf('resetTmuxTab(');
		expect(reset, 'the tab is still emptied when the session or tmux is gone').toBeGreaterThan(check);
	});
});

describe('code-review 追記 3: リモートの名前の変更は、そのマシンのタブだけを付け替える', () => {
	test('TMUX_REMOTE_SESSION_RENAMED_EVENT を聞いて renameRemoteTmuxTabs(ws, host, from, to)', () => {
		const src = page();
		expect(importsFrom(src, 'TMUX_REMOTE_SESSION_RENAMED_EVENT', '$lib/tmux-panel')).toBe(true);
		expect(importsFrom(src, 'renameRemoteTmuxTabs', '$lib/layout/tmux-tabs')).toBe(true);
		const text = expand(src, listenCall(src, 'TMUX_REMOTE_SESSION_RENAMED_EVENT'));
		expect(text).toMatch(/\brenameRemoteTmuxTabs\(\s*[^,()]+,\s*[\w.]*\bhost\s*,\s*[\w.]*\bfrom\s*,\s*[\w.]*\bto\s*\)/);
	});

	test('この Mac の TMUX_SESSION_RENAMED_EVENT → renameTmuxTabs は今のまま', () => {
		const src = page();
		const text = expand(src, listenCall(src, 'TMUX_SESSION_RENAMED_EVENT'));
		expect(text).toContain('renameTmuxTabs(');
		expect(text).not.toContain('renameRemoteTmuxTabs(');
	});
});

describe('code-review 3: Agents の窓が前のときの File ▸ SSH Machines…', () => {
	test('Agents の窓のページが MENU_SSH_MACHINES_EVENT を聞き、<AgentsWindowView openMachinesSignal={X}> の X を進める', () => {
		const src = agentsPage();
		expect(importsFrom(src, 'MENU_SSH_MACHINES_EVENT', '$lib/dashboard-tmux')).toBe(true);
		const signal = propExpr(openTag(src, 'AgentsWindowView'), 'openMachinesSignal');
		expect(signal, '<AgentsWindowView openMachinesSignal={…}>').not.toBeNull();
		expect(signal!).toMatch(/^[A-Za-z_$][\w$.]*$/);
		const text = expand(src, listenCall(src, 'MENU_SSH_MACHINES_EVENT'));
		const name = signal!.replace(/[$.]/g, (c) => `\\${c}`);
		expect(text).toMatch(new RegExp(`${name}\\s*(?:\\+\\+|\\+=\\s*1|=\\s*${name}\\s*\\+\\s*1)|\\+\\+\\s*${name}`));
	});
});
