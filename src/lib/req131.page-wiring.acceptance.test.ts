/**
 * 要件131 の受け入れテスト — 窓(`+page.svelte`)の「ブラウザで開く」の実行列(docs/requirements/req-131.md 契約1・契約2 の 4・5・
 * 2026-12-23。unit プロジェクト)
 *
 * 見る AC:
 * - **AC-131-2**: File ▸ Open Repository in Browser・Open File in Browser を選ぶと、on Web と同じ URL で `openUrl` が 1 回呼ばれ、Web の
 *   タブは増えない。既定のブランチに替わったとき(`web_tab_page_url` の `notice` がある)も開き、知らせを出さない
 * - **AC-131-3** の実行: ツリーの行の Open in Browser(`<ContextMenu onOpenInBrowser>`)も同じ道で、`openUrl` だけ
 * - **AC-131-6** の +page の部分: 表示の面の右クリックが、Git のホストのリンクの URL をメニューに渡す(ほかのリンクは今のまま)
 * - 契約2 の 5: HTML の表示のリンクは変えない
 *
 * ## やり方
 * `+page.svelte` は単体でマウントできないので、スクリプトを TypeScript の構文木で読み、`listen(<イベント>, …)` のハンドラ・
 * `<ContextMenu>` の属性の式・`handleViewerContextMenu` と、そこから名前でたどれる直下の関数を取り出して、代役の中で本当に動かす
 * (reload-state.issue1001.page-wiring.acceptance.test.ts と同じ流儀)。関数の名前や分け方は縛らない(スクリプトの直下の
 * `function 名前(…)` か `const 名前 = (…) => …` にすること)。
 *
 * ## 実装が満たす口(オーケストレーターの取り決め 1〜3・5)
 * - `listen(MENU_OPEN_REPOSITORY_IN_BROWSER_EVENT, …)`・`listen(MENU_OPEN_FILE_IN_BROWSER_EVENT, …)`(名前は `$lib/web-tab/menu`)
 * - `<ContextMenu … onOpenInBrowser={(uri, dir) => …} />`
 * - 開くのは `@tauri-apps/plugin-opener` の `openUrl(url)`(引数は URL 1 つ)。URL= `webRepository.webUrl` / `web_tab_page_url` の `url`
 * - 開かない場合は on Web と同じ: root を選ぶ画面の間・リポジトリが無い・表のタブが文書でない・ページの URL を作れない(null / 失敗)
 * - `handleViewerContextMenu`: `openableLinkUri(href, docUri)` が null で `isGitHostLink(href)` なら、その href(原文のまま)を
 *   `contextMenu.openViewerAt(x, y, docUri, linkUri)` の 4 つ目の引数に渡す
 *
 * ## 実装前の見立て(赤の理由)
 * 2 つのイベントの購読・`onOpenInBrowser` が無い(「… is not wired yet」)・右クリックの 4 つ目の引数が null のまま。on Web の対照と
 * 「変えない」側の守りは最初から緑(代役の中で今の関数が動くことも示す)。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import ts from 'typescript';
import * as externalLink from './external-link';
import { openableLinkUri } from './context-menu';

const { setExternalLinkTarget } = externalLink;

const PAGE = readFileSync(resolve(__dirname, '../routes/+page.svelte'), 'utf-8');
const SCRIPT = /<script lang="ts">([\s\S]*?)<\/script>/.exec(PAGE)?.[1] ?? '';
const SOURCE = ts.createSourceFile('page.ts', SCRIPT, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

/** スクリプトの直下の関数(`function 名前` と `const 名前 = (…) => …`)の原文。 */
const FUNCTIONS: ReadonlyMap<string, string> = (() => {
	const out = new Map<string, string>();
	for (const st of SOURCE.statements) {
		if (ts.isFunctionDeclaration(st) && st.name) out.set(st.name.text, st.getText(SOURCE));
		if (!ts.isVariableStatement(st)) continue;
		for (const d of st.declarationList.declarations) {
			if (ts.isIdentifier(d.name) && d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer))) {
				out.set(d.name.text, `const ${d.name.text} = ${d.initializer.getText(SOURCE)};`);
			}
		}
	}
	return out;
})();

/** `text` から名前でたどれる直下の関数の名前。 */
function reachable(text: string): string[] {
	const found = new Set<string>();
	const queue = [text];
	for (let t = queue.pop(); t !== undefined; t = queue.pop()) {
		for (const [name] of t.matchAll(/(?<![.\w$])[A-Za-z_$][\w$]*/g)) {
			if (!FUNCTIONS.has(name) || found.has(name)) continue;
			found.add(name);
			queue.push(FUNCTIONS.get(name)!);
		}
	}
	return [...found];
}

