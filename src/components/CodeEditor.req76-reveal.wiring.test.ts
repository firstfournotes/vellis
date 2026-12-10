/**
 * 要件76(ターミナル)ステージ2 周回3 の受け入れテスト — 行へ跳ぶ(コードのファイルと plain text の面=CodeMirror)
 * (docs/requirements/req-76.md「## ステージ2 の見直し(2026-12-08・由谷)」の 5・(s2-d)・AC-76-35。component プロジェクト・JSDOM)
 *
 * 見る AC: **AC-76-35** コードのファイルと plain text を行と桁の指定つきで開くと、CodeMirror の面のカーソルがその位置にあり、
 * その行が見える所までスクロールされる。行が文書より長ければ最後の行・桁が行より長ければ行末(位置の値は
 * `src/editor/line-position.acceptance.test.ts`)。行の指定は開くときに一度だけ効く。既に開いているタブを表にするときに行の指定が
 * あれば、その行へ跳ぶ。Markdown・画像・PDF は行の指定を受けない(`src/lib/terminal-open-link.acceptance.test.ts` が位置を渡さない)。
 *
 * ## 実装が満たす口(test-writer 決定 2026-12-09)
 *
 * ```ts
 * // --- src/editor/reveal-requests.svelte.ts(新規。stores に依存しない一度だけの頼み。$state で持つ)
 * import type { TextPosition } from './line-position';
 * export const revealRequests: {
 *   /** uri の文書を開いたら(表にしたら)この位置へ跳ぶ、を頼む。同じ uri の前の頼みは上書き。 *\/
 *   request(uri: string, position: TextPosition): void;
 *   /** uri の頼み(無ければ null)。$state を読むので、$effect の中で読めば頼みが来たときに走り直す。 *\/
 *   peek(uri: string): TextPosition | null;
 *   /** uri の頼みを取り出して消す(無ければ null)。 *\/
 *   take(uri: string): TextPosition | null;
 *   /** 全部消す(テスト用)。 *\/
 *   clear(): void;
 * };
 *
 * // --- src/components/CodeEditor.svelte(props は増やさない)
 * // 面がマウントされていて `focused`(フォーカス中のグループの表のタブ=MainArea の isFocused && shown)が真のあいだ、
 * // revealRequests.peek(uri) に頼みがあれば take して、カーソルを lineColumnToOffset(view.state.doc, line, column) に置き、
 * // その位置を見える所までスクロールする(EditorView.scrollIntoView(pos, …) の効果か、取引の scrollIntoView: true)。
 * // - 新しく開いたタブ: マウントの後すぐ(頼みはページが workspace.openDocument と同じ流れで積む)
 * // - 既に開いていたタブ: 表になって focused が真になったとき・表のまま頼みが来たとき
 * // - focused が偽の面(ほかのグループ・表でないタブ)は頼みを取らない(残す)
 * // - 取った頼みは消えるので、あとで同じタブを表にし直しても跳ばない(一度だけ)
 * // 頼みを積むのはページ(+page の openFile)。積むのは位置があるとき(コードと plain text)だけ
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-09)
 * - 行の渡し方は「uri をキーにした一度だけの頼み」(新しいモジュール)にした。代案の CodeEditor の prop は +page → TabContent →
 *   Viewer → CodeEditor の 3 段を通し、一度だけ効かせるための消し方も各段に要る。タブの中身(TabContent の union)に行を持たせる案は、
 *   中身が保存(reload の復元)に乗り、既存の中身の形の固定にも触れるので採らない
 * - 頼みを取る面は focused の面だけ(同じ文書を別のグループにも開いている=要件92 第3段b のとき、跳ぶのはフォーカス中のグループの
 *   表のタブだけ。ほかの面のカーソル・スクロールは面ごと=契約12 の 3)
 * - スクロールの確かめは JSDOM に座標が無いので、`EditorView.scrollIntoView` の呼び出し(効果を作った位置)か、取引の
 *   `scrollIntoView: true` を見る。中央に置くか近い端に寄せるかは固定しない(見えればよい)
 * - 読み取り専用(ssh の root の文書)でもカーソルを置いて跳ぶ(読み取り専用でも選択はできる)
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';
import { tick } from 'svelte';
import { EditorView } from '@codemirror/view';
import { Text, Transaction } from '@codemirror/state';

import CodeEditor from './CodeEditor.svelte';
import { windowState } from '../stores/window-state.svelte';
import { revealRequests } from '../editor/reveal-requests.svelte';

vi.mock('$lib/ipc', () => ({
	invoke: vi.fn(async () => null),
}));
vi.mock('@tauri-apps/plugin-opener', () => ({
	openUrl: vi.fn(async () => undefined),
	openPath: vi.fn(async () => undefined),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ ask: vi.fn(), message: vi.fn() }));
vi.mock('$lib/events', () => ({
	listen: async () => () => undefined,
}));

// ---------------------------------------------------------------------------
// JSDOM の polyfill(CodeMirror の計測が落ちないように。座標は 0=CodeEditor.wiring.test.ts と同じ)
// ---------------------------------------------------------------------------

beforeAll(() => {
	const zeroRect = () => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) });
	const emptyRects = () => {
		const list: DOMRect[] = [];
		return Object.assign(list, { item: (_i: number) => null }) as unknown as DOMRectList;
	};
	const rangeProto = Range.prototype as unknown as Record<string, unknown>;
	if (typeof rangeProto.getClientRects !== 'function') rangeProto.getClientRects = emptyRects;
	if (typeof rangeProto.getBoundingClientRect !== 'function') rangeProto.getBoundingClientRect = zeroRect;
	if (typeof (document as unknown as Record<string, unknown>).elementFromPoint !== 'function') {
		(document as unknown as Record<string, unknown>).elementFromPoint = () => null;
	}
});

// ---------------------------------------------------------------------------
// フィクスチャ
// ---------------------------------------------------------------------------

const TS_URI = 'file:///Users/a/proj/src/lib/a.ts';
const TXT_URI = 'file:///Users/a/proj/notes.txt';
const SSH_URI = 'ssh://alice@host:2222/srv/notes/src/app.rs';
const OTHER_URI = 'file:///Users/a/proj/src/main.ts';

/** `const v1 = 1;` … の 30 行(末尾に改行)。 */
const LINES = Array.from({ length: 30 }, (_, i) => `const value${i + 1} = ${i + 1};`);
const TS_CONTENT = `${LINES.join('\n')}\n`;
const TXT_CONTENT = 'alpha\nbeta gamma\ndelta\n';

