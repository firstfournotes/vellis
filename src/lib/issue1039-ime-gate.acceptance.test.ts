/**
 * Issue #1039 の実機ゲートの道具のテスト — 本物の日本語の IME で Machines のシートの Filter に変換中の文字を置き、それを取り消す
 * Escape を本物の鍵で長押しして(キーリピートの印の付いた keyDown)、シートが閉じないことを見るゲート
 * (`tests/e2e/specs/issue1039-ime-gate.e2e.ts`・判定は `tests/e2e/issue1039-ime-kit.ts`・運転手の段 `ime-sheet-escape-hold`)。
 *
 * 製品の受け入れ基準そのもの(キーリピートの Escape では閉じない)は `src/components/agents/MachinesSheet.issue1039.wiring.test.ts`
 * が縛る。このファイルが縛るのは、実機でしか回せないゲートが「確かめる力を持つ」こと(実機で回す前に機械で分かる分):
 *
 * 1. kit の判定の関数に作った入力を渡す: 直した後(取り消しの keydown〔229〕の後にリピートの Escape〔27・repeat true〕が届き、
 *    シートが残る)は (b) が真・直す前(同じ鍵でシートが消える)は (b) が偽。再現しなかった形(ページに repeat true が届かない・
 *    IME がすべて取った・印の無い普通の Escape が混じった・変換が終わらない)は (b) を判定せず、理由を返す(仕様が環境の行にする)
 * 2. 入力中の文字が無いときの長押し (c): 最初の keydown が普通の Escape(27・repeat false)ならシートが消えたかで判定。そうでなければ
 *    判定しない
 * 3. 仕様の走査(コメント行を除く): 段 `ime-sheet-escape-hold` のときだけ走る・長押しは運転手の操作 `key` に kit の `HOLD`
 *    (HID・前面を直さない・autorepeat)を渡す・ページのフックが `repeat` を記録する・判定しない (b)(c) は必ず環境の行になる・
 *    報告の形(gate "issue1039"・req74-report.jsonl)
 *
 * 運転手の振る舞い(段を単独で受け付け、issue1039 の仕様を走らせる。操作 `key` が autorepeat を realinput に渡す)と realinput の
 * `autorepeat=` は `private-tests/req74-gate.issue1039-ime-sheet-escape-hold.acceptance.test.ts` が受け持つ(公開されないファイルを
 * 読むため。Issue #826)。
 *
 * どれも道具(test-writer が書いた kit・仕様)のテストなので、最初から緑。ゲートそのものは実機で回す。
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { IME_SHEET_STAGE } from '../../tests/e2e/issue1026-ime-kit';
import { IME_SHEET_ENTER_STAGE } from '../../tests/e2e/issue1033-ime-kit';
import {
	ESCAPE_KEYCODE,
	GATE,
	HOLD,
	holdVerdict,
	IME_SHEET_ESCAPE_HOLD_SPEC,
	IME_SHEET_ESCAPE_HOLD_STAGE,
	plainHoldVerdict,
	type HoldKeyEvent,
	type PageInputEvent,
	type SheetState,
} from '../../tests/e2e/issue1039-ime-kit';

const repoRoot = resolve(__dirname, '../..');
const specPath = join(repoRoot, IME_SHEET_ESCAPE_HOLD_SPEC);

/** JS / TS のコメント行(`//`・`*`・`/*` で始まる行)と空行を除いた行。 */
const codeLines = (src: string) => src.split('\n').filter((l) => l.trim() !== '' && !/^\s*(\/\/|\*|\/\*)/.test(l));

// ───────────────────────── 作った入力(ページが見たもの)─────────────────────────

const FILTER_TARGET = 'input[data-testid=machines-filter]';
const down = (at: number, keyCode: number, isComposing: boolean, repeat: boolean): HoldKeyEvent => ({ type: 'keydown', key: 'Escape', code: 'Escape', keyCode, isComposing, repeat, at, target: FILTER_TARGET });
const up = (at: number): HoldKeyEvent => ({ type: 'keyup', key: 'Escape', code: 'Escape', keyCode: 27, isComposing: false, repeat: false, at, target: FILTER_TARGET });
const end = (at: number): PageInputEvent => ({ type: 'compositionend', at, data: '', target: FILTER_TARGET });
const update = (at: number, data: string): PageInputEvent => ({ type: 'compositionupdate', at, data, target: FILTER_TARGET });
const sheet = (open: boolean, filter: string | null = open ? '' : null): SheetState => ({ sheet: open, dashboard: false, filter, focusInFilter: open });
const MARKED = sheet(true, 'てすと');