/** `listen(<名前>, <ハンドラ>)` のハンドラの原文。ちょうど 1 つ。 */
function menuHandler(eventConst: string): string {
	const found: string[] = [];
	const visit = (node: ts.Node): void => {
		if (ts.isCallExpression(node) && node.expression.getText(SOURCE) === 'listen' && node.arguments[0]?.getText(SOURCE) === eventConst) {
			found.push(node.arguments[1]!.getText(SOURCE));
		}
		ts.forEachChild(node, visit);
	};
	visit(SOURCE);
	if (found.length !== 1) throw new Error(`+page.svelte: listen(${eventConst}, …) is not wired yet (要件131・found ${found.length})`);
	return found[0]!;
}

/** `<ContextMenu … 属性={式} … />` の式の原文。 */
function contextMenuProp(name: string): string {
	const at = PAGE.search(/<ContextMenu\s/);
	const from = PAGE.indexOf(`${name}={`, at);
	const end = PAGE.indexOf('/>', at);
	if (at < 0 || from < 0 || from > end) throw new Error(`+page.svelte: <ContextMenu ${name}={…}> is not wired yet (要件131)`);
	const open = from + name.length + 1;
	let depth = 0;
	for (let i = open; i < PAGE.length; i++) {
		if (PAGE[i] === '{') depth++;
		else if (PAGE[i] === '}' && --depth === 0) return PAGE.slice(open + 1, i);
	}
	throw new Error('unbalanced braces');
}

interface PageUrl {
	url: string;
	notice: string | null;
}
interface World {
	/** root を選ぶ画面(Dashboard)が出ているか。 */
	picking?: boolean;
	repository?: { webUrl: string; host: string; top: string } | null;
	/** 表のタブの中身。 */
	front?: { kind: string; uri?: string };
	/** web_tab_page_url の答え('fails' = 投げる)。 */
	page?: PageUrl | null | 'fails';
}
interface Ran {
	openUrl: unknown[][];
	newWebTab: unknown[][];
	invoke: unknown[][];
	alerts: unknown[][];
	/** 帯の下の知らせ(webNotices)。 */
	notices: Record<string, unknown>;
	openViewerAt: unknown[][];
}

const DOC = 'file:///Users/x/repo/docs/設計 書.md';
const REPO = { webUrl: 'https://github.com/firstfournotes/product-vellis', host: 'github', top: 'file:///Users/x/repo' };
const PAGE_URL = 'https://github.com/firstfournotes/product-vellis/blob/loop/req-131/docs/%E8%A8%AD%E8%A8%88%20%E6%9B%B8.md';
const DEFAULT_BRANCH: PageUrl = {
	url: 'https://github.com/firstfournotes/product-vellis/blob/main/docs/%E8%A8%AD%E8%A8%88%20%E6%9B%B8.md',
	notice: 'This branch is not on the remote. Showing the default branch.'
};

/** 何を読んでも・呼んでも自分を返す、何もしない代役。 */
function inert(): unknown {
	const self: unknown = new Proxy(function () {}, {
		get: (_t, key) => (key === 'then' ? undefined : key === Symbol.toPrimitive ? () => '' : typeof key === 'symbol' ? undefined : self),
		apply: () => self,
		construct: () => self as object
	});
	return self;
}

/** `expr`(ハンドラの式)を、+page の直下の関数ごと代役の中で動かす。 */
async function run(expr: string, args: unknown[], world: World = {}): Promise<Ran> {
	const ran: Ran = { openUrl: [], newWebTab: [], invoke: [], alerts: [], notices: {}, openViewerAt: [] };
	const front = world.front ?? { kind: 'document', uri: DOC };
	const page = world.page === undefined ? { url: PAGE_URL, notice: null } : world.page;
	const known: Record<string, unknown> = {
		rootPicker: { open: world.picking ?? false, returnable: false, error: null },
		webRepository: world.repository === undefined ? REPO : world.repository,
		webNotices: ran.notices,
		workspace: {
			state: {},
			newWebTab: (...a: unknown[]) => {
				ran.newWebTab.push(a);
				return `web-${ran.newWebTab.length}`;
			}
		},
		activeTab: () => ({ id: 'front', content: front }),
		openUrl: async (...a: unknown[]) => void ran.openUrl.push(a),
		invoke: async (...a: unknown[]) => {
			ran.invoke.push(a);
			if (a[0] !== 'web_tab_page_url') throw new Error(`unexpected command ${String(a[0])}`);
			if (page === 'fails') throw new Error('no such page');
			return page;
		},
		alert: (...a: unknown[]) => void ran.alerts.push(a),
		// 表示の面の右クリック
		windowState: { currentDocument: { uri: DOC }, root: 'file:///Users/x/repo' },
		contextMenu: { openViewerAt: (...a: unknown[]) => void ran.openViewerAt.push(a) },
		viewerContextMenuMode: () => 'app',
		selectionAtPress: '',
		openableLinkUri,
		...externalLink
	};
	const scope = new Proxy(known, {
		has: (_t, key) => typeof key === 'string',
		get: (t, key) => {
			if (typeof key !== 'string') return undefined;
			if (key in t) return t[key];
			if (key in globalThis) return (globalThis as unknown as Record<string, unknown>)[key];
			return inert();
		},
		set: (t, key, value) => {
			if (typeof key === 'string') t[key] = value;
			return true;
		}
	});
	const names = reachable(expr);
	const source = ['function __page() {', ...names.map((n) => FUNCTIONS.get(n)!), `return (${expr});`, '}'].join('\n');
	const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, removeComments: true } }).outputText;
	const load = new Function('__scope', `with (__scope) {\n${js}\nreturn __page();\n}`) as unknown as (s: object) => (...a: unknown[]) => unknown;
	await load(scope)(...args);
	for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0));
	return ran;
}

