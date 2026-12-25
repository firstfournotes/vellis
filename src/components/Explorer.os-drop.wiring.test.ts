/**
 * 要件121 の受け入れテスト — 部品 `Explorer.svelte`・`ExplorerItem.svelte` が OS からの落とし込みを受けるところ
 * (docs/requirements/req-121.md 契約1・2・AC-121-1・8・10。component プロジェクト・JSDOM)。
 * 純関数は src/lib/explorer-drop.acceptance.test.ts、落としたあとの流れは Explorer.upload.wiring.test.ts。
 *
 * ## 実装への契約(test-writer 2026-12-20 周回1。implementer はこれに従う)
 * - 受けるのは root が `ssh://` の窓だけ(契約1)。OS からのドラッグ= `dataTransfer.types` に 'Files' があるもの。
 *   ssh の root では、行(`button.explorer-item`)と一覧の空き場所(`nav.explorer-list`)の上の dragover を `preventDefault()` して
 *   受ける(drop が届くように)。drop で `readDroppedTree(dataTransfer.items)`(`$lib/explorer-drop`)を drop の事象の中で呼び、
 *   行き先= `resolveDropTarget({ root, rowUri, rowKind })` を後段(uploadDroppedToRemote)へ渡す
 * - 手元の root の窓では今のまま: dragover を止めない・印を付けない・drop で items を読まない・送りのコマンドを呼ばない
 * - 'Files' の無いドラッグ(文字など)は今のまま(止めない・印を付けない)。Vellis の中のドラッグ(pointer の dragSession)も今のまま
 * - ドラッグ中の行き先の印(契約2): 行き先のフォルダの行に class `drop-target`(ファイルの行の上ならその親のフォルダの行。
 *   親が root なら一覧全体= `nav.explorer-list` に `drop-target`)。印は一度に 1 か所。ドラッグが窓の外へ出る(dragleave)・
 *   落とすと消える。色は `<style>` の `.drop-target` の規則で、背景= `var(--color-accent-soft)`・枠(border / outline /
 *   box-shadow のどれか)= `var(--color-accent)`。ハードコードの色は書かない(AC-121-10= AC-56-3)
 * - 閉じたフォルダの行の上で 800ms 止めると、そのフォルダを開く(`windowState.toggleExpanded`)。止まっている間に dragover が
 *   何度来ても数え直さない。800ms より前に行を離れる(別の行へ移る・窓の外へ出る)と取り消す。開いているフォルダは閉じない
 *
 * ## 判断の記録(test-writer 2026-12-20・推奨で進めた)
 * - 印の class 名を `drop-target` に決めた(部品の外から色を見るため。jsdom は Svelte の scoped CSS を計算しないので、
 *   印の有無は class・色は `<style>` の規則のソースで見る)
 * - 0.8 秒の測り方(setTimeout か、dragover の時刻か)は問わない: 偽のタイマーで setTimeout・Date・performance をまとめて進め、
 *   100ms ごとに dragover を流す
 * - 本物のドロップは isTrusted が真なので、テストの事象も isTrusted = true で流す(src/lib/__fixtures__/trusted-drag.ts)
 *
 * ## 赤の源
 * Explorer が OS からのドラッグを受けない(印も 0.8 秒の開きも無い)・`$lib/explorer-drop` が無い ので、ssh の root のケースは赤
 * (手元の root の「何もしない」と Vellis の中のドラッグのケースは今も緑=見張り)。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('$lib/edit-guard', () => ({ confirmDiscardEdits: vi.fn(async () => true) }));
vi.mock('@tauri-apps/plugin-opener', () => ({
	openUrl: vi.fn(async () => undefined),
	openPath: vi.fn(async () => undefined),
	revealItemInDir: vi.fn(async () => undefined)
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ ask: vi.fn(async () => true), confirm: vi.fn(async () => true), message: vi.fn(async () => undefined), open: vi.fn(async () => null) }));

import { invoke } from '$lib/ipc';
import Explorer from './Explorer.svelte';
import * as dragStore from '../stores/drag.svelte';
import { windowState, type Entry } from '../stores/window-state.svelte';
import { contextMenu } from '../stores/context-menu.svelte';
import { fileEntry, itemsOf } from '$lib/__fixtures__/explorer-drop-entries';
import { osDrop, transferOf, trustedDrag } from '$lib/__fixtures__/trusted-drag';

type Session = { readonly current: unknown; end(): void };
const dragSession = (dragStore as unknown as { dragSession: Session }).dragSession;
const invokeMock = vi.mocked(invoke);

const SSH_ROOT = 'ssh://alice@devbox:2222/home/alice/proj';
const LOCAL_ROOT = 'file:///Users/alice/proj';

function entriesOf(root: string) {
	const SUB = `${root}/sub`;
	const OPEN = `${root}/open`;
	const README = `${root}/README.md`;
	const INNER = `${OPEN}/inner.md`;
	const entries: Entry[] = [
		{ uri: OPEN, name: 'open', kind: 'dir' },
		{ uri: SUB, name: 'sub', kind: 'dir' },
		{ uri: README, name: 'README.md', kind: 'file' }
	];
	const children: Record<string, Entry[]> = { [OPEN]: [{ uri: INNER, name: 'inner.md', kind: 'file' }], [SUB]: [] };
	return { SUB, OPEN, README, INNER, entries, children };
}

const elementProto = Element.prototype as unknown as Record<string, unknown>;
if (typeof elementProto.setPointerCapture !== 'function') {
	elementProto.setPointerCapture = () => {};
	elementProto.releasePointerCapture = () => {};
	elementProto.hasPointerCapture = () => false;
}
if (typeof elementProto.scrollIntoView !== 'function') elementProto.scrollIntoView = () => {};

const uploadCalls = () => invokeMock.mock.calls.filter(([c]) => String(c).startsWith('explorer_upload_'));
const callsOf = (cmd: string) => invokeMock.mock.calls.filter(([c]) => c === cmd).map(([, args]) => args as Record<string, unknown>);

async function mountExplorer(root: string) {
	const fx = entriesOf(root);
	invokeMock.mockImplementation((async (cmd: string, args?: Record<string, unknown>) => {
		if (cmd === 'list_dir') return fx.children[String(args?.uri)] ?? [];
		if (cmd === 'explorer_upload_conflicts') return [];
		if (cmd === 'explorer_upload_begin') return 41;
		if (cmd === 'explorer_upload_make_dir') return args?.relPath;
		if (cmd === 'explorer_upload_file_end') return 'x.txt';
		if (cmd === 'get_build_info') return { version: '0.0.0', buildNumber: '1', buildTime: '', buildName: '', channel: 'preview', flags: {} };
		return null;
	}) as never);
	windowState.applyRoot(root, fx.entries, false);
	windowState.setExpandedDirs([fx.OPEN]);
	windowState.setChildEntries(fx.OPEN, fx.children[fx.OPEN]);
	render(Explorer, { props: { root, entries: fx.entries, selectedUri: undefined, onDuplicateWindow: vi.fn(), onOpenInNewWindow: vi.fn() } });
	await vi.waitFor(() => expect(screen.getByTitle(fx.INNER)).toBeTruthy());
	return fx;
}

const row = (uri: string) => screen.getByTitle(uri);
const nameOf = (uri: string) => row(uri).querySelector('.name') ?? row(uri);
const list = () => document.querySelector('nav.explorer-list') as HTMLElement;
const marked = () => Array.from(document.querySelectorAll('.drop-target')).map((el) => (el as HTMLElement).title || (el.matches('nav.explorer-list') ? '<list>' : el.className));

/** ドラッグ中(items は読めない)に `target` の上へ入って動く。 */
function dragOver(target: Element, types = ['Files']): Event {
	const t = transferOf(types, itemsOf([]));
	trustedDrag('dragenter', target, t);
	return trustedDrag('dragover', target, t);
}

