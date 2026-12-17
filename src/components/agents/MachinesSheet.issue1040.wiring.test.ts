/**
 * Issue #1040 の受け入れテスト — Machines のシートの Other host の欄で足したホストの保存に失敗したとき、欄の文字列を残し、欄の下に
 * 失敗の 1 行を出すこと(component プロジェクト・JSDOM)。
 * 正本= GitHub Issue #1040(「保存に失敗したら、欄の文字列を残し、失敗の 1 行を出す」)と、オーケストレーターが決めた契約 C1〜C5
 * (2026-12-13。Issue のコメントに記録)。3 つの入口(File ▸ SSH Machines…・Dashboard の Add SSH Machine…・Agents の窓の Machines…)は
 * 同じ部品 `MachinesSheet.svelte` を描くので、部品の振る舞いはこの部品で縛る。呼ぶ側の配線(C4)は
 * `src/components/agents/AgentsWindow.issue1040.wiring.test.ts`(Agents の窓のページと AgentsWindowView)と
 * `src/lib/issue1040-set-remote-hosts.page-wiring.acceptance.test.ts`(文書の窓の +page.svelte)。実機は
 * `tests/e2e/specs/issue1040-gate.e2e.ts`。
 *
 * ## implementer への契約(`src/components/agents/MachinesSheet.svelte`。方法・見た目は縛らない)
 * C1. Other host の欄で足す(普通の Enter・Add のボタン)とき、`onSetRemoteHosts(…)` が Promise を返したら、それが resolve するまで欄を
 *     空にしない。resolve した時点で欄の文字列が足したときと同じならだけ空にする(待つ間に打ち直した文字列は消さない)。Promise で
 *     ない値(`undefined` など=今までの呼び方)を返したら、今までどおりすぐ空にする。prop の型は Promise を返す関数も受ける
 * C2. Promise が reject したら、欄の文字列を残し、欄より後ろ(シートの中)に `<p data-testid="machines-add-error">` を 1 つ描く。文言は
 *     reject の理由(文字列ならそのまま・Error なら `message`・それ以外は `String(理由)`)。要素は空でない `id` を持ち、欄の
 *     `aria-describedby` はその id を含む(#1038 の理由の行 `machines-add-problem` と両方あれば両方の id を空白で並べる)。欄の
 *     `aria-invalid` は今までどおり #1038 の理由だけで決める(保存の失敗では付けない)。reject を取り込み、unhandled rejection を出さない
 * C3. 失敗の行は、欄の文字列が失敗した文字列と違えば出さない(打ち直したら消える)。次に足して成功したら消える。シートを開き直したら
 *     出ていない。一覧(`sshHosts`)が届き直しただけでは消えない(呼ぶ側は失敗のあとも一覧を読み直す)
 * C4(部品の側). チェックボックスの切り替えで呼んだ `onSetRemoteHosts` の Promise の reject も取り込み、unhandled rejection を出さない。
 *     メッセージは出さない(`machines-add-error` を描かない)
 * C5. 今までの振る舞いは変えない: 変換を確定した Enter(`keyCode: 229`)・変換中の Enter・キーリピートの Enter では足さない(#1033)、
 *     #1038 の理由の行。Promise を返す `onSetRemoteHosts` でも同じ
 * C6(2026-12-14。/code-review の指摘から。C1 で欄の文字列が保存の間も残るようになったため). 足した保存の Promise が終わる(resolve か
 *     reject)までは、もう一度足さない: 普通の Enter も Add の押下も `onSetRemoteHosts` を呼ばない(待つ間に欄の文字列を打ち直しても
 *     同じ)。Add のボタンはその間 disabled。終わったら元に戻る(reject の後は残った文字列をもう一度 Enter・Add で足せる。resolve の後は
 *     欄が空なので今までどおり)。Promise でない値を返す呼び方は待つものが無いので今までどおり。チェックボックスの切り替えは対象外
 *     (保存の途中でもチェックは今までどおり `onSetRemoteHosts` を呼ぶ)
 *
 * ## 実装の前に赤になるテストと、今も緑の守り(直す前のコード 3dae63d9 で、このファイルを流して確かめた。赤 14・緑 6)
 * **赤(理由=未実装)**: 今の `addHost()` は `onSetRemoteHosts(…)` の戻り値を見ずにすぐ `addText = ''` にし、失敗の行を描かず、
 * reject を取り込まない(`setCheck` も同じ)。そのため describe「C1」の Promise を待つ 3 本・「C2」の 5 本・「C3」の 4 本(開き直しを
 * 除く)・「C4」の reject の 1 本(unhandled rejection が 1 件)・「C5」の 1 本目が赤。
 * **今も緑(守り)**: 「C1」の待つ間の打ち直し(すぐ空にする今のコードでも打ち直した文字列は残る。resolve で無条件に空にする直し方を
 * 赤にする)と Promise でない値の 2 本(今までの呼び方はすぐ空)・「C3」の開き直し・「C4」の resolve の 1 本・「C5」の 2 本目
 * (#1038 の理由の行)。直しすぎ(Promise でなくても待つ・いつも失敗の行を出す)を赤にする。
 * **C6(d53f5d2b で、このファイルを流して確かめた。C6 の 13 本のうち赤 9・緑 4。C1〜C5 の 20 本は緑)**: 今の `addHost()` は保存の途中か
 * どうかを見ずに呼び、Add の disabled は `addedHost` だけで決まる。そのため待つ間の Enter 2 回・Add 2 回(各 2 本。3 回呼ばれる)、
 * 待つ間の disabled(2 本)、打ち直した文字列(1 本)、reject の後の 2 回目の保存を待つ間の disabled(2 本)が赤。緑(守り)は resolve の
 * 後・待つ間に打ち直した文字列を resolve の後に足す・Promise でない値・チェックボックスの 4 本(縛りすぎ=終わっても足せない・チェック
 * まで止める・Promise でなくても止める、を赤にする)。
 *
 * ## 判断の記録(test-writer 2026-12-13)
 * - 失敗の行の位置は、DOM の順(欄より後ろ・シートの中・一覧の外)だけで縛る。見た目(class・色)・`role`・`aria-live` は縛らない
 *   (契約の「class は machines-problem と同じ見た目でよい」は任意)
 * - 失敗した文字列に打ち直してから戻したとき(違う文字列 → 同じ文字列)に行がまた出るかは縛らない(C3 の「変わったら消える」と
 *   「違えば出さない」のどちらの読みも通す)
 * - 保存を待つ間にもう一度 Enter を押したとき(2 回呼ぶか)・待つ間に前の失敗の行を出すかは縛らない(Issue と契約に無い)
 *   (2026-12-14 追記: 前者は C6 で「呼ばない」と縛るようにした。待つ間に前の失敗の行を出すかは今も縛らない)
 * - #1038 の理由の行と失敗の行が同時に出る形は、C3 の下では作れない(失敗した文字列は足せる文字列なので、同じ文字列では #1038 の
 *   理由が出ない)。そのため「両方の id を並べる」は縛らず、失敗の行だけの間 `aria-describedby` がその id を含み、無い要素を指さない
 *   ことを縛る
 * - unhandled rejection は、テストごとに Node の `unhandledRejection` を聞いて、0 件であることを見る(vitest の全体の報告に頼らない)
 */
