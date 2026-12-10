/**
 * 要件94 段階2b(root ごとの組・契約16)の受け入れテスト — 畳んだ root の記録(AC-94-28 の「畳んだ状態を保存して戻す」の純関数)。
 * docs/requirements/req-94.md「段階2b: root ごとの組(契約16)」の「畳む(t7)」。部品の配線は
 * src/components/agents/AgentsWindowView.req94-roots.wiring.test.ts。
 *
 * 判定するもの:
 * - 記録は「マシンの名前と root のパスの組」の並び(Other は root を null とする)。Agents の窓の Web Storage の 1 つのキーに JSON の配列
 *   `[[<マシン>, <root のパス | null>], …]`(古いものが先)で置く
 * - `toggleRootCollapsed` が、無ければ末尾に足し、あれば取り除く(元の配列は変えない)。マシンが違えば同じパスでも別・Other(null)はパスと別。
 *   開いてからまた畳むと末尾(新しい側)へ動く。256 件を超えたら古いもの(先頭)から捨てる
 * - `loadCollapsedRoots` が、無い・JSON でない・配列でない値を空として読み、形の悪い要素(マシンが文字列でない・root が文字列でも null でもない・
 *   2 つ組でない)を捨てる。256 件を超える記録は新しい側の 256 件だけ読む。Storage が無い(null)・読むと例外 → 空
 * - `saveCollapsedRoots` が同じキーに上の形で書く。Storage が無い・書くと例外 → 何もしない(落ちない)
 *
 * ## 公開の形(implementer はこれに合わせる。新しいファイル `src/lib/agents/collapsed-roots.ts`)
 * - `export const AGENTS_COLLAPSED_ROOTS_KEY = 'vellis.agents.collapsed-roots'`
 * - `export const MAX_COLLAPSED_ROOTS = 256`
 * - `export type CollapsedRoot = [machine: string, root: string | null]`
 * - `export function loadCollapsedRoots(storage: Pick<Storage, 'getItem'> | null | undefined): CollapsedRoot[]`
 * - `export function saveCollapsedRoots(storage: Pick<Storage, 'setItem'> | null | undefined, list: readonly CollapsedRoot[]): void`
 * - `export function isRootCollapsed(list: readonly CollapsedRoot[], machine: string, root: string | null): boolean`
 * - `export function toggleRootCollapsed(list: readonly CollapsedRoot[], machine: string, root: string | null): CollapsedRoot[]`
 * - このファイルは Storage を引数で受け取り、ブラウザの Storage の名前を書かない(AC-94-12・AC-94-21 の走査は `src/lib/agents/` に
 *   `localStorage` の文字列を許さない)
 *
 * ## 赤の源
 * `./collapsed-roots` が無いので import で赤。
 */
import { describe, expect, it, vi } from 'vitest';

import {
	AGENTS_COLLAPSED_ROOTS_KEY,
	MAX_COLLAPSED_ROOTS,
	isRootCollapsed,
	loadCollapsedRoots,
	saveCollapsedRoots,
	toggleRootCollapsed,
	type CollapsedRoot,
} from './collapsed-roots';

/** A Map-backed stand-in for the window's Web Storage. */
function memoryStorage(initial: Record<string, string> = {}) {
	const map = new Map(Object.entries(initial));
	return {
		map,
		getItem: vi.fn((key: string) => (map.has(key) ? (map.get(key) as string) : null)),
		setItem: vi.fn((key: string, value: string) => {
			map.set(key, String(value));
		}),
	};
}

const stored = (value: unknown) => memoryStorage({ [AGENTS_COLLAPSED_ROOTS_KEY]: JSON.stringify(value) });

describe('AC-94-28: the key and the limit', () => {
	it('one fixed key and 256 entries at most', () => {
		expect(AGENTS_COLLAPSED_ROOTS_KEY).toBe('vellis.agents.collapsed-roots');
		expect(MAX_COLLAPSED_ROOTS).toBe(256);
	});
});

describe('AC-94-28: toggleRootCollapsed / isRootCollapsed', () => {
	it('folding appends (machine, root); folding again opens it; the input is not changed', () => {
		const empty: CollapsedRoot[] = [];
		const one = toggleRootCollapsed(empty, 'This Mac', '/Users/me/w/vellis');
		expect(one).toEqual([['This Mac', '/Users/me/w/vellis']]);
		expect(empty).toEqual([]);
		expect(isRootCollapsed(one, 'This Mac', '/Users/me/w/vellis')).toBe(true);
		const two = toggleRootCollapsed(one, 'mac-mini', null);
		expect(two).toEqual([
			['This Mac', '/Users/me/w/vellis'],
			['mac-mini', null],
		]);
		expect(one).toEqual([['This Mac', '/Users/me/w/vellis']]);
		const back = toggleRootCollapsed(two, 'This Mac', '/Users/me/w/vellis');
		expect(back).toEqual([['mac-mini', null]]);
		expect(isRootCollapsed(back, 'This Mac', '/Users/me/w/vellis')).toBe(false);
	});

	it('a machine and a root are one key: the same path on another machine and Other are separate', () => {
		const list = toggleRootCollapsed([], 'This Mac', '/srv/app');
		expect(isRootCollapsed(list, 'This Mac', '/srv/app')).toBe(true);
		expect(isRootCollapsed(list, 'mac-mini', '/srv/app')).toBe(false);
		expect(isRootCollapsed(list, 'This Mac', null)).toBe(false);
		expect(isRootCollapsed(list, 'This Mac', '/srv/app/')).toBe(false);
		const other = toggleRootCollapsed(list, 'This Mac', null);
		expect(isRootCollapsed(other, 'This Mac', null)).toBe(true);
		expect(isRootCollapsed(other, 'mac-mini', null)).toBe(false);
	});

	it('opened and folded again: it moves to the newest end', () => {
		let list: CollapsedRoot[] = [];
		list = toggleRootCollapsed(list, 'This Mac', '/a');
		list = toggleRootCollapsed(list, 'This Mac', '/b');
		list = toggleRootCollapsed(list, 'This Mac', '/a');
		list = toggleRootCollapsed(list, 'This Mac', '/a');
		expect(list).toEqual([
			['This Mac', '/b'],
			['This Mac', '/a'],
		]);
	});

	it('more than 256: the oldest are dropped first', () => {
		let list: CollapsedRoot[] = [];
		for (let i = 0; i < MAX_COLLAPSED_ROOTS; i++) list = toggleRootCollapsed(list, 'This Mac', `/r/${i}`);
		expect(list).toHaveLength(256);
		list = toggleRootCollapsed(list, 'mac-mini', null);
		expect(list).toHaveLength(256);
		expect(list[0]).toEqual(['This Mac', '/r/1']);
		expect(list[255]).toEqual(['mac-mini', null]);
		expect(isRootCollapsed(list, 'This Mac', '/r/0')).toBe(false);
		list = toggleRootCollapsed(list, 'mac-mini', '/x');
		expect(list).toHaveLength(256);
		expect(isRootCollapsed(list, 'This Mac', '/r/1')).toBe(false);
		expect(isRootCollapsed(list, 'This Mac', '/r/2')).toBe(true);
	});
});

