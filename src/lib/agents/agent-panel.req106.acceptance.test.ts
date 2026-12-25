/**
 * 要件106(リポジトリの外の worktree で動くセッションも、リポジトリの窓の Agents のパネルに出し、押せば Main Area に出す)周回1 の
 * 受け入れテスト — Web の純関数(unit プロジェクト)。
 * 正本= docs/requirements/req-106.md 契約2(AC-106-3)・契約1 の 3(並び)・契約5 の 2(AC-106-6 の文言)・契約6(AC-106-7 の Web の側)。
 * Rust の側(パネルの範囲・worktree のフォルダを一覧の答えに足す)は src-tauri/tests/acceptance_req106.rs、部品の側は
 * src/components/AgentSessionsPanel.req106.wiring.test.ts、文言の置き場と出し方は ./agent-root.req103.acceptance.test.ts(R4 で書き換え済み)。
 *
 * ## 実装への契約(test-writer 2026-12-12 周回1。implementer はこれに従う)
 * `src/lib/agents/agent-panel.ts` に足す(今ある関数・型は変えない):
 * ```ts
 * export interface AgentPanelFolderView {
 *   text: string;      // フォルダの欄の文字
 *   worktree: boolean; // worktree の印を付けるか
 * }
 * export function agentPanelFolderView(cwd: string | null, rootDisplay: string, worktreeDir?: string | null): AgentPanelFolderView;
 * ```
 * - `worktreeDir` = その行の worktree のフォルダ(Rust の `agent_panel_list` の答えの `worktrees[row.key]`。行の cwd と同じ書き方= `~/…` か絶対)。
 *   worktree の中でない行には無い(省く・`undefined`・`null`・空文字のどれでも同じ)
 * - `worktreeDir` が無い → `{ text: agentPanelFolder(cwd, rootDisplay), worktree: false }`(今までどおり)
 * - cwd が無い(`null`)→ `{ text: '', worktree: false }`(`worktreeDir` があっても。欄そのものが出ないので印も出さない)
 * - `worktreeDir` があり、cwd が root かその下(フォルダの区切りの単位で比べる。`agentPanelFolder` と同じ比べ方)
 *   → `{ text: agentPanelFolder(cwd, rootDisplay), worktree: true }`(文字は今までどおり・印だけ足す= 契約2 の 3)
 * - `worktreeDir` があり、cwd が root の外 → 文字は `<worktreeDir の最後のフォルダ名>`(cwd が worktreeDir そのもの)か
 *   `<フォルダ名>/<worktreeDir からの相対>`(その下)。`worktree: true`(契約2 の 2)。末尾の `/` は無いものとして比べる
 * - (起こらないはずの入力)`worktreeDir` があるのに cwd がその下でない → 文字は `agentPanelFolder(cwd, rootDisplay)` のまま・`worktree: true`
 * `AgentPanelListing`(同じファイル)に任意の欄を足す: `worktrees?: Record<string, string>`(行の key → worktree のフォルダ。
 * Rust はいつも送る〔worktree の行が無ければ空のオブジェクト〕。型で任意にするのは、今までの形の答えを作っている要件102 のテストを変えないため)。
 * 行の形(`AgentRow`)・`agentPanelRowView(row, rootDisplay)` の答え(10 個の欄)・`agentPanelFolder`・`agentPanelFolderPath`・`sortAgentPanelRows` は変えない。
 * `src/lib/agents/agent-root.ts` の `NOT_UNDER_THIS_FOLDER_NOTICE` は名前・置き場・使い方をそのままに、値だけ `This session can't be shown here.` にする。
 *
 * 罠(既存のテストが見ている所):
 * - `agent-panel.ts`・`AgentSessionsPanel.svelte` には、コメントも含めて Claude Code のフォルダの名前(ドットで始まる `claude` のフォルダ名に `/` が
 *   続く形・`/` に続く形)を書かない(acceptance_req102b.rs の走査。例を書くなら `proj/wt/x` のような名前にする)。`src/lib/agents/**` のコメントの外も同じ
 *   (agents-window.acceptance.test.ts)
 * - `agent-panel.ts` に色のリテラル・`--color-` を書かない(agent-panel.req102.acceptance.test.ts)
 * - 文言 `This session can't be shown here.` は、フロントのコード(コメントの外)で `agent-root.ts` の 1 か所にだけ書く(R4 の 3 本目)
 *
 * ## 判断の記録(test-writer 2026-12-12)
 * - 欄の文字と印は Web の純関数で作る(`agentPanelFolder` と同じ文字の比べ方をそのまま使える。Rust は「どの行がどの worktree のフォルダの中か」だけを
 *   答えに足す)。`agentPanelRowView` の答えは要件102 のテストが 10 個の欄と一字ずつ比べているので、欄を足さず、別の関数にした
 * - cwd の無い行に worktree のフォルダが渡されることは無い(Rust は cwd から決める)が、渡されても欄は空・印なしにした(印だけが浮かない)
 * - worktree のフォルダが cwd を含まない入力は起こらない(Rust が行の cwd と同じ書き方で渡す)。起きたときは文字を今までどおり(cwd のまま)にし、
 *   印は付ける(worktree であることは Rust が決めたので、そのまま信じる)
 * - AC-106-6 の「外の worktree の行では出ない」は、Rust がその行に `tmux`・`attach` を答える(acceptance_req106.rs の AC-106-2)ことと、
 *   その答えでは `onNothing` が呼ばれない(今ある agent-panel-open.req103.acceptance.test.ts)ことの組で成り立つ。ここでは文言だけを見る
 *
 * ## 赤の源
 * `agentPanelFolderView` が無い(import した値が undefined → 呼ぶと TypeError)ので、それを呼ぶテストが赤。`NOT_UNDER_THIS_FOLDER_NOTICE` の値が
 * 古いので文言の 1 本が赤。型(`AgentPanelFolderView`・`AgentPanelListing.worktrees`)が無いので `pnpm check` も赤。
 * 実装の前から緑(変えない動きの守り): 「変えないもの」の describe の 5 本。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
	agentPanelFolder,
	agentPanelFolderPath,
	agentPanelFolderView,
	agentPanelRowView,
	sortAgentPanelRows,
	type AgentPanelFolderView,
	type AgentPanelListing,
} from './agent-panel';
import { NOT_UNDER_THIS_FOLDER_NOTICE } from './agent-root';
import type { AgentRow, Origin } from './snapshot';

const REPO_ROOT = resolve(__dirname, '../../..');
const NOW = 1_796_900_000_000;

/** リポジトリの窓の root と、その外にある worktree のフォルダ(行の cwd と同じ書き方)。 */
const ROOT = '~/work/proj';
const WT = '~/work/proj-feature';
/** リポジトリの中の worktree のフォルダ。 */
const INNER = '~/work/proj/.claude/worktrees/x';

