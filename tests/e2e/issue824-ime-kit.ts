/**
 * Issue #824 (要件74 gate 1 = B.1 前半 の機械化): the Japanese IME confirmed (Return) and cancelled (Esc) at each kind of
 * block. The data and the judgements of the gate, kept free of webdriver so that the unit test
 * (src/lib/issue824-ime-gate.acceptance.test.ts) can read them and try the judgements on made-up inputs:
 *
 *  - the fixture bytes the driver's fixtures (scripts/gate-device/req74-fixtures.sh) write into the root:
 *    `ime-blocks.md` (IME_BLOCKS_MD) and `ime-empty.md` (IME_EMPTY_MD = an empty file: the face shows one empty paragraph)
 *  - the 10 spots of the 9 places (paragraph・heading・list item・task・quote・table cell・empty paragraph・right after a
 *    bold word・line start and line end — "line start and line end" is one place of two spots)
 *  - the judgements (a)〜(f) of one spot (the spec tests/e2e/specs/issue824-ime-gate.e2e.ts reports them):
 *      confirm: (a) one compositionend whose data is にほん, and the Enter keydown within 1 s of it — (b) that text is in the face once more than before
 *               and at the spot (right before / after the marker, in the same block of the same kind) — (c) the number of
 *               blocks and of line breaks of the face's text unchanged — (d) after a real Command + S the file differs from
 *               the original on the touched line only, and that line is the original line with the text put in at the spot
 *               (line breaks, the final newline the same)
 *      cancel:  (e) the composition showed non-ASCII on the face, and after Esc ×2 the face's text is the original's, the
 *               same blocks, no non-ASCII left, the face not dirty — (f) after a real Command + S the file's bytes are the
 *               original's, and a dirty face's save came back ok
 *
 * Nothing here talks to the app: the spec reads the face and the file and hands them over.
 */

/** The gate's name in req74-report.jsonl (the rows of req74-gate.e2e.ts use numbers and other names). */
export const GATE = 'issue824';
/** The stage value of the driver (VELLIS_GATE_REQ74_STAGE=ime: alone, never part of `all`). */
export const IME_STAGE = 'ime';
/** The spec the driver runs for the stage `ime`. */
export const IME_SPEC = 'tests/e2e/specs/issue824-ime-gate.e2e.ts';
/** What is typed through the IME (Kotoeri Romaji, Hiragana; no Space = no conversion; Return confirms → にほん). */
export const IME_ROMAJI = 'nihon';
/** What Return confirms "nihon" into (Kotoeri Romaji, Hiragana; the trailing n becomes ん). */
export const IME_KANA = 'にほん';

export const IME_BLOCKS_FILE = 'ime-blocks.md';
export const IME_EMPTY_FILE = 'ime-empty.md';

/**
 * ime-blocks.md: ASCII only (any non-ASCII in the face is what the IME left), LF, a final newline. Every marker word is in
 * the file once. Two lists are kept apart by a paragraph (two `-` lists with only a blank line between would be one list).
 */
const IME_BLOCKS_LINES: readonly string[] = [
	'# IME blocks',
	'',
	'Paragraph PARAMARK words here.',
	'',
	'## Heading HEADMARK words',
	'',
	'- List LISTMARK item',
	'- Second plain item',
	'',
	'Tasks below.',
	'',
	'- [ ] Task TASKMARK open',
	'- [ ] Second task',
	'',
	'> Quote QUOTEMARK line',
	'',
	'| Col A | Col B |',
	'| --- | --- |',
	'| CELLMARK x | other |',
	'',
	'Bold **BOLDMARK** after.',
	'',
	'STARTMARK middle words ENDMARK',
];
export const IME_BLOCKS_MD = `${IME_BLOCKS_LINES.join('\n')}\n`;
/** ime-empty.md: 0 bytes (the face shows one empty paragraph; a save of it writes the text alone, no newline). */
export const IME_EMPTY_MD = '';
/** The heading the face shows when ime-blocks.md is open (openMd waits for it). */
export const IME_BLOCKS_TITLE = 'IME blocks';
/** The top-level blocks of ime-blocks.md on the face (ProseMirror node names, in order). */
export const IME_BLOCKS_TYPES: readonly string[] = ['heading', 'paragraph', 'heading', 'bullet_list', 'paragraph', 'bullet_list', 'blockquote', 'table', 'paragraph', 'paragraph'];

