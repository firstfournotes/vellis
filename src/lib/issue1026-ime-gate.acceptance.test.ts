/**
 * Issue #1026(Issue #1001 の試用)の実機ゲートの道具のテスト — 本物の日本語の IME を実キーで動かし、Machines のシートの
 * Filter で変換中の文字を Escape で取り消してもシートが閉じないことを見るゲート
 * (`tests/e2e/specs/issue1026-ime-gate.e2e.ts`・判定は `tests/e2e/issue1026-ime-kit.ts`・運転手の段 `ime-sheet`)。
 *
 * 製品の受け入れ基準そのもの(isComposing false・keyCode 229 の Escape で閉じない)は
 * `src/components/agents/MachinesSheet.issue1026.wiring.test.ts` が縛る。このファイルが縛るのは、実機でしか回せない
 * ゲートが「確かめる力を持つ」こと(実機で回す前に機械で分かる分):
 *
 * 1. kit の判定の関数に作った入力を渡す: 由谷の手順(「テスト」→ Escape →「てすと」→ Escape)で、直した後は (a)(b) が真・
 *    直す前(2 回目の Escape でシートが閉じる)は (b) が偽。シートが早く閉じた・変換が終わらない・Dashboard が閉じた、の
 *    分け方。変換を終わらせた Escape の keydown の形(isComposing false・keyCode 229・compositionend の後)の読み方
 * 2. 仕様の走査(コメント行を除く): 段 `ime-sheet` のときだけ走る・確定(Return)を送らない・Escape を 1 回ずつ送る・
 *    入力ソースを戻す・報告の形(gate "issue1026"・req74-report.jsonl)
 *
 * 運転手の振る舞い(`VELLIS_GATE_REQ74_STAGE=ime-sheet` を単独で受け付け、issue1026 の仕様を走らせる。混ぜ書きは断る)は
 * `private-tests/req74-gate.issue1026-ime-sheet.acceptance.test.ts` が受け持つ。運転手は公開されないファイルなので、それを読む
 * テストは公開されない `private-tests/` に置く(Issue #826)。このファイルは公開される(`src/`)ので、読むのは公開されるファイル
 * (`tests/e2e/` の kit と仕様)だけにする。
 *
 * どれも道具(test-writer が書いた kit・仕様)のテストなので、最初から緑。ゲートそのものは実機で回す。
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
	compositionOpen,
	escapeStep,
	GATE,
	IME_ROMAJI,
	IME_ROUNDS,
	IME_SHEET_SPEC,
	IME_SHEET_STAGE,
	MAX_ESCAPES,
	moreEscapes,
	plainKeydown,
	roundVerdict,
	type EscapeStep,
	type PageInputEvent,
	type PageKeyEvent,
	type SheetState,
} from '../../tests/e2e/issue1026-ime-kit';

const repoRoot = resolve(__dirname, '../..');
const specPath = join(repoRoot, IME_SHEET_SPEC);
const kitPath = join(repoRoot, 'tests', 'e2e', 'issue1026-ime-kit.ts');

/** JS / TS のコメント行(`//`・`*`・`/*` で始まる行)と空行を除いた行。 */
const codeLines = (src: string) => src.split('\n').filter((l) => l.trim() !== '' && !/^\s*(\/\/|\*|\/\*)/.test(l));

// ───────────────────────── 作った入力(ページが見たもの)─────────────────────────

const FILTER_TARGET = 'input[data-testid=machines-filter]';
const keydown = (at: number, keyCode: number, isComposing: boolean, key = 'Escape'): PageKeyEvent => ({ type: 'keydown', key, code: key, keyCode, isComposing, at, target: FILTER_TARGET });
const keyup = (at: number, keyCode: number, key = 'Escape'): PageKeyEvent => ({ type: 'keyup', key, code: key, keyCode, isComposing: false, at, target: FILTER_TARGET });
const comp = (type: string, at: number, data: string | null): PageInputEvent => ({ type, at, data, target: FILTER_TARGET });
const shown = (filter: string | null, opts: { sheet?: boolean; dashboard?: boolean } = {}): SheetState => {
	const sheet = opts.sheet ?? true;
	return { sheet, dashboard: opts.dashboard ?? false, filter: sheet ? filter : null, focusInFilter: sheet };
};

