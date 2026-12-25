/**
 * 要件92 追補a の受け入れテスト(docs/requirements/req-92.md「追補a タイトルバーの帯とサイドバーの切り替え」)—
 * `+page.svelte` と `StatusBar.svelte` の組み立て(ソース走査・unit プロジェクト。契約3・4・5・7・8・9)
 *
 * 帯(TitleBar)はページが窓の一番上に置く(信号機ボタンは左上 (8,8) に残るので、更新のお知らせ UpdateBanner より上)。
 * Dashboard の間も出す(契約7)ので `{#if rootPicker.open}` の外。切り替えの動きは View ▸ Show Left / Right Sidebar と同じ純関数
 * `toggleSideCollapsed`(契約4)。StatusBar の左右のボタンは外す(契約5)。タブのリストは MainArea の中のまま(契約9)。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-01)
 * - import: `TitleBar` = `'../components/layout/TitleBar.svelte'`・`windowTitleFor` = `'$lib/layout/title-bar'`
 * - `<TitleBar …>` はちょうど 1 つ。`<div class="app"` の中で `{#if updateBanner}`(UpdateBanner)と `<div class="app-body"` より前・
 *   `{#if rootPicker.open}` の外(前)。props:
 *   `title={windowTitleFor(…)}`(root から=`windowState.root` を渡す)・`fullscreen={…}`・`showSidebarToggles={…rootPicker.open…}`
 *   (Dashboard の間は false)・`leftSidebarShown=` / `rightSidebarShown=`・
 *   `onToggleLeftSidebar={() => applySideLayout(toggleSideCollapsed(sideLayout, 'left'))}`・同 `'right'`
 *   (メニューの `applySideLayoutMenuEvent` と同じ純関数=契約4)
 * - フルスクリーンの検知(契約8): `getCurrentWindow().isFullscreen()` で今の値を読み、`onResized(` で出入りを追う(窓の大きさが
 *   変わるたびに読み直す。`core:window:default` に `allow-is-fullscreen` があるので capability は不変)
 * - `<StatusBar …>` に `onToggleLeftSidebar=` / `onToggleRightSidebar=` / `leftSidebarShown=` / `rightSidebarShown=` を渡さない(契約5)
 * - `StatusBar.svelte` から左右の切り替えボタンを外す: `status-sidebar-toggle`・`status-toggle-left`・`status-toggle-right`・
 *   `Toggle Left Sidebar`・`Toggle Right Sidebar`・`onToggleLeftSidebar`・`onToggleRightSidebar` が無い。root・ファイル名・版はそのまま
 * - `<MainArea` はちょうど 1 つで `.app-body` の中のまま(タブのリストは MainArea が描く=契約9。TitleBar に `tabs=` のような
 *   タブの prop は渡さない)
 * - `+page.svelte` に `data-tauri-drag-region` は書かない(帯の部品の持ち場。ページの他の面がドラッグで動かないように)
 *
 * ## 判断の記録(test-writer 2026-12-01)
 * - 帯の置き場は `.app` の最初の子(UpdateBanner の上)。Overlay では信号機ボタンが y=8〜24 に重なるので、帯より上に別の行を
 *   置けない。UpdateBanner は帯の下の 1 行になる(要件14「本体の上に 1 行」の「本体」= 帯の下と読み替える)
 * - フルスクリーンの検知は `onResized`(窓の大きさの変化)で `isFullscreen()` を読み直す形。Tauri 2 には fullscreen 専用の
 *   イベントが無い。`core:window:default` の `allow-is-fullscreen` で足りるので capability は増やさない
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const PAGE_PATH = resolve(__dirname, '../../routes/+page.svelte');
const STATUS_BAR_PATH = resolve(__dirname, '../../components/StatusBar.svelte');
const page = () => readFileSync(PAGE_PATH, 'utf-8');
const statusBar = () => readFileSync(STATUS_BAR_PATH, 'utf-8');

/** コメント(`//`・`/* … *\/`・`<!-- … -->`)を落とす。URL の `://` は残す。 */
function withoutComments(src: string): string {
	return src
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/(^|[^:'"`])\/\/[^\n]*/gm, '$1');
}

/**
 * `<Name …>` の開始タグを全部(`<NameX` は除く)。属性の `{…}` の中の `>` でタグを切らないよう波括弧の深さを数える。
 */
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

/** 開始タグの `name={…}` / `name="…"` の値(無ければ null)。 */
function attrValue(tag: string, name: string): string | null {
	const m = tag.match(new RegExp(`(?:^|\\s)${name}=(\\{|")`));
	if (!m || m.index === undefined) return null;
	const start = m.index + m[0].length;
	if (m[1] === '"') {
		const end = tag.indexOf('"', start);
		return tag.slice(start, end);
	}
	let depth = 1;
	for (let i = start; i < tag.length; i++) {
		if (tag[i] === '{') depth++;
		else if (tag[i] === '}') {
			depth--;
			if (depth === 0) return tag.slice(start, i);
		}
	}
	return null;
}

describe('契約3・4・7・8: +page.svelte は帯(TitleBar)を窓の一番上に置き、切り替えはメニューと同じ純関数', () => {
	test('TitleBar と windowTitleFor を import する', () => {
		const src = page();
		expect(src).toMatch(/import\s+TitleBar\s+from\s+'\.\.\/components\/layout\/TitleBar\.svelte'/);
		expect(src).toMatch(/import\s*\{[^}]*\bwindowTitleFor\b[^}]*\}\s*from\s*'\$lib\/layout\/title-bar'/);
	});

	test('<TitleBar …> はちょうど 1 つ・.app の中で UpdateBanner と .app-body より前・{#if rootPicker.open} の外(契約7: Dashboard の間も出す)', () => {
		const src = withoutComments(page());
		const tags = openingTags(src, 'TitleBar');
		expect(tags).toHaveLength(1);
		const at = src.indexOf(tags[0]);
		const appOpen = src.search(/<div\s+class="app"/);
		const banner = src.indexOf('{#if updateBanner}');
		const appBody = src.search(/<div\s+class="app-body"/);
		const dashboardBranch = src.indexOf('{#if rootPicker.open}');
		expect(appOpen).toBeGreaterThanOrEqual(0);
		expect(banner).toBeGreaterThanOrEqual(0);
		expect(appBody).toBeGreaterThanOrEqual(0);
		expect(dashboardBranch).toBeGreaterThanOrEqual(0);
		expect(at).toBeGreaterThan(appOpen);
		expect(at).toBeLessThan(banner);
		expect(at).toBeLessThan(appBody);
		expect(at).toBeLessThan(dashboardBranch);
	});

	test('title= は windowTitleFor(…windowState.root…)(契約3: 窓のタイトルと同じ文字)', () => {
		const tag = openingTags(withoutComments(page()), 'TitleBar')[0];
		const title = attrValue(tag, 'title');
		expect(title).not.toBeNull();
		expect(title).toMatch(/\bwindowTitleFor\(/);
		expect(title).toMatch(/\bwindowState\.root\b/);
	});

	// 要件127 で改めた(2026-12-21・期待を変えない整理): Dashboard の間に隠すのは Sidebar の切り替えのボタンだけ(Agents のボタンは残る=req-127.md 契約1 の 3)。
	// テストの名前だけを直した(判定は前と同じ)。
	test('showSidebarToggles= は rootPicker.open を見る(契約7: Dashboard の間は Sidebar の切り替えのボタンを出さない)', () => {
		const tag = openingTags(withoutComments(page()), 'TitleBar')[0];
		const value = attrValue(tag, 'showSidebarToggles');
		expect(value).not.toBeNull();
		expect(value).toMatch(/\brootPicker\.open\b/);
	});

	test('leftSidebarShown= / rightSidebarShown= を渡し、onToggle*Sidebar= は applySideLayout(toggleSideCollapsed(sideLayout, side))(契約4: メニューと同じ純関数)', () => {
		const tag = openingTags(withoutComments(page()), 'TitleBar')[0];
		expect(tag).toMatch(/(^|\s)leftSidebarShown=/);
		expect(tag).toMatch(/(^|\s)rightSidebarShown=/);
		const left = attrValue(tag, 'onToggleLeftSidebar');
		const right = attrValue(tag, 'onToggleRightSidebar');
		expect(left).not.toBeNull();
		expect(right).not.toBeNull();
		expect(left).toMatch(/\bapplySideLayout\(\s*toggleSideCollapsed\(\s*sideLayout\s*,\s*'left'\s*\)\s*\)/);
		expect(right).toMatch(/\bapplySideLayout\(\s*toggleSideCollapsed\(\s*sideLayout\s*,\s*'right'\s*\)\s*\)/);
	});

	test('fullscreen= を渡し、isFullscreen() で読み onResized( で追う(契約8。capability は core:window:default の範囲)', () => {
		const src = withoutComments(page());
		const tag = openingTags(src, 'TitleBar')[0];
		expect(tag).toMatch(/(^|\s)fullscreen=/);
		expect(src).toMatch(/\.isFullscreen\(\)/);
		expect(src).toMatch(/\.onResized\(/);
	});

	test('+page.svelte 自身は data-tauri-drag-region を書かない(帯の部品の持ち場)', () => {
		expect(withoutComments(page())).not.toMatch(/data-tauri-drag-region/);
	});
});

describe('契約5: StatusBar の左右の切り替えボタンは外す(切り替えはタイトルバーの 1 か所)', () => {
	test('<StatusBar …> に onToggleLeftSidebar / onToggleRightSidebar / leftSidebarShown / rightSidebarShown を渡さない', () => {
		const tags = openingTags(withoutComments(page()), 'StatusBar');
		expect(tags).toHaveLength(1);
		for (const prop of ['onToggleLeftSidebar', 'onToggleRightSidebar', 'leftSidebarShown', 'rightSidebarShown']) {
			expect(tags[0], `StatusBar must not receive ${prop}`).not.toMatch(new RegExp(`(^|\\s)${prop}=`));
		}
	});

	test('StatusBar.svelte に切り替えボタンの掴み手・文言・props が無い', () => {
		const src = withoutComments(statusBar());
		for (const needle of [
			'status-sidebar-toggle',
			'status-toggle-left',
			'status-toggle-right',
			'Toggle Left Sidebar',
			'Toggle Right Sidebar',
			'onToggleLeftSidebar',
			'onToggleRightSidebar',
			'leftSidebarShown',
			'rightSidebarShown'
		]) {
			expect(src, `StatusBar.svelte must not contain ${needle}`).not.toContain(needle);
		}
		expect(src).not.toMatch(/<button\b/);
	});

	test('StatusBar.svelte の root・ファイル名・版の表示は残る', () => {
		const src = withoutComments(statusBar());
		expect(src).toMatch(/class="status-root"/);
		expect(src).toMatch(/class="status-file"/);
		expect(src).toMatch(/class="status-version"/);
		expect(src).toMatch(/<footer\s+class="status-bar"/);
	});
});

describe('契約9: タブのリストは Main Area の上のまま(帯には入れない)', () => {
	test('<MainArea …> はちょうど 1 つで .app-body の中・TitleBar にタブの prop(tabs= / ws=)を渡さない', () => {
		const src = withoutComments(page());
		const main = openingTags(src, 'MainArea');
		expect(main).toHaveLength(1);
		const appBody = src.search(/<div\s+class="app-body"/);
		expect(src.indexOf(main[0])).toBeGreaterThan(appBody);
		expect(main[0]).toMatch(/(^|\s)ws=/);
		const titleBar = openingTags(src, 'TitleBar')[0];
		expect(titleBar).not.toMatch(/(^|\s)(tabs|ws|activeId|onActivate)=/);
	});
});
