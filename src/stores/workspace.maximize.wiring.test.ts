/**
 * 要件92 第4段の受け入れテスト(docs/requirements/req-92.md 第4段「グループの最大化」・起案時判断 (af)(ag))—
 * **store の最大化の規則**(component プロジェクト・store(`workspace`)を直に動かす)。
 *
 * ## 確定契約(implementer はこれに従う=test-writer 決定 2026-12-04)
 * ```ts
 * // src/stores/workspace.svelte.ts
 * toggleMaximize(): void;      // = this.state = toggleMaximize(this.state)(純関数。グループが 1 つなら変わらない)
 * ```
 * - 最大化中に**フォーカスが別のグループへ移る**操作(focusGroup / focusGroupAt / focusNeighbor / 別のグループへ移す dropTab・
 *   moveTabToGroup・隠れたグループの文書を開く)や**木が変わる**操作(splitGroup / dropTab の edge / グループが閉じる)の後は、
 *   最大化が解けている(`maximizedGroup(workspace.state) === null`)。VS Code の Toggle Maximized Editor Group と同じ
 * - 最大化中に同じグループの中でタブを変える(activate / 新しいタブ / 文書を開く)→ 最大化のまま
 * - `load()` で入れた Workspace はそのまま(復元の読み捨ては workspace-persist 側= maximize.stage4.acceptance.test.ts)
 *
 * ## 照合 P2-1(rv-92-4-report §5・契約14 の 1・AC-92-11)で足した契約(test-writer 決定 2026-12-04)
 * ```ts
 * // src/stores/workspace.svelte.ts
 * setRestoreHandler(handler: ((tabIds: TabId[]) => void) | null): void;   // 最大化を解いたら呼ぶ受け口(ページが 1 つ登録する)
 * ```
 * - **控え**: 最大化に入る(maximized が無 → 有)直前、`this.#state` を差し替える**前**(DOM がまだ表のうち)に、フォーカス中でない
 *   全部のグループの**表のタブ**(`groups[g].active`)で `#onLeave(tabId)`(= `setLeaveHandler` の受け口=ページの `rememberTabView`)を呼ぶ。
 *   フォーカス中のグループの表のタブと、表でないタブ(hidden の面=scrollTop 0 を読んで控えを潰す)では呼ばない。
 *   `hideTabView`(playing → false)と `windowState.stashDraft()`(下書き)は呼ばない(離れるわけではない)
 * - **当て直し**: 最大化が解けた(有 → 無)**どの経路**(toggle・フォーカスの移動・木の変化=`settleMaximize` で外れる場合)でも、
 *   `this.#state` を差し替えた**後**に `setRestoreHandler` の受け口を、隠れていたグループの表のタブの id(=最大化していたグループ以外の
 *   グループの表のタブ)で 1 回呼ぶ。最大化に入るとき・最大化が変わらない差し替えでは呼ばない。解くときに `#onLeave` は呼ばない
 *   (display: none の面から 0 を読んで控えを潰すため)。受け口の中身(tick() の後に scrollTop だけ当てる)はページ側=
 *   scroll-restore.stage4.acceptance.test.ts(DOM の関数)と maximize-restore.page-wiring.acceptance.test.ts(登録の走査)
 *
 * ## 判断の記録(test-writer 2026-12-04・推奨で進めた)
 * - P2-1 の引き金は reviewer の推奨「ページの `$effect` で `maximizedGroup(workspace.state)` の null ↔ id を見る」でなく、store の
 *   `set state` の 1 か所で前後の `maximizedGroup` を比べて受け口(`setRestoreHandler`)を呼ぶ形にした。理由: (1) 解く経路が 3 つ
 *   (toggle・フォーカスの移動・木の変化)あり、全部が `set state` を通るので 1 か所で漏れなく拾える、(2) 控えの `#onLeave` と対にして
 *   同じ場所に置ける、(3) ページの effect は走査でしか確かめられないが、受け口は spy で経路ごとに機械判定できる(team-lead の
 *   「少なくとも 2 つの経路」)。ページの effect で実装すると本ファイルの当て直しの 6 件は赤のまま
 * - 控えは「フォーカス中でないグループの表のタブ」に限る(完全一致)。フォーカス中のタブも呼ぶ実装・表でないタブも呼ぶ実装は赤。
 *   後者は hidden の面の scrollTop 0 で控えを潰す実害がある。前者は害は無いが「離れる」の意味と合わないので reviewer の文のとおりに
 * - 当て直しの id の集合は「含む / 含まない」で見る(左の表のタブを含む・最大化していたグループの表のタブを含まない)。splitGroup で
 *   解けたときの新しいグループの空のタブを含めるかは縛らない(面が無いので当てても何も起きない)
 * - 「フォーカスが別のグループへ移る・木が変わる → 解く」は、store の `#transition`(と同期の形を変える操作)の 1 か所で
 *   `settle`(maximized が focused と違う・葉に無い → 外す)するのを推奨。純関数のそれぞれには持たせない(壊れにくい)。
 *   このテストは結果(state)だけを見るので、純関数側で解いてもよい
 * - 最大化中に Command + N で隠れたグループへフォーカスしたら、そのグループが見える(解けて全部見える)。
 *   「移った先を最大化し直す」案は、見えない操作になり戸惑うので取らない
 *
 * ## 実装前の見立て(赤の理由)
 * - `workspace.toggleMaximize` / `maximizedGroup` が無い → TypeError で全件赤
 * - P2-1(2026-12-04 追加): `toggleMaximize` は `maximized` の欄を替えるだけで `#onLeave` を呼ばない → 控えの 4 件が赤。
 *   `setRestoreHandler` が無い → 当て直しの 6 件が TypeError で赤
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { workspace } from './workspace.svelte';
import { windowState, type DocumentPayload } from './window-state.svelte';
import type { FileEditorHandle } from '../editor/file-editor';
import { contentHash } from '$lib/document-edit';
import * as groupTree from '$lib/layout/group-tree';
import { emptyWorkspace, type Workspace } from '$lib/layout/tabs';
import { leafOrder } from '$lib/layout/group-tree';

type EdgeSide = 'top' | 'bottom' | 'left' | 'right';
type Target = { kind: 'edge'; groupId: string; side: EdgeSide } | { kind: 'center'; groupId: string } | { kind: 'tabs'; groupId: string; index: number };
type StoreExt = {
	toggleMaximize(): void;
	dropTab(tabId: string, target: Target, copy?: boolean, open?: (uri: string) => Promise<DocumentPayload | null>): Promise<void>;
	setRestoreHandler(handler: ((tabIds: string[]) => void) | null): void;
};
const store = workspace as unknown as typeof workspace & StoreExt;
const maximizedGroup = (groupTree as unknown as { maximizedGroup: (ws: Workspace) => string | null }).maximizedGroup;

const ROOT = 'file:///Users/a/notes';
const A = `${ROOT}/a.md`;
const B = `${ROOT}/b.md`;
const C = `${ROOT}/c.md`;
const doc = (uri: string): DocumentPayload => ({ uri, content: `# ${uri}\n`, modified: 1 });
const open = async (uri: string) => doc(uri);

/** A | B(右=フォーカス)。 */
function twoColumns(): { left: string; right: string } {
	workspace.openDocument(doc(A), 'replace');
	const left = workspace.state.focused;
	workspace.splitGroup('right');
	const right = workspace.state.focused;
	workspace.openDocument(doc(B), 'replace');
	return { left, right };
}