function row(key: string, over: Partial<AgentRow> = {}): AgentRow {
	return {
		key,
		kind: 'claude',
		origin: { place: 'tmux', tty: 'ttys003', session: 'coo' } as Origin,
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name: 'fix-tests',
		cwd: ROOT,
		session_id: null,
		pid: 4101,
		started_at_ms: NOW - 900_000,
		changed_at_ms: NOW - 60_000,
		msg: null,
		children: [],
		active_children: 0,
		usage: null,
		...over,
	};
}

// ---------------------------------------------------------------------------
// AC-106-3(契約2 の 2): 窓の root の外にある worktree の行
// ---------------------------------------------------------------------------

describe('AC-106-3: 窓の root の外にある worktree の行 — 欄の文字は <worktree のフォルダ名> か <フォルダ名>/<その下の相対>。印が付く', () => {
	it.each([
		// [cwd, 窓の root, worktree のフォルダ, 欄の文字]
		[WT, ROOT, WT, 'proj-feature'],
		[`${WT}/src`, ROOT, WT, 'proj-feature/src'],
		[`${WT}/src/lib/agents`, ROOT, WT, 'proj-feature/src/lib/agents'],
		['/Volumes/work/wt/feature-x', '/Users/someone/proj', '/Volumes/work/wt/feature-x', 'feature-x'],
		['/Volumes/work/wt/feature-x/docs', '/Users/someone/proj', '/Volumes/work/wt/feature-x', 'feature-x/docs'],
		['/private/tmp/wt/fix-1/a b', ROOT, '/private/tmp/wt/fix-1', 'fix-1/a b'],
		['~/作業/枝 1/src', ROOT, '~/作業/枝 1', '枝 1/src'],
		['/wt/src', '/Users/someone/proj', '/wt', 'wt/src'],
	])('cwd %s・root %s・worktree %s → %s', (cwd, root, dir, text) => {
		expect(agentPanelFolderView(cwd, root, dir)).toEqual({ text, worktree: true });
	});

	it('末尾の / は無いものとして比べる(cwd・root・worktree のフォルダのどれに付いていても)', () => {
		expect(agentPanelFolderView(`${WT}/`, ROOT, WT)).toEqual({ text: 'proj-feature', worktree: true });
		expect(agentPanelFolderView(WT, `${ROOT}/`, `${WT}/`)).toEqual({ text: 'proj-feature', worktree: true });
		expect(agentPanelFolderView(`${WT}/src/`, `${ROOT}/`, `${WT}/`)).toEqual({ text: 'proj-feature/src', worktree: true });
	});

	it('フォルダの区切りの単位で比べる: 名前が前方一致するだけの root は「中」にしない', () => {
		// `~/work/proj-feature` は文字では `~/work/proj` で始まるが、root の外。相対の文字(`-feature/src` など)にしない。
		expect(agentPanelFolderView(`${WT}/src`, ROOT, WT)).toEqual({ text: 'proj-feature/src', worktree: true });
		expect(agentPanelFolderView('~/work/proj2', ROOT, '~/work/proj2')).toEqual({ text: 'proj2', worktree: true });
	});

	it('worktree のフォルダが cwd を含まない(起こらないはずの入力)→ 文字は今までどおり cwd のまま。名前が前方一致するだけのフォルダの名前を使わない', () => {
		expect(agentPanelFolderView('~/work/wt-2/src', ROOT, '~/work/wt')).toEqual({ text: '~/work/wt-2/src', worktree: true });
		expect(agentPanelFolderView('/opt/elsewhere', ROOT, WT)).toEqual({ text: '/opt/elsewhere', worktree: true });
	});

	it('欄の文字は worktree のフォルダの親を含まない(名前とその下の相対だけ)', () => {
		for (const cwd of [WT, `${WT}/src`, `${WT}/a/b/c`]) {
			const view = agentPanelFolderView(cwd, ROOT, WT);
			expect(view.text.startsWith('proj-feature')).toBe(true);
			expect(view.text).not.toContain('~');
			expect(view.text).not.toContain('work/');
			expect(view.text.startsWith('/')).toBe(false);
		}
	});
});

