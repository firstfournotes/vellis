import { browser } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
	assertIpcInterceptionWorks,
	emitEvent,
	emitMenu,
	installGateRecorder,
	invokeFromPage,
	readCapturedIpc,
	report,
	restoreGateRecorder,
	setIpcCapture,
	waitForAppMounted,
	waitForExplorerRow,
	type CapturedIpc,
} from '../gate-helpers';

/**
 * Requirement #107 (the ssh host of a terminal tab in the tab's name and the window's name) — AC-107-7, the device
 * gate (docs/requirements/req-107.md 契約1〜3).
 *
 * A webdriver build on a real, unlocked screen. No real key or click: the spec opens terminals — in a local root's
 * window a Terminal session (要件111 契約7・9: File ▸ New Session…'s own event `menu_new_session` opens the Sessions
 * panel's kind menu and Terminal is chosen by webdriver; the page makes a tmux session with the default name and
 * opens its tab, which attaches with `tmux_open`), in an ssh root's window a terminal tab by Open in Terminal on a
 * folder (the tree row's context menu; `terminal_spawn`, its login shell runs `ssh -t`) —, types into them through the
 * command the keyboard goes through (`terminal_write`, the session id read from the `tmux_open` / `terminal_spawn`
 * answer), switches the tab in front by a DOM click on the tab (the strip's own `onclick`), and reads
 *  - the tab's name (`.tab-title`) and its tooltip (the tab's `title` attribute) from the DOM,
 *  - the title bar's band (`[data-testid="title-bar-title"]`) from the DOM,
 *  - the window's name — the one the Window menu and Mission Control show — as the AX title of the app's only
 *    standard window (scripts/gate-device/axtool.swift `axwins`, pinned to the pid and the executable under test).
 * The ssh is REAL: OpenSSH's client, started by the terminal's shell, connected to the disposable sshd on 127.0.0.1
 * (scripts/e2e-sshd.sh). The terminal's foreground process is then `/usr/bin/ssh -F <disposable config> <what was
 * typed>` (req107-fixtures.sh: the login shell finds the wrapper first on its PATH), which is what Vellis looks at.
 *
 * Every timed judgement measures from the moment just before the bytes are written (or the tab is clicked / the menu
 * event is sent) to the first reading from which the value stayed right, readings every ~0.1 s (the AX read included;
 * the time of a reading is taken after it, so the measure errs long). The measured time is in the row (`ms`).
 *
 * `local` (VELLIS_GATE_VARIANT, run-gate-spec.sh req107 local; the root = <base>/proj107, the window's name `proj107`).
 * Its terminals are Terminal sessions (要件111 契約9) on a THROWAWAY tmux server: TMUX_TMPDIR must be under the gate's
 * base (the app's tmux client makes its sessions there; the spec's own tmux is always `tmux -S <that socket>`, and
 * `after` kills that server) — otherwise the gates that make a session stop as `environment` and nothing touches the
 * user's tmux server. A session's tab is named after the session only (要件111 契約11: A = the default name, the root
 * folder's `proj107`; B = `proj107-2`, as `tmux_new_session` answered); while the foreground of its selected pane is
 * ssh, `<name> · ssh: <host>` (契約11 (m)), its tooltip and the window's name as 要件107's. tmux's status line (the
 * last row) is not the shell's: the prompt is read in the pane's rows.
 *  - G1  a Terminal session's tab A whose shell is local (prompt `g107$`); before: the tab `proj107` (the session's
 *        name), the window `proj107`. The word `ssh` is the gate's wrapper in that shell (`command -v ssh`).
 *        `ssh vellis-e2e` (the alias of the disposable config) typed → within 3 s the tab's name
 *        `proj107 · ssh: vellis-e2e`, its tooltip `ssh: vellis-e2e` (no user typed — the config's `User` is not
 *        read: 契約1 の 3), the window's AX title and the band `proj107 — ssh: vellis-e2e`; still so after one more
 *        poll (2.5 s). The ssh reached the sshd (the remote prompt `r107$`), or the gate stops as `environment`. Every
 *        `terminal_ssh_status` the page sent carried only `focused` (a session number or null — 契約4 の 2)
 *  - G2  a second Terminal session's tab B (local, in front: the window `proj107` again within 3 s, B's name
 *        `proj107-2`). `ssh -p <port> <user>@127.0.0.1` (a user, an option that takes a value) → within 3 s B's name
 *        `proj107-2 · ssh: 127.0.0.1`, its tooltip `ssh: <user>@127.0.0.1`, the window and the band
 *        `proj107 — ssh: 127.0.0.1`; A keeps `proj107 · ssh: vellis-e2e`
 *  - G3  A in front (the window `proj107 — ssh: vellis-e2e` again, within 3 s); `exit` typed in A's remote shell →
 *        within 3 s A's name `proj107` (its tooltip no longer `ssh: …`), the window and the band `proj107`; B keeps
 *        `proj107-2 · ssh: 127.0.0.1`. A is back at the local prompt, or the gate stops as `environment`
 *  - G4  A (no ssh) and B (ssh): B in front → within 1 s the window and the band `proj107 — ssh: 127.0.0.1`; A in front
 *        → within 1 s `proj107`; twice. The tabs' names do not change meanwhile
 *  - G6  B (ssh) in front (the window `proj107 — ssh: 127.0.0.1`); the root of the same window switched to <base>/alt107
 *        — no real key: the event the CLI's `vellis -r` makes Rust send to the window (`root_switch_requested`, emitted
 *        to the page), so the page switches by its own path (`switch_root_confirmed`, the tabs carried over — 要件92
 *        (aa)) → the page asked `switch_root_confirmed` for that root once, B is still in front, and within 3 s the
 *        window's AX title and the band `alt107 — ssh: 127.0.0.1` (契約3 の 3), the tabs' names unchanged; still so
 *        2.5 s later. Then back to proj107 the same way → `proj107 — ssh: 127.0.0.1` within 3 s, still so 2.5 s later
 *  - S   the real ~/.ssh/known_hosts and ~/.ssh/config (the passwd home) were not written (size and mtime unchanged)
 *
 * `ssh` (run-gate-spec.sh req107 ssh; the root = the disposable sshd's `ssh://vellis-e2e<dir>/root`, the window's
 * name `root`; AC-107-8 / #1008: an ssh root's window carries the root's host with no terminal — `root — ssh: vellis-e2e`).
 * G7 runs first (it needs a window with no terminal tab):
 *  - G7  (AC-107-8) no terminal tab in the window: the window's AX title and the band `root — ssh: vellis-e2e`, with
 *        no `@` / user / port; still so 2.5 s later (the page's polls of `terminal_ssh_status` do not take it away).
 *        The root switched the CLI's way (`root_switch_requested`, as G6), each round within its limit and still so
 *        2.5 s later: → `<root>/docs` = `docs — ssh: vellis-e2e`; → the same folder by address with a user and a port
 *        in the URI (`ssh://<user>@127.0.0.1:<port><dir>/root`) = `root — ssh: 127.0.0.1` (no user, no port); → a
 *        local folder <base>/local107 = `local107` (nothing added); → the ssh root again = `root — ssh: vellis-e2e`.
 *        Then Duplicate Window (`menu_duplicate_window`, as ssh-root-gates #34): within 15 s both windows' AX titles
 *        and the new window's title as Rust set it (`plugin:window|title`) `root — ssh: vellis-e2e`, still so 2.5 s
 *        later; the new window is closed again (`plugin:window|destroy`). The app could not open the address root →
 *        `environment` (the disposable sshd by address, not what AC-107-8 judges)
 *  - G5  before any terminal: the window and the band already `root — ssh: vellis-e2e` (AC-107-8; R2 E4 approved
 *        2026-12-12). (要件111 ステージ2 で、ここまでにした: ssh の root の Open in Terminal は接続先の tmux のセッションの
 *        タブになり〔req-111.md 契約19〕、そのタブと窓の名前は tests/e2e/specs/req111-stage2-gate.e2e.ts の G2 が見る。下の
 *        「Open in Terminal …」以降は前の期待。)
 *        Before: Open in Terminal on the ssh root's `docs` (要件111 契約9: the File menu's tmux-less terminal is
 *        gone; on an ssh root Open in Terminal still opens a terminal tab whose login shell runs `exec ssh -t vellis-e2e
 *        …` — 要件76 契約6 — until 要件111 ステージ2) → within 5 s of the menu press the tab's name and tooltip
 *        `ssh: vellis-e2e`, the window and the band `root — ssh: vellis-e2e`; still so 2.5 s later. The remote shell
 *        came up (`r107$`) through the gate's wrapper, or the gate stops as `environment`. Then a second terminal tab
 *        (Open in Terminal on `docs` again) whose ssh the gate's wrapper
 *        sends to `-p <port> <user>@127.0.0.1` instead (req107-fixtures.sh: `<base>/probe/ssh-redirect`, used once; the
 *        terminal's foreground process is then a real ssh to 127.0.0.1) → within 5 s its name `ssh: 127.0.0.1`, its
 *        tooltip `ssh: <user>@127.0.0.1`, the window and the band `root — ssh: 127.0.0.1` (the focused tab's host comes
 *        before the root's; one `— ssh:`), still so 2.5 s later; the first terminal in front → `root — ssh: vellis-e2e`,
 *        the second → `root — ssh: 127.0.0.1` within 1 s each. Every `terminal_ssh_status` carried only `focused`
 *  - S   as above
 *
 * One JSON line per judgement in `$VELLIS_GATE_SHOTS/req107-report.jsonl` (`pass`; a line without `pass` is a fact;
 * `gate: "environment"` = the environment stopped that gate, not the product). The last `it` of each variant fails when
 * any judgement failed, any gate was stopped by the environment or any gate was never judged, so the wdio exit status
 * is the verdict — an environment stop is never green.
 *
 * The environment (stops, never verdicts): a locked screen (CGSSessionScreenIsLocked — checked before every gate; AX is
 * then not read at all), the test window hidden to its page (`document.visibilityState`; Vellis rightly does not look
 * while its window is hidden — 契約1 の 5 — so the gate waits VELLIS_GATE_COVER_WAIT seconds, default 60, and never
 * raises its window over the user's), AX showing no standard window (no Accessibility permission for this terminal),
 * an account login shell that is not zsh / bash (the throwaway .zprofile that puts the wrapper first would not be
 * read), the wrapper not first on the terminal's PATH, an ssh that never reached the sshd.
 *
 * Nothing of the user's is reached: the app runs in a throwaway home (local) or the sshd's fake home (ssh); the local
 * variant's tmux sessions live on the throwaway server under the base only (above); every ssh
 * goes through `<sshd dir>/bin/ssh` = `/usr/bin/ssh -F <disposable ssh_config>` (known_hosts in the sshd's home,
 * `GlobalKnownHostsFile /dev/null`, BatchMode); the sshd listens on 127.0.0.1 only. No application but the test app's
 * window is touched; the test window is never brought to the front.
 *
 * Build and run (from the repository root):
 *   pnpm tauri build --debug --no-bundle -f webdriver,dev-features
 *   cp src-tauri/target/debug/vellis <out>/vellis-gate107
 *   xcrun swiftc -O scripts/gate-device/axtool.swift -o <out>/axtool        # Accessibility for this terminal
 *   export VELLIS_GATE_BIN=<out>/vellis-gate107 VELLIS_GATE_AXTOOL=<out>/axtool VELLIS_GATE_OUT=<out>
 *   scripts/gate-device/req107-gate.sh all       # local, then ssh (each starts and stops its own disposable sshd)
 *   scripts/gate-device/req107-gate.sh local     # = scripts/gate-device/run-gate-spec.sh req107 local
 *   scripts/gate-device/req107-gate.sh ssh       # = scripts/gate-device/run-gate-spec.sh req107 ssh
 *   rm -f ~/Library/Preferences/vellis-gate107.plist                       # afterwards (lib.sh)
 * Runs only under those scripts (VELLIS_GATE_DEVICE=1). Not run on a device when written (2026-12-12; G7 and the new
 * G5 2026-12-13; the Terminal sessions of 要件111 2026-12-19): the red / green verdict belongs to the test runner.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const VARIANT = process.env.VELLIS_GATE_VARIANT ?? 'local';
const axtool = process.env.VELLIS_GATE_AXTOOL ?? '';
const bin = process.env.VELLIS_GATE_BIN ?? '';
const base = process.env.VELLIS_GATE_REQ107_BASE ?? '';
const appHome = process.env.VELLIS_E2E_APP_HOME ?? '';
const sshAlias = process.env.VELLIS_E2E_SSH_ALIAS ?? '';
const sshPort = process.env.VELLIS_E2E_SSH_PORT ?? '';
const sshRootDir = process.env.VELLIS_E2E_SSH_ROOT ?? '';
const sshUri = process.env.VELLIS_E2E_SSH_URI ?? '';
const sshHome = process.env.VELLIS_E2E_SSH_HOME ?? '';
const tmuxTmp = process.env.TMUX_TMPDIR ?? '';
const REPORT = 'req107-report.jsonl';
const COVER_WAIT_MS = Math.max(0, Number(process.env.VELLIS_GATE_COVER_WAIT ?? '60')) * 1000;

const localRoot = base ? path.join(base, 'proj107') : '';
/** G6: the second local root the window is switched to (req107-fixtures.sh). */
const altRoot = base ? path.join(base, 'alt107') : '';
const probeDir = base ? path.join(base, 'probe') : '';
/** G7: the local folder the ssh root's window is switched to (req107-fixtures.sh ssh). */
const localSwitchRoot = base ? path.join(base, 'local107') : '';
/** G5: left here, the wrapper sends the next ssh elsewhere (3 lines: the word to replace, a port, user@host; used once). */
const redirectFile = () => path.join(probeDir, 'ssh-redirect');
const wrapperPath = base ? path.join(base, 'sshwrap', 'ssh') : '';
const wrapperLog = () => path.join(probeDir, 'ssh-wrapper.log');
/** One word for the shell: single quotes, a `'` as `'\''`. */
const sq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
const pause = (ms: number) => browser.pause(ms);

