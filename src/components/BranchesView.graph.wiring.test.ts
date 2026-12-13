/**
 * 要件96 段階2 の受け入れテスト — 部品 `BranchesView.svelte` の線の列の配線(docs/requirements/req-96.md 契約11〜13 /
 * AC-96-16。component プロジェクト・JSDOM)
 *
 * 段階1 の `BranchesView.wiring.test.ts` と同じ作法(`$lib/ipc` の invoke・`@tauri-apps/api/event` の listen をモック)。
 * 並び・列・色の期待値は純関数 `layoutBranchGraph`(AC-96-13〜15 で固定)から取り、DOM がそれをそのまま写していることを見る。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-07・docs/requirements/req-96-interfaces.md「段階2」判断 37・38)
 * ```
 * // 行の要素(layoutBranchGraph(listing, showMerged).rows の順に並ぶ)
 * //   幹の先頭  [data-testid="branches-trunk-tip"]      data-lane="0" data-color="1"  短い SHA(7)・件名・日時・札(trunk=幹の名前・release・installed)
 * //   幹の点    [data-testid="branches-point-<sha>"]    data-lane="0" data-color="1"  短い SHA(7)・件名・日時・札(release・installed)。枝の名前は出さない
 * //   数        [data-testid="branches-gap"]            `… N commits` / `… 1 commit`
 * //   枝        [data-testid="branches-row-<name>"]     data-lane / data-color / data-depth / data-parent(段階1)。2 段目=先頭の短い SHA(7)・件名・日時
 * // 札  <span class="branches-badge" data-badge="pr|build|stale|installed|merged|local-only|origin-only|local-diff|trunk|release">
 * //     release の札は data-testid="branches-release-<tag>" のまま(右クリック=buildReleaseMenu)
 * // SVG 各行に 1 つ svg[viewBox](幅は全行で同じ)。stroke / fill / style の色は var(--color-graph-<n>) だけ。マージ済みの線は stroke-dasharray
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-07)
 * - 札の色は `<style>` の `[data-badge="<種類>"]` の規則をソースで見る(JSDOM は Svelte の scoped CSS を計算しないため)。
 *   契約12 の 3 の対応をそのまま要求する。`trunk` の札の色は契約に無いので release と同じ(判断 37)
 * - SVG は行ごと(判断 38)。1 枚の大きな SVG は行の高さが変わる(札の折り返し)と列が合わないので採らない
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const dialog = vi.fn(async (_message: string, _options?: Record<string, unknown>): Promise<unknown> => 'Cancel');
vi.mock('@tauri-apps/plugin-dialog', () => ({
	message: (...args: unknown[]) => dialog(...(args as [string, Record<string, unknown>?])),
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

import type { BranchRow, BranchesListing, BuildMark, ReleaseMark, TrunkPoint } from '$lib/branches/model';
import { formatCommitTime } from '$lib/branches/model';
import { gapLabel, layoutBranchGraph, type GraphRow } from '$lib/branches/graph';

const REPO = 'https://github.com/firstfournotes/product-vellis';
const ROOT = 'file:///Users/t/ffn/works/product-vellis';
const SHA = (c: string) => c.repeat(40);
const TIP = SHA('f');
const V11 = SHA('e');
const FORK_A = SHA('a');
const FORK_B = SHA('b');
const COMPONENT = resolve(__dirname, 'BranchesView.svelte');

const build = (n: number, over: Partial<BuildMark> = {}): BuildMark => ({
	tag: `dev/req-96-stage1/${n}`,
	name: `dev-req-96-stage1 #${n}（2026-12-0${n} 09:00 JST）`,
	createdAt: 1_700_000_000 + n,
	stale: false,
	installed: false,
	...over,
});

function br(name: string, over: Partial<BranchRow> = {}): BranchRow {
	return {
		name,
		tip: SHA(name.slice(-1)),
		ahead: 1,
		behind: 0,
		base: FORK_A,
		baseSubject: 'docs: 要件96 周回0 の結果',
		baseCommittedAt: 1_700_000_100,
		committedAt: 1_700_000_200,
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
		...over,
	};
}

const STAGE1 = br('loop/req-96-stage1', {
	tip: '1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a',
	ahead: 2,
	behind: 1,
	committedAt: 1_700_000_200,
	pr: { number: 950, url: `${REPO}/pull/950` },
	build: build(3, { stale: true }),
	olderBuilds: [build(2), build(1)],
	subject: 'feat: 段階1 の先頭',
});
const STAGE2 = br('loop/req-96-stage2', { tip: '2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b', parent: 'loop/req-96-stage1', committedAt: 1_700_000_300, subject: 'feat: 段階2 の先頭' });
const LOCAL = br('docs/local', { tip: '3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c', committedAt: 1_700_000_150, localOnly: true, subject: 'docs: local only' });
const DIFF = br('docs/diff', { tip: '4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d', committedAt: 1_700_000_140, localAhead: 1, localBehind: 2, remoteOnly: false, subject: 'docs: diff' });
const DONE = br('loop/req-92-stage3b', { tip: '5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e', committedAt: 1_700_000_100, merged: true, subject: 'fix: done' });
const OTHER = br('docs/other', { tip: '6f6f6f6f6f6f6f6f6f6f6f6f6f6f6f6f6f6f6f6f', base: FORK_B, baseSubject: 'chore: fork b', baseCommittedAt: 1_700_000_000, committedAt: 1_700_000_050, remoteOnly: true, installed: true, subject: 'docs: other' });

const REL_V11: ReleaseMark = { tag: 'v0.7.11', sha: V11, installed: false, installable: true, webUrl: 'https://github.com/firstfournotes/vellis/releases/tag/v0.7.11' };
const REL_V10: ReleaseMark = { tag: 'v0.7.10', sha: FORK_B, installed: true, installable: true, webUrl: 'https://github.com/firstfournotes/vellis/releases/tag/v0.7.10' };

const POINTS: TrunkPoint[] = [
	{ sha: TIP, subject: 'docs: 幹の先頭', committedAt: 1_700_000_400, gapAfter: 3 },
	{ sha: V11, subject: 'release: v0.7.11', committedAt: 1_700_000_350, gapAfter: 0 },
	{ sha: FORK_A, subject: 'docs: 要件96 周回0 の結果', committedAt: 1_700_000_100, gapAfter: 1 },
	{ sha: FORK_B, subject: 'chore: fork b', committedAt: 1_700_000_000, gapAfter: null },
];

let listing: BranchesListing;
const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];
const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (cmd === 'branches_list') return JSON.parse(JSON.stringify(listing));
	if (cmd === 'branches_fetch') return { fetched: true, notice: null };
	if (cmd === 'branches_install') return 'attempt-1';
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

import BranchesView from './BranchesView.svelte';
import { CJK } from '$lib/cjk.testkit';

const row = (name: string) => screen.getByTestId(`branches-row-${name}`);
const point = (sha: string) => screen.getByTestId(`branches-point-${sha}`);
const tipRow = () => screen.getByTestId('branches-trunk-tip');
const gaps = () => screen.getAllByTestId('branches-gap');
const badges = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('[data-badge]')].map((b) => ({ kind: b.getAttribute('data-badge'), text: b.textContent?.trim() }));
const menuTexts = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')].map((el) => el.textContent?.trim());
const shortSha = (sha: string) => sha.slice(0, 7);

/** layout の行 → DOM の要素(gap は上から n 番目)。 */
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
	const onOpenWeb = vi.fn();
	const result = render(BranchesView, { props: { rootUri: ROOT, active: true, onOpenWeb } });
	await waitFor(() => expect(calls.filter((c) => c.cmd === 'branches_list').length).toBe(2));
	await settled();
	return { ...result, onOpenWeb };
}

