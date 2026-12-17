/**
 * Issue #1033 の実機ゲートの道具のテスト — 本物の日本語の IME を実キーで動かし、Machines のシートの Other host の欄で、変換を確定する
 * Return ではホストが足されず、入力中の文字が無い Return で 1 回足されることを見るゲート
 * (`tests/e2e/specs/issue1033-ime-gate.e2e.ts`・判定は `tests/e2e/issue1033-ime-kit.ts`・運転手の段 `ime-sheet-enter`)。
 *
 * 製品の受け入れ基準そのもの(keyCode 229 の Enter では足さない)は
 * `src/components/agents/MachinesSheet.issue1033.wiring.test.ts` が縛る。このファイルが縛るのは、実機でしか回せない
 * ゲートが「確かめる力を持つ」こと(実機で回す前に機械で分かる分):
 *
 * 1. kit の判定の関数に作った入力を渡す: 直した後(確定の Return で保存の依頼が無く、欄に確定した文字列が残る)は (b) が真・
 *    直す前(確定の Return で `agents_set_remote_hosts` が依頼され、欄が空になる)は (b) が偽。変換が続く Return・変換が
 *    終わらない・欄を失った、の分け方。確定の Return の keydown の形(単体テストが縛る 2 つの形かどうか)の読み方。
 *    入力中の文字が無い Return の判定 (c)(1 回だけ・欄の文字列を含む・ゲートが止めた保存は失敗で答えるので、欄の文字列が
 *    残り、失敗の 1 行 `machines-add-error` が 1 つ出る。#1040)と、判定できない場合
 * 2. 仕様の走査(コメント行を除く): 段 `ime-sheet-enter` のときだけ走る・運転手に確定(Return)を送らせず、仕様が Return を
 *    1 回ずつ送る・保存の command を始めからページで止める(登録に触れない)・入力ソースを戻す・報告の形
 *    (gate "issue1033"・req74-report.jsonl)
 * 3. 周が事実の行(`pass` も gate "environment" も無い行)だけで終わらないこと(/code-review の指摘 1)。運転手の終了コードは
 *    `pass: false` の行(→ 1)と gate "environment" の行(→ 4)しか見ないので、(a)(b)(c) のどれかを判定しないまま周を
 *    終える道には、必ずどちらかの行が付く: 欄を失った(kit の `fieldLost`)・打鍵だけで保存が依頼された=赤の行、変換が
 *    終わらない・足せない文字列が確定された=環境の行
 * 4. 確定の Return の鍵がページに届かないまま変換が終わった回は、(b) を判定しないこと(/code-review 2 回目の指摘 1)。(b) は
 *    「保存の依頼が無い・欄に確定した文字列が残る」で決まるので、鍵が届いていない回は製品の keydown の処理を通らないまま緑に
 *    なる(直す前の製品でも同じ)。変換が終わった Return の回に、ページが Enter の keydown も keyup も見ていなければ
 *    (kit の `returnReached` が偽)、kit は `b`・`b_kept` を null にし、仕様は環境の行を書く。keyup だけでも見えていれば判定する
 *    (IME が keydown を出さない Mac で、いつも環境の行にならないように)
 *
 * 5. Issue #1038(2026-12-13 由谷の承認: 非 ASCII の文字列はホストとして足さず、欄の下に理由を出す)に合わせた所。確定した「テスト」は
 *    もう足せないので、(c)(入力中の文字が無い Return で 1 回足す)を判定する周は、打った後に F10 で変換中の文字を半角の英字
 *    ("tesuto")にしてから Return を送る(kit の `ENTER_ROUNDS` の `ascii: true`・`asciiNotReached`)。日本語のまま確定する周を 1 つ
 *    足し、(c) の代わりに (d)(足さない・欄の文字列が残る・欄の下に理由が出る・Add が押せない。kit の `nonAsciiVerdict`)を判定する。
 *    このファイルの作った入力の確定する文字列も、「テスト」から "tesuto" に替えた(判定の期待は変えていない)
 *
 * 6. Issue #1040(Issue の本文の期待「保存に失敗したら、欄の文字列を残し、失敗の 1 行を出す」)に合わせた所。ゲートは
 *    `agents_set_remote_hosts` をページで止めてエラーで答えるので、(c) の保存はいつも失敗する。(c) の「欄が空になる」を、
 *    「欄の文字列が残り、欄の下に失敗の 1 行(`machines-add-error`)が 1 つ出て、その文言が止めた保存の答え(BLOCKED_BODY)を
 *    含む」に替えた(1 回だけ保存に渡し・その一覧が欄の文字列を持つ、は変えていない)。仕様は Return の後、その行が出るまで
 *    待ってから読む(保存の答えは非同期)
 *
 * 運転手の振る舞い(`VELLIS_GATE_REQ74_STAGE=ime-sheet-enter` を単独で受け付け、issue1033 の仕様を走らせる。混ぜ書きは断る)は
 * `private-tests/req74-gate.issue1033-ime-sheet-enter.acceptance.test.ts` が受け持つ。運転手は公開されないファイルなので、それを
 * 読むテストは公開されない `private-tests/` に置く(Issue #826)。このファイルは公開される(`src/`)ので、読むのは公開される
 * ファイル(`tests/e2e/` の kit・仕様・gate-helpers)だけにする。
 *
 * どれも道具(test-writer が書いた kit・仕様)のテストなので、最初から緑。ゲートそのものは実機で回す。
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { IME_SHEET_STAGE } from '../../tests/e2e/issue1026-ime-kit';
import {
	asciiNotReached,
	compositionOpen,
	ENTER_ROUNDS,
	fieldLost,
	GATE,
	HALF_WIDTH_KEYCODE,
	IME_ASCII_TEXT,
	IME_ROMAJI,
	IME_SHEET_ENTER_SPEC,
	IME_SHEET_ENTER_STAGE,
	MAX_RETURNS,
	moreReturns,
	nonAsciiNotJudgeable,
	nonAsciiVerdict,
	plainKeydown,
	plainNotJudgeable,
	plainVerdict,
	returnReached,
	returnStep,
	roundVerdict,
	savedHosts,
	type FieldState,
	type PageInputEvent,
	type PageKeyEvent,
	type ReturnStep,
	type SaveCall,
} from '../../tests/e2e/issue1033-ime-kit';

const repoRoot = resolve(__dirname, '../..');
const specPath = join(repoRoot, IME_SHEET_ENTER_SPEC);
const kitPath = join(repoRoot, 'tests', 'e2e', 'issue1033-ime-kit.ts');
const helpersPath = join(repoRoot, 'tests', 'e2e', 'gate-helpers.ts');

/** JS / TS のコメント行(`//`・`*`・`/*` で始まる行)と空行を除いた行。 */
const codeLines = (src: string) => src.split('\n').filter((l) => l.trim() !== '' && !/^\s*(\/\/|\*|\/\*)/.test(l));

// ───────────────────────── 作った入力(ページが見たもの)─────────────────────────

const FIELD_TARGET = 'input[data-testid=machines-add-input]';
const keydown = (at: number, keyCode: number, isComposing: boolean, key = 'Enter'): PageKeyEvent => ({ type: 'keydown', key, code: key, keyCode, isComposing, at, target: FIELD_TARGET });
const keyup = (at: number, keyCode: number, key = 'Enter'): PageKeyEvent => ({ type: 'keyup', key, code: key, keyCode, isComposing: false, at, target: FIELD_TARGET });
const comp = (type: string, at: number, data: string | null): PageInputEvent => ({ type, at, data, target: FIELD_TARGET });
/**
 * 窓の様子: 欄の文字列(null = シートが無い)。足せるかどうかは、欄が空でなければ足せるとする(既定)。欄の下の理由
 * (`machines-add-problem`。#1038)と、保存に失敗した 1 行(`machines-add-error`。#1040)は、既定では無い。
 */
const shown = (add: string | null, opts: { focus?: boolean; addable?: boolean | null; problem?: string | null; errors?: string[] } = {}): FieldState => {
	const sheet = add !== null;
	return {
		sheet,
		add,
		focusInAdd: sheet && (opts.focus ?? true),
		addable: sheet ? (opts.addable === undefined ? add !== '' : opts.addable) : null,
		problem: sheet ? (opts.problem ?? null) : null,
		errors: sheet ? (opts.errors ?? []) : [],
	};
};
/** #1038 の日本語の周: 確定した「テスト」が欄にあり、シートは足せない(Add が押せない)と理由を出している。 */
const JAPANESE = 'テスト';
const REASON = 'Use only ASCII characters.';
const refused = (add: string, opts: Parameters<typeof shown>[1] = {}): FieldState => shown(add, { addable: false, problem: REASON, ...opts });
const save = (...hosts: string[]): SaveCall => ({ hosts });

interface Press {
	keys: PageKeyEvent[];
	inputs: PageInputEvent[];
	saves: SaveCall[];
	after: FieldState;
}
/**
 * 仕様の周回と同じ進め方で Return を 1 回ずつ送る(`moreReturns` が真の間だけ)。`typed` = 打鍵でページが見た composition の
 * イベント、`first` = 最初の Return の前の窓、`presses` = Return ごとにページが見たもの・保存の依頼・その後の窓。
 */
