/**
 * Issue #823 の受け入れテスト — 残っていた入力欄も、自動の大文字化と自動修正を切る
 * (component プロジェクト・各部品を JSDOM に単体で描いて、描かれた DOM の属性を見る)。
 *
 * いきさつ: 要件74 の事後確認 (18)(22)(2026-11-18 由谷の回答)で、編集面と検索・置換・リンクの欄は
 * `autocapitalize="off"`・`autocorrect="off"` にした(MarkdownEditor.gate24.wiring.test.ts の「事後確認 (22)」)。
 * 文書に字が入らないので範囲外とした欄が残っていた(Issue #823): Find in Folder の 3 欄・Go to の欄・
 * InstructionDialog の textarea。Go to の欄(GoToBar.svelte)は先に済んでいる。
 *
 * ## 受け入れ基準(オーケストレーターが決めたもの)とこのファイルの対応
 * - AC1: Find in Folder の 3 つの欄(data-testid `find-in-folder-input`・`find-in-folder-include`・
 *   `find-in-folder-exclude`)はどれも autocapitalize="off" と autocorrect="off" を持つ。今ある
 *   spellcheck="false"・autocomplete="off" も保つ → describe「AC1」
 * - AC2: InstructionDialog の textarea(`#instr-textarea`)は autocapitalize="off" と autocorrect="off" を持つ。
 *   spellcheck は求めない(自然文の指示なので既定のまま)→ describe「AC2」
 * - AC3(回帰の見張り): Go to の欄(`go-to-input`)も 2 属性を持ち続ける → describe「AC3」
 * - AC4(実機)は tests/e2e/specs/issue823-gate.e2e.ts(scripts/gate-device/run-gate-spec.sh issue823)
 *
 * ## 直す前に赤になる理由
 * - AC1・AC2: FindInFolder.svelte の 3 つの <input> と InstructionDialog.svelte の <textarea> に
 *   autocapitalize・autocorrect の属性が無い(getAttribute が null)
 * - AC3 は今も緑(GoToBar.svelte は済み)。消えたら赤になる見張り
 *
 * ## 推奨の解釈
 * - 値は文字列の "off" で判定する(事後確認 (22) と同じ。"none" や真偽の false は通さない)
 * - Find in Folder の include / exclude の欄は「検索の詳細」(歯車の隣の …)が開いている間だけ DOM にある
 *   (要件#65 契約13)。既定は開いている(`resetSearchScope` = detailsOpen: true)ので、各件の前に既定に戻して描く
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/svelte';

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
import GoToBar from './GoToBar.svelte';
import InstructionDialog from './InstructionDialog.svelte';
import { resetSearchScope } from '$lib/find-in-folder';

const ROOT = 'file:///Users/x/notes';

function expectNoAutoCorrection(el: Element | null, label: string) {
	expect(el, `${label} の入力欄`).not.toBeNull();
	expect(el!.getAttribute('autocapitalize'), `${label} の autocapitalize`).toBe('off');
	expect(el!.getAttribute('autocorrect'), `${label} の autocorrect`).toBe('off');
}

beforeEach(() => {
	Element.prototype.scrollIntoView = vi.fn() as unknown as typeof Element.prototype.scrollIntoView;
});

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
// AC1 — Find in Folder の 3 つの欄
// ---------------------------------------------------------------------------

describe('AC1: Find in Folder の 3 つの欄は autocapitalize="off"・autocorrect="off"(spellcheck="false"・autocomplete="off" も保つ)', () => {
	function mountPanel() {
		resetSearchScope();
		const props: Record<string, unknown> = { rootUri: ROOT, onOpen: vi.fn(), onClose: vi.fn() };
		const { container } = render(FindInFolder, { props: props as never });
		return container;
	}

	afterEach(() => {
		resetSearchScope();
	});

	it('前提: 既定の描画で 3 つの欄(検索・files to include・files to exclude)がどれも DOM にある', () => {
		mountPanel();
		for (const id of ['find-in-folder-input', 'find-in-folder-include', 'find-in-folder-exclude']) {
			const el = screen.queryByTestId(id);
			expect(el, `${id} が描かれていること(検索の詳細は既定で開いている)`).not.toBeNull();
			expect(el!.tagName, `${id} は <input>`).toBe('INPUT');
			expect(el!.getAttribute('type'), `${id} は type="text"`).toBe('text');
		}
	});

	const FIELDS: Array<[string, string]> = [
		['find-in-folder-input', '検索の欄(Find in folder)'],
		['find-in-folder-include', 'files to include の欄'],
		['find-in-folder-exclude', 'files to exclude の欄'],
	];

	for (const [testid, label] of FIELDS) {
		it(`${label}(${testid})は autocapitalize="off"・autocorrect="off"`, () => {
			mountPanel();
			expectNoAutoCorrection(screen.queryByTestId(testid), label);
		});

		it(`${label}(${testid})は今ある spellcheck="false"・autocomplete="off" を保つ`, () => {
			mountPanel();
			const el = screen.queryByTestId(testid);
			expect(el, label).not.toBeNull();
			expect(el!.getAttribute('spellcheck'), `${label} の spellcheck`).toBe('false');
			expect(el!.getAttribute('autocomplete'), `${label} の autocomplete`).toBe('off');
		});
	}
});

// ---------------------------------------------------------------------------
// AC2 — InstructionDialog の textarea
// ---------------------------------------------------------------------------

describe('AC2: InstructionDialog の textarea(#instr-textarea)は autocapitalize="off"・autocorrect="off"', () => {
	function mountDialog() {
		const { container } = render(InstructionDialog, {
			props: { open: true, preview: 'selected text', onSubmit: vi.fn(), onCancel: vi.fn() },
		});
		return container;
	}

	it('前提: open のとき textarea が描かれる', () => {
		const container = mountDialog();
		const ta = container.querySelector('#instr-textarea');
		expect(ta, 'AI への指示の textarea').not.toBeNull();
		expect(ta!.tagName).toBe('TEXTAREA');
	});

	it('AI への指示の textarea は autocapitalize="off"・autocorrect="off"(spellcheck は求めない)', () => {
		const container = mountDialog();
		expectNoAutoCorrection(container.querySelector('#instr-textarea'), 'AI への指示の textarea');
	});
});

// ---------------------------------------------------------------------------
// AC3 — Go to の欄(回帰の見張り)
// ---------------------------------------------------------------------------

describe('AC3(回帰の見張り): Go to の欄(go-to-input)は autocapitalize="off"・autocorrect="off" を持ち続ける', () => {
	it('Go to の欄は autocapitalize="off"・autocorrect="off"', () => {
		render(GoToBar, { props: { onGo: vi.fn(), onClose: vi.fn(), notFound: false } });
		expectNoAutoCorrection(screen.queryByTestId('go-to-input'), 'Go to の欄');
	});
});
