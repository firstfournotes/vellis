import { browser } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
	clickExplorerRow,
	installGateRecorder,
	luminance,
	pixelAt,
	readCapturedIpc,
	report,
	restoreGateRecorder,
	setIpcCapture,
	shotBitmap,
	waitForAppMounted,
	waitForExplorerRow,
	type CapturedIpc,
} from '../gate-helpers';

/**
 * Issue #970 (the colours of the terminal alone: View ▸ Appearance ▸ Terminal ▸ Same as App / Light / Dark) —
 * AC-970-7, the device gate against the live webview of a webdriver build on a real, unlocked screen.
 *
 * The user's condition (Issue #970): Claude Code runs in a tmux tab, so every colour judgement is made on two tmux
 * tabs (要件111 契約9: there is no tmux-less terminal tab any more — every terminal is a session in tmux): the tab of a
 * Terminal session made by File ▸ New Session… ▸ Terminal (契約7: no name asked, the default name; its TerminalView
 * attaches with `tmux_open`) AND the tab of a session made outside Vellis, opened from its row in the Sessions panel.
 * Both live on a THROWAWAY tmux server (TMUX_TMPDIR under the gate's short base — the app's tmux client makes its
 * sessions there too —, the spec's `tmux -S <that socket>`; never the user's server). No tmux installed → the gate
 * fails with the reason (an `environment` row), never a skip: the verdict is red.
 *
 * The menu is the real one: View ▸ Appearance ▸ Light / Dark (the app's mode) and View ▸ Appearance ▸ Terminal ▸ …
 * are pressed by AX (scripts/gate-device/submenu.swift, pid-pinned, `press <pid> View Appearance [Terminal] <item>`)
 * and the checks of Terminal ▸ are read by AX (`items <pid> View Appearance Terminal`: AXMenuItemMarkChar). Nothing
 * writes the setting through webdriver; without VELLIS_GATE_SUBMENU the gates stop as `environment` (red).
 * File ▸ Duplicate Window is pressed by axtool (`menupress`), and only when that press fails is the item's event sent.
 *
 * Light / dark is judged by the WCAG relative luminance of computed colours (dark ≤ DARK_MAX, light ≥ LIGHT_MIN),
 * not by fixed colour values; themes/default.json's light / dark `color-terminal-background` are read at run time,
 * checked to fall on the right side of those bounds, and the terminal's ground is also compared with them.
 * What a terminal shows is read from:
 *   - xterm.js's own background: the inline background of `.xterm .xterm-scrollable-element`, which xterm.js 6 sets
 *     from its theme (`colors.background`) on every theme change — the WebGL canvas is drawn from the same theme
 *   - the ground around it: the computed background of the component's root `.terminal-view`
 *     (`--color-terminal-background`)
 *   - a fact: one screenshot pixel patch inside `.xterm-screen` (the canvas as the screen shows it), with its class
 * The document's ground is the painted background of `.viewer-main[data-tab-id]` (the nearest ancestor that paints),
 * the tab strip's the same from `.tab-strip` of the focused group, and the body's canvas.
 *
 * `main` (run-gate-spec.sh issue970 main; one JSON line per judgement in `$VELLIS_GATE_SHOTS/issue970-report.jsonl`):
 *   T0  View ▸ Appearance holds a `Terminal` submenu right after System; its items are Same as App, Light, Dark;
 *       at the start only Same as App is checked (settings.json has no `appearance.terminalTheme`)
 *   T1  a document tab (notes.md) and a Terminal session's tab: File ▸ New Session…'s event to this window opens the
 *       Sessions panel's kind menu, Terminal is chosen → `tmux_new_session` with no name (`''`) and `shell`, its answer
 *       names the session; the tab in front is titled with that name only (契約11); `tmux_open` answered an id; the
 *       app's tmux client is attached to that session on the throwaway server
 *   T2  a tmux tab of a session made outside Vellis: a session on the throwaway tmux server, opened from its row in the
 *       Sessions panel (`tmux_open` answered; the app's tmux client is attached to that server)
 *   T3  app Light (View ▸ Appearance ▸ Light by AX) + Terminal ▸ Same as App: both terminals light (they follow the app)
 *   T4  Terminal ▸ Dark (AX) with the app Light: both terminals dark (xterm.js and the ground; the ground equals the
 *       theme's dark terminal background); the document's ground, the body and the tab strip stay light; only Dark
 *       is checked; settings.json: `appearance.terminalTheme` = "dark", inserted right after `appearance.theme`, every
 *       other key with its value and in its order
 *   T5  app Dark (AX) + Terminal ▸ Light (AX): both terminals light (= the theme's light terminal background), the
 *       document, the body and the tab strip dark; only Light checked; settings.json "light", the rest kept
 *   T6  Terminal ▸ Same as App (AX) with the app Dark: both terminals dark; then app Light (AX): both light; only Same
 *       as App checked; settings.json "app", the rest kept
 *   T7  every window: Terminal ▸ Dark (AX); File ▸ Duplicate Window (AX); in the second window a Terminal session's
 *       tab (New Session… ▸ Terminal there) → dark from the start; Terminal ▸ Light (AX) → the terminals of BOTH windows light; Terminal ▸ Dark (AX) → both
 *       dark (the second window is left open)
 *   T8  the state left for `restart`: the app Light, Terminal ▸ Dark checked only, settings.json "dark"
 * `restart` (the same VELLIS_GATE_HOME, a new app):
 *   R1  at launch, before anything is pressed: only Terminal ▸ Dark is checked; settings.json "dark", the rest kept
 *   R2  a Terminal session's tab (New Session… ▸ Terminal) and a tmux tab of a session made outside Vellis, opened
 *       after the launch: both dark without any menu press; then app Light (AX): the terminals stay dark, the document /
 *       body / tab strip light. (The run's tmux server is new: a tab of the main run restored under the same session
 *       name is the one brought to the front — the tab is found by its title, the session's name.)
 * Both: the user's real ~/.config/vellis/settings.json is not written (its size and mtime, or its absence, are the
 * same at the end); the app's settings.json is under the throwaway home (checked first: the gate refuses otherwise).
 * The last `it` fails when any judgement failed, any gate was stopped by the environment or never judged, so the wdio
 * exit status is the verdict — an environment stop is never green.
 *
 * Build and run (from the repository root; no screen lock; this terminal needs the Accessibility permission for AX):
 *   pnpm tauri build --debug --no-bundle -f webdriver,dev-features
 *   cp src-tauri/target/debug/vellis <out>/vellis-gate970
 *   xcrun swiftc -O scripts/gate-device/axtool.swift  -o <out>/axtool
 *   xcrun swiftc -O scripts/gate-device/submenu.swift -o <out>/submenu
 *   export VELLIS_GATE_BIN=<out>/vellis-gate970 VELLIS_GATE_AXTOOL=<out>/axtool VELLIS_GATE_OUT=<out> VELLIS_GATE_SUBMENU=<out>/submenu
 *   VELLIS_GATE_HOME=<tmp> VELLIS_GATE_QUIT_WAIT=15 scripts/gate-device/run-gate-spec.sh issue970 main
 *   VELLIS_GATE_HOME=<tmp> scripts/gate-device/run-gate-spec.sh issue970 restart
 * (tauri-webdriver on PATH: `cargo install tauri-webdriver`; tmux from Homebrew for T2 / R2.) Runs only under that
 * script (VELLIS_GATE_DEVICE=1); self-skipping otherwise. Written 2026-12-10 without being run on a device: the
 * red / green verdict belongs to the runner.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const VARIANT = process.env.VELLIS_GATE_VARIANT ?? 'main';
const REPORT = 'issue970-report.jsonl';
const axtool = process.env.VELLIS_GATE_AXTOOL ?? '';
const submenuTool = process.env.VELLIS_GATE_SUBMENU ?? '';
const bin = process.env.VELLIS_GATE_BIN ?? '';
const root = process.env.VELLIS_E2E_INITIAL_ROOT ?? '';
const appHome = process.env.VELLIS_E2E_APP_HOME ?? '';
const configHome = process.env.XDG_CONFIG_HOME ?? '';
const base = process.env.VELLIS_GATE_ISSUE970_BASE ?? '';
const seedFile = process.env.VELLIS_GATE_ISSUE970_SEED ?? '';
const tmuxTmp = process.env.TMUX_TMPDIR ?? '';

const pause = (ms: number) => browser.pause(ms);
const fileUri = (abs: string) => `file://${abs.split(path.sep).join('/')}`;

/** The app's settings file in the throwaway home, and the user's real one (only its stat is read). */
const settingsPath = configHome ? path.join(configHome, 'vellis', 'settings.json') : '';
const realSettingsPath = path.join(os.homedir(), '.config', 'vellis', 'settings.json');
const TERMINAL_KEY = 'appearance.terminalTheme';
const THEME_KEY = 'appearance.theme';

