/**
 * 要件96 ステージ3 の受け入れテスト — 部品 `BranchesView.svelte` の、main を取り込んだ枝の線と合流の線の配線
 * (docs/requirements/req-96.md 契約14・15 / AC-96-22。component プロジェクト・JSDOM)
 *
 * fixture=このリポジトリの形(2026-12-09 の実際の SHA): `docs/req94-agent-dashboard` → `loop/req-94-stage1` →
 * `loop/req-94-stage2`(main の 90ce1d6 を取り込み)→ `loop/req-94-stage2b`。`BranchesView.graph.wiring.test.ts` と同じ作法
 * (`$lib/ipc` の invoke・`@tauri-apps/api/event` の listen をモック)。並び・列・色の期待値は純関数 `layoutBranchGraph`
 * (AC-96-20・21 で固定)から取り、DOM がそれを写していることを見る。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-09・docs/requirements/req-96-interfaces.md「ステージ3」)
 * ```
 * // 幹の点の行([data-testid="branches-point-<sha>"] / [data-testid="branches-trunk-tip"])の svg の中に、その行の merges ごとに
 * //   合流の線の要素を 1 つ: data-merge-from="<その点の短い SHA(7 文字)>"・data-merge-to="<枝の名前>"
 * //   色は stroke(属性か style)の var(--color-graph-<枝の色>) だけ・マージ済みの枝なら stroke-dasharray(契約15 の 3・6)
 * // ほかの行(枝・数の行)には data-merge-from の要素を置かない
 * ```
 *
 * 実装前の見立て(赤の理由): 合流の線の要素が無い・stage2 の線が幹(90ce1d6)へ入る・data-depth が組の中だけ。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';

vi.mock('@tauri-apps/plugin-dialog', () => ({
	message: vi.fn(async () => 'Cancel'),
	ask: vi.fn(async () => {
		throw new Error('ask() must not be used');
	}),
	open: vi.fn(async () => null),
	save: vi.fn(async () => null),
}));

vi.mock('@tauri-apps/api/event', () => ({
	listen: vi.fn(async () => () => {}),
	emit: vi.fn(async () => {}),
}));

import type { BranchRow, BranchesListing, TrunkPoint } from '$lib/branches/model';
import { layoutBranchGraph, type GraphRow } from '$lib/branches/graph';

const REPO = 'https://github.com/firstfournotes/product-vellis';
const ROOT = 'file:///Users/t/ffn/works/product-vellis';

const TIP = 'f855c74c578ddcb84abcdc4349e7b173588fec73';
const MERGED_MAIN = '90ce1d607c9863a9973703b8e4744a24b1989d91';
const FORK = 'a4735d7298ddf056d324ef73cfac9089d041e2e5';
const DOCS = 'docs/req94-agent-dashboard';
const S1 = 'loop/req-94-stage1';
const S2 = 'loop/req-94-stage2';
const S2B = 'loop/req-94-stage2b';

function br(name: string, over: Partial<BranchRow>): BranchRow {
	return {
		name,
		tip: '0'.repeat(40),
		ahead: 1,
		behind: 0,
		base: FORK,
		baseSubject: 'docs: 要件93(リモートリポジトリの Web ページを Main Area のタブで表示する)を登録 (#913)',
		baseCommittedAt: 1_796_293_523,
		committedAt: 1_796_300_000,
		merged: false,
		parent: null,
		localOnly: false,
		remoteOnly: false,
		localAhead: 0,
		localBehind: 0,
		pr: null,
		build: null,
		olderBuilds: [],
		installed: false,
		webUrl: `${REPO}/tree/${name}`,
		subject: `subject of ${name}`,
		origin: FORK,
		trunkMerges: [],
		...over,
	};
}

/** Rust の sort_rows の順(分かれた所が新しい順 → 最後のコミットが新しい順)。 */
const rows = (over: Partial<Record<string, Partial<BranchRow>>> = {}): BranchRow[] => [
	br(S2B, {
		tip: 'c115dc92c7078b902063d34108eb93a949577e37',
		ahead: 21,
		behind: 30,
		base: MERGED_MAIN,
		baseSubject: 'docs: v0.7.12 のリリースを progress.md に記帳 (#955)',
		baseCommittedAt: 1_796_631_489,
		committedAt: 1_796_721_450,
		parent: S2,
		origin: FORK,
		trunkMerges: [MERGED_MAIN],
		subject: 'docs: 要件94 段階2b(Agents の一覧をマシン → root → 行に)を起案',
		...over[S2B],
	}),
	br(S2, {
		tip: '9715e16e88c20321a776d0a92f925fc9ca574724',
		ahead: 20,
		behind: 30,
		base: MERGED_MAIN,
		baseSubject: 'docs: v0.7.12 のリリースを progress.md に記帳 (#955)',
		baseCommittedAt: 1_796_631_489,
		committedAt: 1_796_717_479,
		parent: S1,
		origin: FORK,
		trunkMerges: [MERGED_MAIN],
		subject: 'docs: #963 と開発版 dev-req-94-stage2 #3 を progress.md に記帳',
		...over[S2],
	}),
	br(S1, {
		tip: '86d1e379ddb57b817ea53ec049f0ab80db44dfd1',
		ahead: 8,
		behind: 56,
		committedAt: 1_796_601_419,
		parent: DOCS,
		subject: 'feat: 要件94 段階1 作り直し(マシン → 場所の組・Claude のアプリの補い・AgentsWindowView)',
		...over[S1],
	}),
	br(DOCS, {
		tip: '1104b5ba897138102754748c5dfc6c74ce8b56d8',
		ahead: 3,
		behind: 56,
		committedAt: 1_796_347_871,
		subject: 'docs: 要件94 の周回の前の質問 3 つを記帳(控えの置き場・command の絞り方・残る記録)',
		...over[DOCS],
	}),
];

