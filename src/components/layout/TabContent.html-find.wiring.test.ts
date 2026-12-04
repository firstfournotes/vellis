/**
 * 要件92 第3段a の受け入れテスト(docs/requirements/req-92.md 契約14 の 1・契約15 の 1)— HTML の検索の面(複製面)は pane ごと
 * (component プロジェクト・JSDOM・TabContent を 2 つ並べる。Viewer は __fixtures__/StubViewer に差し替え=TabContent.wiring.test.ts の家風)
 *
 * 要件54 契約①②: HTML の閲覧(sandbox の iframe)には探せる文字が無いので、Command + F(`menu_find`)で複製面(Viewer)へ切り替えて探す。
 * 第3段a では pane が複数あり、検索のバーと語は**タブ(pane)ごと**(契約14 の 1=表示の状態は pane ごと・契約15 の 1=メニューのイベントは
 * フォーカス中の pane だけが受ける)。implementer の気がかり「HTML の検索の面がフォーカスに付いて移る」(impl-92-3a-report §5)を機械判定にする。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-03)
 * - HTML のタブの pane で `menu_find` が届いたら、**フォーカス中の pane だけ**が iframe(HtmlViewer)から複製面(Viewer)へ切り替わる。
 *   フォーカス中でない HTML の pane は iframe のまま
 * - 切り替わった複製面は、その pane が**フォーカスを失っても残る**(検索の語と面はその pane のもの。閉じる(検索バーを閉じる)か文書が
 *   替わるまで)。新しくフォーカスした HTML の pane は iframe のまま(こちらで Command + F すれば、こちらも複製面になる=2 つ同時でよい)
 * - 切り替えの判定は pane の中(TabContent が自分の文書が HTML で focused のときに `menu_find` を受けて切り替える。`$lib/events` の `listen`)。
 *   ページの 1 つの `htmlFindOpen` を全部の pane に配る形では、フォーカスが移ると面も移ってしまう(今の実装=赤)
 *
 * ## 判断の記録(test-writer 2026-12-03・推奨で進めた)
 * - **切り替えの持ち主を pane(TabContent)にする**。理由: Markdown / テキストの検索バーは Viewer(pane の中)が自分で `menu_find` を受けて
 *   開く(Viewer.focus.wiring)。HTML だけページが持つと、pane ごとの状態が 2 か所に割れる。代案=ページが「どの pane で開いたか(タブの id)」を
 *   覚えて `htmlFindOpen={htmlFindTab === tab.id}` で配る(判定の形は同じ=この試験は TabContent を 2 つ並べて `menu_find` を発火するので、
 *   ページだけで直す案はこの試験では緑にならない。採るならオーケストレーターが決めて試験を改める)
 * - 複製面(Viewer)の中の検索バーが開くこと(`findRequest` の前進)はここでは判定しない(Viewer は差し替え。Viewer.find.wiring の持ち場)
 *
 * ## 実装前の見立て(赤の理由)
 * - TabContent は `menu_find` を受けない(ページが受けて `htmlFindOpen` を配る)。TabContent だけを並べて発火しても iframe のまま → 「フォーカス中の
 *   pane が複製面になる」で赤
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';
import type { Component } from 'svelte';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn(async () => undefined), openPath: vi.fn(async () => undefined) }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ ask: vi.fn(), message: vi.fn() }));
vi.mock('$lib/mermaid-mounter', () => ({ mountMermaid: vi.fn(async () => undefined) }));
vi.mock('$lib/events', () => {
	const handlers = new Map<string, Array<(e: { payload: unknown }) => void>>();
	return {
		listen: async (event: string, handler: (e: { payload: unknown }) => void) => {
			const list = handlers.get(event) ?? [];
			list.push(handler);
			handlers.set(event, list);
			return () => {
				const cur = handlers.get(event) ?? [];
				const at = cur.indexOf(handler);
				if (at >= 0) cur.splice(at, 1);
			};
		},
		__eventHandlers: handlers,
	};
});
vi.mock('../Viewer.svelte', async () => ({ default: (await import('./__fixtures__/StubViewer.svelte')).default }));

import * as eventsModule from '$lib/events';
import TabContent from './TabContent.svelte';
import { workspace } from '../../stores/workspace.svelte';
import { windowState, type DocumentPayload } from '../../stores/window-state.svelte';
import { emptyWorkspace, openDocument, type Tab, type Workspace } from '$lib/layout/tabs';
import { splitGroup } from '$lib/layout/group-tree';

const menuHandlers = (eventsModule as unknown as { __eventHandlers: Map<string, Array<(e: { payload: unknown }) => void>> }).__eventHandlers;
const MENU_FIND = 'menu_find';

const ROOT = 'file:///Users/a/notes';
const A = `${ROOT}/a.html`;
const B = `${ROOT}/b.html`;
const htmlDoc = (uri: string): DocumentPayload => ({ uri, content: `<!doctype html><p>${uri.split('/').pop()}</p>`, modified: 1 });
const clean = { isDirty: () => false };

/** A | B(右・フォーカス)の 2 グループ。store に両方を覚えさせ、窓の今の文書は focusedUri。 */
function twoHtmlPanes(focusedUri: string): { tabA: Tab; tabB: Tab } {
	const ws0 = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
	const left = ws0.focused;
	const split = splitGroup(ws0, left, 'right');
	let ws: Workspace = openDocument(split.workspace, B, 'replace', clean).workspace;
	if (focusedUri === A) ws = { ...ws, focused: left };
	workspace.load(ws);
	workspace.rememberDocument(htmlDoc(A));
	workspace.rememberDocument(htmlDoc(B));
	const focusedDoc = htmlDoc(focusedUri);
	windowState.setDocument(focusedDoc);
	// フォーカス中の pane は窓の描画を使う(ページの描画の流れの代わりに結果を直接入れる)。
	windowState.setRenderResult(focusedUri, { html: '', index: null, srcdoc: `<p>${focusedUri}</p>` });
	return { tabA: ws.tabs[ws.groups[left].active], tabB: ws.tabs[ws.groups[split.groupId].active] };
}

