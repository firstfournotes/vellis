/**
 * 要件92 (aa) の範囲の確定(docs/requirements/req-92.md「### (aa) の範囲の確定(2026-12-04 由谷・Dashboard の履歴の行)」・案A)—
 * ページ側の配線: Dashboard から開いた文書は、File ▸ Open… と同じく `workspace.openDocument(doc, 'replace')` でタブへ入れる。
 *
 * 経路: `Dashboard.svelte` の `openTarget` は確認を出さずに `onOpened(root, doc)` を呼ぶ(Dashboard.aa-carry.wiring.test.ts)。
 * ページの受け口 `handleDashboardOpened` が文書を `windowState.setDocument(doc)` で窓に直接入れると、`workspace.adopt` が今のタブを
 * 置き換え(確認で始末が済んだ前提の作り)、持ち越した未保存の編集のタブが消える。確認が無くなった (aa) では、契約8 の 1 のとおり
 * 「未保存なら新しいタブ」に逃がす `workspace.openDocument(doc, 'replace')` を通さなければならない(implementer の依頼・2026-12-04)。
 *
 * ## 配線に求める契約
 * - `+page.svelte` の `handleDashboardOpened` の本体: `workspace.openDocument(` を `'replace'` で呼ぶ。`windowState.setDocument(` と
 *   `adopt(` は呼ばない。root が替わったときの `applyRoot(` と、Recent Files の行へ運ぶ `handleRecentFileOpened(` は今のまま
 * - `<Dashboard … onOpened={handleDashboardOpened}>`(受け口がこの関数であること)
 * - 振る舞い(store の側=同じ列を `workspace` と `windowState` で直に回す): 未保存の面を持つタブがあるまま
 *   `workspace.openDocument(doc, 'replace')` すると、元のタブは残り(文書は下書きに残って dirty のまま)、開いた文書は新しいタブで表になる。
 *   root が替わる列(`windowState.applyRoot` → `openDocument`)でも同じ
 *
 * ## 判断の記録(test-writer 2026-12-04)
 * - ページの字面の走査(group-tree.page-wiring.acceptance.test.ts の家風)と、store の振る舞い(workspace.move-dirty.wiring.test.ts の家風)
 *   の 2 層にした。ページを丸ごとマウントする既存の家風が無いため、「編集のタブが残る」は store の層で見る(推奨)
 * - 対照として `adopt` の列(旧 `windowState.setDocument` 経由)がタブを置き換えることも 1 本見る=なぜ `openDocument` でなければならないかの記録
 * - ファイル名は `*.wiring.test.ts`(vitest.config.ts の component プロジェクト)。store(`$state`)を import するので svelte plugin が要る。
 *   `*.page-wiring.acceptance.test.ts` の名では unit プロジェクトに入り `$state is not defined` で読み込めない(2026-12-04 test-runner の指摘で改名)
 */
