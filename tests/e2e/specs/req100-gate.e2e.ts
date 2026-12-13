import { browser } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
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

/**
 * Requirement 100 (the playback speed of the video and audio viewers, x0.5 … x2 in 7 steps) — AC-100-7, the device
 * gate, and the parts of AC-100-2 / 3 / 4 / 5 that jsdom cannot measure (docs/requirements/req-100.md; the DOM names
 * are those of the loop's design note: `button.speed-button` in `.controls-right` right before Mute, holding
 * `.speed-value` ("1×"), the chev-d icon and `.control-label` "Speed", title "Playback Speed (Shift + . / Shift + ,)";
 * class `speed-changed` when the speed is not 1; the menu is `[role="menu"].speed-menu` with seven
 * `[role="menuitemradio"]` "0.5×" … "2×"; the table is `PLAYBACK_SPEEDS` of src/lib/playback-speed.ts).
 * Since requirement 105 (docs/requirements/req-105.md 契約2, the approved rewrite 4 of 2026-12-11) the right group also
 * holds the three waveform zoom buttons, left of the speed button: Zoom In Waveform, Zoom Out Waveform, Reset Waveform
 * Zoom, the speed button, Mute. The speed button is still the one right before Mute.
 *
 * A webdriver build on a real, unlocked screen. The spec sends REAL clicks and REAL keys itself
 * (scripts/gate-device/realinput.swift, pinned to the pid of the build under test; the click offset is calibrated with
 * one click on the status bar, as req101-gate.e2e.ts does). The page's own mousedown / keydown record tells whether an
 * input arrived where it was meant to; when it did not, the row is `environment`, never a verdict. Only the test app's
 * OWN window is raised (axtool raise) — no other application is brought to the front, moved or closed.
 *
 * Fixtures (req100-fixtures.sh, ffmpeg lavfi, 12 s, stereo, both channels the same): a tone that steps every 2 s
 * through 250 Hz → 1 kHz → 4 kHz and again (0–2 s 250 Hz, 2–4 s 1 kHz, 4–6 s 4 kHz, 6–8 s 250 Hz, …) at req91's level, so
 * the spectrum's tallest column tells which 2 s segment is playing. clip.mp4 (H.264 + AAC, 25 fps, a moving test
 * pattern) and take.wav (16-bit PCM 48 kHz).
 *
 * What the gate judges (one JSON line per judgement in `$VELLIS_GATE_SHOTS/req100-report.jsonl`; a line without
 * `pass` is a fact; `gate: "environment"` = the environment stopped that gate, not the product):
 *  - V1 / A1 (clip.mp4 / take.wav): the right group's buttons are the three waveform zoom buttons (要件105), the
 *       speed button, then Mute; the speed button shows "1×", its name holds "Speed", the title is
 *       "Playback Speed (Shift + . / Shift + ,)", no `speed-changed`, and
 *       its computed `color` is the Mute button's (the usual colour), not the resolved `--color-accent`, in light and
 *       in dark (`<html data-theme>`, as req101's gate); the media element's `preservesPitch` is true. A real click on
 *       it opens the menu: seven items "0.5×" … "2×", only "1×" aria-checked="true", the focus on "1×". A real click on
 *       "2×" sets `playbackRate` and `defaultPlaybackRate` to 2, closes the menu, shows "2×", adds `speed-changed`,
 *       and the button's computed `color` is the resolved `--color-accent` in light and dark (AC-100-2 / 3 / 5 / 7)
 *  - V2 / A2 (x2): from 1 s, a real click on Play; once the position moves, the page samples (performance.now(),
 *       currentTime) every 100 ms for 2 s; then a real click on Pause. The speed is (position advanced) / (real time
 *       elapsed) — **1.7 … 2.3 for x2** (about 4 s in 2 s). While it plays, the waveform's playhead (`.waveform-head`
 *       in `.waveform-axis`, zoom 1, as req41's gate reads it) stays within 0.25 s of currentTime, and the spectrum's
 *       tallest column (top lane, columns ≥ 95 % tall skipped as grid lines, as req91's gate reads it) is within half
 *       an octave of the tone of the segment at currentTime (samples within 0.3 s of a segment boundary are not used);
 *       the samples must cross at least two segments (AC-100-4 contract 4 / AC-100-7)
 *  - V3 / A3 (x0.5): a real click on the speed button and on "0.5×"; from 1.5 s the same 2 s run: **0.4 … 0.6**
 *       (about 1 s in 2 s), the playhead and the spectrum follow as in V2 (AC-100-7)
 *  - V4 / A4 (real keys): the player focused, a REAL Shift + . (keycode 47 + shift) → 0.75 ("0.75×", the page saw
 *       key ">"), again → 1 ("1×", no `speed-changed`, the usual colour again), a REAL Shift + , (keycode 43 + shift)
 *       → 0.75 (key "<") (AC-100-4 / 7)
 *  - records, not judgements (要件100 周回2): in V1 / A1, whether `HTMLMediaElement.prototype` has `preservesPitch` and
 *    `webkitPreservesPitch` (with the element's values of both), and a screenshot of the open speed menu,
 *    `$VELLIS_GATE_SHOTS/req100-video-mp4-menu-open.png` / `req100-audio-wav-menu-open.png` (in the app's theme as it
 *    is; a page that stays hidden for 30 s or a failed capture is written down as a fact, never a verdict)
 *  - the last `it` fails when any judgement failed, any gate was stopped by the environment or never judged, so the
 *    wdio exit status is the verdict — an environment stop is never green.
 *
 * Why the tolerances (2026-12-10, test-writer of 要件100 周回1 — AC-100-7 「許す幅は周回0 で決める」 was left to the loop):
 *  - The speed is measured as a ratio over a window that starts at the first sample where the position has already
 *    moved, so the start-up delay of playback (decoder warm-up, audio output start, often 100–300 ms) is not in it.
 *  - What is left: WebKit updates `currentTime` in steps of its run loop / audio render quantum (tens of ms) at each
 *    end of the window, and the timer that ends the window may fire late by a few tens of ms; over a 2 s window that
 *    is at most ±0.1 s of position at x2 (±5 %), and a short hiccup of the audio output (another app, the display
 *    waking) adds more. ±15 % (1.7 … 2.3 at x2, 0.4 … 0.6 at x0.5) holds those and still tells every neighbouring
 *    step apart (1.75× = 1.75 is inside 1.7 … 2.3 — the menu's "2×" is checked separately by `playbackRate`, the
 *    ratio only shows the element really plays at about that speed, x1 = 1.0 and x1.5 = 1.5 are outside).
 *  - Playhead ±0.25 s: the video's playhead follows the presented frame (requestVideoFrameCallback's mediaTime) and
 *    the audio's a requestAnimationFrame read, one or two frames behind currentTime (≤ 0.07 s of media at x2). A
 *    playhead that kept the 1× pace would be 0.5 s off after 1 s of x2 play.
 *  - Spectrum: the FFT frame is 4096 samples at 32 kHz (0.128 s, src/lib/audio-spectrum.ts) around the position;
 *    samples within 0.3 s of a 2 s boundary are skipped so the frame never straddles two tones. The tones are two
 *    octaves apart, so "within half an octave" never confuses neighbours.
 *
 * Waits, not skips (2026-12 rules of this repository): while the screen is locked (CGSSessionScreenIsLocked) no real
 * input is sent; the gate waits up to VELLIS_GATE_LOCK_WAIT seconds (default 600) and then stops as `environment`. A
 * click that realinput refuses because another window is on top of the point is retried every 5 s for
 * VELLIS_GATE_COVER_WAIT seconds (default 120). VELLIS_GATE_IGNORE_OVERLAY_OWNERS (req100-gate.sh sets "ChatGPT" unless
 * told otherwise) makes realinput look past a click-through overlay above the normal window level.
 *
 * Build and run (from the repository root):
 *   pnpm tauri build --debug --no-bundle -f webdriver,dev-features
 *   cp src-tauri/target/debug/vellis <out>/vellis-gate100
 *   xcrun swiftc -O scripts/gate-device/axtool.swift    -o <out>/axtool
 *   xcrun swiftc -O scripts/gate-device/realinput.swift -o <out>/realinput     # Accessibility for this terminal
 *   export VELLIS_GATE_BIN=<out>/vellis-gate100 VELLIS_GATE_AXTOOL=<out>/axtool VELLIS_GATE_OUT=<out> VELLIS_GATE_REALINPUT=<out>/realinput
 *   scripts/gate-device/req100-gate.sh
 * Runs only under that script (VELLIS_GATE_DEVICE=1); self-skipping otherwise. Written before the implementation
 * (2026-12-10): the red / green verdict belongs to the test runner.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const root = process.env.VELLIS_E2E_INITIAL_ROOT ?? '';
const axtool = process.env.VELLIS_GATE_AXTOOL ?? '';
const realinput = process.env.VELLIS_GATE_REALINPUT ?? '';
const bin = process.env.VELLIS_GATE_BIN ?? '';
const REPORT = 'req100-report.jsonl';

const fileOf = (rel: string) => path.join(root, rel);
const uriOf = (rel: string) => `file://${fileOf(rel).split(path.sep).join('/')}`;
const pause = (ms: number) => browser.pause(ms);
const r3 = (n: number) => Math.round(n * 1000) / 1000;

const SPEED_TEXTS = ['0.5×', '0.75×', '1×', '1.25×', '1.5×', '1.75×', '2×'];
const SPEED_TITLE = 'Playback Speed (Shift + . / Shift + ,)';
/** The right group's buttons in order (要件105 契約2: the waveform zoom sits left of the speed button); `speed` = the speed button. */
const RIGHT_GROUP = ['Zoom In Waveform', 'Zoom Out Waveform', 'Reset Waveform Zoom', 'speed', 'Mute'];
/** The fixture's tone per 2 s segment (req100-fixtures.sh): 0–2 s, 2–4 s, 4–6 s, then again. */
const SEGMENT_S = 2;
const SEGMENT_HZ = [250, 1000, 4000];
const BOUNDARY_SKIP_S = 0.3;
const RUN_MS = 2_000;
const SAMPLE_EVERY_MS = 100;
const RATIO_RANGE: Record<'x2' | 'x0.5', [number, number]> = { x2: [1.7, 2.3], 'x0.5': [0.4, 0.6] };
const HEAD_TOL_S = 0.25;
const PEAK_TOL_OCTAVES = 0.5;
/** Spectrum axis (src/lib/audio-spectrum.ts SPECTRUM_MIN_HZ / SPECTRUM_MAX_HZ). */
const MIN_HZ = 20;
const MAX_HZ = 16000;
/** macOS virtual keycodes (US / JIS: the same physical keys): `.` = 47, `,` = 43. */
const KEY_PERIOD = 47;
const KEY_COMMA = 43;
const SEEK_TOL_S = 0.15;
const LOCK_WAIT_MS = Number(process.env.VELLIS_GATE_LOCK_WAIT ?? '600') * 1000;
const COVER_WAIT_MS = Number(process.env.VELLIS_GATE_COVER_WAIT ?? '120') * 1000;

