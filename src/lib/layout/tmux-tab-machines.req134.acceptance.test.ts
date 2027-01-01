/**
 * 要件134 レビューの指摘1 — 窓の tmux のタブのマシンを Rust の見張りに知らせる(契約1・7・8 / AC-134-1・7・8)。unit プロジェクト。
 *
 * tmux のタブは初めて表になったときに attach する。Rust が付いているターミナルから見張るマシンを決めると、一度も表にしていない
 * タブのマシンが読まれず、ssh が切れてタブだけ残ると読み取りが止まる。そこで画面が、タブの中身からマシンを知らせる。
 *
 * ## 作り(test-writer の推奨。`tab-state.ts` と同じ= `getCurrentWindow().emit`。Tauri command・capability は足さない)
 * ```ts
 * // 新規 $lib/layout/tmux-tab-machines.ts(background-tabs.ts は Tauri の API を持たない純関数のまま)
 * export const TMUX_TAB_MACHINES_EVENT = 'tmux_tab_machines';               // Rust の TMUX_TAB_MACHINES_EVENT
 * export interface TmuxTabMachines { local: boolean; hosts: string[] }       // hosts は名前順・重なりなし
 * export function tmuxTabMachines(tabs: Workspace['tabs']): TmuxTabMachines; // attach したかは見ない
 * export function tmuxTabMachinesReporter(): (tabs: Workspace['tabs']) => void;
 * // payload = { label: <この窓>, local, hosts }。
 * // - 最初の 1 回は、tmux のタブが無くても必ず知らせる(reload の前のページの知らせが残っていても置き換わる)
 * // - 次からは、マシンが変わったときだけ
 * // - 1 つずつ送る。Rust の emit は async の command で順番が決まらないので、送り終わるまで待ち、最後の一覧だけを送る
 * // - 届かなかった(Tauri の外など)ときは投げない。知らせたことにもしない
 * ```
 * ページの配線= background-tabs.page-wiring.req134.acceptance.test.ts。
 *
 * 実装の前に赤になる理由: `./tmux-tab-machines` が無い。
 */
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const { win } = vi.hoisted(() => ({
	win: {
		label: 'vellis-2',
		outside: false,
		emit: (_event: string, _payload?: unknown): Promise<void> => Promise.resolve(),
	},
}));
vi.mock('@tauri-apps/api/window', () => ({
	getCurrentWindow: () => {
		if (win.outside) throw new Error('outside Tauri');
		return win;
	},
}));

import { TMUX_TAB_MACHINES_EVENT, tmuxTabMachines, tmuxTabMachinesReporter } from './tmux-tab-machines';
import { closeTab, emptyWorkspace, newTerminalTab, newWebTab, openDocument, type Workspace } from './tabs';
import { newContentTab, newTmuxTab, renameTmuxTabs } from './tmux-tabs';
import { parseWorkspaceSnapshot, serializeWorkspaceSnapshot } from './workspace-persist';

type Step = (ws: Workspace) => { workspace: Workspace };
const build = (...steps: Step[]) => steps.reduce((ws, step) => step(ws).workspace, emptyWorkspace());
const tmux = (session: string, host?: string): Step => (ws) => newTmuxTab(ws, session, host);
const doc: Step = (ws) => openDocument(ws, 'file:///a/b.md', 'replace', { isDirty: () => false });
const without = (ws: Workspace, session: string) =>
	closeTab(ws, Object.values(ws.tabs).find((tab) => tab.content.kind === 'tmux' && tab.content.session === session)!.id);
const settle = () => new Promise((done) => setTimeout(done, 0));

let sent: Array<{ event: string; payload: unknown }>;
const payloads = () => sent.map((s) => s.payload);
const told = (local: boolean, hosts: string[]) => ({ label: 'vellis-2', local, hosts });

beforeEach(() => {
	sent = [];
	win.outside = false;
	win.emit = async (event, payload) => {
		sent.push({ event, payload });
	};
});

