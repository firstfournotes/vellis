/**
 * 要件76(ターミナル)段階1 の受け入れテスト — 閉じる確認(AC-76-21・AC-76-25・契約7。unit プロジェクト)
 *
 * タブを閉じる・窓を閉じるとき、閉じる対象の中に**実行中**(シェル以外のプロセスが前面=terminal_busy が true)のターミナルが
 * あるときだけ 1 回確認する。待っているだけのシェルは黙って閉じる。同じ閉じる操作に未保存の文書もあるときは
 * **ターミナルの確認 → 未保存の確認**の順。`close-window.ts` の `handleCloseRequested` は無改変で、2 つをまとめるのは新しい関数
 * (ページがそれを `onCloseRequested` に渡す)。
 *
 * ## 確定契約(公開 API・implementer はこれに従う=test-writer 決定 2026-12-02)
 *
 * ```ts
 * // --- 新規 src/lib/terminal-close.ts ---
 * import { message } from '@tauri-apps/plugin-dialog';   // `ask` は import しない(AC-769-1=追補o「確認は message 1 枚」)
 * import type { TabId } from '$lib/layout/tabs';
 * export const CLOSE_TERMINAL_TITLE = 'Close Terminal?';
 * export const CLOSE_TERMINAL_OK = 'Close';
 * export const CLOSE_TERMINAL_CANCEL = 'Cancel';
 * /** 1 → 'A process is still running in this terminal. Closing will end it.'
 *  *  n → 'Processes are still running in <n> terminals. Closing will end them.' *\/
 * export function closeTerminalMessage(busy: number): string;
 * export type TerminalBusyCheck = (tabId: TabId) => Promise<boolean>;
 * export type AskClose = (busy: number) => Promise<boolean>;
 * /** message(closeTerminalMessage(busy), { title: CLOSE_TERMINAL_TITLE, kind: 'warning', buttons: { ok: CLOSE_TERMINAL_OK, cancel: CLOSE_TERMINAL_CANCEL } })
 *  *  を 1 回。答えが 'Close'(= CLOSE_TERMINAL_OK)のときだけ true。Cancel・Esc・想定外の値・ダイアログの失敗(reject)は false
 *  *  (聞けなかったものを「閉じてよい」とは取らない=追補k と同じ)。 *\/
 * export async function askToCloseTerminals(busy: number): Promise<boolean>;
 * /** tabIds の中の実行中のターミナルを数え、0 なら聞かずに true。1 つ以上なら 1 回だけ聞いて答えを返す。
 *  *  isBusy の失敗(reject)は「実行中でない」と扱う(セッションが無い・もう終わった)。 *\/
 * export async function confirmClosingTerminals(tabIds: readonly TabId[], isBusy: TerminalBusyCheck, askClose?: AskClose): Promise<boolean>;
 * /** 窓を閉じる要求: ターミナル → 未保存(next = close-window.ts の handleCloseRequested)の順。
 *  *  実行中が無ければ preventDefault せずに next に委ねる。あれば preventDefault して聞き、Cancel なら何もしない。
 *  *  Close なら next を通し(未保存の確認)、next が止めなければ(preventDefault を呼ばなければ)自分で destroy する。 *\/
 * export async function handleCloseRequestedWithTerminals(
 *   event: { preventDefault: () => void },
 *   appWindow: { destroy: () => Promise<void> },
 *   terminals: { tabIds: readonly TabId[]; isBusy: TerminalBusyCheck; askClose?: AskClose },
 *   next: (event: { preventDefault: () => void }, appWindow: { destroy: () => Promise<void> }) => Promise<void>
 * ): Promise<void>;
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-02)
 * - 文言に前面のプロセスの名前(本文の `(<name>)`)は入れない。terminal_busy は真偽だけを返し、名前を返す口を足さない
 *   (AC-76-7 の判定=プロセスグループの違い)。複数なら数で言う
 * - `next` は引数で渡す(close-window.ts を import しない)。close-window.ts は stores を import するので、ここを純粋に保つと
 *   unit プロジェクトで素直に判定できる。ページが `handleCloseRequested` を渡す
 * - 確認のダイアログは `message` 1 枚(`buttons: { ok: 'Close', cancel: 'Cancel' }`・kind warning)。最初は `ask` の 2 択で書いたが、
 *   AC-769-1(src/ の実装は plugin-dialog の `ask` を import しない。`ask` を持たないモックが黙って cancel に落ちる弱さ=#769)と
 *   ぶつかるため、オーケストレーターの決定(2026-12-02)で追補o・edit-guard と同じ `message` に揃えた。答えは押されたボタンの文言で、
 *   'Close' のときだけ true。ダイアログの失敗(reject)は false(追補k: 聞けなかったものを「進んでよい」とは取らない)
 * - このモックの工場は `message` だけを持つ(AC-769-2)。実装が `ask` を使うと、モックに無い export を踏んで赤になる
 */
import { beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('@tauri-apps/plugin-dialog', () => ({ message: vi.fn() }));

import { message } from '@tauri-apps/plugin-dialog';
import {
	CLOSE_TERMINAL_CANCEL,
	CLOSE_TERMINAL_OK,
	CLOSE_TERMINAL_TITLE,
	askToCloseTerminals,
	closeTerminalMessage,
	confirmClosingTerminals,
	handleCloseRequestedWithTerminals,
} from './terminal-close';

/** CJK を含まない=英語の判定(要件#51 の走査と同じ考え方)。 */
const CJK = /[　-ヿ㐀-鿿豈-﫿＀-￯]/;

const busyOf = (busy: readonly string[]) => vi.fn(async (tabId: string) => busy.includes(tabId));

beforeEach(() => {
	vi.mocked(message).mockReset();
});

const expectedDialogOptions = {
	title: CLOSE_TERMINAL_TITLE,
	kind: 'warning',
	buttons: { ok: CLOSE_TERMINAL_OK, cancel: CLOSE_TERMINAL_CANCEL },
};

// ---------------------------------------------------------------------------
// AC-76-25 — 文言(英語・値で固定)
// ---------------------------------------------------------------------------

describe('AC-76-25 閉じる確認の文言(契約7・英語・値で固定)', () => {
	test('題・ボタン', () => {
		expect(CLOSE_TERMINAL_TITLE).toBe('Close Terminal?');
		expect(CLOSE_TERMINAL_OK).toBe('Close');
		expect(CLOSE_TERMINAL_CANCEL).toBe('Cancel');
	});

	test('本文: 1 つなら this terminal・2 つ以上なら数で', () => {
		expect(closeTerminalMessage(1)).toBe('A process is still running in this terminal. Closing will end it.');
		expect(closeTerminalMessage(2)).toBe('Processes are still running in 2 terminals. Closing will end them.');
		expect(closeTerminalMessage(5)).toBe('Processes are still running in 5 terminals. Closing will end them.');
	});

	test('どれも CJK を含まない', () => {
		for (const s of [CLOSE_TERMINAL_TITLE, CLOSE_TERMINAL_OK, CLOSE_TERMINAL_CANCEL, closeTerminalMessage(1), closeTerminalMessage(3)]) {
			expect(CJK.test(s), s).toBe(false);
		}
	});

	test('askToCloseTerminals は plugin-dialog の message を 1 回(本文・題・warning・buttons { ok: Close, cancel: Cancel })。Close なら true', async () => {
		vi.mocked(message).mockResolvedValueOnce('Close');
		await expect(askToCloseTerminals(1)).resolves.toBe(true);
		expect(message).toHaveBeenCalledTimes(1);
		expect(message).toHaveBeenCalledWith(closeTerminalMessage(1), expectedDialogOptions);
	});

	test('Cancel なら false。本文は数に合わせる', async () => {
		vi.mocked(message).mockResolvedValueOnce('Cancel');
		await expect(askToCloseTerminals(2)).resolves.toBe(false);
		expect(message).toHaveBeenCalledTimes(1);
		expect(vi.mocked(message).mock.calls[0][0]).toBe(closeTerminalMessage(2));
		expect(vi.mocked(message).mock.calls[0][1]).toEqual(expectedDialogOptions);
	});

	test("答えが 'Close' 以外(Esc・想定外の値)なら false", async () => {
		vi.mocked(message).mockResolvedValueOnce('Ok' as never);
		await expect(askToCloseTerminals(1)).resolves.toBe(false);
		vi.mocked(message).mockResolvedValueOnce(undefined as never);
		await expect(askToCloseTerminals(1)).resolves.toBe(false);
	});

	test('ダイアログが失敗(reject)したら false(閉じない)。例外は外へ出さない', async () => {
		vi.mocked(message).mockRejectedValueOnce(new Error('no dialog'));
		await expect(askToCloseTerminals(1)).resolves.toBe(false);
	});
});

// ---------------------------------------------------------------------------
// AC-76-21 — 実行中のときだけ 1 回確認する
// ---------------------------------------------------------------------------

describe('AC-76-21 confirmClosingTerminals: 実行中のターミナルがあるときだけ 1 回聞く', () => {
	test('ターミナルが無い → true。isBusy も ask も呼ばない', async () => {
		const isBusy = busyOf([]);
		const askClose = vi.fn(async () => false);
		await expect(confirmClosingTerminals([], isBusy, askClose)).resolves.toBe(true);
		expect(isBusy).not.toHaveBeenCalled();
		expect(askClose).not.toHaveBeenCalled();
	});

	test('待っているだけのシェル(busy = false)→ 黙って true。ask は呼ばない', async () => {
		const isBusy = busyOf([]);
		const askClose = vi.fn(async () => false);
		await expect(confirmClosingTerminals(['t4', 't5'], isBusy, askClose)).resolves.toBe(true);
		expect(isBusy).toHaveBeenCalledTimes(2);
		expect(askClose).not.toHaveBeenCalled();
	});

	test('1 つ実行中 → askClose(1) を 1 回。Close(true)なら true', async () => {
		const askClose = vi.fn(async () => true);
		await expect(confirmClosingTerminals(['t4', 't5'], busyOf(['t5']), askClose)).resolves.toBe(true);
		expect(askClose).toHaveBeenCalledTimes(1);
		expect(askClose).toHaveBeenCalledWith(1);
	});

	test('2 つ実行中 → askClose(2) を 1 回(ターミナルごとに聞かない)。Cancel(false)なら false', async () => {
		const askClose = vi.fn(async () => false);
		await expect(confirmClosingTerminals(['t4', 't5', 't6'], busyOf(['t4', 't6']), askClose)).resolves.toBe(false);
		expect(askClose).toHaveBeenCalledTimes(1);
		expect(askClose).toHaveBeenCalledWith(2);
	});

	test('askClose を省くと plugin-dialog の message で聞く(Cancel → false・Close → true)', async () => {
		vi.mocked(message).mockResolvedValueOnce('Cancel');
		await expect(confirmClosingTerminals(['t4'], busyOf(['t4']))).resolves.toBe(false);
		expect(message).toHaveBeenCalledTimes(1);
		expect(vi.mocked(message).mock.calls[0][1]).toMatchObject({ title: CLOSE_TERMINAL_TITLE, buttons: { ok: 'Close', cancel: 'Cancel' } });
		vi.mocked(message).mockResolvedValueOnce('Close');
		await expect(confirmClosingTerminals(['t4'], busyOf(['t4']))).resolves.toBe(true);
	});
});

describe('AC-76-21 handleCloseRequestedWithTerminals: 窓を閉じる要求はターミナル → 未保存の順', () => {
	function harness(busy: readonly string[], answer: boolean) {
		const preventDefault = vi.fn();
		const destroy = vi.fn(async () => undefined);
		const askClose = vi.fn(async () => answer);
		const event = { preventDefault };
		const appWindow = { destroy };
		return { preventDefault, destroy, askClose, event, appWindow, isBusy: busyOf(busy) };
	}

	test('実行中が無い → preventDefault を呼ばず、同じ event と appWindow で next に委ねる(未保存の確認は next=handleCloseRequested)', async () => {
		const h = harness([], true);
		const next = vi.fn(async () => undefined);
		await handleCloseRequestedWithTerminals(h.event, h.appWindow, { tabIds: ['t4'], isBusy: h.isBusy, askClose: h.askClose }, next);
		expect(h.preventDefault).not.toHaveBeenCalled();
		expect(h.askClose).not.toHaveBeenCalled();
		expect(next).toHaveBeenCalledTimes(1);
		expect(next).toHaveBeenCalledWith(h.event, h.appWindow);
		expect(h.destroy).not.toHaveBeenCalled();
	});

	test('ターミナルのタブが無い → 同じく next に委ねる(isBusy は呼ばない)', async () => {
		const h = harness([], true);
		const next = vi.fn(async () => undefined);
		await handleCloseRequestedWithTerminals(h.event, h.appWindow, { tabIds: [], isBusy: h.isBusy, askClose: h.askClose }, next);
		expect(h.isBusy).not.toHaveBeenCalled();
		expect(h.preventDefault).not.toHaveBeenCalled();
		expect(next).toHaveBeenCalledTimes(1);
	});

	test('実行中あり → preventDefault して 1 回聞く。Cancel なら next も destroy も呼ばない(窓は残る)', async () => {
		const h = harness(['t4'], false);
		const next = vi.fn(async () => undefined);
		await handleCloseRequestedWithTerminals(h.event, h.appWindow, { tabIds: ['t4', 't5'], isBusy: h.isBusy, askClose: h.askClose }, next);
		expect(h.preventDefault).toHaveBeenCalledTimes(1);
		expect(h.askClose).toHaveBeenCalledTimes(1);
		expect(h.askClose).toHaveBeenCalledWith(1);
		expect(next).not.toHaveBeenCalled();
		expect(h.destroy).not.toHaveBeenCalled();
	});

	test('実行中あり → Close → next(未保存の確認)を通し、next が止めなければ destroy を 1 回', async () => {
		const h = harness(['t4', 't5'], true);
		const order: string[] = [];
		h.askClose.mockImplementation(async () => {
			order.push('terminal');
			return true;
		});
		const next = vi.fn(async () => {
			order.push('unsaved');
		});
		h.destroy.mockImplementation(async () => {
			order.push('destroy');
		});
		await handleCloseRequestedWithTerminals(h.event, h.appWindow, { tabIds: ['t4', 't5'], isBusy: h.isBusy, askClose: h.askClose }, next);
		expect(h.askClose).toHaveBeenCalledWith(2);
		expect(next).toHaveBeenCalledTimes(1);
		expect(h.destroy).toHaveBeenCalledTimes(1);
		expect(order).toEqual(['terminal', 'unsaved', 'destroy']);
	});

	test('実行中あり → Close → next が preventDefault した(未保存の確認を自分で進める)→ ここでは destroy しない', async () => {
		const h = harness(['t4'], true);
		const next = vi.fn(async (event: { preventDefault: () => void }) => {
			event.preventDefault();
		});
		await handleCloseRequestedWithTerminals(h.event, h.appWindow, { tabIds: ['t4'], isBusy: h.isBusy, askClose: h.askClose }, next);
		expect(next).toHaveBeenCalledTimes(1);
		expect(h.destroy).not.toHaveBeenCalled();
	});

	test('isBusy が失敗(reject)したターミナルは実行中でないと扱う(確認なしで進む)', async () => {
		const h = harness([], true);
		const isBusy = vi.fn(async () => {
			throw new Error('no session');
		});
		const next = vi.fn(async () => undefined);
		await handleCloseRequestedWithTerminals(h.event, h.appWindow, { tabIds: ['t4'], isBusy, askClose: h.askClose }, next);
		expect(h.askClose).not.toHaveBeenCalled();
		expect(h.preventDefault).not.toHaveBeenCalled();
		expect(next).toHaveBeenCalledTimes(1);
	});
});
