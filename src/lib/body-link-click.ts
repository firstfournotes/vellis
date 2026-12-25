/**
 * 本文のリンクの左クリックの計画(Issue #401)。閲覧面(Viewer.svelte の handleClick)と Markdown の面
 * (MarkdownEditor.svelte の navigate)が同じ関数で決める(要件74 (aa))。
 *
 * 開く集合は右クリック ▸ Open in New Tab(`openableLinkUri`=要件92 追補b)と同じで、`detectFileType` が binary の
 * ものだけ除く(HTML の表示=要件88 決定② と同じ)。外部 URL・`#…` は呼ぶ側が先に扱う(ここでは none)。
 * 同期の純関数(invoke も DOM も触らない)。実行は `openBodyLinkTarget`(src/lib/body-link-open.ts)と呼ぶ側の `workspace.openDocument`。
 */
import { openableLinkUri } from '$lib/context-menu';
import { detectFileType } from '$lib/file-type';

export type BodyLinkClickPlan =
	| { kind: 'none' }
	| { kind: 'new-window'; path: string }
	| { kind: 'open'; uri: string; how: 'replace' | 'new-tab' };

/**
 * - `openableLinkUri(href, docUri)` が null(空・`#…` だけ・外部 URL・file / ssh 以外のスキーム)なら none
 * - 解いた URI(`#` `?` を落とした後)が binary なら none(開こうとしない=alert も出さない)
 * - Shift = 新しい窓(Command と一緒でも Shift が勝つ)・Command = 新しいタブ・無印 = 今のタブを置き換える
 */
export function planBodyLinkClick(
	href: string | null | undefined,
	docUri: string,
	mods: { shift: boolean; meta: boolean }
): BodyLinkClickPlan {
	const uri = openableLinkUri(href, docUri);
	if (uri === null || detectFileType(uri) === 'binary') return { kind: 'none' };
	if (mods.shift) return { kind: 'new-window', path: uri };
	return { kind: 'open', uri, how: mods.meta ? 'new-tab' : 'replace' };
}
