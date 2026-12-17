/**
 * 要件113(セッションの名前を、中で動く Claude Code のセッションの名前にも付ける)ステージ1(手元の窓)の受け入れテスト —
 * 契約7・AC-113-5 の出し方の純関数(unit プロジェクト)。正本= docs/requirements/req-113.md 起案時判断 (g)・契約7。
 * 部品の描き方は src/components/agents/AgentsWindowView.req113.wiring.test.ts(Agents の窓)と
 * src/components/AgentSessionsPanel.req113.wiring.test.ts(Agents のパネル)。Rust の側は src-tauri/tests/acceptance_req113a.rs・req113b.rs。
 *
 * ## 実装への契約(test-writer 2026-12-14。implementer はこれに従う)
 * tmux のセッション名とエージェントの名前(行の `name` = `claude agents --json` の name)の両方を持つ行=場所が tmux で `session` のある行
 * (ふつうの tmux のペインの Claude Code・Codex の行、付いている Background の行= `tmux · <session> · Background`、agent view の行)に当てる。
 * - 2 つが**同じ文字列**(そのまま比べる。大文字と小文字も区別する)なら、名前は 1 回だけ出す: 名前の欄(エージェントの名前)はそのまま、
 *   場所の欄からセッション名を除く
 *   - `src/lib/agents/snapshot.ts`: `rowPlaceText(origin: Origin, agentName?: string | null): string`(2 つ目の引数を足す。省くと今のまま)。
 *     同じなら `tmux · <tty>`・付いている Background の行は `tmux · Background · <tty>`(tty が無ければ `tmux`・`tmux · Background`)
 *   - `src/lib/agents/agent-panel.ts`: `agentPanelPlace(origin: Origin, agentName?: string | null): string`(同じく)。同じなら `tmux`・
 *     付いている Background の行は `tmux · Background`。`agentPanelRowView(row, rootDisplay).place` は `agentPanelPlace(row.origin, row.name)`
 * - 違うときは今のまま(名前の欄にエージェントの名前・場所の欄に tmux の名前= 2 つとも出る=エージェントの名前を添える)
 * - tmux でない行(Vellis・Background・ほかのアプリ)・セッション名の分からない tmux の行は今のまま
 * - Agents の窓は場所の欄 `agent-place-<key>` を `rowPlaceText(row.origin, row.name)` で出す(部品のテスト)。Copy の文は固定しない
 *
 * ## 赤の源
 * `rowPlaceText`・`agentPanelPlace` が 2 つ目の引数を見ず、名前が同じでも場所の欄にセッション名が出る。
 * 違うとき・tmux でない行・引数を省いたとき(今のまま)の期待は今も緑(変えないことの守り)。
 *
 * ## 判断の記録(test-writer 2026-12-14)
 * - Agents の窓・パネルの行は、名前の欄が主(エージェントの名前)で、tmux の名前は場所の欄にある。「同じなら 1 回だけ」は、名前の欄を
 *   残して場所の欄からセッション名を除く形にした(名前の欄を空にすると、ほかの行と並びが崩れるため)。「違うときだけ添える」は、今の
 *   出し方(名前の欄と場所の欄に 1 つずつ)がそのまま当たる
 * - 比べ方は文字列の完全一致(前後の空白も直さない)。Vellis が付ける名前は tmux の名前そのもの(契約1)なので、完全一致で足りる
 * - 付いている Background の行(要件109)の ` · Background` は、名前を除いても残す(場所の種類の印なので)
 */
import { describe, expect, it } from 'vitest';

import { agentPanelPlace, agentPanelRowView } from './agent-panel';
import { rowPlaceText, type AgentRow, type Origin } from './snapshot';

const DOT = '·';
const NOW = 1_796_800_000_000;

function row(key: string, origin: Origin, name: string): AgentRow {
	return {
		key,
		kind: 'claude',
		origin,
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name,
		cwd: '~/ffn/works/product-vellis',
		session_id: null,
		pid: 4100,
		started_at_ms: NOW - 900_000,
		changed_at_ms: NOW - 60_000,
		msg: null,
		children: [],
		active_children: 0,
		usage: null,
		root: null,
	} as AgentRow;
}

const TMUX: Origin = { place: 'tmux', tty: 'ttys003', session: 'vellis-2' };
const TMUX_NO_TTY: Origin = { place: 'tmux', tty: null, session: 'vellis-2' };
const ATTACHED: Origin = { place: 'tmux', tty: 'ttys012', session: 'nightly', background_id: '7c1d22aa', pane_pid: 51234 };
const ATTACHED_NO_TTY: Origin = { place: 'tmux', tty: null, session: 'nightly', background_id: '7c1d22aa', pane_pid: 51234 };

