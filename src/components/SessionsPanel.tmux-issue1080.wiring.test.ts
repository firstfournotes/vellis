/**
 * main の取り込みで TmuxPanel.issue1080.wiring.test.ts から移した(2026-12-24)。部品は `SessionsPanel.svelte`(要件111 契約1: tmux のパネルと
 * Agents のパネルが 1 つになった)。tmux の行の期待(名前・題・フォルダ・確認の文・改名の欄・送る名前)はどれも同じ。
 * - A(仕様の変更に合わせる。根拠= docs/requirements/req-111.md 契約7・(f)): 名前の欄が無くなり、作るのはページになった。作るのに失敗した 1 行は、
 *   `tmux-name-error` でなく、ページが渡す `showNotice(text)` → `agents-click-notice`。出る文字の期待(sanitize・改行は空白 1 つ)は同じ
 * - B(期待を変えない整理): import 先・prop(`onOpen` → `onOpenTmux`)・`agent_panel_list` の答え・`@tauri-apps/api/event` のモック
 * - 足した: エージェントのいる tmux の行(エージェントの名前が、通したセッション名と同じなら添えない=契約4・AC-113-5)
 *
 * --- 以下は移す前の頭のコメント(TmuxPanel.svelte の名前のまま) ---
 *
 * Issue #1080 の受け入れテスト — tmux のパネル `TmuxPanel.svelte` は、tmux から来た文字を表示にだけ sanitize する
 * (AC1〜AC4・AC7・AC8。component プロジェクト・JSDOM)。
 *
 * tmux 3.8a は、セッション名・ペインの題・フォルダのパスの U+202E・U+200B などをそのまま返す(Issue の実測のコメント)。決まりは
 * #1048・#1049 と同じ=「表示にだけ sanitize を通し、照合・開く先・tmux に渡す名前は生のまま」。Rust の行のデータは変えない。
 *
 * ## implementer への契約(test-writer 決定 2026-12-23)
 * - 行の `.tmux-row-name`・`.tmux-row-title`・`.tmux-row-folder` の文字= `sanitizeUntrustedText`(`$lib/untrusted-text`)を通したもの
 *   - 題が通すと空 → `.tmux-row-title` を描かない。名前が通すと空 → `row.id`(例 `$3`)を出す
 * - `onOpen`・`tmux_kill_session`・`tmux_rename_session` の `session`・`heldLines` の照合は生の `row.name`
 * - End Session の確認の文= `endSessionMessage(<通した名前。空なら row.id>)`
 * - 改名の入力欄の初めの値= 通した名前(空なら空の欄。`$3` を入れない=id は名前ではない)。何も変えずに Enter → `name` も生の元の名前。
 *   書き換えたら書いた値をそのまま送る
 * - `tmux-error`・`tmux-name-error`・`tmux-rename-error`・つながらない/読めないときの `tmux-notice`(`remoteFailure.reason`)の文字=
 *   改行・タブ(`\r` `\n` `\t`)の並びを空白 1 つに置き換えてから `sanitizeUntrustedText` に通したもの(2026-12-23 のレビューの指摘。
 *   先に通すと改行が落ち、前後の語がくっつく)。関数の名前と置き場所は固定しない
 * - 名前・題・フォルダは今までどおり改行・タブも落とす(空白にしない)
 *
 * ## 赤の源(実装の前)
 * 今はどれも生の文字を描く・空に見える名前と題をそのまま描く・入力欄に生の名前を入れるので、値で赤。操作で送る名前(AC2)・
 * 普通の名前と ZWJ の絵文字(AC8)は実装の前から緑(守り)。
 *
 * ## 判断の記録(test-writer 2026-12-23)
 * - 一度書き換えてから初めの見た目に戻して Enter したときに送る名前(生の元の名前か、書いた値か)は、受け入れ基準から決まらないので固定しない
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { tick } from 'svelte';

const dialog = vi.fn(async (_message: string, _options?: Record<string, unknown>): Promise<unknown> => 'Cancel');
vi.mock('@tauri-apps/plugin-dialog', () => ({
	message: (...args: unknown[]) => dialog(...(args as [string, Record<string, unknown>?])),
	open: vi.fn(async () => null),
	save: vi.fn(async () => null),
}));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => undefined), emit: vi.fn(async () => undefined) }));

/** agent_panel_list の答え(要件111 で足した道具。tmux の外のエージェントの行は無い)。 */
const AGENT_LISTING = {
	rows: [],
	rootDisplay: '~/ffn/works/product-vellis',
	home: '/Users/t',
	remote: false,
	tmuxAvailable: true,
	claudeFound: true,
	codexFound: true,
	failure: null,
	defaultName: 'product-vellis',
	worktrees: {},
};