export const IME_FIXTURES: Readonly<Record<string, string>> = { [IME_BLOCKS_FILE]: IME_BLOCKS_MD, [IME_EMPTY_FILE]: IME_EMPTY_MD };

/** The 9 places of the Issue. */
export const IME_PLACES = ['paragraph', 'heading', 'list-item', 'task', 'quote', 'table-cell', 'empty-paragraph', 'after-bold', 'line-start-end'] as const;
export type ImePlace = (typeof IME_PLACES)[number];

export interface ImeSpot {
	/** Unique; used in the it's title and the report rows. */
	id: string;
	place: ImePlace;
	file: string;
	/** The marker word the caret is put next to ('' for the empty paragraph). */
	marker: string;
	/** The caret right before the marker or right after it. */
	at: 'before' | 'after';
	/** The top-level block (ProseMirror node name) the marker is in. */
	blockType: string;
	/** The index of the marker's line in the file (`split('\n')`). */
	line: number;
}

function lineOf(text: string, marker: string): number {
	if (marker === '') return 0;
	return text.split('\n').findIndex((l) => l.includes(marker));
}
function spot(id: string, place: ImePlace, marker: string, at: 'before' | 'after', blockType: string, file = IME_BLOCKS_FILE): ImeSpot {
	return { id, place, file, marker, at, blockType, line: lineOf(IME_FIXTURES[file] ?? '', marker) };
}

/** 10 spots: the 9 places, "line start and line end" as two. Each is confirmed once and cancelled once. */
export const IME_SPOTS: readonly ImeSpot[] = [
	spot('paragraph', 'paragraph', 'PARAMARK', 'after', 'paragraph'),
	spot('heading', 'heading', 'HEADMARK', 'after', 'heading'),
	spot('list-item', 'list-item', 'LISTMARK', 'after', 'bullet_list'),
	spot('task', 'task', 'TASKMARK', 'after', 'bullet_list'),
	spot('quote', 'quote', 'QUOTEMARK', 'after', 'blockquote'),
	spot('table-cell', 'table-cell', 'CELLMARK', 'after', 'table'),
	spot('empty-paragraph', 'empty-paragraph', '', 'after', 'paragraph', IME_EMPTY_FILE),
	spot('after-bold', 'after-bold', 'BOLDMARK', 'after', 'paragraph'),
	spot('line-start', 'line-start-end', 'STARTMARK', 'before', 'paragraph'),
	spot('line-end', 'line-start-end', 'ENDMARK', 'after', 'paragraph'),
];

// --- small helpers ---------------------------------------------------------------------------

const countOf = (hay: string, needle: string): number => (needle ? hay.split(needle).length - 1 : 0);
export const nonAscii = (t: string): boolean => /[^\x00-\x7f]/.test(t);
const newlinesOf = (t: string): number => countOf(t, '\n');

/** Where the text goes in the marker's line (the index in the line), or -1. */
function insertAt(line: string, s: ImeSpot): number {
	if (s.marker === '') return 0;
	const i = line.indexOf(s.marker);
	if (i < 0) return -1;
	return s.at === 'before' ? i : i + s.marker.length;
}

/**
 * The touched line after the save: the original line with `data` put in at the spot. Right after a bold word the text may
 * join the bold run (`**BOLDMARKにほん**`) or follow it (`**BOLDMARK**にほん`): both are the text right after the word with
 * the bold kept (判断の記録 2026-12-10 (3)).
 */
export function expectedSavedLines(s: ImeSpot, data: string): string[] {
	const line = (IME_FIXTURES[s.file] ?? '').split('\n')[s.line] ?? '';
	const i = insertAt(line, s);
	if (i < 0) return [];
	const out = [line.slice(0, i) + data + line.slice(i)];
	if (s.place === 'after-bold' && line.slice(i, i + 2) === '**') out.push(line.slice(0, i + 2) + data + line.slice(i + 2));
	return out;
}

/** What the face's block shows around the spot after the confirm (the face's text has no Markdown symbols). */
function expectedFaceNeedle(s: ImeSpot, data: string): string {
	if (s.marker === '') return data;
	return s.at === 'before' ? `${data}${s.marker}` : `${s.marker}${data}`;
}

