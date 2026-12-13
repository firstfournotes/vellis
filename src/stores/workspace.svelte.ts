/**
 * 窓の中央領域のタブとグループ(要件92 第2段・第3段a・設計記録 docs/layout-architecture.md §3)。
 *
 * 窓の Workspace(グループ・タブ・表のタブ=純データ)と、タブごとの表示の状態(TabViews)を runes で持つ。形を変える規則は
 * `$lib/layout/tabs` の純関数で、ここは「当てる」と「表のタブの文書を窓の状態(`windowState.currentDocument`)に合わせる」だけ。
 *
 * 第2段の作り(判断の記録=docs/requirements/req-92.md「実装の要点: 第2段」):
 * - 描く面(ビューア・編集面)は表のタブの 1 つだけ。`windowState.currentDocument` は「今のタブの文書」のまま残る
 *   (既存の配線はそのまま今のタブに効く=契約15)
 * - 表でないタブの文書は、最後に開いた中身をここに覚えておき(`documents`)、戻ったら窓の状態へ戻す。未保存の編集は
 *   離れる前に `windowState.stashDraft()` で下書きに残し、戻って面が置き直されたらページが面へ戻す
 * - タブを離れる直前にページの「表示の控え」(スクロール・検索・Raw Source・再生位置・倍率)を呼ぶ(`setLeaveHandler`)
 *
 * 第3段a(分割): 全部のグループが表のタブの中身を描く(TabContent)。`windowState.currentDocument` はフォーカス中のグループの
 * 表のタブの文書(契約15)。フォーカス中でないグループの文書は覚え(`documentOf`)から描く。フォーカスが別のグループへ移るときは、
 * 第2段のタブの切り替えと同じく元の表のタブを離れ(控え・下書き)、新しいフォーカスの表のタブの文書を窓の状態へ戻す。
 *
 * 第4段(ドラッグ&ドロップ・最大化): タブを落とす(`dropTab`)は Move to … と同じ `#transition` を通る(離れる=控え・下書き=契約20)。
 * ツリーのファイルを落とす(`dropDocument`)は openDocument と同じ手順。最大化((af))は Workspace の `maximized` の欄で、
 * Workspace を差し替えるたびに `settleMaximize` で決め直す(フォーカスが別のグループへ移る・グループの並びが変わる → 解く)。
 */
import {
	activeTab,
	activateTab as activateTabIn,
	moveTabToGroup as moveTabToGroupIn,
	planMoveTab,
	reorderTab as reorderTabIn,
	groupOfTabId,
	type GroupId,
	type MoveTabDirection,
	closeTabs as closeTabsIn,
	documentUris,
	emptyWorkspace,
	moveTab as moveTabIn,
	newEmptyTab as newEmptyTabIn,
	newTerminalTab as newTerminalTabIn,
	newWebTab as newWebTabIn,
	updateWebTab as updateWebTabIn,
	nextTab as nextTabIn,
	openDocument as openDocumentIn,
	previousTab as previousTabIn,
	type OpenHow,
	type TabId,
	type Workspace
} from '$lib/layout/tabs';
import {
	equalizeAround,
	focusGroup as focusGroupIn,
	focusGroupAt as focusGroupAtIn,
	focusNeighbor as focusNeighborIn,
	canSplit,
	maximizedGroup,
	settleMaximize,
	toggleMaximize as toggleMaximizeIn,
	resizeSplit as resizeSplitIn,
	splitGroup as splitGroupIn,
	type NeighborDirection,
	type Size,
	type SplitDirection,
	type TreePath
} from '$lib/layout/group-tree';
import { documentUriOf, type ContentContext } from '$lib/layout/tab-content';
import { dropDocument as dropDocumentIn, dropTab as dropTabIn, type GroupDropTarget } from '$lib/layout/drop';
import { newTmuxTab as newTmuxTabIn } from '$lib/layout/tmux-tabs';
import { newClaudeAttachTab as newClaudeAttachTabIn } from '$lib/layout/claude-attach-tabs';
import { openBranchesTab as openBranchesTabIn } from '$lib/layout/branches-tab';
import { forgetViews, hideTabView, rememberView as rememberViewIn, type TabView, type TabViews } from '$lib/layout/tab-view';
import { SvelteSet } from 'svelte/reactivity';
import { invoke } from '$lib/ipc';
import { openFileFailedMessage, openForDisplay } from '$lib/open-document';
import { planExternalChange } from '../editor/file-editor';
import { sharedDocuments } from '../editor/shared-document.svelte';
import { windowState, type DocumentPayload } from './window-state.svelte';

