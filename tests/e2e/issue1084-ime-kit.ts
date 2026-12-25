/**
 * Issue #1084: the Return that confirms the Japanese IME's conversion must do nothing in the field it was pressed in; the
 * next Return, with no marked text, does its work. The data of the rounds with the REAL IME (the driver's stage
 * `ime-bars-enter`) on the two bars of the #1034 gate — the same spec (tests/e2e/specs/issue1034-ime-gate.e2e.ts), the
 * same steps up to the marked text, then real Returns in the place of the Escapes. The judgements are the #1033 kit's
 * (returnStep / roundVerdict, the Machines sheet's Other host field): the bar takes the place of the sheet, its input the
 * place of the field, and what the bar's Return does (`barActed`) the place of the saved host.
 *
 *  (a) every Return the IME took that left marked text behind did nothing in the bar
 *  (b) the Return that ended the composition did nothing in the bar, was left to the IME (not defaultPrevented), and the
 *      input still holds the confirmed text — judged only when the page saw that Return
 *  (c) one more real Return with no marked text does the bar's work
 */
import type { FieldState } from './issue1033-ime-kit';
import { IME_BARS_SPEC, type BarState, type ImeBar } from './issue1034-ime-kit';

export { fieldLost, MAX_RETURNS, moreReturns, plainKeydown as plainReturnKeydown, returnStep, roundVerdict as returnVerdict, type ReturnStep } from './issue1033-ime-kit';

/** The gate's name in req74-report.jsonl. */
export const GATE_ENTER = 'issue1084';
/** The stage value of the driver (VELLIS_GATE_REQ74_STAGE=ime-bars-enter: alone, never part of `all`). */
export const IME_BARS_ENTER_STAGE = 'ime-bars-enter';
/** The spec the driver runs for the stage: the #1034 one (it reads the stage). */
export const IME_BARS_ENTER_SPEC = IME_BARS_SPEC;

/**
 * The document the find bar searches: what the IME may leave for "tesuto" (which one depends on the Mac's live
 * conversion), each on three lines, so that a Return can move to the next match. The spec writes it into the driver's
 * throwaway root.
 */
export const ENTER_DOC_FILE = 'issue1084.md';
export const ENTER_DOC_TEXT = `# Issue 1084\n\n${'テスト・てすと・Test・test・tesuto\n\n'.repeat(3)}`;

/** Where each bar shows what its Return did: the count of the find bar, the message of the Go To bar. */
export const BAR_RESULT: Readonly<Record<ImeBar['id'], string>> = {
	find: '[data-testid="find-bar"] [data-testid="find-count"]',
	goto: '[data-testid="go-to-bar"] [data-testid="go-to-message"]',
};

/**
 * Whether the bar's Return did its work, from BAR_RESULT's text: the find bar is no longer at the first match, the Go To
 * bar says something about the path (it is not in the root). null = it cannot be told (no result shown, or the find bar
 * has fewer than two matches to move between) — never to be read as "did nothing".
 */
export function barActed(id: ImeBar['id'], result: string | null): boolean | null {
	if (result === null) return null;
	if (id === 'goto') return result.trim() !== '';
	const m = /^(\d+) of (\d+)$/.exec(result.trim());
	return m && Number(m[2]) >= 2 ? Number(m[1]) !== 1 : null;
}

/** The bar read as the #1033 kit's FieldState (sheet = the bar, Other host = its input). */
export function barAsField(b: BarState): FieldState {
	return { sheet: b.open, add: b.value, focusInAdd: b.focusInInput, addable: null, problem: null, errors: [] };
}
