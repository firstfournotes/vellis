/**
 * 要件92 #889 (ap)・(aq)(docs/requirements/req-92.md「#889・#890 の作りの確定(2026-12-06 由谷)」)— Marks の部品の側
 * (component プロジェクト・`MarkList.svelte` を JSDOM にマウントする)
 *
 * 「Marks の中の見出し行の `Marks` の文字を外し、`!` の印(drift)と Generate Inbox などのボタンをパネルの見出し MARKS の右端へ
 * 移す(開発用のフラグの下でも、ほかのパネルとそろえる)」。ページ側(見出しの印とボタン)は
 * `src/lib/layout/panel-actions.page-wiring.acceptance.test.ts`。ここは部品の側:
 * - `aside.mark-list` の中に `<header>` / 見出し(`h1`〜`h3`)/ `Marks` の文字 / `.drift-badge` / `Generate Inbox` / `aria-label="Close"`
 *   のボタンが無い。最初の要素の子は `nav.filter-tabs`。`aria-label="Marks"` は aside に残る
 * - drift があっても(`marksStore.recentDrift` が 1 つ以上)部品の中に印は出ない(印はパネルの見出し)
 * - Generate Inbox の動きは MarkList に残して **export** する(`generateInbox()`)。`marksStore.generateInbox(rootUri, { status: 'open' })`
 *   → `alert` で path と件数を知らせる。失敗は `alert('Could not export the inbox: <理由>')`(要件#71 追補a(2) と同じ形)で
 *   Unhandled Promise Rejection を出さない
 * - (aq) `.mark-list` の規則に罫線(`border-left`)が無い
 *
 * ## 配線に求める契約(implementer はこれに従う)
 * - `MarkList.svelte` から `<header>`(h2 `Marks`・drift の印・Generate Inbox・Close)を外す。`onClose` の prop は残してよい(省略可に
 *   してよい。既存テストが渡している)
 * - `export async function generateInbox(): Promise<void>`(今の `generateInbox` を export する)。中身は今のまま
 * - `.mark-list { … }` に `border-left` を書かない
 *
 * ## 判断の記録(test-writer 2026-12-06)
 * - (ap) の「Generate Inbox **など**のボタン」は Close も含むと読む(SEARCH の Close と同じく見出しへ)。MarkList の `<header>` は丸ごと
 *   無くなる。代案=Close だけ部品に残す(見出しに Hide があるのに部品の中にも × が残り、2 段のまま)
 *
 * ## スタブの設計(mark-list-failure.wiring の家風)
 * - $lib/ipc: `list_marks` はフィクスチャ 2 件・`generate_inbox` は `{ path, mark_ids }`(失敗させるときは文字列で reject)
 * - `alert` は `vi.stubGlobal`。unhandledRejection は `process.on` で拾って空であることを見る
 *
 * 実装前は赤(見出し行がある・drift の印が部品に出る・`generateInbox` が export されていない・`.mark-list` に `border-left` がある)。
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';
import { readFileSync } from 'node:fs';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn() }));

import { invoke } from '$lib/ipc';
import type { Mark } from '$lib/annotation';
import MarkList from './MarkList.svelte';
import { marksStore } from '../stores/marks.svelte';
import {
	MARK_LIST_PATH,
	markupOf,
	ruleBodiesFor,
	styleOf,
	visibleBorderDeclarations,
	withoutComments,
} from '$lib/layout/panel-actions-scan.testkit';

const invokeMock = vi.mocked(invoke);

const ROOT = 'file:///Users/x/notes';
const INBOX_PATH = '/Users/x/notes/agent-inbox.md';
const INBOX_REASON = 'I/O error: No space left on device (os error 28)';

function mark(id: string, instruction: string, status: Mark['status'] = 'open'): Mark {
	return {
		id,
		file: 'a.md',
		anchor: {
			start_line: 3,
			end_line: 4,
			start_offset: 0,
			end_offset: 10,
			selected_text: 'alpha',
			selected_markdown: 'alpha',
			heading_path: ['A'],
			context_before: '',
			context_after: '',
			file_hash: 'deadbeef',
		},
		instruction,
		status,
		created_at: '2026-10-05T00:00:00Z',
		updated_at: '2026-10-05T00:00:00Z',
		schema_version: 1,
	};
}

const MARKS: Mark[] = [mark('m-1', 'Tighten the intro paragraph'), mark('m-2', 'Add an example to section two')];

type FailingCommands = Partial<Record<'generate_inbox' | 'list_marks', string>>;

function installInvoke(failing: FailingCommands = {}) {
	invokeMock.mockImplementation(async (cmd: string) => {
		const reason = (failing as Record<string, string | undefined>)[cmd];
		if (reason !== undefined) throw reason;
		if (cmd === 'list_marks') return MARKS.map((m) => ({ ...m, anchor: { ...m.anchor } }));
		if (cmd === 'generate_inbox') return { path: INBOX_PATH, mark_ids: ['m-1', 'm-2'] };
		return null;
	});
}

const callsOf = (cmd: string) => invokeMock.mock.calls.filter((c) => c[0] === cmd);
const flushAsync = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function settle() {
	for (let i = 0; i < 8; i++) await Promise.resolve();
	await tick();
	await flushAsync();
	await flushAsync();
}

const alertMock = vi.fn((_message?: unknown) => {});

const unhandled: unknown[] = [];
const onUnhandled = (reason: unknown) => {
	unhandled.push(reason);
};

beforeAll(() => {
	process.on('unhandledRejection', onUnhandled);
});

afterAll(() => {
	process.off('unhandledRejection', onUnhandled);
});

beforeEach(() => {
	installInvoke();
	unhandled.length = 0;
	alertMock.mockClear();
	vi.stubGlobal('alert', alertMock);
	marksStore.clear();
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
	marksStore.clear();
});

/** MarkList が export する関数(ページは `bind:this` で受けて見出しの Generate Inbox から呼ぶ)。 */
type MarkListExports = { generateInbox: () => Promise<void> };

