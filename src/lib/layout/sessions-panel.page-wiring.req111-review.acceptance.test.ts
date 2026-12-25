/**
 * 要件111(Sessions のパネル)ステージ1 仕上げの見直し(コミット a6c6fa41 への /code-review の指摘)の受け入れテスト —
 * `+page.svelte` の配線(ソース走査。unit プロジェクト。docs/requirements/req-111.md 契約10・11・(m)・要件107 契約3)。
 * 部品の側は src/components/SessionsPanel.req111-review.wiring.test.ts、Rust の側は src-tauri/tests/acceptance_req111c.rs。
 *
 * - P2(リモートの tmux のタブが前面のとき、窓のタイトルに `— ssh: <ホスト>` が付く): `frontTabIsTerminal` は `kind === 'tmux'` を
 *   すべて数えるが、`content.host` のあるタブ(ssh の root の窓の、`exec ssh -t <host> tmux attach` を動かすタブ)は、タブの見出し
 *   (`tabLabels`。#1025)が意図して外している。仕様: 窓のタイトル(帯のホスト)と focusChanged に数えるのは、kind `terminal` と、
 *   host の無い kind `tmux`(この Mac のセッションのタブ)だけ
 * - P6(tmux が無いとき同じ文が 2 回): createSession の catch が `tmux is not installed.`(TMUX_NOT_INSTALLED_MESSAGE)を
 *   showNotice に出すと、パネル自身の tmux 無しの知らせ(tmux-notice の 2 行)と重なる。仕様: その文のときは showNotice を出さず、
 *   Sessions のパネルの `refreshSessions()` だけ(パネルが tmux 無しを読んで自分の 2 行を出す)。ほかの断りは今のまま 1 行
 *
 * ## implementer への指示(字面で縛るもの・縛らないもの)
 * - P2: `const frontTabIsTerminal = $derived(…)` は残す(sessions-panel.page-wiring.req111 と ssh-title.page-wiring.req107 が見る)。
 *   その式(か、式が呼ぶページの関数・$derived、`$lib/…` から import した関数)で、tmux のタブの host が無いことを確かめる。
 *   書き方の例: `content.kind === 'terminal' || (content.kind === 'tmux' && content.host === undefined)`(`tabLabels` と同じ形)。
 *   `.host === undefined`・`.host == null`・`!….host` などのどれでもよい
 * - P6: createSession の `catch` の中で、文を `TMUX_NOT_INSTALLED_MESSAGE`($lib/tmux-panel から import)と `===` か `!==` で
 *   比べる `if (…) { … } else { … }`(または `if (…) { …; return; }` の後に続ける)で分ける。等しい側は `sessionsPanel?.refreshSessions()`
 *   を呼び、`showNotice(`・`showAgentsNotice(` を呼ばない。違う側は今のまま 1 行(showAgentsNotice か sessionsPanel?.showNotice)。
 *   パネルを出す(`revealPanel('sessions')`)のはどちらの側でもよい(Open in Terminal はパネルが隠れていても来るので、出す方を推奨)
 *
 * ## 赤の源
 * - P2: `frontTabIsTerminal` が host を見ない
 * - P6: catch が文を比べずに showAgentsNotice を呼ぶ
 *
 * ## 判断の記録(test-writer 2026-12-19)
 * - P2 は frontTabIsTerminal の式だけでなく、帯のホスト(`<TitleBar title={windowTitleWithSsh(…, <ホスト>)}>`)と focusChanged に渡す
 *   セッションの番号の判定でも、依存をたどって host の除外が見えることを確かめる(どちらかを別の式に書き換えても漏れない)
 * - P6 で tmux が無い文のときにパネルを出すか: 契約10 は「パネルに `tmux is not installed.` と入れ方を出す」。Open in Terminal(ツリーの
 *   右クリック)ではパネルが隠れていることがあるので、出す方を推奨にした(テストでは縛らない)
 */
