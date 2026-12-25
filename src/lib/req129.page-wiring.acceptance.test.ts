/**
 * 要件129 の受け入れテスト — ページ(`+page.svelte`)のつなぎ方・`$lib/dashboard-tmux` の後片付け・足した TS の安全(ソース走査。
 * unit プロジェクト)(docs/requirements/req-129.md 契約1 の 3・4・契約3・契約4 / AC-129-1・AC-129-2・AC-129-4・AC-129-6 のページ側)。
 *
 * 部品の振る舞いは `src/components/Dashboard.req129.wiring.test.ts`、値と純関数は `src/lib/remote-folders.req129.acceptance.test.ts`、
 * Rust は `src-tauri/tests/acceptance_req129.rs`。+page を JSDOM にマウントする土台が無いので(要件98 の page-wiring と同じ流儀)、
 * ページの文字面を固定する。
 *
 * **実装の前に赤になる理由**: `InitWindowResponse` に `dashboard_machine` が無い・`<Dashboard>` に `machine` が無く、要件98 の tmux の
 * props を渡している・ページに Dashboard の tmux の受け口(`openTmuxFromDashboard` など)が残っている・`$lib/dashboard-tmux` に区画の
 * 定数と関数が残っている・`src/lib/remote-folders.ts` が無い。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-22)
 * - `type InitWindowResponse` に `dashboard_machine: DashboardMachine | null`(Rust の `InitWindowResponse.dashboard_machine`)
 * - `<Dashboard … machine={X}>`(X は名前 1 つ。ページの状態)。X は init の答えの `.dashboard_machine` から入れ(代入の右辺に
 *   `.dashboard_machine` が出る)、`applyRoot(` の本体で `X = null`(root を開いたら結びつきが消える=契約1 の 4。Rust の側は
 *   set_root が窓の結びつきを消す)
 * - `<Dashboard>` に要件98 の tmux の props(`tmuxActive`・`onOpenTmux`・`onRevealLocalTmux`・`remoteHosts`・`onAddSshMachine`・
 *   `onOpenRemoteTmux`・`onRevealRemoteTmux`)を渡さない。`sheetOpen`(File ▸ SSH Machines… のシート)・`onPickFolder`・`onOpened` は残す
 * - ページの Dashboard の tmux の受け口 `openTmuxFromDashboard`・`openRemoteTmuxFromDashboard`・`revealLocalTmuxFromDashboard` を外す。
 *   tmux のタブを開く道 `openTmuxTab`・`openRemoteTmuxTab`(パネルと Agents のパネルが使う)と File ▸ SSH Machines…
 *   (`listen(MENU_SSH_MACHINES_EVENT, …)`・`<MachinesSheet`)は残す
 * - `$lib/dashboard-tmux`: 区画だけが使う `DASHBOARD_TMUX_HEADING`・`THIS_MAC_LABEL`・`REMOTE_TMUX_REFRESH_INTERVAL_MS`・
 *   `ADD_SSH_MACHINE_LABEL`・`dashboardTmuxRoots`・`dashboardRemoteTmuxRoots`・`sshMachineHomeUri`・`endTmuxSessionFailedMessage`・
 *   `TmuxRootGroup`・`DashboardTmuxListing` を外す。`REMOTE_TMUX_NOT_INSTALLED_MESSAGE`(TmuxPanel・tmux-tabs)・`MENU_SSH_MACHINES_EVENT`
 *   (2 つのページ)は残す(ファイルの名前は変えない=import を増やさないため)
 * - Dashboard.svelte は `tmux_list`・`tmux_reveal`・`tmux_kill_session`・`$lib/dashboard-tmux`・`$lib/tmux-panel` を使わない
 * - シートは新しい部品 `src/components/RemoteFolderSheet.svelte`。Dashboard.svelte が `import RemoteFolderSheet from './RemoteFolderSheet.svelte'`
 *   して `<RemoteFolderSheet` を描く
 * - 足した TS・Svelte(`src/lib/remote-folders.ts` と、名前に `RemoteFolder`/`remote-folder` を含む `src/` の .ts・.svelte)に要件94
 *   AC-94-12 の禁止の文字列が無い(契約4 の 1)。Svelte の部品は IPC に `list_remote_folders` と `set_root` のほかを使わない
 *
 * ## 判断の記録(test-writer 2026-12-22)
 * - 結びつきの正本は Rust の窓の状態(`WindowState`)。ページは init の答えで受け取り、root を開いたら自分でも消す(reload では
 *   Rust が持っているかぎり init_window がまた返す=root を開くまで結びついたまま)
 */