type Kind = 'video' | 'audio';
const ROOT_SEL: Record<Kind, string> = { video: 'article.video-viewer', audio: 'article.audio-viewer' };
const BAND_SEL: Record<Kind, string> = { video: '.video-waveform', audio: '.audio-waveform' };
const SEEK_SEL: Record<Kind, string> = { video: 'input.video-seek', audio: 'input.audio-seek' };
const SPECTRUM_CANVAS = '[data-testid="audio-spectrum"] canvas.spectrum-canvas';

// --- judgement (as req101) ----------------------------------------------------------------------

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
function environment(gate: string, reason: string, extra: Record<string, unknown> = {}): never {
	environments.push(`${gate}: ${reason}`);
	report(REPORT, { gate: 'environment', for: gate, reason, ...extra });
	throw new Error(`environment (${gate}): ${reason}`);
}
function must(gate: string, item: string, pass: boolean, extra: Record<string, unknown> = {}): void {
	if (!judge(gate, item, pass, extra)) throw new Error(`${gate}: ${item}`);
}

// --- the tools (pid-pinned child processes, as req101) -------------------------------------------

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

async function waitUnlocked(gate: string): Promise<void> {
	if (!screenLocked()) return;
	fact(gate, 'the screen is locked (CGSSessionScreenIsLocked); waiting before any real input', { wait_s: LOCK_WAIT_MS / 1000 });
	const deadline = Date.now() + LOCK_WAIT_MS;
	while (Date.now() < deadline) {
		await pause(5_000);
		if (!screenLocked()) {
			fact(gate, 'the screen was unlocked; going on');
			await pause(1_500);
			return;
		}
	}
	environment(gate, `the screen stayed locked for ${LOCK_WAIT_MS / 1000} s (CGSSessionScreenIsLocked): real input does not work while locked — unlock it and run the gate again`);
}