import { describe, expect, test } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SRC = resolve(__dirname, '../..');
const read = (rel: string) => (existsSync(resolve(SRC, rel)) ? readFileSync(resolve(SRC, rel), 'utf-8') : '');

/** コメント(`//`・`/* … *\/`・`<!-- … -->`)を落とす。URL の `://` は残す。 */
function withoutComments(src: string): string {
	return src
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/(^|[^:'"`])\/\/[^\n]*/gm, '$1');
}

const page = () => withoutComments(read('routes/+page.svelte'));

/** `open` の位置のかっこ(`(` / `{` / `[`)に対応する閉じの位置。 */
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

/** `$effect(` の本体を全部。 */
function effects(src: string): Array<{ start: number; end: number; text: string }> {
	const out: Array<{ start: number; end: number; text: string }> = [];
	for (const m of src.matchAll(/\$effect\(/g)) {
		const open = (m.index ?? 0) + '$effect'.length;
		const end = matchingClose(src, open);
		out.push({ start: m.index ?? 0, end, text: src.slice(open, end + 1) });
	}
	return out;
}

/** `function name(…) {…}`(`async` も)の宣言を全部。 */
function functions(src: string): Array<{ name: string; start: number; end: number; text: string }> {
	const out: Array<{ name: string; start: number; end: number; text: string }> = [];
	for (const m of src.matchAll(/function\s+([A-Za-z_$][\w$]*)\s*\(/g)) {
		const start = m.index ?? 0;
		const params = start + m[0].length - 1;
		const brace = src.indexOf('{', matchingClose(src, params));
		if (brace < 0) continue;
		const end = matchingClose(src, brace);
		out.push({ name: m[1] as string, start, end, text: src.slice(start, end + 1) });
	}
	return out;
}

/** ページの `$derived` の中身・`function` の宣言と、`$lib/…` から import した関数・定数の本文(名前 → 本文)。 */
function declarations(src: string): Map<string, string> {
	const out = new Map<string, string>();
	for (const m of src.matchAll(/(?:const|let)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*\$derived(?:\.by)?(?:<[^>]*>)?\(/g)) {
		const open = (m.index ?? 0) + m[0].length - 1;
		out.set(m[1] as string, src.slice(open, matchingClose(src, open) + 1));
	}
	for (const f of functions(src)) out.set(f.name, f.text);
	// import { a, b as c } from '$lib/x' → その module の `export function a(`・`export const a =` の本文。
	for (const m of src.matchAll(/import\s*\{([^}]*)\}\s*from\s*'\$lib\/([^']+)'/g)) {
		const rel = m[2] as string;
		const file = ['.ts', '.svelte.ts', '/index.ts'].map((ext) => `lib/${rel}${ext}`).find((p) => existsSync(resolve(SRC, p)));
		if (!file) continue;
		const mod = withoutComments(read(file));
		for (const part of (m[1] as string).split(',')) {
			const [orig, local] = part
				.trim()
				.replace(/^type\s+/, '')
				.split(/\s+as\s+/)
				.map((s) => s.trim());
			if (!orig) continue;
			const name = local ?? orig;
			const fn = functions(mod).find((f) => f.name === orig);
			if (fn) {
				out.set(name, fn.text);
				continue;
			}
			const c = new RegExp(`export\\s+const\\s+${orig}\\b[^=]*=`).exec(mod);
			if (c) {
				const at = c.index + c[0].length;
				const semi = mod.indexOf(';', at);
				out.set(name, mod.slice(at, semi < 0 ? undefined : semi));
			}
		}
	}
	return out;
}

/** `text` と、その中で使っている宣言(たどれるところまで・深さ 3)をつないだもの。 */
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

/** `<Name …>` の開始タグを全部。属性の `{…}` の中の `>` でタグを切らない。 */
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

/** tmux のタブ(kind `tmux`)を数えている。 */
const CHECKS_TMUX_KIND = /\.kind\s*[!=]==?\s*['"]tmux['"]|['"]tmux['"]\s*[!=]==?\s*[\w$?.]*\.kind\b/;
/** host が無いことを確かめている(`.host === undefined`・`.host == null`・`!x.host`・`typeof x.host === 'undefined'`・`!('host' in x)`)。 */
const HOST_ABSENT =
	/\.host\s*===?\s*(?:undefined|null)\b|\b(?:undefined|null)\s*===?\s*[\w$?.]*\.host\b|!\s*[\w$?.]*\.host\b(?!\s*[!=]==?)|typeof\s+[\w$?.]*\.host\s*===?\s*['"]undefined['"]|!\s*\(\s*['"]host['"]\s+in\b/;

// ---------------------------------------------------------------------------
// P2
// ---------------------------------------------------------------------------

describe('P2 契約11 (m)・要件107 契約3: 窓のタイトルの ssh の判定に数えるのは kind terminal と、host の無い kind tmux(この Mac のセッションのタブ)だけ', () => {
	test('frontTabIsTerminal の式は、tmux のタブの host が無いことを確かめる(ssh の root の窓のリモートの tmux のタブは数えない)', () => {
		const src = page();
		const m = /const\s+frontTabIsTerminal\s*=\s*\$derived(?:\.by)?\(/.exec(src);
		expect(m, '+page.svelte keeps const frontTabIsTerminal = $derived(…)').not.toBeNull();
		const open = (m!.index ?? 0) + m![0].length - 1;
		const expr = src.slice(open, matchingClose(src, open) + 1);
		const text = withDependencies(expr, declarations(src));
		expect(text, 'a session tab (kind tmux) still counts').toMatch(CHECKS_TMUX_KIND);
		expect(text, "a tmux tab with a host (`exec ssh -t <host> tmux attach`, #1025) does not count: check that `host` is absent").toMatch(HOST_ABSENT);
	});

	test('帯のホスト(<TitleBar title={windowTitleWithSsh(…, <ホスト>)}>)の判定も、たどると host の無い tmux のタブだけ', () => {
		const src = page();
		const tags = openingTags(src, 'TitleBar');
		expect(tags).toHaveLength(1);
		const title = attrValue(tags[0] as string, 'title');
		expect(title).not.toBeNull();
		const at = title!.indexOf('windowTitleWithSsh(');
		expect(at).toBeGreaterThanOrEqual(0);
		const args = title!.slice(at, matchingClose(title!, at + 'windowTitleWithSsh'.length) + 1);
		const text = withDependencies(args, declarations(src));
		expect(text).toMatch(CHECKS_TMUX_KIND);
		expect(text, 'the band’s host ignores a remote tmux tab').toMatch(HOST_ABSENT);
	});

	test('focusChanged に渡すセッションの番号の判定も、たどると host の無い tmux のタブだけ', () => {
		const src = page();
		const decls = declarations(src);
		const effs = effects(src);
		const fns = functions(src);
		const texts: string[] = [];
		for (const m of src.matchAll(/\.focusChanged\(/g)) {
			const at = m.index ?? 0;
			const fn = fns.filter((f) => f.start < at && at < f.end).sort((a, b) => b.start - a.start)[0];
			const eff = effs.find((e) => e.start < at && at < e.end);
			if (fn && (!eff || fn.start > eff.start)) {
				for (const e of effs) if (new RegExp(`\\b${fn.name}\\(`).test(e.text)) texts.push(withDependencies(`${e.text}\n${fn.text}`, decls));
			} else if (eff) texts.push(withDependencies(eff.text, decls));
		}
		expect(texts.length, 'focusChanged is called from a $effect').toBeGreaterThanOrEqual(1);
		expect(
			texts.some((t) => CHECKS_TMUX_KIND.test(t) && HOST_ABSENT.test(t)),
			'the session handed to focusChanged is a remote tmux tab’s never (host absent is checked)'
		).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// P6
// ---------------------------------------------------------------------------

/** `async function name(…) {…}` の本体。 */
function functionBody(src: string, name: string): string | null {
	const f = functions(src).find((x) => x.name === name);
	if (!f) return null;
	return f.text.slice(f.text.indexOf('{', f.text.indexOf('(')));
}

/** `src` の `at` から始まる文(`{…}` のブロックか、`;` までの 1 文)。 */
function statementAt(src: string, at: number): { text: string; end: number } {
	let i = at;
	while (i < src.length && /\s/.test(src[i] as string)) i++;
	if (src[i] === '{') {
		const end = matchingClose(src, i);
		return { text: src.slice(i, end + 1), end: end + 1 };
	}
	const semi = src.indexOf(';', i);
	const end = semi < 0 ? src.length : semi + 1;
	return { text: src.slice(i, end), end };
}

const NOTICE_CALL = /\bshowAgentsNotice\(|\bshowNotice\(/;
const REFRESH_CALL = /\brefreshSessions\(/;

describe('P6 契約10: tmux が無くて作れなかったときは、パネルの 1 行(showNotice)を出さず refreshSessions() だけ', () => {
	test('TMUX_NOT_INSTALLED_MESSAGE を $lib/tmux-panel から import する', () => {
		const imports = [...page().matchAll(/import\s*\{([^}]*)\}\s*from\s*'\$lib\/tmux-panel'/g)].map((m) => m[1]).join(',');
		expect(imports).toMatch(/\bTMUX_NOT_INSTALLED_MESSAGE\b/);
	});

	test('createSession の catch: 文が TMUX_NOT_INSTALLED_MESSAGE なら refreshSessions() だけ(showNotice・showAgentsNotice を呼ばない)。ほかの文は今のまま 1 行', () => {
		const body = functionBody(page(), 'createSession');
		expect(body, '+page.svelte declares function createSession').not.toBeNull();
		const catchAt = body!.search(/\bcatch\b/);
		expect(catchAt, 'createSession catches the refusal of tmux_new_session').toBeGreaterThanOrEqual(0);
		const handler = body!.slice(catchAt);
		const ifs = [...handler.matchAll(/\bif\s*\(/g)];
		const found = ifs
			.map((m) => {
				const open = (m.index ?? 0) + m[0].length - 1;
				const close = matchingClose(handler, open);
				const cond = handler.slice(open + 1, close);
				const then = statementAt(handler, close + 1);
				const rest = handler.slice(then.end);
				const elseMatch = /^\s*else\b/.exec(rest);
				const otherwise = elseMatch ? statementAt(rest, elseMatch[0].length).text : rest;
				return { cond, then: then.text, otherwise, hasElse: elseMatch !== null };
			})
			.find((x) => /\bTMUX_NOT_INSTALLED_MESSAGE\b/.test(x.cond));
		expect(found, 'an if (…) in the catch compares the message with TMUX_NOT_INSTALLED_MESSAGE').toBeDefined();
		const negated = /!==?/.test(found!.cond);
		const equalSide = negated ? found!.otherwise : found!.then;
		const otherSide = negated ? found!.then : found!.otherwise;
		expect(equalSide, 'tmux is not installed → the panel reads again (its own two lines say it)').toMatch(REFRESH_CALL);
		expect(equalSide, 'tmux is not installed → no one-line notice (the same words twice)').not.toMatch(NOTICE_CALL);
		if (!negated) {
			expect(
				found!.hasElse || /\breturn\b/.test(found!.then),
				'the branch of TMUX_NOT_INSTALLED_MESSAGE ends with `return` or is followed by `else` (the one-line notice does not follow it)'
			).toBe(true);
		}
		expect(otherSide, 'any other refusal: one line in the Sessions panel, as before').toMatch(NOTICE_CALL);
	});
});