const current = () => maximizedGroup(workspace.state);

/** 偽の面(workspace.move-dirty.wiring と同じ形)。 */
type FakeFace = FileEditorHandle & { setText(next: string): void };
function fakeFace(uri: string, base: string): FakeFace {
	let currentText = base;
	let savedBase = base;
	return {
		kind: 'text',
		uri,
		readOnly: false,
		get dirty() {
			return currentText !== savedBase;
		},
		conflict: false,
		notice: null,
		text: () => currentText,
		baseText: () => savedBase,
		expectedHash: () => contentHash(savedBase),
		markSaved(text: string) {
			savedBase = text;
			currentText = text;
		},
		applyFileChanged: () => 'apply',
		applyMerge(text: string, base: string) {
			currentText = text;
			savedBase = base;
		},
		keepMyEdits() {},
		useFileOnDisk() {},
		showSaveConflict() {},
		reset(content: string) {
			currentText = content;
			savedBase = content;
		},
		preparePrint: async () => undefined,
		setText(next: string) {
			currentText = next;
		},
	};
}

/** 下書きはテスト側で片付ける(workspace.move-dirty.wiring と同じ流儀)。 */
function dropAllDrafts() {
	for (const uri of Object.keys(windowState.drafts)) windowState.dropDraft(uri);
}

/** 受け口を外す(無い実装でも beforeEach が落ちないように)。 */
function clearHandlers() {
	workspace.setLeaveHandler(null);
	if (typeof store.setRestoreHandler === 'function') store.setRestoreHandler(null);
}

