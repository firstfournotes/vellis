/**
 * パネルの登録簿(要件92 契約2・3)。サイド領域に置ける部品の表で、サイド領域はここに載っているパネルだけを描く。
 *
 * - 1 行 = 識別子(英小文字の綴り)・見出し(英語・大文字)・既定の置き場・既定で表示するか・(あれば)フラグ
 * - `marks` は開発用ビルドだけ(フラグ `ai_marks`=Issue 812)。フラグの判定は呼ぶ側が渡す(`legacyUi` と同じ分担)
 * - 中身の部品(Explorer / RecentFiles / FindInFolder / MarkList / Sessions のパネル)は `+page.svelte` が snippet で渡す
 *   (root・一覧・ハンドラを持つのはページ)。登録簿はデータだけを持つ
 * - View ▸ Panels のメニューの英語名(Explorer / Recent Files / Search / Marks / Sessions)は Rust の menu.rs が持つ(契約21)
 * - 要件111 契約1: 要件95 の tmux のパネルと要件102 の Agents のパネルは Sessions のパネル 1 つになった。前に控えた 2 つの置き場は
 *   side-layout.ts の migrateSessionsPanel が sessions に引き継ぐ
 */
import { AI_MARKS_FLAG } from '$lib/legacy-features';

export type Side = 'left' | 'right';
export type PanelId = 'explorer' | 'recent-files' | 'find-in-folder' | 'marks' | 'sessions';

export interface PanelDefinition {
	id: PanelId;
	/** 見出し(英語・大文字)。 */
	title: string;
	/** 既定の置き場。 */
	defaultSide: Side;
	/** 既定で表示するか。 */
	defaultVisible: boolean;
	/** このフラグが有効なときだけ登録簿に載る。 */
	flag?: string;
}

/** 契約3 の表(順もこの順)。 */
export const PANEL_TABLE: readonly PanelDefinition[] = Object.freeze([
	Object.freeze({ id: 'explorer', title: 'EXPLORER', defaultSide: 'left', defaultVisible: true }),
	Object.freeze({ id: 'recent-files', title: 'RECENT FILES', defaultSide: 'left', defaultVisible: true }),
	Object.freeze({ id: 'find-in-folder', title: 'SEARCH', defaultSide: 'left', defaultVisible: false }),
	Object.freeze({ id: 'marks', title: 'MARKS', defaultSide: 'right', defaultVisible: false, flag: AI_MARKS_FLAG }),
	// 要件111 契約1: tmux のセッションと tmux の外のエージェントのセッションの一覧(右・既定で表示・フラグなし)。
	Object.freeze({ id: 'sessions', title: 'SESSIONS', defaultSide: 'right', defaultVisible: true })
] as PanelDefinition[]);

/** PANEL_TABLE の id の列。 */
export const PANEL_IDS: readonly PanelId[] = Object.freeze(PANEL_TABLE.map((row) => row.id));

/**
 * 今のビルドで使える登録簿。flag の無い行はいつも、flag のある行は `isEnabled(flag)` が真のときだけ。
 * 順は PANEL_TABLE のまま。呼ぶたびに新しい配列と行を返す(表を書き換えさせない)。
 */
export function panelRegistry(isEnabled: (flag: string) => boolean): PanelDefinition[] {
	return PANEL_TABLE.filter((row) => row.flag === undefined || isEnabled(row.flag)).map((row) => ({ ...row }));
}

/** PANEL_IDS に載る文字列か(登録簿に無い識別子を捨てる材料=契約2)。 */
export function isPanelId(value: unknown): value is PanelId {
	return typeof value === 'string' && (PANEL_IDS as readonly string[]).includes(value);
}
