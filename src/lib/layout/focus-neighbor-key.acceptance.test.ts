/**
 * Issue #911 の受け入れテスト(要件92 契約21 段 3: Window ▸ Focus Group Left / Right / Above / Below=Option + Command + 矢印)
 * (unit プロジェクト・JSDOM)
 *
 * 不具合: 開発版 dev-req-92-stage3 #1 で Option + Command + 矢印を押しても隣のグループへフォーカスが移らない(由谷の確認・2026-12-03)。
 * スパイク(scratchpad/spike-911.md)ではアプリの中では再現せず、推奨の直し方 A で進める(オーケストレーターの決定):
 * **webview の keydown(capture の段)でも受けて `workspace.focusNeighbor(dir)` を呼び、`preventDefault` する。メニューの項目と
 * accelerator は残す**(JS で preventDefault したキーはメニューに回らないので二重には動かない=スパイク §4 の実測)。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-03)
 * - `$lib/layout/tab-menu` に 2 つを足す:
 *   - `focusNeighborKeyDirection(event): NeighborDirection | null`(純関数)— `event` は `Pick<KeyboardEvent, 'key' | 'metaKey' | 'altKey' |
 *     'ctrlKey' | 'shiftKey' | 'isComposing'>`。`metaKey && altKey && !ctrlKey && !shiftKey && !isComposing` のときだけ
 *     ArrowLeft → 'left'・ArrowRight → 'right'・ArrowUp → 'above'・ArrowDown → 'below'。ほかは null
 *   - `installFocusNeighborKey(deps, target = window): () => void` — `deps = { focusNeighbor: (dir) => unknown; blocked: () => boolean }`。
 *     `target` に **capture の段**で `keydown` の listener を付け、`!blocked()` かつ向きが決まったら `event.preventDefault()` して
 *     `focusNeighbor(dir)` を 1 回呼ぶ。戻り値は listener を外す関数
 * - `+page.svelte`: Control + Tab(契約7 の 4)と同じく `onMount` の中で `installFocusNeighborKey({ focusNeighbor: (dir) =>
 *   void workspace.focusNeighbor(dir), blocked: () => rootPicker.open })` を呼び、戻り値を cleanup に返す。
 *   `MENU_FOCUS_GROUP_DIRECTION_EVENT` の `listen(` は残す(メニューのクリック用)。`menu.rs` の 4 つの accelerator も残す
 * - `TerminalView.svelte`: `attachCustomKeyEventHandler` は Option + Command + 矢印の keydown に **false** を返す(xterm.js に渡さない=
 *   pty へ `terminal_write` しない)。window の capture の listener は xterm より先に走るので、ターミナルにフォーカスがあっても効く
 *   (TerminalView.issue911.wiring.test.ts)
 *
 * ## 判断の記録(test-writer 2026-12-03・推奨で進めた)
 * - 置き場は新しいモジュールでなく既存の `$lib/layout/tab-menu`(`MENU_FOCUS_GROUP_DIRECTION_EVENT` と同じ所)。実装前でも
 *   `pnpm check` を 0 に保つため、テストは名前空間 import を cast して未実装を赤で検出する(`workspace.isRemoved` と同じやり方)。
 *   代案=新規 `$lib/layout/focus-neighbor-key.ts`(静的 import が check を赤にする。implementer が分けたければ tab-menu から再 export する)
 * - 純関数と「付ける関数」を lib に置く(Control + Tab は +page にインラインだが、振る舞いを機械判定するため)。+page は呼ぶだけ
 * - 「1 回だけ」は 1 回の keydown につき focusNeighbor が 1 回(メニューとの二重は WKWebView の振る舞いで、JSDOM では見られない。
 *   preventDefault されることで代える)
 * - 修飾の判定は `metaKey && altKey` に `!ctrlKey && !shiftKey` を足す(Shift + Option + Command + 矢印は別の操作に残す)。
 *   `event.type` は見ない(keydown にしか付けない)
 * - `blocked()` は Dashboard(`rootPicker.open`)だけ(オーケストレーターの指示)。Go to Path などの一時 UI は縛らない
 *
 * ## 実装前の見立て(赤の理由)
 * - `tab-menu` に 2 つの export が無い → 純関数・listener の全件が赤。+page の走査も赤(`installFocusNeighborKey(` が無い)。
 *   menu.rs の accelerator と MENU_FOCUS_GROUP_DIRECTION_EVENT の `listen(` の守りは今も緑
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as tabMenu from '$lib/layout/tab-menu';
import type { NeighborDirection } from '$lib/layout/group-tree';

type KeyInit = Pick<KeyboardEvent, 'key' | 'metaKey' | 'altKey' | 'ctrlKey' | 'shiftKey' | 'isComposing'>;
type Deps = { focusNeighbor: (dir: NeighborDirection) => unknown; blocked: () => boolean };
const mod = tabMenu as unknown as {
	focusNeighborKeyDirection?: (event: KeyInit) => NeighborDirection | null;
	installFocusNeighborKey?: (deps: Deps, target?: Window | Document) => () => void;
};

const SRC = resolve(__dirname, '../..');
const read = (rel: string) => readFileSync(resolve(SRC, rel), 'utf-8');
const withoutComments = (src: string) =>
	src
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/(^|[^:'"`])\/\/[^\n]*/gm, '$1');

