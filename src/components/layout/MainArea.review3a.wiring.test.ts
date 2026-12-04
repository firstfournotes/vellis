/**
 * 要件92 第3段a の受け入れテスト(docs/requirements/req-92.md 契約11 の 6・契約15 の 1・契約22)— reviewer の照合 P1-2 (a)・P3-1
 * (rv-92-3a-report §5)。component プロジェクト・MainArea を JSDOM にマウントする(MainArea.groups.wiring.test.ts の家風)
 *
 * P1-2 (a): 鍵・メニューでグループのフォーカスを移しても(Command + \ / Command + N / Option + Command + 矢印)、DOM のフォーカスは元の pane の
 * 編集面に残る。そこで打った文字は窓の操作(保存・●・閉じる確認)から外れ、戻ったときに古い下書きで上書きされる。
 * P3-1: 印刷のとき、持ち続ける枠(`kept-panel`=ターミナル)はグループの外に絶対位置で重なっているので、`@media print` の
 * `.group[data-focused='false']` では隠れない。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-03)
 * - **MainArea は `ws.focused` が変わったとき、`document.activeElement` が新しいフォーカス中のグループの中に無ければ、その中へ DOM の
 *   フォーカスを移す**(`.group-body`(`tabindex="-1"`)か表のタブの枠か中身の最初のフォーカス可能な要素。VS Code は編集面へ移す)。
 *   既に新しいグループの中にあれば(ポインタで押した・編集面をクリックした)何もしない(その要素のフォーカスを奪わない)
 * - `kept-panel` に `data-focused`(そのグループがフォーカス中か)を付け、`@media print` で `.kept-panel[data-focused='false']`
 *   (または `.kept-panel:not([data-focused='true'])`)を `display: none` にする
 *
 * ## 判断の記録(test-writer 2026-12-03・推奨で進めた)
 * - フォーカスを移す先は「新しいグループの中のどこか」で縛らない(`contains` で判定)。編集面(CodeMirror / contenteditable)まで届けるのは
 *   実装の裁量(JSDOM では面は raw snippet なので、ここでは group の要素に入れば足りる)
 * - 外れた pane の面に残った activeElement を `blur()` するかは縛らない(新しいグループへ移れば自然に外れる)
 *
 * ## 実装前の見立て(赤の理由)
 * - MainArea・store・ページのどこも `.focus()` を呼ばない → ws.focused を替えても activeElement は元の pane → P1-2 (a) が赤
 * - `kept-panel` に data-focused が無く、印刷の CSS にも無い → P3-1 の 2 件が赤
 *
 * ## 追補(2026-12-03・再照合 P3-7=rv-92-3a-report §再照合): サイドバーから開いたときは焦点を奪わない
 * - **契約**: `moveDomFocus` は、元の `document.activeElement` が `.main-area` の中にあるとき(か null / body)だけ移す。
 *   `.main-area` の外(サイドバーのツリー・Find in Folder の入力欄・RECENT FILES)にあるときは触らない(ツリーの行のクリックで (v) により
 *   別のグループへフォーカスが移った・Option + クリックで Open to the Side した直後に、入力欄の焦点が pane へ奪われない)
 * - 判断の記録: null / body(何にもフォーカスが無い)のときは移す(P1-2 (a) の目的=打った文字が窓の操作から外れないこと。reviewer の
 *   推奨どおり)。代案=body のときも触らない(鍵で移した後に打鍵が body に落ちる)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/svelte';
import { createRawSnippet, tick, type Component } from 'svelte';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));

import MainArea from './MainArea.svelte';
import { emptyWorkspace, newTerminalTab, openDocument, type Tab, type Workspace } from '$lib/layout/tabs';
import { focusGroup, splitGroup } from '$lib/layout/group-tree';

const ROOT = 'file:///Users/a/notes';
const A = `${ROOT}/a.md`;
const B = `${ROOT}/b.md`;
const clean = { isDirty: () => false };

/** A | B(右・フォーカス)。 */
function twoColumns(): { ws: Workspace; left: string; right: string } {
	const ws0 = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
	const left = ws0.focused;
	const split = splitGroup(ws0, left, 'right');
	const ws = openDocument(split.workspace, B, 'replace', clean).workspace;
	return { ws, left, right: split.groupId };
}