/** The words of the product (src-tauri/src/menu.rs, src/lib/layout/tab-menu.ts, src/lib/layout/tab-content.ts). */
const TERMINAL_SUBMENU = 'Terminal';
const TERMINAL_ITEMS = ['Same as App', 'Light', 'Dark'] as const;
type TerminalChoice = 'app' | 'light' | 'dark';
const LABEL_OF: Record<TerminalChoice, (typeof TERMINAL_ITEMS)[number]> = { app: 'Same as App', light: 'Light', dark: 'Dark' };
/** File ▸ New Session… (src/lib/layout/tab-menu.ts MENU_NEW_SESSION_EVENT) and its kind (src/lib/tmux-panel.ts TMUX_LAUNCH_LABELS). */
const NEW_SESSION_EVENT = 'menu_new_session';
const TERMINAL_KIND = 'Terminal';
/** The Sessions panel's kind menu and its items (src/components/SessionsPanel.svelte). */
const LAUNCH_MENU = '.sessions-menu-launch[role="menu"]';
const LAUNCH_ITEM = `${LAUNCH_MENU} button.sessions-menu-item[role="menuitem"]`;
const DUPLICATE_WINDOW_EVENT = 'menu_duplicate_window';
const EMPTY_TAB_TITLE = 'New Tab';
const DOC = 'notes.md';
const TMUX_SESSION = 'issue970gate';

/** Relative luminance bounds: at most DARK_MAX is dark, at least LIGHT_MIN is light (WCAG 2.x). */
const DARK_MAX = 0.2;
const LIGHT_MIN = 0.5;
type Shade = 'dark' | 'light' | 'mid' | 'none';

// --- judgement (as req76-stage2-gate.e2e.ts) ---------------------------------------------------

const fails: string[] = [];
const environments: string[] = [];
const judged = new Set<string>();

function judge(gate: string, item: string, pass: boolean, extra: Record<string, unknown> = {}): boolean {
	judged.add(gate);
	report(REPORT, { gate, variant: VARIANT, item, pass, ...extra });
	if (!pass) fails.push(`${gate}: ${item}`);
	return pass;
}
function fact(gate: string, item: string, extra: Record<string, unknown> = {}): void {
	report(REPORT, { gate, variant: VARIANT, item, ...extra });
}
/** The environment, not the product, stopped `gate`: one `environment` row (no `pass`), the `it` ends. */
function environment(gate: string, reason: string, extra: Record<string, unknown> = {}): never {
	environments.push(`${gate}: ${reason}`);
	report(REPORT, { gate: 'environment', for: gate, variant: VARIANT, reason, ...extra });
	throw new Error(`environment (${gate}): ${reason}`);
}
/** A product judgement the rest of the `it` depends on: judged, and the `it` ends when it failed. */
function must(gate: string, item: string, pass: boolean, extra: Record<string, unknown> = {}): void {
	if (!judge(gate, item, pass, extra)) throw new Error(`${gate}: ${item}`);
}

// --- colours -----------------------------------------------------------------------------------

function alphaOf(css: string): number {
	const m = /rgba?\(([^)]+)\)/.exec(css);
	if (!m) return css.trim().startsWith('#') ? 1 : 0;
	const parts = (m[1] ?? '').split(/[,\s/]+/).filter(Boolean);
	return parts.length >= 4 ? Number(parts[3]) : 1;
}
function shade(css: string | null | undefined): Shade {
	if (!css || alphaOf(css) === 0) return 'none';
	let l: number;
	try {
		l = luminance(css);
	} catch {
		return 'none';
	}
	if (l <= DARK_MAX) return 'dark';
	if (l >= LIGHT_MIN) return 'light';
	return 'mid';
}
function lum(css: string | null | undefined): number | null {
	if (!css || alphaOf(css) === 0) return null;
	try {
		return Math.round(luminance(css) * 1000) / 1000;
	} catch {
		return null;
	}
}
/** `#rrggbb` / `rgb()` → `r,g,b` for an equality check of opaque colours. */
function rgbKey(css: string | null | undefined): string | null {
	if (!css) return null;
	const hex = /^#([0-9a-f]{6})$/i.exec(css.trim());
	if (hex) {
		const n = parseInt(hex[1] ?? '0', 16);
		return `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`;
	}
	const m = /rgba?\(([^)]+)\)/.exec(css);
	if (!m) return null;
	const p = (m[1] ?? '').split(/[,\s/]+/).filter(Boolean).map(Number);
	return `${Math.round(p[0] ?? -1)},${Math.round(p[1] ?? -1)},${Math.round(p[2] ?? -1)}`;
}

/** themes/default.json's terminal grounds (the gate runs from the repository root). */
interface ThemeGrounds {
	light: string;
	dark: string;
}
function themeGrounds(): ThemeGrounds {
	const file = path.resolve(process.cwd(), 'themes', 'default.json');
	const theme = JSON.parse(fs.readFileSync(file, 'utf8')) as { light: Record<string, string>; dark: Record<string, string> };
	return { light: theme.light['color-terminal-background'] ?? '', dark: theme.dark['color-terminal-background'] ?? '' };
}

