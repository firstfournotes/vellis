/**
 * 要件92 #889(2026-12-06 由谷確定 (an)〜(aq))のテストが共有する **ソース走査の道具**。
 *
 * `+page.svelte` はマウントできない(Tauri・窓・メニューを全部持つ)ので、パネルの見出しの右端の操作(`Sidebar` の
 * `actions` snippet)に置いたボタンは、ページのソースを読んで判定する。読み方を 1 か所に置き、Explorer / FindInFolder /
 * ページの各テストが同じ切り出しを使う(切り出しの揺れで赤緑が割れないように)。
 *
 * - `pageSource()`             = `src/routes/+page.svelte`(コメントを落としたもの)
 * - `actionsSnippet(src)`      = `<Sidebar … actions={NAME}>` の NAME から `{#snippet NAME(param)} … {/snippet}` の中身と引数名
 * - `actionsBranch(src, id)`   = その snippet の中で `param === '<id>'` から次の `param === '…'` までの文(パネル 1 つ分の枝)。
 *                                 枝は `{#if}` / `{:else if}` の列でも、別々の `{#if}` でもよい(他の id の枝と入れ子にしないこと)
 * - `buttonsIn(text)`          = `<button …>…</button>` を順に(開始タグは属性の `{…}` の中の `>` で切らない)
 * - `attrOf(tag, name)`        = 属性の値。`name="…"` は中の文字列、`name={…}` は波括弧の中の式(どちらも無ければ null)
 * - `styleOf(path)` / `ruleBodiesFor(css, selector)` / `declarationsOf(body)` = `<style>` の規則を選択子で引く
 *
 * テスト専用。アプリのコードからは参照しない。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { PanelId } from '$lib/layout/panel-registry';

export const PAGE_PATH = resolve(__dirname, '../../routes/+page.svelte');
export const SIDEBAR_PATH = resolve(__dirname, '../../components/layout/Sidebar.svelte');
export const EXPLORER_PATH = resolve(__dirname, '../../components/Explorer.svelte');
export const FIND_IN_FOLDER_PATH = resolve(__dirname, '../../components/FindInFolder.svelte');
export const MARK_LIST_PATH = resolve(__dirname, '../../components/MarkList.svelte');

/**
 * CJK を含まない=英語の判定(要件#51 の走査と同じ考え方)。
 * 範囲は Unicode のエスケープで書く(文字そのものを書くと、このファイル自身が AC-51-1 の走査(`*.testkit.ts` は除かれない)に
 * 引っかかる)。U+3000–30FF(CJK 記号・かな)・U+3400–9FFF(拡張 A と統合漢字)・U+F900–FAFF(互換漢字)・U+FF00–FFEF(全角形)。
 */
