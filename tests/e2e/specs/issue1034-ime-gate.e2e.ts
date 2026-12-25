import { browser } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
	clickExplorerRow,
	emitMenu,
	installGateRecorder,
	MD_FACE,
	readGateRecord,
	report,
	restoreGateRecorder,
	SHOTS_DIR,
	UNSAVED_BADGE,
	waitForAppMounted,
	waitForExplorerRow,
} from '../gate-helpers';
import {
	barAsSheet,
	barRounds,
	compositionOpen,
	escapeStep,
	GATE as GATE_ESCAPE,
	IME_BARS,
	IME_BARS_STAGE,
	IME_ROMAJI,
	IME_ROUNDS,
	MAX_ESCAPES,
	moreEscapes,
	nonAscii,
	plainKeydown,
	restoreFailure,
	roundVerdict,
	type BarState,
	type EscapeStep,
	type ImeBar,
	type ImeRound,
	type PageInputEvent,
	type PageKeyEvent,
	type SheetState,
} from '../issue1034-ime-kit';
import {
	BAR_RESULT,
	barActed,
	barAsField,
	ENTER_DOC_FILE,
	ENTER_DOC_TEXT,
	fieldLost,
	GATE_ENTER,
	IME_BARS_ENTER_STAGE,
	MAX_RETURNS,
	moreReturns,
	plainReturnKeydown,
	returnStep,
	returnVerdict,
	type ReturnStep,
} from '../issue1084-ime-kit';

/**
 * Issue #1034 — the device gate with the REAL Japanese IME on two representative receivers of the shared isImeKey
 * (src/lib/ime-key.ts): the find bar (Viewer.svelte's capture handler) and the Go To bar (+page.svelte's capture handler
 * and GoToBar's own). The Escape that cancels the marked text (WebKit: after the compositionend, isComposing false,
 * keyCode 229) must not close the bar; an Escape with no marked text closes it. The same steps as the #1026 gate
 * (tests/e2e/specs/issue1026-ime-gate.e2e.ts, the Machines sheet's Filter); its judgements are reused through
 * tests/e2e/issue1034-ime-kit.ts (the bar in the place of the sheet, its input in the place of the Filter).
 *
 * Each round (a bar × tests/e2e/issue1026-ime-kit.ts IME_ROUNDS: "tesuto" typed, and "tesuto" + Space — which of them
 * shows 「テスト」 depends on the Mac's live conversion, so both are run and recorded), in the document window the driver
 * starts (a folder root; notes.md opened from the Explorer before the rounds, for the find bar):
 *
 *  1. the bar's menu event (`menu_find` / `menu_go_to`) opens it — judged; the input is emptied through the DOM first
 *     when an earlier round left a query in the find bar (the find bar keeps its query when it closes)
 *  2. a real click in the bar's input (the focus must be there, else the environment's)
 *  3. "tesuto" typed through the IME by the driver (`ime-type`: Kotoeri Romaji, HID keys one by one, `confirm: false` =
 *     never a Return, `restore: false` = the Japanese source stays on and the app is not refocused; `convert` = the Space)
 *  4. real Escapes ONE AT A TIME on the HID route, the front never repaired (`ime-keys`), while marked text is open (at
 *     most MAX_ESCAPES): after each, what the page saw (the Escape keydown's key / keyCode / isComposing, the
 *     composition events, the ms between the compositionend and the keydown) and the window (the bar open? its input's
 *     value? the focus?) — one fact row per Escape
 *       (a) every Escape the IME took that left marked text behind (「テスト」→「てすと」) kept the bar open
 *       (b) the Escape that ended the composition (compositionend, no marked text left) kept the bar open (#1034)
 *     No further Escape is sent once the bar is gone (it would go to what is behind the bar: the document's face).
 *  5. one more real Escape, no marked text, the Japanese source still on (as 由谷 would press it):
 *       (c) the bar closes
 *  6. tidy up: a conversion still open is closed with Esc ×2 (only while the bar and the focus in its input are there),
 *     the user's input source put back (the TIS switch alone), the input emptied and the bar closed through the DOM
 *
 * Facts (rows without `pass`): the row `<round>: the keydown of the Escape that ended the composition` says whether the
 * device shows the shape the unit tests hold (`is_the_unit_test_shape`: isComposing false, keyCode 229, after the
 * compositionend — src/components/Viewer.issue1034.wiring.test.ts, GoToBar.issue1034.wiring.test.ts …); the plain
 * Escape's keydown is recorded too.
 *
 * Issue #1084 — the stage `ime-bars-enter` runs the same bars with the real Return in the place of the Escape (`enterRound`;
 * tests/e2e/issue1084-ime-kit.ts): 1〜3 and 6 as above, then real Returns ONE AT A TIME while marked text is open: (a) / (b)
 * they do nothing in the bar (the find bar stays at `1 of n`, the Go To bar shows no message) and the one that confirms is
 * left to the IME (not defaultPrevented); then (c) one more real Return, no marked text, does the bar's work (the next match
 * / `File or folder not found`). A Return the page did not see is an environment row, never a pass. The find bar searches a
 * document this spec writes into the driver's throwaway root. Each stage runs its own rounds only; the gate is "issue1084".
 *
 * The document is not touched: the typing goes to the bars' inputs only, nothing is confirmed, no save is asked; the
 * last-but-two `it` judges that the bytes of the document the find bar searched (FIND_DOC: notes.md, #1084's own
 * document in its stage) are as they were and its face shows no unsaved mark. The app runs in the driver's throwaway home.
 *
 * Environment, not product (the same split as the #1026 gate): the user at the keyboard (the idle), the window not in
 * front, a click the page did not see or that did not put the focus in the bar's input → an environment row and the it
 * ends (`environment:`); the IME not starting a conversion (no compositionstart), the conversion over before the first
 * Escape, the composition still open after MAX_ESCAPES Escapes → an environment row for that round (what was seen up to
 * there is still judged). The screen lock and the Accessibility trust are the driver's (it refuses to start). Judgements
 * are the rows with `pass` (gate "issue1034") in `$VELLIS_GATE_SHOTS/req74-report.jsonl`; the operator steps go through
 * `<SHOTS_DIR>/req74-op/req-<n>.json`. The clipboard is never used.
 *
 * Runs only under `scripts/gate-device/req74-gate.sh` with VELLIS_GATE_REQ74_STAGE=ime-bars, or ime-bars-enter for #1084
 * (VELLIS_GATE_DEVICE=1):
 *   out=/private/tmp/vellis-gate1034 && mkdir -p "$out"
 *   pnpm tauri build --debug --no-bundle -f webdriver,dev-features && cp src-tauri/target/debug/vellis "$out/vellis-gate1034"
 *   for t in axtool realinput submenu; do xcrun swiftc -O scripts/gate-device/$t.swift -o "$out/$t"; done
 *   VELLIS_GATE_BIN="$out/vellis-gate1034" VELLIS_GATE_AXTOOL="$out/axtool" VELLIS_GATE_REALINPUT="$out/realinput" \
 *     VELLIS_GATE_SUBMENU="$out/submenu" VELLIS_GATE_OUT="$out" VELLIS_GATE_REQ74_STAGE=ime-bars scripts/gate-device/req74-gate.sh
 * The helpers below are copies of issue1026-ime-gate.e2e.ts's (a spec is not imported: its describe would run too); the
 * bars' readers and the round are this spec's own.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const VARIANT = process.env.VELLIS_GATE_VARIANT ?? 'dev';
const OPERATOR = process.env.VELLIS_GATE_REQ74_OPERATOR === '1';
const stages = (process.env.VELLIS_GATE_REQ74_STAGE ?? '').split(',');
const ESCAPE_ON = stages.some((p) => p.trim() === IME_BARS_STAGE);
/** Issue #1084: the rounds with the Return, in the place of those with the Escape. */
const ENTER_ON = stages.some((p) => p.trim() === IME_BARS_ENTER_STAGE);
const STAGE_ON = ESCAPE_ON || ENTER_ON;
const GATE = ENTER_ON ? GATE_ENTER : GATE_ESCAPE;
const root = process.env.VELLIS_E2E_INITIAL_ROOT ?? '';
const axtool = process.env.VELLIS_GATE_AXTOOL ?? '';
const realinput = process.env.VELLIS_GATE_REALINPUT ?? '';
const bin = process.env.VELLIS_GATE_BIN ?? '';
const REPORT = 'req74-report.jsonl';
const OP_DIR = path.join(SHOTS_DIR, 'req74-op');