// --- the tools (pid-pinned child processes, as req76 / req90) ------------------------------------

function tool(exe: string, args: string[]): Record<string, unknown>[] {
	let out: string;
	try {
		out = execFileSync(exe, args, { encoding: 'utf8', timeout: 30_000, env: { ...process.env, AXTOOL_EXPECT_EXE: bin } });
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

/** The app's AX windows (a fact only; -1 when AX could not read them). */
function axWindowCount(pid: number): number {
	try {
		return ax(['axwins', String(pid)]).length;
	} catch {
		return -1;
	}
}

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

interface MenuItem {
	title: string;
	enabled: boolean;
	separator?: boolean;
	submenu?: boolean;
	mark?: string;
}
/** The items of View ▸ <path …> by AX (submenu.swift). */
function menuItems(gate: string, pid: number, pathInView: string[]): MenuItem[] {
	if (!submenuTool) environment(gate, 'VELLIS_GATE_SUBMENU is not set (build scripts/gate-device/submenu.swift): the real menu cannot be read');
	try {
		return tool(submenuTool, ['items', String(pid), 'View', ...pathInView]) as unknown as MenuItem[];
	} catch (e) {
		environment(gate, `AX could not read View ▸ ${pathInView.join(' ▸ ')}: ${String(e)}`);
	}
}
/** AXPress View ▸ <path …> ▸ <item> (submenu.swift): the real menu item, its own action in the app. */
function pressMenu(gate: string, pid: number, pathInView: string[], item: string): Record<string, unknown> {
	if (!submenuTool) environment(gate, 'VELLIS_GATE_SUBMENU is not set (build scripts/gate-device/submenu.swift): the real menu cannot be pressed');
	let r: Record<string, unknown>;
	try {
		r = tool(submenuTool, ['press', String(pid), 'View', ...pathInView, item])[0] ?? {};
	} catch (e) {
		environment(gate, `AX could not press View ▸ ${[...pathInView, item].join(' ▸ ')}: ${String(e)}`);
	}
	fact(gate, `pressed View ▸ ${[...pathInView, item].join(' ▸ ')} (AX)`, { answer: r });
	if (r.press_err !== 0) environment(gate, `AXPress of View ▸ ${[...pathInView, item].join(' ▸ ')} returned ${String(r.press_err)}`, { answer: r });
	return r;
}
const pressTerminal = (gate: string, pid: number, choice: TerminalChoice) => pressMenu(gate, pid, ['Appearance', TERMINAL_SUBMENU], LABEL_OF[choice]);
const pressAppMode = (gate: string, pid: number, mode: 'Light' | 'Dark') => pressMenu(gate, pid, ['Appearance'], mode);

/** The checks of Terminal ▸ (title → mark). */
function terminalChecks(gate: string, pid: number): { items: MenuItem[]; checked: string[] } {
	const items = menuItems(gate, pid, ['Appearance', TERMINAL_SUBMENU]);
	return { items, checked: items.filter((i) => (i.mark ?? '') !== '').map((i) => i.title) };
}
/** Judge that only `choice`'s item is checked (polled: the handler puts the checks right after the press). */
async function judgeChecks(gate: string, pid: number, choice: TerminalChoice): Promise<void> {
	const want = LABEL_OF[choice];
	let c = terminalChecks(gate, pid);
	const deadline = Date.now() + 4_000;
	while (!(c.checked.length === 1 && c.checked[0] === want) && Date.now() < deadline) {
		await pause(250);
		c = terminalChecks(gate, pid);
	}
	judge(gate, `View ▸ Appearance ▸ Terminal: only ${want} is checked (AX)`, c.checked.length === 1 && c.checked[0] === want, { checked: c.checked, items: c.items });
}

// --- events to THIS window only ------------------------------------------------------------------

/**
 * Emit a menu event to this window only (`emit_to` its label). The app's listeners are per window (src/lib/events.ts),
 * but a global `emit` reaches every window's listeners — with two windows, `emitMenu` would open a terminal in both.
 */
async function emitHere(event: string): Promise<void> {
	const res = await browser.executeAsync<string, [string]>((ev, done) => {
		const internals = (window as unknown as {
			__TAURI_INTERNALS__: {
				invoke: (cmd: string, args?: unknown) => Promise<unknown>;
				metadata?: { currentWindow?: { label?: string }; currentWebview?: { label?: string } };
			};
		}).__TAURI_INTERNALS__;
		const label = internals.metadata?.currentWebview?.label ?? internals.metadata?.currentWindow?.label;
		if (!label) {
			done('no window label in __TAURI_INTERNALS__.metadata');
			return;
		}
		internals.invoke('plugin:event|emit_to', { target: { kind: 'AnyLabel', label }, event: ev, payload: null }).then(
			() => done('ok'),
			(e) => done(String(e)),
		);
	}, event);
	if (res !== 'ok') throw new Error(`emit_to ${event} failed: ${res}`);
}

// --- tabs ----------------------------------------------------------------------------------------

interface TabInfo {
	id: string;
	title: string;
	selected: boolean;
	group: string;
	focused: boolean;
}
async function tabs(): Promise<TabInfo[]> {
	return browser.execute(() =>
		Array.from(document.querySelectorAll<HTMLElement>('.group[data-group-id] .tab-strip .tab[data-tab-id]')).map((el) => {
			const g = el.closest<HTMLElement>('.group[data-group-id]');
			return {
				id: el.dataset.tabId ?? '',
				title: (el.querySelector('.tab-title')?.textContent ?? '').trim(),
				selected: el.getAttribute('aria-selected') === 'true',
				group: g?.dataset.groupId ?? '',
				focused: g?.dataset.focused === 'true',
			};
		}),
	);
}
const frontTab = (list: TabInfo[]) => list.find((t) => t.focused && t.selected) ?? null;

async function waitFor<T>(read: () => Promise<T>, ok: (v: T) => boolean, timeout: number, step = 250): Promise<{ value: T; ok: boolean }> {
	const deadline = Date.now() + timeout;
	let value = await read();
	while (!ok(value) && Date.now() < deadline) {
		await pause(step);
		value = await read();
	}
	return { value, ok: ok(value) };
}

async function activateTab(id: string): Promise<boolean> {
	await browser.execute((tid) => {
		document.querySelector<HTMLElement>(`.tab-strip .tab[data-tab-id="${tid}"]`)?.click();
	}, id);
	return (await waitFor(tabs, (list) => frontTab(list)?.id === id, 5_000)).ok;
}

async function holdsTerminal(tabId: string): Promise<boolean> {
	return browser.execute((tid) => document.querySelector(`.tab-panel[data-tab-id="${tid}"] .xterm`) !== null, tabId);
}

/**
 * The tab a terminal opened in (as req76-stage2-gate.e2e.ts openedTerminalTab): a tab not in `before`, or — when the
 * tab in front was the empty `New Tab` — that same tab, now holding an xterm.js terminal under the same id.
 */
async function openedTerminalTab(before: TabInfo[], timeout: number): Promise<TabInfo | null> {
	const ids = new Set(before.map((t) => t.id));
	const front = frontTab(before);
	const emptyFront = front && front.title === EMPTY_TAB_TITLE ? front.id : null;
	const read = async (): Promise<TabInfo | null> => {
		const list = await tabs();
		const added = list.find((t) => !ids.has(t.id));
		if (added) return added;
		if (emptyFront === null) return null;
		const same = list.find((t) => t.id === emptyFront);
		if (!same || same.title === EMPTY_TAB_TITLE) return null;
		return (await holdsTerminal(same.id)) ? same : null;
	};
	return (await waitFor(read, (v) => v !== null, timeout)).value;
}

function sessionOf(list: CapturedIpc[], cmd: string): { id: number | null; entry: CapturedIpc | null } {
	const entry = list.find((c) => c.cmd === cmd) ?? null;
	const body = entry?.body as { id?: unknown } | null | undefined;
	return { id: typeof body?.id === 'number' ? body.id : null, entry };
}

/** Open a tmux tab by `start`; the tab holding it, once its session answered (`cmd`) and xterm.js is in the panel. */
async function startTerminal(gate: string, start: () => Promise<void>, cmd: 'tmux_open'): Promise<TabInfo> {
	const before = await tabs();
	const mark = (await readCapturedIpc()).length;
	await start();
	const tab = await openedTerminalTab(before, 15_000);
	must(gate, 'a terminal tab opened (a new tab, or the empty tab in front replaced in place)', tab !== null, { before });
	const xt = await waitFor(() => holdsTerminal(tab!.id), (v) => v, 15_000);
	must(gate, 'the tab holds an xterm.js terminal', xt.ok, { tab });
	const s = await waitFor(async () => sessionOf((await readCapturedIpc()).slice(mark), cmd), (v) => v.id !== null, 15_000);
	must(gate, `${cmd} answered a session`, s.value.id !== null, { entry: s.value.entry });
	return (await tabs()).find((t) => t.id === tab!.id) ?? tab!;
}

// --- reading the colours ---------------------------------------------------------------------------

interface Paint {
	color: string;
	from: string;
}
interface TerminalReading {
	tabId: string;
	present: boolean;
	/** `.terminal-view`'s computed background (`--color-terminal-background`). */
	ground: string | null;
	/** xterm.js's own background: `.xterm-scrollable-element`'s (inline, from its theme). */
	xterm: string | null;
	viewport: string | null;
	/** The custom property put on the root (Light / Dark), '' for Same as App. */
	inlineToken: string;
	screen: { x: number; y: number; width: number; height: number } | null;
}
interface ChromeReading {
	dataTheme: string | null;
	effective: 'light' | 'dark';
	body: Paint;
	strip: Paint | null;
}

async function readTerminal(tabId: string): Promise<TerminalReading> {
	return browser.execute((tid) => {
		const panel = document.querySelector<HTMLElement>(`.tab-panel[data-tab-id="${tid}"]`);
		const view = panel?.querySelector<HTMLElement>('.terminal-view') ?? null;
		const scroll = panel?.querySelector<HTMLElement>('.xterm .xterm-scrollable-element') ?? null;
		const viewport = panel?.querySelector<HTMLElement>('.xterm .xterm-viewport') ?? null;
		const screenEl = panel?.querySelector<HTMLElement>('.xterm-screen') ?? null;
		const r = screenEl?.getBoundingClientRect();
		return {
			tabId: tid,
			present: !!view,
			ground: view ? getComputedStyle(view).backgroundColor : null,
			xterm: scroll ? getComputedStyle(scroll).backgroundColor : null,
			viewport: viewport ? getComputedStyle(viewport).backgroundColor : null,
			inlineToken: view ? view.style.getPropertyValue('--color-terminal-background').trim() : '',
			screen: r && r.width > 0 && r.height > 0 ? { x: r.x, y: r.y, width: r.width, height: r.height } : null,
		};
	}, tabId);
}

/** The nearest painted background from `selector` up (the body's / html's at the end). */
async function paintOf(selector: string): Promise<Paint | null> {
	return browser.execute((sel) => {
		const start = document.querySelector<HTMLElement>(sel);
		if (!start) return null;
		const transparent = (c: string) => c === 'transparent' || /rgba\([^)]*,\s*0\)$/.test(c.replace(/\s+/g, ' ')) || /\/\s*0\)$/.test(c);
		for (let el: HTMLElement | null = start; el; el = el.parentElement) {
			const c = getComputedStyle(el).backgroundColor;
			if (!transparent(c)) return { color: c, from: `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? `.${el.className.trim().split(/\s+/).join('.')}` : ''}` };
		}
		return { color: 'rgba(0, 0, 0, 0)', from: 'none' };
	}, selector);
}

