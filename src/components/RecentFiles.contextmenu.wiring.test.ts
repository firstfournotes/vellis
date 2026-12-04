/**
 * 要件92 追補b の受け入れテスト(docs/requirements/req-92.md「追補b」契約 1・Issue #897)— RECENT FILES の行の右クリックの配線
 * (component プロジェクト・`RecentFiles.svelte` と `ContextMenu.svelte` をページと同じ形で並べて JSDOM にマウントする=
 * RecentFiles.wiring.test.ts / ContextMenu.reload.wiring.test.ts の家風)
 *
 * 契約 1: RECENT FILES の行を右クリックすると、窓に 1 つの ContextMenu に **Open in New Tab**・**Open in New Window** を出す。
 * Open in New Tab → ページの `onOpenInNewTab(uri)`(= `openForDisplay` → `workspace.openDocument(doc, 'new-tab')`)、
 * Open in New Window → ページの `onOpenInNewWindow({ command: 'new-window', root: <今の root>, path: uri })`(= 今の Shift + クリックと同じ
 * `new_window { path, root }`)。純関数(項目列・計画)と置き場の走査は context-menu.req92b-recent-file.acceptance.test.ts。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-01)
 * - `RecentFiles.svelte` の行(`button.recent-files-row`)の `contextmenu` で `preventDefault` し、
 *   `contextMenu.openRecentFileAt(uri, rootUri, e.clientX, e.clientY)`(ストアに足す。`recentFile = { uri, root }`・entry は null)
 * - `ContextMenu.svelte` の `activate`: `contextMenu.recentFile` があれば `planRecentFileAction(id, uri, root)` の計画を今の分岐へ
 *   (new-tab → `onOpenInNewTab?.(path)`・new-window → `onOpenInNewWindow(plan)`)。メニューは実行の前に閉じる
 * - 行の左クリック(今のタブで開く・Command / Shift)は変えない(RecentFiles.wiring.test.ts の AC-64-16 がそのまま緑)
 *
 * ## 判定するもの
 * - 行の右クリック → 既定のメニューを止め・ストアが開き(entry / viewerUri / dashboardTarget は null・recentFile はその行と root)・
 *   `.context-menu` に Open in New Tab・Open in New Window の 2 つ(有効・区切り線なし)
 * - Open in New Tab → `onOpenInNewTab(uri)` が 1 回・閉じる・`onOpenInNewWindow` と行の `onOpened` は呼ばれない
 * - Open in New Window → `onOpenInNewWindow({ command: 'new-window', root: ROOT, path: uri })` が 1 回・閉じる
 * - 別の行を右クリックすると開き直し(`.context-menu` は 1 つ・計画は後の行)。Escape で閉じる。空白を含む URI も字面のまま。ssh の root でも同じ
 *
 * ## 判断の記録(test-writer 2026-12-01)
 * - 一覧の空白(行でないところ)の右クリックの振る舞いは固定しない(契約 1 は「行を右クリックすると」だけを言っている)
 * - `onOpenInNewTab` の中身(ページの実行列)はここでは spy。同じ列は Explorer.newtab.wiring.test.ts が見ている
 *
 * ## 実装前の見立て(赤の理由)
 * - 行に contextmenu の受け手が無く(ストアの `openRecentFileAt` も無い)、右クリックでメニューが開かない → 全件赤
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn() }));
vi.mock('$lib/edit-guard', () => ({ confirmDiscardEdits: vi.fn(async () => true) }));
vi.mock('@tauri-apps/plugin-opener', () => ({
	revealItemInDir: vi.fn(async () => undefined),
	openPath: vi.fn(async () => undefined),
	openUrl: vi.fn(async () => undefined),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({
	open: vi.fn(async () => null),
	ask: vi.fn(async () => false),
	message: vi.fn(async () => 'Cancel'),
}));

import { invoke } from '$lib/ipc';
import type { NewWindowAction } from '$lib/context-menu';
import RecentFiles from './RecentFiles.svelte';
import ContextMenu from './ContextMenu.svelte';
import { windowState } from '../stores/window-state.svelte';
import { workspace } from '../stores/workspace.svelte';
import { contextMenu } from '../stores/context-menu.svelte';
import { emptyWorkspace } from '$lib/layout/tabs';

const invokeMock = vi.mocked(invoke);

const ROOT = 'file:///Users/x/notes';
const MD = `${ROOT}/docs/spec/a.md`;
const TOP = `${ROOT}/plan.md`;
const SPACED = `${ROOT}/my docs/plan two.md`;
const SSH_ROOT = 'ssh://alice@host.example:22/srv/notes';
const SSH_MD = `${SSH_ROOT}/a.md`;

/** `list_recent_files` が返す一覧(Rust の鏡)。 */
let recent: string[] = [];

