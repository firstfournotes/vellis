import { browser } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
	assertIpcInterceptionWorks,
	emitEvent,
	emitMenu,
	installGateRecorder,
	report,
	restoreGateRecorder,
	shot,
	waitForAppMounted,
} from '../gate-helpers';

/**
 * Issue #1021 (要件108 契約7): the Sessions panel (要件111 契約1: it took the place of the TMUX panel and the Agents panel)
 * of a window whose root is on an SSH machine, on a real device, driven against the live webview of a webdriver build
 * (`scripts/gate-device/run-gate-spec.sh issue1021`).
 *
 * The bug (found in the TMUX panel; 要件111 で書き換え: the read moved to `SessionsPanel.svelte`'s `refresh()`, which keeps
 * the fix — src/components/SessionsPanel.tmux-issue1021.wiring.test.ts): a `refresh()` that marks "read again" when the
 * 5-second timer comes while a read is on its way, and whose `finally` then starts the next read right after the slow one
 * ended (no 5 s between). That `finally` did not look at `active` either, so a read asked for before the panel went to
 * the back was still made after it went there.
 *
 * One read of the panel (要件111 で書き換え: it was one `tmux_list`) = `agent_panel_list`, then — once that answered —
 * `tmux_list` (SessionsPanel's `refresh()`). Both go over ssh in an ssh root's window, so a frozen sshd holds the first
 * part. A read starts when its `agent_panel_list` is asked and ends when its `tmux_list` answered.
 *
 * What is judged (one JSON line per judgement in `$VELLIS_GATE_OUT/issue1021-report.jsonl`; `pass` true / false, a line
 * without `pass` is a fact; the last `it` fails when any judgement failed, so the wdio exit status is the verdict):
 *  - C0 (calibration; a failure is `environment`, not the product's) the panel lists the root's sessions and reads every
 *       5 s; `tauri://blur` emitted in the page stops the reads (the window counts as in the back), `tauri://focus` brings
 *       a read at once
 *  - G1 a slow read is not followed at once by another: the sshd is frozen (and its live connections dropped, so the
 *       app's pooled ssh connection has to be opened again and hangs on the stopped listener), a read starts, the
 *       sshd is thawed about 7 s after that start (a 5 s tick falls inside the read; the 15 s limit is not reached, and
 *       15 s itself would coincide with a tick). From the end of that read to the start of the next read there are
 *       at least 1.5 s (with the bug: the tick inside the read marked "read again" and the next read started right after
 *       the end). No second read starts while that one is on its way
 *  - G2 no read after the window went to the back: the sshd is frozen (and dropped) again; while that read is on its way,
 *       the window goes to the back, to the front (a read is asked for: it waits for the running one), and to the back
 *       again (`tauri://blur` / `tauri://focus` / `tauri://blur`); then the sshd is thawed. For 12 s after that read
 *       ended, no read starts (with the bug: one started right after it ended)
 *  - G3 back in front, the reads go on: `tauri://focus` → a read at once, then one every 5 s (the reads do not stop)
 *  - G4 never two reads of the panel at once, over the whole run
 *
 * How the panel is "hidden" (Issue #1021's wording: パネルを隠す・窓が前面でなくなる): the panel reads periodically while
 * `active && windowFocused`, with `active={isPanelShown(sideLayout, 'sessions')}` (src/routes/+page.svelte; 要件111 で
 * 書き換え: it was `shouldPollTmux({ shown: isPanelShown(sideLayout, 'tmux'), windowFocused })`). Every way to make
 * `isPanelShown` false (hide the panel, fold it, collapse its side) also unmounts the panel's body (Sidebar.svelte renders
 * `panel(id)` only for a shown, unfolded panel on an uncollapsed side), and an unmounted panel never reads again — the bug
 * would not show. So this gate stops the reads with `windowFocused` only, the other half of the same condition:
 * `tauri://blur` / `tauri://focus` emitted to the window in the page (`emitEvent`), which `getCurrentWindow().onFocusChanged`
 * turns into `windowFocused = false / true`. The panel stays mounted. C0 checks that the emitted events do move it.
 * Nothing is pressed by real input, no AX is used, the app is never brought to the front (a real focus change of the
 * window during the run — the user switching apps — would also move `windowFocused`; such a run is to be repeated).
 *
 * The timing is measured in the page: a `fetch` wrapper over gate-helpers' recorder notes, for every IPC `agent_panel_list`
 * (only the Sessions panel asks it) and every `tmux_list` without `roots` (the panel's; the Dashboard's carries `roots`),
 * `performance.now()` when it was asked and when it answered, and pairs them into the panel's reads.
 *
 * Throwaway things (as run-gate-spec.sh req108s1: scripts/gate-device/req108s1-fixtures.sh and scripts/e2e-sshd.sh, made by
 * run-gate-spec.sh issue1021 under its own short base /private/tmp/v1021-XXXXXX; the values are in `<base>/expect.json`):
 * the disposable sshd (127.0.0.1, a free port, pubkey only, SetEnv TMUX_TMPDIR=<base>/rtmux), its fake home (the app's
 * home too), two throwaway tmux servers under the base. The spec runs no tmux itself. It freezes / drops / thaws only the
 * disposable sshd of this run (`scripts/e2e-sshd.sh freeze|drop|thaw <its dir>`), and thaws it again in `after`.
 * run-gate-spec.sh's trap thaws and stops the sshd, quits the app, kills both servers by their socket paths and deletes
 * the base. The user's tmux server and ~/.ssh are never reached.
 *
 * Build and run (from the worktree's root; tauri-webdriver on PATH: `cargo install tauri-webdriver`):
 *   pnpm tauri build --debug --no-bundle -f webdriver,dev-features
 *   out=/private/tmp/vellis-gate1021 && mkdir -p "$out"
 *   cp src-tauri/target/debug/vellis "$out/vellis-gate1021"
 *   xcrun swiftc -O scripts/gate-device/axtool.swift -o "$out/axtool"
 *   VELLIS_GATE_BIN="$out/vellis-gate1021" VELLIS_GATE_AXTOOL="$out/axtool" VELLIS_GATE_OUT="$out" \
 *     VELLIS_GATE_PROXY_PORT=4644 TAURI_WEBDRIVER_PORT=4645 scripts/gate-device/run-gate-spec.sh issue1021
 *   rm -f ~/Library/Preferences/vellis-gate1021.plist   # the copy's AppKit defaults (lib.sh)
 * Runs only under run-gate-spec.sh (VELLIS_GATE_DEVICE=1); self-skipping otherwise.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const VARIANT = process.env.VELLIS_GATE_VARIANT ?? 'main';
const REPORT = 'issue1021-report.jsonl';
const base = process.env.VELLIS_GATE_ISSUE1021_BASE ?? '';
const sshHome = process.env.VELLIS_E2E_SSH_HOME ?? '';
const sshdDir = process.env.VELLIS_E2E_SSHD_DIR ?? '';
const appTmuxTmp = process.env.TMUX_TMPDIR ?? '';
const appRootUri = process.env.VELLIS_E2E_SSH_URI ?? '';

/** The part of `<base>/expect.json` (req108s1-fixtures.sh) this spec uses. */
interface Expect {
	base: string;
	home: string;
	alias: string;
	ltmux: string;
	rtmux: string;
	sshd_dir: string;
	settings: string;
	root_uri: string;
	under_root: string[];
}
let X: Expect;

