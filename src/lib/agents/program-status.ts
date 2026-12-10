/**
 * OSC 7501 (Program Status Protocol rev 0.4) on the built-in terminal (req 94, contracts 3 and 12).
 *
 * Pure functions: reading a report body, the fixed reply to the query `?`, and the per-terminal
 * table of records (root + children). `attachProgramStatus` hooks the reader into xterm.js.
 *
 * Every limit and character rule is checked before the table is touched. The terminal only ever
 * writes back the fixed reply; nothing from a report is echoed to the PTY.
 */

export const PROGRAM_STATUS_OSC = 7501;

/** The fixed answer to the query `?` (ST = ESC \). It carries nothing from any report. */
export const PROGRAM_STATUS_QUERY_REPLY =
	'\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\';

/**
 * The limits of rev 0.4. body = the text between `7501;` and ST (what xterm.js hands the OSC
 * handler): 4096 - "ESC ] 7501 ;" (7) - "ESC \" (2) = 4087 bytes.
 */
export const PROGRAM_STATUS_LIMITS = {
	body: 4087,
	key: 16,
	msgEncoded: 2732,
	msgDecoded: 2048,
	titleEncoded: 256,
	titleDecoded: 192,
	app: 32,
	id: 128,
	idSegment: 32,
	idDepth: 8,
	records: 256,
} as const;

export type RecordState = 'idle' | 'working' | 'done' | 'blocked' | 'error';
export type BlockedKind = 'permission' | 'question' | 'auth';

export interface ProgramStatusReport {
	state: RecordState | 'clear';
	/** null = the root record */
	id: string | null;
	/** Only while blocked. Unknown values are null. */
	kind: BlockedKind | null;
	/** 0-100 integer, only while working / blocked */
	progress: number | null;
	/** [A-Za-z0-9_.+-]{1,32}, otherwise null */
	app: string | null;
	/** Decoded UTF-8 */
	title: string | null;
	/** Decoded UTF-8 */
	msg: string | null;
}

export type ParsedProgramStatus = { kind: 'query' } | { kind: 'report'; report: ProgramStatusReport } | null;

const STATES: ReadonlySet<string> = new Set(['idle', 'working', 'done', 'blocked', 'error', 'clear']);
const KINDS: ReadonlySet<string> = new Set(['permission', 'question', 'auth']);
const KEY_RE = /^[a-z]+$/;
const APP_RE = /^[A-Za-z0-9_.+-]+$/;
const ID_SEGMENT_RE = /^[A-Za-z0-9_.-]+$/;
const PROGRESS_RE = /^\d{1,3}$/;
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
// C0, DEL and C1 controls.
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f]/;

const utf8 = new TextEncoder();

function byteLength(text: string): number {
	return utf8.encode(text).length;
}

function validId(id: string): boolean {
	if (id.length === 0 || id.length > PROGRAM_STATUS_LIMITS.id) return false;
	const segments = id.split('/');
	if (segments.length > PROGRAM_STATUS_LIMITS.idDepth) return false;
	return segments.every((s) => s.length > 0 && s.length <= PROGRAM_STATUS_LIMITS.idSegment && ID_SEGMENT_RE.test(s));
}

/** base64 → UTF-8 text within the limits, or undefined when the report must be discarded. */
function decodeText(encoded: string, maxEncoded: number, maxDecoded: number): string | undefined {
	if (encoded.length > maxEncoded) return undefined;
	if (!BASE64_RE.test(encoded) || encoded.length % 4 === 1) return undefined;
	let binary: string;
	try {
		binary = atob(encoded);
	} catch {
		return undefined;
	}
	if (binary.length > maxDecoded) return undefined;
	const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
	let text: string;
	try {
		text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	} catch {
		return undefined;
	}
	if (CONTROL_RE.test(text)) return undefined;
	return text;
}

/**
 * Reads a body as the spec says. null = discard the whole report (body over the limit, a key over
 * 16 bytes, no / unknown state, a bad id, msg / title that cannot be decoded, are over the limits or
 * carry control characters). `?` (blanks around allowed) is the query. Malformed pairs are skipped,
 * the last value of a key wins, unknown keys are ignored.
 */
export function parseProgramStatus(body: string): ParsedProgramStatus {
	if (byteLength(body) > PROGRAM_STATUS_LIMITS.body) return null;
	if (body.trim() === '?') return { kind: 'query' };

	const values = new Map<string, string>();
	for (const pair of body.split(':')) {
		const eq = pair.indexOf('=');
		if (eq < 0) continue;
		const key = pair.slice(0, eq);
		const value = pair.slice(eq + 1);
		if (key.length === 0) continue;
		if (byteLength(key) > PROGRAM_STATUS_LIMITS.key) return null;
		if (!KEY_RE.test(key)) continue;
		if (CONTROL_RE.test(value)) continue;
		values.set(key, value);
	}

	const state = values.get('state');
	if (state === undefined || !STATES.has(state)) return null;

	let id: string | null = null;
	const rawId = values.get('id');
	if (rawId !== undefined) {
		if (!validId(rawId)) return null;
		id = rawId;
	}

	let msg: string | null = null;
	const rawMsg = values.get('msg');
	if (rawMsg !== undefined) {
		const decoded = decodeText(rawMsg, PROGRAM_STATUS_LIMITS.msgEncoded, PROGRAM_STATUS_LIMITS.msgDecoded);
		if (decoded === undefined) return null;
		msg = decoded === '' ? null : decoded;
	}

	let title: string | null = null;
	const rawTitle = values.get('title');
	if (rawTitle !== undefined) {
		const decoded = decodeText(rawTitle, PROGRAM_STATUS_LIMITS.titleEncoded, PROGRAM_STATUS_LIMITS.titleDecoded);
		if (decoded === undefined) return null;
		title = decoded === '' ? null : decoded;
	}

	const rawApp = values.get('app');
	const app =
		rawApp !== undefined && rawApp.length <= PROGRAM_STATUS_LIMITS.app && APP_RE.test(rawApp) ? rawApp : null;

	const rawKind = values.get('kind');
	const kind = state === 'blocked' && rawKind !== undefined && KINDS.has(rawKind) ? (rawKind as BlockedKind) : null;

	let progress: number | null = null;
	const rawProgress = values.get('progress');
	if ((state === 'working' || state === 'blocked') && rawProgress !== undefined && PROGRESS_RE.test(rawProgress)) {
		const n = Number(rawProgress);
		if (n <= 100) progress = n;
	}

	return {
		kind: 'report',
		report: { state: state as ProgramStatusReport['state'], id, kind, progress, app, title, msg },
	};
}

