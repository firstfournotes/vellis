/**
 * 要件111(Sessions のパネル)ステージ1 — reviewer の差し戻し(コミット 9575b282 の ✗-3 と網羅の穴)の受け入れテスト。
 * `+page.svelte` の `createSession` の配線(ソース走査。unit プロジェクト)。
 *
 * ## 何を移したか(要件108 の引き継ぎ)
 * main の `src/components/AgentSessionsPanel.svelte` の `createSession` は、ssh の root で作っている間に root が替わったら、答えが来ても
 * タブも 1 行も出さなかった(`if (ssh && rootUri !== root) return;` を try と catch の両方に)。main の
 * `AgentSessionsPanel.req108.wiring.test.ts`「直しの周(指摘3)」が次の 3 件+1 件で固定していた:
 *   - 作った答えが来る前に {別のマシンの ssh の root・同じマシンの別のフォルダ・手元の root} に替わった → タブを開かない(3 件)
 *   - root が替わらなければ、遅れて来た答えでも今のまま開く
 * 要件111 で作るのはページの `createSession` になり(契約7・C-1 の決定)、部品の側のテストは「部品のテストでは確かめられない」と消した
 * (`SessionsPanel.agents-req108.wiring.test.ts` の「要件111 で消した」の注記)。req-111.md「既存要件への波及」の「要件108・109・110:
 * Sessions のパネルにそのまま引き継ぐ」により、同じ期待をページの側に移す。
 *
 * ## 仕様(このファイルが固定するもの)
 * - R1: `createSession` は `tmux_new_session` を待つ前に、窓の今の root(URI)を控える
 * - R2: 答えが来た時点で、作り始めたのが ssh の root の窓で、窓の今の root が控えと違えば(別のマシン・同じマシンの別のフォルダ・手元の
 *   root のどれでも)、タブを開かずに戻る。戻るまでにしてよいのは一覧の読み直し(`sessionsPanel?.refreshSessions()`)だけ
 * - R3: 同じ root のままなら、遅れて来た答えでもタブを開く(`openRemoteTmuxTab(<マシン>, created.name, false)`)
 * - R4: 手元の root の窓には効かない(手元の窓で作り始めたものは、root が替わっても今のまま開く)
 * - R5: 作れなかった(catch)側も、ssh の root で作り始めて root が替わっていたら、パネルを出さず 1 行も出さない
 * - 網羅の穴(最初から緑の見張り): 作れた直後に、手元でも ssh の root でも `sessionsPanel?.refreshSessions()` を呼ぶ
 *
 * ## implementer への指示(字面で縛るもの)
 * - `createSession` の本体で、`invoke(… 'tmux_new_session' …)` より前に `const <名前> = windowState.root;` を 1 行置く
 *   (例 `const root = windowState.root;`。今の `const machine = sshRootMachine(windowState.root);` は残してよい)
 * - try の中、`await invoke('tmux_new_session', …)` の後で、`openTmuxTab(`・`openRemoteTmuxTab(` より前に、
 *   `if (<条件>) return;`(か `if (<条件>) { return; }`)を置く。条件は 1 つの式で書き、使ってよい名前は
 *   控えた root の変数・`machine` などの `sshRootMachine(windowState.root)` を控えた変数・`windowState`・`sshRootMachine`・`rootPicker`・
 *   `created` だけ(このテストは条件を取り出して、いくつかの root の組で評価する。別の関数に包まない)。
 *   書き方の例: `if (machine !== null && windowState.root !== root) return;`
 * - catch の中、`revealPanel(`・`showNotice(`・`showAgentsNotice(` より前に、同じ形の `if (<条件>) return;` を置く
 *   (条件の名前に `err` を足してよい)。例: catch の先頭に `if (machine !== null && windowState.root !== root) return;`
 * - `sessionsPanel?.refreshSessions()` は、try の中の一番外側(if の分岐の中でない所)に今のまま残す。root の替わりで戻る分岐の
 *   前でも後でもよい
 *
 * ## 赤の源
 * - R1・R2・R5: 今の `createSession` は root を控えず、答えのあと・catch で root を見ない
 * - R3・R4・網羅の穴は、今の実装で緑の見張り(守りを足すときに壊さないことを見る)
 *
 * ## 判断の記録(test-writer 2026-12-19)
 * - 字面のテストだが、取り出した条件を root の組(作り始め → 答えの時点)で評価して、3 件+1 件を main と同じ形で並べた。ページを
 *   描いて await の間に root を替える振る舞いのテストは、`+page.svelte` を部品のテストで描けないので採らない
 * - 守りは、main と同じく「作り始めたのが ssh の root の窓のとき」だけにした(R4)。手元の窓で作ったセッションはこの Mac の tmux にあり、
 *   root が替わってもどの窓でも開けるので、main の手元の作成(TmuxPanel)の今の振る舞い(守り無し)を変えない
 * - 一覧の読み直しは、root が替わって戻る場合にも呼んでよいことにした(パネルは新しい root の一覧を読むだけで、害が無い)
 * - root の無い窓(Dashboard)に移った場合や、戻れる Dashboard を開いている間の扱いは、main にも仕様にも無いので縛らない
 * - 作った直後の読み直しは sessions-panel.page-wiring.req111.acceptance.test.ts の判断の記録では「縛らない」としていたが、実装が
 *   呼んでいて、reviewer が網羅の穴とした(パネルの定期の読みを待たずに新しい行が出る)ので、このファイルで固定する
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

/** `open` の位置のかっこ(`(` / `{` / `[`)に対応する閉じの位置。文字列の中のかっこは数えない。 */
function matchingClose(src: string, open: number): number {
	let depth = 0;
	let quote: string | null = null;
	for (let i = open; i < src.length; i++) {
		const c = src[i] as string;
		if (quote) {
			if (c === '\\') i++;
			else if (c === quote) quote = null;
			continue;
		}
		if (c === "'" || c === '"' || c === '`') quote = c;
		else if (c === '(' || c === '{' || c === '[') depth++;
		else if (c === ')' || c === '}' || c === ']') {
			depth--;
			if (depth === 0) return i;
		}
	}
	return src.length;
}