type Row = { id: string; name: string; title: string | null; folder: string; opened: 'here' | 'elsewhere' | 'none'; activity: number; age: string; agents?: unknown[] };
type Listing = {
	available: boolean;
	remote: boolean;
	host?: string;
	home?: string;
	defaultName: string;
	rows: Row[];
	remoteFailure?: { kind: 'cant_connect' | 'cant_read'; reason: string };
};

const RAW_NAME = 'ev\u202Eil\u200B-work';
const SHOWN_NAME = 'evil-work';
const RAW_TITLE = '\u2066fix\u2069 \u200Bte\u202Ests';
const SHOWN_TITLE = 'fix tests';
const RAW_FOLDER = 'to\u202Eols/\uFEFFsub';
const SHOWN_FOLDER = 'tools/sub';
/** 通すと空になる名前・題。 */
const HIDDEN = '\u200B\u202E\u2060';
/** ZWJ の絵文字(通しても変わらない)。 */
const FAMILY = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';

const base = { opened: 'none' as const, activity: 1000, age: '3 min ago' };
const CRAFTED: Row = { ...base, id: '$1', name: RAW_NAME, title: RAW_TITLE, folder: RAW_FOLDER };
const NAMELESS: Row = { ...base, id: '$3', name: HIDDEN, title: HIDDEN, folder: '.' };
const PLAIN: Row = { ...base, id: '$4', name: 'vellis', title: '✳ agent-manager', folder: '~/work/日本語', opened: 'here' };
const EMOJI: Row = { ...base, id: '$5', name: `${FAMILY} home`, title: `${FAMILY} title`, folder: `~/${FAMILY}` };

/** 制御文字(Cc)・向きを変える文字・見えない文字(sanitizeUntrustedText が必ず落とす文字)。 */
const NEVER_SHOWN = /[\u0000-\u001f\u007f-\u009f\u00AD\u061C\u200B\u200E\u200F\u2028-\u202E\u2060\u2066-\u2069\uFEFF]/;

const HOST = 'alice@nas:2222';
const LOCAL_ROOT = 'file:///Users/t/ffn/works/product-vellis';
const SSH_ROOT = 'ssh://alice@nas:2222/home/alice/notes';

let listing: Listing;
/** command ごとの失敗(Rust の Err の文)。 */
const failures = new Map<string, string>();
const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];

const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	const failure = failures.get(cmd);
	if (failure !== undefined) throw failure;
	if (cmd === 'tmux_list') return JSON.parse(JSON.stringify(listing));
	if (cmd === 'agent_panel_list') return { ...AGENT_LISTING, remote: listing.remote };
	if (cmd === 'tmux_rename_session') return String(args?.name);
	return null;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

const handlers = new Map<string, Array<(event: { payload: unknown }) => void>>();
vi.mock('$lib/events', () => ({
	listen: vi.fn(async (event: string, cb: (event: { payload: unknown }) => void) => {
		handlers.set(event, [...(handlers.get(event) ?? []), cb]);
		return () => handlers.set(event, (handlers.get(event) ?? []).filter((h) => h !== cb));
	}),
}));

import SessionsPanel from './SessionsPanel.svelte';
import { END_SESSION_BUTTON, endSessionMessage } from '$lib/tmux-panel';
import { CLAUDE_RENAME_HELD_BUSY, TMUX_CLAUDE_RENAME_HELD_EVENT } from '$lib/claude-rename';

const of = (cmd: string) => calls.filter((c) => c.cmd === cmd);
const row = (id: string) => screen.getByTestId(`tmux-row-${id}`);
const part = (id: string, name: 'name' | 'title' | 'folder') => row(id).querySelector(`.tmux-row-${name}`);
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];

async function settled() {
	for (let i = 0; i < 4; i++) {
		await tick();
		await Promise.resolve();
	}
}

