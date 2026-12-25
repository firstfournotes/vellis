/**
 * 要件130 の回帰テスト — 文書の窓のページ `src/routes/+page.svelte` を JSDOM に載せ、Help ▸ Keyboard Shortcuts(メニューのイベント)を
 * 受けたときに利用者から見える結果を確かめる(component プロジェクト)
 * (docs/requirements/req-130.md 契約1 の 3・契約2 の 1・6 / AC-130-2。仕上げの /verify・/code-review の 1 回目で見つかった不具合 3 件)
 *
 * ## 何を固定するか
 * - (A) 今のタブが空(起動時の Dashboard・root を渡して起動した直後・空のタブからの Go ▸ Dashboard)でも一覧が開く
 * - (B) reload の前のタブを戻したまま root を開けていない窓(Issue #1001: オフラインの ssh の root など。戻れない Dashboard)で一覧を開き、
 *   閉じる・ほかのタブや分割のグループを押しても、後ろの文書を開きに行かない・知らせ(alert)を出さない。root を選べば今までどおり文書が開く
 * - (C) 一覧がすでに表のときにもう一度選んでも、絞り込みの欄にフォーカスが入る
 *
 * ## 受け付ける形(作りは縛らない)
 * - 見るのは画面(DOM)と Rust へ渡った command と alert だけ。store の関数・印の変数・部品の props の名前は見ない
 * - (B) は「重ね表示の間はほかのタブを見せない」でも「タブを戻した窓では重ね表示を出さない」でも通る。見せないタブ・グループは、描かないか
 *   `hidden` の中に置く(JSDOM は部品の CSS を読まないので、CSS だけで隠したものは見えている扱いになる)
 * - (C) は要求の連番を部品に渡す形でも、部品の関数を呼ぶ形でも通る。隠れている間の focus() は実物の WebView では効かないので、
 *   `hidden` の外に出てからフォーカスが入ることまで見る
 *
 * ## 土台
 * Tauri の公式のモック(`@tauri-apps/api/mocks`)で invoke とイベントを差し替える。ページの部品はすべて本物。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/svelte';
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks';
import { emit, listen } from '@tauri-apps/api/event';

import Page from '../routes/+page.svelte';
import { workspace } from '../stores/workspace.svelte';
import { windowState } from '../stores/window-state.svelte';
import { emptyWorkspace, newEmptyTab, openDocument, type Workspace } from '$lib/layout/tabs';
import { splitGroup } from '$lib/layout/group-tree';
import { saveWorkspaceSnapshot } from '$lib/layout/workspace-persist';
import { saveSnapshot } from '$lib/reload-state';
import { MENU_CLOSE_TAB_EVENT, MENU_KEYBOARD_SHORTCUTS_EVENT } from '$lib/layout/tab-menu';
import { MENU_DASHBOARD_EVENT } from '$lib/dashboard';

const ROOT = 'file:///Users/a/work';
const DOC_A = `${ROOT}/a.md`;
const DOC_B = `${ROOT}/b.md`;
const DOC_C = `${ROOT}/c.md`;

type Args = Record<string, unknown>;
let calls: Array<{ cmd: string; args: Args }> = [];
let alerts: string[] = [];
/** init_window の needs_root_selection(引数なしの起動=真)。 */
let needsRootSelection = true;
/** init_window が失敗する(起動時引数の root を開けない)。 */
let initFails = false;
/** Rust の窓に root があるか。無い間は文書を開けない(本物と同じ)。 */
let rootOpen = false;

