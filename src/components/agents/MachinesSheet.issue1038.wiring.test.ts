/**
 * Issue #1038 の受け入れテスト — Machines のシートの Other host の欄が、日本語などの非 ASCII の文字列をホストとして足さず、欄の下に
 * 理由を出すこと(component プロジェクト・JSDOM)。
 * 正本= GitHub Issue #1038 と、由谷の承認(2026-12-13。Issue のコメント「#1038の１、２を承認します」)。判定の関数= `src/lib/agents/
 * issue1038-added-host.acceptance.test.ts`(`parseAddedHost`・`addedHostProblem`)、Rust の側= `src-tauri/tests/acceptance_issue1038.rs`。
 * 3 つの入口(File ▸ SSH Machines…・Dashboard の Add SSH Machine…・Agents の窓の Machines…)は同じ部品 `MachinesSheet.svelte` を描くので、
 * この部品で縛る。
 *
 * ## implementer への契約(`src/components/agents/MachinesSheet.svelte`。方法・見た目は縛らない)
 * 1. Other host の欄(`data-testid="machines-add-input"`)の文字列が「前後の空白を除いて空でなく、足せない」間、欄より後ろ(シートの中)に
 *    `data-testid="machines-add-problem"` の要素を 1 つ描く。文言は `addedHostProblem(欄の文字列)`(`$lib/agents/snapshot` の
 *    `ADDED_HOST_PROBLEM_NON_ASCII` か `ADDED_HOST_PROBLEM_SHAPE`)。要素は空でない `id` を持つ
 * 2. その間、欄に `aria-invalid="true"` と、理由の要素の `id` を含む `aria-describedby` を付ける
 * 3. 空・空白だけ・足せる文字列のときは、理由の要素は DOM に無く、`aria-invalid="true"` も付かない(`aria-describedby` が、無い要素を
 *    指さない)
 * 4. 理由は欄の文字列だけから決まる(状態を持たない)。`input` イベントのたびに変わる: 打った文字・貼り付け・値の代入・変換中
 *    (`isComposing` の `input`)のどれでも同じ。足した後(欄が空)は消える。一覧(`sshHosts`)が届き直しても、欄の文字列が同じなら同じ
 * 5. 非 ASCII の文字列が入っている間、Add のボタンは disabled。Add を押しても、普通の Enter(`keyCode: 13`・`repeat: false`)でも、
 *    `onSetRemoteHosts` を呼ばず、欄の文字列を消さない
 * 6. #1033 の守りと食い違わない: 理由が出ている欄で、変換を確定した Enter(`keyCode: 229`)・変換中の Enter・キーリピートの Enter・
 *    普通の Enter のどれも足さず、文字列が残る。`keyCode: 229` の Enter とキーリピートの Enter の既定の動作は止めない
 * 7. 足せる文字列に直すと理由が消え、普通の Enter で 1 回だけ足して欄が空になる(今までどおり)
 *
 * ## 時間(テストの時計)
 * `MachinesSheet.issue1033.wiring.test.ts` と同じ。「足す」と期待する普通の Enter が、変換の終わりや `keyCode: 229` の Enter の後に
 * 続くときは、その前に偽の時計を `LONG_AFTER_MS`(5 秒)進める(compositionend の直後の、リピートでない普通の Enter で足すかどうかは
 * #1033 が縛っていない所なので、ここでも縛らない)。
 *
 * ## 実装の前に赤になるテストと、今も緑の守り(直す前のコードで、このファイルを流して確かめた)
 * **赤(理由=未実装)**: describe「#1038 の 1」「#1038 の 3」「#1038 の 4」「#1038 の 5」の全部と、「#1038 の 6」の 1 つ目。今のシートには
 * 理由の要素も `aria-invalid` も無く(`addedHostProblem` と 2 つの定数も無い)、`parseAddedHost` が非 ASCII を通すので、`テスト` が入った
 * 欄は Add が押せ、普通の Enter で `onSetRemoteHosts(['nas', 'テスト'])` を呼んで欄を空にする。
 * **今も緑(守り)**: describe「#1038 の 2」(空・空白だけ・足せる文字列では理由が無く、ASCII のホストは今までどおり 1 回足せる)と、
 * 「#1038 の 6」の 2 つ目(前後にだけ非 ASCII の空白が付いた形で、理由と Add が食い違わない)。直しすぎ(いつも理由を出す・ASCII の
 * ホストまで足せなくする)を赤にする。
 *
 * ## 判断の記録(test-writer 2026-12-13)
 * - 理由は、形の悪い ASCII の文字列(`bad host`・`user@`・`host:99999`)でも出る(Issue の期待「ssh のホストとして使えない文字列
 *   (非 ASCII を含む)は足さず、欄の下に理由を出す」)。`user@host` を打つ途中の `user@` でも出る。煩わしいかどうかは試用で見る
 * - 変換中に欄に入っている仮名でも理由を出す、と縛った(欄の文字列だけから決まる=状態を持たない。変換中は出さない、の向きにすると、確定前と確定後で理由が出たり消えたりする)
 * - 「欄の下」は、DOM の順(欄より後ろ・シートの中)だけで縛る。見た目(位置・色・余白)は縛らない。`role`・`aria-live` も縛らない
 *   (入力のたびに変わる文なので、読み上げを強める印を付けるかどうかは実装と試用に任せる)
 * - 理由が無いときの `aria-invalid` は「`true` でない」で縛る(属性が無い・`false` のどちらでもよい)
 * - 足せない欄での普通の Enter の既定の動作(止めるかどうか)は縛らない(Issue に無い。#1033 も縛っていない)
 * - 前後にだけ非 ASCII の空白(U+3000 など)が付いた形は、足すか弾くかを縛らない(判定の関数のテストと同じ)。理由が出ている ⇔
 *   Add が押せない、だけを縛る
 * - 足されないことは、同じ流れの中で、ASCII に直せば 1 回足されることと対で確かめる(足せない別の理由での空振りの緑にしない)
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { ADDED_HOST_PROBLEM_NON_ASCII, ADDED_HOST_PROBLEM_SHAPE, type SshHostList } from '$lib/agents/snapshot';
import MachinesSheet from './MachinesSheet.svelte';

const hosts: SshHostList = { config_hosts: ['mac-mini', 'nas'], selected: ['nas'], warnings: [] };

/** 足せる ASCII のホスト(一覧に無いもの)。 */
const ASCII_HOST = 'build.example.com';

