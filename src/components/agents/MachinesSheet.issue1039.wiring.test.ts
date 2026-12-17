/**
 * Issue #1039 の受け入れテスト — Machines のシートで、変換を取り消す Escape を長押ししても、キーリピートの Escape でシートが
 * 閉じないこと(component プロジェクト・JSDOM)。
 *
 * Issue(#1033 の周回で範囲外として見つけた見込み。実機では未確認): #1026 で、変換を取り消す Escape(`isComposing: false`・
 * `keyCode: 229`)ではシートを閉じないようにした。ただし長押しすると、最初の keydown(229)の後に OS のキーリピートの keydown
 * (`keyCode: 27`・`isComposing: false`・`repeat: true`)が続く。今の `handleWindowKeyDown` はこれを、入力中の文字が無いときの
 * Escape と同じに扱い、シートを閉じる。期待は「変換を取り消すつもりの長押しでは、シートを閉じない」。直し方(決まり)は、#1033 の
 * Enter(`handleAddKeyDown` が `event.repeat` を見送る)と同じに、`repeat` の Escape を見送る(状態も時間の窓も持たない)。普通の
 * Escape の長押しは、最初の keydown(`repeat: false`)で閉じるので困らない。3 つの入口(File ▸ SSH Machines…・Dashboard の
 * Add SSH Machine…・Agents の窓の Machines…)は同じ部品 `MachinesSheet.svelte` を描くので、この部品で縛る。
 *
 * ## キーリピートの Escape の形
 * 変換を取り消す Escape を押し続けると、最初の keydown は IME が取る(compositionend の後に `isComposing: false`・`keyCode: 229`。
 * #1026 のテストの形)。変換は最初の keydown で終わっているので、続くリピートの keydown は IME が取らない普通の Escape
 * (`keyCode: 27`・`isComposing: false`)で、`repeat: true` が付く(ブラウザは OS の「リピートの印」を `KeyboardEvent.repeat` に出す)。
 * **実機でこの形で届くかは未確認**(本物の IME のゲートの段 `ime-sheet-escape-hold` が記録する。下の「実機の確かめ」)。
 *
 * ## implementer への契約(方法は縛らない)
 * 1. キーリピートの Escape の keydown(`keyCode: 27`・`isComposing: false`・`repeat: true`)では `onDone` を呼ばない(フォーカスが
 *    Filter・Other host の欄・シートの外〔body〕のどこでも。前にリピートでない keydown が届いていなくても。何度届いても)。
 *    その Escape の既定の動作は止めない(`preventDefault` しない。#1026 の IME の Escape・#1033 のリピートの Enter と同じ扱い)
 * 2. 通し(長押し): compositionstart → compositionend → 取り消しの Escape(`keyCode: 229`・`repeat: false`)→ リピートの Escape
 *    (`keyCode: 27`・`repeat: true`)を数回(閉じない)→ keyup → 時間が経った後の普通の Escape(`repeat: false`)で 1 回だけ閉じる。
 *    取り消しの Escape の直後(時間をあけない)に届いたリピートの Escape でも閉じない
 * 3. 書類の窓ではシートは Dashboard の上に開く。Dashboard(`sheetOpen: true`)もリピートの Escape で閉じない
 * 4. 普通の Escape の長押し(1 回目の keydown〔`keyCode: 27`・`repeat: false`〕→ リピートの Escape ×n → keyup)で `onDone` を呼ぶのは
 *    1 回だけ(1 回目の keydown で)
 * 5. 守り: リピートでない普通の Escape(`keyCode: 27`・`isComposing: false`・`repeat: false`)は今までどおり 1 回閉じる(フォーカスが
 *    どこでも)。変換中の Escape(`isComposing: true`)・取り消しの Escape(`keyCode: 229`)は、`repeat` が付いていても閉じない。
 *    Escape でない鍵のリピート(矢印・文字・Tab)では閉じない。#1033 の Other host の欄の Enter(普通の Enter は足す・リピートの
 *    Enter は足さない)は変わらない
 *
 * 1〜4 は振る舞いだけを縛る。`event.repeat` を見る実装が素直だが、方法は縛らない。**状態(keyup までの印)や時間の窓を部品に
 * 持たせる必要は無い**: リピートの Escape は 1 つずつ、それだけを見て「閉じない」と決められる(1 は、前にリピートでない keydown が
 * 届いていない形も縛る)。
 *
 * ## 時間(テストの時計)
 * 「閉じる」と期待する普通の Escape が、変換の終わり(compositionend)や `keyCode: 229` の Escape の後に続くときは、その前に偽の時計
 * (`vi.useFakeTimers()`)を `LONG_AFTER_MS`(5 秒)進める。compositionend の直後の普通の Escape で閉じるかどうかを縛らないため
 * (#1026 が「縛らない形」と決めた所)。テストが送るイベントの `timeStamp` は、ブラウザと同じく `performance.now()`(偽の時計)。
 * リピートの間(`REPEAT_DELAY_MS`・`REPEAT_EVERY_MS`)は macOS の既定に近い数にしただけで、何かの長さを縛る数ではない。
 *
 * ## 実装の前に赤になるテストと、今も緑の守り
 * **実装の前に赤(理由=未実装: リピートの Escape でシートが閉じる)**: describe「#1039 の 1」「#1039 の 2」「#1039 の 3」の全部と、
 * 「#1039 の 4」の「リピートの Escape では 2 回目を呼ばない」。今の `handleWindowKeyDown` は `event.key !== 'Escape' ||
 * isImeKey(event)` だけを見るので、`keyCode: 27`・`isComposing: false` のリピートの Escape は `onDone` を呼ぶ(`repeat` を見ていない)。
 * (1 の「既定の動作を止めない」は、今も止めていないので、同じ it の中の `onDone` の確かめが先に赤になる。)
 * **今も緑(守り)**: describe「#1039 の 4」の「1 回目の keydown で閉じる」と、「#1039 の 5」の全部。直しすぎ(リピートでない普通の
 * Escape まで見送る・Escape でない鍵に手を出す・#1033 の Enter を変える)を赤にする。
 *
 * 実機の確かめ: 本物の IME での変換を取り消す Escape の長押しは `tests/e2e/specs/issue1039-ime-gate.e2e.ts`
 * (`scripts/gate-device/req74-gate.sh` の段 `VELLIS_GATE_REQ74_STAGE=ime-sheet-escape-hold`)が再現を試みる。リピートの印の付いた
 * keydown は `scripts/gate-device/realinput.swift` の `key … autorepeat=<n>` が送る。このテストの前提の形(最初が keyCode 229・続きが
 * keyCode 27 で repeat true)が実機でそのとおりかは、そのゲートの fact の行 `<round>: the keydowns the page saw` が記録する。
 *
 * ## 判断の記録(test-writer 2026-12-13)
 * - 「普通の Escape の長押しで 1 回だけ」(契約 4)は、`onDone` を呼んでもシートを外さない(テストの onDone は vi.fn)形で縛る。
 *   実際のアプリでは 1 回目の `onDone` でシートが閉じて window の受け手が外れるので、今も 1 回にしかならない。テストでは
 *   リピートの Escape そのものを見送ることを縛るため、シートを外さない(Issue の直し方「`event.repeat` の Escape を見送る」どおり)
 * - 長押しの最初の keydown が `isComposing: true`・`keyCode: 229` のまま(変換中の Escape)で、リピートも IME が取る形
 *   (`isComposing: true` か `keyCode: 229`・`repeat: true`)は、#1001・#1026 がすでに閉じないと縛っている形に `repeat` が付いた
 *   だけなので、守り(5)で 1 つずつ確かめるだけにした
 * - 変換が無いときに押し続けた普通の Escape の後に、Dashboard が閉じるか(書類の窓で、シートが閉じた後のリピートの Escape)は、
 *   この Issue に無いので縛らない
 * - JSDOM の `KeyboardEvent` は鍵から `keyCode` を決めないので、`keyCode` と `which` を同じ値で足す(ブラウザでは同じ値)
 * - 部品のソースを読んで `event.repeat` の有無を見るテストは書かない(#1026・#1033 の配線のテストに無い型。振る舞いで縛る)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/svelte';
import { tick, type Component, type ComponentProps } from 'svelte';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn() }));
vi.mock('$lib/events', () => ({ listen: vi.fn() }));
vi.mock('$lib/edit-guard', () => ({ confirmDiscardEdits: vi.fn(async () => true) }));
vi.mock('@tauri-apps/plugin-opener', () => ({
	revealItemInDir: vi.fn(async () => undefined),
	openPath: vi.fn(async () => undefined),
	openUrl: vi.fn(async () => undefined),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({
	open: vi.fn(async () => null),
	ask: vi.fn(async () => false),
	message: vi.fn(async () => 'Cancel'),
}));

import { invoke } from '$lib/ipc';
import { listen } from '$lib/events';
import type { SshHostList } from '$lib/agents/snapshot';
import MachinesSheetModule from './MachinesSheet.svelte';
import Dashboard from '../Dashboard.svelte';
import { contextMenu } from '../../stores/context-menu.svelte';

const MachinesSheet = MachinesSheetModule as unknown as Component<Record<string, unknown>>;
const invokeMock = vi.mocked(invoke);
const listenMock = vi.mocked(listen);

const hosts: SshHostList = { config_hosts: ['mac-mini', 'nas'], selected: ['nas'], warnings: [] };

/** 「十分な時間」: 人が次の鍵を押すまでの十分に長い時間(何かの長さを縛る数ではない)。 */
const LONG_AFTER_MS = 5_000;
/** キーリピートが始まるまでと、リピートの間(macOS の既定に近い数。何かの長さを縛る数ではない)。 */
const REPEAT_DELAY_MS = 500;
const REPEAT_EVERY_MS = 90;

