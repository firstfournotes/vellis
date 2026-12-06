/**
 * 要件92 第3段b の受け入れテスト(docs/requirements/req-92.md)— reviewer の照合 P2-1 の TabContent の分(契約14 の 1・AC-92-11)
 * (component プロジェクト・JSDOM。layout が無いので、scrollHeight / clientHeight を被せて「隠れている=0・表=ある」を作り、scrollTop の代入を記録する)
 *
 * TabContent のフォーカス中でない pane の一度きりのスクロールの当て直し(`scrollRestored`)は、pane が hidden(display: none)のあいだ
 * `scrollHeight <= clientHeight`(両方 0)で何もせず、`shown` に依存していないので、表になっても再実行されない(reload の復元の直後に
 * 表でなかったタブ・ほかのグループで表でないタブ)。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-04)
 * - TabContent の当て直しの effect は `shown` を読み、`shown` が偽なら何もしないで待つ。真になったら(`tick()` の後に)`article.viewer` の
 *   `scrollTop` に控え(`viewOf(workspace.views, tab.id).scrollTop`)を当てる。当てられたら(scrollHeight > clientHeight)それで終わり
 * - **または** `MainArea.svelte` の `.tab-panel[hidden]` が `visibility: hidden` で `display: none` を使わない(代案(b)=隠しても layout と
 *   スクロールの位置が残るので、このケースは飛ばす)
 *
 * ## 判断の記録(test-writer 2026-12-04)
 * - `shown` の切り替えは `__fixtures__/TabContentShownHarness.svelte` で行う。@testing-library の `rerender` は props 全体を 1 つの `$state.raw` で
 *   持ち替えるため、`shown` だけ替えても `tab`・`focused` の読みが無効になり、`shown` を読まない今の effect も再実行されて偽の緑になった
 *   (自己確認で判明)。土台では `shown` だけを自前の `$state` にして `tab`・`focused` は動かさない
 * - 観測は `HTMLElement.prototype.scrollTop` の setter の記録(footnote-scroll.wiring と同じ家風)。layout は `scrollHeight` / `clientHeight` の getter を
 *   被せて作る(隠れているあいだ 0・表で 1000 / 300)。実機の WebKit の「display: none で 0」の形に合わせる
 * - 代案(b)のときはこのケースを飛ばす(環境の前提=隠れているあいだ 0 が実機と違うため)。stage3b-review.page-wiring と同じ分岐
 *
 * ## 実装前の見立て(赤の理由)
 * - effect が `shown` を読まない → 表になっても再実行されず、scrollTop の代入が記録されない → 赤
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/svelte';
import { flushSync, tick, type Component } from 'svelte';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn(async () => undefined), openPath: vi.fn(async () => undefined) }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ ask: vi.fn(), message: vi.fn(), open: vi.fn() }));
vi.mock('$lib/mermaid-mounter', () => ({ mountMermaid: vi.fn(async () => undefined) }));
vi.mock('$lib/events', () => ({ listen: vi.fn(async () => () => {}) }));
// 描画(renderForDisplay)の終わりを待てるように包む(終わる前に shown を替えると、描画の終わりの effect の再実行で偶然当たる)。
const renders = vi.hoisted(() => ({ pending: [] as Promise<unknown>[] }));
vi.mock('$lib/file-type', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/file-type')>();
	return {
		...actual,
		renderForDisplay: vi.fn((...args: Parameters<typeof actual.renderForDisplay>) => {
			const p = actual.renderForDisplay(...args);
			renders.pending.push(p);
			return p;
		}),
	};
});
vi.mock('$lib/open-document', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/open-document')>();
	return { ...actual, openForDisplay: vi.fn(async (uri: string) => ({ uri, content: '', modified: 1 })) };
});

import TabContent from './TabContent.svelte';
import ShownHarness from './__fixtures__/TabContentShownHarness.svelte';
import { workspace } from '../../stores/workspace.svelte';
import { windowState } from '../../stores/window-state.svelte';
import { emptyWorkspace, openDocument, type Tab } from '$lib/layout/tabs';

const ROOT = 'file:///Users/a/notes';
const TEXT = `${ROOT}/notes.txt`;
const CONTENT = Array.from({ length: 60 }, (_, i) => `line ${i}`).join('\n') + '\n';
const clean = { isDirty: () => false };

/** 代案(b): `.tab-panel[hidden]` が layout を保つなら、このファイルの判定は環境の前提が合わないので飛ばす。 */
const hiddenKeepsLayout = (() => {
	const src = readFileSync(resolve(__dirname, 'MainArea.svelte'), 'utf-8').replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
	const rule = src.match(/\.tab-panel\[hidden\]\s*\{([^}]*)\}/);
	return rule !== null && /visibility\s*:\s*hidden/.test(rule[1]) && !/display\s*:\s*none/.test(rule[1]);
})();