function key(init: Partial<KeyInit> & { key: string }): KeyInit {
	return { metaKey: false, altKey: false, ctrlKey: false, shiftKey: false, isComposing: false, ...init };
}
const optCmd = (k: string, extra: Partial<KeyInit> = {}) => key({ key: k, metaKey: true, altKey: true, ...extra });

function direction(init: KeyInit): NeighborDirection | null {
	expect(mod.focusNeighborKeyDirection, 'tab-menu exports focusNeighborKeyDirection').toBeTypeOf('function');
	return mod.focusNeighborKeyDirection!(init);
}

const ARROWS: Array<[string, NeighborDirection]> = [
	['ArrowLeft', 'left'],
	['ArrowRight', 'right'],
	['ArrowUp', 'above'],
	['ArrowDown', 'below'],
];

describe('Issue #911・契約21 段 3: focusNeighborKeyDirection(純関数)', () => {
	it('Option + Command + ←→↑↓ → left / right / above / below', () => {
		for (const [k, dir] of ARROWS) expect(direction(optCmd(k)), k).toBe(dir);
	});

	it('修飾が違えば null(Command だけ・Option だけ・Shift が加わる・Control が加わる・修飾なし)', () => {
		for (const [k] of ARROWS) {
			expect(direction(key({ key: k, metaKey: true })), `Command + ${k}`).toBeNull();
			expect(direction(key({ key: k, altKey: true })), `Option + ${k}`).toBeNull();
			expect(direction(optCmd(k, { shiftKey: true })), `Shift + Option + Command + ${k}`).toBeNull();
			expect(direction(optCmd(k, { ctrlKey: true })), `Control + Option + Command + ${k}`).toBeNull();
			expect(direction(key({ key: k })), k).toBeNull();
		}
	});

	it('isComposing が真なら null。矢印でないキー(a・Tab・Enter)は Option + Command でも null', () => {
		expect(direction(optCmd('ArrowLeft', { isComposing: true }))).toBeNull();
		for (const k of ['a', 'Tab', 'Enter', 'Left', '[']) expect(direction(optCmd(k)), k).toBeNull();
	});
});