// ---------------------------------------------------------------------------
// AC-106-3(契約2 の 3): 窓の root の中の行
// ---------------------------------------------------------------------------

describe('AC-106-3: 窓の root の中の行 — 欄の文字は今までどおり(root からの相対・root そのものは .)。worktree の中なら印だけ足す', () => {
	it.each([
		// リポジトリの窓に出る、リポジトリの中の worktree の行(質問 10)
		[INNER, ROOT, INNER, '.claude/worktrees/x'],
		[`${INNER}/src`, ROOT, INNER, '.claude/worktrees/x/src'],
		// worktree のフォルダを root にした窓(契約1 の 2)
		[WT, WT, WT, '.'],
		[`${WT}/src`, WT, WT, 'src'],
		[`${WT}/src/`, `${WT}/`, `${WT}/`, 'src'],
		// worktree の中のフォルダを root にした窓
		[`${WT}/src/lib`, `${WT}/src`, WT, 'lib'],
		[`${WT}/src`, `${WT}/src`, WT, '.'],
		// root が /
		['/wt/a', '/', '/wt', 'wt/a'],
	])('cwd %s・root %s・worktree %s → %s と印', (cwd, root, dir, text) => {
		expect(agentPanelFolderView(cwd, root, dir)).toEqual({ text, worktree: true });
		expect(text, '文字は agentPanelFolder のまま').toBe(agentPanelFolder(cwd, root));
	});
});

