/**
 * Issue #926: Web のタブのページの中(子の Web ビュー)が押されたときに、フォーカスを移す先のグループ(純関数)。
 *
 * 子の Web ビューはアプリの HTML より上にあり、クリックを自分で取るので、MainArea の枠の `onpointerdowncapture`
 * (要件92 契約11 の 6「グループのクリック」)に届かない。Rust がネイティブで押下を拾って知らせ(`web_tab_pointer_down`)、
 * WebTabView が自分の分だけ受け、ページがこの答えで `workspace.focusGroup` を呼ぶ。
 */
import { groupOfTabId, type GroupId, type TabId, type Workspace } from '$lib/layout/tabs';

/**
 * Web のタブ `tabId` のページの中が押された。そのタブのあるグループがフォーカス中でなければ、そのグループの id。
 * null = 何もしない: すでにフォーカス中のグループのタブ(最大化中でも)・そのタブがどのグループにも無い。
 */
export function groupToFocusOnPointerDown(ws: Workspace, tabId: TabId): GroupId | null {
	const groupId = groupOfTabId(ws, tabId);
	if (groupId === undefined || groupId === ws.focused) return null;
	return groupId;
}
