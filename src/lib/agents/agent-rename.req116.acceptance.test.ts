/**
 * 要件116 ステージ1(手元の窓)の受け入れテスト — 画面の側の「同じ関数」: 行の右クリックの Rename Session…(項目・灰色と理由)と、
 * `/rename` を送らなかったときの 1 行(docs/requirements/req-116.md 契約1・3・6 / AC-116-1・2・5 の値。unit プロジェクト)。
 * 部品の配線は src/components/AgentSessionsPanel.req116.wiring.test.ts・src/components/agents/AgentsWindowView.req116.wiring.test.ts・
 * src/components/TmuxPanel.req116.wiring.test.ts。Rust の側(追従の条件 ④ をなくす・送らなかった理由・知らせのイベント・Agents の窓の gate)は
 * src-tauri/tests/acceptance_req116a.rs(その冒頭に Rust の契約)。
 *
 * ## 実装への契約(test-writer 2026-12-16。implementer はこれに従う)
 *
 * ### `src/lib/agents/agent-rename.ts`(新しいファイル。Agents のパネルと Agents の窓の両方が使う)
 * ```ts
 * export const RENAME_SESSION_OUTSIDE_TMUX = 'Running outside tmux — there is no tmux session to rename.';   // U+2014
 * export const RENAME_SESSION_REMOTE_UNAVAILABLE = 'Renaming a session on another machine is not available yet.';
 * export const RENAME_SESSION_UNKNOWN = 'The tmux session of this row is not known.';
 * export function agentRowTmuxSession(row: AgentRow): string | null;
 * export function agentRenameState(row: AgentRow, options?: { remote?: boolean }): { enabled: boolean; reason: string | null };
 * ```
 * - `agentRowTmuxSession`: `origin.place === 'tmux'`(Background が付いている行・`claude agents` のペインの行も)で `origin.session` が空でない文字列なら
 *   その名前。ほか(session が無い・空・tmux でない行)は null
 * - `agentRenameState`(契約3): `options.remote` → `{ false, RENAME_SESSION_REMOTE_UNAVAILABLE }`(場所を問わない。ステージ2 まで)。
 *   次に tmux でない行(background〔Outside tmux も〕・app・vellis・other)→ `{ false, RENAME_SESSION_OUTSIDE_TMUX }`。
 *   tmux の行で `agentRowTmuxSession(row)` が null → `{ false, RENAME_SESSION_UNKNOWN }`。そのほか → `{ true, null }`
 *
 * ### `src/lib/agents/agent-row-menu.ts`(契約1)
 * - `AgentRowMenuAction` に `'rename'` を足す。並び= Open・Open and Detach Others(tmux の行だけ)・Copy Folder Path・**Rename Session…**(U+2026)・End Session…
 * - Rename Session… の `enabled`・`reason` は `agentRenameState(row, { remote: options.remote })` そのもの(`folderKnown` は関わらない)。ほかの項目は今のまま
 *
 * ### `src/lib/claude-rename.ts`(新しいファイル。tmux のパネル・Agents のパネル・Agents の窓の 3 つの面が使う=契約6)
 * ```ts
 * export const TMUX_CLAUDE_RENAME_HELD_EVENT = 'tmux_claude_rename_held';   // Rust の tmux::TMUX_CLAUDE_RENAME_HELD_EVENT と同じ綴り
 * export type ClaudeRenameHoldReason = 'busy' | 'draft' | 'unconfirmed';
 * export interface ClaudeRenameHeldPane { pane: string; reason: ClaudeRenameHoldReason }
 * export interface TmuxClaudeRenameHeld { from: string; to: string; typed: string[]; held: ClaudeRenameHeldPane[] }  // Rust の ClaudeRenameReport
 * export const CLAUDE_RENAME_HELD_BUSY: string;         // 作業中(busy・waitingFor)
 * export const CLAUDE_RENAME_HELD_DRAFT: string;        // 入力の欄に下書きがある
 * export const CLAUDE_RENAME_HELD_UNCONFIRMED: string;  // 確かめられない(copy-mode・前面でない・synchronize-panes・読めない)
 * export const CLAUDE_RENAME_HELD_MS: number;           // 1 行を出しておく時間(3000 以上 10000 以下。推奨 5000)
 * export function claudeRenameHeldMessage(held: readonly { reason: string }[] | null | undefined): string | null;
 * ```
 * - 3 つの文は英語で、どれも `Claude Code` を含み、互いに違う。推奨の文(試用での確認項目 3 で言葉を見るので、テストは文の全体を固定しない):
 *   BUSY = "Claude Code was not renamed: it is busy. Rename the session again when it is idle."・
 *   DRAFT = "Claude Code was not renamed: its input has a draft. Rename the session again when the input is empty."・
 *   UNCONFIRMED = "Claude Code was not renamed: it could not be checked that typing into its pane is safe."
 * - `claudeRenameHeldMessage`: 空・null・undefined → null。理由が 1 つ以上 → 1 行。ペインごとに理由が違うときは busy > draft > unconfirmed の順で
 *   最初に当たるものの文(並びの順に依らない)。知らない理由の文字列は unconfirmed とみなす
 *
 * ### 部品(3 つの面。配線のテストは各 *.req116.wiring.test.ts)
 * - Rename Session…(Agents のパネル・Agents の窓): 選ぶとメニューを閉じ、その行の名前のところが入力欄になる(`aria-label="Session Name"`、
 *   値= `agentRowTmuxSession(row)`=今の tmux の名前。エージェントの名前ではない。フォーカスする)。Enter(IME の変換中を除く)→
 *   `invoke('tmux_rename_session', { session: <入力を始めたときの tmux の名前>, name: <入力の値> })`(キーはこの 2 つだけ。tmux のパネルと同じ command)。
 *   成功 → 入力欄を閉じる(追従=知らせを待たない)。パネルは一覧を取り直す。失敗 → その行に 1 行(`role="alert"`。エラーの文)を出し、入力欄は残す。
 *   Escape・入力欄の外の pointerdown → 閉じる(送らない)。灰色の Rename Session… を押しても何もしない
 * - 知らせ(契約6): 3 つの面は `TMUX_CLAUDE_RENAME_HELD_EVENT` を聞く(`$lib/events` か `@tauri-apps/api/event` の `listen`。Agents の窓は
 *   部品 AgentsWindowView.svelte の中で聞く)。**その面が `tmux_rename_session` を送る前に**、改名の前の名前(`session`)を覚えておき、
 *   届いた payload の `from` が覚えた名前で、`held` が空でないときだけ、tmux の名前が payload の `to` の行に
 *   `claudeRenameHeldMessage(payload.held)` の 1 行(`role="status"`)を `CLAUDE_RENAME_HELD_MS` のあいだ出す。ほかの面が改名したもの・`held` が空 → 出さない
 *   - testid: Agents のパネル= 入力 `agents-rename-input-<key>`・失敗 `agents-rename-error-<key>`・知らせ `agents-rename-held-<key>`。
 *     Agents の窓= `agent-rename-input-<key>`・`agent-rename-error-<key>`・`agent-rename-held-<key>`。tmux のパネル= 知らせ `tmux-rename-held-<row.id>`
 *     (入力と失敗は要件95 の `tmux-rename-input`・`tmux-rename-error` のまま)
 *   - 行の tmux の名前= Agents のパネル・窓は `agentRowTmuxSession(row)`、tmux のパネルは `row.name`
 *
 * ## 判断の記録(test-writer 2026-12-16)
 * 1. Rename Session… はどの行のメニューにも出し(並びを揃える)、tmux の外の行・リモートの行は灰色と理由(契約3=End Session… の灰色と同じ出し方)。
 *    tmux の行でも tmux の名前が分からない行(`session` が無い)は灰色(理由 RENAME_SESSION_UNKNOWN)。名前が無いと `tmux_rename_session` に渡せないため
 * 2. 灰色の理由の文は 3 つとも固定した(要件110 の End Session… の理由と同じ扱い)。知らせの 3 つの文は試用で言葉を見る(試用での確認項目 3)ので
 *    性質(英語・Claude Code を含む・互いに違う)だけを固定した
 * 3. 複数のペインで理由が違うときの 1 行は、利用者が次にすること(待つ>下書きを片付ける>見直す)の重さの順に busy > draft > unconfirmed の 1 つ
 * 4. 「改名した面」は、面が自分で送った改名の前の名前(payload の `from`)で見分ける。Rust は全部の窓に `.emit(` する(要件95c が `emit_to(` を禁じる)。
 *    `from` を送る前に覚えるので、改名の答えより先に知らせが届いても取りこぼさない
 *
 * ## 赤の源
 * `./agent-rename`・`$lib/claude-rename` が無いので import で赤(ファイルごと)。
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
	RENAME_SESSION_OUTSIDE_TMUX,
	RENAME_SESSION_REMOTE_UNAVAILABLE,
	RENAME_SESSION_UNKNOWN,
	agentRenameState,
	agentRowTmuxSession,
} from './agent-rename';
import { agentEndState } from './agent-end';
import { FOLDER_PATH_UNKNOWN, agentRowMenuItems } from './agent-row-menu';
import type { AgentRow, Origin } from './snapshot';
import {
	CLAUDE_RENAME_HELD_BUSY,
	CLAUDE_RENAME_HELD_DRAFT,
	CLAUDE_RENAME_HELD_MS,
	CLAUDE_RENAME_HELD_UNCONFIRMED,
	TMUX_CLAUDE_RENAME_HELD_EVENT,
	claudeRenameHeldMessage,
	type ClaudeRenameHeldPane,
} from '$lib/claude-rename';
import { CJK } from '$lib/cjk.testkit';

// ---------------------------------------------------------------------------
// rows(要件110 のテストと同じ形)
// ---------------------------------------------------------------------------

const NOW = 1_796_800_000_000;

function row(key: string, origin: Origin, over: Partial<AgentRow> = {}): AgentRow {
	return {
		key,
		kind: 'claude',
		origin,
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name: 'fix-tests',
		cwd: '~/work/vellis',
		session_id: null,
		pid: 4101,
		started_at_ms: NOW - 900_000,
		changed_at_ms: NOW - 60_000,
		msg: null,
		children: [],
		active_children: 0,
		usage: null,
		root: { path: '/Users/someone/work/vellis', display_path: '~/work/vellis' },
		...over,
	};
}

const TMUX = row('pid:4101', { place: 'tmux', tty: 'ttys031', session: 'coo' }, { name: 'fix-tests' });
const TMUX_NO_SESSION = row('pid:4102', { place: 'tmux', tty: 'ttys032' }, { name: 'lint-all' });
const TMUX_EMPTY_SESSION = row('pid:4103', { place: 'tmux', tty: 'ttys033', session: '' }, { name: 'empty' });
const TMUX_NULL_SESSION = row('pid:4104', { place: 'tmux', tty: 'ttys034', session: null }, { name: 'null-session' });
const TMUX_BG = row('pid:61001', { place: 'tmux', tty: 'ttys040', session: 'vellis-4', background_id: 'd14cba8b', pane_pid: 61000 }, { name: 'nightly-attached' });
const TMUX_BG_VIEW = row(
	'pid:61002',
	{ place: 'tmux', tty: 'ttys041', session: 'vellis-5', background_id: 'e25dcb9c', pane_pid: 61100, client: 'agent_view' },
	{ name: 'viewed-nightly' }
);
const TMUX_CODEX = row('pid:7001', { place: 'tmux', tty: 'ttys050', session: 'codex-work' }, { name: 'codex', kind: 'codex' });
const BG = row('bg:nightly', { place: 'background', tty: null }, { name: 'nightly', pid: null });
const BG_OUTSIDE = row('bg:lonely', { place: 'background', tty: null, outside_tmux: true }, { name: 'lonely', pid: null });
const ITERM = row('pid:5200', { place: 'app', name: 'iTerm', tty: 'ttys004' }, { name: 'mako' });
const CLAUDE_APP = row('pid:5300', { place: 'app', name: 'Claude', tty: null }, { name: 'desktop' });
const VELLIS = row('terminal:7', { place: 'vellis', session_id: 7, label: 'main', root_name: 'vellis', tab_title: 'Terminal' }, { name: 'in-vellis' });
const OTHER = row('pid:700', { place: 'other', tty: 'ttys009' }, { name: 'elsewhere' });

/** tmux の名前が分かる tmux の行(Rename Session… が押せる)。Codex の行も tmux の名前は変えられる(契約7)。 */
const RENAMABLE = [TMUX, TMUX_BG, TMUX_BG_VIEW, TMUX_CODEX];
const TMUX_UNKNOWN = [TMUX_NO_SESSION, TMUX_EMPTY_SESSION, TMUX_NULL_SESSION];
const OUTSIDE_TMUX = [BG, BG_OUTSIDE, ITERM, CLAUDE_APP, VELLIS, OTHER];
const ALL = [...RENAMABLE, ...TMUX_UNKNOWN, ...OUTSIDE_TMUX];

