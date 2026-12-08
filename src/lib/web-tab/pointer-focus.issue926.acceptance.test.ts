/**
 * Issue #926 の受け入れテスト — Web のタブのページの中を押したとき、フォーカスを移す先のグループ(純関数・unit プロジェクト)
 *
 * 不具合: 分割したとき、フォーカスしていないグループの Web のタブ(要件93)の**ページの中**をクリックしても、そのグループにフォーカスが
 * 移らない(要件92 契約11 の 6「グループのクリック」)。ページは子の WKWebView がクリックを取るので、MainArea の枠の
 * `onpointerdowncapture` に届かない。結果、Command + F・ズーム・Move Tab to New Window が前のグループのタブへ向く(要件92 契約15)。
 *
 * 見る AC: **AC-926-2** のうち「どのグループへ移すか(移さないか)」。Rust が押下を知らせ(acceptance_issue926.rs)、WebTabView が自分の
 * label の分だけ受け(src/components/WebTabView.issue926.wiring.test.ts)、+page.svelte がこの純関数の答えで `workspace.focusGroup` を呼ぶ
 * (pointer-focus.page-wiring.issue926.acceptance.test.ts)。
 *
 * ## 実装が満たす口(test-writer 決定 2026-12-07)
 *
 * ```ts
 * // --- 新規 src/lib/web-tab/pointer-focus.ts(純関数。Svelte の rune を使わない・Workspace を変えない)---
 * import type { GroupId, TabId, Workspace } from '$lib/layout/tabs';
 * /**
 *  * Web のタブ `tabId` のページの中(子の Web ビュー)が押された。フォーカスを移す先のグループ。
 *  * そのタブのあるグループがフォーカス中でなければ、そのグループの id。
 *  * null = 何もしない: すでにフォーカス中のグループのタブ(最大化中でも)・そのタブがどのグループにも無い。
 *  *\/
 * export function groupToFocusOnPointerDown(ws: Workspace, tabId: TabId): GroupId | null;
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-07)
 * - 答えは「移す先のグループ」だけにした(タブを表にする・最大化を解く、は答えに入れない)。フォーカス中のグループなら null なので、
 *   ページは何も呼ばない=フォーカス中のグループの中のタブの切り替え・最大化の解除は起きない
 * - フォーカスしていないグループへ移すときの後のこと(最大化が解ける・Explorer の選択が外れる)は、`workspace.focusGroup` の今の
 *   決まり(要件92 契約11 の 6・第4段 (af))のまま。HTML の枠を押したときと同じ
 * - 押されたタブがそのグループの表のタブかどうかは見ない(子の Web ビューは表のときしか見えない=要件93 契約8。HTML の枠の
 *   `focusFrom` も見ていない)。表でないタブの場合の答えは固定しない
 * - 置き場は `$lib/web-tab/`(`visibility.ts` と同じく `$lib/layout/tabs` の型を借りる)。代案= `$lib/layout/tabs.ts` に足す
 *   (tabs.ts の既存の口には触れない方を選んだ)
 */
import { describe, expect, test } from 'vitest';
import { leafOrder, splitGroup, toggleMaximize } from '$lib/layout/group-tree';
import { emptyWorkspace, focusGroup, newWebTab, openDocument, type GroupId, type TabId, type Workspace } from '$lib/layout/tabs';
import { groupToFocusOnPointerDown } from './pointer-focus';

const WEB = 'https://github.com/o/r';

/** 左 = 文書(表)・右 = Web のタブ(表)。割った直後なので、フォーカスは右。 */
function docAndWeb(): { ws: Workspace; left: GroupId; right: GroupId; docId: TabId; webId: TabId } {
	const doc = openDocument(emptyWorkspace(), 'file:///Users/x/a.md', 'replace', { isDirty: () => false });
	const left = doc.workspace.focused;
	const split = splitGroup(doc.workspace, left, 'right', { kind: 'web', url: WEB });
	expect(split.groupId).not.toBe(left);
	expect(split.workspace.focused).toBe(split.groupId);
	return { ws: split.workspace, left, right: split.groupId, docId: doc.tabId, webId: split.tabId };
}

/** 左 = 文書・右上 = Web(a)・右下 = Web(b)。フォーカスは右下。 */
function docAndTwoWebs(): { ws: Workspace; left: GroupId; upper: GroupId; lower: GroupId; webA: TabId; webB: TabId } {
	const base = docAndWeb();
	const split = splitGroup(base.ws, base.right, 'down', { kind: 'web', url: `${WEB}/issues` });
	expect(leafOrder(split.workspace.tree)).toHaveLength(3);
	return { ws: split.workspace, left: base.left, upper: base.right, lower: split.groupId, webA: base.webId, webB: split.tabId };
}

