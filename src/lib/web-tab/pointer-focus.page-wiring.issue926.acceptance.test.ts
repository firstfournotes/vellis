/**
 * Issue #926 の受け入れテスト — 配線(ソースの文字列の走査・unit プロジェクト。group-tree.page-wiring.acceptance.test.ts と同じ家風)
 *
 * 不具合: 分割したとき、フォーカスしていないグループの Web のタブ(要件93)の**ページの中**をクリックしても、そのグループにフォーカスが
 * 移らない(要件92 契約11 の 6「グループのクリック」)。
 *
 * 見る AC: **AC-926-2** の配線(WebTabView が押下の知らせを listen して prop で伝える → +page.svelte が純関数の答えで
 * `workspace.focusGroup` を呼ぶ)と、**AC-926-3** のページ側(新しい command を呼ばない= `web_tab_*` の名前を増やさない)。
 * 純関数の振る舞いは pointer-focus.issue926.acceptance.test.ts、WebTabView の振る舞いは src/components/WebTabView.issue926.wiring.test.ts、
 * Rust の側は src-tauri/tests/acceptance_issue926.rs・acceptance_issue926b.rs。
 * +page.svelte は runes の部品で単体で起こせないので、名前の存在と置き場だけを読む。
 *
 * ## 実装が満たす口(test-writer 決定 2026-12-07)
 *
 * ```text
 * src/lib/web-tab/pointer-focus.ts   export function groupToFocusOnPointerDown(ws: Workspace, tabId: TabId): GroupId | null(rune を使わない)
 * src/components/WebTabView.svelte
 *   interface Props { …; /** このタブのページの中(子の Web ビュー)でマウスが押された。 *\/ onPagePointerDown?: () => void }
 *   onMount の中で listen<{ label: string }>('web_tab_pointer_down', (e) => { 自分の label のときだけ onPagePointerDown?.() })
 *   (今ある 3 つの購読= web_tab_state / web_tab_open_new / web_tab_notice と同じ形。綴りは直に書く= Rust の走査が同じ綴りを見る)
 * src/routes/+page.svelte
 *   import { groupToFocusOnPointerDown } from '$lib/web-tab/pointer-focus'
 *   {#snippet kept(tab, …)} の <WebTabView … onPagePointerDown={…}>。受け口(その式と、そこから呼ぶページの関数 1 段)は
 *   groupToFocusOnPointerDown(workspace.state, <そのタブの id>) の答えが null でなければ workspace.focusGroup(<答え>) を呼ぶ。
 *   タブを表にする・最大化を切り替える・ほかのグループへ移す操作は呼ばない
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-07)
 * - prop の名前は `onPagePointerDown`(HTML の `onpointerdown` と紛れない・「ページの中」の押下)。引数は無し(どのタブかは snippet の `tab` が知っている)
 * - `web_tab_*` の文字列は、今ある command 13 個と知らせ 4 個(新しい `web_tab_pointer_down` を含む)だけ。押下のために新しい command を
 *   呼ぶ(= Rust に command を足す)と赤になる。今ある `web_tab_focus` を使うことは妨げない
 * - package.json の依存は、集合を固定している既存のテストが見ているので、ここでは重ねない
 */
import { describe, expect, test } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const SRC = resolve(__dirname, '../..');
const read = (rel: string) => readFileSync(resolve(SRC, rel), 'utf-8');
const exists = (rel: string) => {
	try {
		return statSync(resolve(SRC, rel)).isFile();
	} catch {
		return false;
	}
};

