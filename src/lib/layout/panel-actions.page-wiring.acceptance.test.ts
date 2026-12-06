/**
 * 要件92 #889 の受け入れテスト(docs/requirements/req-92.md「#889・#890 の作りの確定(2026-12-06 由谷)」(an)〜(aq))—
 * `+page.svelte` のパネルの見出しの右端の操作(`Sidebar` の `actions` snippet)と、部品の中の罫線(ソース走査・unit プロジェクト)
 *
 * 「パネルの見出しが 2 段・罫線が 2 px に見える」の直し。部品の中の見出し行(Explorer の `Explorer ⌕ ↑`・Find in Folder の
 * `Find in Folder Close`・Marks の `Marks ! Generate Inbox ×`)を外し、ボタンだけをパネルの見出し(EXPLORER / SEARCH / MARKS)の
 * 右端へ移す(RECENT FILES の Clear と同じ所)。部品の中の罫線(`.explorer { border-right }`・`.mark-list { border-left }`)を消し、
 * Sidebar の罫線 1 本だけにする。部品の側(見出し行が無いこと・export した関数の動き)は
 * `Explorer.issue889-header.wiring` / `FindInFolder.issue889-header.wiring` / `MarkList.issue889-header.wiring`。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-06)
 * - `+page.svelte` の `actions` snippet(`<Sidebar … actions={NAME}>` の NAME。今は `sidePanelActions`)に、パネルごとの枝を足す。
 *   枝は `id === '<panel id>'` の `{#if}` / `{:else if}`(他の id の枝と入れ子にしない)。RECENT FILES の Clear は今のまま
 * - **(an) `'explorer'` の枝**= `<button>` が 2 つ、この順: ⌕ `title="Find in Folder" aria-label="Find in Folder"`(中身は
 *   `<Icon name="search" size={20以上} />` だけ・文字なし)→ ↑ `title="Go to Parent Folder" aria-label="Go to Parent Folder"`
 *   (中身は `<Icon name="arrow-u" … />` だけ)。⌕ の `onclick` は `MENU_FIND_IN_FOLDER_EVENT` の listen が呼ぶのと同じ関数
 *   (`handleMenuFindInFolder`)を呼ぶ。↑ の `onclick` は Explorer が export する `goUp()`(`bind:this` の `explorer?.goUp()`)を呼び、
 *   `disabled={…}` は親フォルダが無いとき(`parentUri(windowState.root)` が null=今の Explorer の `!parent` と同じ条件。
 *   `parentUri` は `$lib/uri` から import)。2 つとも `type="button"` で、ページの `<style>` に規則のある class を持つ
 *   (`.panel-clear` のような文字ボタンの規則でなく、アイコンのボタンの規則を 1 つ足す。名前は任意)
 * - **(ao) `'find-in-folder'` の枝**= `<button type="button" data-testid="find-in-folder-close">Close</button>`。`onclick` は
 *   SEARCH パネルを隠す(`applySideLayout(hidePanel(sideLayout, 'find-in-folder'))`=今の `<FindInFolder onClose>` と同じ式)。
 *   文言 `Close` は AC-55-14 のまま
 * - **(ap) `'marks'` の枝**= この順: drift の印(`{#if marksStore.recentDrift.length > 0}` の中の `<button class="drift-badge" …>`。
 *   中身は `! {marksStore.recentDrift.length}`・`title` は今の英語の文・`onclick` は `marksStore.acknowledgeDrift()`)→
 *   `<button … disabled={marksStore.all.length === 0} onclick={…generateInbox…}>Generate Inbox</button>`(MarkList が export する
 *   `generateInbox()` を `bind:this` で呼ぶ)→ `<button … aria-label="Close" onclick={…hidePanel(…, 'marks')…}><Icon name="x" …/></button>`。
 *   `legacy.ai` の門は snippet の中身(`<MarkList`)と同じでよい(枝全体を `{#if legacy.ai}` で包んでもよい)
 * - **(aq) 罫線**= `Explorer.svelte` の `.explorer` の規則から `border-right` を外す・`MarkList.svelte` の `.mark-list` の規則から
 *   `border-left` を外す(`border` / `border-inline*` で引き直さない)。`Sidebar.svelte` の `.sidebar[data-side='left'] { border-right }` と
 *   `.sidebar[data-side='right'] { border-left }` は今のまま
 * - 文言・`aria-label`・`title` は英語(要件#51)
 *
 * ## 判断の記録(test-writer 2026-12-06)
 * - ↑ と Generate Inbox の実行列は部品に残して **export**(`goUp` / `generateInbox`)し、ページが `bind:this` で呼ぶ(#888 の
 *   `openInNewTab` / `reloadFolder` と同じ形)。理由: 失敗の知らせ(要件#71 契約3・追補a(2))と `windowState.applyRoot` /
 *   `marksStore.refresh` の列を部品のテストで今までどおり判定できる。代案=ページに移す(ページはマウントできず、動きの判定が
 *   ソース走査だけになる)。畳んだパネルでは中身が無く(`bind:this` が undefined)ボタンが効かないが、RECENT FILES の Clear も同じ
 *   (`recentFilesSection?.clear()`)なので揃える
 * - (ap) の「Generate Inbox **など**のボタン」は Close も含むと読む(SEARCH の Close と同じく見出しへ)。MarkList の中の
 *   `<header>` は丸ごと無くなる
 * - `onClose`(FindInFolder / MarkList)と `onFindInFolder`(Explorer)の prop は残してよい(省略可にしてよい)。既存テストが
 *   渡しているので、消すと `pnpm check` の型で落ちる。使わなくなった prop の整理は要件側で別に決める
 * - SEARCH の Close の `title`("Back to the Explorer")は判定しない(SEARCH は Explorer と入れ替わらないので文は見直してよい)
 *
 * 実装前は赤(explorer / find-in-folder / marks の枝が無い・`parentUri` の import が無い・`.explorer` に `border-right`・
 * `.mark-list` に `border-left` がある)。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import {
	CJK,
	EXPLORER_PATH,
	MARK_LIST_PATH,
	PAGE_PATH,
	SIDEBAR_PATH,
	actionsBranch,
	actionsSnippet,
	buttonsIn,
	pageSource,
	ruleBodiesFor,
	styleOf,
	visibleBorderDeclarations,
	withoutComments,
	type ScannedButton
} from './panel-actions-scan.testkit';

const FIND_LABEL = 'Find in Folder';
const UP_LABEL = 'Go to Parent Folder';
/** 追補c-3(AC-55-32): ⌕ の虫眼鏡は 20px 角以上。 */
const MIN_SEARCH_ICON = 20;