const POINTS: TrunkPoint[] = [
	{ sha: TIP, subject: 'docs: 要件96 ステージ3・要件94 ステージ2b・要件76 ステージ2 を対応中に(自動の方式)', committedAt: 1_796_782_231, gapAfter: 29 },
	{ sha: MERGED_MAIN, subject: 'docs: v0.7.12 のリリースを progress.md に記帳 (#955)', committedAt: 1_796_631_489, gapAfter: 25 },
	{ sha: FORK, subject: 'docs: 要件93(リモートリポジトリの Web ページを Main Area のタブで表示する)を登録 (#913)', committedAt: 1_796_293_523, gapAfter: null },
];

let listing: BranchesListing;
const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];
const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (cmd === 'branches_list') return JSON.parse(JSON.stringify(listing));
	if (cmd === 'branches_fetch') return { fetched: true, notice: null };
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

import BranchesView from './BranchesView.svelte';

const row = (name: string) => screen.getByTestId(`branches-row-${name}`);
const point = (sha: string) => screen.getByTestId(`branches-point-${sha}`);
const tipRow = () => screen.getByTestId('branches-trunk-tip');
const gaps = () => screen.getAllByTestId('branches-gap');

function elementOf(graphRow: GraphRow, gapIndex: { n: number }): HTMLElement {
	switch (graphRow.kind) {
		case 'trunk-tip':
			return tipRow();
		case 'trunk-point':
			return point(graphRow.sha);
		case 'gap':
			return gaps()[gapIndex.n++];
		case 'branch':
			return row(graphRow.row.name);
	}
}

async function settled() {
	await tick();
	await Promise.resolve();
	await tick();
	await Promise.resolve();
	await tick();
}

async function mounted(showMerged = false) {
	if (showMerged) localStorage.setItem('vellis.branches.show-merged', 'true');
	const result = render(BranchesView, { props: { rootUri: ROOT, active: true, onOpenWeb: vi.fn() } });
	await waitFor(() => expect(calls.filter((c) => c.cmd === 'branches_list').length).toBe(2));
	await settled();
	return result;
}

