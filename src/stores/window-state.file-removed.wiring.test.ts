/**
 * 要件92 第2段の受け入れテスト(docs/requirements/req-92.md)— 契約13 の 1: 開いているファイルが消えてもタブは閉じない
 * (component プロジェクト・実物の `windowState`)
 *
 * 契約13 の 1: 開いているファイルが消えたら、今の「file was removed」のバー(要件48 追補g の帯)をそのタブに出す。タブは自動では
 * 閉じない。今の `applyFileRemoved` は未保存の編集が無いと文書を閉じ(`'close'`)、タブの見出しだけが残る空の画面になる。
 * 第2段では、表のタブの文書が消えたら **未保存かどうかに関係なく** 文書を保って印(`externalRemoved`)を立てる(=`'keep'`)。
 * 帯の Close ボタンは「文書を閉じる」=そのタブを閉じる(要件92 契約10 の 1。空のタブを残す規則はタブの純関数)。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-01)
 * - `windowState.applyFileRemoved(uri)`: 表示中の文書なら dirty でも dirty でなくても `'keep'`(文書・面を保ち `externalRemoved = true`)。
 *   別の uri・文書なし → `'ignore'`。`'close'` は返さない(本体に `clearDocument(` は無い)
 * - `Viewer.svelte` の帯(`external-removed-banner`)は `windowState.externalRemoved` で出る(今のまま=dirty でなくても出る)。
 *   帯の Close(`external-removed-close`)は `workspace.close(` でそのタブを閉じる(`windowState.clearDocument()` を直に呼ばない)
 * - `+page.svelte` の `listen('file_removed')` は今のまま `windowState.applyFileRemoved(` を通る
 *
 * ## 判断の記録(test-writer 2026-12-01)
 * - 帯の Close はタブを閉じる(最後のタブなら空のタブが残る=契約10 の 1)。「文書を閉じる」の今までの意味と同じ結果になり、
 *   見出しだけの空の画面を残さない
 * - 既存の Viewer.external-removed.wiring(173・310)・Viewer.external-removed-h(277)・CodeEditor.wiring(1162)の
 *   「dirty でなければ 'close'」のケースは契約13 の 1 と矛盾する(承認の範囲の書き換え候補。本ファイルでは既存に触れていない)
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { windowState, type DocumentPayload } from './window-state.svelte';
import type { FileEditorHandle } from '../editor/file-editor';

const ROOT = 'file:///Users/a/notes';
const TXT_URI = `${ROOT}/memo.txt`;
const OTHER_URI = `${ROOT}/other.txt`;
const doc = (uri: string): DocumentPayload => ({ uri, content: 'hello\n', modified: 1 });

/** 面の handle の最小の偽物(dirty だけを持つ)。 */
function fakeFace(uri: string, dirty: boolean): FileEditorHandle {
	return {
		kind: 'text',
		uri,
		readOnly: false,
		dirty,
		conflict: false,
		notice: null,
		text: () => 'hello\n',
		expectedHash: () => '',
		markSaved: () => {},
		applyFileChanged: () => 'apply',
		keepMyEdits: () => {},
		useFileOnDisk: () => {},
		showSaveConflict: () => {},
		reset: () => {},
	} as unknown as FileEditorHandle;
}

