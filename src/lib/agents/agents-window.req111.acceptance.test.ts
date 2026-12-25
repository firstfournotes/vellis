/**
 * 要件111 ステージ1 第2周b の受け入れテスト — Agents の窓は今のまま(docs/requirements/req-111.md 契約15・AC-111-13。unit プロジェクト)。
 *
 * **見張り**: 今の Agents の窓は、エージェントのプロセスから作る行(Rust の snapshot)だけを並べ、tmux のセッションの一覧
 * (`tmux_list`)も Sessions のパネルの行(`$lib/sessions/session-rows`・Rust の `crate::sessions`)も使わない。だから Terminal の
 * セッションは出ない。要件111 の実装でこれが崩れない(Sessions のパネルの行の作り方を Agents の窓に持ち込まない・窓の名前を
 * Sessions に替えない)ことを、ソースの字面で見張る。実装の前から緑でよい(区分: 見張り)。
 *
 * - 窓の名前: ページの `<title>` と Rust の `AGENTS_WINDOW_TITLE` と View ▸ の項目が `Agents`
 * - Agents の窓の部品(`src/routes/agents/+page.svelte`・`src/components/agents/*.svelte`)が `tmux_list`・`agent_panel_list`・
 *   Sessions のパネルの行と種類(`$lib/sessions/`・`SessionsPanel`・`SESSION_KIND_LABELS`)を使わない
 * - Rust の snapshot(`src-tauri/src/agents/**`)が `crate::sessions`・`tmux_list` を使わず、行の `kind` に書く値が
 *   `claude` / `codex` だけ(`terminal`・`shell` の行を作らない)
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const REPO_ROOT = resolve(__dirname, '../../..');

/** `dir` の下の、名前が `pattern` に合うファイル(テストを除く)。 */
function filesUnder(dir: string, pattern: RegExp): Array<[string, string]> {
	const out: Array<[string, string]> = [];
	const walk = (abs: string, rel: string) => {
		for (const name of readdirSync(abs).sort()) {
			const next = join(abs, name);
			const nextRel = `${rel}/${name}`;
			if (statSync(next).isDirectory()) walk(next, nextRel);
			else if (pattern.test(name) && !/\.(test|spec)\.ts$/.test(name)) out.push([nextRel, readFileSync(next, 'utf8')]);
		}
	};
	walk(resolve(REPO_ROOT, dir), dir);
	return out;
}

/** Rust の行の注釈(`//`・`///`・`//!`)を除く(説明の中の語で誤って当たらないように)。 */
const stripRustComments = (src: string) =>
	src
		.split('\n')
		.map((line) => line.replace(/\/\/.*$/, ''))
		.join('\n');

describe('AC-111-13・契約15: Agents の窓の名前は Agents のまま(見張り)', () => {
	it('ページの <title> は Agents', () => {
		const page = readFileSync(resolve(REPO_ROOT, 'src/routes/agents/+page.svelte'), 'utf8');
		expect(page).toMatch(/<title>Agents<\/title>/);
		expect(page).not.toMatch(/<title>Sessions<\/title>/);
	});

	it('Rust の AGENTS_WINDOW_TITLE は "Agents"・View ▸ の項目も "Agents"', () => {
		const mod = readFileSync(resolve(REPO_ROOT, 'src-tauri/src/agents/mod.rs'), 'utf8');
		expect(mod).toMatch(/pub const AGENTS_WINDOW_TITLE: &str = "Agents";/);
		const menu = stripRustComments(readFileSync(resolve(REPO_ROOT, 'src-tauri/src/menu.rs'), 'utf8'));
		expect(menu).toMatch(/CheckMenuItem::with_id\(\s*app,\s*AGENTS_ITEM_ID,\s*"Agents"/);
	});
});

describe('AC-111-13・契約15: Agents の窓に Terminal のセッションは出ない(見張り)', () => {
	const windowSources = [
		...filesUnder('src/routes/agents', /\.(svelte|ts)$/),
		...filesUnder('src/components/agents', /\.(svelte|ts)$/),
	];

	it('見張る部品がある(ページと AgentsWindowView)', () => {
		const names = windowSources.map(([rel]) => rel);
		expect(names).toContain('src/routes/agents/+page.svelte');
		expect(names).toContain('src/components/agents/AgentsWindowView.svelte');
	});

	it('Agents の窓の部品は tmux_list・agent_panel_list と Sessions のパネルの行・種類を使わない', () => {
		for (const [rel, src] of windowSources) {
			expect(src, `${rel} reads no tmux session list`).not.toMatch(/['"`]tmux_list['"`]/);
			expect(src, `${rel} reads no Sessions panel list`).not.toMatch(/['"`]agent_panel_list['"`]/);
			expect(src, `${rel} makes no Sessions panel rows`).not.toMatch(/\$lib\/sessions\/|sessions\/session-rows/);
			expect(src, `${rel} does not embed the Sessions panel`).not.toMatch(/SessionsPanel/);
			expect(src, `${rel} has no session kinds`).not.toMatch(/SESSION_KIND_(LABELS|MARKS)|sessionKindOf|buildSessionRows/);
		}
	});

	it('Rust の snapshot(src-tauri/src/agents)は crate::sessions・tmux_list を使わない', () => {
		const rust = filesUnder('src-tauri/src/agents', /\.rs$/);
		expect(rust.length).toBeGreaterThan(0);
		for (const [rel, raw] of rust) {
			const src = stripRustComments(raw);
			expect(src, `${rel} does not use the Sessions rows`).not.toMatch(/crate::sessions\b|\bsessions::(attach_session_agents|machine_rows)/);
			expect(src, `${rel} does not call the tmux_list command`).not.toMatch(/\btmux_list\s*\(/);
		}
	});

	it('Rust の snapshot の行の kind に書く値は claude / codex だけ(terminal・shell の行を作らない)', () => {
		const kinds = new Set<string>();
		for (const [, raw] of filesUnder('src-tauri/src/agents', /\.rs$/)) {
			for (const m of stripRustComments(raw).matchAll(/\bkind:\s*"([A-Za-z_-]+)"/g)) kinds.add(m[1]!);
		}
		expect(kinds.size, 'the rows set their kind somewhere').toBeGreaterThan(0);
		for (const kind of kinds) expect(['claude', 'codex'], `kind "${kind}"`).toContain(kind);
	});
});