/** `async function createSession(…) {…}` の本体(`{` から `}` まで)。無ければ null。 */
function createSessionBody(): string | null {
	const src = page();
	const m = /(?:async\s+)?function\s+createSession\s*\(/.exec(src);
	if (!m) return null;
	const params = (m.index ?? 0) + m[0].length - 1;
	const brace = src.indexOf('{', matchingClose(src, params));
	return src.slice(brace, matchingClose(src, brace) + 1);
}

/** 本体の中の try のブロック(`{…}`)と catch のブロック(`{…}`)。 */
function tryAndCatch(body: string): { tryBlock: string; catchBlock: string } {
	const t = /\btry\s*\{/.exec(body);
	expect(t, 'createSession has a try { … }').not.toBeNull();
	const tryOpen = (t!.index ?? 0) + t![0].length - 1;
	const tryClose = matchingClose(body, tryOpen);
	const rest = body.slice(tryClose + 1);
	const c = /^\s*catch\s*(\([^)]*\))?\s*\{/.exec(rest);
	expect(c, 'the try is followed by catch { … }').not.toBeNull();
	const catchOpen = tryClose + 1 + (c!.index ?? 0) + c![0].length - 1;
	return { tryBlock: body.slice(tryOpen, tryClose + 1), catchBlock: body.slice(catchOpen, matchingClose(body, catchOpen) + 1) };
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

/**
 * `invoke(<…>)('tmux_new_session', …)` の文の終わり(呼び出しの `)` の後の `;` の次)。無ければ -1。
 * 型の引数 `<{ id: string; name: string }>` の `;` で切らない。
 */
function invokeEnd(block: string): number {
	const m = /invoke(?:<[^>]*>)?\(\s*['"]tmux_new_session['"]/.exec(block);
	if (!m) return -1;
	const paren = (m.index ?? 0) + m[0].search(/\(\s*['"]tmux_new_session['"]/);
	const close = matchingClose(block, paren);
	const semi = block.indexOf(';', close);
	return semi < 0 ? close + 1 : semi + 1;
}

const REFRESH_STMT =/sessionsPanel\s*\??\.\s*refreshSessions\(\s*\)\s*;?/g;

/** `if (<条件>) return;` の形の分岐(読み直しの呼び出しのほかは return だけ)。`from` より後のもの。 */
function returnGuards(block: string, from = 0): Array<{ at: number; cond: string }> {
	const out: Array<{ at: number; cond: string }> = [];
	for (const m of block.matchAll(/\bif\s*\(/g)) {
		const at = m.index ?? 0;
		if (at < from) continue;
		const open = at + m[0].length - 1;
		const close = matchingClose(block, open);
		const then = statementAt(block, close + 1).text;
		const rest = block.slice(statementAt(block, close + 1).end);
		if (/^\s*else\b/.test(rest)) continue;
		const bare = then.replace(REFRESH_STMT, '').replace(/[{}\s]/g, '');
		if (bare === 'return;' || bare === 'return') out.push({ at, cond: block.slice(open + 1, close) });
	}
	return out;
}

/** 要件108: ssh の root(`ssh://<マシン>/<パス>`)のマシン(+page の sshRootMachine・Rust の ssh_root_target と同じ切り方)。 */
function sshRootMachine(root: string): string | null {
	if (!root.startsWith('ssh://')) return null;
	const rest = root.slice('ssh://'.length);
	const slash = rest.indexOf('/');
	return slash <= 0 ? null : rest.slice(0, slash);
}

/** 本体の中の、invoke('tmux_new_session') より前の `const <名前> = windowState.root;` の名前と、`sshRootMachine(windowState.root)` を控えた名前。 */
function captured(body: string): { rootVar: string | null; machineVar: string | null; invokeAt: number } {
	const invokeAt = body.search(/invoke(?:<[^>]*>)?\(\s*['"]tmux_new_session['"]/);
	const before = invokeAt < 0 ? body : body.slice(0, invokeAt);
	const r = /(?:const|let)\s+([A-Za-z_$][\w$]*)\s*(?::\s*[^=;]+)?=\s*windowState\.root\s*;/.exec(before);
	const mc = /(?:const|let)\s+([A-Za-z_$][\w$]*)\s*(?::\s*[^=;]+)?=\s*sshRootMachine\(\s*windowState\.root\s*\)\s*;/.exec(before);
	return { rootVar: r ? (r[1] as string) : null, machineVar: mc ? (mc[1] as string) : null, invokeAt };
}

/**
 * 条件の式を、作り始めの root `start` と答えの時点の root `now` で評価する(true = 戻る)。使ってよい名前のほかを使っていれば投げる。
 */
function evaluate(cond: string, names: { rootVar: string | null; machineVar: string | null }, start: string, now: string): boolean {
	const values = new Map<string, unknown>([
		['windowState', { root: now }],
		['sshRootMachine', sshRootMachine],
		['rootPicker', { open: false, returnable: false }],
		['created', { id: '$11', name: 'notes' }],
		['err', new Error('a refusal')],
		['undefined', undefined],
	]);
	if (names.rootVar) values.set(names.rootVar, start);
	if (names.machineVar) values.set(names.machineVar, sshRootMachine(start));
	const scope = new Proxy(
		{},
		{
			has: () => true,
			get: (_t, key) => {
				if (typeof key === 'symbol') return undefined;
				if (values.has(key)) return values.get(key);
				if (key === 'String' || key === 'Boolean') return key === 'String' ? String : Boolean;
				throw new Error(`the condition \`${cond.trim()}\` uses \`${key}\`: write it with the saved root, the saved machine, windowState, sshRootMachine, rootPicker or created only`);
			},
		}
	);
	// `with` は strict でない Function の中でだけ使える(条件の中の名前を scope から引く)。
	const fn = new Function('scope', `with (scope) { return (${cond}); }`) as (s: object) => unknown;
	return Boolean(fn(scope));
}

const SSH_START = 'ssh://alice@devbox/home/alice/proj';
const NEXT_ROOTS: ReadonlyArray<readonly [string, string]> = [
	['別のマシンの ssh の root', 'ssh://bob@build/srv/app'],
	['同じマシンの別のフォルダ', 'ssh://alice@devbox/home/alice/other'],
	['手元の root', 'file:///Users/someone/work/vellis'],
];

/** try の中で、invoke の後・タブを開く前に置いた root の守り(なければ undefined)。 */
function successGuard(body: string) {
	const { tryBlock } = tryAndCatch(body);
	const end = invokeEnd(tryBlock);
	expect(end, "createSession awaits invoke('tmux_new_session', …) in the try").toBeGreaterThanOrEqual(0);
	const guards = returnGuards(tryBlock, end).filter((g) => /windowState\.root/.test(g.cond));
	return { tryBlock, invokeEnd: end, guard: guards[0], allGuards: returnGuards(tryBlock, end) };
}

// ---------------------------------------------------------------------------
// R1: 作り始めの root を控える
// ---------------------------------------------------------------------------

describe('要件108 の引き継ぎ(req-111.md「既存要件への波及」・契約7): createSession は作り始めの root を控える', () => {
	test("invoke('tmux_new_session') より前に `const <名前> = windowState.root;` がある", () => {
		const body = createSessionBody();
		expect(body, '+page.svelte declares function createSession').not.toBeNull();
		const { rootVar, invokeAt } = captured(body!);
		expect(invokeAt, "createSession invokes 'tmux_new_session'").toBeGreaterThanOrEqual(0);
		expect(rootVar, 'the root the session is made for is saved before the answer is awaited (e.g. `const root = windowState.root;`)').not.toBeNull();
	});
});

// ---------------------------------------------------------------------------
// R2・R3・R4: 作った答えが来た時点の root を見る
// ---------------------------------------------------------------------------

describe('要件108 の引き継ぎ: ssh の root で作った答えが来る前に root が替わったら、タブを開かない(main の AgentSessionsPanel.req108 の 3 件+1 件)', () => {
	for (const [label, next] of NEXT_ROOTS) {
		test(`作った答えが来る前に ${label} に替わった → タブを開かない(openTmuxTab・openRemoteTmuxTab の前に戻る)`, () => {
			const body = createSessionBody()!;
			const names = captured(body);
			const { tryBlock, invokeEnd, guard } = successGuard(body);
			expect(guard, 'after the answer of tmux_new_session, an `if (…) return;` looks at windowState.root before a tab is opened').toBeDefined();
			expect(evaluate(guard!.cond, names, SSH_START, next), `made on ${SSH_START}, the window is now ${next}: nothing is opened`).toBe(true);
			for (const open of [/\bopenRemoteTmuxTab\(/, /\bopenTmuxTab\(/]) {
				const at = tryBlock.search(open);
				if (at >= 0) expect(guard!.at, `the guard comes before ${open.source}`).toBeLessThan(at);
			}
			const between = tryBlock.slice(invokeEnd, guard!.at).replace(REFRESH_STMT, '').trim();
			expect(between, 'nothing but reading the list again happens between the answer and the guard').toBe('');
		});
	}

	test('root が替わらなければ、遅れて来た答えでも今のまま開く(戻る分岐は同じ root では戻らず、その後で openRemoteTmuxTab(…, created.name, false))', () => {
		const body = createSessionBody()!;
		const names = captured(body);
		const { tryBlock, allGuards } = successGuard(body);
		for (const g of allGuards) {
			expect(evaluate(g.cond, names, SSH_START, SSH_START), `\`if (${g.cond.trim()}) return;\` does not return while the root is the same`).toBe(false);
		}
		const open = /\bopenRemoteTmuxTab\(\s*[\w$]+\s*,\s*created\.name\s*,\s*false\s*\)/.exec(tryBlock);
		expect(open, 'the session made on the ssh root opens with openRemoteTmuxTab(<machine>, created.name, false)').not.toBeNull();
		for (const g of allGuards) expect(g.at).toBeLessThan(open!.index ?? 0);
	});

	test('手元の root の窓には効かない: 手元の窓で作り始めたものは、root が替わっても戻らない(openTmuxTab(created.name, false) で開く)', () => {
		const body = createSessionBody()!;
		const names = captured(body);
		const { tryBlock, allGuards } = successGuard(body);
		const local = 'file:///Users/someone/work/vellis';
		for (const next of [local, 'file:///Users/someone/work/other', SSH_START]) {
			for (const g of allGuards) {
				expect(evaluate(g.cond, names, local, next), `made on ${local}, now ${next}: \`if (${g.cond.trim()}) return;\` does not return`).toBe(false);
			}
		}
		expect(tryBlock).toMatch(/\bopenTmuxTab\(\s*created\.name\s*,\s*false\s*\)/);
	});
});

// ---------------------------------------------------------------------------
// R5: 作れなかった側(catch)
// ---------------------------------------------------------------------------

describe('要件108 の引き継ぎ: ssh の root で作れなかった答えが来る前に root が替わったら、パネルを出さず 1 行も出さない(catch)', () => {
	function catchGuard() {
		const body = createSessionBody()!;
		const names = captured(body);
		const { catchBlock } = tryAndCatch(body);
		const effects = [/\brevealPanel\(/, /\bshowNotice\(/, /\bshowAgentsNotice\(/]
			.map((re) => catchBlock.search(re))
			.filter((at) => at >= 0);
		expect(effects.length, 'the catch shows the panel and one line (contract 10)').toBeGreaterThan(0);
		const first = Math.min(...effects);
		const guard = returnGuards(catchBlock)
			.filter((g) => g.at < first)
			.find((g) => /windowState\.root/.test(g.cond));
		return { names, guard, catchBlock, first };
	}

	for (const [label, next] of NEXT_ROOTS) {
		test(`作れなかった答えが来る前に ${label} に替わった → revealPanel・showNotice の前に戻る`, () => {
			const { names, guard } = catchGuard();
			expect(guard, 'the catch has an `if (…) return;` that looks at windowState.root before revealPanel / showNotice').toBeDefined();
			expect(evaluate(guard!.cond, names, SSH_START, next), `made on ${SSH_START}, now ${next}: no notice`).toBe(true);
		});
	}

	test('同じ root のまま・手元の窓で作り始めたものは、今のまま 1 行を出す(catch の守りは戻らない)', () => {
		const { names, catchBlock, first } = catchGuard();
		const local = 'file:///Users/someone/work/vellis';
		for (const g of returnGuards(catchBlock).filter((x) => x.at < first)) {
			expect(evaluate(g.cond, names, SSH_START, SSH_START), 'same ssh root: the refusal is shown').toBe(false);
			expect(evaluate(g.cond, names, local, 'file:///Users/someone/work/other'), 'local root: the refusal is shown as before').toBe(false);
		}
	});
});

// ---------------------------------------------------------------------------
// 網羅の穴: 作れた直後に一覧を読み直す
// ---------------------------------------------------------------------------

describe('契約7・(b): 作れた直後に Sessions のパネルの一覧を読み直す(定期の読みを待たずに新しい行が出る)', () => {
	test("try の中、invoke('tmux_new_session') の後の一番外側で sessionsPanel?.refreshSessions() を呼ぶ(手元でも ssh の root でも)", () => {
		const body = createSessionBody()!;
		const { tryBlock } = tryAndCatch(body);
		const end = invokeEnd(tryBlock);
		expect(end, "createSession awaits invoke('tmux_new_session', …) in the try").toBeGreaterThanOrEqual(0);
		const after = tryBlock.slice(end);
		const m = /sessionsPanel\s*\??\.\s*refreshSessions\(\s*\)/.exec(after);
		expect(m, 'createSession reads the list again after the session is made').not.toBeNull();
		const at = end + (m!.index ?? 0);
		// 一番外側: try の `{` の 1 段だけの中(if の分岐の `{…}` の中でない)。
		let depth = 0;
		let quote: string | null = null;
		for (let i = 0; i < at; i++) {
			const c = tryBlock[i] as string;
			if (quote) {
				if (c === '\\') i++;
				else if (c === quote) quote = null;
				continue;
			}
			if (c === "'" || c === '"' || c === '`') quote = c;
			else if (c === '(' || c === '{' || c === '[') depth++;
			else if (c === ')' || c === '}' || c === ']') depth--;
		}
		expect(depth, 'refreshSessions() is not inside a branch of the try').toBe(1);
		const lead = tryBlock.slice(Math.max(tryBlock.lastIndexOf(';', at), tryBlock.lastIndexOf('{', at), tryBlock.lastIndexOf('}', at)) + 1, at);
		expect(lead, 'refreshSessions() is not the body of a brace-less if / else').not.toMatch(/\b(?:if|else)\b/);
	});
});
