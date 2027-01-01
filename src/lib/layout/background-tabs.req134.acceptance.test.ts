/**
 * 要件134(Background のセッションのタブの印)の受け入れテスト — 純関数(契約1・2・7・8・9 / AC-134-1・7・8・9)。
 *
 * ## 作り(test-writer の推奨。docs/requirements/req-134.md の契約から)
 * Rust の見張り(src-tauri/src/background_tabs.rs)がマシンごとに「選んでいるペインが Background のセッション」の名前を窓へ知らせる
 * (イベント `background_tabs`)。画面は知らせをマシンごとに覚え、タブの中身と照合するだけ。タブの中身には書かない。
 *
 * ```ts
 * // $lib/layout/background-tabs
 * export const BACKGROUND_TABS_EVENT = 'background_tabs';
 * export const BACKGROUND_SESSION_LABEL = 'Background session';
 * export interface BackgroundTabsPayload { host: string | null; sessions: string[] }   // host null = この Mac
 * export type BackgroundSessions = …;                 // マシン → 名前の集合(形は決めない)
 * export const NO_BACKGROUND_SESSIONS: BackgroundSessions;
 * export function withBackgroundSessions(known, payload: unknown): BackgroundSessions;  // そのマシンの分だけ置き換える。壊れた payload → 同じ参照
 * export function backgroundTabIds(tabs: Workspace['tabs'], known): Set<TabId>;
 * export function keepMachinesOf(known, tabs): BackgroundSessions;  // tmux のタブが無くなったマシンの分を忘れる(変わらなければ同じ参照)
 * ```
 *
 * 実装の前に赤になる理由: `./background-tabs` が無い。
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
	BACKGROUND_SESSION_LABEL,
	BACKGROUND_TABS_EVENT,
	NO_BACKGROUND_SESSIONS,
	backgroundTabIds,
	keepMachinesOf,
	withBackgroundSessions,
} from './background-tabs';
import { emptyWorkspace, newTerminalTab, newWebTab, openDocument, type TabId, type Workspace } from './tabs';
import { newContentTab, newTmuxTab, renameTmuxTabs } from './tmux-tabs';
import { serializeWorkspaceSnapshot } from './workspace-persist';

const clean = { isDirty: () => false };

/** タブを順に作り、名札 → id を返す。 */
function build(...steps: Array<[string, (ws: Workspace) => { workspace: Workspace; tabId?: TabId }]>) {
	let ws = emptyWorkspace();
	const ids: Record<string, TabId> = {};
	for (const [name, make] of steps) {
		const before = new Set(Object.keys(ws.tabs));
		const made = make(ws);
		ids[name] = made.tabId ?? Object.keys(made.workspace.tabs).find((id) => !before.has(id)) ?? Object.keys(made.workspace.tabs)[0];
		ws = made.workspace;
	}
	return { ws, ids };
}
const tmux = (session: string, host?: string) => (ws: Workspace) => newTmuxTab(ws, session, host);
const attach = (ws: Workspace) => newContentTab(ws, { kind: 'claude-attach', sessionId: '029608b3', name: 'nightly' });
const told = (...payloads: Array<{ host: string | null; sessions: string[] }>) =>
	payloads.reduce((known, payload) => withBackgroundSessions(known, payload), NO_BACKGROUND_SESSIONS);
const marked = (ws: Workspace, ids: Record<string, TabId>, known = NO_BACKGROUND_SESSIONS) => {
	const found = backgroundTabIds(ws.tabs, known);
	return Object.keys(ids).filter((name) => found.has(ids[name]));
};

describe('AC-134-9: 名前', () => {
	test('イベントの名前は Rust の BACKGROUND_TABS_EVENT と同じ綴り・説明は英語の Background session', () => {
		expect(BACKGROUND_TABS_EVENT).toBe('background_tabs');
		expect(BACKGROUND_SESSION_LABEL).toBe('Background session');
		const rust = readFileSync(resolve(__dirname, '../../../src-tauri/src/background_tabs.rs'), 'utf-8');
		expect(rust).toMatch(/pub const BACKGROUND_TABS_EVENT: &str = "background_tabs";/);
	});
});

describe('AC-134-1: Background のタブだけに印が付く', () => {
	test('知らせに名前のある tmux のタブと claude-attach のタブだけ。ほかの種類・ほかの名前には付かない', () => {
		const { ws, ids } = build(
			['doc', (w) => openDocument(w, 'file:///a/background.md', 'replace', clean)],
			['terminal', newTerminalTab],
			['web', (w) => newWebTab(w, 'https://example.com/')],
			['bg', tmux('bg')],
			['plain', tmux('plain')],
			['longer', tmux('bg-2')],
			['attach', attach],
		);
		expect(marked(ws, ids, told({ host: null, sessions: ['bg', 'a session without a tab'] }))).toEqual(['bg', 'attach']);
	});

	test('まだ何も知らされていない → tmux のタブは染めない。claude-attach のタブは読み取りを待たずに付く', () => {
		const { ws, ids } = build(['bg', tmux('bg')], ['attach', attach]);
		expect(marked(ws, ids)).toEqual(['attach']);
	});

	test('同じセッションのタブが 2 枚あれば両方に付く。入力は変えない', () => {
		const { ws, ids } = build(['one', tmux('bg')], ['two', tmux('bg')]);
		const before = JSON.stringify(ws);
		expect(marked(ws, ids, told({ host: null, sessions: ['bg'] }))).toEqual(['one', 'two']);
		expect(JSON.stringify(ws)).toBe(before);
	});
});

