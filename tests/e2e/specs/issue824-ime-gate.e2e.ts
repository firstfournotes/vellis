import { browser } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
	clickExplorerRow,
	emitMenu,
	installGateRecorder,
	MD_FACE,
	readCapturedIpc,
	readGateRecord,
	report,
	restoreGateRecorder,
	setIpcCapture,
	SHOTS_DIR,
	UNSAVED_BADGE,
	waitForAppMounted,
	waitForExplorerRow,
} from '../gate-helpers';
import {
	cancelChecks,
	cancelSavedCheck,
	compositionOpen,
	confirmChecks,
	GATE,
	IME_BLOCKS_FILE,
	IME_BLOCKS_TITLE,
	IME_BLOCKS_TYPES,
	IME_FIXTURES,
	IME_KANA,
	IME_ROMAJI,
	IME_SPOTS,
	IME_STAGE,
	nonAscii,
	restoreFailure,
	returnSeen,
	savedChecks,
	type FaceState,
	type ImeSpot,
} from '../issue824-ime-kit';

/**
 * Issue #824 — 要件74 gate 1 (B.1 前半), the machine part: the Japanese IME confirmed with Return and cancelled with Esc,
 * at each kind of block of the Markdown face (docs/requirements/req-74.md「人間ゲート」1; 由谷 tried it by hand 2026-11-20,
 * all OK — this keeps it from coming back broken).
 *
 * The places (tests/e2e/issue824-ime-kit.ts IME_SPOTS, the fixtures ime-blocks.md / ime-empty.md of
 * scripts/gate-device/req74-fixtures.sh): a paragraph・a heading・a list item・a task・a quote・a table cell・an empty
 * paragraph・right after a bold word・the start and the end of a line (two spots) = 10 spots. At each spot, on a fresh face
 * (the file's bytes put back, the file opened again):
 *
 *  - confirm: a real click puts the caret at the spot, "nihon" typed through the IME by the driver (`ime-type`:
 *    Kotoeri Romaji, HID keys one by one, no Space = no conversion, Return confirms), then
 *      (a) one compositionend, its data all non-ASCII (にほん)
 *      (b) that text is in the face's text once more than before, right before / after the marker, in the marker's block
 *          (of the same kind)
 *      (c) the number of blocks and of line breaks of the face's text unchanged
 *      (d) a real Command + S (the driver's real key): the file differs from the original on the touched line only, and
 *          that line is the original line with the text put in at the spot (line breaks and the final newline the same)
 *  - cancel: the same typing left composing (`confirm: false`, the input source left Japanese, no refocus), then a real
 *    Esc twice on the HID route without repairing the front (`ime-keys`), then
 *      (e) the face's text is the original's, the same blocks, nothing non-ASCII left (the compositionend data recorded)
 *      (f) a real Command + S anyway: the file's bytes are the original's
 *  - the file is put back to its original bytes after every round
 *
 * Environment, not product (the same split as req74-gate.e2e.ts): the user at the keyboard (the idle), the window not in
 * front, a spot not inside the face's visible part even after scrolling (not clicked), a click the page did not see → an
 * environment row and the it ends (`environment:`); the IME not starting a conversion (no compositionstart) → an
 * environment row for that round and the next round goes on. Judgements are the rows with `pass` (gate "issue824") in
 * `$VELLIS_GATE_SHOTS/req74-report.jsonl`; the operator steps go through `<SHOTS_DIR>/req74-op/req-<n>.json` (the same
 * files the driver's `operate` reads).
 *
 * Runs only under `scripts/gate-device/req74-gate.sh` with VELLIS_GATE_REQ74_STAGE=ime (VELLIS_GATE_DEVICE=1). Most helpers
 * below are copies of req74-gate.e2e.ts's, trimmed to what this spec uses (a spec is not imported: its describe would
 * run too); `facePoint` / `clickSpot` are this spec's own.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const VARIANT = process.env.VELLIS_GATE_VARIANT ?? 'dev';
const OPERATOR = process.env.VELLIS_GATE_REQ74_OPERATOR === '1';
const IME_ON = (process.env.VELLIS_GATE_REQ74_STAGE ?? '').split(',').some((p) => p.trim() === IME_STAGE);
const root = process.env.VELLIS_E2E_INITIAL_ROOT ?? '';
const axtool = process.env.VELLIS_GATE_AXTOOL ?? '';
const realinput = process.env.VELLIS_GATE_REALINPUT ?? '';
const bin = process.env.VELLIS_GATE_BIN ?? '';
const REPORT = 'req74-report.jsonl';
const OP_DIR = path.join(SHOTS_DIR, 'req74-op');

const fileOf = (rel: string) => path.join(root, rel);
const uriOf = (rel: string) => `file://${fileOf(rel).split(path.sep).join('/')}`;

/** macOS virtual keycodes (US ANSI). */
const KEY = { s: 1, r: 15, escape: 53 } as const;

const DIFF = '[data-testid="editor-diff"]';
const DIFF_CLOSE = '[data-testid="editor-diff-close"]';
const CALIBRATION_BAR = 'footer.status-bar';

// --- the tools (pid-pinned child processes) ---------------------------------------------------

function tool(exe: string, args: string[]): Record<string, unknown>[] {
	let out: string;
	try {
		out = execFileSync(exe, args, { encoding: 'utf8', timeout: 30_000, env: { ...process.env, AXTOOL_EXPECT_EXE: bin, REALINPUT_EXPECT_EXE: bin } });
	} catch (e) {
		const err = e as { stderr?: string; message?: string };
		throw new Error(`${path.basename(exe)} ${args.join(' ')} failed: ${err.stderr?.trim() || err.message}`);
	}
	return out.split('\n').filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>);
}
const ax = (args: string[]) => tool(axtool, args);
const ri = (args: string[]) => tool(realinput, args);

function appPid(): number {
	const pids = ax(['pids-of-exe', bin]).map((r) => r.pid as number);
	if (pids.length !== 1) throw new Error(`expected one app process of ${bin}, found ${JSON.stringify(pids)}`);
	return pids[0]!;
}

interface FrontInfo {
	ok: boolean;
	frontmost: boolean;
	frontmost_pid?: number;
	focused_window: { title: string } | null;
}
async function ensureFront(pid: number): Promise<FrontInfo> {
	let f = ri(['front', String(pid)])[0] as unknown as FrontInfo;
	if (!f.ok) {
		ax(['raise', String(pid), '0']);
		const deadline = Date.now() + 5_000;
		while (Date.now() < deadline) {
			await browser.pause(200);
			f = ri(['front', String(pid)])[0] as unknown as FrontInfo;
			if (f.ok) break;
		}
	}
	if (!f.ok) throw new Error(`the app is not frontmost with a focused window: ${JSON.stringify(f)}`);
	return f;
}

// --- the operator (scripts/gate-device/req74-gate.sh) ------------------------------------------

let opSeq = 0;
async function operator(step: string, args: Record<string, unknown> = {}, timeoutMs = 90_000): Promise<Record<string, unknown> | null> {
	if (!OPERATOR) return null;
	fs.mkdirSync(OP_DIR, { recursive: true });
	const seq = ++opSeq;
	const req = path.join(OP_DIR, `req-${seq}.json`);
	const ack = path.join(OP_DIR, `ack-${seq}.json`);
	const tmp = `${req}.tmp`;
	fs.writeFileSync(tmp, JSON.stringify({ seq, step, args, at: Date.now() }));
	fs.renameSync(tmp, req);
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (fs.existsSync(ack)) {
			const text = fs.readFileSync(ack, 'utf8');
			if (text.trim() !== '') {
				const answer = JSON.parse(text) as Record<string, unknown>;
				report(REPORT, { gate: 'operator', side: VARIANT, step, args, answer });
				return answer;
			}
		}
		await browser.pause(300);
	}
	throw new Error(`operator step ${step} (#${seq}) was not answered within ${timeoutMs} ms`);
}

