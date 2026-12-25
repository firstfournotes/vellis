/**
 * 要件111 第2周a で TmuxPanel.req95-rename.wiring.test.ts から移した(2026-12-18)。部品は `SessionsPanel.svelte`
 * (決まり= docs/requirements/req-111.md 判断の記録「ステージ1」の 1(C-1)・5(C-3))。
 * A で変えた所(区分=仕様の変更に合わせる。根拠= docs/requirements/req-111.md 契約14・AC-111-12。並びは C-3 の決定):
 * - 右クリックの並び: Open / Open and Detach Others / Rename Session… / End Session… →
 *   Open / Open and Detach Others / Copy Folder Path / Rename Session… / End Session…(1 件)
 * 不変(移す)で直したのは: import 先・prop 名(onOpen → onOpenTmux)・invoke の偽物に agent_panel_list・agent_panel_set_shown の答えを
 * 足したこと・`@tauri-apps/api/event` のモック・契約11 の 1 の「tmux_* のほかは送らない」を「tmux_* のほかは agent_panel_list・
 * agent_panel_set_shown だけ」にしたこと(Sessions のパネルが 2 つの一覧を読むための道具の直し。改名で送るものの期待は同じ)。
 * 下の「確定契約」の並びの行は移す前のもの(今の並びは上)。
 *
 * --- 以下は移す前の頭のコメント ---
 *
 * 要件95(tmux のパネル)契約14 の受け入れテスト — 部品 `TmuxPanel.svelte` の名前の変更の配線(docs/requirements/req-95.md 契約14 の 1〜4・
 * 契約11 の 1 / AC-95-15・Issue #934。component プロジェクト・JSDOM)
 *
 * Tauri の `invoke` は `$lib/ipc` のモック(TmuxPanel.req95.wiring.test.ts と同じ作法)。段階1 の wiring テストは変えず、このファイルに足す。
 *
 * ## 確定契約(implementer はこれに従う=test-writer 決定 2026-12-06・docs/requirements/req-95-interfaces.md「契約14」)
 * ```ts
 * // 右クリックのメニュー(role="menu" の role="menuitem")の並び: Open / Open and Detach Others / Rename Session… / End Session…
 * // Rename Session… → その行(`[data-testid="tmux-row-<id>"]`)の中に `[data-testid="tmux-rename-input"]`(value=今の名前・フォーカス・全選択)
 * //   Enter  → invoke('tmux_rename_session', { session: <今の名前>, name: <入力の値> }) → 成功で入力欄を閉じて tmux_list を取り直す(onOpen は呼ばない)
 * //   Escape → 閉じる(何も送らない)。入力欄の外の pointerdown → 閉じる(何も送らない)。入力欄の中の pointerdown では閉じない
 * //   Err    → `[data-testid="tmux-rename-error"]`(行の中・入力欄の後ろ)に文言。入力欄と書きかけは残る
 * // 名前を変えている間: その行のクリック(入力欄のクリックも)で onOpen を呼ばない。TMUX_REFRESH_INTERVAL_MS の取り直しで入力欄と書きかけが消えない
 * // Web 側から送るのは今の名前と新しい名前だけ(契約11 の 1): tmux_rename_session の引数のキーは session / name
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-06)
 * - 入力欄の外のクリックは、メニューと同じ window の pointerdown で見る(blur に頼らない。blur は Escape やメニューの操作でも起きる)
 * - 行は `<button>` なので入力欄のクリックが行のクリックに伝わる。名前を変えている間は行のクリックで開かない(契約14 の 2)ことを
 *   入力欄・行の両方のクリックで固定する
 * - 同じ名前の Enter もそのまま送る(「整えた後が同じなら何も送らない」の判定は Rust=acceptance_req95c.rs)。入力欄は Rust の Ok で閉じる
 * - 成功しても onOpen は呼ばない(開いているタブは Rust の全窓イベントでページが合わせる=tmux-rename.page-wiring)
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

/** agent_panel_list の答え(要件111 で足した道具。エージェントの行は無い)。 */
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

type Row = { id: string; name: string; title: string | null; folder: string; opened: 'here' | 'elsewhere' | 'none'; activity: number; age: string };
type Listing = { available: boolean; remote: boolean; defaultName: string; rows: Row[] };

const VELLIS: Row = { id: '$4', name: 'vellis', title: '✳ agent-manager', folder: '.', opened: 'here', activity: 1000, age: '3 min ago' };
const COO2: Row = { id: '$7', name: 'coo:2', title: null, folder: 'tools', opened: 'none', activity: 900, age: '1 h ago' };

let listing: Listing;
let renameError: string | null = null;
const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];

