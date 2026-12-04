/**
 * 要件92 第3段a の受け入れテスト(docs/requirements/req-92.md)— 契約15 の 1・AC-92-12: メニューのイベントはフォーカス中のグループの
 * Viewer だけが受ける(component プロジェクト・JSDOM。Viewer.find.wiring.test.ts と同じ道具。そのファイルは無改変=go-to-path の SHA)
 *
 * 第3段a では Viewer がグループごとに 1 つずつ並ぶ。Viewer は自分で `menu_find` / `menu_find_replace` を購読する(要件54)ので、何もしなければ
 * Command + F で全部の pane に検索バーが出る。フォーカス中の pane だけが反応すること(棚卸し「第3段」の行)。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-03)
 * - `Viewer.svelte` に prop `focused?: boolean = true`(既定は真=既存の wiring テストは無改変で緑)。
 *   `menu_find` / `menu_find_replace` / `menu_raw_source` / `menu_show_format_toolbar` の購読の中で `focused` が偽なら何もしない
 *   (購読を外す形でも、受けて捨てる形でもよい。判定は「検索バーが出ない」)。`focused` が真に変わった後に届いたイベントは受ける
 * - `TabContent.svelte` が `focused` を Viewer に渡す(TabContent.wiring.test.ts)。CodeEditor / MarkdownEditor の自分での購読(Raw Source)にも
 *   `focused` を渡して同じ規則にする(ここでは判定しない=実装の中)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import Viewer from './Viewer.svelte';
import { windowState, type DocumentPayload } from '../stores/window-state.svelte';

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

import * as eventsModule from '$lib/events';

const menuHandlers = (eventsModule as unknown as { __eventHandlers: Map<string, Array<(e: { payload: unknown }) => void>> }).__eventHandlers;
const MENU_FIND = 'menu_find';

const TXT_URI = 'file:///Users/a/notes/memo.txt';
const TXT_B_URI = 'file:///Users/a/notes/other.txt';

function textDoc(uri: string): DocumentPayload {
	return { uri, content: 'one two one\n', modified: 1 };
}

function mountText(uri: string, focused?: boolean) {
	const doc = textDoc(uri);
	windowState.setDocument(doc);
	return render(Viewer, {
		props: {
			document: doc,
			html: '<pre class="vellis-plaintext">\none two one\n</pre>',
			index: null,
			onRequestAddMark: vi.fn(),
			onToggleMarks: vi.fn(),
			marksOpen: false,
			...(focused === undefined ? {} : { focused }),
		},
	});
}

async function fireMenuFind() {
	for (const handler of [...(menuHandlers.get(MENU_FIND) ?? [])]) handler({ payload: null });
	await tick();
	await new Promise((r) => setTimeout(r, 0));
	await tick();
}

beforeEach(() => {
	menuHandlers.clear();
	Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
	cleanup();
	windowState.clearDocument();
	vi.clearAllMocks();
});

describe('契約15 の 1・AC-92-12: フォーカス中の pane の Viewer だけが menu_find を受ける', () => {
	it('focused を省けば今までどおり受ける(既定は真)', async () => {
		mountText(TXT_URI);
		await tick();
		await fireMenuFind();
		expect(screen.queryAllByTestId('find-bar')).toHaveLength(1);
	});

	it('focused=false の Viewer は menu_find で検索バーを出さない', async () => {
		mountText(TXT_URI, false);
		await tick();
		expect(menuHandlers.get(MENU_FIND)?.length ?? 0, 'the handler list may hold it or not — only the outcome counts').toBeGreaterThanOrEqual(0);
		await fireMenuFind();
		expect(screen.queryAllByTestId('find-bar')).toHaveLength(0);
	});

	it('2 つの Viewer(focused true / false)を並べて menu_find → 検索バーはフォーカス中の 1 つだけ', async () => {
		const left = mountText(TXT_URI, false);
		const right = mountText(TXT_B_URI, true);
		await tick();
		await fireMenuFind();
		expect(left.container.querySelectorAll('[data-testid="find-bar"]')).toHaveLength(0);
		expect(right.container.querySelectorAll('[data-testid="find-bar"]')).toHaveLength(1);
		expect(screen.queryAllByTestId('find-bar')).toHaveLength(1);
	});

	it('focused が偽 → 真に変わった後に届いた menu_find は受ける(フォーカスを移してから Command + F)', async () => {
		const { rerender } = mountText(TXT_URI, false);
		await tick();
		await fireMenuFind();
		expect(screen.queryAllByTestId('find-bar')).toHaveLength(0);
		await rerender({ focused: true });
		await tick();
		await fireMenuFind();
		expect(screen.queryAllByTestId('find-bar')).toHaveLength(1);
	});
});
