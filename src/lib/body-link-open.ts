/**
 * 本文のリンクの左クリックの実行(Issue #401)。計画は `planBodyLinkClick`(src/lib/body-link-click.ts)。
 * 閲覧面(Viewer.svelte)と Markdown の面(MarkdownEditor.svelte)の両方から呼ぶ。
 *
 * - new-window → `new_window { path, root: 今の窓の root }`。失敗は alert(要件71 契約4)。null を返す
 * - open → `openForDisplay`(画像・pdf・動画・音声・3D は `open_binary_document`)で文書を取って返す。
 *   失敗は alert して null(今の文書は前のまま=要件71 契約2)。タブへ渡す(`workspace.openDocument`)のは呼ぶ側
 * - none → 何もせず null
 */
import { invoke } from '$lib/ipc';
import { openFileFailedMessage, openForDisplay } from '$lib/open-document';
import { openInNewWindowFailedMessage } from '$lib/open-in-new-window';
import type { BodyLinkClickPlan } from '$lib/body-link-click';
import { windowState, type DocumentPayload } from '../stores/window-state.svelte';

export async function openBodyLinkTarget(plan: BodyLinkClickPlan): Promise<DocumentPayload | null> {
	if (plan.kind === 'new-window') {
		try {
			await invoke('new_window', { path: plan.path, root: windowState.root });
		} catch (err) {
			alert(openInNewWindowFailedMessage(err));
		}
		return null;
	}
	if (plan.kind !== 'open') return null;
	try {
		return (await openForDisplay(plan.uri)) ?? null;
	} catch (err) {
		alert(openFileFailedMessage(err));
		return null;
	}
}
