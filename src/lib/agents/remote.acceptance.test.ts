/**
 * 要件94 段階2(ssh のリモートのマシン)の受け入れテスト — 窓の型と整形の段階2 の分(`snapshot.ts`)と、Agents の窓側の配線のソース走査(unit プロジェクト)。
 * docs/requirements/req-94.md 契約15 (s1)(s4)(s7)。公開の形は docs/requirements/req-94-interfaces.md §7.9・§7.10。
 *
 * 判定するもの:
 * - AC-94-19(TS 側): 見出しの材料 `machineNote`(Connecting… / Can't connect · as of HH:MM / Can't read sessions)・`remoteReason`・`formatClock`。文言の定数は Rust と同じ綴り
 * - AC-94-20(TS 側): シートの並び `sheetEntries`(選んだもの → config の残り)・`filterEntries`・`parseAddedHost`(`user@host:port`。Rust の `is_valid_host_target` と同じ決まり)・`toggleHost`。
 *   `routes/agents/+page.svelte` が `agents_ssh_hosts` / `agents_set_remote_hosts` を呼び、部品に `sshHosts` / `onLoadSshHosts` / `onSetRemoteHosts` を渡す。
 *   部品に `Machines…` のボタンとシートがあり、パスワードやパスフレーズの入力は無い
 * - AC-94-21(TS 側): 段階2 で触った TS / Svelte にも AC-94-12 の禁止の文字列が無い(段階1 の `agents-window.acceptance.test.ts` の走査が同じフォルダを見るので、ここでは追加の語だけ)
 *
 * ## 赤の源
 * `./snapshot` に `machineNote` / `sheetEntries` / `parseAddedHost` などが無いので import で赤。走査の対象(`Machines…`・`agents_ssh_hosts`)も無い。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
	CANT_CONNECT_NOTE,
	CANT_READ_NOTE,
	CONNECTING_NOTE,
	MACHINES_LABEL,
	SSH_BADGE,
	filterEntries,
	formatClock,
	machineNote,
	parseAddedHost,
	remoteReason,
	sheetEntries,
	toggleHost,
	type MachineGroup,
	type RemoteInfo,
	type SheetEntry,
	type SshHostList,
} from './snapshot';

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const here = fileURLToPath(new URL('.', import.meta.url));
const read = (rel: string) => readFileSync(join(here, rel), 'utf8');
const readOrEmpty = (rel: string) => {
	try {
		return read(rel);
	} catch {
		return '';
	}
};

/** `//` の行コメント(URL の `://` は残す)・ブロックコメント・HTML のコメントを剥がす。 */
function stripComments(src: string): string {
	return src
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.split('\n')
		.map((line) => {
			const i = line.indexOf('//');
			if (i < 0) return line;
			if (i > 0 && line[i - 1] === ':') return line;
			return line.slice(0, i);
		})
		.join('\n');
}

const code = (rel: string) => stripComments(readOrEmpty(rel));

