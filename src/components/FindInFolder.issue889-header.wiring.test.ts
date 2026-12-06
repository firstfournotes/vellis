/**
 * 要件92 #889 (ao)(docs/requirements/req-92.md「#889・#890 の作りの確定(2026-12-06 由谷)」)— Find in Folder の部品の側
 * (component プロジェクト・`FindInFolder.svelte` を JSDOM にマウントする)
 *
 * 「Find in Folder の中の見出し行(`Find in Folder` の文字・Close)を外し、Close をパネルの見出し SEARCH の右端へ移す。押したときの
 * 動き(検索をやめて Explorer に戻る=SEARCH パネルを隠す)・data-testid=`find-in-folder-close` は変えない」。ページ側(見出しの
 * Close)は `src/lib/layout/panel-actions.page-wiring.acceptance.test.ts`。ここは部品の側:
 * - `.find-in-folder` の最初の要素の子は `.find-in-folder-query`(見出し行が無い)
 * - 部品の中に `.find-in-folder-header` / `.find-in-folder-title` / `data-testid="find-in-folder-close"` / 文言 `Close` のボタンが無い
 * - 入力欄(placeholder `Find in folder`)・`role="search"`・`data-testid="find-in-folder"` は今のまま(AC-55-14)
 *
 * ## 配線に求める契約(implementer はこれに従う)
 * - `FindInFolder.svelte` から `.find-in-folder-header`(タイトルと Close)を外す。`onClose` の prop は残してよい(省略可にしてよい。
 *   既存テストが渡している)
 * - `data-testid="find-in-folder-close"` は `+page.svelte` の actions snippet(`'find-in-folder'` の枝)にだけ書く
 *
 * 実装前は赤(見出し行と Close が部品の中にある)。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('$lib/edit-guard', () => ({ confirmDiscardEdits: vi.fn(async () => true) }));
vi.mock('@tauri-apps/plugin-opener', () => ({
	revealItemInDir: vi.fn(async () => undefined),
	openPath: vi.fn(async () => undefined),
	openUrl: vi.fn(async () => undefined),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({
	open: vi.fn(async () => null),
	ask: vi.fn(async () => false),
	message: vi.fn(async () => 'Cancel'),
}));
vi.mock('$lib/events', () => ({ listen: vi.fn(async () => () => {}) }));

import FindInFolder from './FindInFolder.svelte';
import { FIND_IN_FOLDER_PATH, markupOf, withoutComments } from '$lib/layout/panel-actions-scan.testkit';

const ROOT = 'file:///Users/x/notes';

function mountPanel() {
	const props: Record<string, unknown> = { rootUri: ROOT, onOpen: vi.fn(), onClose: vi.fn() };
	const { container } = render(FindInFolder, { props: props as never });
	const panel = container.querySelector('.find-in-folder');
	if (!(panel instanceof HTMLElement)) throw new Error('FindInFolder must render .find-in-folder');
	return { container, panel };
}

beforeEach(() => {
	Element.prototype.scrollIntoView = vi.fn() as unknown as typeof Element.prototype.scrollIntoView;
});

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

describe('要件92 #889 (ao): Find in Folder の中に見出し行が無い(Close はパネル SEARCH の見出しへ)', () => {
	it('.find-in-folder-header / .find-in-folder-title が無く、最初の要素の子は .find-in-folder-query', () => {
		const { panel } = mountPanel();
		expect(panel.querySelector('.find-in-folder-header')).toBeNull();
		expect(panel.querySelector('.find-in-folder-title')).toBeNull();
		expect(panel.firstElementChild?.classList.contains('find-in-folder-query'), 'the query row comes first').toBe(true);
	});

	it('部品の中に data-testid="find-in-folder-close" も文言 Close のボタンも無い', () => {
		const { panel } = mountPanel();
		expect(screen.queryByTestId('find-in-folder-close')).toBeNull();
		const closeButtons = [...panel.querySelectorAll('button')].filter((b) => (b.textContent ?? '').trim() === 'Close');
		expect(closeButtons).toHaveLength(0);
	});

	it('「Find in Folder」の見出しの文字が無い(入力欄の placeholder `Find in folder` は今のまま)', () => {
		const { panel } = mountPanel();
		const titled = [...panel.querySelectorAll('*')].filter(
			(el) => el.children.length === 0 && (el.textContent ?? '').trim() === 'Find in Folder'
		);
		expect(titled, 'no element whose text is the old title').toHaveLength(0);
		const input = screen.getByTestId('find-in-folder-input') as HTMLInputElement;
		expect(input.placeholder).toBe('Find in folder');
		expect(panel.getAttribute('role')).toBe('search');
		expect(panel.getAttribute('data-testid')).toBe('find-in-folder');
	});

	it('FindInFolder.svelte の markup に find-in-folder-header / find-in-folder-title / find-in-folder-close が無い', () => {
		const markup = withoutComments(markupOf(readFileSync(FIND_IN_FOLDER_PATH, 'utf-8')));
		for (const token of ['find-in-folder-header', 'find-in-folder-title', 'find-in-folder-close']) {
			expect(markup, `FindInFolder.svelte markup must not contain "${token}"`).not.toContain(token);
		}
	});
});
