/**
 * 要件92 第3段a の受け入れテスト(docs/requirements/req-92.md)— 分割の配線(ソース走査・unit プロジェクト)
 * (契約11・契約15 の 1・2・契約18・契約21 の「段 3」の行・AC-92-12・AC-92-18・起案時判断 (aa)(ab))
 *
 * 純関数は group-tree.acceptance.test.ts、メニューの項目は tab-menu.stage3.acceptance.test.ts、MainArea の描画は
 * MainArea.groups.wiring.test.ts、store は workspace.groups.wiring.test.ts。ここは `+page.svelte`・store・`window-state.svelte.ts`・
 * Explorer のつなぎ方を文字面で固定する(tabs.page-wiring.acceptance と同じ流儀)。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-03)
 * - メニュー(契約21 段 3): `+page.svelte` は `$lib/layout/tab-menu` の `MENU_SPLIT_RIGHT_EVENT` / `MENU_SPLIT_DOWN_EVENT` /
 *   `MENU_FOCUS_GROUP_EVENT` / `MENU_FOCUS_GROUP_DIRECTION_EVENT` を `listen(`。受け口は `workspace.splitGroup('right' | 'down')`・
 *   `workspace.focusGroupAt(payload)`・`workspace.focusNeighbor(payload)`。Dashboard(rootPicker.open)の間は何もしない
 * - タブの右クリック: `handleTabMenu` に `'split-right'` / `'split-down'`(`workspace.splitGroup(`)・`'move-to-right-group'` / `'move-to-below-group'`
 *   (`workspace.moveTabTo(`)・`move-to-group:` の前置き(`workspace.moveTabToGroup(` に leafOrder の N 番目)
 * - MainArea へ: `onFocusGroup`(`workspace.focusGroup(`)・`onResizeSplit`(`workspace.resizeSplit(`)・`onEqualizeSplit`(`workspace.equalizeSplit(`)・
 *   `onDrop`(`workspace.dropTab(`。要件92 第4段で `onReorder` から改めた)・`area={workspace.area}`。第2段の `children`(ページの中身を暗黙の snippet で渡す)は
 *   `{#snippet content(tab, focused)}` に替え、どのグループにも `<TabContent {tab} {focused}>` を描く(見出しだけの板は無い)。
 *   ビューアを選ぶ `{#if}` の連なりは `src/components/layout/TabContent.svelte` へ移り、`+page.svelte` に `<Viewer` は無くなる。
 *   TabContent は `workspace.documentOf(uri)` の文書を描き、`Viewer` に `focused` を渡す(メニューのイベントはフォーカス中の pane だけが受ける)
 * - 中央領域の大きさ: MainArea が自分の大きさを `onArea`(または直接 `workspace.area =`)で store に入れる(`ResizeObserver`)
 * - (ab): フォーカスの移動で Explorer の選択が追従するのは `windowState.selectedUri`(第2段のまま)。`Explorer` に渡す prop は
 *   `selectedUri={windowState.selectedUri}` のまま
 * - (aa) root の切り替えの経路を揃える: `pickFolderAndSetRoot(`(Open Folder…)・`registerMenuOpenListeners(`(File ▸ Open… / Open Folder…)・
 *   `openFileFromDashboard` の `runMenuOpen(`・`registerRootSwitchRequestListener(`(CLI)の引数に `confirmDiscardEdits` を渡さない。
 *   File ▸ Open… / Dashboard の Open… で開いた文書は `workspace.openDocument(opened.document, 'replace')` に渡す(`windowState.setDocument(` を直に呼ばない。
 *   未保存なら契約8 の 1 で新しいタブ)。`windowState.applyRoot` は編集を畳まない(`resetEditState(` / `fileEditor.reset(` を呼ばず、
 *   `keepEdits` の選択肢は無くなる=製品のソースに `keepEdits` が無い)
 *
 * ## 判断の記録(test-writer 2026-12-03)
 * - (aa) の範囲は Open Folder…・File ▸ Open…・CLI・Dashboard の Open…(File ▸ Open… と同じ手順と書かれている)。Go to Path の root 外の
 *   ファイル(`revealPath` の confirmDiscard)と Reload File の確認(要件80)は root の切り替えではないので今のまま
 * - (改めた 2026-12-03・オーケストレーター決定)全部のグループが表のタブの中身を描く(段階の表「同時に読める」)。ビューアと編集面は
 *   グループごとに 1 組=`TabContent.svelte`(設計記録 §2)が `tab` の文書を描く。メニューのイベントはフォーカス中の pane の Viewer だけが受ける
 */