/** `MENU_FIND_IN_FOLDER_EVENT` の listen が呼ぶ関数名(`Explorer.header.wiring` と同じ読み方)。 */
function menuFindInFolderHandler(src: string): string {
	const m = /listen\(\s*MENU_FIND_IN_FOLDER_EVENT\s*,\s*\(\)\s*=>\s*\{?\s*(?:void\s+)?(\w+)\(/.exec(src);
	expect(m, 'listen(MENU_FIND_IN_FOLDER_EVENT, () => <fn>()) exists').toBeTruthy();
	return (m as RegExpExecArray)[1]!;
}

function byLabel(buttons: ScannedButton[], label: string): ScannedButton {
	const found = buttons.find((b) => b.attr('aria-label') === label);
	expect(found, `a <button aria-label="${label}"> in the branch`).toBeTruthy();
	return found as ScannedButton;
}

/** `<Icon name="…" size={n} />` の name と size(size が無ければ Icon の既定 16)。 */
function iconsIn(inner: string): Array<{ name: string; size: number }> {
	return [...inner.matchAll(/<Icon\b([^>]*)\/?>/g)].map((m) => {
		const attrs = m[1]!;
		const name = /name=["']([^"']+)["']/.exec(attrs)?.[1] ?? '';
		const size = /size=\{?\s*(\d+)\s*\}?/.exec(attrs)?.[1];
		return { name, size: size ? Number(size) : 16 };
	});
}

/** ページの `<style>` に規則のある class を 1 つ以上持つか。 */
function hasStyledClass(button: ScannedButton, pageCss: string): boolean {
	const classes = (button.attr('class') ?? '').split(/\s+/).filter(Boolean);
	return classes.some((c) => ruleBodiesFor(pageCss, `.${c}`).length > 0);
}

const page = pageSource();
const pageCss = styleOf(PAGE_PATH);

// ---------------------------------------------------------------------------
// 前提: snippet の形(RECENT FILES の Clear は今のまま)
// ---------------------------------------------------------------------------

describe('要件92 #889 前提: +page.svelte の actions snippet は左右の Sidebar に同じ名前で渡り、RECENT FILES の Clear は残る', () => {
	test('両方の <Sidebar …> が同じ actions={NAME} を渡し、{#snippet NAME(id)} がある', () => {
		const snip = actionsSnippet(page);
		expect(snip.name.length).toBeGreaterThan(0);
		expect(snip.body.trim().length).toBeGreaterThan(0);
	});

	test("recent-files の枝に Clear(data-testid=\"recent-files-clear\")が今のまま", () => {
		const branch = actionsBranch(page, 'recent-files');
		const clear = buttonsIn(branch).find((b) => b.attr('data-testid') === 'recent-files-clear');
		expect(clear, 'Clear button').toBeTruthy();
		expect(clear?.text).toBe('Clear');
	});
});

// ---------------------------------------------------------------------------
// (an) EXPLORER の見出しに ⌕ と ↑
// ---------------------------------------------------------------------------

describe("要件92 #889 (an): EXPLORER パネルの見出しの右端に ⌕(Find in Folder)と ↑(Go to Parent Folder)— 'explorer' の枝", () => {
	const branch = actionsBranch(page, 'explorer');
	const buttons = buttonsIn(branch);

	test("'explorer' の枝があり、<button> はちょうど 2 つ・この順 [Find in Folder, Go to Parent Folder]", () => {
		expect(branch.trim().length, "an `id === 'explorer'` branch in the actions snippet").toBeGreaterThan(0);
		expect(buttons.map((b) => b.attr('aria-label'))).toEqual([FIND_LABEL, UP_LABEL]);
	});

	test('⌕: title と aria-label は Find in Folder・type=button・中身は <Icon name="search" size>=20> だけ(文字なし)', () => {
		const find = byLabel(buttons, FIND_LABEL);
		expect(find.attr('title')).toBe(FIND_LABEL);
		expect(find.attr('type')).toBe('button');
		expect(find.text, 'no text label next to the icon').toBe('');
		const icons = iconsIn(find.inner);
		expect(icons.map((i) => i.name)).toEqual(['search']);
		expect(icons[0]!.size).toBeGreaterThanOrEqual(MIN_SEARCH_ICON);
	});

	test('⌕ の onclick は MENU_FIND_IN_FOLDER_EVENT の listen が呼ぶのと同じ関数を呼ぶ', () => {
		const handler = menuFindInFolderHandler(page);
		const find = byLabel(buttons, FIND_LABEL);
		expect(find.attr('onclick') ?? '', `onclick calls ${handler}(`).toMatch(new RegExp(`\\b${handler}\\s*\\(`));
	});

	test('↑: title と aria-label は Go to Parent Folder・type=button・中身は <Icon name="arrow-u"> だけ(文字なし)', () => {
		const up = byLabel(buttons, UP_LABEL);
		expect(up.attr('title')).toBe(UP_LABEL);
		expect(up.attr('type')).toBe('button');
		expect(up.text).toBe('');
		expect(iconsIn(up.inner).map((i) => i.name)).toEqual(['arrow-u']);
	});

	test('↑ の onclick は Explorer の export goUp() を呼び、disabled は親フォルダの有無(parentUri)で決まる', () => {
		const up = byLabel(buttons, UP_LABEL);
		expect(up.attr('onclick') ?? '').toMatch(/\bgoUp\s*\(/);
		const disabled = up.attr('disabled');
		expect(disabled, '↑ has disabled={…}').not.toBeNull();
		expect((disabled ?? '').trim().length, 'disabled is an expression, not a bare attribute').toBeGreaterThan(0);
		expect(page).toMatch(/import\s*\{[^}]*\bparentUri\b[^}]*\}\s*from\s*['"]\$lib\/uri['"]/);
		// 式そのものが parentUri( を使うか、ページの $derived などを経由する(その場合は式の識別子が parentUri( の行に出る)。
		const expr = (disabled ?? '').trim();
		const direct = /\bparentUri\s*\(/.test(expr);
		const ident = /^!?\s*([A-Za-z_$][\w$]*)/.exec(expr)?.[1];
		const viaIdent = ident !== undefined && new RegExp(`\\b${ident}\\b[^\\n]*\\bparentUri\\s*\\(`).test(page);
		expect(direct || viaIdent, `disabled={${expr}} must come from parentUri(windowState.root)`).toBe(true);
	});

	test('⌕ と ↑ はページの <style> に規則のある class を持つ(アイコンのボタンの外形)', () => {
		for (const label of [FIND_LABEL, UP_LABEL]) {
			expect(hasStyledClass(byLabel(buttons, label), pageCss), `${label} has a styled class`).toBe(true);
		}
	});
});

// ---------------------------------------------------------------------------
// (ao) SEARCH の見出しに Close
// ---------------------------------------------------------------------------

describe("要件92 #889 (ao): SEARCH パネルの見出しの右端に Close(data-testid=find-in-folder-close)— 'find-in-folder' の枝", () => {
	const branch = actionsBranch(page, 'find-in-folder');
	const buttons = buttonsIn(branch);

	test("'find-in-folder' の枝があり、data-testid=\"find-in-folder-close\" の <button type=\"button\"> が 1 つ・文言は Close", () => {
		expect(branch.trim().length, "an `id === 'find-in-folder'` branch in the actions snippet").toBeGreaterThan(0);
		const closes = buttons.filter((b) => b.attr('data-testid') === 'find-in-folder-close');
		expect(closes).toHaveLength(1);
		expect(closes[0]!.attr('type')).toBe('button');
		expect(closes[0]!.text).toBe('Close');
	});

	test("Close の onclick は SEARCH パネルを隠す(hidePanel(…, 'find-in-folder'))", () => {
		const close = buttons.find((b) => b.attr('data-testid') === 'find-in-folder-close');
		const onclick = close?.attr('onclick') ?? '';
		expect(onclick).toMatch(/\bhidePanel\s*\(/);
		expect(onclick).toContain("'find-in-folder'");
	});
});

// ---------------------------------------------------------------------------
// (ap) MARKS の見出しに drift の印・Generate Inbox・Close
// ---------------------------------------------------------------------------

describe("要件92 #889 (ap): MARKS パネルの見出しの右端に drift の印・Generate Inbox・Close — 'marks' の枝", () => {
	const branch = actionsBranch(page, 'marks');
	const buttons = buttonsIn(branch);
	const badge = () => buttons.find((b) => /recentDrift/.test(b.inner) || /drift-badge/.test(b.attr('class') ?? ''));
	const generate = () => buttons.find((b) => b.text === 'Generate Inbox');
	const close = () => buttons.find((b) => b.attr('aria-label') === 'Close');

	test("'marks' の枝があり、drift の印 → Generate Inbox → Close の順に 3 つの <button>", () => {
		expect(branch.trim().length, "an `id === 'marks'` branch in the actions snippet").toBeGreaterThan(0);
		expect(badge(), 'drift badge button').toBeTruthy();
		expect(generate(), 'Generate Inbox button').toBeTruthy();
		expect(close(), 'Close button').toBeTruthy();
		const order = [badge(), generate(), close()].map((b) => buttons.indexOf(b as ScannedButton));
		expect(order[0]).toBeLessThan(order[1]!);
		expect(order[1]).toBeLessThan(order[2]!);
	});

	test('drift の印: recentDrift が 1 つ以上のときだけ({#if … recentDrift.length > 0})・中身は ! と件数・onclick は acknowledgeDrift()', () => {
		const b = badge() as ScannedButton;
		const before = branch.slice(0, branch.indexOf(b.tag));
		expect(before).toMatch(/\{#if\s+[^}]*recentDrift\.length\s*>\s*0\s*\}/);
		expect(b.inner).toMatch(/!\s*\{\s*marksStore\.recentDrift\.length\s*\}/);
		expect(b.attr('onclick') ?? '').toMatch(/\backnowledgeDrift\s*\(/);
		expect(b.attr('title') ?? '', 'the badge keeps its English title').not.toBe('');
		expect(b.attr('title') ?? '').not.toMatch(CJK);
	});

	test('Generate Inbox: disabled は marksStore.all.length === 0・onclick は MarkList の export generateInbox() を呼ぶ・type=button', () => {
		const b = generate() as ScannedButton;
		expect(b.attr('type')).toBe('button');
		expect((b.attr('disabled') ?? '').replace(/\s+/g, '')).toContain('marksStore.all.length===0');
		expect(b.attr('onclick') ?? '').toMatch(/\bgenerateInbox\s*\(/);
	});

	test("Close: aria-label=Close・中身は <Icon name=\"x\">・onclick は MARKS パネルを隠す(hidePanel(…, 'marks'))", () => {
		const b = close() as ScannedButton;
		expect(b.attr('type')).toBe('button');
		expect(iconsIn(b.inner).map((i) => i.name)).toEqual(['x']);
		const onclick = b.attr('onclick') ?? '';
		expect(onclick).toMatch(/\bhidePanel\s*\(/);
		expect(onclick).toContain("'marks'");
	});
});

// ---------------------------------------------------------------------------
// 文言は英語(要件#51)
// ---------------------------------------------------------------------------

describe('要件92 #889: actions snippet の文言・aria-label・title に CJK が無い(要件#51)', () => {
	test('snippet の中の aria-label / title の文字列値と、ボタンの文言に CJK が無い', () => {
		const { body } = actionsSnippet(page);
		const literals = [...body.matchAll(/\b(?:aria-label|title)=["']([^"']*)["']/g)].map((m) => m[1]!);
		expect(literals.length).toBeGreaterThan(0);
		expect(literals.filter((v) => CJK.test(v)), 'CJK in aria-label / title').toEqual([]);
		expect(buttonsIn(body).map((b) => b.text).filter((t) => CJK.test(t)), 'CJK in button text').toEqual([]);
	});
});

// ---------------------------------------------------------------------------
// (aq) 罫線は Sidebar の 1 本だけ
// ---------------------------------------------------------------------------

describe('要件92 #889 (aq): 部品の中の罫線を消し、Sidebar の罫線 1 本だけにする', () => {
	test('Explorer.svelte の .explorer の規則に border / border-right / border-left / border-inline* が無い', () => {
		const bodies = ruleBodiesFor(styleOf(EXPLORER_PATH), '.explorer');
		expect(bodies.length, 'the .explorer rule still exists').toBeGreaterThan(0);
		expect(visibleBorderDeclarations(bodies).map((d) => `${d.prop}: ${d.value}`)).toEqual([]);
	});

	test('MarkList.svelte の .mark-list の規則に border / border-left / border-right / border-inline* が無い', () => {
		const bodies = ruleBodiesFor(styleOf(MARK_LIST_PATH), '.mark-list');
		expect(bodies.length, 'the .mark-list rule still exists').toBeGreaterThan(0);
		expect(visibleBorderDeclarations(bodies).map((d) => `${d.prop}: ${d.value}`)).toEqual([]);
	});

	test("Sidebar.svelte は今のまま: .sidebar[data-side='left'] に border-right・[data-side='right'] に border-left(1px・--color-border)", () => {
		const css = styleOf(SIDEBAR_PATH).replace(/"/g, "'");
		const left = ruleBodiesFor(css, ".sidebar[data-side='left']").flatMap((b) => visibleBorderDeclarations([b]));
		const right = ruleBodiesFor(css, ".sidebar[data-side='right']").flatMap((b) => visibleBorderDeclarations([b]));
		expect(left.some((d) => d.prop === 'border-right' && /1px/.test(d.value) && /--color-border\b/.test(d.value))).toBe(true);
		expect(right.some((d) => d.prop === 'border-left' && /1px/.test(d.value) && /--color-border\b/.test(d.value))).toBe(true);
	});

	test('Explorer の aside.explorer と MarkList の aside.mark-list の開始タグに inline の border が無い', () => {
		for (const path of [EXPLORER_PATH, MARK_LIST_PATH]) {
			const src = withoutComments(readFileSync(path, 'utf-8'));
			const tags = [...src.matchAll(/<aside\b[^>]*>/g)].map((m) => m[0]);
			expect(tags.length).toBeGreaterThan(0);
			for (const tag of tags) expect(tag, `${path}: ${tag}`).not.toMatch(/border/);
		}
	});
});