const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (cmd === 'tmux_list') return JSON.parse(JSON.stringify(listing));
	if (cmd === 'agent_panel_list') return JSON.parse(JSON.stringify(AGENT_LISTING));
	if (cmd === 'agent_panel_set_shown') return null;
	if (cmd === 'tmux_rename_session') {
		if (renameError) throw renameError;
		return String(args?.name);
	}
	if (cmd === 'tmux_new_session') return { id: '$11', name: String(args?.name) };
	if (cmd === 'tmux_kill_session') return null;
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

import SessionsPanel from './SessionsPanel.svelte';
import { TMUX_REFRESH_INTERVAL_MS } from '$lib/tmux-panel';
import { CJK } from '$lib/cjk.testkit';

const ROOT = 'file:///Users/t/ffn/works/product-vellis';

const listCalls = () => calls.filter((c) => c.cmd === 'tmux_list');
const renameCalls = () => calls.filter((c) => c.cmd === 'tmux_rename_session');
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
const menuItem = (text: string) => {
	const item = menuItems().find((el) => el.textContent?.trim() === text);
	expect(item, `menu item ${text} (found: ${menuItems().map((e) => e.textContent?.trim()).join(', ')})`).toBeDefined();
	return item!;
};
const row = (id: string) => screen.getByTestId(`tmux-row-${id}`);
const renameInput = (id: string) => within(row(id)).getByTestId('tmux-rename-input') as HTMLInputElement;
const noRenameInput = () => expect(document.querySelector('[data-testid="tmux-rename-input"]')).toBeNull();

function mount(props: Partial<{ rootUri: string | null; active: boolean; onOpenTmux: (s: string, d: boolean) => void }> = {}) {
	const onOpen = props.onOpenTmux ?? vi.fn();
	const result = render(SessionsPanel, { props: { rootUri: ROOT, active: true, onCreate: vi.fn(), ...props, onOpenTmux: onOpen } as never });
	return { ...result, onOpen };
}

async function settled() {
	await tick();
	await Promise.resolve();
	await tick();
}

/** 行を右クリックして Rename Session… を選び、その行の入力欄を返す。 */
async function startRename(id: string): Promise<HTMLInputElement> {
	await fireEvent.contextMenu(row(id));
	await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(4));
	await fireEvent.click(menuItem('Rename Session…'));
	await waitFor(() => expect(within(row(id)).queryByTestId('tmux-rename-input')).not.toBeNull());
	return renameInput(id);
}