/** 表でないタブの文書を開き直す手段(既定=ツリーのクリックと同じ `openForDisplay`)。 */
export type OpenForTab = (uri: string) => Promise<DocumentPayload>;

class WorkspaceStore {
	#state = $state.raw<Workspace>(emptyWorkspace());

	/** 窓の Workspace(純データ。差し替えるだけで中は変えない)。 */
	get state(): Workspace {
		return this.#state;
	}

	/**
	 * 差し替える。最大化((af))はここで決め直す(フォーカスが別のグループへ・グループの並びが変わる → 解く)。
	 * 照合 P2-1(契約14 の 1): 隠れる(display: none)とスクロール位置が捨てられるので、最大化に入る直前に隠れるグループの表のタブの
	 * 表示を控え(`#onLeave`)、解けた直後に受け口(`setRestoreHandler`)へ隠れていたグループの表のタブを渡して当て直させる。
	 */
	set state(next: Workspace) {
		const prev = this.#state;
		const settled = settleMaximize(prev, next);
		const before = maximizedGroup(prev);
		const after = maximizedGroup(settled);
		if (before === null && after !== null) {
			// 入る: DOM がまだ表のうちに控える(離れるわけではないので下書き・hide は呼ばない)。
			for (const group of Object.values(prev.groups)) {
				if (group.id !== settled.focused) this.#onLeave?.(group.active);
			}
		}
		this.#state = settled;
		if (before !== null && after === null) {
			const ids = Object.values(settled.groups)
				.filter((group) => group.id !== before)
				.map((group) => group.active);
			this.#onRestore?.(ids);
		}
	}

	/** タブごとの表示の状態(契約14)。 */
	views = $state.raw<TabViews>({});

	/**
	 * 中央領域の大きさ(px。MainArea が ResizeObserver で入れる)。分割の可否(View ▸ Split …・右クリック)の判定に使う。
	 * null = 知らない(断らない)。
	 */
	area = $state<Size | null>(null);

	/**
	 * URI → 最後に表示した中身(表でないタブへ戻るときに窓の状態へ戻す・フォーカス中でないグループの TabContent が描く)。
	 * Map は runes にしないので、変えるたびに `#documentsVersion` を進めて読み手(documentOf)に知らせる。
	 */
	#documents = new Map<string, DocumentPayload>();
	#documentsVersion = $state(0);

	/**
	 * 外で消えた文書(契約13 の 1)。表でない間も覚えておき、戻ったら帯を出す。作り直された(file_changed)・開き直せたら消す。
	 * 要件92 第3段a: フォーカス中でない pane も自分の文書の帯を出すので、読み手に変化が届く集合にする(`isRemoved`)。
	 */
	#removed = new SvelteSet<string>();

	/** タブを離れる直前に呼ぶ(ページが DOM から表示の控えを取る)。 */
	#onLeave: ((tabId: TabId) => void) | null = null;

	/** 最大化が解けた直後に呼ぶ(ページが隠れていたグループのスクロール位置を当て直す=照合 P2-1)。 */
	#onRestore: ((tabIds: TabId[]) => void) | null = null;

	/** 未保存の判定(契約8 の 1・6)。 */
	readonly context: ContentContext = { isDirty: (uri) => windowState.isDirty(uri) };

	/** 今のタブの id。 */
	get activeTabId(): TabId {
		return activeTab(this.state).id;
	}

	/** 最大化が解けた直後の受け口(隠れていたグループの表のタブの id。ページが 1 つ登録する。null で外す)。 */
	setRestoreHandler(handler: ((tabIds: TabId[]) => void) | null): void {
		this.#onRestore = handler;
	}

	/** タブを離れる直前の受け口(ページが 1 つ登録する。null で外す)。 */
	setLeaveHandler(handler: ((tabId: TabId) => void) | null): void {
		this.#onLeave = handler;
	}