interface FrontInfo {
	ok: boolean;
	frontmost: boolean;
	focused_window: { title: string } | null;
}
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

// --- real input: the screen (as req101) ------------------------------------------------------------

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
	/** What the event's target is in: `speed`, `item:<text>`, `button:<name>`, or `other:<tag.class>`. */
	tag: string;
}
interface KeyRec {
	key: string;
	shiftKey: boolean;
	metaKey: boolean;
	ctrlKey: boolean;
	altKey: boolean;
	target: string;
	t: number;
}
async function installHooks(): Promise<void> {
	await browser.execute(() => {
		const w = window as unknown as { __gate100mouse?: MouseRec[]; __gate100keys?: KeyRec[] };
		if (w.__gate100mouse) return;
		const mice: MouseRec[] = [];
		const keys: KeyRec[] = [];
		w.__gate100mouse = mice;
		w.__gate100keys = keys;
		const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
		const describe = (t: EventTarget | null) =>
			t instanceof Element ? `${t.tagName.toLowerCase()}.${(t.getAttribute('class') ?? '').trim().split(/\s+/).join('.')}` : String(t);
		const tagOf = (t: EventTarget | null) => {
			if (!(t instanceof Element)) return `other:${String(t)}`;
			const item = t.closest('[role="menuitemradio"]');
			if (item) return `item:${norm(item.textContent)}`;
			if (t.closest('button.speed-button')) return 'speed';
			const b = t.closest('button');
			if (b) return `button:${norm(b.getAttribute('aria-label') ?? b.textContent)}`;
			return `other:${describe(t)}`;
		};
		for (const type of ['mousedown', 'mouseup'] as const) {
			window.addEventListener(type, (e) => mice.push({ type, clientX: e.clientX, clientY: e.clientY, tag: tagOf(e.target) }), true);
		}
		window.addEventListener(
			'keydown',
			(e) => keys.push({ key: e.key, shiftKey: e.shiftKey, metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey, target: describe(e.target), t: performance.now() }),
			true,
		);
	});
}
async function mouseRecs(): Promise<MouseRec[]> {
	return browser.execute(() => JSON.parse(JSON.stringify((window as unknown as { __gate100mouse?: MouseRec[] }).__gate100mouse ?? [])) as MouseRec[]);
}
async function keyRecs(): Promise<KeyRec[]> {
	return browser.execute(() => JSON.parse(JSON.stringify((window as unknown as { __gate100keys?: KeyRec[] }).__gate100keys ?? [])) as KeyRec[]);
}

/** One real left click on the status bar measures the WKWebView's offset in the window (as req101). Never throws. */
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

/** What a real click is meant for: the speed button, a menu item, or a button of the left group (Play / Pause). */
type Target = { what: 'speed' } | { what: 'item'; text: string } | { what: 'left'; name: string };
const tagOfTarget = (t: Target) => (t.what === 'speed' ? 'speed' : t.what === 'item' ? `item:${t.text}` : `button:${t.name}`);

async function targetPoint(kind: Kind, t: Target): Promise<{ x: number; y: number } | null> {
	return browser.execute(
		(rootSel, target) => {
			const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
			const visible = (el: Element) => {
				const r = el.getBoundingClientRect();
				return r.width > 0 && r.height > 0;
			};
			const viewer = Array.from(document.querySelectorAll(rootSel)).find(visible);
			if (!viewer) return null;
			let el: Element | null | undefined = null;
			if (target.what === 'speed') {
				el = viewer.querySelector('.controls-right button.speed-button');
			} else if (target.what === 'item') {
				const menus = [...Array.from(viewer.querySelectorAll('[role="menu"]')), ...Array.from(document.querySelectorAll('[role="menu"]'))].filter(visible);
				el = menus.flatMap((m) => Array.from(m.querySelectorAll('[role="menuitemradio"]'))).find((b) => norm(b.textContent) === target.text);
			} else {
				const left = viewer.querySelector('.controls-left');
				el = left ? Array.from(left.querySelectorAll('button')).find((b) => norm(b.getAttribute('aria-label') ?? b.textContent) === target.name) : null;
			}
			if (!el) return null;
			const r = el.getBoundingClientRect();
			if (r.width <= 0 || r.height <= 0) return null;
			return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
		},
		ROOT_SEL[kind],
		t,
	);
}

/** A real left click on `t`. The page's mousedown must land on it; otherwise the environment, not the product. */
async function realClick(gate: string, pid: number, kind: Kind, t: Target): Promise<void> {
	if (realInputBlocked) environment(gate, `no real input in this run: ${realInputBlocked}`);
	const want = tagOfTarget(t);
	const deadline = Date.now() + COVER_WAIT_MS;
	for (;;) {
		await waitUnlocked(gate);
		await waitUserIdle(gate);
		await ensureFront(gate, pid);
		refreshFrame(pid);
		const p = await targetPoint(kind, t);
		must(gate, `${want} is on screen in the ${kind} viewer`, p !== null, { kind, target: t });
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
				fact(gate, `the click on ${want} was refused (another window on top, or the app lost the front); waiting and trying again`, { detail: msg });
				await pause(5_000);
				continue;
			}
			environment(gate, `realinput refused the click on ${want}: ${msg}`, { client: p, screen: s });
		}
		lastOwnInput = Date.now();
		await pause(350);
		const down = (await mouseRecs()).slice(before).find((m) => m.type === 'mousedown');
		fact(gate, `real click sent on ${want}`, { kind, client: p, screen: s, route, down, facts });
		if (!down) environment(gate, `the page saw no mousedown from the real click on ${want}`, { client: p, screen: s, facts });
		if (down.tag !== want) environment(gate, `the real click meant for ${want} landed on ${down.tag}`, { client: p, screen: s, down });
		return;
	}
}