// ---------------------------------------------------------------------------
// AC-106-3(契約2 の 1 の裏): worktree でない行
// ---------------------------------------------------------------------------

describe('AC-106-3: worktree でない行 — 欄の文字は今のまま・印なし', () => {
	const CASES: Array<[string | null, string]> = [
		[ROOT, ROOT],
		[`${ROOT}/`, ROOT],
		[`${ROOT}/src`, ROOT],
		[`${ROOT}/vendor/sub`, ROOT],
		['~/work/proj-other', ROOT],
		['/opt/elsewhere', ROOT],
		['/a/b', '/'],
		[null, ROOT],
	];

	it.each(CASES)('cwd %s・root %s: worktree のフォルダが無い(省く・undefined・null・空文字)→ agentPanelFolder の文字・印なし', (cwd, root) => {
		const before = agentPanelFolder(cwd, root);
		const views: AgentPanelFolderView[] = [
			agentPanelFolderView(cwd, root),
			agentPanelFolderView(cwd, root, undefined),
			agentPanelFolderView(cwd, root, null),
			agentPanelFolderView(cwd, root, ''),
		];
		for (const view of views) expect(view).toEqual({ text: before, worktree: false });
	});

	it('欄の文字の例(要件102 の AC-102-4 のまま)', () => {
		expect(agentPanelFolderView(ROOT, ROOT)).toEqual({ text: '.', worktree: false });
		expect(agentPanelFolderView(`${ROOT}/src`, ROOT)).toEqual({ text: 'src', worktree: false });
		// submodule の中の行は worktree ではない(Rust が worktree のフォルダを渡さない)。
		expect(agentPanelFolderView(`${ROOT}/vendor/sub`, ROOT)).toEqual({ text: 'vendor/sub', worktree: false });
		expect(agentPanelFolderView('/opt/elsewhere', ROOT)).toEqual({ text: '/opt/elsewhere', worktree: false });
		expect(agentPanelFolderView(null, ROOT)).toEqual({ text: '', worktree: false });
	});

	it('cwd の無い行は、worktree のフォルダを渡されても欄が空・印なし', () => {
		expect(agentPanelFolderView(null, ROOT, WT)).toEqual({ text: '', worktree: false });
	});

	it('答えは { text, worktree } の 2 つだけ(パスを足さない)', () => {
		for (const view of [agentPanelFolderView(`${WT}/src`, ROOT, WT), agentPanelFolderView(`${ROOT}/src`, ROOT), agentPanelFolderView(null, ROOT)]) {
			expect(Object.keys(view).sort()).toEqual(['text', 'worktree']);
			expect(typeof view.text).toBe('string');
			expect(typeof view.worktree).toBe('boolean');
		}
	});
});

// ---------------------------------------------------------------------------
// AC-106-3・AC-106-7(契約6 の 3): 一覧の答えの worktrees
// ---------------------------------------------------------------------------