	/** Workspace を差し替える(reload の復元・テストの初期化)。覚えた中身と表示の状態は捨てる。 */
	load(ws: Workspace, views: TabViews = {}): void {
		this.state = ws;
		this.views = views;
		this.#documents.clear();
		this.#documentsVersion += 1;
		this.#removed.clear();
	}

	/** 覚えた文書(フォーカス中でないグループの TabContent が描く)。無ければ undefined。 */
	/** その文書のファイルが外で消えたか(契約13 の 1。フォーカス中でない pane の帯=要件92 第3段a)。 */
	isRemoved(uri: string): boolean {
		return this.#removed.has(uri);
	}

	documentOf(uri: string): DocumentPayload | undefined {
		void this.#documentsVersion;
		return this.#documents.get(uri);
	}

	/** 文書を覚える(TabContent が開き直した文書)。 */
	rememberDocument(doc: DocumentPayload): void {
		this.#setDocument(doc);
	}

	#setDocument(doc: DocumentPayload): void {
		if (this.#documents.get(doc.uri) === doc) return;
		this.#documents.set(doc.uri, doc);
		this.#documentsVersion += 1;
	}

	#forgetDocument(uri: string): void {
		if (!this.#documents.delete(uri)) return;
		this.#documentsVersion += 1;
	}

	/** タブの表示の状態を部分更新する。 */
	rememberView(tabId: TabId, patch: Partial<TabView>): void {
		this.views = rememberViewIn(this.views, tabId, patch);
	}

	/**
	 * 開いた文書をフォーカス中のグループに(契約8 の 1・2)。`how`='replace'(クリック)/ 'new-tab'(Command + クリック)。
	 * 同じ URI のタブがあれば表にするだけ。表のタブの文書を `windowState.currentDocument` に合わせる。返り値は表になったタブ。
	 */
	openDocument(doc: DocumentPayload, how: OpenHow): TabId {
		const before = this.activeTabId;
		const result = openDocumentIn(this.state, doc.uri, how, this.context, this.area);
		if (result.tabId !== before) this.#leave(before);
		this.#setDocument(doc);
		// 読めた=ファイルはある。
		this.#removed.delete(doc.uri);
		this.state = result.workspace;
		windowState.setDocument(doc);
		this.#restoreRemovedMark(doc.uri);
		return result.tabId;
	}

	/**
	 * 窓の状態に直接入った文書を今のタブに合わせる(未保存の確認を済ませてから `windowState.setDocument` で開く経路=
	 * File ▸ Open…・Go to Path・Dashboard・Save As…・HTML のリンク・起動時の文書)。その文書のタブがあれば表にし、
	 * 無ければ今のタブの中身を置き換える(確認で始末が済んでいるので、未保存を理由に新しいタブへ逃がさない)。
	 * 今のタブがその文書なら覚えた中身を差し替えるだけ。
	 */
	adopt(doc: DocumentPayload): void {
		this.#setDocument(doc);
		const tab = activeTab(this.state);
		if (tab.content.kind === 'document' && tab.content.uri === doc.uri) return;
		this.state = openDocumentIn(this.state, doc.uri, 'replace', { isDirty: () => false }).workspace;
	}

	/** 契約17 の 2: 空のタブを今のタブの右隣に作って表にする。 */
	newEmptyTab(): TabId {
		this.#leave(this.activeTabId);
		const { workspace, tabId } = newEmptyTabIn(this.state);
		this.state = workspace;
		windowState.clearDocument();
		return tabId;
	}

	/**
	 * 要件76 読み替え 3(File ▸ New Terminal Tab): ターミナルのタブを今のタブの右隣に作って表にする(今のタブが空なら置き換える)。
	 * 表のタブは文書でなくなるので、窓の今の文書を外す。
	 */
	newTerminalTab(): TabId {
		this.#leave(this.activeTabId);
		const { workspace, tabId } = newTerminalTabIn(this.state);
		this.state = workspace;
		windowState.clearDocument();
		return tabId;
	}

