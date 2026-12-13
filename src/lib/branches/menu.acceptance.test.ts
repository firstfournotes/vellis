/**
 * 要件96 段階1 の受け入れテスト — 右クリックのメニューの純関数(docs/requirements/req-96.md 契約5 / AC-96-8。unit プロジェクト)
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-06・docs/requirements/req-96-interfaces.md)
 * ```ts
 * // src/lib/branches/menu.ts
 * export type BranchMenuItemId = 'install' | 'install-older' | `install-older:${string}` | 'open-pr' | 'open-branch' | 'copy-name' | 'install-release' | 'open-release';
 * export interface BranchMenuItem { id: BranchMenuItemId; label: string; children?: BranchMenuItem[] }
 * export function installLabel(name, installed): string                 // `Install ${name}` / `Reinstall ${name}`
 * export function buildBranchMenu(row, gh): BranchMenuItem[]
 * //   gh && row.build: [install, install-older(children: install-older:<tag> 新しい順。olderBuilds が空なら項目ごと無し)] +
 * //   (row.pr ? [open-pr] : []) + [open-branch, copy-name]。gh でない・build が無い → Install の項目は無い(灰色でなく無い)
 * export function buildReleaseMenu(mark): BranchMenuItem[]             // (installable ? [install-release] : []) + [open-release]
 * export function branchWebUrl(repoWebUrl, name): string                // `${repo}/tree/${name}`(`/` はそのまま・ほかは encodeURIComponent)
 * export function releaseWebUrl(tag): string                            // `https://github.com/firstfournotes/vellis/releases/tag/${tag}`
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-06)
 * - 開発版が無いブランチの Install は「灰色」でなく「無い」(契約5 の 1 の文言「開発版が無いブランチには出さない」)
 * - Install Older Build は 2 つ目以降の開発版が無ければ項目ごと出さない(空の子メニューを出さない)
 * - 公開版の Install は `installable`(Vellis のリポジトリで公開版が gh の一覧にある)のときだけ
 */
import { describe, expect, test } from 'vitest';
import { branchWebUrl, buildBranchMenu, buildReleaseMenu, installLabel, releaseWebUrl, type BranchMenuItem } from './menu';
import type { BranchRow, BuildMark, ReleaseMark } from './model';
import { CJK } from '$lib/cjk.testkit';

const REPO = 'https://github.com/firstfournotes/product-vellis';

const build = (n: number, installed = false, stale = false): BuildMark => ({
	tag: `dev/req-96-stage1/${n}`,
	name: `dev-req-96-stage1 #${n}（2026-12-0${n} 09:00 JST）`,
	createdAt: 1_000 + n,
	stale,
	installed,
});

function row(over: Partial<BranchRow> = {}): BranchRow {
	return {
		name: 'loop/req-96-stage1',
		tip: 'aaaa',
		ahead: 2,
		behind: 1,
		base: 'abcdef0123456789',
		baseSubject: 'docs: base',
		// 要件96 段階2 の要件側更新 3(2026-12-07 由谷承認): 先頭のコミットの件名を足す(足すだけ)。
		subject: 'feat: tip',
		baseCommittedAt: 1,
		committedAt: 2,
		merged: false,
		parent: null,
		localOnly: false,
		remoteOnly: false,
		localAhead: 0,
		localBehind: 0,
		pr: { number: 950, url: `${REPO}/pull/950` },
		build: build(3),
		olderBuilds: [build(2), build(1)],
		installed: false,
		webUrl: `${REPO}/tree/loop/req-96-stage1`,
		...over,
	};
}

const labels = (items: BranchMenuItem[]) => items.map((i) => i.label);
const ids = (items: BranchMenuItem[]) => items.map((i) => i.id);

