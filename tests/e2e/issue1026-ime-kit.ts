/**
 * Issue #1026 (the trial of Issue #1001): the Japanese IME's marked text cancelled with Escape in the Machines sheet's
 * Filter must not close the sheet — 由谷 2026-12-13「SSH Machines で「テスト」と入力して(確定前)-> Escape -> 「てすと」->
 * Escape -> シートが閉じるです」. The data and the judgements of the device gate, kept free of webdriver so that the unit test
 * (src/lib/issue1026-ime-gate.acceptance.test.ts) can try the judgements on made-up inputs. The spec
 * (tests/e2e/specs/issue1026-ime-gate.e2e.ts) reads the page and hands it over; nothing here talks to the app.
 *
 * One round = the sheet opened by File ▸ SSH Machines…'s event, the Filter focused by a real click, "tesuto" typed
 * through the real IME and left unconfirmed, then real Escapes ONE AT A TIME. After each Escape the spec reads what the
 * page saw (keydown / keyup / composition events) and the sheet (open? the Filter's value?), and `escapeStep` makes one
 * step of it. `roundVerdict` then says:
 *
 *  (a) every Escape that the IME took and that left marked text behind (「テスト」→「てすと」) kept the sheet open
 *  (b) the Escape that ended the composition (a compositionend came with it, no marked text left) kept the sheet open —
 *      the Escape of the Issue
 *
 * and the spec sends one more real Escape, with no marked text: (c) it closes the sheet.
 *
 * How many Escapes the IME needs depends on the Mac (live conversion on: 「テスト」 at once, two Escapes; off: 「てすと」,
 * one Escape; after a Space the candidates may take one more), so nothing here counts on a number: a step is told by
 * whether the composition was open before it and after it. "Open" is the 824 kit's `compositionOpen` (the last
 * composition event is not a compositionend).
 */
import { compositionOpen, nonAscii, restoreFailure, type PageEvent } from './issue824-ime-kit';

export { compositionOpen, nonAscii, restoreFailure };

/** The gate's name in req74-report.jsonl. */
export const GATE = 'issue1026';
/** The stage value of the driver (VELLIS_GATE_REQ74_STAGE=ime-sheet: alone, never part of `all`). */
export const IME_SHEET_STAGE = 'ime-sheet';
/** The spec the driver runs for the stage `ime-sheet`. */
export const IME_SHEET_SPEC = 'tests/e2e/specs/issue1026-ime-gate.e2e.ts';
/** What is typed through the IME (Kotoeri Romaji: てすと; with live conversion テスト). Never confirmed. */
export const IME_ROMAJI = 'tesuto';
/** The most real Escapes sent while the composition stays open (then the round is the environment's, not judged). */
export const MAX_ESCAPES = 5;

export interface ImeRound {
	/** Unique; used in the it's title and the report rows. */
	id: string;
	/** A Space after the typing (the driver's `convert`): the conversion without live conversion, the candidates with it. */
	convert: boolean;
	what: string;
}
/** Both rounds are always run and recorded: which of them shows 「テスト」 depends on the Mac's live conversion. */
export const IME_ROUNDS: readonly ImeRound[] = [
	{ id: 'typed', convert: false, what: `"${IME_ROMAJI}" typed and left unconfirmed (no Space)` },
	{ id: 'converted', convert: true, what: `"${IME_ROMAJI}" typed, then a Space, left unconfirmed` },
];

/** A keydown / keyup the page saw (window, capture phase). `at` = ms (performance.timeOrigin + performance.now()). */
export interface PageKeyEvent {
	type: 'keydown' | 'keyup';
	key: string;
	code: string;
	keyCode: number;
	isComposing: boolean;
	at: number;
	target: string;
}
/** A composition event (or a beforeinput, `type` = its inputType) the page saw. */
export interface PageInputEvent extends PageEvent {
	data: string | null;
	target: string;
}
/** What the window shows, read right before / after an Escape. */
export interface SheetState {
	/** Exactly one Machines sheet is in the page. */
	sheet: boolean;
	/** The Dashboard is shown (behind the sheet). */
	dashboard: boolean;
	/** The Filter's value (the marked text included); null = no Filter in the page. */
	filter: string | null;
	/** The focus is in the Filter. */
	focusInFilter: boolean;
}

