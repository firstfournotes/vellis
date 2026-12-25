/**
 * Issue #1034 の受け入れテスト — 文書の検索バー(`Viewer.svelte` が document の capture で受けて `closeFind`)で、変換を取り消す
 * Escape(`isComposing: false`・`keyCode: 229`)では閉じない(component プロジェクト・Viewer を JSDOM にマウント。
 * Viewer.find.wiring.test.ts と同じ作り。あちらは SHA-256 で固定されているので、新しいファイルに書く)。
 *
 * ## 振る舞い(オーケストレーターの決定 2026-12-19。判定は `$lib/ime-key` の isImeKey にそろえる。方法は縛らない)
 * 1. `isComposing: false`・`keyCode: 229` の Escape では検索バーを閉じない(語も件数もそのまま)。preventDefault もしない
 * 2. ふつうの Escape(`keyCode: 27`、または keyCode の無い合成の Escape=`keyCode: 0`)では今までどおり閉じる
 * 3. 変換中(`isComposing: true`)の Escape では閉じない(今までどおり)
 *
 * **実装の前に赤になる理由**: Viewer の capture の受け手は `e.isComposing || findComposing` だけを見るので、keyCode 229 の Escape で
 * `closeFind` を呼び、preventDefault もする → 1 が赤。2・3 は今も緑。
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import { tick } from 'svelte';
import Viewer from './Viewer.svelte';
import { windowState, type DocumentPayload } from '../stores/window-state.svelte';
import { render as renderMarkdown } from '../markdown/renderer';
import type { SourceIndex } from '../markdown/types';

vi.mock('$lib/ipc', () => ({
	invoke: vi.fn(async () => null),
}));
vi.mock('@tauri-apps/plugin-opener', () => ({
	openUrl: vi.fn(async () => undefined),
	openPath: vi.fn(async () => undefined),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ ask: vi.fn(), message: vi.fn() }));
vi.mock('$lib/mermaid-mounter', () => ({
	mountMermaid: vi.fn(async () => undefined),
}));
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

const MD_URI = 'file:///Users/a/notes/zebra.md';
/** 'zebra'(大文字小文字無視)が 4 箇所。 */
const MD = ['# Zebra Title', '', 'Zebra crossing sees a **ZEBRA** daily.', '', '- zebra item', ''].join('\n');

let renderedMd: { html: string; index: SourceIndex };

beforeAll(async () => {
	const a = await renderMarkdown(MD, MD_URI);
	renderedMd = { html: a.html, index: a.index };
});

// --- Escape の形 ------------------------------------------------------------------------------------

type EscapeShape = { name: string; isComposing: boolean; keyCode: number | null };
const CANCELLING: EscapeShape = { name: 'keyCode 229・isComposing false(変換の取り消し)', isComposing: false, keyCode: 229 };
const PLAIN: EscapeShape = { name: 'keyCode 27(ふつうの Escape)', isComposing: false, keyCode: 27 };
const SYNTHETIC: EscapeShape = { name: 'keyCode 0(合成の Escape)', isComposing: false, keyCode: null };
const COMPOSING: EscapeShape = { name: 'isComposing true・keyCode 229(変換中)', isComposing: true, keyCode: 229 };

function escapeKey(shape: EscapeShape): KeyboardEvent {
	const event = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', isComposing: shape.isComposing, bubbles: true, cancelable: true, composed: true });
	if (shape.keyCode !== null) {
		const keyCode = shape.keyCode;
		Object.defineProperty(event, 'keyCode', { get: () => keyCode });
		Object.defineProperty(event, 'which', { get: () => keyCode });
	}
	return event;
}

async function press(target: Element, shape: EscapeShape): Promise<KeyboardEvent> {
	const event = escapeKey(shape);
	target.dispatchEvent(event);
	await settle();
	return event;
}

// --- 描画 ------------------------------------------------------------------------------------------

async function settle() {
	for (let i = 0; i < 8; i++) await Promise.resolve();
	await tick();
}

function mountMd() {
	const doc: DocumentPayload = { uri: MD_URI, content: MD, modified: 1 };
	windowState.setDocument(doc);
	return render(Viewer, {
		props: { document: doc, html: renderedMd.html, index: renderedMd.index, onRequestAddMark: vi.fn(), onToggleMarks: vi.fn(), marksOpen: false },
	});
}

const findBar = (container: HTMLElement) => container.querySelector('[data-testid="find-bar"]');
const findInput = (container: HTMLElement) => container.querySelector('[data-testid="find-input"]') as HTMLInputElement;
const countText = (container: HTMLElement) => (container.querySelector('[data-testid="find-count"]')?.textContent ?? '').trim();

/** ⌘F(`menu_find`)で検索バーを開き、語を入れる。 */
async function openFindWithQuery(container: HTMLElement) {
	await settle();
	const list = [...(menuHandlers.get('menu_find') ?? [])];
	expect(list.length, "Viewer listens to 'menu_find'").toBeGreaterThan(0);
	for (const handler of list) handler({ payload: undefined });
	await settle();
	expect(findBar(container), 'the find bar is open').not.toBeNull();
	await fireEvent.input(findInput(container), { target: { value: 'zebra' } });
	await settle();
	expect(countText(container)).toBe('1 of 4');
}

afterEach(() => {
	cleanup();
	windowState.clearDocument();
});

describe('Issue #1034: 文書の検索バーの Escape', () => {
	it('1: keyCode 229・isComposing false の Escape では検索バーを閉じない(件数もそのまま)。preventDefault もしない', async () => {
		const { container } = mountMd();
		await openFindWithQuery(container);
		const event = await press(findInput(container), CANCELLING);
		expect(findBar(container), 'the find bar stays open').not.toBeNull();
		expect(countText(container)).toBe('1 of 4');
		expect(event.defaultPrevented, 'the Escape is left to the IME').toBe(false);
	});

	it.each([PLAIN, SYNTHETIC])('2: $name では今までどおり検索バーを閉じる', async (shape) => {
		const { container } = mountMd();
		await openFindWithQuery(container);
		await press(findInput(container), shape);
		expect(findBar(container)).toBeNull();
	});

	it('3: 変換中(isComposing true)の Escape では閉じない', async () => {
		const { container } = mountMd();
		await openFindWithQuery(container);
		await press(findInput(container), COMPOSING);
		expect(findBar(container)).not.toBeNull();
	});
});
