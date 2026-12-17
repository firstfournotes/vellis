/**
 * Issue #1033: in the Machines sheet's "Other host" field the Return that confirms the Japanese IME's conversion must
 * not add a host — only a Return with no marked text adds one. The data and the judgements of the device gate, kept
 * free of webdriver so that the unit test (src/lib/issue1033-ime-gate.acceptance.test.ts) can try the judgements on
 * made-up inputs. The spec (tests/e2e/specs/issue1033-ime-gate.e2e.ts) reads the page and hands it over; nothing here
 * talks to the app.
 *
 * Issue #1038 (approved 2026-12-13: a text with a character that is not ASCII is not a host; the field shows why, under
 * it) changed what the IME must leave in the field: 「テスト」 is no longer a host the sheet adds, so the Return with no
 * marked text could no longer add it — (c) would never be judged. The rounds that judge #1033 (`ENTER_ROUNDS` with
 * `ascii: true`) therefore turn the marked text into half-width roman letters with F10 (the Japanese IME's own key for it:
 * "tesuto" stays marked text, now ASCII) before the Returns, so that the Return that confirms the conversion confirms a
 * text the sheet takes as a host. One more round (`ascii: false`) leaves 「テスト」 and judges #1038 on the device instead
 * of (c): (d) the Return with no marked text adds nothing, the text stays, and the sheet shows the reason under the field.
 *
 * One round = the sheet opened by File ▸ SSH Machines…'s event, the Other host field focused by a real click, "tesuto"
 * typed through the real IME and left unconfirmed (then F10 in the ASCII rounds), then real Returns ONE AT A TIME. After each Return the spec reads
 * what the page saw (keydown / keyup / composition events), the field (its value, the focus) and the lists the page
 * handed to `agents_set_remote_hosts` for that key (the gate stops that command at the page: nothing is saved), and
 * `returnStep` makes one step of it. `roundVerdict` then says:
 *
 *  (a) every Return that the IME took and that left marked text behind handed no list to save
 *  (b) the Return that ended the composition (a compositionend came with it: the conversion was confirmed) handed no
 *      list to save, and the field still holds the confirmed text — the Return of the Issue
 *
 * and the spec sends one more real Return, with no marked text: (c) `plainVerdict` — exactly one list is handed to
 * save and it holds the field's text; the gate stops that save at the page (it is answered with an error), so, as #1040
 * says, the field keeps its text and the sheet shows one failure line (`machines-add-error`) with the stopped save's
 * answer (the ASCII rounds; before #1040 the field was emptied even when the save failed); (d) `nonAsciiVerdict` — no list is
 * handed to save, the field keeps its text, the sheet shows the reason (`machines-add-problem`) and its Add button is
 * disabled (the Japanese round, #1038).
 *
 * How many Returns the IME needs depends on the Mac (usually one; a candidate window may take one more), so nothing
 * here counts on a number: a step is told by whether the composition was open before it and after it. "Open" is the
 * 824 kit's `compositionOpen` (the last composition event is not a compositionend).
 *
 * A part of a round that cannot be judged is never left to a fact row alone (the driver's exit code reads only the rows
 * with `pass: false` and the environment rows): the spec writes a red row when the field was lost right after a real
 * Return (`fieldLost`: the product's), an environment row otherwise (the IME never confirmed, or confirmed a text the
 * sheet does not take as a host, or the composition ended in a Return's step without the page seeing that Return).
 *
 * (b) is judged only when the Return reached the page (`returnReached`: the page saw an Enter keydown or an Enter keyup
 * in the step that ended the composition). A composition that ended for another reason (the window lost the keys for a
 * moment between the driver's front check and the key) never tried the product's keydown handler: "no list was handed
 * to save" would then say nothing about the Return, in the product's broken state too.
 */
import { compositionOpen, nonAscii, restoreFailure } from './issue824-ime-kit';
import { IME_ROMAJI, type ImeRound, type PageInputEvent, type PageKeyEvent } from './issue1026-ime-kit';