export interface EscapeKeydown {
	key: string;
	keyCode: number;
	isComposing: boolean;
	/** This keydown − the step's last compositionend, ms (positive = the keydown came after it); null = no compositionend in the step. */
	after_compositionend_ms: number | null;
}
export interface EscapeStep {
	/** 1, 2, … in the round. */
	n: number;
	/** Marked text was open before the Escape (the IME takes the key). */
	open_before: boolean;
	/** Marked text is still open after it (it only went back a stage: 「テスト」→「てすと」, or closed the candidates). */
	open_after: boolean;
	/** The Escape keydowns the page saw for this key. */
	keydowns: EscapeKeydown[];
	/** The Escape keyups the page saw for this key. */
	keyups: Array<{ key: string; keyCode: number; isComposing: boolean }>;
	/** The composition events of this key, in order. */
	composition: Array<{ type: string; data: string | null }>;
	/** The data of this key's compositionend events. */
	ends: Array<string | null>;
	before: SheetState;
	after: SheetState;
}

const round1 = (ms: number) => Math.round(ms * 10) / 10;
const isComposition = (type: string) => type === 'compositionstart' || type === 'compositionupdate' || type === 'compositionend';

/**
 * One real Escape as a step. `seen` = what the page saw between the mark taken right before the key and the read after
 * it settled; `openBefore` / `openAfter` = `compositionOpen` over everything the page saw since the round began, before
 * and after the key.
 */
export function escapeStep(
	n: number,
	openBefore: boolean,
	openAfter: boolean,
	seen: { keys: PageKeyEvent[]; inputs: PageInputEvent[] },
	before: SheetState,
	after: SheetState,
): EscapeStep {
	const comp = seen.inputs.filter((x) => isComposition(x.type));
	const endEvents = comp.filter((x) => x.type === 'compositionend');
	const lastEnd = endEvents[endEvents.length - 1];
	const escapes = seen.keys.filter((k) => k.key === 'Escape');
	return {
		n,
		open_before: openBefore,
		open_after: openAfter,
		keydowns: escapes
			.filter((k) => k.type === 'keydown')
			.map((k) => ({ key: k.key, keyCode: k.keyCode, isComposing: k.isComposing, after_compositionend_ms: lastEnd ? round1(k.at - lastEnd.at) : null })),
		keyups: escapes.filter((k) => k.type === 'keyup').map((k) => ({ key: k.key, keyCode: k.keyCode, isComposing: k.isComposing })),
		composition: comp.map((x) => ({ type: x.type, data: x.data ?? null })),
		ends: endEvents.map((x) => x.data ?? null),
		before,
		after,
	};
}

/** The keydown of the Escape that ended the composition, as the device showed it (a fact for the unit test's shape). */
export interface EndingShape {
	/** The page saw an Escape keydown for that key. */
	keydown_seen: boolean;
	key: string | null;
	keyCode: number | null;
	isComposing: boolean | null;
	/** The keydown − the compositionend, ms (positive = after). */
	after_compositionend_ms: number | null;
	/** The compositionend's data ('' = the marked text was thrown away). */
	compositionend_data: string | null;
	/**
	 * isComposing false and keyCode 229, the keydown after the compositionend: the shape
	 * src/components/agents/MachinesSheet.issue1026.wiring.test.ts holds.
	 */
	is_the_unit_test_shape: boolean;
}

/** Why (b) was not judged. */
export type EndingNotSeen =
	/** The sheet was already gone after an earlier Escape ((a) is false): no further Escape was sent. */
	| 'the-sheet-closed-at-an-earlier-escape'
	/** The composition was still open after the last Escape sent (the IME did not give it up): the environment's. */
	| 'the-composition-never-ended'
	/** No Escape was sent in the round. */
	| 'no-escape-sent';

