/**
 * 要件105 の受け入れテスト(正本 docs/requirements/req-105.md・main)— ソース検査の側
 * (AC-105-1 の大きさの CSS・AC-105-2 の区切りと器の CSS・AC-105-6 の定数の置き場・AC-105-7 の一覧の CSS・AC-105-9 の守り)
 *
 * DOM の並び・名前・押したときの働き・アイコンの大きさ(`<Icon size>` が描く width / height)は
 * `src/components/media-controls.req105.wiring.test.ts`(jsdom)。jsdom はレイアウトと computed style を持たないので、
 * ここでは 2 つのビューアの `<style>` と `<script>` の字面を見る。**実際の大きさ・文字どうしの間・見切れ方・狭いときの
 * 真ん中は実機のゲート(tests/e2e/specs/req105-gate.e2e.ts。別の役が書く)**。
 *
 * ## 作りの取り決め(loop-item・テストと実装の約束)
 * - 左右の組のボタン `.video-button` / `.audio-button`: `height: 44px`・`min-width: 48px`。丸い再生 `.video-play` / `.audio-play`:
 *   44px × 44px(`border-radius: 50%` は今のまま)。`.control-label`: `font-size: var(--text-sm)`
 * - ズームの器 `.waveform-zoom` は右の組の中(流れの中)。帯に重ねる absolute の CSS と小さな名前 `.waveform-zoom-name` は消す
 * - 区切り `<span class="controls-separator" aria-hidden="true">`。色はトークン(例 `--color-border`)
 * - 一覧 `.media-shortcuts`: `display: flex; white-space: nowrap; overflow: hidden;`。組 `.media-shortcuts-group`: `flex: none`。
 *   キー `<kbd>` の地は今あるトークン(例 `--color-bg-hover`)
 * - 表は `src/lib/media-shortcuts.ts`(.svelte は作らない)。音声の秒の定数 `COARSE_STEP_SECONDS`・`FINE_STEP_SECONDS` もそこへ移し、
 *   AudioViewer は import して使う
 *
 * ## 判定するもの
 * - AC-105-1(CSS): ボタンの箱 44px・最小の幅 48px・丸い再生 44px × 44px・`.control-label` が `var(--text-sm)`(= 12px)
 * - AC-105-2(CSS): `.controls-separator` の規則があり色はトークン・`.waveform-zoom` を absolute で重ねない・
 *   `.waveform-zoom-name` がコードに残っていない
 * - AC-105-6(定数の置き場): `src/lib/media-shortcuts.ts` がある・AudioViewer が秒の定数をそこから import し自前で定義しない・
 *   両ビューアが `mediaShortcutGroups` を import し、一覧の文を markup に手で書いていない
 * - AC-105-7(CSS): `.media-shortcuts` が nowrap・overflow hidden・折り返さない・組が縮まない・狭いときも消さない。
 *   一覧の markup は 2 つのビューアの中だけ(新しい .svelte にしていない)
 * - AC-105-9(守り): 新しい規則(一覧・キー・区切り)の色がトークンだけ・ビューアが使うアイコンの名前が前の 12 個の中
 *
 * ## ほかのテストが見るもの(無改変・重ねない)
 * - プレーヤー(`role="application"`)の aria-label の字面と数: `playback-speed-source.req100.acceptance.test.ts`(AC-100-8)・
 *   `ui-invariants.acceptance.test.ts`(AC-56-12 の ARIA_LABELS)
 * - 2 つのビューアの `<style>` がカスタムプロパティを定義しない・`var(--…)` は定義済みだけ:
 *   `media-controls-source.req101.acceptance.test.ts`(AC-101-7)
 * - ハードコードの色が無い・トークンの集合・src/components 直下の .svelte の集合(STAGE2_COMPONENT_FILES):
 *   `src/styles/design-tokens-stage2.acceptance.test.ts`(AC-56-3)
 * - 狭いときの文字の隠し方(visually-hidden)・列と組が折り返さない・再生の丸と地の色: `media-controls-source.req101.acceptance.test.ts`
 * - sprite とモックの字形・単独の記号を markup に書かない(AC-56-10): `ui-invariants-stage2.acceptance.test.ts`
 * - 依存・capability・CSP: `ui-invariants.acceptance.test.ts`(AC-56-11・AC-56-15 ほか)
 *
 * ## 実装前の見立て(赤の理由)
 * ボタンが 36px / 40px・再生が 36px・`.control-label` が `--text-xs`・`.controls-separator` と `.media-shortcuts` の規則が無い・
 * `.waveform-zoom` が absolute・`.waveform-zoom-name` が残っている・`src/lib/media-shortcuts.ts` が無い・AudioViewer が秒の定数を
 * 自前で持つ。`--text-sm` が 12px・アイコンの名前の 2 種は実装の前から緑(変えないことの確認)。
 *
 * ## 判断の記録(test-writer 2026-12-11)
 * 1. 速度のボタンの ▾(`chev-d`)の大きさは固定しない(契約1 は「下のボタンの列のアイコン 24px」だが、見本の ▾ は 17px で、
 *    取り決めも数を決めていない。速度のボタンの中身は要件100 の契約)。ここでも jsdom の側でも見ない
 * 2. ズームのボタンの箱の幅(見本で 68px)は字面で固定しない(「文字の幅に合わせて広げ、隣の文字と 8px 以上離れる」は実機で測る)
 * 3. 一覧の器は `display: flex` のほか grid も通す(見本は grid)。flex なら組が縮まないこと、grid なら横に流すこと
 *    (`grid-auto-flow: column`)を見る。どちらも「折り返さず右が見切れる」になる形
 * 4. `MEDIA_CONTROLS_COMPACT_WIDTH_PX` と compact の min-width の値は固定しない(見積もり直す値で、契約に数が無い。AC-105-8 は実機)
 * 5. 「新しい .svelte にしない」は、一覧の markup(`class="media-shortcuts"`)が 2 つのビューアの中にだけあること、
 *    名前に shortcut を含む .svelte が src に無いことで見る。src/components 直下の集合は STAGE2_COMPONENT_FILES が見る
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const REPO_ROOT = resolve(__dirname, '../..');
const SRC_DIR = resolve(REPO_ROOT, 'src');
const STYLES_DIR = resolve(REPO_ROOT, 'src/styles');
const VIDEO_VIEWER = resolve(REPO_ROOT, 'src/components/VideoViewer.svelte');
const AUDIO_VIEWER = resolve(REPO_ROOT, 'src/components/AudioViewer.svelte');
const SHORTCUTS_MODULE = resolve(REPO_ROOT, 'src/lib/media-shortcuts.ts');

const VIEWERS = [
	{ label: 'VideoViewer', path: VIDEO_VIEWER, row: 'video-buttons', button: 'video-button', play: 'video-play' },
	{ label: 'AudioViewer', path: AUDIO_VIEWER, row: 'audio-buttons', button: 'audio-button', play: 'audio-play' },
] as const;

/** 一覧の class(取り決め)。 */
const SHORTCUT_CLASSES = [
	'media-shortcuts',
	'media-shortcuts-group',
	'media-shortcuts-title',
	'media-shortcuts-item',
] as const;

