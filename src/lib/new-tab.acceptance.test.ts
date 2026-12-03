/**
 * 要件92 第2段の受け入れテスト(docs/requirements/req-92.md)— File ▸ New Tab の購読(契約17 の 2・契約21)
 * (unit プロジェクト)
 *
 * **要件92 第2段で改めた(2026-11-30 由谷承認・docs/requirements/req-92.md「要件側更新の承認」)**: 本ファイルは要件62 の
 * 「新しいタブ=Rust の `new_tab` で窓を作り OS のタブバーへ加える」の受け入れ(AC-62-8〜10・14)だった。要件92 契約17 で
 * OS のタブをやめ、タブはアプリの中の部品になった。File ▸ New Tab(Command + T)は **フォーカス中のグループに空のタブを作り
 * Go to Path を開く**(契約17 の 2・(s) 確定)。空のタブを作るのは `$lib/layout/tabs` の `newEmptyTab`(tabs.acceptance.test.ts)、
 * ページの配線は tabs.page-wiring.acceptance.test.ts。ここに残るのはメニューのイベントの購読だけ。
 *
 * ## 確定契約(公開 API・implementer はこれに従う=test-writer 決定 2026-12-01)
 *
 * ```ts
 * // --- src/lib/new-tab.ts(書き換え)---
 * // Rust メニュー(menu.rs の MENU_NEW_TAB_EVENT)→ Webview の通知イベント名(前面の窓宛の emit_to。綴りは menu.rs と同じ)。
 * export const MENU_NEW_TAB_EVENT = 'menu_new_tab';
 * export type NewTabHandlers = {
 *   /** 発火のたびに呼ばれる(空のタブを作って Go to Path を開くのはページ)。 *\/
 *   onNewTab: () => void;
 * };
 * // $lib/events の listen で MENU_NEW_TAB_EVENT を 1 回購読し、発火ごとに onNewTab を呼ぶ。onNewTab の throw は外へ出さない
 * // (console.error に留める)。返り値は購読の解除関数。
 * export async function registerNewTabListener(handlers: NewTabHandlers): Promise<() => void>;
 * ```
 * 消えたもの: `NewTabSnapshot` / `NewTabArgs` / `planNewTab` / `openNewTab` / `newTabFailedMessage`(`invoke('new_tab')` は無い)。
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

vi.mock('$lib/events', () => ({ listen: vi.fn() }));

import { listen } from '$lib/events';
import * as newTab from './new-tab';
import { MENU_NEW_TAB_EVENT, registerNewTabListener } from './new-tab';

const listenMock = vi.mocked(listen);

type Handler = (event: { payload: unknown }) => void;
let handlers: Handler[] = [];
const unlisten = vi.fn();

beforeEach(() => {
	handlers = [];
	unlisten.mockClear();
	listenMock.mockReset();
	listenMock.mockImplementation(async (_name: string, handler: unknown) => {
		handlers.push(handler as Handler);
		return unlisten;
	});
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe('契約21: イベント名', () => {
	test("MENU_NEW_TAB_EVENT は 'menu_new_tab'(Rust の menu.rs と同じ綴り・そのまま残す)", () => {
		expect(MENU_NEW_TAB_EVENT).toBe('menu_new_tab');
	});

	test('OS のタブの経路(planNewTab / openNewTab / newTabFailedMessage)は無い(契約17 の 1)', () => {
		const exported = newTab as Record<string, unknown>;
		for (const gone of ['planNewTab', 'openNewTab', 'newTabFailedMessage']) {
			expect(exported[gone], gone).toBeUndefined();
		}
	});
});

describe('契約17 の 2: registerNewTabListener は購読して発火ごとに onNewTab を呼ぶ', () => {
	test('$lib/events の listen で MENU_NEW_TAB_EVENT を 1 回だけ購読する', async () => {
		await registerNewTabListener({ onNewTab: vi.fn() });
		expect(listenMock).toHaveBeenCalledTimes(1);
		expect(listenMock.mock.calls[0][0]).toBe(MENU_NEW_TAB_EVENT);
	});

	test('購読しただけでは onNewTab を呼ばない。発火するたびに 1 回ずつ', async () => {
		const onNewTab = vi.fn();
		await registerNewTabListener({ onNewTab });
		expect(onNewTab).not.toHaveBeenCalled();
		handlers[0]({ payload: null });
		handlers[0]({ payload: null });
		expect(onNewTab).toHaveBeenCalledTimes(2);
	});

	test('onNewTab が throw してもハンドラの外へ投げない', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		await registerNewTabListener({
			onNewTab: () => {
				throw new Error('boom');
			},
		});
		expect(() => handlers[0]({ payload: null })).not.toThrow();
		expect(error).toHaveBeenCalled();
	});

	test('返り値の解除関数で unlisten が呼ばれる', async () => {
		const off = await registerNewTabListener({ onNewTab: vi.fn() });
		expect(unlisten).not.toHaveBeenCalled();
		off();
		expect(unlisten).toHaveBeenCalledTimes(1);
	});
});

// ---------------------------------------------------------------------------
// AC-62-14 — 不変(契約11): capability と package.json は登録時点と同一
// 要件92 第2段・周回 2(2026-12-01・reviewer P3-6)で戻した: 第2段の書き換え(2026-11-30 由谷承認)は OS のタブの経路だけが範囲で、
// この 2 件(OS のタブと無関係な依存・capability の不変)は承認の範囲外だった。判定は eb92373 のまま。
// ---------------------------------------------------------------------------

const REPO_ROOT = resolve(__dirname, '../..');

describe('AC-62-14: capabilities/default.json と package.json は無改変(契約11)', () => {
	test('capabilities/default.json の permission 一覧が登録時点と同一', () => {
		const capability = JSON.parse(readFileSync(resolve(REPO_ROOT, 'src-tauri/capabilities/default.json'), 'utf-8')) as {
			permissions: Array<string | { identifier: string }>;
		};
		const identifiers = capability.permissions.map((p) => (typeof p === 'string' ? p : p.identifier));
		// 要件#62 登録時点(2026-09-23)の permission 一覧(この順)。追加も削除も並べ替えもしない。
		expect(identifiers).toEqual([
			'core:default',
			'opener:allow-open-url',
			'opener:allow-reveal-item-in-dir',
			'opener:allow-open-path',
			'dialog:default',
			'window-state:default',
			'core:window:allow-destroy',
			// 要件92 追補a で改めた(2026-12-01 由谷承認): タイトルバーの帯のドラッグに要る 1 行(要件92 追補a 契約11 の例外)
			'core:window:allow-start-dragging',
		]);
	});

	test('package.json の依存キーが登録時点と同一(runtime / dev とも)', () => {
		const pkg = JSON.parse(readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf-8')) as {
			dependencies: Record<string, string>;
			devDependencies: Record<string, string>;
		};
		// 要件#62 登録時点(2026-09-23)の依存(AC-59-14 と同じ固定方式)。
		expect(Object.keys(pkg.dependencies).sort()).toEqual(
			[
				// 要件74 第1段(2026-11-16・契約20 (am) 決定)= CodeMirror 6 の部品 6 つ(要件側更新=req-74.md 棚卸し 1)。
				'@codemirror/commands',
				'@codemirror/language',
				'@codemirror/language-data',
				'@codemirror/state',
				'@codemirror/view',
				'@lezer/highlight',
				'@shikijs/rehype',
				'@tauri-apps/api',
				'@tauri-apps/plugin-dialog',
				'@tauri-apps/plugin-opener',
				// 要件76 で改めた(2026-12-01 由谷承認): xterm.js 一式 5 つ=4 つ+addon-unicode11(契約19・起案時判断 (g)・絵文字の幅=2026-12-01 由谷承認)。
				'@xterm/addon-fit',
				'@xterm/addon-search',
				'@xterm/addon-unicode11',
				'@xterm/addon-webgl',
				'@xterm/xterm',
				// 要件74 第2段 2-5(2026-11-17 仮・契約20・棚卸し 1=承認済み (r)(as)): 撤去で hast-util-to-mdast を外した
				'mdast-util-to-markdown',
				'mdast-util-to-string',
				'mermaid',
				// 要件74 第2段 2-1(2026-11-17・仮の前提=判断 3 で prosemirror-schema-list を含む・契約20 (D))= ProseMirror の部品 9 つ(要件側更新=req-74.md 棚卸し 1)。
				'prosemirror-commands',
				'prosemirror-dropcursor',
				'prosemirror-gapcursor',
				'prosemirror-history',
				'prosemirror-inputrules',
				'prosemirror-keymap',
				'prosemirror-model',
				'prosemirror-schema-list',
				'prosemirror-state',
				'prosemirror-tables',
				'prosemirror-transform',
				'prosemirror-view',
				'rehype-parse',
				'rehype-raw',
				'rehype-sanitize',
				'rehype-stringify',
				'remark-gfm',
				'remark-parse',
				'remark-rehype',
				'three',
				'unified',
				'unist-util-visit',
			].sort()
		);
		expect(Object.keys(pkg.devDependencies).sort()).toEqual(
			[
				'@sveltejs/adapter-static',
				'@sveltejs/kit',
				'@sveltejs/vite-plugin-svelte',
				'@tauri-apps/cli',
				'@testing-library/svelte',
				'@testing-library/user-event',
				'@types/hast',
				'@types/mdast',
				'@types/node',
				'@types/three',
				'@wdio/cli',
				'@wdio/globals',
				'@wdio/local-runner',
				'@wdio/mocha-framework',
				'@wdio/spec-reporter',
				'expect-webdriverio',
				'happy-dom',
				'jsdom',
				'shiki',
				'svelte',
				'svelte-check',
				'tsx',
				'typescript',
				'vite',
				'vitest',
				'webdriverio',
			].sort()
		);
	});
});
