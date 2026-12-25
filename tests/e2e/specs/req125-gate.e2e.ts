import { browser } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import { invokeFromPage, report, shot } from '../gate-helpers';

/**
 * 要件125 (Agents の窓のマシンの見出しから新しい窓を開く) — the device check of AC-125-4 and the device side of 契約1・2
 * against the live webviews of a webdriver build on a real screen (docs/requirements/req-125.md).
 *
 * No real input and no AX press: the Agents window is shown by the command the StatusBar's count calls
 * (`agents_show_window`), the headings' New Window buttons and menu items are pressed by webdriver clicks, and the
 * right-click is webdriver's right button (or, when the driver has no actions, a `contextmenu` event at the heading's
 * centre — the `how` of each press is recorded). "In front" = the new window is the app's key window
 * (`plugin:window|is_focused`, the app's own answer) and the frontmost application is the build under test
 * (`axtool frontmost`, NSWorkspace, no permission needed). Window levels are read from outside with `axtool cgwins`
 * (CGWindowList, layer 0 only) by the Agents window's own frame (`outer_position` / `outer_size`).
 *
 * Fixtures (run-gate-spec.sh req125 = the preparation of `req94s2b ssh`): the app runs in the disposable sshd's fake
 * home; agents.remoteHosts = [vellis-e2e (the sshd), <user>@127.0.0.1:<a port nothing listens on> (Can't connect)];
 * the fake `claude` lists sessions on both sides. The first window's root is the sshd's root (a document window).
 *
 * Gates (one JSON line per judgement in `$VELLIS_GATE_SHOTS/req125-report.jsonl`; `pass` true / false, a line without
 * `pass` is a fact, `environment` = the environment stopped the reading):
 *   H   契約1 の 1・3・AC-125-1(画面の側): every machine heading (This Mac, vellis-e2e connected, the dead host with
 *       Can't connect) has the button (data-testid agents-machine-new-window, an svg icon, no text), title `New Window`,
 *       aria-label `New Window` / `New Window on <host>`; the heading's text with the button is the text without it,
 *       and the name / `ssh` badge / `(note)` read as before (name = data-machine, badge `ssh` on remotes only)
 *   G1  契約2 の 1・4・AC-125-4: This Mac's button → a new window (a new label), root none (__test_list_windows), the
 *       Dashboard is shown in it (.dashboard-content), it is the app's key window, the Agents window is not, the app
 *       is the frontmost application
 *   G2  契約1 の 2・AC-125-4: the right-click menu of This Mac's heading has exactly `New Window`; choosing it does G1
 *       again (one more window), and the menu closes
 *   G3  契約2 の 4: with Always on Top on, This Mac's button opens a window in front (key window) and the Agents window
 *       is still always on top, shown, and above the normal window level (cgwins); the pin is put back off
 *   ── 要件129 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-129.md 契約1 の 1・3): G4〜G7 のリモートのマシンの New Window は、
 *      そのマシンのホームの窓でなく、root の無い窓(Dashboard)をそのマシンに結びつけて開く。前= 新しい窓の root が
 *      ssh://<host><home>(G4・G6)・ssh://<host>/~(G5・G7)で、Explorer の行か「Could not open」の知らせ・後= root が無く(null)、
 *      Dashboard が出て、上の段に `on <host>`([data-testid="dashboard-machine"])があり、知らせが無い。前に出ること・4 秒後も
 *      あること・メニューの New Window・G7b の断りは今のまま。シートでフォルダを選んで開く確かめ(AC-129-5)は要件129 の実機ゲート
 *   G4  契約2 の 2: vellis-e2e's button → a window whose root is ssh://vellis-e2e<the sshd's home>, in front, no
 *       "Could not open" note; the menu of the remote heading has New Window too
 *   G5  契約1 の 3・契約2 の 2・3: the dead host's button (its heading says Can't connect) → a window whose root is
 *       ssh://<host>/~ (no home known), in front, still there after 4 s, showing the same notice as a window opened
 *       today on that root (`new_window` from the document window — the control)
 *   G6  (VELLIS_GATE_REQ125_NOREAD=1) the Can't read sessions host's button opens ssh://<host><its home>
 *   G7  契約1 の 4・契約3 の 2: an ssh alias not in Machines (to the sshd) with a document window → its own heading
 *       (name + ssh badge + the window's group); its New Window → one window, root ssh://<alias>/~, in front, stays,
 *       the same Dashboard / note as new_window on that root. G7b: an alias to the dead port — its window's root
 *       fails, so it has no heading (fact); agents_new_window for that name is refused and opens nothing
 *   R   契約3 の 1 (sanity): agents_new_window from the document window is refused (Command not available …)
 * The last `it` fails when any judgement failed, so the wdio exit status is the verdict.
 *
 * Build and run (no screen lock):
 *   pnpm tauri build --debug --no-bundle -f webdriver,dev-features
 *   cp src-tauri/target/debug/vellis <out>/vellis-gate125
 *   xcrun swiftc -O scripts/gate-device/axtool.swift -o <out>/axtool
 *   export VELLIS_GATE_BIN=<out>/vellis-gate125 VELLIS_GATE_AXTOOL=<out>/axtool VELLIS_GATE_OUT=<out>
 *   scripts/gate-device/run-gate-spec.sh req125
 * Runs only under that script (VELLIS_GATE_DEVICE=1); self-skipping otherwise.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const REPORT = 'req125-report.jsonl';
const SSH_ALIAS = process.env.VELLIS_E2E_SSH_ALIAS ?? 'vellis-e2e';
const SSH_HOME = process.env.VELLIS_E2E_SSH_HOME ?? '';
const DEAD = process.env.VELLIS_GATE_REQ125_DEAD_HOST ?? '';
// VELLIS_GATE_REQ125_NOREAD=1 (run-gate-spec.sh): a machine that connects but has no claude (Can't read sessions).
const NOREAD = process.env.VELLIS_GATE_REQ125_NOREAD_HOST ?? '';
const NOREAD_HOME = process.env.VELLIS_GATE_REQ125_NOREAD_HOME ?? '';
// run-gate-spec.sh req125: ssh aliases in the disposable ssh_config that are NOT in agents.remoteHosts (G7 / G7b):
// one to the first sshd (reachable), one to the port nothing listens on.
const WINONLY = process.env.VELLIS_GATE_REQ125_WINONLY_HOST ?? '';
const GONE = process.env.VELLIS_GATE_REQ125_GONE_HOST ?? '';
const axtool = process.env.VELLIS_GATE_AXTOOL ?? '';
const bin = process.env.VELLIS_GATE_BIN ?? '';

const MAIN = 'main';
const AGENTS = 'agents';
const THIS_MAC = 'This Mac';
const BUTTON = '[data-testid="agents-machine-new-window"]';

// --- judgement ---------------------------------------------------------------------------------

const fails: string[] = [];
function judge(gate: string, item: string, pass: boolean, extra: Record<string, unknown> = {}): boolean {
	report(REPORT, { gate, item, pass, ...extra });
	if (!pass) fails.push(`${gate}: ${item}`);
	return pass;
}
function fact(gate: string, item: string, extra: Record<string, unknown> = {}): void {
	report(REPORT, { gate, item, ...extra });
}
function environment(gate: string, item: string, extra: Record<string, unknown> = {}): void {
	report(REPORT, { gate: 'environment', for: gate, item, ...extra });
}

// --- outside readings (axtool: NSWorkspace / CGWindowList only, no AX permission needed) ------------

function ax(args: string[]): Record<string, unknown>[] | null {
	if (!axtool) return null;
	try {
		const out = execFileSync(axtool, args, { encoding: 'utf8', env: { ...process.env, AXTOOL_EXPECT_EXE: bin }, timeout: 30_000 });
		return out
			.trim()
			.split('\n')
			.filter(Boolean)
			.map((l) => JSON.parse(l) as Record<string, unknown>);
	} catch {
		return null;
	}
}
function appPid(): number | null {
	const pids = (ax(['pids-of-exe', bin]) ?? []).map((r) => Number(r.pid)).filter((p) => Number.isInteger(p) && p > 0);
	const apps = pids.filter((p) => {
		try {
			return !execFileSync('ps', ['-p', String(p), '-o', 'args='], { encoding: 'utf8', timeout: 10_000 }).includes('--agents-tmux-relay');
		} catch {
			return false;
		}
	});
	return apps.length === 1 ? apps[0]! : null;
}
function frontmostPid(): number | null {
	const p = Number(ax(['frontmost'])?.[0]?.pid);
	return Number.isInteger(p) && p > 0 ? p : null;
}
function screenLocked(): boolean {
	try {
		const out = execFileSync('ioreg', ['-n', 'Root', '-d1', '-a'], { encoding: 'utf8', timeout: 10_000 });
		return /<key>CGSSessionScreenIsLocked<\/key>\s*<true\/>/.test(out);
	} catch {
		return false;
	}
}
type Frame = { x: number; y: number; w: number; h: number };
/** On-screen windows of the app at the NORMAL level (cgwins lists layer 0 only) with this frame. */
function normalLevelWindowsAt(pid: number, f: Frame): number | null {
	const rows = ax(['cgwins', String(pid)]);
	if (rows === null) return null;
	const near = (a: unknown, b: number) => Math.abs(Number(a) - b) <= 2;
	return rows.filter((r) => r.onscreen === true && near(r.x, f.x) && near(r.y, f.y) && near(r.w, f.w) && near(r.h, f.h)).length;
}