/** The document of the driver's root (req74-fixtures.sh) the find bar searches; also what the Explorer lists first. */
const DOC_FILE = 'notes.md';
/** The document the find bar searches (#1084: one with matches for the confirmed text). */
const FIND_DOC = ENTER_ON ? ENTER_DOC_FILE : DOC_FILE;
const fileOf = (rel: string) => path.join(root, rel);
const uriOf = (rel: string) => `file://${fileOf(rel).split(path.sep).join('/')}`;

/** macOS virtual keycodes (US ANSI). */
const KEY = { escape: 53, return: 36 } as const;
/** One real Escape on the HID route (the driver's ime-keys item). */
const ESC = `k:${KEY.escape}`;
/** One real Return on the same route (#1084). */
const RET = `k:${KEY.return}`;
/** Tidy-up only: the real Esc twice (the first may only close the candidates). */
const ESC_TWICE = [ESC, 'w:400', ESC];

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

// --- page hooks: mouse, keydown / keyup, composition and beforeinput events ------------------------

interface MouseRec {
	type: string;
	clientX: number;
	clientY: number;
	target: string;
}
interface Hooks {
	mouse: MouseRec[];
	keys: PageKeyEvent[];
	inputs: PageInputEvent[];
}
/**
 * Listeners on the window in the capture phase (before the bars' capture listeners on the document). Times are
 * `performance.timeOrigin + performance.now()` (ms, finer than Date.now(): the compositionend and the Escape's keydown
 * are a few ms apart).
 */
