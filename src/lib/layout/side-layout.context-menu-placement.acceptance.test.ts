/**
 * 要件92 第1段の受け入れテスト(docs/requirements/req-92.md)— 右クリックのメニューの置き場(Issue #888・2026-12-01 由谷指示)
 * (unit プロジェクト。`+page.svelte` / `Explorer.svelte` / `Dashboard.svelte` のソース走査)
 *
 * 症状(#888): メニューを描く `ContextMenu` が `Explorer.svelte` の中にあるため、EXPLORER パネルを隠す・Left Sidebar を畳むと
 * 本文(Viewer)の右クリックのメニュー(Reload File など=要件80 契約 8)が出ない。
 *
 * ## 直した後の契約(implementer はこれに従う=test-writer 決定 2026-12-01)
 * 1. `Explorer.svelte` は `ContextMenu` を import も描画もしない(ツリーの行・空白部の右クリックは今までどおり
 *    `contextMenu.openAt` / `contextMenu.openTreePaneAt` でストアを開くだけ=要件19・34)
 * 2. `+page.svelte` が `ContextMenu`(`'../components/ContextMenu.svelte'`)をちょうど 1 つ描く。その置き場は、EXPLORER パネルの
 *    有無・サイド領域の畳みに左右されない — 取り囲む `{#if …}` の条件に `explorerShown` / `sidebarShown` / `isPanelShown` /
 *    `isSideShown` / `sideLayout` / `collapsed` / `'explorer'` を使わず、`{#snippet …}`(Sidebar に渡す中身)の中にも置かない
 * 3. ページの `<ContextMenu …>` は `onDuplicateWindow=` / `onOpenInNewWindow=` / `onOpenInNewTab=` / `onReloadFile=` /
 *    `onReloadFolder=` を渡す(ツリーの行のメニューの Open in New Tab(要件62)・Reload Folder(要件80 契約 14)・本文の
 *    Reload File(要件80 契約 8)が、Explorer の外へ出しても今までどおり動くため)
 * 4. `viewerContextMenuMode({ …, menuAvailable })` の `menuAvailable` は EXPLORER パネルの有無・サイド領域の畳みに依存しない
 *    (定数 `true`。2026-12-01 の変異の確認で定数に固定した)。引数そのものは残す
 *    (AC-80-10=src/lib/reload-file.acceptance.test.ts)
 * 5. ウインドウにつきメニューは 1 つ(要件19): `Dashboard.svelte` が自前の `<ContextMenu` を持つ間は、ページの `<ContextMenu` は
 *    Dashboard と同時に描かれない(`{#if rootPicker.open}` の `{:else}` 側、または `{#if !rootPicker.open}` の中)。Dashboard の
 *    `<ContextMenu` を無くしてページの 1 つに寄せる作りなら、この条件は要らない
 *
 * ## 判断の記録(test-writer 2026-12-01)
 * - 「EXPLORER を隠した状態で本文を右クリックするとメニューが開く」を Svelte のマウントで見ることは、+page.svelte をマウントする
 *   既存テストが無く(Tauri の API・窓の状態・多数の import を抱える)、JSDOM に載せる土台を新しく作る作業が #888 の修正より
 *   大きいため、本ファイルではソース走査(置き場と `menuAvailable` の式)に留めた。本文の右クリックの判定そのものは
 *   `viewerContextMenuMode` の純関数テスト(AC-80-10)が、メニューの描画は `ContextMenu.*.wiring.test.ts` が見る。実機の確認は
 *   開発版で行う(2026-11-21 由谷決定=開発の途中で人の確認を挟まない)
 * - 契約 5 を加えたのは、`ContextMenu.svelte` の 2 つ目の実体が Dashboard の中にあり(要件83 契約 14)、ページのものを
 *   `{#if rootPicker.open}` の外に置くと、Dashboard を出している間に同じストアを 2 つの部品が描いて二重に出るため。
 *   推奨の置き場は左右の `Sidebar` と同じ `{:else}` 側(Dashboard の間は本文も Explorer も無いので失うものがない)
 * - 契約 3 の `onOpenInNewTab=` / `onReloadFolder=` は、どちらも今は Explorer の中の関数(`openInNewTab` / `folderReloader`)を
 *   渡している。ページ側へ出すと渡し手が要るので prop の名前だけを縛り、中身(Explorer から `bind:this` で受けるか、ページが
 *   同じ実行列を持つか)は implementer に任せる。`src/lib/reload-file.acceptance.test.ts` の「Explorer.svelte に
 *   `createFolderReloader(` が 1 回」はそのまま成り立つ形(Explorer が実行列を持ち、ページへ関数を渡す)を推奨する
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const PAGE_PATH = resolve(__dirname, '../../routes/+page.svelte');
const EXPLORER_PATH = resolve(__dirname, '../../components/Explorer.svelte');
const DASHBOARD_PATH = resolve(__dirname, '../../components/Dashboard.svelte');
const page = () => readFileSync(PAGE_PATH, 'utf-8');
const explorer = () => readFileSync(EXPLORER_PATH, 'utf-8');
const dashboard = () => readFileSync(DASHBOARD_PATH, 'utf-8');

/** コメント(`//`・`/* … *\/`・`<!-- … -->`)を落とす。URL の `://` は残す(side-layout.page-wiring と同じ)。 */
function withoutComments(src: string): string {
	return src
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/(^|[^:'"`])\/\/[^\n]*/gm, '$1');
}

/**
 * `<Name …>` の開始タグを全部(`<NameX` は除く)。属性の `{…}` の中の `>` でタグを切らないよう波括弧の深さを数える。
 * 返すのは `{ at, tag }`(位置とタグの文字列)。
 */
function openingTags(src: string, name: string): { at: number; tag: string }[] {
	const out: { at: number; tag: string }[] = [];
	const re = new RegExp(`<${name}(?=[\\s/>])`, 'g');
	for (const m of src.matchAll(re)) {
		const start = m.index ?? 0;
		let depth = 0;
		for (let i = start; i < src.length; i++) {
			const c = src[i];
			if (c === '{') depth++;
			else if (c === '}') depth = Math.max(0, depth - 1);
			else if (c === '>' && depth === 0) {
				out.push({ at: start, tag: src.slice(start, i + 1) });
				break;
			}
		}
	}
	return out;
}

/** `start` の位置から最初の `(` に対応する閉じ括弧までの呼び出し全体。 */
function balancedCall(src: string, start: number): string {
	const open = src.indexOf('(', start);
	let depth = 0;
	for (let i = open; i < src.length; i++) {
		const c = src[i];
		if (c === '(' || c === '[' || c === '{') depth += 1;
		else if (c === ')' || c === ']' || c === '}') {
			depth -= 1;
			if (depth === 0) return src.slice(start, i + 1);
		}
	}
	throw new Error(`unbalanced call at ${start}`);
}

/** 位置 `at` を取り囲む Svelte のブロック(内側が末尾)。`branch` は今いる枝の `{:else …}`(最初の枝なら null)。 */
type Block = { opener: string; branch: string | null };

/**
 * `{#if …}` / `{#each …}` / `{#snippet …}` / `{#key …}` / `{#await …}` と対応する `{/…}`、`{:else …}` を先頭から
 * 辿って、位置 `at` を取り囲むブロックを返す。`{…}` の式の中の `{` は数えない(開き句の `}` まで読み飛ばす)。
 */
function enclosingBlocks(src: string, at: number): Block[] {
	const stack: Block[] = [];
	const re = /\{(#(if|each|snippet|key|await)\b[^}]*\}|\/(if|each|snippet|key|await)\}|:else\b[^}]*\})/g;
	for (const m of src.matchAll(re)) {
		const pos = m.index ?? 0;
		if (pos >= at) break;
		const token = m[0];
		if (token.startsWith('{#')) stack.push({ opener: token, branch: null });
		else if (token.startsWith('{/')) stack.pop();
		else if (token.startsWith('{:else') && stack.length > 0) stack[stack.length - 1].branch = token;
	}
	return stack;
}

/** EXPLORER パネルの有無・サイド領域の畳みを表す字面(これに左右される置き場・式は契約違反)。 */
const SIDE_DEPENDENT = /explorerShown|sidebarShown|isPanelShown|isSideShown|sideLayout|collapsed|['"]explorer['"]|sidePanel/;

describe('#888 契約1: Explorer.svelte は ContextMenu を描かない(ツリーの右クリックはストアを開くだけ)', () => {
	test('Explorer.svelte に <ContextMenu …> が無い', () => {
		expect(openingTags(withoutComments(explorer()), 'ContextMenu')).toHaveLength(0);
	});

	test("Explorer.svelte は './ContextMenu.svelte' を import しない", () => {
		expect(withoutComments(explorer())).not.toMatch(/import\s+ContextMenu\s+from\s+['"]\.\/ContextMenu\.svelte['"]/);
	});

	test('ツリーの空白部の右クリックは今までどおり contextMenu.openTreePaneAt(要件34)', () => {
		expect(withoutComments(explorer())).toMatch(/\bcontextMenu\.openTreePaneAt\(/);
	});
});

describe('#888 契約2・3: +page.svelte が ContextMenu をちょうど 1 つ、EXPLORER パネル・サイド領域の条件の外に描く', () => {
	test("ContextMenu を '../components/ContextMenu.svelte' から import する", () => {
		expect(page()).toMatch(/import\s+ContextMenu\s+from\s+['"]\.\.\/components\/ContextMenu\.svelte['"]/);
	});

	test('<ContextMenu …> がちょうど 1 つ', () => {
		expect(openingTags(withoutComments(page()), 'ContextMenu')).toHaveLength(1);
	});

	test('取り囲む {#if …} の条件に EXPLORER パネルの有無・サイド領域の畳みが無く、{#snippet …} の中でもない', () => {
		const src = withoutComments(page());
		const [menu] = openingTags(src, 'ContextMenu');
		expect(menu, '+page.svelte must render <ContextMenu …>').toBeTruthy();
		const blocks = enclosingBlocks(src, menu.at);
		for (const block of blocks) {
			expect(block.opener, `<ContextMenu …> sits inside ${block.opener}`).not.toMatch(/^\{#snippet\b/);
			expect(block.opener, `<ContextMenu …> depends on ${block.opener}`).not.toMatch(SIDE_DEPENDENT);
			if (block.branch) expect(block.branch, `<ContextMenu …> depends on ${block.branch}`).not.toMatch(SIDE_DEPENDENT);
		}
	});

	test('<ContextMenu …> に onDuplicateWindow / onOpenInNewWindow / onOpenInNewTab / onReloadFile / onReloadFolder を渡す', () => {
		const [menu] = openingTags(withoutComments(page()), 'ContextMenu');
		expect(menu).toBeTruthy();
		for (const prop of ['onDuplicateWindow', 'onOpenInNewWindow', 'onOpenInNewTab', 'onReloadFile', 'onReloadFolder']) {
			expect(menu.tag, `<ContextMenu …> passes ${prop}=`).toMatch(new RegExp(`(^|\\s)${prop}=`));
		}
	});
});

describe('#888 契約4: 本文の右クリックの判定(viewerContextMenuMode)は EXPLORER パネルの有無に依存しない', () => {
	test('menuAvailable: の式に explorerShown / sidebarShown / isPanelShown / isSideShown / sideLayout / collapsed が無い', () => {
		const src = withoutComments(page());
		const at = src.indexOf('viewerContextMenuMode(');
		expect(at, '+page.svelte must call viewerContextMenuMode(').toBeGreaterThanOrEqual(0);
		const call = balancedCall(src, at);
		const m = /\bmenuAvailable\s*:\s*([^,}\n]+)/.exec(call);
		expect(m, 'viewerContextMenuMode({ …, menuAvailable: <expr> }) keeps the argument (AC-80-10)').toBeTruthy();
		const expr = (m as RegExpExecArray)[1].trim();
		expect(expr, `menuAvailable: ${expr} must not depend on the EXPLORER panel or the sidebars`).not.toMatch(SIDE_DEPENDENT);
	});

	// 2026-12-01 追加(test-runner の変異: `menuAvailable: true` → `false` でも緑のままだった穴)。字面の不在だけでなく値を固定する。
	// ContextMenu はページ側に常にある(本文が描かれる間は Dashboard ではない)ので、`menuAvailable` は定数 `true` でよい。
	test('menuAvailable: の値は true(定数。パネルの状態を見ないだけでなく、メニューを止める値でもない)', () => {
		const src = withoutComments(page());
		const at = src.indexOf('viewerContextMenuMode(');
		expect(at, '+page.svelte must call viewerContextMenuMode(').toBeGreaterThanOrEqual(0);
		const call = balancedCall(src, at);
		const m = /\bmenuAvailable\s*:\s*([^,}\n]+)/.exec(call);
		expect(m, 'viewerContextMenuMode({ …, menuAvailable: <expr> })').toBeTruthy();
		expect((m as RegExpExecArray)[1].trim(), 'menuAvailable must be the constant true (#888)').toBe('true');
	});

	test('handleViewerContextMenu の本体でも explorerShown / sidebarShown を見ない', () => {
		const src = withoutComments(page());
		const at = src.search(/function\s+handleViewerContextMenu\s*\(/);
		expect(at).toBeGreaterThanOrEqual(0);
		const open = src.indexOf('{', src.indexOf(')', at));
		let depth = 0;
		let body = '';
		for (let i = open; i < src.length; i++) {
			if (src[i] === '{') depth++;
			else if (src[i] === '}' && --depth === 0) {
				body = src.slice(open, i + 1);
				break;
			}
		}
		expect(body).toBeTruthy();
		expect(body).not.toMatch(/\bexplorerShown\b|\bsidebarShown\b|\bisPanelShown\(|\bisSideShown\(/);
	});
});

describe('#888 契約5(要件19): 窓に描くメニューは 1 つ — ページの ContextMenu は Dashboard の ContextMenu と同時に描かれない', () => {
	test("Dashboard.svelte が <ContextMenu を持つ間は、ページの <ContextMenu は {#if rootPicker.open} の {:else} 側(または {#if !rootPicker.open} の中)", () => {
		const dashboardHasMenu = openingTags(withoutComments(dashboard()), 'ContextMenu').length > 0;
		if (!dashboardHasMenu) return; // ページの 1 つに寄せた作り=同時に描かれることはない
		const src = withoutComments(page());
		const [menu] = openingTags(src, 'ContextMenu');
		expect(menu).toBeTruthy();
		const blocks = enclosingBlocks(src, menu.at);
		const guarded = blocks.some(
			(b) =>
				(/^\{#if\s+rootPicker\.open\s*\}$/.test(b.opener) && b.branch === '{:else}') ||
				(/^\{#if\s+!\s*rootPicker\.open\s*\}$/.test(b.opener) && b.branch === null)
		);
		expect(
			guarded,
			`page <ContextMenu …> must not be mounted while <Dashboard …> (which has its own ContextMenu) is shown; enclosing blocks: ${blocks.map((b) => b.opener + (b.branch ?? '')).join(' > ') || '(none)'}`
		).toBe(true);
	});
});