beforeEach(() => {
	windowState.clearDocument();
	windowState.fileEditor = null;
	dropAllDrafts();
	windowState.applyRoot(ROOT, [], false);
	workspace.load(emptyWorkspace());
	workspace.area = null;
	clearHandlers();
});

afterEach(() => {
	clearHandlers();
	windowState.fileEditor = null;
	windowState.clearDocument();
	dropAllDrafts();
	workspace.load(emptyWorkspace());
});

describe('(af) toggleMaximize: フォーカス中のグループを最大化 ⇄ 戻す', () => {
	it('2 グループで toggle → 右が最大化。もう一度 → 戻る。木は変わらない', () => {
		const { right } = twoColumns();
		const tree = workspace.state.tree;
		store.toggleMaximize();
		expect(current()).toBe(right);
		expect(workspace.state.tree).toEqual(tree);
		store.toggleMaximize();
		expect(current()).toBeNull();
		expect(workspace.state.tree).toEqual(tree);
	});
	it('1 グループ → 何も変わらない', () => {
		workspace.openDocument(doc(A), 'replace');
		const before = workspace.state;
		store.toggleMaximize();
		expect(current()).toBeNull();
		expect(workspace.state).toEqual(before);
	});
	it('最大化中に同じグループでタブを変える(新しいタブ・開く・activate)→ 最大化のまま', async () => {
		const { right } = twoColumns();
		store.toggleMaximize();
		workspace.openDocument(doc(C), 'new-tab');
		expect(current()).toBe(right);
		const b = workspace.state.groups[right].tabs[0];
		await workspace.activate(b, open);
		expect(current()).toBe(right);
		workspace.newEmptyTab();
		expect(current()).toBe(right);
	});
});

describe('最大化が解けるとき: フォーカスが別のグループへ・木が変わる', () => {
	it('focusGroup(左)→ 解ける(左が見える)', async () => {
		const { left } = twoColumns();
		store.toggleMaximize();
		await workspace.focusGroup(left, open);
		expect(workspace.state.focused).toBe(left);
		expect(current()).toBeNull();
	});
	it('focusGroupAt(1)・focusNeighbor("left")→ 解ける', async () => {
		twoColumns();
		store.toggleMaximize();
		await workspace.focusGroupAt(1, open);
		expect(current()).toBeNull();
		store.toggleMaximize();
		expect(current()).not.toBeNull();
		await workspace.focusNeighbor('right', open);
		expect(current()).toBeNull();
	});
	it('splitGroup("right")→ 解ける(新しいグループが見える)', () => {
		twoColumns();
		store.toggleMaximize();
		workspace.splitGroup('right');
		expect(leafOrder(workspace.state.tree)).toHaveLength(3);
		expect(current()).toBeNull();
	});
	it('最大化中のグループの唯一のタブを閉じる(グループが閉じる)→ 解ける', async () => {
		const { right } = twoColumns();
		store.toggleMaximize();
		const b = workspace.state.groups[right].active;
		await workspace.close([b], open);
		expect(leafOrder(workspace.state.tree)).toHaveLength(1);
		expect(current()).toBeNull();
	});
	it('moveTabToGroup で別のグループへ(フォーカスが移る)→ 解ける', async () => {
		const { left, right } = twoColumns();
		store.toggleMaximize();
		const b = workspace.state.groups[right].active;
		await workspace.moveTabToGroup(b, left, open);
		expect(current()).toBeNull();
	});
	it('dropTab の edge(木が変わる)→ 解ける', async () => {
		const { left, right } = twoColumns();
		workspace.openDocument(doc(C), 'new-tab'); // 右 [B, C]
		store.toggleMaximize();
		expect(current()).toBe(right);
		const c = workspace.state.groups[right].active;
		await store.dropTab(c, { kind: 'edge', groupId: left, side: 'bottom' }, false, open);
		expect(leafOrder(workspace.state.tree)).toHaveLength(3);
		expect(current()).toBeNull();
	});
	it('maximizedGroup が指すグループが無くなった形を load しても null(守り)', () => {
		twoColumns();
		store.toggleMaximize();
		const broken = { ...workspace.state, maximized: 'g999' } as Workspace;
		workspace.load(broken);
		expect(current()).toBeNull();
	});
});

// --- 照合 P2-1(契約14 の 1・AC-92-11): 最大化を解いても、隠れていたグループの表の文書のスクロール位置を失わない ------------------

