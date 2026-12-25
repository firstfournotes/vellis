import { browser } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { clickExplorerRow, emitMenu, invokeFromPage, report, shot, waitForAppMounted, waitForExplorerRow } from '../gate-helpers';

/**
 * 要件130 AC-130-6 — the device gate: Command + / and Help ▸ Keyboard Shortcuts open the Keyboard Shortcuts tab.
 *
 * What the gate judges (each judgement = one JSON line in `$VELLIS_GATE_SHOTS/req130-report.jsonl`, `pass` true / false; a
 * line without `pass` is a fact; `gate: "environment"` = the environment stopped that part, not the product;
 * `pending: true` = not checked in this run, neither passed nor failed):
 * Variant `launch` (no argument: the launch Dashboard, whose tab is empty):
 *  - M1  the last menu of the menu bar is Help; it has Keyboard Shortcuts with Command + /
 *  - D1  Command + / over the launch Dashboard shows the list, the filter has the focus; closing the tab brings the
 *        Dashboard back
 *  - D2  the same by Help ▸ Keyboard Shortcuts
 * Variant `root` (a root with notes.txt and other.txt):
 *  - E1  Command + / with only the empty tab opens the tab (one tab, in front), the filter has the focus
 *  - L1  the groups start with the menus in their order, and File has New Window with Command + N
 *  - F1  `tab` typed into the filter keeps every row of Tabs; Escape empties the filter
 *  - K1  Tab moves the focus from the filter to the list; Down scrolls it, Up scrolls it back
 *  - P1  Command + / with the focus in the plain text face of notes.txt opens the list; the text does not change
 *  - T1  the second time (from another tab, by Command + / and by Help) shows the same tab; there is still one
 *  - C1  Command + / with the tab already in front and the focus in the list: the filter gets the focus
 *  - R1  Command + / over the Dashboard opened by Go ▸ Dashboard closes it, and the filter gets the focus
 *  - A1  with the Agents window in front, Command + / brings the document window to the front and opens the list there
 *  - A2  the same by Help ▸ Keyboard Shortcuts
 *
 * How the input is sent (VELLIS_GATE_REQ130_INPUT, decided by req130-gate.sh):
 *  - `real`: real keys by realinput and AX presses by axtool, both pinned to the pid of the build under test. Both need the
 *    Accessibility permission of the terminal that runs the gate
 *  - `webdriver`: no permission. The menu's event is emitted to the page instead, so only what the page does is judged; the
 *    key, the menu bar, Tab / the arrows and the Agents window (Rust picks the window there) are recorded as pending
 *
 * Safety:
 *  - before every real input: the screen is not locked, the user has not touched the Mac for 180 s (this gate's own input,
 *    whose time is written to VELLIS_GATE_REQ130_OWN_INPUT, does not count), the test app is frontmost
 *  - only the test app's own windows are raised; the clipboard is never used
 *  - Command + / is never sent with the focus in a code face: a language with line comments takes the key and edits the
 *    file. `pressShortcut` refuses unless the focused face is that of a `.txt` tab, and the fixtures have no other file
 *
 * How to run: see scripts/gate-device/req130-gate.sh (build, tools, environment). Runs only under that script
 * (VELLIS_GATE_DEVICE=1); self-skipping otherwise.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const VARIANT = process.env.VELLIS_GATE_VARIANT === 'launch' ? 'launch' : 'root';
const INPUT: 'real' | 'webdriver' = process.env.VELLIS_GATE_REQ130_INPUT === 'webdriver' ? 'webdriver' : 'real';
const OWN_INPUT_FILE = process.env.VELLIS_GATE_REQ130_OWN_INPUT ?? '';
const root = process.env.VELLIS_E2E_INITIAL_ROOT ?? '';
const axtool = process.env.VELLIS_GATE_AXTOOL ?? '';
const realinput = process.env.VELLIS_GATE_REALINPUT ?? '';
const bin = process.env.VELLIS_GATE_BIN ?? '';
const REPORT = 'req130-report.jsonl';

const MAIN = 'main';
const AGENTS = 'agents';
const TITLE = 'Keyboard Shortcuts';
const MENUS = ['Vellis', 'File', 'Edit', 'Format', 'View', 'Go', 'Window', 'Help'];
const IDLE_NEEDED_S = 180;
/** US key codes (the menu's `/` is the same key on ANSI and JIS keyboards). */
const KEY = { slash: 44, tab: 48, escape: 53, down: 125, up: 126 };
const uriOf = (rel: string) => `file://${path.join(root, rel)}`;
const pause = (ms: number) => browser.pause(ms);

