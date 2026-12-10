/**
 * 要件94 段階2b(root ごとの組・契約16)の受け入れテスト — root の見出しの文字(`snapshot.ts` の純関数)。
 * docs/requirements/req-94.md「段階2b: root ごとの組(契約16)」(t6)。Rust 側(root の決め方・組・リモート)は
 * src-tauri/tests/acceptance_req94_roots.rs。画面(AC-94-28)は周回2 で AgentsWindowView の配線のテストに書く。
 *
 * 判定するもの:
 * - AC-94-26: `rootHeading(group)` が `<root のフォルダ名> (<数>)`、待ちがあれば `<名前> (<数> · <待ち> waiting)`(場所の見出し `placeHeading` と同じ決まり)。
 *   数は rows.length。親のフォルダの添え(`parent_hint`)は見出しの文字に入れない(画面で薄く添える)。Other も同じ形
 *
 * ## 公開の形(implementer はこれに合わせる。Rust の JSON と同じ綴り)
 * - `export interface RowRoot { path: string; display_path: string }`・`AgentRow.root?: RowRoot | null`
 * - `export interface RootGroup { path: string | null; display_path: string | null; name: string; parent_hint: string | null; waiting: number; rows: AgentRow[] }`
 * - `MachineGroup.roots?: RootGroup[]`(既存のテストの型付きのリテラルを壊さないよう、足す欄は省けるものにする)
 * - `export function rootHeading(group: RootGroup): string`
 *
 * ## 赤の源
 * `./snapshot` に `rootHeading` が無いので呼び出しで赤。
 */
import { describe, expect, it } from 'vitest';

import { rootHeading, type AgentRow, type RootGroup } from './snapshot';

const row = (key: string): AgentRow =>
	({
		key,
		kind: 'claude',
		origin: { place: 'other', tty: null },
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name: key,
		cwd: null,
		session_id: null,
		pid: null,
		started_at_ms: null,
		changed_at_ms: 0,
		msg: null,
		children: [],
		active_children: 0,
		usage: null,
		root: null,
	}) as AgentRow;

const rows = (n: number) => Array.from({ length: n }, (_, i) => row(`r${i}`));

const group = (name: string, count: number, waiting: number, extra: Partial<RootGroup> = {}): RootGroup => ({
	path: `/Users/me/w/${name}`,
	display_path: `~/w/${name}`,
	name,
	parent_hint: null,
	waiting,
	rows: rows(count),
	...extra,
});

describe('AC-94-26: rootHeading', () => {
	it('"<name> (<count>)" and, when someone waits, "<name> (<count> · <waiting> waiting)"', () => {
		expect(rootHeading(group('product-vellis', 5, 2))).toBe('product-vellis (5 · 2 waiting)');
		expect(rootHeading(group('office-yutani', 1, 0))).toBe('office-yutani (1)');
		expect(rootHeading(group('render-farm', 2, 1))).toBe('render-farm (2 · 1 waiting)');
	});

	it('the count is the rows, not a number carried separately', () => {
		expect(rootHeading(group('notes', 0, 0))).toBe('notes (0)');
		expect(rootHeading(group('notes', 3, 0))).toBe('notes (3)');
	});

	it('the parent folder added to a name used twice is not part of the heading text', () => {
		const old = group('vellis', 1, 0, { path: '/Users/me/old/vellis', display_path: '~/old/vellis', parent_hint: '~/old' });
		expect(rootHeading(old)).toBe('vellis (1)');
	});

	it('Other has the same form', () => {
		const other = group('Other', 2, 1, { path: null, display_path: null });
		expect(rootHeading(other)).toBe('Other (2 · 1 waiting)');
	});
});