/** 中身は「フォーカスできる面」の代わり(tabindex 付き)。 */
const content = createRawSnippet<[Tab, boolean]>((tab, focused) => ({
	render: () => `<div data-testid="content-${tab().id}" data-focused="${focused()}" tabindex="0"></div>`,
}));
const kept = createRawSnippet<[Tab, boolean]>((tab) => ({
	render: () => `<div class="kept-marker" data-testid="kept-${tab().id}" tabindex="0"></div>`,
}));

function mountMainArea(ws: Workspace) {
	return render(MainArea as unknown as Component<Record<string, unknown>>, {
		props: {
			ws,
			isDirty: () => false,
			onActivate: vi.fn(),
			onClose: vi.fn(),
			onMenu: vi.fn(),
			content,
			kept,
			onFocusGroup: vi.fn(),
			onResizeSplit: vi.fn(),
			onEqualizeSplit: vi.fn(),
			onReorder: vi.fn(),
		},
	});
}

const groupEl = (id: string) => screen.getByTestId(`group-${id}`);
const activeIn = (id: string) => groupEl(id).contains(document.activeElement);

async function settle() {
	await tick();
	await new Promise((r) => setTimeout(r, 0));
	await tick();
}

beforeEach(() => {
	(document.activeElement as HTMLElement | null)?.blur?.();
});

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

describe('P1-2 (a)・契約11 の 6: グループのフォーカスが鍵・メニューで移ったら、DOM のフォーカスも新しいグループへ移る', () => {
	it('右の中身にフォーカスがある状態で ws.focused が左に変わる → activeElement は左のグループの中・右の中には無い', async () => {
		const { ws, left, right } = twoColumns();
		const { rerender } = mountMainArea(ws);
		const rightContent = screen.getByTestId(`content-${ws.groups[right].active}`);
		rightContent.focus();
		expect(activeIn(right)).toBe(true);

		await rerender({ ws: focusGroup(ws, left) });
		await settle();

		expect(activeIn(left), 'the DOM focus follows the group focus').toBe(true);
		expect(activeIn(right)).toBe(false);
		expect(document.activeElement).not.toBe(rightContent);
	});

	it('左 → 右へ戻す(Command + 矢印の往復)でも同じ', async () => {
		const { ws, left, right } = twoColumns();
		const onLeft = focusGroup(ws, left);
		const { rerender } = mountMainArea(onLeft);
		screen.getByTestId(`content-${ws.groups[left].active}`).focus();
		expect(activeIn(left)).toBe(true);

		await rerender({ ws: focusGroup(onLeft, right) });
		await settle();

		expect(activeIn(right)).toBe(true);
		expect(activeIn(left)).toBe(false);
	});

	it('activeElement が既に新しいグループの中にある(ポインタで押した)なら、その要素のフォーカスを奪わない', async () => {
		const { ws, left } = twoColumns();
		const { rerender } = mountMainArea(ws);
		const leftContent = screen.getByTestId(`content-${ws.groups[left].active}`);
		leftContent.focus();
		expect(document.activeElement).toBe(leftContent);

		await rerender({ ws: focusGroup(ws, left) });
		await settle();

		expect(document.activeElement, 'the element the pointer focused keeps the focus').toBe(leftContent);
	});

	it('P3-7: activeElement が .main-area の外(サイドバーの入力欄)にあるなら、ws.focused が変わっても焦点を奪わない', async () => {
		const { ws, left, right } = twoColumns();
		const { rerender } = mountMainArea(ws);
		const sidebarInput = document.createElement('input');
		sidebarInput.setAttribute('data-testid', 'sidebar-search');
		document.body.appendChild(sidebarInput);
		try {
			sidebarInput.focus();
			expect(document.activeElement).toBe(sidebarInput);
			expect(screen.getByTestId('main-area').contains(sidebarInput)).toBe(false);

			// ツリーの行・検索の結果の Option + クリックで (v) / side により別のグループへフォーカスが移る。
			await rerender({ ws: focusGroup(ws, left) });
			await settle();

			expect(document.activeElement, 'the sidebar input keeps the focus').toBe(sidebarInput);
			expect(activeIn(left)).toBe(false);
			expect(activeIn(right)).toBe(false);
		} finally {
			sidebarInput.remove();
		}
	});

	it('P3-7 の守り: 何にもフォーカスが無い(body)なら、ws.focused の変化で新しいグループへ移す', async () => {
		const { ws, left } = twoColumns();
		const { rerender } = mountMainArea(ws);
		(document.activeElement as HTMLElement | null)?.blur?.();
		expect(document.activeElement).toBe(document.body);

		await rerender({ ws: focusGroup(ws, left) });
		await settle();

		expect(activeIn(left), 'from body the focus moves into the new group').toBe(true);
	});

	it('ws.focused が変わらない差し替え(比率だけ)では activeElement を動かさない', async () => {
		const { ws, right } = twoColumns();
		const { rerender } = mountMainArea(ws);
		const rightContent = screen.getByTestId(`content-${ws.groups[right].active}`);
		rightContent.focus();

		const tree = ws.tree;
		const resized: Workspace = tree.type === 'split' ? { ...ws, tree: { ...tree, sizes: [0.3, 0.7] } } : ws;
		await rerender({ ws: resized });
		await settle();

		expect(document.activeElement).toBe(rightContent);
	});
});

