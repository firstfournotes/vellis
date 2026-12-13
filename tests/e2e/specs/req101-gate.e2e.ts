import { browser } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	clickExplorerRow,
	colorKey,
	installGateRecorder,
	report,
	restoreGateRecorder,
	restoreStorage,
	setSidebarShown,
	SHOTS_DIR,
	SIDE_LAYOUT_STORAGE_KEY,
	snapshotStorage,
	waitForAppMounted,
	waitForExplorerRow,
} from '../gate-helpers';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Requirement 101 (the controls of the video and audio viewers in the form of 案C) — AC-101-8, the device gate, and
 * the parts of AC-101-1 / 2 / 3 / 4 / 5 that jsdom cannot measure (docs/requirements/req-101.md; the DOM names are
 * those of the loop's design note: the row `.video-buttons` / `.audio-buttons` holds `.controls-left`,
 * `.controls-center`, `.controls-right`; a button of the left / right group is `<svg class="ui-icon"><use
 * href="#i-…">` + `<span class="control-label">`; the border width is `MEDIA_CONTROLS_COMPACT_WIDTH_PX` of
 * src/lib/media-controls.ts).
 *
 * Changed by requirement 105 (docs/requirements/req-105.md 契約2, the approved rewrite 3 of 2026-12-11): the waveform
 * zoom moved from the waveform band's top-right corner down into the row. Its three buttons sit in `.waveform-zoom`
 * inside `.controls-right`, left of the speed button (a separator `.controls-separator`, aria-hidden, stands between
 * them), each with a `.control-label` (Zoom In / Zoom Out / Fit All) and its old aria-label as the name; the small
 * name "Waveform" (`.waveform-zoom-name`) is gone. The right group is therefore Zoom In Waveform, Zoom Out Waveform,
 * Reset Waveform Zoom, the speed button (要件100), Mute. What the zoom buttons DO (real clicks, no seek) is judged
 * as before. Requirement 105's own judgements (sizes, the separator, the label gaps, the shortcut list) are in
 * req105-gate.e2e.ts.
 *
 * A webdriver build on a real, unlocked screen. The spec sends REAL clicks itself (scripts/gate-device/realinput.swift,
 * pinned to the pid of the build under test, after a calibration click on the status bar as req76 / req88 / req83 do).
 * The page's own mousedown record tells whether a click arrived on the button it was meant for; when it did not, the
 * row is `environment`, never a verdict. The test app's OWN window is raised (axtool raise) and resized (axtool
 * setframe, pid-pinned) — no other application is brought to the front, moved or closed.
 *
 * Fixtures (run-gate-spec.sh `req101` → req101-fixtures.sh, ffmpeg lavfi, 12 s, stereo): clip.mp4 (H.264 + AAC, 25 fps:
 * a frame index), clip.webm (VP9 + Opus: no frame index), take.wav, take.m4a.
 *
 * What the gate judges (one JSON line per judgement in `$VELLIS_GATE_SHOTS/req101-report.jsonl`; a line without
 * `pass` is a fact; `gate: "environment"` = the environment stopped that gate, not the product):
 *  - V1 (clip.mp4, wide row): the row's children that take space are the three groups, in the order left / centre /
 *       right; the left group's buttons are −10 fr, −1 fr, Play, +1 fr, +10 fr (U+2212), the centre group holds
 *       `.video-readout`, the right group is Zoom In Waveform, Zoom Out Waveform, Reset Waveform Zoom, 1× Speed,
 *       Mute (要件105 / 要件100); the left group's left edge is on the row's left content edge, the right group's
 *       right edge on its right content edge, the centre group's middle on the row's middle (±4 px,
 *       getBoundingClientRect); one line (the vertical extents of every button and the centre group overlap), the
 *       groups do not overlap; every button of the left / right groups holds a `<use href="#i-…">` whose symbol is in
 *       the page and a `.control-label`; the waveform zoom (3 buttons, names as before) is in the row's right group,
 *       left of the speed button (and of the separator, when the group has one), and Reset Waveform Zoom has no "1×"
 *       (AC-101-1 / 2 / 3 as changed by 要件105 契約2)
 *  - V2 (clip.mp4, real clicks): +10 fr / +1 fr / −1 fr / −10 fr move the frame readout (`.video-frame` #n) by
 *       +10 / +1 / −1 / −10; Play → playing and the button is named Pause; Pause → paused and named Play; Mute →
 *       `muted`, aria-pressed="true", named Muted, and back; Zoom In twice / Zoom Out / Reset change the zoom (the
 *       window indicator on the seek bar appears, halves, doubles back, goes away) and none of them seeks (no
 *       `seeking` event on the media element, `currentTime` unchanged) (AC-101-8 with AC-101-1 / 3)
 *  - V3 (clip.mp4): the play button's corners are round (every border radius ≥ 50 % / half its smaller side) and its
 *       background is the resolved `--color-accent`, in light and in dark (`<html data-theme>`, as issue979's gate)
 *       (AC-101-2)
 *  - V4 (clip.mp4): with the row narrower than MEDIA_CONTROLS_COMPACT_WIDTH_PX (the app's own window resized) every
 *       `.control-label` is hidden by computed style (about 1 px wide and high, clipped) but not `display: none`, the
 *       button names are the same as when wide, the row is one line, the groups do not overlap and every button is
 *       inside the row, and a real click on Mute still works; with the row wider than the border every label is
 *       visible (AC-101-5). Screenshots: light and dark × wide and narrow
 *  - V5 (clip.webm, no frame index): the left group is Play only, the same three places; real clicks on Play / Pause
 *       and Mute; the waveform zoom in the row's right group, left of the speed button (AC-101-1)
 *  - A1〜A4 (take.wav): the same three groups with −5 s, −1 s, Play, +1 s, +5 s on the left and the zoom, the speed
 *       button and Mute on the right, the same places; real clicks from 4 s: +1 s → 5, +5 s → 10, −1 s → 9, −5 s → 4,
 *       −5 s → 0 (the start), and from 10 s: +5 s → the end; Play / Pause; Mute; the zoom in the row's right group, its
 *       real clicks change the zoom without a seek; the play button's computed style light / dark; narrow / wide as
 *       V4, with screenshots (AC-101-4 / 5 / 8)
 *  - A5 (take.m4a): the three groups and the four seek buttons by real clicks (AC-101-4)
 *  - the last `it` fails when any judgement failed, any gate was stopped by the environment or never judged, so the
 *    wdio exit status is the verdict — an environment stop is never green.
 *
 * Waits, not skips (2026-12 rules of this repository): while the screen is locked (CGSSessionScreenIsLocked) no real
 * click is sent; the gate waits up to VELLIS_GATE_LOCK_WAIT seconds (default 600) and then stops as `environment`
 * with the reason. A click that realinput refuses because another window is on top of the point is retried every
 * 5 s for VELLIS_GATE_COVER_WAIT seconds (default 120). A screenshot is taken only while the page is visible (waits
 * up to 120 s). VELLIS_GATE_IGNORE_OVERLAY_OWNERS (req101-gate.sh sets "ChatGPT" unless told otherwise) makes
 * realinput look past a click-through overlay above the normal window level (ChatGPT's full-screen mascot layer).
 *
 * Build and run (from the repository root):
 *   pnpm tauri build --debug --no-bundle -f webdriver,dev-features
 *   cp src-tauri/target/debug/vellis <out>/vellis-gate101
 *   xcrun swiftc -O scripts/gate-device/axtool.swift    -o <out>/axtool
 *   xcrun swiftc -O scripts/gate-device/realinput.swift -o <out>/realinput     # Accessibility for this terminal
 *   export VELLIS_GATE_BIN=<out>/vellis-gate101 VELLIS_GATE_AXTOOL=<out>/axtool VELLIS_GATE_OUT=<out> VELLIS_GATE_REALINPUT=<out>/realinput
 *   scripts/gate-device/req101-gate.sh            # = run-gate-spec.sh req101 after the checks (lock, realinput)
 * Runs only under that script (VELLIS_GATE_DEVICE=1); self-skipping otherwise. Written before the implementation
 * (2026-12-10): the red / green verdict belongs to the test runner.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const root = process.env.VELLIS_E2E_INITIAL_ROOT ?? '';
const axtool = process.env.VELLIS_GATE_AXTOOL ?? '';
const realinput = process.env.VELLIS_GATE_REALINPUT ?? '';
const bin = process.env.VELLIS_GATE_BIN ?? '';
const REPORT = 'req101-report.jsonl';

const fileOf = (rel: string) => path.join(root, rel);
const uriOf = (rel: string) => `file://${fileOf(rel).split(path.sep).join('/')}`;
const pause = (ms: number) => browser.pause(ms);
const r3 = (n: number) => Math.round(n * 1000) / 1000;

const MINUS = '−';
const VIDEO_LEFT = [`${MINUS}10 fr`, `${MINUS}1 fr`, 'Play', '+1 fr', '+10 fr'];
const AUDIO_LEFT = [`${MINUS}5 s`, `${MINUS}1 s`, 'Play', '+1 s', '+5 s'];
const ZOOM_NAMES = ['Zoom In Waveform', 'Zoom Out Waveform', 'Reset Waveform Zoom'];
/** The right group (要件105 契約2): the waveform zoom, the speed button (要件100), Mute. */
const RIGHT = ['Zoom In Waveform', 'Zoom Out Waveform', 'Reset Waveform Zoom', '1× Speed', 'Mute'];
const RIGHT_MUTED = ['Zoom In Waveform', 'Zoom Out Waveform', 'Reset Waveform Zoom', '1× Speed', 'Muted'];
/** px the group edges / middle may sit away from the row's edges / middle. */
const POS_TOL_PX = 4;
/** How far below / above the border width the row is made for the narrow / wide reading. */
const WIDTH_MARGIN_PX = 40;
/** Seconds a seek button's landing may differ from the expected position. */
const SEEK_TOL_S = 0.1;
const LOCK_WAIT_MS = Number(process.env.VELLIS_GATE_LOCK_WAIT ?? '600') * 1000;
const COVER_WAIT_MS = Number(process.env.VELLIS_GATE_COVER_WAIT ?? '120') * 1000;
const VISIBLE_WAIT_MS = 120_000;

type Kind = 'video' | 'audio';
const ROOT_SEL: Record<Kind, string> = { video: 'article.video-viewer', audio: 'article.audio-viewer' };
const ROW_SEL: Record<Kind, string> = { video: '.video-buttons', audio: '.audio-buttons' };
const BAND_SEL: Record<Kind, string> = { video: '.video-waveform', audio: '.audio-waveform' };
const READOUT_SEL: Record<Kind, string> = { video: '.video-readout', audio: '.audio-readout' };
const SEEK_SEL: Record<Kind, string> = { video: 'input.video-seek', audio: 'input.audio-seek' };

/** The border width, read from the source (src/lib/media-controls.ts) — the same number the app is built with. */
const MEDIA_CONTROLS_SRC = path.join(__dirname, '..', '..', '..', 'src', 'lib', 'media-controls.ts');
function readCompactWidth(): { value: number | null; why: string } {
	let text: string;
	try {
		text = fs.readFileSync(MEDIA_CONTROLS_SRC, 'utf8');
	} catch (e) {
		return { value: null, why: `cannot read ${MEDIA_CONTROLS_SRC}: ${String(e)}` };
	}
	const m = /export\s+const\s+MEDIA_CONTROLS_COMPACT_WIDTH_PX\s*(?::\s*number\s*)?=\s*([0-9][0-9_]*(?:\.[0-9]+)?)\s*;?/.exec(text);
	if (!m) return { value: null, why: `${MEDIA_CONTROLS_SRC} has no \`export const MEDIA_CONTROLS_COMPACT_WIDTH_PX = <number>\`` };
	const value = Number((m[1] ?? '').replace(/_/g, ''));
	if (!(value > 0)) return { value: null, why: `MEDIA_CONTROLS_COMPACT_WIDTH_PX is not a positive number (${m[1]})` };
	return { value, why: 'read from the source' };
}

// --- judgement (as req76) ----------------------------------------------------------------------

const fails: string[] = [];
const environments: string[] = [];
const judged = new Set<string>();

function judge(gate: string, item: string, pass: boolean, extra: Record<string, unknown> = {}): boolean {
	judged.add(gate);
	report(REPORT, { gate, item, pass, ...extra });
	if (!pass) fails.push(`${gate}: ${item}`);
	return pass;
}
function fact(gate: string, item: string, extra: Record<string, unknown> = {}): void {
	report(REPORT, { gate, item, ...extra });
}
/** The environment, not the product, stopped `gate`: one `environment` row (no `pass`), the `it` ends. */
function environment(gate: string, reason: string, extra: Record<string, unknown> = {}): never {
	environments.push(`${gate}: ${reason}`);
	report(REPORT, { gate: 'environment', for: gate, reason, ...extra });
	throw new Error(`environment (${gate}): ${reason}`);
}
/** A product judgement the rest of the `it` depends on: judged, and the `it` ends when it failed. */
function must(gate: string, item: string, pass: boolean, extra: Record<string, unknown> = {}): void {
	if (!judge(gate, item, pass, extra)) throw new Error(`${gate}: ${item}`);
}

// --- the tools (pid-pinned child processes, as req76) -------------------------------------------

function tool(exe: string, args: string[]): Record<string, unknown>[] {
	let out: string;
	try {
		out = execFileSync(exe, args, {
			encoding: 'utf8',
			timeout: 30_000,
			env: { ...process.env, AXTOOL_EXPECT_EXE: bin, REALINPUT_EXPECT_EXE: bin },
		});
	} catch (e) {
		const err = e as { stderr?: string; message?: string };
		throw new Error(`${path.basename(exe)} ${args.join(' ')} failed: ${err.stderr?.trim() || err.message}`);
	}
	return out
		.split('\n')
		.filter(Boolean)
		.map((line) => JSON.parse(line) as Record<string, unknown>);
}
const ax = (args: string[]) => tool(axtool, args);
const ri = (args: string[]) => tool(realinput, args);

function appPid(): number {
	const pids = ax(['pids-of-exe', bin]).map((r) => r.pid as number);
	if (pids.length !== 1) throw new Error(`expected one app process of ${bin}, found ${JSON.stringify(pids)}`);
	return pids[0]!;
}

function screenLocked(): boolean {
	try {
		const out = execFileSync('ioreg', ['-n', 'Root', '-d1', '-a'], { encoding: 'utf8', timeout: 10_000 });
		return /<key>CGSSessionScreenIsLocked<\/key>\s*<true\/>/.test(out);
	} catch {
		return false;
	}
}

/** While the screen is locked, nothing is sent: wait for the unlock, or stop as `environment` with the reason. */
async function waitUnlocked(gate: string): Promise<void> {
	if (!screenLocked()) return;
	fact(gate, 'the screen is locked (CGSSessionScreenIsLocked); waiting before any AX read or real click', { wait_s: LOCK_WAIT_MS / 1000 });
	const deadline = Date.now() + LOCK_WAIT_MS;
	while (Date.now() < deadline) {
		await pause(5_000);
		if (!screenLocked()) {
			fact(gate, 'the screen was unlocked; going on');
			await pause(1_500);
			return;
		}
	}
	environment(gate, `the screen stayed locked for ${LOCK_WAIT_MS / 1000} s (CGSSessionScreenIsLocked): AX windows and real clicks do not work while locked — unlock it and run the gate again`);
}

interface FrontInfo {
	ok: boolean;
	frontmost: boolean;
	focused_window: { title: string } | null;
}
/** Make the test app (its own window, by pid) frontmost with a focused window. */
async function ensureFront(gate: string, pid: number): Promise<void> {
	let f = ri(['front', String(pid)])[0] as unknown as FrontInfo;
	if (!f.ok) {
		ax(['raise', String(pid), '0']);
		const deadline = Date.now() + 5_000;
		while (Date.now() < deadline) {
			await pause(200);
			f = ri(['front', String(pid)])[0] as unknown as FrontInfo;
			if (f.ok) break;
		}
	}
	if (!f.ok) environment(gate, 'the test app could not be made frontmost with a focused window', { front: f });
}

// --- the window (the test app's own; AX, pid-pinned) ---------------------------------------------

interface Frame {
	x: number;
	y: number;
	w: number;
	h: number;
}
function frameOf(row: Record<string, unknown> | undefined): Frame | null {
	if (!row) return null;
	const f: Frame = { x: Number(row.x), y: Number(row.y), w: Number(row.w), h: Number(row.h) };
	return [f.x, f.y, f.w, f.h].every((v) => Number.isFinite(v)) ? f : null;
}
function axFrame(pid: number): Frame | null {
	try {
		return frameOf(ax(['axwins', String(pid)])[0]);
	} catch {
		return null;
	}
}
/** The displays' frames in AX coordinates (NSScreen read through osascript; nothing is sent to any application). */
function displayFrames(): Frame[] {
	const script =
		'ObjC.import("AppKit"); var s = $.NSScreen.screens, out = []; ' +
		'var top = s.count > 0 ? s.objectAtIndex(0).frame.size.height : 0; ' +
		'for (var i = 0; i < s.count; i++) { var f = s.objectAtIndex(i).frame; ' +
		'out.push({ x: f.origin.x, y: top - f.origin.y - f.size.height, w: f.size.width, h: f.size.height }); } ' +
		'JSON.stringify(out)';
	try {
		const out = execFileSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script], { encoding: 'utf8', timeout: 15_000 });
		return (JSON.parse(out) as Array<Record<string, unknown>>).map((d) => frameOf(d)).filter((d): d is Frame => d !== null);
	} catch {
		return [];
	}
}
function displayOf(f: Frame, displays: Frame[]): Frame | null {
	return displays.find((d) => f.x >= d.x && f.x < d.x + d.w && f.y >= d.y && f.y < d.y + d.h) ?? displays[0] ?? null;
}

// --- real input: the screen (as req76) ------------------------------------------------------------

interface Screen {
	pid: number;
	frame: { x: number; y: number; w: number; h: number };
	dx: number;
	dy: number;
	route: 'pid' | 'hid';
}
let screen: Screen | null = null;
let realInputBlocked: string | null = null;
let lastOwnInput = 0;

function toScreen(clientX: number, clientY: number): { x: number; y: number } {
	if (!screen) throw new Error('screen not calibrated');
	return { x: Math.round(screen.frame.x + screen.dx + clientX), y: Math.round(screen.frame.y + screen.dy + clientY) };
}
function largestOnScreen(pid: number): Record<string, unknown> | undefined {
	return ax(['cgwins', String(pid)])
		.filter((w) => w.onscreen === true)
		.sort((a, b) => (b.w as number) * (b.h as number) - (a.w as number) * (a.h as number))[0];
}
function refreshFrame(pid: number): void {
	if (!screen) return;
	const w = largestOnScreen(pid);
	if (w) screen.frame = { x: w.x as number, y: w.y as number, w: w.w as number, h: w.h as number };
}

interface MouseRec {
	type: string;
	clientX: number;
	clientY: number;
	target: string;
	/** Name (aria-label or text) of the button the event's target is in, or null. */
	button: string | null;
}
async function installMouseHook(): Promise<void> {
	await browser.execute(() => {
		const w = window as unknown as { __gate101mouse?: MouseRec[] };
		if (w.__gate101mouse) return;
		const list: MouseRec[] = [];
		w.__gate101mouse = list;
		const describe = (t: EventTarget | null) =>
			t instanceof Element ? `${t.tagName.toLowerCase()}.${(t.getAttribute('class') ?? '').trim().split(/\s+/).join('.')}` : String(t);
		const buttonName = (t: EventTarget | null) => {
			const b = t instanceof Element ? t.closest('button') : null;
			if (!b) return null;
			return (b.getAttribute('aria-label') ?? b.textContent ?? '').replace(/\s+/g, ' ').trim();
		};
		for (const type of ['mousedown', 'mouseup'] as const) {
			window.addEventListener(type, (e) => list.push({ type, clientX: e.clientX, clientY: e.clientY, target: describe(e.target), button: buttonName(e.target) }), true);
		}
	});
}
async function mouseRecs(): Promise<MouseRec[]> {
	return browser.execute(() => JSON.parse(JSON.stringify((window as unknown as { __gate101mouse?: MouseRec[] }).__gate101mouse ?? [])) as MouseRec[]);
}

/**
 * Find the window and measure the WKWebView's offset in it with one real left click on the status bar (a click there
 * does nothing), as req76 does. Never throws: when no real input can go out, the reason is kept and every gate that
 * needs a real click stops as `environment`.
 */
async function calibrate(pid: number): Promise<void> {
	try {
		await waitUnlocked('calibration');
		await ensureFront('calibration', pid);
	} catch (e) {
		realInputBlocked = String(e);
		return;
	}
	const w = largestOnScreen(pid);
	if (!w) {
		realInputBlocked = 'the test app has no on-screen window';
		report(REPORT, { gate: 'environment', for: 'calibration', reason: realInputBlocked });
		return;
	}
	const inner = await browser.execute(() => ({ innerWidth: window.innerWidth, innerHeight: window.innerHeight }));
	const guess = { dx: Math.round(((w.w as number) - inner.innerWidth) / 2), dy: (w.h as number) - inner.innerHeight };
	screen = { pid, frame: { x: w.x as number, y: w.y as number, w: w.w as number, h: w.h as number }, dx: guess.dx, dy: guess.dy, route: 'hid' };
	const bar = await browser.execute(() => {
		const el = document.querySelector('footer.status-bar');
		if (!el) return null;
		const r = el.getBoundingClientRect();
		return { x: r.x, y: r.y, width: r.width, height: r.height };
	});
	if (!bar) {
		realInputBlocked = 'no status bar for the calibration click';
		report(REPORT, { gate: 'environment', for: 'calibration', reason: realInputBlocked });
		return;
	}
	const client = { x: Math.round(bar.x + bar.width / 2), y: Math.round(bar.y + bar.height / 2) };
	const s = toScreen(client.x, client.y);
	let md: MouseRec | undefined;
	const attempts: Array<{ route: string; facts: unknown }> = [];
	for (const route of ['hid', 'pid'] as const) {
		const before = (await mouseRecs()).length;
		try {
			attempts.push({ route, facts: ri(['click', String(pid), String(s.x), String(s.y), route])[0] });
		} catch (e) {
			attempts.push({ route, facts: String(e) });
			continue;
		}
		lastOwnInput = Date.now();
		await pause(400);
		md = (await mouseRecs()).slice(before).find((m) => m.type === 'mousedown');
		if (md) {
			screen.route = route;
			break;
		}
	}
	if (!md) {
		realInputBlocked = 'the calibration click was not seen by the page on either route';
		report(REPORT, { gate: 'environment', for: 'calibration', reason: realInputBlocked, attempts });
		return;
	}
	const measured = { dx: s.x - screen.frame.x - md.clientX, dy: s.y - screen.frame.y - md.clientY };
	const drift = { dx: measured.dx - guess.dx, dy: measured.dy - guess.dy };
	screen.dx = measured.dx;
	screen.dy = measured.dy;
	report(REPORT, { gate: 'calibration', pid, window: w, inner, guess, measured, drift, mousedown: md, attempts });
	if (Math.abs(drift.dx) > 4 || Math.abs(drift.dy) > 4) {
		realInputBlocked = `the calibration click drifted by ${JSON.stringify(drift)}`;
		report(REPORT, { gate: 'environment', for: 'calibration', reason: realInputBlocked });
	}
}

/** Wait while the user is at the keyboard or the mouse (HID idle short while our own last input is old). */
async function waitUserIdle(gate: string): Promise<void> {
	const deadline = Date.now() + 60_000;
	for (;;) {
		let idle = Number.POSITIVE_INFINITY;
		try {
			idle = Number(ri(['idle'])[0]?.idle_seconds ?? Number.POSITIVE_INFINITY);
		} catch {
			return;
		}
		if (!(idle < 2 && Date.now() - lastOwnInput > 4_000)) return;
		if (Date.now() >= deadline) {
			environment(gate, `the user was at the keyboard or the mouse for a minute (HID idle ${idle.toFixed(1)} s); no real input was sent`);
		}
		await pause(2_000);
	}
}

type Scope = 'left' | 'right' | 'zoom';
const SCOPE_SEL: Record<Scope, string> = { left: '.controls-left', right: '.controls-right', zoom: '.waveform-zoom' };

/** Viewport centre of the button named `name` inside `scope` of the visible viewer of `kind`, or null. */
async function buttonPoint(kind: Kind, scope: Scope, name: string): Promise<{ x: number; y: number } | null> {
	return browser.execute(
		(rootSel, scopeSel, n) => {
			const visible = (el: Element) => {
				const r = el.getBoundingClientRect();
				return r.width > 0 && r.height > 0;
			};
			const viewer = Array.from(document.querySelectorAll(rootSel)).find(visible);
			const box = viewer?.querySelector(scopeSel);
			if (!box) return null;
			const nameOf = (b: Element) => (b.getAttribute('aria-label') ?? b.textContent ?? '').replace(/\s+/g, ' ').trim();
			const button = Array.from(box.querySelectorAll('button')).find((b) => nameOf(b) === n);
			if (!button) return null;
			const r = button.getBoundingClientRect();
			if (r.width <= 0 || r.height <= 0) return null;
			return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
		},
		ROOT_SEL[kind],
		SCOPE_SEL[scope],
		name,
	);
}

/**
 * A real left click on the button named `name` (inside `scope` of the visible viewer). The page's mousedown must
 * arrive on that button; otherwise the click is the environment's failure, not the product's. A refusal because
 * another window is on top of the point (or the app lost the front) is retried every 5 s for COVER_WAIT_MS.
 */
async function realPress(gate: string, pid: number, kind: Kind, scope: Scope, name: string): Promise<void> {
	if (realInputBlocked) environment(gate, `no real input in this run: ${realInputBlocked}`);
	const deadline = Date.now() + COVER_WAIT_MS;
	for (;;) {
		await waitUnlocked(gate);
		await waitUserIdle(gate);
		await ensureFront(gate, pid);
		refreshFrame(pid);
		const p = await buttonPoint(kind, scope, name);
		must(gate, `the button "${name}" is on screen in ${SCOPE_SEL[scope]} of the ${kind} viewer`, p !== null, { kind, scope, name });
		const s = toScreen(p!.x, p!.y);
		const route = screen!.route;
		const before = (await mouseRecs()).length;
		let facts: unknown;
		try {
			ri(['move', String(pid), String(s.x), String(s.y), route]);
			await pause(150);
			facts = ri(['click', String(pid), String(s.x), String(s.y), route])[0];
		} catch (e) {
			const msg = String(e);
			if (/topmost window|not frontmost|no on-screen window/.test(msg) && Date.now() < deadline) {
				fact(gate, `the click on "${name}" was refused (another window on top, or the app lost the front); waiting and trying again`, { detail: msg });
				await pause(5_000);
				continue;
			}
			environment(gate, `realinput refused the click on "${name}": ${msg}`, { client: p, screen: s });
		}
		lastOwnInput = Date.now();
		await pause(350);
		const down = (await mouseRecs()).slice(before).find((m) => m.type === 'mousedown');
		fact(gate, `real click sent on "${name}"`, { kind, scope, client: p, screen: s, route, down, facts });
		if (!down) environment(gate, `the page saw no mousedown from the real click on "${name}"`, { client: p, screen: s, facts });
		if (down.button !== name) environment(gate, `the real click meant for "${name}" landed on ${down.target} (button ${JSON.stringify(down.button)})`, { client: p, screen: s, down });
		return;
	}
}

// --- the page ----------------------------------------------------------------------------------

interface Box {
	left: number;
	top: number;
	right: number;
	bottom: number;
	width: number;
	height: number;
}
interface LabelFacts {
	text: string;
	rect: Box;
	display: string;
	visibility: string;
	position: string;
	clip: string;
	clipPath: string;
	overflow: string;
	opacity: string;
}
interface ButtonFacts {
	name: string;
	title: string | null;
	ariaPressed: string | null;
	rect: Box;
	uses: string[];
	/** Every `<use>` points at `#i-…` and that `<symbol>` is in the page. */
	usesResolve: boolean;
	label: LabelFacts | null;
	text: string;
}
interface GroupFacts {
	rect: Box;
	buttons: ButtonFacts[];
	hasReadout: boolean;
}
interface ControlsFacts {
	found: boolean;
	row: Box | null;
	rowClientWidth: number;
	rowClass: string;
	content: { left: number; right: number } | null;
	/** The row's children that take space, by their `controls-*` class (or their class list when they have none). */
	children: string[];
	left: GroupFacts | null;
	center: GroupFacts | null;
	right: GroupFacts | null;
	/** Names of the zoom buttons found inside the row, in document order (要件105: all three, in the right group). */
	zoomInRow: string[];
	band: Box | null;
	/** The zoom group `.waveform-zoom` of the row's right group (要件105 契約2; before, it was inside the band). */
	zoom: { rect: Box; buttons: ButtonFacts[] } | null;
	/** The speed button of the right group (`button.speed-button`, 要件100). */
	speed: Box | null;
	/** The separator of the right group (`.controls-separator`, 要件105), when it has one. */
	separator: Box | null;
	media: { paused: boolean; muted: boolean; currentTime: number; duration: number; seeking: boolean } | null;
	frameText: string | null;
	indicator: Box | null;
	visibility: string;
}

async function readControls(kind: Kind): Promise<ControlsFacts> {
	return browser.execute(
		(sel, zoomNames) => {
			const box = (el: Element): Box => {
				const r = el.getBoundingClientRect();
				return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
			};
			const visible = (el: Element) => {
				const r = el.getBoundingClientRect();
				return r.width > 0 && r.height > 0;
			};
			const nameOf = (b: Element) => (b.getAttribute('aria-label') ?? b.textContent ?? '').replace(/\s+/g, ' ').trim();
			const buttonFacts = (b: HTMLButtonElement): ButtonFacts => {
				const uses = Array.from(b.querySelectorAll('use')).map((u) => u.getAttribute('href') ?? u.getAttribute('xlink:href') ?? '');
				const usesResolve = uses.length > 0 && uses.every((h) => h.startsWith('#i-') && document.getElementById(h.slice(1))?.tagName.toLowerCase() === 'symbol');
				const labelEl = b.querySelector('.control-label');
				let label: LabelFacts | null = null;
				if (labelEl) {
					const cs = getComputedStyle(labelEl);
					label = {
						text: (labelEl.textContent ?? '').replace(/\s+/g, ' ').trim(),
						rect: box(labelEl),
						display: cs.display,
						visibility: cs.visibility,
						position: cs.position,
						clip: cs.clip,
						clipPath: cs.clipPath,
						overflow: cs.overflow,
						opacity: cs.opacity,
					};
				}
				return { name: nameOf(b), title: b.getAttribute('title'), ariaPressed: b.getAttribute('aria-pressed'), rect: box(b), uses, usesResolve, label, text: (b.textContent ?? '').replace(/\s+/g, ' ').trim() };
			};
			const empty: ControlsFacts = { found: false, row: null, rowClientWidth: 0, rowClass: '', content: null, children: [], left: null, center: null, right: null, zoomInRow: [], band: null, zoom: null, speed: null, separator: null, media: null, frameText: null, indicator: null, visibility: document.visibilityState };
			const viewer = Array.from(document.querySelectorAll(sel.root)).find(visible);
			if (!viewer) return empty;
			const row = viewer.querySelector<HTMLElement>(sel.row);
			const media = viewer.querySelector<HTMLMediaElement>('video, audio');
			const band = viewer.querySelector(sel.band);
			const rightEl = row ? (Array.from(row.children).find((c) => c.classList.contains('controls-right')) ?? null) : null;
			const zoomEl = rightEl?.querySelector('.waveform-zoom') ?? null;
			const speedEl = rightEl?.querySelector('button.speed-button') ?? null;
			const separatorEl = rightEl?.querySelector('.controls-separator') ?? null;
			const indicator = viewer.querySelector('.seek-window-indicator');
			const group = (cls: string): GroupFacts | null => {
				const g = row ? Array.from(row.children).find((c) => c.classList.contains(cls)) : undefined;
				if (!g) return null;
				return { rect: box(g), buttons: Array.from(g.querySelectorAll<HTMLButtonElement>('button')).map(buttonFacts), hasReadout: g.querySelector(sel.readout) !== null };
			};
			let content: { left: number; right: number } | null = null;
			if (row) {
				const cs = getComputedStyle(row);
				const r = row.getBoundingClientRect();
				const n = (v: string) => Number.parseFloat(v) || 0;
				content = { left: r.left + n(cs.borderLeftWidth) + n(cs.paddingLeft), right: r.right - n(cs.borderRightWidth) - n(cs.paddingRight) };
			}
			return {
				found: true,
				row: row ? box(row) : null,
				rowClientWidth: row?.clientWidth ?? 0,
				rowClass: row?.getAttribute('class') ?? '',
				content,
				children: row
					? Array.from(row.children)
							.filter((c) => visible(c) || c.classList.contains('controls-left') || c.classList.contains('controls-center') || c.classList.contains('controls-right'))
							.map((c) => Array.from(c.classList).find((k) => k.startsWith('controls-')) ?? (c.getAttribute('class') ?? c.tagName.toLowerCase()))
					: [],
				left: group('controls-left'),
				center: group('controls-center'),
				right: group('controls-right'),
				zoomInRow: row ? Array.from(row.querySelectorAll('button')).map(nameOf).filter((nm) => zoomNames.includes(nm)) : [],
				band: band ? box(band) : null,
				zoom: zoomEl
					? {
							rect: box(zoomEl),
							buttons: Array.from(zoomEl.querySelectorAll<HTMLButtonElement>('button')).map(buttonFacts),
						}
					: null,
				speed: speedEl ? box(speedEl) : null,
				separator: separatorEl ? box(separatorEl) : null,
				media: media ? { paused: media.paused, muted: media.muted, currentTime: media.currentTime, duration: media.duration, seeking: media.seeking } : null,
				frameText: viewer.querySelector('.video-frame')?.textContent?.trim() ?? null,
				indicator: indicator ? box(indicator) : null,
				visibility: document.visibilityState,
			};
		},
		{ root: ROOT_SEL[kind], row: ROW_SEL[kind], band: BAND_SEL[kind], readout: READOUT_SEL[kind] },
		ZOOM_NAMES,
	) as Promise<ControlsFacts>;
}

const names = (g: GroupFacts | null) => (g ? g.buttons.map((b) => b.name) : null);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

async function waitFor<T>(read: () => Promise<T>, ok: (v: T) => boolean, timeout: number, step = 200): Promise<{ value: T; ok: boolean }> {
	const deadline = Date.now() + timeout;
	let value = await read();
	while (!ok(value)) {
		if (Date.now() >= deadline) return { value, ok: false };
		await pause(step);
		value = await read();
	}
	return { value, ok: true };
}

/** Count `seeking` events of the visible viewer's media element (installed once per element). */
async function installSeekCounter(kind: Kind): Promise<void> {
	await browser.execute((rootSel) => {
		const viewer = Array.from(document.querySelectorAll(rootSel)).find((el) => el.getBoundingClientRect().width > 0);
		const m = viewer?.querySelector('video, audio') as (HTMLMediaElement & { __gate101?: boolean }) | null | undefined;
		if (!m || m.__gate101) return;
		m.__gate101 = true;
		const w = window as unknown as { __gate101seeking?: number };
		w.__gate101seeking = w.__gate101seeking ?? 0;
		m.addEventListener('seeking', () => {
			w.__gate101seeking = (w.__gate101seeking ?? 0) + 1;
		});
	}, ROOT_SEL[kind]);
}
async function seekingCount(): Promise<number> {
	return browser.execute(() => (window as unknown as { __gate101seeking?: number }).__gate101seeking ?? 0);
}

/** Put the paused position at `seconds` through the seek bar (setup only — not one of the judged buttons). */
async function seekTo(kind: Kind, seconds: number): Promise<void> {
	await browser.execute(
		(rootSel, sel, s) => {
			const viewer = Array.from(document.querySelectorAll(rootSel)).find((el) => el.getBoundingClientRect().width > 0);
			const input = viewer?.querySelector<HTMLInputElement>(sel);
			if (!input) return;
			input.value = String(s);
			input.dispatchEvent(new Event('input', { bubbles: true }));
			input.dispatchEvent(new Event('change', { bubbles: true }));
		},
		ROOT_SEL[kind],
		SEEK_SEL[kind],
		seconds,
	);
	await waitFor(() => readControls(kind), (c) => c.media !== null && !c.media.seeking && Math.abs(c.media.currentTime - seconds) < SEEK_TOL_S, 8_000);
	await pause(300);
}

async function openMedia(gate: string, name: string, kind: Kind): Promise<ControlsFacts> {
	await clickExplorerRow(uriOf(name));
	const opened = await waitFor(() => readControls(kind), (c) => c.media !== null && Number.isFinite(c.media.duration) && c.media.duration > 0, 20_000);
	must(gate, `${name} opens in the ${kind} viewer (a <${kind}> with a duration)`, opened.ok, { media: opened.value.media });
	// The waveform analysis (the zoom needs the band's width and the duration; the band is drawn after it).
	await browser
		.waitUntil(async () => browser.execute((rootSel) => {
			const viewer = Array.from(document.querySelectorAll(rootSel)).find((el) => el.getBoundingClientRect().width > 0);
			return viewer !== undefined && viewer.querySelector('.waveform-note') === null;
		}, ROOT_SEL[kind]), { timeout: 30_000 })
		.catch(() => undefined);
	await installSeekCounter(kind);
	await pause(400);
	return readControls(kind);
}

async function getTheme(): Promise<string | null> {
	return browser.execute(() => document.documentElement.getAttribute('data-theme'));
}
/** Set `<html data-theme>` (null = remove it); returns what it was (as issue979's gate). */
async function setTheme(theme: string | null): Promise<string | null> {
	return browser.execute((t) => {
		const html = document.documentElement;
		const was = html.getAttribute('data-theme');
		if (t === null) html.removeAttribute('data-theme');
		else html.setAttribute('data-theme', t);
		return was;
	}, theme);
}

interface PlayStyle {
	theme: string | null;
	found: boolean;
	radii: string[];
	width: number;
	height: number;
	background: string;
	accent: string;
	iconColor: string | null;
	onAccent: string;
}
/** The play button's computed style with `<html data-theme>` set to `theme` for the reading (put back afterwards). */
async function readPlayStyle(kind: Kind, theme: 'light' | 'dark'): Promise<PlayStyle> {
	return browser.execute(
		(rootSel, t) => {
			const html = document.documentElement;
			const before = html.getAttribute('data-theme');
			html.setAttribute('data-theme', t);
			try {
				const viewer = Array.from(document.querySelectorAll(rootSel)).find((el) => el.getBoundingClientRect().width > 0);
				const left = viewer?.querySelector('.controls-left');
				const play = left ? Array.from(left.querySelectorAll('button')).find((b) => ['Play', 'Pause'].includes((b.getAttribute('aria-label') ?? b.textContent ?? '').replace(/\s+/g, ' ').trim())) : undefined;
				const probe = document.createElement('span');
				probe.textContent = 'probe';
				(viewer ?? document.body).appendChild(probe);
				const read = (prop: string, value: string, out: string) => {
					probe.style.setProperty(prop, value);
					const v = getComputedStyle(probe).getPropertyValue(out);
					probe.style.removeProperty(prop);
					return v;
				};
				const accent = read('background-color', 'var(--color-accent)', 'background-color');
				const onAccent = read('color', 'var(--color-on-accent)', 'color');
				probe.remove();
				if (!play) return { theme: t, found: false, radii: [], width: 0, height: 0, background: '', accent, iconColor: null, onAccent };
				const cs = getComputedStyle(play);
				const r = play.getBoundingClientRect();
				const svg = play.querySelector('svg');
				return {
					theme: t,
					found: true,
					radii: [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius],
					width: r.width,
					height: r.height,
					background: cs.backgroundColor,
					accent,
					iconColor: svg ? getComputedStyle(svg).color : null,
					onAccent,
				};
			} finally {
				if (before === null) html.removeAttribute('data-theme');
				else html.setAttribute('data-theme', before);
			}
		},
		ROOT_SEL[kind],
		theme,
	) as Promise<PlayStyle>;
}

/** Every corner at least half round: `50%` or more, or a length of at least half the smaller side. */
function roundCorners(s: PlayStyle): boolean {
	const half = Math.min(s.width, s.height) / 2;
	return (
		s.radii.length === 4 &&
		s.radii.every((v) => {
			const first = v.trim().split(/\s+/)[0] ?? '';
			const n = Number.parseFloat(first);
			if (!Number.isFinite(n)) return false;
			return first.endsWith('%') ? n >= 50 : n >= half - 0.5;
		})
	);
}

async function waitVisible(gate: string): Promise<void> {
	const deadline = Date.now() + VISIBLE_WAIT_MS;
	for (;;) {
		const state = await browser.execute(() => document.visibilityState);
		if (state === 'visible') return;
		if (Date.now() >= deadline) {
			environment(gate, `the page stayed ${state} for ${VISIBLE_WAIT_MS / 1000} s (the app's window is covered or minimised) — environment, not the product`);
		}
		await pause(2_000);
	}
}
async function shot(gate: string, name: string): Promise<string> {
	await waitVisible(gate);
	const file = path.join(SHOTS_DIR, `${name}.png`);
	fs.mkdirSync(SHOTS_DIR, { recursive: true });
	await browser.saveScreenshot(file);
	return file;
}

// --- the row's width (the test app's own window, resized by AX) -------------------------------------

let pid = 0;
let compactWidth: number | null = null;
let originalFrame: Frame | null = null;

/** Resize the app's window until the row of `kind` is `target` px wide (±2); returns the row's width reached. */
async function setRowWidth(gate: string, kind: Kind, target: number): Promise<number> {
	const displays = displayFrames();
	for (let i = 0; i < 5; i++) {
		await waitUnlocked(gate);
		const c = await readControls(kind);
		if (!c.row) must(gate, `the ${kind} viewer has its button row (${ROW_SEL[kind]})`, false);
		const width = c.rowClientWidth;
		if (Math.abs(width - target) <= 2) return width;
		const f = axFrame(pid);
		if (!f) environment(gate, 'the test app has no AX window 0 to resize');
		const w = Math.round(f.w + (target - width));
		let x = f.x;
		const d = displayOf(f, displays);
		if (d) {
			if (w > d.w) environment(gate, `the display (${d.w} pt wide) cannot hold a window wide enough for a ${target} px row (${w} pt)`, { display: d, frame: f });
			if (x + w > d.x + d.w) x = Math.max(d.x, d.x + d.w - w);
		}
		try {
			ax(['setframe', String(pid), '0', String(x), String(f.y), String(w), String(f.h)]);
		} catch (e) {
			environment(gate, `axtool could not resize the test app's window: ${String(e)}`);
		}
		await pause(800);
	}
	return (await readControls(kind)).rowClientWidth;
}

async function makeWide(gate: string, kind: Kind): Promise<number> {
	if (compactWidth === null) return (await readControls(kind)).rowClientWidth;
	const got = await setRowWidth(gate, kind, compactWidth + WIDTH_MARGIN_PX);
	if (!(got > compactWidth)) environment(gate, `the ${kind} row could not be made wider than ${compactWidth} px (it is ${got} px)`);
	await pause(400);
	return got;
}
async function makeNarrow(gate: string, kind: Kind): Promise<number> {
	if (compactWidth === null) environment(gate, 'MEDIA_CONTROLS_COMPACT_WIDTH_PX could not be read, so the narrow row cannot be made');
	const got = await setRowWidth(gate, kind, compactWidth - WIDTH_MARGIN_PX);
	if (!(got > 0 && got < compactWidth)) environment(gate, `the ${kind} row could not be made narrower than ${compactWidth} px (it is ${got} px)`);
	await pause(400);
	return got;
}

// --- judgements shared by video and audio ----------------------------------------------------------

/** The three groups, their order, names, places, one line, icons and labels; the zoom in the right group, left of the speed button. */
function judgeLayout(gate: string, kind: Kind, c: ControlsFacts, leftNames: string[], when: string): void {
	judge(gate, `${when}: the row's children that take space are the three groups, left / centre / right in that order`, same(c.children, ['controls-left', 'controls-center', 'controls-right']), { children: c.children, rowClass: c.rowClass });
	judge(gate, `${when}: the left group's buttons are ${leftNames.join(', ')} in that order`, same(names(c.left), leftNames), { left: names(c.left) });
	judge(gate, `${when}: the centre group holds the position readout (${READOUT_SEL[kind]}) and no button`, c.center !== null && c.center.hasReadout && c.center.buttons.length === 0, { center: c.center ? { hasReadout: c.center.hasReadout, buttons: names(c.center) } : null });
	judge(gate, `${when}: the right group is ${RIGHT.join(', ')}`, same(names(c.right), RIGHT), { right: names(c.right) });
	if (c.left && c.center && c.right && c.content && c.row) {
		const mid = (c.content.left + c.content.right) / 2;
		const cMid = (c.center.rect.left + c.center.rect.right) / 2;
		const place = { row: c.row, content: c.content, left: c.left.rect, center: c.center.rect, right: c.right.rect };
		judge(gate, `${when}: the left group's left edge is on the row's left content edge (±${POS_TOL_PX} px)`, Math.abs(c.left.rect.left - c.content.left) <= POS_TOL_PX, { ...place, gap: r3(c.left.rect.left - c.content.left) });
		judge(gate, `${when}: the right group's right edge is on the row's right content edge (±${POS_TOL_PX} px)`, Math.abs(c.content.right - c.right.rect.right) <= POS_TOL_PX, { ...place, gap: r3(c.content.right - c.right.rect.right) });
		judge(gate, `${when}: the centre group's middle is on the row's middle (±${POS_TOL_PX} px)`, Math.abs(cMid - mid) <= POS_TOL_PX, { ...place, offset: r3(cMid - mid) });
		judge(gate, `${when}: the groups do not overlap (left ≤ centre ≤ right)`, c.left.rect.right <= c.center.rect.left + 1 && c.center.rect.right <= c.right.rect.left + 1, place);
		const buttons = [...c.left.buttons, ...c.right.buttons];
		const extents = [...buttons.map((b) => b.rect), c.center.rect];
		const top = Math.max(...extents.map((r) => r.top));
		const bottom = Math.min(...extents.map((r) => r.bottom));
		judge(gate, `${when}: one line — the vertical extents of every button and of the centre group overlap`, buttons.length > 0 && top < bottom, { maxTop: r3(top), minBottom: r3(bottom), middles: extents.map((r) => r3((r.top + r.bottom) / 2)) });
		judge(gate, `${when}: every button lies inside the row (nothing pushed out)`, buttons.every((b) => b.rect.left >= c.row!.left - 1 && b.rect.right <= c.row!.right + 1), { row: c.row, buttons: buttons.map((b) => [b.name, r3(b.rect.left), r3(b.rect.right)]) });
		judge(gate, `${when}: every button of the left and right groups has a sprite icon (<use href="#i-…"> whose <symbol> is in the page) and a .control-label`, buttons.every((b) => b.usesResolve && b.label !== null), { buttons: buttons.map((b) => ({ name: b.name, uses: b.uses, resolve: b.usesResolve, label: b.label?.text ?? null })) });
		fact(gate, `${when}: titles`, { titles: buttons.map((b) => [b.name, b.title]) });
	} else {
		judge(gate, `${when}: the row, its content box and all three groups are on screen`, false, { row: c.row, left: !!c.left, center: !!c.center, right: !!c.right });
	}
	// 要件105 契約2 (the approved rewrite 3): the zoom is no longer kept out of the row — it is in the row's right group,
	// left of the speed button.
	const rightNames = names(c.right) ?? [];
	const speedAt = rightNames.findIndex((n) => /Speed$/.test(n));
	judge(
		gate,
		`${when}: the waveform zoom buttons (${ZOOM_NAMES.join(', ')}) are in the row's right group, left of the speed button`,
		same(c.zoomInRow, ZOOM_NAMES) && speedAt >= ZOOM_NAMES.length && same(rightNames.slice(0, ZOOM_NAMES.length), ZOOM_NAMES),
		{ zoomInRow: c.zoomInRow, right: rightNames, speedAt },
	);
	if (c.band && c.zoom && c.right && c.speed) {
		const z = c.zoom.rect;
		const g = c.right.rect;
		const sp = c.speed;
		const sep = c.separator;
		judge(
			gate,
			`${when}: the waveform zoom (${ZOOM_NAMES.join(', ')}) is inside the right group, left of the speed button${sep ? ' and of the separator' : ''}`,
			same(c.zoom.buttons.map((x) => x.name), ZOOM_NAMES) &&
				z.left >= g.left - 1 &&
				z.right <= g.right + 1 &&
				z.top >= g.top - 1 &&
				z.bottom <= g.bottom + 1 &&
				z.right <= sp.left + 1 &&
				(sep === null || (z.right <= sep.left + 1 && sep.right <= sp.left + 1)),
			{ right: g, zoom: z, speed: sp, separator: sep, band: c.band, buttons: c.zoom.buttons.map((x) => x.name) },
		);
		const reset = c.zoom.buttons.find((x) => x.name === 'Reset Waveform Zoom');
		judge(gate, `${when}: Reset Waveform Zoom shows no "1×" (a sprite icon instead)`, reset !== undefined && !/1\s*[×x]/.test(reset.text) && reset.usesResolve, { reset: reset ? { text: reset.text, uses: reset.uses } : null });
	} else {
		judge(gate, `${when}: the waveform band, the right group's zoom group (.controls-right .waveform-zoom) and the speed button are on screen`, false, { band: c.band, zoom: c.zoom, speed: c.speed, right: c.right?.rect ?? null });
	}
}

/** AC-101-5 on the device: hidden labels when narrow, visible when wide; the same names. */
function labelHidden(l: LabelFacts | null): boolean {
	if (!l) return false;
	const clipped = /rect\(\s*0(px)?[\s,]+0(px)?[\s,]+0(px)?[\s,]+0(px)?\s*\)/.test(l.clip) || (l.clipPath !== '' && l.clipPath !== 'none');
	return l.display !== 'none' && l.rect.width <= 1.5 && l.rect.height <= 1.5 && clipped;
}
function labelShown(l: LabelFacts | null): boolean {
	if (!l) return false;
	return l.display !== 'none' && l.visibility === 'visible' && Number(l.opacity) > 0 && l.rect.width > 4 && l.rect.height > 4 && (l.clip === 'auto' || l.clip === '') && (l.clipPath === 'none' || l.clipPath === '');
}
function labelsOf(c: ControlsFacts): Array<{ name: string; label: LabelFacts | null }> {
	return [...(c.left?.buttons ?? []), ...(c.right?.buttons ?? [])].map((b) => ({ name: b.name, label: b.label }));
}

async function judgePlayStyle(gate: string, kind: Kind): Promise<void> {
	for (const theme of ['light', 'dark'] as const) {
		const s = await readPlayStyle(kind, theme);
		must(gate, `${theme}: the play button is in the left group`, s.found, { style: s });
		judge(gate, `${theme}: the play button is round (every corner radius ≥ 50 % or half its smaller side)`, roundCorners(s), { radii: s.radii, width: r3(s.width), height: r3(s.height) });
		const bg = colorKey(s.background);
		const accent = colorKey(s.accent);
		judge(gate, `${theme}: the play button's background is the resolved --color-accent (${s.accent})`, bg !== null && bg === accent, { background: s.background, accent: s.accent });
		fact(gate, `${theme}: the play button's icon colour and --color-on-accent`, { iconColor: s.iconColor, onAccent: s.onAccent });
	}
}

/** Narrow and wide readings of the row, screenshots light / dark × wide / narrow, one real click while narrow. */
async function gateWidths(gate: string, kind: Kind, stem: string): Promise<void> {
	const wideWidth = await makeWide(gate, kind);
	const wide = await readControls(kind);
	fact(gate, 'the wide row', { rowClientWidth: wideWidth, border: compactWidth, rowClass: wide.rowClass });
	const wideLabels = labelsOf(wide);
	judge(gate, `wide (${wideWidth} px > ${compactWidth} px): every button's label is visible (computed style)`, wideLabels.length > 0 && wideLabels.every((x) => labelShown(x.label)), { labels: wideLabels });
	judgeLayout(gate, kind, wide, kind === 'video' ? VIDEO_LEFT : AUDIO_LEFT, 'wide');
	const was = await getTheme();
	try {
		for (const theme of ['light', 'dark'] as const) {
			await setTheme(theme);
			await pause(800);
			fact(gate, `screenshot ${theme} wide`, { file: await shot(gate, `req101-${stem}-${theme}-wide`) });
		}
		await setTheme(was);
		const narrowWidth = await makeNarrow(gate, kind);
		const narrow = await readControls(kind);
		fact(gate, 'the narrow row', { rowClientWidth: narrowWidth, border: compactWidth, rowClass: narrow.rowClass });
		const narrowLabels = labelsOf(narrow);
		judge(gate, `narrow (${narrowWidth} px < ${compactWidth} px): every button's label is hidden by computed style (about 1 px, clipped)`, narrowLabels.length > 0 && narrowLabels.every((x) => labelHidden(x.label)), { labels: narrowLabels });
		judge(gate, 'narrow: no label is display: none (the name stays)', narrowLabels.length > 0 && narrowLabels.every((x) => x.label !== null && x.label.display !== 'none'), { displays: narrowLabels.map((x) => [x.name, x.label?.display ?? null]) });
		judge(gate, 'narrow: the button names are the same as when wide', same(narrowLabels.map((x) => x.name), wideLabels.map((x) => x.name)), { wide: wideLabels.map((x) => x.name), narrow: narrowLabels.map((x) => x.name) });
		judgeLayout(gate, kind, narrow, kind === 'video' ? VIDEO_LEFT : AUDIO_LEFT, 'narrow');
		// The icon-only buttons still work: Mute by a real click, then back.
		await realPress(gate, pid, kind, 'right', 'Mute');
		const muted = await waitFor(() => readControls(kind), (c) => c.media?.muted === true, 3_000);
		judge(gate, 'narrow: a real click on the icon-only Mute mutes', muted.ok && same(names(muted.value.right), RIGHT_MUTED), { media: muted.value.media, right: names(muted.value.right) });
		await realPress(gate, pid, kind, 'right', 'Muted');
		const unmuted = await waitFor(() => readControls(kind), (c) => c.media?.muted === false, 3_000);
		judge(gate, 'narrow: a second real click unmutes', unmuted.ok && same(names(unmuted.value.right), RIGHT), { media: unmuted.value.media });
		for (const theme of ['light', 'dark'] as const) {
			await setTheme(theme);
			await pause(800);
			fact(gate, `screenshot ${theme} narrow`, { file: await shot(gate, `req101-${stem}-${theme}-narrow`) });
		}
	} finally {
		await setTheme(was);
		await makeWide(gate, kind).catch(() => undefined);
	}
}

/** The waveform zoom by real clicks: the window indicator appears, halves, doubles back, goes away; no seek. */
async function gateZoomClicks(gate: string, kind: Kind): Promise<void> {
	await installSeekCounter(kind);
	const start = await readControls(kind);
	const t0 = start.media?.currentTime ?? Number.NaN;
	const seeks0 = await seekingCount();
	judge(gate, 'before: zoom 1 — no window indicator on the seek bar', start.indicator === null, { indicator: start.indicator });
	await realPress(gate, pid, kind, 'zoom', 'Zoom In Waveform');
	const in1 = await waitFor(() => readControls(kind), (c) => c.indicator !== null, 3_000);
	const w1 = in1.value.indicator?.width ?? 0;
	judge(gate, 'Zoom In Waveform (real click) zooms in: the window indicator appears', in1.ok && w1 > 0, { indicator: in1.value.indicator });
	await realPress(gate, pid, kind, 'zoom', 'Zoom In Waveform');
	const in2 = await waitFor(() => readControls(kind), (c) => c.indicator !== null && Math.abs(c.indicator.width - w1 / 2) <= 2, 3_000);
	judge(gate, 'a second Zoom In Waveform halves the window (×2 again)', in2.ok, { w1: r3(w1), w2: r3(in2.value.indicator?.width ?? 0) });
	await realPress(gate, pid, kind, 'zoom', 'Zoom Out Waveform');
	const out = await waitFor(() => readControls(kind), (c) => c.indicator !== null && Math.abs(c.indicator.width - w1) <= 2, 3_000);
	judge(gate, 'Zoom Out Waveform (real click) doubles the window back (÷2)', out.ok, { w1: r3(w1), w: r3(out.value.indicator?.width ?? 0) });
	await realPress(gate, pid, kind, 'zoom', 'Reset Waveform Zoom');
	const reset = await waitFor(() => readControls(kind), (c) => c.indicator === null, 3_000);
	judge(gate, 'Reset Waveform Zoom (real click) goes back to the whole (no indicator)', reset.ok, { indicator: reset.value.indicator });
	await pause(300);
	const end = await readControls(kind);
	const seeks = (await seekingCount()) - seeks0;
	judge(gate, 'none of the four zoom clicks seeked (no `seeking` event, the position unchanged)', seeks === 0 && end.media !== null && Math.abs(end.media.currentTime - t0) < 0.002, { seeks, before: t0, after: end.media?.currentTime ?? null });
}

async function gatePlayPause(gate: string, kind: Kind): Promise<void> {
	await realPress(gate, pid, kind, 'left', 'Play');
	const playing = await waitFor(() => readControls(kind), (c) => c.media !== null && !c.media.paused && (c.left?.buttons ?? []).some((b) => b.name === 'Pause'), 4_000);
	judge(gate, 'Play (real click) plays, and the button is named Pause', playing.ok, { media: playing.value.media, left: names(playing.value.left) });
	await pause(600);
	await realPress(gate, pid, kind, 'left', 'Pause');
	const paused = await waitFor(() => readControls(kind), (c) => c.media !== null && c.media.paused && (c.left?.buttons ?? []).some((b) => b.name === 'Play'), 4_000);
	judge(gate, 'Pause (real click) pauses, and the button is named Play again', paused.ok, { media: paused.value.media, left: names(paused.value.left) });
}

async function gateMute(gate: string, kind: Kind): Promise<void> {
	await realPress(gate, pid, kind, 'right', 'Mute');
	const on = await waitFor(() => readControls(kind), (c) => c.media?.muted === true, 3_000);
	const b = on.value.right?.buttons.find((x) => x.name === 'Mute' || x.name === 'Muted');
	judge(gate, 'Mute (real click) mutes: muted, aria-pressed="true", named Muted', on.ok && b?.ariaPressed === 'true' && b?.name === 'Muted', { media: on.value.media, button: b ? { name: b.name, ariaPressed: b.ariaPressed, title: b.title } : null });
	await realPress(gate, pid, kind, 'right', 'Muted');
	const off = await waitFor(() => readControls(kind), (c) => c.media?.muted === false, 3_000);
	const b2 = off.value.right?.buttons.find((x) => x.name === 'Mute' || x.name === 'Muted');
	judge(gate, 'Muted (real click) unmutes: aria-pressed="false", named Mute', off.ok && b2?.ariaPressed === 'false' && b2?.name === 'Mute', { media: off.value.media, button: b2 ? { name: b2.name, ariaPressed: b2.ariaPressed, title: b2.title } : null });
}

const frameNo = (c: ControlsFacts) => {
	const m = /#(\d+)/.exec(c.frameText ?? '');
	return m ? Number(m[1]) : null;
};

// --- the gates ---------------------------------------------------------------------------------

/** The visible viewer shows `name` (its media element's src ends with the file name); open it when it does not. */
async function ensureOpen(gate: string, name: string, kind: Kind): Promise<void> {
	const current = await browser.execute((rootSel) => {
		const viewer = Array.from(document.querySelectorAll(rootSel)).find((el) => el.getBoundingClientRect().width > 0);
		const m = viewer?.querySelector<HTMLMediaElement>('video, audio');
		return m ? decodeURIComponent(m.currentSrc || m.src || '') : null;
	}, ROOT_SEL[kind]);
	if (current === null || !current.endsWith(`/${name}`)) await openMedia(gate, name, kind);
	await installSeekCounter(kind);
}

async function gateV1(): Promise<void> {
	await openMedia('V1', 'clip.mp4', 'video');
	const indexed = await waitFor(() => readControls('video'), (c) => (c.left?.buttons.length ?? 0) === VIDEO_LEFT.length, 30_000, 500);
	judge('V1', 'the frame index arrives: the left group grows to five buttons', indexed.ok, { left: names(indexed.value.left) });
	await makeWide('V1', 'video');
	judgeLayout('V1', 'video', await readControls('video'), VIDEO_LEFT, 'clip.mp4 wide');
}

async function gateV2(): Promise<void> {
	await ensureOpen('V2', 'clip.mp4', 'video');
	await waitFor(() => readControls('video'), (c) => (c.left?.buttons.length ?? 0) === VIDEO_LEFT.length, 30_000, 500);
	const c0 = await readControls('video');
	if (c0.media && !c0.media.paused) await realPress('V2', pid, 'video', 'left', 'Pause');
	const n0 = frameNo(await readControls('video'));
	must('V2', 'the frame readout shows a frame number (#n)', n0 !== null, { frameText: c0.frameText });
	const steps: Array<[string, number]> = [
		['+10 fr', 10],
		['+1 fr', 11],
		[`${MINUS}1 fr`, 10],
		[`${MINUS}10 fr`, 0],
	];
	for (const [button, offset] of steps) {
		await realPress('V2', pid, 'video', 'left', button);
		const got = await waitFor(() => readControls('video'), (c) => frameNo(c) === n0! + offset, 5_000);
		judge('V2', `${button} (real click) moves the frame readout to #${n0! + offset}`, got.ok, { frameText: got.value.frameText, expected: n0! + offset, paused: got.value.media?.paused ?? null });
	}
	await gatePlayPause('V2', 'video');
	await gateMute('V2', 'video');
	await gateZoomClicks('V2', 'video');
}

async function gateVideoNoIndex(): Promise<void> {
	const name = 'clip.webm';
	await openMedia('V5', name, 'video');
	// Give a frame index time to arrive if one were built (it must not be: the left group stays Play only).
	await pause(5_000);
	await makeWide('V5', 'video');
	const c = await readControls('video');
	fact('V5', 'the frame readout of a video without a frame index', { frameText: c.frameText });
	judgeLayout('V5', 'video', c, ['Play'], 'clip.webm (no frame index) wide');
	await gatePlayPause('V5', 'video');
	await gateMute('V5', 'video');
}

async function gateAudioSeeks(gate: string, kind: Kind): Promise<void> {
	await seekTo(kind, 4);
	const start = await readControls(kind);
	must(gate, 'the setup put the paused position at 4 s', start.media !== null && start.media.paused && Math.abs(start.media.currentTime - 4) < SEEK_TOL_S, { media: start.media });
	const seq: Array<[string, number]> = [
		['+1 s', 5],
		['+5 s', 10],
		[`${MINUS}1 s`, 9],
		[`${MINUS}5 s`, 4],
		[`${MINUS}5 s`, 0],
	];
	for (const [button, want] of seq) {
		await realPress(gate, pid, kind, 'left', button);
		const got = await waitFor(() => readControls(kind), (c) => c.media !== null && Math.abs(c.media.currentTime - want) < SEEK_TOL_S, 4_000);
		judge(gate, `${button} (real click) moves the position to ${want} s${want === 0 ? ' (stops at the start)' : ''}`, got.ok, { currentTime: got.value.media?.currentTime ?? null, expected: want });
	}
	await seekTo(kind, 10);
	const before = await readControls(kind);
	const duration = before.media?.duration ?? Number.NaN;
	await realPress(gate, pid, kind, 'left', '+5 s');
	const end = await waitFor(() => readControls(kind), (c) => c.media !== null && Math.abs(c.media.currentTime - duration) < SEEK_TOL_S * 2, 4_000);
	judge(gate, `+5 s from 10 s stops at the end (${r3(duration)} s)`, end.ok && Number.isFinite(duration), { currentTime: end.value.media?.currentTime ?? null, duration });
	await seekTo(kind, 0);
}

async function gateA1(): Promise<void> {
	await openMedia('A1', 'take.wav', 'audio');
	await makeWide('A1', 'audio');
	judgeLayout('A1', 'audio', await readControls('audio'), AUDIO_LEFT, 'take.wav wide');
}

async function gateA2(): Promise<void> {
	await ensureOpen('A2', 'take.wav', 'audio');
	await gateAudioSeeks('A2', 'audio');
	await gatePlayPause('A2', 'audio');
	await gateMute('A2', 'audio');
	await gateZoomClicks('A2', 'audio');
}

async function gateAudioM4a(): Promise<void> {
	await openMedia('A5', 'take.m4a', 'audio');
	await makeWide('A5', 'audio');
	judgeLayout('A5', 'audio', await readControls('audio'), AUDIO_LEFT, 'take.m4a wide');
	await gateAudioSeeks('A5', 'audio');
}

// --- the run -----------------------------------------------------------------------------------

const EXPECTED_GATES = ['V1', 'V2', 'V3', 'V4', 'V5', 'A1', 'A2', 'A3', 'A4', 'A5'];

describe('Requirement 101 gate: the video and audio controls in three groups (案C), real clicks, light / dark, narrow / wide', function () {
	this.timeout(1_800_000);
	let savedLayout: Record<string, string | null> = {};
	let rightClosed = false;

	before(async function () {
		if (!DEVICE) this.skip();
		await waitForAppMounted();
		await installGateRecorder();
		await waitForExplorerRow(uriOf('clip.mp4'), { timeout: 30_000 });
		pid = appPid();
		originalFrame = axFrame(pid);
		const cw = readCompactWidth();
		compactWidth = cw.value;
		judge('setup', 'MEDIA_CONTROLS_COMPACT_WIDTH_PX is a number in src/lib/media-controls.ts', compactWidth !== null, { value: compactWidth, why: cw.why, file: MEDIA_CONTROLS_SRC });
		// Room for the main area: the Right Sidebar (TMUX, shown by default since 要件95) is closed for the run and put back.
		savedLayout = await snapshotStorage([SIDE_LAYOUT_STORAGE_KEY]);
		rightClosed = await setSidebarShown('right', false).catch(() => false);
		await installMouseHook();
		await calibrate(pid);
		fact('setup', 'the app is up with the fixtures', { root, pid, files: fs.readdirSync(root), frame: originalFrame, realInputBlocked, route: screen?.route ?? null, ignoreOverlayOwners: process.env.VELLIS_GATE_IGNORE_OVERLAY_OWNERS ?? null });
	});
	afterEach(async function () {
		if (!DEVICE) return;
		if (this.currentTest?.state === 'failed') {
			report(REPORT, { gate: 'failed', test: this.currentTest.title, error: String(this.currentTest.err ?? '') });
		}
	});
	after(async function () {
		if (!DEVICE) return;
		if (originalFrame && pid) {
			try {
				ax(['setframe', String(pid), '0', String(originalFrame.x), String(originalFrame.y), String(originalFrame.w), String(originalFrame.h)]);
			} catch {
				// the window is gone: nothing to put back
			}
		}
		if (rightClosed) await setSidebarShown('right', true).catch(() => undefined);
		await restoreStorage(savedLayout).catch(() => undefined);
		report(REPORT, { gate: 'teardown', fails, environments });
		await restoreGateRecorder().catch(() => undefined);
	});

	it('gate V1: clip.mp4 — the three groups, the left group −10 fr … +10 fr, their places in the row, icons and labels, the waveform zoom in the right group left of the speed button', async () => {
		await gateV1();
	});
	it('gate V2: clip.mp4 — real clicks: frame steps move the readout, Play / Pause, Mute, the waveform zoom changes without a seek', async () => {
		await gateV2();
	});
	it('gate V3: clip.mp4 — the play button is round with the resolved --color-accent, light and dark', async () => {
		await ensureOpen('V3', 'clip.mp4', 'video');
		await judgePlayStyle('V3', 'video');
	});
	it('gate V4: clip.mp4 — narrow: labels hidden (not display: none), the same names, one line; wide: labels shown; screenshots light / dark × wide / narrow', async () => {
		await ensureOpen('V4', 'clip.mp4', 'video');
		await gateWidths('V4', 'video', 'video-mp4');
	});
	it('gate V5: clip.webm (no frame index) — the left group is Play only, the same places, real clicks on Play / Pause and Mute', async () => {
		await gateVideoNoIndex();
	});
	it('gate A1: take.wav — the three groups with −5 s … +5 s on the left and the zoom, the speed button and Mute on the right, in their places', async () => {
		await gateA1();
	});
	it('gate A2: take.wav — real clicks: −5 / −1 / +1 / +5 s move the position and stop at the ends, Play / Pause, Mute, the zoom changes without a seek', async () => {
		await gateA2();
	});
	it('gate A3: take.wav — the play button is round with the resolved --color-accent, light and dark', async () => {
		await ensureOpen('A3', 'take.wav', 'audio');
		await judgePlayStyle('A3', 'audio');
	});
	it('gate A4: take.wav — narrow / wide labels and screenshots light / dark × wide / narrow', async () => {
		await ensureOpen('A4', 'take.wav', 'audio');
		await gateWidths('A4', 'audio', 'audio-wav');
	});
	it('gate A5: take.m4a — three groups and the four seek buttons by real clicks', async () => {
		await gateAudioM4a();
	});
	it('verdict: every judgement passed, no gate was stopped by the environment, every gate was judged', () => {
		const missing = EXPECTED_GATES.filter((g) => !judged.has(g));
		fact('verdict', fails.length === 0 && environments.length === 0 && missing.length === 0 ? 'all judgements passed' : 'not green', { fails, environments, missing });
		if (fails.length > 0 || environments.length > 0 || missing.length > 0) {
			throw new Error(
				`req101 gate: ${fails.length} judgement(s) failed, ${environments.length} environment stop(s), never judged: ${missing.join(', ') || 'none'}\n${[...fails, ...environments].join('\n')}`,
			);
		}
	});
});