/** ブラウザで 1 回だけ開いた(Web のタブは増えない・知らせも警告も出さない)。 */
function expectBrowserOnly(ran: Ran, url: string): void {
	expect(ran.openUrl, 'openUrl(url) exactly once, with the URL as it is').toEqual([[url]]);
	expect(ran.newWebTab, 'no Web tab').toEqual([]);
	expect(ran.notices, 'no notice line').toEqual({});
	expect(ran.alerts, 'no alert').toEqual([]);
}
function expectNothing(ran: Ran): void {
	expect({ openUrl: ran.openUrl, newWebTab: ran.newWebTab, notices: ran.notices, alerts: ran.alerts }).toEqual({ openUrl: [], newWebTab: [], notices: {}, alerts: [] });
}

afterEach(() => {
	setExternalLinkTarget(null);
});

describe('AC-131-2 File ▸ Open Repository in Browser', () => {
	const inBrowser = () => menuHandler('MENU_OPEN_REPOSITORY_IN_BROWSER_EVENT');

	test('on Web と同じ URL(root の remote の最上位のページ)で openUrl が 1 回・Web のタブは増えない', async () => {
		const web = await run(menuHandler('MENU_OPEN_REPOSITORY_ON_WEB_EVENT'), []);
		expect(web.newWebTab, 'the control: on Web opens a Web tab as before').toEqual([[REPO.webUrl]]);
		expect(web.openUrl).toEqual([]);
		expectBrowserOnly(await run(inBrowser(), []), REPO.webUrl);
	});

	test('GitHub / GitLab と決められないホストでも、on Web と同じく最上位のページを開く', async () => {
		const repository = { webUrl: 'https://git.example.co.jp/grp/repo', host: 'unknown', top: REPO.top };
		expectBrowserOnly(await run(inBrowser(), [], { repository }), repository.webUrl);
	});

	test('リポジトリが無い・root を選ぶ画面の間は何も開かない(on Web と同じ)', async () => {
		expectNothing(await run(inBrowser(), [], { repository: null }));
		expectNothing(await run(inBrowser(), [], { picking: true }));
	});
});

describe('AC-131-2 File ▸ Open File in Browser', () => {
	const inBrowser = () => menuHandler('MENU_OPEN_FILE_IN_BROWSER_EVENT');

	test('on Web と同じ問い合わせ・同じ URL で openUrl が 1 回・Web のタブは増えない', async () => {
		const web = await run(menuHandler('MENU_OPEN_FILE_ON_WEB_EVENT'), []);
		expect(web.newWebTab.map((c) => c[0]), 'the control: on Web opens a Web tab as before').toEqual([PAGE_URL]);
		expect(web.openUrl).toEqual([]);
		const ran = await run(inBrowser(), []);
		expect(ran.invoke).toEqual([['web_tab_page_url', { uri: DOC, dir: false }]]);
		expect(ran.invoke).toEqual(web.invoke);
		expectBrowserOnly(ran, PAGE_URL);
	});

	test('既定のブランチに替わったとき(notice あり)も開き、知らせは出さない(契約1 の 5)', async () => {
		const web = await run(menuHandler('MENU_OPEN_FILE_ON_WEB_EVENT'), [], { page: DEFAULT_BRANCH });
		expect(Object.values(web.notices), 'the control: on Web keeps its notice').toEqual([DEFAULT_BRANCH.notice]);
		expectBrowserOnly(await run(inBrowser(), [], { page: DEFAULT_BRANCH }), DEFAULT_BRANCH.url);
	});

	test('表のタブが文書でない・ページの URL を作れない・root を選ぶ画面の間は何も開かない(on Web と同じ)', async () => {
		expectNothing(await run(inBrowser(), [], { front: { kind: 'web' } }));
		expectNothing(await run(inBrowser(), [], { page: null }));
		expectNothing(await run(inBrowser(), [], { page: 'fails' }));
		expectNothing(await run(inBrowser(), [], { picking: true }));
	});
});

