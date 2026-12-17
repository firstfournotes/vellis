/**
 * 要件109(Claude Code の Background のデーモンの作りを踏まえ、tmux のパネルと Agents のパネル・Agents の窓の表示を食い違わないようにする)
 * ステージ1(手元の窓)周回2 の受け入れテスト — 画面の側の純関数と型(unit プロジェクト)。
 * 正本= docs/requirements/req-109.md 契約1・2・3・(e)・(g) / AC-109-1・2・3。Rust の側(行の形と押下)は src-tauri/tests/acceptance_req109a.rs(周回1)。
 * 部品の描き方は src/components/AgentSessionsPanel.req109.wiring.test.ts(Agents のパネル)と
 * src/components/agents/AgentsWindowView.req109.wiring.test.ts(Agents の窓)。
 *
 * ## Rust が出す JSON(周回1 で済み。acceptance_req109a.rs の「実装への契約」1)
 * - 付いている Background の行: `origin = { place: 'tmux', tty, session, background_id, pane_pid }`(名前・状態はセッションのもの)
 * - どのペインからも付いていない、この Mac の Background の行: `origin = { place: 'background', tty, outside_tmux: true }`
 *   (リモートの Background の行は `outside_tmux` のキーが無いまま=要件108。ステージ2 まで印を出さない)
 * - 付いている先が分からない `claude agents` のペインの行: `name = 'agent view'`・`origin = { place: 'tmux', tty, session }`・
 *   `status = { kind: 'no_state' }`・`display = { symbol: '', label: '', detail: null }`(Rust の rank は 5=Unknown(4)より下・待ちに数えない)
 *
 * ## 実装への契約(test-writer 2026-12-13 周回2。implementer はこれに従う)
 * `src/lib/agents/snapshot.ts`:
 * ```ts
 * export type Origin =
 *   | { place: 'vellis'; … }                                                    // 今のまま
 *   | { place: 'tmux'; tty: string | null; session?: string | null; background_id?: string; pane_pid?: number }
 *   | { place: 'app'; … }                                                       // 今のまま
 *   | { place: 'background'; tty: string | null; outside_tmux?: boolean }
 *   | { place: 'other'; … };                                                    // 今のまま
 * export const OUTSIDE_TMUX_MARK = 'Outside tmux';
 * export const OUTSIDE_TMUX_HINT =
 *   'Not attached in tmux. Claude Code stops this session after a while with nothing attached. Click to attach it in a new tmux session.';
 * export function isOutsideTmux(origin: Origin): boolean;  // place が 'background' で outside_tmux がちょうど true のときだけ真
 * ```
 * - `rowPlaceText(origin)`(Agents の窓の場所の欄・Copy の文): tmux の行に `background_id`(空でない)があれば、セッション名の後に
 *   ` · Background` を入れる= `tmux · <session> · Background · <tty>`(tty が無ければ `tmux · <session> · Background`)。
 *   ほかの行(`background_id` の無い tmux の行・Background の行=`outside_tmux` があっても)は今のまま
 * - `placeTitle` は今のまま(付いている行は 'tmux'・付いていない行は 'Background')
 *
 * `src/lib/agents/agent-panel.ts`:
 * - `agentPanelPlace(origin)`(Agents のパネルの場所の欄): tmux の行に `background_id`(空でない)とセッション名があれば
 *   `tmux: <session> · Background`。ほかは今のまま(`outside_tmux` の行も 'Background'。印は場所の欄の文字に混ぜず、別の要素で出す=部品のテスト)
 * - `agentPanelRank({ kind: 'no_state' })` は 5(Rust の rank と同じ。待ち 0・作業中 1・完了 2・待機 3・不明と知らない kind 4 は今のまま)
 * - `sortAgentPanelRows` は今のまま(rank → 始めた時刻の新しい順 → 来た順)。no_state の行は Unknown の行より下に来る
 *
 * `RowStatus` の `kind` は `string` のまま(`{ kind: 'no_state' }` は今の型で書ける。和の型にはしない=判断の記録)。
 *
 * ## 赤の源
 * - `OUTSIDE_TMUX_MARK`・`OUTSIDE_TMUX_HINT`・`isOutsideTmux` が無い(実行では undefined で値の比べが赤・`pnpm check` も赤)
 * - `Origin` に `background_id`・`pane_pid`・`outside_tmux` が無いので、下の型付きの値の書き方が `pnpm check` で赤(余分なプロパティ)
 * - `agentPanelPlace` が `tmux: vellis-1`・`rowPlaceText` が `tmux · vellis-1 · ttys003` を返す(` · Background` が無い)
 * - `agentPanelRank({ kind: 'no_state' })` が 4(知らない kind)で、Unknown の行と同じ組になり来た順で上に並ぶ
 * 今も緑のもの(変えないことの守り): 今の形の行の場所の欄・待ちの数・状態の色・agentPanelRowView の記号と文字(Rust の display をそのまま使う)。
 *
 * ## 判断の記録(test-writer 2026-12-13 周回2)
 * - Agents のパネルの場所の欄は受け入れ基準の字句どおり `tmux: <セッション名> · Background`
 * - Agents の窓の場所の欄は、その面の書き方(場所の名前 · セッション名 · tty。区切りは ` · `)に合わせて `tmux · <セッション名> · Background · <tty>`
 *   にした。迷った点=` · Background` を末尾(tty の後)に添えるか、セッション名の直後に入れるか。選んだ案=セッション名の直後。理由=
 *   (1) 受け入れ基準の `<セッション名> · Background` の並びが両方の面で同じになる (2) 窓のほかの行は、どれも tty が最後(`iTerm · ttys004`・
 *   `Other · ttys008`)で、その決まりを崩さない
 * - 付いていない行の印と説明は英語の UI(要件51)に合わせて `Outside tmux` と上の文にした(試用での確認項目 2 で見てもらう)。説明は
 *   (g) の 2 つ(付いていないとしばらくして止まる・押すと tmux で付く)をそのまま英語にした。止まるまでの時間は版で変わる(8 時間・約 1 時間)ので書かない
 * - 付いていない行の場所の欄の文字は 'Background' のまま(印は別の要素)。今の 'Background' を固定している要件94・102 のテストを変えずに済み、
 *   リモートの行(キー無し)との違いは印の有無だけになる
 * - `outside_tmux` が false の行は印を出さない(Rust は true しか出さないが、キーの値で決める)
 * - 状態なしの色は待機・不明と同じ `--color-text-secondary`(statusColorToken の既定。文字は出ないので色は見えないが、待ちの色にしない)
 */
