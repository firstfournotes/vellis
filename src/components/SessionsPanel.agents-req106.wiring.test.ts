/**
 * 要件111 第2周a で AgentSessionsPanel.req106.wiring.test.ts から移した(2026-12-18)。部品は `SessionsPanel.svelte`
 * (決まり= docs/requirements/req-111.md 判断の記録「ステージ1」の 1(C-1)・5(C-3)。TmuxPanel.svelte と AgentSessionsPanel.svelte を置き換える)。
 * A で変えた所(区分=仕様の変更に合わせる。根拠= docs/requirements/req-111.md):
 * - 並び: 状態の順 → 始めた時刻の新しい順(sortAgentPanelRows)→ 待ちが先、あとは最後の動き(tmux の外の行は始めた時刻)の新しい順(契約5)
 * - 印が入ってはいけない欄: 種類の欄を旧 `.agents-row-kind` から `session-kind-<key>`(印と語)に替えた(契約4)
 * 不変(移す)で直したのは: import 先・invoke の偽物に tmux_list の答え(tmux があり、tmux のセッションは無い= エージェントの行はどれも自分の行)を
 * 足したこと・`$lib/events` のモック。
 *
 * --- 以下は移す前の頭のコメント(要件106 周回1) ---
 *
 * 要件106(リポジトリの外の worktree で動くセッションも、リポジトリの窓の Agents のパネルに出し、押せば Main Area に出す)周回1 の
 * 受け入れテスト — 部品 `AgentSessionsPanel.svelte` のフォルダの欄と worktree の印(component プロジェクト・JSDOM)。
 * 正本= docs/requirements/req-106.md 契約2(AC-106-3)・契約1 の 3・4(並び・押したとき)・契約6 の 1(AC-106-7 の Web の側)・決定 11(印)。
 * 純関数の値は src/lib/agents/agent-panel.req106.acceptance.test.ts、Rust の側は src-tauri/tests/acceptance_req106.rs。
 * 要件102・103 のパネルのテスト(./AgentSessionsPanel.req102.wiring.test.ts・./AgentSessionsPanel.req103.wiring.test.ts)は書き換えない。
 *
 * ## 実装への契約(test-writer 2026-12-12 周回1。implementer はこれに従う)
 * - `agent_panel_list` の答えに `worktrees`(行の key → worktree のフォルダ。行の cwd と同じ書き方)が足される。無い答え(今までの形)は
 *   空として扱う。呼び方は今までどおり引数なし
 * - 行ごとに `agentPanelFolderView(row.cwd, listing.rootDisplay, listing.worktrees?.[row.key])`(`$lib/agents/agent-panel`)を使い、
 *   フォルダの欄 `.agents-row-folder` の文字を `.text` にする(欄は今までどおり、文字が空なら出さない)
 * - `.worktree` が真の行には worktree の印を出す:
 *   - `data-testid="agents-worktree-<key>"` の要素。行のボタン(`agents-row-<key>`)の中で、フォルダの欄の中か、そのすぐ隣(前か後ろのきょうだい)
 *   - `title="Worktree"`(マウスを乗せると出る= 決定 11)・`role="img"`・`aria-label="Worktree"`(絵だけなので読み上げにも渡す)
 *   - 中身は部品に直接書いた `<svg>`(`viewBox` あり・`aria-hidden="true"`・`<use>` を使わない・線や丸などの図形を 1 つ以上)。文字を持たない
 *     (`<title>` の文字も置かない= フォルダの欄の `textContent` が欄の文字のままになる。ゲートが欄の文字を `textContent` で読む)
 *   - 押せる部品にしない(`<button>`・`<a>`・`tabindex` を付けない)。印を押しても行が開く(行のボタンの一部)
 * - `worktree` が偽の行には印を出さない。一覧を取り直すたびに付け直す
 * - 並び(`sortAgentPanelRows`)・行を押したとき(`agent_panel_open({ key })`)・Copy Folder Path(`agentPanelFolderPath(row.cwd, home)`)は変えない
 *
 * 罠(既存のテストが見ている所):
 * - 印の絵を sprite の `<symbol>` に足さない(src/lib/ui-invariants-stage2.acceptance.test.ts が、symbol の id をモックの 91 個に限っている。
 *   モックに枝分かれの絵は無い)。先例= `ExplorerItem.svelte` のリンクの印(部品に直接書いた `<svg>`)
 * - `AgentSessionsPanel.svelte` には、コメントも含めて Claude Code のフォルダの名前(ドットで始まる `claude` のフォルダ名に `/` が続く形・
 *   `/` に続く形)を書かない(acceptance_req102b.rs の走査)。色は今あるトークンだけを使う
 *
 * ## 判断の記録(test-writer 2026-12-12)
 * - 印の testid・`title`・読み上げの名前を上のとおりに決めた(契約は「枝分かれの小さな絵・マウスを乗せると `Worktree`」まで。絵の形そのものは
 *   機械で決められないので見ない= 試用での確認項目 2)
 * - 印はフォルダの欄の中でも隣でもよい(欄の文字が長いときの省き方は実装が決める)。どちらでも `.agents-row-folder` の文字は欄の文字だけ
 * - 今までの形の答え(`worktrees` が無い)でも落ちないことを確かめる(要件102 のテストの作り物の答えがその形)
 *
 * ## 赤の源
 * `agentPanelFolderView` が無い(呼ぶと TypeError)・印の要素が無い・外の worktree の行の欄の文字が cwd のまま(`~/work/proj-feature`)なので赤。
 * 実装の前から緑(変えない動きの守り)は 9 本= 「worktree でない行」・「cwd の無い行」・「今までの形の答え」の 2 本・Copy Folder Path・並び・
 * 「外の worktree の行を押す」の 3 本。残りの 7 本が赤。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';

type AnyRow = Record<string, unknown> & { key: string; cwd: string | null };
type Listing = {
	rows: AnyRow[];
	rootDisplay: string;
	home: string;
	remote: boolean;
	tmuxAvailable: boolean;
	claudeFound: boolean;
	codexFound: boolean;
	failure: string | null;
	defaultName: string;
	worktrees?: Record<string, string>;
};
type OpenAnswer =
	| { action: 'shown' }
	| { action: 'tmux'; session: string }
	| { action: 'attach'; id: string; name: string }
	| { action: 'notice'; text: string }
	| { action: 'nothing' };

const NOW = 1_796_900_000_000;
const HOME = '/Users/someone';
/** リポジトリの窓の root・その外にある worktree のフォルダ・リポジトリの中の worktree のフォルダ(行の cwd と同じ書き方)。 */
const ROOT_DISPLAY = '~/work/proj';
const WT = '~/work/proj-feature';
const INNER = '~/work/proj/.claude/worktrees/x';

