/**
 * 要件130 の受け入れテスト — ページ(`+page.svelte`)と workspace ストア・MainArea の配線(ソース走査。unit プロジェクト)
 * (docs/requirements/req-130.md 契約1 の 3・契約2 の 1 / AC-130-2)
 *
 * 純関数は shortcuts-tab.req130.acceptance.test.ts、store の動きは src/stores/workspace.shortcuts.req130.wiring.test.ts、部品は
 * src/components/KeyboardShortcutsView.req130.wiring.test.ts。ここは `+page.svelte` のつなぎ方を文字面で固定する
 * (branches.page-wiring.acceptance.test.ts と同じ流儀)。
 *
 * ## 配線に求める契約(implementer はこれに従う)
 * - `src/stores/workspace.svelte.ts`: `openShortcutsTab(): TabId`(`openBranchesTab` と同じ形)
 * - `+page.svelte`:
 *   - `listen(MENU_KEYBOARD_SHORTCUTS_EVENT, …)` の受け口 → `workspace.openShortcutsTab()`
 *   - `kept` の `{:else if tab.content.kind === 'shortcuts'}` → `<KeyboardShortcutsView … />`(`{#key` なし)
 *   - **Dashboard が出ているときも効く**(契約1 の 3): `rootPicker.open` で帰らない。戻れる Dashboard(`rootPicker.returnable`)は
 *     `closeDashboard()` で閉じてタブを見せる。戻れない Dashboard(起動したとき・Command + N の、root をまだ選んでいない窓)では
 *     `closeDashboard()` を呼ばない=選んでいない仮の root を Explorer・題・控えに出さずにタブを見せ、タブを閉じるか Go ▸ Dashboard で
 *     Dashboard に戻る(見せ方は実装で決める。実機で確かめる)
 * - `MainArea.svelte`: フォーカスしていないグループでは Branches のタブと同じく薄くする(要件119 契約5 の `.kept-panel.dimmed[data-kind='…']`)
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SRC = resolve(__dirname, '../..');
const read = (rel: string) => withoutComments(readFileSync(resolve(SRC, rel), 'utf-8'));
const page = () => read('routes/+page.svelte');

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
		if (src[i] === open) depth++;
		else if (src[i] === close && --depth === 0) return src.slice(at, i + 1);
	}
	throw new Error(`unbalanced ${open} at ${from}`);
}

function functionBody(src: string, name: string): string | null {
	const at = src.search(new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`));
	if (at < 0) return null;
	const paren = src.indexOf('(', at);
	return balanced(src, paren + balanced(src, paren).length, '{', '}');
}

/** 受け口の引数と、そこから直に呼ぶページの関数の本文(closeDashboard の中身は入れない)。 */
function handlerText(src: string): string {
	const at = src.search(/listen(<[^>]*>)?\(\s*MENU_KEYBOARD_SHORTCUTS_EVENT\s*,/);
	expect(at, '+page.svelte must listen(MENU_KEYBOARD_SHORTCUTS_EVENT, …)').toBeGreaterThanOrEqual(0);
	const args = balanced(src, at);
	let text = args;
	for (const m of args.matchAll(/(?<![.\w])([a-zA-Z_]\w*)\s*\(/g)) {
		if (m[1] === 'closeDashboard') continue;
		text += `\n${functionBody(src, m[1]!) ?? ''}`;
	}
	return text;
}

describe('AC-130-2: Help ▸ Keyboard Shortcuts でタブを開く', () => {
	test('workspace ストアに openShortcutsTab(): TabId があり、$lib/layout/shortcuts-tab の openShortcutsTab を当てる', () => {
		const store = read('stores/workspace.svelte.ts');
		expect(store).toMatch(/import\s*\{[^}]*\bopenShortcutsTab\b[^}]*\}\s*from\s*'\$lib\/layout\/shortcuts-tab'/);
		const at = store.search(/\bopenShortcutsTab\s*\(\s*\)\s*:\s*TabId\s*\{/);
		expect(at).toBeGreaterThanOrEqual(0);
		expect(balanced(store, at, '{', '}')).toMatch(/openShortcutsTab\w*\(\s*this\.state\s*\)/);
	});

	test('+page.svelte は MENU_KEYBOARD_SHORTCUTS_EVENT を受けて workspace.openShortcutsTab() を呼ぶ', () => {
		const p = page();
		expect(p).toMatch(/import\s*\{[^}]*\bMENU_KEYBOARD_SHORTCUTS_EVENT\b[^}]*\}\s*from\s*'\$lib\/layout\/tab-menu'/);
		expect(handlerText(p)).toContain('workspace.openShortcutsTab()');
	});

	test('Dashboard の窓でも効く: rootPicker.open で帰らない・閉じるのは戻れる Dashboard だけ(契約1 の 3)', () => {
		const text = handlerText(page());
		expect(text, 'Dashboard が出ているだけでは帰らない').not.toMatch(/if\s*\([^)]*rootPicker\.open[^)]*\)\s*(?:\{\s*)?return\b/);
		expect(text).not.toMatch(/if\s*\(\s*!\s*rootPicker\.open\s*\)/);
		expect(text).toMatch(/\brootPicker\.returnable\b/);
		const close = text.indexOf('closeDashboard()');
		expect(close, '戻れる Dashboard は閉じる').toBeGreaterThanOrEqual(0);
		expect(text.slice(Math.max(0, close - 120), close), 'closeDashboard() は returnable のときだけ').toMatch(/\brootPicker\.returnable\b/);
	});

	test('kept の shortcuts の分岐が KeyboardShortcutsView を描く({#key なし)', () => {
		const p = page();
		expect(p).toMatch(/import\s+KeyboardShortcutsView\s+from\s+'\.\.\/components\/KeyboardShortcutsView\.svelte'/);
		const at = p.search(/\{(?:#if|:else if)\s+tab\.content\.kind === 'shortcuts'\s*\}/);
		expect(at, "+page.svelte must branch on tab.content.kind === 'shortcuts'").toBeGreaterThanOrEqual(0);
		const rest = p.slice(p.indexOf('}', at) + 1);
		const branch = rest.slice(0, rest.search(/\{:else|\{\/if\}/));
		expect(branch).toContain('<KeyboardShortcutsView');
		expect(branch).not.toContain('{#key');
	});

	test('MainArea は、フォーカスしていないグループの Keyboard Shortcuts のタブも薄くする(要件119 契約5 と同じ規則)', () => {
		const css = read('components/layout/MainArea.svelte');
		const at = css.indexOf(".kept-panel.dimmed[data-kind='shortcuts']");
		expect(at).toBeGreaterThanOrEqual(0);
		expect(balanced(css, at, '{', '}')).toMatch(/opacity:\s*var\(--opacity-pane-dimmed\)/);
	});
});