/** 1 始まりの行と桁の位置(LF だけの文書)。 */
function offsetOf(content: string, line: number, column = 1): number {
	const lines = content.split('\n');
	let at = 0;
	for (let i = 0; i < line - 1; i++) at += (lines[i] as string).length + 1;
	return at + column - 1;
}

async function settle(rounds = 8) {
	for (let i = 0; i < rounds; i++) await Promise.resolve();
	await tick();
}

/** 言語の遅延読み込みと CodeMirror の計測が落ち着くまで(マクロタスクを 1 つ挟む)。 */
async function settleLong() {
	await settle();
	await new Promise((r) => setTimeout(r, 0));
	await settle();
}

type Props = { uri: string; content: string; focused?: boolean; readOnly?: boolean };

async function mount(props: Props) {
	const result = render(CodeEditor, { props: { focused: true, ...props } });
	await settleLong();
	return result;
}

function viewOf(container: ParentNode): EditorView {
	const root = container.querySelector('[data-testid="code-editor"]');
	if (!root) throw new Error('面の根(data-testid="code-editor")が無い');
	const cm = root.querySelector('.cm-editor') ?? root;
	const view = EditorView.findFromDOM(cm as HTMLElement);
	if (!view) throw new Error('EditorView.findFromDOM が EditorView を返さない');
	return view;
}

function head(view: EditorView): number {
	return view.state.selection.main.head;
}

// ---------------------------------------------------------------------------
// スクロールの確かめ(JSDOM に座標が無いので、スクロールの頼みを見る)
// ---------------------------------------------------------------------------

let scrollSpy: MockInstance;
let dispatchSpy: MockInstance;

/** `EditorView.scrollIntoView(pos | range, …)` の位置か、`scrollIntoView: true` の取引の選択の位置。 */
function scrollTargets(): number[] {
	const out: number[] = [];
	for (const [target] of scrollSpy.mock.calls) {
		if (typeof target === 'number') out.push(target);
		else if (target && typeof (target as { head?: unknown }).head === 'number') out.push((target as { head: number }).head);
	}
	for (const args of dispatchSpy.mock.calls) {
		for (const arg of args as unknown[]) {
			if (arg instanceof Transaction) {
				if (arg.scrollIntoView) out.push(arg.newSelection.main.head);
				continue;
			}
			const spec = arg as { scrollIntoView?: boolean; selection?: unknown } | null;
			if (!spec || spec.scrollIntoView !== true) continue;
			const sel = spec.selection as { main?: { head: number }; anchor?: number; head?: number } | undefined;
			if (sel?.main) out.push(sel.main.head);
			else if (typeof sel?.head === 'number') out.push(sel.head);
			else if (typeof sel?.anchor === 'number') out.push(sel.anchor);
			else out.push(-1); // 今の選択を見せる(選択は別に確かめる)
		}
	}
	return out;
}

