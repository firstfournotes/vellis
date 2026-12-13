/**
 * 要件96 段階1 の受け入れテスト — 入れるときの確認・終了の関門の答え・起動し直しの控え(docs/requirements/req-96.md
 * 契約6 の 1・3・5 / AC-96-9。unit プロジェクト)
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-06・docs/requirements/req-96-interfaces.md)
 * ```ts
 * // src/lib/branches/install.ts
 * export const INSTALL_MESSAGE = 'Vellis will quit, replace /Applications/vellis.app with this build, and open again.';
 * export const INSTALL_BUTTON = 'Install'; export const INSTALL_CANCEL = 'Cancel';
 * export function installTitle(name): string                            // `Install ${name}?`
 * export async function askToInstall(name): Promise<boolean>            // message(INSTALL_MESSAGE, { title, kind: 'warning', buttons: { ok, cancel } }) === INSTALL_BUTTON
 * export async function confirmAndInstall(name, target, run, ask?): Promise<boolean>   // ask が true のときだけ run(target)
 * export const BRANCHES_INSTALL_PROGRESS_EVENT = 'branches_install_progress'; export const BRANCHES_INSTALL_GATE_EVENT = 'branches_install_gate';
 * export async function answerInstallGate({ dirtyUris, askUnsaved, save, storage }): Promise<GateAnswer>
 * // src/lib/branches/restore.ts
 * export function stageInstallRestore(storage, snapshot): boolean
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-06)
 * - 確認は plugin-dialog の `message`(`ask` は使わない=AC-769-1 の決めごと。terminal-close.ts と同じ作法)。答えが 'Install' のときだけ進む。
 *   閉じる・Escape・例外は Cancel と同じ
 * - 終了の関門の答え: 保存していない文書を 1 つずつ Save / Don't Save / Cancel で聞く(窓を閉じるときと同じ edit-guard の選択肢)。
 *   1 つでも Cancel なら proceed=false(控えは送らない)。proceed のときだけ sessionStorage の生の文字列を添える(Rust は中身を見ない)
 * - 控えは Rust が渡した文字列を parseWorkspaceSnapshot で読めるときだけ sessionStorage に入れる(壊れた控えで起動を壊さない)
 */
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const dialog = vi.fn(async (_message: string, _options?: Record<string, unknown>): Promise<unknown> => 'Cancel');
vi.mock('@tauri-apps/plugin-dialog', () => ({
	message: (...args: unknown[]) => dialog(...(args as [string, Record<string, unknown>?])),
	ask: vi.fn(async () => {
		throw new Error('ask() must not be used (AC-769-1)');
	}),
	open: vi.fn(async () => null),
	save: vi.fn(async () => null),
}));

import {
	BRANCHES_INSTALL_GATE_EVENT,
	BRANCHES_INSTALL_PROGRESS_EVENT,
	INSTALL_BUTTON,
	INSTALL_CANCEL,
	INSTALL_MESSAGE,
	answerInstallGate,
	askToInstall,
	confirmAndInstall,
	installTitle,
	type InstallTarget,
} from './install';
import { stageInstallRestore } from './restore';
import { WORKSPACE_STORAGE_KEY, parseWorkspaceSnapshot, serializeWorkspaceSnapshot } from '$lib/layout/workspace-persist';
import { RELOAD_STATE_STORAGE_KEY } from '$lib/reload-state';
import { emptyWorkspace, openDocument } from '$lib/layout/tabs';
import { CJK } from '$lib/cjk.testkit';

const NAME = 'dev-req-96-stage1 #3（2026-12-07 09:00 JST）';
const TARGET: InstallTarget = { kind: 'dev', tag: 'dev/req-96-stage1/3' };

function fakeStorage(initial: Record<string, string> = {}) {
	const data: Record<string, string> = { ...initial };
	return {
		data,
		getItem: (k: string) => (k in data ? data[k] : null),
		setItem: (k: string, v: string) => {
			data[k] = String(v);
		},
	};
}

beforeEach(() => {
	dialog.mockReset();
	dialog.mockResolvedValue('Cancel');
});

