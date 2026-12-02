/**
 * 閉窓要求のハンドラ本体(要件#48 契約④・要件92 契約20)。
 *
 * `+page.svelte` は
 * `appWindow.onCloseRequested((event) => handleCloseRequested(event, appWindow))`
 * の形でこれを渡すだけにする — 判断はここ・購読の管理(unlisten)は +page 側。
 *
 * Tauri 2 の JS API は「JS リスナがあると OS の閉じる動作を止めて JS に委ね、
 * ハンドラが preventDefault しなければ自分で `destroy()` を呼ぶ」実装なので、
 * **未保存の文書が無ければ preventDefault を呼ばない**(=既定の閉じる動作に委ねる)。
 * あるときだけいったん止め、窓のタブの未保存の文書を `documentsNeedingConfirmation` で集めて文書ごとに確認し
 * (同じ文書のタブが 2 つあっても 1 回=契約12 の 4)、全部が進んでよいと決まったときだけ改めて閉じる。
 * 確認と保存の実体は `$lib/edit-guard`(保存が成功してから true)。
 */
import { confirmDiscardDocumentEdits } from '$lib/edit-guard';
import { documentsNeedingConfirmation } from '$lib/layout/tabs';
import { windowState } from '../stores/window-state.svelte';
import { workspace } from '../stores/workspace.svelte';

/** 窓を閉じる前に確認する文書(タブの並びの順。今の面の文書がどのタブにも無い形でも、dirty なら聞く)。 */
function unsavedDocumentsOfWindow(): string[] {
	const ws = workspace.state;
	const all = Object.values(ws.groups).flatMap((group) => group.tabs);
	const uris = documentsNeedingConfirmation(ws, all, (uri) => windowState.isDirty(uri));
	const face = windowState.fileEditor;
	if (face?.dirty && !uris.includes(face.uri)) uris.unshift(face.uri);
	return uris;
}

export async function handleCloseRequested(
	event: { preventDefault: () => void },
	appWindow: { destroy: () => Promise<void> }
): Promise<void> {
	const unsaved = unsavedDocumentsOfWindow();
	if (unsaved.length === 0) return;
	event.preventDefault();
	for (const uri of unsaved) {
		if (!(await confirmDiscardDocumentEdits(uri))) return;
	}
	await appWindow.destroy();
}