function play(typed: PageInputEvent[], first: FieldState, presses: Press[]): { steps: ReturnStep[]; sent: number } {
	const all = [...typed];
	const steps: ReturnStep[] = [];
	let open = compositionOpen(all);
	let state = first;
	let sent = 0;
	for (const p of presses) {
		if (!moreReturns(sent, open, state)) break;
		all.push(...p.inputs);
		const openAfter = compositionOpen(all);
		steps.push(returnStep(sent + 1, open, openAfter, { keys: p.keys, inputs: p.inputs }, p.saves, state, p.after));
		open = openAfter;
		state = p.after;
		sent++;
	}
	return { steps, sent };
}

/**
 * 確定する文字列: ASCII の周(#1033 の (a)(b)(c))で、F10 で半角の英字にした "tesuto"(シートが足せる別名)。Issue #1038 より前は
 * 日本語の「テスト」だった(#1038 で非 ASCII はホストとして足せなくなったので、(c) を判定できる文字列に替えた)。
 */
const CONFIRMED = IME_ASCII_TEXT;
/** ライブ変換のある Mac で "tesuto" を打ち(「テスト」が変換中)、F10 で半角の英字にした所(変換中の文字は "tesuto")。 */
const TYPED_LIVE: PageInputEvent[] = [comp('compositionstart', 1_000, ''), comp('compositionupdate', 1_001, 'て'), comp('compositionupdate', 1_500, 'テスト'), comp('compositionupdate', 1_800, CONFIRMED)];
/**
 * 変換を確定する Return: compositionend(確定した文字列)の 6 ms 後に keydown(isComposing false・keyCode 229)。
 * `saves` = その Return でページが出した保存の依頼(直した後は無い)。
 */
const confirming = (after: FieldState, saves: SaveCall[] = [], at = 3_000, data = CONFIRMED): Press => ({ keys: [keydown(at + 6, 229, false), keyup(at + 90, 13)], inputs: [comp('compositionend', at, data)], saves, after });
/** 変換が続く Return(候補を選んだだけ): keydown は isComposing true・keyCode 229。 */
const choosing = (after: FieldState, saves: SaveCall[] = [], at = 2_000): Press => ({ keys: [keydown(at, 229, true), keyup(at + 80, 13)], inputs: [comp('compositionupdate', at + 1, CONFIRMED)], saves, after });

describe('Issue #1033 kit: 変換を確定する Return の判定', () => {
	it('直した後(確定の Return で保存の依頼が無く、欄に確定した文字列が残る): (b) 真・欄も真。変換が終わったので、それ以上は送らない', () => {
		const { steps, sent } = play(TYPED_LIVE, shown(CONFIRMED), [confirming(shown(CONFIRMED)), confirming(shown(''), [save(CONFIRMED)], 4_000)]);
		expect(sent, '2 回目は変換が終わっているので、変換の中へは送らない').toBe(1);
		const v = roundVerdict(steps);
		expect(v.holding).toEqual([]);
		expect(v.a, '変換が続いた Return は無い').toBeNull();
		expect(v.ending?.n).toBe(1);
		expect(v.b).toBe(true);
		expect(v.b_kept).toBe(true);
		expect(v.confirmed).toBe(CONFIRMED);
		expect(v.ending_not_seen).toBeNull();
		expect(v.field_values).toEqual([CONFIRMED, CONFIRMED]);
		expect(v.saves).toEqual([]);
	});

	it('直す前(確定の Return で agents_set_remote_hosts が依頼され、欄が空になる= Issue の不具合): (b) 偽・欄も偽', () => {
		const { steps } = play(TYPED_LIVE, shown(CONFIRMED), [confirming(shown(''), [save(CONFIRMED)])]);
		const v = roundVerdict(steps);
		expect(v.ending?.n).toBe(1);
		expect(v.b, '確定の Return が保存を依頼した').toBe(false);
		expect(v.b_kept, '欄が空になった').toBe(false);
		expect(v.field_values).toEqual([CONFIRMED, '']);
		expect(v.saves).toEqual([{ n: 1, hosts: [CONFIRMED] }]);
	});

	it('保存の依頼は無いが欄に確定した文字列が残っていない: (b) は真、欄は偽(別々に判定する)', () => {
		const emptied = roundVerdict(play(TYPED_LIVE, shown(CONFIRMED), [confirming(shown(''))]).steps);
		expect(emptied.b).toBe(true);
		expect(emptied.b_kept).toBe(false);
		const other = roundVerdict(play(TYPED_LIVE, shown(CONFIRMED), [confirming(shown('abc'))]).steps);
		expect(other.b_kept, '欄にあるのは確定した文字列ではない').toBe(false);
		const noData = roundVerdict(play(TYPED_LIVE, shown(CONFIRMED), [confirming(shown(CONFIRMED), [], 3_000, '')]).steps);
		expect(noData.confirmed).toBe('');
		expect(noData.b_kept, 'compositionend が字なし(確定ではない)').toBe(false);
	});

	it('変換が続く Return(候補を選んだだけ)→ 確定の Return: 続いた 1 回が (a)、2 回目が (b)。続いた Return が保存を依頼したら (a) 偽', () => {
		const ok = play(TYPED_LIVE, shown(CONFIRMED), [choosing(shown(CONFIRMED)), confirming(shown(CONFIRMED))]);
		expect(ok.sent).toBe(2);
		const v = roundVerdict(ok.steps);
		expect(v.holding.map((s) => s.n)).toEqual([1]);
		expect(v.a).toBe(true);
		expect(v.ending?.n).toBe(2);
		expect(v.b).toBe(true);
		const bad = roundVerdict(play(TYPED_LIVE, shown(CONFIRMED), [choosing(shown(CONFIRMED), [save(CONFIRMED)]), confirming(shown(CONFIRMED))]).steps);
		expect(bad.a, '変換中の Return が保存を依頼した').toBe(false);
		expect(bad.b, '確定の Return そのものは依頼していない').toBe(true);
		expect(bad.saves).toEqual([{ n: 1, hosts: [CONFIRMED] }]);
	});
});

