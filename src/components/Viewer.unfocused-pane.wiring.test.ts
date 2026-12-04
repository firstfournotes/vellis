/**
 * 要件92 第3段a の受け入れテスト(docs/requirements/req-92.md 契約13 の 1・契約20)— reviewer の照合 P3-2・P3-4(rv-92-3a-report §5):
 * **フォーカス中でない pane も、自分の文書の「file was removed」の帯と Unsaved の札を出す**
 * (component プロジェクト・JSDOM。Viewer は本物(Viewer.focus.wiring.test.ts と同じ道具)、HTML の pane は TabContent + StubViewer)
 *
 * P3-2: `TabContent.svelte` の `removedBanner` と `Viewer.svelte` の帯は `focused` が条件。並べて読んでいる間に片方のファイルが消えても、
 * その pane にフォーカスするまで分からない(契約13 の 1「そのタブに出す」の字面とずれる)。
 * P3-4: `Viewer.svelte` の `paneEditor = focused ? windowState.fileEditor : null` なので、未保存の pane でも Unsaved の札は消える(タブの ● は下書きで出る)。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-03)
 * - store `workspace.isRemoved(uri): boolean`(`#removed` の公開。`applyBackgroundFileRemoved` で立ち、`applyBackgroundFileChanged` /
 *   開き直し / タブを閉じると下りる)。フォーカス中の pane は今までどおり `windowState.externalRemoved`
 * - `Viewer.svelte`: 帯は `focused ? windowState.externalRemoved : workspace.isRemoved(document.uri)` で出す(文言は dirty の有無=
 *   フォーカス中でないときは下書きの有無 `windowState.isDirty(document.uri)`)。Save / Close は今までどおり(ここでは判定しない)
 * - `TabContent.svelte`: Viewer を通らないビューア(HTML・画像・3D・動画・音声・PDF)の上の `RemovedBanner` も同じ条件で出す
 * - `Viewer.svelte`: Unsaved の札は `anyFace && (paneEditor?.dirty || (!focused && windowState.isDirty(document.uri)))`(フォーカス中で
 *   ない pane は下書きの有無)。押したときの差分(showUnsavedDiff)はフォーカス中の面だけでよい(ここでは判定しない)
 *
 * ## 判断の記録(test-writer 2026-12-03・推奨で進めた)
 * - フォーカス中でない pane の「未保存」の源は下書き(`windowState.drafts`)。P1-2 (a) の直し(DOM のフォーカスが移る)の後は、フォーカス中で
 *   ない面に新しい編集は入らないので、下書きで足りる。代案=面の handle を pane ごとに持って `dirty` を見る(作りが大きい)
 * - 衝突の帯(P3-4 の後半)はここでは判定しない(オーケストレーターの指示は Unsaved の札)
 *
 * ## 実装前の見立て(赤の理由)
 * - `workspace.isRemoved` が無い・帯と札が `focused` 条件 → 全件赤(isRemoved の store の 1 件を含む)
 *
 * ## 追補(2026-12-03・再照合 P2-1=rv-92-3a-report §再照合): 帯を描く `{#if}` は 1 つの枝
 * 帯が `{#if focused}{#if windowState.externalRemoved}…{:else if paneRemoved}…` の 2 つの枝から描かれると、帯のボタンを押した
 * pointerdown で pane のフォーカスが移った瞬間に枝が切り替わり、帯の DOM(Save / Close)が破棄されて作り直される。ブラウザは
 * mousedown の対象が document から外れると click を発火しないので、最初の押下は Save / Close が効かない(2 回押すことになる)。
 * - **契約**: `Viewer.svelte` の帯は 1 つの `{#if}`(例 `{#if focused ? windowState.externalRemoved : paneRemoved}`)で描く。
 *   `focused` が切り替わっても、帯が出続ける限り `external-removed-close` / `external-removed-save` は同じ DOM ノード
 * - JSDOM は click の落ちを再現しないので、ノードの同一性(`toBe`)と、`{@render removedBanner()}` が 1 か所であることで見る
 * - 判断の記録: 窓の印は `windowState.setDocument(B)` + `applyFileRemoved(B)`(製品の経路)で立てる。フォーカスが移る向きは
 *   両方(偽 → 真=帯のボタンを押したとき・真 → 偽=別の pane を押したとき)を見る
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/svelte';
import { tick, type Component } from 'svelte';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Viewer from './Viewer.svelte';
import { windowState, type DocumentPayload } from '../stores/window-state.svelte';
import { workspace } from '../stores/workspace.svelte';
import { emptyWorkspace, openDocument, type Tab, type Workspace } from '$lib/layout/tabs';
import { splitGroup } from '$lib/layout/group-tree';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn(async () => undefined), openPath: vi.fn(async () => undefined) }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ ask: vi.fn(), message: vi.fn() }));
vi.mock('$lib/mermaid-mounter', () => ({ mountMermaid: vi.fn(async () => undefined) }));
vi.mock('$lib/events', () => ({ listen: vi.fn(async () => () => {}) }));
// HTML の pane の帯は TabContent の RemovedBanner(Viewer は描かれない)。Viewer は本物のまま。

import TabContent from './layout/TabContent.svelte';

const ROOT = 'file:///Users/a/notes';
const TXT_A = `${ROOT}/a.txt`;
const TXT_B = `${ROOT}/b.txt`;
const HTML_A = `${ROOT}/a.html`;
const HTML_B = `${ROOT}/b.html`;
const CONTENT = 'one two one\n';

function textDoc(uri: string): DocumentPayload {
	return { uri, content: CONTENT, modified: 1 };
}
const htmlDoc = (uri: string): DocumentPayload => ({ uri, content: `<!doctype html><p>${uri}</p>`, modified: 1 });

const REMOVED = '[data-testid="external-removed-banner"]';
const UNSAVED = '[data-testid="unsaved-badge"]';

async function settle() {
	for (let i = 0; i < 8; i++) await Promise.resolve();
	await tick();
	await new Promise((r) => setTimeout(r, 0));
	await tick();
}

/** Viewer(text の面)を focused で mount。窓の今の文書は別(current)にしておく。 */
async function mountViewer(uri: string, focused: boolean) {
	const d = textDoc(uri);
	const result = render(Viewer, {
		props: {
			document: d,
			html: `<pre class="vellis-plaintext">\n${CONTENT}</pre>`,
			index: null,
			onRequestAddMark: vi.fn(),
			onToggleMarks: vi.fn(),
			marksOpen: false,
			focused,
		},
	});
	await settle();
	return result;
}

