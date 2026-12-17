import { browser } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
	assertIpcInterceptionWorks,
	emitMenu,
	installGateRecorder,
	invokeFromPage,
	readCapturedIpc,
	readGateRecord,
	report,
	restoreGateRecorder,
	setIpcBlock,
	setIpcCapture,
	SHOTS_DIR,
	waitForAppMounted,
	waitForExplorerRow,
} from '../gate-helpers';
import {
	asciiNotReached,
	compositionOpen,
	ENTER_ROUNDS,
	FAILURE_LINE_WAIT_MS,
	fieldLost,
	GATE,
	HALF_WIDTH_KEYCODE,
	IME_ROMAJI,
	IME_SHEET_ENTER_STAGE,
	MAX_RETURNS,
	moreReturns,
	nonAscii,
	nonAsciiNotJudgeable,
	nonAsciiVerdict,
	plainKeydown,
	plainNotJudgeable,
	plainVerdict,
	restoreFailure,
	returnStep,
	roundVerdict,
	savedHosts,
	type EnterRound,
	type FieldState,
	type Json,
	type PageInputEvent,
	type PageKeyEvent,
	type ReturnStep,
	type SaveCall,
} from '../issue1033-ime-kit';

/**
 * Issue #1033 — the device gate with the REAL Japanese IME: in the Machines sheet's "Other host" field, the Return that
 * confirms the conversion must not add a host. Expected (the Issue): the Return that confirms the conversion adds
 * nothing; a host is added only by a Return with no marked text. (Found while working on Issue #1026; the sheet is the
 * same component, the driver and the tools are those of the stage `ime-sheet`.)
 *
 * Issue #1038 (approved 2026-12-13): a text with a character that is not ASCII is not a host — the sheet adds none and
 * shows the reason under the field. 「テスト」 confirmed by the IME is therefore no longer a host the Return with no marked
 * text adds, so the rounds that judge #1033 make the marked text ASCII first (F10: the Japanese IME's key for half-width
 * roman letters — "tesuto" stays marked, now ASCII, an alias the sheet takes), and one more round leaves 「テスト」 and
 * judges #1038 on the device ((d) below) — the Issue's "type Japanese in Other host and press Return: not added".
 *
 * Each round (tests/e2e/issue1033-ime-kit.ts ENTER_ROUNDS: "tesuto" typed + F10, "tesuto" + Space + F10 — what the IME
 * shows before the Return depends on the Mac's live conversion, so both are run and recorded — and "tesuto" + Space left
 * in Japanese), in the document window the driver starts (a folder root, no Dashboard):
 *
 *  1. File ▸ SSH Machines…'s event (`menu_ssh_machines`) opens the sheet — judged
 *  2. a real click in the Other host field (the focus must be there, else the environment's)
 *  3. "tesuto" typed through the IME by the driver (`ime-type`: Kotoeri Romaji, HID keys one by one, `confirm: false` =
 *     the driver sends no Return of its own, `restore: false` = the Japanese source stays on and the app is not
 *     refocused; `convert` = the Space); in the ASCII rounds then F10 on the HID route (`ime-keys`, the front never
 *     repaired): the marked text must be the half-width "tesuto" (the kit's `asciiNotReached`), else an environment row
 *     and the round is not judged
 *  4. real Returns ONE AT A TIME on the HID route, the front never repaired (`ime-keys`), while marked text is open (at
 *     most MAX_RETURNS): after each, what the page saw (the Enter keydown's key / keyCode / isComposing, the
 *     composition events, the ms between the compositionend and the keydown), the field (its value, the focus) and the
 *     lists the page handed to `agents_set_remote_hosts` for that key — one fact row per Return
 *       (a) every Return the IME took that left marked text behind added no host
 *       (b) the Return that ended the composition (compositionend: the conversion confirmed) added no host, and the
 *           field still holds the confirmed text (#1033) — judged only when that Return reached the page (the page
 *           saw an Enter keydown or an Enter keyup for it; else an environment row: see below)
 *     No further Return is sent once the sheet or the field's focus is gone (a red row: see below).
 *  5. one more real Return, no marked text, the Japanese source still on (as the user would press it):
 *       (c) the ASCII rounds: exactly one `agents_set_remote_hosts` holding the field's text; the gate stops that save
 *           (answered with an error), so the field keeps its text and the sheet shows one failure line under it
 *           (`machines-add-error`, #1040) holding the stopped save's answer — waited for up to FAILURE_LINE_WAIT_MS
 *           (before #1040 the field was emptied even though the save failed)
 *     (judged only with the sheet open, the focus in the field, and a text the sheet takes as a host — its Add button
 *     is enabled; else a red row or an environment row: see below)
 *       (d) the Japanese round (#1038): no `agents_set_remote_hosts`, the field keeps the text, the sheet shows the reason
 *           under the field (`machines-add-problem`) before and after the key, and its Add button is disabled
 *     (judged only with the sheet open, the focus in the field, and a text in it that is not ASCII; else a red row or an
 *     environment row, as (c))
 *  6. tidy up: a conversion still open is closed with Esc ×2 (only while the sheet and the field's focus are there), the
 *     user's input source put back (the TIS switch alone), the field emptied and the sheet closed through the DOM
 *
 * Facts (rows without `pass`), for the unit test's premise (src/components/agents/MachinesSheet.issue1033.wiring.test.ts
 * holds "the Enter that confirms the conversion comes as a keydown with keyCode 229: isComposing false after the
 * compositionend, or isComposing true"): the row `<round>: the keydown of the Return that ended the composition` says
 * whether the device shows one of those shapes (`is_the_unit_test_shape`, `held_as`), and the plain Return's keydown is
 * recorded too.
 *
 * Not in this gate: the key repeat of a held Return (the unit test's 6〜8: an Enter keydown with `repeat: true` adds no
 * host). The driver's tool cannot send it as built — `realinput keys`' `k:<code>@<hold ms>` only waits between a
 * synthesized key-down and key-up (no keydown marked as an autorepeat is posted, and the OS's own repeat is not
 * expected for a synthesized key: not measured), and `key`'s `repeat=<n>` presses the key n times (each a fresh
 * keydown). Whether the device sends the repeats as keyCode 13 with `repeat: true` is therefore not recorded here.
 *
 * The registered machines are not touched: `agents_set_remote_hosts` is stopped at the page for the whole run (the gate
 * recorder's block: the request is kept with its `hosts`, an error is answered, nothing reaches Rust — no settings.json
 * written, no ssh started for a host named 「テスト」). So "adds a host" is judged by the list the page hands over, in the
 * product's broken state too. The last-but-one `it` judges that every such request of the run was stopped there and
 * that the machines the app reads back (`agents_ssh_hosts`) are those of before the run. The app runs in the driver's
 * throwaway home (no ~/.ssh/config: an empty list).
 *
 * Environment, not product (the same split as issue1026-ime-gate.e2e.ts): the user at the keyboard (the idle), the window
 * not in front, a click the page did not see or that did not put the focus in the field → an environment row and the it
 * ends (`environment:`); the IME not starting a conversion (no compositionstart), the conversion over before the first
 * Return, the composition still open after MAX_RETURNS Returns, the composition over in a Return's step with no Enter
 * keydown nor keyup seen by the page (the Return went elsewhere: the product's keydown handler was not tried, so (b)
 * would be green in the broken state too), a confirmed text the sheet does not take as a host (its Add button
 * disabled, or the field blank) → an environment row for that round (what was seen up to there is still judged).
 * Judgements are the rows with `pass` (gate "issue1033") in
 * `$VELLIS_GATE_SHOTS/req74-report.jsonl`; the operator steps go through `<SHOTS_DIR>/req74-op/req-<n>.json`.
 *
 * No round ends on fact rows alone: the driver's exit code reads only the rows with `pass: false` (1) and the
 * environment rows (4), so a part of (a)(b)(c) that was not judged always comes with one of the two. Product, not
 * environment — a red row of its own (the gate sent the key into the field with the app in front and the user idle;
 * only the page does these):
 *   - `agents_set_remote_hosts` requested by the typing alone, before any Return of the round
 *   - the sheet gone or the focus out of the Other host field right after a real Return (the kit's `fieldLost`): after
 *     one that left marked text behind (the Return that confirms the conversion cannot be sent: (b)(c) not judged), or
 *     after the one that confirmed the conversion (the Return with no marked text cannot be sent: (c) not judged)
 *
 * Runs only under `scripts/gate-device/req74-gate.sh` with VELLIS_GATE_REQ74_STAGE=ime-sheet-enter (VELLIS_GATE_DEVICE=1;
 * a build with dev-features + webdriver, `tauri-webdriver` on the PATH, the screen unlocked, 180 s of idle):
 *   out=/private/tmp/vellis-gate1033 && mkdir -p "$out"
 *   pnpm tauri build --debug --no-bundle -f webdriver,dev-features && cp src-tauri/target/debug/vellis "$out/vellis-gate1033"
 *   for t in axtool realinput submenu; do xcrun swiftc -O scripts/gate-device/$t.swift -o "$out/$t"; done
 *   VELLIS_GATE_BIN="$out/vellis-gate1033" VELLIS_GATE_AXTOOL="$out/axtool" VELLIS_GATE_REALINPUT="$out/realinput" \
 *     VELLIS_GATE_SUBMENU="$out/submenu" VELLIS_GATE_OUT="$out" VELLIS_GATE_REQ74_STAGE=ime-sheet-enter scripts/gate-device/req74-gate.sh
 * (a dry run — the fixtures, the build's kind, the stage taken; the app is not started — is the same line with
 * VELLIS_GATE_REQ74_DRY=1 in front.)
 * The helpers below are copies of issue1026-ime-gate.e2e.ts's (themselves issue824-ime-gate.e2e.ts's), trimmed to what
 * this spec uses (a spec is not imported: its describe would run too); the field's readers, the save requests and the
 * round are this spec's own.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const VARIANT = process.env.VELLIS_GATE_VARIANT ?? 'dev';
const OPERATOR = process.env.VELLIS_GATE_REQ74_OPERATOR === '1';
const STAGE_ON = (process.env.VELLIS_GATE_REQ74_STAGE ?? '').split(',').some((p) => p.trim() === IME_SHEET_ENTER_STAGE);
const root = process.env.VELLIS_E2E_INITIAL_ROOT ?? '';
const axtool = process.env.VELLIS_GATE_AXTOOL ?? '';
const realinput = process.env.VELLIS_GATE_REALINPUT ?? '';
const bin = process.env.VELLIS_GATE_BIN ?? '';
const REPORT = 'req74-report.jsonl';
const OP_DIR = path.join(SHOTS_DIR, 'req74-op');

/** A fixture of the driver's root the Explorer lists once the window is up (req74-fixtures.sh). */
const ROOT_FILE = 'notes.md';
const uriOf = (rel: string) => `file://${path.join(root, rel).split(path.sep).join('/')}`;

