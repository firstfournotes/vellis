/**
 * 要件92 第2段の受け入れテスト(docs/requirements/req-92.md)— 中身の枠(契約16・契約8 の 6・契約9 の 1・3・契約14 の 3)
 * (unit プロジェクト。AC-92-6 の「置き換えてよいか」・AC-92-7 の見出しの素材・AC-92-11 の「表でないあいだの扱い」の表)
 *
 * タブの中身は「種類」を持ち、種類ごとに 見出しの作り方・置き換えてよいか・分割したときの複製の仕方・閉じるときの確認・
 * 表でないあいだの扱い を **1 つの表(登録簿)** に書く。要件76(ターミナル)・77(AI エージェント)は、この表に行を足すだけで
 * 中央領域のタブに入る(契約16 の 2・要件76「要件92 に合わせた読み替え」)。本テストは表の形(型)と、第2段の 2 行
 * (`document`・`empty`)の値を固定する。
 *
 * ## 確定契約(公開 API・implementer はこれに従う=test-writer 決定 2026-12-01)
 *
 * ```ts
 * // --- 新規 src/lib/layout/tab-content.ts ---
 * export type DocumentContent = { kind: 'document'; uri: string };
 * export type EmptyContent = { kind: 'empty' };
 * /** 要件76・77 は union に自分の種類を足す(例: `{ kind: 'terminal'; sessionId: string }`)。 *\/
 * export type TabContent = DocumentContent | EmptyContent;
 * export type ContentKind = TabContent['kind'];
 * /** 表でないあいだ: 'keep'=描いたまま残す・'suspend'=描画の負荷を止める(3D・動画・PDF・音声=契約14 の 2・3)。 *\/
 * export type HiddenPolicy = 'keep' | 'suspend';
 * /** 閉じるときの確認: 'none'=聞かない・'unsaved'=未保存の確認(今の Save / Don't Save / Cancel)。 *\/
 * export type CloseConfirm = 'none' | 'unsaved';
 * /** 判断に要る外の事実(文書が未保存か)。文書の表(stores)が渡す。 *\/
 * export interface ContentContext { isDirty(uri: string): boolean }
 * export interface ContentKindDefinition<C extends TabContent = TabContent> {
 *   kind: C['kind'];
 *   /** 見出し(契約9 の 1)。文書=ファイル名(パーセント復号・ssh の authority は出ない)。空=EMPTY_TAB_TITLE。 *\/
 *   title(content: C): string;
 *   /** ポインタを載せたときの説明(契約9 の 3)。file:// は復号した絶対パス・ssh は URI そのまま・空は null。 *\/
 *   tooltip(content: C): string | null;
 *   /** 契約8 の 1・6: ツリーなどのクリックが今のタブを置き換えてよいか。文書=未保存でないとき・空=常に真。 *\/
 *   replaceable(content: C, ctx: ContentContext): boolean;
 *   /** 契約16 の 1・契約11 の 2: 分割したとき新しいグループに何を置くか(第3段で使う。既定 'same')。 *\/
 *   onSplit: 'same' | 'empty';
 *   /** 契約10 の 5・契約16: 閉じるときの確認。文書=未保存なら 'unsaved'・空='none'。 *\/
 *   closeConfirm(content: C, ctx: ContentContext): CloseConfirm;
 *   /** 契約14 の 3: 表でないあいだ。文書=3D(model3d)・動画・音声・PDF は 'suspend'、ほかは 'keep'。空='keep'。 *\/
 *   whenHidden(content: C): HiddenPolicy;
 * }
 * export const EMPTY_TAB_TITLE = 'New Tab';
 * /** 登録簿。キー=種類。第2段は document と empty の 2 行(要件76・77 が足す)。 *\/
 * export const CONTENT_KINDS: { [K in ContentKind]: ContentKindDefinition<Extract<TabContent, { kind: K }>> };
 * export function kindOf(content: TabContent): ContentKindDefinition;        // 表の行(知らない kind は throw)
 * export function isTabContent(value: unknown): value is TabContent;          // 復元の読み込みで使う(契約19 の 3)
 * export function contentTitle(content: TabContent): string;
 * export function contentTooltip(content: TabContent): string | null;
 * export function isReplaceable(content: TabContent, ctx: ContentContext): boolean;
 * export function closeConfirmOf(content: TabContent, ctx: ContentContext): CloseConfirm;
 * export function hiddenPolicyOf(content: TabContent): HiddenPolicy;
 * export function documentUriOf(content: TabContent): string | null;          // document なら uri、ほかは null
 * export function sameContent(a: TabContent, b: TabContent): boolean;         // 同じ種類で、document なら同じ uri
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-01)
 * - 空のタブの見出しは `New Tab`(File ▸ New Tab の項目名と同じ。Safari / Chrome の空のタブの慣例)。契約9 は空の見出しを
 *   書いていないので推奨で決めた
 * - 表でない音声も 'suspend'(契約14 の 2「表でないタブの動画・音声は一時停止する」。(r) の列挙は 3D・動画・PDF だが、音声も
 *   止める対象=契約14 の 2 が明記)。画像・HTML・SVG・Markdown・テキストは 'keep'
 * - 表の判定に要る「未保存か」は `ContentContext` で外から渡す(登録簿を stores に依存させない=panel-registry の `isEnabled` と同じ分担)
 * - tooltip の file:// は `decodeURIComponent` で復号した絶対パス(Finder の見せ方)。ssh は URI そのまま(契約9 の 3)
 */