describe('Issue #1033 kit: 判定しない場合の分け方と、Return を送り続けない決まり', () => {
	it(`変換が ${MAX_RETURNS} 回の Return でも終わらない: (a) は真、(b) は判定なし(理由=変換が終わらない=環境)。${MAX_RETURNS} 回で止める`, () => {
		const presses = Array.from({ length: MAX_RETURNS + 3 }, () => choosing(shown(CONFIRMED)));
		const { steps, sent } = play(TYPED_LIVE, shown(CONFIRMED), presses);
		expect(sent).toBe(MAX_RETURNS);
		const v = roundVerdict(steps);
		expect(v.holding).toHaveLength(MAX_RETURNS);
		expect(v.a).toBe(true);
		expect(v.b).toBeNull();
		expect(v.b_kept).toBeNull();
		expect(v.ending_not_seen).toBe('the-composition-never-ended');
		expect(v.shape).toBeNull();
	});

	it('変換が続く Return の後に欄のフォーカスやシートを失った: 次の Return は送らない。(b) は判定なし(理由=欄を失った)', () => {
		const lostFocus = play(TYPED_LIVE, shown(CONFIRMED), [choosing(shown(CONFIRMED, { focus: false })), confirming(shown(CONFIRMED))]);
		expect(lostFocus.sent, 'フォーカスが欄に無いので 2 回目は送らない(フォーカスのある所を押してしまうため)').toBe(1);
		const v = roundVerdict(lostFocus.steps);
		expect(v.ending).toBeNull();
		expect(v.b).toBeNull();
		expect(v.ending_not_seen).toBe('the-field-was-lost-at-an-earlier-return');
		const lostSheet = play(TYPED_LIVE, shown(CONFIRMED), [choosing(shown(null)), confirming(shown(CONFIRMED))]);
		expect(lostSheet.sent).toBe(1);
		expect(roundVerdict(lostSheet.steps).ending_not_seen).toBe('the-field-was-lost-at-an-earlier-return');
	});

	it('Return を 1 回も送っていない: どちらも判定なし(理由=送っていない)', () => {
		const v = roundVerdict([]);
		expect(v.a).toBeNull();
		expect(v.b).toBeNull();
		expect(v.ending_not_seen).toBe('no-return-sent');
		expect(v.field_values).toEqual([]);
		expect(v.saves).toEqual([]);
	});

	it('moreReturns: 変換が開いていて・シートがあって・フォーカスが欄にあって・上限の前のときだけ真', () => {
		expect(moreReturns(0, true, shown(CONFIRMED))).toBe(true);
		expect(moreReturns(MAX_RETURNS - 1, true, shown(CONFIRMED))).toBe(true);
		expect(moreReturns(MAX_RETURNS, true, shown(CONFIRMED))).toBe(false);
		expect(moreReturns(0, false, shown(CONFIRMED))).toBe(false);
		expect(moreReturns(0, true, shown(null))).toBe(false);
		expect(moreReturns(0, true, shown(CONFIRMED, { focus: false }))).toBe(false);
		// 候補を選ぶ → 確定、の 2 回は入る
		expect(MAX_RETURNS).toBeGreaterThanOrEqual(2);
	});

	it('fieldLost: シートが無い・フォーカスが欄に無い、のどちらかで真(欄の文字列は見ない)。そのときは Return を送らず、(c) も判定できない', () => {
		expect(fieldLost(shown(CONFIRMED))).toBe(false);
		expect(fieldLost(shown(''))).toBe(false);
		expect(fieldLost(shown('bad host', { addable: false })), '足せない文字列でも、欄はそこにある').toBe(false);
		expect(fieldLost(shown(CONFIRMED, { addable: null }))).toBe(false);
		const lost: FieldState[] = [shown(null), shown(CONFIRMED, { focus: false }), { sheet: false, add: CONFIRMED, focusInAdd: true, addable: true, problem: null, errors: [] }];
		for (const state of lost) {
			expect(fieldLost(state), JSON.stringify(state)).toBe(true);
			expect(moreReturns(0, true, state), '欄を失ったら Return を送らない').toBe(false);
			expect(plainNotJudgeable(state), '欄を失ったら (c) は判定できない').not.toBeNull();
		}
	});

	it('確定の Return の後に欄を失った(保存の依頼は無い): (b) は真のままで、(c) を判定できない理由は「欄を失った」(赤の行の側)。足せない文字列・空白だけが確定された回は、欄を失っていない(環境の行の側)', () => {
		const focusGone = roundVerdict(play(TYPED_LIVE, shown(CONFIRMED), [confirming(shown(CONFIRMED, { focus: false }))]).steps);
		expect(focusGone.b).toBe(true);
		expect(focusGone.b_kept, '欄の文字列は残っているので、(b) の 2 つの行はどちらも真= (c) の側で赤にしないと緑に見える').toBe(true);
		expect(plainNotJudgeable(focusGone.ending!.after)).toMatch(/focus/);
		expect(fieldLost(focusGone.ending!.after)).toBe(true);

		const sheetGone = roundVerdict(play(TYPED_LIVE, shown(CONFIRMED), [confirming(shown(null))]).steps);
		expect(sheetGone.b).toBe(true);
		expect(sheetGone.b_kept, 'シートが無ければ欄の文字列も無い').toBe(false);
		expect(plainNotJudgeable(sheetGone.ending!.after)).toMatch(/sheet/);
		expect(fieldLost(sheetGone.ending!.after)).toBe(true);

		const notAHost = roundVerdict(play(TYPED_LIVE, shown(CONFIRMED), [confirming(shown('テ スト', { addable: false }), [], 3_000, 'テ スト')]).steps);
		expect(notAHost.b).toBe(true);
		expect(notAHost.b_kept).toBe(true);
		expect(plainNotJudgeable(notAHost.ending!.after)).toMatch(/Add button/);
		expect(fieldLost(notAHost.ending!.after), 'IME が足せない文字列を確定した= 環境').toBe(false);

		const blank = roundVerdict(play(TYPED_LIVE, shown(CONFIRMED), [confirming(shown('\u3000', { addable: false }), [], 3_000, '\u3000')]).steps);
		expect(blank.b_kept).toBe(true);
		expect(plainNotJudgeable(blank.ending!.after)).toMatch(/empty/);
		expect(fieldLost(blank.ending!.after)).toBe(false);
	});

	it('Return 3 回までのすべての並びで、周は 3 つのどれか 1 つで閉じる: (b) を判定する・変換が終わらない(環境)・欄を失った(赤)。(a) が判定なしなら (b) は判定されている', () => {
		const kinds: Array<() => Press> = [
			() => choosing(shown(CONFIRMED)),
			() => choosing(shown(CONFIRMED), [save(CONFIRMED)]),
			() => choosing(shown(CONFIRMED, { focus: false })),
			() => choosing(shown(null)),
			() => confirming(shown(CONFIRMED)),
			() => confirming(shown(''), [save(CONFIRMED)]),
			() => confirming(shown(CONFIRMED, { focus: false })),
			() => confirming(shown(null)),
			() => confirming(shown('テ スト', { addable: false }), [], 3_000, 'テ スト'),
		];
		const sequences: Press[][] = [];
		const grow = (prefix: Press[], left: number) => {
			if (prefix.length > 0) sequences.push(prefix);
			if (left === 0) return;
			for (const kind of kinds) grow([...prefix, kind()], left - 1);
		};
		grow([], 3);
		expect(sequences).toHaveLength(kinds.length + kinds.length ** 2 + kinds.length ** 3);

		const closed = { judged: 0, never_ended: 0, field_lost: 0 };
		for (const presses of sequences) {
			const { steps, sent } = play(TYPED_LIVE, shown(CONFIRMED), presses);
			const v = roundVerdict(steps);
			expect(sent, '打鍵の後は変換が開いていて欄があるので、最初の Return は必ず送る').toBeGreaterThanOrEqual(1);
			// (b) を判定するか、判定しない理由が付くか、のどちらか一方
			expect(v.ending === null).toBe(v.b === null);
			expect(v.b === null).toBe(v.b_kept === null);
			expect(v.b === null).toBe(v.ending_not_seen !== null);
			expect(v.ending_not_seen, 'Return を送った周に「送っていない」は付かない').not.toBe('no-return-sent');
			// 仕様の (a) の「判定なし」の事実の行は、(b) の判定の行と必ず一緒に出る
			if (v.a === null) expect(v.b).not.toBeNull();
			const last = steps[steps.length - 1]!;
			if (v.ending) {
				closed.judged++;
				expect(v.ending.n, '確定の Return が最後の Return').toBe(last.n);
				// 確定の Return の後に欄を失っていれば、(c) は判定できない(仕様はそこで赤の行を書く)
				if (fieldLost(v.ending.after)) expect(plainNotJudgeable(v.ending.after)).not.toBeNull();
			} else if (v.ending_not_seen === 'the-field-was-lost-at-an-earlier-return') {
				closed.field_lost++;
				expect(fieldLost(last.after), '欄を失った Return が最後の Return(その後は送らない)').toBe(true);
				expect(steps.filter((s) => fieldLost(s.after))).toHaveLength(1);
			} else {
				closed.never_ended++;
				expect(v.ending_not_seen).toBe('the-composition-never-ended');
				expect(steps.some((s) => fieldLost(s.after))).toBe(false);
				expect(steps.every((s) => s.open_after)).toBe(true);
			}
		}
		expect(closed.judged + closed.never_ended + closed.field_lost).toBe(sequences.length);
		expect(closed.judged).toBeGreaterThan(0);
		expect(closed.never_ended).toBeGreaterThan(0);
		expect(closed.field_lost).toBeGreaterThan(0);
	});

	it('変換が終わった Return の回に、ページが Enter の keydown も keyup も見ていない(Return がページに届かないまま変換が終わった): (b) は判定しない(理由=届いていない=環境)。keyup だけ・keydown だけでも見えていれば判定する', () => {
		const ended = (keys: PageKeyEvent[], after: FieldState, saves: SaveCall[] = []): Press => ({ keys, inputs: [comp('compositionend', 3_000, CONFIRMED)], saves, after });
		const verdictOf = (press: Press) => roundVerdict(play(TYPED_LIVE, shown(CONFIRMED), [press]).steps);

		// 鍵なし・保存なし・欄に確定した文字列: 直す前の製品でも同じ結果になる回(= その回は不具合を見つけられない)
		const none = verdictOf(ended([], shown(CONFIRMED)));
		expect(none.ending?.n, '変換が終わった回そのものは分かる').toBe(1);
		expect(returnReached(none.ending!)).toBe(false);
		expect(none.b, '鍵が届いていない回の「保存の依頼が無い」は、Return について何も言わない').toBeNull();
		expect(none.b_kept).toBeNull();
		expect(none.ending_not_seen).toBe('the-return-did-not-reach-the-page');
		expect(none.shape?.keydown_seen, '事実は残る(環境の行に付ける)').toBe(false);
		expect(none.shape?.is_the_unit_test_shape).toBe(false);
		expect(none.confirmed).toBe(CONFIRMED);
		expect(none.field_values).toEqual([CONFIRMED, CONFIRMED]);

		// Enter でない鍵だけが見えた回も「届いていない」
		const otherKey = verdictOf(ended([keydown(3_006, 65, false, 'a'), keyup(3_090, 65, 'a')], shown(CONFIRMED)));
		expect(returnReached(otherKey.ending!)).toBe(false);
		expect(otherKey.b).toBeNull();
		expect(otherKey.ending_not_seen).toBe('the-return-did-not-reach-the-page');

		// 鍵なしの回に保存が依頼されていても、Return のせいとは言えない: 判定しない(依頼は saves に残り、環境の行に付く)
		const savedWithoutKey = verdictOf(ended([], shown(''), [save(CONFIRMED)]));
		expect(savedWithoutKey.b).toBeNull();
		expect(savedWithoutKey.b_kept).toBeNull();
		expect(savedWithoutKey.ending_not_seen).toBe('the-return-did-not-reach-the-page');
		expect(savedWithoutKey.saves).toEqual([{ n: 1, hosts: [CONFIRMED] }]);

		// keyup だけ見えた回(IME が keydown を出さない Mac): 鍵は届いているので判定する
		const upOnly = verdictOf(ended([keyup(3_090, 13)], shown(CONFIRMED)));
		expect(returnReached(upOnly.ending!)).toBe(true);
		expect(upOnly.b).toBe(true);
		expect(upOnly.b_kept).toBe(true);
		expect(upOnly.ending_not_seen).toBeNull();
		expect(upOnly.shape?.keydown_seen, 'keydown は見えていない(事実の行に残る)').toBe(false);
		// その形でも、直す前の製品(保存が依頼され、欄が空になる)は (b) が偽
		const upOnlyBroken = verdictOf(ended([keyup(3_090, 13)], shown(''), [save(CONFIRMED)]));
		expect(upOnlyBroken.b).toBe(false);
		expect(upOnlyBroken.b_kept).toBe(false);

		// keydown だけ見えた回も判定する
		const downOnly = verdictOf(ended([keydown(3_006, 229, false)], shown(CONFIRMED)));
		expect(returnReached(downOnly.ending!)).toBe(true);
		expect(downOnly.b).toBe(true);
		expect(downOnly.ending_not_seen).toBeNull();
	});

	it('鍵が届かない Return を混ぜた、Return 3 回までのすべての並びで、周は 4 つのどれか 1 つで閉じる: (b) を判定する・Return が届いていない(環境)・変換が終わらない(環境)・欄を失った(赤)', () => {
		const noKeys = (p: Press): Press => ({ ...p, keys: [] });
		const keyupOnly = (p: Press): Press => ({ ...p, keys: p.keys.filter((k) => k.type === 'keyup') });
		const kinds: Array<() => Press> = [
			() => choosing(shown(CONFIRMED)),
			() => noKeys(choosing(shown(CONFIRMED))),
			() => choosing(shown(CONFIRMED, { focus: false })),
			() => confirming(shown(CONFIRMED)),
			() => confirming(shown(''), [save(CONFIRMED)]),
			() => keyupOnly(confirming(shown(CONFIRMED))),
			() => noKeys(confirming(shown(CONFIRMED))),
			() => noKeys(confirming(shown(''), [save(CONFIRMED)])),
		];
		const sequences: Press[][] = [];
		const grow = (prefix: Press[], left: number) => {
			if (prefix.length > 0) sequences.push(prefix);
			if (left === 0) return;
			for (const kind of kinds) grow([...prefix, kind()], left - 1);
		};
		grow([], 3);
		expect(sequences).toHaveLength(kinds.length + kinds.length ** 2 + kinds.length ** 3);

		const closed = { judged: 0, not_reached: 0, never_ended: 0, field_lost: 0 };
		for (const presses of sequences) {
			const { steps } = play(TYPED_LIVE, shown(CONFIRMED), presses);
			const v = roundVerdict(steps);
			const last = steps[steps.length - 1]!;
			// (b) を判定するか、判定しない理由が付くか、のどちらか一方((b) の 2 つは一緒に判定する)
			expect(v.b === null).toBe(v.ending_not_seen !== null);
			expect(v.b === null).toBe(v.b_kept === null);
			// 仕様の (a) の「判定なし」の事実の行は、(b) の判定の行か「届いていない」の環境の行と必ず一緒に出る
			if (v.a === null) expect(v.b !== null || v.ending_not_seen === 'the-return-did-not-reach-the-page').toBe(true);
			if (v.b !== null) {
				closed.judged++;
				expect(v.ending?.n, '確定の Return が最後の Return').toBe(last.n);
				expect(returnReached(v.ending!), '判定するのは、鍵がページに届いた回だけ').toBe(true);
			} else if (v.ending_not_seen === 'the-return-did-not-reach-the-page') {
				closed.not_reached++;
				expect(v.ending?.n, '変換が終わった回が最後の Return').toBe(last.n);
				expect(v.ending!.keydowns).toEqual([]);
				expect(v.ending!.keyups).toEqual([]);
				expect(v.shape?.keydown_seen).toBe(false);
			} else if (v.ending_not_seen === 'the-field-was-lost-at-an-earlier-return') {
				closed.field_lost++;
				expect(v.ending).toBeNull();
				expect(fieldLost(last.after)).toBe(true);
			} else {
				closed.never_ended++;
				expect(v.ending_not_seen).toBe('the-composition-never-ended');
				expect(v.ending).toBeNull();
				expect(steps.every((s) => s.open_after)).toBe(true);
			}
		}
		expect(closed.judged + closed.not_reached + closed.never_ended + closed.field_lost).toBe(sequences.length);
		for (const n of Object.values(closed)) expect(n).toBeGreaterThan(0);
	});
});