const RENAME = 'Rename Session…';

// ---------------------------------------------------------------------------
// AC-116-1: 行のメニューの項目(Agents のパネルと Agents の窓で同じ関数)
// ---------------------------------------------------------------------------

describe('AC-116-1: the row menu has Rename Session… after Copy Folder Path and before End Session…', () => {
	it('a tmux row: Open, Open and Detach Others, Copy Folder Path, Rename Session…, End Session…', () => {
		for (const r of [...RENAMABLE, ...TMUX_UNKNOWN]) {
			for (const remote of [false, true]) {
				expect(agentRowMenuItems(r, { remote }).map((item) => item.label), `${r.key} remote=${remote}`).toEqual([
					'Open',
					'Open and Detach Others',
					'Copy Folder Path',
					RENAME,
					'End Session…',
				]);
			}
			expect(agentRowMenuItems(r).map((item) => item.action), r.key).toEqual(['open', 'open-detach', 'copy-folder', 'rename', 'end']);
		}
	});

	it('any other row: Open, Copy Folder Path, Rename Session… (greyed), End Session…', () => {
		for (const r of OUTSIDE_TMUX) {
			expect(agentRowMenuItems(r).map((item) => item.label), r.key).toEqual(['Open', 'Copy Folder Path', RENAME, 'End Session…']);
			expect(agentRowMenuItems(r).map((item) => item.action), r.key).toEqual(['open', 'copy-folder', 'rename', 'end']);
		}
	});

	it('the label is written with U+2026 and in English', () => {
		const item = agentRowMenuItems(TMUX).find((i) => i.action === 'rename')!;
		expect(item.label).toBe('Rename Session…');
		expect(CJK.test(item.label)).toBe(false);
	});

	it('Rename Session… is enabled and explained as agentRenameState says (remote or not, folder known or not)', () => {
		for (const remote of [false, true]) {
			for (const folderKnown of [undefined, true, false]) {
				for (const r of ALL) {
					const options = folderKnown === undefined ? { remote } : { remote, folderKnown };
					const rename = agentRowMenuItems(r, options).find((item) => item.action === 'rename')!;
					expect({ enabled: rename.enabled, reason: rename.reason }, `${r.key} remote=${remote} folderKnown=${folderKnown}`).toEqual(
						agentRenameState(r, { remote })
					);
				}
			}
		}
	});

	it('the other items are as before (Rename Session… changes none of them)', () => {
		for (const remote of [false, true]) {
			for (const r of ALL) {
				const items = agentRowMenuItems(r, { remote });
				const end = items.find((item) => item.action === 'end')!;
				expect({ enabled: end.enabled, reason: end.reason }, r.key).toEqual(agentEndState(r, { remote }));
				for (const item of items.filter((i) => i.action === 'open' || i.action === 'open-detach' || i.action === 'copy-folder')) {
					expect({ enabled: item.enabled, reason: item.reason }, `${r.key} ${item.action}`).toEqual({ enabled: true, reason: null });
				}
				const greyedCopy = agentRowMenuItems(r, { remote, folderKnown: false }).find((item) => item.action === 'copy-folder')!;
				expect(greyedCopy.reason).toBe(FOLDER_PATH_UNKNOWN);
			}
		}
	});
});