describe('Issue #911: installFocusNeighborKey(window の keydown・capture の段)', () => {
	const cleanups: Array<() => void> = [];
	const install = (deps: Deps, target?: Window | Document) => {
		expect(mod.installFocusNeighborKey, 'tab-menu exports installFocusNeighborKey').toBeTypeOf('function');
		const off = target === undefined ? mod.installFocusNeighborKey!(deps) : mod.installFocusNeighborKey!(deps, target);
		cleanups.push(off);
		return off;
	};
	const press = (k: string, init: Partial<KeyboardEventInit> = {}, target: EventTarget = document.body) => {
		const event = new KeyboardEvent('keydown', { key: k, metaKey: true, altKey: true, bubbles: true, cancelable: true, ...init });
		target.dispatchEvent(event);
		return event;
	};

	afterEach(() => {
		while (cleanups.length) cleanups.pop()?.();
	});

	it('Option + Command + 矢印の keydown で focusNeighbor(dir) が 1 回だけ呼ばれ、preventDefault される(4 方向)', () => {
		const focusNeighbor = vi.fn();
		install({ focusNeighbor, blocked: () => false }, window);
		for (const [k, dir] of ARROWS) {
			focusNeighbor.mockClear();
			const event = press(k);
			expect(focusNeighbor, k).toHaveBeenCalledTimes(1);
			expect(focusNeighbor).toHaveBeenCalledWith(dir);
			expect(event.defaultPrevented, `${k} is preventDefault-ed (the menu key does not fire twice)`).toBe(true);
		}
	});

	it('listener は capture の段: 的の要素の bubble で stopPropagation されても届き、的の listener より先に走る', () => {
		const order: string[] = [];
		const focusNeighbor = vi.fn(() => order.push('focusNeighbor'));
		install({ focusNeighbor, blocked: () => false }, window);
		const host = document.createElement('div');
		document.body.appendChild(host);
		const atTarget = (e: Event) => {
			order.push('target');
			e.stopPropagation();
		};
		host.addEventListener('keydown', atTarget);
		try {
			press('ArrowRight', {}, host);
			expect(focusNeighbor).toHaveBeenCalledTimes(1);
			expect(order, 'the capture listener on window runs before the target').toEqual(['focusNeighbor', 'target']);
		} finally {
			host.removeEventListener('keydown', atTarget);
			host.remove();
		}
	});

	it('target を省くと window に付く', () => {
		const focusNeighbor = vi.fn();
		install({ focusNeighbor, blocked: () => false });
		press('ArrowUp');
		expect(focusNeighbor).toHaveBeenCalledWith('above');
	});

	it('何もしない: 修飾が違う(Command だけ・Option だけ・Shift・Control)・isComposing・矢印でない → 呼ばれず preventDefault もしない', () => {
		const focusNeighbor = vi.fn();
		install({ focusNeighbor, blocked: () => false }, window);
		const cases: Array<[string, KeyboardEventInit]> = [
			['Command only', { key: 'ArrowLeft', metaKey: true, altKey: false }],
			['Option only', { key: 'ArrowLeft', metaKey: false, altKey: true }],
			['Shift added', { key: 'ArrowLeft', shiftKey: true }],
			['Control added', { key: 'ArrowLeft', ctrlKey: true }],
			['composing', { key: 'ArrowLeft', isComposing: true }],
			['not an arrow', { key: 'a' }],
		];
		for (const [label, init] of cases) {
			const event = press(init.key!, init);
			expect(focusNeighbor, label).not.toHaveBeenCalled();
			expect(event.defaultPrevented, `${label}: not preventDefault-ed`).toBe(false);
		}
	});

	it('何もしない: blocked()(Dashboard が開いている)が真 → 呼ばれず preventDefault もしない。偽に戻れば効く', () => {
		const focusNeighbor = vi.fn();
		let open = true;
		install({ focusNeighbor, blocked: () => open }, window);
		const blocked = press('ArrowDown');
		expect(focusNeighbor).not.toHaveBeenCalled();
		expect(blocked.defaultPrevented).toBe(false);
		open = false;
		const event = press('ArrowDown');
		expect(focusNeighbor).toHaveBeenCalledWith('below');
		expect(event.defaultPrevented).toBe(true);
	});

	it('keyup には反応しない', () => {
		const focusNeighbor = vi.fn();
		install({ focusNeighbor, blocked: () => false }, window);
		document.body.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowLeft', metaKey: true, altKey: true, bubbles: true, cancelable: true }));
		expect(focusNeighbor).not.toHaveBeenCalled();
	});

	it('戻り値で listener が外れる', () => {
		const focusNeighbor = vi.fn();
		const off = install({ focusNeighbor, blocked: () => false }, window);
		off();
		const event = press('ArrowLeft');
		expect(focusNeighbor).not.toHaveBeenCalled();
		expect(event.defaultPrevented).toBe(false);
	});
});

