/**
 * Issue #1001(要件98 の試用 7)の仕上げのレビューを受けた起動の復元の配線の番人 — +page.svelte の起動処理を走査する
 * (+page.svelte を JSDOM にマウントする土台が無い。reload-state.reopen-notice.show-active・terminal-tabs.page-wiring と同じ流儀)。
 *
 * ## 何を固定するか(オーケストレーターの決定 2026-12-13。/code-review の指摘を受けて周回1 の直し方を絞る)
 * reload の前のタブの集合(要件92 契約19。`restoreWorkspace()`)を、reload の前の root(要件10。`restoreSnapshot`)を戻せなかったときに
 * 戻すかどうか:
 * - (A) init_window は通ったが `restoreSnapshot` が失敗した分岐では、**履歴の選択画面(Dashboard)を出すときだけ**タブの集合を戻す
 *   (`shouldShowRootPicker(init.needs_root_selection, snapshot, false)` が真=`init.needs_root_selection` が真のとき)。出さない窓
 *   (起動時引数の root や文書がある窓)では戻さない — 戻すと、起動時の文書が戻したタブを置き換える・表の文書タブが空になる
 * - (B) init_window 自体が失敗した分岐(`windowInit.kind === 'failed'`=起動時引数の root がオフラインの ssh など。履歴の選択画面を出す)
 *   でも、reload のスナップショット(`loadSnapshot()`)があればタブの集合を戻す
 * - (C) Move Tab to New Window の `init.web_url` は、タブの集合を戻さなかったときだけ開く(今のまま)
 * - reviewer の勧め: kept の snippet の中で、Dashboard の間に偽になる値(`tabsCovered`=`$derived(rootPicker.open)`・それから作った
 *   `{@const isFrontUncovered = …}`)は、tmux と claude-attach の部品の `front=` の値にしか現れない。`{#if}`・`{#key}`・`{#await}`・
 *   `{#each}` の式に出ると、Dashboard を開いただけで部品が外れる(terminal-tabs.page-wiring「Dashboard の間に TerminalView を外さない」)
 *
 * ## 受け付ける形(字面の縛りは最小。意味で見る)
 * 起動処理(`const windowInit = await initWindowOrPicker` から `startupSettled = true` まで。コメントは除く)を走査し、`restoreWorkspace(` の
 * 呼び出しごとに「守り」= その文の呼び出しより前の部分(三項の条件・`&&` の左)+ 呼び出しを then 側に含む `if (…)` の条件 を集め、
 * 守りに出る名前は、その呼び出しより前の `const|let|var 名前 = …;`・`名前 = …;` の右辺で 2 段まで開いて見る。
 * - (A) 失敗の分岐(`if (… restored?.ok …) { … }` の then 側の外)の `restoreWorkspace(` は 1 つ以上あり、どれも開いた守りに
 *   `shouldShowRootPicker(` か `needs_root_selection` が(`!` を付けずに)出て、スナップショット(`snapshot`/`loadSnapshot`)も出る。
 *   推奨の形: `const tabsRestored = snapshot && shouldShowRootPicker(init.needs_root_selection, snapshot, false) ? restoreWorkspace() : false;`
 * - (B) `if (windowInit.kind === 'failed') { … }` の then 側に `restoreWorkspace(` が 1 つ以上あり、どれも開いた守りに `loadSnapshot(` が出る。
 *   その分岐では `workspace.showActive(` を呼ばない(root の無い窓で文書を開こうとして失敗の知らせを出さない=周回1 の (A) と同じ約束)
 * - (C) `newWebTab(…web_url…)` は復元できた分岐の then 側に無く、守りに `init.web_url` と、`restoreWorkspace(` の結果を代入した名前の
 *   否定(`!名前` / `名前 === false`)が出る
 *
 * ## 判断の記録(test-writer 2026-12-13・オーケストレーターが Issue #1001 のコメントに転記)
 * - 迷った点: (A) の条件を `shouldShowRootPicker(…)` の呼び出しに縛るか。選んだ案: `shouldShowRootPicker(` か `needs_root_selection` の
 *   どちらでもよい(失敗の分岐では rootRestored が偽なので、`shouldShowRootPicker(init.needs_root_selection, snapshot, false)` と
 *   `init.needs_root_selection` は同じ値)。名前を挟んだ形(`const showPicker = shouldShowRootPicker(…)`)も開いて見る。
 *   理由: 意味が同じ書き方を字面で落とさない(依頼「字面の縛りは最小に」)
 * - 迷った点: (B) で showActive を呼ばないことまで縛るか。選んだ案: 縛る(今も緑の否定形の守り)。理由: init_window が失敗した窓には root が
 *   無く、表のタブの文書を開くと必ず失敗して知らせが出る(要件10 追補a の「知らせは 1 回」・周回1 の (A) の注記と同じ理由)
 * - 迷った点: kept の snippet の「Dashboard の間に偽になる値」をどう見つけるか。選んだ案: スクリプトの `const X = $derived(…)` /
 *   `$derived.by(…)` と snippet の `{@const X = …}` のうち、式が `rootPicker.open` かそれらの名前を読むものを固定点まで集める(名前は縛らない)
 *
 * ## 実装前の見立て(今のコード db7b2c51 での赤/緑)
 * - (A) 赤: 失敗の分岐の守りが `snapshot ?` だけで、履歴の選択画面の条件が無い
 * - (B) 赤: init_window の失敗の分岐に `restoreWorkspace(` が無い。(B) の showActive の否定形は緑
 * - (C)・kept の snippet の 3 件は緑(今の形を直すときに崩さないための守り)
 *
 * ## 2 回目の /code-review(2026-12-13)を受けて足したもの((D)・(E)。オーケストレーターの決定)
 * - (D)= 指摘 A: restoreSnapshot が失敗した分岐で、履歴の選択画面を出す窓のためにタブの集合を戻したとき(`restoreWorkspace()` の
 *   結果が真)は、reload のスナップショット(`vellis.reload-state`)を消さない(`clearSnapshot()` を呼ばない)。消すと、オフラインの
 *   まま 2 回目の reload で `loadSnapshot()` が null になり、タブの集合を戻す条件((A) の `snapshot`)が偽になって、空のタブ 1 つで
 *   始まる(root を選び直すと、保存の effect がその空の集合で `vellis.workspace` を上書きする)。戻さなかったときは今までどおり消す
 * - (E)= 指摘 B: 起動の復元で、表のタブの文書を開かずにタブの集合を戻したとき(init_window の失敗の分岐・restoreSnapshot の失敗の
 *   分岐)は、印(真偽の変数。例 `frontTabPending`)を立てる。root を開いて Dashboard が閉じたとき(Dashboard の onOpened・
 *   Select Folder…・Open…・File ▸ Open… / Open Folder…)に、印が立っていれば `workspace.showActive()` を 1 回呼んで印を下ろす。
 *   文書を渡されて開いたとき(`workspace.openDocument(doc, 'replace')` が表のタブに文書を入れる)は、印を下ろすだけで showActive は
 *   呼ばない(呼ぶと、前の文書の読み込みが後から届いて、置き換えた表のタブに前の文書が入りうる)。立てないままだと、表の文書の
 *   タブは誰も開かず(TabContent が自分で開くのはフォーカス中でない pane だけ)、Dashboard が閉じたあと空のまま残る
 *
 * ### (D) の受け付ける形
 * 失敗の分岐(init_window が通った側の、復元できた分岐の外)の `clearSnapshot(` は 1 つ以上残り、どれも守り(その文の呼び出しより前・
 * then 側に含む `if` の条件・else 側に含む `if` の条件の否定)に、`restoreWorkspace(` の結果を代入した名前の否定(`!名前`・`!(名前)`・
 * `名前 === false`)が出る。推奨の形(`const tabsRestored = …` の後に置く): `if (snapshot && !tabsRestored) clearSnapshot();`
 * (`if (tabsRestored) { … } else if (snapshot) clearSnapshot();` も通る)。init_window の失敗の分岐と復元できた分岐では呼ばない(今のまま)
 *
 * ### (E) の受け付ける形
 * - 印は +page.svelte のスクリプトの `let 名前 = false;`(`$state(false)`・`: boolean` も可。名前は縛らない。起動処理の外で宣言する)。
 *   起動処理の中で、init_window の失敗の分岐と restoreSnapshot の失敗の分岐の両方で、`false` でない値を直接代入する(関数を
 *   挟まない)。代入の守り(名前は 2 段まで開く)と右辺に、init_window の失敗の分岐では `restoreWorkspace(` か `loadSnapshot(`、
 *   restoreSnapshot の失敗の分岐では `restoreWorkspace(`(か履歴の選択画面の条件)が出る。復元できた分岐では立てない。
 *   推奨の形: `if (loadSnapshot()) frontTabPending = restoreWorkspace();` と `frontTabPending = tabsRestored;`
 * - Dashboard が閉じるときの振る舞いは、+page.svelte の関数をそのまま動かして確かめる(関数を別のファイルに切り出さなくてよい)。
 *   スクリプトの直下の関数(`applyRoot`・`handleDashboardOpened`・`closeDashboard`・`selectFolderFromPicker`・
 *   `openFileFromDashboard` と、そこから名前でたどれる直下の関数)と `registerMenuOpenListeners(…)` に渡すハンドラを TypeScript の
 *   構文木で取り出し、`rootPicker` と印だけを本物の変数にして、ほかの名前(`windowState`・`workspace`・`runMenuOpen`・
 *   `pickFolderAndSetRoot` など)は呼び出しを記録する代役にしたサンドボックスの中で呼ぶ。印を扱う補助の関数を足すなら、
 *   スクリプトの直下の `function 名前(…)` か `const 名前 = (…) => …` にする(`$effect` の中に置くと、ここからは呼べない)
 *
 * ### 判断の記録(test-writer 2026-12-13 3 回目・オーケストレーターが Issue #1001 のコメントに転記)
 * - 迷った点: (D) の守りを `restoreWorkspace()` の結果の否定に縛るか、履歴の選択画面の条件の否定でもよいとするか。選んだ案: 結果の
 *   否定に縛る。理由: 決定が「戻したとき(tabsRestored が真)は消さない・戻さなかったときは今までどおり消す」で、保存値が無くて
 *   戻せなかった窓は今までどおり消す側に入る
 * - 迷った点: (E) の Dashboard が閉じる側を走査で縛るか。選んだ案: 走査でなく、関数を動かして呼び出しの回数で見る。理由: 「印が
 *   立っていれば 1 回・文書を渡されたら呼ばない」は、applyRoot に引数を足す形・補助の関数にする形・呼ぶ側で印を下ろす形のどれでも
 *   書け、字面で縛ると意味が同じ書き方を落とす(依頼「字面の縛りは最小に」「関数を切り出さずに確かめられる形」)
 * - 迷った点: (E) で確かめる道。選んだ案: ページの `applyRoot` を呼ぶ 4 つの道すべて(Dashboard の onOpened・Select Folder…・
 *   Open…・File メニューの購読)。理由: どの道でも Dashboard は閉じ、表の文書のタブは空のまま残る(レビューの例は履歴の見出しだけ)
 * - 迷った点: 表のタブが文書でないタブ(tmux など)のとき。選んだ案: ここでは縛らない。理由: `workspace.showActive()` は文書でない
 *   タブでは `windowState.clearDocument()` をして戻るだけで、文書を開かず知らせも出さない(src/stores/workspace.svelte.ts の
 *   `#showActive`。印が立つ窓は起動時の文書を持たないので、消す文書も無い)。ページ側で表のタブの種類を見分ける必要は無い
 *
 * ### 実装前の見立て(今のコード 984b3c31 での赤/緑)
 * - (D) 赤: 失敗の分岐の `if (snapshot) clearSnapshot();` が、タブの集合を戻す前に無条件で消す。(D) の「ほかの分岐では呼ばない」は緑
 * - (E) 赤 8 件: 印が無い(起動処理の 2 つの分岐で立てる真偽の変数が見つからない)。印を要るテスト(立てる 1 件・1 回だけ呼ぶ 4 つの道・
 *   文書を渡されたら呼ばない 3 つの道)が赤。「印が立っていなければ呼ばない」の 4 つの道は緑(今の振る舞いの守り。サンドボックスが
 *   今の関数を動かせることも示す)
 *
 * ## 判定しないもの
 * - 実機で、オフラインの ssh の root の窓を reload してタブが残ること → tests/e2e/specs/issue1001-gate.e2e.ts
 * - 実機で、オフラインのまま 2 回 reload してもタブの集合が残ること((D))・root を開き直したら表の文書のタブに中身が出ること((E))
 *   → 同じ spec の G3d
 * - `restoreWorkspace` 自体(保存値の読み・workspace.load)→ 要件92 の tabs の受け入れテスト
 * - TerminalView の `front` の振る舞い → src/components/TerminalView.issue1001.wiring.test.ts
 * - `workspace.showActive()` 自体(覚えていない文書を開き直す・文書でないタブでは開かない)→ src/stores/workspace.svelte.ts
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';

const page = () => readFileSync(resolve(__dirname, '../routes/+page.svelte'), 'utf-8');

/** `openIdx`(`(` / `{` / `[`)から対応する閉じ括弧の次の位置まで。 */
function closeOf(code: string, openIdx: number): number {
	const open = code[openIdx];
	if (open !== '(' && open !== '{' && open !== '[') throw new Error(`expected a bracket at ${openIdx}, got ${JSON.stringify(open)}`);
	let depth = 0;
	for (let i = openIdx; i < code.length; i++) {
		const c = code[i];
		if (c === '(' || c === '{' || c === '[') depth++;
		else if (c === ')' || c === '}' || c === ']') {
			depth--;
			if (depth === 0) return i + 1;
		}
	}
	throw new Error(`unbalanced bracket starting at ${openIdx}`);
}

