/**
 * Issue #986: the colour of a state's symbol and label, as the name of a theme token (`--color-…`).
 * The one place that maps a state to its colour (the Agents window, and later 要件102's panel, use it).
 * A kind it does not know stays secondary, like idle and unknown.
 */
import type { RowStatus } from './snapshot';

const TOKEN_OF_KIND: ReadonlyMap<string, string> = new Map([
	['needs_permission', '--color-warning-text'],
	['needs_answer', '--color-warning-text'],
	['sign_in_required', '--color-warning-text'],
	['needs_you', '--color-warning-text'],
	['working', '--color-success-text'],
	['done', '--color-accent-text'],
	['error', '--color-danger-text'],
]);

export function statusColorToken(status: RowStatus): string {
	return TOKEN_OF_KIND.get(status.kind) ?? '--color-text-secondary';
}