/** その行を見せるスクロールが頼まれたか(今の選択を見せる頼みは、選択がその行にあれば数える)。 */
function scrolledToLine(view: EditorView, line: number): boolean {
	const doc: Text = view.state.doc;
	return scrollTargets().some((pos) => {
		const at = pos < 0 ? head(view) : pos;
		return at >= 0 && at <= doc.length && doc.lineAt(at).number === line;
	});
}

beforeEach(() => {
	revealRequests.clear();
	windowState.clearDocument();
	scrollSpy = vi.spyOn(EditorView, 'scrollIntoView');
	dispatchSpy = vi.spyOn(EditorView.prototype, 'dispatch');
});

afterEach(() => {
	cleanup();
	scrollSpy.mockRestore();
	dispatchSpy.mockRestore();
	revealRequests.clear();
	windowState.clearDocument();
});

// ---------------------------------------------------------------------------
// 頼みの置き場(一度だけ)
// ---------------------------------------------------------------------------

describe('AC-76-35: revealRequests は uri ごとの一度だけの頼み', () => {
	it('request → peek で見え、take で取り出すと消える', () => {
		revealRequests.request(TS_URI, { line: 12, column: 3 });
		expect(revealRequests.peek(TS_URI)).toEqual({ line: 12, column: 3 });
		expect(revealRequests.take(TS_URI)).toEqual({ line: 12, column: 3 });
		expect(revealRequests.peek(TS_URI)).toBeNull();
		expect(revealRequests.take(TS_URI)).toBeNull();
	});

	it('同じ uri の頼みは上書き・別の uri は別', () => {
		revealRequests.request(TS_URI, { line: 1 });
		revealRequests.request(TS_URI, { line: 7 });
		revealRequests.request(OTHER_URI, { line: 2 });
		expect(revealRequests.peek(TS_URI)?.line).toBe(7);
		expect(revealRequests.peek(OTHER_URI)?.line).toBe(2);
		revealRequests.clear();
		expect(revealRequests.peek(TS_URI)).toBeNull();
		expect(revealRequests.peek(OTHER_URI)).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// 新しく開いたタブ
// ---------------------------------------------------------------------------

describe('AC-76-35: 行と桁の指定つきで開くと、カーソルがその位置にあり、その行が見える', () => {
	it('コードのファイル(.ts)の 12 行 3 桁', async () => {
		revealRequests.request(TS_URI, { line: 12, column: 3 });
		const { container } = await mount({ uri: TS_URI, content: TS_CONTENT });
		const view = viewOf(container);
		expect(head(view)).toBe(offsetOf(TS_CONTENT, 12, 3));
		expect(view.state.selection.main.empty, 'カーソル(選択の幅は 0)').toBe(true);
		expect(scrolledToLine(view, 12), 'その行を見える所までスクロールする').toBe(true);
	});

	it('桁が無ければ行の頭', async () => {
		revealRequests.request(TS_URI, { line: 20 });
		const { container } = await mount({ uri: TS_URI, content: TS_CONTENT });
		const view = viewOf(container);
		expect(head(view)).toBe(offsetOf(TS_CONTENT, 20, 1));
		expect(scrolledToLine(view, 20)).toBe(true);
	});

	it('plain text(.txt)でも同じ', async () => {
		revealRequests.request(TXT_URI, { line: 2, column: 6 });
		const { container } = await mount({ uri: TXT_URI, content: TXT_CONTENT });
		const view = viewOf(container);
		expect(head(view)).toBe(offsetOf(TXT_CONTENT, 2, 6));
		expect(scrolledToLine(view, 2)).toBe(true);
	});

	it('行が文書より長い → 最後の行', async () => {
		revealRequests.request(TXT_URI, { line: 999 });
		const { container } = await mount({ uri: TXT_URI, content: TXT_CONTENT });
		const view = viewOf(container);
		const doc = view.state.doc;
		expect(doc.lineAt(head(view)).number).toBe(doc.lines);
		expect(scrolledToLine(view, doc.lines)).toBe(true);
	});

	it('桁が行より長い → その行の末尾', async () => {
		revealRequests.request(TXT_URI, { line: 1, column: 80 });
		const { container } = await mount({ uri: TXT_URI, content: TXT_CONTENT });
		const view = viewOf(container);
		expect(head(view)).toBe('alpha'.length);
		expect(scrolledToLine(view, 1)).toBe(true);
	});

	it('読み取り専用(ssh の root の文書)でも跳ぶ', async () => {
		revealRequests.request(SSH_URI, { line: 5, column: 2 });
		const { container } = await mount({ uri: SSH_URI, content: TS_CONTENT, readOnly: true });
		const view = viewOf(container);
		expect(head(view)).toBe(offsetOf(TS_CONTENT, 5, 2));
		expect(scrolledToLine(view, 5)).toBe(true);
	});

	it('跳んだら頼みは消える(一度だけ)', async () => {
		revealRequests.request(TS_URI, { line: 12, column: 3 });
		await mount({ uri: TS_URI, content: TS_CONTENT });
		expect(revealRequests.peek(TS_URI)).toBeNull();
	});

	it('頼みが無ければ今までどおり先頭(カーソルは 0)', async () => {
		const { container } = await mount({ uri: TS_URI, content: TS_CONTENT });
		expect(head(viewOf(container))).toBe(0);
	});

	it('ほかの uri の頼みは取らない(残る)', async () => {
		revealRequests.request(OTHER_URI, { line: 3 });
		const { container } = await mount({ uri: TS_URI, content: TS_CONTENT });
		expect(head(viewOf(container))).toBe(0);
		expect(revealRequests.peek(OTHER_URI)).toEqual({ line: 3 });
	});
});

// ---------------------------------------------------------------------------
// 既に開いているタブ・一度だけ
// ---------------------------------------------------------------------------

describe('AC-76-35: 既に開いているタブを表にするときに行の指定があれば、その行へ跳ぶ。あとで表にし直しても跳ばない', () => {
	it('表のまま(focused)の面に頼みが来たら、その行へ跳ぶ', async () => {
		const { container } = await mount({ uri: TS_URI, content: TS_CONTENT });
		const view = viewOf(container);
		expect(head(view)).toBe(0);
		revealRequests.request(TS_URI, { line: 25, column: 7 });
		await settleLong();
		expect(head(view)).toBe(offsetOf(TS_CONTENT, 25, 7));
		expect(scrolledToLine(view, 25)).toBe(true);
		expect(revealRequests.peek(TS_URI)).toBeNull();
	});

	it('focused が偽の面(表でないタブ・ほかのグループ)は頼みを取らず、表になった(focused が真になった)ときに跳ぶ', async () => {
		revealRequests.request(TS_URI, { line: 18, column: 4 });
		const { container, rerender } = await mount({ uri: TS_URI, content: TS_CONTENT, focused: false });
		const view = viewOf(container);
		expect(head(view), 'focused が偽の間は跳ばない').toBe(0);
		expect(revealRequests.peek(TS_URI), '頼みは残る').toEqual({ line: 18, column: 4 });

		await rerender({ uri: TS_URI, content: TS_CONTENT, focused: true });
		await settleLong();
		expect(head(view)).toBe(offsetOf(TS_CONTENT, 18, 4));
		expect(scrolledToLine(view, 18)).toBe(true);
		expect(revealRequests.peek(TS_URI)).toBeNull();
	});

	it('一度跳んだ後は、カーソルを動かしてから表にし直しても跳ばない', async () => {
		revealRequests.request(TS_URI, { line: 10 });
		const { container, rerender } = await mount({ uri: TS_URI, content: TS_CONTENT });
		const view = viewOf(container);
		expect(head(view)).toBe(offsetOf(TS_CONTENT, 10, 1));

		// 利用者がカーソルを動かした
		const moved = offsetOf(TS_CONTENT, 3, 2);
		view.dispatch({ selection: { anchor: moved }, userEvent: 'select' });
		expect(head(view)).toBe(moved);

		// 別のタブへ移って戻る(focused が偽 → 真)
		await rerender({ uri: TS_URI, content: TS_CONTENT, focused: false });
		await settleLong();
		await rerender({ uri: TS_URI, content: TS_CONTENT, focused: true });
		await settleLong();
		expect(head(view), '行の指定は開くときに一度だけ効く').toBe(moved);
	});
});
