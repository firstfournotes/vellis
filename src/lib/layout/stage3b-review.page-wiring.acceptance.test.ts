/**
 * 要件92 第3段b の受け入れテスト(docs/requirements/req-92.md)— reviewer の照合(rv-92-3b-report §5)P2-1・P2-2・P3-1 の +page.svelte の配線
 * (ソース走査・unit プロジェクト。+page.svelte を JSDOM にマウントする土台が無いので、tab-view.page-wiring と同じ家風で本文を読む)
 *
 * - **P2-1(契約14 の 1・AC-92-11 の実機の後退)**: 表でないタブを `hidden`(display: none)で隠すと WebKit はスクロールの位置を 0 に戻す。
 *   描いたまま残していたタブへ戻る(`restoreTabView(…, shown=true)`)ときも、スクロールだけは当て直す(Raw Source・検索・再生位置は当てない=
 *   impl 判断 6 のまま)。代案=`.tab-panel[hidden]` を `visibility: hidden`(+ absolute)にして layout を保つ(display: none にしない)。どちらでも通る
 * - **P2-2(#903 からある不具合・(aa))**: Go ▸ Dashboard を開くと `{#if !rootPicker.open}` の中の面が全部 unmount され、フォーカス中の面の未保存の
 *   編集が消える。`openDashboard()` の本文で `rememberTabView(…)` と `windowState.stashDraft()` を呼ぶ(`#leave` と同じ 2 つ。戻ると takeDraft の effect が
 *   `applyMerge` で戻す)
 * - **P3-1(契約12 の 4)**: Move Tab to New Window は、同じ文書の共有のタブがこの窓に残るときは「編集を捨てるか」の確認を出さない。
 *   `moveTabToNewWindow` の本文は `windowState.isDirty(plan.path)` でなく `documentsNeedingConfirmation(…)` で決める
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-04)
 * - `restoreTabView` の `if (shown) { … }` の枝(描いたまま残っていたタブ)に、`scrollTop` を当てる処理がある(`tick()` の後に `panelOf(tabId)` の
 *   `article.viewer` へ=今の shown=false の枝と同じ当て方を推奨)。枝の形を変えて `return` で抜けないなら、本文のどこかで当たっていればよい。
 *   **または** `MainArea.svelte` の `.tab-panel[hidden]` が `visibility: hidden` で `display: none` を使わない(layout を保つ=代案)
 * - `openDashboard` の本文に `windowState.stashDraft()` と `rememberTabView(` がある
 * - `moveTabToNewWindow` の本文に `documentsNeedingConfirmation(` があり、`isDirty(plan.path)` が無い
 *
 * ## 判断の記録(test-writer 2026-12-04・推奨で進めた)
 * - P2-1 は推奨(a)「shown の枝でスクロールだけ当て直す」で決める(実機で確かめられない CSS の代案(b)は、表でない iframe・ProseMirror が
 *   layout を続ける代償がある)。ただし契約は (a) か (b) のどちらでも通る形にし、縛りすぎない(TabContent 側=TabContent.scroll-restore.wiring.test.ts も同じ)
 * - P2-2 は同じ周回で直す(1 行の直し。Issue にしない)。Dashboard の間も MainArea を hidden で残す大きい作りは採らない
 * - P3-1 の判定は `documentsNeedingConfirmation` の使用(集合の関数が 1 つなので、文言の揃いも得られる)。代案=純関数を足す(大きい)
 *
 * ## 実装前の見立て(赤の理由)
 * - `restoreTabView` の `if (shown)` の枝は倍率・Fit・SVG・カメラだけで `return`(scrollTop が無い)・CSS は display: none → P2-1 が赤
 * - `openDashboard` は `rootPicker` を開くだけ → P2-2 が赤。`moveTabToNewWindow` は `windowState.isDirty(plan.path)` → P3-1 が赤
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SRC = resolve(__dirname, '../..');
const read = (rel: string) => readFileSync(resolve(SRC, rel), 'utf-8');

function withoutComments(src: string): string {
	return src
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/(^|[^:'"`])\/\/[^\n]*/gm, '$1');
}