import { describe, expect, it } from 'vitest';
import { agentPanelPlace, agentPanelRank, agentPanelRowView, sortAgentPanelRows } from './agent-panel';
import {
	OUTSIDE_TMUX_HINT,
	OUTSIDE_TMUX_MARK,
	isOutsideTmux,
	machineRoots,
	placeTitle,
	rootHeading,
	rowPlaceText,
	type AgentRow,
	type MachineGroup,
	type Origin,
	type RowStatus
} from './snapshot';
import { statusColorToken } from './status-color';
import { CJK } from '$lib/cjk.testkit';

const DOT = '·';
const NOW = 1_796_800_000_000;

// --- Rust が出す形(acceptance_req109a.rs の契約1)。型が新しい形を知らなければ `pnpm check` が赤 ---------------------------
const ATTACHED: Origin = { place: 'tmux', tty: 'ttys003', session: 'vellis-1', background_id: '029608b3', pane_pid: 51234 };
const ATTACHED_NO_TTY: Origin = { place: 'tmux', tty: null, session: 'vellis-1', background_id: '029608b3', pane_pid: 51234 };
const ATTACHED_SPACED: Origin = { place: 'tmux', tty: 'ttys009', session: 'my session', background_id: 'd14cba8b', pane_pid: 777 };
const OUTSIDE: Origin = { place: 'background', tty: null, outside_tmux: true };
const OUTSIDE_WITH_TTY: Origin = { place: 'background', tty: 'ttys010', outside_tmux: true };
const OUTSIDE_FALSE: Origin = { place: 'background', tty: null, outside_tmux: false };
/** リモートの Background の行(要件108)・前からの形: `outside_tmux` のキーが無い。 */
const BACKGROUND_PLAIN: Origin = { place: 'background', tty: null };
/** `agent view` の行の場所(ふつうの tmux の行と同じ形)。 */
const AGENT_VIEW_ORIGIN: Origin = { place: 'tmux', tty: 'ttys012', session: 'vellis-3' };
const TMUX_PLAIN: Origin = { place: 'tmux', tty: 'ttys031', session: 'coo' };
const VELLIS: Origin = { place: 'vellis', session_id: 1, label: 'main', root_name: 'product-vellis', tab_title: 'Terminal' };
const ITERM: Origin = { place: 'app', name: 'iTerm', tty: 'ttys004' };
const OTHER: Origin = { place: 'other', tty: 'ttys008' };

