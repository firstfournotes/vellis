/**
 * 要件92 第2段の受け入れテスト(docs/requirements/req-92.md)— 中央領域のタブの配線(ソース走査)
 * (unit プロジェクト。契約7・8・10・14 の 3・15・17・18・19・20・21。AC-92-11〜17 の配線の部分)
 *
 * 純関数(`$lib/layout/tabs` ほか)の判定は各 *.acceptance.test.ts、TabStrip の描画は `TabStrip.wiring.test.ts`、Explorer / RecentFiles の
 * クリックは各 wiring テスト。ここは `+page.svelte`・`MainArea.svelte`・store・`close-window.ts`・`window-state.svelte.ts` の
 * つなぎ方を文字面で固定する(第1段の side-layout.page-wiring と同じ流儀)。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-01)
 * - 部品(設計記録 §2): 新規 `src/components/layout/MainArea.svelte`(中央領域=タブのリスト+表のタブの中身)と
 *   `src/components/layout/TabStrip.svelte`(タブのリスト)。`+page.svelte` は `MainArea` を 1 つ置き、MainArea が `TabStrip` を置く。
 *   表でないタブの中身は描いたまま残す(契約14 の 3): MainArea はタブを `{#each` で描き、表でないものを `hidden` で隠す
 *   (DOM から外さない)。TabStrip は印刷で描かない(`@media print`。print.css は触らない=AC-56-16)
 * - store: 新規 `src/stores/workspace.svelte.ts` が `export const workspace`(窓の Workspace と TabViews を runes で持つ)。
 *   `workspace.state: Workspace`(純データ)・`workspace.load(ws)`・`workspace.openDocument(doc: DocumentPayload, how: OpenHow): TabId`
 *   (`$lib/layout/tabs` の openDocument を当て、`windowState.currentDocument` を表のタブの文書に合わせる。未保存の判定は
 *   `windowState.isDirty(uri)`)。`windowState.currentDocument` は「今のタブの文書」として残る(既存の wiring テスト約 30 本の前提)
 * - 開く入口(契約8 の 1・2): Explorer / RecentFiles / FindInFolder の結果 / Go to / 本文のリンクは、開いた文書を
 *   `workspace.openDocument(doc, 'replace')`(Command + クリック・Open in New Tab は `'new-tab'`)に渡す。**`confirmDiscardEdits` は
 *   呼ばない**(未保存なら置き換えず新しいタブ=契約8 の 1。Explorer / RecentFiles / FindInFolder は `$lib/edit-guard` を import しない)
 * - 消すもの(契約17 の 1): `new_tab` / `set_tab_title` の invoke・`$lib/new-tab` の `planNewTab` / `openNewTab` / `newTabFailedMessage`。
 *   `$lib/new-tab` は `MENU_NEW_TAB_EVENT` と `registerNewTabListener({ onNewTab })` だけになる(new-tab.acceptance.test.ts)
 * - メニュー(契約21): `$lib/layout/tab-menu` の `MENU_CLOSE_TAB_EVENT` / `MENU_PREVIOUS_TAB_EVENT` / `MENU_NEXT_TAB_EVENT` /
 *   `MENU_MOVE_TAB_TO_NEW_WINDOW_EVENT` を `listen(`。Close Tab の受け口は `closeTab…`、Previous / Next は `previousTab` / `nextTab`、
 *   Move Tab to New Window は `planMoveTabToNewWindow(` の計画で `invoke('new_window', …)` を呼び元のタブを閉じる(契約17 の 3)。
 *   New Tab(契約17 の 2)は `registerNewTabListener(` の `onNewTab` で `newEmptyTab` を当て、Go to Path を開く(`handleMenuGoTo(` か `goToOpen = true`)
 * - 復元(契約19): `$lib/layout/workspace-persist` の `loadWorkspaceSnapshot(` を起動時に・`saveWorkspaceSnapshot(` を変わるたびに。
 *   要件10 の `saveSnapshot({ rootUri, docUri, expandedDirs })` は残す(`docUri`=今のタブの文書)
 * - Rust の URI の集合(AC-92-19): タブの集合が変わるたびに `invoke('retain_documents', { uris })`(`documentUris(ws)`)
 * - root が変わってもタブは閉じない(契約18・AC-92-15): `windowState.applyRoot` は `clearDocument(` を呼ばない
 * - 窓を閉じる(契約20・AC-92-17): `$lib/close-window` の `handleCloseRequested(event, appWindow)` は署名のまま、未保存の文書を
 *   `documentsNeedingConfirmation(` で集めて文書ごとに確認する(ループ)
 */
