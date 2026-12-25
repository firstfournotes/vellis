/**
 * 要件121 AC-121-9 のゲート用の口 — 口が無効なとき(開発版・公開版の get_build_info の形)は window に口が無い。
 * 部品 `Explorer.svelte` の配線(component プロジェクト・JSDOM)。有効なときと契約は Explorer.gate-drop-hook.wiring.test.ts。
 * 要件120 の TerminalView.gate-drop-hook-off.wiring.test.ts と同じ形。
 *
 * 開発版(dev-release.yml)は channel=preview・dev-features なしで組み、get_build_info の flags に `devtools_menu` のキーが無い
 * (CI の漏れの検査と src-tauri/tests/acceptance_issue810.rs の 1・6 が固定)。公開版(release.yml)も同じ。
 * この payload では口が無いこと、旗が読み込まれる前(featureFlags が ready でない間)も無いことを、ここで固定する。
 *
 * ## 赤の源
 * 無いことの確かめなので、口が無い今も緑(見張り)。口を付けたあと、旗に関わらず出す作りにすると赤になる。
 * 先頭のケースは、口の名前(GATE_EXPLORER_DROP_HOOK)が explorer-drop.ts に無い今は赤。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('$lib/edit-guard', () => ({ confirmDiscardEdits: vi.fn(async () => true) }));
vi.mock('@tauri-apps/plugin-opener', () => ({
	openUrl: vi.fn(async () => undefined),
	openPath: vi.fn(async () => undefined),
	revealItemInDir: vi.fn(async () => undefined)
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ ask: vi.fn(async () => true), confirm: vi.fn(async () => true), message: vi.fn(async () => undefined), open: vi.fn(async () => null) }));

import { invoke } from '$lib/ipc';
import Explorer from './Explorer.svelte';
import { featureFlags } from '$lib/flags.svelte';
import { windowState, type Entry } from '../stores/window-state.svelte';

const invokeMock = vi.mocked(invoke);

/** A development build's get_build_info (dev-release.yml: channel preview, no dev-features → no dev flags in the payload). */
const PREVIEW_BUILD_INFO = { version: '0.0.0', buildNumber: '3', buildTime: '2026-12-20 12:00 JST', buildName: 'dev-req-121 #1（2026-12-20 12:00 JST）', channel: 'preview', flags: {} };

const HOOK = '__vellisGateExplorerDrop';
const ROOT = 'ssh://alice@devbox:2222/home/alice/proj';
const ENTRIES: Entry[] = [
	{ uri: `${ROOT}/sub`, name: 'sub', kind: 'dir' },
	{ uri: `${ROOT}/README.md`, name: 'README.md', kind: 'file' }
];

function calls(cmd: string): unknown[] {
	return invokeMock.mock.calls.filter(([c]) => c === cmd);
}

async function mountExplorer() {
	invokeMock.mockImplementation((async (cmd: string) => (cmd === 'get_build_info' ? PREVIEW_BUILD_INFO : cmd === 'list_dir' ? [] : null)) as never);
	windowState.applyRoot(ROOT, ENTRIES, false);
	const result = render(Explorer, { props: { root: ROOT, entries: ENTRIES, selectedUri: undefined, onDuplicateWindow: vi.fn(), onOpenInNewWindow: vi.fn() } });
	await new Promise((r) => setTimeout(r, 50));
	return result;
}

afterEach(() => {
	cleanup();
	invokeMock.mockClear();
});

// The order matters: the flags are read once per process (featureFlags is the page's one store).
describe('AC-121-9 の口は、旗 devtools_menu が真でなければ無い', () => {
	it('口の名前は GATE_EXPLORER_DROP_HOOK(この file が見る名前と同じ)', async () => {
		// 動的に読む(explorer-drop.ts が無い間も、ほかのケースは見張りとして動く)
		const dropApi = (await import('$lib/explorer-drop')) as unknown as Record<string, unknown>;
		expect(dropApi.GATE_EXPLORER_DROP_HOOK).toBe(HOOK);
	});

	it('旗が読み込まれる前(featureFlags が ready でない): ssh の root の Explorer でも window に口が無い', async () => {
		expect(featureFlags.ready).toBe(false);
		await mountExplorer();
		expect(HOOK in window).toBe(false);
		expect(calls('get_build_info'), 'Explorer does not load the flags itself').toHaveLength(0);
	});

	it('開発版・公開版の payload(flags に devtools_menu が無い)を読んだあと: 口が無い', async () => {
		invokeMock.mockImplementation((async (cmd: string) => (cmd === 'get_build_info' ? PREVIEW_BUILD_INFO : null)) as never);
		await featureFlags.init();
		expect(featureFlags.ready).toBe(true);
		expect(featureFlags.isEnabled('devtools_menu')).toBe(false);
		await mountExplorer();
		expect(HOOK in window).toBe(false);
	});
});