/** 左 [A, C](表=C・A は表でない)| 右 [B](フォーカス)。 */
function twoColumnsLeftTwoTabs(): { left: string; right: string; leftActive: string; leftHidden: string; rightActive: string } {
	workspace.openDocument(doc(A), 'replace');
	const left = workspace.state.focused;
	const leftHidden = workspace.state.groups[left].active;
	workspace.openDocument(doc(C), 'new-tab');
	const leftActive = workspace.state.groups[left].active;
	expect(leftActive).not.toBe(leftHidden);
	workspace.splitGroup('right');
	const right = workspace.state.focused;
	workspace.openDocument(doc(B), 'replace');
	const rightActive = workspace.state.groups[right].active;
	return { left, right, leftActive, leftHidden, rightActive };
}

/** A | B | C(右端=フォーカス)。 */
function threeColumns(): string[] {
	workspace.openDocument(doc(A), 'replace');
	workspace.splitGroup('right');
	workspace.openDocument(doc(B), 'replace');
	workspace.splitGroup('right');
	workspace.openDocument(doc(C), 'replace');
	return leafOrder(workspace.state.tree);
}

const sorted = (ids: readonly string[]) => [...ids].sort();

describe('P2-1 控え: 最大化に入る直前に、ほかのグループの表のタブの view を控える(onLeave)。下書き・hide は走らない', () => {
	it('toggle(入る)で onLeave が、フォーカス中でないグループの表のタブだけで呼ばれる(表でないタブ・フォーカス中のタブでは呼ばれない)。呼ばれる時点では state はまだ最大化前', () => {
		const { right, leftActive } = twoColumnsLeftTwoTabs();
		const seenBefore: Array<string | null> = [];
		const onLeave = vi.fn((_tabId: string) => {
			seenBefore.push(current());
		});
		workspace.setLeaveHandler(onLeave);

		store.toggleMaximize();

		expect(current()).toBe(right);
		expect(onLeave.mock.calls.map((c) => c[0]), 'onLeave is called exactly for the shown tab of the hidden group').toEqual([leftActive]);
		expect(seenBefore, 'the DOM is still shown when the view is remembered (state not yet maximized)').toEqual([null]);
	});

	it('onLeave の中で控えた scrollTop が views に残る。playing は hide されない(true のまま)。フォーカス中の dirty な面の下書きは作られない', () => {
		const { leftActive, rightActive } = twoColumnsLeftTwoTabs();
		workspace.rememberView(leftActive, { playing: true });
		workspace.setLeaveHandler((tabId) => workspace.rememberView(tabId, { scrollTop: 123 }));
		const face = fakeFace(B, doc(B).content);
		windowState.fileEditor = face;
		face.setText(doc(B).content + 'my edit\n');
		expect(windowState.dirty).toBe(true);

		store.toggleMaximize();

		expect(workspace.views[leftActive]?.scrollTop).toBe(123);
		expect(workspace.views[leftActive]?.playing, 'hideTabView is not applied (the tab is still the shown one of its group)').toBe(true);
		expect(windowState.drafts[B], 'stashDraft is not called (the focused face stays)').toBeUndefined();
		expect(windowState.fileEditor).toBe(face);
		expect(workspace.views[rightActive]).toBeUndefined();
	});

	it('3 グループ: 隠れる 2 つのグループの表のタブで呼ばれ、フォーカス中のグループでは呼ばれない', () => {
		const [g1, g2, g3] = threeColumns();
		const onLeave = vi.fn();
		workspace.setLeaveHandler(onLeave);

		store.toggleMaximize();

		expect(current()).toBe(g3);
		expect(sorted(onLeave.mock.calls.map((c) => c[0] as string))).toEqual(sorted([workspace.state.groups[g1].active, workspace.state.groups[g2].active]));
	});

	it('解く(toggle)ときは onLeave を呼ばない(display: none の面から 0 を読んで控えを潰さない)。控えの scrollTop は残る', () => {
		const { leftActive } = twoColumnsLeftTwoTabs();
		const onLeave = vi.fn((tabId: string) => workspace.rememberView(tabId, { scrollTop: 123 }));
		workspace.setLeaveHandler(onLeave);
		store.toggleMaximize();
		expect(onLeave).toHaveBeenCalledTimes(1);

		store.toggleMaximize();

		expect(current()).toBeNull();
		expect(onLeave, 'leaving the maximized state remembers nothing (the hidden panes have no layout)').toHaveBeenCalledTimes(1);
		expect(workspace.views[leftActive]?.scrollTop).toBe(123);
	});
});