describe('AC-134-7: 知らせのたびに変わる', () => {
	test('付いて、別のセッションに移り、離れる', () => {
		const { ws, ids } = build(['a', tmux('a')], ['b', tmux('b')]);
		let known = told({ host: null, sessions: ['a'] });
		expect(marked(ws, ids, known)).toEqual(['a']);
		known = withBackgroundSessions(known, { host: null, sessions: ['b'] });
		expect(marked(ws, ids, known)).toEqual(['b']);
		known = withBackgroundSessions(known, { host: null, sessions: [] });
		expect(marked(ws, ids, known)).toEqual([]);
	});

	test('セッションの名前を変えたタブは、新しい名前の知らせで付く', () => {
		const { ws, ids } = build(['a', tmux('a')]);
		const renamed = renameTmuxTabs(ws, 'a', 'b');
		expect(marked(renamed, ids, told({ host: null, sessions: ['b'] }))).toEqual(['a']);
	});
});

describe('AC-134-8: マシンとセッションの名前の組で照合する', () => {
	const make = () => build(['mac', tmux('dev')], ['mini', tmux('dev', 'mini')], ['studio', tmux('dev', 'studio')]);

	test('同じ名前でも、知らせのマシンのタブだけに付く', () => {
		const { ws, ids } = make();
		expect(marked(ws, ids, told({ host: 'mini', sessions: ['dev'] }))).toEqual(['mini']);
		expect(marked(ws, ids, told({ host: null, sessions: ['dev'] }))).toEqual(['mac']);
	});

	test('1 つのマシンの知らせは、ほかのマシンの分に触れない', () => {
		const { ws, ids } = make();
		const known = told({ host: null, sessions: ['dev'] }, { host: 'mini', sessions: ['dev'] }, { host: 'studio', sessions: [] });
		expect(marked(ws, ids, known)).toEqual(['mac', 'mini']);
		expect(marked(ws, ids, withBackgroundSessions(known, { host: null, sessions: [] }))).toEqual(['mini']);
	});

	test('区切りの文字を含む名前・Object の持ち物と同じ名前でも取り違えない', () => {
		const { ws, ids } = build(['one', tmux('b/c', 'a')], ['two', tmux('c', 'a/b')], ['proto', tmux('constructor', '__proto__')], ['mac', tmux('constructor')]);
		expect(marked(ws, ids, told({ host: 'a', sessions: ['b/c'] }))).toEqual(['one']);
		expect(marked(ws, ids, told({ host: 'a/b', sessions: ['c'] }))).toEqual(['two']);
		expect(marked(ws, ids)).toEqual([]);
		expect(marked(ws, ids, told({ host: '__proto__', sessions: ['constructor'] }))).toEqual(['proto']);
	});
});

describe('AC-134-8: 読めなかった知らせで見た目を変えない', () => {
	test.each([
		['null', null],
		['文字列', 'background'],
		['sessions が無い', { host: null }],
		['sessions が配列でない', { host: null, sessions: 'a' }],
		['名前が文字列でない', { host: null, sessions: ['a', 3] }],
		['host が数', { host: 1, sessions: [] }],
	])('壊れた payload(%s)は前のまま(同じ参照)', (_name, payload) => {
		const known = told({ host: null, sessions: ['a'] });
		expect(withBackgroundSessions(known, payload)).toBe(known);
	});

	test('前の値を書き換えない(新しい値を返す)', () => {
		const { ws, ids } = build(['a', tmux('a')]);
		const known = told({ host: null, sessions: ['a'] });
		withBackgroundSessions(known, { host: null, sessions: [] });
		expect(marked(ws, ids, known)).toEqual(['a']);
		expect(marked(ws, ids, NO_BACKGROUND_SESSIONS)).toEqual([]);
	});
});

describe('契約8・起案の決め: tmux のタブが無くなったマシンの分は忘れる(開き直した直後は、次に読むまで染めない)', () => {
	test('タブの残るマシンの分だけ残す', () => {
		const known = told({ host: null, sessions: ['a'] }, { host: 'mini', sessions: ['a'] });
		const onlyMac = build(['a', tmux('a')]);
		const kept = keepMachinesOf(known, onlyMac.ws.tabs);
		const both = build(['mac', tmux('a')], ['mini', tmux('a', 'mini')]);
		expect(marked(both.ws, both.ids, kept)).toEqual(['mac']);
		const none = build(['terminal', newTerminalTab]);
		expect(marked(both.ws, both.ids, keepMachinesOf(known, none.ws.tabs))).toEqual([]);
	});

	test('忘れるものが無ければ同じ参照(effect を回し続けない)', () => {
		const { ws } = build(['mac', tmux('a')], ['mini', tmux('b', 'mini')]);
		const known = told({ host: null, sessions: ['a'] }, { host: 'mini', sessions: [] });
		expect(keepMachinesOf(known, ws.tabs)).toBe(known);
		expect(keepMachinesOf(NO_BACKGROUND_SESSIONS, ws.tabs)).toBe(NO_BACKGROUND_SESSIONS);
	});
});

describe('AC-134-8: 控えに書かない', () => {
	test('判断の前後で、窓の中身の控え(sessionStorage)は同じ文字列で、印のことを含まない', () => {
		const { ws, ids } = build(['bg', tmux('bg')], ['remote', tmux('bg', 'mini')], ['attach', attach]);
		const before = serializeWorkspaceSnapshot(ws, {});
		expect(marked(ws, ids, told({ host: null, sessions: ['bg'] }, { host: 'mini', sessions: ['bg'] }))).toEqual(['bg', 'remote', 'attach']);
		expect(serializeWorkspaceSnapshot(ws, {})).toBe(before);
		expect(before).not.toMatch(/background/i);
	});
});