/** The product's words: src/lib/layout/tab-content.ts EMPTY_TAB_TITLE, ssh-title.ts, src/lib/context-menu.ts. */
const EMPTY_TAB_TITLE = 'New Tab';
const OPEN_IN_TERMINAL = 'Open in Terminal';
/** Between the window's name and the host (契約3 の 1: an em dash with a space on each side). */
const SSH_SEPARATOR = ' — ssh: ';
/** 要件111 契約11 (m): a session's tab whose selected pane runs ssh is `<name> · ssh: <host>` (src/lib/layout/tab-label.ts). */
const SESSION_SSH_SEPARATOR = ' · ';
/** File ▸ New Session… (src/lib/layout/tab-menu.ts MENU_NEW_SESSION_EVENT) and its kind (src/lib/tmux-panel.ts TMUX_LAUNCH_LABELS). */
const NEW_SESSION_EVENT = 'menu_new_session';
const TERMINAL_KIND = 'Terminal';
/** The Sessions panel's kind menu and its items (src/components/SessionsPanel.svelte). */
const LAUNCH_MENU = '.sessions-menu-launch[role="menu"]';
const LAUNCH_ITEM = `${LAUNCH_MENU} button.sessions-menu-item[role="menuitem"]`;
/** File ▸ Duplicate Window (src/lib/duplicate-window.ts MENU_DUPLICATE_WINDOW_EVENT). */
const DUPLICATE_WINDOW_EVENT = 'menu_duplicate_window';
const SSH_STATUS_COMMAND = 'terminal_ssh_status';
/** The CLI's root switch as the window gets it (src/lib/root-switch-request.ts; Rust's ROOT_SWITCH_REQUESTED_EVENT). */
const ROOT_SWITCH_REQUESTED_EVENT = 'root_switch_requested';
const SWITCH_ROOT_CONFIRMED_COMMAND = 'switch_root_confirmed';
/** The prompts of the throwaway homes (req107-fixtures.sh): the app's local shell, the sshd's remote shell. */
const PROMPT_LOCAL = 'g107$';
const PROMPT_REMOTE = 'r107$';
const CAPTURE = ['tmux_new_session', 'tmux_open', 'terminal_spawn', SSH_STATUS_COMMAND, SWITCH_ROOT_CONFIRMED_COMMAND];

/** ssh started / ended → the names (契約1 の 5: about 2 s). */
const SSH_LIMIT_MS = 3_000;
/** The focused tab changed → the window's name (契約1 の 5: at once; the brief's guide 1 s). */
const SWITCH_LIMIT_MS = 1_000;
/** The root switched → the window's name (契約3 の 3: the page asks again at once; the brief's guide 3 s). */
const ROOT_SWITCH_LIMIT_MS = 3_000;
/** Open in Terminal on an ssh root → the names (the login shell and ssh start first, then one poll). */
const SSH_ROOT_LIMIT_MS = 5_000;
/** G7: the root switched to an ssh root → the window's name (the app may open an ssh connection first). */
const SSH_ROOT_SWITCH_LIMIT_MS = 10_000;
/** G7: Duplicate Window of the ssh root → both windows' names (a window is built and its page started first). */
const NEW_WINDOW_LIMIT_MS = 15_000;
/** How long a measure keeps reading after its limit, so a late change is measured, not just missed. */
const WATCH_MS = 10_000;
/** One poll later (契約1 の 5: 2 s) the names must still be right. */
const STAY_MS = 2_500;