interface Press {
	keys: PageKeyEvent[];
	inputs: PageInputEvent[];
	after: SheetState;
}
/**
 * 仕様の周回と同じ進め方で Escape を 1 回ずつ送る(`moreEscapes` が真の間だけ)。`typed` = 打鍵でページが見た composition の
 * イベント、`first` = 最初の Escape の前の窓、`presses` = Escape ごとにページが見たものと、その後の窓。
 */
function play(typed: PageInputEvent[], first: SheetState, presses: Press[]): { steps: EscapeStep[]; sent: number } {
	const all = [...typed];
	const steps: EscapeStep[] = [];
	let open = compositionOpen(all);
	let state = first;
	let sent = 0;
	for (const p of presses) {
		if (!moreEscapes(sent, open, state)) break;
		all.push(...p.inputs);
		const openAfter = compositionOpen(all);
		steps.push(escapeStep(sent + 1, open, openAfter, { keys: p.keys, inputs: p.inputs }, state, p.after));
		open = openAfter;
		state = p.after;
		sent++;
	}
	return { steps, sent };
}

/** ライブ変換のある Mac で "tesuto" を打った所(「テスト」が変換中)。 */
const TYPED_LIVE: PageInputEvent[] = [comp('compositionstart', 1_000, ''), comp('compositionupdate', 1_001, 'て'), comp('compositionupdate', 1_500, 'テスト')];
/** ライブ変換のない Mac で "tesuto" を打った所(「てすと」が変換中)。 */
const TYPED_KANA: PageInputEvent[] = [comp('compositionstart', 1_000, ''), comp('compositionupdate', 1_500, 'てすと')];
/** 1 回目の Escape: 変換中のまま「テスト」→「てすと」(keydown は isComposing true・keyCode 229)。 */
const backToKana = (after: SheetState): Press => ({ keys: [keydown(2_000, 229, true), keyup(2_080, 27)], inputs: [comp('compositionupdate', 2_001, 'てすと')], after });
/** 変換を終わらせる Escape: compositionend(字なし)の 6 ms 後に keydown(isComposing false・keyCode 229)。 */
const cancelling = (after: SheetState, at = 3_000): Press => ({ keys: [keydown(at + 6, 229, false), keyup(at + 90, 27)], inputs: [comp('compositionend', at, '')], after });