describe('AC-96-9: 入れる前の確認(契約6 の 1)', () => {
	test('文言とボタンは固定・英語', () => {
		expect(INSTALL_MESSAGE).toBe('Vellis will quit, replace /Applications/vellis.app with this build, and open again.');
		expect(INSTALL_BUTTON).toBe('Install');
		expect(INSTALL_CANCEL).toBe('Cancel');
		expect(installTitle(NAME)).toBe(`Install ${NAME}?`);
		expect(installTitle('Vellis v0.7.11')).toBe('Install Vellis v0.7.11?');
		expect(CJK.test(INSTALL_MESSAGE)).toBe(false);
		expect(BRANCHES_INSTALL_PROGRESS_EVENT).toBe('branches_install_progress');
		expect(BRANCHES_INSTALL_GATE_EVENT).toBe('branches_install_gate');
	});

	test('askToInstall は message(本文, { title: Install <名前>?, kind: warning, buttons: { ok: Install, cancel: Cancel } }) を 1 回呼ぶ', async () => {
		dialog.mockResolvedValue('Install');
		expect(await askToInstall(NAME)).toBe(true);
		expect(dialog).toHaveBeenCalledTimes(1);
		const [text, options] = dialog.mock.calls[0];
		expect(text).toBe(INSTALL_MESSAGE);
		expect(options).toEqual({ title: `Install ${NAME}?`, kind: 'warning', buttons: { ok: 'Install', cancel: 'Cancel' } });
	});

	test('Cancel・閉じる(undefined)・例外 → false(進まない)。Install の綴りだけが true', async () => {
		dialog.mockResolvedValue('Cancel');
		expect(await askToInstall(NAME)).toBe(false);
		dialog.mockResolvedValue(undefined);
		expect(await askToInstall(NAME)).toBe(false);
		dialog.mockResolvedValue(true);
		expect(await askToInstall(NAME)).toBe(false);
		dialog.mockRejectedValue(new Error('no dialog'));
		expect(await askToInstall(NAME)).toBe(false);
		dialog.mockResolvedValue('Install');
		expect(await askToInstall(NAME)).toBe(true);
	});

	test('confirmAndInstall: 確認が true のときだけ run(target) を呼ぶ。target はそのまま(kind と tag だけ)', async () => {
		const run = vi.fn(async (_t: InstallTarget) => 'attempt-1');
		expect(await confirmAndInstall(NAME, TARGET, run, async () => false)).toBe(false);
		expect(run).not.toHaveBeenCalled();
		expect(await confirmAndInstall(NAME, TARGET, run, async () => true)).toBe(true);
		expect(run).toHaveBeenCalledTimes(1);
		expect(run.mock.calls[0][0]).toEqual({ kind: 'dev', tag: 'dev/req-96-stage1/3' });
		expect(Object.keys(run.mock.calls[0][0]).sort()).toEqual(['kind', 'tag']);
		// 既定の ask はダイアログ
		dialog.mockResolvedValue('Install');
		expect(await confirmAndInstall('Vellis v0.7.11', { kind: 'release', tag: 'v0.7.11' }, run)).toBe(true);
		expect(dialog.mock.calls.at(-1)![1]).toMatchObject({ title: 'Install Vellis v0.7.11?' });
		expect(run).toHaveBeenCalledTimes(2);
	});

	test('install.ts は plugin-dialog の ask を import しない(AC-769-1)', () => {
		const src = readFileSync(resolve(__dirname, 'install.ts'), 'utf-8');
		expect(src).toMatch(/import\s*\{[^}]*\bmessage\b[^}]*\}\s*from\s*'@tauri-apps\/plugin-dialog'/);
		expect(src).not.toMatch(/import\s*\{[^}]*\bask\b[^}]*\}\s*from\s*'@tauri-apps\/plugin-dialog'/);
		expect(src).not.toMatch(/\bconfirm\s*\(/);
	});
});

