/**
 * Issue #1001(要件98 の試用での確認項目 8 の後半)と Issue #1025(#1001 の試用)の受け入れテスト — リモートの tmux のタブは、
 * 名前(題と hint)にホストを出さず、マウスを当てたときの表示(tooltip)にだけホストを出すこと
 * (`src/lib/layout/tab-label.ts` の `tabLabels`・`formatTabLabel` と `src/lib/layout/tab-content.ts` の `contentTooltip`)。
 *
 * 試用での確認項目 8「この Mac とリモートの同じ名前のタブを見分けられるか」。dev-issue-1001 #1 は、リモートの tmux のタブの hint
 * (薄い字。TabStrip の `.tab-hint`)にホストを出し、tooltip を `tmux: <名前> on <ホスト>` にした。
 *
 * ## #1025(2026-12-13 由谷。dev-issue-1001 #1 の試用)で変えた仕様
 * 「ウインドウのタイトルにホスト名が出るのでタブには不要ですね。タブ名が長くなるので、タブ名にホスト名はいらないですね。マウスを
 * 当てたときのポップアップだけで良いです。」
 * - リモートの tmux のタブの hint は **null**(この Mac のタブと同じ。host の形・窓のほかのタブに依らない)。見出しの 1 行
 *   (`formatTabLabel`)は題だけ(`tmux: <名前>`)
 * - tooltip(`contentTooltip` と `tabLabels` の tooltip)は `tmux: <名前> on <ホスト>` のまま。同じ名前のタブは tooltip で見分ける
 * - 題(`contentTitle`・`tabLabels` の title)は `tmux: <名前>` のまま
 * - この Mac の tmux のタブ(host なし)は hint・tooltip とも null のまま(`tmux-tab.req95.acceptance.test.ts` の AC-95)
 * - 文書のタブの hint の決め方(要件92 契約9 の 2)は変えない(tmux のタブは文書の組に入らない)
 *
 * **実装の前に赤になる理由(#1025)**: 今の `tabLabels` はリモートの tmux のタブの hint に host を入れる。tooltip・題・この Mac の側・
 * 文書の hint は今すでに緑(守り)。
 *
 * 描いた結果(`.tab-hint` が無い・title 属性)は `src/components/layout/tmux-tab.issue1025.wiring.test.ts`、実機の確かめは
 * `tests/e2e/specs/issue1001-gate.e2e.ts` の G4。
 *
 * ## 既存の期待の変更(test-writer 2026-12-13。区分=仕様の変更に合わせる変更・根拠= #1025)
 * - 変える前: リモートの tmux のタブの hint はいつもホスト(`vellis-e2e`・`alice@nas:2222`)。見出しの 1 行は `tmux: <名前> — <ホスト>` で、
 *   同じ名前の 2 つのタブは見出しの 1 行も違う
 * - 変えた後: hint は null・見出しの 1 行は `tmux: <名前>`。同じ名前の 2 つのタブの見出しの 1 行は同じで、tooltip が違う
 * - 変えていないもの: tooltip・題・この Mac の側・文書の hint の期待
 *
 * ## 判断の記録(test-writer 2026-12-13)
 * - (#1001)題を `tmux: <名前> (<ホスト>)` のように変える案は、既存のゲート(req98s2 の G3・G4 が `tmux: <名前>` で探す)と既存の
 *   テストを書き換えることになるので採らない
 * - (#1001)tooltip のホストは文字列そのまま(`user@host:port` を短くしない)。Dashboard の見出し・登録の一覧と同じ書き方にそろえる
 * - (#1025)「同じ名前の 2 つのタブを見分けられる」は、tooltip が違うこと(この Mac は無し・リモートは `… on <ホスト>`)で縛る。
 *   窓のタイトルの `— ssh: <ホスト>`(要件107・#1008)は別の件のテストが縛っているので、ここでは見ない
 */
import { describe, expect, test } from 'vitest';
import type { Tab } from './tabs';
import { contentTitle, contentTooltip, tmuxContent } from './tab-content';
import { formatTabLabel, tabLabels } from './tab-label';

let n = 0;
const tmuxTab = (session: string, host?: string): Tab => ({ id: `t${++n}`, content: tmuxContent(session, host) });
const docTab = (uri: string): Tab => ({ id: `t${++n}`, content: { kind: 'document', uri } });