/** `at` 以降の最初の `{` から対応する `}` までの塊。 */
function balancedBlock(src: string, at: number): string {
	const open = src.indexOf('{', at);
	let depth = 0;
	for (let i = open; i < src.length; i++) {
		const c = src[i];
		if (c === '{') depth++;
		else if (c === '}') {
			depth--;
			if (depth === 0) return src.slice(open, i + 1);
		}
	}
	throw new Error('unterminated block');
}

/** `function name(` / `async function name(` の本体。 */
function functionBody(src: string, name: string): string {
	const at = src.search(new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`));
	expect(at, `+page.svelte must define function ${name}(`).toBeGreaterThanOrEqual(0);
	return balancedBlock(src, src.indexOf(')', at));
}

const page = () => withoutComments(read('routes/+page.svelte'));
const mainArea = () => withoutComments(read('components/layout/MainArea.svelte'));

/** 代案(b): `.tab-panel[hidden]` が layout を保つ(visibility: hidden で display: none を使わない)。 */
function hiddenKeepsLayout(src: string): boolean {
	const rule = src.match(/\.tab-panel\[hidden\]\s*\{([^}]*)\}/);
	if (!rule) return false;
	return /visibility\s*:\s*hidden/.test(rule[1]) && !/display\s*:\s*none/.test(rule[1]);
}

describe('P2-1(契約14 の 1): 描いたまま残していたタブへ戻るとき、スクロールの位置を当て直す(display: none で失われるため)', () => {
	test('restoreTabView の shown の枝に scrollTop の当て直しがある(または .tab-panel[hidden] が visibility: hidden で layout を保つ)', () => {
		if (hiddenKeepsLayout(mainArea())) return; // 代案(b): 隠しても位置は失われないので当て直しは要らない
		const body = functionBody(page(), 'restoreTabView');
		expect(body, 'restoreTabView sets scrollTop somewhere').toMatch(/\.scrollTop\s*=/);
		const at = body.search(/if\s*\(\s*shown\s*\)\s*\{/);
		if (at < 0) return; // shown で分けていないなら、本文の当て直しが shown=true でも通る
		const branch = balancedBlock(body, at);
		if (!/\breturn\b/.test(branch)) return; // 枝で抜けないなら、後ろの当て直しが通る
		expect(branch, 'the shown branch restores scrollTop before returning').toMatch(/scrollTop/);
	});

	test('MainArea の .tab-panel[hidden] は display: none か visibility: hidden のどちらか(隠し方が無いままにはしない)', () => {
		const rule = mainArea().match(/\.tab-panel\[hidden\]\s*\{([^}]*)\}/);
		expect(rule, 'MainArea.svelte styles .tab-panel[hidden]').not.toBeNull();
		expect(rule![1]).toMatch(/display\s*:\s*none|visibility\s*:\s*hidden/);
	});
});

describe('P2-2((aa)・契約20): Go ▸ Dashboard を開くとき、フォーカス中の面の未保存の編集と表示を控える', () => {
	test('openDashboard の本文で windowState.stashDraft() と rememberTabView(…) を呼ぶ', () => {
		const body = functionBody(page(), 'openDashboard');
		expect(body, 'openDashboard stashes the unsaved edits of the focused face').toMatch(/windowState\.stashDraft\(\)/);
		expect(body, 'openDashboard remembers the tab view (scroll etc.)').toMatch(/\brememberTabView\(/);
	});
});

describe('P3-1(契約12 の 4): Move Tab to New Window は、同じ文書の共有のタブが窓に残るなら確認を出さない', () => {
	test('moveTabToNewWindow の本文は documentsNeedingConfirmation(…) で決め、windowState.isDirty(plan.path) を直接見ない', () => {
		const body = functionBody(page(), 'moveTabToNewWindow');
		expect(body).toMatch(/\bdocumentsNeedingConfirmation\(/);
		expect(body).not.toMatch(/isDirty\(\s*plan\.path\s*\)/);
	});
});