describe('Issue #1026 kit: 由谷の手順(「テスト」→ Escape →「てすと」→ Escape)の判定', () => {
	it('直した後(どちらの Escape でもシートが開いたまま): (a) 真・(b) 真。変換が終わったので、それ以上は送らない', () => {
		const { steps, sent } = play(TYPED_LIVE, shown('テスト'), [backToKana(shown('てすと')), cancelling(shown('')), cancelling(shown('', { sheet: false }), 4_000)]);
		expect(sent, '3 回目は変換が終わっているので、変換の中へは送らない').toBe(2);
		const v = roundVerdict(steps);
		expect(v.holding.map((s) => s.n)).toEqual([1]);
		expect(v.a).toBe(true);
		expect(v.ending?.n).toBe(2);
		expect(v.b).toBe(true);
		expect(v.ending_not_seen).toBeNull();
		expect(v.filter_values).toEqual(['テスト', 'てすと', '']);
		expect(v.a_dashboard).toBeNull();
		expect(v.b_dashboard).toBeNull();
	});

	it('直す前(2 回目の Escape でシートが閉じる= Issue の不具合): (a) は真のまま、(b) が偽', () => {
		const { steps } = play(TYPED_LIVE, shown('テスト'), [backToKana(shown('てすと')), cancelling(shown(null, { sheet: false }))]);
		const v = roundVerdict(steps);
		expect(v.a).toBe(true);
		expect(v.ending?.n).toBe(2);
		expect(v.b, '変換を終わらせた Escape の後にシートが無い').toBe(false);
		expect(v.filter_values).toEqual(['テスト', 'てすと', null]);
	});

	it('変換を終わらせた Escape の keydown の形: isComposing false・keyCode 229・compositionend の 6 ms 後 = 単体テストの形', () => {
		const { steps } = play(TYPED_LIVE, shown('テスト'), [backToKana(shown('てすと')), cancelling(shown(''))]);
		const shape = roundVerdict(steps).shape;
		expect(shape).toEqual({ keydown_seen: true, key: 'Escape', keyCode: 229, isComposing: false, after_compositionend_ms: 6, compositionend_data: '', is_the_unit_test_shape: true });
		// 1 回目の Escape(変換中のまま)の keydown は isComposing true・keyCode 229。compositionend が無いので差は null
		expect(steps[0]!.keydowns).toEqual([{ key: 'Escape', keyCode: 229, isComposing: true, after_compositionend_ms: null }]);
		expect(steps[0]!.composition).toEqual([{ type: 'compositionupdate', data: 'てすと' }]);
		expect(steps[0]!.keyups).toEqual([{ key: 'Escape', keyCode: 27, isComposing: false }]);
	});

	it('ライブ変換のない Mac(最初の Escape が変換を終わらせる): (a) は判定なし(null)、(b) は判定する', () => {
		const kept = roundVerdict(play(TYPED_KANA, shown('てすと'), [cancelling(shown(''))]).steps);
		expect(kept.holding).toEqual([]);
		expect(kept.a).toBeNull();
		expect(kept.b).toBe(true);
		const closed = roundVerdict(play(TYPED_KANA, shown('てすと'), [cancelling(shown(null, { sheet: false }))]).steps);
		expect(closed.a).toBeNull();
		expect(closed.b).toBe(false);
	});
});

describe('Issue #1026 kit: 判定しない場合の分け方と、Escape を送り続けない決まり', () => {
	it('変換中のままの Escape でシートが閉じた: (a) 偽・(b) は判定なし(理由=前の Escape で閉じた)。次の Escape は送らない', () => {
		const { steps, sent } = play(TYPED_LIVE, shown('テスト'), [backToKana(shown(null, { sheet: false })), cancelling(shown(null, { sheet: false }))]);
		expect(sent, 'シートが無いので 2 回目は送らない(後ろの画面に届くため)').toBe(1);
		const v = roundVerdict(steps);
		expect(v.a).toBe(false);
		expect(v.ending).toBeNull();
		expect(v.b).toBeNull();
		expect(v.ending_not_seen).toBe('the-sheet-closed-at-an-earlier-escape');
		expect(v.shape).toBeNull();
	});

	it(`変換が ${MAX_ESCAPES} 回の Escape でも終わらない: (a) は真(開いたまま)、(b) は判定なし(理由=変換が終わらない=環境)。${MAX_ESCAPES} 回で止める`, () => {
		const presses = Array.from({ length: MAX_ESCAPES + 3 }, () => backToKana(shown('てすと')));
		const { steps, sent } = play(TYPED_LIVE, shown('テスト'), presses);
		expect(sent).toBe(MAX_ESCAPES);
		const v = roundVerdict(steps);
		expect(v.holding).toHaveLength(MAX_ESCAPES);
		expect(v.a).toBe(true);
		expect(v.b).toBeNull();
		expect(v.ending_not_seen).toBe('the-composition-never-ended');
	});

	it('Escape を 1 回も送っていない: どちらも判定なし(理由=送っていない)', () => {
		const v = roundVerdict([]);
		expect(v.a).toBeNull();
		expect(v.b).toBeNull();
		expect(v.ending_not_seen).toBe('no-escape-sent');
		expect(v.filter_values).toEqual([]);
	});

	it('moreEscapes: 変換が開いていて・シートがあって・上限の前のときだけ真', () => {
		expect(moreEscapes(0, true, shown('テスト'))).toBe(true);
		expect(moreEscapes(MAX_ESCAPES - 1, true, shown('テスト'))).toBe(true);
		expect(moreEscapes(MAX_ESCAPES, true, shown('テスト'))).toBe(false);
		expect(moreEscapes(0, false, shown(''))).toBe(false);
		expect(moreEscapes(0, true, shown(null, { sheet: false }))).toBe(false);
		// 候補の窓 → ライブ変換 → かな → 取り消し、の 3 回は入る
		expect(MAX_ESCAPES).toBeGreaterThanOrEqual(3);
	});

	it('Space の後(候補を閉じる → かなに戻す → 取り消す)の 3 回: 開いたままの 2 回が (a)、3 回目が (b)', () => {
		const closeCandidates: Press = { keys: [keydown(1_900, 229, true)], inputs: [comp('compositionupdate', 1_901, 'テスト')], after: shown('テスト') };
		const { steps, sent } = play(TYPED_LIVE, shown('テスト'), [closeCandidates, backToKana(shown('てすと')), cancelling(shown(''))]);
		expect(sent).toBe(3);
		const v = roundVerdict(steps);
		expect(v.holding.map((s) => s.n)).toEqual([1, 2]);
		expect(v.a).toBe(true);
		expect(v.ending?.n).toBe(3);
		expect(v.b).toBe(true);
	});

	it('変換が開いているかは最後の composition のイベントで決める(WebKit が 1 つの変換の中で compositionstart をもう一度送っても開いたまま)', () => {
		const restart: Press = { keys: [keydown(2_000, 229, true)], inputs: [comp('compositionend', 2_001, ''), comp('compositionstart', 2_002, ''), comp('compositionupdate', 2_003, 'てすと')], after: shown('てすと') };
		const { steps } = play(TYPED_LIVE, shown('テスト'), [restart, cancelling(shown(''))]);
		expect(steps[0]!.open_after, 'compositionend の後に start と update が続いた=まだ開いている').toBe(true);
		const v = roundVerdict(steps);
		expect(v.holding.map((s) => s.n)).toEqual([1]);
		expect(v.ending?.n).toBe(2);
	});
});