/** 行コメント・ブロックコメントを同じ長さの空白にする(位置を保つ)。文字列の中の `//`(URL)は `:` の後なので残す。 */
function blankComments(code: string): string {
	const blank = (s: string) => s.replace(/[^\n]/g, ' ');
	return code
		.replace(/\/\*[\s\S]*?\*\//g, blank)
		.replace(/<!--[\s\S]*?-->/g, blank)
		.replace(/(^|[^:'"`\\])\/\/[^\n]*/g, (m, pre: string) => pre + blank(m.slice(pre.length)));
}

/** 起動処理: `const windowInit = await initWindowOrPicker` から `startupSettled = true` まで(コメントは空白)。 */
function startupRegion(): string {
	const src = blankComments(page());
	const start = src.search(/\bconst\s+windowInit\s*=\s*await\s+initWindowOrPicker\b/);
	expect(start, 'the startup must call initWindowOrPicker (要件#71 追補b)').toBeGreaterThanOrEqual(0);
	const end = src.indexOf('startupSettled = true', start);
	expect(end, 'the startup must end with startupSettled = true').toBeGreaterThan(start);
	return src.slice(start, end);
}

function skipWs(code: string, i: number): number {
	while (i < code.length && /\s/.test(code[i])) i++;
	return i;
}

/** `i` から始まる 1 文の終わり(次の位置)。`{ … }`・`if (…) … else …`・`…;` を扱う。 */
function statementEnd(code: string, i: number): number {
	i = skipWs(code, i);
	if (code[i] === '{') return closeOf(code, i);
	if (/^if\s*\(/.test(code.slice(i))) {
		const p = code.indexOf('(', i);
		let end = statementEnd(code, closeOf(code, p));
		const j = skipWs(code, end);
		if (/^else\b/.test(code.slice(j))) end = statementEnd(code, j + 4);
		return end;
	}
	let depth = 0;
	for (; i < code.length; i++) {
		const c = code[i];
		if (c === '(' || c === '{' || c === '[') depth++;
		else if (c === ')' || c === '}' || c === ']') {
			if (depth === 0) return i;
			depth--;
		} else if (c === ';' && depth === 0) return i + 1;
	}
	return code.length;
}

type IfStmt = { cond: string; thenStart: number; thenEnd: number; elseStart: number; elseEnd: number };

/** 走査範囲のすべての `if (…)`(then 側と else 側の範囲つき。else が無ければ elseStart = elseEnd = -1)。 */
function ifStatements(code: string): IfStmt[] {
	const out: IfStmt[] = [];
	for (const m of code.matchAll(/\bif\s*\(/g)) {
		const p = (m.index ?? 0) + m[0].length - 1;
		const condEnd = closeOf(code, p);
		const thenStart = skipWs(code, condEnd);
		const thenEnd = statementEnd(code, thenStart);
		const j = skipWs(code, thenEnd);
		let elseStart = -1;
		let elseEnd = -1;
		if (/^else\b/.test(code.slice(j))) {
			elseStart = skipWs(code, j + 4);
			elseEnd = statementEnd(code, elseStart);
		}
		out.push({ cond: code.slice(p + 1, condEnd - 1), thenStart, thenEnd, elseStart, elseEnd });
	}
	return out;
}

const within = (p: number, start: number, end: number) => start >= 0 && p >= start && p < end;

/** 呼び出し位置 `p` の守り: その文の `p` より前の部分 + `p` を then 側に含む `if (…)` の条件。 */
function rawGuard(code: string, p: number): string {
	let s = p - 1;
	while (s >= 0 && !';{}'.includes(code[s])) s--;
	const conds = ifStatements(code)
		.filter((st) => within(p, st.thenStart, st.thenEnd))
		.map((st) => st.cond);
	return [code.slice(s + 1, p), ...conds].join('\n');
}

const KEYWORDS = new Set(['const', 'let', 'var', 'if', 'else', 'true', 'false', 'null', 'undefined', 'await', 'void', 'return', 'typeof', 'new']);

/** 守りに出る名前を、`p` より前の定義・代入の右辺で開く(`depth` 段まで)。 */
function expandGuard(code: string, p: number, guard: string, depth = 2): string {
	let text = guard;
	let frontier = guard;
	const seen = new Set<string>();
	for (let level = 0; level < depth; level++) {
		const added: string[] = [];
		for (const [name] of frontier.matchAll(/(?<![.\w$])[A-Za-z_$][\w$]*/g)) {
			if (KEYWORDS.has(name) || seen.has(name)) continue;
			seen.add(name);
			const re = new RegExp(`(?:\\b(?:const|let|var)\\s+)?(?<![.\\w$])${name.replace(/\$/g, '\\$')}\\s*=(?![=>])`, 'g');
			for (const d of code.matchAll(re)) {
				const at = (d.index ?? 0) + d[0].length;
				if ((d.index ?? 0) >= p) break;
				added.push(code.slice(at, statementEnd(code, at)));
			}
		}
		if (added.length === 0) break;
		frontier = added.join('\n');
		text += '\n' + frontier;
	}
	return text;
}

/** `re` に当たる呼び出しの位置(走査範囲の中)。 */
function callsAt(code: string, re: RegExp): number[] {
	return [...code.matchAll(re)].map((m) => m.index ?? 0);
}

/** init_window の成否の if。then = 失敗の分岐(B)、else = init_window が通った分岐。 */
function windowInitIf(code: string): IfStmt {
	const st = ifStatements(code).find((s) => /\bwindowInit\.kind\s*===\s*['"]failed['"]/.test(s.cond));
	expect(st, "the startup must branch on `windowInit.kind === 'failed'` (要件#71 追補b)").toBeDefined();
	return st!;
}

/** reload の復元が通った分岐(`if (… restored?.ok …)`)。 */
function restoredOkIf(code: string): IfStmt {
	const st = ifStatements(code).find((s) => /\brestored\??\.ok\b/.test(s.cond) && !/!\s*restored/.test(s.cond));
	expect(st, 'the restore branch `if (… restored?.ok …) { … }` must remain (要件#10)').toBeDefined();
	return st!;
}

const RESTORE_WS = /\brestoreWorkspace\s*\(/g;
const PICKER_COND = /\bshouldShowRootPicker\s*\(|\bneeds_root_selection\b/;
const NEGATED_PICKER = /!\s*\(?\s*(?:shouldShowRootPicker\s*\(|(?:init\.)?needs_root_selection\b)/;

describe('Issue #1001 (A): restoreSnapshot が失敗した分岐では、履歴の選択画面を出すときだけタブの集合を戻す', () => {
	test('復元できた分岐の restoreWorkspace() は今までどおり(要件92 契約19)', () => {
		const code = startupRegion();
		const ok = restoredOkIf(code);
		const inOk = callsAt(code, RESTORE_WS).filter((p) => within(p, ok.thenStart, ok.thenEnd));
		expect(inOk.length, 'restoreWorkspace() in the restored branch').toBeGreaterThanOrEqual(1);
	});

	test('失敗の分岐の restoreWorkspace() は、履歴の選択画面を出す条件(shouldShowRootPicker / needs_root_selection)とスナップショットの下でだけ呼ぶ', () => {
		const code = startupRegion();
		const init = windowInitIf(code);
		const ok = restoredOkIf(code);
		const failurePath = callsAt(code, RESTORE_WS).filter(
			(p) => within(p, init.elseStart, init.elseEnd) && !within(p, ok.thenStart, ok.thenEnd)
		);
		expect(failurePath.length, 'the failure path (root not restored) must still restore the tabs when the Dashboard is shown').toBeGreaterThanOrEqual(1);
		for (const p of failurePath) {
			const guard = expandGuard(code, p, rawGuard(code, p));
			expect(guard, `restoreWorkspace() at ${p} must be guarded by the Dashboard condition (shouldShowRootPicker(init.needs_root_selection, snapshot, false)):\n${guard}`).toMatch(PICKER_COND);
			expect(guard, `the Dashboard condition must not be negated:\n${guard}`).not.toMatch(NEGATED_PICKER);
			expect(guard, `restoreWorkspace() at ${p} must also need the reload snapshot:\n${guard}`).toMatch(/\b(?:snapshot|loadSnapshot)\b/);
		}
	});
});

describe('Issue #1001 (B): init_window が失敗した分岐でも、reload のスナップショットがあればタブの集合を戻す', () => {
	test("`windowInit.kind === 'failed'` の分岐で、loadSnapshot() があるときに restoreWorkspace() を呼ぶ", () => {
		const code = startupRegion();
		const init = windowInitIf(code);
		const inFailed = callsAt(code, RESTORE_WS).filter((p) => within(p, init.thenStart, init.thenEnd));
		expect(inFailed.length, "the `windowInit.kind === 'failed'` branch must call restoreWorkspace()").toBeGreaterThanOrEqual(1);
		for (const p of inFailed) {
			const guard = expandGuard(code, p, rawGuard(code, p));
			expect(guard, `restoreWorkspace() at ${p} must be guarded by the reload snapshot (loadSnapshot()):\n${guard}`).toMatch(/\bloadSnapshot\s*\(/);
		}
	});

	test('その分岐では表のタブの文書を開かない(workspace.showActive を呼ばない=root の無い窓で失敗の知らせを出さない)', () => {
		const code = startupRegion();
		const init = windowInitIf(code);
		const body = code.slice(init.thenStart, init.thenEnd);
		expect(body).not.toMatch(/\bworkspace\.showActive\s*\(/);
	});
});

describe('Issue #1001 (C): init.web_url は、タブの集合を戻さなかったときだけ開く', () => {
	test('newWebTab(init.web_url) は復元できた分岐に無く、restoreWorkspace() の結果の否定の下で呼ぶ', () => {
		const code = startupRegion();
		const ok = restoredOkIf(code);
		const calls = [...code.matchAll(/\bnewWebTab\s*\(/g)]
			.map((m) => m.index ?? 0)
			.filter((p) => /\bweb_url\b/.test(code.slice(p, closeOf(code, code.indexOf('(', p)))));
		expect(calls.length, 'the startup must open init.web_url with newWebTab(…) (要件93 契約9 の 3)').toBeGreaterThanOrEqual(1);
		for (const p of calls) {
			expect(within(p, ok.thenStart, ok.thenEnd), 'the restored branch brings the tabs back: no web_url tab there').toBe(false);
			const guard = rawGuard(code, p);
			expect(guard, `newWebTab(init.web_url) at ${p} must check init.web_url:\n${guard}`).toMatch(/\binit\.web_url\b/);
			const negated = [...guard.matchAll(/!\s*([A-Za-z_$][\w$]*)\b(?!\s*\.)|([A-Za-z_$][\w$]*)\s*===\s*false\b/g)].map((m) => m[1] ?? m[2]);
			const fromRestore = negated.filter((name) =>
				[...code.matchAll(new RegExp(`(?<![.\\w$])${name.replace(/\$/g, '\\$')}\\s*=(?![=>])`, 'g'))].some((d) => {
					const at = (d.index ?? 0) + d[0].length;
					return (d.index ?? 0) < p && /\brestoreWorkspace\s*\(/.test(code.slice(at, statementEnd(code, at)));
				})
			);
			expect(fromRestore, `newWebTab(init.web_url) at ${p} must be guarded by the negation of restoreWorkspace()'s result:\n${guard}`).not.toEqual([]);
		}
	});
});

// --- reviewer の勧め: kept の snippet で、Dashboard の間に偽になる値は front= にしか流れない ---------------------------

/** kept の snippet(`{#snippet kept(…)}` から `{/snippet}` まで。HTML コメントは空白)。 */
function keptSnippet(src: string): { body: string; params: string[] } {
	const at = src.search(/\{#snippet kept\(/);
	expect(at, '+page.svelte must pass {#snippet kept(…)} to <MainArea>').toBeGreaterThanOrEqual(0);
	const end = src.indexOf('{/snippet}', at);
	expect(end).toBeGreaterThan(at);
	const body = src.slice(at, end);
	const params = (/\{#snippet kept\(([^)]*)\)/.exec(body)?.[1] ?? '').split(',').map((s) => s.trim());
	return { body, params };
}

/** Svelte のタグ `{#if …}` などの式(`{` から対応する `}` まで)。 */
function svelteTags(body: string, opener: RegExp): { at: number; text: string }[] {
	const out: { at: number; text: string }[] = [];
	for (const m of body.matchAll(opener)) {
		const at = m.index ?? 0;
		out.push({ at, text: body.slice(at, closeOf(body, at)) });
	}
	return out;
}

/** スクリプトの `$derived` と snippet の `{@const}` のうち、Dashboard の間に値が変わる(rootPicker.open を読む)名前の集合。 */
function coveredNames(src: string, body: string): Set<string> {
	const defs: { name: string; expr: string }[] = [];
	for (const m of src.matchAll(/\b(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*\$derived(?:\.by)?\s*\(/g)) {
		const open = (m.index ?? 0) + m[0].length - 1;
		defs.push({ name: m[1], expr: src.slice(open, closeOf(src, open)) });
	}
	for (const t of svelteTags(body, /\{@const\s/g)) {
		const m = /^\{@const\s+([A-Za-z_$][\w$]*)\s*=([\s\S]*)\}$/.exec(t.text);
		if (m) defs.push({ name: m[1], expr: m[2] });
	}
	const covered = new Set<string>();
	for (let changed = true; changed; ) {
		changed = false;
		for (const d of defs) {
			if (covered.has(d.name)) continue;
			const reads = /\brootPicker\.open\b/.test(d.expr) || [...covered].some((n) => new RegExp(`(?<![.\\w$])${n}\\b`).test(d.expr));
			if (reads) {
				covered.add(d.name);
				changed = true;
			}
		}
	}
	return covered;
}

/** `<Name …>` / `<Name … />` の開始タグ(属性の `{…}` を飛ばす)。 */
function openingTags(body: string, name: string): { at: number; tag: string }[] {
	const out: { at: number; tag: string }[] = [];
	for (const m of body.matchAll(new RegExp(`<${name}(?=[\\s/>])`, 'g'))) {
		const at = m.index ?? 0;
		let i = at + m[0].length;
		while (i < body.length && body[i] !== '>') i = body[i] === '{' ? closeOf(body, i) : i + 1;
		out.push({ at, tag: body.slice(at, i + 1) });
	}
	return out;
}

/** 開始タグの `attr={…}` の式(`{` から `}` まで)と位置。 */
function attrExpr(tag: string, attr: string): { at: number; text: string } | null {
	const m = new RegExp(`\\s${attr}=\\{`).exec(tag);
	if (!m) return null;
	const open = m.index + m[0].length - 1;
	return { at: open, text: tag.slice(open, closeOf(tag, open)) };
}

const mentions = (text: string, names: Iterable<string>) => [...names].some((n) => new RegExp(`(?<![.\\w$])${n}\\b`).test(text));

describe('Issue #1001 reviewer の勧め: Dashboard の間に偽になる値は、tmux と claude-attach の front= の値にしか現れない', () => {
	test('Dashboard の間に変わる値(rootPicker.open から作った名前)が、スクリプトか snippet にある', () => {
		const src = blankComments(page());
		const { body } = keptSnippet(src);
		expect(coveredNames(src, body).size, 'a name derived from rootPicker.open (e.g. tabsCovered / isFrontUncovered)').toBeGreaterThanOrEqual(1);
	});

	test('{#if}・{:else if}・{#key}・{#await}・{#each} の式に出ない(Dashboard の間に部品を外さない)', () => {
		const src = blankComments(page());
		const { body } = keptSnippet(src);
		const covered = coveredNames(src, body);
		const blocks = svelteTags(body, /\{(?:#if|:else if|#key|#await|#each)\s/g).filter((t) => mentions(t.text, covered));
		expect(blocks.map((t) => t.text), `block tags in kept must not read ${[...covered].join(', ')}`).toEqual([]);
	});

	test('tmux の TerminalView と ClaudeAttachView の front= は、表であること(snippet の 2 番目の引数)と Dashboard の間に偽になる値を読む', () => {
		const src = blankComments(page());
		const { body, params } = keptSnippet(src);
		const covered = coveredNames(src, body);
		const isFront = params[1];
		expect(isFront, 'kept takes (tab, isFront)').toBeTruthy();
		const aliasesOfFront = new Set([isFront]);
		for (const t of svelteTags(body, /\{@const\s/g)) {
			const m = /^\{@const\s+([A-Za-z_$][\w$]*)\s*=([\s\S]*)\}$/.exec(t.text);
			if (m && mentions(m[2], aliasesOfFront)) aliasesOfFront.add(m[1]);
		}
		const tmuxTags = openingTags(body, 'TerminalView').filter(({ tag }) => /\stmux=\{/.test(tag));
		const attachTags = openingTags(body, 'ClaudeAttachView');
		expect(tmuxTags.length, 'the tmux tab draws <TerminalView tmux={…}>').toBeGreaterThanOrEqual(1);
		expect(attachTags.length, 'the claude-attach tab draws <ClaudeAttachView>').toBeGreaterThanOrEqual(1);
		for (const { tag } of [...tmuxTags, ...attachTags]) {
			const front = attrExpr(tag, 'front');
			expect(front, `front={…} on ${tag.slice(0, 40)}`).not.toBeNull();
			expect(mentions(front!.text, covered), `front=${front!.text} must be false while the Dashboard is open`).toBe(true);
			expect(mentions(front!.text, aliasesOfFront), `front=${front!.text} must still follow ${isFront}`).toBe(true);
		}
	});

	test('snippet の中で、その値が出るのは {@const} の定義と front= の値だけ', () => {
		const src = blankComments(page());
		const { body } = keptSnippet(src);
		const covered = coveredNames(src, body);
		const allowed: [number, number][] = [];
		for (const t of svelteTags(body, /\{@const\s/g)) allowed.push([t.at, t.at + t.text.length]);
		for (const name of ['TerminalView', 'ClaudeAttachView', 'WebTabView', 'BranchesView']) {
			for (const { at, tag } of openingTags(body, name)) {
				const front = attrExpr(tag, 'front');
				if (front) allowed.push([at + front.at, at + front.at + front.text.length]);
			}
		}
		const stray: string[] = [];
		for (const n of covered) {
			for (const m of body.matchAll(new RegExp(`(?<![.\\w$])${n}\\b`, 'g'))) {
				const p = m.index ?? 0;
				if (!allowed.some(([s, e]) => p >= s && p < e)) stray.push(`${n} at …${body.slice(Math.max(0, p - 40), p + n.length + 20).replace(/\s+/g, ' ')}…`);
			}
		}
		expect(stray, 'names that turn false while the Dashboard is open appear only in {@const} and front={…}').toEqual([]);
	});
});

// =====================================================================================================
// 2 回目の /code-review(2026-12-13): (D)= 指摘 A・(E)= 指摘 B
// =====================================================================================================

const CLEAR_SNAPSHOT = /\bclearSnapshot\s*\(/g;
const CALLS_RESTORE_WS = /\brestoreWorkspace\s*\(/;
const esc = (name: string) => name.replace(/\$/g, '\\$');

/** 呼び出し位置 `p` の守りに、`p` を else 側に含む `if (…)` の条件を否定の形(`!(条件)`)で足したもの。 */
function guardWithElse(code: string, p: number): string {
	const negated = ifStatements(code)
		.filter((st) => within(p, st.elseStart, st.elseEnd))
		.map((st) => `!(${st.cond.trim()})`);
	return [rawGuard(code, p), ...negated].join('\n');
}

/** 守りの中で否定されている名前(`!名前`・`!(名前)`・`名前 === false`)。`!(a && b)` の中の名前は数えない。 */
function negatedNames(guard: string): string[] {
	const re = /!\s*\(\s*([A-Za-z_$][\w$]*)\s*\)|!\s*([A-Za-z_$][\w$]*)(?![\w$])(?!\s*[.(])|(?<![.\w$])([A-Za-z_$][\w$]*)\s*===?\s*false\b/g;
	return [...guard.matchAll(re)].map((m) => m[1] ?? m[2] ?? m[3]);
}

type Assign = { at: number; rhs: string };

/** `name = …` の代入と `const|let|var name = …` の定義(名前の位置と右辺)。 */
function assignmentsOf(code: string, name: string): Assign[] {
	const re = new RegExp(`(?<![.\\w$])${esc(name)}\\s*=(?![=>])`, 'g');
	return [...code.matchAll(re)].map((m) => {
		const at = m.index ?? 0;
		const from = at + m[0].length;
		return { at, rhs: code.slice(from, statementEnd(code, from)) };
	});
}

/** `name` に、`before` より前で `restoreWorkspace(` を含む右辺を代入しているか。 */
function assignedFromRestoreWorkspace(code: string, name: string, before: number): boolean {
	return assignmentsOf(code, name).some((a) => a.at < before && CALLS_RESTORE_WS.test(a.rhs));
}

describe('Issue #1001 (D)= 2 回目のレビュー A: タブの集合を戻したら、reload のスナップショットを消さない(2 回目の reload でも戻せる)', () => {
	test('restoreSnapshot が失敗した分岐の clearSnapshot() は、restoreWorkspace() の結果の否定の下でだけ呼ぶ(戻さなかったときは今までどおり消す)', () => {
		const code = startupRegion();
		const init = windowInitIf(code);
		const ok = restoredOkIf(code);
		const failurePath = callsAt(code, CLEAR_SNAPSHOT).filter(
			(p) => within(p, init.elseStart, init.elseEnd) && !within(p, ok.thenStart, ok.thenEnd)
		);
		expect(failurePath.length, 'a snapshot that could not be restored is still dropped when no tab set came back (要件#10)').toBeGreaterThanOrEqual(1);
		for (const p of failurePath) {
			const guard = guardWithElse(code, p)
				.split('\n')
				.map((line) => line.trim())
				.filter(Boolean)
				.join('\n');
			const kept = negatedNames(guard).filter((name) => assignedFromRestoreWorkspace(code, name, p));
			expect(
				kept,
				`clearSnapshot() at ${p} must run only when restoreWorkspace() did not bring the tabs back (e.g. \`if (snapshot && !tabsRestored) clearSnapshot();\` after the tabs are restored). Dropped unconditionally, the second reload while the machine is still offline finds no snapshot and starts with one empty tab:\n${guard}`
			).not.toEqual([]);
		}
	});

	test('init_window が失敗した分岐と復元できた分岐では clearSnapshot() を呼ばない(今のまま=次の reload でも loadSnapshot() がある)', () => {
		const code = startupRegion();
		const init = windowInitIf(code);
		const ok = restoredOkIf(code);
		const calls = callsAt(code, CLEAR_SNAPSHOT);
		expect(calls.filter((p) => within(p, init.thenStart, init.thenEnd)), "clearSnapshot() in the `windowInit.kind === 'failed'` branch").toEqual([]);
		expect(calls.filter((p) => within(p, ok.thenStart, ok.thenEnd)), 'clearSnapshot() in the restored branch').toEqual([]);
	});
});

// --- (E): 表のタブの文書を開かずにタブの集合を戻した印 ------------------------------------------------------------

/** 起動処理の範囲(コメントを空白にしたソースの中の位置。`startupRegion()` と同じ切り方)。 */
function startupBounds(src: string): { start: number; end: number } {
	const start = src.search(/\bconst\s+windowInit\s*=\s*await\s+initWindowOrPicker\b/);
	expect(start, 'the startup must call initWindowOrPicker (要件#71 追補b)').toBeGreaterThanOrEqual(0);
	const end = src.indexOf('startupSettled = true', start);
	expect(end, 'the startup must end with startupSettled = true').toBeGreaterThan(start);
	return { start, end };
}

const LOWERS_FLAG = /^\s*false\s*;?\s*$/;

/**
 * 印の候補: スクリプトの `let 名前 = false;`(`$state(false)`・`: boolean` も)で、起動処理の外で宣言し、起動処理の中で
 * - init_window の失敗の分岐で、`false` でない値を代入する(守りと右辺に `restoreWorkspace(` か `loadSnapshot(`)
 * - restoreSnapshot の失敗の分岐で、`false` でない値を代入する(守りと右辺に `restoreWorkspace(` か履歴の選択画面の条件)
 * - 復元できた分岐では立てない
 * もの。名前は縛らない。
 */
function frontFlags(): string[] {
	const src = blankComments(page());
	const { start, end } = startupBounds(src);
	const code = src.slice(start, end);
	const init = windowInitIf(code);
	const ok = restoredOkIf(code);
	const declared = [...src.matchAll(/\blet\s+([A-Za-z_$][\w$]*)\s*(?::\s*boolean\s*)?=\s*(?:\$state(?:<\s*boolean\s*>)?\(\s*false\s*\)|false)\s*;/g)]
		.filter((m) => (m.index ?? 0) < start || (m.index ?? 0) >= end)
		.map((m) => m[1]);
	return declared.filter((name) => {
		const raises = assignmentsOf(code, name).filter((a) => !LOWERS_FLAG.test(a.rhs));
		const reason = (a: Assign) => expandGuard(code, a.at, `${rawGuard(code, a.at)}\n${a.rhs}`);
		const inInitFailed = raises.filter((a) => within(a.at, init.thenStart, init.thenEnd));
		const inRestoreFailed = raises.filter((a) => within(a.at, init.elseStart, init.elseEnd) && !within(a.at, ok.thenStart, ok.thenEnd));
		const inRestored = raises.filter((a) => within(a.at, ok.thenStart, ok.thenEnd));
		return (
			inInitFailed.length >= 1 &&
			inInitFailed.every((a) => /\b(?:restoreWorkspace|loadSnapshot)\s*\(/.test(reason(a))) &&
			inRestoreFailed.length >= 1 &&
			inRestoreFailed.every((a) => CALLS_RESTORE_WS.test(reason(a)) || (PICKER_COND.test(reason(a)) && !NEGATED_PICKER.test(reason(a)))) &&
			inRestored.length === 0
		);
	});
}

const NO_FLAG =
	"the startup must raise a boolean flag (`let name = false;` in the script, declared outside the startup) where it restores the tab set without opening the front tab's document: assigned a non-false value in the `windowInit.kind === 'failed'` branch (e.g. `if (loadSnapshot()) frontTabPending = restoreWorkspace();`) and in the branch where restoreSnapshot failed (e.g. `frontTabPending = tabsRestored;`), and not in the restored branch";

// --- +page.svelte の関数をそのまま動かすサンドボックス ---

const ROOT = { root_uri: 'ssh://machine/home/u/proj', entries: [] as unknown[], document_retained: false };
const DOC = { uri: 'ssh://machine/home/u/proj/other.md', content: '# other' };
type Doc = typeof DOC;
type Opened = { root: typeof ROOT; document: Doc | null };

/** root を開いて Dashboard を閉じる道の入口(スクリプトの直下の関数)。 */
const ENTRY = ['applyRoot', 'handleDashboardOpened', 'closeDashboard', 'selectFolderFromPicker', 'openFileFromDashboard'] as const;
/** サンドボックスに入れない関数(Explorer の行へ運ぶ後始末。何もしない代役で足りる)。 */
const LEAVES = new Set(['handleRecentFileOpened']);

/** スクリプトの直下の関数(`function 名前` と `const 名前 = (…) => …`)のソースと、`registerMenuOpenListeners(…)` に渡すハンドラのソース。 */
function pageDecls(): { functions: Map<string, string>; menuHandlers: string } {
	const script = /<script lang="ts">([\s\S]*?)<\/script>/.exec(page());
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
	const handlers: string[] = [];
	const visit = (node: ts.Node): void => {
		if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'registerMenuOpenListeners' && node.arguments.length > 0) {
			handlers.push(node.arguments[0].getText(sf));
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
	expect(handlers, '+page.svelte must register the File ▸ Open… / Open Folder… handlers with registerMenuOpenListeners({ onOpened, … }) (要件#11)').toHaveLength(1);
	return { functions, menuHandlers: handlers[0] };
}

/** `seeds` のソースから名前でたどれる、スクリプトの直下の関数(`LEAVES` は除く)。 */
function reachable(functions: Map<string, string>, seeds: string[]): string[] {
	const out: string[] = [];
	const queue = [...seeds];
	while (queue.length > 0) {
		const text = blankComments(queue.pop()!);
		for (const [name] of text.matchAll(/(?<![.\w$])[A-Za-z_$][\w$]*/g)) {
			if (out.includes(name) || LEAVES.has(name) || !functions.has(name)) continue;
			out.push(name);
			queue.push(functions.get(name)!);
		}
	}
	return out;
}

interface PageApi {
	handleDashboardOpened: (root: typeof ROOT | null, doc: Doc | null) => void;
	selectFolderFromPicker: () => Promise<void>;
	openFileFromDashboard: () => void;
	menu: { onOpened: (opened: Opened) => void };
	picker: () => { open: boolean; returnable: boolean };
	/** Dashboard を出し直す(戻れる Dashboard)。 */
	reopen: () => void;
}

interface Sandbox {
	api: PageApi;
	/** 記録した呼び出しのうち `what` のもの(`workspace.showActive`・`windowState.applyRoot`・`workspace.openDocument` など)。 */
	calls: (what: string) => string[];
	/** Open… のダイアログが次に返す文書(null = root だけ)。 */
	opens: (doc: Doc | null) => void;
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

/**
 * +page.svelte の関数(`ENTRY` とそこからたどれる直下の関数・メニューのハンドラ)を、`rootPicker`(非返却の Dashboard が出ている)と
 * 印(`raised`)だけを本物の変数にして動かす。ほかの名前は `known` の代役か、何もしない代役。
 */
function sandbox(raised: boolean): Sandbox {
	const flags = frontFlags();
	if (raised) expect(flags, NO_FLAG).not.toEqual([]);
	const { functions, menuHandlers } = pageDecls();
	for (const name of ENTRY) expect(functions.has(name), `+page.svelte must keep the top-level function ${name}`).toBe(true);
	const included = reachable(functions, [ENTRY.join(' '), menuHandlers]);
	const source = [
		'function __page() {',
		'let rootPicker = { open: true, returnable: false, error: null as string | null };',
		...flags.map((name) => `let ${name} = ${raised};`),
		...included.map((name) => functions.get(name)!),
		`const __menu = ${menuHandlers};`,
		'return {',
		'	handleDashboardOpened, selectFolderFromPicker, openFileFromDashboard, menu: __menu,',
		'	picker: () => rootPicker,',
		'	reopen: () => { rootPicker = { open: true, returnable: true, error: null }; },',
		'};',
		'}',
	].join('\n');
	const js = ts.transpileModule(source, {
		compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, removeComments: true },
	}).outputText;

	const log: string[] = [];
	let next: Opened = { root: ROOT, document: null };
	const recorder = (label: string, own: Record<string, unknown>) =>
		new Proxy(own, {
			get: (t, key) => (typeof key !== 'string' ? undefined : key in t ? t[key] : () => void log.push(`${label}.${key}`)),
		});
	const known: Record<string, unknown> = {
		windowState: recorder('windowState', { root: '', currentDocument: null }),
		workspace: recorder('workspace', {
			activeTabId: 'tab-front',
			showActive: () => {
				log.push('workspace.showActive');
				return Promise.resolve();
			},
			openDocument: (doc: Doc, how: string) => {
				log.push(`workspace.openDocument ${doc.uri} ${how}`);
				return 'tab-front';
			},
		}),
		contextMenu: recorder('contextMenu', {}),
		alert: (message: unknown) => void log.push(`alert ${String(message)}`),
		// $lib/root-picker: フォルダを選べて set_root も通った。
		pickFolderAndSetRoot: async () => ({ kind: 'applied', root: ROOT }),
		// $lib/menu-open: ダイアログで選べて root は替わった(文書は `next.document`)。
		runMenuOpen: (_kind: string, handlers: { onOpened: (opened: Opened) => void }) => {
			handlers.onOpened(next);
			return Promise.resolve();
		},
		untrack: (fn: () => unknown) => fn(),
		tick: () => Promise.resolve(),
	};
	// `with` の対象: 関数の中の自由な名前(本物の変数と直下の関数のほか)は、すべてここで解決する。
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
	let api: PageApi;
	try {
		const load = new Function('__scope', `with (__scope) {\n${js}\nreturn __page();\n}`) as unknown as (s: object) => PageApi;
		api = load(scope);
	} catch (err) {
		throw new Error(`could not load +page.svelte's functions (${included.join(', ')}) into the sandbox: ${String(err)}`);
	}
	return {
		api,
		calls: (what) => log.filter((l) => l === what || l.startsWith(`${what} `)),
		opens: (doc) => {
			next = { root: ROOT, document: doc };
		},
	};
}

/** root を開いて Dashboard が閉じる道(ページの `applyRoot` を呼ぶ所すべて)。`doc` は一緒に開いた文書(null = root だけ)。 */
interface Road {
	name: string;
	/** 文書を一緒に渡せる道か。 */
	withDoc: boolean;
	go: (s: Sandbox, doc: Doc | null) => unknown;
}
const ROADS: Road[] = [
	{ name: 'Dashboard の onOpened(履歴の見出し・タイル = handleDashboardOpened)', withDoc: true, go: (s, doc) => s.api.handleDashboardOpened(ROOT, doc) },
	{ name: 'Dashboard の Select Folder…(selectFolderFromPicker)', withDoc: false, go: (s) => s.api.selectFolderFromPicker() },
	{
		name: 'Dashboard の Open…(openFileFromDashboard)',
		withDoc: true,
		go: (s, doc) => {
			s.opens(doc);
			return s.api.openFileFromDashboard();
		},
	},
	{ name: 'File ▸ Open… / Open Folder…(registerMenuOpenListeners の onOpened)', withDoc: true, go: (s, doc) => s.api.menu.onOpened({ root: ROOT, document: doc }) },
];

/** 後回しにした呼び出し(tick・queueMicrotask・setTimeout 0)が済むまで待つ。 */
async function settle(): Promise<void> {
	for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0));
}

describe('Issue #1001 (E)= 2 回目のレビュー B: 表のタブの文書を開かずに戻したタブの集合は、root を開いて Dashboard が閉じたときに表のタブの文書を開く', () => {
	test('起動の復元でタブの集合だけを戻す 2 つの分岐(init_window の失敗・restoreSnapshot の失敗)が、同じ印を立てる(復元できた分岐では立てない)', () => {
		expect(frontFlags(), NO_FLAG).not.toEqual([]);
	});

	test.each(ROADS)('$name: 印が立っていれば、root を開いて Dashboard が閉じたときに workspace.showActive() を 1 回だけ呼ぶ', async ({ go }) => {
		const s = sandbox(true);
		await go(s, null);
		await settle();
		expect(s.calls('windowState.applyRoot'), 'the root is moved to the window').toHaveLength(1);
		expect(s.api.picker().open, 'the Dashboard closes').toBe(false);
		expect(s.calls('workspace.showActive'), 'the front tab restored at startup gets its document once the root is open (otherwise it stays empty)').toHaveLength(1);
		// 印は下りている: Dashboard を出し直してもう一度 root を開いても、呼ばない。
		s.api.reopen();
		await go(s, null);
		await settle();
		expect(s.calls('workspace.showActive'), 'showActive() is called once, not on every later root switch').toHaveLength(1);
	});

	test.each(ROADS.filter((r) => r.withDoc))('$name: 文書を渡されて開いたときは、印を下ろすだけで workspace.showActive() を呼ばない', async ({ go }) => {
		const s = sandbox(true);
		await go(s, DOC);
		await settle();
		expect(s.calls('workspace.openDocument'), 'the opened document goes to the front tab (要件92 (aa))').toEqual([`workspace.openDocument ${DOC.uri} replace`]);
		expect(s.calls('workspace.showActive'), 'the front tab already got the opened document: no showActive() (its late answer could put the old document into the replaced tab)').toEqual([]);
		// 印は下りている: Dashboard を出し直して root だけを開いても、呼ばない。
		s.api.reopen();
		await go(s, null);
		await settle();
		expect(s.calls('workspace.showActive'), 'the flag was lowered when the document was opened').toEqual([]);
	});

	// --- 否定形の守り(今も緑): ふつうの root の切り替えを変えない。サンドボックスが今の関数を動かせることも示す ---

	test.each(ROADS)('$name: 印が立っていなければ(ふつうの root の切り替え)workspace.showActive() を呼ばない', async ({ go, withDoc }) => {
		const s = sandbox(false);
		await go(s, null);
		await settle();
		expect(s.calls('windowState.applyRoot'), 'the root is moved to the window').toHaveLength(1);
		expect(s.api.picker().open, 'the Dashboard closes').toBe(false);
		expect(s.calls('workspace.showActive')).toEqual([]);
		if (!withDoc) return;
		s.api.reopen();
		await go(s, DOC);
		await settle();
		expect(s.calls('workspace.openDocument')).toEqual([`workspace.openDocument ${DOC.uri} replace`]);
		expect(s.calls('workspace.showActive')).toEqual([]);
	});
});