/** 一覧をマウントし、`list_marks` でフィクスチャ 2 件が並ぶまで待つ。 */
async function mountMarkList() {
	const props: Record<string, unknown> = { rootUri: ROOT, onSelect: vi.fn(), onClose: vi.fn() };
	const result = render(MarkList, { props: props as never });
	await waitFor(() => expect(marksStore.all.map((m) => m.id)).toEqual(['m-1', 'm-2']));
	await tick();
	const aside = result.container.querySelector('aside.mark-list');
	if (!(aside instanceof HTMLElement)) throw new Error('MarkList must render aside.mark-list');
	return { ...result, aside, exports: result.component as unknown as MarkListExports };
}

// ---------------------------------------------------------------------------
// (ap) 見出し行が無い
// ---------------------------------------------------------------------------

describe('要件92 #889 (ap): Marks の中に見出し行が無い(文字・drift の印・Generate Inbox・Close はパネル MARKS の見出しへ)', () => {
	it('<header> / h1〜h3 が無く、最初の要素の子は nav.filter-tabs。aria-label="Marks" は aside に残る', async () => {
		const { aside } = await mountMarkList();
		expect(aside.querySelector('header, h1, h2, h3')).toBeNull();
		expect(aside.firstElementChild?.matches('nav.filter-tabs'), 'the filter tabs come first').toBe(true);
		expect(aside.getAttribute('aria-label')).toBe('Marks');
	});

	it('「Marks」の文字・Generate Inbox・aria-label=Close のボタンが部品の中に無い(行の Resolve / Delete は今のまま)', async () => {
		const { aside } = await mountMarkList();
		const titled = [...aside.querySelectorAll('*')].filter(
			(el) => el.children.length === 0 && (el.textContent ?? '').trim() === 'Marks'
		);
		expect(titled, 'no element whose text is the old title').toHaveLength(0);
		const labels = [...aside.querySelectorAll('button')].map((b) => (b.textContent ?? '').trim());
		expect(labels).not.toContain('Generate Inbox');
		expect(aside.querySelector('button[aria-label="Close"]')).toBeNull();
		expect(labels.filter((l) => l === 'Resolve')).toHaveLength(2);
		expect(labels.filter((l) => l === 'Delete')).toHaveLength(2);
	});

	it('drift があっても部品の中に印(.drift-badge / "!" の件数)は出ない(印はパネルの見出し)', async () => {
		const { aside } = await mountMarkList();
		marksStore.recentDrift = ['m-1'];
		await tick();
		await settle();
		expect(aside.querySelector('.drift-badge')).toBeNull();
		const bangs = [...aside.querySelectorAll('button')].filter((b) => /^!\s*\d+$/.test((b.textContent ?? '').trim()));
		expect(bangs).toHaveLength(0);
	});

	it('MarkList.svelte の markup に <header> / <h2 / drift-badge / Generate Inbox / aria-label="Close" が無い', () => {
		const markup = withoutComments(markupOf(readFileSync(MARK_LIST_PATH, 'utf-8')));
		for (const token of ['<header', '<h2', 'drift-badge', 'Generate Inbox', 'aria-label="Close"', 'header-actions']) {
			expect(markup, `MarkList.svelte markup must not contain "${token}"`).not.toContain(token);
		}
		expect(markup).toContain('aria-label="Marks"');
	});
});