// ---------------------------------------------------------------------------
// AC-116-1・2: どの行で押せるか(契約3)
// ---------------------------------------------------------------------------

describe('AC-116-2: Rename Session… is greyed, with the reason, on the rows outside tmux and the rows of another machine', () => {
	it('the three reasons are fixed English sentences, one each', () => {
		expect(RENAME_SESSION_OUTSIDE_TMUX).toBe('Running outside tmux — there is no tmux session to rename.');
		expect(RENAME_SESSION_REMOTE_UNAVAILABLE).toBe('Renaming a session on another machine is not available yet.');
		expect(RENAME_SESSION_UNKNOWN).toBe('The tmux session of this row is not known.');
		for (const text of [RENAME_SESSION_OUTSIDE_TMUX, RENAME_SESSION_REMOTE_UNAVAILABLE, RENAME_SESSION_UNKNOWN]) {
			expect(CJK.test(text), text).toBe(false);
		}
	});

	it('a tmux row whose session name is known can be renamed (with a Background attached, a `claude agents` pane, a Codex row too)', () => {
		for (const r of RENAMABLE) {
			expect(agentRenameState(r), r.key).toEqual({ enabled: true, reason: null });
			expect(agentRenameState(r, { remote: false }), r.key).toEqual({ enabled: true, reason: null });
		}
	});

	it('a row outside tmux (Background, Outside tmux, another app, Vellis, Other) is greyed with RENAME_SESSION_OUTSIDE_TMUX', () => {
		for (const r of OUTSIDE_TMUX) {
			expect(agentRenameState(r), r.key).toEqual({ enabled: false, reason: RENAME_SESSION_OUTSIDE_TMUX });
		}
	});

	it('a tmux row without a session name is greyed with RENAME_SESSION_UNKNOWN', () => {
		for (const r of TMUX_UNKNOWN) {
			expect(agentRenameState(r), r.key).toEqual({ enabled: false, reason: RENAME_SESSION_UNKNOWN });
		}
	});

	it('every row of another machine (the Agents window\'s remote machines, an ssh root\'s panel) is greyed with RENAME_SESSION_REMOTE_UNAVAILABLE (stage 2)', () => {
		for (const r of ALL) {
			expect(agentRenameState(r, { remote: true }), r.key).toEqual({ enabled: false, reason: RENAME_SESSION_REMOTE_UNAVAILABLE });
		}
	});

	it('agentRowTmuxSession: the tmux session name the input starts with (not the agent\'s name)', () => {
		expect(agentRowTmuxSession(TMUX)).toBe('coo');
		expect(agentRowTmuxSession(TMUX_BG)).toBe('vellis-4');
		expect(agentRowTmuxSession(TMUX_BG_VIEW)).toBe('vellis-5');
		expect(agentRowTmuxSession(TMUX_CODEX)).toBe('codex-work');
		for (const r of [...TMUX_UNKNOWN, ...OUTSIDE_TMUX]) expect(agentRowTmuxSession(r), r.key).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// AC-116-5: 送らなかったときの 1 行(契約6)
// ---------------------------------------------------------------------------

const RUST_TMUX_MOD = resolve(__dirname, '../../../src-tauri/src/tmux/mod.rs');

describe('AC-116-5: the one line when Claude Code was not renamed', () => {
	it('the event name is Rust\'s TMUX_CLAUDE_RENAME_HELD_EVENT', () => {
		expect(TMUX_CLAUDE_RENAME_HELD_EVENT).toBe('tmux_claude_rename_held');
		const rust = existsSync(RUST_TMUX_MOD) ? readFileSync(RUST_TMUX_MOD, 'utf8') : '';
		const m = rust.match(/pub const TMUX_CLAUDE_RENAME_HELD_EVENT: &str = "([^"]*)";/);
		expect(m?.[1], 'src-tauri/src/tmux/mod.rs defines the same name').toBe(TMUX_CLAUDE_RENAME_HELD_EVENT);
	});

	it('three English sentences, each about Claude Code, all different', () => {
		const texts = [CLAUDE_RENAME_HELD_BUSY, CLAUDE_RENAME_HELD_DRAFT, CLAUDE_RENAME_HELD_UNCONFIRMED];
		for (const text of texts) {
			expect(typeof text).toBe('string');
			expect(text.trim().length, text).toBeGreaterThan(0);
			expect(text, text).toContain('Claude Code');
			expect(CJK.test(text), text).toBe(false);
			expect(text.includes('\n'), 'one line').toBe(false);
		}
		expect(new Set(texts).size).toBe(3);
	});

	it('it stays a few seconds', () => {
		expect(CLAUDE_RENAME_HELD_MS).toBeGreaterThanOrEqual(3000);
		expect(CLAUDE_RENAME_HELD_MS).toBeLessThanOrEqual(10000);
	});

	const pane = (id: string, reason: string) => ({ pane: id, reason }) as ClaudeRenameHeldPane;

	it('nothing held → no line', () => {
		expect(claudeRenameHeldMessage([])).toBeNull();
		expect(claudeRenameHeldMessage(null)).toBeNull();
		expect(claudeRenameHeldMessage(undefined)).toBeNull();
	});

	it('one reason → its sentence (busy = working or waiting for something; draft; unconfirmed)', () => {
		expect(claudeRenameHeldMessage([pane('%1', 'busy')])).toBe(CLAUDE_RENAME_HELD_BUSY);
		expect(claudeRenameHeldMessage([pane('%1', 'draft')])).toBe(CLAUDE_RENAME_HELD_DRAFT);
		expect(claudeRenameHeldMessage([pane('%1', 'unconfirmed')])).toBe(CLAUDE_RENAME_HELD_UNCONFIRMED);
	});

	it('several panes, several reasons → one line: busy before draft before unconfirmed, whatever the order', () => {
		expect(claudeRenameHeldMessage([pane('%1', 'unconfirmed'), pane('%2', 'draft'), pane('%3', 'busy')])).toBe(CLAUDE_RENAME_HELD_BUSY);
		expect(claudeRenameHeldMessage([pane('%1', 'busy'), pane('%2', 'draft')])).toBe(CLAUDE_RENAME_HELD_BUSY);
		expect(claudeRenameHeldMessage([pane('%1', 'unconfirmed'), pane('%2', 'draft')])).toBe(CLAUDE_RENAME_HELD_DRAFT);
		expect(claudeRenameHeldMessage([pane('%1', 'draft'), pane('%2', 'unconfirmed')])).toBe(CLAUDE_RENAME_HELD_DRAFT);
		expect(claudeRenameHeldMessage([pane('%1', 'unconfirmed'), pane('%2', 'unconfirmed')])).toBe(CLAUDE_RENAME_HELD_UNCONFIRMED);
	});

	it('a reason it does not know counts as unconfirmed', () => {
		expect(claudeRenameHeldMessage([pane('%1', 'something-new')])).toBe(CLAUDE_RENAME_HELD_UNCONFIRMED);
		expect(claudeRenameHeldMessage([pane('%1', 'something-new'), pane('%2', 'draft')])).toBe(CLAUDE_RENAME_HELD_DRAFT);
	});
});
