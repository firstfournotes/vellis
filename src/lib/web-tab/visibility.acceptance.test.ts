/**
 * 要件93(リモートリポジトリの Web ページを Main Area のタブで表示する)段階1 の受け入れテスト — 見せる・隠す
 * (docs/requirements/req-93.md・2026-12-03。unit プロジェクト)
 *
 * 見る AC: **AC-93-9**(契約8)。表のタブ・Dashboard・最小化・アプリの HTML の部品の開閉の組み合わせから、各 Web ビューの
 * 「見せる / 隠す」を純関数で決める。子の Web ビューは HTML より上に描かれるので、部品が Main Area の上に出ている間は隠す(契約8 の 2)。
 * ネイティブのメニュー・ダイアログは隠さない(契約8 の 4)ので、覆いの旗には入れない。
 *
 * ## 実装が満たす口(test-writer 決定 2026-12-03)
 *
 * ```ts
 * // --- 新規 src/lib/web-tab/visibility.ts(純関数。Svelte の rune を使わない)---
 * /** Web ビューの上に出ているもの(契約8 の 1・2)。true=出ている。 *\/
 * export interface WebCover {
 *   dashboard: boolean;    // Dashboard(要件83)を出している
 *   minimized: boolean;    // 窓が最小化されている
 *   contextMenu: boolean;  // 右クリックのメニュー(ツリー・本文=store contextMenu.open)
 *   tabMenu: boolean;      // タブの右クリックのメニュー(MainArea)
 *   goToPath: boolean;     // Go to Path の欄(要件60)
 *   dialog: boolean;       // HTML の確認の小窓(Close Others など)・設定などの小窓
 *   toast: boolean;        // トースト
 *   dragging: boolean;     // ドラッグ中のタブの影(要件92 第4段の後)
 * }
 * export const NO_COVER: Readonly<WebCover>;            // 全部 false
 * export function isCovered(cover: WebCover): boolean;  // どれか 1 つでも true
 * /**
 *  * 各 Web のタブの「見せる(true)/ 隠す(false)」。キーは web のタブだけ。
 *  * 見せる = そのタブがグループの表(group.active)で、覆いが無い。表でない・覆いがある → 隠す(読み直さない=隠すだけ)。
 *  * 分割(第3段)で複数のグループがあれば、各グループの表の web のタブがそれぞれ見える。
 *  *\/
 * export function webViewVisibility(ws: Workspace, cover: WebCover): Record<TabId, boolean>;
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-03)
 * - 「表」はフォーカス中のグループだけでなく、各グループの `active`(分割で並んだ 2 つの Web のタブは両方見える=契約1 の 3)
 * - 覆いの旗は 8 つに固定(契約8 の 2 の列挙 + 契約8 の 1 の Dashboard・最小化)。部品の矩形が重ならないもの(契約8 の 2 末尾)は
 *   旗を立てない側(ページ)の裁量なので、関数は旗の真偽だけを見る
 */
import { describe, expect, test } from 'vitest';
import { emptyWorkspace, newEmptyTab, newWebTab, openDocument, type Workspace } from '$lib/layout/tabs';
import { NO_COVER, isCovered, webViewVisibility, type WebCover } from './visibility';

const COVER_KEYS: (keyof WebCover)[] = ['dashboard', 'minimized', 'contextMenu', 'tabMenu', 'goToPath', 'dialog', 'toast', 'dragging'];

function cover(patch: Partial<WebCover>): WebCover {
	return { ...NO_COVER, ...patch };
}

/** 文書 → Web(表)→ 空、の 3 タブ。 */
function docWebEmpty(): { ws: Workspace; docId: string; webId: string; emptyId: string } {
	const doc = openDocument(emptyWorkspace(), 'file:///Users/x/a.md', 'replace', { isDirty: () => false });
	const w = newWebTab(doc.workspace, 'https://github.com/o/r');
	const e = newEmptyTab(w.workspace);
	// 表を Web に戻す。
	const g = e.workspace.groups[e.workspace.focused];
	const ws = { ...e.workspace, groups: { ...e.workspace.groups, [g.id]: { ...g, active: w.tabId } } };
	return { ws, docId: doc.tabId, webId: w.tabId, emptyId: e.tabId };
}