const withoutComments = (src: string) =>
	src
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/(^|[^:'"`])\/\/[^\n]*/gm, '$1');

beforeEach(() => {
	windowState.clearDocument();
	windowState.applyRoot(ROOT, [], false);
});

afterEach(() => {
	windowState.clearDocument();
});

describe('契約13 の 1: 表のタブの文書が消えても文書(タブ)は残り、印が立つ', () => {
	it('未保存でない文書の削除 → keep。文書は残り externalRemoved が立つ(閉じない)', () => {
		windowState.setDocument(doc(TXT_URI));
		windowState.fileEditor = fakeFace(TXT_URI, false);

		expect(windowState.applyFileRemoved(TXT_URI)).toBe('keep');
		expect(windowState.currentDocument?.uri).toBe(TXT_URI);
		expect(windowState.externalRemoved).toBe(true);
		expect(windowState.fileEditor).not.toBeNull();
	});

	it('面の無い文書(画像など)の削除も keep(文書は残り、印が立つ)', () => {
		windowState.setDocument(doc(`${ROOT}/photo.png`));
		windowState.fileEditor = null;

		expect(windowState.applyFileRemoved(`${ROOT}/photo.png`)).toBe('keep');
		expect(windowState.currentDocument?.uri).toBe(`${ROOT}/photo.png`);
		expect(windowState.externalRemoved).toBe(true);
	});

	it('未保存の文書の削除 → keep(今までどおり)。dirty のまま', () => {
		windowState.setDocument(doc(TXT_URI));
		windowState.fileEditor = fakeFace(TXT_URI, true);

		expect(windowState.applyFileRemoved(TXT_URI)).toBe('keep');
		expect(windowState.currentDocument?.uri).toBe(TXT_URI);
		expect(windowState.dirty).toBe(true);
		expect(windowState.externalRemoved).toBe(true);
	});

	it('別の uri の削除 → ignore(印は立たない)。文書が無いときも ignore', () => {
		windowState.setDocument(doc(TXT_URI));
		expect(windowState.applyFileRemoved(OTHER_URI)).toBe('ignore');
		expect(windowState.externalRemoved).toBe(false);
		windowState.clearDocument();
		expect(windowState.applyFileRemoved(TXT_URI)).toBe('ignore');
	});

	it('同じ文書の file_changed(作り直された)で印が消える(要件48 追補g の規則はそのまま)', () => {
		windowState.setDocument(doc(TXT_URI));
		windowState.applyFileRemoved(TXT_URI);
		expect(windowState.externalRemoved).toBe(true);
		windowState.applyFileChanged({ ...doc(TXT_URI), content: 'again\n' });
		expect(windowState.externalRemoved).toBe(false);
		expect(windowState.currentDocument?.uri).toBe(TXT_URI);
	});
});

describe('契約13 の 1: 配線(ソース走査)', () => {
	const read = (rel: string) => readFileSync(resolve(__dirname, '..', rel), 'utf-8');

	it('window-state.svelte.ts の applyFileRemoved の本体は clearDocument( を呼ばない(close に分岐しない)', () => {
		const src = withoutComments(read('stores/window-state.svelte.ts'));
		const at = src.indexOf('applyFileRemoved(');
		expect(at).toBeGreaterThanOrEqual(0);
		const open = src.indexOf('{', at);
		let depth = 0;
		let end = open;
		for (let i = open; i < src.length; i++) {
			if (src[i] === '{') depth++;
			else if (src[i] === '}' && --depth === 0) {
				end = i;
				break;
			}
		}
		const body = src.slice(open, end + 1);
		expect(body).not.toContain('clearDocument(');
		expect(body).toContain('externalRemoved = true');
	});

	it("+page.svelte の listen('file_removed') は windowState.applyFileRemoved( を通る", () => {
		const src = withoutComments(read('routes/+page.svelte'));
		const at = src.search(/listen(<[^>]*>)?\(\s*'file_removed'/);
		expect(at).toBeGreaterThanOrEqual(0);
		expect(src.slice(at, at + 600)).toContain('windowState.applyFileRemoved(');
	});

	it('Viewer.svelte の帯は externalRemoved で出て、Close はタブを閉じる(workspace.close)。clearDocument() を直に呼ばない', () => {
		const src = withoutComments(read('components/Viewer.svelte'));
		// 要件92 第3段a で改めた(2026-11-30 由谷承認・契約13 の 1・照合 P2-1): 帯の条件は字面 `{#if windowState.externalRemoved}` ではなく
		// 「帯を描く `{#if` の条件が `windowState.externalRemoved` を含む(`$derived` の別名ならその本文)」で見る。フォーカス中でない
		// pane の条件(`paneRemoved`)と 1 つの枝にまとめる形(`{#if focused ? windowState.externalRemoved : paneRemoved}`)を許す。
		const render = src.indexOf('{@render removedBanner()}');
		const bannerAt = render >= 0 ? render : src.indexOf('data-testid="external-removed-banner"');
		expect(bannerAt, 'Viewer.svelte renders the removed banner').toBeGreaterThanOrEqual(0);
		const ifAt = src.lastIndexOf('{#if ', bannerAt);
		expect(ifAt).toBeGreaterThanOrEqual(0);
		let condition = src.slice(ifAt + '{#if '.length, src.indexOf('}', ifAt)).trim();
		if (!condition.includes('windowState.externalRemoved')) {
			// `{#if removedShown}` のような別名: `let|const removedShown = $derived(...)` の本文を見る。
			const alias = condition.match(/^[A-Za-z_$][\w$]*$/)?.[0];
			const decl = alias && src.match(new RegExp(`(?:let|const)\\s+${alias}\\s*=\\s*\\$derived\\(([^;]*)\\);`));
			if (decl) condition = decl[1];
		}
		expect(condition, `the banner's {#if} condition reads the window mark (${condition})`).toContain('windowState.externalRemoved');
		const at = src.indexOf('data-testid="external-removed-close"');
		expect(at).toBeGreaterThanOrEqual(0);
		const button = src.slice(at, src.indexOf('</button>', at));
		expect(button).toContain('workspace.close(');
		expect(button).not.toContain('windowState.clearDocument()');
	});
});