describe('AC-96-9: 終了の関門の答え(契約6 の 3・5)', () => {
	const WS = serializeWorkspaceSnapshot(openDocument(emptyWorkspace(), 'file:///r/a.md', 'new-tab', { isDirty: () => false }).workspace, {});

	test('保存していない文書が無ければ聞かずに proceed。sessionStorage の生の文字列を添える', async () => {
		const askUnsaved = vi.fn(async () => 'cancel' as const);
		const save = vi.fn(async () => {});
		const storage = fakeStorage({ [WORKSPACE_STORAGE_KEY]: WS, [RELOAD_STATE_STORAGE_KEY]: '{"scroll":1}' });
		const answer = await answerInstallGate({ dirtyUris: [], askUnsaved, save, storage });
		expect(answer).toEqual({ proceed: true, workspace: WS, reloadState: '{"scroll":1}' });
		expect(askUnsaved).not.toHaveBeenCalled();
		expect(save).not.toHaveBeenCalled();
		// 控えが無い窓は null
		expect(await answerInstallGate({ dirtyUris: [], askUnsaved, save, storage: fakeStorage() })).toEqual({ proceed: true, workspace: null, reloadState: null });
	});

	test('Save → save(uri) して次へ。Don\'t Save → 保存せず次へ。全部答えたら proceed', async () => {
		const askUnsaved = vi.fn(async (uri: string) => (uri.endsWith('a.md') ? ('save' as const) : ('discard' as const)));
		const save = vi.fn(async () => {});
		const storage = fakeStorage({ [WORKSPACE_STORAGE_KEY]: WS });
		const answer = await answerInstallGate({ dirtyUris: ['file:///r/a.md', 'file:///r/b.md'], askUnsaved, save, storage });
		expect(answer.proceed).toBe(true);
		expect(answer.workspace).toBe(WS);
		expect(askUnsaved.mock.calls.map((c) => c[0])).toEqual(['file:///r/a.md', 'file:///r/b.md']);
		expect(save).toHaveBeenCalledTimes(1);
		expect(save).toHaveBeenCalledWith('file:///r/a.md');
	});

	test('Cancel → そこで止めて proceed=false。残りは聞かない・控えは送らない', async () => {
		const askUnsaved = vi.fn(async (uri: string) => (uri.endsWith('b.md') ? ('cancel' as const) : ('save' as const)));
		const save = vi.fn(async () => {});
		const storage = fakeStorage({ [WORKSPACE_STORAGE_KEY]: WS });
		const answer = await answerInstallGate({ dirtyUris: ['file:///r/a.md', 'file:///r/b.md', 'file:///r/c.md'], askUnsaved, save, storage });
		expect(answer).toEqual({ proceed: false, workspace: null, reloadState: null });
		expect(askUnsaved).toHaveBeenCalledTimes(2);
		expect(save).toHaveBeenCalledTimes(1);
	});

	test('save が失敗したら Cancel と同じ(proceed=false)', async () => {
		const askUnsaved = vi.fn(async () => 'save' as const);
		const save = vi.fn(async () => {
			throw new Error('disk full');
		});
		const answer = await answerInstallGate({ dirtyUris: ['file:///r/a.md'], askUnsaved, save, storage: fakeStorage() });
		expect(answer.proceed).toBe(false);
	});
});

