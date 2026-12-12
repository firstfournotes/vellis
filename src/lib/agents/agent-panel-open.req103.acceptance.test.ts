/**
 * 要件103 周回2(Web の側)の受け入れテスト — `openAgentRow`(パネルの行を押したときと、Agents の窓から行を渡されたときの「同じ関数」)の値
 * (docs/requirements/req-103.md 契約1 の 2・3 / AC-103-4 の Web の部分。unit プロジェクト)。
 *
 * 実装への約束(全文は ./agent-root.req103.acceptance.test.ts の冒頭): 新しいファイル `src/lib/agents/agent-panel-open.ts`
 * ```ts
 * export interface AgentRowOpenHandlers {
 *   onOpenTmux?: (session: string, detachOthers: boolean) => void;
 *   onOpenAttach?: (sessionId: string, name: string) => void;
 *   onNotice?: (text: string) => void;
 *   onNothing?: () => void;   // 周回4: 答えが `nothing`(この窓はその行を持っていない)。引数なし
 * }
 * export async function openAgentRow(key: string, detachOthers: boolean, handlers: AgentRowOpenHandlers): Promise<void>;
 * ```
 * - `invoke('agent_panel_open', { key })`(`$lib/ipc`)を 1 回。渡すのは key だけ(要件102 契約11 の 1・要件103 契約4 の 1)
 * - 答え(要件102 契約7。Rust が最新のスナップショットで行を引き直して決める): `tmux` → `onOpenTmux(session, detachOthers)`・
 *   `attach` → `onOpenAttach(id, name)`・`notice` → `onNotice(text)`・`nothing` → `onNothing()`(周回4。下)・
 *   `shown` / 知らない答え / 答えなし → 何もしない
 * - `invoke` の失敗 → `onNotice(文言)`(Error は `.message`・ほかは `String(err)`= 今のパネルの `messageOf` と同じ)。投げない
 * - handlers のどれが無くても投げない
 *
 * ## 周回4(2026-12-11・確かめ 2 回目の M-1 の直し。オーケストレーターの決定)の約束
 * 行の root(cwd を含むリポジトリ。worktree はもとのリポジトリ= 要件94 契約16)と、行き先の窓が知っている行(cwd が窓の root かその下=
 * 要件102 契約4)は、リポジトリのフォルダの外に作った worktree の行で食い違う。そのとき窓の `agent_panel_open(key)` は `nothing` を返す。
 * - `AgentRowOpenHandlers` に「何も無かった」の口 `onNothing?: () => void` を足す(任意・引数なし)
 * - 答えの `action` がちょうど `'nothing'` のときだけ `handlers.onNothing?.()` を 1 回(引数を渡さない)。ほかの口は呼ばない。
 *   口が無ければ今までどおり何もしない(Agents のパネルの行のクリックは口を渡さない= 要件102 の動きのまま)
 * - `shown`・知らない答え(綴りや大文字が違うものも)・答えなし・`invoke` の失敗では `onNothing` を呼ばない
 * - 文言はここに書かない(1 行を出すのは口を渡した側= `src/routes/+page.svelte` の `openRowFromAgentsWindow`。走査は
 *   ./agent-root.req103.acceptance.test.ts)。Rust(`agent_panel_open`)と command の名前・答えの形は変えない
 *
 * 赤の源: (周回2)`./agent-panel-open` が無いので import で赤。(周回4)今の `openAgentRow` は `nothing` で何も呼ばないので、
 * 「nothing → onNothing を 1 回」を見る 5 本(新しい describe の 4 本と 'only the handler of the answer is needed')が値で赤
 * (`AgentRowOpenHandlers` に `onNothing` が無いので `pnpm check` も赤)。'without the door, nothing → nothing happens' と、口を呼ばない側の
 * 確かめ(shown・知らない答え・答えなし・失敗・tmux・attach・notice)は今も緑= 変えない動きの守り。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Answer =
	| { action: 'shown' }
	| { action: 'tmux'; session: string }
	| { action: 'attach'; id: string; name: string }
	| { action: 'notice'; text: string }
	| { action: 'nothing' };

let respond: (cmd: string, args?: Record<string, unknown>) => unknown = () => ({ action: 'shown' });
const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => respond(cmd, args));
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

import { openAgentRow, type AgentRowOpenHandlers } from './agent-panel-open';

function handlers() {
	const onOpenTmux = vi.fn();
	const onOpenAttach = vi.fn();
	const onNotice = vi.fn();
	const onNothing = vi.fn();
	const all: AgentRowOpenHandlers = { onOpenTmux, onOpenAttach, onNotice, onNothing };
	return { all, onOpenTmux, onOpenAttach, onNotice, onNothing };
}

const answers = (answer: Answer | unknown) => {
	respond = () => answer;
};

beforeEach(() => {
	invoke.mockClear();
	answers({ action: 'shown' });
});

describe('AC-103-4: openAgentRow asks Rust what to open, with the row key and nothing else', () => {
	it('one agent_panel_open per call; the only argument is { key }', async () => {
		for (const key of ['pid:4101', 'terminal:7', 'bg:nightly', 'remote:mac-mini:pid:3']) {
			invoke.mockClear();
			const h = handlers();
			await openAgentRow(key, false, h.all);
			expect(invoke).toHaveBeenCalledTimes(1);
			const [cmd, args] = invoke.mock.calls[0]!;
			expect(cmd).toBe('agent_panel_open');
			expect(args).toEqual({ key });
			expect(Object.keys(args ?? {})).toEqual(['key']);
		}
	});

	it('detachOthers stays on this side: it is not sent to Rust', async () => {
		answers({ action: 'tmux', session: 'coo' });
		await openAgentRow('pid:4101', true, handlers().all);
		expect(invoke.mock.calls[0]![1]).toEqual({ key: 'pid:4101' });
	});
});

describe('AC-103-4: the answer decides what opens (the same as a press in the Agents panel — 要件102 契約7)', () => {
	it('tmux → onOpenTmux(session, detachOthers), with detachOthers as it was given', async () => {
		answers({ action: 'tmux', session: 'coo' });
		const plain = handlers();
		await openAgentRow('pid:4101', false, plain.all);
		expect(plain.onOpenTmux).toHaveBeenCalledTimes(1);
		expect(plain.onOpenTmux).toHaveBeenCalledWith('coo', false);
		expect(plain.onOpenAttach).not.toHaveBeenCalled();
		expect(plain.onNotice).not.toHaveBeenCalled();
		expect(plain.onNothing).not.toHaveBeenCalled();

		const detach = handlers();
		await openAgentRow('pid:4101', true, detach.all);
		expect(detach.onOpenTmux).toHaveBeenCalledTimes(1);
		expect(detach.onOpenTmux).toHaveBeenCalledWith('coo', true);
		expect(detach.onNothing).not.toHaveBeenCalled();
	});

	it('attach → onOpenAttach(id, name)', async () => {
		answers({ action: 'attach', id: 'd14cba8b', name: 'nightly' });
		const h = handlers();
		await openAgentRow('pid:45898', false, h.all);
		expect(h.onOpenAttach).toHaveBeenCalledTimes(1);
		expect(h.onOpenAttach).toHaveBeenCalledWith('d14cba8b', 'nightly');
		expect(h.onOpenTmux).not.toHaveBeenCalled();
		expect(h.onNotice).not.toHaveBeenCalled();
		expect(h.onNothing).not.toHaveBeenCalled();
	});

	it('notice → onNotice(text), the text as Rust wrote it; nothing opens', async () => {
		const text = "Running in iTerm — it can't be shown here.";
		answers({ action: 'notice', text });
		const h = handlers();
		await openAgentRow('pid:5200', false, h.all);
		expect(h.onNotice).toHaveBeenCalledTimes(1);
		expect(h.onNotice).toHaveBeenCalledWith(text);
		expect(h.onOpenTmux).not.toHaveBeenCalled();
		expect(h.onOpenAttach).not.toHaveBeenCalled();
		expect(h.onNothing).not.toHaveBeenCalled();
	});

	// 周回4 で分けた(前は 1 本: 'shown, nothing, an unknown action, no answer at all → nothing happens')。`nothing` のほかは前と同じ強さで
	// 「どの口も呼ばない」を見る(足した口 onNothing も呼ばない)。`nothing` は次の describe。
	it('shown, an unknown action, no answer at all → nothing happens (the door for "nothing" stays shut too)', async () => {
		for (const answer of [
			{ action: 'shown' },
			{ action: 'teleport', session: 'coo', text: 'x' },
			// only the exact answer of Rust (`{ action: 'nothing' }`) is "nothing": another spelling is an unknown action
			{ action: 'Nothing' },
			{ action: 'NOTHING' },
			{ action: 'nothing ' },
			{ action: 'none' },
			{ action: null },
			{ nothing: true },
			'nothing',
			undefined,
			null,
			{},
		]) {
			answers(answer);
			const h = handlers();
			await expect(openAgentRow('terminal:7', false, h.all)).resolves.toBeUndefined();
			expect(h.onOpenTmux, JSON.stringify(answer)).not.toHaveBeenCalled();
			expect(h.onOpenAttach, JSON.stringify(answer)).not.toHaveBeenCalled();
			expect(h.onNotice, JSON.stringify(answer)).not.toHaveBeenCalled();
			expect(h.onNothing, JSON.stringify(answer)).not.toHaveBeenCalled();
		}
	});

	it('nothing is opened before Rust has answered', async () => {
		let release: (answer: Answer) => void = () => {};
		respond = () =>
			new Promise<Answer>((resolve) => {
				release = resolve;
			});
		const h = handlers();
		const pending = openAgentRow('pid:4101', false, h.all);
		await Promise.resolve();
		await Promise.resolve();
		expect(h.onOpenTmux).not.toHaveBeenCalled();
		release({ action: 'tmux', session: 'coo' });
		await pending;
		expect(h.onOpenTmux).toHaveBeenCalledWith('coo', false);
		expect(h.onNothing).not.toHaveBeenCalled();
	});
});

// ---------------------------------------------------------------------------
// 周回4 — 答えが nothing: 「何も無かった」の口
// ---------------------------------------------------------------------------

describe('AC-103-4 (周回4): Rust answers nothing — the row is not one of this window\'s — and the caller is told through onNothing', () => {
	it('nothing → onNothing(), once and without an argument; no other handler is called', async () => {
		answers({ action: 'nothing' });
		const h = handlers();
		await expect(openAgentRow('session:p103-h-wt-bg', false, h.all)).resolves.toBeUndefined();
		expect(h.onNothing).toHaveBeenCalledTimes(1);
		expect(h.onNothing.mock.calls[0], 'the door takes nothing: no key, no answer, no text').toEqual([]);
		expect(h.onOpenTmux).not.toHaveBeenCalled();
		expect(h.onOpenAttach).not.toHaveBeenCalled();
		expect(h.onNotice, 'the words are the caller\'s: openAgentRow writes no line of its own').not.toHaveBeenCalled();
		// Rust was asked as for any row: once, with the key and nothing else.
		expect(invoke).toHaveBeenCalledTimes(1);
		expect(invoke.mock.calls[0]).toEqual(['agent_panel_open', { key: 'session:p103-h-wt-bg' }]);
	});

	it('detachOthers makes no difference; each call that is answered nothing tells its own caller once', async () => {
		answers({ action: 'nothing' });
		for (const detachOthers of [false, true]) {
			const h = handlers();
			await openAgentRow('pid:4101', detachOthers, h.all);
			expect(h.onNothing, `detachOthers ${detachOthers}`).toHaveBeenCalledTimes(1);
			expect(h.onNothing.mock.calls[0]).toEqual([]);
			expect(h.onOpenTmux).not.toHaveBeenCalled();
			expect(h.onOpenAttach).not.toHaveBeenCalled();
			expect(h.onNotice).not.toHaveBeenCalled();
		}
	});

	it('the action alone decides: fields beside it are not read', async () => {
		answers({ action: 'nothing', text: 'x', session: 'coo', id: 'd14cba8b', name: 'nightly' });
		const h = handlers();
		await expect(openAgentRow('pid:4101', true, h.all)).resolves.toBeUndefined();
		expect(h.onNothing).toHaveBeenCalledTimes(1);
		expect(h.onNothing.mock.calls[0]).toEqual([]);
		expect(h.onOpenTmux).not.toHaveBeenCalled();
		expect(h.onOpenAttach).not.toHaveBeenCalled();
		expect(h.onNotice).not.toHaveBeenCalled();
	});

	it('without the door, nothing → nothing happens (a press in the Agents panel hands none over: 要件102 as it was)', async () => {
		answers({ action: 'nothing' });
		const onOpenTmux = vi.fn();
		const onOpenAttach = vi.fn();
		const onNotice = vi.fn();
		await expect(openAgentRow('terminal:7', false, { onOpenTmux, onOpenAttach, onNotice })).resolves.toBeUndefined();
		expect(onOpenTmux).not.toHaveBeenCalled();
		expect(onOpenAttach).not.toHaveBeenCalled();
		expect(onNotice).not.toHaveBeenCalled();
		expect(invoke).toHaveBeenCalledTimes(1);
	});

	it('the caller is not told before Rust has answered', async () => {
		let release: (answer: Answer) => void = () => {};
		respond = () =>
			new Promise<Answer>((resolve) => {
				release = resolve;
			});
		const h = handlers();
		const pending = openAgentRow('session:p103-h-wt-bg', false, h.all);
		await Promise.resolve();
		await Promise.resolve();
		expect(h.onNothing).not.toHaveBeenCalled();
		release({ action: 'nothing' });
		await pending;
		expect(h.onNothing).toHaveBeenCalledTimes(1);
	});
});

describe('AC-103-4: a failure is told in one line and never thrown', () => {
	it('an Error → onNotice(its message)', async () => {
		respond = () => {
			throw new Error('agent_panel_open is not allowed here');
		};
		const h = handlers();
		await expect(openAgentRow('pid:4101', false, h.all)).resolves.toBeUndefined();
		expect(h.onNotice).toHaveBeenCalledTimes(1);
		expect(h.onNotice).toHaveBeenCalledWith('agent_panel_open is not allowed here');
		expect(h.onOpenTmux).not.toHaveBeenCalled();
		expect(h.onOpenAttach).not.toHaveBeenCalled();
		expect(h.onNothing, 'a failure is told in its own words, not as "nothing"').not.toHaveBeenCalled();
	});

	it('a rejected string (what a Tauri command gives) → onNotice(that string)', async () => {
		respond = () => Promise.reject('tmux is not running');
		const h = handlers();
		await expect(openAgentRow('pid:4101', true, h.all)).resolves.toBeUndefined();
		expect(h.onNotice).toHaveBeenCalledTimes(1);
		expect(h.onNotice).toHaveBeenCalledWith('tmux is not running');
		expect(h.onNothing).not.toHaveBeenCalled();
	});
});

describe('AC-103-4: every handler is optional', () => {
	it('no handlers at all: each answer and a failure still resolve', async () => {
		for (const answer of [
			{ action: 'tmux', session: 'coo' },
			{ action: 'attach', id: 'd14cba8b', name: 'nightly' },
			{ action: 'notice', text: 'x' },
			{ action: 'shown' },
			{ action: 'nothing' },
		]) {
			answers(answer);
			await expect(openAgentRow('pid:1', false, {})).resolves.toBeUndefined();
		}
		respond = () => Promise.reject(new Error('gone'));
		await expect(openAgentRow('pid:1', false, {})).resolves.toBeUndefined();
	});

	it('only the handler of the answer is needed', async () => {
		answers({ action: 'attach', id: 'a1', name: 'n' });
		const onOpenAttach = vi.fn();
		await openAgentRow('pid:1', false, { onOpenAttach });
		expect(onOpenAttach).toHaveBeenCalledWith('a1', 'n');
		answers({ action: 'notice', text: 'only a line' });
		const onNotice = vi.fn();
		await openAgentRow('pid:1', false, { onNotice });
		expect(onNotice).toHaveBeenCalledWith('only a line');
		answers({ action: 'nothing' });
		const onNothing = vi.fn();
		await openAgentRow('pid:1', false, { onNothing });
		expect(onNothing).toHaveBeenCalledTimes(1);
		expect(onNothing.mock.calls[0]).toEqual([]);
	});
});
