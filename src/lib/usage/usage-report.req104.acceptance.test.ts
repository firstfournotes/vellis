/**
 * 要件104 ステージ1 周回2 の受け入れテスト(TS の側)— Usage の窓の数字の書き方(AC-104-13 の純関数)と、Usage の窓・帯の TS の
 * 安全と不変の走査(AC-104-8 の改め・契約5・6・追補a の A8)。docs/requirements/req-104.md。unit プロジェクト。
 * 窓の振る舞いは src/components/usage/UsageWindowPage.req104.wiring.test.ts、帯の棒は src/lib/agents/usage-bars.req104.acceptance.test.ts。
 *
 * ## 実装への約束(test-writer 2026-12-13 周回2 が決めた形。implementer はこれに従う)
 *
 * `src/lib/usage/usage-report.ts`(新しいファイル。依存なし)
 * ```ts
 * // Rust の `usage_report` の答え(src-tauri/src/agents/usage_report.rs の UsageReport を serde でそのまま)
 * export type UsagePeriod = '24h' | '7d' | '30d' | '90d';
 * export type ProviderFilter = 'all' | 'claude' | 'codex';
 * export type EnvironmentFilter = 'all' | 'local';
 * export type Provider = 'claude' | 'codex';
 * export interface UsageTotal { sessions; input; cache_write; cache_read; output; processed; cached_input; uncached_input; cost_usd; cache_savings_usd }  // 全部 number
 * export interface ProviderTotal { provider: Provider; sessions: number; processed: number; cost_usd: number; unpriced: boolean }
 * export interface SeriesPoint { start_ms: number; processed: number; cost_usd: number }
 * export interface ModelTotal { model: string; provider: Provider; processed: number; cost_usd: number | null }
 * export interface UsageReport { period; provider; environment; start_ms; end_ms; bucket: 'hour' | 'day'; total: UsageTotal; providers: ProviderTotal[];
 *   series: SeriesPoint[]; models: ModelTotal[]; unpriced_models: boolean; prices_as_of: string }
 * export const USAGE_PERIODS: ReadonlyArray<{ value: UsagePeriod; label: string }>;   // 24h 'Past 24h'・7d '7 days'・30d '30 days'・90d '90 days'(この順)
 * export const USAGE_PROVIDERS: ReadonlyArray<{ value: ProviderFilter; label: string }>;   // all 'All providers'・claude 'Claude Code'・codex 'Codex'
 * export const USAGE_ENVIRONMENTS: ReadonlyArray<{ value: EnvironmentFilter; label: string }>;  // all 'All environments'・local 'This Mac'(ステージ1 は 2 つ)
 * export const UNPRICED_NOTE = 'Some models have no price';   // 文の先頭。続きは実装で決めてよい
 * export function formatTokens(n: number): string;            // 999 → '999'・1234 → '1.2K'・1_500_000 → '1.5M'・10_300_000_000 → '10.3B'(小数 1 桁・'.0' は付けない)
 * export function formatUsd(usd: number | null | undefined): string;            // 1234.5 → '$1,234.50'・null → '—'
 * export function formatEstimatedUsd(usd: number | null | undefined): string;   // 'Estimated $1,234.50'・null → '—'
 * export function shareText(part: number | null | undefined, whole: number): string;  // 6 / 10.3 → '58%'・whole が 0 か part が null → '—'
 * ```
 *
 * ## 赤の源
 * `./usage-report` が無いので import で赤。走査は `src/routes/usage/+page.svelte`・`src/components/usage/UsageWindowView.svelte`・
 * `src/lib/agents/usage-bars.ts` が無いので赤(未実装)。
 *
 * ## 判断の記録(test-writer 2026-12-13 周回2)
 * - 数字の書き方: トークンは参考の画像の `10.3B` に合わせて K/M/B と小数 1 桁。費用は en-US の 3 桁区切りと小数 2 桁(既存の `Estimated $1.23` の続き)
 * - Usage の窓の部品は `src/components/usage/` に置く(AC-56-3 の部品の集合 STAGE2_COMPONENT_FILES は `src/components/` 直下だけを見るので、
 *   集合は変えない)。その代わり、ここでハードコードの色・`{@html}` を同じ強さで走査する
 * - 依存の固定は Rust の側(acceptance_req104_window.rs の 15)も見ているが、TS の側でも鍵の集合を固定する(「依存なしの SVG」の守り)
 * - Usage の窓は capability が無いので、窓の木(routes/usage から import されるもの)が invoke してよいのは `usage_limits`・`usage_report`・`get_theme`
 *   (Rust の USAGE_WINDOW_COMMANDS と同じ集合)。`listen`・`getCurrentWindow` は使ってよいが失敗を握る(振る舞いはページの wiring テストで見る)
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
	UNPRICED_NOTE,
	USAGE_ENVIRONMENTS,
	USAGE_PERIODS,
	USAGE_PROVIDERS,
	formatEstimatedUsd,
	formatTokens,
	formatUsd,
	shareText,
} from './usage-report';

// ---------------------------------------------------------------------------
// helpers(agents-window.acceptance.test.ts と同じ流儀)
// ---------------------------------------------------------------------------

const here = fileURLToPath(new URL('.', import.meta.url));
const srcRoot = join(here, '..', '..');
const repoRoot = join(srcRoot, '..');

function readOrEmpty(abs: string): string {
	try {
		return readFileSync(abs, 'utf8');
	} catch {
		return '';
	}
}

/** `//` の行コメント(URL の `://` は残す)・ブロックコメント・HTML のコメントを剥がす。 */
function stripComments(src: string): string {
	return src
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.split('\n')
		.map((line) => {
			const i = line.indexOf('//');
			if (i < 0) return line;
			if (i > 0 && line[i - 1] === ':') return line;
			return line.slice(0, i);
		})
		.join('\n');
}

