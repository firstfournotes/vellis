/**
 * Issue #1040 の受け入れテスト(呼ぶ側・文書の窓)— 文書の窓の `src/routes/+page.svelte` が `<MachinesSheet onSetRemoteHosts={…}>` に渡す
 * 関数が、`agents_set_remote_hosts` の Promise を返し、失敗したら command のエラーで reject すること(契約 C4。unit プロジェクト)。
 * +page.svelte を JSDOM にマウントする土台が無いので、`reload-state.issue1001.page-wiring.acceptance.test.ts` と同じ流儀で、ページの関数を
 * TypeScript の構文木で取り出し、`invoke` だけを作り物にしたサンドボックスの中で動かす。
 * 部品の振る舞いは `src/components/agents/MachinesSheet.issue1040.wiring.test.ts`、Agents の窓は
 * `src/components/agents/AgentsWindow.issue1040.wiring.test.ts`、実機は `tests/e2e/specs/issue1040-gate.e2e.ts`。
 *
 * ## implementer への契約(文書の窓)
 * - `<MachinesSheet … onSetRemoteHosts={X}>` の X(今は `setRemoteHosts`)は、`invoke('agents_set_remote_hosts', { hosts })` の Promise を
 *   返す。成功したら resolve し、失敗したら command のエラー(Tauri が渡す文字列)そのもので reject する
 * - 一覧の読み直し(`agents_ssh_hosts`)は、成功・失敗どちらでも、保存の答えが来てから今までどおり 1 回行う
 * - `console.warn` は残してよい
 * - X はスクリプトの直下の関数(`function 名前(…)`・`const 名前 = (…) => …`)か、属性の中の関数の式。そこから名前でたどれる直下の関数も
 *   一緒に動かす。`invoke` のほかの外の名前(`$state` の変数など)は、何もしない代役になる
 *
 * ## 実装の前に赤になる理由(直す前のコード 3dae63d9 で流して確かめた)
 * 今の `setRemoteHosts` は `void invoke(…).catch(warn).finally(loadSshHosts)` で何も返さない(undefined)ので、3 本とも「Promise を
 * 返す」で赤。
 *
 * ## 判断の記録(test-writer 2026-12-13)
 * - 迷った点: 字面(`return invoke(` など)で縛るか、関数を動かして縛るか。選んだ案: 動かす(reload-state.issue1001 のサンドボックスと
 *   同じ)。理由: `.catch(e => { warn; throw e })`・`async` と `await`・`Promise.reject(e)` を返すなど、同じ意味の書き方を落とさない
 * - 読み直しは `agents_ssh_hosts` の呼び出しで見る(関数の名前 `loadSshHosts` は縛らない)
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { attrOf, markupOf, openingTags, withoutComments } from '$lib/layout/panel-actions-scan.testkit';

const page = () => readFileSync(resolve(__dirname, '../routes/+page.svelte'), 'utf-8');

const WRITE_FAILED = 'Settings file could not be written (Permission denied (os error 13))';
const HOSTS = ['nas', 'gate1040@127.0.0.1:9'];

/** 行コメント・ブロックコメントを同じ長さの空白にする(位置を保つ)。 */
function blankComments(code: string): string {
	const blank = (s: string) => s.replace(/[^\n]/g, ' ');
	return code
		.replace(/\/\*[\s\S]*?\*\//g, blank)
		.replace(/<!--[\s\S]*?-->/g, blank)
		.replace(/(^|[^:'"`\\])\/\/[^\n]*/g, (m, pre: string) => pre + blank(m.slice(pre.length)));
}

/** `<MachinesSheet …>` に渡す `onSetRemoteHosts` の式(`{onSetRemoteHosts}` の省略形はその名前)。 */
function onSetRemoteHostsExpression(src: string): string {
	const [tag] = openingTags(markupOf(withoutComments(src)), 'MachinesSheet');
	expect(tag, 'the document window draws <MachinesSheet> (要件98 契約11)').toBeDefined();
	const attr = attrOf(tag!, 'onSetRemoteHosts');
	if (attr) return attr.trim();
	expect(tag, '<MachinesSheet> gets onSetRemoteHosts').toMatch(/\{\s*onSetRemoteHosts\s*\}/);
	return 'onSetRemoteHosts';
}

/** スクリプトの直下の関数(`function 名前` と `const 名前 = (…) => …`)のソース。 */
function pageFunctions(src: string): Map<string, string> {
	const script = /<script lang="ts">([\s\S]*?)<\/script>/.exec(src);
	expect(script, '+page.svelte must have a <script lang="ts"> block').not.toBeNull();
	const sf = ts.createSourceFile('page.ts', script![1], ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
	const functions = new Map<string, string>();
	for (const st of sf.statements) {
		if (ts.isFunctionDeclaration(st) && st.name) functions.set(st.name.text, st.getText(sf));
		else if (ts.isVariableStatement(st)) {
			for (const d of st.declarationList.declarations) {
				if (ts.isIdentifier(d.name) && d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer))) {
					functions.set(d.name.text, `const ${d.name.text} = ${d.initializer.getText(sf)};`);
				}
			}
		}
	}
	return functions;
}

/** `seed` のソースから名前でたどれる、スクリプトの直下の関数。 */
function reachable(functions: Map<string, string>, seed: string): string[] {
	const out: string[] = [];
	const queue = [seed];
	while (queue.length > 0) {
		const text = blankComments(queue.pop()!);
		for (const [name] of text.matchAll(/(?<![.\w$])[A-Za-z_$][\w$]*/g)) {
			if (out.includes(name) || !functions.has(name)) continue;
			out.push(name);
			queue.push(functions.get(name)!);
		}
	}
	return out;
}

/** 何を読んでも・呼んでも自分を返す、何もしない代役(await しても止まらない)。 */
function inert(): unknown {
	const self: unknown = new Proxy(function () {}, {
		get: (_t, key) => (key === 'then' ? undefined : key === Symbol.toPrimitive ? () => '' : typeof key === 'symbol' ? undefined : self),
		apply: () => self,
		construct: () => self as object,
	});
	return self;
}

interface Pending {
	resolve: (value: unknown) => void;
	reject: (reason: unknown) => void;
}

interface Sandbox {
	/** ページが `onSetRemoteHosts` に渡す関数。 */
	set: (hosts: string[]) => unknown;
	/** 呼ばれた command(順に)。 */
	commands: Array<{ cmd: string; args: unknown }>;
	/** 答えを待っている `agents_set_remote_hosts`。 */
	pendingSaves: Pending[];
}

/** ページから取り出して JS にした `onSetRemoteHosts` とその関数(ページは変わらないので、読むのは 1 回)。 */
let compiled: { expr: string; included: string[]; js: string } | undefined;
function compilePage(): { expr: string; included: string[]; js: string } {
	if (compiled) return compiled;
	const src = page();
	const expr = onSetRemoteHostsExpression(src);
	const functions = pageFunctions(src);
	const included = reachable(functions, expr);
	const source = ['function __page() {', ...included.map((name) => functions.get(name)!), `const __set = ${expr};`, 'return __set;', '}'].join('\n');
	const js = ts.transpileModule(source, {
		compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, removeComments: true },
	}).outputText;
	compiled = { expr, included, js };
	return compiled;
}

function sandbox(): Sandbox {
	const { expr, included, js } = compilePage();
	const commands: Sandbox['commands'] = [];
	const pendingSaves: Pending[] = [];
	const known: Record<string, unknown> = {
		invoke: (cmd: string, args?: unknown) => {
			commands.push({ cmd, args });
			if (cmd === 'agents_set_remote_hosts') {
				return new Promise((resolve, reject) => pendingSaves.push({ resolve, reject }));
			}
			if (cmd === 'agents_ssh_hosts') return Promise.resolve({ config_hosts: [], selected: [], warnings: [] });
			return Promise.resolve(undefined);
		},
		console: { warn: () => {}, error: () => {}, log: () => {}, info: () => {}, debug: () => {} },
		untrack: (fn: () => unknown) => fn(),
	};
	const scope = new Proxy(known, {
		has: (_t, key) => typeof key === 'string',
		get: (t, key) => {
			if (typeof key !== 'string') return undefined;
			if (key in t) return t[key];
			if (key in globalThis) return (globalThis as unknown as Record<string, unknown>)[key];
			return inert();
		},
		set: (t, key, value) => {
			if (typeof key === 'string') t[key] = value;
			return true;
		},
	});
	let set: (hosts: string[]) => unknown;
	try {
		const load = new Function('__scope', `with (__scope) {\n${js}\nreturn __page();\n}`) as unknown as (s: object) => (hosts: string[]) => unknown;
		set = load(scope);
	} catch (err) {
		throw new Error(`could not load +page.svelte's onSetRemoteHosts (${expr}; functions ${included.join(', ')}) into the sandbox: ${String(err)}`);
	}
	expect(typeof set, `onSetRemoteHosts (${expr}) is a function`).toBe('function');
	return { set, commands, pendingSaves };
}

const settle = async () => {
	for (let i = 0; i < 3; i++) {
		for (let j = 0; j < 8; j++) await Promise.resolve();
		await new Promise<void>((r) => setTimeout(r, 0));
	}
};

type Outcome = { state: 'pending' } | { state: 'resolved'; value: unknown } | { state: 'rejected'; reason: unknown };

/** 返り値が Promise(then を持つ)であることを確かめ、その行く末を見張る。 */
function watch(returned: unknown): () => Outcome {
	expect(
		returned !== null && (typeof returned === 'object' || typeof returned === 'function') && typeof (returned as { then?: unknown }).then === 'function',
		`onSetRemoteHosts returns the Promise of agents_set_remote_hosts (got ${String(returned)})`,
	).toBe(true);
	let outcome: Outcome = { state: 'pending' };
	(returned as PromiseLike<unknown>).then(
		(value) => {
			outcome = { state: 'resolved', value };
		},
		(reason) => {
			outcome = { state: 'rejected', reason };
		},
	);
	return () => outcome;
}

describe('Issue #1040 C4: 文書の窓(+page.svelte)の onSetRemoteHosts は agents_set_remote_hosts の Promise を返す', () => {
	test('保存の答えが来るまで Promise は終わらず、一覧も読み直さない。成功したら resolve し、一覧を 1 回読み直す', async () => {
		const s = sandbox();
		const outcome = watch(s.set([...HOSTS]));
		await settle();
		expect(s.commands.map((c) => c.cmd), 'only the save is asked while it is pending').toEqual(['agents_set_remote_hosts']);
		expect(s.commands[0]!.args).toEqual({ hosts: HOSTS });
		expect(outcome().state).toBe('pending');

		s.pendingSaves[0]!.resolve(HOSTS);
		await settle();
		expect(outcome().state, 'the Promise resolves after a successful save').toBe('resolved');
		expect(s.commands.filter((c) => c.cmd === 'agents_ssh_hosts'), 'the list is read again once').toHaveLength(1);
	});

	test("保存に失敗したら、Promise は command のエラー(文字列)そのもので reject する。一覧は 1 回読み直す", async () => {
		const s = sandbox();
		const outcome = watch(s.set([...HOSTS]));
		await settle();
		s.pendingSaves[0]!.reject(WRITE_FAILED);
		await settle();
		const o = outcome();
		expect(o.state, 'the Promise rejects after a failed save').toBe('rejected');
		expect(o.state === 'rejected' ? o.reason : undefined, "the reason is the command's error as it came").toBe(WRITE_FAILED);
		expect(s.commands.filter((c) => c.cmd === 'agents_ssh_hosts'), 'the list is read again once after the failure too').toHaveLength(1);
	});

	test('保存の command と引数は今までどおり(agents_set_remote_hosts・{ hosts })で、1 回だけ呼ぶ', async () => {
		const s = sandbox();
		const outcome = watch(s.set(['mac-mini']));
		await settle();
		s.pendingSaves[0]!.resolve(['mac-mini']);
		await settle();
		expect(outcome().state).toBe('resolved');
		expect(s.commands.filter((c) => c.cmd === 'agents_set_remote_hosts')).toEqual([{ cmd: 'agents_set_remote_hosts', args: { hosts: ['mac-mini'] } }]);
	});
});
