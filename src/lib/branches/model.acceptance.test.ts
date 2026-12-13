/**
 * 要件96 段階1 の受け入れテスト — Web 側の型と文言・マージ済みの絞り込み・Show Merged の記憶(docs/requirements/req-96.md
 * 契約2 の 3・契約3・契約4・契約7 / AC-96-7・AC-96-11。unit プロジェクト)
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-06・docs/requirements/req-96-interfaces.md)
 * ```ts
 * // src/lib/branches/model.ts
 * export const BRANCHES_NO_MAIN_MESSAGE … GH_NOT_GITHUB_MESSAGE     // Rust(branches/mod.rs)と同じ綴り(acceptance_req96.rs が照らす)
 * export const SHOW_MERGED_STORAGE_KEY = 'vellis.branches.show-merged';
 * export function visibleBranches(rows, showMerged): BranchRow[]     // showMerged=false なら merged を除く(並びは保つ)
 * export function loadShowMerged(storage): boolean                    // 'true' のときだけ true(無い・壊れ・読めない → false)
 * export function saveShowMerged(storage, value): void
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-06)
 * - マージ済みの絞り込みは Web 側(Rust の行は merged の真偽を持って全部返す)。切り替えの記憶は localStorage(窓をまたいで同じ)
 * - 既定は隠す(契約2 の 3「既定ではマージ済みを隠す」)→ loadShowMerged は値が無ければ false
 */
import { describe, expect, test } from 'vitest';
import {
	BRANCHES_FETCH_FAILED_MESSAGE,
	BRANCHES_FETCH_SKIPPED_MESSAGE,
	BRANCHES_GIT_NOT_INSTALLED_MESSAGE,
	BRANCHES_NOT_A_REPOSITORY_MESSAGE,
	BRANCHES_NO_MAIN_MESSAGE,
	BRANCHES_REMOTE_ROOT_MESSAGE,
	GH_NOT_GITHUB_MESSAGE,
	GH_NOT_INSTALLED_MESSAGE,
	GH_NOT_LOGGED_IN_MESSAGE,
	SHOW_MERGED_STORAGE_KEY,
	loadShowMerged,
	saveShowMerged,
	visibleBranches,
	type BranchRow,
} from './model';
import { CJK } from '$lib/cjk.testkit';

function row(name: string, merged: boolean): BranchRow {
	return {
		name,
		tip: `tip-${name}`,
		ahead: 1,
		behind: 0,
		base: 'abcdef0123456789',
		baseSubject: 'base',
		// 要件96 段階2 の要件側更新 3(2026-12-07 由谷承認): 先頭のコミットの件名を足す(足すだけ)。
		subject: `tip of ${name}`,
		baseCommittedAt: 1,
		committedAt: 2,
		merged,
		parent: null,
		localOnly: false,
		remoteOnly: false,
		localAhead: 0,
		localBehind: 0,
		pr: null,
		build: null,
		olderBuilds: [],
		installed: false,
		webUrl: null,
	};
}

function fakeStorage(initial: Record<string, string> = {}): Storage & { data: Record<string, string> } {
	const data = { ...initial };
	return {
		data,
		get length() {
			return Object.keys(data).length;
		},
		clear: () => {
			for (const k of Object.keys(data)) delete data[k];
		},
		getItem: (k: string) => (k in data ? data[k] : null),
		key: (i: number) => Object.keys(data)[i] ?? null,
		removeItem: (k: string) => {
			delete data[k];
		},
		setItem: (k: string, v: string) => {
			data[k] = String(v);
		},
	} as Storage & { data: Record<string, string> };
}