function installInvoke() {
	invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
		if (cmd === 'list_recent_files') return [...recent];
		if (cmd === 'open_document' || cmd === 'open_binary_document') return { uri: args?.uri, content: '', modified: null };
		if (cmd === 'new_window') return 'vellis-2';
		return null;
	});
}

const callsOf = (cmd: string) => invokeMock.mock.calls.filter((c) => c[0] === cmd);

async function settle() {
	for (let i = 0; i < 8; i++) await Promise.resolve();
	await tick();
}

type Handlers = {
	onOpenInNewTab: ReturnType<typeof vi.fn>;
	onOpenInNewWindow: ReturnType<typeof vi.fn>;
	onOpened: ReturnType<typeof vi.fn>;
};

/** ページと同じ形= RecentFiles と ContextMenu を並べてマウントし、行が描かれるまで待つ。 */
async function mountPageLike(rootUri = ROOT): Promise<Handlers> {
	const onOpened = vi.fn((_uri: string) => {});
	const onOpenInNewTab = vi.fn((_path: string) => {});
	const onOpenInNewWindow = vi.fn((_plan: NewWindowAction) => {});
	render(RecentFiles, { props: { rootUri, currentUri: null, onOpened } as never });
	render(ContextMenu, {
		props: {
			onDuplicateWindow: vi.fn(),
			onOpenInNewWindow,
			onOpenInNewTab,
			onReloadFile: vi.fn(),
			onReloadFolder: vi.fn(),
		},
	});
	await waitFor(() => expect(rows()).toHaveLength(recent.length));
	await settle();
	return { onOpenInNewTab, onOpenInNewWindow, onOpened };
}

const rows = () => screen.queryAllByTestId('recent-files-row') as HTMLElement[];
const row = (uri: string) => {
	const found = rows().find((r) => r.getAttribute('data-uri') === uri);
	if (!found) throw new Error(`row for ${uri} not rendered`);
	return found;
};
const menus = () => [...document.querySelectorAll<HTMLElement>('.context-menu')];
const menuItems = () => [...document.querySelectorAll<HTMLButtonElement>('.context-menu [role="menuitem"]')];
const labels = () => menuItems().map((b) => b.textContent?.trim());
const itemByLabel = (label: string) => {
	const found = menuItems().find((b) => b.textContent?.trim() === label);
	if (!found) throw new Error(`menu item "${label}" not found (have: ${labels().join(', ')})`);
	return found;
};

/** 右クリック(契約 1 の入口)。既定のメニューを止めたかを返す。 */
async function rightClick(el: HTMLElement, x = 30, y = 40): Promise<boolean> {
	const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: x, clientY: y });
	el.dispatchEvent(ev);
	await settle();
	return ev.defaultPrevented;
}

beforeEach(() => {
	recent = [MD, TOP, SPACED];
	installInvoke();
	workspace.load(emptyWorkspace());
	windowState.clearDocument();
	windowState.applyRoot(ROOT, [], false);
	vi.stubGlobal('alert', vi.fn());
});