// --- judgement ---------------------------------------------------------------------------------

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

// --- AX (read only, pid-pinned) ------------------------------------------------------------------

function ax(args: string[]): Record<string, unknown>[] {
	let out: string;
	try {
		out = execFileSync(axtool, args, { encoding: 'utf8', timeout: 30_000, env: { ...process.env, AXTOOL_EXPECT_EXE: bin } });
	} catch (e) {
		const err = e as { stderr?: string; message?: string };
		throw new Error(`axtool ${args.join(' ')} failed: ${err.stderr?.trim() || err.message}`);
	}
	return out
		.split('\n')
		.filter(Boolean)
		.map((line) => JSON.parse(line) as Record<string, unknown>);
}

function appPid(): number {
	const pids = ax(['pids-of-exe', bin]).map((r) => r.pid as number);
	if (pids.length !== 1) throw new Error(`expected one app process of ${bin}, found ${JSON.stringify(pids)}`);
	return pids[0]!;
}

/** The app's standard windows by AX (title, frame). */
function standardWindows(pid: number): Array<Record<string, unknown>> {
	try {
		return ax(['axwins', String(pid)]).filter((w) => w.subrole === 'AXStandardWindow');
	} catch {
		return [];
	}
}

function screenLocked(): boolean {
	try {
		const out = execFileSync('ioreg', ['-n', 'Root', '-d1', '-a'], { encoding: 'utf8', timeout: 10_000 });
		return /<key>CGSSessionScreenIsLocked<\/key>\s*<true\/>/.test(out);
	} catch {
		return false;
	}
}

// --- the page: tabs, terminals -------------------------------------------------------------------

interface TabInfo {
	id: string;
	title: string;
	selected: boolean;
	group: string;
	focused: boolean;
	index: number;
}
async function tabs(): Promise<TabInfo[]> {
	return browser.execute(() =>
		Array.from(document.querySelectorAll<HTMLElement>('.group[data-group-id] .tab-strip .tab[data-tab-id]')).map((el) => {
			const g = el.closest<HTMLElement>('.group[data-group-id]');
			const strip = el.parentElement;
			return {
				id: el.dataset.tabId ?? '',
				title: (el.querySelector('.tab-title')?.textContent ?? '').trim(),
				selected: el.getAttribute('aria-selected') === 'true',
				group: g?.dataset.groupId ?? '',
				focused: g?.dataset.focused === 'true',
				index: strip ? Array.from(strip.children).indexOf(el) : -1,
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

/** Press tab `id` in the strip (its own onclick — the page's path for a click on a tab). True when it was there. */
async function clickTab(id: string): Promise<boolean> {
	return browser.execute((tid) => {
		const el = document.querySelector<HTMLElement>(`.tab-strip .tab[data-tab-id="${tid}"]`);
		el?.click();
		return el !== null;
	}, id);
}
async function activateTab(id: string): Promise<boolean> {
	if (!(await clickTab(id))) return false;
	return (await waitFor(tabs, (list) => frontTab(list)?.id === id, 5_000)).ok;
}

/** The terminal's rows as text (the DOM renderer); null when there are no DOM rows (WebGL, or not drawn). */
async function rows(tabId: string): Promise<string[] | null> {
	return browser.execute((tid) => {
		const el = document.querySelector(`.tab-panel[data-tab-id="${tid}"] .xterm-rows`);
		if (!el) return null;
		return Array.from(el.children).map((r) => (r.textContent ?? '').replace(/ /g, ' ').replace(/\s+$/, ''));
	}, tabId);
}
async function renderer(tabId: string): Promise<{ domRows: boolean; canvases: number }> {
	return browser.execute((tid) => {
		const panel = document.querySelector(`.tab-panel[data-tab-id="${tid}"]`);
		return { domRows: !!panel?.querySelector('.xterm-rows'), canvases: panel?.querySelectorAll('canvas').length ?? 0 };
	}, tabId);
}
async function waitRows(tabId: string, ok: (rs: string[]) => boolean, timeout: number): Promise<{ rows: string[] | null; ok: boolean }> {
	const r = await waitFor(() => rows(tabId), (rs) => rs !== null && ok(rs), timeout);
	return { rows: r.value, ok: r.ok };
}
/** The last row with text on the terminal's screen: the cursor's line, where the shell's prompt waits. */
const lastRow = (rs: string[]) => [...rs].reverse().find((r) => r.trim() !== '') ?? '';
/**
 * The shell's prompt is on the last row with text. In a Terminal session's tab (`session`: tmux, 要件111 契約9) the
 * screen's last row is tmux's status line, not the shell's: the pane's rows are read.
 */
const atPrompt = (prompt: string, session = false) => (rs: string[]) => lastRow(session ? rs.slice(0, -1) : rs).startsWith(prompt);

/** Type `line` + Return into terminal session `sid` (the bytes go where the keyboard's go: `terminal_write`). */
async function typeLine(gate: string, sid: number, line: string): Promise<void> {
	const r = await invokeFromPage('terminal_write', { id: sid, data: Array.from(Buffer.from(`${line}\r`, 'utf8')) });
	if (!r.ok) throw new Error(`${gate}: terminal_write failed: ${r.error}`);
}

async function captured(): Promise<CapturedIpc[]> {
	return readCapturedIpc();
}

interface WindowRow {
	label: string;
	root?: string | null;
}
/** The app's windows as Rust registered them (the webdriver build's `__test_list_windows`). */
async function listWindows(): Promise<WindowRow[]> {
	const r = await invokeFromPage<WindowRow[]>('__test_list_windows');
	return r.value ?? [];
}
/** A window's title as Rust set it (`plugin:window|title`); null when it could not be read. */
async function rustTitle(label: string): Promise<string | null> {
	const r = await invokeFromPage<string>('plugin:window|title', { label });
	return r.ok ? r.value : null;
}
/** The started terminal's session id from the first `cmd` answer in `list`. */
function sessionOf(list: CapturedIpc[], cmd: string): { id: number | null; entry: CapturedIpc | null } {
	const entry = list.find((c) => c.cmd === cmd) ?? null;
	const body = entry?.body as { id?: unknown } | null | undefined;
	return { id: typeof body?.id === 'number' ? body.id : null, entry };
}

/** Refuse the page a WebGL context so the terminals use xterm.js's DOM renderer and their rows are text (as req76). */
async function forceDomRenderer(): Promise<void> {
	await browser.execute(() => {
		const w = window as unknown as { __gate107getContext?: unknown };
		if (w.__gate107getContext) return;
		const proto = HTMLCanvasElement.prototype as unknown as { getContext: (this: HTMLCanvasElement, type: string, ...rest: unknown[]) => unknown };
		const original = proto.getContext;
		w.__gate107getContext = original;
		proto.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
			if (type === 'webgl2' || type === 'webgl' || type === 'experimental-webgl') return null;
			return original.call(this, type, ...rest);
		};
	});
}
async function restoreRenderer(): Promise<void> {
	await browser.execute(() => {
		const w = window as unknown as { __gate107getContext?: unknown };
		if (!w.__gate107getContext) return;
		(HTMLCanvasElement.prototype as unknown as { getContext: unknown }).getContext = w.__gate107getContext;
		delete w.__gate107getContext;
	});
}

async function holdsTerminal(tabId: string): Promise<boolean> {
	return browser.execute((tid) => document.querySelector(`.tab-panel[data-tab-id="${tid}"] .xterm`) !== null, tabId);
}

/**
 * The tab a terminal opened in: a tab not in `before`, or — when the tab in front was the empty `New Tab` — that same
 * tab, now holding the terminal under the same id (a terminal may take over an empty tab in front; a window starts
 * with one). As req76's openedTerminalTab.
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

interface Term {
	id: string;
	sid: number;
	/** A Terminal session's name (`tmux_new_session`'s answer); null for a terminal tab of an ssh root. */
	session: string | null;
}

/** Open a terminal by `start`; the tab, drawn by the DOM renderer, and its NEW session (the first `cmd` answer). */
async function startTerminal(gate: string, start: () => Promise<void>, cmd: 'tmux_open' | 'terminal_spawn'): Promise<Term> {
	const before = await tabs();
	const mark = (await captured()).length;
	await start();
	const tab = await openedTerminalTab(before, 15_000);
	must(gate, 'a terminal tab opened (a new tab, or the empty tab in front replaced in place)', tab !== null, { before });
	const xt = await waitFor(() => holdsTerminal(tab!.id), (v) => v, 15_000);
	must(gate, 'the tab holds a terminal (xterm.js)', xt.ok, { tab });
	const s = await waitFor(async () => sessionOf((await captured()).slice(mark), cmd), (v) => v.id !== null, 15_000);
	must(gate, `${cmd} answered a session`, s.value.id !== null, { entry: s.value.entry });
	const r = await waitFor(() => renderer(tab!.id), (v) => v.domRows, 15_000);
	if (!r.ok) environment(gate, 'the terminal is not drawn by the DOM renderer, so its text cannot be read', { renderer: r.value });
	let session: string | null = null;
	if (cmd === 'tmux_open') {
		const made = (await captured()).slice(mark).find((c) => c.cmd === 'tmux_new_session') ?? null;
		const body = made?.body as { name?: unknown } | null | undefined;
		const args = made?.args as { name?: unknown; launch?: unknown } | null | undefined;
		session = made?.ok && typeof body?.name === 'string' && body.name !== '' ? body.name : null;
		must(gate, 'tmux_new_session answered the session’s name', session !== null, { made });
		judge(gate, 'New Session… ▸ Terminal asked no name and made a shell-only session (tmux_new_session name "" and launch "shell")', args?.name === '' && args?.launch === 'shell', { args });
	}
	return { id: tab!.id, sid: s.value.id!, session };
}

// --- the throwaway tmux server (local: the Terminal sessions, 要件111) ------------------------------

const tmuxBin = ['/opt/homebrew/bin/tmux', '/usr/local/bin/tmux'].find((p) => fs.existsSync(p)) ?? '';
const tmuxSock = tmuxTmp ? path.join(tmuxTmp, `tmux-${process.getuid?.() ?? 0}`, 'default') : '';

/** Why the app must not make a tmux session here (null = it may): the server must be the gate's throwaway one. */
function tmuxRefusal(): string | null {
	if (!tmuxBin) return 'tmux is not installed (/opt/homebrew/bin/tmux, /usr/local/bin/tmux): a terminal of a local root is a tmux session (要件111 契約9)';
	if (!base || !tmuxTmp || !tmuxTmp.startsWith(base) || !tmuxSock.startsWith(base)) {
		return `TMUX_TMPDIR (${tmuxTmp || 'unset'}) is not under the gate's throwaway base (${base}): the app would make its sessions on the user's tmux server; refusing (run-gate-spec.sh req107 local must set TMUX_TMPDIR=<base>/tmux)`;
	}
	return null;
}

/** The gate's tmux: always `-S <throwaway socket>` under the base, never TMUX of this process. */
function tmux(args: string[]): string {
	const refusal = tmuxRefusal();
	if (refusal) throw new Error(refusal);
	return execFileSync(tmuxBin, ['-S', tmuxSock, ...args], {
		encoding: 'utf8',
		timeout: 15_000,
		env: { HOME: appHome || os.tmpdir(), PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'en_US.UTF-8', TERM: 'xterm-256color', SHELL: '/bin/sh', TMUX_TMPDIR: tmuxTmp },
	});
}

const launchMenuShown = () => browser.execute((sel) => document.querySelector(sel) !== null, LAUNCH_MENU);

/**
 * File ▸ New Session… ▸ Terminal (要件111 契約7・9; the menu's own event): the Sessions panel opens its kind menu (only
 * once tmux answered its first read, so the event is sent again until it is up) and Terminal is chosen. No name is
 * asked: the page makes a tmux session with the default name on the throwaway server and opens its tab (`tmux_open`).
 */
async function newSessionTerminal(gate: string): Promise<Term> {
	const refusal = tmuxRefusal();
	if (refusal) environment(gate, refusal);
	return startTerminal(
		gate,
		async () => {
			const shown = await waitFor(
				async () => {
					if (await launchMenuShown()) return true;
					await emitMenu(NEW_SESSION_EVENT);
					await pause(700);
					return launchMenuShown();
				},
				(v) => v,
				20_000,
				300,
			);
			must(gate, 'File ▸ New Session… opened the Sessions panel’s kind menu', shown.ok);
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
			must(gate, `the kind menu’s ${TERMINAL_KIND} item was chosen`, clicked);
		},
		'tmux_open',
	);
}

/**
 * Open in Terminal on the folder `uri` of an ssh root (the tree row's context menu, pressed by webdriver — as req76's
 * openInTerminalFromTree): a terminal tab whose login shell runs `ssh -t` (`terminal_spawn`; 要件76 契約6).
 */
async function openInTerminal(gate: string, uri: string): Promise<Term> {
	return startTerminal(
		gate,
		async () => {
			await waitForExplorerRow(uri, { timeout: 60_000 });
			const opened = await browser.execute((u) => {
				const row = Array.from(document.querySelectorAll<HTMLElement>('.explorer-item')).find((r) => r.title === u);
				if (!row) return false;
				const r = row.getBoundingClientRect();
				row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: r.x + 12, clientY: r.y + r.height / 2 }));
				return true;
			}, uri);
			must(gate, `the context menu opened on ${uri}`, opened);
			const item = await waitFor(
				() =>
					browser.execute((label) => {
						const items = Array.from(document.querySelectorAll<HTMLButtonElement>('.context-menu .context-menu-item'));
						const it = items.find((b) => (b.textContent ?? '').trim() === label);
						return { present: !!it, enabled: it ? !it.disabled : false, items: items.map((b) => (b.textContent ?? '').trim()) };
					}, OPEN_IN_TERMINAL),
				(v) => v.present,
				5_000,
			);
			must(gate, 'the folder row’s menu has Open in Terminal, enabled', item.value.present && item.value.enabled, { items: item.value.items });
			await browser.execute((label) => {
				Array.from(document.querySelectorAll<HTMLButtonElement>('.context-menu .context-menu-item'))
					.find((b) => (b.textContent ?? '').trim() === label)
					?.click();
			}, OPEN_IN_TERMINAL);
		},
		'terminal_spawn',
	);
}