function deepFreeze<T>(value: T): T {
	if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
		Object.freeze(value);
		for (const v of Object.values(value as Record<string, unknown>)) deepFreeze(v);
	}
	return value;
}

describe('AC-926-2: フォーカスしていないグループの Web のタブのページを押したら、そのグループへ', () => {
	test('Issue の再現: 左(文書)にフォーカスがあるとき、右の Web のタブを押す → 右のグループ', () => {
		const { ws, left, right, webId } = docAndWeb();
		const onLeft = focusGroup(ws, left);
		expect(onLeft.focused).toBe(left);
		expect(groupToFocusOnPointerDown(onLeft, webId)).toBe(right);
	});

	test('3 つのグループ(入れ子の分割): どこにフォーカスがあっても、押したタブのあるグループを答える', () => {
		const { ws, left, upper, lower, webA, webB } = docAndTwoWebs();
		const cases: Array<{ focused: GroupId; tab: TabId; expected: GroupId | null }> = [
			{ focused: left, tab: webA, expected: upper },
			{ focused: left, tab: webB, expected: lower },
			{ focused: upper, tab: webB, expected: lower },
			{ focused: lower, tab: webA, expected: upper },
			{ focused: upper, tab: webA, expected: null },
			{ focused: lower, tab: webB, expected: null }
		];
		for (const c of cases) {
			const at = focusGroup(ws, c.focused);
			expect(at.focused, `focused ${c.focused}`).toBe(c.focused);
			expect(groupToFocusOnPointerDown(at, c.tab), `focused ${c.focused}, pressed ${c.tab}`).toBe(c.expected);
		}
	});

	test('答えを focusGroup に渡すと、フォーカスだけが移る(各グループの表のタブ・タブの集合・木は同じまま)', () => {
		const { ws, left, right, webId, docId } = docAndWeb();
		const before = focusGroup(ws, left);
		const target = groupToFocusOnPointerDown(before, webId);
		expect(target).toBe(right);
		const after = focusGroup(before, target as GroupId);
		expect(after.focused).toBe(right);
		expect(after.groups).toBe(before.groups);
		expect(after.tabs).toBe(before.tabs);
		expect(after.tree).toBe(before.tree);
		expect(after.groups[left].active).toBe(docId);
		expect(after.groups[right].active).toBe(webId);
	});
});

describe('AC-926-2: すでにフォーカス中のグループなら何もしない(null)', () => {
	test('フォーカス中のグループの Web のタブを押す → null', () => {
		const { ws, right, webId } = docAndWeb();
		expect(ws.focused).toBe(right);
		expect(groupToFocusOnPointerDown(ws, webId)).toBeNull();
	});

	test('グループが 1 つだけ(分割していない窓)→ null', () => {
		const web = newWebTab(emptyWorkspace(), WEB);
		expect(leafOrder(web.workspace.tree)).toHaveLength(1);
		expect(web.workspace.tabs[web.tabId].content.kind).toBe('web');
		expect(groupToFocusOnPointerDown(web.workspace, web.tabId)).toBeNull();
	});

	test('最大化中のグループ(フォーカス中)の Web のタブを押す → null(最大化を解く操作を呼ばせない)', () => {
		const { ws, right, webId } = docAndWeb();
		const maximized = toggleMaximize(ws);
		expect(maximized.maximized).toBe(right);
		expect(groupToFocusOnPointerDown(maximized, webId)).toBeNull();
	});

	test('どのグループにも無いタブ(閉じた後に届いた知らせ)→ null', () => {
		const { ws, left } = docAndWeb();
		for (const at of [ws, focusGroup(ws, left)]) {
			expect(groupToFocusOnPointerDown(at, 't999')).toBeNull();
			expect(groupToFocusOnPointerDown(at, '')).toBeNull();
		}
	});
});

describe('純関数: Workspace を変えない', () => {
	test('凍らせた Workspace でも答え、中身は変わらない', () => {
		const { ws, left, right, webId } = docAndWeb();
		const frozen = deepFreeze(focusGroup(ws, left));
		const snapshot = JSON.stringify(frozen);
		expect(groupToFocusOnPointerDown(frozen, webId)).toBe(right);
		expect(groupToFocusOnPointerDown(frozen, 't999')).toBeNull();
		expect(JSON.stringify(frozen)).toBe(snapshot);
	});
});