describe('AC-113-5 Agents の窓の場所の欄(rowPlaceText): 名前が同じなら 1 回だけ', () => {
	it('同じ: 場所の欄にセッション名を出さない(名前の欄に 1 回)', () => {
		expect(rowPlaceText(TMUX, 'vellis-2')).toBe(`tmux ${DOT} ttys003`);
		expect(rowPlaceText(TMUX_NO_TTY, 'vellis-2')).toBe('tmux');
	});

	it('同じ・付いている Background の行: ` · Background` は残す', () => {
		expect(rowPlaceText(ATTACHED, 'nightly')).toBe(`tmux ${DOT} Background ${DOT} ttys012`);
		expect(rowPlaceText(ATTACHED_NO_TTY, 'nightly')).toBe(`tmux ${DOT} Background`);
	});

	it('違う: 今のまま(場所の欄に tmux の名前・名前の欄にエージェントの名前=添える)', () => {
		expect(rowPlaceText(TMUX, '前回のループコマンド')).toBe(`tmux ${DOT} vellis-2 ${DOT} ttys003`);
		expect(rowPlaceText(ATTACHED, 'Merge the rules PR')).toBe(`tmux ${DOT} nightly ${DOT} Background ${DOT} ttys012`);
		expect(rowPlaceText(TMUX, 'Vellis-2'), 'case counts').toBe(`tmux ${DOT} vellis-2 ${DOT} ttys003`);
		expect(rowPlaceText(TMUX, 'vellis'), 'a prefix is not the same').toBe(`tmux ${DOT} vellis-2 ${DOT} ttys003`);
		expect(rowPlaceText(TMUX, 'vellis-2-x')).toBe(`tmux ${DOT} vellis-2 ${DOT} ttys003`);
	});

	it('名前を渡さない・空のとき・tmux でない行は今のまま', () => {
		expect(rowPlaceText(TMUX)).toBe(`tmux ${DOT} vellis-2 ${DOT} ttys003`);
		expect(rowPlaceText(TMUX, null)).toBe(`tmux ${DOT} vellis-2 ${DOT} ttys003`);
		expect(rowPlaceText(TMUX, '')).toBe(`tmux ${DOT} vellis-2 ${DOT} ttys003`);
		expect(rowPlaceText({ place: 'tmux', tty: 'ttys009', session: null }, 'vellis-2')).toBe(`tmux ${DOT} ttys009`);
		const vellis: Origin = { place: 'vellis', session_id: 7, label: 'main', root_name: 'vellis-2', tab_title: 'vellis-2' };
		expect(rowPlaceText(vellis, 'vellis-2')).toBe(`Vellis ${DOT} vellis-2 › vellis-2`);
		expect(rowPlaceText({ place: 'background', tty: null, outside_tmux: true }, 'nightly')).toBe('Background');
		expect(rowPlaceText({ place: 'app', name: 'iTerm', tty: 'ttys004' }, 'iTerm')).toBe(`iTerm ${DOT} ttys004`);
	});
});

describe('AC-113-5 Agents のパネルの場所の欄(agentPanelPlace・agentPanelRowView): 名前が同じなら 1 回だけ', () => {
	it('同じ: `tmux`(付いている Background の行は `tmux · Background`)', () => {
		expect(agentPanelPlace(TMUX, 'vellis-2')).toBe('tmux');
		expect(agentPanelPlace(ATTACHED, 'nightly')).toBe(`tmux ${DOT} Background`);
	});

	it('違う・名前を渡さない: 今のまま `tmux: <session>`', () => {
		expect(agentPanelPlace(TMUX, '前回のループコマンド')).toBe('tmux: vellis-2');
		expect(agentPanelPlace(ATTACHED, 'Merge the rules PR')).toBe(`tmux: nightly ${DOT} Background`);
		expect(agentPanelPlace(TMUX)).toBe('tmux: vellis-2');
		expect(agentPanelPlace(TMUX, 'Vellis-2')).toBe('tmux: vellis-2');
	});

	it('行の見え方: 名前の欄は 1 回・場所の欄に同じ名前を繰り返さない', () => {
		const same = agentPanelRowView(row('pid:1', TMUX, 'vellis-2'), '~/ffn/works/product-vellis');
		expect(same.name).toBe('vellis-2');
		expect(same.place).toBe('tmux');
		const sameBg = agentPanelRowView(row('pid:2', ATTACHED, 'nightly'), '~/ffn/works/product-vellis');
		expect(sameBg.name).toBe('nightly');
		expect(sameBg.place).toBe(`tmux ${DOT} Background`);
		const differ = agentPanelRowView(row('pid:3', { place: 'tmux', tty: 'ttys004', session: 'vellis-dev-loop' }, '前回のループコマンド'), '~/x');
		expect(differ.name).toBe('前回のループコマンド');
		expect(differ.place, 'the tmux name stays beside the agent name').toBe('tmux: vellis-dev-loop');
	});

	it('Codex の行も同じ決まり(同じなら 1 回)', () => {
		const codex = { ...row('pid:4', TMUX, 'vellis-2'), kind: 'codex' } as AgentRow;
		expect(agentPanelRowView(codex, '~/x').place).toBe('tmux');
	});
});
