/**
 * 要件92 第1段の受け入れテスト(docs/requirements/req-92.md)— AC-92-3: 配置・幅・畳みの保存値の読み書き
 * (契約4 の 5・契約6 の 4・要件9 / 64 への波及=保存キーの移し替え。unit プロジェクト・jsdom の localStorage)
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-11-30・設計記録 §3.1 / §3.3)
 * ```ts
 * // src/lib/layout/persist.ts
 * export const SIDE_LAYOUT_STORAGE_KEY = 'vellis.side-layout';   // アプリ全体で 1 つ(localStorage)
 * export function serializeSideLayout(layout: SideLayout): string;                 // JSON
 * export function parseSideLayout(raw: string | null, registry: PanelDefinition[]): SideLayout;
 *   // JSON.parse できない・null → 既定。できたら normalizeSideLayout(value, registry)
 * export function loadSideLayout(registry: PanelDefinition[]): SideLayout;
 *   // localStorage の SIDE_LAYOUT_STORAGE_KEY を parseSideLayout。無いときは既定に、今までの保存値を移し替えて返す:
 *   //   vellis.explorer-width(要件9)→ 左の幅(有限数なら max(200, n))
 *   //   vellis.recent-files-expanded === 'false'(要件64)→ folded に recent-files
 *   //   vellis.recent-files-height(要件64)→ heights['recent-files'](正の有限数なら)
 *   // SIDE_LAYOUT_STORAGE_KEY があるときは今までの保存値を見ない。localStorage が使えなくても落とさない(既定)
 * export function saveSideLayout(layout: SideLayout): void;   // serializeSideLayout を書く。失敗は黙って諦める
 * export function watchSideLayout(registry: PanelDefinition[], onChange: (layout: SideLayout) => void): () => void;
 *   // window の 'storage' イベントで key === SIDE_LAYOUT_STORAGE_KEY のときだけ onChange(parseSideLayout(newValue, registry))。
 *   // 他の key は無視。返り値で購読を解く(他の窓の変更に全部の窓が追う=契約4 の 5)
 * ```
 *
 * ## 判断の記録(test-writer 2026-11-30)
 * - 今までの保存値(`vellis.explorer-width` ほか)は消さない・書き換えない(古い版へ戻しても壊れない)。読むのは
 *   `vellis.side-layout` が無い初回だけ(要件9 / 64 の「移し替え」)。読み終えた値を保存するかは implementer 裁量
 * - `storage` イベントの newValue が null(消された)なら既定で追う
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { panelRegistry } from './panel-registry';
import {
	DEFAULT_SIDE_WIDTH,
	MIN_SIDE_WIDTH,
	defaultSideLayout,
	movePanel,
	setPanelFolded,
	setSideCollapsed,
	setSideWidth,
	type SideLayout,
} from './side-layout';
import { SIDE_LAYOUT_STORAGE_KEY, loadSideLayout, parseSideLayout, saveSideLayout, serializeSideLayout, watchSideLayout } from './persist';
import { PANE_WIDTH_STORAGE_KEY } from '$lib/pane-resize';
import { SECTION_EXPANDED_STORAGE_KEY, SECTION_HEIGHT_STORAGE_KEY } from '$lib/recent-files-section';

// 要件95 段階1(2026-12-05): 登録簿に tmux(右・既定で表示)が増えたが、このテストは要件92 の 4 行の配置の振る舞いを固定しているので除いて導く。tmux の既定の配置は panel-registry.req95.acceptance.test.ts が見る。
// 要件102 ステージ1(2026-12-10 由谷承認 1): 登録簿に agents(右・既定で表示・tmux の前)が増えたので、tmux と同じく除いて導く。agents の既定の配置は panel-registry.req102.acceptance.test.ts が見る。
const REGISTRY = panelRegistry(() => true).filter((r) => r.id !== 'sessions'); // 要件111(B・期待は同じ): 要件92 の行だけを見る。前= tmux・agents を除く
const REGISTRY_RELEASE = panelRegistry(() => false).filter((r) => r.id !== 'sessions'); // 要件111(B・期待は同じ): 要件92 の行だけを見る。前= tmux・agents を除く

function clone<T>(v: T): T {
	return JSON.parse(JSON.stringify(v)) as T;
}

/** 操作した配置(保存値の往復の材料)。 */
function customized(): SideLayout {
	let l = defaultSideLayout(REGISTRY);
	l = movePanel(l, 'recent-files', 'right');
	l = setPanelFolded(l, 'explorer', true);
	l = setSideWidth(l, 'left', 333);
	l = setSideWidth(l, 'right', 420);
	l = setSideCollapsed(l, 'left', true);
	return { ...l, heights: { explorer: 240, 'recent-files': 180 } };
}