// --- the judgements ------------------------------------------------------------------------------

export interface FaceBlock {
	type: string;
	text: string;
}
export interface FaceState {
	/** The face's document text (ProseMirror textBetween with '\n' between blocks). */
	text: string;
	blocks: FaceBlock[];
}

export interface ConfirmChecks {
	/** The confirmed text (the last compositionend's data; '' when none). */
	data: string;
	/** (a) one compositionend, its data exactly IME_KANA (にほん). */
	a: boolean;
	/** (b) the text once more than before in the face, at the spot (in the marker's block, of the spot's kind). */
	b: boolean;
	/** (c) the same number of blocks and of line breaks in the face's text. */
	c: boolean;
	detail: Record<string, unknown>;
}

/** (a)(b)(c) of a confirm round. `ends` = the data of every compositionend the page saw in the round. */
export function confirmChecks(s: ImeSpot, before: FaceState, after: FaceState, ends: Array<string | null | undefined>): ConfirmChecks {
	const data = String(ends[ends.length - 1] ?? '');
	const a = ends.length === 1 && data === IME_KANA;
	const needle = expectedFaceNeedle(s, data);
	const at = s.marker === '' ? 0 : before.blocks.findIndex((b) => b.text.includes(s.marker));
	const blockBefore = at >= 0 ? before.blocks[at] : undefined;
	const blockAfter = at >= 0 ? after.blocks[at] : undefined;
	const once = data !== '' && countOf(after.text, data) === countOf(before.text, data) + 1;
	const inPlace =
		data !== '' &&
		!!blockBefore &&
		!!blockAfter &&
		blockBefore.type === s.blockType &&
		blockAfter.type === s.blockType &&
		(s.marker === '' ? blockAfter.text === data && after.text === data : blockAfter.text.includes(needle) && countOf(after.text, needle) === 1);
	const b = once && inPlace;
	const newlines = { before: newlinesOf(before.text), after: newlinesOf(after.text) };
	const c = after.blocks.length === before.blocks.length && newlines.after === newlines.before;
	return {
		data,
		a,
		b,
		c,
		detail: {
			ends,
			data,
			needle,
			once,
			in_place: inPlace,
			block_index: at,
			block_before: blockBefore ?? null,
			block_after: blockAfter ?? null,
			blocks: { before: before.blocks.length, after: after.blocks.length },
			newlines,
		},
	};
}

export interface SavedChecks {
	/** (d) the file differs on the touched line only, and that line is one of `expectedSavedLines`. */
	pass: boolean;
	changed: number[];
	line: string | null;
	expected: string[];
	lines: { before: number; after: number };
}

/** (d) of a confirm round: the original bytes against the saved bytes, line by line (`\n`; a `\r` shows as a change). */
export function savedChecks(s: ImeSpot, original: string, saved: string, data: string): SavedChecks {
	const a = original.split('\n');
	const b = saved.split('\n');
	const changed: number[] = [];
	for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) changed.push(i);
	const expected = data === '' ? [] : expectedSavedLines(s, data);
	const line = b[s.line] ?? null;
	const pass = data !== '' && a.length === b.length && changed.length === 1 && changed[0] === s.line && line !== null && expected.includes(line);
	return { pass, changed, line, expected, lines: { before: a.length, after: b.length } };
}

export interface PageKey {
	key: string;
	keyCode?: number;
	at: number;
}
export interface PageEvent {
	type: string;
	at: number;
}
/**
 * Whether a conversion is still open after the events the page saw: the last compositionstart / compositionupdate /
 * compositionend is not a compositionend. Decided by the last event, not by counting: WebKit may send a second
 * compositionstart inside one conversion (the task spot, device runs 2・3: start, update…, start, update, end = closed).
 */
export function compositionOpen(inputs: PageEvent[]): boolean {
	const comp = inputs.filter((x) => x.type === 'compositionstart' || x.type === 'compositionupdate' || x.type === 'compositionend');
	const last = comp[comp.length - 1];
	return !!last && last.type !== 'compositionend';
}