const flushAsync = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
/** 本物の時計で、描画と最初の読み込みを落ち着かせる(偽の時計にする前に呼ぶ)。 */
async function settle() {
	for (let i = 0; i < 8; i++) await Promise.resolve();
	await tick();
	await flushAsync();
	await flushAsync();
	await tick();
}

// --- イベント(偽の時計にしてから作る。timeStamp はブラウザと同じく performance.now()) ---------------------------

function stamp<E extends Event>(event: E): E {
	const at = performance.now();
	Object.defineProperty(event, 'timeStamp', { get: () => at });
	return event;
}

interface KeyShape {
	key: string;
	code?: string;
	isComposing: boolean;
	keyCode: number;
	/** キーリピートの keydown か(`KeyboardEvent.repeat`)。 */
	repeat: boolean;
}
function keyEvent(type: 'keydown' | 'keyup', shape: KeyShape): KeyboardEvent {
	const event = new KeyboardEvent(type, {
		key: shape.key,
		code: shape.code ?? shape.key,
		isComposing: shape.isComposing,
		repeat: shape.repeat,
		bubbles: true,
		cancelable: true,
	});
	Object.defineProperty(event, 'keyCode', { get: () => shape.keyCode });
	Object.defineProperty(event, 'which', { get: () => shape.keyCode });
	return stamp(event);
}