describe('AC-93-9 覆い(契約8 の 2)', () => {
	test('NO_COVER は 8 つの旗が全部 false', () => {
		expect(Object.keys(NO_COVER).sort()).toEqual([...COVER_KEYS].sort());
		expect(Object.values(NO_COVER).every((v) => v === false)).toBe(true);
		expect(isCovered(NO_COVER)).toBe(false);
	});

	test('どの旗が 1 つ立っても覆われている', () => {
		for (const key of COVER_KEYS) {
			expect(isCovered(cover({ [key]: true })), key).toBe(true);
		}
		expect(isCovered(cover({ contextMenu: true, toast: true }))).toBe(true);
	});
});

describe('AC-93-9 webViewVisibility(契約8 の 1・2)', () => {
	test('表の Web のタブで覆いが無ければ見せる。キーは web のタブだけ', () => {
		const { ws, webId, docId, emptyId } = docWebEmpty();
		const vis = webViewVisibility(ws, NO_COVER);
		expect(vis).toEqual({ [webId]: true });
		expect(vis).not.toHaveProperty(docId);
		expect(vis).not.toHaveProperty(emptyId);
	});

	test('別のタブが表なら隠す', () => {
		const { ws, webId, docId } = docWebEmpty();
		const g = ws.groups[ws.focused];
		const docFront = { ...ws, groups: { ...ws.groups, [g.id]: { ...g, active: docId } } };
		expect(webViewVisibility(docFront, NO_COVER)).toEqual({ [webId]: false });
	});

	test('Dashboard・最小化・HTML の部品のどれかが出ていれば隠し、閉じたら戻す', () => {
		const { ws, webId } = docWebEmpty();
		for (const key of COVER_KEYS) {
			expect(webViewVisibility(ws, cover({ [key]: true })), key).toEqual({ [webId]: false });
		}
		expect(webViewVisibility(ws, NO_COVER)).toEqual({ [webId]: true });
	});

	test('同じグループの 2 つの Web のタブは表の 1 つだけ見える', () => {
		const { ws, webId } = docWebEmpty();
		const second = newWebTab(ws, 'https://gitlab.com/g/r');
		expect(webViewVisibility(second.workspace, NO_COVER)).toEqual({ [webId]: false, [second.tabId]: true });
		const g = second.workspace.groups[second.workspace.focused];
		const firstFront = { ...second.workspace, groups: { ...second.workspace.groups, [g.id]: { ...g, active: webId } } };
		expect(webViewVisibility(firstFront, NO_COVER)).toEqual({ [webId]: true, [second.tabId]: false });
	});

	test('分割で並んだグループは、それぞれの表の Web のタブが見える(契約1 の 3)', () => {
		const ws: Workspace = {
			version: 1,
			tree: { type: 'split', direction: 'row', children: [{ type: 'group', group: 'g1' }, { type: 'group', group: 'g2' }], sizes: [0.5, 0.5] },
			groups: {
				g1: { id: 'g1', tabs: ['t1', 't2'], active: 't2' },
				g2: { id: 'g2', tabs: ['t3', 't4'], active: 't3' }
			},
			tabs: {
				t1: { id: 't1', content: { kind: 'document', uri: 'file:///Users/x/a.md' } },
				t2: { id: 't2', content: { kind: 'web', url: 'https://github.com/o/r' } },
				t3: { id: 't3', content: { kind: 'web', url: 'https://gitlab.com/g/r' } },
				t4: { id: 't4', content: { kind: 'web', url: 'https://github.com/o/r2' } }
			},
			focused: 'g1',
			nextId: 5
		};
		expect(webViewVisibility(ws, NO_COVER)).toEqual({ t2: true, t3: true, t4: false });
		expect(webViewVisibility(ws, cover({ dashboard: true }))).toEqual({ t2: false, t3: false, t4: false });
		expect(webViewVisibility({ ...ws, focused: 'g2' }, NO_COVER)).toEqual({ t2: true, t3: true, t4: false });
	});

	test('Web のタブが無ければ空。入力は変えない', () => {
		const ws = emptyWorkspace();
		const before = JSON.stringify(ws);
		expect(webViewVisibility(ws, NO_COVER)).toEqual({});
		expect(webViewVisibility(ws, cover({ toast: true }))).toEqual({});
		expect(JSON.stringify(ws)).toBe(before);
	});
});
