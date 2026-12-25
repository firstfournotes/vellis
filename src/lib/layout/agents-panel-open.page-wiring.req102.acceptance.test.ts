/**
 * 要件102(Agents のパネル)ステージ1 周回2 の受け入れテスト — +page.svelte と store の配線(パネルの行のクリック・新しいセッション・
 * claude-attach のタブ)。ソース走査(unit プロジェクト。要件95 の tmux-tabs.page-wiring と同じ流儀)。
 * 正本= docs/requirements/req-102.md 契約3 の 2・契約7・契約8・契約9 の 3 / AC-102-5・7・8・9・10・11。
 *
 * ## 実装への契約(test-writer 2026-12-10 周回2。implementer はこれに従う)
 * - store(`src/stores/workspace.svelte.ts`): `newClaudeAttachTab(sessionId: string, name: string): TabId`
 *   = `$lib/layout/claude-attach-tabs` の `newClaudeAttachTab(this.state, sessionId, name)` を当て、文書の表示を外す(newTmuxTab と同じ形)
 * - +page.svelte:
 *   - sidePanel の `id === 'agents'` の `<AgentSessionsPanel bind:this={agentsPanel} rootUri={windowState.root} active={…isPanelShown(…'agents')…}
 *     onOpenTmux={openTmuxTab} onOpenAttach={openClaudeAttachTab} />`(tmux の行・新しいセッションは要件95 契約6 の openTmuxTab で開く)
 *   - `function openClaudeAttachTab(sessionId, name)`: `findClaudeAttachTab(workspace.state, sessionId)` があれば `workspace.activate(…)`、
 *     無ければ `workspace.newClaudeAttachTab(sessionId, name)`(どちらも `$lib/layout/claude-attach-tabs`)
 *   - kept の分岐 `{:else if tab.content.kind === 'claude-attach'}` で **ClaudeAttachView**(下)を動的 import し
 *     (`{#await import('../components/ClaudeAttachView.svelte') then { default: ClaudeAttachView }}`)、`bind:this={terminalViews[tab.id]}`・
 *     `claudeAttach={{ sessionId: tab.content.sessionId, name: tab.content.name }}`・`front={isFront}`・
 *     `onClose={() => void workspace.close([tab.id])}`・`onStarted={(id) => rememberTerminalSession(tab.id, id)}`(別の窓から表にする口=
 *     要件94 の agents_show_terminal の受け手が引ける)・`rootUri={windowState.root ?? undefined}`・`onOpenLink={openLinkFromTerminal}`・
 *     `onClaudeAttachFailed={(message) => claudeAttachFailed(tab.id, message)}` を渡す。この分岐に `<TerminalView` を直に書かない
 *   - `<TerminalView` の開きタグは +page.svelte にちょうど 2 つ(terminal の分岐=tmux= なし 1・tmux の分岐=tmux= あり 1。要件76 の
 *     terminalViewTags と同じ数え方)
 * - 部品 `src/components/ClaudeAttachView.svelte`(TerminalView を中で 1 つ描くだけの薄い部品。TerminalView は手を加えずそのまま使う=契約8 の 1):
 *   - `$props()` で claudeAttach・front・onClose・onStarted・rootUri・onOpenLink・onClaudeAttachFailed を受け、中のちょうど 1 つの
 *     `<TerminalView bind:this={…}>` に同じ名前でそのまま渡す(`name={name}` か `{name}`。tmux=・folder= は渡さない)。zoom・onBell・
 *     tabTitle・rootName も受けて渡すのを推奨(今の見た目と鈴を保つ。テストでは見ない)
 *   - +page.svelte が terminalViews[…] に対して呼ぶメソッド `focus()`・`insertDroppedPaths(paths)` を同じ名前で export し、中の TerminalView の
 *     同じ名前のメソッドへ中継する
 *   - 新しい .svelte なので AC-56-3 の部品の集合(design-tokens-stage2 の STAGE2_COMPONENT_FILES)に入る。色は書かない
 *   - `function claudeAttachFailed(tabId, message)`: `resetClaudeAttachTab(workspace.state, tabId)` で空のタブに戻し、`<名前>Notices[tabId] = message`
 *     (空のタブの上に出す 1 行。tmuxNotices を使い回してよい)
 *   - 種類 terminal の分岐は claudeAttach を渡さない・閉じる確認の経路は terminalTabs のまま(Command + Q で数えない)
 *
 * ## 判断の記録(test-writer 2026-12-10 周回2)
 * - tmux の行・新しいセッションのタブは、要件95 の openTmuxTab(この窓にあれば表に・別の窓なら tmux_reveal・無ければ新しいタブ)を
 *   そのまま使う(契約7 の 2 の 2「要件95 の契約6 と同じ形」)。パネルは (session, detachOthers) だけを親に渡す
 * - 2026-12-10 直し(案 W): claude-attach のタブを ClaudeAttachView 経由で描く形に改めた。要件76(terminal-open-link.page-wiring の
 *   terminalViewTags=+page の `<TerminalView` が tmux= なし 1・あり 1)と要件95(tmux の分岐の条件が `=== 'tmux'` だけ)の既存テストと両立させるため
 * - 中の TerminalView に front・onClose・onStarted もそのまま渡すことを見る(渡さないと、表になったときにつなぐ・閉じる・別の窓から表にする口が
 *   切れ、AC-102-9・10 の振る舞いが +page.svelte から届かない)
 *
 * ## 赤の源
 * claude-attach-tabs.ts・store の newClaudeAttachTab・+page.svelte の claude-attach の分岐とパネルの属性が無いので赤。
 * 2026-12-10 直しの後: ClaudeAttachView.svelte が無く、+page.svelte の claude-attach の分岐が TerminalView を直に描いている(`<TerminalView` が 3 つ)ので赤。
 */
