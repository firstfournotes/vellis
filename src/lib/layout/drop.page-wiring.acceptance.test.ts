/**
 * 要件92 第4段の受け入れテスト(docs/requirements/req-92.md 第4段・契約4 の 3・契約11 の 5【第4段】・契約21・起案時判断 (ag)(ah)(ak)(al)・(p))—
 * **ページの配線と不変の走査**(unit プロジェクト・ソースを読む。group-tree.page-wiring.acceptance.test.ts の家風)。
 *
 * 判定するもの:
 * 1. `+page.svelte` の `<MainArea …>` に `onDrop=` と `onToggleMaximize=` を渡し、届く先が `workspace.dropTab(` / `workspace.dropDocument(` /
 *    `workspace.toggleMaximize(`。tree の payload がターミナルの面に落ちたら `terminalTargetOf(` で見て `terminalViews[…].insertDroppedPaths(`
 *    に `treeDropPaths(` のパスを渡す((ak))。dir は文書として開かない(`entryKind` を見る)
 * 2. `handleTabMenu` に `case 'maximize-group'` → `workspace.toggleMaximize(`。`MENU_MAXIMIZE_GROUP_EVENT` を listen して同じ
 *    (Dashboard の間= `rootPicker.open` は何もしない。Split と同じ守り)
 * 3. (p) ポインタ追跡: TabStrip.svelte に HTML5 の `ondragstart` / `ondragover` / `ondrop` / `draggable="true"` が無く、`onpointerdown` がある。
 *    MainArea / Sidebar / Explorer(か ExplorerItem)が `dragSession` を使う
 * 4. (al) 印の色: MainArea.svelte と Sidebar.svelte の `<style>` に `.drop-indicator` の規則があり `--color-accent` を使う。
 *    面(overlay)は半透明(`--color-accent-soft` か `color-mix(` か `opacity`)
 * 5. 不変: `installFileDropGuard(window)` はページに残る・`src/lib/file-drop-guard.ts` は 2026-12-03 のまま(SHA-256)・
 *    lib.rs の `drag_drop_enabled = false` は残る(詳しい走査は acceptance_req74_drag_drop.rs)・依存は増えない(AC-56-11 が見る)
 *
 * ## 判断の記録(test-writer 2026-12-04・推奨で進めた)
 * - 走査は「関数名が現れる」までにとどめる(配線の形の自由は implementer に。結果の判定は wiring テスト側)
 *
 * ## 実装前の見立て(赤の理由)
 * - ページに onDrop / onToggleMaximize / dropTab / toggleMaximize が無い・TabStrip が HTML5 DnD・drop-indicator の規則が無い → 1〜4 が赤。
 *   5 は今も緑(退行の守り)
 */