/** 取り消しの keydown(229・repeat false。compositionend の 6 ms 後)と、リピートの Escape(27・repeat true)を n 回、keyup。 */
const issueHold = (n: number) => ({
	keys: [down(1_006, 229, false, false), ...Array.from({ length: n }, (_, i) => down(1_500 + i * 90, 27, false, true)), up(1_500 + n * 90)],
	inputs: [end(1_000)],
});

describe('Issue #1039 kit: 取り消しの Escape の長押しの判定 (b)', () => {
	it('直した後: 取り消しの keydown(229)→ リピートの Escape(27・repeat true)×3 → keyup の後もシートが残る → (b) は真・単体テストの形', () => {
		const v = holdVerdict(issueHold(3), true, false, MARKED, sheet(true));
		expect(v.not_judged).toBeNull();
		expect(v.b).toBe(true);
		expect(v.composition_ended).toBe(true);
		expect(v.repeat_seen).toBe(true);
		expect(v.plain_repeats).toBe(3);
		expect(v.is_the_unit_test_shape).toBe(true);
		expect(v.keyups).toBe(1);
		expect(v.keydowns[0]).toEqual({ keyCode: 229, isComposing: false, repeat: false, ime: true, after_compositionend_ms: 6 });
		expect(v.keydowns[1]).toMatchObject({ keyCode: 27, isComposing: false, repeat: true, ime: false });
	});

	it('直す前: 同じ鍵でシートが消える → (b) は偽(赤)', () => {
		const v = holdVerdict(issueHold(3), true, false, MARKED, sheet(false));
		expect(v.not_judged).toBeNull();
		expect(v.b).toBe(false);
	});

	it('ライブ変換(1 回目は「テスト」→「てすと」で変換が続き、1 回目のリピートが取り消す): IME の取ったリピート(229・repeat true)の後に普通のリピートが続けば判定する', () => {
		const seen = {
			keys: [down(1_000, 229, true, false), down(1_500, 229, true, true), down(1_590, 27, false, true), down(1_680, 27, false, true), up(1_700)],
			inputs: [update(1_001, 'てすと'), end(1_501)],
		};
		const v = holdVerdict(seen, true, false, sheet(true, 'テスト'), sheet(true));
		expect(v.b).toBe(true);
		expect(v.plain_repeats).toBe(2);
		expect(v.is_the_unit_test_shape).toBe(true);
	});

	it('ページに repeat true の keydown が届かない(道具のリピートの印が WebKit に届かない)→ 判定しない(環境)。シートが消えていても赤にしない', () => {
		const seen = { keys: [down(1_006, 229, false, false), up(1_600)], inputs: [end(1_000)] };
		for (const after of [sheet(true), sheet(false)]) {
			const v = holdVerdict(seen, true, false, MARKED, after);
			expect(v.b).toBeNull();
			expect(v.not_judged).toBe('no-repeat-keydown-reached-the-page');
		}
	});

	it('印の無い普通の Escape(27・repeat false)が混じった(リピートが新しい keydown として届いた)→ 判定しない(普通の Escape で閉じるのは仕様)', () => {
		const seen = { keys: [down(1_006, 229, false, false), down(1_500, 27, false, false), down(1_590, 27, false, true), up(1_700)], inputs: [end(1_000)] };
		const v = holdVerdict(seen, true, false, MARKED, sheet(false));
		expect(v.b).toBeNull();
		expect(v.not_judged).toBe('a-plain-escape-without-the-repeat-mark');
	});

	it('リピートがすべて IME の鍵(229)で、普通のリピートの Escape がページに届かない → 判定しない', () => {
		const seen = { keys: [down(1_000, 229, true, false), down(1_500, 229, false, true), up(1_600)], inputs: [end(1_501)] };
		const v = holdVerdict(seen, true, false, MARKED, sheet(true));
		expect(v.b).toBeNull();
		expect(v.not_judged).toBe('no-plain-repeat-escape-reached-the-page');
	});

	it('長押しの後も変換が終わらない(IME がすべて取った)→ 判定しない', () => {
		const seen = { keys: [down(1_000, 229, true, false), down(1_500, 229, true, true), up(1_600)], inputs: [update(1_001, 'てすと')] };
		const v = holdVerdict(seen, true, true, MARKED, sheet(true));
		expect(v.b).toBeNull();
		expect(v.not_judged).toBe('the-composition-never-ended');
	});

	it('ページが Escape の keydown を 1 つも見ない・長押しの前にシートか変換が無い → 判定しない', () => {
		expect(holdVerdict({ keys: [], inputs: [] }, true, true, MARKED, sheet(true)).not_judged).toBe('no-escape-keydown-reached-the-page');
		expect(holdVerdict(issueHold(2), true, false, sheet(false), sheet(false)).not_judged).toBe('the-sheet-was-not-open-before-the-hold');
		expect(holdVerdict(issueHold(2), false, false, sheet(true), sheet(true)).not_judged).toBe('the-sheet-was-not-open-before-the-hold');
	});
});