async function installHooks(): Promise<void> {
	await browser.execute(() => {
		const w = window as unknown as { __gate1034?: Hooks };
		if (w.__gate1034) return;
		const g: Hooks = { mouse: [], keys: [], inputs: [] };
		w.__gate1034 = g;
		const now = () => performance.timeOrigin + performance.now();
		const describe = (t: EventTarget | null) => {
			const el = t as HTMLElement | null;
			if (!el || !el.tagName) return '';
			const id = el.dataset?.testid;
			if (id) return `${el.tagName.toLowerCase()}[data-testid=${id}]`;
			const cls = typeof el.className === 'string' && el.className ? `.${el.className.split(' ').join('.')}` : '';
			return `${el.tagName.toLowerCase()}${cls}`;
		};
		for (const type of ['mousedown', 'mouseup']) {
			window.addEventListener(
				type,
				(e) => {
					const m = e as MouseEvent;
					g.mouse.push({ type: m.type, clientX: m.clientX, clientY: m.clientY, target: describe(m.target) });
				},
				true,
			);
		}
		for (const type of ['keydown', 'keyup'] as const) {
			window.addEventListener(type, (e) => g.keys.push({ type, key: e.key, code: e.code, keyCode: e.keyCode, isComposing: e.isComposing, at: now(), target: describe(e.target) }), true);
		}
		window.addEventListener('beforeinput', (e) => g.inputs.push({ type: (e as InputEvent).inputType, at: now(), target: describe(e.target), data: (e as InputEvent).data ?? null }), true);
		for (const type of ['compositionstart', 'compositionupdate', 'compositionend']) {
			window.addEventListener(type, (e) => g.inputs.push({ type, at: now(), target: describe(e.target), data: (e as CompositionEvent).data ?? null }), true);
		}
	});
}
async function hooks(): Promise<Hooks> {
	return browser.execute(() => {
		const g = (window as unknown as { __gate1034?: Hooks }).__gate1034;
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
interface PageMark {
	keys: number;
	inputs: number;
}
interface PageSeen {
	keys: PageKeyEvent[];
	inputs: PageInputEvent[];
}
async function pageMark(): Promise<PageMark> {
	const h = await hooks();
	return { keys: h.keys.length, inputs: h.inputs.length };
}
async function pageSince(m: PageMark): Promise<PageSeen> {
	const h = await hooks();
	return { keys: h.keys.slice(m.keys), inputs: h.inputs.slice(m.inputs) };
}
const compositionStarts = (inputs: PageInputEvent[]) => inputs.filter((x) => x.type === 'compositionstart');
/** What the page saw, slimmed for the report. */
const pageSeen = (seen: PageSeen) => ({
	keys: seen.keys.map((k) => ({ type: k.type, key: k.key, keyCode: k.keyCode, isComposing: k.isComposing, target: k.target })),
	inputs: seen.inputs.map((x) => ({ type: x.type, data: x.data ?? null, target: x.target })),
});

// --- page helpers ----------------------------------------------------------------------------------

async function exists(selector: string): Promise<boolean> {
	return browser.execute((s) => document.querySelector(s) !== null, selector);
}
/** Poll `read` until it is true or `timeout` ms passed; the last answer. */
async function until(read: () => Promise<boolean>, timeout: number, step = 100): Promise<boolean> {
	const deadline = Date.now() + timeout;
	let ok = await read();
	while (!ok && Date.now() < deadline) {
		await browser.pause(step);
		ok = await read();
	}
	return ok;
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

// --- the bars ----------------------------------------------------------------------------------------

async function barCount(bar: ImeBar): Promise<number> {
	return browser.execute((s) => document.querySelectorAll(s).length, bar.bar);
}
/** The window as the kit's judgements take it: the bar, its input's value, the focus. */
async function barState(bar: ImeBar): Promise<BarState> {
	return browser.execute(
		(barSel, inputSel) => {
			const input = document.querySelector<HTMLInputElement>(inputSel);
			return {
				open: document.querySelectorAll(barSel).length === 1,
				value: input ? input.value : null,
				focusInInput: !!input && document.activeElement === input,
			};
		},
		bar.bar,
		bar.input,
	);
}
async function sheetLike(bar: ImeBar): Promise<SheetState> {
	return barAsSheet(await barState(bar));
}
/** Tidy-up, through the DOM (not what is judged): the input emptied. Returns what it held (null = no input). */
async function clearInputByDom(bar: ImeBar): Promise<string | null> {
	return browser.execute((s) => {
		const f = document.querySelector<HTMLInputElement>(s);
		if (!f) return null;
		const was = f.value;
		if (was !== '') {
			f.value = '';
			f.dispatchEvent(new Event('input', { bubbles: true }));
		}
		return was;
	}, bar.input);
}
/** Tidy-up, through the DOM: the bar's close button pressed when the bar is open. Returns whether one was open. */
async function closeBarByButton(bar: ImeBar): Promise<boolean> {
	const pressed = await browser.execute((s) => {
		const close = document.querySelector<HTMLElement>(s);
		if (!close) return false;
		close.click();
		return true;
	}, bar.close);
	if (pressed) await until(async () => (await barCount(bar)) === 0, 10_000);
	return pressed;
}

// --- the document (the find bar's; never written) -----------------------------------------------------

let docBytes: string | null = null;
/** FIND_DOC's bytes on the disk. */
function readDoc(): string | null {
	try {
		return fs.readFileSync(fileOf(FIND_DOC), 'utf8');
	} catch {
		return null;
	}
}
async function docOpen(): Promise<boolean> {
	return exists(MD_FACE);
}
/** FIND_DOC opened from the Explorer (a click on its row), its Markdown face up. */
async function openDoc(): Promise<boolean> {
	if (await docOpen()) return true;
	await clickExplorerRow(uriOf(FIND_DOC));
	return until(docOpen, 30_000, 200);
}

// --- real input: the screen (calibration as issue1026-ime-gate.e2e.ts) ----------------------------------------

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
/** A real click on the status bar (before any bar is open). */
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
function environment(item: string, extra: Record<string, unknown> = {}): never {
	const frontApp = (extra.answer as { front_app?: unknown } | undefined)?.front_app ?? null;
	const reason = `${item}${frontApp ? ` (front app: ${JSON.stringify(frontApp)})` : ''}`;
	realInputBlocked = reason;
	report(REPORT, { gate: 'environment', side: VARIANT, of: GATE, item, reason, ...extra });
	throw new Error(`environment: ${reason}`);
}
/** An environment row that does NOT end the it nor block the later real input (one round not reached). */
function environmentRow(item: string, extra: Record<string, unknown> = {}): void {
	report(REPORT, { gate: 'environment', side: VARIANT, of: GATE, item, reason: item, ...extra });
}
/** The environment rows already written, by `${where} ${kind}` (each written once per round / after()). */
const environmentOnceKeys = new Set<string>();
function environmentOnce(where: string, kind: string, item: string, extra: Record<string, unknown> = {}): void {
	const key = `${where} ${kind}`;
	if (environmentOnceKeys.has(key)) return;
	environmentOnceKeys.add(key);
	environmentRow(`${where}: ${item}`, extra);
}
/** A real single click at a viewport point (the calibrated route first). */
async function realClick(clientX: number, clientY: number): Promise<{ sent: boolean; recorded: boolean; target: string | null; answers: Array<Record<string, unknown> | null> }> {
	requireRealInput();
	refreshFrame(screen!.pid);
	const s = toScreen(clientX, clientY);
	const answers: Array<Record<string, unknown> | null> = [];
	const routes = screen!.route === 'hid' ? ['hid', 'pid'] : ['pid', 'hid'];
	for (const route of routes) {
		const before = await mouseMark();
		const a = await operator('click', { x: s.x, y: s.y, route }, 240_000);
		answers.push(a);
		if (a && a.idle_short === true) environment(`the user was at the keyboard (idle ${String(a.idle_s)} s) when the click at (${s.x}, ${s.y}) was due; not sent`, { answer: a });
		if (a && a.front === false) environment(`the driver could not bring the window to the front for the click at (${s.x}, ${s.y}); not sent`, { answer: a });
		await browser.pause(400);
		const rec = (await mouseAfter(before)).find((m) => m.type === 'mousedown');
		if (a?.sent === true && rec) return { sent: true, recorded: true, target: rec.target, answers };
	}
	return { sent: answers.some((a) => a?.sent === true), recorded: false, target: null, answers };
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

// --- the IME (the driver's ime-type / ime-keys / inputsource) ---------------------------------------------

/** Japanese typed through the IME (the driver's ime-type); an environment row (the it ends) when it could not be sent. */
async function imeType(args: Record<string, unknown>): Promise<Record<string, unknown> | null> {
	requireRealInput();
	const a = await operator('ime-type', args, 240_000);
	if (a && a.idle_short === true) environment(`the user was at the keyboard (idle ${String(a.idle_s)} s) when the Japanese typing was due; not typed`, { answer: a });
	if (a && a.front === false) environment('the driver could not bring the window to the front for the Japanese typing; not typed', { answer: a });
	return a;
}
/** HID keys while a conversion may be open (the driver's ime-keys: the front is read, never repaired). */
async function imeKeys(items: string[], settleMs = 600): Promise<Record<string, unknown> | null> {
	requireRealInput();
	const a = await operator('ime-keys', { items }, 240_000);
	if (a && a.idle_short === true) environment(`the user was at the keyboard (idle ${String(a.idle_s)} s) when ${items.join(' ')} was due; not sent`, { answer: a });
	if (a && a.front === false) environment(`the app was not in front for ${items.join(' ')} (the driver does not repair the front while a conversion may be open); not sent`, { answer: a });
	if (a && a.sent !== true) environment(`the driver could not send ${items.join(' ')} (realinput keys refused); not sent`, { answer: a });
	await browser.pause(settleMs);
	return a;
}
/**
 * The user's input source back (the driver's inputsource restore), by the TIS switch alone (`refocus: false`: the front
 * is never taken from the user here). When it was not put back (the kit's restoreFailure) or the request gave no answer,
 * an environment row once per `where` (the user's Mac may be left on the Japanese source). Never throws.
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
const slimIme = (a: Record<string, unknown> | null) =>
	a
		? {
				typed: a.typed ?? null,
				sent: a.sent ?? null,
				front: a.front ?? null,
				space: (a.space as { sent?: unknown } | null | undefined)?.sent ?? null,
				return: a.return ?? null,
				before: (a.before as { id?: string } | undefined)?.id ?? null,
				during: (a.during as { id?: string } | undefined)?.id ?? null,
			}
		: null;
/** The driver's answer says the Space was sent (ime-type's `space` = realinput's answer to keycode 49). */
const spaceSent = (ime: Record<string, unknown> | null) => (ime?.space as { sent?: unknown } | null | undefined)?.sent === 'key';

/**
 * The end of every round's IME part, whatever happened in it (an environment exit included): a conversion still open is
 * closed with Esc ×2 — only while the bar is open and the focus is in its input (with the bar gone its input and the
 * marked text are gone too, and an Escape would go to what is behind) — then the user's input source put back. The Esc
 * goes straight to the driver's ime-keys (which sends nothing when the user is at the keyboard or the app is not in
 * front); when it was needed but not sent, or the conversion is still open after it, an environment row once per
 * `where` (the input source switch may then commit the marked text into the input, which the tidy-up empties). Nothing
 * here throws.
 */
async function settleIme(bar: ImeBar, pm: PageMark | null, where: string): Promise<void> {
	const escNotDone = (why: string, extra: Record<string, unknown> = {}) => environmentOnce(where, 'esc', `${why} — what the IME left may be committed into the bar's input by the input source switch (the input is emptied after)`, extra);
	try {
		if (pm) {
			let seen: PageSeen | null = null;
			let state: BarState | null = null;
			try {
				seen = await pageSince(pm);
				state = await barState(bar);
			} catch (e) {
				escNotDone('the page could not be read; a conversion may be left open', { error: String(e) });
			}
			if (seen && state && compositionOpen(seen.inputs) && state.open && state.focusInInput) {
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
					await browser.pause(500);
					let again: PageSeen | null = null;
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
/** After the IME part: the input emptied and the bar closed through the DOM (a reset row when anything was done). Never throws. */
async function tidyBar(bar: ImeBar, where: string): Promise<void> {
	try {
		const held = await clearInputByDom(bar);
		const wasOpen = await closeBarByButton(bar);
		if (wasOpen || (held !== null && held !== '')) report(REPORT, { gate: 'reset', side: VARIANT, of: GATE, bar: bar.id, when: where, input_held: held, bar_closed_by_button: wasOpen, bars_after: await barCount(bar) });
	} catch (e) {
		environmentRow(`${where}: the bar could not be tidied up (${String(e)})`);
	}
}

// --- one round ------------------------------------------------------------------------------------------------

/**
 * A round up to the marked text (the header's 1〜3): the bar open, the focus in its input, "tesuto" typed through the IME
 * and left unconfirmed. `marked` is told where the page's events of the IME part begin (settleIme needs it whatever
 * happens after). False = an environment row was written and the round is not judged.
 */
async function toMarkedText(bar: ImeBar, r: ImeRound, tag: string, marked: (pm: PageMark) => void): Promise<boolean> {
	// The find bar keeps its query when it closes (Viewer.svelte closeFind): an earlier round's text is taken away first.
	const held = await clearInputByDom(bar);
	if (held) report(REPORT, { gate: 'reset', side: VARIANT, of: GATE, bar: bar.id, when: `${tag}: before the click`, input_held: held });

	// 2. the focus, by a real click in the input
	const rect = await rectOf(bar.input);
	if (!rect || rect.width < 8 || rect.height < 4) environment(`${tag}: the bar's input has no box to click`, { rect });
	const click = await realClick(Math.round(rect.x + rect.width / 2), Math.round(rect.y + rect.height / 2));
	await browser.pause(250);
	const focused = await barState(bar);
	if (!click.recorded) environment(`${tag}: the click in the bar's input was not seen by the page`, { rect, state: focused });
	if (!focused.open) environment(`${tag}: the bar is gone after the click meant for its input`, { rect, click_target: click.target, state: focused });
	if (!focused.focusInInput) environment(`${tag}: after the real click the focus is not in the bar's input`, { rect, click_target: click.target, state: focused });
	if (focused.value !== '') environment(`${tag}: the bar's input is not empty before the typing`, { state: focused });

	// 3. "tesuto" through the IME, never confirmed; the Japanese source stays on and the app is not refocused after
	const pm = await pageMark();
	marked(pm);
	const ime = await imeType({ romaji: IME_ROMAJI, convert: r.convert, confirm: false, restore: false });
	if (ime && ime.typed !== IME_ROMAJI) environment(`${tag}: the driver typed ${JSON.stringify(ime.typed)}, not "${IME_ROMAJI}" (a key was not sent) — not judged`, { ime: slimIme(ime) });
	if (r.convert && ime && !spaceSent(ime)) environment(`${tag}: the driver did not send the Space — not judged`, { ime: slimIme(ime) });
	await browser.pause(500);
	const typed = await pageSince(pm);
	const state = await barState(bar);
	const key = ENTER_ON ? 'Return' : 'Escape';
	fact(`${tag}: ${r.what} — what the bar's input shows and what the page saw`, { ime: slimIme(ime), value: state.value, value_has_non_ascii: nonAscii(state.value ?? ''), state, page: pageSeen(typed) });
	if (compositionStarts(typed.inputs).length === 0) {
		environmentRow(`${tag}: the IME did not start a conversion in the bar's input (no compositionstart) — (a)(b)(c) not judged`, { ime: slimIme(ime), page: pageSeen(typed) });
		return false;
	}
	if (!compositionOpen(typed.inputs)) {
		environmentRow(`${tag}: the conversion was already over before the first ${key} (a compositionend came with the typing) — (a)(b)(c) not judged`, { ime: slimIme(ime), page: pageSeen(typed) });
		return false;
	}
	if (!state.open || !state.focusInInput) {
		environmentRow(`${tag}: after the typing the bar is not open with the focus in its input (no ${key} was sent yet) — (a)(b)(c) not judged`, { ime: slimIme(ime), state, page: pageSeen(typed) });
		return false;
	}
	if (!compositionStarts(typed.inputs).every((x) => x.target.includes(bar.inputTestid))) {
		environmentRow(`${tag}: the conversion did not start in the bar's input — (a)(b)(c) not judged`, { page: pageSeen(typed) });
		return false;
	}
	return true;
}

/** The start of a round (the header's 1): the bar, by its menu event. */
async function openBar(bar: ImeBar, tag: string): Promise<void> {
	for (const other of IME_BARS) if ((await barCount(other)) !== 0) await tidyBar(other, `${tag}: a bar was open before the round`);
	if (bar.needsDocument && !(await openDoc())) environment(`${tag}: ${FIND_DOC} could not be opened in its Markdown face (the find bar needs a document)`);
	await emitMenu(bar.menuEvent);
	const opened = await until(async () => (await barCount(bar)) === 1 && (await exists(bar.input)), 15_000);
	if (!judge(`${tag}: the menu event (${bar.menuEvent}) opens one ${bar.what}`, opened, { bars: await barCount(bar) })) {
		throw new Error(`${tag}: ${bar.what} did not open`);
	}
}

/**
 * One round (the header's 1〜6). Everything the IME part leaves is undone in the `finally` (settleIme, then tidyBar),
 * on the ordinary path and on an environment exit alike.
 */
async function imeRound(bar: ImeBar, r: ImeRound): Promise<void> {
	const tag = `${bar.id}-${r.id}`;
	await openBar(bar, tag);
	let pm: PageMark | null = null;
	try {
		if (!(await toMarkedText(bar, r, tag, (m) => (pm = m)))) return;
		let state = await sheetLike(bar);

		// 4. real Escapes one at a time while marked text is open and the bar is there
		const steps: EscapeStep[] = [];
		let open = true;
		for (let n = 1; moreEscapes(n - 1, open, state); n++) {
			const mark = await pageMark();
			await imeKeys([ESC]);
			const seen = await pageSince(mark);
			const openAfter = compositionOpen((await pageSince(pm!)).inputs);
			const after = await sheetLike(bar);
			const step = escapeStep(n, open, openAfter, seen, state, after);
			steps.push(step);
			fact(`${tag}: real Escape ${n} — ${step.open_after ? 'marked text is still open' : 'the composition ended'}; the bar is ${after.sheet ? 'open' : 'gone'}`, { ...step });
			open = openAfter;
			state = after;
		}
		const v = roundVerdict(steps);
		fact(`${tag}: the bar's input value before the first Escape and after each one`, { values: v.filter_values, escapes: steps.length });

		if (v.a === null) fact(`${tag} (a): not judged — no Escape left marked text behind in this round (the first Escape ended the composition)`);
		else {
			judge(`${tag} (a): each real Escape the IME took that left marked text in the input kept ${bar.what} open`, v.a, { escapes: v.holding.map((s) => ({ n: s.n, keydowns: s.keydowns, bar_after: s.after.sheet, value_after: s.after.filter })) });
		}

		if (v.ending && v.b !== null) {
			fact(`${tag}: the keydown of the Escape that ended the composition`, { escape: v.ending.n, ...v.shape });
			judge(`${tag} (b): the real Escape that ended the composition (it cancelled the marked text) kept ${bar.what} open (#1034)`, v.b, {
				escape: v.ending.n,
				shape: v.shape,
				value_before: v.ending.before.filter,
				value_after: v.ending.after.filter,
				focus_in_input_after: v.ending.after.focusInFilter,
			});
		} else if (v.ending_not_seen === 'the-composition-never-ended') {
			environmentRow(`${tag}: the composition was still open after ${steps.length} real Escapes (the IME did not give the marked text up) — (b)(c) not judged`, { values: v.filter_values });
		} else {
			fact(`${tag} (b): not judged — ${v.ending_not_seen === 'the-sheet-closed-at-an-earlier-escape' ? 'the bar was gone after an earlier Escape ((a) is false), so no further Escape was sent' : 'no Escape was sent'}`);
		}

		// 5. one more real Escape with no marked text, the Japanese source still on: the bar closes
		if (v.b === true) {
			const before = await barState(bar);
			const mark = await pageMark();
			await imeKeys([ESC], 0);
			const closed = await until(async () => (await barCount(bar)) === 0, 3_000);
			await browser.pause(500);
			const seen = await pageSince(mark);
			const after = await barState(bar);
			fact(`${tag}: the keydown of the Escape with no marked text`, { keydown: plainKeydown(seen.keys), page: pageSeen(seen) });
			judge(`${tag} (c): one more real Escape with no marked text closes ${bar.what}`, closed, { keydown: plainKeydown(seen.keys), before, after });
		} else fact(`${tag} (c): not judged — the bar was not left open with the composition ended ((b) is ${v.b === null ? 'not judged' : 'false'})`);
	} finally {
		await settleIme(bar, pm, tag);
		await tidyBar(bar, `${tag}: after the round`);
	}
}

// --- one round with the Return (Issue #1084) ---------------------------------------------------------------------

/** What the bar shows of its Return's work (BAR_RESULT). */
async function barResult(bar: ImeBar): Promise<string | null> {
	return browser.execute((s) => document.querySelector(s)?.textContent?.trim() ?? null, BAR_RESULT[bar.id]);
}
/** The Enter keydowns since the last call, with whether the page took them (read after the dispatch: the events are kept). */
async function takenReturns(): Promise<Array<{ keyCode: number; isComposing: boolean; defaultPrevented: boolean }>> {
	return browser.execute(() => {
		const w = window as unknown as { __gate1084Returns?: KeyboardEvent[] };
		if (!w.__gate1084Returns) {
			const kept: KeyboardEvent[] = [];
			w.__gate1084Returns = kept;
			window.addEventListener('keydown', (e) => void (e.key === 'Enter' && kept.push(e)), true);
		}
		return w.__gate1084Returns.splice(0).map((e) => ({ keyCode: e.keyCode, isComposing: e.isComposing, defaultPrevented: e.defaultPrevented }));
	});
}

/** One round of the stage `ime-bars-enter` (the header): the same bar and marked text, then real Returns one at a time. */
async function enterRound(bar: ImeBar, r: ImeRound): Promise<void> {
	const tag = `${bar.id}-${r.id}`;
	await openBar(bar, tag);
	let pm: PageMark | null = null;
	try {
		if (!(await toMarkedText(bar, r, tag, (m) => (pm = m)))) return;
		let result = await barResult(bar);
		if (barActed(bar.id, result) !== false) {
			environmentRow(`${tag}: the bar does not show the state the Returns start from (the find bar: the first of two or more matches; Go To: no message) — (a)(b)(c) not judged`, { result, state: await barState(bar) });
			return;
		}

		// 4. real Returns one at a time while marked text is open and the focus is in the bar's input
		const steps: ReturnStep[] = [];
		let state = barAsField(await barState(bar));
		let open = true;
		let taken = await takenReturns();
		for (let n = 1; moreReturns(n - 1, open, state); n++) {
			const mark = await pageMark();
			await takenReturns();
			await imeKeys([RET], 1_000);
			const seen = await pageSince(mark);
			taken = await takenReturns();
			const openAfter = compositionOpen((await pageSince(pm!)).inputs);
			const after = barAsField(await barState(bar));
			result = await barResult(bar);
			const did = barActed(bar.id, result);
			if (did === null && !fieldLost(after)) {
				environmentRow(`${tag}: after real Return ${n} the bar's result cannot be read (what the IME left has fewer than two matches) — not judged further`, { result, after });
				return;
			}
			const step = returnStep(n, open, openAfter, seen, did === false ? [] : [{ hosts: null }], state, after);
			steps.push(step);
			fact(`${tag}: real Return ${n} — ${step.open_after ? 'marked text is still open' : 'the composition ended'}; the bar ${did === false ? 'did nothing' : 'did its work (or is gone)'}`, { result, taken, keydowns: step.keydowns, keyups: step.keyups, composition: step.composition, before: state.add, after: after.add });
			open = openAfter;
			state = after;
		}
		const v = returnVerdict(steps);
		if (v.a !== null) judge(`${tag} (a): each real Return the IME took that left marked text in the input did nothing in ${bar.what}`, v.a, { returns: v.holding.map((s) => s.n), result });
		if (v.ending && v.ending.keydowns.length === 0) {
			environmentRow(`${tag}: the composition ended while a real Return was sent, but the page saw no Enter keydown for it — (b)(c) not judged`, { return: v.ending.n, shape: v.shape, keyups: v.ending.keyups });
			return;
		}
		if (v.ending && v.b !== null) {
			const detail = { return: v.ending.n, shape: v.shape, taken, result, value_before: v.ending.before.add, value_after: v.ending.after.add };
			judge(`${tag} (b): the real Return that confirmed the conversion did nothing in ${bar.what} (#1084)`, v.b, detail);
			judge(`${tag} (b): that Return was left to the IME (its keydown is not defaultPrevented)`, taken.every((k) => !k.defaultPrevented), detail);
			judge(`${tag} (b): after it the input still holds the confirmed text and the focus`, v.b_kept === true && !fieldLost(state), detail);
		} else if (v.ending_not_seen === 'the-field-was-lost-at-an-earlier-return') {
			judge(`${tag}: each real Return that left marked text behind left the bar open with the focus in its input`, false, { state });
		} else {
			environmentRow(`${tag}: ${v.ending_not_seen} — (b)(c) not judged`, { returns: steps.length, values: v.field_values, shape: v.shape });
		}

		// 5. one more real Return with no marked text, the Japanese source still on: the bar does its work
		if (v.b === true && !fieldLost(state)) {
			const before = result;
			const mark = await pageMark();
			await imeKeys([RET], 0);
			await until(async () => barActed(bar.id, await barResult(bar)) === true, 3_000);
			const keydown = plainReturnKeydown((await pageSince(mark)).keys);
			result = await barResult(bar);
			if (!keydown) environmentRow(`${tag}: the page did not see the Return with no marked text — (c) not judged`, { before, result });
			else judge(`${tag} (c): one more real Return with no marked text works in ${bar.what} (${bar.id === 'find' ? 'the next match' : 'the path is looked for'})`, barActed(bar.id, result) === true, { keydown, before, result });
		} else fact(`${tag} (c): not judged — (b) is ${v.b === null ? 'not judged' : v.b ? 'true, but the focus left the input' : 'false'}`);
	} finally {
		await settleIme(bar, pm, tag);
		await tidyBar(bar, `${tag}: after the round`);
	}
}

const TITLE = ENTER_ON
	? 'Issue #1084 — the find bar and the Go To bar with the real Japanese IME: the Return that confirms the marked text does nothing, the next Return works'
	: 'Issue #1034 — the find bar and the Go To bar with the real Japanese IME: the Escape that cancels the marked text keeps the bar, the next Escape closes it';

describe(TITLE, function () {
	this.timeout(1_500_000);
	let pid = 0;

	before(async function () {
		if (!DEVICE || !STAGE_ON) this.skip();
		for (const [name, value] of Object.entries({ VELLIS_GATE_BIN: bin, VELLIS_GATE_AXTOOL: axtool, VELLIS_GATE_REALINPUT: realinput, VELLIS_E2E_INITIAL_ROOT: root })) {
			if (!value) throw new Error(`${name} is not set`);
		}
		fs.mkdirSync(SHOTS_DIR, { recursive: true });
		fs.rmSync(OP_DIR, { recursive: true, force: true });
		await waitForAppMounted();
		await installGateRecorder();
		await installHooks();
		pid = appPid();
		if (ENTER_ON) fs.writeFileSync(fileOf(ENTER_DOC_FILE), ENTER_DOC_TEXT);
		for (const rel of new Set([DOC_FILE, FIND_DOC])) await waitForExplorerRow(uriOf(rel), { timeout: 30_000, nudgeDir: root, nudgePrefix: 'issue1034-root' });
		docBytes = readDoc();
		report(REPORT, {
			gate: 'setup',
			side: VARIANT,
			of: GATE,
			operator: OPERATOR,
			pid,
			bin,
			root,
			bars: IME_BARS.map((b) => b.id),
			rounds: IME_ROUNDS.map((r) => r.id),
			...(ENTER_ON ? { max_returns: MAX_RETURNS } : { max_escapes: MAX_ESCAPES }),
			doc: DOC_FILE,
			find_doc: FIND_DOC,
			doc_bytes: docBytes === null ? null : docBytes.length,
			idle: (await operator('idle')) ?? null,
		});
		await calibrate(pid);
	});

	beforeEach(function () {
		if (!DEVICE) return;
		realInputBlocked = calibrationBlocked;
	});
	afterEach(function () {
		if (!DEVICE) return;
		if (this.currentTest?.state === 'failed') {
			report(REPORT, { gate: 'failed', side: VARIANT, of: GATE, test: this.currentTest.title, error: String(this.currentTest.err ?? '') });
		}
	});
	after(async function () {
		if (!DEVICE || !STAGE_ON) return;
		try {
			// No real key is sent after this; the source back by the TIS switch alone (inputSource), the front not taken.
			await inputSource('restore', 'after()').catch(() => null);
			for (const bar of IME_BARS) await tidyBar(bar, 'after()');
			report(REPORT, {
				gate: 'teardown',
				side: VARIANT,
				of: GATE,
				bars: await Promise.all(IME_BARS.map(async (b) => ({ id: b.id, count: await barCount(b).catch(() => null) }))),
				page_dialogs: (await readGateRecord()).dialogs,
			});
			await restoreGateRecorder();
		} finally {
			await operator('done', {}, 60_000).catch(() => null);
		}
	});

	for (const { bar, round, id } of barRounds()) {
		if (ENTER_ON) {
			it(`issue1084 ${id}: ${bar.what} — ${round.what}, then real Returns one at a time — (a)(b) while the IME takes them they do nothing in the bar, (c) the next one (no marked text) works`, async () => {
				if (!needsReal(`${id}: the IME in ${bar.what}`)) return;
				await enterRound(bar, round);
			});
			continue;
		}
		it(`issue1034 ${id}: ${bar.what} — ${round.what}, then real Escapes one at a time — (a) those that leave marked text keep the bar, (b) the one that ends the composition keeps the bar, (c) the next one (no marked text) closes it`, async () => {
			if (!needsReal(`${id}: the IME in ${bar.what}`)) return;
			await imeRound(bar, round);
		});
	}

	it(`the document was not touched: ${FIND_DOC}’s bytes are as they were and its face shows no unsaved mark`, async () => {
		const now = readDoc();
		judge(`${FIND_DOC}'s bytes are as they were before the rounds (the typing went to the bars only)`, docBytes !== null && now === docBytes, { before: docBytes?.length ?? null, after: now?.length ?? null });
		if (await docOpen()) judge(`${FIND_DOC}'s face shows no unsaved mark`, !(await exists(UNSAVED_BADGE)));
		else fact(`${FIND_DOC}'s face is not open (no round opened it): the unsaved mark is not read`);
	});

	it('dialogs the page stubbed during the run: none from the product (what the driver answered is in the operator log)', async () => {
		const rec = await readGateRecord();
		judge('no window.alert / confirm / prompt reached the page', rec.dialogs.length === 0, { dialogs: rec.dialogs });
	});
});