beforeEach(() => {
	listing = { available: true, remote: false, defaultName: 'product-vellis', rows: [VELLIS, COO2] };
	renameError = null;
	calls.length = 0;
	invoke.mockClear();
	dialog.mockReset();
	dialog.mockResolvedValue('Cancel');
	localStorage.clear();
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// 契約14 の 1 メニューの並び
// ---------------------------------------------------------------------------

describe('AC-95-15: 右クリックのメニューに Rename Session… が End Session… の前にある(契約14 の 1)', () => {
	// 要件111 で改めた(根拠= req-111.md 契約14・AC-111-12。並びは C-3 の決定=要件116 の置き場「Copy Folder Path の後・End Session… の前」)。
	// 前: Open / Open and Detach Others / Rename Session… / End Session…。
	// 後: Open / Open and Detach Others / Copy Folder Path / Rename Session… / End Session…(Rename Session… が End Session… の直前なのは同じ)。
	it('Open / Open and Detach Others / Copy Folder Path / Rename Session… / End Session… の順。どれも英語', async () => {
		mount();
		await waitFor(() => expect(row('$4')).toBeTruthy());
		await fireEvent.contextMenu(row('$4'));
		await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(4));
		expect(menuItems().map((el) => el.textContent?.trim())).toEqual([
			'Open',
			'Open and Detach Others',
			'Copy Folder Path',
			'Rename Session…',
			'End Session…',
		]);
		for (const el of menuItems()) expect(CJK.test(el.textContent ?? '')).toBe(false);
	});

	it('Rename Session… を選ぶとメニューが閉じ、まだ何も送らない', async () => {
		const { onOpen } = mount();
		await waitFor(() => expect(row('$4')).toBeTruthy());
		await startRename('$4');
		expect(menuItems()).toHaveLength(0);
		expect(renameCalls()).toHaveLength(0);
		expect(onOpen).not.toHaveBeenCalled();
		expect(calls.filter((c) => c.cmd === 'tmux_kill_session')).toHaveLength(0);
	});
});

// ---------------------------------------------------------------------------
// 契約14 の 2 行が入力欄になる・Enter / Escape / 外のクリック
// ---------------------------------------------------------------------------

describe('AC-95-15: 選ぶとその行が今の名前の入った入力欄になる(契約14 の 2)', () => {
	it('その行の中に入力欄。値は今の名前・フォーカスを持ち・全部が選ばれている。ほかの行は入力欄にならない', async () => {
		mount();
		await waitFor(() => expect(row('$4')).toBeTruthy());
		const input = await startRename('$4');
		expect(input.value).toBe('vellis');
		expect(document.activeElement).toBe(input);
		expect(input.selectionStart).toBe(0);
		expect(input.selectionEnd).toBe('vellis'.length);
		expect(within(row('$7')).queryByTestId('tmux-rename-input')).toBeNull();
		expect(document.querySelectorAll('[data-testid="tmux-rename-input"]')).toHaveLength(1);
		// 新しいセッションの入力欄(帯の上)とは別物
		expect(screen.queryByTestId('tmux-name-input')).toBeNull();
	});

	it('別の行(coo:2)でも同じ: その行に、その名前で', async () => {
		mount();
		await waitFor(() => expect(row('$7')).toBeTruthy());
		const input = await startRename('$7');
		expect(input.value).toBe('coo:2');
		expect(within(row('$4')).queryByTestId('tmux-rename-input')).toBeNull();
	});

	it('Enter → tmux_rename_session({ session: 今の名前, name: 入力の値 })。成功で入力欄が閉じ、一覧を取り直す。onOpen は呼ばない', async () => {
		const { onOpen } = mount();
		await waitFor(() => expect(row('$4')).toBeTruthy());
		const input = await startRename('$4');
		const lists = listCalls().length;
		await fireEvent.input(input, { target: { value: 'my-work' } });
		await fireEvent.keyDown(input, { key: 'Enter' });
		await waitFor(() => expect(invoke).toHaveBeenCalledWith('tmux_rename_session', { session: 'vellis', name: 'my-work' }));
		expect(renameCalls()).toHaveLength(1);
		await waitFor(() => noRenameInput());
		await waitFor(() => expect(listCalls().length).toBeGreaterThan(lists));
		expect(onOpen).not.toHaveBeenCalled();
		expect(document.querySelector('[data-testid="tmux-rename-error"]')).toBeNull();
	});

	it('名前を書き換えずに Enter でもそのまま送る(同じかどうかは Rust が決める)。Ok で閉じる', async () => {
		mount();
		await waitFor(() => expect(row('$4')).toBeTruthy());
		const input = await startRename('$4');
		await fireEvent.keyDown(input, { key: 'Enter' });
		await waitFor(() => expect(invoke).toHaveBeenCalledWith('tmux_rename_session', { session: 'vellis', name: 'vellis' }));
		await waitFor(() => noRenameInput());
	});

	it('Escape → 閉じる。何も送らない。閉じた後は行のクリックで開く', async () => {
		const { onOpen } = mount();
		await waitFor(() => expect(row('$4')).toBeTruthy());
		const input = await startRename('$4');
		await fireEvent.input(input, { target: { value: 'half-typed' } });
		await fireEvent.keyDown(input, { key: 'Escape' });
		await waitFor(() => noRenameInput());
		expect(renameCalls()).toHaveLength(0);
		expect(row('$4').textContent).toContain('vellis');
		await fireEvent.click(row('$4'));
		expect(onOpen).toHaveBeenCalledWith('vellis', false);
	});

	it('入力欄の外の pointerdown → 閉じる。何も送らない。入力欄の中の pointerdown では閉じない', async () => {
		mount();
		await waitFor(() => expect(row('$4')).toBeTruthy());
		const input = await startRename('$4');
		await fireEvent.pointerDown(input);
		await settled();
		expect(renameInput('$4')).toBeTruthy();
		await fireEvent.pointerDown(document.body);
		await waitFor(() => noRenameInput());
		expect(renameCalls()).toHaveLength(0);
	});

	it('名前を変えている間は、その行のクリック(入力欄のクリックも)で開かない', async () => {
		const { onOpen } = mount();
		await waitFor(() => expect(row('$4')).toBeTruthy());
		const input = await startRename('$4');
		await fireEvent.click(input);
		await fireEvent.click(row('$4'));
		await settled();
		expect(onOpen).not.toHaveBeenCalled();
		expect(renameInput('$4')).toBeTruthy();
		// ほかの行は今までどおり開く
		await fireEvent.click(row('$7'));
		expect(onOpen).toHaveBeenCalledWith('coo:2', false);
	});

	it('2 秒ごとの一覧の取り直しで入力欄と書きかけが消えない', async () => {
		vi.useFakeTimers();
		mount();
		await vi.advanceTimersByTimeAsync(0);
		await settled();
		expect(row('$4')).toBeTruthy();
		const input = await startRename('$4');
		await fireEvent.input(input, { target: { value: 'half-typed' } });
		expect(input.value).toBe('half-typed');
		// 取り直しで一覧が描き直されたことが分かるように、行の中身を変える
		listing = { ...listing, rows: [{ ...VELLIS, age: '4 min ago' }, COO2] };
		const lists = listCalls().length;
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS);
		await settled();
		expect(listCalls().length).toBeGreaterThan(lists);
		expect(row('$4').textContent).toContain('4 min ago');
		const after = renameInput('$4');
		expect(after.value).toBe('half-typed');
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS * 2);
		await settled();
		expect(renameInput('$4').value).toBe('half-typed');
		expect(renameCalls()).toHaveLength(0);
	});
});

