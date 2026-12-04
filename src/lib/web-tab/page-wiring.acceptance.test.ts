/**
 * 要件93(リモートリポジトリの Web ページを Main Area のタブで表示する)段階1 の受け入れテスト — 配線
 * (docs/requirements/req-93.md・2026-12-03。unit プロジェクト。ソースの文字列の走査=html-link.page-wiring.acceptance.test.ts と同じ家風)
 *
 * 見る AC: **AC-93-7**(表の `web` の行が Main Area に描かれる=契約1 の 1・契約5 の帯)・**AC-93-9**(見せる・隠すの純関数が
 * ページで使われる=契約8)・**AC-93-10**(3 つの入口の事象を窓が受ける・Open on Web の計画が実行される・Print の灰色=契約2・7)・
 * 契約9 の 4(reload で前の子の Web ビューを壊す)。+page.svelte は runes の部品で `listen` の購読を単体で起こせないため、
 * 名前の存在と置き場だけを読む。要件が言っていない作りの細部(変数名・関数の分け方)は固定しない。
 *
 * ## 実装が満たす口(test-writer 決定 2026-12-03)
 *
 * ```text
 * src/components/WebTabView.svelte(試作のまま。契約5 の帯 + 子の Web ビューの矩形の下敷き)
 *   role="toolbar" の帯に Back / Forward / Reload / Stop / Open Local File / Open in Browser(title か文字)と URL の <input>
 *   export function openFind()(契約7 の 2: Edit ▸ Find で帯の下の検索の欄)・export function focusUrl()(契約2 の 3)
 * src/routes/+page.svelte
 *   import WebTabView from '../components/WebTabView.svelte'
 *   {#snippet kept(tab …)} の中で tab.content.kind === 'web' のとき <WebTabView …>
 *   '$lib/web-tab/visibility' の webViewVisibility(…) で各 Web ビューの見せる / 隠すを決める
 *   '$lib/web-tab/menu' の MENU_OPEN_REPOSITORY_ON_WEB_EVENT / MENU_OPEN_FILE_ON_WEB_EVENT / MENU_OPEN_URL_EVENT を listen(…) し、
 *   announceWebMenuState(…) で Rust へ報告する
 *   listen(MENU_FIND_EVENT, …) の中で Web のタブが表なら帯の検索へ('web' を見る)・zoomTarget の $derived に 'web'(契約7 の 1)
 *   printAvailable = $derived(isPrintAvailable(windowState.currentDocument, rootPicker.open)) のまま(Web のタブが表 → 文書が無い → Print 灰色)
 *   workspace.newWebTab(…) / workspace.updateWebTab(…) を呼ぶ
 * src/stores/workspace.svelte.ts   newWebTab(url) は newWebTabIn(…) の後に windowState.clearDocument()・updateWebTab は updateWebTabIn(…)
 * src/stores/context-menu.svelte.ts   buildContextMenu(entry, openDocUri, pinned, webOpenable) の 4 引数
 * src/components/ContextMenu.svelte   action.command === 'open-on-web' を扱う(新しい Web のタブへ)
 * +page.svelte ∪ src/lib/web-tab/*.ts ∪ WebTabView.svelte   'web_tab_reset_window' を呼ぶ(契約9 の 4: reload で前の子を壊す)。試作専用の
 *   'web_tab_spike_config' / 'dev_ipc_probe' / VELLIS_SPIKE は src/ のどこにも無い
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-03)
 * - Print の灰色は既存の経路(`isPrintAvailable(null, …) === false`)で足りると判断し、新しい報告には入れない。ここで
 *   `isPrintAvailable(null, false) === false` と +page.svelte の式が今のままであることを固定する
 * - `webViewVisibility` の答えを WebTabView に渡す形(prop の名前)は固定しない(試作は `active` と `covered` の 2 つ)
 *
 * @vitest-environment jsdom
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test, vi } from 'vitest';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn() }));
vi.mock('$lib/events', () => ({ listen: vi.fn() }));

import { isPrintAvailable } from '$lib/print-html';

const REPO_ROOT = resolve(__dirname, '../../..');

function read(rel: string): string {
	return readFileSync(resolve(REPO_ROOT, rel), 'utf8');
}

function readOptional(rel: string): string {
	return existsSync(resolve(REPO_ROOT, rel)) ? read(rel) : '';
}

/** コメント(`//`・`/* *\/`・`<!-- -->`)を落とす(文字列の中の `//` は `://` だけ残す素朴な落とし方)。 */
function stripComments(source: string): string {
	return source
		.replace(/<!--[\s\S]*?-->/g, ' ')
		.replace(/\/\*[\s\S]*?\*\//g, ' ')
		.replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

function squash(s: string): string {
	return s.replace(/\s+/g, '');
}

/** `name(` の呼び出しの括弧の中(定義 `function name(` と import は除く)。括弧の対応は文字列を飛ばして数える。 */
function callArgs(code: string, name: string): string[] {
	const out: string[] = [];
	const re = new RegExp(`(?<![\\w$.])${name.replace(/[$]/g, '\\$')}\\s*(?:<[^()]*?>)?\\(`, 'g');
	for (const m of code.matchAll(re)) {
		const idx = m.index ?? 0;
		const before = code.slice(Math.max(0, idx - 40), idx);
		if (/function\s+$/.test(before) || /\bimport\b[^;]*$/.test(before)) continue;
		const open = idx + m[0].length - 1;
		let depth = 0;
		let quote: string | null = null;
		for (let i = open; i < code.length; i += 1) {
			const c = code[i];
			if (quote !== null) {
				if (c === '\\') i += 1;
				else if (c === quote) quote = null;
				continue;
			}
			if (c === "'" || c === '"' || c === '`') quote = c;
			else if (c === '(' || c === '[' || c === '{') depth += 1;
			else if (c === ')' || c === ']' || c === '}') {
				depth -= 1;
				if (depth === 0) {
					out.push(code.slice(open + 1, i));
					break;
				}
			}
		}
	}
	return out;
}

/** 呼び出しの括弧の中を、入れ子の外の `,` で分ける。 */
function splitTopLevel(args: string): string[] {
	const parts: string[] = [];
	let depth = 0;
	let quote: string | null = null;
	let cur = '';
	for (let i = 0; i < args.length; i += 1) {
		const c = args[i];
		if (quote !== null) {
			cur += c;
			if (c === '\\') {
				cur += args[i + 1] ?? '';
				i += 1;
			} else if (c === quote) quote = null;
			continue;
		}
		if (c === "'" || c === '"' || c === '`') quote = c;
		else if (c === '(' || c === '[' || c === '{') depth += 1;
		else if (c === ')' || c === ']' || c === '}') depth -= 1;
		if (c === ',' && depth === 0) {
			parts.push(cur.trim());
			cur = '';
			continue;
		}
		cur += c;
	}
	if (cur.trim().length > 0) parts.push(cur.trim());
	return parts;
}

/** 名前付きの関数・メソッドの本体(`name(` の後の最初の `{` から対応する `}` まで)。 */
function methodBody(code: string, name: string): string {
	const re = new RegExp(`(?<![\\w$.])(?:async\\s+)?${name}\\s*\\([^)]*\\)[^{;]*\\{`);
	const m = re.exec(code);
	if (!m) return '';
	const open = (m.index ?? 0) + m[0].length - 1;
	let depth = 0;
	for (let i = open; i < code.length; i += 1) {
		const c = code[i];
		if (c === '{') depth += 1;
		else if (c === '}') {
			depth -= 1;
			if (depth === 0) return code.slice(open + 1, i);
		}
	}
	return '';
}

function listDir(rel: string): string[] {
	const dir = resolve(REPO_ROOT, rel);
	return existsSync(dir) ? readdirSync(dir).map((f) => `${rel}/${f}`) : [];
}

const page = stripComments(read('src/routes/+page.svelte'));
const webTabView = stripComments(readOptional('src/components/WebTabView.svelte'));
const workspaceStore = stripComments(read('src/stores/workspace.svelte.ts'));
const contextMenuStore = stripComments(read('src/stores/context-menu.svelte.ts'));
const contextMenuComponent = stripComments(read('src/components/ContextMenu.svelte'));
const webTabLib = listDir('src/lib/web-tab')
	.filter((f) => f.endsWith('.ts') && !f.includes('.test.'))
	.map((f) => stripComments(read(f)))
	.join('\n');

describe('AC-93-7 Web のタブの中身が Main Area に描かれる(契約1 の 1・契約5)', () => {
	test('WebTabView.svelte がある: 帯の部品と検索・URL の欄の口', () => {
		expect(webTabView, 'src/components/WebTabView.svelte').not.toBe('');
		expect(webTabView).toMatch(/role="toolbar"/);
		for (const label of ['Back', 'Forward', 'Reload', 'Stop', 'Open Local File', 'Open in Browser']) {
			expect(webTabView, label).toMatch(new RegExp(`(title|aria-label)="${label}"|>\\s*${label}\\s*<`));
		}
		expect(webTabView).toMatch(/<input\b/);
		expect(webTabView).toMatch(/export\s+(async\s+)?function\s+openFind\s*\(/);
		expect(webTabView).toMatch(/export\s+(async\s+)?function\s+focusUrl\s*\(/);
	});

	test('+page.svelte は kept の snippet で kind === web のとき WebTabView を描く', () => {
		expect(page).toMatch(/import\s+WebTabView\s+from\s+'\.\.\/components\/WebTabView\.svelte'/);
		const start = page.indexOf('{#snippet kept(');
		expect(start, '{#snippet kept(').toBeGreaterThanOrEqual(0);
		const end = page.indexOf('{/snippet}', start);
		expect(end).toBeGreaterThan(start);
		const kept = page.slice(start, end);
		expect(squash(kept)).toContain("tab.content.kind==='web'");
		expect(kept).toContain('<WebTabView');
		expect(squash(kept)).toContain("tab.content.kind==='terminal'");
	});

	test('store の newWebTab は右隣に作って文書の表示を外す・updateWebTab は純関数に委ねる', () => {
		const body = methodBody(workspaceStore, 'newWebTab');
		expect(body, 'workspace.svelte.ts newWebTab(url)').not.toBe('');
		expect(body).toContain('newWebTabIn(');
		expect(body).toContain('windowState.clearDocument()');
		expect(methodBody(workspaceStore, 'updateWebTab')).toContain('updateWebTabIn(');
		expect(page).toContain('workspace.newWebTab(');
		expect(page).toContain('workspace.updateWebTab(');
	});
});

describe('AC-93-9 見せる・隠すの純関数がページで使われる(契約8)', () => {
	test('+page.svelte は $lib/web-tab/visibility の webViewVisibility を使う', () => {
		expect(page).toMatch(/from\s+'\$lib\/web-tab\/visibility'/);
		expect(callArgs(page, 'webViewVisibility').length).toBeGreaterThanOrEqual(1);
	});
});

describe('AC-93-10 入口の事象・報告・Print(契約2・7)', () => {
	test('3 つの入口の事象を listen する', () => {
		expect(page).toMatch(/from\s+'\$lib\/web-tab\/menu'/);
		const listened = callArgs(page, 'listen').map((a) => splitTopLevel(a)[0]);
		for (const event of ['MENU_OPEN_REPOSITORY_ON_WEB_EVENT', 'MENU_OPEN_FILE_ON_WEB_EVENT', 'MENU_OPEN_URL_EVENT']) {
			expect(listened, event).toContain(event);
		}
	});

	test('窓の報告(web_menu_state)を Rust へ送る', () => {
		expect(callArgs(page, 'announceWebMenuState').length).toBeGreaterThanOrEqual(1);
		expect(webTabLib).toContain('WEB_MENU_STATE_EVENT');
		expect(webTabLib).toMatch(/\.emit\(\s*WEB_MENU_STATE_EVENT/);
	});

	test('Edit ▸ Find は Web のタブが表なら帯の検索へ(契約7 の 2)・倍率の対象に Web のタブ(契約7 の 1)', () => {
		const find = callArgs(page, 'listen').find((a) => splitTopLevel(a)[0] === 'MENU_FIND_EVENT');
		expect(find, 'listen(MENU_FIND_EVENT, …)').toBeDefined();
		expect(find).toContain("'web'");
		expect(find).toMatch(/openFind\(\)/);
		const zoom = callArgs(page, '$derived').find((a) => a.includes("'web'") && /isZoomTarget\(/.test(a));
		expect(zoom, "zoomTarget = $derived(… kind === 'web' …)").toBeDefined();
	});

	test('Print は今の経路で灰色になる: 文書が無ければ使えない・+page.svelte の式はそのまま', () => {
		expect(isPrintAvailable(null, false)).toBe(false);
		expect(isPrintAvailable(undefined, false)).toBe(false);
		expect(isPrintAvailable({ uri: 'file:///Users/x/a.md' }, false)).toBe(true);
		expect(squash(page)).toContain('printAvailable=$derived(isPrintAvailable(windowState.currentDocument,rootPicker.open))');
	});

	test('ツリーの右クリックの Open on Web: store は 4 引数で buildContextMenu を呼び、部品は open-on-web の計画を扱う', () => {
		const calls = callArgs(contextMenuStore, 'buildContextMenu');
		expect(calls.length).toBeGreaterThanOrEqual(1);
		for (const call of calls) {
			expect(splitTopLevel(call), call).toHaveLength(4);
		}
		expect(squash(contextMenuComponent)).toContain("action.command==='open-on-web'");
	});
});

describe('契約9 の 3 Move Tab to New Window(2026-12-04 照合で固定): 新しい窓へ URL を渡し、新しい窓はそれで Web のタブを開く', () => {
	test('moveTabToNewWindow は計画の url を new_window の webUrl で渡す', () => {
		const body = methodBody(page, 'moveTabToNewWindow');
		expect(body, '+page.svelte moveTabToNewWindow(tabId)').not.toBe('');
		expect(body).toContain('planMoveTabToNewWindow(');
		expect(body).toContain("'new_window'");
		const call = callArgs(body, 'invoke').find((a) => a.includes("'new_window'"));
		expect(call, "invoke('new_window', { … })").toBeDefined();
		expect(squash(call ?? '')).toContain('webUrl:');
		expect(call).toMatch(/plan\.url/);
	});

	test('新しい窓は init_window の web_url で Web のタブを開く', () => {
		const at = page.indexOf('init.web_url');
		expect(at, '+page.svelte reads init.web_url').toBeGreaterThanOrEqual(0);
		const after = page.slice(at);
		expect(after).toMatch(/newWebTab\(/);
		const typeAt = page.indexOf('type InitWindowResponse');
		expect(typeAt).toBeGreaterThanOrEqual(0);
		const typeBody = page.slice(typeAt, page.indexOf('};', typeAt));
		expect(squash(typeBody)).toMatch(/web_url:string\|null/);
	});
});

describe('契約9 の 4・試作専用の口', () => {
	test('reload のとき前の子の Web ビューを壊す command を呼ぶ', () => {
		const union = `${page}\n${webTabLib}\n${webTabView}`;
		expect(union).toContain("'web_tab_reset_window'");
	});

	test('試作専用の名前は src/ に無い', () => {
		const files: string[] = [];
		const walk = (rel: string) => {
			for (const f of listDir(rel)) {
				const abs = resolve(REPO_ROOT, f);
				if (readdirSyncSafe(abs)) walk(f);
				else if (/\.(ts|svelte)$/.test(f) && !f.includes('.test.')) files.push(f);
			}
		};
		walk('src');
		for (const f of files) {
			const code = read(f);
			for (const spike of ['web_tab_spike_config', 'dev_ipc_probe', 'VELLIS_SPIKE']) {
				expect(code, `${f} must not contain ${spike}`).not.toContain(spike);
			}
		}
	});
});

function readdirSyncSafe(abs: string): boolean {
	try {
		readdirSync(abs);
		return true;
	} catch {
		return false;
	}
}