export interface RoundVerdict {
	/** The Escapes the IME took that left marked text behind. */
	holding: EscapeStep[];
	/** (a) after each of them the sheet is open; null = there was none (the first Escape ended the composition). */
	a: boolean | null;
	/** The Dashboard, where it was open before such an Escape, is open after it; null = it was never open. */
	a_dashboard: boolean | null;
	/** The Escape that ended the composition (the first step open before and not after). */
	ending: EscapeStep | null;
	/** (b) after it the sheet is open; null = no such Escape was seen (`ending_not_seen` says why). */
	b: boolean | null;
	/** The Dashboard, when it was open before that Escape, is open after it; null = it was not open. */
	b_dashboard: boolean | null;
	ending_not_seen: EndingNotSeen | null;
	shape: EndingShape | null;
	/** The Filter's value before the first Escape and after each one (「テスト」→「てすと」→ '' on 由谷's Mac). */
	filter_values: Array<string | null>;
}

function dashboardKept(steps: EscapeStep[]): boolean | null {
	const shown = steps.filter((s) => s.before.dashboard);
	return shown.length === 0 ? null : shown.every((s) => s.after.dashboard);
}

/** (a) and (b) of a round from its Escapes (in order; the spec stops sending when the composition ends or the sheet is gone). */
export function roundVerdict(steps: EscapeStep[]): RoundVerdict {
	const taken = steps.filter((s) => s.open_before);
	const holding = taken.filter((s) => s.open_after);
	const ending = taken.find((s) => !s.open_after) ?? null;
	const a = holding.length === 0 ? null : holding.every((s) => s.after.sheet);
	let endingNotSeen: EndingNotSeen | null = null;
	if (!ending) {
		if (steps.length === 0) endingNotSeen = 'no-escape-sent';
		else if (steps.some((s) => !s.after.sheet)) endingNotSeen = 'the-sheet-closed-at-an-earlier-escape';
		else endingNotSeen = 'the-composition-never-ended';
	}
	let shape: EndingShape | null = null;
	if (ending) {
		const k = ending.keydowns[0] ?? null;
		const gap = k?.after_compositionend_ms ?? null;
		shape = {
			keydown_seen: k !== null,
			key: k?.key ?? null,
			keyCode: k?.keyCode ?? null,
			isComposing: k?.isComposing ?? null,
			after_compositionend_ms: gap,
			compositionend_data: ending.ends.length > 0 ? (ending.ends[ending.ends.length - 1] ?? null) : null,
			is_the_unit_test_shape: k !== null && k.isComposing === false && k.keyCode === 229 && gap !== null && gap >= 0,
		};
	}
	const first = steps[0];
	return {
		holding,
		a,
		a_dashboard: dashboardKept(holding),
		ending,
		b: ending ? ending.after.sheet : null,
		b_dashboard: ending ? dashboardKept([ending]) : null,
		ending_not_seen: endingNotSeen,
		shape,
		filter_values: first ? [first.before.filter, ...steps.map((s) => s.after.filter)] : [],
	};
}

/**
 * May one more real Escape be sent into the composition? `sent` = the Escapes sent so far in the round. Only while marked
 * text is open (the IME takes the key), the sheet is there (with the sheet gone the key would go to what is behind it)
 * and fewer than MAX_ESCAPES went out.
 */
export function moreEscapes(sent: number, open: boolean, state: SheetState): boolean {
	return sent < MAX_ESCAPES && open && state.sheet;
}

/** What the plain Escape (no marked text) looked like to the page: its first Escape keydown, or null. */
export function plainKeydown(keys: PageKeyEvent[]): { key: string; keyCode: number; isComposing: boolean } | null {
	const k = keys.find((x) => x.type === 'keydown' && x.key === 'Escape');
	return k ? { key: k.key, keyCode: k.keyCode, isComposing: k.isComposing } : null;
}