function row(key: string, over: Record<string, unknown> = {}): AnyRow {
	return {
		key,
		kind: 'claude',
		origin: { place: 'vellis', session_id: 7, label: 'main', root_name: 'proj', tab_title: 'Terminal' },
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name: 'fix-tests',
		cwd: ROOT_DISPLAY,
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

/** リポジトリの中の行(worktree でない)。 */
const IN_ROOT = row('pid:101', { origin: { place: 'tmux', tty: 'ttys031', session: 'proj' }, name: 'main-work', cwd: ROOT_DISPLAY });
const IN_SRC = row('terminal:7', {
	status: { kind: 'done' },
	display: { symbol: '✓', label: 'Done', detail: null },
	name: 'release-notes',
	cwd: `${ROOT_DISPLAY}/src`,
	started_at_ms: NOW - 100_000,
});
/** submodule の中の行(worktree ではない)。 */
const SUBMODULE = row('pid:204', {
	kind: 'codex',
	origin: { place: 'app', name: 'iTerm', tty: 'ttys004' },
	status: { kind: 'unknown' },
	display: { symbol: '?', label: 'Unknown', detail: null },
	name: '—',
	cwd: `${ROOT_DISPLAY}/vendor/sub`,
});
/** リポジトリの外の worktree の行(tmux・Background)。 */
const WT_TMUX = row('pid:201', {
	origin: { place: 'tmux', tty: 'ttys041', session: 'feature' },
	status: { kind: 'working' },
	display: { symbol: '●', label: 'Working', detail: null },
	name: 'feature-work',
	cwd: WT,
	started_at_ms: NOW - 300_000,
});
const WT_BG = row('pid:202', { origin: { place: 'background', tty: null }, name: 'nightly', cwd: `${WT}/src`, started_at_ms: NOW - 50_000 });
/** リポジトリの中の worktree の行。 */
const INNER_TMUX = row('pid:203', {
	origin: { place: 'tmux', tty: 'ttys042', session: 'inner' },
	status: { kind: 'needs_permission' },
	display: { symbol: '◆', label: 'Needs permission', detail: null },
	name: 'inner-fix',
	cwd: `${INNER}/src`,
	started_at_ms: NOW - 700_000,
});

const WORKTREES: Record<string, string> = { 'pid:201': WT, 'pid:202': WT, 'pid:203': INNER };
const MARKED = ['pid:201', 'pid:202', 'pid:203'];
const UNMARKED = ['pid:101', 'terminal:7', 'pid:204'];

let listing: Listing;
/** tmux_list の答え(要件111 で足した道具)。tmux があり、tmux のセッションは無い= エージェントの行はどれも自分の行で出る。 */
const tmuxListing = { available: true, remote: false, defaultName: 'proj', rows: [] as unknown[] };
let openAnswer: OpenAnswer = { action: 'shown' };
const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];
const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (cmd === 'agent_panel_list') return JSON.parse(JSON.stringify(listing));
	if (cmd === 'agent_panel_open') return openAnswer;
	if (cmd === 'tmux_list') return JSON.parse(JSON.stringify(tmuxListing));
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

const handlers = new Map<string, Array<(event: { payload: unknown }) => void>>();
const fakeListen = async (event: string, cb: (event: { payload: unknown }) => void) => {
	const list = handlers.get(event) ?? [];
	list.push(cb);
	handlers.set(event, list);
	return () => {
		const now = handlers.get(event) ?? [];
		handlers.set(
			event,
			now.filter((h) => h !== cb)
		);
	};
};
vi.mock('@tauri-apps/api/event', () => ({
	listen: vi.fn((event: string, cb: (event: { payload: unknown }) => void) => fakeListen(event, cb)),
	emit: vi.fn(async () => undefined),
}));
vi.mock('$lib/events', () => ({ listen: vi.fn((event: string, cb: (event: { payload: unknown }) => void) => fakeListen(event, cb)) }));

import SessionsPanel from './SessionsPanel.svelte';
import { agentPanelFolder, agentPanelFolderPath, agentPanelFolderView } from '$lib/agents/agent-panel';
import { buildSessionRows } from '$lib/sessions/session-rows';
import { AGENTS_SNAPSHOT_EVENT, type AgentRow } from '$lib/agents/snapshot';

const ROOT_URI = 'file:///Users/someone/work/proj';
const of = (cmd: string) => calls.filter((c) => c.cmd === cmd);
const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
const menuItem = (label: string) => {
	const item = menuItems().find((el) => el.textContent?.trim() === label);
	expect(item, `menu item ${label} (found: ${menuItems().map((e) => e.textContent?.trim()).join(', ')})`).toBeDefined();
	return item!;
};

const rowEl = (key: string) => screen.getByTestId(`agents-row-${key}`);
/** フォルダの欄の文字(欄が無ければ null)。 */
const folderText = (key: string) => {
	const cell = rowEl(key).querySelector('.agents-row-folder');
	return cell ? text(cell) : null;
};
const markOf = (key: string) => screen.queryByTestId(`agents-worktree-${key}`);
const allMarks = () => [...document.querySelectorAll<HTMLElement>('[data-testid^="agents-worktree-"]')];

function mount() {
	const onOpenTmux = vi.fn();
	const onOpenAttach = vi.fn();
	const result = render(SessionsPanel, { props: { rootUri: ROOT_URI, active: true, onOpenTmux, onOpenAttach } as never });
	return { ...result, onOpenTmux, onOpenAttach };
}

async function settled() {
	await tick();
	await Promise.resolve();
	await tick();
}

/** 一覧が描かれるまで待つ。 */
async function drawn(key = 'pid:101') {
	await waitFor(() => expect(screen.getByTestId(`agents-row-${key}`)).toBeTruthy());
	await settled();
}

function emitSnapshot() {
	for (const h of handlers.get(AGENTS_SNAPSHOT_EVENT) ?? []) h({ payload: { machines: [] } });
}

beforeEach(() => {
	listing = {
		rows: [IN_ROOT, WT_BG, SUBMODULE, IN_SRC, INNER_TMUX, WT_TMUX],
		rootDisplay: ROOT_DISPLAY,
		home: HOME,
		remote: false,
		tmuxAvailable: true,
		claudeFound: true,
		codexFound: true,
		failure: null,
		defaultName: 'proj',
		worktrees: { ...WORKTREES },
	};
	openAnswer = { action: 'shown' };
	calls.length = 0;
	invoke.mockClear();
	handlers.clear();
});

afterEach(() => {
	cleanup();
});

// ---------------------------------------------------------------------------
// AC-106-3 フォルダの欄の文字と印
// ---------------------------------------------------------------------------

describe('AC-106-3: フォルダの欄(契約2)', () => {
	it('窓の root の外にある worktree の行: 欄の文字は <worktree のフォルダ名>・<フォルダ名>/<相対>。印が付く', async () => {
		mount();
		await drawn();
		expect(folderText('pid:201')).toBe('proj-feature');
		expect(folderText('pid:202')).toBe('proj-feature/src');
		expect(markOf('pid:201')).not.toBeNull();
		expect(markOf('pid:202')).not.toBeNull();
		// 行のどこにも、cwd のパス(`~/work/proj-feature…`)は出ない。
		expect(text(rowEl('pid:201'))).not.toContain('~/work');
		expect(text(rowEl('pid:202'))).not.toContain('~/work');
	});

	it('窓の root の中の worktree の行: 欄の文字は今までの相対のまま。印だけ足す', async () => {
		mount();
		await drawn();
		expect(folderText('pid:203')).toBe('.claude/worktrees/x/src');
		expect(markOf('pid:203')).not.toBeNull();
	});

	it('worktree でない行(root そのもの・中のフォルダ・submodule): 欄の文字は今のまま・印なし', async () => {
		mount();
		await drawn();
		expect(folderText('pid:101')).toBe('.');
		expect(folderText('terminal:7')).toBe('src');
		expect(folderText('pid:204')).toBe('vendor/sub');
		for (const key of UNMARKED) expect(markOf(key), key).toBeNull();
	});

	it('どの行も、欄の文字は agentPanelFolderView(…).text と一字ずつ同じ(印は欄に文字を足さない)。印の有無は .worktree', async () => {
		mount();
		await drawn();
		for (const r of listing.rows) {
			const view = agentPanelFolderView(r.cwd, listing.rootDisplay, listing.worktrees?.[r.key]);
			expect(folderText(r.key), r.key).toBe(view.text);
			expect(markOf(r.key) !== null, `${r.key}: the mark`).toBe(view.worktree);
		}
		expect(allMarks().map((el) => el.getAttribute('data-testid')).sort()).toEqual(MARKED.map((key) => `agents-worktree-${key}`).sort());
	});

	it('cwd の無い行は、欄も印も出さない', async () => {
		listing = { ...listing, rows: [IN_ROOT, row('pid:300', { cwd: null, name: 'no-cwd' })], worktrees: {} };
		mount();
		await drawn('pid:300');
		expect(folderText('pid:300')).toBeNull();
		expect(markOf('pid:300')).toBeNull();
	});
});

describe('AC-106-3: worktree の印(決定 11= 枝分かれの小さな絵・マウスを乗せると Worktree)', () => {
	it('印は title="Worktree"・role="img"・aria-label="Worktree"。中身は部品に直接書いた svg(viewBox・aria-hidden・図形あり・<use> なし)で、文字を持たない', async () => {
		mount();
		await drawn();
		for (const key of MARKED) {
			const mark = markOf(key);
			expect(mark, `${key}: the mark`).not.toBeNull();
			expect(mark!.getAttribute('title'), key).toBe('Worktree');
			expect(mark!.getAttribute('role'), key).toBe('img');
			expect(mark!.getAttribute('aria-label'), key).toBe('Worktree');
			expect(text(mark), `${key}: the mark has no words of its own`).toBe('');
			const svgs = mark!.querySelectorAll('svg');
			expect(svgs.length, `${key}: one picture`).toBe(1);
			const svg = svgs[0]!;
			expect((svg.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number).filter((n) => Number.isFinite(n)), `${key}: viewBox`).toHaveLength(4);
			expect(svg.getAttribute('aria-hidden'), key).toBe('true');
			expect(svg.querySelector('use'), `${key}: drawn in the component, not a sprite symbol`).toBeNull();
			expect(svg.querySelectorAll('path, circle, line, polyline, rect, ellipse').length, `${key}: shapes`).toBeGreaterThan(0);
		}
	});

	it('印は行のボタンの中、フォルダの欄の中かすぐ隣にある', async () => {
		mount();
		await drawn();
		for (const key of MARKED) {
			const mark = markOf(key)!;
			const line = rowEl(key);
			const folder = line.querySelector('.agents-row-folder');
			expect(line.contains(mark), `${key}: inside the row`).toBe(true);
			expect(folder, `${key}: the folder cell`).not.toBeNull();
			expect(folder!.contains(mark) || folder!.nextElementSibling === mark || folder!.previousElementSibling === mark, `${key}: at the folder cell`).toBe(true);
			// 状態・名前・種類・場所の欄の中には置かない。
			// 要件111 で改めた(根拠= req-111.md 契約4)。前: 種類の欄は `.agents-row-kind`。後: 種類は `session-kind-<key>`(印と語。旧 `.agents-row-kind` は無い)。
			for (const other of ['.agents-row-status', '.agents-row-name', `[data-testid="session-kind-${key}"]`, '.agents-row-place', '.agents-row-subagents']) {
				expect(line.querySelector(other)?.contains(mark) ?? false, `${key}: not in ${other}`).toBe(false);
			}
		}
	});

	it('印は押せる部品ではない: 印を押すと、その行が開く(渡すのは key だけ)', async () => {
		const { onOpenTmux } = mount();
		await drawn();
		openAnswer = { action: 'tmux', session: 'feature' };
		const mark = markOf('pid:201')!;
		expect(mark, 'the mark').not.toBeNull();
		expect(['BUTTON', 'A', 'INPUT']).not.toContain(mark.tagName);
		expect(mark.hasAttribute('tabindex')).toBe(false);
		expect(mark.querySelector('button, a, [tabindex]')).toBeNull();
		await fireEvent.click(mark);
		await waitFor(() => expect(of('agent_panel_open')).toHaveLength(1));
		expect(of('agent_panel_open')[0]!.args).toEqual({ key: 'pid:201' });
		await waitFor(() => expect(onOpenTmux).toHaveBeenCalledWith('feature', false));
	});

	it('一覧を取り直すたびに付け直す(AGENTS_SNAPSHOT_EVENT → 新しい答えの worktrees)', async () => {
		mount();
		await drawn();
		expect(allMarks()).toHaveLength(3);
		await waitFor(() => expect(handlers.get(AGENTS_SNAPSHOT_EVENT)?.length ?? 0).toBeGreaterThan(0));
		const added = row('pid:205', { origin: { place: 'tmux', tty: 'ttys050', session: 'rel' }, name: 'rel-work', cwd: '~/work/proj-rel/docs' });
		listing = { ...listing, rows: [IN_ROOT, WT_BG, added], worktrees: { 'pid:202': WT, 'pid:205': '~/work/proj-rel' } };
		emitSnapshot();
		await waitFor(() => expect(screen.getByTestId('agents-row-pid:205')).toBeTruthy());
		await waitFor(() => expect(screen.queryByTestId('agents-row-pid:201')).toBeNull());
		expect(folderText('pid:205')).toBe('proj-rel/docs');
		expect(allMarks().map((el) => el.getAttribute('data-testid')).sort()).toEqual(['agents-worktree-pid:202', 'agents-worktree-pid:205']);
		expect(folderText('pid:202')).toBe('proj-feature/src');
		expect(folderText('pid:101')).toBe('.');
	});
});

// ---------------------------------------------------------------------------
// 変えないもの(実装の前から緑= 守り)
// ---------------------------------------------------------------------------

describe('AC-106-3 / AC-106-7: 今までの形の答え(worktrees が無い・空)は今までどおり描く', () => {
	it.each([
		['無い', undefined],
		['空', {}],
	] as Array<[string, Record<string, string> | undefined]>)('worktrees が%s → 欄の文字は agentPanelFolder のまま・印なし', async (_label, worktrees) => {
		const next: Listing = { ...listing };
		if (worktrees === undefined) delete next.worktrees;
		else next.worktrees = worktrees;
		listing = next;
		mount();
		await drawn();
		for (const r of listing.rows) expect(folderText(r.key), r.key).toBe(agentPanelFolder(r.cwd, listing.rootDisplay));
		expect(folderText('pid:201')).toBe(WT);
		expect(folderText('pid:202')).toBe(`${WT}/src`);
		expect(allMarks()).toHaveLength(0);
	});
});

describe('AC-106-3(契約2 の 4): Copy Folder Path は cwd のパス', () => {
	async function rightClick(key: string) {
		await fireEvent.contextMenu(rowEl(key));
		await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(2));
	}

	it('外の worktree の行: worktree のフォルダではなく、cwd を home で戻した絶対パスを書き写す。メニューの項目は今までどおり', async () => {
		const writeText = vi.fn(async (_text: string) => undefined);
		Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
		mount();
		await drawn();

		await rightClick('pid:202');
		// 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1・AC-110-1): 右クリックのメニューの末尾(Copy Folder Path の後)に End Session… を足す。
		// 要件116 で改めた(2026-12-16・仕様の変更に合わせる。根拠= req-116.md 起案時判断 (a)(f)・契約1): Copy Folder Path の後・End Session… の前に Rename Session… が入る。
		expect(menuItems().map((el) => el.textContent?.trim())).toEqual(['Open', 'Copy Folder Path', 'Rename Session…', 'End Session…']);
		await fireEvent.click(menuItem('Copy Folder Path'));
		await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
		expect(writeText).toHaveBeenLastCalledWith('/Users/someone/work/proj-feature/src');
		expect(agentPanelFolderPath(WT_BG.cwd, HOME)).toBe('/Users/someone/work/proj-feature/src');

		await rightClick('pid:201');
		// 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1・AC-110-1): 右クリックのメニューの末尾(Copy Folder Path の後)に End Session… を足す。
		// 要件116 で改めた(2026-12-16・仕様の変更に合わせる。根拠= req-116.md 起案時判断 (a)(f)・契約1): Copy Folder Path の後・End Session… の前に Rename Session… が入る。
		expect(menuItems().map((el) => el.textContent?.trim())).toEqual(['Open', 'Open and Detach Others', 'Copy Folder Path', 'Rename Session…', 'End Session…']);
		await fireEvent.click(menuItem('Copy Folder Path'));
		await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
		expect(writeText).toHaveBeenLastCalledWith('/Users/someone/work/proj-feature');

		await rightClick('pid:203');
		await fireEvent.click(menuItem('Copy Folder Path'));
		await waitFor(() => expect(writeText).toHaveBeenCalledTimes(3));
		expect(writeText).toHaveBeenLastCalledWith('/Users/someone/work/proj/.claude/worktrees/x/src');
		expect(of('agent_panel_open')).toHaveLength(0);
	});
});