// --- judgement ---------------------------------------------------------------------------------

const fails: string[] = [];
const environments: string[] = [];
const judged = new Set<string>();
const pendings = new Set<string>();
const REQUIRED = VARIANT === 'launch' ? ['M1', 'D1', 'D2'] : ['E1', 'L1', 'F1', 'K1', 'P1', 'T1', 'C1', 'R1', 'A1', 'A2'];

function judge(gate: string, item: string, pass: boolean, extra: Record<string, unknown> = {}): boolean {
	judged.add(gate);
	report(REPORT, { gate, item, pass, input: INPUT, ...extra });
	if (!pass) fails.push(`${gate}: ${item}`);
	return pass;
}
function fact(gate: string, item: string, extra: Record<string, unknown> = {}): void {
	report(REPORT, { gate, item, ...extra });
}
function blocked(gate: string, reason: string, extra: Record<string, unknown> = {}): void {
	environments.push(`${gate}: ${reason}`);
	report(REPORT, { gate: 'environment', for: gate, reason, ...extra });
}
/** Not checked in this run (neither a pass nor a fail). */
function pending(gate: string, item: string): void {
	pendings.add(gate);
	report(REPORT, { gate, item, pending: true, reason: 'needs real input (the Accessibility permission)', input: INPUT });
}

// --- the tools (pid-pinned child processes) -----------------------------------------------------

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
const ax = (...args: string[]) => tool(axtool, args);
const ri = (...args: string[]) => tool(realinput, args);

let pid = 0;

function appPid(): number {
	const pids = ax('pids-of-exe', bin).map((r) => Number(r.pid));
	if (pids.length !== 1) throw new Error(`expected one app process of ${bin}, found ${JSON.stringify(pids)}`);
	return pids[0]!;
}

function screenLocked(): boolean {
	const out = execFileSync('ioreg', ['-n', 'Root', '-d1', '-a'], { encoding: 'utf8', timeout: 10_000 });
	return /<key>CGSSessionScreenIsLocked<\/key>\s*<true\/>/.test(out);
}

/** Why the user may be at the Mac, or null. The last HID input was IDLE_NEEDED_S ago, or it was this gate's own. */
function userActive(): string | null {
	const idle = Number(ri('idle')[0]?.idle_seconds);
	if (idle >= IDLE_NEEDED_S) return null;
	const own = OWN_INPUT_FILE && fs.existsSync(OWN_INPUT_FILE) ? Number(fs.readFileSync(OWN_INPUT_FILE, 'utf8').trim() || 0) : 0;
	const last = Date.now() / 1000 - idle;
	return own > 0 && last <= own + 1 ? null : `the last input was ${idle.toFixed(1)} s ago and not this gate's own`;
}
function noteOwnInput(): void {
	if (OWN_INPUT_FILE) fs.writeFileSync(OWN_INPUT_FILE, String(Date.now() / 1000));
}

type Front = 'document' | 'agents';

/** Makes the test app frontmost with the asked window focused. Returns why not, or null. Touches no other app's window. */
async function ensureFront(front: Front): Promise<string | null> {
	const isAsked = (w: Record<string, unknown>) => (w.title === 'Agents') === (front === 'agents');
	const ok = () => {
		const windows = ax('axwins', String(pid));
		return ri('front', String(pid))[0]?.ok === true && windows.some((w) => isAsked(w) && w.focused === true);
	};
	if (ok()) return null;
	const target = ax('axwins', String(pid)).find(isAsked);
	if (!target) return `the test app has no ${front} window for AX`;
	ax('raise', String(pid), String(target.index));
	for (let i = 0; i < 25; i++) {
		await pause(200);
		if (ok()) return null;
	}
	return `the ${front} window of the test app did not take the front`;
}

/** The checks before any real input. False = the environment stopped it (one `environment` row). */
async function mayPress(gate: string, front: Front): Promise<boolean> {
	let reason: string | null;
	try {
		reason = (screenLocked() ? 'the screen is locked (CGSSessionScreenIsLocked)' : null) ?? userActive() ?? (await ensureFront(front));
	} catch (e) {
		reason = String(e);
	}
	if (reason === null) return true;
	blocked(gate, reason);
	return false;
}