const clock = (ms: number) => {
	const d = new Date(ms);
	return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const info = (phase: RemoteInfo['phase'], stale = false, as_of_ms: number | null = null): RemoteInfo => ({ phase, stale, as_of_ms });

const list = (config_hosts: string[], selected: string[], warnings: string[] = []): SshHostList => ({ config_hosts, selected, warnings });

const entry = (host: string, selected: boolean, inConfig: boolean): SheetEntry => ({ host, selected, inConfig });

// ---------------------------------------------------------------------------
// AC-94-19 — 見出しの材料(契約15 (s4))
// ---------------------------------------------------------------------------

describe('AC-94-19: the words of a remote machine heading match the Rust side letter for letter', () => {
	it('constants', () => {
		expect(SSH_BADGE).toBe('ssh');
		expect(CONNECTING_NOTE).toBe('Connecting…');
		expect(CANT_CONNECT_NOTE).toBe("Can't connect");
		expect(CANT_READ_NOTE).toBe("Can't read sessions");
		expect(MACHINES_LABEL).toBe('Machines…');
		const rust = readOrEmpty('../../../src-tauri/src/agents/mod.rs');
		for (const literal of ['"ssh"', '"Connecting…"', `"Can't connect"`, `"Can't read sessions"`, '"Machines…"']) {
			expect(rust, `agents/mod.rs holds ${literal}`).toContain(literal);
		}
	});

	it('formatClock: local HH:MM, zero padded', () => {
		for (const ms of [0, 1_796_400_000_000, 1_796_413_500_000, Date.UTC(2026, 11, 7, 0, 5)]) {
			expect(formatClock(ms)).toBe(clock(ms));
			expect(formatClock(ms)).toMatch(/^\d{2}:\d{2}$/);
		}
	});

	it('machineNote: Connecting… / nothing when ok / the failure words with "as of HH:MM" once something was read', () => {
		expect(machineNote(info({ kind: 'connecting' }))).toBe('Connecting…');
		expect(machineNote(info({ kind: 'ok' }))).toBeNull();
		expect(machineNote(info({ kind: 'ok' }, false, 1_796_400_000_000))).toBeNull();
		expect(machineNote(info({ kind: 'cant_connect', reason: 'Connection timed out.' }))).toBe("Can't connect");
		const at = 1_796_400_000_000;
		expect(machineNote(info({ kind: 'cant_connect', reason: 'Connection timed out.' }, true, at))).toBe(`Can't connect · as of ${clock(at)}`);
		expect(machineNote(info({ kind: 'cant_read', reason: 'Claude Code was not found on raspi. Searched: /bin' }))).toBe("Can't read sessions");
		expect(machineNote(info({ kind: 'cant_read', reason: 'x' }, true, at))).toBe(`Can't read sessions · as of ${clock(at)}`);
		expect(machineNote(null)).toBeNull();
		expect(machineNote(undefined)).toBeNull();
		const thisMac: MachineGroup = { name: 'This Mac', places: [] };
		expect(machineNote(thisMac.remote)).toBeNull();
	});

	it('remoteReason: the one line under a failing heading; nothing otherwise', () => {
		expect(remoteReason(info({ kind: 'cant_connect', reason: 'Authentication failed. Add your key to ssh-agent.' }))).toBe('Authentication failed. Add your key to ssh-agent.');
		expect(remoteReason(info({ kind: 'cant_read', reason: 'Claude Code 2.1.100 on vps-tokyo has no `claude agents`. Update Claude Code on that host.' }))).toContain('has no `claude agents`');
		expect(remoteReason(info({ kind: 'connecting' }))).toBeNull();
		expect(remoteReason(info({ kind: 'ok' }))).toBeNull();
		expect(remoteReason(null)).toBeNull();
		expect(remoteReason(undefined)).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// AC-94-20 — シート(契約15 (s1))
// ---------------------------------------------------------------------------

describe('AC-94-20: the Machines sheet (pure functions)', () => {
	it('sheetEntries: the chosen hosts first in their order (even those not in the config), then the rest of the config in file order, each once', () => {
		const entries = sheetEntries(list(['github.com', 'mac-mini', 'raspi', 'build-server', 'vps-tokyo', 'nas'], ['mac-mini', 'build-server', 'nas', 'user@render:2222']));
		expect(entries).toEqual([
			entry('mac-mini', true, true),
			entry('build-server', true, true),
			entry('nas', true, true),
			entry('user@render:2222', true, false),
			entry('github.com', false, true),
			entry('raspi', false, true),
			entry('vps-tokyo', false, true),
		]);
		expect(sheetEntries(list([], []))).toEqual([]);
		expect(sheetEntries(list(['a', 'a', 'b'], ['b', 'b']))).toEqual([entry('b', true, true), entry('a', false, true)]);
	});

	it('filterEntries: case-insensitive substring; blank keeps everything', () => {
		const entries = [entry('mac-mini', true, true), entry('build-server', true, true), entry('GitHub.com', false, true)];
		expect(filterEntries(entries, '')).toEqual(entries);
		expect(filterEntries(entries, '   ')).toEqual(entries);
		expect(filterEntries(entries, 'MINI')).toEqual([entry('mac-mini', true, true)]);
		expect(filterEntries(entries, 'github')).toEqual([entry('GitHub.com', false, true)]);
		expect(filterEntries(entries, '-')).toEqual([entry('mac-mini', true, true), entry('build-server', true, true)]);
		expect(filterEntries(entries, 'nothing')).toEqual([]);
	});

	it('parseAddedHost: [user@]host[:port] after trimming; the same refusals as Rust', () => {
		expect(parseAddedHost('mac-mini')).toBe('mac-mini');
		expect(parseAddedHost('  user@host:2222  ')).toBe('user@host:2222');
		expect(parseAddedHost('host:22')).toBe('host:22');
		expect(parseAddedHost('user@host')).toBe('user@host');
		expect(parseAddedHost('10.0.0.5')).toBe('10.0.0.5');
		expect(parseAddedHost('h'.repeat(255))).toBe('h'.repeat(255));
		for (const bad of ['', '   ', 'a b', 'a*b', 'a?b', '!a', 'user@', '@host', 'host:', 'host:0', 'host:70000', 'host:22a', 'u@h@x', 'a:b:c', 'ssh://h', 'h/x', 'h\u0007', 'h'.repeat(256)]) {
			expect(parseAddedHost(bad), JSON.stringify(bad)).toBeNull();
		}
	});

	it('toggleHost: on appends once, off removes, the order of the others is kept', () => {
		const selected = ['mac-mini', 'nas'];
		expect(toggleHost(selected, 'github.com', true)).toEqual(['mac-mini', 'nas', 'github.com']);
		expect(toggleHost(selected, 'nas', true)).toEqual(['mac-mini', 'nas']);
		expect(toggleHost(selected, 'mac-mini', false)).toEqual(['nas']);
		expect(toggleHost(selected, 'absent', false)).toEqual(['mac-mini', 'nas']);
		expect(toggleHost([], 'a', true)).toEqual(['a']);
		expect(selected, 'the input is not changed').toEqual(['mac-mini', 'nas']);
	});
});

// ---------------------------------------------------------------------------
// AC-94-20 — 配線の走査(ページと部品)
// ---------------------------------------------------------------------------

describe('AC-94-20: the Agents window page wires the two new commands and the sheet', () => {
	it('routes/agents/+page.svelte invokes agents_ssh_hosts and agents_set_remote_hosts({ hosts }) and hands the sheet props to AgentsWindowView', () => {
		const page = code('../../routes/agents/+page.svelte');
		expect(page).toContain(`'agents_ssh_hosts'`);
		expect(page).toMatch(/invoke(?:<[^>]*>)?\(\s*'agents_set_remote_hosts'\s*,\s*\{\s*hosts\s*\}/);
		for (const prop of ['sshHosts', 'onLoadSshHosts', 'onSetRemoteHosts']) {
			expect(page, `the page passes ${prop} to AgentsWindowView`).toMatch(new RegExp(`${prop}[=}]`));
		}
		expect(page).not.toContain('agents_focus_session_remote');
	});

	it('AgentsWindowView.svelte has the Machines… button, the sheet with checkboxes, the filter, the add input and Done; no password field', () => {
		const view = code('../../components/agents/AgentsWindowView.svelte');
		// 要件98 ステージ2 で改めた(2026-12-10 由谷承認・docs/requirements/req-98.md 契約11): Machines のシートを MachinesSheet.svelte に切り出したので、シートの分は 2 つをつないだ字面に当てる。
		const sheetFile = code('../../components/agents/MachinesSheet.svelte');
		const sheet = `${view}\n${sheetFile}`;
		expect(view).toMatch(/<MachinesSheet\b/);
		expect(view).toContain('MACHINES_LABEL');
		for (const testid of ['agents-machines', 'agents-machine-ssh', 'agents-machine-note', 'agents-machine-reason']) {
			expect(view, `data-testid="${testid}"`).toContain(`data-testid="${testid}"`);
		}
		for (const testid of ['machines-sheet', 'machines-filter', 'machines-list', 'machines-add-input', 'machines-add', 'machines-done']) {
			expect(sheet, `data-testid="${testid}"`).toContain(`data-testid="${testid}"`);
		}
		expect(sheet).toContain('type="checkbox"');
		expect(sheet).toMatch(/data-testid="machine-check-\{/);
		expect(sheet).toMatch(/data-testid="machine-entry-\{/);
		expect(view).not.toMatch(/type="password"/);
		expect(sheetFile).not.toMatch(/type="password"/);
		for (const fn of ['sheetEntries', 'filterEntries', 'parseAddedHost', 'toggleHost']) {
			expect(sheet, `the sheet uses ${fn} from $lib/agents/snapshot (one place for the rules)`).toContain(fn);
		}
		for (const fn of ['machineNote', 'remoteReason', 'SSH_BADGE']) {
			expect(view, `the view uses ${fn} from $lib/agents/snapshot (one place for the rules)`).toContain(fn);
		}
		expect(view).toContain('data-stale');
		expect(view).toContain('data-remote');
		expect(view).toContain('onLoadSshHosts');
		expect(view).toContain('onSetRemoteHosts');
	});

	it('snapshot.ts: MachineGroup carries an optional remote (so the 段階1 literals still type-check) and SshHostList matches the Rust names', () => {
		const snapshot = code('./snapshot.ts');
		expect(snapshot).toMatch(/interface MachineGroup\s*\{[^}]*remote\?:\s*RemoteInfo\s*\|\s*null/);
		expect(snapshot).toMatch(/interface SshHostList\s*\{[^}]*config_hosts:\s*string\[\][^}]*selected:\s*string\[\][^}]*warnings:\s*string\[\]/);
		expect(snapshot).toMatch(/interface RemoteInfo\s*\{[^}]*phase:\s*RemotePhase[^}]*stale:\s*boolean[^}]*as_of_ms:\s*number\s*\|\s*null/);
		for (const kind of [`'connecting'`, `'ok'`, `'cant_connect'`, `'cant_read'`]) {
			expect(snapshot, `RemotePhase has kind ${kind}`).toContain(`kind: ${kind}`);
		}
	});
});

// ---------------------------------------------------------------------------
// AC-94-21 — 触らないもの(段階2 で足した語)
// ---------------------------------------------------------------------------

describe('AC-94-21: the stage-2 front-end code touches nothing it must not', () => {
	it('no ssh config path, no keys, no password prompt in the agents TS / Svelte (the page only asks Rust)', () => {
		// 要件94 段階2b・由谷 2026-12-09 承認(案B): ../../routes/agents/+page.svelte だけは localStorage を許す
		// (畳んだ root の記録を部品に渡すため)。除くのはそのファイルの 'localStorage' の needle だけで、
		// ほかの語とほかのファイルの localStorage は今までどおり禁じる。
		// そのページでも、localStorage が出てよいのは `typeof localStorage === 'undefined' ? null : localStorage` の形の 1 行だけ。
		const STORAGE_PAGE = '../../routes/agents/+page.svelte';
		// 要件98 ステージ2 で改めた(2026-12-10 由谷承認・docs/requirements/req-98.md 契約11): 走査に MachinesSheet.svelte を足す。
		for (const rel of ['./snapshot.ts', '../../components/agents/AgentsWindowView.svelte', '../../components/agents/MachinesSheet.svelte', STORAGE_PAGE]) {
			const src = code(rel);
			expect(src.length, `${rel} exists`).toBeGreaterThan(0);
			for (const needle of ['.ssh/', 'known_hosts', 'id_rsa', 'id_ed25519', 'password', 'passphrase', 'fetch(', 'WebSocket', 'localStorage', '.claude', 'oauth']) {
				if (rel === STORAGE_PAGE && needle === 'localStorage') continue;
				expect(src, `${rel} must not contain ${JSON.stringify(needle)}`).not.toContain(needle);
			}
		}
		const storageLines = code(STORAGE_PAGE)
			.split('\n')
			.filter((line) => line.includes('localStorage'));
		expect(storageLines.length, `${STORAGE_PAGE}: localStorage appears on one line only`).toBeLessThanOrEqual(1);
		for (const line of storageLines) {
			expect(line, `${STORAGE_PAGE}: the only localStorage use is the guarded read of the object`).toMatch(
				/^\s*(?:const|let)\s+\w+\s*=\s*typeof localStorage === 'undefined' \? null : localStorage;?\s*$/
			);
		}
	});
});