describe('Issue #911: +page.svelte の配線(ソース走査・Control + Tab と同じ流儀)', () => {
	const page = () => withoutComments(read('routes/+page.svelte'));

	/** `name(` の呼び出しの引数の中身(括弧の釣り合いで切る)。 */
	function callText(src: string, name: string): string | null {
		const at = src.indexOf(`${name}(`);
		if (at < 0) return null;
		let depth = 0;
		for (let i = at + name.length; i < src.length; i++) {
			if (src[i] === '(') depth++;
			else if (src[i] === ')' && --depth === 0) return src.slice(at, i + 1);
		}
		return null;
	}

	it('onMount の中で installFocusNeighborKey({ focusNeighbor: … workspace.focusNeighbor …, blocked: () => rootPicker.open }) を呼ぶ', () => {
		const src = page();
		expect(src, 'imports installFocusNeighborKey from $lib/layout/tab-menu').toMatch(/import\s*\{[^}]*\binstallFocusNeighborKey\b[^}]*\}\s*from\s*'\$lib\/layout\/tab-menu'/);
		const call = callText(src, 'installFocusNeighborKey');
		expect(call, '+page.svelte calls installFocusNeighborKey(').not.toBeNull();
		expect(call).toContain('workspace.focusNeighbor');
		expect(call).toContain('rootPicker.open');
		const at = src.indexOf('installFocusNeighborKey(');
		const mountAt = src.lastIndexOf('onMount(', at);
		expect(mountAt, 'the install sits inside an onMount (like Control + Tab)').toBeGreaterThanOrEqual(0);
		expect(at - mountAt, 'close to the onMount(').toBeLessThan(600);
		// listener の寿命: 戻り値を cleanup に返す(`return installFocusNeighborKey(` か `const off = …; return () => off()` の形)。
		const mountBody = src.slice(mountAt, src.indexOf('});', at) + 3);
		expect(mountBody, 'the remover is returned from onMount').toMatch(/return\s+(installFocusNeighborKey\(|\(\)\s*=>\s*\w+\(\)|\w+;)/);
	});

	it('守り: メニューの経路(MENU_FOCUS_GROUP_DIRECTION_EVENT の listen → workspace.focusNeighbor)は残す', () => {
		const src = page();
		const at = src.search(/listen(<[^>]*>)?\(\s*MENU_FOCUS_GROUP_DIRECTION_EVENT/);
		expect(at).toBeGreaterThanOrEqual(0);
		expect(src.slice(at, at + 300)).toContain('workspace.focusNeighbor(');
	});

	it('守り: menu.rs の Focus Group Left / Right / Above / Below の accelerator(CmdOrCtrl+Alt+矢印)は残す', () => {
		const rs = readFileSync(resolve(SRC, '../src-tauri/src/menu.rs'), 'utf-8');
		for (const arrow of ['Left', 'Right', 'Up', 'Down']) expect(rs, arrow).toContain(`"CmdOrCtrl+Alt+${arrow}"`);
		expect(rs).toContain('"menu_focus_group_direction"');
	});

	it('Control + Tab(契約7 の 4)の listener は capture の段のまま(同じ流儀の手本)', () => {
		const src = page();
		// 要件130 で改めた(2026-12-22・期待を変えない整理。根拠= req-130.md 契約3 の 3): キーの照合が $lib/shortcuts の表に移るので、字面
		// `event.key !== 'Tab'` ではなく、処理が呼ぶもの(前のタブ・次のタブを続けて呼ぶ所)から探す。
		const at = src.search(/void workspace\.previousTab\(\);\s*else void workspace\.nextTab\(\);/);
		expect(at).toBeGreaterThanOrEqual(0);
		expect(src.slice(at, at + 500)).toMatch(/addEventListener\(\s*'keydown'\s*,\s*\w+\s*,\s*true\s*\)/);
	});
});