import { describe, expect, test } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SRC = resolve(__dirname, '../..');
const REPO = resolve(SRC, '..');
const read = (rel: string) => readFileSync(resolve(SRC, rel), 'utf-8');
const exists = (rel: string) => existsSync(resolve(SRC, rel));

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
/** 属性 `name={…}` の中身(式)。インラインの式なら中身、関数名なら `page` のその関数の本文。 */
function handlerOf(page: string, tag: string, prop: string): string {
	const m = tag.match(new RegExp(`\\b${prop}=\\{`));
	if (!m || m.index === undefined) throw new Error(`${prop} is not on the tag: ${tag}`);
	const expr = balanced(tag, m.index + prop.length + 1, '{', '}').slice(1, -1).trim();
	const named = expr.match(/^(?:void\s+)?([A-Za-z_$][\w$]*)$/);
	if (named) return (functionBody(page, named[1]) ?? '') + expr;
	const calls = [...expr.matchAll(/\b([A-Za-z_$][\w$]*)\s*\(/g)].map((c) => c[1]);
	return expr + calls.map((name) => functionBody(page, name) ?? '').join('\n');
}
const styleOf = (svelte: string) => {
	const at = svelte.indexOf('<style');
	return at < 0 ? '' : svelte.slice(at);
};
const page = () => withoutComments(read('routes/+page.svelte'));

// ---------------------------------------------------------------------------
// 1. MainArea への配線
// ---------------------------------------------------------------------------

describe('ページ: <MainArea> に onDrop / onToggleMaximize を渡し、store の dropTab / dropDocument / toggleMaximize に届く', () => {
	test('onDrop= と onToggleMaximize= がタグにある', () => {
		const [tag] = openingTags(page(), 'MainArea');
		expect(tag).toBeDefined();
		expect(tag).toMatch(/\bonDrop=/);
		expect(tag).toMatch(/\bonToggleMaximize=/);
	});
	test('onDrop の届く先: tab → workspace.dropTab(・tree → workspace.dropDocument((dir は開かない)・ターミナルの面 → insertDroppedPaths(treeDropPaths)', () => {
		const src = page();
		const [tag] = openingTags(src, 'MainArea');
		const reach = handlerOf(src, tag, 'onDrop');
		expect(reach).toContain('workspace.dropTab(');
		expect(reach).toContain('workspace.dropDocument(');
		expect(reach).toContain('terminalTargetOf(');
		expect(reach).toContain('.insertDroppedPaths(');
		expect(reach).toContain('treeDropPaths(');
		expect(reach).toMatch(/entryKind/);
		expect(src).toMatch(/import\s*(?:type\s*)?\{[^}]*\btreeDropPaths\b[^}]*\}\s*from\s*'\$lib\/layout\/drop'/);
	});
	test('onToggleMaximize の届く先: workspace.toggleMaximize(', () => {
		const src = page();
		const [tag] = openingTags(src, 'MainArea');
		expect(handlerOf(src, tag, 'onToggleMaximize')).toContain('workspace.toggleMaximize(');
	});
	test('store: workspace.svelte.ts に dropTab / dropDocument / toggleMaximize があり、純関数(drop.ts・group-tree.ts)を呼ぶ', () => {
		const store = withoutComments(read('stores/workspace.svelte.ts'));
		expect(store).toMatch(/\bdropTab\s*\(/);
		expect(store).toMatch(/\bdropDocument\s*\(/);
		expect(store).toMatch(/\btoggleMaximize\s*\(/);
		expect(store).toMatch(/from '\$lib\/layout\/drop'/);
	});
});

// ---------------------------------------------------------------------------
// 2. (ag) メニューと鍵の入口
// ---------------------------------------------------------------------------

describe('(ag) handleTabMenu の maximize-group と、View ▸ Maximize Group(MENU_MAXIMIZE_GROUP_EVENT)の listen', () => {
	test("handleTabMenu に case 'maximize-group' があり workspace.toggleMaximize( を呼ぶ", () => {
		const body = functionBody(page(), 'handleTabMenu');
		expect(body).not.toBeNull();
		expect(body!).toContain("case 'maximize-group'");
		expect(body!).toContain('workspace.toggleMaximize(');
	});
	test('MENU_MAXIMIZE_GROUP_EVENT を import して listen し、rootPicker.open の間は何もしない', () => {
		const src = page();
		expect(src).toMatch(/\bMENU_MAXIMIZE_GROUP_EVENT\b/);
		const at = src.indexOf('listen(MENU_MAXIMIZE_GROUP_EVENT');
		expect(at, 'listen(MENU_MAXIMIZE_GROUP_EVENT, …)').toBeGreaterThan(0);
		const call = balanced(src, at + 'listen'.length);
		expect(call).toContain('workspace.toggleMaximize(');
		expect(call).toContain('rootPicker.open');
	});
	test('tab-menu.ts は MENU_MAXIMIZE_GROUP_EVENT を export する(Rust と同じ綴り)', () => {
		const menu = withoutComments(read('lib/layout/tab-menu.ts'));
		expect(menu).toMatch(/export const MENU_MAXIMIZE_GROUP_EVENT = 'menu_maximize_group'/);
		expect(menu).toContain("'maximize-group'");
	});
	test('tab-state.ts の TabState に maximize_group: boolean', () => {
		const state = withoutComments(read('lib/layout/tab-state.ts')).replace(/\s+/g, '');
		expect(state).toContain('maximize_group:boolean');
	});
});

// ---------------------------------------------------------------------------
// 3. (p) ポインタ追跡
// ---------------------------------------------------------------------------

describe('(p) ドラッグはアプリの中のポインタ追跡(HTML5 DnD を使わない)', () => {
	test('TabStrip.svelte: ondragstart / ondragover / ondrop / draggable="true" が無く、onpointerdown がある', () => {
		const strip = withoutComments(read('components/layout/TabStrip.svelte'));
		expect(strip).not.toMatch(/\bondragstart\b/);
		expect(strip).not.toMatch(/\bondragover\b/);
		expect(strip).not.toMatch(/\bondrop\b/);
		expect(strip).not.toMatch(/\bondragend\b/);
		expect(strip).not.toMatch(/draggable="true"/);
		expect(strip).toMatch(/\bonpointerdown\b/);
	});
	test('dragSession(src/stores/drag.svelte.ts)があり、MainArea・Sidebar・Explorer / ExplorerItem が使う', () => {
		expect(exists('stores/drag.svelte.ts')).toBe(true);
		const drag = withoutComments(read('stores/drag.svelte.ts'));
		expect(drag).toMatch(/export const dragSession\b/);
		expect(drag).toMatch(/export type DragPayload\b/);
		for (const rel of ['components/layout/MainArea.svelte', 'components/layout/Sidebar.svelte']) {
			expect(withoutComments(read(rel)), rel).toMatch(/\bdragSession\b/);
		}
		const explorer = withoutComments(read('components/Explorer.svelte')) + withoutComments(read('components/ExplorerItem.svelte'));
		expect(explorer).toMatch(/\bdragSession\b/);
	});
	test('純関数の置き場: src/lib/layout/drop-target.ts と drop.ts があり、Svelte / store を import しない', () => {
		for (const rel of ['lib/layout/drop-target.ts', 'lib/layout/drop.ts']) {
			expect(exists(rel), rel).toBe(true);
			const src = withoutComments(read(rel));
			expect(src, rel).not.toMatch(/from 'svelte/);
			expect(src, rel).not.toMatch(/stores\//);
			expect(src, rel).not.toMatch(/\bdocument\.|\bwindow\./);
		}
	});
});

// ---------------------------------------------------------------------------
// 4. (al) 印の色
// ---------------------------------------------------------------------------

describe('(al) 印: .drop-indicator はアクセント色・面は半透明(トークン。色の直書きは AC-56-3 が止める)', () => {
	test('MainArea.svelte の <style> に .drop-indicator があり --color-accent を使い、overlay は半透明', () => {
		const style = styleOf(withoutComments(read('components/layout/MainArea.svelte')));
		expect(style).toMatch(/\.drop-indicator\b/);
		const block = style.slice(style.indexOf('.drop-indicator'));
		expect(block).toMatch(/--color-accent\b/);
		expect(block).toMatch(/--color-accent-soft\b|color-mix\(|\bopacity\s*:/);
	});
	test('Sidebar.svelte の <style> に .drop-indicator があり --color-accent を使う', () => {
		const style = styleOf(withoutComments(read('components/layout/Sidebar.svelte')));
		expect(style).toMatch(/\.drop-indicator\b/);
		expect(style.slice(style.indexOf('.drop-indicator'))).toMatch(/--color-accent\b/);
	});
});

// ---------------------------------------------------------------------------
// 5. 不変
// ---------------------------------------------------------------------------

describe('不変: file-drop-guard・drag_drop_enabled・ページの guard はそのまま', () => {
	test('+page.svelte は installFileDropGuard(window) を呼ぶ', () => {
		expect(page()).toContain('installFileDropGuard(window)');
	});
	test('src/lib/file-drop-guard.ts は 2026-12-03 のまま(SHA-256。terminal-drop.acceptance.test.ts と同じ値)', () => {
		const sha = createHash('sha256').update(readFileSync(resolve(SRC, 'lib/file-drop-guard.ts'))).digest('hex');
		expect(sha).toBe('8fd2c11674969805d9f882f6c094fe55346ef358b4a8aa9571f80c5522b20330');
	});
	test('src-tauri/src/lib.rs に `.drag_drop_enabled = false` が残る', () => {
		const lib = readFileSync(resolve(REPO, 'src-tauri/src/lib.rs'), 'utf-8');
		expect(lib).toMatch(/\.drag_drop_enabled\s*=\s*false/);
	});
	test('新しい部品(drop-target.ts / drop.ts / drag.svelte.ts)は外の依存を import しない(AC-56-11 の集合を増やさない)', () => {
		for (const rel of ['lib/layout/drop-target.ts', 'lib/layout/drop.ts', 'stores/drag.svelte.ts']) {
			if (!exists(rel)) continue;
			const imports = [...withoutComments(read(rel)).matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
			for (const spec of imports) {
				expect(spec.startsWith('.') || spec.startsWith('$lib') || spec === 'svelte' || spec.startsWith('svelte/'), `${rel} imports ${spec}`).toBe(true);
			}
		}
	});
});