// --- page hooks: mouse, keys, beforeinput and composition events ------------------------------------

interface MouseRec {
	type: string;
	clientX: number;
	clientY: number;
	target: string;
	at?: number;
}
interface KeyRec {
	keyCode?: number;
	isComposing?: boolean;
	key: string;
	meta: boolean;
	shift: boolean;
	at: number;
}
type PageInput = { type: string; at: number; target: string; data?: string | null; sel?: string | null };
interface Hooks {
	mouse: MouseRec[];
	keys: KeyRec[];
	inputs: PageInput[];
}
async function installHooks(): Promise<void> {
	await browser.execute(() => {
		const w = window as unknown as { __gate824?: Hooks };
		if (w.__gate824) return;
		const g: Hooks = { mouse: [], keys: [], inputs: [] };
		w.__gate824 = g;
		const describe = (t: EventTarget | null) => {
			const el = t as Element | null;
			if (!el || !el.tagName) return '';
			const cls = typeof el.className === 'string' && el.className ? `.${el.className.split(' ').join('.')}` : '';
			return `${el.tagName.toLowerCase()}${cls}`;
		};
		for (const type of ['mousedown', 'mouseup']) {
			window.addEventListener(type, (e) => {
				const m = e as MouseEvent;
				g.mouse.push({ type: m.type, clientX: m.clientX, clientY: m.clientY, target: describe(m.target), at: Date.now() });
			}, true);
		}
		window.addEventListener('keydown', (e) => g.keys.push({ key: e.key, meta: e.metaKey, shift: e.shiftKey, at: Date.now(), keyCode: e.keyCode, isComposing: e.isComposing }), true);
		// Where the DOM selection is when the event fires (the IME places its text there): the nearest block element.
		const selAt = () => {
			const n = document.getSelection()?.anchorNode ?? null;
			const el = n instanceof Element ? n : (n?.parentElement ?? null);
			const b = el?.closest('td, th, p, li, h1, h2, h3, pre, blockquote, div.ProseMirror');
			return b ? `${b.tagName.toLowerCase()}:${(b.textContent ?? '').slice(0, 16)}@${document.getSelection()?.anchorOffset ?? '?'}` : null;
		};
		window.addEventListener('beforeinput', (e) => g.inputs.push({ type: (e as InputEvent).inputType, at: Date.now(), target: describe(e.target), data: (e as InputEvent).data, sel: selAt() }), true);
		for (const type of ['compositionstart', 'compositionupdate', 'compositionend']) window.addEventListener(type, (e) => g.inputs.push({ type, at: Date.now(), target: describe(e.target), data: (e as CompositionEvent).data, sel: selAt() }), true);
	});
}
async function hooks(): Promise<Hooks> {
	return browser.execute(() => {
		const g = (window as unknown as { __gate824?: Hooks }).__gate824;
		if (!g) throw new Error('hooks are not installed');
		return JSON.parse(JSON.stringify(g)) as Hooks;
	});
}
async function mouseMark(): Promise<number> {
	return (await hooks()).mouse.length;
}
async function mouseAfter(mark: number): Promise<MouseRec[]> {
	return (await hooks()).mouse.slice(mark);
}
async function pageMark(): Promise<{ keys: number; mouse: number; inputs: number }> {
	const h = await hooks();
	return { keys: h.keys.length, mouse: h.mouse.length, inputs: h.inputs.length };
}
async function pageSince(m: { keys: number; mouse: number; inputs: number }) {
	const h = await hooks();
	return { keys: h.keys.slice(m.keys), mouse: h.mouse.slice(m.mouse), inputs: h.inputs.slice(m.inputs) };
}
const compositionEnds = (inputs: PageInput[]) => inputs.filter((x) => x.type === 'compositionend');
const compositionStarts = (inputs: PageInput[]) => inputs.filter((x) => x.type === 'compositionstart');

/** The compositionend data of a round (what the kit's checks take as `ends`). */
const endsOf = (inputs: PageInput[]) => compositionEnds(inputs).map((e) => e.data ?? null);
/** What the page saw in a round, slimmed for the report. */
const pageSeen = (seen: { keys: KeyRec[]; inputs: PageInput[] }) => ({
	keys: seen.keys.map((k) => ({ key: k.key, keyCode: k.keyCode ?? null, isComposing: k.isComposing ?? null })),
	inputs: seen.inputs.map((x) => ({ type: x.type, data: x.data ?? null, sel: x.sel ?? null })),
});

// --- page helpers ----------------------------------------------------------------------------------

async function exists(selector: string): Promise<boolean> {
	return browser.execute((s) => document.querySelector(s) !== null, selector);
}
async function waitFor(selector: string, what: string, timeout = 20_000): Promise<void> {
	await browser.waitUntil(async () => exists(selector), { timeout, timeoutMsg: `${what}: ${selector} never appeared` });
}
interface Rect {
	x: number;
	y: number;
	width: number;
	height: number;
}
async function rectOf(selector: string): Promise<Rect | null> {
	return browser.execute((s) => {
		const el = document.querySelector(s);
		if (!el) return null;
		const r = el.getBoundingClientRect();
		return { x: r.x, y: r.y, width: r.width, height: r.height };
	}, selector);
}
async function closeOverlays(): Promise<string[]> {
	return browser.execute(() => {
		const click = (s: string) => {
			const el = document.querySelector(s) as HTMLElement | null;
			if (el) el.click();
			return el !== null;
		};
		const out: string[] = [];
		if (click('[data-testid="find-in-folder-close"]')) out.push('find-in-folder');
		if (click('[data-testid="find-close"]')) out.push('find-bar');
		if (click('[data-testid="go-to-close"]')) out.push('go-to-bar');
		if (click('.update-banner .update-close')) out.push('update-banner');
		if (document.querySelector('.context-menu')) {
			document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
			out.push('context-menu');
		}
		return out;
	});
}

// --- files outside the app ---------------------------------------------------------------------------

/** As an editor saves: write a sibling and rename it over the file (a new inode). */
function writeAtomic(abs: string, content: string | Buffer): void {
	const tmp = `${abs}.req74-tmp`;
	fs.writeFileSync(tmp, content);
	fs.renameSync(tmp, abs);
}
function readBytes(rel: string): string {
	return fs.readFileSync(fileOf(rel), 'utf8');
}
const snapshotsDir = () => path.join(root, '.vellis', 'snapshots');
function snapshotCount(): number {
	return fs.existsSync(snapshotsDir()) ? fs.readdirSync(snapshotsDir()).length : 0;
}
function tmpLeftovers(): string[] {
	const out: string[] = [];
	const walk = (d: string) => {
		for (const name of fs.readdirSync(d)) {
			const abs = path.join(d, name);
			if (name.endsWith('.vellis-tmp')) out.push(path.relative(root, abs));
			if (fs.statSync(abs).isDirectory() && name !== '.vellis') walk(abs);
		}
	};
	walk(root);
	return out;
}
/** The `save_document` round trips captured since `mark`. */
async function savesSince(mark: number) {
	return (await readCapturedIpc()).slice(mark).filter((c) => c.cmd === 'save_document');
}
async function captureMark(): Promise<number> {
	return (await readCapturedIpc()).length;
}