async function mount(rows: Row[], ssh = false) {
	listing = ssh
		? { available: true, remote: true, host: HOST, home: '/home/alice', defaultName: 'notes', rows }
		: { available: true, remote: false, defaultName: 'product-vellis', rows };
	const onOpen = vi.fn();
	const result = render(SessionsPanel, { props: { rootUri: ssh ? SSH_ROOT : LOCAL_ROOT, active: true, onOpenTmux: onOpen, onCreate: vi.fn() } });
	await waitFor(() => expect(row(rows[0].id)).toBeTruthy());
	return { onOpen, showNotice: (text: string) => result.component.showNotice(text) };
}

async function choose(id: string, item: string) {
	await fireEvent.contextMenu(row(id));
	await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(4));
	const found = menuItems().find((el) => el.textContent?.trim() === item);
	expect(found, `menu item ${item}`).toBeDefined();
	await fireEvent.click(found!);
}

async function startRename(id: string): Promise<HTMLInputElement> {
	await choose(id, 'Rename Session…');
	return waitFor(() => within(row(id)).getByTestId('tmux-rename-input') as HTMLInputElement);
}

beforeEach(() => {
	failures.clear();
	calls.length = 0;
	handlers.clear();
	invoke.mockClear();
	dialog.mockReset();
	dialog.mockResolvedValue('Cancel');
	localStorage.clear();
});

afterEach(() => {
	cleanup();
});

describe('AC1: 行の名前・題・フォルダは sanitize した文字', () => {
	it('向きを変える文字・見えない文字は、名前にも題にもフォルダにも出ない', async () => {
		await mount([CRAFTED]);
		expect(part('$1', 'name')?.textContent).toBe(SHOWN_NAME);
		expect(part('$1', 'title')?.textContent).toBe(SHOWN_TITLE);
		expect(part('$1', 'folder')?.textContent).toBe(SHOWN_FOLDER);
	});

	it('ssh の root の窓の行も同じ', async () => {
		await mount([CRAFTED], true);
		expect(part('$1', 'name')?.textContent).toBe(SHOWN_NAME);
		expect(part('$1', 'title')?.textContent).toBe(SHOWN_TITLE);
		expect(part('$1', 'folder')?.textContent).toBe(SHOWN_FOLDER);
	});

	it('題が通すと空なら題の行を出さない', async () => {
		await mount([NAMELESS]);
		expect(part('$3', 'title')).toBeNull();
	});

	it('名前が通すと空なら、行には tmux のセッション id を出す', async () => {
		await mount([NAMELESS]);
		expect(part('$3', 'name')?.textContent).toBe('$3');
	});

	it('名前を変えている間の行の題とフォルダも sanitize した文字', async () => {
		await mount([CRAFTED]);
		await startRename('$1');
		expect(part('$1', 'title')?.textContent).toBe(SHOWN_TITLE);
		expect(part('$1', 'folder')?.textContent).toBe(SHOWN_FOLDER);
	});
});

// main の取り込みで足した(2026-12-24。根拠= req-111.md 契約4・要件113 契約5〔同じ名前は 1 回だけ〕): Rust はエージェントの名前を通して返し、
// tmux のセッション名は生のまま返すので、見た目が同じなら同じ名前とみなす。
describe('AC1(要件111): エージェントのいる tmux の行', () => {
	const agent = (name: string) => ({
		key: 'pid:4101',
		kind: 'claude',
		origin: { place: 'tmux', tty: 'ttys031', session: RAW_NAME },
		status: { kind: 'working' },
		display: { symbol: '●', label: 'Working', detail: null },
		name,
		cwd: '~/ffn/works/product-vellis',
		session_id: null,
		pid: 4101,
		started_at_ms: 1_000_000,
		changed_at_ms: 1_000_000,
		msg: null,
		children: [],
		active_children: 0,
		usage: null,
	});

	it('名前とフォルダは sanitize した文字。エージェントの名前が見た目の同じセッション名なら添えない', async () => {
		await mount([{ ...CRAFTED, agents: [agent(SHOWN_NAME)] }]);
		expect(part('$1', 'name')?.textContent).toBe(SHOWN_NAME);
		expect(part('$1', 'folder')?.textContent).toBe(SHOWN_FOLDER);
		expect(row('$1').querySelector('.session-agent-name')).toBeNull();
	});

	it('違う名前なら添える', async () => {
		await mount([{ ...CRAFTED, agents: [agent('fix-tests')] }]);
		expect(part('$1', 'name')?.textContent).toBe(SHOWN_NAME);
		expect(row('$1').querySelector('.session-agent-name')?.textContent).toBe('fix-tests');
	});
});