	/**
	 * 要件76 ステージ2(AC-76-33): ツリーのフォルダの右クリック Open in Terminal。そのフォルダ(URI のまま)を持った
	 * ターミナルのタブを今のタブの右隣に作って表にする(今のタブが空なら置き換える)。root の配下かは Rust が確かめる。
	 */
	openInTerminal(folder: string): TabId {
		this.#leave(this.activeTabId);
		const { workspace, tabId } = newTerminalTabIn(this.state, folder);
		this.state = workspace;
		windowState.clearDocument();
		return tabId;
	}

	/**
	 * 要件95 契約6 の 1: tmux のタブを今のタブの右隣に作って表にする(今のタブが空なら置き換える)。表のタブは文書でなくなるので、
	 * 窓の今の文書を外す。
	 */
	newTmuxTab(session: string): TabId {
		this.#leave(this.activeTabId);
		const { workspace, tabId } = newTmuxTabIn(this.state, session);
		this.state = workspace;
		windowState.clearDocument();
		return tabId;
	}

	/**
	 * 要件98 契約14: newTmuxTab の SSH のマシンの版。そのマシン(`host`)のセッションに ssh で attach する tmux のタブを作る。
	 */
	newRemoteTmuxTab(session: string, host: string): TabId {
		this.#leave(this.activeTabId);
		const { workspace, tabId } = newTmuxTabIn(this.state, session, host);
		this.state = workspace;
		windowState.clearDocument();
		return tabId;
	}

	/**
	 * 要件102 契約7 の 3: Claude Code の background のセッション(`claude agents --json` の id)につなぐタブを今のタブの右隣に作って表にする
	 * (今のタブが空なら置き換える)。表のタブは文書でなくなるので、窓の今の文書を外す(newTmuxTab と同じ)。
	 */
	newClaudeAttachTab(sessionId: string, name: string): TabId {
		this.#leave(this.activeTabId);
		const { workspace, tabId } = newClaudeAttachTabIn(this.state, sessionId, name);
		this.state = workspace;
		windowState.clearDocument();
		return tabId;
	}

	/**
	 * 要件96 契約1 の 1(View ▸ Branches): この窓のブランチのツリーのタブを表にする。無ければ今のタブの右隣に作る(今のタブが空なら
	 * 置き換える)。表のタブは文書でなくなるので、窓の今の文書を外す。既に表なら何もしない。
	 */
	openBranchesTab(): TabId {
		const before = this.activeTabId;
		const { workspace, tabId } = openBranchesTabIn(this.state);
		if (tabId === before && workspace === this.state) return tabId;
		this.#leave(before);
		this.state = workspace;
		windowState.clearDocument();
		return tabId;
	}

	/** 要件93 契約2 の 6: Web のタブを今のタブの右隣に作って表にする(文書の表示は外す)。 */
	newWebTab(url: string): TabId {
		this.#leave(this.activeTabId);
		const { workspace, tabId } = newWebTabIn(this.state, url);
		this.state = workspace;
		windowState.clearDocument();
		return tabId;
	}

	/** 要件93 契約9 の 1・4: Web のタブの URL・タイトルの変化(Rust の web_tab_state)。 */
	updateWebTab(tabId: TabId, url: string, title: string | undefined): void {
		this.state = updateWebTabIn(this.state, tabId, url, title);
	}

	/** タブのクリック・Previous / Next(契約7 の 4)。表のタブの文書を窓の状態へ戻す。 */
	async activate(tabId: TabId, open: OpenForTab = openForDisplay): Promise<void> {
		const before = this.activeTabId;
		if (tabId === before || !this.state.tabs[tabId]) return;
		this.#leave(before);
		this.state = activateTabIn(this.state, tabId);
		await this.#showActive(open);
	}

	/** Window ▸ Show Next Tab・Control + Tab(契約7 の 4。端で巡る)。 */
	async nextTab(open: OpenForTab = openForDisplay): Promise<void> {
		await this.activate(activeTab(nextTabIn(this.state)).id, open);
	}

	/** Window ▸ Show Previous Tab・Control + Shift + Tab。 */
	async previousTab(open: OpenForTab = openForDisplay): Promise<void> {
		await this.activate(activeTab(previousTabIn(this.state)).id, open);
	}

	/** 契約7 の 5: Move Left / Move Right。 */
	moveTab(tabId: TabId, delta: -1 | 1): void {
		this.state = moveTabIn(this.state, tabId, delta);
	}