import { describe, expect, test } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const SRC = resolve(__dirname, '../..');
const read = (rel: string) => readFileSync(resolve(SRC, rel), 'utf-8');
const exists = (rel: string) => {
	try {
		return statSync(resolve(SRC, rel)).isFile();
	} catch {
		return false;
	}
};
const page = () => read('routes/+page.svelte');

/** コメント(`//`・`/* … *\/`・`<!-- … -->`)を落とす。URL の `://` は残す。 */
function withoutComments(src: string): string {
	return src
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/(^|[^:'"`])\/\/[^\n]*/gm, '$1');
}

/** `<Name …>` の開始タグを全部(`<NameX` は除く)。 */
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

/** `from` の位置の `(` に対応する閉じ括弧まで。 */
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

/** `function name(` / `async function name(` / `name(…) {` の本体。無ければ null。 */
function functionBody(src: string, name: string): string | null {
	const at = src.search(new RegExp(`(?:(?:async\\s+)?function\\s+${name}\\s*\\(|(?:^|\\n)\\s*(?:async\\s+)?${name}\\s*\\([^)]*\\)\\s*(?::\\s*[^{]+)?\\{)`));
	if (at < 0) return null;
	const paren = src.indexOf('(', at);
	const params = balanced(src, paren);
	const brace = src.indexOf('{', paren + params.length);
	return balanced(src, brace, '{', '}');
}

/** `listen(EVENT, …)` の引数(対応する閉じ括弧まで)。 */
function listenArgs(src: string, event: string): string {
	const at = src.search(new RegExp(`listen(<[^>]*>)?\\(\\s*${event}\\s*,`));
	expect(at, `+page.svelte must listen(${event}, …)`).toBeGreaterThanOrEqual(0);
	return balanced(src, at);
}

/** 受け口の文字面=引数そのものと、その中から呼ばれる関数(1 段)の本体。 */
function handlerText(src: string, args: string): string {
	let text = args;
	for (const m of args.matchAll(/\b([A-Za-z_$][\w$]*)\s*\(/g)) {
		const name = m[1];
		if (['listen', 'void', 'await', 'if', 'for', 'while', 'invoke'].includes(name)) continue;
		const body = functionBody(src, name);
		if (body) text += `\n${body}`;
	}
	return text;
}

/** `src/` の下の製品のソース(テストとフィクスチャを除く)。 */
function productSources(): Array<{ rel: string; text: string }> {
	const out: Array<{ rel: string; text: string }> = [];
	const walk = (dir: string) => {
		for (const name of readdirSync(dir)) {
			const full = join(dir, name);
			if (statSync(full).isDirectory()) {
				if (name === '__fixtures__') continue;
				walk(full);
			} else if (/\.(ts|svelte)$/.test(name) && !/\.(test|spec)\.ts$/.test(name)) {
				out.push({ rel: full.slice(SRC.length + 1), text: readFileSync(full, 'utf-8') });
			}
		}
	};
	walk(SRC);
	return out;
}

// ---------------------------------------------------------------------------
// 部品(設計記録 §2・契約7 の 1・契約14 の 3)
// ---------------------------------------------------------------------------

describe('契約7 の 1・契約14 の 3: +page.svelte は MainArea を 1 つ置き、MainArea が TabStrip と表でないタブの中身を持つ', () => {
	test('+page.svelte は MainArea と workspace の store を import し、<MainArea …> をちょうど 1 つ置く', () => {
		const src = page();
		expect(src).toMatch(/import MainArea from '\.\.\/components\/layout\/MainArea\.svelte'/);
		expect(src).toMatch(/import \{[^}]*\bworkspace\b[^}]*\} from '\.\.\/stores\/workspace\.svelte'/);
		expect(openingTags(withoutComments(src), 'MainArea')).toHaveLength(1);
	});

	// 要件92 第3段a で改めた(2026-11-30 由谷承認・契約11 の 1): グループごとに TabStrip を描くので「ちょうど 1 つ」→「1 つ以上」
	// (再帰の snippet なら 1 つ・グループの部品に分けても MainArea か、その部品のどこかに置く)。
	test('MainArea.svelte は TabStrip を置き、タブを {#each で描いて表でないものを hidden で残す', () => {
		expect(exists('components/layout/MainArea.svelte'), 'src/components/layout/MainArea.svelte').toBe(true);
		const src = withoutComments(read('components/layout/MainArea.svelte'));
		expect(src).toMatch(/import TabStrip from '\.\/TabStrip\.svelte'/);
		expect(openingTags(src, 'TabStrip').length).toBeGreaterThanOrEqual(1);
		expect(src).toContain('{#each');
		expect(src).toMatch(/\bhidden\b/);
	});

	test('TabStrip.svelte は印刷で描かない(@media print。print.css は触らない)', () => {
		expect(exists('components/layout/TabStrip.svelte'), 'src/components/layout/TabStrip.svelte').toBe(true);
		expect(read('components/layout/TabStrip.svelte')).toMatch(/@media\s+print/);
	});

	test('src/stores/workspace.svelte.ts が workspace を export する', () => {
		expect(exists('stores/workspace.svelte.ts')).toBe(true);
		const src = withoutComments(read('stores/workspace.svelte.ts'));
		expect(src).toMatch(/export const workspace\b/);
		expect(src).toMatch(/from '\$lib\/layout\/tabs'/);
	});
});

// ---------------------------------------------------------------------------
// 消すもの(契約17 の 1)
// ---------------------------------------------------------------------------

describe('契約17 の 1: OS のタブの経路は無い', () => {
	test('製品のソースに new_tab / set_tab_title の invoke・planNewTab / openNewTab / newTabFailedMessage が無い', () => {
		const offenders: string[] = [];
		for (const { rel, text } of productSources()) {
			const code = withoutComments(text);
			for (const needle of ["'new_tab'", '"new_tab"', "'set_tab_title'", '"set_tab_title"', 'planNewTab', 'openNewTab(', 'newTabFailedMessage']) {
				if (code.includes(needle)) offenders.push(`${rel}: ${needle}`);
			}
		}
		expect(offenders).toEqual([]);
	});

	test('$lib/new-tab は invoke を使わない(MENU_NEW_TAB_EVENT と購読だけ)', () => {
		const src = withoutComments(read('lib/new-tab.ts'));
		expect(src).not.toMatch(/\binvoke\b/);
		expect(src).toMatch(/export const MENU_NEW_TAB_EVENT = 'menu_new_tab'/);
		expect(src).toMatch(/export (async )?function registerNewTabListener\(/);
	});
});

// ---------------------------------------------------------------------------
// 開く入口(契約8 の 1・2)
// ---------------------------------------------------------------------------

describe('契約8 の 1・2: 開く入口は workspace.openDocument に渡し、未保存の確認は聞かない', () => {
	test.each(['components/Explorer.svelte', 'components/RecentFiles.svelte'])('%s は workspace.openDocument を replace / new-tab で呼び、$lib/new-tab・$lib/edit-guard を import しない', (rel) => {
		const src = withoutComments(read(rel));
		expect(src).not.toMatch(/from '\$lib\/new-tab'/);
		expect(src).not.toMatch(/from '\$lib\/edit-guard'/);
		expect(src).toMatch(/from '\.\.\/stores\/workspace\.svelte'/);
		expect(src).toMatch(/workspace\.openDocument\(/);
		expect(src).toContain("'new-tab'");
		expect(src).toContain("'replace'");
	});

	test('FindInFolder.svelte(検索の結果)も workspace.openDocument に渡し、$lib/edit-guard を import しない', () => {
		const src = withoutComments(read('components/FindInFolder.svelte'));
		expect(src).not.toMatch(/from '\$lib\/edit-guard'/);
		expect(src).toMatch(/from '\.\.\/stores\/workspace\.svelte'/);
		expect(src).toMatch(/workspace\.openDocument\(/);
	});

	test('本文のリンク(Viewer.svelte)も workspace.openDocument に渡す', () => {
		const src = withoutComments(read('components/Viewer.svelte'));
		expect(src).not.toMatch(/from '\$lib\/edit-guard'/);
		expect(src).toMatch(/workspace\.openDocument\(/);
	});
});

// ---------------------------------------------------------------------------
// メニュー(契約17 の 2・3・契約21)
// ---------------------------------------------------------------------------

describe('契約21(第2段): メニューのイベントの受け口', () => {
	test('4 つのイベント名を $lib/layout/tab-menu から import して listen する', () => {
		const src = withoutComments(page());
		for (const event of ['MENU_CLOSE_TAB_EVENT', 'MENU_PREVIOUS_TAB_EVENT', 'MENU_NEXT_TAB_EVENT', 'MENU_MOVE_TAB_TO_NEW_WINDOW_EVENT']) {
			expect(src, `import ${event}`).toMatch(new RegExp(`import \\{[^}]*\\b${event}\\b[^}]*\\} from '\\$lib\\/layout\\/tab-menu'`));
			listenArgs(src, event);
		}
	});

	test('Close Tab は今のタブを閉じ、Previous / Next は隣へ(契約7 の 4・契約10 の 1)', () => {
		const src = withoutComments(page());
		expect(handlerText(src, listenArgs(src, 'MENU_CLOSE_TAB_EVENT'))).toMatch(/closeTab/);
		expect(handlerText(src, listenArgs(src, 'MENU_PREVIOUS_TAB_EVENT'))).toMatch(/previousTab/);
		expect(handlerText(src, listenArgs(src, 'MENU_NEXT_TAB_EVENT'))).toMatch(/nextTab/);
	});

	test('Move Tab to New Window は planMoveTabToNewWindow の計画で new_window を呼ぶ(契約17 の 3)', () => {
		const src = withoutComments(page());
		const text = handlerText(src, listenArgs(src, 'MENU_MOVE_TAB_TO_NEW_WINDOW_EVENT'));
		expect(text).toContain('planMoveTabToNewWindow(');
		expect(text).toContain("'new_window'");
	});

	test('New Tab は空のタブを作って Go to Path を開く(契約17 の 2・(s) 確定)', () => {
		const src = withoutComments(page());
		const at = src.indexOf('registerNewTabListener(');
		expect(at, '+page.svelte calls registerNewTabListener(').toBeGreaterThanOrEqual(0);
		const text = handlerText(src, balanced(src, at));
		expect(text).toMatch(/newEmptyTab/);
		expect(text).toMatch(/handleMenuGoTo\(|goToOpen = true/);
	});
});

// ---------------------------------------------------------------------------
// 復元・URI の集合・root・窓を閉じる(契約18・19・20・AC-92-15〜17・19)
// ---------------------------------------------------------------------------

describe('契約19: reload の復元は vellis.workspace(別のキー)。要件10 のスナップショットは残す', () => {
	test('+page.svelte は loadWorkspaceSnapshot / saveWorkspaceSnapshot を $lib/layout/workspace-persist から使う', () => {
		const src = withoutComments(page());
		expect(src).toMatch(/import \{[^}]*\bloadWorkspaceSnapshot\b[^}]*\} from '\$lib\/layout\/workspace-persist'/);
		expect(src).toMatch(/import \{[^}]*\bsaveWorkspaceSnapshot\b[^}]*\} from '\$lib\/layout\/workspace-persist'/);
		expect(src).toContain('loadWorkspaceSnapshot(');
		expect(src).toContain('saveWorkspaceSnapshot(');
	});

	test('要件10 の saveSnapshot({ rootUri, docUri, expandedDirs }) はそのまま(docUri=今のタブの文書)', () => {
		const src = withoutComments(page());
		const at = src.indexOf('saveSnapshot(');
		expect(at).toBeGreaterThanOrEqual(0);
		const call = balanced(src, at);
		expect(call).toContain('rootUri');
		expect(call).toContain('docUri');
		expect(call).toContain('expandedDirs');
		expect(withoutComments(read('lib/reload-state.ts'))).toContain("export const RELOAD_STATE_STORAGE_KEY = 'vellis.reload-state'");
	});
});

describe('AC-92-19: タブの集合が変わるたびに retain_documents を Rust へ', () => {
	test("製品のソースのどこかで invoke('retain_documents', { uris }) を呼ぶ", () => {
		const hits: string[] = [];
		for (const { rel, text } of productSources()) {
			const code = withoutComments(text);
			const m = code.match(/invoke(<[^>]*>)?\(\s*'retain_documents'/);
			if (!m || m.index === undefined) continue;
			const call = balanced(code, m.index);
			expect(call, `${rel}: the call passes uris`).toMatch(/\buris\b/);
			hits.push(rel);
		}
		expect(hits.length, `retain_documents is invoked somewhere (found in: ${hits.join(', ')})`).toBeGreaterThanOrEqual(1);
	});
});

describe('契約18・AC-92-15: root が変わってもタブは閉じない', () => {
	test('windowState.applyRoot は clearDocument を呼ばない', () => {
		const src = withoutComments(read('stores/window-state.svelte.ts'));
		const body = functionBody(src, 'applyRoot');
		expect(body, 'window-state.svelte.ts defines applyRoot(').not.toBeNull();
		expect(body).not.toContain('clearDocument(');
	});
});

describe('契約20・AC-92-17: 窓を閉じる前に未保存の文書を文書ごとに確認する', () => {
	test('close-window.ts は handleCloseRequested(event, appWindow) のまま、documentsNeedingConfirmation で集めてループで確認する', () => {
		const src = withoutComments(read('lib/close-window.ts'));
		expect(src).toMatch(/export async function handleCloseRequested\(/);
		expect(src).toMatch(/import \{[^}]*\bdocumentsNeedingConfirmation\b[^}]*\} from '\$lib\/layout\/tabs'/);
		expect(src).toContain('documentsNeedingConfirmation(');
		expect(src).toMatch(/for\s*(await\s*)?\(/);
	});
});