export { compositionOpen, IME_ROMAJI, nonAscii, restoreFailure };
export type { ImeRound, PageInputEvent, PageKeyEvent };

/** A round of this gate: the 1026 kit's round (typed, or typed + Space) and whether the marked text is made ASCII first. */
export interface EnterRound extends ImeRound {
	/**
	 * true = F10 after the typing (and the Space): the marked text becomes half-width roman letters (`IME_ASCII_TEXT`),
	 * a text the sheet takes as a host — (a)(b)(c) (#1033). false = the Japanese marked text is left as it is: a text
	 * that is not a host — (a)(b)(d) (#1038).
	 */
	ascii: boolean;
}
/**
 * Every round is always run and recorded. With and without the Space: what the IME shows before F10 / the Return depends
 * on the Mac's live conversion (the 1026 kit's two rounds). The Japanese round leaves 「テスト」 (or 「てすと」) in the
 * field.
 */
export const ENTER_ROUNDS: readonly EnterRound[] = [
	{ id: 'typed-ascii', convert: false, ascii: true, what: `"${IME_ROMAJI}" typed, then F10 (half-width letters), left unconfirmed` },
	{ id: 'converted-ascii', convert: true, ascii: true, what: `"${IME_ROMAJI}" typed, then a Space and F10 (half-width letters), left unconfirmed` },
	{ id: 'japanese', convert: true, ascii: false, what: `"${IME_ROMAJI}" typed, then a Space, left unconfirmed in Japanese (#1038: not a host)` },
];
/** The macOS virtual keycode of F10 (kVK_F10): the Japanese IME converts the marked text to half-width roman letters. */
export const HALF_WIDTH_KEYCODE = 109;
/** What F10 leaves as marked text after "tesuto": the romaji itself, half-width (a host the sheet takes: an alias). */
export const IME_ASCII_TEXT = IME_ROMAJI;

/** The gate's name in req74-report.jsonl. */
export const GATE = 'issue1033';
/** The stage value of the driver (VELLIS_GATE_REQ74_STAGE=ime-sheet-enter: alone, never part of `all`). */
export const IME_SHEET_ENTER_STAGE = 'ime-sheet-enter';
/** The spec the driver runs for the stage `ime-sheet-enter`. */
export const IME_SHEET_ENTER_SPEC = 'tests/e2e/specs/issue1033-ime-gate.e2e.ts';
/** The most real Returns sent while the composition stays open (then the round is the environment's, not judged). */
export const MAX_RETURNS = 5;

/** A JSON value (the request body of a captured IPC command is parsed JSON). */
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

/** One list the page handed to `agents_set_remote_hosts` (one invocation). */
export interface SaveCall {
	/** The `hosts` of the request; null = the request did not carry a list of strings. */
	hosts: string[] | null;
}
/** The `hosts` of an `agents_set_remote_hosts` request body (`{hosts: [...]}`); null when it is not a list of strings. */
export function savedHosts(args: Json): string[] | null {
	if (args === null || typeof args !== 'object' || Array.isArray(args)) return null;
	const hosts = args.hosts;
	if (!Array.isArray(hosts)) return null;
	return hosts.every((h): h is string => typeof h === 'string') ? hosts : null;
}

/** What the window shows, read right before / after a Return. */
export interface FieldState {
	/** Exactly one Machines sheet is in the page. */
	sheet: boolean;
	/** The Other host field's value (the marked text included); null = no such field in the page. */
	add: string | null;
	/** The focus is in the Other host field. */
	focusInAdd: boolean;
	/** The sheet's Add button is enabled (the sheet takes the field's text as a host it can add); null = no button. */
	addable: boolean | null;
	/** The words of the reason the sheet shows under the field (`machines-add-problem`, #1038); null = no such element. */
	problem: string | null;
	/**
	 * The words of each line the sheet shows under the field when the save of an added host failed
	 * (`machines-add-error`, #1040), in order; empty = no such line.
	 */
	errors: string[];
}

