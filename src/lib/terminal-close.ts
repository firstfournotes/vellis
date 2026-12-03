/**
 * ターミナルを閉じるときの確認(要件76 契約7・AC-76-21・AC-76-25)。
 *
 * タブを閉じる・窓を閉じるとき、閉じる対象の中に実行中(シェル以外のプロセスが前面=terminal_busy が true)のターミナルが
 * あるときだけ 1 回確認する。待っているだけのシェルは黙って閉じる。未保存の文書の確認(close-window.ts)より先に聞く。
 * close-window.ts は stores を import するので、ここでは `next` として受け取り、この部品を純粋に保つ。
 */
import { message } from '@tauri-apps/plugin-dialog';
import type { TabId } from '$lib/layout/tabs';

export const CLOSE_TERMINAL_TITLE = 'Close Terminal?';
export const CLOSE_TERMINAL_OK = 'Close';
export const CLOSE_TERMINAL_CANCEL = 'Cancel';

/** 本文。1 つなら this terminal・2 つ以上なら数で(前面のプロセスの名前は入れない)。 */
export function closeTerminalMessage(busy: number): string {
	return busy === 1
		? 'A process is still running in this terminal. Closing will end it.'
		: `Processes are still running in ${busy} terminals. Closing will end them.`;
}

export type TerminalBusyCheck = (tabId: TabId) => Promise<boolean>;
export type AskClose = (busy: number) => Promise<boolean>;

type CloseEvent = { preventDefault: () => void };
type DestroyableWindow = { destroy: () => Promise<void> };

/**
 * Close / Cancel の確認(warning)。確認は `message` 1 枚(要件#48 追補o・AC-769-1=`ask` は使わない)。
 * 答えが Close のときだけ true。Esc・想定外の答え・ダイアログが出せなかったときは閉じない(false)。
 */
export async function askToCloseTerminals(busy: number): Promise<boolean> {
	try {
		const answer = await message(closeTerminalMessage(busy), {
			title: CLOSE_TERMINAL_TITLE,
			kind: 'warning',
			buttons: { ok: CLOSE_TERMINAL_OK, cancel: CLOSE_TERMINAL_CANCEL }
		});
		return answer === CLOSE_TERMINAL_OK;
	} catch (err) {
		console.error('Close Terminal dialog failed; keeping the terminals', err);
		return false;
	}
}

/** 実行中のターミナルの数。isBusy の失敗は実行中でないと扱う(セッションが無い・もう終わった)。 */
async function countBusy(tabIds: readonly TabId[], isBusy: TerminalBusyCheck): Promise<number> {
	if (tabIds.length === 0) return 0;
	const answers = await Promise.all(tabIds.map((id) => isBusy(id).catch(() => false)));
	return answers.filter(Boolean).length;
}

/** 実行中が 0 なら聞かずに true。1 つ以上なら 1 回だけ聞いて答えを返す。 */
export async function confirmClosingTerminals(
	tabIds: readonly TabId[],
	isBusy: TerminalBusyCheck,
	askClose: AskClose = askToCloseTerminals
): Promise<boolean> {
	const busy = await countBusy(tabIds, isBusy);
	if (busy === 0) return true;
	return askClose(busy);
}

/**
 * 窓を閉じる要求: ターミナル → 未保存(next=close-window.ts の handleCloseRequested)の順。
 * 実行中が無ければ preventDefault せずに next に委ねる(Tauri が既定の閉じる動作を続ける)。あれば止めて聞き、Cancel なら
 * 何もしない。Close なら next を通し、next が止めなければ(未保存が無ければ)自分で destroy する。
 */
export async function handleCloseRequestedWithTerminals(
	event: CloseEvent,
	appWindow: DestroyableWindow,
	terminals: { tabIds: readonly TabId[]; isBusy: TerminalBusyCheck; askClose?: AskClose },
	next: (event: CloseEvent, appWindow: DestroyableWindow) => Promise<void>
): Promise<void> {
	const busy = await countBusy(terminals.tabIds, terminals.isBusy);
	if (busy === 0) {
		await next(event, appWindow);
		return;
	}
	event.preventDefault();
	if (!(await (terminals.askClose ?? askToCloseTerminals)(busy))) return;
	let prevented = false;
	await next({ preventDefault: () => (prevented = true) }, appWindow);
	if (!prevented) await appWindow.destroy();
}