import { afterEach, beforeEach, describe, expect, it, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { workspace } from '../../stores/workspace.svelte';
import { windowState, type DocumentPayload } from '../../stores/window-state.svelte';
import type { FileEditorHandle } from '../../editor/file-editor';
import { contentHash } from '$lib/document-edit';
import { emptyWorkspace, tabsOf } from '$lib/layout/tabs';

// ---------------------------------------------------------------------------
// 字面の走査(group-tree.page-wiring.acceptance.test.ts と同じ道具)
// ---------------------------------------------------------------------------

const SRC = resolve(__dirname, '../..');
const read = (rel: string) => readFileSync(resolve(SRC, rel), 'utf-8');
const page = () => withoutComments(read('routes/+page.svelte'));
const compact = (s: string) => s.replace(/\s+/g, '');

function withoutComments(src: string): string {
	return src
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/(^|[^:'"`])\/\/[^\n]*/gm, '$1');
}

function balanced(src: string, from: number, open = '(', close = ')'): string {
	const at = src.indexOf(open, from);
	let depth = 0;
	for (let i = at; i < src.length; i++) {
		const c = src[i];
		if (c === open) depth++;
		else if (c === close) {
			depth--;
			if (depth === 0) return src.slice(at, i + 1);
		}
	}
	throw new Error(`unbalanced ${open} at ${from}`);
}

/** `function name(` / `async function name(` の本体。無ければ null。 */
function functionBody(src: string, name: string): string | null {
	const at = src.search(new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`));
	if (at < 0) return null;
	const paren = src.indexOf('(', at);
	const params = balanced(src, paren);
	const brace = src.indexOf('{', paren + params.length);
	return balanced(src, brace, '{', '}');
}

/** `<Name …>` の開始タグ。 */
function openingTags(src: string, name: string): string[] {
	const out: string[] = [];
	const re = new RegExp(`<${name}(?=[\\s/>])`, 'g');
	for (const m of src.matchAll(re)) {
		const start = m.index ?? 0;
		let depth = 0;
		for (let i = start; i < src.length; i++) {
			const c = src[i];
			if (c === '{') depth++;
			else if (c === '}') depth = Math.max(0, depth - 1);
			else if (c === '>' && depth === 0) {
				out.push(src.slice(start, i + 1));
				break;
			}
		}
	}
	return out;
}

describe('(aa) Dashboard から開いた文書はページで workspace.openDocument(…, "replace") に渡す(File ▸ Open… と同じ)', () => {
	test('handleDashboardOpened の本体は workspace.openDocument( を "replace" で呼び、windowState.setDocument( と adopt( は呼ばない', () => {
		const body = functionBody(page(), 'handleDashboardOpened');
		expect(body, '+page.svelte must define handleDashboardOpened(').not.toBeNull();
		expect(body!).toContain('workspace.openDocument(');
		expect(compact(body!)).toContain("'replace'");
		expect(body!).not.toContain('windowState.setDocument(');
		expect(body!).not.toContain('adopt(');
	});

	test('不変: root が替わったら applyRoot(、文書を開いたら handleRecentFileOpened( を今のまま呼ぶ', () => {
		const body = functionBody(page(), 'handleDashboardOpened')!;
		expect(body).toContain('applyRoot(');
		expect(body).toContain('handleRecentFileOpened(');
	});

	test('<Dashboard … onOpened={handleDashboardOpened}>(受け口がこの関数)', () => {
		const tags = openingTags(page(), 'Dashboard');
		expect(tags).toHaveLength(1);
		expect(compact(tags[0]!)).toContain('onOpened={handleDashboardOpened}');
	});
});

// ---------------------------------------------------------------------------
// 振る舞い(store の側): 未保存のタブは残り、開いた文書は新しいタブへ
// ---------------------------------------------------------------------------

const ROOT = 'file:///Users/a/notes';
const OTHER_ROOT = 'file:///Users/a/other';
const A = `${ROOT}/a.md`;
const B = `${ROOT}/b.md`;
const C = `${OTHER_ROOT}/c.md`;
const CONTENT = (uri: string) => `# ${uri}\n`;
const doc = (uri: string): DocumentPayload => ({ uri, content: CONTENT(uri), modified: 1 });

type FakeFace = FileEditorHandle & { setText(next: string): void };
function fakeFace(uri: string, base: string): FakeFace {
	let current = base;
	let savedBase = base;
	return {
		kind: 'text',
		uri,
		readOnly: false,
		get dirty() {
			return current !== savedBase;
		},
		conflict: false,
		notice: null,
		text: () => current,
		baseText: () => savedBase,
		expectedHash: () => contentHash(savedBase),
		markSaved(text: string) {
			savedBase = text;
			current = text;
		},
		applyFileChanged: () => 'apply',
		applyMerge(text: string, base: string) {
			current = text;
			savedBase = base;
		},
		keepMyEdits() {},
		useFileOnDisk() {},
		showSaveConflict() {},
		reset(content: string) {
			current = content;
			savedBase = content;
		},
		preparePrint: async () => undefined,
		setText(next: string) {
			current = next;
		},
	};
}

/** 窓の今の文書に dirty の面を載せる。 */
function makeCurrentDirty(edited: string): FakeFace {
	const current = windowState.currentDocument;
	if (!current) throw new Error('no current document');
	const face = fakeFace(current.uri, current.content);
	windowState.fileEditor = face;
	face.setText(edited);
	expect(windowState.dirty).toBe(true);
	return face;
}

/** フォーカス中のグループのタブの文書の URI の列(文書でないタブは null)。 */
const documentUris = () => tabsOf(workspace.state).map((t) => (t.content.kind === 'document' ? t.content.uri : null));

function dropAllDrafts() {
	for (const uri of Object.keys(windowState.drafts)) windowState.dropDraft(uri);
}

beforeEach(() => {
	windowState.clearDocument();
	windowState.fileEditor = null;
	dropAllDrafts();
	windowState.applyRoot(ROOT, [], false);
	workspace.load(emptyWorkspace());
	workspace.area = null;
	workspace.setLeaveHandler(null);
});

afterEach(() => {
	workspace.setLeaveHandler(null);
	windowState.fileEditor = null;
	windowState.clearDocument();
	dropAllDrafts();
	workspace.load(emptyWorkspace());
});

describe('(aa)・契約8 の 1: Dashboard の列(openDocument "replace")では、未保存のタブが残り、開いた文書は新しいタブで表になる', () => {
	it('A(dirty)のまま B を openDocument("replace") → タブは [A, B]・表は B・A の編集は下書きに残り dirty のまま', () => {
		workspace.openDocument(doc(A), 'replace');
		const aTab = workspace.activeTabId;
		const edited = CONTENT(A) + 'unsaved edit\n';
		makeCurrentDirty(edited);

		const bTab = workspace.openDocument(doc(B), 'replace');

		expect(bTab).not.toBe(aTab);
		expect(documentUris()).toEqual([A, B]);
		expect(workspace.activeTabId).toBe(bTab);
		expect(windowState.currentDocument?.uri).toBe(B);
		expect(windowState.drafts[A], 'the unsaved text of A survives as a draft').toEqual({
			text: edited,
			base: CONTENT(A),
			externalRemoved: false,
		});
		expect(windowState.isDirty(A)).toBe(true);
	});

	it('root が替わる列(applyRoot → openDocument "replace")でも同じ: A(dirty)のタブは残り、root 外の文書 C が新しいタブで表に', () => {
		workspace.openDocument(doc(A), 'replace');
		const aTab = workspace.activeTabId;
		const edited = CONTENT(A) + 'edit before the root switch\n';
		makeCurrentDirty(edited);

		// ページの handleDashboardOpened(root, doc) の列: applyRoot(編集は畳まない・(aa))→ openDocument(doc, 'replace')。
		windowState.applyRoot(OTHER_ROOT, [], false);
		expect(windowState.dirty, 'applyRoot does not fold the edit ((aa))').toBe(true);
		const cTab = workspace.openDocument(doc(C), 'replace');

		expect(cTab).not.toBe(aTab);
		expect(documentUris()).toEqual([A, C]);
		expect(workspace.activeTabId).toBe(cTab);
		expect(windowState.root).toBe(OTHER_ROOT);
		expect(windowState.drafts[A]).toEqual({ text: edited, base: CONTENT(A), externalRemoved: false });
		expect(windowState.isDirty(A)).toBe(true);
	});

	it('dirty でなければ今のタブを置き換える(契約8 の 1 の字面・守り): タブは [B] だけ', () => {
		workspace.openDocument(doc(A), 'replace');
		windowState.fileEditor = fakeFace(A, CONTENT(A));
		workspace.openDocument(doc(B), 'replace');
		expect(documentUris()).toEqual([B]);
		expect(windowState.drafts[A]).toBeUndefined();
	});

	it('対照(なぜ setDocument 経由ではだめか): adopt(doc) は dirty でも今のタブを置き換え、A のタブが消える', () => {
		workspace.openDocument(doc(A), 'replace');
		makeCurrentDirty(CONTENT(A) + 'edit\n');
		workspace.adopt(doc(B));
		expect(documentUris()).toEqual([B]);
	});
});
