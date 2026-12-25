/**
 * 要件119 の受け入れテスト(docs/requirements/req-119.md 契約1〜7・AC-119-1〜7。component プロジェクト・JSDOM)
 * — タブとペインの境目を見やすくする(案2: タブの帯を一段濃くし、境目の線を濃くし、フォーカスの印を表のタブの上端に移し、
 * フォーカスしていないグループを薄くする)。モック= docs/mockups/pane-borders.html の「案2」。
 *
 * ## 判定の仕方(`<style>` のカスケードの手計算=TabStrip.issue969-colors.test.ts と同じ理由)
 * JSDOM の `getComputedStyle` は Svelte の `<style>` を解かないので、本物の MainArea(と中の TabStrip)を JSDOM に描き、
 * TabStrip.svelte と MainArea.svelte の `<style>` から規則を拾い、描いた DOM の要素ごとに勝者を自分で選ぶ:
 * `!important` > 詳細度(id / class+属性+擬似クラス / 要素名。`:not(X)` は X の分だけ数える。Svelte 5 の scoped の印
 * `.svelte-xyz` は、`:global(…)` でない部分が 1 つでもあれば class 1 つぶん足す)> 後に書かれた規則(TabStrip の規則が先・
 * MainArea の規則が後)。要素の `style` 属性はどの規則にも勝つ。`:global(X)` は X として当てる。`:hover` は class `__hover`
 * に置き換え、ポインタを載せた要素にだけ付ける。当たるかどうかは `element.matches(selector)`(JSDOM が解けないセレクタは当たらない
 * とみなす)。画面の判定では `@media print` の中の規則を外し、印刷の判定では入れる。
 * 線は border の各辺(`border`・`border-<辺>`・`border-<辺>-width|style|color`・`border-width|style|color` を辺ごとの
 * 値に展開して勝者を選ぶ)と、内側の影(`box-shadow: inset 0 <y> 0 <色>`)で読む。濃さは要素と祖先の `opacity`
 * (と `filter: opacity()`)の積。文字の色は要素から祖先へ辿って最初に `color` を決める規則(継承)。
 * 色はトークンの名前で比べる(`var(--color-tab-strip)` など。値への解決と明るい・暗いの比較は TabStrip.issue969-colors.test.ts
 * と src/styles/design-tokens-tab-strip.acceptance.test.ts が見る)。
 *
 * ## 縛るもの(AC ごと)
 * - AC-119-1 どの形(グループ 1 つ・上下・左右・上 1 つと下 2 つ)でも、各グループの `.tab-strip` の地の勝者が
 *   `var(--color-tab-strip)`(フォーカス中・そうでないグループとも)。表のタブ(`.tab.active`)の地は `var(--color-bg-surface)`。
 *   表でないタブが自分で塗るなら `var(--color-tab-strip)`(surface を塗らない)
 * - AC-119-2 `.tab-strip` の下端の線と `.tab` の右の線が 1px solid `var(--color-border-strong)`。上に別のグループがある帯は
 *   上端に 1px solid `var(--color-border-strong)`(帯か、帯を持つ `.group` の上端)、Main Area のいちばん上の帯は上端の線が無い。
 *   上下・左右・上 1 つと下 2 つ・左 1 つと右 2 つ(右の上下)・グループ 1 つ・最大化した下のグループで確かめる
 * - AC-119-3 `.group-divider` の見た目の線(背景の画像)が `var(--color-border-strong)` の 1px(`var(--color-border)` を使わない)。
 *   ポインタを載せた地は `var(--color-border-strong)`。掴む幅・カーソルは今のまま(上下の境目= 高さ 5px・margin -2px 0・
 *   row-resize / 左右の境目= 幅 5px・margin 0 -2px・col-resize)
 * - AC-119-4 グループが 2 つ以上のとき、フォーカス中のグループの表のタブの上端に 2px の `var(--color-accent)`、ほかのグループの
 *   表のタブの上端に 2px の `var(--color-text-muted)`。表でないタブの上端にアクセント色の線は無い。どの帯の box-shadow・下端の線にも
 *   `var(--color-accent)` が無い(帯の下端の inset の青い線をやめる)。フォーカスを移すと入れ替わる。グループが 1 つのときは
 *   表のタブの上端の線が無い
 * - AC-119-5 グループが 2 つ以上のとき、フォーカスしていないグループの本文の中身(content の snippet が描いた要素)の濃さが 0.62、
 *   フォーカス中は 1。グループの外に重ねる枠(`.kept-panel`)の種類ごとに: ターミナルの画面(terminal・tmux・claude-attach)は、
 *   フォーカスしていないグループにあっても 1。ブランチ(branches)と Web(web)の枠の中身(kept の snippet が描いた要素)は、
 *   フォーカスしていないグループにあるとき 0.62・フォーカス中は 1。フォーカスを移す・タブを別のグループへ移すと入れ替わる。
 *   グループが 1 つのときは 1。タブの帯は薄くしない(濃さ 1。タブの文字は色で薄くする=AC-119-6)。
 *   薄くした中身とその祖先に `pointer-events: none`・`user-select: none` が当たらない(押す・選ぶ・スクロールは今のまま)
 * - AC-119-6 フォーカスしていないグループのタブの文字(`.tab-title` の継承の色)が `var(--color-text-muted)`(表のタブも)。
 *   フォーカス中のグループとグループが 1 つのときは今のまま(表= `var(--color-text-primary)`・表でない= `var(--color-text-secondary)`)。
 *   閉じるボタン(`.tab-close`)と未保存の印(`.tab-dirty`)の色は今のまま `var(--color-text-secondary)`(契約7)
 * - AC-119-7(MainArea の側)印刷では、フォーカス中のグループの中身の濃さが 1(薄さが入らない)、フォーカスしていないグループ・
 *   境目は描かない(display: none)。サイドバーとの境目・Agents の窓などのソースは src/styles/design-tokens-tab-strip.acceptance.test.ts
 *
 * 赤の源(実装の前): 帯の地が `--color-bg-base`・線が `--color-border`・帯の上端の線が無い・フォーカスの印が帯の下端の inset の
 * アクセント色・表のタブの上端の線が無い・フォーカスしていないグループを薄くしない・タブの文字の色が変わらない。
 * 守り(今も緑の見込み): 表のタブの地・掴む幅とカーソル・ターミナル(terminal・tmux・claude-attach)の濃さ・グループ 1 つの
 * 濃さと文字の色・閉じるボタンと未保存の印の色・印刷で隠すもの。
 * 赤の源(周回2・reviewer 1 回目の R2): フォーカスしていないグループのブランチと Web の枠が薄くならない(濃さ 1)
 *
 * ## 判断の記録(test-writer 2026-12-20)
 * - 印の置き場(TabStrip の prop・`.group` の data 属性・MainArea の class など)は実装の自由。描いた DOM に規則を当てて判定する
 *   ので、どこに印を置いても通る。ただし線は border か内側の box-shadow で描く(`::before` などの擬似要素は読めない)
 * - 「上に別のグループが無い帯」は木の形で決める(モックの `.group:first-child > .strip` は上 1 つと下 2 つの形の下の左を外して
 *   しまう=モックの近似)。最大化の間は見えているグループが Main Area のいちばん上に接するので、上端の線を引かない(推奨の案)
 * - 帯の上端の線は、帯(`.tab-strip`)か、帯を持つ `.group` の上端のどちらに引いてもよい(どちらも帯の上端と同じ位置)
 * - 表のタブの上端の線は、内側の影(`inset 0 2px 0 <色>`=モックの形)か、`border-top: 2px solid <色>` のどちらでもよい
 * - 「本文の中身」= グループの中に描く表のタブの中身(文書の種類すべて=Markdown・HTML・コード・テキスト・画像・PDF・動画・
 *   音声・3D は同じ content の snippet で描く)と、グループの外に重ねる枠(`.kept-panel`=floatsAcrossGroups)のうち
 *   ターミナルでない種類の中身。契約5・起案時判断 (b) は「ターミナルは除く」で、選ばなかった案に「文書だけ」がある
 *   (reviewer 1 回目の R2 で改めた。2026-12-20)
 *   - terminal・tmux・claude-attach はターミナルの画面なので薄くしない((b) の「下のペインで動くエージェントの出力を見ながら
 *     作業できるように」。tmux・claude-attach も同じ TerminalView で描く)
 *   - branches(BranchesView=DOM の部品)は薄くする
 *   - web は枠の DOM(戻る・進む・URL の欄・Open Local File などのツールバーと知らせの行)を薄くする。ページの本体は
 *     `.web-surface` の場所に重ねる子の Web ビュー(HTML より上に描く別の窓)で、CSS の opacity が効かないので薄くならない
 *     (本テストでは縛れない。試用で見る)
 *   - 種類の印(`.kept-panel` の data 属性・class など)の付け方は実装の自由。テストは kept の snippet が描いた要素の濃さ
 *     (要素と祖先の opacity の積)で判定する
 * - 濃さ 0.62 は ±0.005 で比べる(0.62 を 2 段に分けて掛けても積が合えば通る)
 *
 * ## 2026-12-20 Issue #1091(由谷が案A を選んだ)で改めたもの(区分= 仕様の変更に合わせる変更。根拠= Issue #1091 の本文の
 * 「直すこと(由谷が選んだ案…)」・モック docs/mockups/pane-borders-1091.html の「案A」)
 * - 線の色(AC-119-2・3): 前は `var(--color-border-strong)`。今は `var(--color-pane-border)`(#1091 の 2: 暗いテーマだけ一段明るい
 *   #666b77。明るいテーマの値は今の --color-border-strong と同じ。値は design-tokens-tab-strip.acceptance.test.ts)。帯の上端・下端・
 *   タブの右・境目の線とポインタを載せた地。`var(--color-border-strong)` も `var(--color-border)` も使わない
 * - フォーカスの印(AC-119-4): 前はフォーカス中のグループの表のタブの上端が 2px の accent。今は 3px の accent(#1091 の 3)。
 *   ほかのグループは今のまま 2px の muted
 * - 薄くする(AC-119-5): 前はどのテーマでも 0.62。今はテーマごと(#1091 の 4): 明るいテーマ 0.62・暗いテーマ(手動・OS に合わせる)0.75。
 *   値は `<style>` の規則と theme.css のトークンを解いて求める(`var(--…)` は theme.css のその節の値に解く。`:root[data-theme]` の
 *   セレクタと `@media (prefers-color-scheme)` の中の規則も当てる)。グループの外に重ねる Web とブランチの枠も同じ
 * - タブの文字(AC-119-6): 前はフォーカスしていないグループのタブの文字が `var(--color-text-muted)`。今は `var(--color-text-secondary)`
 *   (#1091 の 5。表のタブを含む)
 * - 足したもの: #1091 の 3 のフォーカス中のグループの帯の青み(`var(--color-tab-strip-focus)` を帯の地の色の上に重ねる背景の画像)・
 *   #1091 の 6 の kept の snippet の 3 つ目の引数(そのタブのグループが薄くされているか。Web のタブはこれでページを薄くする)
 *
 * ## 判断の記録(test-writer 2026-12-20・Issue #1091)
 * - 帯の青みは `.tab-strip` の背景の画像(`background-image` か `background` の画像の部分。モックの `linear-gradient(tint, tint)` の形)
 *   で読む。帯の地の色は今のまま `var(--color-tab-strip)`(青みは地の上に重ねる。地の色を青みに置き換えると帯の色が消える)。
 *   `color-mix()` は AC-119-8(色の関数を使わない)で使えない。フォーカス中のグループの表でないタブは自分で地を塗らない(青みが見える)
 * - 濃さのテーマは 3 つで見る: 明るい(`data-theme="light"`)・暗い(`data-theme="dark"`)・OS に合わせる暗い(属性なし・OS が暗い)。
 *   規則の当て方は実装の自由(トークン `var(--opacity-pane-dimmed)` でも、テーマのセレクタでも通る)
 * - kept の snippet の 3 つ目の引数は「そのタブのグループが、グループが 2 つ以上のときのフォーカスしていないグループか」。種類を問わない
 *   (ターミナルにも渡してよい。ターミナルの部品は使わない)。Web のタブがこの値で子の Web ビューを薄くすることは
 *   WebTabView.issue1091-dim.test.ts・ページが渡すことは src/lib/web-tab/page-wiring.issue1091.acceptance.test.ts が見る
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/svelte';
import { createRawSnippet, type Component } from 'svelte';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));

import MainArea from './MainArea.svelte';
import { activeTab, emptyWorkspace, newTerminalTab, openDocument, type Tab, type Workspace } from '$lib/layout/tabs';
import { focusGroup, splitGroup } from '$lib/layout/group-tree';
import { tmuxContent, type TabContent } from '$lib/layout/tab-content';

const HOVER = '__hover';

// ---------------------------------------------------------------------------
// CSS の規則(入れ子の @media を辿る小さな読み手。Svelte の :global と scoped の詳細度を扱う)
// ---------------------------------------------------------------------------

interface Decl {
	prop: string;
	value: string;
	important: boolean;
}
interface CssRule {
	selector: string;
	decls: Decl[];
	media: string | null;
	specificity: [number, number, number];
	order: number;
	file: string;
}

const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');

function styleOf(file: string): string {
	const src = readFileSync(file, 'utf-8');
	// 行頭の <style>(頭の注釈にも「<style>」の字があるので、行頭のタグだけを部品の <style> とみなす)
	const m = src.match(/^<style[^>]*>([\s\S]*?)^<\/style>/m);
	expect(m, `${file} has a <style>`).not.toBeNull();
	return stripComments(m![1]);
}

/** 括弧の外で sep(1 文字の集合)で分ける。 */
function splitTop(value: string, sep: RegExp): string[] {
	const out: string[] = [];
	let depth = 0;
	let cur = '';
	for (const ch of value) {
		if (ch === '(') depth++;
		else if (ch === ')') depth--;
		if (depth === 0 && sep.test(ch)) {
			if (cur.trim()) out.push(cur.trim());
			cur = '';
			continue;
		}
		cur += ch;
	}
	if (cur.trim()) out.push(cur.trim());
	return out;
}