describe('AC2: 操作で送る名前は生の row.name のまま', () => {
	for (const target of [CRAFTED, NAMELESS]) {
		const label = target === CRAFTED ? '細工した名前' : '通すと空になる名前';

		it(`${label}: 行を押す・Open・Open and Detach Others → onOpen(生の名前, …)`, async () => {
			const { onOpen } = await mount([target]);
			await fireEvent.click(row(target.id));
			await choose(target.id, 'Open');
			await choose(target.id, 'Open and Detach Others');
			expect(onOpen.mock.calls).toEqual([
				[target.name, false],
				[target.name, false],
				[target.name, true],
			]);
		});

		it(`${label}: ssh の root の窓でも onOpen(生の名前, …, ホスト)・tmux_kill_session は生の名前`, async () => {
			dialog.mockResolvedValue(END_SESSION_BUTTON);
			const { onOpen } = await mount([target], true);
			await fireEvent.click(row(target.id));
			await choose(target.id, 'Open and Detach Others');
			expect(onOpen.mock.calls).toEqual([
				[target.name, false, HOST],
				[target.name, true, HOST],
			]);
			await choose(target.id, 'End Session…');
			await waitFor(() => expect(of('tmux_kill_session')).toHaveLength(1));
			expect(of('tmux_kill_session')[0].args).toEqual({ session: target.name, remote: true });
		});
	}

	it('改名のあとの知らせ(heldLines)は生の名前で照合する', async () => {
		const to = 'my\u200Bwork';
		await mount([CRAFTED]);
		const input = await startRename('$1');
		await fireEvent.input(input, { target: { value: to } });
		listing = { ...listing, rows: [{ ...CRAFTED, name: to }] };
		await fireEvent.keyDown(input, { key: 'Enter' });
		await waitFor(() => expect(screen.queryByTestId('tmux-rename-input')).toBeNull());
		await settled();
		const emit = (payload: unknown) => {
			for (const h of handlers.get(TMUX_CLAUDE_RENAME_HELD_EVENT) ?? []) h({ payload });
		};
		const held = [{ pane: '%2', reason: 'busy' }];
		// 見た目が同じだけの別の名前の知らせは、このパネルのものではない
		emit({ from: SHOWN_NAME, to, typed: [], held });
		await settled();
		expect(screen.queryByTestId('tmux-rename-held-$1')).toBeNull();
		emit({ from: RAW_NAME, to, typed: [], held });
		await waitFor(() => expect(screen.getByTestId('tmux-rename-held-$1').textContent?.trim()).toBe(CLAUDE_RENAME_HELD_BUSY));
	});
});

describe('AC3: End Session の確認の文は sanitize した名前・終わらせるのは生の名前', () => {
	it('細工した名前: 文は通した名前・tmux_kill_session は生の名前', async () => {
		dialog.mockResolvedValue(END_SESSION_BUTTON);
		await mount([CRAFTED]);
		await choose('$1', 'End Session…');
		await waitFor(() => expect(of('tmux_kill_session')).toHaveLength(1));
		expect(of('tmux_kill_session')[0].args).toEqual({ session: RAW_NAME });
		expect(dialog).toHaveBeenCalledTimes(1);
		expect(dialog.mock.calls[0][0]).toBe(endSessionMessage(SHOWN_NAME));
	});

	it('通すと空になる名前: 文はセッション id・tmux_kill_session は生の名前', async () => {
		dialog.mockResolvedValue(END_SESSION_BUTTON);
		await mount([NAMELESS]);
		await choose('$3', 'End Session…');
		await waitFor(() => expect(of('tmux_kill_session')).toHaveLength(1));
		expect(of('tmux_kill_session')[0].args).toEqual({ session: HIDDEN });
		expect(dialog.mock.calls[0][0]).toBe(endSessionMessage('$3'));
	});
});