// ---------------------------------------------------------------------------
// (ap) Generate Inbox の動きは export した generateInbox()
// ---------------------------------------------------------------------------

describe('要件92 #889 (ap): MarkList は generateInbox() を export し、動きは今のまま(generate_inbox → alert・失敗は alert 1 回)', () => {
	it('generateInbox は関数として export されている', async () => {
		const { exports } = await mountMarkList();
		expect(typeof exports.generateInbox).toBe('function');
	});

	it('成功: invoke("generate_inbox", { rootUri, filter: { status: "open" } }) が 1 回・alert が 1 回で path と件数を含む・一覧を読み直す', async () => {
		const { exports } = await mountMarkList();
		const listsBefore = callsOf('list_marks').length;

		await exports.generateInbox();
		await settle();

		expect(callsOf('generate_inbox')).toHaveLength(1);
		expect(callsOf('generate_inbox')[0]?.[1]).toEqual({ rootUri: ROOT, filter: { status: 'open' } });
		expect(alertMock).toHaveBeenCalledTimes(1);
		const message = String(alertMock.mock.calls[0]![0]);
		expect(message).toContain(INBOX_PATH);
		expect(message).toMatch(/\b2 marks\b/);
		expect(callsOf('list_marks').length, 'refreshes the list after exporting').toBeGreaterThan(listsBefore);
		expect(unhandled).toEqual([]);
	});

	it('失敗: generate_inbox が reject → alert("Could not export the inbox: <理由>") が 1 回・Unhandled Promise Rejection を出さない', async () => {
		const { exports } = await mountMarkList();
		installInvoke({ generate_inbox: INBOX_REASON });

		await expect(exports.generateInbox()).resolves.toBeUndefined();
		await settle();

		expect(alertMock).toHaveBeenCalledTimes(1);
		expect(alertMock.mock.calls[0]![0]).toBe(`Could not export the inbox: ${INBOX_REASON}`);
		expect(marksStore.all.map((m) => m.id)).toEqual(['m-1', 'm-2']);
		expect(unhandled).toEqual([]);
	});
});

// ---------------------------------------------------------------------------
// (aq) 罫線
// ---------------------------------------------------------------------------

describe('要件92 #889 (aq): MarkList.svelte の .mark-list に罫線が無い(罫線は Sidebar の 1 本だけ)', () => {
	it('.mark-list の規則に border / border-left / border-right / border-inline* が無い', () => {
		const bodies = ruleBodiesFor(styleOf(MARK_LIST_PATH), '.mark-list');
		expect(bodies.length, 'the .mark-list rule exists').toBeGreaterThan(0);
		expect(visibleBorderDeclarations(bodies).map((d) => `${d.prop}: ${d.value}`)).toEqual([]);
	});
});