function answer(cmd: string, args: Args): unknown {
	switch (cmd) {
		case 'init_window':
			if (initFails) throw 'mac-mini: connection timed out';
			rootOpen = !needsRootSelection;
			return {
				window_id: 'main',
				root_uri: ROOT,
				entries: [],
				initial_path: null,
				version: '1.0.0',
				needs_root_selection: needsRootSelection,
				show_marks: false,
				show_changed: false,
				expanded_dirs: [],
				web_url: null,
				dashboard_machine: null
			};
		case 'get_build_info':
			return { version: '1.0.0', buildNumber: '1', buildTime: '', buildName: '', channel: 'release', flags: {} };
		case 'keyboard_shortcuts':
			return [{ title: 'File', items: [{ label: 'New Window', accelerator: 'CmdOrCtrl+N' }] }];
		case 'scan_recently_modified':
			return { generation: args.generation, files: [], folders: 0, truncated: false };
		case 'plugin:dialog|open':
			return '/Users/a/work';
		case 'set_root':
			rootOpen = true;
			return { root_uri: ROOT, entries: [], document_retained: false };
		case 'open_document':
			if (!rootOpen) throw 'no root is open';
			return { uri: args.uri, content: '# doc\n', modified: 1 };
		default:
			return cmd.startsWith('list_') ? [] : null;
	}
}

