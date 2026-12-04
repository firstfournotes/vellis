/**
 * 要件92 第3段a の受け入れテスト(docs/requirements/req-92.md 契約20・契約14 の 2)— reviewer の照合 P1-2 (b)・P3-5 の当て直しの側
 * (rv-92-3a-report §5)。unit プロジェクト・`+page.svelte` のソース走査(group-tree.page-wiring.acceptance.test.ts の家風)
 *
 * P1-2 (b): 表のタブへ戻って面が置き直されたとき、ページの effect(`windowState.takeDraft(face.uri)` → `face.applyMerge`)が、**面が dirty
 * (= unmount されず生きていて、鍵でフォーカスを移した後に打った文字を持つ)でも古い下書きで上書きする**。面の方が新しいときは上書きしない。
 * P3-5: タブを別のグループへ移すと、控え(P1-1 の直しで残る)を当て直す側(`pendingTabRestore` の effect)が `activeTabId` の変化でしか
 * 動かないので、スクロール位置が戻らない。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-03)
 * - 下書きの戻しの effect(`+page.svelte` の `windowState.takeDraft(face.uri)` を呼ぶ `$effect`)は、`face.dirty` を見て、**dirty なら
 *   `applyMerge` を呼ばない**(下書きは取って捨てる=面の方が新しい。`externalRemoved` の印は戻す)。dirty でない面(作り直された面)には今までどおり
 *   `applyMerge(draft.text, draft.base)`
 * - 当て直しの effect(`pendingTabRestore = …` を代入する `$effect`)は、今のタブの id に加えて**その所属グループ(`workspace.state.focused`)**を
 *   見て、所属が変わったときも `pendingTabRestore` を入れる(`shown` は「別のグループで表のまま描かれていた」の判定のまま)
 *
 * ## 判断の記録(test-writer 2026-12-03・推奨で進めた)
 * - どちらも +page.svelte の effect の中の規則なので、JSDOM の振る舞いでは判定できず**ソース走査**にした(ページ全体はマウントできない)。
 *   代案=戻しの規則を `$lib` の純関数(`planDraftRestore(face, draft) → 'apply' | 'drop'`)に出して単体で判定する。implementer がそう作れば
 *   走査の `face.dirty` の字面は関数の中に移るので、本テストはその関数の本文も読む(`+page.svelte` に無ければ import 先を 1 段たどる)
 *
 * ## 実装前の見立て(赤の理由)
 * - 戻しの effect に `face.dirty` が無い(`face.text() !== draft.text` で無条件に applyMerge)→ 赤
 * - 当て直しの effect が `workspace.activeTabId` と `workspace.state.groups` だけを読む(`focused` を読まない)→ 赤
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const REPO_ROOT = resolve(__dirname, '../../..');
const read = (rel: string) => readFileSync(resolve(REPO_ROOT, rel), 'utf-8');
const strip = (src: string) =>
	src
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/(^|[^:'"`])\/\/[^\n]*/gm, '$1');
const page = () => strip(read('src/routes/+page.svelte'));

/** `needle` を含む `$effect(() => {` … `});` の本文(括弧の対応で読む)。無ければ null。 */
function effectContaining(src: string, needle: string): string | null {
	let from = 0;
	for (;;) {
		const at = src.indexOf('$effect(', from);
		if (at < 0) return null;
		const open = src.indexOf('{', at);
		let depth = 0;
		let end = -1;
		for (let i = open; i < src.length; i++) {
			if (src[i] === '{') depth++;
			else if (src[i] === '}' && --depth === 0) {
				end = i;
				break;
			}
		}
		if (end < 0) return null;
		const body = src.slice(open, end + 1);
		if (body.includes(needle)) return body;
		from = end;
	}
}

/** `name` の関数の本文(+page.svelte に無ければ `$lib` の import 先を 1 段たどる)。 */
function functionBodyAnywhere(src: string, name: string): string {
	const local = functionBody(src, name);
	if (local) return local;
	const imp = new RegExp(`import\\s*\\{[^}]*\\b${name}\\b[^}]*\\}\\s*from\\s*'\\$lib\\/([^']+)'`).exec(src);
	if (!imp) return '';
	const mod = strip(read(`src/lib/${imp[1]}.ts`));
	return functionBody(mod, name);
}
function functionBody(src: string, name: string): string {
	const at = src.search(new RegExp(`(?:export\\s+)?(?:async\\s+)?function\\s+${name}\\s*\\(`));
	if (at < 0) return '';
	const open = src.indexOf('{', src.indexOf(')', at));
	let depth = 0;
	for (let i = open; i < src.length; i++) {
		if (src[i] === '{') depth++;
		else if (src[i] === '}' && --depth === 0) return src.slice(open, i + 1);
	}
	return '';
}

describe('P1-2 (b)・契約20: 下書きの戻しは、面が dirty(面の方が新しい)なら上書きしない', () => {
	test("+page.svelte の takeDraft の effect(か、そこから呼ぶ関数)は face.dirty を見て applyMerge を分ける", () => {
		const src = page();
		const body = effectContaining(src, 'takeDraft(');
		expect(body, 'the page has an effect that takes the draft back into the face').not.toBeNull();
		let text = body!;
		// effect が規則を関数に出しているなら、その本文も読む。
		for (const m of text.matchAll(/\b([A-Za-z_$][\w$]*)\s*\(/g)) {
			if (['if', 'untrack', 'takeDraft', 'applyMerge', 'hasOwn', 'text', 'baseText'].includes(m[1])) continue;
			text += functionBodyAnywhere(src, m[1]);
		}
		expect(text).toMatch(/\bapplyMerge\(/);
		expect(text, 'the restore looks at face.dirty before overwriting').toMatch(/\b(face|handle|editor)\.dirty\b/);
		// dirty の判定が applyMerge より前にある。
		const dirtyAt = text.search(/\b(face|handle|editor)\.dirty\b/);
		const mergeAt = text.indexOf('applyMerge(');
		expect(dirtyAt).toBeLessThan(mergeAt);
	});
});

describe('P3-5・契約14 の 2: 当て直し(pendingTabRestore)は、今のタブの所属グループが変わったときも動く', () => {
	test('pendingTabRestore を入れる effect は workspace.state.focused(所属グループ)も読む', () => {
		const src = page();
		const body = effectContaining(src, 'pendingTabRestore = ');
		expect(body, 'the page has an effect that arms pendingTabRestore').not.toBeNull();
		expect(body!).toMatch(/workspace\.activeTabId/);
		expect(body!, 'the effect tracks the group the active tab belongs to').toMatch(/workspace\.state\.focused|groupOfTabId\(/);
	});
});