describe('AC-96-7・AC-96-11: 文言は英語の 1 行で Rust と同じ綴り(契約2 の 1・契約4・契約7)', () => {
	test('固定の文言', () => {
		expect(BRANCHES_NO_MAIN_MESSAGE).toBe('No main branch was found.');
		expect(BRANCHES_FETCH_FAILED_MESSAGE).toBe('Could not fetch from origin. Showing local information.');
		expect(BRANCHES_FETCH_SKIPPED_MESSAGE).toBe('Fetch was skipped because this repository sets its own commands.');
		expect(BRANCHES_GIT_NOT_INSTALLED_MESSAGE).toBe('git is not installed.');
		expect(BRANCHES_NOT_A_REPOSITORY_MESSAGE).toBe('This folder is not a git repository.');
		expect(BRANCHES_REMOTE_ROOT_MESSAGE).toBe('Branches are not available for remote folders.');
		expect(GH_NOT_INSTALLED_MESSAGE).toBe('gh is not installed. Pull requests and builds are not shown.');
		expect(GH_NOT_LOGGED_IN_MESSAGE).toBe('gh is not logged in. Pull requests and builds are not shown.');
		expect(GH_NOT_GITHUB_MESSAGE).toBe('The remote is not on GitHub. Pull requests and builds are not shown.');
		for (const m of [
			BRANCHES_NO_MAIN_MESSAGE,
			BRANCHES_FETCH_FAILED_MESSAGE,
			BRANCHES_FETCH_SKIPPED_MESSAGE,
			BRANCHES_GIT_NOT_INSTALLED_MESSAGE,
			BRANCHES_NOT_A_REPOSITORY_MESSAGE,
			BRANCHES_REMOTE_ROOT_MESSAGE,
			GH_NOT_INSTALLED_MESSAGE,
			GH_NOT_LOGGED_IN_MESSAGE,
			GH_NOT_GITHUB_MESSAGE,
		]) {
			expect(CJK.test(m)).toBe(false);
			expect(m.includes('\n')).toBe(false);
		}
	});
});

describe('AC-96-7: マージ済みは既定で隠し、Show Merged で出す(契約2 の 3)', () => {
	const rows = [row('open-1', false), row('done-1', true), row('open-2', false), row('done-2', true)];

	test('visibleBranches: showMerged=false で merged を除く(並びは保つ)・true で全部', () => {
		expect(visibleBranches(rows, false).map((r) => r.name)).toEqual(['open-1', 'open-2']);
		expect(visibleBranches(rows, true).map((r) => r.name)).toEqual(['open-1', 'done-1', 'open-2', 'done-2']);
		expect(visibleBranches([], false)).toEqual([]);
		expect(visibleBranches(rows, true)).not.toBe(rows);
	});

	test('記憶のキーは vellis.branches.show-merged。"true" のときだけ true・無ければ false(既定は隠す)', () => {
		expect(SHOW_MERGED_STORAGE_KEY).toBe('vellis.branches.show-merged');
		expect(loadShowMerged(fakeStorage())).toBe(false);
		expect(loadShowMerged(fakeStorage({ [SHOW_MERGED_STORAGE_KEY]: 'true' }))).toBe(true);
		expect(loadShowMerged(fakeStorage({ [SHOW_MERGED_STORAGE_KEY]: 'false' }))).toBe(false);
		expect(loadShowMerged(fakeStorage({ [SHOW_MERGED_STORAGE_KEY]: '1' }))).toBe(false);
		expect(loadShowMerged(fakeStorage({ [SHOW_MERGED_STORAGE_KEY]: 'TRUE' }))).toBe(false);
		const throwing = {
			getItem: () => {
				throw new Error('blocked');
			},
		};
		expect(loadShowMerged(throwing)).toBe(false);
	});

	test('saveShowMerged は "true" / "false" を書く。読めば戻る', () => {
		const s = fakeStorage();
		saveShowMerged(s, true);
		expect(s.data[SHOW_MERGED_STORAGE_KEY]).toBe('true');
		expect(loadShowMerged(s)).toBe(true);
		saveShowMerged(s, false);
		expect(s.data[SHOW_MERGED_STORAGE_KEY]).toBe('false');
		expect(loadShowMerged(s)).toBe(false);
		expect(Object.keys(s.data)).toEqual([SHOW_MERGED_STORAGE_KEY]);
		const throwing = {
			setItem: () => {
				throw new Error('blocked');
			},
		};
		expect(() => saveShowMerged(throwing, true)).not.toThrow();
	});
});