/** フォルダの下の .ts / .svelte(テストを除く)。 */
function sourcesUnder(relDir: string): Array<[string, string]> {
	const out: Array<[string, string]> = [];
	const walk = (dir: string, prefix: string) => {
		let entries: string[];
		try {
			entries = readdirSync(dir).sort();
		} catch {
			return;
		}
		for (const name of entries) {
			const path = join(dir, name);
			if (statSync(path).isDirectory()) walk(path, `${prefix}${name}/`);
			else if (/\.(ts|svelte)$/.test(name) && !/\.test\.ts$/.test(name)) out.push([`${prefix}${name}`, stripComments(readFileSync(path, 'utf8'))]);
		}
	};
	walk(join(srcRoot, relDir), `src/${relDir}/`);
	return out;
}

/** 本要件で足す TS / Svelte(Usage の窓・帯の棒)。 */
function req104Sources(): Array<[string, string]> {
	const bars = readOrEmpty(join(srcRoot, 'lib/agents/usage-bars.ts'));
	return [
		...sourcesUnder('routes/usage'),
		...sourcesUnder('components/usage'),
		...sourcesUnder('lib/usage'),
		...(bars ? [['src/lib/agents/usage-bars.ts', stripComments(bars)] as [string, string]] : []),
	];
}

/** Usage の窓で描かれるもの = `src/routes/usage/` の下と、そこから(推移的に)import される .svelte / $lib・相対の .ts。 */
function usageWindowSources(): Array<[string, string]> {
	const seen = new Map<string, string>();
	const queue: string[] = [];
	const enqueue = (abs: string) => {
		if (seen.has(abs)) return;
		const text = readOrEmpty(abs);
		if (!text) return;
		seen.set(abs, stripComments(text));
		queue.push(abs);
	};
	let names: string[] = [];
	try {
		names = readdirSync(join(srcRoot, 'routes/usage')).sort();
	} catch {
		names = [];
	}
	for (const name of names) if (/\.(svelte|ts)$/.test(name) && !/\.test\.ts$/.test(name)) enqueue(join(srcRoot, 'routes/usage', name));
	// +layout.ts は全部の窓に効く(get_theme を呼ぶ)
	enqueue(join(srcRoot, 'routes/+layout.ts'));
	while (queue.length) {
		const abs = queue.shift()!;
		const text = seen.get(abs)!;
		for (const m of text.matchAll(/from\s+'([^']+)'/g)) {
			const spec = m[1]!;
			let target: string | null = null;
			if (spec.startsWith('$lib/')) target = join(srcRoot, 'lib', spec.slice('$lib/'.length));
			else if (spec.startsWith('.')) target = join(abs, '..', spec);
			if (!target) continue;
			if (target.endsWith('.svelte') || target.endsWith('.ts')) enqueue(target);
			else {
				enqueue(`${target}.ts`);
				enqueue(`${target}.svelte.ts`);
			}
		}
	}
	return Array.from(seen.entries()).map(([abs, text]) => [abs.slice(srcRoot.length - 'src'.length), text]);
}