describe('Issue #1026 kit: Dashboard の上のシート・keydown の形の読み方', () => {
	it('Dashboard が後ろにあるとき: Escape の後に Dashboard が無ければ偽、無いときは判定なし(null)', () => {
		const dash = { dashboard: true };
		const kept = roundVerdict(play(TYPED_LIVE, shown('テスト', dash), [backToKana(shown('てすと', dash)), cancelling(shown('', dash))]).steps);
		expect(kept.a_dashboard).toBe(true);
		expect(kept.b_dashboard).toBe(true);
		const lostAtEnd = roundVerdict(play(TYPED_LIVE, shown('テスト', dash), [backToKana(shown('てすと', dash)), cancelling(shown('', { dashboard: false }))]).steps);
		expect(lostAtEnd.a_dashboard).toBe(true);
		expect(lostAtEnd.b, 'シートは開いたまま').toBe(true);
		expect(lostAtEnd.b_dashboard, 'Dashboard が閉じた').toBe(false);
		const lostEarly = roundVerdict(play(TYPED_LIVE, shown('テスト', dash), [backToKana(shown('てすと', { dashboard: false })), cancelling(shown(''))]).steps);
		expect(lostEarly.a_dashboard).toBe(false);
		expect(lostEarly.b_dashboard, '2 回目の前にはもう無い').toBeNull();
	});

	it('単体テストの形ではない keydown を見分ける(keyCode 27・isComposing true・compositionend の前・keydown なし)', () => {
		const ending = (keys: PageKeyEvent[]): Press => ({ keys, inputs: [comp('compositionend', 3_000, '')], after: shown('') });
		const shapeOf = (keys: PageKeyEvent[]) => roundVerdict(play(TYPED_KANA, shown('てすと'), [ending(keys)]).steps).shape!;
		expect(shapeOf([keydown(3_006, 229, false)]).is_the_unit_test_shape).toBe(true);
		const plain27 = shapeOf([keydown(3_006, 27, false)]);
		expect(plain27.is_the_unit_test_shape, 'compositionend の直後の keyCode 27(単体テストが縛らない形)').toBe(false);
		expect(plain27.keyCode).toBe(27);
		expect(shapeOf([keydown(3_006, 229, true)]).is_the_unit_test_shape).toBe(false);
		const before = shapeOf([keydown(2_994, 229, false)]);
		expect(before.after_compositionend_ms).toBe(-6);
		expect(before.is_the_unit_test_shape, 'keydown が compositionend より前').toBe(false);
		const none = shapeOf([]);
		expect(none.keydown_seen).toBe(false);
		expect(none.keyCode).toBeNull();
		expect(none.is_the_unit_test_shape).toBe(false);
	});

	it('escapeStep: Escape でない鍵と composition でないイベント(beforeinput)は数えない。時間の差は 0.1 ms に丸める', () => {
		const step = escapeStep(
			1,
			true,
			false,
			{
				keys: [keydown(3_000.5, 65, false, 'a'), keydown(3_006.26, 229, false), keyup(3_090, 27)],
				inputs: [comp('deleteCompositionText', 2_999, null), comp('compositionend', 3_000, ''), comp('insertFromComposition', 3_000.1, '')],
			},
			shown('てすと'),
			shown(''),
		);
		expect(step.keydowns).toEqual([{ key: 'Escape', keyCode: 229, isComposing: false, after_compositionend_ms: 6.3 }]);
		expect(step.keyups).toHaveLength(1);
		expect(step.composition).toEqual([{ type: 'compositionend', data: '' }]);
		expect(step.ends).toEqual(['']);
	});

	it('plainKeydown: 最初の Escape の keydown(無ければ null)', () => {
		expect(plainKeydown([keyup(1, 27), keydown(2, 65, false, 'a'), keydown(3, 27, false), keydown(4, 229, false)])).toEqual({ key: 'Escape', keyCode: 27, isComposing: false });
		expect(plainKeydown([keyup(1, 27)])).toBeNull();
	});
});

