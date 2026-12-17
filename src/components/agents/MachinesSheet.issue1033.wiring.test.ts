/**
 * Issue #1033 の受け入れテスト — Machines のシートの Other host の欄で、日本語の変換を確定する Enter ではホストを足さないこと
 * (component プロジェクト・JSDOM)。
 *
 * Issue(#1025・#1026 の周回で範囲外として見つけた見込み): Other host の欄(`data-testid="machines-add-input"`)は Enter で
 * ホストを足す。変換を確定する Enter も同じに扱うと、確定のつもりの Enter で登録に足される。期待は「変換を確定する Enter では
 * 足さない。足すのは、入力中の文字が無いときの Enter だけ」。3 つの入口(File ▸ SSH Machines…・Dashboard の Add SSH Machine…・
 * Agents の窓の Machines…)は同じ部品 `MachinesSheet.svelte` を描くので、この部品で縛る。
 *
 * 変換で確定した文字列が「足せる文字列」(`parseAddedHost`〔`src/lib/agents/snapshot.ts`〕が通すもの)なら、確定の Enter をそのまま
 * 足す Enter として扱うと登録に足される。日本語入力のまま英字に変換して確定した ASCII の文字列(`build.example.com`・`user@host`)が
 * その形。(Issue #1038 で、`parseAddedHost` は「テスト」のような非 ASCII を含む文字列を弾くようになった。それまでは通していたので、
 * このファイルの足せる文字列の 2 つ目は「テスト」だった。)
 *
 * ## 変換を確定する Enter の形(縛るのは #1026 と同じ線= keyCode 229)
 * WebKit は、変換を確定した Enter の keydown を、compositionend の後に `isComposing: false`・`keyCode: 229` で送る。根拠は製品の
 * 中の実機の記録: `src/editor/gap-cursor.ts` の keydown のコメント「変換の後に keyCode 229 で届く名前のある鍵(Escape・Enter・…)」と、
 * Issue #824・#1026 の判断の記録。変換中の Enter(compositionend より前に届く形)は `isComposing: true`・`keyCode: 229`。
 * 実機では compositionend と keydown の間が数ミリ秒あく(このテストは同期で送る)。
 *
 * ## キーリピートの Enter の形(2 周目で足した範囲。Issue #1033 の 2026-12-13 の判断の記録「含める」)
 * 確定の Return を押し続けると、OS がキーリピートの keydown を送り続ける。変換は最初の keydown で終わっているので、続きは IME が
 * 取らない普通の Enter(`keyCode: 13`・`isComposing: false`)で、`repeat: true` が付く(ブラウザは OS の「リピートの印」を
 * `KeyboardEvent.repeat` に出す)。これを足すと、確定のつもりで押した Return 1 回でホストが足される(同じ欄の同じ症状)。
 * **実機でこの形(keyCode 13・repeat true)で欄に届くかは未確認**(本物の IME のゲートの道具は、リピートの印の付いた keydown を
 * 送らない。合成した鍵を押し続けても OS のキーリピートは出ない見込みで、これも未実測)。
 *
 * **縛らない形**: compositionend の直後に届く、**リピートでない**(`repeat: false`)`keyCode: 13` の Enter(`isComposing: false`)。
 * #1026 の判断 2 と同じ理由(実機で起きない形で、これを見送るには時間の窓か keyup までの印という状態を部品に持たせることに
 * なる)。足しても足さなくてもよい所なので、どちらの向きのテストも書かない(下の「時間」)。**リピートの Enter
 * (`repeat: true`)は縛る**(下の契約 6〜8。compositionend の直後でも、時間が経った後でも、足さない)。
 *
 * ## implementer への契約(方法は縛らない)
 * 1. Other host の欄に足せる文字列(ASCII の `user@host`・変換で確定した ASCII の文字列)が入っているとき、`isComposing: false`・
 *    `keyCode: 229` の Enter の keydown では `onSetRemoteHosts` を呼ばず、欄の文字列も消さない(compositionend が先に届いて
 *    いても、いなくても。何度届いても)
 * 2. `isComposing: true`・`keyCode: 229` の Enter の keydown(変換中の Enter)でも同じ
 * 3. 1・2 の Enter の既定の動作は止めない(`preventDefault` しない。確定するのは IME の仕事)
 * 4. 守り: 入力中の文字が無いときの普通の Enter(`keyCode: 13`・`isComposing: false`)は今までどおり 1 回だけ足して欄を空にする。
 *    変換を Enter で確定した後(compositionend → Enter の keydown〔`keyCode: 229`〕→ keyup → 時間が経った後)の普通の Enter で、
 *    確定した文字列が 1 回だけ足される。Add のボタンは今までどおり。足せない文字列・空の欄の Enter は足さない
 * 5. 通し: compositionstart → 変換を確定する Enter(足さない・文字列が残る)→ keyup → 普通の Enter(1 回足す・欄が空になる)
 * 6. Other host の欄に足せる文字列が入っているとき、キーリピートの Enter の keydown(`keyCode: 13`・`isComposing: false`・
 *    `repeat: true`)では `onSetRemoteHosts` を呼ばず、欄の文字列も消さない(変換を確定した Enter の直後でも、時間が経った
 *    後でも。何度届いても)
 * 7. 通し(長押し): compositionstart → compositionend → 確定の Enter(`keyCode: 229`・`repeat: false`)→ リピートの Enter
 *    (`keyCode: 13`・`repeat: true`)を数回(足さない・文字列が残る)→ keyup → 時間が経った後の普通の Enter(`repeat: false`)で
 *    1 回だけ足す
 * 8. 守り: リピートでない普通の Enter(`repeat: false`)は今までどおり 1 回足す。普通の Enter の長押し(1 回目の keydown
 *    〔`repeat: false`〕で足して欄が空になり、リピートの Enter が続く)でも、足すのは 1 回だけ。リピートの Enter の既定の動作は
 *    止めない(`preventDefault` しない。IME の Enter と同じ扱い)
 *
 * 6〜8 は振る舞いだけを縛る。`event.repeat` を見る実装が素直だが、方法は縛らない。**状態(keyup までの印)や時間の窓を部品に
 * 持たせる必要は無い**: リピートの Enter は 1 つずつ、それだけを見て「足さない」と決められる(テストは、リピートの Enter の前に
 * リピートでない keydown が届いていない形〔6 の 1 つ目〕も、間に時間をあけた形も縛る)。
 *
 * ## 時間(テストの時計)
 * 「足す」と期待する普通の Enter が、変換の終わり(compositionend)や `keyCode: 229` の Enter の後に続くときは、その前に偽の時計
 * (`vi.useFakeTimers()`)を `LONG_AFTER_MS`(5 秒)進める。compositionend の直後の普通の Enter で足すかどうかを縛らないため
 * (時間をあけずに送ると「直後でも足す」を縛ることになる)。テストが送るイベントの `timeStamp` は、ブラウザと同じく
 * `performance.now()`(偽の時計)にする。5 秒は「人が次の鍵を押すまでの十分に長い時間」で、何かの長さを縛る数ではない。
 * `keyCode` だけを見る、状態も時間も持たない実装は、時計に関わらず通る。
 *
 * ## 実装の前に赤になるテストと、今も緑の守り
 * ### 2 周目(キーリピートの Enter。今のコード= 1 周目の直しが入ったもの)
 * **実装の前に赤(理由=未実装)**: describe「#1033 の 6」「#1033 の 7」の全部。今の欄の keydown の処理は、Enter が IME の鍵
 * (`isComposing` か `keyCode: 229`)でなければ足す。リピートの Enter は `keyCode: 13`・`isComposing: false` なので、足せる文字列が
 * 入っていれば `onSetRemoteHosts` を呼んで欄を空にする(`repeat` を見ていない)。
 * **今も緑(守り)**: describe「#1033 の 8」。普通の Enter の長押しが今も 1 回なのは、1 回目の keydown が足して欄を空にし、続く
 * リピートの Enter は空の欄なので足さないため(直した後は、リピートの Enter だから足さない。結果は同じ)。既定の動作は今も
 * 止めていない。直しすぎ(リピートでない普通の Enter まで見送る・リピートの Enter を `preventDefault` する)を赤にする守り。
 * 1 周目の describe「#1033 の 1」〜「#1033 の 5」は、今のコードで全部緑(2 周目の直しの後も緑のまま)。
 * ### 1 周目(keyCode 229 の Enter。直しは済み)
 * **実装の前に赤だった(理由=未実装)**: describe「#1033 の 1」「#1033 の 2」「#1033 の 5」の全部。直す前の欄の `onkeydown` は
 * `event.key === 'Enter'` だけを見て `addHost()` を呼んでいたので、`keyCode` が 229 でも `isComposing` が true でも、足せる
 * 文字列が入っていれば `onSetRemoteHosts` を呼んで欄を空にした。
 * **そのときも緑(守り)**: describe「#1033 の 3」(既定の動作を止めない)と「#1033 の 4」(普通の Enter・Add のボタン・足せない
 * 文字列・空の欄・確定した後の普通の Enter で合わせて 1 回)。「確定した後の普通の Enter で合わせて 1 回」が直す前も緑だった
 * のは、確定の Enter が先に足して欄を空にし、続く普通の Enter は空の欄なので足さなかったため(結果の回数と中身は同じ)。
 * 直しすぎ(確定の後の普通の Enter まで見送る)を赤にする守りとして置く。途中の状態(確定の Enter では足さない)は
 * 「#1033 の 5」が縛る。
 *
 * 実機の確かめ: 本物の IME での確定の Return は `tests/e2e/specs/issue1033-ime-gate.e2e.ts`
 * (`scripts/gate-device/req74-gate.sh` の段 `VELLIS_GATE_REQ74_STAGE=ime-sheet-enter`)が再現する。このテストの前提の形
 * (isComposing false・keyCode 229・compositionend の後)が実機でそのとおりかは、そのゲートの fact の行
 * `<round>: the keydown of the Return that ended the composition`(`is_the_unit_test_shape`)が記録する。キーリピートの
 * Enter(契約 6〜8)は、そのゲートでは再現しない(上の「キーリピートの Enter の形」)。
 *
 * ## 判断の記録(test-writer 2026-12-13)
 * - 縛る形は keyCode 229 の 2 つ(`isComposing` が false と true)だけ。`isComposing: true` で `keyCode: 13` の Enter は、
 *   ブラウザが送らない形なので縛らない
 * - 足せる文字列が入っていることを、どのテストも先に Add のボタンが押せる(disabled でない)ことで確かめる(足せない文字列
 *   だから呼ばれなかった、という空振りの緑にしない)
 * - 変換中の文字は、ブラウザと同じく欄の value に入れて `input` を送る(`isComposing: true`・`insertCompositionText`)。確定の
 *   とき value は変わらない
 * - JSDOM の `KeyboardEvent` は鍵から `keyCode` を決めないので、`keyCode` と `which` を同じ値で足す(ブラウザでは同じ値)
 * - 普通の Enter の既定の動作(止めるかどうか)は縛らない(Issue に無い)
 * - (2 周目)リピートの Enter の既定の動作は「止めない」と縛る(IME の Enter と同じ扱い。足さない鍵には手を出さない)
 * - (2 周目)`isComposing: true` や `keyCode: 229` のリピートの Enter(変換中に押し続けた形)は、契約 1・2 がすでに足さないと
 *   縛っている形なので、`repeat` 違いのテストは足さない
 * - (2 周目)リピートの間の時間(`REPEAT_DELAY_MS`・`REPEAT_EVERY_MS`)は macOS の既定に近い数にしただけで、何かの長さを縛る数
 *   ではない。時間をあけない形(確定の Enter の直後)と、あけた形の両方を縛る
 * - (2 周目)Escape(#1026)の長押しは、この件に含めない(オーケストレーターの判断は Enter だけ)
 * - (Issue #1038・2026-12-13)足せる文字列の 2 つ目(`ADDABLE`)を、変換で確定した日本語の「テスト」から、変換で確定した ASCII の
 *   `build.example.com` に替えた(仕様の変更に合わせる変更。根拠= Issue #1038 の期待「非 ASCII を含む文字列は足さない」)。`ADDABLE` を
 *   通さずに「テスト」を直に書いていた 8 つのテスト(20 か所)も、同じ文字列を指す定数 `CONFIRMED` に替えた。期待
 *   (足す・足さない・回数・既定の動作)は変えていない
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import type { SshHostList } from '$lib/agents/snapshot';
import MachinesSheet from './MachinesSheet.svelte';

const hosts: SshHostList = { config_hosts: ['mac-mini', 'nas'], selected: ['nas'], warnings: [] };

/** 足せる文字列の 2 つの形(どちらも `parseAddedHost` が通す)。 */
const ADDABLE = [
	{ what: 'ASCII の user@host:port', text: 'alice@vps:2222' },
	{ what: '変換で確定した ASCII の文字列', text: 'build.example.com' },
] as const;
/** 変換で確定した文字列(足せる文字列の 2 つ目と同じ。Issue #1038 より前は日本語の「テスト」だった)。 */
const CONFIRMED = ADDABLE[1].text;

