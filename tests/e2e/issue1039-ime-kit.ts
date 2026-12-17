/**
 * Issue #1039: in the Machines sheet, the Escape that cancels the Japanese IME's marked text, HELD DOWN, must not close the
 * sheet. When the key is held, the first keydown is the IME's (#1026: isComposing false, keyCode 229, after the
 * compositionend) and the OS's key repeat sends more keydowns, which the IME no longer takes (no marked text is left):
 * keyCode 27, isComposing false, `repeat: true`. Before the fix the sheet took them for a plain Escape and closed. The
 * data and the judgements of the device gate, kept free of webdriver so that the unit test
 * (src/lib/issue1039-ime-gate.acceptance.test.ts) can try the judgements on made-up inputs. The spec
 * (tests/e2e/specs/issue1039-ime-gate.e2e.ts) reads the page and hands it over; nothing here talks to the app.
 *
 * The held key is the driver's step `key` with `autorepeat` (scripts/gate-device/realinput.swift `key … autorepeat=<n>`):
 * one keyDown, the hold, n keyDowns with kCGKeyboardEventAutorepeat = 1, one keyUp — on the HID route, so the IME sees them.
 * Whether the page then sees `repeat: true` is not known before a device run: when it does not, the round is the
 * environment's (an environment row), never a pass and never a red.
 *
 * One round = the sheet opened by File ▸ SSH Machines…'s event, the Filter focused by a real click, "tesuto" typed through
 * the real IME and left unconfirmed, then ONE held Escape (`HOLD`). `holdVerdict` says:
 *
 *  (b) the held Escape ended the composition (it cancelled the marked text) and the key-repeat Escapes that came after it
 *      as plain Escapes (keyCode 27, isComposing false, repeat true) reached the page — then: the sheet is still open
 *
 * and the spec holds one more Escape, with no marked text: (c) `plainHoldVerdict` — the sheet closes (its first keydown is
 * a plain Escape that is not a repeat).
 *
 * A part of a round that cannot be judged is never left to a fact row alone (the driver's exit code reads only the rows
 * with `pass: false` and the environment rows): the spec writes an environment row (`HoldNotJudged` / `PlainHoldNotJudged`
 * say why).
 */
import { compositionOpen, IME_ROMAJI, IME_ROUNDS, nonAscii, restoreFailure, type ImeRound, type PageInputEvent, type PageKeyEvent, type SheetState } from './issue1026-ime-kit';

export { compositionOpen, IME_ROMAJI, IME_ROUNDS, nonAscii, restoreFailure };
export type { ImeRound, PageInputEvent, SheetState };

/** The gate's name in req74-report.jsonl. */
export const GATE = 'issue1039';
/** The stage value of the driver (VELLIS_GATE_REQ74_STAGE=ime-sheet-escape-hold: alone, never part of `all`). */
export const IME_SHEET_ESCAPE_HOLD_STAGE = 'ime-sheet-escape-hold';
/** The spec the driver runs for the stage `ime-sheet-escape-hold`. */
export const IME_SHEET_ESCAPE_HOLD_SPEC = 'tests/e2e/specs/issue1039-ime-gate.e2e.ts';
/** macOS virtual keycode of Escape. */
export const ESCAPE_KEYCODE = 53;

/**
 * The held Escape, as the driver's step `key` takes it: the HID route (the IME sees the key), the front read and never
 * repaired (a refocus would end the conversion), the hold before the first repeat (macOS's initial key repeat is about
 * that long), `autorepeat` keyDowns marked as the key repeat, `every_ms` apart (macOS's default key repeat is about that).
 * Enough repeats for an IME that needs two Escapes (live conversion: 「テスト」→「てすと」→ gone) to leave some for the page.
 */
export const HOLD = { keycode: ESCAPE_KEYCODE, route: 'hid', no_repair: true, hold_ms: 500, autorepeat: 8, every_ms: 90 } as const;

/** A keydown / keyup the page saw, with the key repeat mark (`KeyboardEvent.repeat`). */
export interface HoldKeyEvent extends PageKeyEvent {
	repeat: boolean;
}

/** One Escape keydown of a hold, as the report shows it. */
export interface HoldKeydown {
	keyCode: number;
	isComposing: boolean;
	repeat: boolean;
	/** The IME took it (isComposing, or keyCode 229). */
	ime: boolean;
	/** This keydown − the hold's last compositionend, ms (positive = after it); null = no compositionend in the hold. */
	after_compositionend_ms: number | null;
}

const round1 = (ms: number) => Math.round(ms * 10) / 10;
const imeKey = (k: { isComposing: boolean; keyCode: number }) => k.isComposing || k.keyCode === 229;

/** The Escape keydowns of a hold (in order) and its Escape keyups. */
function holdKeydowns(seen: { keys: HoldKeyEvent[]; inputs: PageInputEvent[] }): { keydowns: HoldKeydown[]; keyups: number } {
	const ends = seen.inputs.filter((x) => x.type === 'compositionend');
	const lastEnd = ends[ends.length - 1];
	const escapes = seen.keys.filter((k) => k.key === 'Escape');
	return {
		keydowns: escapes
			.filter((k) => k.type === 'keydown')
			.map((k) => ({
				keyCode: k.keyCode,
				isComposing: k.isComposing,
				repeat: k.repeat === true,
				ime: imeKey(k),
				after_compositionend_ms: lastEnd ? round1(k.at - lastEnd.at) : null,
			})),
		keyups: escapes.filter((k) => k.type === 'keyup').length,
	};
}

