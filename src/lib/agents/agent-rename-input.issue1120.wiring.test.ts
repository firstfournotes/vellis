/**
 * Issue #1120 の受け入れテスト — Rename Session… の名前の欄(`AgentRowRenameInput`。Agents のパネルと Agents の窓が共有する)は、
 * 欄の初めの値と改名のエラー文を表示にだけ sanitize し、操作の対象は生の名前のまま送る。
 *
 * `$state` を使う `.svelte.ts` なので component プロジェクトで動かす。部品は描かず、`start(row)` → `value` → `submit()` を直に呼ぶ
 * (部品の側= AgentSessionsPanel.issue1120・agents/AgentsWindowView.issue1120 の wiring テスト)。
 *
 * ## 振る舞い(決まりは #1048・#1049・#1080 と同じ)
 * 1. `start(row)` のあとの `value` = `sanitizeUntrustedText`(`$lib/untrusted-text`)を通した tmux のセッション名。通すと空なら空の欄
 *    (欄は開く)。名前の改行・タブは落とす(空白にしない)
 * 2. 何も変えずに submit → `tmux_rename_session` の `session` も `name` も生の元の名前。書き換えたら(`onInput`)書いた値をそのまま送る
 *    (空も、見えない文字を含む値も)。`session` と `heldLines` の remember・forget は常に生の名前
 * 3. `error`(Rust の Err の文字列、または Error の message)= 改行・タブ(`\r` `\n` `\t`)の並びを空白 1 つにしてから
 *    `sanitizeUntrustedText` に通したもの(#1080 の `sanitizeUntrustedMessage` と同じ。先に通すと前後の語がくっつく)
 * 4. 普通の名前・ZWJ の絵文字・普通のエラー文は今までと同じ
 *
 * ## 固定しないこと
 * - `renaming` の形・「書き換えたか」の持ち方。実装は `start(row)` と `onInput` から見える振る舞いだけを満たせばよい
 * - 一度書き換えてから初めの見た目に戻して Enter したときに送る名前(受け入れ基準から決まらない。#1080 と同じ)
 *
 * ## 赤の源(実装の前)
 * 今の `start` は生の名前を `value` に、`submit` は生の文を `error` に入れるので、値の不一致で赤。書き換えて送る・heldLines の照合・
 * 普通の名前とエラー文は実装の前から緑(守り)。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn() }));

import { invoke } from '$lib/ipc';
import { CLAUDE_RENAME_HELD_BUSY, ClaudeRenameHeldLines } from '$lib/claude-rename';
import { AgentRowRenameInput } from './agent-rename-input.svelte';
import type { AgentRow } from './snapshot';

const RAW = 'ev\u202Eil\u200B-work';
const SHOWN = 'evil-work';
/** 通すと空になる名前。 */
const HIDDEN = '\u200B\u202E\u2060';
/** ZWJ の絵文字(通しても変わらない)。 */
const FAMILY = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';

const CRAFTED: Array<{ label: string; raw: string; shown: string }> = [
	{ label: '向きを変える文字・見えない文字', raw: RAW, shown: SHOWN },
	{ label: '制御文字', raw: 'a\u0007b\u001Bc\u009Bd', shown: 'abcd' },
	{ label: '改行・タブ(空白にしない)', raw: 'dev\r\n\tserver', shown: 'devserver' },
	{ label: '文字の間の ZWJ', raw: 'wo\u200Drk', shown: 'work' },
	{ label: '通すと空になる名前', raw: HIDDEN, shown: '' },
];
const ORDINARY = ['work', 'vellis-2', 'my work', '日本語の作業', `${FAMILY} home`];

function tmuxRow(session: string, key = 'pid:1'): AgentRow {
	return { key, name: 'fix-tests', origin: { place: 'tmux', tty: 'ttys001', session } } as unknown as AgentRow;
}

/** 欄に打つ(部品と同じく、input 要素の input の知らせで `onInput` に届く)。 */
function type(input: AgentRowRenameInput, value: string): void {
	const el = document.createElement('input');
	el.addEventListener('input', input.onInput);
	el.value = value;
	el.dispatchEvent(new Event('input'));
}

let lines: ClaudeRenameHeldLines;
let remember: ReturnType<typeof vi.spyOn>;
let forget: ReturnType<typeof vi.spyOn>;
const sent = () => vi.mocked(invoke).mock.calls;
const rename = (session: string, name: string) => ['tmux_rename_session', { session, name }];

function started(session: string): AgentRowRenameInput {
	const input = new AgentRowRenameInput(lines);
	input.start(tmuxRow(session));
	return input;
}

beforeEach(() => {
	vi.mocked(invoke).mockReset();
	vi.mocked(invoke).mockResolvedValue('renamed');
	lines = new ClaudeRenameHeldLines();
	remember = vi.spyOn(lines, 'remember');
	forget = vi.spyOn(lines, 'forget');
});

afterEach(() => {
	lines.dispose();
});

describe('Issue #1120 の 1: 欄の初めの値は sanitize した名前', () => {
	it.each(CRAFTED)('$label', ({ raw, shown }) => {
		const input = started(raw);
		expect(input.renaming, 'the input is open').not.toBeNull();
		expect(input.value).toBe(shown);
	});
});