// --- real input: the screen (calibration as req74-gate.e2e.ts) -------------------------------------------

interface Screen {
	pid: number;
	frame: { x: number; y: number; w: number; h: number; number: number };
	dx: number;
	dy: number;
	route: 'pid' | 'hid';
}
let screen: Screen | null = null;
function toScreen(clientX: number, clientY: number): { x: number; y: number } {
	if (!screen) throw new Error('screen not calibrated');
	return { x: Math.round(screen.frame.x + screen.dx + clientX), y: Math.round(screen.frame.y + screen.dy + clientY) };
}
function refreshFrame(pid: number): void {
	if (!screen) return;
	const wins = ax(['cgwins', String(pid)]).filter((w) => w.onscreen === true);
	const w = wins.sort((a, b) => (b.w as number) * (b.h as number) - (a.w as number) * (a.h as number))[0];
	if (w) screen.frame = { x: w.x as number, y: w.y as number, w: w.w as number, h: w.h as number, number: w.number as number };
}
let realInputBlocked: string | null = null;
let calibrationBlocked: string | null = null;
async function calibrate(pid: number): Promise<void> {
	const wins = ax(['cgwins', String(pid)]).filter((w) => w.onscreen === true);
	if (wins.length === 0) throw new Error('the test app has no on-screen window');
	const w = wins.sort((a, b) => (b.w as number) * (b.h as number) - (a.w as number) * (a.h as number))[0]!;
	const inner = await browser.execute(() => ({ innerWidth: window.innerWidth, innerHeight: window.innerHeight }));
	const guess = { dx: Math.round(((w.w as number) - inner.innerWidth) / 2), dy: (w.h as number) - inner.innerHeight };
	screen = { pid, frame: { x: w.x as number, y: w.y as number, w: w.w as number, h: w.h as number, number: w.number as number }, dx: guess.dx, dy: guess.dy, route: 'pid' };
	const block = (item: string, extra: Record<string, unknown>) => {
		calibrationBlocked = item;
		realInputBlocked = item;
		report(REPORT, { gate: 'environment', side: VARIANT, of: GATE, item, reason: item, ...extra });
	};
	if (!OPERATOR) {
		block('no operator: the calibration click cannot be sent, so no real input in this run', {});
		return;
	}
	try {
		await ensureFront(pid);
	} catch (e) {
		block(`the app could not be brought to the front for the calibration click (${String(e)})`, {});
		return;
	}
	const bar = await rectOf(CALIBRATION_BAR);
	const toolbar = await rectOf('article.viewer .viewer-toolbar');
	const candidates: Array<{ name: string; x: number; y: number }> = [];
	if (bar) {
		const cy = Math.round(bar.y + bar.height / 2);
		candidates.push({ name: 'status bar centre', x: Math.round(bar.x + bar.width / 2), y: cy });
		candidates.push({ name: 'status bar left', x: Math.round(bar.x + 24), y: cy });
	}
	if (toolbar) candidates.push({ name: 'viewer toolbar right end', x: Math.round(toolbar.x + toolbar.width - 40), y: Math.round(toolbar.y + toolbar.height / 2) });
	const tried: Array<Record<string, unknown>> = [];
	let chosen: { name: string; x: number; y: number; s: { x: number; y: number } } | null = null;
	for (const c of candidates) {
		const s = toScreen(c.x, c.y);
		const at = await operator('windowat', { x: s.x, y: s.y });
		tried.push({ candidate: c, screen: s, windowat: at });
		if (at?.app_window === true) {
			chosen = { ...c, s };
			break;
		}
	}
	if (!chosen) {
		block('no calibration point lies under the app’s own window (something covers the status bar and the toolbar); no real input in this run', { tried });
		return;
	}
	let md: MouseRec | undefined;
	const attempts: Array<{ route: string; answer: Record<string, unknown> | null }> = [];
	for (const route of ['hid', 'pid'] as const) {
		const before = await mouseMark();
		const answer = await operator('click', { x: chosen.s.x, y: chosen.s.y, route }, 240_000);
		await browser.pause(400);
		attempts.push({ route, answer });
		if (answer?.idle_short === true) {
			block(`the user was at the keyboard (idle ${String(answer.idle_s)} s) when the calibration click was due; no real input in this run`, { answer });
			return;
		}
		md = (await mouseAfter(before)).find((m) => m.type === 'mousedown');
		if (md) {
			screen.route = route;
			break;
		}
	}
	if (!md) {
		block(`the calibration click at ${chosen.name} was not seen by the page on either route; no real input in this run`, { chosen, attempts });
		return;
	}
	const measured = { dx: chosen.s.x - screen.frame.x - md.clientX, dy: chosen.s.y - screen.frame.y - md.clientY };
	const drift = { dx: measured.dx - guess.dx, dy: measured.dy - guess.dy };
	screen.dx = measured.dx;
	screen.dy = measured.dy;
	report(REPORT, { gate: 'calibration', side: VARIANT, of: GATE, pid, window: w, inner, guess, measured, drift, mousedown: md, chosen, tried, attempts });
	if (Math.abs(drift.dx) > 4 || Math.abs(drift.dy) > 4) block(`the calibration click drifted by ${JSON.stringify(drift)}; no real input in this run`, { drift });
}
function requireRealInput(): void {
	if (realInputBlocked) throw new Error(`environment: ${realInputBlocked}`);
}
/** An environment row that ends the it and blocks the later real input (the user at the keyboard, the front lost …). */
function environment(gate: number | string, item: string, extra: Record<string, unknown> = {}): never {
	const frontApp = (extra.answer as { front_app?: unknown } | undefined)?.front_app ?? null;
	const reason = `${item}${frontApp ? ` (front app: ${JSON.stringify(frontApp)})` : ''}`;
	realInputBlocked = reason;
	report(REPORT, { gate: 'environment', side: VARIANT, of: gate, item, reason, ...extra });
	throw new Error(`environment: ${reason}`);
}
/** An environment row that does NOT end the it nor block the later real input (one round not reached). */
function environmentRow(gate: number | string, item: string, extra: Record<string, unknown> = {}): void {
	report(REPORT, { gate: 'environment', side: VARIANT, of: gate, item, reason: item, ...extra });
}
/** A real key through the operator (sent only in front, only when the user is idle). */
async function realKey(keycode: number, mods: string[] = [], settleMs = 600): Promise<Record<string, unknown> | null> {
	requireRealInput();
	const a = await operator('key', { keycode, mods }, 240_000);
	if (a && a.idle_short === true) environment(GATE, `the user was at the keyboard (idle ${String(a.idle_s)} s) when keycode ${keycode} [${mods.join('+')}] was due; the key was not sent`, { answer: a });
	if (a && a.sent !== true) environment(GATE, `the driver could not bring the window to the front for keycode ${keycode} [${mods.join('+')}]; the key was not sent`, { answer: a });
	await browser.pause(settleMs);
	return a;
}
/** A real single click at a viewport point (the calibrated route first). */
async function realClick(clientX: number, clientY: number): Promise<{ sent: boolean; recorded: boolean; answers: Array<Record<string, unknown> | null> }> {
	requireRealInput();
	refreshFrame(screen!.pid);
	const s = toScreen(clientX, clientY);
	const answers: Array<Record<string, unknown> | null> = [];
	const routes = screen!.route === 'hid' ? ['hid', 'pid'] : ['pid', 'hid'];
	for (const route of routes) {
		const before = await mouseMark();
		const a = await operator('click', { x: s.x, y: s.y, route }, 240_000);
		answers.push(a);
		if (a && a.idle_short === true) environment(GATE, `the user was at the keyboard (idle ${String(a.idle_s)} s) when the click at (${s.x}, ${s.y}) was due; not sent`, { answer: a });
		if (a && a.front === false) environment(GATE, `the driver could not bring the window to the front for the click at (${s.x}, ${s.y}); not sent`, { answer: a });
		await browser.pause(400);
		const rec = (await mouseAfter(before)).find((m) => m.type === 'mousedown');
		if (a?.sent === true && rec) return { sent: true, recorded: true, answers };
	}
	return { sent: answers.some((a) => a?.sent === true), recorded: false, answers };
}

