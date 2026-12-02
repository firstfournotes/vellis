/**
 * 要件92 第2段の受け入れテスト(docs/requirements/req-92.md)— タブの見出しの区別(契約9 の 2・AC-92-7)
 * (unit プロジェクト)
 *
 * 同じ窓の中に同じファイル名のタブが 2 つ以上あるときは、区別できるだけ親フォルダの名前を薄い字で添える(`index.md — docs`)。
 *
 * ## 確定契約(公開 API・implementer はこれに従う=test-writer 決定 2026-12-01)
 *
 * ```ts
 * // --- 新規 src/lib/layout/tab-label.ts ---
 * import type { Tab, TabId } from './tabs';
 * export interface TabLabel {
 *   /** 見出し(contentTitle と同じ=文書はファイル名・空は New Tab)。 *\/
 *   title: string;
 *   /** 区別のための親フォルダ(薄い字)。要らなければ null。複数段なら `/` でつなぐ(`x/docs`)。 *\/
 *   hint: string | null;
 *   /** ポインタを載せたときの説明(contentTooltip と同じ)。 *\/
 *   tooltip: string | null;
 * }
 * /** 窓の中のタブ全部(グループをまたいでよい)から、タブごとの見出しを決める。 *\/
 * export function tabLabels(tabs: readonly Tab[]): Record<TabId, TabLabel>;
 * /** `index.md — docs` の 1 行(hint が null なら title だけ)。TabStrip の表示と title 属性の素。 *\/
 * export function formatTabLabel(label: TabLabel): string;
 * /** URI の親フォルダの名前の列(パーセント復号・root 側から)。`file:///a/b/c.md` → ['a', 'b']。ssh の authority は含めない。 *\/
 * export function parentSegments(uri: string): string[];
 * ```
 *
 * 規則(契約9 の 2「区別できるだけ」):
 * - 同じ見出し(ファイル名)の文書のタブが 2 つ以上あるときだけ hint を付ける。1 つだけなら null
 * - hint=親フォルダの名前を末尾(ファイルに近い側)から 1 段ずつ増やし、同じ見出しのタブ全部が互いに区別できる最小の段数
 *   (全部に同じ段数を使う)。`/a/docs/index.md` と `/a/src/index.md` → `docs` と `src`。
 *   `/a/x/docs/index.md` と `/a/y/docs/index.md` → `x/docs` と `y/docs`
 * - 段数を増やしても区別できない(同じ URI のタブ=第3段で同じ文書を 2 つのグループに開いたとき)ものどうしは、
 *   区別できる段数で止める。全部が同じ URI なら hint は null
 * - 空のタブ(New Tab)は何個あっても hint は null
 *
 * ## 判断の記録(test-writer 2026-12-01)
 * - 同じ見出しの組に同じ段数を使う(`docs` と `x/docs` が混ざらない)。読み手が段の違いを数えなくてよいため
 * - 段を増やしても区別できないとき(同じ URI)は、その組の中で区別できる段数で止める(無限に増やさない)
 */
import { describe, expect, test } from 'vitest';
import type { Tab } from './tabs';
import { formatTabLabel, parentSegments, tabLabels } from './tab-label';

let n = 0;
const docTab = (uri: string): Tab => ({ id: `t${++n}`, content: { kind: 'document', uri } });
const emptyTab = (): Tab => ({ id: `t${++n}`, content: { kind: 'empty' } });