/**
 * A REAL key (keycode + Shift) to the test app, after focusing the visible viewer's player (the element with
 * role="application", focused by script = setup). The page's keydown record must show `expectKey`; otherwise the
 * environment (an input source that turns the key into something else), not the product. The pid route is tried
 * first, then the HID route (the app frontmost).
 */
async function realShiftKey(gate: string, pid: number, kind: Kind, keycode: number, expectKey: string): Promise<void> {
	if (realInputBlocked) environment(gate, `no real input in this run: ${realInputBlocked}`);
	const attempts: Array<{ route: string; facts: unknown; seen: KeyRec[] }> = [];
	for (const route of ['pid', 'hid'] as const) {
		await waitUnlocked(gate);
		await waitUserIdle(gate);
		await ensureFront(gate, pid);
		const focused = await browser.execute((rootSel) => {
			const viewer = Array.from(document.querySelectorAll(rootSel)).find((el) => el.getBoundingClientRect().width > 0);
			const player = viewer?.querySelector<HTMLElement>('[role="application"]');
			if (!player) return false;
			player.focus();
			return document.activeElement === player;
		}, ROOT_SEL[kind]);
		must(gate, `the ${kind} player (role="application") takes the focus`, focused);
		const before = (await keyRecs()).length;
		let facts: unknown;
		try {
			facts = ri(['key', String(pid), String(keycode), 'shift', route])[0];
		} catch (e) {
			attempts.push({ route, facts: String(e), seen: [] });
			continue;
		}
		lastOwnInput = Date.now();
		await pause(300);
		const seen = (await keyRecs()).slice(before);
		attempts.push({ route, facts, seen });
		const hit = seen.find((k) => k.key === expectKey && !k.metaKey && !k.ctrlKey && !k.altKey);
		if (hit) {
			fact(gate, `real key sent: keycode ${keycode} + shift → "${expectKey}"`, { route, key: hit });
			return;
		}
		if (seen.length > 0) break;
	}
	environment(gate, `the real Shift + keycode ${keycode} did not reach the page as "${expectKey}" (the input source may turn it into another character)`, { attempts });
}

// --- the page ----------------------------------------------------------------------------------

interface SpeedFacts {
	viewer: boolean;
	media: { playbackRate: number; defaultPlaybackRate: number; preservesPitch: unknown; webkitPreservesPitch: unknown; paused: boolean; currentTime: number; duration: number; seeking: boolean } | null;
	/** The right group's buttons (menu items excluded), in order: `speed` or the button's name (its aria-label, else its text). */
	right: string[];
	speed: { text: string; name: string; title: string | null; haspopup: string | null; expanded: string | null; changed: boolean } | null;
	menu: { items: Array<{ text: string; checked: string | null }>; focused: string | null } | null;
}
async function readSpeed(kind: Kind): Promise<SpeedFacts> {
	return browser.execute((rootSel) => {
		const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
		const visible = (el: Element) => {
			const r = el.getBoundingClientRect();
			return r.width > 0 && r.height > 0;
		};
		const viewer = Array.from(document.querySelectorAll(rootSel)).find(visible);
		if (!viewer) return { viewer: false, media: null, right: [], speed: null, menu: null };
		const m = viewer.querySelector<HTMLMediaElement>('video, audio');
		const right = viewer.querySelector('.controls-right');
		const rightButtons = right ? Array.from(right.querySelectorAll('button')).filter((b) => !b.closest('[role="menu"]')) : [];
		const sb = viewer.querySelector<HTMLButtonElement>('.controls-right button.speed-button');
		const menus = [...Array.from(viewer.querySelectorAll('[role="menu"]')), ...Array.from(document.querySelectorAll('[role="menu"]'))].filter(visible);
		const menu = menus[0] ?? null;
		const active = document.activeElement;
		return {
			viewer: true,
			media: m
				? {
						playbackRate: m.playbackRate,
						defaultPlaybackRate: m.defaultPlaybackRate,
						preservesPitch: (m as HTMLMediaElement & { preservesPitch?: unknown }).preservesPitch,
						// a record only (要件100 周回2): WebKit's prefixed name, set too when the element has it
						webkitPreservesPitch: (m as HTMLMediaElement & { webkitPreservesPitch?: unknown }).webkitPreservesPitch,
						paused: m.paused,
						currentTime: m.currentTime,
						duration: m.duration,
						seeking: m.seeking,
					}
				: null,
			right: rightButtons.map((b) => (b.classList.contains('speed-button') ? 'speed' : norm(b.getAttribute('aria-label') ?? b.textContent))),
			speed: sb
				? {
						text: norm(sb.querySelector('.speed-value')?.textContent),
						name: norm(sb.getAttribute('aria-label') ?? sb.textContent),
						title: sb.getAttribute('title'),
						haspopup: sb.getAttribute('aria-haspopup'),
						expanded: sb.getAttribute('aria-expanded'),
						changed: sb.classList.contains('speed-changed'),
					}
				: null,
			menu: menu
				? {
						items: Array.from(menu.querySelectorAll('[role="menuitemradio"]')).map((b) => ({ text: norm(b.textContent), checked: b.getAttribute('aria-checked') })),
						focused: active && menu.contains(active) ? norm(active.textContent) : null,
					}
				: null,
		};
	}, ROOT_SEL[kind]) as Promise<SpeedFacts>;
}