// --- the names: what is read, how it is measured -------------------------------------------------

interface Seen {
	/** ms since the measure's start, taken after the reading. */
	ms: number;
	tabs: Record<string, { title: string | null; tooltip: string | null }>;
	band: string | null;
	visibility: string;
	/** The AX title of the app's only standard window; null when AX shows another number of them. */
	ax: string | null;
	axWindows: number;
}

async function readSeen(pid: number, ids: string[], t0: number): Promise<Seen> {
	const dom = await browser.execute((list: string[]) => {
		const out: Record<string, { title: string | null; tooltip: string | null }> = {};
		for (const id of list) {
			const el = document.querySelector(`.tab-strip .tab[data-tab-id="${id}"]`);
			out[id] = el ? { title: (el.querySelector('.tab-title')?.textContent ?? '').trim(), tooltip: el.getAttribute('title') } : { title: null, tooltip: null };
		}
		const band = document.querySelector('[data-testid="title-bar-title"]');
		return { tabs: out, band: band ? (band.textContent ?? '').trim() : null, visibility: document.visibilityState as string };
	}, ids);
	const wins = standardWindows(pid);
	return { ms: Date.now() - t0, ...dom, ax: wins.length === 1 ? String(wins[0]!.title ?? '') : null, axWindows: wins.length };
}

interface Check {
	key: string;
	want: string;
	tab?: string;
	ok: (s: Seen) => boolean;
	value: (s: Seen) => unknown;
}
const tabName = (label: string, id: string, want: string): Check => ({
	key: `tab ${label}’s name`,
	want,
	tab: id,
	ok: (s) => s.tabs[id]?.title === want,
	value: (s) => s.tabs[id]?.title ?? null,
});
const tabTooltip = (label: string, id: string, want: string): Check => ({
	key: `tab ${label}’s tooltip`,
	want,
	tab: id,
	ok: (s) => s.tabs[id]?.tooltip === want,
	value: (s) => s.tabs[id]?.tooltip ?? null,
});
const tabTooltipNotSsh = (label: string, id: string): Check => ({
	key: `tab ${label}’s tooltip`,
	want: '(not ssh: …)',
	tab: id,
	ok: (s) => s.tabs[id] !== undefined && s.tabs[id]!.title !== null && !(s.tabs[id]!.tooltip ?? '').startsWith('ssh:'),
	value: (s) => s.tabs[id]?.tooltip ?? null,
});
/** The window's name: its AX title (Window menu, Mission Control) and the band — the same text (契約3 の 2). */
const windowName = (want: string): Check[] => [
	{ key: 'the window’s name (AX title)', want, ok: (s) => s.ax === want, value: (s) => s.ax },
	{ key: 'the title bar’s band', want, ok: (s) => s.band === want, value: (s) => s.band },
];
/** AC-107-8: neither the user nor the port of an ssh root's URI is in the window's name or the band (`@`, `:<digits>`). */
const noUserOrPort = (port: string): Check => ({
	key: 'no user and no port in the window’s name and the band',
	want: '(no @, no :<port>)',
	ok: (s) =>
		[s.ax, s.band].every((t) => t !== null && !t.includes('@') && !/:\d/.test(t) && !(port !== '' && t.includes(port))),
	value: (s) => ({ ax: s.ax, band: s.band }),
});