import { describe, expect, test } from 'vitest';
import {
	CONTENT_KINDS,
	EMPTY_TAB_TITLE,
	closeConfirmOf,
	contentTitle,
	contentTooltip,
	documentUriOf,
	hiddenPolicyOf,
	isReplaceable,
	isTabContent,
	kindOf,
	sameContent,
	type ContentContext,
	type ContentKindDefinition,
	type TabContent,
} from './tab-content';
import { CJK } from '$lib/cjk.testkit';

const neverDirty: ContentContext = { isDirty: () => false };
const dirtyFor = (uri: string): ContentContext => ({ isDirty: (u) => u === uri });

const doc = (uri: string): TabContent => ({ kind: 'document', uri });
const EMPTY: TabContent = { kind: 'empty' };

// ---------------------------------------------------------------------------
// 契約16 の 1 — 表の形
// ---------------------------------------------------------------------------

describe('契約16 の 1: 中身の種類の登録簿は document と empty(と要件76 の terminal)の行で、各行が 6 つの決めごとを持つ', () => {
	// 要件76 段階1 で改めた(2026-12-01 由谷承認・要件92 契約16): 要件76 が terminal の行を足した(値は terminal-tab.acceptance.test.ts)。
	// 要件93 段階1 で改めた(2026-12-03 由谷承認・docs/requirements/req-93.md 契約1 の 1・AC-93-7): 要件93 が web の行を足した
	// (値は web-tab.acceptance.test.ts)。
	test('キーは document・empty・terminal・tmux・web(要件77 はここに行を足す)', () => {
		// 要件102 ステージ1 周回2 で改めた(2026-12-10 由谷承認 4): claude-attach の行を足す(値は claude-attach-tab.req102.acceptance.test.ts)。
		// 要件130 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-130.md 契約2 の 1・2): shortcuts の行を足す(値は shortcuts-tab.req130.acceptance.test.ts)。
		expect(Object.keys(CONTENT_KINDS).sort()).toEqual(['branches', 'claude-attach', 'document', 'empty', 'shortcuts', 'terminal', 'tmux', 'web']); // 要件95(2026-12-05 由谷承認): tmux・要件96(2026-12-06 要件側更新の承認 3): branches
	});

	test.each(Object.entries(CONTENT_KINDS))('%s の行は kind・title・tooltip・replaceable・onSplit・closeConfirm・whenHidden を持つ', (key, row) => {
		const def = row as ContentKindDefinition;
		expect(def.kind).toBe(key);
		expect(typeof def.title).toBe('function');
		expect(typeof def.tooltip).toBe('function');
		expect(typeof def.replaceable).toBe('function');
		expect(['same', 'empty']).toContain(def.onSplit);
		expect(typeof def.closeConfirm).toBe('function');
		expect(typeof def.whenHidden).toBe('function');
	});

	test('kindOf は中身の種類の行を返し、知らない種類は throw(表に無いものはタブに入れない)', () => {
		expect(kindOf(doc('file:///a/b.md')).kind).toBe('document');
		expect(kindOf(EMPTY).kind).toBe('empty');
		// 要件76 段階1 で改めた(2026-12-01 由谷承認・要件92 契約16): terminal は表に入ったので、知らない種類の例を agent(要件77・未登録)にする。
		expect(() => kindOf({ kind: 'agent' } as unknown as TabContent)).toThrow();
	});

	test('既定の複製の仕方(契約16 の 1「既定=同じものをもう 1 つ」)は両方 same', () => {
		expect(CONTENT_KINDS.document.onSplit).toBe('same');
		expect(CONTENT_KINDS.empty.onSplit).toBe('same');
	});
});