/** 「十分な時間」: 人が次の鍵を押すまでの十分に長い時間(何かの長さを縛る数ではない)。 */
const LONG_AFTER_MS = 5_000;
/** キーリピートが始まるまでと、リピートの間(macOS の既定に近い数。何かの長さを縛る数ではない)。 */
const REPEAT_DELAY_MS = 500;
const REPEAT_EVERY_MS = 90;

const flushAsync = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
/** 本物の時計で、描画を落ち着かせる(偽の時計にする前に呼ぶ)。 */
async function settle() {
	for (let i = 0; i < 8; i++) await Promise.resolve();
	await tick();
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
	isComposing: boolean;
	keyCode: number;
	/** キーリピートの keydown か(`KeyboardEvent.repeat`)。 */
	repeat: boolean;
}
function enterEvent(type: 'keydown' | 'keyup', shape: KeyShape): KeyboardEvent {
	const event = new KeyboardEvent(type, { key: 'Enter', code: 'Enter', isComposing: shape.isComposing, repeat: shape.repeat, bubbles: true, cancelable: true });
	Object.defineProperty(event, 'keyCode', { get: () => shape.keyCode });
	Object.defineProperty(event, 'which', { get: () => shape.keyCode });
	return stamp(event);
}

/** 変換を確定した Enter の keydown(WebKit: compositionend の後に `isComposing: false`・`keyCode: 229`)。 */
const confirmingEnter = () => enterEvent('keydown', { isComposing: false, keyCode: 229, repeat: false });
/** 変換中の Enter の keydown(compositionend より前に届く形= `isComposing: true`・`keyCode: 229`)。 */
const composingEnter = () => enterEvent('keydown', { isComposing: true, keyCode: 229, repeat: false });
/** 普通の Enter: 入力中の文字が無いとき(`isComposing: false`・`keyCode: 13`)。リピートではない(`repeat: false`)。 */
const plainEnter = () => enterEvent('keydown', { isComposing: false, keyCode: 13, repeat: false });
/** キーリピートの Enter: 押し続けている間に OS が送り続ける keydown(`isComposing: false`・`keyCode: 13`・`repeat: true`)。 */
const repeatEnter = () => enterEvent('keydown', { isComposing: false, keyCode: 13, repeat: true });
const enterKeyup = () => enterEvent('keyup', { isComposing: false, keyCode: 13, repeat: false });
/** その keydown がキーリピートの Enter の形か(送ったイベントの形の確かめ)。 */
const isRepeatEnter = (event: KeyboardEvent) => event.key === 'Enter' && !event.isComposing && event.keyCode === 13 && event.repeat;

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