import process from 'node:process';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { ADDED_HOST_PROBLEM_NON_ASCII, type SshHostList } from '$lib/agents/snapshot';
import MachinesSheet from './MachinesSheet.svelte';

const hosts: SshHostList = { config_hosts: ['mac-mini', 'nas'], selected: ['nas'], warnings: [] };

/** 足せる ASCII のホスト(一覧に無いもの)。 */
const HOST = 'build.example.com';
/** 待つ間に打ち直す、別の足せるホスト。 */
const OTHER_HOST = 'other.example.com';
/** 本物の `agents_set_remote_hosts` が settings.json を書けないときの理由(src-tauri/src/settings.rs の `set_remote_hosts`)。 */
const WRITE_FAILED = 'Settings file could not be written (Permission denied (os error 13))';

// --- 時間と、unhandled rejection --------------------------------------------------------------------

const flushAsync = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
/** 描画と Promise の後始末を落ち着かせる(マイクロタスク・tick・マクロタスクを数回)。 */
async function settle() {
	for (let i = 0; i < 3; i++) {
		for (let j = 0; j < 8; j++) await Promise.resolve();
		await tick();
		await flushAsync();
	}
	await tick();
}

const unhandled: unknown[] = [];
const onUnhandled = (reason: unknown) => {
	unhandled.push(reason);
};