// ---------------------------------------------------------------------------
// 契約19 の 3 — 保存値の形の判定
// ---------------------------------------------------------------------------

describe('isTabContent: 復元の読み込みが中身を受け入れるか(契約19 の 3)', () => {
	test('document は uri が空でない文字列のときだけ', () => {
		expect(isTabContent({ kind: 'document', uri: 'file:///a/b.md' })).toBe(true);
		expect(isTabContent({ kind: 'document', uri: '' })).toBe(false);
		expect(isTabContent({ kind: 'document', uri: 42 })).toBe(false);
		expect(isTabContent({ kind: 'document' })).toBe(false);
	});

	test('empty は kind だけ', () => {
		expect(isTabContent({ kind: 'empty' })).toBe(true);
	});

	test('知らない kind・null・文字列・配列は受け入れない', () => {
		// 要件76 段階1 で改めた(2026-12-01 由谷承認・要件92 契約16): terminal は受け入れる種類になった(terminal-tab.acceptance.test.ts)。
		expect(isTabContent({ kind: 'agent', sessionId: 'x' })).toBe(false);
		expect(isTabContent(null)).toBe(false);
		expect(isTabContent('document')).toBe(false);
		expect(isTabContent(['document'])).toBe(false);
		expect(isTabContent({})).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// 契約9 の 1・3 — 見出しと説明
// ---------------------------------------------------------------------------

describe('契約9 の 1: 見出し=文書ならファイル名・空なら New Tab', () => {
	test('file:// の最後の区切りの後(パーセント復号)', () => {
		expect(contentTitle(doc('file:///Users/a/notes/plan.md'))).toBe('plan.md');
		expect(contentTitle(doc('file:///Users/a/my%20notes/plan%20two.md'))).toBe('plan two.md');
	});

	test('ssh の authority(user@host:port)は見出しに出ない', () => {
		expect(contentTitle(doc('ssh://user@host:2222/home/user/notes/plan.md'))).toBe('plan.md');
	});

	test('空のタブの見出しは EMPTY_TAB_TITLE=New Tab(英語)', () => {
		expect(EMPTY_TAB_TITLE).toBe('New Tab');
		expect(contentTitle(EMPTY)).toBe(EMPTY_TAB_TITLE);
		expect(CJK.test(EMPTY_TAB_TITLE)).toBe(false);
	});

	test('見出しは空にならない(URI が / で終わる・区切りの無い URI でも何かを返す)', () => {
		expect(contentTitle(doc('file:///a/notes/')).length).toBeGreaterThan(0);
		expect(contentTitle(doc('file:///')).length).toBeGreaterThan(0);
	});
});

describe('契約9 の 3: ポインタを載せるとフルパス(ssh なら URI)', () => {
	test('file:// は復号した絶対パス', () => {
		expect(contentTooltip(doc('file:///Users/a/notes/plan.md'))).toBe('/Users/a/notes/plan.md');
		expect(contentTooltip(doc('file:///Users/a/my%20notes/plan.md'))).toBe('/Users/a/my notes/plan.md');
	});

	test('ssh は URI そのまま', () => {
		const uri = 'ssh://user@host:2222/home/user/notes/plan.md';
		expect(contentTooltip(doc(uri))).toBe(uri);
	});

	test('空のタブは null(出さない)', () => {
		expect(contentTooltip(EMPTY)).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// 契約8 の 1・6 — 置き換えてよいか
// ---------------------------------------------------------------------------

describe('契約8 の 1・6: 置き換えてよいか=文書は未保存でないとき・空は常に', () => {
	test('未保存でない文書は置き換えてよい', () => {
		expect(isReplaceable(doc('file:///a/b.md'), neverDirty)).toBe(true);
	});

	test('未保存の文書は置き換えない(新しいタブで開く)', () => {
		expect(isReplaceable(doc('file:///a/b.md'), dirtyFor('file:///a/b.md'))).toBe(false);
		expect(isReplaceable(doc('file:///a/other.md'), dirtyFor('file:///a/b.md'))).toBe(true);
	});

	test('空のタブは常に置き換えてよい(未保存の判定は呼ばれない)', () => {
		let asked = 0;
		const ctx: ContentContext = {
			isDirty: () => {
				asked++;
				return true;
			},
		};
		expect(isReplaceable(EMPTY, ctx)).toBe(true);
		expect(asked).toBe(0);
	});
});

// ---------------------------------------------------------------------------
// 契約10 の 5 — 閉じるときの確認
// ---------------------------------------------------------------------------

describe('契約10 の 5・契約16: 閉じるときの確認は未保存の文書だけ', () => {
	test('未保存の文書 → unsaved', () => {
		expect(closeConfirmOf(doc('file:///a/b.md'), dirtyFor('file:///a/b.md'))).toBe('unsaved');
	});

	test('保存済みの文書・空のタブ → none', () => {
		expect(closeConfirmOf(doc('file:///a/b.md'), neverDirty)).toBe('none');
		expect(closeConfirmOf(EMPTY, dirtyFor('file:///a/b.md'))).toBe('none');
	});
});

// ---------------------------------------------------------------------------
// 契約14 の 2・3 — 表でないあいだ
// ---------------------------------------------------------------------------

describe('契約14 の 2・3((r) 確定): 3D・動画・音声・PDF は負荷を止め、ほかは描いたまま残す', () => {
	test.each(['file:///a/scene.stl', 'file:///a/part.3mf', 'file:///a/clip.mp4', 'file:///a/clip.mov', 'file:///a/song.wav', 'file:///a/song.mp3', 'file:///a/paper.pdf'])(
		'%s → suspend',
		(uri) => {
			expect(hiddenPolicyOf(doc(uri))).toBe('suspend');
		}
	);

	test.each(['file:///a/plan.md', 'file:///a/notes.txt', 'file:///a/photo.png', 'file:///a/logo.svg', 'file:///a/page.html', 'file:///a/main.ts'])(
		'%s → keep',
		(uri) => {
			expect(hiddenPolicyOf(doc(uri))).toBe('keep');
		}
	);

	test('空のタブ → keep', () => {
		expect(hiddenPolicyOf(EMPTY)).toBe('keep');
	});

	test('ssh の動画も suspend(種類は拡張子で決まる)', () => {
		expect(hiddenPolicyOf(doc('ssh://h/srv/clip.webm'))).toBe('suspend');
	});
});

// ---------------------------------------------------------------------------
// 補助 — URI の取り出しと同一性
// ---------------------------------------------------------------------------

describe('documentUriOf / sameContent', () => {
	test('documentUriOf は文書の URI、空は null', () => {
		expect(documentUriOf(doc('file:///a/b.md'))).toBe('file:///a/b.md');
		expect(documentUriOf(EMPTY)).toBeNull();
	});

	test('sameContent: 同じ URI の文書は同じ・違う URI は違う・空どうしは同じ・種類が違えば違う', () => {
		expect(sameContent(doc('file:///a/b.md'), doc('file:///a/b.md'))).toBe(true);
		expect(sameContent(doc('file:///a/b.md'), doc('file:///a/c.md'))).toBe(false);
		expect(sameContent(EMPTY, EMPTY)).toBe(true);
		expect(sameContent(EMPTY, doc('file:///a/b.md'))).toBe(false);
	});
});