// --- the windows -----------------------------------------------------------------------------------

let current = MAIN;
async function switchTo(label: string): Promise<void> {
	await browser.switchToWindow(label);
	current = label;
}
async function inWindow<T>(label: string, run: () => Promise<T>): Promise<T> {
	const prev = current;
	if (prev !== label) await switchTo(label);
	try {
		return await run();
	} finally {
		if (prev !== label) await switchTo(prev).catch(() => {});
	}
}
const pause = (ms: number) => browser.pause(ms);
async function waitFor<T>(read: () => Promise<T>, ok: (v: T) => boolean, timeout: number, interval = 300): Promise<{ ok: boolean; value: T }> {
	const start = Date.now();
	let value = await read();
	while (!ok(value)) {
		if (Date.now() - start > timeout) return { ok: false, value };
		await pause(interval);
		value = await read();
	}
	return { ok: true, value };
}

interface WinState {
	focused: boolean | null;
	visible: boolean | null;
	minimized: boolean | null;
	onTop: boolean | null;
	frame: Frame | null;
}
/** What the app says of its windows (`plugin:window|…`, read-only, asked from the document window `main`). */
async function winStates(labels: string[]): Promise<Record<string, WinState>> {
	const raw = await inWindow(MAIN, () =>
		browser.executeAsync<Record<string, Record<string, unknown>>, [string[]]>((ls, done) => {
			const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
			const ask = (cmd: string, label: string) =>
				internals.invoke(`plugin:window|${cmd}`, { label }).then(
					(v) => v,
					() => null,
				);
			Promise.all(
				ls.map((label) =>
					Promise.all([ask('is_focused', label), ask('is_visible', label), ask('is_minimized', label), ask('is_always_on_top', label), ask('outer_position', label), ask('outer_size', label), ask('scale_factor', label)]).then(
						([focused, visible, minimized, onTop, pos, size, scale]) => [label, { focused, visible, minimized, onTop, pos, size, scale }] as const,
					),
				),
			).then(
				(entries) => done(Object.fromEntries(entries)),
				() => done({}),
			);
		}, labels),
	);
	const bool = (v: unknown) => (typeof v === 'boolean' ? v : null);
	const out: Record<string, WinState> = {};
	for (const [label, r] of Object.entries(raw)) {
		const pos = r.pos as { x?: unknown; y?: unknown } | null;
		const size = r.size as { width?: unknown; height?: unknown } | null;
		const scale = typeof r.scale === 'number' && r.scale > 0 ? r.scale : null;
		const nums = [pos?.x, pos?.y, size?.width, size?.height];
		out[label] = {
			focused: bool(r.focused),
			visible: bool(r.visible),
			minimized: bool(r.minimized),
			onTop: bool(r.onTop),
			frame: scale !== null && nums.every((n) => typeof n === 'number') ? { x: (nums[0] as number) / scale, y: (nums[1] as number) / scale, w: (nums[2] as number) / scale, h: (nums[3] as number) / scale } : null,
		};
	}
	return out;
}
interface WindowSnap {
	label: string;
	root: string | null;
	initial_path?: string | null;
}
async function listWindows(): Promise<WindowSnap[]> {
	const r = await inWindow(MAIN, () => invokeFromPage<WindowSnap[]>('__test_list_windows'));
	return r.value ?? [];
}

