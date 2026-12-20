/**
 * 要件117 の受け入れテスト — 帯の部品の置き場と色(docs/requirements/req-117.md 契約11・13・AC-117-9 のハードコードの色。unit プロジェクト)。
 * 帯の DOM は src/components/agents/AgentsWindowView.req117.wiring.test.ts、実機の幅と高さは tests/e2e/specs/req104-usage-gate.e2e.ts。
 *
 * ## 実装への約束
 * - 帯は新しい部品(`src/components/agents/` の下の .svelte。名前は implementer が決める)で描き、`AgentsWindowView.svelte` がそれを import する
 * - `UsageBarList.svelte` は Usage の窓だけで使う(`AgentsWindowView.svelte` と帯の部品は import しない。`UsageWindowView.svelte` は今のまま import する)
 * - 帯の部品は色をトークン(`var(--…)`)だけで書く。`<style>` の中も、インラインの style の文字列も(AC-56-3)。棒の色は `BAR_COLOR_TOKEN` から
 *   (`color-usage-warning` の名前を書いてよいのは usage-bars.ts だけ= design-tokens-usage-warning の今のテストが見る)
 *
 * ## 赤の源
 * 今の `AgentsWindowView.svelte` は `UsageBarList` を import し、帯の部品が無いので赤(未実装)。
 *
 * ## 判断の記録(test-writer 2026-12-20)
 * - AC-56-3 の部品の集合 STAGE2_COMPONENT_FILES は `src/components/` 直下だけを見るので、`src/components/agents/` の下の新しい部品では変えない。
 *   その代わり、ここで帯の部品の全文(`<style>` の外も)をハードコードの色で走査する
 * - 帯の部品 = `AgentsWindowView.svelte` が `./` から import する .svelte のうち、今ある `MachinesSheet.svelte` 以外のもの(1 つ以上)
 *
 * ## Issue #1090(2026-12-20 足した。要件117 の試用で由谷が選んだ案。根拠= Issue #1090)
 * 契約7・起案時判断 (d) の「棒の最小幅 48px」を改める。最初は 64px(窓の幅がおよそ 420px を下回ると組ごとに 2 段)。
 * 2026-12-20 Issue #1090(由谷が 88px を選んだ。dev-req-117 #2 の試用)で 88px に改めた(窓の幅がおよそ 455〜465px を下回ると 2 段。
 * 既定の 440px でも組ごとに折り返す)。
 * jsdom はレイアウトを持たないので、ここでは帯の部品の `<style>` の字面を見る: 組 `.usage-pair` の grid の棒の列が
 * `minmax(88px, 1fr)`、棒 `.usage-pair-track` の `min-width: 88px`、帯の部品のどの規則にも 88px より小さい棒の最小幅が残らないこと。
 * 実際の幅(480px で 1 行・440px と 400px で組ごとに折り返す・棒が 88px 以上)は実機の tests/e2e/specs/req104-usage-gate.e2e.ts の B・N・H。
 * 赤の源: 64px のときは `minmax(48px, 1fr)` と `min-width: 48px` で赤だった。88px に改めたときは、今の UsageBand.svelte が
 * `minmax(64px, 1fr)` と `min-width: 64px` なので赤(未実装)。
 * 判断の記録(test-writer 2026-12-20): class の名前 `.usage-pair`・`.usage-pair-track` は Issue #1090 の作りの指定(今の部品の名前。
 * data-testid と同じ)に合わせて縛る。grid の列の並び(名前・すき間・棒・すき間・%・⚠)は縛らず、棒の列= `minmax(<px>, 1fr)` の列だけを見る
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const here = fileURLToPath(new URL('.', import.meta.url));
const srcRoot = join(here, '../..');
const readOrEmpty = (abs: string) => {
	try {
		return readFileSync(abs, 'utf8');
	} catch {
		return '';
	}
};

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

const VIEW = join(srcRoot, 'components/agents/AgentsWindowView.svelte');
const USAGE_VIEW = join(srcRoot, 'components/usage/UsageWindowView.svelte');
/** 要件117 の前から AgentsWindowView が `./` から import していた部品。 */
const EXISTING_CHILDREN = new Set(['MachinesSheet.svelte']);
const COLOR_LITERAL = /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/;