// --- judgement rows ------------------------------------------------------------------------------------

function judge(item: string, pass: boolean, extra: Record<string, unknown> = {}): boolean {
	report(REPORT, { gate: GATE, side: VARIANT, item, pass, ...extra });
	return pass;
}
function fact(item: string, extra: Record<string, unknown> = {}): void {
	report(REPORT, { gate: GATE, side: VARIANT, item, ...extra });
}
function skipped(item: string, why: string): void {
	report(REPORT, { gate: GATE, side: VARIANT, item, note: `skipped: ${why}` });
}
function needsReal(what: string): boolean {
	if (!OPERATOR || realInputBlocked) {
		skipped(what, realInputBlocked ?? 'no operator');
		return false;
	}
	return true;
}

// --- the Markdown face ------------------------------------------------------------------------------------

interface MdDoc extends FaceState {
	blocks: Array<{ type: string; text: string; level?: number }>;
}
/** The face's document: ProseMirror's own (the root's `pmViewDesc.node`), else the DOM's text. */
async function mdDoc(): Promise<MdDoc | null> {
	return browser.execute((sel) => {
		interface PMNodeLike {
			type: { name: string };
			textContent: string;
			attrs: Record<string, unknown>;
			content: { size: number };
			forEach(f: (c: PMNodeLike) => void): void;
			textBetween(from: number, to: number, block?: string, leaf?: string): string;
		}
		const el = document.querySelector(sel) as (HTMLElement & { pmViewDesc?: { node?: PMNodeLike } }) | null;
		if (!el) return null;
		const node = el.pmViewDesc?.node;
		if (node && typeof node.textBetween === 'function') {
			const blocks: Array<{ type: string; text: string; level?: number }> = [];
			node.forEach((c) => blocks.push({ type: c.type.name, text: c.textContent, ...(typeof c.attrs.level === 'number' ? { level: c.attrs.level } : {}) }));
			return { text: node.textBetween(0, node.content.size, '\n', ' '), blocks };
		}
		return { text: el.innerText, blocks: Array.from(el.children).map((c) => ({ type: c.tagName.toLowerCase(), text: c.textContent ?? '' })) };
	}, MD_FACE);
}
async function mdText(): Promise<string> {
	return (await mdDoc())?.text ?? '';
}
async function faceState(): Promise<MdDoc> {
	return (await mdDoc()) ?? { text: '', blocks: [] };
}
/** The page's selection: collapsed and inside the face? */
async function mdSel(): Promise<{ collapsed: boolean; inFace: boolean; at: string | null }> {
	return browser.execute((sel) => {
		const s = document.getSelection();
		const face = document.querySelector(sel);
		if (!s || s.rangeCount === 0) return { collapsed: true, inFace: false, at: null };
		const range = s.getRangeAt(0);
		const n = range.startContainer;
		const el = n instanceof Element ? n : n.parentElement;
		const b = el?.closest('td, th, p, li, h1, h2, h3, blockquote');
		return { collapsed: s.isCollapsed, inFace: !!face && face.contains(range.startContainer), at: b ? `${b.tagName.toLowerCase()}:${(b.textContent ?? '').slice(0, 24)}@${range.startOffset}` : null };
	}, MD_FACE);
}
/** Where a real click would land at the spot (`facePoint`). */
interface FacePoint {
	x: number;
	y: number;
	/** Inside the face's visible part and the topmost element there is the face's (the margin only decides whether to scroll). */
	inside: boolean;
	/** The face's visible part: the window cut by every ancestor that clips (the scroll container `article.viewer` …). */
	box: { top: number; bottom: number; left: number; right: number };
	/** The px the nearest scroll container moved to bring the point to the middle of the box. */
	scrolled: number;
	/** The topmost element at the point (`document.elementFromPoint`): a band over the face (the status bar …) shows here. */
	hit: string | null;
}
/**
 * The viewport point of the spot: the caret point of character `at` of the first text node under the face that holds
 * `needle` (`at` = an index inside the needle, or 'end' = after it); `needle === null` = a few px right of the left edge of
 * the face's first paragraph (the empty paragraph). Unless the point already lies inside the face's visible part with a
 * margin (three line heights, at most a quarter of the part) from its top and bottom, the nearest scroll container that
 * overflows is moved so that the point comes to the middle of that part (as far as it can scroll): only that container's
 * `scrollTop`, the same mechanics as req74's `scrollLineIntoFace`, but to the middle. The visible part is the window cut
 * by every ancestor that clips; a band over it (the status bar, a sticky toolbar) is caught by `elementFromPoint`, which
 * must be inside the face.
 *
 * Issue #824 run 1 (2026-12-10): the last line of ime-blocks.md was drawn under the window's bottom band; the old check
 * (inside the window only) sent the click there and the page got no caret.
 */