const COLOR_LITERAL = /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|oklch\(|oklab\(|\b(?:red|blue|green|yellow|orange|gray|grey|black|white)\b\s*[;"'}]/;
const isCjk = (s: string) => /[぀-ヿ㐀-䶿一-鿿＀-￯]/.test(s);

// ---------------------------------------------------------------------------
// 数字の書き方
// ---------------------------------------------------------------------------

describe('AC-104-13: how the Usage window writes its numbers', () => {
	it('formatTokens: as is under 1000, then K / M / B with one decimal and no ".0"', () => {
		expect(formatTokens(0)).toBe('0');
		expect(formatTokens(999)).toBe('999');
		expect(formatTokens(1_234)).toBe('1.2K');
		expect(formatTokens(1_000_000)).toBe('1M');
		expect(formatTokens(1_500_000)).toBe('1.5M');
		expect(formatTokens(8_000_000_000)).toBe('8B');
		expect(formatTokens(10_300_000_000)).toBe('10.3B');
		expect(formatTokens(2_298_500_000)).toBe('2.3B');
		expect(formatTokens(42_000_000_000)).toBe('42B');
	});

	it('formatUsd / formatEstimatedUsd: two decimals, thousands grouped; every cost says Estimated; unknown is —', () => {
		expect(formatUsd(1234.5)).toBe('$1,234.50');
		expect(formatUsd(0.04)).toBe('$0.04');
		expect(formatUsd(0)).toBe('$0.00');
		expect(formatUsd(null)).toBe('—');
		expect(formatUsd(undefined)).toBe('—');
		expect(formatEstimatedUsd(1234.5)).toBe('Estimated $1,234.50');
		expect(formatEstimatedUsd(321.25)).toBe('Estimated $321.25');
		expect(formatEstimatedUsd(null)).toBe('—');
	});

	it('shareText: rounded percent of the whole; — when the part is unknown or the whole is 0', () => {
		expect(shareText(6e9, 10.3e9)).toBe('58%');
		expect(shareText(3e9, 10.3e9)).toBe('29%');
		expect(shareText(1.3e9, 10.3e9)).toBe('13%');
		expect(shareText(1000, 1234.5)).toBe('81%');
		expect(shareText(null, 1234.5)).toBe('—');
		expect(shareText(5, 0)).toBe('—');
	});

	it('the choices: periods, providers, environments (stage 1: this Mac only), and the note of models without a price', () => {
		expect(USAGE_PERIODS).toEqual([
			{ value: '24h', label: 'Past 24h' },
			{ value: '7d', label: '7 days' },
			{ value: '30d', label: '30 days' },
			{ value: '90d', label: '90 days' },
		]);
		expect(USAGE_PROVIDERS).toEqual([
			{ value: 'all', label: 'All providers' },
			{ value: 'claude', label: 'Claude Code' },
			{ value: 'codex', label: 'Codex' },
		]);
		expect(USAGE_ENVIRONMENTS).toEqual([
			{ value: 'all', label: 'All environments' },
			{ value: 'local', label: 'This Mac' },
		]);
		expect(UNPRICED_NOTE.startsWith('Some models have no price')).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// AC-104-8 の改め — 安全と不変(TS の側)
// ---------------------------------------------------------------------------

describe('AC-104-8: the Usage window and the bars, scanned', () => {
	it('the page and its view exist: routes/usage/+page.svelte renders components/usage/UsageWindowView.svelte', () => {
		const page = readOrEmpty(join(srcRoot, 'routes/usage/+page.svelte'));
		expect(page.length, 'src/routes/usage/+page.svelte exists').toBeGreaterThan(0);
		expect(stripComments(page)).toContain('UsageWindowView');
		expect(readOrEmpty(join(srcRoot, 'components/usage/UsageWindowView.svelte')).length, 'src/components/usage/UsageWindowView.svelte exists').toBeGreaterThan(0);
		expect(readOrEmpty(join(srcRoot, 'lib/agents/usage-bars.ts')).length, 'src/lib/agents/usage-bars.ts exists').toBeGreaterThan(0);
	});

	it('the Usage window invokes only usage_limits, usage_report and get_theme (Rust\'s USAGE_WINDOW_COMMANDS), and uses both of its own', () => {
		const allowed = new Set(['usage_limits', 'usage_report', 'get_theme']);
		const sources = usageWindowSources();
		expect(sources.some(([rel]) => rel.endsWith('routes/usage/+page.svelte'))).toBe(true);
		expect(sources.some(([rel]) => rel.endsWith('components/usage/UsageWindowView.svelte')), 'the page renders the view').toBe(true);
		const seen = new Set<string>();
		for (const [rel, src] of sources) {
			for (const m of src.matchAll(/invoke(?:<[^>]*>)?\(\s*'([a-z_]+)'/g)) {
				expect(allowed.has(m[1]!), `${rel}: invoke('${m[1]}') is not available in the Usage window`).toBe(true);
				seen.add(m[1]!);
			}
		}
		for (const cmd of ['usage_report', 'usage_limits']) expect(seen.has(cmd), `the Usage window must use ${cmd}`).toBe(true);
		const rust = readOrEmpty(join(repoRoot, 'src-tauri/src/commands/gate.rs'));
		expect(rust).toContain('pub const USAGE_WINDOW_COMMANDS: &[&str] = &["usage_limits", "usage_report", "get_theme"];');
	});

	it('契約5 の 3: no {@html} (the /cost text and every name are drawn as text)', () => {
		const svelte = req104Sources().filter(([rel]) => rel.endsWith('.svelte'));
		expect(svelte.length).toBeGreaterThanOrEqual(2);
		for (const [rel, src] of svelte) expect(src, `${rel}: {@html} would render text as markup`).not.toContain('{@html');
		const view = readOrEmpty(join(srcRoot, 'components/agents/AgentsWindowView.svelte'));
		expect(stripComments(view)).not.toContain('{@html');
	});

	it('AC-56-3: no hard-coded colour in the new parts (<style>, style attributes and script strings) — tokens only', () => {
		for (const [rel, src] of req104Sources()) {
			if (rel.endsWith('.svelte')) {
				const style = [...src.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');
				expect(style, `${rel}: <style> colours come from tokens (var(--…))`).not.toMatch(COLOR_LITERAL);
				const markup = src.replace(/<style[^>]*>[\s\S]*?<\/style>/g, '').replace(/<script[^>]*>[\s\S]*?<\/script>/g, '');
				for (const m of markup.matchAll(/\b(?:style(?::[-\w]+)?|fill|stroke|stop-color)\s*=\s*("[^"]*"|'[^']*'|\{[^}]*\})/g)) {
					expect(m[0], `${rel}: ${m[0]} must use a token`).not.toMatch(COLOR_LITERAL);
				}
			}
			const script = rel.endsWith('.svelte') ? [...src.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n') : src;
			for (const m of script.matchAll(/'([^'\n]*)'|"([^"\n]*)"|`([^`]*)`/g)) {
				const text = m[1] ?? m[2] ?? m[3] ?? '';
				expect(text, `${rel}: a string with a colour literal`).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
			}
		}
	});

	it('A8・契約5: the front end reads nothing of Claude Code or Codex itself, sends nothing out, keeps nothing (Rust reads the records)', () => {
		const forbidden = ['.claude', '.codex', '.credentials', 'settings.json', 'oauth', 'api.anthropic.com', 'fetch(', 'XMLHttpRequest', 'WebSocket', 'localStorage', 'sessionStorage', 'indexedDB'];
		const sources = req104Sources();
		expect(sources.length).toBeGreaterThanOrEqual(4);
		for (const [rel, src] of sources) {
			for (const needle of forbidden) expect(src, `${rel} must not contain ${JSON.stringify(needle)}`).not.toContain(needle);
		}
	});

	it('the words on screen are English', () => {
		for (const [rel, src] of req104Sources()) expect(isCjk(src), `${rel} contains CJK text`).toBe(false);
	});

	it('契約6 の 1: no dependency is added (the graph is plain SVG): package.json keeps its sets', () => {
		const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as { dependencies: Record<string, string>; devDependencies: Record<string, string> };
		expect(Object.keys(pkg.dependencies).sort()).toEqual([
			'@codemirror/commands', '@codemirror/language', '@codemirror/language-data', '@codemirror/state', '@codemirror/view', '@lezer/highlight',
			'@shikijs/rehype', '@tauri-apps/api', '@tauri-apps/plugin-dialog', '@tauri-apps/plugin-opener',
			'@xterm/addon-fit', '@xterm/addon-search', '@xterm/addon-unicode11', '@xterm/addon-webgl', '@xterm/xterm',
			'mdast-util-to-markdown', 'mdast-util-to-string', 'mermaid',
			'prosemirror-commands', 'prosemirror-dropcursor', 'prosemirror-gapcursor', 'prosemirror-history', 'prosemirror-inputrules', 'prosemirror-keymap',
			'prosemirror-model', 'prosemirror-schema-list', 'prosemirror-state', 'prosemirror-tables', 'prosemirror-transform', 'prosemirror-view',
			'rehype-parse', 'rehype-raw', 'rehype-sanitize', 'rehype-stringify', 'remark-gfm', 'remark-parse', 'remark-rehype', 'three', 'unified', 'unist-util-visit',
		]);
		expect(Object.keys(pkg.devDependencies).sort()).toEqual([
			'@sveltejs/adapter-static', '@sveltejs/kit', '@sveltejs/vite-plugin-svelte', '@tauri-apps/cli', '@testing-library/svelte', '@testing-library/user-event',
			'@types/hast', '@types/mdast', '@types/node', '@types/three', '@wdio/cli', '@wdio/globals', '@wdio/local-runner', '@wdio/mocha-framework', '@wdio/spec-reporter',
			'expect-webdriverio', 'happy-dom', 'jsdom', 'shiki', 'svelte', 'svelte-check', 'tsx', 'typescript', 'vite', 'vitest', 'webdriverio',
		]);
	});

	it('契約6: capabilities and the CSP are not touched for the Usage window (no capability names it)', () => {
		const dir = join(repoRoot, 'src-tauri/capabilities');
		const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
		for (const f of files) {
			const json = JSON.parse(readFileSync(join(dir, f), 'utf8')) as { windows?: string[] };
			expect(json.windows ?? [], `${f} must not grant the usage window anything`).not.toContain('usage');
		}
	});
});