export interface ReturnKeydown {
	key: string;
	keyCode: number;
	isComposing: boolean;
	/** This keydown − the step's last compositionend, ms (positive = the keydown came after it); null = no compositionend in the step. */
	after_compositionend_ms: number | null;
}
export interface ReturnStep {
	/** 1, 2, … in the round. */
	n: number;
	/** Marked text was open before the Return (the IME takes the key). */
	open_before: boolean;
	/** Marked text is still open after it (the IME only moved on: a candidate chosen, a clause confirmed). */
	open_after: boolean;
	/** The Enter keydowns the page saw for this key. */
	keydowns: ReturnKeydown[];
	/** The Enter keyups the page saw for this key. */
	keyups: Array<{ key: string; keyCode: number; isComposing: boolean }>;
	/** The composition events of this key, in order. */
	composition: Array<{ type: string; data: string | null }>;
	/** The data of this key's compositionend events. */
	ends: Array<string | null>;
	/** The lists the page handed to `agents_set_remote_hosts` for this key. */
	saves: SaveCall[];
	before: FieldState;
	after: FieldState;
}

const round1 = (ms: number) => Math.round(ms * 10) / 10;
const isComposition = (type: string) => type === 'compositionstart' || type === 'compositionupdate' || type === 'compositionend';

/**
 * One real Return as a step. `seen` = what the page saw between the mark taken right before the key and the read after
 * it settled; `openBefore` / `openAfter` = `compositionOpen` over everything the page saw since the round began, before
 * and after the key; `saves` = the `agents_set_remote_hosts` requests captured between the same two reads.
 */
export function returnStep(
	n: number,
	openBefore: boolean,
	openAfter: boolean,
	seen: { keys: PageKeyEvent[]; inputs: PageInputEvent[] },
	saves: SaveCall[],
	before: FieldState,
	after: FieldState,
): ReturnStep {
	const comp = seen.inputs.filter((x) => isComposition(x.type));
	const endEvents = comp.filter((x) => x.type === 'compositionend');
	const lastEnd = endEvents[endEvents.length - 1];
	const enters = seen.keys.filter((k) => k.key === 'Enter');
	return {
		n,
		open_before: openBefore,
		open_after: openAfter,
		keydowns: enters
			.filter((k) => k.type === 'keydown')
			.map((k) => ({ key: k.key, keyCode: k.keyCode, isComposing: k.isComposing, after_compositionend_ms: lastEnd ? round1(k.at - lastEnd.at) : null })),
		keyups: enters.filter((k) => k.type === 'keyup').map((k) => ({ key: k.key, keyCode: k.keyCode, isComposing: k.isComposing })),
		composition: comp.map((x) => ({ type: x.type, data: x.data ?? null })),
		ends: endEvents.map((x) => x.data ?? null),
		saves,
		before,
		after,
	};
}

/**
 * Which of the two shapes src/components/agents/MachinesSheet.issue1033.wiring.test.ts holds a keydown is:
 * `confirming` = isComposing false and keyCode 229, the keydown after the compositionend; `composing` = isComposing
 * true and keyCode 229; null = neither (the unit test does not hold that shape).
 */
export type HeldShape = 'confirming' | 'composing' | null;

/** The keydown of the Return that ended the composition, as the device showed it (a fact for the unit test's shape). */
export interface EndingShape {
	/** The page saw an Enter keydown for that key. */
	keydown_seen: boolean;
	key: string | null;
	keyCode: number | null;
	isComposing: boolean | null;
	/** The keydown − the compositionend, ms (positive = after). */
	after_compositionend_ms: number | null;
	/** The compositionend's data (the confirmed text). */
	compositionend_data: string | null;
	/** Which shape of the unit test it is. */
	held_as: HeldShape;
	/** One of the shapes the unit test holds (`held_as` is not null). */
	is_the_unit_test_shape: boolean;
}