describe('AC4: 改名の入力欄の初めの値は sanitize した名前', () => {
	it('初めの値は通した名前。何も変えずに Enter → session も name も生の元の名前', async () => {
		await mount([CRAFTED]);
		const input = await startRename('$1');
		expect(input.value).toBe(SHOWN_NAME);
		await fireEvent.keyDown(input, { key: 'Enter' });
		await waitFor(() => expect(of('tmux_rename_session')).toHaveLength(1));
		expect(of('tmux_rename_session')[0].args).toEqual({ session: RAW_NAME, name: RAW_NAME });
	});

	it('通すと空になる名前: 欄は空で始まる。何も変えずに Enter → 生の元の名前', async () => {
		await mount([NAMELESS]);
		const input = await startRename('$3');
		expect(input.value).toBe('');
		await fireEvent.keyDown(input, { key: 'Enter' });
		await waitFor(() => expect(of('tmux_rename_session')).toHaveLength(1));
		expect(of('tmux_rename_session')[0].args).toEqual({ session: HIDDEN, name: HIDDEN });
	});

	it('書き換えて Enter → 書いた値をそのまま・session は生の元の名前', async () => {
		await mount([CRAFTED]);
		const input = await startRename('$1');
		await fireEvent.input(input, { target: { value: 'my work' } });
		await fireEvent.keyDown(input, { key: 'Enter' });
		await waitFor(() => expect(of('tmux_rename_session')).toHaveLength(1));
		expect(of('tmux_rename_session')[0].args).toEqual({ session: RAW_NAME, name: 'my work' });
	});

	it('欄を空にして Enter → 空を送る(元の名前に戻さない。空の名前の扱いは Rust が決める)', async () => {
		await mount([CRAFTED]);
		const input = await startRename('$1');
		await fireEvent.input(input, { target: { value: '' } });
		await fireEvent.keyDown(input, { key: 'Enter' });
		await waitFor(() => expect(of('tmux_rename_session')).toHaveLength(1));
		expect(of('tmux_rename_session')[0].args).toEqual({ session: RAW_NAME, name: '' });
	});
});

describe('AC7: パネルに出る Rust のエラー文は sanitize した文字(改行・タブの並びは空白 1 つ・ほかの制御文字は落ちる)', () => {
	const RAW_ERROR = `tmux session ${RAW_NAME} no longer exists.\u001b[31m\nsecond\u200B line`;
	const SHOWN_ERROR = `tmux session ${SHOWN_NAME} no longer exists.[31m second line`;

	it('終わらせるのに失敗した 1 行(tmux-error)', async () => {
		dialog.mockResolvedValue(END_SESSION_BUTTON);
		failures.set('tmux_kill_session', RAW_ERROR);
		await mount([CRAFTED]);
		// 一覧の取り直しが成功すると error は消える。失敗のまま残して見る
		failures.set('tmux_list', RAW_ERROR);
		await choose('$1', 'End Session…');
		await waitFor(() => expect(of('tmux_kill_session')).toHaveLength(1));
		const line = await screen.findByTestId('tmux-error');
		expect(line.textContent).toBe(SHOWN_ERROR);
	});

	it('作るのに失敗した 1 行(ページが showNotice で渡す → agents-click-notice)', async () => {
		const { showNotice } = await mount([PLAIN]);
		showNotice(RAW_ERROR);
		const line = await screen.findByTestId('agents-click-notice');
		expect(line.textContent).toBe(SHOWN_ERROR);
	});

	it('改名に失敗した 1 行(tmux-rename-error)', async () => {
		failures.set('tmux_rename_session', RAW_ERROR);
		await mount([CRAFTED]);
		const input = await startRename('$1');
		await fireEvent.input(input, { target: { value: 'taken' } });
		await fireEvent.keyDown(input, { key: 'Enter' });
		const line = await screen.findByTestId('tmux-rename-error');
		expect(line.textContent).toBe(SHOWN_ERROR);
	});

	it('パネル全体に、落とすべき文字が 1 つも出ない', async () => {
		const { showNotice } = await mount([CRAFTED, NAMELESS, PLAIN]);
		showNotice(RAW_ERROR);
		await screen.findByTestId('agents-click-notice');
		const shown = [...document.querySelectorAll('.tmux-row-name, .tmux-row-title, .tmux-row-folder, [data-testid="agents-click-notice"]')];
		expect(shown.length).toBeGreaterThanOrEqual(9);
		for (const el of shown) expect(el.textContent).not.toMatch(NEVER_SHOWN);
	});
});