import { describe, expect, test } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SRC = resolve(__dirname, '../..');
const read = (rel: string) => (existsSync(resolve(SRC, rel)) ? readFileSync(resolve(SRC, rel), 'utf-8') : '');
const page = () => withoutComments(read('routes/+page.svelte'));
const store = () => withoutComments(read('stores/workspace.svelte.ts'));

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

function functionBody(src: string, name: string): string | null {
	const at = src.search(new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`));
	if (at < 0) return null;
	const paren = src.indexOf('(', at);
	const params = balanced(src, paren);
	const brace = src.indexOf('{', paren + params.length);
	return balanced(src, brace, '{', '}');
}

/** 式の文字面と、その中から呼ばれる関数(1 段)の本体。 */
function handlerText(src: string, args: string): string {
	let text = args;
	for (const m of args.matchAll(/\b([a-zA-Z_]\w*)\s*\(/g)) {
		const body = functionBody(src, m[1]);
		if (body) text += `\n${body}`;
	}
	return text;
}

function openingTag(src: string, tag: string): string {
	const at = src.indexOf(`<${tag}`);
	expect(at, `must render <${tag}`).toBeGreaterThanOrEqual(0);
	let depth = 0;
	for (let i = at; i < src.length; i++) {
		const c = src[i];
		if (c === '{') depth++;
		else if (c === '}') depth--;
		else if (c === '>' && depth === 0) return src.slice(at, i + 1);
	}
	throw new Error(`unterminated <${tag}`);
}

/** `<Name …>` の開きタグを全部(`<NameX` は除く)。要件76 の terminal-open-link.page-wiring の openingTags と同じ数え方。 */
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

function attrExpr(tag: string, name: string): string {
	const at = tag.indexOf(`${name}={`);
	expect(at, `${name}={…} on ${tag.slice(0, 40)}`).toBeGreaterThanOrEqual(0);
	return balanced(tag, at + name.length + 1, '{', '}');
}

function branch(src: string, cond: string): string {
	const re = new RegExp(`\\{(?:#if|:else if)\\s+${cond.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\}`);
	const at = src.search(re);
	expect(at, `+page.svelte must branch on ${cond}`).toBeGreaterThanOrEqual(0);
	const start = src.indexOf('}', at) + 1;
	const rest = src.slice(start);
	const end = rest.search(/\{:else|\{\/if\}/);
	return rest.slice(0, end < 0 ? undefined : end);
}

// ---------------------------------------------------------------------------
// store
// ---------------------------------------------------------------------------

describe('store: newClaudeAttachTab(sessionId, name)', () => {
	test('`$lib/layout/claude-attach-tabs` の newClaudeAttachTab を当て、文書の表示を外す', () => {
		const s = store();
		expect(s).toMatch(/import\s*\{[^}]*\bnewClaudeAttachTab\b[^}]*\}\s*from\s*'\$lib\/layout\/claude-attach-tabs'/);
		const at = s.search(/\n\s*newClaudeAttachTab\s*\(\s*sessionId\s*:\s*string\s*,\s*name\s*:\s*string\s*\)/);
		expect(at, 'store must define newClaudeAttachTab(sessionId: string, name: string)').toBeGreaterThanOrEqual(0);
		const body = balanced(s, s.indexOf('{', at), '{', '}');
		expect(body).toMatch(/newClaudeAttachTab(In)?\s*\(\s*this\.state\s*,\s*sessionId\s*,\s*name\s*\)/);
		expect(body).toContain('windowState.clearDocument()');
		expect(body).toContain('this.state =');
	});
});

// ---------------------------------------------------------------------------
// +page.svelte — パネル
// ---------------------------------------------------------------------------

describe('AC-102-5・7・8・9・11: パネルの配線', () => {
	// 要件111 ステージ1 で改めた(2026-12-18・仕様の変更に合わせる。根拠= req-111.md (a)・契約1): Agents のパネルは Sessions のパネルになった。
	//   前: sidePanel の agents の分岐で <AgentSessionsPanel bind:this={agentsPanel} active={isPanelShown(…'agents')} …>
	//   後: sidePanel の sessions の分岐で <SessionsPanel bind:this={sessionsPanel} active={isPanelShown(…'sessions')} …>。rootUri・onOpenTmux・
	//       onOpenAttach の期待は同じ
	test('sidePanel の sessions の分岐で SessionsPanel に rootUri・active・onOpenTmux・onOpenAttach・bind:this を渡す', () => {
		const p = page();
		const sessionsBranch = branch(p, "id === 'sessions'");
		const tag = openingTag(sessionsBranch, 'SessionsPanel');
		expect(tag).toMatch(/bind:this=\{sessionsPanel\}/);
		expect(attrExpr(tag, 'rootUri')).toContain('windowState.root');
		const active = attrExpr(tag, 'active');
		expect(active).toContain('isPanelShown(');
		expect(active).toContain("'sessions'");
		expect(attrExpr(tag, 'onOpenTmux')).toContain('openTmuxTab');
		expect(attrExpr(tag, 'onOpenAttach')).toContain('openClaudeAttachTab');
	});

	test('openClaudeAttachTab: この窓で既につないでいればそのタブを表にし、無ければ claude-attach のタブを作る', () => {
		const p = page();
		expect(p).toMatch(/import\s*\{[^}]*\bfindClaudeAttachTab\b[^}]*\}\s*from\s*'\$lib\/layout\/claude-attach-tabs'/);
		const body = functionBody(p, 'openClaudeAttachTab');
		expect(body, '+page.svelte must define function openClaudeAttachTab(sessionId, name)').not.toBeNull();
		expect(body!).toMatch(/findClaudeAttachTab\(\s*workspace\.state\s*,\s*sessionId\s*\)/);
		expect(body!).toMatch(/workspace\.activate\(/);
		expect(body!).toMatch(/workspace\.newClaudeAttachTab\(\s*sessionId\s*,\s*name\s*\)/);
		expect(body!.indexOf('findClaudeAttachTab(')).toBeLessThan(body!.indexOf('workspace.newClaudeAttachTab('));
		expect(body!).not.toContain('claude_attach_open');
	});
});

// ---------------------------------------------------------------------------
// +page.svelte — claude-attach のタブ
// ---------------------------------------------------------------------------

describe('AC-102-9・10: kept の claude-attach の分岐', () => {
	// 2026-12-10 直し(案 W): 要件76/95 の既存テストと両立させるため、claude-attach のタブは TerminalView を直に書かず ClaudeAttachView 経由で描く形を見る。
	test("tab.content.kind === 'claude-attach' で ClaudeAttachView を動的 import し、bind:this・claudeAttach・front・onClose・onStarted・rootUri・onOpenLink・onClaudeAttachFailed を渡す", () => {
		const p = page();
		const attachBranch = branch(p, "tab.content.kind === 'claude-attach'");
		expect(attachBranch).toMatch(/\{#await\s+import\(\s*'\.\.\/components\/ClaudeAttachView\.svelte'\s*\)/);
		expect(openingTags(attachBranch, 'TerminalView'), 'the claude-attach branch must not render <TerminalView> directly').toEqual([]);
		const tag = openingTag(attachBranch, 'ClaudeAttachView');
		expect(tag).toMatch(/bind:this=\{\s*terminalViews\[\s*tab\.id\s*\]\s*\}/);
		const attach = attrExpr(tag, 'claudeAttach');
		expect(attach).toContain('tab.content.sessionId');
		expect(attach).toContain('tab.content.name');
		expect(attrExpr(tag, 'front')).toMatch(/isFront/);
		expect(attrExpr(tag, 'onClose')).toMatch(/workspace\.close\(\s*\[\s*tab\.id\s*\]\s*\)/);
		expect(attrExpr(tag, 'onStarted')).toMatch(/rememberTerminalSession\(\s*tab\.id/);
		expect(attrExpr(tag, 'rootUri')).toContain('windowState.root');
		expect(handlerText(p, attrExpr(tag, 'onOpenLink'))).toMatch(/openLinkFromTerminal|openTerminalLink\(/);
		expect(tag).not.toContain('tmux=');
		const failed = handlerText(p, attrExpr(tag, 'onClaudeAttachFailed'));
		expect(failed).toContain('claudeAttachFailed(');
		expect(failed).toContain('resetClaudeAttachTab(');
		const notice = failed.match(/\b(\w*[nN]otices)\[\s*tabId\s*\]\s*=\s*message/);
		expect(notice, 'the failure keeps one line for the emptied tab').not.toBeNull();
		// その 1 行は空のタブの上に出る
		expect(p).toMatch(new RegExp(`tab\\.content\\.kind\\s*===\\s*'empty'\\s*&&\\s*${notice![1]}\\[tab\\.id\\]`));
		expect(p).toMatch(/import\s*\{[^}]*\bresetClaudeAttachTab\b[^}]*\}\s*from\s*'\$lib\/layout\/claude-attach-tabs'/);
	});

	test('+page.svelte の <TerminalView> の開きタグはちょうど 2 つ(terminal=tmux= なし 1・tmux=tmux= あり 1。要件76 の terminalViewTags と同じ数え方)', () => {
		const tags = openingTags(page(), 'TerminalView');
		expect(tags.filter((t) => !/\btmux=/.test(t)).length, 'tmux= なしの <TerminalView> は terminal の分岐の 1 つだけ').toBe(1);
		expect(tags.filter((t) => /\btmux=/.test(t)).length, 'tmux= ありの <TerminalView> は tmux の分岐の 1 つだけ').toBe(1);
		expect(tags.length).toBe(2);
	});

	test('ClaudeAttachView.svelte: 中にちょうど 1 つの <TerminalView> を描き、claudeAttach・front・onClose・onStarted・rootUri・onOpenLink・onClaudeAttachFailed をそのまま渡す', () => {
		const c = withoutComments(read('components/ClaudeAttachView.svelte'));
		expect(c, 'src/components/ClaudeAttachView.svelte must exist').not.toBe('');
		expect(c).toMatch(/import\s+TerminalView\s+from\s*'\.\/TerminalView\.svelte'|import\(\s*'\.\/TerminalView\.svelte'\s*\)/);
		const tags = openingTags(c, 'TerminalView');
		expect(tags.length, 'ClaudeAttachView renders exactly one <TerminalView>').toBe(1);
		const inner = tags[0]!;
		// `let { … }: Props = $props()` の分割代入の中身
		const destructured = [...c.matchAll(/\blet\s*\{/g)]
			.map((m) => {
				const brace = c.indexOf('{', m.index ?? 0);
				const body = balanced(c, brace, '{', '}');
				return /^\s*(?::[\s\S]*?)?=\s*\$props\(\)/.test(c.slice(brace + body.length)) ? body : null;
			})
			.find((b) => b !== null);
		expect(destructured, 'ClaudeAttachView takes its props with let { … } = $props()').toBeDefined();
		for (const name of ['claudeAttach', 'front', 'onClose', 'onStarted', 'rootUri', 'onOpenLink', 'onClaudeAttachFailed']) {
			expect(destructured!, `ClaudeAttachView must take ${name} from $props()`).toMatch(new RegExp(`\\b${name}\\b`));
			expect(inner, `ClaudeAttachView must pass ${name} to <TerminalView> as is`).toMatch(
				new RegExp(`\\b${name}=\\{\\s*${name}\\s*\\}|(?:^|\\s)\\{\\s*${name}\\s*\\}`),
			);
		}
		expect(inner).not.toMatch(/\btmux=/);
		expect(inner).not.toMatch(/\bfolder=/);
	});

	test('ClaudeAttachView.svelte: +page.svelte が terminalViews[…] に対して呼ぶ focus・insertDroppedPaths を同じ名前で export し、中の TerminalView へ中継する', () => {
		// +page.svelte が実際に呼ぶメソッドの洗い出し(2026-12-10 時点= focus・insertDroppedPaths)。増えたら部品も中継する
		const called = [...new Set([...page().matchAll(/terminalViews\[[^\]]+\]\??\.(\w+)\(/g)].map((m) => m[1]!))].sort();
		expect(called).toEqual(['focus', 'insertDroppedPaths']);
		const c = withoutComments(read('components/ClaudeAttachView.svelte'));
		expect(c, 'src/components/ClaudeAttachView.svelte must exist').not.toBe('');
		const [inner] = openingTags(c, 'TerminalView');
		expect(inner, 'ClaudeAttachView renders <TerminalView>').toBeDefined();
		const bound = inner!.match(/bind:this=\{\s*(\w+)\s*\}/);
		expect(bound, 'the inner <TerminalView> is bound with bind:this={…}').not.toBeNull();
		const ref = bound![1]!;
		for (const method of called) {
			expect(c, `ClaudeAttachView must export function ${method}`).toMatch(new RegExp(`export\\s+function\\s+${method}\\s*\\(`));
			const body = functionBody(c, method)!;
			expect(body, `${method} relays to the inner TerminalView`).toMatch(new RegExp(`\\b${ref}\\s*\\??\\.\\s*${method}\\s*\\(`));
		}
		expect(functionBody(c, 'insertDroppedPaths')!).toMatch(/insertDroppedPaths\s*\(\s*paths\s*\)/);
	});

	test('terminal の分岐は claudeAttach を渡さない。閉じる確認の経路は terminalTabs のまま(claude-attach を数えない)', () => {
		const p = page();
		const terminalBranch = branch(p, "tab.content.kind === 'terminal'");
		expect(openingTag(terminalBranch, 'TerminalView')).not.toContain('claudeAttach=');
		const tmuxBranch = branch(p, "tab.content.kind === 'tmux'");
		expect(openingTag(tmuxBranch, 'TerminalView')).not.toContain('claudeAttach=');
		const close = functionBody(p, 'closeTabsConfirmed');
		expect(close).not.toBeNull();
		expect(close!).toMatch(/confirmClosingTerminals\(\s*terminalTabs\(/);
		expect(close!).not.toContain('claudeAttachTabs(');
		expect(p).toMatch(/onCloseRequested\([\s\S]*?terminalTabs\(workspace\.state\)/);
	});
});