/** $lib/tmux-panel TMUX_REMOTE_REFRESH_INTERVAL_MS. */
const INTERVAL = 5000;
/**
 * File ▸ New Session…'s event (要件111 契約7; the one New item of the File menu): reveals the Sessions panel and opens
 * its kind menu (Claude Code / Codex / Terminal) once the panel has read the machine.
 */
const MENU_NEW_SESSION_EVENT = 'menu_new_session';
/** @tauri-apps/api TauriEvent.WINDOW_FOCUS / WINDOW_BLUR (what `onFocusChanged` listens to). */
const WINDOW_FOCUS = 'tauri://focus';
const WINDOW_BLUR = 'tauri://blur';
/** G1: the sshd is thawed this long after the frozen read started (a 5 s tick inside; the 15 s limit far). */
const THAW_AFTER_MS = 7000;
/** G1: at least this long from the end of the slow read to the start of the next. */
const MIN_GAP_MS = 1500;
/** G2: this long after the read ended, no read starts. */
const QUIET_MS = 12_000;
/** src/components/SessionsPanel.svelte inside the Sidebar's slot of the panel `sessions`. */
const PANEL = '[data-testid="panel-sessions"] .sessions-panel';

const pause = (ms: number) => browser.pause(ms);

// --- judgement ---------------------------------------------------------------------------------

