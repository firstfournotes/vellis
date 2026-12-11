/**
 * 要件101 の受け入れテスト(正本 docs/requirements/req-101.md)— ソース検査の側
 * (AC-101-1 の配置の器・AC-101-2 の再生ボタンの形・AC-101-5 の CSS・AC-101-6 のアイコンの正本・AC-101-7 のトークン)
 *
 * DOM の並び・名前・押したときの働きは `src/components/media-controls.req101.wiring.test.ts`(jsdom)。
 * jsdom はレイアウトと computed style を持たないので、ここでは `<style>` と sprite・モックの字面を見る。
 *
 * 判定するもの:
 * - AC-101-1(器): `VideoViewer.svelte` / `AudioViewer.svelte` の `<style>` に、列(`.video-buttons` / `.audio-buttons`)の
 *   規則(display が flex か grid)と、3 つの組(`.controls-left` / `.controls-center` / `.controls-right`)の規則がある。
 *   **左寄せ・中央・右寄せの実際の位置は実機のゲート(AC-101-8)で測る**(justify の書き方は複数あり、字面では決めない)
 * - AC-101-2(再生ボタンの形): `.video-play` / `.audio-play` の規則(:hover などの状態を除く)が
 *   border-radius 50%(丸)・地 `var(--color-accent)`・文字とアイコン `var(--color-on-accent)`。
 *   **computed style(ライト・ダーク)は実機のゲート(AC-101-8)**
 * - AC-101-5(狭いとき): `.compact` と `.control-label` を含む規則が visually-hidden の形
 *   (position: absolute・width/height 1px・overflow: hidden・clip: rect(0 0 0 0) か clip-path: inset(50%))。
 *   `.control-label` を含むどの規則も display: none・visibility: hidden にしない(どちらも名前を消す)。
 *   列と 3 つの組は折り返さない(flex-wrap / flex-flow に wrap を書かない=1 行のまま)。
 *   **実機の幅での見え方(文字が消える・1 行のまま)は実機のゲート(AC-101-8)**
 * - AC-101-6(アイコンの正本): 取り決めの 9 個の `<symbol id="i-…">` が sprite(`src/routes/+page.svelte`)と
 *   正本(`docs/review/ui-mock.html`)の両方にちょうど 1 つずつあり、viewBox="0 0 24 24"・中身(空白を正規化)が同じ。
 *   sprite が 1 か所・記号アイコンの撤去は `ui-invariants-stage2.acceptance.test.ts`(無改変)が見る
 * - AC-101-7(トークン): 2 つのビューアの `<style>` がカスタムプロパティを定義せず、参照する `var(--…)` はすべて
 *   `src/styles/*.css` で定義済み。**トークンの集合を増やしていないこと**は既存の
 *   `src/styles/design-tokens-stage2.acceptance.test.ts`(TOKEN_NAMES の 94 名と theme.css の印刷ブロックの一致)が、
 *   **新しい .svelte を足していないこと**は同じファイルの `STAGE2_COMPONENT_FILES` の一致(src/components 直下)が見る。
 *   src/components の下のフォルダ(layout/ など)と src/routes の新しい .svelte は reviewer の照合に回す
 *
 * 実装前の見立て(赤の理由): 3 つの組の class も `.compact` / `.control-label` の規則も無い・再生ボタンは
 * 角丸 6px・新しい 5 個の symbol(i-step-back・i-step-fwd・i-skip-back・i-skip-fwd・i-volume-x)がモックに無く、
 * 9 個とも sprite に無い。AC-101-7 は実装前から緑(壊さないことの確認)。
 */
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const REPO_ROOT = resolve(__dirname, '../..');
const VIDEO_VIEWER = resolve(REPO_ROOT, 'src/components/VideoViewer.svelte');
const AUDIO_VIEWER = resolve(REPO_ROOT, 'src/components/AudioViewer.svelte');
const SPRITE_PAGE = resolve(REPO_ROOT, 'src/routes/+page.svelte');
const MOCK_HTML = resolve(REPO_ROOT, 'docs/review/ui-mock.html');
const STYLES_DIR = resolve(REPO_ROOT, 'src/styles');

/** 取り決め(要件101)の 9 個のアイコン。 */
const REQ101_SYMBOL_IDS = [
	'i-play',
	'i-pause',
	'i-step-back',
	'i-step-fwd',
	'i-skip-back',
	'i-skip-fwd',
	'i-volume',
	'i-volume-x',
	'i-fit',
] as const;