/** `:global(X)` を X に(入れ子の括弧も)。 */
function unwrapGlobal(sel: string): string {
	let out = '';
	let i = 0;
	while (i < sel.length) {
		if (sel.startsWith(':global(', i)) {
			let depth = 1;
			let j = i + ':global('.length;
			const start = j;
			while (j < sel.length && depth > 0) {
				if (sel[j] === '(') depth++;
				else if (sel[j] === ')') depth--;
				j++;
			}
			out += sel.slice(start, j - 1);
			i = j;
		} else {
			out += sel[i];
			i++;
		}
	}
	return out;
}

/** Svelte 5 の scoped の印: :global でない複合セレクタが 1 つでもあれば class 1 つぶん。 */
function scopedBump(raw: string): number {
	return splitTop(raw, /[\s>+~]/).some((part) => !part.startsWith(':global(')) ? 1 : 0;
}

/** 詳細度 (id, class+属性+擬似クラス, 要素名)。`:not(X)` は X の中身で数える。`:where()` は 0。 */
function specificityOf(selector: string): [number, number, number] {
	const s = selector
		.replace(/:where\([^)]*\)/g, '')
		.replace(/:(?:not|is|has)\(([^)]*)\)/g, ' $1')
		.replace(/::[a-z-]+/g, '');
	const ids = (s.match(/#[\w-]+/g) ?? []).length;
	const classes = (s.match(/\.[\w-]+/g) ?? []).length + (s.match(/\[[^\]]*\]/g) ?? []).length + (s.match(/:[a-z-]+/g) ?? []).length;
	const types = (s.match(/(^|[\s>+~(])[a-zA-Z][\w-]*/g) ?? []).length;
	return [ids, classes, types];
}

function parseDecls(body: string): Decl[] {
	const out: Decl[] = [];
	for (const part of splitTop(body, /;/)) {
		const at = part.indexOf(':');
		if (at < 0) continue;
		const prop = part.slice(0, at).trim().toLowerCase();
		let value = part.slice(at + 1).trim();
		if (!prop) continue;
		const important = /!important\s*$/i.test(value);
		value = value.replace(/!important\s*$/i, '').trim().replace(/\s+/g, ' ');
		out.push({ prop, value, important });
	}
	return out;
}

let ORDER = 0;

function parseCss(css: string, file: string): CssRule[] {
	const rules: CssRule[] = [];
	function walk(text: string, media: string | null) {
		let i = 0;
		while (i < text.length) {
			const open = text.indexOf('{', i);
			if (open < 0) break;
			const prelude = text.slice(i, open).trim();
			let depth = 1;
			let j = open + 1;
			while (j < text.length && depth > 0) {
				if (text[j] === '{') depth++;
				else if (text[j] === '}') depth--;
				j++;
			}
			const body = text.slice(open + 1, j - 1);
			if (prelude.startsWith('@media')) {
				walk(body, media ? `${media} and ${prelude}` : prelude);
			} else if (!prelude.startsWith('@')) {
				const decls = parseDecls(body);
				for (const raw of splitTop(prelude, /,/)) {
					const bump = scopedBump(raw);
					const selector = unwrapGlobal(raw).replace(/:hover/g, `.${HOVER}`);
					if (!selector) continue;
					const [a, b, c] = specificityOf(selector);
					rules.push({ selector, decls, media, specificity: [a, b + bump, c], order: ORDER++, file });
				}
			}
			i = j;
		}
	}
	walk(css, null);
	return rules;
}

const TABSTRIP_FILE = resolve(__dirname, 'TabStrip.svelte');
const MAINAREA_FILE = resolve(__dirname, 'MainArea.svelte');
const RULES: CssRule[] = [...parseCss(styleOf(TABSTRIP_FILE), 'TabStrip.svelte'), ...parseCss(styleOf(MAINAREA_FILE), 'MainArea.svelte')];

/**
 * theme.css(生成物。正本= themes/default.json)のトークンの値: 明るい=`:root`・暗い=`:root[data-theme="dark"]`・OS に合わせる暗い=
 * `@media (prefers-color-scheme: dark)` の `:root:not([data-theme="light"])`(どれも明るい値の上に重ねる)。Issue #1091 で足した。
 */
const THEME_TOKENS: Record<'light' | 'dark' | 'system-dark', Record<string, string>> = (() => {
	const rules = parseCss(stripComments(readFileSync(resolve(__dirname, '../../styles/theme.css'), 'utf-8')), 'theme.css');
	const varsOf = (pick: (r: CssRule) => boolean) => {
		const out: Record<string, string> = {};
		for (const r of rules.filter(pick)) for (const d of r.decls) if (d.prop.startsWith('--')) out[d.prop] = d.value;
		return out;
	};
	const sel = (s: string) => s.replace(/\s+/g, '').replace(/'/g, '"');
	const light = varsOf((r) => r.media === null && sel(r.selector) === ':root');
	const dark = varsOf((r) => r.media === null && sel(r.selector) === ':root[data-theme="dark"]');
	const systemDark = varsOf((r) => r.media !== null && /prefers-color-scheme:\s*dark/.test(r.media) && sel(r.selector) === ':root:not([data-theme="light"])');
	return { light, dark: { ...light, ...dark }, 'system-dark': { ...light, ...systemDark } };
})();

/** `var(--x)`・`var(--x, 既定)` を今のテーマの値に解く(入れ子も)。解けなければそのまま返す。 */
function resolveVars(value: string, depth = 0): string {
	if (depth > 10) return value;
	const m = /var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*(?:\([^()]*\))*[^()]*))?\)/.exec(value);
	if (!m) return value.trim();
	const v = THEME_VARS[m[1]] ?? m[2];
	if (v === undefined) return value.trim();
	return resolveVars(value.slice(0, m.index) + v + value.slice(m.index + m[0].length), depth + 1);
}