interface ColorFacts {
	theme: string;
	speed: string | null;
	mute: string | null;
	accent: string;
}
/** The speed and Mute buttons' computed `color` and the resolved `--color-accent`, with `<html data-theme>` = theme. */
async function readColors(kind: Kind, theme: 'light' | 'dark'): Promise<ColorFacts> {
	return browser.execute(
		(rootSel, t) => {
			const html = document.documentElement;
			const before = html.getAttribute('data-theme');
			html.setAttribute('data-theme', t);
			try {
				const viewer = Array.from(document.querySelectorAll(rootSel)).find((el) => el.getBoundingClientRect().width > 0);
				const sb = viewer?.querySelector('.controls-right button.speed-button') ?? null;
				const right = viewer?.querySelector('.controls-right');
				const mute = right
					? Array.from(right.querySelectorAll('button')).find((b) => /^Mute$/.test((b.textContent ?? '').replace(/\s+/g, ' ').trim())) ?? null
					: null;
				const probe = document.createElement('span');
				probe.textContent = 'probe';
				(viewer ?? document.body).appendChild(probe);
				probe.style.setProperty('color', 'var(--color-accent)');
				const accent = getComputedStyle(probe).color;
				probe.remove();
				return { theme: t, speed: sb ? getComputedStyle(sb).color : null, mute: mute ? getComputedStyle(mute).color : null, accent };
			} finally {
				if (before === null) html.removeAttribute('data-theme');
				else html.setAttribute('data-theme', before);
			}
		},
		ROOT_SEL[kind],
		theme,
	);
}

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

/** Put the paused position at `seconds` through the seek bar (setup only). */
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
	await waitFor(() => readSpeed(kind), (c) => c.media !== null && !c.media.seeking && Math.abs(c.media.currentTime - seconds) < SEEK_TOL_S, 8_000);
	await pause(300);
}

async function openMedia(gate: string, name: string, kind: Kind): Promise<void> {
	await clickExplorerRow(uriOf(name));
	const opened = await waitFor(() => readSpeed(kind), (c) => c.media !== null && Number.isFinite(c.media.duration) && c.media.duration > 0, 20_000);
	must(gate, `${name} opens in the ${kind} viewer (a <${kind}> with a duration)`, opened.ok, { media: opened.value.media });
	// The waveform and the spectrum analyses (the playhead and the spectrum are drawn after them).
	await browser
		.waitUntil(
			async () =>
				browser.execute((rootSel) => {
					const viewer = Array.from(document.querySelectorAll(rootSel)).find((el) => el.getBoundingClientRect().width > 0);
					return viewer !== undefined && viewer.querySelector('.waveform-note') === null && viewer.querySelector('.spectrum-note') === null;
				}, ROOT_SEL[kind]),
			{ timeout: 30_000 },
		)
		.catch(() => undefined);
	await pause(400);
}

interface Sample {
	t: number;
	pos: number;
	paused: boolean;
	/** The playhead's time (its x in the waveform axis / the axis width × the seek bar's max), or null when not shown. */
	headTime: number | null;
	/** The frequency (Hz) of the spectrum's tallest column in the top lane, or null when nothing is drawn. */
	peakHz: number | null;
}
interface Run {
	started: boolean;
	why: string;
	zoomed: boolean;
	samples: Sample[];
}
/**
 * In the page: wait (≤ 4 s) until the media plays and its position has moved, then sample every SAMPLE_EVERY_MS for
 * RUN_MS — time, position, the playhead's time, the spectrum's peak — all read in the same task.
 */
async function sampleRun(kind: Kind): Promise<Run> {
	return browser.executeAsync<Run, [string, string, string, string, number, number, number, number]>(
		(rootSel, bandSel, seekSel, canvasSel, runMs, everyMs, minHz, maxHz, done) => {
			const viewer = Array.from(document.querySelectorAll(rootSel)).find((el) => el.getBoundingClientRect().width > 0);
			const media = viewer?.querySelector<HTMLMediaElement>('video, audio') ?? null;
			if (!viewer || !media) {
				done({ started: false, why: 'no viewer or media element', zoomed: false, samples: [] });
				return;
			}
			const zoomed = viewer.querySelector('.seek-window-indicator') !== null;
			const headTime = (): number | null => {
				const band = viewer.querySelector(bandSel);
				const axis = band?.querySelector('.waveform-axis');
				const head = band?.querySelector('.waveform-head');
				const seek = viewer.querySelector<HTMLInputElement>(seekSel);
				if (!axis || !head || !seek) return null;
				const a = axis.getBoundingClientRect();
				const h = head.getBoundingClientRect();
				const max = Number(seek.max);
				if (!(a.width > 0) || !(max > 0)) return null;
				return ((h.left - a.left) / a.width) * max;
			};
			const peakHz = (): number | null => {
				const canvas = viewer.querySelector<HTMLCanvasElement>(canvasSel);
				if (!canvas || canvas.width === 0 || canvas.height === 0) return null;
				const ctx = canvas.getContext('2d');
				if (!ctx) return null;
				const half = Math.floor(canvas.height / 2);
				const img = ctx.getImageData(0, 0, canvas.width, half).data;
				let best = -1;
				let bestCount = 0;
				for (let x = 0; x < canvas.width; x++) {
					let c = 0;
					for (let y = 0; y < half; y++) if (img[(y * canvas.width + x) * 4 + 3]! > 0) c++;
					if (c >= half * 0.95) continue;
					if (c > bestCount) {
						bestCount = c;
						best = x;
					}
				}
				if (best < 0) return null;
				return minHz * Math.pow(maxHz / minHz, best / canvas.width);
			};
			const t0 = performance.now();
			const p0 = media.currentTime;
			const waitStart = () => {
				if (!media.paused && media.currentTime > p0 + 0.05) {
					const samples: Sample[] = [];
					const first = performance.now();
					const take = () => {
						samples.push({ t: performance.now(), pos: media.currentTime, paused: media.paused, headTime: headTime(), peakHz: peakHz() });
						if (performance.now() - first >= runMs) done({ started: true, why: '', zoomed, samples });
						else setTimeout(take, everyMs);
					};
					take();
					return;
				}
				if (performance.now() - t0 > 4_000) {
					done({ started: false, why: `the media did not start moving within 4 s (paused ${media.paused}, ${p0} → ${media.currentTime})`, zoomed, samples: [] });
					return;
				}
				setTimeout(waitStart, 20);
			};
			waitStart();
		},
		ROOT_SEL[kind],
		BAND_SEL[kind],
		SEEK_SEL[kind],
		SPECTRUM_CANVAS,
		RUN_MS,
		SAMPLE_EVERY_MS,
		MIN_HZ,
		MAX_HZ,
	);
}