describe('Issue #1039 kit: 入力中の文字が無いときの長押し (c)', () => {
	const plainHold = { keys: [down(5_000, 27, false, false), down(5_500, 27, false, true), down(5_590, 27, false, true), up(5_700)], inputs: [] };

	it('最初の keydown が普通の Escape(27・repeat false)で、シートが消えた → (c) は真。残った → 偽', () => {
		expect(plainHoldVerdict(plainHold, false, sheet(true), sheet(false))).toMatchObject({ c: true, not_judged: null, keyups: 1 });
		expect(plainHoldVerdict(plainHold, false, sheet(true), sheet(true))).toMatchObject({ c: false, not_judged: null });
	});

	it('判定しない形: シートが無い・変換が開いている・keydown が無い・最初の keydown が IME の鍵かリピート', () => {
		expect(plainHoldVerdict(plainHold, false, sheet(false), sheet(false)).not_judged).toBe('the-sheet-was-not-open-before-the-hold');
		expect(plainHoldVerdict(plainHold, true, sheet(true), sheet(false)).not_judged).toBe('marked-text-was-open');
		expect(plainHoldVerdict({ keys: [], inputs: [] }, false, sheet(true), sheet(true)).not_judged).toBe('no-escape-keydown-reached-the-page');
		expect(plainHoldVerdict({ keys: [down(5_000, 229, false, false)], inputs: [] }, false, sheet(true), sheet(true)).not_judged).toBe('the-first-keydown-was-not-a-plain-escape');
		expect(plainHoldVerdict({ keys: [down(5_000, 27, false, true)], inputs: [] }, false, sheet(true), sheet(false)).not_judged).toBe('the-first-keydown-was-not-a-plain-escape');
	});
});

// ───────────────────────── 仕様の走査 ─────────────────────────

