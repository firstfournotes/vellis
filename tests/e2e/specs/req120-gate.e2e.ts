import { browser } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
	assertIpcInterceptionWorks,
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
 * Requirement #120 (files dropped on a terminal that runs on a remote host are sent there and the remote paths go in)
 * — AC-120-9, the device gate (docs/requirements/req-120.md 契約1〜6).
 *
 * A webdriver build on a real, unlocked screen, its first window on the disposable sshd's root
 * (`ssh://vellis-e2e<dir>/root`; scripts/e2e-sshd.sh started with VELLIS_E2E_SSHD_SFTP_HOME=1, so the remote home Vellis's
 * sftp sees is that sshd's fake home <dir>/home and the drops folder is written there, never under the real home).
 *
 * The drop is REAL: a file drop is only taken when the browser made it (`TerminalView.svelte` `onDrop` returns on
 * `!event.isTrusted`), and webdriver's actions are synthetic page events (tauri-plugin-webdriver dispatches
 * `new MouseEvent(...)`, no drag at all), so neither can stand in for it. The drag starts in probewin's own small window
 * (scripts/gate-device/probewin.swift `dragsource … types=files:<p1>\n<p2>`: an NSDraggingSession with one public.file-url
 * item per file, as Finder gives them, driven by HID mouse events) and ends on the terminal of the test app (probewin
 * refuses unless the topmost window at the drop point is a layer-0 window of the pid of VELLIS_GATE_BIN and every point
 * of the line lies over its own window or that one). Tauri's drag-drop handler is off for the document windows, so
 * WKWebView hands the page a trusted `drop` whose DataTransfer carries the two files.
 *
 * G1 (one `it`):
 *  - Open in Terminal on the ssh root's `docs` (the tree row's menu): the tab of a tmux session made on that machine
 *    (`tmux_new_session`, then `tmux_open` on the host; the sshd's throwaway tmux server, req120-fixtures.sh). 要件111 で
 *    改めた(2026-12-23・仕様の変更に合わせる): ステージ1(契約9)前= File ▸ New Terminal Tab・後= Open in Terminal。ステージ2
 *    (契約19)前= Open in Terminal が `exec ssh -t vellis-e2e …` のターミナル(`terminal_spawn`)・後= 接続先の tmux のセッションの
 *    タブ。落としたあとの判定は同じ; the remote shell came up (prompt `r120$`, `$SSH_CONNECTION`
 *    set), or the gate stops as `environment`. The text `printf '%s\n' ` is typed into its line (no Return), through the
 *    command the keyboard goes through (`terminal_write`)
 *  - two files from <base>/src — `screen shot 1.png` (64 KiB of random bytes) and `日本語 の メモ.txt` (UTF-8 text) —
 *    dragged by probewin onto the middle of the terminal. The page's own record of the drop (a capture listener: trusted,
 *    the two names, inside that terminal's `.terminal-host`) tells whether the drop arrived; when it did not, the row is
 *    `environment`, never a verdict
 *  - the progress: a MutationObserver installed before the drop keeps every text the terminal's
 *    `.terminal-drop-status` (role=status) showed, however briefly (an sftp to 127.0.0.1 is fast; the observer sees the
 *    node when Svelte puts it in, before the send's answer can come back) → it showed exactly
 *    `Uploading 2 files to vellis-e2e…` (契約6), in that terminal's panel, after the drop; and within 3 s of the answer
 *    the line is gone, with no other text shown meanwhile (no notice: nothing failed)
 *  - the place (契約3): exactly one new folder under <sshd home>/.cache/vellis/drops, named `YYYYMMDD-HHMMSS-xxxx`
 *    (`xxxx` of [0-9a-z]); it holds exactly the two names, each byte for byte the dropped file. `terminal_send_drop`
 *    answered those two remote absolute paths in `written`, nothing in `failed` / `folders` / `unreadable`
 *  - the paste (契約5): what went to the terminal after the drop (`terminal_write` of that session, bracketed-paste
 *    markers taken off) is the two remote absolute paths escaped as a local drop is (`droppedPathsText`: `\` before every
 *    character but [A-Za-z0-9_-.,/:@%+] and non-ASCII — so `\ ` for each space, the Japanese as it is), separated by one
 *    space, one space after the last, no line break; then ` > <probe>/args.txt` + Return is typed and the REMOTE shell
 *    wrote exactly the two paths, one per line: the escaping reads back as those paths over there
 *  - nothing reached the real home: its ~/.cache/vellis/drops listing is what it was before
 *  - facts: the drop folder's mode (契約3: 700), the time from the drop to the answer, probewin's answer
 * S: the real ~/.ssh/known_hosts and ~/.ssh/config were not written (size and mtime unchanged).
 *
 * One JSON line per judgement in `$VELLIS_GATE_SHOTS/req120-report.jsonl` (`pass`; a line without `pass` is a fact;
 * `gate: "environment"` = the environment stopped that gate, not the product). The last `it` fails when any judgement
 * failed, any gate was stopped by the environment or any gate was never judged, so the wdio exit status is the verdict —
 * an environment stop is never green.
 *
 * The environment (stops, never verdicts): a locked screen (CGSSessionScreenIsLocked — checked before the drag; real
 * input is then not sent), the test window hidden to its page (`document.visibilityState`; the gate waits
 * VELLIS_GATE_COVER_WAIT seconds, default 60, and never raises the test window over the user's), the user at the
 * keyboard (HIDIdleTime under 2 s for VELLIS_GATE_IDLE_WAIT seconds, default 60: the drag is not sent), probewin refusing
 * (it could not take the front, another window covers the drop point or the line), the drop not reaching the page, an
 * account login shell that is not zsh / bash (the throwaway .zprofile that puts the disposable ssh first would not be
 * read), an ssh that never reached the sshd.
 *
 * Nothing of the user's is reached: the app runs in the sshd's fake home; every ssh goes through `<sshd dir>/bin/ssh` =
 * `/usr/bin/ssh -F <disposable ssh_config>` (known_hosts in the sshd's home, `GlobalKnownHostsFile /dev/null`,
 * BatchMode); the sshd listens on 127.0.0.1 only. probewin takes the front with its own small window for the drag (as
 * req74's B.6 drops) and drops only on the pid of VELLIS_GATE_BIN; the test window itself is never brought to the front.
 *
 * Build and run (from the repository root):
 *   pnpm tauri build --debug --no-bundle -f webdriver,dev-features
 *   cp src-tauri/target/debug/vellis <out>/vellis-gate120
 *   xcrun swiftc -O scripts/gate-device/axtool.swift   -o <out>/axtool
 *   xcrun swiftc -O scripts/gate-device/probewin.swift -o <out>/probewin      # Accessibility for this terminal
 *   export VELLIS_GATE_BIN=<out>/vellis-gate120 VELLIS_GATE_AXTOOL=<out>/axtool VELLIS_GATE_OUT=<out> VELLIS_GATE_PROBEWIN=<out>/probewin
 *   scripts/gate-device/run-gate-spec.sh req120          # starts and stops its own disposable sshd (free port)
 *   rm -f ~/Library/Preferences/vellis-gate120.plist     # afterwards (lib.sh)
 * Runs only under that script (VELLIS_GATE_DEVICE=1). Not run on a device when written (2026-12-20): the red / green
 * verdict belongs to the test runner.
 *
 * `ipc` (run-gate-spec.sh req120 ipc; VELLIS_GATE_VARIANT=ipc) — the supplementary gate that needs no real input, so it
 * runs from a session without Accessibility (a `claude --bg` session: macOS drops its HID events, so G1 stops as
 * `environment` there — 2026-12-20). It checks the IPC, the Rust side, the real sshd and the built app; it does NOT check
 * the real drop (`onDrop` and its isTrusted, the progress line, the paste): those belong to the vitest wiring tests
 * (src/components/TerminalView.remote-drop.wiring.test.ts) and to G1 on a terminal with Accessibility. From the page of
 * the ssh root's window (webdriver executeScript), the real commands are invoked as the page does:
 *  - I1 (契約2〜5) `terminal_send_drop` with the raw body of `encodeDropRequest` (u32 big-endian header length, the
 *       header `{"host","files":[{name,size}]}`, the contents) for host `vellis-e2e` and the two files → `written` is the
 *       two absolute paths in exactly one new folder `<sshd home>/.cache/vellis/drops/YYYYMMDD-HHMMSS-xxxx/`, which holds
 *       exactly those names, byte for byte; nothing failed
 *  - I2 (契約4・11) the same body for hosts this window does not show (`other.invalid`, `vellis-e2e:2222`) and for a host
 *       that reads as an ssh option (`-oProxyCommand=…`) → each refused; the drops folder and the real home unchanged
 *  - I3 (契約3) names that point outside (`../escape.txt`, `sub/dir.txt`, a control character) → written, each directly
 *       in one new drop folder (never above it), byte for byte; nothing named escape.txt above the drops folder
 *  - I4 (契約9) `terminal_send_local_drop` from this (ssh root's) window: a host it does not show, and its own host with a
 *       local path → both refused; nothing new under the drops folder
 *  - S as above (and the real home's ~/.cache/vellis/drops unchanged)
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
/** `main` = G1 (the real drag; probewin, Accessibility); `ipc` = I1〜I4 (the commands over the real sshd; no real input); `hook` = H1 (the gate build's drop hook over the real sshd; no real input). */
const VARIANT = process.env.VELLIS_GATE_VARIANT || 'main';
const axtool = process.env.VELLIS_GATE_AXTOOL ?? '';
const probewin = process.env.VELLIS_GATE_PROBEWIN ?? '';
const bin = process.env.VELLIS_GATE_BIN ?? '';
const base = process.env.VELLIS_GATE_REQ120_BASE ?? '';
const sshAlias = process.env.VELLIS_E2E_SSH_ALIAS ?? '';
const sshRootDir = process.env.VELLIS_E2E_SSH_ROOT ?? '';
const sshUri = process.env.VELLIS_E2E_SSH_URI ?? '';
const sshHome = process.env.VELLIS_E2E_SSH_HOME ?? '';
const REPORT = 'req120-report.jsonl';
const COVER_WAIT_MS = Math.max(0, Number(process.env.VELLIS_GATE_COVER_WAIT ?? '60')) * 1000;
const IDLE_WAIT_MS = Math.max(0, Number(process.env.VELLIS_GATE_IDLE_WAIT ?? '60')) * 1000;
/** The user counts as away from the keyboard and mouse after this long without HID input. */
const IDLE_MIN_S = 2;

const srcDir = base ? path.join(base, 'src') : '';
const probeDir = base ? path.join(base, 'probe') : '';
/** 契約3: the drops folder under the remote home (src-tauri/src/fs/ssh_drop.rs DROPS_DIR). */
const remoteDrops = sshHome ? path.join(sshHome, '.cache', 'vellis', 'drops') : '';
/** The same place under the real (passwd) home: nothing may appear there. */
const realDrops = path.join(os.userInfo().homedir, '.cache', 'vellis', 'drops');
/** One word for the shell: single quotes, a `'` as `'\''`. */
const sq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
const pause = (ms: number) => browser.pause(ms);
const nfc = (s: string) => s.normalize('NFC');

/** The product's words (src/lib/terminal-remote-drop.ts uploadingMessage; the ellipsis is U+2026). */
const uploadingText = (count: number, label: string) => `Uploading ${count} ${count === 1 ? 'file' : 'files'} to ${label}…`;
const STATUS_SELECTOR = '.terminal-drop-status';
const EMPTY_TAB_TITLE = 'New Tab';
/** src/lib/context-menu.ts: the folder row's item (要件76 契約5). */
const OPEN_IN_TERMINAL = 'Open in Terminal';
const SEND_DROP_COMMAND = 'terminal_send_drop';
const WRITE_COMMAND = 'terminal_write';
const NEW_SESSION_COMMAND = 'tmux_new_session';
const TMUX_OPEN_COMMAND = 'tmux_open';
const CAPTURE = [NEW_SESSION_COMMAND, TMUX_OPEN_COMMAND, SEND_DROP_COMMAND, WRITE_COMMAND];
/** The prompt of the sshd home's shell (req120-fixtures.sh). */
const PROMPT_REMOTE = 'r120$';
/** 契約3: `YYYYMMDD-HHMMSS-xxxx`, `xxxx` of [0-9a-z] (ssh_drop.rs drop_folder_name). */
const DROP_FOLDER = /^\d{8}-\d{6}-[0-9a-z]{4}$/;

/** The two files dropped: a name with spaces, a Japanese name with spaces (AC-120-4 / AC-120-9). */
const FILES = [
	{ name: 'screen shot 1.png', bytes: crypto.randomBytes(64 * 1024) },
	{ name: '日本語 の メモ.txt', bytes: Buffer.from('要件120 のゲート: リモートへ送るファイル。\nline 2 of the note\n', 'utf8') },
];

/**
 * A path escaped as a local drop is (src/lib/terminal.ts shellEscapePath, written out here on purpose: the gate does
 * not import the product's code). The paths of this gate have no control characters.
 */
const escapePath = (p: string) => p.replace(/[^A-Za-z0-9_\-.,/:@%+\u0080-\uffff]/g, (c) => `\\${c}`);
const droppedText = (paths: readonly string[]) => (paths.length ? `${paths.map(escapePath).join(' ')} ` : '');

// --- judgement ---------------------------------------------------------------------------------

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

// --- the machine (read only, pid-pinned) ------------------------------------------------------------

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

/** The app's largest on-screen window (global, top-left origin), or null. */
function appWindow(pid: number): { x: number; y: number; w: number; h: number; number: number } | null {
	const wins = ax(['cgwins', String(pid)]).filter((w) => w.onscreen === true);
	const w = wins.sort((a, b) => (b.w as number) * (b.h as number) - (a.w as number) * (a.h as number))[0];
	return w ? { x: w.x as number, y: w.y as number, w: w.w as number, h: w.h as number, number: w.number as number } : null;
}

function screenLocked(): boolean {
	try {
		const out = execFileSync('ioreg', ['-n', 'Root', '-d1', '-a'], { encoding: 'utf8', timeout: 10_000 });
		return /<key>CGSSessionScreenIsLocked<\/key>\s*<true\/>/.test(out);
	} catch {
		return false;
	}
}

/** Seconds since the last HID input (IOHIDSystem HIDIdleTime, nanoseconds), or null when it cannot be read. */
function idleSeconds(): number | null {
	try {
		const out = execFileSync('ioreg', ['-c', 'IOHIDSystem', '-d', '4'], { encoding: 'utf8', timeout: 10_000 });
		const m = /"HIDIdleTime"\s*=\s*(\d+)/.exec(out);
		return m ? Number(m[1]) / 1e9 : null;
	} catch {
		return null;
	}
}

/** probewin's answer (one JSON object on stdout, also on a refusal: exit 1, or a timeout: exit 3). */
function runProbewin(args: string[]): { code: number; answer: Record<string, unknown> | null; stderr: string } {
	const parse = (out: string): Record<string, unknown> | null => {
		const line = out.split('\n').filter(Boolean).pop();
		if (!line) return null;
		try {
			return JSON.parse(line) as Record<string, unknown>;
		} catch {
			return null;
		}
	};
	try {
		const out = execFileSync(probewin, args, { encoding: 'utf8', timeout: 120_000, env: { ...process.env, REALINPUT_EXPECT_EXE: bin } });
		return { code: 0, answer: parse(out), stderr: '' };
	} catch (e) {
		const err = e as { status?: number; stdout?: string; stderr?: string; message?: string };
		return { code: err.status ?? -1, answer: parse(err.stdout ?? ''), stderr: (err.stderr ?? err.message ?? '').trim() };
	}
}

// --- the page: tabs, terminals -------------------------------------------------------------------

interface TabInfo {
	id: string;
	title: string;
	selected: boolean;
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

async function visibility(): Promise<string> {
	return browser.execute(() => document.visibilityState);
}

/** The terminal's rows as text (the DOM renderer); null when there are no DOM rows (WebGL, or not drawn). */
async function rows(tabId: string): Promise<string[] | null> {
	return browser.execute((tid) => {
		const el = document.querySelector(`.tab-panel[data-tab-id="${tid}"] .xterm-rows`);
		if (!el) return null;
		return Array.from(el.children).map((r) => (r.textContent ?? '').replace(/\u00a0/g, ' ').replace(/\s+$/, ''));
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
const atPrompt = (prompt: string) => (rs: string[]) => lastRow(rs).startsWith(prompt);

/** Write `text` into terminal session `sid` as the keyboard does (`terminal_write`); no Return is added. */
async function typeText(gate: string, sid: number, text: string): Promise<void> {
	const r = await invokeFromPage(WRITE_COMMAND, { id: sid, data: Array.from(Buffer.from(text, 'utf8')) });
	if (!r.ok) throw new Error(`${gate}: terminal_write failed: ${r.error}`);
}
const typeLine = (gate: string, sid: number, line: string) => typeText(gate, sid, `${line}\r`);

/** The terminal's id from the answer of the `tmux_open` in `list` that attached `session` on the ssh root's host. */
function attachedTo(list: CapturedIpc[], session: string): { id: number | null; entry: CapturedIpc | null } {
	const entry =
		list.find((c) => {
			const a = c.args as { session?: unknown; host?: unknown } | null;
			return c.cmd === TMUX_OPEN_COMMAND && a?.session === session && a?.host === sshAlias;
		}) ?? null;
	const body = entry?.body as { id?: unknown } | null | undefined;
	return { id: entry?.ok && typeof body?.id === 'number' ? body.id : null, entry };
}

/** Refuse the page a WebGL context so the terminals use xterm.js's DOM renderer and their rows are text (as req76 / req107). */
async function forceDomRenderer(): Promise<void> {
	await browser.execute(() => {
		const w = window as unknown as { __gate120getContext?: unknown };
		if (w.__gate120getContext) return;
		const proto = HTMLCanvasElement.prototype as unknown as { getContext: (this: HTMLCanvasElement, type: string, ...rest: unknown[]) => unknown };
		const original = proto.getContext;
		w.__gate120getContext = original;
		proto.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
			if (type === 'webgl2' || type === 'webgl' || type === 'experimental-webgl') return null;
			return original.call(this, type, ...rest);
		};
	});
}
async function restoreRenderer(): Promise<void> {
	await browser.execute(() => {
		const w = window as unknown as { __gate120getContext?: unknown };
		if (!w.__gate120getContext) return;
		(HTMLCanvasElement.prototype as unknown as { getContext: unknown }).getContext = w.__gate120getContext;
		delete w.__gate120getContext;
	});
}

async function holdsTerminal(tabId: string): Promise<boolean> {
	return browser.execute((tid) => document.querySelector(`.tab-panel[data-tab-id="${tid}"] .xterm`) !== null, tabId);
}

/** The tab a terminal opened in: a new tab, or the empty `New Tab` in front replaced in place (as req76 / req107). */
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
}
/** Open in Terminal on the folder `uri` of the ssh root: the tree row's context menu and its item (as req107). */
async function pressOpenInTerminal(gate: string, uri: string): Promise<void> {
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
}
/**
 * A terminal tab of the ssh root (Open in Terminal on `docs`): the tab of the tmux session made on that machine (要件111
 * 契約19); the tab, drawn by the DOM renderer, and the id of its terminal (`tmux_open`'s answer).
 */
async function newTerminal(gate: string): Promise<Term> {
	const before = await tabs();
	const mark = (await readCapturedIpc()).length;
	await pressOpenInTerminal(gate, `${sshUri}/docs`);
	const made = await waitFor(
		async () => (await readCapturedIpc()).slice(mark).find((c) => c.cmd === NEW_SESSION_COMMAND && c.done === true) ?? null,
		(c) => c !== null,
		60_000,
	);
	const session = (made.value?.body as { name?: unknown } | null | undefined)?.name;
	must(gate, 'tmux_new_session made a session on the machine', made.value?.ok === true && typeof session === 'string', { entry: made.value });
	const tab = await openedTerminalTab(before, 15_000);
	must(gate, 'a terminal tab opened (a new tab, or the empty tab in front replaced in place)', tab !== null, { before });
	const xt = await waitFor(() => holdsTerminal(tab!.id), (v) => v, 15_000);
	must(gate, 'the tab holds a terminal (xterm.js)', xt.ok, { tab });
	const s = await waitFor(async () => attachedTo((await readCapturedIpc()).slice(mark), session as string), (v) => v.id !== null, 20_000);
	must(gate, `tmux_open attached that session on ${sshAlias} and answered the terminal’s id`, s.value.id !== null, { entry: s.value.entry });
	const r = await waitFor(() => renderer(tab!.id), (v) => v.domRows, 15_000);
	if (!r.ok) environment(gate, 'the terminal is not drawn by the DOM renderer, so its text cannot be read', { renderer: r.value });
	return { id: tab!.id, sid: s.value.id! };
}

/** The middle of the terminal's `.terminal-host` (where the drop listener is), in the page's CSS pixels. */
async function terminalHostRect(tabId: string): Promise<{ x: number; y: number; width: number; height: number } | null> {
	return browser.execute((tid) => {
		const el = document.querySelector(`.tab-panel[data-tab-id="${tid}"] .terminal-host`);
		if (!el) return null;
		const r = el.getBoundingClientRect();
		return { x: r.x, y: r.y, width: r.width, height: r.height };
	}, tabId);
}

// --- the page's own record of the drop and of the status line --------------------------------------

interface DropRecord {
	t: number;
	trusted: boolean;
	types: string[];
	names: string[];
	inHost: boolean;
	panel: string | null;
	clientX: number;
	clientY: number;
}
interface StatusRecord {
	t: number;
	kind: 'shown' | 'text' | 'removed';
	text: string;
	panel: string | null;
	rect: { x: number; y: number; width: number; height: number } | null;
	role: string | null;
}
interface Probe {
	drops: DropRecord[];
	dragovers: number;
	statuses: StatusRecord[];
}

/**
 * Keep, from now on, every drop the page sees (a capture listener on the window: it only reads) and every text of a
 * `.terminal-drop-status` (a MutationObserver: the node is seen when it is put in, however soon it goes again).
 */
async function installProbe(tabId: string): Promise<void> {
	await browser.execute(
		(tid, sel) => {
			const w = window as unknown as { __gate120?: Probe & { stop: () => void } };
			w.__gate120?.stop();
			const probe: Probe = { drops: [], dragovers: 0, statuses: [] };
			const panelOf = (el: Element | null) => (el?.closest('.tab-panel[data-tab-id]') as HTMLElement | null)?.dataset.tabId ?? null;
			const onDrop = (e: Event) => {
				const ev = e as DragEvent;
				const target = ev.target instanceof Element ? ev.target : null;
				const host = document.querySelector(`.tab-panel[data-tab-id="${tid}"] .terminal-host`);
				probe.drops.push({
					t: performance.now(),
					trusted: ev.isTrusted,
					types: ev.dataTransfer ? Array.from(ev.dataTransfer.types) : [],
					names: ev.dataTransfer ? Array.from(ev.dataTransfer.files, (f) => f.name) : [],
					inHost: !!(host && target && host.contains(target)),
					panel: panelOf(target),
					clientX: ev.clientX,
					clientY: ev.clientY,
				});
			};
			const onDragOver = () => {
				probe.dragovers += 1;
			};
			const shown = (el: Element, kind: StatusRecord['kind']) => {
				const r = el.isConnected ? el.getBoundingClientRect() : null;
				probe.statuses.push({
					t: performance.now(),
					kind,
					text: (el.textContent ?? '').trim(),
					panel: panelOf(el),
					rect: r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null,
					role: el.getAttribute('role'),
				});
			};
			const statusesIn = (n: Node): Element[] => {
				if (!(n instanceof Element)) return [];
				return [...(n.matches(sel) ? [n] : []), ...Array.from(n.querySelectorAll(sel))];
			};
			const observer = new MutationObserver((records) => {
				for (const m of records) {
					if (m.type === 'characterData') {
						const el = m.target.parentElement?.closest(sel);
						if (el) shown(el, 'text');
						continue;
					}
					const parentStatus = m.target instanceof Element ? m.target.closest(sel) : null;
					if (parentStatus) shown(parentStatus, 'text');
					for (const n of Array.from(m.addedNodes)) for (const el of statusesIn(n)) shown(el, 'shown');
					for (const n of Array.from(m.removedNodes)) for (const el of statusesIn(n)) shown(el, 'removed');
				}
			});
			observer.observe(document.body, { subtree: true, childList: true, characterData: true });
			window.addEventListener('drop', onDrop, true);
			window.addEventListener('dragover', onDragOver, true);
			w.__gate120 = Object.assign(probe, {
				stop: () => {
					observer.disconnect();
					window.removeEventListener('drop', onDrop, true);
					window.removeEventListener('dragover', onDragOver, true);
				},
			});
		},
		tabId,
		STATUS_SELECTOR,
	);
}
async function readProbe(): Promise<Probe> {
	return browser.execute(() => {
		const p = (window as unknown as { __gate120?: Probe }).__gate120;
		return p ? (JSON.parse(JSON.stringify({ drops: p.drops, dragovers: p.dragovers, statuses: p.statuses })) as Probe) : { drops: [], dragovers: 0, statuses: [] };
	});
}
async function stopProbe(): Promise<void> {
	await browser.execute(() => {
		const w = window as unknown as { __gate120?: { stop: () => void } };
		w.__gate120?.stop();
		delete w.__gate120;
	});
}
/** The `.terminal-drop-status` lines in that terminal's panel now. */
async function statusNow(tabId: string): Promise<string[]> {
	return browser.execute(
		(tid, sel) => Array.from(document.querySelectorAll(`.tab-panel[data-tab-id="${tid}"] ${sel}`)).map((el) => (el.textContent ?? '').trim()),
		tabId,
		STATUS_SELECTOR,
	);
}

// --- what went to the terminal ------------------------------------------------------------------

/** The text of a captured `terminal_write` of session `sid` (its `data` bytes as UTF-8), or null for another session. */
function writtenText(c: CapturedIpc, sid: number): string | null {
	const a = c.args as { id?: unknown; data?: unknown } | null;
	if (!a || a.id !== sid) return null;
	if (typeof a.data === 'string') return a.data;
	if (Array.isArray(a.data)) return Buffer.from(a.data as number[]).toString('utf8');
	return null;
}
/** Bracketed-paste markers (ESC [200~ / ESC [201~) and focus reports (ESC [I / ESC [O) are not part of the paste. */
const pasteBody = (s: string) => s.replace(/\x1b\[20[01]~/g, '').replace(/\x1b\[[IO]/g, '');

// --- files ----------------------------------------------------------------------------------------

const listDir = (dir: string): string[] | null => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : null);
/** The real ~/.ssh files (the passwd home: OpenSSH reads it, not $HOME). */
const realSshFiles = () => ['known_hosts', 'config'].map((n) => path.join(os.userInfo().homedir, '.ssh', n));
const statOf = (f: string) => (fs.existsSync(f) ? { size: fs.statSync(f).size, mtimeMs: fs.statSync(f).mtimeMs } : null);
const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n');

function requireShell(gate: string): void {
	const shell = os.userInfo().shell ?? '';
	if (!/\/(zsh|bash)$/.test(shell)) {
		environment(gate, `the account’s login shell (${shell}) is not zsh or bash: the throwaway .zprofile / .bash_profile that puts the disposable ssh first would not be read`);
	}
}

function verdict(expected: string[]): void {
	const missing = expected.filter((g) => !judged.has(g));
	report(REPORT, { gate: 'verdict', pass: fails.length === 0 && environments.length === 0 && missing.length === 0, fails, environments, missing });
	if (fails.length || environments.length || missing.length) {
		throw new Error(`req120: ${fails.length} failed, ${environments.length} environment, ${missing.length} not judged — ${JSON.stringify({ fails, environments, missing })}`);
	}
}

// =======================================================================================
describe('Requirement #120 AC-120-9 — files dropped on the terminal of an ssh root are sent to that host and the remote paths go in', function () {
	this.timeout(900_000);
	let pid = 0;
	let term: Term | null = null;
	let sshStatBefore: Array<ReturnType<typeof statOf>> = [];
	let realDropsBefore: string[] | null = null;
	const sources = FILES.map((f) => ({ ...f, path: srcDir ? path.join(srcDir, f.name) : '' }));

	before(async function () {
		if (!DEVICE || VARIANT !== 'main') this.skip();
		for (const [name, value] of Object.entries({
			VELLIS_GATE_BIN: bin,
			VELLIS_GATE_AXTOOL: axtool,
			VELLIS_GATE_PROBEWIN: probewin,
			VELLIS_GATE_REQ120_BASE: base,
			VELLIS_E2E_SSH_ALIAS: sshAlias,
			VELLIS_E2E_SSH_ROOT: sshRootDir,
			VELLIS_E2E_SSH_URI: sshUri,
			VELLIS_E2E_SSH_HOME: sshHome,
		})) {
			if (!value) throw new Error(`${name} is not set (run through scripts/gate-device/run-gate-spec.sh req120)`);
		}
		if (!fs.existsSync(srcDir) || !fs.existsSync(probeDir)) throw new Error(`${srcDir} / ${probeDir} are missing (req120-fixtures.sh)`);
		if (path.resolve(sshHome) === path.resolve(os.userInfo().homedir)) throw new Error('the sshd home is the real home; refusing');
		for (const f of sources) fs.writeFileSync(f.path, f.bytes);
		sshStatBefore = realSshFiles().map(statOf);
		realDropsBefore = listDir(realDrops);
		if (screenLocked()) environment('setup', 'the screen is locked (CGSSessionScreenIsLocked): no real drag can be sent');
		await waitForAppMounted();
		await installGateRecorder();
		await assertIpcInterceptionWorks();
		await setIpcCapture(CAPTURE);
		await forceDomRenderer();
		pid = appPid();
		report(REPORT, {
			gate: 'setup',
			pid,
			sshUri,
			sshRootDir,
			sshHome,
			remoteDrops,
			remoteDropsBefore: listDir(remoteDrops),
			realDrops,
			realDropsBefore,
			files: sources.map((f) => ({ name: f.name, path: f.path, size: f.bytes.length })),
			shell: os.userInfo().shell,
			sshStatBefore,
		});
		await waitForExplorerRow(`${sshUri}/docs`, { timeout: 60_000 });
	});

	after(async function () {
		if (!DEVICE || VARIANT !== 'main') return;
		// Clear a half-typed line (Control + C), then end the remote shell.
		if (term) await typeText('teardown', term.sid, '\u0003').catch(() => undefined);
		if (term) await typeLine('teardown', term.sid, 'exit').catch(() => undefined);
		await pause(500);
		await stopProbe().catch(() => undefined);
		await restoreRenderer().catch(() => undefined);
		await restoreGateRecorder().catch(() => undefined);
	});

	it('G1: two files (spaces, Japanese) dropped on the ssh root’s terminal — `Uploading 2 files to vellis-e2e…`, the same bytes under ~/.cache/vellis/drops/<stamp>/ of the host, the escaped remote paths pasted', async () => {
		const G = 'G1';
		requireShell(G);
		const v = await waitFor(visibility, (s) => s === 'visible', COVER_WAIT_MS, 500);
		if (!v.ok) environment(G, `the test window stayed hidden to its page for ${COVER_WAIT_MS / 1000} s (document.visibilityState=${v.value}): covered or minimized; the gate does not raise it over the user’s windows`);

		// The terminal of the ssh root: a remote shell over the disposable sshd.
		term = await newTerminal(G);
		const t = term;
		const conn = await waitRows(t.id, atPrompt(PROMPT_REMOTE), 45_000);
		if (!conn.ok) environment(G, `the terminal’s ssh did not reach the disposable sshd (no remote prompt ${PROMPT_REMOTE})`, { rows: conn.rows });
		const marker = `SC120=[${'$'}{SSH_CONNECTION:+set}]`;
		await typeLine(G, t.sid, `echo "${marker}"`);
		const remote = await waitRows(t.id, (rs) => rs.some((r) => r.trim() === 'SC120=[set]'), 10_000);
		if (!remote.ok) environment(G, 'the terminal’s shell is not remote ($SSH_CONNECTION is not set)', { rows: remote.rows });
		await waitRows(t.id, atPrompt(PROMPT_REMOTE), 10_000);
		// The start of a command line; the drop's paste lands after it (no Return yet).
		await typeText(G, t.sid, `printf '%s\\n' `);
		const typed = await waitRows(t.id, (rs) => lastRow(rs).startsWith(`${PROMPT_REMOTE} printf '%s\\n'`), 10_000);
		if (!typed.ok) environment(G, 'the typed `printf` did not show on the remote shell’s line', { rows: typed.rows });

		const drops0 = listDir(remoteDrops) ?? [];
		await installProbe(t.id);
		const mark = (await readCapturedIpc()).length;

		// Where to drop: the middle of the terminal, in global screen points (the window's frame by CGWindowList, the page's
		// offset in it from the window size and the viewport — a few points off does not matter in the middle of the panel).
		const host = await terminalHostRect(t.id);
		must(G, 'the terminal’s .terminal-host is on the page', host !== null && host.width > 100 && host.height > 100, { host });
		const frame = appWindow(pid);
		if (!frame) environment(G, 'the test app has no on-screen window');
		const inner = await browser.execute(() => ({ w: window.innerWidth, h: window.innerHeight }));
		const dx = Math.round((frame.w - inner.w) / 2);
		const dy = frame.h - inner.h;
		const drop = { x: Math.round(frame.x + dx + host!.x + host!.width / 2), y: Math.round(frame.y + dy + host!.y + host!.height / 2) };

		if (screenLocked()) environment(G, 'the screen is locked (CGSSessionScreenIsLocked): the drag was not sent');
		const idle = await waitFor(async () => idleSeconds(), (s) => s !== null && s >= IDLE_MIN_S, IDLE_WAIT_MS, 500);
		if (!idle.ok) environment(G, `the user was at the keyboard or the mouse (HIDIdleTime ${String(idle.value)} s < ${IDLE_MIN_S} s for ${IDLE_WAIT_MS / 1000} s): the drag was not sent`);

		const started = Date.now();
		const pw = runProbewin([
			'dragsource',
			String(pid),
			String(drop.x),
			String(drop.y),
			`types=files:${sources.map((f) => f.path).join('\n')}`,
			'hold=300',
			'steps=30',
			'step=30',
			'timeout=60',
		]);
		fact(G, 'probewin dragsource', { code: pw.code, answer: pw.answer, stderr: pw.stderr, drop, frame, inner, host });
		if (pw.code !== 0 || !pw.answer || pw.answer.error) {
			environment(G, `probewin did not drag (${String(pw.answer?.error ?? pw.stderr ?? `exit ${pw.code}`)})`, { answer: pw.answer });
		}

		// The page saw the real drop on this terminal, carrying the two files.
		const seen = await waitFor(readProbe, (p) => p.drops.length > 0, 5_000);
		const d = seen.value.drops[0];
		if (!d) environment(G, 'the drag did not reach the page (no drop event)', { probe: seen.value, answer: pw.answer });
		if (!d.trusted) environment(G, 'the page’s drop was not made by the browser (isTrusted false)', { drop: d });
		if (!d.inHost || d.panel !== t.id) environment(G, 'the drop landed outside the terminal’s .terminal-host', { drop: d, host });
		if (!d.types.includes('Files') || !sameSet(d.names.map(nfc), FILES.map((f) => nfc(f.name)))) {
			environment(G, 'the drop did not carry the two files as Files', { drop: d });
		}
		fact(G, 'the page’s drop', { drop: d, dragovers: seen.value.dragovers });

		// The send's answer (契約2〜5).
		const sent = await waitFor(
			async () => (await readCapturedIpc()).slice(mark).find((c) => c.cmd === SEND_DROP_COMMAND && c.done === true) ?? null,
			(c) => c !== null,
			30_000,
		);
		const answeredMs = Date.now() - started;
		must(G, '`terminal_send_drop` was asked once and answered within 30 s of the drop', sent.ok && sent.value!.ok, { entry: sent.value, answeredMs });
		const rep = sent.value!.body as { written?: string[]; failed?: unknown[]; folders?: unknown[]; unreadable?: unknown[] } | null;
		const written = Array.isArray(rep?.written) ? rep!.written.map(String) : [];
		fact(G, 'the time from the drag to the answer', { ms: answeredMs, report: rep });

		// The progress line (契約6).
		const expectStatus = uploadingText(FILES.length, sshAlias);
		const shownBefore = (await readProbe()).statuses;
		const ups = shownBefore.filter((s) => s.text === expectStatus);
		judge(
			G,
			`while sending, the terminal’s status line (role=status) showed “${expectStatus}” in this terminal’s panel, after the drop`,
			ups.length > 0 && ups.every((s) => s.panel === t.id || s.kind === 'removed') && ups.some((s) => s.t >= d.t && s.role === 'status'),
			{ statuses: shownBefore, dropAt: d.t },
		);
		const gone = await waitFor(() => statusNow(t.id), (list) => list.length === 0, 3_000);
		const allTexts = [...new Set((await readProbe()).statuses.map((s) => s.text).filter((s) => s !== ''))];
		judge(G, 'after the answer the status line is gone within 3 s, and it showed no other text (no notice: nothing failed)', gone.ok && sameSet(allTexts, [expectStatus]), {
			now: gone.value,
			texts: allTexts,
		});

		// The place (契約3) and the bytes.
		const drops1 = listDir(remoteDrops) ?? [];
		const added = drops1.filter((n) => !drops0.includes(n));
		must(G, `exactly one new folder under <sshd home>/.cache/vellis/drops, named YYYYMMDD-HHMMSS-xxxx`, added.length === 1 && DROP_FOLDER.test(added[0]!), {
			before: drops0,
			after: drops1,
			added,
		});
		const folder = path.join(remoteDrops, added[0]!);
		fact(G, 'the drop folder’s mode (契約3: 700)', { folder, mode: (fs.statSync(folder).mode & 0o777).toString(8) });
		const inFolder = (listDir(folder) ?? []).map(nfc);
		judge(G, 'the folder holds exactly the two dropped names', sameSet(inFolder, FILES.map((f) => nfc(f.name))), { folder, inFolder });
		for (const f of sources) {
			const there = path.join(folder, f.name);
			const bytes = fs.existsSync(there) ? fs.readFileSync(there) : null;
			judge(G, `“${f.name}” was written there byte for byte (${f.bytes.length} bytes)`, bytes !== null && bytes.equals(f.bytes), {
				there,
				size: bytes?.length ?? null,
				sha256: bytes ? crypto.createHash('sha256').update(bytes).digest('hex') : null,
				expected: crypto.createHash('sha256').update(f.bytes).digest('hex'),
			});
		}
		const expectedPaths = FILES.map((f) => nfc(path.join(folder, f.name)));
		judge(
			G,
			'`terminal_send_drop` answered the two remote absolute paths in `written`, nothing failed, no folder, nothing unreadable',
			sameSet(written.map(nfc), expectedPaths) &&
				(rep?.failed?.length ?? 0) === 0 &&
				(rep?.folders?.length ?? 0) === 0 &&
				(rep?.unreadable?.length ?? 0) === 0,
			{ report: rep, expectedPaths },
		);

		// The paste (契約5): what went to the terminal after the drop.
		const pasted = await waitFor(
			async () =>
				pasteBody(
					(await readCapturedIpc())
						.slice(mark)
						.filter((c) => c.cmd === WRITE_COMMAND)
						.map((c) => writtenText(c, t.sid) ?? '')
						.join(''),
				),
			(s) => s.includes('/.cache/vellis/drops/') && s.endsWith(' '),
			10_000,
		);
		const expectedPaste = nfc(droppedText(written));
		judge(
			G,
			'the terminal got the two remote paths escaped as a local drop (`\\ ` for each space, the Japanese as it is), one space between them and after the last, no line break',
			sameSet(written.map(nfc), expectedPaths) && nfc(pasted.value) === expectedPaste && !/[\r\n]/.test(pasted.value),
			{ pasted: pasted.value, expected: expectedPaste },
		);

		// The remote shell reads the escaped words back as the paths.
		const argsFile = path.join(probeDir, 'args.txt');
		fs.rmSync(argsFile, { force: true });
		await typeLine(G, t.sid, `> ${sq(argsFile)}`);
		const got = await waitFor(async () => (fs.existsSync(argsFile) ? fs.readFileSync(argsFile, 'utf8') : ''), (s) => s.endsWith('\n'), 15_000);
		const lines = got.value.split('\n').filter((l) => l !== '').map(nfc);
		judge(G, 'the remote shell took the pasted words as exactly the two remote paths (one `printf` argument each)', lines.length === 2 && sameSet(lines, expectedPaths), {
			argsFile,
			lines,
			expectedPaths,
		});
		await waitRows(t.id, atPrompt(PROMPT_REMOTE), 10_000);

		// Nothing under the real home.
		const realDropsAfter = listDir(realDrops);
		judge(G, 'the real home’s ~/.cache/vellis/drops is as it was (nothing was sent there)', JSON.stringify(realDropsAfter) === JSON.stringify(realDropsBefore), {
			realDrops,
			before: realDropsBefore,
			after: realDropsAfter,
		});
	});

	it('S: the real ~/.ssh/known_hosts and ~/.ssh/config were not written', () => {
		const now = realSshFiles().map(statOf);
		judge('S', 'their size and mtime are unchanged (or they still do not exist)', JSON.stringify(now) === JSON.stringify(sshStatBefore), { files: realSshFiles(), before: sshStatBefore, after: now });
	});

	it('verdict: every gate judged, none failed, none stopped by the environment', () => {
		verdict(['G1', 'S']);
	});
});

// =======================================================================================
// `ipc`: the commands over the real sshd, from the page (no real input).

/**
 * What the page answered. The rejection's text is `reason`, never `error`: webdriver's client reads a script result
 * whose value has an `error` field as a W3C error response and throws (seen 2026-12-20 — `{ok: false, error: "…"}` came
 * back as a WebDriverError with the command's message).
 */
interface PageAnswer {
	ok: boolean;
	value: unknown;
	reason: string | null;
}

/**
 * Invoke `cmd` from the page and read its answer back by polling a page variable (`window.__gate120ipc[key]`), so no
 * async script waits on the command.
 * `raw` = the args are the files (base64) of a `terminal_send_drop` body for `host`, built in the page as
 * `encodeDropRequest` builds it (src/lib/terminal-remote-drop.ts, written out here: a u32 big-endian header length, the
 * UTF-8 JSON header `{"host","files":[{name,size}]}`, the contents in order).
 */
async function invokeAndWait(cmd: string, args: { raw?: { host: string; files: Array<{ name: string; b64: string }> }; json?: Record<string, unknown> }): Promise<PageAnswer> {
	const key = `k${Date.now()}${Math.random().toString(36).slice(2, 8)}`;
	await browser.execute(
		(c, k, a) => {
			const w = window as unknown as { __gate120ipc?: Record<string, PageAnswer | null>; __TAURI_INTERNALS__: { invoke: (c: string, a?: unknown) => Promise<unknown> } };
			const store = (w.__gate120ipc ??= {});
			store[k] = null;
			let payload: unknown = a.json ?? {};
			if (a.raw) {
				const items = a.raw.files;
				const contents = items.map((f) => Uint8Array.from(atob(f.b64), (ch) => ch.charCodeAt(0)));
				const header = new TextEncoder().encode(JSON.stringify({ host: a.raw.host, files: items.map((f, i) => ({ name: f.name, size: contents[i]!.length })) }));
				const body = new Uint8Array(4 + header.length + contents.reduce((n, x) => n + x.length, 0));
				new DataView(body.buffer).setUint32(0, header.length, false);
				body.set(header, 4);
				let at = 4 + header.length;
				for (const x of contents) {
					body.set(x, at);
					at += x.length;
				}
				payload = body;
			}
			w.__TAURI_INTERNALS__.invoke(c, payload).then(
				(v) => {
					store[k] = { ok: true, value: v, reason: null };
				},
				(e) => {
					store[k] = { ok: false, value: null, reason: String(e) };
				},
			);
		},
		cmd,
		key,
		args,
	);
	const r = await waitFor(
		() => browser.execute((k) => (window as unknown as { __gate120ipc?: Record<string, PageAnswer | null> }).__gate120ipc?.[k] ?? null, key),
		(v) => v !== null,
		60_000,
	);
	if (!r.ok || !r.value) throw new Error(`${cmd}: no answer within 60 s`);
	return r.value;
}

async function sendDropFromPage(host: string, files: ReadonlyArray<{ name: string; bytes: Buffer }>): Promise<PageAnswer> {
	return invokeAndWait(SEND_DROP_COMMAND, { raw: { host, files: files.map((f) => ({ name: f.name, b64: f.bytes.toString('base64') })) } });
}

async function sendLocalFromPage(host: string, paths: string[]): Promise<PageAnswer> {
	return invokeAndWait('terminal_send_local_drop', { json: { host, paths } });
}

interface Report {
	written: string[];
	failed: unknown[];
	folders: unknown[];
	unreadable: unknown[];
}
const reportOf = (a: PageAnswer): Report | null => {
	const v = a.value as Partial<Report> | null;
	if (!a.ok || !v || !Array.isArray(v.written)) return null;
	return { written: v.written.map(String), failed: v.failed ?? [], folders: v.folders ?? [], unreadable: v.unreadable ?? [] };
};
const nothingElse = (r: Report | null) => r !== null && r.failed.length === 0 && r.folders.length === 0 && r.unreadable.length === 0;

describe('Requirement #120 AC-120-9 (ipc) — terminal_send_drop / terminal_send_local_drop over the real sshd from the ssh root’s window (no real input)', function () {
	this.timeout(600_000);
	let sshStatBefore: Array<ReturnType<typeof statOf>> = [];
	let realDropsBefore: string[] | null = null;
	const sources = FILES.map((f) => ({ ...f, path: srcDir ? path.join(srcDir, f.name) : '' }));

	before(async function () {
		if (!DEVICE || VARIANT !== 'ipc') this.skip();
		for (const [name, value] of Object.entries({
			VELLIS_GATE_REQ120_BASE: base,
			VELLIS_E2E_SSH_ALIAS: sshAlias,
			VELLIS_E2E_SSH_ROOT: sshRootDir,
			VELLIS_E2E_SSH_URI: sshUri,
			VELLIS_E2E_SSH_HOME: sshHome,
		})) {
			if (!value) throw new Error(`${name} is not set (run through scripts/gate-device/run-gate-spec.sh req120 ipc)`);
		}
		if (!fs.existsSync(srcDir)) throw new Error(`${srcDir} is missing (req120-fixtures.sh)`);
		if (path.resolve(sshHome) === path.resolve(os.userInfo().homedir)) throw new Error('the sshd home is the real home; refusing');
		for (const f of sources) fs.writeFileSync(f.path, f.bytes);
		sshStatBefore = realSshFiles().map(statOf);
		realDropsBefore = listDir(realDrops);
		await waitForAppMounted();
		await installGateRecorder();
		await assertIpcInterceptionWorks();
		report(REPORT, { gate: 'setup', variant: VARIANT, sshUri, sshHome, remoteDrops, remoteDropsBefore: listDir(remoteDrops), realDrops, realDropsBefore, sshStatBefore });
		await waitForExplorerRow(`${sshUri}/docs`, { timeout: 60_000 });
	});

	after(async function () {
		if (!DEVICE || VARIANT !== 'ipc') return;
		await restoreGateRecorder().catch(() => undefined);
	});

	it('I1: terminal_send_drop for the window’s host writes the two files (spaces, Japanese) byte for byte in one new ~/.cache/vellis/drops/<stamp>/ and answers their absolute paths', async () => {
		const G = 'I1';
		const before = listDir(remoteDrops) ?? [];
		const t0 = Date.now();
		const a = await sendDropFromPage(sshAlias, FILES);
		const rep = reportOf(a);
		fact(G, 'the answer', { host: sshAlias, answer: a, ms: Date.now() - t0 });
		must(G, '`terminal_send_drop` for the root’s host answered a report', rep !== null, { answer: a });
		const added = (listDir(remoteDrops) ?? []).filter((n) => !before.includes(n));
		must(G, 'exactly one new folder under <sshd home>/.cache/vellis/drops, named YYYYMMDD-HHMMSS-xxxx', added.length === 1 && DROP_FOLDER.test(added[0]!), { before, added });
		const folder = path.join(remoteDrops, added[0]!);
		fact(G, 'the drop folder’s mode (契約3: 700)', { folder, mode: (fs.statSync(folder).mode & 0o777).toString(8) });
		const expectedPaths = FILES.map((f) => nfc(path.join(folder, f.name)));
		judge(G, '`written` is the two absolute paths in that folder, in the order sent; nothing failed, no folder, nothing unreadable', rep!.written.map(nfc).join('\n') === expectedPaths.join('\n') && nothingElse(rep), { report: rep, expectedPaths });
		judge(G, 'the folder holds exactly the two names', sameSet((listDir(folder) ?? []).map(nfc), FILES.map((f) => nfc(f.name))), { inFolder: listDir(folder) });
		for (const f of FILES) {
			const there = path.join(folder, f.name);
			const bytes = fs.existsSync(there) ? fs.readFileSync(there) : null;
			judge(G, `“${f.name}” is there byte for byte (${f.bytes.length} bytes)`, bytes !== null && bytes.equals(f.bytes), { there, size: bytes?.length ?? null });
		}
	});

	it('I2: terminal_send_drop for a host the window does not show, or one that reads as an ssh option, is refused and writes nothing (契約4・11)', async () => {
		const G = 'I2';
		const before = listDir(remoteDrops);
		for (const host of ['other.invalid', `${sshAlias}:2222`, '-oProxyCommand=touch /tmp/vellis-req120-proxy']) {
			const a = await sendDropFromPage(host, FILES);
			judge(G, `host “${host}”: refused`, !a.ok, { answer: a });
		}
		judge(G, 'nothing new under <sshd home>/.cache/vellis/drops', JSON.stringify(listDir(remoteDrops)) === JSON.stringify(before), { before, after: listDir(remoteDrops) });
		judge(G, 'no ProxyCommand ran (/tmp/vellis-req120-proxy does not exist)', !fs.existsSync('/tmp/vellis-req120-proxy'), {});
		judge(G, 'the real home’s ~/.cache/vellis/drops is as it was', JSON.stringify(listDir(realDrops)) === JSON.stringify(realDropsBefore), { before: realDropsBefore, after: listDir(realDrops) });
	});

	it('I3: names that point outside (`..`, `/`, a control character) are written inside one new drop folder, never above it (契約3)', async () => {
		const G = 'I3';
		const risky = [
			{ name: '../escape.txt', bytes: Buffer.from('req120 I3 escape\n') },
			{ name: 'sub/dir.txt', bytes: Buffer.from('req120 I3 slash\n') },
			{ name: 'ctl\u0001name.txt', bytes: Buffer.from('req120 I3 control\n') },
		];
		const before = listDir(remoteDrops) ?? [];
		const a = await sendDropFromPage(sshAlias, risky);
		const rep = reportOf(a);
		fact(G, 'the answer', { answer: a });
		must(G, '`terminal_send_drop` answered a report', rep !== null, { answer: a });
		const added = (listDir(remoteDrops) ?? []).filter((n) => !before.includes(n));
		must(G, 'exactly one new drop folder', added.length === 1 && DROP_FOLDER.test(added[0]!), { added });
		const folder = path.join(remoteDrops, added[0]!);
		judge(G, 'three paths written, each directly in that folder, none with a `/`, `..` or control character in its name', rep!.written.length === 3 && rep!.written.every((w) => path.dirname(w) === folder && !/[\u0000-\u001f\u007f]/.test(path.basename(w)) && path.basename(w) !== '..') && nothingElse(rep), { written: rep!.written, folder });
		judge(G, 'the folder holds exactly three plain files', (listDir(folder) ?? []).length === 3 && (listDir(folder) ?? []).every((n) => fs.statSync(path.join(folder, n)).isFile()), { inFolder: listDir(folder) });
		rep!.written.forEach((w, i) => {
			const bytes = fs.existsSync(w) ? fs.readFileSync(w) : null;
			judge(G, `file ${i + 1} (sent as ${JSON.stringify(risky[i]!.name)}) is there byte for byte`, bytes !== null && bytes.equals(risky[i]!.bytes), { w });
		});
		const above = [path.join(remoteDrops, 'escape.txt'), path.join(path.dirname(remoteDrops), 'escape.txt'), path.join(sshHome, 'escape.txt')];
		judge(G, 'nothing named escape.txt above the drop folder', above.every((p) => !fs.existsSync(p)), { checked: above });
	});

	it('I4: terminal_send_local_drop from the ssh root’s window is refused — for a host it does not show, and for its own host with a local path (契約9)', async () => {
		const G = 'I4';
		const before = listDir(remoteDrops);
		const local = sources[0]!.path;
		const a = await sendLocalFromPage('other.invalid', [local]);
		judge(G, 'host “other.invalid”: refused', !a.ok, { answer: a });
		const b = await sendLocalFromPage(sshAlias, [local]);
		judge(G, `its own host “${sshAlias}” with a local path: refused (this window has no local rows)`, !b.ok, { answer: b });
		judge(G, 'nothing new under <sshd home>/.cache/vellis/drops', JSON.stringify(listDir(remoteDrops)) === JSON.stringify(before), { before, after: listDir(remoteDrops) });
	});

	it('S: the real ~/.ssh/known_hosts and ~/.ssh/config were not written; nothing under the real home’s ~/.cache/vellis/drops', () => {
		const now = realSshFiles().map(statOf);
		judge('S', 'their size and mtime are unchanged (or they still do not exist)', JSON.stringify(now) === JSON.stringify(sshStatBefore), { before: sshStatBefore, after: now });
		judge('S', 'the real home’s ~/.cache/vellis/drops is as it was', JSON.stringify(listDir(realDrops)) === JSON.stringify(realDropsBefore), { before: realDropsBefore, after: listDir(realDrops) });
	});

	it('ipc verdict: every gate judged, none failed, none stopped by the environment', () => {
		verdict(['I1', 'I2', 'I3', 'I4', 'S']);
	});
});

// =======================================================================================
// `hook`: the page's later half of the drop, through the gate build's hook, over the real sshd (no real input).

/**
 * `hook` (run-gate-spec.sh req120 hook; VELLIS_GATE_VARIANT=hook) — AC-120-9 without real input, so it runs from a session
 * without Accessibility too. The gate build (webdriver + dev-features, channel dev: `devtools_menu` is on) puts the front
 * terminal's hook on window (`window.__vellisGateTerminalDrop(files: File[]) => boolean`; src/lib/terminal-remote-drop.ts
 * GATE_DROP_HOOK, TerminalView.svelte): the later half of `onDrop`, after its isTrusted / Files guard — the host decided from
 * the terminal's props, the 100 MB limit, the progress line, the send (`terminal_send_drop`, the same body as a real drop) and
 * the paste. What it does NOT check: that a real drop reaches the page and passes the guard (G1 on a terminal with
 * Accessibility; the guard itself is fixed by the vitest wiring tests).
 *
 * H1 (one `it`):
 *  - Open in Terminal on the ssh root's `docs` (as G1); the remote shell came up (prompt `r120$`, `$SSH_CONNECTION` set) or `environment`;
 *    `printf '%s\n' ` typed into its line (no Return)
 *  - the build says `devtools_menu` (get_build_info) — else `environment` (not a gate build); the hook is a function
 *  - the two files of G1 (`screen shot 1.png`, `日本語 の メモ.txt`) made as File objects in the page and handed to the hook
 *    → it answers true
 *  - the progress (the probe's MutationObserver): `Uploading 2 files to vellis-e2e…` in that terminal's panel, gone within
 *    3 s of the answer, no other text
 *  - the place: exactly one new `YYYYMMDD-HHMMSS-xxxx` folder under <sshd home>/.cache/vellis/drops holding exactly the two
 *    names, byte for byte; `written` = their absolute paths, nothing failed
 *  - the paste: what went to the terminal (`terminal_write` of the session, bracketed-paste markers off) = the two remote
 *    paths escaped as a local drop, one space between and after, no line break; ` > <probe>/args.txt` + Return → the REMOTE
 *    shell wrote exactly the two paths
 *  - nothing under the real home's ~/.cache/vellis/drops
 * S: the real ~/.ssh files unchanged.
 */
const GATE_DROP_HOOK = '__vellisGateTerminalDrop';

describe('Requirement #120 AC-120-9 (hook) — the later half of the drop through the gate build’s hook, over the real sshd (no real input)', function () {
	this.timeout(600_000);
	let term: Term | null = null;
	let sshStatBefore: Array<ReturnType<typeof statOf>> = [];
	let realDropsBefore: string[] | null = null;

	before(async function () {
		if (!DEVICE || VARIANT !== 'hook') this.skip();
		for (const [name, value] of Object.entries({
			VELLIS_GATE_REQ120_BASE: base,
			VELLIS_E2E_SSH_ALIAS: sshAlias,
			VELLIS_E2E_SSH_ROOT: sshRootDir,
			VELLIS_E2E_SSH_URI: sshUri,
			VELLIS_E2E_SSH_HOME: sshHome,
		})) {
			if (!value) throw new Error(`${name} is not set (run through scripts/gate-device/run-gate-spec.sh req120 hook)`);
		}
		if (!fs.existsSync(srcDir) || !fs.existsSync(probeDir)) throw new Error(`${srcDir} / ${probeDir} are missing (req120-fixtures.sh)`);
		if (path.resolve(sshHome) === path.resolve(os.userInfo().homedir)) throw new Error('the sshd home is the real home; refusing');
		sshStatBefore = realSshFiles().map(statOf);
		realDropsBefore = listDir(realDrops);
		await waitForAppMounted();
		await installGateRecorder();
		await assertIpcInterceptionWorks();
		await setIpcCapture(CAPTURE);
		await forceDomRenderer();
		report(REPORT, { gate: 'setup', variant: VARIANT, sshUri, sshHome, remoteDrops, remoteDropsBefore: listDir(remoteDrops), realDrops, realDropsBefore, sshStatBefore });
		await waitForExplorerRow(`${sshUri}/docs`, { timeout: 60_000 });
	});

	after(async function () {
		if (!DEVICE || VARIANT !== 'hook') return;
		if (term) await typeText('teardown', term.sid, '\u0003').catch(() => undefined);
		if (term) await typeLine('teardown', term.sid, 'exit').catch(() => undefined);
		await pause(500);
		await stopProbe().catch(() => undefined);
		await restoreRenderer().catch(() => undefined);
		await restoreGateRecorder().catch(() => undefined);
	});

	it('H1: two files (spaces, Japanese) handed to the hook on the ssh root’s terminal — `Uploading 2 files to vellis-e2e…`, the same bytes under ~/.cache/vellis/drops/<stamp>/ of the host, the escaped remote paths pasted', async () => {
		const G = 'H1';
		requireShell(G);
		const v = await waitFor(visibility, (s) => s === 'visible', COVER_WAIT_MS, 500);
		if (!v.ok) environment(G, `the test window stayed hidden to its page for ${COVER_WAIT_MS / 1000} s (document.visibilityState=${v.value})`);

		// The build: a gate build has the dev flag devtools_menu (dev-features, channel dev).
		const info = await invokeAndWait('get_build_info', { json: {} });
		const flags = ((info.value as { flags?: Record<string, boolean> } | null)?.flags ?? {}) as Record<string, boolean>;
		fact(G, 'get_build_info', { answer: info });
		if (!info.ok || flags.devtools_menu !== true) environment(G, 'this build does not have devtools_menu on (build it with -f webdriver,dev-features and no VELLIS_CHANNEL)', { answer: info });

		term = await newTerminal(G);
		const t = term;
		const conn = await waitRows(t.id, atPrompt(PROMPT_REMOTE), 45_000);
		if (!conn.ok) environment(G, `the terminal’s ssh did not reach the disposable sshd (no remote prompt ${PROMPT_REMOTE})`, { rows: conn.rows });
		const marker = `SC120=[${'$'}{SSH_CONNECTION:+set}]`;
		await typeLine(G, t.sid, `echo "${marker}"`);
		const remote = await waitRows(t.id, (rs) => rs.some((r) => r.trim() === 'SC120=[set]'), 10_000);
		if (!remote.ok) environment(G, 'the terminal’s shell is not remote ($SSH_CONNECTION is not set)', { rows: remote.rows });
		await waitRows(t.id, atPrompt(PROMPT_REMOTE), 10_000);
		await typeText(G, t.sid, `printf '%s\\n' `);
		const typed = await waitRows(t.id, (rs) => lastRow(rs).startsWith(`${PROMPT_REMOTE} printf '%s\\n'`), 10_000);
		if (!typed.ok) environment(G, 'the typed `printf` did not show on the remote shell’s line', { rows: typed.rows });

		const hookType = await browser.execute((name) => typeof (window as unknown as Record<string, unknown>)[name], GATE_DROP_HOOK);
		must(G, `the front terminal’s hook window.${GATE_DROP_HOOK} is a function in the gate build`, hookType === 'function', { hookType });

		const drops0 = listDir(remoteDrops) ?? [];
		await installProbe(t.id);
		const mark = (await readCapturedIpc()).length;
		const started = Date.now();
		const handed = await browser.execute(
			(name, items) => {
				const files = items.map((f) => new File([Uint8Array.from(atob(f.b64), (ch) => ch.charCodeAt(0))], f.name));
				const fn = (window as unknown as Record<string, (files: File[]) => boolean>)[name];
				return fn(files);
			},
			GATE_DROP_HOOK,
			FILES.map((f) => ({ name: f.name, b64: f.bytes.toString('base64') })),
		);
		must(G, 'the hook answered true (a remote terminal: handed to the send)', handed === true, { handed });

		const sent = await waitFor(
			async () => (await readCapturedIpc()).slice(mark).find((c) => c.cmd === SEND_DROP_COMMAND && c.done === true) ?? null,
			(c) => c !== null,
			30_000,
		);
		const answeredMs = Date.now() - started;
		must(G, '`terminal_send_drop` was asked once and answered within 30 s', sent.ok && sent.value!.ok, { entry: sent.value, answeredMs });
		const rep = sent.value!.body as { written?: string[]; failed?: unknown[]; folders?: unknown[]; unreadable?: unknown[] } | null;
		const written = Array.isArray(rep?.written) ? rep!.written.map(String) : [];
		fact(G, 'the time from the hook to the answer', { ms: answeredMs, report: rep });

		// The progress line (契約6).
		const expectStatus = uploadingText(FILES.length, sshAlias);
		const shown = (await readProbe()).statuses;
		const ups = shown.filter((s) => s.text === expectStatus);
		judge(G, `while sending, the terminal’s status line (role=status) showed “${expectStatus}” in this terminal’s panel`, ups.length > 0 && ups.every((s) => s.panel === t.id || s.kind === 'removed') && ups.some((s) => s.role === 'status'), { statuses: shown });
		const gone = await waitFor(() => statusNow(t.id), (list) => list.length === 0, 3_000);
		const allTexts = [...new Set((await readProbe()).statuses.map((s) => s.text).filter((s) => s !== ''))];
		judge(G, 'after the answer the status line is gone within 3 s, and it showed no other text (no notice: nothing failed)', gone.ok && sameSet(allTexts, [expectStatus]), { now: gone.value, texts: allTexts });

		// The place (契約3) and the bytes.
		const added = (listDir(remoteDrops) ?? []).filter((n) => !drops0.includes(n));
		must(G, 'exactly one new folder under <sshd home>/.cache/vellis/drops, named YYYYMMDD-HHMMSS-xxxx', added.length === 1 && DROP_FOLDER.test(added[0]!), { before: drops0, added });
		const folder = path.join(remoteDrops, added[0]!);
		fact(G, 'the drop folder’s mode (契約3: 700)', { folder, mode: (fs.statSync(folder).mode & 0o777).toString(8) });
		judge(G, 'the folder holds exactly the two names', sameSet((listDir(folder) ?? []).map(nfc), FILES.map((f) => nfc(f.name))), { inFolder: listDir(folder) });
		for (const f of FILES) {
			const there = path.join(folder, f.name);
			const bytes = fs.existsSync(there) ? fs.readFileSync(there) : null;
			judge(G, `“${f.name}” was written there byte for byte (${f.bytes.length} bytes)`, bytes !== null && bytes.equals(f.bytes), { there, size: bytes?.length ?? null });
		}
		const expectedPaths = FILES.map((f) => nfc(path.join(folder, f.name)));
		judge(
			G,
			'`terminal_send_drop` answered the two remote absolute paths in `written`, nothing failed, no folder, nothing unreadable',
			sameSet(written.map(nfc), expectedPaths) && (rep?.failed?.length ?? 0) === 0 && (rep?.folders?.length ?? 0) === 0 && (rep?.unreadable?.length ?? 0) === 0,
			{ report: rep, expectedPaths },
		);

		// The paste (契約5).
		const pasted = await waitFor(
			async () =>
				pasteBody(
					(await readCapturedIpc())
						.slice(mark)
						.filter((c) => c.cmd === WRITE_COMMAND)
						.map((c) => writtenText(c, t.sid) ?? '')
						.join(''),
				),
			(s) => s.includes('/.cache/vellis/drops/') && s.endsWith(' '),
			10_000,
		);
		const expectedPaste = nfc(droppedText(written));
		judge(
			G,
			'the terminal got the two remote paths escaped as a local drop (`\\ ` for each space, the Japanese as it is), one space between them and after the last, no line break',
			sameSet(written.map(nfc), expectedPaths) && nfc(pasted.value) === expectedPaste && !/[\r\n]/.test(pasted.value),
			{ pasted: pasted.value, expected: expectedPaste },
		);
		const argsFile = path.join(probeDir, 'args.txt');
		fs.rmSync(argsFile, { force: true });
		await typeLine(G, t.sid, `> ${sq(argsFile)}`);
		const got = await waitFor(async () => (fs.existsSync(argsFile) ? fs.readFileSync(argsFile, 'utf8') : ''), (s) => s.endsWith('\n'), 15_000);
		const lines = got.value.split('\n').filter((l) => l !== '').map(nfc);
		judge(G, 'the remote shell took the pasted words as exactly the two remote paths (one `printf` argument each)', lines.length === 2 && sameSet(lines, expectedPaths), { argsFile, lines, expectedPaths });
		await waitRows(t.id, atPrompt(PROMPT_REMOTE), 10_000);

		const realDropsAfter = listDir(realDrops);
		judge(G, 'the real home’s ~/.cache/vellis/drops is as it was (nothing was sent there)', JSON.stringify(realDropsAfter) === JSON.stringify(realDropsBefore), { before: realDropsBefore, after: realDropsAfter });
	});

	it('S: the real ~/.ssh/known_hosts and ~/.ssh/config were not written', () => {
		const now = realSshFiles().map(statOf);
		judge('S', 'their size and mtime are unchanged (or they still do not exist)', JSON.stringify(now) === JSON.stringify(sshStatBefore), { before: sshStatBefore, after: now });
	});

	it('hook verdict: every gate judged, none failed, none stopped by the environment', () => {
		verdict(['H1', 'S']);
	});
});