beforeEach(() => {
	windowState.clearDocument();
	windowState.fileEditor = null;
	windowState.externalRemoved = false;
	windowState.applyRoot(ROOT, [], false);
	workspace.load(emptyWorkspace());
	Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
	cleanup();
	windowState.fileEditor = null;
	windowState.clearDocument();
	workspace.load(emptyWorkspace());
	vi.clearAllMocks();
});

describe('P3-2・契約13 の 1: store は表でない(フォーカス中でない)文書の「消えた」印を isRemoved で公開する', () => {
	it('applyBackgroundFileRemoved(uri) → isRemoved(uri) が真。applyBackgroundFileChanged(同じ uri) で偽に戻る。別の uri は偽', () => {
		workspace.openDocument(textDoc(TXT_A), 'replace');
		workspace.rememberDocument(textDoc(TXT_B));
		const store = workspace as unknown as { isRemoved?: (uri: string) => boolean };
		expect(typeof store.isRemoved, 'workspace.isRemoved(uri) exists').toBe('function');
		expect(store.isRemoved!(TXT_B)).toBe(false);
		workspace.applyBackgroundFileRemoved(TXT_B);
		expect(store.isRemoved!(TXT_B)).toBe(true);
		expect(store.isRemoved!(TXT_A)).toBe(false);
		workspace.applyBackgroundFileChanged({ uri: TXT_B, content: 'recreated\n', modified: 2 });
		expect(store.isRemoved!(TXT_B)).toBe(false);
	});
});