beforeEach(() => {
	unhandled.length = 0;
	process.on('unhandledRejection', onUnhandled);
});

afterEach(() => {
	process.off('unhandledRejection', onUnhandled);
	cleanup();
});

/** Node が unhandled rejection を知らせるのはマクロタスクの後なので、落ち着かせてから数える。 */
async function expectNoUnhandledRejection(when: string) {
	await settle();
	expect(unhandled.map(String), `${when}: no unhandled rejection`).toEqual([]);
}

// --- 外から決める Promise ----------------------------------------------------------------------------

interface Deferred {
	promise: Promise<unknown>;
	resolve: (value?: unknown) => void;
	reject: (reason: unknown) => void;
}
function deferred(): Deferred {
	let resolve!: (value?: unknown) => void;
	let reject!: (reason: unknown) => void;
	const promise = new Promise<unknown>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

// --- イベント ----------------------------------------------------------------------------------------

interface KeyShape {
	isComposing: boolean;
	keyCode: number;
	repeat: boolean;
}
function enterKeydown(shape: KeyShape): KeyboardEvent {
	const event = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', isComposing: shape.isComposing, repeat: shape.repeat, bubbles: true, cancelable: true });
	Object.defineProperty(event, 'keyCode', { get: () => shape.keyCode });
	Object.defineProperty(event, 'which', { get: () => shape.keyCode });
	return event;
}
/** 普通の Enter: 入力中の文字が無いとき(`isComposing: false`・`keyCode: 13`・`repeat: false`)。 */
const plainEnter = () => enterKeydown({ isComposing: false, keyCode: 13, repeat: false });
/** 変換を確定した Enter(WebKit: `isComposing: false`・`keyCode: 229`)。 */
const confirmingEnter = () => enterKeydown({ isComposing: false, keyCode: 229, repeat: false });
/** キーリピートの Enter。 */
const repeatEnter = () => enterKeydown({ isComposing: false, keyCode: 13, repeat: true });

/** 欄の文字列を変える(ブラウザと同じく value を変えてから `input` を送る)。 */
async function type(input: HTMLInputElement, value: string) {
	input.focus();
	input.value = value;
	input.dispatchEvent(new InputEvent('input', { bubbles: true, data: value, inputType: 'insertText', isComposing: false }));
	await tick();
}

type Way = 'enter' | 'add';
const WAYS: { way: Way; what: string }[] = [
	{ way: 'enter', what: '普通の Enter' },
	{ way: 'add', what: 'Add のボタン' },
];

/** 欄の今の文字列を足す(普通の Enter か Add のボタン)。 */
async function addBy(way: Way, input: HTMLInputElement, add: HTMLButtonElement) {
	if (way === 'enter') input.dispatchEvent(plainEnter());
	else add.click();
	await tick();
}

// --- 描画と読み方 --------------------------------------------------------------------------------------

type SetRemoteHosts = (hosts: string[]) => void | PromiseLike<unknown>;

/**
 * シートを描く。`answer` は `onSetRemoteHosts` が返すもの(呼ばれるたびに作る)。呼ばれた一覧は `saved` に積む。
 * `vi.fn` で包まない: vitest の spy は返した Promise に `then` を付けて結果を覚えるので、部品が reject を取り込まなくても
 * unhandled rejection にならず、C2・C4 の「取り込む」を確かめられなくなる。
 */
async function renderSheet(answer: SetRemoteHosts) {
	const saved: string[][] = [];
	const onSetRemoteHosts = (list: string[]) => {
		saved.push([...list]);
		return answer(list);
	};
	const result = render(MachinesSheet, { props: { sshHosts: hosts, onSetRemoteHosts, onDone: () => {} } });
	await settle();
	const input = () => screen.getByTestId<HTMLInputElement>('machines-add-input');
	const add = () => screen.getByTestId<HTMLButtonElement>('machines-add');
	return { saved, input, add, rerender: result.rerender, unmount: result.unmount };
}

const errors = () => screen.queryAllByTestId('machines-add-error');
const problems = () => screen.queryAllByTestId('machines-add-problem');
const describedBy = (input: HTMLInputElement) => (input.getAttribute('aria-describedby') ?? '').split(/\s+/).filter((id) => id !== '');

/** 失敗の行が出ている: 1 つ・`<p>`・文言・欄より後ろでシートの中で一覧の外・空でない id・欄の aria-describedby が指す・aria-invalid は付かない。 */
function expectError(input: HTMLInputElement, words: string, when: string) {
	const found = errors();
	expect(found.length, `${when}: one machines-add-error element`).toBe(1);
	const line = found[0]!;
	expect(line.tagName, `${when}: the line is a <p>`).toBe('P');
	expect(line.textContent?.trim(), `${when}: the words of the line`).toBe(words);
	expect(screen.getByTestId('machines-sheet').contains(line), `${when}: the line is in the sheet`).toBe(true);
	expect((input.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0, `${when}: the line comes after the field`).toBe(true);
	expect(screen.getByTestId('machines-list').contains(line), `${when}: the line is not in the list of hosts`).toBe(false);
	expect(line.id, `${when}: the line has an id`).not.toBe('');
	expect(describedBy(input), `${when}: aria-describedby names the line`).toContain(line.id);
	expect(input.getAttribute('aria-invalid'), `${when}: a failed save does not mark the field invalid (aria-invalid is #1038's)`).not.toBe('true');
	expectDescribedByResolves(input, when);
}

/** 失敗の行が出ていない: 要素が無く、aria-describedby が無い要素を指さない。 */
function expectNoError(input: HTMLInputElement, when: string) {
	expect(errors().length, `${when}: no machines-add-error element`).toBe(0);
	expectDescribedByResolves(input, when);
}

/** 欄の aria-describedby が無い要素を指さない。 */
function expectDescribedByResolves(input: HTMLInputElement, when: string) {
	for (const id of describedBy(input)) {
		expect(document.getElementById(id), `${when}: aria-describedby does not name a missing element (${id})`).not.toBeNull();
	}
}

// ---------------------------------------------------------------------------
// C1. 保存が終わるまで欄を空にしない
// ---------------------------------------------------------------------------

describe('Issue #1040 C1: Other host の欄は、保存の Promise が resolve するまで空にしない', () => {
	for (const { way, what } of WAYS) {
		it(`${what}: 保存を待つ間は欄に文字列が残り、resolve したら空になる`, async () => {
			const saves: Deferred[] = [];
			const { saved, input, add } = await renderSheet(() => {
				const d = deferred();
				saves.push(d);
				return d.promise;
			});
			await type(input(), HOST);
			await addBy(way, input(), add());
			expect(saved).toHaveLength(1);
			expect(saved.at(-1)).toEqual(['nas', HOST]);
			await settle();
			expect(input().value, 'while the save is pending, the text stays in the field').toBe(HOST);
			expectNoError(input(), 'while the save is pending');

			saves[0]!.resolve(['nas', HOST]);
			await settle();
			expect(input().value, 'after the save resolved, the field is empty').toBe('');
			expectNoError(input(), 'after the save resolved');
			await expectNoUnhandledRejection('after the save resolved');
		});
	}

	it('resolve の値が無くても(undefined で resolve)、resolve したら空になる', async () => {
		const save = deferred();
		const { input } = await renderSheet(() => save.promise);
		await type(input(), HOST);
		input().dispatchEvent(plainEnter());
		await settle();
		expect(input().value).toBe(HOST);
		save.resolve(undefined);
		await settle();
		expect(input().value).toBe('');
	});

	it('保存を待つ間に打ち直した文字列は、resolve しても消さない', async () => {
		const save = deferred();
		const { saved, input } = await renderSheet(() => save.promise);
		await type(input(), HOST);
		input().dispatchEvent(plainEnter());
		await settle();
		await type(input(), OTHER_HOST);
		save.resolve(['nas', HOST]);
		await settle();
		expect(input().value, 'the text typed while the save was pending stays').toBe(OTHER_HOST);
		expect(saved).toHaveLength(1);
		expectNoError(input(), 'after the save resolved');
	});

	for (const { way, what } of WAYS) {
		it(`(守り)${what}: onSetRemoteHosts が Promise でない値(undefined)を返したら、今までどおりすぐ空になる`, async () => {
			const { saved, input, add } = await renderSheet(() => undefined);
			await type(input(), HOST);
			await addBy(way, input(), add());
			expect(saved).toHaveLength(1);
			expect(saved.at(-1)).toEqual(['nas', HOST]);
			expect(input().value, 'emptied at once (no await)').toBe('');
			await settle();
			expect(input().value).toBe('');
			expectNoError(input(), 'after a save that returned no Promise');
		});
	}
});

// ---------------------------------------------------------------------------
// C2. 失敗したら欄の文字列を残し、失敗の 1 行を出す
// ---------------------------------------------------------------------------

describe('Issue #1040 C2: 保存の Promise が reject したら、欄の文字列を残し、欄の下に失敗の 1 行(machines-add-error)を出す', () => {
	for (const { way, what } of WAYS) {
		it(`${what}: reject の理由が文字列(command のエラー)なら、その文字列がそのまま 1 行になり、欄の文字列は残る`, async () => {
			const save = deferred();
			const { saved, input, add } = await renderSheet(() => save.promise);
			await type(input(), HOST);
			await addBy(way, input(), add());
			expect(saved).toHaveLength(1);
			save.reject(WRITE_FAILED);
			await settle();
			expect(input().value, 'the text stays in the field').toBe(HOST);
			expectError(input(), WRITE_FAILED, 'after the save failed');
			expect(problems().length, "#1038's reason is not shown for an addable text").toBe(0);
			expect(add().disabled, 'Add can be pressed again (the text can be added)').toBe(false);
			await expectNoUnhandledRejection('after the save failed');
		});
	}

	it('reject の理由が Error なら、その message が 1 行になる', async () => {
		const save = deferred();
		const { input } = await renderSheet(() => save.promise);
		await type(input(), HOST);
		input().dispatchEvent(plainEnter());
		await tick();
		save.reject(new Error('Settings file is not valid JSON (expected value at line 1 column 1); fix it before choosing machines'));
		await settle();
		expect(input().value).toBe(HOST);
		expectError(input(), 'Settings file is not valid JSON (expected value at line 1 column 1); fix it before choosing machines', 'an Error');
		await expectNoUnhandledRejection('an Error');
	});

	it('reject の理由が文字列でも Error でもなければ、String(理由) が 1 行になる(数・toString を持つもの)', async () => {
		const reasons: { reason: unknown; words: string }[] = [
			{ reason: 42, words: '42' },
			{ reason: { toString: () => 'at most 32 machines can be chosen' }, words: 'at most 32 machines can be chosen' },
		];
		for (const { reason, words } of reasons) {
			const save = deferred();
			const { input, unmount } = await renderSheet(() => save.promise);
			await type(input(), HOST);
			input().dispatchEvent(plainEnter());
			await tick();
			save.reject(reason);
			await settle();
			expect(input().value).toBe(HOST);
			expectError(input(), words, `reason ${words}`);
			await expectNoUnhandledRejection(`reason ${words}`);
			unmount();
		}
	});

	it('すぐに reject する Promise(Promise.reject)でも同じ', async () => {
		const { input } = await renderSheet(() => Promise.reject(WRITE_FAILED));
		await type(input(), HOST);
		input().dispatchEvent(plainEnter());
		await settle();
		expect(input().value).toBe(HOST);
		expectError(input(), WRITE_FAILED, 'Promise.reject');
		await expectNoUnhandledRejection('Promise.reject');
	});
});

// ---------------------------------------------------------------------------
// C3. 失敗の行が消えるとき・消えないとき
// ---------------------------------------------------------------------------

describe('Issue #1040 C3: 失敗の行は、欄の文字列を変えたら・次に足して成功したら消え、開き直したら出ていない', () => {
	async function failedOnce(answer: () => Promise<unknown>) {
		const sheet = await renderSheet(answer);
		await type(sheet.input(), HOST);
		sheet.input().dispatchEvent(plainEnter());
		await settle();
		return sheet;
	}

	it('欄の文字列を変えたら(打ち直したら)、失敗の行は消える', async () => {
		const { input } = await failedOnce(() => Promise.reject(WRITE_FAILED));
		expectError(input(), WRITE_FAILED, 'after the failure');
		const oldId = errors()[0]!.id;
		await type(input(), `${HOST}x`);
		expectNoError(input(), 'after one more letter');
		expect(describedBy(input()), 'aria-describedby no longer names the line').not.toContain(oldId);
		await type(input(), OTHER_HOST);
		expectNoError(input(), 'after another host');
		await type(input(), '');
		expectNoError(input(), 'after the field was emptied');
		await expectNoUnhandledRejection('C3 typed');
	});

	it('失敗のあと、次に足して成功したら、失敗の行は消え、欄は空になる', async () => {
		let fail = true;
		const { saved, input, add } = await failedOnce(() => (fail ? Promise.reject(WRITE_FAILED) : Promise.resolve(['nas', HOST])));
		expectError(input(), WRITE_FAILED, 'after the failure');
		fail = false;
		add().click();
		await settle();
		expect(saved).toHaveLength(2);
		expect(saved.at(-1)).toEqual(['nas', HOST]);
		expect(input().value, 'the field is empty after the save succeeded').toBe('');
		expectNoError(input(), 'after the save succeeded');
		await expectNoUnhandledRejection('C3 success');
	});

	it('2 回続けて失敗したら、行は 1 つのままで、文言は後の失敗のもの', async () => {
		let reason = WRITE_FAILED;
		const { input } = await failedOnce(() => Promise.reject(reason));
		expectError(input(), WRITE_FAILED, 'after the first failure');
		reason = 'Settings file must be a JSON object; fix it before choosing machines';
		input().dispatchEvent(plainEnter());
		await settle();
		expect(input().value).toBe(HOST);
		expectError(input(), reason, 'after the second failure');
		await expectNoUnhandledRejection('C3 twice');
	});

	it('一覧(sshHosts)が届き直しても(呼ぶ側は失敗のあとも読み直す)、失敗の行と欄の文字列はそのまま', async () => {
		const { input, rerender } = await failedOnce(() => Promise.reject(WRITE_FAILED));
		expectError(input(), WRITE_FAILED, 'before the list came again');
		await rerender({ sshHosts: { config_hosts: ['mac-mini', 'nas'], selected: ['nas'], warnings: [] } });
		await settle();
		expect(input().value).toBe(HOST);
		expectError(input(), WRITE_FAILED, 'after the list came again');
	});

	it('(守り)シートを開き直したら、失敗の行は出ていない', async () => {
		const first = await failedOnce(() => Promise.reject(WRITE_FAILED));
		first.unmount();
		await settle();
		const { input } = await renderSheet(() => Promise.resolve([]));
		expect(input().value).toBe('');
		expectNoError(input(), 'the sheet opened again');
	});
});

// ---------------------------------------------------------------------------
// C4(部品の側). チェックボックスの切り替えは範囲外: reject を取り込むだけ
// ---------------------------------------------------------------------------

describe('Issue #1040 C4(部品の側): チェックボックスで呼んだ保存の reject は取り込み、メッセージは出さない', () => {
	it('チェックを外した保存が reject しても、unhandled rejection を出さず、失敗の行も出さない', async () => {
		const { saved, input } = await renderSheet(() => Promise.reject(WRITE_FAILED));
		screen.getByTestId<HTMLInputElement>('machine-check-nas').click();
		await settle();
		expect(saved).toHaveLength(1);
		expect(saved.at(-1)).toEqual([]);
		expectNoError(input(), 'after the check was cleared');
		expect(input().value).toBe('');
		await expectNoUnhandledRejection('the checkbox');
	});

	it('(守り)チェックを付けた保存が resolve しても、何も出さない', async () => {
		const { saved, input } = await renderSheet(() => Promise.resolve(['nas', 'mac-mini']));
		screen.getByTestId<HTMLInputElement>('machine-check-mac-mini').click();
		await settle();
		expect(saved.at(-1)).toEqual(['nas', 'mac-mini']);
		expectNoError(input(), 'after the check was set');
	});
});

// ---------------------------------------------------------------------------
// C5. 今までの振る舞い(Promise を返す onSetRemoteHosts でも)
// ---------------------------------------------------------------------------

describe('Issue #1040 C5: 今までの振る舞いは、Promise を返す onSetRemoteHosts でも変わらない', () => {
	it('変換を確定した Enter・キーリピートの Enter では足さず(#1033)、普通の Enter で 1 回足し、失敗したら文字列が残る', async () => {
		const save = deferred();
		const { saved, input } = await renderSheet(() => save.promise);
		await type(input(), HOST);
		input().dispatchEvent(confirmingEnter());
		input().dispatchEvent(repeatEnter());
		await settle();
		expect(saved, 'neither the confirming Enter nor the key-repeat Enter adds').toHaveLength(0);
		expect(input().value).toBe(HOST);
		input().dispatchEvent(plainEnter());
		await tick();
		expect(saved).toHaveLength(1);
		save.reject(WRITE_FAILED);
		await settle();
		expect(input().value).toBe(HOST);
		expectError(input(), WRITE_FAILED, 'after the failure');
		await expectNoUnhandledRejection('C5');
	});

	it('(守り)足せない文字列(#1038)は今までどおり理由の行を出して足さず、失敗の行は出さない', async () => {
		const { saved, input, add } = await renderSheet(() => Promise.reject(WRITE_FAILED));
		await type(input(), '自宅');
		input().dispatchEvent(plainEnter());
		add().click();
		await settle();
		expect(saved).toHaveLength(0);
		expect(problems().length).toBe(1);
		expect(problems()[0]!.textContent?.trim()).toBe(ADDED_HOST_PROBLEM_NON_ASCII);
		expect(input().getAttribute('aria-invalid')).toBe('true');
		expectNoError(input(), "#1038's reason only");
	});
});

// ---------------------------------------------------------------------------
// C6. 保存が終わるまで、もう一度足さない
// ---------------------------------------------------------------------------

describe('Issue #1040 C6: 足した保存の Promise が終わるまでは、もう一度足さない(Enter も Add も呼ばない・Add は disabled)', () => {
	/** 欄に HOST を打ち、`way` で足して、保存を待つ間にする(保存は終わらせない)。 */
	async function pendingAdd(way: Way) {
		const saves: Deferred[] = [];
		const sheet = await renderSheet(() => {
			const d = deferred();
			saves.push(d);
			return d.promise;
		});
		await type(sheet.input(), HOST);
		await addBy(way, sheet.input(), sheet.add());
		await settle();
		expect(sheet.saved, 'the first add calls onSetRemoteHosts once').toHaveLength(1);
		expect(sheet.input().value, 'the text stays while the save is pending (C1)').toBe(HOST);
		return { ...sheet, saves };
	}

	for (const { way, what } of WAYS) {
		it(`${what}で足して保存を待つ間に、普通の Enter を 2 回押しても、onSetRemoteHosts は 1 回だけ`, async () => {
			const { saved, input } = await pendingAdd(way);
			input().dispatchEvent(plainEnter());
			await tick();
			input().dispatchEvent(plainEnter());
			await settle();
			expect(saved, 'no more save while the first one is pending (Enter)').toHaveLength(1);
			expect(input().value).toBe(HOST);
			await expectNoUnhandledRejection('Enter while pending');
		});

		it(`${what}で足して保存を待つ間に、Add を 2 回押しても、onSetRemoteHosts は 1 回だけ`, async () => {
			const { saved, input, add } = await pendingAdd(way);
			add().click();
			await tick();
			add().click();
			await settle();
			expect(saved, 'no more save while the first one is pending (Add)').toHaveLength(1);
			expect(input().value).toBe(HOST);
			await expectNoUnhandledRejection('Add while pending');
		});

		it(`${what}で足して保存を待つ間は、Add のボタンが disabled`, async () => {
			const { add } = await pendingAdd(way);
			expect(add().disabled, 'Add is disabled while the save is pending').toBe(true);
		});
	}

	it('保存を待つ間に欄の文字列を別の足せるホストに打ち直しても、終わるまでは Enter・Add で足さず、Add は disabled のまま', async () => {
		const { saved, input, add } = await pendingAdd('enter');
		await type(input(), OTHER_HOST);
		expect(add().disabled, 'Add stays disabled for a new text while the save is pending').toBe(true);
		input().dispatchEvent(plainEnter());
		await tick();
		add().click();
		await settle();
		expect(saved, 'a text typed while the save is pending is not added until the save is done').toHaveLength(1);
		expect(input().value).toBe(OTHER_HOST);
	});

	for (const { way, what } of WAYS) {
		it(`reject の後は元に戻り、残った文字列を${what}でもう一度足せる(2 回目が呼ばれる)`, async () => {
			const { saved, input, add, saves } = await pendingAdd('enter');
			saves[0]!.reject(WRITE_FAILED);
			await settle();
			expect(input().value, 'the text stays after the failure (C2)').toBe(HOST);
			expect(add().disabled, 'Add can be pressed again after the save failed').toBe(false);
			await addBy(way, input(), add());
			await settle();
			expect(saved, 'the text is added again after the failure').toHaveLength(2);
			expect(saved.at(-1)).toEqual(['nas', HOST]);
			expect(input().value).toBe(HOST);
			expect(add().disabled, 'Add is disabled again while the second save is pending').toBe(true);
			saves[1]!.resolve(['nas', HOST]);
			await settle();
			expect(input().value).toBe('');
			expectNoError(input(), 'after the second save resolved');
			await expectNoUnhandledRejection('again after reject');
		});
	}

	it('resolve の後は欄が空で Add は disabled、次に打った文字列は今までどおり足せる', async () => {
		const { saved, input, add, saves } = await pendingAdd('add');
		saves[0]!.resolve(['nas', HOST]);
		await settle();
		expect(input().value, 'the field is empty after the save resolved').toBe('');
		expect(add().disabled, 'Add is disabled (nothing to add)').toBe(true);
		input().dispatchEvent(plainEnter());
		await settle();
		expect(saved, 'an Enter on the empty field adds nothing').toHaveLength(1);
		await type(input(), OTHER_HOST);
		expect(add().disabled, 'Add can be pressed for the next host').toBe(false);
		input().dispatchEvent(plainEnter());
		await settle();
		expect(saved, 'the next host is added').toHaveLength(2);
		expect(saved.at(-1)).toEqual(['nas', OTHER_HOST]);
	});

	it('保存を待つ間に打ち直した文字列は、保存が resolve した後に足せる', async () => {
		const { saved, input, saves } = await pendingAdd('enter');
		await type(input(), OTHER_HOST);
		saves[0]!.resolve(['nas', HOST]);
		await settle();
		expect(input().value, 'the text typed while pending stays (C1)').toBe(OTHER_HOST);
		input().dispatchEvent(plainEnter());
		await settle();
		expect(saved, 'the text typed while pending is added after the save is done').toHaveLength(2);
		expect(saved.at(-1)).toEqual(['nas', OTHER_HOST]);
	});

	it('(守り)Promise でない値を返す呼び方では今までどおり: 足すたびにすぐ空になり、次に打った文字列をすぐ足せる', async () => {
		const { saved, input, add } = await renderSheet(() => undefined);
		await type(input(), HOST);
		input().dispatchEvent(plainEnter());
		await tick();
		expect(saved).toHaveLength(1);
		expect(input().value).toBe('');
		await type(input(), OTHER_HOST);
		expect(add().disabled, 'Add can be pressed at once (nothing to wait for)').toBe(false);
		add().click();
		await tick();
		expect(saved, 'the next host is added at once').toHaveLength(2);
		expect(saved.at(-1)).toEqual(['nas', OTHER_HOST]);
		expect(input().value).toBe('');
	});

	it('(守り)足した保存を待つ間でも、チェックボックスの切り替えは今までどおり onSetRemoteHosts を呼ぶ', async () => {
		const { saved, saves } = await pendingAdd('enter');
		screen.getByTestId<HTMLInputElement>('machine-check-mac-mini').click();
		await settle();
		expect(saved, 'the checkbox saves even while an added host is being saved').toHaveLength(2);
		expect(saved.at(-1)).toEqual(['nas', 'mac-mini']);
		saves[0]!.resolve(['nas', HOST]);
		saves[1]!.resolve(['nas', 'mac-mini']);
		await expectNoUnhandledRejection('checkbox while pending');
	});
});