async function facePoint(needle: string | null, at: number | 'end'): Promise<FacePoint | null> {
	return browser.execute(
		(sel, n, a) => {
			const face = document.querySelector(sel);
			if (!face) return null;
			let text: Text | null = null;
			let idx = -1;
			let el: Element | null = null;
			if (n === null) {
				el = face.querySelector(':scope > p:first-child');
			} else {
				const walker = document.createTreeWalker(face, NodeFilter.SHOW_TEXT);
				while (walker.nextNode()) {
					const t = walker.currentNode as Text;
					const ce = t.parentElement?.closest('[contenteditable]');
					if (ce && ce !== face && face.contains(ce) && ce.getAttribute('contenteditable') === 'false') continue;
					const i = t.data.indexOf(n);
					if (i < 0) continue;
					text = t;
					idx = i;
					el = t.parentElement;
					break;
				}
			}
			if (!el) return null;
			const measure = () => {
				if (text) {
					const off = idx + (a === 'end' ? n!.length : Number(a));
					const range = document.createRange();
					range.setStart(text, off);
					range.setEnd(text, off);
					const r = range.getClientRects()[0] ?? range.getBoundingClientRect();
					return { x: Math.round(r.x), y: Math.round(r.y + r.height / 2), h: Math.max(1, r.height) };
				}
				const r = el!.getBoundingClientRect();
				return { x: Math.round(r.x + 6), y: Math.round(r.y + r.height / 2), h: Math.max(1, r.height) };
			};
			const clipBox = () => {
				let top = 0;
				let left = 0;
				let bottom = window.innerHeight;
				let right = window.innerWidth;
				for (let p = el!.parentElement; p && p !== document.documentElement; p = p.parentElement) {
					const cs = getComputedStyle(p);
					if (!/auto|scroll|hidden|clip|overlay/.test(`${cs.overflowX} ${cs.overflowY}`)) continue;
					const r = p.getBoundingClientRect();
					top = Math.max(top, r.top);
					left = Math.max(left, r.left);
					bottom = Math.min(bottom, r.bottom);
					right = Math.min(right, r.right);
				}
				return { top, bottom, left, right };
			};
			const scroller = (() => {
				for (let p = el!.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
					if (p.scrollHeight > p.clientHeight && /auto|scroll|overlay/.test(getComputedStyle(p).overflowY)) return p;
				}
				return null;
			})();
			const ok = (q: { x: number; y: number; h: number }, b: { top: number; bottom: number; left: number; right: number }) => {
				const m = Math.min(3 * q.h, Math.max(0, (b.bottom - b.top) / 4));
				return q.x > b.left + 1 && q.x < b.right - 1 && q.y > b.top + m && q.y < b.bottom - m;
			};
			let p = measure();
			let box = clipBox();
			let scrolled = 0;
			if (!ok(p, box) && scroller) {
				const was = scroller.scrollTop;
				scroller.scrollTop = was + Math.round(p.y - (box.top + box.bottom) / 2);
				scrolled = scroller.scrollTop - was;
				p = measure();
				box = clipBox();
			}
			const within = (q: { x: number; y: number }, b: { top: number; bottom: number; left: number; right: number }) => q.x > b.left + 1 && q.x < b.right - 1 && q.y > b.top + 1 && q.y < b.bottom - 1;
			const hitEl = document.elementFromPoint(p.x, p.y);
			const onFace = !!hitEl && face.contains(hitEl);
			const hit = hitEl ? `${hitEl.tagName.toLowerCase()}${typeof hitEl.className === 'string' && hitEl.className ? `.${hitEl.className.split(' ').join('.')}` : ''}` : null;
			return { x: p.x, y: p.y, inside: within(p, box) && onFace, box, scrolled, hit };
		},
		MD_FACE,
		needle,
		at,
	);
}
/**
 * A real click at the spot (`facePoint`, measured again after a scroll settles; that second measure may scroll once more,
 * which `point.scrolled` shows). Not sent when the point is not inside the face's visible part (`point.inside` false: the
 * caller's environment row); `recorded` = the page saw the mousedown.
 */
async function clickSpot(needle: string | null, at: number | 'end'): Promise<{ point: FacePoint | null; first: FacePoint | null; recorded: boolean }> {
	const first = await facePoint(needle, at);
	let point = first;
	if (first && first.scrolled !== 0) {
		await browser.pause(300);
		point = await facePoint(needle, at);
	}
	if (!point || !point.inside) return { point, first, recorded: false };
	const c = await realClick(point.x, point.y);
	await browser.pause(250);
	return { point, first, recorded: c.recorded };
}
/** Leave nothing dirty: Reload File → Don't Save in the Unsaved Changes dialog (a real Command + R; the menu event when real input is blocked). */
async function ensureClean(why: string): Promise<void> {
	if (!(await exists(UNSAVED_BADGE))) return;
	await closeOverlays();
	if (await exists(DIFF)) await browser.execute((s) => (document.querySelector(s) as HTMLElement | null)?.click(), DIFF_CLOSE);
	if (OPERATOR && !realInputBlocked) await realKey(KEY.r, ['cmd'], 300);
	else await emitMenu('menu_reload_file');
	const d = await operator('dialog', { wait_s: 6, expect: 'Unsaved Changes', answer: 'cmd-d' });
	await browser.waitUntil(async () => !(await exists(UNSAVED_BADGE)), { timeout: 10_000 }).catch(() => undefined);
	report(REPORT, { gate: 'reset', side: VARIANT, of: GATE, when: why, discarded: true, dialog: d, dirty_after: await exists(UNSAVED_BADGE) });
}
/**
 * Open a Markdown file of the root (clean first) and wait for the face to show it. `empty` (ime-empty.md): wait until the
 * last successful open_document of the run (the capture keeps every one since before()) is that file — it already is when
 * the file stays open from the previous round — and the face is ProseMirror's document of exactly one empty paragraph:
 * `mdText() === ''` alone also holds while the face is missing or being replaced.
 */
async function openMd(rel: string, marker: string, empty = false): Promise<void> {
	await ensureClean(`open ${rel}`);
	await clickExplorerRow(uriOf(rel));
	await waitFor(MD_FACE, `open ${rel}`, 60_000);
	const opened = async () => {
		const opens = (await readCapturedIpc()).filter((c) => c.cmd === 'open_document' && c.ok);
		return ((opens[opens.length - 1]?.args as { uri?: string } | null)?.uri ?? '').endsWith(`/${rel}`);
	};
	const shows = async () => {
		const d = await mdDoc();
		if (!empty) return !!d && d.text.includes(marker);
		return !!d && d.blocks.length === 1 && d.blocks[0]!.type === 'paragraph' && d.blocks[0]!.text === '' && d.text === '';
	};
	await browser.waitUntil(async () => (!empty || (await opened())) && (await shows()), {
		timeout: 30_000,
		timeoutMsg: `the Markdown face of ${rel} never showed ${empty ? 'one empty paragraph (after its open_document)' : `"${marker}"`}`,
	});
	await browser.pause(400);
}
/** Save with a real Command + S; wait for the save_document round trip when `expectSave` (else a short settle). */
async function realSave(expectSave: boolean): ReturnType<typeof savesSince> {
	const mark = await captureMark();
	await realKey(KEY.s, ['cmd'], 1_500);
	if (expectSave) await browser.waitUntil(async () => (await savesSince(mark)).length > 0, { timeout: 15_000 }).catch(() => undefined);
	else await browser.pause(1_000);
	return savesSince(mark);
}

// --- the IME (the driver's ime-type / ime-keys / inputsource) ---------------------------------------------

/** Japanese typed through the IME (the driver's ime-type); an environment row (the it ends) when it could not be sent. */
async function imeType(args: Record<string, unknown>): Promise<Record<string, unknown> | null> {
	requireRealInput();
	const a = await operator('ime-type', args, 240_000);
	if (a && a.idle_short === true) environment(GATE, `the user was at the keyboard (idle ${String(a.idle_s)} s) when the Japanese typing was due; not typed`, { answer: a });
	if (a && a.front === false) environment(GATE, 'the driver could not bring the window to the front for the Japanese typing; not typed', { answer: a });
	return a;
}
/** HID keys while a conversion is open (the driver's ime-keys: the front is read, never repaired). */
async function imeKeys(items: string[], settleMs = 600): Promise<Record<string, unknown> | null> {
	requireRealInput();
	const a = await operator('ime-keys', { items }, 240_000);
	if (a && a.idle_short === true) environment(GATE, `the user was at the keyboard (idle ${String(a.idle_s)} s) when ${items.join(' ')} was due; not sent`, { answer: a });
	if (a && a.front === false) environment(GATE, `the app was not in front for ${items.join(' ')} with a conversion open (the driver does not repair the front then); not sent`, { answer: a });
	if (a && a.sent !== true) environment(GATE, `the driver could not send ${items.join(' ')} (realinput keys refused); not sent`, { answer: a });
	await browser.pause(settleMs);
	return a;
}
/**
 * The user's input source back (the driver's inputsource restore), always by the TIS switch alone (`refocus: false`): no
 * refocus and no make_front, so the front is never taken from the user here (#824 N1・F1・F2). Whatever real key comes
 * next brings the app to the front itself (the driver's key step: wait_idle_ok, then make_front).
 * When the source was not put back (the kit's restoreFailure: an error, no user_input_source, a non-zero select_err,
 * the source read back not the requested one) or the request threw / timed out, an environment row (not thrown; the run
 * is not green and the record says the user's Mac may be left on the Japanese source) — once per `where` (a round,
 * after()) (#824 G2・H1・H3). Never throws.
 */