describe('P2-1 当て直し: 最大化が解けたら(どの経路でも)、setRestoreHandler の受け口が隠れていたグループの表のタブの id で呼ばれる', () => {
	/** 受け口を登録し、呼ばれた時点の maximizedGroup も記録する。 */
	function restoreSpy() {
		const seen: Array<string | null> = [];
		const spy = vi.fn((_ids: string[]) => {
			seen.push(current());
		});
		store.setRestoreHandler(spy);
		return { spy, seen, ids: () => spy.mock.calls.map((c) => c[0] as string[]) };
	}

	it('経路 1=toggle: 入るときは呼ばれない。解いたら 1 回、左の表のタブを含み・最大化していたグループの表のタブを含まない。呼ばれる時点で state は解けている', () => {
		const { leftActive, rightActive } = twoColumnsLeftTwoTabs();
		const { spy, seen, ids } = restoreSpy();

		store.toggleMaximize();
		expect(spy, 'entering maximize does not restore').not.toHaveBeenCalled();

		store.toggleMaximize();
		expect(spy).toHaveBeenCalledTimes(1);
		expect(ids()[0]).toContain(leftActive);
		expect(ids()[0]).not.toContain(rightActive);
		expect(seen, 'the handler runs after the state is un-maximized').toEqual([null]);
	});

	it('経路 2=フォーカスの移動(focusGroup 左): 解けて 1 回呼ばれ、左の表のタブを含む', async () => {
		const { left, leftActive, rightActive } = twoColumnsLeftTwoTabs();
		const { spy, seen, ids } = restoreSpy();
		store.toggleMaximize();

		await workspace.focusGroup(left, open);

		expect(current()).toBeNull();
		expect(spy).toHaveBeenCalledTimes(1);
		expect(ids()[0]).toContain(leftActive);
		expect(ids()[0]).not.toContain(rightActive);
		expect(seen).toEqual([null]);
	});

	it('経路 2b=focusNeighbor("left"): 解けて 1 回呼ばれる', async () => {
		const { leftActive } = twoColumnsLeftTwoTabs();
		const { spy, ids } = restoreSpy();
		store.toggleMaximize();

		await workspace.focusNeighbor('left', open);

		expect(current()).toBeNull();
		expect(spy).toHaveBeenCalledTimes(1);
		expect(ids()[0]).toContain(leftActive);
	});

	it('経路 3=木の変化(splitGroup 右): 解けて 1 回呼ばれ、左の表のタブを含み・最大化していたグループの表のタブを含まない', () => {
		const { leftActive, rightActive } = twoColumnsLeftTwoTabs();
		const { spy, ids } = restoreSpy();
		store.toggleMaximize();

		workspace.splitGroup('right');

		expect(leafOrder(workspace.state.tree)).toHaveLength(3);
		expect(current()).toBeNull();
		expect(spy).toHaveBeenCalledTimes(1);
		expect(ids()[0]).toContain(leftActive);
		expect(ids()[0]).not.toContain(rightActive);
	});

	it('経路 3b=木の変化(最大化中のグループの唯一のタブを閉じる → グループが閉じる): 1 回呼ばれ、左の表のタブだけ', async () => {
		const { leftActive, rightActive } = twoColumnsLeftTwoTabs();
		const { spy, ids } = restoreSpy();
		store.toggleMaximize();

		await workspace.close([rightActive], open);

		expect(leafOrder(workspace.state.tree)).toHaveLength(1);
		expect(current()).toBeNull();
		expect(spy).toHaveBeenCalledTimes(1);
		expect(ids()[0]).toEqual([leftActive]);
	});

	it('最大化が変わらない差し替え(最大化中に同じグループでタブを変える・最大化していないフォーカスの移動)では呼ばれない。null で外せる', async () => {
		const { left } = twoColumnsLeftTwoTabs();
		const { spy } = restoreSpy();

		await workspace.focusGroup(left, open);
		expect(spy, 'focus moves without maximize do not restore').not.toHaveBeenCalled();
		await workspace.focusNeighbor('right', open);

		store.toggleMaximize();
		workspace.openDocument(doc(A), 'new-tab');
		workspace.newEmptyTab();
		expect(current()).not.toBeNull();
		expect(spy, 'tab changes inside the maximized group keep it maximized and do not restore').not.toHaveBeenCalled();

		store.setRestoreHandler(null);
		store.toggleMaximize();
		expect(current()).toBeNull();
		expect(spy, 'a cleared handler is not called').not.toHaveBeenCalled();
	});
});