function withoutComments(src: string): string {
	return src
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/(^|[^:'"`])\/\/[^\n]*/gm, '$1');
}

const page = () => withoutComments(read('routes/+page.svelte'));
const webTabView = () => withoutComments(read('components/WebTabView.svelte'));
const compact = (s: string) => s.replace(/\s+/g, '');

function balanced(src: string, from: number, open = '(', close = ')'): string {
	const at = src.indexOf(open, from);
	let depth = 0;
	for (let i = at; i < src.length; i++) {
		const c = src[i];
		if (c === open) depth++;
		else if (c === close) {
			depth--;
			if (depth === 0) return src.slice(at, i + 1);
		}
	}
	throw new Error(`unbalanced ${open} at ${from}`);
}

/** `function name(` / `async function name(` の本体。無ければ null。 */
function functionBody(src: string, name: string): string | null {
	const at = src.search(new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`));
	if (at < 0) return null;
	const paren = src.indexOf('(', at);
	const params = balanced(src, paren);
	const brace = src.indexOf('{', paren + params.length);
	return balanced(src, brace, '{', '}');
}

/** 受け口の文字面=式そのものと、その中から呼ばれるページの関数(1 段)の本体。 */
function handlerText(src: string, expression: string): string {
	let text = expression;
	for (const m of expression.matchAll(/\b([A-Za-z_$][\w$]*)\s*\(/g)) {
		const body = functionBody(src, m[1]);
		if (body) text += `\n${body}`;
	}
	return text;
}

/** `<Name …>` の開始タグ。 */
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

/** タグの中の `name={ … }` の式(波括弧の中)。無ければ null。 */
function propExpression(tag: string, name: string): string | null {
	const m = new RegExp(`(?<![\\w$])${name}=\\{`).exec(tag);
	if (!m) return null;
	const braces = balanced(tag, m.index, '{', '}');
	return braces.slice(1, -1);
}

/** `name(…)` / `name<…>(…)` の呼び出しの括弧の中(`.name(` と `function name(` は除く)。 */
function callArgs(src: string, name: string): string[] {
	const out: string[] = [];
	const re = new RegExp(`(?<![\\w$.])${name}(?![\\w$])`, 'g');
	for (const m of src.matchAll(re)) {
		const start = m.index ?? 0;
		if (/function\s+$/.test(src.slice(Math.max(0, start - 20), start))) continue;
		let i = start + name.length;
		while (/\s/.test(src[i] ?? '')) i++;
		if (src[i] === '<') {
			// 型の引数(`listen<{ label: string }>`・`listen<Record<string, string>>`)を飛ばす。
			let depth = 0;
			for (; i < src.length; i++) {
				if (src[i] === '<') depth++;
				else if (src[i] === '>' && src[i - 1] !== '=') {
					depth--;
					if (depth === 0) {
						i++;
						break;
					}
				}
			}
			while (/\s/.test(src[i] ?? '')) i++;
		}
		if (src[i] !== '(') continue;
		out.push(balanced(src, i).slice(1, -1));
	}
	return out;
}

/** 呼び出しの括弧の中を、入れ子の外の `,` で分ける。 */
function splitTopLevel(args: string): string[] {
	const parts: string[] = [];
	let depth = 0;
	let quote: string | null = null;
	let cur = '';
	for (let i = 0; i < args.length; i += 1) {
		const c = args[i];
		if (quote !== null) {
			cur += c;
			if (c === '\\') {
				cur += args[i + 1] ?? '';
				i += 1;
			} else if (c === quote) quote = null;
			continue;
		}
		if (c === "'" || c === '"' || c === '`') quote = c;
		else if (c === '(' || c === '[' || c === '{') depth += 1;
		else if (c === ')' || c === ']' || c === '}') depth -= 1;
		if (c === ',' && depth === 0) {
			parts.push(cur.trim());
			cur = '';
			continue;
		}
		cur += c;
	}
	if (cur.trim().length > 0) parts.push(cur.trim());
	return parts;
}

/** `{#snippet kept(…)}` から `{/snippet}` まで。 */
function keptSnippet(src: string): string {
	const start = src.indexOf('{#snippet kept(');
	expect(start, '+page.svelte must have {#snippet kept(').toBeGreaterThanOrEqual(0);
	const end = src.indexOf('{/snippet}', start);
	expect(end).toBeGreaterThan(start);
	return src.slice(start, end);
}

/** kept の snippet の中の `<WebTabView …>` の開始タグ。 */
function webTabViewTag(src: string): string {
	const tags = openingTags(keptSnippet(src), 'WebTabView');
	expect(tags, '{#snippet kept(…)} draws one <WebTabView …>').toHaveLength(1);
	return tags[0];
}

function productSources(): Array<{ rel: string; text: string }> {
	const out: Array<{ rel: string; text: string }> = [];
	const walk = (dir: string) => {
		for (const name of readdirSync(dir)) {
			const full = join(dir, name);
			if (statSync(full).isDirectory()) {
				if (name === '__fixtures__') continue;
				walk(full);
			} else if (/\.(ts|svelte)$/.test(name) && !/\.(test|spec)\.ts$/.test(name) && !/\.testkit\.ts$/.test(name)) {
				out.push({ rel: full.slice(SRC.length + 1), text: readFileSync(full, 'utf-8') });
			}
		}
	};
	walk(SRC);
	return out;
}

const POINTER_DOWN = 'web_tab_pointer_down';

// ---------------------------------------------------------------------------
// 走査の道具そのものの確かめ(実装の前から緑)
// ---------------------------------------------------------------------------

describe('走査の道具', () => {
	test('タグ・prop の式・呼び出しの引数を切り出せる', () => {
		const sample = `
			{#snippet kept(tab, isFront)}
				<WebTabView url={tab.content.url} onState={(url, title) => store.update(tab.id, url, title)}
					onPagePointerDown={() => focusFromPage(tab.id)} />
			{/snippet}`;
		const tag = webTabViewTag(sample);
		expect(compact(propExpression(tag, 'onPagePointerDown') ?? '')).toBe('()=>focusFromPage(tab.id)');
		expect(propExpression(tag, 'onPointerDown')).toBeNull();
		expect(propExpression(tag, 'onMissing')).toBeNull();
		const script = `
			function focusFromPage(tabId: TabId) {
				const groupId = groupToFocusOnPointerDown(workspace.state, tabId);
				if (groupId !== null) void workspace.focusGroup(groupId);
			}
			void listen<Record<string, string>>('a_b', (e) => use(e.payload.label, 1));
			void events.listen('c_d', () => {});`;
		expect(handlerText(script, '() => focusFromPage(tab.id)')).toContain('workspace.focusGroup(groupId)');
		expect(callArgs(script, 'groupToFocusOnPointerDown').map((a) => splitTopLevel(a).map(compact))).toEqual([['workspace.state', 'tabId']]);
		expect(callArgs(script, 'listen').map((a) => splitTopLevel(a)[0])).toEqual(["'a_b'"]);
		expect(callArgs(script, 'focusFromPage')).toEqual([]);
	});
});

// ---------------------------------------------------------------------------
// AC-926-2 — WebTabView が押下の知らせを受けて伝える
// ---------------------------------------------------------------------------

describe('AC-926-2: WebTabView は押下の知らせを listen し、prop で伝える', () => {
	test("Props に onPagePointerDown?: があり、'web_tab_pointer_down' を listen して自分の label のときだけ呼ぶ", () => {
		const src = webTabView();
		const at = src.indexOf('interface Props');
		expect(at, 'WebTabView.svelte has interface Props').toBeGreaterThanOrEqual(0);
		const props = balanced(src, at, '{', '}');
		expect(props, 'Props.onPagePointerDown?: () => void').toMatch(/\bonPagePointerDown\?\s*:/);

		const listens = callArgs(src, 'listen');
		const pointer = listens.find((args) => /^['"]web_tab_pointer_down['"]$/.test(splitTopLevel(args)[0] ?? ''));
		expect(pointer, "listen<…>('web_tab_pointer_down', …)").toBeDefined();
		expect(pointer, 'the handler reads the label of the payload').toMatch(/\.label\b/);
		expect(pointer, 'the handler calls the prop').toMatch(/\bonPagePointerDown\b/);
		// 今ある 3 つの購読はそのまま。
		for (const event of ['web_tab_state', 'web_tab_open_new', 'web_tab_notice']) {
			expect(listens.some((args) => splitTopLevel(args)[0] === `'${event}'`), `listen('${event}', …) stays`).toBe(true);
		}
	});
});

// ---------------------------------------------------------------------------
// AC-926-2 — +page.svelte がそのタブのグループへフォーカスを移す
// ---------------------------------------------------------------------------

describe('AC-926-2: +page.svelte は押されたタブのグループへ workspace.focusGroup でフォーカスを移す', () => {
	test('純関数は src/lib/web-tab/pointer-focus.ts にあり(rune を使わない)、+page.svelte が import する', () => {
		expect(exists('lib/web-tab/pointer-focus.ts'), 'src/lib/web-tab/pointer-focus.ts').toBe(true);
		const lib = withoutComments(read('lib/web-tab/pointer-focus.ts'));
		expect(lib).toMatch(/export\s+function\s+groupToFocusOnPointerDown\s*\(/);
		expect(lib, 'a pure function: no runes').not.toMatch(/\$(state|derived|effect)\b/);
		expect(page()).toMatch(/import\s*\{[^}]*\bgroupToFocusOnPointerDown\b[^}]*\}\s*from\s*'\$lib\/web-tab\/pointer-focus'/);
	});

	test('kept の <WebTabView> に onPagePointerDown を渡し、その受け口が純関数の答えで workspace.focusGroup を呼ぶ', () => {
		const src = page();
		const tag = webTabViewTag(src);
		const expression = propExpression(tag, 'onPagePointerDown');
		expect(expression, '<WebTabView … onPagePointerDown={…}>').not.toBeNull();
		expect(expression, 'the pressed tab is the snippet’s tab').toMatch(/\btab\.id\b/);

		const reach = handlerText(src, expression ?? '');
		const decided = callArgs(reach, 'groupToFocusOnPointerDown').map((a) => splitTopLevel(a).map(compact));
		expect(decided.length, 'the handler asks groupToFocusOnPointerDown(…)').toBeGreaterThanOrEqual(1);
		for (const args of decided) {
			expect(args, 'groupToFocusOnPointerDown(workspace.state, <tab id>)').toHaveLength(2);
			expect(args[0]).toBe('workspace.state');
		}
		expect(reach, 'the focus moves through the store').toContain('workspace.focusGroup(');
	});

	test('受け口はフォーカスを移すだけ(タブを表にする・最大化を切り替える・ほかのグループの操作を呼ばない)', () => {
		const src = page();
		const expression = propExpression(webTabViewTag(src), 'onPagePointerDown');
		expect(expression, '<WebTabView … onPagePointerDown={…}>').not.toBeNull();
		const reach = handlerText(src, expression ?? '');
		expect(reach).toContain('workspace.focusGroup(');
		for (const other of [
			'activateTab(',
			'workspace.activate',
			'toggleMaximize',
			'workspace.focusGroupAt(',
			'workspace.focusNeighbor(',
			'workspace.moveTab',
			'workspace.splitGroup(',
			'workspace.close('
		]) {
			expect(reach, `the handler must not call ${other}`).not.toContain(other);
		}
	});
});

// ---------------------------------------------------------------------------
// AC-926-3 — ページ側: 新しい command を呼ばない
// ---------------------------------------------------------------------------

describe('AC-926-3: 押下のために新しい command・知らせの名前を増やさない', () => {
	const COMMANDS = [
		'web_tab_create',
		'web_tab_set_bounds',
		'web_tab_set_visible',
		'web_tab_navigate',
		'web_tab_go',
		'web_tab_zoom',
		'web_tab_find',
		'web_tab_focus',
		'web_tab_close',
		'web_tab_reset_window',
		'web_tab_repository',
		'web_tab_page_url',
		'web_tab_local_file'
	];
	const EVENTS = ['web_tab_state', 'web_tab_open_new', 'web_tab_notice', POINTER_DOWN];

	test('製品のソースの web_tab_* の文字列は、今ある command 13 個と知らせ 4 個(押下の 1 つを含む)だけ', () => {
		const allowed = new Set([...COMMANDS, ...EVENTS]);
		const holders: string[] = [];
		for (const { rel, text } of productSources()) {
			for (const m of withoutComments(text).matchAll(/(['"`])(web_tab_[a-z_]+)\1/g)) {
				expect(allowed.has(m[2]), `${rel}: '${m[2]}' is not a known web_tab command / event`).toBe(true);
				if (m[2] === POINTER_DOWN) holders.push(rel);
			}
		}
		expect(holders, `'${POINTER_DOWN}' is written once, in WebTabView.svelte`).toEqual(['components/WebTabView.svelte']);
	});
});