	/**
	 * 閉じる(契約10 の 1・4)。未保存の確認は呼ぶ側が先に済ませる(documentsNeedingConfirmation)。どのタブも表示しなくなった
	 * 文書の下書きと覚えた中身は捨てる。表のタブが変わったら、新しい表のタブの文書を窓の状態へ戻す。
	 */
	async close(tabIds: TabId[], open: OpenForTab = openForDisplay): Promise<void> {
		const before = this.activeTabId;
		const next = closeTabsIn(this.state, tabIds);
		if (next === this.state) return;
		const remaining = new Set(documentUris(next));
		const beforeStillOpen = next.tabs[before] !== undefined;
		if (beforeStillOpen && activeTab(next).id !== before) this.#leave(before);
		for (const id of tabIds) {
			const uri = documentUriOf(this.state.tabs[id]?.content ?? { kind: 'empty' });
			if (uri === null || remaining.has(uri)) continue;
			windowState.dropDraft(uri);
			this.#forgetDocument(uri);
			this.#removed.delete(uri);
		}
		this.views = forgetViews(this.views, Object.keys(next.tabs));
		this.state = next;
		if (activeTab(next).id !== before) await this.#showActive(open);
	}

	// --- 第3段a: 分割・フォーカス・グループ間の移動・並べ替え ---------------------------------

	/**
	 * 契約11 の 1・2: フォーカス中のグループを割り、新しいグループ(空のタブ)をフォーカスする。最小の大きさを割るなら
	 * (canSplit が偽)何もせず null。新しいタブは空なので、窓の今の文書を外す。
	 */
	splitGroup(direction: SplitDirection): TabId | null {
		if (!canSplit(this.state, this.state.focused, direction, this.area)) return null;
		this.#leave(this.activeTabId);
		const { workspace, tabId } = splitGroupIn(this.state, this.state.focused, direction);
		this.state = workspace;
		windowState.clearDocument();
		return tabId;
	}

	/** 契約11 の 6: グループのクリック。そのグループの表のタブの文書を窓の状態へ。 */
	async focusGroup(groupId: GroupId, open: OpenForTab = openForDisplay): Promise<void> {
		await this.#transition(focusGroupIn(this.state, groupId), open);
	}

	/** 契約11 の 6: Command + N(左上から数えた N 番目)。 */
	async focusGroupAt(n: number, open: OpenForTab = openForDisplay): Promise<void> {
		await this.#transition(focusGroupAtIn(this.state, n), open);
	}

	/** 契約11 の 6: Option + Command + 矢印(その向きの隣)。 */
	async focusNeighbor(direction: NeighborDirection, open: OpenForTab = openForDisplay): Promise<void> {
		await this.#transition(focusNeighborIn(this.state, direction), open);
	}

	/** 契約11 の 5 Move to Group N(右クリック)。 */
	async moveTabToGroup(tabId: TabId, groupId: GroupId, open: OpenForTab = openForDisplay): Promise<void> {
		await this.#transition(moveTabToGroupIn(this.state, tabId, groupId), open);
	}

	/** 契約11 の 5 Move to Right / Below Group((z) 隣が無ければ割る)。移せないなら何もしない。 */
	async moveTabTo(tabId: TabId, direction: MoveTabDirection, open: OpenForTab = openForDisplay): Promise<void> {
		const plan = planMoveTab(this.state, tabId, direction, this.area);
		if (plan === null) return;
		await this.#transition(plan.workspace, open);
	}

	/** 契約7 の 5: タブのドラッグ(同じグループの中)。 */
	reorderTab(tabId: TabId, toIndex: number): void {
		this.state = reorderTabIn(this.state, tabId, toIndex);
	}

	// --- 第4段: ドラッグ&ドロップ・最大化 ---------------------------------------------------

	/**
	 * 契約11 の 5【第4段】: タブを落とす(別のグループのリスト・中央・端=割って移す・同じグループのリスト=並べ替え)。
	 * copy = (ai) Option で複製。Move to … と同じく `#transition` で、今のタブが離れる・所属が変わるときは控えと下書きを残す(契約20)。
	 */
	async dropTab(tabId: TabId, target: GroupDropTarget, copy = false, open: OpenForTab = openForDisplay): Promise<void> {
		await this.#transition(dropTabIn(this.state, tabId, target, { copy, area: this.area }), open);
	}

