/**
 * Issue #979(要件94 の試用: Agents の窓の root の見出しが小さく薄くて気づかない)の受け入れテスト — 2 周目。
 * 由谷の試用の決定(2026-12-09 21:52「B案が良いです。rootの頭の・は>見たいなのにして、クリックするとカードを閉じられる
 * ようにしてください」= 案B: root ごとのカード。モック= docs/review/issue-979-agents-tree-mock.html の `.mB`)の形を、
 * 部品 `AgentsWindowView.svelte` の `<style>`・Agents のページ `src/routes/agents/+page.svelte` の `<style>`・
 * `src/styles/app.css`・`src/styles/theme.css` から解いた計算されたスタイルと、描いた DOM で見る(component プロジェクト・JSDOM)。
 *
 * jsdom の getComputedStyle は var() を解かず、部品の `<style>` も当てないので、ここで小さな cascade を組む:
 * - 規則の出どころ: `app.css`(@media の中は見ない)・部品の `<style>`・ページの `<style>`(Svelte の scope の class の分、
 *   詳細度に class 1 つを足す。`:global(x)` は x に開き、セレクタのすべてが `:global` なら scope の class を足さない)
 * - 要素の並び: 実際に描いた DOM の祖先。セレクタの当たりは jsdom の `Element.matches`(`:hover` / `:focus-visible` は
 *   当たらない=静止の状態を見る。`:has()` は当たる)。`::before` は宿主の `matches` で見る
 * - 継承する性質: font-size・font-weight・color・letter-spacing。継承しない性質: background-color・border の 4 辺の
 *   width / style / color・4 隅の radius・padding・margin・transform・rotate・content・display・row-gap
 *   (短縮形 `font`・`background`・`border`・`border-<辺>`・`border-width|style|color`・`border-radius`・`padding`・`margin`・
 *   `gap` は longhand に開く)
 * - UA の既定: h1〜h6・b/strong・ul/ol/p の余白・button(大きさ・色・枠・背景・padding は UA まかせ=ここでは「不明」とし、
 *   比べる値がそれに頼っていたら赤にする)・block の要素の display
 * - トークン: theme.css の節ごと(ライトの `:root`・手動ダーク・System のダーク・印刷)に var() を解く
 *
 * 判定するもの(案B の受け入れ基準。テーマの節すべてで):
 * - B1 カード: root の組(`agents-root`)の枠が 4 辺とも 1px solid `--color-border-strong`・4 隅の角丸が `--radius-md`・
 *      背景が `--color-bg-surface`。窓の地(カードの祖先で背景を塗るいちばん近いもの)が `--color-bg-base` で、カードの背景と違う
 * - B1 字下げ: カードの左の端が、マシンの見出しの名前(`agents-machine-name`)の文字の始まりより右(マシンの節の中で測る)
 * - B1 余白: 並んだカードの間に縦の余白がある(#1 の `.agents-root + .agents-root` の線の代わり。線では区切らない)
 * - B2 見出しの帯(`agents-root-heading` の button): 背景が `--color-accent-soft`。開いているときは帯の下に 1px solid
 *      `--color-border-strong` の線(button か、button とカードの間の要素の下の辺、または行の ul の上の辺)・畳んだときは線なし
 * - B2 root の名前と数: `agents-root-title` の textContent(空白を詰めたもの)は `rootHeading(group)` のまま。その中の
 *      文字を、名前の部分(先頭の `group.name`)と数の部分(`(n)` / `(n · k waiting)`)に分け、それぞれの文字を持つ要素の
 *      計算値を見る(数を別の span に分けてよい。1 つの文字の塊が名前と数をまたいだら赤):
 *      名前= 13px(`--text-md`)で行の本文より大きい・太さ 700 以上・色 `--color-text-primary`。
 *      数= 太字でない(600 未満)・色 `--color-text-secondary`
 * - B3 開閉の印(シェブロン): `agents-root-heading` の中の `[data-testid="agents-root-chevron"]` の要素、それが無ければ
 *      button の `::before`。形は (a) 右向きの文字(› ❯ 〉 ⟩ ❭ ❱ > ＞ ﹥)か下向きの文字(⌄ ˅ ﹀)、または (b) 文字が空で、
 *      隣り合う 2 辺だけに枠線がある形(CSS の枠線のシェブロン)。▸ ▶ ► ▹ ▷ は不可。
 *      向き= 形の元の向き + 回転(`transform` の rotate()/matrix() と `rotate` の和)。畳んだとき右(0°)・開いたとき下(90°)
 *      (±1°)。回転が効く box であること(inline のままでない、または親が flex / grid)。
 *      色= 文字なら color、枠線なら見えている辺の色が `--color-text-muted` か `--color-text-secondary`
 * - B4 畳む: 帯(button)の中のどの要素を押しても(button 自身・名前・数・ヒント・シェブロンの要素)、aria-expanded が
 *      false になり、カードの中に行も ul も無くなって見出しの帯だけになる。もう一度押すと開いて行が戻る
 * - B5 行: 行の状態の文字(`agent-status-*`)の始まりが、カードの中で見出しの帯の中身の始まり(button の左の padding の内側)
 *      より右。各カードの最後の行の下の線が無い(幅 0 か none)。状態の文字の太さが 500 以上 600 未満。行の本文
 *      (`agent-name-*`)は `--text-sm`(12px)のまま
 * - B6 マシンの見出し: 15px(`--text-lg`)・太さ 700 以上で、root の名前より大きい
 * - B7 新しい design token を足さない(theme.css の `--text-*` は今の 5 つ・今の値のまま、部品の `<style>` が使う var() は
 *      起点の theme.css にあるトークンだけ、部品の中で custom property を宣言しない)
 * - 親のヒント(`agents-root-hint`)は `--color-text-muted` のまま(#1 の制約を残す)
 * - 3 周目(reviewer の差し戻し F1・nit N1・N2。2026-12-09):
 *   - B1 (page) 窓のキャンバス: ビューを実際のページの枠(`src/app.html` の `body > div[style="display: contents"]` と
 *     +page.svelte の `main.agents-window`)に入れて描いたとき、文書のキャンバスの色(html の背景。html が透明なら body の背景)
 *     が `--color-bg-base`。ビューと html の間の箱(main・枠の div・body・html)は、塗るなら `--color-bg-base`
 *     (ビューの箱の外に窓の地と違う色が見えないこと。実機では 100vh の箱の下に html/body の背景が 32px 見えていた)
 *   - B5 状態の文字(`agent-status-*`)の色が `--color-text-secondary`(N1)。Issue #986 で改めた(2026-12-10 由谷承認の既存テストの
 *     書き換え 1): 記号と状態の文字(`display.symbol`・`display.label`)は状態ごとのトークン(待ちの 4 つ= `--color-warning-text`・
 *     working= `--color-success-text`・done= `--color-accent-text`・error= `--color-danger-text`・idle / unknown=
 *     `--color-text-secondary`)、詳細(` · <detail>`)は `--color-text-secondary` のまま。9 つの状態の親の行と子の行で見る。
 *     状態の文字の中を記号+文字の部分と詳細の部分に分け、それぞれの文字を持つ要素の色を見る(1 つの文字の塊が両方を
 *     またいだら赤)。要素の `style` 属性の `color` も解く(`colorWithInline`)。textContent は今のまま
 *   - B2 畳んだ状態でも root の名前は 13px・700 以上・primary、数は 600 未満・secondary(N2)
 *
 * 要件122(2026-12-21 test-writer が足した。describe.each の最後の「要件122」の 5 つ): 行の頭の開閉の印(`agent-twisty-<key>`・
 * `subagent-twisty-<id>`)は root の印と同じシェブロン(印の中の最初の要素か、印の ::before を枠線か「›」などの字で描く。三角は不可)で、
 * 畳む=右(>)・開く=下(∨)・色は muted か secondary。印の幅は固定の長さで、子の無い行の空き(`*-twisty-space-*`)も同じ幅。サブエージェントの
 * 行の字は行の名前より小さく、入れ子の段は 1 つ上の段より右から始まる(字下げはスタイルシートで。この検査は style 属性の余白を読まない)。
 * 終わった行(`data-state="finished"`)は薄い(opacity < 1)・作業中と止まっている? は薄くない。説明(`subagent-desc-<id>`)は 1 行で切れて「…」。
 *
 * 判定しないもの: 見た目の釣り合い・シェブロンの大きさ・ホバーの色(試用で見る)。実機の計算値と押して畳む/開くは
 * `tests/e2e/specs/issue979-root-heading-gate.e2e.ts`。既存のテスト(AC-94-14・AC-94-26・AC-94-28・roots の配線)は
 * 書き換えずにそのまま流す。
 *
 * ## 赤の源(Issue #986 の実装の前 = d38432a6)
 * B5 (Issue #986): theme.css に `--color-warning-text`・`--color-success-text`・`--color-danger-text` が無い(var() が解けない)。
 * 足したあとも、記号と状態の文字が `--color-text-secondary` のままなら赤。
 *
 * ## 赤の源(3 周目の実装の前 = 778bc098)
 * B1 (page): app.css の `html, body` が `--color-bg-surface` を塗り、+page.svelte も部品も Agents の文書の html/body を
 * 塗り直していない。B5 の色・畳んだ B2 は 778bc098 で緑(見張り)。
 *
 * ## 赤の源(2 周目の実装の前 = fcbe170b)
 * カードの枠・角丸・背景が無い(窓の地が `--color-bg-surface`)・帯の背景と下の線が無い・root の名前が 600・数が名前と
 * 同じ 600 / primary・開閉の印が ▸・カードと行の字下げが無い・最後の行に下線・状態の文字が 600・カードの間の余白が 0。
 * 押して畳む/開く・マシンの見出し・トークンの縛りは #1 のままで緑(形が変わっても崩さないための見張り)。
 */
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';

import AgentsWindowView from './AgentsWindowView.svelte';
import {
	rootHeading,
	type AgentRow,
	type AgentsSnapshot,
	type MachineGroup,
	type RootGroup,
	type RowStatus,
	type StatusDisplay,
	type SubagentRow,
} from '$lib/agents/snapshot';

const REPO_ROOT = resolve(__dirname, '../../..');
const COMPONENT_FILE = resolve(REPO_ROOT, 'src/components/agents/AgentsWindowView.svelte');
const THEME_CSS = resolve(REPO_ROOT, 'src/styles/theme.css');
const APP_CSS = resolve(REPO_ROOT, 'src/styles/app.css');
const PAGE_FILE = resolve(REPO_ROOT, 'src/routes/agents/+page.svelte');

/**
 * Issue #979 の起点(2026-12-09 の main = 0c3fe5ef)の theme.css のライトの `:root` が定義するトークン(101 名)。
 * 「新しい design token を足さない」= 部品の `<style>` が使う var() はこの中だけ(ほかの部品・ほかの要件が
 * theme.css にトークンを足しても、このテストは赤にならない)。
 */
