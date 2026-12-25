/**
 * 要件110 ステージ1 周回2(画面の側)の受け入れテスト — 行の右クリックの End Session… を決める・確かめる・終わらせる「同じ関数」
 * (docs/requirements/req-110.md 契約1・2・3〜8 の画面の側 / AC-110-1・2・6 と AC-110-3〜5 の画面の側。unit プロジェクト)。
 * 部品の配線は src/components/AgentSessionsPanel.req110.wiring.test.ts・src/components/agents/AgentsWindowView.req110.wiring.test.ts・
 * src/components/agents/AgentsWindowPage.req110.wiring.test.ts・src/components/TmuxPanel.req110.wiring.test.ts。Rust の側は
 * src-tauri/tests/acceptance_req110a.rs(周回1)・acceptance_req110b.rs(Open and Detach Others の道・capability)。
 *
 * ## 実装への契約(test-writer 2026-12-14 周回2。implementer はこれに従う)
 *
 * ### `src/lib/agents/agent-end.ts`(新しいファイル。Agents のパネルと Agents の窓の両方が使う=契約1「動きはパネルと同じ関数」)
 * ```ts
 * export const END_AGENT_SESSION_TITLE = 'End Agent Session?';                 // 確かめのシートの題
 * export const END_SESSION_REMOTE_UNAVAILABLE = 'Ending a session on another machine is not available yet.'; // ステージ2 までのリモートの理由
 *   (ステージ2 で廃した= req-110.md 契約9。リモートの行も手元と同じ決まり。この節の `options.remote` の行は当時のもの。今の決まりは
 *   agent-end.req110s2.acceptance.test.ts)
 * export function cannotEndMessage(place: string): string;   // `Running in ${place} — it can't be ended here.`(U+2014。Rust の cannot_end_message と同じ文)
 * export interface AgentEndState { enabled: boolean; reason: string | null }
 * export function agentEndState(row: AgentRow, options?: { remote?: boolean }): AgentEndState;
 * export function endAgentSessionMessage(row: AgentRow): string;   // シートの本文(行の名前と、何を終わらせるか)
 * export type AgentEndAnswer = { action: 'ended' } | { action: 'notice'; text: string } | { action: 'nothing' };
 * export interface AgentEndHandlers { onNotice?: (text: string) => void; onRefresh?: () => void }
 * export function endAgentRow(row: AgentRow, handlers: AgentEndHandlers, options?: { remote?: boolean }): Promise<void>;
 * ```
 * - `agentEndState`: `options.remote`(リモートのマシンの行・ssh の root の窓のパネル)→ `{ enabled: false, reason: END_SESSION_REMOTE_UNAVAILABLE }`。
 *   それ以外は行の場所で: tmux(Background が付いているものも)・background(`outside_tmux` の有無とも)→ `{ enabled: true, reason: null }`。
 *   vellis・app・other → `{ enabled: false, reason: cannotEndMessage(placeTitle(row.origin)) }`(`$lib/agents/snapshot` の placeTitle=Rust の place_kind().title())
 * - `endAgentSessionMessage`: 行の名前(`row.name`)を書く。tmux の行=ペインを閉じる・そのペインだけならセッション(名前が分かれば名前)も終わる
 *   (「pane」と、分かるときは tmux のセッションの名前を書く。worktree には触れない)。Background の行=Background のセッションを消す・worktree で
 *   動いていれば worktree も消える・会話は残る(「worktree」「conversation」を書く。pane は書かない)。tmux · Background(`origin.background_id`)の行=両方
 *   (「pane」と「worktree」を両方書く)。英語だけ(日本語の文字を入れない)
 * - `endAgentRow`: `agentEndState(row, options)` が押せないなら何もしない(シートも出さない・invoke しない)。押せるなら
 *   `message(endAgentSessionMessage(row), { title: END_AGENT_SESSION_TITLE, kind: 'warning', buttons: { ok: END_SESSION_BUTTON, cancel: END_SESSION_CANCEL } })`
 *   (`@tauri-apps/plugin-dialog` の `message` 1 枚。tmux のパネルの End Session… と同じ使い方。`ask`・`confirm` は使わない)。答えが
 *   `END_SESSION_BUTTON`('End Session')のときだけ `invoke('agents_end_session', { key: row.key })`(渡すのは key だけ)。Cancel・Escape・null・ほかの答え・
 *   ダイアログが投げたときは invoke しない(AC-110-2)。invoke したら、答えが何でも(ended・notice・nothing・投げた)`onRefresh` を 1 回。
 *   notice → `onNotice(text)`。投げた → `onNotice(<エラーの文>)`。ended・nothing → `onNotice` を呼ばない。この関数は投げない
 * - `agents_end_session` を書くのはフロントのコードでこのファイルだけ(パネルも窓もこの関数を通る)
 *
 * ### `src/lib/agents/agent-row-menu.ts`(新しいファイル。両方の窓の右クリックのメニューの項目=AC-110-1「パネルと同じ」)
 * ```ts
 * export type AgentRowMenuAction = 'open' | 'open-detach' | 'copy-folder' | 'end';
 * export interface AgentRowMenuItem { action: AgentRowMenuAction; label: string; enabled: boolean; reason: string | null }
 * export function agentRowMenuItems(row: AgentRow, options?: { remote?: boolean }): AgentRowMenuItem[];
 * export function agentRowFolderPath(row: AgentRow): string | null;
 * ```
 * - `agentRowMenuItems`: 並び= Open・Open and Detach Others(`origin.place === 'tmux'` の行だけ)・Copy Folder Path・End Session…(U+2026)。
 *   Open・Open and Detach Others・Copy Folder Path はいつも押せる(リモートの行でも=行を押すのと同じ動き)。End Session… の enabled・reason は
 *   `agentEndState(row, options)` そのもの
 * - `agentRowFolderPath`(Agents の窓の Copy Folder Path。窓は home を持たないので、行の root の `path` と `display_path` から home を戻し、
 *   パネルと同じ `agentPanelFolderPath(row.cwd, home)` を通す): cwd が絶対パスならそのまま。`~`・`~/…` は、root の display_path が `~` か `~/<rest>` で
 *   path が `/<rest>` で終わるときに home = path から `/<rest>` を除いたもの。戻せない・cwd が無い・相対 → null
 *
 * ## 判断の記録(test-writer 2026-12-14 周回2)
 * 1. 理由の文は Rust の `cannot_end_message` と 1 字まで同じにした(灰色の項目の理由と、Rust が拒んだときの 1 行が同じ文になる)。
 *    場所の名前は Agents の窓の場所の列と同じ `placeTitle`(iTerm・Claude app・Vellis・Other)
 * 2. リモートの行(Agents の窓のリモートのマシン・ssh の root の窓のパネル)は End Session… だけを灰色にし、理由を
 *    「Ending a session on another machine is not available yet.」にした(ステージ2 の範囲)。Open・Open and Detach Others は、
 *    行を押すと今は ssh の root の窓が開く(要件103 契約1 の 3・要件108 契約12b)ので、「その行を押すのと同じ動き」として押せるままにした
 *    (オーケストレーターの案は灰色だったが、要件94 契約15 (s7)「飛ばない」は要件103・108 で改められていて、押下と食い違うため)
 * 3. 灰色の判定は `disabled` か `aria-disabled="true"` のどちらでもよい(部品のテスト)。理由は `title`。押しても動かないことは、部品が
 *    クリックを捨てるのに頼らず `endAgentRow` 自身も守る(二重の守り)
 * 4. invoke したあとの取り直しは、答えが nothing・失敗のときもする(契約7「1 行で知らせて取り直す」・行が一覧から消えていた)
 * 5. シートの本文は語(pane・tmux のセッションの名前・worktree・conversation)で確かめ、文の全体は固定しない(試用での確認項目 2 で文を見る)
 *
 * ## 赤の源
 * `./agent-end`・`./agent-row-menu` が無いので import で赤(ファイルごと)。走査の describe は、ファイルと配線が無いので赤。
 *
 * ## 仕上げの直し(test-writer 2026-12-14。/code-review・/verify の指摘をオーケストレーターが決めたもの。implementer はこれに従う)
 * 1. (code-review 指摘1)`claude agents` のペイン(題名)で結び付いた tmux · Background の行は、JSON の origin に `client: 'agent_view'` が付く
 *    (Rust の `PaneClient::AgentView`。`claude attach` の行には付かない)。`$lib/agents/snapshot` の tmux の Origin に `client?: 'agent_view'` を足す。
 *    `endAgentSessionMessage`: その行は Background の行と同じ書き方(Background のセッションを消す・worktree・会話は残る)で、pane を書かない
 *    (Rust はペインを閉じない)。`claude attach` の行(client なし)は今までどおり両方
 * 3. (code-review 指摘3)`agentRowMenuItems(row, { remote?, folderKnown? })`: `folderKnown === false` のとき Copy Folder Path を灰色にし、理由
 *    `FOLDER_PATH_UNKNOWN = 'The folder of this session is not known.'`(agent-row-menu.ts から export)。`folderKnown` が無い・true → 今までどおり押せる。
 *    Agents の窓は `folderKnown: agentRowFolderPath(row) !== null` を渡す(押しても何もしない)。パネルは渡さない(パネルの行はいつも root の下)
 * 5. (/verify 不具合#1)右クリックのメニューの置き場を決める共有の純粋な関数(agent-row-menu.ts):
 *    ```ts
 *    export function placeRowMenu(at: { x: number; y: number }, size: { width: number; height: number },
 *                                 view: { innerWidth: number; innerHeight: number }): { left: number; top: number };
 *    ```
 *    - top: `y + height <= innerHeight` → y。越える → 上向きに開く `y - height`(0 以上のとき)。上にも収まらない → `max(0, innerHeight - height)`
 *    - left: `x + width <= innerWidth` → x。越える → 左向きに開く `x - width`(0 以上のとき)。左にも収まらない → `max(0, innerWidth - width)`
 *    - 両方の部品(Agents のパネル・Agents の窓)は、メニューを `position: fixed` で clientX・clientY に置き、開いたあとにメニューの大きさ
 *      (`getBoundingClientRect()` か `offsetWidth`/`offsetHeight`)を測って `placeRowMenu(…, window)` の left・top にする。
 *      パネルのメニューは祖先(サイドバーの `.panel-body` の `overflow: hidden`)に切られない(fixed で、祖先に transform などを置かない)
 * 6. (/verify 気づき(a))`export const CANNOT_END_OTHER_MESSAGE = "Running outside tmux in another app's terminal — it can't be ended here."`
 *    (agent-end.ts。Rust の `CANNOT_END_OTHER_MESSAGE` と 1 字まで同じ)。`agentEndState` の Other の行の理由はこれ。App・Vellis は今までどおり
 *    `cannotEndMessage(placeTitle(origin))`
 *
 * ### 仕上げで変えたこのファイルの期待(この要件で足したテスト。前 → 後)
 * - Other の行の理由: "Running in Other — it can't be ended here." → `CANNOT_END_OTHER_MESSAGE`。`cannotEndMessage(placeTitle(...))` と同じになる行から Other を外した
 * - 「End Session… 以外の項目はいつも押せる」→ `folderKnown` を渡さないとき(パネル)はいつも押せる。`folderKnown: false` では Copy Folder Path が灰色と理由
 * - `ENDABLE` に `claude agents` のペインの行(TMUX_BG_VIEW)を足した
 *
 * ## 仕上げ 2 回目の直し(test-writer 2026-12-14。/code-review 2 回目の指摘 C をオーケストレーターが決めたもの。implementer はこれに従う)
 * C. (低)終わらせている途中(`claude rm` は最長 120 秒)に同じ行でもう一度 End Session… を押せて、rm が重なる。直し=画面の側で、
 *    終わらせている途中の行の key を**共有の関数の側(agent-end.ts)**で持つ(両方の窓が同じ関数を通るので、パネルと Agents の窓で同じになる):
 *    ```ts
 *    export const END_SESSION_IN_PROGRESS = 'Ending this session…';   // U+2026。灰色の End Session… の理由
 *    export function isEndingAgentRow(key: string): boolean;          // その key の行を今終わらせている途中か
 *    ```
 *    - `endAgentRow`: シートの答えが End Session のとき、`invoke('agents_end_session', …)` を送る**前**にその key を持ち、invoke の答え
 *      (ended・notice・nothing)が返った・投げたときに外す(`onRefresh` を呼ぶときには外れている=取り直した一覧のメニューは押せる)。
 *      Cancel・Escape・シートが出せない → 持たない。持っているあいだの `endAgentRow(同じ key の行)` は何もしない(シートも invoke も
 *      onRefresh も onNotice も無い)。ほかの key の行は今までどおり終わらせられる
 *    - `agentEndState(row, options)`: `options.remote` → 今までどおり END_SESSION_REMOTE_UNAVAILABLE。次に `isEndingAgentRow(row.key)` →
 *      `{ enabled: false, reason: END_SESSION_IN_PROGRESS }`。そのほかは今までどおり。`agentRowMenuItems` の End Session… はこの値なので、
 *      両方の窓のメニューで灰色になり、`title` に理由が出る(押しても何もしない)。Open・Open and Detach Others・Copy Folder Path は変えない
 *    - 持ち方は Svelte の反応する入れ物(`svelte/reactivity` の `SvelteSet`)が勧め(開いているメニューも答えで押せるに戻る)。テストは、
 *      メニューを開き直したときの見た目と関数の値で確かめる(開いたままのメニューが変わることは固定しない)
 *
 * ## 仕上げ 3 回目(test-writer 2026-12-14。/code-review・/verify の指摘をオーケストレーターが決めたもの)
 * - 上の C の「両方の窓で同じになる」は誤り: 窓ごとに webview(JS)が別なので、agent-end.ts の `SvelteSet` は**その窓の中**にしか効かない
 *   (/verify の cross-window-ending-press: パネルで終わらせている途中に Agents の窓から同じ行を押すと `claude rm` が 2 本並んだ)。
 *   窓をまたぐ守りは Rust の側(`agent_panel::end::EndingTargets`・`run_end_plan_once`= src-tauri/tests/acceptance_req110c.rs)。
 *   途中の的を押すと Rust は `{ action: 'notice', text: END_SESSION_IN_PROGRESS }` を答え、画面は今までどおりその 1 行を出して取り直す
 * - 画面の側の `SvelteSet`(窓の中の灰色)はそのまま。agent-end.ts のコメント「shared by both windows」は「この窓の中」に直す(コメントなのでテストは無い)
 * - 足したテスト: `END_SESSION_IN_PROGRESS` が Rust の `END_SESSION_IN_PROGRESS`(agent_panel/end.rs)と 1 字まで同じ
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

let respond: (cmd: string, args?: Record<string, unknown>) => unknown = () => ({ action: 'ended' });
const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => respond(cmd, args));
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

const dialog = vi.fn(async (_message: string, _options?: Record<string, unknown>): Promise<unknown> => 'Cancel');
vi.mock('@tauri-apps/plugin-dialog', () => ({
	message: (...args: unknown[]) => dialog(...(args as [string, Record<string, unknown>?])),
	ask: vi.fn(async () => true),
	confirm: vi.fn(async () => true),
	open: vi.fn(async () => null),
	save: vi.fn(async () => null),
}));

import {
	CANNOT_END_OTHER_MESSAGE,
	END_AGENT_SESSION_TITLE,
	END_SESSION_IN_PROGRESS,
	agentEndState,
	cannotEndMessage,
	endAgentRow,
	endAgentSessionMessage,
	isEndingAgentRow,
	type AgentEndHandlers,
} from './agent-end';
import { FOLDER_PATH_UNKNOWN, agentRowFolderPath, agentRowMenuItems, placeRowMenu } from './agent-row-menu';
import type { AgentsOpenRow } from './agent-root';
import { placeTitle, type AgentRow, type Origin, type RowRoot } from './snapshot';
import { END_SESSION_BUTTON, END_SESSION_CANCEL } from '$lib/tmux-panel';
import { CJK } from '$lib/cjk.testkit';

// ---------------------------------------------------------------------------
// rows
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
const TMUX_BG = row('pid:61001', { place: 'tmux', tty: 'ttys040', session: 'vellis-4', background_id: 'd14cba8b', pane_pid: 61000 }, { name: 'nightly-attached' });
/** 仕上げ(code-review 指摘1): `claude agents` のペイン(題名)で結び付いた tmux · Background の行。Rust はペインを閉じない。 */
const TMUX_BG_VIEW = row(
	'pid:61002',
	{ place: 'tmux', tty: 'ttys041', session: 'vellis-5', background_id: 'e25dcb9c', pane_pid: 61100, client: 'agent_view' },
	{ name: 'viewed-nightly' }
);
const BG = row('bg:nightly', { place: 'background', tty: null }, { name: 'nightly', pid: null });
const BG_OUTSIDE = row('bg:lonely', { place: 'background', tty: null, outside_tmux: true }, { name: 'lonely', pid: null });
const ITERM = row('pid:5200', { place: 'app', name: 'iTerm', tty: 'ttys004' }, { name: 'mako' });
const CLAUDE_APP = row('pid:5300', { place: 'app', name: 'Claude', tty: null }, { name: 'desktop' });
const VELLIS = row('terminal:7', { place: 'vellis', session_id: 7, label: 'main', root_name: 'vellis', tab_title: 'Terminal' }, { name: 'in-vellis' });
const OTHER = row('pid:700', { place: 'other', tty: 'ttys009' }, { name: 'elsewhere' });