const VIEWERS = [
	{ label: 'VideoViewer', path: VIDEO_VIEWER, row: 'video-buttons', play: 'video-play' },
	{ label: 'AudioViewer', path: AUDIO_VIEWER, row: 'audio-buttons', play: 'audio-play' },
] as const;

const GROUP_CLASSES = ['controls-left', 'controls-center', 'controls-right'] as const;

// ---------------------------------------------------------------------------
// helpers(小さな CSS の字句解析)
// ---------------------------------------------------------------------------

function readText(path: string): string {
	return readFileSync(path, 'utf8');
}

function styleBlocksOf(source: string): string[] {
	return [...source.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]);
}

function stripCssComments(css: string): string {
	return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

type Rule = { selector: string; body: string };

/** 規則を平らに集める(@media などの中の規則も含める)。 */
function parseRules(css: string): Rule[] {
	const out: Rule[] = [];
	let i = 0;
	while (i < css.length) {
		const open = css.indexOf('{', i);
		if (open < 0) break;
		const selector = css.slice(i, open).trim();
		let depth = 1;
		let j = open + 1;
		while (j < css.length && depth > 0) {
			if (css[j] === '{') depth += 1;
			else if (css[j] === '}') depth -= 1;
			j += 1;
		}
		const body = css.slice(open + 1, j - 1);
		if (selector.startsWith('@')) out.push(...parseRules(body));
		else out.push({ selector, body });
		i = j;
	}
	return out;
}

type Declaration = { prop: string; value: string };

function declarationsOf(body: string): Declaration[] {
	return body
		.split(';')
		.map((d) => d.trim())
		.filter((d) => d.includes(':'))
		.map((d) => {
			const at = d.indexOf(':');
			return {
				prop: d.slice(0, at).trim().toLowerCase(),
				value: d
					.slice(at + 1)
					.replace(/!important/i, '')
					.replace(/\s+/g, ' ')
					.trim(),
			};
		});
}

function rulesOf(path: string): Rule[] {
	return parseRules(stripCssComments(styleBlocksOf(readText(path)).join('\n')));
}

/** セレクタの 1 つの部分(カンマで分けたもの)。 */
function selectorParts(selector: string): string[] {
	return selector
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean);
}

function hasClass(part: string, cls: string): boolean {
	return new RegExp(`\\.${cls}(?![\\w-])`).test(part);
}

/**
 * 「その class の素の状態」の規則の宣言をまとめる(後勝ち)。:hover・:focus・[aria-…] などの状態つき・
 * 子孫(空白や > を含む)の規則は除く。
 */
function baseDeclarations(rules: Rule[], cls: string): Map<string, string> {
	const merged = new Map<string, string>();
	for (const rule of rules) {
		const ok = selectorParts(rule.selector).some((part) => {
			const p = part.replace(/:global\(([^)]*)\)/g, '$1');
			return hasClass(p, cls) && !/[\s>+~:[]/.test(p);
		});
		if (!ok) continue;
		for (const d of declarationsOf(rule.body)) merged.set(d.prop, d.value);
	}
	return merged;
}

/** セレクタのどこかに、渡した class をすべて含む規則。 */
function rulesWithAll(rules: Rule[], classes: readonly string[]): Rule[] {
	return rules.filter((rule) =>
		selectorParts(rule.selector).some((part) => classes.every((c) => hasClass(part, c))),
	);
}

function mergeDeclarations(rules: Rule[]): Map<string, string> {
	const merged = new Map<string, string>();
	for (const rule of rules) for (const d of declarationsOf(rule.body)) merged.set(d.prop, d.value);
	return merged;
}

// --- symbol ---------------------------------------------------------------

type IconSymbol = { id: string; attrs: string; inner: string };

function symbolsIn(text: string): IconSymbol[] {
	return [...text.matchAll(/<symbol\s+id="(i-[\w-]+)"([^>]*)>([\s\S]*?)<\/symbol>/g)].map((m) => ({
		id: m[1],
		attrs: m[2],
		inner: m[3].replace(/\s+/g, ' ').replace(/>\s+</g, '><').trim(),
	}));
}

// ---------------------------------------------------------------------------
// AC-101-1 — 3 つの組の器(位置は実機のゲート)
// ---------------------------------------------------------------------------

