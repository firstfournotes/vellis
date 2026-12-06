/**
 * 要件92 第3段a の受け入れテスト(docs/requirements/req-92.md)— TabContent: 全部のグループが表のタブの中身を描く
 * (契約11 の 1・契約15 の 1・設計記録 §2「TabContent」。component プロジェクト・JSDOM・Viewer は __fixtures__/StubViewer に差し替え)
 *
 * 第3段a の「使える状態」=タブを上下・左右に並べて同時に読める(段階の表)。フォーカス中でないグループも、表のタブの文書を描く
 * (オーケストレーター決定 2026-12-03)。ビューアと編集面はグループごとに 1 組。
 * 要件92 第3段b で改めた(2026-11-30 由谷承認・(ad)): 「同じファイルは 1 つのグループだけ((v))」は捨て、同じファイルを別々のグループで開ける
 * (文書は 1 つ=契約12。shared-document.wiring.test.ts)。ここの判定(どの文書を描くか)はそのまま成り立つ。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-03)
 * - 新規 `src/components/layout/TabContent.svelte`(設計記録 §2 の名前)。props: `tab: Tab`・`focused: boolean`。ほかの props(zoom・codeTheme・
 *   onRequestAddMark・aiTools・findRequest …)は省略できる(既定を持つ)。`+page.svelte` の「ビューアを選ぶ {#if} の連なり」(viewer-main の中身)は
 *   ここへ移る(設計記録 §2)。`+page.svelte` に `<Viewer` は無くなる
 * - 描く文書は **`tab` の文書**(`workspace.documentOf(uri)`。無ければ `openForDisplay(uri)` で開いて `workspace.rememberDocument(doc)` に覚え、
 *   開けなければ要件71 の alert で中身は空)。`windowState.currentDocument` ではない(それはフォーカス中のグループの表のタブと同じ URI=契約15)
 * - `Viewer` には `document={その文書}` と `focused` を渡す(メニューのイベントはフォーカス中の pane だけが受ける=Viewer.focus.wiring.test.ts)。
 *   描画の結果(html / index)は pane ごとに持つ(`windowState.rendered*` の 1 枡に頼らない)
 * - 中身が `empty` のタブは文書を描かない(EmptyState)。`terminal` は MainArea の `kept` の持ち場なので TabContent は描かない
 *
 * ## 判断の記録(test-writer 2026-12-03・オーケストレーター決定の後に改めた)
 * - 文書の置き場は store の覚え(`#documents` → `documentOf` / `rememberDocument` を公開)。TabContent は store から読む(第2段の
 *   「表でないタブの文書を覚えて戻す」と同じ器を使い、文書の状態の二重持ちを避ける)。代案=TabContent が自分の中だけで開いて持つ
 * - 本物の Viewer を差し替えて「どの文書・focused」だけを見る。描画の中身(Markdown → HTML)は既存の Viewer のテストの持ち場
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/svelte';
import type { Component } from 'svelte';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn(async () => undefined), openPath: vi.fn(async () => undefined) }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ ask: vi.fn(), message: vi.fn() }));
vi.mock('$lib/mermaid-mounter', () => ({ mountMermaid: vi.fn(async () => undefined) }));
vi.mock('$lib/events', () => ({ listen: vi.fn(async () => () => {}) }));
const opened: string[] = [];
vi.mock('$lib/open-document', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/open-document')>();
	return {
		...actual,
		openForDisplay: vi.fn(async (uri: string) => {
			opened.push(uri);
			return { uri, content: `# opened ${uri}\n`, modified: 9 };
		}),
	};
});
// Viewer は軽い写しに差し替える(TabContent が `../Viewer.svelte` を import する前提)。
vi.mock('../Viewer.svelte', async () => ({ default: (await import('./__fixtures__/StubViewer.svelte')).default }));

import TabContent from './TabContent.svelte';
import { workspace } from '../../stores/workspace.svelte';
import { windowState, type DocumentPayload } from '../../stores/window-state.svelte';
import { emptyWorkspace, openDocument, type Tab, type Workspace } from '$lib/layout/tabs';
import { splitGroup } from '$lib/layout/group-tree';

const ROOT = 'file:///Users/a/notes';
const A = `${ROOT}/a.md`;
const B = `${ROOT}/b.md`;
const C = `${ROOT}/c.txt`;
const doc = (uri: string): DocumentPayload => ({ uri, content: `# ${uri.split('/').pop()}\n`, modified: 1 });
const clean = { isDirty: () => false };

/** A | B(右・フォーカス)。store に A・B を覚えさせ、窓の今の文書は B。 */
function twoColumns(): { ws: Workspace; tabA: Tab; tabB: Tab } {
	const ws0 = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
	const left = ws0.focused;
	const split = splitGroup(ws0, left, 'right');
	const ws = openDocument(split.workspace, B, 'replace', clean).workspace;
	workspace.load(ws);
	workspace.rememberDocument(doc(A));
	workspace.rememberDocument(doc(B));
	windowState.setDocument(doc(B));
	return { ws, tabA: ws.tabs[ws.groups[left].active], tabB: ws.tabs[ws.groups[split.groupId].active] };
}