function mount(tab: Tab, focused: boolean) {
	return render(TabContent as unknown as Component<Record<string, unknown>>, { props: { tab, focused } });
}

const iframeIn = (el: HTMLElement) => el.querySelectorAll('iframe.html-viewer').length;
const copyFaceIn = (el: HTMLElement) => el.querySelectorAll('[data-testid="stub-viewer"]').length;

async function fireMenuFind() {
	for (const handler of [...(menuHandlers.get(MENU_FIND) ?? [])]) handler({ payload: null });
	await tick();
	await new Promise((r) => setTimeout(r, 0));
	await tick();
}

beforeEach(() => {
	menuHandlers.clear();
	windowState.clearDocument();
	windowState.applyRoot(ROOT, [], false);
	workspace.load(emptyWorkspace());
});

afterEach(() => {
	cleanup();
	windowState.clearDocument();
	workspace.load(emptyWorkspace());
	vi.clearAllMocks();
});

describe('契約14 の 1・契約15 の 1: HTML の検索の面(複製面)は pane ごと。フォーカスに付いて移らない', () => {
	it('menu_find → フォーカス中の HTML の pane だけ複製面になる。フォーカスが移ってもその面は残り、新しい pane は iframe のまま', async () => {
		const { tabA, tabB } = twoHtmlPanes(A);
		const paneA = mount(tabA, true);
		const paneB = mount(tabB, false);
		// 出発点: どちらも閲覧の iframe(フォーカス中でない B は自分で描く=非同期)。
		await waitFor(() => expect(iframeIn(paneB.container)).toBe(1));
		expect(iframeIn(paneA.container)).toBe(1);
		expect(copyFaceIn(paneA.container)).toBe(0);
		expect(copyFaceIn(paneB.container)).toBe(0);

		// Command + F: フォーカス中の A だけが複製面へ。
		await fireMenuFind();
		await waitFor(() => expect(copyFaceIn(paneA.container)).toBe(1));
		expect(iframeIn(paneA.container)).toBe(0);
		expect(copyFaceIn(paneA.container)).toBe(1);
		expect(paneA.container.querySelector<HTMLElement>('[data-testid="stub-viewer"]')?.dataset.uri).toBe(A);
		expect(iframeIn(paneB.container), 'the unfocused pane keeps its iframe').toBe(1);
		expect(copyFaceIn(paneB.container)).toBe(0);

		// フォーカスが B へ移る(ページは focused を入れ替える。窓の今の文書も B に)。
		windowState.setDocument(htmlDoc(B));
		windowState.setRenderResult(B, { html: '', index: null, srcdoc: `<p>${B}</p>` });
		await paneA.rerender({ tab: tabA, focused: false });
		await paneB.rerender({ tab: tabB, focused: true });
		await tick();
		await new Promise((r) => setTimeout(r, 0));
		await tick();

		expect(copyFaceIn(paneA.container), 'the find surface stays with the pane that opened it').toBe(1);
		expect(iframeIn(paneA.container)).toBe(0);
		expect(iframeIn(paneB.container), 'the newly focused pane does not inherit the find surface').toBe(1);
		expect(copyFaceIn(paneB.container)).toBe(0);

		// B で Command + F: B も複製面に(A はそのまま=2 つ同時)。
		await fireMenuFind();
		await waitFor(() => expect(copyFaceIn(paneB.container)).toBe(1));
		expect(iframeIn(paneB.container)).toBe(0);
		expect(copyFaceIn(paneA.container)).toBe(1);
	});
});