const NO_STATE: RowStatus = { kind: 'no_state' };

function row(key: string, over: Partial<AgentRow> = {}): AgentRow {
	return {
		key,
		kind: 'claude',
		origin: TMUX_PLAIN,
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name: key,
		cwd: '~/ffn/works/product-vellis',
		session_id: null,
		pid: 4100,
		started_at_ms: NOW - 900_000,
		changed_at_ms: NOW - 60_000,
		msg: null,
		children: [],
		active_children: 0,
		usage: null,
		...over
	};
}

/** Rust が出す `agent view` の行(acceptance_req109a.rs の契約2: 状態なし・名前 'agent view'・始めた時刻なし)。 */
const AGENT_VIEW = row('pid:7001', {
	origin: AGENT_VIEW_ORIGIN,
	status: NO_STATE,
	display: { symbol: '', label: '', detail: null },
	name: 'agent view',
	session_id: null,
	pid: 7001,
	started_at_ms: null
});

describe('契約1・3: TS の Origin は Rust の新しい形を受ける(型は pnpm check で見る)', () => {
	it('付いている Background の行は tmux の行・付いていない行は Background の行(場所の名前は今のまま)', () => {
		expect(placeTitle(ATTACHED)).toBe('tmux');
		expect(placeTitle(ATTACHED_NO_TTY)).toBe('tmux');
		expect(placeTitle(OUTSIDE)).toBe('Background');
		expect(placeTitle(BACKGROUND_PLAIN)).toBe('Background');
	});

	it('付いている行の鍵(background_id・pane_pid)と付いていない行の印(outside_tmux)を型のまま読める', () => {
		if (ATTACHED.place !== 'tmux') throw new Error('fixture');
		expect(ATTACHED.background_id).toBe('029608b3');
		expect(ATTACHED.pane_pid).toBe(51234);
		if (OUTSIDE.place !== 'background') throw new Error('fixture');
		expect(OUTSIDE.outside_tmux).toBe(true);
	});
});