type Media = 'screen' | 'print';

// --- テーマ(Issue #1091 で足した: 濃さがテーマごとに違う) ------------------------------------------

type ThemeName = 'light' | 'dark' | 'system-dark';
interface ThemeCase {
	name: ThemeName;
	/** `<html data-theme>`(null=属性なし=OS に合わせる)。 */
	dataTheme: 'light' | 'dark' | null;
	/** OS の外観(`@media (prefers-color-scheme: …)`)。 */
	scheme: 'light' | 'dark';
	/** フォーカスしていないグループの本文の濃さ(Issue #1091 の 4)。 */
	dim: number;
}
const THEMES: ThemeCase[] = [
	{ name: 'light', dataTheme: 'light', scheme: 'light', dim: 0.62 },
	{ name: 'dark', dataTheme: 'dark', scheme: 'light', dim: 0.75 },
	{ name: 'system-dark', dataTheme: null, scheme: 'dark', dim: 0.75 },
];

/** 今のテーマ(既定=属性なし・OS が明るい=明るいテーマ)。 */
let SCHEME: 'light' | 'dark' = 'light';
let THEME_VARS: Record<string, string> = THEME_TOKENS.light;

function useTheme(t: ThemeCase | null): void {
	const html = document.documentElement;
	if (t === null || t.dataTheme === null) html.removeAttribute('data-theme');
	else html.setAttribute('data-theme', t.dataTheme);
	SCHEME = t?.scheme ?? 'light';
	THEME_VARS = THEME_TOKENS[t?.name === 'dark' ? 'dark' : t?.name === 'system-dark' ? 'system-dark' : 'light'];
}

function applies(rule: CssRule, media: Media): boolean {
	if (rule.media === null) return true;
	const print = /\bprint\b/.test(rule.media);
	const screenOnly = /\bscreen\b/.test(rule.media);
	if (media === 'print' ? screenOnly : print) return false;
	if (/prefers-color-scheme\s*:\s*dark/.test(rule.media) && SCHEME !== 'dark') return false;
	if (/prefers-color-scheme\s*:\s*light/.test(rule.media) && SCHEME !== 'light') return false;
	return true;
}

/** 宣言 1 つが求める値に何を与えるか(与えなければ undefined)。 */
type Expand = (prop: string, value: string) => string | undefined;

interface Hit {
	value: string;
	selector: string;
	important: boolean;
	specificity: [number, number, number];
	order: number;
	index: number;
}

function cascade(el: Element, expand: Expand, media: Media = 'screen'): { value: string; selector: string } | null {
	const hits: Hit[] = [];
	for (const rule of RULES) {
		if (!applies(rule, media)) continue;
		let ok = false;
		try {
			ok = el.matches(rule.selector);
		} catch {
			ok = false;
		}
		if (!ok) continue;
		rule.decls.forEach((d, index) => {
			const value = expand(d.prop, d.value);
			if (value !== undefined) hits.push({ value, selector: `${rule.file}: ${rule.selector}`, important: d.important, specificity: rule.specificity, order: rule.order, index });
		});
	}
	const inline = el.getAttribute('style');
	if (inline) {
		parseDecls(inline).forEach((d, index) => {
			const value = expand(d.prop, d.value);
			if (value !== undefined) hits.push({ value, selector: 'style attribute', important: d.important, specificity: [1000, 0, 0], order: Number.MAX_SAFE_INTEGER, index });
		});
	}
	if (hits.length === 0) return null;
	hits.sort((a, b) => {
		if (a.important !== b.important) return a.important ? 1 : -1;
		for (let k = 0; k < 3; k++) if (a.specificity[k] !== b.specificity[k]) return a.specificity[k] - b.specificity[k];
		if (a.order !== b.order) return a.order - b.order;
		return a.index - b.index;
	});
	const top = hits.at(-1)!;
	return { value: top.value, selector: top.selector };
}

const only =
	(...names: string[]): Expand =>
	(p, v) =>
		names.includes(p) ? v : undefined;

const norm = (v: string | null | undefined) => (v === null || v === undefined ? null : v.replace(/\s+/g, '').toLowerCase());