import { describe, expect, test } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import * as dashboardTmux from './dashboard-tmux';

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
	if (decl < 0) return null;
	const paren = src.indexOf('(', decl);
	const params = balanced(src, paren);
	const brace = src.indexOf('{', paren + params.length);
	return balanced(src, brace, '{', '}');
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
	const at = tag.search(new RegExp(`(?:^|\\s)${name}=\\{`));
	if (at === -1) return null;
	const body = balanced(tag, at, '{', '}');
	return body.slice(1, -1);
}

/** `type Name = { … }` の本体。 */
function typeBody(src: string, name: string): string {
	const at = src.search(new RegExp(`type\\s+${name}\\s*=\\s*\\{`));
	expect(at, `+page.svelte defines type ${name}`).toBeGreaterThanOrEqual(0);
	return balanced(src, src.indexOf('{', at), '{', '}');
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---------------------------------------------------------------------------
// AC-129-2・契約1 の 3・4: ページが窓の結びつきを Dashboard に渡し、root を開いたら消す
// ---------------------------------------------------------------------------

describe('AC-129-2・契約1 の 3・4: init の dashboard_machine → <Dashboard machine>・applyRoot で消す', () => {
	test('InitWindowResponse に dashboard_machine', () => {
		const body = typeBody(page(), 'InitWindowResponse');
		expect(body).toMatch(/\bdashboard_machine\s*:/);
	});

	test('<Dashboard machine={X}>(X はページの状態の名前)', () => {
		const expr = attribute(openTag(page(), 'Dashboard'), 'machine');
		expect(expr, '<Dashboard> gets machine').not.toBeNull();
		expect(expr!.trim()).toMatch(/^[A-Za-z_$][\w$]*$/);
	});

	test('X は init の答えの .dashboard_machine から入り、applyRoot の本体で null に戻る', () => {
		const src = page();
		const name = attribute(openTag(src, 'Dashboard'), 'machine')?.trim() ?? '__missing__';
		expect(src, `${name} = ….dashboard_machine`).toMatch(new RegExp(`\\b${escape(name)}\\s*=\\s*[^;\\n]*\\.dashboard_machine\\b`));
		const apply = functionBody(src, 'applyRoot');
		expect(apply, '+page.svelte defines applyRoot').not.toBeNull();
		expect(apply!, `applyRoot clears ${name}`).toMatch(new RegExp(`\\b${escape(name)}\\s*=\\s*null\\b`));
	});

	test('Select Folder…(onPickFolder)・onOpened・sheetOpen は今のまま', () => {
		const tag = openTag(page(), 'Dashboard');
		expect(attribute(tag, 'onPickFolder')).toBe('selectFolderFromPicker');
		expect(attribute(tag, 'onOpened')).toBe('handleDashboardOpened');
		expect(attribute(tag, 'sheetOpen'), 'File ▸ SSH Machines… の sheet still keeps Escape').not.toBeNull();
	});
});

// ---------------------------------------------------------------------------
// AC-129-4・契約3: 区画 TMUX の後片付け(ページ・Dashboard.svelte・$lib/dashboard-tmux)
// ---------------------------------------------------------------------------

describe('AC-129-4・契約3 の 1・3: ページは Dashboard に tmux を渡さない', () => {
	test('<Dashboard> に要件98 の tmux の props が無い', () => {
		const tag = openTag(page(), 'Dashboard');
		for (const name of ['tmuxActive', 'onOpenTmux', 'onRevealLocalTmux', 'remoteHosts', 'onAddSshMachine', 'onOpenRemoteTmux', 'onRevealRemoteTmux']) {
			expect(attribute(tag, name), `<Dashboard> no longer gets ${name}`).toBeNull();
		}
	});

	test('Dashboard の tmux の受け口を外し、tmux のタブを開く道は残す', () => {
		const src = page();
		for (const gone of ['openTmuxFromDashboard', 'openRemoteTmuxFromDashboard', 'revealLocalTmuxFromDashboard']) {
			expect(src, `${gone} is gone`).not.toMatch(new RegExp(`\\b${gone}\\b`));
		}
		for (const kept of ['openTmuxTab', 'openRemoteTmuxTab']) {
			expect(functionBody(src, kept), `${kept} stays (the panel and the Agents panel use it)`).not.toBeNull();
		}
	});

	test('File ▸ SSH Machines… は残す(MENU_SSH_MACHINES_EVENT を聞き、<MachinesSheet> を描く)', () => {
		const src = page();
		expect(src).toMatch(/import\s*\{[^}]*\bMENU_SSH_MACHINES_EVENT\b[^}]*\}\s*from\s*'\$lib\/dashboard-tmux'/);
		expect(src).toMatch(/listen(?:<[^>]*>)?\(\s*MENU_SSH_MACHINES_EVENT\s*,/);
		expect(src).toMatch(/<MachinesSheet\b/);
	});
});