const ENDABLE = [TMUX, TMUX_NO_SESSION, TMUX_BG, TMUX_BG_VIEW, BG, BG_OUTSIDE];
const NOT_ENDABLE = [ITERM, CLAUDE_APP, VELLIS, OTHER];

// ---------------------------------------------------------------------------
// source helpers (走査)
// ---------------------------------------------------------------------------

const SRC = resolve(__dirname, '../..');
const readSrc = (rel: string) => (existsSync(resolve(SRC, rel)) ? readFileSync(resolve(SRC, rel), 'utf8') : '');
function withoutComments(src: string): string {
	return src
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/(^|[^:'"`])\/\/[^\n]*/gm, '$1');
}
const code = (rel: string) => withoutComments(readSrc(rel));

function balanced(src: string, from: number, open = '(', close = ')'): string {
	const at = src.indexOf(open, from);
	let depth = 0;
	for (let i = at; i < src.length; i++) {
		const c = src[i];
		if (c === open) depth++;
		else if (c === close) {
			depth--;
			if (depth === 0) return src.slice(at, i + 1);
		}
	}
	throw new Error(`unbalanced ${open} at ${from}`);
}

function functionBody(src: string, name: string): string | null {
	const at = src.search(new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`));
	if (at < 0) return null;
	const paren = src.indexOf('(', at);
	const params = balanced(src, paren);
	const brace = src.indexOf('{', paren + params.length);
	return balanced(src, brace, '{', '}');
}

function listenArgs(src: string, event: string): string {
	const at = src.search(new RegExp(`listen(?:<[^(]*>)?\\(\\s*${event}\\s*,`));
	expect(at, `must listen(${event}, …)`).toBeGreaterThanOrEqual(0);
	return balanced(src, at);
}

/** src/ の下の .ts / .svelte(テスト・フィクスチャ・型の宣言を除く)。コメントは剥がす。 */
function frontEndSources(): Array<[string, string]> {
	const out: Array<[string, string]> = [];
	const walk = (abs: string, rel: string) => {
		for (const name of readdirSync(abs).sort()) {
			if (name === '__fixtures__' || name === 'node_modules') continue;
			const next = join(abs, name);
			const nextRel = rel === '' ? name : `${rel}/${name}`;
			if (statSync(next).isDirectory()) walk(next, nextRel);
			else if (/\.(ts|svelte)$/.test(name) && !/\.(test|spec)\.ts$/.test(name) && !name.endsWith('.d.ts')) {
				out.push([nextRel, withoutComments(readFileSync(next, 'utf8'))]);
			}
		}
	};
	walk(SRC, '');
	return out;
}

function handlers() {
	const onNotice = vi.fn();
	const onRefresh = vi.fn();
	const all: AgentEndHandlers = { onNotice, onRefresh };
	return { all, onNotice, onRefresh };
}

const endCalls = () => invoke.mock.calls.filter(([cmd]) => cmd === 'agents_end_session');

beforeEach(() => {
	invoke.mockClear();
	respond = () => ({ action: 'ended' });
	dialog.mockReset();
	dialog.mockResolvedValue('Cancel');
});

// ---------------------------------------------------------------------------
// 契約6・AC-110-6: 押せる行・灰色の行と理由
// ---------------------------------------------------------------------------

describe('AC-110-6: which rows can be ended, and why the others cannot (契約3〜6)', () => {
	it('tmux rows (with or without an attached Background) and Background rows (attached or not) can be ended', () => {
		for (const r of ENDABLE) expect(agentEndState(r), r.key).toEqual({ enabled: true, reason: null });
		for (const r of ENDABLE) expect(agentEndState(r, { remote: false }), r.key).toEqual({ enabled: true, reason: null });
	});

	it("rows running in another app's terminal, a Vellis tab or elsewhere are greyed, with Rust's own words", () => {
		expect(agentEndState(ITERM)).toEqual({ enabled: false, reason: "Running in iTerm — it can't be ended here." });
		expect(agentEndState(CLAUDE_APP)).toEqual({ enabled: false, reason: "Running in Claude app — it can't be ended here." });
		expect(agentEndState(VELLIS)).toEqual({ enabled: false, reason: "Running in Vellis — it can't be ended here." });
		// 仕上げ(/verify 気づき(a)): Other は「Running in Other」でなく、どこで動いているかが分かる文(契約6)
		expect(agentEndState(OTHER)).toEqual({ enabled: false, reason: "Running outside tmux in another app's terminal — it can't be ended here." });
		expect(agentEndState(OTHER).reason).toBe(CANNOT_END_OTHER_MESSAGE);
		for (const r of [ITERM, CLAUDE_APP, VELLIS]) expect(agentEndState(r).reason).toBe(cannotEndMessage(placeTitle(r.origin)));
	});

	it('CANNOT_END_OTHER_MESSAGE is the same sentence as Rust CANNOT_END_OTHER_MESSAGE (U+2014)', () => {
		expect(CANNOT_END_OTHER_MESSAGE).toBe("Running outside tmux in another app's terminal — it can't be ended here.");
		const rust = readFileSync(resolve(SRC, '../src-tauri/src/agent_panel/end.rs'), 'utf8');
		const m = /pub\s+const\s+CANNOT_END_OTHER_MESSAGE\s*:\s*&str\s*=\s*"([^"]*)"/.exec(rust);
		expect(m, 'Rust: pub const CANNOT_END_OTHER_MESSAGE: &str = "…" in agent_panel/end.rs').not.toBeNull();
		expect(m![1]!.replace(/\\u\{2014\}/g, '—')).toBe(CANNOT_END_OTHER_MESSAGE);
	});

	it('cannotEndMessage is the same sentence as Rust cannot_end_message (U+2014)', () => {
		expect(cannotEndMessage('iTerm')).toBe("Running in iTerm — it can't be ended here.");
		const rust = readFileSync(resolve(SRC, '../src-tauri/src/agent_panel/end.rs'), 'utf8');
		const m = /format!\(\s*"(Running in \{place\}[^"]*)"/.exec(rust);
		expect(m, 'Rust: cannot_end_message formats "Running in {place} …"').not.toBeNull();
		const rustText = m![1]!.replace(/\\u\{2014\}/g, '—').replace(/\{place\}/g, 'Orca');
		expect(cannotEndMessage('Orca')).toBe(rustText);
	});

	// ステージ2 で改めた(2026-12-19・区分=仕様の変更に合わせる。根拠= req-110.md 契約9・AC-110-7): 前= リモートの行は場所に
	// かかわらず灰色で、理由は END_SESSION_REMOTE_UNAVAILABLE('Ending a session on another machine is not available yet.')。
	// 後= リモートの行も手元と同じ決まり(tmux・Background は押せる。tmux の外の対話は灰色と同じ理由)。値の固定は agent-end.req110s2.acceptance.test.ts。
	it('a row of another machine (stage 2) follows the same rules as a row of this Mac', () => {
		for (const r of [...ENDABLE, ...NOT_ENDABLE]) {
			expect(agentEndState(r, { remote: true }), r.key).toEqual(agentEndState(r));
		}
	});

	it('the words are English', () => {
		for (const r of [...ENDABLE, ...NOT_ENDABLE]) {
			expect(CJK.test(agentEndState(r).reason ?? '')).toBe(false);
			expect(CJK.test(agentEndState(r, { remote: true }).reason ?? '')).toBe(false);
		}
	});
});

// ---------------------------------------------------------------------------
// 契約2・試用での確認項目 2: 確かめのシートの文
// ---------------------------------------------------------------------------

describe('契約2: the sheet names the row and what ends with it', () => {
	it('the title and the buttons are the ones of the tmux panel (End Session / Cancel)', () => {
		expect(END_AGENT_SESSION_TITLE).toBe('End Agent Session?');
		expect(END_SESSION_BUTTON).toBe('End Session');
		expect(END_SESSION_CANCEL).toBe('Cancel');
	});

	it('a tmux row: its pane is closed (and the tmux session with it when it is the only pane) — no worktree is touched', () => {
		const text = endAgentSessionMessage(TMUX);
		expect(text).toContain('fix-tests');
		expect(text).toMatch(/\bpane\b/i);
		expect(text, 'the tmux session is named when it is known').toContain('coo');
		expect(text).toMatch(/tmux session/i);
		expect(text).not.toMatch(/worktree/i);
		const unnamed = endAgentSessionMessage(TMUX_NO_SESSION);
		expect(unnamed).toContain('lint-all');
		expect(unnamed).toMatch(/\bpane\b/i);
		expect(unnamed).not.toMatch(/worktree/i);
	});

	it('a Background row: the background session is removed, its worktree too when it ran in one, the conversation is kept — no pane', () => {
		for (const r of [BG, BG_OUTSIDE]) {
			const text = endAgentSessionMessage(r);
			expect(text).toContain(r.name);
			expect(text).toMatch(/background session/i);
			expect(text).toMatch(/worktree/i);
			expect(text).toMatch(/conversation/i);
			expect(text, r.key).not.toMatch(/\bpane\b/i);
		}
	});

	it('a tmux · Background row (要件109): both — the background session and its worktree, then the pane', () => {
		const text = endAgentSessionMessage(TMUX_BG);
		expect(text).toContain('nightly-attached');
		expect(text).toMatch(/background session/i);
		expect(text).toMatch(/worktree/i);
		expect(text).toMatch(/conversation/i);
		expect(text).toMatch(/\bpane\b/i);
	});

	it('仕上げ(指摘1): a tmux · Background row tied by a `claude agents` pane — the background session only; no pane is closed', () => {
		const text = endAgentSessionMessage(TMUX_BG_VIEW);
		expect(text).toContain('viewed-nightly');
		expect(text).toMatch(/background session/i);
		expect(text).toMatch(/worktree/i);
		expect(text).toMatch(/conversation/i);
		expect(text, 'Rust leaves the `claude agents` pane open: the sheet does not say a pane is closed').not.toMatch(/\bpane\b/i);
		// 同じ行で client が無い(`claude attach` のペイン)なら、今までどおりペインも書く
		const attached = row(TMUX_BG_VIEW.key, { place: 'tmux', tty: 'ttys041', session: 'vellis-5', background_id: 'e25dcb9c', pane_pid: 61100 }, { name: 'viewed-nightly' });
		expect(endAgentSessionMessage(attached)).toMatch(/\bpane\b/i);
	});

	it('the words are English', () => {
		for (const r of ENDABLE) expect(CJK.test(endAgentSessionMessage(r)), r.key).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// AC-110-2・3〜5 の画面の側: endAgentRow
// ---------------------------------------------------------------------------

describe('AC-110-2: one message sheet; only the End Session answer ends the row', () => {
	it('the sheet: endAgentSessionMessage(row), title, warning, End Session / Cancel', async () => {
		const h = handlers();
		await endAgentRow(TMUX, h.all);
		expect(dialog).toHaveBeenCalledTimes(1);
		const [text, options] = dialog.mock.calls[0]!;
		expect(text).toBe(endAgentSessionMessage(TMUX));
		expect(options).toEqual({ title: END_AGENT_SESSION_TITLE, kind: 'warning', buttons: { ok: END_SESSION_BUTTON, cancel: END_SESSION_CANCEL } });
	});

	it.each([
		['Cancel', 'Cancel'],
		['Escape (no answer)', null],
		['undefined', undefined],
		['another word', 'Ok'],
		['true', true],
		['the button text with another case', 'end session'],
	])('the answer %s ends nothing and refreshes nothing', async (_label, answer) => {
		dialog.mockResolvedValue(answer);
		const h = handlers();
		await endAgentRow(TMUX, h.all);
		expect(dialog).toHaveBeenCalledTimes(1);
		expect(invoke).not.toHaveBeenCalled();
		expect(h.onRefresh).not.toHaveBeenCalled();
		expect(h.onNotice).not.toHaveBeenCalled();
	});

	it('a sheet that cannot be shown (message throws) ends nothing, and endAgentRow does not throw', async () => {
		dialog.mockRejectedValue(new Error('dialog.message not allowed'));
		const h = handlers();
		await expect(endAgentRow(TMUX, h.all)).resolves.toBeUndefined();
		expect(invoke).not.toHaveBeenCalled();
		expect(h.onRefresh).not.toHaveBeenCalled();
	});

	it('End Session → invoke("agents_end_session", { key }) with the key only (契約3: no pane, id or session from the page)', async () => {
		dialog.mockResolvedValue(END_SESSION_BUTTON);
		for (const r of ENDABLE) {
			invoke.mockClear();
			await endAgentRow(r, handlers().all);
			expect(invoke.mock.calls, r.key).toEqual([['agents_end_session', { key: r.key }]]);
		}
	});
});

describe('AC-110-3〜5 (the page side): after the answer, the list is read again; a notice is one line', () => {
	beforeEach(() => dialog.mockResolvedValue(END_SESSION_BUTTON));

	it('ended → onRefresh once, no line', async () => {
		respond = () => ({ action: 'ended' });
		const h = handlers();
		await endAgentRow(TMUX, h.all);
		expect(h.onRefresh).toHaveBeenCalledTimes(1);
		expect(h.onNotice).not.toHaveBeenCalled();
	});

	it("notice (claude rm refused, the pane was gone, tmux or claude not found) → its one line, then the list is read again", async () => {
		respond = () => ({ action: 'notice', text: 'Cannot remove: the worktree has unpushed commits.' });
		const h = handlers();
		await endAgentRow(BG, h.all);
		expect(h.onNotice.mock.calls).toEqual([['Cannot remove: the worktree has unpushed commits.']]);
		expect(h.onRefresh).toHaveBeenCalledTimes(1);
	});

	it('nothing (the row is no longer listed) → no line; the list is read again', async () => {
		respond = () => ({ action: 'nothing' });
		const h = handlers();
		await endAgentRow(BG_OUTSIDE, h.all);
		expect(h.onNotice).not.toHaveBeenCalled();
		expect(h.onRefresh).toHaveBeenCalledTimes(1);
	});

	it('a failing invoke → its message as the one line, then the list is read again; endAgentRow does not throw', async () => {
		respond = () => {
			throw new Error('Command not available in this window: agents_end_session');
		};
		const h = handlers();
		await expect(endAgentRow(TMUX_BG, h.all)).resolves.toBeUndefined();
		expect(h.onNotice.mock.calls).toEqual([['Command not available in this window: agents_end_session']]);
		expect(h.onRefresh).toHaveBeenCalledTimes(1);
	});

	it('handlers are optional', async () => {
		respond = () => ({ action: 'notice', text: 'x' });
		await expect(endAgentRow(TMUX, {})).resolves.toBeUndefined();
	});
});

describe('AC-110-6: a greyed row starts nothing, even when endAgentRow is called', () => {
	it('rows of another app, Vellis or elsewhere: no sheet, no invoke', async () => {
		dialog.mockResolvedValue(END_SESSION_BUTTON);
		for (const r of NOT_ENDABLE) {
			const h = handlers();
			await endAgentRow(r, h.all);
			expect(h.onRefresh, r.key).not.toHaveBeenCalled();
		}
		expect(dialog).not.toHaveBeenCalled();
		expect(endCalls()).toHaveLength(0);
	});

	// ステージ2 で改めた(2026-12-19・区分=仕様の変更に合わせる。根拠= req-110.md 契約9・AC-110-7): 前= リモートの行はシートも invoke も
	// 無い。後= 手元の行と同じシートを出し、End Session のときだけ key だけを送る(tmux の外の対話のリモートの行は今までどおり何も無い)。
	it('a row of another machine (stage 2): the same sheet, and only the key goes to Rust', async () => {
		dialog.mockResolvedValue(END_SESSION_BUTTON);
		for (const r of ENDABLE) await endAgentRow(r, handlers().all, { remote: true });
		expect(dialog).toHaveBeenCalledTimes(ENDABLE.length);
		expect(endCalls()).toEqual(ENDABLE.map((r) => ['agents_end_session', { key: r.key }]));
		invoke.mockClear();
		dialog.mockClear();
		for (const r of NOT_ENDABLE) await endAgentRow(r, handlers().all, { remote: true });
		expect(dialog).not.toHaveBeenCalled();
		expect(endCalls()).toHaveLength(0);
	});
});

// ---------------------------------------------------------------------------
// AC-110-1: 両方の窓のメニューの項目(同じ関数)
// ---------------------------------------------------------------------------

describe('AC-110-1: the items of the row menu (the same for the Agents panel and the Agents window)', () => {
	const labels = (r: AgentRow, remote = false) => agentRowMenuItems(r, { remote }).map((item) => item.label);

	// 要件116 で改めた(2026-12-16・仕様の変更に合わせる。根拠= req-116.md 起案時判断 (a)(f)・契約1): Copy Folder Path の後・End Session… の前に
	// Rename Session…(action 'rename')が入る。前= Open・(Open and Detach Others)・Copy Folder Path・End Session…。中身の固定は agent-rename.req116.acceptance.test.ts。
	it('a tmux row: Open, Open and Detach Others, Copy Folder Path, Rename Session…, End Session…', () => {
		for (const r of [TMUX, TMUX_NO_SESSION, TMUX_BG, TMUX_BG_VIEW]) {
			expect(labels(r), r.key).toEqual(['Open', 'Open and Detach Others', 'Copy Folder Path', 'Rename Session…', 'End Session…']);
			expect(agentRowMenuItems(r).map((item) => item.action)).toEqual(['open', 'open-detach', 'copy-folder', 'rename', 'end']);
		}
	});

	it('any other row: Open, Copy Folder Path, Rename Session…, End Session…', () => {
		for (const r of [BG, BG_OUTSIDE, ...NOT_ENDABLE]) {
			expect(labels(r), r.key).toEqual(['Open', 'Copy Folder Path', 'Rename Session…', 'End Session…']);
			expect(agentRowMenuItems(r).map((item) => item.action)).toEqual(['open', 'copy-folder', 'rename', 'end']);
		}
	});

	// 仕上げ(code-review 指摘3)で変えた: 前=「End Session… 以外はいつも押せる」。後= folderKnown を渡さないとき(パネル)・true のときは
	// いつも押せる。folderKnown: false(Agents の窓で絶対パスにできない行)では Copy Folder Path だけが灰色で理由を出す。
	// 要件116 で改めた(2026-12-16・仕様の変更に合わせる。根拠= req-116.md 起案時判断 (b)(g)・契約3): 「ほかの項目」から Rename Session… を除く
	// (tmux の外の行・リモートの行で灰色になる。値は agent-rename.req116.acceptance.test.ts で固定)。Open・Open and Detach Others・Copy Folder Path の期待は変えない。
	it('End Session… is enabled and explained as agentEndState says; without folderKnown (the panel) the other items are always enabled (契約8)', () => {
		for (const remote of [false, true]) {
			for (const folderKnown of [undefined, true]) {
				for (const r of [...ENDABLE, ...NOT_ENDABLE]) {
					const options = folderKnown === undefined ? { remote } : { remote, folderKnown };
					const items = agentRowMenuItems(r, options);
					const end = items.find((item) => item.action === 'end')!;
					const state = agentEndState(r, { remote });
					expect({ enabled: end.enabled, reason: end.reason }, `${r.key} remote=${remote}`).toEqual(state);
					for (const item of items.filter((i) => i.action !== 'end' && i.action !== 'rename')) {
						expect({ enabled: item.enabled, reason: item.reason }, `${r.key} ${item.action} folderKnown=${folderKnown}`).toEqual({ enabled: true, reason: null });
					}
				}
			}
		}
	});

	it('仕上げ(指摘3): folderKnown: false greys Copy Folder Path with its reason; Open, Open and Detach Others and End Session… are as before', () => {
		expect(FOLDER_PATH_UNKNOWN).toBe('The folder of this session is not known.');
		expect(CJK.test(FOLDER_PATH_UNKNOWN)).toBe(false);
		for (const remote of [false, true]) {
			for (const r of [...ENDABLE, ...NOT_ENDABLE]) {
				const items = agentRowMenuItems(r, { remote, folderKnown: false });
				expect(items.map((item) => item.label), r.key).toEqual(agentRowMenuItems(r, { remote }).map((item) => item.label));
				const copy = items.find((item) => item.action === 'copy-folder')!;
				expect({ enabled: copy.enabled, reason: copy.reason }, r.key).toEqual({ enabled: false, reason: FOLDER_PATH_UNKNOWN });
				const end = items.find((item) => item.action === 'end')!;
				expect({ enabled: end.enabled, reason: end.reason }, r.key).toEqual(agentEndState(r, { remote }));
				for (const item of items.filter((i) => i.action === 'open' || i.action === 'open-detach')) {
					expect({ enabled: item.enabled, reason: item.reason }, `${r.key} ${item.action}`).toEqual({ enabled: true, reason: null });
				}
			}
		}
	});

	it('without options it is a row of this Mac', () => {
		expect(agentRowMenuItems(TMUX)).toEqual(agentRowMenuItems(TMUX, { remote: false }));
	});
});

// ---------------------------------------------------------------------------
// 仕上げ(/verify 不具合#1): メニューの置き場(下端・右端で切れない)
// ---------------------------------------------------------------------------

describe('仕上げ(/verify 不具合#1): placeRowMenu keeps the row menu inside the window', () => {
	const MENU = { width: 180, height: 120 };
	const VIEW = { innerWidth: 800, innerHeight: 600 };

	it('where it fits: at the pointer', () => {
		expect(placeRowMenu({ x: 100, y: 100 }, MENU, VIEW)).toEqual({ left: 100, top: 100 });
		expect(placeRowMenu({ x: 0, y: 0 }, MENU, VIEW)).toEqual({ left: 0, top: 0 });
		// ちょうど収まる(右端・下端に接する)
		expect(placeRowMenu({ x: 620, y: 480 }, MENU, VIEW)).toEqual({ left: 620, top: 480 });
	});

	it('past the bottom: it opens upward (its bottom at the pointer)', () => {
		expect(placeRowMenu({ x: 100, y: 550 }, MENU, VIEW)).toEqual({ left: 100, top: 430 });
		expect(placeRowMenu({ x: 100, y: 481 }, MENU, VIEW)).toEqual({ left: 100, top: 361 });
	});

	it('past the right edge: it opens to the left (its right edge at the pointer)', () => {
		expect(placeRowMenu({ x: 700, y: 100 }, MENU, VIEW)).toEqual({ left: 520, top: 100 });
		expect(placeRowMenu({ x: 621, y: 100 }, MENU, VIEW)).toEqual({ left: 441, top: 100 });
	});

	it('in the bottom-right corner: up and to the left', () => {
		expect(placeRowMenu({ x: 790, y: 590 }, MENU, VIEW)).toEqual({ left: 610, top: 470 });
	});

	it('no room above or to the left either: against the bottom or right edge of the window, never above or left of it', () => {
		// 上向きにも収まらない(y - height < 0)→ 窓の下端に揃える
		expect(placeRowMenu({ x: 100, y: 100 }, MENU, { innerWidth: 800, innerHeight: 200 })).toEqual({ left: 100, top: 80 });
		// 左向きにも収まらない → 窓の右端に揃える
		expect(placeRowMenu({ x: 150, y: 10 }, MENU, { innerWidth: 300, innerHeight: 600 })).toEqual({ left: 120, top: 10 });
		// 窓がメニューより小さい → 左上の角(0)
		expect(placeRowMenu({ x: 50, y: 50 }, MENU, { innerWidth: 150, innerHeight: 100 })).toEqual({ left: 0, top: 0 });
	});

	it('wherever the pointer is, the menu is inside the window when the window is larger than the menu', () => {
		for (const view of [VIEW, { innerWidth: 400, innerHeight: 250 }, { innerWidth: 181, innerHeight: 121 }]) {
			for (let x = 0; x <= view.innerWidth; x += 7) {
				for (let y = 0; y <= view.innerHeight; y += 7) {
					const { left, top } = placeRowMenu({ x, y }, MENU, view);
					expect(left >= 0 && left + MENU.width <= view.innerWidth, `x=${x} ${JSON.stringify(view)}`).toBe(true);
					expect(top >= 0 && top + MENU.height <= view.innerHeight, `y=${y} ${JSON.stringify(view)}`).toBe(true);
				}
			}
		}
	});

	it('the window itself can be passed as the view', () => {
		const view = { innerWidth: 1024, innerHeight: 768, somethingElse: 1 };
		expect(placeRowMenu({ x: 10, y: 700 }, MENU, view)).toEqual({ left: 10, top: 580 });
	});
});

describe('Copy Folder Path in the Agents window: the home is found from the row root (the window has no home of its own)', () => {
	const at = (cwd: string | null, root: RowRoot | null) => agentRowFolderPath(row('k', { place: 'tmux', tty: null }, { cwd, root }));

	it('a cwd under the root, written with ~', () => {
		expect(at('~/ffn/works/product-vellis/src', { path: '/Users/me/ffn/works/product-vellis', display_path: '~/ffn/works/product-vellis' })).toBe(
			'/Users/me/ffn/works/product-vellis/src'
		);
		expect(at('~/ffn/works/product-vellis', { path: '/Users/me/ffn/works/product-vellis', display_path: '~/ffn/works/product-vellis' })).toBe(
			'/Users/me/ffn/works/product-vellis'
		);
		expect(at('~/projects/render-farm', { path: '/home/me/projects/render-farm', display_path: '~/projects/render-farm' }), 'a remote machine has its own home').toBe(
			'/home/me/projects/render-farm'
		);
		expect(at('~', { path: '/Users/me', display_path: '~' })).toBe('/Users/me');
		expect(at('~/notes/today', { path: '/Users/me', display_path: '~' })).toBe('/Users/me/notes/today');
	});

	it('an absolute cwd as it is', () => {
		expect(at('/opt/work/app', null)).toBe('/opt/work/app');
		expect(at('/opt/work/app', { path: '/opt/work', display_path: '/opt/work' })).toBe('/opt/work/app');
	});

	it('no cwd, a relative cwd, or a home that cannot be found → null', () => {
		expect(at(null, null)).toBeNull();
		expect(at('', null)).toBeNull();
		expect(at('work/x', { path: '/Users/me/work', display_path: '~/work' })).toBeNull();
		expect(at('~/x', null)).toBeNull();
		expect(at('~/x', { path: '/srv/app', display_path: '/srv/app' }), 'the root is not under the home').toBeNull();
		expect(at('~/x', { path: '/Users/me/other', display_path: '~/work' }), 'the root path does not end with its display path').toBeNull();
	});
});

// ---------------------------------------------------------------------------
// 仕上げ 2 回目(code-review C): 終わらせている途中の行の End Session… は灰色で、押しても何もしない
// ---------------------------------------------------------------------------

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}
type Gate = ReturnType<typeof deferred<unknown>>;

describe('仕上げ 2 回目(C): while a row is being ended, its End Session… is greyed and does nothing', () => {
	beforeEach(() => dialog.mockResolvedValue(END_SESSION_BUTTON));

	it('the reason is "Ending this session…" (U+2026), in English', () => {
		expect(END_SESSION_IN_PROGRESS).toBe('Ending this session…');
		expect(CJK.test(END_SESSION_IN_PROGRESS)).toBe(false);
	});

	it('仕上げ 3 回目: END_SESSION_IN_PROGRESS is the same sentence as Rust END_SESSION_IN_PROGRESS (what Rust answers when the row is being ended from another window)', () => {
		const rust = readFileSync(resolve(SRC, '../src-tauri/src/agent_panel/end.rs'), 'utf8');
		const m = /pub\s+const\s+END_SESSION_IN_PROGRESS\s*:\s*&str\s*=\s*"([^"]*)"/.exec(rust);
		expect(m, 'Rust: pub const END_SESSION_IN_PROGRESS: &str = "…" in agent_panel/end.rs').not.toBeNull();
		expect(m![1]!.replace(/\\u\{2026\}/g, '…')).toBe(END_SESSION_IN_PROGRESS);
	});

	it('from the End Session answer until Rust answers, the row is ending: End Session… is greyed with the reason; its other items and the other rows are as before', async () => {
		const gate = deferred<unknown>();
		const heldAtInvoke: boolean[] = [];
		respond = (_cmd, args) => {
			heldAtInvoke.push(isEndingAgentRow(String(args?.key)));
			return gate.promise;
		};
		expect(isEndingAgentRow(TMUX.key)).toBe(false);
		const first = endAgentRow(TMUX, handlers().all);
		await vi.waitFor(() => expect(endCalls()).toHaveLength(1));
		expect(heldAtInvoke, 'the key is held before the invoke is sent').toEqual([true]);
		expect(isEndingAgentRow(TMUX.key)).toBe(true);
		expect(agentEndState(TMUX)).toEqual({ enabled: false, reason: END_SESSION_IN_PROGRESS });
		expect(agentRowMenuItems(TMUX).map((item) => [item.label, item.enabled, item.reason])).toEqual([
			['Open', true, null],
			['Open and Detach Others', true, null],
			['Copy Folder Path', true, null],
			// 要件116 で改めた(2026-12-16・仕様の変更に合わせる。根拠= req-116.md 契約1): Rename Session…(押せる)が End Session… の前に入る。
			['Rename Session…', true, null],
			['End Session…', false, END_SESSION_IN_PROGRESS],
		]);
		for (const r of ENDABLE.filter((r) => r.key !== TMUX.key)) {
			expect(isEndingAgentRow(r.key), r.key).toBe(false);
			expect(agentEndState(r), r.key).toEqual({ enabled: true, reason: null });
		}
		// ステージ2 で改めた(2026-12-19・区分=仕様の変更に合わせる。根拠= req-110.md 契約9): 前= リモートの行の理由は
		// END_SESSION_REMOTE_UNAVAILABLE のまま(リモートの行は終わらせない)。後= リモートの行も終わらせている途中は同じ灰色と理由
		expect(agentEndState(TMUX, { remote: true })).toEqual({ enabled: false, reason: END_SESSION_IN_PROGRESS });

		gate.resolve({ action: 'ended' });
		await first;
		expect(isEndingAgentRow(TMUX.key)).toBe(false);
		expect(agentEndState(TMUX)).toEqual({ enabled: true, reason: null });
	});

	it('pressing it again while ending shows no sheet and sends nothing; once Rust answered, it can be ended again', async () => {
		const gate = deferred<unknown>();
		respond = () => gate.promise;
		const h1 = handlers();
		const first = endAgentRow(BG, h1.all);
		await vi.waitFor(() => expect(endCalls()).toHaveLength(1));
		expect(dialog).toHaveBeenCalledTimes(1);

		const h2 = handlers();
		await expect(endAgentRow(BG, h2.all)).resolves.toBeUndefined();
		expect(dialog, 'no second sheet').toHaveBeenCalledTimes(1);
		expect(endCalls(), 'no second claude rm').toHaveLength(1);
		expect(h2.onRefresh).not.toHaveBeenCalled();
		expect(h2.onNotice).not.toHaveBeenCalled();

		gate.resolve({ action: 'ended' });
		await first;
		expect(h1.onRefresh).toHaveBeenCalledTimes(1);

		respond = () => ({ action: 'ended' });
		await endAgentRow(BG, handlers().all);
		expect(dialog).toHaveBeenCalledTimes(2);
		expect(endCalls()).toHaveLength(2);
	});

	it.each([
		['ended', (g: Gate) => g.resolve({ action: 'ended' })],
		['notice', (g: Gate) => g.resolve({ action: 'notice', text: 'Error: worktree has unpushed commits' })],
		['nothing', (g: Gate) => g.resolve({ action: 'nothing' })],
		['a failing invoke', (g: Gate) => g.reject(new Error('Command not available in this window: agents_end_session'))],
	])('the answer %s frees the row; it is free already when the list is read again', async (_label, answer) => {
		const gate = deferred<unknown>();
		respond = () => gate.promise;
		const heldAtRefresh: boolean[] = [];
		const onRefresh = vi.fn(() => {
			heldAtRefresh.push(isEndingAgentRow(TMUX_BG.key));
		});
		const done = endAgentRow(TMUX_BG, { onRefresh, onNotice: vi.fn() });
		await vi.waitFor(() => expect(endCalls()).toHaveLength(1));
		expect(isEndingAgentRow(TMUX_BG.key)).toBe(true);
		answer(gate);
		await expect(done).resolves.toBeUndefined();
		expect(heldAtRefresh, 'onRefresh once, with the row already free').toEqual([false]);
		expect(isEndingAgentRow(TMUX_BG.key)).toBe(false);
		expect(agentEndState(TMUX_BG)).toEqual({ enabled: true, reason: null });
	});

	it.each([
		['Cancel', () => dialog.mockResolvedValue('Cancel')],
		['Escape', () => dialog.mockResolvedValue(null)],
		['a sheet that cannot be shown', () => dialog.mockRejectedValue(new Error('dialog.message not allowed'))],
	])('%s: the row is not held; a next press shows the sheet again', async (_label, setUp) => {
		setUp();
		await endAgentRow(TMUX, handlers().all);
		expect(isEndingAgentRow(TMUX.key)).toBe(false);
		expect(agentEndState(TMUX)).toEqual({ enabled: true, reason: null });
		dialog.mockReset();
		dialog.mockResolvedValue('Cancel');
		await endAgentRow(TMUX, handlers().all);
		expect(dialog).toHaveBeenCalledTimes(1);
		expect(endCalls()).toHaveLength(0);
	});

	it('two rows can be ended at once; each is freed by its own answer', async () => {
		const gates = new Map([
			[TMUX.key, deferred<unknown>()],
			[BG.key, deferred<unknown>()],
		]);
		respond = (_cmd, args) => gates.get(String(args?.key))!.promise;
		const a = endAgentRow(TMUX, handlers().all);
		await vi.waitFor(() => expect(endCalls()).toHaveLength(1));
		const b = endAgentRow(BG, handlers().all);
		await vi.waitFor(() => expect(endCalls()).toHaveLength(2));
		expect([isEndingAgentRow(TMUX.key), isEndingAgentRow(BG.key)]).toEqual([true, true]);

		gates.get(BG.key)!.resolve({ action: 'ended' });
		await b;
		expect([isEndingAgentRow(TMUX.key), isEndingAgentRow(BG.key)]).toEqual([true, false]);

		gates.get(TMUX.key)!.resolve({ action: 'notice', text: 'Could not find the tmux pane of this agent.' });
		await a;
		expect([isEndingAgentRow(TMUX.key), isEndingAgentRow(BG.key)]).toEqual([false, false]);
	});
});

// ---------------------------------------------------------------------------
// 走査: 1 つの入口・両方の窓が同じ関数を使う・capability
// ---------------------------------------------------------------------------

describe('契約1: one door to agents_end_session, the same functions in both windows', () => {
	const AGENT_END = 'lib/agents/agent-end.ts';
	const ROW_MENU = 'lib/agents/agent-row-menu.ts';
	// 要件111 で改めた(B): Agents のパネルは Sessions のパネル(SessionsPanel.svelte)に替わった(契約1)。前= components/AgentSessionsPanel.svelte。
	const PANEL = 'components/SessionsPanel.svelte';
	const VIEW = 'components/agents/AgentsWindowView.svelte';

	it("'agents_end_session' is written once in the front-end code, in agent-end.ts", () => {
		const holders = frontEndSources().filter(([, src]) => src.includes("'agents_end_session'") || src.includes('"agents_end_session"'));
		expect(holders.map(([rel]) => rel)).toEqual([AGENT_END]);
		expect(code(AGENT_END).match(/agents_end_session/g) ?? []).toHaveLength(1);
	});

	it('agent-end.ts shows the sheet with message (no ask / confirm) and opens nothing of the document windows', () => {
		const src = code(AGENT_END);
		expect(src, `${AGENT_END} must exist`).not.toBe('');
		expect(src).toMatch(/import\s*\{[^}]*\bmessage\b[^}]*\}\s*from\s*'@tauri-apps\/plugin-dialog'/);
		expect(src).not.toMatch(/import\s*\{[^}]*\b(ask|confirm|open|save)\b[^}]*\}\s*from\s*'@tauri-apps\/plugin-dialog'/);
		expect(src).toMatch(/import\s*\{[^}]*\bEND_SESSION_BUTTON\b[^}]*\}\s*from\s*'\$lib\/tmux-panel'/);
		for (const needle of ['agent-panel-open', 'agent_panel_open', 'tmux_kill_session', '--discard-unpushed', '--force-remove-worktree']) {
			expect(src, `${AGENT_END} must not contain ${needle}`).not.toContain(needle);
		}
	});

	it('both windows draw their row menu from agentRowMenuItems and end through endAgentRow (no sheet or invoke of their own)', () => {
		for (const rel of [PANEL, VIEW]) {
			const src = code(rel);
			expect(src, `${rel} must exist`).not.toBe('');
			// 要件111 で改めた(B): Sessions のパネルは子の行に agentRowMenuItems を、tmux の外の行には sessionRowMenuItems(それが
			// agentRowMenuItems を呼ぶ=session-rows.ts)を使う。前= 部品が agentRowMenuItems を import して呼ぶ・後= PANEL は
			// agentRowMenuItems か sessionRowMenuItems のどちらかを import して呼ぶ(VIEW は今のまま agentRowMenuItems)。
			if (rel === PANEL) {
				expect(src).toMatch(/import\s*\{[^}]*\b(agentRowMenuItems|sessionRowMenuItems)\b[^}]*\}\s*from\s*'\$lib\/(agents\/agent-row-menu|sessions\/session-rows)'/);
				expect(src, `${rel} calls sessionRowMenuItems( or agentRowMenuItems(`).toMatch(/\b(agentRowMenuItems|sessionRowMenuItems)\(/);
			} else {
				expect(src).toMatch(/import\s*\{[^}]*\bagentRowMenuItems\b[^}]*\}\s*from\s*'\$lib\/agents\/agent-row-menu'/);
				expect(src, `${rel} calls agentRowMenuItems(`).toMatch(/\bagentRowMenuItems\(/);
			}
			expect(src).toMatch(/import\s*\{[^}]*\bendAgentRow\b[^}]*\}\s*from\s*'\$lib\/agents\/agent-end'/);
			expect(src, `${rel} calls endAgentRow(`).toMatch(/\bendAgentRow\(/);
			if (rel === PANEL) {
				// 要件111 で改めた(2026-12-18・仕様の変更に合わせる。根拠= req-111.md 契約1・14・追補a の 3): Sessions のパネルは tmux の
				// セッションの行の End Session…(kill-session。要件95 契約9 のシート)も持つので、plugin-dialog の message は読んでよい。
				// ただしシートは tmux のセッションの行の 1 枚(endSessionMessage)だけで、エージェントの行のシートは endAgentRow のもの。
				//   前: 部品は plugin-dialog を import しない・後: import するのは message だけで、message( の本文はどれも endSessionMessage(
				const dialogImports = [...src.matchAll(/import\s*\{([^}]*)\}\s*from\s*'@tauri-apps\/plugin-dialog'/g)].flatMap((m) =>
					m[1]!.split(',').map((name) => name.trim()).filter(Boolean)
				);
				expect(dialogImports.every((name) => name === 'message'), `${rel} imports only message from plugin-dialog: ${dialogImports}`).toBe(true);
				for (const m of src.matchAll(/\bmessage\s*\(/g)) {
					expect(balanced(src, m.index!), `${rel}: the only sheet of its own is the tmux session's`).toMatch(/^\(\s*endSessionMessage\(/);
				}
			} else {
				expect(src, `${rel} shows no sheet of its own`).not.toMatch(/from\s*'@tauri-apps\/plugin-dialog'/);
			}
			expect(src).not.toContain('agents_end_session');
		}
		const menu = code(ROW_MENU);
		expect(menu, `${ROW_MENU} must exist`).not.toBe('');
		// 仕上げ(/verify 不具合#1): 両方の部品が同じ置き場の関数を使う
		for (const rel of [PANEL, VIEW]) {
			const src = code(rel);
			expect(src, `${rel} imports placeRowMenu`).toMatch(/import\s*\{[^}]*\bplaceRowMenu\b[^}]*\}\s*from\s*'\$lib\/agents\/agent-row-menu'/);
			expect(src, `${rel} calls placeRowMenu(`).toMatch(/\bplaceRowMenu\(/);
		}
		expect(menu).toMatch(/export\s+function\s+placeRowMenu\s*\(/);
		expect(menu).toMatch(/import\s*\{[^}]*\bagentEndState\b[^}]*\}\s*from\s*'\.\/agent-end'|import\s*\{[^}]*\bagentEndState\b[^}]*\}\s*from\s*'\$lib\/agents\/agent-end'/);
		expect(menu).toMatch(/\bagentPanelFolderPath\(/);
		expect(menu).not.toContain('agent-panel-open');
	});
});