describe('タブのマシン', () => {
	test('イベントの名前は Rust と同じ綴り', () => {
		expect(TMUX_TAB_MACHINES_EVENT).toBe('tmux_tab_machines');
		const rust = readFileSync(resolve(__dirname, '../../../src-tauri/src/background_tabs.rs'), 'utf-8');
		expect(rust).toMatch(/pub const TMUX_TAB_MACHINES_EVENT: &str = "tmux_tab_machines";/);
	});

	test('この Mac があるかと、host の一覧(名前順・1 回ずつ)', () => {
		const ws = build(tmux('a', 'studio'), tmux('b'), tmux('c', 'me@mini:2222'), tmux('d', 'studio'));
		expect(tmuxTabMachines(ws.tabs)).toEqual({ local: true, hosts: ['me@mini:2222', 'studio'] });
		expect(tmuxTabMachines(build(tmux('a', 'mini')).tabs)).toEqual({ local: false, hosts: ['mini'] });
	});

	test('tmux でないタブは数えない(契約8: tmux のタブが無い窓では読み取りを増やさない)', () => {
		const ws = build(doc, newTerminalTab, (w) => newWebTab(w, 'https://example.com/'), (w) =>
			newContentTab(w, { kind: 'claude-attach', sessionId: '029608b3', name: 'nightly' })
		);
		expect(tmuxTabMachines(ws.tabs)).toEqual({ local: false, hosts: [] });
		expect(tmuxTabMachines(emptyWorkspace().tabs)).toEqual({ local: false, hosts: [] });
	});

	test('控えから戻した、一度も表にしていないタブも数える', () => {
		const ws = build(tmux('dev', 'mini'), tmux('dev'), newTerminalTab);
		const restored = parseWorkspaceSnapshot(serializeWorkspaceSnapshot(ws, {}))!.workspace;
		expect(tmuxTabMachines(restored.tabs)).toEqual({ local: true, hosts: ['mini'] });
	});
});

describe('Rust への知らせ', () => {
	test('最初の 1 回は tmux のタブが無くても、この窓のラベルを付けて知らせる(前のページの一覧を残さない)', async () => {
		tmuxTabMachinesReporter()(build(doc).tabs);
		await settle();
		expect(sent).toEqual([{ event: TMUX_TAB_MACHINES_EVENT, payload: told(false, []) }]);
	});

	test('マシンが変わったときだけ知らせる(名前・枚数・並びが変わっただけでは送らない)', async () => {
		const report = tmuxTabMachinesReporter();
		const step = async (ws: Workspace) => {
			report(ws.tabs);
			await settle();
			return ws;
		};
		let ws = await step(build(tmux('a')));
		ws = await step(newTmuxTab(ws, 'b').workspace);
		ws = await step(renameTmuxTabs(ws, 'a', 'z'));
		ws = await step(doc(ws).workspace);
		expect(payloads()).toEqual([told(true, [])]);
		ws = await step(newTmuxTab(ws, 'a', 'studio').workspace);
		ws = await step(newTmuxTab(ws, 'm', 'mini').workspace);
		await step(build(tmux('m', 'mini'), tmux('a', 'studio'), tmux('b')));
		ws = await step(without(ws, 'a'));
		await step(emptyWorkspace());
		expect(payloads()).toEqual([
			told(true, []),
			told(true, ['studio']),
			told(true, ['mini', 'studio']),
			told(true, ['mini']),
			told(false, []),
		]);
	});

	test('1 つずつ送り、待つあいだに変わった分は最後の一覧だけを送る', async () => {
		const arrive: Array<() => void> = [];
		win.emit = (event, payload) => {
			sent.push({ event, payload });
			return new Promise((done) => arrive.push(done));
		};
		const report = tmuxTabMachinesReporter();
		report(build(tmux('a')).tabs);
		report(build(tmux('a', 'mini')).tabs);
		report(build(tmux('a', 'studio')).tabs);
		await settle();
		expect(payloads(), 'the first is still on its way').toEqual([told(true, [])]);
		arrive[0]();
		await settle();
		expect(payloads()).toEqual([told(true, []), told(false, ['studio'])]);
		// 待つあいだに元へ戻ったら、もう送らない。
		report(build(tmux('a', 'mini')).tabs);
		report(build(tmux('a', 'studio')).tabs);
		arrive[1]();
		await settle();
		expect(sent).toHaveLength(2);
	});

	test('届かなかった知らせは投げず、知らせたことにもしない', async () => {
		const works = win.emit;
		const report = tmuxTabMachinesReporter();
		const { tabs } = build(tmux('a', 'mini'));
		win.outside = true;
		expect(() => report(tabs)).not.toThrow();
		await settle();
		win.outside = false;
		win.emit = () => Promise.reject(new Error('no'));
		expect(() => report(tabs)).not.toThrow();
		await settle();
		expect(sent).toEqual([]);
		win.emit = works;
		report(tabs);
		await settle();
		expect(payloads()).toEqual([told(false, ['mini'])]);
	});
});