describe('P3-2・契約13 の 1: フォーカス中でない pane も、自分の文書が消えたら「file was removed」の帯を出す', () => {
	it('Viewer(focused=false・文書 B)で B が外で消える(applyBackgroundFileRemoved)→ 帯が出る。フォーカス中の A の pane には出ない', async () => {
		windowState.setDocument(textDoc(TXT_A));
		workspace.openDocument(textDoc(TXT_A), 'replace');
		workspace.rememberDocument(textDoc(TXT_B));
		const paneA = await mountViewer(TXT_A, true);
		const paneB = await mountViewer(TXT_B, false);
		expect(paneB.container.querySelector(REMOVED)).toBeNull();

		workspace.applyBackgroundFileRemoved(TXT_B);
		await settle();

		expect(paneB.container.querySelector(REMOVED), 'the unfocused pane shows the banner for its own document').not.toBeNull();
		expect(paneB.container.querySelector(REMOVED)?.getAttribute('role')).toBe('alert');
		expect(paneA.container.querySelector(REMOVED), 'the focused pane (A) is not removed').toBeNull();
		expect(windowState.externalRemoved, 'the window mark belongs to the focused document').toBe(false);
	});

	it('HTML の pane(TabContent・focused=false)でも自分の文書が消えたら RemovedBanner が出る。フォーカス中の pane には出ない', async () => {
		const ws0 = openDocument(emptyWorkspace(), HTML_A, 'replace', { isDirty: () => false }).workspace;
		const left = ws0.focused;
		const split = splitGroup(ws0, left, 'right');
		const ws: Workspace = openDocument(split.workspace, HTML_B, 'replace', { isDirty: () => false }).workspace;
		const focusedWs: Workspace = { ...ws, focused: left };
		workspace.load(focusedWs);
		workspace.rememberDocument(htmlDoc(HTML_A));
		workspace.rememberDocument(htmlDoc(HTML_B));
		windowState.setDocument(htmlDoc(HTML_A));
		windowState.setRenderResult(HTML_A, { html: '', index: null, srcdoc: `<p>${HTML_A}</p>` });
		const tabA: Tab = ws.tabs[ws.groups[left].active];
		const tabB: Tab = ws.tabs[ws.groups[split.groupId].active];
		const mount = (tab: Tab, focused: boolean) =>
			render(TabContent as unknown as Component<Record<string, unknown>>, { props: { tab, focused } });
		const paneA = mount(tabA, true);
		const paneB = mount(tabB, false);
		await waitFor(() => expect(paneB.container.querySelectorAll('iframe.html-viewer')).toHaveLength(1));
		expect(paneB.container.querySelector(REMOVED)).toBeNull();

		workspace.applyBackgroundFileRemoved(HTML_B);
		await settle();

		expect(paneB.container.querySelector(REMOVED), 'the unfocused HTML pane shows the banner').not.toBeNull();
		expect(paneA.container.querySelector(REMOVED)).toBeNull();
	});
});

describe('P3-4・契約20: フォーカス中でない Viewer にも、自分の文書が未保存(下書きあり)なら Unsaved の札が出る', () => {
	it('focused=false の Viewer(文書 B)で drafts[B] がある → unsaved-badge が出る。下書きを捨てると消える', async () => {
		windowState.setDocument(textDoc(TXT_A));
		const paneB = await mountViewer(TXT_B, false);
		expect(paneB.container.querySelector(UNSAVED)).toBeNull();

		windowState.putDraft(TXT_B, { text: CONTENT + 'my edit\n', base: CONTENT, externalRemoved: false });
		await settle();
		expect(paneB.container.querySelector(UNSAVED), 'the unfocused pane shows its own Unsaved badge').not.toBeNull();
		expect(paneB.container.querySelector(UNSAVED)?.textContent?.trim()).toBe('Unsaved');

		windowState.dropDraft(TXT_B);
		await settle();
		expect(paneB.container.querySelector(UNSAVED)).toBeNull();
	});

	it('別の文書の下書きでは出ない(札は自分の文書のもの)', async () => {
		windowState.setDocument(textDoc(TXT_A));
		const paneB = await mountViewer(TXT_B, false);
		windowState.putDraft(TXT_A, { text: CONTENT + 'x\n', base: CONTENT, externalRemoved: false });
		await settle();
		expect(paneB.container.querySelector(UNSAVED)).toBeNull();
	});
});