/** macOS virtual keycodes (US ANSI). */
const KEY = { return: 36, escape: 53, f10: HALF_WIDTH_KEYCODE } as const;
/** One real Return on the HID route (the driver's ime-keys item). */
const RET = `k:${KEY.return}`;
/** The ASCII rounds only: F10 once, on the HID route — the Japanese IME turns the marked text into half-width letters. */
const TO_ASCII = `k:${KEY.f10}`;
/** Tidy-up only: the real Esc twice (the first may only close the candidates). */
const ESC = `k:${KEY.escape}`;
const ESC_TWICE = [ESC, 'w:400', ESC];

const SHEET = '[data-testid="machines-sheet"]';
const ADD_INPUT = `${SHEET} [data-testid="machines-add-input"]`;
const ADD_BUTTON = `${SHEET} [data-testid="machines-add"]`;
/** The reason the sheet shows under the Other host field when its text is not a host (#1038). */
const ADD_PROBLEM = `${SHEET} [data-testid="machines-add-problem"]`;
/** The line the sheet shows under the Other host field when the save of an added host failed (#1040). */
const ADD_ERROR = `${SHEET} [data-testid="machines-add-error"]`;
const DONE = `${SHEET} [data-testid="machines-done"]`;
const MENU_SSH_MACHINES_EVENT = 'menu_ssh_machines';
/** The command that saves the registered machines: stopped at the page for the whole run (never reaches Rust). */
const SET_HOSTS_COMMAND = 'agents_set_remote_hosts';
/** The command that reads the registered machines (read-only; before and after the run). */
const SSH_HOSTS_COMMAND = 'agents_ssh_hosts';
/** What the gate recorder answers for a blocked command (gate-helpers.ts installGateRecorder). */
const BLOCKED_BODY = 'blocked by gate check';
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
 * Listeners on the window in the capture phase (before the Other host field's own keydown listener). Times are
 * `performance.timeOrigin + performance.now()` (ms, finer than Date.now(): the compositionend and the Return's keydown
 * are a few ms apart).
 */
async function installHooks(): Promise<void> {
	await browser.execute(() => {
		const w = window as unknown as { __gate1033?: Hooks };
		if (w.__gate1033) return;
		const g: Hooks = { mouse: [], keys: [], inputs: [] };
		w.__gate1033 = g;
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
		const g = (window as unknown as { __gate1033?: Hooks }).__gate1033;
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

// --- the Machines sheet ------------------------------------------------------------------------------

async function sheetCount(): Promise<number> {
	return browser.execute((s) => document.querySelectorAll(s).length, SHEET);
}
/** The window as the kit's judgements take it: the sheet, the Other host field's value, the focus, the Add button, the reason, the failure lines. */
async function fieldState(): Promise<FieldState> {
	return browser.execute(
		(sheetSel, addSel, buttonSel, problemSel, errorSel) => {
			const add = document.querySelector<HTMLInputElement>(addSel);
			const button = document.querySelector<HTMLButtonElement>(buttonSel);
			const problem = document.querySelector<HTMLElement>(problemSel);
			return {
				sheet: document.querySelectorAll(sheetSel).length === 1,
				add: add ? add.value : null,
				focusInAdd: !!add && document.activeElement === add,
				addable: button ? !button.disabled : null,
				problem: problem ? (problem.textContent ?? '').trim() : null,
				errors: Array.from(document.querySelectorAll<HTMLElement>(errorSel)).map((e) => (e.textContent ?? '').trim()),
			};
		},
		SHEET,
		ADD_INPUT,
		ADD_BUTTON,
		ADD_PROBLEM,
		ADD_ERROR,
	);
}
/** Tidy-up, through the DOM (not what is judged): the Other host field emptied. Returns what it held (null = no field). */
async function clearFieldByDom(): Promise<string | null> {
	return browser.execute((s) => {
		const f = document.querySelector<HTMLInputElement>(s);
		if (!f) return null;
		const was = f.value;
		if (was !== '') {
			f.value = '';
			f.dispatchEvent(new Event('input', { bubbles: true }));
		}
		return was;
	}, ADD_INPUT);
}
/** Tidy-up, through the DOM: Done pressed when a sheet is open. Returns whether one was open. */
async function closeSheetByDone(): Promise<boolean> {
	const pressed = await browser.execute((s) => {
		const done = document.querySelector<HTMLElement>(s);
		if (!done) return false;
		done.click();
		return true;
	}, DONE);
	if (pressed) await until(async () => (await sheetCount()) === 0, 10_000);
	return pressed;
}

// --- the save requests (`agents_set_remote_hosts`, stopped at the page) ---------------------------------------

interface HostsRequest {
	/** The `hosts` the page handed over (null = the request carried no list of strings). */
	hosts: string[] | null;
	/** The gate recorder answered it (the block): it never reached Rust. */
	stopped: boolean;
}
/** The `agents_set_remote_hosts` requests the page made so far, in order. */
async function hostsRequests(): Promise<HostsRequest[]> {
	return (await readCapturedIpc()).filter((c) => c.cmd === SET_HOSTS_COMMAND).map((c) => ({ hosts: savedHosts(c.args as Json), stopped: c.ok === false && c.body === BLOCKED_BODY }));
}
async function saveMark(): Promise<number> {
	return (await hostsRequests()).length;
}
/** The lists the page handed to save since `mark` (one key's worth). */
async function savesSince(mark: number): Promise<SaveCall[]> {
	return (await hostsRequests()).slice(mark).map((c) => ({ hosts: c.hosts }));
}
/** The registered machines as the app reads them back (`agents_ssh_hosts`' `selected`; null = the read failed). */
async function registeredHosts(): Promise<string[] | null> {
	const r = await invokeFromPage<{ selected: string[] }>(SSH_HOSTS_COMMAND);
	return r.ok && r.value ? r.value.selected : null;
}

// --- real input: the screen (calibration as issue824-ime-gate.e2e.ts) ----------------------------------------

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
/** A real click on the status bar (before any sheet is open: the sheet's backdrop covers the window and closes on a click). */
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
 * closed with Esc ×2 — only while the sheet is open and the focus is in its Other host field (elsewhere an Escape would
 * go to what has the focus or is behind) — then the user's input source put back. The Esc goes straight to the driver's
 * ime-keys (which sends nothing when the user is at the keyboard or the app is not in front); when it was needed but
 * not sent, or the conversion is still open after it, an environment row once per `where` (the input source switch may
 * then commit the marked text into the field, which the tidy-up empties). Nothing here throws.
 */
async function settleIme(pm: PageMark | null, where: string): Promise<void> {
	const escNotDone = (why: string, extra: Record<string, unknown> = {}) => environmentOnce(where, 'esc', `${why} — what the IME left may be committed into the Other host field by the input source switch (the field is emptied after)`, extra);
	try {
		if (pm) {
			let seen: PageSeen | null = null;
			let state: FieldState | null = null;
			try {
				seen = await pageSince(pm);
				state = await fieldState();
			} catch (e) {
				escNotDone('the page could not be read; a conversion may be left open', { error: String(e) });
			}
			if (seen && state && compositionOpen(seen.inputs) && state.sheet && state.focusInAdd) {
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
/** After the IME part: the Other host field emptied and the sheet closed through the DOM (a reset row when anything was done). Never throws. */
async function tidySheet(where: string): Promise<void> {
	try {
		const held = await clearFieldByDom();
		const wasOpen = await closeSheetByDone();
		if (wasOpen || (held !== null && held !== '')) report(REPORT, { gate: 'reset', side: VARIANT, of: GATE, when: where, field_held: held, sheet_closed_by_done: wasOpen, sheets_after: await sheetCount() });
	} catch (e) {
		environmentRow(`${where}: the sheet could not be tidied up (${String(e)})`);
	}
}

// --- one round ------------------------------------------------------------------------------------------------

/**
 * One round (the header's 1〜6). Everything the IME part leaves is undone in the `finally` (settleIme, then tidySheet),
 * on the ordinary path and on an environment exit alike.
 */
async function returnRound(r: EnterRound): Promise<void> {
	const tag = r.id;
	if ((await sheetCount()) !== 0) await tidySheet(`${tag}: a sheet was open before the round`);

	// 1. the sheet, by File ▸ SSH Machines…'s event
	await emitMenu(MENU_SSH_MACHINES_EVENT);
	const opened = await until(async () => (await sheetCount()) === 1, 15_000);
	if (!judge(`${tag}: File ▸ SSH Machines…’s event (${MENU_SSH_MACHINES_EVENT}) opens one Machines sheet in the document window`, opened, { sheets: await sheetCount() })) {
		throw new Error(`${tag}: the Machines sheet did not open`);
	}
	let pm: PageMark | null = null;
	try {
		if (!(await until(() => exists(ADD_INPUT), 15_000))) environment(`${tag}: the sheet never showed its Other host field (the hosts did not load in the driver's throwaway home)`);

		// 2. the focus, by a real click in the Other host field
		const rect = await rectOf(ADD_INPUT);
		if (!rect || rect.width < 8 || rect.height < 4) environment(`${tag}: the Other host field has no box to click`, { rect });
		const click = await realClick(Math.round(rect.x + rect.width / 2), Math.round(rect.y + rect.height / 2));
		await browser.pause(250);
		const focused = await fieldState();
		if (!click.recorded) environment(`${tag}: the click in the Other host field was not seen by the page`, { rect, state: focused });
		if (!focused.sheet) environment(`${tag}: the sheet is gone after the click meant for the Other host field (the click landed outside the sheet)`, { rect, click_target: click.target, state: focused });
		if (!focused.focusInAdd) environment(`${tag}: after the real click the focus is not in the Other host field`, { rect, click_target: click.target, state: focused });
		if (focused.add !== '') environment(`${tag}: the Other host field is not empty before the typing`, { state: focused });

		// 3. "tesuto" through the IME, not confirmed by the driver; the Japanese source stays on and the app is not refocused after
		pm = await pageMark();
		const savedBeforeTyping = await saveMark();
		const ime = await imeType({ romaji: IME_ROMAJI, convert: r.convert, confirm: false, restore: false });
		if (ime && ime.typed !== IME_ROMAJI) environment(`${tag}: the driver typed ${JSON.stringify(ime.typed)}, not "${IME_ROMAJI}" (a key was not sent) — not judged`, { ime: slimIme(ime) });
		if (r.convert && ime && !spaceSent(ime)) environment(`${tag}: the driver did not send the Space — not judged`, { ime: slimIme(ime) });
		// the ASCII rounds: F10 turns the marked text into half-width letters (#1038: Japanese is not a host the sheet adds)
		if (r.ascii) await imeKeys([TO_ASCII]);
		await browser.pause(500);
		const typed = await pageSince(pm);
		let state = await fieldState();
		fact(`${tag}: ${r.what} — what the Other host field shows and what the page saw`, { ime: slimIme(ime), field: state.add, field_has_non_ascii: nonAscii(state.add ?? ''), state, page: pageSeen(typed) });
		if (compositionStarts(typed.inputs).length === 0) {
			environmentRow(`${tag}: the IME did not start a conversion in the Other host field (no compositionstart) — (a)(b)(c) not judged`, { ime: slimIme(ime), state, page: pageSeen(typed) });
			return;
		}
		if (!compositionOpen(typed.inputs)) {
			environmentRow(`${tag}: the conversion was already over before the first Return (a compositionend came with the typing) — (a)(b)(c) not judged`, { ime: slimIme(ime), state, page: pageSeen(typed) });
			return;
		}
		if (!state.sheet || !state.focusInAdd) {
			environmentRow(`${tag}: after the typing the sheet is not open with the focus in its Other host field (no Return was sent yet) — (a)(b)(c) not judged`, { ime: slimIme(ime), state, page: pageSeen(typed) });
			return;
		}
		const marked = compositionStarts(typed.inputs).every((x) => x.target.includes('machines-add-input'));
		if (!marked) {
			environmentRow(`${tag}: the conversion did not start in the Other host field — (a)(b)(c) not judged`, { state, page: pageSeen(typed) });
			return;
		}
		const notAscii = r.ascii ? asciiNotReached(typed.inputs, state) : null;
		if (notAscii !== null) {
			environmentRow(`${tag}: ${notAscii} — (a)(b)(c) not judged`, { ime: slimIme(ime), state, page: pageSeen(typed) });
			return;
		}
		const savedByTyping = await savesSince(savedBeforeTyping);
		// The product's, and counted by no Return below: a red row (the round goes on — the marked text is open in the field).
		if (savedByTyping.length > 0) judge(`${tag}: the typing alone (no Return sent yet) requested no ${SET_HOSTS_COMMAND}`, false, { saves: savedByTyping });

		// 4. real Returns one at a time while marked text is open and the field is there with the focus
		const steps: ReturnStep[] = [];
		let open = true;
		for (let n = 1; moreReturns(n - 1, open, state); n++) {
			const mark = await pageMark();
			const saved = await saveMark();
			await imeKeys([RET]);
			const seen = await pageSince(mark);
			const openAfter = compositionOpen((await pageSince(pm)).inputs);
			const after = await fieldState();
			const step = returnStep(n, open, openAfter, seen, await savesSince(saved), state, after);
			steps.push(step);
			fact(`${tag}: real Return ${n} — ${step.open_after ? 'marked text is still open' : 'the composition ended'}; ${step.saves.length === 0 ? 'no host was added' : `${SET_HOSTS_COMMAND} was requested ${step.saves.length}×`}`, { ...step });
			open = openAfter;
			state = after;
		}
		const v = roundVerdict(steps);
		fact(`${tag}: the Other host field’s value before the first Return and after each one`, { values: v.field_values, returns: steps.length, saves: v.saves });

		if (v.a === null) fact(`${tag} (a): not judged — no Return left marked text behind in this round (the first Return ended the composition)`);
		else judge(`${tag} (a): each real Return the IME took that left marked text in the Other host field added no host (no ${SET_HOSTS_COMMAND})`, v.a, { returns: v.holding.map((s) => ({ n: s.n, keydowns: s.keydowns, saves: s.saves, field_after: s.after.add })) });

		if (v.ending && v.b !== null) {
			fact(`${tag}: the keydown of the Return that ended the composition`, { return: v.ending.n, ...v.shape });
			const detail = { return: v.ending.n, shape: v.shape, confirmed: v.confirmed, saves: v.ending.saves, field_before: v.ending.before.add, field_after: v.ending.after.add, focus_in_field_after: v.ending.after.focusInAdd };
			judge(`${tag} (b): the real Return that confirmed the conversion added no host — no ${SET_HOSTS_COMMAND} (#1033)`, v.b, detail);
			judge(`${tag} (b): after that Return the Other host field still holds the confirmed text (#1033)`, v.b_kept === true, detail);
		} else if (v.ending_not_seen === 'the-return-did-not-reach-the-page') {
			environmentRow(`${tag}: the composition ended while a real Return was sent, but the page saw neither an Enter keydown nor an Enter keyup for it (the Return did not reach the page; the conversion ended for another reason) — (b)(c) not judged`, { return: v.ending?.n ?? null, shape: v.shape, confirmed: v.confirmed, saves: v.saves, values: v.field_values });
		} else if (v.ending_not_seen === 'the-composition-never-ended') {
			environmentRow(`${tag}: the composition was still open after ${steps.length} real Returns (the IME did not confirm the marked text) — (b)(c) not judged`, { values: v.field_values });
		} else if (v.ending_not_seen === 'the-field-was-lost-at-an-earlier-return') {
			const lost = steps.find((s) => fieldLost(s.after)) ?? null;
			judge(`${tag}: each real Return that left marked text behind left the sheet open with the focus in its Other host field (else the Return that confirms the conversion cannot be sent — (b)(c) not judged)`, false, { return: lost?.n ?? null, state: lost?.after ?? null, values: v.field_values });
		} else {
			environmentRow(`${tag}: no real Return was sent into the Other host field — (a)(b)(c) not judged`, { state });
		}

		// 5. one more real Return with no marked text, the Japanese source still on: the ASCII host is added once (c); the
		//    Japanese text is not added and the sheet says why (d, #1038)
		if (v.b === true) {
			const before = await fieldState();
			if (r.ascii) {
				const why = plainNotJudgeable(before);
				if (why !== null) {
					if (fieldLost(before)) judge(`${tag}: after the real Return that confirmed the conversion the sheet is open with the focus in its Other host field (else the Return with no marked text cannot be sent — (c) not judged)`, false, { why, before });
					else environmentRow(`${tag}: after the real Return that confirmed the conversion ${why} — (c) not judged`, { confirmed: v.confirmed, before });
				} else {
					const mark = await pageMark();
					const saved = await saveMark();
					await imeKeys([RET]);
					// #1040: the stopped save is answered asynchronously; its failure line comes after the key
					await until(async () => (await fieldState()).errors.length > 0, FAILURE_LINE_WAIT_MS);
					const seen = await pageSince(mark);
					const after = await fieldState();
					const saves = await savesSince(saved);
					const c = plainVerdict(before, after, saves, BLOCKED_BODY);
					const keydown = plainKeydown(seen.keys);
					fact(`${tag}: the keydown of the Return with no marked text`, { keydown, page: pageSeen(seen) });
					judge(`${tag} (c): one more real Return with no marked text hands the host to save once (one ${SET_HOSTS_COMMAND} holding the field’s text); that save is stopped, so the field keeps its text and the sheet shows one failure line with the stopped save’s answer (#1040)`, c.pass, { ...c, saves, keydown, before, after });
				}
			} else {
				const why = nonAsciiNotJudgeable(before);
				if (why !== null) {
					if (fieldLost(before)) judge(`${tag}: after the real Return that confirmed the conversion the sheet is open with the focus in its Other host field (else the Return with no marked text cannot be sent — (d) not judged)`, false, { why, before });
					else environmentRow(`${tag}: after the real Return that confirmed the conversion ${why} — (d) not judged`, { confirmed: v.confirmed, before });
				} else {
					const mark = await pageMark();
					const saved = await saveMark();
					await imeKeys([RET]);
					const seen = await pageSince(mark);
					const after = await fieldState();
					const saves = await savesSince(saved);
					const d = nonAsciiVerdict(before, after, saves);
					const keydown = plainKeydown(seen.keys);
					fact(`${tag}: the keydown of the Return with no marked text`, { keydown, page: pageSeen(seen) });
					judge(`${tag} (d): one more real Return with no marked text adds no host that is not ASCII (no ${SET_HOSTS_COMMAND}), the field keeps the text, and the sheet shows the reason under the field with Add disabled (#1038)`, d.pass, { ...d, saves, keydown, before, after });
				}
			}
		} else fact(`${tag} (${r.ascii ? 'c' : 'd'}): not judged — the confirmed text was not left in the field without a host added ((b) is ${v.b === null ? 'not judged' : 'false'})`);
	} finally {
		await settleIme(pm, tag);
		await tidySheet(`${tag}: after the round`);
	}
}

describe('Issue #1033 / #1038 — the Machines sheet’s Other host field with the real Japanese IME: the Return that confirms the conversion adds no host, the next Return adds an ASCII host once and no Japanese one', function () {
	this.timeout(900_000);
	let pid = 0;
	let registeredBefore: string[] | null = null;

	before(async function () {
		if (!DEVICE || !STAGE_ON) this.skip();
		for (const [name, value] of Object.entries({ VELLIS_GATE_BIN: bin, VELLIS_GATE_AXTOOL: axtool, VELLIS_GATE_REALINPUT: realinput, VELLIS_E2E_INITIAL_ROOT: root })) {
			if (!value) throw new Error(`${name} is not set`);
		}
		fs.mkdirSync(SHOTS_DIR, { recursive: true });
		fs.rmSync(OP_DIR, { recursive: true, force: true });
		await waitForAppMounted();
		await installGateRecorder();
		// The save command never reaches Rust in this run: proved live first, then blocked (and kept with its args).
		await assertIpcInterceptionWorks();
		await setIpcCapture([SET_HOSTS_COMMAND]);
		await setIpcBlock([SET_HOSTS_COMMAND]);
		await installHooks();
		pid = appPid();
		await waitForExplorerRow(uriOf(ROOT_FILE), { timeout: 30_000, nudgeDir: root, nudgePrefix: 'issue1033-root' });
		registeredBefore = await registeredHosts();
		report(REPORT, { gate: 'setup', side: VARIANT, of: GATE, operator: OPERATOR, pid, bin, root, rounds: ENTER_ROUNDS.map((r) => r.id), half_width_key: TO_ASCII, max_returns: MAX_RETURNS, blocked: [SET_HOSTS_COMMAND], registered_before: registeredBefore, idle: (await operator('idle')) ?? null });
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
			await tidySheet('after()');
			report(REPORT, { gate: 'teardown', side: VARIANT, of: GATE, sheets: await sheetCount().catch(() => null), set_hosts_requests: await hostsRequests().catch(() => null), page_dialogs: (await readGateRecord()).dialogs });
			await setIpcBlock([]);
			await restoreGateRecorder();
		} finally {
			await operator('done', {}, 60_000).catch(() => null);
		}
	});

	for (const r of ENTER_ROUNDS) {
		it(`issue1033 ${r.id}: ${r.what} in the Other host field, then real Returns one at a time — (a) those that leave marked text add no host, (b) the one that confirms the conversion adds no host and leaves the text, ${r.ascii ? '(c) the next one (no marked text) adds it once' : '(d) the next one (no marked text) adds no host that is not ASCII and the sheet says why (#1038)'}`, async () => {
			if (!needsReal(`${r.id}: the IME in the Machines sheet’s Other host field`)) return;
			await returnRound(r);
		});
	}

	it('nothing was saved: every agents_set_remote_hosts of the run was stopped at the page, and the registered machines read back as before', async () => {
		const requests = await hostsRequests();
		judge(`every ${SET_HOSTS_COMMAND} of the run was stopped at the page (none reached Rust: the gate left the registered machines as they were)`, requests.every((c) => c.stopped), { requests });
		const now = await registeredHosts();
		judge(`the registered machines the app reads back (${SSH_HOSTS_COMMAND}) are those of before the run`, registeredBefore !== null && now !== null && JSON.stringify(now) === JSON.stringify(registeredBefore), { before: registeredBefore, after: now });
	});

	it('dialogs the page stubbed during the run: none from the product (what the driver answered is in the operator log)', async () => {
		const rec = await readGateRecord();
		judge('no window.alert / confirm / prompt reached the page', rec.dialogs.length === 0, { dialogs: rec.dialogs });
	});
});