// ───────────────────────── 仕様(issue1026-ime-gate.e2e.ts)と kit ─────────────────────────

describe('Issue #1026: the spec drives the real IME in the Machines sheet’s Filter and reports under the gate "issue1026"', () => {
	const spec = existsSync(specPath) ? readFileSync(specPath, 'utf8') : '';
	const code = codeLines(spec).join('\n');

	it('the names: the gate, the stage (alone, not `ime`), the spec, what is typed, the two rounds (with and without the Space)', () => {
		expect(GATE).toBe('issue1026');
		expect(IME_SHEET_STAGE).toBe('ime-sheet');
		expect(IME_SHEET_SPEC).toBe('tests/e2e/specs/issue1026-ime-gate.e2e.ts');
		expect(IME_ROMAJI).toBe('tesuto');
		expect(IME_ROUNDS.map((r) => r.convert).sort()).toEqual([false, true]);
		expect(new Set(IME_ROUNDS.map((r) => r.id)).size).toBe(IME_ROUNDS.length);
	});

	it('the spec exists, imports nothing from another spec, and runs one it per round only under the driver’s stage on the device', () => {
		expect(spec, `${specPath} exists`).not.toBe('');
		expect(code).toMatch(/from\s+['"]\.\.\/issue1026-ime-kit['"]/);
		expect(code).not.toMatch(/from\s+['"]\.\/[^'"]*\.e2e['"]/);
		expect(code).toMatch(/if\s*\(\s*!DEVICE\s*\|\|\s*!STAGE_ON\s*\)\s*this\.skip\(\)/);
		expect(code).toMatch(/const STAGE_ON = [^\n]*\.some\(\(p\)\s*=>\s*p\.trim\(\)\s*===\s*IME_SHEET_STAGE\)/);
		expect(code).toMatch(/for\s*\(\s*const\s+r\s+of\s+IME_ROUNDS\s*\)\s*\{\s*\n\s*it\(/);
	});

	it('it reports to req74-report.jsonl under the gate "issue1026" and hands steps over through req74-op/req-<n>.json', () => {
		expect(code).toMatch(/const REPORT = 'req74-report\.jsonl'/);
		expect(code).toMatch(/path\.join\(SHOTS_DIR, 'req74-op'\)/);
		expect(code).toMatch(/report\(REPORT, \{ gate: GATE, side: VARIANT, item, pass/);
	});

	it('the sheet is opened by File ▸ SSH Machines…’s event and the Filter focused by a real click', () => {
		expect(code).toMatch(/const MENU_SSH_MACHINES_EVENT = 'menu_ssh_machines'/);
		expect(code).toMatch(/await emitMenu\(MENU_SSH_MACHINES_EVENT\)/);
		expect(code).toMatch(/const FILTER = `\$\{SHEET\} \[data-testid="machines-filter"\]`/);
		expect(code).toMatch(/const rect = await rectOf\(FILTER\);/);
		expect(code).toMatch(/await realClick\(Math\.round\(rect\.x \+ rect\.width \/ 2\), Math\.round\(rect\.y \+ rect\.height \/ 2\)\)/);
		expect(code).toMatch(/operator\('click', \{ x: s\.x, y: s\.y, route \}/);
	});

	it('the typing is never confirmed (no Return) and leaves the Japanese source on; the Escapes go out one at a time on the HID route (ime-keys)', () => {
		expect(code).toMatch(/imeType\(\{ romaji: IME_ROMAJI, convert: r\.convert, confirm: false, restore: false \}\)/);
		expect(code, 'no confirm anywhere').not.toMatch(/confirm:\s*true/);
		expect(code).toMatch(/operator\('ime-type', args/);
		expect(code).toMatch(/KEY = \{[^}]*\bescape: 53\b/);
		expect(code).toMatch(/const ESC = `k:\$\{KEY\.escape\}`/);
		expect(code).toMatch(/operator\('ime-keys', \{ items \}/);
		expect(code).toMatch(/for \(let n = 1; moreEscapes\(n - 1, open, state\); n\+\+\) \{\s*\n\s*const mark = await pageMark\(\);\s*\n\s*await imeKeys\(\[ESC\]\);/);
		// in the round only single Escapes: the Esc ×2 is the tidy-up's (settleIme)
		const round = code.slice(code.indexOf('async function imeRound'), code.indexOf("describe('Issue #1026"));
		expect(round).not.toMatch(/ESC_TWICE/);
		expect(round.match(/imeKeys\(\[ESC\]/g)?.length, 'the Escapes into the composition, and the one with no marked text').toBe(2);
	});

	it('the judgements come from the kit (roundVerdict), and the round always ends by settling the IME and tidying the sheet', () => {
		expect(code).toMatch(/const v = roundVerdict\(steps\);/);
		expect(code).toMatch(/judge\(`\$\{tag\} \(a\): [^`]*`, v\.a,/);
		expect(code).toMatch(/judge\(`\$\{tag\} \(b\): [^`]*\(#1026\)`, v\.b,/);
		expect(code).toMatch(/if \(v\.b === true\) \{/);
		expect(code).toMatch(/judge\(`\$\{tag\} \(c\): [^`]*`, closed,/);
		expect(code).toMatch(/\} finally \{\s*\n\s*await settleIme\(pm, tag\);\s*\n\s*await tidySheet\(`\$\{tag\}: after the round`\);\s*\n\s*\}/);
	});

	it('the user’s input source goes back by the TIS switch alone after every round and in after(); the registered machines are judged untouched', () => {
		expect(code).toMatch(/a = await operator\('inputsource', \{ op, refocus: false \}\);/);
		const calls = code.match(/inputSource\('restore'[^\n]*/g) ?? [];
		expect(calls.length).toBe(2);
		for (const c of calls) expect(c).toMatch(/^inputSource\('restore', (where|'after\(\)')\)\.catch\(\(\) => null\);$/);
		expect(code).toMatch(/const SET_HOSTS_COMMAND = 'agents_set_remote_hosts'/);
		expect(code).toMatch(/await setIpcCapture\(\[SET_HOSTS_COMMAND\]\)/);
		expect(code).toMatch(/calls\.length === 0/);
	});

	it('the kit is pure (no webdriver): the unit test can import it', () => {
		const kit = readFileSync(kitPath, 'utf8');
		expect(codeLines(kit).join('\n')).not.toMatch(/@wdio|browser\.|from ['"]node:/);
	});
});