const segmentOf = (pos: number) => Math.floor(pos / SEGMENT_S);
const toneAt = (pos: number) => SEGMENT_HZ[segmentOf(pos) % SEGMENT_HZ.length]!;
const nearBoundary = (pos: number) => {
	const inSeg = pos - segmentOf(pos) * SEGMENT_S;
	return inSeg < BOUNDARY_SKIP_S || inSeg > SEGMENT_S - BOUNDARY_SKIP_S;
};

/** Play from `from` with real clicks on Play / Pause and judge the measured speed, the playhead and the spectrum. */
async function gateRun(gate: string, pid: number, kind: Kind, label: 'x2' | 'x0.5', rate: number, from: number): Promise<void> {
	await seekTo(kind, from);
	const before = await readSpeed(kind);
	must(gate, `the setup put the paused position at ${from} s`, before.media !== null && before.media.paused && Math.abs(before.media.currentTime - from) < SEEK_TOL_S, { media: before.media });
	must(gate, `the media element's playbackRate is ${rate} before the run`, before.media?.playbackRate === rate, { media: before.media });
	await realClick(gate, pid, kind, { what: 'left', name: 'Play' });
	const run = await sampleRun(kind);
	await realClick(gate, pid, kind, { what: 'left', name: 'Pause' });
	await waitFor(() => readSpeed(kind), (c) => c.media !== null && c.media.paused, 4_000);
	must(gate, `Play (real click) starts the ${label} playback`, run.started, { why: run.why });
	const samples = run.samples;
	const first = samples[0]!;
	const last = samples[samples.length - 1]!;
	const dt = (last.t - first.t) / 1000;
	const dp = last.pos - first.pos;
	const ratio = dt > 0 ? dp / dt : Number.NaN;
	const [lo, hi] = RATIO_RANGE[label];
	judge(gate, `${label}: the position advances ${lo} … ${hi} s per second of real time (about ${r3(rate * 2)} s in 2 s)`, ratio >= lo && ratio <= hi, {
		ratio: r3(ratio),
		realSeconds: r3(dt),
		positionAdvanced: r3(dp),
		from: r3(first.pos),
		to: r3(last.pos),
		pausedSamples: samples.filter((s) => s.paused).length,
	});
	judge(gate, `${label}: the playback kept playing through the run (no paused sample)`, samples.every((s) => !s.paused), { paused: samples.filter((s) => s.paused).length });

	judge(gate, `${label}: the waveform zoom is 1 (no window indicator) for the playhead reading`, !run.zoomed);
	const heads = samples.filter((s) => s.headTime !== null);
	const headOff = heads.map((s) => ({ pos: r3(s.pos), head: r3(s.headTime!), off: r3(s.headTime! - s.pos) }));
	judge(gate, `${label}: the waveform playhead follows the position (every sample within ${HEAD_TOL_S} s)`, heads.length >= samples.length - 1 && headOff.every((h) => Math.abs(h.off) <= HEAD_TOL_S), {
		samples: samples.length,
		withPlayhead: heads.length,
		worst: headOff.reduce((w, h) => Math.max(w, Math.abs(h.off)), 0),
		headOff,
	});

	const usable = samples.filter((s) => !nearBoundary(s.pos));
	const peaks = usable.map((s) => ({
		pos: r3(s.pos),
		expectHz: toneAt(s.pos),
		peakHz: s.peakHz === null ? null : Math.round(s.peakHz),
		octaves: s.peakHz === null ? null : r3(Math.log2(s.peakHz / toneAt(s.pos))),
	}));
	const segments = new Set(usable.map((s) => segmentOf(s.pos)));
	judge(gate, `${label}: the spectrum follows the position (the tallest column within ${PEAK_TOL_OCTAVES} octave of the tone at currentTime, every usable sample)`, peaks.length >= 3 && peaks.every((p) => p.octaves !== null && Math.abs(p.octaves) <= PEAK_TOL_OCTAVES), {
		usable: peaks.length,
		peaks,
	});
	if (label === 'x2') {
		judge(gate, `${label}: the run crossed at least two tone segments (the spectrum changed with the position)`, segments.size >= 2, { segments: [...segments] });
	} else {
		fact(gate, `${label}: the tone segments the run covered`, { segments: [...segments] });
	}
}

/** The button's look at x1 (usual colour) or not (accent), in light and dark. */
async function judgeColors(gate: string, kind: Kind, changed: boolean, when: string): Promise<void> {
	for (const theme of ['light', 'dark'] as const) {
		const c = await readColors(kind, theme);
		const speed = c.speed ? colorKey(c.speed) : null;
		const mute = c.mute ? colorKey(c.mute) : null;
		const accent = colorKey(c.accent);
		if (changed) {
			judge(gate, `${when}: the speed button's computed color is the resolved --color-accent (${theme})`, speed !== null && speed === accent, { ...c });
		} else {
			judge(gate, `${when}: the speed button's computed color is the usual one (= Mute's), not --color-accent (${theme})`, speed !== null && speed === mute && speed !== accent, { ...c });
		}
	}
}

// --- screenshots (a record, never a judgement) --------------------------------------------------

const SHOT_VISIBLE_WAIT_MS = 30_000;
const SHOT_STEM: Record<Kind, string> = { video: 'video-mp4', audio: 'audio-wav' };

/**
 * A full-window screenshot into SHOTS_DIR (`$VELLIS_GATE_SHOTS`, as req101's gate), for a person to look at before the
 * trial. Best effort: a page that stays hidden or a failed capture is written down as a fact — it never adds a
 * judgement or an environment stop, so the verdict is what it was without the screenshot.
 */