/** 変換を取り消した Escape(長押しの最初の keydown。#1026 の形= `isComposing: false`・`keyCode: 229`・`repeat: false`)。 */
const cancellingEscape = () => keyEvent('keydown', { key: 'Escape', isComposing: false, keyCode: 229, repeat: false });
/** 変換中の Escape(`isComposing: true`・`keyCode: 229`)。 */
const composingEscape = (repeat = false) => keyEvent('keydown', { key: 'Escape', isComposing: true, keyCode: 229, repeat });
/** 普通の Escape: 入力中の文字が無いとき(`isComposing: false`・`keyCode: 27`)。リピートではない(`repeat: false`)。 */
const plainEscape = () => keyEvent('keydown', { key: 'Escape', isComposing: false, keyCode: 27, repeat: false });
/** キーリピートの Escape: 押し続けている間に OS が送り続ける keydown(`isComposing: false`・`keyCode: 27`・`repeat: true`)。 */
const repeatEscape = () => keyEvent('keydown', { key: 'Escape', isComposing: false, keyCode: 27, repeat: true });
const escapeKeyup = () => keyEvent('keyup', { key: 'Escape', isComposing: false, keyCode: 27, repeat: false });
/** その keydown がキーリピートの Escape の形か(送ったイベントの形の確かめ)。 */
const isRepeatEscape = (event: KeyboardEvent) => event.key === 'Escape' && !event.isComposing && event.keyCode === 27 && event.repeat;