describe('AC-96-9: 起動し直しの控えを sessionStorage に入れる(契約6 の 5)', () => {
	const ws = openDocument(emptyWorkspace(), 'file:///r/a.md', 'new-tab', { isDirty: () => false }).workspace;
	const WS = serializeWorkspaceSnapshot(ws, {});

	test('読める控え → WORKSPACE_STORAGE_KEY(と reloadState があれば RELOAD_STATE_STORAGE_KEY)に書いて true', () => {
		const storage = fakeStorage();
		expect(stageInstallRestore(storage, { label: 'main', workspace: WS, reloadState: '{"x":1}', position: [0, 0], size: [800, 600] })).toBe(true);
		expect(storage.data[WORKSPACE_STORAGE_KEY]).toBe(WS);
		expect(storage.data[RELOAD_STATE_STORAGE_KEY]).toBe('{"x":1}');
		expect(parseWorkspaceSnapshot(storage.data[WORKSPACE_STORAGE_KEY])).not.toBeNull();
		const only = fakeStorage();
		expect(stageInstallRestore(only, { label: 'main', workspace: WS, reloadState: null, position: null, size: null })).toBe(true);
		expect(Object.keys(only.data)).toEqual([WORKSPACE_STORAGE_KEY]);
	});

	test('無い・null・壊れた workspace → 何も書かずに false(今までの起動の流れ)', () => {
		for (const bad of [null, undefined, {}, { workspace: null }, { workspace: '{not json' }, { workspace: '{"version":99}' }, { workspace: 42 }, 'string']) {
			const storage = fakeStorage();
			expect(stageInstallRestore(storage, bad), JSON.stringify(bad)).toBe(false);
			expect(Object.keys(storage.data)).toEqual([]);
		}
	});

	test('書けない storage でも例外にしない(false)', () => {
		const throwing = {
			setItem: () => {
				throw new Error('blocked');
			},
		};
		expect(stageInstallRestore(throwing, { label: 'main', workspace: WS, reloadState: null, position: null, size: null })).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// 照合 1 回目 P3-8(契約6 の 5)— root の無い窓(窓を選ぶ画面)は古い控えを添えない
// test-writer 2026-12-06・判断 26: answerInstallGate に `rootless?: boolean`(既定 false)を足す。true なら proceed でも
// workspace / reloadState は null(sessionStorage に残る前の root の控えを Rust に渡さない)。保存していない文書の確認は変わらない
// ---------------------------------------------------------------------------

describe('AC-96-9: root の無い窓の答え(契約6 の 5・照合 P3-8)', () => {
	const WS = serializeWorkspaceSnapshot(openDocument(emptyWorkspace(), 'file:///r/a.md', 'new-tab', { isDirty: () => false }).workspace, {});

	test('rootless: true → proceed=true でも workspace / reloadState は null(sessionStorage に古い控えがあっても)', async () => {
		const askUnsaved = vi.fn(async () => 'cancel' as const);
		const save = vi.fn(async () => {});
		const storage = fakeStorage({ [WORKSPACE_STORAGE_KEY]: WS, [RELOAD_STATE_STORAGE_KEY]: '{"scroll":1}' });
		const answer = await answerInstallGate({ dirtyUris: [], askUnsaved, save, storage, rootless: true });
		expect(answer).toEqual({ proceed: true, workspace: null, reloadState: null });
		expect(askUnsaved).not.toHaveBeenCalled();
	});

	test('rootless を省く・false → 今までどおり控えを添える', async () => {
		const askUnsaved = vi.fn(async () => 'cancel' as const);
		const save = vi.fn(async () => {});
		const storage = fakeStorage({ [WORKSPACE_STORAGE_KEY]: WS, [RELOAD_STATE_STORAGE_KEY]: '{"scroll":1}' });
		expect(await answerInstallGate({ dirtyUris: [], askUnsaved, save, storage, rootless: false })).toEqual({ proceed: true, workspace: WS, reloadState: '{"scroll":1}' });
		expect(await answerInstallGate({ dirtyUris: [], askUnsaved, save, storage })).toEqual({ proceed: true, workspace: WS, reloadState: '{"scroll":1}' });
	});

	test('rootless でも保存していない文書は聞く。Cancel なら proceed=false', async () => {
		const askUnsaved = vi.fn(async () => 'cancel' as const);
		const save = vi.fn(async () => {});
		const answer = await answerInstallGate({ dirtyUris: ['file:///r/a.md'], askUnsaved, save, storage: fakeStorage({ [WORKSPACE_STORAGE_KEY]: WS }), rootless: true });
		expect(answer).toEqual({ proceed: false, workspace: null, reloadState: null });
		expect(askUnsaved).toHaveBeenCalledTimes(1);
	});
});

// ---------------------------------------------------------------------------
// 照合 2 回目 P2(契約6 の 5)— rootless は戻れない Dashboard(起動時の窓を選ぶ画面)の窓だけ
// test-writer 2026-12-06・判断 28: 判定を純関数 `isRootlessForInstall({ open, returnable })` に出す(= open && !returnable)。
// 戻れる Dashboard(Go ▸ Dashboard・`returnable: true`)の窓は root とタブの集合を持つので控えを添える(rootless=false)
// ---------------------------------------------------------------------------
import { isRootlessForInstall } from './install';

describe('AC-96-9: rootless の判定(契約6 の 5・照合 2 回目 P2)', () => {
	test('起動時の窓を選ぶ画面(open・戻れない)だけ true', () => {
		expect(isRootlessForInstall({ open: true, returnable: false })).toBe(true);
	});

	test('戻れる Dashboard(Go ▸ Dashboard で開いた)は false=控えを添える', () => {
		expect(isRootlessForInstall({ open: true, returnable: true })).toBe(false);
	});

	test('Dashboard を出していない窓は false(returnable の値にかかわらず)', () => {
		expect(isRootlessForInstall({ open: false, returnable: false })).toBe(false);
		expect(isRootlessForInstall({ open: false, returnable: true })).toBe(false);
	});

	test('戻れる Dashboard の窓の答えは今までどおり控えを添える(純関数 → answerInstallGate のつなぎ)', async () => {
		const WS = serializeWorkspaceSnapshot(openDocument(emptyWorkspace(), 'file:///r/a.md', 'new-tab', { isDirty: () => false }).workspace, {});
		const storage = fakeStorage({ [WORKSPACE_STORAGE_KEY]: WS, [RELOAD_STATE_STORAGE_KEY]: '{"scroll":1}' });
		const askUnsaved = vi.fn(async () => 'cancel' as const);
		const save = vi.fn(async () => {});
		const returnable = await answerInstallGate({ dirtyUris: [], askUnsaved, save, storage, rootless: isRootlessForInstall({ open: true, returnable: true }) });
		expect(returnable).toEqual({ proceed: true, workspace: WS, reloadState: '{"scroll":1}' });
		const picker = await answerInstallGate({ dirtyUris: [], askUnsaved, save, storage, rootless: isRootlessForInstall({ open: true, returnable: false }) });
		expect(picker).toEqual({ proceed: true, workspace: null, reloadState: null });
	});
});