describe('Issue #1120 の 2: 何も変えずに Enter → session も name も生の元の名前', () => {
	it.each(CRAFTED)('$label', async ({ raw, shown }) => {
		const input = started(raw);
		expect(input.value).toBe(shown);
		await input.submit();
		expect(sent()).toEqual([rename(raw, raw)]);
		expect(remember.mock.calls).toEqual([[raw, 'pid:1']]);
		expect(input.renaming, 'closed after the rename').toBeNull();
	});

	it('失敗したあと、何も変えずにもう一度 Enter → 2 回とも生の名前・欄の値は sanitize したまま', async () => {
		vi.mocked(invoke).mockRejectedValueOnce('duplicate session');
		const input = started(RAW);
		await input.submit();
		expect(input.value).toBe(SHOWN);
		await input.submit();
		expect(sent()).toEqual([rename(RAW, RAW), rename(RAW, RAW)]);
	});

	it('書き換えて閉じ、同じ行をもう一度開く → 欄は sanitize した名前から始まり、何も変えない Enter は生の名前', async () => {
		const input = started(RAW);
		type(input, 'typed');
		input.close();
		input.start(tmuxRow(RAW));
		expect(input.value).toBe(SHOWN);
		await input.submit();
		expect(sent()).toEqual([rename(RAW, RAW)]);
	});

	it('閉じずに別の行を開く → 送るのは後の行の生の名前', async () => {
		const other = 'ot\u2066her\u2069';
		const input = started(RAW);
		input.start(tmuxRow(other, 'pid:2'));
		expect(input.value).toBe('other');
		await input.submit();
		expect(sent()).toEqual([rename(other, other)]);
		expect(remember.mock.calls).toEqual([[other, 'pid:2']]);
	});
});

describe('Issue #1120 の 2: 書き換えて Enter → 書いた値をそのまま・session は生の元の名前', () => {
	it.each([
		{ label: '普通の名前', from: RAW, typed: 'renamed' },
		{ label: '空(元の名前に戻さない)', from: RAW, typed: '' },
		{ label: '見えない文字を含む値(落とすのは Rust)', from: RAW, typed: 'new\u200Bname' },
		{ label: '空の欄に書いた名前', from: HIDDEN, typed: 'named' },
	])('$label', async ({ from, typed }) => {
		const input = started(from);
		type(input, typed);
		expect(input.value).toBe(typed);
		await input.submit();
		expect(sent()).toEqual([rename(from, typed)]);
	});

	it('書き換えて失敗したあと、もう一度 Enter → 書いた値のまま', async () => {
		vi.mocked(invoke).mockRejectedValueOnce('duplicate session');
		const input = started(RAW);
		type(input, 'taken');
		await input.submit();
		expect(input.value).toBe('taken');
		await input.submit();
		expect(sent()).toEqual([rename(RAW, 'taken'), rename(RAW, 'taken')]);
	});
});

describe('Issue #1120 の 2: heldLines は生の名前で覚え・忘れ・照合する', () => {
	it('失敗したら生の名前を忘れる', async () => {
		vi.mocked(invoke).mockRejectedValueOnce('duplicate session');
		const input = started(RAW);
		await input.submit();
		expect(remember.mock.calls).toEqual([[RAW, 'pid:1']]);
		expect(forget.mock.calls).toEqual([[RAW]]);
	});

	it('改名のあとの知らせは、生の名前の from だけを受け取る', async () => {
		const input = started(RAW);
		type(input, 'renamed');
		await input.submit();
		expect(forget).not.toHaveBeenCalled();
		const held = [{ pane: '%1', reason: 'busy' as const }];
		lines.receive({ from: SHOWN, to: 'renamed', typed: [], held });
		expect(lines.lineFor(null, 'pid:1'), 'the sanitized name is not the session renamed').toBeNull();
		lines.receive({ from: RAW, to: 'renamed', typed: [], held });
		expect(lines.lineFor(null, 'pid:1')).toBe(CLAUDE_RENAME_HELD_BUSY);
	});
});

describe('Issue #1120 の 3: 改名のエラー文は、改行・タブの並びを空白 1 つにしてから sanitize する', () => {
	const MESSAGES = [
		{ label: '向きを変える文字・見えない文字', raw: `duplicate session: ${RAW}`, shown: `duplicate session: ${SHOWN}` },
		{ label: 'ほかの制御文字は落とす(空白にしない)', raw: 'no\u0007 such\u001B session', shown: 'no such session' },
		{ label: '改行', raw: `can't find session\nno server running`, shown: `can't find session no server running` },
		{ label: '改行・タブの並び', raw: 'first\r\n\tsecond\n\nthird\tfourth', shown: 'first second third fourth' },
		{ label: '全部', raw: `can't find session: ${RAW}\r\nno\u2066 server\u2069`, shown: `can't find session: ${SHOWN} no server` },
	];

	it.each(MESSAGES)('Rust の Err の文字列: $label', async ({ raw, shown }) => {
		vi.mocked(invoke).mockRejectedValueOnce(raw);
		const input = started('work');
		await input.submit();
		expect(input.error).toBe(shown);
		expect(input.renaming, 'the input stays').not.toBeNull();
	});

	it.each(MESSAGES)('Error の message: $label', async ({ raw, shown }) => {
		vi.mocked(invoke).mockRejectedValueOnce(new Error(raw));
		const input = started('work');
		await input.submit();
		expect(input.error).toBe(shown);
	});
});

describe('Issue #1120 の 4: 普通の名前・ZWJ の絵文字・普通のエラー文は今までと同じ', () => {
	it.each(ORDINARY)('%s: 欄の値はそのまま・何も変えない Enter も書き換えた Enter も今までどおり', async (name) => {
		const input = started(name);
		expect(input.value).toBe(name);
		await input.submit();
		input.start(tmuxRow(name));
		type(input, `${name}-2`);
		await input.submit();
		expect(sent()).toEqual([rename(name, name), rename(name, `${name}-2`)]);
	});

	it.each(['duplicate session: work', `duplicate session: ${FAMILY} home`, '名前が使われています'])('エラー文 %s', async (message) => {
		vi.mocked(invoke).mockRejectedValueOnce(message);
		const input = started('work');
		await input.submit();
		expect(input.error).toBe(message);
	});
});