/** One real key to the test app. False = the environment stopped it. */
async function realKey(gate: string, code: number, mods: string[] = [], front: Front = 'document'): Promise<boolean> {
	if (!(await mayPress(gate, front))) return false;
	try {
		ri('key', String(pid), String(code), ...mods);
	} catch (e) {
		blocked(gate, `realinput refused the key: ${String(e)}`);
		return false;
	} finally {
		noteOwnInput();
	}
	await pause(600);
	return true;
}

type Via = 'key' | 'menu';

/**
 * Keyboard Shortcuts by Command + / (`key`) or Help ▸ Keyboard Shortcuts (`menu`). In a `webdriver` run the menu's event is
 * emitted to the page and the route is recorded as pending. False = the environment stopped it.
 */
async function choose(gate: string, via: Via, front: Front = 'document'): Promise<boolean> {
	if (INPUT === 'webdriver') {
		pending(gate, via === 'key' ? 'the real Command + /' : 'the press on Help ▸ Keyboard Shortcuts');
		await emitMenu('menu_keyboard_shortcuts');
		await pause(600);
		return true;
	}
	if (via === 'key') {
		// A code face with line comments would take the key and edit the file.
		const face = await focusedFace();
		if (face !== null && !face.endsWith('.txt')) throw new Error(`refusing Command + / with the focus in the face of ${face}`);
		return realKey(gate, KEY.slash, ['cmd'], front);
	}
	if (!(await mayPress(gate, front))) return false;
	const pressed = ax('menupress', String(pid), 'Help', TITLE)[0];
	noteOwnInput();
	fact(gate, 'AXPress on Help ▸ Keyboard Shortcuts', { pressed });
	if (pressed?.pressed !== true) return judge(gate, 'Help ▸ Keyboard Shortcuts can be pressed', false, { pressed });
	await pause(600);
	return true;
}

// --- the page (window `main`) --------------------------------------------------------------------

/** The name of the tab whose text face has the focus, or null when no face has it. */
async function focusedFace(): Promise<string | null> {
	return browser.execute(() => {
		const panel = document.activeElement?.closest('.cm-content, .ProseMirror')?.closest('.tab-panel');
		if (!panel) return null;
		const tab = document.querySelector(`.tab[role="tab"][data-tab-id="${panel.getAttribute('data-tab-id')}"]`);
		return tab?.querySelector('.tab-title')?.textContent?.trim() ?? '(unknown)';
	});
}

interface PageState {
	dashboard: boolean;
	/** The list is drawn on the screen. */
	list: boolean;
	tabs: string[];
	active: string | null;
	focus: 'filter' | 'list' | 'other';
	filter: string | null;
	scrollTop: number | null;
	groups: Array<{ title: string; rows: Array<{ name: string; keys: string }> }>;
}

async function pageState(): Promise<PageState> {
	return browser.execute(() => {
		const drawn = (el: Element | null) => el !== null && el.getClientRects().length > 0;
		const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
		const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
		const tabs = Array.from(document.querySelectorAll('.tab[role="tab"]')).filter(drawn);
		const filter = byId('keyboard-shortcuts-filter') as HTMLInputElement | null;
		const list = byId('keyboard-shortcuts-list');
		const active = tabs.find((t) => t.getAttribute('aria-selected') === 'true');
		return {
			dashboard: drawn(document.querySelector('.dashboard-content')),
			list: drawn(byId('keyboard-shortcuts')),
			tabs: tabs.map((t) => text(t.querySelector('.tab-title'))),
			active: active ? text(active.querySelector('.tab-title')) : null,
			focus: filter && document.activeElement === filter ? ('filter' as const) : list && document.activeElement === list ? ('list' as const) : ('other' as const),
			filter: filter?.value ?? null,
			scrollTop: list?.scrollTop ?? null,
			groups: Array.from(document.querySelectorAll('[data-testid="shortcut-group"]')).map((g) => ({
				title: text(g.querySelector('[data-testid="shortcut-group-title"]')),
				rows: Array.from(g.querySelectorAll('[data-testid="shortcut-row"]')).map((r) => ({
					name: text(r.querySelector('[data-testid="shortcut-name"]')),
					keys: text(r.querySelector('[data-testid="shortcut-keys"]')),
				})),
			})),
		};
	});
}

