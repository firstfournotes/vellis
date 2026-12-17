/**
 * Issue #1026(#1001 の試用。要件98 の試用での確認項目 6)の受け入れテスト — Machines のシートで、入力中の文字を取り消す Escape
 * (変換の取り消しになった Escape)ではシートが閉じないこと(component プロジェクト・JSDOM)。
 *
 * 由谷(2026-12-13。dev-issue-1001 #1):「SSH Machines で「テスト」と入力して(確定前)-> Escape -> 「てすと」-> Escape -> シートが
 * 閉じるです」。期待は「2 回目の Escape は入力中の文字を取り消すだけで、シートは閉じない。シートを閉じるのは、入力中の文字が無い
 * ときの Escape だけ」。3 つの入口(File ▸ SSH Machines…・Dashboard の Add SSH Machine…・Agents の窓の Machines…)は同じ部品
 * `MachinesSheet.svelte` を描くので、この部品で縛る。
 *
 * ## 2 回目の Escape の形(縛るのは実機で確かめられた形だけ=オーケストレーターの判断 2026-12-13)
 * 1 回目の Escape(変換中)は `isComposing: true`・`keyCode: 229` で届く(#1001 のテストが縛っている)。2 回目(入力中の文字を
 * 取り消して変換を終わらせる Escape)は、compositionend が先に届き、続く keydown は `isComposing: false`・`keyCode: 229` で届く。
 * このテストが縛るのはこの形だけ(Issue が求める機械の確かめ「isComposing が false で keyCode 229 の Escape では閉じない」)。
 *
 * 根拠は製品の中の実機の記録: `src/editor/gap-cursor.ts` の keydown のコメント「変換の後に keyCode 229 で届く名前のある鍵
 * (Escape・Enter・…)… 実機: 字なしの compositionend の 6 ms 後の Escape」と、Issue #824 の判断の記録(実機の記録では、WebKit は
 * 変換を確定した Enter の keydown を compositionend の直後に `keyCode: 229`・`isComposing: false` で送る)。実機では
 * compositionend と keydown の間が数ミリ秒あく(このテストは同期で送る)。
 *
 * **縛らない形**: compositionend の直後に届く `keyCode: 27` の Escape(`isComposing: false`)。実機で起きない形で、これを見送るには
 * 時間の窓か keyup までの印という状態を部品に持たせることになる(クリックや blur で変換が終わると、次の Escape が空振りする穴も
 * できる)。閉じても閉じなくてもよい所なので、どちらの向きのテストも書かない(下の「時間」)。
 *
 * ## implementer への契約(方法は縛らない)
 * 1. `isComposing: false`・`keyCode: 229` の Escape の keydown では `onDone` を呼ばない(フォーカスがシートの中でも外でも。
 *    compositionend が先に届いていなくても)。その Escape の既定の動作は止めない
 * 2. 守り: 入力中の文字が無いときの普通の Escape(`keyCode: 27`・`isComposing: false`)は今までどおり 1 回閉じる(フォーカスが
 *    シートの中でも外でも)。変換を Enter で確定した後(compositionend → Enter の keydown〔`keyCode: 229`〕→ keyup、時間が
 *    経った後)の普通の Escape も 1 回閉じる
 * 3. 由谷の手順の通し: compositionstart → 1 回目の Escape(変換中。`isComposing: true`・`keyCode: 229`。閉じない)→
 *    compositionend → 2 回目の Escape(`isComposing: false`・`keyCode: 229`。閉じない)→ keyup → 3 回目の普通の Escape
 *    (閉じる・1 回だけ)
 * 4. 書類の窓ではシートは Dashboard の上に開く。Dashboard(`sheetOpen: true`)も 1 の Escape で閉じない。続く普通の Escape は
 *    シートだけを閉じる
 *
 * ## 時間(テストの時計)
 * 「閉じる」と期待する普通の Escape が、変換の終わり(compositionend)や `keyCode: 229` の Escape の後に続くときは、その前に
 * 偽の時計(`vi.useFakeTimers()`)を `LONG_AFTER_MS`(5 秒)進める。compositionend の直後の普通の Escape で閉じるかどうかを
 * 縛らないため(時間をあけずに送ると「直後でも閉じる」を縛ることになる)。偽の時計は `setTimeout`・`setInterval`・
 * `requestAnimationFrame`・`Date`・`performance.now()` を全部進める(vitest の既定)。テストが送るイベントの `timeStamp` は、
 * ブラウザと同じく `performance.now()`(偽の時計)にする。5 秒は「人が次の鍵を押すまでの十分に長い時間」で、何かの長さを縛る
 * 数ではない。`keyCode` だけを見る、状態も時間も持たない実装は、時計に関わらず通る。
 *
 * **実装の前に赤になる理由**: 今の `handleWindowKeyDown` は `event.key !== 'Escape' || event.isComposing` だけを見るので、
 * `isComposing: false` の Escape は `keyCode` が 229 でも `onDone` を呼ぶ。守り(2 と、1 の「既定の動作を止めない」、4 の
 * Dashboard の側)は今も緑。
 *
 * 実機の確かめ: 本物の IME での 2 回の Escape(由谷の手順)は `tests/e2e/specs/issue1026-ime-gate.e2e.ts`
 * (`scripts/gate-device/req74-gate.sh` の段 `VELLIS_GATE_REQ74_STAGE=ime-sheet`)が再現する。
 * `tests/e2e/specs/issue1001-gate.e2e.ts` の G2 は合成の keydown(本物の IME は動かさない)。
 * このテストの前提の形(isComposing false・keyCode 229・compositionend の後)が実機でそのとおりかは、本物の IME のゲートの
 * fact の行 `<round>: the keydown of the Escape that ended the composition`(`is_the_unit_test_shape`)が記録する。
 *
 * ## 判断の記録(test-writer 2026-12-13)
 * - 候補の形を 2 つとも縛る案(compositionend の直後の `keyCode: 27` の Escape でも閉じない)は、オーケストレーターの判断
 *   (2026-12-13)で外した。上の「縛らない形」
 * - 偽の時計は残した。通し(3)・Enter で確定した後(2)・書類の窓(4)の「閉じる」普通の Escape は compositionend の後に続くので、
 *   時間をあけないと、縛らないと決めた所(直後の普通の Escape で閉じるか)を縛ってしまう
 * - `isComposing: false`・`keyCode: 229` の Escape でも既定の動作を止めない(`preventDefault` しない)ことを守りとして縛る
 *   (#1001 の変換中の Escape と同じ。入力中の文字を取り消すのは IME の仕事)
 * - JSDOM の `KeyboardEvent` は鍵から `keyCode` を決めないので、`keyCode` と `which` を同じ値で足す(ブラウザでは同じ値)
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
	key: 'Escape' | 'Enter';
	isComposing: boolean;
	keyCode: number;
}
function keyEvent(type: 'keydown' | 'keyup', shape: KeyShape): KeyboardEvent {
	const event = new KeyboardEvent(type, { key: shape.key, code: shape.key, isComposing: shape.isComposing, bubbles: true, cancelable: true });
	Object.defineProperty(event, 'keyCode', { get: () => shape.keyCode });
	Object.defineProperty(event, 'which', { get: () => shape.keyCode });
	return stamp(event);
}

/** 1 回目の Escape: 変換中(WebKit は `isComposing: true`・`keyCode: 229`)。 */
const composingEscape = () => keyEvent('keydown', { key: 'Escape', isComposing: true, keyCode: 229 });
/** 2 回目の Escape: 入力中の文字を取り消した Escape(実機の形= `isComposing: false`・`keyCode: 229`)。 */
const cancellingEscape = () => keyEvent('keydown', { key: 'Escape', isComposing: false, keyCode: 229 });
/** 普通の Escape: 入力中の文字が無いとき(`isComposing: false`・`keyCode: 27`)。 */
const plainEscape = () => keyEvent('keydown', { key: 'Escape', isComposing: false, keyCode: 27 });
const escapeKeyup = (isComposing = false) => keyEvent('keyup', { key: 'Escape', isComposing, keyCode: 27 });
/** 変換を確定した Enter の keydown(WebKit: compositionend の後に `isComposing: false`・`keyCode: 229`)。 */
const confirmingEnter = () => keyEvent('keydown', { key: 'Enter', isComposing: false, keyCode: 229 });
const enterKeyup = () => keyEvent('keyup', { key: 'Enter', isComposing: false, keyCode: 13 });