beforeEach(() => {
	invokeMock.mockReset();
});

afterEach(() => {
	vi.useRealTimers();
	dragSession?.end?.();
	contextMenu.close();
	cleanup();
	vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
// 前提: ヘルパ
// ---------------------------------------------------------------------------

describe('前提: テストのヘルパ', () => {
	it('trustedDrag は isTrusted = true の事象を bubble で流し、dataTransfer と relatedTarget が見える', () => {
		const outer = document.body.appendChild(document.createElement('div'));
		const inner = outer.appendChild(document.createElement('div'));
		const seen: Array<{ type: string; trusted: boolean; types: string[]; related: unknown }> = [];
		for (const type of ['dragenter', 'dragover', 'dragleave', 'drop']) {
			outer.addEventListener(type, (e) => seen.push({ type, trusted: e.isTrusted, types: Array.from((e as DragEvent).dataTransfer!.types), related: (e as MouseEvent).relatedTarget }));
		}
		const t = transferOf(['Files']);
		trustedDrag('dragenter', inner, t);
		trustedDrag('dragover', inner, t);
		trustedDrag('dragleave', inner, t, document.body);
		trustedDrag('drop', inner, t);
		expect(seen).toEqual([
			{ type: 'dragenter', trusted: true, types: ['Files'], related: null },
			{ type: 'dragover', trusted: true, types: ['Files'], related: null },
			{ type: 'dragleave', trusted: true, types: ['Files'], related: document.body },
			{ type: 'drop', trusted: true, types: ['Files'], related: null }
		]);
		outer.remove();
	});
});

// ---------------------------------------------------------------------------
// 契約1: 受けるのは ssh の root の窓だけ
// ---------------------------------------------------------------------------

describe('契約1 受けるのは ssh の root の窓だけ', () => {
	it('ssh の root: 行の上の OS からのドラッグ(Files)の dragover を止めて受け、落とすと送りに回す', async () => {
		const fx = await mountExplorer(SSH_ROOT);
		const over = dragOver(nameOf(fx.SUB));
		expect(over.defaultPrevented, 'dragover is accepted so that drop arrives').toBe(true);
		osDrop(nameOf(fx.SUB), itemsOf([fileEntry('a.txt', 'alpha')]));
		await vi.waitFor(() => expect(callsOf('explorer_upload_conflicts')).toHaveLength(1));
	});

	it('ssh の root: 空き場所(一覧)の上の dragover も受ける', async () => {
		await mountExplorer(SSH_ROOT);
		expect(dragOver(list()).defaultPrevented).toBe(true);
	});

	it('手元の root: dragover を止めない・印を付けない・落としても items を読まず、送りのコマンドを呼ばない', async () => {
		const fx = await mountExplorer(LOCAL_ROOT);
		const over = dragOver(nameOf(fx.SUB));
		expect(over.defaultPrevented).toBe(false);
		await tick();
		expect(marked()).toEqual([]);
		const items = itemsOf([fileEntry('a.txt', 'alpha')]);
		osDrop(nameOf(fx.SUB), items);
		osDrop(list(), items);
		await new Promise((r) => setTimeout(r, 50));
		expect(items.entryCalls, 'the dropped items are not read').toBe(0);
		expect(uploadCalls()).toEqual([]);
		expect(marked()).toEqual([]);
	});

	it("ssh の root でも 'Files' の無いドラッグ(文字など)は今のまま: 止めない・印を付けない・何も呼ばない", async () => {
		const fx = await mountExplorer(SSH_ROOT);
		expect(dragOver(nameOf(fx.SUB), ['text/plain']).defaultPrevented).toBe(false);
		await tick();
		expect(marked()).toEqual([]);
		trustedDrag('drop', nameOf(fx.SUB), transferOf(['text/plain']));
		await new Promise((r) => setTimeout(r, 50));
		expect(uploadCalls()).toEqual([]);
	});

	it('Vellis の中のドラッグ(dragSession)は今のまま: ssh の root でも行を 3px 動かすと tree のセッションが始まり、送らない', async () => {
		const fx = await mountExplorer(SSH_ROOT);
		const r = row(fx.README);
		const Ctor = (globalThis as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? MouseEvent;
		const ptr = (type: string, x: number) => r.dispatchEvent(new Ctor(type, { bubbles: true, cancelable: true, clientX: x, clientY: 10, button: 0, buttons: type === 'pointerup' ? 0 : 1, pointerId: 1, pointerType: 'mouse', isPrimary: true } as MouseEventInit));
		ptr('pointerdown', 50);
		ptr('pointermove', 60);
		await tick();
		expect(dragSession.current).toEqual({ kind: 'tree', uri: fx.README, entryKind: 'file' });
		ptr('pointerup', 60);
		await tick();
		expect(dragSession.current).toBeNull();
		expect(uploadCalls()).toEqual([]);
	});

	it('ExplorerItem の dragSession の始め方は今のまま(ソース)', () => {
		const src = readFileSync(resolve(__dirname, 'ExplorerItem.svelte'), 'utf-8');
		expect(src).toContain("dragSession.start({ kind: 'tree', uri: entry.uri, entryKind: isDir ? 'dir' : 'file' })");
	});
});

// ---------------------------------------------------------------------------
// 契約2・AC-121-1(配線): 行き先と、ドラッグ中の印
// ---------------------------------------------------------------------------

describe('契約2・AC-121-1 行き先: 落とした行で決める', () => {
	const cases: Array<{ label: string; at: (fx: ReturnType<typeof entriesOf>) => Element; dest: (fx: ReturnType<typeof entriesOf>) => string }> = [
		{ label: '閉じたフォルダの行 → そのフォルダ', at: (fx) => nameOf(fx.SUB), dest: (fx) => fx.SUB },
		{ label: '開いたフォルダの中のファイルの行 → そのフォルダ', at: (fx) => nameOf(fx.INNER), dest: (fx) => fx.OPEN },
		{ label: 'root 直下のファイルの行 → root', at: (fx) => nameOf(fx.README), dest: () => SSH_ROOT },
		{ label: '空き場所(一覧) → root', at: () => list(), dest: () => SSH_ROOT }
	];
	for (const c of cases) {
		it(`${c.label}(explorer_upload_conflicts の root・destDir)`, async () => {
			const fx = await mountExplorer(SSH_ROOT);
			osDrop(c.at(fx), itemsOf([fileEntry('a.txt', 'alpha')]));
			await vi.waitFor(() => expect(callsOf('explorer_upload_conflicts')).toHaveLength(1));
			expect(callsOf('explorer_upload_conflicts')[0]).toMatchObject({ root: SSH_ROOT, destDir: c.dest(fx) });
		});
	}
});

describe('契約2・AC-121-8 ドラッグ中の行き先の印(class drop-target)', () => {
	it('閉じたフォルダの行の上 → その行だけ', async () => {
		const fx = await mountExplorer(SSH_ROOT);
		dragOver(nameOf(fx.SUB));
		await tick();
		expect(marked()).toEqual([fx.SUB]);
	});

	it('開いたフォルダの中のファイルの行の上 → そのフォルダの行(ファイルの行ではない)', async () => {
		const fx = await mountExplorer(SSH_ROOT);
		dragOver(nameOf(fx.INNER));
		await tick();
		expect(marked()).toEqual([fx.OPEN]);
	});

	it('root 直下のファイルの行の上・空き場所 → 一覧全体(nav.explorer-list)', async () => {
		const fx = await mountExplorer(SSH_ROOT);
		dragOver(nameOf(fx.README));
		await tick();
		expect(marked()).toEqual(['<list>']);
		dragOver(list());
		await tick();
		expect(marked()).toEqual(['<list>']);
	});

	it('印は一度に 1 か所: フォルダの行から別の行へ移ると、前の行の印は消える', async () => {
		const fx = await mountExplorer(SSH_ROOT);
		dragOver(nameOf(fx.SUB));
		await tick();
		expect(marked()).toEqual([fx.SUB]);
		const t = transferOf(['Files'], itemsOf([]));
		trustedDrag('dragenter', nameOf(fx.OPEN), t);
		trustedDrag('dragleave', nameOf(fx.SUB), t, nameOf(fx.OPEN));
		trustedDrag('dragover', nameOf(fx.OPEN), t);
		await tick();
		expect(marked()).toEqual([fx.OPEN]);
	});

	it('窓の外へ出る(dragleave の先が Explorer の外)と消える', async () => {
		const fx = await mountExplorer(SSH_ROOT);
		dragOver(nameOf(fx.SUB));
		await tick();
		trustedDrag('dragleave', nameOf(fx.SUB), transferOf(['Files'], itemsOf([])), document.body);
		await tick();
		expect(marked()).toEqual([]);
	});

	it('落とすと消える', async () => {
		const fx = await mountExplorer(SSH_ROOT);
		osDrop(nameOf(fx.SUB), itemsOf([fileEntry('a.txt', 'alpha')]));
		await tick();
		expect(marked()).toEqual([]);
	});
});

// ---------------------------------------------------------------------------
// AC-121-8・10: 印の色はトークンだけ(ソース)
// ---------------------------------------------------------------------------

function styleOf(file: string): string {
	const src = readFileSync(resolve(__dirname, file), 'utf-8');
	const m = src.match(/<style[^>]*>([\s\S]*?)<\/style>/);
	return (m?.[1] ?? '').replace(/\/\*[\s\S]*?\*\//g, '');
}

/** `<style>` の中で、セレクタに `.drop-target` を含む規則の宣言をまとめて返す。 */
function dropTargetDeclarations(file: string, selectorPart: RegExp): Array<{ prop: string; value: string }> {
	const css = styleOf(file);
	const out: Array<{ prop: string; value: string }> = [];
	for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
		const selector = rule[1].trim();
		if (!/\.drop-target\b/.test(selector) || !selectorPart.test(selector)) continue;
		for (const decl of rule[2].split(';')) {
			const at = decl.indexOf(':');
			if (at < 0) continue;
			out.push({ prop: decl.slice(0, at).trim(), value: decl.slice(at + 1).trim() });
		}
	}
	return out;
}

describe('AC-121-8・10 印の色は --color-accent-soft(背景)と --color-accent(枠)のトークンだけ', () => {
	const targets = [
		{ file: 'ExplorerItem.svelte', part: /explorer-item|^\s*\.drop-target/, label: '行(ExplorerItem.svelte の .explorer-item.drop-target)' },
		{ file: 'Explorer.svelte', part: /explorer-list|^\s*\.drop-target/, label: '一覧全体(Explorer.svelte の .explorer-list.drop-target)' }
	];
	for (const t of targets) {
		it(`${t.label}: 背景= var(--color-accent-soft)・枠= var(--color-accent)`, () => {
			const decls = dropTargetDeclarations(t.file, t.part);
			expect(decls.length, `${t.file} に .drop-target の規則がある`).toBeGreaterThan(0);
			const bg = decls.filter((d) => /^background(-color)?$/.test(d.prop));
			expect(bg.length, 'the .drop-target rule sets the background').toBeGreaterThan(0);
			for (const d of bg) expect(d.value, 'background is the soft accent token').toMatch(/var\(--color-accent-soft\)/);
			const frame = decls.filter((d) => /^(border|outline|box-shadow)(-[a-z]+)*$/.test(d.prop) && /var\(--color-accent\)/.test(d.value));
			expect(frame.length, 'the frame (border / outline / box-shadow) uses var(--color-accent)').toBeGreaterThan(0);
		});
	}
});

// ---------------------------------------------------------------------------
// 契約2・AC-121-8: 閉じたフォルダの行の上で 0.8 秒止めると開く
// ---------------------------------------------------------------------------

describe('契約2・AC-121-8 閉じたフォルダの行の上で 0.8 秒(800ms)止めると開く', () => {
	function useClock() {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] });
	}
	/** `target` の上に `ms` だけ止まる(100ms ごとに dragover。最後に ms ちょうどで 1 回)。 */
	function hover(target: Element, from: number, to: number) {
		const t = transferOf(['Files'], itemsOf([]));
		for (let at = from; at < to; at += 100) {
			vi.advanceTimersByTime(Math.min(100, to - at));
			trustedDrag('dragover', target, t);
		}
	}

	it('799ms では開かず、800ms で開く(dragover が何度来ても数え直さない)', async () => {
		const fx = await mountExplorer(SSH_ROOT);
		useClock();
		const t = transferOf(['Files'], itemsOf([]));
		trustedDrag('dragenter', nameOf(fx.SUB), t);
		trustedDrag('dragover', nameOf(fx.SUB), t);
		hover(nameOf(fx.SUB), 0, 799);
		expect(windowState.isExpanded(fx.SUB), 'not yet at 799ms').toBe(false);
		hover(nameOf(fx.SUB), 799, 800);
		expect(windowState.isExpanded(fx.SUB), 'open at 800ms').toBe(true);
	});

	it('800ms より前に窓の外へ出ると取り消す(あとで開かない)', async () => {
		const fx = await mountExplorer(SSH_ROOT);
		useClock();
		const t = transferOf(['Files'], itemsOf([]));
		trustedDrag('dragenter', nameOf(fx.SUB), t);
		trustedDrag('dragover', nameOf(fx.SUB), t);
		hover(nameOf(fx.SUB), 0, 500);
		trustedDrag('dragleave', nameOf(fx.SUB), t, document.body);
		vi.advanceTimersByTime(1000);
		expect(windowState.isExpanded(fx.SUB)).toBe(false);
	});

	it('800ms より前に別の行へ移ると取り消す(移った先のファイルの行では何も開かない)', async () => {
		const fx = await mountExplorer(SSH_ROOT);
		useClock();
		const t = transferOf(['Files'], itemsOf([]));
		trustedDrag('dragenter', nameOf(fx.SUB), t);
		trustedDrag('dragover', nameOf(fx.SUB), t);
		hover(nameOf(fx.SUB), 0, 500);
		trustedDrag('dragenter', nameOf(fx.README), t);
		trustedDrag('dragleave', nameOf(fx.SUB), t, nameOf(fx.README));
		hover(nameOf(fx.README), 500, 1500);
		expect(windowState.isExpanded(fx.SUB)).toBe(false);
	});

	it('開いているフォルダの行の上で止まっても閉じない', async () => {
		const fx = await mountExplorer(SSH_ROOT);
		useClock();
		const t = transferOf(['Files'], itemsOf([]));
		trustedDrag('dragenter', nameOf(fx.OPEN), t);
		trustedDrag('dragover', nameOf(fx.OPEN), t);
		hover(nameOf(fx.OPEN), 0, 2000);
		expect(windowState.isExpanded(fx.OPEN)).toBe(true);
	});

	it('手元の root の窓では開かない(今のまま)', async () => {
		const fx = await mountExplorer(LOCAL_ROOT);
		useClock();
		const t = transferOf(['Files'], itemsOf([]));
		trustedDrag('dragenter', nameOf(fx.SUB), t);
		trustedDrag('dragover', nameOf(fx.SUB), t);
		hover(nameOf(fx.SUB), 0, 2000);
		expect(windowState.isExpanded(fx.SUB)).toBe(false);
	});
});