afterEach(() => {
	contextMenu.close();
	cleanup();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

describe('追補b 契約 1 (#897): RECENT FILES の行の右クリック → Open in New Tab・Open in New Window', () => {
	it('行の右クリックで既定のメニューを止め、窓に 1 つの ContextMenu に 2 つの項目(有効・区切り線なし)が出る', async () => {
		await mountPageLike();

		const prevented = await rightClick(row(MD));

		expect(prevented, '既定(WebKit)のメニューを止める').toBe(true);
		expect(contextMenu.open).toBe(true);
		expect(contextMenu.entry, 'ツリーの行ではない').toBeNull();
		expect(contextMenu.viewerUri).toBeNull();
		expect(contextMenu.dashboardTarget).toBeNull();
		expect(contextMenu.recentFile).toEqual({ uri: MD, root: ROOT });
		expect(contextMenu.x).toBe(30);
		expect(contextMenu.y).toBe(40);
		expect(menus()).toHaveLength(1);
		expect(labels()).toEqual(['Open in New Tab', 'Open to the Side', 'Open in New Window']); // 要件92 第3段a で改めた(2026-11-30 由谷承認・契約8 の 3): Open to the Side が増えて 3 つ
		expect(menuItems().every((b) => !b.disabled)).toBe(true);
		expect(document.querySelectorAll('.context-menu [role="separator"]')).toHaveLength(0);
	});

	it('Open in New Tab → onOpenInNewTab(その行の URI) が 1 回・メニューは閉じる・新しい窓も行のクリックの経路も動かない', async () => {
		const h = await mountPageLike();
		await rightClick(row(MD));

		await fireEvent.click(itemByLabel('Open in New Tab'));
		await settle();

		expect(h.onOpenInNewTab).toHaveBeenCalledTimes(1);
		expect(h.onOpenInNewTab).toHaveBeenCalledWith(MD);
		expect(h.onOpenInNewWindow).not.toHaveBeenCalled();
		expect(h.onOpened, '行の左クリックの経路(今のタブで開く)は通らない').not.toHaveBeenCalled();
		expect(callsOf('open_document'), '開くのはページの onOpenInNewTab の仕事(ここは spy)').toHaveLength(0);
		expect(callsOf('new_window')).toHaveLength(0);
		expect(contextMenu.open).toBe(false);
		expect(contextMenu.recentFile).toBeNull();
		expect(menus()).toHaveLength(0);
	});

	it("Open in New Window → onOpenInNewWindow({ command: 'new-window', root: 今の root, path: URI }) が 1 回・閉じる(Shift + クリックと同じ root)", async () => {
		const h = await mountPageLike();
		await rightClick(row(MD));

		await fireEvent.click(itemByLabel('Open in New Window'));
		await settle();

		expect(h.onOpenInNewWindow).toHaveBeenCalledTimes(1);
		expect(h.onOpenInNewWindow).toHaveBeenCalledWith({ command: 'new-window', root: ROOT, path: MD });
		expect(h.onOpenInNewTab).not.toHaveBeenCalled();
		expect(h.onOpened).not.toHaveBeenCalled();
		expect(contextMenu.open).toBe(false);
		expect(menus()).toHaveLength(0);
	});

	it('空白を含む URI も字面のまま渡す(符号化しない)', async () => {
		const h = await mountPageLike();
		await rightClick(row(SPACED));
		await fireEvent.click(itemByLabel('Open in New Tab'));
		await settle();
		expect(h.onOpenInNewTab).toHaveBeenCalledWith(SPACED);

		await rightClick(row(SPACED));
		await fireEvent.click(itemByLabel('Open in New Window'));
		await settle();
		expect(h.onOpenInNewWindow).toHaveBeenCalledWith({ command: 'new-window', root: ROOT, path: SPACED });
	});

	it('別の行を右クリックすると開き直す(.context-menu は 1 つ・計画は後の行)', async () => {
		const h = await mountPageLike();
		await rightClick(row(MD));
		await rightClick(row(TOP), 50, 60);

		expect(menus()).toHaveLength(1);
		expect(contextMenu.recentFile).toEqual({ uri: TOP, root: ROOT });
		expect(labels()).toEqual(['Open in New Tab', 'Open to the Side', 'Open in New Window']); // 要件92 第3段a で改めた(2026-11-30 由谷承認・契約8 の 3): Open to the Side が増えて 3 つ

		await fireEvent.click(itemByLabel('Open in New Tab'));
		await settle();
		expect(h.onOpenInNewTab).toHaveBeenCalledTimes(1);
		expect(h.onOpenInNewTab).toHaveBeenCalledWith(TOP);
	});

	it('Escape で閉じる(項目は実行しない)', async () => {
		const h = await mountPageLike();
		await rightClick(row(MD));
		expect(contextMenu.open).toBe(true);

		await fireEvent.keyDown(window, { key: 'Escape' });
		await settle();

		expect(contextMenu.open).toBe(false);
		expect(menus()).toHaveLength(0);
		expect(h.onOpenInNewTab).not.toHaveBeenCalled();
		expect(h.onOpenInNewWindow).not.toHaveBeenCalled();
	});

	it('ssh の root でも同じ 2 つが有効で、root は今の窓の root のまま', async () => {
		recent = [SSH_MD];
		windowState.applyRoot(SSH_ROOT, [], false);
		const h = await mountPageLike(SSH_ROOT);

		await rightClick(row(SSH_MD));
		expect(labels()).toEqual(['Open in New Tab', 'Open to the Side', 'Open in New Window']); // 要件92 第3段a で改めた(2026-11-30 由谷承認・契約8 の 3): Open to the Side が増えて 3 つ
		expect(menuItems().every((b) => !b.disabled)).toBe(true);

		await fireEvent.click(itemByLabel('Open in New Window'));
		await settle();
		expect(h.onOpenInNewWindow).toHaveBeenCalledWith({ command: 'new-window', root: SSH_ROOT, path: SSH_MD });
	});

	it('行の左クリックは今どおり(今のタブで開き onOpened。右クリックの項目は呼ばれない)', async () => {
		const h = await mountPageLike();

		await fireEvent.click(row(MD));
		await waitFor(() => expect(h.onOpened).toHaveBeenCalledTimes(1));

		expect(callsOf('open_document')).toHaveLength(1);
		expect(windowState.currentDocument?.uri).toBe(MD);
		expect(h.onOpenInNewTab).not.toHaveBeenCalled();
		expect(h.onOpenInNewWindow).not.toHaveBeenCalled();
		expect(contextMenu.open).toBe(false);
	});
});