export const CJK = /[\u3000-\u30FF\u3400-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/;

/** コメント(`/* … *\/`・`<!-- … -->`・行頭か空白・`;{(,` の後の `//`)を落とす。URL の `://` は残す。 */
export function withoutComments(src: string): string {
	return src
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/(^|[\s;{(,])\/\/[^\n]*/gm, '$1');
}

export function pageSource(): string {
	return withoutComments(readFileSync(PAGE_PATH, 'utf-8'));
}

/** markup だけ(`<script>` と `<style>` と HTML コメントを落とす)。 */
export function markupOf(src: string): string {
	return src
		.replace(/<script[^>]*>[\s\S]*?<\/script>/g, '')
		.replace(/<style[^>]*>[\s\S]*?<\/style>/g, '')
		.replace(/<!--[\s\S]*?-->/g, '');
}

/**
 * `<Name …>` の開始タグを全部(`<NameX` は除く)。属性の `{…}` の中の `>` でタグを切らないよう波括弧の深さを数える。
 */
export function openingTags(src: string, name: string): string[] {
	const out: string[] = [];
	const re = new RegExp(`<${name}(?=[\\s/>])`, 'g');
	for (const m of src.matchAll(re)) {
		const start = m.index ?? 0;
		let depth = 0;
		for (let i = start; i < src.length; i++) {
			const c = src[i];
			if (c === '{') depth++;
			else if (c === '}') depth = Math.max(0, depth - 1);
			else if (c === '>' && depth === 0) {
				out.push(src.slice(start, i + 1));
				break;
			}
		}
	}
	return out;
}

/**
 * 属性の値。`name="…"` / `name='…'` は中の文字列、`name={…}` は波括弧の中の式(入れ子の `{}` を数える)。
 * 値の無い属性(`disabled`)は空文字。無ければ null。
 */
export function attrOf(tag: string, name: string): string | null {
	const re = new RegExp(`(?:^|\\s)${name}(?=[\\s=/>])`, 'g');
	const m = re.exec(tag);
	if (!m) return null;
	let i = m.index + m[0].length;
	while (i < tag.length && /\s/.test(tag[i]!)) i++;
	if (tag[i] !== '=') return '';
	i++;
	while (i < tag.length && /\s/.test(tag[i]!)) i++;
	const c = tag[i];
	if (c === '"' || c === "'") {
		const end = tag.indexOf(c, i + 1);
		return end < 0 ? null : tag.slice(i + 1, end);
	}
	if (c === '{') {
		let depth = 0;
		for (let j = i; j < tag.length; j++) {
			if (tag[j] === '{') depth++;
			else if (tag[j] === '}') {
				depth--;
				if (depth === 0) return tag.slice(i + 1, j);
			}
		}
		return null;
	}
	const end = tag.slice(i).search(/[\s/>]/);
	return end < 0 ? tag.slice(i) : tag.slice(i, i + end);
}

export type ScannedButton = {
	/** 開始タグ(`<button …>`)。 */
	tag: string;
	/** 開始タグと `</button>` の間。 */
	inner: string;
	/** `inner` からタグを落として詰めた文字(文言)。 */
	text: string;
	attr: (name: string) => string | null;
};

/** `text` の中の `<button …>…</button>` を順に(button は入れ子にならない前提)。 */
export function buttonsIn(text: string): ScannedButton[] {
	const out: ScannedButton[] = [];
	let from = 0;
	for (const tag of openingTags(text, 'button')) {
		const start = text.indexOf(tag, from);
		const close = text.indexOf('</button>', start + tag.length);
		from = close < 0 ? start + tag.length : close + '</button>'.length;
		const inner = close < 0 ? '' : text.slice(start + tag.length, close);
		out.push({
			tag,
			inner,
			text: inner
				.replace(/<[^>]*>/g, ' ')
				.replace(/\{[^}]*\}/g, ' ')
				.replace(/\s+/g, ' ')
				.trim(),
			attr: (name) => attrOf(tag, name)
		});
	}
	return out;
}

export type ActionsSnippet = { name: string; param: string; body: string };

/**
 * `<Sidebar …>` が `actions={NAME}` で渡す snippet(左右で同じ名前であること)の本体と引数名。
 * `{#snippet NAME(param: PanelId)}` … `{/snippet}`。
 */
export function actionsSnippet(src: string): ActionsSnippet {
	const sidebars = openingTags(src, 'Sidebar');
	if (sidebars.length === 0) throw new Error('+page.svelte has no <Sidebar …> tag');
	const names = new Set(sidebars.map((t) => (attrOf(t, 'actions') ?? '').trim()));
	if (names.size !== 1 || [...names][0] === '') {
		throw new Error(`every <Sidebar …> must pass the same actions={NAME}; saw ${JSON.stringify([...names])}`);
	}
	const name = [...names][0]!;
	const open = new RegExp(`\\{#snippet\\s+${name}\\s*\\(\\s*(\\w+)[^)]*\\)\\s*\\}`).exec(src);
	if (!open) throw new Error(`+page.svelte has no {#snippet ${name}(…)}`);
	const start = open.index + open[0].length;
	const end = src.indexOf('{/snippet}', start);
	if (end < 0) throw new Error(`{#snippet ${name}} is not closed`);
	return { name, param: open[1]!, body: src.slice(start, end) };
}

/**
 * snippet の中の、パネル `id` の枝: `param === '<id>'` の直後から、次の `param === '…'` の `{:else if` / `{#if` の手前まで。
 * 枝が無ければ空文字。
 */
export function actionsBranch(src: string, id: PanelId): string {
	const { param, body } = actionsSnippet(src);
	const test = new RegExp(`\\b${param}\\s*===\\s*['"]${id}['"]`);
	const m = test.exec(body);
	if (!m) return '';
	const from = body.indexOf('}', m.index + m[0].length) + 1;
	const anyTest = new RegExp(`\\{(?:#if|:else\\s+if)\\s+[^}]*\\b${param}\\s*===\\s*['"]`, 'g');
	anyTest.lastIndex = from;
	const next = anyTest.exec(body);
	return body.slice(from, next ? next.index : body.length);
}

/** ファイルの `<style>` の中身(複数あれば連結)。 */
export function styleOf(path: string): string {
	const src = readFileSync(path, 'utf-8');
	return [...src.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)]
		.map((m) => m[1]!)
		.join('\n')
		.replace(/\/\*[\s\S]*?\*\//g, ' ');
}

/**
 * CSS を `selector { body }` の並びとして素朴に読み(`@media` などの入れ子は中の規則も拾う)、選択子リスト(`,` 区切り)の
 * どれかがちょうど `selector` である規則の body を返す。
 */
export function ruleBodiesFor(css: string, selector: string): string[] {
	const bodies: string[] = [];
	const rule = /([^{}]+)\{([^{}]*)\}/g;
	let m: RegExpExecArray | null;
	while ((m = rule.exec(css)) !== null) {
		const selectors = m[1]!.split(',').map((x) => x.replace(/\s+/g, ' ').trim());
		if (selectors.includes(selector)) bodies.push(m[2]!);
	}
	return bodies;
}

export type Declaration = { prop: string; value: string };

export function declarationsOf(body: string): Declaration[] {
	const out: Declaration[] = [];
	const re = /([-\w]+)\s*:\s*([^;]+)(?=;|$)/g;
	for (let m = re.exec(body); m !== null; m = re.exec(body)) out.push({ prop: m[1]!, value: m[2]!.trim() });
	return out;
}

/** 罫線を引く宣言(`border` / `border-left` / `border-right` / `border-inline*`)で、値が `none` / `0` でないもの。 */
export function visibleBorderDeclarations(bodies: string[]): Declaration[] {
	return bodies
		.flatMap((b) => declarationsOf(b))
		.filter((d) => /^border(-left|-right|-inline(-start|-end)?)?$/.test(d.prop))
		.filter((d) => !/^(none|0|0px)$/.test(d.value.trim()));
}