beforeEach(() => {
	localStorage.clear();
});

afterEach(() => {
	localStorage.clear();
	vi.restoreAllMocks();
});

describe('AC-92-3: 保存キー(契約4 の 5=localStorage・アプリ全体で 1 つ)', () => {
	test('キーは vellis.side-layout(今の vellis.explorer-width と同じ流儀の綴り)', () => {
		expect(SIDE_LAYOUT_STORAGE_KEY).toBe('vellis.side-layout');
		expect(SIDE_LAYOUT_STORAGE_KEY).not.toBe(PANE_WIDTH_STORAGE_KEY);
	});
});

describe('AC-92-3: serialize ⇄ parse の往復', () => {
	test('既定の配置は往復で一致する', () => {
		const layout = defaultSideLayout(REGISTRY);
		expect(parseSideLayout(serializeSideLayout(layout), REGISTRY)).toEqual(layout);
	});

	test('操作した配置(移す・畳む・幅・畳み・高さ)も往復で一致する', () => {
		const layout = customized();
		const text = serializeSideLayout(layout);
		expect(typeof text).toBe('string');
		expect(() => JSON.parse(text)).not.toThrow();
		expect(parseSideLayout(text, REGISTRY)).toEqual(layout);
	});

	test('serialize は JSON(別の窓・別の版が JSON.parse だけで読める)。version を含む', () => {
		const parsed = JSON.parse(serializeSideLayout(customized())) as { version: number };
		expect(parsed.version).toBe(1);
	});
});

describe('AC-92-3: parse — 壊れた JSON・型違い・範囲外の幅は既定か端の値に丸める', () => {
	test('null・空文字・壊れた JSON → 既定', () => {
		for (const raw of [null, '', '   ', '{', 'not json', '[1,2', '{"version":1,"sides":']) {
			expect(parseSideLayout(raw, REGISTRY), JSON.stringify(raw)).toEqual(defaultSideLayout(REGISTRY));
		}
	});

	test('JSON だが形が違う(数・文字列・配列・version 違い)→ 既定', () => {
		for (const raw of ['1', '"x"', '[]', '{}', '{"version":2}', '{"version":1}', 'null', 'true']) {
			expect(parseSideLayout(raw, REGISTRY), raw).toEqual(defaultSideLayout(REGISTRY));
		}
	});

	test('型違いの欄は既定へ: collapsed が文字列・width が文字列', () => {
		const l = clone(defaultSideLayout(REGISTRY)) as unknown as { sides: { left: { collapsed: unknown; width: unknown } } };
		l.sides.left.collapsed = 'true';
		l.sides.left.width = '300px';
		const parsed = parseSideLayout(JSON.stringify(l), REGISTRY);
		expect(parsed.sides.left.collapsed).toBe(false);
		expect(parsed.sides.left.width).toBe(DEFAULT_SIDE_WIDTH);
	});

	test('範囲外の幅: 200 px 未満は 200 に・負は既定(250)・200 以上はそのまま(40 % は窓を知る表示側で丸める)', () => {
		for (const [raw, expected] of [
			[50, MIN_SIDE_WIDTH],
			[199, MIN_SIDE_WIDTH],
			[-1, DEFAULT_SIDE_WIDTH],
			[200, 200],
			[2000, 2000],
		] as const) {
			const l = clone(defaultSideLayout(REGISTRY));
			l.sides.right.width = raw;
			expect(parseSideLayout(JSON.stringify(l), REGISTRY).sides.right.width, String(raw)).toBe(expected);
		}
	});

	test('知らない識別子は捨て、足りないものは既定の置き場の末尾に補う(配布版で保存 → 開発用で読む)', () => {
		const text = serializeSideLayout(defaultSideLayout(REGISTRY_RELEASE));
		const parsed = parseSideLayout(text, REGISTRY);
		expect(parsed.sides.right.panels).toEqual(['marks']);
		expect(parsed.hidden).toContain('marks');
		const back = parseSideLayout(serializeSideLayout(parsed), REGISTRY_RELEASE);
		expect(back.sides.right.panels).toEqual([]);
	});
});

