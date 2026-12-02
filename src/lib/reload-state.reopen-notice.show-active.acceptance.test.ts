/**
 * 要件#10 追補a 契約1「知らせは 1 回」の配線の番人(docs/requirements/req-10.md「追補a」= Issue #382)
 * — 要件92 契約19(タブの集合の復元)が入ったあとの +page.svelte の起動処理を走査する。
 *
 * ## 何を固定するか
 * reload の復元で root は戻せたが今の文書を開き直せなかったとき(`restoreSnapshot` が
 * `{ ok: true, document: null }` を返し `onOpenFailed` を呼んだとき)、+page.svelte は
 * **`workspace.showActive()` を呼ばない**。呼ぶと `#showActive`(src/stores/workspace.svelte.ts)が
 * 同じ URI をもう一度 `open_document` して失敗し、`alert(openFileFailedMessage(err))` を出すので、
 * `open_document` が 2 回・知らせが 2 回になる(CI run 46800115270 の req10a gate 1:
 * captured に open_document が 2 件・dialogs に alert が 2 件)。これは追補a 契約1 の後退。
 *
 * スナップショットの docUri が null(文書なしで保存された窓)のときは、今までどおり
 * `workspace.showActive()` を呼ぶ(要件92 契約19: 戻したタブの集合の表のタブの文書を開く)。
 *
 * ## 受け付ける形(implementer はこれに従う)
 * 復元の分岐(`if (… restored?.ok …) { … }`)の中の `workspace.showActive(` は 1 か所で、それを直接囲む
 * `if (…)` の条件が `snapshot.docUri` が null であることを言う(`snapshot.docUri === null` /
 * `snapshot.docUri == null` / `!snapshot.docUri`)。推奨の形:
 *
 * ```ts
 * if (restored.document) windowState.setDocument(restored.document);
 * else if (snapshot.docUri === null) void workspace.showActive();
 * ```
 *
 * `if (restored.document) … else void workspace.showActive();`(今の形)は、docUri があって開けなかった
 * ときにも showActive に進むので赤。
 *
 * ## 判断の記録(2026-12-02・test-writer・オーケストレーターが req-10.md / req-92.md に転記)
 * - 迷った点: docUri があって開き直せなかったとき、表のタブの文書を別の経路で開き直すか(showActive を
 *   呼ぶ=2 回目の知らせ)、何もしないか。
 * - 選んだ案: 何もしない(showActive を呼ばない)。root は戻ったまま文書だけ閉じた状態(追補a 3 の
 *   「失敗の粒度」)に留まる。知らせは restoreSnapshot の `onOpenFailed` 経由の 1 回だけ。
 * - 理由: 追補a 契約1 は知らせの回数を 1 回と定めている。開き直しの再試行は同じ失敗を繰り返すだけで、
 *   利用者に新しい情報を与えない。
 *
 * ## 実装前の見立て(赤の理由)
 * - 「showActive を囲む if の条件が snapshot.docUri を見る」「bare else で showActive に落ちない」の 2 件が
 *   今の +page.svelte(`else void workspace.showActive();`)で赤。残り 2 件(showActive が 1 か所残る・
 *   setDocument が残る)は今も緑の否定形の守り(直すときに消してしまわないため)。
 *
 * ## 判定しないもの
 * - `restoreSnapshot` 自体が `onOpenFailed` を 1 回呼ぶこと → reload-state.reopen-notice.acceptance.test.ts
 * - 実機で alert が 1 回 → tests/e2e/specs/req10a-reload-notice-gate.e2e.ts gate 1
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const page = () => readFileSync(resolve(__dirname, '../routes/+page.svelte'), 'utf-8');

/** `openIdx`(`(` / `{` の位置)から対応する閉じ括弧までの中身(括弧を含む)。 */
function balanced(code: string, openIdx: number): string {
	const open = code[openIdx];
	if (open !== '(' && open !== '{') throw new Error(`expected "(" or "{" at ${openIdx}, got ${JSON.stringify(open)}`);
	let depth = 0;
	for (let i = openIdx; i < code.length; i++) {
		const c = code[i];
		if (c === '(' || c === '{' || c === '[') depth++;
		else if (c === ')' || c === '}' || c === ']') {
			depth--;
			if (depth === 0) return code.slice(openIdx, i + 1);
		}
	}
	throw new Error(`unbalanced bracket starting at ${openIdx}`);
}