describe('Issue #1033 kit: 確定の Return の keydown の形の読み方', () => {
	const ending = (keys: PageKeyEvent[]): Press => ({ keys, inputs: [comp('compositionend', 3_000, CONFIRMED)], saves: [], after: shown(CONFIRMED) });
	const shapeOf = (keys: PageKeyEvent[]) => roundVerdict(play(TYPED_LIVE, shown(CONFIRMED), [ending(keys)]).steps).shape!;

	it('isComposing false・keyCode 229・compositionend の 6 ms 後 = 単体テストの「確定の Enter」の形', () => {
		expect(shapeOf([keydown(3_006, 229, false), keyup(3_090, 13)])).toEqual({
			keydown_seen: true,
			key: 'Enter',
			keyCode: 229,
			isComposing: false,
			after_compositionend_ms: 6,
			compositionend_data: CONFIRMED,
			held_as: 'confirming',
			is_the_unit_test_shape: true,
		});
	});

	it('isComposing true・keyCode 229(compositionend より前でも後でも)= 単体テストの「変換中の Enter」の形', () => {
		const before = shapeOf([keydown(2_994, 229, true)]);
		expect(before.held_as).toBe('composing');
		expect(before.is_the_unit_test_shape).toBe(true);
		expect(before.after_compositionend_ms).toBe(-6);
		expect(shapeOf([keydown(3_006, 229, true)]).held_as).toBe('composing');
	});

	it('単体テストが縛らない形を見分ける(keyCode 13・compositionend より前の isComposing false・keydown なし)', () => {
		const plain13 = shapeOf([keydown(3_006, 13, false)]);
		expect(plain13.is_the_unit_test_shape, 'compositionend の直後の keyCode 13(単体テストが縛らない形=直しが実機で効かない)').toBe(false);
		expect(plain13.held_as).toBeNull();
		expect(plain13.keyCode).toBe(13);
		const early = shapeOf([keydown(2_994, 229, false)]);
		expect(early.is_the_unit_test_shape, 'isComposing false の keydown が compositionend より前').toBe(false);
		const none = shapeOf([]);
		expect(none.keydown_seen).toBe(false);
		expect(none.keyCode).toBeNull();
		expect(none.is_the_unit_test_shape).toBe(false);
	});

	it('returnStep: Enter でない鍵と composition でないイベント(beforeinput)は数えない。時間の差は 0.1 ms に丸める', () => {
		const step = returnStep(
			1,
			true,
			false,
			{
				keys: [keydown(3_000.5, 65, false, 'a'), keydown(3_006.26, 229, false), keyup(3_090, 13)],
				inputs: [comp('deleteCompositionText', 2_999, null), comp('compositionend', 3_000, CONFIRMED), comp('insertFromComposition', 3_000.1, CONFIRMED)],
			},
			[save('nas', CONFIRMED)],
			shown(CONFIRMED),
			shown(''),
		);
		expect(step.keydowns).toEqual([{ key: 'Enter', keyCode: 229, isComposing: false, after_compositionend_ms: 6.3 }]);
		expect(step.keyups).toEqual([{ key: 'Enter', keyCode: 13, isComposing: false }]);
		expect(step.composition).toEqual([{ type: 'compositionend', data: CONFIRMED }]);
		expect(step.ends).toEqual([CONFIRMED]);
		expect(step.saves).toEqual([{ hosts: ['nas', CONFIRMED] }]);
	});
});