async function inputSource(op: 'restore', where: string): Promise<Record<string, unknown> | null> {
	let a: Record<string, unknown> | null;
	try {
		a = await operator('inputsource', { op, refocus: false });
	} catch (e) {
		environmentOnce(where, 'restore', `the user's input source could not be put back (the driver's inputsource restore gave no answer: ${String(e)})`);
		return null;
	}
	const why = restoreFailure(a);
	if (why !== null) environmentOnce(where, 'restore', `the user's input source could not be put back (${why})`, { answer: a });
	return a;
}
/** The environment rows already written, by `${where} ${kind}` (each written once per round / after()). */
const environmentOnceKeys = new Set<string>();
/** An environment row (not thrown) written once per `where` and `kind`. */
function environmentOnce(where: string, kind: string, item: string, extra: Record<string, unknown> = {}): void {
	const key = `${where} ${kind}`;
	if (environmentOnceKeys.has(key)) return;
	environmentOnceKeys.add(key);
	environmentRow(GATE, `${where}: ${item}`, extra);
}
/** The real Esc twice on the HID route (the first may only close the candidates), the front not repaired. */
const ESC_TWICE = [`k:${KEY.escape}`, 'w:400', `k:${KEY.escape}`];
const slimIme = (a: Record<string, unknown> | null) =>
	a
		? {
				typed: a.typed ?? null,
				sent: a.sent ?? null,
				front: a.front ?? null,
				return: a.return ?? null,
				before: (a.before as { id?: string } | undefined)?.id ?? null,
				during: (a.during as { id?: string } | undefined)?.id ?? null,
			}
		: null;

// --- one spot ------------------------------------------------------------------------------------------------

const where = (s: ImeSpot) => (s.marker === '' ? 'in the empty paragraph' : `right ${s.at} "${s.marker}" in the ${s.blockType}`);

/** The file back to its original bytes and the face clean (after every round). */
async function putBack(s: ImeSpot, why: string): Promise<void> {
	await ensureClean(why);
	const original = IME_FIXTURES[s.file]!;
	if (readBytes(s.file) !== original) {
		writeAtomic(fileOf(s.file), original);
		await browser.waitUntil(async () => !nonAscii(await mdText()), { timeout: 10_000 }).catch(() => undefined);
		await browser.pause(400);
	}
	if (readBytes(s.file) !== original) environment(GATE, `${s.id}: ${s.file} could not be put back to its original bytes (${why})`);
}
/** A fresh face for a round: the bytes put back, the file opened again, the face showing exactly the original. */
async function freshFace(s: ImeSpot, why: string): Promise<MdDoc> {
	await putBack(s, why);
	if (s.file === IME_BLOCKS_FILE) await openMd(s.file, IME_BLOCKS_TITLE);
	else await openMd(s.file, '', true);
	const face = await faceState();
	if (s.file === IME_BLOCKS_FILE && JSON.stringify(face.blocks.map((b) => b.type)) !== JSON.stringify(IME_BLOCKS_TYPES)) {
		throw new Error(`${s.id}: the face of ${s.file} does not show the blocks of the fixture (${JSON.stringify(face.blocks.map((b) => b.type))}; expected ${JSON.stringify(IME_BLOCKS_TYPES)})`);
	}
	if (nonAscii(face.text) || (await exists(UNSAVED_BADGE))) throw new Error(`${s.id}: the face is not the original before the round (${why})`);
	return face;
}
/**
 * Whether the page's caret sits at the spot: the text from the start of the spot's block (the nearest p / li / h1〜h6 /
 * td / th of the marker) to the caret equals the text from that start to the marker's boundary (before it for `at` 0, after
 * it for 'end'). Compared as text lengths, so the two DOM spellings of one place (the end of `<strong>BOLDMARK` and the
 * start of the text after it) are the same place. `needle === null`: the caret is in the face's first (empty) paragraph.
 */
async function caretAt(needle: string | null, at: number | 'end'): Promise<{ ok: boolean; expected: number | null; actual: number | null; block: string | null }> {
	return browser.execute(
		(sel, n, a) => {
			const face = document.querySelector(sel);
			const s = document.getSelection();
			if (!face || !s || s.rangeCount === 0 || !s.isCollapsed) return { ok: false, expected: null, actual: null, block: null };
			const anchor = s.getRangeAt(0);
			let block: Element | null = null;
			let expected = 0;
			if (n === null) {
				block = face.querySelector(':scope > p:first-child');
			} else {
				const walker = document.createTreeWalker(face, NodeFilter.SHOW_TEXT);
				while (walker.nextNode()) {
					const t = walker.currentNode as Text;
					const ce = t.parentElement?.closest('[contenteditable]');
					if (ce && ce !== face && face.contains(ce) && ce.getAttribute('contenteditable') === 'false') continue;
					const i = t.data.indexOf(n);
					if (i < 0) continue;
					block = t.parentElement?.closest('p, li, h1, h2, h3, h4, h5, h6, td, th') ?? null;
					if (block) {
						const r = document.createRange();
						r.setStart(block, 0);
						r.setEnd(t, i + (a === 'end' ? n.length : Number(a)));
						expected = r.toString().length;
					}
					break;
				}
			}
			if (!block) return { ok: false, expected: null, actual: null, block: null };
			const name = `${block.tagName.toLowerCase()}:${(block.textContent ?? '').slice(0, 24)}`;
			if (!block.contains(anchor.startContainer)) return { ok: false, expected, actual: null, block: name };
			const r = document.createRange();
			r.setStart(block, 0);
			r.setEnd(anchor.startContainer, anchor.startOffset);
			const actual = r.toString().length;
			return { ok: actual === expected, expected, actual, block: name };
		},
		MD_FACE,
		needle,
		at,
	);
}
/**
 * The caret at the spot by a real click; an environment row (the it ends) when the point is not inside the face's visible
 * part even after scrolling (nothing sent), the page did not see the click, or the caret did not land at the marker's
 * boundary (a click one character off would make (b)(d) fail for the machine's sake).
 */
async function placeCaret(s: ImeSpot, round: string): Promise<Record<string, unknown>> {
	const needle = s.marker === '' ? null : s.marker;
	const at = s.at === 'before' ? 0 : 'end';
	const c = await clickSpot(needle, at);
	if (!c.point || !c.point.inside) environment(GATE, `${s.id} ${round}: the point ${where(s)} is not inside the face's visible part even after scrolling; not clicked`, { point: c.point, first: c.first });
	if (!c.recorded) environment(GATE, `${s.id} ${round}: the click ${where(s)} was not seen by the page`);
	const sel = await mdSel();
	if (!sel.collapsed || !sel.inFace) environment(GATE, `${s.id} ${round}: after the click ${where(s)} the caret is not a collapsed selection in the face`, { selection: sel, point: c.point, first: c.first });
	const spot = await caretAt(needle, at);
	if (!spot.ok) environment(GATE, `${s.id} ${round}: after the click the caret is not ${where(s)} (the text before it in the block: ${String(spot.actual)} characters, expected ${String(spot.expected)})`, { caret: spot, selection: sel, point: c.point, first: c.first });
	return { ...sel, caret_at: spot, point: c.point, scrolled: c.first?.scrolled ?? 0 };
}