async function readChrome(): Promise<ChromeReading> {
	const mode = await browser.execute(() => {
		const a = document.documentElement.getAttribute('data-theme');
		const effective: 'light' | 'dark' = a === 'light' || a === 'dark' ? a : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
		return { dataTheme: a, effective };
	});
	const html = await paintOf('html');
	const bodyOwn = await paintOf('body');
	return {
		...mode,
		body: bodyOwn && bodyOwn.from !== 'none' ? bodyOwn : (html ?? { color: 'rgba(0, 0, 0, 0)', from: 'none' }),
		strip: await paintOf('.group[data-group-id][data-focused="true"] .tab-strip'),
	};
}

/** A fact: the screen's pixels inside `.xterm-screen` (or `rect`), as one median luminance and its class. */
async function pixelFact(gate: string, name: string, rect: { x: number; y: number; width: number; height: number } | null): Promise<void> {
	if (!rect) {
		fact(gate, `pixels of ${name}: no box on screen`, {});
		return;
	}
	try {
		const { file, bmp, dpr } = await shotBitmap(`issue970-${VARIANT}-${gate}-${name}`);
		const ls: number[] = [];
		for (const fx of [0.55, 0.7, 0.85]) {
			for (const fy of [0.6, 0.75, 0.9]) {
				const px = Math.round((rect.x + rect.width * fx) * dpr);
				const py = Math.round((rect.y + rect.height * fy) * dpr);
				if (px < 0 || py < 0 || px >= bmp.width || py >= bmp.height) continue;
				const [r, g, b] = pixelAt(bmp, px, py);
				ls.push(luminance(`rgb(${r}, ${g}, ${b})`));
			}
		}
		ls.sort((a, b) => a - b);
		const median = ls.length ? ls[Math.floor(ls.length / 2)]! : null;
		fact(gate, `pixels of ${name} (fact: the screen as drawn)`, {
			file,
			samples: ls.length,
			median: median === null ? null : Math.round(median * 1000) / 1000,
			shade: median === null ? 'none' : median <= DARK_MAX ? 'dark' : median >= LIGHT_MIN ? 'light' : 'mid',
		});
	} catch (e) {
		fact(gate, `pixels of ${name}: no screenshot`, { error: String(e) });
	}
}

