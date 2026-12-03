/**
 * ターミナルのタブのベルの印(要件76 契約10)。
 *
 * 表でない(=フォーカスが無い)ターミナルのタブが BEL を受けたら、そのタブの見出しに印を付ける。表になったら消す。
 * 印の集合は不変の Set として扱い、変わらないときは同じ参照を返す($state.raw の再描画を起こさない)。
 */
import type { TabId } from './tabs';

export type BellMarks = ReadonlySet<TabId>;

/** BEL を受けた。そのタブが表(activeTabId)なら何もしない(同じ参照)。表でなければ印を足す。 */
export function ringBell(marks: BellMarks, tabId: TabId, activeTabId: TabId): BellMarks {
	if (tabId === activeTabId || marks.has(tabId)) return marks;
	return new Set([...marks, tabId]);
}

/** そのタブが表になった → 印を消す。無ければ同じ参照。 */
export function clearBell(marks: BellMarks, tabId: TabId): BellMarks {
	if (!marks.has(tabId)) return marks;
	const next = new Set(marks);
	next.delete(tabId);
	return next;
}