function mount(tab: Tab, focused: boolean) {
	return render(TabContent as unknown as Component<Record<string, unknown>>, { props: { tab, focused } });
}

const viewers = () => screen.queryAllByTestId('stub-viewer');

beforeEach(() => {
	windowState.clearDocument();
	windowState.applyRoot(ROOT, [], false);
	workspace.load(emptyWorkspace());
	opened.length = 0;
});

afterEach(() => {
	cleanup();
	windowState.clearDocument();
	workspace.load(emptyWorkspace());
	vi.clearAllMocks();
});

describe('契約15 の 1・段階の表「同時に読める」: TabContent は自分のタブの文書を描く(窓の今の文書ではない)', () => {
	it('フォーカス中でない pane(左の A): windowState の今の文書が B でも A を描く。Viewer に focused=false', () => {
		const { tabA } = twoColumns();
		expect(windowState.currentDocument?.uri).toBe(B);
		mount(tabA, false);
		const [viewer] = viewers();
		expect(viewer).toBeDefined();
		expect(viewer.dataset.uri).toBe(A);
		expect(viewer.textContent).toContain('a.md');
		expect(viewer.dataset.focused).toBe('false');
		expect(opened, 'the remembered document is used, not re-opened').toEqual([]);
	});

	it('フォーカス中の pane(右の B): B を描き、Viewer に focused=true。窓の今の文書と同じ URI', () => {
		const { tabB } = twoColumns();
		mount(tabB, true);
		const [viewer] = viewers();
		expect(viewer.dataset.uri).toBe(B);
		expect(viewer.dataset.focused).toBe('true');
		expect(windowState.currentDocument?.uri).toBe(B);
	});

	it('2 つの pane を並べると、別々の文書が同時に描かれる', () => {
		const { tabA, tabB } = twoColumns();
		mount(tabA, false);
		mount(tabB, true);
		expect(viewers().map((v) => v.dataset.uri).sort()).toEqual([A, B].sort());
	});

	it('覚えていない文書(reload の復元の直後など)は openForDisplay で開いて描き、store に覚える', async () => {
		const { ws, tabA } = twoColumns();
		workspace.load(ws); // 覚えを捨てる
		windowState.setDocument(doc(B));
		expect(workspace.documentOf(A)).toBeUndefined();
		mount(tabA, false);
		await waitFor(() => expect(viewers()).toHaveLength(1));
		expect(opened).toEqual([A]);
		expect(viewers()[0].dataset.uri).toBe(A);
		expect(viewers()[0].textContent).toContain('opened');
		expect(workspace.documentOf(A)?.content).toContain('opened');
		expect(windowState.currentDocument?.uri, 'the window document (focused group) is untouched').toBe(B);
	});

	it('タブが差し替わると描く文書も替わる(rerender)', async () => {
		const { ws, tabA } = twoColumns();
		const withC = openDocument({ ...ws, focused: Object.keys(ws.groups)[0] }, C, 'new-tab', clean).workspace;
		workspace.load(withC);
		workspace.rememberDocument(doc(A));
		workspace.rememberDocument(doc(C));
		const tabC = Object.values(withC.tabs).find((t) => t.content.kind === 'document' && t.content.uri === C)!;
		const { rerender } = mount(tabA, false);
		expect(viewers()[0].dataset.uri).toBe(A);
		await rerender({ tab: tabC, focused: false });
		expect(viewers()[0].dataset.uri).toBe(C);
	});

	it('空のタブは文書を描かない(Viewer が無い)。落ちない', () => {
		const ws = emptyWorkspace();
		workspace.load(ws);
		const tab = ws.tabs[ws.groups[ws.focused].active];
		expect(tab.content).toEqual({ kind: 'empty' });
		mount(tab, true);
		expect(viewers()).toHaveLength(0);
	});
});

describe('store: 文書の覚えを TabContent から読む(documentOf / rememberDocument)', () => {
	it('openDocument / focusGroup で通った文書は documentOf で読める。load で捨てる', () => {
		const { ws } = twoColumns();
		expect(workspace.documentOf(A)?.uri).toBe(A);
		expect(workspace.documentOf(B)?.uri).toBe(B);
		expect(workspace.documentOf(C)).toBeUndefined();
		workspace.load(ws);
		expect(workspace.documentOf(A)).toBeUndefined();
	});

	it('store の openDocument で開いた文書も documentOf にある(覚えの器は 1 つ)', () => {
		workspace.load(emptyWorkspace());
		workspace.openDocument(doc(A), 'replace');
		expect(workspace.documentOf(A)?.content).toBe(doc(A).content);
	});
});