/** 変換なしで文字列を入れる(貼り付けや英字の入力)。 */
async function typePlain(input: HTMLInputElement, text: string) {
	input.focus();
	await setValue(input, text);
}

/** 変換を始める: 入力中の文字(marked text)が欄に入る。確定はしない。 */
async function startComposition(input: HTMLInputElement, marked: string) {
	input.focus();
	await send(input, composition('compositionstart', ''));
	await setValue(input, marked, true);
	await send(input, composition('compositionupdate', marked));
}

/** compositionend と、変換を終わらせた鍵そのものの keydown を、同じ同期の流れで送る(間に何も挟まない)。 */
async function endCompositionThenKeydown(target: EventTarget, data: string, keydown: () => KeyboardEvent): Promise<KeyboardEvent> {
	const event = keydown();
	target.dispatchEvent(composition('compositionend', data));
	target.dispatchEvent(event);
	await tick();
	return event;
}

/** 十分な時間が経つ(偽の時計を進める)。 */
async function longAfter() {
	await vi.advanceTimersByTimeAsync(LONG_AFTER_MS);
	await tick();
}

/**
 * 鍵を押し続けている間のキーリピート: リピートが始まるまで待ち、リピートの Enter の keydown を `times` 回送る(間に keyup は無い)。
 * 送ったイベントを返す。
 */