/** Other host の欄の Enter(#1033 の形)。 */
const plainEnter = () => keyEvent('keydown', { key: 'Enter', isComposing: false, keyCode: 13, repeat: false });
const repeatEnter = () => keyEvent('keydown', { key: 'Enter', isComposing: false, keyCode: 13, repeat: true });

function composition(type: 'compositionstart' | 'compositionupdate' | 'compositionend', data: string): CompositionEvent {
	return stamp(new CompositionEvent(type, { data, bubbles: true, cancelable: type !== 'compositionend' }));
}

async function send(target: EventTarget, event: Event) {
	target.dispatchEvent(event);
	await tick();
}

/** 欄の文字列を変える(ブラウザと同じく value を変えてから `input` を送る)。 */
async function setValue(input: HTMLInputElement, value: string, isComposing = false) {
	input.value = value;
	await send(input, stamp(new InputEvent('input', { bubbles: true, data: value, inputType: isComposing ? 'insertCompositionText' : 'insertText', isComposing })));
}

/** 入力欄で変換を始める(「テスト」)。 */
async function startComposition(input: HTMLInputElement) {
	input.focus();
	await send(input, composition('compositionstart', ''));
	await setValue(input, 'テスト', true);
	await send(input, composition('compositionupdate', 'テスト'));
}

/**
 * 変換を取り消す Escape を押し始める: compositionend(字なし)と、変換を終わらせた鍵そのものの keydown(keyCode 229)を、
 * 同じ同期の流れで送る(間に何も挟まない)。欄の文字列は空になる。
 */
async function cancelCompositionWithEscape(input: HTMLInputElement): Promise<KeyboardEvent> {
	const event = cancellingEscape();
	input.value = '';
	input.dispatchEvent(composition('compositionend', ''));
	input.dispatchEvent(event);
	await tick();
	return event;
}

/** 十分な時間が経つ(偽の時計を進める)。 */
async function longAfter() {
	await vi.advanceTimersByTimeAsync(LONG_AFTER_MS);
	await tick();
}

/**
 * 鍵を押し続けている間のキーリピート: リピートが始まるまで待ち、`make` の keydown を `times` 回送る(間に keyup は無い)。
 * 送ったイベントを返す。
 */
async function holdRepeats(target: EventTarget, times: number, make: () => KeyboardEvent = repeatEscape): Promise<KeyboardEvent[]> {
	const sent: KeyboardEvent[] = [];
	for (let i = 0; i < times; i++) {
		await vi.advanceTimersByTimeAsync(i === 0 ? REPEAT_DELAY_MS : REPEAT_EVERY_MS);
		const event = make();
		await send(target, event);
		sent.push(event);
	}
	return sent;
}

// --- 描画 ------------------------------------------------------------------------------------------

/** シートを描き(本物の時計)、落ち着いてから偽の時計にする。 */
async function renderSheet() {
	const onSetRemoteHosts = vi.fn((_hosts: string[]) => {});
	const onDone = vi.fn(() => {});
	const result = render(MachinesSheet, { props: { sshHosts: hosts, onSetRemoteHosts, onDone } });
	await settle();
	vi.useFakeTimers();
	return { ...result, onSetRemoteHosts, onDone };
}

/** 書類の窓: Dashboard(`sheetOpen: true`)の上にシート。 */
async function mountBoth() {
	const onClose = vi.fn();
	const dashboardProps = {
		error: null,
		currentRoot: null,
		onOpened: vi.fn(),
		onClose,
		onPickFolder: vi.fn(),
		remoteHosts: [],
		sheetOpen: true,
	};
	render(Dashboard, { props: dashboardProps as unknown as ComponentProps<typeof Dashboard> });
	await settle();
	const sheet = await renderSheet();
	return { onClose, onDone: sheet.onDone };
}