describe('P3-1・契約22: 印刷ではフォーカス中でないグループの持ち続ける枠(kept-panel)も隠す', () => {
	it('kept-panel に data-focused(そのグループがフォーカス中か)が付き、フォーカスが移れば付け替わる', async () => {
		const { ws, left } = twoColumns();
		const withTerm = newTerminalTab(ws).workspace; // 右のグループ= [B, terminal](terminal が表・右がフォーカス)
		const term = Object.values(withTerm.tabs).find((t) => t.content.kind === 'terminal')!.id;
		const { rerender } = mountMainArea(withTerm);
		const panel = () => screen.getByTestId(`tab-panel-${term}`);
		expect(panel().classList.contains('kept-panel')).toBe(true);
		expect(panel().dataset.focused).toBe('true');

		await rerender({ ws: focusGroup(withTerm, left) });
		await settle();

		expect(panel().dataset.focused).toBe('false');
	});

	it('MainArea.svelte の @media print は .kept-panel の data-focused が偽のものを display: none にする(ソース走査)', () => {
		const src = readFileSync(resolve(__dirname, 'MainArea.svelte'), 'utf-8');
		const at = src.indexOf('@media print');
		expect(at, 'MainArea.svelte has a print block').toBeGreaterThanOrEqual(0);
		let depth = 0;
		let end = -1;
		for (let i = src.indexOf('{', at); i < src.length; i++) {
			if (src[i] === '{') depth++;
			else if (src[i] === '}' && --depth === 0) {
				end = i;
				break;
			}
		}
		const block = src.slice(at, end + 1);
		// `.kept-panel[data-focused='false']` か `.kept-panel:not([data-focused='true'])` が display: none の規則の選択子にある。
		const rules = [...block.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((m) => ({ selector: m[1], body: m[2] }));
		const hiding = rules.filter((r) => /display\s*:\s*none/.test(r.body));
		const keptHidden = hiding.some((r) =>
			/\.kept-panel\s*(\[data-focused=['"]false['"]\]|:not\(\s*\[data-focused=['"]true['"]\]\s*\))/.test(r.selector)
		);
		expect(keptHidden, `the print block hides unfocused kept panels (${block.replace(/\s+/g, ' ')})`).toBe(true);
	});
});