describe('契約1 (h): Open and Detach Others from the Agents window reaches the row root window', () => {
	const DOCUMENT_PAGE = 'routes/+page.svelte';

	it('the payload type carries detachOthers (optional)', () => {
		const sample: AgentsOpenRow = { key: 'pid:4101', detachOthers: true };
		const plain: AgentsOpenRow = { key: 'pid:4101' };
		expect([sample.detachOthers, plain.detachOthers]).toEqual([true, undefined]);
		expect(code('lib/agents/agent-root.ts')).toMatch(/interface\s+AgentsOpenRow\s*\{[^}]*\bdetachOthers\?\s*:\s*boolean/);
	});

	it('the document window hands the detach of the event and of the startup hand-off to openRowFromAgentsWindow, which hands it to openAgentRow', () => {
		const page = code(DOCUMENT_PAGE);
		expect(page).toMatch(/function\s+openRowFromAgentsWindow\s*\(\s*key\s*:\s*string\s*,\s*detachOthers\b/);
		const body = functionBody(page, 'openRowFromAgentsWindow')!;
		const call = balanced(body, body.indexOf('openAgentRow('));
		expect(call, 'openAgentRow(key, detachOthers, …)').toMatch(/^\(\s*key\s*,\s*detachOthers\s*,/);
		const listener = listenArgs(page, 'AGENTS_OPEN_ROW_EVENT');
		expect(listener).toMatch(/openRowFromAgentsWindow\(/);
		expect(listener, 'the event payload detachOthers goes along').toMatch(/payload\s*\.\s*detachOthers/);
		const pending = functionBody(page, 'openPendingAgentRow');
		expect(pending, '+page.svelte keeps function openPendingAgentRow()').not.toBeNull();
		expect(pending!, 'the hand-off detachOthers goes along').toMatch(/\.\s*detachOthers/);
		expect(pending!).toMatch(/openRowFromAgentsWindow\(/);
	});
});

// 要件111 ステージ1 第2周a で改めた(2026-12-18・仕様の変更に合わせる。根拠= req-111.md 契約1): Agents のパネルと tmux のパネルは
// Sessions のパネル 1 つになったので、ページを通して隣のパネルに知らせる道は無い。
//   前: ページが <AgentSessionsPanel onSessionEnded={() => tmuxPanel?.refreshSessions()}> を渡し、TmuxPanel が refreshSessions() を外に出す
//   後: Sessions のパネルが endAgentRow の onRefresh で自分の 2 つの一覧を読み直す(ページは onSessionEnded を渡さない)。refreshSessions() は
//       外に出したまま(ページが作った直後に読み直す口)
describe('契約3: after the Sessions panel ends a row, the same panel reads its lists again', () => {
	it('the panel hands endAgentRow an onRefresh that reads again; the page passes no onSessionEnded', () => {
		const panel = code('components/SessionsPanel.svelte');
		expect(panel, 'components/SessionsPanel.svelte must exist').not.toBe('');
		const at = panel.search(/\bendAgentRow\(/);
		expect(at).toBeGreaterThan(-1);
		const call = balanced(panel, at);
		expect(call, 'endAgentRow(row, { …, onRefresh: … })').toMatch(/\bonRefresh\s*:/);
		expect(call.slice(call.search(/\bonRefresh\s*:/)), 'onRefresh reads the lists again').toMatch(/\brefresh\w*\(/);
		expect(panel).toMatch(/export\s+function\s+refreshSessions\s*\(\s*\)\s*:\s*void/);
		const page = code('routes/+page.svelte');
		const tagAt = page.search(/<SessionsPanel\b/);
		expect(tagAt).toBeGreaterThan(-1);
		const tag = page.slice(tagAt, page.indexOf('/>', tagAt));
		expect(tag).not.toMatch(/\bonSessionEnded=/);
		expect(page).not.toMatch(/<AgentSessionsPanel\b|<TmuxPanel\b/);
	});
});

describe('契約2: the Agents window may show the message sheet (capability)', () => {
	it('agents.json allows dialog:allow-message and no other dialog permission', () => {
		const cap = JSON.parse(readFileSync(resolve(SRC, '../src-tauri/capabilities/agents.json'), 'utf8')) as { windows: string[]; permissions: Array<string | { identifier: string }> };
		expect(cap.windows).toEqual(['agents']);
		const ids = cap.permissions.map((p) => (typeof p === 'string' ? p : p.identifier));
		expect(ids).toContain('core:default');
		expect(ids.filter((p) => p.startsWith('dialog:'))).toEqual(['dialog:allow-message']);
		for (const prefix of ['opener:', 'fs:', 'shell:']) expect(ids.filter((p) => p.startsWith(prefix))).toEqual([]);
	});
});