async function holdRepeats(target: EventTarget, times: number): Promise<KeyboardEvent[]> {
	const sent: KeyboardEvent[] = [];
	for (let i = 0; i < times; i++) {
		await vi.advanceTimersByTimeAsync(i === 0 ? REPEAT_DELAY_MS : REPEAT_EVERY_MS);
		const event = repeatEnter();
		await send(target, event);
		sent.push(event);
	}
	return sent;
}

// --- 描画 ------------------------------------------------------------------------------------------

/** シートを描き(本物の時計)、落ち着いてから偽の時計にする。 */
async function renderSheet() {
	const onSetRemoteHosts = vi.fn((_hosts: string[]) => {});
	render(MachinesSheet, { props: { sshHosts: hosts, onSetRemoteHosts, onDone: () => {} } });
	await settle();
	vi.useFakeTimers();
	const input = screen.getByTestId<HTMLInputElement>('machines-add-input');
	const add = screen.getByTestId<HTMLButtonElement>('machines-add');
	return { onSetRemoteHosts, input, add };
}

afterEach(() => {
	vi.useRealTimers();
	cleanup();
});

// ---------------------------------------------------------------------------
// 1. 変換を確定した Enter: isComposing が false で keyCode 229
// ---------------------------------------------------------------------------

describe('#1033 の 1: Other host の欄 — isComposing が false で keyCode 229 の Enter(変換を確定した Enter)ではホストを足さない', () => {
	for (const { what, text } of ADDABLE) {
		it(`${what}(${text}): compositionend の後に届いた確定の Enter で onSetRemoteHosts を呼ばず、欄の文字列も消さない`, async () => {
			const { onSetRemoteHosts, input, add } = await renderSheet();
			await startComposition(input, text);
			expect(add.disabled, 'the text is one the sheet can add').toBe(false);
			const event = await endCompositionThenKeydown(input, text, confirmingEnter);
			expect(event.key === 'Enter' && !event.isComposing && event.keyCode === 229, 'the event is the Enter with isComposing false and keyCode 229').toBe(true);
			expect(onSetRemoteHosts).not.toHaveBeenCalled();
			expect(input.value).toBe(text);
			expect(add.disabled, 'the text is still there to add').toBe(false);
		});

		it(`${what}(${text}): compositionend が先に届いていなくても呼ばず、欄の文字列も消さない`, async () => {
			const { onSetRemoteHosts, input, add } = await renderSheet();
			await typePlain(input, text);
			expect(add.disabled, 'the text is one the sheet can add').toBe(false);
			await send(input, confirmingEnter());
			expect(onSetRemoteHosts).not.toHaveBeenCalled();
			expect(input.value).toBe(text);
			expect(add.disabled).toBe(false);
		});
	}

	it('何度届いても足さない(keyup をはさんで 2 回)', async () => {
		const { onSetRemoteHosts, input, add } = await renderSheet();
		await startComposition(input, CONFIRMED);
		expect(add.disabled).toBe(false);
		await endCompositionThenKeydown(input, CONFIRMED, confirmingEnter);
		await send(input, enterKeyup());
		await send(input, confirmingEnter());
		await send(input, enterKeyup());
		expect(onSetRemoteHosts).not.toHaveBeenCalled();
		expect(input.value).toBe(CONFIRMED);
	});
});

