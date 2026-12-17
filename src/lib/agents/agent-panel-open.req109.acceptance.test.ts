/**
 * 要件109 ステージ1 周回2 の受け入れテスト — `openAgentRow`(Agents のパネルの行の押下と、Agents の窓から渡された行の「同じ関数」)の答えの道
 * (docs/requirements/req-109.md 契約1・2・4 / AC-109-4 のページの側。unit プロジェクト)。
 *
 * 周回1(acceptance_req109a.rs の「実装への契約」4)で、手元の root の `agent_panel_open` は、付いていない Background の行を押したとき
 * root のフォルダに tmux のセッションを作って `{ action: 'tmux', session: <名前> }` を答える(手元では `attach` を答えない)。
 * ページはそれを、ふつうの tmux の行と同じ道(onOpenTmux(session, detachOthers) → +page の openTmuxTabOn / openTmuxTab)で開く。
 * 付いている Background の行・agent view の行も、Rust の答えは tmux の行と同じ `tmux`。
 * `attach` の答えの道はリモートの行(要件108。ステージ2 まで今のまま)のために残る。
 *
 * ## 赤の源
 * なし(この道は要件102・103・108 の配線で前からある)。要件109 で行き先が変わったあとも、tmux の答えが host なしで
 * onOpenTmux(session, false) の 2 つの引数だけで開き、onOpenAttach に回らないことの守り。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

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

beforeEach(() => {
	invoke.mockClear();
	respond = () => ({ action: 'shown' });
});

describe('AC-109-4: 付いていない Background の行を押す → Rust が作った tmux のセッションを tmux の行と同じ道で開く', () => {
	it('答え { action: tmux, session }(host なし)→ onOpenTmux(session, false) の 2 つの引数だけ・ほかの口は呼ばない', async () => {
		respond = () => ({ action: 'tmux', session: 'product-vellis-2' });
		const h = handlers();
		await openAgentRow('pid:45898', false, h.all);
		expect(invoke).toHaveBeenCalledTimes(1);
		expect(invoke).toHaveBeenCalledWith('agent_panel_open', { key: 'pid:45898' });
		expect(h.onOpenTmux.mock.calls).toEqual([['product-vellis-2', false]]);
		expect(h.onOpenAttach).not.toHaveBeenCalled();
		expect(h.onNotice).not.toHaveBeenCalled();
		expect(h.onNothing).not.toHaveBeenCalled();
	});

	it('付いている Background の行・agent view の行(答え tmux)も同じ。Open and Detach Others は detachOthers=true のまま渡る', async () => {
		respond = () => ({ action: 'tmux', session: 'vellis-1' });
		const h = handlers();
		await openAgentRow('pid:61001', true, h.all);
		expect(h.onOpenTmux.mock.calls).toEqual([['vellis-1', true]]);
		expect(h.onOpenAttach).not.toHaveBeenCalled();
	});

	it('リモートの Background の行(要件108。ステージ2 まで今のまま): 答え attach(host 付き)→ onOpenAttach(id, name)', async () => {
		respond = () => ({ action: 'attach', id: 'd14cba8b', name: 'nightly', host: 'mac-mini' });
		const h = handlers();
		await openAgentRow('remote:mac-mini:bg:nightly', false, h.all);
		expect(h.onOpenAttach.mock.calls).toEqual([['d14cba8b', 'nightly']]);
		expect(h.onOpenTmux).not.toHaveBeenCalled();
	});
});
