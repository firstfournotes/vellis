/**
 * Issue #1022(ssh の root の窓の Agents のパネルにも、リポジトリの外の worktree で動くセッションを出す)周回1 の受け入れテスト —
 * ページの側(unit プロジェクト)。Rust の側= src-tauri/tests/acceptance_issue1022.rs、実機= tests/e2e/specs/req108-stage2-gate.e2e.ts。
 *
 * ページはもともと、ssh の root でも手元の root でも、一覧の答えの `worktrees[row.key]` をそのまま `agentPanelFolderView` に渡している
 * (要件106)。ssh の root の答えの `worktrees` は今いつも空(Rust の `list_ssh_root` が `Default::default()`)なので印が出ないだけで、
 * ページに ssh の root だけ worktrees を見ない分かれ道は無い。ここでは、Rust が ssh の root の答えにリモートの書き方(`~/…`・絶対)の
 * worktree のフォルダを入れたとき、ページがそれで欄の文字と印を作ること、ssh の root で `worktrees` を捨てる分かれ道ができないことを守る。
 *
 * **実装の前から緑(守り)**: このファイルの 3 本は、ページを変えない前提の守り(ページの変更は要らない)。赤の源は Rust の側と実機の側。
 *
 * ## 判断の記録(test-writer 2026-12-13)
 * - ページを変えない。ssh の root の一覧の答えにも `worktrees` が来るので、手元と同じ `agentPanelFolderView` の道で足りる
 * - リポジトリの中の worktree の例には、Claude Code のフォルダの名前を書かない(このフォルダの走査の決まり)。`wts/x` で代える
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { agentPanelFolderView } from './agent-panel';

const SRC = resolve(__dirname, '..', '..');
const read = (rel: string) => readFileSync(resolve(SRC, rel), 'utf-8');

function withoutComments(src: string): string {
	return src
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/(^|[^:'"`])\/\/[^\n]*/gm, '$1');
}

/** From the first `{` after `from` to its matching `}`. */
function balancedBraces(src: string, from: number): string {
	const at = src.indexOf('{', from);
	let depth = 0;
	for (let i = at; i < src.length; i++) {
		if (src[i] === '{') depth++;
		else if (src[i] === '}') {
			depth--;
			if (depth === 0) return src.slice(at, i + 1);
		}
	}
	throw new Error(`unbalanced { at ${from}`);
}

describe('Issue #1022: the folder cell of a remote row in a worktree', () => {
	it('a worktree outside the repository (the cwd and the folder written from the remote home): its name and the mark', () => {
		expect(agentPanelFolderView('~/w/proj108-wt', '~/w/proj108', '~/w/proj108-wt')).toEqual({ text: 'proj108-wt', worktree: true });
		expect(agentPanelFolderView('~/w/proj108-wt/lib', '~/w/proj108', '~/w/proj108-wt')).toEqual({ text: 'proj108-wt/lib', worktree: true });
		expect(agentPanelFolderView('/srv/app-wt', '/srv/app', '/srv/app-wt')).toEqual({ text: 'app-wt', worktree: true });
		expect(agentPanelFolderView('~/w/proj108-wt', '~/w/proj108', undefined)).toEqual({ text: '~/w/proj108-wt', worktree: false });
	});

	it('a worktree inside the repository: the folder under the root and the mark', () => {
		expect(agentPanelFolderView('~/w/proj108/wts/x/src', '~/w/proj108', '~/w/proj108/wts/x')).toEqual({ text: 'wts/x/src', worktree: true });
		expect(agentPanelFolderView('~/w/proj108/src', '~/w/proj108', undefined)).toEqual({ text: 'src', worktree: false });
	});

	// 要件111 で改めた(B・期待は同じ。2026-12-18): Agents のパネルは Sessions のパネル(SessionsPanel.svelte)に替わり、フォルダの欄は
	// 行の純関数 buildSessionRows(session-rows.ts)が agentPanelFolderView(row.cwd, rootDisplay, worktrees?.[row.key]) で作る
	// (src/lib/sessions/session-rows.req111.acceptance.test.ts)。部品はその純関数に答えの worktrees を、ssh の root の答えも分けずに渡す。
	//   前: AgentSessionsPanel.svelte の agentPanelFolderView(…) の呼び出しが listing.worktrees?.[row.key] を渡す
	//   後: SessionsPanel.svelte の buildSessionRows({ … }) の呼び出しの中に worktrees があり、remote で分けない
	it('the panel hands every listing’s worktrees to the folder cell, an ssh root’s too (no branch that drops them)', () => {
		const panel = withoutComments(read('components/SessionsPanel.svelte'));
		const calls = panel.match(/buildSessionRows\(\s*\{[\s\S]*?\}\s*\)/g) ?? [];
		expect(calls.length, 'SessionsPanel builds its rows with buildSessionRows({ … })').toBeGreaterThan(0);
		for (const call of calls) {
			expect(call).toMatch(/\bworktrees\b/);
			expect(call).not.toMatch(/remote/);
		}
		// The answer's worktrees are kept as Rust sent them: the only listing the page makes with empty worktrees is the one
		// line of a failure (no rows there).
		const emptied = (src: string) => (src.match(/worktrees\s*:\s*\{\s*\}/g) ?? []).length;
		const at = panel.indexOf('function remoteFailureListing');
		expect(emptied(panel)).toBe(at >= 0 ? emptied(balancedBraces(panel, at)) : 0);
	});
});