interface Watch {
	/** Per check: ms of the first reading from which it stayed right; null when it was not right at the end. */
	first: Record<string, number | null>;
	last: Seen;
	samples: number;
	hidden: boolean;
	axMissing: boolean;
}

/** Read every ~0.1 s from `t0` until every check holds at one reading, or `until` ms have passed. */
async function watch(pid: number, t0: number, checks: Check[], until = WATCH_MS): Promise<Watch> {
	const ids = [...new Set(checks.map((c) => c.tab).filter((t): t is string => !!t))];
	const first: Record<string, number | null> = {};
	let samples = 0;
	let hidden = false;
	let axMissing = false;
	let last: Seen;
	for (;;) {
		last = await readSeen(pid, ids, t0);
		samples++;
		if (last.visibility !== 'visible') hidden = true;
		if (last.ax === null) axMissing = true;
		for (const c of checks) {
			if (!c.ok(last)) first[c.key] = null;
			else if (first[c.key] === undefined || first[c.key] === null) first[c.key] = last.ms;
		}
		if (checks.every((c) => c.ok(last))) break;
		if (Date.now() - t0 > until) break;
		await pause(80);
	}
	return { first, last, samples, hidden, axMissing };
}

/**
 * Judge every check of `w` against `limit` (ms), each with its measured time. When something was not right and the
 * window was hidden to its page meanwhile (Vellis does not look then — 契約1 の 5) or AX did not show the window, the
 * gate stops as `environment` instead: that reading says nothing of the product.
 */
function judgeTimed(gate: string, what: string, checks: Check[], w: Watch, limit: number): void {
	const late = checks.filter((c) => !(w.first[c.key] !== null && w.first[c.key] !== undefined && w.first[c.key]! <= limit));
	fact(gate, `measured: ${what}`, { limit_ms: limit, first_ms: w.first, samples: w.samples, last: w.last, hidden: w.hidden });
	if (late.length > 0 && w.hidden) {
		environment(gate, `the test window was hidden to its page (document.visibilityState) during “${what}”: Vellis does not look then (契約1 の 5)`, { late: late.map((c) => c.key), last: w.last });
	}
	if (late.length > 0 && screenLocked()) {
		environment(gate, `the screen got locked during “${what}” (CGSSessionScreenIsLocked)`, { late: late.map((c) => c.key), last: w.last });
	}
	if (late.some((c) => c.key.startsWith('the window’s name')) && w.axMissing) {
		environment(gate, `AX did not show exactly one standard window of the app during “${what}” (Accessibility permission, or the screen)`, { last: w.last });
	}
	for (const c of checks) {
		const ms = w.first[c.key] ?? null;
		judge(gate, `${what}: ${c.key} is “${c.want}” within ${limit} ms`, ms !== null && ms <= limit, { ms, seen: c.value(w.last) });
	}
}

/** One poll later the names are still right (they do not flip back on the next look). */
async function judgeStays(gate: string, what: string, pid: number, checks: Check[]): Promise<void> {
	await pause(STAY_MS);
	const ids = [...new Set(checks.map((c) => c.tab).filter((t): t is string => !!t))];
	const s = await readSeen(pid, ids, Date.now());
	const ok = checks.every((c) => c.ok(s));
	if (!ok && (s.visibility !== 'visible' || screenLocked())) {
		environment(gate, `the test window was hidden to its page, or the screen locked, when “${what}” was read again`, { seen: s });
	}
	judge(gate, `${what}: still so ${STAY_MS} ms later (one more poll)`, ok, {
		seen: Object.fromEntries(checks.map((c) => [c.key, c.value(s)])),
	});
}

/** Every `terminal_ssh_status` the page sent carried only `focused`: a session number or null (契約4 の 2). */
async function judgeStatusArgs(gate: string): Promise<void> {
	const calls = (await captured()).filter((c) => c.cmd === SSH_STATUS_COMMAND);
	const bad = calls.filter((c) => {
		const a = c.args as Record<string, unknown> | null;
		if (!a || typeof a !== 'object') return true;
		const keys = Object.keys(a);
		return keys.length !== 1 || keys[0] !== 'focused' || !(a.focused === null || (typeof a.focused === 'number' && Number.isInteger(a.focused)));
	});
	judge(gate, `the page asked ${SSH_STATUS_COMMAND} with only the focused tab’s session number (契約4 の 2)`, calls.length > 0 && bad.length === 0, {
		calls: calls.length,
		bad: bad.slice(0, 5).map((c) => c.args),
		last_answer: calls.length ? calls[calls.length - 1]!.body : null,
	});
}

// --- the environment's preconditions -------------------------------------------------------------

async function visibility(): Promise<string> {
	return browser.execute(() => document.visibilityState as string);
}

/** Before each gate: the screen unlocked (else AX is not read at all) and the test window visible to its page. */
async function preflight(gate: string): Promise<void> {
	if (screenLocked()) environment(gate, 'the screen is locked (CGSSessionScreenIsLocked): AX was not read');
	const v = await waitFor(visibility, (s) => s === 'visible', COVER_WAIT_MS, 500);
	if (!v.ok) {
		environment(gate, `the test window stayed hidden to its page for ${COVER_WAIT_MS / 1000} s (document.visibilityState=${v.value}): covered or minimized; the gate does not raise it over the user’s windows`);
	}
}

function requireShell(gate: string): void {
	const shell = os.userInfo().shell ?? '';
	if (!/\/(zsh|bash)$/.test(shell)) {
		environment(gate, `the account’s login shell (${shell}) is not zsh or bash: the throwaway .zprofile / .bash_profile that puts the disposable ssh first would not be read`);
	}
}

function wrapperLines(): string[] {
	return fs.existsSync(wrapperLog()) ? fs.readFileSync(wrapperLog(), 'utf8').split('\n').filter(Boolean) : [];
}

/** What `ssh` is in the shell of `t` (written to a probe file, so a long path needs no row of its own). */
async function sshInShell(gate: string, t: Term): Promise<string | null> {
	const file = path.join(probeDir, `which-${t.sid}.txt`);
	fs.rmSync(file, { force: true });
	await typeLine(gate, t.sid, `command -v ssh > ${sq(file)}`);
	const r = await waitFor(async () => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''), (s) => s.endsWith('\n'), 15_000);
	return r.ok ? r.value.trim() : null;
}

/** The real ~/.ssh files (the passwd home: OpenSSH reads it, not $HOME). */
const realSshFiles = () => ['known_hosts', 'config'].map((n) => path.join(os.userInfo().homedir, '.ssh', n));
const statOf = (f: string) => (fs.existsSync(f) ? { size: fs.statSync(f).size, mtimeMs: fs.statSync(f).mtimeMs } : null);

/** Common setup: the recorder (IPC capture), the DOM renderer, the pid; AX shows the app's window. */
async function setup(): Promise<number> {
	if (screenLocked()) environment('setup', 'the screen is locked (CGSSessionScreenIsLocked): AX does not show the windows’ titles');
	await waitForAppMounted();
	await installGateRecorder();
	await assertIpcInterceptionWorks();
	await setIpcCapture(CAPTURE);
	await forceDomRenderer();
	const pid = appPid();
	const w = await waitFor(async () => standardWindows(pid), (list) => list.length === 1, 15_000);
	if (!w.ok) environment('setup', `AX shows ${w.value.length} standard windows of the app, not 1 (Accessibility permission for this terminal?)`, { windows: w.value });
	return pid;
}

function verdict(name: string, expected: string[]): void {
	const missing = expected.filter((g) => !judged.has(g));
	report(REPORT, { gate: 'verdict', variant: VARIANT, pass: fails.length === 0 && environments.length === 0 && missing.length === 0, fails, environments, missing });
	if (fails.length || environments.length || missing.length) {
		throw new Error(`req107 ${name}: ${fails.length} failed, ${environments.length} environment, ${missing.length} not judged — ${JSON.stringify({ fails, environments, missing })}`);
	}
}