describe('AC7: 複数行のエラー文は、前後の語がくっつかない', () => {
	const MULTI_LINE = 'line one\r\n\tline two\nline\tthree\rend';
	const ONE_LINE = 'line one line two line three end';

	it('一覧を読めない 1 行(tmux-error)', async () => {
		failures.set('tmux_list', MULTI_LINE);
		render(SessionsPanel, { props: { rootUri: LOCAL_ROOT, active: true, onOpenTmux: vi.fn(), onCreate: vi.fn() } });
		expect((await screen.findByTestId('tmux-error')).textContent).toBe(ONE_LINE);
	});

	it('作るのに失敗した 1 行(ページが showNotice で渡す → agents-click-notice)', async () => {
		const { showNotice } = await mount([PLAIN]);
		showNotice(MULTI_LINE);
		expect((await screen.findByTestId('agents-click-notice')).textContent).toBe(ONE_LINE);
	});

	it('改名に失敗した 1 行(tmux-rename-error)', async () => {
		failures.set('tmux_rename_session', MULTI_LINE);
		await mount([PLAIN]);
		const input = await startRename('$4');
		await fireEvent.input(input, { target: { value: 'taken' } });
		await fireEvent.keyDown(input, { key: 'Enter' });
		expect((await screen.findByTestId('tmux-rename-error')).textContent).toBe(ONE_LINE);
	});

	for (const kind of ['cant_connect', 'cant_read'] as const) {
		it(`リモートの ${kind} の 1 行(tmux-notice)は、向きを変える文字・見えない文字も落ちる`, async () => {
			listing = {
				available: true,
				remote: true,
				host: HOST,
				home: '/home/alice',
				defaultName: 'notes',
				rows: [],
				remoteFailure: { kind, reason: `Can't use al\u202Eice@n\u200Bas.\n${MULTI_LINE}` },
			};
			render(SessionsPanel, { props: { rootUri: SSH_ROOT, active: true, onOpenTmux: vi.fn(), onCreate: vi.fn() } });
			const notice = await screen.findByTestId('tmux-notice');
			expect(notice.querySelector('p')?.textContent).toBe(`Can't use alice@nas. ${ONE_LINE}`);
		});
	}
});

describe('名前・題・フォルダの改行・タブは今までどおり落とす(空白にしない)', () => {
	it('行・改名の欄・確認の文', async () => {
		await mount([{ ...base, id: '$6', name: 'my\n\twork', title: 'fix\ttests', folder: 'to\nols' }]);
		expect(part('$6', 'name')?.textContent).toBe('mywork');
		expect(part('$6', 'title')?.textContent).toBe('fixtests');
		expect(part('$6', 'folder')?.textContent).toBe('tools');
		await choose('$6', 'End Session…');
		await waitFor(() => expect(dialog).toHaveBeenCalledTimes(1));
		expect(dialog.mock.calls[0][0]).toBe(endSessionMessage('mywork'));
		expect((await startRename('$6')).value).toBe('mywork');
	});
});

describe('AC8: 普通の名前・ZWJ の絵文字は今までと同じ', () => {
	it('普通の行: 名前・題・フォルダはそのまま。改名の欄も確認の文もそのままの名前', async () => {
		await mount([PLAIN]);
		expect(part('$4', 'name')?.textContent).toBe(PLAIN.name);
		expect(part('$4', 'title')?.textContent).toBe(PLAIN.title);
		expect(part('$4', 'folder')?.textContent).toBe(PLAIN.folder);
		await choose('$4', 'End Session…');
		await waitFor(() => expect(dialog).toHaveBeenCalledTimes(1));
		expect(dialog.mock.calls[0][0]).toBe(endSessionMessage('vellis'));
		const input = await startRename('$4');
		expect(input.value).toBe('vellis');
		await fireEvent.keyDown(input, { key: 'Enter' });
		await waitFor(() => expect(of('tmux_rename_session')).toHaveLength(1));
		expect(of('tmux_rename_session')[0].args).toEqual({ session: 'vellis', name: 'vellis' });
	});

	it('ZWJ の絵文字は名前・題・フォルダ・改名の欄で保たれる', async () => {
		await mount([EMOJI]);
		expect(part('$5', 'name')?.textContent).toBe(EMOJI.name);
		expect(part('$5', 'title')?.textContent).toBe(EMOJI.title);
		expect(part('$5', 'folder')?.textContent).toBe(EMOJI.folder);
		expect((await startRename('$5')).value).toBe(EMOJI.name);
	});
});