type PageMark = Awaited<ReturnType<typeof pageMark>>;
/**
 * The end of every round, whatever happened in it (an environment exit included): Esc ×2 when a conversion is still open
 * (the kit's compositionOpen: the last composition event the page saw is not a compositionend), then the user's input
 * source put back. The Esc goes straight to the driver's ime-keys (which itself sends nothing when the user is at the
 * keyboard or the app is not in front); when it was needed but not sent, when the conversion is still open 0.5 s after
 * it, or when the page could not be read, an environment row once per `where` (#824 H2・K2・K3). Nothing here throws. The source goes back by the TIS switch alone (inputSource), on the finally's path and on the
 * ordinary path after the reads alike — so both paths close a conversion left open first (no refocus is there to end it,
 * #824 G1). `where` = the round (for the rows).
 */
async function settleIme(pm: PageMark | null, where: string): Promise<void> {
	const escNotDone = (why: string, extra: Record<string, unknown> = {}) =>
		environmentOnce(where, 'esc', `${why} — what the IME left may be committed by the input source switch`, extra);
	try {
		if (pm) {
			let seen: Awaited<ReturnType<typeof pageSince>> | null = null;
			try {
				seen = await pageSince(pm);
			} catch (e) {
				escNotDone('the page could not be read; a conversion may be left open', { error: String(e) });
			}
			// Open = the last composition event is not a compositionend (not a count: WebKit may start twice, #824 H2).
			if (seen && compositionOpen(seen.inputs)) {
				let a: Record<string, unknown> | null = null;
				let error: string | null = null;
				try {
					a = await operator('ime-keys', { items: ESC_TWICE }, 240_000);
				} catch (e) {
					error = String(e);
				}
				if (!a || a.sent !== true) {
					escNotDone('a conversion was still open and the Esc ×2 to close it was not sent (the user at the keyboard, the app not in front, or no answer)', { answer: a, error });
				} else {
					// Sent: read the page again; the conversion must be closed now (#824 K2).
					await browser.pause(500);
					let again: Awaited<ReturnType<typeof pageSince>> | null = null;
					try {
						again = await pageSince(pm);
					} catch (e) {
						escNotDone('the page could not be read after the Esc ×2; a conversion may be left open', { error: String(e) });
					}
					if (again && compositionOpen(again.inputs)) escNotDone('a conversion was still open after the Esc ×2', { answer: a, page: pageSeen(again) });
				}
			}
		}
	} catch {
		// nothing above throws; the input source below still goes back
	}
	await inputSource('restore', where).catch(() => null);
}
/** The driver's answer says the Return was sent (ime-type's `return` = realinput's answer to keycode 36). */
const returnSent = (ime: Record<string, unknown> | null) => (ime?.return as { sent?: unknown } | null | undefined)?.sent === 'key';

/**
 * Confirm: "nihon" + Return with the input source left Japanese and no refocus (restore: false — a refocus or a source
 * switch would itself commit the conversion), the page and the face read, then the source put back → (a)(b)(c); then a
 * real Command + S → (d).
 */
async function confirmRound(s: ImeSpot): Promise<void> {
	const original = IME_FIXTURES[s.file]!;
	const before = await freshFace(s, `${s.id}: before the confirm`);
	const caret = await placeCaret(s, 'confirm');
	let pm: PageMark | null = null;
	let settled = false;
	try {
		pm = await pageMark();
		const ime = await imeType({ romaji: IME_ROMAJI, convert: false, confirm: true, restore: false });
		if (ime && ime.typed !== IME_ROMAJI) environment(GATE, `${s.id} confirm: the driver typed ${JSON.stringify(ime.typed)}, not "${IME_ROMAJI}" (a key was not sent) — not judged`, { ime: slimIme(ime) });
		if (ime && !returnSent(ime)) environment(GATE, `${s.id} confirm: the driver did not send the Return — not judged`, { ime: slimIme(ime) });
		await browser.pause(800);
		let seen = await pageSince(pm);
		if (compositionStarts(seen.inputs).length === 0) {
			environmentRow(GATE, `${s.id} confirm: the IME did not start a conversion ${where(s)} (no compositionstart) — (a)〜(d) not judged`, { ime: slimIme(ime), page: pageSeen(seen) });
		} else {
			const ret = returnSeen(seen.keys, seen.inputs);
			if (!ret.enter) environment(GATE, `${s.id} confirm: no Enter keydown (keyCode 13 / 229) reached the page after the driver's Return — not judged`, { ime: slimIme(ime), page: pageSeen(seen) });
			// The composition must be over before anything else is driven: still open (the last composition event is not a
			// compositionend, the kit's compositionOpen) → Esc ×2, and (a) is false below (#824 K1).
			const openAtRead = compositionOpen(seen.inputs);
			if (openAtRead) {
				await imeKeys(ESC_TWICE);
				seen = await pageSince(pm);
			}
			// Read before the input source goes back (its switch would commit a conversion the Return left open).
			const after = await faceState();
			await settleIme(pm, `${s.id} confirm`);
			settled = true;
			const ends = endsOf(seen.inputs);
			const c = confirmChecks(s, before, after, ends);
			const common = { spot: s, caret, ime: slimIme(ime), return_seen: ret, open_at_read: openAtRead, ...c.detail };
			judge(`${s.id} confirm (a): "${IME_ROMAJI}" + Return through the IME ${where(s)} — one compositionend whose data is ${IME_KANA}, within 1 s of the Enter keydown, no conversion open after it`, c.a && ret.near && !openAtRead, common);
			judge(`${s.id} confirm (b): the confirmed text is in the face once more than before, ${where(s)} (the same block, the same kind)`, c.b, common);
			judge(`${s.id} confirm (c): the number of blocks and of line breaks of the face's text are unchanged`, c.c, common);
			if (c.data === '') {
				fact(`${s.id} confirm (d): not judged — nothing was confirmed ((a) is false)`, common);
			} else {
				const dirty = await exists(UNSAVED_BADGE);
				const saves = await realSave(true);
				const saved = readBytes(s.file);
				const d = savedChecks(s, original, saved, c.data);
				judge(
					`${s.id} confirm (d): a real Command + S — ${s.file} differs from the original on line ${s.line + 1} only, and that line is the original line with the confirmed text put in ${where(s)} (line breaks and the final newline the same)`,
					saves.some((x) => x.ok === true) && d.pass,
					{ spot: s, data: c.data, dirty_before_save: dirty, saves: saves.map((x) => ({ ok: x.ok })), ...d, saved_bytes: Buffer.byteLength(saved), original_bytes: Buffer.byteLength(original) },
				);
			}
			fact(`${s.id} confirm: what the page saw`, { spot: s, ...pageSeen(seen), text_after: after.text });
		}
	} finally {
		if (!settled) await settleIme(pm, `${s.id} confirm`);
	}
	await putBack(s, `${s.id}: after the confirm`);
}

/**
 * Cancel: "nihon" left composing (restore: false), a real Esc twice, the page and the face read before the input source
 * goes back → (e); the state after it as a fact; then a real Command + S → (f).
 */
