/**
 * claude-attach のタブ(要件102 契約7 の 3・契約8)。中身は `{ kind: 'claude-attach', sessionId, name }`。
 *
 * - 開く: その id のタブがこの窓にあれば表にし(`findClaudeAttachTab`)、無ければ今のタブの右隣に作る(`newClaudeAttachTab`)
 * - つなげなかった(background のセッションが無くなっていた)タブは空のタブに戻す(`resetClaudeAttachTab`)
 * - 閉じるときの確認と Command + Q の「実行中」には数えない(`terminalTabs` は claude-attach を含まない=契約8 の 3)
 */
import type { TabId, Workspace } from './tabs';
import { newContentTab, resetTabOfKind, tabsOfKind } from './tmux-tabs';

/** Rust の `agent_panel::CLAUDE_ATTACH_GONE_ERROR` と同じ綴り(claude_attach_open の誤り)。 */
export const CLAUDE_ATTACH_GONE_ERROR = 'claude-attach: the background session is gone';

/** 契約8 の 5: 無くなっていた background のセッションの 1 行。 */
export function claudeAttachGoneMessage(name: string): string {
	return `Background session ${name} is no longer running.`;
}

/** claude_attach_open の誤り → 1 行。gone なら決まった 1 行、ほかは誤りの最初の行(前後の空白を除く)。 */
export function claudeAttachFailureMessage(error: string, name: string): string {
	if (error.includes(CLAUDE_ATTACH_GONE_ERROR)) return claudeAttachGoneMessage(name);
	return error.trim().split('\n')[0].trim();
}

/** 今のタブの右隣に claude-attach のタブを作って表にする。今のタブが空なら置き換える(newTmuxTab と同じ)。 */
export function newClaudeAttachTab(ws: Workspace, sessionId: string, name: string): { workspace: Workspace; tabId: TabId } {
	return newContentTab(ws, { kind: 'claude-attach', sessionId, name });
}

/** 窓の claude-attach のタブ(グループの並びの順)。tabIds を渡せばその中の claude-attach だけ(知らない id は無視)。 */
export function claudeAttachTabs(ws: Workspace, tabIds?: readonly TabId[]): TabId[] {
	return tabsOfKind(ws, 'claude-attach', tabIds);
}

/** sessionId が完全に等しい claude-attach のタブ。無ければ null。 */
export function findClaudeAttachTab(ws: Workspace, sessionId: string): TabId | null {
	if (sessionId.length === 0) return null;
	for (const id of claudeAttachTabs(ws)) {
		const content = ws.tabs[id].content;
		if (content.kind === 'claude-attach' && content.sessionId === sessionId) return id;
	}
	return null;
}

/** 契約8 の 5: つなげなかった claude-attach のタブを空のタブに戻す(id と並びは保つ)。知らない id・claude-attach でない → 同じ参照。 */
export function resetClaudeAttachTab(ws: Workspace, tabId: TabId): Workspace {
	return resetTabOfKind(ws, tabId, 'claude-attach');
}