	/**
	 * (ah) ツリーのファイルを落とす(開いた文書を渡す)。openDocument と同じく、表のタブが変われば前のタブを離れ(控え・下書き)、
	 * 文書を覚えて窓の今の文書にする。返り値は表になったタブ。
	 */
	dropDocument(doc: DocumentPayload, target: GroupDropTarget): TabId {
		const before = this.activeTabId;
		const result = dropDocumentIn(this.state, doc.uri, target, this.context, this.area);
		if (result.workspace === this.state) return before;
		if (result.tabId !== before) this.#leave(before);
		const focusMoved = result.workspace.focused !== this.state.focused;
		this.#setDocument(doc);
		this.#removed.delete(doc.uri);
		this.state = result.workspace;
		if (focusMoved) windowState.selectedTreeUri = null;
		windowState.setDocument(doc);
		this.#restoreRemovedMark(doc.uri);
		return result.tabId;
	}

	/** (af)(ag) フォーカス中のグループを最大化 ⇄ 戻す(グループが 1 つなら何もしない)。 */
	toggleMaximize(): void {
		this.state = toggleMaximizeIn(this.state);
	}

	/** 契約11 の 4: 境目のドラッグ(px の差分)。 */
	resizeSplit(path: TreePath, index: number, deltaPx: number, nodePx: number): void {
		this.state = resizeSplitIn(this.state, path, index, deltaPx, nodePx);
	}

	/** 契約11 の 4: 境目のダブルクリック(両隣を等分)。 */
	equalizeSplit(path: TreePath, index: number): void {
		this.state = equalizeAround(this.state, path, index);
	}