describe('AC-129-4・契約3 の 1・3: Dashboard.svelte は tmux を読まない', () => {
	test('tmux の command・$lib/dashboard-tmux・$lib/tmux-panel を使わない', () => {
		const src = dashboard();
		expect(src.length, 'Dashboard.svelte exists').toBeGreaterThan(0);
		for (const needle of ["'tmux_list'", "'tmux_reveal'", "'tmux_kill_session'", "'tmux_open'", "'$lib/dashboard-tmux'", "'$lib/tmux-panel'", 'dashboard-tmux', 'Add SSH Machine']) {
			expect(src, `Dashboard.svelte must not contain ${needle}`).not.toContain(needle);
		}
		expect(src).not.toMatch(/\bsection\s+class="dashboard-tmux"|class="dashboard-tmux"/);
	});

	test('シートは新しい部品 RemoteFolderSheet.svelte で、Dashboard が描く', () => {
		expect(read('components/RemoteFolderSheet.svelte').length, 'src/components/RemoteFolderSheet.svelte exists').toBeGreaterThan(0);
		const src = dashboard();
		expect(src).toMatch(/import\s+RemoteFolderSheet\s+from\s+'\.\/RemoteFolderSheet\.svelte'/);
		expect(src).toMatch(/<RemoteFolderSheet\b/);
	});

	test('Select Folder… のリモートの道は $lib/remote-folders の command と関数を使う', () => {
		// 2026-12-22 直した(新規テストの内部矛盾): 定数を定義する lib/remote-folders.ts 自身は「書き直さない」の対象から外す
		// (remote-folders.req129.acceptance.test.ts がそこに `LIST_REMOTE_FOLDERS_COMMAND = 'list_remote_folders'` を求める)。
		const users = remoteFolderSources().filter(([rel]) => rel.replace(/\\/g, '/') !== 'lib/remote-folders.ts');
		const pieces = [dashboard(), ...users.map(([, text]) => withoutComments(text))].join('\n');
		expect(pieces).toMatch(/from\s*'\$lib\/remote-folders'/);
		expect(pieces).toMatch(/\bLIST_REMOTE_FOLDERS_COMMAND\b/);
		expect(pieces).toMatch(/\bremoteFolderRootUri\(/);
		expect(pieces, 'the command name is not written again').not.toMatch(/['"`]list_remote_folders['"`]/);
	});
});

describe('AC-129-4・契約3 の 3: $lib/dashboard-tmux は残すものだけ', () => {
	const mod = dashboardTmux as unknown as Record<string, unknown>;

	test('区画だけが使っていた値と関数を外す', () => {
		for (const name of [
			'DASHBOARD_TMUX_HEADING',
			'THIS_MAC_LABEL',
			'REMOTE_TMUX_REFRESH_INTERVAL_MS',
			'ADD_SSH_MACHINE_LABEL',
			'dashboardTmuxRoots',
			'dashboardRemoteTmuxRoots',
			'sshMachineHomeUri',
			'endTmuxSessionFailedMessage',
		]) {
			expect(name in mod, `$lib/dashboard-tmux no longer exports ${name}`).toBe(false);
		}
		const src = withoutComments(read('lib/dashboard-tmux.ts'));
		for (const type of ['TmuxRootGroup', 'DashboardTmuxListing']) {
			expect(src, `$lib/dashboard-tmux no longer defines ${type}`).not.toMatch(new RegExp(`\\b${type}\\b`));
		}
	});

	// 要件111 で改めた(2026-12-23・仕様の変更に合わせる。根拠= req-111.md 契約1): tmux のパネル(TmuxPanel.svelte)は Sessions のパネル
	// (SessionsPanel.svelte)に替わった。前= TmuxPanel.svelte が使う・後= SessionsPanel.svelte が使う(期待は同じ)。
	// 要件111 ステージ2 で改めた(2026-12-23・区分 A=仕様の変更に合わせる。根拠= req-111.md 契約19・契約10・AC-111-15〔ssh の root の窓で
	// AC-111-9 と同じ〕): ssh の root の窓のパネルも手元と同じ 2 行(`tmux is not installed.` と入れ方)を出すので、SessionsPanel はこの定数を
	// 使わない(使わないことは tmux-panel.req108.acceptance.test.ts が見る)。前= SessionsPanel.svelte が使う・後= routes/+page.svelte が
	// $lib/dashboard-tmux から import し、Rust の答えの文と `===` で比べる。定数の値・tmux-tabs.ts・MENU_SSH_MACHINES_EVENT の期待は同じ。
	test('ページ・リモートのタブ・File ▸ SSH Machines… が使う 2 つは残す', () => {
		expect(mod.REMOTE_TMUX_NOT_INSTALLED_MESSAGE).toBe('tmux is not installed on this machine.');
		expect(mod.MENU_SSH_MACHINES_EVENT).toBe('menu_ssh_machines');
		expect(page()).toMatch(/import\s*\{[^}]*\bREMOTE_TMUX_NOT_INSTALLED_MESSAGE\b[^}]*\}\s*from\s*'\$lib\/dashboard-tmux'/);
		expect(page(), 'the page compares Rust’s answer with it').toMatch(/===\s*REMOTE_TMUX_NOT_INSTALLED_MESSAGE\b/);
		expect(withoutComments(read('lib/layout/tmux-tabs.ts'))).toMatch(/\bREMOTE_TMUX_NOT_INSTALLED_MESSAGE\b/);
		expect(withoutComments(read('routes/agents/+page.svelte'))).toMatch(/\bMENU_SSH_MACHINES_EVENT\b/);
	});
});

// ---------------------------------------------------------------------------
// AC-129-6・契約4 の 1: 足した TS・Svelte の安全
// ---------------------------------------------------------------------------

/** `src/` の .ts・.svelte のうち、名前に RemoteFolder / remote-folder を含むもの(テストを除く)。 */
function remoteFolderSources(): [string, string][] {
	const found: [string, string][] = [];
	const walk = (dir: string) => {
		for (const name of readdirSync(dir)) {
			const path = join(dir, name);
			if (statSync(path).isDirectory()) {
				walk(path);
				continue;
			}
			if (!/\.(ts|svelte)$/.test(name) || /\.test\.ts$/.test(name)) continue;
			if (/remote-?folder/i.test(name)) found.push([relative(SRC, path), readFileSync(path, 'utf-8')]);
		}
	};
	walk(SRC);
	return found;
}

const FORBIDDEN = [
	'.claude', '.codex', '.credentials', 'oauth', 'api.anthropic.com', 'keychain', 'Keychain',
	'fetch(', 'XMLHttpRequest', 'WebSocket', 'localStorage', 'sessionStorage', 'indexedDB',
];

describe('AC-129-6・契約4 の 1: 足した TS・Svelte に AC-94-12 の禁止の文字列が無い・リモートに書かない', () => {
	test('src/lib/remote-folders.ts があり、名前に remote-folder を含むファイルのどれにも禁止の文字列が無い', () => {
		const sources = remoteFolderSources();
		expect(sources.map(([rel]) => rel), 'src/lib/remote-folders.ts exists').toContain('lib/remote-folders.ts');
		for (const [rel, text] of sources) {
			for (const needle of FORBIDDEN) {
				expect(text, `${rel} must not contain ${JSON.stringify(needle)}`).not.toContain(needle);
			}
		}
	});

	test('シートの部品(.svelte)が呼ぶ command は list_remote_folders と set_root だけ(リモートに書かない)', () => {
		for (const [rel, text] of remoteFolderSources().filter(([r]) => r.endsWith('.svelte'))) {
			const src = withoutComments(text);
			const commands = [...src.matchAll(/invoke(?:<[^>]*>)?\(\s*['"`]([\w]+)['"`]/g)].map((m) => m[1]);
			for (const command of commands) {
				expect(['list_remote_folders', 'set_root'], `${rel} calls ${command}`).toContain(command);
			}
		}
	});

	test('Dashboard.svelte にも禁止の文字列が無い', () => {
		const src = dashboard();
		for (const needle of FORBIDDEN) {
			expect(src, `Dashboard.svelte must not contain ${JSON.stringify(needle)}`).not.toContain(needle);
		}
	});
});