describe('AC-101-1(器): 列は flex か grid で、3 つの組の規則が <style> にある(位置は実機のゲート AC-101-8)', () => {
	for (const v of VIEWERS) {
		test(`${v.label}: .${v.row} は display: flex か grid`, () => {
			const decls = baseDeclarations(rulesOf(v.path), v.row);
			expect(decls.get('display'), `.${v.row} の display`).toMatch(/^(inline-)?(flex|grid)$/);
		});

		test(`${v.label}: .controls-left / .controls-center / .controls-right の規則がある`, () => {
			const rules = rulesOf(v.path);
			const missing = GROUP_CLASSES.filter((cls) => rulesWithAll(rules, [cls]).length === 0);
			expect(missing, '規則の無い組').toEqual([]);
		});
	}
});

// ---------------------------------------------------------------------------
// AC-101-2 — 再生のボタンは丸く、地は --color-accent(computed は実機のゲート)
// ---------------------------------------------------------------------------

describe('AC-101-2(再生ボタンの形): 丸い・地 var(--color-accent)・前景 var(--color-on-accent)(computed は実機のゲート AC-101-8)', () => {
	for (const v of VIEWERS) {
		test(`${v.label}: .${v.play} の素の規則が border-radius: 50%・background(-color): var(--color-accent)・color: var(--color-on-accent)`, () => {
			const decls = baseDeclarations(rulesOf(v.path), v.play);
			expect(decls.get('border-radius'), `.${v.play} の border-radius`).toBe('50%');
			const bg = decls.get('background-color') ?? decls.get('background') ?? '';
			expect(bg, `.${v.play} の地`).toBe('var(--color-accent)');
			expect(decls.get('color'), `.${v.play} の前景(アイコンは currentColor)`).toBe('var(--color-on-accent)');
		});
	}
});

// ---------------------------------------------------------------------------
// AC-101-5 — 狭いときの CSS(見え方は実機のゲート)
// ---------------------------------------------------------------------------

describe('AC-101-5(狭いとき・CSS): .compact .control-label は visually-hidden・display: none にしない・列は折り返さない', () => {
	for (const v of VIEWERS) {
		test(`${v.label}: .compact と .control-label を含む規則が visually-hidden の形`, () => {
			const rules = rulesWithAll(rulesOf(v.path), ['compact', 'control-label']);
			expect(rules.length, '.compact … .control-label の規則があること').toBeGreaterThan(0);
			const decls = mergeDeclarations(rules);
			expect(decls.get('position')).toBe('absolute');
			expect(decls.get('width')).toBe('1px');
			expect(decls.get('height')).toBe('1px');
			expect(decls.get('overflow')).toBe('hidden');
			const clip = (decls.get('clip') ?? '').replace(/\s*,\s*/g, ' ');
			const clipPath = decls.get('clip-path') ?? '';
			expect(
				clip === 'rect(0 0 0 0)' || clip === 'rect(0px 0px 0px 0px)' || clipPath === 'inset(50%)',
				`clip: rect(0 0 0 0) か clip-path: inset(50%)(得た clip=${clip} clip-path=${clipPath})`,
			).toBe(true);
		});

		test(`${v.label}: .control-label を含むどの規則も display: none / visibility: hidden にしない(名前が消える)`, () => {
			const rules = rulesWithAll(rulesOf(v.path), ['control-label']);
			expect(rules.length, '.control-label の規則があること').toBeGreaterThan(0);
			const offenders = rules.flatMap((r) =>
				declarationsOf(r.body)
					.filter(
						(d) =>
							(d.prop === 'display' && d.value === 'none') ||
							(d.prop === 'visibility' && (d.value === 'hidden' || d.value === 'collapse')) ||
							(d.prop === 'content-visibility' && d.value === 'hidden'),
					)
					.map((d) => `${r.selector} { ${d.prop}: ${d.value} }`),
			);
			expect(offenders).toEqual([]);
		});

		test(`${v.label}: 列 .${v.row} と 3 つの組は折り返さない(flex-wrap / flex-flow に wrap を書かない=1 行のまま)`, () => {
			const rules = rulesOf(v.path);
			const targets = [v.row, ...GROUP_CLASSES].flatMap((cls) => rulesWithAll(rules, [cls]));
			const offenders = targets.flatMap((r) =>
				declarationsOf(r.body)
					.filter(
						(d) =>
							(d.prop === 'flex-wrap' && /\bwrap\b|wrap-reverse/.test(d.value)) ||
							(d.prop === 'flex-flow' && /\bwrap\b|wrap-reverse/.test(d.value)),
					)
					.map((d) => `${r.selector} { ${d.prop}: ${d.value} }`),
			);
			expect(offenders).toEqual([]);
		});
	}
});

// ---------------------------------------------------------------------------
// AC-101-6 — 新しい symbol は sprite と正本のモックの両方に同じ字形で
// ---------------------------------------------------------------------------