interface Terminals {
	/** The tab of a Terminal session made by New Session… ▸ Terminal (要件111 契約7). */
	plain: TabInfo | null;
	/** The tab of a session made outside Vellis, opened from its row in the Sessions panel. */
	tmux: TabInfo | null;
	doc: TabInfo | null;
}

/** Wait until the terminal in `tab` shows `want` in xterm.js and the ground (activating it first). */
async function waitTerminalShade(tab: TabInfo, want: 'light' | 'dark', timeout = 8_000): Promise<TerminalReading> {
	await activateTab(tab.id);
	return (await waitFor(() => readTerminal(tab.id), (r) => shade(r.xterm) === want && shade(r.ground) === want, timeout)).value;
}

/**
 * Judge every terminal of this window (`want`), and the document / body / tab strip (`chrome`, the app's shade).
 * `exact`: the theme's terminal ground the terminals must show (themes/default.json), or null.
 */
async function judgeWindow(gate: string, label: string, t: Terminals, want: 'light' | 'dark', chrome: 'light' | 'dark' | null, exact: string | null): Promise<void> {
	for (const [kind, tab] of [['Terminal session tab', t.plain], ['tmux tab', t.tmux]] as const) {
		if (!tab) {
			fact(gate, `${label}: no ${kind} to judge (see its gate)`, {});
			continue;
		}
		const r = await waitTerminalShade(tab, want);
		judge(gate, `${label}: the ${kind}'s xterm.js background is ${want}`, shade(r.xterm) === want, { reading: r, luminance: lum(r.xterm) });
		judge(gate, `${label}: the ${kind}'s ground (.terminal-view) is ${want}`, shade(r.ground) === want, { reading: r, luminance: lum(r.ground) });
		if (exact !== null) {
			judge(gate, `${label}: the ${kind}'s ground and xterm.js background are the theme's ${want} terminal background (${exact})`, rgbKey(r.ground) === rgbKey(exact) && rgbKey(r.xterm) === rgbKey(exact), { ground: r.ground, xterm: r.xterm, expected: exact });
		}
		await pixelFact(gate, `${label.replace(/[^a-z0-9]+/gi, '-')}-${kind.replace(/ /g, '-')}`, r.screen);
	}
	if (chrome === null) return;
	if (t.doc) {
		await activateTab(t.doc.id);
		const doc = await waitFor(() => paintOf(`.viewer-main[data-tab-id="${t.doc!.id}"]`), (p) => shade(p?.color) === chrome, 5_000);
		judge(gate, `${label}: the document's ground is ${chrome} (the app's mode)`, shade(doc.value?.color) === chrome, { paint: doc.value, luminance: lum(doc.value?.color) });
		const rect = await browser.execute((tid) => {
			const r = document.querySelector(`.viewer-main[data-tab-id="${tid}"]`)?.getBoundingClientRect();
			return r && r.width > 0 && r.height > 0 ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
		}, t.doc.id);
		await pixelFact(gate, `${label.replace(/[^a-z0-9]+/gi, '-')}-document`, rect);
	} else {
		fact(gate, `${label}: no document tab to judge`, {});
	}
	const c = await readChrome();
	judge(gate, `${label}: the app's mode is ${chrome} (<html data-theme> / the OS)`, c.effective === chrome, { chrome: c });
	judge(gate, `${label}: the body's ground is ${chrome}`, shade(c.body.color) === chrome, { body: c.body, luminance: lum(c.body.color) });
	judge(gate, `${label}: the tab strip's ground is ${chrome}`, !!c.strip && shade(c.strip.color) === chrome, { strip: c.strip, luminance: lum(c.strip?.color) });
}

// --- settings.json -----------------------------------------------------------------------------

type Json = Record<string, unknown>;
function readSettings(): { text: string | null; parsed: Json | null; error: string | null } {
	try {
		const text = fs.readFileSync(settingsPath, 'utf8');
		try {
			return { text, parsed: JSON.parse(text) as Json, error: null };
		} catch (e) {
			return { text, parsed: null, error: String(e) };
		}
	} catch (e) {
		return { text: null, parsed: null, error: String(e) };
	}
}
/** The seed's keys with `appearance.terminalTheme` where the app puts it: right after `appearance.theme` (else first). */
function expectedKeys(seed: Json): string[] {
	const keys = Object.keys(seed);
	if (keys.includes(TERMINAL_KEY)) return keys;
	const at = keys.indexOf(THEME_KEY);
	return at < 0 ? [TERMINAL_KEY, ...keys] : [...keys.slice(0, at + 1), TERMINAL_KEY, ...keys.slice(at + 1)];
}
async function judgeSettings(gate: string, seed: Json, choice: TerminalChoice): Promise<void> {
	const r = await waitFor(async () => readSettings(), (s) => s.parsed?.[TERMINAL_KEY] === choice, 5_000);
	const s = r.value;
	judge(gate, `settings.json: ${TERMINAL_KEY} is "${choice}"`, s.parsed?.[TERMINAL_KEY] === choice, { value: s.parsed?.[TERMINAL_KEY], error: s.error });
	const keys = s.parsed ? Object.keys(s.parsed) : [];
	const want = expectedKeys(seed);
	judge(gate, `settings.json: the keys keep their order, ${TERMINAL_KEY} right after ${THEME_KEY}`, JSON.stringify(keys) === JSON.stringify(want), { keys, expected: want });
	const changed = Object.keys(seed).filter((k) => k !== TERMINAL_KEY && JSON.stringify(s.parsed?.[k]) !== JSON.stringify(seed[k]));
	judge(gate, 'settings.json: every other key keeps its value', !!s.parsed && changed.length === 0, { changed });
}

function realSettingsStat(): { exists: boolean; size: number | null; mtimeMs: number | null } {
	try {
		const st = fs.statSync(realSettingsPath);
		return { exists: true, size: st.size, mtimeMs: st.mtimeMs };
	} catch {
		return { exists: false, size: null, mtimeMs: null };
	}
}

// --- the throwaway tmux server ---------------------------------------------------------------------

const tmuxSock = tmuxTmp ? path.join(tmuxTmp, `tmux-${process.getuid?.() ?? 0}`, 'default') : '';
const tmuxBin = ['/opt/homebrew/bin/tmux', '/usr/local/bin/tmux'].find((p) => fs.existsSync(p)) ?? '';
/** The gate's tmux: always `-S <throwaway socket>` under the gate's base, never TMUX from this process. */
function tmux(args: string[]): string {
	if (!tmuxSock || !base || !tmuxSock.startsWith(base)) throw new Error(`refusing tmux: the socket ${tmuxSock} is not under the gate's base ${base}`);
	return execFileSync(tmuxBin, ['-S', tmuxSock, ...args], {
		encoding: 'utf8',
		timeout: 15_000,
		env: { HOME: appHome, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'en_US.UTF-8', TERM: 'xterm-256color', SHELL: os.userInfo().shell ?? '/bin/zsh', TMUX_TMPDIR: tmuxTmp },
	});
}