// 要件111 で改めた(根拠= req-111.md 契約5)。前: 状態の順 → 始めた時刻の新しい順(sortAgentPanelRows)= pid:203・pid:201・terminal:7・pid:202・pid:101・pid:204。
// 後: 待ちの行が先、あとは最後の動き(tmux の外の行は始めた時刻)の新しい順= pid:203・pid:202・terminal:7・pid:201・pid:101・pid:204(同じ時刻は来た順)。
// 外の worktree の行を別にまとめないことは同じ。
describe('契約1 の 3 → 要件111 契約5: 並びは待ちが先・最後の動きの新しい順。外の worktree の行を別にまとめない', () => {
	it('worktree の行は、ほかの行と混ざって buildSessionRows の順に並ぶ', async () => {
		mount();
		await drawn();
		const order = [...document.querySelectorAll<HTMLElement>('[data-testid^="agents-row-"]')].map((el) =>
			el.getAttribute('data-testid')!.slice('agents-row-'.length)
		);
		expect(order).toEqual(
			buildSessionRows({
				tmuxRows: [],
				agentRows: listing.rows as unknown as AgentRow[],
				rootDisplay: listing.rootDisplay,
				worktrees: listing.worktrees,
			}).map((r) => r.key)
		);
		expect(order).toEqual(['pid:203', 'pid:202', 'terminal:7', 'pid:201', 'pid:101', 'pid:204']);
	});
});