async function waitState(ok: (s: PageState) => boolean, timeout = 8_000): Promise<PageState> {
	const deadline = Date.now() + timeout;
	let s = await pageState();
	while (!ok(s) && Date.now() < deadline) {
		await pause(200);
		s = await pageState();
	}
	return s;
}
/** The state without the rows (for the report). */
const brief = ({ groups, ...rest }: PageState) => ({ ...rest, groups: groups.length });
/** The rows as text to compare: WebDriver does not keep the order of an object's keys, so each row is a [name, keys] pair. */
const rowsText = (rows: PageState['groups'][number]['rows']) => JSON.stringify(rows.map((r) => [r.name, r.keys]));
const countShortcuts = (s: PageState) => s.tabs.filter((t) => t === TITLE).length;
const opened = (s: PageState) => s.list && !s.dashboard && s.active === TITLE && countShortcuts(s) === 1 && s.focus === 'filter' && s.groups.length > 0;

async function judgeOpened(gate: string, item: string): Promise<PageState> {
	const s = await waitState(opened);
	judge(gate, `${item}: the list is shown in one Keyboard Shortcuts tab in front, the filter has the focus`, opened(s), { state: brief(s) });
	return s;
}

async function focusOn(testId: string): Promise<void> {
	await browser.execute((id) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)?.focus(), testId);
}

/** Opens `name` by a click in the Explorer and waits for its tab. */
async function openText(gate: string, name: string): Promise<boolean> {
	await clickExplorerRow(uriOf(name));
	const s = await waitState((x) => x.active === name);
	if (s.active !== name) judge(gate, `${name} opens by a click in the Explorer`, false, { state: brief(s) });
	return s.active === name;
}

/** The text of the face of the tab in front (plain text: CodeMirror), as rendered. */
async function frontText(focus: boolean): Promise<{ text: string | null; focused: boolean }> {
	return browser.execute((f) => {
		const content = Array.from(document.querySelectorAll<HTMLElement>('.tab-panel .cm-content')).find((el) => el.getClientRects().length > 0);
		if (!content) return { text: null, focused: false };
		if (f) content.focus();
		return { text: Array.from(content.querySelectorAll('.cm-line')).map((l) => l.textContent ?? '').join('\n'), focused: content.contains(document.activeElement) };
	}, focus);
}

async function isFocused(label: string): Promise<boolean | null> {
	const r = await invokeFromPage<boolean>('plugin:window|is_focused', { label });
	return r.ok ? r.value : null;
}

// --- the gates ---------------------------------------------------------------------------------

