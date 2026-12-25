/**
 * Req 124 contract 3: what a root's heading in the Agents window offers — the button(s) to the right of the heading
 * and the items of its right-click menu come from the same list, so an item added here shows in both.
 * Values and pure functions only.
 */
import type { RootGroup } from './snapshot';

export const SHOW_WINDOW_LABEL = 'Show Window';
export const SHOW_WINDOW_ICON = 'arrow-r';
/** Contract 2 no 1: the one faded line inside a group with a window and no agents. */
export const NO_AGENTS_LABEL = 'No agents';
/** The command Show Window calls (Rust's AGENTS_SHOW_ROOT_WINDOW_COMMAND). */
export const AGENTS_SHOW_ROOT_WINDOW_COMMAND = 'agents_show_root_window';

export interface RootHeadingAction {
	action: 'show-window';
	label: string;
	icon: string;
}

/** The actions of a root's heading: Show Window for a group with a window (never Other); a new array each time. */
export function rootHeadingActions(group: RootGroup): RootHeadingAction[] {
	const actions: RootHeadingAction[] = [];
	if (group.has_window === true && group.path !== null) {
		actions.push({ action: 'show-window', label: SHOW_WINDOW_LABEL, icon: SHOW_WINDOW_ICON });
	}
	return actions;
}