// ---------------------------------------------------------------------------
// 2. 変換中の Enter: isComposing が true で keyCode 229
// ---------------------------------------------------------------------------

describe('#1033 の 2: Other host の欄 — isComposing が true で keyCode 229 の Enter(変換中の Enter)でもホストを足さない', () => {
	for (const { what, text } of ADDABLE) {
		it(`${what}(${text})が入力中: onSetRemoteHosts を呼ばず、欄の文字列も消さない`, async () => {
			const { onSetRemoteHosts, input, add } = await renderSheet();
			await startComposition(input, text);
			expect(add.disabled, 'the text is one the sheet can add').toBe(false);
			const event = composingEnter();
			await send(input, event);
			expect(event.key === 'Enter' && event.isComposing && event.keyCode === 229, 'the event is the Enter with isComposing true and keyCode 229').toBe(true);
			expect(onSetRemoteHosts).not.toHaveBeenCalled();
			expect(input.value).toBe(text);
			expect(add.disabled).toBe(false);
		});
	}
});

// ---------------------------------------------------------------------------
// 3. 守り: その Enter の既定の動作を止めない
// ---------------------------------------------------------------------------

describe('#1033 の 3(守り): 変換の Enter の既定の動作を止めない(確定は IME に任せる=preventDefault しない)', () => {
	it('変換を確定した Enter(isComposing false・keyCode 229)', async () => {
		const { input } = await renderSheet();
		await startComposition(input, CONFIRMED);
		const event = await endCompositionThenKeydown(input, CONFIRMED, confirmingEnter);
		expect(event.defaultPrevented).toBe(false);
	});

	it('変換中の Enter(isComposing true・keyCode 229)', async () => {
		const { input } = await renderSheet();
		await startComposition(input, CONFIRMED);
		const event = composingEnter();
		await send(input, event);
		expect(event.defaultPrevented).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// 4. 守り: 変換に関わらない足し方は今までどおり
// ---------------------------------------------------------------------------

describe('#1033 の 4(守り): 入力中の文字が無いときの普通の Enter と Add のボタンは今までどおり 1 回だけ足して欄を空にする', () => {
	for (const { what, text } of ADDABLE) {
		it(`${what}(${text}): 普通の Enter(keyCode 13・isComposing false)で onSetRemoteHosts を 1 回(今の一覧にその文字列を足したもの)・欄は空`, async () => {
			const { onSetRemoteHosts, input } = await renderSheet();
			await typePlain(input, text);
			const event = plainEnter();
			await send(input, event);
			expect(!event.isComposing && event.keyCode === 13, 'the event is the plain Enter').toBe(true);
			expect(onSetRemoteHosts).toHaveBeenCalledTimes(1);
			expect(onSetRemoteHosts).toHaveBeenLastCalledWith(['nas', text]);
			expect(input.value).toBe('');
		});
	}

	it('変換を Enter で確定した後(compositionend → Enter の keydown〔keyCode 229〕→ keyup、時間が経った後)の普通の Enter まで合わせて、確定した文字列が 1 回だけ足されて欄は空', async () => {
		const { onSetRemoteHosts, input } = await renderSheet();
		await startComposition(input, CONFIRMED);
		await endCompositionThenKeydown(input, CONFIRMED, confirmingEnter);
		await send(input, enterKeyup());
		await longAfter();
		await send(input, plainEnter());
		await send(input, enterKeyup());
		expect(onSetRemoteHosts).toHaveBeenCalledTimes(1);
		expect(onSetRemoteHosts).toHaveBeenLastCalledWith(['nas', CONFIRMED]);
		expect(input.value).toBe('');
	});

	it('Add のボタン: 押すと 1 回足して欄は空', async () => {
		const { onSetRemoteHosts, input, add } = await renderSheet();
		await typePlain(input, CONFIRMED);
		expect(add.disabled).toBe(false);
		add.click();
		await tick();
		expect(onSetRemoteHosts).toHaveBeenCalledTimes(1);
		expect(onSetRemoteHosts).toHaveBeenLastCalledWith(['nas', CONFIRMED]);
		expect(input.value).toBe('');
	});

	it('足せない文字列(空白を含む): 普通の Enter でも keyCode 229 の Enter でも足さず、欄の文字列はそのまま', async () => {
		const { onSetRemoteHosts, input, add } = await renderSheet();
		await typePlain(input, 'bad host');
		expect(add.disabled).toBe(true);
		await send(input, plainEnter());
		await send(input, confirmingEnter());
		expect(onSetRemoteHosts).not.toHaveBeenCalled();
		expect(input.value).toBe('bad host');
	});

	it('空の欄: 普通の Enter でも keyCode 229 の Enter でも足さない', async () => {
		const { onSetRemoteHosts, input } = await renderSheet();
		input.focus();
		await send(input, plainEnter());
		await send(input, confirmingEnter());
		expect(onSetRemoteHosts).not.toHaveBeenCalled();
		expect(input.value).toBe('');
	});
});

// ---------------------------------------------------------------------------
// 5. 通し
// ---------------------------------------------------------------------------

describe('#1033 の 5: 通し — 変換を確定する Enter では足さず文字列が残り、入力中の文字が無くなった後の Enter で 1 回だけ足す', () => {
	for (const { what, text } of ADDABLE) {
		it(`${what}(${text}): compositionstart → 確定の Enter(isComposing false・keyCode 229)→ keyup → 普通の Enter`, async () => {
			const { onSetRemoteHosts, input, add } = await renderSheet();

			// 入力中(確定前)。
			await startComposition(input, text);
			expect(add.disabled).toBe(false);

			// 確定の Enter: compositionend が先に届き、その鍵の keydown(isComposing false・keyCode 229)が続く。足さない。
			await endCompositionThenKeydown(input, text, confirmingEnter);
			expect(onSetRemoteHosts, 'the Enter that confirmed the conversion adds no host').not.toHaveBeenCalled();
			expect(input.value, 'the confirmed text stays in the field').toBe(text);
			await send(input, enterKeyup());
			expect(onSetRemoteHosts).not.toHaveBeenCalled();

			// 普通の Enter: 入力中の文字は無い。確定した文字列を 1 回だけ足して、欄を空にする。
			await longAfter();
			await send(input, plainEnter());
			await send(input, enterKeyup());
			expect(onSetRemoteHosts, 'the Enter with no marked text adds the host once').toHaveBeenCalledTimes(1);
			expect(onSetRemoteHosts).toHaveBeenLastCalledWith(['nas', text]);
			expect(input.value).toBe('');
		});
	}

	it('変換中の Enter(isComposing true・keyCode 229)が compositionend より前に届く形でも同じ: 足さず文字列が残り、後の普通の Enter で 1 回', async () => {
		const { onSetRemoteHosts, input } = await renderSheet();
		await startComposition(input, CONFIRMED);
		await send(input, composingEnter());
		await send(input, composition('compositionend', CONFIRMED));
		expect(onSetRemoteHosts, 'the Enter during the conversion adds no host').not.toHaveBeenCalled();
		expect(input.value).toBe(CONFIRMED);
		await send(input, enterKeyup());
		expect(onSetRemoteHosts).not.toHaveBeenCalled();

		await longAfter();
		await send(input, plainEnter());
		expect(onSetRemoteHosts).toHaveBeenCalledTimes(1);
		expect(onSetRemoteHosts).toHaveBeenLastCalledWith(['nas', CONFIRMED]);
		expect(input.value).toBe('');
	});
});

// ---------------------------------------------------------------------------
// 6. キーリピートの Enter: isComposing が false・keyCode 13・repeat が true
// ---------------------------------------------------------------------------

describe('#1033 の 6: Other host の欄 — キーリピートの Enter(keyCode 13・isComposing false・repeat true)ではホストを足さない', () => {
	for (const { what, text } of ADDABLE) {
		it(`${what}(${text})が入っている欄に届いたリピートの Enter で onSetRemoteHosts を呼ばず、欄の文字列も消さない`, async () => {
			const { onSetRemoteHosts, input, add } = await renderSheet();
			await typePlain(input, text);
			expect(add.disabled, 'the text is one the sheet can add').toBe(false);
			const event = repeatEnter();
			await send(input, event);
			expect(isRepeatEnter(event), 'the event is the Enter with keyCode 13, isComposing false and repeat true').toBe(true);
			expect(onSetRemoteHosts).not.toHaveBeenCalled();
			expect(input.value).toBe(text);
			expect(add.disabled, 'the text is still there to add').toBe(false);
		});
	}

	it('変換を確定した Enter(keyCode 229)の直後(時間をあけない)に届いたリピートの Enter でも足さず、確定した文字列が残る', async () => {
		const { onSetRemoteHosts, input, add } = await renderSheet();
		await startComposition(input, CONFIRMED);
		expect(add.disabled).toBe(false);
		await endCompositionThenKeydown(input, CONFIRMED, confirmingEnter);
		const event = repeatEnter();
		await send(input, event);
		expect(isRepeatEnter(event)).toBe(true);
		expect(onSetRemoteHosts).not.toHaveBeenCalled();
		expect(input.value).toBe(CONFIRMED);
		expect(add.disabled).toBe(false);
	});

	it('何度届いても足さない(リピートが始まるまで待ち、間をあけて 5 回。途中のどの 1 回の後も、呼ばれず文字列が残る)', async () => {
		const { onSetRemoteHosts, input, add } = await renderSheet();
		await typePlain(input, 'alice@vps:2222');
		expect(add.disabled).toBe(false);
		for (let i = 1; i <= 5; i++) {
			await vi.advanceTimersByTimeAsync(i === 1 ? REPEAT_DELAY_MS : REPEAT_EVERY_MS);
			await send(input, repeatEnter());
			expect(onSetRemoteHosts, `after key-repeat Enter ${i}`).not.toHaveBeenCalled();
			expect(input.value, `after key-repeat Enter ${i}`).toBe('alice@vps:2222');
		}
		expect(add.disabled).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// 7. 通し(長押し)
// ---------------------------------------------------------------------------

describe('#1033 の 7: 通し(長押し)— 確定の Enter を押し続けても足さず文字列が残り、離した後の普通の Enter で 1 回だけ足す', () => {
	for (const { what, text } of ADDABLE) {
		it(`${what}(${text}): compositionstart → compositionend → 確定の Enter(keyCode 229・repeat false)→ リピートの Enter(keyCode 13・repeat true)×3 → keyup → 普通の Enter(repeat false)`, async () => {
			const { onSetRemoteHosts, input, add } = await renderSheet();

			// 入力中(確定前)。
			await startComposition(input, text);
			expect(add.disabled).toBe(false);

			// 確定の Enter(押し始め): compositionend が先に届き、その鍵の keydown(isComposing false・keyCode 229・repeat false)が続く。
			const first = await endCompositionThenKeydown(input, text, confirmingEnter);
			expect(first.keyCode === 229 && !first.repeat, 'the first keydown of the held key is the confirming Enter, not a repeat').toBe(true);
			expect(onSetRemoteHosts, 'the Enter that confirmed the conversion adds no host').not.toHaveBeenCalled();

			// 押し続ける: リピートの Enter(変換は終わっているので keyCode 13・isComposing false、repeat true)。足さない。
			const repeats = await holdRepeats(input, 3);
			expect(repeats.every(isRepeatEnter), 'the keydowns of the hold are key-repeat Enters').toBe(true);
			expect(onSetRemoteHosts, 'the key-repeat Enters of the held key add no host').not.toHaveBeenCalled();
			expect(input.value, 'the confirmed text stays in the field').toBe(text);
			expect(add.disabled, 'the text is still there to add').toBe(false);

			// 離す。
			await send(input, enterKeyup());
			expect(onSetRemoteHosts).not.toHaveBeenCalled();
			expect(input.value).toBe(text);

			// 普通の Enter(リピートではない): 確定した文字列を 1 回だけ足して、欄を空にする。
			await longAfter();
			const plain = plainEnter();
			await send(input, plain);
			await send(input, enterKeyup());
			expect(plain.keyCode === 13 && !plain.repeat, 'the last Enter is a plain one, not a repeat').toBe(true);
			expect(onSetRemoteHosts, 'the Enter with no marked text adds the host once').toHaveBeenCalledTimes(1);
			expect(onSetRemoteHosts).toHaveBeenLastCalledWith(['nas', text]);
			expect(input.value).toBe('');
		});
	}
});

// ---------------------------------------------------------------------------
// 8. 守り: リピートでない Enter は今までどおり・リピートの Enter の既定の動作を止めない
// ---------------------------------------------------------------------------

describe('#1033 の 8(守り): リピートでない普通の Enter は今までどおり 1 回足す・普通の Enter の長押しでも 1 回だけ・リピートの Enter の既定の動作を止めない', () => {
	it('リピートでない普通の Enter(keyCode 13・isComposing false・repeat false)は 1 回足して欄を空にする', async () => {
		const { onSetRemoteHosts, input } = await renderSheet();
		await typePlain(input, 'alice@vps:2222');
		const event = plainEnter();
		await send(input, event);
		expect(event.key === 'Enter' && !event.isComposing && event.keyCode === 13 && event.repeat === false, 'the event is the plain Enter with repeat false').toBe(true);
		expect(onSetRemoteHosts).toHaveBeenCalledTimes(1);
		expect(onSetRemoteHosts).toHaveBeenLastCalledWith(['nas', 'alice@vps:2222']);
		expect(input.value).toBe('');
	});

	for (const { what, text } of ADDABLE) {
		it(`${what}(${text}): 普通の Enter の長押し(1 回目の keydown〔repeat false〕→ リピートの Enter ×3 → keyup)で足すのは 1 回だけ・欄は空`, async () => {
			const { onSetRemoteHosts, input } = await renderSheet();
			await typePlain(input, text);
			await send(input, plainEnter());
			expect(onSetRemoteHosts, 'the first keydown of the held key adds the host').toHaveBeenCalledTimes(1);
			expect(input.value).toBe('');
			const repeats = await holdRepeats(input, 3);
			expect(repeats.every(isRepeatEnter)).toBe(true);
			await send(input, enterKeyup());
			expect(onSetRemoteHosts, 'the key-repeat Enters add nothing more').toHaveBeenCalledTimes(1);
			expect(onSetRemoteHosts).toHaveBeenLastCalledWith(['nas', text]);
			expect(input.value).toBe('');
		});
	}

	it('足せる文字列が入っている欄のリピートの Enter の既定の動作を止めない(preventDefault しない)', async () => {
		const { input, add } = await renderSheet();
		await typePlain(input, 'alice@vps:2222');
		expect(add.disabled).toBe(false);
		const event = repeatEnter();
		await send(input, event);
		expect(isRepeatEnter(event)).toBe(true);
		expect(event.defaultPrevented).toBe(false);
	});

	it('変換を確定した Enter に続くリピートの Enter の既定の動作を止めない(preventDefault しない)', async () => {
		const { input } = await renderSheet();
		await startComposition(input, CONFIRMED);
		await endCompositionThenKeydown(input, CONFIRMED, confirmingEnter);
		const repeats = await holdRepeats(input, 2);
		expect(repeats.every(isRepeatEnter)).toBe(true);
		expect(repeats.map((event) => event.defaultPrevented)).toEqual([false, false]);
	});
});