const importsOf = (src: string) => Array.from(src.matchAll(/from\s+'([^']+)'/g)).map((m) => m[1]!);

function bandComponents(): Array<[string, string]> {
	const view = stripComments(readOrEmpty(VIEW));
	return importsOf(view)
		.filter((spec) => spec.startsWith('./') && spec.endsWith('.svelte') && !EXISTING_CHILDREN.has(spec.slice(2)))
		.map((spec) => [`src/components/agents/${spec.slice(2)}`, readOrEmpty(join(srcRoot, 'components/agents', spec.slice(2)))]);
}

describe('契約11: the band has a component of its own; UsageBarList is the Usage window\'s only', () => {
	it('AgentsWindowView does not import UsageBarList; UsageWindowView still does', () => {
		const view = stripComments(readOrEmpty(VIEW));
		expect(view.length, 'AgentsWindowView.svelte exists').toBeGreaterThan(0);
		expect(importsOf(view).some((spec) => spec.endsWith('UsageBarList.svelte')), 'the Agents window does not draw UsageBarList').toBe(false);
		expect(view).not.toContain('<UsageBarList');
		const usage = stripComments(readOrEmpty(USAGE_VIEW));
		expect(importsOf(usage).some((spec) => spec.endsWith('UsageBarList.svelte')), 'the Usage window keeps UsageBarList').toBe(true);
		expect(usage).toContain('<UsageBarList');
	});

	it('AgentsWindowView imports a new band component under src/components/agents/ (which does not use UsageBarList)', () => {
		const parts = bandComponents();
		expect(parts.length, 'a new .svelte imported by AgentsWindowView from ./').toBeGreaterThanOrEqual(1);
		for (const [rel, src] of parts) {
			expect(src.length, `${rel} exists`).toBeGreaterThan(0);
			expect(importsOf(stripComments(src)).some((spec) => spec.endsWith('UsageBarList.svelte')), `${rel} does not draw UsageBarList`).toBe(false);
		}
	});
});

describe('契約13 / AC-117-9: no hard-coded colour in the band component (AC-56-3)', () => {
	it('the whole source (style block, inline styles, script) names colours by tokens only; no {@html}', () => {
		const parts = bandComponents();
		expect(parts.length).toBeGreaterThanOrEqual(1);
		for (const [rel, raw] of parts) {
			const src = stripComments(raw);
			expect(src.length, `${rel} exists`).toBeGreaterThan(0);
			expect(src, `${rel}: colours come from tokens (var(--…)), not literals`).not.toMatch(COLOR_LITERAL);
			expect(src, `${rel}: text is text`).not.toContain('{@html');
		}
	});
});

// --- Issue #1090: the least width of a bar is 88px ------------------------------------------------

/** The `<style>` blocks of a component, comments taken off. */
function styleOf(src: string): string {
	return [...src.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)].map((m) => (m[1] ?? '').replace(/\/\*[\s\S]*?\*\//g, '')).join('\n');
}

type CssRule = { selector: string; body: string };

/** The rules of a style sheet, flat (the rules inside @media and the like too). */
function cssRules(css: string): CssRule[] {
	const out: CssRule[] = [];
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
		if (selector.startsWith('@')) out.push(...cssRules(body));
		else out.push({ selector, body });
		i = j;
	}
	return out;
}

function declarations(body: string): Array<{ prop: string; value: string }> {
	return body
		.split(';')
		.map((d) => d.trim())
		.filter((d) => d.includes(':'))
		.map((d) => {
			const at = d.indexOf(':');
			return { prop: d.slice(0, at).trim().toLowerCase(), value: d.slice(at + 1).replace(/!important/i, '').replace(/\s+/g, ' ').trim() };
		});
}

/** The selector parts (split at commas, `:global(…)` unwrapped). */
const selectorParts = (selector: string) =>
	selector
		.split(',')
		.map((s) => s.replace(/:global\(([^)]*)\)/g, '$1').replace(/\s+/g, ' ').trim())
		.filter(Boolean);