// =======================================================================================
describe('Requirement #107 AC-107-7 — a real ssh in a Terminal session’s tab of a local root names the tab and the window', function () {
	this.timeout(900_000);
	let pid = 0;
	let termA: Term | null = null;
	let termB: Term | null = null;
	const rootName = path.basename(localRoot);
	const user = os.userInfo().username;
	const ipHost = '127.0.0.1';
	let sshStatBefore: Array<ReturnType<typeof statOf>> = [];
	/** 要件111 契約11 (m): a session's tab while its pane runs ssh to `host`. */
	const sshName = (t: Term, host: string) => `${t.session}${SESSION_SSH_SEPARATOR}ssh: ${host}`;
	/** 要件111 契約11 (j): a session's tab is named after the session only. */
	const plainName = (t: Term) => t.session ?? '(no session name)';

	before(async function () {
		if (!DEVICE || VARIANT !== 'local') this.skip();
		for (const [name, value] of Object.entries({ VELLIS_GATE_BIN: bin, VELLIS_GATE_AXTOOL: axtool, VELLIS_GATE_REQ107_BASE: base, VELLIS_E2E_APP_HOME: appHome, VELLIS_E2E_SSH_ALIAS: sshAlias, VELLIS_E2E_SSH_PORT: sshPort })) {
			if (!value) throw new Error(`${name} is not set (run through scripts/gate-device/run-gate-spec.sh req107 local)`);
		}
		if (!fs.existsSync(path.join(localRoot, 'README.md'))) throw new Error(`fixture ${localRoot}/README.md is missing (req107-fixtures.sh)`);
		if (!fs.existsSync(path.join(altRoot, 'README.md'))) throw new Error(`fixture ${altRoot}/README.md is missing (req107-fixtures.sh)`);
		if (!fs.existsSync(wrapperPath)) throw new Error(`the ssh wrapper ${wrapperPath} is missing (req107-fixtures.sh)`);
		sshStatBefore = realSshFiles().map(statOf);
		pid = await setup();
		report(REPORT, { gate: 'setup', variant: VARIANT, pid, root: localRoot, altRoot, rootName, sshAlias, sshPort, user, shell: os.userInfo().shell, wrapperPath, sshStatBefore, tmuxTmp, tmuxSock, tmuxBin, tmux_refusal: tmuxRefusal() });
		await waitForExplorerRow(`file://${localRoot}/README.md`, { timeout: 30_000 }).catch(() => undefined);
	});

	after(async function () {
		if (!DEVICE || VARIANT !== 'local') return;
		// End the ssh sessions still open (the sshd's stop would end them anyway).
		for (const t of [termB, termA]) {
			if (t) await typeLine('teardown', t.sid, 'exit').catch(() => undefined);
		}
		await pause(500);
		// The Terminal sessions New Session… made go with the throwaway server (never the user's: tmuxRefusal).
		try {
			if (!tmuxRefusal() && fs.existsSync(tmuxSock)) tmux(['kill-server']);
		} catch (e) {
			fact('teardown', 'tmux kill-server failed', { error: String(e) });
		}
		await restoreRenderer().catch(() => undefined);
		await restoreGateRecorder().catch(() => undefined);
	});

	it('G1: `ssh vellis-e2e` in a Terminal session’s tab names the tab `<name> · ssh: vellis-e2e` and the window `<root> — ssh: vellis-e2e` within about 2 s', async () => {
		await preflight('G1');
		requireShell('G1');
		const a = await newSessionTerminal('G1');
		termA = a;
		judge('G1', `the session has the default name: the root folder’s (${rootName})`, a.session === rootName, { session: a.session });
		const p = await waitRows(a.id, atPrompt(PROMPT_LOCAL, true), 20_000);
		must('G1', `the local shell’s prompt (${PROMPT_LOCAL}) appeared`, p.ok, { rows: p.rows });
		const before = await watch(pid, Date.now(), [tabName('A', a.id, plainName(a)), ...windowName(rootName)], 5_000);
		judge('G1', `before the ssh: the tab is “${plainName(a)}” (the session’s name only) and the window’s name and the band are “${rootName}”`, Object.values(before.first).every((v) => v !== null) && Object.keys(before.first).length === 3, {
			seen: before.last,
		});
		const which = await sshInShell('G1', a);
		if (which !== wrapperPath) {
			environment('G1', `\`ssh\` in the terminal’s shell is ${which ?? '(not answered)'}, not the gate’s wrapper ${wrapperPath}: typing it would use the real ~/.ssh`, { which });
		}
		fact('G1', '`ssh` in the terminal’s shell is the gate’s wrapper', { which });

		const checks = [tabName('A', a.id, sshName(a, sshAlias)), tabTooltip('A', a.id, `ssh: ${sshAlias}`), ...windowName(`${rootName}${SSH_SEPARATOR}${sshAlias}`)];
		const t0 = Date.now();
		await typeLine('G1', a.sid, `ssh ${sshAlias}`);
		const w = await watch(pid, t0, checks);
		// 要件111 で改めた(2026-12-19・区分=仕様の変更に合わせる。根拠= req-111.md 契約9・11〔タブはセッションのタブ=tmux の中〕): 前= 最後の行で
		// プロンプトを見る・後= tmux のステータス行(最後の行)を除いて見る(atPrompt の第 2 引数 true。手元のプロンプトと同じ)。
		const conn = await waitRows(a.id, atPrompt(PROMPT_REMOTE, true), 30_000);
		if (!conn.ok) environment('G1', `the ssh did not reach the disposable sshd (no remote prompt ${PROMPT_REMOTE})`, { rows: conn.rows, wrapper: wrapperLines() });
		fact('G1', 'the ssh went through the gate’s wrapper', { wrapper: wrapperLines() });
		judgeTimed('G1', `ssh ${sshAlias}`, checks, w, SSH_LIMIT_MS);
		await judgeStays('G1', `ssh ${sshAlias}`, pid, checks);
		await judgeStatusArgs('G1');
	});

	it('G2: `ssh -p <port> <user>@127.0.0.1` names the tab `<name> · ssh: 127.0.0.1`, its tooltip `ssh: <user>@127.0.0.1` and the window', async () => {
		await preflight('G2');
		requireShell('G2');
		must('G2', 'precondition: the ssh tab A of G1', termA !== null);
		const b = await newSessionTerminal('G2');
		termB = b;
		judge('G2', `the second session has the default name with -2 (${rootName}-2: ${rootName} is taken)`, b.session === `${rootName}-2`, { session: b.session });
		const p = await waitRows(b.id, atPrompt(PROMPT_LOCAL, true), 20_000);
		must('G2', `the local shell’s prompt (${PROMPT_LOCAL}) appeared in tab B`, p.ok, { rows: p.rows });
		const front = frontTab(await tabs());
		must('G2', 'tab B is in front of the focused group', front?.id === b.id, { front });
		const plain = [tabName('B', b.id, plainName(b)), tabName('A', termA!.id, sshName(termA!, sshAlias)), ...windowName(rootName)];
		const w0 = await watch(pid, Date.now(), plain);
		judgeTimed('G2', 'tab B (no ssh) in front', plain, w0, SSH_LIMIT_MS);
		const which = await sshInShell('G2', b);
		if (which !== wrapperPath) environment('G2', `\`ssh\` in tab B’s shell is ${which ?? '(not answered)'}, not the gate’s wrapper`, { which });

		const checks = [
			tabName('B', b.id, sshName(b, ipHost)),
			tabTooltip('B', b.id, `ssh: ${user}@${ipHost}`),
			tabName('A', termA!.id, sshName(termA!, sshAlias)),
			tabTooltip('A', termA!.id, `ssh: ${sshAlias}`),
			...windowName(`${rootName}${SSH_SEPARATOR}${ipHost}`),
		];
		const t0 = Date.now();
		await typeLine('G2', b.sid, `ssh -p ${sshPort} ${user}@${ipHost}`);
		const w = await watch(pid, t0, checks);
		// 要件111 で改めた(2026-12-19・区分=仕様の変更に合わせる。根拠= req-111.md 契約9・11〔タブはセッションのタブ=tmux の中〕): 前= 最後の行で
		// プロンプトを見る・後= tmux のステータス行(最後の行)を除いて見る(atPrompt の第 2 引数 true。手元のプロンプトと同じ)。
		const conn = await waitRows(b.id, atPrompt(PROMPT_REMOTE, true), 30_000);
		if (!conn.ok) environment('G2', `the ssh did not reach the disposable sshd (no remote prompt ${PROMPT_REMOTE})`, { rows: conn.rows, wrapper: wrapperLines() });
		judgeTimed('G2', `ssh -p ${sshPort} ${user}@${ipHost}`, checks, w, SSH_LIMIT_MS);
		await judgeStays('G2', `ssh -p <port> ${user}@${ipHost}`, pid, checks);
	});

	it('G3: `exit` ends the ssh; the tab is `<name>` and the window `<root>` again within about 2 s', async () => {
		await preflight('G3');
		requireShell('G3');
		must('G3', 'precondition: the ssh tabs A and B of G1 and G2', termA !== null && termB !== null);
		const a = termA!;
		const t1 = Date.now();
		must('G3', 'precondition: tab A comes to the front', await activateTab(a.id));
		const front = [tabName('A', a.id, sshName(a, sshAlias)), ...windowName(`${rootName}${SSH_SEPARATOR}${sshAlias}`)];
		const w0 = await watch(pid, t1, front);
		judgeTimed('G3', 'tab A (ssh) in front again', front, w0, SSH_LIMIT_MS);

		const checks = [
			tabName('A', a.id, plainName(a)),
			tabTooltipNotSsh('A', a.id),
			tabName('B', termB!.id, sshName(termB!, ipHost)),
			...windowName(rootName),
		];
		const t0 = Date.now();
		await typeLine('G3', a.sid, 'exit');
		const w = await watch(pid, t0, checks);
		const back = await waitRows(a.id, atPrompt(PROMPT_LOCAL, true), 15_000);
		if (!back.ok) environment('G3', `tab A did not come back to the local prompt (${PROMPT_LOCAL}) after \`exit\``, { rows: back.rows });
		judgeTimed('G3', 'exit', checks, w, SSH_LIMIT_MS);
		await judgeStays('G3', 'exit', pid, checks);
	});

	it('G4: switching the tab in front between a non-ssh tab and an ssh tab changes the window’s name at once', async () => {
		await preflight('G4');
		must('G4', 'precondition: tab A (no ssh now) and tab B (ssh) of G2 and G3', termA !== null && termB !== null);
		const a = termA!;
		const b = termB!;
		const names = [tabName('A', a.id, plainName(a)), tabName('B', b.id, sshName(b, ipHost))];
		for (const round of [1, 2]) {
			const toB = [...names, ...windowName(`${rootName}${SSH_SEPARATOR}${ipHost}`)];
			let t0 = Date.now();
			must('G4', `round ${round}: tab B was there to press`, await clickTab(b.id));
			let w = await watch(pid, t0, toB);
			judgeTimed('G4', `round ${round}: B (ssh) in front`, toB, w, SWITCH_LIMIT_MS);

			const toA = [...names, ...windowName(rootName)];
			t0 = Date.now();
			must('G4', `round ${round}: tab A was there to press`, await clickTab(a.id));
			w = await watch(pid, t0, toA);
			judgeTimed('G4', `round ${round}: A (no ssh) in front`, toA, w, SWITCH_LIMIT_MS);
		}
	});

	it('G6: switching the root of the window with the ssh tab in front names the window `<new root> — ssh: <host>` (契約3 の 3)', async () => {
		await preflight('G6');
		must('G6', 'precondition: tab A (no ssh) and tab B (ssh) of G2〜G4', termA !== null && termB !== null);
		const a = termA!;
		const b = termB!;
		const t1 = Date.now();
		must('G6', 'precondition: tab B comes to the front', await activateTab(b.id));
		const pre = [tabName('B', b.id, sshName(b, ipHost)), ...windowName(`${rootName}${SSH_SEPARATOR}${ipHost}`)];
		const w0 = await watch(pid, t1, pre);
		judgeTimed('G6', 'tab B (ssh) in front before the switch', pre, w0, SWITCH_LIMIT_MS);

		for (const [round, to] of [
			[1, altRoot],
			[2, localRoot],
		] as const) {
			const name = path.basename(to);
			const uri = `file://${to}`;
			// The tabs' names are the sessions' (they do not follow the root); the window's name follows the root.
			const checks = [
				tabName('A', a.id, plainName(a)),
				tabName('B', b.id, sshName(b, ipHost)),
				tabTooltip('B', b.id, `ssh: ${user}@${ipHost}`),
				...windowName(`${name}${SSH_SEPARATOR}${ipHost}`),
			];
			const mark = (await captured()).length;
			const t0 = Date.now();
			// The CLI's `vellis -r <dir>` ends in this event to the window (handle_switch_root_request); the page then
			// switches by its own path (switch_root_confirmed → handle_switch_root → root_changed), carrying the tabs over.
			await emitEvent(ROOT_SWITCH_REQUESTED_EVENT, { root_uri: uri });
			const w = await watch(pid, t0, checks);
			const sent = (await captured()).slice(mark).filter((c) => c.cmd === SWITCH_ROOT_CONFIRMED_COMMAND);
			must('G6', `round ${round}: the page asked ${SWITCH_ROOT_CONFIRMED_COMMAND} for ${name} once (the root was switched)`, sent.length === 1 && (sent[0]!.args as { uri?: unknown } | null)?.uri === uri, {
				sent: sent.map((c) => ({ args: c.args, body: c.body })),
			});
			const front = frontTab(await tabs());
			judge('G6', `round ${round}: tab B is still in front of the focused group (the tabs are carried over — 要件92 (aa))`, front?.id === b.id, { front });
			judgeTimed('G6', `round ${round}: the root → ${name} with tab B (ssh) in front`, checks, w, ROOT_SWITCH_LIMIT_MS);
			await judgeStays('G6', `round ${round}: the root → ${name}`, pid, checks);
		}
		await judgeStatusArgs('G6');
	});

	it('S: the real ~/.ssh/known_hosts and ~/.ssh/config were not written', () => {
		const now = realSshFiles().map(statOf);
		judge('S', 'their size and mtime are unchanged (or they still do not exist)', JSON.stringify(now) === JSON.stringify(sshStatBefore), { files: realSshFiles(), before: sshStatBefore, after: now });
	});

	it('local verdict: every gate judged, none failed, none stopped by the environment', () => {
		verdict('local', ['G1', 'G2', 'G3', 'G4', 'G6', 'S']);
	});
});