// --- the Agents window ---------------------------------------------------------------------------

interface HeadingFacts {
	machine: string;
	remote: boolean;
	name: string | null;
	ssh: string | null;
	note: string | null;
	text: string;
	textWithoutButton: string;
	buttons: number;
	button: { aria: string | null; title: string | null; text: string; svg: boolean; disabled: boolean; afterNote: boolean } | null;
}
async function readHeadings(): Promise<HeadingFacts[]> {
	return inWindow(AGENTS, () =>
		browser.execute((sel) => {
			const t = (el: Element | null | undefined) => (el ? (el.textContent ?? '').trim() : null);
			return Array.from(document.querySelectorAll('[data-testid="agents-machine"]')).map((m) => {
				const heading = m.querySelector('.agents-machine-heading')!;
				const clone = heading.cloneNode(true) as Element;
				clone.querySelectorAll('.agents-machine-action').forEach((b) => b.remove());
				const btns = heading.querySelectorAll(sel);
				const b = btns[0] as HTMLButtonElement | undefined;
				const kids = Array.from(heading.children);
				const lastText = Math.max(
					...['agents-machine-name', 'agents-machine-ssh', 'agents-machine-note'].map((id) => kids.findIndex((k) => k.getAttribute('data-testid') === id)),
				);
				return {
					machine: m.getAttribute('data-machine') ?? '',
					remote: m.getAttribute('data-remote') === 'true',
					name: t(heading.querySelector('[data-testid="agents-machine-name"]')),
					ssh: t(heading.querySelector('[data-testid="agents-machine-ssh"]')),
					note: t(heading.querySelector('[data-testid="agents-machine-note"]')),
					text: (heading.textContent ?? '').replace(/\s+/g, ' ').trim(),
					textWithoutButton: (clone.textContent ?? '').replace(/\s+/g, ' ').trim(),
					buttons: btns.length,
					button: b
						? {
								aria: b.getAttribute('aria-label'),
								title: b.getAttribute('title'),
								text: (b.textContent ?? '').trim(),
								svg: b.querySelector('svg') !== null,
								disabled: b.disabled,
								afterNote: kids.indexOf(b) > lastText,
							}
						: null,
				};
			});
		}, BUTTON),
	);
}

async function openAgentsWindow(): Promise<boolean> {
	const shown = await inWindow(MAIN, () => invokeFromPage<null>('agents_show_window'));
	fact('setup', 'agents_show_window from the document window', { ok: shown.ok, error: shown.error });
	const found = await waitFor(() => browser.getWindowHandles(), (h) => h.includes(AGENTS), 15_000);
	if (!judge('setup', 'the window labelled "agents" exists', found.ok, { handles: found.value })) return false;
	const view = await inWindow(AGENTS, () =>
		waitFor(() => browser.execute(() => document.querySelector('[data-testid="agents-window-view"]') !== null), (v) => v, 20_000),
	);
	return judge('setup', 'the Agents window shows its view', view.ok);
}