import { describe, expect, test } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const SRC = resolve(__dirname, '../..');
const read = (rel: string) => readFileSync(resolve(SRC, rel), 'utf-8');
const exists = (rel: string) => {
	try {
		return statSync(resolve(SRC, rel)).isFile();
	} catch {
		return false;
	}
};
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

/** `function name(` / `async function name(` の本体。無ければ null。 */
function functionBody(src: string, name: string): string | null {
	const at = src.search(new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`));
	if (at < 0) return null;
	const paren = src.indexOf('(', at);
	const params = balanced(src, paren);
	const brace = src.indexOf('{', paren + params.length);
	return balanced(src, brace, '{', '}');
}

/** `name(` の呼び出し全部(引数の括弧まで)。 */
function callsOf(src: string, name: string): string[] {
	const out: string[] = [];
	const re = new RegExp(`(?<![\\w$.])${name}\\s*(<[^>]*>)?\\s*\\(`, 'g');
	for (const m of src.matchAll(re)) out.push(balanced(src, m.index ?? 0));
	return out;
}

function listenArgs(src: string, event: string): string {
	const at = src.search(new RegExp(`listen(<[^>]*>)?\\(\\s*${event}\\s*,`));
	expect(at, `+page.svelte must listen(${event}, …)`).toBeGreaterThanOrEqual(0);
	return balanced(src, at);
}

/** 受け口の文字面=引数そのものと、その中から呼ばれるページの関数(1 段)の本体。 */
function handlerText(src: string, args: string): string {
	let text = args;
	for (const m of args.matchAll(/\b([A-Za-z_$][\w$]*)\s*\(/g)) {
		const body = functionBody(src, m[1]);
		if (body) text += `\n${body}`;
	}
	return text;
}

/** `<Name …>` の開始タグ。 */
function openingTags(src: string, name: string): string[] {
	const out: string[] = [];
	const re = new RegExp(`<${name}(?=[\\s/>])`, 'g');
	for (const m of src.matchAll(re)) {
		const start = m.index ?? 0;
		let depth = 0;
		for (let i = start; i < src.length; i++) {
			const c = src[i];
			if (c === '{') depth++;
			else if (c === '}') depth = Math.max(0, depth - 1);
			else if (c === '>' && depth === 0) {
				out.push(src.slice(start, i + 1));
				break;
			}
		}
	}
	return out;
}

/** `<MainArea …>` から `</MainArea>` まで。 */
function mainAreaBlock(src: string): string {
	const start = src.search(/<MainArea[\s/>]/);
	expect(start).toBeGreaterThanOrEqual(0);
	const end = src.indexOf('</MainArea>', start);
	expect(end).toBeGreaterThan(start);
	return src.slice(start, end);
}

function productSources(): Array<{ rel: string; text: string }> {
	const out: Array<{ rel: string; text: string }> = [];
	const walk = (dir: string) => {
		for (const name of readdirSync(dir)) {
			const full = join(dir, name);
			if (statSync(full).isDirectory()) {
				if (name === '__fixtures__') continue;
				walk(full);
			} else if (/\.(ts|svelte)$/.test(name) && !/\.(test|spec)\.ts$/.test(name)) {
				out.push({ rel: full.slice(SRC.length + 1), text: readFileSync(full, 'utf-8') });
			}
		}
	};
	walk(SRC);
	return out;
}

const compact = (s: string) => s.replace(/\s+/g, '');

// ---------------------------------------------------------------------------
// 部品(設計記録 §3.3)
// ---------------------------------------------------------------------------

describe('設計記録 §3.3: グループの木の純関数は src/lib/layout/group-tree.ts', () => {
	test('group-tree.ts があり、tabs.ts からは型だけを import する(循環させない)。store と MainArea がそれを使う', () => {
		expect(exists('lib/layout/group-tree.ts')).toBe(true);
		const src = withoutComments(read('lib/layout/group-tree.ts'));
		for (const m of src.matchAll(/import\s+(type\s+)?\{[^}]*\}\s*from\s*'\.\/tabs'/g)) {
			expect(m[0], 'group-tree.ts imports only types from ./tabs').toMatch(/^import\s+type\s/);
		}
		expect(withoutComments(read('stores/workspace.svelte.ts'))).toMatch(/from '\$lib\/layout\/group-tree'/);
		expect(withoutComments(read('components/layout/MainArea.svelte'))).toMatch(/from '\$lib\/layout\/group-tree'/);
	});
});

// ---------------------------------------------------------------------------
// 契約21(段 3)・AC-92-18 — メニューの受け口
// ---------------------------------------------------------------------------

describe('契約21(段 3): View ▸ Split Right / Down・Window ▸ Focus Group … の受け口', () => {
	test('4 つのイベント名を $lib/layout/tab-menu から import して listen する', () => {
		const src = page();
		const m = src.match(/import\s*\{([^}]*)\}\s*from\s*'\$lib\/layout\/tab-menu'/);
		expect(m).not.toBeNull();
		const names = m![1].split(',').map((s) => s.trim().split(/\s+as\s+/)[0]);
		for (const name of ['MENU_SPLIT_RIGHT_EVENT', 'MENU_SPLIT_DOWN_EVENT', 'MENU_FOCUS_GROUP_EVENT', 'MENU_FOCUS_GROUP_DIRECTION_EVENT']) {
			expect(names, `import ${name}`).toContain(name);
			listenArgs(src, name);
		}
	});

	test("Split Right / Down は workspace.splitGroup('right' / 'down')。Dashboard の間は何もしない", () => {
		const src = page();
		const right = handlerText(src, listenArgs(src, 'MENU_SPLIT_RIGHT_EVENT'));
		expect(compact(right)).toContain("workspace.splitGroup('right')");
		expect(right).toContain('rootPicker.open');
		const down = handlerText(src, listenArgs(src, 'MENU_SPLIT_DOWN_EVENT'));
		expect(compact(down)).toContain("workspace.splitGroup('down')");
		expect(down).toContain('rootPicker.open');
	});

	test('Focus Group N は payload の N で workspace.focusGroupAt、Left / Right / Above / Below は payload の向きで workspace.focusNeighbor', () => {
		const src = page();
		const byNumber = handlerText(src, listenArgs(src, 'MENU_FOCUS_GROUP_EVENT'));
		expect(byNumber).toContain('workspace.focusGroupAt(');
		expect(byNumber).toContain('payload');
		const byDirection = handlerText(src, listenArgs(src, 'MENU_FOCUS_GROUP_DIRECTION_EVENT'));
		expect(byDirection).toContain('workspace.focusNeighbor(');
		expect(byDirection).toContain('payload');
	});
});

// ---------------------------------------------------------------------------
// 契約11 の 5・契約7 の 5 — タブの右クリックと MainArea の受け口
// ---------------------------------------------------------------------------

describe('契約11 の 5・契約7 の 5: タブの右クリックの第3段の項目と MainArea のコールバック', () => {
	test('handleTabMenu に split-right / split-down / move-to-right-group / move-to-below-group / move-to-group: がある', () => {
		const body = functionBody(page(), 'handleTabMenu');
		expect(body).not.toBeNull();
		expect(body).toContain("'split-right'");
		expect(body).toContain("'split-down'");
		expect(body).toContain("'move-to-right-group'");
		expect(body).toContain("'move-to-below-group'");
		expect(body).toContain("'move-to-group:'");
		expect(body).toContain('workspace.splitGroup(');
		expect(body).toContain('workspace.moveTabTo(');
		expect(body).toContain('workspace.moveTabToGroup(');
	});

	test('<MainArea …> に onFocusGroup / onResizeSplit / onEqualizeSplit / area を渡し、store の同名の操作に届く', () => {
		const src = page();
		const [tag] = openingTags(src, 'MainArea');
		expect(tag).toBeDefined();
		// 要件92 第4段で改めた(2026-11-30 由谷承認・契約11 の 5【第4段】): 並べ替えもポインタ追跡の onDrop(→ workspace.dropTab)に乗せたので
		// onReorder は要らない(drop.page-wiring.acceptance.test.ts が onDrop を見る)。
		for (const prop of ['onFocusGroup', 'onResizeSplit', 'onEqualizeSplit', 'area']) expect(tag, prop).toMatch(new RegExp(`\\b${prop}=`));
		const reach = handlerText(src, tag);
		expect(reach).toContain('workspace.focusGroup(');
		expect(reach).toContain('workspace.resizeSplit(');
		expect(reach).toContain('workspace.equalizeSplit(');
		// 要件92 第4段で改めた(2026-11-30 由谷承認): 並べ替えは onDrop → workspace.dropTab( に乗せた(reorderTab は純関数の中で使う)。
		expect(reach).toContain('workspace.dropTab(');
		expect(compact(tag)).toContain('area={workspace.area}');
	});

	test('中央領域の大きさは MainArea が ResizeObserver で測って store(workspace.area)へ', () => {
		const main = withoutComments(read('components/layout/MainArea.svelte'));
		const src = page();
		const measures = main.includes('ResizeObserver') || src.includes('ResizeObserver');
		expect(measures, 'someone observes the main area size').toBe(true);
		const [tag] = openingTags(src, 'MainArea');
		const reach = handlerText(src, tag) + main;
		expect(/workspace\.area\s*=|onArea/.test(reach)).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// 契約15 の 1・2 — 中身の snippet とフォーカスの下線
// ---------------------------------------------------------------------------

describe('契約15 の 1・段階の表「同時に読める」: 全部のグループが表のタブの中身を描く(TabContent)。メニューの宛先はフォーカス中のグループ', () => {
	test('<MainArea> の中は {#snippet content(tab, focused)} と {#snippet kept(…)} で、暗黙の children は使わない', () => {
		const block = mainAreaBlock(page());
		expect(block).toMatch(/\{#snippet content\(/);
		expect(block).toMatch(/\{#snippet kept\(/);
		const outside = block.replace(/\{#snippet[\s\S]*?\{\/snippet\}/g, '');
		expect(outside).not.toContain('viewer-main');
		expect(outside).not.toContain('<GoToBar');
		expect(outside).not.toContain('<Viewer');
	});

	test('content の snippet は focused に関わらず <TabContent {tab} {focused}> を描く(見出しだけの板は無い=オーケストレーター決定 2026-12-03)', () => {
		const block = mainAreaBlock(page());
		const at = block.search(/\{#snippet content\(/);
		const end = block.indexOf('{/snippet}', at);
		const snippet = block.slice(at, end);
		// 要件92 第3段b で改めた(2026-11-30 由谷承認・契約14 の 3): content は 3 つ目の引数 shown を受けてよい
		// (MainArea.keep-mounted.wiring.test.ts)。ここで見るのは tab と focused の 2 つだけ。
		const m = snippet.match(/\{#snippet content\(\s*(\w+)\s*,\s*(\w+)\s*(?:,\s*\w+\s*)?\)/);
		expect(m).not.toBeNull();
		const [, tabName, focusedName] = m!;
		const tags = openingTags(snippet, 'TabContent');
		expect(tags, '<TabContent …> once inside the content snippet').toHaveLength(1);
		expect(compact(tags[0])).toMatch(new RegExp(`\\btab=\\{${tabName}\\}|\\{${tabName}\\}`));
		expect(compact(tags[0])).toMatch(new RegExp(`\\bfocused=\\{${focusedName}\\}|\\{${focusedName}\\}`));
		// TabContent を focused で囲まない(フォーカス中でないグループも描く)
		const before = snippet.slice(0, snippet.indexOf('<TabContent'));
		expect(before).not.toMatch(new RegExp(`\\{#if\\s+${focusedName}\\b`));
		expect(snippet).not.toContain('group-placeholder');
		expect(page()).not.toContain('group-placeholder');
	});

	test('設計記録 §2: ビューアを選ぶ {#if} の連なりは TabContent.svelte へ移る(+page.svelte に <Viewer は無い)', () => {
		expect(exists('components/layout/TabContent.svelte'), 'src/components/layout/TabContent.svelte').toBe(true);
		const content = withoutComments(read('components/layout/TabContent.svelte'));
		expect(content).toMatch(/import Viewer from '\.\.\/Viewer\.svelte'/);
		const viewers = openingTags(content, 'Viewer');
		expect(viewers.length).toBeGreaterThanOrEqual(1);
		for (const tag of viewers) {
			expect(tag, 'Viewer draws the pane\'s own document, not the window\'s').not.toContain('windowState.currentDocument');
			expect(tag).toMatch(/\bdocument=/);
			expect(tag).toMatch(/\bfocused\b/);
		}
		expect(content).toMatch(/\bfocused\b/);
		expect(content).toMatch(/workspace\.documentOf\(/);
		expect(openingTags(page(), 'Viewer')).toHaveLength(0);
		expect(page()).toMatch(/import TabContent from '\.\.\/components\/layout\/TabContent\.svelte'/);
	});

	test('MainArea.svelte は children を受けず content を受ける。TabStrip に focused を渡す', () => {
		const main = withoutComments(read('components/layout/MainArea.svelte'));
		expect(main).not.toMatch(/\bchildren\b/);
		expect(main).toMatch(/\bcontent\b/);
		const tags = openingTags(main, 'TabStrip');
		expect(tags.length).toBeGreaterThanOrEqual(1);
		for (const tag of tags) expect(tag).toMatch(/\bfocused\b/);
		const strip = withoutComments(read('components/layout/TabStrip.svelte'));
		expect(strip).toMatch(/focused/);
		// 要件92 第4段で改めた(2026-11-30 由谷承認・(p) 確定): HTML5 の draggable / onReorder ではなく、ポインタ追跡(onpointerdown → dragSession)。
		expect(strip).not.toMatch(/draggable="true"/);
		expect(strip).toMatch(/\bonpointerdown\b/);
	});

	test('契約15 の 3: StatusBar は窓の今の文書(=フォーカス中のグループの表のタブ)を出す', () => {
		const bar = withoutComments(read('components/StatusBar.svelte'));
		expect(bar).toContain('windowState.currentDocument');
		expect(bar).not.toMatch(/workspace\.state\.groups/);
	});

	test('Viewer.svelte は prop focused を持ち、menu_find の購読で見る(フォーカス中の pane だけが受ける)', () => {
		const viewer = withoutComments(read('components/Viewer.svelte'));
		expect(viewer).toMatch(/\bfocused\b/);
		const at = viewer.indexOf('listen(MENU_FIND_EVENT');
		expect(at).toBeGreaterThanOrEqual(0);
		expect(viewer.slice(at, at + 400)).toMatch(/\bfocused\b/);
	});
});

// ---------------------------------------------------------------------------
// (ab) Explorer の選択
// ---------------------------------------------------------------------------

describe('(ab) 確定: Explorer の選択はフォーカス中のグループの今のタブに合う', () => {
	test('Explorer には selectedUri={windowState.selectedUri} を渡したまま。store のフォーカスの移動は selectedTreeUri を外す', () => {
		const src = page();
		const [tag] = openingTags(src, 'Explorer');
		expect(compact(tag)).toContain('selectedUri={windowState.selectedUri}');
		const store = withoutComments(read('stores/workspace.svelte.ts'));
		expect(store).toMatch(/focusGroup\s*\(/);
		expect(store).toContain('selectedTreeUri = null');
	});
});

// ---------------------------------------------------------------------------
// (aa) root の切り替えの経路を揃える
// ---------------------------------------------------------------------------

describe('(aa) 確定: Open Folder…・File ▸ Open…・CLI・Dashboard の Open… でも、タブと未保存の編集を持ち越して root だけ切り替える', () => {
	test('pickFolderAndSetRoot / registerMenuOpenListeners / runMenuOpen / registerRootSwitchRequestListener に confirmDiscardEdits を渡さない', () => {
		const src = page();
		for (const name of ['pickFolderAndSetRoot', 'registerMenuOpenListeners', 'runMenuOpen', 'registerRootSwitchRequestListener']) {
			const calls = callsOf(src, name);
			expect(calls.length, `${name}( is called in +page.svelte`).toBeGreaterThanOrEqual(1);
			for (const call of calls) {
				expect(call, `${name}(…) must not pass confirmDiscardEdits`).not.toContain('confirmDiscardEdits');
				expect(compact(call)).not.toMatch(/confirmDiscard:|canProceed:/);
			}
		}
	});

	test("File ▸ Open… と Dashboard の Open… で開いた文書は workspace.openDocument(…, 'replace') に渡す(windowState.setDocument は呼ばない)", () => {
		const src = page();
		const menuOpen = callsOf(src, 'registerMenuOpenListeners');
		const dashboardOpen = functionBody(src, 'openFileFromDashboard');
		expect(dashboardOpen).not.toBeNull();
		for (const text of [...menuOpen, dashboardOpen!]) {
			expect(text).toContain('workspace.openDocument(');
			expect(compact(text)).toContain("'replace'");
			expect(text).not.toContain('windowState.setDocument(');
		}
	});

	test('windowState.applyRoot は編集を畳まない(resetEditState / fileEditor.reset を呼ばない)。keepEdits の選択肢は製品のソースから消える', () => {
		const store = withoutComments(read('stores/window-state.svelte.ts'));
		const at = store.indexOf('applyRoot(');
		expect(at).toBeGreaterThanOrEqual(0);
		const body = balanced(store, store.indexOf('{', store.indexOf(')', at)), '{', '}');
		expect(body).not.toContain('resetEditState(');
		expect(body).not.toContain('fileEditor.reset(');
		expect(body).not.toContain('clearDocument(');
		expect(body).toContain('selectedTreeUri = null');
		for (const { rel, text } of productSources()) {
			expect(withoutComments(text), `${rel} must not mention keepEdits`).not.toContain('keepEdits');
		}
	});

	test("不変: listen('root_changed') は windowState.applyRoot を呼ぶだけ(確認を挟まない)", () => {
		const src = page();
		const listens = callsOf(src, 'listen').filter((c) => /^\(\s*['"]root_changed['"]/.test(c));
		expect(listens).toHaveLength(1);
		expect(listens[0]).toContain('windowState.applyRoot(');
		expect(listens[0]).not.toContain('confirmDiscardEdits');
	});
});