describe('AC-106-3 / AC-106-7: 一覧の答え(AgentPanelListing)の worktrees は「行の key → worktree のフォルダ」。任意の欄', () => {
	const rows = [
		row('pid:1', { cwd: ROOT }),
		row('pid:2', { cwd: `${ROOT}/src` }),
		row('pid:3', { cwd: WT }),
		row('pid:4', { cwd: `${WT}/src`, origin: { place: 'background', tty: null } }),
		row('pid:5', { cwd: `${INNER}/src` }),
		row('pid:6', { cwd: `${ROOT}/vendor/sub` }),
	];
	const base = {
		rows,
		rootDisplay: ROOT,
		home: '/Users/someone',
		remote: false,
		tmuxAvailable: true,
		claudeFound: true,
		codexFound: true,
		failure: null,
		defaultName: 'proj',
	};
	const cells = (listing: AgentPanelListing) =>
		Object.fromEntries(listing.rows.map((r) => [r.key, agentPanelFolderView(r.cwd, listing.rootDisplay, listing.worktrees?.[r.key])]));

	it('worktrees のある答え: 行ごとに agentPanelFolderView(row.cwd, rootDisplay, worktrees[row.key])', () => {
		const listing: AgentPanelListing = { ...base, worktrees: { 'pid:3': WT, 'pid:4': WT, 'pid:5': INNER } };
		expect(cells(listing)).toEqual({
			'pid:1': { text: '.', worktree: false },
			'pid:2': { text: 'src', worktree: false },
			'pid:3': { text: 'proj-feature', worktree: true },
			'pid:4': { text: 'proj-feature/src', worktree: true },
			'pid:5': { text: '.claude/worktrees/x/src', worktree: true },
			'pid:6': { text: 'vendor/sub', worktree: false },
		});
	});

	it('worktrees が空・無い答え(今までの形)も型に合い、どの行も今までどおり・印なし', () => {
		const empty: AgentPanelListing = { ...base, worktrees: {} };
		const before: AgentPanelListing = { ...base };
		for (const listing of [empty, before]) {
			const got = cells(listing);
			for (const r of listing.rows) expect(got[r.key]).toEqual({ text: agentPanelFolder(r.cwd, ROOT), worktree: false });
		}
		// root の外の cwd は、worktree のフォルダが無ければ今までどおり cwd のまま(名前に縮めない)。
		expect(cells(before)['pid:4']).toEqual({ text: `${WT}/src`, worktree: false });
	});
});

// ---------------------------------------------------------------------------
// AC-106-6(契約5 の 2): 文言
// ---------------------------------------------------------------------------

describe("AC-106-6: 行き先の窓が行を出せなかったときの 1 行は This session can't be shown here.", () => {
	it('一字ずつ同じ(ASCII だけ・1 行・. で終わる)', () => {
		expect(NOT_UNDER_THIS_FOLDER_NOTICE).toBe("This session can't be shown here.");
		const text = String(NOT_UNDER_THIS_FOLDER_NOTICE);
		expect([...text].every((ch) => ch.charCodeAt(0) >= 0x20 && ch.charCodeAt(0) <= 0x7e)).toBe(true);
		expect(text.endsWith('.')).toBe(true);
		expect(text).not.toContain('Not running under this folder');
	});
});

// ---------------------------------------------------------------------------
// 変えないもの(実装の前から緑= 守り)
// ---------------------------------------------------------------------------

/** フロントのコード(テスト・フィクスチャを除く `src/**` の .ts / .svelte)。 */
function frontEndSources(): Array<[string, string]> {
	const out: Array<[string, string]> = [];
	const walk = (abs: string, rel: string) => {
		for (const name of readdirSync(abs).sort()) {
			if (name === '__fixtures__' || name === 'node_modules') continue;
			const next = join(abs, name);
			const nextRel = rel === '' ? name : `${rel}/${name}`;
			if (statSync(next).isDirectory()) walk(next, nextRel);
			else if (/\.(ts|svelte)$/.test(name) && !/\.(test|spec)\.ts$/.test(name) && !name.endsWith('.d.ts')) out.push([nextRel, readFileSync(next, 'utf8')]);
		}
	};
	walk(resolve(REPO_ROOT, 'src'), '');
	return out;
}

