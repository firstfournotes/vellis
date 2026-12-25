/**
 * 要件111(Sessions のパネル)ステージ1 第2周a の受け入れテスト — `+page.svelte` の配線(ソース走査。unit プロジェクト)
 * (docs/requirements/req-111.md (a)(e)(f)(m)・契約1・7・8・9・10・11 / AC-111-1・6・7・8・9・11 のページの側)
 *
 * 部品の振る舞いは src/components/SessionsPanel.*.wiring.test.ts、Rust の File メニュー・PANEL_IDS は src-tauri/tests/acceptance_req111b.rs、
 * 見出しと drop の純関数は ./session-tabs.req111.acceptance.test.ts、Open in Terminal の受け口は
 * ../terminal-open-link.page-wiring.acceptance.test.ts「AC-76-33」(要件111 で改めた)。
 *
 * ## 配線に求める契約(test-writer 決定 2026-12-18。関数の分け方の細部は縛らない)
 * ```ts
 * // src/lib/layout/tab-menu.ts
 * export const MENU_NEW_SESSION_EVENT = 'menu_new_session';     // MENU_NEW_TERMINAL_TAB_EVENT・MENU_NEW_TMUX_SESSION_EVENT・MENU_NEW_AGENT_SESSION_EVENT は消す
 *
 * // src/routes/+page.svelte
 * import SessionsPanel from '../components/SessionsPanel.svelte';      // TmuxPanel・AgentSessionsPanel の import は無い
 * let sessionsPanel = $state<ReturnType<typeof SessionsPanel> | undefined>(undefined);   // tmuxPanel・agentsPanel は無い
 * {:else if id === 'sessions'}
 *   <SessionsPanel bind:this={sessionsPanel} rootUri={windowState.root} active={isPanelShown(sideLayout, 'sessions')}
 *     windowFocused={windowFocused} onOpenTmux={openTmuxTabOn} onOpenAttach={openClaudeAttachTab}
 *     onCreate={(launch) => void createSession(launch)} />
 * // 契約7・8・(f): 作って開く 1 つの関数(「+」・File ▸ New Session…・Open in Terminal の手元の root)
 * async function createSession(launch: TmuxLaunch, folder?: string) {
 *   if (rootPicker.open || !windowState.root) return;                   // root の無い窓では何もしない
 *   try {
 *     const created = await invoke<{ id: string; name: string }>('tmux_new_session', { name: '', launch, folder });   // folder は Open in Terminal のときだけ
 *     // 手元: openTmuxTab(created.name, false)・ssh の root: openRemoteTmuxTab(<窓のホスト>, created.name, false)(openTmuxTabOn でもよい)
 *   } catch (err) {
 *     void showAgentsNotice(<err の 1 行>);                                // 作れなかった 1 行は Sessions のパネルに(tmux が無い=Rust の TMUX_NOT_INSTALLED_MESSAGE も)
 *   }
 * }
 * // File ▸ New Session…(MENU_NEW_SESSION_EVENT): root の無い窓では何もしない → revealPanel('sessions') → await tick() → sessionsPanel?.openLaunchMenu()
 * // Open in Terminal(openFolderInTerminal): 手元= createSession('shell', folder)・ssh の root= 今のまま workspace.openInTerminal(folder)
 * //   (ステージ2 で改めた: ssh の root も createSession('shell', folder)=契約19。AC-111-8 の節)
 * // 消す: openNewTerminalTab・openNewTmuxSession・openNewAgentSession と、3 つのイベントの listen
 * // focusChanged のセッションの番号・帯のホスト(frontTabIsTerminal)・handleMenuGoTo の「右隣に空のタブ」は、kind 'terminal' と 'tmux'
 * //   (`kind === 'terminal' || kind === 'tmux'` の形で書く。claude-attach・Dashboard は今のまま)
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-18)
 * - 作れなかった 1 行の出し先は、要件103 の showAgentsNotice(Sessions のパネルを出して agents-click-notice に 1 行)を使う。
 *   tmux が無いときは、パネル自身が tmux-notice に 2 行(TMUX_NOT_INSTALLED_MESSAGE と TMUX_INSTALL_HINT)を出しているので、AC-111-9 の
 *   「入れ方の 1 行」はパネルの側で満たす(部品のテスト)
 * - ssh の root の窓のホストの取り方(窓の root の authority か、パネルの答えの host か)は縛らない。開く関数が手元と ssh の root の両方に
 *   届くことだけを見る
 * - 作った直後の一覧の読み直しはパネルの定期の読み(2 秒・ssh の root は 5 秒)に任せ、ここでは縛らない
 *   (2026-12-19 追記: reviewer の網羅の穴の指摘で、作れた直後の refreshSessions() は
 *   ./sessions-panel.page-wiring.req111-root-change.acceptance.test.ts で固定した)
 *
 * ## 赤の源
 * 今の +page は TmuxPanel・AgentSessionsPanel を tmux・agents の分岐に置き、3 つのイベントを聞いている。createSession・
 * MENU_NEW_SESSION_EVENT・SessionsPanel は無い。
 */