describe('AC-101-6(アイコンの正本): 9 個の symbol が sprite(+page.svelte)と docs/review/ui-mock.html に同じ字形である', () => {
	test('取り決めの 9 個(値固定)', () => {
		expect([...REQ101_SYMBOL_IDS]).toEqual([
			'i-play',
			'i-pause',
			'i-step-back',
			'i-step-fwd',
			'i-skip-back',
			'i-skip-fwd',
			'i-volume',
			'i-volume-x',
			'i-fit',
		]);
	});

	test('sprite(src/routes/+page.svelte)に 9 個がちょうど 1 つずつ・viewBox="0 0 24 24"', () => {
		const symbols = symbolsIn(readText(SPRITE_PAGE));
		const problems: string[] = [];
		for (const id of REQ101_SYMBOL_IDS) {
			const found = symbols.filter((s) => s.id === id);
			if (found.length !== 1) problems.push(`${id}: ${found.length} 個`);
			else if (!/viewBox="0 0 24 24"/.test(found[0].attrs)) problems.push(`${id}: viewBox が 0 0 24 24 でない`);
		}
		expect(problems).toEqual([]);
	});

	test('正本 docs/review/ui-mock.html に 9 個がちょうど 1 つずつ・viewBox="0 0 24 24"', () => {
		const symbols = symbolsIn(readText(MOCK_HTML));
		const problems: string[] = [];
		for (const id of REQ101_SYMBOL_IDS) {
			const found = symbols.filter((s) => s.id === id);
			if (found.length !== 1) problems.push(`${id}: ${found.length} 個`);
			else if (!/viewBox="0 0 24 24"/.test(found[0].attrs)) problems.push(`${id}: viewBox が 0 0 24 24 でない`);
		}
		expect(problems).toEqual([]);
	});

	test('9 個とも sprite とモックで中身(字形。空白を正規化)が同じ', () => {
		const sprite = new Map(symbolsIn(readText(SPRITE_PAGE)).map((s) => [s.id, s]));
		const mock = new Map(symbolsIn(readText(MOCK_HTML)).map((s) => [s.id, s]));
		const wrong: string[] = [];
		for (const id of REQ101_SYMBOL_IDS) {
			const a = sprite.get(id);
			const b = mock.get(id);
			if (!a || !b) {
				wrong.push(`${id}: sprite=${a ? 'あり' : 'なし'} mock=${b ? 'あり' : 'なし'}`);
				continue;
			}
			if (a.inner !== b.inner) wrong.push(`${id}: 字形が違う\n  sprite: ${a.inner}\n  mock:   ${b.inner}`);
			if (a.inner.length === 0) wrong.push(`${id}: 中身が空`);
		}
		expect(wrong).toEqual([]);
	});
});

// ---------------------------------------------------------------------------
// AC-101-7 — 新しいトークンを足さない(2 つのビューアの <style> の側)
// ---------------------------------------------------------------------------

describe('AC-101-7(トークン): 2 つのビューアの <style> はカスタムプロパティを定義せず、参照は定義済みのトークンだけ', () => {
	/** src/styles/*.css で定義されているカスタムプロパティの名前。 */
	function definedTokens(): Set<string> {
		const names = new Set<string>();
		for (const f of readdirSync(STYLES_DIR).filter((n) => n.endsWith('.css'))) {
			const css = stripCssComments(readText(resolve(STYLES_DIR, f)));
			for (const m of css.matchAll(/(--[\w-]+)\s*:/g)) names.add(m[1]);
		}
		return names;
	}

	for (const v of VIEWERS) {
		test(`${v.label}: <style> にカスタムプロパティの定義(--名前: 値)が無い`, () => {
			const defs = rulesOf(v.path).flatMap((r) =>
				declarationsOf(r.body)
					.filter((d) => d.prop.startsWith('--'))
					.map((d) => `${r.selector} { ${d.prop}: ${d.value} }`),
			);
			expect(defs).toEqual([]);
		});

		test(`${v.label}: <style> の var(--…) はすべて src/styles で定義済み`, () => {
			const defined = definedTokens();
			expect(defined.size, 'トークンの定義を読めること').toBeGreaterThan(50);
			const css = stripCssComments(styleBlocksOf(readText(v.path)).join('\n'));
			const used = [...css.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]);
			const undefinedNames = [...new Set(used.filter((n) => !defined.has(n)))];
			expect(undefinedNames, '定義の無いトークン').toEqual([]);
		});
	}
});
