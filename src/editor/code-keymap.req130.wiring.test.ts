/**
 * 要件130 の受け入れテスト — コードの面での Command + /(component プロジェクト・本物の EditorView に keydown を送る)
 * (docs/requirements/req-130.md 契約1 の 2・3・契約4 の 2 / AC-130-1・AC-130-4)
 *
 * Command + / は Help ▸ Keyboard Shortcuts のキーになったが、コードの面では要件74(AC-74-56)の行コメントの切り替えに使っている。
 *
 * ## 判断の記録(test-writer 2026-12-22)
 * - 契約4 の 2「今のキーの働きを変えない」を優先し、注釈の記号がある言語のコードの面では、今までどおり行コメントを切り替える(メニューへ渡さない)
 * - 注釈の記号が無い面(plain text・JSON など)と読み取り専用では、今は何もせずにキーだけを飲み込んでいる(`preventDefault: true`)。WKWebView では
 *   ページが飲み込んだキーはメニューへ回らないので、そこでは飲み込まずに渡し、一覧が開くようにする(契約1 の 3。今は何も起きないキーなので、
 *   変わる働きは無い)
 *
 * ## 赤の源
 * 飲み込まないことの 4 件が、今の `preventDefault: true` で赤(未実装)。コメントの切り替えの 1 件は守りで、はじめから緑。
 */
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView, keymap } from '@codemirror/view';
import { CODE_KEYMAP } from './code-keymap';
import { languageSupportFor } from './code-languages';
import { createTextDocument } from './text-document';

let view: EditorView | null = null;
afterEach(() => {
	view?.destroy();
	view = null;
	document.body.innerHTML = '';
});

/** Command + / を 1 回送る。`prevented`= ページが飲み込んだか。 */
async function press(src: string, langId: string | null, name: string, readOnly = false) {
	const support = langId ? await languageSupportFor(langId) : null;
	const doc = createTextDocument(src, { uri: `file:///Users/a/${name}`, readOnly, extensions: [support ?? [], keymap.of([...CODE_KEYMAP])] });
	view = new EditorView({ state: doc.state, parent: document.body });
	// CodeMirror の `Mod` は macOS で Command・ほか(JSDOM の navigator)で Control。
	const mac = /Mac/.test(navigator.platform);
	const event = new KeyboardEvent('keydown', { key: '/', code: 'Slash', keyCode: 191, metaKey: mac, ctrlKey: !mac, bubbles: true, cancelable: true });
	view.contentDOM.dispatchEvent(event);
	return { prevented: event.defaultPrevented, text: view.state.doc.toString() };
}

describe('Command + / とコードの面(契約1 の 3・契約4 の 2)', () => {
	it('注釈の記号がある言語では、行コメントを切り替えて、キーを飲み込む(今までどおり)', async () => {
		expect(await press('a\n', 'typescript', 'a.ts')).toEqual({ prevented: true, text: '// a\n' });
	});

	it.each([
		['plain text', 'hello\n', null, 'memo.txt', false],
		['JSON', '{"a": 1}\n', 'json', 'a.json', false],
		['Makefile', 'all:\n', 'makefile', 'Makefile', false],
		['読み取り専用', 'a\n', 'typescript', 'a.ts', true],
	] as const)('%s では飲み込まない(メニューの Keyboard Shortcuts へ渡る)。文書は変わらない', async (_label, src, lang, name, readOnly) => {
		expect(await press(src, lang, name, readOnly)).toEqual({ prevented: false, text: src });
	});
});
