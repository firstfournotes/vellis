/**
 * 要件121 AC-121-9 の実機の通しのための口(ゲート用の口)— 部品 `Explorer.svelte` の配線(component プロジェクト・JSDOM)。
 * 口が有効なとき(この file)。無効なとき口が無いことは Explorer.gate-drop-hook-off.wiring.test.ts。要件120 の
 * TerminalView.gate-drop-hook*.wiring.test.ts と同じ形。
 *
 * webdriver が組み立てる drop は本物の OS のドラッグではなく(isTrusted が偽・items の entry を作れない)、本物のドラッグには
 * Accessibility が要って背景のセッションでは回せない(req-120.md の判断の記録 2026-12-20)。そこで、既存の旗 `devtools_menu` が
 * 真のビルドだけで、drop の後段(落としたものの木と行き先の行から、確かめ → 同じ名前のダイアログ → 送る → 進み → 読み直し)を
 * 呼べる口を window に出す。新しい旗・設定・環境変数は足さない。口は後段を呼ぶだけで、確かめ(行き先・上限・Rust の側)を飛ばさない。
 *
 * ## 実装への契約(test-writer 2026-12-20 周回1。implementer はこれに従う)
 * ```ts
 * // src/lib/explorer-drop.ts
 * export const GATE_EXPLORER_DROP_HOOK = '__vellisGateExplorerDrop';
 * // window[GATE_EXPLORER_DROP_HOOK]: (destRowUri: string | null, tree: DroppedTree) => Promise<void> | void
 * //   destRowUri = 落とした行の URI(null = 空き場所)。行の種類(フォルダ・ファイル)は一覧(windowState)から引き、
 * //   resolveDropTarget で行き先を決めて(null なら何もしない)、drop と同じ後段 uploadDroppedToRemote を呼ぶ
 * ```
 * - Explorer.svelte が、`featureFlags.isEnabled('devtools_menu')`(`$lib/flags.svelte`。terminal-remote-drop.ts の GATE_DROP_FLAG を
 *   使ってよい)が真の間だけ window に置き($effect)、偽になったら・部品が消えたら、自分の置いたものなら消す(delete)
 * - Explorer は featureFlags.init() を呼ばない(旗はページが読み込む。IPC を増やさない)
 *
 * ## 赤の源
 * 口が無いので、口を呼ぶケースは赤(未実装)。
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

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
import { contextMenu } from '../stores/context-menu.svelte';

const invokeMock = vi.mocked(invoke);

/** A local development build's get_build_info (dev-features compiled, channel dev): both dev flags on. */
const DEV_BUILD_INFO = { version: '0.0.0', buildNumber: '1', buildTime: '2026-12-20 12:00 JST', buildName: '', channel: 'dev', flags: { ai_marks: true, devtools_menu: true } };

const HOOK = '__vellisGateExplorerDrop';
const ROOT = 'ssh://alice@devbox:2222/home/alice/proj';
const LOCAL_ROOT = 'file:///Users/alice/proj';
const sub = (root: string) => `${root}/sub`;
const readme = (root: string) => `${root}/README.md`;
const entriesOf = (root: string): Entry[] => [
	{ uri: sub(root), name: 'sub', kind: 'dir' },
	{ uri: readme(root), name: 'README.md', kind: 'file' }
];

type Node = { kind: 'file'; name: string; size: number; file: Blob } | { kind: 'dir'; name: string; children: Node[] };
type Tree = { nodes: Node[]; skipped: number };
type Hook = (destRowUri: string | null, tree: Tree) => Promise<void> | void;
const w = window as unknown as Record<string, unknown>;
const hook = (): Hook | undefined => w[HOOK] as Hook | undefined;

const fileNode = (name: string, content: string): Node => {
	const file = new File([content], name);
	return { kind: 'file', name, size: file.size, file };
};
const fakeSizeNode = (name: string, size: number): Node => ({ kind: 'file', name, size, file: new Blob([]) });

let conflicts: unknown[] = [];
let listing: Record<string, Entry[]> = {};

