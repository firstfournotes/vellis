/**
 * 要件111(Sessions のパネル)ステージ2 の受け入れテスト — +page の配線(ソース走査。unit プロジェクト)
 * (docs/requirements/req-111.md 契約19・AC-111-15: ssh の root の窓にも契約1〜16 を当てる)
 *
 * - Open in Terminal(openFolderInTerminal)と New Session… ▸ Terminal / Claude Code / Codex(createSession)は、ssh の root の窓でも
 *   `tmux_new_session` で接続先の tmux にセッションを作り、そのセッションのタブ(host を持つ tmux のタブ)を開く。種類 terminal の
 *   タブ(この Mac のログインシェルから `ssh -t` するターミナル)を作る道は無い
 * - 接続先に tmux が無ければ何も作らず、パネルが読み直して tmux が無い知らせ(`tmux is not installed.` と入れ方)を出す。作れなかった
 *   1 行(showNotice)を重ねない(手元の P6 と同じ)。Rust は接続先に tmux が無いと `REMOTE_TMUX_NOT_INSTALLED_MESSAGE`
 *   (`tmux is not installed on this machine.`。Dashboard・Agents の窓と同じ文)で答えるので、ページはこれも「tmux が無い」として扱う
 *
 * 種類 terminal のタブの口が無いこと(workspace.openInTerminal・newTerminalTab)は sessions-panel.page-wiring.req111.acceptance.test.ts
 * (AC-111-8)と terminal-open-link.page-wiring・terminal-tabs.page-wiring、ツリーからのドロップは drop.req111s2.acceptance.test.ts、
 * パネルの知らせは components/SessionsPanel.tmux-req108.wiring.test.ts、Rust は src-tauri/tests/acceptance_req111s2.rs。
 *
 * ## 判断の記録(test-writer 2026-12-20)
 * - 接続先に tmux が無いときの Rust の答えの文は変えない(Dashboard・Agents の窓の Open も同じ文を使う)。ページの createSession の
 *   catch で TMUX_NOT_INSTALLED_MESSAGE と同じに扱う(どちらの文かを判定する関数に分けてもよい=式と、そこから呼ぶ関数の本体を見る)
 *
 * ## 赤の源
 * 今の openFolderInTerminal は ssh の root で workspace.openInTerminal(folder) を呼ぶ。createSession の catch は
 * REMOTE_TMUX_NOT_INSTALLED_MESSAGE を知らず、`tmux is not installed on this machine.` を showNotice で重ねる。
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SRC = resolve(__dirname, '../..');
const page = () => withoutComments(readFileSync(resolve(SRC, 'routes/+page.svelte'), 'utf-8'));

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

const SKIP = new Set(['void', 'await', 'if', 'else', 'for', 'while', 'invoke', 'return', 'async', 'function', 'const', 'let', 'new', 'tick', 'catch', 'try']);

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

/** createSession の `catch (…) { … }` の本体。 */
function createSessionCatch(): string {
	const body = functionBody(page(), 'createSession');
	expect(body, '+page.svelte must keep createSession(launch, folder?)').not.toBeNull();
	const at = body!.search(/\bcatch\s*\(/);
	expect(at, 'createSession catches the failure').toBeGreaterThanOrEqual(0);
	const paren = balanced(body!, at);
	return balanced(body!, body!.indexOf('{', at + paren.length), '{', '}');
}

describe('契約19・AC-111-15: ssh の root の窓の Open in Terminal と New Session… は接続先の tmux に作る', () => {
	test('openFolderInTerminal は root を問わず createSession(\'shell\', folder) だけ(ssh -t のターミナルのタブを作らない)', () => {
		const body = functionBody(page(), 'openFolderInTerminal');
		expect(body, '+page.svelte must keep openFolderInTerminal(folder)').not.toBeNull();
		expect(body).toMatch(/\bcreateSession\(\s*'shell'\s*,\s*folder\s*\)/);
		expect(body).not.toMatch(/workspace\.(openInTerminal|newTerminalTab)\(/);
		expect(body).not.toMatch(/['"`]ssh:\/\/|startsWith\(\s*['"`]ssh/);
	});

	test('createSession は ssh の root でも tmux_new_session に folder を渡し、作ったセッションを host のタブで開く', () => {
		const body = functionBody(page(), 'createSession') ?? '';
		expect(body).toMatch(/invoke(?:<[^>]*>)?\(\s*'tmux_new_session'\s*,\s*\{\s*name:\s*''\s*,\s*launch\s*,\s*folder\s*\}\s*\)/);
		expect(body, 'no branch that refuses or opens something else for an ssh root').not.toMatch(/workspace\.(openInTerminal|newTerminalTab)\(|terminal_spawn/);
		expect(body).toMatch(/\bopenRemoteTmuxTab\(\s*machine\s*,\s*created\.name/);
	});
});

describe('契約19・10・AC-111-15: 接続先に tmux が無ければ何も作らず、パネルが tmux の無い知らせを出す(作れなかった 1 行を重ねない)', () => {
	test('+page は REMOTE_TMUX_NOT_INSTALLED_MESSAGE を $lib/dashboard-tmux から読む', () => {
		expect(page()).toMatch(/import\s*\{[^}]*\bREMOTE_TMUX_NOT_INSTALLED_MESSAGE\b[^}]*\}\s*from\s*['"]\$lib\/dashboard-tmux['"]/);
	});

	test('createSession の catch は REMOTE_TMUX_NOT_INSTALLED_MESSAGE も TMUX_NOT_INSTALLED_MESSAGE と同じく読み直し(refreshSessions)にし、showNotice に渡さない', () => {
		const handler = createSessionCatch();
		const text = expand(page(), handler);
		expect(text, 'the catch knows the machine’s no-tmux line').toMatch(/\bREMOTE_TMUX_NOT_INSTALLED_MESSAGE\b/);
		expect(text).toMatch(/\bTMUX_NOT_INSTALLED_MESSAGE\b/);
		const refresh = handler.search(/refreshSessions\(/);
		const notice = handler.search(/showNotice\(/);
		expect(refresh, 'the panel reads again (its own two lines)').toBeGreaterThanOrEqual(0);
		expect(notice, 'other failures are still the one line').toBeGreaterThanOrEqual(0);
		// showNotice より前の最後の `if (…)` が「tmux が無い」の分かれ目で、その条件(と、そこから呼ぶ関数の本体)に 2 つの文の判定がある
		// (showNotice は else の側=tmux が無い文は渡らない)。
		const beforeNotice = handler.slice(0, notice);
		const ifs = [...beforeNotice.matchAll(/\bif\s*\(/g)];
		expect(ifs.length, 'a branch decides between reading again and the one line').toBeGreaterThan(0);
		const lastIf = ifs[ifs.length - 1]!.index ?? 0;
		const cond = expand(page(), balanced(beforeNotice, lastIf));
		expect(cond).toMatch(/\bTMUX_NOT_INSTALLED_MESSAGE\b/);
		expect(cond).toMatch(/\bREMOTE_TMUX_NOT_INSTALLED_MESSAGE\b/);
	});
});