describe('Issue #1039: the spec holds the real Escape in the Machines sheet’s Filter and reports under the gate "issue1039"', () => {
	const spec = existsSync(specPath) ? readFileSync(specPath, 'utf8') : '';
	const code = codeLines(spec).join('\n');
	const round = code.slice(code.indexOf('async function imeRound'), code.indexOf("describe('Issue #1039"));
	const hold = round.slice(round.indexOf('const v = holdVerdict('), round.indexOf('if (v.b === true) {'));
	const plain = round.slice(round.indexOf('if (v.b === true) {'), round.indexOf('} finally {'));

	it('the names: the gate, the stage (alone; not the stages of #1026 / #1033), the spec, the held key', () => {
		expect(GATE).toBe('issue1039');
		expect(IME_SHEET_ESCAPE_HOLD_STAGE).toBe('ime-sheet-escape-hold');
		expect([IME_SHEET_STAGE, IME_SHEET_ENTER_STAGE]).not.toContain(IME_SHEET_ESCAPE_HOLD_STAGE);
		expect(IME_SHEET_ESCAPE_HOLD_SPEC).toBe('tests/e2e/specs/issue1039-ime-gate.e2e.ts');
		expect(ESCAPE_KEYCODE).toBe(53);
		expect(HOLD).toMatchObject({ keycode: 53, route: 'hid', no_repair: true });
		expect(HOLD.autorepeat).toBeGreaterThanOrEqual(3);
		expect(HOLD.autorepeat).toBeLessThanOrEqual(30);
		expect(HOLD.hold_ms).toBeGreaterThan(0);
		expect(HOLD.every_ms).toBeGreaterThanOrEqual(10);
	});

	it('the spec exists, imports nothing from another spec, and runs one it per round only under the driver’s stage on the device', () => {
		expect(spec, `${specPath} exists`).not.toBe('');
		expect(code).toMatch(/from\s+['"]\.\.\/issue1039-ime-kit['"]/);
		expect(code).not.toMatch(/from\s+['"]\.\/[^'"]*\.e2e['"]/);
		expect(code).toMatch(/if\s*\(\s*!DEVICE\s*\|\|\s*!STAGE_ON\s*\)\s*this\.skip\(\)/);
		expect(code).toMatch(/const STAGE_ON = [^\n]*\.some\(\(p\)\s*=>\s*p\.trim\(\)\s*===\s*IME_SHEET_ESCAPE_HOLD_STAGE\)/);
		expect(code).toMatch(/for\s*\(\s*const\s+r\s+of\s+IME_ROUNDS\s*\)\s*\{\s*\n\s*it\(/);
		expect(round.length, 'the round and the describe are both in the spec').toBeGreaterThan(0);
	});

	it('it reports to req74-report.jsonl under the gate "issue1039" and hands steps over through req74-op/req-<n>.json', () => {
		expect(code).toMatch(/const REPORT = 'req74-report\.jsonl'/);
		expect(code).toMatch(/path\.join\(SHOTS_DIR, 'req74-op'\)/);
		expect(code).toMatch(/report\(REPORT, \{ gate: GATE, side: VARIANT, item, pass/);
	});

	it('the page hooks record the key repeat mark (KeyboardEvent.repeat) of every keydown / keyup, and the report shows it', () => {
		expect(code).toMatch(/g\.keys\.push\(\{ type, key: e\.key, code: e\.code, keyCode: e\.keyCode, isComposing: e\.isComposing, repeat: e\.repeat,/);
		expect(code).toMatch(/keys: seen\.keys\.map\(\(k\) => \(\{ type: k\.type, key: k\.key, keyCode: k\.keyCode, isComposing: k\.isComposing, repeat: k\.repeat,/);
	});

	it('the sheet is opened by File ▸ SSH Machines…’s event, the Filter focused by a real click, "tesuto" typed and left unconfirmed', () => {
		expect(code).toMatch(/await emitMenu\(MENU_SSH_MACHINES_EVENT\)/);
		expect(round).toMatch(/const rect = await rectOf\(FILTER\);/);
		expect(round).toMatch(/if \(!focused\.focusInFilter\) environment\(/);
		expect(round).toMatch(/imeType\(\{ romaji: IME_ROMAJI, convert: r\.convert, confirm: false, restore: false \}\)/);
		expect(code, 'no confirm by the driver anywhere').not.toMatch(/confirm:\s*true/);
	});

	it('the held Escape goes through the driver’s step `key` with the kit’s HOLD (HID, the front never repaired, autorepeat) — twice in the round: with marked text and without', () => {
		expect(code).toMatch(/async function heldEscape\(what: string\)[\s\S]*?operator\('key', \{ \.\.\.HOLD \}/);
		expect(round.match(/await heldEscape\(/g)?.length).toBe(2);
		// in the round no other key: the Esc ×2 is the tidy-up's (settleIme)
		expect(round).not.toMatch(/imeKeys\(|operator\('ime-keys'|ESC_TWICE/);
		// not sent = an environment row that ends the it
		expect(code).toMatch(/if \(a && a\.sent !== true\) environment\(/);
		expect(code).toMatch(/if \(a && a\.front === false\) environment\(/);
		expect(code).toMatch(/if \(a && a\.idle_short === true\) environment\(/);
	});

	it('(b) is judged by the kit from what the page saw during the hold; not judged = an environment row and the round ends (never a fact row alone)', () => {
		expect(round).toMatch(/const mark = await pageMark\(\);\s*\n\s*const answer = await heldEscape\([^\n]*\);\s*\n\s*const seen = await pageSince\(mark\);/);
		expect(round).toMatch(/const v = holdVerdict\(seen, true, openAfter, state, after\);/);
		expect(round).toMatch(/fact\(`\$\{tag\}: the keydowns the page saw during the held Escape`, \{[\s\S]*?is_the_unit_test_shape: v\.is_the_unit_test_shape,/);
		expect(hold).toMatch(/if \(v\.b === null\) \{\s*\n\s*environmentRow\([^\n]*\);\s*\n\s*return;\s*\n\s*\}/);
		expect(hold).toMatch(/judge\(`\$\{tag\} \(b\): [^`]*\(#1039\)`, v\.b,/);
	});

	it('(c) only after (b) is true, judged by the kit; not judged = an environment row', () => {
		expect(plain).toMatch(/const c = plainHoldVerdict\(seen2, openBefore, before, after2\);/);
		expect(plain).toMatch(/if \(c\.c === null\) environmentRow\(/);
		expect(plain).toMatch(/judge\(`\$\{tag\} \(c\): [^`]*`, c\.c,/);
	});

	it('the registered machines are not touched: the save command is captured and judged absent', () => {
		expect(code).toMatch(/const SET_HOSTS_COMMAND = 'agents_set_remote_hosts'/);
		expect(code).toMatch(/await setIpcCapture\(\[SET_HOSTS_COMMAND\]\)/);
		expect(code).toMatch(/judge\(`no \$\{SET_HOSTS_COMMAND\} was invoked during the run/);
	});

	it('every round ends with the tidy-up (the IME settled, the input source back, the sheet closed) in a finally', () => {
		expect(round).toMatch(/\} finally \{\s*\n\s*await settleIme\(pm, tag\);\s*\n\s*await tidySheet\(`\$\{tag\}: after the round`\);/);
	});
});