describe('Issue #1033 kit: 保存の依頼の読み方と、入力中の文字が無い Return の判定 (c)', () => {
	it('savedHosts: 依頼の本文 {hosts: [...]} の文字列の一覧。その形でなければ null', () => {
		expect(savedHosts({ hosts: ['nas', CONFIRMED] })).toEqual(['nas', CONFIRMED]);
		expect(savedHosts({ hosts: [] })).toEqual([]);
		expect(savedHosts(null)).toBeNull();
		expect(savedHosts('text')).toBeNull();
		expect(savedHosts([])).toBeNull();
		expect(savedHosts({})).toBeNull();
		expect(savedHosts({ hosts: 'nas' })).toBeNull();
		expect(savedHosts({ hosts: ['nas', 1] })).toBeNull();
	});

	it('plainNotJudgeable: シートが開いていて・フォーカスが欄にあって・欄の文字列を足せる(Add が押せる)ときだけ判定する(null)', () => {
		expect(plainNotJudgeable(shown(CONFIRMED))).toBeNull();
		expect(plainNotJudgeable(shown(null))).toMatch(/sheet/);
		expect(plainNotJudgeable(shown(CONFIRMED, { focus: false }))).toMatch(/focus/);
		expect(plainNotJudgeable(shown(''))).toMatch(/empty/);
		expect(plainNotJudgeable(shown('   ', { addable: false }))).toMatch(/empty/);
		expect(plainNotJudgeable(shown('bad host', { addable: false }))).toMatch(/Add button/);
		expect(plainNotJudgeable(shown(CONFIRMED, { addable: null }))).toMatch(/Add button/);
	});

	// ゲートは保存の command をページで止め、gate-helpers.ts の本文(BLOCKED)で失敗として答える。#1040 の製品は、その失敗の
	// 理由を欄の下の 1 行(machines-add-error)に出す(Tauri のエラーの本文そのまま、または、それを含む文言)
	const BLOCKED = 'blocked by gate check';
	const failed = (add: string, ...errors: string[]): FieldState => shown(add, { errors });

	it('plainVerdict (#1040): 保存の依頼がちょうど 1 回・その一覧が欄の文字列を含む・欄の文字列が残る・失敗の 1 行が 1 つ出て止めた保存の答えを含む、の 4 つで真', () => {
		expect(plainVerdict(shown(CONFIRMED), failed(CONFIRMED, BLOCKED), [save('nas', CONFIRMED)], BLOCKED)).toEqual({ once: true, holds_text: true, kept: true, failure_shown: true, pass: true });
		expect(plainVerdict(shown(` ${CONFIRMED} `), failed(` ${CONFIRMED} `, BLOCKED), [save(CONFIRMED)], BLOCKED).pass, '一覧との比べは欄の前後の空白を除く').toBe(true);
		expect(plainVerdict(shown(CONFIRMED), failed(CONFIRMED, `Error: ${BLOCKED}`), [save(CONFIRMED)], BLOCKED).pass, '答えを含む文言でもよい').toBe(true);
	});

	it('plainVerdict: 依頼が無い(足されない)・2 回・一覧に欄の文字列が無い、はどれも偽', () => {
		expect(plainVerdict(shown(CONFIRMED), shown(CONFIRMED), [], BLOCKED)).toEqual({ once: false, holds_text: false, kept: true, failure_shown: false, pass: false });
		const twice = plainVerdict(shown(CONFIRMED), failed(CONFIRMED, BLOCKED), [save(CONFIRMED), save(CONFIRMED)], BLOCKED);
		expect(twice.once).toBe(false);
		expect(twice.pass).toBe(false);
		const other = plainVerdict(shown(CONFIRMED), failed(CONFIRMED, BLOCKED), [save('nas')], BLOCKED);
		expect(other).toEqual({ once: true, holds_text: false, kept: true, failure_shown: true, pass: false });
		expect(plainVerdict(shown(CONFIRMED), failed(CONFIRMED, BLOCKED), [{ hosts: null }], BLOCKED).holds_text, '依頼の本文が一覧でない').toBe(false);
	});

	it('plainVerdict (#1040): 保存が失敗したのに欄が空になった(直す前の製品)・欄の文字列が変わった、は偽(kept が偽)', () => {
		const emptied = plainVerdict(shown(CONFIRMED), shown(''), [save(CONFIRMED)], BLOCKED);
		expect(emptied).toEqual({ once: true, holds_text: true, kept: false, failure_shown: false, pass: false });
		const emptiedWithLine = plainVerdict(shown(CONFIRMED), failed('', BLOCKED), [save(CONFIRMED)], BLOCKED);
		expect(emptiedWithLine.kept).toBe(false);
		expect(emptiedWithLine.pass, '1 行が出ても欄が空なら偽').toBe(false);
		expect(plainVerdict(shown(CONFIRMED), failed('tesut', BLOCKED), [save(CONFIRMED)], BLOCKED).kept).toBe(false);
		expect(plainVerdict(shown(CONFIRMED), shown(null), [save(CONFIRMED)], BLOCKED).pass, 'シートが無くなった').toBe(false);
	});

	it('plainVerdict (#1040): 失敗の 1 行が出ない・2 つ出る・止めた保存の答えを含まない・空の文言・キーの前から出ていた、は偽(failure_shown が偽)', () => {
		const verdict = (before: FieldState, after: FieldState) => plainVerdict(before, after, [save(CONFIRMED)], BLOCKED);
		const none = verdict(shown(CONFIRMED), shown(CONFIRMED));
		expect(none).toEqual({ once: true, holds_text: true, kept: true, failure_shown: false, pass: false });
		expect(verdict(shown(CONFIRMED), failed(CONFIRMED, BLOCKED, BLOCKED)).failure_shown, '2 つ').toBe(false);
		expect(verdict(shown(CONFIRMED), failed(CONFIRMED, 'Could not save the machines.')).failure_shown, '止めた保存の答えを含まない').toBe(false);
		expect(verdict(shown(CONFIRMED), failed(CONFIRMED, '')).failure_shown, '空の文言').toBe(false);
		expect(verdict(failed(CONFIRMED, BLOCKED), failed(CONFIRMED, BLOCKED)).failure_shown, 'キーの前から出ていた(この Return の失敗とは言えない)').toBe(false);
		expect(plainVerdict(shown(CONFIRMED), failed(CONFIRMED, BLOCKED), [save(CONFIRMED)], '').failure_shown, '照らす答えが空なら判定しない(偽)').toBe(false);
	});

	it('plainKeydown: 最初の Enter の keydown(無ければ null)', () => {
		expect(plainKeydown([keyup(1, 13), keydown(2, 65, false, 'a'), keydown(3, 13, false), keydown(4, 229, false)])).toEqual({ key: 'Enter', keyCode: 13, isComposing: false });
		expect(plainKeydown([keyup(1, 13)])).toBeNull();
	});
});

// ───────────────────────── 仕様(issue1033-ime-gate.e2e.ts)と kit ─────────────────────────

describe('Issue #1038 kit: ASCII にしてから確定する周と、日本語のまま確定する周 (d)', () => {
	it('周は 3 つ: F10 で半角の英字にする 2 つ(Space なし・あり)と、日本語のまま確定する 1 つ(Space あり)。id は重ならない。F10 = keyCode 109、F10 の後の変換中の文字は半角の "tesuto"', () => {
		expect(ENTER_ROUNDS.filter((r) => r.ascii).map((r) => r.convert).sort()).toEqual([false, true]);
		expect(ENTER_ROUNDS.filter((r) => !r.ascii).map((r) => r.convert)).toEqual([true]);
		expect(new Set(ENTER_ROUNDS.map((r) => r.id)).size).toBe(ENTER_ROUNDS.length);
		for (const r of ENTER_ROUNDS) expect(r.what).toContain(IME_ROMAJI);
		expect(HALF_WIDTH_KEYCODE).toBe(109);
		expect(IME_ASCII_TEXT).toBe('tesuto');
		expect(/^[\x21-\x7e]+$/.test(IME_ASCII_TEXT), 'printable ASCII, no space').toBe(true);
	});

	it('asciiNotReached: 変換が開いていて、欄の文字列が空でない ASCII なら null。変換が終わった・空・非 ASCII(日本語・全角の英字)は理由', () => {
		expect(asciiNotReached(TYPED_LIVE, shown(CONFIRMED))).toBeNull();
		expect(asciiNotReached([...TYPED_LIVE, comp('compositionend', 1_900, CONFIRMED)], shown(CONFIRMED))).toMatch(/over/);
		expect(asciiNotReached(TYPED_LIVE, shown(''))).toMatch(/empty/);
		expect(asciiNotReached(TYPED_LIVE, shown(null))).toMatch(/empty/);
		expect(asciiNotReached(TYPED_LIVE, shown(JAPANESE))).toMatch(/half-width/);
		expect(asciiNotReached(TYPED_LIVE, shown('ｔｅｓｕｔｏ'))).toMatch(/half-width/);
		expect(asciiNotReached(TYPED_LIVE, shown('tesut\u043e'))).toMatch(/half-width/);
	});

	it('日本語の周の確定の Return も、(a)(b) は同じ決まりで判定する(確定の Return で保存の依頼が無く、欄に確定した文字列が残る = (b) 真)', () => {
		const typed = [comp('compositionstart', 1_000, ''), comp('compositionupdate', 1_500, JAPANESE)];
		const confirm = (after: FieldState, saves: SaveCall[] = []): Press => ({ keys: [keydown(3_006, 229, false), keyup(3_090, 13)], inputs: [comp('compositionend', 3_000, JAPANESE)], saves, after });
		const fixed = roundVerdict(play(typed, refused(JAPANESE), [confirm(refused(JAPANESE))]).steps);
		expect(fixed.b).toBe(true);
		expect(fixed.b_kept).toBe(true);
		expect(fixed.confirmed).toBe(JAPANESE);
		const broken = roundVerdict(play(typed, shown(JAPANESE), [confirm(shown(''), [save('nas', JAPANESE)])]).steps);
		expect(broken.b).toBe(false);
		expect(broken.b_kept).toBe(false);
	});

	it('nonAsciiNotJudgeable: シートが開いていて・フォーカスが欄にあって・欄に非 ASCII の文字があるときだけ判定する(null)。欄を失ったときは fieldLost も真(赤の行の側)', () => {
		expect(nonAsciiNotJudgeable(refused(JAPANESE))).toBeNull();
		expect(nonAsciiNotJudgeable(refused('ユーザ@host'))).toBeNull();
		expect(nonAsciiNotJudgeable(shown(null))).toMatch(/sheet/);
		expect(nonAsciiNotJudgeable(refused(JAPANESE, { focus: false }))).toMatch(/focus/);
		expect(fieldLost(shown(null)) && fieldLost(refused(JAPANESE, { focus: false }))).toBe(true);
		expect(nonAsciiNotJudgeable(shown(''))).toMatch(/empty/);
		expect(nonAsciiNotJudgeable(shown('  ', { addable: false }))).toMatch(/empty/);
		expect(nonAsciiNotJudgeable(shown(CONFIRMED))).toMatch(/only ASCII/);
		expect(fieldLost(shown(CONFIRMED)), 'the field is there: an environment row').toBe(false);
	});

	it('nonAsciiVerdict (d): 直した後(保存の依頼が無い・欄の文字列が残る・前後とも理由が出ている・前後とも Add が押せない)は真', () => {
		expect(nonAsciiVerdict(refused(JAPANESE), refused(JAPANESE), [])).toEqual({ none: true, kept: true, reason: true, add_disabled: true, pass: true });
	});

	it('nonAsciiVerdict (d): 直す前(Issue #1038 の不具合: 普通の Return で「テスト」が足され、欄が空になる。理由は無く Add が押せる)は偽', () => {
		const v = nonAsciiVerdict(shown(JAPANESE), shown(''), [save('nas', JAPANESE)]);
		expect(v).toEqual({ none: false, kept: false, reason: false, add_disabled: false, pass: false });
	});

	it('nonAsciiVerdict (d): 4 つのどれか 1 つが欠けても偽(保存の依頼・欄が変わった・理由が前か後に無い・理由が空・Add が押せる)', () => {
		const ok = refused(JAPANESE);
		expect(nonAsciiVerdict(ok, ok, [save('nas', JAPANESE)]).pass, 'a list handed to save').toBe(false);
		expect(nonAsciiVerdict(ok, refused(''), []).pass, 'the field emptied').toBe(false);
		expect(nonAsciiVerdict(ok, refused('テス'), []).pass, 'the field changed').toBe(false);
		expect(nonAsciiVerdict(refused(JAPANESE, { problem: null }), ok, []).pass, 'no reason before the key').toBe(false);
		expect(nonAsciiVerdict(ok, refused(JAPANESE, { problem: null }), []).pass, 'no reason after the key').toBe(false);
		expect(nonAsciiVerdict(ok, refused(JAPANESE, { problem: '  ' }), []).pass, 'a blank reason').toBe(false);
		expect(nonAsciiVerdict(ok, refused(JAPANESE, { addable: true }), []).pass, 'Add enabled after the key').toBe(false);
		expect(nonAsciiVerdict(refused(JAPANESE, { addable: null }), ok, []).pass, 'no Add button').toBe(false);
		expect(nonAsciiVerdict(shown(''), shown(''), []).pass, 'an empty field is not (d)').toBe(false);
	});
});