const TOKENS_AT_ISSUE_979: readonly string[] = [
	'--space-1', '--space-2', '--space-3', '--space-4', '--space-5', '--space-6', '--radius-sm', '--radius-md',
	'--font-ui', '--font-doc', '--font-mono', '--text-xs', '--text-sm', '--text-md', '--text-lg', '--text-xl',
	'--doc-size', '--doc-leading', '--doc-measure', '--leading-ui',
	'--pane-header-font-size', '--pane-header-font-weight', '--pane-header-letter-spacing',
	'--duration-fast', '--duration-base', '--duration-slow', '--ease-out',
	'--color-bg-base', '--color-bg-surface', '--color-bg-raised', '--color-bg-hover', '--color-bg-active',
	'--color-text-primary', '--color-text-secondary', '--color-text-muted', '--color-border', '--color-border-strong',
	'--color-accent', '--color-accent-text', '--color-on-accent', '--color-accent-soft', '--color-selection',
	'--color-focus-ring', '--color-danger', '--color-success', '--color-warning', '--color-danger-soft',
	'--color-success-soft', '--color-warning-soft', '--color-shadow', '--color-emphasis', '--shadow-1', '--shadow-2',
	'--ft-md', '--ft-html', '--ft-pdf', '--ft-img', '--ft-video', '--ft-audio', '--ft-3d', '--ft-code', '--ft-folder',
	'--color-find-match', '--color-find-current', '--color-find-current-text',
	'--color-terminal-background', '--color-terminal-foreground', '--color-terminal-cursor', '--color-terminal-cursor-accent',
	'--color-terminal-selection', '--color-terminal-black', '--color-terminal-red', '--color-terminal-green',
	'--color-terminal-yellow', '--color-terminal-blue', '--color-terminal-magenta', '--color-terminal-cyan',
	'--color-terminal-white', '--color-terminal-bright-black', '--color-terminal-bright-red', '--color-terminal-bright-green',
	'--color-terminal-bright-yellow', '--color-terminal-bright-blue', '--color-terminal-bright-magenta',
	'--color-terminal-bright-cyan', '--color-terminal-bright-white',
	'--color-graph-1', '--color-graph-2', '--color-graph-3', '--color-graph-4', '--color-graph-5', '--color-graph-6',
	'--color-graph-7', '--color-graph-8',
	'--color-bg-primary', '--color-bg-secondary', '--color-bg-tree-hover', '--color-bg-tree-active',
	'--color-text-hover', '--color-text-placeholder', '--color-text-danger',
];

/** Issue #979 の起点の文字の大きさのトークン(ライトの `:root` と印刷の節のどちらも同じ値)。 */
const TEXT_TOKENS_AT_ISSUE_979: Readonly<Record<string, string>> = {
	'--text-xs': '11px',
	'--text-sm': '12px',
	'--text-md': '13px',
	'--text-lg': '15px',
	'--text-xl': '20px',
};

// ─── a small CSS reader ─────────────────────────────────────────────────────────────────────────

interface Block {
	prelude: string;
	body: string;
	children: Block[] | null;
}
interface Decl {
	prop: string;
	value: string;
	important: boolean;
}

const stripComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '');

/** The index just past the string that starts at `i` (a quote). */
function skipString(css: string, i: number): number {
	const q = css[i];
	let j = i + 1;
	while (j < css.length && css[j] !== q) j += css[j] === '\\' ? 2 : 1;
	return j + 1;
}

function parseBlocks(cssIn: string): Block[] {
	const css = stripComments(cssIn);
	const out: Block[] = [];
	let i = 0;
	let start = 0;
	while (i < css.length) {
		const ch = css[i];
		if (ch === '"' || ch === "'") {
			i = skipString(css, i);
			continue;
		}
		if (ch === ';') {
			start = i + 1; // a top-level statement (@import / @charset): not a rule
			i++;
			continue;
		}
		if (ch === '{') {
			let depth = 1;
			let j = i + 1;
			while (j < css.length && depth > 0) {
				const c = css[j];
				if (c === '"' || c === "'") {
					j = skipString(css, j);
					continue;
				}
				if (c === '{') depth++;
				else if (c === '}') depth--;
				j++;
			}
			const prelude = css.slice(start, i).trim();
			const body = css.slice(i + 1, j - 1);
			out.push({ prelude, body, children: prelude.startsWith('@') ? parseBlocks(body) : null });
			i = j;
			start = i;
			continue;
		}
		i++;
	}
	return out;
}

/** Split at `sep` outside parentheses, brackets and strings. */
function splitTop(s: string, sep: string): string[] {
	const parts: string[] = [];
	let depth = 0;
	let cur = '';
	for (let i = 0; i < s.length; i++) {
		const ch = s[i]!;
		if (ch === '"' || ch === "'") {
			const j = skipString(s, i);
			cur += s.slice(i, j);
			i = j - 1;
			continue;
		}
		if (ch === '(' || ch === '[') depth++;
		else if (ch === ')' || ch === ']') depth--;
		if (depth === 0 && ch === sep) {
			parts.push(cur);
			cur = '';
			continue;
		}
		cur += ch;
	}
	parts.push(cur);
	return parts;
}

function parseDecls(body: string): Decl[] {
	return splitTop(body, ';')
		.map((d) => d.trim())
		.filter((d) => d.includes(':'))
		.map((d) => {
			const at = d.indexOf(':');
			let value = d.slice(at + 1).trim();
			const important = /!\s*important\s*$/i.test(value);
			if (important) value = value.replace(/!\s*important\s*$/i, '').trim();
			return { prop: d.slice(0, at).trim().toLowerCase(), value, important };
		});
}

function componentStyle(): string {
	const src = readFileSync(COMPONENT_FILE, 'utf8');
	const m = /<style[^>]*>([\s\S]*?)<\/style>/.exec(src);
	if (!m) throw new Error('AgentsWindowView.svelte has no <style>');
	return m[1]!;
}

/** The Agents page's `<style>` (src/routes/agents/+page.svelte; empty when it has none). */
function pageStyle(): string {
	const m = /<style[^>]*>([\s\S]*?)<\/style>/.exec(readFileSync(PAGE_FILE, 'utf8'));
	return m ? m[1]! : '';
}

/**
 * A selector of a Svelte `<style>` as the browser gets it: each `:global(x)` opened to `x` (a leading bare `:global ` makes
 * the rest global), and whether any part of it stays scoped (then Svelte adds its scoping class).
 */