const filterInput = () => screen.getByTestId<HTMLInputElement>('machines-filter');
const addInput = () => screen.getByTestId<HTMLInputElement>('machines-add-input');

/** フォーカスの 3 つの置き場(Filter・Other host の欄・シートの外)。`target` はイベントを送る先。 */
const PLACES = [
	{
		where: 'Filter',
		place: (): EventTarget => {
			const filter = filterInput();
			filter.focus();
			return filter;
		},
	},
	{
		where: 'Other host の欄',
		place: (): EventTarget => {
			const add = addInput();
			add.focus();
			return add;
		},
	},
	{
		where: 'シートの外(body)',
		place: (): EventTarget => {
			(document.activeElement as HTMLElement | null)?.blur();
			return document.body;
		},
	},
] as const;

/** 変換を始める欄(シートの中の 2 つの入力欄)。 */
const FIELDS = [
	{ where: 'Filter', field: filterInput },
	{ where: 'Other host の欄', field: addInput },
] as const;

beforeEach(() => {
	listenMock.mockImplementation(async () => () => {});
	invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
		switch (cmd) {
			case 'tmux_list':
				return { available: true, remote: false, defaultName: 'x', rows: [], groups: [] };
			case 'list_history':
			case 'list_bookmarks':
			case 'list_missing_paths':
				return [];
			case 'scan_recently_modified':
				return { generation: Number(args?.generation), files: [], folders: 0, truncated: false };
			default:
				return null;
		}
	});
	vi.stubGlobal('alert', vi.fn());
});