/** 非 ASCII の文字列(どれも足せない。理由は非 ASCII のもの)。 */
const NON_ASCII = [
	{ what: 'カタカナ', text: 'テスト' },
	{ what: '漢字', text: '自宅' },
	{ what: 'ひらがな', text: 'じたく' },
	{ what: '全角の英数字', text: 'ｈｏｓｔ１' },
	{ what: '全角の @ と :', text: 'user＠host：22' },
	{ what: 'アクセント付きのラテン文字', text: 'café' },
	{ what: '絵文字', text: 'host😀' },
	{ what: 'user の側だけ非 ASCII', text: 'ユーザ@host:22' },
	{ what: 'host の側だけ非 ASCII', text: 'user@自宅:2222' },
	{ what: 'ASCII の中に 1 文字だけ', text: 'mac-miniー' },
	{ what: '見えない非 ASCII(U+200B)', text: 'ho\u200bst' },
	{ what: '見えない非 ASCII(U+00A0)', text: 'ho\u00a0st' },
] as const;

/** 形の悪い ASCII の文字列(今までも足せない。理由は形のもの)。 */
const BAD_SHAPE = ['bad host', 'user@', 'host:99999', 'a*b', 'h'.repeat(256)] as const;

/** 足せる ASCII の文字列。 */
const ADDABLE = ['alice@vps:2222', 'mac-mini', 'host:22', '10.0.0.5', ASCII_HOST, 'xn--eckwd4c7cu47r2wf.jp', 'web_01+blue', 'h'.repeat(255)] as const;

/** 「十分な時間」: 人が次の鍵を押すまでの十分に長い時間(何かの長さを縛る数ではない)。 */
const LONG_AFTER_MS = 5_000;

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
/** 変換中の Enter の keydown(`isComposing: true`・`keyCode: 229`)。 */
const composingEnter = () => enterEvent('keydown', { isComposing: true, keyCode: 229, repeat: false });
/** 普通の Enter: 入力中の文字が無いとき(`isComposing: false`・`keyCode: 13`・`repeat: false`)。 */
const plainEnter = () => enterEvent('keydown', { isComposing: false, keyCode: 13, repeat: false });
/** キーリピートの Enter(`isComposing: false`・`keyCode: 13`・`repeat: true`)。 */
const repeatEnter = () => enterEvent('keydown', { isComposing: false, keyCode: 13, repeat: true });
const enterKeyup = () => enterEvent('keyup', { isComposing: false, keyCode: 13, repeat: false });