describe('契約9 の 2: 同じファイル名のタブに、区別できるだけ親フォルダの名前を添える', () => {
	test('見出しが違えば hint は無い', () => {
		const a = docTab('file:///Users/a/notes/plan.md');
		const b = docTab('file:///Users/a/notes/todo.md');
		const labels = tabLabels([a, b]);
		expect(labels[a.id]).toEqual({ title: 'plan.md', hint: null, tooltip: '/Users/a/notes/plan.md' });
		expect(labels[b.id]).toEqual({ title: 'todo.md', hint: null, tooltip: '/Users/a/notes/todo.md' });
	});

	test('同じファイル名が 2 つ → 直上の親フォルダで区別(index.md — docs / index.md — src)', () => {
		const a = docTab('file:///Users/a/site/docs/index.md');
		const b = docTab('file:///Users/a/site/src/index.md');
		const labels = tabLabels([a, b]);
		expect(labels[a.id].hint).toBe('docs');
		expect(labels[b.id].hint).toBe('src');
		expect(labels[a.id].title).toBe('index.md');
		expect(labels[b.id].title).toBe('index.md');
	});

	test('直上の親も同じなら段を増やす(x/docs / y/docs)。組の全部に同じ段数', () => {
		const a = docTab('file:///Users/a/x/docs/index.md');
		const b = docTab('file:///Users/a/y/docs/index.md');
		const c = docTab('file:///Users/a/z/index.md');
		const labels = tabLabels([a, b, c]);
		expect(labels[a.id].hint).toBe('x/docs');
		expect(labels[b.id].hint).toBe('y/docs');
		expect(labels[c.id].hint).toBe('a/z');
	});

	test('3 つ同名で 1 段で区別できれば 1 段', () => {
		const a = docTab('file:///p/a/index.md');
		const b = docTab('file:///p/b/index.md');
		const c = docTab('file:///p/c/index.md');
		const labels = tabLabels([a, b, c]);
		expect([labels[a.id].hint, labels[b.id].hint, labels[c.id].hint]).toEqual(['a', 'b', 'c']);
	});

	test('同名の組が 2 組あっても、組ごとに独立に決める。別名のタブは hint なし', () => {
		const a = docTab('file:///p/docs/index.md');
		const b = docTab('file:///p/src/index.md');
		const c = docTab('file:///p/one/README.md');
		const d = docTab('file:///p/two/README.md');
		const e = docTab('file:///p/plan.md');
		const labels = tabLabels([a, b, c, d, e]);
		expect(labels[a.id].hint).toBe('docs');
		expect(labels[b.id].hint).toBe('src');
		expect(labels[c.id].hint).toBe('one');
		expect(labels[d.id].hint).toBe('two');
		expect(labels[e.id].hint).toBeNull();
	});

	test('パーセントエンコードは復号して見せる(my notes)', () => {
		const a = docTab('file:///Users/a/my%20notes/plan.md');
		const b = docTab('file:///Users/a/work/plan.md');
		const labels = tabLabels([a, b]);
		expect(labels[a.id].hint).toBe('my notes');
		expect(labels[b.id].hint).toBe('work');
	});

	test('ssh の authority は hint に出ない', () => {
		const a = docTab('ssh://user@host:2222/home/user/docs/plan.md');
		const b = docTab('file:///Users/a/work/plan.md');
		const labels = tabLabels([a, b]);
		expect(labels[a.id].hint).toBe('docs');
		expect(labels[b.id].hint).toBe('work');
		expect(labels[a.id].tooltip).toBe('ssh://user@host:2222/home/user/docs/plan.md');
	});

	test('同じ URI のタブどうし(第3段の形)は区別できないので hint は null', () => {
		const a = docTab('file:///p/docs/index.md');
		const b = docTab('file:///p/docs/index.md');
		const labels = tabLabels([a, b]);
		expect(labels[a.id].hint).toBeNull();
		expect(labels[b.id].hint).toBeNull();
	});

	test('同じ URI の 2 つと別の場所の 1 つ → 区別できる段数で止める', () => {
		const a = docTab('file:///p/docs/index.md');
		const b = docTab('file:///p/docs/index.md');
		const c = docTab('file:///p/src/index.md');
		const labels = tabLabels([a, b, c]);
		expect(labels[a.id].hint).toBe('docs');
		expect(labels[b.id].hint).toBe('docs');
		expect(labels[c.id].hint).toBe('src');
	});

	test('親の段が足りないファイル(ルート直下)は持っている段だけで区別する', () => {
		const a = docTab('file:///index.md');
		const b = docTab('file:///p/index.md');
		const labels = tabLabels([a, b]);
		expect(labels[b.id].hint).toBe('p');
		expect(labels[a.id].hint).toBeNull();
	});

	test('空のタブは何個あっても New Tab・hint なし・tooltip なし', () => {
		const a = emptyTab();
		const b = emptyTab();
		const labels = tabLabels([a, b]);
		expect(labels[a.id]).toEqual({ title: 'New Tab', hint: null, tooltip: null });
		expect(labels[b.id]).toEqual({ title: 'New Tab', hint: null, tooltip: null });
	});

	test('空の一覧 → 空のオブジェクト。入力は変えない', () => {
		expect(tabLabels([])).toEqual({});
		const a = docTab('file:///p/docs/index.md');
		const copy = JSON.parse(JSON.stringify(a));
		tabLabels([a, docTab('file:///p/src/index.md')]);
		expect(a).toEqual(copy);
	});
});

describe('formatTabLabel: `title — hint`(hint が無ければ title)', () => {
	test('hint あり', () => {
		expect(formatTabLabel({ title: 'index.md', hint: 'docs', tooltip: null })).toBe('index.md — docs');
	});

	test('hint なし', () => {
		expect(formatTabLabel({ title: 'plan.md', hint: null, tooltip: null })).toBe('plan.md');
	});
});

describe('parentSegments: 親フォルダの名前の列', () => {
	test('file:// は root 側から(ファイル名は含めない)', () => {
		expect(parentSegments('file:///Users/a/notes/plan.md')).toEqual(['Users', 'a', 'notes']);
	});

	test('パーセント復号', () => {
		expect(parentSegments('file:///Users/a/my%20notes/plan.md')).toEqual(['Users', 'a', 'my notes']);
	});

	test('ssh は authority を含めない', () => {
		expect(parentSegments('ssh://user@host:2222/home/user/plan.md')).toEqual(['home', 'user']);
	});

	test('ルート直下 → []', () => {
		expect(parentSegments('file:///plan.md')).toEqual([]);
	});
});