/** Why (b) was not judged. */
export type EndingNotSeen =
	/** The sheet or the field's focus was gone after an earlier Return (`fieldLost`): no further Return was sent. The product's (a red row). */
	| 'the-field-was-lost-at-an-earlier-return'
	/** The composition was still open after the last Return sent (the IME did not confirm): the environment's. */
	| 'the-composition-never-ended'
	/** No Return was sent in the round: the environment's (the spec sends the first one whenever it reaches the Returns). */
	| 'no-return-sent'
	/**
	 * The composition ended in a Return's step, but the page saw neither an Enter keydown nor an Enter keyup in it
	 * (`returnReached` is false): the Return did not reach the page and the conversion ended for another reason. The
	 * environment's — `ending`, `shape` and `confirmed` are still filled in (facts), `b` and `b_kept` are null.
	 */
	| 'the-return-did-not-reach-the-page';

export interface RoundVerdict {
	/** The Returns the IME took that left marked text behind. */
	holding: ReturnStep[];
	/** (a) none of them handed a list to save; null = there was none (the first Return ended the composition). */
	a: boolean | null;
	/** The Return that ended the composition (the first step open before and not after). */
	ending: ReturnStep | null;
	/** (b) it handed no list to save; null = no such Return was seen, or it did not reach the page (`ending_not_seen` says why). */
	b: boolean | null;
	/** (b) after it the field still holds the confirmed text; null = not judged (as `b`). */
	b_kept: boolean | null;
	/** The text the IME confirmed with that Return (its last compositionend's data); null = none seen. */
	confirmed: string | null;
	ending_not_seen: EndingNotSeen | null;
	shape: EndingShape | null;
	/** The field's value before the first Return and after each one. */
	field_values: Array<string | null>;
	/** Every list handed to save by the round's Returns, with the Return's number. */
	saves: Array<{ n: number; hosts: string[] | null }>;
}

/**
 * The Other host field is lost: the sheet is not open, or the focus is not in the field. No real Return is sent in that
 * state (it would press what has the focus). Seen right after a real Return the gate sent into the field (the app in
 * front, the user idle), it is the product's and the round writes a red row: only the page closes the sheet or moves
 * the focus on a key, and the user could not go on to confirm the conversion / to add the host. (A text the sheet does
 * not take as a host is not this: the field is there — `plainNotJudgeable`.)
 */
export function fieldLost(state: FieldState): boolean {
	return !state.sheet || !state.focusInAdd;
}

/**
 * The Return of a step reached the page: the page saw an Enter keydown or an Enter keyup for it. Either one will do —
 * an IME may take the keydown whole (no keydown event) and the page still sees the key go up; with neither, the key
 * went elsewhere.
 */
export function returnReached(step: ReturnStep): boolean {
	return step.keydowns.length > 0 || step.keyups.length > 0;
}

function heldShape(k: ReturnKeydown): HeldShape {
	if (k.key !== 'Enter' || k.keyCode !== 229) return null;
	if (k.isComposing) return 'composing';
	return k.after_compositionend_ms !== null && k.after_compositionend_ms >= 0 ? 'confirming' : null;
}