/** The session names on the throwaway server; none while that server is not running (its socket not there yet). */
function tmuxSessions(): string[] {
	if (!fs.existsSync(tmuxSock)) return [];
	try {
		return tmux(['list-sessions', '-F', '#{session_name}']).split('\n').filter(Boolean);
	} catch {
		return [];
	}
}

/** The app's tmux must reach the gate's throwaway server only (TMUX_TMPDIR under the base); else the gate stops. */
function requireThrowawayTmux(gate: string): void {
	if (!tmuxBin) environment(gate, 'tmux is not installed (/opt/homebrew/bin/tmux, /usr/local/bin/tmux): the tmux tabs of the user’s condition cannot be judged');
	if (!tmuxTmp || !base || !tmuxTmp.startsWith(base)) environment(gate, `TMUX_TMPDIR (${tmuxTmp}) is not the gate's throwaway folder under ${base}; refusing to touch tmux`);
}

/** The app's tmux clients on the throwaway server, by session name (a judgement's `extra` carries the error). */
function tmuxClients(): { clients: string[]; error: string | null } {
	try {
		return { clients: tmux(['list-clients', '-F', '#{session_name}']).split('\n').filter(Boolean), error: null };
	} catch (e) {
		return { clients: [], error: String(e) };
	}
}

const launchMenuShown = () => browser.execute((sel) => document.querySelector(sel) !== null, LAUNCH_MENU);

/**
 * File ▸ New Session… to THIS window (要件111 契約7): the Sessions panel (revealed when hidden) opens its kind menu. The
 * panel opens it only once tmux answered its first read, so the event is sent again until the menu is up.
 */
async function openLaunchMenu(gate: string): Promise<void> {
	const shown = await waitFor(
		async () => {
			if (await launchMenuShown()) return true;
			await emitHere(NEW_SESSION_EVENT);
			await pause(700);
			return launchMenuShown();
		},
		(v) => v,
		20_000,
		300,
	);
	must(gate, 'File ▸ New Session… opened the Sessions panel’s kind menu', shown.ok, {});
}

/**
 * A Terminal session's tab (要件111 契約7・9 — the only way to a terminal in a local root's window): New Session… ▸
 * Terminal. The page asks Rust for a session with no name (`tmux_new_session` name '' and launch `shell`; Rust gives it
 * the default name on the throwaway server) and opens it in a tmux tab, which attaches with `tmux_open`. The tab = the
 * one in front titled with the session's name only (契約11): a new tab, the empty tab replaced, or — after a restart —
 * the restored tab of a session of that name.
 */
async function startSessionTab(gate: string): Promise<{ tab: TabInfo; name: string }> {
	requireThrowawayTmux(gate);
	const mark = (await readCapturedIpc()).length;
	await openLaunchMenu(gate);
	const items = await browser.execute((sel) => Array.from(document.querySelectorAll<HTMLButtonElement>(sel)).map((b) => ({ label: (b.textContent ?? '').trim(), disabled: b.disabled })), LAUNCH_ITEM);
	fact(gate, 'the kind menu of New Session…', { items });
	const clicked = await browser.execute(
		(sel, label) => {
			const b = Array.from(document.querySelectorAll<HTMLButtonElement>(sel)).find((x) => (x.textContent ?? '').trim() === label);
			if (!b || b.disabled) return false;
			b.click();
			return true;
		},
		LAUNCH_ITEM,
		TERMINAL_KIND,
	);
	must(gate, `the kind menu’s ${TERMINAL_KIND} item was chosen`, clicked, { items });
	const made = await waitFor(async () => (await readCapturedIpc()).slice(mark).find((c) => c.cmd === 'tmux_new_session') ?? null, (c) => c !== null, 20_000);
	const answer = made.value?.body as { name?: unknown } | null | undefined;
	const name = typeof answer?.name === 'string' ? answer.name : '';
	must(gate, 'tmux_new_session answered a session (its name)', made.value?.ok === true && name !== '', { entry: made.value });
	const args = made.value?.args as { name?: unknown; launch?: unknown } | null | undefined;
	judge(gate, 'New Session… ▸ Terminal asked no name and made a shell-only session (tmux_new_session name "" and launch "shell")', args?.name === '' && args?.launch === 'shell', { args });
	const front = await waitFor(async () => frontTab(await tabs()), (t) => t !== null && t.title === name, 15_000);
	must(gate, `the tab in front is titled with the session’s name only (${name})`, front.ok, { front: front.value, name });
	const tab = front.value!;
	const xt = await waitFor(() => holdsTerminal(tab.id), (v) => v, 15_000);
	must(gate, 'the tab holds an xterm.js terminal', xt.ok, { tab });
	const s = await waitFor(async () => sessionOf((await readCapturedIpc()).slice(mark), 'tmux_open'), (v) => v.id !== null, 15_000);
	must(gate, 'tmux_open answered a session', s.value.id !== null, { entry: s.value.entry });
	const c = await waitFor(async () => tmuxClients(), (v) => v.clients.includes(name), 10_000);
	judge(gate, `the app’s tmux client is attached to ${name} on the throwaway server`, c.ok, c.value);
	return { tab: (await tabs()).find((t) => t.id === tab.id) ?? tab, name };
}

/** A tmux tab of a session made outside Vellis: a session on the throwaway server, opened from its row in the Sessions panel (as req76 L11). */
async function openTmuxTab(gate: string, pid: number): Promise<TabInfo> {
	requireThrowawayTmux(gate);
	// Each run's base (and so its socket) is new: until new-session starts the throwaway server, `list-sessions`
	// fails with "error connecting to …/default". No server yet = no session yet.
	if (!tmuxSessions().includes(TMUX_SESSION)) {
		tmux(['-f', path.join(base, 'tmux.conf'), 'new-session', '-d', '-s', TMUX_SESSION, '-x', '120', '-y', '32', '-c', root]);
	}
	fact(gate, 'a session on the throwaway tmux server', { sessions: tmux(['list-sessions', '-F', '#{session_name}\t#{session_path}']) });
	// The Sessions panel: New Session… reveals it with its kind menu; the menu is not used (Escape).
	await openLaunchMenu(gate);
	await browser.execute(() => {
		document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
	});
	const rowListed = () =>
		browser.execute(
			(name) => Array.from(document.querySelectorAll<HTMLElement>('[data-testid^="tmux-row-"] .tmux-row-name')).some((e) => (e.textContent ?? '').trim() === name),
			TMUX_SESSION,
		);
	let row = await waitFor(rowListed, (v) => v, 15_000);
	if (!row.ok) {
		// The Sessions panel reads while its window is in front (req-95.md 契約4 の 5): raise the app under test (by pid).
		fact(gate, 'the Sessions panel did not list the session yet; raising the app under test (its own window, by pid)', { raise: ax(['raise', String(pid), '0']) });
		row = await waitFor(rowListed, (v) => v, 20_000);
	}
	if (!row.ok) environment(gate, 'the Sessions panel never listed the throwaway session', {});
	const tab = await startTerminal(
		gate,
		async () => {
			await browser.execute((name) => {
				Array.from(document.querySelectorAll<HTMLElement>('[data-testid^="tmux-row-"]'))
					.find((r) => (r.querySelector('.tmux-row-name')?.textContent ?? '').trim() === name)
					?.click();
			}, TMUX_SESSION);
		},
		'tmux_open',
	);
	let clients = '';
	let clientsError: string | null = null;
	try {
		clients = tmux(['list-clients', '-F', '#{session_name}']);
	} catch (e) {
		clientsError = String(e);
	}
	judge(gate, 'the app’s tmux client is attached to the throwaway server', clients.split('\n').includes(TMUX_SESSION), { clients, error: clientsError });
	return tab;
}