async function shotFact(gate: string, name: string, extra: Record<string, unknown> = {}): Promise<void> {
	try {
		const deadline = Date.now() + SHOT_VISIBLE_WAIT_MS;
		let state = await browser.execute(() => document.visibilityState);
		while (state !== 'visible' && Date.now() < deadline) {
			await pause(2_000);
			state = await browser.execute(() => document.visibilityState);
		}
		if (state !== 'visible') {
			fact(gate, `screenshot ${name} not taken (the page stayed ${state} for ${SHOT_VISIBLE_WAIT_MS / 1000} s)`, extra);
			return;
		}
		const file = path.join(SHOTS_DIR, `${name}.png`);
		fs.mkdirSync(SHOTS_DIR, { recursive: true });
		await browser.saveScreenshot(file);
		const theme = await browser.execute(() => document.documentElement.getAttribute('data-theme'));
		fact(gate, `screenshot ${name}`, { file, theme, ...extra });
	} catch (err) {
		fact(gate, `screenshot ${name} not taken (${String(err)})`, extra);
	}
}

// --- the gates ---------------------------------------------------------------------------------

let pid = 0;
const FILES: Record<Kind, string> = { video: 'clip.mp4', audio: 'take.wav' };
const GATE_PREFIX: Record<Kind, string> = { video: 'V', audio: 'A' };

async function ensureOpen(gate: string, kind: Kind): Promise<void> {
	const name = FILES[kind];
	const current = await browser.execute((rootSel) => {
		const viewer = Array.from(document.querySelectorAll(rootSel)).find((el) => el.getBoundingClientRect().width > 0);
		const m = viewer?.querySelector<HTMLMediaElement>('video, audio');
		return m ? decodeURIComponent(m.currentSrc || m.src || '') : null;
	}, ROOT_SEL[kind]);
	if (current === null || !current.split('?')[0]!.endsWith(`/${name}`)) await openMedia(gate, name, kind);
}

/** V1 / A1: the button, the menu by real clicks, x2 chosen; colours light / dark; preservesPitch. */
async function gateMenu(kind: Kind): Promise<void> {
	const gate = `${GATE_PREFIX[kind]}1`;
	await openMedia(gate, FILES[kind], kind);
	const c0 = await readSpeed(kind);
	must(gate, 'the right group is the waveform zoom (Zoom In / Zoom Out / Reset, 要件105), the speed button, then Mute', JSON.stringify(c0.right) === JSON.stringify(RIGHT_GROUP), { right: c0.right });
	const s0 = c0.speed!;
	judge(gate, 'the speed button shows 1×, its name holds Speed, the title and aria-haspopup are as agreed, no speed-changed', s0.text === '1×' && s0.name.includes('Speed') && s0.title === SPEED_TITLE && s0.haspopup === 'menu' && !s0.changed, { speed: s0 });
	judge(gate, 'the media element has preservesPitch = true', c0.media?.preservesPitch === true, { media: c0.media });
	// A record, not a judgement (要件100 周回2・/code-review の指摘4): whether WebKit has the unprefixed `preservesPitch` at
	// all (when it does not, the judgement above reads back a plain JS property) and the prefixed `webkitPreservesPitch`.
	const pitchNames = await browser.execute(() => ({
		preservesPitch: 'preservesPitch' in HTMLMediaElement.prototype,
		webkitPreservesPitch: 'webkitPreservesPitch' in HTMLMediaElement.prototype,
	}));
	fact(gate, "record: 'preservesPitch' in HTMLMediaElement.prototype / 'webkitPreservesPitch' in HTMLMediaElement.prototype", { prototype: pitchNames, media: c0.media });
	await judgeColors(gate, kind, false, 'x1');

	await realClick(gate, pid, kind, { what: 'speed' });
	const open = await waitFor(() => readSpeed(kind), (c) => c.menu !== null, 3_000);
	must(gate, 'a real click on the speed button opens the menu', open.ok, { speed: open.value.speed });
	const m = open.value.menu!;
	judge(gate, 'the menu lists 0.5× … 2× and only 1× is checked; aria-expanded="true"', JSON.stringify(m.items.map((i) => i.text)) === JSON.stringify(SPEED_TEXTS) && JSON.stringify(m.items.filter((i) => i.checked === 'true').map((i) => i.text)) === JSON.stringify(['1×']) && open.value.speed?.expanded === 'true', { menu: m, expanded: open.value.speed?.expanded });
	const focus = await waitFor(() => readSpeed(kind), (c) => c.menu?.focused === '1×', 2_000);
	judge(gate, 'the focus is on the current speed (1×) when the menu opens', focus.ok, { focused: focus.value.menu?.focused ?? null });
	// The menu open, for a look before the trial (要件100 周回2・/verify の指摘3). A record, not a judgement.
	await shotFact(gate, `req100-${SHOT_STEM[kind]}-menu-open`, { menu: m });

	await realClick(gate, pid, kind, { what: 'item', text: '2×' });
	const chosen = await waitFor(() => readSpeed(kind), (c) => c.menu === null && c.media?.playbackRate === 2, 3_000);
	const s1 = chosen.value.speed;
	judge(gate, 'a real click on 2× sets playbackRate and defaultPlaybackRate to 2, closes the menu, shows 2× with speed-changed', chosen.ok && chosen.value.media?.defaultPlaybackRate === 2 && s1?.text === '2×' && s1.changed === true, { media: chosen.value.media, speed: s1, menu: chosen.value.menu });
	judge(gate, 'preservesPitch is still true at 2×', chosen.value.media?.preservesPitch === true, { media: chosen.value.media });
	await judgeColors(gate, kind, true, 'x2');
}