describe('AC-94-28: saveCollapsedRoots / loadCollapsedRoots', () => {
	it('saves a JSON array of [machine, root | null] pairs under the key, and loads it back', () => {
		const storage = memoryStorage();
		const list: CollapsedRoot[] = [
			['This Mac', '/Users/me/w/vellis'],
			['mac-mini', null],
		];
		saveCollapsedRoots(storage, list);
		expect(storage.setItem).toHaveBeenCalledTimes(1);
		expect(storage.setItem.mock.calls[0][0]).toBe(AGENTS_COLLAPSED_ROOTS_KEY);
		expect(JSON.parse(storage.map.get(AGENTS_COLLAPSED_ROOTS_KEY) as string)).toEqual([
			['This Mac', '/Users/me/w/vellis'],
			['mac-mini', null],
		]);
		expect(loadCollapsedRoots(storage)).toEqual(list);
		expect(storage.getItem).toHaveBeenCalledWith(AGENTS_COLLAPSED_ROOTS_KEY);
	});

	it('nothing stored: empty', () => {
		expect(loadCollapsedRoots(memoryStorage())).toEqual([]);
	});

	it('a broken value reads as empty', () => {
		for (const raw of ['', '{', 'not json', '{}', '{"a":1}', '"text"', '42', 'true', 'null']) {
			expect(loadCollapsedRoots(memoryStorage({ [AGENTS_COLLAPSED_ROOTS_KEY]: raw })), JSON.stringify(raw)).toEqual([]);
		}
	});

	it('elements of the wrong shape are dropped; the good ones are kept in order', () => {
		const storage = stored([
			['This Mac', '/a'],
			[1, '/b'],
			['This Mac', 2],
			['This Mac'],
			['This Mac', '/c', 'extra'],
			'This Mac',
			null,
			{ machine: 'This Mac', root: '/d' },
			['mac-mini', null],
		]);
		expect(loadCollapsedRoots(storage)).toEqual([
			['This Mac', '/a'],
			['mac-mini', null],
		]);
	});

	it('a record longer than 256 is read as its newest 256', () => {
		const long = Array.from({ length: 300 }, (_, i) => ['This Mac', `/r/${i}`]);
		const list = loadCollapsedRoots(stored(long));
		expect(list).toHaveLength(256);
		expect(list[0]).toEqual(['This Mac', '/r/44']);
		expect(list[255]).toEqual(['This Mac', '/r/299']);
	});

	it('no storage, or a storage that throws: load is empty and save does nothing, without throwing', () => {
		expect(loadCollapsedRoots(null)).toEqual([]);
		expect(loadCollapsedRoots(undefined)).toEqual([]);
		expect(() => saveCollapsedRoots(null, [['This Mac', '/a']])).not.toThrow();
		expect(() => saveCollapsedRoots(undefined, [['This Mac', '/a']])).not.toThrow();
		const throwing = {
			getItem: () => {
				throw new Error('SecurityError');
			},
			setItem: () => {
				throw new Error('QuotaExceededError');
			},
		};
		expect(loadCollapsedRoots(throwing)).toEqual([]);
		expect(() => saveCollapsedRoots(throwing, [['This Mac', '/a']])).not.toThrow();
	});

	it('round trip through toggle, save and load', () => {
		const storage = memoryStorage();
		let list = loadCollapsedRoots(storage);
		list = toggleRootCollapsed(list, 'This Mac', '/Users/me/w/vellis');
		saveCollapsedRoots(storage, list);
		list = toggleRootCollapsed(loadCollapsedRoots(storage), 'build-server', '/home/ci/src/ci-fix');
		saveCollapsedRoots(storage, list);
		const again = loadCollapsedRoots(storage);
		expect(isRootCollapsed(again, 'This Mac', '/Users/me/w/vellis')).toBe(true);
		expect(isRootCollapsed(again, 'build-server', '/home/ci/src/ci-fix')).toBe(true);
		expect(isRootCollapsed(again, 'This Mac', '/home/ci/src/ci-fix')).toBe(false);
	});
});
