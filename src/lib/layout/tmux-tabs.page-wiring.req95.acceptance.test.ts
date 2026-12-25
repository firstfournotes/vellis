/**
 * 要件95(tmux のパネル)段階1 の受け入れテスト — ページと store の配線(ソース走査。unit プロジェクト)
 * (契約1 の 2・契約2 の 2・4・契約4 の 5・契約6 の 1・契約7 の 1・3・契約8 の 1・2 / AC-95-2・5・8・9・10 の親の側)
 *
 * 純関数は tmux-tab.req95.acceptance.test.ts と tmux-panel.req95.acceptance.test.ts、部品の描画は components/TmuxPanel.req95.wiring.test.ts と
 * components/TerminalView.req95-tmux.wiring.test.ts。ここは `+page.svelte` と store のつなぎ方を文字面で固定する(要件76 の
 * terminal-tabs.page-wiring と同じ流儀)。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-05・docs/requirements/req-95-interfaces.md)
 * - store `src/stores/workspace.svelte.ts`: `newTmuxTab(session: string): TabId`(`$lib/layout/tmux-tabs` の `newTmuxTab` を当て、
 *   `windowState.clearDocument()`)
 * - `+page.svelte`:
 *   - `import TmuxPanel from '../components/TmuxPanel.svelte'`。`sidePanel` snippet の `id === 'tmux'` で `<TmuxPanel bind:this={tmuxPanel}
 *     rootUri={windowState.root} active={shouldPollTmux({ shown: isPanelShown(…, 'tmux'), windowFocused })} onOpen={openTmuxTab} />`
 *   - `windowFocused` は `$state` で、`onFocusChanged(` の受け手が更新する(契約4 の 5「窓が前面でないときは止める」)
 *   - `async function openTmuxTab(session, detachOthers)`: `findTmuxTab(workspace.state, session)` があれば `workspace.activate(` それ。無ければ
 *     `await invoke('tmux_reveal', { session })`(reviewer P2・契約6 の 1 の前半: ほかの窓のタブで開いていれば Rust がその窓を前に出す)で、
 *     true なら何もしない・false なら `workspace.newTmuxTab(session)`(新しい PTY を作らない=契約6 の 1)
 *   - `listen(TMUX_REVEAL_TAB_EVENT, …)`(`$lib/tmux-panel`): payload の `terminalId` を `tabOfTerminal(terminalSessions, …)` でタブに引き、
 *     `workspace.activate(` する
 *   - File ▸ New tmux Session: `$lib/layout/tab-menu` の `MENU_NEW_TMUX_SESSION_EVENT` を `listen(`。受け口は root の無い窓では何もせず
 *     (`windowState.root` を見る)、`revealPanel('tmux')` の後に `tmuxPanel?.openNameInput()`
 *   - `kept` snippet の `tab.content.kind === 'tmux'` で TerminalView を動的 import し、`tmux={`・`front={`・`onClose={`・`onTmuxFailed={` を渡す。
 *     `onTmuxFailed` の受け口は `resetTmuxTab(` を通す(契約8 の 2・3=空のタブに戻す)
 *   - `closeTabsConfirmed` と窓を閉じる要求は `terminalTabs(` のまま(tmux のタブは確認なし=契約7 の 3)
 *
 * ## 判断の記録(test-writer 2026-12-05)
 * - +page.svelte を JSDOM にマウントする土台が無いので文字面で固定する(要件76・92 と同じ)
 * - 別の窓で開いている tmux のセッションをクリックしたときの「その窓を前に出す」は固定しない(窓をまたぐ AX は機械で辿れない。
 *   同じ窓のタブを表にすることだけを固定し、別の窓の分は一緒に開く=契約6 の 1 の後段の形になる)
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SRC = resolve(__dirname, '../..');
const read = (rel: string) => readFileSync(resolve(SRC, rel), 'utf-8');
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

function listenArgs(src: string, event: string): string {
	const at = src.search(new RegExp(`listen(<[^>]*>)?\\(\\s*${event}\\s*,`));
	expect(at, `+page.svelte must listen(${event}, …)`).toBeGreaterThanOrEqual(0);
	return balanced(src, at);
}

/** 受け口の文字面と、その中から呼ばれる関数(1 段)の本体。 */
function handlerText(src: string, args: string): string {
	let text = args;
	for (const m of args.matchAll(/\b([a-zA-Z_]\w*)\s*\(/g)) {
		const body = functionBody(src, m[1]);
		if (body) text += `\n${body}`;
	}
	return text;
}

/** `<Tag …>` の開きタグ(属性まで)。 */
function openingTag(src: string, tag: string): string {
	const at = src.indexOf(`<${tag}`);
	expect(at, `+page.svelte must render <${tag}`).toBeGreaterThanOrEqual(0);
	let depth = 0;
	for (let i = at; i < src.length; i++) {
		const c = src[i];
		if (c === '{') depth++;
		else if (c === '}') depth--;
		else if (c === '>' && depth === 0) return src.slice(at, i + 1);
	}
	throw new Error(`unterminated <${tag}`);
}

/** `name={…}` の式(対応する閉じ括弧まで)。 */
function attrExpr(tag: string, name: string): string {
	const at = tag.indexOf(`${name}={`);
	expect(at, `${name}={…} on ${tag.slice(0, 40)}`).toBeGreaterThanOrEqual(0);
	return balanced(tag, at + name.length + 1, '{', '}');
}

/** `{:else if <cond>}` / `{#if <cond>}` の分岐の中身(次の `{:else` か `{/if}` まで)。 */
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

describe('store: newTmuxTab(session)', () => {
	test('`$lib/layout/tmux-tabs` の newTmuxTab を当て、文書の表示を外す', () => {
		const s = store();
		expect(s).toMatch(/import\s*\{[^}]*\bnewTmuxTab\b[^}]*\}\s*from\s*'\$lib\/layout\/tmux-tabs'/);
		const body = functionBody(s, 'newTmuxTab') ?? (() => {
			const at = s.search(/\n\s*newTmuxTab\s*\(\s*session\s*:\s*string\s*\)/);
			expect(at, 'store must define newTmuxTab(session: string)').toBeGreaterThanOrEqual(0);
			return balanced(s, s.indexOf('{', at), '{', '}');
		})();
		expect(body).toMatch(/newTmuxTab(In)?\s*\(\s*this\.state\s*,\s*session\s*\)/);
		expect(body).toContain('windowState.clearDocument()');
		expect(body).toContain('this.state =');
	});
});

