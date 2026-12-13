/**
 * 要件96 段階1 の受け入れテスト — 部品 `BranchesView.svelte` の配線(docs/requirements/req-96.md 契約2〜6 / AC-96-7・AC-96-8・
 * AC-96-9・AC-96-10。component プロジェクト・JSDOM)
 *
 * Tauri の `invoke` は `$lib/ipc` のモック、ダイアログは `@tauri-apps/plugin-dialog` のモック(TmuxPanel.req95-rename.wiring.test.ts と同じ作法)。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-06・docs/requirements/req-96-interfaces.md)
 * ```ts
 * // props { rootUri: string | null; active: boolean; onOpenWeb: (url: string) => void }
 * // 作られたとき: invoke('branches_list') → 描く → invoke('branches_fetch') → invoke('branches_list') → 描き直す(fetch はこの 1 回だけ・setInterval なし)
 * // active が偽 → 真: invoke('branches_list') だけ(fetch しない)
 * // [data-testid="branches-refresh"] → branches_fetch → branches_list
 * // [data-testid="branches-show-merged"](checkbox)→ merged の行を出す/隠す・localStorage 'vellis.branches.show-merged'
 * // 行 [data-testid="branches-row-<name>"](data-depth=積み重なりの深さ・data-parent=親の名前)・幹の印 [data-testid="branches-release-<tag>"]
 * // 知らせ [data-testid="branches-notice"](1 行ずつ)・進み具合 [data-testid="branches-progress"]
 * // 右クリック → role="menu" の role="menuitem"(data-menu-id=id)。buildBranchMenu / buildReleaseMenu の並び
 * // Install → message ダイアログ → 'Install' のときだけ invoke('branches_install', { target: { kind, tag } })
 * // Open Pull Request / Open Branch / Open Release → onOpenWeb(url)。Copy Branch Name → navigator.clipboard.writeText(name)
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-06)
 * - 行の中身は文字で見る: `+N`・`-M`・分かれた所の短い SHA(7 文字)と件名・PR 番号(`#950`)・開発版の名前・古い印(`older than branch`)・
 *   入っている印(`Installed`)。見た目(色・字体)は見ない
 * - Install Older Build の子は、親の項目を指す(pointerenter / click)と同じメニューの中に role="menuitem" で出る(入れ子の role="menu")
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { tick } from 'svelte';

const dialog = vi.fn(async (_message: string, _options?: Record<string, unknown>): Promise<unknown> => 'Cancel');
vi.mock('@tauri-apps/plugin-dialog', () => ({
	message: (...args: unknown[]) => dialog(...(args as [string, Record<string, unknown>?])),
	ask: vi.fn(async () => {
		throw new Error('ask() must not be used');
	}),
	open: vi.fn(async () => null),
	save: vi.fn(async () => null),
}));

const listeners = new Map<string, Array<(e: { payload: unknown }) => void>>();
vi.mock('@tauri-apps/api/event', () => ({
	listen: vi.fn(async (name: string, cb: (e: { payload: unknown }) => void) => {
		listeners.set(name, [...(listeners.get(name) ?? []), cb]);
		return () => listeners.set(name, (listeners.get(name) ?? []).filter((f) => f !== cb));
	}),
	emit: vi.fn(async () => {}),
}));

type BuildMark = { tag: string; name: string; createdAt: number; stale: boolean; installed: boolean };
type BranchRow = {
	name: string;
	tip: string;
	ahead: number;
	behind: number;
	base: string;
	baseSubject: string;
	// 要件96 段階2 の要件側更新 3(2026-12-07 由谷承認): 先頭のコミットの件名(契約12 の 4)。足すだけ。
	subject: string;
	baseCommittedAt: number;
	committedAt: number;
	merged: boolean;
	parent: string | null;
	localOnly: boolean;
	remoteOnly: boolean;
	localAhead: number;
	localBehind: number;
	pr: { number: number; url: string } | null;
	build: BuildMark | null;
	olderBuilds: BuildMark[];
	installed: boolean;
	webUrl: string | null;
};
type ReleaseMark = { tag: string; sha: string; installed: boolean; installable: boolean; webUrl: string | null };
// 要件96 段階2 の要件側更新 3(2026-12-07 由谷承認): branches_list の答えに幹の点の一覧 trunkPoints(契約12 の 4)。足すだけ。
type TrunkPoint = { sha: string; subject: string; committedAt: number; gapAfter: number | null };
type Listing = {
	available: boolean;
	repository: boolean;
	remote: boolean;
	gh: boolean;
	trunk: { name: string; fullRef: string; sha: string } | null;
	notices: string[];
	rows: BranchRow[];
	releases: ReleaseMark[];
	trunkPoints: TrunkPoint[];
	installed: string | null;
	repoWebUrl: string | null;
};

const REPO = 'https://github.com/firstfournotes/product-vellis';
const ROOT = 'file:///Users/t/ffn/works/product-vellis';

const build = (n: number, over: Partial<BuildMark> = {}): BuildMark => ({
	tag: `dev/req-96-stage1/${n}`,
	name: `dev-req-96-stage1 #${n}（2026-12-0${n} 09:00 JST）`,
	createdAt: 1_700_000_000 + n,
	stale: false,
	installed: false,
	...over,
});

const STAGE1: BranchRow = {
	name: 'loop/req-96-stage1',
	tip: 'a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1',
	ahead: 2,
	behind: 1,
	base: 'e05c1d4abcdef0123456789abcdef0123456789a',
	baseSubject: 'docs: 要件96 周回0 の結果',
	subject: 'feat: 段階1 の先頭のコミット',
	baseCommittedAt: 1_700_000_100,
	committedAt: 1_700_000_200,
	merged: false,
	parent: null,
	localOnly: false,
	remoteOnly: false,
	localAhead: 0,
	localBehind: 0,
	pr: { number: 950, url: `${REPO}/pull/950` },
	build: build(3, { stale: true }),
	olderBuilds: [build(2), build(1)],
	installed: false,
	webUrl: `${REPO}/tree/loop/req-96-stage1`,
};
const STAGE2: BranchRow = { ...STAGE1, name: 'loop/req-96-stage2', tip: 'b2b2', parent: 'loop/req-96-stage1', pr: null, build: null, olderBuilds: [], committedAt: 1_700_000_300, webUrl: `${REPO}/tree/loop/req-96-stage2`, subject: 'feat: 段階2 の先頭のコミット' };
const DONE: BranchRow = { ...STAGE1, name: 'loop/req-92-stage3b', tip: 'c3c3', merged: true, pr: null, build: null, olderBuilds: [], webUrl: `${REPO}/tree/loop/req-92-stage3b`, subject: 'fix: 第3段b の先頭のコミット' };
const BARE: BranchRow = { ...STAGE1, name: 'docs/plain', tip: 'd4d4', pr: null, build: null, olderBuilds: [], webUrl: `${REPO}/tree/docs/plain`, subject: 'docs: plain の先頭のコミット' };
const V0711: ReleaseMark = { tag: 'v0.7.11', sha: '1111', installed: false, installable: true, webUrl: 'https://github.com/firstfournotes/vellis/releases/tag/v0.7.11' };
const V0710: ReleaseMark = { tag: 'v0.7.10', sha: '2222', installed: true, installable: true, webUrl: 'https://github.com/firstfournotes/vellis/releases/tag/v0.7.10' };

let listing: Listing;
let fetchReport: { fetched: boolean; notice: string | null };
let installError: string | null = null;
const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];

const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (cmd === 'branches_list') return JSON.parse(JSON.stringify(listing));
	if (cmd === 'branches_fetch') return { ...fetchReport };
	if (cmd === 'branches_install') {
		if (installError) throw installError;
		return 'attempt-1';
	}
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

import BranchesView from './BranchesView.svelte';
import { SHOW_MERGED_STORAGE_KEY } from '$lib/branches/model';
import { BRANCHES_INSTALL_PROGRESS_EVENT } from '$lib/branches/install';
import { CJK } from '$lib/cjk.testkit';

const cmds = () => calls.map((c) => c.cmd);
const listCalls = () => calls.filter((c) => c.cmd === 'branches_list');
const fetchCalls = () => calls.filter((c) => c.cmd === 'branches_fetch');
const installCalls = () => calls.filter((c) => c.cmd === 'branches_install');
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
const menuTexts = () => menuItems().map((el) => el.textContent?.trim());
const menuItem = (text: string) => {
	const item = menuItems().find((el) => el.textContent?.trim() === text);
	expect(item, `menu item ${text} (found: ${menuTexts().join(', ')})`).toBeDefined();
	return item!;
};
const row = (name: string) => screen.getByTestId(`branches-row-${name}`);
const queryRow = (name: string) => screen.queryByTestId(`branches-row-${name}`);
const release = (tag: string) => screen.getByTestId(`branches-release-${tag}`);
const notices = () => screen.queryAllByTestId('branches-notice').map((el) => el.textContent?.trim());

function mount(props: Partial<{ rootUri: string | null; active: boolean; onOpenWeb: (url: string) => void }> = {}) {
	const onOpenWeb = props.onOpenWeb ?? vi.fn();
	const result = render(BranchesView, { props: { rootUri: ROOT, active: true, onOpenWeb, ...props } });
	return { ...result, onOpenWeb };
}

async function settled() {
	await tick();
	await Promise.resolve();
	await tick();
	await Promise.resolve();
	await tick();
}

async function mounted(props: Parameters<typeof mount>[0] = {}) {
	const r = mount(props);
	await waitFor(() => expect(fetchCalls().length).toBe(1));
	await waitFor(() => expect(listCalls().length).toBe(2));
	await settled();
	return r;
}

async function openMenu(el: HTMLElement) {
	await fireEvent.contextMenu(el);
	await waitFor(() => expect(menuItems().length).toBeGreaterThan(0));
}

beforeEach(() => {
	listing = {
		available: true,
		repository: true,
		remote: false,
		gh: true,
		trunk: { name: 'main', fullRef: 'refs/remotes/origin/main', sha: 'ffff' },
		notices: [],
		rows: [STAGE2, STAGE1, DONE, BARE],
		releases: [V0711, V0710],
		// 幹の点(新しい順): 先頭 → v0.7.11 のタグ → 4 本の分かれた所 → v0.7.10 のタグ(契約12 の 4)
		trunkPoints: [
			{ sha: 'ffff', subject: 'docs: 幹の先頭', committedAt: 1_700_000_400, gapAfter: 3 },
			{ sha: V0711.sha, subject: 'release: v0.7.11', committedAt: 1_700_000_350, gapAfter: 0 },
			{ sha: STAGE1.base, subject: STAGE1.baseSubject, committedAt: STAGE1.baseCommittedAt, gapAfter: 1 },
			{ sha: V0710.sha, subject: 'release: v0.7.10', committedAt: 1_700_000_000, gapAfter: null },
		],
		installed: 'v0.7.10',
		repoWebUrl: REPO,
	};
	fetchReport = { fetched: true, notice: null };
	installError = null;
	calls.length = 0;
	invoke.mockClear();
	dialog.mockReset();
	dialog.mockResolvedValue('Cancel');
	listeners.clear();
	localStorage.clear();
	Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn(async () => {}) }, configurable: true });
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// 契約4 の 1 — 開いたとき list → fetch → list。決まった間隔では取らない
// ---------------------------------------------------------------------------

describe('AC-96-7: 開いたときに手元で描き、fetch してから描き直す。決まった間隔では取らない(契約4 の 1)', () => {
	it('branches_list → branches_fetch → branches_list の順。fetch は 1 回だけ', async () => {
		await mounted();
		expect(cmds()).toEqual(['branches_list', 'branches_fetch', 'branches_list']);
		expect(row('loop/req-96-stage1')).toBeTruthy();
	});

	it('1 分進めても fetch も list も増えない(setInterval なし)', async () => {
		vi.useFakeTimers();
		mount();
		await vi.advanceTimersByTimeAsync(0);
		await settled();
		await vi.advanceTimersByTimeAsync(50);
		await settled();
		const before = calls.length;
		expect(cmds()).toEqual(['branches_list', 'branches_fetch', 'branches_list']);
		await vi.advanceTimersByTimeAsync(60_000);
		await settled();
		expect(calls.length).toBe(before);
	});

	it('Refresh で fetch → list をもう一度', async () => {
		await mounted();
		await fireEvent.click(screen.getByTestId('branches-refresh'));
		await waitFor(() => expect(fetchCalls().length).toBe(2));
		await waitFor(() => expect(listCalls().length).toBe(3));
		expect(cmds()).toEqual(['branches_list', 'branches_fetch', 'branches_list', 'branches_fetch', 'branches_list']);
	});

	it('表に戻ったら(active 偽 → 真)list だけ取り直す。fetch はしない', async () => {
		const r = await mounted({ active: false });
		expect(fetchCalls().length).toBe(1);
		await r.rerender({ rootUri: ROOT, active: true, onOpenWeb: r.onOpenWeb });
		await waitFor(() => expect(listCalls().length).toBe(3));
		expect(fetchCalls().length).toBe(1);
	});

	it('fetch に失敗したら手元の情報で描き、知らせを 1 行出す', async () => {
		fetchReport = { fetched: false, notice: 'Could not fetch from origin. Showing local information.' };
		await mounted();
		expect(row('loop/req-96-stage1')).toBeTruthy();
		expect(notices()).toContain('Could not fetch from origin. Showing local information.');
	});

	it('Rust の知らせ(gh が使えない・幹が無い・git が無い・リポジトリでない・ssh の root)はそのまま 1 行ずつ出る。全部英語', async () => {
		listing = { ...listing, gh: false, notices: ['gh is not installed. Pull requests and builds are not shown.'] };
		await mounted();
		expect(notices()).toEqual(['gh is not installed. Pull requests and builds are not shown.']);
		for (const n of notices()) expect(CJK.test(n ?? '')).toBe(false);
		cleanup();
		calls.length = 0;
		listing = { ...listing, trunk: null, rows: [], releases: [], notices: ['No main branch was found.'] };
		await mounted();
		expect(notices()).toEqual(['No main branch was found.']);
		expect(document.querySelectorAll('[data-testid^="branches-row-"]')).toHaveLength(0);
	});

	it('ssh の root: 1 行だけ出て fetch しない(契約7)', async () => {
		listing = { ...listing, available: true, repository: false, remote: true, gh: false, trunk: null, rows: [], releases: [], notices: ['Branches are not available for remote folders.'] };
		mount();
		await waitFor(() => expect(listCalls().length).toBe(1));
		await settled();
		expect(notices()).toEqual(['Branches are not available for remote folders.']);
		expect(fetchCalls()).toHaveLength(0);
	});

	it('git が無い / リポジトリでない: 1 行だけ出て fetch しない(契約4 の 3)', async () => {
		listing = { ...listing, available: false, repository: false, gh: false, trunk: null, rows: [], releases: [], notices: ['git is not installed.'] };
		mount();
		await waitFor(() => expect(listCalls().length).toBe(1));
		await settled();
		expect(notices()).toEqual(['git is not installed.']);
		expect(fetchCalls()).toHaveLength(0);
		cleanup();
		calls.length = 0;
		listing = { ...listing, available: true, repository: false, notices: ['This folder is not a git repository.'] };
		mount();
		await waitFor(() => expect(listCalls().length).toBe(1));
		await settled();
		expect(notices()).toEqual(['This folder is not a git repository.']);
		expect(fetchCalls()).toHaveLength(0);
	});
});

// ---------------------------------------------------------------------------
// 契約2 の 3・5・契約3 — 行の中身・積み重なり・マージ済み
// ---------------------------------------------------------------------------

describe('AC-96-7: 行の中身と積み重なり(契約2 の 5・契約3)', () => {
	it('幹の名前と、幹の公開の版の印(新しい順)が出る。入っている版には印', async () => {
		await mounted();
		expect(document.body.textContent).toContain('main');
		expect(release('v0.7.11')).toBeTruthy();
		expect(release('v0.7.10')).toBeTruthy();
		expect(release('v0.7.11').compareDocumentPosition(release('v0.7.10')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		// 要件96 段階2(判断の記録 16): Installed はタグの札の中でなく、幹の点の行の別の札(契約12 の 2)
		expect(screen.getByTestId(`branches-point-${V0710.sha}`).textContent).toMatch(/Installed/i);
		expect(release('v0.7.11').textContent).not.toMatch(/Installed/i);
	});

	// 要件96 段階2 の要件側更新 1 (a)(2026-12-07 由谷承認): 分かれた所の短い SHA と件名は幹の点の行へ、行には先頭のコミットの件名(契約12 の 1・2)。
	it('行に +N / -M・先頭のコミットの短い SHA と件名・PR 番号・最新の開発版の名前と古い印が出る。分かれた所の短い SHA と件名は幹の点の行に出る', async () => {
		await mounted();
		const text = row('loop/req-96-stage1').textContent ?? '';
		expect(text).toContain('+2');
		expect(text).toContain('-1');
		expect(text).toContain('a1a1a1a');
		expect(text).not.toContain('a1a1a1a1');
		expect(text).toContain('feat: 段階1 の先頭のコミット');
		expect(text).not.toContain('e05c1d4');
		expect(text).not.toContain('docs: 要件96 周回0 の結果');
		const point = screen.getByTestId(`branches-point-${STAGE1.base}`).textContent ?? '';
		expect(point).toContain('e05c1d4');
		expect(point).not.toContain('e05c1d4a');
		expect(point).toContain('docs: 要件96 周回0 の結果');
		expect(text).toContain('#950');
		expect(text).toContain('dev-req-96-stage1 #3（2026-12-03 09:00 JST）');
		expect(text).not.toContain('dev-req-96-stage1 #2');
		expect(text).toMatch(/older than branch/i);
		expect(row('docs/plain').textContent).not.toMatch(/older than branch/i);
		expect(row('docs/plain').textContent).not.toContain('#');
	});

	// 要件96 段階2 の要件側更新 1 (b)(2026-12-07 由谷承認): 子は親の上(契約11 の 3=Git Graph と同じ向き)。data-depth / data-parent はそのまま。
	it('積み重なった子は親の上に深さ 1 で出る(data-depth / data-parent)', async () => {
		await mounted();
		expect(row('loop/req-96-stage1').getAttribute('data-depth')).toBe('0');
		expect(row('loop/req-96-stage2').getAttribute('data-depth')).toBe('1');
		expect(row('loop/req-96-stage2').getAttribute('data-parent')).toBe('loop/req-96-stage1');
		expect(row('loop/req-96-stage2').compareDocumentPosition(row('loop/req-96-stage1')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	});

	it('マージ済みは既定で隠れ、Show Merged で出る。切り替えは localStorage に残り、次に作られたときも効く', async () => {
		await mounted();
		expect(queryRow('loop/req-92-stage3b')).toBeNull();
		expect(row('loop/req-96-stage1')).toBeTruthy();
		const toggle = screen.getByTestId('branches-show-merged') as HTMLInputElement;
		expect(toggle.checked).toBe(false);
		await fireEvent.click(toggle);
		await waitFor(() => expect(queryRow('loop/req-92-stage3b')).not.toBeNull());
		expect(localStorage.getItem(SHOW_MERGED_STORAGE_KEY)).toBe('true');
		expect(listCalls().length).toBe(2);
		await fireEvent.click(toggle);
		await waitFor(() => expect(queryRow('loop/req-92-stage3b')).toBeNull());
		expect(localStorage.getItem(SHOW_MERGED_STORAGE_KEY)).toBe('false');
		cleanup();
		calls.length = 0;
		localStorage.setItem(SHOW_MERGED_STORAGE_KEY, 'true');
		await mounted();
		expect((screen.getByTestId('branches-show-merged') as HTMLInputElement).checked).toBe(true);
		expect(queryRow('loop/req-92-stage3b')).not.toBeNull();
	});
});

// ---------------------------------------------------------------------------
// 契約5 — 右クリック
// ---------------------------------------------------------------------------

describe('AC-96-8: 右クリックのメニュー(契約5)', () => {
	it('開発版と PR のある行: Install <名前> / Install Older Build / Open Pull Request on Web / Open Branch on Web / Copy Branch Name', async () => {
		await mounted();
		await openMenu(row('loop/req-96-stage1'));
		expect(menuTexts()).toEqual([
			'Install dev-req-96-stage1 #3（2026-12-03 09:00 JST）',
			'Install Older Build',
			'Open Pull Request on Web',
			'Open Branch on Web',
			'Copy Branch Name',
		]);
		expect(menuItems().map((el) => el.getAttribute('data-menu-id'))).toEqual(['install', 'install-older', 'open-pr', 'open-branch', 'copy-name']);
		await fireEvent.pointerEnter(menuItem('Install Older Build'));
		await fireEvent.click(menuItem('Install Older Build'));
		await waitFor(() => expect(menuTexts()).toContain('Install dev-req-96-stage1 #2（2026-12-02 09:00 JST）'));
		expect(menuTexts()).toContain('Install dev-req-96-stage1 #1（2026-12-01 09:00 JST）');
		expect(installCalls()).toHaveLength(0);
	});

	it('開発版も PR も無い行: Open Branch on Web / Copy Branch Name だけ(Install は無い)', async () => {
		await mounted();
		await openMenu(row('docs/plain'));
		expect(menuTexts()).toEqual(['Open Branch on Web', 'Copy Branch Name']);
	});

	it('gh が使えないときは Install と PR の項目が無い', async () => {
		listing = { ...listing, gh: false, notices: ['gh is not logged in. Pull requests and builds are not shown.'] };
		await mounted();
		await openMenu(row('loop/req-96-stage1'));
		expect(menuTexts()).toEqual(['Open Branch on Web', 'Copy Branch Name']);
	});

	it('Open Branch on Web / Open Pull Request on Web → onOpenWeb(url)(Vellis の Web のタブ)', async () => {
		const { onOpenWeb } = await mounted();
		await openMenu(row('loop/req-96-stage1'));
		await fireEvent.click(menuItem('Open Branch on Web'));
		expect(onOpenWeb).toHaveBeenCalledWith(`${REPO}/tree/loop/req-96-stage1`);
		await waitFor(() => expect(menuItems()).toHaveLength(0));
		await openMenu(row('loop/req-96-stage1'));
		await fireEvent.click(menuItem('Open Pull Request on Web'));
		expect(onOpenWeb).toHaveBeenCalledWith(`${REPO}/pull/950`);
		expect(installCalls()).toHaveLength(0);
	});

	it('Copy Branch Name → クリップボードに名前', async () => {
		await mounted();
		await openMenu(row('loop/req-96-stage2'));
		await fireEvent.click(menuItem('Copy Branch Name'));
		await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith('loop/req-96-stage2'));
	});

	it('幹の公開の版の印: Install Vellis <版> / Open Release on Web。入っていれば Reinstall', async () => {
		const { onOpenWeb } = await mounted();
		await openMenu(release('v0.7.11'));
		expect(menuTexts()).toEqual(['Install Vellis v0.7.11', 'Open Release on Web']);
		await fireEvent.click(menuItem('Open Release on Web'));
		expect(onOpenWeb).toHaveBeenCalledWith('https://github.com/firstfournotes/vellis/releases/tag/v0.7.11');
		await waitFor(() => expect(menuItems()).toHaveLength(0));
		await openMenu(release('v0.7.10'));
		expect(menuTexts()).toEqual(['Reinstall Vellis v0.7.10', 'Open Release on Web']);
	});

	it('Vellis のリポジトリでない(installable=false)印は Open Release on Web だけ', async () => {
		listing = { ...listing, releases: [{ ...V0711, installable: false }] };
		await mounted();
		await openMenu(release('v0.7.11'));
		expect(menuTexts()).toEqual(['Open Release on Web']);
	});

	it('メニューの文言はどれも英語', async () => {
		await mounted();
		await openMenu(row('loop/req-96-stage1'));
		for (const t of menuTexts()) expect(CJK.test((t ?? '').replace(/（.*?）/g, ''))).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// 契約6 の 1・契約8 の 1 — Install の確認と Rust へ渡すもの
// ---------------------------------------------------------------------------

describe('AC-96-9・AC-96-10: Install は確認して、タグの種類とタグだけを Rust に渡す(契約6 の 1・契約8 の 1)', () => {
	it('Install <名前> → message(Install <名前>?)。Cancel なら何も送らない', async () => {
		await mounted();
		await openMenu(row('loop/req-96-stage1'));
		await fireEvent.click(menuItem('Install dev-req-96-stage1 #3（2026-12-03 09:00 JST）'));
		await waitFor(() => expect(dialog).toHaveBeenCalledTimes(1));
		const [text, options] = dialog.mock.calls[0];
		expect(text).toBe('Vellis will quit, replace /Applications/vellis.app with this build, and open again.');
		expect(options).toMatchObject({ title: 'Install dev-req-96-stage1 #3（2026-12-03 09:00 JST）?', kind: 'warning', buttons: { ok: 'Install', cancel: 'Cancel' } });
		await settled();
		expect(installCalls()).toHaveLength(0);
	});

	it('Install → invoke("branches_install", { target: { kind: "dev", tag } })。それ以外の欄は渡さない', async () => {
		dialog.mockResolvedValue('Install');
		await mounted();
		await openMenu(row('loop/req-96-stage1'));
		await fireEvent.click(menuItem('Install dev-req-96-stage1 #3（2026-12-03 09:00 JST）'));
		await waitFor(() => expect(installCalls()).toHaveLength(1));
		expect(installCalls()[0].args).toEqual({ target: { kind: 'dev', tag: 'dev/req-96-stage1/3' } });
		const target = (installCalls()[0].args as { target: Record<string, unknown> }).target;
		expect(Object.keys(target).sort()).toEqual(['kind', 'tag']);
		const json = JSON.stringify(installCalls()[0].args);
		for (const forbidden of ['http', '/Applications', 'dmg', 'url', 'path', 'name', REPO]) expect(json).not.toContain(forbidden);
	});

	it('Install Older Build の子 → その古いタグ。幹の印 → { kind: "release", tag }', async () => {
		dialog.mockResolvedValue('Install');
		await mounted();
		await openMenu(row('loop/req-96-stage1'));
		await fireEvent.pointerEnter(menuItem('Install Older Build'));
		await fireEvent.click(menuItem('Install Older Build'));
		await waitFor(() => expect(menuTexts()).toContain('Install dev-req-96-stage1 #1（2026-12-01 09:00 JST）'));
		await fireEvent.click(menuItem('Install dev-req-96-stage1 #1（2026-12-01 09:00 JST）'));
		await waitFor(() => expect(installCalls()).toHaveLength(1));
		expect(installCalls()[0].args).toEqual({ target: { kind: 'dev', tag: 'dev/req-96-stage1/1' } });
		expect(dialog.mock.calls.at(-1)![1]).toMatchObject({ title: 'Install dev-req-96-stage1 #1（2026-12-01 09:00 JST）?' });
		await waitFor(() => expect(menuItems()).toHaveLength(0));
		await openMenu(release('v0.7.11'));
		await fireEvent.click(menuItem('Install Vellis v0.7.11'));
		await waitFor(() => expect(installCalls()).toHaveLength(2));
		expect(installCalls()[1].args).toEqual({ target: { kind: 'release', tag: 'v0.7.11' } });
		expect(dialog.mock.calls.at(-1)![1]).toMatchObject({ title: 'Install Vellis v0.7.11?' });
	});

	it('Rust が断ったら(Err)その文言を知らせに出す。進み具合のイベントは表示に出る', async () => {
		dialog.mockResolvedValue('Install');
		installError = 'Could not install dev-req-96-stage1 #3（2026-12-03 09:00 JST）: codesign failed';
		await mounted();
		await openMenu(row('loop/req-96-stage1'));
		await fireEvent.click(menuItem('Install dev-req-96-stage1 #3（2026-12-03 09:00 JST）'));
		await waitFor(() => expect(installCalls()).toHaveLength(1));
		await waitFor(() => expect(notices().some((n) => n?.includes('codesign failed'))).toBe(true));
		// 進み具合
		const progress = listeners.get(BRANCHES_INSTALL_PROGRESS_EVENT) ?? [];
		expect(progress.length).toBeGreaterThan(0);
		for (const cb of progress) cb({ payload: { attempt: 'attempt-1', stage: 'download', message: 'Downloading dev-req-96-stage1 #3…' } });
		await waitFor(() => expect(screen.getByTestId('branches-progress').textContent).toContain('Downloading'));
	});

	it('Web から Rust へ送る command は branches_list / branches_fetch / branches_install だけ。引数は target だけ', async () => {
		dialog.mockResolvedValue('Install');
		await mounted();
		await fireEvent.click(screen.getByTestId('branches-refresh'));
		await openMenu(row('loop/req-96-stage1'));
		await fireEvent.click(menuItem('Install dev-req-96-stage1 #3（2026-12-03 09:00 JST）'));
		await waitFor(() => expect(installCalls()).toHaveLength(1));
		const allowed: Record<string, string[]> = { branches_list: [], branches_fetch: [], branches_install: ['target'] };
		for (const c of calls) {
			expect(Object.keys(allowed), c.cmd).toContain(c.cmd);
			expect(Object.keys(c.args ?? {}).sort(), c.cmd).toEqual(allowed[c.cmd]);
		}
	});
});

// ---------------------------------------------------------------------------
// 契約3 の 1 — 最後のコミットの日時(照合 1 回目 P2-3 で足した。test-writer 2026-12-06・判断 25)
// ---------------------------------------------------------------------------

/** 期待の文字は Date の local の値から組む(時間帯を固定しない)。書式=`YYYY-MM-DD HH:MM`(model.ts の formatCommitTime と同じ)。 */
function localStamp(seconds: number): string {
	const d = new Date(seconds * 1000);
	const p = (n: number) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

describe('AC-96-7: 行に最後のコミットの日時が出る(契約3 の 1・照合 P2-3)', () => {
	it('行の文字に committedAt の日時(YYYY-MM-DD HH:MM・この Mac の時刻)が入る', async () => {
		await mounted();
		const text = row('loop/req-96-stage1').textContent ?? '';
		expect(text).toContain(localStamp(STAGE1.committedAt));
		expect(text).toMatch(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
	});

	it('行ごとにその行の committedAt(別の行の値ではない)', async () => {
		await mounted();
		expect(STAGE2.committedAt).not.toBe(STAGE1.committedAt);
		const stage2 = row('loop/req-96-stage2').textContent ?? '';
		expect(stage2).toContain(localStamp(STAGE2.committedAt));
		expect(stage2).not.toContain(localStamp(STAGE1.committedAt));
	});

	it('開発版も PR も無い行にも出る(gh が無くても git で分かるもの)', async () => {
		listing = { ...listing, gh: false, notices: ['gh is not installed. Pull requests and builds are not shown.'] };
		await mounted();
		expect(row('docs/plain').textContent ?? '').toContain(localStamp(BARE.committedAt));
	});
});