import { describe, expect, test } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as tabMenu from './tab-menu';
import { panelRegistry } from './panel-registry';
import { defaultSideLayout, hidePanel, isPanelShown, revealPanel, setPanelFolded, setSideCollapsed } from './side-layout';

const SRC = resolve(__dirname, '../..');
const read = (rel: string) => (existsSync(resolve(SRC, rel)) ? readFileSync(resolve(SRC, rel), 'utf-8') : '');
const page = () => withoutComments(read('routes/+page.svelte'));

/** コメント(`//`・`/* … *\/`・`<!-- … -->`)を落とす。URL の `://` は残す。 */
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

/** `function name(…)` の引数の並び(括弧の中)。無ければ null。 */
function functionParams(src: string, name: string): string | null {
	const decl = src.search(new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`));
	if (decl < 0) return null;
	const params = balanced(src, src.indexOf('(', decl));
	return params.slice(1, -1);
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

/** タグの中の `attr={…}` の値(対応する閉じ波括弧まで)。`{attr}` の省略形は attr。無ければ null。 */
function attrValue(tag: string, attr: string): string | null {
	if (new RegExp(`(?:^|\\s)\\{\\s*${attr}\\s*\\}`).test(tag)) return attr;
	const at = tag.search(new RegExp(`\\b${attr}=\\{`));
	if (at < 0) return null;
	return balanced(tag, at, '{', '}');
}

/** `{:else if <cond>}` / `{#if <cond>}` の分岐の中身(次の `{:else` か `{/if}` まで)。無ければ null。 */
function branch(src: string, cond: string): string | null {
	const re = new RegExp(`\\{(?:#if|:else if)\\s+${cond.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\}`);
	const at = src.search(re);
	if (at < 0) return null;
	const start = src.indexOf('}', at) + 1;
	const rest = src.slice(start);
	const end = rest.search(/\{:else|\{\/if\}/);
	return rest.slice(0, end < 0 ? undefined : end);
}

function listenArgs(src: string, event: string): string | null {
	const at = src.search(new RegExp(`listen(<[^>]*>)?\\(\\s*${event}\\s*,`));
	return at < 0 ? null : balanced(src, at);
}

/** SessionsPanel の開始タグ(1 つだけ)。 */
function sessionsPanelTag(): string {
	const tags = openingTags(page(), 'SessionsPanel');
	expect(tags.length, '+page.svelte renders <SessionsPanel exactly once').toBe(1);
	return tags[0] as string;
}

// ---------------------------------------------------------------------------
// AC-111-1: パネル 1 つ(契約1)
// ---------------------------------------------------------------------------

describe('AC-111-1: sidePanel の sessions の分岐に SessionsPanel 1 つ(tmux・agents の分岐と 2 つの部品は無い)', () => {
	test('SessionsPanel.svelte があり、TmuxPanel.svelte・AgentSessionsPanel.svelte は無い', () => {
		expect(read('components/SessionsPanel.svelte'), 'src/components/SessionsPanel.svelte exists').not.toBe('');
		expect(existsSync(resolve(SRC, 'components/TmuxPanel.svelte')), 'TmuxPanel.svelte is gone').toBe(false);
		expect(existsSync(resolve(SRC, 'components/AgentSessionsPanel.svelte')), 'AgentSessionsPanel.svelte is gone').toBe(false);
	});

	test("+page は SessionsPanel を import し、id === 'sessions' の分岐で描く。tmux・agents の分岐は無い", () => {
		const p = page();
		expect(p).toMatch(/import\s+SessionsPanel\s+from\s+'\.\.\/components\/SessionsPanel\.svelte'/);
		expect(p).not.toMatch(/\bTmuxPanel\b|\bAgentSessionsPanel\b/);
		const sessions = branch(p, "id === 'sessions'");
		expect(sessions, "the sidePanel snippet has an `id === 'sessions'` branch").not.toBeNull();
		expect(sessions).toContain('<SessionsPanel');
		expect(branch(p, "id === 'tmux'"), 'no tmux branch').toBeNull();
		expect(branch(p, "id === 'agents'"), 'no agents branch').toBeNull();
	});

	test('let sessionsPanel = $state<…>(bind:this)。tmuxPanel・agentsPanel は無い', () => {
		const p = page();
		expect(p).toMatch(/let\s+sessionsPanel\s*=\s*\$state</);
		expect(sessionsPanelTag()).toMatch(/bind:this=\{sessionsPanel\}/);
		expect(p).not.toMatch(/\btmuxPanel\b/);
		expect(p).not.toMatch(/\bagentsPanel\b/);
	});

	test('渡すもの: rootUri・active(isPanelShown(…sessions))・windowFocused・onOpenTmux・onOpenAttach・onCreate', () => {
		const tag = sessionsPanelTag();
		expect(attrValue(tag, 'rootUri')).toContain('windowState.root');
		const active = attrValue(tag, 'active') ?? '';
		expect(active).toContain('isPanelShown(');
		expect(active).toContain("'sessions'");
		expect(attrValue(tag, 'windowFocused'), '<SessionsPanel windowFocused={windowFocused}>').toMatch(/\bwindowFocused\b/);
		expect(expand(page(), attrValue(tag, 'onOpenTmux') ?? '')).toMatch(/\bopenRemoteTmuxTab\(/);
		expect(attrValue(tag, 'onOpenAttach')).toContain('openClaudeAttachTab');
		const onCreate = attrValue(tag, 'onCreate');
		expect(onCreate, '<SessionsPanel onCreate={…}>').not.toBeNull();
		expect(expand(page(), onCreate as string, 1)).toMatch(/\bcreateSession\(/);
		expect(tag, 'the panel reads its lists again by itself after an end').not.toMatch(/\bonSessionEnded=|\bonLaunch=|\bonOpen=\{/);
	});

	test('revealPanel(sessions): 隠していれば出し、畳んでいれば開き、右の側を畳んでいれば開く(純関数)', () => {
		let layout = defaultSideLayout(panelRegistry(() => false));
		layout = hidePanel(layout, 'sessions');
		layout = setPanelFolded(layout, 'sessions', true);
		layout = setSideCollapsed(layout, 'right', true);
		expect(isPanelShown(layout, 'sessions')).toBe(false);
		const shown = revealPanel(layout, 'sessions');
		expect(shown.hidden).not.toContain('sessions');
		expect(shown.folded).not.toContain('sessions');
		expect(shown.sides.right.collapsed).toBe(false);
		expect(isPanelShown(shown, 'sessions')).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// AC-111-6: File ▸ New Session…(契約7)
// ---------------------------------------------------------------------------

describe('AC-111-6: File ▸ New Session… の受け口(Sessions のパネルを出して 3 種類のメニューを開く)', () => {
	test("tab-menu.ts: MENU_NEW_SESSION_EVENT = 'menu_new_session'。古い 3 つのイベントの定数は無い", () => {
		const names = tabMenu as unknown as Record<string, unknown>;
		expect(names.MENU_NEW_SESSION_EVENT).toBe('menu_new_session');
		for (const gone of ['MENU_NEW_TERMINAL_TAB_EVENT', 'MENU_NEW_TMUX_SESSION_EVENT', 'MENU_NEW_AGENT_SESSION_EVENT']) {
			expect(names[gone], `${gone} is gone`).toBeUndefined();
		}
	});

	test('+page は MENU_NEW_SESSION_EVENT を $lib/layout/tab-menu から import して listen し、古い 3 つは import も listen もしない', () => {
		const p = page();
		expect(p).toMatch(/import\s*\{[^}]*\bMENU_NEW_SESSION_EVENT\b[^}]*\}\s*from\s*'\$lib\/layout\/tab-menu'/);
		expect(listenArgs(p, 'MENU_NEW_SESSION_EVENT'), '+page.svelte must listen(MENU_NEW_SESSION_EVENT, …)').not.toBeNull();
		for (const gone of ['MENU_NEW_TERMINAL_TAB_EVENT', 'MENU_NEW_TMUX_SESSION_EVENT', 'MENU_NEW_AGENT_SESSION_EVENT']) {
			expect(p, `${gone} is neither imported nor listened to`).not.toMatch(new RegExp(`\\b${gone}\\b`));
		}
		for (const gone of ['openNewTerminalTab', 'openNewTmuxSession', 'openNewAgentSession']) {
			expect(functionBody(p, gone), `${gone} is gone`).toBeNull();
		}
		expect(p).not.toMatch(/\bopenNameInput\(/);
	});

	test('受け口: root の無い窓では何もせず → revealPanel(sessions) → tick → sessionsPanel?.openLaunchMenu()', () => {
		const p = page();
		const text = expand(p, listenArgs(p, 'MENU_NEW_SESSION_EVENT') ?? '');
		expect(text).toMatch(/windowState\.root|rootPicker\.open/);
		const root = text.search(/windowState\.root|rootPicker\.open/);
		const reveal = text.search(/revealPanel\(\s*'sessions'\s*\)/);
		const tick = text.search(/\btick\(\s*\)/);
		const open = text.search(/sessionsPanel\s*\??\.\s*openLaunchMenu\(\s*\)/);
		expect(reveal, "revealPanel('sessions')").toBeGreaterThanOrEqual(0);
		expect(open, 'sessionsPanel?.openLaunchMenu()').toBeGreaterThanOrEqual(0);
		expect(root, 'the root is looked at before the panel is shown').toBeLessThan(reveal);
		expect(reveal).toBeLessThan(tick);
		expect(tick).toBeLessThan(open);
		expect(text).not.toMatch(/revealPanel\(\s*'(?:tmux|agents)'\s*\)/);
	});
});

// ---------------------------------------------------------------------------
// AC-111-6・7・9: 作る(createSession=「+」・New Session…・Open in Terminal の手元の root)
// ---------------------------------------------------------------------------

describe('AC-111-6・7・9 契約7・8・10: createSession(launch, folder?) が名前を聞かずに作って、今のタブの右に開く', () => {
	test('createSession(launch, folder?) があり、root の無い窓では何もしない(最初に root を見る)', () => {
		const p = page();
		const params = functionParams(p, 'createSession');
		expect(params, '+page.svelte declares function createSession(launch, folder?)').not.toBeNull();
		expect(params).toMatch(/^\s*launch\b[^,]*,\s*folder\s*\?/);
		const body = functionBody(p, 'createSession')!;
		const guard = body.search(/rootPicker\.open|windowState\.root/);
		expect(guard, 'createSession looks at the root').toBeGreaterThanOrEqual(0);
		expect(guard).toBeLessThan(body.indexOf('tmux_new_session'));
	});

	test("名前は聞かない: invoke('tmux_new_session', { name: '', launch, … })。folder は渡されたときだけ(Open in Terminal)", () => {
		const body = functionBody(page(), 'createSession')!;
		const at = body.search(/invoke(<[^>]*>)?\(\s*'tmux_new_session'/);
		expect(at, "createSession invokes 'tmux_new_session'").toBeGreaterThanOrEqual(0);
		const call = balanced(body, at);
		expect(call).toMatch(/\{\s*name\s*:\s*''\s*,\s*launch\b/);
		expect(call).toMatch(/\bfolder\b/);
		expect(call, 'no name input, no name of its own').not.toMatch(/nameValue|prompt\(|defaultName/);
		expect(page(), 'the front end no longer makes agent sessions through agent_panel_new_session').not.toMatch(/'agent_panel_new_session'/);
	});

	test('作ったセッションを開く: 手元は openTmuxTab・ssh の root は openRemoteTmuxTab(どちらにも届く)。ターミナルのタブは作らない', () => {
		const text = expand(page(), functionBody(page(), 'createSession')!, 2);
		expect(text).toMatch(/\bopenTmuxTab\(/);
		expect(text).toMatch(/\bopenRemoteTmuxTab\(/);
		expect(text).toMatch(/\.name\b/);
		const own = functionBody(page(), 'createSession')!;
		expect(own).not.toMatch(/workspace\.(?:newTerminalTab|openInTerminal)\(/);
	});

	test('作れなかった(tmux が無い・同じ名前がある・root が無い…)ときは、Sessions のパネルに 1 行を出す(何もタブを作らない)', () => {
		const body = functionBody(page(), 'createSession')!;
		const tryAt = body.search(/\btry\s*\{/);
		const catchAt = body.search(/\bcatch\b/);
		expect(tryAt, 'createSession catches the refusal of tmux_new_session').toBeGreaterThanOrEqual(0);
		expect(catchAt).toBeGreaterThan(tryAt);
		const handler = expand(page(), body.slice(catchAt), 1);
		expect(handler).toMatch(/\bshowAgentsNotice\(|sessionsPanel\s*\??\.\s*showNotice\(/);
		expect(handler).toMatch(/revealPanel\(\s*'sessions'\s*\)/);
	});

	test('「+」(onCreate)も createSession を通る(launch をそのまま渡す)', () => {
		const onCreate = attrValue(sessionsPanelTag(), 'onCreate')!;
		const text = expand(page(), onCreate, 1);
		expect(text).toMatch(/\bcreateSession\(\s*launch\b|\bcreateSession\b/);
	});
});

// ---------------------------------------------------------------------------
// AC-111-8: tmux を使わないターミナルを作る道は ssh の root の Open in Terminal だけ(契約9)
// ---------------------------------------------------------------------------

// 要件111 ステージ2 で改めた(2026-12-20・区分 A=仕様の変更に合わせる。根拠= req-111.md 契約19・AC-111-15〔ssh の root の窓にも
// 契約9・AC-111-8 を当てる。Open in Terminal も接続先の tmux〕)。前= workspace.openInTerminal( は 1 か所(openFolderInTerminal の
// ssh の root の分岐)・後= どこにも無く、openFolderInTerminal は root を問わず createSession('shell', folder) だけ。
describe('AC-111-8 契約9・19: workspace.newTerminalTab( と workspace.openInTerminal( を呼ぶ所が無い(ssh の root の窓も)', () => {
	test('workspace.newTerminalTab( は +page のどこにも無い', () => {
		expect(page()).not.toMatch(/workspace\.newTerminalTab\(/);
	});

	test('workspace.openInTerminal( は +page のどこにも無く、openFolderInTerminal は root を問わず createSession(\'shell\', folder)', () => {
		const p = page();
		expect(p.match(/workspace\.openInTerminal\(/g) ?? []).toHaveLength(0);
		const body = functionBody(p, 'openFolderInTerminal');
		expect(body).not.toBeNull();
		expect(body).not.toMatch(/workspace\.openInTerminal\(/);
		expect(body).toMatch(/\bcreateSession\(\s*'shell'\s*,\s*folder\s*\)/);
	});

	// 「控えに残った種類 terminal のタブは起動し直しで空のタブに戻る」(AC-111-8 の後半)は、今のまま
	// terminal-tab.acceptance.test.ts「parseWorkspaceSnapshot は terminal の中身を empty に戻し、id と並びと表のタブは保つ」が固定している。
});

// ---------------------------------------------------------------------------
// AC-111-11・契約9: セッションのタブもターミナルと同じ扱い(ssh の見出し・Go to Path)
// ---------------------------------------------------------------------------

describe('AC-111-11 (m)・契約9: セッションのタブ(kind tmux)にもターミナルのタブと同じ扱いを当てる', () => {
	test('frontTabIsTerminal(帯のホスト・focusChanged)は kind terminal と tmux', () => {
		const p = page();
		const at = p.search(/const\s+frontTabIsTerminal\s*=/);
		expect(at, '+page.svelte keeps const frontTabIsTerminal').toBeGreaterThanOrEqual(0);
		const line = p.slice(at, p.indexOf(';', at) + 1);
		expect(line).toMatch(/['"]terminal['"]/);
		expect(line).toMatch(/['"]tmux['"]/);
	});

	test('Go to Path(handleMenuGoTo)は、表が terminal か tmux のタブなら右隣に空のタブを作ってからバーを開く', () => {
		const body = functionBody(page(), 'handleMenuGoTo')!;
		expect(body).not.toBeNull();
		const text = expand(page(), body, 1);
		expect(text).toMatch(/\.kind\s*===\s*['"]tmux['"]|['"]tmux['"]\s*===\s*[\w$?.]*\.kind\b/);
		expect(text).toMatch(/newEmptyTab\(/);
	});
});