function calls(cmd: string): Array<Record<string, unknown>> {
	return invokeMock.mock.calls.filter(([c]) => c === cmd).map(([, a]) => (a ?? {}) as Record<string, unknown>);
}
const uploadCalls = () => invokeMock.mock.calls.filter(([c]) => String(c).startsWith('explorer_upload_'));
const bar = () => document.querySelector('aside.explorer [data-testid="explorer-upload-bar"]') as HTMLElement | null;
function barText(): string {
	const el = bar();
	if (!el) return '';
	const copy = el.cloneNode(true) as HTMLElement;
	copy.querySelectorAll('button').forEach((b) => b.remove());
	return (copy.textContent ?? '').replace(/\s+/g, ' ').trim();
}
const settle = (ms = 50) => new Promise((r) => setTimeout(r, ms));

function mountExplorer(root: string) {
	invokeMock.mockImplementation((async (cmd: string, args?: Record<string, unknown>) => {
		if (cmd === 'get_build_info') return DEV_BUILD_INFO;
		if (cmd === 'list_dir') return listing[String(args?.uri)] ?? [];
		if (cmd === 'explorer_upload_conflicts') return conflicts;
		if (cmd === 'explorer_upload_begin') return 41;
		if (cmd === 'explorer_upload_make_dir') return args?.relPath;
		if (cmd === 'explorer_upload_file_start') {
			lastStarted = String(args?.relPath);
			return null;
		}
		if (cmd === 'explorer_upload_file_end') return lastStarted;
		return null;
	}) as never);
	windowState.applyRoot(root, entriesOf(root), false);
	return render(Explorer, { props: { root, entries: entriesOf(root), selectedUri: undefined, onDuplicateWindow: vi.fn(), onOpenInNewWindow: vi.fn() } });
}
let lastStarted = '';

beforeAll(async () => {
	invokeMock.mockImplementation((async (cmd: string) => (cmd === 'get_build_info' ? DEV_BUILD_INFO : null)) as never);
	await featureFlags.init();
});

