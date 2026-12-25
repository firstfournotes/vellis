/**
 * 要件76(ターミナル)段階1 の受け入れテスト — Main Area のタブへの組み込みの配線(ソース走査。unit プロジェクト)
 * (読み替え 2・3・4・契約7・契約10 のベルの印・AC-76-20 の親の側・AC-76-21・AC-76-22・AC-76-23)
 *
 * 純関数は terminal-tab.acceptance.test.ts、閉じる確認の関数は terminal-close.acceptance.test.ts、部品の描画は
 * components/layout/terminal-tab.wiring.test.ts。ここは `+page.svelte`・`MainArea.svelte`・`TabStrip.svelte`・store の
 * つなぎ方を文字面で固定する(要件92 の tabs.page-wiring と同じ流儀)。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-02)
 * - store `src/stores/workspace.svelte.ts`: `newTerminalTab(): TabId`(`$lib/layout/tabs` の `newTerminalTab` を当て、表のタブが
 *   terminal になるので `windowState.clearDocument()`=今の文書を外す)
 * - `+page.svelte`:
 *   - File ▸ New Terminal Tab: `$lib/layout/tab-menu` の `MENU_NEW_TERMINAL_TAB_EVENT` を `listen(`。受け口は root の無い窓
 *     (Dashboard)では何もせず(`windowState.root` を見る)、`workspace.newTerminalTab(` を呼ぶ
 *   - 中身: `<MainArea …>` に `{#snippet kept(tab, active)}` を渡し、`tab.content.kind === 'terminal'` のとき
 *     `TerminalView.svelte` を**動的 import**(`{#await import('../components/TerminalView.svelte') then …}` の形)で描く
 *     (AC-76-23: +page.svelte に TerminalView と @xterm の静的な import は無い)。`<TerminalView zoom=… onClose=… onBell=… onStarted=…>`:
 *     `zoom`=本文の倍率(AC-76-22)・`onClose`=`workspace.close([tab.id])`(シェルが 0 で終わった=AC-76-20 の親の側)・
 *     `onBell`=`ringBell(`(契約10)・`onStarted`=タブの id ↔ セッション ID を控える(terminal_busy に渡す)
 *   - ベルの印: `$lib/layout/terminal-tabs` の `ringBell` / `clearBell`。表のタブが変わったら `clearBell(…, workspace.activeTabId)`。
 *     印の集合を `<MainArea bells=…>` に渡す
 *   - 閉じる確認(AC-76-21): タブを閉じる経路(`closeTabsConfirmed`)は `confirmClosingTerminals(terminalTabs(…), …)` を
 *     `documentsNeedingConfirmation(` より**前**に通す。実行中かは `invoke('terminal_busy', { id })`。窓を閉じる要求は
 *     `appWindow.onCloseRequested((event) => handleCloseRequestedWithTerminals(event, appWindow, …, handleCloseRequested))`
 *     (`$lib/close-window` の `handleCloseRequested` は無改変で next に渡す)
 * - `MainArea.svelte`: prop `bells?: ReadonlySet<TabId>` を受け、TabStrip の各タブに `bell` を渡す。`TabStrip.svelte`: `TabStripTab` に
 *   `bell?: boolean` を足し、真なら `<span class="tab-bell" data-testid="tab-bell-{id}" aria-label="…">` を描く(見た目は開発版で)
 * - `MainArea.svelte`・`TabStrip.svelte`・store は TerminalView / @xterm を import しない(読むのはページの動的 import だけ)
 *
 * ## 2026-12-02 に足した基準(オーケストレーター決定・implementer の報告「Dashboard を開くとターミナルが黙って終わる」を受けて)
 * - **Dashboard を開いてもターミナルは終わらない**: 起案時判断 (p)「表でないあいだ=部品を隠したまま持ち続ける」を Dashboard の間にも
 *   当てる。`<MainArea …>`(kept の枠を持つ)は `{#if …}` のどのブロックの中にも置かず(=Dashboard の間も DOM に残る)、
 *   取り囲む `<div>` の `hidden={…rootPicker.open…}` で隠す。`<Dashboard …>` は今までどおり `rootPicker.open` の `{#if}` の中。
 *   kept の snippet の中で `rootPicker` を見ない(Dashboard の間に TerminalView を外さない → `terminal_kill` を呼ばない)。
 *   文書の面(children)は作り直してよい(持ち続けるのは keepMounted の種類だけ)
 * - **表になったターミナルにフォーカス**: 新しく開いたとき・タブを切り替えたとき・Dashboard から戻ったとき。部品の
 *   `export function focus()`(src/components/TerminalView.focus.wiring.test.ts)を親が呼ぶ: `<TerminalView bind:this={…}>` で実体を
 *   受け、`$effect` の中で表のタブ(`workspace.activeTabId`)と `rootPicker.open` を読んで `.focus()` を呼ぶ(3 つの契機を 1 か所で)
 *
 * ## reviewer 照合 1 回目(2026-12-02)の決定で足した基準
 * - **P2-1 Go to Path**: 表のタブが terminal(keepsMounted)のとき `handleMenuGoTo` は `workspace.newEmptyTab()` で右隣に空のタブを
 *   作って表にしてから `goToOpen = true`(New Tab と同じ結果=要件92 契約8 の 6)。terminal のタブは閉じない。root の無い窓では今どおり何もしない
 * - **P3-1 Window ▸ Move Tab to New Window の灰色**: 新しい `$lib/layout/tab-state`(`TAB_STATE_EVENT = 'tab_state'`・
 *   `canMoveTabToNewWindow`・`tabState`・`announceTabState`・`registerTabStateReporter`。契約は tab-state.acceptance.test.ts)。
 *   ページは `$effect` で `announceTabState(workspace.state, windowState.root)` を呼び(表のタブが変わるたび)、
 *   `registerTabStateReporter(() => ({ ws: workspace.state, rootUri: windowState.root }))` を 1 回(前面になったら報告し直す)。
 *   Rust 側(`listen_tab_state`)は acceptance_req76b.rs。押しても何も起きない守り(planMoveTabToNewWindow の null)はそのまま
 *
 * ## 判断の記録(test-writer 2026-12-02・追加分)
 * - 「Dashboard の間も DOM に残る」の判定は +page.svelte のソース走査(`<MainArea` を取り囲む Svelte のブロックが無い・取り囲む
 *   `<div hidden={…rootPicker.open…}>` がある)。+page.svelte を JSDOM にマウントする土台が無い(#888 の判断と同じ)。
 *   `hidden` 属性にしたのは MainArea の tab-panel と同じ流儀(`[hidden] { display: none }`)
 * - 隠す式は `rootPicker.open` を含むことだけを縛る(`hidden={rootPicker.open}` を推奨。派生の名前は縛らない)
 * - フォーカスの配線は `$effect` 1 つに縛った(`activateTab`・`openNewTerminalTab`・Dashboard を閉じる受け口の 3 か所に散らす
 *   代案は、契機が増えるたびに漏れるので採らない)。`$effect` の中で `.focus(` と `rootPicker.open` と `activeTabId` を読むことを見る
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CJK } from '$lib/cjk.testkit';

const SRC = resolve(__dirname, '../..');
const read = (rel: string) => readFileSync(resolve(SRC, rel), 'utf-8');
const page = () => withoutComments(read('routes/+page.svelte'));
const mainArea = () => withoutComments(read('components/layout/MainArea.svelte'));
const tabStrip = () => withoutComments(read('components/layout/TabStrip.svelte'));
const store = () => withoutComments(read('stores/workspace.svelte.ts'));
const closeWindow = () => withoutComments(read('lib/close-window.ts'));

/** コメント(`//`・`/* … *\/`・`<!-- … -->`)を落とす。URL の `://` は残す。 */
function withoutComments(src: string): string {
	return src
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/(^|[^:'"`])\/\/[^\n]*/gm, '$1');
}

/** `from` の位置の `open` に対応する閉じ括弧まで。 */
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

/** `<Name …>` の開始タグを全部(`<NameX` は除く)。属性の `{…}` の中の `>` は飛ばす。 */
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

/** `<MainArea …>` から `</MainArea>` まで。 */
function mainAreaBlock(src: string): string {
	const start = src.search(/<MainArea(?=[\s/>])/);
	const end = src.indexOf('</MainArea>', start);
	expect(start, '+page.svelte must place <MainArea').toBeGreaterThanOrEqual(0);
	expect(end, '+page.svelte must close </MainArea>').toBeGreaterThan(start);
	return src.slice(start, end);
}

/** タグの中の `attr={…}` の値(対応する閉じ波括弧まで)。無ければ null。 */
function attrValue(tag: string, attr: string): string | null {
	const at = tag.search(new RegExp(`\\b${attr}=\\{`));
	if (at < 0) return null;
	return balanced(tag, at, '{', '}');
}

const importsFrom = (src: string, names: string[], from: string) => {
	const re = new RegExp(`import\\s*\\{([^}]*)\\}\\s*from\\s*['"]${from.replace(/[$/.]/g, '\\$&')}['"]`, 'g');
	const imported = new Set<string>();
	for (const m of src.matchAll(re)) {
		for (const n of m[1].split(',')) {
			const name = n.trim().split(/\s+as\s+/).pop()?.trim();
			if (name) imported.add(name);
		}
	}
	for (const name of names) expect([...imported], `${from} must provide ${name}`).toContain(name);
};

// ---------------------------------------------------------------------------
// 読み替え 3 — File ▸ New Terminal Tab の受け口
// ---------------------------------------------------------------------------

describe('読み替え 3(契約2): File ▸ New Terminal Tab の受け口', () => {
	// 要件111 ステージ2 で改めた(2026-12-20・区分 A=仕様の変更に合わせる。根拠= req-111.md 契約9・19・AC-111-8・15: 種類 terminal の
	// タブを作る道はどの窓にも無い。呼び元の無くなった store の口を消す=判断の記録 ステージ1 の 21 の申し送り)。
	//   前: store は newTerminalTab(): TabId を持ち、tabs の newTerminalTab を当てて今の文書を外す
	//   後: store に newTerminalTab( が無く、tabs の newTerminalTab も import しない(tabs.ts の純関数はテストの素材として残してよい)
	test('store に newTerminalTab( は無く、tabs の newTerminalTab も import しない(要件111 契約9・19)', () => {
		const src = store();
		expect(src).not.toMatch(/import\s*\{[^}]*\bnewTerminalTab\b[^}]*\}\s*from\s*['"]\$lib\/layout\/tabs['"]/);
		expect(src, 'workspace.svelte.ts must not declare newTerminalTab(…)').not.toMatch(/\n\s*newTerminalTab\s*\(/);
	});

	// 要件111 ステージ1 で改めた(2026-12-18・仕様の変更に合わせる。根拠= req-111.md (e)・契約7・9・AC-111-6・8): File ▸ New Terminal Tab
	// (tmux を使わないターミナルを作る入口)は無くなり、File ▸ New Session… に替わった。
	//   前: +page.svelte が MENU_NEW_TERMINAL_TAB_EVENT を import して listen し、受け口が workspace.newTerminalTab( を呼ぶ
	//   後: +page.svelte は MENU_NEW_TERMINAL_TAB_EVENT を import も listen もせず、workspace.newTerminalTab( を呼ぶ所が無い
	//       (New Session… の受け口は sessions-panel.page-wiring.req111.acceptance.test.ts)。store の newTerminalTab() は上のとおり残す
	//       (ステージ2 で store の newTerminalTab() も消した=上のテスト)
	test('+page.svelte は MENU_NEW_TERMINAL_TAB_EVENT を listen せず、workspace.newTerminalTab( を呼ばない(要件111)', () => {
		const src = page();
		expect(src).not.toMatch(/\bMENU_NEW_TERMINAL_TAB_EVENT\b/);
		expect(src).not.toMatch(/workspace\.newTerminalTab\(/);
	});
});

// ---------------------------------------------------------------------------
// 読み替え 2・契約1 — 中身の描き方(kept・動的 import)
// ---------------------------------------------------------------------------

describe('読み替え 2・AC-76-23: terminal のタブの中身は MainArea の kept で、TerminalView は動的 import', () => {
	test('<MainArea> の中に {#snippet kept(…)} があり、kind === terminal のとき TerminalView を描く', () => {
		const block = mainAreaBlock(page());
		expect(block).toMatch(/\{#snippet kept\(/);
		expect(block).toMatch(/\.kind\s*===\s*['"]terminal['"]/);
		expect(block).toMatch(/<TerminalView(?=[\s/>])/);
	});

	test('TerminalView.svelte は import() で読む(静的な import は無い)。@xterm も静的に読まない', () => {
		const src = page();
		expect(src).toMatch(/import\(\s*['"][^'"]*TerminalView\.svelte['"]\s*\)/);
		expect(src.split('\n').filter((l) => /^\s*import\b.*(TerminalView|@xterm\/)/.test(l))).toEqual([]);
	});

	test('<TerminalView> は zoom・onClose・onBell・onStarted を受ける。onClose はそのタブを閉じ、onBell は ringBell', () => {
		const tags = openingTags(page(), 'TerminalView');
		expect(tags.length).toBeGreaterThanOrEqual(1);
		for (const tag of tags) {
			for (const attr of ['zoom', 'onClose', 'onBell', 'onStarted']) {
				expect(tag, `TerminalView must take ${attr}`).toMatch(new RegExp(`\\b${attr}=`));
			}
			expect(attrValue(tag, 'onClose')).toContain('workspace.close(');
			expect(attrValue(tag, 'onBell')).toContain('ringBell(');
		}
	});

	test('MainArea・TabStrip・store は TerminalView / @xterm を import しない', () => {
		for (const [name, src] of [
			['MainArea.svelte', mainArea()],
			['TabStrip.svelte', tabStrip()],
			['workspace.svelte.ts', store()],
		] as const) {
			expect(src, name).not.toMatch(/TerminalView|@xterm\//);
		}
	});
});

// ---------------------------------------------------------------------------
// 契約10 — ベルの印の配線
// ---------------------------------------------------------------------------

describe('契約10 ベルの印: ringBell / clearBell を使い、印の集合を MainArea → TabStrip へ渡す', () => {
	test('+page.svelte は ringBell と clearBell を $lib/layout/terminal-tabs から使い、表のタブが変わったら clearBell(…, workspace.activeTabId)', () => {
		const src = page();
		importsFrom(src, ['ringBell', 'clearBell'], '$lib/layout/terminal-tabs');
		expect(src).toMatch(/clearBell\([^)]*workspace\.activeTabId/);
	});

	test('<MainArea bells=…> を渡す', () => {
		const [tag] = openingTags(page(), 'MainArea');
		expect(tag).toBeDefined();
		expect(tag).toMatch(/\bbells=/);
	});

	test('MainArea.svelte は bells を受け、TabStrip の各タブに bell を渡す', () => {
		const src = mainArea();
		expect(src).toMatch(/\bbells\b/);
		expect(src).toMatch(/\bbell\s*:/);
	});

	test('TabStrip.svelte は bell を受けて tab-bell を描く(data-testid="tab-bell-{id}"・英語の aria-label)', () => {
		const src = tabStrip();
		expect(src).toMatch(/\bbell\??\s*:\s*boolean/);
		expect(src).toContain('data-testid="tab-bell-{tab.id}"');
		expect(src).toMatch(/class="tab-bell"/);
		const aria = src.match(/class="tab-bell"[^>]*aria-label="([^"]*)"/) ?? src.match(/aria-label="([^"]*)"[^>]*class="tab-bell"/);
		expect(aria, 'tab-bell has an aria-label').not.toBeNull();
		expect(CJK.test(aria![1])).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// AC-76-21 — 閉じる確認の配線
// ---------------------------------------------------------------------------

describe('AC-76-21 閉じる確認: タブを閉じる経路はターミナル → 未保存の順、窓は handleCloseRequestedWithTerminals', () => {
	test('closeTabsConfirmed は confirmClosingTerminals(terminalTabs(…)) を documentsNeedingConfirmation より前に通す', () => {
		const src = page();
		importsFrom(src, ['confirmClosingTerminals'], '$lib/terminal-close');
		importsFrom(src, ['terminalTabs'], '$lib/layout/tabs');
		const body = functionBody(src, 'closeTabsConfirmed');
		expect(body, '+page.svelte must keep async function closeTabsConfirmed(tabIds)').not.toBeNull();
		const terminal = body!.indexOf('confirmClosingTerminals(');
		const unsaved = body!.indexOf('documentsNeedingConfirmation(');
		expect(terminal, 'closeTabsConfirmed calls confirmClosingTerminals').toBeGreaterThanOrEqual(0);
		expect(unsaved, 'closeTabsConfirmed still calls documentsNeedingConfirmation').toBeGreaterThanOrEqual(0);
		expect(terminal, 'terminal first, unsaved second').toBeLessThan(unsaved);
		expect(body).toContain('terminalTabs(');
	});

	test("実行中かは invoke('terminal_busy', { id }) で聞く", () => {
		expect(page()).toMatch(/invoke(<[^>]*>)?\(\s*['"]terminal_busy['"]\s*,\s*\{\s*id\b/);
	});

	test('onCloseRequested には handleCloseRequestedWithTerminals(event, appWindow, …, handleCloseRequested) を渡す', () => {
		const src = page();
		importsFrom(src, ['handleCloseRequestedWithTerminals'], '$lib/terminal-close');
		importsFrom(src, ['handleCloseRequested'], '$lib/close-window');
		const at = src.indexOf('.onCloseRequested(');
		expect(at).toBeGreaterThanOrEqual(0);
		const args = balanced(src, at);
		expect(args).toContain('handleCloseRequestedWithTerminals(');
		expect(args).toMatch(/\bhandleCloseRequested\b(?!WithTerminals)/);
		expect(args).toContain('appWindow');
	});

	test('close-window.ts は無改変(handleCloseRequested(event, appWindow) のまま・ターミナルを知らない)', () => {
		const src = closeWindow();
		expect(src).toMatch(/export async function handleCloseRequested\(/);
		expect(src).toContain('documentsNeedingConfirmation(');
		expect(src).not.toMatch(/terminal/i);
	});
});

// ---------------------------------------------------------------------------
// 2026-12-02 の追加基準 — Dashboard の間もターミナルを持ち続ける / 表になったターミナルにフォーカス
// ---------------------------------------------------------------------------

/** 位置 `at` を取り囲む Svelte のブロック(`{#if}` / `{#each}` / `{#snippet}` / `{#key}` / `{#await}`)。内側が末尾。 */
type Block = { opener: string; branch: string | null };
function enclosingBlocks(src: string, at: number): Block[] {
	const stack: Block[] = [];
	const re = /\{(#(if|each|snippet|key|await)\b[^}]*\}|\/(if|each|snippet|key|await)\}|:(else|then|catch)\b[^}]*\})/g;
	for (const m of src.matchAll(re)) {
		const pos = m.index ?? 0;
		if (pos >= at) break;
		const token = m[0];
		if (token.startsWith('{#')) stack.push({ opener: token, branch: null });
		else if (token.startsWith('{/')) stack.pop();
		else if (stack.length > 0) stack[stack.length - 1].branch = token;
	}
	return stack;
}

/** `<Name …>` の開始タグを位置つきで全部。 */
function openingTagsAt(src: string, name: string): { at: number; tag: string }[] {
	const out: { at: number; tag: string }[] = [];
	const re = new RegExp(`<${name}(?=[\\s/>])`, 'g');
	for (const m of src.matchAll(re)) {
		const start = m.index ?? 0;
		let depth = 0;
		for (let i = start; i < src.length; i++) {
			const c = src[i];
			if (c === '{') depth++;
			else if (c === '}') depth = Math.max(0, depth - 1);
			else if (c === '>' && depth === 0) {
				out.push({ at: start, tag: src.slice(start, i + 1) });
				break;
			}
		}
	}
	return out;
}

/** 位置 `at` の `<div …>` に対応する `</div>` の位置(自己閉じなら開始タグの終わり)。 */
function divCloseAt(src: string, at: number, tag: string): number {
	if (tag.endsWith('/>')) return at + tag.length;
	let depth = 0;
	const re = /<div(?=[\s/>])|<\/div\s*>/g;
	re.lastIndex = at;
	for (const m of src.matchAll(re)) {
		const pos = m.index ?? 0;
		if (pos < at) continue;
		if (m[0].startsWith('</')) {
			depth--;
			if (depth === 0) return pos;
		} else depth++;
	}
	throw new Error(`unclosed <div at ${at}`);
}

/** `<MainArea` を取り囲む `<div …>` の開始タグ(外側から)。 */
function divsEnclosingMainArea(src: string): string[] {
	const start = src.search(/<MainArea(?=[\s/>])/);
	const end = src.indexOf('</MainArea>', start);
	expect(start).toBeGreaterThanOrEqual(0);
	return openingTagsAt(src, 'div')
		.filter(({ at, tag }) => at < start && divCloseAt(src, at, tag) > end)
		.map(({ tag }) => tag);
}

/** `$effect(…)` / `$effect.pre(…)` の呼び出し(対応する閉じ括弧まで)を全部。 */
function effectCalls(src: string): string[] {
	const out: string[] = [];
	for (const m of src.matchAll(/\$effect(\.pre)?\s*\(/g)) out.push(balanced(src, m.index ?? 0));
	return out;
}

const keptSnippet = (src: string) => {
	const block = mainAreaBlock(src);
	const at = block.search(/\{#snippet kept\(/);
	expect(at, '<MainArea> must carry {#snippet kept(').toBeGreaterThanOrEqual(0);
	const end = block.indexOf('{/snippet}', at);
	expect(end).toBeGreaterThan(at);
	return block.slice(at, end);
};

describe('新基準(2026-12-02): Dashboard を開いてもターミナルは終わらない=MainArea(kept の枠)は Dashboard の間も DOM に残る', () => {
	test('<MainArea …> は {#if …} などどのブロックの中にもない(rootPicker.open の {:else} 側から出す)', () => {
		const src = page();
		const at = src.search(/<MainArea(?=[\s/>])/);
		expect(at).toBeGreaterThanOrEqual(0);
		const blocks = enclosingBlocks(src, at);
		expect(
			blocks.map((b) => `${b.opener}${b.branch ? ` ${b.branch}` : ''}`),
			'<MainArea> must not sit inside any {#if}/{#each}/{#snippet} block (it stays mounted while the Dashboard is open)'
		).toEqual([]);
	});

	test('<MainArea …> を取り囲む <div> のどれかが hidden={…rootPicker.open…} で、Dashboard の間は隠す', () => {
		const divs = divsEnclosingMainArea(page());
		const hiding = divs.filter((tag) => /\bhidden=\{[^}]*rootPicker\.open[^}]*\}/.test(tag));
		expect(hiding, `one of the <div>s around <MainArea> must carry hidden={…rootPicker.open…}: ${divs.join('\n')}`).not.toEqual([]);
	});

	test('<Dashboard …> は今までどおり rootPicker.open の {#if} の中(Dashboard 自体は持ち続けない)', () => {
		const src = page();
		const at = src.search(/<Dashboard(?=[\s/>])/);
		expect(at).toBeGreaterThanOrEqual(0);
		const blocks = enclosingBlocks(src, at);
		const inOpen = blocks.some(
			(b) =>
				(/^\{#if\s+rootPicker\.open\s*\}$/.test(b.opener) && b.branch === null) ||
				(/^\{#if\s+!\s*rootPicker\.open\s*\}$/.test(b.opener) && b.branch === '{:else}')
		);
		expect(inOpen, `<Dashboard> must be rendered only while rootPicker.open: ${blocks.map((b) => b.opener).join(' > ')}`).toBe(true);
	});

	test('kept の snippet の中で rootPicker を見ない(Dashboard の間に TerminalView を外さない → terminal_kill を呼ばない)', () => {
		const snippet = keptSnippet(page());
		expect(snippet).not.toMatch(/rootPicker/);
		expect(snippet).toMatch(/<TerminalView(?=[\s/>])/);
	});

	test('MainArea.svelte は表でない keepsMounted の枠に kept を描いたまま(hidden)で、枠を {#if} で外さない', () => {
		const src = mainArea();
		const panel = src.search(/data-testid="tab-panel-\{tab\.id\}"/);
		expect(panel).toBeGreaterThanOrEqual(0);
		const blocks = enclosingBlocks(src, panel).map((b) => b.opener);
		expect(blocks.filter((o) => o.startsWith('{#if'))).toEqual([]);
		expect(src).toMatch(/\{#if keepsMounted\(tab\.content\)\}\s*\{@render kept\?\.\(/);
	});
});

describe('新基準(2026-12-02): ターミナルのタブが表になったら、そのターミナルにフォーカス(開いたとき・切り替えたとき・Dashboard から戻ったとき)', () => {
	test('<TerminalView …> は bind:this={…} で実体を受ける', () => {
		const tags = openingTags(page(), 'TerminalView');
		expect(tags.length).toBeGreaterThanOrEqual(1);
		for (const tag of tags) expect(tag, 'TerminalView must be bound with bind:this').toMatch(/\bbind:this=\{/);
	});

	test('$effect の 1 つが、表のタブ(workspace.activeTabId)と rootPicker.open を読んで .focus() を呼ぶ', () => {
		const effects = effectCalls(page());
		const focusing = effects.filter((e) => /\.focus\(\)/.test(e));
		expect(focusing.length, '+page.svelte must focus the terminal from an $effect').toBeGreaterThanOrEqual(1);
		const wired = focusing.filter((e) => /rootPicker\.open/.test(e) && /\bactiveTabId\b/.test(e));
		expect(
			wired.length,
			`the focusing $effect must depend on rootPicker.open and the active tab (workspace.activeTabId):\n${focusing.join('\n---\n')}`
		).toBeGreaterThanOrEqual(1);
	});

	test('TerminalView.svelte は export function focus() を持つ(部品の口。振る舞いは TerminalView.focus.wiring.test.ts)', () => {
		const src = withoutComments(read('components/TerminalView.svelte'));
		expect(src).toMatch(/export\s+function\s+focus\s*\(\s*\)/);
	});
});

// ---------------------------------------------------------------------------
// reviewer 照合 1 回目(2026-12-02)の決定 — P2-1 Go to Path / P3-1 Window ▸ Move Tab to New Window の灰色
// ---------------------------------------------------------------------------

describe('契約1(P2-1): 表が terminal のとき Go to Path は右隣に空のタブを作って表にし、そこでバーを開く', () => {
	test('handleMenuGoTo(と、そこから呼ぶ関数)は keepsMounted / terminal の表のタブで newEmptyTab を当ててから goToOpen = true', () => {
		const src = page();
		const body = functionBody(src, 'handleMenuGoTo');
		expect(body, '+page.svelte must keep handleMenuGoTo(').not.toBeNull();
		const text = handlerText(src, body!);
		expect(text, 'the Go to Path handler must tell a terminal (keepsMounted) tab apart').toMatch(/keepsMounted\(|\.kind\s*===\s*['"]terminal['"]/);
		expect(text, 'the Go to Path handler must open an empty tab next to the terminal').toMatch(/newEmptyTab\(/);
		const open = text.search(/goToOpen\s*=\s*true/);
		const newTab = text.search(/newEmptyTab\(/);
		expect(open, 'handleMenuGoTo still opens the bar').toBeGreaterThanOrEqual(0);
		expect(newTab, 'the empty tab is made before the bar opens').toBeLessThan(open);
		// root の無い窓(Dashboard)では何もしない(要件60 契約①)はそのまま
		expect(body).toMatch(/rootPicker\.open/);
		expect(body).toMatch(/windowState\.root/);
	});

	test('空のタブを作る道は store の newEmptyTab(New Tab と同じ)で、terminal のタブは閉じない', () => {
		const src = page();
		const text = handlerText(src, functionBody(src, 'handleMenuGoTo')!);
		expect(text).toMatch(/workspace\.newEmptyTab\(/);
		expect(text).not.toMatch(/workspace\.close\(|closeTab\(/);
	});
});

describe('読み替え 4(P3-1): Window ▸ Move Tab to New Window は、表のタブが terminal の窓が前面なら灰色(窓が tab_state を報告する)', () => {
	test("+page.svelte は announceTabState と registerTabStateReporter を '$lib/layout/tab-state' から import する", () => {
		importsFrom(page(), ['announceTabState', 'registerTabStateReporter'], '$lib/layout/tab-state');
	});

	test('$effect の 1 つが workspace の状態を読んで announceTabState(…) を呼ぶ(表のタブが変わるたびに報告)', () => {
		const effects = effectCalls(page()).filter((e) => /announceTabState\(/.test(e));
		expect(effects.length, '+page.svelte must announce the tab state from an $effect').toBeGreaterThanOrEqual(1);
		expect(effects.some((e) => /workspace\.(state|activeTabId)/.test(e)), `the announcing $effect must read the workspace:\n${effects.join('\n---\n')}`).toBe(true);
		expect(effects.some((e) => /windowState\.root/.test(e)), 'the announcing $effect passes the root (planMoveTabToNewWindow needs it)').toBe(true);
	});

	test('registerTabStateReporter(…) を 1 回呼ぶ(前面になったら報告し直す=spectrum と同じ流儀)', () => {
		const src = page();
		expect(src.match(/registerTabStateReporter\(/g)?.length ?? 0).toBe(1);
	});

	test("押しても何も起きない守りはそのまま: Move Tab の受け口は planMoveTabToNewWindow の null で抜ける", () => {
		const src = page();
		const text = handlerText(src, listenArgs(src, 'MENU_MOVE_TAB_TO_NEW_WINDOW_EVENT'));
		expect(text).toContain('planMoveTabToNewWindow(');
		expect(text).toMatch(/===\s*null\)\s*return|if\s*\(\s*!plan\s*\)\s*return/);
	});
});