describe('AC-92-3: save / load — localStorage に 1 つ・再起動と別の窓で同じ値', () => {
	test('save の後の load は同じ値(往復)。書き先は SIDE_LAYOUT_STORAGE_KEY の 1 件', () => {
		const layout = customized();
		saveSideLayout(layout);
		expect(localStorage.getItem(SIDE_LAYOUT_STORAGE_KEY)).toBe(serializeSideLayout(layout));
		expect(localStorage.length).toBe(1);
		expect(loadSideLayout(REGISTRY)).toEqual(layout);
	});

	test('未保存なら既定(初回=左は開いて 250・右は畳む)', () => {
		const l = loadSideLayout(REGISTRY);
		expect(l).toEqual(defaultSideLayout(REGISTRY));
		expect(l.sides.left.collapsed).toBe(false);
		expect(l.sides.left.width).toBe(250);
		expect(l.sides.right.collapsed).toBe(true);
	});

	test('壊れた保存値なら既定(黙って)', () => {
		localStorage.setItem(SIDE_LAYOUT_STORAGE_KEY, '{broken');
		expect(loadSideLayout(REGISTRY)).toEqual(defaultSideLayout(REGISTRY));
	});

	test('save は今までの保存値(explorer-width・recent-files-*)に触れない', () => {
		localStorage.setItem(PANE_WIDTH_STORAGE_KEY, '400');
		localStorage.setItem(SECTION_EXPANDED_STORAGE_KEY, 'false');
		localStorage.setItem(SECTION_HEIGHT_STORAGE_KEY, '300');
		saveSideLayout(customized());
		expect(localStorage.getItem(PANE_WIDTH_STORAGE_KEY)).toBe('400');
		expect(localStorage.getItem(SECTION_EXPANDED_STORAGE_KEY)).toBe('false');
		expect(localStorage.getItem(SECTION_HEIGHT_STORAGE_KEY)).toBe('300');
	});

	test('localStorage が例外を投げても落ちない(load は既定・save は黙る)', () => {
		vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
			throw new Error('denied');
		});
		vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new Error('denied');
		});
		expect(loadSideLayout(REGISTRY)).toEqual(defaultSideLayout(REGISTRY));
		expect(() => saveSideLayout(customized())).not.toThrow();
	});
});

describe('AC-92-3: 今までの保存値の移し替え(要件9 の幅・要件64 の開閉と高さ)— vellis.side-layout が無い初回だけ', () => {
	test('vellis.explorer-width=400 → 左の幅 400(右は既定 250)', () => {
		localStorage.setItem(PANE_WIDTH_STORAGE_KEY, '400');
		const l = loadSideLayout(REGISTRY);
		expect(l.sides.left.width).toBe(400);
		expect(l.sides.right.width).toBe(DEFAULT_SIDE_WIDTH);
		expect({ ...l, sides: { ...l.sides, left: { ...l.sides.left, width: DEFAULT_SIDE_WIDTH } } }).toEqual(defaultSideLayout(REGISTRY));
	});

	test('explorer-width が 200 未満 → 200・解釈できない → 既定 250', () => {
		localStorage.setItem(PANE_WIDTH_STORAGE_KEY, '120');
		expect(loadSideLayout(REGISTRY).sides.left.width).toBe(MIN_SIDE_WIDTH);
		localStorage.setItem(PANE_WIDTH_STORAGE_KEY, 'abc');
		expect(loadSideLayout(REGISTRY).sides.left.width).toBe(DEFAULT_SIDE_WIDTH);
		localStorage.setItem(PANE_WIDTH_STORAGE_KEY, '');
		expect(loadSideLayout(REGISTRY).sides.left.width).toBe(DEFAULT_SIDE_WIDTH);
	});

	test("vellis.recent-files-expanded='false' → folded に recent-files。'true'・無し → folded は空", () => {
		localStorage.setItem(SECTION_EXPANDED_STORAGE_KEY, 'false');
		expect(loadSideLayout(REGISTRY).folded).toEqual(['recent-files']);
		localStorage.setItem(SECTION_EXPANDED_STORAGE_KEY, 'true');
		expect(loadSideLayout(REGISTRY).folded).toEqual([]);
		localStorage.removeItem(SECTION_EXPANDED_STORAGE_KEY);
		expect(loadSideLayout(REGISTRY).folded).toEqual([]);
	});

	test("vellis.recent-files-height='300' → heights['recent-files']=300。解釈できない・0 以下 → 無し", () => {
		localStorage.setItem(SECTION_HEIGHT_STORAGE_KEY, '300');
		expect(loadSideLayout(REGISTRY).heights).toEqual({ 'recent-files': 300 });
		localStorage.setItem(SECTION_HEIGHT_STORAGE_KEY, 'tall');
		expect(loadSideLayout(REGISTRY).heights).toEqual({});
		localStorage.setItem(SECTION_HEIGHT_STORAGE_KEY, '0');
		expect(loadSideLayout(REGISTRY).heights).toEqual({});
	});

	test('3 つまとめて移し替えても配置は既定のまま(置き場・hidden・collapsed は変わらない)', () => {
		localStorage.setItem(PANE_WIDTH_STORAGE_KEY, '400');
		localStorage.setItem(SECTION_EXPANDED_STORAGE_KEY, 'false');
		localStorage.setItem(SECTION_HEIGHT_STORAGE_KEY, '300');
		const l = loadSideLayout(REGISTRY);
		const d = defaultSideLayout(REGISTRY);
		expect(l.sides.left.panels).toEqual(d.sides.left.panels);
		expect(l.sides.right.panels).toEqual(d.sides.right.panels);
		expect(l.hidden).toEqual(d.hidden);
		expect(l.sides.left.collapsed).toBe(false);
		expect(l.sides.right.collapsed).toBe(true);
		expect(l.sides.left.width).toBe(400);
		expect(l.folded).toEqual(['recent-files']);
		expect(l.heights).toEqual({ 'recent-files': 300 });
	});

	test('vellis.side-layout があれば今までの保存値は見ない', () => {
		const layout = customized();
		saveSideLayout(layout);
		localStorage.setItem(PANE_WIDTH_STORAGE_KEY, '999');
		localStorage.setItem(SECTION_EXPANDED_STORAGE_KEY, 'false');
		localStorage.setItem(SECTION_HEIGHT_STORAGE_KEY, '999');
		expect(loadSideLayout(REGISTRY)).toEqual(layout);
	});

	test('移し替えは今までの保存値を消さない・書き換えない', () => {
		localStorage.setItem(PANE_WIDTH_STORAGE_KEY, '400');
		localStorage.setItem(SECTION_EXPANDED_STORAGE_KEY, 'false');
		localStorage.setItem(SECTION_HEIGHT_STORAGE_KEY, '300');
		loadSideLayout(REGISTRY);
		expect(localStorage.getItem(PANE_WIDTH_STORAGE_KEY)).toBe('400');
		expect(localStorage.getItem(SECTION_EXPANDED_STORAGE_KEY)).toBe('false');
		expect(localStorage.getItem(SECTION_HEIGHT_STORAGE_KEY)).toBe('300');
	});
});