/** 要件105 の前に 2 つのビューアが使っていたアイコンの名前(増やさない)。 */
const VIEWER_ICON_NAMES = [
	'chev-d',
	'fit',
	'pause',
	'play',
	'skip-back',
	'skip-fwd',
	'step-back',
	'step-fwd',
	'volume',
	'volume-x',
	'zoom-in',
	'zoom-out',
] as const;

// ---------------------------------------------------------------------------
// helpers(小さな CSS の字句解析。media-controls-source.req101 と同じ形)
// ---------------------------------------------------------------------------

function readText(path: string): string {
	return readFileSync(path, 'utf8');
}

function styleBlocksOf(source: string): string[] {
	return [...source.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1] ?? '');
}

function stripCssComments(css: string): string {
	return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/** `<style>` を除き、HTML と JS のコメントを落としたソース(markup と script の字面の検査用)。 */
function codeWithoutComments(source: string): string {
	return source
		.replace(/<style\b[^>]*>[\s\S]*?<\/style>/g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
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

/** セレクタをカンマで分け、`:global(…)` の包みを外したもの。 */
function selectorParts(selector: string): string[] {
	return selector
		.split(',')
		.map((s) =>
			s
				.replace(/:global\(([^)]*)\)/g, '$1')
				.replace(/\s+/g, ' ')
				.trim(),
		)
		.filter(Boolean);
}

function hasClass(part: string, cls: string): boolean {
	return new RegExp(`\\.${cls}(?![\\w-])`).test(part);
}

/** セレクタがちょうど `.cls` だけの規則の宣言をまとめる(後勝ち)。状態つき・子孫・ほかの class との組は含めない。 */
function exactDeclarations(rules: Rule[], cls: string): Map<string, string> {
	const merged = new Map<string, string>();
	for (const rule of rules) {
		if (!selectorParts(rule.selector).some((part) => part === `.${cls}`)) continue;
		for (const d of declarationsOf(rule.body)) merged.set(d.prop, d.value);
	}
	return merged;
}

/** セレクタのどこかに、渡した class のどれかを含む規則。 */
function rulesWithAny(rules: Rule[], classes: readonly string[]): Rule[] {
	return rules.filter((rule) => selectorParts(rule.selector).some((part) => classes.some((c) => hasClass(part, c))));
}

/** セレクタの最後の複合(規則が当たる要素そのもの)が、渡した class を持つ規則。子孫に当たる規則(`.cls .other`)は含めない。 */
function rulesForElement(rules: Rule[], cls: string): Rule[] {
	return rules.filter((rule) =>
		selectorParts(rule.selector).some((part) => hasClass(part.split(/[\s>+~]+/).pop() ?? '', cls)),
	);
}

/** セレクタに要素の `kbd` を含む規則(`.media-shortcuts kbd`・`kbd` など)。 */
function kbdRules(rules: Rule[]): Rule[] {
	return rules.filter((rule) => selectorParts(rule.selector).some((part) => /(^|[\s>+~])kbd(?![\w-])/.test(part)));
}

/** `44px` → 44・`0` → 0。px でない値は NaN。 */
function px(value: string | undefined): number {
	if (value === undefined) return Number.NaN;
	if (value === '0') return 0;
	const m = /^(-?\d+(?:\.\d+)?)px$/.exec(value);
	return m ? Number(m[1]) : Number.NaN;
}

/** src/styles/*.css で定義されているカスタムプロパティ(名前 → 定義された値の一覧)。 */
function definedTokens(): Map<string, string[]> {
	const tokens = new Map<string, string[]>();
	for (const f of readdirSync(STYLES_DIR).filter((n) => n.endsWith('.css'))) {
		const css = stripCssComments(readText(resolve(STYLES_DIR, f)));
		for (const m of css.matchAll(/(--[\w-]+)\s*:\s*([^;}]+)/g)) {
			const list = tokens.get(m[1]!) ?? [];
			list.push(m[2]!.trim());
			tokens.set(m[1]!, list);
		}
	}
	return tokens;
}

/** src の下の .svelte(テストとフィクスチャを除く)。 */
function svelteFilesUnderSrc(): string[] {
	const out: string[] = [];
	const walk = (dir: string) => {
		for (const name of readdirSync(dir)) {
			if (name === '__fixtures__' || name === 'node_modules') continue;
			const full = resolve(dir, name);
			if (statSync(full).isDirectory()) walk(full);
			else if (name.endsWith('.svelte') && !/\.(test|spec)\./.test(name)) out.push(full);
		}
	};
	walk(SRC_DIR);
	return out.sort();
}

const COLOR_HEX_RE = /#[0-9a-fA-F]{3,8}\b/;
const COLOR_FUNCTION_RE = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)\s*\(/i;

// ---------------------------------------------------------------------------
// AC-105-1 — 大きさ(CSS の字面。computed style は実機のゲート)
// ---------------------------------------------------------------------------

describe('AC-105-1(大きさ・CSS): ボタンの箱 44px・最小の幅 48px・丸い再生 44px・下の文字は var(--text-sm)(computed は実機のゲート)', () => {
	for (const v of VIEWERS) {
		test(`${v.label}: .${v.button} の規則が height: 44px・min-width: 48px`, () => {
			const decls = exactDeclarations(rulesOf(v.path), v.button);
			expect(decls.get('height'), `.${v.button} の height`).toBe('44px');
			expect(decls.get('min-width'), `.${v.button} の min-width`).toBe('48px');
		});

		test(`${v.label}: 丸い再生 .${v.play} は 44px × 44px(width 44px・min-width は 44px 以下・height は 44px)で border-radius 50% のまま`, () => {
			const rules = rulesOf(v.path);
			const play = exactDeclarations(rules, v.play);
			const button = exactDeclarations(rules, v.button);
			expect(play.get('width'), `.${v.play} の width`).toBe('44px');
			// 同じ要素に .${v.button} の min-width: 48px が掛かるので、再生の側で 44px 以下に上書きしていること(でないと幅が 48px になる)。
			const minWidth = px(play.get('min-width'));
			expect(minWidth, `.${v.play} の min-width(得た値: ${play.get('min-width')})`).toBeLessThanOrEqual(44);
			expect(play.get('height') ?? button.get('height'), `.${v.play} の height(自前か .${v.button} の値)`).toBe('44px');
			expect(play.get('border-radius'), `.${v.play} の border-radius`).toBe('50%');
		});

		test(`${v.label}: .control-label の font-size は var(--text-sm)(.control-label を含むどの規則も、ほかの大きさを書かない)`, () => {
			const rules = rulesOf(v.path);
			expect(exactDeclarations(rules, 'control-label').get('font-size'), '.control-label の font-size').toBe(
				'var(--text-sm)',
			);
			const others = rulesWithAny(rules, ['control-label']).flatMap((r) =>
				declarationsOf(r.body)
					.filter((d) => (d.prop === 'font-size' && d.value !== 'var(--text-sm)') || d.prop === 'font')
					.map((d) => `${r.selector} { ${d.prop}: ${d.value} }`),
			);
			expect(others, '.control-label の大きさを別の値にする規則').toEqual([]);
		});
	}

	test('--text-sm は 12px のまま(src/styles の定義)', () => {
		const values = definedTokens().get('--text-sm') ?? [];
		expect(values.length, '--text-sm の定義があること').toBeGreaterThan(0);
		expect([...new Set(values)]).toEqual(['12px']);
	});
});

// ---------------------------------------------------------------------------
// AC-105-2 — 区切りと、ズームの器の置き方(CSS とコードの字面)
// ---------------------------------------------------------------------------

describe('AC-105-2(CSS): 区切り .controls-separator の色はトークン・ズームの器は帯に重ねない・小さな名前は残っていない', () => {
	for (const v of VIEWERS) {
		test(`${v.label}: .controls-separator の規則があり、線の色は var(--color-…) のトークン(色の字面を書かない)`, () => {
			const rules = rulesWithAny(rulesOf(v.path), ['controls-separator']);
			expect(rules.length, '.controls-separator の規則があること').toBeGreaterThan(0);
			const decls = rules.flatMap((r) => declarationsOf(r.body));
			const colored = decls.filter(
				(d) => /^(background|background-color|border|border-(left|right|inline-start|inline-end)|border-.*color)$/.test(d.prop),
			);
			expect(
				colored.some((d) => /var\(\s*--color-[\w-]+\s*\)/.test(d.value)),
				`線の色がトークン(得た宣言: ${colored.map((d) => `${d.prop}: ${d.value}`).join('; ') || 'なし'})`,
			).toBe(true);
			const literals = decls.filter((d) => COLOR_HEX_RE.test(d.value) || COLOR_FUNCTION_RE.test(d.value));
			expect(literals.map((d) => `${d.prop}: ${d.value}`), '色の字面(見本の rgba など)').toEqual([]);
		});

		test(`${v.label}: 器 .waveform-zoom に当たる規則に position: absolute / fixed が無い(帯の右上に重ねる CSS を残さない)`, () => {
			const offenders = rulesForElement(rulesOf(v.path), 'waveform-zoom').flatMap((r) =>
				declarationsOf(r.body)
					.filter((d) => d.prop === 'position' && /^(absolute|fixed)$/.test(d.value))
					.map((d) => `${r.selector} { ${d.prop}: ${d.value} }`),
			);
			expect(offenders).toEqual([]);
		});

		test(`${v.label}: 小さな名前の class waveform-zoom-name が、markup にも <style> にも残っていない`, () => {
			const source = readText(v.path);
			expect(codeWithoutComments(source), 'markup と script').not.toContain('waveform-zoom-name');
			expect(stripCssComments(styleBlocksOf(source).join('\n')), '<style>').not.toContain('waveform-zoom-name');
		});
	}
});

// ---------------------------------------------------------------------------
// AC-105-6 — 表と定数の置き場(契約4 の 2: 手で書いた数と割り当てがずれないように)
// ---------------------------------------------------------------------------

/** `import { … } from '$lib/media-shortcuts'`(相対の `../lib/media-shortcuts` も可)で読んでいる名前(`as` の付いたものは元の名前)。 */
function importedFromShortcuts(source: string): string[] {
	const code = codeWithoutComments(source);
	return [
		...code.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*['"](?:\$lib|\.\.\/lib)\/media-shortcuts(?:\.ts|\.js)?['"]/g),
	].flatMap((m) =>
		(m[1] ?? '')
			.split(',')
			.map((name) => name.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0]!.trim())
			.filter(Boolean),
	);
}

/** 一覧の文の字面(ビューアの markup に手で書かれていてはならないもの)。 */
const SHORTCUT_PHRASES = [
	'back / forward',
	'Play / Pause',
	'Speed up / down',
	'Option + scroll',
	'Shift + scroll',
	'Zoom in / out',
	'Move along',
] as const;

describe('AC-105-6(定数の置き場): 表は src/lib/media-shortcuts.ts にあり、ビューアは関数と定数を import して使う', () => {
	test('src/lib/media-shortcuts.ts がある(.svelte ではなく .ts のモジュール)', () => {
		expect(existsSync(SHORTCUTS_MODULE), 'src/lib/media-shortcuts.ts').toBe(true);
	});

	test('AudioViewer は COARSE_STEP_SECONDS・FINE_STEP_SECONDS を $lib/media-shortcuts から import し、自前で定義しない', () => {
		const source = readText(AUDIO_VIEWER);
		const imported = importedFromShortcuts(source);
		expect(imported, '$lib/media-shortcuts から import する名前').toContain('COARSE_STEP_SECONDS');
		expect(imported, '$lib/media-shortcuts から import する名前').toContain('FINE_STEP_SECONDS');
		const local = [...codeWithoutComments(source).matchAll(/\b(?:const|let|var)\s+((?:COARSE|FINE)_STEP_SECONDS)\b/g)].map(
			(m) => m[1],
		);
		expect(local, 'ビューアの中で定義し直した秒の定数').toEqual([]);
	});

	for (const v of VIEWERS) {
		test(`${v.label}: mediaShortcutGroups を $lib/media-shortcuts から import し、一覧の文を markup に手で書いていない`, () => {
			const source = readText(v.path);
			expect(importedFromShortcuts(source), '$lib/media-shortcuts から import する名前').toContain('mediaShortcutGroups');
			const code = codeWithoutComments(source);
			expect(
				SHORTCUT_PHRASES.filter((phrase) => code.includes(phrase)),
				'ビューアに手で書かれた一覧の文(表から描くこと)',
			).toEqual([]);
		});
	}
});

// ---------------------------------------------------------------------------
// AC-105-7 — 一覧は折り返さず、右が見切れる(CSS の字面。見切れ方と高さは実機のゲート)
// ---------------------------------------------------------------------------

describe('AC-105-7(CSS): .media-shortcuts は nowrap・overflow hidden で折り返さない(見切れ方は実機のゲート)', () => {
	for (const v of VIEWERS) {
		test(`${v.label}: .media-shortcuts の規則が display: flex(か grid)・white-space: nowrap・overflow: hidden`, () => {
			const decls = exactDeclarations(rulesOf(v.path), 'media-shortcuts');
			expect(decls.get('display') ?? '', '.media-shortcuts の display').toMatch(/^(inline-)?(flex|grid)$/);
			expect(decls.get('white-space'), '.media-shortcuts の white-space').toBe('nowrap');
			expect(decls.get('overflow') ?? decls.get('overflow-x'), '.media-shortcuts の overflow').toBe('hidden');
		});

		test(`${v.label}: 一覧のどの規則も折り返しを許さない(flex-wrap / flex-flow に wrap が無い・white-space は nowrap だけ)`, () => {
			const rules = rulesWithAny(rulesOf(v.path), SHORTCUT_CLASSES);
			expect(rules.length, '一覧(.media-shortcuts…)の規則があること').toBeGreaterThan(0);
			const offenders = rules.flatMap((r) =>
				declarationsOf(r.body)
					.filter(
						(d) =>
							((d.prop === 'flex-wrap' || d.prop === 'flex-flow') && /\bwrap\b|wrap-reverse/.test(d.value)) ||
							(d.prop === 'white-space' && d.value !== 'nowrap') ||
							(d.prop === 'text-wrap' && !/^nowrap\b/.test(d.value)),
					)
					.map((d) => `${r.selector} { ${d.prop}: ${d.value} }`),
			);
			expect(offenders).toEqual([]);
		});

		test(`${v.label}: 組は縮まず横に並ぶ(flex なら .media-shortcuts-group が flex: none か flex-shrink: 0・grid なら grid-auto-flow: column)`, () => {
			const rules = rulesOf(v.path);
			const list = exactDeclarations(rules, 'media-shortcuts');
			const display = list.get('display') ?? '';
			expect(display, '.media-shortcuts の display').toMatch(/^(inline-)?(flex|grid)$/);
			if (/grid$/.test(display)) {
				expect(list.get('grid-auto-flow') ?? '', 'grid の流れ(横)').toMatch(/^column\b/);
				return;
			}
			expect(list.get('flex-direction') ?? 'row', '横に並べる(flex-direction は row のまま)').toMatch(/^row$/);
			const group = exactDeclarations(rules, 'media-shortcuts-group');
			const flex = group.get('flex') ?? '';
			const shrink = group.get('flex-shrink');
			expect(
				flex === 'none' || /^\d+(\.\d+)? 0( |$)/.test(flex) || shrink === '0',
				`.media-shortcuts-group が縮まない(得た flex=${flex || 'なし'} flex-shrink=${shrink ?? 'なし'})`,
			).toBe(true);
		});

		test(`${v.label}: 一覧のどの規則も display: none / visibility: hidden にしない(狭いときも消さず、右が見切れるだけ)`, () => {
			const rules = rulesWithAny(rulesOf(v.path), SHORTCUT_CLASSES);
			expect(rules.length, '一覧(.media-shortcuts…)の規則があること').toBeGreaterThan(0);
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
	}

	test('一覧の markup(class="media-shortcuts")は VideoViewer と AudioViewer の中にだけあり、名前に shortcut を含む .svelte は要件130 のタブの中身だけ(プレーヤーの一覧は新しい部品にしない)', () => {
		const files = svelteFilesUnderSrc();
		expect(files.length, 'src の下の .svelte を読めること').toBeGreaterThan(20);
		const withList = files
			.filter((f) => /class="[^"]*\bmedia-shortcuts(?![\w-])[^"]*"/.test(codeWithoutComments(readText(f))))
			.map((f) => relative(REPO_ROOT, f));
		expect(withList).toEqual(['src/components/AudioViewer.svelte', 'src/components/VideoViewer.svelte']);
		const named = files.map((f) => relative(REPO_ROOT, f)).filter((f) => /shortcut/i.test(f));
		// 要件130 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-130.md 契約2 の 1): Help ▸ Keyboard Shortcuts のタブの中身(KeyboardShortcutsView)だけを許す。
		// プレーヤーの一覧は 2 つのビューアの中のまま(上の withList)。
		expect(named, '名前に shortcut を含む .svelte').toEqual(['src/components/KeyboardShortcutsView.svelte']);
	});
});

// ---------------------------------------------------------------------------
// AC-105-9 — 不変の守り(新しい規則の色はトークンだけ・アイコンを増やさない)
// ---------------------------------------------------------------------------

describe('AC-105-9(守り): 一覧・キー・区切りの色はトークンだけ・ビューアのアイコンは前の 12 個の中', () => {
	for (const v of VIEWERS) {
		test(`${v.label}: キー(kbd)の地は var(--color-…) のトークン 1 つで、src/styles に定義がある`, () => {
			const rules = kbdRules(rulesOf(v.path));
			expect(rules.length, 'kbd の規則があること').toBeGreaterThan(0);
			const decls = new Map<string, string>();
			for (const r of rules) for (const d of declarationsOf(r.body)) decls.set(d.prop, d.value);
			const background = decls.get('background-color') ?? decls.get('background') ?? '';
			const token = /^var\(\s*(--color-[\w-]+)\s*\)$/.exec(background)?.[1];
			expect(token, `kbd の地(得た値: ${background || 'なし'})`).toBeTruthy();
			expect(definedTokens().has(token!), `${token} が src/styles に定義されていること`).toBe(true);
		});

		test(`${v.label}: 一覧・キー・区切りの規則に色の字面(#hex・rgb()・rgba() など)とカスタムプロパティの定義が無い`, () => {
			const all = rulesOf(v.path);
			const rules = [...rulesWithAny(all, [...SHORTCUT_CLASSES, 'controls-separator']), ...kbdRules(all)];
			expect(rules.length, '一覧・キー・区切りの規則があること').toBeGreaterThan(0);
			const offenders = rules.flatMap((r) =>
				declarationsOf(r.body)
					.filter((d) => COLOR_HEX_RE.test(d.value) || COLOR_FUNCTION_RE.test(d.value) || d.prop.startsWith('--'))
					.map((d) => `${r.selector} { ${d.prop}: ${d.value} }`),
			);
			expect(offenders).toEqual([]);
			const defined = definedTokens();
			const undefinedNames = rules
				.flatMap((r) => [...r.body.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]!))
				.filter((name) => !defined.has(name));
			expect([...new Set(undefinedNames)], '定義の無いトークン').toEqual([]);
		});

		test(`${v.label}: <Icon name> で使う名前は、要件105 の前の 12 個の中(新しいアイコンを足さない)`, () => {
			const code = codeWithoutComments(readText(v.path));
			const names = [...code.matchAll(/<Icon\b[^>]*?\bname=(?:"([^"]+)"|\{([^}]*)\})/g)].flatMap((m) =>
				m[1] !== undefined ? [m[1]] : [...(m[2] ?? '').matchAll(/['"]([\w-]+)['"]/g)].map((q) => q[1]!),
			);
			expect(names.length, '<Icon name> の参照があること').toBeGreaterThan(0);
			const allowed = new Set<string>(VIEWER_ICON_NAMES);
			expect([...new Set(names.filter((n) => !allowed.has(n)))], '前に無かったアイコンの名前').toEqual([]);
		});
	}
});