function composition(type: 'compositionstart' | 'compositionupdate' | 'compositionend', data: string): CompositionEvent {
	return stamp(new CompositionEvent(type, { data, bubbles: true, cancelable: type !== 'compositionend' }));
}

async function send(target: EventTarget, event: Event) {
	target.dispatchEvent(event);
	await tick();
}

/** compositionend と、変換を終わらせた鍵そのものの keydown を、同じ同期の流れで送る(間に何も挟まない)。 */
async function endCompositionThenKeydown(target: EventTarget, data: string, keydown: () => KeyboardEvent) {
	target.dispatchEvent(composition('compositionend', data));
	target.dispatchEvent(keydown());
	await tick();
}

/** 十分な時間が経つ(偽の時計を進める)。 */
async function longAfter() {
	await vi.advanceTimersByTimeAsync(LONG_AFTER_MS);
	await tick();
}

/** 入力欄で変換を始める(「テスト」)。 */
async function startComposition(input: HTMLElement) {
	input.focus();
	await send(input, composition('compositionstart', ''));
	await send(input, composition('compositionupdate', 'テスト'));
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

const filterInput = () => screen.getByTestId('machines-filter');
const addInput = () => screen.getByTestId('machines-add-input');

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
// 1. 入力中の文字を取り消した Escape: isComposing が false で keyCode 229
// ---------------------------------------------------------------------------

describe('#1026 の 1: isComposing が false で keyCode 229 の Escape(入力中の文字を取り消した Escape)ではシートは閉じない', () => {
	it('フォーカスがシートの中(Filter): onDone を呼ばず、シートは残る', async () => {
		const { onDone } = await renderSheet();
		const filter = filterInput();
		expect(document.activeElement, 'the focus is in the sheet (Filter) when it opens').toBe(filter);
		const event = cancellingEscape();
		await send(filter, event);
		expect(!event.isComposing && event.keyCode === 229, 'the event is the Escape with isComposing false and keyCode 229').toBe(true);
		expect(onDone).not.toHaveBeenCalled();
		expect(screen.getByTestId('machines-sheet')).toBeTruthy();
	});

	it('フォーカスがシートの中(Other host の欄)でも呼ばない', async () => {
		const { onDone } = await renderSheet();
		const add = addInput();
		add.focus();
		await send(add, cancellingEscape());
		expect(onDone).not.toHaveBeenCalled();
	});

	it('フォーカスがシートの外(body)でも呼ばない', async () => {
		const { onDone } = await renderSheet();
		(document.activeElement as HTMLElement | null)?.blur();
		await send(document.body, cancellingEscape());
		expect(onDone).not.toHaveBeenCalled();
	});

	it('何度送っても閉じず、その鍵の keyup の後で時間が経ってからの普通の Escape で 1 回', async () => {
		const { onDone } = await renderSheet();
		const filter = filterInput();
		await send(filter, cancellingEscape());
		await send(filter, escapeKeyup());
		await send(filter, cancellingEscape());
		await send(filter, escapeKeyup());
		expect(onDone).not.toHaveBeenCalled();
		await longAfter();
		await send(filter, plainEscape());
		expect(onDone).toHaveBeenCalledTimes(1);
	});

	it('守り: その Escape の既定の動作を止めない(IME に任せる=preventDefault しない)', async () => {
		await renderSheet();
		const event = cancellingEscape();
		await send(filterInput(), event);
		expect(event.defaultPrevented).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// 2. 守り: 変換に関わらない Escape は今までどおり閉じる
// ---------------------------------------------------------------------------

describe('#1026 の 2(守り): 入力中の文字が無いときの普通の Escape は今までどおり 1 回閉じる', () => {
	it('フォーカスがシートの中(Filter): 普通の Escape(keyCode 27・isComposing false)で onDone を 1 回', async () => {
		const { onDone } = await renderSheet();
		const event = plainEscape();
		await send(filterInput(), event);
		expect(!event.isComposing && event.keyCode === 27, 'the event is the plain Escape').toBe(true);
		expect(onDone).toHaveBeenCalledTimes(1);
	});

	it('フォーカスがシートの外(body)でも 1 回', async () => {
		const { onDone } = await renderSheet();
		(document.activeElement as HTMLElement | null)?.blur();
		await send(document.body, plainEscape());
		expect(onDone).toHaveBeenCalledTimes(1);
	});

	it('変換を Enter で確定した後(compositionend → Enter の keydown〔keyCode 229〕→ keyup、時間が経った後)の普通の Escape で 1 回', async () => {
		const { onDone } = await renderSheet();
		const filter = filterInput();
		await startComposition(filter);
		await endCompositionThenKeydown(filter, 'テスト', confirmingEnter);
		await send(filter, enterKeyup());
		expect(onDone, 'the confirming Enter does not close the sheet').not.toHaveBeenCalled();
		await longAfter();
		await send(filter, plainEscape());
		expect(onDone).toHaveBeenCalledTimes(1);
	});
});

// ---------------------------------------------------------------------------
// 3. 由谷の手順の通し
// ---------------------------------------------------------------------------

describe('#1026 の 3: 「テスト」(確定前)→ Escape →「てすと」→ Escape → シートは開いたまま。入力中の文字が無くなった後の Escape で閉じる', () => {
	it('2 回目の Escape(isComposing false・keyCode 229): 1 回目でも 2 回目でも閉じず、3 回目の普通の Escape で 1 回だけ閉じる', async () => {
		const { onDone } = await renderSheet();
		const filter = filterInput();

		// 「テスト」と入力(確定前)。
		await startComposition(filter);

		// 1 回目の Escape: 変換中(isComposing true・keyCode 229)。「てすと」に戻る(変換は続く)。
		await send(filter, composingEscape());
		await send(filter, composition('compositionupdate', 'てすと'));
		await send(filter, escapeKeyup(true));
		expect(onDone, 'the 1st Escape (composing) keeps the sheet').not.toHaveBeenCalled();

		// 2 回目の Escape: 入力中の文字を取り消す。compositionend が先に届き、その鍵の keydown(isComposing false・keyCode 229)が続く。
		await endCompositionThenKeydown(filter, '', cancellingEscape);
		expect(onDone, 'the 2nd Escape (it cancelled the marked text) keeps the sheet').not.toHaveBeenCalled();
		expect(screen.getByTestId('machines-sheet')).toBeTruthy();
		await send(filter, escapeKeyup());
		expect(onDone).not.toHaveBeenCalled();

		// 3 回目の Escape: 入力中の文字は無い。シートを閉じる。
		await longAfter();
		await send(filter, plainEscape());
		expect(onDone, 'the 3rd Escape (no marked text) closes the sheet once').toHaveBeenCalledTimes(1);
	});
});

// ---------------------------------------------------------------------------
// 4. 書類の窓(Dashboard の上のシート)
// ---------------------------------------------------------------------------

describe('#1026 の 4: 書類の窓(Dashboard の上のシート)— 入力中の文字を取り消した Escape ではシートも Dashboard も閉じない', () => {
	it('isComposing false・keyCode 229 の Escape: シートの中でも外でも、シートの onDone も Dashboard の onClose も呼ばない', async () => {
		const { onClose, onDone } = await mountBoth();
		await send(filterInput(), cancellingEscape());
		await send(document.body, cancellingEscape());
		expect(onDone).not.toHaveBeenCalled();
		expect(onClose).not.toHaveBeenCalled();
	});

	it('その Escape(変換を終わらせた isComposing false・keyCode 229)の後に続く普通の Escape: シートの onDone を 1 回、Dashboard の onClose は呼ばない', async () => {
		const { onClose, onDone } = await mountBoth();
		const filter = filterInput();
		await startComposition(filter);
		await endCompositionThenKeydown(filter, '', cancellingEscape);
		await send(filter, escapeKeyup());
		expect(onDone).not.toHaveBeenCalled();
		await longAfter();
		await send(filter, plainEscape());
		expect(onDone).toHaveBeenCalledTimes(1);
		expect(onClose).not.toHaveBeenCalled();
	});
});