const machineSel = (name: string) => `[data-testid="agents-machine"][data-machine="${name.replace(/"/g, '\\"')}"]`;

interface PressResult {
	how: string;
	newLabel: string | null;
	handles: string[];
	frontBefore: number | null;
}
/** Press `press` in the Agents window and wait for one new window handle. */
async function pressAndWaitNew(gate: string, press: () => Promise<string>): Promise<PressResult> {
	const before = new Set(await browser.getWindowHandles());
	const frontBefore = frontmostPid();
	const how = await inWindow(AGENTS, press);
	const r = await waitFor(() => browser.getWindowHandles(), (h) => h.some((x) => !before.has(x)), 15_000);
	const added = r.value.filter((x) => !before.has(x));
	judge(gate, 'exactly one new window was opened by the press', added.length === 1, { how, added, handles: r.value });
	return { how, newLabel: added[0] ?? null, handles: r.value, frontBefore };
}

async function clickButton(machine: string): Promise<string> {
	await browser.$(`${machineSel(machine)} ${BUTTON}`).click();
	return 'webdriver click on the New Window button';
}

/** Right-click the heading of `machine` (webdriver's right button, else a contextmenu event at its centre). */
async function rightClickHeading(machine: string): Promise<string> {
	const heading = await browser.$(`${machineSel(machine)} .agents-machine-heading [data-testid="agents-machine-name"]`);
	try {
		await heading.click({ button: 'right' });
		const open = await waitFor(() => browser.execute(() => document.querySelector('[data-testid="agents-machine-menu"]') !== null), (v) => v, 2_000);
		if (open.ok) return 'webdriver right button on the machine name';
	} catch {
		/* fall through */
	}
	await browser.execute((sel) => {
		const h = document.querySelector(sel)!;
		const b = h.getBoundingClientRect();
		h.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: b.left + b.width / 2, clientY: b.top + b.height / 2, button: 2 }));
	}, `${machineSel(machine)} .agents-machine-heading`);
	return 'contextmenu event at the heading centre (the driver has no right button)';
}
async function menuItems(): Promise<string[] | null> {
	return browser.execute(() => {
		const m = document.querySelector('[data-testid="agents-machine-menu"]');
		return m ? Array.from(m.querySelectorAll('[role="menuitem"]')).map((i) => (i.textContent ?? '').trim()) : null;
	});
}

/** Judge "the window `label` came to the front". */
async function judgeFront(gate: string, label: string, pid: number | null): Promise<void> {
	const r = await waitFor(() => winStates([label, AGENTS]), (s) => s[label]?.focused === true, 8_000);
	const front = frontmostPid();
	const extra = { states: r.value, frontmost_pid: front, app_pid: pid };
	if (!r.ok && screenLocked()) {
		environment(gate, 'the screen is locked: whether the new window came to the front cannot be read', extra);
		return;
	}
	judge(gate, `the new window ${label} is the app's key window (plugin:window|is_focused)`, r.ok, extra);
	judge(gate, 'the Agents window is not the key window any more', r.value[AGENTS]?.focused === false, extra);
	if (front !== null && pid !== null) judge(gate, 'the build under test is the frontmost application (axtool frontmost)', front === pid, extra);
	else fact(gate, 'the frontmost application could not be read', extra);
}

async function rootOf(label: string): Promise<{ found: boolean; root: string | null }> {
	const r = await waitFor(() => listWindows(), (l) => l.some((w) => w.label === label), 8_000);
	const w = r.value.find((x) => x.label === label);
	return { found: w !== undefined, root: w?.root ?? null };
}

/**
 * Whether the window shows the Dashboard and its note (`p.error`). The page's answer never has a key named `error`:
 * tauri-plugin-webdriver 0.2.1 takes a returned object's `error` as the script's failure.
 */
async function dashboardOf(label: string, timeout = 20_000): Promise<{ shown: boolean; note: string | null }> {
	return inWindow(label, async () => {
		const r = await waitFor(
			() =>
				browser.execute(() => ({
					shown: document.querySelector('.dashboard-content') !== null,
					note: (document.querySelector('.dashboard-content p.error') as HTMLElement | null)?.innerText.trim() ?? null,
				})),
			(v) => v.shown,
			timeout,
		);
		return r.value;
	});
}
/** Invoke from the page; the answer as { ok, value, message } (no `error` key, see dashboardOf). */
async function invokeRaw<T>(cmd: string, args: Record<string, unknown>): Promise<{ ok: boolean; value: T | null; message: string | null }> {
	return browser.executeAsync<{ ok: boolean; value: T | null; message: string | null }, [string, Record<string, unknown>]>(
		(c, a, done) => {
			const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
			internals.invoke(c, a).then(
				(v) => done({ ok: true, value: v as T, message: null }),
				(e) => done({ ok: false, value: null, message: String(e) }),
			);
		},
		cmd,
		args,
	);
}

/**
 * 要件129 で足した(2026-12-22・仕様の変更に合わせる。根拠= req-129.md 契約1 の 1・3): the window opened for a remote machine is a
 * root-less Dashboard bound to it — root none (__test_list_windows), the Dashboard shown, `on <host>` in its top row
 * ([data-testid="dashboard-machine"]) and no note.
 */