describe('AC-109-1・(e): Agents のパネルの場所の欄= `tmux: <セッション名> · Background`', () => {
	it('付いている Background の行', () => {
		expect(agentPanelPlace(ATTACHED)).toBe(`tmux: vellis-1 ${DOT} Background`);
		expect(agentPanelPlace(ATTACHED_NO_TTY), 'tty が無くても同じ').toBe(`tmux: vellis-1 ${DOT} Background`);
		expect(agentPanelPlace(ATTACHED_SPACED), '空白を含む名前もそのまま').toBe(`tmux: my session ${DOT} Background`);
	});

	it('agentPanelRowView の place も同じ(名前・状態はセッションのもの= Rust の行のまま)', () => {
		const view = agentPanelRowView(
			row('pid:61001', {
				origin: ATTACHED,
				status: { kind: 'working' },
				display: { symbol: '●', label: 'Working', detail: null },
				name: 'Merge the rules PR'
			}),
			'~/ffn/works/product-vellis'
		);
		expect(view.place).toBe(`tmux: vellis-1 ${DOT} Background`);
		expect(view.name).toBe('Merge the rules PR');
		expect(view.symbol).toBe('●');
		expect(view.label).toBe('Working');
	});

	it('変えない: ふつうの tmux の行・agent view の行は `tmux: <名前>`、Background の行は `Background`(付いていない印は場所の文字に混ぜない)', () => {
		expect(agentPanelPlace(TMUX_PLAIN)).toBe('tmux: coo');
		expect(agentPanelPlace(AGENT_VIEW_ORIGIN)).toBe('tmux: vellis-3');
		expect(agentPanelPlace(BACKGROUND_PLAIN)).toBe('Background');
		expect(agentPanelPlace(OUTSIDE)).toBe('Background');
		expect(agentPanelPlace(VELLIS)).toBe('Vellis');
		expect(agentPanelPlace(ITERM)).toBe('iTerm');
		for (const origin of [TMUX_PLAIN, AGENT_VIEW_ORIGIN, BACKGROUND_PLAIN, OUTSIDE, VELLIS, ITERM, OTHER]) {
			expect(agentPanelPlace(origin), JSON.stringify(origin)).not.toContain(`${DOT} Background`);
		}
	});
});

describe('AC-109-1・(e): Agents の窓の場所の欄= `tmux · <セッション名> · Background · <tty>`(窓の書き方に合わせる)', () => {
	it('付いている Background の行: セッション名の直後に ` · Background`、tty は最後', () => {
		expect(rowPlaceText(ATTACHED)).toBe(`tmux ${DOT} vellis-1 ${DOT} Background ${DOT} ttys003`);
		expect(rowPlaceText(ATTACHED_NO_TTY)).toBe(`tmux ${DOT} vellis-1 ${DOT} Background`);
		expect(rowPlaceText(ATTACHED_SPACED)).toBe(`tmux ${DOT} my session ${DOT} Background ${DOT} ttys009`);
	});

	it('変えない: ふつうの tmux の行・agent view の行・Background の行(付いていない印があっても)・ほかの場所', () => {
		expect(rowPlaceText(TMUX_PLAIN)).toBe(`tmux ${DOT} coo ${DOT} ttys031`);
		expect(rowPlaceText(AGENT_VIEW_ORIGIN)).toBe(`tmux ${DOT} vellis-3 ${DOT} ttys012`);
		expect(rowPlaceText(BACKGROUND_PLAIN)).toBe('Background');
		expect(rowPlaceText(OUTSIDE)).toBe('Background');
		expect(rowPlaceText(OUTSIDE_WITH_TTY)).toBe(`Background ${DOT} ttys010`);
		expect(rowPlaceText(VELLIS)).toBe(`Vellis ${DOT} product-vellis › Terminal`);
		expect(rowPlaceText(ITERM)).toBe(`iTerm ${DOT} ttys004`);
		expect(rowPlaceText(OTHER)).toBe(`Other ${DOT} ttys008`);
	});
});

