/**
 * 要件98 ステージ2 の受け入れテスト — `+page.svelte`・`Dashboard.svelte`・`AgentsWindowView.svelte`・ストアのつなぎ方(ソース走査。
 * unit プロジェクト)(docs/requirements/req-98.md 契約10・11・13・14 / AC-98-7・AC-98-9 のページ側)。
 *
 * 部品の振る舞いは `src/components/Dashboard.req98-remote.wiring.test.ts`・`src/components/agents/MachinesSheet.req98.wiring.test.ts`・
 * `src/components/TerminalView.req98-remote.wiring.test.ts`。+page を JSDOM にマウントする土台が無いので(ステージ1 の
 * `dashboard-tmux.page-wiring.acceptance.test.ts` と同じ流儀)、ページの文字面を固定する。
 *
 * **実装の前に赤になる理由**: `<Dashboard>` にマシンの prop が無い・`MENU_SSH_MACHINES_EVENT` を聞いていない・`<MachinesSheet` が無い・
 * TerminalView の tmux に host が無い・ストアに `newRemoteTmuxTab` が無い。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-10)
 * - `<Dashboard … remoteHosts={…} onAddSshMachine={…} onOpenRemoteTmux={…} onRevealRemoteTmux={…}>`(どれも式。`[]` の固定は不可)
 *   - `remoteHosts`: `invoke('agents_ssh_hosts')` の答えの `selected`(ページが読み、シートで変えたら読み直す)
 *   - `onAddSshMachine`・`listen(MENU_SSH_MACHINES_EVENT, …)`: 同じシートを開く(どちらの道も `agents_ssh_hosts` を読む)
 *   - `onOpenRemoteTmux(host, session, detach)`: この窓に `findTmuxTab(ws, session, host)` があれば表に、無ければ
 *     `invoke('tmux_reveal', { session, host })` → false なら `workspace.newRemoteTmuxTab(session, host)`(ステージ1 の openTmuxTab のリモート版)
 *   - `onRevealRemoteTmux(host, session)`: `findTmuxTab(ws, session, host)` があれば Dashboard を閉じて(`closeDashboard(` か
 *     `handleDashboardTrigger(`)表にし true
 * - `<MachinesSheet … onSetRemoteHosts={…}>` を書類の窓に描く(import は `components/agents/MachinesSheet.svelte`)。`onSetRemoteHosts` は
 *   `invoke('agents_set_remote_hosts', { hosts })` の後に `agents_ssh_hosts` を読み直す(Agents の窓のページと同じ)
 * - TerminalView の `tmux={{ … }}` に `host: tab.content.host`
 * - `src/stores/workspace.svelte.ts`: リモートのタブは別のメソッド `newRemoteTmuxTab(session: string, host: string)` で作る。本体は
 *   `newTmuxTabIn(this.state, session, host)`・`this.state =`・`windowState.clearDocument()`(この Mac の `newTmuxTab(session: string)` は
 *   要件95 の `tmux-tabs.page-wiring.req95.acceptance.test.ts` が `newTmuxTabIn(this.state, session)` に固定しているので、そのまま)
 * - `Dashboard.svelte`: `$lib/dashboard-tmux` の `REMOTE_TMUX_REFRESH_INTERVAL_MS`・`REMOTE_TMUX_NOT_INSTALLED_MESSAGE`・
 *   `ADD_SSH_MACHINE_LABEL`・`dashboardRemoteTmuxRoots`・`sshMachineHomeUri` と、`$lib/agents/snapshot` の `machineNote`・`remoteReason`・
 *   `SSH_BADGE` を import して使う(文言を重ねて書かない)
 * - シートは 1 つの部品(契約11): `AgentsWindowView.svelte` は `./MachinesSheet.svelte` を import して `<MachinesSheet` を描く。
 *   `data-testid="machines-sheet"` を書く .svelte は `components/agents/MachinesSheet.svelte` だけ
 *
 * ## 判断の記録(test-writer 2026-12-10)
 * - 受け口の文字面は、属性の式と、そこから名指しする関数の本体(3 段まで)を合わせて見る(関数の分け方は縛らない=ステージ1 と同じ)
 * - 書類の窓は既存の `agents_ssh_hosts`・`agents_set_remote_hosts` をそのまま呼ぶ(新しい command を作らない=オーケストレーターの方針 1。
 *   書類の窓のゲートはすべての command を通すので、Rust の側の変更は要らない=acceptance_req98b.rs の見張り)
 */
import { describe, expect, test } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const SRC = resolve(__dirname, '..');
const read = (rel: string) => {
	try {
		return readFileSync(resolve(SRC, rel), 'utf-8');
	} catch {
		return '';
	}
};
const page = () => withoutComments(read('routes/+page.svelte'));
const dashboard = () => withoutComments(read('components/Dashboard.svelte'));