/**
 * 復元の分岐の本体: `await restoreSnapshot(…)` の後ろで最初に来る `if (… restored?.ok …) {` の `{ … }`。
 * 要件92 契約19 の `restoreWorkspace()` と文書の反映はこの中にある。
 */
function restoreBranch(src: string): string {
	const callAt = /\bawait\s+restoreSnapshot\b/.exec(src)?.index ?? -1;
	expect(callAt, 'the startup must await restoreSnapshot(…) (要件#10)').toBeGreaterThan(-1);
	const re = /\bif\s*\(([^)]*\brestored\??\.ok\b[^)]*)\)\s*\{/g;
	re.lastIndex = callAt;
	const m = re.exec(src);
	expect(m, 'the restore branch `if (… restored?.ok …) {` must follow the restoreSnapshot call').not.toBeNull();
	const openIdx = m!.index + m![0].length - 1;
	const body = balanced(src, openIdx);
	expect(body, 'the restore branch must restore the tab set (要件92 契約19)').toMatch(/\brestoreWorkspace\s*\(/);
	return body;
}

/** 分岐の中の `workspace.showActive(` の位置(すべて)。 */
function showActiveCalls(branch: string): number[] {
	return [...branch.matchAll(/\bworkspace\.showActive\s*\(/g)].map((m) => m.index ?? -1);
}

/**
 * `callIdx` を直接囲む `if (…)` の条件と、その条件の閉じ括弧から呼び出しまでの間の文。
 * 無ければ null(= if の外で無条件に呼んでいる)。
 */
function enclosingIf(branch: string, callIdx: number): { condition: string; between: string } | null {
	const before = branch.slice(0, callIdx);
	const ifAt = before.search(/\bif\s*\((?![\s\S]*\bif\s*\()/);
	if (ifAt === -1) return null;
	const parenAt = branch.indexOf('(', ifAt);
	const condition = balanced(branch, parenAt);
	const between = branch.slice(parenAt + condition.length, callIdx);
	return { condition, between };
}

const DOC_URI_IS_NULL = /\bsnapshot\.docUri\s*===?\s*null\b|!\s*snapshot\.docUri\b/;

describe('AC-10-追a 契約1(ソース走査): 復元で文書を開き直せなかったとき +page.svelte は workspace.showActive() を呼ばない(知らせは 1 回)', () => {
	test('復元の分岐の workspace.showActive() は、snapshot.docUri が null のときだけ(直接囲む if の条件がそれを言う)', () => {
		const branch = restoreBranch(page());
		const calls = showActiveCalls(branch);
		expect(calls.length, 'the restore branch must still open the active tab for a window saved without a document').toBeGreaterThan(0);
		for (const callIdx of calls) {
			const guard = enclosingIf(branch, callIdx);
			expect(guard, 'workspace.showActive() must sit under an if (…) in the restore branch').not.toBeNull();
			expect(
				guard!.condition,
				`the if (…) around workspace.showActive() must test snapshot.docUri for null (got ${guard!.condition}); otherwise a document that failed to reopen is opened again and the notice shows twice (要件#10 追補a 契約1)`,
			).toMatch(DOC_URI_IS_NULL);
			// The call must be in that if's then-branch, not in an else after it.
			expect(guard!.between, 'workspace.showActive() must be the then-branch of the docUri===null test, not its else').not.toMatch(/\belse\b/);
		}
	});

	test('`if (restored.document) … else workspace.showActive()` の形(bare else)で showActive に落ちない', () => {
		const branch = restoreBranch(page());
		// `else void workspace.showActive()` / `else { void workspace.showActive() }` / `else workspace.showActive()`
		expect(branch).not.toMatch(/\belse\s*\{?\s*(?:void\s+)?workspace\.showActive\s*\(/);
	});

	// --- 否定形の守り(今も緑): 直すときに showActive や setDocument を消してしまわない ---

	test('docUri が null の窓(文書なしで保存)のために workspace.showActive() は 1 か所残る(要件92 契約19)', () => {
		const branch = restoreBranch(page());
		expect(showActiveCalls(branch)).toHaveLength(1);
	});

	test('開き直せた文書は windowState.setDocument(restored.document) で画面へ(不変)', () => {
		const branch = restoreBranch(page());
		expect(branch).toMatch(/\bif\s*\(\s*restored\.document\s*\)\s*windowState\.setDocument\(\s*restored\.document\s*\)/);
	});
});