async function judgeBoundDashboard(gate: string, label: string, host: string): Promise<void> {
	const r = await rootOf(label);
	judge(gate, `the new window has no root (要件129: a Dashboard bound to ${host}, not its home)`, r.found && r.root === null, r);
	const d = await inWindow(label, () =>
		waitFor(
			() =>
				browser.execute(() => ({
					shown: document.querySelector('.dashboard-content') !== null,
					machine: ((document.querySelector('[data-testid="dashboard-machine"]') as HTMLElement | null)?.innerText ?? null)?.replace(/\s+/g, ' ').trim() ?? null,
					inTopRow: document.querySelector('header.dashboard-top [data-testid="dashboard-machine"]') !== null,
					note: (document.querySelector('.dashboard-content p.error') as HTMLElement | null)?.innerText.trim() ?? null,
					explorerRows: document.querySelectorAll('.explorer-item').length,
				})),
			(v) => v.shown && v.machine !== null,
			20_000,
			500,
		),
	);
	judge(gate, `the window shows the Dashboard with "on ${host}" in its top row and no note`, d.value.shown && d.value.inTopRow && (d.value.machine ?? '').includes(`on ${host}`) && d.value.note === null && d.value.explorerRows === 0, d.value);
}

// --- the gates -------------------------------------------------------------------------------------