beforeEach(() => {
	listing = {
		available: true,
		repository: true,
		remote: false,
		gh: true,
		trunk: { name: 'main', fullRef: 'refs/remotes/origin/main', sha: TIP },
		notices: [],
		rows: [STAGE2, STAGE1, LOCAL, DIFF, DONE, OTHER],
		releases: [REL_V11, REL_V10],
		trunkPoints: POINTS,
		installed: 'v0.7.10',
		repoWebUrl: REPO,
	};
	calls.length = 0;
	invoke.mockClear();
	dialog.mockReset();
	dialog.mockResolvedValue('Cancel');
	localStorage.clear();
});

afterEach(() => {
	cleanup();
});

// ---------------------------------------------------------------------------
// 並び・列・色 = 純関数のまま
// ---------------------------------------------------------------------------

describe('AC-96-16: 行の並び・data-lane・data-color は layoutBranchGraph と同じ(契約11 の 6)', () => {
	for (const showMerged of [false, true]) {
		it(`Show Merged=${showMerged}: 全部の行が純関数の順に並び、点のある行に data-lane / data-color が出る`, async () => {
			await mounted(showMerged);
			const graph = layoutBranchGraph(listing, showMerged);
			expect(graph.rows.length).toBeGreaterThan(5);
			const gapIndex = { n: 0 };
			const elements = graph.rows.map((r) => elementOf(r, gapIndex));
			expect(gaps().length).toBe(gapIndex.n);
			for (let i = 1; i < elements.length; i += 1) {
				expect(elements[i - 1].compareDocumentPosition(elements[i]) & Node.DOCUMENT_POSITION_FOLLOWING, `row ${i} follows row ${i - 1} (${graph.rows[i - 1].key} → ${graph.rows[i].key})`).toBeTruthy();
			}
			for (const [i, r] of graph.rows.entries()) {
				if (r.kind === 'gap') continue;
				expect(elements[i].getAttribute('data-lane'), `${r.key} lane`).toBe(String(r.lane));
				expect(elements[i].getAttribute('data-color'), `${r.key} color`).toBe(String(r.color));
			}
			// 見える枝の行の数は純関数の枝の行の数と同じ(余計な行・落ちた行が無い)
			expect(document.querySelectorAll('[data-testid^="branches-row-"]').length).toBe(graph.rows.filter((r) => r.kind === 'branch').length);
		});
	}

	it('段階1 の data-depth / data-parent は残り、子は親の上(契約11 の 3・6)', async () => {
		await mounted();
		expect(row('loop/req-96-stage1').getAttribute('data-depth')).toBe('0');
		expect(row('loop/req-96-stage2').getAttribute('data-depth')).toBe('1');
		expect(row('loop/req-96-stage2').getAttribute('data-parent')).toBe('loop/req-96-stage1');
		expect(row('loop/req-96-stage2').compareDocumentPosition(row('loop/req-96-stage1')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		// 幹の先頭は(先頭から分かれた枝が無いので)いちばん上。幹の点 B はいちばん下
		expect(tipRow().compareDocumentPosition(row('loop/req-96-stage2')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		expect(row('docs/other').compareDocumentPosition(point(FORK_B)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	});
});

// ---------------------------------------------------------------------------
// 行の中身(契約12 の 1・2)
// ---------------------------------------------------------------------------

describe('AC-96-16: 行の中身(契約12 の 1・2)', () => {
	it('枝の 2 段目は先頭のコミットの短い SHA(7 文字)・件名・日時。分かれた所の SHA と件名は無い', async () => {
		await mounted();
		const text = row('loop/req-96-stage1').textContent ?? '';
		expect(text).toContain(shortSha(STAGE1.tip));
		expect(text).not.toContain(STAGE1.tip.slice(0, 8));
		expect(text).toContain(STAGE1.subject);
		expect(text).toContain(formatCommitTime(STAGE1.committedAt));
		expect(text).not.toContain(shortSha(FORK_A));
		expect(text).not.toContain(STAGE1.baseSubject);
		const stage2 = row('loop/req-96-stage2').textContent ?? '';
		expect(stage2).toContain(shortSha(STAGE2.tip));
		expect(stage2).toContain(STAGE2.subject);
		expect(stage2).not.toContain(STAGE1.subject);
	});

	it('分かれた所の点の行に短い SHA・件名・日時が出て、そこから出る枝の名前は出ない', async () => {
		await mounted();
		const a = point(FORK_A).textContent ?? '';
		expect(a).toContain(shortSha(FORK_A));
		expect(a).not.toContain(FORK_A.slice(0, 8));
		expect(a).toContain('docs: 要件96 周回0 の結果');
		expect(a).toContain(formatCommitTime(1_700_000_100));
		for (const name of ['loop/req-96-stage1', 'loop/req-96-stage2', 'docs/local', 'docs/diff']) expect(a).not.toContain(name);
		const b = point(FORK_B).textContent ?? '';
		expect(b).toContain(shortSha(FORK_B));
		expect(b).toContain('chore: fork b');
		expect(b).not.toContain('docs/other');
	});

	it('幹の先頭の行に幹の名前の札・短い SHA・件名・日時', async () => {
		await mounted();
		const tip = tipRow();
		expect(badges(tip)).toContainEqual({ kind: 'trunk', text: 'main' });
		const text = tip.textContent ?? '';
		expect(text).toContain(shortSha(TIP));
		expect(text).toContain('docs: 幹の先頭');
		expect(text).toContain(formatCommitTime(1_700_000_400));
	});

	it('… N commits の行は数だけ(3 と 1。1 は単数)', async () => {
		await mounted();
		expect(gaps().map((g) => g.textContent?.trim())).toEqual([gapLabel(3), gapLabel(1)]);
		expect(gaps()[0].textContent?.trim()).toBe('… 3 commits');
		expect(gaps()[1].textContent?.trim()).toBe('… 1 commit');
	});

	it('公開版のタグは幹の点の行の札(data-testid は段階1 のまま)。入っている版には Installed の札。右クリックは契約5 の 3 のまま', async () => {
		const { onOpenWeb } = await mounted();
		const v11 = screen.getByTestId('branches-release-v0.7.11');
		expect(point(V11).contains(v11)).toBe(true);
		expect(v11.getAttribute('data-badge')).toBe('release');
		expect(badges(point(V11)).map((b) => b.kind)).not.toContain('installed');
		const v10 = screen.getByTestId('branches-release-v0.7.10');
		expect(point(FORK_B).contains(v10)).toBe(true);
		expect(badges(point(FORK_B))).toContainEqual({ kind: 'release', text: 'v0.7.10' });
		expect(badges(point(FORK_B))).toContainEqual({ kind: 'installed', text: 'Installed' });
		await fireEvent.contextMenu(v10);
		await waitFor(() => expect(menuTexts()).toEqual(['Reinstall Vellis v0.7.10', 'Open Release on Web']));
		await fireEvent.click(document.querySelector('[role="menuitem"][data-menu-id="open-release"]')!);
		expect(onOpenWeb).toHaveBeenCalledWith(REL_V10.webUrl);
	});

	it('枝の右クリックは段階1 のまま(項目と並び)', async () => {
		await mounted();
		await fireEvent.contextMenu(row('loop/req-96-stage1'));
		await waitFor(() => expect(menuTexts()).toEqual([
			'Install dev-req-96-stage1 #3（2026-12-03 09:00 JST）',
			'Install Older Build',
			'Open Pull Request on Web',
			'Open Branch on Web',
			'Copy Branch Name',
		]));
	});
});

// ---------------------------------------------------------------------------
// 札(契約12 の 1・3)
// ---------------------------------------------------------------------------

describe('AC-96-16: 札の種類と文字(契約12 の 1)', () => {
	it('PR・最新の開発版の名前(全部)・older than branch の札', async () => {
		await mounted();
		const b = badges(row('loop/req-96-stage1'));
		expect(b).toContainEqual({ kind: 'pr', text: '#950' });
		expect(b).toContainEqual({ kind: 'build', text: 'dev-req-96-stage1 #3（2026-12-03 09:00 JST）' });
		expect(b).toContainEqual({ kind: 'stale', text: 'older than branch' });
		expect(b.map((x) => x.kind)).not.toContain('installed');
		expect(b.map((x) => x.kind)).not.toContain('merged');
		expect(row('loop/req-96-stage1').textContent).not.toContain('dev-req-96-stage1 #2');
	});

	it('local only・origin only・local +a -b・Installed・merged の札。無いものは出ない', async () => {
		await mounted(true);
		expect(badges(row('docs/local'))).toEqual([{ kind: 'local-only', text: 'local only' }]);
		expect(badges(row('docs/diff'))).toEqual([{ kind: 'local-diff', text: 'local +1 -2' }]);
		expect(badges(row('docs/other'))).toEqual(expect.arrayContaining([{ kind: 'origin-only', text: 'origin only' }, { kind: 'installed', text: 'Installed' }]));
		expect(badges(row('loop/req-92-stage3b'))).toEqual([{ kind: 'merged', text: 'merged' }]);
		expect(badges(row('loop/req-96-stage2'))).toEqual([]);
	});

	it('札の文字はどれも英語(開発版の名前の括弧の中を除く)', async () => {
		await mounted(true);
		for (const b of document.querySelectorAll<HTMLElement>('[data-badge]')) {
			expect(CJK.test((b.textContent ?? '').replace(/（.*?）/g, '')), `${b.getAttribute('data-badge')}: ${b.textContent}`).toBe(false);
		}
	});
});

// ---------------------------------------------------------------------------
// 札の色(契約12 の 3)— ソースの <style> で見る
// ---------------------------------------------------------------------------

type Decl = { prop: string; value: string };
type Rule = { selector: string; decls: Decl[] };

function styleRules(): Rule[] {
	const source = readFileSync(COMPONENT, 'utf8');
	const css = [...source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n').replace(/\/\*[\s\S]*?\*\//g, ' ');
	const rules: Rule[] = [];
	const re = /([^{}]+)\{([^{}]*)\}/g;
	for (let m = re.exec(css); m !== null; m = re.exec(css)) {
		const decls: Decl[] = [];
		const dre = /([-\w]+)\s*:\s*([^;]+)/g;
		for (let d = dre.exec(m[2]); d !== null; d = dre.exec(m[2])) decls.push({ prop: d[1].trim(), value: d[2].trim() });
		rules.push({ selector: m[1].replace(/\s+/g, ' ').trim(), decls });
	}
	return rules;
}

/** `[data-badge="kind"]`(引用符はどちらでも・無くてもよい)を含む規則の宣言を全部。 */
function badgeDecls(kind: string): Decl[] {
	const re = new RegExp(`\\[data-badge\\s*=\\s*["']?${kind}["']?\\s*\\]`);
	return styleRules().filter((r) => re.test(r.selector)).flatMap((r) => r.decls);
}

const uses = (decls: Decl[], props: string[], token: string) => decls.some((d) => props.includes(d.prop) && d.value.includes(`var(${token}`));

describe('AC-96-16: 札の色は今のトークンだけ(契約12 の 3・判断 37)', () => {
	const BG = ['background', 'background-color'];
	const FG = ['color'];
	const BORDER = ['border', 'border-color'];

	it('pr=accent-soft / accent-text', () => {
		const d = badgeDecls('pr');
		expect(uses(d, BG, '--color-accent-soft'), d.map((x) => `${x.prop}: ${x.value}`).join('; ')).toBe(true);
		expect(uses(d, FG, '--color-accent-text')).toBe(true);
	});

	it('installed=success-soft / success', () => {
		const d = badgeDecls('installed');
		expect(uses(d, BG, '--color-success-soft')).toBe(true);
		expect(uses(d, FG, '--color-success')).toBe(true);
	});

	it('stale(older than branch)=warning-soft / warning', () => {
		const d = badgeDecls('stale');
		expect(uses(d, BG, '--color-warning-soft')).toBe(true);
		expect(uses(d, FG, '--color-warning')).toBe(true);
	});

	for (const kind of ['build', 'release', 'trunk']) {
		it(`${kind}=bg-raised / text-primary に border`, () => {
			const d = badgeDecls(kind);
			expect(uses(d, BG, '--color-bg-raised'), kind).toBe(true);
			expect(uses(d, FG, '--color-text-primary'), kind).toBe(true);
			expect(uses(d, BORDER, '--color-border'), kind).toBe(true);
		});
	}

	for (const kind of ['merged', 'local-only', 'origin-only', 'local-diff']) {
		it(`${kind}=bg-raised / text-secondary`, () => {
			const d = badgeDecls(kind);
			expect(uses(d, BG, '--color-bg-raised'), kind).toBe(true);
			expect(uses(d, FG, '--color-text-secondary'), kind).toBe(true);
		});
	}

	it('札は角丸 --radius-sm(.branches-badge か [data-badge] の規則)', () => {
		const d = styleRules().filter((r) => /\.branches-badge\b|\[data-badge\]/.test(r.selector)).flatMap((r) => r.decls);
		expect(uses(d, ['border-radius'], '--radius-sm')).toBe(true);
	});

	it('DOM の札は class="branches-badge" を持つ', async () => {
		await mounted(true);
		const all = document.querySelectorAll<HTMLElement>('[data-badge]');
		expect(all.length).toBeGreaterThan(5);
		for (const b of all) expect(b.classList.contains('branches-badge'), b.outerHTML).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// SVG(契約11 の 5・契約13 の 4)
// ---------------------------------------------------------------------------

const GRAPH_VAR = /^var\(--color-graph-[1-8]\)$/;
const HEX = /#[0-9a-fA-F]{3,8}\b/;
const COLOR_FN = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)\s*\(/i;

function svgOf(el: HTMLElement): SVGSVGElement {
	const svgs = el.querySelectorAll('svg');
	expect(svgs.length, `${el.getAttribute('data-testid')} has one svg`).toBe(1);
	return svgs[0];
}

function viewBoxOf(svg: SVGSVGElement): number[] {
	const vb = svg.getAttribute('viewBox');
	expect(vb, 'svg has viewBox').toBeTruthy();
	const nums = vb!.trim().split(/[\s,]+/).map(Number);
	expect(nums).toHaveLength(4);
	for (const n of nums) expect(Number.isFinite(n)).toBe(true);
	return nums;
}

/** 線と点の色の属性(stroke / fill / style の色)。 */
function paintValues(svg: SVGSVGElement): string[] {
	const out: string[] = [];
	for (const el of [svg, ...svg.querySelectorAll('*')]) {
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
	}
	return out;
}

describe('AC-96-16: 線の列は行ごとの SVG(viewBox 付き)。色は var(--color-graph-*) だけ・マージ済みは点線(契約11 の 5・契約13 の 4)', () => {
	it('全部の行(幹・数・枝)に svg が 1 つずつあり、viewBox の幅は同じで 0 より大きい', async () => {
		await mounted(true);
		const graph = layoutBranchGraph(listing, true);
		const gapIndex = { n: 0 };
		const widths = new Set<number>();
		for (const r of graph.rows) {
			const svg = svgOf(elementOf(r, gapIndex));
			const [, , w, h] = viewBoxOf(svg);
			expect(w).toBeGreaterThan(0);
			expect(h).toBeGreaterThan(0);
			widths.add(w);
		}
		expect([...widths], 'one width for every row (the lanes line up)').toHaveLength(1);
	});

	it('線と点の色は var(--color-graph-<n>) / none / currentColor だけ。色のリテラルは無い', async () => {
		await mounted(true);
		const svgs = document.querySelectorAll<SVGSVGElement>('.branches-view svg, [data-testid^="branches-"] svg');
		expect(svgs.length).toBeGreaterThan(5);
		for (const svg of svgs) {
			const values = paintValues(svg);
			for (const v of values) {
				expect(HEX.test(v) || COLOR_FN.test(v), `color literal in svg: ${v}`).toBe(false);
				expect(/^(none|currentColor|transparent|inherit)$/i.test(v) || GRAPH_VAR.test(v), `svg paint must be var(--color-graph-n): ${v}`).toBe(true);
			}
		}
	});

	it('枝の行の svg には、その行の色 var(--color-graph-<data-color>) の線か点がある。幹の行は --color-graph-1', async () => {
		await mounted(true);
		const graph = layoutBranchGraph(listing, true);
		const gapIndex = { n: 0 };
		for (const r of graph.rows) {
			const el = elementOf(r, gapIndex);
			const values = paintValues(svgOf(el));
			expect(values, `${r.key} paints with its colour ${r.color}`).toContain(`var(--color-graph-${r.color})`);
			// 通り抜ける線の色も出ている
			for (const t of r.through) expect(values, `${r.key} draws the passing line of colour ${t.color}`).toContain(`var(--color-graph-${t.color})`);
			for (const e of r.ends) expect(values, `${r.key} draws the ending line of colour ${e.color}`).toContain(`var(--color-graph-${e.color})`);
		}
	});

	it('マージ済みの枝の行の線は stroke-dasharray(点線)。その線が入る幹の点の行にも点線がある。点線の無い行には無い', async () => {
		await mounted(true);
		const dashed = (el: HTMLElement) => [...svgOf(el).querySelectorAll('[stroke-dasharray]')].filter((e) => (e.getAttribute('stroke-dasharray') ?? '').trim() !== '' && e.getAttribute('stroke-dasharray') !== 'none');
		expect(dashed(row('loop/req-92-stage3b')).length).toBeGreaterThan(0);
		expect(dashed(point(FORK_A)).length, 'the merged branch ends at fork A with a dashed curve').toBeGreaterThan(0);
		expect(dashed(row('loop/req-96-stage2'))).toHaveLength(0);
		expect(dashed(tipRow())).toHaveLength(0);
		expect(dashed(row('docs/other'))).toHaveLength(0);
	});

	it('マークアップ(script と style の外)にも色のリテラルを書かない(AC-56-3 の第2段は <style> と <script> しか見ない)', () => {
		const source = readFileSync(COMPONENT, 'utf8');
		const markup = source.replace(/<script[^>]*>[\s\S]*?<\/script>/g, '').replace(/<style[^>]*>[\s\S]*?<\/style>/g, '');
		expect(markup.match(HEX), 'hex colour in markup').toBeNull();
		expect(COLOR_FN.test(markup), 'colour function in markup').toBe(false);
		expect(/var\(--color-graph-/.test(source), 'the lines use --color-graph-* tokens').toBe(true);
	});
});
