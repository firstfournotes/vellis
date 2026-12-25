/**
 * 要件125(Agents の窓のマシンの見出しから、新しい窓を開く)の受け入れテスト — 値と純関数(unit プロジェクト)。
 * 正本= docs/requirements/req-125.md の契約1・3・4・5 と AC-125-1・AC-125-3・AC-125-5・AC-125-6 の TS の部分。
 * 部品の配線は src/components/agents/AgentsWindowView.req125.wiring.test.ts、ページは AgentsWindowPage.req125.wiring.test.ts、
 * Rust の側は src-tauri/tests/acceptance_req125.rs。
 *
 * 判定するもの:
 * - AC-125-1(契約1 の 1〜4): マシンの見出しの右のボタンと右クリックのメニューに出す項目を 1 つの純関数 `machineHeadingActions(machine)` で決める
 *   (要件124 の `rootHeadingActions` と同じ作り)。すべてのマシン(This Mac・リモートのどの状態・要件124 の登録の無い ssh のホスト)に
 *   New Window(アイコン `window`)が 1 つ。読み上げの名前は `newWindowLabel(machine)`= This Mac は `New Window`、リモートは `New Window on <host>`
 * - AC-125-3: command の名前が Rust の定数と同じ(`agents_new_window`)
 * - AC-125-5(契約4): 要件124 の Show Window のアイコンは `arrow-r`(窓のアイコン `window` は New Window が使う。2 つは違う)
 * - AC-125-6(契約5 の 1): 足した TS(`machine-actions.ts`)に要件94 AC-94-12 の禁止の文字列が無い・IPC を持たない(値と純関数だけ)
 *
 * ## 公開の形(implementer はこれに合わせる)
 * - 新しいファイル `src/lib/agents/machine-actions.ts`:
 *   - `export const NEW_WINDOW_LABEL = 'New Window'`・`export const NEW_WINDOW_ICON = 'window'`・
 *     `export const AGENTS_NEW_WINDOW_COMMAND = 'agents_new_window'`
 *   - `export interface MachineHeadingAction { action: 'new-window'; label: string; icon: string }`
 *   - `export function machineHeadingActions(machine: MachineGroup): MachineHeadingAction[]`
 *     = どのマシンでも `[{ action: 'new-window', label: NEW_WINDOW_LABEL, icon: NEW_WINDOW_ICON }]`(毎回新しい配列。マシンを変えない)
 *   - `export function newWindowLabel(machine: MachineGroup): string`= `machine.remote` が null なら `New Window`、ほかは `New Window on <machine.name>`
 * - Rust の `src-tauri/src/agent_windows.rs` に `pub const AGENTS_NEW_WINDOW_COMMAND: &str = "agents_new_window";`
 *
 * ## 赤の源
 * `./machine-actions` が無いので import で赤。Rust の定数も無い。
 *
 * ## 判断の記録(test-writer 2026-12-21)
 * - メニューの項目の文字はどのマシンでも `New Window`(契約1 の 2 の字面)。`New Window on <host>` は読み上げの名前(ボタンの aria-label)だけ
 * - This Mac かどうかは `remote` が null かで決める(This Mac の `MachineGroup.remote` は null。名前の `This Mac` の字面では決めない)
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
	AGENTS_NEW_WINDOW_COMMAND,
	NEW_WINDOW_ICON,
	NEW_WINDOW_LABEL,
	machineHeadingActions,
	newWindowLabel,
	type MachineHeadingAction,
} from './machine-actions';
import { SHOW_WINDOW_ICON, rootHeadingActions } from './root-actions';
import type { MachineGroup, RemoteInfo, RootGroup } from './snapshot';

const REPO_ROOT = resolve(__dirname, '../../..');
const read = (rel: string) => {
	try {
		return readFileSync(resolve(REPO_ROOT, rel), 'utf8');
	} catch {
		return '';
	}
};

const remote = (phase: Record<string, unknown>, stale = false): RemoteInfo => ({ phase, stale, as_of_ms: null }) as unknown as RemoteInfo;

function machine(name: string, info: RemoteInfo | null): MachineGroup {
	return { name, places: [], remote: info, roots: [] };
}

const THIS_MAC = machine('This Mac', null);
const REMOTES: Array<[string, MachineGroup]> = [
	['ok', machine('mac-mini', remote({ kind: 'ok' }))],
	['ok, stale', machine('mac-mini', remote({ kind: 'ok' }, true))],
	['connecting', machine('mac-mini', remote({ kind: 'connecting' }))],
	["can't connect", machine('build-box', remote({ kind: 'cant_connect', reason: 'timed out' }))],
	["can't read sessions", machine('gpu-1', remote({ kind: 'cant_read', reason: 'no tmux' }))],
	['a host not in Machines (要件124)', machine('me@box:2222', remote({ kind: 'windows_only' }))],
];

const NEW: MachineHeadingAction = { action: 'new-window', label: 'New Window', icon: 'window' };

describe('AC-125-1 (契約1): machineHeadingActions — New Window on every machine’s heading', () => {
	it('the words, the icon and the command are fixed', () => {
		expect(NEW_WINDOW_LABEL).toBe('New Window');
		expect(NEW_WINDOW_ICON).toBe('window');
		expect(AGENTS_NEW_WINDOW_COMMAND).toBe('agents_new_window');
	});

	it('This Mac gets New Window', () => {
		expect(machineHeadingActions(THIS_MAC)).toEqual([NEW]);
	});

	it.each(REMOTES)('a remote machine (%s) gets New Window too (契約1 の 3・4)', (_, m) => {
		expect(machineHeadingActions(m)).toEqual([NEW]);
	});

	it('a machine with groups and rows gets the same one item', () => {
		const group: RootGroup = { path: '/Users/me/w/product-vellis', display_path: '~/w/product-vellis', name: 'product-vellis', parent_hint: null, waiting: 0, rows: [], has_window: true };
		expect(machineHeadingActions({ ...THIS_MAC, roots: [group] })).toEqual([NEW]);
	});

	it('an array of items, a new one each time; the machine is not changed', () => {
		const m = REMOTES[2]![1];
		const before = JSON.stringify(m);
		const first = machineHeadingActions(m);
		const second = machineHeadingActions(m);
		expect(Array.isArray(first)).toBe(true);
		expect(first).not.toBe(second);
		first.push({ ...NEW, label: 'changed' });
		expect(machineHeadingActions(m)).toEqual([NEW]);
		expect(JSON.stringify(m)).toBe(before);
	});
});

describe('AC-125-1 (契約1 の 1): newWindowLabel — the name read out', () => {
	it('This Mac: New Window', () => {
		expect(newWindowLabel(THIS_MAC)).toBe('New Window');
	});

	it('a remote machine: New Window on <host>, in every state', () => {
		expect(newWindowLabel(REMOTES[0]![1])).toBe('New Window on mac-mini');
		expect(newWindowLabel(REMOTES[2]![1])).toBe('New Window on mac-mini');
		expect(newWindowLabel(REMOTES[3]![1])).toBe('New Window on build-box');
		expect(newWindowLabel(REMOTES[4]![1])).toBe('New Window on gpu-1');
		expect(newWindowLabel(REMOTES[5]![1])).toBe('New Window on me@box:2222');
	});

	it('decided by remote, not by the words "This Mac"', () => {
		expect(newWindowLabel(machine('This Mac', remote({ kind: 'ok' }))), 'a remote host that happens to be called "This Mac"').toBe('New Window on This Mac');
	});
});

describe('AC-125-5 (契約4): Show Window (要件124) is the arrow; New Window is the window', () => {
	it('the two icons differ: arrow-r for Show Window, window for New Window', () => {
		expect(SHOW_WINDOW_ICON).toBe('arrow-r');
		const group: RootGroup = { path: '/Users/me/w/cad', display_path: '~/w/cad', name: 'cad', parent_hint: null, waiting: 0, rows: [], has_window: true };
		expect(rootHeadingActions(group).map((a) => a.icon)).toEqual(['arrow-r']);
		expect(machineHeadingActions(THIS_MAC).map((a) => a.icon)).toEqual(['window']);
		expect(SHOW_WINDOW_ICON).not.toBe(NEW_WINDOW_ICON);
	});
});

describe('AC-125-3: the spelling is Rust’s', () => {
	it('the command name is the Rust constant', () => {
		const rust = read('src-tauri/src/agent_windows.rs');
		const m = /pub const AGENTS_NEW_WINDOW_COMMAND:\s*&str\s*=\s*"([a-z_]+)";/.exec(rust);
		expect(m, 'src-tauri/src/agent_windows.rs defines AGENTS_NEW_WINDOW_COMMAND').not.toBeNull();
		expect(m![1]).toBe(AGENTS_NEW_WINDOW_COMMAND);
	});
});

describe('AC-125-6 (契約5 の 1): machine-actions.ts touches nothing it must not', () => {
	it('no forbidden strings of AC-94-12, no IPC, no storage, no network', () => {
		const src = read('src/lib/agents/machine-actions.ts');
		expect(src.length, 'src/lib/agents/machine-actions.ts exists').toBeGreaterThan(0);
		for (const needle of [
			'.claude', '.codex', '.credentials', 'oauth', 'api.anthropic.com', 'keychain', 'Keychain',
			'fetch(', 'XMLHttpRequest', 'WebSocket', 'localStorage', 'sessionStorage', 'indexedDB', 'invoke(', 'listen(', '@tauri-apps',
		]) {
			expect(src, `machine-actions.ts must not contain ${JSON.stringify(needle)}`).not.toContain(needle);
		}
	});
});