/** (a) and (b) of a round from its Returns (in order; the spec stops sending when the composition ends or the field is lost). */
export function roundVerdict(steps: ReturnStep[]): RoundVerdict {
	const taken = steps.filter((s) => s.open_before);
	const holding = taken.filter((s) => s.open_after);
	const ending = taken.find((s) => !s.open_after) ?? null;
	const a = holding.length === 0 ? null : holding.every((s) => s.saves.length === 0);
	const reached = ending !== null && returnReached(ending);
	let endingNotSeen: EndingNotSeen | null = null;
	if (!ending) {
		if (steps.length === 0) endingNotSeen = 'no-return-sent';
		else if (steps.some((s) => fieldLost(s.after))) endingNotSeen = 'the-field-was-lost-at-an-earlier-return';
		else endingNotSeen = 'the-composition-never-ended';
	} else if (!reached) endingNotSeen = 'the-return-did-not-reach-the-page';
	let shape: EndingShape | null = null;
	let confirmed: string | null = null;
	let kept: boolean | null = null;
	if (ending) {
		const k = ending.keydowns[0] ?? null;
		confirmed = ending.ends[ending.ends.length - 1] ?? null;
		const held = k ? heldShape(k) : null;
		shape = {
			keydown_seen: k !== null,
			key: k?.key ?? null,
			keyCode: k?.keyCode ?? null,
			isComposing: k?.isComposing ?? null,
			after_compositionend_ms: k?.after_compositionend_ms ?? null,
			compositionend_data: confirmed,
			held_as: held,
			is_the_unit_test_shape: held !== null,
		};
		const value = ending.after.add;
		kept = value !== null && value !== '' && confirmed !== null && confirmed !== '' && value.includes(confirmed);
	}
	const first = steps[0];
	return {
		holding,
		a,
		ending,
		b: ending && reached ? ending.saves.length === 0 : null,
		b_kept: reached ? kept : null,
		confirmed,
		ending_not_seen: endingNotSeen,
		shape,
		field_values: first ? [first.before.add, ...steps.map((s) => s.after.add)] : [],
		saves: steps.flatMap((s) => s.saves.map((c) => ({ n: s.n, hosts: c.hosts }))),
	};
}

/**
 * May one more real Return be sent into the composition? `sent` = the Returns sent so far in the round. Only while marked
 * text is open (the IME takes the key), the sheet is there with the focus in the Other host field (elsewhere the key
 * would press what has the focus) and fewer than MAX_RETURNS went out.
 */
export function moreReturns(sent: number, open: boolean, state: FieldState): boolean {
	return sent < MAX_RETURNS && open && !fieldLost(state);
}

/** The checks (c) and (d) share: the sheet open, the focus in the Other host field, and a text in it (null = all three hold). */
function fieldNotReady(state: FieldState): string | null {
	if (!state.sheet) return 'the sheet is not open';
	if (!state.focusInAdd) return 'the focus is not in the Other host field';
	if (state.add === null || state.add.trim() === '') return 'the Other host field is empty';
	return null;
}

/**
 * Why the plain Return (no marked text) cannot be judged in this state (null = it can): it is judged only with the
 * sheet open, the focus in the Other host field, and a text in it that the sheet takes as a host (its Add button is
 * enabled) — otherwise a Return that adds nothing says nothing about the Return. Whose the reason is: `fieldLost` =
 * the product's (a red row); the field there with a text the sheet does not take = the environment's (what the IME
 * confirmed).
 */
export function plainNotJudgeable(state: FieldState): string | null {
	const notReady = fieldNotReady(state);
	if (notReady !== null) return notReady;
	if (state.addable !== true) return 'the sheet does not take the field’s text as a host (its Add button is disabled)';
	return null;
}

/**
 * (c): what the plain Return did. The gate stops the save at the page and answers it with an error, so the save of the
 * added host always fails there: #1040's contract is then that the field keeps its text and the sheet shows one failure
 * line (`machines-add-error`) with the reason (the failed save's answer).
 */
export interface PlainVerdict {
	/** Exactly one list was handed to save. */
	once: boolean;
	/** That list holds the text the field held before the key (trimmed). */
	holds_text: boolean;
	/** The field holds the same text after the key (the failed save did not empty it, #1040). */
	kept: boolean;
	/**
	 * No failure line before the key, and exactly one after it (`machines-add-error`, #1040) whose words hold the stopped
	 * save's answer.
	 */
	failure_shown: boolean;
	/** All four. */
	pass: boolean;
}
/**
 * (c) from the field before / after the plain Return, the lists handed to save for that key, and the words the stopped
 * save was answered with (the gate recorder's body).
 */
