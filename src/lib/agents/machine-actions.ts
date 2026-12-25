/**
 * Req 125 contract 1: what a machine's heading in the Agents window offers — the button(s) to the right of the heading
 * and the items of its right-click menu come from the same list (as req 124's root headings). Values and pure functions only.
 */
import type { MachineGroup } from './snapshot';

export const NEW_WINDOW_LABEL = 'New Window';
export const NEW_WINDOW_ICON = 'window';
/** The command New Window calls (Rust's AGENTS_NEW_WINDOW_COMMAND). */
export const AGENTS_NEW_WINDOW_COMMAND = 'agents_new_window';

export interface MachineHeadingAction {
	action: 'new-window';
	label: string;
	icon: string;
}

/** The actions of a machine's heading: New Window on every machine, in every state; a new array each time. */
export function machineHeadingActions(_machine: MachineGroup): MachineHeadingAction[] {
	return [{ action: 'new-window', label: NEW_WINDOW_LABEL, icon: NEW_WINDOW_ICON }];
}

/** The name read out for New Window: `New Window` on This Mac, `New Window on <host>` on a remote machine. */
export function newWindowLabel(machine: MachineGroup): string {
	return machine.remote === null ? NEW_WINDOW_LABEL : `${NEW_WINDOW_LABEL} on ${machine.name}`;
}
