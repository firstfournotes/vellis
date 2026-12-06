/**
 * 要件92 第4段の受け入れテスト(docs/requirements/req-92.md 第4段「ツリーの項目を中央の端へ」・起案時判断 (ah)(ak)(am))—
 * **ツリーの行を掴むとドラッグのセッションが始まる**(component プロジェクト・JSDOM)。
 *
 * ## 確定契約(implementer はこれに従う=test-writer 決定 2026-12-04)
 * - ツリーの行(`button.explorer-item`・`title` = URI)の左ボタンの pointerdown の後、pointermove で 3px 以上動いたら
 *   `dragSession.start({ kind: 'tree', uri, entryKind: 'file' | 'dir' })`((am))。3px 未満ならセッション無し(クリック= 開く、はそのまま)
 * - Escape / pointercancel / 先の無いところで離す → セッションは null。開きはしない(`open_document` は呼ばれない)
 * - 右ボタンからは始まらない(右クリックのメニューのまま)
 * - 受ける側(MainArea の印・onDrop)は MainArea.drag.wiring.test.ts。落とした結果(開く・割る・ターミナルへ貼る)は
 *   ページの配線(drop.page-wiring.acceptance.test.ts)と純関数(drop.stage4.acceptance.test.ts)
 *
 * ## 判断の記録(test-writer 2026-12-04・推奨で進めた)
 * - フォルダの行もセッションを始める((ak) のフォルダのパスをターミナルへ落とすため)。フォルダを文書のグループに落としたときは
 *   何も起きない(ページが tree の dir を文書として開かない)
 *
 * ## 実装前の見立て(赤の理由)
 * - `src/stores/drag.svelte.ts` が無い → import で落ち、ファイル全体が赤
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('$lib/edit-guard', () => ({ confirmDiscardEdits: vi.fn(async () => true) }));
vi.mock('@tauri-apps/plugin-opener', () => ({
	openUrl: vi.fn(async () => undefined),
	openPath: vi.fn(async () => undefined),
	revealItemInDir: vi.fn(async () => undefined)
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ ask: vi.fn(async () => true), message: vi.fn(async () => undefined), open: vi.fn(async () => null) }));

import { invoke } from '$lib/ipc';
import Explorer from './Explorer.svelte';
import * as dragStore from '../stores/drag.svelte';
import { windowState, type Entry } from '../stores/window-state.svelte';
import { workspace } from '../stores/workspace.svelte';
import { contextMenu } from '../stores/context-menu.svelte';
import { emptyWorkspace } from '$lib/layout/tabs';

type Session = { readonly current: unknown; start(payload: unknown): void; end(): void };
const dragSession = (dragStore as unknown as { dragSession: Session }).dragSession;
const invokeMock = vi.mocked(invoke);

const ROOT = 'file:///Users/x/notes';
const FILE = `${ROOT}/plan.md`;
const DIR = `${ROOT}/sub`;
const entries: Entry[] = [
	{ uri: FILE, name: 'plan.md', kind: 'file' },
	{ uri: DIR, name: 'sub', kind: 'dir' }
];

const elementProto = Element.prototype as unknown as Record<string, unknown>;
if (typeof elementProto.setPointerCapture !== 'function') {
	elementProto.setPointerCapture = () => {};
	elementProto.releasePointerCapture = () => {};
	elementProto.hasPointerCapture = () => false;
}

type PointerType = 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel';
function pointer(el: Element, type: PointerType, x: number, y: number, extra: Record<string, unknown> = {}) {
	const Ctor = (globalThis as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? MouseEvent;
	const init: Record<string, unknown> = {
		bubbles: true,
		cancelable: true,
		composed: true,
		clientX: x,
		clientY: y,
		button: 0,
		buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1,
		pointerId: 1,
		pointerType: 'mouse',
		isPrimary: true,
		...extra
	};
	el.dispatchEvent(new Ctor(type, init as MouseEventInit));
}

function mountExplorer() {
	render(Explorer, { props: { root: ROOT, entries, selectedUri: undefined, onDuplicateWindow: vi.fn(), onOpenInNewWindow: vi.fn() } });
}
const fileRow = () => screen.getByTitle(FILE);
const dirRow = () => screen.getByTitle(DIR);
const callsOf = (cmd: string) => invokeMock.mock.calls.filter((c) => c[0] === cmd);

beforeEach(() => {
	invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
		if (cmd === 'open_document') return { uri: args?.uri, content: '', modified: null };
		if (cmd === 'list_recent_files') return [];
		return null;
	});
	workspace.load(emptyWorkspace());
	workspace.area = null;
	windowState.clearDocument();
	windowState.applyRoot(ROOT, entries, false);
});

afterEach(() => {
	dragSession?.end?.();
	contextMenu.close();
	cleanup();
	vi.clearAllMocks();
});

describe('(am) ツリーの行を 3px 動かすと tree のセッションが始まる', () => {
	it('ファイルの行: 2px → 無し・3px → { kind: tree, uri, entryKind: file }。open_document は呼ばれない', async () => {
		mountExplorer();
		const row = fileRow();
		pointer(row, 'pointerdown', 50, 10);
		pointer(row, 'pointermove', 52, 10);
		await tick();
		expect(dragSession.current).toBeNull();
		pointer(row, 'pointermove', 53, 10);
		await tick();
		expect(dragSession.current).toEqual({ kind: 'tree', uri: FILE, entryKind: 'file' });
		expect(callsOf('open_document')).toHaveLength(0);
	});
	it('フォルダの行 → entryKind: dir', async () => {
		mountExplorer();
		const row = dirRow();
		pointer(row, 'pointerdown', 50, 30);
		pointer(row, 'pointermove', 50, 34);
		await tick();
		expect(dragSession.current).toEqual({ kind: 'tree', uri: DIR, entryKind: 'dir' });
	});
	it('右ボタンからは始まらない', async () => {
		mountExplorer();
		const row = fileRow();
		pointer(row, 'pointerdown', 50, 10, { button: 2, buttons: 2 });
		pointer(row, 'pointermove', 80, 10, { buttons: 2 });
		await tick();
		expect(dragSession.current).toBeNull();
	});
});

describe('(am) 終わり: Escape・pointercancel・先の無いところで離す → セッション null・開かない', () => {
	it('Escape', async () => {
		mountExplorer();
		const row = fileRow();
		pointer(row, 'pointerdown', 50, 10);
		pointer(row, 'pointermove', 60, 10);
		await tick();
		expect(dragSession.current).not.toBeNull();
		await fireEvent.keyDown(document.body, { key: 'Escape' });
		await tick();
		expect(dragSession.current).toBeNull();
		pointer(row, 'pointerup', 60, 10);
		await tick();
		expect(callsOf('open_document')).toHaveLength(0);
	});
	it('pointercancel', async () => {
		mountExplorer();
		const row = fileRow();
		pointer(row, 'pointerdown', 50, 10);
		pointer(row, 'pointermove', 60, 10);
		await tick();
		pointer(row, 'pointercancel', 60, 10);
		await tick();
		expect(dragSession.current).toBeNull();
	});
	it('受ける側が無いところで離す(MainArea を置いていない)→ セッション null・open_document 無し', async () => {
		mountExplorer();
		const row = fileRow();
		pointer(row, 'pointerdown', 50, 10);
		pointer(row, 'pointermove', 400, 200);
		await tick();
		pointer(row, 'pointerup', 400, 200);
		await tick();
		expect(dragSession.current).toBeNull();
		expect(callsOf('open_document')).toHaveLength(0);
	});
	it('3px 未満で離してクリック → 開く(契約8 の 1 のまま)', async () => {
		mountExplorer();
		const row = fileRow();
		pointer(row, 'pointerdown', 50, 10);
		pointer(row, 'pointermove', 51, 10);
		pointer(row, 'pointerup', 51, 10);
		await fireEvent.click(row);
		await tick();
		await new Promise((r) => setTimeout(r, 0));
		expect(dragSession.current).toBeNull();
		expect(callsOf('open_document')).toHaveLength(1);
	});
});