// =======================================================================================
describe('Requirement #107 AC-107-7・AC-107-8 — the window of an ssh root (the disposable sshd) and its terminals are named after their hosts', function () {
	this.timeout(900_000);
	let pid = 0;
	const rootName = path.basename(sshRootDir);
	const user = os.userInfo().username;
	const ipHost = '127.0.0.1';
	/** AC-107-8: the ssh root's window carries the root's host, with or without a terminal. */
	const rootTitle = `${rootName}${SSH_SEPARATOR}${sshAlias}`;
	let sshStatBefore: Array<ReturnType<typeof statOf>> = [];

	before(async function () {
		if (!DEVICE || VARIANT !== 'ssh') this.skip();
		for (const [name, value] of Object.entries({ VELLIS_GATE_BIN: bin, VELLIS_GATE_AXTOOL: axtool, VELLIS_GATE_REQ107_BASE: base, VELLIS_E2E_SSH_ALIAS: sshAlias, VELLIS_E2E_SSH_PORT: sshPort, VELLIS_E2E_SSH_ROOT: sshRootDir, VELLIS_E2E_SSH_URI: sshUri, VELLIS_E2E_SSH_HOME: sshHome })) {
			if (!value) throw new Error(`${name} is not set (run through scripts/gate-device/run-gate-spec.sh req107 ssh)`);
		}
		if (!fs.existsSync(wrapperPath)) throw new Error(`the ssh wrapper ${wrapperPath} is missing (req107-fixtures.sh)`);
		if (!fs.existsSync(path.join(localSwitchRoot, 'README.md'))) throw new Error(`fixture ${localSwitchRoot}/README.md is missing (req107-fixtures.sh ssh)`);
		fs.rmSync(redirectFile(), { force: true });
		sshStatBefore = realSshFiles().map(statOf);
		pid = await setup();
		report(REPORT, { gate: 'setup', variant: VARIANT, pid, sshUri, sshRootDir, rootName, rootTitle, localSwitchRoot, sshPort, user, shell: os.userInfo().shell, wrapperPath, sshStatBefore });
		await waitForExplorerRow(`${sshUri}/docs`, { timeout: 60_000 });
	});

	after(async function () {
		if (!DEVICE || VARIANT !== 'ssh') return;
		fs.rmSync(redirectFile(), { force: true });
		await restoreRenderer().catch(() => undefined);
		await restoreGateRecorder().catch(() => undefined);
	});

	it('G7: the window of an ssh root is `<root> — ssh: <host>` with no terminal tab — as opened, after root switches (ssh / local) and in a new window (AC-107-8)', async () => {
		await preflight('G7');
		const tabsNow = await tabs();
		const terminals: string[] = [];
		for (const t of tabsNow) if (await holdsTerminal(t.id)) terminals.push(t.id);
		must('G7', 'precondition: no terminal tab in the window (no ssh runs in it)', terminals.length === 0, { tabs: tabsNow, terminals });
		const clean = noUserOrPort(sshPort);

		// a. As opened: the root's host with no terminal; one more poll does not take it away.
		const opened = [...windowName(rootTitle), clean];
		const w0 = await watch(pid, Date.now(), opened, 5_000);
		judgeTimed('G7', 'the ssh root as opened, no terminal tab', opened, w0, 5_000);
		await judgeStays('G7', 'the ssh root as opened, no terminal tab', pid, opened);

		// b. The root switched the CLI's way (as G6): the host follows the root; a local root gets nothing.
		const rounds: Array<{ what: string; uri: string; want: string; limit: number; byAddress?: boolean }> = [
			{ what: 'a folder of the same ssh root (<root>/docs)', uri: `${sshUri}/docs`, want: `docs${SSH_SEPARATOR}${sshAlias}`, limit: SSH_ROOT_SWITCH_LIMIT_MS },
			{
				what: 'the same folder by address, with a user and a port in the URI',
				uri: `ssh://${user}@${ipHost}:${sshPort}${sshRootDir}`,
				want: `${rootName}${SSH_SEPARATOR}${ipHost}`,
				limit: SSH_ROOT_SWITCH_LIMIT_MS,
				byAddress: true,
			},
			{ what: 'a local folder (nothing added)', uri: `file://${localSwitchRoot}`, want: path.basename(localSwitchRoot), limit: ROOT_SWITCH_LIMIT_MS },
			{ what: 'the ssh root again', uri: sshUri, want: rootTitle, limit: SSH_ROOT_SWITCH_LIMIT_MS },
		];
		for (const r of rounds) {
			const checks = [...windowName(r.want), clean];
			const mark = (await captured()).length;
			const t0 = Date.now();
			await emitEvent(ROOT_SWITCH_REQUESTED_EVENT, { root_uri: r.uri });
			const w = await watch(pid, t0, checks, r.limit + WATCH_MS);
			const answered = await waitFor(
				async () => (await captured()).slice(mark).filter((c) => c.cmd === SWITCH_ROOT_CONFIRMED_COMMAND),
				(list) => list.length > 0,
				30_000,
			);
			const sent = answered.value;
			const extra = { sent: sent.map((c) => ({ args: c.args, ok: c.ok, body: c.body })) };
			if (r.byAddress && sent.length === 1 && !sent[0]!.ok) {
				environment('G7', `the app could not open ${r.uri} (the disposable sshd by its address, user and port) — not what AC-107-8 judges`, extra);
			}
			must('G7', `the root → ${r.what}: the page asked ${SWITCH_ROOT_CONFIRMED_COMMAND} for it once and it was switched`, sent.length === 1 && (sent[0]!.args as { uri?: unknown } | null)?.uri === r.uri && sent[0]!.ok, extra);
			judgeTimed('G7', `the root → ${r.what}`, checks, w, r.limit);
			await judgeStays('G7', `the root → ${r.what}`, pid, checks);
		}

		// c. A new window of the ssh root (Duplicate Window, as ssh-root-gates #34): it is named the same way.
		const before = await listWindows();
		const t1 = Date.now();
		await emitMenu(DUPLICATE_WINDOW_EVENT);
		const reg = await waitFor(listWindows, (list) => list.length === before.length + 1, 30_000);
		must('G7', 'Duplicate Window registered a second window', reg.ok, { before, after: reg.value });
		const fresh = reg.value.find((w) => !before.some((b) => b.label === w.label))!;
		const sourceRoot = before.find((w) => w.label === 'main')?.root ?? before[0]?.root ?? null;
		judge('G7', 'the new window’s root is the ssh root (the same as the window it was duplicated from)', !!fresh.root && fresh.root === sourceRoot && fresh.root.startsWith('ssh://'), { fresh, sourceRoot });
		const axTitles = () => Promise.resolve(standardWindows(pid).map((w) => String(w.title ?? '')));
		const both = await waitFor(axTitles, (ts) => ts.length === 2 && ts.every((t) => t === rootTitle), NEW_WINDOW_LIMIT_MS, 200);
		if (!both.ok && screenLocked()) environment('G7', 'the screen got locked while the new window opened (CGSSessionScreenIsLocked)', { titles: both.value });
		if (!both.ok && both.value.length !== 2) {
			environment('G7', `AX shows ${both.value.length} standard windows of the app after Duplicate Window, not 2 (Accessibility permission, or the screen)`, { titles: both.value });
		}
		judge('G7', `a new window: both windows’ AX titles are “${rootTitle}” within ${NEW_WINDOW_LIMIT_MS} ms`, both.ok, { titles: both.value, ms: Date.now() - t1 });
		const rt = await rustTitle(fresh.label);
		judge('G7', `a new window: its title as Rust set it (plugin:window|title) is “${rootTitle}”`, rt === rootTitle, { label: fresh.label, title: rt });
		await pause(STAY_MS);
		const again = await axTitles();
		judge('G7', `a new window: both AX titles are still “${rootTitle}” ${STAY_MS} ms later (one more poll)`, again.length === 2 && again.every((t) => t === rootTitle), { titles: again });
		const closed = await invokeFromPage('plugin:window|destroy', { label: fresh.label });
		const one = await waitFor(async () => standardWindows(pid).length, (n) => n === 1, 15_000);
		fact('G7', 'the new window was closed again', { label: fresh.label, destroy: closed, standardWindows: one.value });
		if (!one.ok) environment('G7', 'the duplicated window did not close: the next gates read the app’s only window', { standardWindows: one.value });
		await judgeStatusArgs('G7');
	});

	// 要件111 ステージ2 で改めた(2026-12-20・区分 A=仕様の変更に合わせる。根拠= req-111.md 契約19・AC-111-15「ssh の root の窓の
	// Open in Terminal も接続先の tmux」・影響「要件76: ssh の root の `ssh -t` のターミナル(契約6)は、接続先の tmux のセッションに
	// 替わる」)。ssh の root の窓で、この Mac のログインシェルが `ssh -t` するターミナルのタブを作る道が無くなった。
	//   前: G5 = 窓の名前(ターミナルの前)+ Open in Terminal の `ssh -t vellis-e2e` のターミナル(名前・ツールチップ `ssh: vellis-e2e`)+
	//       ゲートのラッパーで 127.0.0.1 に向けた 2 つめのターミナル(`root — ssh: 127.0.0.1`)+ 2 つを表に出したときの窓の名前
	//   後: G5 = 窓の名前(ターミナルの前。AC-107-8)だけ。Open in Terminal が接続先のセッションのタブ(名前 `docs`・ツールチップ
	//       `tmux: docs on vellis-e2e`)を作り、窓の名前が `<root> — ssh: vellis-e2e` のままであることは
	//       tests/e2e/specs/req111-stage2-gate.e2e.ts の G2(接続先の tmux は使い捨てのサーバー=この spec の sshd は TMUX_TMPDIR を
	//       渡さないので、ここで接続先の tmux を作ると利用者の既定の tmux に届く)。127.0.0.1 に向けたターミナルは、ssh の root の窓では
	//       作れなくなった(消したのは、振る舞いが仕様から無くなった部分だけ)
	it('G5: the ssh root’s window is `<root> — ssh: vellis-e2e` before any terminal (AC-107-8)', async () => {
		await preflight('G5');
		// AC-107-8 (R2 E4): the root's host is there before any terminal opens.
		const pre = await watch(pid, Date.now(), windowName(rootTitle), 5_000);
		judge('G5', `before the terminal: the window’s name and the band are already “${rootTitle}” (AC-107-8)`, pre.first[windowName(rootTitle)[0]!.key] != null && pre.first[windowName(rootTitle)[1]!.key] != null, { seen: pre.last });
		await judgeStatusArgs('G5');
	});

	it('S: the real ~/.ssh/known_hosts and ~/.ssh/config were not written', () => {
		const now = realSshFiles().map(statOf);
		judge('S', 'their size and mtime are unchanged (or they still do not exist)', JSON.stringify(now) === JSON.stringify(sshStatBefore), { files: realSshFiles(), before: sshStatBefore, after: now });
	});

	it('ssh verdict: every gate judged, none failed, none stopped by the environment', () => {
		verdict('ssh', ['G7', 'G5', 'S']);
	});
});