// ---------------------------------------------------------------------------
// +page.svelte — パネルと入口(契約1 の 2・契約2・契約4 の 5)
// ---------------------------------------------------------------------------

describe('AC-95-2・AC-95-5: パネルの配線(要件111 で Sessions のパネルに)', () => {
	// 要件111 ステージ1 で改めた(2026-12-18・仕様の変更に合わせる。根拠= req-111.md (a)・契約1): tmux のパネルは Sessions のパネルになった。
	//   前: sidePanel の tmux の分岐で <TmuxPanel bind:this={tmuxPanel} onOpen={openTmuxTab}
	//       active={shouldPollTmux({ shown: isPanelShown(…'tmux'), windowFocused })}>
	//   後: sidePanel の sessions の分岐で <SessionsPanel bind:this={sessionsPanel} onOpenTmux={…openTmuxTab…} active={…isPanelShown(…'sessions')…}>。
	//       窓が前面でないときに取り直さないことは、active に windowFocused を含めるか windowFocused={windowFocused} を渡すかのどちらか
	//       (Agents のパネルの渡し方=要件108 と同じ形を許す)。rootUri の期待は同じ
	test('sidePanel の sessions の分岐で SessionsPanel を描き、rootUri・active・windowFocused・onOpenTmux・bind:this を渡す', () => {
		const p = page();
		expect(p).toMatch(/import\s+SessionsPanel\s+from\s+'\.\.\/components\/SessionsPanel\.svelte'/);
		expect(p).not.toMatch(/import\s+TmuxPanel\b/);
		const sessionsBranch = branch(p, "id === 'sessions'");
		expect(sessionsBranch).toContain('<SessionsPanel');
		const tag = openingTag(sessionsBranch, 'SessionsPanel');
		expect(tag).toMatch(/bind:this=\{sessionsPanel\}/);
		expect(attrExpr(tag, 'rootUri')).toContain('windowState.root');
		expect(attrExpr(tag, 'onOpenTmux')).toContain('openTmuxTab');
		const active = attrExpr(tag, 'active');
		expect(active).toContain('isPanelShown(');
		expect(active).toContain("'sessions'");
		const focusedProp = /\bwindowFocused=\{\s*windowFocused\s*\}|\{\s*windowFocused\s*\}/.test(tag);
		expect(focusedProp || active.includes('windowFocused'), 'the panel does not read again while the window is not in front').toBe(true);
	});

	test('windowFocused は $state で、onFocusChanged の受け手が更新する(前面でないときは取り直さない)', () => {
		const p = page();
		expect(p).toMatch(/let\s+windowFocused\s*=\s*\$state(<boolean>)?\(/);
		const at = p.indexOf('.onFocusChanged(');
		expect(at, 'the page listens to onFocusChanged').toBeGreaterThanOrEqual(0);
		const call = balanced(p, at + 1);
		expect(call).toMatch(/windowFocused\s*=\s*/);
	});

	// 要件111 ステージ1 で消した(2026-12-18・仕様の変更に合わせる。根拠= req-111.md 契約7・AC-111-6): File ▸ New tmux Session は無くなった。
	//   前: MENU_NEW_TMUX_SESSION_EVENT の受け口が revealPanel('tmux') の後 tmuxPanel?.openNameInput()
	//   後: File ▸ New Session…(MENU_NEW_SESSION_EVENT)が revealPanel('sessions') の後 sessionsPanel?.openLaunchMenu()
	//       = sessions-panel.page-wiring.req111.acceptance.test.ts
});

// ---------------------------------------------------------------------------
// +page.svelte — 開く(契約6 の 1)・タブの中身(契約7・8)
// ---------------------------------------------------------------------------

describe('AC-95-8: openTmuxTab は開いていればそのタブを表にし、無ければ tmux のタブを作る', () => {
	test('findTmuxTab → activate / newTmuxTab', () => {
		const p = page();
		expect(p).toMatch(/import\s*\{[^}]*\bfindTmuxTab\b[^}]*\}\s*from\s*'\$lib\/layout\/tmux-tabs'/);
		const body = functionBody(p, 'openTmuxTab');
		expect(body, '+page.svelte must define function openTmuxTab(session, detachOthers)').not.toBeNull();
		expect(body).toMatch(/findTmuxTab\(\s*workspace\.state\s*,\s*session\s*\)/);
		expect(body).toMatch(/workspace\.activate\(/);
		expect(body).toMatch(/workspace\.newTmuxTab\(\s*session\s*\)/);
		expect(body).toContain('detachOthers');
	});

	// reviewer P2(2026-12-05)・契約6 の 1 の前半: この窓に無ければ、ほかの窓で開いていないか Rust に聞く(tmux_reveal)。true ならその窓が前に出るので
	// 何もしない。false のときだけ新しいタブで attach する。
	test('この窓に無ければ tmux_reveal({ session }) を await し、false のときだけ newTmuxTab(呼ぶ順: findTmuxTab → tmux_reveal → newTmuxTab)', () => {
		const p = page();
		expect(p).toMatch(/async\s+function\s+openTmuxTab\s*\(/);
		const body = functionBody(p, 'openTmuxTab')!;
		const reveal = body.match(/await\s+invoke(<[^>]*>)?\(\s*'tmux_reveal'\s*,\s*\{\s*session\s*\}\s*\)/);
		expect(reveal, 'openTmuxTab awaits invoke("tmux_reveal", { session }) with the session name only').not.toBeNull();
		const find = body.indexOf('findTmuxTab(');
		const ask = body.indexOf("'tmux_reveal'");
		const create = body.indexOf('workspace.newTmuxTab(');
		expect(find).toBeGreaterThanOrEqual(0);
		expect(ask).toBeGreaterThan(find);
		expect(create).toBeGreaterThan(ask);
		// 一度しか attach しない: newTmuxTab は 1 回だけ書かれ、tmux_reveal の答えで分岐する
		expect(body.match(/workspace\.newTmuxTab\(/g)).toHaveLength(1);
		expect(body.slice(ask, create)).toMatch(/if\s*\(|return/);
		// tmux_reveal には session 以外を渡さない(契約11 の 1)
		for (const m of body.matchAll(/invoke(<[^>]*>)?\(\s*'tmux_reveal'\s*,\s*(\{[^}]*\})/g)) {
			const keys = m[2]!.replace(/[{}\s]/g, '').split(',').filter(Boolean).map((k) => k.split(':')[0]!);
			expect(keys).toEqual(['session']);
		}
	});

	test('tmux_reveal_tab を listen し、payload の terminalId を tabOfTerminal(terminalSessions, …) でタブに引いて activate する', () => {
		const p = page();
		expect(p).toMatch(/import\s*\{[^}]*\bTMUX_REVEAL_TAB_EVENT\b[^}]*\}\s*from\s*'\$lib\/tmux-panel'/);
		expect(p).toMatch(/import\s*\{[^}]*\btabOfTerminal\b[^}]*\}\s*from\s*'\$lib\/layout\/tmux-tabs'/);
		const text = handlerText(p, listenArgs(p, 'TMUX_REVEAL_TAB_EVENT'));
		expect(text).toMatch(/tabOfTerminal\(\s*terminalSessions\s*,/);
		expect(text).toContain('terminalId');
		expect(text).toMatch(/workspace\.activate\(/);
		expect(text).not.toContain('newTmuxTab(');
		expect(text).not.toContain('tmux_open');
	});
});

describe('AC-95-9・AC-95-10: kept の tmux の分岐と閉じる経路', () => {
	test("tab.content.kind === 'tmux' で TerminalView を動的 import し、tmux・front・onClose・onTmuxFailed を渡す", () => {
		const p = page();
		const tmuxBranch = branch(p, "tab.content.kind === 'tmux'");
		expect(tmuxBranch).toMatch(/\{#await\s+import\(\s*'\.\.\/components\/TerminalView\.svelte'\s*\)/);
		const tag = openingTag(tmuxBranch, 'TerminalView');
		expect(attrExpr(tag, 'tmux')).toContain('tab.content.session');
		expect(attrExpr(tag, 'front')).toMatch(/isFront|active|front/);
		expect(attrExpr(tag, 'onClose')).toMatch(/workspace\.close\(\s*\[\s*tab\.id\s*\]\s*\)/);
		const failed = handlerText(p, attrExpr(tag, 'onTmuxFailed'));
		expect(failed).toContain('resetTmuxTab(');
		expect(p).toMatch(/import\s*\{[^}]*\bresetTmuxTab\b[^}]*\}\s*from\s*'\$lib\/layout\/tmux-tabs'/);
		expect(p).not.toMatch(/^\s*import\s+TerminalView\s+from/m);
	});

	test('terminal の分岐はそのまま(tmux prop を渡さない)。閉じる確認の経路は terminalTabs のまま', () => {
		const p = page();
		const terminalBranch = branch(p, "tab.content.kind === 'terminal'");
		const tag = openingTag(terminalBranch, 'TerminalView');
		expect(tag).not.toContain('tmux=');
		const close = functionBody(p, 'closeTabsConfirmed');
		expect(close).not.toBeNull();
		expect(close).toMatch(/confirmClosingTerminals\(\s*terminalTabs\(/);
		expect(close).not.toContain('tmuxTabs(');
		expect(p).toMatch(/onCloseRequested\([\s\S]*?terminalTabs\(workspace\.state\)/);
	});
});