const fails: string[] = [];

function judge(gate: string, item: string, pass: boolean, extra: Record<string, unknown> = {}): boolean {
	report(REPORT, { gate, variant: VARIANT, item, pass, ...extra });
	if (!pass) fails.push(`${gate}: ${item}`);
	return pass;
}
function fact(gate: string, item: string, extra: Record<string, unknown> = {}): void {
	report(REPORT, { gate, variant: VARIANT, item, ...extra });
}
/** The environment, not the product, stopped `gate`: one `environment` row (no `pass`), the `it` ends. */
function environment(gate: string, reason: string, extra: Record<string, unknown> = {}): never {
	report(REPORT, { gate: 'environment', for: gate, variant: VARIANT, reason, ...extra });
	fails.push(`environment (${gate}): ${reason}`);
	throw new Error(`environment (${gate}): ${reason}`);
}

// --- the disposable sshd -----------------------------------------------------------------------------

function sshd(cmd: 'freeze' | 'thaw' | 'drop'): string {
	if (!X || !X.sshd_dir || !fs.existsSync(path.join(X.sshd_dir, '.vellis-e2e-sshd'))) {
		throw new Error(`refusing ${cmd}: ${X?.sshd_dir} is not the disposable sshd`);
	}
	return execFileSync(path.resolve('scripts/e2e-sshd.sh'), [cmd, X.sshd_dir], { encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'] });
}
let frozen = false;
/** Freeze the listener, then cut the live connections: the app's pooled connection must be opened again, and hangs. */
function slowDown(gate: string): void {
	fact(gate, 'scripts/e2e-sshd.sh freeze', { out: sshd('freeze') });
	frozen = true;
	fact(gate, 'scripts/e2e-sshd.sh drop', { out: sshd('drop') });
}
function thaw(gate: string): void {
	fact(gate, 'scripts/e2e-sshd.sh thaw', { out: sshd('thaw') });
	frozen = false;
}

// --- the page: the timing of the panel's tmux_list ------------------------------------------------------

/**
 * One read of the Sessions panel: `start` = its `agent_panel_list` asked, `end` = its `tmux_list` answered (要件111 で
 * 書き換え: it was one `tmux_list`). `ok` / `remote` / `failure` / `rows` are of the `tmux_list` answer.
 */
interface Read {
	n: number;
	start: number;
	/** Its `agent_panel_list` answered (null: not yet, or the read had no `agent_panel_list`). */
	agentEnd: number | null;
	agentOk: boolean | null;
	/** Its `tmux_list` asked (null: not yet). */
	tmuxStart: number | null;
	end: number | null;
	ok: boolean | null;
	remote: boolean | null;
	failure: string | null;
	rows: number | null;
	/**
	 * The panel dropped the read after its `agent_panel_list` answered (its root changed — 要件111 P9: the first read of
	 * the window, made before the ssh root came, asks no `tmux_list`): it ended at its agent answer (`end` = `agentEnd`).
	 * Seen when the next read's `agent_panel_list` is asked while this one has asked no `tmux_list`.
	 */
	dropped: boolean;
}
interface Timing {
	now: number;
	reads: Read[];
	inFlight: number;
	maxInFlight: number;
	/** `tmux_list` of the panel asked with no `agent_panel_list` before it (not the shape of SessionsPanel's read). */
	unpaired: number;
}

async function installTiming(): Promise<void> {
	await browser.execute(() => {
		const w = window as unknown as { __i1021?: { reads: Read[]; inFlight: number; maxInFlight: number; unpaired: number } };
		if (w.__i1021) return;
		const rec = { reads: [] as Read[], inFlight: 0, maxInFlight: 0, unpaired: 0 };
		w.__i1021 = rec;
		const inner = window.fetch;
		const fresh = (): Read => ({ n: rec.reads.length, start: performance.now(), agentEnd: null, agentOk: null, tmuxStart: null, end: null, ok: null, remote: null, failure: null, rows: null, dropped: false });
		const begin = (r: Read) => {
			rec.reads.push(r);
			rec.inFlight += 1;
			rec.maxInFlight = Math.max(rec.maxInFlight, rec.inFlight);
		};
		window.fetch = function (this: typeof window, input: RequestInfo | URL, init?: RequestInit) {
			const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
			const decoded = decodeURIComponent(url);
			const cmd = decoded.startsWith('ipc://localhost/') ? decoded.slice('ipc://localhost/'.length).split('?')[0] : '';
			const body = typeof init?.body === 'string' ? init.body : '';
			// The first part of the panel's read: agent_panel_list (only the Sessions panel asks it).
			if (cmd === 'agent_panel_list') {
				// 要件111 P9 の後の読みの形(区分 B=測り方の整理。G1〜G4 の期待は変えない): a read whose agent_panel_list answered
				// but that asked no tmux_list before this next read began was dropped by the panel (its root changed). It ended
				// at its agent answer. A next read that begins before the agent answer is still counted as a second read on
				// its way (an overlap is still caught).
				for (const x of rec.reads) {
					if (x.agentEnd !== null && x.tmuxStart === null && !x.dropped) {
						x.dropped = true;
						x.end = x.agentEnd;
						rec.inFlight -= 1;
					}
				}
				const r = fresh();
				begin(r);
				return inner.call(this, input, init).then(
					(res) => {
						r.agentEnd = performance.now();
						r.agentOk = res.headers.get('Tauri-Response') !== 'error';
						return res;
					},
					(err) => {
						r.agentEnd = performance.now();
						r.agentOk = false;
						throw err;
					},
				);
			}
			// The second part: tmux_list without `roots` (the Dashboard's carries `roots`), asked once its agent_panel_list
			// answered.
			if (cmd !== 'tmux_list' || body.includes('"roots"')) return inner.call(this, input, init);
			const found = rec.reads.find((x) => x.tmuxStart === null && x.agentEnd !== null && !x.dropped);
			const r = found ?? fresh();
			if (!found) {
				begin(r);
				rec.unpaired += 1;
			}
			r.tmuxStart = performance.now();
			return inner.call(this, input, init).then(
				async (res) => {
					r.end = performance.now();
					rec.inFlight -= 1;
					r.ok = res.headers.get('Tauri-Response') !== 'error';
					try {
						const j = (await res.clone().json()) as { remote?: boolean; remoteFailure?: { kind?: string }; rows?: unknown[] };
						r.remote = j.remote ?? null;
						r.failure = j.remoteFailure?.kind ?? null;
						r.rows = Array.isArray(j.rows) ? j.rows.length : null;
					} catch {
						// not JSON: keep the times
					}
					return res;
				},
				(err) => {
					r.end = performance.now();
					rec.inFlight -= 1;
					r.ok = false;
					throw err;
				},
			);
		} as typeof window.fetch;
	});
}
async function timing(): Promise<Timing> {
	return browser.execute(() => {
		const rec = (window as unknown as { __i1021?: { reads: Read[]; inFlight: number; maxInFlight: number; unpaired: number } }).__i1021;
		return { now: performance.now(), reads: rec ? rec.reads.map((r) => ({ ...r })) : [], inFlight: rec?.inFlight ?? -1, maxInFlight: rec?.maxInFlight ?? -1, unpaired: rec?.unpaired ?? -1 };
	}) as Promise<Timing>;
}
const round = (x: number | null) => (x === null ? null : Math.round(x));
const brief = (reads: Read[], since = 0) =>
	reads.slice(since).map((r) => ({
		n: r.n,
		start: round(r.start),
		agent_end: round(r.agentEnd),
		agent_ok: r.agentOk,
		tmux_start: round(r.tmuxStart),
		end: round(r.end),
		ms: r.end === null ? null : Math.round(r.end - r.start),
		ok: r.ok,
		failure: r.failure,
		rows: r.rows,
		dropped: r.dropped,
	}));

async function waitFor<T>(read: () => Promise<T>, ok: (v: T) => boolean, timeout: number, step = 100): Promise<{ value: T; ok: boolean }> {
	const deadline = Date.now() + timeout;
	let value = await read();
	while (!ok(value) && Date.now() < deadline) {
		await pause(step);
		value = await read();
	}
	return { value, ok: ok(value) };
}
/** Wait until no read is on its way and the last one ended at least `quietMs` ago. */
async function idle(gate: string, quietMs = 300): Promise<Timing> {
	const r = await waitFor(timing, (t) => t.inFlight === 0 && (t.reads.at(-1)?.end ?? 0) + quietMs <= t.now, 30_000);
	if (!r.ok) environment(gate, 'a read of the panel (agent_panel_list, then tmux_list) did not end within 30 s', { reads: brief(r.value.reads, Math.max(0, r.value.reads.length - 5)) });
	return r.value;
}
/**
 * Wait for the next read to start and end (a tick's read: the next tick is about 5 s away), so a freeze right after it
 * catches the read of the next tick, not one already on its way over the old connection.
 */
async function afterFreshRead(gate: string): Promise<Timing> {
	const from = (await timing()).reads.length;
	const r = await waitFor(timing, (t) => t.reads.length > from && t.reads[from]!.end !== null && t.inFlight === 0, INTERVAL + 8000, 50);
	if (!r.ok) environment(gate, 'no read of the panel started and ended within a tick', { reads: brief(r.value.reads, from) });
	return r.value;
}
/** The first read that started at index `from` or later. */
async function nextStart(from: number, timeout: number): Promise<{ read: Read | null; t: Timing }> {
	const r = await waitFor(timing, (t) => t.reads.length > from, timeout);
	return { read: r.value.reads[from] ?? null, t: r.value };
}

async function focus(focused: boolean): Promise<void> {
	await emitEvent(focused ? WINDOW_FOCUS : WINDOW_BLUR, null);
}

// --- the panel ---------------------------------------------------------------------------------------

/**
 * The Sessions panel's tmux session rows (`[data-testid="tmux-row-<id>"]`, their `.tmux-row-name`), and whether its kind
 * menu (`.sessions-menu-launch`, opened by File ▸ New Session…'s event) is open.
 */
async function panelRows(): Promise<{ present: boolean; rows: string[]; launchMenu: boolean }> {
	return browser.execute((sel) => {
		const p = document.querySelector(sel);
		if (!p) return { present: false, rows: [], launchMenu: false };
		return {
			present: true,
			rows: Array.from(p.querySelectorAll('.sessions-list .session-row[data-testid^="tmux-row-"] .tmux-row-name')).map((e) => (e.textContent ?? '').trim()),
			launchMenu: p.querySelector('.sessions-menu-launch[role="menu"]') !== null,
		};
	}, PANEL);
}
/** Close the kind menu: an Escape keydown to the window (SessionsPanel closes its menu on it; nothing is made). */
async function escapeLaunchMenu(): Promise<void> {
	await browser.execute(() => {
		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
	});
}

// =======================================================================================
describe('Issue #1021 gate: the Sessions panel of an ssh root’s window keeps 5 s between reads and reads nothing in the back', function () {
	this.timeout(600_000);
	let calibrated = false;

	before(async function () {
		if (!DEVICE) this.skip();
		for (const [name, value] of Object.entries({ VELLIS_GATE_ISSUE1021_BASE: base, VELLIS_E2E_SSH_HOME: sshHome, VELLIS_E2E_SSHD_DIR: sshdDir, TMUX_TMPDIR: appTmuxTmp, VELLIS_E2E_SSH_URI: appRootUri })) {
			if (!value) throw new Error(`${name} is not set (run through scripts/gate-device/run-gate-spec.sh issue1021)`);
		}
		X = JSON.parse(fs.readFileSync(path.join(base, 'expect.json'), 'utf8')) as Expect;
		if (process.env.TMUX || process.env.TMUX_PANE) environment('setup', 'TMUX / TMUX_PANE are set in the runner; refusing (run-gate-spec.sh drops them)');
		if (appTmuxTmp !== X.ltmux) environment('setup', `the app's TMUX_TMPDIR (${appTmuxTmp}) is not the gate's This Mac folder ${X.ltmux}`);
		if (!X.rtmux.startsWith(`${base}/`) || !X.ltmux.startsWith(`${base}/`)) environment('setup', 'the tmux folders are not under the base; refusing');
		if (X.home !== fs.realpathSync(sshHome)) environment('setup', `the fixtures' home ${X.home} is not the sshd's fake home ${sshHome}`);
		if (fs.realpathSync(sshdDir) !== X.sshd_dir) environment('setup', `the fixtures' sshd ${X.sshd_dir} is not this run's ${sshdDir}`);
		if (appRootUri !== X.root_uri) environment('setup', `the app's root ${appRootUri} is not the fixtures' ${X.root_uri}`);
		const sshdConfig = fs.readFileSync(path.join(sshdDir, 'sshd', 'sshd_config'), 'utf8');
		const setEnv = sshdConfig.split('\n').find((l) => l.startsWith('SetEnv ')) ?? '';
		if (!setEnv.split(/\s+/).includes(`TMUX_TMPDIR=${X.rtmux}`)) environment('setup', 'the sshd does not set TMUX_TMPDIR to the gate’s SSH folder; refusing', { setEnv });
		if (!sshdConfig.split('\n').includes('ListenAddress 127.0.0.1')) environment('setup', 'the sshd does not listen on 127.0.0.1 only; refusing');
		await waitForAppMounted();
		await installGateRecorder();
		await assertIpcInterceptionWorks();
		await installTiming();
		fact('setup', 'the app is up with the fixtures', { root: X.root_uri, sshd: X.sshd_dir, base: X.base });
	});

	afterEach(async function () {
		if (!DEVICE) return;
		if (frozen) {
			try {
				thaw('afterEach');
			} catch (e) {
				fact('afterEach', 'thaw failed', { error: String(e) });
			}
		}
		if (this.currentTest?.state === 'failed') {
			report(REPORT, { gate: 'failed', variant: VARIANT, test: this.currentTest.title, error: String(this.currentTest.err ?? '') });
			if (!fails.some((f) => f.startsWith('environment'))) fails.push(`it failed: ${this.currentTest.title}`);
		}
	});

	after(async function () {
		if (!DEVICE) return;
		if (frozen) {
			try {
				thaw('teardown');
			} catch {
				// run-gate-spec.sh's trap thaws it too
			}
		}
		const t = await timing().catch(() => null);
		await restoreGateRecorder().catch(() => undefined);
		report(REPORT, { gate: 'teardown', variant: VARIANT, reads: t ? brief(t.reads) : null, maxInFlight: t?.maxInFlight, unpaired: t?.unpaired, fails });
	});

	it('C0: the panel lists the root’s sessions and reads every 5 s; an emitted tauri://blur stops the reads, tauri://focus reads at once (calibration)', async () => {
		await focus(true);
		await emitMenu(MENU_NEW_SESSION_EVENT);
		const listed = await waitFor(panelRows, (v) => v.present && X.under_root.every((s) => v.rows.includes(s)), 60_000, 500);
		if (!listed.ok) environment('C0', 'the Sessions panel did not list the sessions under the root', { view: listed.value });
		// File ▸ New Session…'s event may have opened the kind menu (once the panel had read): close it, make nothing.
		if ((await panelRows()).launchMenu) await escapeLaunchMenu();
		await pause(500);
		if ((await panelRows()).launchMenu) await escapeLaunchMenu();
		await shot('issue1021-c0-panel').catch(() => undefined);

		// Every 5 s while in front.
		const t0 = await idle('C0');
		const from = t0.reads.length;
		const two = await waitFor(timing, (t) => t.reads.length >= from + 2 && t.reads[from + 1]!.end !== null, 2 * INTERVAL + 4000);
		const starts = two.value.reads.slice(from, from + 2).map((r) => r.start);
		const every = starts.length === 2 ? starts[1]! - starts[0]! : null;
		fact('C0', 'reads while in front', { reads: brief(two.value.reads, from), every_ms: round(every) });
		if (!two.ok || every === null || Math.abs(every - INTERVAL) > 1000) environment('C0', 'the panel does not read every 5 s while in front', { every_ms: every });

		// tauri://blur → no read for 11 s (no read is on its way when it is sent).
		const t1 = await idle('C0');
		await focus(false);
		const blurAt = (await timing()).now;
		await pause(11_000);
		const quiet = await timing();
		const during = quiet.reads.filter((r) => r.start > blurAt);
		fact('C0', 'reads after the emitted tauri://blur', { reads: brief(quiet.reads, t1.reads.length) });
		if (during.length > 0) environment('C0', 'the emitted tauri://blur did not put the window in the back (the panel kept reading)', { reads: brief(during) });

		// tauri://focus → a read at once.
		const mark = quiet.reads.length;
		await focus(true);
		const focusAt = (await timing()).now;
		const back = await nextStart(mark, 3000);
		fact('C0', 'the read after the emitted tauri://focus', { read: back.read && brief([back.read]), after_ms: back.read ? round(back.read.start - focusAt) : null });
		if (!back.read) environment('C0', 'the emitted tauri://focus did not bring a read (the window did not come back to the front)');
		judge('C0', 'the emitted tauri://blur / tauri://focus move the panel’s `active` (calibration)', true);
		calibrated = true;
	});

	it('G1: after a slow read (a 5 s tick inside it), the next read starts no sooner than 1.5 s after it ended; never two at once', async () => {
		if (!calibrated) throw new Error('C0 did not calibrate');
		const t0 = await afterFreshRead('G1');
		const from = t0.reads.length;
		slowDown('G1');
		const started = await nextStart(from, INTERVAL + 3000);
		if (!started.read) environment('G1', 'no read of the panel (its agent_panel_list) started within a tick after the freeze');
		const slow = started.read;
		const thawAt = slow.start + THAW_AFTER_MS;
		const before = await timing();
		if (before.now < thawAt) await pause(Math.ceil(thawAt - before.now));
		const atThaw = await timing();
		const stillOn = atThaw.reads[slow.n]!.end === null;
		thaw('G1');
		if (!stillOn) environment('G1', 'the read after the freeze ended before the thaw: the frozen sshd did not hold it', { reads: brief(atThaw.reads, from) });
		const ended = await waitFor(timing, (t) => t.reads[slow.n]!.end !== null, 20_000);
		if (!ended.ok) environment('G1', 'the slow read did not end within 20 s of the thaw', { reads: brief(ended.value.reads, from) });
		const slowRead = ended.value.reads[slow.n]!;
		const slowMs = slowRead.end! - slowRead.start;
		fact('G1', 'the slow read', { read: brief([slowRead]), slow_ms: round(slowMs) });
		if (slowMs < INTERVAL + 500) environment('G1', 'the slow read took less than a tick: no tick fell inside it', { slow_ms: slowMs });
		judge('G1', 'no other read (agent_panel_list or tmux_list) of the panel started while the slow one was on its way', ended.value.reads.length === slow.n + 1 || ended.value.reads[slow.n + 1]!.start >= slowRead.end!, {
			reads: brief(ended.value.reads, from),
		});

		const next = await nextStart(slow.n + 1, INTERVAL + 3000);
		const gap = next.read ? next.read.start - slowRead.end! : null;
		fact('G1', 'the read after the slow one', { reads: brief(next.t.reads, from), gap_ms: round(gap) });
		judge('G1', `the next read starts at least ${MIN_GAP_MS} ms after the slow one ended (the tick during it is dropped; not right after the end)`, gap !== null && gap >= MIN_GAP_MS, {
			gap_ms: round(gap),
			slow_ms: round(slowMs),
		});
		judge('G1', 'the reads go on with the ticks (a read within 5 s + 1 s of the end)', gap !== null && gap <= INTERVAL + 1000, { gap_ms: round(gap) });
		judge('G1', 'never two reads of the panel at once (so far)', next.t.maxInFlight <= 1, { maxInFlight: next.t.maxInFlight });
		await shot('issue1021-g1').catch(() => undefined);
	});

	it('G2: a read asked for while the window went to the front during a slow read is not made once the window is in the back again; no read for 12 s', async () => {
		if (!calibrated) throw new Error('C0 did not calibrate');
		const t0 = await afterFreshRead('G2');
		const from = t0.reads.length;
		slowDown('G2');
		const started = await nextStart(from, INTERVAL + 3000);
		if (!started.read) environment('G2', 'no read of the panel (its agent_panel_list) started within a tick after the freeze');
		const slow = started.read;
		// While it is on its way: to the back, to the front (a read is asked for: it waits), to the back again.
		await pause(500);
		await focus(false);
		await pause(400);
		await focus(true);
		await pause(400);
		await focus(false);
		await pause(400);
		const toggled = await timing();
		const stillOn = toggled.reads[slow.n]!.end === null;
		fact('G2', 'back / front / back while the slow read was on its way', { reads: brief(toggled.reads, from), still_on_its_way: stillOn });
		if (!stillOn) {
			thaw('G2');
			environment('G2', 'the read after the freeze ended before the window went back and forth', { reads: brief(toggled.reads, from) });
		}
		judge('G2', 'the read asked for by coming to the front did not start while the slow one was on its way', toggled.reads.length === slow.n + 1, { reads: brief(toggled.reads, from) });
		const thawAt = slow.start + THAW_AFTER_MS;
		if (toggled.now < thawAt) await pause(Math.ceil(thawAt - toggled.now));
		thaw('G2');
		const ended = await waitFor(timing, (t) => t.reads[slow.n]!.end !== null, 20_000);
		if (!ended.ok) environment('G2', 'the slow read did not end within 20 s of the thaw', { reads: brief(ended.value.reads, from) });
		const endAt = ended.value.reads[slow.n]!.end!;
		const now = (await timing()).now;
		if (endAt + QUIET_MS > now) await pause(Math.ceil(endAt + QUIET_MS - now));
		const after = await timing();
		const later = after.reads.filter((r) => r.n > slow.n);
		judge('G2', `no read (agent_panel_list or tmux_list) of the panel starts in the ${QUIET_MS} ms after the slow read ended while the window is in the back`, later.length === 0, {
			later: later.map((r) => ({ ...brief([r])[0], after_end_ms: Math.round(r.start - endAt) })),
		});
		judge('G2', 'never two reads of the panel at once (so far)', after.maxInFlight <= 1, { maxInFlight: after.maxInFlight });
	});

	it('G3: back in front, a read at once and then one every 5 s (the reads do not stay stopped)', async () => {
		if (!calibrated) throw new Error('C0 did not calibrate');
		await idle('G3', 0);
		const t0 = await timing();
		const from = t0.reads.length;
		await focus(true);
		const focusAt = (await timing()).now;
		const first = await nextStart(from, 3000);
		judge('G3', 'a read of the panel starts within 2 s of coming back to the front', !!first.read && first.read.start - focusAt <= 2000, {
			after_ms: first.read ? round(first.read.start - focusAt) : null,
		});
		await pause(3 * INTERVAL + 1500);
		const t = await timing();
		const reads = t.reads.slice(from);
		const gaps = reads.slice(1).map((r, i) => r.start - reads[i]!.start);
		fact('G3', 'the reads after coming back', { reads: brief(t.reads, from), gaps_ms: gaps.map(round) });
		judge('G3', 'at least 3 more reads in the next 16.5 s', reads.length >= 4, { count: reads.length });
		judge('G3', 'the reads after the first come every 5 s (4–6.5 s apart)', gaps.length >= 3 && gaps.every((g) => g >= 4000 && g <= 6500), { gaps_ms: gaps.map(round) });
		judge('G3', 'every read answered with the machine’s sessions (agent_panel_list answered, tmux_list answered remote with no failure)', reads.filter((r) => r.end !== null).every((r) => r.agentOk === true && r.ok === true && r.remote === true && r.failure === null), {
			reads: brief(reads),
		});
		await shot('issue1021-g3').catch(() => undefined);
	});

	it('G4: never two reads of the panel at once over the whole run', async () => {
		const t = await timing();
		judge('G4', 'the largest number of the panel’s reads (agent_panel_list … tmux_list) on their way at once is 1', t.maxInFlight === 1, { maxInFlight: t.maxInFlight, reads: t.reads.length, unpaired: t.unpaired });
	});

	it('verdict: every judgement passed', function () {
		if (!DEVICE) this.skip();
		fact('verdict', fails.length === 0 ? 'all judgements passed' : `${fails.length} judgement(s) failed`, { fails });
		if (fails.length > 0) throw new Error(`issue1021 gate: ${fails.length} judgement(s) failed:\n${fails.join('\n')}`);
	});
});