beforeEach(() => {
	calls = [];
	alerts = [];
	needsRootSelection = true;
	initFails = false;
	rootOpen = false;
	sessionStorage.clear();
	localStorage.clear();
	workspace.load(emptyWorkspace());
	windowState.clearDocument();
	windowState.root = '';
	vi.stubGlobal('alert', (message: string) => alerts.push(message));
	mockWindows('main');
	mockIPC(
		async (cmd, args) => {
			const given = (args ?? {}) as Args;
			calls.push({ cmd, args: given });
			return answer(cmd, given);
		},
		{ shouldMockEvents: true }
	);
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

const visible = (el: Element | null): boolean => el !== null && el.closest('[hidden]') === null;
const shortcutsShown = () => visible(document.querySelector('[data-testid="keyboard-shortcuts"]'));
const dashboardShown = () => visible(document.querySelector('.root-picker'));
const filterField = () => document.querySelector<HTMLInputElement>('[data-testid="keyboard-shortcuts-filter"]');
const textOf = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
const visibleTabs = () => [...document.querySelectorAll<HTMLElement>('[role="tab"]')].filter(visible);
/** 窓のタブ(全部のグループ)。 */
const allTabs = () => Object.values(workspace.state.tabs);
const shortcutsTabs = () => allTabs().filter((tab) => tab.content.kind === 'shortcuts');
const opened = () => calls.filter((c) => c.cmd === 'open_document').map((c) => c.args.uri);
const windowClosed = () => calls.some((c) => c.cmd === 'plugin:window|destroy' || c.cmd === 'plugin:window|close');
/** 待っている仕事(開く・閉じる・描き直し)が片付くまで。「起きないこと」を確かめる前に使う。 */
const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

/** ページを載せ、起動の最後の仕事(update_banner_ready の emit)まで待つ。 */
async function launch(): Promise<void> {
	let ready = false;
	await listen('update_banner_ready', () => (ready = true));
	render(Page, { props: { data: { theme: null } } });
	await waitFor(() => expect(ready).toBe(true), { timeout: 4_000 });
	await settle();
}

async function chooseKeyboardShortcuts(): Promise<void> {
	await emit(MENU_KEYBOARD_SHORTCUTS_EVENT);
	await settle();
}

describe('(A) 今のタブが空でも Help ▸ Keyboard Shortcuts で一覧が開く', () => {
	it('起動時の Dashboard(root をまだ選んでいない窓)から開く。閉じると Dashboard に戻り、窓は閉じない', async () => {
		await launch();
		expect(dashboardShown()).toBe(true);
		await chooseKeyboardShortcuts();
		expect(shortcutsShown()).toBe(true);
		expect(dashboardShown()).toBe(false);
		expect(document.activeElement).toBe(filterField());

		await emit(MENU_CLOSE_TAB_EVENT);
		await settle();
		expect(shortcutsShown()).toBe(false);
		expect(dashboardShown()).toBe(true);
		expect(windowClosed()).toBe(false);
	});

	it('root を渡して起動した直後(空のタブ 1 つ)から開く。空のタブを置き換え、2 回目もタブは増えない', async () => {
		needsRootSelection = false;
		await launch();
		expect(dashboardShown()).toBe(false);
		await chooseKeyboardShortcuts();
		expect(shortcutsShown()).toBe(true);
		expect(visibleTabs().map(textOf)).toEqual(['Keyboard Shortcuts']);
		await chooseKeyboardShortcuts();
		expect(visibleTabs().map(textOf)).toEqual(['Keyboard Shortcuts']);
	});

	it('空のタブが表のまま Go ▸ Dashboard を開いた窓から開く', async () => {
		needsRootSelection = false;
		await launch();
		await emit(MENU_DASHBOARD_EVENT);
		await settle();
		expect(dashboardShown()).toBe(true);
		await chooseKeyboardShortcuts();
		expect(dashboardShown()).toBe(false);
		expect(shortcutsShown()).toBe(true);
	});
});

describe('(B) タブを戻したまま root を開けていない窓(Issue #1001)では、一覧を抜けても後ろの文書を開きに行かない', () => {
	/** reload の前の控え: 左のグループに a.md(表)と b.md、`split` なら右のグループに c.md。 */
	function saveBefore(split: boolean) {
		const clean = { isDirty: () => false };
		let ws: Workspace = openDocument(emptyWorkspace(), DOC_A, 'replace', clean).workspace;
		const front = ws.groups[ws.focused].active;
		const group = ws.focused;
		ws = openDocument(newEmptyTab(ws).workspace, DOC_B, 'replace', clean).workspace;
		if (split) ws = openDocument(splitGroup(ws, group, 'right').workspace, DOC_C, 'replace', clean).workspace;
		ws = { ...ws, focused: group, groups: { ...ws.groups, [group]: { ...ws.groups[group], active: front } } };
		saveSnapshot({ rootUri: ROOT, docUri: DOC_A, expandedDirs: [] });
		saveWorkspaceSnapshot(ws, {});
	}

	async function launchOffline(split: boolean) {
		saveBefore(split);
		initFails = true;
		await launch();
		expect(dashboardShown()).toBe(true);
		const uris = allTabs().map((tab) => (tab.content.kind === 'document' ? tab.content.uri : tab.content.kind)).sort();
		expect(uris, '前提: タブの集合は戻っている').toEqual(split ? [DOC_A, DOC_B, DOC_C] : [DOC_A, DOC_B]);
		expect(opened(), '前提: 起動では文書を開かない').toEqual([]);
		expect(alerts).toEqual([]);
		await chooseKeyboardShortcuts();
		expectNothingOpened('一覧を開いた');
	}

	function expectNothingOpened(when: string) {
		expect(opened(), `${when}: 後ろの文書を開きに行かない`).toEqual([]);
		expect(alerts, `${when}: 開けなかった知らせを出さない`).toEqual([]);
	}

	it('Close Tab(Command + W)で閉じると Dashboard に戻るだけ。そのあと root を選ぶと、戻したタブの文書が開く', async () => {
		await launchOffline(false);
		// 重ね表示を出さない作りでは閉じるものが無い(Dashboard のまま)。
		if (shortcutsShown()) {
			await emit(MENU_CLOSE_TAB_EVENT);
			await settle();
			expect(shortcutsTabs()).toEqual([]);
		}
		expectNothingOpened('閉じた');
		expect(shortcutsShown()).toBe(false);
		expect(dashboardShown()).toBe(true);
		expect(windowClosed()).toBe(false);

		const pick = [...document.querySelectorAll('.root-picker button')].find((b) => textOf(b).startsWith('Select Folder'));
		expect(pick).toBeDefined();
		await fireEvent.click(pick!);
		await waitFor(() => expect(dashboardShown()).toBe(false));
		await settle();
		expect(alerts).toEqual([]);
		if (!shortcutsShown()) {
			const front = workspace.state.tabs[workspace.activeTabId].content;
			expect(front.kind).toBe('document');
			expect(opened(), '表のタブの文書を開く(空白のままにしない)').toContain(front.kind === 'document' ? front.uri : null);
		}
	});

	it('見えているタブの閉じるボタンで一覧を閉じても、文書を開きに行かない', async () => {
		await launchOffline(false);
		const id = shortcutsTabs()[0]?.id;
		const button = id === undefined ? null : document.querySelector(`[data-testid="tab-close-${id}"]`);
		if (visible(button)) await fireEvent.click(button!);
		await settle();
		expectNothingOpened('× で閉じた');
		expect(windowClosed()).toBe(false);
	});

	it.each([
		['タブが 1 列の窓', false],
		['左右に分けた窓', true]
	])('%s: 見えているほかのタブ・グループを押しても、文書を開きに行かない', async (_name, split) => {
		await launchOffline(split);
		for (const uri of split ? [DOC_A, DOC_B, DOC_C] : [DOC_A, DOC_B]) {
			await chooseKeyboardShortcuts();
			const tab = allTabs().find((t) => t.content.kind === 'document' && t.content.uri === uri);
			expect(tab, '戻したタブは無くさない').toBeDefined();
			const el = document.querySelector<HTMLElement>(`[data-testid="tab-${tab!.id}"]`);
			// 見せていないタブは利用者が押せない。
			if (!visible(el)) continue;
			await fireEvent.pointerDown(el!);
			await fireEvent.click(el!);
			await settle();
			expectNothingOpened(`${uri} のタブを押した`);
		}
		await chooseKeyboardShortcuts();
		for (const id of Object.keys(workspace.state.groups)) {
			const body = document.querySelector<HTMLElement>(`[data-testid="group-${id}"] .group-body`);
			if (!visible(body)) continue;
			await fireEvent.pointerDown(body!);
			await settle();
			expectNothingOpened(`グループ ${id} の中を押した`);
		}
	});
});

describe('(C) 一覧がすでに表のときも、もう一度選ぶと絞り込みの欄にフォーカスが入る', () => {
	/** 絞り込みの欄に、隠れていないときに入ったフォーカスの数(隠れている間の focus() は実物では効かない)。 */
	function countVisibleFocus(): () => number {
		let count = 0;
		filterField()!.addEventListener('focus', () => {
			if (visible(filterField())) count += 1;
		});
		return () => count;
	}

	it('フォーカスが一覧の外(Explorer など)にあるとき。何回でも', async () => {
		needsRootSelection = false;
		await launch();
		await emitUntilOpen();
		const focused = countVisibleFocus();
		const outside = document.createElement('button');
		document.body.append(outside);
		try {
			for (const n of [1, 2]) {
				outside.focus();
				expect(document.activeElement).toBe(outside);
				await chooseKeyboardShortcuts();
				expect(document.activeElement, `${n} 回目`).toBe(filterField());
				expect(focused()).toBe(n);
			}
			expect(shortcutsTabs()).toHaveLength(1);
		} finally {
			outside.remove();
		}
	});

	it('一覧を表にしたまま Go ▸ Dashboard を開いた窓で選ぶと、Dashboard が閉じて欄にフォーカスが入る', async () => {
		needsRootSelection = false;
		await launch();
		await emitUntilOpen();
		await emit(MENU_DASHBOARD_EVENT);
		await settle();
		expect(dashboardShown()).toBe(true);
		(document.activeElement as HTMLElement | null)?.blur();
		const focused = countVisibleFocus();
		await chooseKeyboardShortcuts();
		expect(shortcutsShown()).toBe(true);
		expect(document.activeElement).toBe(filterField());
		expect(focused(), 'Dashboard が閉じて見えるようになってから入る').toBeGreaterThan(0);
	});

	/** 文書を 1 つ開いた窓で一覧を開く(空のタブから開く (A) と切り分ける)。 */
	async function emitUntilOpen() {
		workspace.openDocument({ uri: DOC_A, content: '# a\n', modified: 1 }, 'replace');
		await settle();
		await chooseKeyboardShortcuts();
		expect(shortcutsShown()).toBe(true);
	}
});
