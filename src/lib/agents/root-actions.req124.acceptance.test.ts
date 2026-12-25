/**
 * 要件124(Agents の窓に、エージェントの動いていない Vellis の窓の root も出す)の受け入れテスト — 値と純関数(unit プロジェクト)。
 * 正本= docs/requirements/req-124.md の契約2・3 と AC-124-4・AC-124-5・AC-124-7 の TS の部分。
 * 部品の配線は src/components/agents/AgentsWindowView.req124.wiring.test.ts、ページは AgentsWindowPage.req124.wiring.test.ts、
 * Rust の側は src-tauri/tests/acceptance_req124.rs・acceptance_req124b.rs。
 *
 * 判定するもの:
 * - AC-124-5(契約3 の 1・2): 見出しの右のボタンと右クリックのメニューに出す項目を 1 つの純関数 `rootHeadingActions(group)` で決める。
 *   窓のある組(`has_window`)すべてに Show Window(アイコン `arrow-r`)・窓の無い組と Other には何も無い。項目は配列で返す
 *   (後で項目を足せる形。要件125 の項目はここに書かない)
 * - AC-124-4(契約2): 窓だけの組の見出しは `<名前> (0)`(`rootHeading` のまま)・畳んだときの状態の印は出ない(`rootSummary` が null)・中の 1 行の文字は
 *   `No agents`
 * - 登録の無い ssh のホストのマシン(`RemotePhase` の `windows_only`)の見出しに、Connecting… などの添え書きも理由の行も出ない(`machineNote`・`remoteReason` が null)
 * - 型の綴りが Rust の JSON と同じ(`RootGroup.has_window?: boolean`・`RemotePhase` の `kind: 'windows_only'`)。command の名前が Rust の定数と同じ
 * - AC-124-7: 足した TS(`root-actions.ts`)に要件94 AC-94-12 の禁止の文字列が無い・IPC を持たない(値と純関数だけ)
 *
 * ## 公開の形(implementer はこれに合わせる)
 * - 新しいファイル `src/lib/agents/root-actions.ts`:
 *   - `export const SHOW_WINDOW_LABEL = 'Show Window'`・`export const SHOW_WINDOW_ICON = 'arrow-r'`・`export const NO_AGENTS_LABEL = 'No agents'`・
 *     `export const AGENTS_SHOW_ROOT_WINDOW_COMMAND = 'agents_show_root_window'`
 *   - `export interface RootHeadingAction { action: 'show-window'; label: string; icon: string }`
 *   - `export function rootHeadingActions(group: RootGroup): RootHeadingAction[]`(`group.has_window === true` かつ `path !== null` なら
 *     `[{ action: 'show-window', label: SHOW_WINDOW_LABEL, icon: SHOW_WINDOW_ICON }]`、ほかは `[]`。毎回新しい配列)
 * - `src/lib/agents/snapshot.ts`: `RootGroup` に `has_window?: boolean`(省ける欄=今のテストの型付きのリテラルを壊さない)・`RemotePhase` に
 *   `{ kind: 'windows_only' }`・`machineNote` と `remoteReason` は `windows_only` で null
 *
 * ## 赤の源
 * `./root-actions` が無いので import で赤。`machineNote` は今 `windows_only` に `Can't read sessions` を返すので赤。
 *
 * ## 判断の記録(test-writer 2026-12-21)
 * - ボタンとメニューの項目を同じ純関数の配列にした(要件125 などで項目を足すとき、両方が同じ所から増える)。アイコンの名前も項目に持たせる
 * - Other の組は path が null なので、`has_window` が付いていても何も出さない(Rust は Other に窓を付けない)
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
	AGENTS_SHOW_ROOT_WINDOW_COMMAND,
	NO_AGENTS_LABEL,
	SHOW_WINDOW_ICON,
	SHOW_WINDOW_LABEL,
	rootHeadingActions,
	type RootHeadingAction,
} from './root-actions';
import { machineNote, remoteReason, rootHeading, rootSummary, type AgentRow, type RemoteInfo, type RootGroup } from './snapshot';

const REPO_ROOT = resolve(__dirname, '../../..');
const read = (rel: string) => {
	try {
		return readFileSync(resolve(REPO_ROOT, rel), 'utf8');
	} catch {
		return '';
	}
};

const idleRow = (key: string): AgentRow =>
	({
		key,
		kind: 'claude',
		origin: { place: 'tmux', tty: null },
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name: key,
		cwd: '~/w/product-vellis',
		session_id: null,
		pid: null,
		started_at_ms: null,
		changed_at_ms: 0,
		msg: null,
		children: [],
		active_children: 0,
		usage: null,
		root: { path: '/Users/me/w/product-vellis', display_path: '~/w/product-vellis' },
	}) as AgentRow;

function group(name: string, rows: AgentRow[], has_window: boolean | undefined, path: string | null = `/Users/me/w/${name}`): RootGroup {
	const g: RootGroup = { path, display_path: path === null ? null : `~/w/${name}`, name, parent_hint: null, waiting: 0, rows };
	if (has_window !== undefined) g.has_window = has_window;
	return g;
}

const SHOW: RootHeadingAction = { action: 'show-window', label: 'Show Window', icon: 'arrow-r' };

describe('AC-124-5 (契約3 の 1・2): rootHeadingActions — Show Window for every group with a window', () => {
	it('the words, the icon and the command are fixed', () => {
		expect(SHOW_WINDOW_LABEL).toBe('Show Window');
		expect(SHOW_WINDOW_ICON).toBe('arrow-r');
		expect(NO_AGENTS_LABEL).toBe('No agents');
		expect(AGENTS_SHOW_ROOT_WINDOW_COMMAND).toBe('agents_show_root_window');
	});

	it('a window-only group and an agent group with a window both get Show Window', () => {
		expect(rootHeadingActions(group('product-ai-cad', [], true))).toEqual([SHOW]);
		expect(rootHeadingActions(group('product-vellis', [idleRow('a'), idleRow('b')], true))).toEqual([SHOW]);
	});

	it('a group without a window and Other get nothing', () => {
		expect(rootHeadingActions(group('office-yutani', [idleRow('a')], false))).toEqual([]);
		expect(rootHeadingActions(group('office-yutani', [idleRow('a')], undefined)), 'the older shape (no has_window): no window').toEqual([]);
		expect(rootHeadingActions(group('Other', [idleRow('a')], false, null))).toEqual([]);
		expect(rootHeadingActions(group('Other', [idleRow('a')], true, null)), 'Other has no root to show').toEqual([]);
	});

	it('an array of items, a new one each time (items can be added later); the group is not changed', () => {
		const g = group('product-ai-cad', [], true);
		const before = JSON.stringify(g);
		const first = rootHeadingActions(g);
		const second = rootHeadingActions(g);
		expect(Array.isArray(first)).toBe(true);
		expect(first).not.toBe(second);
		first.push({ ...SHOW, label: 'changed' });
		expect(rootHeadingActions(g)).toEqual([SHOW]);
		expect(JSON.stringify(g)).toBe(before);
	});
});

describe('AC-124-4 (契約2): a window-only group', () => {
	it('its heading is "<name> (0)" and a folded one shows no state', () => {
		const g = group('product-ai-cad', [], true);
		expect(rootHeading(g)).toBe('product-ai-cad (0)');
		expect(rootSummary(g), 'no rows: no state mark (要件114 の印はセッションの状態)').toBeNull();
	});
});

describe('契約1 の 3: the heading of a host that is not in Machines', () => {
	const windowsOnly = { phase: { kind: 'windows_only' }, stale: false, as_of_ms: null } as unknown as RemoteInfo;
	it('has no note (Connecting… / Can’t connect / Can’t read sessions) and no reason line', () => {
		expect(machineNote(windowsOnly)).toBeNull();
		expect(remoteReason(windowsOnly)).toBeNull();
	});
	it('the other phases are as before', () => {
		expect(machineNote({ phase: { kind: 'connecting' }, stale: false, as_of_ms: null })).toBe('Connecting…');
		expect(machineNote({ phase: { kind: 'ok' }, stale: false, as_of_ms: null })).toBeNull();
		expect(machineNote({ phase: { kind: 'cant_read', reason: 'x' }, stale: false, as_of_ms: null })).toBe("Can't read sessions");
	});
});

describe('the spellings are Rust’s', () => {
	it('snapshot.ts: RootGroup.has_window is optional; RemotePhase has windows_only', () => {
		const snapshot = read('src/lib/agents/snapshot.ts');
		expect(snapshot).toMatch(/interface RootGroup\s*\{[^}]*has_window\?:\s*boolean/);
		expect(snapshot).toContain("kind: 'windows_only'");
	});
	it('the command name is the Rust constant', () => {
		const rust = read('src-tauri/src/agent_windows.rs');
		const m = /pub const AGENTS_SHOW_ROOT_WINDOW_COMMAND:\s*&str\s*=\s*"([a-z_]+)";/.exec(rust);
		expect(m, 'src-tauri/src/agent_windows.rs defines AGENTS_SHOW_ROOT_WINDOW_COMMAND').not.toBeNull();
		expect(m![1]).toBe(AGENTS_SHOW_ROOT_WINDOW_COMMAND);
	});
});

describe('AC-124-7: root-actions.ts touches nothing it must not', () => {
	it('no forbidden strings of AC-94-12, no IPC, no storage, no network', () => {
		const src = read('src/lib/agents/root-actions.ts');
		expect(src.length, 'src/lib/agents/root-actions.ts exists').toBeGreaterThan(0);
		for (const needle of [
			'.claude', '.codex', '.credentials', 'oauth', 'api.anthropic.com', 'keychain', 'Keychain',
			'fetch(', 'XMLHttpRequest', 'WebSocket', 'localStorage', 'sessionStorage', 'indexedDB', 'invoke(', 'listen(', '@tauri-apps',
		]) {
			expect(src, `root-actions.ts must not contain ${JSON.stringify(needle)}`).not.toContain(needle);
		}
	});
});