function svelteSelector(sel: string): { selector: string; scoped: boolean } {
	const bare = /^:global\s+(?!\()/.exec(sel);
	if (bare) return { selector: sel.slice(bare[0].length).trim(), scoped: false };
	let out = '';
	let rest = '';
	let i = 0;
	const open = ':global(';
	while (i < sel.length) {
		const at = sel.indexOf(open, i);
		if (at < 0) {
			out += sel.slice(i);
			rest += sel.slice(i);
			break;
		}
		out += sel.slice(i, at);
		rest += sel.slice(i, at);
		let depth = 1;
		let j = at + open.length;
		for (; j < sel.length && depth > 0; j++) {
			if (sel[j] === '(') depth++;
			else if (sel[j] === ')') depth--;
		}
		out += sel.slice(at + open.length, j - 1);
		i = j;
	}
	return { selector: out.trim(), scoped: rest.replace(/[\s>+~]/g, '') !== '' };
}

// ─── theme.css: the tokens of each section ───────────────────────────────────────────────────────

type Tokens = Record<string, string>;
function declsToTokens(decls: Decl[]): Tokens {
	const t: Tokens = {};
	for (const d of decls) if (d.prop.startsWith('--')) t[d.prop] = d.value;
	return t;
}

function themeSections(): { light: Tokens; darkManual: Tokens; darkSystem: Tokens; print: Tokens } {
	const blocks = parseBlocks(readFileSync(THEME_CSS, 'utf8'));
	const norm = (s: string) => s.replace(/\s+/g, ' ').replace(/'/g, '"').trim();
	const top = (sel: string) => blocks.find((b) => b.children === null && norm(b.prelude) === sel);
	const inMedia = (media: string, sel: string) =>
		blocks.find((b) => b.children !== null && norm(b.prelude) === media)?.children?.find((c) => norm(c.prelude) === sel);
	const light = top(':root');
	const dark = top(':root[data-theme="dark"]');
	const sys = inMedia('@media (prefers-color-scheme: dark)', ':root:not([data-theme="light"])');
	const print = inMedia('@media print', ':root:root:root');
	if (!light || !dark || !sys || !print) throw new Error('theme.css: a theme section is missing (light / dark / system dark / print)');
	const base = declsToTokens(parseDecls(light.body));
	return {
		light: base,
		darkManual: { ...base, ...declsToTokens(parseDecls(dark.body)) },
		darkSystem: { ...base, ...declsToTokens(parseDecls(sys.body)) },
		print: { ...base, ...declsToTokens(parseDecls(print.body)) },
	};
}

/** Substitute every var() with the section's tokens (recursively; the fallback when the token is not defined). */
function substitute(value: string, tokens: Tokens, depth = 0): string {
	if (depth > 30) throw new Error(`var() nests too deep: ${value}`);
	const at = value.indexOf('var(');
	if (at < 0) return value;
	let depthP = 0;
	let end = -1;
	for (let j = at + 3; j < value.length; j++) {
		if (value[j] === '(') depthP++;
		else if (value[j] === ')') {
			depthP--;
			if (depthP === 0) {
				end = j;
				break;
			}
		}
	}
	if (end < 0) throw new Error(`unbalanced var(): ${value}`);
	const inner = value.slice(at + 4, end);
	const [nameRaw, ...rest] = splitTop(inner, ',');
	const name = nameRaw!.trim();
	let replacement: string;
	if (name in tokens) replacement = substitute(tokens[name]!, tokens, depth + 1);
	else if (rest.length > 0) replacement = substitute(rest.join(',').trim(), tokens, depth + 1);
	else throw new Error(`var(${name}) is not defined in theme.css`);
	return substitute(value.slice(0, at) + replacement + value.slice(end + 1), tokens, depth + 1);
}


// ─── the cascade ─────────────────────────────────────────────────────────────────────────────────

const INHERITED = ['font-size', 'font-weight', 'color', 'letter-spacing'] as const;
type Inh = (typeof INHERITED)[number];
const SIDES = ['top', 'right', 'bottom', 'left'] as const;
type Side = (typeof SIDES)[number];
const CORNERS = ['top-left', 'top-right', 'bottom-right', 'bottom-left'] as const;

/** The non-inherited longhands looked at here, with their initial values. */
const INITIAL: Readonly<Record<string, string>> = {
	'background-color': 'transparent',
	...Object.fromEntries(SIDES.flatMap((s) => [[`border-${s}-width`, 'medium'], [`border-${s}-style`, 'none'], [`border-${s}-color`, 'currentcolor']])),
	...Object.fromEntries(CORNERS.map((c) => [`border-${c}-radius`, '0'])),
	...Object.fromEntries(SIDES.map((s) => [`padding-${s}`, '0'])),
	...Object.fromEntries(SIDES.map((s) => [`margin-${s}`, '0'])),
	transform: 'none',
	rotate: 'none',
	content: 'normal',
	display: 'inline',
	'row-gap': 'normal',
	// 要件122 で足した(2026-12-21・期待を変えない整理: 見る性質を足しただけで、上の性質の扱いは変わらない): 開閉の印・終わった行の薄さ・説明の 1 行
	opacity: '1',
	'overflow-x': 'visible',
	'text-overflow': 'clip',
	position: 'static',
	width: 'auto',
	// 要件122 ステージ2 で足した(2026-12-21・期待を変えない整理: 見る性質を足しただけ): サブエージェントの一覧が縮むこと
	'min-width': 'auto',
};
const NON_INHERITED = Object.keys(INITIAL);
/** Inherited longhands read straight from the cascade (not carried in Computed): see `inheritedValue`. */
const WRAP_LONGHANDS = ['white-space', 'text-wrap-mode', 'text-wrap'] as const;
const LONGHANDS = new Set<string>([...INHERITED, ...NON_INHERITED, ...WRAP_LONGHANDS]);

interface Rule {
	selectors: string[];
	decls: Decl[];
	order: number;
	scoped: boolean; // the component's <style> (Svelte adds a scoping class)
	label: string;
}

let rulesCache: Rule[] | null = null;
function rules(): Rule[] {
	if (rulesCache) return rulesCache;
	const out: Rule[] = [];
	let order = 0;
	const add = (css: string, svelte: boolean, file: string) => {
		for (const b of parseBlocks(css)) {
			if (b.children !== null) continue; // @media / @supports: not the resting screen state
			const raw = splitTop(b.prelude, ',').map((s) => s.trim()).filter(Boolean);
			const label = `${file} ${b.prelude.replace(/\s+/g, ' ')}`;
			const decls = parseDecls(b.body);
			if (!svelte) {
				out.push({ selectors: raw, decls, order: order++, scoped: false, label });
				continue;
			}
			const sels = raw.map(svelteSelector);
			for (const scoped of [true, false]) {
				const selectors = sels.filter((x) => x.scoped === scoped).map((x) => x.selector);
				if (selectors.length > 0) out.push({ selectors, decls, order: order++, scoped, label });
			}
		}
	};
	add(readFileSync(APP_CSS, 'utf8'), false, 'app.css');
	add(componentStyle(), true, 'AgentsWindowView.svelte');
	add(pageStyle(), true, 'routes/agents/+page.svelte');
	rulesCache = out;
	return out;
}

function specificity(selector: string): [number, number, number] {
	let s = selector.replace(/\[[^\]]*\]/g, () => '[]');
	const attrs = (s.match(/\[\]/g) ?? []).length;
	s = s.replace(/\[\]/g, ' ');
	const pseudoEls = (s.match(/::[\w-]+/g) ?? []).length;
	s = s.replace(/::[\w-]+/g, ' ');
	const ids = (s.match(/#[\w-]+/g) ?? []).length;
	const classes = (s.match(/\.[\w-]+/g) ?? []).length;
	const pseudoCls = (s.match(/:(?!not\(|is\(|where\(|has\()[\w-]+/g) ?? []).length;
	s = s.replace(/#[\w-]+|\.[\w-]+|:[\w-]+(\([^)]*\))?/g, ' ');
	const types = (s.match(/(^|[\s>+~(])[a-zA-Z][\w-]*/g) ?? []).length;
	return [ids, classes + attrs + pseudoCls, types + pseudoEls];
}

/** Does `selector` apply to `el` (or to its `::before` when pseudo is 'before')? */
function applies(el: Element, selector: string, pseudo: 'before' | null): boolean {
	const pe = /::?(before|after|first-line|first-letter|marker|placeholder|selection|-webkit-[\w-]+)\s*$/.exec(selector);
	if (pseudo === null) {
		if (selector.includes('::') || pe) return false;
		try {
			return el.matches(selector);
		} catch {
			return false; // a selector jsdom cannot read (a state it does not have): not the resting state
		}
	}
	if (!pe || pe[1] !== pseudo) return false;
	let host = selector.slice(0, pe.index).trim();
	if (host === '' || /[>+~]$/.test(host)) host = `${host} *`.trim();
	try {
		return el.matches(host);
	} catch {
		return false;
	}
}

const BLOCK_TAGS = ['div', 'section', 'header', 'footer', 'main', 'article', 'nav', 'aside', 'ul', 'ol', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'html', 'body'];

/** The UA defaults that matter here (lower than any author declaration). */
function uaDefaults(tag: string): Record<string, string> {
	const out: Record<string, string> = {};
	if (BLOCK_TAGS.includes(tag)) out.display = 'block';
	if (tag === 'li') out.display = 'list-item';
	const h: Record<string, [string, string]> = { h1: ['2em', '0.67em'], h2: ['1.5em', '0.83em'], h3: ['1.17em', '1em'], h4: ['1em', '1.33em'], h5: ['0.83em', '1.67em'], h6: ['0.67em', '2.33em'] };
	if (h[tag]) Object.assign(out, { 'font-size': h[tag][0], 'font-weight': 'bold', 'margin-top': h[tag][1], 'margin-bottom': h[tag][1] });
	if (tag === 'p') Object.assign(out, { 'margin-top': '1em', 'margin-bottom': '1em' });
	if (tag === 'ul' || tag === 'ol') Object.assign(out, { 'margin-top': '1em', 'margin-bottom': '1em', 'padding-left': '40px' });
	if (tag === 'b' || tag === 'strong') out['font-weight'] = 'bolder';
	if (tag === 'small') out['font-size'] = 'smaller';
	if (['button', 'input', 'select', 'textarea'].includes(tag)) {
		Object.assign(out, {
			'font-size': 'ua:control',
			'font-weight': 'normal',
			color: 'ua:buttontext',
			'letter-spacing': 'normal',
			display: 'inline-block',
			'background-color': 'ua:buttonface',
			...Object.fromEntries(SIDES.flatMap((s) => [[`border-${s}-width`, '2px'], [`border-${s}-style`, 'outset'], [`border-${s}-color`, 'ua:buttonborder'], [`padding-${s}`, 'ua:padding']])),
		});
	}
	return out;
}

const FONT_SIZE_KEYWORDS: Record<string, number> = {
	'xx-small': 9,
	'x-small': 10,
	small: 13,
	medium: 16,
	large: 18,
	'x-large': 24,
	'xx-large': 32,
};
const CSS_WIDE = ['inherit', 'initial', 'unset', 'revert', 'revert-layer'];
const BORDER_STYLES = ['none', 'hidden', 'dotted', 'dashed', 'solid', 'double', 'groove', 'ridge', 'inset', 'outset'];
const NOT_COLOR_WORDS = ['none', 'repeat', 'no-repeat', 'repeat-x', 'repeat-y', 'space', 'round', 'scroll', 'fixed', 'local', 'center', 'top', 'left', 'right', 'bottom', 'auto', 'cover', 'contain', 'border-box', 'padding-box', 'content-box'];

const words = (v: string): string[] => splitTop(v.replace(/\s+/g, ' ').trim(), ' ').map((p) => p.trim()).filter(Boolean);
const isLengthWord = (t: string) => /^-?(\d*\.?\d+)(px|em|rem|pt|%)$/.test(t) || t === '0' || ['thin', 'medium', 'thick'].includes(t);
const isColorWord = (t: string) =>
	/^#[0-9a-f]{3,8}$/i.test(t) || /^(rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color|color-mix)\(/i.test(t) || (/^[a-z]+$/i.test(t) && !NOT_COLOR_WORDS.includes(t.toLowerCase()));

/** 1〜4 values → top, right, bottom, left. */
function four(v: string): [string, string, string, string] {
	const [a, b = a, c = a, d = b] = words(v);
	return [a!, b!, c!, d!];
}

/** `font` → its longhands that matter here (after var() substitution). */
function expandFont(value: string): Record<string, string> {
	const v = value.trim().toLowerCase();
	if (CSS_WIDE.includes(v)) return { 'font-size': v, 'font-weight': v };
	const parts = words(v);
	const isSize = (t: string) => /^(\d*\.?\d+)(px|em|rem|%|pt)(\/.+)?$/.test(t) || t.split('/')[0]! in FONT_SIZE_KEYWORDS || /^(smaller|larger)(\/.+)?$/.test(t);
	const at = parts.findIndex(isSize);
	if (at < 0) return { 'font-size': `ua:system-font ${v}`, 'font-weight': `ua:system-font ${v}` };
	let weight = 'normal';
	for (const t of parts.slice(0, at)) if (/^\d+$/.test(t) || ['bold', 'bolder', 'lighter'].includes(t)) weight = t;
	return { 'font-size': parts[at]!.split('/')[0]!, 'font-weight': weight };
}

function borderParts(v: string): { width: string; style: string; color: string } {
	const lv = v.trim().toLowerCase();
	if (CSS_WIDE.includes(lv)) return { width: lv, style: lv, color: lv };
	let width = 'medium';
	let style = 'none';
	let color = 'currentcolor';
	for (const t of words(v)) {
		const lt = t.toLowerCase();
		if (isLengthWord(lt)) width = lt;
		else if (BORDER_STYLES.includes(lt)) style = lt;
		else color = t;
	}
	return { width, style, color };
}

/** A declaration → the longhands looked at here (null when it sets none of them). Values are substituted already. */
function expand(prop: string, v: string): Record<string, string> | null {
	const lv = v.trim().toLowerCase();
	const wide = CSS_WIDE.includes(lv);
	if (prop === 'font') return expandFont(v);
	if (LONGHANDS.has(prop)) return { [prop]: v.trim() };
	if (prop === 'background') {
		if (wide) return { 'background-color': lv };
		const colors = words(v).filter(isColorWord);
		return { 'background-color': colors.at(-1) ?? 'transparent' };
	}
	if (prop === 'border' || /^border-(top|right|bottom|left)$/.test(prop)) {
		const sides = prop === 'border' ? SIDES : [prop.slice('border-'.length) as Side];
		const p = borderParts(v);
		return Object.fromEntries(sides.flatMap((s) => [[`border-${s}-width`, p.width], [`border-${s}-style`, p.style], [`border-${s}-color`, p.color]]));
	}
	const m = /^border-(width|style|color)$/.exec(prop);
	if (m) {
		const vals = wide ? [lv, lv, lv, lv] : four(v);
		return Object.fromEntries(SIDES.map((s, i) => [`border-${s}-${m[1]}`, vals[i]!]));
	}
	if (prop === 'border-radius') {
		const first = splitTop(v, '/')[0]!;
		const vals = wide ? [lv, lv, lv, lv] : four(first);
		return Object.fromEntries(CORNERS.map((c, i) => [`border-${c}-radius`, vals[i]!]));
	}
	if (prop === 'padding' || prop === 'margin') {
		const vals = wide ? [lv, lv, lv, lv] : four(v);
		return Object.fromEntries(SIDES.map((s, i) => [`${prop}-${s}`, vals[i]!]));
	}
	if (prop === 'gap') return { 'row-gap': wide ? lv : words(v)[0]! };
	if (prop === 'overflow') return { 'overflow-x': wide ? lv : words(v)[0]! };
	return null;
}

interface Winner {
	value: string;
	from: string;
	key: [number, number, number, number, number, number]; // important, a, b, c, rule order, decl order
}
const later = (a: Winner['key'], b: Winner['key']) => {
	for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! > b[i]!;
	return true;
};

function cascaded(el: Element, pseudo: 'before' | null, tokens: Tokens): Record<string, Winner> {
	const won: Record<string, Winner> = {};
	if (pseudo === null) {
		for (const [p, v] of Object.entries(uaDefaults(el.tagName.toLowerCase()))) {
			won[p] = { value: v, from: `UA ${el.tagName.toLowerCase()}`, key: [-1, 0, 0, 0, 0, 0] };
		}
	}
	for (const rule of rules()) {
		const matched = rule.selectors.filter((s) => applies(el, s, pseudo));
		if (matched.length === 0) continue;
		const spec = matched.map(specificity).reduce((m, s) => (later(s as never, m as never) ? s : m));
		if (rule.scoped) spec[1] += 1;
		rule.decls.forEach((d, i) => {
			if (d.prop.startsWith('--')) return;
			const longhands = expand(d.prop, substitute(d.value, tokens));
			if (!longhands) return;
			const key: Winner['key'] = [d.important ? 1 : 0, spec[0], spec[1], spec[2], rule.order, i];
			for (const [p, v] of Object.entries(longhands)) {
				const cur = won[p];
				if (!cur || later(key, cur.key)) won[p] = { value: v.trim(), from: `${rule.label} { ${d.prop}: ${d.value} }`, key };
			}
		});
	}
	return won;
}

interface Computed {
	fontSize: number; // NaN when it is left to the UA (a control's own size)
	fontWeight: number;
	color: string;
	letterSpacing: string;
	rootPx: number;
	/** The non-inherited longhands (substituted; inherit / initial resolved). */
	v: Record<string, string>;
	why: Record<string, string>;
}

function fontSizePx(spec: string, parent: number, root: number): number {
	const v = spec.toLowerCase();
	if (v === 'inherit' || v === 'unset') return parent;
	if (v === 'initial' || v === 'medium') return 16;
	if (v.startsWith('ua:')) return Number.NaN;
	if (v in FONT_SIZE_KEYWORDS) return FONT_SIZE_KEYWORDS[v]!;
	if (v === 'smaller') return parent / 1.2;
	if (v === 'larger') return parent * 1.2;
	const m = /^(-?\d*\.?\d+)(px|em|rem|%|pt)$/.exec(v);
	if (!m) throw new Error(`font-size not understood: ${spec}`);
	const n = Number(m[1]);
	switch (m[2]) {
		case 'px':
			return n;
		case 'pt':
			return (n * 4) / 3;
		case 'em':
			return n * parent;
		case 'rem':
			return n * root;
		default:
			return (n * parent) / 100;
	}
}

function fontWeightNum(spec: string, parent: number): number {
	const v = spec.toLowerCase();
	if (v === 'inherit' || v === 'unset') return parent;
	if (v === 'initial' || v === 'normal') return 400;
	if (v === 'bold') return 700;
	if (v.startsWith('ua:')) return Number.NaN;
	if (v === 'bolder') return parent < 350 ? 400 : parent < 550 ? 700 : 900;
	if (v === 'lighter') return parent < 550 ? 100 : parent < 750 ? 400 : 700;
	if (/^\d+(\.\d+)?$/.test(v)) return Number(v);
	throw new Error(`font-weight not understood: ${spec}`);
}

function colorOf(spec: string, parent: string): string {
	const v = spec.toLowerCase().replace(/\s+/g, ' ').trim();
	if (v === 'inherit' || v === 'unset' || v === 'currentcolor') return parent;
	if (v === 'initial') return 'canvastext';
	return v;
}
/** A colour for comparing (no spaces, lower case). */
const normColor = (c: string) => c.toLowerCase().replace(/\s+/g, '');

function computeOne(el: Element, pseudo: 'before' | null, parent: Computed | null, root: number, tokens: Tokens): Computed {
	const won = cascaded(el, pseudo, tokens);
	const p: Computed = parent ?? {
		fontSize: 16,
		fontWeight: 400,
		color: 'canvastext',
		letterSpacing: 'normal',
		rootPx: 16,
		v: { ...INITIAL },
		why: {},
	};
	const name = pseudo ? `${elLabel(el)}::before` : elLabel(el);
	const why: Record<string, string> = {};
	for (const prop of INHERITED) why[prop] = won[prop] ? `${name} ← ${won[prop]!.from}` : `${name} inherits (${p.why[prop] ?? 'initial'})`;
	const v: Record<string, string> = {};
	for (const prop of NON_INHERITED) {
		const w = won[prop];
		const lv = w?.value.toLowerCase();
		if (!w) v[prop] = INITIAL[prop]!;
		else if (lv === 'inherit') v[prop] = p.v[prop] ?? INITIAL[prop]!;
		else if (lv !== undefined && CSS_WIDE.includes(lv)) v[prop] = INITIAL[prop]!;
		else v[prop] = w.value;
		why[prop] = w ? `${name} ← ${w.from}` : `${name}: initial ${INITIAL[prop]}`;
	}
	return {
		fontSize: won['font-size'] ? fontSizePx(won['font-size'].value, p.fontSize, parent ? root : 16) : p.fontSize,
		fontWeight: won['font-weight'] ? fontWeightNum(won['font-weight'].value, p.fontWeight) : p.fontWeight,
		color: won.color ? colorOf(won.color.value, p.color) : p.color,
		letterSpacing: won['letter-spacing'] ? (CSS_WIDE.includes(won['letter-spacing'].value) ? p.letterSpacing : won['letter-spacing'].value) : p.letterSpacing,
		rootPx: parent ? root : 16,
		v,
		why,
	};
}

function elLabel(el: Element): string {
	const cls = Array.from(el.classList).filter((c) => !c.startsWith('svelte-'));
	const tid = el.getAttribute('data-testid');
	return `${el.tagName.toLowerCase()}${cls.map((c) => `.${c}`).join('')}${tid ? `[${tid}]` : ''}`;
}

/** The computed style of `el` (or its ::before), walking down from <html>. */
function computedStyle(el: Element, tokens: Tokens, pseudo: 'before' | null = null): Computed {
	const chain: Element[] = [];
	for (let e: Element | null = el; e; e = e.parentElement) chain.unshift(e);
	let parent: Computed | null = null;
	let root = 16;
	for (const e of chain) {
		parent = computeOne(e, null, parent, root, tokens);
		if (e === document.documentElement) root = parent.fontSize;
	}
	return pseudo ? computeOne(el, pseudo, parent, root, tokens) : parent!;
}

/** A length of a box property in px (NaN when it is left to the UA, auto, a percentage or calc()). */
function lengthPx(value: string, c: Computed): number {
	const v = value.trim().toLowerCase();
	if (v === '0') return 0;
	if (v === 'thin') return 1;
	if (v === 'medium') return 3;
	if (v === 'thick') return 5;
	const m = /^(-?\d*\.?\d+)(px|em|rem|pt)$/.exec(v);
	if (!m) return Number.NaN;
	const n = Number(m[1]);
	return m[2] === 'px' ? n : m[2] === 'em' ? n * c.fontSize : m[2] === 'rem' ? n * c.rootPx : (n * 4) / 3;
}
interface Edge {
	width: number; // the used width (0 when the style is none / hidden)
	style: string;
	color: string; // normalised; currentcolor resolved
}
function edge(c: Computed, side: Side): Edge {
	const style = c.v[`border-${side}-style`]!.toLowerCase();
	const raw = lengthPx(c.v[`border-${side}-width`]!, c);
	const col = c.v[`border-${side}-color`]!;
	return { width: style === 'none' || style === 'hidden' ? 0 : raw, style, color: normColor(col.toLowerCase() === 'currentcolor' ? c.color : col) };
}
const bgOf = (c: Computed) => normColor(c.v['background-color']!);
const isTransparent = (col: string) => ['transparent', 'rgba(0,0,0,0)', 'none'].includes(normColor(col));

/** The left of `to` measured from the content edge of its ancestor `from`: margin + border + padding of every box between
 * (and of `to` itself: its margin only when `edgeOf` is 'border', all three when it is 'content'). */
function leftFrom(from: Element, to: Element, tokens: Tokens, edgeOf: 'border' | 'content'): { px: number; parts: string[] } {
	const chain: Element[] = [];
	for (let e: Element | null = to; e && e !== from; e = e.parentElement) chain.unshift(e);
	let px = 0;
	const parts: string[] = [];
	for (const e of chain) {
		const c = computedStyle(e, tokens);
		const ml = lengthPx(c.v['margin-left']!, c);
		const bl = edge(c, 'left').width;
		const pl = lengthPx(c.v['padding-left']!, c);
		const whole = e !== to || edgeOf === 'content';
		px += ml + (whole ? bl + pl : 0);
		parts.push(`${elLabel(e)} margin ${c.v['margin-left']}${whole ? ` border ${bl} padding ${c.v['padding-left']}` : ''}`);
	}
	return { px, parts };
}

// ─── the chevron ─────────────────────────────────────────────────────────────────────────────────

const RIGHT_GLYPHS = ['›', '❯', '〉', '⟩', '❭', '❱', '>', '＞', '﹥'];
const DOWN_GLYPHS = ['⌄', '˅', '﹀'];
const TRIANGLES = ['▸', '▶', '►', '▹', '▷', '▾', '▼'];

function unquote(content: string): string {
	const m = /^(['"])([\s\S]*)\1$/.exec(content.trim());
	if (!m) return '';
	return m[2]!.replace(/\\([0-9a-fA-F]{1,6})\s?/g, (_s, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16))).replace(/\\(.)/g, '$1');
}

function angleDeg(t: string): number {
	const m = /^(-?\d*\.?\d+)(deg|rad|turn|grad)$/.exec(t.trim().toLowerCase());
	if (!m) return Number.NaN;
	const n = Number(m[1]);
	return m[2] === 'deg' ? n : m[2] === 'rad' ? (n * 180) / Math.PI : m[2] === 'turn' ? n * 360 : n * 0.9;
}
/** The rotation (deg, clockwise) of `transform` + `rotate`. */
function rotationOf(c: Computed): { deg: number; why: string } {
	let deg = 0;
	const tf = c.v.transform!.trim().toLowerCase();
	if (tf !== 'none') {
		for (const m of tf.matchAll(/([a-z0-9]+)\(([^)]*)\)/g)) {
			const fn = m[1]!;
			const args = m[2]!.split(',').map((s) => s.trim());
			if (fn === 'rotate' || fn === 'rotatez') deg += angleDeg(args[0]!);
			else if (fn === 'matrix') deg += (Math.atan2(Number(args[1]), Number(args[0])) * 180) / Math.PI;
		}
	}
	const rot = c.v.rotate!.trim().toLowerCase();
	if (rot !== 'none') {
		const ws = words(rot);
		if (ws.length === 1) deg += angleDeg(ws[0]!);
		else if (ws[0] === 'z' || ws.slice(0, 3).join(' ') === '0 0 1') deg += angleDeg(ws.at(-1)!);
		else deg = Number.NaN; // a rotation about x / y: not a turn in the plane
	}
	return { deg, why: `transform: ${c.v.transform} (${c.why.transform}); rotate: ${c.v.rotate} (${c.why.rotate})` };
}
const norm360 = (d: number) => ((d % 360) + 360) % 360;
const angleGap = (a: number, b: number) => {
	const d = Math.abs(norm360(a) - norm360(b));
	return Math.min(d, 360 - d);
};

interface Chevron {
	where: string;
	glyph: string;
	/** The direction (deg, 0 = right, 90 = down) of the shape before any rotation; null when it is not a chevron. */
	base: number | null;
	shapeWhy: string;
	dir: number;
	rotWhy: string;
	transformable: boolean;
	displayWhy: string;
	colors: string[];
	colorWhy: string;
}

/**
 * The open / folded mark in `button`: the element `markSelector` finds in it (the root heading's `agents-root-chevron`),
 * else the button's ::before. 要件122 で `markSelector` を足した(2026-12-21・期待を変えない整理: 既定は今までの root の印のまま。
 * 行の頭の開閉の印には `'*'`=印の中の最初の要素、無ければ印の ::before を渡す)。
 */
function chevronOf(button: Element, tokens: Tokens, markSelector = '[data-testid="agents-root-chevron"]'): Chevron | null {
	const el = button.querySelector(markSelector);
	let c: Computed;
	let parent: Computed;
	let glyph: string;
	let where: string;
	if (el) {
		c = computedStyle(el, tokens);
		parent = computedStyle(el.parentElement!, tokens);
		glyph = (el.textContent ?? '').trim();
		where = `${elLabel(el)} (in the heading)`;
	} else {
		c = computedStyle(button, tokens, 'before');
		parent = computedStyle(button, tokens);
		const content = c.v.content!.trim();
		if (content === 'normal' || content === 'none') return null;
		glyph = unquote(content).trim();
		where = `the heading's ::before (content: ${content}; ${c.why.content})`;
	}
	const edges = SIDES.map((s) => edge(c, s));
	const shown = SIDES.filter((_s, i) => edges[i]!.width > 0);
	let base: number | null = null;
	let shapeWhy: string;
	let colors: string[];
	if (glyph !== '') {
		if (RIGHT_GLYPHS.includes(glyph)) base = 0;
		else if (DOWN_GLYPHS.includes(glyph)) base = 90;
		shapeWhy = `the glyph ${JSON.stringify(glyph)}${TRIANGLES.includes(glyph) ? ' (a triangle, not a chevron)' : ''}`;
		colors = [normColor(c.color)];
	} else {
		const corner: Record<string, number> = { 'top,right': 315, 'right,bottom': 45, 'bottom,left': 135, 'top,left': 225 };
		const k = shown.join(',');
		base = shown.length === 2 && k in corner ? corner[k]! : null;
		shapeWhy = `no glyph; the sides with a border: ${k || 'none'} (${SIDES.map((s, i) => `${s} ${edges[i]!.width}px ${edges[i]!.style}`).join(', ')})`;
		colors = shown.map((s) => edges[SIDES.indexOf(s)]!.color);
	}
	const r = rotationOf(c);
	const display = c.v.display!.toLowerCase();
	const pdisplay = parent.v.display!.toLowerCase();
	return {
		where,
		glyph,
		base,
		shapeWhy,
		dir: base === null ? Number.NaN : norm360(base + r.deg),
		rotWhy: r.why,
		transformable: !['inline', 'contents', 'none'].includes(display) || /flex|grid/.test(pdisplay),
		displayWhy: `display: ${display} (${c.why.display}); the parent's display: ${pdisplay}`,
		colors,
		colorWhy: glyph !== '' ? c.why.color : `the border colours of ${shown.join(', ')}`,
	};
}

/** 要件122: an inherited wrap longhand of `el` (the nearest declaration on it or an ancestor), with where it came from. */
function inheritedValue(el: Element, prop: (typeof WRAP_LONGHANDS)[number], tokens: Tokens): { value: string; why: string } {
	for (let e: Element | null = el; e; e = e.parentElement) {
		const w = cascaded(e, null, tokens)[prop];
		if (w && w.value.toLowerCase() !== 'inherit') return { value: w.value.toLowerCase(), why: `${elLabel(e)} ← ${w.from}` };
	}
	return { value: '', why: 'not declared' };
}
/** 要件122: the opacity `el` is drawn with (its own times every ancestor's), with the boxes that lower it. */
function drawnOpacity(el: Element, tokens: Tokens): { value: number; why: string[] } {
	let value = 1;
	const why: string[] = [];
	for (let e: Element | null = el; e; e = e.parentElement) {
		const c = computedStyle(e, tokens);
		const raw = c.v.opacity!.trim();
		const o = raw.endsWith('%') ? Number.parseFloat(raw) / 100 : Number.parseFloat(raw);
		if (!Number.isFinite(o)) continue;
		if (o !== 1) why.push(`${elLabel(e)} ${raw} (${c.why.opacity})`);
		value *= o;
	}
	return { value, why };
}

// ─── the rendered window ─────────────────────────────────────────────────────────────────────────

const NOW = 1_796_400_000_000;

function row(key: string, name: string, over: Partial<AgentRow> = {}): AgentRow {
	return {
		key,
		kind: 'claude',
		origin: { place: 'tmux', tty: 'ttys003' },
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name,
		cwd: `~/work/${name}`,
		session_id: `sid-${name}`,
		pid: 4101,
		started_at_ms: NOW - 900_000,
		changed_at_ms: NOW - 180_000,
		msg: 'last message',
		children: [],
		active_children: 0,
		usage: null,
		...over,
	};
}

function roots(): RootGroup[] {
	const vellis = row('pid:1500', 'alpha', {
		origin: { place: 'vellis', session_id: 7, label: 'main', root_name: 'work', tab_title: 'Terminal' },
		status: { kind: 'needs_permission' },
		display: { symbol: '◆', label: 'Needs permission', detail: null },
		pid: 1500,
	});
	const tmuxA = row('pid:4101', 'beta');
	const tmuxB = row('pid:4102', 'gamma', { pid: 4102 });
	return [
		{ path: '/Users/me/w/product-vellis', display_path: '~/w/product-vellis', name: 'product-vellis', parent_hint: '~/w', waiting: 1, rows: [vellis, tmuxA] },
		{ path: '/Users/me/old/product-vellis', display_path: '~/old/product-vellis', name: 'product-vellis', parent_hint: '~/old', waiting: 0, rows: [tmuxB] },
	];
}

function snapshot(): AgentsSnapshot {
	const mac: MachineGroup = {
		name: 'This Mac',
		places: [],
		roots: roots(),
	};
	return {
		machines: [mac],
		waiting_count: 1,
		usage: { connected: false, five_hour: null, seven_day: null, by_session: {} },
		failure: null,
		stale: false,
		updated_at_ms: NOW - 3_000,
		generated_at_ms: NOW,
	};
}

function renderView() {
	render(AgentsWindowView, {
		props: { snapshot: snapshot(), alwaysOnTop: false, nowMs: NOW, onToggleAlwaysOnTop: vi.fn(), onFocusSession: vi.fn(), onMarkRead: vi.fn() } as never,
	});
}

const text = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const cards = () => screen.getAllByTestId('agents-root');
const headingOf = (card: Element) => card.querySelector('[data-testid="agents-root-heading"]')!;
const titleOf = (card: Element) => card.querySelector('[data-testid="agents-root-title"]')!;
const rowsOf = (card: Element) => Array.from(card.querySelectorAll('[data-testid^="agent-row-"]'));
const rowNames = () => Array.from(document.querySelectorAll('[data-testid^="agent-name-"]'));
const machineSection = () => screen.getByTestId('agents-machine');
const machineName = () => screen.getByTestId('agents-machine-name');

/**
 * The text pieces of a root title, each with the element that holds it, split at the name / count boundary of
 * `rootHeading(group)`: `name` = the pieces inside the leading `group.name`, `count` = the pieces inside the
 * `(n …)` part; `mixed` = a piece that runs across both (it cannot be styled apart), `stray` = one not found in order.
 */
function titlePieces(title: Element, group: RootGroup): { name: Element[]; count: Element[]; mixed: string[]; stray: string[] } {
	const heading = rootHeading(group);
	const countStart = heading.indexOf('(', group.name.length);
	const out = { name: [] as Element[], count: [] as Element[], mixed: [] as string[], stray: [] as string[] };
	const walker = document.createTreeWalker(title, NodeFilter.SHOW_TEXT);
	let cursor = 0;
	for (let n = walker.nextNode(); n; n = walker.nextNode()) {
		const piece = (n.textContent ?? '').replace(/\s+/g, ' ').trim();
		if (piece === '') continue;
		const at = heading.indexOf(piece, cursor);
		if (at < 0 || heading.slice(cursor, at).trim() !== '') {
			out.stray.push(piece);
			continue;
		}
		const end = at + piece.length;
		cursor = end;
		if (end <= group.name.length) out.name.push(n.parentElement!);
		else if (at >= countStart) out.count.push(n.parentElement!);
		else out.mixed.push(piece);
	}
	return out;
}

// ─── Issue #986: the status colours ─────────────────────────────────────────────────────────────────

/** Issue #986: the colour token of each state (the expected values; not read from the implementation). */
const STATUS_TOKEN_OF: Readonly<Record<string, string>> = {
	needs_permission: '--color-warning-text',
	needs_answer: '--color-warning-text',
	sign_in_required: '--color-warning-text',
	needs_you: '--color-warning-text',
	working: '--color-success-text',
	done: '--color-accent-text',
	error: '--color-danger-text',
	idle: '--color-text-secondary',
	unknown: '--color-text-secondary',
};

/** The 9 states as Rust sends them (`status`) with Rust's `display()` of each, some with a detail. */
const NINE_STATES: { status: RowStatus; display: StatusDisplay }[] = [
	{ status: { kind: 'needs_permission' }, display: { symbol: '◆', label: 'Needs permission', detail: null } },
	{ status: { kind: 'needs_answer' }, display: { symbol: '◆', label: 'Needs an answer', detail: null } },
	{ status: { kind: 'sign_in_required' }, display: { symbol: '◆', label: 'Sign-in required', detail: null } },
	{ status: { kind: 'needs_you', detail: 'sandbox request' }, display: { symbol: '◆', label: 'Needs you', detail: 'sandbox request' } },
	{ status: { kind: 'working', detail: 40 }, display: { symbol: '●', label: 'Working', detail: '40%' } },
	{ status: { kind: 'done' }, display: { symbol: '✓', label: 'Done', detail: null } },
	{ status: { kind: 'error', detail: 'build failed' }, display: { symbol: '✕', label: 'Error', detail: 'build failed' } },
	{ status: { kind: 'idle' }, display: { symbol: '○', label: 'Idle', detail: null } },
	{ status: { kind: 'unknown', detail: 'zzz' }, display: { symbol: '?', label: 'Unknown', detail: 'zzz' } },
];

/**
 * 要件122 の 3 つの状態(契約3・4・6): 作業中・止まっている?(状態は不明の扱い)・終わった。Rust の display() の記号。
 * 要件122 で改めた(2026-12-21・区分=仕様の変更に合わせる。根拠=要件122 契約1・5・6): 子の行は 7501 の子の記録(9 つの状態・`title`)から
 * meta.json のサブエージェント(この 3 つの状態)に変わった。
 */
const SUB_STATES = [
	{ state: 'running', status: { kind: 'working', detail: null }, display: { symbol: '●', label: 'Working', detail: null } },
	{ state: 'stalled', status: { kind: 'unknown', detail: null }, display: { symbol: '?', label: 'Unknown', detail: null } },
	{ state: 'finished', status: { kind: 'done' }, display: { symbol: '✓', label: 'Done', detail: null } },
] as const;

function sub(id: string, st: (typeof SUB_STATES)[number], children: SubagentRow[] = []): SubagentRow {
	return {
		id,
		state: st.state,
		status: st.status,
		display: st.display,
		team: null,
		agent_type: 'general-purpose',
		description: `a long description of what ${id} does, long enough to be cut at the end of its line in a narrow window`,
		model: 'Sonnet 5.5',
		started_at_ms: NOW - 120_000,
		finished_at_ms: st.state === 'finished' ? NOW - 60_000 : null,
		children,
		more: 0,
	} as SubagentRow;
}

/**
 * One row per state; each row has its subagents, one per state (the running one has a running child, so a subagent line
 * has an open / folded mark too).
 */
const STATUS_ROWS: AgentRow[] = NINE_STATES.map((s, i) =>
	row(`pid:${6100 + i}`, `st-${s.status.kind}`, {
		status: s.status,
		display: s.display,
		pid: 6100 + i,
		children: SUB_STATES.map((st, j) => sub(`c${i}-${j}`, st, j === 0 ? [sub(`c${i}-${j}-0`, SUB_STATES[0])] : [])),
		active_children: 2,
	}),
);
const allSubs = (rows: readonly SubagentRow[]): SubagentRow[] => rows.flatMap((r) => [r, ...allSubs(r.children)]);

function renderStatusView() {
	const snap: AgentsSnapshot = {
		...snapshot(),
		machines: [{ name: 'This Mac', places: [], roots: [{ path: '/Users/me/w/states', display_path: '~/w/states', name: 'states', parent_hint: null, waiting: 4, rows: STATUS_ROWS }] }],
		waiting_count: 4,
	};
	render(AgentsWindowView, {
		props: { snapshot: snap, alwaysOnTop: false, nowMs: NOW, onToggleAlwaysOnTop: vi.fn(), onFocusSession: vi.fn(), onMarkRead: vi.fn() } as never,
	});
}

/** The status text as the window writes it today (Issue #986 keeps it): `◆ Needs you · sandbox request`. */
const statusHead = (d: StatusDisplay) => `${d.symbol} ${d.label}`;
const statusFullText = (d: StatusDisplay) => `${statusHead(d)}${d.detail ? ` · ${d.detail}` : ''}`;

/**
 * The text pieces of a status text, each with the element that holds it, split at the end of `symbol label`:
 * `head` = the pieces inside the symbol + label, `detail` = the pieces inside ` · <detail>`; `mixed` = a piece that runs
 * across both (it cannot be coloured apart), `stray` = one not found in order.
 */
function statusPieces(el: Element, d: StatusDisplay): { head: Element[]; detail: Element[]; mixed: string[]; stray: string[] } {
	const full = statusFullText(d);
	const headEnd = statusHead(d).length;
	const out = { head: [] as Element[], detail: [] as Element[], mixed: [] as string[], stray: [] as string[] };
	const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
	let cursor = 0;
	for (let n = walker.nextNode(); n; n = walker.nextNode()) {
		const piece = (n.textContent ?? '').replace(/\s+/g, ' ').trim();
		if (piece === '') continue;
		const at = full.indexOf(piece, cursor);
		if (at < 0 || full.slice(cursor, at).trim() !== '') {
			out.stray.push(piece);
			continue;
		}
		const end = at + piece.length;
		cursor = end;
		if (end <= headEnd) out.head.push(n.parentElement!);
		else if (at >= headEnd) out.detail.push(n.parentElement!);
		else out.mixed.push(piece);
	}
	return out;
}

/**
 * The colour of `el` with the `style` attributes too (the cascade above reads the stylesheets only): on each box from
 * <html> down, an inline `color` wins over the stylesheets unless a stylesheet's is !important and the inline one is not.
 */
function colorWithInline(el: Element, tokens: Tokens): { color: string; why: string } {
	const chain: Element[] = [];
	for (let e: Element | null = el; e; e = e.parentElement) chain.unshift(e);
	let color = 'canvastext';
	let why = 'initial';
	for (const e of chain) {
		const inline = parseDecls(e.getAttribute('style') ?? '').filter((d) => d.prop === 'color').at(-1);
		const won = cascaded(e, null, tokens).color;
		if (won && won.key[0] === 1 && !inline?.important) {
			color = colorOf(won.value, color);
			why = `${elLabel(e)} ← ${won.from}`;
		} else if (inline) {
			color = colorOf(substitute(inline.value, tokens), color);
			why = `${elLabel(e)} ← style="color: ${inline.value}"`;
		} else if (won) {
			color = colorOf(won.value, color);
			why = `${elLabel(e)} ← ${won.from}`;
		}
	}
	return { color, why };
}

/**
 * The view in the frame the Agents page gives it: `src/app.html`'s `body > div[style="display: contents"]` and
 * +page.svelte's `<main class="agents-window">` (the view is moved into it after rendering).
 */
function renderInPage(): { view: Element; main: HTMLElement; frame: HTMLElement } {
	renderView();
	const view = screen.getByTestId('agents-window-view');
	const frame = document.createElement('div');
	frame.setAttribute('style', 'display: contents');
	frame.setAttribute('data-issue979-frame', '');
	const main = document.createElement('main');
	main.className = 'agents-window';
	frame.appendChild(main);
	document.body.appendChild(frame);
	main.appendChild(view);
	return { view, main, frame };
}

beforeEach(() => {
	localStorage.clear();
});
afterEach(() => {
	cleanup();
	for (const f of Array.from(document.querySelectorAll('[data-issue979-frame]'))) f.remove();
	localStorage.clear();
	vi.restoreAllMocks();
});

// ─── the judgements ──────────────────────────────────────────────────────────────────────────────

const SECTIONS = themeSections();
const CONTEXTS: [string, Tokens][] = [
	['light (:root)', SECTIONS.light],
	['dark (:root[data-theme="dark"])', SECTIONS.darkManual],
	['dark (System: prefers-color-scheme)', SECTIONS.darkSystem],
	['print (@media print)', SECTIONS.print],
];

describe.each(CONTEXTS)('Issue #979 (案B: a card per root) — theme section %s', (_name, tokens) => {
	const tok = (name: string) => substitute(`var(${name})`, tokens);
	const col = (name: string) => normColor(tok(name));
	const primary = col('--color-text-primary');
	const secondary = col('--color-text-secondary');
	const muted = col('--color-text-muted');
	const borderStrong = col('--color-border-strong');
	const bgBase = col('--color-bg-base');
	const bgSurface = col('--color-bg-surface');
	const accentSoft = col('--color-accent-soft');
	const radiusMd = tok('--radius-md').trim();
	const isLine = (e: Edge) => e.width === 1 && e.style === 'solid' && e.color === borderStrong;
	const fmt = (e: Edge) => `${e.width}px ${e.style} ${e.color}`;

	it('the fixture: two cards (two roots), three rows; the tokens that tell the parts apart differ', () => {
		renderView();
		expect(cards()).toHaveLength(2);
		expect(rowNames()).toHaveLength(3);
		expect(screen.getAllByTestId('agents-root-hint')).toHaveLength(2);
		expect(new Set([primary, secondary, muted]).size).toBe(3);
		expect(bgBase, '--color-bg-base and --color-bg-surface differ (the window ground and the card)').not.toBe(bgSurface);
	});

	it('B2: agents-root-title still reads rootHeading(group) (the count may be its own span)', () => {
		renderView();
		cards().forEach((card, i) => expect(text(titleOf(card))).toBe(rootHeading(roots()[i]!)));
	});

	it('B1: each card has a 1px solid --color-border-strong border on all four sides', () => {
		renderView();
		for (const card of cards()) {
			const c = computedStyle(card, tokens);
			for (const s of SIDES) expect(isLine(edge(c, s)), `card border-${s}: ${fmt(edge(c, s))} (${c.why[`border-${s}-width`]}; ${c.why[`border-${s}-style`]}; ${c.why[`border-${s}-color`]})`).toBe(true);
		}
	});

	it('B1: each card has --radius-md corners and a --color-bg-surface background', () => {
		renderView();
		for (const card of cards()) {
			const c = computedStyle(card, tokens);
			for (const k of CORNERS) expect(c.v[`border-${k}-radius`]!.trim(), `card border-${k}-radius (${c.why[`border-${k}-radius`]})`).toBe(radiusMd);
			expect(bgOf(c), `card background (${c.why['background-color']})`).toBe(bgSurface);
		}
	});

	it('B1: the window ground (the nearest painted ancestor of a card) is --color-bg-base, not the card’s colour', () => {
		renderView();
		for (const card of cards()) {
			let ground: { bg: string; why: string } | null = null;
			for (let e = card.parentElement; e && !ground; e = e.parentElement) {
				const c = computedStyle(e, tokens);
				if (!isTransparent(c.v['background-color']!)) ground = { bg: bgOf(c), why: c.why['background-color']! };
			}
			expect(ground, 'no ancestor of the card paints a background').not.toBeNull();
			expect(ground!.bg, `the window ground (${ground!.why})`).toBe(bgBase);
			expect(ground!.bg).not.toBe(bgOf(computedStyle(card, tokens)));
		}
	});

	it('B1 (page, the frame): +page.svelte draws the view straight inside <main class="agents-window"> (the frame these tests rebuild)', () => {
		const page = readFileSync(PAGE_FILE, 'utf8').replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, '');
		expect(page, 'routes/agents/+page.svelte: <main class="agents-window"> with <AgentsWindowView> as its child').toMatch(/<main\b[^>]*\bclass="agents-window"[^>]*>\s*<AgentsWindowView\b/);
	});

	it('B1 (page): the Agents document’s canvas (html’s background, or body’s when html paints none) is --color-bg-base', () => {
		renderInPage();
		const html = computedStyle(document.documentElement, tokens);
		const body = computedStyle(document.body, tokens);
		const fromHtml = !isTransparent(html.v['background-color']!);
		const canvas = fromHtml ? bgOf(html) : bgOf(body);
		const why = fromHtml ? `html: ${html.why['background-color']}` : `html paints none (${html.why['background-color']}); body: ${body.why['background-color']}`;
		expect(isTransparent(canvas), `the canvas gets no colour from html or body (${why})`).toBe(false);
		expect(canvas, `the canvas colour (${why})`).toBe(bgBase);
	});

	it('B1 (page): every box between the view and the canvas (main, the frame, body, html) paints --color-bg-base or nothing', () => {
		const { view } = renderInPage();
		const painted: string[] = [];
		const wrong: string[] = [];
		for (let e = view.parentElement; e; e = e.parentElement) {
			const c = computedStyle(e, tokens);
			if (isTransparent(c.v['background-color']!)) continue;
			painted.push(`${elLabel(e)} ${bgOf(c)}`);
			if (bgOf(c) !== bgBase) wrong.push(`${elLabel(e)} ${bgOf(c)} (${c.why['background-color']})`);
		}
		expect(painted.length, 'nothing above the view paints a background (the canvas would be the UA’s)').toBeGreaterThan(0);
		expect(wrong, `boxes above the view that paint another colour than --color-bg-base ${bgBase}`).toEqual([]);
		expect(bgOf(computedStyle(view, tokens)), 'the view itself (guard)').toBe(bgBase);
	});

	it('B1: the card’s left edge is indented past the start of the machine name', () => {
		renderView();
		const mac = machineSection();
		const name = leftFrom(mac, machineName(), tokens, 'content');
		expect(Number.isFinite(name.px), `machine name: ${name.parts.join(' / ')}`).toBe(true);
		for (const card of cards()) {
			const left = leftFrom(mac, card, tokens, 'border');
			expect(Number.isFinite(left.px), `card: ${left.parts.join(' / ')}`).toBe(true);
			expect(left.px, `card left ${left.px}px (${left.parts.join(' / ')}) vs machine name ${name.px}px (${name.parts.join(' / ')})`).toBeGreaterThan(name.px);
		}
	});

	it('B1: the cards are kept apart by space (not by a line): a vertical gap between two cards', () => {
		renderView();
		const [a, b] = cards();
		const ca = computedStyle(a!, tokens);
		const cb = computedStyle(b!, tokens);
		const parent = computedStyle(a!.parentElement!, tokens);
		const mb = lengthPx(ca.v['margin-bottom']!, ca);
		const mt = lengthPx(cb.v['margin-top']!, cb);
		const flex = /flex|grid/.test(parent.v.display!);
		const gap = flex ? lengthPx(parent.v['row-gap'] === 'normal' ? '0' : parent.v['row-gap']!, parent) : 0;
		const sep = flex ? mb + mt + gap : Math.max(mb, mt);
		expect(sep, `margin-bottom ${ca.v['margin-bottom']} (${ca.why['margin-bottom']}), margin-top ${cb.v['margin-top']} (${cb.why['margin-top']}), the parent's display ${parent.v.display} row-gap ${parent.v['row-gap']}`).toBeGreaterThan(0);
	});

	it('B2: the heading band has a --color-accent-soft background', () => {
		renderView();
		for (const card of cards()) {
			const c = computedStyle(headingOf(card), tokens);
			expect(bgOf(c), `band background (${c.why['background-color']})`).toBe(accentSoft);
		}
	});

	const bandLines = (card: Element) => {
		const button = headingOf(card);
		const bottoms: [string, Edge][] = [];
		for (let e: Element | null = button; e && e !== card; e = e.parentElement) bottoms.push([elLabel(e), edge(computedStyle(e, tokens), 'bottom')]);
		const ul = card.querySelector('ul');
		const top: [string, Edge] | null = ul ? [`${elLabel(ul)} top`, edge(computedStyle(ul, tokens), 'top')] : null;
		return { bottoms, top };
	};

	it('B2: open, the band has a 1px solid --color-border-strong line below it', () => {
		renderView();
		for (const card of cards()) {
			expect(headingOf(card).getAttribute('aria-expanded')).toBe('true');
			const { bottoms, top } = bandLines(card);
			const ok = bottoms.some(([, e]) => isLine(e)) || (top !== null && isLine(top[1]));
			expect(ok, `the line under the band: ${[...bottoms, ...(top ? [top] : [])].map(([w, e]) => `${w} ${fmt(e)}`).join('; ')}`).toBe(true);
		}
	});

	it('B2: folded, the band has no line below it', async () => {
		renderView();
		for (const card of cards()) {
			await fireEvent.click(headingOf(card));
			expect(headingOf(card).getAttribute('aria-expanded')).toBe('false');
			const { bottoms } = bandLines(card);
			expect(bottoms.every(([, e]) => e.width === 0), `folded band bottoms: ${bottoms.map(([w, e]) => `${w} ${fmt(e)}`).join('; ')}`).toBe(true);
		}
	});

	it('B2: the root name is 13px (--text-md), larger than the row text, 700 or bolder, --color-text-primary', () => {
		renderView();
		const rowMax = Math.max(...rowNames().map((el) => computedStyle(el, tokens).fontSize));
		expect(Number.isFinite(rowMax)).toBe(true);
		cards().forEach((card, i) => {
			const p = titlePieces(titleOf(card), roots()[i]!);
			expect(p.mixed, 'a text piece runs across the name and the count (they cannot be styled apart)').toEqual([]);
			expect(p.stray).toEqual([]);
			expect(p.name.length, 'the name has its text').toBeGreaterThan(0);
			for (const el of p.name) {
				const c = computedStyle(el, tokens);
				expect(c.fontSize, `root name size: ${c.why['font-size']}`).toBe(13);
				expect(c.fontSize, `root name ${c.fontSize}px vs row text ${rowMax}px`).toBeGreaterThan(rowMax);
				expect(Number.isFinite(c.fontWeight) && c.fontWeight >= 700, `root name weight ${c.fontWeight}: ${c.why['font-weight']}`).toBe(true);
				expect(normColor(c.color), `root name colour: ${c.why.color}`).toBe(primary);
			}
		});
	});

	it('B2: the count (n · k waiting) is not bold and is --color-text-secondary', () => {
		renderView();
		cards().forEach((card, i) => {
			const p = titlePieces(titleOf(card), roots()[i]!);
			expect(p.mixed).toEqual([]);
			expect(p.count.length, 'the count has its text').toBeGreaterThan(0);
			for (const el of p.count) {
				const c = computedStyle(el, tokens);
				expect(Number.isFinite(c.fontWeight) && c.fontWeight < 600, `count weight ${c.fontWeight}: ${c.why['font-weight']}`).toBe(true);
				expect(normColor(c.color), `count colour: ${c.why.color}`).toBe(secondary);
			}
		});
	});

	it('B2 (folded): the root name stays 13px, 700 or bolder, --color-text-primary; the count under 600, --color-text-secondary', async () => {
		renderView();
		for (let i = 0; i < cards().length; i++) {
			await fireEvent.click(headingOf(cards()[i]!));
			const card = cards()[i]!;
			expect(headingOf(card).getAttribute('aria-expanded')).toBe('false');
			const p = titlePieces(titleOf(card), roots()[i]!);
			expect(p.mixed).toEqual([]);
			expect(p.stray).toEqual([]);
			expect(p.name.length, 'the folded name has its text').toBeGreaterThan(0);
			expect(p.count.length, 'the folded count has its text').toBeGreaterThan(0);
			for (const el of p.name) {
				const c = computedStyle(el, tokens);
				expect(c.fontSize, `folded root name size: ${c.why['font-size']}`).toBe(13);
				expect(Number.isFinite(c.fontWeight) && c.fontWeight >= 700, `folded root name weight ${c.fontWeight}: ${c.why['font-weight']}`).toBe(true);
				expect(normColor(c.color), `folded root name colour: ${c.why.color}`).toBe(primary);
			}
			for (const el of p.count) {
				const c = computedStyle(el, tokens);
				expect(Number.isFinite(c.fontWeight) && c.fontWeight < 600, `folded count weight ${c.fontWeight}: ${c.why['font-weight']}`).toBe(true);
				expect(normColor(c.color), `folded count colour: ${c.why.color}`).toBe(secondary);
			}
		}
	});

	it('B3: the open / folded mark is a chevron (not ▸), drawn in a box a rotation applies to', () => {
		renderView();
		for (const card of cards()) {
			const ch = chevronOf(headingOf(card), tokens);
			expect(ch, 'no mark: neither [data-testid="agents-root-chevron"] in the heading nor a ::before with content').not.toBeNull();
			expect(TRIANGLES.some((t) => text(headingOf(card)).includes(t)), `a triangle in the heading text: ${text(headingOf(card))}`).toBe(false);
			expect(ch!.base, `${ch!.where}: ${ch!.shapeWhy}`).not.toBeNull();
			expect(ch!.transformable, `${ch!.where}: ${ch!.displayWhy}`).toBe(true);
		}
	});

	it('B3: the chevron points right when folded and down when open (the rotation differs by 90°)', async () => {
		renderView();
		for (const card of cards()) {
			const open = chevronOf(headingOf(card), tokens);
			expect(open?.base ?? null, open ? `${open.where}: ${open.shapeWhy}` : 'no mark').not.toBeNull();
			expect(angleGap(open!.dir, 90), `open: direction ${open!.dir}° (${open!.shapeWhy}; ${open!.rotWhy})`).toBeLessThanOrEqual(1);
			await fireEvent.click(headingOf(card));
			const folded = chevronOf(headingOf(card), tokens)!;
			expect(angleGap(folded.dir, 0), `folded: direction ${folded.dir}° (${folded.shapeWhy}; ${folded.rotWhy})`).toBeLessThanOrEqual(1);
		}
	});

	it('B3: the chevron is --color-text-muted or --color-text-secondary (open and folded)', async () => {
		renderView();
		for (const card of cards()) {
			for (const state of ['open', 'folded'] as const) {
				if (state === 'folded') await fireEvent.click(headingOf(card));
				const ch = chevronOf(headingOf(card), tokens);
				expect(ch, 'no mark').not.toBeNull();
				expect(ch!.colors.length).toBeGreaterThan(0);
				for (const c of ch!.colors) expect([muted, secondary], `${state} ${ch!.where}: ${c} (${ch!.colorWhy})`).toContain(c);
			}
		}
	});

	it('B4: pressing anywhere in the band (the button or any element in it) folds the card to its band; again opens it', async () => {
		renderView();
		cards().forEach((card) => expect(rowsOf(card).length).toBeGreaterThan(0));
		for (let i = 0; i < cards().length; i++) {
			const targets = [headingOf(cards()[i]!), ...Array.from(headingOf(cards()[i]!).querySelectorAll('*'))];
			const labels = targets.map(elLabel);
			for (let t = 0; t < labels.length; t++) {
				const button = headingOf(cards()[i]!);
				const target = t === 0 ? button : Array.from(button.querySelectorAll('*'))[t - 1]!;
				const rowsBefore = rowsOf(cards()[i]!).length;
				await fireEvent.click(target);
				const card = cards()[i]!;
				expect(headingOf(card).getAttribute('aria-expanded'), `pressing ${labels[t]} folds`).toBe('false');
				expect(rowsOf(card), `no rows while folded (pressed ${labels[t]})`).toHaveLength(0);
				expect(card.querySelector('ul'), `no list while folded (pressed ${labels[t]})`).toBeNull();
				const others = Array.from(card.children).filter((c) => !c.contains(headingOf(card)));
				expect(others.map(elLabel), 'the folded card holds only its band').toEqual([]);
				const again = t === 0 ? headingOf(card) : Array.from(headingOf(card).querySelectorAll('*'))[t - 1] ?? headingOf(card);
				await fireEvent.click(again);
				expect(headingOf(cards()[i]!).getAttribute('aria-expanded'), `pressing ${labels[t]} again opens`).toBe('true');
				expect(rowsOf(cards()[i]!)).toHaveLength(rowsBefore);
			}
		}
	});

	it('B5: inside the card, the rows start further right than the band’s content (the chevron’s start)', () => {
		renderView();
		for (const card of cards()) {
			const band = leftFrom(card, headingOf(card), tokens, 'content');
			expect(Number.isFinite(band.px), `band: ${band.parts.join(' / ')}`).toBe(true);
			for (const r of rowsOf(card)) {
				const status = r.querySelector('[data-testid^="agent-status-"]')!;
				const start = leftFrom(card, status, tokens, 'content');
				expect(Number.isFinite(start.px), `row: ${start.parts.join(' / ')}`).toBe(true);
				expect(start.px, `row ${r.getAttribute('data-testid')} starts at ${start.px}px (${start.parts.join(' / ')}); the band's content at ${band.px}px (${band.parts.join(' / ')})`).toBeGreaterThan(band.px);
			}
		}
	});

	it('B5: the last row of each card has no line below it', () => {
		renderView();
		for (const card of cards()) {
			const rs = rowsOf(card);
			const c = computedStyle(rs.at(-1)!, tokens);
			const e = edge(c, 'bottom');
			expect(e.width, `the last row's border-bottom: ${fmt(e)} (${c.why['border-bottom-width']}; ${c.why['border-bottom-style']})`).toBe(0);
		}
	});

	it('B5: the status text is not bold (500 or more, under 600)', () => {
		renderView();
		const statuses = Array.from(document.querySelectorAll('[data-testid^="agent-status-"]'));
		expect(statuses.length).toBe(3);
		for (const s of statuses) {
			const c = computedStyle(s, tokens);
			expect(Number.isFinite(c.fontWeight) && c.fontWeight >= 500 && c.fontWeight < 600, `status ${text(s)} weight ${c.fontWeight}: ${c.why['font-weight']}`).toBe(true);
		}
	});

	// Issue #986 で改めた(2026-12-10 由谷承認の既存テストの書き換え 1): B5 の状態の文字の色は `--color-text-secondary` の
	// 一色から、状態ごとのトークンに。記号と状態の文字(`display.symbol` と `display.label`)= 状態のトークン、詳細
	// (` · <detail>`)= `--color-text-secondary` のまま。親の行と子の行(サブエージェント)の両方。
	// 要件122 で改めた(2026-12-21・区分=仕様の変更に合わせる。根拠=要件122 契約5・6・(c)(e)): 子の行の部分だけ。
	// 前の期待= `+N`(`agent-children-<key>`)を押して開いた `agent-children-list-<key>` の li ごとに、子の状態の文字
	// (`記号 文字 · 詳細`)が 9 つの状態のトークンで塗られる。後の期待= 押さなくても出ているサブエージェントの行ごとに、状態の印
	// (`subagent-status-<id>`。記号だけ)が 3 つの状態(作業中・止まっている?・終わった)のトークンで塗られる。親の行の部分は変えない。
	it('B5 (Issue #986): the status symbol + label are the state’s colour token; the detail stays --color-text-secondary (parent rows; the subagent marks too)', async () => {
		const want = (kind: string) => {
			const name = STATUS_TOKEN_OF[kind];
			if (!name) throw new Error(`no token for ${kind}`);
			return col(name); // throws "var(--color-…-text) is not defined in theme.css" until the tokens are added
		};
		const distinct = ['--color-warning-text', '--color-success-text', '--color-accent-text', '--color-danger-text', '--color-text-secondary'].map(col);
		expect(new Set(distinct).size, `the 5 status colours differ in this section: ${distinct.join(' ')}`).toBe(5);
		renderStatusView();
		const checked: string[] = [];
		const problems: string[] = [];
		const judge = (where: string, el: Element, kind: string, display: StatusDisplay) => {
			const full = statusFullText(display);
			if (text(el) !== full) problems.push(`${where}: text "${text(el)}" is not "${full}" (the symbol and words stay as they are)`);
			const p = statusPieces(el, display);
			if (p.mixed.length > 0) problems.push(`${where}: a text piece runs across the symbol/label and the detail: ${JSON.stringify(p.mixed)}`);
			if (p.stray.length > 0) problems.push(`${where}: text pieces not in "${full}": ${JSON.stringify(p.stray)}`);
			if (p.head.length === 0) problems.push(`${where}: no text piece holds the symbol / label`);
			if (display.detail && p.detail.length === 0) problems.push(`${where}: no text piece holds the detail`);
			for (const e of p.head) {
				const c = colorWithInline(e, tokens);
				if (normColor(c.color) !== want(kind)) problems.push(`${where} [${kind}] symbol/label in ${elLabel(e)}: ${c.color}, want ${STATUS_TOKEN_OF[kind]} ${want(kind)} (${c.why})`);
			}
			for (const e of p.detail) {
				const c = colorWithInline(e, tokens);
				if (normColor(c.color) !== secondary) problems.push(`${where} [${kind}] detail in ${elLabel(e)}: ${c.color}, want --color-text-secondary ${secondary} (${c.why})`);
			}
			checked.push(`${where}:${kind}`);
		};
		for (const r of STATUS_ROWS) {
			const el = document.querySelector(`[data-testid="agent-status-${r.key}"]`);
			if (!el) {
				problems.push(`row ${r.key}: no agent-status-${r.key}`);
				continue;
			}
			judge(`row ${r.key}`, el, r.status.kind, r.display);
			for (const child of allSubs(r.children)) {
				const mark = document.querySelector(`[data-testid="subagent-status-${child.id}"]`);
				const where = `row ${r.key} child ${child.id}`;
				if (!mark) {
					problems.push(`${where}: no subagent-status-${child.id}`);
					continue;
				}
				if (text(mark) !== child.display.symbol) problems.push(`${where}: text "${text(mark)}" is not the mark "${child.display.symbol}"`);
				const walker = document.createTreeWalker(mark, NodeFilter.SHOW_TEXT);
				let pieces = 0;
				for (let n = walker.nextNode(); n; n = walker.nextNode()) {
					if ((n.textContent ?? '').trim() === '') continue;
					pieces++;
					const c = colorWithInline(n.parentElement!, tokens);
					if (normColor(c.color) !== want(child.status.kind)) problems.push(`${where} [${child.state}] mark in ${elLabel(n.parentElement!)}: ${c.color}, want ${STATUS_TOKEN_OF[child.status.kind]} ${want(child.status.kind)} (${c.why})`);
				}
				if (pieces === 0) problems.push(`${where}: the mark has no text`);
				checked.push(`${where}:${child.state}`);
			}
		}
		expect(problems).toEqual([]);
		// all 9 states on parent rows; the 3 subagent states on the subagent lines
		const kinds = (side: 'row' | 'child') => new Set(checked.filter((c) => (side === 'child') === c.includes(' child ')).map((c) => c.split(':').at(-1)));
		expect(kinds('row').size).toBe(9);
		expect(kinds('child')).toEqual(new Set(['running', 'stalled', 'finished']));
	});

	it('B5 (guard): the row text (agent-name) is still the window’s base size --text-sm', () => {
		renderView();
		const base = Number.parseFloat(tok('--text-sm'));
		for (const el of rowNames()) {
			const c = computedStyle(el, tokens);
			expect(c.fontSize, `row text ${el.textContent}: ${c.why['font-size']}`).toBe(base);
		}
	});

	it('B6: the machine heading is 15px (--text-lg), 700 or bolder, larger than the root name', () => {
		renderView();
		const c = computedStyle(machineName(), tokens);
		expect(c.fontSize, c.why['font-size']).toBe(15);
		expect(Number.isFinite(c.fontWeight) && c.fontWeight >= 700, `machine heading weight ${c.fontWeight}: ${c.why['font-weight']}`).toBe(true);
		cards().forEach((card, i) => {
			for (const el of titlePieces(titleOf(card), roots()[i]!).name) expect(c.fontSize).toBeGreaterThan(computedStyle(el, tokens).fontSize);
		});
	});

	it('the parent hint keeps --color-text-muted', () => {
		renderView();
		for (const h of screen.getAllByTestId('agents-root-hint')) {
			const c = computedStyle(h, tokens);
			expect(normColor(c.color), `hint ${h.textContent}: ${c.why.color}`).toBe(muted);
		}
	});

	// ─── 要件122(2026-12-21 test-writer が足した): サブエージェントの行の見た目(AC-122-5・6。契約5・6・(c)(d)(e)) ───

	const twisties = () => Array.from(document.querySelectorAll('[data-testid^="agent-twisty-"]:not([data-testid^="agent-twisty-space-"]), [data-testid^="subagent-twisty-"]:not([data-testid^="subagent-twisty-space-"])'));
	const markOf = (twisty: Element) => chevronOf(twisty, tokens, '*');
	const markTransformable = (twisty: Element, ch: Chevron) => {
		const box = twisty.firstElementChild ? computedStyle(twisty.firstElementChild, tokens) : computedStyle(twisty, tokens, 'before');
		return ch.transformable || ['absolute', 'fixed'].includes(box.v.position!.toLowerCase());
	};

	it('要件122 AC-122-5: the open / folded mark at the head of a row is a chevron like the root’s (">" folded, "∨" open), not a triangle', async () => {
		renderStatusView();
		const all = twisties();
		expect(all.length, 'a mark on every parent row and on every subagent line with children').toBe(STATUS_ROWS.length * 2);
		for (const twisty of all) {
			const id = twisty.getAttribute('data-testid');
			expect(TRIANGLES.some((t) => text(twisty).includes(t)), `${id}: a triangle in its text "${text(twisty)}"`).toBe(false);
			const open = markOf(twisty);
			expect(open, `${id}: no mark (neither an element in it nor its ::before with content)`).not.toBeNull();
			expect(open!.base, `${id} ${open!.where}: ${open!.shapeWhy}`).not.toBeNull();
			expect(markTransformable(twisty, open!), `${id} ${open!.where}: ${open!.displayWhy}`).toBe(true);
			expect(angleGap(open!.dir, 90), `${id} open: direction ${open!.dir}° (${open!.shapeWhy}; ${open!.rotWhy})`).toBeLessThanOrEqual(1);
			for (const c of open!.colors) expect([muted, secondary], `${id} open: ${c} (${open!.colorWhy})`).toContain(c);
		}
		for (const id of all.map((t) => t.getAttribute('data-testid')!)) {
			await fireEvent.click(screen.getByTestId(id));
			const folded = markOf(screen.getByTestId(id))!;
			expect(folded, `${id} folded: no mark`).not.toBeNull();
			expect(angleGap(folded.dir, 0), `${id} folded: direction ${folded.dir}° (${folded.shapeWhy}; ${folded.rotWhy})`).toBeLessThanOrEqual(1);
			for (const c of folded.colors) expect([muted, secondary], `${id} folded: ${c} (${folded.colorWhy})`).toContain(c);
			await fireEvent.click(screen.getByTestId(id));
		}
	});

	it('要件122 AC-122-5: a row without subagents keeps the width of the mark (the names line up)', () => {
		renderStatusView();
		const mark = computedStyle(screen.getByTestId(`agent-twisty-${STATUS_ROWS[0]!.key}`), tokens);
		const markWidth = lengthPx(mark.v.width!, mark);
		expect(Number.isFinite(markWidth) && markWidth > 0, `the mark has a fixed width: ${mark.v.width} (${mark.why.width})`).toBe(true);
		const subMark = computedStyle(screen.getByTestId(`subagent-twisty-${STATUS_ROWS[0]!.children[0]!.id}`), tokens);
		expect(lengthPx(subMark.v.width!, subMark), `a subagent line's mark: ${subMark.v.width} (${subMark.why.width})`).toBe(markWidth);
		const spaces = Array.from(document.querySelectorAll('[data-testid^="subagent-twisty-space-"]'));
		expect(spaces.length).toBeGreaterThan(0);
		for (const sp of spaces) {
			const c = computedStyle(sp, tokens);
			expect(lengthPx(c.v.width!, c), `${sp.getAttribute('data-testid')}: width ${c.v.width} (${c.why.width})`).toBe(markWidth);
		}
		cleanup();
		renderView();
		for (const sp of Array.from(document.querySelectorAll('[data-testid^="agent-twisty-space-"]'))) {
			const c = computedStyle(sp, tokens);
			expect(lengthPx(c.v.width!, c), `${sp.getAttribute('data-testid')}: width ${c.v.width} (${c.why.width})`).toBe(markWidth);
		}
	});

	it('要件122 AC-122-5: the subagent lines are small (under the row text) and a level deeper starts further right', () => {
		renderStatusView();
		const rowText = computedStyle(screen.getByTestId(`agent-name-${STATUS_ROWS[0]!.key}`), tokens).fontSize;
		for (const r of STATUS_ROWS) {
			for (const s of allSubs(r.children)) {
				const c = computedStyle(screen.getByTestId(`subagent-type-${s.id}`), tokens);
				expect(c.fontSize, `subagent ${s.id} text: ${c.why['font-size']}`).toBeLessThan(rowText);
			}
			const card = screen.getByTestId(`subagent-row-${r.children[0]!.id}`).closest('[data-testid="agents-root"]')!;
			const outer = leftFrom(card, screen.getByTestId(`subagent-row-${r.children[0]!.id}`), tokens, 'border');
			const inner = leftFrom(card, screen.getByTestId(`subagent-row-${r.children[0]!.children[0]!.id}`), tokens, 'border');
			expect(Number.isFinite(outer.px) && Number.isFinite(inner.px), `${outer.parts.join(' / ')} | ${inner.parts.join(' / ')}`).toBe(true);
			expect(inner.px, `the 2nd level at ${inner.px}px (${inner.parts.join(' / ')}); the 1st at ${outer.px}px (${outer.parts.join(' / ')})`).toBeGreaterThan(outer.px);
		}
	});

	it('要件122 AC-122-3・6: a finished subagent line is faded (opacity under 1); a running or stalled one is not', () => {
		renderStatusView();
		for (const r of STATUS_ROWS) {
			for (const s of allSubs(r.children)) {
				const o = drawnOpacity(screen.getByTestId(`subagent-row-${s.id}`), tokens);
				if (s.state === 'finished') expect(o.value, `${s.id} (finished): ${o.why.join(' · ') || 'nothing lowers it'}`).toBeLessThan(1);
				else expect(o.value, `${s.id} (${s.state}): ${o.why.join(' · ')}`).toBe(1);
			}
		}
	});

	it('要件122 AC-122-6: a long description is cut to one line (no wrap, hidden overflow, an ellipsis)', () => {
		renderStatusView();
		for (const s of allSubs(STATUS_ROWS[0]!.children)) {
			const el = screen.getByTestId(`subagent-desc-${s.id}`);
			const c = computedStyle(el, tokens);
			const ws = inheritedValue(el, 'white-space', tokens);
			const mode = inheritedValue(el, 'text-wrap-mode', tokens);
			const wrap = inheritedValue(el, 'text-wrap', tokens);
			const nowrap = ['nowrap', 'pre'].includes(ws.value) || mode.value === 'nowrap' || wrap.value.split(/\s+/).includes('nowrap');
			expect(nowrap, `${s.id}: white-space ${ws.value} (${ws.why}); text-wrap-mode ${mode.value}; text-wrap ${wrap.value}`).toBe(true);
			expect(c.v['overflow-x']!.toLowerCase(), `${s.id}: ${c.why['overflow-x']}`).toMatch(/^(hidden|clip)$/);
			expect(c.v['text-overflow']!.toLowerCase(), `${s.id}: ${c.why['text-overflow']}`).toBe('ellipsis');
		}
	});

	// 要件122 ステージ2(2026-12-21 test-writer が足した。申し送り「min-width: 0 の後戻りを見張るのは実機のゲートだけ」): ステージ1 の直し (A)
	it('要件122 AC-122-6: the subagent lists may shrink below their widest line (min-width 0), so the description is cut and the model and the time stay in the card', () => {
		renderStatusView();
		const lists = Array.from(document.querySelectorAll('[data-testid^="agent-subagents-"], [data-testid^="subagent-children-"]'));
		expect(lists.length, 'the status view has subagent lists and nested lists').toBeGreaterThan(1);
		expect(lists.some((el) => el.getAttribute('data-testid')!.startsWith('subagent-children-')), 'a nested list too').toBe(true);
		for (const el of lists) {
			const c = computedStyle(el, tokens);
			expect(lengthPx(c.v['min-width']!, c), `${el.getAttribute('data-testid')}: min-width ${c.v['min-width']} (${c.why['min-width']})`).toBe(0);
		}
	});
});

describe('Issue #979: no new design token', () => {
	it('theme.css keeps the --text-* tokens of the start of Issue #979 (names and values) in the light and print sections', () => {
		for (const [name, tokens] of [
			['light', SECTIONS.light],
			['print', SECTIONS.print],
		] as const) {
			const t = Object.fromEntries(Object.entries(tokens).filter(([k]) => k.startsWith('--text-')));
			expect(t, `theme.css ${name}`).toEqual(TEXT_TOKENS_AT_ISSUE_979);
		}
	});

	it('every var() in the component’s <style> is a token theme.css had at the start of Issue #979, and is still defined there', () => {
		const used = Array.from(new Set(Array.from(stripComments(componentStyle()).matchAll(/var\(\s*(--[\w-]+)/g), (m) => m[1]!)));
		expect(used.length).toBeGreaterThan(0);
		const unknown = used.filter((t) => !TOKENS_AT_ISSUE_979.includes(t));
		expect(unknown, 'tokens the component uses that theme.css did not have at the start of Issue #979').toEqual([]);
		const undefinedNow = used.filter((t) => !(t in SECTIONS.light));
		expect(undefinedNow, 'tokens the component uses that theme.css does not define').toEqual([]);
	});

	it('the component’s <style> declares no custom property of its own', () => {
		const own = parseBlocks(componentStyle())
			.flatMap((b) => (b.children ?? [b]).flatMap((c) => parseDecls(c.body)))
			.filter((d) => d.prop.startsWith('--'))
			.map((d) => d.prop);
		expect(own).toEqual([]);
	});

	it('no new .svelte file next to the view (the card is drawn by AgentsWindowView.svelte itself)', () => {
		const here = readdirSync(resolve(REPO_ROOT, 'src/components/agents')).filter((f) => f.endsWith('.svelte')).sort();
		// 要件98 ステージ2(2026-12-10): Machines のシートを MachinesSheet.svelte に切り出した(契約11。カードではない)。部品の集合への追加=由谷の常の扱い(承認不要・記帳する)。
		// 要件117(2026-12-20): 使用量の帯を UsageBand.svelte に切り出した(契約11。カードではない)。仕様の変更に合わせる変更(記帳= req-117.md の「テストの変更」)。
		expect(here).toEqual(['AgentsWindowView.svelte', 'MachinesSheet.svelte', 'UsageBand.svelte', 'WaitingCount.svelte']);
	});
});