const HEX = /#[0-9a-fA-F]{3,8}\b/;
const COLOR_FN = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)\s*\(/i;
const GRAPH_VAR = /^var\(--color-graph-[1-8]\)$/;

function svgOf(el: HTMLElement): SVGSVGElement {
	const svgs = el.querySelectorAll('svg');
	expect(svgs.length, `${el.getAttribute('data-testid')} has one svg`).toBe(1);
	return svgs[0];
}

/** 1 つの要素の色(stroke / fill / color の属性と style)。 */
function paintOf(el: Element): string[] {
	const out: string[] = [];
	for (const attr of ['stroke', 'fill', 'color']) {
		const v = el.getAttribute(attr);
		if (v !== null) out.push(v.trim());
	}
	const style = el.getAttribute('style');
	if (style) {
		for (const part of style.split(';')) {
			const [prop, value] = part.split(':').map((s) => s?.trim());
			if (prop && value && /^(stroke|fill|color|stop-color)$/.test(prop)) out.push(value);
		}
	}
	return out;
}

function paintValues(svg: SVGSVGElement): string[] {
	return [svg, ...svg.querySelectorAll('*')].flatMap(paintOf);
}

/** 線と点の色(none / currentColor などを除く)。 */
const colours = (svg: SVGSVGElement) => paintValues(svg).filter((v) => GRAPH_VAR.test(v));
const isDashed = (el: Element) => {
	const v = (el.getAttribute('stroke-dasharray') ?? '').trim();
	return v !== '' && v !== 'none';
};
const mergeElements = () => [...document.querySelectorAll<SVGElement>('[data-merge-from]')];

beforeEach(() => {
	listing = {
		available: true,
		repository: true,
		remote: false,
		gh: true,
		trunk: { name: 'main', fullRef: 'refs/remotes/origin/main', sha: TIP },
		notices: [],
		rows: rows(),
		releases: [],
		trunkPoints: POINTS,
		installed: null,
		repoWebUrl: REPO,
	};
	calls.length = 0;
	invoke.mockClear();
	localStorage.clear();
});

afterEach(() => {
	cleanup();
});

describe('AC-96-22: このリポジトリの形で、stage2 の線は stage1 の行で終わり、90ce1d6 の幹の点から合流の線が入る(契約14・15)', () => {
	it('行の並び・data-lane・data-color は layoutBranchGraph のまま。stage2・stage2b は 90ce1d6 の点の上の組', async () => {
		await mounted();
		const graph = layoutBranchGraph(listing, false);
		const gapIndex = { n: 0 };
		const elements = graph.rows.map((r) => elementOf(r, gapIndex));
		for (let i = 1; i < elements.length; i += 1) {
			expect(elements[i - 1].compareDocumentPosition(elements[i]) & Node.DOCUMENT_POSITION_FOLLOWING, `${graph.rows[i - 1].key} → ${graph.rows[i].key}`).toBeTruthy();
		}
		for (const [i, r] of graph.rows.entries()) {
			if (r.kind === 'gap') continue;
			expect(elements[i].getAttribute('data-lane'), `${r.key} lane`).toBe(String(r.lane));
			expect(elements[i].getAttribute('data-color'), `${r.key} color`).toBe(String(r.color));
		}
		expect(row(S2).compareDocumentPosition(point(MERGED_MAIN)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		expect(point(MERGED_MAIN).compareDocumentPosition(row(S1)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	});

	it('data-depth は親をたどった深さ(組が違っても数える)・data-parent は今のまま(契約15 の 5)', async () => {
		await mounted();
		expect([DOCS, S1, S2, S2B].map((n) => row(n).getAttribute('data-depth'))).toEqual(['0', '1', '2', '3']);
		expect([DOCS, S1, S2, S2B].map((n) => row(n).getAttribute('data-parent'))).toEqual(['', DOCS, S1, S2]);
	});

	it('stage2 の線は stage1 の行で終わる: 間の行(90ce1d6 の点・… 25 commits)を通り、stage1 の行に入り、幹の分かれた所(a4735d7)までは行かない', async () => {
		await mounted();
		const s2Colour = `var(--color-graph-${row(S2).getAttribute('data-color')})`;
		const s1Colour = `var(--color-graph-${row(S1).getAttribute('data-color')})`;
		const docsColour = `var(--color-graph-${row(DOCS).getAttribute('data-color')})`;
		expect(new Set([s2Colour, s1Colour, docsColour]).size, 'the fixture gives them different colours').toBe(3);
		expect(colours(svgOf(point(MERGED_MAIN)))).toContain(s2Colour);
		const between = gaps().filter((g) => (point(MERGED_MAIN).compareDocumentPosition(g) & Node.DOCUMENT_POSITION_FOLLOWING) && (g.compareDocumentPosition(row(S1)) & Node.DOCUMENT_POSITION_FOLLOWING));
		expect(between, 'the `… 25 commits` row between 90ce1d6 and stage1').toHaveLength(1);
		expect(colours(svgOf(between[0]))).toContain(s2Colour);
		expect(colours(svgOf(row(S1))), 'stage2 ends at the stage1 row').toContain(s2Colour);
		expect(colours(svgOf(row(DOCS))), 'stage2 does not go further down').not.toContain(s2Colour);
		expect(colours(svgOf(point(FORK))), 'stage2 does not reach the fork point').not.toContain(s2Colour);
		expect(colours(svgOf(point(FORK)))).toContain(docsColour);
		expect(row(S2).getAttribute('data-lane'), 'the graph puts stage2 and stage1 in different lanes (curve into the parent)').not.toBe(row(S1).getAttribute('data-lane'));
	});

	it('90ce1d6 の幹の点の svg に合流の線が 1 本: data-merge-from=90ce1d6・data-merge-to=stage2・色は stage2 の色・実線', async () => {
		await mounted();
		const all = mergeElements();
		expect(all, 'one merge line in the whole view (stage2b merged 90ce1d6 only through stage2)').toHaveLength(1);
		const [merge] = all;
		expect(merge.getAttribute('data-merge-from')).toBe('90ce1d6');
		expect(merge.getAttribute('data-merge-to')).toBe(S2);
		expect(svgOf(point(MERGED_MAIN)).contains(merge), 'the merge line is drawn in the 90ce1d6 row').toBe(true);
		expect(merge.closest('svg')?.getAttribute('viewBox'), 'inside the row svg with viewBox').toBeTruthy();
		const paint = paintOf(merge).filter((v) => v !== 'none');
		expect(paint).toEqual([`var(--color-graph-${row(S2).getAttribute('data-color')})`]);
		expect(isDashed(merge)).toBe(false);
	});

	it('合流の線は枝の行・数の行・幹の先頭・分かれた所の点には無い', async () => {
		await mounted();
		for (const el of [row(DOCS), row(S1), row(S2), row(S2B), tipRow(), point(FORK), ...gaps()]) {
			expect(el.querySelectorAll('[data-merge-from]'), `${el.getAttribute('data-testid')}`).toHaveLength(0);
		}
	});

	it('全部の行に viewBox の svg が 1 つ。色は var(--color-graph-*) / none / currentColor だけで色のリテラルが無い', async () => {
		await mounted();
		const graph = layoutBranchGraph(listing, false);
		const gapIndex = { n: 0 };
		for (const r of graph.rows) {
			const svg = svgOf(elementOf(r, gapIndex));
			expect(svg.getAttribute('viewBox'), `${r.key} has viewBox`).toBeTruthy();
			for (const v of paintValues(svg)) {
				expect(HEX.test(v) || COLOR_FN.test(v), `color literal in svg: ${v}`).toBe(false);
				expect(/^(none|currentColor|transparent|inherit)$/i.test(v) || GRAPH_VAR.test(v), `svg paint must be var(--color-graph-n): ${v}`).toBe(true);
			}
		}
	});

	it('マージ済みの stage2(Show Merged)の合流の線は点線', async () => {
		listing = { ...listing, rows: rows({ [S2]: { merged: true } }) };
		await mounted(true);
		const all = mergeElements();
		expect(all).toHaveLength(1);
		expect(all[0].getAttribute('data-merge-from')).toBe('90ce1d6');
		expect(isDashed(all[0]), 'dashed like the merged branch line (契約11 の 5)').toBe(true);
	});

	it('origin・trunkMerges の無い古い形の答えでは合流の線が無い(今と同じ絵=契約15 の 7)', async () => {
		listing = {
			...listing,
			rows: rows().map((r) => {
				const { origin: _origin, trunkMerges: _merges, ...old } = r;
				return old as BranchRow;
			}),
		};
		await mounted();
		expect(mergeElements()).toHaveLength(0);
		expect(colours(svgOf(row(S1)))).toContain(`var(--color-graph-${row(S2).getAttribute('data-color')})`);
	});
});