describe('試用での確認項目 8・#1025: リモートの tmux のタブは tooltip にだけホストを出す(hint は null)', () => {
	// 要件111 で改めた(2026-12-18・仕様の変更に合わせる。根拠= req-111.md (j)・契約11・AC-111-11): このファイルの「題」(contentTitle・tabLabels の
	// title・formatTabLabel)は名前だけ。前= 'tmux: <名前>'・後= '<名前>'。tooltip(`tmux: <名前> on <ホスト>`)・hint・見分け方の期待は変えない
	// (要件111 は tooltip を変えていない)。
	test('リモートのタブ 1 つだけ: hint は null・tooltip は `tmux: <名前> on <ホスト>`・題は `<名前>`・見出しの 1 行は題だけ', () => {
		const remote = tmuxTab('main', 'vellis-e2e');
		const labels = tabLabels([remote]);
		expect(labels[remote.id]).toEqual({ title: 'main', hint: null, tooltip: 'tmux: main on vellis-e2e' });
		expect(formatTabLabel(labels[remote.id])).toBe('main');
	});

	test('#1025: host の形(user@host:port)に依らず hint は null で、見出しの 1 行にホストが入らない', () => {
		const remote = tmuxTab('my work', 'alice@nas:2222');
		const labels = tabLabels([remote]);
		expect(labels[remote.id].hint).toBeNull();
		expect(formatTabLabel(labels[remote.id])).toBe('my work');
		expect(formatTabLabel(labels[remote.id])).not.toContain('alice@nas:2222');
		expect(labels[remote.id].tooltip).toBe('tmux: my work on alice@nas:2222');
	});

	test('contentTooltip: リモートは `tmux: <名前> on <ホスト>`(user@host:port もそのまま)・この Mac は null', () => {
		expect(contentTooltip(tmuxContent('main', 'vellis-e2e'))).toBe('tmux: main on vellis-e2e');
		expect(contentTooltip(tmuxContent('my work', 'alice@nas:2222'))).toBe('tmux: my work on alice@nas:2222');
		expect(contentTooltip(tmuxContent('main'))).toBeNull();
	});

	test('題(contentTitle)はリモートもこの Mac も `<名前>`(要件111)', () => {
		expect(contentTitle(tmuxContent('main', 'vellis-e2e'))).toBe('main');
		expect(contentTitle(tmuxContent('main'))).toBe('main');
	});

	test('この Mac の tmux のタブは hint・tooltip とも null(リモートの同じ名前のタブがあっても)', () => {
		const local = tmuxTab('main');
		const remote = tmuxTab('main', 'vellis-e2e');
		const labels = tabLabels([local, remote]);
		expect(labels[local.id]).toEqual({ title: 'main', hint: null, tooltip: null });
	});
});

describe('試用での確認項目 8・#1025: この Mac とリモートの同じ名前の 2 つのタブは tooltip で見分けられる(名前は同じ)', () => {
	test('同じ名前の 2 つのタブ: 見出しの 1 行(formatTabLabel)はどちらも `<名前>`・hint は無く、tooltip が違う', () => {
		const local = tmuxTab('vellis-gate-98s2-twin');
		const remote = tmuxTab('vellis-gate-98s2-twin', 'vellis-e2e');
		const labels = tabLabels([local, remote]);
		expect(labels[local.id].title).toBe(labels[remote.id].title);
		expect(labels[remote.id].hint).toBeNull();
		expect(formatTabLabel(labels[local.id])).toBe('vellis-gate-98s2-twin');
		expect(formatTabLabel(labels[remote.id])).toBe('vellis-gate-98s2-twin');
		expect(labels[local.id].tooltip).toBeNull();
		expect(labels[remote.id].tooltip).toBe('tmux: vellis-gate-98s2-twin on vellis-e2e');
		expect(labels[local.id].tooltip).not.toBe(labels[remote.id].tooltip);
	});

	test('2 つのマシンの同じ名前のタブ: hint はどちらも null・tooltip のホストで見分けられる', () => {
		const a = tmuxTab('main', 'work');
		const b = tmuxTab('main', 'alice@nas:2222');
		const labels = tabLabels([a, b]);
		expect(labels[a.id].hint).toBeNull();
		expect(labels[b.id].hint).toBeNull();
		expect(formatTabLabel(labels[a.id])).toBe('main');
		expect(formatTabLabel(labels[b.id])).toBe('main');
		expect(labels[a.id].tooltip).toBe('tmux: main on work');
		expect(labels[b.id].tooltip).toBe('tmux: main on alice@nas:2222');
		expect(labels[a.id].tooltip).not.toBe(labels[b.id].tooltip);
	});

	test('並びを変えても同じ(順に依らない)', () => {
		const local = tmuxTab('main');
		const remote = tmuxTab('main', 'vellis-e2e');
		const forward = tabLabels([local, remote]);
		const backward = tabLabels([remote, local]);
		expect(backward[local.id]).toEqual(forward[local.id]);
		expect(backward[remote.id]).toEqual(forward[remote.id]);
		expect(forward[remote.id].hint).toBeNull();
		expect(forward[remote.id].tooltip).toBe('tmux: main on vellis-e2e');
	});
});

describe('試用での確認項目 8(守り): 文書のタブの hint は今までどおり', () => {
	test('同じファイル名の文書の組の hint は親フォルダ。tmux のタブは文書の組に入らず、リモートもこの Mac も hint は null', () => {
		const a = docTab('file:///Users/a/docs/index.md');
		const b = docTab('file:///Users/a/site/index.md');
		const remote = tmuxTab('index.md', 'vellis-e2e');
		const local = tmuxTab('index.md');
		const labels = tabLabels([a, remote, b, local]);
		expect(labels[a.id].hint).toBe('docs');
		expect(labels[b.id].hint).toBe('site');
		expect(labels[local.id].hint).toBeNull();
		expect(labels[remote.id].hint).toBeNull();
		expect(labels[remote.id].tooltip).toBe('tmux: index.md on vellis-e2e');
	});
});
