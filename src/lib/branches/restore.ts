/**
 * 要件96 契約6 の 5: 入れ替えの後の起動で、Rust の控え(`branches_startup` の restore)を sessionStorage へ入れる。
 * 入れたあとは今までの `loadSnapshot()` が読む(復元の経路を 2 本にしない)。壊れた控えで起動を壊さない。
 */
import { WORKSPACE_STORAGE_KEY, parseWorkspaceSnapshot } from '$lib/layout/workspace-persist';
import { RELOAD_STATE_STORAGE_KEY } from '$lib/reload-state';

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** workspace が読める文字列のときだけ書いて true。壊れた値・null・書けない → false(何も書かない)。 */
export function stageInstallRestore(storage: Pick<Storage, 'setItem'>, snapshot: unknown): boolean {
	if (!isRecord(snapshot)) return false;
	const { workspace, reloadState } = snapshot;
	if (typeof workspace !== 'string' || parseWorkspaceSnapshot(workspace) === null) return false;
	try {
		storage.setItem(WORKSPACE_STORAGE_KEY, workspace);
		if (typeof reloadState === 'string') storage.setItem(RELOAD_STATE_STORAGE_KEY, reloadState);
		return true;
	} catch {
		return false;
	}
}