const hasClass = (part: string, cls: string) => new RegExp(`\\.${cls}(?![\\w-])`).test(part);
/** The last value of `prop` in the rules whose selector is exactly `.cls` (later wins). */
function exactValue(rules: CssRule[], cls: string, prop: string): string | undefined {
	let v: string | undefined;
	for (const rule of rules) {
		if (!selectorParts(rule.selector).some((part) => part === `.${cls}`)) continue;
		for (const d of declarations(rule.body)) if (d.prop === prop) v = d.value;
	}
	return v;
}
/** Every `minmax(<n>px, 1fr)` (the bar's column: what is left, never under n px) in a value. */
const barColumnMins = (value: string) => Array.from(value.matchAll(/minmax\(\s*([\d.]+)px\s*,\s*1fr\s*\)/g)).map((m) => Number(m[1]));

// 2026-12-20 Issue #1090(由谷が 88px を選んだ)で改めた(仕様の変更に合わせる。根拠= Issue #1090): 前は 64。今は 88。
const MIN_BAR_PX = 88;

function bandStyle(): Array<[string, CssRule[]]> {
	return bandComponents()
		.map(([rel, raw]) => [rel, cssRules(styleOf(raw))] as [string, CssRule[]])
		.filter(([, rules]) => rules.some((rule) => selectorParts(rule.selector).some((part) => hasClass(part, 'usage-pair'))));
}

// 2026-12-20 Issue #1090 で足した(仕様の変更に合わせる。根拠= Issue #1090): 前は棒の最小幅 48px(契約7・起案時判断 (d))。今は 64px。
// 2026-12-20 Issue #1090(由谷が 88px を選んだ)で改めた(仕様の変更に合わせる。根拠= Issue #1090): 前は 64px。今は 88px(4 件とも)。
describe('Issue #1090 / 契約7: a pair goes to the next line when its bar would be narrower than 88px', () => {
	it('the band component has the .usage-pair rule (its style block)', () => {
		const parts = bandStyle();
		expect(parts.map(([rel]) => rel), 'a band component whose <style> styles .usage-pair').toHaveLength(1);
	});

	it(`.usage-pair: the bar's grid column is minmax(${MIN_BAR_PX}px, 1fr) (was minmax(64px, 1fr); minmax(48px, 1fr) before)`, () => {
		for (const [rel, rules] of bandStyle()) {
			const columns = exactValue(rules, 'usage-pair', 'grid-template-columns') ?? '';
			expect(columns, `${rel}: .usage-pair has grid-template-columns`).not.toBe('');
			expect(barColumnMins(columns), `${rel}: .usage-pair's bar column (grid-template-columns: ${columns})`).toEqual([MIN_BAR_PX]);
		}
	});

	it(`.usage-pair-track: min-width is ${MIN_BAR_PX}px (was 64px; 48px before)`, () => {
		for (const [rel, rules] of bandStyle()) {
			expect(exactValue(rules, 'usage-pair-track', 'min-width'), `${rel}: .usage-pair-track min-width`).toBe(`${MIN_BAR_PX}px`);
		}
	});

	it(`no rule of the band component leaves a bar's least width under ${MIN_BAR_PX}px (no 64px or 48px left, also in @media)`, () => {
		for (const [rel, rules] of bandStyle()) {
			const low: string[] = [];
			for (const rule of rules) {
				const parts = selectorParts(rule.selector);
				for (const d of declarations(rule.body)) {
					if (parts.some((part) => hasClass(part, 'usage-pair')) && /^grid-template(-columns)?$/.test(d.prop) && barColumnMins(d.value).some((n) => n < MIN_BAR_PX)) {
						low.push(`${rule.selector} { ${d.prop}: ${d.value} }`);
					}
					if (parts.some((part) => hasClass(part, 'usage-pair-track')) && /^(min-width|min-inline-size)$/.test(d.prop)) {
						const px = /^([\d.]+)px$/.exec(d.value);
						if (!px || Number(px[1]) < MIN_BAR_PX) low.push(`${rule.selector} { ${d.prop}: ${d.value} }`);
					}
				}
			}
			expect(low, `${rel}: the bar's least width is ${MIN_BAR_PX}px everywhere`).toEqual([]);
		}
	});
});