const isColorish = (t: string) =>
	/^(var\(|#|rgba?\(|hsla?\(|color-mix\(|transparent$|currentcolor$)/i.test(t) ||
	(/^[a-z]+$/i.test(t) && !/^(none|no-repeat|repeat|center|top|left|right|bottom|fixed|scroll|cover|contain|inherit|initial|unset)$/i.test(t));

/** 地の色(`background-color` と `background` の色の部分)。 */
const BG_COLOR: Expand = (p, v) => {
	if (p === 'background-color') return v;
	if (p !== 'background') return undefined;
	const colour = splitTop(v, /\s/).find((t) => !/gradient\(|url\(/i.test(t) && isColorish(t));
	return colour ?? 'transparent';
};

/** 背景の画像(`background-image` と `background` の画像の部分)。 */
const BG_IMAGE: Expand = (p, v) => {
	if (p === 'background-image') return v;
	if (p !== 'background') return undefined;
	return splitTop(v, /\s/).find((t) => /gradient\(|url\(/i.test(t)) ?? 'none';
};

/** 塗る地(塗らないなら null)。 */
function bgOf(el: Element, media: Media = 'screen'): string | null {
	const w = cascade(el, BG_COLOR, media);
	if (!w) return null;
	const v = w.value.toLowerCase();
	if (['none', 'transparent', 'initial', 'unset', 'inherit'].includes(v)) return null;
	return norm(w.value);
}

// --- 線(border の各辺) ---------------------------------------------------------------

type Side = 'top' | 'right' | 'bottom' | 'left';
type Part = 'width' | 'style' | 'color';
const SIDES: Side[] = ['top', 'right', 'bottom', 'left'];
const STYLES = new Set(['none', 'hidden', 'solid', 'dashed', 'dotted', 'double', 'groove', 'ridge', 'inset', 'outset']);

function parseBorder(v: string): Record<Part, string> {
	const out: Record<Part, string> = { width: 'medium', style: 'none', color: 'currentcolor' };
	for (const t of splitTop(v, /\s/)) {
		if (STYLES.has(t.toLowerCase())) out.style = t.toLowerCase();
		else if (/^-?[\d.]+(px|em|rem)?$/.test(t) || /^(thin|medium|thick)$/i.test(t)) out.width = t;
		else out.color = t;
	}
	return out;
}

/** 1〜4 個の値の辺ごとの値(上・右・下・左)。 */
function pick4(v: string, side: Side): string {
	const t = splitTop(v, /\s/);
	const i = SIDES.indexOf(side);
	if (t.length === 1) return t[0];
	if (t.length === 2) return t[i % 2];
	if (t.length === 3) return [t[0], t[1], t[2], t[1]][i];
	return t[i] ?? t[0];
}

const borderPart =
	(side: Side, part: Part): Expand =>
	(p, v) => {
		if (p === `border-${side}-${part}`) return v;
		if (p === `border-${part}`) return pick4(v, side);
		if (p === `border-${side}` || p === 'border') return parseBorder(v)[part];
		return undefined;
	};

function px(width: string): number {
	const w = width.trim().toLowerCase();
	if (w === 'thin') return 1;
	if (w === 'medium') return 3;
	if (w === 'thick') return 5;
	const n = parseFloat(w);
	return Number.isFinite(n) ? n : 0;
}

interface Line {
	px: number;
	style: string;
	color: string;
}

/** その辺に見える線(無ければ null)。 */
function lineOf(el: Element, side: Side, media: Media = 'screen'): Line | null {
	const style = (cascade(el, borderPart(side, 'style'), media)?.value ?? 'none').toLowerCase();
	const width = cascade(el, borderPart(side, 'width'), media)?.value ?? 'medium';
	const color = cascade(el, borderPart(side, 'color'), media)?.value ?? 'currentcolor';
	if (style === 'none' || style === 'hidden' || px(width) <= 0 || color.toLowerCase() === 'transparent') return null;
	return { px: px(width), style, color: norm(color)! };
}

/**
 * 境目の線の色。2026-12-20 Issue #1091(由谷が案A を選んだ)で改めた(仕様の変更に合わせる。根拠= Issue #1091 の 2): 前は
 * `var(--color-border-strong)`。今は `var(--color-pane-border)`(暗いテーマだけ一段明るい #666b77)。
 */
const STRONG = 'var(--color-pane-border)';
const isStrongHairline = (l: Line | null) => l !== null && l.px === 1 && l.style === 'solid' && l.color === norm(STRONG);

// --- 内側の影 ------------------------------------------------------------------------

interface Shadow {
	inset: boolean;
	lengths: number[];
	color: string | null;
}

function shadowsOf(el: Element, media: Media = 'screen'): { raw: string | null; list: Shadow[] } {
	const w = cascade(el, only('box-shadow'), media);
	if (!w || w.value.trim().toLowerCase() === 'none') return { raw: w?.value ?? null, list: [] };
	const list = splitTop(w.value, /,/).map((one) => {
		const tokens = splitTop(one, /\s/);
		const lengths = tokens.filter((t) => /^-?[\d.]+(px)?$/.test(t)).map((t) => parseFloat(t));
		const color = tokens.find((t) => t.toLowerCase() !== 'inset' && !/^-?[\d.]+(px)?$/.test(t)) ?? null;
		return { inset: tokens.some((t) => t.toLowerCase() === 'inset'), lengths, color: norm(color) };
	});
	return { raw: w.value, list };
}

/** 上端の線(内側の影 `inset 0 <y> 0 <色>` か border-top)。無ければ null。 */
function topLineOf(el: Element, media: Media = 'screen'): { px: number; color: string; via: string } | null {
	for (const s of shadowsOf(el, media).list) {
		const [x = 0, y = 0, blur = 0, spread = 0] = s.lengths;
		if (s.inset && x === 0 && y > 0 && blur === 0 && spread === 0 && s.color) return { px: y, color: s.color, via: 'box-shadow' };
	}
	const border = lineOf(el, 'top', media);
	if (border) return { px: border.px, color: border.color, via: 'border-top' };
	return null;
}

// --- 濃さ・文字の色・その他 ----------------------------------------------------------

function numberOf(v: string): number {
	const t = v.trim();
	return t.endsWith('%') ? parseFloat(t) / 100 : parseFloat(t);
}

/**
 * 要素と祖先の opacity(と filter: opacity())の積。`var(--…)` は今のテーマ(`useTheme`)の theme.css の値に解く
 * (Issue #1091 で足した。解けない値は数えない=濃さ 1 のまま)。
 */
function effectiveOpacity(el: Element, media: Media = 'screen'): number {
	let product = 1;
	for (let e: Element | null = el; e; e = e.parentElement) {
		const o = cascade(e, only('opacity'), media);
		const ov = o ? numberOf(resolveVars(o.value)) : NaN;
		if (Number.isFinite(ov)) product *= ov;
		const f = cascade(e, only('filter'), media);
		const m = f ? /opacity\(\s*([\d.]+%?)\s*\)/i.exec(resolveVars(f.value)) : null;
		if (m) product *= numberOf(m[1]);
	}
	return product;
}

/** 継承の色(要素から祖先へ、最初に color を決める規則の値)。 */
function inheritedColor(el: Element, media: Media = 'screen'): string | null {
	for (let e: Element | null = el; e; e = e.parentElement) {
		const w = cascade(e, only('color'), media);
		if (w && !['inherit', 'unset'].includes(w.value.toLowerCase())) return norm(w.value);
	}
	return null;
}

/** 要素と祖先のうち、その値の勝者を持つもの(たとえば pointer-events: none)。 */
function ancestorsWith(el: Element, prop: string, value: string, media: Media = 'screen'): string[] {
	const out: string[] = [];
	for (let e: Element | null = el; e; e = e.parentElement) {
		const w = cascade(e, only(prop), media);
		if (w && w.value.trim().toLowerCase() === value) out.push(`${e.tagName.toLowerCase()}.${[...e.classList].join('.')} ← ${w.selector}`);
	}
	return out;
}

/** 要素か祖先に display: none が当たるか。 */
function notDrawn(el: Element, media: Media): boolean {
	for (let e: Element | null = el; e; e = e.parentElement) {
		const w = cascade(e, only('display'), media);
		if (w && w.value.trim().toLowerCase() === 'none') return true;
	}
	return false;
}

// ---------------------------------------------------------------------------
// MainArea を描く
// ---------------------------------------------------------------------------

const clean = { isDirty: () => false };
const A = 'file:///Users/a/notes/a.md';
const A2 = 'file:///Users/a/notes/a2.md';
const B = 'file:///Users/a/notes/b.md';
const B2 = 'file:///Users/a/notes/b2.md';
const C = 'file:///Users/a/notes/c.md';
const C2 = 'file:///Users/a/notes/c2.md';
const D = 'file:///Users/a/notes/d.md';

const content = createRawSnippet<[Tab, boolean]>((tab) => ({
	render: () => `<div class="probe-content" data-testid="content-${tab().id}"><p>body of ${tab().id}</p></div>`,
}));

/**
 * kept の snippet が受け取った引数(タブの id → 2 つ目と 3 つ目の引数の getter)。getter は今の値を返す(描き直さずに追える)。
 * 3 つ目の引数= そのタブのグループが薄くされているか(Issue #1091 の 6 で足した。渡されなければ undefined)。
 */
const keptArgs = new Map<string, { isFront: () => boolean; dimmed: (() => unknown) | undefined }>();

const kept = createRawSnippet<[Tab, boolean, boolean]>((tab, isFront, dimmed) => ({
	render: () => `<div class="probe-kept" data-testid="kept-${tab().id}"></div>`,
	setup: () => {
		keptArgs.set(tab().id, { isFront, dimmed: typeof dimmed === 'function' ? dimmed : undefined });
	},
}));

function mount(ws: Workspace, extra: Record<string, unknown> = {}) {
	return render(MainArea as unknown as Component<Record<string, unknown>>, {
		props: { ws, isDirty: () => false, onActivate: vi.fn(), onClose: vi.fn(), onMenu: vi.fn(), content, kept, ...extra },
	});
}

/** そのグループに表のタブ(2 つ目)と表でないタブ(1 つ目)を置く(フォーカス中のグループに開く)。 */
function two(ws: Workspace, first: string, second: string): Workspace {
	const a = openDocument(ws, first, 'replace', clean).workspace;
	return openDocument(a, second, 'new-tab', clean).workspace;
}

/** グループ 1 つ。 */
function single(): { ws: Workspace; g: string } {
	const ws = two(emptyWorkspace(), A, A2);
	return { ws, g: ws.focused };
}

/** 上下(下がフォーカス)。木: column [top, bottom]。 */
function columns(): { ws: Workspace; top: string; bottom: string } {
	const ws0 = two(emptyWorkspace(), A, A2);
	const top = ws0.focused;
	const s = splitGroup(ws0, top, 'down');
	return { ws: two(s.workspace, B, B2), top, bottom: s.groupId };
}

/** 左右(右がフォーカス)。木: row [left, right]。 */
function rows(): { ws: Workspace; left: string; right: string } {
	const ws0 = two(emptyWorkspace(), A, A2);
	const left = ws0.focused;
	const s = splitGroup(ws0, left, 'right');
	return { ws: two(s.workspace, B, B2), left, right: s.groupId };
}

/** 上 1 つと下 2 つ(下の右がフォーカス)。木: column [top, row [bottomLeft, bottomRight]]。 */
function topAndTwoBelow(): { ws: Workspace; top: string; bottomLeft: string; bottomRight: string } {
	const { ws: ws0, top, bottom } = columns();
	const s = splitGroup(ws0, bottom, 'right');
	return { ws: two(s.workspace, C, C2), top, bottomLeft: bottom, bottomRight: s.groupId };
}

/** 左 1 つと右 2 つ(右の下がフォーカス)。木: row [left, column [rightTop, rightBottom]]。 */
function leftAndTwoRight(): { ws: Workspace; left: string; rightTop: string; rightBottom: string } {
	const { ws: ws0, left, right } = rows();
	const s = splitGroup(ws0, right, 'down');
	return { ws: two(s.workspace, C, C2), left, rightTop: right, rightBottom: s.groupId };
}

const groupEl = (id: string) => screen.getByTestId(`group-${id}`);
const stripOf = (id: string) => {
	const strip = groupEl(id).querySelector('.tab-strip');
	expect(strip, `group ${id} has a .tab-strip`).not.toBeNull();
	return strip!;
};
const activeTabEl = (id: string) => {
	const t = stripOf(id).querySelector('.tab.active');
	expect(t, `group ${id} has a selected tab`).not.toBeNull();
	return t!;
};
const inactiveTabEls = (id: string) => [...stripOf(id).querySelectorAll('.tab:not(.active)')];
const contentOf = (ws: Workspace, id: string) => screen.getByTestId(`content-${ws.groups[id].active}`);

/** 帯の上端の線(帯か、帯を持つ .group の上端)。 */
const stripTopLine = (id: string) => lineOf(stripOf(id), 'top') ?? lineOf(groupEl(id), 'top');

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
	keptArgs.clear();
	useTheme(null);
});

// ---------------------------------------------------------------------------

describe('前提: TabStrip.svelte と MainArea.svelte から規則が読め、DOM が描ける', () => {
	it('規則が読める(.tab-strip・.tab.active・.group-divider)', () => {
		expect(RULES.some((r) => r.selector === '.tab-strip')).toBe(true);
		expect(RULES.some((r) => r.selector.includes('.tab.active'))).toBe(true);
		expect(RULES.some((r) => r.selector === '.group-divider')).toBe(true);
	});

	it('上 1 つと下 2 つの形が描ける(グループ 3 つ・境目 2 つ)', () => {
		const { ws, top, bottomLeft, bottomRight } = topAndTwoBelow();
		mount(ws);
		for (const id of [top, bottomLeft, bottomRight]) expect(groupEl(id)).toBeTruthy();
		expect(screen.getAllByTestId('group-divider')).toHaveLength(2);
		expect(ws.focused).toBe(bottomRight);
	});
});

// ---------------------------------------------------------------------------
// AC-119-1 — タブの帯の色
// ---------------------------------------------------------------------------

const LAYOUTS: [string, () => { ws: Workspace }][] = [
	['グループ 1 つ', single],
	['上下', columns],
	['左右', rows],
	['上 1 つと下 2 つ', topAndTwoBelow],
	['左 1 つと右 2 つ', leftAndTwoRight],
];

describe('AC-119-1(契約1): 帯の地は var(--color-tab-strip)・表のタブの地は var(--color-bg-surface)', () => {
	for (const [name, make] of LAYOUTS) {
		it(`${name}: 各グループの .tab-strip の地が var(--color-tab-strip)(フォーカス中もそうでないグループも)`, () => {
			const { ws } = make();
			mount(ws);
			for (const id of Object.keys(ws.groups)) {
				expect(bgOf(stripOf(id)), `group ${id}${id === ws.focused ? ' (focused)' : ''}: the strip`).toBe(norm('var(--color-tab-strip)'));
			}
		});

		it(`${name}: 表のタブの地は var(--color-bg-surface)・表でないタブは塗るなら var(--color-tab-strip)`, () => {
			const { ws } = make();
			mount(ws);
			for (const id of Object.keys(ws.groups)) {
				expect(bgOf(activeTabEl(id)), `group ${id}: the selected tab`).toBe(norm('var(--color-bg-surface)'));
				for (const tab of inactiveTabEls(id)) {
					const own = bgOf(tab);
					if (own !== null) expect(own, `group ${id}: an unselected tab paints the strip colour`).toBe(norm('var(--color-tab-strip)'));
				}
			}
		});
	}
});

// ---------------------------------------------------------------------------
// AC-119-2 — 帯の線
// ---------------------------------------------------------------------------

describe('AC-119-2(契約2・Issue #1091 の 2): 帯の下端の線・タブの右の線は 1px solid var(--color-pane-border)', () => {
	for (const [name, make] of LAYOUTS) {
		it(`${name}: 各グループの帯の下端の線`, () => {
			const { ws } = make();
			mount(ws);
			for (const id of Object.keys(ws.groups)) {
				const l = lineOf(stripOf(id), 'bottom');
				expect(isStrongHairline(l), `group ${id}: bottom line ${JSON.stringify(l)}`).toBe(true);
			}
		});

		it(`${name}: 各タブ(表・表でない)の右の線`, () => {
			const { ws } = make();
			mount(ws);
			for (const id of Object.keys(ws.groups)) {
				for (const tab of stripOf(id).querySelectorAll('.tab')) {
					const l = lineOf(tab, 'right');
					expect(isStrongHairline(l), `group ${id} ${tab.getAttribute('data-tab-id')}: right line ${JSON.stringify(l)}`).toBe(true);
				}
			}
		});
	}
});

describe('AC-119-2(契約2・Issue #1091 の 2): 上に別のグループがある帯だけ上端に 1px solid var(--color-pane-border)・いちばん上の帯は上端の線が無い', () => {
	const expectTop = (id: string, below: boolean) => {
		const l = stripTopLine(id);
		if (below) expect(isStrongHairline(l), `group ${id} has a group above: top line ${JSON.stringify(l)}`).toBe(true);
		else expect(l, `group ${id} touches the top of the Main Area: no top line`).toBeNull();
	};

	it('グループ 1 つ: 上端の線が無い', () => {
		const { ws, g } = single();
		mount(ws);
		expectTop(g, false);
	});

	it('上下: 上の帯は無し・下の帯は有り', () => {
		const { ws, top, bottom } = columns();
		mount(ws);
		expectTop(top, false);
		expectTop(bottom, true);
	});

	it('上下でフォーカスを上に移しても同じ(線はフォーカスでなく形で決まる)', () => {
		const { ws, top, bottom } = columns();
		mount(focusGroup(ws, top));
		expectTop(top, false);
		expectTop(bottom, true);
	});

	it('左右: どちらの帯も上端の線が無い', () => {
		const { ws, left, right } = rows();
		mount(ws);
		expectTop(left, false);
		expectTop(right, false);
	});

	it('上 1 つと下 2 つ: 上の帯は無し・下の左と下の右の帯は有り', () => {
		const { ws, top, bottomLeft, bottomRight } = topAndTwoBelow();
		mount(ws);
		expectTop(top, false);
		expectTop(bottomLeft, true);
		expectTop(bottomRight, true);
	});

	it('左 1 つと右 2 つ: 左と右の上の帯は無し・右の下の帯は有り', () => {
		const { ws, left, rightTop, rightBottom } = leftAndTwoRight();
		mount(ws);
		expectTop(left, false);
		expectTop(rightTop, false);
		expectTop(rightBottom, true);
	});

	it('最大化: 下のグループを最大化している間は、その帯が Main Area のいちばん上に接するので上端の線が無い', () => {
		const { ws, bottom } = columns();
		mount({ ...ws, maximized: bottom } as Workspace);
		expectTop(bottom, false);
	});
});

// ---------------------------------------------------------------------------
// AC-119-3 — 境目の線
// ---------------------------------------------------------------------------

describe('AC-119-3(契約3・Issue #1091 の 2): .group-divider の線は var(--color-pane-border) の 1px・掴む幅とカーソルは今のまま', () => {
	const dividerOf = (orientation: 'horizontal' | 'vertical') => {
		const d = screen.getAllByTestId('group-divider').find((el) => el.getAttribute('aria-orientation') === orientation);
		expect(d, `a ${orientation} divider`).toBeTruthy();
		return d!;
	};

	for (const [name, make, orientation] of [
		['上下の境目', columns, 'horizontal'],
		['左右の境目', rows, 'vertical'],
	] as const) {
		// 2026-12-20 Issue #1091(由谷が案A を選んだ)で改めた(仕様の変更に合わせる。根拠= Issue #1091 の 2): 前は線の色が
		// var(--color-border-strong)。今は var(--color-pane-border)(var(--color-border-strong) も var(--color-border) も使わない)。
		it(`${name}: 見た目の線(背景の画像)が var(--color-pane-border)・var(--color-border-strong) と var(--color-border) を使わない・線の太さは 1px`, () => {
			mount(make().ws);
			const d = dividerOf(orientation);
			const image = cascade(d, BG_IMAGE);
			expect(image, 'the divider draws its line as a background image').not.toBeNull();
			const v = norm(image!.value)!;
			expect(v, 'the line colour').toContain(norm(STRONG));
			expect(v.replaceAll(norm(STRONG)!, ''), 'no --color-border left in the line').not.toContain('var(--color-border)');
			expect(v, 'no --color-border-strong in the line').not.toContain('var(--color-border-strong)');
			const size = cascade(d, only('background-size'));
			expect(size?.value ?? '', 'the line is 1px thick').toMatch(/\b1px\b/);
		});

		it(`${name}: ポインタを載せた地は var(--color-pane-border)(Issue #1091 の 2 で改めた。前は var(--color-border-strong))`, () => {
			mount(make().ws);
			const d = dividerOf(orientation);
			d.classList.add(HOVER);
			expect(bgOf(d)).toBe(norm(STRONG));
		});
	}

	it('上下の境目: 高さ 5px・margin -2px 0・cursor row-resize(今のまま)', () => {
		mount(columns().ws);
		const d = dividerOf('horizontal');
		expect(norm(cascade(d, only('height'))?.value)).toBe('5px');
		expect(cascade(d, only('margin'))?.value.replace(/\s+/g, ' ').trim()).toBe('-2px 0');
		expect(cascade(d, only('cursor'))?.value).toBe('row-resize');
	});

	it('左右の境目: 幅 5px・margin 0 -2px・cursor col-resize(今のまま)', () => {
		mount(rows().ws);
		const d = dividerOf('vertical');
		expect(norm(cascade(d, only('width'))?.value)).toBe('5px');
		expect(cascade(d, only('margin'))?.value.replace(/\s+/g, ' ').trim()).toBe('0 -2px');
		expect(cascade(d, only('cursor'))?.value).toBe('col-resize');
	});
});

// ---------------------------------------------------------------------------
// AC-119-4 — フォーカスの印
// ---------------------------------------------------------------------------

// 2026-12-20 Issue #1091(由谷が案A を選んだ)で改めた(仕様の変更に合わせる。根拠= Issue #1091 の 3): 前はフォーカス中のグループの
// 表のタブの上端が 2px の accent。今は 3px の accent。ほかのグループは今のまま 2px の muted。
describe('AC-119-4(契約4・Issue #1091 の 3): 表のタブの上端の線(フォーカス中= 3px の var(--color-accent)・ほか= 2px の var(--color-text-muted))', () => {
	const ACCENT = norm('var(--color-accent)')!;
	const MUTED = norm('var(--color-text-muted)')!;

	const expectMarks = (ws: Workspace) => {
		for (const id of Object.keys(ws.groups)) {
			const line = topLineOf(activeTabEl(id));
			const want = id === ws.focused ? ACCENT : MUTED;
			expect(line, `group ${id}${id === ws.focused ? ' (focused)' : ''}: the selected tab has a top line`).not.toBeNull();
			const px = id === ws.focused ? 3 : 2;
			expect(line!.px, `group ${id}${id === ws.focused ? ' (focused)' : ''}: ${px}px`).toBe(px);
			expect(line!.color, `group ${id}: colour`).toBe(want);
			for (const tab of inactiveTabEls(id)) {
				expect(topLineOf(tab)?.color ?? null, `group ${id} ${tab.getAttribute('data-tab-id')}: an unselected tab has no accent top line`).not.toBe(ACCENT);
			}
		}
	};

	const expectNoStripUnderline = (ws: Workspace) => {
		for (const id of Object.keys(ws.groups)) {
			const { raw, list } = shadowsOf(stripOf(id));
			expect(norm(raw) ?? '', `group ${id}: the strip's box-shadow carries no accent (no bottom underline)`).not.toContain(ACCENT);
			expect(list.some((s) => s.inset && (s.lengths[1] ?? 0) < 0), `group ${id}: no inset line at the strip's bottom edge`).toBe(false);
			expect(lineOf(stripOf(id), 'bottom')?.color ?? null, `group ${id}: the strip's bottom line is not the accent`).not.toBe(ACCENT);
		}
	};

	for (const [name, make] of LAYOUTS.filter(([n]) => n !== 'グループ 1 つ')) {
		it(`${name}: フォーカス中のグループの表のタブ= accent・ほかのグループの表のタブ= muted`, () => {
			const { ws } = make();
			mount(ws);
			expectMarks(ws);
		});

		it(`${name}: 帯の下端の inset の青い線が無い(どの帯にも)`, () => {
			const { ws } = make();
			mount(ws);
			expectNoStripUnderline(ws);
		});
	}

	it('上下: フォーカスを上へ移すと、上の表のタブが accent・下が muted に入れ替わる', async () => {
		const { ws, top, bottom } = columns();
		const { rerender } = mount(ws);
		expect(topLineOf(activeTabEl(bottom))?.color).toBe(ACCENT);
		expect(topLineOf(activeTabEl(top))?.color).toBe(MUTED);
		const moved = focusGroup(ws, top);
		await rerender({ ws: moved });
		expectMarks(moved);
		expect(topLineOf(activeTabEl(top))?.color).toBe(ACCENT);
		expect(topLineOf(activeTabEl(bottom))?.color).toBe(MUTED);
		expectNoStripUnderline(moved);
	});

	it('グループ 1 つ: 表のタブの上端の線が無い・帯の下端の inset の青い線も無い', () => {
		const { ws, g } = single();
		mount(ws);
		expect(topLineOf(activeTabEl(g)), 'no top line on the selected tab').toBeNull();
		for (const tab of inactiveTabEls(g)) expect(topLineOf(tab)).toBeNull();
		expectNoStripUnderline(ws);
	});
});

// ---------------------------------------------------------------------------
// AC-119-5 — 薄くする
// ---------------------------------------------------------------------------

// 2026-12-20 Issue #1091(由谷が案A を選んだ)で改めた(仕様の変更に合わせる。根拠= Issue #1091 の 4): 前はどのテーマでも濃さ 0.62。
// 今はテーマごと(明るい 0.62・暗い・OS に合わせる暗い 0.75)。グループの中の本文。
for (const T of THEMES) {
	describe(`[${T.name}] AC-119-5(契約5): フォーカスしていないグループの本文の中身は濃さ ${T.dim}・ターミナルは 1`, () => {
		beforeEach(() => useTheme(T));
		for (const [name, make] of LAYOUTS.filter(([n]) => n !== 'グループ 1 つ')) {
			it(`${name}: フォーカスしていないグループの中身= ${T.dim}・フォーカス中= 1`, () => {
				const { ws } = make();
				mount(ws);
				for (const id of Object.keys(ws.groups)) {
					const o = effectiveOpacity(contentOf(ws, id));
					if (id === ws.focused) expect(o, `group ${id} (focused)`).toBeCloseTo(1, 3);
					else expect(o, `group ${id} (not focused)`).toBeCloseTo(T.dim, 2);
				}
			});

			it(`${name}: タブの帯は薄くしない(濃さ 1。タブの文字は色で薄くする)`, () => {
				const { ws } = make();
				mount(ws);
				for (const id of Object.keys(ws.groups)) expect(effectiveOpacity(stripOf(id)), `group ${id}: the strip`).toBeCloseTo(1, 3);
			});
		}

		it('グループ 1 つ: 中身の濃さは 1', () => {
			const { ws, g } = single();
			mount(ws);
			expect(effectiveOpacity(contentOf(ws, g))).toBeCloseTo(1, 3);
		});

		it(`上下: フォーカスを上へ移すと、上が 1・下が ${T.dim} に入れ替わる`, async () => {
			const { ws, top, bottom } = columns();
			const { rerender } = mount(ws);
			expect(effectiveOpacity(contentOf(ws, top))).toBeCloseTo(T.dim, 2);
			expect(effectiveOpacity(contentOf(ws, bottom))).toBeCloseTo(1, 3);
			const moved = focusGroup(ws, top);
			await rerender({ ws: moved });
			expect(effectiveOpacity(contentOf(moved, top))).toBeCloseTo(1, 3);
			expect(effectiveOpacity(contentOf(moved, bottom))).toBeCloseTo(T.dim, 2);
		});

		it(`ターミナル: フォーカスしていないグループ(上)の表のタブがターミナルでも、その中身の濃さは 1。同じ形の文書は ${T.dim}`, () => {
			// 上=ターミナル(表)・下=文書(フォーカス)
			const ws0 = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
			const top = ws0.focused;
			const term = newTerminalTab(ws0, '/Users/a/notes');
			const s = splitGroup(term.workspace, top, 'down');
			const ws = two(s.workspace, B, B2);
			expect(ws.groups[top].active).toBe(term.tabId);
			expect(ws.focused).toBe(s.groupId);
			mount(ws);
			const terminal = screen.getByTestId(`kept-${term.tabId}`);
			expect(effectiveOpacity(terminal), 'the terminal in the group not focused').toBeCloseTo(1, 3);
			// 下(フォーカス中)の文書は 1
			expect(effectiveOpacity(contentOf(ws, s.groupId))).toBeCloseTo(1, 3);
		});

		it(`ターミナル: フォーカスしていないグループの、表でない文書のタブを表にすれば、その中身は ${T.dim}(同じグループのターミナルの枠は 1 のまま)`, async () => {
			const ws0 = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
			const top = ws0.focused;
			const docTab = activeTab(ws0).id;
			const term = newTerminalTab(ws0, '/Users/a/notes');
			const s = splitGroup(term.workspace, top, 'down');
			const ws = two(s.workspace, B, B2);
			const { rerender } = mount(ws);
			const showDoc = { ...ws, groups: { ...ws.groups, [top]: { ...ws.groups[top], active: docTab } } } as Workspace;
			await rerender({ ws: showDoc });
			expect(effectiveOpacity(screen.getByTestId(`content-${docTab}`))).toBeCloseTo(T.dim, 2);
			expect(effectiveOpacity(screen.getByTestId(`kept-${term.tabId}`))).toBeCloseTo(1, 3);
		});

		it('薄くした中身とその祖先に pointer-events: none・user-select: none が当たらない(押す・選ぶ・スクロールは今のまま)', () => {
			const { ws, top } = columns();
			mount(ws);
			const el = contentOf(ws, top);
			expect(effectiveOpacity(el)).toBeCloseTo(T.dim, 2);
			expect(ancestorsWith(el, 'pointer-events', 'none')).toEqual([]);
			expect(ancestorsWith(el, 'user-select', 'none')).toEqual([]);
		});
	});
}

// AC-119-5 のグループの外に重ねる枠(.kept-panel)の種類ごとの濃さ(reviewer 1 回目の R2 の抜けを埋める。2026-12-20)

// 要件130 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-130.md 契約2 の 1・2): Keyboard Shortcuts のタブも Branches・Web と同じく薄くする。
type FloatKind = 'terminal' | 'tmux' | 'claude-attach' | 'branches' | 'shortcuts' | 'web';
const FLOAT_CONTENT: Record<FloatKind, TabContent> = {
	terminal: { kind: 'terminal', folder: '/Users/a/notes' },
	tmux: tmuxContent('main'),
	'claude-attach': { kind: 'claude-attach', sessionId: 'sess-1', name: 'agent' },
	branches: { kind: 'branches' },
	shortcuts: { kind: 'shortcuts' },
	web: { kind: 'web', url: 'https://example.com/' },
};
/** ターミナルの画面(薄くしない)と、薄くする種類。 */
const TERMINAL_KINDS: FloatKind[] = ['terminal', 'tmux', 'claude-attach'];
const DIMMED_FLOAT_KINDS: FloatKind[] = ['branches', 'shortcuts', 'web'];

/**
 * 1 つ目のグループ(上か左)に文書とその種類のタブ(表)・2 つ目のグループ(下か右)に文書 2 つ(フォーカス)。
 * その種類のタブはグループの外に重ねる枠(`.kept-panel`)に描かれる。
 */
function floatInFirst(kind: FloatKind, direction: 'down' | 'right' = 'down') {
	const ws0 = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
	const first = ws0.focused;
	const docTab = activeTab(ws0).id;
	const t = newTerminalTab(ws0);
	const ws1 = { ...t.workspace, tabs: { ...t.workspace.tabs, [t.tabId]: { id: t.tabId, content: FLOAT_CONTENT[kind] } } } as Workspace;
	const s = splitGroup(ws1, first, direction);
	const ws = two(s.workspace, B, B2);
	return { ws, first, second: s.groupId, tabId: t.tabId, docTab };
}

/** グループ 1 つに文書とその種類のタブ(表)。 */
function floatSingle(kind: FloatKind) {
	const ws0 = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
	const t = newTerminalTab(ws0);
	const ws = { ...t.workspace, tabs: { ...t.workspace.tabs, [t.tabId]: { id: t.tabId, content: FLOAT_CONTENT[kind] } } } as Workspace;
	return { ws, g: ws.focused, tabId: t.tabId };
}

const keptOf = (tabId: string) => screen.getByTestId(`kept-${tabId}`);
const keptPanelOf = (tabId: string) => {
	const panel = keptOf(tabId).closest('.kept-panel');
	expect(panel, `tab ${tabId} is drawn in a .kept-panel (outside the groups)`).not.toBeNull();
	return panel!;
};

// 2026-12-20 Issue #1091(由谷が案A を選んだ)で改めた(仕様の変更に合わせる。根拠= Issue #1091 の 4): 前はどのテーマでも濃さ 0.62。
// 今はテーマごと(明るい 0.62・暗い・OS に合わせる暗い 0.75)。グループの外に重ねる枠(Web はツールバーなど枠の DOM)。
for (const T of THEMES) {
	describe(`[${T.name}] AC-119-5(契約5・(b)): グループの外に重ねる枠の濃さ — ターミナルの画面は 1・ブランチと Web はフォーカスしていないグループで ${T.dim}`, () => {
		beforeEach(() => useTheme(T));
		it('前提: 6 つの種類のタブは、どれもグループの外の .kept-panel に描かれ、そのグループの表になっている', () => {
			for (const kind of [...TERMINAL_KINDS, ...DIMMED_FLOAT_KINDS]) {
				const { ws, first, second, tabId } = floatInFirst(kind);
				expect(ws.groups[first].active, `${kind}: the tab is selected in the first group`).toBe(tabId);
				expect(ws.focused, `${kind}: the second group is focused`).toBe(second);
				mount(ws);
				const panel = keptPanelOf(tabId);
				expect(panel.closest('.group'), `${kind}: the .kept-panel is not inside a .group`).toBeNull();
				expect(panel.hasAttribute('hidden'), `${kind}: the panel is shown`).toBe(false);
				cleanup();
			}
		});

		for (const direction of ['down', 'right'] as const) {
			const name = direction === 'down' ? '上下(上がフォーカスしていない)' : '左右(左がフォーカスしていない)';

			for (const kind of TERMINAL_KINDS) {
				it(`${name}: ${kind} のタブ(ターミナルの画面)は、フォーカスしていないグループにあっても濃さ 1`, () => {
					const { ws, tabId } = floatInFirst(kind, direction);
					mount(ws);
					expect(effectiveOpacity(keptOf(tabId)), `${kind} in the group not focused`).toBeCloseTo(1, 3);
				});
			}

			for (const kind of DIMMED_FLOAT_KINDS) {
				it(`${name}: ${kind} のタブの枠の中身は、フォーカスしていないグループにあるとき濃さ ${T.dim}`, () => {
					const { ws, second, tabId } = floatInFirst(kind, direction);
					mount(ws);
					expect(effectiveOpacity(keptOf(tabId)), `${kind} in the group not focused`).toBeCloseTo(T.dim, 2);
					// フォーカス中のグループの文書は 1・帯は薄くしない
					expect(effectiveOpacity(contentOf(ws, second))).toBeCloseTo(1, 3);
					expect(effectiveOpacity(stripOf(second))).toBeCloseTo(1, 3);
				});
			}
		}

		for (const kind of DIMMED_FLOAT_KINDS) {
			it(`上下: ${kind} のタブがフォーカス中のグループにあるとき濃さ 1`, () => {
				const { ws, first, tabId } = floatInFirst(kind);
				mount(focusGroup(ws, first));
				expect(effectiveOpacity(keptOf(tabId)), `${kind} in the focused group`).toBeCloseTo(1, 3);
			});

			it(`上下: フォーカスを ${kind} のタブのあるグループへ移すと ${T.dim} → 1、戻すと 1 → ${T.dim} に入れ替わる`, async () => {
				const { ws, first, second, tabId } = floatInFirst(kind);
				const { rerender } = mount(ws);
				expect(effectiveOpacity(keptOf(tabId)), 'before: not focused').toBeCloseTo(T.dim, 2);
				const toFirst = focusGroup(ws, first);
				await rerender({ ws: toFirst });
				expect(effectiveOpacity(keptOf(tabId)), 'focus moved to its group').toBeCloseTo(1, 3);
				expect(effectiveOpacity(contentOf(toFirst, second)), 'the other group is now dimmed').toBeCloseTo(T.dim, 2);
				await rerender({ ws: focusGroup(toFirst, second) });
				expect(effectiveOpacity(keptOf(tabId)), 'focus moved away again').toBeCloseTo(T.dim, 2);
			});

			it(`上下: ${kind} のタブをフォーカス中のグループへ移すと 1、フォーカスしていないグループへ戻すと ${T.dim}(枠は作り直さない)`, async () => {
				const { ws, first, second, tabId, docTab } = floatInFirst(kind);
				const { rerender } = mount(ws);
				const before = keptOf(tabId);
				expect(effectiveOpacity(before)).toBeCloseTo(T.dim, 2);
				const g1 = ws.groups[first];
				const g2 = ws.groups[second];
				const moved = {
					...ws,
					groups: {
						...ws.groups,
						[first]: { ...g1, tabs: g1.tabs.filter((id) => id !== tabId), active: docTab },
						[second]: { ...g2, tabs: [...g2.tabs, tabId], active: tabId },
					},
				} as Workspace;
				await rerender({ ws: moved });
				expect(keptOf(tabId), 'the same DOM (not re-created)').toBe(before);
				expect(effectiveOpacity(keptOf(tabId)), 'moved into the focused group').toBeCloseTo(1, 3);
				await rerender({ ws });
				expect(effectiveOpacity(keptOf(tabId)), 'moved back to the group not focused').toBeCloseTo(T.dim, 2);
			});

			it(`グループ 1 つ: ${kind} のタブの濃さは 1`, () => {
				const { ws, tabId } = floatSingle(kind);
				mount(ws);
				expect(effectiveOpacity(keptOf(tabId))).toBeCloseTo(1, 3);
			});

			it(`上下: 薄くした ${kind} の枠とその祖先に pointer-events: none・user-select: none が当たらない`, () => {
				const { ws, tabId } = floatInFirst(kind);
				mount(ws);
				const el = keptOf(tabId);
				expect(effectiveOpacity(el)).toBeCloseTo(T.dim, 2);
				expect(ancestorsWith(el, 'pointer-events', 'none')).toEqual([]);
				expect(ancestorsWith(el, 'user-select', 'none')).toEqual([]);
			});

			it(`印刷: フォーカス中のグループの ${kind} のタブは薄くしない(濃さ 1)`, () => {
				const { ws, first, tabId } = floatInFirst(kind);
				mount(focusGroup(ws, first));
				expect(effectiveOpacity(keptOf(tabId), 'print')).toBeCloseTo(1, 3);
				expect(notDrawn(keptOf(tabId), 'print')).toBe(false);
			});
		}

		for (const kind of TERMINAL_KINDS) {
			it(`上下: ${kind} のタブはフォーカスを移しても戻しても濃さ 1 のまま`, async () => {
				const { ws, first, second, tabId } = floatInFirst(kind);
				const { rerender } = mount(ws);
				expect(effectiveOpacity(keptOf(tabId))).toBeCloseTo(1, 3);
				const toFirst = focusGroup(ws, first);
				await rerender({ ws: toFirst });
				expect(effectiveOpacity(keptOf(tabId))).toBeCloseTo(1, 3);
				await rerender({ ws: focusGroup(toFirst, second) });
				expect(effectiveOpacity(keptOf(tabId))).toBeCloseTo(1, 3);
			});
		}

		it(`上下: 同じフォーカスしていないグループで、ブランチのタブは ${T.dim}・ターミナルのタブは 1(種類で分ける)`, async () => {
			// 上= 文書・ターミナル・ブランチ(表)、下= 文書(フォーカス)
			const ws0 = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
			const top = ws0.focused;
			const term = newTerminalTab(ws0, '/Users/a/notes');
			const br = newTerminalTab(term.workspace);
			const ws1 = { ...br.workspace, tabs: { ...br.workspace.tabs, [br.tabId]: { id: br.tabId, content: FLOAT_CONTENT.branches } } } as Workspace;
			const s = splitGroup(ws1, top, 'down');
			const ws = two(s.workspace, B, B2);
			expect(ws.groups[top].active).toBe(br.tabId);
			const { rerender } = mount(ws);
			expect(effectiveOpacity(keptOf(br.tabId)), 'branches').toBeCloseTo(T.dim, 2);
			const showTerm = { ...ws, groups: { ...ws.groups, [top]: { ...ws.groups[top], active: term.tabId } } } as Workspace;
			await rerender({ ws: showTerm });
			expect(effectiveOpacity(keptOf(term.tabId)), 'terminal').toBeCloseTo(1, 3);
		});
	});
}

// ---------------------------------------------------------------------------
// AC-119-6 — タブの文字の色
// ---------------------------------------------------------------------------

// 2026-12-20 Issue #1091(由谷が案A を選んだ)で改めた(仕様の変更に合わせる。根拠= Issue #1091 の 5): 前はフォーカスしていないグループの
// タブの文字(表のタブを含む)が var(--color-text-muted)。今は var(--color-text-secondary)(暗いテーマで読めるように)。
describe('AC-119-6(契約5・Issue #1091 の 5): フォーカスしていないグループのタブの文字は var(--color-text-secondary)', () => {
	const MUTED = norm('var(--color-text-muted)');
	const PRIMARY = norm('var(--color-text-primary)');
	const SECONDARY = norm('var(--color-text-secondary)');
	const titleOf = (tab: Element) => {
		const t = tab.querySelector('.tab-title');
		expect(t, 'the tab has a .tab-title').not.toBeNull();
		return t!;
	};

	for (const [name, make] of LAYOUTS.filter(([n]) => n !== 'グループ 1 つ')) {
		it(`${name}: フォーカスしていないグループの表のタブ・表でないタブの文字= secondary(muted でも primary でもない)`, () => {
			const { ws } = make();
			mount(ws);
			for (const id of Object.keys(ws.groups).filter((g) => g !== ws.focused)) {
				expect(inheritedColor(titleOf(activeTabEl(id))), `group ${id}: the selected tab's text`).toBe(SECONDARY);
				for (const tab of inactiveTabEls(id)) expect(inheritedColor(titleOf(tab)), `group ${id}: an unselected tab's text`).toBe(SECONDARY);
				expect(inheritedColor(titleOf(activeTabEl(id))), `group ${id}: not muted`).not.toBe(MUTED);
			}
		});

		it(`${name}: フォーカス中のグループの文字は今のまま(表= primary・表でない= secondary)`, () => {
			const { ws } = make();
			mount(ws);
			expect(inheritedColor(titleOf(activeTabEl(ws.focused)))).toBe(PRIMARY);
			for (const tab of inactiveTabEls(ws.focused)) expect(inheritedColor(titleOf(tab))).toBe(SECONDARY);
		});
	}

	it('グループ 1 つ: 文字は今のまま(表= primary・表でない= secondary)', () => {
		const { ws, g } = single();
		mount(ws);
		expect(inheritedColor(titleOf(activeTabEl(g)))).toBe(PRIMARY);
		for (const tab of inactiveTabEls(g)) expect(inheritedColor(titleOf(tab))).toBe(SECONDARY);
	});

	it('上下: フォーカスを上へ移すと、上の表のタブの文字が primary・下の表のタブの文字が secondary に入れ替わる', async () => {
		const { ws, top, bottom } = columns();
		const { rerender } = mount(ws);
		expect(inheritedColor(titleOf(activeTabEl(top)))).toBe(SECONDARY);
		expect(inheritedColor(titleOf(activeTabEl(bottom)))).toBe(PRIMARY);
		await rerender({ ws: focusGroup(ws, top) });
		expect(inheritedColor(titleOf(activeTabEl(top)))).toBe(PRIMARY);
		expect(inheritedColor(titleOf(activeTabEl(bottom)))).toBe(SECONDARY);
	});

	it('契約7: フォーカスしていないグループでも、閉じるボタンと未保存の印の色は今のまま var(--color-text-secondary)', () => {
		const { ws, top } = columns();
		// 上の 1 つ目のタブ(表でない A)を未保存に
		mount(ws, { isDirty: (uri: string) => uri === A });
		const dirtyTab = [...stripOf(top).querySelectorAll('.tab')].find((t) => t.querySelector('.tab-dirty'));
		expect(dirtyTab, 'a dirty tab in the group not focused').toBeTruthy();
		expect(inheritedColor(dirtyTab!.querySelector('.tab-dirty')!)).toBe(SECONDARY);
		for (const close of stripOf(top).querySelectorAll('.tab-close')) expect(inheritedColor(close)).toBe(SECONDARY);
	});
});

// ---------------------------------------------------------------------------
// Issue #1091 の 3 — フォーカス中のグループのタブの帯の青み(2026-12-20 足した)
// ---------------------------------------------------------------------------

const TINT = norm('var(--color-tab-strip-focus)')!;
/** 帯の背景の画像(勝者。無ければ null)。 */
const stripImageOf = (el: Element) => {
	const w = cascade(el, BG_IMAGE);
	return w && w.value.trim().toLowerCase() !== 'none' ? norm(w.value) : null;
};
const hasTint = (el: Element) => (stripImageOf(el) ?? '').includes(TINT);

describe('Issue #1091 の 3: グループが 2 つ以上のとき、フォーカス中のグループのタブの帯に青み(var(--color-tab-strip-focus))を重ねる', () => {
	for (const [name, make] of LAYOUTS.filter(([n]) => n !== 'グループ 1 つ')) {
		it(`${name}: フォーカス中のグループの帯だけ、背景の画像に var(--color-tab-strip-focus)・地の色は var(--color-tab-strip) のまま`, () => {
			const { ws } = make();
			mount(ws);
			for (const id of Object.keys(ws.groups)) {
				const strip = stripOf(id);
				expect(bgOf(strip), `group ${id}: the strip's ground stays the strip colour (the tint lies over it)`).toBe(norm('var(--color-tab-strip)'));
				if (id === ws.focused) expect(hasTint(strip), `group ${id} (focused): the strip carries the tint (${stripImageOf(strip)})`).toBe(true);
				else expect(hasTint(strip), `group ${id} (not focused): no tint (${stripImageOf(strip)})`).toBe(false);
			}
		});

		it(`${name}: フォーカス中のグループの表でないタブは自分で地を塗らない(帯の青みが見える)`, () => {
			const { ws } = make();
			mount(ws);
			for (const tab of inactiveTabEls(ws.focused)) {
				expect(bgOf(tab), `${tab.getAttribute('data-tab-id')}: an unselected tab of the focused group paints no ground of its own`).toBeNull();
			}
		});
	}

	it('上下: フォーカスを上へ移すと、青みが上の帯に移る(下の帯から消える)', async () => {
		const { ws, top, bottom } = columns();
		const { rerender } = mount(ws);
		expect(hasTint(stripOf(bottom))).toBe(true);
		expect(hasTint(stripOf(top))).toBe(false);
		await rerender({ ws: focusGroup(ws, top) });
		expect(hasTint(stripOf(top))).toBe(true);
		expect(hasTint(stripOf(bottom))).toBe(false);
	});

	it('グループ 1 つ: 帯に青みが無い(今までどおり印を出さない)', () => {
		const { ws, g } = single();
		mount(ws);
		expect(hasTint(stripOf(g)), `the only strip: ${stripImageOf(stripOf(g))}`).toBe(false);
		expect(bgOf(stripOf(g))).toBe(norm('var(--color-tab-strip)'));
	});

	it('表のタブの地は青みを重ねても var(--color-bg-surface)(本文とつながる)', () => {
		const { ws } = columns();
		mount(ws);
		expect(bgOf(activeTabEl(ws.focused))).toBe(norm('var(--color-bg-surface)'));
		expect(hasTint(activeTabEl(ws.focused)), 'the selected tab itself does not carry the tint').toBe(false);
	});
});

// ---------------------------------------------------------------------------
// Issue #1091 の 6 — kept の snippet の 3 つ目の引数(そのタブのグループが薄くされているか。2026-12-20 足した)
// ---------------------------------------------------------------------------

describe('Issue #1091 の 6: kept の snippet は 3 つ目の引数で、そのタブのグループが薄くされているか(グループが 2 つ以上・フォーカスしていない)を渡す', () => {
	const dimmedArg = (tabId: string) => {
		const args = keptArgs.get(tabId);
		expect(args, `the kept snippet ran for ${tabId}`).toBeTruthy();
		expect(typeof args!.dimmed, `${tabId}: the kept snippet gets a third argument`).toBe('function');
		return args!.dimmed!();
	};

	for (const direction of ['down', 'right'] as const) {
		it(`${direction === 'down' ? '上下' : '左右'}: フォーカスしていないグループの Web のタブ= true`, () => {
			const { ws, tabId } = floatInFirst('web', direction);
			mount(ws);
			expect(dimmedArg(tabId)).toBe(true);
		});
	}

	it('上下: フォーカス中のグループの Web のタブ= false', () => {
		const { ws, first, tabId } = floatInFirst('web');
		mount(focusGroup(ws, first));
		expect(dimmedArg(tabId)).toBe(false);
	});

	it('上下: フォーカスを Web のタブのあるグループへ移すと true → false、戻すと true(描き直さずに値が変わる)', async () => {
		const { ws, first, second, tabId } = floatInFirst('web');
		const { rerender } = mount(ws);
		expect(dimmedArg(tabId)).toBe(true);
		const toFirst = focusGroup(ws, first);
		await rerender({ ws: toFirst });
		expect(dimmedArg(tabId)).toBe(false);
		await rerender({ ws: focusGroup(toFirst, second) });
		expect(dimmedArg(tabId)).toBe(true);
	});

	it('グループ 1 つ: Web のタブ= false(今までどおり薄くしない)', () => {
		const { ws, tabId } = floatSingle('web');
		mount(ws);
		expect(dimmedArg(tabId)).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// AC-119-7(MainArea の側) — 印刷
// ---------------------------------------------------------------------------

describe('AC-119-7(契約7): 印刷ではフォーカス中のグループだけを薄くせずに印刷し、境目とほかのグループは描かない', () => {
	for (const [name, make] of LAYOUTS) {
		it(`${name}: 印刷の規則で、フォーカス中のグループの中身の濃さは 1・ほかのグループと境目は display: none`, () => {
			const { ws } = make();
			mount(ws);
			expect(effectiveOpacity(contentOf(ws, ws.focused), 'print'), 'the printed group is not dimmed').toBeCloseTo(1, 3);
			expect(notDrawn(contentOf(ws, ws.focused), 'print'), 'the focused group is printed').toBe(false);
			for (const id of Object.keys(ws.groups).filter((g) => g !== ws.focused)) {
				expect(notDrawn(groupEl(id), 'print'), `group ${id} is not printed`).toBe(true);
			}
			for (const d of screen.queryAllByTestId('group-divider')) expect(notDrawn(d, 'print'), 'a divider is not printed').toBe(true);
		});
	}
});