// ---------------------------------------------------------------------------
// 契約14 の 3・4 Rust が断ったとき
// ---------------------------------------------------------------------------

describe('AC-95-15: Rust が断ったら入力欄の下に 1 行。入力欄と書きかけは残る(契約14 の 3・4)', () => {
	it.each([
		['空', 'Enter a session name.', '...'],
		['重なり', 'A session named coo-2 already exists.', 'coo.2'],
		['一覧に無い', 'tmux session vellis no longer exists.', 'other'],
		['tmux の失敗', 'tmux: server exited unexpectedly', 'other'],
	])('%s → 文言が行の中・入力欄の後ろに出る。onOpen は呼ばない', async (_label, message, typed) => {
		renameError = message;
		const { onOpen } = mount();
		await waitFor(() => expect(row('$4')).toBeTruthy());
		const input = await startRename('$4');
		await fireEvent.input(input, { target: { value: typed } });
		await fireEvent.keyDown(input, { key: 'Enter' });
		await waitFor(() => expect(invoke).toHaveBeenCalledWith('tmux_rename_session', { session: 'vellis', name: typed }));
		const error = await within(row('$4')).findByTestId('tmux-rename-error');
		expect(error.textContent).toContain(message);
		expect(CJK.test(error.textContent ?? '')).toBe(false);
		const still = renameInput('$4');
		expect(still.value).toBe(typed);
		// 入力欄の後ろ(下)に出る
		expect(still.compareDocumentPosition(error) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		expect(onOpen).not.toHaveBeenCalled();
		// 断られた後も Escape でやめられる
		await fireEvent.keyDown(still, { key: 'Escape' });
		await waitFor(() => noRenameInput());
		expect(document.querySelector('[data-testid="tmux-rename-error"]')).toBeNull();
	});

	it('断られた後に直して Enter → もう一度送り、Ok で閉じる', async () => {
		renameError = 'A session named coo-2 already exists.';
		mount();
		await waitFor(() => expect(row('$4')).toBeTruthy());
		const input = await startRename('$4');
		await fireEvent.input(input, { target: { value: 'coo.2' } });
		await fireEvent.keyDown(input, { key: 'Enter' });
		await within(row('$4')).findByTestId('tmux-rename-error');
		renameError = null;
		await fireEvent.input(renameInput('$4'), { target: { value: 'coo-3' } });
		await fireEvent.keyDown(renameInput('$4'), { key: 'Enter' });
		await waitFor(() => expect(invoke).toHaveBeenCalledWith('tmux_rename_session', { session: 'vellis', name: 'coo-3' }));
		await waitFor(() => noRenameInput());
		expect(renameCalls()).toHaveLength(2);
	});
});

// ---------------------------------------------------------------------------
// 契約11 の 1 Web 側から渡すもの
// ---------------------------------------------------------------------------

describe('契約11 の 1: tmux_rename_session に渡すのは今の名前と新しい名前だけ', () => {
	it('引数のキーは session / name(文字列)。ID・tmux の引数は渡さない', async () => {
		mount();
		await waitFor(() => expect(row('$7')).toBeTruthy());
		const input = await startRename('$7');
		await fireEvent.input(input, { target: { value: 'second' } });
		await fireEvent.keyDown(input, { key: 'Enter' });
		await waitFor(() => expect(renameCalls()).toHaveLength(1));
		const allowed: Record<string, string[]> = {
			tmux_list: ['showAll'],
			tmux_rename_session: ['name', 'session'],
		};
		const tmuxCalls = calls.filter((c) => c.cmd.startsWith('tmux_'));
		for (const c of tmuxCalls) {
			expect(Object.keys(allowed), c.cmd).toContain(c.cmd);
			expect(Object.keys(c.args ?? {}).sort(), c.cmd).toEqual(allowed[c.cmd]);
			for (const v of Object.values(c.args ?? {})) expect(['string', 'boolean']).toContain(typeof v);
		}
		expect(renameCalls()[0].args).toEqual({ session: 'coo:2', name: 'second' });
		expect(JSON.stringify(renameCalls()[0].args)).not.toContain('$7');
		// 要件111 の道具の直し: Sessions のパネルは 2 つの一覧を読むので、tmux_* のほかは agent_panel_list・agent_panel_set_shown だけ。
		const others = calls.filter((c) => !c.cmd.startsWith('tmux_')).map((c) => c.cmd);
		for (const cmd of others) expect(['agent_panel_list', 'agent_panel_set_shown']).toContain(cmd);
	});
});
