/**
 * 要件96 段階1 の受け入れテスト — ページ(`+page.svelte`)と workspace ストアの配線(ソース走査。unit プロジェクト)
 * (契約1・契約6 の 3・5 / AC-96-1・AC-96-2・AC-96-9)
 *
 * 純関数は branches-tab.acceptance.test.ts、部品は components/BranchesView.wiring.test.ts。ここは `+page.svelte` のつなぎ方を文字面で固定する
 * (tmux-rename.page-wiring.req95 と同じ流儀)。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-06・docs/requirements/req-96-interfaces.md)
 * - `src/stores/workspace.svelte.ts`: `openBranchesTab(): TabId`(`$lib/layout/branches-tab` の openBranchesTab を当てて表にする)
 * - `+page.svelte`:
 *   - `import BranchesView from '../components/BranchesView.svelte'`・`MENU_BRANCHES_EVENT` を `$lib/layout/tab-menu` から import
 *   - `listen(MENU_BRANCHES_EVENT, …)` の受け口 → `rootPicker.open` なら何もしない・`workspace.openBranchesTab()`
 *   - `kept` の `{:else if tab.content.kind === 'branches'}` → `<BranchesView rootUri={…} active={isFront} onOpenWeb={…} />`(`{#key` なし)
 *   - `listen(BRANCHES_INSTALL_GATE_EVENT, …)` の受け口 → `answerInstallGate(…)` → `invoke('branches_install_answer', { attempt, proceed, workspace, reloadState })`
 *   - 起動時: `invoke('branches_startup')` → `stageInstallRestore(sessionStorage, startup.restore)` を `loadSnapshot()` より前に・`startup.openTab` なら `workspace.openBranchesTab()`
 *   - `moveTabToNewWindow`: `invoke('new_window', { …, branches: plan.branches ?? false })`
 *
 * ## 判断の記録(test-writer 2026-12-06)
 * - 起動し直しの控えは sessionStorage に入れてから今までの `loadSnapshot()` に流す(復元の経路を 2 本にしない)
 * - 新しい窓へ運ぶときは `new_window` の引数を 1 つ足す(`WindowArgs` / `InitWindowResponse` の欄は増やさない=既存テストの構造体リテラルが多い)。
 *   開いた窓は `branches_startup` の `openTab` でタブを作る
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SRC = resolve(__dirname, '../..');
const read = (rel: string) => readFileSync(resolve(SRC, rel), 'utf-8');
const page = () => withoutComments(read('routes/+page.svelte'));
const store = () => withoutComments(read('stores/workspace.svelte.ts'));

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

function handlerText(src: string, args: string): string {
	let text = args;
	for (const m of args.matchAll(/\b([a-zA-Z_]\w*)\s*\(/g)) {
		const body = functionBody(src, m[1]);
		if (body) text += `\n${body}`;
	}
	return text;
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

function branch(src: string, cond: string): string {
	const re = new RegExp(`\\{(?:#if|:else if)\\s+${cond.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\}`);
	const at = src.search(re);
	expect(at, `+page.svelte must branch on ${cond}`).toBeGreaterThanOrEqual(0);
	const start = src.indexOf('}', at) + 1;
	const rest = src.slice(start);
	const end = rest.search(/\{:else|\{\/if\}/);
	return rest.slice(0, end < 0 ? undefined : end);
}

describe('AC-96-1: View ▸ Branches でタブを開く(契約1 の 1)', () => {
	test('workspace ストアに openBranchesTab(): TabId があり、$lib/layout/branches-tab の openBranchesTab を当てる', () => {
		const s = store();
		expect(s).toMatch(/import\s*\{[^}]*\bopenBranchesTab\b[^}]*\}\s*from\s*'\$lib\/layout\/branches-tab'/);
		expect(s).toMatch(/\bopenBranchesTab\s*\(\s*\)\s*:\s*TabId\s*\{/);
		const body = s.slice(s.search(/\bopenBranchesTab\s*\(\s*\)\s*:\s*TabId\s*\{/));
		const method = balanced(body, body.indexOf('{'), '{', '}');
		expect(method).toMatch(/openBranchesTab\w*\(\s*this\.state\s*\)/);
	});

	test('+page.svelte は MENU_BRANCHES_EVENT を listen し、root の選択中でなければ workspace.openBranchesTab() を呼ぶ', () => {
		const p = page();
		expect(p).toMatch(/import\s*\{[^}]*\bMENU_BRANCHES_EVENT\b[^}]*\}\s*from\s*'\$lib\/layout\/tab-menu'/);
		const text = handlerText(p, listenArgs(p, 'MENU_BRANCHES_EVENT'));
		expect(text).toContain('workspace.openBranchesTab()');
		expect(text).toContain('rootPicker.open');
		expect(text).not.toContain('newWebTab(');
		expect(text).not.toContain('branches_fetch');
	});

	test('kept の branches の分岐が BranchesView を描く(active={isFront}・onOpenWeb・{#key なし)', () => {
		const p = page();
		expect(p).toMatch(/import\s+BranchesView\s+from\s+'\.\.\/components\/BranchesView\.svelte'/);
		const b = branch(p, "tab.content.kind === 'branches'");
		expect(b).not.toContain('{#key');
		const tag = openingTag(b, 'BranchesView');
		expect(tag).toMatch(/\bactive=\{isFront\}/);
		expect(tag).toMatch(/\brootUri=\{/);
		expect(tag).toMatch(/\bonOpenWeb=\{/);
		expect(handlerText(p, tag)).toMatch(/openNewWebTab\(/);
	});
});

describe('AC-96-2: 新しい窓へ運ぶ・起動し直しの控え(契約1 の 2・契約6 の 5)', () => {
	test('moveTabToNewWindow は new_window に branches を添える(文書・web の引数はそのまま)', () => {
		const p = page();
		const body = functionBody(p, 'moveTabToNewWindow');
		expect(body).not.toBeNull();
		expect(body!).toMatch(/invoke\(\s*'new_window'\s*,\s*\{[^}]*\bpath:\s*plan\.path[^}]*\}/);
		expect(body!).toMatch(/invoke\(\s*'new_window'\s*,\s*\{[^}]*\bwebUrl:\s*plan\.url\s*\?\?\s*null[^}]*\}/);
		expect(body!).toMatch(/invoke\(\s*'new_window'\s*,\s*\{[^}]*\bbranches:\s*plan\.branches\s*\?\?\s*false[^}]*\}/);
	});

	test('起動時に branches_startup を取り、控えを sessionStorage に入れてから loadSnapshot() を読む。openTab ならタブを開く', () => {
		const p = page();
		expect(p).toMatch(/import\s*\{[^}]*\bstageInstallRestore\b[^}]*\}\s*from\s*'\$lib\/branches\/restore'/);
		const startup = p.search(/invoke(<[^>]*>)?\(\s*'branches_startup'\s*\)/);
		expect(startup, "+page.svelte must invoke('branches_startup')").toBeGreaterThanOrEqual(0);
		const stage = p.indexOf('stageInstallRestore(');
		expect(stage).toBeGreaterThan(startup);
		const load = p.indexOf('const snapshot = loadSnapshot()');
		expect(load, '+page.svelte still reads the snapshot with loadSnapshot()').toBeGreaterThanOrEqual(0);
		expect(stage).toBeLessThan(load);
		expect(p.slice(stage, stage + 200)).toMatch(/stageInstallRestore\(\s*sessionStorage\s*,/);
		expect(p.slice(startup, load)).toMatch(/\.openTab\b/);
		expect(p.slice(startup, load)).toContain('workspace.openBranchesTab()');
	});
});

describe('AC-96-9: 終了の関門の受け口(契約6 の 3)', () => {
	test('BRANCHES_INSTALL_GATE_EVENT を listen し、answerInstallGate の答えを branches_install_answer で返す(attempt / proceed / workspace / reloadState)', () => {
		const p = page();
		expect(p).toMatch(/import\s*\{[^}]*\bBRANCHES_INSTALL_GATE_EVENT\b[^}]*\}\s*from\s*'\$lib\/branches\/install'/);
		expect(p).toMatch(/import\s*\{[^}]*\banswerInstallGate\b[^}]*\}\s*from\s*'\$lib\/branches\/install'/);
		const text = handlerText(p, listenArgs(p, 'BRANCHES_INSTALL_GATE_EVENT'));
		expect(text).toMatch(/answerInstallGate\(/);
		expect(text).toMatch(/invoke\(\s*'branches_install_answer'\s*,\s*\{[^}]*\battempt\b[^}]*\bproceed\b[^}]*\}/);
		expect(text).toMatch(/\bworkspace\b/);
		expect(text).toMatch(/\breloadState\b/);
		expect(text).toMatch(/isDirty/);
		expect(text).not.toContain("invoke('exit')");
		expect(text).not.toContain('appWindow.close(');
		expect(text).not.toContain('destroy(');
	});
});

describe('AC-96-9: 窓を選ぶ画面の窓は古い控えを添えない(契約6 の 5・照合 1 回目 P3-8)', () => {
	// test-writer 2026-12-06・判断 26: answerInstallGate の `rootless` に `rootPicker.open` を渡す(root の無い窓は workspace / reloadState を null で答える)
	test('answerInstallGateOfWindow は answerInstallGate(…) に rootless: rootPicker.open を渡す', () => {
		const p = page();
		const body = functionBody(p, 'answerInstallGateOfWindow');
		expect(body, '+page.svelte must define answerInstallGateOfWindow(attempt)').not.toBeNull();
		const at = body!.indexOf('answerInstallGate(');
		expect(at, 'answerInstallGateOfWindow calls answerInstallGate(…)').toBeGreaterThanOrEqual(0);
		const call = balanced(body!, at);
		expect(call).toMatch(/\brootless\s*:/);
		expect(call).toContain('rootPicker.open');
		// 関門の受け口全体から見ても同じ
		const text = handlerText(p, listenArgs(p, 'BRANCHES_INSTALL_GATE_EVENT'));
		expect(text).toMatch(/\brootless\s*:/);
	});
});

describe('AC-96-9: rootless は戻れない Dashboard の窓だけ(契約6 の 5・照合 2 回目 P2)', () => {
	// test-writer 2026-12-06・判断 28(req-96-interfaces.md): `rootPicker.open` は Go ▸ Dashboard で開いた戻れる Dashboard(`returnable: true`)
	// でも真で、その窓は root とタブの集合を持っている。rootless にするのは起動時の窓を選ぶ画面(`returnable: false`)の窓だけ。
	// 判定は `$lib/branches/install` の純関数 `isRootlessForInstall({ open, returnable })`(= open && !returnable)に出す。
	// 式の形は決めすぎない: `rootPicker.open && !rootPicker.returnable` でも `isRootlessForInstall({ open: rootPicker.open, returnable: rootPicker.returnable })` でもよい
	function rootlessExpression(call: string): string {
		const key = call.search(/\brootless\s*:/);
		expect(key, 'answerInstallGate(…) is given rootless:').toBeGreaterThanOrEqual(0);
		const from = call.indexOf(':', key) + 1;
		let depth = 0;
		for (let i = from; i < call.length; i++) {
			const c = call[i];
			if (c === '(' || c === '{' || c === '[') depth++;
			else if (c === ')' || c === ']') depth--;
			else if (c === '}') {
				if (depth === 0) return call.slice(from, i).trim();
				depth--;
			} else if (c === ',' && depth === 0) return call.slice(from, i).trim();
		}
		return call.slice(from).trim();
	}

	test('answerInstallGateOfWindow の rootless は rootPicker.open だけでなく returnable も見る(戻れる Dashboard の窓は控えを添える)', () => {
		const p = page();
		const body = functionBody(p, 'answerInstallGateOfWindow');
		expect(body, '+page.svelte must define answerInstallGateOfWindow(attempt)').not.toBeNull();
		const at = body!.indexOf('answerInstallGate(');
		expect(at).toBeGreaterThanOrEqual(0);
		const expr = rootlessExpression(balanced(body!, at));
		expect(expr, 'rootless must not be rootPicker.open alone').not.toBe('rootPicker.open');
		expect(expr).toContain('rootPicker.open');
		expect(expr).toMatch(/\breturnable\b/);
		const inline = /!\s*rootPicker\.returnable\b/.test(expr);
		const viaPure = /\bisRootlessForInstall\s*\(/.test(expr);
		expect(inline || viaPure, `rootless must be open && !returnable (inline or via isRootlessForInstall): ${expr}`).toBe(true);
		if (viaPure) {
			expect(p).toMatch(/import\s*\{[^}]*\bisRootlessForInstall\b[^}]*\}\s*from\s*'\$lib\/branches\/install'/);
		}
	});
});