async function cancelRound(s: ImeSpot): Promise<void> {
	const original = IME_FIXTURES[s.file]!;
	const before = await freshFace(s, `${s.id}: before the cancel`);
	const caret = await placeCaret(s, 'cancel');
	let pm: PageMark | null = null;
	let settled = false;
	try {
		pm = await pageMark();
		// restore: false = the Japanese input source stays and the app is not refocused (a refocus would end the conversion).
		const ime = await imeType({ romaji: IME_ROMAJI, convert: false, confirm: false, restore: false });
		if (ime && ime.typed !== IME_ROMAJI) environment(GATE, `${s.id} cancel: the driver typed ${JSON.stringify(ime.typed)}, not "${IME_ROMAJI}" (a key was not sent) — not judged`, { ime: slimIme(ime) });
		await browser.pause(500);
		const typed = await pageSince(pm);
		if (compositionStarts(typed.inputs).length === 0) {
			environmentRow(GATE, `${s.id} cancel: the IME did not start a conversion ${where(s)} (no compositionstart) — (e)(f) not judged`, { ime: slimIme(ime), page: pageSeen(typed) });
		} else {
			const composing = await mdText();
			await imeKeys(ESC_TWICE);
			// The face may tidy up a moment after the composition ends (the gap's composition paragraph, def81de): read 1.5 s later.
			await browser.pause(1_500);
			// (e) from the page and the face before the input source goes back (its switch could hide a failed Esc).
			const seen = await pageSince(pm);
			const after = await faceState();
			const dirtyAfterEsc = await exists(UNSAVED_BADGE);
			const ends = endsOf(seen.inputs);
			const e = cancelChecks(before, after, ends, { composing, dirty: dirtyAfterEsc });
			judge(`${s.id} cancel (e): "${IME_ROMAJI}" through the IME ${where(s)} showed on the face, then a real Esc twice — the face's text and blocks are the original's, nothing non-ASCII left, not dirty`, e.e, {
				spot: s,
				caret,
				ime: slimIme(ime),
				text_after: after.text,
				...e.detail,
			});
			await settleIme(pm, `${s.id} cancel`);
			settled = true;
			const restored = await faceState();
			fact(`${s.id} cancel: after the input source went back`, { spot: s, same_as_before: restored.text === before.text && restored.blocks.length === before.blocks.length, text: restored.text, dirty: await exists(UNSAVED_BADGE), page_after: pageSeen(await pageSince(pm)) });
			const dirty = await exists(UNSAVED_BADGE);
			const saves = await realSave(dirty);
			const saved = readBytes(s.file);
			const saveOk = saves.some((x) => x.ok === true);
			judge(`${s.id} cancel (f): a real Command + S after the cancel — ${s.file}'s bytes are the original's (and a dirty face's save came back ok)`, cancelSavedCheck(original, saved, dirty, saveOk), {
				spot: s,
				dirty_before_save: dirty,
				saves: saves.map((x) => ({ ok: x.ok })),
				saved_bytes: Buffer.byteLength(saved),
				original_bytes: Buffer.byteLength(original),
				saved_non_ascii: nonAscii(saved),
			});
			fact(`${s.id} cancel: what the page saw`, { spot: s, ...pageSeen(seen) });
		}
	} finally {
		if (!settled) await settleIme(pm, `${s.id} cancel`);
	}
	await putBack(s, `${s.id}: after the cancel`);
}

describe('Issue #824 — 要件74 gate 1 (B.1 前半): the Japanese IME confirmed (Return) and cancelled (Esc) at each kind of block, the machine part', function () {
	this.timeout(1_800_000);
	let pid = 0;

	before(async function () {
		if (!DEVICE || !IME_ON) this.skip();
		for (const [name, value] of Object.entries({ VELLIS_GATE_BIN: bin, VELLIS_GATE_AXTOOL: axtool, VELLIS_GATE_REALINPUT: realinput, VELLIS_E2E_INITIAL_ROOT: root })) {
			if (!value) throw new Error(`${name} is not set`);
		}
		for (const [rel, bytes] of Object.entries(IME_FIXTURES)) {
			if (!fs.existsSync(fileOf(rel))) throw new Error(`fixture ${rel} is missing in ${root} (req74-fixtures.sh)`);
			if (readBytes(rel) !== bytes) throw new Error(`fixture ${rel} in ${root} is not the bytes of tests/e2e/issue824-ime-kit.ts (req74-fixtures.sh)`);
		}
		const leftovers = tmpLeftovers();
		if (leftovers.length !== 0) throw new Error(`the root already holds ${JSON.stringify(leftovers)}`);
		fs.mkdirSync(SHOTS_DIR, { recursive: true });
		fs.rmSync(OP_DIR, { recursive: true, force: true });
		await waitForAppMounted();
		await installGateRecorder();
		await setIpcCapture(['save_document', 'open_document']);
		await installHooks();
		pid = appPid();
		await waitForExplorerRow(uriOf(IME_BLOCKS_FILE), { timeout: 30_000, nudgeDir: root, nudgePrefix: 'issue824-root' });
		report(REPORT, { gate: 'setup', side: VARIANT, of: GATE, operator: OPERATOR, pid, bin, root, spots: IME_SPOTS.map((s) => s.id), snapshots_before: snapshotCount(), idle: (await operator('idle')) ?? null });
		await calibrate(pid);
	});

	beforeEach(async function () {
		if (!DEVICE) return;
		realInputBlocked = calibrationBlocked;
		const closed = await closeOverlays();
		if (closed.length > 0) report(REPORT, { gate: 'reset', side: VARIANT, of: GATE, when: `before: ${this.currentTest?.title ?? '?'}`, closed });
	});
	afterEach(async function () {
		if (!DEVICE) return;
		if (this.currentTest?.state === 'failed') {
			report(REPORT, { gate: 'failed', side: VARIANT, of: GATE, test: this.currentTest.title, error: String(this.currentTest.err ?? '') });
		}
		await closeOverlays().catch(() => undefined);
	});
	after(async function () {
		if (!DEVICE || !IME_ON) return;
		try {
			// No real key is sent after this; the source back by the TIS switch alone (inputSource), the front not taken (#824 F1).
			await inputSource('restore', 'after()').catch(() => null);
			for (const [rel, bytes] of Object.entries(IME_FIXTURES)) {
				if (fs.existsSync(fileOf(rel)) && readBytes(rel) !== bytes) writeAtomic(fileOf(rel), bytes);
			}
			report(REPORT, { gate: 'teardown', side: VARIANT, of: GATE, tmp_leftovers: tmpLeftovers(), snapshots_after: snapshotCount(), page_dialogs: (await readGateRecord()).dialogs });
			await restoreGateRecorder();
		} finally {
			await operator('done', {}, 60_000).catch(() => null);
		}
	});

	for (const s of IME_SPOTS) {
		it(`issue824 ${s.id} (${s.place}): confirm — (a) one compositionend of にほん, (b) once and ${where(s)}, (c) blocks and line breaks kept, (d) a real Command + S changes that line only; cancel — (e) nothing left after Esc ×2, (f) the bytes the original's after a real Command + S`, async () => {
			if (!needsReal(`${s.id}: the IME confirm / cancel`)) return;
			await confirmRound(s);
			await cancelRound(s);
		});
	}

	it('dialogs the page stubbed during the run: none from the product (what the driver answered is in the operator log)', async () => {
		const rec = await readGateRecord();
		judge('no window.alert / confirm / prompt reached the page', rec.dialogs.length === 0, { dialogs: rec.dialogs });
	});
});