describe(`要件130: Help ▸ Keyboard Shortcuts and Command + / (device, ${VARIANT}, ${INPUT})`, function () {
	this.timeout(300_000);
	let ready = false;

	before(async function () {
		if (!DEVICE) return this.skip();
		await browser.switchToWindow(MAIN);
		await waitForAppMounted();
		pid = appPid();
		if (INPUT === 'real' && ri('trusted')[0]?.trusted !== true) {
			blocked('setup', 'realinput is not trusted for Accessibility (System Settings ▸ Privacy & Security ▸ Accessibility for this terminal)');
			return;
		}
		if (VARIANT === 'launch') {
			const s = await waitState((x) => x.dashboard, 20_000);
			fact('setup', 'the launch Dashboard', { pid, state: brief(s) });
			if (!s.dashboard) throw new Error('the launch Dashboard never came up');
		} else {
			await waitForExplorerRow(uriOf('notes.txt'), { timeout: 20_000 });
			fact('setup', 'the root window', { pid, state: brief(await pageState()) });
		}
		// The listeners of the menu's events are registered after the first list / Dashboard is drawn.
		await pause(1_500);
		ready = true;
	});

	beforeEach(function () {
		if (!ready) this.skip();
	});

	const only = (variant: 'launch' | 'root', title: string, run: () => Promise<void>) => {
		if (VARIANT === variant) it(title, run);
	};

	// --- launch ---

	only('launch', 'M1: Help is the last menu and has Keyboard Shortcuts with Command + /', async () => {
		if (INPUT === 'webdriver') return pending('M1', 'the menu bar (read by AX)');
		const titles = (ax('menubar', String(pid))[0]?.titles ?? []) as string[];
		// The first one is macOS's own Apple menu; the app menu's title is the process name in an unbundled build.
		judge('M1', 'the menus after the app menu are File, Edit, Format, View, Go, Window, Help', JSON.stringify(titles.slice(2)) === JSON.stringify(MENUS.slice(1)), { titles });
		const items = ax('menudetail', String(pid), 'Help');
		const item = items.find((i) => i.title === TITLE);
		judge('M1', 'Help ▸ Keyboard Shortcuts is enabled and shows Command + /', item?.enabled === true && item.cmd_char === '/' && item.cmd_modifiers === 0, { items });
	});

	for (const [gate, via] of [['D1', 'key'], ['D2', 'menu']] as const) {
		only('launch', `${gate}: over the launch Dashboard, by ${via}`, async () => {
			if (!(await pageState()).dashboard) return blocked(gate, 'the Dashboard is not on the screen (an earlier gate left the list open)');
			if (!(await choose(gate, via))) return;
			await judgeOpened(gate, 'from the launch Dashboard');
			await shot(`req130-${gate.toLowerCase()}-list`);
			await emitMenu('menu_close_tab');
			const s = await waitState((x) => x.dashboard && !x.list);
			judge(gate, 'closing the tab brings the Dashboard back', s.dashboard && !s.list, { state: brief(s) });
		});
	}

	// --- root ---

	only('root', 'E1・L1: from the empty tab; the groups and New Window', async () => {
		if (!(await choose('E1', 'key'))) return;
		const s = await judgeOpened('E1', 'from the empty tab');
		judge('E1', 'the empty tab was replaced (one tab)', s.tabs.length === 1, { tabs: s.tabs });
		const titles = s.groups.map((g) => g.title);
		judge('L1', 'the groups start with the menus in their order', JSON.stringify(titles.slice(0, MENUS.length)) === JSON.stringify(MENUS), { titles });
		const row = s.groups.find((g) => g.title === 'File')?.rows.find((r) => r.name === 'New Window');
		judge('L1', 'New Window has Command + N', row?.keys === 'Command + N', { row });
		await shot('req130-e1-list');
	});

	only('root', 'F1: `tab` keeps the rows of Tabs; Escape empties the filter', async () => {
		const before = await pageState();
		const tabsRows = before.groups.find((g) => g.title === 'Tabs')?.rows ?? [];
		if (!before.list) return blocked('F1', 'the list is not on the screen (E1 did not open it)');
		await focusOn('keyboard-shortcuts-filter');
		if (INPUT === 'real') {
			if (!(await mayPress('F1', 'document'))) return;
			try {
				ri('text', String(pid), 'tab');
			} catch (e) {
				return blocked('F1', `realinput refused the text: ${String(e)}`);
			} finally {
				noteOwnInput();
			}
		} else {
			await browser.execute(() => {
				const el = document.querySelector<HTMLInputElement>('[data-testid="keyboard-shortcuts-filter"]')!;
				el.value = 'tab';
				el.dispatchEvent(new Event('input', { bubbles: true }));
			});
		}
		const s = await waitState((x) => x.filter === 'tab' && x.groups.length < before.groups.length);
		const kept = s.groups.find((g) => g.title === 'Tabs')?.rows ?? [];
		judge('F1', '`tab` in the filter keeps every row of Tabs', s.filter === 'tab' && tabsRows.length > 0 && rowsText(kept) === rowsText(tabsRows), { filter: s.filter, tabsRows, kept, groups: s.groups.map((g) => g.title) });
		await shot('req130-f1-filter');
		if (INPUT === 'webdriver') {
			pending('F1', 'a real Escape in the filter');
			await browser.execute(() => document.querySelector('[data-testid="keyboard-shortcuts-filter"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
		} else if (!(await realKey('F1', KEY.escape))) return;
		const cleared = await waitState((x) => x.filter === '' && x.groups.length === before.groups.length);
		judge('F1', 'Escape empties the filter and brings every group back', cleared.filter === '' && cleared.groups.length === before.groups.length, { state: brief(cleared) });
	});

	only('root', 'K1: Tab to the list, the arrows scroll it', async () => {
		if (INPUT === 'webdriver') return pending('K1', 'a real Tab and real arrows');
		if (!(await pageState()).list) return blocked('K1', 'the list is not on the screen (E1 did not open it)');
		await focusOn('keyboard-shortcuts-filter');
		if (!(await realKey('K1', KEY.tab))) return;
		const s = await waitState((x) => x.focus === 'list');
		if (!judge('K1', 'Tab moves the focus from the filter to the list', s.focus === 'list', { state: brief(s) })) return;
		for (let i = 0; i < 4; i++) if (!(await realKey('K1', KEY.down))) return;
		const down = await pageState();
		judge('K1', 'Down scrolls the list', (down.scrollTop ?? 0) > (s.scrollTop ?? 0), { from: s.scrollTop, to: down.scrollTop });
		for (let i = 0; i < 2; i++) if (!(await realKey('K1', KEY.up))) return;
		const up = await pageState();
		judge('K1', 'Up scrolls the list back', (up.scrollTop ?? 0) < (down.scrollTop ?? 0), { from: down.scrollTop, to: up.scrollTop });
	});

	only('root', 'P1: from the plain text face', async () => {
		if (!(await openText('P1', 'notes.txt'))) return;
		await browser.waitUntil(async () => (await frontText(false)).text?.includes('alpha') === true, { timeout: 15_000, timeoutMsg: 'the plain text face of notes.txt never came up' });
		const before = await frontText(true);
		if (!before.focused) return blocked('P1', 'the plain text face did not take the focus');
		if (!(await choose('P1', 'key'))) return;
		await judgeOpened('P1', 'with the focus in the plain text face');
		if (!(await openText('P1', 'notes.txt'))) return;
		const after = await frontText(false);
		const dirty = await browser.execute(() => document.querySelector('[data-testid="unsaved-badge"]') !== null);
		judge('P1', 'the text of notes.txt did not change (the face and the file)', after.text === before.text && !dirty && fs.readFileSync(path.join(root, 'notes.txt'), 'utf8') === 'alpha\nbravo\ncharlie\n', { before: before.text, after: after.text, dirty });
	});

	only('root', 'T1: the second time, by the key and by the menu', async () => {
		for (const via of ['key', 'menu'] as const) {
			if (!(await openText('T1', 'other.txt'))) return;
			const before = await pageState();
			if (!(await choose('T1', via))) return;
			const s = await judgeOpened('T1', `from another tab, by ${via}`);
			// The tab is there from E1, so nothing is added.
			judge('T1', `by ${via}: no tab was added`, countShortcuts(before) === 1 && s.tabs.length === before.tabs.length, { before: before.tabs, after: s.tabs });
		}
	});

	only('root', 'C1: the tab already in front', async () => {
		if (!(await pageState()).list) return blocked('C1', 'the list is not on the screen');
		await focusOn('keyboard-shortcuts-list');
		const before = await pageState();
		if (before.focus !== 'list') return blocked('C1', 'the list did not take the focus', { state: brief(before) });
		if (!(await choose('C1', 'key'))) return;
		await judgeOpened('C1', 'with the tab in front and the focus in the list');
	});

	only('root', 'R1: over the Dashboard opened by Go ▸ Dashboard', async () => {
		await emitMenu('menu_dashboard');
		const dash = await waitState((x) => x.dashboard);
		if (!dash.dashboard) return void judge('R1', 'Go ▸ Dashboard shows the Dashboard', false, { state: brief(dash) });
		if (!(await choose('R1', 'key'))) return;
		await judgeOpened('R1', 'over the Dashboard');
	});

	for (const [gate, via] of [['A1', 'key'], ['A2', 'menu']] as const) {
		only('root', `${gate}: the Agents window in front, by ${via}`, async () => {
			// In a webdriver run nothing goes through Rust's choice of the window: nothing to judge.
			if (INPUT === 'webdriver') return pending(gate, `the Agents window in front, by ${via}`);
			if (!(await openText(gate, 'notes.txt'))) return;
			const shown = await invokeFromPage<null>('agents_show_window');
			await browser.waitUntil(async () => (await browser.getWindowHandles()).includes(AGENTS), { timeout: 15_000, timeoutMsg: 'the Agents window never opened' });
			await pause(1_000);
			const why = await ensureFront('agents');
			if (why) return blocked(gate, why, { shown });
			const before = { agents: await isFocused(AGENTS), main: await isFocused(MAIN) };
			if (before.agents !== true) return blocked(gate, 'the Agents window is not the focused one', { before });
			if (!(await choose(gate, via, 'agents'))) return;
			await judgeOpened(gate, 'in the document window, with the Agents window in front');
			const after = { agents: await isFocused(AGENTS), main: await isFocused(MAIN), front: ri('front', String(pid))[0] };
			judge(gate, 'the document window came to the front', after.main === true && after.agents === false, { before, after });
			await shot(`req130-${gate.toLowerCase()}-document`);
		});
	}

	it('verdict', () => {
		const missing = REQUIRED.filter((g) => !judged.has(g) && !pendings.has(g));
		if (missing.length > 0 && environments.length === 0) blocked('verdict', `never judged: ${missing.join(', ')}`);
		const problems = [...fails, ...environments.map((e) => `environment: ${e}`)];
		if (problems.length > 0) throw new Error(problems.join('\n'));
	});
});