afterEach(() => {
	vi.useRealTimers();
	contextMenu.close();
	cleanup();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
// 1. キーリピートの Escape: keyCode 27・isComposing false・repeat true
// ---------------------------------------------------------------------------

describe('#1039 の 1: キーリピートの Escape(keyCode 27・isComposing false・repeat true)ではシートは閉じない', () => {
	for (const { where, place } of PLACES) {
		it(`フォーカスが${where}: onDone を呼ばず、シートは残る。既定の動作も止めない`, async () => {
			const { onDone } = await renderSheet();
			const target = place();
			const event = repeatEscape();
			await send(target, event);
			expect(isRepeatEscape(event), 'the event is the Escape with keyCode 27, isComposing false and repeat true').toBe(true);
			expect(onDone).not.toHaveBeenCalled();
			expect(screen.getByTestId('machines-sheet')).toBeTruthy();
			expect(event.defaultPrevented, 'the key-repeat Escape is left alone (no preventDefault)').toBe(false);
		});
	}

	it('何度届いても閉じない(リピートが始まるまで待ち、間をあけて 5 回。途中のどの 1 回の後も、呼ばれない)', async () => {
		const { onDone } = await renderSheet();
		const filter = filterInput();
		for (let i = 1; i <= 5; i++) {
			await vi.advanceTimersByTimeAsync(i === 1 ? REPEAT_DELAY_MS : REPEAT_EVERY_MS);
			await send(filter, repeatEscape());
			expect(onDone, `after key-repeat Escape ${i}`).not.toHaveBeenCalled();
		}
		expect(screen.getByTestId('machines-sheet')).toBeTruthy();
	});
});

// ---------------------------------------------------------------------------
// 2. 通し(長押し): 変換を取り消す Escape を押し続ける
// ---------------------------------------------------------------------------

describe('#1039 の 2: 通し(長押し)— 変換を取り消す Escape を押し続けても閉じず、離した後の普通の Escape で 1 回だけ閉じる', () => {
	for (const { where, field } of FIELDS) {
		it(`${where}で「テスト」(確定前)→ 取り消しの Escape(keyCode 229・repeat false)→ リピートの Escape(keyCode 27・repeat true)×3 → keyup → 普通の Escape(repeat false)`, async () => {
			const { onDone } = await renderSheet();
			const input = field();

			// 入力中(確定前)。
			await startComposition(input);

			// 取り消しの Escape(押し始め): compositionend が先に届き、その鍵の keydown(isComposing false・keyCode 229・repeat false)が続く。
			const first = await cancelCompositionWithEscape(input);
			expect(first.keyCode === 229 && !first.isComposing && !first.repeat, 'the first keydown of the held key is the cancelling Escape, not a repeat').toBe(true);
			expect(onDone, 'the Escape that cancelled the marked text keeps the sheet (#1026)').not.toHaveBeenCalled();

			// 押し続ける: リピートの Escape(変換は終わっているので keyCode 27・isComposing false、repeat true)。閉じない。
			const repeats = await holdRepeats(input, 3);
			expect(repeats.every(isRepeatEscape), 'the keydowns of the hold are key-repeat Escapes').toBe(true);
			expect(onDone, 'the key-repeat Escapes of the held key keep the sheet').not.toHaveBeenCalled();
			expect(screen.getByTestId('machines-sheet')).toBeTruthy();

			// 離す。
			await send(input, escapeKeyup());
			expect(onDone).not.toHaveBeenCalled();

			// 普通の Escape(リピートではない): 入力中の文字は無い。シートを 1 回だけ閉じる。
			await longAfter();
			const plain = plainEscape();
			await send(input, plain);
			await send(input, escapeKeyup());
			expect(plain.keyCode === 27 && !plain.repeat, 'the last Escape is a plain one, not a repeat').toBe(true);
			expect(onDone, 'the Escape with no marked text closes the sheet once').toHaveBeenCalledTimes(1);
		});
	}

	it('取り消しの Escape(keyCode 229)の直後(時間をあけない)に届いたリピートの Escape でも閉じない', async () => {
		const { onDone } = await renderSheet();
		const filter = filterInput();
		await startComposition(filter);
		await cancelCompositionWithEscape(filter);
		const event = repeatEscape();
		await send(filter, event);
		expect(isRepeatEscape(event)).toBe(true);
		expect(onDone).not.toHaveBeenCalled();
	});

	it('押し続けている間にフォーカスがシートの外(body)にあっても、リピートの Escape では閉じない', async () => {
		const { onDone } = await renderSheet();
		const filter = filterInput();
		await startComposition(filter);
		await cancelCompositionWithEscape(filter);
		filter.blur();
		await holdRepeats(document.body, 3);
		expect(onDone).not.toHaveBeenCalled();
	});

	it('取り消しの Escape に続くリピートの Escape の既定の動作を止めない(preventDefault しない)', async () => {
		await renderSheet();
		const filter = filterInput();
		await startComposition(filter);
		await cancelCompositionWithEscape(filter);
		const repeats = await holdRepeats(filter, 2);
		expect(repeats.every(isRepeatEscape)).toBe(true);
		expect(repeats.map((event) => event.defaultPrevented)).toEqual([false, false]);
	});
});

// ---------------------------------------------------------------------------
// 3. 書類の窓(Dashboard の上のシート)
// ---------------------------------------------------------------------------

describe('#1039 の 3: 書類の窓(Dashboard の上のシート)— 変換を取り消す Escape の長押しではシートも Dashboard も閉じない', () => {
	it('取り消しの Escape → リピートの Escape ×3(シートの中と外)→ keyup: シートの onDone も Dashboard の onClose も呼ばない。続く普通の Escape はシートだけを閉じる', async () => {
		const { onClose, onDone } = await mountBoth();
		const filter = filterInput();
		await startComposition(filter);
		await cancelCompositionWithEscape(filter);
		await holdRepeats(filter, 2);
		await holdRepeats(document.body, 1);
		await send(filter, escapeKeyup());
		expect(onDone, 'the key-repeat Escapes keep the sheet').not.toHaveBeenCalled();
		expect(onClose, 'the key-repeat Escapes keep the Dashboard').not.toHaveBeenCalled();

		await longAfter();
		await send(filter, plainEscape());
		expect(onDone).toHaveBeenCalledTimes(1);
		expect(onClose).not.toHaveBeenCalled();
	});
});

// ---------------------------------------------------------------------------
// 4. 普通の Escape の長押し: 1 回目の keydown で 1 回だけ閉じる
// ---------------------------------------------------------------------------

describe('#1039 の 4: 普通の Escape の長押し(入力中の文字が無いとき)— 1 回目の keydown で閉じ、続くリピートの Escape では 2 回目を呼ばない', () => {
	for (const { where, place } of PLACES) {
		it(`フォーカスが${where}: 普通の Escape(repeat false)→ リピートの Escape ×3 → keyup で onDone は 1 回だけ`, async () => {
			const { onDone } = await renderSheet();
			const target = place();
			await send(target, plainEscape());
			expect(onDone, 'the first keydown of the held plain Escape closes the sheet (guard)').toHaveBeenCalledTimes(1);
			const repeats = await holdRepeats(target, 3);
			expect(repeats.every(isRepeatEscape)).toBe(true);
			await send(target, escapeKeyup());
			expect(onDone, 'the key-repeat Escapes call onDone no more').toHaveBeenCalledTimes(1);
		});
	}
});

// ---------------------------------------------------------------------------
// 5. 守り: 直しすぎない
// ---------------------------------------------------------------------------

describe('#1039 の 5(守り): リピートでない普通の Escape は今までどおり閉じる・IME の Escape は repeat でも閉じない・ほかの鍵と #1033 の Enter は変わらない', () => {
	for (const { where, place } of PLACES) {
		it(`フォーカスが${where}: 普通の Escape(keyCode 27・isComposing false・repeat false)で onDone を 1 回`, async () => {
			const { onDone } = await renderSheet();
			const target = place();
			const event = plainEscape();
			await send(target, event);
			expect(event.key === 'Escape' && !event.isComposing && event.keyCode === 27 && event.repeat === false, 'the event is the plain Escape with repeat false').toBe(true);
			expect(onDone).toHaveBeenCalledTimes(1);
		});
	}

	it('変換中の Escape(isComposing true・keyCode 229)は repeat が false でも true でも閉じない', async () => {
		const { onDone } = await renderSheet();
		const filter = filterInput();
		await startComposition(filter);
		await send(filter, composingEscape(false));
		await send(filter, composingEscape(true));
		expect(onDone).not.toHaveBeenCalled();
	});

	it('取り消しの形(isComposing false・keyCode 229)に repeat true が付いた Escape でも閉じない', async () => {
		const { onDone } = await renderSheet();
		await send(filterInput(), keyEvent('keydown', { key: 'Escape', isComposing: false, keyCode: 229, repeat: true }));
		expect(onDone).not.toHaveBeenCalled();
	});

	it('Escape でない鍵のリピート(ArrowDown・a・Tab。repeat true)では閉じない', async () => {
		const { onDone } = await renderSheet();
		const filter = filterInput();
		await send(filter, keyEvent('keydown', { key: 'ArrowDown', isComposing: false, keyCode: 40, repeat: true }));
		await send(filter, keyEvent('keydown', { key: 'a', code: 'KeyA', isComposing: false, keyCode: 65, repeat: true }));
		await send(filter, keyEvent('keydown', { key: 'Tab', isComposing: false, keyCode: 9, repeat: true }));
		await send(document.body, keyEvent('keydown', { key: 'ArrowUp', isComposing: false, keyCode: 38, repeat: true }));
		expect(onDone).not.toHaveBeenCalled();
	});

	it('#1033 は変わらない: Other host の欄の普通の Enter は 1 回足して欄を空にし、続くリピートの Enter は足さない。シートも閉じない', async () => {
		const { onDone, onSetRemoteHosts } = await renderSheet();
		const add = addInput();
		add.focus();
		await setValue(add, 'alice@vps:2222');
		await send(add, repeatEnter());
		expect(onSetRemoteHosts, 'a key-repeat Enter adds no host (#1033)').not.toHaveBeenCalled();
		expect(add.value).toBe('alice@vps:2222');
		await send(add, plainEnter());
		expect(onSetRemoteHosts, 'a plain Enter adds the host once (#1033)').toHaveBeenCalledTimes(1);
		expect(onSetRemoteHosts).toHaveBeenLastCalledWith(['nas', 'alice@vps:2222']);
		expect(add.value).toBe('');
		await holdRepeats(add, 2, repeatEnter);
		expect(onSetRemoteHosts).toHaveBeenCalledTimes(1);
		expect(onDone).not.toHaveBeenCalled();
	});
});
