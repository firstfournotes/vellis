/**
 * 要件107 の受け入れテスト AC-107-8(#1008)— `+page.svelte` の帯の配線(ソース走査・unit プロジェクト)。純関数は
 * `ssh-title.root-host.req107.acceptance.test.ts`、Rust 側は `src-tauri/tests/acceptance_req107_root_host.rs`。
 *
 * ## 配線に求める契約(test-writer が決めた 2026-12-13)
 * - 帯は `<TitleBar title={windowTitleWithSsh(windowTitleFor(<R>), windowSshHost(<R>, <フォーカスのタブのホスト>))}>`。
 *   <R> は今の `rootPicker.open && !rootPicker.returnable ? null : windowState.root || null`(名前と同じ root から
 *   ホストを取る=戻る先の無い Dashboard では付けない)。2 つの <R> は同じ式(空白を除いて同じ文字)
 * - `windowSshHost` は `$lib/layout/ssh-title` から import する
 * - 帯の 2 番目の引数は、別の `$derived` / `function` に分けて書いてもよい(その中まで見る)
 * - 今の配線のテスト(title-bar.page-wiring.acceptance.test.ts・ssh-title.page-wiring.req107.acceptance.test.ts)は変えない:
 *   `title=` は `windowTitleWithSsh(windowTitleFor(` で始まり `windowState.root` を含む・フォーカスのホストは表のタブが
 *   kind `terminal` のときだけで、Dashboard(rootPicker.open)の間は null
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const PAGE_PATH = resolve(__dirname, '../../routes/+page.svelte');

/** コメント(`//`・`/* … *\/`・`<!-- … -->`)を落とす。URL の `://` は残す。 */
function withoutComments(src: string): string {
	return src
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/(^|[^:'"`])\/\/[^\n]*/gm, '$1');
}

const page = () => withoutComments(readFileSync(PAGE_PATH, 'utf-8'));

/** `<Name …>` の開始タグを全部(`<NameX` は除く)。属性の `{…}` の中の `>` でタグを切らないよう波括弧の深さを数える。 */
function openingTags(src: string, name: string): string[] {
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

/** 開始タグの `name={…}` の値(無ければ null)。 */
function attrValue(tag: string, name: string): string | null {
	const m = tag.match(new RegExp(`(?:^|\\s)${name}=\\{`));
	if (!m || m.index === undefined) return null;
	const start = m.index + m[0].length;
	let depth = 1;
	for (let i = start; i < tag.length; i++) {
		if (tag[i] === '{') depth++;
		else if (tag[i] === '}') {
			depth--;
			if (depth === 0) return tag.slice(start, i);
		}
	}
	return null;
}

/** `open` の位置のかっこに対応する閉じの位置。 */
function matchingClose(src: string, open: number): number {
	let depth = 0;
	for (let i = open; i < src.length; i++) {
		const c = src[i];
		if (c === '(' || c === '{' || c === '[') depth++;
		else if (c === ')' || c === '}' || c === ']') {
			depth--;
			if (depth === 0) return i;
		}
	}
	return src.length;
}

/** トップレベルの `,` で分けた引数。 */
function splitArgs(args: string): string[] {
	const out: string[] = [];
	let depth = 0;
	let current = '';
	for (const c of args) {
		if (c === '(' || c === '{' || c === '[') depth++;
		else if (c === ')' || c === '}' || c === ']') depth--;
		if (c === ',' && depth === 0) {
			out.push(current.trim());
			current = '';
		} else current += c;
	}
	if (current.trim()) out.push(current.trim());
	return out;
}

/** `name(` の最初の呼び出しの引数(かっこの内側)。無ければ null。 */
function firstCallArgs(src: string, name: string): string | null {
	const m = new RegExp(`(^|[^\\w$.])${name}\\(`).exec(src);
	if (!m) return null;
	const open = m.index + m[0].length - 1;
	return src.slice(open + 1, matchingClose(src, open));
}

/** ページの `const NAME = $derived(…)` / `$derived.by(…)` と `function NAME(…) {…}` の本文(名前 → 本文)。 */
function pageDeclarations(src: string): Map<string, string> {
	const out = new Map<string, string>();
	for (const m of src.matchAll(/(?:const|let)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*\$derived(?:\.by)?(?:<[^>]*>)?\(/g)) {
		const open = (m.index ?? 0) + m[0].length - 1;
		out.set(m[1], src.slice(open, matchingClose(src, open) + 1));
	}
	for (const m of src.matchAll(/function\s+([A-Za-z_$][\w$]*)\s*\(/g)) {
		const start = m.index ?? 0;
		const params = start + m[0].length - 1;
		const brace = src.indexOf('{', matchingClose(src, params));
		if (brace < 0) continue;
		out.set(m[1], src.slice(start, matchingClose(src, brace) + 1));
	}
	return out;
}

/** `text` と、その中で使っているページの宣言(深さ 3)をつないだもの。 */
function withDependencies(text: string, decls: Map<string, string>, depth = 3): string {
	const seen = new Set<string>();
	let frontier = text;
	let all = text;
	for (let d = 0; d < depth; d++) {
		let next = '';
		for (const [name, body] of decls) {
			if (seen.has(name)) continue;
			if (new RegExp(`(^|[^\\w$.])${name.replace(/\$/g, '\\$')}\\b`).test(frontier)) {
				seen.add(name);
				next += `\n${body}`;
			}
		}
		if (!next) break;
		all += next;
		frontier = next;
	}
	return all;
}

const squash = (s: string) => s.replace(/\s+/g, '');

/** 帯の `title=` の `windowTitleWithSsh(<名前>, <ホスト>)` の 2 つの引数。 */
function bandArgs(): { name: string; host: string } {
	const tags = openingTags(page(), 'TitleBar');
	expect(tags).toHaveLength(1);
	const title = attrValue(tags[0], 'title');
	expect(title, '<TitleBar title={…}>').not.toBeNull();
	const args = firstCallArgs(title!, 'windowTitleWithSsh');
	expect(args, 'title={windowTitleWithSsh(…)}').not.toBeNull();
	const parts = splitArgs(args!);
	expect(parts, 'windowTitleWithSsh(<the name>, <the host>)').toHaveLength(2);
	return { name: parts[0], host: parts[1] };
}

describe('AC-107-8: 帯は ssh の root のホストを付ける(windowSshHost(<root>, <フォーカスのタブのホスト>))', () => {
	test('ssh-title から windowSshHost を import する', () => {
		const imports = [...page().matchAll(/import\s*\{([^}]*)\}\s*from\s*'\$lib\/layout\/ssh-title'/g)].map((m) => m[1]).join(',');
		expect(imports, "+page.svelte imports windowSshHost from '$lib/layout/ssh-title'").toMatch(/\bwindowSshHost\b/);
	});

	test('帯のホストは windowSshHost(…) の答え(フォーカスのタブのホストだけを渡さない)', () => {
		const { host } = bandArgs();
		const src = withDependencies(host, pageDeclarations(page()));
		expect(src, `the band's host is windowSshHost(<root>, <the focused host>): ${host}`).toMatch(/(^|[^\w$.])windowSshHost\(/);
	});

	test('windowSshHost の root は、帯の名前(windowTitleFor)と同じ root の式(戻る先の無い Dashboard では null)', () => {
		const { name, host } = bandArgs();
		const nameRoot = firstCallArgs(name, 'windowTitleFor');
		expect(nameRoot, `the band's name is windowTitleFor(<root>): ${name}`).not.toBeNull();
		const src = withDependencies(host, pageDeclarations(page()));
		const hostArgs = firstCallArgs(src, 'windowSshHost');
		expect(hostArgs, `windowSshHost(…) is called: ${src}`).not.toBeNull();
		const parts = splitArgs(hostArgs!);
		expect(parts, 'windowSshHost(<root>, <the focused host>)').toHaveLength(2);
		expect(squash(parts[0]), 'the root given to windowSshHost is the same expression as the one given to windowTitleFor').toBe(
			squash(nameRoot!)
		);
		expect(parts[0], 'that root is the window’s root (windowState.root)').toMatch(/\bwindowState\.root\b/);
		expect(parts[0], 'and null in the Dashboard without a root to go back to (rootPicker.returnable)').toMatch(/\brootPicker\.returnable\b/);
	});

	test('windowSshHost の 2 番目の引数はフォーカスのタブのホスト(Dashboard の間は null・ターミナルのタブだけ)', () => {
		const { host } = bandArgs();
		const decls = pageDeclarations(page());
		const src = withDependencies(host, decls);
		const parts = splitArgs(firstCallArgs(src, 'windowSshHost') ?? '');
		expect(parts).toHaveLength(2);
		const focused = withDependencies(parts[1], decls);
		expect(focused, 'the focused host is null while the Dashboard is up').toMatch(
			/rootPicker\.open\s*(?:\?\s*null|\|\|)|!\s*rootPicker\.open\s*&&|if\s*\(\s*rootPicker\.open\s*\)\s*return\s+null/
		);
		expect(focused, "the focused host is the front tab's when its kind is 'terminal'").toMatch(
			/\.kind\s*[!=]==?\s*['"]terminal['"]|['"]terminal['"]\s*[!=]==?\s*[\w$?.]*\.kind\b|frontTabIsTerminal/
		);
	});
});
