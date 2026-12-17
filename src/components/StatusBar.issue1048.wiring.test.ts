/**
 * Issue #1048 の受け入れテスト — AC4・AC6・AC7 のステータスバー(component プロジェクト・`StatusBar.svelte` を JSDOM に単体マウントする)
 *
 * 正本= GitHub Issue #1048 と、loop-item が推奨の案で決めた受け入れ基準(全文= src-tauri/tests/acceptance_issue1048.rs の頭)。
 * - AC4 ステータスバーは root のパスを sanitize した文字を出し、ツールチップも sanitize した文字にする。windowState.root(開く・照合に
 *   使う生の値)は変えない
 * - AC6 照合と開くパスは生のまま(ここでは windowState.root が生のままであること)
 * - AC7 普通の名前では、ステータスバーが今までと同じ
 *
 * ## implementer への契約(test-writer 決定 2026-12-14)
 * - `StatusBar.svelte` の `.status-root` の文字= 今の rootDisplay(`file://` と末尾の `/` を取った root)を、`src/lib/untrusted-text.ts`
 *   の `sanitizeUntrustedText` に通したもの
 * - `.status-root` の `title`(ツールチップ)= `sanitizeUntrustedText(windowState.root)`(今と同じく `file://` 付きの root の全体)
 * - `windowState.root` に書かない(表示のための値は部品の中の $derived で作る)
 * - `sanitizeUntrustedText` は `$lib/untrusted-text`(または `../lib/untrusted-text`)から import する
 *
 * ## スタブの設計
 * - StatusBar.wiring.test.ts と同じ(`$lib/buildInfo` の `getBuildInfo`・`$lib/ipc` をモック)
 *
 * ## 赤の源(実装の前)
 * `.status-root` の文字と title が生の root のまま(見えない文字・向きを変える文字・制御文字が残る)なので値で赤。import の検査も赤。
 * 普通の root の表示(AC7)と windowState.root が生のまま(AC6)は実装の前から緑(変えない振る舞いの守り)。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('$lib/buildInfo', () => ({
	getBuildInfo: vi.fn(async () => ({
		version: '0.0.0',
		buildNumber: '1',
		buildTime: '2026-11-30T00:00:00Z',
		channel: 'dev',
		flags: {},
	})),
}));

import StatusBar from './StatusBar.svelte';
import { windowState } from '../stores/window-state.svelte';

const STATUS_BAR_PATH = resolve(__dirname, 'StatusBar.svelte');

const rootEl = () => document.querySelector('footer.status-bar .status-root') as HTMLElement;

/** 制御文字(Cc)・向きを変える文字・見えない文字(Rust の sanitize_untrusted_text が必ず落とす文字)。 */
const NEVER_SHOWN = /[\u0000-\u001f\u007f-\u009f\u00AD\u061C\u200B\u200E\u200F\u2028-\u202E\u2060\u2066-\u2069\uFEFF]/;

async function mountWithRoot(root: string) {
	windowState.applyRoot(root, [], false);
	render(StatusBar);
	await waitFor(() => expect(rootEl()).toBeTruthy());
	return rootEl();
}

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

describe('AC4: ステータスバーの root の文字とツールチップは sanitize した文字', () => {
	it('見えない文字・向きを変える文字を含む root: 文字は sanitize したパス・ツールチップは sanitize した root', async () => {
		const raw = 'file:///Users/x/my\u200Brepo/ev\u202Eil/';
		const el = await mountWithRoot(raw);
		expect(el.textContent).toBe('/Users/x/myrepo/evil');
		expect(el.getAttribute('title')).toBe('file:///Users/x/myrepo/evil/');
	});

	it('制御文字・C1・DEL・BOM・ソフトハイフン・isolate を含む root でも出ない', async () => {
		const raw = 'file:///Users/x/a\u0007b\u001b[0m/\uFEFFsoft\u00ADhy\u2060phen/\u2066c\u2069\u007F\u0085';
		const el = await mountWithRoot(raw);
		expect(el.textContent).toBe('/Users/x/ab[0m/softhyphen/c');
		expect(el.textContent).not.toMatch(NEVER_SHOWN);
		expect(el.getAttribute('title') ?? '').not.toMatch(NEVER_SHOWN);
		expect(el.getAttribute('title')).toBe('file:///Users/x/ab[0m/softhyphen/c');
	});

	it('joiner は sanitize の規則どおり(CJK の間は落ち、絵文字の ZWJ は残る)', async () => {
		const el = await mountWithRoot('file:///Users/x/漢\u200D字/\u{1F468}\u200D\u{1F469}');
		expect(el.textContent).toBe('/Users/x/漢字/\u{1F468}\u200D\u{1F469}');
	});

	it('ssh の root も同じ(文字は root のまま sanitize・ツールチップも)', async () => {
		const raw = 'ssh://mini/home/a/my\u200Brepo';
		const el = await mountWithRoot(raw);
		expect(el.textContent).toBe('ssh://mini/home/a/myrepo');
		expect(el.getAttribute('title')).toBe('ssh://mini/home/a/myrepo');
	});

	it('StatusBar.svelte は sanitizeUntrustedText(src/lib/untrusted-text.ts の双子)を使う', () => {
		const src = readFileSync(STATUS_BAR_PATH, 'utf-8');
		expect(src).toMatch(
			/import\s*\{[^}]*\bsanitizeUntrustedText\b[^}]*\}\s*from\s*['"](\$lib\/untrusted-text|\.\.\/lib\/untrusted-text)['"]/
		);
	});
});

describe('AC6: windowState.root(開く・照合に使う値)は生のまま', () => {
	it('描いたあとも windowState.root は生の root', async () => {
		const raw = 'file:///Users/x/my\u200Brepo/ev\u202Eil';
		await mountWithRoot(raw);
		expect(windowState.root).toBe(raw);
	});
});

describe('AC7: 普通の root の表示は今までと同じ', () => {
	it('file:// の root: 文字は file:// と末尾の / を取ったもの・ツールチップは root', async () => {
		const el = await mountWithRoot('file:///Users/x/notes/');
		expect(el.textContent).toBe('/Users/x/notes');
		expect(el.getAttribute('title')).toBe('file:///Users/x/notes/');
	});

	it('日本語・空白・ドットの名前はそのまま', async () => {
		const el = await mountWithRoot('file:///Users/x/ノート/my notes.v2');
		expect(el.textContent).toBe('/Users/x/ノート/my notes.v2');
		expect(el.getAttribute('title')).toBe('file:///Users/x/ノート/my notes.v2');
	});
});