/** V2 / A2: x2 for 2 s by real Play / Pause. */
async function gateX2(kind: Kind): Promise<void> {
	const gate = `${GATE_PREFIX[kind]}2`;
	await ensureOpen(gate, kind);
	const c = await readSpeed(kind);
	if (c.media?.playbackRate !== 2) {
		await realClick(gate, pid, kind, { what: 'speed' });
		await waitFor(() => readSpeed(kind), (v) => v.menu !== null, 3_000);
		await realClick(gate, pid, kind, { what: 'item', text: '2×' });
		await waitFor(() => readSpeed(kind), (v) => v.media?.playbackRate === 2, 3_000);
	}
	await gateRun(gate, pid, kind, 'x2', 2, 1);
}

/** V3 / A3: x0.5 chosen by real clicks, 2 s by real Play / Pause. */
async function gateHalf(kind: Kind): Promise<void> {
	const gate = `${GATE_PREFIX[kind]}3`;
	await ensureOpen(gate, kind);
	await realClick(gate, pid, kind, { what: 'speed' });
	const open = await waitFor(() => readSpeed(kind), (v) => v.menu !== null, 3_000);
	must(gate, 'a real click on the speed button opens the menu', open.ok);
	await realClick(gate, pid, kind, { what: 'item', text: '0.5×' });
	const chosen = await waitFor(() => readSpeed(kind), (v) => v.menu === null && v.media?.playbackRate === 0.5, 3_000);
	judge(gate, 'a real click on 0.5× sets playbackRate to 0.5 and shows 0.5×', chosen.ok && chosen.value.speed?.text === '0.5×', { media: chosen.value.media, speed: chosen.value.speed });
	await gateRun(gate, pid, kind, 'x0.5', 0.5, 1.5);
}

/** V4 / A4: real Shift + . / Shift + , from 0.5. */
async function gateKeys(kind: Kind): Promise<void> {
	const gate = `${GATE_PREFIX[kind]}4`;
	await ensureOpen(gate, kind);
	const c0 = await readSpeed(kind);
	must(gate, 'the speed is 0.5 before the keys (left by the x0.5 gate)', c0.media?.playbackRate === 0.5, { media: c0.media });
	const steps: Array<[number, string, number, string]> = [
		[KEY_PERIOD, '>', 0.75, '0.75×'],
		[KEY_PERIOD, '>', 1, '1×'],
		[KEY_COMMA, '<', 0.75, '0.75×'],
	];
	for (const [keycode, key, rate, text] of steps) {
		await realShiftKey(gate, pid, kind, keycode, key);
		const got = await waitFor(() => readSpeed(kind), (v) => v.media?.playbackRate === rate, 3_000);
		judge(gate, `a real Shift + ${key === '>' ? '.' : ','} sets the speed to ${text}`, got.ok && got.value.speed?.text === text && got.value.speed.changed === (rate !== 1), { media: got.value.media, speed: got.value.speed });
		if (rate === 1) await judgeColors(gate, kind, false, 'back to x1 by the key');
	}
}

// --- the run -----------------------------------------------------------------------------------

const EXPECTED_GATES = ['V1', 'V2', 'V3', 'V4', 'A1', 'A2', 'A3', 'A4'];

describe('Requirement 100 gate: the playback speed of the video and audio viewers (real clicks, real keys, x2 / x0.5 timing, playhead and spectrum)', function () {
	this.timeout(1_800_000);
	let savedLayout: Record<string, string | null> = {};
	let rightClosed = false;

	before(async function () {
		if (!DEVICE) this.skip();
		await waitForAppMounted();
		await installGateRecorder();
		await waitForExplorerRow(uriOf('clip.mp4'), { timeout: 30_000 });
		pid = appPid();
		savedLayout = await snapshotStorage([SIDE_LAYOUT_STORAGE_KEY]);
		rightClosed = await setSidebarShown('right', false).catch(() => false);
		await installHooks();
		await calibrate(pid);
		fact('setup', 'the app is up with the fixtures', { root, pid, files: fs.readdirSync(root), realInputBlocked, route: screen?.route ?? null, shots: SHOTS_DIR, ignoreOverlayOwners: process.env.VELLIS_GATE_IGNORE_OVERLAY_OWNERS ?? null });
	});
	afterEach(async function () {
		if (!DEVICE) return;
		if (this.currentTest?.state === 'failed') {
			report(REPORT, { gate: 'failed', test: this.currentTest.title, error: String(this.currentTest.err ?? '') });
		}
	});
	after(async function () {
		if (!DEVICE) return;
		if (rightClosed) await setSidebarShown('right', true).catch(() => undefined);
		await restoreStorage(savedLayout).catch(() => undefined);
		report(REPORT, { gate: 'teardown', fails, environments });
		await restoreGateRecorder().catch(() => undefined);
	});

	for (const kind of ['video', 'audio'] as const) {
		const p = GATE_PREFIX[kind];
		const file = FILES[kind];
		it(`gate ${p}1: ${file} — the speed button before Mute, the menu by real clicks (0.5× … 2×, 1× checked), 2× chosen, colours light / dark, preservesPitch`, async () => {
			await gateMenu(kind);
		});
		it(`gate ${p}2: ${file} — x2 for 2 s (real Play / Pause): about 4 s of position, the playhead and the spectrum follow`, async () => {
			await gateX2(kind);
		});
		it(`gate ${p}3: ${file} — x0.5 chosen by real clicks, 2 s: about 1 s of position, the playhead and the spectrum follow`, async () => {
			await gateHalf(kind);
		});
		it(`gate ${p}4: ${file} — real Shift + . / Shift + , step the speed (0.5 → 0.75 → 1 → 0.75), the usual colour at 1×`, async () => {
			await gateKeys(kind);
		});
	}
	it('verdict: every judgement passed, no gate was stopped by the environment, every gate was judged', () => {
		const missing = EXPECTED_GATES.filter((g) => !judged.has(g));
		fact('verdict', fails.length === 0 && environments.length === 0 && missing.length === 0 ? 'all judgements passed' : 'not green', { fails, environments, missing });
		if (fails.length > 0 || environments.length > 0 || missing.length > 0) {
			throw new Error(
				`req100 gate: ${fails.length} judgement(s) failed, ${environments.length} environment stop(s), never judged: ${missing.join(', ') || 'none'}\n${[...fails, ...environments].join('\n')}`,
			);
		}
	});
});