function composition(type: 'compositionstart' | 'compositionupdate' | 'compositionend', data: string): CompositionEvent {
	return stamp(new CompositionEvent(type, { data, bubbles: true, cancelable: type !== 'compositionend' }));
}

async function send(target: EventTarget, event: Event) {
	target.dispatchEvent(event);
	await tick();
}

/** 欄の文字列の入り方。 */
type Way = 'typed' | 'pasted' | 'assigned' | 'composing';
/** 入り方ごとに確かめる文字列: 打った文字は全部、貼り付けと値の代入は代表の 3 つ(日本語・全角の記号・見えない U+200B)。 */
const PASTED_OR_ASSIGNED = [NON_ASCII[0], NON_ASCII[4], NON_ASCII[10]];
const WAYS: { way: Exclude<Way, 'composing'>; what: string; texts: readonly { what: string; text: string }[] }[] = [
	{ way: 'typed', what: '打った文字(insertText の input)', texts: NON_ASCII },
	{ way: 'pasted', what: '貼り付け(insertFromPaste の input)', texts: PASTED_OR_ASSIGNED },
	{ way: 'assigned', what: '値の代入(inputType の無い input)', texts: PASTED_OR_ASSIGNED },
];

/** 欄の文字列を変える(ブラウザと同じく value を変えてから `input` を送る)。 */
async function setValue(input: HTMLInputElement, value: string, way: Way = 'typed') {
	input.focus();
	input.value = value;
	const event =
		way === 'assigned'
			? new Event('input', { bubbles: true })
			: way === 'pasted'
				? new InputEvent('input', { bubbles: true, data: null, inputType: 'insertFromPaste', isComposing: false })
				: new InputEvent('input', { bubbles: true, data: value, inputType: way === 'composing' ? 'insertCompositionText' : 'insertText', isComposing: way === 'composing' });
	await send(input, stamp(event));
}

/** 変換を始める: 入力中の文字(marked text)が欄に入る。確定はしない。 */
async function startComposition(input: HTMLInputElement, marked: string) {
	input.focus();
	await send(input, composition('compositionstart', ''));
	await setValue(input, marked, 'composing');
	await send(input, composition('compositionupdate', marked));
}