beforeEach(() => {
	conflicts = [];
	listing = {};
	lastStarted = '';
	(Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () => {};
	vi.spyOn(window, 'alert').mockImplementation(() => {});
	vi.spyOn(window, 'confirm').mockImplementation(() => false);
});

afterEach(() => {
	contextMenu.close();
	cleanup();
	vi.restoreAllMocks();
	invokeMock.mockClear();
});

describe('ゲート用の口の名前と条件', () => {
	it('前提: 旗 devtools_menu が真のビルド', () => {
		expect(featureFlags.isEnabled('devtools_menu')).toBe(true);
	});
});

describe('AC-121-9 の口(旗 devtools_menu が真のビルド): drop の後段を呼ぶ', () => {
	it('ssh の root: 口にフォルダの行と木を渡すと、drop と同じに conflicts → begin → 送り → finish → 読み直し → 知らせ', async () => {
		mountExplorer(ROOT);
		await vi.waitFor(() => expect(typeof hook(), 'the hook is on window').toBe('function'));
		listing[sub(ROOT)] = [{ uri: `${sub(ROOT)}/a.txt`, name: 'a.txt', kind: 'file' }];
		await hook()!(sub(ROOT), { nodes: [fileNode('a.txt', 'alpha'), { kind: 'dir', name: 'docs', children: [fileNode('b.md', 'beta')] }], skipped: 1 });
		await vi.waitFor(() => expect(calls('explorer_upload_finish')).toHaveLength(1));
		expect(calls('explorer_upload_conflicts')[0]).toEqual({
			root: ROOT,
			destDir: sub(ROOT),
			items: [
				{ relPath: 'a.txt', kind: 'file', size: 5 },
				{ relPath: 'docs', kind: 'dir' },
				{ relPath: 'docs/b.md', kind: 'file', size: 4 }
			]
		});
		expect(calls('explorer_upload_begin')[0]).toMatchObject({ root: ROOT, destDir: sub(ROOT), totalBytes: 9 });
		expect(calls('explorer_upload_file_start').map((a) => a.relPath)).toEqual(['a.txt', 'docs/b.md']);
		await vi.waitFor(() => expect(barText()).toBe('Uploaded 3 items to sub · 1 skipped'));
		await vi.waitFor(() => expect(windowState.selectedUri).toBe(`${sub(ROOT)}/a.txt`));
	});

	it('行き先の決め方は drop と同じ: null(空き場所)→ root・ファイルの行 → その親', async () => {
		mountExplorer(ROOT);
		await vi.waitFor(() => expect(typeof hook()).toBe('function'));
		await hook()!(null, { nodes: [fileNode('a.txt', 'alpha')], skipped: 0 });
		await vi.waitFor(() => expect(calls('explorer_upload_finish')).toHaveLength(1));
		await hook()!(readme(ROOT), { nodes: [fileNode('b.txt', 'beta')], skipped: 0 });
		await vi.waitFor(() => expect(calls('explorer_upload_finish')).toHaveLength(2));
		expect(calls('explorer_upload_conflicts').map((a) => a.destDir)).toEqual([ROOT, ROOT]);
	});

	it('確かめは飛ばさない: 同じ名前があればダイアログを出す(答えるまで送らない)', async () => {
		mountExplorer(ROOT);
		await vi.waitFor(() => expect(typeof hook()).toBe('function'));
		conflicts = [{ relPath: 'a.txt', existing: 'file' }];
		void hook()!(sub(ROOT), { nodes: [fileNode('a.txt', 'alpha')], skipped: 0 });
		await vi.waitFor(() => expect(screen.queryAllByRole('dialog')).toHaveLength(1));
		expect(calls('explorer_upload_begin')).toHaveLength(0);
	});

	it('確かめは飛ばさない: 合計 1GB 超えは何も送らず Items over 1 GB in total cannot be sent.', async () => {
		mountExplorer(ROOT);
		await vi.waitFor(() => expect(typeof hook()).toBe('function'));
		await hook()!(sub(ROOT), { nodes: [fakeSizeNode('huge.bin', 1024 ** 3 + 1)], skipped: 0 });
		await vi.waitFor(() => expect(barText()).toBe('Items over 1 GB in total cannot be sent.'));
		expect(uploadCalls()).toEqual([]);
	});

	it('確かめは飛ばさない: root の外を指す行では何もしない', async () => {
		mountExplorer(ROOT);
		await vi.waitFor(() => expect(typeof hook()).toBe('function'));
		await hook()!('ssh://alice@devbox:2222/etc', { nodes: [fileNode('a.txt', 'alpha')], skipped: 0 });
		await hook()!(`${ROOT}/../other`, { nodes: [fileNode('a.txt', 'alpha')], skipped: 0 });
		await settle();
		expect(uploadCalls()).toEqual([]);
	});

	it('手元の root の窓では、口を呼んでも何もしない(送りのコマンドを呼ばない)', async () => {
		mountExplorer(LOCAL_ROOT);
		await settle();
		const h = hook();
		if (typeof h === 'function') {
			await h(null, { nodes: [fileNode('a.txt', 'alpha')], skipped: 0 });
			await h(sub(LOCAL_ROOT), { nodes: [fileNode('a.txt', 'alpha')], skipped: 0 });
		}
		await settle();
		expect(uploadCalls()).toEqual([]);
	});

	it('部品が消えたら口も無い', async () => {
		const { unmount } = mountExplorer(ROOT);
		await vi.waitFor(() => expect(typeof hook()).toBe('function'));
		unmount();
		await settle();
		expect(HOOK in window).toBe(false);
	});
});

describe('口の作り(ソース): 後段を呼ぶだけ。条件は既存の旗だけ', () => {
	const raw = readFileSync(resolve(__dirname, 'Explorer.svelte'), 'utf-8');
	const script = raw.slice(0, raw.indexOf('</script>'));
	const code = script.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

	it('口は Explorer.svelte が置いて消す(GATE_EXPLORER_DROP_HOOK を 2 か所以上)・後段 uploadDroppedToRemote を呼ぶ', () => {
		expect(code.match(/GATE_EXPLORER_DROP_HOOK/g)?.length ?? 0, 'the hook is put on window and taken off by name').toBeGreaterThanOrEqual(2);
		expect(code).toMatch(/uploadDroppedToRemote\(/);
	});

	it('条件は既存の旗(featureFlags.isEnabled)だけ。新しい環境変数・設定を見ない・旗を読み込まない(IPC を増やさない)', () => {
		expect(code).toMatch(/featureFlags\.isEnabled\(\s*(GATE_DROP_FLAG|'devtools_menu'|"devtools_menu")\s*\)/);
		expect(code).not.toMatch(/featureFlags\.init\(/);
		expect(code).not.toMatch(/getBuildInfo\(|['"]get_build_info['"]/);
		expect(code).not.toMatch(/import\.meta\.env|process\.env|localStorage|sessionStorage|VITE_/);
	});
});
