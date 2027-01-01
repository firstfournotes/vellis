/**
 * 要件134 の受け入れテスト — ページの配線(ソース走査。unit プロジェクト。tmux-rename.page-wiring.req95 と同じ流儀)。
 * AC-134-1・7・8: Rust の知らせ(`background_tabs`)を受けて MainArea に渡す。画面は自分で読み取りを始めない・控えに書かない。
 *
 * レビューの指摘1: 見張るマシンを決めるため、タブの中身が変わるたびに tmux のタブのマシンを Rust へ知らせる(tmux-tab-machines)。
 *
 * 実装の前に赤になる理由: `+page.svelte` に BACKGROUND_TABS_EVENT の listen と `<MainArea backgrounds=…>` が無い。
 * tmuxTabMachinesReporter の呼び出しが無い。
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const page = () =>
	readFileSync(resolve(__dirname, '../../routes/+page.svelte'), 'utf-8')
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/(^|[^:'"`])\/\/[^\n]*/gm, '$1');

function balanced(src: string, from: number, open = '(', close = ')'): string {
	const at = src.indexOf(open, from);
	let depth = 0;
	for (let i = at; i < src.length; i++) {
		if (src[i] === open) depth++;
		else if (src[i] === close && --depth === 0) return src.slice(at, i + 1);
	}
	throw new Error(`unbalanced ${open} at ${from}`);
}

/** `<MainArea …>` の開きタグ。 */
function mainAreaTag(src: string): string {
	const at = src.search(/<MainArea\s/);
	let depth = 0;
	for (let i = at; i < src.length; i++) {
		if (src[i] === '{') depth++;
		else if (src[i] === '}') depth--;
		else if (src[i] === '>' && depth === 0) return src.slice(at, i + 1);
	}
	throw new Error('unterminated <MainArea');
}

function listenArgs(src: string): string {
	const at = src.search(/listen(<[^(]*>)?\(\s*BACKGROUND_TABS_EVENT\s*,/);
	expect(at, '+page.svelte must listen(BACKGROUND_TABS_EVENT, …)').toBeGreaterThanOrEqual(0);
	return balanced(src, at);
}

describe('要件134: +page.svelte の配線', () => {
	test('窓ごとの listen($lib/events)で受け、withBackgroundSessions で覚える', () => {
		const p = page();
		expect(p).toMatch(/import\s*\{[^}]*\bBACKGROUND_TABS_EVENT\b[^}]*\}\s*from\s*'\$lib\/layout\/background-tabs'/);
		expect(listenArgs(p)).toContain('withBackgroundSessions(');
	});

	test('受け口は読み取りも、タブの作り直しも、保存もしない', () => {
		const handler = listenArgs(page());
		for (const word of ['invoke', 'setInterval', 'setTimeout', 'sessionStorage', 'localStorage', 'workspace.state =', 'setItem'])
			expect(handler, word).not.toContain(word);
	});

	test('MainArea に backgrounds を渡す。中身は backgroundTabIds の答え・タブの無くなったマシンの分は忘れる', () => {
		const p = page();
		expect(mainAreaTag(p)).toMatch(/\sbackgrounds=\{|\{backgrounds\}/);
		expect(p).toContain('backgroundTabIds(workspace.state.tabs');
		expect(p).toContain('keepMachinesOf(');
	});

	test('$effect が workspace のタブを読むたびに、1 つの tmuxTabMachinesReporter() で知らせる(付いたか・表かは見ない)', () => {
		const p = page();
		const imported = /import\s*\{[^}]*\btmuxTabMachinesReporter\b[^}]*\}\s*from\s*'\$lib\/layout\/tmux-tab-machines'/.test(p);
		expect(imported, "+page.svelte must import tmuxTabMachinesReporter from '$lib/layout/tmux-tab-machines'").toBe(true);
		const made = [...p.matchAll(/const\s+(\w+)\s*=\s*tmuxTabMachinesReporter\(\)/g)];
		expect(made, 'one reporter for the life of the page').toHaveLength(1);
		const call = `${made[0][1]}(workspace.state.tabs)`;
		const effects = [...p.matchAll(/\$effect\(/g)].map((m) => balanced(p, m.index)).filter((e) => e.includes(call));
		expect(effects, `$effect(() => { ${call}; })`).toHaveLength(1);
		for (const word of ['terminalSessions', 'activeTabId', 'untrack', 'if (']) expect(effects[0], word).not.toContain(word);
	});
});