/** 変換の候補が替わる: 入力中の文字が `marked` になる(まだ確定しない)。 */
async function updateComposition(input: HTMLInputElement, marked: string) {
	await setValue(input, marked, 'composing');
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

// --- 描画と、理由の読み方 ---------------------------------------------------------------------------

/** シートを描き(本物の時計)、落ち着いてから偽の時計にする。 */
async function renderSheet() {
	const onSetRemoteHosts = vi.fn((_hosts: string[]) => {});
	const result = render(MachinesSheet, { props: { sshHosts: hosts, onSetRemoteHosts, onDone: () => {} } });
	await settle();
	vi.useFakeTimers();
	const input = screen.getByTestId<HTMLInputElement>('machines-add-input');
	const add = screen.getByTestId<HTMLButtonElement>('machines-add');
	return { onSetRemoteHosts, input, add, rerender: result.rerender };
}

const problems = () => screen.queryAllByTestId('machines-add-problem');
const describedBy = (input: HTMLInputElement) => (input.getAttribute('aria-describedby') ?? '').split(/\s+/).filter((id) => id !== '');

/** 理由が出ている: 要素が 1 つ・文言・欄より後ろでシートの中・欄の `aria-invalid` と `aria-describedby`・Add は押せない。 */
function expectProblem(input: HTMLInputElement, add: HTMLButtonElement, reason: string, when: string) {
	const found = problems();
	expect(found.length, `${when}: one machines-add-problem element`).toBe(1);
	const problem = found[0]!;
	expect(typeof reason === 'string' && reason !== '', `${when}: the reason is one of the exported constants`).toBe(true);
	expect(problem.textContent?.trim(), `${when}: the words of the reason`).toBe(reason);
	expect(screen.getByTestId('machines-sheet').contains(problem), `${when}: the reason is in the sheet`).toBe(true);
	expect((input.compareDocumentPosition(problem) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0, `${when}: the reason comes after the field`).toBe(true);
	expect(input.contains(problem) || screen.getByTestId('machines-list').contains(problem), `${when}: the reason is not in the list of hosts`).toBe(false);
	expect(problem.id, `${when}: the reason has an id`).not.toBe('');
	expect(input.getAttribute('aria-invalid'), `${when}: aria-invalid on the field`).toBe('true');
	expect(describedBy(input), `${when}: aria-describedby names the reason`).toContain(problem.id);
	expect(add.disabled, `${when}: Add is disabled`).toBe(true);
}

/** 理由が出ていない: 要素が無い・欄の `aria-invalid` が true でない・`aria-describedby` が無い要素を指さない。 */
function expectNoProblem(input: HTMLInputElement, when: string) {
	expect(problems().length, `${when}: no machines-add-problem element`).toBe(0);
	expect(input.getAttribute('aria-invalid'), `${when}: no aria-invalid="true" on the field`).not.toBe('true');
	for (const id of describedBy(input)) {
		expect(document.getElementById(id), `${when}: aria-describedby does not name a missing element (${id})`).not.toBeNull();
	}
}

afterEach(() => {
	vi.useRealTimers();
	cleanup();
});

// ---------------------------------------------------------------------------
// 1. 足せない文字列が入っている間、欄の下に理由が出る
// ---------------------------------------------------------------------------

describe('#1038 の 1: Other host の欄 — 足せない文字列が入っている間、欄の下に理由が出る(machines-add-problem・aria-invalid・aria-describedby)', () => {
	for (const { what, text } of NON_ASCII) {
		it(`${what}(${JSON.stringify(text)}): 非 ASCII の理由が出て、Add は押せない`, async () => {
			const { input, add } = await renderSheet();
			await setValue(input, text);
			expectProblem(input, add, ADDED_HOST_PROBLEM_NON_ASCII, 'a text that is not ASCII');
		});
	}

	for (const text of BAD_SHAPE) {
		it(`形の悪い ASCII の文字列(${JSON.stringify(text.slice(0, 16))}・${text.length} 文字): 形の理由が出て、Add は押せない`, async () => {
			const { input, add } = await renderSheet();
			await setValue(input, text);
			expectProblem(input, add, ADDED_HOST_PROBLEM_SHAPE, 'an ASCII text of a bad shape');
		});
	}

	it('非 ASCII とほかの形の悪さが重なるときは、非 ASCII の理由(自宅 サーバ・ユーザ@・前後に空白)', async () => {
		const { input, add } = await renderSheet();
		for (const text of ['自宅 サーバ', 'ユーザ@', '  自宅  ', '自宅:99999']) {
			await setValue(input, text);
			expectProblem(input, add, ADDED_HOST_PROBLEM_NON_ASCII, JSON.stringify(text));
		}
	});

	it('2 つの理由は違う文で、どちらも空でない', () => {
		expect(typeof ADDED_HOST_PROBLEM_NON_ASCII).toBe('string');
		expect(typeof ADDED_HOST_PROBLEM_SHAPE).toBe('string');
		expect(ADDED_HOST_PROBLEM_NON_ASCII).not.toBe('');
		expect(ADDED_HOST_PROBLEM_SHAPE).not.toBe('');
		expect(ADDED_HOST_PROBLEM_NON_ASCII).not.toBe(ADDED_HOST_PROBLEM_SHAPE);
	});
});

// ---------------------------------------------------------------------------
// 2. 守り: 空・空白だけ・足せる文字列では理由が無い
// ---------------------------------------------------------------------------

describe('#1038 の 2(守り): 空・空白だけ・足せる文字列では理由が無く、ASCII のホストは今までどおり足せる', () => {
	it('開いたばかりの空の欄: 理由の要素は無く、aria-invalid も付かない(Add は今までどおり押せない)', async () => {
		const { input, add } = await renderSheet();
		expect(input.value).toBe('');
		expectNoProblem(input, 'an empty field');
		expect(add.disabled).toBe(true);
	});

	it('空白だけ: 理由の要素は無い(Add は今までどおり押せない)', async () => {
		const { input, add } = await renderSheet();
		for (const blank of [' ', '   ', '\t']) {
			await setValue(input, blank);
			expectNoProblem(input, `only white space ${JSON.stringify(blank)}`);
			expect(add.disabled).toBe(true);
		}
	});

	for (const text of ADDABLE) {
		it(`足せる文字列(${JSON.stringify(text.slice(0, 24))}・${text.length} 文字): 理由の要素は無く、Add が押せ、普通の Enter で 1 回足して欄が空になる`, async () => {
			const { onSetRemoteHosts, input, add } = await renderSheet();
			await setValue(input, text);
			expectNoProblem(input, 'a host that can be added');
			expect(add.disabled).toBe(false);
			await send(input, plainEnter());
			expect(onSetRemoteHosts).toHaveBeenCalledTimes(1);
			expect(onSetRemoteHosts).toHaveBeenLastCalledWith(['nas', text]);
			expect(input.value).toBe('');
			expectNoProblem(input, 'after the host was added');
		});
	}

	it('前後に空白の付いた足せる文字列: 理由の要素は無く、空白を落として足す', async () => {
		const { onSetRemoteHosts, input, add } = await renderSheet();
		await setValue(input, `  ${ASCII_HOST}  `);
		expectNoProblem(input, 'a host with white space around it');
		expect(add.disabled).toBe(false);
		add.click();
		await tick();
		expect(onSetRemoteHosts).toHaveBeenCalledTimes(1);
		expect(onSetRemoteHosts).toHaveBeenLastCalledWith(['nas', ASCII_HOST]);
	});
});

// ---------------------------------------------------------------------------
// 3. 理由は欄の文字列から決まる
// ---------------------------------------------------------------------------

describe('#1038 の 3: 理由は欄の文字列だけから決まる(入力のたびに変わる・状態を持たない)', () => {
	it('打ち進めるたびに変わる: 足せる → 形の理由 → 非 ASCII の理由 → 形の理由 → 足せる → 空', async () => {
		const { input, add } = await renderSheet();
		await setValue(input, 'ab');
		expectNoProblem(input, '"ab"');
		expect(add.disabled).toBe(false);
		await setValue(input, 'a b');
		expectProblem(input, add, ADDED_HOST_PROBLEM_SHAPE, '"a b"');
		await setValue(input, 'a bあ');
		expectProblem(input, add, ADDED_HOST_PROBLEM_NON_ASCII, '"a bあ"');
		await setValue(input, 'a b');
		expectProblem(input, add, ADDED_HOST_PROBLEM_SHAPE, '"a b" again');
		await setValue(input, 'ab');
		expectNoProblem(input, '"ab" again');
		expect(add.disabled).toBe(false);
		await setValue(input, '');
		expectNoProblem(input, 'emptied');
		expect(add.disabled).toBe(true);
	});

	it('1 文字だけの違いで出たり消えたりする(mac-mini ↔ mac-miniー)', async () => {
		const { input, add } = await renderSheet();
		await setValue(input, 'mac-mini');
		expectNoProblem(input, 'mac-mini');
		await setValue(input, 'mac-miniー');
		expectProblem(input, add, ADDED_HOST_PROBLEM_NON_ASCII, 'mac-mini and one katakana mark');
		await setValue(input, 'mac-mini');
		expectNoProblem(input, 'mac-mini again');
		expect(add.disabled).toBe(false);
	});

	it('足した後(欄が空)は理由が無く、続けて非 ASCII を入れるとまた出る', async () => {
		const { onSetRemoteHosts, input, add } = await renderSheet();
		await setValue(input, 'テスト');
		expectProblem(input, add, ADDED_HOST_PROBLEM_NON_ASCII, 'before');
		await setValue(input, ASCII_HOST);
		await send(input, plainEnter());
		expect(onSetRemoteHosts).toHaveBeenCalledTimes(1);
		expect(input.value).toBe('');
		expectNoProblem(input, 'after the add');
		await setValue(input, '自宅');
		expectProblem(input, add, ADDED_HOST_PROBLEM_NON_ASCII, 'after the add, a text that is not ASCII again');
		expect(onSetRemoteHosts).toHaveBeenCalledTimes(1);
	});

	it('一覧(sshHosts)が届き直しても、欄の文字列が同じなら理由もそのまま', async () => {
		const { input, add, rerender } = await renderSheet();
		await setValue(input, '自宅');
		expectProblem(input, add, ADDED_HOST_PROBLEM_NON_ASCII, 'before the list came again');
		await rerender({ sshHosts: { config_hosts: ['mac-mini', 'nas'], selected: ['nas', 'mac-mini'], warnings: [] } });
		await tick();
		const inputNow = screen.getByTestId<HTMLInputElement>('machines-add-input');
		expect(inputNow.value).toBe('自宅');
		expectProblem(inputNow, screen.getByTestId<HTMLButtonElement>('machines-add'), ADDED_HOST_PROBLEM_NON_ASCII, 'after the list came again');
	});
});

// ---------------------------------------------------------------------------
// 4. 非 ASCII の文字列は足さない
// ---------------------------------------------------------------------------

describe('#1038 の 4: 非 ASCII の文字列は足さない(Add のボタン・普通の Enter。打った文字・貼り付け・値の代入のどれで入っても)', () => {
	for (const { way, what: how, texts } of WAYS) {
		for (const { what, text } of texts) {
			it(`${how}・${what}(${JSON.stringify(text)}): Add を押しても普通の Enter でも onSetRemoteHosts を呼ばず、欄の文字列を消さない。ASCII に直せば 1 回足す`, async () => {
				const { onSetRemoteHosts, input, add } = await renderSheet();
				await setValue(input, text, way);
				expect(input.value).toBe(text);
				expect(add.disabled, 'Add is disabled').toBe(true);

				add.click();
				await tick();
				expect(onSetRemoteHosts, 'pressing Add adds nothing').not.toHaveBeenCalled();
				expect(input.value).toBe(text);

				const enter = plainEnter();
				await send(input, enter);
				expect(enter.key === 'Enter' && !enter.isComposing && enter.keyCode === 13 && !enter.repeat, 'the event is the plain Enter').toBe(true);
				expect(onSetRemoteHosts, 'the plain Enter adds nothing').not.toHaveBeenCalled();
				expect(input.value, 'the text stays in the field').toBe(text);
				expectProblem(input, add, ADDED_HOST_PROBLEM_NON_ASCII, 'after the Enter');

				// 対: 同じ欄を ASCII に直せば、理由が消え、普通の Enter で 1 回だけ足す。
				await setValue(input, ASCII_HOST, way);
				expectNoProblem(input, 'after the text was made ASCII');
				expect(add.disabled).toBe(false);
				await send(input, plainEnter());
				expect(onSetRemoteHosts).toHaveBeenCalledTimes(1);
				expect(onSetRemoteHosts).toHaveBeenLastCalledWith(['nas', ASCII_HOST]);
				expect(input.value).toBe('');
			});
		}
	}

	it('Add のボタンの対: 非 ASCII では押しても足さず、ASCII に直して押すと 1 回足して欄が空になる', async () => {
		const { onSetRemoteHosts, input, add } = await renderSheet();
		await setValue(input, 'テスト');
		expect(add.disabled).toBe(true);
		add.click();
		add.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
		await tick();
		expect(onSetRemoteHosts).not.toHaveBeenCalled();
		expect(input.value).toBe('テスト');

		await setValue(input, ASCII_HOST);
		expect(add.disabled).toBe(false);
		add.click();
		await tick();
		expect(onSetRemoteHosts).toHaveBeenCalledTimes(1);
		expect(onSetRemoteHosts).toHaveBeenLastCalledWith(['nas', ASCII_HOST]);
		expect(input.value).toBe('');
	});

	it('普通の Enter を何度押しても足さない(keyup をはさんで 3 回)', async () => {
		const { onSetRemoteHosts, input, add } = await renderSheet();
		await setValue(input, '自宅');
		for (let i = 1; i <= 3; i++) {
			await send(input, plainEnter());
			await send(input, enterKeyup());
			expect(onSetRemoteHosts, `after plain Enter ${i}`).not.toHaveBeenCalled();
			expect(input.value, `after plain Enter ${i}`).toBe('自宅');
		}
		expectProblem(input, add, ADDED_HOST_PROBLEM_NON_ASCII, 'after three Enters');
	});
});

// ---------------------------------------------------------------------------
// 5. 変換(IME)と組み合わせても食い違わない
// ---------------------------------------------------------------------------

describe('#1038 の 5: 変換(IME)と組み合わせても食い違わない(#1033 の守り: 変換の Enter・キーリピートの Enter では足さない)', () => {
	it('変換中(isComposing の input)に欄に入っている仮名でも、非 ASCII の理由が出る', async () => {
		const { onSetRemoteHosts, input, add } = await renderSheet();
		await startComposition(input, 'てすと');
		expect(input.value).toBe('てすと');
		expectProblem(input, add, ADDED_HOST_PROBLEM_NON_ASCII, 'while composing');
		expect(onSetRemoteHosts).not.toHaveBeenCalled();
	});

	it('通し(日本語のまま確定): 変換中の Enter・確定の Enter(keyCode 229)・キーリピートの Enter・時間が経った後の普通の Enter のどれも足さず、文字列と理由が残る。ASCII に直すと 1 回足す', async () => {
		const { onSetRemoteHosts, input, add } = await renderSheet();

		// 入力中: 仮名 → 候補(カタカナ)。
		await startComposition(input, 'てすと');
		await updateComposition(input, 'テスト');
		expectProblem(input, add, ADDED_HOST_PROBLEM_NON_ASCII, 'the candidate');

		// 変換中の Enter(isComposing true・keyCode 229)。
		const during = composingEnter();
		await send(input, during);
		expect(during.isComposing && during.keyCode === 229, 'the event is the Enter during the conversion').toBe(true);
		expect(onSetRemoteHosts).not.toHaveBeenCalled();
		expect(during.defaultPrevented, 'the Enter of the IME is left alone').toBe(false);

		// 確定の Enter(compositionend → isComposing false・keyCode 229)。
		const confirming = await endCompositionThenKeydown(input, 'テスト', confirmingEnter);
		expect(!confirming.isComposing && confirming.keyCode === 229, 'the event is the Enter that confirmed the conversion').toBe(true);
		expect(onSetRemoteHosts).not.toHaveBeenCalled();
		expect(confirming.defaultPrevented, 'the Enter of the IME is left alone').toBe(false);
		expect(input.value).toBe('テスト');
		expectProblem(input, add, ADDED_HOST_PROBLEM_NON_ASCII, 'after the conversion was confirmed');

		// 押し続けたときのキーリピートの Enter(keyCode 13・repeat true)。
		const repeat = repeatEnter();
		await send(input, repeat);
		expect(repeat.keyCode === 13 && repeat.repeat, 'the event is a key-repeat Enter').toBe(true);
		expect(onSetRemoteHosts).not.toHaveBeenCalled();
		expect(repeat.defaultPrevented, 'the key-repeat Enter is left alone').toBe(false);
		await send(input, enterKeyup());

		// 時間が経った後の普通の Enter: 入力中の文字は無いが、欄の文字列は非 ASCII なので足さない。
		await longAfter();
		const plain = plainEnter();
		await send(input, plain);
		await send(input, enterKeyup());
		expect(!plain.isComposing && plain.keyCode === 13 && !plain.repeat, 'the event is the plain Enter').toBe(true);
		expect(onSetRemoteHosts, 'the plain Enter adds no host that is not ASCII').not.toHaveBeenCalled();
		expect(input.value, 'the confirmed text stays in the field').toBe('テスト');
		expectProblem(input, add, ADDED_HOST_PROBLEM_NON_ASCII, 'after the plain Enter');

		// ASCII に直す → 理由が消え、普通の Enter で 1 回だけ足す。
		await setValue(input, ASCII_HOST);
		expectNoProblem(input, 'after the text was made ASCII');
		await longAfter();
		await send(input, plainEnter());
		expect(onSetRemoteHosts).toHaveBeenCalledTimes(1);
		expect(onSetRemoteHosts).toHaveBeenLastCalledWith(['nas', ASCII_HOST]);
		expect(input.value).toBe('');
	});

	it('通し(日本語入力のまま英字に変換して確定): 仮名の間は理由が出て、英字の候補にすると消える。確定の Enter では足さず(#1033)、後の普通の Enter で 1 回足す', async () => {
		const { onSetRemoteHosts, input, add } = await renderSheet();

		await startComposition(input, 'まcーみに');
		expectProblem(input, add, ADDED_HOST_PROBLEM_NON_ASCII, 'kana while composing');
		await updateComposition(input, 'ｍａｃ－ｍｉｎｉ');
		expectProblem(input, add, ADDED_HOST_PROBLEM_NON_ASCII, 'the full-width candidate');
		await updateComposition(input, 'mac-studio');
		expectNoProblem(input, 'the ASCII candidate');
		expect(add.disabled).toBe(false);

		await endCompositionThenKeydown(input, 'mac-studio', confirmingEnter);
		expect(onSetRemoteHosts, 'the Enter that confirmed the conversion adds no host (#1033)').not.toHaveBeenCalled();
		expect(input.value).toBe('mac-studio');
		expectNoProblem(input, 'after the ASCII text was confirmed');
		await send(input, enterKeyup());

		await longAfter();
		await send(input, plainEnter());
		await send(input, enterKeyup());
		expect(onSetRemoteHosts).toHaveBeenCalledTimes(1);
		expect(onSetRemoteHosts).toHaveBeenLastCalledWith(['nas', 'mac-studio']);
		expect(input.value).toBe('');
	});

	for (const { what, text } of [NON_ASCII[0], NON_ASCII[4], NON_ASCII[8]]) {
		it(`理由が出ている欄(${what}・${JSON.stringify(text)})に届く Enter は、どの形でも足さない(keyCode 229 の 2 つ・キーリピート・普通)`, async () => {
			const { onSetRemoteHosts, input, add } = await renderSheet();
			await setValue(input, text);
			expectProblem(input, add, ADDED_HOST_PROBLEM_NON_ASCII, 'before the keys');
			for (const keydown of [confirmingEnter, composingEnter, repeatEnter, plainEnter]) {
				await send(input, keydown());
				await send(input, enterKeyup());
				expect(onSetRemoteHosts).not.toHaveBeenCalled();
				expect(input.value).toBe(text);
			}
			expectProblem(input, add, ADDED_HOST_PROBLEM_NON_ASCII, 'after the keys');
		});
	}
});

// ---------------------------------------------------------------------------
// 6. 理由と Add が食い違わない
// ---------------------------------------------------------------------------

describe('#1038 の 6: 理由が出ている ⇔ 欄が空白だけでなく、Add が押せない(どの文字列でも)', () => {
	it('非 ASCII・形の悪い ASCII・足せる文字列・空白だけを順に入れても、理由の有無と Add の disabled が食い違わない', async () => {
		const { input, add } = await renderSheet();
		const texts = [...NON_ASCII.map((row) => row.text), ...BAD_SHAPE, ...ADDABLE, ' ', ''];
		const seen = { shown: 0, hidden: 0 };
		for (const text of texts) {
			await setValue(input, text);
			const shown = problems().length === 1;
			expect(problems().length <= 1, JSON.stringify(text.slice(0, 16))).toBe(true);
			expect(shown, `${JSON.stringify(text.slice(0, 16))}: a reason is shown exactly when the field is not blank and Add is disabled`).toBe(text.trim() !== '' && add.disabled);
			expect(input.getAttribute('aria-invalid') === 'true', `${JSON.stringify(text.slice(0, 16))}: aria-invalid goes with the reason`).toBe(shown);
			if (shown) seen.shown += 1;
			else seen.hidden += 1;
		}
		expect(seen, 'both kinds were seen').toEqual({ shown: NON_ASCII.length + BAD_SHAPE.length, hidden: ADDABLE.length + 2 });
	});

	it('前後にだけ非 ASCII の空白(U+3000・U+00A0・U+FEFF)が付いた形: 足せるなら理由が無く Enter で mac-studio を足し、足せないなら非 ASCII の理由が出て足さない(混ざらない)', async () => {
		for (const text of ['\u3000mac-studio', 'mac-studio\u00a0', '\ufeffmac-studio']) {
			const { onSetRemoteHosts, input, add } = await renderSheet();
			await setValue(input, text);
			if (add.disabled) {
				expectProblem(input, add, ADDED_HOST_PROBLEM_NON_ASCII, JSON.stringify(text));
				await send(input, plainEnter());
				expect(onSetRemoteHosts, JSON.stringify(text)).not.toHaveBeenCalled();
				expect(input.value).toBe(text);
			} else {
				expectNoProblem(input, JSON.stringify(text));
				await send(input, plainEnter());
				expect(onSetRemoteHosts, JSON.stringify(text)).toHaveBeenCalledTimes(1);
				expect(onSetRemoteHosts).toHaveBeenLastCalledWith(['nas', 'mac-studio']);
				expect(input.value).toBe('');
			}
			vi.useRealTimers();
			cleanup();
		}
	});
});