export interface ProgramStatusRecord {
	id: string | null;
	state: RecordState;
	kind: BlockedKind | null;
	progress: number | null;
	app: string | null;
	title: string | null;
	msg: string | null;
	changed_at_ms: number;
}

function sameContent(a: ProgramStatusRecord, b: ProgramStatusReport): boolean {
	return (
		a.state === b.state &&
		a.kind === b.kind &&
		a.progress === b.progress &&
		a.app === b.app &&
		a.title === b.title &&
		a.msg === b.msg
	);
}

function isTransient(state: RecordState): boolean {
	return state === 'working' || state === 'blocked';
}

/** The table of records of one terminal (root + children, at most 256). */
export class ProgramStatusRecords {
	readonly #now: () => number;
	/** Insertion order = the order the ids were first seen. The root has the key null. */
	readonly #records = new Map<string | null, ProgramStatusRecord>();

	constructor(now: () => number = () => Date.now()) {
		this.#now = now;
	}

	/**
	 * Applies a report. clear removes the id and everything under it (no id: everything). A report
	 * replaces the record whole; the same content again keeps changed_at_ms and returns false. A new
	 * id beyond 256 records drops the record with the oldest changed_at_ms. Returns whether the table
	 * changed.
	 */
	apply(report: ProgramStatusReport): boolean {
		if (report.state === 'clear') return this.#clear(report.id);
		const existing = this.#records.get(report.id);
		if (existing && sameContent(existing, report)) return false;
		if (!existing && this.#records.size >= PROGRAM_STATUS_LIMITS.records) this.#dropOldest();
		this.#records.set(report.id, {
			id: report.id,
			state: report.state,
			kind: report.kind,
			progress: report.progress,
			app: report.app,
			title: report.title,
			msg: report.msg,
			changed_at_ms: this.#now(),
		});
		return true;
	}

	/** The shell process ended: drop working / blocked, keep done / error / idle. Returns whether the table changed. */
	onProcessExit(): boolean {
		let changed = false;
		for (const [key, record] of [...this.#records]) {
			if (isTransient(record.state)) {
				this.#records.delete(key);
				changed = true;
			}
		}
		return changed;
	}

	/** The root first (if any), then the children in the order they were first seen. */
	snapshot(): ProgramStatusRecord[] {
		const out: ProgramStatusRecord[] = [];
		const root = this.#records.get(null);
		if (root) out.push({ ...root });
		for (const [key, record] of this.#records) if (key !== null) out.push({ ...record });
		return out;
	}

	get size(): number {
		return this.#records.size;
	}

	#clear(id: string | null): boolean {
		if (id === null) {
			const changed = this.#records.size > 0;
			this.#records.clear();
			return changed;
		}
		let changed = false;
		const prefix = `${id}/`;
		for (const key of [...this.#records.keys()]) {
			if (key !== null && (key === id || key.startsWith(prefix))) {
				this.#records.delete(key);
				changed = true;
			}
		}
		return changed;
	}

	#dropOldest(): void {
		let oldestKey: string | null | undefined;
		let oldestAt = Infinity;
		for (const [key, record] of this.#records) {
			if (record.changed_at_ms < oldestAt) {
				oldestAt = record.changed_at_ms;
				oldestKey = key;
			}
		}
		if (oldestKey !== undefined) this.#records.delete(oldestKey);
	}
}

/**
 * Hooks OSC 7501 into xterm.js. `?` hands PROGRAM_STATUS_QUERY_REPLY to sink.send synchronously
 * (so it reaches the PTY before the DA1 answer); a report goes to sink.onReport; a discarded body
 * does nothing. The handler always returns true (xterm.js's default handling is never reached).
 */
export function attachProgramStatus(
	term: {
		parser: {
			registerOscHandler(ident: number, callback: (data: string) => boolean | Promise<boolean>): { dispose(): void };
		};
	},
	sink: { send(bytes: Uint8Array): void; onReport(report: ProgramStatusReport): void },
): { dispose(): void } {
	const reply = utf8.encode(PROGRAM_STATUS_QUERY_REPLY);
	const handler = term.parser.registerOscHandler(PROGRAM_STATUS_OSC, (data) => {
		const parsed = parseProgramStatus(data);
		if (parsed?.kind === 'query') sink.send(reply.slice());
		else if (parsed?.kind === 'report') sink.onReport(parsed.report);
		return true;
	});
	return { dispose: () => handler.dispose() };
}
