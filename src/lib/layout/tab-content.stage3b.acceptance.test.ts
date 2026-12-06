/**
 * 要件92 第3段b の受け入れテスト(docs/requirements/req-92.md)— 契約14 の 3・契約16・(ae): 文書のタブは表でないあいだも部品を持ち続ける
 * (unit プロジェクト。tab-content.keep-mounted.acceptance.test.ts の第2段の決め(document は false)を第3段b で改めた分)
 *
 * 契約14 の 3: 表でないタブの中身は描いたまま残す(DOM を外さない)。戻ればスクロール・選択・カーソル・undo の履歴がそのまま。
 * 3D・動画・音声・PDF は表でないあいだ負荷を止める(契約14 の 2=`whenHidden: 'suspend'`。第2段から登録簿にある)。
 * (ae): 持ち続けるタブの数に上限を置かない。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-04)
 *
 * ```ts
 * // --- src/lib/layout/tab-content.ts ---
 * CONTENT_KINDS.document.keepMounted === true;    // 第2段の false を改める(由谷決定 2026-12-01 の「第3段へ回す」の回収)
 * CONTENT_KINDS.empty.keepMounted === false;      // 空のタブは描くものが無い(そのまま)
 * CONTENT_KINDS.terminal.keepMounted === true;    // 要件76(そのまま)
 * // whenHidden は第2段のまま: 3D・動画・音声・PDF が 'suspend'、ほかは 'keep'。第3段b でこれが**効く**(TabContent.suspend.wiring.test.ts)
 * ```
 * - MainArea.svelte: `keepsMounted(tab.content)` が真のタブの枠に中身を描き、表でなければ `hidden`(第2段の契約16 のまま。document が真になる
 *   ことで文書のタブもそうなる)。ターミナルの平らな `kept` の枠は変えない(要件76・(x))。文書の中身は `content` の snippet で描く
 *   (MainArea.keep-mounted.wiring.test.ts)
 *
 * ## 判断の記録(test-writer 2026-12-04・推奨で進めた)
 * - 「持ち続ける」の切り替えは登録簿の 1 欄(`keepMounted`)で表す(第2段で用意した器をそのまま使う)。代案=MainArea に別の判定を置く
 * - empty は false のまま(EmptyState は状態を持たない。描いたままにする理由が無い)。代案=全部 true
 *
 * ## 実装前の見立て(赤の理由)
 * - `CONTENT_KINDS.document.keepMounted` が false → keepMounted の 2 件が赤。whenHidden の件は今の実装で緑(退行の守り)
 */
import { describe, expect, test } from 'vitest';
import { CONTENT_KINDS, hiddenPolicyOf, keepsMounted, type TabContent } from './tab-content';

const doc = (uri: string): TabContent => ({ kind: 'document', uri });

describe('契約14 の 3・契約16: 第3段b で document は keepMounted=true(表でないあいだも部品を持ち続ける)', () => {
	test('CONTENT_KINDS.document.keepMounted は true。empty は false・terminal は true のまま', () => {
		expect(CONTENT_KINDS.document.keepMounted).toBe(true);
		expect(CONTENT_KINDS.empty.keepMounted).toBe(false);
		expect(CONTENT_KINDS.terminal.keepMounted).toBe(true);
	});

	test('keepsMounted: 文書はファイルの種類によらず true(Markdown・テキスト・動画・PDF)。空のタブは false', () => {
		expect(keepsMounted(doc('file:///a/plan.md'))).toBe(true);
		expect(keepsMounted(doc('file:///a/notes.txt'))).toBe(true);
		expect(keepsMounted(doc('file:///a/clip.mp4'))).toBe(true);
		expect(keepsMounted(doc('file:///a/paper.pdf'))).toBe(true);
		expect(keepsMounted(doc('ssh://h/srv/plan.md'))).toBe(true);
		expect(keepsMounted({ kind: 'empty' })).toBe(false);
		expect(keepsMounted({ kind: 'terminal' })).toBe(true);
	});
});

describe('契約14 の 2: 持ち続ける文書のうち 3D・動画・音声・PDF は表でないあいだ負荷を止める(whenHidden は第2段のまま=退行の守り)', () => {
	test.each(['file:///a/scene.stl', 'file:///a/clip.mp4', 'file:///a/song.wav', 'file:///a/paper.pdf'])('%s → suspend かつ keepMounted', (uri) => {
		expect(hiddenPolicyOf(doc(uri))).toBe('suspend');
		expect(keepsMounted(doc(uri))).toBe(true);
	});

	test.each(['file:///a/plan.md', 'file:///a/notes.txt', 'file:///a/photo.png', 'file:///a/page.html'])('%s → keep かつ keepMounted', (uri) => {
		expect(hiddenPolicyOf(doc(uri))).toBe('keep');
		expect(keepsMounted(doc(uri))).toBe(true);
	});
});