describe('AC-96-8: ブランチの右クリック(契約5 の 1)', () => {
	test('開発版と PR があるとき: Install <名前> / Install Older Build ▸ / Open Pull Request on Web / Open Branch on Web / Copy Branch Name', () => {
		const items = buildBranchMenu(row(), true);
		expect(ids(items)).toEqual(['install', 'install-older', 'open-pr', 'open-branch', 'copy-name']);
		expect(labels(items)).toEqual([
			'Install dev-req-96-stage1 #3（2026-12-03 09:00 JST）',
			'Install Older Build',
			'Open Pull Request on Web',
			'Open Branch on Web',
			'Copy Branch Name',
		]);
		const older = items[1].children!;
		expect(ids(older)).toEqual(['install-older:dev/req-96-stage1/2', 'install-older:dev/req-96-stage1/1']);
		expect(labels(older)).toEqual(['Install dev-req-96-stage1 #2（2026-12-02 09:00 JST）', 'Install dev-req-96-stage1 #1（2026-12-01 09:00 JST）']);
		for (const i of [...items, ...older]) expect(CJK.test(i.label.replace(/（.*?）/g, ''))).toBe(false);
	});

	test('入っている開発版は Reinstall <名前>(契約5 の 2)。古い開発版が入っているときは子の方が Reinstall', () => {
		expect(installLabel('x', false)).toBe('Install x');
		expect(installLabel('x', true)).toBe('Reinstall x');
		const items = buildBranchMenu(row({ build: build(3, true), installed: true }), true);
		expect(items[0].label).toBe('Reinstall dev-req-96-stage1 #3（2026-12-03 09:00 JST）');
		const older = buildBranchMenu(row({ olderBuilds: [build(2, true), build(1)] }), true)[1].children!;
		expect(older[0].label).toBe('Reinstall dev-req-96-stage1 #2（2026-12-02 09:00 JST）');
		expect(older[1].label).toBe('Install dev-req-96-stage1 #1（2026-12-01 09:00 JST）');
	});

	test('開発版が無い → Install の 2 項目は無い(灰色でなく無い)。古い開発版が無い → Install Older Build は無い', () => {
		expect(ids(buildBranchMenu(row({ build: null, olderBuilds: [] }), true))).toEqual(['open-pr', 'open-branch', 'copy-name']);
		expect(ids(buildBranchMenu(row({ olderBuilds: [] }), true))).toEqual(['install', 'open-pr', 'open-branch', 'copy-name']);
	});

	test('PR が無い → Open Pull Request on Web は無い', () => {
		expect(ids(buildBranchMenu(row({ pr: null }), true))).toEqual(['install', 'install-older', 'open-branch', 'copy-name']);
	});

	test('gh が使えない → Install と PR の項目は無い(ツリーだけ=契約4 の 4)。Open Branch / Copy は残る', () => {
		expect(ids(buildBranchMenu(row(), false))).toEqual(['open-branch', 'copy-name']);
		expect(ids(buildBranchMenu(row({ build: null, pr: null }), false))).toEqual(['open-branch', 'copy-name']);
	});

	test('Open Branch on Web の URL: `<repo>/tree/<名前>`(`/` はそのまま・ほかはエンコード)', () => {
		expect(branchWebUrl(REPO, 'loop/req-96-stage1')).toBe(`${REPO}/tree/loop/req-96-stage1`);
		expect(branchWebUrl(`${REPO}/`, 'main')).toBe(`${REPO}/tree/main`);
		expect(branchWebUrl(REPO, 'feature/日本語 name')).toBe(`${REPO}/tree/feature/${encodeURIComponent('日本語 name')}`);
		expect(branchWebUrl(REPO, 'a#b?c')).toBe(`${REPO}/tree/a%23b%3Fc`);
	});
});

describe('AC-96-8: 幹の公開の版の印の右クリック(契約5 の 3)', () => {
	const mark = (over: Partial<ReleaseMark> = {}): ReleaseMark => ({
		tag: 'v0.7.11',
		sha: 'bbbb',
		installed: false,
		installable: true,
		webUrl: 'https://github.com/firstfournotes/vellis/releases/tag/v0.7.11',
		...over,
	});

	test('Install Vellis <版> / Open Release on Web。入っていれば Reinstall', () => {
		const items = buildReleaseMenu(mark());
		expect(ids(items)).toEqual(['install-release', 'open-release']);
		expect(labels(items)).toEqual(['Install Vellis v0.7.11', 'Open Release on Web']);
		expect(labels(buildReleaseMenu(mark({ installed: true })))[0]).toBe('Reinstall Vellis v0.7.11');
	});

	test('入れられない(Vellis のリポジトリでない・公開版の一覧に無い)→ Open Release on Web だけ', () => {
		expect(ids(buildReleaseMenu(mark({ installable: false })))).toEqual(['open-release']);
	});

	test('公開版の URL は配布のリポジトリ(firstfournotes/vellis)', () => {
		expect(releaseWebUrl('v0.7.11')).toBe('https://github.com/firstfournotes/vellis/releases/tag/v0.7.11');
	});
});
