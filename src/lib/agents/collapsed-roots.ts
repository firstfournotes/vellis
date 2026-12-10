/**
 * The Agents window (req 94, contract 16 (t7)): the folded root groups, remembered across restarts.
 * A record is a list of (machine name, root path) pairs, null for Other, oldest first, kept as JSON under one key
 * of the window's Web Storage. Nothing of a session is kept (contract 12). The storage is handed in, so this file
 * never names the browser storage itself.
 */

/** The key of the record in the window's Web Storage. */
export const AGENTS_COLLAPSED_ROOTS_KEY = 'vellis.agents.collapsed-roots';
/** The most folded roots kept; the oldest go first. A root that no longer exists does no harm. */
export const MAX_COLLAPSED_ROOTS = 256;

/** One folded root: the machine's name and the root's path (null = Other). */
export type CollapsedRoot = [machine: string, root: string | null];

const isCollapsedRoot = (value: unknown): value is CollapsedRoot =>
	Array.isArray(value) &&
	value.length === 2 &&
	typeof value[0] === 'string' &&
	(typeof value[1] === 'string' || value[1] === null);

/** The newest MAX_COLLAPSED_ROOTS entries. */
const keepNewest = (list: CollapsedRoot[]): CollapsedRoot[] =>
	list.length > MAX_COLLAPSED_ROOTS ? list.slice(list.length - MAX_COLLAPSED_ROOTS) : list;

/** Reads the record. Nothing, a broken value or a storage that throws: empty. Ill-shaped entries are dropped. */
export function loadCollapsedRoots(storage: Pick<Storage, 'getItem'> | null | undefined): CollapsedRoot[] {
	if (!storage) return [];
	try {
		const raw = storage.getItem(AGENTS_COLLAPSED_ROOTS_KEY);
		if (raw === null) return [];
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return keepNewest(parsed.filter(isCollapsedRoot).map(([machine, root]) => [machine, root] as CollapsedRoot));
	} catch {
		return [];
	}
}

/** Writes the record. No storage, or a storage that throws: nothing happens. */
export function saveCollapsedRoots(storage: Pick<Storage, 'setItem'> | null | undefined, list: readonly CollapsedRoot[]): void {
	if (!storage) return;
	try {
		storage.setItem(AGENTS_COLLAPSED_ROOTS_KEY, JSON.stringify(keepNewest([...list])));
	} catch {
		// Full or refused: the roots stay folded for this run only.
	}
}

/** Whether the root of the machine is folded. */
export function isRootCollapsed(list: readonly CollapsedRoot[], machine: string, root: string | null): boolean {
	return list.some(([m, r]) => m === machine && r === root);
}

/** Folds an open root (appended as the newest) or opens a folded one. A new list; the input is not changed. */
export function toggleRootCollapsed(list: readonly CollapsedRoot[], machine: string, root: string | null): CollapsedRoot[] {
	if (isRootCollapsed(list, machine, root)) return list.filter(([m, r]) => !(m === machine && r === root));
	return keepNewest([...list, [machine, root]]);
}