function withoutComments(src: string): string {
	return src
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/(^|[^:'"`])\/\/[^\n]*/gm, '$1');
}

function balanced(src: string, from: number, open = '(', close = ')'): string {
	const at = src.indexOf(open, from);
	if (at === -1) throw new Error(`no ${open} after ${from}`);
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

const SKIP = new Set(['listen', 'void', 'await', 'if', 'for', 'while', 'invoke', 'return', 'async', 'function', 'const', 'let', 'new', 'tick', 'alert', 'event']);

function expand(src: string, text: string, depth = 3): string {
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

function openTag(src: string, component: string): string {
	const at = src.search(new RegExp(`<${component}\\b`));
	expect(at, `renders <${component}`).toBeGreaterThanOrEqual(0);
	let depth = 0;
	for (let i = at; i < src.length; i++) {
		const c = src[i];
		if (c === '{') depth++;
		else if (c === '}') depth--;
		else if (c === '>' && depth === 0) return src.slice(at, i + 1);
	}
	throw new Error(`unterminated <${component}`);
}

function attribute(tag: string, name: string): string | null {
	const at = tag.search(new RegExp(`\\b${name}=\\{`));
	if (at === -1) return null;
	const body = balanced(tag, at, '{', '}');
	return body.slice(1, -1);
}

const importsFrom = (src: string, name: string, from: string) =>
	new RegExp(`import\\s*\\{[^}]*\\b${name}\\b[^}]*\\}\\s*from\\s*'${from.replace(/[$/.]/g, (c) => `\\${c}`)}'`).test(src);

const FIND_WITH_HOST = /\bfindTmuxTab\(\s*[^,()]+,\s*[^,()]+,\s*[^,()]+\)/;
const NEW_WITH_HOST = /\bnewRemoteTmuxTab\(\s*[^,()]+,\s*[^,()]+\)/;
const REVEAL_WITH_HOST = /invoke(?:<[^>]*>)?\(\s*'tmux_reveal'\s*,\s*\{[^}]*\bhost\b[^}]*\}/;

describe('AC-98-9・契約14: ページがリモートの行の押し方を受ける', () => {
	test('<Dashboard> に remoteHosts・onAddSshMachine・onOpenRemoteTmux・onRevealRemoteTmux', () => {
		const tag = openTag(page(), 'Dashboard');
		for (const name of ['remoteHosts', 'onAddSshMachine', 'onOpenRemoteTmux', 'onRevealRemoteTmux']) {
			const expr = attribute(tag, name);
			expect(expr, `<Dashboard> gets ${name}`).not.toBeNull();
			expect(expr!.trim(), `${name} is wired, not a fixed value`).not.toMatch(/^\[\s*\]$|^undefined$|^null$/);
		}
		for (const name of ['onOpenTmux', 'onRevealLocalTmux', 'tmuxActive']) {
			expect(attribute(tag, name), `stage 1's ${name} stays`).not.toBeNull();
		}
	});

	test('onOpenRemoteTmux: マシンも見て探し(findTmuxTab の 3 つ目)・tmux_reveal に host・無ければ newRemoteTmuxTab(session, host)', () => {
		const src = page();
		const text = expand(src, attribute(openTag(src, 'Dashboard'), 'onOpenRemoteTmux') ?? '');
		expect(text).toMatch(FIND_WITH_HOST);
		expect(text).toMatch(REVEAL_WITH_HOST);
		expect(text).toMatch(NEW_WITH_HOST);
	});

	test('onRevealRemoteTmux: マシンも見て探し、あれば Dashboard を閉じて表に', () => {
		const src = page();
		const text = expand(src, attribute(openTag(src, 'Dashboard'), 'onRevealRemoteTmux') ?? '');
		expect(text).toMatch(FIND_WITH_HOST);
		expect(text).toMatch(/\b(closeDashboard|handleDashboardTrigger)\(/);
		expect(text).not.toMatch(/'tmux_reveal'/);
	});

	test('TerminalView の tmux に host(リモートのタブは ssh で attach)', () => {
		const src = page();
		const at = src.search(/\btmux=\{\{/);
		expect(at, '+page.svelte passes tmux={{ … }} to TerminalView').toBeGreaterThanOrEqual(0);
		const expr = balanced(src, at, '{', '}');
		expect(expr).toMatch(/\bhost\s*:\s*tab\.content\.host\b/);
		expect(expr).toMatch(/\bsession\s*:\s*tab\.content\.session\b/);
	});

	test('ストアの newRemoteTmuxTab(session, host) が host を渡す(この Mac の newTmuxTab(session) は要件95 のまま)', () => {
		// 周回1 の直し(2026-12-10): 要件95 の既存テストが newTmuxTab(session: string) を固定しているので、リモートは別のメソッドにする。
		const store = withoutComments(read('stores/workspace.svelte.ts'));
		const at = store.search(/\n\s*newRemoteTmuxTab\s*\(\s*session\s*:\s*string\s*,\s*host\s*:\s*string\s*\)/);
		expect(at, 'store must define newRemoteTmuxTab(session: string, host: string)').toBeGreaterThanOrEqual(0);
		const body = balanced(store, store.indexOf('{', at), '{', '}');
		expect(body).toMatch(/\bnewTmuxTabIn\(\s*this\.state\s*,\s*session\s*,\s*host\s*\)/);
		expect(body).toContain('this.state =');
		expect(body).toContain('windowState.clearDocument()');
	});
});

describe('AC-98-7・契約10・11: File ▸ SSH Machines… と Add SSH Machine… が同じシートを開き、同じ一覧を読み書きする', () => {
	test('MENU_SSH_MACHINES_EVENT を $lib/dashboard-tmux から import して聞く。受け口は agents_ssh_hosts を読む', () => {
		const src = page();
		expect(importsFrom(src, 'MENU_SSH_MACHINES_EVENT', '$lib/dashboard-tmux')).toBe(true);
		const at = src.search(/listen\(\s*MENU_SSH_MACHINES_EVENT\s*,/);
		expect(at, 'listen(MENU_SSH_MACHINES_EVENT, …)').toBeGreaterThanOrEqual(0);
		const call = balanced(src, at);
		expect(expand(src, call)).toMatch(/invoke(?:<[^>]*>)?\(\s*'agents_ssh_hosts'/);
	});

	test('Add SSH Machine…(onAddSshMachine)も同じく agents_ssh_hosts を読んでシートを開く', () => {
		const src = page();
		const text = expand(src, attribute(openTag(src, 'Dashboard'), 'onAddSshMachine') ?? '');
		expect(text).toMatch(/invoke(?:<[^>]*>)?\(\s*'agents_ssh_hosts'/);
	});

	test('書類の窓に <MachinesSheet>(Agents の窓と同じ部品)。onSetRemoteHosts は agents_set_remote_hosts({ hosts }) → 読み直す', () => {
		const src = page();
		expect(src).toMatch(/import\s+MachinesSheet\s+from\s+'[^']*components\/agents\/MachinesSheet\.svelte'/);
		const tag = openTag(src, 'MachinesSheet');
		for (const name of ['sshHosts', 'onSetRemoteHosts', 'onDone']) {
			expect(attribute(tag, name) ?? (new RegExp(`\\{${name}\\}`).test(tag) ? name : null), `<MachinesSheet> gets ${name}`).not.toBeNull();
		}
		const set = expand(src, attribute(tag, 'onSetRemoteHosts') ?? 'onSetRemoteHosts');
		expect(set).toMatch(/invoke(?:<[^>]*>)?\(\s*'agents_set_remote_hosts'\s*,\s*\{\s*hosts\s*\}/);
		expect(set).toMatch(/invoke(?:<[^>]*>)?\(\s*'agents_ssh_hosts'/);
	});

	test('シートは 1 つの部品: AgentsWindowView は <MachinesSheet> を描き、machines-sheet を書く .svelte は MachinesSheet.svelte だけ', () => {
		const view = withoutComments(read('components/agents/AgentsWindowView.svelte'));
		expect(view).toMatch(/import\s+MachinesSheet\s+from\s+'\.\/MachinesSheet\.svelte'/);
		expect(view).toMatch(/<MachinesSheet\b/);
		const writers: string[] = [];
		const walk = (dir: string) => {
			for (const name of readdirSync(dir)) {
				const path = join(dir, name);
				if (statSync(path).isDirectory()) walk(path);
				else if (name.endsWith('.svelte') && withoutComments(readFileSync(path, 'utf-8')).includes('data-testid="machines-sheet"')) {
					writers.push(relative(SRC, path));
				}
			}
		};
		walk(SRC);
		expect(writers).toEqual(['components/agents/MachinesSheet.svelte']);
	});
});

describe('契約12・13: Dashboard.svelte は定数と要件94 の文言を使い回す', () => {
	test('$lib/dashboard-tmux の定数と関数を import して使う', () => {
		const src = dashboard();
		for (const name of ['REMOTE_TMUX_REFRESH_INTERVAL_MS', 'REMOTE_TMUX_NOT_INSTALLED_MESSAGE', 'ADD_SSH_MACHINE_LABEL', 'dashboardRemoteTmuxRoots', 'sshMachineHomeUri']) {
			expect(importsFrom(src, name, '$lib/dashboard-tmux'), `Dashboard.svelte imports ${name} from $lib/dashboard-tmux`).toBe(true);
		}
		expect(src).not.toMatch(/['"`]tmux is not installed on this machine\.['"`]/);
		expect(src).not.toMatch(/Add SSH Machine…/);
		expect(src).not.toMatch(/\b10_?000\b/);
	});

	test('見出しの 1 行と ssh の印は $lib/agents/snapshot の machineNote・remoteReason・SSH_BADGE', () => {
		const src = dashboard();
		for (const name of ['machineNote', 'remoteReason', 'SSH_BADGE']) {
			expect(importsFrom(src, name, '$lib/agents/snapshot'), `Dashboard.svelte imports ${name} from $lib/agents/snapshot`).toBe(true);
		}
		expect(src).not.toMatch(/['"`]Can't connect['"`]/);
		expect(src).not.toMatch(/as of /);
	});
});