describe('AC-106-3 / AC-106-7: 変えないもの(要件102 の関数・並び・command の名前)', () => {
	it('agentPanelFolder は今までどおり: root の外の cwd は、worktree の中でもそのまま返す(要件102 の AC-102-4 を書き換えない)', () => {
		expect(agentPanelFolder(ROOT, ROOT)).toBe('.');
		expect(agentPanelFolder(`${ROOT}/src`, ROOT)).toBe('src');
		expect(agentPanelFolder(`${INNER}/src`, ROOT)).toBe('.claude/worktrees/x/src');
		expect(agentPanelFolder(WT, ROOT)).toBe(WT);
		expect(agentPanelFolder(`${WT}/src`, ROOT)).toBe(`${WT}/src`);
		expect(agentPanelFolder(null, ROOT)).toBe('');
	});

	it('agentPanelRowView(row, rootDisplay) の答えは今までの 10 個の欄だけ。worktree の情報を足さない', () => {
		const view = agentPanelRowView(row('pid:4', { cwd: `${WT}/src` }), ROOT);
		expect(Object.keys(view).sort()).toEqual(['colorToken', 'detail', 'folder', 'key', 'kind', 'label', 'name', 'place', 'subagents', 'symbol']);
		expect(view.folder).toBe(agentPanelFolder(`${WT}/src`, ROOT));
	});

	it('Copy Folder Path は cwd のパス(契約2 の 4): worktree の行でも、worktree のフォルダではなく cwd を home で戻したもの', () => {
		expect(agentPanelFolderPath(`${WT}/src`, '/Users/someone')).toBe('/Users/someone/work/proj-feature/src');
		expect(agentPanelFolderPath(`${INNER}/src`, '/Users/someone')).toBe('/Users/someone/work/proj/.claude/worktrees/x/src');
		expect(agentPanelFolderPath('/Volumes/work/wt/feature-x/docs', '/Users/someone')).toBe('/Volumes/work/wt/feature-x/docs');
	});

	it('並びは今までどおり(状態の順 → 始めた時刻の新しい順= 契約1 の 3)。外の worktree の行を別にまとめない', () => {
		const waiting = { status: { kind: 'needs_permission' }, display: { symbol: '◆', label: 'Needs permission', detail: null } };
		const working = { status: { kind: 'working' }, display: { symbol: '●', label: 'Working', detail: null } };
		const rows = [
			row('in:idle-old', { cwd: ROOT, started_at_ms: NOW - 900_000 }),
			row('wt:idle-new', { cwd: WT, started_at_ms: NOW - 100_000 }),
			row('in:working', { cwd: `${ROOT}/src`, ...working, started_at_ms: NOW - 500_000 }),
			row('wt:waiting', { cwd: `${WT}/src`, ...waiting, started_at_ms: NOW - 800_000 }),
			row('wt:working-new', { cwd: WT, ...working, started_at_ms: NOW - 200_000 }),
			row('in:waiting-new', { cwd: ROOT, ...waiting, started_at_ms: NOW - 300_000 }),
		];
		expect(sortAgentPanelRows(rows).map((r) => r.key)).toEqual(['in:waiting-new', 'wt:waiting', 'wt:working-new', 'in:working', 'wt:idle-new', 'in:idle-old']);
	});

	// 要件111 ステージ1 で改めた(区分 A・仕様の変更に合わせる。根拠= req-111.md 契約7・(e)・(f))。
	// 前: フロントに出る agent_panel_* は agent_panel_list・agent_panel_new_session・agent_panel_open・agent_panel_set_shown の 4 つ。
	// 後: agent_panel_new_session を除く 3 つ。Agents のパネルの「+」→ 名前の欄 → agent_panel_new_session の道がなくなり、作るのは
	//     ページの createSession → tmux_new_session になった。Rust の command(agent_panel_new_session)は残る(フロントが呼ばないだけ)。
	//     command を足さない(契約6 の 4)ことはそのまま見る。
	it('フロントが呼ぶパネルの command は agent_panel_list・agent_panel_open・agent_panel_set_shown の 3 つだけ(足さない= 契約6 の 4。要件111 契約7 で agent_panel_new_session は呼ばない)。agent-panel.ts は IPC を持たない純関数のまま', () => {
		const names = new Set<string>();
		for (const [, src] of frontEndSources()) for (const m of src.matchAll(/['"`](agent_panel_[a-z_]+)['"`]/g)) names.add(m[1]!);
		expect([...names].sort()).toEqual(['agent_panel_list', 'agent_panel_open', 'agent_panel_set_shown']);
		const panel = readFileSync(resolve(REPO_ROOT, 'src/lib/agents/agent-panel.ts'), 'utf8');
		expect(panel).not.toMatch(/\binvoke\s*[<(]|\$lib\/ipc|@tauri-apps/);
	});
});
