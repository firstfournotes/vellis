/**
 * 要件127 の受け入れテスト(docs/requirements/req-127.md)— 文書の窓のタイトルバーの Agents のボタン
 * (component プロジェクト・`TitleBar.svelte` を JSDOM に単体マウント。AC-127-1・2・3・5)
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-21)
 * - ボタンは `TitleBar.svelte` が描く(TitleBar の props は増やさない。ページ `+page.svelte` の `<TitleBar …>` は今のまま):
 *   `<button type="button" data-testid="title-bar-agents" aria-label={…} title={…}>` の中に `<Icon name="agents" size={14} />`
 *   - 並び(契約1 の 1): 帯の中の `<button>` は DOM の順に **Agents → Toggle Left Sidebar → Toggle Right Sidebar**(どれもタイトルの文字より後)
 *   - `showSidebarToggles={false}`(Dashboard=契約1 の 3): 帯の中の `<button>` は Agents だけ
 *   - 名前(契約1 の 2): 待ちが 0 なら aria-label=`Show Agents`、n>0 なら `Show Agents (n waiting)`(n はそのままの数。10 以上も数で)。
 *     title(マウスを乗せたときの文字)は `Show Agents` か、aria-label と同じ文字
 *   - ボタンとその子孫は `data-tauri-drag-region` を持たない(契約1 の 6。今のボタンと同じ)
 * - 待ちの印(契約2): 待ちが n>0 のとき、ボタンの**中**に `data-testid="title-bar-agents-badge"` の要素を置き、文字は 1〜9 ならその数、
 *   10 以上は `9+`。0 なら要素そのものが無い。印は `position: absolute`(アイコンの右上に重ねる=ボタンの大きさを変えない)
 * - 待ちの数の出どころ(契約2 の 2): TitleBar がマウントで `$lib/agents/snapshot` の `subscribeAgentsSnapshot` を 1 回呼び
 *   (=`AGENTS_SNAPSHOT_EVENT`。StatusBar の `WaitingCount.svelte` と同じ関数)、届いた snapshot の `waiting_count` を出す。
 *   アンマウントで購読を解く。Tauri の外(購読が reject)でも落ちない
 * - 押したとき(契約3): `invoke('agents_show_window')`(引数なし)を 1 回呼ぶだけ。`toggle_agents_window` やほかの command は呼ばない。
 *   Sidebar の切り替えの prop は呼ばない。invoke の失敗は握りつぶす(未処理の reject にしない)
 * - 見た目(AC-127-5): Agents のボタンに当たる `<style>` の宣言(大きさ・余白・枠・角丸・背景・色・カーソル・輪郭線など)が、
 *   静止・:hover・:active・:focus-visible のそれぞれで、閉じている Sidebar の切り替えのボタン(aria-pressed="false")と同じ。
 *   アイコンの大きさ(svg の width / height)も同じ。待ちの印の色(背景を塗るなら背景、塗らないなら文字の色)は ◆ の色
 *   (`--color-warning-text`=Issue #986 の待ちの色。`src/lib/agents/status-color.ts` の TOKEN_OF_KIND の待ちの種類)だけ
 *
 * ## 判断の記録(test-writer 2026-12-21)
 * 1. 待ちの数は TitleBar 自身が購読する(ページから prop で渡さない)。WaitingCount と同じ `subscribeAgentsSnapshot` を使えば
 *    「StatusBar の待ちの数と同じ値」が構造で保てる。ページの配線(`title-bar.page-wiring.acceptance.test.ts`)を増やさずに済む
 * 2. title(ツールチップ)は契約1 の 2 の書き方が「マウスを乗せると `Show Agents`、読み上げの名前も `Show Agents`(待ちがあれば
 *    `Show Agents (2 waiting)`)」で、括弧が両方に掛かるか読み分けられないので、`Show Agents` と aria-label と同じ文字の両方を通す。
 *    読み上げの名前(aria-label)は数まで固定する
 * 3. 10 以上のときも、読み上げの名前は本当の数(`Show Agents (12 waiting)`)。印だけ `9+` に縮める(色だけ・印だけに頼らない=契約2 の 2)
 * 4. 待ちの印はボタンの中に置く(印の上を押してもボタンが押せる・印にドラッグの属性が要らない=契約1 の 6 と両立)
 * 5. 見た目の比べ方: jsdom は部品の `<style>` を当てないので、`TitleBar.svelte`(と TitleBar が相対パスで import する .svelte)の
 *    `<style>` を読み、規則のセレクタを描いた DOM に `Element.matches` で当てて(状態の疑似クラスは外して状態ごとに)、
 *    当たった宣言を詳細度と順で畳んだものを比べる(`@media` の中・`::before` / `::after` は見ない)。
 *    同じ class(`.title-bar-toggle`)を共有するのが素直だが、別の class で同じ宣言を書いても通る。値は書かれたまま
 *    (`var(--…)` を解かない)比べるので、テーマの節によらない
 * 6. 待ちの印の色は、◆ の色(`--color-warning-text`。`status-color.ts` の TOKEN_OF_KIND で待ちの種類に当てる色)だけを通す。
 *    はじめは StatusBar の待ちの数の枠の色(`--color-warning`)も通していたが、AC-127-5 の「◆ の色」は `--color-warning-text`
 *    に決まるので、reviewer の差し戻し(2026-12-21)に合わせて 1 つに絞った
 *
 * ## 判定しないもの
 * - 押したあと Agents の窓が前に出ること・続けて押しても窓が 1 つのこと(Rust の `agents_show_window` は要件94 のまま=AC-127-6 の実機)
 * - アイコンの字形(`src/lib/layout/title-bar-agents.req127.acceptance.test.ts`=AC-127-4)
 * - 見つけやすさ・読みやすさ(試用での確認項目)
 *
 * ## 実装前に赤になる理由
 * - `title-bar-agents` のボタンが無い(Agents のボタン・印・押したときの動き・見た目の比べの全部が赤)
 * - `subscribeAgentsSnapshot` を呼ばない(購読の件が赤)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const { subscribers, unsubscribe } = vi.hoisted(() => ({
	subscribers: [] as Array<(snapshot: unknown) => void>,
	unsubscribe: vi.fn()
}));

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('$lib/buildInfo', () => ({
	getBuildInfo: vi.fn(async () => ({
		version: '0.0.0',
		buildNumber: '1',
		buildTime: '2026-12-21T00:00:00Z',
		channel: 'dev',
		flags: {}
	}))
}));
vi.mock('$lib/agents/snapshot', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/agents/snapshot')>();
	return {
		...actual,
		subscribeAgentsSnapshot: vi.fn(async (cb: (snapshot: unknown) => void) => {
			subscribers.push(cb);
			return unsubscribe;
		})
	};
});

import TitleBar from './TitleBar.svelte';
import StatusBar from '../StatusBar.svelte';
import { invoke } from '$lib/ipc';
import { subscribeAgentsSnapshot } from '$lib/agents/snapshot';
import { windowState } from '../../stores/window-state.svelte';
import { CJK } from '$lib/cjk.testkit';

const DRAG = 'data-tauri-drag-region';
const TITLE_BAR_PATH = resolve(__dirname, 'TitleBar.svelte');

function mount(props: Record<string, unknown> = {}) {
	const onToggleLeftSidebar = vi.fn();
	const onToggleRightSidebar = vi.fn();
	const utils = render(TitleBar, {
		props: {
			title: 'notes',
			leftSidebarShown: false,
			rightSidebarShown: false,
			onToggleLeftSidebar,
			onToggleRightSidebar,
			...props
		} as never
	});
	return { onToggleLeftSidebar, onToggleRightSidebar, ...utils };
}

function snapshot(waiting: number) {
	return {
		machines: [{ name: 'This Mac', places: [] }],
		waiting_count: waiting,
		usage: { connected: false, five_hour: null, seven_day: null, by_session: {} },
		failure: null,
		stale: false,
		updated_at_ms: null,
		generated_at_ms: 0
	};
}

/** 購読しているすべての関数に、待ちが `waiting` の snapshot を流す(購読が始まるのを待つ)。 */
async function deliver(waiting: number) {
	await waitFor(() => expect(subscribers.length).toBeGreaterThan(0));
	for (const cb of subscribers) cb(snapshot(waiting));
}