async function openDocument(gate: string): Promise<TabInfo> {
	const uri = fileUri(path.join(root, DOC));
	await waitForExplorerRow(uri, { timeout: 30_000 });
	await clickExplorerRow(uri);
	const r = await waitFor(tabs, (list) => frontTab(list)?.title === DOC, 10_000);
	must(gate, `${DOC} is open in the tab in front`, r.ok, { tabs: r.value });
	return frontTab(r.value)!;
}

// =======================================================================================
describe('Issue #970 AC-970-7 — View ▸ Appearance ▸ Terminal on a Terminal session’s tab and a tmux tab (real menu, AX)', function () {
	this.timeout(900_000);
	let pid = 0;
	let seed: Json = {};
	let realBefore = realSettingsStat();
	let grounds: ThemeGrounds = { light: '', dark: '' };
	let mainHandle = '';
	const t: Terminals = { plain: null, tmux: null, doc: null };

	before(async function () {
		if (!DEVICE) this.skip();
		for (const [name, value] of Object.entries({ VELLIS_GATE_BIN: bin, VELLIS_GATE_AXTOOL: axtool, VELLIS_E2E_APP_HOME: appHome, XDG_CONFIG_HOME: configHome, VELLIS_GATE_ISSUE970_BASE: base, VELLIS_GATE_ISSUE970_SEED: seedFile, VELLIS_E2E_INITIAL_ROOT: root })) {
			if (!value) throw new Error(`${name} is not set (run through scripts/gate-device/run-gate-spec.sh issue970 main|restart)`);
		}
		// The app's settings.json must be the throwaway home's, never the user's.
		const appHomeReal = fs.realpathSync(appHome);
		const userHome = fs.realpathSync(os.homedir());
		if (appHomeReal === userHome || !path.resolve(settingsPath).startsWith(path.resolve(appHome) + path.sep) || path.resolve(settingsPath) === path.resolve(realSettingsPath)) {
			throw new Error(`refusing: the app's settings.json (${settingsPath}) is not inside the throwaway home (${appHome})`);
		}
		realBefore = realSettingsStat();
		seed = JSON.parse(fs.readFileSync(seedFile, 'utf8')) as Json;
		grounds = themeGrounds();
		report(REPORT, { gate: 'setup', variant: VARIANT, root, appHome, settingsPath, seedFile, base, tmuxTmp, tmuxSock, tmuxBin, submenuTool: !!submenuTool, grounds, bounds: { DARK_MAX, LIGHT_MIN }, realSettings: { path: realSettingsPath, ...realBefore } });
		if (shade(grounds.light) !== 'light' || shade(grounds.dark) !== 'dark') {
			throw new Error(`themes/default.json's terminal grounds (${JSON.stringify(grounds)}) are not light / dark by the bounds ${DARK_MAX} / ${LIGHT_MIN}: fix the bounds first`);
		}
		if (screenLocked()) environment('setup', 'the screen is locked (CGSSessionScreenIsLocked): AX does not reach the menu');
		await waitForAppMounted();
		await installGateRecorder();
		await setIpcCapture(['tmux_new_session', 'tmux_open']);
		pid = appPid();
		mainHandle = await browser.getWindowHandle();
		fact('setup', 'the app under test', { pid, handle: mainHandle, settings: readSettings().text });
	});

	afterEach(async function () {
		if (!DEVICE) return;
		if (this.currentTest?.state === 'failed') {
			report(REPORT, { gate: 'failed', variant: VARIANT, test: this.currentTest.title, error: String(this.currentTest.err ?? '') });
		}
	});

	after(async function () {
		if (!DEVICE) return;
		try {
			if (tmuxBin && tmuxSock && fs.existsSync(tmuxSock)) tmux(['kill-server']);
		} catch (e) {
			fact('teardown', 'tmux kill-server failed', { error: String(e) });
		}
		if (mainHandle) await browser.switchToWindow(mainHandle).catch(() => undefined);
		await restoreGateRecorder().catch(() => undefined);
	});

	if (VARIANT === 'restart') {
		it('R1: at launch, Terminal ▸ Dark is the only check and settings.json still says "dark"', async () => {
			await judgeChecks('R1', pid, 'dark');
			await judgeSettings('R1', seed, 'dark');
		});

		it('R2a: a document and a Terminal session’s tab opened after the restart are dark without any press', async () => {
			t.doc = await openDocument('R2a');
			t.plain = (await startSessionTab('R2a')).tab;
			fact('R2a', 'the app’s mode after the restart (localStorage vellis.theme)', { chrome: await readChrome() });
			await judgeWindow('R2a', 'after the restart', { ...t, tmux: null }, 'dark', null, grounds.dark);
		});

		it('R2b: a tmux tab opened after the restart is dark without any press', async () => {
			t.tmux = await openTmuxTab('R2b', pid);
			await judgeWindow('R2b', 'after the restart', { plain: null, tmux: t.tmux, doc: null }, 'dark', null, grounds.dark);
		});

		it('R2c: app Light (real menu) — the terminals stay dark, the document / body / tab strip light', async () => {
			pressAppMode('R2c', pid, 'Light');
			await judgeWindow('R2c', 'app Light + Terminal Dark after the restart', t, 'dark', 'light', grounds.dark);
			await judgeChecks('R2c', pid, 'dark');
		});
	} else {
		it('T0: View ▸ Appearance ▸ Terminal (Same as App / Light / Dark), Same as App checked at the start (AX)', async () => {
			const appearance = menuItems('T0', pid, ['Appearance']);
			const titles = appearance.map((i) => i.title);
			const at = titles.indexOf(TERMINAL_SUBMENU);
			judge('T0', 'View ▸ Appearance holds a Terminal submenu right after System', at > 0 && titles[at - 1] === 'System' && appearance[at]!.submenu === true && appearance[at]!.enabled, { items: appearance });
			const c = terminalChecks('T0', pid);
			judge('T0', 'Terminal ▸ holds Same as App, Light, Dark (in this order), all enabled', JSON.stringify(c.items.map((i) => i.title)) === JSON.stringify(TERMINAL_ITEMS) && c.items.every((i) => i.enabled), { items: c.items });
			judge('T0', 'at the start (no appearance.terminalTheme) only Same as App is checked', c.checked.length === 1 && c.checked[0] === 'Same as App', { checked: c.checked });
			const s = readSettings();
			fact('T0', 'settings.json at the start', { text: s.text, hasKey: !!s.parsed && TERMINAL_KEY in s.parsed });
		});

		it('T1: a document tab and a Terminal session’s tab (New Session… ▸ Terminal)', async () => {
			t.doc = await openDocument('T1');
			const made = await startSessionTab('T1');
			t.plain = made.tab;
			judge('T1', `the Terminal session’s tab is titled with the session’s name only (${made.name}; not Terminal, not tmux: <name>)`, t.plain.title === made.name && made.name !== 'Terminal' && !made.name.startsWith('tmux: '), { tab: t.plain, name: made.name });
		});

		it('T2: a tmux tab of a session made outside Vellis (the user’s condition: Claude Code runs in tmux)', async () => {
			t.tmux = await openTmuxTab('T2', pid);
			judge('T2', 'the tmux tab holds an xterm.js terminal', await holdsTerminal(t.tmux.id), { tab: t.tmux });
		});

		it('T3: app Light + Terminal ▸ Same as App → both terminals light (they follow the app)', async () => {
			pressAppMode('T3', pid, 'Light');
			await judgeWindow('T3', 'app Light + Same as App', t, 'light', 'light', null);
			for (const tab of [t.plain, t.tmux]) {
				if (tab) fact('T3', 'Same as App puts no colour on the terminal’s root', { tab: tab.id, inlineToken: (await readTerminal(tab.id)).inlineToken });
			}
		});

		it('T4: app Light + Terminal ▸ Dark → both terminals dark; the document, body and tab strip light; settings.json', async () => {
			pressTerminal('T4', pid, 'dark');
			await judgeWindow('T4', 'app Light + Terminal Dark', t, 'dark', 'light', grounds.dark);
			await judgeChecks('T4', pid, 'dark');
			await judgeSettings('T4', seed, 'dark');
		});

		it('T5: app Dark + Terminal ▸ Light → both terminals light; the document, body and tab strip dark; settings.json', async () => {
			pressAppMode('T5', pid, 'Dark');
			pressTerminal('T5', pid, 'light');
			await judgeWindow('T5', 'app Dark + Terminal Light', t, 'light', 'dark', grounds.light);
			await judgeChecks('T5', pid, 'light');
			await judgeSettings('T5', seed, 'light');
		});

		it('T6: Terminal ▸ Same as App → the terminals follow the app (Dark, then Light); settings.json', async () => {
			pressTerminal('T6', pid, 'app');
			await judgeWindow('T6', 'app Dark + Same as App', t, 'dark', 'dark', null);
			await judgeChecks('T6', pid, 'app');
			await judgeSettings('T6', seed, 'app');
			pressAppMode('T6', pid, 'Light');
			await judgeWindow('T6', 'app Light + Same as App', t, 'light', 'light', null);
			await judgeChecks('T6', pid, 'app');
		});

		it('T7: every window — a second window’s terminal follows Terminal ▸ from the start and on each change', async () => {
			pressTerminal('T7', pid, 'dark');
			await judgeWindow('T7', 'window 1, Terminal Dark', { ...t, doc: null }, 'dark', null, grounds.dark);
			const before = await browser.getWindowHandles();
			const wins0 = axWindowCount(pid);
			let how = 'ax';
			const pressed = ax(['menupress', String(pid), 'File', 'Duplicate Window'])[0] ?? {};
			fact('T7', 'pressed File ▸ Duplicate Window (AX)', { answer: pressed });
			if (pressed.pressed !== true) {
				how = 'event';
				await emitHere(DUPLICATE_WINDOW_EVENT);
			}
			let handles: string[] = before;
			const found = await browser
				.waitUntil(
					async () => {
						handles = await browser.getWindowHandles();
						return handles.some((h) => !before.includes(h));
					},
					{ timeout: 20_000, interval: 300 },
				)
				.then(() => true)
				.catch(() => false);
			if (!found) environment('T7', 'webdriver never listed a second window handle', { before, handles, how, axWindowsBefore: wins0, axWindowsAfter: axWindowCount(pid) });
			const second = handles.find((h) => !before.includes(h))!;
			fact('T7', 'the second window', { handle: second, how, axWindowsBefore: wins0, axWindowsAfter: axWindowCount(pid) });
			await browser.switchToWindow(second);
			await waitForAppMounted();
			await installGateRecorder();
			await setIpcCapture(['tmux_new_session', 'tmux_open']);
			const win2: Terminals = { plain: null, tmux: null, doc: null };
			win2.plain = (await startSessionTab('T7')).tab;
			await judgeWindow('T7', 'window 2 opened under Terminal Dark', win2, 'dark', null, grounds.dark);
			pressTerminal('T7', pid, 'light');
			await judgeWindow('T7', 'window 2 after Terminal Light', win2, 'light', null, grounds.light);
			await browser.switchToWindow(mainHandle);
			await judgeWindow('T7', 'window 1 after Terminal Light', { ...t, doc: null }, 'light', null, grounds.light);
			pressTerminal('T7', pid, 'dark');
			await judgeWindow('T7', 'window 1 after Terminal Dark again', { ...t, doc: null }, 'dark', null, grounds.dark);
			await browser.switchToWindow(second);
			await judgeWindow('T7', 'window 2 after Terminal Dark again', win2, 'dark', null, grounds.dark);
			await restoreGateRecorder().catch(() => undefined);
			await browser.switchToWindow(mainHandle);
			await judgeChecks('T7', pid, 'dark');
		});

		it('T8: the state left for restart — app Light, Terminal ▸ Dark only, settings.json "dark"', async () => {
			await browser.switchToWindow(mainHandle);
			pressAppMode('T8', pid, 'Light');
			await judgeWindow('T8', 'app Light + Terminal Dark (left for restart)', t, 'dark', 'light', grounds.dark);
			await judgeChecks('T8', pid, 'dark');
			await judgeSettings('T8', seed, 'dark');
		});
	}

	it('verdict: every judgement passed, nothing stopped by the environment, the real settings.json untouched', () => {
		const realAfter = realSettingsStat();
		judge('real-settings', `the user’s real ${realSettingsPath} was not written (size / mtime / absence unchanged)`, realAfter.exists === realBefore.exists && realAfter.size === realBefore.size && realAfter.mtimeMs === realBefore.mtimeMs, { before: realBefore, after: realAfter });
		const expected = VARIANT === 'restart' ? ['R1', 'R2a', 'R2b', 'R2c'] : ['T0', 'T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8'];
		const missing = expected.filter((g) => !judged.has(g));
		fact('verdict', fails.length === 0 && environments.length === 0 && missing.length === 0 ? 'all judgements passed' : 'not green', { fails, environments, missing });
		if (fails.length > 0 || environments.length > 0 || missing.length > 0) {
			throw new Error(`issue970 gate (${VARIANT}): ${fails.length} failed, ${environments.length} stopped by the environment, ${missing.length} never judged:\n${[...fails, ...environments, ...missing.map((m) => `${m}: never judged`)].join('\n')}`);
		}
	});
});
