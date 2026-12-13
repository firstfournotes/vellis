/**
 * 要件98 ステージ1 の受け入れテスト — Dashboard の tmux の区画の定数と純関数(docs/requirements/req-98.md 契約1・3 / AC-98-1・AC-98-3)。
 * unit プロジェクト。部品の配線は `src/components/Dashboard.req98-tmux.wiring.test.ts`、ページの配線は
 * `src/lib/dashboard-tmux.page-wiring.acceptance.test.ts`、組の作り方(Rust)は `src-tauri/tests/acceptance_req98.rs`。
 *
 * **実装の前に赤になる理由**: `src/lib/dashboard-tmux.ts` がまだ無い(import が解けない)。
 *
 * ## implementer への契約(test-writer 決定 2026-12-10)
 * ```ts
 * // src/lib/dashboard-tmux.ts
 * export const DASHBOARD_TMUX_HEADING = 'tmux';   // 区画の見出し。ほかの区画と同じく `.section-header` の CSS の大文字で `TMUX` と見える
 * export const THIS_MAC_LABEL = 'This Mac';       // この Mac の見出し(ステージ2 で SSH のマシンが続く)
 * export function dashboardTmuxRoots(
 *   bookmarks: readonly { uri: string; kind: 'folder' | 'file' }[],
 *   history: readonly string[]
 * ): string[];                                    // `tmux_list` の `roots` に渡す「知っているルート」
 * ```
 * - `dashboardTmuxRoots`: Bookmarks のフォルダ(`kind: 'folder'`)→ Recent Folders(履歴の全部。畳んで見えない分も)の順に並べ、
 *   `file://` のものだけを残し(契約3: ssh の root はステージ1 では当てない)、`normalizeBookmarkUri` で同じになるものは先のものだけ
 *   (書かれたままの文字列)を残す。並びは Rust の `dashboard_root_index` の「同じ深さなら先のもの」に効く
 * - 区画の 1 行の英語(`tmux is not installed.`・`No tmux sessions.`)と取り直しの間隔は `$lib/tmux-panel` の定数を使い回す
 *   (新しく定義しない。Dashboard.svelte が import することはページ配線のテストで見る)
 *
 * ## 判断の記録(test-writer 2026-12-10)
 * - 見出しの文字は `tmux`(小文字)にし、Bookmarks・Recent Folders と同じ `.section-header` の `text-transform: uppercase` で
 *   `TMUX` と見せる(既存の区画の見出しは `Bookmarks` と書いて CSS で大文字にしている。同じやり方)
 * - Bookmarks を履歴より先に置く(利用者が自分で選んだフォルダ。同じフォルダを別の書き方で両方に持つときに Bookmark の書き方が勝つ)
 * - ファイルの Bookmark は当てない(契約3 は「Bookmarks のフォルダ」)
 */
import { describe, expect, test } from 'vitest';
import { DASHBOARD_TMUX_HEADING, THIS_MAC_LABEL, dashboardTmuxRoots } from './dashboard-tmux';

const AURORA = 'file:///Users/x/aurora';
const BETA = 'file:///Users/x/beta';
const SSH = 'ssh://alice@host:22/srv/notes';
const PLAN = 'file:///Users/x/aurora/plan.md';

describe('契約1: 区画の見出しとこの Mac の見出し', () => {
	test('見出しは tmux(CSS の大文字で TMUX)・この Mac は This Mac', () => {
		expect(DASHBOARD_TMUX_HEADING).toBe('tmux');
		expect(DASHBOARD_TMUX_HEADING.toUpperCase()).toBe('TMUX');
		expect(THIS_MAC_LABEL).toBe('This Mac');
	});
});

describe('AC-98-1・契約3: 知っているルート(Bookmarks のフォルダ → Recent Folders・file:// だけ・重複なし)', () => {
	test('Bookmarks のフォルダが先・履歴が後。ファイルの Bookmark と ssh は入らない', () => {
		const roots = dashboardTmuxRoots(
			[
				{ uri: AURORA, kind: 'folder' },
				{ uri: PLAN, kind: 'file' },
				{ uri: SSH, kind: 'folder' },
			],
			[BETA, SSH, AURORA]
		);
		expect(roots).toEqual([AURORA, BETA]);
	});

	test('normalizeBookmarkUri で同じものは先の書き方だけを残す', () => {
		expect(dashboardTmuxRoots([{ uri: `${AURORA}/`, kind: 'folder' }], [AURORA, 'file:///Users//x/aurora', BETA])).toEqual([
			`${AURORA}/`,
			BETA,
		]);
		expect(dashboardTmuxRoots([], [BETA, `${BETA}/`, BETA])).toEqual([BETA]);
	});

	test('履歴は全部(Recent Folders に畳まれて見えない 7 件目以降も)', () => {
		const history = Array.from({ length: 14 }, (_, i) => `file:///Users/x/folder-${i}`);
		expect(dashboardTmuxRoots([], history)).toEqual(history);
	});

	test('ssh の Bookmark と履歴だけなら空・何も無ければ空', () => {
		expect(dashboardTmuxRoots([{ uri: SSH, kind: 'folder' }], [SSH, 'ssh://work/home/me'])).toEqual([]);
		expect(dashboardTmuxRoots([], [])).toEqual([]);
	});

	test('入力を書き換えない', () => {
		const bookmarks = Object.freeze([Object.freeze({ uri: AURORA, kind: 'folder' as const })]);
		const history = Object.freeze([BETA, AURORA]);
		expect(dashboardTmuxRoots(bookmarks, history)).toEqual([AURORA, BETA]);
		expect(history).toEqual([BETA, AURORA]);
	});
});