const bar = () => screen.getByTestId('title-bar') as HTMLElement;
const titleEl = () => screen.getByTestId('title-bar-title') as HTMLElement;
const agents = () => screen.queryByTestId('title-bar-agents') as HTMLButtonElement | null;
const badge = () => screen.queryByTestId('title-bar-agents-badge') as HTMLElement | null;
const left = () => screen.queryByTestId('title-bar-toggle-left') as HTMLButtonElement | null;
const right = () => screen.queryByTestId('title-bar-toggle-right') as HTMLButtonElement | null;
const buttonsInBar = () => [...bar().querySelectorAll('button')];
const testIdsOf = (els: Element[]) => els.map((el) => el.getAttribute('data-testid'));
const invokeCalls = () => vi.mocked(invoke).mock.calls.map((c) => [...c]);

beforeEach(() => {
	subscribers.length = 0;
	windowState.applyRoot('file:///Users/x/notes', [], false);
});

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
// AC-127-1 — 並び・名前・アイコン・Dashboard・ドラッグの属性
// ---------------------------------------------------------------------------

describe('AC-127-1: タイトルバーの右端の並びは Agents → Toggle Left Sidebar → Toggle Right Sidebar', () => {
	it('帯の中の <button> は DOM の順に title-bar-agents・title-bar-toggle-left・title-bar-toggle-right で、どれもタイトルの文字より後', () => {
		mount();
		expect(testIdsOf(buttonsInBar())).toEqual(['title-bar-agents', 'title-bar-toggle-left', 'title-bar-toggle-right']);
		for (const b of buttonsInBar()) {
			expect(Boolean(titleEl().compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
		}
	});

	it('Agents のボタンは type="button"・aria-label と title は `Show Agents`(待ち 0)・文言は英語', () => {
		mount();
		const b = agents();
		expect(b).toBeTruthy();
		expect(b?.tagName).toBe('BUTTON');
		expect(b?.getAttribute('type')).toBe('button');
		expect(b?.getAttribute('aria-label')).toBe('Show Agents');
		expect(b?.getAttribute('title')).toBe('Show Agents');
		expect(screen.getByRole('button', { name: 'Show Agents' })).toBe(b);
		expect(b?.getAttribute('aria-label') ?? '').not.toMatch(CJK);
		expect(b?.getAttribute('title') ?? '').not.toMatch(CJK);
	});

	it('アイコンは sprite の #i-agents で、大きさは Sidebar の切り替えのボタンと同じ 14px', () => {
		mount();
		const use = agents()?.querySelector('use');
		expect(use?.getAttribute('href')).toBe('#i-agents');
		const svg = agents()?.querySelector('svg');
		const toggleSvg = left()?.querySelector('svg');
		expect(svg?.getAttribute('width')).toBe('14');
		expect(svg?.getAttribute('height')).toBe('14');
		expect(svg?.getAttribute('width')).toBe(toggleSvg?.getAttribute('width'));
		expect(svg?.getAttribute('height')).toBe(toggleSvg?.getAttribute('height'));
	});

	it('待ちがあれば読み上げの名前は `Show Agents (n waiting)`。title は `Show Agents` か名前と同じ', async () => {
		mount();
		await deliver(2);
		await waitFor(() => expect(agents()?.getAttribute('aria-label')).toBe('Show Agents (2 waiting)'));
		expect(screen.getByRole('button', { name: 'Show Agents (2 waiting)' })).toBe(agents());
		expect(['Show Agents', 'Show Agents (2 waiting)']).toContain(agents()?.getAttribute('title'));
		await deliver(12);
		await waitFor(() => expect(agents()?.getAttribute('aria-label')).toBe('Show Agents (12 waiting)'));
		expect(['Show Agents', 'Show Agents (12 waiting)']).toContain(agents()?.getAttribute('title'));
		await deliver(0);
		await waitFor(() => expect(agents()?.getAttribute('aria-label')).toBe('Show Agents'));
		expect(agents()?.getAttribute('title')).toBe('Show Agents');
	});

	it('Dashboard(showSidebarToggles=false)でも Agents のボタンだけが右端に残る', async () => {
		mount({ showSidebarToggles: false });
		expect(testIdsOf(buttonsInBar())).toEqual(['title-bar-agents']);
		expect(left()).toBeNull();
		expect(right()).toBeNull();
		expect(agents()?.querySelector('use')?.getAttribute('href')).toBe('#i-agents');
		// 待ちの印も Dashboard のあいだに出る
		await deliver(3);
		await waitFor(() => expect(badge()?.textContent?.trim()).toBe('3'));
		expect(testIdsOf(buttonsInBar())).toEqual(['title-bar-agents']);
	});

	it('フルスクリーン(fullscreen=true)でも同じ並び', () => {
		mount({ fullscreen: true });
		expect(bar().style.paddingLeft).toBe('0px');
		expect(testIdsOf(buttonsInBar())).toEqual(['title-bar-agents', 'title-bar-toggle-left', 'title-bar-toggle-right']);
	});

	it('Agents のボタンとその子孫(待ちの印を含む)は data-tauri-drag-region を持たず、帯のほかの空いた要素は持つ', async () => {
		mount();
		await deliver(4);
		await waitFor(() => expect(badge()).not.toBeNull());
		const b = agents() as HTMLElement;
		expect(b.hasAttribute(DRAG)).toBe(false);
		for (const el of b.querySelectorAll('*')) {
			expect(el.hasAttribute(DRAG), `<${el.tagName.toLowerCase()}> in the Agents button must not carry ${DRAG}`).toBe(false);
		}
		const isExcluded = (el: Element) => Boolean(el.closest('.title-bar-title') || el.closest('button'));
		for (const el of [...bar().querySelectorAll('*')].filter((el) => !isExcluded(el))) {
			expect(el.hasAttribute(DRAG), `<${el.tagName.toLowerCase()} class="${el.getAttribute('class') ?? ''}"> must carry ${DRAG}`).toBe(true);
		}
	});
});

// ---------------------------------------------------------------------------
// AC-127-2 — 待ちの数の印
// ---------------------------------------------------------------------------

describe('AC-127-2: 待ちの数の印(0 は無し・1〜9 はその数・10 以上は 9+)。数は AGENTS_SNAPSHOT_EVENT の waiting_count', () => {
	it('マウントで subscribeAgentsSnapshot を 1 回呼ぶ。snapshot が来るまでと待ち 0 のときは印が無い', async () => {
		mount();
		await waitFor(() => expect(subscribeAgentsSnapshot).toHaveBeenCalledTimes(1));
		expect(badge()).toBeNull();
		await deliver(0);
		expect(badge()).toBeNull();
		expect(agents()).toBeTruthy();
	});

	it.each([
		[1, '1'],
		[2, '2'],
		[9, '9'],
		[10, '9+'],
		[11, '9+'],
		[123, '9+']
	])('待ちが %i なら印の文字は %s で、印は Agents のボタンの中にある', async (n, text) => {
		mount();
		await deliver(n);
		await waitFor(() => expect(badge()?.textContent?.trim()).toBe(text));
		expect(agents()?.contains(badge())).toBe(true);
	});

	it('snapshot ごとに追い、0 に戻れば印が消える', async () => {
		mount();
		await deliver(1);
		await waitFor(() => expect(badge()?.textContent?.trim()).toBe('1'));
		await deliver(9);
		await waitFor(() => expect(badge()?.textContent?.trim()).toBe('9'));
		await deliver(10);
		await waitFor(() => expect(badge()?.textContent?.trim()).toBe('9+'));
		await deliver(0);
		await waitFor(() => expect(badge()).toBeNull());
		expect(agents()).toBeTruthy();
	});

	it('StatusBar の待ちの数と同じ値を出す(同じ snapshot から StatusBar は `n waiting`・タイトルバーは n)', async () => {
		render(StatusBar);
		mount();
		await waitFor(() => expect(subscribers.length).toBeGreaterThanOrEqual(2));
		await deliver(4);
		await waitFor(() => expect(screen.getByTestId('status-waiting').textContent?.trim()).toBe('4 waiting'));
		await waitFor(() => expect(badge()?.textContent?.trim()).toBe('4'));
		await deliver(0);
		await waitFor(() => expect(screen.queryByTestId('status-waiting')).toBeNull());
		await waitFor(() => expect(badge()).toBeNull());
	});

	it('アンマウントで購読を解く', async () => {
		const { unmount } = mount();
		await deliver(1);
		await waitFor(() => expect(badge()).not.toBeNull());
		unmount();
		await waitFor(() => expect(unsubscribe).toHaveBeenCalledTimes(1));
	});

	it('Tauri の外で購読が reject しても、ボタンは出て印は無い(落ちない)', async () => {
		vi.mocked(subscribeAgentsSnapshot).mockImplementationOnce(async () => {
			throw new Error('outside Tauri');
		});
		mount();
		await waitFor(() => expect(subscribeAgentsSnapshot).toHaveBeenCalledTimes(1));
		await Promise.resolve();
		expect(agents()).toBeTruthy();
		expect(badge()).toBeNull();
		expect(agents()?.getAttribute('aria-label')).toBe('Show Agents');
	});
});

// ---------------------------------------------------------------------------
// AC-127-3 — 押したときの動き
// ---------------------------------------------------------------------------

describe('AC-127-3: 押すと agents_show_window を呼ぶ(toggle_agents_window は呼ばない)', () => {
	it('押すと invoke(\'agents_show_window\') をちょうど 1 回呼び、ほかの command は呼ばない。Sidebar の切り替えは呼ばない', async () => {
		const { onToggleLeftSidebar, onToggleRightSidebar } = mount();
		const before = invokeCalls().length;
		await fireEvent.click(agents() as HTMLElement);
		const calls = invokeCalls().slice(before);
		expect(calls).toEqual([['agents_show_window']]);
		expect(invokeCalls().some(([cmd]) => cmd === 'toggle_agents_window')).toBe(false);
		expect(onToggleLeftSidebar).not.toHaveBeenCalled();
		expect(onToggleRightSidebar).not.toHaveBeenCalled();
	});

	it('続けて押しても毎回 agents_show_window(出して前面に。隠す command に変わらない)', async () => {
		mount();
		const before = invokeCalls().length;
		const b = agents() as HTMLElement;
		await fireEvent.click(b);
		await fireEvent.click(b);
		await fireEvent.click(b);
		expect(invokeCalls().slice(before)).toEqual([['agents_show_window'], ['agents_show_window'], ['agents_show_window']]);
	});

	it('待ちの印の上を押しても agents_show_window を呼ぶ(待ちがあっても動きは同じ)', async () => {
		mount();
		await deliver(5);
		await waitFor(() => expect(badge()).not.toBeNull());
		const before = invokeCalls().length;
		await fireEvent.click(badge() as HTMLElement);
		expect(invokeCalls().slice(before)).toEqual([['agents_show_window']]);
	});

	it('Dashboard(showSidebarToggles=false)でも押せば agents_show_window', async () => {
		mount({ showSidebarToggles: false });
		const before = invokeCalls().length;
		await fireEvent.click(agents() as HTMLElement);
		expect(invokeCalls().slice(before)).toEqual([['agents_show_window']]);
	});

	it('invoke が失敗しても未処理の reject にしない(ボタンは残る)', async () => {
		vi.mocked(invoke).mockImplementationOnce(async () => {
			throw new Error('no window');
		});
		mount();
		await fireEvent.click(agents() as HTMLElement);
		await new Promise((r) => setTimeout(r, 0));
		expect(agents()).toBeTruthy();
	});

	it('マウントしただけでは command を呼ばない', async () => {
		mount();
		await deliver(2);
		await waitFor(() => expect(badge()).not.toBeNull());
		expect(invokeCalls().some(([cmd]) => cmd === 'agents_show_window' || cmd === 'toggle_agents_window')).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// AC-127-5 — 見た目(当たる宣言を状態ごとに比べる)
// ---------------------------------------------------------------------------

type Rule = { selector: string; states: string[]; body: Map<string, string>; specificity: number; order: number };

/** 状態の疑似クラス(外して状態ごとに当てる)。 */
const STATE_PSEUDOS = ['hover', 'active', 'focus-visible', 'focus'] as const;
/** 比べる状態の組。 */
const STATES: ReadonlyArray<string[]> = [[], ['hover'], ['active'], ['focus', 'focus-visible'], ['hover', 'active']];
/** 比べる性質(名前の先頭で選ぶ)。 */
const COMPARED = [
	'width',
	'height',
	'min-width',
	'min-height',
	'max-width',
	'max-height',
	'padding',
	'margin',
	'border',
	'outline',
	'background',
	'color',
	'opacity',
	'display',
	'align-items',
	'justify-content',
	'cursor',
	'box-shadow',
	'transform',
	'transition',
	'font',
	'line-height',
	'flex',
	'position',
	'filter'
];
const isCompared = (prop: string) => COMPARED.some((p) => prop === p || prop.startsWith(`${p}-`));

function stripCssComments(css: string): string {
	return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

function styleBlocksOf(src: string): string[] {
	return [...src.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]);
}

/** 括弧の外のコンマ・セミコロンで分ける。 */
function splitTop(text: string, sep: string): string[] {
	const out: string[] = [];
	let depth = 0;
	let cur = '';
	for (const c of text) {
		if (c === '(') depth++;
		else if (c === ')') depth = Math.max(0, depth - 1);
		if (c === sep && depth === 0) {
			out.push(cur);
			cur = '';
		} else cur += c;
	}
	out.push(cur);
	return out.map((s) => s.trim()).filter(Boolean);
}

function parseBody(body: string): Map<string, string> {
	const map = new Map<string, string>();
	for (const decl of splitTop(body, ';')) {
		const at = decl.indexOf(':');
		if (at < 0) continue;
		map.set(decl.slice(0, at).trim().toLowerCase(), decl.slice(at + 1).replace(/\s+/g, ' ').replace(/\s*!important\s*$/, '').trim());
	}
	return map;
}

function specificityOf(selector: string): number {
	const ids = (selector.match(/#[\w-]+/g) ?? []).length;
	const classes = (selector.match(/\.[\w-]+|\[[^\]]*\]|:(?!:)[\w-]+/g) ?? []).length;
	const types = (selector.replace(/\[[^\]]*\]/g, '').match(/(?:^|[\s>+~])[a-zA-Z][\w-]*/g) ?? []).length;
	return ids * 10000 + classes * 100 + types;
}

/** トップレベルの規則(`@…` の塊は読まない)。`::before` / `::after` の規則は外す。 */
function parseRules(css: string, startOrder: number): Rule[] {
	const src = stripCssComments(css);
	const rules: Rule[] = [];
	let i = 0;
	let order = startOrder;
	while (i < src.length) {
		const open = src.indexOf('{', i);
		if (open < 0) break;
		const prelude = src.slice(i, open).trim();
		let depth = 1;
		let j = open + 1;
		while (j < src.length && depth > 0) {
			if (src[j] === '{') depth++;
			else if (src[j] === '}') depth--;
			j++;
		}
		const body = src.slice(open + 1, j - 1);
		i = j;
		if (prelude.startsWith('@')) continue;
		for (const raw of splitTop(prelude, ',')) {
			const sel = raw.replace(/:global\(([^)]*)\)/g, '$1').trim();
			if (/::?(before|after)\b/.test(sel)) continue;
			const states: string[] = [];
			let base = sel;
			for (const p of STATE_PSEUDOS) {
				const re = new RegExp(`:${p}(?![\\w-])`, 'g');
				if (re.test(base)) {
					states.push(p);
					base = base.replace(re, '');
				}
			}
			rules.push({ selector: base.trim() || '*', states, body: parseBody(body), specificity: specificityOf(sel), order: order++ });
		}
	}
	return rules;
}

/** TitleBar.svelte と、そこから相対パスで import される .svelte の `<style>` の規則。 */
function componentRules(): Rule[] {
	const files = [TITLE_BAR_PATH];
	const seen = new Set<string>();
	const rules: Rule[] = [];
	while (files.length > 0) {
		const file = files.shift() as string;
		if (seen.has(file)) continue;
		seen.add(file);
		const src = readFileSync(file, 'utf-8');
		for (const m of src.matchAll(/import\s+[\w$]+\s+from\s+['"](\.{1,2}\/[^'"]+\.svelte)['"]/g)) {
			files.push(resolve(dirname(file), m[1]));
		}
		for (const block of styleBlocksOf(src)) rules.push(...parseRules(block, rules.length));
	}
	return rules;
}

function safeMatches(el: Element, selector: string): boolean {
	try {
		return el.matches(selector);
	} catch {
		return false;
	}
}

/** 状態 `state` のときに要素に当たる宣言(比べる性質だけ)。inline の style も最後に重ねる。 */
function declarationsFor(el: Element, rules: Rule[], state: string[]): Record<string, string> {
	const applied = rules
		.filter((r) => r.states.every((s) => state.includes(s)) && safeMatches(el, r.selector))
		.sort((a, b) => a.specificity - b.specificity || a.order - b.order);
	const out: Record<string, string> = {};
	for (const r of applied) for (const [k, v] of r.body) if (isCompared(k)) out[k] = v;
	for (const [k, v] of parseBody(el.getAttribute('style') ?? '')) if (isCompared(k)) out[k] = v;
	return out;
}

describe('AC-127-5: Agents のボタンの見た目は Sidebar の切り替えのボタンと同じ・待ちの印の色は ◆ の色', () => {
	it('比べの道具が働く: 閉じている Toggle Left の静止の宣言に width・height・color・background があり、:hover で色が変わる', () => {
		mount({ leftSidebarShown: false, rightSidebarShown: false });
		const rules = componentRules();
		const l = left() as HTMLElement;
		const still = declarationsFor(l, rules, []);
		expect(Object.keys(still)).toEqual(expect.arrayContaining(['width', 'height', 'color']));
		expect(Object.keys(still).some((k) => k.startsWith('background'))).toBe(true);
		const hover = declarationsFor(l, rules, ['hover']);
		expect(hover).not.toEqual(still);
		// 開いている側(aria-pressed=true)は色が違う=見分けられる
		expect(declarationsFor(l, rules, []).color).not.toBe(
			(() => {
				l.setAttribute('aria-pressed', 'true');
				const pressed = declarationsFor(l, rules, []).color;
				l.setAttribute('aria-pressed', 'false');
				return pressed;
			})()
		);
	});

	for (const state of STATES) {
		const name = state.length === 0 ? '静止' : state.map((s) => `:${s}`).join('');
		it(`${name}: Agents のボタンに当たる宣言が、閉じている Toggle Left / Toggle Right(aria-pressed="false")と同じ`, () => {
			mount({ leftSidebarShown: false, rightSidebarShown: false });
			const rules = componentRules();
			const a = agents();
			expect(a, 'Agents のボタンがあること').toBeTruthy();
			const mine = declarationsFor(a as HTMLElement, rules, state);
			expect(mine).toEqual(declarationsFor(left() as HTMLElement, rules, state));
			expect(mine).toEqual(declarationsFor(right() as HTMLElement, rules, state));
		});
	}

	it('待ちがあっても(印が出ても)ボタンの宣言は変わらない', async () => {
		mount({ leftSidebarShown: false, rightSidebarShown: false });
		await deliver(7);
		await waitFor(() => expect(badge()).not.toBeNull());
		const rules = componentRules();
		for (const state of STATES) {
			expect(declarationsFor(agents() as HTMLElement, rules, state)).toEqual(declarationsFor(left() as HTMLElement, rules, state));
		}
	});

	it('待ちの印は position: absolute(アイコンの右上に重ねる=ボタンの大きさを変えない)', async () => {
		mount();
		await deliver(3);
		await waitFor(() => expect(badge()).not.toBeNull());
		const decl = declarationsFor(badge() as HTMLElement, componentRules(), []);
		expect(decl.position).toBe('absolute');
	});

	it('待ちの印の色は ◆ の色(背景を塗るなら背景、塗らないなら文字の色が var(--color-warning-text))', async () => {
		mount();
		await deliver(3);
		await waitFor(() => expect(badge()).not.toBeNull());
		const decl = declarationsFor(badge() as HTMLElement, componentRules(), []);
		const bg = (decl['background-color'] ?? decl.background ?? '').trim();
		const painted = bg !== '' && !/^(transparent|none|initial|inherit|unset)$/.test(bg);
		const paint = painted ? bg : (decl.color ?? '').trim();
		expect(paint, `badge paint (background: "${bg}", color: "${decl.color ?? ''}")`).toMatch(
			/^var\(\s*--color-warning-text\s*(,[^)]*)?\)$/
		);
	});
});