describe('契約4 の 5: watchSideLayout — 他の窓の保存(storage イベント)に追う', () => {
	function storageEvent(key: string | null, newValue: string | null) {
		return new StorageEvent('storage', { key, newValue, storageArea: localStorage });
	}

	test('SIDE_LAYOUT_STORAGE_KEY の storage イベントで、新しい値を parse して onChange に渡す', () => {
		const onChange = vi.fn();
		const off = watchSideLayout(REGISTRY, onChange);
		const layout = customized();
		window.dispatchEvent(storageEvent(SIDE_LAYOUT_STORAGE_KEY, serializeSideLayout(layout)));
		expect(onChange).toHaveBeenCalledTimes(1);
		expect(onChange.mock.calls[0]![0]).toEqual(layout);
		off();
	});

	test('他のキー(vellis.explorer-width・vellis.viewer-zoom)は無視する', () => {
		const onChange = vi.fn();
		const off = watchSideLayout(REGISTRY, onChange);
		window.dispatchEvent(storageEvent(PANE_WIDTH_STORAGE_KEY, '400'));
		window.dispatchEvent(storageEvent('vellis.viewer-zoom', '150'));
		expect(onChange).not.toHaveBeenCalled();
		off();
	});

	test('壊れた値・消された値(null)は既定で追う(黙って)', () => {
		const onChange = vi.fn();
		const off = watchSideLayout(REGISTRY, onChange);
		window.dispatchEvent(storageEvent(SIDE_LAYOUT_STORAGE_KEY, '{broken'));
		window.dispatchEvent(storageEvent(SIDE_LAYOUT_STORAGE_KEY, null));
		expect(onChange).toHaveBeenCalledTimes(2);
		expect(onChange.mock.calls[0]![0]).toEqual(defaultSideLayout(REGISTRY));
		expect(onChange.mock.calls[1]![0]).toEqual(defaultSideLayout(REGISTRY));
		off();
	});

	test('返り値で購読を解くと、その後のイベントは届かない', () => {
		const onChange = vi.fn();
		const off = watchSideLayout(REGISTRY, onChange);
		off();
		window.dispatchEvent(storageEvent(SIDE_LAYOUT_STORAGE_KEY, serializeSideLayout(customized())));
		expect(onChange).not.toHaveBeenCalled();
	});

	test('登録簿で正規化する(配布版の窓は marks を捨てて受ける)', () => {
		const onChange = vi.fn();
		const off = watchSideLayout(REGISTRY_RELEASE, onChange);
		window.dispatchEvent(storageEvent(SIDE_LAYOUT_STORAGE_KEY, serializeSideLayout(defaultSideLayout(REGISTRY))));
		expect(onChange).toHaveBeenCalledTimes(1);
		expect((onChange.mock.calls[0]![0] as SideLayout).sides.right.panels).toEqual([]);
		off();
	});
});
