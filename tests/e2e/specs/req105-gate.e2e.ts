import { browser } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	clickExplorerRow,
	emitMenu,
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
 * Requirement 105 (bigger buttons in the controls of the video and audio viewers, the waveform zoom back in the row,
 * the list of keyboard shortcuts under the row, a taller spectrum band) — the device gate for AC-105-1 … AC-105-8
 * (docs/requirements/req-105.md; the DOM names are those of the loop's design note: the row `.video-buttons` /
 * `.audio-buttons` holds `.controls-left`, `.controls-center`, `.controls-right`; the right group is
 * `.waveform-zoom` (three buttons, aria-label Zoom In Waveform / Zoom Out Waveform / Reset Waveform Zoom, each with
 * `<svg class="ui-icon">` and `.control-label` Zoom In / Zoom Out / Fit All), `.controls-separator`
 * (aria-hidden="true"), `button.speed-button`, Mute; right after the row comes its sibling
 * `.media-shortcuts[role="group"][aria-label="Keyboard Shortcuts"]` with `.media-shortcuts-group` >
 * `.media-shortcuts-title` + `.media-shortcuts-item` (`<kbd>` + `<span>`); the border width is
 * `MEDIA_CONTROLS_COMPACT_WIDTH_PX` of src/lib/media-controls.ts; the spectrum band is `[data-testid="audio-spectrum"]`
 * and its saved height the localStorage key `vellis.spectrum-height`).
 *
 * A webdriver build on a real, unlocked screen, run as req101-gate.e2e.ts is: what needs no real click is measured
 * through webdriver (`getComputedStyle`, `getBoundingClientRect`); the three zoom buttons are pressed with REAL clicks
 * the spec sends itself (scripts/gate-device/realinput.swift, pinned to the pid of the build under test, after a
 * calibration click on the status bar). The page's own mousedown record tells whether a click arrived on the button it
 * was meant for; when it did not, the row is `environment`, never a verdict. The test app's OWN window is raised
 * (axtool raise) and resized (axtool setframe, pid-pinned) — no other application is brought to the front, moved or
 * closed. That window is chosen among the app's AX windows (the one with AXMain, else the largest standard window),
 * never taken as "window 0": a tooltip of the app is a window too and can stand first in the list. After every real
 * click the pointer is moved off the button, to a quiet spot of the status bar, so that the button's `title` does not
 * come up as a tooltip.
 *
 * The app runs in the throwaway home of run-gate-spec.sh (VELLIS_E2E_APP_HOME; scripts/e2e-launch.sh refuses to start
 * it otherwise). The saved spectrum height is a localStorage key of that app's own WebKit store, written and put back
 * through webdriver; the user's ~/.config/vellis/settings.json and the user's own Vellis are never read or written.
 * The spectrum gate stops as `environment` without writing when VELLIS_E2E_APP_HOME is missing or is the real home,
 * or when a saved height is already there in a home that should be fresh.
 *
 * Fixtures (run-gate-spec.sh `req105` → req101-fixtures.sh, ffmpeg lavfi, 12 s, stereo): clip.mp4 (H.264 + AAC, 25 fps:
 * a frame index), clip.webm (VP9 + Opus: no frame index), take.wav, take.m4a (not used here).
 *
 * What the gate judges (one JSON line per judgement in `$VELLIS_GATE_SHOTS/req105-report.jsonl`; a line without
 * `pass` is a fact; `gate: "environment"` = the environment stopped that gate, not the product). V = clip.mp4 (with
 * its frame index), A = take.wav; the number is the acceptance criterion:
 *  - V1 / A1 (AC-105-1): with the row wider than the border (border + 40 px) and narrower (border − 40 px), in light
 *       and in dark (`<html data-theme>`): every icon of the left and right groups is 24 px × 24 px (the play icon and
 *       the speed button's chevron are read apart; the chevron is a record), the play icon is 26 px × 26 px, the round
 *       play button is 44 px × 44 px with round corners, every button of the two groups is 44 px high; wide: every
 *       `.control-label` has font-size 12 px = the resolved `--text-sm` (narrow: the labels are hidden; their
 *       font-size is a record)
 *  - V2 / A2 (AC-105-2): wide and narrow: the right group's buttons are Zoom In Waveform, Zoom Out Waveform, Reset
 *       Waveform Zoom, the speed button, Mute in that order; one `.controls-separator` in the right group,
 *       aria-hidden="true", not a button and without text, after the zoom buttons and before the speed button in the
 *       document, drawn between Reset Waveform Zoom's right edge and the speed button's left edge; the waveform band
 *       (`.video-waveform` / `.audio-waveform`) holds no button and no `.waveform-zoom`
 *  - V3 / A3 (AC-105-3): wide: under the icons of the three zoom buttons the visible texts Zoom In, Zoom Out, Fit
 *       All (each text's top at or below its icon's bottom); the boxes of neighbouring texts do not overlap and are at
 *       least 8 px apart
 *  - V4 / A4 (AC-105-4): the zoom buttons keep their aria-labels and titles (Zoom In Waveform (×2), Zoom Out Waveform
 *       (÷2), Reset Waveform Zoom); from a paused position of 3 s, REAL clicks: Zoom In → the window indicator on the
 *       seek bar appears, Zoom In → it halves, Zoom Out → it doubles back, Zoom Out → it goes away (so Zoom In was ×2
 *       and Zoom Out ÷2), Zoom In → it is back, Reset → it goes away; no `seeking` event on the media element and
 *       `currentTime` unchanged (req101-gate.e2e.ts V2 / A2 presses the same buttons too)
 *  - V5 / A5 (AC-105-5): the saved height removed and the viewer mounted afresh (another kind of document is opened in
 *       between; the window's inner height is at least 500 px so the 40 % cap is above 180 px): the spectrum band is
 *       180 px high; a saved 150 → 150 px; a saved 10 → 48 px (the minimum as before); a saved 5000 → 40 % of the
 *       window's inner height (the cap as before; judged on the height the app sets). The key is put back afterwards.
 *       When View ▸ Show Audio Spectrum is off in this home the gate turns it on (the item's event) and off again at
 *       the end
 *  - V6 / A6 / W6 (AC-105-6): one `.media-shortcuts` with role="group" and aria-label="Keyboard Shortcuts", not
 *       aria-hidden (nor any ancestor), the row's next element sibling, below the row's box, on screen; the group
 *       titles are Playback, Frame Step, Waveform (video) / Playback, Seek, Waveform (audio) and every row's `<kbd>` and
 *       text are those of 契約4 の 1; the numbers shown (10 frames; 5 s, 1 s) are `LARGE_FRAME_STEP` of
 *       src/lib/video-frame.ts and `COARSE_STEP_SECONDS` / `FINE_STEP_SECONDS` of src/lib/media-shortcuts.ts, read from
 *       the source. W6 = clip.webm (no frame index): the groups are Playback, Waveform — no Frame Step (契約4 の 1)
 *  - V7 / A7 (AC-105-7): wide and narrow: nothing in the list wraps — every title, key and text is a one-line box
 *       (`white-space: nowrap`, the box and its text not broken into lines, one line high), every row keeps its key and
 *       its text on one line, the groups stand side by side on one line (their tops level, each group's left edge at
 *       or right of the one before's right edge), and inside a group the title comes first and the rows follow in the
 *       document's order — a title above rows stacked under it is the agreed form (the mock
 *       docs/review/media-controls-size-mock.html, `.sc` / `.sg`: the groups in a line, each group a column), so
 *       「折り返さない」 is read as: no title or row breaks into two lines and no group goes down to a second line;
 *       narrow: the list is as high as when wide, its computed `overflow-x` is hidden (or clip), its own box stays
 *       inside the row's left / right edges, the groups are as wide as when wide (nothing is squeezed — the right side
 *       is what is cut), and when `scrollWidth > clientWidth` a point on the first piece past the list's right edge
 *       does not hit the list (`elementFromPoint`); very narrow (the row at 596 px, as VN / AN below — at border
 *       − 40 px the whole list fits, so nothing is cut there): the premise is that the list's content is wider than
 *       the list (`scrollWidth > clientWidth`; a width where it still fits is `environment`), then the same judgements
 *       as narrow — the cut is judged where something is really cut
 *  - V8 / A8 (AC-105-8): for the row of 要件105 (the premise: its right group holds the zoom, the speed button and
 *       Mute — the places of the row before 要件105 are not what is judged), narrow (border − 40 px, compact) and wide
 *       (border + 40 px) — the widths where the three groups fit: the centre group's middle is on the middle of the
 *       row's content box (±4 px), the groups do not overlap, every button of the left and right groups lies inside
 *       the row. Screenshots: light and dark × wide and narrow
 *       (`req105-{video-mp4,audio-wav}-{light,dark}-{wide,narrow}.png`)
 *  - VN / AN (AC-105-8 where the three groups no longer fit; the loop's decision D1 of 2026-12-11): the row at 596 px
 *       (the narrow pane of the mock, 620 px, less the controls' side padding) — far narrower than the border. There
 *       the centre group (the position readout: nothing to press) gives way first, so its place (±4 px) is NOT judged
 *       at this width (it is a record). Judged: every button of the left and right groups lies inside the row, the
 *       groups do not overlap, and what is shown of the centre group (its own box where it clips its content, else as
 *       far as its content reaches) does not overlap the buttons of the left or of the right group. Where the three
 *       groups still fit side by side at 596 px (the audio row: its readout is short), the same is judged once more
 *       with the row 40 px narrower than the three groups together. A row that cannot be made that narrow (the window,
 *       its sidebars, the display) is `environment`. Screenshot: `req105-{video-mp4,audio-wav}-very-narrow.png`
 *  - VL / AL (the loop's decision D3 of 2026-12-11): a low window — the inner height about 550 px (550, then 510,
 *       then 470 until the content is taller than its pane; never so low that the 40 % cap would lower the spectrum
 *       band): the spectrum's divider (`.spectrum-divider`, the grip that makes the band lower) is not cut — its top is
 *       at or below the top of every clipping box around it (the pane) and of the window, its bottom inside them — and
 *       the button row is on screen (its top and every button of the left and right groups inside the pane and the
 *       window). The window's frame is put back afterwards. Screenshot: `req105-{video-mp4,audio-wav}-low.png`
 *       AL has a second reading after that one (the loop's decision of round 4, after code review M1): in a low audio
 *       pane what gives way is, in this order, the shortcut list, then the waveform band — the button row stays. It is
 *       read where the list alone is enough: the inner heights 700, then 680, then 660 px, stopping at the first one
 *       where the list is cut further (by more than 1 px) than at the window's own height (cut = its content taller
 *       than its own box, or its bottom below the boxes that clip it). Judged: the list is what gives way first — at
 *       the first of these heights where anything gives way (the list, or a clipping box whose content is taller than
 *       at the window's own height) the list is cut; and, at the height where the list is cut, the bottom of the
 *       waveform band (`.audio-waveform`) is inside the pane (at or above the bottom of every clipping box around it
 *       and of the window). When the list is cut at none of the heights the band is a record only and the gate is not
 *       green: something else gave way (the first judgement fails) or nothing had to (`environment`). A list with
 *       nothing left to give at the height where it is first cut, with the band cut too, is `environment` as well —
 *       not a height where the list alone is enough. The frame is put back after this reading too. Screenshot:
 *       `req105-audio-wav-list-first.png`. VL has no such reading
 *  - AC-105-9 (nothing else changed) is a matter of the source and of jsdom (vitest), not of this gate.
 *  - the last `it` fails when any judgement failed, any gate was stopped by the environment or never judged, so the
 *    wdio exit status is the verdict — an environment stop is never green.
 *
 * Waits, not skips (2026-12 rules of this repository): while the screen is locked (CGSSessionScreenIsLocked) no real
 * click is sent; the gate waits up to VELLIS_GATE_LOCK_WAIT seconds (default 600) and then stops as `environment`
 * with the reason. A click that realinput refuses because another window is on top of the point is retried every
 * 5 s for VELLIS_GATE_COVER_WAIT seconds (default 120). A screenshot is taken only while the page is visible (waits
 * up to 120 s). VELLIS_GATE_IGNORE_OVERLAY_OWNERS (req105-gate.sh sets "ChatGPT" unless told otherwise) makes
 * realinput look past a click-through overlay above the normal window level (ChatGPT's full-screen mascot layer).
 *
 * Build and run (from the repository root):
 *   pnpm tauri build --debug --no-bundle -f webdriver,dev-features
 *   cp src-tauri/target/debug/vellis <out>/vellis-gate105
 *   xcrun swiftc -O scripts/gate-device/axtool.swift    -o <out>/axtool
 *   xcrun swiftc -O scripts/gate-device/realinput.swift -o <out>/realinput     # Accessibility for this terminal
 *   export VELLIS_GATE_BIN=<out>/vellis-gate105 VELLIS_GATE_AXTOOL=<out>/axtool VELLIS_GATE_OUT=<out> VELLIS_GATE_REALINPUT=<out>/realinput
 *   scripts/gate-device/req105-gate.sh            # = run-gate-spec.sh req105 after the checks (lock, realinput)
 * Runs only under that script (VELLIS_GATE_DEVICE=1); self-skipping otherwise. Written before the implementation
 * (2026-12-11): the red / green verdict belongs to the test runner.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const root = process.env.VELLIS_E2E_INITIAL_ROOT ?? '';
const axtool = process.env.VELLIS_GATE_AXTOOL ?? '';
const realinput = process.env.VELLIS_GATE_REALINPUT ?? '';
const bin = process.env.VELLIS_GATE_BIN ?? '';
const REPORT = 'req105-report.jsonl';

const fileOf = (rel: string) => path.join(root, rel);
const uriOf = (rel: string) => `file://${fileOf(rel).split(path.sep).join('/')}`;
const pause = (ms: number) => browser.pause(ms);
const r3 = (n: number) => Math.round(n * 1000) / 1000;

const ZOOM_NAMES = ['Zoom In Waveform', 'Zoom Out Waveform', 'Reset Waveform Zoom'];
const ZOOM_TITLES = ['Zoom In Waveform (×2)', 'Zoom Out Waveform (÷2)', 'Reset Waveform Zoom'];
const ZOOM_LABELS = ['Zoom In', 'Zoom Out', 'Fit All'];
/** The right group in order (契約2 の 1); `speed` = `button.speed-button` (its text changes with the speed). */
const RIGHT = [...ZOOM_NAMES, 'speed', 'Mute'];
/** The frame index of clip.mp4 has arrived when the left group holds −10 fr, −1 fr, Play, +1 fr, +10 fr. */
const VIDEO_LEFT_COUNT = 5;

// 契約1 (D 案).
const ICON_PX = 24;
const PLAY_ICON_PX = 26;
const BOX_PX = 44;
const LABEL_FONT_PX = 12;
/** px a measured size may differ from the agreed one (sub-pixel layout). */
const SIZE_TOL_PX = 0.5;
// 契約2 の 3 / AC-105-3.
const LABEL_GAP_MIN_PX = 8;
/** Rounding of getBoundingClientRect: a gap of exactly 8 px may read 7.99…. */
const GAP_EPS_PX = 0.05;
// 契約3.
const SPECTRUM_DEFAULT_PX = 180;
const SPECTRUM_MIN_PX = 48;
const SPECTRUM_MAX_RATIO = 0.4;
const SPECTRUM_REMEMBERED_PX = 150;
/** The window's inner height the spectrum gate asks for: 40 % of it (200 px) is above the default and the remembered height. */
const SPECTRUM_WINDOW_MIN_INNER_PX = 500;
const SPECTRUM = '[data-testid="audio-spectrum"]';
const SPECTRUM_HEIGHT_KEY = 'vellis.spectrum-height'; // src/lib/audio-spectrum.ts SPECTRUM_HEIGHT_STORAGE_KEY
const SPECTRUM_SHOWN_KEY = 'vellis.spectrum-shown'; // src/lib/spectrum-visibility.ts SPECTRUM_SHOWN_STORAGE_KEY

/** px the centre group's middle may sit away from the row's middle (AC-105-8). */
const POS_TOL_PX = 4;
/** How far below / above the border width the row is made for the narrow / wide reading. */
const WIDTH_MARGIN_PX = 40;
/** Decision D1: the row of the mock's narrow pane (620 px wide, the controls' side padding of 2 × 12 px taken off). */
const VERY_NARROW_ROW_PX = 596;
/** px the row reached may be away from it and still be that reading. */
const VERY_NARROW_TOL_PX = 12;
/** Decision D3: the window's inner heights of the low window, tried in this order until the content is taller than its pane. */
const LOW_INNER_HEIGHTS_PX = [550, 510, 470];
/** px the inner height reached may be away from the one asked for. */
const LOW_TOL_PX = 6;
/**
 * AL's second reading (round 4): the window's inner heights where the shortcut list alone is enough to give way,
 * tried in this order until the list is cut.
 */
const LIST_FIRST_INNER_HEIGHTS_PX = [700, 680, 660];
/** The shortcut list counts as cut from more than this (px): the rounding of `scrollHeight` / `clientHeight` stays below it. */
const LIST_CUT_MIN_PX = 1;
/** The grip between the picture / the pane's top and the spectrum band (it makes the band lower or higher). */
const DIVIDER = '.spectrum-divider';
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
const FILES: Record<Kind, string> = { video: 'clip.mp4', audio: 'take.wav' };
const STEMS: Record<Kind, string> = { video: 'video-mp4', audio: 'audio-wav' };
const NO_INDEX_VIDEO = 'clip.webm';
/** A document of the other kind: opening it takes the viewer of `kind` out of the DOM, so the next opening mounts it afresh. */
const OTHER: Record<Kind, { name: string; kind: Kind }> = {
	video: { name: 'take.wav', kind: 'audio' },
	audio: { name: 'clip.mp4', kind: 'video' },
};

// --- 契約4 の 1: the shortcut list ---------------------------------------------------------------

interface ExpectedGroup {
	title: string;
	rows: Array<[keys: string, action: string]>;
}
const PLAYBACK: ExpectedGroup = {
	title: 'Playback',
	rows: [
		['Space', 'Play / Pause'],
		['Shift + . / Shift + ,', 'Speed up / down (> / <)'],
	],
};
const FRAME_STEP: ExpectedGroup = {
	title: 'Frame Step',
	rows: [
		['← / →', '1 frame back / forward'],
		['Shift + ← / →', '10 frames back / forward'],
	],
};
const SEEK: ExpectedGroup = {
	title: 'Seek',
	rows: [
		['← / →', '5 s back / forward'],
		['Shift + ← / →', '1 s back / forward'],
	],
};
const WAVEFORM: ExpectedGroup = {
	title: 'Waveform',
	rows: [
		['Option + scroll', 'Zoom in / out'],
		['Shift + scroll', 'Move along'],
	],
};
const SHORTCUTS_VIDEO = [PLAYBACK, FRAME_STEP, WAVEFORM];
const SHORTCUTS_VIDEO_NO_INDEX = [PLAYBACK, WAVEFORM];
const SHORTCUTS_AUDIO = [PLAYBACK, SEEK, WAVEFORM];

// --- numbers read from the source (the same ones the app is built with) ----------------------------

const SRC_LIB = path.join(__dirname, '..', '..', '..', 'src', 'lib');
const MEDIA_CONTROLS_SRC = path.join(SRC_LIB, 'media-controls.ts');
const VIDEO_FRAME_SRC = path.join(SRC_LIB, 'video-frame.ts');
const MEDIA_SHORTCUTS_SRC = path.join(SRC_LIB, 'media-shortcuts.ts');

interface SourceNumber {
	value: number | null;
	why: string;
	file: string;
	name: string;
}
/** `export const <name> = <number>` of `file`, or null with the reason. */
function readSourceNumber(file: string, name: string): SourceNumber {
	let text: string;
	try {
		text = fs.readFileSync(file, 'utf8');
	} catch (e) {
		return { value: null, why: `cannot read ${file}: ${String(e)}`, file, name };
	}
	const m = new RegExp(`export\\s+const\\s+${name}\\s*(?::\\s*number\\s*)?=\\s*([0-9][0-9_]*(?:\\.[0-9]+)?)\\s*;?`).exec(text);
	if (!m) return { value: null, why: `${file} has no \`export const ${name} = <number>\``, file, name };
	const value = Number((m[1] ?? '').replace(/_/g, ''));
	if (!(value > 0)) return { value: null, why: `${name} is not a positive number (${m[1]})`, file, name };
	return { value, why: 'read from the source', file, name };
}

// --- judgement (as req101) ------------------------------------------------------------------------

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

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const near = (a: number, b: number, tol = SIZE_TOL_PX) => Number.isFinite(a) && Math.abs(a - b) <= tol;

// --- the tools (pid-pinned child processes, as req101) ---------------------------------------------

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
		const w = mainWindow(pid);
		if (!w) environment(gate, 'the test app has no main window among its AX windows to raise', { windows: axWindowsForReport(pid) });
		ax(['raise', String(pid), String(w.index)]);
		const deadline = Date.now() + 5_000;
		while (Date.now() < deadline) {
			await pause(200);
			f = ri(['front', String(pid)])[0] as unknown as FrontInfo;
			if (f.ok) break;
		}
	}
	if (!f.ok) environment(gate, 'the test app could not be made frontmost with a focused window', { front: f });
}

// --- the window (the test app's own; AX, pid-pinned) ------------------------------------------------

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
/** An AX window of the test app as `axtool axwins` lists it; `index` is its place in that list at that moment. */
interface AxWindow extends Frame {
	index: number;
	title: string;
	main: boolean;
	subrole: string;
}
/** Smaller than this is not the app's window: a tooltip (the help tag of a `title`) is about 131 × 21. */
const APP_WINDOW_MIN = { w: 240, h: 160 };
const appWindowSized = (f: Frame) => f.w >= APP_WINDOW_MIN.w && f.h >= APP_WINDOW_MIN.h;
function axWindows(pid: number): AxWindow[] {
	return ax(['axwins', String(pid)]).flatMap((row) => {
		const f = frameOf(row);
		const index = Number(row.index);
		return f && Number.isInteger(index) ? [{ ...f, index, title: String(row.title ?? ''), main: row.main === true, subrole: String(row.subrole ?? '') }] : [];
	});
}
/** What `axwins` lists, for a report line (never throws). */
function axWindowsForReport(pid: number): unknown {
	try {
		return axWindows(pid);
	} catch (e) {
		return String(e);
	}
}
/**
 * The test app's main window among its AX windows — never "window 0": a tooltip of the app (the `title` of the button
 * the pointer rests on) is a window too and can stand first in the list, and a gate that reads or moves "window 0" then
 * reads and moves the tooltip (seen 2026-12-11: eight gates stopped as `environment` after the real clicks of V4 / A4).
 * The choice: the window with AXMain; else the largest standard window (AXStandardWindow); else the largest window —
 * each time only among windows big enough to be the app's. null when there is none.
 */
function mainWindow(pid: number): AxWindow | null {
	let all: AxWindow[];
	try {
		all = axWindows(pid).filter(appWindowSized);
	} catch {
		return null;
	}
	const largest = (list: AxWindow[]) => list.slice().sort((a, b) => b.w * b.h - a.w * a.h)[0] ?? null;
	return largest(all.filter((w) => w.main)) ?? largest(all.filter((w) => w.subrole === 'AXStandardWindow')) ?? largest(all);
}
/** The frame of the test app's main window (see `mainWindow`), or null. */
function axFrame(pid: number): Frame | null {
	const w = mainWindow(pid);
	return w ? { x: w.x, y: w.y, w: w.w, h: w.h } : null;
}
/**
 * Move / resize the test app's main window (axtool setframe, pid-pinned). Its place in the AX list is looked up right
 * before the call, and what axtool reports of the window it moved must be the size of an app window: the list can
 * change between the two (a tooltip coming or going), so a miss is tried again. Throws with the reason otherwise.
 */
function setMainFrame(pid: number, to: Frame): Frame {
	let last: Frame | null = null;
	for (let attempt = 0; attempt < 3; attempt++) {
		const w = mainWindow(pid);
		if (!w) throw new Error(`the test app has no main window among its AX windows: ${JSON.stringify(axWindowsForReport(pid))}`);
		const after = frameOf(ax(['setframe', String(pid), String(w.index), String(to.x), String(to.y), String(to.w), String(to.h)])[0]);
		if (after && appWindowSized(after)) return after;
		last = after;
	}
	throw new Error(`three times the window axtool moved was not the app's main window (the last: ${JSON.stringify(last)}; the AX windows: ${JSON.stringify(axWindowsForReport(pid))})`);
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

// --- real input: the screen (as req101) ---------------------------------------------------------------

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
		const w = window as unknown as { __gate105mouse?: MouseRec[] };
		if (w.__gate105mouse) return;
		const list: MouseRec[] = [];
		w.__gate105mouse = list;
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
	return browser.execute(() => JSON.parse(JSON.stringify((window as unknown as { __gate105mouse?: MouseRec[] }).__gate105mouse ?? [])) as MouseRec[]);
}

/**
 * Find the window and measure the WKWebView's offset in it with one real left click on the status bar (a click there
 * does nothing), as req101 does. Never throws: when no real input can go out, the reason is kept and every gate that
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

/**
 * After a real click the pointer is left on the button (realinput's `move` does not warp it back, and the click puts
 * it back where the move left it). Resting there, the button's `title` comes up as a tooltip — a small window of the
 * app, under the pointer, that comes back whenever the button is under the pointer again. So the pointer is moved to
 * a spot of the status bar (where the calibration click goes) with no `title` and nothing to press. Same route and
 * the same guards as a click (the pid, in front, its own window at the point). Best effort: a refusal is a record,
 * never a verdict — the window is chosen by AXMain (see `mainWindow`), not by its place in the list.
 */
async function parkPointer(gate: string, pid: number): Promise<void> {
	if (!screen) return;
	const spot = await browser.execute(() => {
		const bar = document.querySelector('footer.status-bar');
		if (!bar) return null;
		const r = bar.getBoundingClientRect();
		if (r.width <= 0 || r.height <= 0) return null;
		const y = Math.round(r.top + r.height / 2);
		// A spot of the bar that shows no tooltip and takes no press: nothing with a `title`, no control, up to the bar.
		const quiet = (x: number) => {
			const hit = document.elementFromPoint(x, y);
			if (!hit || !bar.contains(hit)) return false;
			for (let el: Element | null = hit; el; el = el === bar ? null : el.parentElement) {
				if (el.hasAttribute('title') || el.matches('button, a, input, select, [role="button"]')) return false;
			}
			return true;
		};
		const xs = [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8].map((k) => Math.round(r.left + r.width * k));
		const x = xs.find(quiet);
		return x === undefined ? { x: xs[0]!, y, quiet: false } : { x, y, quiet: true };
	});
	if (!spot) {
		fact(gate, 'the pointer was not moved off the button after the click: no status bar to move it to (a record)');
		return;
	}
	const s = toScreen(spot.x, spot.y);
	try {
		ri(['move', String(pid), String(s.x), String(s.y), screen.route]);
		lastOwnInput = Date.now();
		if (!spot.quiet) fact(gate, 'the pointer was moved to the middle of the status bar, where something with a title or a control is (a record: no quiet spot was found)', { client: spot, screen: s });
	} catch (e) {
		fact(gate, 'the pointer could not be moved off the button after the click (a record)', { detail: String(e), client: spot, screen: s });
	}
}

/** Viewport centre of the button named `name` inside the right group of the visible viewer of `kind`, or null. */
async function rightButtonPoint(kind: Kind, name: string): Promise<{ x: number; y: number } | null> {
	return browser.execute(
		(rootSel, n) => {
			const visible = (el: Element) => {
				const r = el.getBoundingClientRect();
				return r.width > 0 && r.height > 0;
			};
			const viewer = Array.from(document.querySelectorAll(rootSel)).find(visible);
			const box = viewer?.querySelector('.controls-right');
			if (!box) return null;
			const nameOf = (b: Element) => (b.getAttribute('aria-label') ?? b.textContent ?? '').replace(/\s+/g, ' ').trim();
			const button = Array.from(box.querySelectorAll('button')).find((b) => nameOf(b) === n);
			if (!button) return null;
			const r = button.getBoundingClientRect();
			if (r.width <= 0 || r.height <= 0) return null;
			return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
		},
		ROOT_SEL[kind],
		name,
	);
}

/**
 * A real left click on the button named `name` in the right group (`.controls-right`) of the visible viewer. The
 * page's mousedown must arrive on that button; otherwise the click is the environment's failure, not the product's.
 * A refusal because another window is on top of the point (or the app lost the front) is retried every 5 s for
 * COVER_WAIT_MS. After the click the pointer is moved off the button (`parkPointer`).
 */
async function realPress(gate: string, pid: number, kind: Kind, name: string): Promise<void> {
	if (realInputBlocked) environment(gate, `no real input in this run: ${realInputBlocked}`);
	const deadline = Date.now() + COVER_WAIT_MS;
	for (;;) {
		await waitUnlocked(gate);
		await waitUserIdle(gate);
		await ensureFront(gate, pid);
		refreshFrame(pid);
		const p = await rightButtonPoint(kind, name);
		must(gate, `the button "${name}" is on screen in the right group (.controls-right) of the ${kind} viewer`, p !== null, { kind, name });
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
		fact(gate, `real click sent on "${name}"`, { kind, client: p, screen: s, route, down, facts });
		// Off the button again (its tooltip would be a window of the app under the pointer).
		await parkPointer(gate, pid);
		if (!down) environment(gate, `the page saw no mousedown from the real click on "${name}"`, { client: p, screen: s, facts });
		if (down.button !== name) environment(gate, `the real click meant for "${name}" landed on ${down.target} (button ${JSON.stringify(down.button)})`, { client: p, screen: s, down });
		return;
	}
}

// --- the page --------------------------------------------------------------------------------------

interface Box {
	left: number;
	top: number;
	right: number;
	bottom: number;
	width: number;
	height: number;
}
interface IconFacts {
	href: string;
	width: number;
	height: number;
	top: number;
	bottom: number;
	attrWidth: string | null;
	attrHeight: string | null;
}
interface LabelFacts {
	text: string;
	rect: Box;
	fontSize: string;
	display: string;
	visibility: string;
	clip: string;
	clipPath: string;
	opacity: string;
}
interface ButtonFacts {
	/** aria-label, else the text. */
	name: string;
	ariaLabel: string | null;
	title: string | null;
	cls: string;
	rect: Box;
	/** The play / pause button of the left group. */
	play: boolean;
	/** `button.speed-button`. */
	speed: boolean;
	icons: IconFacts[];
	label: LabelFacts | null;
	minWidth: string;
	radii: string[];
}
interface GroupFacts {
	rect: Box;
	/** The group's buttons in document order (the items of an open speed menu are left out). */
	buttons: ButtonFacts[];
	hasReadout: boolean;
}
interface SeparatorFacts {
	/** `.controls-separator` elements in the right group. */
	count: number;
	tag: string;
	ariaHidden: string | null;
	role: string | null;
	text: string;
	buttons: number;
	rect: Box;
	/** All three zoom buttons come before it in the document. */
	afterZoom: boolean;
	/** The speed button comes after it in the document. */
	beforeSpeed: boolean;
	display: string;
	background: string;
	borderLeft: string;
}
interface ShortcutRow {
	keys: string | null;
	kbds: number;
	action: string | null;
	rect: Box;
	/** The boxes of the row's own children (the key, the text) in the document's order. */
	parts: Box[];
}
interface ShortcutGroup {
	title: string | null;
	titleRect: Box | null;
	rows: ShortcutRow[];
	rect: Box;
}
interface ShortcutPiece {
	what: string;
	rect: Box;
	whiteSpace: string;
	/** The lines the piece is broken into: its own client rects, or the lines its text stands on (more than one = it wrapped). */
	lines: number;
	/** Computed font-size in px. */
	fontSize: number;
	/** Computed line-height (`normal` or px). */
	lineHeight: string;
	/** Vertical padding and border in px (part of the box, not of the line). */
	padV: number;
}
interface ShortcutFacts {
	/** `.media-shortcuts` elements in the viewer. */
	count: number;
	role: string | null;
	ariaLabel: string | null;
	/** aria-hidden="true" on the list or on an ancestor. */
	hiddenFromReaders: boolean;
	nextSiblingOfRow: boolean;
	insideRow: boolean;
	rect: Box;
	clientWidth: number;
	scrollWidth: number;
	display: string;
	visibility: string;
	overflowX: string;
	whiteSpace: string;
	flexWrap: string;
	groups: ShortcutGroup[];
	/** Every title, `<kbd>` and text of the list. */
	pieces: ShortcutPiece[];
	/** A point on the first piece that reaches past the list's right edge, and whether it hits the list. */
	beyond: { piece: string; x: number; y: number; inViewport: boolean; hitInsideList: boolean; hit: string | null } | null;
	kbd: { background: string; color: string; fontSize: string } | null;
}
interface Facts {
	found: boolean;
	theme: string | null;
	inner: { width: number; height: number };
	row: Box | null;
	rowClientWidth: number;
	rowClass: string;
	/** The row's content box (inside its border and padding), left / right. */
	content: { left: number; right: number } | null;
	/** The row's computed column-gap in px (the room between two groups). */
	columnGap: number;
	left: GroupFacts | null;
	center: GroupFacts | null;
	/** The centre group's own clipping: its computed overflow-x, its widths, and how far its content reaches (the boxes of what is inside it). */
	centerView: { overflowX: string; clientWidth: number; scrollWidth: number; reach: Box | null } | null;
	right: GroupFacts | null;
	separator: SeparatorFacts | null;
	/** The waveform band: the names of the buttons inside it and how many `.waveform-zoom` it holds. */
	band: { rect: Box; buttons: string[]; zoomBoxes: number } | null;
	/** `.waveform-zoom` / `.waveform-zoom-name` in the viewer (records). */
	zoomBoxes: number;
	zoomNames: number;
	/** The computed font-size of a probe with `font-size: var(--text-sm)`. */
	textSm: string;
	shortcuts: ShortcutFacts | null;
	visibility: string;
}

/**
 * Everything the judgements read of the visible viewer of `kind`, in one pass. With `theme`, `<html data-theme>` is
 * set to it for the reading and put back before the call returns (as req101's readPlayStyle).
 */
async function readFacts(kind: Kind, theme: 'light' | 'dark' | null = null): Promise<Facts> {
	return browser.execute(
		(sel, zoomNames, t) => {
			const html = document.documentElement;
			const themeBefore = html.getAttribute('data-theme');
			if (t !== null) html.setAttribute('data-theme', t);
			try {
				const box = (el: Element): Box => {
					const r = el.getBoundingClientRect();
					return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
				};
				const visible = (el: Element) => {
					const r = el.getBoundingClientRect();
					return r.width > 0 && r.height > 0;
				};
				const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
				const nameOf = (b: Element) => norm(b.getAttribute('aria-label') ?? b.textContent);
				const describe = (el: Element) => `${el.tagName.toLowerCase()}.${(el.getAttribute('class') ?? '').trim().split(/\s+/).join('.')}`;
				const follows = (a: Node, b: Node) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 && !a.contains(b);
				const buttonFacts = (b: HTMLButtonElement): ButtonFacts => {
					const cs = getComputedStyle(b);
					const name = nameOf(b);
					const labelEl = b.querySelector('.control-label');
					let label: LabelFacts | null = null;
					if (labelEl) {
						const ls = getComputedStyle(labelEl);
						label = {
							text: norm(labelEl.textContent),
							rect: box(labelEl),
							fontSize: ls.fontSize,
							display: ls.display,
							visibility: ls.visibility,
							clip: ls.clip,
							clipPath: ls.clipPath,
							opacity: ls.opacity,
						};
					}
					return {
						name,
						ariaLabel: b.getAttribute('aria-label'),
						title: b.getAttribute('title'),
						cls: b.getAttribute('class') ?? '',
						rect: box(b),
						play: name === 'Play' || name === 'Pause',
						speed: b.classList.contains('speed-button'),
						icons: Array.from(b.querySelectorAll('svg')).map((svg) => {
							const r = svg.getBoundingClientRect();
							const use = svg.querySelector('use');
							return {
								href: use?.getAttribute('href') ?? use?.getAttribute('xlink:href') ?? '',
								width: r.width,
								height: r.height,
								top: r.top,
								bottom: r.bottom,
								attrWidth: svg.getAttribute('width'),
								attrHeight: svg.getAttribute('height'),
							};
						}),
						label,
						minWidth: cs.minWidth,
						radii: [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius],
					};
				};
				const inner = { width: window.innerWidth, height: window.innerHeight };
				const empty: Facts = {
					found: false,
					theme: html.getAttribute('data-theme'),
					inner,
					row: null,
					rowClientWidth: 0,
					rowClass: '',
					content: null,
					columnGap: 0,
					left: null,
					center: null,
					centerView: null,
					right: null,
					separator: null,
					band: null,
					zoomBoxes: 0,
					zoomNames: 0,
					textSm: '',
					shortcuts: null,
					visibility: document.visibilityState,
				};
				const viewer = Array.from(document.querySelectorAll(sel.root)).find(visible);
				if (!viewer) return empty;
				const row = viewer.querySelector<HTMLElement>(sel.row);
				const band = viewer.querySelector(sel.band);
				const groupEl = (cls: string) => (row ? (Array.from(row.children).find((c) => c.classList.contains(cls)) ?? null) : null);
				const buttonsOf = (g: Element) => Array.from(g.querySelectorAll<HTMLButtonElement>('button')).filter((b) => !b.closest('[role="menu"]'));
				const group = (cls: string): GroupFacts | null => {
					const g = groupEl(cls);
					if (!g) return null;
					return { rect: box(g), buttons: buttonsOf(g).map(buttonFacts), hasReadout: g.querySelector(sel.readout) !== null };
				};
				let content: { left: number; right: number } | null = null;
				let columnGap = 0;
				if (row) {
					const cs = getComputedStyle(row);
					const r = row.getBoundingClientRect();
					const n = (v: string) => Number.parseFloat(v) || 0;
					content = { left: r.left + n(cs.borderLeftWidth) + n(cs.paddingLeft), right: r.right - n(cs.borderRightWidth) - n(cs.paddingRight) };
					columnGap = n(cs.columnGap);
				}

				// The centre group: whether it clips its content, and how far that content reaches.
				const centerEl = groupEl('controls-center') as HTMLElement | null;
				let centerView: Facts['centerView'] = null;
				if (centerEl) {
					let reach: Box | null = null;
					for (const inside of Array.from(centerEl.querySelectorAll('*'))) {
						const r = inside.getBoundingClientRect();
						if (r.width === 0 || r.height === 0) continue;
						const left: number = reach ? Math.min(reach.left, r.left) : r.left;
						const top: number = reach ? Math.min(reach.top, r.top) : r.top;
						const right: number = reach ? Math.max(reach.right, r.right) : r.right;
						const bottom: number = reach ? Math.max(reach.bottom, r.bottom) : r.bottom;
						reach = { left, top, right, bottom, width: right - left, height: bottom - top };
					}
					centerView = { overflowX: getComputedStyle(centerEl).overflowX, clientWidth: centerEl.clientWidth, scrollWidth: centerEl.scrollWidth, reach };
				}

				// The separator of the right group.
				const rightEl = groupEl('controls-right');
				let separator: SeparatorFacts | null = null;
				if (rightEl) {
					const seps = Array.from(rightEl.querySelectorAll('.controls-separator'));
					const sep = seps[0];
					if (sep) {
						const cs = getComputedStyle(sep);
						const rightButtons = buttonsOf(rightEl);
						const zoomButtons = rightButtons.filter((b) => zoomNames.includes(nameOf(b)));
						const speedButton = rightButtons.find((b) => b.classList.contains('speed-button')) ?? null;
						separator = {
							count: seps.length,
							tag: sep.tagName.toLowerCase(),
							ariaHidden: sep.getAttribute('aria-hidden'),
							role: sep.getAttribute('role'),
							text: norm(sep.textContent),
							buttons: sep.querySelectorAll('button').length,
							rect: box(sep),
							afterZoom: zoomButtons.length === zoomNames.length && zoomButtons.every((z) => follows(z, sep)),
							beforeSpeed: speedButton !== null && follows(sep, speedButton),
							display: cs.display,
							background: cs.backgroundColor,
							borderLeft: `${cs.borderLeftWidth} ${cs.borderLeftStyle} ${cs.borderLeftColor}`,
						};
					}
				}

				// The shortcut list.
				let shortcuts: ShortcutFacts | null = null;
				const lists = Array.from(viewer.querySelectorAll<HTMLElement>('.media-shortcuts'));
				const list = lists[0];
				if (list) {
					const cs = getComputedStyle(list);
					let hiddenFromReaders = false;
					for (let el: Element | null = list; el; el = el.parentElement) {
						if (el.getAttribute('aria-hidden') === 'true') hiddenFromReaders = true;
					}
					const pieces: ShortcutPiece[] = [];
					const px = (v: string) => Number.parseFloat(v) || 0;
					// The lines the text of `el` stands on (a Range gives one rect per line of text, also inside a block box).
					const textLines = (el: Element): number => {
						const range = document.createRange();
						range.selectNodeContents(el);
						const middles: number[] = [];
						for (const r of Array.from(range.getClientRects())) {
							if (r.width === 0 || r.height === 0) continue;
							const m = (r.top + r.bottom) / 2;
							if (!middles.some((t) => Math.abs(t - m) < r.height / 2)) middles.push(m);
						}
						return middles.length;
					};
					const piece = (what: string, el: Element) => {
						const ps = getComputedStyle(el);
						pieces.push({
							what: `${what} ${norm(el.textContent)}`,
							rect: box(el),
							whiteSpace: ps.whiteSpace,
							lines: Math.max(el.getClientRects().length, textLines(el)),
							fontSize: px(ps.fontSize),
							lineHeight: ps.lineHeight,
							padV: px(ps.paddingTop) + px(ps.paddingBottom) + px(ps.borderTopWidth) + px(ps.borderBottomWidth),
						});
					};
					const groups: ShortcutGroup[] = Array.from(list.querySelectorAll('.media-shortcuts-group')).map((g) => {
						const titleEl = g.querySelector('.media-shortcuts-title');
						if (titleEl) piece('title', titleEl);
						const rows: ShortcutRow[] = Array.from(g.querySelectorAll('.media-shortcuts-item')).map((item) => {
							const kbds = Array.from(item.querySelectorAll('kbd'));
							const rest = Array.from(item.children).filter((c) => c.tagName.toLowerCase() !== 'kbd');
							for (const k of kbds) piece('kbd', k);
							for (const r of rest) piece('text', r);
							return {
								keys: kbds.length > 0 ? kbds.map((k) => norm(k.textContent)).join(' | ') : null,
								kbds: kbds.length,
								action: rest.length > 0 ? norm(rest.map((r) => r.textContent ?? '').join(' ')) : null,
								rect: box(item),
								parts: Array.from(item.children).map((c) => box(c)),
							};
						});
						return { title: titleEl ? norm(titleEl.textContent) : null, titleRect: titleEl ? box(titleEl) : null, rows, rect: box(g) };
					});
					const lr = list.getBoundingClientRect();
					let beyond: ShortcutFacts['beyond'] = null;
					const over = pieces.find((p) => p.rect.right > lr.right + 1);
					if (over) {
						const x = Math.max(over.rect.left + 1, lr.right + 2);
						const y = (over.rect.top + over.rect.bottom) / 2;
						const inViewport = x >= 0 && x < window.innerWidth && y >= 0 && y < window.innerHeight;
						const hit = inViewport ? document.elementFromPoint(x, y) : null;
						beyond = { piece: over.what, x, y, inViewport, hitInsideList: hit !== null && list.contains(hit), hit: hit ? describe(hit) : null };
					}
					const firstKbd = list.querySelector('kbd');
					const ks = firstKbd ? getComputedStyle(firstKbd) : null;
					shortcuts = {
						count: lists.length,
						role: list.getAttribute('role'),
						ariaLabel: list.getAttribute('aria-label'),
						hiddenFromReaders,
						nextSiblingOfRow: row !== null && row.nextElementSibling === list,
						insideRow: row !== null && row.contains(list),
						rect: box(list),
						clientWidth: list.clientWidth,
						scrollWidth: list.scrollWidth,
						display: cs.display,
						visibility: cs.visibility,
						overflowX: cs.overflowX,
						whiteSpace: cs.whiteSpace,
						flexWrap: cs.flexWrap,
						groups,
						pieces,
						beyond,
						kbd: ks ? { background: ks.backgroundColor, color: ks.color, fontSize: ks.fontSize } : null,
					};
				}

				// The resolved --text-sm, as a font-size.
				const probe = document.createElement('span');
				probe.textContent = 'probe';
				probe.style.setProperty('font-size', 'var(--text-sm)');
				viewer.appendChild(probe);
				const textSm = getComputedStyle(probe).fontSize;
				probe.remove();

				return {
					found: true,
					theme: html.getAttribute('data-theme'),
					inner,
					row: row ? box(row) : null,
					rowClientWidth: row?.clientWidth ?? 0,
					rowClass: row?.getAttribute('class') ?? '',
					content,
					columnGap,
					left: group('controls-left'),
					center: group('controls-center'),
					centerView,
					right: group('controls-right'),
					separator,
					band: band ? { rect: box(band), buttons: Array.from(band.querySelectorAll('button')).map(nameOf), zoomBoxes: band.querySelectorAll('.waveform-zoom').length } : null,
					zoomBoxes: viewer.querySelectorAll('.waveform-zoom').length,
					zoomNames: viewer.querySelectorAll('.waveform-zoom-name').length,
					textSm,
					shortcuts,
					visibility: document.visibilityState,
				};
			} finally {
				if (t !== null) {
					if (themeBefore === null) html.removeAttribute('data-theme');
					else html.setAttribute('data-theme', themeBefore);
				}
			}
		},
		{ root: ROOT_SEL[kind], row: ROW_SEL[kind], band: BAND_SEL[kind], readout: READOUT_SEL[kind] },
		ZOOM_NAMES,
		theme,
	) as Promise<Facts>;
}

/** The light reading the waits use: the media element, the window indicator, the left group, the row. */
interface State {
	viewer: boolean;
	media: { paused: boolean; currentTime: number; duration: number; seeking: boolean; src: string } | null;
	indicator: Box | null;
	leftButtons: number;
	rowClientWidth: number;
	hasRow: boolean;
	analysing: boolean;
}
async function readState(kind: Kind): Promise<State> {
	return browser.execute(
		(sel) => {
			const viewer = Array.from(document.querySelectorAll(sel.root)).find((el) => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0);
			if (!viewer) return { viewer: false, media: null, indicator: null, leftButtons: 0, rowClientWidth: 0, hasRow: false, analysing: false };
			const media = viewer.querySelector<HTMLMediaElement>('video, audio');
			const indicator = viewer.querySelector('.seek-window-indicator');
			const row = viewer.querySelector<HTMLElement>(sel.row);
			const ir = indicator?.getBoundingClientRect();
			return {
				viewer: true,
				media: media
					? { paused: media.paused, currentTime: media.currentTime, duration: media.duration, seeking: media.seeking, src: decodeURIComponent(media.currentSrc || media.src || '') }
					: null,
				indicator: ir ? { left: ir.left, top: ir.top, right: ir.right, bottom: ir.bottom, width: ir.width, height: ir.height } : null,
				leftButtons: row ? row.querySelectorAll('.controls-left button').length : 0,
				rowClientWidth: row?.clientWidth ?? 0,
				hasRow: row !== null,
				analysing: viewer.querySelector('.waveform-note') !== null,
			};
		},
		{ root: ROOT_SEL[kind], row: ROW_SEL[kind] },
	) as Promise<State>;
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

/** Count `seeking` events of the visible viewer's media element (installed once per element). */
async function installSeekCounter(kind: Kind): Promise<void> {
	await browser.execute((rootSel) => {
		const viewer = Array.from(document.querySelectorAll(rootSel)).find((el) => el.getBoundingClientRect().width > 0);
		const m = viewer?.querySelector('video, audio') as (HTMLMediaElement & { __gate105?: boolean }) | null | undefined;
		if (!m || m.__gate105) return;
		m.__gate105 = true;
		const w = window as unknown as { __gate105seeking?: number };
		w.__gate105seeking = w.__gate105seeking ?? 0;
		m.addEventListener('seeking', () => {
			w.__gate105seeking = (w.__gate105seeking ?? 0) + 1;
		});
	}, ROOT_SEL[kind]);
}
async function seekingCount(): Promise<number> {
	return browser.execute(() => (window as unknown as { __gate105seeking?: number }).__gate105seeking ?? 0);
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
	await waitFor(() => readState(kind), (c) => c.media !== null && !c.media.seeking && Math.abs(c.media.currentTime - seconds) < SEEK_TOL_S, 8_000);
	await pause(300);
}

async function openMedia(gate: string, name: string, kind: Kind): Promise<void> {
	await clickExplorerRow(uriOf(name));
	const opened = await waitFor(
		() => readState(kind),
		(c) => c.media !== null && c.media.src.split('?')[0]!.endsWith(`/${name}`) && Number.isFinite(c.media.duration) && c.media.duration > 0,
		20_000,
	);
	must(gate, `${name} opens in the ${kind} viewer (a <${kind}> with a duration)`, opened.ok, { media: opened.value.media });
	// The waveform analysis (the zoom needs the band's width and the duration; the band is drawn after it).
	await waitFor(() => readState(kind), (c) => c.viewer && !c.analysing, 30_000);
	await installSeekCounter(kind);
	await pause(400);
}

/** The visible viewer shows `name` (its media element's src ends with the file name); open it when it does not. */
async function ensureOpen(gate: string, name: string, kind: Kind): Promise<void> {
	const c = await readState(kind);
	const current = c.media?.src ?? null;
	if (current === null || !current.split('?')[0]!.endsWith(`/${name}`)) await openMedia(gate, name, kind);
	await installSeekCounter(kind);
}

/** The gate's document of `kind` is open; for the video, its frame index has arrived (the left group has five buttons). */
async function ensureReady(gate: string, kind: Kind): Promise<void> {
	await ensureOpen(gate, FILES[kind], kind);
	if (kind === 'video') {
		const indexed = await waitFor(() => readState('video'), (c) => c.leftButtons === VIDEO_LEFT_COUNT, 30_000, 500);
		must(gate, `the frame index of ${FILES.video} arrived (the left group has ${VIDEO_LEFT_COUNT} buttons)`, indexed.ok, { leftButtons: indexed.value.leftButtons });
	}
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

// --- the window's size (the test app's own window, resized by AX) -------------------------------------

let pid = 0;
let compactWidth: number | null = null;
let originalFrame: Frame | null = null;

/** Resize the app's window until the row of `kind` is `target` px wide (±2); returns the row's width reached. */
async function setRowWidth(gate: string, kind: Kind, target: number): Promise<number> {
	const displays = displayFrames();
	for (let i = 0; i < 5; i++) {
		await waitUnlocked(gate);
		const c = await readState(kind);
		if (!c.hasRow) must(gate, `the ${kind} viewer has its button row (${ROW_SEL[kind]})`, false);
		const width = c.rowClientWidth;
		if (Math.abs(width - target) <= 2) return width;
		const f = axFrame(pid);
		if (!f) environment(gate, 'the test app has no main window among its AX windows to resize', { windows: axWindowsForReport(pid) });
		const w = Math.round(f.w + (target - width));
		let x = f.x;
		const d = displayOf(f, displays);
		if (d) {
			if (w > d.w) environment(gate, `the display (${d.w} pt wide) cannot hold a window wide enough for a ${target} px row (${w} pt)`, { display: d, frame: f });
			if (x + w > d.x + d.w) x = Math.max(d.x, d.x + d.w - w);
		}
		try {
			setMainFrame(pid, { x, y: f.y, w, h: f.h });
		} catch (e) {
			environment(gate, `axtool could not resize the test app's window: ${String(e)}`);
		}
		await pause(800);
	}
	return (await readState(kind)).rowClientWidth;
}

/** The row at the border + 40 px (wider than the border: the labels are shown). */
async function makeWide(gate: string, kind: Kind): Promise<number> {
	if (compactWidth === null) return (await readState(kind)).rowClientWidth;
	const got = await setRowWidth(gate, kind, compactWidth + WIDTH_MARGIN_PX);
	if (!(got > compactWidth)) environment(gate, `the ${kind} row could not be made wider than ${compactWidth} px (it is ${got} px)`);
	await pause(400);
	return got;
}
/** The row at the border − 40 px (compact: the labels are hidden). */
async function makeNarrow(gate: string, kind: Kind): Promise<number> {
	if (compactWidth === null) environment(gate, 'MEDIA_CONTROLS_COMPACT_WIDTH_PX could not be read, so the narrow row cannot be made');
	const got = await setRowWidth(gate, kind, compactWidth - WIDTH_MARGIN_PX);
	if (!(got > 0 && got < compactWidth)) environment(gate, `the ${kind} row could not be made narrower than ${compactWidth} px (it is ${got} px)`);
	await pause(400);
	return got;
}

/**
 * The row at the width of the mock's narrow pane (596 px) — far below the border: the three groups of the video row
 * no longer fit side by side there, and the shortcut list is wider than the row. The window is narrowed as for
 * `makeNarrow` (axtool setframe, pid-pinned; the sidebars as the run has them); a row that cannot be made that narrow
 * is `environment`.
 */
async function makeVeryNarrow(gate: string, kind: Kind): Promise<number> {
	const got = await setRowWidth(gate, kind, VERY_NARROW_ROW_PX);
	if (!(got > 0 && Math.abs(got - VERY_NARROW_ROW_PX) <= VERY_NARROW_TOL_PX)) {
		environment(gate, `the ${kind} row could not be made ${VERY_NARROW_ROW_PX} px wide (it is ${got} px): the window, its sidebars or the display do not allow it`, {
			frame: axFrame(pid),
			displays: displayFrames(),
		});
	}
	await pause(400);
	return got;
}

/** Resize the app's window (its bottom edge) until its inner height is `target` px (±3); returns the inner height reached. */
async function setInnerHeight(gate: string, target: number): Promise<number> {
	const displays = displayFrames();
	for (let i = 0; i < 5; i++) {
		await waitUnlocked(gate);
		const inner = await browser.execute(() => window.innerHeight);
		if (Math.abs(inner - target) <= 3) return inner;
		const f = axFrame(pid);
		if (!f) environment(gate, 'the test app has no main window among its AX windows to resize', { windows: axWindowsForReport(pid) });
		const h = Math.round(f.h + (target - inner));
		let y = f.y;
		const d = displayOf(f, displays);
		if (d) {
			if (h > d.h) environment(gate, `the display (${d.h} pt high) cannot hold a window with an inner height of ${target} px (${h} pt)`, { display: d, frame: f });
			if (y + h > d.y + d.h) y = Math.max(d.y, d.y + d.h - h);
		}
		try {
			setMainFrame(pid, { x: f.x, y, w: f.w, h });
		} catch (e) {
			environment(gate, `axtool could not resize the test app's window: ${String(e)}`);
		}
		await pause(800);
	}
	return browser.execute(() => window.innerHeight);
}

/** Make the window's inner height at least `minInner` px (the window grows downwards, or moves up to fit its display). */
async function ensureWindowTall(gate: string, minInner: number): Promise<number> {
	const displays = displayFrames();
	for (let i = 0; i < 4; i++) {
		await waitUnlocked(gate);
		const inner = await browser.execute(() => window.innerHeight);
		if (inner >= minInner) return inner;
		const f = axFrame(pid);
		if (!f) environment(gate, 'the test app has no main window among its AX windows to resize', { windows: axWindowsForReport(pid) });
		const h = Math.round(f.h + (minInner - inner) + 20);
		let y = f.y;
		const d = displayOf(f, displays);
		if (d) {
			if (h > d.h) environment(gate, `the display (${d.h} pt high) cannot hold a window with an inner height of ${minInner} px (${h} pt)`, { display: d, frame: f });
			if (y + h > d.y + d.h) y = Math.max(d.y, d.y + d.h - h);
		}
		try {
			setMainFrame(pid, { x: f.x, y, w: f.w, h });
		} catch (e) {
			environment(gate, `axtool could not resize the test app's window: ${String(e)}`);
		}
		await pause(800);
	}
	const inner = await browser.execute(() => window.innerHeight);
	if (!(inner >= minInner)) environment(gate, `the window's inner height could not be made ${minInner} px (it is ${inner} px)`);
	return inner;
}

// --- judgements shared by video and audio ------------------------------------------------------------

function labelShown(l: LabelFacts | null): boolean {
	if (!l) return false;
	return l.display !== 'none' && l.visibility === 'visible' && Number(l.opacity) > 0 && l.rect.width > 4 && l.rect.height > 4 && (l.clip === 'auto' || l.clip === '') && (l.clipPath === 'none' || l.clipPath === '');
}

/** Every corner at least half round: `50%` or more, or a length of at least half the smaller side. */
function roundCorners(radii: string[], rect: Box): boolean {
	const half = Math.min(rect.width, rect.height) / 2;
	return (
		radii.length === 4 &&
		radii.every((v) => {
			const first = v.trim().split(/\s+/)[0] ?? '';
			const n = Number.parseFloat(first);
			if (!Number.isFinite(n)) return false;
			return first.endsWith('%') ? n >= 50 : n >= half - 0.5;
		})
	);
}

const sideButtons = (f: Facts): ButtonFacts[] => [...(f.left?.buttons ?? []), ...(f.right?.buttons ?? [])];
const iconsOf = (list: ButtonFacts[]) => list.map((b) => ({ name: b.name, icons: b.icons.map((i) => ({ href: i.href, width: r3(i.width), height: r3(i.height), attr: [i.attrWidth, i.attrHeight] })) }));

/** AC-105-1: the sizes of D 案, by getBoundingClientRect and computed style. */
function judgeSizes(gate: string, f: Facts, when: string, wide: boolean): void {
	const buttons = sideButtons(f);
	if (!f.left || !f.right || buttons.length === 0) {
		judge(gate, `${when}: the left and right groups with their buttons are on screen`, false, { left: f.left !== null, right: f.right !== null });
		return;
	}
	const play = f.left.buttons.find((b) => b.play) ?? null;
	const plain = buttons.filter((b) => !b.play && !b.speed);
	const sized = (b: ButtonFacts, px: number) => b.icons.length > 0 && b.icons.every((i) => near(i.width, px) && near(i.height, px));
	judge(
		gate,
		`${when}: every icon of the left and right groups is ${ICON_PX} px × ${ICON_PX} px (the play icon and the speed button's chevron are read apart)`,
		plain.length > 0 && plain.every((b) => sized(b, ICON_PX)),
		{ buttons: iconsOf(plain) },
	);
	judge(gate, `${when}: the play icon is ${PLAY_ICON_PX} px × ${PLAY_ICON_PX} px`, play !== null && sized(play, PLAY_ICON_PX), { play: play ? iconsOf([play])[0] : null });
	judge(
		gate,
		`${when}: the round play button is ${BOX_PX} px × ${BOX_PX} px with round corners (every radius ≥ 50 % or half its side)`,
		play !== null && near(play.rect.width, BOX_PX) && near(play.rect.height, BOX_PX) && roundCorners(play.radii, play.rect),
		{ play: play ? { width: r3(play.rect.width), height: r3(play.rect.height), radii: play.radii } : null },
	);
	judge(gate, `${when}: every button of the left and right groups is ${BOX_PX} px high`, buttons.every((b) => near(b.rect.height, BOX_PX)), { heights: buttons.map((b) => [b.name, r3(b.rect.height)]) });
	const labels = buttons.map((b) => ({ name: b.name, text: b.label?.text ?? null, fontSize: b.label?.fontSize ?? null }));
	if (wide) {
		judge(
			gate,
			`${when}: every .control-label has font-size ${LABEL_FONT_PX} px, the resolved --text-sm`,
			labels.length > 0 && labels.every((l) => l.fontSize !== null && near(Number.parseFloat(l.fontSize), LABEL_FONT_PX, 0.01)) && near(Number.parseFloat(f.textSm), LABEL_FONT_PX, 0.01),
			{ labels, textSm: f.textSm },
		);
	} else {
		fact(gate, `${when}: the hidden labels' font-size (a record; the visible labels are judged when wide)`, { labels, textSm: f.textSm });
	}
	const speed = f.right.buttons.find((b) => b.speed) ?? null;
	fact(gate, `${when}: records — the speed button's chevron, the buttons' widths and computed min-widths`, {
		chevron: speed ? iconsOf([speed])[0] : null,
		widths: buttons.map((b) => [b.name, r3(b.rect.width), b.minWidth]),
		theme: f.theme,
	});
}

/** AC-105-2: the right group's order, the separator, nothing of the zoom left in the waveform band. */
function judgeRightGroup(gate: string, kind: Kind, f: Facts, when: string): void {
	const right = f.right ? f.right.buttons.map((b) => (b.speed ? 'speed' : b.name)) : null;
	judge(gate, `${when}: the right group's buttons are ${ZOOM_NAMES.join(', ')}, the speed button, Mute in that order`, same(right, RIGHT), { right, names: f.right?.buttons.map((b) => b.name) ?? null });
	const s = f.separator;
	judge(
		gate,
		`${when}: one separator (.controls-separator) is in the right group, aria-hidden="true", not a button and without text`,
		s !== null && s.count === 1 && s.ariaHidden === 'true' && s.tag !== 'button' && s.role !== 'button' && s.buttons === 0 && s.text === '',
		{ separator: s },
	);
	judge(gate, `${when}: the separator comes after the three zoom buttons and before the speed button (document order)`, s !== null && s.afterZoom && s.beforeSpeed, { separator: s ? { afterZoom: s.afterZoom, beforeSpeed: s.beforeSpeed } : null });
	const reset = f.right?.buttons.find((b) => b.name === 'Reset Waveform Zoom') ?? null;
	const speed = f.right?.buttons.find((b) => b.speed) ?? null;
	judge(
		gate,
		`${when}: the separator is drawn (it takes space) between Reset Waveform Zoom's right edge and the speed button's left edge`,
		s !== null && reset !== null && speed !== null && s.rect.width > 0 && s.rect.height > 0 && reset.rect.right <= s.rect.left + 1 && s.rect.right <= speed.rect.left + 1,
		{ reset: reset?.rect ?? null, separator: s?.rect ?? null, speed: speed?.rect ?? null, display: s?.display ?? null, background: s?.background ?? null, borderLeft: s?.borderLeft ?? null },
	);
	judge(gate, `${when}: the waveform band (${BAND_SEL[kind]}) holds no button and no .waveform-zoom`, f.band !== null && f.band.buttons.length === 0 && f.band.zoomBoxes === 0, { band: f.band });
	fact(gate, `${when}: records — .waveform-zoom / .waveform-zoom-name elements in the viewer`, { zoomBoxes: f.zoomBoxes, zoomNames: f.zoomNames });
}

/** AC-105-3: the texts under the three zoom buttons and the room between them. */
function judgeZoomLabels(gate: string, f: Facts, when: string): void {
	const zoom = ZOOM_NAMES.map((n) => f.right?.buttons.find((b) => b.name === n) ?? null);
	const labels = zoom.map((b) => b?.label ?? null);
	// "Under": the text's top is at or below the bottom of its button's icon.
	const under = zoom.map((b) => (b && b.label && b.icons.length > 0 ? b.label.rect.top >= Math.max(...b.icons.map((i) => i.bottom)) - 1 : false));
	judge(
		gate,
		`${when}: under the icons of the three zoom buttons stand the visible texts ${ZOOM_LABELS.join(', ')}`,
		same(labels.map((l) => l?.text ?? null), ZOOM_LABELS) && labels.every((l) => labelShown(l)) && under.every(Boolean),
		{
			labels: labels.map((l) => (l ? { text: l.text, rect: l.rect, display: l.display, visibility: l.visibility, clip: l.clip } : null)),
			under,
			iconBottoms: zoom.map((b) => (b ? b.icons.map((i) => r3(i.bottom)) : null)),
		},
	);
	const gaps: Array<number | null> = [];
	for (let i = 0; i + 1 < labels.length; i++) {
		const a = labels[i];
		const b = labels[i + 1];
		gaps.push(a && b ? b.rect.left - a.rect.right : null);
	}
	const shown = gaps.map((g) => (g === null ? null : r3(g)));
	judge(gate, `${when}: the boxes of neighbouring texts (Zoom In | Zoom Out | Fit All) do not overlap`, gaps.length === 2 && gaps.every((g) => g !== null && g >= 0), { gaps: shown });
	judge(gate, `${when}: the boxes of neighbouring texts are at least ${LABEL_GAP_MIN_PX} px apart`, gaps.length === 2 && gaps.every((g) => g !== null && g >= LABEL_GAP_MIN_PX - GAP_EPS_PX), { gaps: shown });
	const speedLabel = f.right?.buttons.find((b) => b.speed)?.label ?? null;
	const fit = labels[2] ?? null;
	fact(gate, `${when}: records — the zoom buttons' boxes and the room between Fit All and Speed`, {
		boxes: zoom.map((b) => (b ? [b.name, r3(b.rect.left), r3(b.rect.right), r3(b.rect.width)] : null)),
		fitToSpeed: fit && speedLabel ? r3(speedLabel.rect.left - fit.rect.right) : null,
	});
}

/** AC-105-6: the list of keyboard shortcuts right under the row. */
function judgeShortcuts(gate: string, kind: Kind, f: Facts, expected: ExpectedGroup[], when: string): void {
	const s = f.shortcuts;
	if (!s) {
		judge(gate, `${when}: the list of keyboard shortcuts (.media-shortcuts) is in the ${kind} viewer`, false, { rowClass: f.rowClass });
		return;
	}
	judge(gate, `${when}: one .media-shortcuts with role="group" and aria-label="Keyboard Shortcuts"`, s.count === 1 && s.role === 'group' && s.ariaLabel === 'Keyboard Shortcuts', { count: s.count, role: s.role, ariaLabel: s.ariaLabel });
	judge(gate, `${when}: the list is read out (no aria-hidden="true" on it or on an ancestor)`, !s.hiddenFromReaders, { hiddenFromReaders: s.hiddenFromReaders });
	judge(
		gate,
		`${when}: the list is right under the row — the row's next element sibling, not inside the row, below the row's box, on screen`,
		s.nextSiblingOfRow && !s.insideRow && f.row !== null && s.rect.top >= f.row.bottom - 1 && s.rect.width > 0 && s.rect.height > 0 && s.display !== 'none' && s.visibility === 'visible',
		{ nextSiblingOfRow: s.nextSiblingOfRow, insideRow: s.insideRow, row: f.row, list: s.rect, display: s.display, visibility: s.visibility },
	);
	const titles = s.groups.map((g) => g.title);
	judge(gate, `${when}: the group titles are ${expected.map((g) => g.title).join(', ')} in that order`, same(titles, expected.map((g) => g.title)), { titles });
	for (const want of expected) {
		const got = s.groups.find((g) => g.title === want.title) ?? null;
		const rows = got ? got.rows.map((r) => [r.keys, r.action]) : null;
		judge(
			gate,
			`${when}: ${want.title} — ${want.rows.map(([k, a]) => `[${k}] ${a}`).join(' ・ ')} (one <kbd> and its text per row)`,
			got !== null && same(rows, want.rows) && got.rows.every((r) => r.kbds === 1),
			{ rows, kbds: got ? got.rows.map((r) => r.kbds) : null },
		);
	}
	const labelLow = Math.max(...sideButtons(f).map((b) => (b.label ? b.label.rect.bottom : Number.NEGATIVE_INFINITY)));
	fact(gate, `${when}: records — the list's place and its key style`, { list: s.rect, rowBottom: f.row?.bottom ?? null, lowestLabelBottom: Number.isFinite(labelLow) ? r3(labelLow) : null, kbd: s.kbd, theme: f.theme });
}

/** AC-105-6: the numbers shown are the constants the keys are bound with (read from the source). */
function judgeShortcutNumbers(gate: string, kind: Kind, f: Facts): void {
	const rowsOf = (title: string) => f.shortcuts?.groups.find((g) => g.title === title)?.rows ?? [];
	const numberIn = (rows: ShortcutRow[], keys: string, pattern: RegExp): number | null => {
		const m = pattern.exec(rows.find((r) => r.keys === keys)?.action ?? '');
		return m ? Number(m[1]) : null;
	};
	if (kind === 'video') {
		const large = readSourceNumber(VIDEO_FRAME_SRC, 'LARGE_FRAME_STEP');
		const shown = numberIn(rowsOf('Frame Step'), 'Shift + ← / →', /^(\d+) frames back \/ forward$/);
		judge(gate, 'the number of frames in "Shift + ← / →" is LARGE_FRAME_STEP of src/lib/video-frame.ts', large.value !== null && shown === large.value, { shown, source: large });
	} else {
		const coarse = readSourceNumber(MEDIA_SHORTCUTS_SRC, 'COARSE_STEP_SECONDS');
		const fine = readSourceNumber(MEDIA_SHORTCUTS_SRC, 'FINE_STEP_SECONDS');
		const seek = rowsOf('Seek');
		const shownCoarse = numberIn(seek, '← / →', /^(\d+(?:\.\d+)?) s back \/ forward$/);
		const shownFine = numberIn(seek, 'Shift + ← / →', /^(\d+(?:\.\d+)?) s back \/ forward$/);
		judge(gate, 'the seconds in "← / →" are COARSE_STEP_SECONDS of src/lib/media-shortcuts.ts', coarse.value !== null && shownCoarse === coarse.value, { shown: shownCoarse, source: coarse });
		judge(gate, 'the seconds in "Shift + ← / →" are FINE_STEP_SECONDS of src/lib/media-shortcuts.ts', fine.value !== null && shownFine === fine.value, { shown: shownFine, source: fine });
	}
}

/** The height of one line of a piece: its computed line-height, and never less than 1.2 × its font-size (`normal`). */
const lineOf = (p: ShortcutPiece) => Math.max(Number.parseFloat(p.lineHeight) || 0, p.fontSize * 1.2);
/** One line high: the box (padding and border apart) is under this many lines — between one line and two. */
const ONE_LINE_MAX = 1.75;
/** A one-line box: it does not wrap, neither it nor its text is broken into lines, and it is one line high. */
const oneLineBox = (p: ShortcutPiece) => p.whiteSpace === 'nowrap' && p.lines === 1 && p.rect.height > 0 && p.fontSize > 0 && p.rect.height - p.padV < ONE_LINE_MAX * lineOf(p);
const middle = (b: Box) => (b.top + b.bottom) / 2;
/** On one line: the vertical middles are less than half the smaller box's height apart (a baseline shift is not a new line). */
const onOneLine = (a: Box, b: Box) => Math.abs(middle(a) - middle(b)) < Math.min(a.height, b.height) / 2;
/** `b` follows `a` on the same line, to its right. */
const afterOnLine = (a: Box, b: Box) => onOneLine(a, b) && b.left >= a.right - 1;
/** `b` stands on a line below `a`. */
const belowLine = (a: Box, b: Box) => !onOneLine(a, b) && middle(b) > middle(a);

/**
 * AC-105-7: nothing wraps. The agreed form (the mock's `.sc` / `.sg`) puts the groups in one line and, inside a group,
 * the title above its rows — so 「折り返さない」 is: no title, key or text breaks into two lines, no row puts its text
 * under its key, and no group goes down to a second line. Rows stacked under their title are not a wrap.
 */
function judgeNoWrap(gate: string, s: ShortcutFacts, when: string): void {
	const broken = s.pieces.filter((p) => !oneLineBox(p));
	judge(
		gate,
		`${when}: nothing in the list wraps — every title, key and text is a one-line box (white-space: nowrap, not broken into lines, one line high)`,
		s.pieces.length > 0 && broken.length === 0,
		{
			broken: broken.map((p) => ({ what: p.what, whiteSpace: p.whiteSpace, lines: p.lines, height: r3(p.rect.height), padV: r3(p.padV), line: r3(lineOf(p)) })),
			pieces: s.pieces.length,
			listWhiteSpace: s.whiteSpace,
			listFlexWrap: s.flexWrap,
		},
	);
	const rows = s.groups.flatMap((g) => g.rows.map((r) => ({ group: g.title, keys: r.keys, parts: r.parts })));
	const rowOnOneLine = (parts: Box[]) => parts.length > 0 && parts.every((b, i) => i === 0 || afterOnLine(parts[i - 1]!, b));
	judge(
		gate,
		`${when}: nothing in the list wraps — every row keeps its key and its text on one line (the text right of the key)`,
		rows.length > 0 && rows.every((r) => rowOnOneLine(r.parts)),
		{ split: rows.filter((r) => !rowOnOneLine(r.parts)).map((r) => ({ group: r.group, keys: r.keys, parts: r.parts })), rows: rows.length },
	);
	const tops = s.groups.map((g) => g.rect.top);
	const level = s.groups.length > 0 && Math.max(...tops) - Math.min(...tops) <= 1;
	const leftToRight = s.groups.every((g, i) => i === 0 || g.rect.left >= s.groups[i - 1]!.rect.right - 1);
	judge(
		gate,
		`${when}: nothing in the list wraps — the groups stand side by side on one line (their tops level, each group's left edge at or right of the one before's right edge)`,
		level && leftToRight && s.groups.every((g) => g.rect.width > 0 && g.rect.height > 0),
		{ level, leftToRight, groups: s.groups.map((g) => [g.title, r3(g.rect.left), r3(g.rect.right), r3(g.rect.top), r3(g.rect.bottom)]) },
	);
	// Inside a group: the title, then the rows, each below the one before or after it on the same line.
	const sequence = (g: ShortcutGroup) => [...(g.titleRect ? [g.titleRect] : []), ...g.rows.map((r) => r.rect)];
	const inOrder = (g: ShortcutGroup) => {
		const seq = sequence(g);
		return g.titleRect !== null && g.rows.length > 0 && seq.every((b, i) => i === 0 || belowLine(seq[i - 1]!, b) || afterOnLine(seq[i - 1]!, b));
	};
	const formOf = (g: ShortcutGroup) => {
		const seq = sequence(g);
		const steps = seq.slice(1).map((b, i) => (belowLine(seq[i]!, b) ? 'below' : afterOnLine(seq[i]!, b) ? 'after' : 'out of order'));
		return { title: g.title, steps, boxes: seq.map((b) => [r3(b.left), r3(b.right), r3(b.top), r3(b.bottom)]) };
	};
	judge(
		gate,
		`${when}: nothing in the list wraps — inside every group the title comes first and the rows follow in the document's order, each below the one before or after it on the same line (a title above its stacked rows is the agreed form)`,
		s.groups.length > 0 && s.groups.every(inOrder),
		{ groups: s.groups.map(formOf) },
	);
}

/** AC-105-8: the centre in the middle, no overlap, nothing pushed out of the row. */
function judgePlaces(gate: string, f: Facts, when: string): void {
	if (!(f.left && f.center && f.right && f.content && f.row)) {
		judge(gate, `${when}: the row, its content box and all three groups are on screen`, false, { row: f.row, left: f.left !== null, center: f.center !== null, right: f.right !== null });
		return;
	}
	const row = f.row;
	const mid = (f.content.left + f.content.right) / 2;
	const cMid = (f.center.rect.left + f.center.rect.right) / 2;
	const place = { row, content: f.content, left: f.left.rect, center: f.center.rect, right: f.right.rect, rowClass: f.rowClass };
	judge(gate, `${when}: the centre group (the position readout) has its middle on the row's middle (±${POS_TOL_PX} px)`, f.center.hasReadout && Math.abs(cMid - mid) <= POS_TOL_PX, { ...place, hasReadout: f.center.hasReadout, offset: r3(cMid - mid) });
	judge(gate, `${when}: the groups do not overlap (left ≤ centre ≤ right)`, f.left.rect.right <= f.center.rect.left + 1 && f.center.rect.right <= f.right.rect.left + 1, place);
	const buttons = sideButtons(f);
	judge(
		gate,
		`${when}: every button of the left and right groups lies inside the row (nothing pushed out)`,
		buttons.length > 0 && buttons.every((b) => b.rect.left >= row.left - 1 && b.rect.right <= row.right + 1 && b.rect.top >= row.top - 1 && b.rect.bottom <= row.bottom + 1),
		{ row, buttons: buttons.map((b) => [b.name, r3(b.rect.left), r3(b.rect.right), r3(b.rect.top), r3(b.rect.bottom)]) },
	);
}

/** The width the three groups need side by side: the buttons of the left and of the right group from edge to edge, the centre's whole content, the two gaps. */
function fitWidth(f: Facts): { fit: number; centre: number } | null {
	if (!(f.left && f.center && f.right)) return null;
	const extent = (g: GroupFacts) => (g.buttons.length > 0 ? Math.max(...g.buttons.map((b) => b.rect.right)) - Math.min(...g.buttons.map((b) => b.rect.left)) : 0);
	const centre = Math.max(f.center.rect.width, f.centerView?.scrollWidth ?? 0);
	return { fit: extent(f.left) + centre + extent(f.right) + 2 * f.columnGap, centre };
}

/**
 * Decision D1 (AC-105-8 where the three groups do not fit side by side): the centre group — the position readout,
 * nothing to press — gives way first and may be cut; the buttons of the left and right groups stay inside the row.
 * The centre's place (±4 px) is not judged here: it is a record.
 */
function judgeSqueezed(gate: string, f: Facts, when: string): void {
	if (!(f.left && f.center && f.right && f.content && f.row)) {
		judge(gate, `${when}: the row, its content box and all three groups are on screen`, false, { row: f.row, left: f.left !== null, center: f.center !== null, right: f.right !== null });
		return;
	}
	const row = f.row;
	const buttons = sideButtons(f);
	judge(
		gate,
		`${when}: every button of the left and right groups lies inside the row (nothing pushed out)`,
		buttons.length > 0 && buttons.every((b) => b.rect.width > 0 && b.rect.left >= row.left - 1 && b.rect.right <= row.right + 1 && b.rect.top >= row.top - 1 && b.rect.bottom <= row.bottom + 1),
		{ row, buttons: buttons.map((b) => [b.name, r3(b.rect.left), r3(b.rect.right), r3(b.rect.top), r3(b.rect.bottom)]) },
	);
	const place = { row, content: f.content, left: f.left.rect, center: f.center.rect, right: f.right.rect, rowClass: f.rowClass };
	judge(gate, `${when}: the groups do not overlap (left ≤ centre ≤ right)`, f.left.rect.right <= f.center.rect.left + 1 && f.center.rect.right <= f.right.rect.left + 1, place);
	// What is shown of the centre group: its own box where it clips its content, else as far as its content reaches.
	const view = f.centerView;
	const clips = view !== null && ['hidden', 'clip'].includes(view.overflowX);
	const reach = view?.reach ?? null;
	const shown = clips || reach === null ? { left: f.center.rect.left, right: f.center.rect.right } : { left: Math.min(f.center.rect.left, reach.left), right: Math.max(f.center.rect.right, reach.right) };
	// The inner edges of the side groups: their boxes, and their buttons where those reach further.
	const leftEdge = Math.max(f.left.rect.right, ...f.left.buttons.map((b) => b.rect.right));
	const rightEdge = Math.min(f.right.rect.left, ...f.right.buttons.map((b) => b.rect.left));
	judge(
		gate,
		`${when}: what is shown of the centre group (its box where it clips its content, else as far as its content reaches) does not overlap the left or the right group or their buttons`,
		shown.left >= leftEdge - 1 && shown.right <= rightEdge + 1,
		{ shown: { left: r3(shown.left), right: r3(shown.right) }, leftEdge: r3(leftEdge), rightEdge: r3(rightEdge), centerView: view, ...place },
	);
	const mid = (f.content.left + f.content.right) / 2;
	const cMid = (f.center.rect.left + f.center.rect.right) / 2;
	fact(gate, `${when}: records — the centre's offset from the row's middle (not judged at this width: decision D1) and whether its content is cut`, {
		offset: r3(cMid - mid),
		centreWidth: r3(f.center.rect.width),
		centreContent: view?.scrollWidth ?? null,
		cut: view !== null && view.scrollWidth > view.clientWidth,
		fit: fitWidth(f),
		columnGap: f.columnGap,
	});
}

// --- the gates ---------------------------------------------------------------------------------------

async function factsOrStop(gate: string, kind: Kind, theme: 'light' | 'dark' | null = null): Promise<Facts> {
	const f = await readFacts(kind, theme);
	must(gate, `the ${kind} viewer and its button row (${ROW_SEL[kind]}) are on screen`, f.found && f.row !== null, { found: f.found, row: f.row });
	return f;
}

/** V1 / A1 — AC-105-1. */
async function gateSizes(gate: string, kind: Kind): Promise<void> {
	await ensureReady(gate, kind);
	const wideWidth = await makeWide(gate, kind);
	for (const theme of ['light', 'dark'] as const) {
		judgeSizes(gate, await factsOrStop(gate, kind, theme), `wide (${wideWidth} px), ${theme}`, true);
	}
	try {
		const narrowWidth = await makeNarrow(gate, kind);
		for (const theme of ['light', 'dark'] as const) {
			judgeSizes(gate, await factsOrStop(gate, kind, theme), `narrow (${narrowWidth} px), ${theme}`, false);
		}
	} finally {
		await makeWide(gate, kind).catch(() => undefined);
	}
}

/** V2 / A2 — AC-105-2. */
async function gateRightGroup(gate: string, kind: Kind): Promise<void> {
	await ensureReady(gate, kind);
	const wideWidth = await makeWide(gate, kind);
	judgeRightGroup(gate, kind, await factsOrStop(gate, kind), `wide (${wideWidth} px)`);
	try {
		const narrowWidth = await makeNarrow(gate, kind);
		judgeRightGroup(gate, kind, await factsOrStop(gate, kind), `narrow (${narrowWidth} px)`);
	} finally {
		await makeWide(gate, kind).catch(() => undefined);
	}
}

/** V3 / A3 — AC-105-3. */
async function gateZoomLabels(gate: string, kind: Kind): Promise<void> {
	await ensureReady(gate, kind);
	const wideWidth = await makeWide(gate, kind);
	judgeZoomLabels(gate, await factsOrStop(gate, kind), `wide (${wideWidth} px)`);
}

/** V4 / A4 — AC-105-4: names and titles as before; ×2, ÷2 and the whole by real clicks; no seek. */
async function gateZoomClicks(gate: string, kind: Kind): Promise<void> {
	await ensureReady(gate, kind);
	await makeWide(gate, kind);
	const f = await factsOrStop(gate, kind);
	const zoom = ZOOM_NAMES.map((n) => f.right?.buttons.find((b) => b.name === n) ?? null);
	judge(
		gate,
		`the three zoom buttons keep their aria-labels and titles (${ZOOM_TITLES.join(' / ')})`,
		same(zoom.map((b) => (b ? [b.ariaLabel, b.title] : null)), ZOOM_NAMES.map((n, i) => [n, ZOOM_TITLES[i]])),
		{ buttons: zoom.map((b) => (b ? { ariaLabel: b.ariaLabel, title: b.title } : null)) },
	);

	await seekTo(kind, 3);
	await installSeekCounter(kind);
	const start = await readState(kind);
	must(gate, 'the setup put the paused position at 3 s', start.media !== null && start.media.paused && Math.abs(start.media.currentTime - 3) < SEEK_TOL_S, { media: start.media });
	const t0 = start.media!.currentTime;
	const seeks0 = await seekingCount();
	judge(gate, 'before: zoom 1 — no window indicator on the seek bar', start.indicator === null, { indicator: start.indicator });

	await realPress(gate, pid, kind, 'Zoom In Waveform');
	const in1 = await waitFor(() => readState(kind), (c) => c.indicator !== null, 3_000);
	const w1 = in1.value.indicator?.width ?? 0;
	judge(gate, 'Zoom In Waveform (real click) zooms in: the window indicator appears', in1.ok && w1 > 0, { indicator: in1.value.indicator });
	await realPress(gate, pid, kind, 'Zoom In Waveform');
	const in2 = await waitFor(() => readState(kind), (c) => c.indicator !== null && Math.abs(c.indicator.width - w1 / 2) <= 2, 3_000);
	judge(gate, 'a second Zoom In Waveform halves the window (×2)', in1.ok && in2.ok, { w1: r3(w1), w2: r3(in2.value.indicator?.width ?? 0) });
	await realPress(gate, pid, kind, 'Zoom Out Waveform');
	const out1 = await waitFor(() => readState(kind), (c) => c.indicator !== null && Math.abs(c.indicator.width - w1) <= 2, 3_000);
	judge(gate, 'Zoom Out Waveform (real click) doubles the window back (÷2)', in1.ok && out1.ok, { w1: r3(w1), w: r3(out1.value.indicator?.width ?? 0) });
	await realPress(gate, pid, kind, 'Zoom Out Waveform');
	const out2 = await waitFor(() => readState(kind), (c) => c.indicator === null, 3_000);
	judge(gate, 'a second Zoom Out Waveform is back at the whole (no indicator): one Zoom In was ×2, one Zoom Out is ÷2', out2.ok, { indicator: out2.value.indicator });
	await realPress(gate, pid, kind, 'Zoom In Waveform');
	const in3 = await waitFor(() => readState(kind), (c) => c.indicator !== null && Math.abs(c.indicator.width - w1) <= 2, 3_000);
	judge(gate, 'Zoom In Waveform again: the window indicator is back at the same width', in1.ok && in3.ok, { w1: r3(w1), w: r3(in3.value.indicator?.width ?? 0) });
	await realPress(gate, pid, kind, 'Reset Waveform Zoom');
	const reset = await waitFor(() => readState(kind), (c) => c.indicator === null, 3_000);
	judge(gate, 'Reset Waveform Zoom (real click) goes back to the whole (no indicator)', reset.ok, { indicator: reset.value.indicator });
	await pause(300);
	const end = await readState(kind);
	const seeks = (await seekingCount()) - seeks0;
	judge(gate, 'none of the six zoom clicks seeked (no `seeking` event, the position unchanged)', seeks === 0 && end.media !== null && Math.abs(end.media.currentTime - t0) < 0.002, { seeks, before: t0, after: end.media?.currentTime ?? null });
}

interface SpectrumFacts {
	found: boolean;
	rectHeight: number;
	styleHeight: string;
	innerHeight: number;
	savedHeight: string | null;
	savedShown: string | null;
}
async function readSpectrum(kind: Kind): Promise<SpectrumFacts> {
	return browser.execute(
		(rootSel, bandSel, heightKey, shownKey) => {
			const get = (k: string) => {
				try {
					return localStorage.getItem(k);
				} catch {
					return null;
				}
			};
			const viewer = Array.from(document.querySelectorAll(rootSel)).find((el) => el.getBoundingClientRect().width > 0);
			const band = viewer?.querySelector<HTMLElement>(bandSel) ?? null;
			return {
				found: band !== null,
				rectHeight: band ? band.getBoundingClientRect().height : 0,
				styleHeight: band ? band.style.height : '',
				innerHeight: window.innerHeight,
				savedHeight: get(heightKey),
				savedShown: get(shownKey),
			};
		},
		ROOT_SEL[kind],
		SPECTRUM,
		SPECTRUM_HEIGHT_KEY,
		SPECTRUM_SHOWN_KEY,
	) as Promise<SpectrumFacts>;
}

/** The saved band height of the test app's own WebKit store (the throwaway home): set it, or remove it with null. */
async function setSavedSpectrumHeight(value: string | null): Promise<void> {
	await restoreStorage({ [SPECTRUM_HEIGHT_KEY]: value });
}

async function viewerCount(kind: Kind): Promise<number> {
	return browser.execute((sel) => document.querySelectorAll(sel).length, ROOT_SEL[kind]);
}

/**
 * Mount the viewer of `kind` afresh (it reads the saved height when it mounts): a document of the other kind is
 * opened, the viewer of `kind` leaves the DOM, then the gate's document is opened again.
 */
async function freshMount(gate: string, kind: Kind): Promise<void> {
	const other = OTHER[kind];
	await openMedia(gate, other.name, other.kind);
	const gone = await waitFor(() => viewerCount(kind), (n) => n === 0, 10_000);
	if (!gone.ok) environment(gate, `the ${kind} viewer stayed in the DOM after ${other.name} was opened (${gone.value} left), so it cannot be mounted afresh to read the saved height`);
	await openMedia(gate, FILES[kind], kind);
}

/** Set by the spectrum gate when it turned View ▸ Show Audio Spectrum on; `after` turns it off again. */
let spectrumTurnedOn = false;

/** The band is on screen; when the setting of this home hides it, turn it on with the item's event (as req91's gate). */
async function ensureSpectrumShown(gate: string, kind: Kind): Promise<SpectrumFacts> {
	let s = (await waitFor(() => readSpectrum(kind), (v) => v.found, 5_000)).value;
	if (!s.found && (s.savedShown === '0' || s.savedShown === 'false')) {
		fact(gate, 'View ▸ Show Audio Spectrum is off in this home; turning it on for the gate (menu_show_spectrum), off again at the end', { savedShown: s.savedShown });
		await emitMenu('menu_show_spectrum');
		spectrumTurnedOn = true;
		s = (await waitFor(() => readSpectrum(kind), (v) => v.found, 5_000)).value;
	}
	must(gate, `the spectrum band (${SPECTRUM}) is on screen in the ${kind} viewer`, s.found, { spectrum: s });
	return s;
}

/** The app runs in the throwaway home of run-gate-spec.sh — the only place this gate writes a saved height to. */
function requireThrowawayHome(gate: string): void {
	const home = process.env.VELLIS_E2E_APP_HOME ?? '';
	if (process.env.VELLIS_E2E_SSH_MODE === '1') environment(gate, 'VELLIS_E2E_SSH_MODE=1: this gate is for a local root in the throwaway home');
	if (home === '') environment(gate, 'VELLIS_E2E_APP_HOME is not set: the app is not known to run in a throwaway home, so no saved height is written');
	if (path.resolve(home) === path.resolve(os.homedir())) environment(gate, `VELLIS_E2E_APP_HOME (${home}) is the real home: no saved height is written there`);
}

/** V5 / A5 — AC-105-5. */
async function gateSpectrum(gate: string, kind: Kind): Promise<void> {
	requireThrowawayHome(gate);
	await ensureReady(gate, kind);
	const inner = await ensureWindowTall(gate, SPECTRUM_WINDOW_MIN_INNER_PX);
	const saved = await snapshotStorage([SPECTRUM_HEIGHT_KEY]);
	const savedAtStart = saved[SPECTRUM_HEIGHT_KEY] ?? null;
	fact(gate, 'the setup', { innerHeight: inner, savedHeightAtStart: savedAtStart, appHome: process.env.VELLIS_E2E_APP_HOME ?? null, gateHome: process.env.VELLIS_GATE_HOME ?? null });
	// A fresh throwaway home has no saved height. One that is already there (and no VELLIS_GATE_HOME that was used
	// before) would mean this WebKit store is not the run's own: nothing is written then.
	if (savedAtStart !== null && !process.env.VELLIS_GATE_HOME) {
		environment(gate, `localStorage ${SPECTRUM_HEIGHT_KEY} already holds ${JSON.stringify(savedAtStart)} in what should be a fresh throwaway home; the gate does not write a saved height there`);
	}
	try {
		// No saved height: the default.
		await setSavedSpectrumHeight(null);
		await freshMount(gate, kind);
		const d = await ensureSpectrumShown(gate, kind);
		must(gate, 'the premise: no saved height (localStorage vellis.spectrum-height is absent) and 40 % of the window is above 180 px', d.savedHeight === null && d.innerHeight * SPECTRUM_MAX_RATIO >= SPECTRUM_DEFAULT_PX, { spectrum: d });
		judge(
			gate,
			`without a saved height the spectrum band is ${SPECTRUM_DEFAULT_PX} px high (the height the app sets and the box on screen)`,
			near(Number.parseFloat(d.styleHeight), SPECTRUM_DEFAULT_PX, 0.01) && near(d.rectHeight, SPECTRUM_DEFAULT_PX),
			{ spectrum: d },
		);

		// A saved height is used; the minimum and the cap are as before.
		const cases: Array<{ saved: string; what: string; expected: (innerHeight: number) => number; onScreen: boolean }> = [
			{ saved: String(SPECTRUM_REMEMBERED_PX), what: `a saved height of ${SPECTRUM_REMEMBERED_PX} is used as it is`, expected: () => SPECTRUM_REMEMBERED_PX, onScreen: true },
			{ saved: '10', what: `a saved height below the minimum becomes ${SPECTRUM_MIN_PX} px (the minimum as before)`, expected: () => SPECTRUM_MIN_PX, onScreen: true },
			{ saved: '5000', what: `a saved height above the cap becomes ${SPECTRUM_MAX_RATIO * 100} % of the window's inner height (the cap as before)`, expected: (h) => h * SPECTRUM_MAX_RATIO, onScreen: false },
		];
		for (const c of cases) {
			await setSavedSpectrumHeight(c.saved);
			await freshMount(gate, kind);
			const s = await ensureSpectrumShown(gate, kind);
			const want = c.expected(s.innerHeight);
			// The cap is judged on the height the app sets (`style.height`); the box on screen is a record there (a very
			// tall band shares the pane with the video).
			judge(gate, c.what, s.savedHeight === c.saved && near(Number.parseFloat(s.styleHeight), want) && (!c.onScreen || near(s.rectHeight, want)), { saved: c.saved, expected: r3(want), spectrum: s });
		}
	} finally {
		await restoreStorage(saved).catch(() => undefined);
		// The following gates read the controls with the band at its usual height again.
		await freshMount(gate, kind).catch(() => undefined);
	}
	fact(gate, 'the saved height was put back and the viewer mounted afresh', { spectrum: await readSpectrum(kind) });
}

/** V6 / A6 — AC-105-6. */
async function gateShortcuts(gate: string, kind: Kind): Promise<void> {
	await ensureReady(gate, kind);
	const wideWidth = await makeWide(gate, kind);
	const f = await factsOrStop(gate, kind);
	judgeShortcuts(gate, kind, f, kind === 'video' ? SHORTCUTS_VIDEO : SHORTCUTS_AUDIO, `${FILES[kind]} (${wideWidth} px)`);
	judgeShortcutNumbers(gate, kind, f);
}

/** W6 — AC-105-6 with 契約4 の 1: a video without a frame index has no Frame Step group. */
async function gateShortcutsNoIndex(gate: string): Promise<void> {
	await openMedia(gate, NO_INDEX_VIDEO, 'video');
	// Give a frame index time to arrive if one were built (it must not be: the left group stays Play only).
	await pause(5_000);
	const wideWidth = await makeWide(gate, 'video');
	const f = await factsOrStop(gate, 'video');
	const left = f.left?.buttons.map((b) => b.name) ?? null;
	must(gate, `the premise: ${NO_INDEX_VIDEO} has no frame index (the left group is Play only)`, same(left, ['Play']), { left });
	judgeShortcuts(gate, 'video', f, SHORTCUTS_VIDEO_NO_INDEX, `${NO_INDEX_VIDEO} (${wideWidth} px)`);
}

/**
 * AC-105-7 at a row narrower than the border, against the list as it is when wide (`w`): nothing wraps, the list keeps
 * its height and its groups their widths, its box stays inside the row, and what is past its right edge is not shown.
 * `mustOverflow`: the reading is one where the list's content has to be wider than the list — a width where it still
 * fits is `environment` (nothing would be cut, so the cut could not be judged).
 */
function judgeListCut(gate: string, when: string, w: ShortcutFacts, facts: Facts, mustOverflow: boolean): void {
	const n = facts.shortcuts;
	must(gate, `${when}: the list of keyboard shortcuts is on screen`, n !== null && n.rect.height > 0 && n.rect.width > 0, { list: n?.rect ?? null });
	if (mustOverflow && !(n!.scrollWidth > n!.clientWidth)) {
		environment(gate, `${when}: the list's content fits the list (scrollWidth ${n!.scrollWidth} ≤ clientWidth ${n!.clientWidth}), so its right side is not cut at this width and the cut cannot be judged`, { list: n!.rect, rowClientWidth: facts.rowClientWidth });
	}
	judgeNoWrap(gate, n!, when);
	judge(gate, `${when}: the list is as high as when wide (it did not wrap)`, near(n!.rect.height, w.rect.height), { wide: r3(w.rect.height), narrow: r3(n!.rect.height) });
	judge(gate, `${when}: the list's computed overflow-x is hidden (or clip)`, ['hidden', 'clip'].includes(n!.overflowX), { overflowX: n!.overflowX, whiteSpace: n!.whiteSpace });
	const row = facts.row!;
	judge(gate, `${when}: the list's own box stays inside the row's left and right edges`, n!.rect.left >= row.left - 1 && n!.rect.right <= row.right + 1, { row, list: n!.rect });
	const widths = (s: ShortcutFacts) => s.groups.map((g) => r3(g.rect.width));
	judge(
		gate,
		`${when}: the groups are as wide as when wide (nothing is squeezed — the right side is what is cut)`,
		n!.groups.length > 0 && n!.groups.length === w.groups.length && n!.groups.every((g, i) => near(g.rect.width, w.groups[i]!.rect.width, 1)),
		{ wide: widths(w), narrow: widths(n!) },
	);
	if (n!.scrollWidth > n!.clientWidth) {
		judge(
			gate,
			`${when}: the content is wider than the list (scrollWidth ${n!.scrollWidth} > clientWidth ${n!.clientWidth}) and what is past the right edge is not shown`,
			['hidden', 'clip'].includes(n!.overflowX) && (n!.beyond === null || !n!.beyond.hitInsideList),
			{ overflowX: n!.overflowX, beyond: n!.beyond, list: n!.rect },
		);
	} else {
		fact(gate, `${when}: the content fits the list (scrollWidth ${n!.scrollWidth} ≤ clientWidth ${n!.clientWidth}); nothing to cut at this width`, { list: n!.rect });
	}
}

/** V7 / A7 — AC-105-7. */
async function gateShortcutClip(gate: string, kind: Kind): Promise<void> {
	await ensureReady(gate, kind);
	const wideWidth = await makeWide(gate, kind);
	const wide = await factsOrStop(gate, kind);
	const w = wide.shortcuts;
	must(gate, `wide (${wideWidth} px): the list of keyboard shortcuts is on screen`, w !== null && w.rect.height > 0 && w.rect.width > 0, { list: w?.rect ?? null });
	judgeNoWrap(gate, w!, `wide (${wideWidth} px)`);
	try {
		const narrowWidth = await makeNarrow(gate, kind);
		judgeListCut(gate, `narrow (${narrowWidth} px)`, w!, await factsOrStop(gate, kind), false);
		// The row of the mock's narrow pane: the list is wider than the row there, so its right side is really cut.
		const veryNarrowWidth = await makeVeryNarrow(gate, kind);
		judgeListCut(gate, `very narrow (${veryNarrowWidth} px)`, w!, await factsOrStop(gate, kind), true);
	} finally {
		await makeWide(gate, kind).catch(() => undefined);
	}
}

/** V8 / A8 — AC-105-8, and the screenshots light / dark × wide / narrow. */
async function gatePlaces(gate: string, kind: Kind): Promise<void> {
	await ensureReady(gate, kind);
	const was = await getTheme();
	const shots = async (width: 'wide' | 'narrow') => {
		for (const theme of ['light', 'dark'] as const) {
			await setTheme(theme);
			await pause(800);
			fact(gate, `screenshot ${theme} ${width}`, { file: await shot(gate, `req105-${STEMS[kind]}-${theme}-${width}`) });
		}
		await setTheme(was);
	};
	try {
		const wideWidth = await makeWide(gate, kind);
		const wide = await factsOrStop(gate, kind);
		fact(gate, 'the wide row', { rowClientWidth: wideWidth, border: compactWidth, rowClass: wide.rowClass });
		// The places are judged for the row of 要件105 (the right group made wider by the zoom), not for the row before it.
		const right = wide.right ? wide.right.buttons.map((b) => (b.speed ? 'speed' : b.name)) : null;
		must(gate, 'the premise: the row is the one of 要件105 — the right group holds the waveform zoom, the speed button and Mute', same(right, RIGHT), { right });
		judgePlaces(gate, wide, `wide (${wideWidth} px = the border ${compactWidth} + ${WIDTH_MARGIN_PX})`);
		await shots('wide');
		const narrowWidth = await makeNarrow(gate, kind);
		const narrow = await factsOrStop(gate, kind);
		fact(gate, 'the narrow row', { rowClientWidth: narrowWidth, border: compactWidth, rowClass: narrow.rowClass });
		judgePlaces(gate, narrow, `narrow (${narrowWidth} px < the border ${compactWidth}, compact)`);
		await shots('narrow');
	} finally {
		await setTheme(was);
		await makeWide(gate, kind).catch(() => undefined);
	}
}

/** VN / AN — decision D1: the very narrow row (AC-105-8 where the three groups no longer fit side by side). */
async function gateVeryNarrow(gate: string, kind: Kind): Promise<void> {
	await ensureReady(gate, kind);
	try {
		const width = await makeVeryNarrow(gate, kind);
		const f = await factsOrStop(gate, kind);
		const right = f.right ? f.right.buttons.map((b) => (b.speed ? 'speed' : b.name)) : null;
		must(gate, 'the premise: the row is the one of 要件105 — the right group holds the waveform zoom, the speed button and Mute', same(right, RIGHT), { right });
		fact(gate, 'the very narrow row', { rowClientWidth: width, asked: VERY_NARROW_ROW_PX, border: compactWidth, rowClass: f.rowClass, inner: f.inner });
		judgeSqueezed(gate, f, `very narrow (${width} px, the mock's narrow pane)`);
		fact(gate, 'screenshot very narrow', { file: await shot(gate, `req105-${STEMS[kind]}-very-narrow`) });
		// Where the three groups still fit side by side at that width (the audio row: its readout is short), nothing had
		// to give way yet: the same is judged with the row narrower than the three groups together.
		const need = fitWidth(f);
		const cut = need ? Math.min(WIDTH_MARGIN_PX, Math.floor(need.centre / 2)) : 0;
		if (need !== null && need.fit <= width && cut >= 8) {
			const asked = Math.round(need.fit - cut);
			const got = await setRowWidth(gate, kind, asked);
			if (!(got > 0 && got < need.fit - 4)) {
				environment(gate, `the ${kind} row could not be made narrower than its three groups together (${r3(need.fit)} px; asked ${asked} px, it is ${got} px)`, { frame: axFrame(pid) });
			}
			await pause(400);
			judgeSqueezed(gate, await factsOrStop(gate, kind), `narrower than the three groups together (${got} px < ${r3(need.fit)} px = left + centre + right + the gaps)`);
		} else if (need !== null && need.fit > width) {
			fact(gate, `at ${width} px the three groups no longer fit side by side (they need ${r3(need.fit)} px): the reading above is one where the centre gives way`, { need, width });
		} else {
			fact(gate, 'no narrower reading: the centre group is too small to be squeezed further (or the groups could not be measured)', { need, width, cut });
		}
	} finally {
		await makeWide(gate, kind).catch(() => undefined);
	}
}

interface ClipFacts {
	/** The lowest top and the highest bottom of the clipping boxes around the element (their padding boxes) and of the window. */
	top: number;
	bottom: number;
	by: string[];
}
interface LowFacts {
	found: boolean;
	inner: { width: number; height: number };
	divider: Box | null;
	dividerClip: ClipFacts | null;
	/** What `elementFromPoint` finds on the divider's middle (a record). */
	dividerHit: string | null;
	rowClip: ClipFacts | null;
	/** The clipping boxes inside the viewer around the row and the divider: content taller than the box = something is cut. */
	boxes: Array<{ what: string; top: number; bottom: number; clientHeight: number; scrollHeight: number }>;
	list: Box | null;
	/** The shortcut list's own heights (it clips its content; `contentHeight` = without its padding) and the boxes that clip it. */
	listView: { clientHeight: number; scrollHeight: number; contentHeight: number; clip: ClipFacts } | null;
	/** The waveform band (`.video-waveform` / `.audio-waveform`) and the boxes that clip it. */
	waveform: Box | null;
	waveformClip: ClipFacts | null;
}
/**
 * How far the shortcut list is cut, in px: its content taller than its own box (a list that gives way clips its own
 * content), or its bottom below the boxes that clip it — the larger of the two. 0 = whole, or no list.
 */
function listCutPx(low: LowFacts): number {
	if (low.list === null || low.listView === null) return 0;
	return Math.max(0, low.listView.scrollHeight - low.listView.clientHeight, low.list.bottom - low.listView.clip.bottom);
}
/** How far the waveform band's bottom is below the boxes that clip it, in px; `null` without a band. */
function waveformCutPx(low: LowFacts): number | null {
	return low.waveform && low.waveformClip ? r3(Math.max(0, low.waveform.bottom - low.waveformClip.bottom)) : null;
}
/**
 * The clipping boxes whose content is taller than the box by more than at `base` (the window's own height): they are
 * what gives way here. A box that overflows as much in the high window is not giving way.
 */
function tallerThanAt(low: LowFacts, base: LowFacts): string[] {
	const over = (b: { clientHeight: number; scrollHeight: number } | undefined) => (b ? Math.max(0, b.scrollHeight - b.clientHeight) : 0);
	return low.boxes.filter((b) => over(b) > over(base.boxes.find((o) => o.what === b.what)) + 1).map((b) => b.what);
}
/**
 * The spectrum's divider and the button row of the visible viewer of `kind` against the boxes that clip them; for AL's
 * second reading also the shortcut list and the waveform band.
 */
async function readLow(kind: Kind): Promise<LowFacts> {
	return browser.execute(
		(rootSel, rowSel, dividerSel, bandSel) => {
			const inner = { width: window.innerWidth, height: window.innerHeight };
			const viewer = Array.from(document.querySelectorAll(rootSel)).find((el) => el.getBoundingClientRect().width > 0);
			if (!viewer) return { found: false, inner, divider: null, dividerClip: null, dividerHit: null, rowClip: null, boxes: [], list: null, listView: null, waveform: null, waveformClip: null };
			const box = (el: Element): Box => {
				const r = el.getBoundingClientRect();
				return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
			};
			const describe = (el: Element) => `${el.tagName.toLowerCase()}.${(el.getAttribute('class') ?? '').trim().split(/\s+/).join('.')}`;
			// The ancestors that clip what is inside them vertically (overflow-y other than visible).
			const clippers = (el: Element): HTMLElement[] => {
				const out: HTMLElement[] = [];
				for (let a = el.parentElement; a; a = a.parentElement) {
					if (getComputedStyle(a).overflowY !== 'visible') out.push(a);
				}
				return out;
			};
			const paddingBox = (a: HTMLElement) => {
				const top = a.getBoundingClientRect().top + a.clientTop;
				return { top, bottom: top + a.clientHeight };
			};
			const clipOf = (el: Element): ClipFacts => {
				let top = 0;
				let bottom = window.innerHeight;
				const by: string[] = [];
				for (const a of clippers(el)) {
					const pb = paddingBox(a);
					if (pb.top > top) top = pb.top;
					if (pb.bottom < bottom) bottom = pb.bottom;
					by.push(describe(a));
				}
				return { top, bottom, by };
			};
			const row = viewer.querySelector(rowSel);
			const divider = viewer.querySelector(dividerSel);
			const list = viewer.querySelector<HTMLElement>('.media-shortcuts');
			const waveform = viewer.querySelector(bandSel);
			const viewOf = (el: HTMLElement) => {
				const cs = getComputedStyle(el);
				const padding = (Number.parseFloat(cs.paddingTop) || 0) + (Number.parseFloat(cs.paddingBottom) || 0);
				return { clientHeight: el.clientHeight, scrollHeight: el.scrollHeight, contentHeight: el.clientHeight - padding, clip: clipOf(el) };
			};
			const around: HTMLElement[] = [];
			for (const el of [row, divider]) {
				if (!el) continue;
				for (const a of clippers(el)) {
					if (viewer.contains(a) && !around.includes(a)) around.push(a);
				}
			}
			let dividerHit: string | null = null;
			if (divider) {
				const r = divider.getBoundingClientRect();
				const x = (r.left + r.right) / 2;
				const y = (r.top + r.bottom) / 2;
				if (x >= 0 && x < window.innerWidth && y >= 0 && y < window.innerHeight) {
					const hit = document.elementFromPoint(x, y);
					dividerHit = hit === null ? null : hit === divider || divider.contains(hit) ? 'the divider' : describe(hit);
				} else {
					dividerHit = 'outside the window';
				}
			}
			return {
				found: true,
				inner,
				divider: divider ? box(divider) : null,
				dividerClip: divider ? clipOf(divider) : null,
				dividerHit,
				rowClip: row ? clipOf(row) : null,
				boxes: around.map((a) => ({ what: describe(a), ...paddingBox(a), clientHeight: a.clientHeight, scrollHeight: a.scrollHeight })),
				list: list ? box(list) : null,
				listView: list ? viewOf(list) : null,
				waveform: waveform ? box(waveform) : null,
				waveformClip: waveform ? clipOf(waveform) : null,
			};
		},
		ROOT_SEL[kind],
		ROW_SEL[kind],
		DIVIDER,
		BAND_SEL[kind],
	) as Promise<LowFacts>;
}

/**
 * VL / AL — decision D3: in a low window the block (the picture or the bands, and the controls) is taller than its
 * pane. What is cut then is the bottom (the shortcut list first); the top — the spectrum's divider, the grip that makes
 * the band lower — is not cut, and the button row stays on screen.
 */
async function gateLowWindow(gate: string, kind: Kind): Promise<void> {
	await ensureReady(gate, kind);
	await makeWide(gate, kind);
	const spectrum = await ensureSpectrumShown(gate, kind);
	const band = Number.parseFloat(spectrum.styleHeight) || spectrum.rectHeight;
	const frameBefore = axFrame(pid);
	try {
		let low: LowFacts | null = null;
		let inner = 0;
		const tried: Array<{ asked: number; inner: number; taller: string[] }> = [];
		for (const asked of LOW_INNER_HEIGHTS_PX) {
			// Lower than this the 40 % cap would make the band itself lower (and it stays lower until the viewer is mounted afresh).
			if (band > SPECTRUM_MAX_RATIO * asked) break;
			inner = await setInnerHeight(gate, asked);
			if (!(Math.abs(inner - asked) <= LOW_TOL_PX)) environment(gate, `the window's inner height could not be made ${asked} px (it is ${inner} px)`, { frame: axFrame(pid) });
			await pause(400);
			low = await readLow(kind);
			const taller = low.boxes.filter((b) => b.scrollHeight > b.clientHeight + 1).map((b) => b.what);
			tried.push({ asked, inner, taller });
			if (taller.length > 0) break;
		}
		if (low === null) {
			environment(gate, `the spectrum band is ${band} px high: a window with an inner height of ${LOW_INNER_HEIGHTS_PX[0]} px would cap it (40 %), so the low window cannot be read with the band as it is`, { spectrum });
		}
		const when = `low window (inner height ${inner} px)`;
		const cutting = (tried[tried.length - 1]?.taller.length ?? 0) > 0;
		fact(
			gate,
			cutting
				? `${when}: the content is taller than its pane — something has to be cut here`
				: `${when}: nothing is taller than its pane at any height tried — nothing is cut, so the judgements below hold without the product having to choose what to cut`,
			{ tried, boxes: low.boxes, list: low.list, band, heights: LOW_INNER_HEIGHTS_PX },
		);
		const f = await factsOrStop(gate, kind);
		const buttons = sideButtons(f);
		must(gate, `${when}: the spectrum divider (${DIVIDER}) and the button row with its buttons are in the ${kind} viewer`, low.divider !== null && low.dividerClip !== null && low.rowClip !== null && f.row !== null && buttons.length > 0, {
			divider: low.divider,
			row: f.row,
			buttons: buttons.length,
		});
		const d = low.divider!;
		const dc = low.dividerClip!;
		judge(
			gate,
			`${when}: the spectrum divider (${DIVIDER}) is not cut — its top is at or below the top of the pane (of every clipping box around it, and of the window) and its bottom at or above their bottom`,
			d.height > 0 && d.width > 0 && d.top >= dc.top - SIZE_TOL_PX && d.bottom <= dc.bottom + SIZE_TOL_PX,
			{ divider: d, clip: dc, cutAtTop: r3(Math.max(0, dc.top - d.top)), cutAtBottom: r3(Math.max(0, d.bottom - dc.bottom)), hit: low.dividerHit },
		);
		const row = f.row!;
		const rc = low.rowClip!;
		judge(
			gate,
			`${when}: the button row is on screen — its top and every button of the left and right groups lie inside the pane and the window (top and bottom)`,
			row.top >= rc.top - SIZE_TOL_PX && buttons.every((b) => b.rect.height > 0 && b.rect.top >= rc.top - SIZE_TOL_PX && b.rect.bottom <= rc.bottom + SIZE_TOL_PX),
			{ row, clip: rc, buttons: buttons.map((b) => [b.name, r3(b.rect.top), r3(b.rect.bottom)]), rowBottomBelowClip: r3(Math.max(0, row.bottom - rc.bottom)) },
		);
		fact(gate, 'screenshot low window', { file: await shot(gate, `req105-${STEMS[kind]}-low`) });
	} finally {
		if (frameBefore) {
			try {
				setMainFrame(pid, frameBefore);
			} catch {
				// the window is gone: nothing to put back
			}
			await pause(800);
		}
	}
}

/** One height of AL's second reading. */
interface ListFirstTry {
	asked: number;
	inner: number;
	/** The clipping boxes that give way here: their content is taller than at the window's own height. */
	taller: string[];
	listCutPx: number;
	/** The shortcut list is cut further than at the window's own height. */
	listCut: boolean;
	waveformCutPx: number | null;
}

/**
 * AL's second reading — the loop's decision of round 4 (after code review M1): in a low audio pane what gives way is,
 * in this order, the shortcut list, then the waveform band (the button row stays). Read where the list alone is
 * enough: the first of the inner heights 700 / 680 / 660 px at which the list is cut further than at the window's own
 * height. Judged: the list is what gives way first, and at that height the waveform band is not cut at the bottom.
 * When the list is cut at none of the heights the band is a record only, and the gate is not green (a failed
 * judgement when something else gave way, `environment` when nothing had to).
 */
async function gateListFirst(gate: string, kind: Kind): Promise<void> {
	await ensureReady(gate, kind);
	await makeWide(gate, kind);
	const spectrum = await ensureSpectrumShown(gate, kind);
	const band = Number.parseFloat(spectrum.styleHeight) || spectrum.rectHeight;
	const heights = LIST_FIRST_INNER_HEIGHTS_PX.join(' / ');
	const all = `list first (inner height ${heights} px, in this order)`;
	const frameBefore = axFrame(pid);
	// The list and the clipping boxes at the window's own height: "cut further" and "taller" are measured against these.
	const own = await readLow(kind);
	must(gate, `${all}: the shortcut list (.media-shortcuts) and the waveform band (${BAND_SEL[kind]}) are in the ${kind} viewer`, own.list !== null && own.listView !== null && own.waveform !== null && own.waveformClip !== null, {
		list: own.list,
		waveform: own.waveform,
		inner: own.inner,
	});
	try {
		let low: LowFacts | null = null;
		let inner = 0;
		let found = false;
		const tried: ListFirstTry[] = [];
		for (const asked of LIST_FIRST_INNER_HEIGHTS_PX) {
			// As in the low window: never so low that the 40 % cap would make the spectrum band itself lower.
			if (band > SPECTRUM_MAX_RATIO * asked) break;
			inner = await setInnerHeight(gate, asked);
			if (!(Math.abs(inner - asked) <= LOW_TOL_PX)) environment(gate, `the window's inner height could not be made ${asked} px (it is ${inner} px)`, { frame: axFrame(pid) });
			await pause(400);
			low = await readLow(kind);
			const listCut = listCutPx(low) > listCutPx(own) + LIST_CUT_MIN_PX;
			tried.push({ asked, inner, taller: tallerThanAt(low, own), listCutPx: r3(listCutPx(low)), listCut, waveformCutPx: waveformCutPx(low) });
			if (listCut) {
				found = true;
				break;
			}
		}
		if (low === null) {
			environment(gate, `the spectrum band is ${band} px high: a window with an inner height of ${LIST_FIRST_INNER_HEIGHTS_PX[0]} px would cap it (40 %), so the list-first reading cannot be made with the band as it is`, { spectrum });
		}
		const record = {
			tried,
			ownInnerHeight: own.inner.height,
			listAtOwnHeight: { box: own.list, view: own.listView, cutPx: r3(listCutPx(own)) },
			boxesAtOwnHeight: own.boxes,
			boxes: low.boxes,
			list: low.list,
			listView: low.listView,
			band,
		};
		// The first height where anything gives way: the list, or a clipping box with content taller than at the own height.
		const first = tried.find((t) => t.listCut || t.taller.length > 0);
		if (first === undefined) {
			environment(
				gate,
				`at the inner heights ${heights} px nothing has to give way — no clipping box has content taller than at the window's own height (${own.inner.height} px) and the shortcut list is cut no further — so what gives way first cannot be read at these heights`,
				record,
			);
		}
		judge(
			gate,
			`${all}: the shortcut list (.media-shortcuts) gives way first — at the first of these heights where something has to give way, the list is cut further than at the window's own height (its content taller than its own box, or its bottom below the boxes that clip it)`,
			first.listCut,
			{ first, ...record },
		);
		const read = `list first (inner height ${inner} px)`;
		const wv = low.waveform;
		const wc = low.waveformClip;
		const cut = waveformCutPx(low);
		const waveformFacts = {
			waveform: wv,
			clip: wc,
			cutAtBottom: cut,
			heightAtOwnHeight: own.waveform?.height ?? null,
			listCutPx: r3(listCutPx(low)),
			listContentHeight: low.listView ? r3(low.listView.contentHeight) : null,
		};
		if (!found) {
			// The list is cut at no height tried (something else gave way: the judgement above failed): the band is a record only.
			fact(
				gate,
				`${read}: record only, not judged — the shortcut list is cut at none of the heights tried, so there is no height where the list alone is enough to judge the waveform band at (this is the band at the lowest height tried)`,
				waveformFacts,
			);
		} else {
			if (low.listView !== null && low.listView.contentHeight <= LIST_CUT_MIN_PX && cut !== null && cut > SIZE_TOL_PX) {
				environment(
					gate,
					`at an inner height of ${inner} px — the first of ${heights} px where the shortcut list is cut — the list has nothing left to give (its content box is ${r3(low.listView.contentHeight)} px high) and the waveform band is cut too: this is not a height where the list alone is enough, so the waveform band cannot be judged at these heights (the reading needs a higher window)`,
					{ ...waveformFacts, tried },
				);
			}
			judge(
				gate,
				`${read}: the waveform band (${BAND_SEL[kind]}) is not cut at the bottom — its bottom is inside the pane (at or above the bottom of every clipping box around it, and of the window)`,
				wv !== null && wc !== null && wv.height > 0 && wv.width > 0 && wv.bottom <= wc.bottom + SIZE_TOL_PX && wv.bottom >= wc.top - SIZE_TOL_PX,
				waveformFacts,
			);
		}
		fact(gate, 'screenshot list first', { file: await shot(gate, `req105-${STEMS[kind]}-list-first`) });
	} finally {
		if (frameBefore) {
			try {
				setMainFrame(pid, frameBefore);
			} catch {
				// the window is gone: nothing to put back
			}
			await pause(800);
		}
	}
}

// --- the run -----------------------------------------------------------------------------------------

const EXPECTED_GATES = ['V1', 'V2', 'V3', 'V4', 'V5', 'V6', 'V7', 'V8', 'VN', 'VL', 'W6', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'AN', 'AL'];

describe('Requirement 105 gate: bigger controls, the waveform zoom in the row, the shortcut list, the spectrum 180 px — video and audio, light / dark, wide / narrow', function () {
	this.timeout(1_800_000);
	let savedStorage: Record<string, string | null> = {};
	let rightClosed = false;

	before(async function () {
		if (!DEVICE) this.skip();
		await waitForAppMounted();
		await installGateRecorder();
		await waitForExplorerRow(uriOf(FILES.video), { timeout: 30_000 });
		pid = appPid();
		originalFrame = axFrame(pid);
		const cw = readSourceNumber(MEDIA_CONTROLS_SRC, 'MEDIA_CONTROLS_COMPACT_WIDTH_PX');
		compactWidth = cw.value;
		judge('setup', 'MEDIA_CONTROLS_COMPACT_WIDTH_PX is a number in src/lib/media-controls.ts', compactWidth !== null, { value: compactWidth, why: cw.why, file: MEDIA_CONTROLS_SRC });
		// Room for the main area: the Right Sidebar (TMUX, shown by default since 要件95) is closed for the run and put back.
		savedStorage = await snapshotStorage([SIDE_LAYOUT_STORAGE_KEY, SPECTRUM_HEIGHT_KEY]);
		rightClosed = await setSidebarShown('right', false).catch(() => false);
		await installMouseHook();
		await calibrate(pid);
		fact('setup', 'the app is up with the fixtures', {
			root,
			pid,
			files: fs.readdirSync(root),
			frame: originalFrame,
			axWindows: axWindowsForReport(pid),
			realInputBlocked,
			route: screen?.route ?? null,
			ignoreOverlayOwners: process.env.VELLIS_GATE_IGNORE_OVERLAY_OWNERS ?? null,
			appHome: process.env.VELLIS_E2E_APP_HOME ?? null,
			savedSpectrumHeight: savedStorage[SPECTRUM_HEIGHT_KEY] ?? null,
		});
	});
	afterEach(async function () {
		if (!DEVICE) return;
		if (this.currentTest?.state === 'failed') {
			report(REPORT, { gate: 'failed', test: this.currentTest.title, error: String(this.currentTest.err ?? '') });
		}
	});
	after(async function () {
		if (!DEVICE) return;
		if (spectrumTurnedOn) await emitMenu('menu_show_spectrum').catch(() => undefined);
		if (originalFrame && pid) {
			try {
				setMainFrame(pid, originalFrame);
			} catch {
				// the window is gone: nothing to put back
			}
		}
		if (rightClosed) await setSidebarShown('right', true).catch(() => undefined);
		await restoreStorage(savedStorage).catch(() => undefined);
		report(REPORT, { gate: 'teardown', fails, environments });
		await restoreGateRecorder().catch(() => undefined);
	});

	it('gate V1 (AC-105-1): clip.mp4 — icons 24 px, the play icon 26 px, the round play button 44 px, the buttons 44 px high, the labels 12 px (--text-sm); wide / narrow, light / dark', async () => {
		await gateSizes('V1', 'video');
	});
	it('gate V2 (AC-105-2): clip.mp4 — the right group is Zoom In / Zoom Out / Reset, the speed button, Mute; the aria-hidden separator between the zoom and the speed button; no button in the waveform band', async () => {
		await gateRightGroup('V2', 'video');
	});
	it('gate V3 (AC-105-3): clip.mp4 — the texts Zoom In, Zoom Out, Fit All under the zoom buttons, their boxes at least 8 px apart', async () => {
		await gateZoomLabels('V3', 'video');
	});
	it('gate V4 (AC-105-4): clip.mp4 — the zoom buttons keep their names and titles; real clicks: ×2, ÷2, the whole, without a seek', async () => {
		await gateZoomClicks('V4', 'video');
	});
	it('gate V5 (AC-105-5): clip.mp4 — the spectrum band is 180 px without a saved height; a saved height is used; the minimum and the cap as before', async () => {
		await gateSpectrum('V5', 'video');
	});
	it('gate V6 (AC-105-6): clip.mp4 — the list of keyboard shortcuts right under the row: Playback, Frame Step, Waveform, every key and text, the numbers of the key bindings', async () => {
		await gateShortcuts('V6', 'video');
	});
	it('gate V7 (AC-105-7): clip.mp4 — nothing in the shortcut list wraps (one-line boxes, the groups side by side); narrow: as high as when wide, the right side cut (overflow hidden); very narrow (596 px): the list is wider than the row and its right side is not shown', async () => {
		await gateShortcutClip('V7', 'video');
	});
	it('gate V8 (AC-105-8): clip.mp4 — narrow (compact) and wide (the border + 40 px): the centre group in the middle, no overlap, every button inside the row; screenshots light / dark × wide / narrow', async () => {
		await gatePlaces('V8', 'video');
	});
	it('gate VN (AC-105-8, decision D1): clip.mp4 — the very narrow row (596 px, the narrow pane of the mock): every button inside the row, the groups and what is shown of the centre do not overlap (the centre ±4 px is not judged here)', async () => {
		await gateVeryNarrow('VN', 'video');
	});
	it('gate VL (decision D3): clip.mp4 — a low window (inner height about 550 px): the spectrum divider is not cut, the button row is on screen', async () => {
		await gateLowWindow('VL', 'video');
	});
	it('gate W6 (AC-105-6): clip.webm (no frame index) — the shortcut list has Playback and Waveform, no Frame Step', async () => {
		await gateShortcutsNoIndex('W6');
	});
	it('gate A1 (AC-105-1): take.wav — icons 24 px, the play icon 26 px, the round play button 44 px, the buttons 44 px high, the labels 12 px (--text-sm); wide / narrow, light / dark', async () => {
		await gateSizes('A1', 'audio');
	});
	it('gate A2 (AC-105-2): take.wav — the right group is Zoom In / Zoom Out / Reset, the speed button, Mute; the aria-hidden separator between the zoom and the speed button; no button in the waveform band', async () => {
		await gateRightGroup('A2', 'audio');
	});
	it('gate A3 (AC-105-3): take.wav — the texts Zoom In, Zoom Out, Fit All under the zoom buttons, their boxes at least 8 px apart', async () => {
		await gateZoomLabels('A3', 'audio');
	});
	it('gate A4 (AC-105-4): take.wav — the zoom buttons keep their names and titles; real clicks: ×2, ÷2, the whole, without a seek', async () => {
		await gateZoomClicks('A4', 'audio');
	});
	it('gate A5 (AC-105-5): take.wav — the spectrum band is 180 px without a saved height; a saved height is used; the minimum and the cap as before', async () => {
		await gateSpectrum('A5', 'audio');
	});
	it('gate A6 (AC-105-6): take.wav — the list of keyboard shortcuts right under the row: Playback, Seek, Waveform, every key and text, the numbers of the key bindings', async () => {
		await gateShortcuts('A6', 'audio');
	});
	it('gate A7 (AC-105-7): take.wav — nothing in the shortcut list wraps (one-line boxes, the groups side by side); narrow: as high as when wide, the right side cut (overflow hidden); very narrow (596 px): the list is wider than the row and its right side is not shown', async () => {
		await gateShortcutClip('A7', 'audio');
	});
	it('gate A8 (AC-105-8): take.wav — narrow (compact) and wide (the border + 40 px): the centre group in the middle, no overlap, every button inside the row; screenshots light / dark × wide / narrow', async () => {
		await gatePlaces('A8', 'audio');
	});
	it('gate AN (AC-105-8, decision D1): take.wav — the very narrow row (596 px, the narrow pane of the mock) and a row narrower than the three groups together: every button inside the row, the groups and what is shown of the centre do not overlap (the centre ±4 px is not judged here)', async () => {
		await gateVeryNarrow('AN', 'audio');
	});
	it('gate AL (decision D3; round 4: the list gives way first): take.wav — a low window (inner height about 550 px): the spectrum divider is not cut, the button row is on screen; where the list alone is enough (inner height 700, 680 or 660 px): the shortcut list gives way first, the waveform band is not cut at the bottom', async () => {
		await gateLowWindow('AL', 'audio');
		await gateListFirst('AL', 'audio');
	});
	it('verdict: every judgement passed, no gate was stopped by the environment, every gate was judged', () => {
		const missing = EXPECTED_GATES.filter((g) => !judged.has(g));
		fact('verdict', fails.length === 0 && environments.length === 0 && missing.length === 0 ? 'all judgements passed' : 'not green', { fails, environments, missing });
		if (fails.length > 0 || environments.length > 0 || missing.length > 0) {
			throw new Error(
				`req105 gate: ${fails.length} judgement(s) failed, ${environments.length} environment stop(s), never judged: ${missing.join(', ') || 'none'}\n${[...fails, ...environments].join('\n')}`,
			);
		}
	});
});