describe('AC-106-2・AC-106-6・AC-106-7 のパネルの側: 外の worktree の行を押す(契約1 の 4・契約6 の 1)', () => {
	async function press(key: string) {
		await fireEvent.click(rowEl(key));
		await waitFor(() => expect(of('agent_panel_open').length).toBeGreaterThan(0));
		await settled();
	}

	it('tmux の行: agent_panel_open({ key }) だけを送り、答え tmux → onOpenTmux(session, false)。1 行は出ない', async () => {
		const { onOpenTmux, onOpenAttach } = mount();
		await drawn();
		openAnswer = { action: 'tmux', session: 'feature' };
		await press('pid:201');
		const args = of('agent_panel_open')[0]!.args!;
		expect(Object.keys(args)).toEqual(['key']);
		expect(args).toEqual({ key: 'pid:201' });
		expect(onOpenTmux).toHaveBeenCalledTimes(1);
		expect(onOpenTmux).toHaveBeenCalledWith('feature', false);
		expect(onOpenAttach).not.toHaveBeenCalled();
		expect(screen.queryByTestId('agents-click-notice')).toBeNull();
	});

	it('Background の行: 答え attach → onOpenAttach(id, name)。1 行は出ない', async () => {
		const { onOpenTmux, onOpenAttach } = mount();
		await drawn();
		openAnswer = { action: 'attach', id: 'd14cba8b', name: 'nightly' };
		await press('pid:202');
		expect(of('agent_panel_open')[0]!.args).toEqual({ key: 'pid:202' });
		expect(onOpenAttach).toHaveBeenCalledTimes(1);
		expect(onOpenAttach).toHaveBeenCalledWith('d14cba8b', 'nightly');
		expect(onOpenTmux).not.toHaveBeenCalled();
		expect(screen.queryByTestId('agents-click-notice')).toBeNull();
	});

	it('Rust にパスを渡さない: agent_panel_list は引数なし・どの呼び出しの引数にも cwd・worktree のフォルダ・home が無い', async () => {
		mount();
		await drawn();
		openAnswer = { action: 'tmux', session: 'feature' };
		await press('pid:201');
		await press('pid:203');
		expect(of('agent_panel_list').length).toBeGreaterThan(0);
		for (const call of of('agent_panel_list')) expect(call.args ?? {}).toEqual({});
		for (const call of calls) {
			const sent = JSON.stringify(call.args ?? {});
			for (const needle of ['proj-feature', 'worktrees', '~/', HOME, 'file://']) expect(sent, `${call.cmd} ${sent}`).not.toContain(needle);
		}
	});
});