describe('AC-131-3 ツリーの Open in Browser(<ContextMenu onOpenInBrowser>)', () => {
	test('行の URI とフォルダかをそのまま問い合わせ、答えの URL で openUrl だけを 1 回(ファイル・フォルダ・既定のブランチ)', async () => {
		for (const [uri, dir] of [[DOC, false], ['file:///Users/x/repo/docs', true]] as const) {
			for (const page of [{ url: PAGE_URL, notice: null }, DEFAULT_BRANCH]) {
				const ran = await run(contextMenuProp('onOpenInBrowser'), [uri, dir], { page });
				expect(ran.invoke).toEqual([['web_tab_page_url', { uri, dir }]]);
				expectBrowserOnly(ran, page.url);
			}
		}
	});

	test('ページの URL を作れない・root を選ぶ画面の間は何も開かない', async () => {
		expectNothing(await run(contextMenuProp('onOpenInBrowser'), [DOC, false], { page: null }));
		expectNothing(await run(contextMenuProp('onOpenInBrowser'), [DOC, false], { page: 'fails' }));
		expectNothing(await run(contextMenuProp('onOpenInBrowser'), [DOC, false], { picking: true }));
	});

	test('Open on Web は今のまま Web のタブで開く(契約1 の 4)', async () => {
		const ran = await run(contextMenuProp('onOpenOnWeb'), [DOC, false]);
		expect(ran.newWebTab.map((c) => c[0])).toEqual([PAGE_URL]);
		expect(ran.openUrl).toEqual([]);
	});
});

describe('AC-131-6 表示の面の右クリック(handleViewerContextMenu)がメニューに渡すリンク', () => {
	/** `<a href>` の中の文字の上(null = リンクの外)で右クリックしたときの、openViewerAt の引数。 */
	async function rightClickOn(href: string | null): Promise<unknown[]> {
		const p = document.createElement('p');
		p.innerHTML = '<a><em>link</em></a><span>words</span>';
		if (href !== null) p.querySelector('a')!.setAttribute('href', href);
		const target = href !== null ? p.querySelector('em') : p.querySelector('span');
		const event = { defaultPrevented: false, target, clientX: 20, clientY: 30, preventDefault: () => undefined };
		const ran = await run('handleViewerContextMenu', [event]);
		expect(ran.openViewerAt, 'the menu opens once').toHaveLength(1);
		return ran.openViewerAt[0]!;
	}

	test('Git のホストの URL(窓の root の remote のホストも)→ その URL を原文のまま 4 つ目の引数に', async () => {
		setExternalLinkTarget({ remoteWebUrl: () => 'https://git.example.co.jp/grp/repo', openWebTab: () => undefined });
		for (const url of ['https://github.com/o/r/issues/1?q=%E3%81%82#x', 'https://gitlab.com/g/r', 'https://git.example.co.jp/grp/repo/issues/2']) {
			expect(await rightClickOn(url), url).toEqual([20, 30, DOC, url]);
		}
	});

	test('手元の文書へのリンクは今のまま(アプリの形の URI)。https://example.com/・http の GitHub・#…・リンクの外は null', async () => {
		expect(await rightClickOn('./other.md')).toEqual([20, 30, DOC, 'file:///Users/x/repo/docs/other.md']);
		for (const href of ['https://example.com/', 'http://github.com/o/r', 'mailto:a@github.com', '#sec', null]) {
			expect(await rightClickOn(href), String(href)).toEqual([20, 30, DOC, null]);
		}
	});
});

describe('契約2 の 5 HTML の表示のリンクは変えない', () => {
	test('handleHtmlLinkClicked は修飾キーの判定を使わず、今までどおり Web のタブへ回す', () => {
		const body = FUNCTIONS.get('handleHtmlLinkClicked') ?? '';
		expect(body).toMatch(/\bopenLinkInWebTab\s*\(\s*action\.url\s*\)/);
		expect(body).not.toMatch(/\b(?:opensInBrowserByModifier|isGitHostLink)\b/);
	});
});