/** Why (b) was not judged (each is an environment row). */
export type HoldNotJudged =
	/** The sheet was not open (with marked text in the Filter) when the hold began. */
	| 'the-sheet-was-not-open-before-the-hold'
	/** The page saw no Escape keydown at all during the hold. */
	| 'no-escape-keydown-reached-the-page'
	/** The composition was still open after the hold (the IME took every keydown). */
	| 'the-composition-never-ended'
	/** No Escape keydown of the hold had `repeat: true` (the tool's key repeat mark did not reach the page). */
	| 'no-repeat-keydown-reached-the-page'
	/** The repeats that reached the page were all the IME's (keyCode 229 / isComposing): none came as a plain Escape. */
	| 'no-plain-repeat-escape-reached-the-page'
	/** A keydown the IME did not take came WITHOUT the repeat mark (a plain Escape, which closes the sheet by design). */
	| 'a-plain-escape-without-the-repeat-mark';

export interface HoldVerdict {
	keydowns: HoldKeydown[];
	keyups: number;
	/** The marked text was open before the hold and not after it. */
	composition_ended: boolean;
	/** Some Escape keydown of the hold had repeat true. */
	repeat_seen: boolean;
	/** The Escape keydowns of the hold the IME did not take that had repeat true (the Issue's keydowns). */
	plain_repeats: number;
	/**
	 * The hold showed the shape src/components/agents/MachinesSheet.issue1039.wiring.test.ts holds: the first keydown is
	 * the IME's and not a repeat, and at least one keydown after it is a plain Escape (keyCode 27, isComposing false) with
	 * repeat true.
	 */
	is_the_unit_test_shape: boolean;
	/** (b) the sheet is open after the hold; null = not judged (`not_judged` says why). */
	b: boolean | null;
	not_judged: HoldNotJudged | null;
}

/**
 * (b) of a round from its held Escape. `seen` = what the page saw from the mark taken right before the hold to the read
 * after it settled; `openBefore` / `openAfter` = `compositionOpen` over everything the page saw since the round began,
 * before and after the hold.
 */
export function holdVerdict(
	seen: { keys: HoldKeyEvent[]; inputs: PageInputEvent[] },
	openBefore: boolean,
	openAfter: boolean,
	before: SheetState,
	after: SheetState,
): HoldVerdict {
	const { keydowns, keyups } = holdKeydowns(seen);
	const plain = keydowns.filter((k) => !k.ime);
	const plainRepeats = plain.filter((k) => k.repeat && k.keyCode === 27).length;
	const repeatSeen = keydowns.some((k) => k.repeat);
	const first = keydowns[0];
	// The first keydown is the IME's, so every plain repeat comes after it.
	const shape = !!first && first.ime && !first.repeat && plainRepeats > 0;
	const ended = openBefore && !openAfter;
	let notJudged: HoldNotJudged | null = null;
	if (!before.sheet || !openBefore) notJudged = 'the-sheet-was-not-open-before-the-hold';
	else if (keydowns.length === 0) notJudged = 'no-escape-keydown-reached-the-page';
	else if (!ended) notJudged = 'the-composition-never-ended';
	else if (!repeatSeen) notJudged = 'no-repeat-keydown-reached-the-page';
	else if (plain.some((k) => !k.repeat)) notJudged = 'a-plain-escape-without-the-repeat-mark';
	else if (plainRepeats === 0) notJudged = 'no-plain-repeat-escape-reached-the-page';
	return {
		keydowns,
		keyups,
		composition_ended: ended,
		repeat_seen: repeatSeen,
		plain_repeats: plainRepeats,
		is_the_unit_test_shape: shape,
		b: notJudged === null ? after.sheet : null,
		not_judged: notJudged,
	};
}

/** Why (c) was not judged (each is an environment row). */
export type PlainHoldNotJudged =
	/** The sheet was not open before the plain hold. */
	| 'the-sheet-was-not-open-before-the-hold'
	/** Marked text was open before the plain hold (it would not be a plain Escape). */
	| 'marked-text-was-open'
	/** The page saw no Escape keydown at all. */
	| 'no-escape-keydown-reached-the-page'
	/** The first Escape keydown was the IME's or a repeat (not the plain Escape the sheet closes on). */
	| 'the-first-keydown-was-not-a-plain-escape';

export interface PlainHoldVerdict {
	keydowns: HoldKeydown[];
	keyups: number;
	/** (c) the sheet is gone after the hold; null = not judged. */
	c: boolean | null;
	not_judged: PlainHoldNotJudged | null;
}

/** (c): one more held Escape with no marked text closes the sheet (its first keydown is a plain one, not a repeat). */
export function plainHoldVerdict(
	seen: { keys: HoldKeyEvent[]; inputs: PageInputEvent[] },
	openBefore: boolean,
	before: SheetState,
	after: SheetState,
): PlainHoldVerdict {
	const { keydowns, keyups } = holdKeydowns(seen);
	const first = keydowns[0];
	let notJudged: PlainHoldNotJudged | null = null;
	if (!before.sheet) notJudged = 'the-sheet-was-not-open-before-the-hold';
	else if (openBefore) notJudged = 'marked-text-was-open';
	else if (!first) notJudged = 'no-escape-keydown-reached-the-page';
	else if (first.ime || first.repeat || first.keyCode !== 27) notJudged = 'the-first-keydown-was-not-a-plain-escape';
	return { keydowns, keyups, c: notJudged === null ? !after.sheet : null, not_judged: notJudged };
}
