/**
 * 要件95(tmux のパネル)契約14 の受け入れテスト — ページの配線(ソース走査。unit プロジェクト)
 * (契約14 の 5 / AC-95-15・Issue #934: 開いているタブを新しい名前に合わせる・PTY は作り直さない)
 *
 * 純関数は tmux-rename.req95.acceptance.test.ts、パネルの部品は components/TmuxPanel.req95-rename.wiring.test.ts、TerminalView の側は
 * components/TerminalView.req95-rename.wiring.test.ts。ここは `+page.svelte` のつなぎ方を文字面で固定する(tmux-tabs.page-wiring と同じ流儀)。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-06・docs/requirements/req-95-interfaces.md「契約14」)
 * - `+page.svelte` は `$lib/layout/tmux-tabs` から `renameTmuxTabs` を、`$lib/tmux-panel` から `TMUX_SESSION_RENAMED_EVENT` を import する
 * - `listen<{ from: string; to: string }>(TMUX_SESSION_RENAMED_EVENT, (event) => { workspace.state = renameTmuxTabs(workspace.state,
 *   event.payload.from, event.payload.to); })`(Rust が全窓へ emit する。変えた窓もこの 1 本で合わせる)
 * - その受け口は新しいタブを作らない・attach し直さない・タブを閉じない・空に戻さない(`newTmuxTab(` `tmux_open` `tmux_reveal`
 *   `workspace.close(` `resetTmuxTab(` を含まない)
 * - `kept` の tmux の分岐はそのまま(TerminalView を `{#key …session…}` で作り直さない。`tmux={{ session: tab.content.session, … }}` を渡す)
 * - パネル(`<TmuxPanel …>`)にはタブの付け替えの口を足さない(`onRename`/`onRenamed` の prop を渡さない=経路は 1 本)
 *
 * ## 判断の記録(test-writer 2026-12-06)
 * - 変えた窓のタブも Rust のイベントで合わせる(パネル → ページの callback を足さない)。経路が 1 本なら、ほかの窓と同じ窓で振る舞いが
 *   分かれない。Rust の emit は command の成功のときだけ(acceptance_req95c.rs)
 * - TerminalView の prop `tmux.session` は変わるが PTY はそのまま(TerminalView は初めて表になったときに 1 回だけ attach する=
 *   components/TerminalView.req95-rename.wiring.test.ts)。ここでは `{#key` で作り直していないことだけを見る
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SRC = resolve(__dirname, '../..');
const read = (rel: string) => readFileSync(resolve(SRC, rel), 'utf-8');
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
		if (body) text += `\n${body}`;
	}
	return text;
}

/** `<Tag …>` の開きタグ(属性まで)。 */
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

/** `{:else if <cond>}` / `{#if <cond>}` の分岐の中身(次の `{:else` か `{/if}` まで)。 */
function branch(src: string, cond: string): string {
	const re = new RegExp(`\\{(?:#if|:else if)\\s+${cond.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\}`);
	const at = src.search(re);
	expect(at, `+page.svelte must branch on ${cond}`).toBeGreaterThanOrEqual(0);
	const start = src.indexOf('}', at) + 1;
	const rest = src.slice(start);
	const end = rest.search(/\{:else|\{\/if\}/);
	return rest.slice(0, end < 0 ? undefined : end);
}

describe('AC-95-15: tmux_session_renamed を listen し、開いているタブの session を新しい名前にする(契約14 の 5)', () => {
	test('renameTmuxTabs と TMUX_SESSION_RENAMED_EVENT を import し、listen の受け口が workspace.state に renameTmuxTabs(…, from, to) を当てる', () => {
		const p = page();
		expect(p).toMatch(/import\s*\{[^}]*\brenameTmuxTabs\b[^}]*\}\s*from\s*'\$lib\/layout\/tmux-tabs'/);
		expect(p).toMatch(/import\s*\{[^}]*\bTMUX_SESSION_RENAMED_EVENT\b[^}]*\}\s*from\s*'\$lib\/tmux-panel'/);
		const text = handlerText(p, listenArgs(p, 'TMUX_SESSION_RENAMED_EVENT'));
		expect(text).toMatch(/renameTmuxTabs\(\s*workspace\.state\s*,/);
		expect(text).toMatch(/workspace\.state\s*=\s*renameTmuxTabs\(/);
		expect(text).toContain('from');
		expect(text).toContain('to');
	});

	test('受け口は新しいタブを作らず・attach し直さず・閉じず・空に戻さない(PTY はそのまま)', () => {
		const p = page();
		const text = handlerText(p, listenArgs(p, 'TMUX_SESSION_RENAMED_EVENT'));
		expect(text).not.toContain('newTmuxTab(');
		expect(text).not.toContain('tmux_open');
		expect(text).not.toContain('tmux_reveal');
		expect(text).not.toContain('workspace.close(');
		expect(text).not.toContain('resetTmuxTab(');
		expect(text).not.toContain('terminal_kill');
	});

	test('kept の tmux の分岐は TerminalView を session で作り直さない(`{#key` なし)。tmux prop は tab.content.session のまま', () => {
		const p = page();
		const tmuxBranch = branch(p, "tab.content.kind === 'tmux'");
		expect(tmuxBranch).not.toContain('{#key');
		const tag = openingTag(tmuxBranch, 'TerminalView');
		expect(tag).toMatch(/tmux=\{\{[^}]*session:\s*tab\.content\.session/);
		expect(tag).not.toMatch(/\bkey\s*=/);
	});

	// 要件111 で改めた(B・期待は同じ。2026-12-18): tmux のパネルは Sessions のパネル(sidePanel の sessions の分岐の SessionsPanel)に替わった。
	test('SessionsPanel には付け替えの口を足さない(経路は Rust のイベント 1 本)', () => {
		const p = page();
		const sessionsBranch = branch(p, "id === 'sessions'");
		const tag = openingTag(sessionsBranch, 'SessionsPanel');
		expect(tag).not.toMatch(/\bonRename\w*=/);
	});
});