describe('要件125: New Window on the Agents window’s machine headings (device)', function () {
	this.timeout(600_000);
	let usable = false;
	let pid: number | null = null;
	let pinned = false;

	before(async function () {
		if (!DEVICE) return this.skip();
		if (screenLocked()) {
			environment('setup', 'the screen is locked (CGSSessionScreenIsLocked)');
			return;
		}
		await switchTo(MAIN);
		pid = appPid();
		fact('setup', 'the app', { pid, frontmost_pid: frontmostPid(), ssh_alias: SSH_ALIAS, ssh_home: SSH_HOME, dead_host: DEAD });
		if (!(await openAgentsWindow())) return;
		const ready = await waitFor(
			() => readHeadings(),
			(hs) => {
				const m = new Map(hs.map((h) => [h.machine, h]));
				return m.has(THIS_MAC) && m.get(SSH_ALIAS)?.note === null && /Can't connect/.test(m.get(DEAD)?.note ?? '') && (!NOREAD || /Can't read sessions/.test(m.get(NOREAD)?.note ?? ''));
			},
			60_000,
			1_000,
		);
		usable = judge('setup', 'the headings are there: This Mac, vellis-e2e read (no note), the dead host Can’t connect', ready.ok, { headings: ready.value });
		await inWindow(AGENTS, () => shot('req125-agents-headings')).catch(() => undefined);
	});

	it('H: every machine heading has the New Window button; the heading’s text is unchanged', async function () {
		if (!usable) return this.skip();
		const hs = await readHeadings();
		fact('H', 'the headings', { headings: hs });
		for (const h of hs) {
			const wantAria = h.remote ? `New Window on ${h.machine}` : 'New Window';
			judge('H', `${h.machine}: one button, title "New Window", aria-label "${wantAria}", an svg icon and no text, enabled, after the name / badge / note`, h.buttons === 1 && h.button !== null && h.button.title === 'New Window' && h.button.aria === wantAria && h.button.svg && h.button.text === '' && !h.button.disabled && h.button.afterNote, { button: h.button });
			judge('H', `${h.machine}: the heading reads the same with and without the button`, h.text === h.textWithoutButton, { text: h.text, without: h.textWithoutButton });
			const noteOk = h.remote ? h.note === null || /^\((Connecting…|Can't connect|Can't read sessions)( · as of \d{1,2}:\d{2})?\)$/.test(h.note) : h.note === null;
			judge('H', `${h.machine}: name = the machine, the ssh badge only on a remote ("ssh"), the note in brackets as before`, h.name === h.machine && (h.remote ? h.ssh === 'ssh' : h.ssh === null) && noteOk, { name: h.name, ssh: h.ssh, note: h.note });
		}
		judge('H', 'the three machines are there in order This Mac, vellis-e2e, the dead host', hs.map((h) => h.machine).join('|') === [THIS_MAC, SSH_ALIAS, DEAD, ...(NOREAD ? [NOREAD] : [])].join('|'), { order: hs.map((h) => h.machine) });
		const dead = hs.find((h) => h.machine === DEAD);
		judge('H', 'the Can’t connect heading has the button enabled (契約1 の 3)', dead?.button?.disabled === false, { note: dead?.note });
	});

	it('G1: This Mac’s button opens a new Dashboard window in front', async function () {
		if (!usable) return this.skip();
		const p = await pressAndWaitNew('G1', () => clickButton(THIS_MAC));
		if (!p.newLabel) return;
		const r = await rootOf(p.newLabel);
		judge('G1', 'the new window has no root (the window of Command + N)', r.found && r.root === null, r);
		const d = await dashboardOf(p.newLabel);
		judge('G1', 'the new window shows the Dashboard, with no error note', d.shown && d.note === null, d);
		await judgeFront('G1', p.newLabel, pid);
		fact('G1', 'the frontmost application before the press', { frontmost_pid_before: p.frontBefore, app_pid: pid });
		await inWindow(p.newLabel, () => shot('req125-g1-dashboard')).catch(() => undefined);
	});

	it('G2: the right-click menu of This Mac’s heading: New Window does the same', async function () {
		if (!usable) return this.skip();
		let items: string[] | null = null;
		const p = await pressAndWaitNew('G2', async () => {
			const how = await rightClickHeading(THIS_MAC);
			const m = await waitFor(() => menuItems(), (v) => v !== null, 3_000);
			items = m.value;
			await shot('req125-g2-menu').catch(() => undefined);
			await browser.$('[data-testid="agents-machine-menu"] [role="menuitem"]').click();
			return how;
		});
		judge('G2', 'the menu has exactly New Window', JSON.stringify(items) === JSON.stringify(['New Window']), { items, how: p.how });
		const closed = await inWindow(AGENTS, () => menuItems());
		judge('G2', 'the menu closed after the choice', closed === null);
		if (!p.newLabel) return;
		const r = await rootOf(p.newLabel);
		judge('G2', 'the new window has no root', r.found && r.root === null, r);
		const d = await dashboardOf(p.newLabel);
		judge('G2', 'the new window shows the Dashboard, with no error note', d.shown && d.note === null, d);
		await judgeFront('G2', p.newLabel, pid);
	});

	it('G3: with Always on Top on, the new window comes in front and the Agents window stays on top', async function () {
		if (!usable) return this.skip();
		const clickPin = async (want: boolean) => {
			await inWindow(AGENTS, () => browser.$('[data-testid="agents-pin"]').click());
			return (await waitFor(() => winStates([AGENTS]), (s) => s[AGENTS]?.onTop === want, 8_000, 400)).ok;
		};
		try {
			if ((await winStates([AGENTS]))[AGENTS]?.onTop === true) fact('G3', 'Always on Top was already on', {});
			const s0 = (await winStates([AGENTS]))[AGENTS];
			const normal0 = s0?.frame && pid !== null ? normalLevelWindowsAt(pid, s0.frame) : null;
			const levelReadable = normal0 === 1;
			fact('G3', 'before the pin: the Agents window among the app’s normal-level windows (cgwins, by its own frame)', { state: s0, normal_level_windows_with_its_frame: normal0, level_readable: levelReadable });
			pinned = true;
			const on = await clickPin(true);
			if (!judge('G3', 'setup: Always on Top is on (the pin; is_always_on_top)', on)) return;
			if (levelReadable) {
				const up = await waitFor(async () => {
					const s = (await winStates([AGENTS]))[AGENTS];
					return s?.frame && pid !== null ? normalLevelWindowsAt(pid, s.frame) : null;
				}, (n) => n === 0, 6_000, 500);
				judge('G3', 'pinned: the Agents window left the normal window level', up.ok, { normal: up.value });
			}
			const p = await pressAndWaitNew('G3', () => clickButton(THIS_MAC));
			if (!p.newLabel) return;
			await judgeFront('G3', p.newLabel, pid);
			await pause(1_000);
			const s1 = await winStates([AGENTS, p.newLabel]);
			const a = s1[AGENTS];
			judge('G3', 'after it the Agents window is still always on top, shown and not minimised', a?.onTop === true && a.visible === true && a.minimized === false, { state: a });
			if (levelReadable) {
				const n1 = a?.frame && pid !== null ? normalLevelWindowsAt(pid, a.frame) : null;
				const nNew = s1[p.newLabel]?.frame && pid !== null ? normalLevelWindowsAt(pid, s1[p.newLabel]!.frame!) : null;
				judge('G3', '...and still above the normal window level, where the new window is (so it stays in front of it)', n1 === 0 && nNew === 1, { agents_normal: n1, new_window_normal: nNew });
			} else {
				fact('G3', 'the window level could not be read from outside: judged by is_always_on_top only', { normal0 });
			}
			await shot('req125-g3-pinned').catch(() => undefined);
		} finally {
			if (pinned) {
				const off = await clickPin(false).catch(() => false);
				pinned = !off;
				fact('G3', 'Always on Top put back off', { done: off });
			}
		}
	});

	// 要件129 で改めた(2026-12-22・根拠= req-129.md 契約1 の 1・3): 前= root が ssh://vellis-e2e<home> で Explorer の行が出る・
	// 後= root の無い Dashboard が vellis-e2e に結びつく(on vellis-e2e)。
	it('G4: vellis-e2e’s button opens a Dashboard bound to that machine (要件129)', async function () {
		if (!usable) return this.skip();
		const p = await pressAndWaitNew('G4', () => clickButton(SSH_ALIAS));
		if (!p.newLabel) return;
		await judgeBoundDashboard('G4', p.newLabel, SSH_ALIAS);
		await judgeFront('G4', p.newLabel, pid);
		await inWindow(p.newLabel, () => shot('req125-g4-remote-dashboard')).catch(() => undefined);
		// The remote heading's menu (契約1 の 2 on a remote): New Window there too (closed by Escape, nothing chosen).
		const items = await inWindow(AGENTS, async () => {
			const how = await rightClickHeading(SSH_ALIAS);
			const m = await waitFor(() => menuItems(), (v) => v !== null, 3_000);
			await browser.keys('Escape');
			return { how, items: m.value };
		});
		judge('G4', 'the right-click menu of the remote heading has exactly New Window', JSON.stringify(items.items) === JSON.stringify(['New Window']), items);
	});

	// 要件129 で改めた(2026-12-22・根拠= req-129.md 契約1 の 1・3): 前= root が ssh://<host>/~ で、開けずに今の知らせ(Could not open
	// the folder: …。new_window で同じ root を開いた窓と同じ言葉)・後= root の無い Dashboard がそのマシンに結びつく(窓を開くときには
	// つながない。つながらない知らせは Select Folder… のシートで出る=要件129 の実機ゲート)。
	it('G5: the Can’t connect host’s button opens a Dashboard bound to it (要件129); the window stays', async function () {
		if (!usable) return this.skip();
		const p = await pressAndWaitNew('G5', () => clickButton(DEAD));
		if (!p.newLabel) return;
		await judgeBoundDashboard('G5', p.newLabel, DEAD);
		await judgeFront('G5', p.newLabel, pid);
		await inWindow(p.newLabel, () => shot('req125-g5-cant-connect')).catch(() => undefined);
		await pause(4_000);
		const still = (await browser.getWindowHandles()).includes(p.newLabel);
		judge('G5', 'the window is still there 4 s later', still);
	});

	// 要件129 で改めた(2026-12-22・根拠= req-129.md 契約1 の 1・3): 前= root が ssh://<host><its home> で Explorer の行が出る・
	// 後= root の無い Dashboard がそのマシンに結びつく(ホームは結びつきが持ち、シートがそこから始まる)。
	it('G6: the Can’t read sessions host’s button opens a Dashboard bound to it (要件129)', async function () {
		if (!usable || !NOREAD) return this.skip();
		const h = (await readHeadings()).find((x) => x.machine === NOREAD);
		judge('G6', 'the heading says Can’t read sessions and its button is enabled', /Can't read sessions/.test(h?.note ?? '') && h?.button?.disabled === false, { note: h?.note, button: h?.button });
		const p = await pressAndWaitNew('G6', () => clickButton(NOREAD));
		if (!p.newLabel) return;
		fact('G6', 'the home known for that machine (the sheet starts there; not judged here)', { home: NOREAD_HOME });
		await judgeBoundDashboard('G6', p.newLabel, NOREAD);
		await judgeFront('G6', p.newLabel, pid);
		await inWindow(p.newLabel, () => shot('req125-g6-cant-read-dashboard')).catch(() => undefined);
	});

	/**
	 * G7 (reviewer の差し戻し: 契約1 の 4・契約3 の 2): an ssh alias that is NOT in Machines (agents.remoteHosts) but has a
	 * document window gets a heading of its own (要件124: the machine heading + the ssh badge + the window's root group).
	 * Its New Window is not refused by Rust: one more window, in front, still there 4 s later — 要件129: a root-less Dashboard
	 * bound to <alias> (before 要件129: root ssh://<alias>/~ with the same Dashboard / note as new_window on that root).
	 */
	async function windowOnlyHost(gate: string, alias: string, docRoot: string): Promise<void> {
		judge(gate, `setup: ${alias} is not one of agents.remoteHosts`, ![SSH_ALIAS, DEAD, NOREAD].includes(alias), { alias });
		const opened = await inWindow(MAIN, () => invokeRaw<string>('new_window', { root: docRoot }));
		fact(gate, 'the document window on the window-only host (new_window from the document window)', { root: docRoot, label: opened.value, message: opened.message });
		if (!judge(gate, 'setup: the document window was opened', opened.ok && typeof opened.value === 'string', opened)) return;
		const docLabel = opened.value!;
		await waitFor(() => browser.getWindowHandles(), (h) => h.includes(docLabel), 15_000);
		const headingRead = () =>
			inWindow(AGENTS, () =>
				browser.execute((sel) => {
					const m = document.querySelector(sel);
					if (!m) return null;
					const heading = m.querySelector('.agents-machine-heading');
					return {
						remote: m.getAttribute('data-remote'),
						name: (heading?.querySelector('[data-testid="agents-machine-name"]')?.textContent ?? '').trim(),
						ssh: (heading?.querySelector('[data-testid="agents-machine-ssh"]')?.textContent ?? '').trim() || null,
						note: (heading?.querySelector('[data-testid="agents-machine-note"]')?.textContent ?? '').trim() || null,
						roots: m.querySelectorAll('[data-testid="agents-root"]').length,
						rootText: Array.from(m.querySelectorAll('[data-testid="agents-root"]')).map((r) => (r.textContent ?? '').replace(/\s+/g, ' ').trim()),
						button: (() => {
							const b = heading?.querySelector('[data-testid="agents-machine-new-window"]') as HTMLButtonElement | null | undefined;
							return b ? { aria: b.getAttribute('aria-label'), title: b.getAttribute('title'), disabled: b.disabled, text: (b.textContent ?? '').trim() } : null;
						})(),
					};
				}, machineSel(alias)),
			);
		const seen = await waitFor(headingRead, (h) => h !== null && h.ssh === 'ssh' && h.roots > 0 && h.button !== null, 60_000, 1_000);
		const hv = seen.value;
		const order = (await readHeadings()).map((h) => h.machine);
		judge(gate, `the Agents window has a heading of its own for ${alias}: name, the ssh badge, a root group (its window), the button`, seen.ok && hv?.name === alias && hv.remote === 'true', { heading: hv, order });
		if (!seen.ok || !hv) {
			await inWindow(AGENTS, () => shot(`req125-${gate.toLowerCase()}-no-heading`)).catch(() => undefined);
			return;
		}
		judge(gate, `${alias}: the button is enabled, title "New Window", aria-label "New Window on ${alias}", no text`, hv.button!.disabled === false && hv.button!.title === 'New Window' && hv.button!.aria === `New Window on ${alias}` && hv.button!.text === '', { button: hv.button });
		await inWindow(AGENTS, () => shot(`req125-${gate.toLowerCase()}-heading`)).catch(() => undefined);
		const p = await pressAndWaitNew(gate, () => clickButton(alias));
		if (!p.newLabel) return;
		// 要件129 で改めた(2026-12-22・根拠= req-129.md 契約1 の 1・3): 前= root が ssh://<alias>/~ で、new_window で同じ root を開いた
		// 窓と同じ Dashboard と知らせ・後= root の無い Dashboard が <alias> に結びつく(Rust は断らない)。
		await judgeBoundDashboard(gate, p.newLabel, alias);
		await judgeFront(gate, p.newLabel, pid);
		await inWindow(p.newLabel, () => shot(`req125-${gate.toLowerCase()}-window`)).catch(() => undefined);
		await pause(4_000);
		judge(gate, 'the window is still there 4 s later', (await browser.getWindowHandles()).includes(p.newLabel));
	}

	it('G7: a window-only ssh host (not in Machines) — its heading’s New Window opens a Dashboard bound to it (要件129)', async function () {
		if (!usable || !WINONLY) return this.skip();
		await windowOnlyHost('G7', WINONLY, `ssh://${WINONLY}${SSH_HOME}`);
	});

	/**
	 * G7b: an alias not in Machines that cannot be reached. A document window whose ssh root failed to open has no root
	 * for the list (WindowManager::window_roots: `root_failed` → None, 要件124), so no heading of its own is made and
	 * there is no button to press (a fact, not a judgement). Its name is then not in the list: agents_new_window from
	 * the Agents window is refused and opens nothing (契約3 の 2 — consistent with "no button").
	 */
	it('G7b: a window-only ssh host that cannot be reached — no heading (root failed); its name is refused', async function () {
		if (!usable || !GONE) return this.skip();
		const docRoot = `ssh://${GONE}${SSH_HOME}`;
		const opened = await inWindow(MAIN, () => invokeRaw<string>('new_window', { root: docRoot }));
		judge('G7b', 'setup: the document window on the unreachable alias was opened', opened.ok && typeof opened.value === 'string', { root: docRoot, ...opened });
		if (!opened.ok || !opened.value) return;
		const d = await dashboardOf(opened.value, 60_000);
		fact('G7b', 'the document window: its root failed (Dashboard with the note)', { label: opened.value, dashboard: d });
		const listed = (await listWindows()).find((w) => w.label === opened.value);
		fact('G7b', 'what __test_list_windows says of it', { window: listed });
		await pause(8_000);
		const present = await inWindow(AGENTS, () => browser.execute((sel) => document.querySelector(sel) !== null, machineSel(GONE)));
		fact('G7b', `a heading of its own for ${GONE} after 8 s (expected none: a failed root is no window group)`, { present, order: (await readHeadings()).map((h) => h.machine) });
		await inWindow(AGENTS, () => shot('req125-g7b-no-heading')).catch(() => undefined);
		if (present) {
			await windowOnlyHost('G7b', GONE, docRoot);
			return;
		}
		const before = (await browser.getWindowHandles()).length;
		const r = await inWindow(AGENTS, () => invokeRaw<string>('agents_new_window', { machine: GONE }));
		await pause(1_500);
		const after = (await browser.getWindowHandles()).length;
		judge('G7b', 'with no heading, agents_new_window for that name is refused ("This machine is not in the Agents list.") and opens nothing', !r.ok && /not in the Agents list/.test(r.message ?? '') && after === before, { ...r, before, after });
	});

	it('R: agents_new_window from a document window is refused', async function () {
		if (!usable) return this.skip();
		const before = (await browser.getWindowHandles()).length;
		const r = await inWindow(MAIN, () => invokeRaw<string>('agents_new_window', { machine: THIS_MAC }));
		await pause(1_500);
		const after = (await browser.getWindowHandles()).length;
		judge('R', 'refused with "Command not available in this window" and no window opened', !r.ok && /Command not available in this window/.test(r.message ?? '') && after === before, { ...r, before, after });
	});

	it('verdict', function () {
		if (!DEVICE) return this.skip();
		fact('verdict', 'failures', { fails });
		if (!usable) throw new Error('req125: the gate could not run (see the setup / environment rows)');
		if (fails.length > 0) throw new Error(`req125: ${fails.length} judgement(s) failed:\n${fails.join('\n')}`);
	});
});