describe('P2-1(再照合): 帯は 1 つの {#if} で描く=フォーカスが切り替わっても帯の DOM は同じノード(最初の押下で Save / Close が効く)', () => {
	const CLOSE = '[data-testid="external-removed-close"]';
	const SAVE = '[data-testid="external-removed-save"]';

	/** A(窓の今の文書)と B(消えた)。B の Viewer を focused で mount し、窓の印は B にフォーカスしたときだけ立てる。 */
	async function removedPaneB(focused: boolean) {
		workspace.openDocument(textDoc(TXT_A), 'replace');
		workspace.rememberDocument(textDoc(TXT_B));
		workspace.applyBackgroundFileRemoved(TXT_B);
		if (focused) {
			windowState.setDocument(textDoc(TXT_B));
			expect(windowState.applyFileRemoved(TXT_B)).toBe('keep');
		} else {
			windowState.setDocument(textDoc(TXT_A));
		}
		const pane = await mountViewer(TXT_B, focused);
		expect(pane.container.querySelector(REMOVED), 'the banner is shown before the focus switch').not.toBeNull();
		return pane;
	}

	it('focused=false(pane の印)→ true(窓の印)に切り替えても、external-removed-close / -save は同じノード', async () => {
		const pane = await removedPaneB(false);
		const closeBefore = pane.container.querySelector(CLOSE);
		const saveBefore = pane.container.querySelector(SAVE);
		expect(closeBefore).not.toBeNull();

		// 帯のボタンを押した pointerdown で MainArea がこの pane にフォーカスする: 窓の文書が B になり、窓の印が立つ。
		windowState.setDocument(textDoc(TXT_B));
		expect(windowState.applyFileRemoved(TXT_B)).toBe('keep');
		await pane.rerender({ focused: true });
		await settle();

		expect(pane.container.querySelector(REMOVED), 'the banner stays shown').not.toBeNull();
		expect(pane.container.querySelector(CLOSE), 'Close is the same DOM node (the click is not lost)').toBe(closeBefore);
		expect(pane.container.querySelector(SAVE), 'Save is the same DOM node').toBe(saveBefore);
	});

	it('focused=true(窓の印)→ false(pane の印)に切り替えても同じノード(別の pane を押したとき)', async () => {
		const pane = await removedPaneB(true);
		const closeBefore = pane.container.querySelector(CLOSE);
		expect(closeBefore).not.toBeNull();

		// 別の pane(A)にフォーカスが移る: 窓の文書は A・窓の印は下りる。B の pane は自分の印(isRemoved)で帯を出し続ける。
		windowState.setDocument(textDoc(TXT_A));
		expect(windowState.externalRemoved).toBe(false);
		await pane.rerender({ focused: false });
		await settle();

		expect(pane.container.querySelector(REMOVED), 'the banner stays shown').not.toBeNull();
		expect(pane.container.querySelector(CLOSE), 'Close is the same DOM node').toBe(closeBefore);
	});

	it('Viewer.svelte は帯のスニペットを 1 か所の {#if} から描く(ソース走査。{#if focused}{#if …}{:else if …} の 2 つの枝ではない)', () => {
		const src = readFileSync(resolve(__dirname, 'Viewer.svelte'), 'utf-8').replace(/<!--[\s\S]*?-->/g, '');
		const renders = [...src.matchAll(/\{@render removedBanner\(\)\}/g)];
		expect(renders, 'the removed banner snippet is rendered from exactly one place').toHaveLength(1);
		const at = renders[0].index!;
		const ifAt = src.lastIndexOf('{#if ', at);
		const elseIfAt = src.lastIndexOf('{:else if ', at);
		expect(ifAt, 'the render sits inside an {#if}').toBeGreaterThanOrEqual(0);
		expect(elseIfAt < ifAt, 'the render is in the {#if} branch, not an {:else if}').toBe(true);
		const condition = src.slice(ifAt + '{#if '.length, src.indexOf('}', ifAt)).trim();
		// 条件は `focused` で窓の印と pane の印を選ぶ(`focused ? windowState.externalRemoved : paneRemoved` か、その $derived の別名)。
		const body = /^[A-Za-z_$][\w$]*$/.test(condition)
			? (src.match(new RegExp(`(?:let|const)\\s+${condition}\\s*=\\s*\\$derived\\(([^;]*)\\);`))?.[1] ?? condition)
			: condition;
		expect(body, `the single condition selects by focus (${body})`).toMatch(/focused/);
		expect(body).toContain('windowState.externalRemoved');
		expect(body, 'the unfocused side reads the pane mark').toMatch(/paneRemoved|workspace\.isRemoved\(/);
		// 直前 200 文字に `{#if focused}` が無い(枝の入れ子で切り替えていない)。
		expect(src.slice(Math.max(0, ifAt - 200), ifAt)).not.toMatch(/\{#if focused\}\s*$/);
	});
});