/**
 * Why the driver's inputsource restore did not put the user's source back (null = it did). The answer is
 * `{result, refocus, front, user_input_source}` (req74-gate.sh); `result` = realinput's `inputsource set`
 * (`{requested, enable_err, select_err, now}`, realinput.swift) or `{error}`. `enable_err` is not looked at (an input
 * mode's method may answer non-zero there); the selection is judged by `select_err` and by reading back `now.id`.
 * A null answer (no operator) is not a failure.
 */
export function restoreFailure(a: Record<string, unknown> | null): string | null {
	if (!a) return null;
	const user = typeof a.user_input_source === 'string' ? a.user_input_source : '';
	if (user === '') return "the driver never read the user's input source (user_input_source empty)";
	const r = a.result as { error?: unknown; requested?: unknown; select_err?: unknown; now?: { id?: unknown } | null } | null | undefined;
	if (!r || typeof r !== 'object') return 'no result in the answer';
	if (r.error) return `the driver answered an error: ${String(r.error)}`;
	if (r.requested !== user) return `the request was ${JSON.stringify(r.requested ?? null)}, not the user's ${JSON.stringify(user)}`;
	if (r.select_err !== 0) return `TISSelectInputSource answered ${JSON.stringify(r.select_err ?? null)}`;
	if (r.now?.id !== r.requested) return `the source read back as ${JSON.stringify(r.now?.id ?? null)}, not ${JSON.stringify(r.requested)}`;
	return null;
}

export interface ReturnSeen {
	/** An Enter keydown (keyCode 13, or 229 = the IME took it) reached the page in the round. */
	enter: boolean;
	/** That keydown and the (last) compositionend are within `windowMs` of each other (the Return is what confirmed). */
	near: boolean;
	/** The smallest |keydown − compositionend| in ms (null when either is missing). */
	gap_ms: number | null;
}
/**
 * Whether the Return confirmed the conversion: an Enter keydown reached the page and the compositionend came within
 * `windowMs` of it. WebKit fires the Enter keydown (keyCode 229, isComposing false) right after the compositionend
 * (the device runs 2・3 of 2026-12-10), so the order is not required, only the nearness.
 */
export function returnSeen(keys: PageKey[], inputs: PageEvent[], windowMs = 1_000): ReturnSeen {
	const enters = keys.filter((k) => k.key === 'Enter' && (k.keyCode === 13 || k.keyCode === 229));
	const ends = inputs.filter((x) => x.type === 'compositionend');
	const end = ends[ends.length - 1];
	if (enters.length === 0 || !end) return { enter: enters.length > 0, near: false, gap_ms: null };
	const gap = Math.min(...enters.map((k) => Math.abs(k.at - end.at)));
	return { enter: true, near: gap <= windowMs, gap_ms: gap };
}

export interface CancelChecks {
	/** (e) the composition showed non-ASCII on the face; after the Esc the face's text is the original's, the same blocks, nothing non-ASCII left, not dirty. */
	e: boolean;
	detail: Record<string, unknown>;
}
/** The face while composing and right after the Esc (read before the input source is put back). */
export interface CancelDuring {
	/** The face's text while the conversion was open (before the Esc). */
	composing: string;
	/** The Unsaved badge after the Esc. */
	dirty: boolean;
}

/** (e) of a cancel round. `ends` = the data of every compositionend the page saw (recorded; the face decides). */
export function cancelChecks(before: FaceState, after: FaceState, ends: Array<string | null | undefined>, during: CancelDuring): CancelChecks {
	const sameText = after.text === before.text;
	const sameBlocks = after.blocks.length === before.blocks.length && after.blocks.every((b, i) => b.type === before.blocks[i]?.type && b.text === before.blocks[i]?.text);
	const clean = !nonAscii(after.text);
	const composed = nonAscii(during.composing);
	return {
		e: composed && sameText && sameBlocks && clean && !during.dirty,
		detail: { composing_had_non_ascii: composed, same_text: sameText, same_blocks: sameBlocks, no_non_ascii: clean, dirty: during.dirty, ends, blocks: { before: before.blocks.length, after: after.blocks.length } },
	};
}

/**
 * (f) of a cancel round: the file's bytes after the real Command + S are the original's, and when the face was dirty the
 * save came back ok (a refused or lost save must not pass as "nothing written").
 */
export function cancelSavedCheck(original: string, saved: string, dirty: boolean, saveOk: boolean): boolean {
	return saved === original && (!dirty || saveOk);
}
