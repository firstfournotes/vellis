/**
 * 要件76(ターミナル)ステージ2 周回3 の受け入れテスト — +page と store の配線(ソース走査。unit プロジェクト)
 * (docs/requirements/req-76.md「## ステージ2 の見直し(2026-12-08・由谷)」の 4〜6・8・AC-76-32・33・35 の配線)
 *
 * 純関数は `terminal-open-link.acceptance.test.ts`(開く)・`layout/terminal-tab.req76s2.acceptance.test.ts`(フォルダを持つタブ)・
 * `editor/line-position.acceptance.test.ts`(位置)、面は `components/CodeEditor.req76-reveal.wiring.test.ts`(行へ跳ぶ)、部品は
 * `components/TerminalView.req76s2.wiring.test.ts`(周回2)。ここは `+page.svelte` と `stores/workspace.svelte.ts` のつなぎ方を文字面で
 * 固定する(+page を JSDOM にマウントする土台が無い=terminal-tabs.page-wiring と同じ流儀)。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-09)
 * - store `src/stores/workspace.svelte.ts`: `openInTerminal(folder: string): TabId` を足す。中身は `newTerminalTab(): TabId` と同じ
 *   (`this.#leave(this.activeTabId)` → `$lib/layout/tabs` の `newTerminalTab(this.state, folder)` → `windowState.clearDocument()`)。
 *   `newTerminalTab(): TabId` の形は変えない
 * - `+page.svelte`:
 *   - Open in Terminal: `<ContextMenu … onOpenInTerminal={…}>` を渡す。受け口は root の無い窓(Dashboard)では何もせず
 *     (`windowState.root` / `rootPicker.open` を見る)、`workspace.openInTerminal(<フォルダの URI>)` を呼ぶ。ssh の root でも止めない
 *     (受け口に `file://`・`ssh://`・`isRemote` の判定を書かない。root の配下かは Rust が確かめる)
 *   - New Terminal Tab の受け口は今のまま `workspace.newTerminalTab()`(引数なし)
 *   (要件111 ステージ1・2 で改めた: New Terminal Tab は無くなり、Open in Terminal はどの root でも Terminal のセッション〔tmux〕を作る。
 *   store の openInTerminal・newTerminalTab は消す=req-111.md 契約9・19。下の AC-76-33 の節)
 *   - kept の terminal の分岐の `<TerminalView>` に `folder={tab.content.folder}`(tmux の分岐には渡さない)
 *   - terminal と tmux の両方の `<TerminalView>` に `rootUri={…windowState.root…}` と `onOpenLink={…}` を渡す
 *   - `onOpenLink` の受け口は `$lib/terminal-open-link` の `openTerminalLink(plan, deps)` を呼ぶ。deps は
 *     `rootUri: windowState.root`・`listDir`=`invoke('list_dir', { uri })`・`setChildEntries` / `getExpandedDirs` / `setExpandedDirs` /
 *     `selectTreeItem`=`windowState` の同名・`revealInTree`=`revealPanel('explorer')` → `tick` → `scrollTreeItemIntoView(uri)`・
 *     `openFile`=`openForDisplay(uri)` → 位置があれば `revealRequests.request(…)`(`../editor/reveal-requests.svelte`)→
 *     `workspace.openDocument(doc, 'new-tab')`・`newWindow`=`openInNewWindow({ command: 'new-window', path, root })`・
 *     `detectFileType`・`notify`=`alert`
 *   - リンクを開いても Go to バーは出さない(`goToOpen` を触らない)・ターミナルに書かない(`terminal_write` を呼ばない)
 *
 * ## 判断の記録(test-writer 2026-12-09)
 * - 受け口の文字面は、属性の式と、そこから呼ぶ・名指しする関数の本体(2 段まで)を合わせて見る。関数の分け方は縛らない
 * - 位置の頼み(`revealRequests.request`)と `openDocument` の順は縛らない(どちらも同じ流れの中なら、新しいタブの面はマウントの後に、
 *   既に開いているタブの面は頼みが来たときに跳ぶ=CodeEditor の側で固定)
 * - `openDocument` は `'new-tab'`(要件92 の開き方=既に開いていればそのタブを表に・無ければ今のタブの右。ターミナルは置き換えない)。
 *   `'replace'` だと今のタブが空のときに置き換わるのは同じだが、文書のタブが表のときに置き換えてしまう(見直し後の 4 は「今のタブの右」)
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SRC = resolve(__dirname, '..');
const read = (rel: string) => readFileSync(resolve(SRC, rel), 'utf-8');
const page = () => withoutComments(read('routes/+page.svelte'));
const store = () => withoutComments(read('stores/workspace.svelte.ts'));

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

/** `function name(` / `async function name(` / `const name = (…) =>` の本体。無ければ null。 */
function functionBody(src: string, name: string): string | null {
	const decl = src.search(new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`));
	if (decl >= 0) {
		const paren = src.indexOf('(', decl);
		const params = balanced(src, paren);
		const brace = src.indexOf('{', paren + params.length);
		return balanced(src, brace, '{', '}');
	}
	const arrow = src.search(new RegExp(`(?:const|let)\\s+${name}\\s*=\\s*(?:async\\s*)?\\(`));
	if (arrow >= 0) {
		const paren = src.indexOf('(', arrow);
		const params = balanced(src, paren);
		const rest = src.slice(paren + params.length);
		const m = /^\s*(?::[^=]*)?=>\s*/.exec(rest);
		if (!m) return null;
		const bodyAt = paren + params.length + m[0].length;
		if (src[bodyAt] === '{') return balanced(src, bodyAt, '{', '}');
		return src.slice(bodyAt, src.indexOf('\n', bodyAt));
	}
	return null;
}

const SKIP = new Set(['listen', 'void', 'await', 'if', 'for', 'while', 'invoke', 'return', 'async', 'function', 'const', 'let', 'new', 'tick', 'alert']);

/** 式の文字面と、そこから呼ぶ・名指しする関数の本体(`depth` 段まで)。 */
function expand(src: string, text: string, depth = 2): string {
	let out = text;
	let frontier = text;
	const seen = new Set<string>();
	for (let d = 0; d < depth; d++) {
		let next = '';
		for (const m of frontier.matchAll(/\b([A-Za-z_$][\w$]*)\b/g)) {
			const name = m[1] as string;
			if (SKIP.has(name) || seen.has(name)) continue;
			seen.add(name);
			const body = functionBody(src, name);
			if (body) next += `\n${body}`;
		}
		if (!next) break;
		out += next;
		frontier = next;
	}
	return out;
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

/** タグの中の `attr={…}` の値(対応する閉じ波括弧まで)。無ければ null。 */
function attrValue(tag: string, attr: string): string | null {
	const at = tag.search(new RegExp(`\\b${attr}=\\{`));
	if (at < 0) return null;
	return balanced(tag, at, '{', '}');
}

const importsFrom = (src: string, names: string[], from: string) => {
	const re = new RegExp(`import\\s*\\{([^}]*)\\}\\s*from\\s*['"]${from.replace(/[$/.+]/g, '\\$&')}['"]`, 'g');
	const imported = new Set<string>();
	for (const m of src.matchAll(re)) {
		for (const n of (m[1] as string).split(',')) {
			const name = n.trim().split(/\s+as\s+/).pop()?.trim();
			if (name) imported.add(name);
		}
	}
	for (const name of names) expect([...imported], `${from} must provide ${name}`).toContain(name);
};

/** terminal の分岐の <TerminalView>(tmux= を持たない方)と tmux の分岐の <TerminalView>。 */
function terminalViewTags(): { terminal: string; tmux: string } {
	const tags = openingTags(page(), 'TerminalView');
	const terminal = tags.filter((t) => !/\btmux=/.test(t));
	const tmux = tags.filter((t) => /\btmux=/.test(t));
	expect(terminal.length, 'terminal の分岐の <TerminalView> が 1 つ').toBe(1);
	expect(tmux.length, 'tmux の分岐の <TerminalView> が 1 つ').toBe(1);
	return { terminal: terminal[0] as string, tmux: tmux[0] as string };
}

/** onOpenLink の受け口の文字面(属性の式と、その先の関数の本体 2 段)。 */
function openLinkHandler(tag: string, depth = 3): string {
	const value = attrValue(tag, 'onOpenLink');
	expect(value, '<TerminalView> must take onOpenLink={…}').not.toBeNull();
	return expand(page(), value as string, depth);
}

// ---------------------------------------------------------------------------
// Open in Terminal の配線(AC-76-33・見直し後の 8)
// ---------------------------------------------------------------------------

describe('AC-76-33(見直し後の 8): Open in Terminal を押すとフォルダを持った terminal のタブが開き、TerminalView に folder が渡る', () => {
	// 要件111 ステージ2 で改めた(2026-12-20・区分 A=仕様の変更に合わせる。根拠= req-111.md 契約9・19・AC-111-8・15: 種類 terminal の
	// タブを作る道は ssh の root の窓にも無い。呼び元の無くなった store の口を消す=判断の記録 ステージ1 の 21 の申し送り)。
	//   前: store は openInTerminal(folder: string): TabId を持ち、tabs の newTerminalTab に folder を渡して今の文書を外す
	//   後: store に openInTerminal も newTerminalTab も無い(種類 terminal のタブを作る口が無い。tabs.ts の純関数 newTerminalTab は
	//       テストの素材として残してよい)
	test('store に openInTerminal( も newTerminalTab( も無い(種類 terminal のタブを作る口が無い=契約9・19)', () => {
		const src = store();
		expect(src, 'workspace.svelte.ts must not declare openInTerminal(…)').not.toMatch(/\n\s*openInTerminal\s*\(/);
		expect(src, 'workspace.svelte.ts must not declare newTerminalTab(…)').not.toMatch(/\n\s*newTerminalTab\s*\(/);
		expect(src, 'nor call the tabs.ts newTerminalTab').not.toMatch(/\bnewTerminalTab(In)?\(\s*this\.state/);
	});

	// 要件111 ステージ1 で改めた(2026-12-18・仕様の変更に合わせる。根拠= req-111.md 契約8・9・AC-111-7・8。ssh の root の分岐は loop-item の
	// 決定=ステージ1 では ssh の root の Open in Terminal だけ今のまま): Open in Terminal は、手元の root ではそのフォルダを作業のフォルダにした
	// Terminal のセッション(tmux)を作って開く。
	//   前: 受け口が workspace.openInTerminal(<フォルダの URI>) を呼ぶ(どの root でも)
	//   後: 受け口(openFolderInTerminal)は、手元の root では createSession('shell', folder)、ssh の root では今のまま
	//       workspace.openInTerminal(folder)。root の無い窓では何もしないのは同じ
	// 要件111 ステージ2 で改めた(2026-12-20・区分 A。根拠= req-111.md 契約19・AC-111-15: ssh の root の Open in Terminal も接続先の tmux)。
	//   前(ステージ1): 手元は createSession(shell, folder)・ssh の root は workspace.openInTerminal(…)
	//   後: どの root でも createSession('shell', folder)。workspace.openInTerminal( は無い
	test('+page の <ContextMenu> は onOpenInTerminal を受け、どの root でも createSession(shell, folder)(workspace.openInTerminal は無い)', () => {
		const tags = openingTags(page(), 'ContextMenu');
		expect(tags.length, '+page.svelte に <ContextMenu が 1 つ').toBe(1);
		const value = attrValue(tags[0] as string, 'onOpenInTerminal');
		expect(value, '<ContextMenu> must take onOpenInTerminal={…}').not.toBeNull();
		const text = expand(page(), value as string);
		expect(text).toMatch(/\bcreateSession\(\s*['"]shell['"]\s*,\s*folder\s*\)/);
		expect(text).not.toContain('workspace.openInTerminal(');
		expect(text, 'root の無い窓(Dashboard)では何もしない').toMatch(/windowState\.root|rootPicker\.open/);
	});

	// 要件111 ステージ1 で改めた(2026-12-18・仕様の変更に合わせる。根拠= 同上): 前= 受け口に scheme の判定を書かない(どの root でも
	// workspace.openInTerminal)・後= 受け口は ssh の root かどうかで分かれる(手元=tmux のセッション・ssh の root=今のターミナル)。
	// 手元の root の配下かは今のまま Rust(tmux_new_session の folder=new_session_cwd)が確かめるので、file:// の判定は書かない。
	// 要件111 ステージ2 で改めた(2026-12-20・区分 A。根拠= req-111.md 契約19・AC-111-15): 前(ステージ1)= ssh の root かどうかで分かれる
	// (ssh の判定が createSession より前)・後= 分かれない(ssh の root も手元も createSession('shell', folder)。root の配下かは Rust が
	// 確かめる=ssh の root は new_remote_session_cwd)。受け口に file:// も ssh:// の判定も書かない。
	test('Open in Terminal の受け口は root の種類で分かれない(file:// も ssh:// の判定も書かない。root の配下かは Rust が確かめる)', () => {
		const body = functionBody(page(), 'openFolderInTerminal');
		expect(body, '+page.svelte must keep openFolderInTerminal(folder)').not.toBeNull();
		expect(body).not.toMatch(/['"`]file:\/\/|isFileUri|startsWith\(\s*['"`]file/);
		expect(body, 'openFolderInTerminal no longer tells an ssh root apart').not.toMatch(/['"`]ssh:\/\/|startsWith\(\s*['"`]ssh|sshRootMachine\(|[Rr]emote/);
		expect(body).toMatch(/\bcreateSession\(\s*['"]shell['"]\s*,\s*folder\s*\)/);
	});

	// 要件111 ステージ1 で改めた(2026-12-18・仕様の変更に合わせる。根拠= req-111.md (e)・契約7・9・AC-111-6・8): File ▸ New Terminal Tab は無い。
	//   前: openNewTerminalTab が workspace.newTerminalTab() を呼ぶ・後: openNewTerminalTab は無く、+page に workspace.newTerminalTab( は無い
	test('New Terminal Tab の受け口(openNewTerminalTab)は無く、workspace.newTerminalTab( を呼ぶ所も無い(要件111)', () => {
		expect(functionBody(page(), 'openNewTerminalTab')).toBeNull();
		expect(page()).not.toMatch(/workspace\.newTerminalTab\(/);
	});

	test('terminal の分岐の <TerminalView> は folder={tab.content.folder}。tmux の分岐には folder を渡さない', () => {
		const { terminal, tmux } = terminalViewTags();
		expect(attrValue(terminal, 'folder'), 'terminal の <TerminalView> must take folder={…}').not.toBeNull();
		expect(attrValue(terminal, 'folder')).toMatch(/tab\.content\.folder/);
		expect(tmux).not.toMatch(/\bfolder=/);
	});
});

// ---------------------------------------------------------------------------
// リンクの開き先の配線(AC-76-32・見直し後の 4〜6)
// ---------------------------------------------------------------------------

describe('AC-76-32(見直し後の 4〜6): terminal と tmux の <TerminalView> に rootUri と onOpenLink を渡し、openTerminalLink で開く', () => {
	test('+page は openTerminalLink を $lib/terminal-open-link から import する', () => {
		importsFrom(page(), ['openTerminalLink'], '$lib/terminal-open-link');
	});

	test('両方の <TerminalView> が rootUri={…windowState.root…} を受ける', () => {
		const { terminal, tmux } = terminalViewTags();
		for (const [name, tag] of [
			['terminal', terminal],
			['tmux', tmux],
		] as const) {
			const value = attrValue(tag, 'rootUri');
			expect(value, `${name} の <TerminalView> must take rootUri={…}`).not.toBeNull();
			expect(value, name).toContain('windowState.root');
		}
	});

	test('両方の <TerminalView> の onOpenLink が openTerminalLink(…) を呼ぶ', () => {
		const { terminal, tmux } = terminalViewTags();
		for (const tag of [terminal, tmux]) expect(openLinkHandler(tag)).toContain('openTerminalLink(');
	});

	test('deps: root=windowState.root・listDir=list_dir・ツリーは windowState の同名・notify=alert', () => {
		const text = openLinkHandler(terminalViewTags().terminal);
		expect(text).toMatch(/\brootUri\s*[:,}]/);
		expect(text).toContain('windowState.root');
		expect(text).toMatch(/invoke(<[^>]*>)?\(\s*['"]list_dir['"]/);
		expect(text).toMatch(/windowState\.setChildEntries\(/);
		expect(text).toMatch(/windowState\.setExpandedDirs\(/);
		expect(text).toMatch(/windowState\.expandedDirs/);
		expect(text).toMatch(/windowState\.selectTreeItem\(/);
		expect(text).toMatch(/\bdetectFileType\b/);
		expect(text).toMatch(/\balert\(/);
	});

	test('revealInTree: Explorer を出して(revealPanel(explorer))その行へ運ぶ(scrollTreeItemIntoView)', () => {
		const text = openLinkHandler(terminalViewTags().terminal);
		expect(text).toMatch(/revealInTree\s*:/);
		expect(text).toMatch(/revealPanel\(\s*['"]explorer['"]\s*\)/);
		expect(text).toMatch(/scrollTreeItemIntoView\(/);
	});

	test("openFile: openForDisplay で開き、workspace.openDocument(…, 'new-tab') で今のタブの右へ(要件92 の開き方・ターミナルは置き換えない)", () => {
		const text = openLinkHandler(terminalViewTags().terminal);
		expect(text).toMatch(/openFile\s*:/);
		expect(text).toMatch(/openForDisplay\(/);
		expect(text).toMatch(/workspace\.openDocument\([\s\S]{0,200}?['"]new-tab['"]/);
	});

	test('openFile: 位置があれば revealRequests.request(…) で一度だけの頼みを積む(AC-76-35)', () => {
		const p = page();
		expect(p).toMatch(/import\s*\{[^}]*\brevealRequests\b[^}]*\}\s*from\s*['"][^'"]*editor\/reveal-requests\.svelte(?:\.(?:ts|js))?['"]/);
		const text = openLinkHandler(terminalViewTags().terminal);
		expect(text).toMatch(/revealRequests\.request\(/);
	});

	test('newWindow: 要件59 と同じ openInNewWindow({ command: new-window, path, root })', () => {
		const text = openLinkHandler(terminalViewTags().terminal);
		expect(text).toMatch(/newWindow\s*:/);
		expect(text).toMatch(/openInNewWindow\(\s*\{[\s\S]*?command\s*:\s*['"]new-window['"]/);
	});

	test('tmux のタブも同じ受け口(同じ関数か同じ deps)を使う', () => {
		const { terminal, tmux } = terminalViewTags();
		const t = openLinkHandler(terminal);
		const x = openLinkHandler(tmux);
		for (const needle of ['openTerminalLink(', 'openForDisplay(', 'revealRequests.request(', 'openInNewWindow(']) {
			expect(t, `terminal: ${needle}`).toContain(needle);
			expect(x, `tmux: ${needle}`).toContain(needle);
		}
	});

	test('リンクを開いても Go to バーは出さず(goToOpen に触れない)、ターミナルに書かない', () => {
		const text = openLinkHandler(terminalViewTags().terminal, 2);
		expect(text).not.toMatch(/goToOpen\s*=|handleMenuGoTo\(|runGoTo\(/);
		expect(text).not.toMatch(/terminal_write/);
	});
});