export function plainVerdict(before: FieldState, after: FieldState, saves: SaveCall[], failure: string): PlainVerdict {
	const text = (before.add ?? '').trim();
	const once = saves.length === 1;
	const hosts = saves[0]?.hosts ?? null;
	const holdsText = once && text !== '' && hosts !== null && hosts.includes(text);
	const kept = text !== '' && after.add === before.add;
	const answer = failure.trim();
	const failureShown = before.errors.length === 0 && after.errors.length === 1 && answer !== '' && after.errors[0].includes(answer);
	return { once, holds_text: holdsText, kept, failure_shown: failureShown, pass: once && holdsText && kept && failureShown };
}

/** How long the spec waits after the plain Return for the failed save's line (the save is answered asynchronously). */
export const FAILURE_LINE_WAIT_MS = 5_000;

/** What the plain Return (no marked text) looked like to the page: its first Enter keydown, or null. */
export function plainKeydown(keys: PageKeyEvent[]): { key: string; keyCode: number; isComposing: boolean } | null {
	const k = keys.find((x) => x.type === 'keydown' && x.key === 'Enter');
	return k ? { key: k.key, keyCode: k.keyCode, isComposing: k.isComposing } : null;
}

/**
 * Why the marked text was not made ASCII by F10 (null = it was): the ASCII rounds judge (a)(b)(c) only when the field
 * holds the half-width letters as marked text — else the Return would confirm a text the sheet does not take as a host
 * and (c) could not be judged. The environment's (the IME's key did not do what it does on a Japanese Mac); the spec
 * writes an environment row and judges nothing in that round.
 */
export function asciiNotReached(inputs: PageInputEvent[], state: FieldState): string | null {
	if (!compositionOpen(inputs)) return 'the conversion was over after F10 (a compositionend came with it)';
	if (state.add === null || state.add.trim() === '') return 'the Other host field is empty after F10';
	if (nonAscii(state.add)) return `F10 did not turn the marked text into half-width letters (the field shows ${JSON.stringify(state.add)})`;
	return null;
}

/**
 * Why (d) cannot be judged in this state (null = it can): only with the sheet open, the focus in the Other host field
 * and a text in it that has a character that is not ASCII (what the Japanese round confirmed). Whose the reason is:
 * `fieldLost` = the product's (a red row); otherwise the environment's (what the IME confirmed).
 */
export function nonAsciiNotJudgeable(state: FieldState): string | null {
	const notReady = fieldNotReady(state);
	if (notReady !== null) return notReady;
	if (!nonAscii(state.add!)) return 'the Other host field holds only ASCII (the IME did not confirm Japanese)';
	return null;
}

/** (d): what the Return with no marked text did to a text that is not ASCII (#1038). */
export interface NonAsciiVerdict {
	/** No list was handed to save. */
	none: boolean;
	/** The field holds the same text after the key. */
	kept: boolean;
	/** The sheet shows a reason under the field (`machines-add-problem`, not blank) before and after the key. */
	reason: boolean;
	/** The sheet's Add button is disabled before and after the key. */
	add_disabled: boolean;
	/** All four. */
	pass: boolean;
}
/** (d) from the field before / after the plain Return and the lists handed to save for that key. */
export function nonAsciiVerdict(before: FieldState, after: FieldState, saves: SaveCall[]): NonAsciiVerdict {
	const none = saves.length === 0;
	const kept = before.add !== null && before.add !== '' && after.add === before.add;
	const shows = (s: FieldState) => s.problem !== null && s.problem.trim() !== '';
	const reason = shows(before) && shows(after);
	const addDisabled = before.addable === false && after.addable === false;
	return { none, kept, reason, add_disabled: addDisabled, pass: none && kept && reason && addDisabled };
}