/** 表のときだけ layout がある(隠れているあいだは WebKit の display: none と同じく 0)。 */
let layout = false;
/** scrollTop の代入の記録(要素・値)。 */
let sets: Array<{ el: Element; value: number }> = [];
const stored = new WeakMap<Element, number>();

async function settle() {
	for (let i = 0; i < 8; i++) await Promise.resolve();
	await tick();
	await new Promise((r) => setTimeout(r, 0));
	await tick();
}
/** この pane の描画(renderForDisplay)が終わり、その後の effect も流れるまで待つ。 */
async function rendered() {
	await waitFor(() => expect(renders.pending.length).toBeGreaterThan(0));
	await Promise.all(renders.pending);
	await settle();
	await settle();
}

function tabFor(uri: string, scrollTop: number): Tab {
	const ws = openDocument(emptyWorkspace(), uri, 'replace', clean).workspace;
	workspace.load(ws);
	workspace.rememberDocument({ uri, content: CONTENT, modified: 1 });
	const tab = ws.tabs[ws.groups[ws.focused].active];
	workspace.rememberView(tab.id, { scrollTop });
	return tab;
}

const setsOnViewer = () => sets.filter((s) => s.el.matches('article.viewer'));

beforeEach(() => {
	layout = false;
	sets = [];
	renders.pending = [];
	windowState.clearDocument();
	windowState.applyRoot(ROOT, [], false);
	workspace.load(emptyWorkspace());
	Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => (layout ? 1000 : 0) });
	Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => (layout ? 300 : 0) });
	Object.defineProperty(HTMLElement.prototype, 'scrollTop', {
		configurable: true,
		get(this: Element) {
			return stored.get(this) ?? 0;
		},
		set(this: Element, value: number) {
			stored.set(this, value);
			sets.push({ el: this, value });
		},
	});
	vi.stubGlobal('alert', vi.fn());
});

afterEach(() => {
	cleanup();
	Reflect.deleteProperty(HTMLElement.prototype, 'scrollHeight');
	Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight');
	Reflect.deleteProperty(HTMLElement.prototype, 'scrollTop');
	windowState.clearDocument();
	workspace.load(emptyWorkspace());
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

describe('P2-1(契約14 の 1): フォーカス中でない pane のスクロールの当て直しは、表になったときにもう一度走る', () => {
	it.skipIf(hiddenKeepsLayout)('shown=false でマウント(layout 無し)→ 当てない。shown=true になり layout が出来たら article.viewer に控えの scrollTop を当てる', async () => {
		const tab = tabFor(TEXT, 120);
		let setShown: (value: boolean) => void = () => {};
		render(ShownHarness as unknown as Component<Record<string, unknown>>, {
			props: { tab, focused: false, initialShown: false, register: (fn: (value: boolean) => void) => (setShown = fn) }
		});
		await waitFor(() => expect(document.querySelector('article.viewer')).not.toBeNull());
		await rendered();
		expect(setsOnViewer(), 'nothing to restore while hidden (no layout)').toEqual([]);

		layout = true;
		setShown(true);
		flushSync();
		await settle();
		await settle();

		expect(setsOnViewer().map((s) => s.value), 'shown again → the remembered scrollTop is applied').toContain(120);
	});

	it.skipIf(hiddenKeepsLayout)('shown=true でマウント(layout あり)→ そのまま当たる(退行の守り)', async () => {
		layout = true;
		const tab = tabFor(TEXT, 80);
		render(TabContent as unknown as Component<Record<string, unknown>>, { props: { tab, focused: false, shown: true } });
		await waitFor(() => expect(document.querySelector('article.viewer')).not.toBeNull());
		await rendered();
		expect(setsOnViewer().map((s) => s.value)).toContain(80);
	});
});