	/**
	 * Workspace を差し替え、フォーカス中のグループの表のタブが変わったら、元のタブを離れて(控え・下書き)新しい表のタブの文書を
	 * 窓の状態へ戻す。(ab) Explorer の選択はフォーカス中のグループの今のタブのファイル(フォルダの行の選択は解く)。
	 */
	async #transition(next: Workspace, open: OpenForTab): Promise<void> {
		if (next === this.state) return;
		const before = this.activeTabId;
		const focusMoved = next.focused !== this.state.focused;
		const changed = activeTab(next).id !== before;
		// 今のタブが別のグループへ移る(Move to … ・(z) 割って移す)ときも、そのタブの面は作り直されるので「離れる」
		// (表示の控え・未保存の下書き=要件92 第3段a 照合 P1-1・P3-5)。
		const regrouped = !changed && groupOfTabId(next, before) !== groupOfTabId(this.state, before);
		if ((changed || regrouped) && next.tabs[before] !== undefined) this.#leave(before);
		const remaining = new Set(documentUris(next));
		for (const id of Object.keys(this.state.tabs)) {
			if (next.tabs[id] !== undefined) continue;
			const uri = documentUriOf(this.state.tabs[id].content);
			if (uri === null || remaining.has(uri)) continue;
			windowState.dropDraft(uri);
			this.#forgetDocument(uri);
			this.#removed.delete(uri);
		}
		this.views = forgetViews(this.views, Object.keys(next.tabs));
		this.state = next;
		if (focusMoved) windowState.selectedTreeUri = null;
		if (changed) await this.#showActive(open);
	}

	/**
	 * 表でないタブの文書の `file_changed`(Rust は窓のタブの URI の集合を監視する=AC-92-19)。覚えた中身を差し替え、
	 * 未保存の下書きがあれば面と同じ規則(要件#74 契約12・13)で取り込む: 重ならなければマージ・重なれば下書きはそのまま
	 * (戻って保存すると照合の衝突=重なりの帯)。
	 */
	applyBackgroundFileChanged(payload: DocumentPayload): void {
		// 要件92 第3段b: 表でない文書のタブも面を描いたまま(フォーカス中でない pane も)。面があれば、その文書(主の面)に当てる
		// (取り込み・マージ・衝突の帯は文書のもの)。同じ内容が窓の今の文書の口から届き直しても、面はエコーとして捨てる。
		sharedDocuments.applyFileChanged(payload);
		const draft = windowState.drafts[payload.uri];
		if (draft) {
			const plan = planExternalChange({ base: draft.base, current: draft.text, incoming: payload.content, dirty: true });
			if (plan.kind === 'same') windowState.dropDraft(payload.uri);
			else if (plan.kind === 'merged') {
				if (plan.text === payload.content) windowState.dropDraft(payload.uri);
				else windowState.putDraft(payload.uri, { ...draft, text: plan.text, base: payload.content, externalRemoved: false });
			}
		}
		if (this.#documents.has(payload.uri) || draft) this.#setDocument(payload);
		this.#removed.delete(payload.uri);
	}

	/**
	 * 表でないタブの文書の `file_removed`(契約13 の 1)。タブは閉じず、覚えた中身も下書きも残して印を付ける
	 * (戻ると「file was removed」の帯が出て、Save で書き直すか Close で閉じる)。
	 */
	applyBackgroundFileRemoved(uri: string): void {
		const draft = windowState.drafts[uri];
		if (draft) windowState.putDraft(uri, { ...draft, externalRemoved: true });
		this.#removed.add(uri);
	}

	/** 今のタブの文書が窓に入っていなければ入れる(reload の復元の後)。 */
	async showActive(open: OpenForTab = openForDisplay): Promise<void> {
		await this.#showActive(open);
	}

	/**
	 * Rust の窓の文書セッションを、今のタブの URI の集合に合わせる(AC-92-19。外すだけで開かない)。集合が変わったときは
	 * ページの effect が呼ぶ。ここは開き終わりの合わせ直し用(失敗は監視が少し残るだけなので知らせない)。
	 */
	retainDocuments(): void {
		const uris = documentUris(this.state);
		invoke('retain_documents', { uris }).catch((err) => console.warn('[tabs] retain_documents failed:', err));
	}

	/** 離れる: 表示の控え → 表でない間は再生しない(契約14 の 2)→ 未保存の下書き → 最後の中身を覚える。 */
	#leave(tabId: TabId): void {
		try {
			this.#onLeave?.(tabId);
		} catch (err) {
			console.error('[workspace] could not remember the tab view:', err);
		}
		this.views = hideTabView(this.views, tabId);
		windowState.stashDraft();
		const doc = windowState.currentDocument;
		if (doc) {
			this.#setDocument(doc);
			if (windowState.externalRemoved) this.#removed.add(doc.uri);
		}
	}

	/** 表のタブの文書を窓の状態へ。覚えていなければ開き直す(開けなければ要件#71 の alert で、タブは残す)。 */
	async #showActive(open: OpenForTab): Promise<void> {
		const tab = activeTab(this.state);
		if (tab.content.kind !== 'document') {
			windowState.clearDocument();
			return;
		}
		const uri = tab.content.uri;
		if (windowState.currentDocument?.uri === uri) return;
		const cached = this.#documents.get(uri);
		if (cached) {
			windowState.setDocument(cached);
			this.#restoreRemovedMark(uri);
			return;
		}
		windowState.clearDocument();
		let doc: DocumentPayload;
		try {
			doc = await open(uri);
		} catch (err) {
			if (this.activeTabId === tab.id) alert(openFileFailedMessage(err));
			return;
		}
		// Rust は開けた文書を窓の集合に足すだけなので、読んでいる間にそのタブが閉じられていると監視が残る。開き終わりにも
		// 今のタブの URI の集合を渡して合わせる(AC-92-19)。
		this.retainDocuments();
		// 読んでいる間に別のタブへ移った・閉じた(覚えておけば、そのタブを描くグループが使える)。
		this.#setDocument(doc);
		if (this.activeTabId !== tab.id) return;
		windowState.setDocument(doc);
		this.#restoreRemovedMark(uri);
	}

	/** 表でない間に覚えた「外で消えた」印(要件#48 追補g・契約13 の 1)を窓の状態へ戻す。 */
	#restoreRemovedMark(uri: string): void {
		if (this.#removed.has(uri) || windowState.drafts[uri]?.externalRemoved) windowState.externalRemoved = true;
	}
}

export const workspace = new WorkspaceStore();