describe('Issue #1033: the spec drives the real IME in the Machines sheet’s Other host field and reports under the gate "issue1033"', () => {
	const spec = existsSync(specPath) ? readFileSync(specPath, 'utf8') : '';
	const code = codeLines(spec).join('\n');
	const round = code.slice(code.indexOf('async function returnRound'), code.indexOf("describe('Issue #1033"));

	it('the names: the gate, the stage (alone; not `ime-sheet`), the spec, what is typed, the rounds (made ASCII with and without the Space, and Japanese)', () => {
		expect(GATE).toBe('issue1033');
		expect(IME_SHEET_ENTER_STAGE).toBe('ime-sheet-enter');
		expect(IME_SHEET_ENTER_STAGE).not.toBe(IME_SHEET_STAGE);
		expect(IME_SHEET_ENTER_SPEC).toBe('tests/e2e/specs/issue1033-ime-gate.e2e.ts');
		expect(IME_ROMAJI).toBe('tesuto');
		expect(ENTER_ROUNDS.map((r) => `${r.convert}/${r.ascii}`).sort()).toEqual(['false/true', 'true/false', 'true/true']);
		expect(new Set(ENTER_ROUNDS.map((r) => r.id)).size).toBe(ENTER_ROUNDS.length);
	});

	it('the spec exists, imports nothing from another spec, and runs one it per round only under the driver’s stage on the device', () => {
		expect(spec, `${specPath} exists`).not.toBe('');
		expect(code).toMatch(/from\s+['"]\.\.\/issue1033-ime-kit['"]/);
		expect(code).not.toMatch(/from\s+['"]\.\/[^'"]*\.e2e['"]/);
		expect(code).toMatch(/if\s*\(\s*!DEVICE\s*\|\|\s*!STAGE_ON\s*\)\s*this\.skip\(\)/);
		expect(code).toMatch(/const STAGE_ON = [^\n]*\.some\(\(p\)\s*=>\s*p\.trim\(\)\s*===\s*IME_SHEET_ENTER_STAGE\)/);
		expect(code).toMatch(/for\s*\(\s*const\s+r\s+of\s+ENTER_ROUNDS\s*\)\s*\{\s*\n\s*it\(/);
		expect(code, 'the round takes the kit’s EnterRound').toMatch(/async function returnRound\(r: EnterRound\): Promise<void> \{/);
		expect(round.length, 'the round and the describe are both in the spec').toBeGreaterThan(0);
	});

	it('it reports to req74-report.jsonl under the gate "issue1033" and hands steps over through req74-op/req-<n>.json', () => {
		expect(code).toMatch(/const REPORT = 'req74-report\.jsonl'/);
		expect(code).toMatch(/path\.join\(SHOTS_DIR, 'req74-op'\)/);
		expect(code).toMatch(/report\(REPORT, \{ gate: GATE, side: VARIANT, item, pass/);
	});

	it('the sheet is opened by File ▸ SSH Machines…’s event and the Other host field focused by a real click', () => {
		expect(code).toMatch(/const MENU_SSH_MACHINES_EVENT = 'menu_ssh_machines'/);
		expect(code).toMatch(/await emitMenu\(MENU_SSH_MACHINES_EVENT\)/);
		expect(code).toMatch(/const ADD_INPUT = `\$\{SHEET\} \[data-testid="machines-add-input"\]`/);
		expect(code).toMatch(/const ADD_BUTTON = `\$\{SHEET\} \[data-testid="machines-add"\]`/);
		expect(round).toMatch(/const rect = await rectOf\(ADD_INPUT\);/);
		expect(round).toMatch(/await realClick\(Math\.round\(rect\.x \+ rect\.width \/ 2\), Math\.round\(rect\.y \+ rect\.height \/ 2\)\)/);
		expect(round).toMatch(/if \(!focused\.focusInAdd\) environment\(/);
		expect(round).toMatch(/if \(focused\.add !== ''\) environment\(/);
		expect(code).toMatch(/operator\('click', \{ x: s\.x, y: s\.y, route \}/);
	});

	it('the driver sends no Return of its own and leaves the Japanese source on; the spec’s Returns go out one at a time on the HID route (ime-keys)', () => {
		expect(round).toMatch(/imeType\(\{ romaji: IME_ROMAJI, convert: r\.convert, confirm: false, restore: false \}\)/);
		expect(code, 'no confirm by the driver anywhere').not.toMatch(/confirm:\s*true/);
		expect(code).toMatch(/operator\('ime-type', args/);
		expect(code).toMatch(/KEY = \{[^}]*\breturn: 36\b/);
		expect(code).toMatch(/const RET = `k:\$\{KEY\.return\}`/);
		expect(code).toMatch(/operator\('ime-keys', \{ items \}/);
		expect(round).toMatch(
			/for \(let n = 1; moreReturns\(n - 1, open, state\); n\+\+\) \{\s*\n\s*const mark = await pageMark\(\);\s*\n\s*const saved = await saveMark\(\);\s*\n\s*await imeKeys\(\[RET\]\);/,
		);
		// in the round only single Returns, F10 once in the ASCII rounds, and no Escape: the Esc ×2 is the tidy-up's (settleIme)
		expect(round).not.toMatch(/ESC/);
		expect(round.match(/imeKeys\(\[RET\]/g)?.length, 'the Returns into the composition, and the one with no marked text in (c) and in (d)').toBe(3);
		expect(round.match(/imeKeys\(/g)?.length).toBe(4);
	});

	it('#1038: the ASCII rounds send F10 once (the HID route, ime-keys) right after the typing, before the page is read; the marked text must be ASCII, else an environment row and the round ends unjudged', () => {
		expect(code).toMatch(/KEY = \{[^}]*\bf10: HALF_WIDTH_KEYCODE\b/);
		expect(code).toMatch(/const TO_ASCII = `k:\$\{KEY\.f10\}`/);
		expect(round.match(/imeKeys\(\[TO_ASCII\]\)/g)?.length).toBe(1);
		expect(round).toMatch(
			/const ime = await imeType\(\{ romaji: IME_ROMAJI, convert: r\.convert, confirm: false, restore: false \}\);[\s\S]*?\n\s*if \(r\.ascii\) await imeKeys\(\[TO_ASCII\]\);\s*\n\s*await browser\.pause\(500\);\s*\n\s*const typed = await pageSince\(pm\);/,
		);
		expect(round).toMatch(
			/const notAscii = r\.ascii \? asciiNotReached\(typed\.inputs, state\) : null;\s*\n\s*if \(notAscii !== null\) \{\s*\n\s*environmentRow\(`\$\{tag\}: \$\{notAscii\} — \(a\)\(b\)\(c\) not judged`, [^\n]*\);\s*\n\s*return;\s*\n\s*\}/,
		);
		// before any Return of the round
		expect(round.indexOf('asciiNotReached(')).toBeLessThan(round.indexOf('await imeKeys([RET]);'));
	});

	it('#1038: the page’s reason under the field (machines-add-problem) is read with the field, and (d) is judged in the Japanese round by the kit', () => {
		expect(code).toMatch(/const ADD_PROBLEM = `\$\{SHEET\} \[data-testid="machines-add-problem"\]`/);
		expect(code).toMatch(/problem: problem \? \(problem\.textContent \?\? ''\)\.trim\(\) : null,/);
		// the reason's selector is handed to the page after the Add button's (#1040 adds the failure line's after it: its own test)
		expect(code).toMatch(/ADD_BUTTON,\s*\n\s*ADD_PROBLEM,\s*\n/);
		const plain = round.slice(round.indexOf('if (v.b === true) {'), round.indexOf('} finally {'));
		expect(plain).toMatch(/const before = await fieldState\(\);\s*\n\s*if \(r\.ascii\) \{\s*\n\s*const why = plainNotJudgeable\(before\);/);
		expect(plain).toMatch(/\} else \{\s*\n\s*const why = nonAsciiNotJudgeable\(before\);/);
		expect(plain).toMatch(/const d = nonAsciiVerdict\(before, after, saves\);/);
		expect(plain).toMatch(/judge\(`\$\{tag\} \(d\): [^`]*\(#1038\)`, d\.pass, \{ \.\.\.d, saves, keydown, before, after \}\);/);
		// (c) is in the ASCII branch, (d) in the other
		expect(plain.indexOf('plainVerdict(')).toBeLessThan(plain.indexOf('nonAsciiVerdict('));
	});

	it('#1040: the failure line under the field (machines-add-error) is read with the field (every one of them), and (c) waits for it after the plain Return, then judges with the stopped save’s answer', () => {
		expect(code).toMatch(/const ADD_ERROR = `\$\{SHEET\} \[data-testid="machines-add-error"\]`/);
		expect(code).toMatch(/errors: Array\.from\(document\.querySelectorAll<HTMLElement>\(errorSel\)\)\.map\(\(e\) => \(e\.textContent \?\? ''\)\.trim\(\)\),/);
		expect(code).toMatch(/ADD_PROBLEM,\s*\n\s*ADD_ERROR,\s*\n\s*\);/);
		const plain = round.slice(round.indexOf('if (v.b === true) {'), round.indexOf('} finally {'));
		const ascii = plain.slice(0, plain.indexOf('nonAsciiNotJudgeable('));
		expect(ascii).toMatch(
			/await imeKeys\(\[RET\]\);\s*\n(\s*\/\/[^\n]*\n)?\s*await until\(async \(\) => \(await fieldState\(\)\)\.errors\.length > 0, FAILURE_LINE_WAIT_MS\);\s*\n\s*const seen = await pageSince\(mark\);\s*\n\s*const after = await fieldState\(\);\s*\n\s*const saves = await savesSince\(saved\);\s*\n\s*const c = plainVerdict\(before, after, saves, BLOCKED_BODY\);/,
		);
		expect(ascii).toMatch(/judge\(`\$\{tag\} \(c\): [^`]*\(#1040\)`, c\.pass, \{ \.\.\.c, saves, keydown, before, after \}\);/);
		expect(ascii, 'the old judgement (the field emptied) is gone').not.toMatch(/empties the field/);
	});

	it('the save command is stopped at the page from the start (proved live, kept with its args), so the registered machines are never written', () => {
		expect(code).toMatch(/const SET_HOSTS_COMMAND = 'agents_set_remote_hosts'/);
		const setUp = code.slice(code.indexOf('before(async function ()'), code.indexOf('beforeEach(function ()'));
		expect(setUp).toMatch(
			/await installGateRecorder\(\);\s*\n\s*await assertIpcInterceptionWorks\(\);\s*\n\s*await setIpcCapture\(\[SET_HOSTS_COMMAND\]\);\s*\n\s*await setIpcBlock\(\[SET_HOSTS_COMMAND\]\);/,
		);
		expect(setUp.indexOf('await setIpcBlock([SET_HOSTS_COMMAND])'), 'blocked before any real input').toBeLessThan(setUp.indexOf('await calibrate(pid)'));
		// the block is lifted in after() only
		const blocks = code.match(/setIpcBlock\([^\n]*/g) ?? [];
		expect(blocks).toEqual(['setIpcBlock([SET_HOSTS_COMMAND]);', 'setIpcBlock([]);']);
		const tearDown = code.slice(code.indexOf('after(async function ()'), code.indexOf('for (const r of ENTER_ROUNDS)'));
		expect(tearDown).toMatch(/await setIpcBlock\(\[\]\);/);
		// "stopped" = the recorder's own answer, the same text gate-helpers.ts gives
		const blocked = /const BLOCKED_BODY = '([^']+)'/.exec(code)?.[1] ?? '';
		expect(blocked).not.toBe('');
		expect(readFileSync(helpersPath, 'utf8')).toContain(`body: '${blocked}'`);
		expect(code).toMatch(/stopped: c\.ok === false && c\.body === BLOCKED_BODY/);
		expect(code).toMatch(/requests\.every\(\(c\) => c\.stopped\)/);
		expect(code).toMatch(/JSON\.stringify\(now\) === JSON\.stringify\(registeredBefore\)/);
	});

	it('the judgements come from the kit (roundVerdict, plainNotJudgeable, plainVerdict), and the round always ends by settling the IME and tidying the sheet', () => {
		expect(round).toMatch(/const step = returnStep\(n, open, openAfter, seen, await savesSince\(saved\), state, after\);/);
		expect(round).toMatch(/const v = roundVerdict\(steps\);/);
		expect(round).toMatch(/judge\(`\$\{tag\} \(a\): [^`]*`, v\.a,/);
		expect(round).toMatch(/judge\(`\$\{tag\} \(b\): [^`]*\(#1033\)`, v\.b,/);
		expect(round).toMatch(/judge\(`\$\{tag\} \(b\): [^`]*\(#1033\)`, v\.b_kept === true,/);
		expect(round).toMatch(/if \(v\.b === true\) \{/);
		expect(round).toMatch(/const why = plainNotJudgeable\(before\);/);
		expect(round).toMatch(/const c = plainVerdict\(before, after, saves, BLOCKED_BODY\);/);
		expect(round).toMatch(/judge\(`\$\{tag\} \(c\): [^`]*`, c\.pass,/);
		expect(round).toMatch(/\} finally \{\s*\n\s*await settleIme\(pm, tag\);\s*\n\s*await tidySheet\(`\$\{tag\}: after the round`\);\s*\n\s*\}/);
	});

	it('the user’s input source goes back by the TIS switch alone after every round and in after()', () => {
		expect(code).toMatch(/a = await operator\('inputsource', \{ op, refocus: false \}\);/);
		const calls = code.match(/inputSource\('restore'[^\n]*/g) ?? [];
		expect(calls.length).toBe(2);
		for (const c of calls) expect(c).toMatch(/^inputSource\('restore', (where|'after\(\)')\)\.catch\(\(\) => null\);$/);
	});

	describe('no round ends on fact rows alone (the driver’s exit code reads only the rows with `pass: false` and the environment rows)', () => {
		/** 周回の行(前後の空白を除く)。 */
		const lines = round.split('\n').map((l) => l.trim());
		const facts = lines.filter((l) => /\bfact\(/.test(l));

		it('the kinds of row: judge writes `pass`, environmentRow and environment write the gate "environment", fact writes neither', () => {
			expect(code).toMatch(/function judge\(item: string, pass: boolean, extra[^)]*\): boolean \{\s*\n\s*report\(REPORT, \{ gate: GATE, side: VARIANT, item, pass, \.\.\.extra \}\);/);
			expect(code).toMatch(/function fact\(item: string, extra[^)]*\): void \{\s*\n\s*report\(REPORT, \{ gate: GATE, side: VARIANT, item, \.\.\.extra \}\);/);
			expect(code).toMatch(/function environmentRow\(item: string, extra[^)]*\): void \{\s*\n\s*report\(REPORT, \{ gate: 'environment', side: VARIANT, of: GATE, item, reason: item, \.\.\.extra \}\);/);
			expect(code).toMatch(/realInputBlocked = reason;\s*\n\s*report\(REPORT, \{ gate: 'environment', side: VARIANT, of: GATE, item, reason, \.\.\.extra \}\);\s*\n\s*throw new Error\(`environment: \$\{reason\}`\);/);
			// no fact of the round carries a `pass` of its own (PlainVerdict's `pass` goes to judge only)
			expect(facts.filter((l) => /\bpass\b|\.\.\.c\b/.test(l))).toEqual([]);
		});

		it('a save requested by the typing alone (before any Return) is a red row, not a fact', () => {
			expect(round).toMatch(/const savedBeforeTyping = await saveMark\(\);\s*\n\s*const ime = await imeType\(/);
			expect(round).toMatch(/const savedByTyping = await savesSince\(savedBeforeTyping\);\s*\n\s*if \(savedByTyping\.length > 0\) judge\(`\$\{tag\}: [^`]*`, false, \{ saves: savedByTyping \}\);/);
			expect(lines.filter((l) => l.includes('savedByTyping'))).toHaveLength(2);
		});

		it('(b) not judged: an environment row when the composition never ended or no Return was sent, a red row when the field was lost after a Return — never a fact', () => {
			const chain = round.slice(round.indexOf('if (v.ending && v.b !== null) {'), round.indexOf('if (v.b === true) {'));
			expect(chain.length).toBeGreaterThan(0);
			expect(chain).toMatch(/\} else if \(v\.ending_not_seen === 'the-composition-never-ended'\) \{\s*\n\s*environmentRow\(`\$\{tag\}: [^`]*\(b\)\(c\) not judged`, /);
			expect(chain).toMatch(
				/\} else if \(v\.ending_not_seen === 'the-field-was-lost-at-an-earlier-return'\) \{\s*\n\s*const lost = steps\.find\(\(s\) => fieldLost\(s\.after\)\) \?\? null;\s*\n\s*judge\(`\$\{tag\}: [^`]*\(b\)\(c\) not judged\)`, false, \{ return: lost\?\.n \?\? null, state: lost\?\.after \?\? null, values: v\.field_values \}\);/,
			);
			expect(chain).toMatch(/\} else \{\s*\n\s*environmentRow\(`\$\{tag\}: no real Return was sent[^`]*\(a\)\(b\)\(c\) not judged`, \{ state \}\);\s*\n\s*\}\s*$/);
			// the chain's one fact is the confirming Return's keydown, written next to (b)'s two judgements
			expect(chain.match(/\bfact\(/g)).toHaveLength(1);
			expect(chain).toMatch(/fact\(`\$\{tag\}: the keydown of the Return that ended the composition`, [^\n]*\n[^\n]*\n\s*judge\(`\$\{tag\} \(b\): /);
		});

		it('(b) not judged because the Return did not reach the page: an environment row that carries the keydown’s shape — never a fact; (b)’s two judgements are written only when the kit judged (b)', () => {
			const chain = round.slice(round.indexOf('if (v.ending && v.b !== null) {'), round.indexOf('if (v.b === true) {'));
			expect(chain.length).toBeGreaterThan(0);
			// the entry of (b)'s two judgements reads the kit's `b` (null when the Return did not reach the page), not `ending` alone
			expect(chain).toMatch(/^if \(v\.ending && v\.b !== null\) \{/);
			expect(chain.match(/judge\(`\$\{tag\} \(b\): /g)).toHaveLength(2);
			expect(chain.indexOf("} else if (v.ending_not_seen === 'the-return-did-not-reach-the-page') {"), 'both (b) judgements are in the first branch').toBeGreaterThan(chain.lastIndexOf('judge(`${tag} (b): '));
			expect(chain).toMatch(
				/\} else if \(v\.ending_not_seen === 'the-return-did-not-reach-the-page'\) \{\s*\n\s*environmentRow\(`\$\{tag\}: [^`]*neither an Enter keydown nor an Enter keyup[^`]*\(b\)\(c\) not judged`, \{ return: v\.ending\?\.n \?\? null, shape: v\.shape, confirmed: v\.confirmed, saves: v\.saves, values: v\.field_values \}\);\s*\n\s*\} else if /,
			);
			// every reason the kit gives for "(b) not judged" has its branch, and the last `else` is "no Return sent"
			expect(chain.match(/\} else if \(v\.ending_not_seen === '[a-z-]+'\) \{/g)).toEqual([
				"} else if (v.ending_not_seen === 'the-return-did-not-reach-the-page') {",
				"} else if (v.ending_not_seen === 'the-composition-never-ended') {",
				"} else if (v.ending_not_seen === 'the-field-was-lost-at-an-earlier-return') {",
			]);
			// (c) is entered on `v.b === true` only: a round whose Return did not reach the page sends no plain Return
			expect(round).toMatch(/if \(v\.b === true\) \{\s*\n\s*const before = await fieldState\(\);/);
		});

		it('(c) not judged: a red row when the field was lost after the confirming Return, an environment row when the sheet does not take the confirmed text — never a fact', () => {
			const plain = round.slice(round.indexOf('if (v.b === true) {'), round.indexOf('} finally {'));
			expect(plain.length).toBeGreaterThan(0);
			expect(plain).toMatch(
				/const why = plainNotJudgeable\(before\);\s*\n\s*if \(why !== null\) \{\s*\n\s*if \(fieldLost\(before\)\) judge\(`\$\{tag\}: [^`]*\(c\) not judged\)`, false, \{ why, before \}\);\s*\n\s*else environmentRow\(`\$\{tag\}: [^`]*\$\{why\} — \(c\) not judged`, \{ confirmed: v\.confirmed, before \}\);\s*\n\s*\} else \{/,
			);
			expect(plain).not.toMatch(/if \(why !== null\) fact\(/);
		});

		it('(d) not judged (#1038): a red row when the field was lost after the confirming Return, an environment row when the field holds no Japanese — never a fact', () => {
			const plain = round.slice(round.indexOf('if (v.b === true) {'), round.indexOf('} finally {'));
			expect(plain).toMatch(
				/const why = nonAsciiNotJudgeable\(before\);\s*\n\s*if \(why !== null\) \{\s*\n\s*if \(fieldLost\(before\)\) judge\(`\$\{tag\}: [^`]*\(d\) not judged\)`, false, \{ why, before \}\);\s*\n\s*else environmentRow\(`\$\{tag\}: [^`]*\$\{why\} — \(d\) not judged`, \{ confirmed: v\.confirmed, before \}\);\s*\n\s*\} else \{/,
			);
		});

		it('every early return of the round follows an environment row, and the two "not judged" facts left are written next to a judgement or to one of the rows above', () => {
			// the round's return statements (not `return:`, a key of a report row, nor the kit's '…-return' reason)
			const returnsAt = lines.flatMap((l, i) => (/(^|[);{]\s|\belse\s)return(;|\s)/.test(l) ? [i] : []));
			expect(returnsAt.map((i) => lines[i])).toEqual(['return;', 'return;', 'return;', 'return;', 'return;']);
			for (const i of returnsAt) expect(lines[i - 1]).toMatch(/^environmentRow\(`\$\{tag\}: [^`]*\(a\)\(b\)\(c\) not judged`, /);

			expect(facts).toHaveLength(8);
			const unjudged = facts.filter((l) => l.includes('not judged'));
			expect(unjudged).toHaveLength(2);
			// (a): no Return left marked text behind = the first Return ended the composition, so (b) is judged (the kit's test above)
			expect(unjudged[0]).toMatch(/^if \(v\.a === null\) fact\(`\$\{tag\} \(a\): not judged — /);
			// (c) / (d): (b) is false (its red row) or was not judged (the chain's environment / red row)
			expect(unjudged[1]).toMatch(/^\} else fact\(`\$\{tag\} \(\$\{r\.ascii \? 'c' : 'd'\}\): not judged — [^`]*\(\(b\) is \$\{v\.b === null \? 'not judged' : 'false'\}\)`\);$/);

			// everywhere else in the round, "not judged" is said by an environment row or a red row
			const others = lines.filter((l) => l.includes('not judged') && !/\bfact\(/.test(l));
			expect(others).toHaveLength(15);
			for (const l of others) expect(l).toMatch(/^(if \([^`]*\) |else )?environment(Row)?\(`\$\{tag\}: |^(if \(fieldLost\(before\)\) )?judge\(`\$\{tag\}: [^`]*`, false, /);
		});

		it('an it that sends nothing (needsReal) comes with an environment row: real input is blocked only by calibrate’s block and by environment()', () => {
			expect(code).toMatch(/function needsReal\(what: string\): boolean \{\s*\n\s*if \(!OPERATOR \|\| realInputBlocked\) \{\s*\n\s*skipped\(what, realInputBlocked \?\? 'no operator'\);/);
			const sets = codeLines(spec)
				.map((l) => l.trim())
				.filter((l) => /^(realInputBlocked|calibrationBlocked) = /.test(l));
			expect(sets).toEqual(['calibrationBlocked = item;', 'realInputBlocked = item;', 'realInputBlocked = reason;', 'realInputBlocked = calibrationBlocked;']);
			expect(code).toMatch(/calibrationBlocked = item;\s*\n\s*realInputBlocked = item;\s*\n\s*report\(REPORT, \{ gate: 'environment', side: VARIANT, of: GATE, item, reason: item, \.\.\.extra \}\);/);
			expect(code).toMatch(/if \(!OPERATOR\) \{\s*\n\s*block\('no operator: /);
			expect(code).toMatch(/if \(!needsReal\([^\n]*\)\) return;\s*\n\s*await returnRound\(r\);/);
		});
	});

	it('the kit is pure (no webdriver): the unit test can import it', () => {
		const kit = readFileSync(kitPath, 'utf8');
		expect(codeLines(kit).join('\n')).not.toMatch(/@wdio|browser\.|from ['"]node:/);
	});
});