describe('AC-109-3・(g): 付いていない Background の行の印と説明', () => {
	it('isOutsideTmux: outside_tmux がちょうど true の Background の行だけ', () => {
		expect(isOutsideTmux(OUTSIDE)).toBe(true);
		expect(isOutsideTmux(OUTSIDE_WITH_TTY)).toBe(true);
		expect(isOutsideTmux(OUTSIDE_FALSE), 'false の行').toBe(false);
		expect(isOutsideTmux(BACKGROUND_PLAIN), 'キーの無い行(リモート=要件108。ステージ2 まで出さない)').toBe(false);
		expect(isOutsideTmux(ATTACHED), '付いている行').toBe(false);
		expect(isOutsideTmux(AGENT_VIEW_ORIGIN)).toBe(false);
		expect(isOutsideTmux(TMUX_PLAIN)).toBe(false);
		expect(isOutsideTmux(VELLIS)).toBe(false);
		expect(isOutsideTmux(ITERM)).toBe(false);
		expect(isOutsideTmux(OTHER)).toBe(false);
	});

	it('印の文字と、マウスを当てたときの説明(英語の UI・文言を固定)', () => {
		expect(OUTSIDE_TMUX_MARK).toBe('Outside tmux');
		expect(OUTSIDE_TMUX_HINT).toBe(
			'Not attached in tmux. Claude Code stops this session after a while with nothing attached. Click to attach it in a new tmux session.'
		);
		expect(CJK.test(OUTSIDE_TMUX_MARK)).toBe(false);
		expect(CJK.test(OUTSIDE_TMUX_HINT)).toBe(false);
	});

	it('説明は (g) の 2 つを言う: 付いていないとしばらくして止まる・押すと tmux で付く', () => {
		expect(OUTSIDE_TMUX_HINT).toMatch(/stops this session after a while/);
		expect(OUTSIDE_TMUX_HINT).toMatch(/Click to attach it in a new tmux session/);
	});
});

describe('契約2: agent view の行(状態なし)', () => {
	it('並びの rank は 5(Rust と同じ)。待ち・作業中・完了・待機・不明のどれより下', () => {
		expect(agentPanelRank(NO_STATE)).toBe(5);
		for (const kind of ['needs_permission', 'needs_answer', 'sign_in_required', 'needs_you', 'working', 'done', 'error', 'idle', 'unknown']) {
			expect(agentPanelRank(NO_STATE), kind).toBeGreaterThan(agentPanelRank({ kind }));
		}
		expect(agentPanelRank({ kind: 'future_state' }), '知らない kind は今のまま 4').toBe(4);
	});

	it('Idle・Unknown の行より上に並ばない(来た順で先でも)', () => {
		const unknown = row('pid:5200', {
			status: { kind: 'unknown' },
			display: { symbol: '?', label: 'Unknown', detail: null },
			started_at_ms: null
		});
		const idle = row('pid:4101', { started_at_ms: NOW - 3_600_000 });
		const working = row('pid:4102', {
			status: { kind: 'working' },
			display: { symbol: '●', label: 'Working', detail: null },
			started_at_ms: NOW - 7_200_000
		});
		const sorted = sortAgentPanelRows([AGENT_VIEW, unknown, idle, working]);
		expect(sorted.map((r) => r.key)).toEqual(['pid:4102', 'pid:4101', 'pid:5200', 'pid:7001']);
	});

	it('1 行の中身: 記号も文字も出さない・名前は agent view・場所はそのペインの tmux のセッション・待ちの色にしない', () => {
		const view = agentPanelRowView(AGENT_VIEW, '~/ffn/works/product-vellis');
		expect(view.symbol).toBe('');
		expect(view.label).toBe('');
		expect(view.detail).toBeNull();
		expect(view.name).toBe('agent view');
		expect(view.kind).toBe('Claude Code');
		expect(view.place).toBe('tmux: vellis-3');
		expect(view.colorToken).toBe(statusColorToken({ kind: 'idle' }));
	});

	it('待ちの数に入れない(root の組の数え方)', () => {
		const pv = { path: '/Users/me/ffn/works/product-vellis', display_path: '~/ffn/works/product-vellis' };
		const machine: MachineGroup = {
			name: 'This Mac',
			remote: null,
			places: [
				{
					kind: { kind: 'tmux' },
					title: 'tmux',
					waiting: 0,
					rows: [{ ...AGENT_VIEW, root: pv }, row('pid:4101', { root: pv })]
				}
			]
		};
		const [group] = machineRoots(machine);
		expect(group.rows.map((r) => r.key)).toEqual(['pid:7001', 'pid:4101']);
		expect(group.waiting).toBe(0);
		expect(rootHeading(group)).toBe('product-vellis (2)');
	});
});
