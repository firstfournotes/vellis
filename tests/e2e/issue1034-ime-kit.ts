/**
 * Issue #1034: the Escape that cancels the Japanese IME's marked text (WebKit sends it after the compositionend, with
 * isComposing false and keyCode 229) must not close the receiver it was pressed in — the same fix as #1026 (the Machines
 * sheet), spread to the other receivers through the shared isImeKey (src/lib/ime-key.ts). The data of the device gate
 * with the REAL IME (tests/e2e/specs/issue1034-ime-gate.e2e.ts, the driver's stage `ime-bars`) on two representative
 * receivers: the find bar (Viewer) and the Go To bar (+page.svelte / GoToBar). Kept free of webdriver, like the #1026
 * kit, so that a unit test may try it on made-up inputs; nothing here talks to the app.
 *
 * One round = the bar opened by its menu event, its input focused by a real click, "tesuto" typed through the real IME
 * and left unconfirmed, then real Escapes ONE AT A TIME. The judgements are the #1026 kit's (escapeStep / roundVerdict):
 * the bar takes the place of the sheet, its input the place of the Filter (`barAsSheet`), there is no Dashboard.
 *
 *  (a) every Escape the IME took that left marked text behind (「テスト」→「てすと」) kept the bar open
 *  (b) the Escape that ended the composition (compositionend, no marked text left) kept the bar open — the Issue's Escape
 *  (c) one more real Escape with no marked text closes the bar
 */
import {
	compositionOpen,
	escapeStep,
	IME_ROMAJI,
	IME_ROUNDS,
	MAX_ESCAPES,
	moreEscapes,
	nonAscii,
	plainKeydown,
	restoreFailure,
	roundVerdict,
	type EscapeStep,
	type ImeRound,
	type PageInputEvent,
	type PageKeyEvent,
	type SheetState,
} from './issue1026-ime-kit';

export {
	compositionOpen,
	escapeStep,
	IME_ROMAJI,
	IME_ROUNDS,
	MAX_ESCAPES,
	moreEscapes,
	nonAscii,
	plainKeydown,
	restoreFailure,
	roundVerdict,
	type EscapeStep,
	type ImeRound,
	type PageInputEvent,
	type PageKeyEvent,
	type SheetState,
};

/** The gate's name in req74-report.jsonl. */
export const GATE = 'issue1034';
/** The stage value of the driver (VELLIS_GATE_REQ74_STAGE=ime-bars: alone, never part of `all`). */
export const IME_BARS_STAGE = 'ime-bars';
/** The spec the driver runs for the stage `ime-bars`. */
export const IME_BARS_SPEC = 'tests/e2e/specs/issue1034-ime-gate.e2e.ts';

export interface ImeBar {
	/** Unique; used in the it's title and the report rows. */
	id: 'find' | 'goto';
	what: string;
	/** The menu event that opens the bar (the same event the native menu item emits). */
	menuEvent: string;
	/** The bar (one in the page while it is open). */
	bar: string;
	/** Its text input (where the real click, the typing and the Escapes go). */
	input: string;
	/** The data-testid of the input, as the page hooks describe an event's target (`input[data-testid=<id>]`). */
	inputTestid: string;
	/** The button that closes the bar (tidy-up only, through the DOM; never what is judged). */
	close: string;
	/** The bar needs a document open in the window (the find bar searches the document; Go To does not). */
	needsDocument: boolean;
}

/** The two representative receivers (the find bar: Viewer.svelte's capture handler; Go To: +page.svelte's and GoToBar's). */
export const IME_BARS: readonly ImeBar[] = [
	{
		id: 'find',
		what: 'the find bar (Edit ▸ Find…, the Viewer of notes.md)',
		menuEvent: 'menu_find', // src/lib/find-in-document.ts MENU_FIND_EVENT
		bar: '[data-testid="find-bar"]',
		input: '[data-testid="find-bar"] [data-testid="find-input"]',
		inputTestid: 'find-input',
		close: '[data-testid="find-bar"] [data-testid="find-close"]',
		needsDocument: true,
	},
	{
		id: 'goto',
		what: 'the Go To bar (Go ▸ Go to Path…)',
		menuEvent: 'menu_go_to', // src/lib/go-to-path.ts MENU_GO_TO_EVENT
		bar: '[data-testid="go-to-bar"]',
		input: '[data-testid="go-to-bar"] [data-testid="go-to-input"]',
		inputTestid: 'go-to-input',
		close: '[data-testid="go-to-bar"] [data-testid="go-to-close"]',
		needsDocument: false,
	},
];

/** What the window shows of one bar, read right before / after an Escape. */
export interface BarState {
	/** Exactly one such bar is in the page. */
	open: boolean;
	/** Its input's value (the marked text included); null = no input in the page. */
	value: string | null;
	/** The focus is in its input. */
	focusInInput: boolean;
}

/** The bar read as the #1026 kit's SheetState (sheet = the bar, Filter = its input, no Dashboard). */
export function barAsSheet(b: BarState): SheetState {
	return { sheet: b.open, dashboard: false, filter: b.value, focusInFilter: b.focusInInput };
}

/** Every pair of a bar and an IME round, in the order the spec runs them. */
export function barRounds(): Array<{ bar: ImeBar; round: ImeRound; id: string }> {
	const out: Array<{ bar: ImeBar; round: ImeRound; id: string }> = [];
	for (const bar of IME_BARS) for (const round of IME_ROUNDS) out.push({ bar, round, id: `${bar.id}-${round.id}` });
	return out;
}
